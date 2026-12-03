begin;

-- Membership is enough for automatic enrollment. Preserve explicit device blocks from earlier versions.
create or replace function public.read_room_crypto_devices(room uuid, target_peer uuid default null)
returns table (peer_id uuid, user_id uuid, display_name text, public_key text)
language sql stable security definer set search_path = ''
as $$
  select d.peer_id, d.user_id, coalesce(p.display_name, 'Viewer'), d.public_key
  from public.room_crypto_devices d
  join public.room_members m on m.room_id = d.room_id and m.user_id = d.user_id
  left join public.profiles p on p.id = d.user_id
  where public.is_synq_member(room) and d.room_id = room and d.expires_at > now()
    and (target_peer is null or d.peer_id = target_peer)
    and not exists (select 1 from public.room_chat_blocked_devices b
      where b.room_id = d.room_id and b.user_id = d.user_id and b.public_key = d.public_key)
    and (m.device_lease_until is null or (m.device_lease_until > now() and exists (
      select 1 from public.device_joins j
      where j.room_id = d.room_id and j.user_id = d.user_id and j.auth_session_id = d.auth_session_id
        and j.status = 'joined' and j.expires_at > now()
    )))
  order by d.expires_at desc, d.peer_id
  limit 80
$$;

notify pgrst, 'reload schema';
commit;
