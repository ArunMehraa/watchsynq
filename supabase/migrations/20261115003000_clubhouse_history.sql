begin;

alter table public.rooms add column slug text unique
  check (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'
    and slug !~ '--'
    and slug !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$');
alter table public.rooms add column playback_id uuid not null default gen_random_uuid();

create function public.set_clubhouse_slug(room uuid, requested_slug text)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
  handle text := lower(btrim(requested_slug));
begin
  select * into entry from public.rooms where id = room and host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if handle is null or handle !~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$' or handle ~ '--'
     or handle ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise exception 'Invalid clubhouse address' using errcode = '22023';
  end if;
  if entry.slug is not null and entry.slug <> handle then
    raise exception 'This clubhouse already has a permanent address' using errcode = '22023';
  end if;
  update public.rooms set slug = handle where id = room returning * into entry;
  return next entry;
end;
$$;

create function public.create_clubhouse(room_name text, request_id uuid, requested_slug text)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare entry public.rooms;
begin
  select * into strict entry from public.create_room(room_name, request_id);
  return query select * from public.set_clubhouse_slug(entry.id, requested_slug);
end;
$$;

create function public.join_clubhouse(handle text)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare target uuid;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  select id into target from public.rooms where slug = lower(handle);
  if not found then raise no_data_found; end if;
  return query select * from public.join_room(target);
end;
$$;

create function public.rotate_room_playback()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.playback_id := gen_random_uuid();
  return new;
end;
$$;

create trigger rotate_room_playback
before update of media_source, video_id, queue_item_id on public.rooms
for each row when (
  old.media_source is distinct from new.media_source or old.video_id is distinct from new.video_id
  or old.queue_item_id is distinct from new.queue_item_id
) execute function public.rotate_room_playback();

create table public.room_watch_history (
  id uuid primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  media_source jsonb not null,
  title text,
  started_at timestamptz not null default now()
);

create index room_watch_history_recent on public.room_watch_history (room_id, started_at desc, id desc);
alter table public.room_watch_history enable row level security;
revoke all on public.room_watch_history from public, anon, authenticated;
grant select on public.room_watch_history to authenticated;
create policy "Members read their watch history" on public.room_watch_history
for select to authenticated using (public.is_synq_member(room_id));

create function public.record_room_play(room uuid, expected_source text, expected_item uuid, media_title text default null)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
  source jsonb;
  queue_title text;
begin
  select * into entry from public.rooms where id = room and host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if public.synq_source_key(entry.media_source, entry.video_id) is distinct from expected_source
    or entry.queue_item_id is distinct from expected_item then return false; end if;
  source := coalesce(entry.media_source, jsonb_build_object('kind', 'youtube', 'id', entry.video_id));
  if not public.valid_synq_media(source, true) then return false; end if;
  select title into queue_title from public.room_queue where id = entry.queue_item_id and room_id = room;
  insert into public.room_watch_history (id, room_id, media_source, title)
    values (entry.playback_id, room, source, coalesce(queue_title, left(nullif(btrim(media_title), ''), 250)))
    on conflict (id) do nothing;
  return true;
end;
$$;

revoke all on function public.set_clubhouse_slug(uuid,text), public.create_clubhouse(text,uuid,text),
  public.join_clubhouse(text), public.record_room_play(uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.set_clubhouse_slug(uuid,text), public.create_clubhouse(text,uuid,text),
  public.join_clubhouse(text), public.record_room_play(uuid,text,uuid,text) to authenticated;

notify pgrst, 'reload schema';
commit;
