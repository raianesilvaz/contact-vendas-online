-- Canal oficial: atendimento finalizado e reaberto pelo cliente começa do zero para a IA.
-- A IA (resposta e retomada) só recebe as mensagens do atendimento atual (desde opened_at), não o
-- histórico dos atendimentos já finalizados. O histórico continua visível para a equipe na tela.
-- A mensagem que reabre a conversa é gravada na mesma transação (created_at = opened_at), por isso
-- o filtro usa created_at (message_at é o horário do celular do cliente e vem alguns segundos antes).

create or replace function public.meta_attendance_ai_start(p_phone_number_id text, p_wamid text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_msg meta_attendance.messages; v_claim jsonb; v_agent jsonb; v_history jsonb; v_ad jsonb;
        v_cfg jsonb; v_latest timestamptz; v_ready timestamptz; v_conv meta_attendance.conversations; v_count integer;
begin
  select m.* into v_msg from meta_attendance.messages m
    join meta_attendance.channels ch on ch.id = m.channel_id
   where ch.phone_number_id = p_phone_number_id and m.wamid = p_wamid;
  if not found then return jsonb_build_object('reply', false, 'reason', 'not_found'); end if;
  if exists(select 1 from meta_attendance.messages x where x.conversation_id = v_msg.conversation_id
            and x.direction = 'in' and x.message_at > v_msg.message_at) then
    return jsonb_build_object('reply', false, 'reason', 'superseded');
  end if;

  select a.config into v_cfg
    from meta_attendance.channels ch join public.contact_ai_agents a on a.id = ch.agent_id and a.deleted_at is null
   where ch.id = v_msg.channel_id and a.config->>'category' = 'Vendas' and coalesce(a.config->>'enabled', 'true') = 'true';
  if v_cfg is not null then
    if not meta_attendance.ai_hours_ok(v_cfg) then return jsonb_build_object('reply', false, 'reason', 'outside_hours'); end if;
    -- Espera o cliente terminar de escrever (mensagens seguidas viram uma resposta só).
    select max(x.message_at) into v_latest from meta_attendance.messages x
     where x.conversation_id = v_msg.conversation_id and x.direction = 'in';
    v_ready := greatest(v_latest, v_msg.created_at) + make_interval(secs => contact_attendance.ai_number(v_cfg->>'group', 10, 0, 60));
    if now() < v_ready then
      return jsonb_build_object('reply', false, 'reason', 'wait', 'wait_ms', ceil(extract(epoch from v_ready - now()) * 1000)::integer);
    end if;
  end if;

  v_claim := public.meta_attendance_ai_claim(v_msg.id);
  if not coalesce((v_claim->>'reply')::boolean, false) then return v_claim; end if;

  select a.config into v_agent
    from public.contact_ai_agents a
   where a.id = (v_claim->>'agent_id')::uuid and a.deleted_at is null
     and a.config->>'category' = 'Vendas' and coalesce(a.config->>'enabled', 'true') = 'true';
  if v_agent is null then return jsonb_build_object('reply', false, 'reason', 'agent_unavailable'); end if;

  -- Limite de respostas da IA neste atendimento: passa para a equipe.
  select * into v_conv from meta_attendance.conversations where id = v_msg.conversation_id for update;
  select count(*) into v_count from meta_attendance.messages x
   where x.conversation_id = v_conv.id and x.direction = 'out' and x.ai_reply_to is not null and x.message_at >= v_conv.opened_at;
  if v_count >= contact_attendance.ai_number(v_agent->>'maxReplies', 50, 1, 200) then
    update meta_attendance.conversations set handler = 'human', assigned_to = null, handoff_at = now(),
      handoff_reason = 'limite_de_respostas',
      handoff_summary = 'A IA atingiu o limite de respostas configurado no agente. Atendimento aguardando a equipe.'
     where id = v_conv.id;
    return jsonb_build_object('reply', false, 'reason', 'max_replies');
  end if;

  select jsonb_agg(jsonb_build_object('direction', h.direction, 'body', h.body) order by h.message_at, h.created_at) into v_history
    from (select x.direction, x.body, x.message_at, x.created_at from meta_attendance.messages x
           where x.conversation_id = v_msg.conversation_id and x.status <> 'failed' and coalesce(x.body, '') <> ''
             and x.created_at >= v_conv.opened_at
           order by x.message_at desc, x.created_at desc limit 40) h;
  v_ad := meta_attendance.ad_info(v_conv.referral);

  return jsonb_build_object('reply', true, 'message_id', v_msg.id, 'conversation_id', v_msg.conversation_id,
    'agent_id', v_claim->>'agent_id', 'agent', v_agent, 'messages', coalesce(v_history, '[]'::jsonb), 'ad', v_ad);
end $$;

create or replace function public.meta_attendance_followup_due(p_limit integer default 5) returns jsonb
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
    select c.id, c.referral, c.opened_at, a.id agent_id, a.config, last_in.at anchor_at
      from meta_attendance.conversations c
      join meta_attendance.channels ch on ch.id = c.channel_id and ch.status = 'active'
      join public.contact_ai_agents a on a.id = ch.agent_id and a.deleted_at is null
      cross join lateral (select max(m.message_at) at from meta_attendance.messages m
                           where m.conversation_id = c.id and m.direction = 'in' and m.created_at >= c.opened_at) last_in
     where c.status = 'open' and c.handler = 'ai' and c.assigned_to is null
       and a.config->>'category' = 'Vendas' and coalesce(a.config->>'enabled','true') = 'true'
       and a.config->>'follow' = 'true' and coalesce(a.config->>'followPaidOnly','false') = 'false'
       and last_in.at is not null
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
               and x.created_at >= r.opened_at
             order by x.message_at desc, x.created_at desc limit 40) h;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'conversation_id', r.id, 'attempt', v_slot,
      'agent_id', r.agent_id, 'agent', r.config, 'ad', meta_attendance.ad_info(r.referral), 'messages', coalesce(v_history, '[]'::jsonb)));
  end loop;
  return v_out;
end $$;
