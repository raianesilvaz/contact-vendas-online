-- Keep outreach in billing history. Attendance starts only on inbound replies.
create function contact_billing.with_opening(p_cycle uuid,p_messages jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare opening record; jid text;
begin
 select c.remote_jid into jid from contact_attendance.cycles c where c.id=p_cycle;
 select * into opening from (
  select 'billing:'||j.id::text id,j.message body,j.created_at at from contact_billing.jobs j where j.cycle_id=p_cycle and j.message is not null
  union all
  select 'billing-test:'||t.id::text,t.message,t.created_at from contact_billing.tests t where t.cycle_id=p_cycle and t.message is not null
 ) o order by o.at desc limit 1;
 if not found or exists(select 1 from jsonb_array_elements(coalesce(p_messages,'[]'::jsonb)) m where m->>'direction'='out' and m->>'body'=opening.body) then return coalesce(p_messages,'[]'::jsonb);end if;
 return jsonb_build_array(jsonb_build_object('id',opening.id,'jid',jid,'direction','out','at',extract(epoch from opening.at)*1000,'mediaType',null,'body',opening.body))||coalesce(p_messages,'[]'::jsonb);
end$$;
revoke all on function contact_billing.with_opening(uuid,jsonb) from public,anon,authenticated;

create function contact_billing.link_reply() returns trigger language plpgsql security definer set search_path='' as $$
declare m record; phone text; linked uuid; kind text; cycle_status text;
begin
 select key into m from evolution."Message" where id=new.message_id and "instanceId"=new.instance_id;
 if m.key->>'fromMe' is distinct from 'false' then return new;end if;
 phone:=contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1));
 if phone is null then return new;end if;
 select status into cycle_status from contact_attendance.cycles where id=new.cycle_id;
 -- Recovered closed history must not claim a new outreach.
 if cycle_status='closed' then return new;end if;
 select id into linked from contact_billing.jobs j where j.instance_id=new.instance_id and j.phone=phone and j.cycle_id is null and j.state in ('sending','sent','uncertain') and j.created_at<=new.message_at+interval '1 second' order by j.created_at desc limit 1 for update;
 if linked is not null then
  update contact_billing.jobs set cycle_id=new.cycle_id where id=linked;
  insert into contact_attendance.internal_notes(cycle_id,body) values(new.cycle_id,'Cliente respondeu à cobrança automática. Mensagem inicial preservada no histórico; atendimento iniciado na resposta.');
 end if;
 linked:=null;
 select id into linked from contact_billing.tests t where t.instance_id=new.instance_id and t.phone=phone and t.cycle_id is null and t.state in ('sending','sent','uncertain') and t.created_at<=new.message_at+interval '1 second' order by t.created_at desc limit 1 for update;
 if linked is not null then
  update contact_billing.tests set cycle_id=new.cycle_id where id=linked;
  insert into contact_attendance.internal_notes(cycle_id,body) values(new.cycle_id,'TESTE DE COBRANÇA: fatura fictícia de R$ 99,90, contrato TESTE-0001. CPF: 00000000000. Nascimento: 01/01/1990. Atendimento iniciado na resposta.');
 end if;
 return new;
end$$;
revoke all on function contact_billing.link_reply() from public,anon,authenticated;
create trigger billing_link_reply after insert on contact_attendance.message_links for each row execute function contact_billing.link_reply();

-- Retire only legacy outbound-only AI cycles. Inbound/human conversations stay intact.

CREATE OR REPLACE FUNCTION public.contact_ai_job(p_token text, p_operation text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j contact_attendance.ai_jobs; c contact_attendance.cycles; v_agent jsonb; v_instance text; v_messages jsonb;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
 select * into j from contact_attendance.ai_jobs where token_hash=extensions.digest(p_token,'sha256') for update;
 if not found or j.expires_at<now() then return jsonb_build_object('ok',false); end if;
 select * into c from contact_attendance.cycles where id=j.cycle_id for update;
 if p_operation in ('start','prepare') then
   if c.status<>'ai' or c.closed_at is not null or c.assigned_to is not null or c.ai_finished_at is not null or
      not exists(select 1 from contact_attendance.agent_bindings b join public.contact_ai_agents a on a.id=b.agent_id
        where b.instance_id=c.instance_id and b.agent_id=j.agent_id and b.enabled and (a.config->>'category'='Vendas' or (a.config->>'category'='Cobrança' and not j.followup))
          and coalesce(a.config->>'enabled','true')='true') then
     update contact_attendance.ai_jobs set state='cancelled',updated_at=now() where id=j.id and state in ('queued','generating');
     return jsonb_build_object('ok',false);
   end if;
 end if;
 if j.followup and p_operation in ('start','prepare') and (
   not exists(select 1 from public.contact_ai_agents a where a.id=j.agent_id and a.config->>'follow'='true') or
   exists(select 1 from evolution."Message" e where e."instanceId"=c.instance_id and e.key->>'remoteJid'=c.remote_jid
     and e.key->>'fromMe'='false' and to_timestamp(e."messageTimestamp")>j.anchor_at)
 ) then
   update contact_attendance.ai_jobs set state='cancelled',updated_at=now() where id=j.id and state in ('queued','generating');
   return jsonb_build_object('ok',false);
 end if;
 if p_operation='suppress' and j.followup and j.state='generating' then
   update contact_attendance.ai_jobs set state='cancelled',error_code='followup_suppressed',updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
 end if;
 if p_operation='start' then
   if j.state<>'queued' then return jsonb_build_object('ok',false); end if;
   update contact_attendance.ai_jobs set state='generating',updated_at=now() where id=j.id;
   select config into v_agent from public.contact_ai_agents where id=j.agent_id;
   select name into v_instance from evolution."Instance" where id=c.instance_id;
   select jsonb_agg(jsonb_build_object('direction',m.direction,'body',m.body) order by m.ts,m.id) into v_messages from (
     select e.id,e."messageTimestamp" ts,case when e.key->>'fromMe'='true' then 'out' else 'in' end direction,
       left(coalesce(e.message->>'conversation',e.message->'extendedTextMessage'->>'text',''),8000) body
     from evolution."Message" e where e."instanceId"=c.instance_id and e.key->>'remoteJid'=c.remote_jid
       and to_timestamp(e."messageTimestamp")>=c.opened_at
       and length(coalesce(e.message->>'conversation',e.message->'extendedTextMessage'->>'text',''))>0
     order by e."messageTimestamp" desc,e.id desc limit 60
   ) m;
   v_messages:=contact_billing.with_opening(c.id,coalesce(v_messages,'[]'::jsonb));
   if v_agent->>'category'='Cobrança' and not j.followup and v_agent->'tools' ? 'Consultar faturas' then
     v_agent := v_agent || jsonb_build_object('billingLookup',contact_attendance.billing_lookup(c.instance_id,c.remote_jid,v_messages));
   end if;
   return jsonb_build_object('ok',true,'agent',v_agent,'instance',v_instance,'jid',c.remote_jid,'messages',coalesce(v_messages,'[]'::jsonb),'followup',j.followup,'followupAttempt',j.followup_attempt);
 elsif p_operation='prepare' then
   if j.state<>'generating' or coalesce(p_data->>'action','') not in ('reply','transfer','complete')
     or length(coalesce(p_data->>'message','')) not between 1 and 8000
     or length(coalesce(p_data->>'summary',''))>10000
     or (p_data->>'action'<>'reply' and length(coalesce(p_data->>'summary',''))=0) then return jsonb_build_object('ok',false); end if;
   -- If the customer added another message during generation, regenerate with all current input.
   if exists(select 1 from evolution."Message" e where e."instanceId"=c.instance_id and e.key->>'remoteJid'=c.remote_jid
     and e.key->>'fromMe'='false' and to_timestamp(e."messageTimestamp")>=c.opened_at
     and to_timestamp(e."messageTimestamp")>=greatest(c.opened_at,(select activated_at from contact_attendance.agent_bindings where instance_id=c.instance_id))
     and not(e.id=any(j.message_ids))
     and not exists(select 1 from evolution."Message" answered where answered."instanceId"=c.instance_id
       and answered.key->>'remoteJid'=c.remote_jid and answered.key->>'fromMe'='true'
       and answered."messageTimestamp">e."messageTimestamp"
       and to_timestamp(answered."messageTimestamp")>=c.opened_at)
     and not exists(select 1 from contact_attendance.ai_jobs old where old.cycle_id=c.id and old.state in ('sent','cancelled','uncertain') and e.id=any(old.message_ids))
     and length(coalesce(e.message->>'conversation',e.message->'extendedTextMessage'->>'text',''))>0) then
     update contact_attendance.ai_jobs set state='failed',error_code='new_input',attempts=greatest(0,attempts-1),updated_at=now()-interval '25 seconds' where id=j.id;
     return jsonb_build_object('ok',false);
   end if;
   if not j.followup and exists(select 1 from public.contact_ai_agents a where a.id=j.agent_id and a.config->>'category'='Vendas') and p_data->>'action' in ('transfer','complete') and p_data->>'reason'='pedido_para_analise_de_credito' and jsonb_typeof(p_data->'details')='object' and octet_length((p_data->'details')::text)<12000 then
     insert into contact_attendance.contact_details(instance_id,remote_jid,data)
     select c.instance_id,c.remote_jid,coalesce(jsonb_object_agg(k,v),'{}'::jsonb) from jsonb_each(p_data->'details') as d(k,v)
     where k in ('name','cpf','birth','mother','email','phone','phone2','cep','city','address','number','district','state','plan','due','autoDebit') and jsonb_typeof(v)='string' and length(trim(v#>>'{}')) between 1 and 200
     on conflict(instance_id,remote_jid) do update set data=excluded.data||contact_attendance.contact_details.data,updated_at=now();
   end if;
   update contact_attendance.ai_jobs set state='sending',response_text=p_data->>'message',result_action=p_data->>'action',summary=p_data->>'summary',updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
 elsif p_operation='sent' or (p_operation='fail' and length(coalesce(p_data->>'messageId','')) between 1 and 200) then
   if j.state<>'sending' or length(coalesce(p_data->>'messageId','')) not between 1 and 200 then return jsonb_build_object('ok',false); end if;
   update contact_attendance.ai_jobs set state='sent',sent_message_id=p_data->>'messageId',updated_at=now(),error_code=null where id=j.id;
   if j.result_action in ('transfer','complete') then
     insert into contact_attendance.internal_notes(cycle_id,job_id,body) values(c.id,j.id,j.summary) on conflict(job_id) do nothing;
     update contact_attendance.cycles set ai_finished_at=now() where id=c.id;
   end if;
   return jsonb_build_object('ok',true);
 elsif p_operation='fail' then
   if j.state not in ('generating','sending') then return jsonb_build_object('ok',false); end if;
   update contact_attendance.ai_jobs set state=case when j.state='sending' then 'uncertain' else 'failed' end,
     error_code=left(coalesce(p_data->>'code','generation_failed'),80),updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('ok',false);
end $function$;

CREATE OR REPLACE FUNCTION contact_billing.job(p_token text, p_operation text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j contact_billing.jobs; c record; n record; cooldown integer; cid uuid; ctl contact_billing.control;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
 select * into j from contact_billing.jobs where token_hash=extensions.digest(p_token,'sha256') for update;
 if not found then return jsonb_build_object('ok',false); end if;
 if p_operation in ('start','prepare') then
   if j.expires_at<now() or j.state<>(case when p_operation='start' then 'queued' else 'processing' end) then return jsonb_build_object('ok',false); end if;
   select * into n from contact_billing.pool() where instance_id=j.instance_id and agent_id=j.agent_id;
   if not found or not exists(select 1 from contact_billing.control where id and running) then
     update contact_billing.jobs set state='cancelled',error_code='automation_paused',updated_at=now() where id=j.id;return jsonb_build_object('ok',false);end if;
   select coalesce(max(contact_attendance.ai_number(config->>'billingCooldown',3,1,365)),3) into cooldown from contact_billing.pool(false);
   select * into c from contact_billing.candidates(cooldown,j.id) where installment_id=j.installment_id and client_key=j.client_key and phone=j.phone and due_date=j.due_date and amount=j.amount;
   if not found then update contact_billing.jobs set state='cancelled',error_code='financial_or_contact_changed',updated_at=now() where id=j.id;return jsonb_build_object('ok',false);end if;
   if p_operation='start' then
     update contact_billing.jobs set state='processing',updated_at=now() where id=j.id;
     return jsonb_build_object('ok',true,'instance',n.instance_name,'jid',j.phone||'@s.whatsapp.net','kind',j.kind,'customer_name',c.customer_name,
       'contract',c.contract_number,'invoice',c.invoice_no,'due_date',j.due_date,'amount',j.amount,'agent',n.config);
   end if;
   if nullif(btrim(p_data->>'message'),'') is null or length(p_data->>'message')>4000 then raise exception 'Mensagem inválida.'; end if;
   perform pg_advisory_xact_lock(hashtextextended(j.instance_id||':'||j.phone||'@s.whatsapp.net',0));
   if exists(select 1 from contact_attendance.cycles where instance_id=j.instance_id and remote_jid=j.phone||'@s.whatsapp.net' and closed_at is null) then
     update contact_billing.jobs set state='cancelled',error_code='conversation_opened',updated_at=now() where id=j.id;return jsonb_build_object('ok',false);end if;
   update contact_billing.jobs set state='sending',message=p_data->>'message',updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
 elsif p_operation='sent' and j.state in ('sending','uncertain') then
   if coalesce(p_data->>'messageId','') !~ '^[A-Za-z0-9_-]{1,200}$' then return jsonb_build_object('ok',false); end if;
   update contact_billing.jobs set state='sent',sent_message_id=p_data->>'messageId',sent_at=now(),updated_at=now(),error_code=null where id=j.id;
   select * into ctl from contact_billing.control where id for update;
   update contact_billing.control set last_instance=j.instance_id,batch_count=case when ctl.last_instance=j.instance_id and ctl.batch_count<3 then ctl.batch_count+1 else 1 end,updated_at=now() where id;
   if j.cycle_id is not null then
     insert into contact_attendance.internal_notes(cycle_id,body) values(j.cycle_id,'Cobrança automática iniciada. Fatura mais antiga selecionada no financeiro; envio confirmado pelo WhatsApp.');
   end if;
   return jsonb_build_object('ok',true);
 elsif p_operation='fail' and j.state in ('queued','processing','sending') then
   update contact_billing.jobs set state=case when j.state='sending' then 'uncertain' else 'failed' end,
     error_code=case when j.state='sending' then 'send_uncertain' else 'pre_send_failed' end,updated_at=now() where id=j.id;
   if j.cycle_id is not null then
     update contact_attendance.cycles set status='waiting',ai_finished_at=now() where id=j.cycle_id and assigned_to is null and closed_at is null;
     insert into contact_attendance.internal_notes(cycle_id,body) values(j.cycle_id,'Cobrança sem confirmação de envio. Confira o histórico antes de qualquer nova tentativa.');
   end if;
   return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('ok',false);
end$function$;

CREATE OR REPLACE FUNCTION contact_billing.test_admin(p_operation text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  insert into contact_billing.tests(id,created_by,agent_id,instance_id,phone,kind,cycle_id) values(request_id,uid,agent,iid,phone,p_data->>'kind',cid);
  due:=(now() at time zone 'America/Sao_Paulo')::date+case p_data->>'kind' when 'reminder' then 3 when 'overdue' then -2 else -7 end;
  return jsonb_build_object('ok',true,'instance',(select name from evolution."Instance" where id=iid),'jid',phone||'@s.whatsapp.net','kind',p_data->>'kind','customer_name','Cliente de teste','contract','TESTE-0001','invoice',1,'due_date',due,'amount',99.90,'agent',cfg);
 end if;
 select * into j from contact_billing.tests where id=request_id for update;
 if not found then raise exception 'Teste não encontrado.';end if;
 if p_operation='prepare' and j.state='reserved' and j.expires_at>now() then
  if length(coalesce(p_data->>'message','')) not between 1 and 4000 then raise exception 'Mensagem inválida.';end if;
  if not exists(select 1 from contact_attendance.agent_bindings b join public.contact_ai_agents a on a.id=b.agent_id
    where b.instance_id=j.instance_id and b.agent_id=j.agent_id and b.enabled and a.deleted_at is null and coalesce(a.config->>'enabled','true')='true' and a.config->>'category'='Cobrança') then raise exception 'O vínculo do agente mudou. Encerre este teste.';end if;
  if exists(select 1 from contact_attendance.cycles c where c.closed_at is null and c.instance_id=j.instance_id and
    (c.remote_jid=j.phone||'@s.whatsapp.net' or exists(select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id where l.cycle_id=c.id and m.key->>'remoteJidAlt'=j.phone||'@s.whatsapp.net'))) then raise exception 'O cliente já iniciou uma conversa. O disparo de teste foi cancelado.';end if;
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
end$function$;

CREATE OR REPLACE FUNCTION contact_attendance.stored_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and (p.role='admin' or p.attendance_enabled is true)) then raise exception 'Sem autorização' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(q)||jsonb_build_object(
 'name',coalesce(nullif(btrim(d.data->>'name'),''),meta.name,nullif(btrim(ct."pushName"),''),''),
 'phone',coalesce(nullif(btrim(d.data->>'phone'),''),meta.phone,case when q.jid ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$' then '+'||split_part(q.jid,'@',1) end,''),
 'messages',contact_billing.with_opening(c.id,coalesce(msg.items,'[]'::jsonb)))),'[]'::jsonb) into result
 from public.contact_attendance_queue_v4() q
 join contact_attendance.cycles c on c.id=q.cycle_id
 left join contact_attendance.contact_details d on d.instance_id=c.instance_id and d.remote_jid=c.remote_jid
 left join lateral (select x."pushName" from evolution."Contact" x where x."instanceId"=c.instance_id and x."remoteJid"=c.remote_jid order by x."updatedAt" desc nulls last limit 1) ct on true
 left join lateral (
  select (array_agg(nullif(btrim(m."pushName"),'') order by l.message_at desc,l.message_id) filter(where m.key->>'fromMe'='false' and nullif(btrim(m."pushName"),'') is not null))[1] name,
   (array_agg('+'||split_part(m.key->>'remoteJidAlt','@',1) order by l.message_at desc,l.message_id) filter(where m.key->>'remoteJidAlt' ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$'))[1] phone
  from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id and m."instanceId"=l.instance_id
  where l.cycle_id=c.id and l.instance_id=c.instance_id and m.key->>'remoteJid'=c.remote_jid
 ) meta on true
 left join lateral (
  select jsonb_agg(jsonb_build_object('id',m.id,'jid',c.remote_jid,'direction',case when m.key->>'fromMe'='true' then 'out' else 'in' end,'at',extract(epoch from l.message_at)*1000,
   'mediaType',case when m."messageType"='imageMessage' then 'image' when m."messageType"='audioMessage' then 'audio' else null end,
   'body',left(coalesce(m.message->>'conversation',m.message#>>'{extendedTextMessage,text}',m.message#>>'{imageMessage,caption}',case when m."messageType"='audioMessage' then '[Áudio]' when m."messageType"='imageMessage' then '[Imagem]' else '[Mensagem ou mídia]' end),8000)) order by l.message_at,l.message_id) items
  from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id and m."instanceId"=l.instance_id
  where l.cycle_id=c.id and l.instance_id=c.instance_id and m.key->>'remoteJid'=c.remote_jid
 ) msg on true;
 return result;
end $function$;

do $cleanup$
declare legacy record; target uuid;
begin
 for legacy in
 select distinct c.id,c.instance_id,o.phone,o.created_at from contact_attendance.cycles c join (
  select cycle_id,phone,created_at from contact_billing.tests where cycle_id is not null
  union all select cycle_id,phone,created_at from contact_billing.jobs where cycle_id is not null
 ) o on o.cycle_id=c.id where c.closed_at is null and c.status='ai' and c.assigned_to is null and c.ai_finished_at is null
 and not exists(select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id where l.cycle_id=c.id and m.key->>'fromMe'='false')
 loop
  target:=null;
  select c.id into target from contact_attendance.cycles c join contact_attendance.message_links l on l.cycle_id=c.id join evolution."Message" m on m.id=l.message_id
   where c.instance_id=legacy.instance_id and c.id<>legacy.id and c.closed_at is null and m.key->>'fromMe'='false' and l.message_at>=legacy.created_at
   and (m.key->>'remoteJid'=legacy.phone||'@s.whatsapp.net' or m.key->>'remoteJidAlt'=legacy.phone||'@s.whatsapp.net') order by c.opened_at desc limit 1;
  update contact_billing.tests set cycle_id=target where cycle_id=legacy.id;
  update contact_billing.jobs set cycle_id=target where cycle_id=legacy.id;
  if target is not null then
   insert into contact_attendance.internal_notes(cycle_id,body) select target,n.body from contact_attendance.internal_notes n where n.cycle_id=legacy.id and not exists(select 1 from contact_attendance.internal_notes same where same.cycle_id=target and same.body=n.body);
  end if;
  update contact_attendance.cycles set status='closed',closed_at=now() where id=legacy.id;
 end loop;
end $cleanup$;
notify pgrst,'reload schema';
