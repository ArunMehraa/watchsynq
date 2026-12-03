begin;

create function public.create_room_with_picture(room_name text, request_id uuid, new_picture text, requested_slug text default null)
returns setof public.rooms
language plpgsql security invoker set search_path = ''
as $$
declare
  entry public.rooms;
begin
  if requested_slug is null then
    select * into strict entry from public.create_room(room_name, request_id);
  else
    select * into strict entry from public.create_clubhouse(room_name, request_id, requested_slug);
  end if;

  perform public.set_room_picture(entry.id, new_picture);
  entry.picture := new_picture;
  return next entry;
end;
$$;

revoke all on function public.create_room_with_picture(text,uuid,text,text) from public, anon, authenticated;
grant execute on function public.create_room_with_picture(text,uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
