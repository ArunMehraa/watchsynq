begin;

alter table public.rooms add column video_id text
  check (video_id ~ '^[A-Za-z0-9_-]{11}$');

grant update (video_id) on public.rooms to authenticated;

create policy "Hosts can select the room video"
on public.rooms for update to authenticated
using (host_id = (select auth.uid()))
with check (host_id = (select auth.uid()));

create policy "Synq members can receive room playback and presence"
on realtime.messages for select to authenticated
using (
  extension in ('broadcast', 'presence')
  and exists (
    select 1 from public.room_members member
    where member.user_id = (select auth.uid())
      and 'synq:screening:' || member.room_id::text = (select realtime.topic())
  )
);

create policy "Synq members can track room presence"
on realtime.messages for insert to authenticated
with check (
  extension = 'presence'
  and exists (
    select 1 from public.room_members member
    where member.user_id = (select auth.uid())
      and 'synq:screening:' || member.room_id::text = (select realtime.topic())
  )
);

create policy "Synq hosts can broadcast room playback"
on realtime.messages for insert to authenticated
with check (
  extension = 'broadcast'
  and exists (
    select 1 from public.rooms room
    where room.host_id = (select auth.uid())
      and 'synq:screening:' || room.id::text = (select realtime.topic())
  )
);

commit;
