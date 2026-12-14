-- Reengajamento: conversas que já receberam todas as retomadas lotavam o lote
-- (ordenado da mais antiga) e as novas perdiam o horário (missed_window).
-- Agora o lote ignora conversas sem tentativa restante.

create or replace function contact_attendance.dispatch_followups() returns integer
language plpgsql security definer set search_path = '' as $$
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
 and (select coalesce(max(j.followup_attempt),0) from contact_attendance.ai_jobs j where j.cycle_id=c.id and j.followup and j.anchor_at=last_in.at)
   < least(coalesce(array_length(regexp_split_to_array(coalesce(a.config->>'intervals','10 min,25 min,45 min'),','),1),0),
           contact_attendance.ai_number(a.config->>'followMax',3,1,4))
 order by last_in.at limit 30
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

create or replace function public.meta_attendance_followup_due(p_limit integer default 5) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; v_delays integer[]; v_slot integer; v_time text; v_out jsonb := '[]'::jsonb; v_id uuid; v_history jsonb;
        v_days text[] := array['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
begin
  if not pg_try_advisory_xact_lock(7120261207::bigint) then return v_out; end if;
  update meta_attendance.ai_followups set state = 'failed', error = coalesce(error, 'timeout'), updated_at = now()
   where state = 'generating' and created_at < now() - interval '10 minutes';
  v_time := to_char(now() at time zone 'America/Sao_Paulo', 'HH24:MI');

  for r in
    select c.id, c.referral, c.opened_at, a.id agent_id, a.config, last_in.at anchor_at
      from meta_attendance.conversations c
      join meta_attendance.channels ch on ch.id = c.channel_id and ch.status = 'active'
      join public.contact_ai_agents a on a.id = ch.agent_id and a.deleted_at is null
      cross join lateral (select max(m.message_at) at from meta_attendance.messages m
                           where m.conversation_id = c.id and m.direction = 'in' and m.created_at >= c.opened_at) last_in
     where c.status = 'open' and c.handler = 'ai' and c.assigned_to is null
       and a.config->>'category' = 'Vendas' and coalesce(a.config->>'enabled','true') = 'true'
       and a.config->>'follow' = 'true' and coalesce(a.config->>'followPaidOnly','false') = 'false'
       and last_in.at is not null
       and c.service_window_expires_at > now() + interval '2 minutes'
       and exists(select 1 from meta_attendance.messages o where o.conversation_id = c.id and o.direction = 'out'
                  and o.ai_reply_to is not null and o.message_at >= last_in.at and o.status in ('sent','delivered','read'))
       and not exists(select 1 from meta_attendance.ai_followups f where f.conversation_id = c.id and f.state = 'generating')
       and not exists(select 1 from meta_attendance.ai_followups f where f.conversation_id = c.id and f.anchor_at = last_in.at
                      and f.state in ('failed','suppressed','cancelled'))
       and (select coalesce(max(f.attempt), 0) from meta_attendance.ai_followups f where f.conversation_id = c.id and f.anchor_at = last_in.at)
         < least(coalesce(array_length(regexp_split_to_array(coalesce(a.config->>'intervals', '10 min,25 min,45 min'), ','), 1), 0),
                 contact_attendance.ai_number(a.config->>'followMax', 3, 1, 4))
     order by last_in.at
     limit 50
  loop
    exit when jsonb_array_length(v_out) >= greatest(1, least(coalesce(p_limit, 5), 10));
    if r.config->'followDays' is not null and not (r.config->'followDays' ? v_days[extract(dow from now() at time zone 'America/Sao_Paulo')::integer + 1]) then continue; end if;
    if r.config->>'followStart' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and r.config->>'followEnd' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      if r.config->>'followStart' < r.config->>'followEnd' then
        if v_time < r.config->>'followStart' or v_time >= r.config->>'followEnd' then continue; end if;
      elsif r.config->>'followStart' > r.config->>'followEnd' and v_time >= r.config->>'followEnd' and v_time < r.config->>'followStart' then continue;
      end if;
    end if;
    select array_agg(minutes order by ordinal) into v_delays from (
      select ordinal, case when trim(value) ~ '^[0-9]{1,4} *(min|m)?$' then substring(value from '[0-9]+')::integer else null end minutes
        from regexp_split_to_table(coalesce(r.config->>'intervals', '10 min,25 min,45 min'), ',') with ordinality as x(value, ordinal)
    ) parsed;
    if v_delays is null or array_position(v_delays, null) is not null then continue; end if;
    select coalesce(max(attempt), 0) + 1 into v_slot from meta_attendance.ai_followups where conversation_id = r.id and anchor_at = r.anchor_at;
    if v_slot > least(cardinality(v_delays), contact_attendance.ai_number(r.config->>'followMax', 3, 1, 4)) then continue; end if;
    if now() < r.anchor_at + make_interval(mins => greatest(v_delays[v_slot], contact_attendance.ai_number(r.config->>'delay', 10, 1, 1440))) then continue; end if;
    if now() > r.anchor_at + make_interval(mins => greatest(v_delays[v_slot], contact_attendance.ai_number(r.config->>'delay', 10, 1, 1440))) + interval '3 minutes' then
      insert into meta_attendance.ai_followups (conversation_id, anchor_at, attempt, state, error)
      values (r.id, r.anchor_at, v_slot, 'missed', 'missed_window') on conflict do nothing;
      continue;
    end if;
    insert into meta_attendance.ai_followups (conversation_id, anchor_at, attempt)
    values (r.id, r.anchor_at, v_slot) on conflict do nothing returning id into v_id;
    if v_id is null then continue; end if;
    select jsonb_agg(jsonb_build_object('direction', h.direction, 'body', h.body) order by h.message_at, h.created_at) into v_history
      from (select x.direction, x.body, x.message_at, x.created_at from meta_attendance.messages x
             where x.conversation_id = r.id and x.status <> 'failed' and coalesce(x.body, '') <> ''
               and x.created_at >= r.opened_at
             order by x.message_at desc, x.created_at desc limit 40) h;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'conversation_id', r.id, 'attempt', v_slot,
      'agent_id', r.agent_id, 'agent', r.config, 'ad', meta_attendance.ad_info(r.referral), 'messages', coalesce(v_history, '[]'::jsonb)));
  end loop;
  return v_out;
end $$;
