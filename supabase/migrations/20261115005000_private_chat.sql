begin;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists supabase_vault with schema vault;
create extension if not exists pg_cron;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'synq_chat_key')
where not exists (select 1 from vault.secrets where name = 'synq_chat_key');

create function public.synq_chat_key()
returns text language sql stable security definer set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'synq_chat_key'
$$;
revoke all on function public.synq_chat_key() from public, anon, authenticated;

create function public.synq_chat_day_start()
returns timestamptz language sql stable set search_path = ''
as $$
  select date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
$$;
revoke all on function public.synq_chat_day_start() from public, anon, authenticated;

delete from public.room_chat where created_at < public.synq_chat_day_start();
alter table public.room_chat add column body_cipher bytea;
update public.room_chat set body_cipher = extensions.pgp_sym_encrypt(body, public.synq_chat_key(), 'cipher-algo=aes256');
alter table public.room_chat alter column body_cipher set not null;

drop function public.send_room_chat(uuid,uuid,text,text,integer);
alter table public.room_chat drop column body;
revoke select on public.room_chat from authenticated;

create type public.synq_chat_message as (
  id uuid, room_id uuid, user_id uuid, author text, body text,
  video_id text, video_time integer, created_at timestamptz
);

create function public.read_room_chat(room uuid)
returns setof public.synq_chat_message
language plpgsql stable security definer set search_path = ''
as $$
declare
  cipher_key text;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  cipher_key := public.synq_chat_key();
  return query select c.id, c.room_id, c.user_id, c.author, extensions.pgp_sym_decrypt(c.body_cipher, cipher_key),
    c.video_id, c.video_time, c.created_at
    from public.room_chat c
    where c.room_id = room and c.created_at >= public.synq_chat_day_start()
    order by c.created_at desc, c.id desc limit 100;
end;
$$;

create function public.send_room_chat(room uuid, message_id uuid, message_body text, media_id text, media_time integer)
returns setof public.synq_chat_message
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  message public.room_chat;
  cipher_key text;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if message_body is null or char_length(btrim(message_body)) not between 1 and 500 then raise invalid_parameter_value; end if;
  perform 1 from public.rooms where id = room for no key update;
  cipher_key := public.synq_chat_key();

  insert into public.room_chat (id, room_id, user_id, author, body_cipher, video_id, video_time, created_at)
  values (message_id, room, caller,
    coalesce((select display_name from public.profiles where id = caller), 'Viewer'),
    extensions.pgp_sym_encrypt(btrim(message_body), cipher_key, 'cipher-algo=aes256'), media_id, media_time, clock_timestamp())
  on conflict (id) do nothing returning * into message;
  if found then
    perform realtime.send('{}'::jsonb, 'chat-changed', 'synq:social:' || room::text, true);
  else
    select * into strict message from public.room_chat c where c.id = message_id and c.room_id = room and c.user_id = caller;
  end if;
  return query select message.id, message.room_id, message.user_id, message.author,
    extensions.pgp_sym_decrypt(message.body_cipher, cipher_key), message.video_id, message.video_time, message.created_at;
end;
$$;

create function public.clear_room_chat(room uuid)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  cutoff timestamptz;
begin
  perform 1 from public.rooms where id = room and host_id = auth.uid() for no key update;
  if not found then raise insufficient_privilege; end if;
  cutoff := clock_timestamp();
  delete from public.room_chat where room_id = room;
  perform realtime.send(jsonb_build_object('cutoff', cutoff), 'chat-reset', 'synq:social:' || room::text, true);
  return cutoff;
end;
$$;

create function public.purge_synq_chat()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  expired_room uuid;
  cutoff timestamptz := public.synq_chat_day_start();
begin
  for expired_room in
    with expired as (delete from public.room_chat where created_at < cutoff returning room_id)
    select distinct room_id from expired
  loop
    perform realtime.send(jsonb_build_object('cutoff', cutoff), 'chat-reset', 'synq:social:' || expired_room::text, true);
  end loop;
end;
$$;

create index room_chat_expiration on public.room_chat (created_at);

revoke all on function public.purge_synq_chat(), public.read_room_chat(uuid),
  public.clear_room_chat(uuid), public.send_room_chat(uuid,uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.read_room_chat(uuid), public.clear_room_chat(uuid),
  public.send_room_chat(uuid,uuid,text,text,integer) to authenticated;

-- Midnight in India is 18:30 UTC.
select cron.schedule('synq-midnight-chat-cleanup', '30 18 * * *', 'select public.purge_synq_chat()');

notify pgrst, 'reload schema';
commit;
