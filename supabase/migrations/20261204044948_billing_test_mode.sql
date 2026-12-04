create table contact_billing.tests (
 id uuid primary key, created_by uuid not null references public.profiles(id),agent_id uuid not null references public.contact_ai_agents(id),
 instance_id text not null,phone text not null,kind text not null check(kind in ('reminder','overdue','urgent')),
 cycle_id uuid references contact_attendance.cycles(id),created_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '1 hour',
 state text not null default 'reserved' check(state in ('reserved','sending','sent','failed','uncertain','closed')),
 message text,receipt text
);
alter table contact_billing.tests enable row level security;
revoke all on contact_billing.tests from public,anon,authenticated;
create index billing_test_target on contact_billing.tests(instance_id,phone,created_at desc);
-- Resolve phone aliases so a reply using WhatsApp LID keeps the test isolated.
create function contact_billing.test_for(p_instance text,p_jid text) returns setof contact_billing.tests
language sql stable set search_path='' as $$
 select t.* from contact_billing.tests t where t.instance_id=p_instance and t.state<>'closed'
 and (t.phone=contact_billing.phone(split_part(p_jid,'@',1)) or t.phone=(
  select contact_billing.phone(split_part(m.key->>'remoteJidAlt','@',1)) from evolution."Message" m
  where m."instanceId"=p_instance and m.key->>'remoteJid'=p_jid and m.key->>'remoteJidAlt' like '%@s.whatsapp.net'
  order by m."messageTimestamp" desc limit 1)) order by t.created_at desc limit 1
$$;
revoke all on function contact_billing.test_for(text,text) from public,anon,authenticated;

create function contact_billing.test_admin(p_operation text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare uid uuid:=auth.uid(); agent uuid; iid text; phone text; j contact_billing.tests; cfg jsonb; cid uuid; request_id uuid; due date; n jsonb;
begin
 if not exists(select 1 from public.profiles where id=uid and active and role='admin') then raise exception 'Acesso exclusivo do administrador.' using errcode='42501'; end if;
 if p_operation='config' then
  agent:=(p_data->>'agent')::uuid;
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'display_name',coalesce(d.display_name,i.name),'state',i."connectionStatus")),'[]'::jsonb) into n
  from evolution."Instance" i join contact_attendance.agent_bindings b on b.instance_id=i.id and b.agent_id=agent and b.enabled
  join public.contact_ai_agents a on a.id=b.agent_id and a.deleted_at is null and a.config->>'category'='Cobrança' and coalesce(a.config->>'enabled','true')='true'
  left join contact_attendance.number_display_names d on d.instance_id=i.id;
  return jsonb_build_object('ok',true,'numbers',n,'sessions',coalesce((select jsonb_agg(to_jsonb(t)) from
   (select id,phone,state,expires_at from contact_billing.tests where agent_id=agent and state<>'closed' order by created_at desc limit 10) t),'[]'::jsonb));
 end if;
 request_id:=(p_data->>'request')::uuid;
 if p_operation='reserve' then
  agent:=(p_data->>'agent')::uuid;phone:=contact_billing.phone(p_data->>'phone');iid:=p_data->>'instance';
  if phone is null or p_data->>'kind' not in ('reminder','overdue','urgent') then raise exception 'Informe um WhatsApp brasileiro válido e o cenário.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('billing-test:'||phone,0));
  select * into j from contact_billing.tests where id=request_id;
  if found then return jsonb_build_object('ok',false,'error','Este teste já foi solicitado. Confira o histórico antes de tentar novamente.');end if;
  select a.config into cfg from public.contact_ai_agents a join contact_attendance.agent_bindings b on b.agent_id=a.id and b.enabled
   join evolution."Instance" i on i.id=b.instance_id and i."connectionStatus"='open'
   where a.id=agent and b.instance_id=iid and a.deleted_at is null and a.config->>'category'='Cobrança' and coalesce(a.config->>'enabled','true')='true';
  if not found then raise exception 'Salve e habilite um agente de Cobrança vinculado a um número conectado.';end if;
  if not (cfg->'tools' ? 'Consultar faturas') then raise exception 'Ative Consultar faturas nas Ferramentas do agente e salve antes de testar.';end if;
  if exists(select 1 from evolution."Instance" where contact_billing.phone(split_part("ownerJid",'@',1))=phone) then raise exception 'Use seu WhatsApp pessoal, diferente dos números conectados ao sistema.';end if;
  if exists(select 1 from public.sales where contact_billing.phone(phone_1)=phone or contact_billing.phone(phone_2)=phone)
   then raise exception 'Esse telefone está cadastrado em uma venda. Use um número exclusivo de teste.';end if;
  if exists(select 1 from contact_billing.tests t where t.phone=phone and t.state<>'closed') then raise exception 'Encerre o teste anterior deste telefone antes de iniciar outro.';end if;
  if exists(select 1 from contact_attendance.cycles c where c.closed_at is null and (
    contact_billing.phone(split_part(c.remote_jid,'@',1))=phone or exists(select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id
     where l.cycle_id=c.id and contact_billing.phone(split_part(m.key->>'remoteJidAlt','@',1))=phone))) then
    raise exception 'Este telefone tem atendimento aberto. Finalize-o antes de iniciar o teste.';end if;
  insert into contact_attendance.cycles(instance_id,remote_jid,status) values(iid,phone||'@s.whatsapp.net','ai') returning id into cid;
  insert into contact_billing.tests(id,created_by,agent_id,instance_id,phone,kind,cycle_id) values(request_id,uid,agent,iid,phone,p_data->>'kind',cid);
  insert into contact_attendance.internal_notes(cycle_id,body) values(cid,'TESTE DE COBRANÇA: fatura fictícia de R$ 99,90, contrato TESTE-0001. CPF de teste: 00000000000. Nascimento: 01/01/1990. Nenhum dado do Financeiro será alterado.');
  due:=(now() at time zone 'America/Sao_Paulo')::date+case p_data->>'kind' when 'reminder' then 3 when 'overdue' then -2 else -7 end;
  return jsonb_build_object('ok',true,'instance',(select name from evolution."Instance" where id=iid),'jid',phone||'@s.whatsapp.net','kind',p_data->>'kind','customer_name','Cliente de teste','contract','TESTE-0001','invoice',1,'due_date',due,'amount',99.90,'agent',cfg);
 end if;
 select * into j from contact_billing.tests where id=request_id for update;
 if not found then raise exception 'Teste não encontrado.';end if;
 if p_operation='prepare' and j.state='reserved' and j.expires_at>now() then
  if length(coalesce(p_data->>'message','')) not between 1 and 4000 then raise exception 'Mensagem inválida.';end if;
  if not exists(select 1 from contact_attendance.agent_bindings b join public.contact_ai_agents a on a.id=b.agent_id
    where b.instance_id=j.instance_id and b.agent_id=j.agent_id and b.enabled and a.deleted_at is null and coalesce(a.config->>'enabled','true')='true' and a.config->>'category'='Cobrança') then raise exception 'O vínculo do agente mudou. Encerre este teste.';end if;
  if not exists(select 1 from contact_attendance.cycles where id=j.cycle_id and status='ai' and closed_at is null and assigned_to is null) then raise exception 'Atendimento de teste indisponível.';end if;
  update contact_billing.tests set state='sending',message=p_data->>'message' where id=j.id;
 elsif p_operation='sent' and j.state in ('sending','uncertain') and length(coalesce(p_data->>'receipt','')) between 1 and 200 then
  update contact_billing.tests set state='sent',receipt=p_data->>'receipt' where id=j.id;
 elsif p_operation='fail' and j.state in ('reserved','sending') then
  update contact_billing.tests set state=case when j.state='sending' then 'uncertain' else 'failed' end where id=j.id;
  update contact_attendance.cycles set status='waiting',ai_finished_at=now() where id=j.cycle_id and closed_at is null;
 elsif p_operation='finish' then
  update contact_billing.tests set state='closed' where id=j.id;
  update contact_attendance.cycles c set status='closed',closed_at=now(),ai_finished_at=now() where c.closed_at is null and c.instance_id=j.instance_id and c.opened_at>=j.created_at-interval '1 second'
   and (c.id=j.cycle_id or c.remote_jid=j.phone||'@s.whatsapp.net' or exists(select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id where l.cycle_id=c.id and contact_billing.phone(split_part(m.key->>'remoteJidAlt','@',1))=j.phone));
 else return jsonb_build_object('ok',false,'error','Teste já processado ou expirado. Confira o histórico.');
 end if;
 return jsonb_build_object('ok',true,'request',j.id);
end$$;
revoke all on function contact_billing.test_admin(text,jsonb) from public,anon;
grant execute on function contact_billing.test_admin(text,jsonb) to authenticated;
create function public.contact_billing_test(p_operation text,p_data jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$select contact_billing.test_admin(p_operation,p_data)$$;
revoke all on function public.contact_billing_test(text,jsonb) from public,anon;
grant execute on function public.contact_billing_test(text,jsonb) to authenticated;

-- Existing live lookup is unchanged, but cannot be called for an active test target.
alter function contact_attendance.billing_lookup(text,text,jsonb) rename to billing_lookup_live;
create function contact_attendance.billing_lookup(p_instance text,p_jid text,p_messages jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare t contact_billing.tests; cpf text; birth text; due date;
begin
 select * into t from contact_billing.test_for(p_instance,p_jid);
 if not found then return contact_attendance.billing_lookup_live(p_instance,p_jid,p_messages);end if;
 if t.expires_at<now() or t.state not in ('sending','sent') then return '{"state":"test_expired","test_mode":true}'::jsonb;end if;
 select trim(m->>'body') into cpf from jsonb_array_elements(p_messages) with ordinality e(m,n) where m->>'direction'='in' and trim(m->>'body')~'^([0-9]{11}|[0-9]{3}[.][0-9]{3}[.][0-9]{3}-[0-9]{2})$' order by n desc limit 1;
 if cpf is null then return '{"state":"cpf_required","test_mode":true}'::jsonb;end if;
 if regexp_replace(cpf,'[^0-9]','','g')<>'00000000000' then return '{"state":"not_verified","test_mode":true}'::jsonb;end if;
 select trim(m->>'body') into birth from jsonb_array_elements(p_messages) with ordinality e(m,n) where m->>'direction'='in' and trim(m->>'body')~'^[0-9]{2}/[0-9]{2}/[0-9]{4}$' order by n desc limit 1;
 if birth is null then return '{"state":"birth_required","test_mode":true}'::jsonb;end if;
 if birth<>'01/01/1990' then return '{"state":"not_verified","test_mode":true}'::jsonb;end if;
 due:=(t.created_at at time zone 'America/Sao_Paulo')::date+case t.kind when 'reminder' then 3 when 'overdue' then -2 else -7 end;
 return jsonb_build_object('state','verified','test_mode',true,'pending',jsonb_build_array(jsonb_build_object('contract','TESTE-0001','due_date',due,'amount',99.90,'status','pendente','installment',1)));
end$$;
revoke all on function contact_attendance.billing_lookup(text,text,jsonb),contact_attendance.billing_lookup_live(text,text,jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION contact_attendance.dispatch_ai()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item record; v_job uuid; v_token text; v_count integer:=0;
begin
 if not pg_catalog.pg_try_advisory_xact_lock(7120261203::bigint) then return 0; end if;
 -- A generation can be retried safely. A send that lost its receipt requires human review.
 update contact_attendance.ai_jobs set state=case when state='sending' then 'uncertain' else 'failed' end,
 error_code=case when state='sending' then 'send_uncertain' else 'worker_timeout' end,updated_at=now()
 where state in ('queued','generating','sending') and expires_at<now();
 insert into contact_attendance.internal_notes(cycle_id,job_id,body)
 select cycle_id,id,'Envio da IA sem confirmação. Confira a conversa antes de devolver à IA.'
 from contact_attendance.ai_jobs where state='uncertain' on conflict(job_id) do nothing;
 update contact_attendance.cycles c set ai_finished_at=now(),status='waiting'
 where c.status='ai' and c.closed_at is null and exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state='uncertain');
 insert into contact_attendance.internal_notes(cycle_id,job_id,body)
 select cycle_id,id,'Não foi possível gerar a resposta da IA após três tentativas. Atendimento aguardando a equipe.'
 from contact_attendance.ai_jobs where state='failed' and attempts>=3 on conflict(job_id) do nothing;
 update contact_attendance.cycles c set ai_finished_at=now(),status='waiting'
 where c.status='ai' and c.closed_at is null and exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state='failed' and not j.followup and j.attempts>=3);
 -- Category Vendas is the agent for the sales attendance queue. Other categories keep their own scope.
 for item in
 select c.id,c.instance_id,a.id agent_id,a.config,pending.ids,pending.latest_at,
        (select count(*) from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state='sent') reply_count
 from contact_attendance.cycles c
 join contact_attendance.agent_bindings b on b.instance_id=c.instance_id and b.enabled
 join public.contact_ai_agents a on a.id=b.agent_id and a.config->>'category' in ('Vendas','Cobrança')
 join evolution."Instance" i on i.id=c.instance_id and i."connectionStatus"='open'
 cross join lateral (
   select array_agg(m.id order by m."messageTimestamp",m.id) ids,max(m."messageTimestamp") latest_at
   from evolution."Message" m
   where m."instanceId"=c.instance_id and m.key->>'remoteJid'=c.remote_jid and m.key->>'fromMe'='false'
   and to_timestamp(m."messageTimestamp")>=greatest(c.opened_at,b.activated_at)
   -- Replayed history before a later outbound response is context, not new input.
   and not exists(select 1 from evolution."Message" answered where answered."instanceId"=c.instance_id
     and answered.key->>'remoteJid'=c.remote_jid and answered.key->>'fromMe'='true'
     and answered."messageTimestamp">m."messageTimestamp"
     and to_timestamp(answered."messageTimestamp")>=c.opened_at)
   and length(coalesce(m.message->>'conversation',m.message->'extendedTextMessage'->>'text',''))>0
   and not exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and m.id=any(j.message_ids)
     and j.state in ('sent','cancelled','uncertain'))
 ) pending
 where c.closed_at is null and c.assigned_to is null and c.status in ('waiting','ai') and c.ai_finished_at is null
 and coalesce(a.config->>'enabled','true')='true' and pending.ids is not null
 and now()>=to_timestamp(pending.latest_at)+make_interval(secs=>contact_attendance.ai_number(a.config->>'group',10,0,60))
 and not exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state in ('queued','generating','sending'))
 and not exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state='failed' and not j.followup
   and (j.attempts>=3 or j.updated_at>now()-interval '30 seconds'))
 order by pending.latest_at limit 5
 loop
   if item.reply_count>=contact_attendance.ai_number(item.config->>'maxReplies',50,1,200) then
     update contact_attendance.cycles set ai_finished_at=now(),status='waiting' where id=item.id;
     insert into contact_attendance.internal_notes(cycle_id,body) values(item.id,'A IA atingiu o limite de respostas configurado. Atendimento aguardando a equipe.');
     continue;
   end if;
   -- Respect the configured daily window, including windows that cross midnight.
   if not exists(select 1 from contact_billing.test_for((select instance_id from contact_attendance.cycles where id=item.id),(select remote_jid from contact_attendance.cycles where id=item.id)) t where t.state in ('sending','sent') and t.expires_at>now()) and item.config->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and item.config->>'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      and item.config->>'start'<>item.config->>'end' then
     if (item.config->>'start')::time < (item.config->>'end')::time then
       if (now() at time zone 'America/Sao_Paulo')::time not between (item.config->>'start')::time and (item.config->>'end')::time then continue; end if;
     elsif (now() at time zone 'America/Sao_Paulo')::time > (item.config->>'end')::time and
           (now() at time zone 'America/Sao_Paulo')::time < (item.config->>'start')::time then continue;
     end if;
   end if;
   v_token:=encode(extensions.gen_random_bytes(32),'hex');
   select id into v_job from contact_attendance.ai_jobs where cycle_id=item.id and state='failed' and not followup order by created_at desc limit 1;
   if v_job is null then
     insert into contact_attendance.ai_jobs(cycle_id,agent_id,message_ids,token_hash)
       values(item.id,item.agent_id,item.ids,extensions.digest(v_token,'sha256')) returning id into v_job;
   else
     update contact_attendance.ai_jobs set state='queued',attempts=attempts+1,message_ids=item.ids,
       token_hash=extensions.digest(v_token,'sha256'),expires_at=now()+interval '5 minutes',updated_at=now()
       where id=v_job;
   end if;
   update contact_attendance.cycles set status='ai' where id=item.id and status='waiting';
   perform net.http_post(url:='https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/agents/attendance/reply',
     body:=jsonb_build_object('token',v_token),timeout_milliseconds:=180000);
   v_count:=v_count+1;
 end loop;
 return v_count;
end $function$;

notify pgrst,'reload schema';
