-- A directory visit must never register presence or participate in a host handover.
create function public.desktop_room_summaries()
returns table (room_id uuid, mode text, present integer, delegated boolean, avatars text[])
language sql stable security definer set search_path = '' as $$
  select r.id, coalesce(s.mode, 'idle'), active.total,
         coalesce(r.controller_id = auth.uid() and r.host_id <> auth.uid(), false),
         coalesce(active.pictures, array[]::text[])
  from public.room_members membership
  join public.rooms r on r.id = membership.room_id
  left join public.room_live_state s on s.room_id = r.id
  cross join lateral (
    select count(*)::integer as total,
           (array_agg(p.avatar_url order by m.joined_at) filter (where p.avatar_url is not null))[1:4] as pictures
    from public.room_live_members m
    left join public.profiles p on p.id = m.user_id
    where m.room_id = r.id and m.seen_at >= now() - interval '28 seconds'
  ) active
  where membership.user_id = auth.uid()
$$;
revoke all on function public.desktop_room_summaries() from public, anon;
grant execute on function public.desktop_room_summaries() to authenticated;
