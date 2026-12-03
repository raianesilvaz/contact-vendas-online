-- Background replies use short-lived, single-job capabilities. No service key reaches the browser.
alter table contact_attendance.agent_bindings add column if not exists activated_at timestamptz not null default now();
alter table contact_attendance.cycles add column if not exists ai_finished_at timestamptz;

create table contact_attendance.ai_jobs (
 id uuid primary key default gen_random_uuid(),
 cycle_id uuid not null references contact_attendance.cycles(id),
 agent_id uuid not null references public.contact_ai_agents(id),
 message_ids text[] not null,
 token_hash bytea not null unique,
 state text not null default 'queued' check(state in ('queued','generating','sending','sent','failed','cancelled','uncertain')),
 attempts integer not null default 1,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 expires_at timestamptz not null default now()+interval '5 minutes',
 response_text text,
 result_action text check(result_action in ('reply','transfer','complete')),
 summary text,
 sent_message_id text,
 error_code text
);
create unique index ai_jobs_one_active_cycle on contact_attendance.ai_jobs(cycle_id)
 where state in ('queued','generating','sending');
create index ai_jobs_cycle_history on contact_attendance.ai_jobs(cycle_id,created_at);
alter table contact_attendance.ai_jobs enable row level security;
revoke all on contact_attendance.ai_jobs from public,anon,authenticated;

create table contact_attendance.internal_notes (
 id uuid primary key default gen_random_uuid(),
 cycle_id uuid not null references contact_attendance.cycles(id),
 job_id uuid unique references contact_attendance.ai_jobs(id),
 body text not null,
 created_at timestamptz not null default now()
);
alter table contact_attendance.internal_notes enable row level security;
revoke all on contact_attendance.internal_notes from public,anon,authenticated;

create function contact_attendance.ai_number(p_value text,p_default integer,p_min integer,p_max integer)
returns integer language sql immutable set search_path='' as $$
 select greatest(p_min,least(p_max,case when p_value ~ '^[0-9]{1,6}$' then p_value::integer else p_default end))
$$;
revoke all on function contact_attendance.ai_number(text,integer,integer,integer) from public,anon,authenticated;

create function contact_attendance.dispatch_ai() returns integer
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
 where c.status='ai' and c.closed_at is null and exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state='failed' and j.attempts>=3);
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
 and not exists(select 1 from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.state='failed'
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
   select id into v_job from contact_attendance.ai_jobs where cycle_id=item.id and state='failed' order by created_at desc limit 1;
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
revoke all on function contact_attendance.dispatch_ai() from public,anon,authenticated;

create function public.contact_ai_job(p_token text,p_operation text,p_data jsonb default '{}'::jsonb)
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
   return jsonb_build_object('ok',true,'agent',v_agent,'instance',v_instance,'jid',c.remote_jid,'messages',coalesce(v_messages,'[]'::jsonb));
 elsif p_operation='prepare' then
   if j.state<>'generating' or coalesce(p_data->>'action','') not in ('reply','transfer','complete')
     or length(coalesce(p_data->>'message','')) not between 1 and 8000
     or length(coalesce(p_data->>'summary',''))>10000
     or (p_data->>'action'<>'reply' and length(coalesce(p_data->>'summary',''))=0) then return jsonb_build_object('ok',false); end if;
   -- If the customer added another message during generation, regenerate with all current input.
   if exists(select 1 from evolution."Message" e where e."instanceId"=c.instance_id and e.key->>'remoteJid'=c.remote_jid
     and e.key->>'fromMe'='false' and to_timestamp(e."messageTimestamp")>=c.opened_at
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
     update contact_attendance.cycles set ai_finished_at=now(),status=case when status='ai' then 'waiting' else status end where id=c.id;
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
revoke all on function public.contact_ai_job(text,text,jsonb) from public;
grant execute on function public.contact_ai_job(text,text,jsonb) to anon,authenticated;

create function public.contact_attendance_ai_notes(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'body',n.body,'at',n.created_at) order by n.created_at),'[]'::jsonb)
 from contact_attendance.internal_notes n where n.cycle_id=p_id and exists(
   select 1 from public.profiles p where p.id=auth.uid() and p.active=true and p.role='admin')
$$;
revoke all on function public.contact_attendance_ai_notes(uuid) from public,anon;
grant execute on function public.contact_attendance_ai_notes(uuid) to authenticated;

-- Returning an owned conversation to AI starts another run without replaying older input.
create or replace function contact_attendance.return_ai(p_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and p.role='admin') then return false; end if;
 update contact_attendance.cycles set status='ai',assigned_to=null,ai_finished_at=null
 where id=p_id and closed_at is null and status='human' and assigned_to=auth.uid();
 return found;
end $$;
select cron.schedule('contact-attendance-ai','5 seconds','select contact_attendance.dispatch_ai()');
notify pgrst, 'reload schema';
