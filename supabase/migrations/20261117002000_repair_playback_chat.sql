begin;

-- Restore the playback history objects on projects missing the clubhouse history schema.
alter table public.rooms add column if not exists playback_id uuid not null default gen_random_uuid();

create or replace function public.rotate_room_playback()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.playback_id := gen_random_uuid();
  return new;
end;
$$;

drop trigger if exists rotate_room_playback on public.rooms;
create trigger rotate_room_playback
before update of media_source, video_id, queue_item_id on public.rooms
for each row when (
  old.media_source is distinct from new.media_source or old.video_id is distinct from new.video_id
  or old.queue_item_id is distinct from new.queue_item_id
) execute function public.rotate_room_playback();

create table if not exists public.room_watch_history (
  id uuid primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  media_source jsonb not null,
  title text,
  started_at timestamptz not null default now()
);

create index if not exists room_watch_history_recent on public.room_watch_history (room_id, started_at desc, id desc);
alter table public.room_watch_history enable row level security;
revoke all on public.room_watch_history from public, anon, authenticated;
grant select on public.room_watch_history to authenticated;
drop policy if exists "Members read their watch history" on public.room_watch_history;
create policy "Members read their watch history" on public.room_watch_history
for select to authenticated using (public.is_synq_member(room_id));

-- Chat announcement state must survive chat clearing and be independent of history insertion.
alter table public.room_watch_history add column if not exists playback_chat_recorded boolean not null default false;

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
  if public.is_synq_member(room) then
    update public.room_watch_history
      set playback_chat_recorded = true
      where id = entry.playback_id and room_id = room and not playback_chat_recorded;
    if found then
      perform public.write_synq_chat(room, gen_random_uuid(), 'started this video', null, null, 'playback');
    end if;
  end if;
  return true;
end;
$$;

notify pgrst, 'reload schema';
commit;
