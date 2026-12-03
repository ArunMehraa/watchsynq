begin;

create table public.room_music_starts (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  start_id uuid not null,
  control_epoch integer not null,
  expected uuid[] not null,
  ready uuid[] not null default '{}',
  deadline timestamptz not null,
  starts_at timestamptz
);
alter table public.room_music_starts enable row level security;
revoke all on public.room_music_starts from public, anon, authenticated;

create function public.begin_room_music_start(room uuid, start_id uuid, connected_users uuid[])
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
  participants uuid[];
begin
  select r.* into entry from public.rooms r where r.id = room for share;
  if not found or auth.uid() is distinct from coalesce(entry.controller_id, entry.host_id)
     or not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if start_id is null or coalesce(cardinality(connected_users), 0) > 200 then raise invalid_parameter_value; end if;
  select array_agg(distinct m.user_id) into participants from public.room_members m
    where m.room_id = room and m.user_id = any(coalesce(connected_users, '{}'::uuid[]))
      and (m.device_lease_until is null or m.device_lease_until > clock_timestamp());
  participants := array_append(array_remove(coalesce(participants, '{}'::uuid[]), auth.uid()), auth.uid());
  insert into public.room_music_starts as current_start (room_id, start_id, control_epoch, expected, deadline)
    values (room, start_id, entry.control_epoch, participants, clock_timestamp() + interval '3 seconds')
  on conflict (room_id) do update set start_id = excluded.start_id, control_epoch = excluded.control_epoch,
    expected = excluded.expected, ready = '{}', deadline = excluded.deadline, starts_at = null
    where current_start.start_id <> excluded.start_id;
  return true;
end;
$$;

create function public.room_music_player_ready(room uuid, requested_start uuid, player_ready boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  check_in public.room_music_starts;
  sampled timestamptz;
begin
  if auth.uid() is null or not public.is_synq_member(room) then raise insufficient_privilege; end if;
  select m.* into check_in from public.room_music_starts m
    join public.rooms r on r.id = m.room_id and r.control_epoch = m.control_epoch
    where m.room_id = room and m.start_id = requested_start
      and m.deadline > clock_timestamp() - interval '1 minute'
    for update of m;
  if not found then return null; end if;
  sampled := clock_timestamp();
  if check_in.starts_at is null then
    if player_ready and auth.uid() = any(check_in.expected) and not (auth.uid() = any(check_in.ready)) then
      check_in.ready := array_append(check_in.ready, auth.uid());
      update public.room_music_starts set ready = check_in.ready where room_id = room;
    end if;
    if check_in.ready @> check_in.expected or sampled >= check_in.deadline then
      check_in.starts_at := sampled + interval '350 milliseconds';
      update public.room_music_starts set starts_at = check_in.starts_at where room_id = room;
      perform realtime.send(jsonb_build_object('start_id', requested_start,
        'starts_at', extract(epoch from check_in.starts_at) * 1000),
        'start_playback', 'synq:social:' || room::text, true);
    end if;
  end if;
  return jsonb_build_object('starts_at', extract(epoch from check_in.starts_at) * 1000,
    'server_now', extract(epoch from sampled) * 1000,
    'deadline', extract(epoch from check_in.deadline) * 1000);
end;
$$;

revoke all on function public.begin_room_music_start(uuid,uuid,uuid[]), public.room_music_player_ready(uuid,uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.begin_room_music_start(uuid,uuid,uuid[]), public.room_music_player_ready(uuid,uuid,boolean)
  to authenticated;

notify pgrst, 'reload schema';
commit;
