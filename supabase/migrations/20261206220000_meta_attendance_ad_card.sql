-- Canal oficial: dados em texto do anuncio de origem (clique para WhatsApp) para o cartao no chat
-- e para a IA. Nao guarda imagem: so titulo, texto, tipo e link que a Meta ja envia no referral.
create function meta_attendance.ad_info(p_referral jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_referral) = 'object' then jsonb_strip_nulls(jsonb_build_object(
    'headline', left(nullif(btrim(p_referral->>'headline'), ''), 200),
    'body', left(nullif(btrim(p_referral->>'body'), ''), 600),
    'sourceType', left(p_referral->>'source_type', 20),
    'sourceUrl', case when p_referral->>'source_url' ~ '^https://' then left(p_referral->>'source_url', 500) end,
    'sourceId', left(p_referral->>'source_id', 40))) end
$$;

create or replace function public.meta_attendance_snapshot(p_limit integer default 60) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not meta_attendance.can_attend() then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object(
      'cycle_id', c.id, 'instance_name', ch.name, 'instance_label', ch.name,
      'jid', coalesce(ct.wa_id, ct.user_id), 'name', ct.profile_name,
      'phone', ct.wa_id, 'status', c.handler,
      'mine', (c.assigned_to is not null and c.assigned_to = (select auth.uid())),
      'opened_at', c.opened_at, 'owner_name', (select p.full_name from public.profiles p where p.id = c.assigned_to),
      'service_window_expires_at', c.service_window_expires_at, 'free_window_expires_at', c.free_window_expires_at,
      'from_ad', c.entry_point_at is not null, 'is_test', ch.is_test,
      'ad', meta_attendance.ad_info(c.referral),
      'messages', coalesce((select jsonb_agg(jsonb_build_object(
          'id', coalesce(m.wamid, m.id::text), 'body', m.body,
          'at', (extract(epoch from m.message_at) * 1000)::bigint,
          'direction', m.direction, 'type', m.type, 'status', m.status,
          'errorTitle', m.error_title) order by m.message_at)
        from (select * from meta_attendance.messages x where x.conversation_id = c.id
              order by x.message_at desc limit greatest(1, least(coalesce(p_limit, 60), 200))) m), '[]'::jsonb)
    ) order by coalesce(c.last_message_at, c.opened_at) desc)
    from meta_attendance.conversations c
    join meta_attendance.channels ch on ch.id = c.channel_id
    join meta_attendance.contacts ct on ct.id = c.contact_id
    where c.status = 'open'), '[]'::jsonb) end
$$;

-- A IA recebe tambem o anuncio de origem.
create or replace function public.meta_attendance_ai_start(p_phone_number_id text, p_wamid text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_msg meta_attendance.messages; v_claim jsonb; v_agent jsonb; v_history jsonb; v_ad jsonb;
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
  select meta_attendance.ad_info(c.referral) into v_ad from meta_attendance.conversations c where c.id = v_msg.conversation_id;

  return jsonb_build_object('reply', true, 'message_id', v_msg.id, 'conversation_id', v_msg.conversation_id,
    'agent_id', v_claim->>'agent_id', 'agent', v_agent, 'messages', coalesce(v_history, '[]'::jsonb), 'ad', v_ad);
end $$;
