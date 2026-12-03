begin;

-- Separate envelopes for temporary device joins that share a browser identity.
alter table public.room_chat_envelopes drop constraint room_chat_envelopes_pkey;
create unique index room_chat_envelopes_recipient_binding_idx on public.room_chat_envelopes (
  room_id, epoch, recipient_id, recipient_key, publisher_key, membership,
  (coalesce(device_join, '00000000-0000-0000-0000-000000000000'::uuid))
);

create view public.eligible_room_chat_devices as
select d.room_id, d.peer_id, d.user_id, d.auth_session_id, d.public_key, m.chat_membership, lease.id as device_join
from public.room_crypto_devices d
join public.room_members m on m.room_id = d.room_id and m.user_id = d.user_id
left join lateral (
  select j.id from public.device_joins j
  where j.room_id = d.room_id and j.user_id = d.user_id and j.auth_session_id = d.auth_session_id
    and j.status = 'joined' and j.expires_at > now()
  order by j.expires_at desc, j.id limit 1
) lease on m.device_lease_until is not null
where d.expires_at > now()
  and (m.device_lease_until is null or (m.device_lease_until > now() and lease.id is not null))
  and not exists (select 1 from public.room_chat_blocked_devices b
    where b.room_id = d.room_id and b.user_id = d.user_id and b.public_key = d.public_key);

revoke all on public.eligible_room_chat_devices from public, anon, authenticated;

create or replace function public.publish_room_chat_key(room uuid, expected_epoch uuid, key_commitment text, publisher_peer uuid,
  recipient_peer uuid, recipient_public_key text, key_envelope text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid := public.active_room_chat_epoch(room);
  publisher public.eligible_room_chat_devices;
  recipient public.eligible_room_chat_devices;
begin
  if expected_epoch is distinct from active_epoch then return false; end if;
  select * into publisher from public.eligible_room_chat_devices d
    where d.room_id = room and d.peer_id = publisher_peer and d.user_id = auth.uid()
      and d.auth_session_id = (auth.jwt()->>'session_id')::uuid;
  if not found then return false; end if;
  select * into recipient from public.eligible_room_chat_devices d
    where d.room_id = room and d.peer_id = recipient_peer and d.public_key = recipient_public_key;
  if not found then return false; end if;

  if publisher_peer = recipient_peer and exists (select 1 from public.rooms r where r.id = room
      and auth.uid() in (r.host_id, coalesce(r.controller_id, r.host_id))) and not exists (
      select 1 from public.room_chat_epochs k where k.room_id = room and k.epoch = active_epoch
    ) then
    insert into public.room_chat_epochs (room_id, epoch, commitment) values (room, active_epoch, key_commitment);
  elsif not exists (
    select 1 from public.room_chat_envelopes e
    where e.room_id = room and e.epoch = active_epoch and e.recipient_id = publisher.user_id
      and e.recipient_key = publisher.public_key and e.membership = publisher.chat_membership
      and (publisher.device_join is null or e.device_join = publisher.device_join)
  ) then
    return false;
  end if;

  if not exists (select 1 from public.room_chat_epochs k where k.room_id = room and k.epoch = active_epoch
    and k.commitment = key_commitment) then return false; end if;

  insert into public.room_chat_envelopes (room_id, epoch, recipient_id, recipient_key, membership, device_join, publisher_key, envelope)
    values (room, active_epoch, recipient.user_id, recipient.public_key, recipient.chat_membership,
      recipient.device_join, publisher.public_key, key_envelope)
    on conflict do nothing;
  if found then
    perform realtime.send(jsonb_build_object('peer', recipient.peer_id), 'room-chat-key', 'synq:social:' || room::text, true);
  end if;
  return true;
end;
$$;

create function public.recover_room_chat_key(room uuid, expected_epoch uuid, requester_peer uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid := public.active_room_chat_epoch(room);
begin
  if expected_epoch is distinct from active_epoch or not exists (
    select 1 from public.eligible_room_chat_devices d join public.rooms r on r.id = d.room_id
    where d.room_id = room and d.peer_id = requester_peer and d.user_id = auth.uid()
      and d.auth_session_id = (auth.jwt()->>'session_id')::uuid
      and d.user_id in (r.host_id, coalesce(r.controller_id, r.host_id))
  ) then return false; end if;

  -- Prefer an online device that can rewrap the existing key. If none is
  -- available, restore new messages by changing epochs and keep the old envelopes.
  if exists (
    select 1 from public.eligible_room_chat_devices d
    join public.room_live_members l on l.room_id = d.room_id and l.user_id = d.user_id
    join public.room_chat_envelopes e on e.room_id = d.room_id and e.epoch = active_epoch
      and e.recipient_id = d.user_id and e.recipient_key = d.public_key and e.membership = d.chat_membership
      and (d.device_join is null or e.device_join = d.device_join)
    where d.room_id = room and d.peer_id <> requester_peer and l.seen_at > now() - interval '25 seconds'
  ) then return false; end if;

  update public.rooms r set chat_key_epoch = gen_random_uuid() where r.id = room and r.chat_key_epoch = active_epoch;
  return found;
end;
$$;

revoke all on function public.recover_room_chat_key(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.recover_room_chat_key(uuid,uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
