begin;

create table public.room_live_state (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  mode text not null default 'idle',
  media_url text,
  playback_id uuid,
  is_playing boolean not null default false,
  last_anchor_time double precision not null default 0,
  last_updated_at_server_clock timestamptz not null default clock_timestamp(),
  playback_rate double precision not null default 1,
  duration_seconds double precision,
  last_handover_at timestamptz,
  last_handover_user uuid,
  lease_host uuid,
  host_missing_since timestamptz,
  retained_music jsonb
);

create table public.room_live_members (
  room_id uuid not null,
  user_id uuid not null,
  joined_at timestamptz not null,
  seen_at timestamptz not null,
  primary key (room_id, user_id),
  foreign key (room_id, user_id) references public.room_members(room_id, user_id) on delete cascade
);

alter table public.room_live_state enable row level security;
alter table public.room_live_members enable row level security;
revoke all on public.room_live_state, public.room_live_members from public, anon, authenticated;

create function public.sync_live_room(room uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  entry public.rooms;
  live public.room_live_state;
  caller uuid := auth.uid();
  source jsonb;
  current_host uuid;
  successor uuid;
  host_seen timestamptz;
  now_at timestamptz;
begin
  if not coalesce(public.is_synq_member(room), false) then raise insufficient_privilege; end if;
  select * into strict entry from public.rooms r where r.id = room for update;
  now_at := clock_timestamp();
  current_host := coalesce(entry.controller_id, entry.host_id);
  select seen_at into host_seen from public.room_live_members where room_id = room and user_id = current_host;

  insert into public.room_live_members as active (room_id, user_id, joined_at, seen_at)
    values (room, caller, now_at, now_at)
    on conflict (room_id, user_id) do update set seen_at = excluded.seen_at,
      joined_at = case when active.seen_at < now_at - interval '28 seconds'
        then excluded.joined_at else active.joined_at end;

  insert into public.room_live_state (room_id) values (room) on conflict do nothing;
  select * into strict live from public.room_live_state s where s.room_id = room;
  if live.lease_host is distinct from current_host then
    live.lease_host := current_host;
    live.host_missing_since := now_at;
  end if;

  if host_seen >= now_at - interval '6 seconds' then
    live.host_missing_since := null;
  else
    -- A lease absorbs a missed heartbeat. The grace period starts at lease expiry.
    live.host_missing_since := coalesce(live.host_missing_since, host_seen + interval '6 seconds', now_at);
    if live.host_missing_since <= now_at - interval '20 seconds' then
      select active.user_id into successor from public.room_live_members active
        join public.room_members m using (room_id, user_id)
        where active.room_id = room and active.user_id <> current_host
          and active.seen_at >= now_at - interval '12 seconds'
          and (m.device_lease_until is null or m.device_lease_until > now_at)
        order by active.joined_at, active.user_id limit 1;
      if found then
        update public.rooms set controller_id = nullif(successor, entry.host_id), control_epoch = entry.control_epoch + 1
          where id = room returning * into entry;
        current_host := successor;
        live.lease_host := successor;
        live.host_missing_since := null;
        live.last_handover_at := now_at;
        live.last_handover_user := successor;
        perform realtime.send('{}'::jsonb, 'room-control', 'synq:social:' || room::text, true);
      end if;
    end if;
    if caller = current_host then live.host_missing_since := null; end if;
  end if;

  update public.room_live_state set lease_host = live.lease_host, host_missing_since = live.host_missing_since,
    last_handover_at = live.last_handover_at, last_handover_user = live.last_handover_user
    where room_id = room and (lease_host, host_missing_since, last_handover_at, last_handover_user)
      is distinct from (live.lease_host, live.host_missing_since, live.last_handover_at, live.last_handover_user);

  source := coalesce(entry.media_source, case when entry.video_id is not null
    then jsonb_build_object('kind', 'youtube', 'id', entry.video_id) end);
  if live.mode in ('idle', 'video') and live.playback_id is distinct from entry.playback_id then
    live.mode := case when source is null then 'idle' else 'video' end;
    live.media_url := coalesce(source->>'url', public.synq_source_key(source, entry.video_id));
    live.is_playing := false;
    live.last_anchor_time := 0;
    live.playback_rate := 1;
    live.duration_seconds := null;
  end if;
  return jsonb_build_object('mode', live.mode, 'mediaUrl', live.media_url, 'isPlaying', live.is_playing,
    'lastAnchorTime', live.last_anchor_time, 'lastUpdatedAtServerClock', live.last_updated_at_server_clock,
    'serverNow', now_at, 'rate', live.playback_rate, 'duration', live.duration_seconds, 'source', source, 'playbackId', entry.playback_id,
    'hasAnchor', coalesce(live.playback_id = entry.playback_id, false), 'queueItemId', entry.queue_item_id,
    'controlEpoch', entry.control_epoch, 'hostId', current_host, 'handoverAt', live.last_handover_at,
    'handoverUser', live.last_handover_user, 'handoverName',
    (select p.display_name from public.profiles p where p.id = live.last_handover_user));
end;
$$;

create function public.publish_live_room(room uuid, expected_epoch integer, stage_mode text, media_url text,
  video_key text, expected_item uuid, is_playing boolean, anchor_seconds double precision, playback_rate double precision,
  duration_seconds double precision default null)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare entry public.rooms;
begin
  if not coalesce(public.is_synq_member(room), false) then raise insufficient_privilege; end if;
  select * into strict entry from public.rooms r where r.id = room for update;
  if coalesce(entry.controller_id, entry.host_id) <> auth.uid() or entry.control_epoch is distinct from expected_epoch then return false; end if;
  if stage_mode is null or stage_mode not in ('idle', 'video', 'music', 'karaoke', 'screen', 'movie', 'exhibition', 'watch-party')
    or char_length(media_url) > 4096 or is_playing is null
    or not coalesce(anchor_seconds between 0 and 864000, false)
    or not coalesce(playback_rate between 0.25 and 4, false)
    or (duration_seconds is not null and not (duration_seconds > 0 and duration_seconds <= 864000)) then raise invalid_parameter_value; end if;
  if stage_mode in ('video', 'idle') and (video_key is distinct from public.synq_source_key(entry.media_source, entry.video_id)
    or expected_item is distinct from entry.queue_item_id) then return false; end if;

  insert into public.room_live_state (room_id, mode, media_url, playback_id, is_playing, last_anchor_time,
    last_updated_at_server_clock, playback_rate, duration_seconds)
    values (room, stage_mode, media_url, entry.playback_id, is_playing, anchor_seconds, clock_timestamp(), playback_rate, duration_seconds)
  on conflict (room_id) do update set mode = excluded.mode, media_url = excluded.media_url, playback_id = excluded.playback_id,
    is_playing = excluded.is_playing, last_anchor_time = excluded.last_anchor_time,
    last_updated_at_server_clock = excluded.last_updated_at_server_clock, playback_rate = excluded.playback_rate,
    duration_seconds = excluded.duration_seconds;
  return true;
end;
$$;

create function public.retain_room_music(room uuid, expected_epoch uuid, author_peer uuid,
  expected_control_epoch integer, packet_number integer, encrypted_payload text)
returns text language plpgsql security definer set search_path = ''
as $$
declare result text;
begin
  if not coalesce(public.is_synq_member(room), false) then return 'unavailable'; end if;
  perform 1 from public.rooms r where r.id = room for update;
  result := public.publish_room_activity(room, expected_epoch, author_peer, expected_control_epoch,
    'controller', packet_number, encrypted_payload);
  if result = 'sent' then
    insert into public.room_live_state (room_id, retained_music) values (room, jsonb_build_object(
      'epoch', expected_epoch, 'sender', author_peer, 'controlEpoch', expected_control_epoch,
      'scope', 'controller', 'sequence', packet_number, 'ciphertext', encrypted_payload, 'savedAt', clock_timestamp()))
    on conflict (room_id) do update set retained_music = excluded.retained_music;
  end if;
  return result;
end;
$$;

create function public.read_retained_room_music(room uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select s.retained_music || jsonb_build_object('ageSeconds',
    greatest(0, extract(epoch from statement_timestamp() - (s.retained_music->>'savedAt')::timestamptz)))
  from public.room_live_state s join public.rooms r on r.id = s.room_id
  where s.room_id = room and s.mode in ('music', 'karaoke') and s.retained_music->>'epoch' = r.chat_key_epoch::text
    and public.is_synq_member(room);
$$;

create or replace function public.publish_room_chat_key(room uuid, expected_epoch uuid, key_commitment text, publisher_peer uuid,
  recipient_peer uuid, recipient_public_key text, key_envelope text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  active_epoch uuid;
  entry public.rooms;
  is_owner boolean;
  publisher public.room_crypto_devices;
  recipient public.room_crypto_devices;
  member public.room_members;
  join_id uuid;
begin
  if not coalesce(public.is_synq_member(room), false) then raise insufficient_privilege; end if;
  select * into strict entry from public.rooms r where r.id = room for no key update;
  is_owner := entry.host_id = auth.uid();
  if not is_owner and coalesce(entry.controller_id, entry.host_id) <> auth.uid() then raise insufficient_privilege; end if;
  active_epoch := public.active_room_chat_epoch(room);
  if expected_epoch is distinct from active_epoch then return false; end if;
  select * into publisher from public.room_crypto_devices d where d.room_id = room and d.peer_id = publisher_peer
    and d.user_id = auth.uid() and d.auth_session_id = (auth.jwt()->>'session_id')::uuid and d.expires_at > clock_timestamp();
  if not found then return false; end if;
  -- A successor can forward only the active key already issued to this device.
  if not is_owner and not exists (
    select 1 from public.room_chat_envelopes e join public.room_members m
      on m.room_id = e.room_id and m.user_id = e.recipient_id and m.chat_membership = e.membership
    where e.room_id = room and e.epoch = active_epoch and e.recipient_id = publisher.user_id
      and e.recipient_key = publisher.public_key
      and (m.device_lease_until is null or exists (
        select 1 from public.device_joins d where d.id = e.device_join and d.auth_session_id = publisher.auth_session_id
          and d.status = 'joined' and d.expires_at > clock_timestamp()
      ))
  ) then return false; end if;
  select * into recipient from public.room_crypto_devices d where d.room_id = room and d.peer_id = recipient_peer
    and d.public_key = recipient_public_key and d.expires_at > clock_timestamp();
  if not found then return false; end if;
  if exists (select 1 from public.room_chat_blocked_devices b where b.room_id = room
    and b.user_id = recipient.user_id and b.public_key = recipient.public_key) then return false; end if;
  select * into member from public.room_members m where m.room_id = room and m.user_id = recipient.user_id;
  if not found then return false; end if;
  if member.device_lease_until is not null then
    if member.device_lease_until <= clock_timestamp() then return false; end if;
    select d.id into join_id from public.device_joins d where d.room_id = room and d.user_id = recipient.user_id
      and d.auth_session_id = recipient.auth_session_id and d.status = 'joined' and d.expires_at > clock_timestamp();
    if not found then return false; end if;
  end if;
  if is_owner and publisher_peer = recipient_peer then
    insert into public.room_chat_epochs (room_id, epoch, commitment) values (room, active_epoch, key_commitment)
      on conflict do nothing;
  end if;
  if not exists (select 1 from public.room_chat_epochs k where k.room_id = room and k.epoch = active_epoch
    and k.commitment = key_commitment) then return false; end if;
  insert into public.room_chat_envelopes (room_id, epoch, recipient_id, recipient_key, membership, device_join, publisher_key, envelope)
    values (room, active_epoch, recipient.user_id, recipient.public_key, member.chat_membership, join_id, publisher.public_key, key_envelope)
    on conflict do nothing;
  return true;
end;
$$;

revoke all on function public.sync_live_room(uuid),
  public.publish_live_room(uuid,integer,text,text,text,uuid,boolean,double precision,double precision,double precision),
  public.retain_room_music(uuid,uuid,uuid,integer,integer,text), public.read_retained_room_music(uuid)
  from public, anon, authenticated;
grant execute on function public.sync_live_room(uuid),
  public.publish_live_room(uuid,integer,text,text,text,uuid,boolean,double precision,double precision,double precision),
  public.retain_room_music(uuid,uuid,uuid,integer,integer,text), public.read_retained_room_music(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
