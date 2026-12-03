begin;

alter table public.room_chat add column image_type text, add column image_cipher bytea;
alter type public.synq_chat_message add attribute has_image boolean;

create or replace function public.read_room_chat(room uuid)
returns setof public.synq_chat_message
language plpgsql stable security definer set search_path = ''
as $$
declare
  cipher_key text;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  cipher_key := public.synq_chat_key();
  return query select c.id, c.room_id, c.user_id, c.author, extensions.pgp_sym_decrypt(c.body_cipher, cipher_key),
    c.video_id, c.video_time, c.created_at, c.entry_kind, c.image_cipher is not null
    from public.room_chat c
    where c.room_id = room and c.created_at >= public.synq_chat_day_start()
    order by c.created_at desc, c.id desc limit 100;
end;
$$;

create function public.write_synq_chat(room uuid, message_id uuid, message_body text, media_id text, media_time integer, kind text, image_type text, image_base64 text)
returns setof public.synq_chat_message
language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  message public.room_chat;
  cipher_key text;
  image_data bytea;
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if message_body is null or char_length(btrim(message_body)) > 500 or (btrim(message_body) = '' and image_base64 is null) then raise invalid_parameter_value; end if;
  if kind = 'reaction' and message_body not in ('🔥', '😂', '❤️', '🤯', '👏', '🎉', '😮', '😭') then raise invalid_parameter_value; end if;
  if image_base64 is not null then
    if kind <> 'message' or image_type is null or image_type not in
      ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif')
      or char_length(image_base64) > 1398104 then raise invalid_parameter_value; end if;
    image_data := decode(image_base64, 'base64');
    if octet_length(image_data) not between 1 and 1048576 then raise invalid_parameter_value; end if;
  elsif image_type is not null then
    raise invalid_parameter_value;
  end if;
  perform 1 from public.rooms where id = room for no key update;
  cipher_key := public.synq_chat_key();

  insert into public.room_chat (id, room_id, user_id, author, body_cipher, video_id, video_time, created_at, entry_kind, image_type, image_cipher)
  values (message_id, room, caller,
    coalesce((select display_name from public.profiles where id = caller), 'Viewer'),
    extensions.pgp_sym_encrypt(btrim(message_body), cipher_key, 'cipher-algo=aes256'), media_id, media_time, clock_timestamp(), kind, image_type,
    extensions.pgp_sym_encrypt_bytea(image_data, cipher_key, 'cipher-algo=aes256'))
  on conflict (id) do nothing returning * into message;
  if found then
    perform realtime.send('{}'::jsonb, 'chat-changed', 'synq:social:' || room::text, true);
  else
    select * into strict message from public.room_chat c
      where c.id = message_id and c.room_id = room and c.user_id = caller and c.entry_kind = kind;
  end if;
  return query select message.id, message.room_id, message.user_id, message.author,
    extensions.pgp_sym_decrypt(message.body_cipher, cipher_key), message.video_id, message.video_time,
    message.created_at, message.entry_kind, message.image_cipher is not null;
end;
$$;

create or replace function public.write_synq_chat(room uuid, message_id uuid, message_body text, media_id text, media_time integer, kind text)
returns setof public.synq_chat_message
language sql security definer set search_path = ''
as $$
  select * from public.write_synq_chat(room, message_id, message_body, media_id, media_time, kind, null, null)
$$;

create function public.send_room_chat_image(room uuid, message_id uuid, message_body text, media_id text, media_time integer,
  image_type text, image_base64 text)
returns setof public.synq_chat_message
language sql security definer set search_path = ''
as $$
  select * from public.write_synq_chat(room, message_id, message_body, media_id, media_time, 'message', image_type, image_base64)
$$;

create function public.read_room_chat_image(room uuid, message_id uuid)
returns table (mime text, base64 text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  return query select c.image_type, encode(extensions.pgp_sym_decrypt_bytea(c.image_cipher, public.synq_chat_key()), 'base64')
    from public.room_chat c
    where c.id = message_id and c.room_id = room and c.image_cipher is not null
      and c.created_at >= public.synq_chat_day_start();
end;
$$;

revoke all on function public.write_synq_chat(uuid,uuid,text,text,integer,text,text,text),
  public.send_room_chat_image(uuid,uuid,text,text,integer,text,text), public.read_room_chat_image(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.send_room_chat_image(uuid,uuid,text,text,integer,text,text),
  public.read_room_chat_image(uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
