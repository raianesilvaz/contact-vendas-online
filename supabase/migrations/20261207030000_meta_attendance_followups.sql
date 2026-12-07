-- Canal oficial (Meta via Datafy): retomada (reengajamento) da IA de vendas.
-- Mesmas regras da retomada da Evolution, lidas da configuração do agente: follow, intervals (minutos desde a
-- última mensagem do cliente), followMax, delay, followDays, followStart/followEnd e followPaidOnly.
-- O Worker chama meta_attendance_followup_due a cada minuto (cron do Cloudflare), gera o texto com a IA e
-- registra o envio com meta_attendance_followup_reply (reserve -> sent/failed, ou suppress).
-- Só retoma dentro da janela de 24h da Meta e nunca depois que o cliente respondeu ou um humano assumiu.

create table meta_attendance.ai_followups (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references meta_attendance.conversations(id) on delete cascade,
  anchor_at timestamptz not null,
  attempt integer not null check (attempt between 1 and 4),
  state text not null default 'generating' check (state in ('generating','sent','failed','suppressed','missed','cancelled')),
  message_id uuid references meta_attendance.messages(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (conversation_id, anchor_at, attempt)
);
create index ai_followups_conversation_idx on meta_attendance.ai_followups (conversation_id, anchor_at);
alter table meta_attendance.ai_followups enable row level security;
revoke all on meta_attendance.ai_followups from public, anon, authenticated;

-- Retomadas que já venceram. Cria a reserva (state generating) e devolve agente + histórico para a IA.
create function public.meta_attendance_followup_due(p_limit integer default 5) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; v_delays integer[]; v_slot integer; v_time text; v_out jsonb := '[]'::jsonb; v_id uuid; v_history jsonb;
        v_days text[] := array['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
begin
  if not pg_try_advisory_xact_lock(7120261207::bigint) then return v_out; end if;
  -- Reserva que travou (Worker caiu no meio): libera a conversa sem tentar de novo a mesma vez.
  update meta_attendance.ai_followups set state = 'failed', error = coalesce(error, 'timeout'), updated_at = now()
   where state = 'generating' and created_at < now() - interval '10 minutes';
  v_time := to_char(now() at time zone 'America/Sao_Paulo', 'HH24:MI');

  for r in
    select c.id, c.referral, a.id agent_id, a.config, last_in.at anchor_at
      from meta_attendance.conversations c
      join meta_attendance.channels ch on ch.id = c.channel_id and ch.status = 'active'
      join public.contact_ai_agents a on a.id = ch.agent_id and a.deleted_at is null
      cross join lateral (select max(m.message_at) at from meta_attendance.messages m
                           where m.conversation_id = c.id and m.direction = 'in') last_in
     where c.status = 'open' and c.handler = 'ai' and c.assigned_to is null
       and a.config->>'category' = 'Vendas' and coalesce(a.config->>'enabled','true') = 'true'
       and a.config->>'follow' = 'true' and coalesce(a.config->>'followPaidOnly','false') = 'false'
       and last_in.at is not null and last_in.at >= c.opened_at
       and c.service_window_expires_at > now() + interval '2 minutes'
       -- A IA já respondeu a última mensagem do cliente e ele ficou sem responder.
       and exists(select 1 from meta_attendance.messages o where o.conversation_id = c.id and o.direction = 'out'
                  and o.ai_reply_to is not null and o.message_at >= last_in.at and o.status in ('sent','delivered','read'))
       and not exists(select 1 from meta_attendance.ai_followups f where f.conversation_id = c.id and f.state = 'generating')
       and not exists(select 1 from meta_attendance.ai_followups f where f.conversation_id = c.id and f.anchor_at = last_in.at
                      and f.state in ('failed','suppressed','cancelled'))
     order by last_in.at
     limit 50
  loop
    exit when jsonb_array_length(v_out) >= greatest(1, least(coalesce(p_limit, 5), 10));
    if r.config->'followDays' is not null and not (r.config->'followDays' ? v_days[extract(dow from now() at time zone 'America/Sao_Paulo')::integer + 1]) then continue; end if;
    if r.config->>'followStart' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and r.config->>'followEnd' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      if r.config->>'followStart' < r.config->>'followEnd' then
        if v_time < r.config->>'followStart' or v_time >= r.config->>'followEnd' then continue; end if;
      elsif r.config->>'followStart' > r.config->>'followEnd' and v_time >= r.config->>'followEnd' and v_time < r.config->>'followStart' then continue;
      end if;
    end if;
    select array_agg(minutes order by ordinal) into v_delays from (
      select ordinal, case when trim(value) ~ '^[0-9]{1,4} *(min|m)?$' then substring(value from '[0-9]+')::integer else null end minutes
        from regexp_split_to_table(coalesce(r.config->>'intervals', '10 min,25 min,45 min'), ',') with ordinality as x(value, ordinal)
    ) parsed;
    if v_delays is null or array_position(v_delays, null) is not null then continue; end if;
    select coalesce(max(attempt), 0) + 1 into v_slot from meta_attendance.ai_followups where conversation_id = r.id and anchor_at = r.anchor_at;
    if v_slot > least(cardinality(v_delays), contact_attendance.ai_number(r.config->>'followMax', 3, 1, 4)) then continue; end if;
    if now() < r.anchor_at + make_interval(mins => greatest(v_delays[v_slot], contact_attendance.ai_number(r.config->>'delay', 10, 1, 1440))) then continue; end if;
    -- Não acumula retomadas perdidas (fora do horário, servidor parado...): pula para a próxima.
    if now() > r.anchor_at + make_interval(mins => greatest(v_delays[v_slot], contact_attendance.ai_number(r.config->>'delay', 10, 1, 1440))) + interval '3 minutes' then
      insert into meta_attendance.ai_followups (conversation_id, anchor_at, attempt, state, error)
      values (r.id, r.anchor_at, v_slot, 'missed', 'missed_window') on conflict do nothing;
      continue;
    end if;
    insert into meta_attendance.ai_followups (conversation_id, anchor_at, attempt)
    values (r.id, r.anchor_at, v_slot) on conflict do nothing returning id into v_id;
    if v_id is null then continue; end if;
    select jsonb_agg(jsonb_build_object('direction', h.direction, 'body', h.body) order by h.message_at, h.created_at) into v_history
      from (select x.direction, x.body, x.message_at, x.created_at from meta_attendance.messages x
             where x.conversation_id = r.id and x.status <> 'failed' and coalesce(x.body, '') <> ''
             order by x.message_at desc, x.created_at desc limit 40) h;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'conversation_id', r.id, 'attempt', v_slot,
      'agent_id', r.agent_id, 'agent', r.config, 'ad', meta_attendance.ad_info(r.referral), 'messages', coalesce(v_history, '[]'::jsonb)));
  end loop;
  return v_out;
end $$;

-- Resultado da retomada. reserve: confere tudo de novo e grava a mensagem pendente.
create function public.meta_attendance_followup_reply(
  p_id uuid, p_operation text, p_body text default null, p_wamid text default null, p_error text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f meta_attendance.ai_followups; v_conv meta_attendance.conversations; v_chan meta_attendance.channels;
        v_contact meta_attendance.contacts; v_out meta_attendance.messages; v_best text; v_code text;
begin
  select * into f from meta_attendance.ai_followups where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_found'); end if;

  if p_operation in ('suppress', 'reserve') and f.state <> 'generating' then
    return jsonb_build_object('ok', false, 'code', 'not_generating');
  end if;
  if p_operation = 'suppress' then
    update meta_attendance.ai_followups set state = 'suppressed', updated_at = now() where id = f.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_operation = 'reserve' then
    if p_body is null or length(btrim(p_body)) = 0 or length(p_body) > 4096 then
      return jsonb_build_object('ok', false, 'code', 'invalid');
    end if;
    select * into v_conv from meta_attendance.conversations where id = f.conversation_id for update;
    select * into v_chan from meta_attendance.channels where id = v_conv.channel_id;
    select * into v_contact from meta_attendance.contacts where id = v_conv.contact_id;
    v_code := case
      when v_conv.status <> 'open' or v_conv.handler <> 'ai' or v_conv.assigned_to is not null then 'human_handler'
      when v_conv.service_window_expires_at is null or v_conv.service_window_expires_at <= now() then 'window_closed'
      when v_chan.status <> 'active' then 'channel_inactive'
      when v_contact.wa_id is null then 'no_phone'
      when exists(select 1 from meta_attendance.messages x where x.conversation_id = v_conv.id
                  and x.direction = 'in' and x.message_at > f.anchor_at) then 'customer_replied'
      else null end;
    if v_code is not null then
      update meta_attendance.ai_followups set state = 'cancelled', error = v_code, updated_at = now() where id = f.id;
      return jsonb_build_object('ok', false, 'code', v_code);
    end if;
    insert into meta_attendance.messages (conversation_id, channel_id, direction, type, body, status, message_at)
    values (v_conv.id, v_chan.id, 'out', 'text', p_body, 'pending', now())
    returning * into v_out;
    update meta_attendance.conversations set last_message_at = v_out.message_at where id = v_conv.id;
    update meta_attendance.ai_followups set message_id = v_out.id, updated_at = now() where id = f.id;
    return jsonb_build_object('ok', true, 'phoneNumberId', v_chan.phone_number_id, 'to', v_contact.wa_id);
  end if;

  select * into v_out from meta_attendance.messages where id = f.message_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'not_reserved'); end if;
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
    update meta_attendance.ai_followups set state = 'sent', updated_at = now() where id = f.id;
    return jsonb_build_object('ok', true);
  elsif p_operation = 'failed' then
    update meta_attendance.messages set status = 'failed', error_title = left(coalesce(p_error, 'Falha no envio'), 200),
      status_updated_at = now()
     where id = v_out.id and wamid is null;
    update meta_attendance.ai_followups set state = 'failed', error = left(coalesce(p_error, 'Falha no envio'), 200), updated_at = now()
     where id = f.id;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('ok', false, 'code', 'invalid');
end $$;

revoke all on function public.meta_attendance_followup_due(integer),
  public.meta_attendance_followup_reply(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.meta_attendance_followup_due(integer),
  public.meta_attendance_followup_reply(uuid, text, text, text, text) to service_role;
