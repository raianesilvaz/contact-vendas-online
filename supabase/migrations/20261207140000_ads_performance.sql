-- Tela "Desempenho dos anúncios" (Automação): analítico de leads do número oficial e custo das mensagens do WhatsApp.
-- Lead = cada atendimento (ciclo) do número oficial. Venda = venda no sistema com o mesmo telefone (até 30 dias
-- depois do contato) ou motivo "Venda" na finalização. Venda cancelada/reprovada conta como não venda.

create table meta_attendance.price_rates (
  category text primary key check (category in ('marketing','utility','authentication','authentication_international','service')),
  price_brl numeric(10,4) check (price_brl is null or price_brl >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into meta_attendance.price_rates (category) values ('marketing'),('utility'),('authentication'),('authentication_international'),('service');
alter table meta_attendance.price_rates enable row level security;
revoke all on meta_attendance.price_rates from public, anon, authenticated;

create function public.meta_price_rates_save(p_rates jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin' and p.active) then
    raise exception 'Somente administradores' using errcode = '42501';
  end if;
  for k, v in select * from jsonb_each(coalesce(p_rates, '{}')) loop
    update meta_attendance.price_rates
       set price_brl = case when jsonb_typeof(v) = 'number' then (v #>> '{}')::numeric end,
           updated_at = now(), updated_by = auth.uid()
     where category = k;
  end loop;
  return true;
end $$;

create function public.ads_performance_report(p_from date, p_to date default null, p_channel uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_from timestamptz; v_to timestamptz; v jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin' and p.active) then
    raise exception 'Somente administradores' using errcode = '42501';
  end if;
  v_from := (p_from::timestamp at time zone 'America/Sao_Paulo');
  v_to := (coalesce(p_to, (now() at time zone 'America/Sao_Paulo')::date) + 1)::timestamp at time zone 'America/Sao_Paulo';

  with cycles as (
    -- atendimentos finalizados com registro
    select k.id cycle_id, k.conversation_id, k.channel_id, k.contact_id, k.opened_at, k.closed_at, 'closed' state,
           null::text handler, k.assigned_to, k.reason_name, k.referral, k.ctwa_clid, k.handoff_at, k.handoff_reason
      from meta_attendance.closures k
    union all
    -- atendimento em andamento
    select c.id, c.id, c.channel_id, c.contact_id, c.opened_at, null, 'open', c.handler, c.assigned_to, null, c.referral, c.ctwa_clid, c.handoff_at, c.handoff_reason
      from meta_attendance.conversations c where c.status = 'open'
    union all
    -- finalizados antes do registro de motivo (último ciclo de cada conversa fechada sem histórico)
    select c.id, c.id, c.channel_id, c.contact_id, c.opened_at, coalesce(c.last_message_at, c.opened_at), 'legacy', c.handler, c.assigned_to, null, c.referral, c.ctwa_clid, c.handoff_at, c.handoff_reason
      from meta_attendance.conversations c
     where c.status <> 'open' and not exists(select 1 from meta_attendance.closures k where k.conversation_id = c.id and k.opened_at = c.opened_at)
  ), base as (
    select y.*, ct.wa_id, ct.profile_name, ch.name channel_name, contact_attendance.canon_phone(ct.wa_id) phone
      from cycles y
      join meta_attendance.contacts ct on ct.id = y.contact_id
      join meta_attendance.channels ch on ch.id = y.channel_id
     where y.opened_at >= v_from and y.opened_at < v_to and (p_channel is null or y.channel_id = p_channel)
  ), enriched as (
    select b.*, s.id sale_id, s.protocol sale_protocol, s.status::text sale_status, s.created_at sale_at,
           exists(select 1 from contact_attendance.customer_labels cl join public.attendance_labels l on l.id = cl.label_id
                   where cl.customer_key = b.phone and l.name ilike 'venda%') sale_label,
           (select count(*) from meta_attendance.messages m where m.conversation_id = b.conversation_id and m.direction = 'in'
              and m.message_at >= b.opened_at and (b.closed_at is null or m.message_at <= b.closed_at)) msgs_in,
           (select count(*) from meta_attendance.messages m where m.conversation_id = b.conversation_id and m.direction = 'out'
              and m.message_at >= b.opened_at and (b.closed_at is null or m.message_at <= b.closed_at)) msgs_out,
           p.full_name attendant
      from base b
      left join lateral (
        select s.* from public.sales s
         where b.phone is not null
           and b.phone in (contact_attendance.canon_phone(s.phone_1), contact_attendance.canon_phone(s.phone_2))
           and s.created_at >= b.opened_at - interval '1 day'
           and s.created_at < coalesce(b.closed_at, now()) + interval '30 days'
         order by (s.status::text in ('cancelada','reprovada')), s.created_at desc limit 1
      ) s on true
      left join public.profiles p on p.id = b.assigned_to
  ), leads as (
    select e.*,
      case when e.sale_id is not null and e.sale_status in ('cancelada','reprovada') then 'no_sale'
           when e.sale_id is not null or e.reason_name = 'Venda' or e.sale_label then 'sale'
           when e.state = 'open' then 'open'
           else 'no_sale' end outcome,
      case when e.sale_id is not null and e.sale_status in ('cancelada','reprovada') then 'Venda ' || e.sale_status
           when e.sale_id is not null or e.reason_name = 'Venda' or e.sale_label then null
           when e.state = 'open' then null
           when e.state = 'legacy' then 'Sem motivo (antes do registro)'
           else coalesce(e.reason_name, 'Sem motivo') end no_sale_reason,
      coalesce(e.referral->>'source_id', case when e.ctwa_clid is not null then 'ctwa' end) ad_id,
      coalesce(nullif(e.referral->>'headline', ''), nullif(e.referral->>'body', ''), case when e.referral is not null or e.ctwa_clid is not null then 'Anúncio sem título' end) ad_title
    from enriched e
  ), priced as (
    select distinct on (se.wamid) se.wamid, se.pricing, m.conversation_id, m.message_at
      from meta_attendance.status_events se
      join meta_attendance.messages m on m.wamid = se.wamid
     where se.pricing is not null and m.message_at >= v_from and m.message_at < v_to
       and (p_channel is null or m.channel_id = p_channel)
     order by se.wamid, se.event_at desc
  ), priced_lead as (
    select p.*, (p.pricing->>'billable')::boolean billable, coalesce(p.pricing->>'category', 'service') category, p.pricing->>'type' ptype,
           (select l.cycle_id from leads l where l.conversation_id = p.conversation_id and p.message_at >= l.opened_at - interval '1 minute'
              order by l.opened_at desc limit 1) cycle_id
      from priced p
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'leads', count(*), 'from_ads', count(*) filter (where ad_id is not null),
        'sale', count(*) filter (where outcome = 'sale'), 'no_sale', count(*) filter (where outcome = 'no_sale'),
        'open', count(*) filter (where outcome = 'open'), 'handoff', count(*) filter (where handoff_at is not null),
        'messages_in', coalesce(sum(msgs_in), 0), 'messages_out', coalesce(sum(msgs_out), 0)) from leads),
    'ads', coalesce((select jsonb_agg(a order by a.leads desc) from (
        select coalesce(ad_title, 'Sem anúncio (contato direto)') title, ad_id, count(*) leads,
               count(*) filter (where outcome = 'sale') sale, count(*) filter (where outcome = 'no_sale') no_sale,
               count(*) filter (where outcome = 'open') open, count(*) filter (where handoff_at is not null) handoff
          from leads group by 1, 2) a), '[]'),
    'reasons', coalesce((select jsonb_agg(r order by r.total desc) from (
        select no_sale_reason reason, count(*) total from leads where outcome = 'no_sale' group by 1) r), '[]'),
    'leads', coalesce((select jsonb_agg(jsonb_build_object(
        'cycle_id', l.cycle_id, 'opened_at', l.opened_at, 'closed_at', l.closed_at, 'state', l.state, 'handler', l.handler,
        'name', l.profile_name, 'phone', l.wa_id, 'channel', l.channel_name, 'ad', l.ad_title,
        'outcome', l.outcome, 'reason', l.no_sale_reason, 'reason_name', l.reason_name, 'handoff_at', l.handoff_at, 'handoff_reason', l.handoff_reason,
        'attendant', l.attendant, 'sale_protocol', l.sale_protocol, 'sale_status', l.sale_status, 'sale_label', l.sale_label,
        'msgs_in', l.msgs_in, 'msgs_out', l.msgs_out,
        'billable', (select count(*) from priced_lead p where p.cycle_id = l.cycle_id and p.billable),
        'free', (select count(*) from priced_lead p where p.cycle_id = l.cycle_id and not p.billable)
      ) order by l.opened_at desc) from (select * from leads order by opened_at desc limit 500) l), '[]'),
    'costs', jsonb_build_object(
        'by_type', coalesce((select jsonb_agg(c order by c.messages desc) from (
            select p.category, p.ptype, p.billable, count(*) messages, r.price_brl,
                   case when p.billable then count(*) * r.price_brl else 0 end cost
              from priced_lead p left join meta_attendance.price_rates r on r.category = p.category
             group by p.category, p.ptype, p.billable, r.price_brl) c), '[]'),
        'rates', (select jsonb_object_agg(category, price_brl) from meta_attendance.price_rates)),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name) from meta_attendance.channels), '[]')
  ) into v;
  return v;
end $$;

revoke all on function public.ads_performance_report(date, date, uuid) from public, anon;
revoke all on function public.meta_price_rates_save(jsonb) from public, anon;
grant execute on function public.ads_performance_report(date, date, uuid) to authenticated;
grant execute on function public.meta_price_rates_save(jsonb) to authenticated;
notify pgrst, 'reload schema';
