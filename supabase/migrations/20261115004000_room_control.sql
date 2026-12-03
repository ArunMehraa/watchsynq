begin;

alter table public.rooms
  add column controller_id uuid references auth.users(id) on delete set null,
  add column control_epoch integer not null default 0;

alter table public.room_members add column can_control boolean not null default false;

drop policy "Hosts can select the room video" on public.rooms;
create policy "Current controller can select the room video" on public.rooms
for update to authenticated
using (coalesce(controller_id, host_id) = (select auth.uid()))
with check (coalesce(controller_id, host_id) = (select auth.uid()));

drop policy "Synq hosts can broadcast room playback" on realtime.messages;
create policy "Synq controller can broadcast room playback" on realtime.messages
for insert to authenticated with check (
  extension = 'broadcast' and exists (
    select 1 from public.rooms r
    where coalesce(r.controller_id, r.host_id) = (select auth.uid())
      and 'synq:screening:' || r.id::text = (select realtime.topic())
  )
);

create function public.read_room_controls(room uuid)
returns table (controller_id uuid, control_epoch integer, members jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  return query
    select coalesce(r.controller_id, r.host_id), r.control_epoch,
      coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.user_id, 'name', coalesce(p.display_name, 'Viewer'), 'can_control', m.can_control
      ) order by m.joined_at, m.user_id)
      from public.room_members m left join public.profiles p on p.id = m.user_id
      where m.room_id = r.id and m.user_id <> r.host_id), '[]'::jsonb)
    from public.rooms r where r.id = room;
end;
$$;

create function public.set_room_control_access(room uuid, member uuid, allowed boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
begin
  select * into entry from public.rooms where id = room and host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if member = entry.host_id or allowed is null then raise invalid_parameter_value; end if;
  update public.room_members set can_control = allowed where room_id = room and user_id = member;
  if not found then raise no_data_found; end if;
  if not allowed and entry.controller_id = member then
    update public.rooms set controller_id = null, control_epoch = control_epoch + 1 where id = room;
  end if;
  perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
end;
$$;

create function public.claim_room_control(room uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
  caller uuid := auth.uid();
begin
  select * into entry from public.rooms where id = room for update;
  if caller is null or not found then raise insufficient_privilege; end if;
  if caller <> entry.host_id and not exists (
    select 1 from public.room_members m where m.room_id = room and m.user_id = caller and m.can_control
  ) then raise insufficient_privilege; end if;
  if coalesce(entry.controller_id, entry.host_id) = caller then return; end if;
  update public.rooms set controller_id = nullif(caller, entry.host_id), control_epoch = control_epoch + 1 where id = room;
  perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
end;
$$;

create function public.play_room_queue_item(room uuid, expected_source text, expected_item uuid, selected_item uuid)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare
  current_room public.rooms;
  next_item public.room_queue;
begin
  select * into current_room from public.rooms
    where id = room and coalesce(controller_id, host_id) = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if public.synq_source_key(current_room.media_source, current_room.video_id) is distinct from expected_source
    or current_room.queue_item_id is distinct from expected_item then
    return next current_room;
    return;
  end if;

  select q.* into next_item from public.room_queue q
    where q.room_id = room and q.played_at is null and (selected_item is null or q.id = selected_item)
    order by (select count(*) from public.room_queue_votes v where v.item_id = q.id) desc, q.added_at, q.id limit 1;
  if not found then return; end if;
  update public.room_queue set played_at = now() where id = next_item.id;
  update public.rooms set video_id = next_item.video_id, media_source = next_item.media_source, queue_item_id = next_item.id
    where id = room returning * into current_room;
  perform realtime.send('{}'::jsonb, 'queue', 'synq:social:' || room::text, true);
  return next current_room;
end;
$$;

create or replace function public.advance_media_queue(room uuid, expected_source text, expected_item uuid)
returns setof public.rooms language sql security invoker set search_path = ''
as $$
  select * from public.play_room_queue_item(room, expected_source, expected_item, null)
$$;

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
  return true;
end;
$$;

revoke all on function public.read_room_controls(uuid), public.set_room_control_access(uuid,uuid,boolean),
  public.claim_room_control(uuid), public.play_room_queue_item(uuid,text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.read_room_controls(uuid), public.set_room_control_access(uuid,uuid,boolean),
  public.claim_room_control(uuid), public.play_room_queue_item(uuid,text,uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
