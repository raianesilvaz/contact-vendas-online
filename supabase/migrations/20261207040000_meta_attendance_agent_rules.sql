-- Canal oficial: a IA passa a seguir todas as regras de atendimento do agente, como na Evolution.
--   group      -> agrupamento de mensagens (segundos sem mensagem nova do cliente antes de responder)
--   start/end  -> horário permitido (fora dele a IA espera e responde quando o horário abrir)
--   maxReplies -> máximo de respostas por atendimento (ao atingir, passa para a equipe)

-- Horário permitido do agente (America/Sao_Paulo), inclusive janelas que passam da meia-noite.
create function meta_attendance.ai_hours_ok(p_config jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare v_now time := (now() at time zone 'America/Sao_Paulo')::time; v_start time; v_end time;
begin
  if coalesce(p_config->>'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or coalesce(p_config->>'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or p_config->>'start' = p_config->>'end' then
    return true;
  end if;
  v_start := (p_config->>'start')::time; v_end := (p_config->>'end')::time;
  if v_start < v_end then return v_now between v_start and v_end; end if;
  return not (v_now > v_end and v_now < v_start);
end $$;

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
           order by x.message_at desc, x.created_at desc limit 40) h;
  v_ad := meta_attendance.ad_info(v_conv.referral);

  return jsonb_build_object('reply', true, 'message_id', v_msg.id, 'conversation_id', v_msg.conversation_id,
    'agent_id', v_claim->>'agent_id', 'agent', v_agent, 'messages', coalesce(v_history, '[]'::jsonb), 'ad', v_ad);
end $$;

-- Mensagens de clientes ainda sem resposta da IA (fora do horário quando chegaram, falha do Worker...).
-- O cron do Worker passa por elas a cada minuto; meta_attendance_ai_start confere tudo de novo.
create function public.meta_attendance_ai_pending(p_limit integer default 10) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('phoneNumberId', p.phone_number_id, 'wamid', p.wamid)), '[]'::jsonb)
    from (select ch.phone_number_id, m.wamid
            from meta_attendance.conversations c
            join meta_attendance.channels ch on ch.id = c.channel_id and ch.status = 'active'
            join public.contact_ai_agents a on a.id = ch.agent_id and a.deleted_at is null
            cross join lateral (select x.* from meta_attendance.messages x where x.conversation_id = c.id and x.direction = 'in'
                                 order by x.message_at desc, x.created_at desc limit 1) m
           where c.status = 'open' and c.handler = 'ai'
             and a.config->>'category' = 'Vendas' and coalesce(a.config->>'enabled', 'true') = 'true'
             and meta_attendance.ai_hours_ok(a.config)
             and c.service_window_expires_at > now() + interval '1 minute'
             and m.wamid is not null and m.ai_claimed_at is null
             and m.created_at < now() - make_interval(secs => contact_attendance.ai_number(a.config->>'group', 10, 0, 60) + 20)
             and not exists(select 1 from meta_attendance.messages o where o.conversation_id = c.id
                            and o.direction = 'out' and o.message_at >= m.message_at)
           order by m.message_at
           limit greatest(1, least(coalesce(p_limit, 10), 10))) p
$$;

revoke all on function meta_attendance.ai_hours_ok(jsonb) from public, anon, authenticated;
revoke all on function public.meta_attendance_ai_pending(integer) from public, anon, authenticated;
grant execute on function public.meta_attendance_ai_pending(integer) to service_role;
