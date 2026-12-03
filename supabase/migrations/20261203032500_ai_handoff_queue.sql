-- Keep completed AI flows in the IA queue while waiting for human ownership.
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

create function public.contact_attendance_queue_v3()
returns table(cycle_id uuid,instance_name text,jid text,status text,mine boolean,opened_at timestamptz,owner_name text,ai_finished boolean)
language sql stable security definer set search_path='' as $$
 select q.cycle_id,q.instance_name,q.jid,
   case when q.status='waiting' and c.ai_finished_at is not null then 'ai' else q.status end,
   q.mine,q.opened_at,q.owner_name,c.ai_finished_at is not null
 from contact_attendance.queue_v2() q join contact_attendance.cycles c on c.id=q.cycle_id
 where exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and p.role='admin')
$$;
revoke all on function public.contact_attendance_queue_v3() from public,anon;
grant execute on function public.contact_attendance_queue_v3() to authenticated;

create function contact_attendance.route_new_ai_cycle() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status='waiting' and new.assigned_to is null and exists(
   select 1 from contact_attendance.agent_bindings b join public.contact_ai_agents a on a.id=b.agent_id
   where b.instance_id=new.instance_id and b.enabled and a.config->>'category'='Vendas'
   and coalesce(a.config->>'enabled','true')='true') then new.status:='ai'; end if;
 return new;
end $$;
revoke all on function contact_attendance.route_new_ai_cycle() from public,anon,authenticated;
create trigger route_new_ai_cycle before insert on contact_attendance.cycles
for each row execute function contact_attendance.route_new_ai_cycle();

-- Completed AI flows wait in the IA tab until a human claims them.
update contact_attendance.cycles c set status='ai'
where status='waiting' and closed_at is null and ai_finished_at is not null
and exists(select 1 from contact_attendance.agent_bindings b where b.instance_id=c.instance_id and b.enabled);
notify pgrst,'reload schema';
