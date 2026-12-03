begin;

alter table public.room_chat drop constraint room_chat_entry_kind_check;
alter table public.room_chat add constraint room_chat_entry_kind_check
  check (entry_kind in ('message', 'reaction', 'playback'));

create or replace function public.record_room_play(room uuid, expected_source text, expected_item uuid, media_title text default null)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
  source jsonb;
  queue_title text;
begin
  select * into entry from public.rooms where id = room and coalesce(controller_id, host_id) = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if public.synq_source_key(entry.media_source, entry.video_id) is distinct from expected_source
    or entry.queue_item_id is distinct from expected_item then return false; end if;
  source := coalesce(entry.media_source, jsonb_build_object('kind', 'youtube', 'id', entry.video_id));
  if not public.valid_synq_media(source, true) then return false; end if;
  select title into queue_title from public.room_queue where id = entry.queue_item_id and room_id = room;
  insert into public.room_watch_history (id, room_id, media_source, title)
    values (entry.playback_id, room, source, coalesce(queue_title, left(nullif(btrim(media_title), ''), 250)))
    on conflict (id) do nothing;
  if found and public.is_synq_member(room) then
    perform public.write_synq_chat(room, gen_random_uuid(), 'started this video', null, null, 'playback');
  end if;
  return true;
end;
$$;

notify pgrst, 'reload schema';
commit;
