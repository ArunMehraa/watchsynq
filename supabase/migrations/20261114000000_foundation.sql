begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  avatar_url text,
  updated_at timestamptz not null default now()
);

create function public.sync_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), nullif(new.raw_user_meta_data ->> 'name', ''), 'Viewer'), 100),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture')
  )
  on conflict (id) do update set
    display_name = excluded.display_name,
    avatar_url = excluded.avatar_url,
    updated_at = now();
  return new;
end;
$$;

revoke all on function public.sync_profile() from public, anon, authenticated;

create trigger sync_synq_profile
after insert or update of raw_user_meta_data on auth.users
for each row execute function public.sync_profile();

insert into public.profiles (id, display_name, avatar_url)
select id,
  left(coalesce(nullif(raw_user_meta_data ->> 'full_name', ''), nullif(raw_user_meta_data ->> 'name', ''), 'Viewer'), 100),
  coalesce(raw_user_meta_data ->> 'avatar_url', raw_user_meta_data ->> 'picture')
from auth.users
on conflict (id) do nothing;

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users(id) on delete cascade,
  creation_key uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 64),
  created_at timestamptz not null default now(),
  unique (host_id, creation_key)
);

create table public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index room_members_user_id_idx on public.room_members (user_id, room_id);

alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;

revoke all on public.profiles, public.rooms, public.room_members from public, anon, authenticated;
grant select on public.profiles, public.rooms, public.room_members to authenticated;

create policy "View own profile" on public.profiles
for select to authenticated using (id = (select auth.uid()));

create policy "View own memberships" on public.room_members
for select to authenticated using (user_id = (select auth.uid()));

create policy "Members can view their rooms" on public.rooms
for select to authenticated using (
  exists (
    select 1 from public.room_members
    where room_members.room_id = rooms.id and room_members.user_id = (select auth.uid())
  )
);

create function public.create_room(room_name text, request_id uuid)
returns setof public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  new_room public.rooms;
begin
  if caller is null then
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

create function public.join_room(invite_id uuid)
returns setof public.rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  invited_room public.rooms;
begin
  if caller is null then
    raise exception 'Sign in to join a room.' using errcode = '42501';
  end if;

  select * into invited_room from public.rooms where id = invite_id for key share;
  if not found then
    raise exception 'That room could not be found. Ask your host for the invite again.' using errcode = 'P0002';
  end if;

  insert into public.room_members (room_id, user_id)
  values (invite_id, caller) on conflict do nothing;

  return next invited_room;
end;
$$;

revoke all on function public.create_room(text, uuid), public.join_room(uuid) from public, anon, authenticated;
grant execute on function public.create_room(text, uuid), public.join_room(uuid) to authenticated;

commit;
