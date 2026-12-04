-- Run in a single transaction and always ROLLBACK. pg_net sends only after commit.
-- Uses existing eligible records, never stores fixture IDs or sends messages.
begin;
set local statement_timeout='60s';
do $test$
declare agent uuid; ids text[]; expected text; token text; j contact_billing.jobs; r jsonb; n integer; idx integer;
begin
 select id into strict agent from public.contact_ai_agents where config->>'category'='Cobrança' order by id limit 1;
 update public.contact_ai_agents set config=config||jsonb_build_object('billingEnabled',true,'enabled',true,'start','00:00','end','00:00',
   'billingDays',jsonb_build_array('Dom','Seg','Ter','Qua','Qui','Sex','Sáb'),'billingInterval','20','billingCooldown','3') where id=agent;
 select array_agg(id order by id) into ids from (select id from evolution."Instance" where "connectionStatus"='open' order by id limit 3) i;
 if cardinality(ids)<2 then raise exception 'At least two connected test channels are needed'; end if;
 insert into contact_attendance.agent_bindings(instance_id,agent_id,enabled,activated_at)
 select unnest(ids),agent,true,now() on conflict(instance_id) do update set agent_id=excluded.agent_id,enabled=true;
 insert into contact_billing.numbers(instance_id,enabled) select unnest(ids),true on conflict(instance_id) do update set enabled=true;
 update contact_billing.control set running=true,next_at=now(),last_instance=null,batch_count=0 where id;
 if (select count(*) from contact_billing.candidates(3))<cardinality(ids)*3+3 then raise exception 'Not enough eligible test records'; end if;
 for n in 1..cardinality(ids)*3 loop
   update contact_billing.control set next_at=now() where id;
   if contact_billing.dispatch()<>1 then raise exception 'Queue did not reserve job %',n; end if;
   if contact_billing.dispatch()<>0 then raise exception 'Global interval did not prevent simultaneous send'; end if;
   select * into strict j from contact_billing.jobs where state='queued';
   idx:=((n-1)/3)+1;expected:=ids[idx];
   if j.instance_id<>expected then raise exception 'Rotation failed at job %: expected batch channel %',n,idx; end if;
   select convert_from(body,'UTF8')::jsonb->>'token' into strict token from net.http_request_queue
     where url='https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/agents/billing/dispatch' order by id desc limit 1;
   r:=contact_billing.job(token,'start');if r->>'ok'<>'true' then raise exception 'Claim failed'; end if;
   r:=contact_billing.job(token,'start');if r->>'ok'<>'false' then raise exception 'Duplicate claim was accepted'; end if;
   r:=contact_billing.job(token,'prepare','{"message":"Isolated rollback test; never sent"}'::jsonb);
   if r->>'ok'<>'true' then raise exception 'Prepare failed'; end if;
   if exists(select 1 from contact_billing.jobs where id=j.id and cycle_id is not null) then raise exception 'Outbound created chat before reply';end if;
   r:=contact_billing.job(token,'sent',jsonb_build_object('messageId','ROLLBACK_TEST_'||n));
   if r->>'ok'<>'true' then raise exception 'Receipt failed'; end if;
   if exists(select 1 from contact_billing.candidates(3) where client_key=j.client_key or phone=j.phone) then raise exception 'Global customer cooldown failed'; end if;
 end loop;
 -- Payment arriving after claim cancels before sending.
 update contact_billing.control set next_at=now() where id;perform contact_billing.dispatch();
 select * into strict j from contact_billing.jobs where state='queued';
 select convert_from(body,'UTF8')::jsonb->>'token' into strict token from net.http_request_queue where url like '%/api/agents/billing/dispatch' order by id desc limit 1;
 perform contact_billing.job(token,'start');
 update public.finance_installments set status='pago' where id=j.installment_id;
 r:=contact_billing.job(token,'prepare','{"message":"Must not send"}'::jsonb);
 if r->>'ok'<>'false' or not exists(select 1 from contact_billing.jobs where id=j.id and state='cancelled') then raise exception 'Payment recheck failed'; end if;
 -- A lost send confirmation is never automatically repeated.
 update contact_billing.control set next_at=now() where id;perform contact_billing.dispatch();
 select * into strict j from contact_billing.jobs where state='queued';
 select convert_from(body,'UTF8')::jsonb->>'token' into strict token from net.http_request_queue where url like '%/api/agents/billing/dispatch' order by id desc limit 1;
 perform contact_billing.job(token,'start');perform contact_billing.job(token,'prepare','{"message":"Must remain uncertain"}'::jsonb);perform contact_billing.job(token,'fail');
 if not exists(select 1 from contact_billing.jobs where id=j.id and state='uncertain') then raise exception 'Ambiguous send was not held'; end if;
 if exists(select 1 from contact_billing.candidates(3) where phone=j.phone) then raise exception 'Uncertain send became eligible'; end if;
 -- Pausing is an immediate gate even for a previously reserved job.
 update contact_billing.control set next_at=now() where id;perform contact_billing.dispatch();
 select convert_from(body,'UTF8')::jsonb->>'token' into strict token from net.http_request_queue where url like '%/api/agents/billing/dispatch' order by id desc limit 1;
 update contact_billing.control set running=false where id;
 r:=contact_billing.job(token,'start');if r->>'ok'<>'false' then raise exception 'Pause failed'; end if;
end;
$test$;
rollback;
select (select count(*) from contact_billing.jobs) as committed_jobs,
 (select running from contact_billing.control where id) as running;
