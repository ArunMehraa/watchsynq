begin;

drop policy "Users receive their own admission notifications" on realtime.messages;
create policy "Hosts receive requests for their rooms" on realtime.messages
for select to authenticated using (
  extension = 'broadcast' and exists (
    select 1 from public.rooms r
    where r.host_id = (select auth.uid())
      and (select realtime.topic()) = 'synq:room-requests:' || r.id::text
  )
);

drop function public.read_join_requests();
create function public.read_room_join_requests(room uuid)
returns table (room_id uuid, room_name text, requester_id uuid, requester_name text, requested_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select j.room_id, r.name, j.requester_id, coalesce(p.display_name, 'Viewer'), j.requested_at
  from public.room_join_requests j
  join public.rooms r on r.id = j.room_id
  left join public.profiles p on p.id = j.requester_id
  where r.id = room and r.host_id = (select auth.uid()) and j.status = 'pending'
  order by j.requested_at, j.requester_id
$$;

create or replace function public.request_room_access(address text, submit boolean default true, retry_denied boolean default false)
returns table (status text, room_name text, retry_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  normalized text := lower(btrim(address));
  entry public.rooms;
  request public.room_join_requests;
begin
  if caller is null then raise insufficient_privilege; end if;
  if normalized ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
    select * into entry from public.rooms where id = normalized::uuid;
  elsif normalized ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(normalized) between 3 and 48 then
    select * into entry from public.rooms where slug = normalized;
  end if;
  if entry.id is null then return query select 'missing'::text, null::text, null::timestamptz; return; end if;
  if public.is_synq_member(entry.id) then
    return query select 'ready'::text, entry.name, null::timestamptz;
    return;
  end if;

  select * into request from public.room_join_requests j where j.room_id = entry.id and j.requester_id = caller;
  if submit and (request.room_id is null or (retry_denied and request.status = 'denied' and request.decided_at <= now() - interval '5 minutes')) then
    perform 1 from public.rooms where id = entry.id for no key update;
    if not found then return query select 'missing'::text, null::text, null::timestamptz; return; end if;
    if public.is_synq_member(entry.id) then
      return query select 'ready'::text, entry.name, null::timestamptz;
      return;
    end if;

    insert into public.room_join_requests as j (room_id, requester_id)
    values (entry.id, caller)
    on conflict (room_id, requester_id) do update
      set status = 'pending', requested_at = clock_timestamp(), decided_at = null
      where retry_denied and j.status = 'denied' and j.decided_at <= now() - interval '5 minutes'
    returning * into request;
    if found then
      perform realtime.send('{}'::jsonb, 'join-requests', 'synq:room-requests:' || entry.id::text, true);
    else
      select * into request from public.room_join_requests j where j.room_id = entry.id and j.requester_id = caller;
    end if;
  end if;

  return query select coalesce(request.status, 'available'), entry.name,
    case when request.status = 'denied' then request.decided_at + interval '5 minutes' end;
end;
$$;

create or replace function public.decide_room_join_request(room uuid, requester uuid, admit boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := auth.uid();
begin
  if admit is null then raise invalid_parameter_value; end if;
  perform 1 from public.rooms where id = room and host_id = owner for no key update;
  if not found then raise insufficient_privilege; end if;
  perform 1 from public.room_join_requests j where j.room_id = room and j.requester_id = requester and j.status = 'pending';
  if not found then return false; end if;
  if admit then
    insert into public.room_members (room_id, user_id) values (room, requester) on conflict do nothing;
    delete from public.room_join_requests j where j.room_id = room and j.requester_id = requester;
  else
    update public.room_join_requests j set status = 'denied', decided_at = clock_timestamp()
    where j.room_id = room and j.requester_id = requester;
  end if;

  perform realtime.send('{}'::jsonb, 'join-requests', 'synq:room-requests:' || room::text, true);
  if admit then
    perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
  end if;
  return true;
end;
$$;

alter table public.room_chat add column entry_kind text not null default 'message'
  check (entry_kind in ('message', 'reaction'));
alter type public.synq_chat_message add attribute entry_kind text;

create or replace function public.read_room_chat(room uuid)
returns setof public.synq_chat_message
language plpgsql stable security definer set search_path = ''
as $$
declare
  cipher_key text;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  cipher_key := public.synq_chat_key();
  return query select c.id, c.room_id, c.user_id, c.author, extensions.pgp_sym_decrypt(c.body_cipher, cipher_key),
    c.video_id, c.video_time, c.created_at, c.entry_kind
    from public.room_chat c
    where c.room_id = room and c.created_at >= public.synq_chat_day_start()
    order by c.created_at desc, c.id desc limit 100;
end;
$$;

create function public.write_synq_chat(room uuid, message_id uuid, message_body text, media_id text, media_time integer, kind text)
returns setof public.synq_chat_message
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  message public.room_chat;
  cipher_key text;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if message_body is null or char_length(btrim(message_body)) not between 1 and 500 then raise invalid_parameter_value; end if;
  if kind = 'reaction' and message_body not in ('🔥', '😂', '❤️', '🤯', '👏', '🎉', '😮', '😭') then raise invalid_parameter_value; end if;
  perform 1 from public.rooms where id = room for no key update;
  cipher_key := public.synq_chat_key();

  insert into public.room_chat (id, room_id, user_id, author, body_cipher, video_id, video_time, created_at, entry_kind)
  values (message_id, room, caller,
    coalesce((select display_name from public.profiles where id = caller), 'Viewer'),
    extensions.pgp_sym_encrypt(btrim(message_body), cipher_key, 'cipher-algo=aes256'), media_id, media_time, clock_timestamp(), kind)
  on conflict (id) do nothing returning * into message;
  if found then
    perform realtime.send('{}'::jsonb, 'chat-changed', 'synq:social:' || room::text, true);
  else
    select * into strict message from public.room_chat c
      where c.id = message_id and c.room_id = room and c.user_id = caller and c.entry_kind = kind;
  end if;
  return query select message.id, message.room_id, message.user_id, message.author,
    extensions.pgp_sym_decrypt(message.body_cipher, cipher_key), message.video_id, message.video_time,
    message.created_at, message.entry_kind;
end;
$$;

create or replace function public.send_room_chat(room uuid, message_id uuid, message_body text, media_id text, media_time integer)
returns setof public.synq_chat_message
language sql security definer set search_path = ''
as $$
  select * from public.write_synq_chat(room, message_id, message_body, media_id, media_time, 'message')
$$;

create function public.send_room_reaction(room uuid, message_id uuid, emoji text)
returns setof public.synq_chat_message
language sql security definer set search_path = ''
as $$
  select * from public.write_synq_chat(room, message_id, emoji, null, null, 'reaction')
$$;

revoke all on function public.read_room_join_requests(uuid), public.write_synq_chat(uuid,uuid,text,text,integer,text),
  public.send_room_reaction(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.read_room_join_requests(uuid), public.send_room_reaction(uuid,uuid,text) to authenticated;

notify pgrst, 'reload schema';
commit;
