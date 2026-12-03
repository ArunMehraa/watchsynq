begin;

-- The owner publishes playback state. Granted members submit commands to that player.
update public.rooms set controller_id = null, control_epoch = control_epoch + 1
where controller_id is not null;

create or replace function public.claim_room_control(room uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.rooms r where r.id = room and r.host_id = auth.uid()) then
    raise insufficient_privilege;
  end if;
end;
$$;

create function public.send_room_playback_command(room uuid, expected_source text, expected_item uuid,
  command text, value double precision default null, queue_item uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
begin
  select * into entry from public.rooms where id = room for update;
  if not found or not exists (
    select 1 from public.room_members m where m.room_id = room and m.user_id = auth.uid() and m.can_control
  ) then raise insufficient_privilege; end if;
  if public.synq_source_key(entry.media_source, entry.video_id) is distinct from expected_source
    or entry.queue_item_id is distinct from expected_item then raise invalid_parameter_value; end if;
  if command is null or command not in ('play', 'pause', 'seek', 'rate', 'queue')
    or (command = 'seek' and (value is null or value < 0 or value > 864000))
    or (command = 'rate' and (value is null or value < 0.25 or value > 4))
    then raise invalid_parameter_value; end if;

  perform realtime.send(jsonb_build_object(
    'command', command, 'value', value, 'item', queue_item,
    'source', expected_source, 'queueItemId', expected_item, 'controlEpoch', entry.control_epoch
  ), 'playback-command', 'synq:screening:' || room::text, true);
end;
$$;

revoke all on function public.send_room_playback_command(uuid,text,uuid,text,double precision,uuid) from public, anon, authenticated;
grant execute on function public.send_room_playback_command(uuid,text,uuid,text,double precision,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
