begin;

create function public.remove_room_member(room uuid, member uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
begin
  select * into entry from public.rooms r where r.id = room and r.host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if member is null or member = entry.host_id then raise invalid_parameter_value; end if;

  delete from public.room_members m where m.room_id = room and m.user_id = member;
  if not found then return false; end if;

  delete from public.room_join_requests j where j.room_id = room and j.requester_id = member;
  if entry.controller_id = member then
    update public.rooms set controller_id = null, control_epoch = control_epoch + 1 where id = room;
  end if;
  perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
  return true;
end;
$$;

revoke all on function public.remove_room_member(uuid,uuid) from public, anon, authenticated;
grant execute on function public.remove_room_member(uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
