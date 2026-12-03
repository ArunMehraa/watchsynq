begin;

alter table public.rooms add column chat_key_epoch uuid not null default gen_random_uuid();
alter table public.room_members add column chat_membership uuid not null default gen_random_uuid();

create table public.room_chat_epochs (
  room_id uuid not null references public.rooms(id) on delete cascade,
  epoch uuid not null,
  commitment text not null check (commitment ~ '^[0-9a-f]{64}$'),
  primary key (room_id, epoch)
);

create table public.room_chat_envelopes (
  room_id uuid not null,
  epoch uuid not null,
  recipient_id uuid not null,
  recipient_key text not null,
  membership uuid not null,
  device_join uuid,
  publisher_key text not null,
  envelope text not null check (envelope ~ '^[A-Za-z0-9_-]{80}$'),
  primary key (room_id, epoch, recipient_id, recipient_key, publisher_key),
  foreign key (room_id, epoch) references public.room_chat_epochs(room_id, epoch) on delete cascade
);

create table public.room_chat_blocked_devices (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{87}$'),
  primary key (room_id, user_id, public_key)
);

alter table public.room_chat_epochs enable row level security;
alter table public.room_chat_envelopes enable row level security;
alter table public.room_chat_blocked_devices enable row level security;
revoke all on public.room_chat_epochs, public.room_chat_envelopes, public.room_chat_blocked_devices from public, anon, authenticated;

alter table public.room_chat alter column body_cipher drop not null,
  add column key_epoch uuid, add column sealed_body bytea, add column sealed_image bytea,
  add foreign key (room_id, key_epoch) references public.room_chat_epochs(room_id, epoch),
  add constraint room_chat_private_payload check (
    (key_epoch is null and sealed_body is null and sealed_image is null and body_cipher is not null)
    or (key_epoch is not null and sealed_body is not null and octet_length(sealed_body) between 29 and 6000
      and (sealed_image is null or octet_length(sealed_image) between 29 and 1048604)
      and body_cipher is null and image_cipher is null and image_type is null and video_id is null and video_time is null
      and entry_kind in ('message', 'reaction'))
  );
create index room_chat_key_epoch_idx on public.room_chat (room_id, key_epoch) where key_epoch is not null;

-- Serialize key changes and writes with membership mutations. A rejoin receives a new membership or device join ID.
create function public.active_room_chat_epoch(room uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  current_epoch uuid;
begin
  select r.chat_key_epoch into current_epoch from public.rooms r where r.id = room for no key update;
  if not found or not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if exists (
    select 1 from public.room_chat_envelopes e where e.room_id = room and e.epoch = current_epoch and not exists (
      select 1 from public.room_members m
      where m.room_id = room and m.user_id = e.recipient_id and m.chat_membership = e.membership and (
        m.device_lease_until is null or (m.device_lease_until > clock_timestamp() and exists (
          select 1 from public.device_joins d where d.id = e.device_join and d.room_id = room
            and d.user_id = m.user_id and d.status = 'joined' and d.expires_at > clock_timestamp()
        ))
      )
    )
  ) then
    update public.rooms r set chat_key_epoch = gen_random_uuid() where r.id = room returning r.chat_key_epoch into current_epoch;
  end if;
  return current_epoch;
end;
$$;

create function public.read_room_chat_key_state(room uuid, device_key text)
returns table (epoch uuid, commitment text, envelopes jsonb)
language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid := public.active_room_chat_epoch(room);
begin
  return query select active_epoch,
    (select k.commitment from public.room_chat_epochs k where k.room_id = room and k.epoch = active_epoch),
    coalesce((select jsonb_agg(jsonb_build_object('epoch', e.epoch, 'commitment', k.commitment,
      'publisher_key', e.publisher_key, 'envelope', e.envelope))
      from public.room_chat_envelopes e
      join public.room_chat_epochs k on k.room_id = e.room_id and k.epoch = e.epoch
      join public.room_members m on m.room_id = room and m.user_id = e.recipient_id and m.chat_membership = e.membership
      where e.room_id = room and e.recipient_id = auth.uid() and e.recipient_key = device_key
        and (e.device_join is null or (auth.jwt()->>'session_id')::uuid = (
          select d.auth_session_id from public.device_joins d where d.id = e.device_join
            and d.status = 'joined' and d.expires_at > clock_timestamp()
        ) or m.device_lease_until is null)
        and (e.epoch = active_epoch or e.epoch in (select recent.key_epoch from (
          select c.key_epoch from public.room_chat c where c.room_id = room and c.created_at >= public.synq_chat_day_start()
          order by c.created_at desc, c.id desc limit 100
        ) recent))
    ), '[]'::jsonb);
end;
$$;

create function public.publish_room_chat_key(room uuid, expected_epoch uuid, key_commitment text, publisher_peer uuid,
  recipient_peer uuid, recipient_public_key text, key_envelope text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid := public.active_room_chat_epoch(room);
  publisher public.room_crypto_devices;
  recipient public.room_crypto_devices;
  member public.room_members;
  join_id uuid;
begin
  if not exists (select 1 from public.rooms r where r.id = room and r.host_id = auth.uid()) then raise insufficient_privilege; end if;
  if expected_epoch is distinct from active_epoch then return false; end if;
  select * into publisher from public.room_crypto_devices d where d.room_id = room and d.peer_id = publisher_peer
    and d.user_id = auth.uid() and d.auth_session_id = (auth.jwt()->>'session_id')::uuid and d.expires_at > clock_timestamp();
  if not found then return false; end if;
  select * into recipient from public.room_crypto_devices d where d.room_id = room and d.peer_id = recipient_peer
    and d.public_key = recipient_public_key and d.expires_at > clock_timestamp();
  if not found then return false; end if;
  if exists (select 1 from public.room_chat_blocked_devices b where b.room_id = room
    and b.user_id = recipient.user_id and b.public_key = recipient.public_key) then return false; end if;
  select * into member from public.room_members m where m.room_id = room and m.user_id = recipient.user_id;
  if not found then return false; end if;
  if member.device_lease_until is not null then
    if member.device_lease_until <= clock_timestamp() then return false; end if;
    select d.id into join_id from public.device_joins d where d.room_id = room and d.user_id = recipient.user_id
      and d.auth_session_id = recipient.auth_session_id and d.status = 'joined' and d.expires_at > clock_timestamp();
    if not found then return false; end if;
  end if;
  if publisher_peer = recipient_peer then
    insert into public.room_chat_epochs (room_id, epoch, commitment) values (room, active_epoch, key_commitment)
      on conflict do nothing;
  end if;
  if not exists (select 1 from public.room_chat_epochs k where k.room_id = room and k.epoch = active_epoch
    and k.commitment = key_commitment) then return false; end if;
  insert into public.room_chat_envelopes (room_id, epoch, recipient_id, recipient_key, membership, device_join, publisher_key, envelope)
    values (room, active_epoch, recipient.user_id, recipient.public_key, member.chat_membership, join_id, publisher.public_key, key_envelope)
    on conflict do nothing;
  return true;
end;
$$;

create function public.set_room_chat_device_access(room uuid, device_user uuid, device_key text, allowed boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid := public.active_room_chat_epoch(room);
begin
  if not exists (select 1 from public.rooms r where r.id = room and r.host_id = auth.uid()) then raise insufficient_privilege; end if;
  if device_user is null or device_key is null or allowed is null then raise invalid_parameter_value; end if;
  if allowed then
    delete from public.room_chat_blocked_devices b where b.room_id = room and b.user_id = device_user and b.public_key = device_key;
  elsif exists (select 1 from auth.users u where u.id = device_user) then
    insert into public.room_chat_blocked_devices (room_id, user_id, public_key) values (room, device_user, device_key)
      on conflict do nothing;
    if exists (select 1 from public.room_chat_envelopes e where e.room_id = room and e.epoch = active_epoch
      and e.recipient_id = device_user and e.recipient_key = device_key) then
      update public.rooms r set chat_key_epoch = gen_random_uuid() where r.id = room;
    end if;
  end if;
  return true;
end;
$$;

create function public.reset_room_chat_key(room uuid, expected_epoch uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.rooms r where r.id = room and r.host_id = auth.uid()) then raise insufficient_privilege; end if;
  update public.rooms r set chat_key_epoch = gen_random_uuid() where r.id = room and r.chat_key_epoch = expected_epoch;
  return found;
end;
$$;

create function public.send_room_private_chat(room uuid, message_id uuid, expected_epoch uuid, author_peer uuid, sealed_content text,
  sealed_attachment text, kind text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid := public.active_room_chat_epoch(room);
  caller uuid := auth.uid();
begin
  -- A completed retry still succeeds if the key rotated after the first write.
  if exists (select 1 from public.room_chat c where c.id = message_id and c.room_id = room and c.user_id = caller
    and c.key_epoch is not null and c.entry_kind = kind) then return true; end if;
  if expected_epoch is distinct from active_epoch or not exists (
    select 1 from public.room_crypto_devices d
    join public.room_chat_envelopes e on e.room_id = d.room_id and e.recipient_id = d.user_id and e.recipient_key = d.public_key
    where d.room_id = room and d.user_id = caller and d.peer_id = author_peer and e.epoch = active_epoch
      and d.auth_session_id = (auth.jwt()->>'session_id')::uuid and d.expires_at > clock_timestamp()
  ) then return false; end if;
  if sealed_content is null or char_length(sealed_content) > 8000 or char_length(sealed_attachment) > 1398140
    or kind is null or kind not in ('message', 'reaction') or (kind = 'reaction' and sealed_attachment is not null)
    then raise invalid_parameter_value; end if;
  insert into public.room_chat (id, room_id, user_id, author, created_at, entry_kind, key_epoch, sealed_body, sealed_image)
    values (message_id, room, caller, coalesce((select display_name from public.profiles where id = caller), 'Viewer'),
      clock_timestamp(), kind, active_epoch, decode(sealed_content, 'base64'), decode(sealed_attachment, 'base64'));
  perform realtime.send(case when kind = 'reaction' then jsonb_build_object('reaction_id', message_id) else '{}'::jsonb end,
    'chat-changed', 'synq:social:' || room::text, true);
  return true;
end;
$$;

create function public.read_room_private_chat(room uuid)
returns table (id uuid, room_id uuid, user_id uuid, author text, body text, video_id text, video_time integer,
  created_at timestamptz, entry_kind text, has_image boolean, key_epoch uuid, sealed_body text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  return query select c.id, c.room_id, c.user_id, c.author,
    case when c.key_epoch is null then extensions.pgp_sym_decrypt(c.body_cipher, public.synq_chat_key()) end,
    c.video_id, c.video_time, c.created_at, c.entry_kind, c.image_cipher is not null or c.sealed_image is not null,
    c.key_epoch, encode(c.sealed_body, 'base64')
    from public.room_chat c where c.room_id = room and c.created_at >= public.synq_chat_day_start()
    order by c.created_at desc, c.id desc limit 100;
end;
$$;

create function public.read_room_private_chat_image(room uuid, message_id uuid)
returns table (sealed_image text) language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  return query select encode(c.sealed_image, 'base64') from public.room_chat c
    where c.id = message_id and c.room_id = room and c.sealed_image is not null and c.created_at >= public.synq_chat_day_start();
end;
$$;

create or replace function public.purge_synq_chat()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  expired_room uuid;
  cutoff timestamptz := public.synq_chat_day_start();
begin
  for expired_room in
    with expired as (delete from public.room_chat where created_at < cutoff returning room_id)
    select distinct room_id from expired
  loop
    perform realtime.send(jsonb_build_object('cutoff', cutoff), 'chat-reset', 'synq:social:' || expired_room::text, true);
  end loop;
  delete from public.room_chat_epochs k using public.rooms r where r.id = k.room_id and r.chat_key_epoch <> k.epoch
    and not exists (select 1 from public.room_chat c where c.room_id = k.room_id and c.key_epoch = k.epoch);
end;
$$;

revoke all on function public.send_room_chat(uuid,uuid,text,text,integer),
  public.send_room_chat_image(uuid,uuid,text,text,integer,text,text), public.send_room_reaction(uuid,uuid,text),
  public.active_room_chat_epoch(uuid), public.read_room_chat_key_state(uuid,text),
  public.publish_room_chat_key(uuid,uuid,text,uuid,uuid,text,text), public.set_room_chat_device_access(uuid,uuid,text,boolean),
  public.reset_room_chat_key(uuid,uuid),
  public.send_room_private_chat(uuid,uuid,uuid,uuid,text,text,text), public.read_room_private_chat(uuid),
  public.read_room_private_chat_image(uuid,uuid) from public, anon, authenticated;
grant execute on function public.read_room_chat_key_state(uuid,text),
  public.publish_room_chat_key(uuid,uuid,text,uuid,uuid,text,text), public.set_room_chat_device_access(uuid,uuid,text,boolean),
  public.reset_room_chat_key(uuid,uuid),
  public.send_room_private_chat(uuid,uuid,uuid,uuid,text,text,text), public.read_room_private_chat(uuid),
  public.read_room_private_chat_image(uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
