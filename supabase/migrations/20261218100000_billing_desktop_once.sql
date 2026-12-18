-- Cobrança automática Desktop: só a 1ª fatura e uma única mensagem por cliente.
-- A trava fica no "base" (antes de escolher a fatura mais antiga) para que um cliente que também tem
-- venda Claro continue sendo cobrado normalmente pela Claro depois da mensagem única da Desktop.
-- "uncertain" conta como enviada: a mensagem pode ter chegado. "failed"/"cancelled" não contam.
-- Claro: mesma regra de antes (faturas 1 a 4, repete após o intervalo configurado).
do $mig$
declare
  v_def text := pg_get_functiondef('contact_billing.candidates(integer,uuid)'::regprocedure);
  v_old text := $o$and s.installation_date is not null and s.status::text not in ('cancelada','reprovada')$o$;
  v_new text := $n$and s.installation_date is not null and s.status::text not in ('cancelada','reprovada')
 -- Desktop: somente a 1a fatura e uma unica mensagem por cliente.
 and (lower(o.name)<>'desktop' or (fi.installment_no=1 and not exists(
   select 1 from contact_billing.jobs dj join public.sales ds on ds.id=dj.sale_id
   join public.operators dop on dop.id=ds.operator_id and lower(dop.name)='desktop'
   where dj.id is distinct from p_ignore_job and dj.state in ('sent','uncertain')
   and (dj.sale_id=s.id
     or dj.phone=coalesce(contact_billing.phone(s.phone_1),contact_billing.phone(s.phone_2))
     or dj.client_key='cpf:'||regexp_replace(coalesce(s.cpf,''),'[^0-9]','','g')))))$n$;
begin
  if (length(v_def)-length(replace(v_def,v_old,'')))<>length(v_old) then
    raise exception 'contact_billing.candidates mudou; revisar esta migração';
  end if;
  execute replace(v_def, v_old, v_new);
end
$mig$;
notify pgrst,'reload schema';
