-- Conversas por LID sem telefone: o WhatsApp não informou o número do cliente.
-- 'start' avisa a IA (phoneMissing) para pedir o WhatsApp com DDD; 'prepare' recebe o número que o cliente
-- respondeu (customerPhone, extraído pelo Worker) e o grava como remoteJidAlt das mensagens daquela conversa,
-- igual ao que a Evolution faz quando o WhatsApp informa o número. Só preenche onde falta; nada é apagado.
-- Base: definição em produção de public.contact_ai_job em 2026-12-11.
create or replace function public.contact_ai_job(p_token text, p_operation text, p_data jsonb default '{}'::jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare j contact_attendance.ai_jobs; c contact_attendance.cycles; v_agent jsonb; v_instance text; v_messages jsonb;
 v_phone_missing boolean; v_phone text;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
 select * into j from contact_attendance.ai_jobs where token_hash=extensions.digest(p_token,'sha256') for update;
 if not found or j.expires_at<now() then return jsonb_build_object('ok',false); end if;
 select * into c from contact_attendance.cycles where id=j.cycle_id for update;
 v_phone_missing := c.remote_jid like '%@lid' and not exists(select 1 from evolution."Message" e
   where e."instanceId"=c.instance_id and e.key->>'remoteJid'=c.remote_jid and e.key->>'remoteJidAlt' is not null);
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
   return jsonb_build_object('ok',true,'agent',v_agent,'instance',v_instance,'jid',c.remote_jid,'messages',coalesce(v_messages,'[]'::jsonb),'followup',j.followup,'followupAttempt',j.followup_attempt,'phoneMissing',v_phone_missing);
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
   -- Telefone informado pelo cliente numa conversa por LID que o WhatsApp deixou sem número.
   v_phone := p_data->>'customerPhone';
   if v_phone_missing and v_phone ~ '^55[1-9][1-9]9[0-9]{8}$' and exists(select 1 from evolution."Message" e
     where e."instanceId"=c.instance_id and e.key->>'remoteJid'=c.remote_jid and e.key->>'fromMe'='false'
       and to_timestamp(e."messageTimestamp")>=c.opened_at
       and regexp_replace(coalesce(e.message->>'conversation',e.message->'extendedTextMessage'->>'text',''),'[^0-9]','','g') like '%'||right(v_phone,11)||'%') then
     update evolution."Message" set key=key||jsonb_build_object('remoteJidAlt',v_phone||'@s.whatsapp.net')
      where "instanceId"=c.instance_id and key->>'remoteJid'=c.remote_jid and key->>'remoteJidAlt' is null;
     insert into contact_attendance.contact_details(instance_id,remote_jid,data)
     values(c.instance_id,c.remote_jid,jsonb_build_object('phone',v_phone))
     on conflict(instance_id,remote_jid) do update set data=contact_attendance.contact_details.data||jsonb_build_object('phone',v_phone),updated_at=now()
      where coalesce(contact_attendance.contact_details.data->>'phone','')='';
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
