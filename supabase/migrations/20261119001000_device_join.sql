begin;

create table public.device_joins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  code text not null unique,
  room_id uuid references public.rooms(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'invited', 'joined')),
  expires_at timestamptz not null default (now() + interval '10 minutes')
);

create table public.device_join_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null
);

alter table public.device_joins enable row level security;
alter table public.device_join_attempts enable row level security;
revoke all on public.device_joins, public.device_join_attempts from public, anon, authenticated;

alter table public.room_members add column device_lease_until timestamptz;

alter policy "View own memberships" on public.room_members using (
  user_id = (select auth.uid()) and (device_lease_until is null or device_lease_until > now())
);

create or replace function public.is_synq_member(room uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.room_members m
    where m.room_id = room and m.user_id = (select auth.uid())
      and (m.device_lease_until is null or m.device_lease_until > now())
  )
$$;

create function public.device_join_state(entry public.device_joins)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', (entry).id,
    'code', case when (entry).status = 'waiting' then (entry).code end,
    'status', (entry).status,
    'room_id', (entry).room_id,
    'room_name', r.name,
    'host_name', coalesce(p.display_name, 'Room host'),
    'remaining_ms', greatest(0, floor(extract(epoch from ((entry).expires_at - statement_timestamp())) * 1000))
  )
  from (values (1)) as seed(n)
  left join public.rooms r on r.id = (entry).room_id
  left join public.profiles p on p.id = r.host_id
$$;

create function public.open_device_join()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  entry public.device_joins;
  random_bytes bytea;
  new_code text;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'true' then
    raise insufficient_privilege;
  end if;

  -- One active code per guest, including repeated calls after an interrupted request.
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 1));
  select d.* into entry from public.device_joins d where d.user_id = caller for update;
  if found and entry.expires_at > clock_timestamp() and (
    entry.status <> 'joined' or public.is_synq_member(entry.room_id)
  ) then return public.device_join_state(entry); end if;

  delete from public.room_members m where m.user_id = caller and m.device_lease_until is not null;
  delete from public.device_joins d where d.user_id = caller;
  update public.profiles p set display_name = 'Guest ' || upper(left(caller::text, 4))
    where p.id = caller and p.display_name is distinct from 'Guest ' || upper(left(caller::text, 4));

  for attempt in 1..4 loop
    random_bytes := extensions.gen_random_bytes(8);
    select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(random_bytes, pos) & 31) + 1, 1), '' order by pos) into new_code
    from generate_series(0, 7) as digits(pos);
    insert into public.device_joins (user_id, code) values (caller, new_code)
    on conflict (code) do nothing returning * into entry;
    if found then return public.device_join_state(entry); end if;
  end loop;
  raise exception 'Could not allocate a device code';
end;
$$;

create function public.invite_device_to_room(room uuid, device_code text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  attempt_count integer;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or not exists (select 1 from public.rooms r where r.id = room and r.host_id = caller) then
    raise insufficient_privilege;
  end if;
  if device_code is null or device_code !~ '^[0-9A-HJKMNP-TV-Z]{8}$' then return false; end if;

  insert into public.device_join_attempts as limits (user_id, window_start, attempts)
  values (caller, statement_timestamp(), 1)
  on conflict (user_id) do update set
    window_start = case when limits.window_start <= statement_timestamp() - interval '10 minutes'
      then statement_timestamp() else limits.window_start end,
    attempts = case when limits.window_start <= statement_timestamp() - interval '10 minutes'
      then 1 else least(limits.attempts + 1, 21) end
  returning attempts into attempt_count;
  if attempt_count > 20 then return false; end if;

  update public.device_joins d set room_id = room, status = 'invited'
  where d.code = device_code and d.status = 'waiting' and d.expires_at > clock_timestamp();
  return found;
end;
$$;

create function public.update_device_join(join_id uuid, action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  entry public.device_joins;
  lease_until timestamptz;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') <> 'true' then
    raise insufficient_privilege;
  end if;
  select d.* into entry from public.device_joins d where d.user_id = caller and d.id = join_id for update;
  if not found then return null; end if;

  if action = 'leave' or entry.expires_at <= clock_timestamp() then
    delete from public.room_members m
      where m.room_id = entry.room_id and m.user_id = caller and m.device_lease_until is not null;
    if found then perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || entry.room_id::text, true); end if;
    delete from public.device_joins d where d.id = entry.id;
    return null;
  end if;

  lease_until := clock_timestamp() + interval '2 minutes';
  if action = 'accept' and entry.status = 'invited' then
    insert into public.room_members (room_id, user_id, device_lease_until)
      values (entry.room_id, caller, lease_until)
      on conflict (room_id, user_id) do nothing;
    if not found then return null; end if;
    update public.device_joins d set status = 'joined', expires_at = lease_until
      where d.id = entry.id returning d.* into entry;
    perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || entry.room_id::text, true);
  elsif action in ('read', 'accept') and entry.status = 'joined' then
    update public.room_members m set device_lease_until = lease_until
      where m.room_id = entry.room_id and m.user_id = caller and m.device_lease_until > clock_timestamp();
    if not found then
      delete from public.device_joins d where d.id = entry.id;
      return null;
    end if;
    update public.device_joins d set expires_at = lease_until where d.id = entry.id returning d.* into entry;
  end if;

  return public.device_join_state(entry);
end;
$$;

revoke all on function public.device_join_state(public.device_joins), public.open_device_join(),
  public.invite_device_to_room(uuid,text), public.update_device_join(uuid,text) from public, anon, authenticated;
grant execute on function public.open_device_join(), public.invite_device_to_room(uuid,text),
  public.update_device_join(uuid,text) to authenticated;

-- The previous standalone screen used a separate admission API.
drop function if exists public.open_family_screen(uuid,uuid,text,text);
drop function if exists public.claim_family_screen(text,uuid,text);
drop function if exists public.update_family_screen(uuid,text,uuid,text);

create or replace function public.create_room(room_name text, request_id uuid)
returns setof public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  new_room public.rooms;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then
    raise exception 'Sign in to create a room.' using errcode = '42501';
  end if;

  if room_name is null or char_length(btrim(room_name)) not between 1 and 64 then
    raise exception 'Enter a room name between 1 and 64 characters.' using errcode = '22023';
  end if;

  insert into public.rooms (host_id, creation_key, name)
  values (caller, request_id, btrim(room_name))
  on conflict (host_id, creation_key) do nothing
  returning * into new_room;

  if not found then
    select * into strict new_room from public.rooms
    where host_id = caller and creation_key = request_id;
  end if;

  insert into public.room_members (room_id, user_id)
  values (new_room.id, caller) on conflict do nothing;

  return next new_room;
end;
$$;

create or replace function public.request_room_access(address text, submit boolean default true, retry_denied boolean default false)
returns table (status text, room_name text, retry_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  normalized text := lower(btrim(address));
  entry public.rooms;
  request public.room_join_requests;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then raise insufficient_privilege; end if;
  if normalized ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
    select * into entry from public.rooms where id = normalized::uuid;
  elsif normalized ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(normalized) between 3 and 48 then
    select * into entry from public.rooms where slug = normalized;
  end if;
  if entry.id is null then return query select 'missing'::text, null::text, null::timestamptz; return; end if;
  if public.is_synq_member(entry.id) then
    return query select 'ready'::text, entry.name, null::timestamptz;
    return;
  end if;

  select * into request from public.room_join_requests j where j.room_id = entry.id and j.requester_id = caller;
  if submit and (request.room_id is null or (retry_denied and request.status = 'denied' and request.decided_at <= now() - interval '5 minutes')) then
    perform 1 from public.rooms where id = entry.id for no key update;
    if not found then return query select 'missing'::text, null::text, null::timestamptz; return; end if;
    if public.is_synq_member(entry.id) then
      return query select 'ready'::text, entry.name, null::timestamptz;
      return;
    end if;

    insert into public.room_join_requests as j (room_id, requester_id)
    values (entry.id, caller)
    on conflict (room_id, requester_id) do update
      set status = 'pending', requested_at = clock_timestamp(), decided_at = null
      where retry_denied and j.status = 'denied' and j.decided_at <= now() - interval '5 minutes'
    returning * into request;
    if found then
      perform realtime.send('{}'::jsonb, 'join-requests', 'synq:room-requests:' || entry.id::text, true);
    else
      select * into request from public.room_join_requests j where j.room_id = entry.id and j.requester_id = caller;
    end if;
  end if;

  return query select coalesce(request.status, 'available'), entry.name,
    case when request.status = 'denied' then request.decided_at + interval '5 minutes' end;
end;
$$;

create or replace function public.resolve_room_invite_code(code text)
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from public.rooms
  where (select auth.uid()) is not null and not (coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true') and invite_code = upper(code)
$$;

create or replace function public.join_clubhouse(handle text)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare target uuid;
begin
  if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' then raise insufficient_privilege; end if;
  select id into target from public.rooms where slug = lower(handle);
  if not found then raise no_data_found; end if;
  return query select * from public.join_room(target);
end;
$$;

create or replace function public.read_room_controls(room uuid)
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
      where m.room_id = r.id and m.user_id <> r.host_id
        and (m.device_lease_until is null or m.device_lease_until > now())), '[]'::jsonb)
    from public.rooms r where r.id = room;
end;
$$;

create or replace function public.set_room_control_access(room uuid, member uuid, allowed boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
begin
  select * into entry from public.rooms where id = room and host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if member = entry.host_id or allowed is null then raise invalid_parameter_value; end if;
  update public.room_members set can_control = allowed where room_id = room and user_id = member
    and (device_lease_until is null or device_lease_until > now());
  if not found then raise no_data_found; end if;
  if not allowed and entry.controller_id = member then
    update public.rooms set controller_id = null, control_epoch = control_epoch + 1 where id = room;
  end if;
  perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
end;
$$;

create or replace function public.send_room_playback_command(room uuid, expected_source text, expected_item uuid,
  command text, value double precision default null, queue_item uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
begin
  select * into entry from public.rooms where id = room for update;
  if not found or not exists (
    select 1 from public.room_members m where m.room_id = room and m.user_id = auth.uid() and m.can_control
      and (m.device_lease_until is null or m.device_lease_until > now())
  ) then raise insufficient_privilege; end if;
  if public.synq_source_key(entry.media_source, entry.video_id) is distinct from expected_source
    or entry.queue_item_id is distinct from expected_item then raise invalid_parameter_value; end if;
  if command is null or command not in ('play', 'pause', 'seek', 'rate', 'queue')
    or (command = 'seek' and (value is null or value < 0 or value > 864000))
    or (command = 'rate' and (value is null or value < 0.25 or value > 4))
    then raise invalid_parameter_value; end if;

  perform realtime.send(jsonb_build_object(
    'command', command, 'value', value, 'item', queue_item,
    'source', expected_source, 'queueItemId', expected_item, 'controlEpoch', entry.control_epoch
  ), 'playback-command', 'synq:screening:' || room::text, true);
end;
$$;

notify pgrst, 'reload schema';
commit;
