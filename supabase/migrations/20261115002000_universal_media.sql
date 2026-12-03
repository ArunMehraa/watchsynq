begin;

alter table public.rooms add column media_source jsonb;
alter table public.room_queue add column media_source jsonb;
alter table public.room_queue alter column video_id drop not null;
grant update (media_source) on public.rooms to authenticated;

create function public.valid_synq_media(media jsonb, allow_local boolean)
returns boolean language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_typeof(media) = 'object' and octet_length(media::text) <= 4200 and
    case media->>'kind'
      when 'youtube' then media->>'id' ~ '^[A-Za-z0-9_-]{11}$'
      when 'vimeo' then media->>'id' ~ '^[0-9]{1,16}$'
        and (not (media ? 'hash') or media->>'hash' ~ '^[A-Za-z0-9]{1,64}$')
      when 'twitch' then media->>'id' ~ '^[a-z0-9_]{1,25}$'
      when 'direct' then media->>'url' ~* '^https://[^/@?#[:space:]]+(/[^?#[:space:]]*)+\.(mp4|webm|mkv)([?#].*)?$'
      when 'hls' then media->>'url' ~* '^https://[^/@?#[:space:]]+(/[^?#[:space:]]*)+\.m3u8([?#].*)?$'
      when 'local' then allow_local and media->>'digest' ~ '^[a-f0-9]{64}$'
        and char_length(media->>'name') between 1 and 250
      else false
    end, false)
$$;

create function public.synq_source_key(media jsonb, youtube text)
returns text language sql immutable set search_path = ''
as $$
  select coalesce(
    case media->>'kind'
      when 'youtube' then 'youtube:' || (media->>'id')
      when 'vimeo' then 'vimeo:' || (media->>'id') || coalesce(':' || (media->>'hash'), '')
      when 'twitch' then 'twitch:' || (media->>'id')
      when 'direct' then 'direct:' || (media->>'url')
      when 'hls' then 'hls:' || (media->>'url')
      when 'local' then 'local:' || (media->>'digest')
    end, 'youtube:' || youtube)
$$;

alter table public.rooms add constraint rooms_media_source_check
check (media_source is null or public.valid_synq_media(media_source, true));
alter table public.room_queue add constraint room_queue_media_source_check check (
  (media_source is null and video_id is not null) or public.valid_synq_media(media_source, false)
);
alter table public.room_chat drop constraint room_chat_video_id_check;
alter table public.room_chat add constraint room_chat_media_key_check check (
  video_id is null or (char_length(video_id) <= 2060 and
    (video_id ~ '^[A-Za-z0-9_-]{11}$' or video_id ~ '^(youtube|vimeo|twitch|direct|hls|local):[^[:space:]]+$'))
);

create unique index room_queue_pending_source on public.room_queue
(room_id, public.synq_source_key(media_source, video_id)) where played_at is null;

create policy "Synq members receive peer coordination" on realtime.messages
for select to authenticated using (
  extension = 'broadcast' and exists (
    select 1 from public.room_members m
    where m.user_id = (select auth.uid()) and 'synq:peer:' || m.room_id::text = (select realtime.topic())
  )
);
create policy "Synq members send peer coordination" on realtime.messages
for insert to authenticated with check (
  extension = 'broadcast' and exists (
    select 1 from public.room_members m
    where m.user_id = (select auth.uid()) and 'synq:peer:' || m.room_id::text = (select realtime.topic())
  )
);

create or replace function public.consume_selected_room_video()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.queue_item_id is not null then return new; end if;
  update public.room_queue set played_at = now()
  where room_id = new.id and played_at is null
    and public.synq_source_key(media_source, video_id) = public.synq_source_key(new.media_source, new.video_id);
  if found then perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || new.id::text, true); end if;
  return new;
end;
$$;

drop trigger consume_selected_room_video on public.rooms;
create trigger consume_selected_room_video
after update of video_id, media_source on public.rooms for each row
when (new.video_id is distinct from old.video_id or new.media_source is distinct from old.media_source)
execute function public.consume_selected_room_video();

create function public.add_media_queue(room uuid, media jsonb, media_title text, media_channel text, media_duration integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  current_key text;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if not public.valid_synq_media(media, false) then raise invalid_parameter_value; end if;
  select public.synq_source_key(media_source, video_id) into current_key from public.rooms where id = room for update;
  if current_key = public.synq_source_key(media, null) then
    raise exception 'This video is already on the screen.' using errcode = '23505';
  end if;
  insert into public.room_queue (room_id, video_id, media_source, title, channel_name, duration)
  values (room, case when media->>'kind' = 'youtube' then media->>'id' end, media, media_title, media_channel, media_duration);
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
end;
$$;

create function public.read_media_queue(room uuid)
returns table (id uuid, video_id text, media_source jsonb, title text, channel_name text, duration integer, votes bigint, voted boolean)
language sql stable set search_path = ''
as $$
  select q.id, q.video_id, q.media_source, q.title, q.channel_name, q.duration, count(v.user_id),
    coalesce(bool_or(v.user_id = (select auth.uid())), false)
  from public.room_queue q left join public.room_queue_votes v on v.item_id = q.id
  where q.room_id = room and q.played_at is null
  group by q.id
  order by count(v.user_id) desc, q.added_at, q.id
  limit 100
$$;

create function public.advance_media_queue(room uuid, expected_source text, expected_item uuid)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare
  current_room public.rooms;
  next_item public.room_queue;
begin
  select * into current_room from public.rooms where id = room and host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if public.synq_source_key(current_room.media_source, current_room.video_id) is distinct from expected_source
    or current_room.queue_item_id is distinct from expected_item then
    return next current_room;
    return;
  end if;
  select q.* into next_item from public.room_queue q
  where q.room_id = room and q.played_at is null
  order by (select count(*) from public.room_queue_votes v where v.item_id = q.id) desc, q.added_at, q.id limit 1;
  if not found then return; end if;
  update public.room_queue set played_at = now() where id = next_item.id;
  update public.rooms set video_id = next_item.video_id, media_source = next_item.media_source, queue_item_id = next_item.id
  where id = room returning * into current_room;
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
  return next current_room;
end;
$$;

-- Keep the prior RPC usable for YouTube-only callers.
create or replace function public.advance_room_queue(room uuid, expected_video text, expected_item uuid)
returns setof public.rooms language sql set search_path = ''
as $$
  select * from public.advance_media_queue(room, 'youtube:' || expected_video, expected_item)
$$;

revoke all on function public.add_media_queue(uuid,jsonb,text,text,integer),
  public.read_media_queue(uuid), public.advance_media_queue(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.add_media_queue(uuid,jsonb,text,text,integer),
  public.read_media_queue(uuid), public.advance_media_queue(uuid,text,uuid) to authenticated;

commit;
