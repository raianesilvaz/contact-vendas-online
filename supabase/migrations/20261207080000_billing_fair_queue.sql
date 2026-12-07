-- Cobrança automática: fila mais justa e com mais vazão.
-- 1) O intervalo (billingInterval) passa a valer POR NÚMERO, e não para a fila inteira:
--    com 3 números conectados saem ~3x mais cobranças, e cada número continua respeitando o seu intervalo.
--    Continua só 1 envio em andamento por vez (o cron roda a cada minuto).
-- 2) A fila alterna: 1 cobrança urgente (vencida há mais de 5 dias), depois 1 lembrete/atraso recente,
--    e assim por diante. Antes a ordem era só pelo vencimento mais antigo e os lembretes nunca saíam.
--    Entre os não urgentes, primeiro os lembretes (vencem hoje, em 2 ou 3 dias), depois os vencidos há até 5 dias.

create function contact_billing.queue(p_cooldown integer default 3)
returns table(sale_id uuid, installment_id uuid, client_key text, phone text, customer_name text, contract_number text,
              invoice_no smallint, due_date date, amount numeric, kind text)
language sql stable set search_path = '' as $$
  with last_job as (select j.kind from contact_billing.jobs j order by j.created_at desc limit 1),
  c as (select c.*, row_number() over (partition by c.kind = 'urgent' order by c.kind = 'overdue', c.due_date, c.client_key) rn
          from contact_billing.candidates(p_cooldown) c)
  select c.sale_id, c.installment_id, c.client_key, c.phone, c.customer_name, c.contract_number,
         c.invoice_no, c.due_date, c.amount, c.kind
    from c
   order by c.rn * 2 + case when (c.kind = 'urgent') = coalesce((select kind from last_job) <> 'urgent', true) then 0 else 1 end
$$;
revoke all on function contact_billing.queue(integer) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION contact_billing.dispatch()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ctl contact_billing.control; n record; c record; next_n text; token text; gap integer; cooldown integer;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('contact-billing-dispatch',0)) then return 0; end if;
 update contact_billing.jobs set state=case when state='sending' then 'uncertain' else 'failed' end,
   error_code='worker_timeout',updated_at=now() where state in ('queued','processing','sending') and expires_at<now();
 select * into ctl from contact_billing.control where id for update;
 if not ctl.running or exists(select 1 from contact_billing.jobs where state in ('queued','processing','sending')) then return 0; end if;
 select coalesce(max(contact_attendance.ai_number(config->>'billingInterval',20,1,1440)),20),
 coalesce(max(contact_attendance.ai_number(config->>'billingCooldown',3,1,365)),3) into gap,cooldown from contact_billing.pool(false);
 -- Número conectado e no horário que está há mais tempo sem disparar (e já cumpriu o próprio intervalo).
 select p.instance_id into next_n from contact_billing.pool() p
   left join lateral (select max(j.created_at) at from contact_billing.jobs j where j.instance_id=p.instance_id) l on true
  where l.at is null or l.at <= now()-make_interval(mins=>gap)+interval '30 seconds'
  order by l.at nulls first, p.instance_id limit 1;
 if next_n is null then return 0; end if;
 select * into n from contact_billing.pool() where instance_id=next_n;
 select * into c from contact_billing.queue(cooldown) limit 1;
 if not found then return 0; end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into contact_billing.jobs(instance_id,agent_id,sale_id,installment_id,client_key,phone,kind,due_date,amount,token_hash)
 values(n.instance_id,n.agent_id,c.sale_id,c.installment_id,c.client_key,c.phone,c.kind,c.due_date,c.amount,extensions.digest(token,'sha256'));
 -- next_at agora é só informativo: quando o próximo número fica livre.
 update contact_billing.control set next_at=greatest(now()+interval '1 minute',coalesce((select min(coalesce(l.at,'-infinity'::timestamptz))+make_interval(mins=>gap)
   from contact_billing.pool() p left join lateral (select max(j.created_at) at from contact_billing.jobs j where j.instance_id=p.instance_id) l on true),now())),
   updated_at=now() where id;
 perform net.http_post(url:='https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/agents/billing/dispatch',body:=jsonb_build_object('token',token),timeout_milliseconds:=120000);
 return 1;
end$function$;

-- Painel: prévia na mesma ordem da fila e último disparo de cada número (para estimar os horários).
do $mig$
declare
  v_def text := pg_get_functiondef('contact_billing.admin'::regproc);
  v_old1 text := $o$'agent_id',a.id,'enabled',coalesce(n.enabled,false),$o$;
  v_new1 text := $n$'agent_id',a.id,'last_job_at',(select max(j.created_at) from contact_billing.jobs j where j.instance_id=i.id),'enabled',coalesce(n.enabled,false),$n$;
  v_old2 text := $o$(select * from contact_billing.candidates(cooldown) limit 100) c$o$;
  v_new2 text := $n$(select * from contact_billing.queue(cooldown) limit 100) c$n$;
begin
  if position(v_old1 in v_def) = 0 or position(v_old2 in v_def) = 0 then raise exception 'contact_billing.admin mudou; revisar esta migração'; end if;
  execute replace(replace(v_def, v_old1, v_new1), v_old2, v_new2);
end
$mig$;
notify pgrst,'reload schema';
