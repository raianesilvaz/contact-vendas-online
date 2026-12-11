-- Miniatura do anúncio no cartão do atendimento (números por QR / Hostinger).
-- A primeira mensagem de quem vem de anúncio traz contextInfo.externalAdReply.thumbnail: JPEG pequeno em base64
-- (~2,6 KB; presente em 46 de 46 mensagens de anúncio na semana até 2026-12-11). Não expira como o thumbnailUrl.
-- Vai em contact_attendance_context (carregado ao abrir a conversa), não no snapshot da fila, para não pesar a lista.
-- Só aceita JPEG base64 (prefixo /9j/) até 20 mil caracteres. Base: 20261211190000_attendance_context_history.sql.
create or replace function public.contact_attendance_context(p_cycle uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_role text; v_phone text; v_meta boolean := false; v_sales int := 0;
  v_kind text; v_due date; v_amount numeric; v_job_sale uuid; v_inst_id uuid; v_sent timestamptz;
  v_sale_id uuid; v_sale jsonb; v_seller uuid; v_open jsonb; v_ad_thumb text; c contact_attendance.cycles;
begin
  select p.role::text into v_role from public.profiles p
   where p.id = auth.uid() and p.active = true and (p.role = 'admin' or p.attendance_enabled is true);
  if v_role is null then raise exception 'Sem autorização' using errcode = '42501'; end if;

  select * into c from contact_attendance.cycles where id = p_cycle;
  if found then
    select j.kind::text, j.due_date, j.amount, j.sale_id, j.installment_id, j.phone, j.sent_at
      into v_kind, v_due, v_amount, v_job_sale, v_inst_id, v_phone, v_sent
      from contact_billing.jobs j where j.cycle_id = p_cycle order by j.created_at desc limit 1;
    -- Histórico: venda e telefone da cobrança mais recente de outro atendimento do mesmo contato.
    if v_job_sale is null then
      select coalesce(v_job_sale, j.sale_id), coalesce(v_phone, j.phone) into v_job_sale, v_phone
        from contact_billing.jobs j join contact_attendance.cycles o on o.id = j.cycle_id
       where o.instance_id = c.instance_id and o.remote_jid = c.remote_jid and j.sale_id is not null
       order by j.created_at desc limit 1;
    end if;
    v_phone := coalesce(v_phone,
      (select nullif(btrim(d.data->>'phone'), '') from contact_attendance.contact_details d
        where d.instance_id = c.instance_id and d.remote_jid = c.remote_jid),
      case when c.remote_jid like '%@s.whatsapp.net' then split_part(c.remote_jid, '@', 1) end,
      (select split_part(m.key->>'remoteJidAlt', '@', 1) from evolution."Message" m
        where m."instanceId" = c.instance_id and m.key->>'remoteJid' = c.remote_jid
          and m.key->>'remoteJidAlt' ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$'
        order by m."messageTimestamp" desc limit 1));
    -- Miniatura do anúncio de origem: mensagem do cliente mais recente com externalAdReply.thumbnail.
    select m."contextInfo"#>>'{externalAdReply,thumbnail}' into v_ad_thumb from evolution."Message" m
     where m."instanceId" = c.instance_id and m.key->>'remoteJid' = c.remote_jid and m.key->>'fromMe' = 'false'
       and m."contextInfo"#>>'{externalAdReply,thumbnail}' ~ '^/9j/[A-Za-z0-9+/=]+$'
       and length(m."contextInfo"#>>'{externalAdReply,thumbnail}') <= 20000
     order by m."messageTimestamp" desc limit 1;
  elsif exists(select 1 from meta_attendance.conversations m where m.id = p_cycle) then
    v_meta := true;
    select ct.wa_id into v_phone from meta_attendance.conversations m join meta_attendance.contacts ct on ct.id = m.contact_id where m.id = p_cycle;
  else
    return '{}'::jsonb;
  end if;

  if v_job_sale is not null then
    v_sale_id := v_job_sale;
  elsif v_phone is not null and length(regexp_replace(v_phone, '\D', '', 'g')) >= 10 then
    select s.id into v_sale_id from public.sales s
     where contact_attendance.canon_phone(s.phone_1) = contact_attendance.canon_phone(v_phone)
        or contact_attendance.canon_phone(s.phone_2) = contact_attendance.canon_phone(v_phone)
     order by (s.status::text in ('cancelada', 'reprovada')), s.created_at desc limit 1;
    select count(*) into v_sales from public.sales s
     where contact_attendance.canon_phone(s.phone_1) = contact_attendance.canon_phone(v_phone)
        or contact_attendance.canon_phone(s.phone_2) = contact_attendance.canon_phone(v_phone);
  end if;

  if v_sale_id is not null then
    select s.seller_id, jsonb_build_object(
      'protocol', s.protocol, 'status', s.status, 'plan', s.plan_name, 'contract', s.contract_number,
      'installedAt', s.installation_date, 'value', coalesce(s.promo_value, s.value), 'otherSales', greatest(v_sales - 1, 0))
      into v_seller, v_sale from public.sales s where s.id = v_sale_id;
    if not (v_role in ('admin', 'financeiro', 'supervisora') or v_seller = auth.uid() or v_job_sale = v_sale_id) then
      v_sale := null;
    else
      select jsonb_build_object('dueDate', i.due_date, 'amount', i.amount, 'installmentNo', i.installment_no) into v_open
        from public.finance_installments i join public.finance_accounts a on a.id = i.account_id
       where a.sale_id = v_sale_id and i.status::text = 'pendente' order by i.due_date limit 1;
      v_sale := v_sale || jsonb_build_object('openInvoice', v_open);
    end if;
  end if;

  return jsonb_build_object(
    'billing', case when v_kind is null then null else jsonb_build_object(
      'kind', v_kind, 'dueDate', v_due, 'amount', v_amount, 'sentAt', v_sent,
      'installmentNo', (select i.installment_no from public.finance_installments i where i.id = v_inst_id)) end,
    'sale', v_sale,
    'meta', v_meta,
    'adThumb', v_ad_thumb);
end $function$;
