begin;

create function public.announce_room_device_enrollment()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send(jsonb_build_object('peer', new.peer_id), 'room-device-enrolled',
    'synq:social:' || new.room_id::text, true);
  return new;
end;
$$;

revoke all on function public.announce_room_device_enrollment() from public, anon, authenticated;

-- Periodic lease renewals update the existing row and do not announce enrollment.
create trigger announce_room_device_enrollment after insert on public.room_crypto_devices
for each row execute function public.announce_room_device_enrollment();

commit;
