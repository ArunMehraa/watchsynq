begin;

alter table public.rooms add column invite_code text not null
  default upper(encode(extensions.gen_random_bytes(4), 'hex'));

alter table public.rooms
  add constraint rooms_invite_code_format check (invite_code ~ '^[A-F0-9]{8}$'),
  add constraint rooms_invite_code_unique unique (invite_code);

create function public.resolve_room_invite_code(code text)
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from public.rooms
  where (select auth.uid()) is not null and invite_code = upper(code)
$$;

revoke all on function public.resolve_room_invite_code(text) from public, anon;
grant execute on function public.resolve_room_invite_code(text) to authenticated;

commit;
