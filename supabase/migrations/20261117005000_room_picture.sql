begin;

alter table public.rooms add column picture text
  check (picture is null or (
    char_length(picture) <= 32768 and picture ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$'
  ));

create function public.set_room_picture(room uuid, new_picture text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.rooms r set picture = new_picture where r.id = room and r.host_id = auth.uid();
  if not found then raise insufficient_privilege; end if;
  perform realtime.send('{}'::jsonb, 'room-picture', 'synq:social:' || room::text, true);
end;
$$;

revoke all on function public.set_room_picture(uuid,text) from public, anon, authenticated;
grant execute on function public.set_room_picture(uuid,text) to authenticated;

notify pgrst, 'reload schema';
commit;
