begin;

create table public.room_crypto_devices (
  room_id uuid not null references public.rooms(id) on delete cascade,
  peer_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  auth_session_id uuid not null,
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{87}$'),
  expires_at timestamptz not null,
  primary key (room_id, peer_id)
);

create index room_crypto_devices_session_idx on public.room_crypto_devices (room_id, auth_session_id);
create index room_crypto_devices_expiry_idx on public.room_crypto_devices (room_id, expires_at);
alter table public.room_crypto_devices enable row level security;
revoke all on public.room_crypto_devices from public, anon, authenticated;

create function public.register_room_crypto_device(room uuid, peer uuid, device_key text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  caller_session uuid := (auth.jwt()->>'session_id')::uuid;
begin
  if caller is null or caller_session is null or not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if peer is null or device_key is null or device_key !~ '^[A-Za-z0-9_-]{87}$' then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(room::text || caller_session::text, 3));
  delete from public.room_crypto_devices d
    where d.room_id = room and d.expires_at <= now();
  if (select count(*) from public.room_crypto_devices d
    where d.room_id = room and d.auth_session_id = caller_session and d.peer_id <> peer) >= 8 then
    return false;
  end if;
  insert into public.room_crypto_devices as d (room_id, peer_id, user_id, auth_session_id, public_key, expires_at)
    values (room, peer, caller, caller_session, device_key, now() + interval '2 minutes')
    on conflict (room_id, peer_id) do update set expires_at = excluded.expires_at
      where d.user_id = caller and d.auth_session_id = caller_session and d.public_key = device_key;
  return found;
end;
$$;

create function public.read_room_crypto_devices(room uuid, target_peer uuid default null)
returns table (peer_id uuid, user_id uuid, display_name text, public_key text)
language sql stable security definer set search_path = ''
as $$
  select d.peer_id, d.user_id, coalesce(p.display_name, 'Viewer'), d.public_key
  from public.room_crypto_devices d
  join public.room_members m on m.room_id = d.room_id and m.user_id = d.user_id
  left join public.profiles p on p.id = d.user_id
  where public.is_synq_member(room) and d.room_id = room and d.expires_at > now()
    and (target_peer is null or d.peer_id = target_peer)
    and (m.device_lease_until is null or (m.device_lease_until > now() and exists (
      select 1 from public.device_joins j
      where j.room_id = d.room_id and j.user_id = d.user_id and j.auth_session_id = d.auth_session_id
        and j.status = 'joined' and j.expires_at > now()
    )))
  order by d.expires_at desc, d.peer_id
  limit 80
$$;

revoke all on function public.register_room_crypto_device(uuid,uuid,text),
  public.read_room_crypto_devices(uuid,uuid) from public, anon, authenticated;
grant execute on function public.register_room_crypto_device(uuid,uuid,text),
  public.read_room_crypto_devices(uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
