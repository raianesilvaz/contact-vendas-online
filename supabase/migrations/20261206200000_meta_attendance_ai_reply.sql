-- Canal oficial (Meta via Datafy) - fase 3: a IA do agente do canal responde sozinha.
-- O Worker recebe o webhook, espera alguns segundos (o cliente costuma mandar varias mensagens
-- seguidas) e chama meta_attendance_ai_start. Se a IA pode responder, gera o texto e registra o
-- envio com meta_attendance_ai_reply (reserve -> sent/failed). Nao altera Evolution nem cobrancas.

alter table meta_attendance.messages
  add column if not exists ai_reply_to uuid references meta_attendance.messages(id) on delete set null;
create unique index if not exists messages_ai_reply_idx on meta_attendance.messages (ai_reply_to) where ai_reply_to is not null;

alter table meta_attendance.conversations
  add column if not exists handoff_at timestamptz,
  add column if not exists handoff_reason text,
  add column if not exists handoff_summary text,
  add column if not exists handoff_details jsonb;

-- Reserva a resposta da IA para a mensagem recebida (wamid) e devolve agente + historico.
create function public.meta_attendance_ai_start(p_phone_number_id text, p_wamid text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_msg meta_attendance.messages; v_claim jsonb; v_agent jsonb; v_history jsonb;
begin
  select m.* into v_msg from meta_attendance.messages m
    join meta_attendance.channels ch on ch.id = m.channel_id
   where ch.phone_number_id = p_phone_number_id and m.wamid = p_wamid;
  if not found then return jsonb_build_object('reply', false, 'reason', 'not_found'); end if;
  v_claim := public.meta_attendance_ai_claim(v_msg.id);
  if not coalesce((v_claim->>'reply')::boolean, false) then return v_claim; end if;

  select a.config into v_agent
    from public.contact_ai_agents a
   where a.id = (v_claim->>'agent_id')::uuid and a.deleted_at is null
     and a.config->>'category' = 'Vendas' and coalesce(a.config->>'enabled', 'true') = 'true';
  if v_agent is null then return jsonb_build_object('reply', false, 'reason', 'agent_unavailable'); end if;

  select jsonb_agg(jsonb_build_object('direction', h.direction, 'body', h.body) order by h.message_at, h.created_at) into v_history
    from (select x.direction, x.body, x.message_at, x.created_at from meta_attendance.messages x
           where x.conversation_id = v_msg.conversation_id and x.status <> 'failed' and coalesce(x.body, '') <> ''
           order by x.message_at desc, x.created_at desc limit 40) h;

  return jsonb_build_object('reply', true, 'message_id', v_msg.id, 'conversation_id', v_msg.conversation_id,
    'agent_id', v_claim->>'agent_id', 'agent', v_agent, 'messages', coalesce(v_history, '[]'::jsonb));
end $$;

-- Registra a resposta da IA. reserve: confere de novo se ainda cabe responder e grava a mensagem
-- pendente (uma unica resposta por mensagem do cliente). sent/failed: resultado da Datafy.
create function public.meta_attendance_ai_reply(
  p_message_id uuid, p_operation text, p_body text default null, p_action text default null,
  p_reason text default null, p_summary text default null, p_details jsonb default null,
  p_wamid text default null, p_error text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_in meta_attendance.messages; v_out meta_attendance.messages; v_conv meta_attendance.conversations;
        v_chan meta_attendance.channels; v_contact meta_attendance.contacts; v_best text;
begin
  select * into v_out from meta_attendance.messages where ai_reply_to = p_message_id;

  if p_operation = 'reserve' then
    if found then return jsonb_build_object('ok', false, 'code', 'duplicate'); end if;
    if p_body is null or length(btrim(p_body)) = 0 or length(p_body) > 4096
       or coalesce(p_action, '') not in ('reply', 'transfer', 'complete') then
      return jsonb_build_object('ok', false, 'code', 'invalid');
    end if;
    select * into v_in from meta_attendance.messages where id = p_message_id and direction = 'in';
    if not found or v_in.ai_claimed_at is null then return jsonb_build_object('ok', false, 'code', 'not_claimed'); end if;
    select * into v_conv from meta_attendance.conversations where id = v_in.conversation_id for update;
    if v_conv.status <> 'open' or v_conv.handler <> 'ai' then return jsonb_build_object('ok', false, 'code', 'human_handler'); end if;
    if v_conv.service_window_expires_at is null or v_conv.service_window_expires_at <= now() then
      return jsonb_build_object('ok', false, 'code', 'window_closed');
    end if;
    -- Chegou mensagem nova enquanto a IA pensava: a resposta dela fica com a mensagem mais nova.
    if exists(select 1 from meta_attendance.messages x where x.conversation_id = v_conv.id
              and x.direction = 'in' and x.message_at > v_in.message_at) then
      return jsonb_build_object('ok', false, 'code', 'superseded');
    end if;
    select * into v_chan from meta_attendance.channels where id = v_conv.channel_id;
    if v_chan.status <> 'active' then return jsonb_build_object('ok', false, 'code', 'channel_inactive'); end if;
    select * into v_contact from meta_attendance.contacts where id = v_conv.contact_id;
    if v_contact.wa_id is null then return jsonb_build_object('ok', false, 'code', 'no_phone'); end if;

    insert into meta_attendance.messages (conversation_id, channel_id, direction, type, body, status, message_at, ai_reply_to)
    values (v_conv.id, v_chan.id, 'out', 'text', p_body, 'pending', greatest(now(), v_in.message_at), p_message_id)
    returning * into v_out;
    update meta_attendance.conversations set last_message_at = v_out.message_at where id = v_conv.id;
    -- Pedido concluido ou pedido de humano: a conversa vai para a equipe e a IA para de responder.
    if p_action in ('transfer', 'complete') then
      update meta_attendance.conversations set handler = 'human', assigned_to = null, handoff_at = now(),
        handoff_reason = left(coalesce(nullif(p_reason, ''), p_action), 100), handoff_summary = left(p_summary, 10000),
        handoff_details = case when jsonb_typeof(p_details) = 'object' then p_details end
       where id = v_conv.id;
    end if;
    return jsonb_build_object('ok', true, 'phoneNumberId', v_chan.phone_number_id, 'to', v_contact.wa_id);
  end if;

  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;
  if p_operation = 'sent' then
    if p_wamid is null or p_wamid !~ '^wamid\.[A-Za-z0-9+/=_-]{8,250}$' then
      return jsonb_build_object('ok', false, 'code', 'invalid');
    end if;
    select se.status into v_best from meta_attendance.status_events se
      where se.channel_id = v_out.channel_id and se.wamid = p_wamid
      order by meta_attendance.status_rank(se.status) desc limit 1;
    update meta_attendance.messages set wamid = p_wamid,
      status = case when v_best is not null and meta_attendance.status_rank(v_best) > 1 then v_best else 'sent' end,
      status_updated_at = now()
     where id = v_out.id and (wamid is null or wamid = p_wamid);
    return jsonb_build_object('ok', true);
  elsif p_operation = 'failed' then
    update meta_attendance.messages set status = 'failed', error_title = left(coalesce(p_error, 'Falha no envio'), 200),
      status_updated_at = now()
     where id = v_out.id and wamid is null;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false, 'code', 'invalid');
end $$;

-- Consumo de tokens da IA no canal oficial (entra no mesmo relatorio de uso por agente).
create function public.meta_attendance_ai_usage(p_agent uuid, p_usage jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into contact_attendance.ai_usage(response_id, agent_id, model, kind, input_tokens, cached_tokens, output_tokens, cost_usd, price_date)
  values (p_usage->>'response_id', p_agent, p_usage->>'model', p_usage->>'kind',
    (p_usage->>'input_tokens')::bigint, (p_usage->>'cached_tokens')::bigint, (p_usage->>'output_tokens')::bigint,
    (p_usage->>'cost_usd')::numeric, (p_usage->>'price_date')::date)
  on conflict (response_id) do nothing;
  return true;
end $$;

revoke all on function public.meta_attendance_ai_start(text, text),
  public.meta_attendance_ai_reply(uuid, text, text, text, text, text, jsonb, text, text),
  public.meta_attendance_ai_usage(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.meta_attendance_ai_start(text, text),
  public.meta_attendance_ai_reply(uuid, text, text, text, text, text, jsonb, text, text),
  public.meta_attendance_ai_usage(uuid, jsonb) to service_role;

-- Etiqueta "Anuncio" na tela: o snapshot ja devolve from_ad (cliente veio de anuncio clique-para-WhatsApp).
