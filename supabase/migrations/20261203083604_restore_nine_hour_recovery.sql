-- One recovery path for the administrator button and reconnect polling.
-- This consumes messages already delivered to Evolution, not a WhatsApp history fetch.
create or replace function contact_attendance.ingest(p_instance text,p_jid text,p_message text,p_at timestamptz,p_incoming boolean)
returns uuid language plpgsql set search_path='' as $$
declare v_id uuid; v_closed timestamptz;
begin
 if p_instance is null or p_message is null or p_at is null or p_jid is null or p_jid !~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$' then return null; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_instance||':'||p_jid,0));
 select cycle_id into v_id from contact_attendance.message_links where instance_id=p_instance and message_id=p_message;
 if found then return v_id; end if;
 -- Historical messages belong to the corresponding closed cycle, never reopen it.
 select id into v_id from contact_attendance.cycles where instance_id=p_instance and remote_jid=p_jid
 and closed_at is not null and p_at between opened_at and closed_at order by opened_at desc limit 1;
 if v_id is null then
   select max(closed_at) into v_closed from contact_attendance.cycles where instance_id=p_instance and remote_jid=p_jid;
   if p_at<=v_closed then return null; end if;
   select id into v_id from contact_attendance.cycles where instance_id=p_instance and remote_jid=p_jid and closed_at is null for update;
   if v_id is not null then
     -- A late history batch can predate the first message received after reconnect.
     update contact_attendance.cycles set opened_at=least(opened_at,p_at) where id=v_id;
   elsif p_incoming then
     insert into contact_attendance.cycles(instance_id,remote_jid,opened_at) values(p_instance,p_jid,p_at) returning id into v_id;
   else return null;
   end if;
 end if;
 insert into contact_attendance.message_links(instance_id,message_id,cycle_id,message_at) values(p_instance,p_message,v_id,p_at) on conflict do nothing;
 return v_id;
end $$;
create function contact_attendance.recover_messages(p_instance text default null,p_limit integer default 500)
returns jsonb language plpgsql set search_path='' as $$
declare m record; cid uuid; n integer:=0; checked integer:=0; cutoff timestamptz:=now()-interval '9 hours';
begin
 if not pg_catalog.pg_try_advisory_xact_lock(7120261202::bigint) then
   return jsonb_build_object('busy',true,'restored',0,'checked',0,'skipped',0);
 end if;
 for m in
 select e."instanceId" instance_id,e.id,e.key,to_timestamp(e."messageTimestamp") ts
 from evolution."Message" e join evolution."Instance" i on i.id=e."instanceId"
 where (p_instance is null or e."instanceId"=p_instance) and (p_instance is not null or i."connectionStatus"='open')
 and e."messageTimestamp">=ceil(extract(epoch from cutoff)) and e."messageTimestamp"<=extract(epoch from now())
 and e.key->>'remoteJid' ~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$' and e.key->>'fromMe' in ('true','false')
 and not exists(select 1 from contact_attendance.message_links l where l.instance_id=e."instanceId" and l.message_id=e.id)
 -- Avoid repeatedly filling the batch with outbound-only or unassignable old messages.
 and (exists(select 1 from contact_attendance.cycles c where c.instance_id=e."instanceId" and c.remote_jid=e.key->>'remoteJid'
       and ((c.closed_at is null and not exists(select 1 from contact_attendance.cycles old where old.instance_id=c.instance_id and old.remote_jid=c.remote_jid and old.closed_at>=to_timestamp(e."messageTimestamp")))
         or (c.closed_at is not null and to_timestamp(e."messageTimestamp") between c.opened_at and c.closed_at)))
   or (e.key->>'fromMe'='false' and not exists(select 1 from contact_attendance.cycles c where c.instance_id=e."instanceId" and c.remote_jid=e.key->>'remoteJid' and c.closed_at>=to_timestamp(e."messageTimestamp"))))
 order by e."messageTimestamp",e.id limit greatest(1,least(coalesce(p_limit,500),10000))
 loop
   checked:=checked+1;
   cid:=contact_attendance.ingest(m.instance_id,m.key->>'remoteJid',m.id,m.ts,m.key->>'fromMe'='false');
   if cid is not null then n:=n+1; end if;
 end loop;
 return jsonb_build_object('busy',false,'restored',n,'checked',checked,'skipped',checked-n,'windowHours',9,'source','evolution');
end $$;
revoke all on function contact_attendance.recover_messages(text,integer) from public,anon,authenticated;
create or replace function contact_attendance.sync_messages() returns integer language plpgsql set search_path='' as $$
begin return (contact_attendance.recover_messages()->>'restored')::integer; end $$;
create or replace function public.contact_restore_number_messages(p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare iid text; result jsonb;
begin
 if not exists(select 1 from public.profiles where id=(select auth.uid()) and active and role='admin') then raise exception 'Sem autorização' using errcode='42501'; end if;
 select id into strict iid from evolution."Instance" where name=p_name;
 result:=contact_attendance.recover_messages(iid,10000);
 if result->>'busy'='true' then raise exception 'Sincronização em andamento. Tente novamente.'; end if;
 return result;
end $$;
revoke all on function public.contact_restore_number_messages(text) from public,anon;
grant execute on function public.contact_restore_number_messages(text) to authenticated;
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
 join public.contact_ai_agents a on a.id=b.agent_id and a.config->>'category'='Vendas'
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
   if item.config->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and item.config->>'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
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
        where b.instance_id=c.instance_id and b.agent_id=j.agent_id and b.enabled and a.config->>'category'='Vendas'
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
   if not j.followup and p_data->>'action' in ('transfer','complete') and p_data->>'reason'='pedido_para_analise_de_credito' and jsonb_typeof(p_data->'details')='object' and octet_length((p_data->'details')::text)<12000 then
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
end $function$
;

