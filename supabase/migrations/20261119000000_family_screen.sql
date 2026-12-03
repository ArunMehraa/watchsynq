begin;

create table public.family_screens (
  id uuid primary key,
  capability_hash bytea not null,
  code text not null unique check (code ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
  display_commitment text not null,
  display_key text,
  room_id uuid references public.rooms(id) on delete cascade,
  controller_id uuid references auth.users(id) on delete cascade,
  controller_name text,
  room_name text,
  commitment text,
  controller_key text,
  confirmation text,
  acceptance text,
  status text not null default 'waiting',
  expires_at timestamptz not null default (now() + interval '10 minutes')
);

create index family_screens_expiry_idx on public.family_screens (expires_at);

create table public.family_screen_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  attempts integer not null
);

alter table public.family_screens enable row level security;
alter table public.family_screen_attempts enable row level security;
revoke all on public.family_screens, public.family_screen_attempts from public, anon, authenticated;

create function public.family_screen_state(screen public.family_screens)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', (screen).id, 'status', (screen).status, 'room_id', (screen).room_id,
    'room_name', (screen).room_name, 'controller_id', (screen).controller_id,
    'controller_name', (screen).controller_name, 'display_commitment', (screen).display_commitment,
    'display_key', (screen).display_key, 'commitment', (screen).commitment, 'controller_key', (screen).controller_key,
    'confirmation', (screen).confirmation, 'acceptance', (screen).acceptance
  );
$$;

create function public.open_family_screen(screen_id uuid, capability uuid, pairing_code text, key_commitment text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if screen_id is null or capability is null or pairing_code is null
    or pairing_code !~ '^[0-9A-HJKMNP-TV-Z]{8}$'
    or key_commitment is null or key_commitment !~ '^[A-Za-z0-9_-]{43}$' then
    return false;
  end if;

  delete from public.family_screens where expires_at <= statement_timestamp();
  insert into public.family_screens (id, capability_hash, code, display_commitment)
  values (screen_id, extensions.digest(capability::text, 'sha256'), pairing_code, key_commitment)
  on conflict do nothing;
  return found;
end;
$$;

create function public.claim_family_screen(pairing_code text, room uuid, key_commitment text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  owned_room public.rooms;
  screen public.family_screens;
  attempt_count integer;
begin
  if caller is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or pairing_code is null or pairing_code !~ '^[0-9A-HJKMNP-TV-Z]{8}$'
    or key_commitment is null or key_commitment !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;

  select r.* into owned_room from public.rooms r where r.id = room and r.host_id = caller;
  if not found then return null; end if;

  insert into public.family_screen_attempts as limits (user_id, window_start, attempts)
  values (caller, statement_timestamp(), 1)
  on conflict (user_id) do update set
    window_start = case when limits.window_start <= statement_timestamp() - interval '10 minutes'
      then statement_timestamp() else limits.window_start end,
    attempts = case when limits.window_start <= statement_timestamp() - interval '10 minutes'
      then 1 else least(limits.attempts + 1, 11) end
  returning attempts into attempt_count;

  if attempt_count > 10 then return null; end if;

  update public.family_screens s set
    room_id = owned_room.id,
    room_name = owned_room.name,
    controller_id = caller,
    controller_name = coalesce((select p.display_name from public.profiles p where p.id = caller), 'Room owner'),
    commitment = key_commitment,
    status = 'claimed'
  where s.code = pairing_code and s.status = 'waiting' and s.expires_at > statement_timestamp()
  returning s.* into screen;

  if not found then return null; end if;
  return public.family_screen_state(screen);
end;
$$;

create function public.update_family_screen(screen_id uuid, action text, capability uuid default null, payload text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  screen public.family_screens;
  display_access boolean;
  controller_access boolean;
begin
  select s.* into screen from public.family_screens s
  where s.id = screen_id and s.expires_at > statement_timestamp()
    and ((capability is not null and s.capability_hash = extensions.digest(capability::text, 'sha256'))
      or s.controller_id = auth.uid())
  for update;
  if not found then return null; end if;

  display_access := capability is not null and screen.capability_hash = extensions.digest(capability::text, 'sha256');
  controller_access := coalesce(screen.controller_id = auth.uid(), false);
  if action = 'read' then
    return public.family_screen_state(screen);
  elsif action = 'close' and screen.status <> 'closed' then
    update public.family_screens s set status = 'closed',
      expires_at = least(s.expires_at, statement_timestamp() + interval '10 minutes')
    where s.id = screen.id returning s.* into screen;
  elsif action = 'reveal' and controller_access and screen.status = 'claimed'
    and screen.controller_key is null and payload ~ '^[A-Za-z0-9_-]{87}$' then
    update public.family_screens s set controller_key = payload,
      status = case when s.display_key is null then 'claimed' else 'revealed' end
    where s.id = screen.id returning s.* into screen;
  elsif action = 'display_reveal' and display_access and screen.status = 'claimed'
    and screen.display_key is null and payload ~ '^[A-Za-z0-9_-]{87}$' then
    update public.family_screens s set display_key = payload,
      status = case when s.controller_key is null then 'claimed' else 'revealed' end
    where s.id = screen.id returning s.* into screen;
  elsif action = 'confirm' and controller_access and screen.status = 'revealed'
    and payload ~ '^[A-Za-z0-9_-]{39,128}$' then
    update public.family_screens s set confirmation = payload, status = 'verified'
    where s.id = screen.id returning s.* into screen;
  elsif action = 'accept' and display_access and screen.status = 'verified'
    and payload ~ '^[A-Za-z0-9_-]{39,128}$' then
    update public.family_screens s set acceptance = payload, status = 'connected',
      expires_at = statement_timestamp() + interval '12 hours'
    where s.id = screen.id returning s.* into screen;
  end if;

  return public.family_screen_state(screen);
end;
$$;

revoke all on function public.family_screen_state(public.family_screens),
  public.open_family_screen(uuid, uuid, text, text), public.claim_family_screen(text, uuid, text),
  public.update_family_screen(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.open_family_screen(uuid, uuid, text, text),
  public.update_family_screen(uuid, text, uuid, text) to anon, authenticated;
grant execute on function public.claim_family_screen(text, uuid, text) to authenticated;

commit;
