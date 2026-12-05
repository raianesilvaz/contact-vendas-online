-- Agente de IA por canal da Meta e regra de quando a IA deve responder.
alter table meta_attendance.channels
  add column agent_id uuid references public.contact_ai_agents(id) on delete set null;
alter table meta_attendance.messages
  add column ai_claimed_at timestamptz;

-- Decide, de forma atomica, se a IA responde a uma mensagem recebida.
-- Marca a mensagem como "reservada" so quando a resposta e permitida (nunca responde duas vezes).
create function public.meta_attendance_ai_claim(p_message_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m record; reason text;
begin
  select msg.id, msg.direction, msg.message_at, msg.ai_claimed_at, msg.conversation_id,
         c.status as conv_status, c.handler, c.service_window_expires_at,
         ch.status as ch_status, ch.agent_id
    into m
    from meta_attendance.messages msg
    join meta_attendance.conversations c on c.id = msg.conversation_id
    join meta_attendance.channels ch on ch.id = msg.channel_id
   where msg.id = p_message_id
   for update of msg;
  if not found then return jsonb_build_object('reply', false, 'reason', 'not_found'); end if;
  reason := case
    when m.direction <> 'in' then 'not_inbound'
    when m.ai_claimed_at is not null then 'already_claimed'
    when m.agent_id is null then 'no_agent'
    when m.ch_status <> 'active' then 'channel_inactive'
    when m.conv_status <> 'open' then 'closed'
    when m.handler <> 'ai' then 'human_handler'
    when m.service_window_expires_at is null or m.service_window_expires_at <= now() then 'window_expired'
    when exists(select 1 from meta_attendance.messages x where x.conversation_id = m.conversation_id
                and x.direction = 'in' and x.message_at > m.message_at) then 'superseded'
    when exists(select 1 from meta_attendance.messages x where x.conversation_id = m.conversation_id
                and x.direction = 'out' and x.message_at >= m.message_at) then 'answered'
    else null end;
  if reason is not null then return jsonb_build_object('reply', false, 'reason', reason); end if;
  update meta_attendance.messages set ai_claimed_at = now() where id = p_message_id;
  return jsonb_build_object('reply', true, 'agent_id', m.agent_id, 'conversation_id', m.conversation_id);
end $$;

-- Lista dos canais da Meta para a tela de Numeros (somente administrador).
create function public.meta_attendance_channels() returns table(
  id uuid, name text, display_phone_number text, is_test boolean, status text, agent_id uuid, agent_name text)
language sql stable security definer set search_path = '' as $$
  select ch.id, ch.name, ch.display_phone_number, ch.is_test, ch.status, ch.agent_id, a.config->>'name'
    from meta_attendance.channels ch
    left join public.contact_ai_agents a on a.id = ch.agent_id and a.deleted_at is null
   where exists(select 1 from public.profiles p where p.id = (select auth.uid())
                and p.active = true and p.deleted_at is null and p.role = 'admin')
   order by ch.created_at
$$;

-- Define (ou remove) o agente de IA de um canal da Meta (somente administrador).
create function public.meta_attendance_set_agent(p_channel uuid, p_agent uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid())
                and p.active = true and p.deleted_at is null and p.role = 'admin') then
    raise exception 'Acesso exclusivo do administrador.' using errcode = '42501';
  end if;
  if p_agent is not null and not exists(select 1 from public.contact_ai_agents a
        where a.id = p_agent and a.deleted_at is null
          and a.config->>'category' in ('Vendas','Cobrança') and coalesce(a.config->>'enabled','true') = 'true') then
    raise exception 'Agente indisponível.' using errcode = '22023';
  end if;
  update meta_attendance.channels set agent_id = p_agent, updated_at = now() where id = p_channel;
  if not found then raise exception 'Canal não encontrado.' using errcode = 'P0002'; end if;
end $$;

revoke all on function public.meta_attendance_ai_claim(uuid), public.meta_attendance_channels(),
  public.meta_attendance_set_agent(uuid, uuid) from public, anon, authenticated;
grant execute on function public.meta_attendance_ai_claim(uuid) to service_role;
grant execute on function public.meta_attendance_channels(), public.meta_attendance_set_agent(uuid, uuid)
  to authenticated, service_role;
