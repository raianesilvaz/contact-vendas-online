-- Cobrança automática também para a Desktop, na mesma fila e no mesmo agente de cobrança.
-- Só entram as faturas que já existem no Financeiro Desktop (2 primeiras após instalar, instalados desde 01/11/2026).
-- O job passa a informar a operadora; o Worker usa as mensagens Desktop (billingDesktop*) quando for Desktop.
-- Claro: mesma regra e mesmas mensagens de antes.
do $mig$
declare
  v_def text := pg_get_functiondef('contact_billing.candidates(integer,uuid)'::regprocedure);
  v_old text := $o$and lower(o.name)='claro'$o$;
  v_new text := $n$and lower(o.name) in ('claro','desktop')$n$;
begin
  if position(v_old in v_def) = 0 then raise exception 'contact_billing.candidates mudou; revisar esta migração'; end if;
  execute replace(v_def, v_old, v_new);

  v_def := pg_get_functiondef('contact_billing.job'::regproc);
  v_old := $o$'address',(select s.full_address from public.sales s where s.id=j.sale_id));$o$;
  v_new := $n$'address',(select s.full_address from public.sales s where s.id=j.sale_id),
       'operator',(select lower(o.name) from public.sales s join public.operators o on o.id=s.operator_id where s.id=j.sale_id));$n$;
  if position(v_old in v_def) = 0 then raise exception 'contact_billing.job mudou; revisar esta migração'; end if;
  execute replace(v_def, v_old, v_new);
end
$mig$;
notify pgrst,'reload schema';

-- Textos Desktop = cópia dos textos atuais da Claro, trocando só a linha da operadora.
-- Só preenche se ainda não existir (não sobrescreve texto editado na tela).
update public.contact_ai_agents a
   set config = a.config || (
     select coalesce(jsonb_object_agg('billingDesktop'||substr(k,8), replace(a.config->>k, '🌐 Operadora: Claro', '🌐 Operadora: Desktop')), '{}'::jsonb)
       from unnest(array['billingReminder','billingOverdue','billingUrgent']) k
      where a.config->>k is not null and a.config->>('billingDesktop'||substr(k,8)) is null)
 where a.deleted_at is null and a.config->>'category' = 'Cobrança';

-- Prompt da IA: a operadora segue a mensagem de cobrança enviada (Claro ou Desktop).
update public.contact_ai_agents a
   set config = jsonb_set(a.config, '{prompt}', to_jsonb(replace(a.config->>'prompt',
       '🌐 Operadora: Claro', '🌐 Operadora: [a mesma da mensagem de cobrança enviada: Claro ou Desktop]')))
 where a.deleted_at is null and a.config->>'category' = 'Cobrança' and a.config->>'prompt' like '%🌐 Operadora: Claro%';
