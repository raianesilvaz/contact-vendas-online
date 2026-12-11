-- Desempenho dos anúncios (Hostinger): "Venda" só com venda cadastrada no sistema para o contato, em qualquer status
-- menos cancelada/reprovada. Finalizado como "Venda" (ou etiqueta de venda) sem cadastro encontrado vira
-- "Venda a confirmar" (outcome pending), fora da conversão.
create or replace function public.ads_performance_report_hostinger(p_from date, p_to date default null, p_instance text default null)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare v_from timestamptz; v_to timestamptz; v jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin' and p.active) then
    raise exception 'Somente administradores' using errcode = '42501';
  end if;
  v_from := (p_from::timestamp at time zone 'America/Sao_Paulo');
  v_to := (coalesce(p_to, (now() at time zone 'America/Sao_Paulo')::date) + 1)::timestamp at time zone 'America/Sao_Paulo';

  with inst as (
    select i.id, coalesce(nullif(btrim(n.display_name), ''), i.name) name from evolution."Instance" i
      left join contact_attendance.number_display_names n on n.instance_id = i.id
     where i."clientName" = 'contact_vps' and (p_instance is null or i.id = p_instance)
  ), base as (
    select c.id cycle_id, c.instance_id, c.remote_jid, c.opened_at, c.closed_at, c.status, c.assigned_to, c.ai_finished_at handoff_at,
           c.resolution_reason reason_name, case when c.closed_at is null then 'open' else 'closed' end state, i.name channel_name,
           first_in.push_name profile_name, first_in.ad,
           coalesce(nullif(btrim(d.data->>'phone'), ''),
             case when c.remote_jid like '%@s.whatsapp.net' then split_part(c.remote_jid, '@', 1) end,
             (select split_part(m.key->>'remoteJidAlt', '@', 1) from evolution."Message" m
               where m."instanceId" = c.instance_id and m.key->>'remoteJid' = c.remote_jid
                 and m.key->>'remoteJidAlt' ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$'
               order by m."messageTimestamp" desc limit 1)) raw_phone,
           (select count(*) from contact_attendance.message_links l join evolution."Message" m on m.id = l.message_id and m."instanceId" = l.instance_id
             where l.cycle_id = c.id and m.key->>'fromMe' = 'false') msgs_in,
           (select count(*) from contact_attendance.message_links l join evolution."Message" m on m.id = l.message_id and m."instanceId" = l.instance_id
             where l.cycle_id = c.id and m.key->>'fromMe' = 'true') msgs_out
      from contact_attendance.cycles c
      join inst i on i.id = c.instance_id
      left join contact_attendance.contact_details d on d.instance_id = c.instance_id and d.remote_jid = c.remote_jid
      left join lateral (
        select nullif(btrim(m."pushName"), '') push_name, contact_attendance.ad_info(m."contextInfo") ad
          from contact_attendance.message_links l join evolution."Message" m on m.id = l.message_id and m."instanceId" = l.instance_id
         where l.cycle_id = c.id and m.key->>'fromMe' = 'false'
         order by l.message_at, l.message_id limit 1
      ) first_in on true
     where c.opened_at >= v_from and c.opened_at < v_to
       and coalesce(c.resolution_reason, '') <> 'Cobrança realizada'
       and not exists(select 1 from contact_billing.jobs j where j.cycle_id = c.id)
  ), enriched as (
    select b.*, contact_attendance.canon_phone(b.raw_phone) phone, s.id sale_id, s.protocol sale_protocol, s.status::text sale_status,
           exists(select 1 from contact_attendance.customer_labels cl join public.attendance_labels l on l.id = cl.label_id
                   where cl.customer_key in (contact_attendance.canon_phone(b.raw_phone), b.remote_jid) and l.name ilike 'venda%') sale_label,
           p.full_name attendant
      from base b
      left join lateral (
        select s.* from public.sales s
         where b.raw_phone is not null
           and contact_attendance.canon_phone(b.raw_phone) in (contact_attendance.canon_phone(s.phone_1), contact_attendance.canon_phone(s.phone_2))
           and s.created_at >= b.opened_at - interval '1 day'
           and s.created_at < coalesce(b.closed_at, now()) + interval '30 days'
         order by (s.status::text in ('cancelada','reprovada')), s.created_at desc limit 1
      ) s on true
      left join public.profiles p on p.id = b.assigned_to
  ), leads as (
    select e.*,
      case when e.sale_id is not null and e.sale_status in ('cancelada','reprovada') then 'no_sale'
           when e.sale_id is not null then 'sale'
           when e.reason_name = 'Venda' or e.sale_label then 'pending'
           when e.state = 'open' then 'open'
           else 'no_sale' end outcome,
      case when e.sale_id is not null and e.sale_status in ('cancelada','reprovada') then 'Venda ' || e.sale_status
           when e.sale_id is not null then null
           when e.reason_name = 'Venda' or e.sale_label then 'Venda a confirmar'
           when e.state = 'open' then null
           else coalesce(e.reason_name, 'Sem motivo') end no_sale_reason,
      case when e.ad is not null then coalesce(e.ad->>'sourceId', 'ad') end ad_id,
      case when e.ad is not null then coalesce(e.ad->>'headline', e.ad->>'body',
        case when e.ad->>'sourceType' = 'post' then 'Anúncio no Status' else 'Anúncio sem título' end) end ad_title
    from enriched e
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'leads', count(*), 'from_ads', count(*) filter (where ad_id is not null),
        'sale', count(*) filter (where outcome = 'sale'), 'no_sale', count(*) filter (where outcome = 'no_sale'),
        'open', count(*) filter (where outcome = 'open'), 'pending', count(*) filter (where outcome = 'pending'), 'handoff', count(*) filter (where handoff_at is not null),
        'messages_in', coalesce(sum(msgs_in), 0), 'messages_out', coalesce(sum(msgs_out), 0)) from leads),
    'ads', coalesce((select jsonb_agg(a order by a.leads desc) from (
        select coalesce(ad_title, 'Sem anúncio (contato direto)') title, ad_id, count(*) leads,
               count(*) filter (where outcome = 'sale') sale, count(*) filter (where outcome = 'no_sale') no_sale,
               count(*) filter (where outcome = 'open') open, count(*) filter (where outcome = 'pending') pending, count(*) filter (where handoff_at is not null) handoff
          from leads group by 1, 2) a), '[]'),
    'reasons', coalesce((select jsonb_agg(r order by r.total desc) from (
        select no_sale_reason reason, count(*) total from leads where outcome = 'no_sale' group by 1) r), '[]'),
    'leads', coalesce((select jsonb_agg(jsonb_build_object(
        'cycle_id', l.cycle_id, 'opened_at', l.opened_at, 'closed_at', l.closed_at, 'state', l.state, 'handler', l.status,
        'name', l.profile_name, 'phone', case when l.raw_phone is not null then '+' || l.raw_phone end, 'channel', l.channel_name, 'ad', l.ad_title,
        'outcome', l.outcome, 'reason', l.no_sale_reason, 'reason_name', l.reason_name, 'handoff_at', l.handoff_at, 'handoff_reason', null,
        'attendant', l.attendant, 'sale_protocol', l.sale_protocol, 'sale_status', l.sale_status, 'sale_label', l.sale_label,
        'msgs_in', l.msgs_in, 'msgs_out', l.msgs_out, 'billable', 0, 'free', 0
      ) order by l.opened_at desc) from (select * from leads order by opened_at desc limit 500) l), '[]'),
    'costs', jsonb_build_object('by_type', '[]'::jsonb, 'rates', null),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', coalesce(nullif(btrim(n.display_name), ''), i.name)) order by coalesce(nullif(btrim(n.display_name), ''), i.name))
        from evolution."Instance" i left join contact_attendance.number_display_names n on n.instance_id = i.id where i."clientName" = 'contact_vps'), '[]')
  ) into v;
  return v;
end $function$;

revoke all on function public.ads_performance_report_hostinger(date, date, text) from public, anon;
grant execute on function public.ads_performance_report_hostinger(date, date, text) to authenticated;
