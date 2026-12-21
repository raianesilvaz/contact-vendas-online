-- Cobrança automática Desktop pausada (pedido de 21/12/2026). Claro sem mudança.
-- As demais regras da Desktop continuam na função (1ª fatura, mês anterior, mensagem única) e voltam a valer ao retomar.
-- Para retomar: trocar in ('claro') por in ('claro','desktop') numa nova migração.
-- Jobs Desktop ainda na fila são cancelados sozinhos: o job confere de novo a fila antes de enviar.
do $mig$
declare
  v_def text := pg_get_functiondef('contact_billing.candidates(integer,uuid)'::regprocedure);
  v_old text := $o$and lower(o.name) in ('claro','desktop')$o$;
  v_new text := $n$and lower(o.name) in ('claro') -- Desktop pausada; para retomar: in ('claro','desktop')$n$;
begin
  if (length(v_def)-length(replace(v_def,v_old,'')))<>length(v_old) then
    raise exception 'contact_billing.candidates mudou; revisar esta migração';
  end if;
  execute replace(v_def, v_old, v_new);
end
$mig$;
notify pgrst,'reload schema';
