create table if not exists public.music_tracks (
  id text primary key check (id ~ '^[0-9a-f-]{36}$'),
  status text not null default 'draft' check (status in ('draft','published','deleting')),
  audio_version text,
  artwork_version text,
  check (status <> 'published' or (audio_version is not null and (not has_artwork or artwork_version is not null))),
  name text not null,
  title text not null,
  artist text not null,
  album text not null,
  duration double precision not null,
  size bigint not null,
  format text not null,
  sample_rate integer,
  bit_depth integer,
  release_date text,
  isrc text,
  imported_at bigint not null,
  has_artwork boolean not null default false,
  owner_id uuid not null references auth.users(id) on delete cascade
);
do i 
alter table public.music_tracks enable row level security;
create index if not exists music_tracks_owner_id_idx on public.music_tracks(owner_id);
create policy "Members see published music and their uploads" on public.music_tracks for select to authenticated
  using (status = 'published' or owner_id = (select auth.uid()));
create policy "Members reserve their uploads" on public.music_tracks for insert to authenticated
  with check (owner_id = (select auth.uid()) and status = 'draft' and audio_version is null and artwork_version is null);

create table if not exists public.music_cloud_saved (
  owner_id uuid not null references auth.users(id) on delete cascade,
  key text not null, provider text not null, kind text not null, id text not null,
  title text not null, artist text not null, album text, artwork text, url text,
  saved_at bigint not null, primary key (owner_id, key)
);
create table if not exists public.music_cloud_recent (
  owner_id uuid not null references auth.users(id) on delete cascade,
  key text not null, provider text not null, kind text not null, id text not null,
  title text not null, artist text not null, url text, discovered_at bigint not null,
  primary key (owner_id, key)
);
alter table public.music_cloud_saved enable row level security;
alter table public.music_cloud_recent enable row level security;
drop policy if exists "Owner manages saves" on public.music_cloud_saved;
drop policy if exists "Owner manages history" on public.music_cloud_recent;
create policy "Owner manages saves" on public.music_cloud_saved for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Owner manages history" on public.music_cloud_recent for all to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create table if not exists public.music_recording_links (
  owner_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  track_id text not null references public.music_tracks(id) on delete cascade,
  primary key (owner_id, key)
);
alter table public.music_recording_links enable row level security;
drop policy if exists "Owner manages links" on public.music_recording_links;
create policy "Owner manages links" on public.music_recording_links for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and exists (select 1 from public.music_tracks where id = track_id));

revoke all on public.music_tracks from anon, authenticated;
grant select on public.music_tracks to authenticated;
grant insert (id, owner_id, name, title, artist, album, duration, size, format, sample_rate, bit_depth, release_date, isrc, imported_at, has_artwork) on public.music_tracks to authenticated;
grant all on public.music_tracks to service_role;
grant select, insert, update, delete on public.music_cloud_saved, public.music_cloud_recent, public.music_recording_links to authenticated;
