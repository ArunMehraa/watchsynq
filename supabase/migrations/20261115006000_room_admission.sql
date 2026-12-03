begin;

create table public.room_join_requests (
  room_id uuid not null references public.rooms(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'denied')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (room_id, requester_id)
);

alter table public.room_join_requests enable row level security;
revoke all on public.room_join_requests from public, anon, authenticated;

create policy "Users receive their own admission notifications" on realtime.messages
for select to authenticated using (
  extension = 'broadcast'
  and (select realtime.topic()) = 'synq:admissions:' || (select auth.uid())::text
);

create function public.request_room_access(address text, submit boolean default true, retry_denied boolean default false)
returns table (status text, room_name text, retry_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  normalized text := lower(btrim(address));
  entry public.rooms;
  request public.room_join_requests;
begin
  if caller is null then raise insufficient_privilege; end if;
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
      perform realtime.send('{}'::jsonb, 'join-requests', 'synq:admissions:' || entry.host_id::text, true);
    else
      select * into request from public.room_join_requests j where j.room_id = entry.id and j.requester_id = caller;
    end if;
  end if;

  return query select coalesce(request.status, 'available'), entry.name,
    case when request.status = 'denied' then request.decided_at + interval '5 minutes' end;
end;
$$;

create function public.read_join_requests()
returns table (room_id uuid, room_name text, requester_id uuid, requester_name text, requested_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select j.room_id, r.name, j.requester_id, coalesce(p.display_name, 'Viewer'), j.requested_at
  from public.room_join_requests j
  join public.rooms r on r.id = j.room_id
  left join public.profiles p on p.id = j.requester_id
  where r.host_id = (select auth.uid()) and j.status = 'pending'
  order by j.requested_at, j.requester_id
$$;

create function public.decide_room_join_request(room uuid, requester uuid, admit boolean)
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
    insert into public.room_members (room_id, user_id) values (room, requester) on conflict do nothing;
    delete from public.room_join_requests j where j.room_id = room and j.requester_id = requester;
  else
    update public.room_join_requests j set status = 'denied', decided_at = clock_timestamp()
    where j.room_id = room and j.requester_id = requester;
  end if;

  perform realtime.send('{}'::jsonb, 'join-requests', 'synq:admissions:' || owner::text, true);
  if admit then
    perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
  end if;
  return true;
end;
$$;

-- Legacy invite clients can request access but cannot bypass approval.
create or replace function public.join_room(invite_id uuid)
returns setof public.rooms language plpgsql security definer set search_path = ''
as $$
declare
  admission text;
begin
  select access.status into admission from public.request_room_access(invite_id::text) access;
  if admission = 'missing' then raise no_data_found; end if;
  if admission = 'ready' then return query select * from public.rooms where id = invite_id; end if;
end;
$$;

revoke all on function public.request_room_access(text,boolean,boolean), public.read_join_requests(),
  public.decide_room_join_request(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.request_room_access(text,boolean,boolean), public.read_join_requests(),
  public.decide_room_join_request(uuid,uuid,boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
