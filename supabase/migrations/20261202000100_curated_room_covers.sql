begin;

-- Existing uploaded pictures stay stored. Only the curated covers may be written.
alter table public.rooms drop constraint rooms_picture_check;
create function public.check_room_cover() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.picture is not null and new.picture not in (
    '/transform/room-vinyl.webp', '/transform/room-observatory.webp',
    '/transform/room-library.webp', '/transform/room-conservatory.webp',
    '/transform/room-screening.webp', '/transform/rooms-stage-master.png',
    '/transform/micimage.png'
  ) then
    raise exception 'Choose a Synq room cover' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_room_cover before insert or update of picture on public.rooms
for each row execute function public.check_room_cover();

commit;
