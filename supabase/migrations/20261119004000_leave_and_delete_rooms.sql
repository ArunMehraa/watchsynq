begin;

create policy "Users receive their own room directory updates" on realtime.messages
for select to authenticated using (
  extension = 'broadcast' and (select realtime.topic()) = 'synq:room-directory:' || (select auth.uid())::text
);

create function public.leave_room(room uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  caller_session uuid := (auth.jwt()->>'session_id')::uuid;
  entry public.rooms;
  membership public.room_members;
  joining uuid;
begin
  if caller is null or caller_session is null then raise insufficient_privilege; end if;
  -- Device-code updates use the same session-first lock order.
  perform pg_advisory_xact_lock(hashtextextended(caller_session::text, 1));
  select * into entry from public.rooms r where r.id = room for update;
  if not found then return true; end if;
  if entry.host_id = caller then raise insufficient_privilege; end if;

  select * into membership from public.room_members m where m.room_id = room and m.user_id = caller;
  if not found then return true; end if;
  if membership.device_lease_until is not null then
    select d.id into joining from public.device_joins d
      where d.room_id = room and d.user_id = caller and d.auth_session_id = caller_session and d.status = 'joined';
    if joining is null then return true; end if;
    perform public.update_device_join(joining, 'leave');
    delete from public.room_crypto_devices d
      where d.room_id = room and d.user_id = caller and d.auth_session_id = caller_session;
    if exists (select 1 from public.room_members m where m.room_id = room and m.user_id = caller) then
      -- Other joined sessions still need replacement media keys.
      perform realtime.send('{}'::jsonb, 'room-device-left', 'synq:social:' || room::text, true);
    elsif entry.controller_id = caller then
      update public.rooms set controller_id = null, control_epoch = control_epoch + 1 where id = room;
    end if;
    return true;
  end if;

  delete from public.room_members m where m.room_id = room and m.user_id = caller;
  delete from public.device_joins d where d.room_id = room and d.user_id = caller;
  delete from public.room_crypto_devices d where d.room_id = room and d.user_id = caller;
  delete from public.room_join_requests j where j.room_id = room and j.requester_id = caller;
  if entry.controller_id = caller then
    update public.rooms set controller_id = null, control_epoch = control_epoch + 1 where id = room;
  end if;
  perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
  perform realtime.send(jsonb_build_object('room_id', room), 'room-removed', 'synq:room-directory:' || caller::text, true);
  return true;
end;
$$;

create function public.delete_room(room uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  owner_id uuid;
begin
  if caller is null then raise insufficient_privilege; end if;
  select r.host_id into owner_id from public.rooms r where r.id = room for update;
  if not found then return true; end if;
  if owner_id <> caller then raise insufficient_privilege; end if;

  perform realtime.send(jsonb_build_object('room_id', room), 'room-removed', 'synq:room-directory:' || m.user_id::text, true)
    from public.room_members m where m.room_id = room;
  -- Cascades through memberships, chat and embedded attachments, history, queue and votes, and device records.
  delete from public.rooms r where r.id = room;
  return true;
end;
$$;

revoke all on function public.leave_room(uuid), public.delete_room(uuid) from public, anon, authenticated;
grant execute on function public.leave_room(uuid), public.delete_room(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
