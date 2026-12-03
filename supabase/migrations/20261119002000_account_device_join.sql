begin;

alter table public.device_joins add column auth_session_id uuid;
alter table public.device_joins drop constraint device_joins_pkey;
alter table public.device_joins drop constraint device_joins_id_key;
alter table public.device_joins add primary key (id);
create unique index device_joins_auth_session on public.device_joins (user_id, auth_session_id);
create index device_joins_room_user on public.device_joins (room_id, user_id) where status = 'joined';

create function public.has_device_room_lease(room uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.device_joins d
    where d.room_id = room and d.user_id = (select auth.uid()) and d.status = 'joined'
      and d.expires_at > now()
      and (
        d.auth_session_id = (select (auth.jwt()->>'session_id')::uuid)
        or (d.auth_session_id is null and (select auth.jwt()->>'is_anonymous') = 'true')
      )
  )
$$;

revoke all on function public.has_device_room_lease(uuid) from public, anon, authenticated;
grant execute on function public.has_device_room_lease(uuid) to authenticated;

alter policy "View own memberships" on public.room_members using (
  user_id = (select auth.uid()) and (
    device_lease_until is null or (device_lease_until > now() and public.has_device_room_lease(room_id))
  )
);

create or replace function public.is_synq_member(room uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.room_members m
    where m.room_id = room and m.user_id = (select auth.uid())
      and (m.device_lease_until is null or (m.device_lease_until > now() and public.has_device_room_lease(room)))
  )
$$;

create or replace function public.open_device_join()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  auth_session uuid := (auth.jwt()->>'session_id')::uuid;
  entry public.device_joins;
  random_bytes bytea;
  new_code text;
begin
  if caller is null or auth_session is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth_session::text, 1));

  select d.* into entry from public.device_joins d
    where d.user_id = caller and d.auth_session_id = auth_session for update;
  if not found and auth.jwt()->>'is_anonymous' = 'true' then
    update public.device_joins d set auth_session_id = auth_session
      where d.user_id = caller and d.auth_session_id is null returning * into entry;
  end if;
  if entry.id is not null and entry.expires_at > clock_timestamp() and (
    entry.status <> 'joined' or public.is_synq_member(entry.room_id)
  ) then return public.device_join_state(entry); end if;

  delete from public.device_joins d where d.id = entry.id;
  if auth.jwt()->>'is_anonymous' = 'true' then
    update public.profiles p set display_name = 'Guest ' || upper(left(caller::text, 4))
      where p.id = caller and p.display_name is distinct from 'Guest ' || upper(left(caller::text, 4));
  end if;

  for attempt in 1..4 loop
    random_bytes := extensions.gen_random_bytes(8);
    select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(random_bytes, pos) & 31) + 1, 1), '' order by pos)
      into new_code from generate_series(0, 7) as digits(pos);
    insert into public.device_joins (user_id, auth_session_id, code) values (caller, auth_session, new_code)
      on conflict (code) do nothing returning * into entry;
    if found then return public.device_join_state(entry); end if;
  end loop;
  raise exception 'Could not allocate a device code';
end;
$$;

create or replace function public.update_device_join(join_id uuid, action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  auth_session uuid := (auth.jwt()->>'session_id')::uuid;
  entry public.device_joins;
  lease_until timestamptz;
begin
  if caller is null or auth_session is null then raise insufficient_privilege; end if;
  if action is null or action not in ('read', 'accept', 'leave') then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth_session::text, 1));
  select d.* into entry from public.device_joins d
    where d.user_id = caller and d.id = join_id and d.auth_session_id = auth_session;
  if not found then return null; end if;

  -- Use the same room-first lock ordering as member removal and ordinary approval.
  if entry.room_id is not null then
    perform 1 from public.rooms r where r.id = entry.room_id for no key update;
    if not found then return null; end if;
  end if;
  select d.* into entry from public.device_joins d
    where d.user_id = caller and d.id = join_id and d.auth_session_id = auth_session for update;
  if not found then return null; end if;

  if action = 'leave' or entry.expires_at <= clock_timestamp() then
    delete from public.device_joins d where d.id = entry.id;
    if entry.status = 'joined' then
      select max(d.expires_at) into lease_until from public.device_joins d
        where d.user_id = caller and d.room_id = entry.room_id and d.status = 'joined' and d.expires_at > clock_timestamp();
      if lease_until is null then
        delete from public.room_members m
          where m.room_id = entry.room_id and m.user_id = caller and m.device_lease_until is not null;
      else
        update public.room_members m set device_lease_until = lease_until
          where m.room_id = entry.room_id and m.user_id = caller and m.device_lease_until is not null;
      end if;
      if found then perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || entry.room_id::text, true); end if;
    end if;
    return null;
  end if;

  lease_until := clock_timestamp() + interval '2 minutes';
  if action = 'accept' and entry.status = 'invited' then
    insert into public.room_members as m (room_id, user_id, device_lease_until)
      values (entry.room_id, caller, lease_until)
      on conflict (room_id, user_id) do update set
        device_lease_until = case when m.device_lease_until is not null then greatest(m.device_lease_until, excluded.device_lease_until) end,
        can_control = case when m.device_lease_until <= clock_timestamp() then false else m.can_control end;
    update public.device_joins d set status = 'joined', expires_at = lease_until
      where d.id = entry.id returning d.* into entry;
    perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || entry.room_id::text, true);
  elsif entry.status = 'joined' then
    update public.room_members m
      set device_lease_until = case when m.device_lease_until is not null then greatest(m.device_lease_until, lease_until) end
      where m.room_id = entry.room_id and m.user_id = caller
        and (m.device_lease_until is null or m.device_lease_until > clock_timestamp());
    if not found then
      delete from public.device_joins d where d.id = entry.id;
      return null;
    end if;
    update public.device_joins d set expires_at = lease_until where d.id = entry.id returning d.* into entry;
  end if;
  return public.device_join_state(entry);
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
  if not found or not public.is_synq_member(room) or not exists (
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

create or replace function public.remove_room_member(room uuid, member uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
begin
  select * into entry from public.rooms r where r.id = room and r.host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;
  if member is null or member = entry.host_id then raise invalid_parameter_value; end if;

  delete from public.room_members m where m.room_id = room and m.user_id = member;
  if not found then return false; end if;

  delete from public.device_joins d where d.room_id = room and d.user_id = member;
  delete from public.room_join_requests j where j.room_id = room and j.requester_id = member;
  if entry.controller_id = member then
    update public.rooms set controller_id = null, control_epoch = control_epoch + 1 where id = room;
  end if;
  perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
  return true;
end;
$$;

create or replace function public.decide_room_join_request(room uuid, requester uuid, admit boolean)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := auth.uid();
begin
  if admit is null then raise invalid_parameter_value; end if;
  perform 1 from public.rooms where id = room and host_id = owner for no key update;
  if not found then raise insufficient_privilege; end if;
  perform 1 from public.room_join_requests j where j.room_id = room and j.requester_id = requester and j.status = 'pending';
  if not found then return false; end if;
  if admit then
    insert into public.room_members (room_id, user_id) values (room, requester)
      on conflict (room_id, user_id) do update set device_lease_until = null;
    delete from public.room_join_requests j where j.room_id = room and j.requester_id = requester;
  else
    update public.room_join_requests j set status = 'denied', decided_at = clock_timestamp()
    where j.room_id = room and j.requester_id = requester;
  end if;

  perform realtime.send('{}'::jsonb, 'join-requests', 'synq:room-requests:' || room::text, true);
  if admit then
    perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
  end if;
  return true;
end;
$$;

notify pgrst, 'reload schema';
commit;
