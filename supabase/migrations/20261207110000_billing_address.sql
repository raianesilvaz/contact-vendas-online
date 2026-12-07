-- Cobrança: o card passa a mostrar o endereço do cliente de forma parcial (sem CEP e sem números),
-- mascarado no Worker pela variável [ENDERECO]. Aqui: o job entrega o endereço da venda e os modelos
-- do agente de cobrança ganham a linha "📍 Endereço: [ENDERECO]" logo depois do contrato.
do $mig$
declare
  v_def text := pg_get_functiondef('contact_billing.job'::regproc);
  v_old text := $o$'contract',c.contract_number,'invoice',c.invoice_no,'due_date',j.due_date,'amount',j.amount,'agent',n.config);$o$;
  v_new text := $n$'contract',c.contract_number,'invoice',c.invoice_no,'due_date',j.due_date,'amount',j.amount,'agent',n.config,
       'address',(select s.full_address from public.sales s where s.id=j.sale_id));$n$;
begin
  if position(v_old in v_def) = 0 then raise exception 'contact_billing.job mudou; revisar esta migração'; end if;
  execute replace(v_def, v_old, v_new);
end
$mig$;

-- Só o agente de cobrança e só onde a linha do contrato existe e o endereço ainda não está.
update public.contact_ai_agents a
   set config = a.config || (
     select jsonb_object_agg(k, replace(a.config->>k, E'🔢 Contrato: [CONTRATO]\n', E'🔢 Contrato: [CONTRATO]\n📍 Endereço: [ENDERECO]\n'))
       from unnest(array['billingReminder','billingOverdue','billingUrgent']) k
      where a.config->>k like E'%🔢 Contrato: [CONTRATO]\n%' and a.config->>k not like '%[ENDERECO]%')
 where a.deleted_at is null and a.config->>'category' = 'Cobrança'
   and exists(select 1 from unnest(array['billingReminder','billingOverdue','billingUrgent']) k
              where a.config->>k like E'%🔢 Contrato: [CONTRATO]\n%' and a.config->>k not like '%[ENDERECO]%');
