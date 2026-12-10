-- Canal oficial do WhatsApp (Meta via Datafy): o atendente passa a enviar imagem, audio e documento.
-- Mesma funcao de envio, com um parametro novo p_type (padrao 'text'): chamadas antigas, so de texto,
-- continuam funcionando igual. As regras nao mudam: so o dono da conversa, so com a janela de 24 h aberta,
-- canal ativo e request_id unico (repetir nunca duplica).

drop function if exists public.meta_attendance_send(uuid, uuid, text, text, text, text);

create function public.meta_attendance_send(
  p_conversation uuid, p_request uuid, p_message text, p_operation text,
  p_wamid text default null, p_error text default null, p_type text default 'text'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_conv meta_attendance.conversations;
  v_chan meta_attendance.channels;
  v_contact meta_attendance.contacts;
  v_msg meta_attendance.messages;
  v_best text;
begin
  if not meta_attendance.can_attend() or p_request is null then
    return jsonb_build_object('ok', false, 'code', 'forbidden');
  end if;
  select * into v_msg from meta_attendance.messages where request_id = p_request;

  if p_operation = 'reserve' then
    if found then
      return jsonb_build_object('ok', v_msg.sent_by = v_uid, 'shouldSend', false, 'code', 'duplicate',
        'status', v_msg.status, 'receipt', v_msg.wamid, 'at', v_msg.message_at);
    end if;
    if p_message is null or length(btrim(p_message)) = 0 or length(p_message) > 4096
       or coalesce(p_type, '') not in ('text', 'image', 'audio', 'document') then
      return jsonb_build_object('ok', false, 'code', 'invalid');
    end if;
    select * into v_conv from meta_attendance.conversations where id = p_conversation for update;
    if not found or v_conv.status <> 'open' then return jsonb_build_object('ok', false, 'code', 'closed'); end if;
    if v_conv.handler <> 'human' or v_conv.assigned_to is distinct from v_uid then
      return jsonb_build_object('ok', false, 'code', 'not_owner');
    end if;
    if v_conv.service_window_expires_at is null or v_conv.service_window_expires_at <= now() then
      return jsonb_build_object('ok', false, 'code', 'window_closed');
    end if;
    select * into v_chan from meta_attendance.channels where id = v_conv.channel_id;
    if v_chan.status <> 'active' then return jsonb_build_object('ok', false, 'code', 'channel_inactive'); end if;
    select * into v_contact from meta_attendance.contacts where id = v_conv.contact_id;
    if v_contact.wa_id is null then return jsonb_build_object('ok', false, 'code', 'no_phone'); end if;

    insert into meta_attendance.messages (conversation_id, channel_id, direction, type, body, status, message_at, request_id, sent_by)
    values (v_conv.id, v_chan.id, 'out', p_type, p_message, 'pending', now(), p_request, v_uid)
    returning * into v_msg;
    update meta_attendance.conversations set last_message_at = v_msg.message_at where id = v_conv.id;
    return jsonb_build_object('ok', true, 'shouldSend', true, 'phoneNumberId', v_chan.phone_number_id,
      'to', v_contact.wa_id, 'at', v_msg.message_at);
  end if;

  if not found or v_msg.sent_by is distinct from v_uid then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  if p_operation = 'sent' then
    if p_wamid is null or p_wamid !~ '^wamid\.[A-Za-z0-9+/=_-]{8,250}$' then
      return jsonb_build_object('ok', false, 'code', 'invalid');
    end if;
    -- O aviso de status pode ter chegado antes deste registro: aplica o mais avancado ja recebido.
    select se.status into v_best from meta_attendance.status_events se
      where se.channel_id = v_msg.channel_id and se.wamid = p_wamid
      order by meta_attendance.status_rank(se.status) desc limit 1;
    update meta_attendance.messages set wamid = p_wamid,
      status = case when v_best is not null and meta_attendance.status_rank(v_best) > 1 then v_best else 'sent' end,
      status_updated_at = now()
    where id = v_msg.id and (wamid is null or wamid = p_wamid);
    return jsonb_build_object('ok', true, 'receipt', p_wamid, 'at', v_msg.message_at);
  elsif p_operation = 'failed' then
    update meta_attendance.messages set status = 'failed', error_title = left(coalesce(p_error, 'Falha no envio'), 200),
      status_updated_at = now()
    where id = v_msg.id and wamid is null;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false, 'code', 'invalid');
end $$;

revoke all on function public.meta_attendance_send(uuid, uuid, text, text, text, text, text) from public, anon;
grant execute on function public.meta_attendance_send(uuid, uuid, text, text, text, text, text) to authenticated;
