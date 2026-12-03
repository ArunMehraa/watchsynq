alter table public.room_queue add column queued_by text;

create or replace function public.add_media_queue(room uuid, media jsonb, media_title text, media_channel text, media_duration integer)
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
  insert into public.room_queue (room_id, video_id, media_source, title, channel_name, duration, queued_by)
  values (room, case when media->>'kind' = 'youtube' then media->>'id' end, media, media_title, media_channel, media_duration, (select display_name from public.profiles where id = auth.uid()));
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
end;
$$;

drop function public.read_media_queue(uuid);
create function public.read_media_queue(room uuid)
returns table (id uuid, video_id text, media_source jsonb, title text, channel_name text, duration integer, votes bigint, voted boolean, queued_by text)
language sql stable set search_path = ''
as $$
  select q.id, q.video_id, q.media_source, q.title, q.channel_name, q.duration, count(v.user_id),
    coalesce(bool_or(v.user_id = (select auth.uid())), false), q.queued_by
  from public.room_queue q left join public.room_queue_votes v on v.item_id = q.id
  where q.room_id = room and q.played_at is null
  group by q.id
  order by count(v.user_id) desc, q.added_at, q.id
  limit 100
$$;

create function public.remove_watch_queue_item(room uuid, item uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.rooms r where r.id = room and coalesce(r.controller_id,r.host_id) = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  delete from public.room_queue q where q.room_id = room and q.id = item and q.played_at is null;
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
end;
$$;
revoke all on function public.remove_watch_queue_item(uuid,uuid), public.read_media_queue(uuid) from public, anon;
grant execute on function public.remove_watch_queue_item(uuid,uuid), public.read_media_queue(uuid) to authenticated;
