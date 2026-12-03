-- Scheduled follow-ups share the existing per-conversation send lock.
alter table contact_attendance.ai_jobs add column followup boolean not null default false;
alter table contact_attendance.ai_jobs add column anchor_at timestamptz;
alter table contact_attendance.ai_jobs add column followup_attempt integer;
create unique index ai_followup_slot on contact_attendance.ai_jobs(cycle_id,anchor_at,followup_attempt) where followup;
create or replace function public.contact_ai_job(p_token text,p_operation text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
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
     and not exists(select 1 from contact_attendance.ai_jobs old where old.cycle_id=c.id and old.state in ('sent','cancelled','uncertain') and e.id=any(old.message_ids))
     and length(coalesce(e.message->>'conversation',e.message->'extendedTextMessage'->>'text',''))>0) then
     update contact_attendance.ai_jobs set state='failed',error_code='new_input',attempts=greatest(0,attempts-1),updated_at=now()-interval '25 seconds' where id=j.id;
     return jsonb_build_object('ok',false);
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
end $$;


create or replace function contact_attendance.dispatch_ai() returns integer
language plpgsql security definer set search_path='' as $$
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
end $$;

create function contact_attendance.dispatch_followups() returns integer
language plpgsql security definer set search_path='' as $$
declare r record; v_slot integer; v_delays integer[]; v_token text; v_count integer:=0; v_time text; v_days text[]:=array['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
begin
 if not pg_try_advisory_xact_lock(7120261204::bigint) then return 0; end if;
 v_time:=to_char(now() at time zone 'America/Sao_Paulo','HH24:MI');
 for r in
 select c.id,c.instance_id,a.id agent_id,a.config,last_in.at anchor_at,
   last_reply.updated_at replied_at
 from contact_attendance.cycles c
 join contact_attendance.agent_bindings b on b.instance_id=c.instance_id and b.enabled
 join public.contact_ai_agents a on a.id=b.agent_id
 join evolution."Instance" i on i.id=c.instance_id and i."connectionStatus"='open'
 cross join lateral(select max(to_timestamp(m."messageTimestamp")) at from evolution."Message" m
   where m."instanceId"=c.instance_id and m.key->>'remoteJid'=c.remote_jid and m.key->>'fromMe'='false') last_in
 cross join lateral(select max(j.updated_at) updated_at from contact_attendance.ai_jobs j
   where j.cycle_id=c.id and j.state='sent' and not j.followup and j.result_action='reply') last_reply
 where c.status='ai' and c.closed_at is null and c.assigned_to is null and c.ai_finished_at is null
 and a.config->>'category'='Vendas' and coalesce(a.config->>'enabled','true')='true'
 and a.config->>'follow'='true' and coalesce(a.config->>'followPaidOnly','false')='false'
 and last_in.at>=b.activated_at and last_in.at>now()-interval '24 hours' and last_reply.updated_at>=last_in.at
 and not exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state in ('queued','generating','sending'))
 and not exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.followup and j.anchor_at=last_in.at and (j.state in ('failed','uncertain') or j.error_code='followup_suppressed'))
 order by last_in.at limit 10
 loop
   if r.config->'followDays' is not null and not (r.config->'followDays' ? v_days[extract(dow from now() at time zone 'America/Sao_Paulo')::integer+1]) then continue; end if;
   if r.config->>'followStart' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and r.config->>'followEnd' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
     if r.config->>'followStart'<r.config->>'followEnd' then
       if v_time<r.config->>'followStart' or v_time>=r.config->>'followEnd' then continue; end if;
     elsif r.config->>'followStart'>r.config->>'followEnd' and v_time>=r.config->>'followEnd' and v_time<r.config->>'followStart' then continue;
     end if;
   end if;
   select array_agg(minutes order by ordinal) into v_delays from (
     select ordinal,case when trim(value) ~ '^[0-9]{1,4} *(min|m)?$' then substring(value from '[0-9]+')::integer else null end minutes
     from regexp_split_to_table(coalesce(r.config->>'intervals','10 min,25 min,45 min'),',') with ordinality as x(value,ordinal)
   ) parsed;
   if v_delays is null or array_position(v_delays,null) is not null then continue; end if;
   select coalesce(max(followup_attempt),0)+1 into v_slot from contact_attendance.ai_jobs where cycle_id=r.id and followup and anchor_at=r.anchor_at;
   if v_slot>least(cardinality(v_delays),contact_attendance.ai_number(r.config->>'followMax',3,1,4)) then continue; end if;
   if now()<r.anchor_at+make_interval(mins=>greatest(v_delays[v_slot],contact_attendance.ai_number(r.config->>'delay',10,1,1440))) then continue; end if;
   -- Do not accumulate missed sends when the allowed window reopens.
   if now()>r.anchor_at+make_interval(mins=>v_delays[v_slot])+interval '2 minutes' then
     insert into contact_attendance.ai_jobs(cycle_id,agent_id,message_ids,token_hash,state,followup,anchor_at,followup_attempt,error_code)
       values(r.id,r.agent_id,'{}',extensions.digest(encode(extensions.gen_random_bytes(32),'hex'),'sha256'),'cancelled',true,r.anchor_at,v_slot,'missed_window');
     continue;
   end if;
   v_token:=encode(extensions.gen_random_bytes(32),'hex');
   insert into contact_attendance.ai_jobs(cycle_id,agent_id,message_ids,token_hash,followup,anchor_at,followup_attempt)
     values(r.id,r.agent_id,'{}',extensions.digest(v_token,'sha256'),true,r.anchor_at,v_slot);
   perform net.http_post(url:='https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/agents/attendance/reply',body:=jsonb_build_object('token',v_token),timeout_milliseconds:=180000);
   v_count:=v_count+1;
 end loop;
 return v_count;
end $$;
revoke all on function contact_attendance.dispatch_followups() from public,anon,authenticated;
select cron.schedule('contact-attendance-followups','15 seconds','select contact_attendance.dispatch_followups()');
notify pgrst,'reload schema';
