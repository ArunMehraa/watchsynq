begin;

create extension if not exists supabase_vault with schema vault;

create or replace function public.read_music_youtube_grant(account_id uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'synq_youtube:' || account_id::text;
$$;

create or replace function public.save_music_youtube_grant(account_id uuid, refresh_token text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  secret_name text := 'synq_youtube:' || account_id::text;
  secret_id uuid;
begin
  perform 1 from auth.users where id = account_id for key share;
  if not found then
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(secret_name, 0));
  select id into secret_id from vault.secrets where name = secret_name;
  if secret_id is null then
    perform vault.create_secret(refresh_token, secret_name);
  else
    perform vault.update_secret(secret_id, refresh_token);
  end if;
end;
$$;

revoke all on function public.read_music_youtube_grant(uuid) from public, anon, authenticated;
revoke all on function public.save_music_youtube_grant(uuid, text) from public, anon, authenticated;
grant execute on function public.read_music_youtube_grant(uuid) to service_role;
grant execute on function public.save_music_youtube_grant(uuid, text) to service_role;

create or replace function public.remove_music_youtube_grant()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from vault.secrets where name = 'synq_youtube:' || old.id::text;
  return old;
end;
$$;

revoke all on function public.remove_music_youtube_grant() from public, anon, authenticated;
create trigger remove_music_youtube_grant after delete on auth.users
for each row execute function public.remove_music_youtube_grant();

commit;
