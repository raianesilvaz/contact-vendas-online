-- Cobrança automática Desktop: só clientes instalados no mês anterior (em dezembro, os de novembro;
-- em janeiro, os de dezembro). Continua só a 1ª fatura e uma única mensagem por cliente.
-- Claro: sem mudança.
do $mig$
declare
  v_def text := pg_get_functiondef('contact_billing.candidates(integer,uuid)'::regprocedure);
  v_old text := $o$(lower(o.name)<>'desktop' or (fi.installment_no=1 and not exists($o$;
  v_new text := $n$(lower(o.name)<>'desktop' or (fi.installment_no=1
   and s.installation_date>=(date_trunc('month',now() at time zone 'America/Sao_Paulo')-interval '1 month')::date
   and s.installation_date<date_trunc('month',now() at time zone 'America/Sao_Paulo')::date
   and not exists($n$;
begin
  if (length(v_def)-length(replace(v_def,v_old,'')))<>length(v_old) then
    raise exception 'contact_billing.candidates mudou; revisar esta migração';
  end if;
  execute replace(v_def, v_old, v_new);
end
$mig$;
notify pgrst,'reload schema';
