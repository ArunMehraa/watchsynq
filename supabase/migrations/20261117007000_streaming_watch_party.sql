begin;

alter table public.rooms
  add column watch_party_url text,
  add column watch_party_starts_at timestamptz;

create function public.update_room_watch_party(room uuid, action text, link text)
returns table (url text, starts_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
begin
  select * into entry from public.rooms r where r.id = room and r.host_id = auth.uid() for update;
  if not found then raise insufficient_privilege; end if;

  if action = 'set' then
    if link is null or char_length(link) > 2048 or link !~
      '^https://(([a-z0-9-]+\.)*(netflix\.com|primevideo\.com|hotstar\.com|jiohotstar\.com|sonyliv\.com|zee5\.com)/|((www\.)?amazon\.(com|in))/(gp/video|primevideo)(/|\?|$))'
    then raise invalid_parameter_value; end if;
    entry.watch_party_url := link;
    entry.watch_party_starts_at := null;
  elsif action = 'start' and link is not null and link = entry.watch_party_url then
    entry.watch_party_starts_at := clock_timestamp() + interval '15 seconds';
  elsif action = 'end' and link = entry.watch_party_url then
    entry.watch_party_url := null;
    entry.watch_party_starts_at := null;
  else
    raise invalid_parameter_value;
  end if;

  update public.rooms r set watch_party_url = entry.watch_party_url,
    watch_party_starts_at = entry.watch_party_starts_at where r.id = room;
  perform realtime.send('{}'::jsonb, 'watch-party', 'synq:social:' || room::text, true);
  return query select entry.watch_party_url, entry.watch_party_starts_at;
end;
$$;

revoke all on function public.update_room_watch_party(uuid,text,text) from public, anon, authenticated;
grant execute on function public.update_room_watch_party(uuid,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
