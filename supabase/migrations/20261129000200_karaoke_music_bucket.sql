alter table public.music_tracks
  add column library_scope text not null default 'music'
  check (library_scope in ('music', 'karaoke'));

grant insert (library_scope) on public.music_tracks to authenticated;

create index music_tracks_published_library_idx
  on public.music_tracks (library_scope, imported_at desc, id asc)
  where status = 'published';
