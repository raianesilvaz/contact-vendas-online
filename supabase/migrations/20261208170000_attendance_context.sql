-- Tela de Atendimento (etapa 2): contexto da conversa.
-- "Por que está aqui" (cobrança que abriu a conversa) e a venda do cliente no painel lateral.
-- A venda aparece para admin, financeiro e supervisão, para a vendedora da própria venda
-- ou quando a conversa nasceu de uma cobrança daquela venda (o atendente já vê a fatura).
create or replace function public.contact_attendance_context(p_cycle uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text; v_phone text; v_meta boolean := false; v_sales int := 0;
  v_kind text; v_due date; v_amount numeric; v_job_sale uuid; v_inst_id uuid; v_sent timestamptz;
  v_sale_id uuid; v_sale jsonb; v_seller uuid; v_open jsonb;
begin
  select p.role::text into v_role from public.profiles p
   where p.id = auth.uid() and p.active = true and (p.role = 'admin' or p.attendance_enabled is true);
  if v_role is null then raise exception 'Sem autorização' using errcode = '42501'; end if;

  if exists(select 1 from contact_attendance.cycles c where c.id = p_cycle) then
    select j.kind::text, j.due_date, j.amount, j.sale_id, j.installment_id, j.phone, j.sent_at
      into v_kind, v_due, v_amount, v_job_sale, v_inst_id, v_phone, v_sent
      from contact_billing.jobs j where j.cycle_id = p_cycle order by j.created_at desc limit 1;
    v_phone := coalesce(v_phone,
      (select nullif(btrim(d.data->>'phone'), '') from contact_attendance.cycles c
         join contact_attendance.contact_details d on d.instance_id = c.instance_id and d.remote_jid = c.remote_jid where c.id = p_cycle),
      (select split_part(c.remote_jid, '@', 1) from contact_attendance.cycles c where c.id = p_cycle and c.remote_jid like '%@s.whatsapp.net'));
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
    'meta', v_meta);
end $$;
revoke all on function public.contact_attendance_context(uuid) from public, anon;
grant execute on function public.contact_attendance_context(uuid) to authenticated;
