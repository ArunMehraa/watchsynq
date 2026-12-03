begin;

alter table public.rooms add column queue_item_id uuid;
grant update (queue_item_id) on public.rooms to authenticated;

create table public.room_chat (
  id uuid primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  author text not null,
  body text not null check (char_length(btrim(body)) between 1 and 500),
  video_id text check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  video_time integer check (video_time between 0 and 864000),
  created_at timestamptz not null default now(),
  check ((video_id is null) = (video_time is null))
);
create index room_chat_recent on public.room_chat (room_id, created_at desc, id);

create table public.room_queue (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  video_id text not null check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null check (char_length(btrim(title)) between 1 and 250),
  channel_name text check (char_length(channel_name) <= 150),
  duration integer check (duration between 0 and 864000),
  added_at timestamptz not null default now(),
  played_at timestamptz
);
create unique index room_queue_pending_video on public.room_queue (room_id, video_id) where played_at is null;
create index room_queue_pending on public.room_queue (room_id, added_at, id) where played_at is null;

create table public.room_queue_votes (
  item_id uuid not null references public.room_queue(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (item_id, user_id)
);

alter table public.room_chat enable row level security;
alter table public.room_queue enable row level security;
alter table public.room_queue_votes enable row level security;
revoke all on public.room_chat, public.room_queue, public.room_queue_votes from public, anon, authenticated;
grant select on public.room_chat, public.room_queue, public.room_queue_votes to authenticated;

create function public.is_synq_member(room uuid) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.room_members m where m.room_id = room and m.user_id = (select auth.uid()))
$$;

create policy "Members read room chat" on public.room_chat
for select to authenticated using (public.is_synq_member(room_id));
create policy "Members read room queue" on public.room_queue
for select to authenticated using (public.is_synq_member(room_id));
create policy "Members read room votes" on public.room_queue_votes
for select to authenticated using (
  exists (select 1 from public.room_queue q where q.id = item_id and public.is_synq_member(q.room_id))
);

create policy "Synq members receive social broadcasts" on realtime.messages
for select to authenticated using (
  extension = 'broadcast' and exists (
    select 1 from public.room_members m
    where m.user_id = (select auth.uid()) and 'synq:social:' || m.room_id::text = (select realtime.topic())
  )
);

create function public.send_room_chat(room uuid, message_id uuid, message_body text, media_id text, media_time integer)
returns setof public.room_chat language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  message public.room_chat;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  insert into public.room_chat (id, room_id, user_id, author, body, video_id, video_time)
  values (message_id, room, caller,
    coalesce((select display_name from public.profiles where id = caller), 'Viewer'),
    btrim(message_body), media_id, media_time)
  on conflict (id) do nothing returning * into message;
  if found then
    perform realtime.send(to_jsonb(message), 'chat', 'synq:social:' || room::text, true);
  else
    select * into strict message from public.room_chat where id = message_id and room_id = room and user_id = caller;
  end if;
  return next message;
end;
$$;

create function public.add_room_queue(room uuid, media_id text, media_title text, media_channel text, media_duration integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  current_video text;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  select video_id into current_video from public.rooms where id = room for update;
  if current_video = media_id then
    raise exception 'This video is already on the screen.' using errcode = '23505';
  end if;
  insert into public.room_queue (room_id, video_id, title, channel_name, duration)
  values (room, media_id, media_title, media_channel, media_duration);
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
end;
$$;

create function public.set_room_vote(item uuid, voted boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  room uuid;
  caller uuid := auth.uid();
begin
  select room_id into room from public.room_queue where id = item;
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  perform 1 from public.rooms where id = room for update;
  if not exists (select 1 from public.room_queue where id = item and played_at is null) then return; end if;

  if voted then
    insert into public.room_queue_votes (item_id, user_id) values (item, caller) on conflict do nothing;
  else
    delete from public.room_queue_votes where item_id = item and user_id = caller;
  end if;
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
end;
$$;

create function public.read_room_queue(room uuid)
returns table (id uuid, video_id text, title text, channel_name text, duration integer, votes bigint, voted boolean)
language sql stable set search_path = ''
as $$
  select q.id, q.video_id, q.title, q.channel_name, q.duration, count(v.user_id), coalesce(bool_or(v.user_id = (select auth.uid())), false)
  from public.room_queue q left join public.room_queue_votes v on v.item_id = q.id
  where q.room_id = room and q.played_at is null
  group by q.id
  order by count(v.user_id) desc, q.added_at, q.id
  limit 100
$$;

create function public.consume_selected_room_video()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.room_queue set played_at = now()
  where room_id = new.id and video_id = new.video_id and played_at is null;
  if found then
    perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || new.id::text, true);
  end if;
  return new;
end;
$$;

revoke all on function public.consume_selected_room_video() from public, anon, authenticated;
create trigger consume_selected_room_video
after update of video_id on public.rooms for each row
when (new.queue_item_id is null and new.video_id is distinct from old.video_id)
execute function public.consume_selected_room_video();

create function public.advance_room_queue(room uuid, expected_video text, expected_item uuid)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare
  current_room public.rooms;
  next_item public.room_queue;
begin
  select * into current_room from public.rooms where id = room and host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if current_room.video_id is distinct from expected_video or current_room.queue_item_id is distinct from expected_item then
    return next current_room;
    return;
  end if;

  select q.* into next_item from public.room_queue q
  where q.room_id = room and q.played_at is null
  order by (select count(*) from public.room_queue_votes v where v.item_id = q.id) desc, q.added_at, q.id
  limit 1;
  if not found then return; end if;

  update public.room_queue set played_at = now() where id = next_item.id;
  update public.rooms set video_id = next_item.video_id, queue_item_id = next_item.id
  where id = room returning * into current_room;
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
  return next current_room;
end;
$$;

revoke all on function public.is_synq_member(uuid), public.send_room_chat(uuid,uuid,text,text,integer),
  public.add_room_queue(uuid,text,text,text,integer), public.set_room_vote(uuid,boolean),
  public.read_room_queue(uuid), public.advance_room_queue(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.is_synq_member(uuid), public.send_room_chat(uuid,uuid,text,text,integer),
  public.add_room_queue(uuid,text,text,text,integer), public.set_room_vote(uuid,boolean),
  public.read_room_queue(uuid), public.advance_room_queue(uuid,text,uuid) to authenticated;

commit;
