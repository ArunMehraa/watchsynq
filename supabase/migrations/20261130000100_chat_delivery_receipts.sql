begin;

alter table public.room_chat add column delivered_at timestamptz;

-- One acknowledgement from another current room member marks a message delivered.
create function public.confirm_room_chat_delivery(room uuid, message_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_synq_member(room) then raise insufficient_privilege; end if;
  if coalesce(cardinality(message_ids), 0) not between 1 and 20 then raise invalid_parameter_value; end if;

  update public.room_chat c set delivered_at = clock_timestamp()
    where c.room_id = room and c.id = any(message_ids) and c.user_id <> auth.uid()
      and c.created_at >= public.synq_chat_day_start() and c.key_epoch is not null
      and c.entry_kind = 'message' and c.delivered_at is null;

  if found then
    perform realtime.send('{}'::jsonb, 'chat-changed', 'synq:social:' || room::text, true);
  end if;
end;
$$;

drop function public.read_room_private_chat(uuid);

create function public.read_room_private_chat(room uuid)
returns table (id uuid, room_id uuid, user_id uuid, author text, body text, video_id text, video_time integer,
  created_at timestamptz, entry_kind text, has_image boolean, key_epoch uuid, sealed_body text, delivered_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_synq_member(room) then raise insufficient_privilege; end if;
  return query select c.id, c.room_id, c.user_id, c.author,
    case when c.key_epoch is null then extensions.pgp_sym_decrypt(c.body_cipher, public.synq_chat_key()) end,
    c.video_id, c.video_time, c.created_at, c.entry_kind, c.image_cipher is not null or c.sealed_image is not null,
    c.key_epoch, encode(c.sealed_body, 'base64'), case when c.user_id = auth.uid() then c.delivered_at end
    from public.room_chat c where c.room_id = room and c.created_at >= public.synq_chat_day_start()
    order by c.created_at desc, c.id desc limit 100;
end;
$$;

revoke all on function public.confirm_room_chat_delivery(uuid,uuid[]), public.read_room_private_chat(uuid)
  from public, anon, authenticated;
grant execute on function public.confirm_room_chat_delivery(uuid,uuid[]), public.read_room_private_chat(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
