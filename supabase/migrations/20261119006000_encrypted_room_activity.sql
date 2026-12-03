begin;

create policy "Members receive encrypted room activity" on realtime.messages
for select to authenticated using (
  extension = 'broadcast' and exists (
    select 1 from public.room_members m where m.user_id = (select auth.uid())
      and (select realtime.topic()) = 'synq:activity:' || m.room_id::text
      and public.is_synq_member(m.room_id)
  )
);

create function public.announce_room_activity_epoch()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send(jsonb_build_object('epoch', new.chat_key_epoch), 'activity-key-changed',
    'synq:activity:' || new.id::text, true);
  return new;
end;
$$;

create trigger announce_room_activity_epoch after update of chat_key_epoch on public.rooms
for each row when (old.chat_key_epoch is distinct from new.chat_key_epoch)
execute function public.announce_room_activity_epoch();

create function public.publish_room_activity(room uuid, expected_epoch uuid, author_peer uuid,
  expected_control_epoch integer, scope text, packet_number integer, encrypted_payload text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid := public.active_room_chat_epoch(room);
  room_control public.rooms;
begin
  if expected_epoch is distinct from active_epoch then return 'key-changed'; end if;
  select * into strict room_control from public.rooms r where r.id = room;
  if expected_control_epoch is distinct from room_control.control_epoch then return 'control-changed'; end if;
  if scope is null or scope not in ('controller', 'participant', 'pointer')
    or packet_number is null or packet_number <= 0 or encrypted_payload is null
    or char_length(encrypted_payload) not between 40 and 48000 or encrypted_payload !~ '^[A-Za-z0-9_-]+$'
    then raise invalid_parameter_value; end if;
  if scope = 'controller' and coalesce(room_control.controller_id, room_control.host_id) <> auth.uid() then
    return 'control-changed';
  end if;
  if not exists (
    select 1 from public.room_crypto_devices d
    join public.room_chat_envelopes e on e.room_id = d.room_id and e.recipient_id = d.user_id and e.recipient_key = d.public_key
    join public.room_members m on m.room_id = d.room_id and m.user_id = d.user_id and m.chat_membership = e.membership
    where d.room_id = room and d.peer_id = author_peer and d.user_id = auth.uid() and e.epoch = active_epoch
      and d.auth_session_id = (auth.jwt()->>'session_id')::uuid and d.expires_at > clock_timestamp()
      and (m.device_lease_until is null or exists (
        select 1 from public.device_joins j where j.id = e.device_join and j.auth_session_id = d.auth_session_id
          and j.status = 'joined' and j.expires_at > clock_timestamp()
      ))
  ) then return 'unavailable'; end if;

  perform realtime.send(jsonb_build_object('epoch', active_epoch, 'sender', author_peer,
    'controlEpoch', room_control.control_epoch, 'scope', scope, 'sequence', packet_number,
    'ciphertext', encrypted_payload), 'activity', 'synq:activity:' || room::text, true);
  return 'sent';
end;
$$;

revoke all on function public.publish_room_activity(uuid,uuid,uuid,integer,text,integer,text) from public, anon, authenticated;
revoke all on function public.announce_room_activity_epoch() from public, anon, authenticated;
grant execute on function public.publish_room_activity(uuid,uuid,uuid,integer,text,integer,text) to authenticated;

notify pgrst, 'reload schema';
commit;
