-- Token counters only; never store customer text, prompts, phone numbers or media.
create table contact_attendance.ai_usage (
 response_id text primary key check(length(response_id) between 1 and 200),
 job_id uuid references contact_attendance.ai_jobs(id) on delete set null,
 agent_id uuid references public.contact_ai_agents(id) on delete set null,
 cycle_id uuid references contact_attendance.cycles(id) on delete set null,
 recorded_at timestamptz not null default now(),
 model text not null check(length(model) between 1 and 150),
 kind text not null check(kind in ('reply','reengagement','classifier')),
 input_tokens bigint not null check(input_tokens between 0 and 10000000),
 cached_tokens bigint not null check(cached_tokens between 0 and input_tokens),
 output_tokens bigint not null check(output_tokens between 0 and 10000000),
 cost_usd numeric(20,10) check(cost_usd between 0 and 10000),
 price_date date
);
create index ai_usage_recorded on contact_attendance.ai_usage(recorded_at);
alter table contact_attendance.ai_usage enable row level security;
revoke all on contact_attendance.ai_usage from public,anon,authenticated;
create function public.contact_ai_record_usage(p_token text,p_usage jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare j contact_attendance.ai_jobs;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return false; end if;
 select * into j from contact_attendance.ai_jobs where token_hash=extensions.digest(p_token,'sha256');
 if not found or j.expires_at<now() or j.state<>'generating' then return false; end if;
 insert into contact_attendance.ai_usage(response_id,job_id,agent_id,cycle_id,model,kind,input_tokens,cached_tokens,output_tokens,cost_usd,price_date)
 values(p_usage->>'response_id',j.id,j.agent_id,j.cycle_id,p_usage->>'model',p_usage->>'kind',
 (p_usage->>'input_tokens')::bigint,(p_usage->>'cached_tokens')::bigint,(p_usage->>'output_tokens')::bigint,
 (p_usage->>'cost_usd')::numeric,(p_usage->>'price_date')::date) on conflict(response_id) do nothing;
 return true;
end $$;
revoke all on function public.contact_ai_record_usage(text,jsonb) from public;
grant execute on function public.contact_ai_record_usage(text,jsonb) to anon;
create function public.contact_ai_usage_report(p_from date default null,p_agent uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; v_from date;
begin
 if not exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin' and active=true) then
 raise exception 'Acesso exclusivo do administrador' using errcode='42501'; end if;
 v_from:=greatest(coalesce(p_from,(now() at time zone 'America/Sao_Paulo')::date-29),(now() at time zone 'America/Sao_Paulo')::date-89);
 with filtered as (
 select u.*,coalesce(a.config->>'name','Agente removido') agent_name from contact_attendance.ai_usage u
 left join public.contact_ai_agents a on a.id=u.agent_id
 where u.recorded_at>=v_from::timestamp at time zone 'America/Sao_Paulo' and (p_agent is null or u.agent_id=p_agent)
 ), totals as (
 select count(*) calls,coalesce(sum(input_tokens),0) input_tokens,coalesce(sum(output_tokens),0) output_tokens,
 coalesce(sum(cost_usd),0) cost_usd,count(*) filter(where cost_usd is null) unpriced,count(distinct cycle_id) cycles from filtered
 ), grouped as (
 select agent_name,model,kind,count(*) calls,sum(input_tokens) input_tokens,sum(cached_tokens) cached_tokens,
 sum(output_tokens) output_tokens,coalesce(sum(cost_usd),0) cost_usd,count(*) filter(where cost_usd is null) unpriced
 from filtered group by agent_id,agent_name,model,kind order by sum(input_tokens+output_tokens) desc
 ), daily as (
 select (recorded_at at time zone 'America/Sao_Paulo')::date as "day",sum(input_tokens) input_tokens,sum(output_tokens) output_tokens
 from filtered group by 1 order by 1 desc
 ) select jsonb_build_object('totals',(select to_jsonb(t) from totals t),'rows',coalesce((select jsonb_agg(to_jsonb(g)) from grouped g),'[]'::jsonb),
 'daily',coalesce((select jsonb_agg(to_jsonb(d)) from daily d),'[]'::jsonb),
 'agents',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',config->>'name') order by config->>'name') from public.contact_ai_agents),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.contact_ai_usage_report(date,uuid) from public,anon;
grant execute on function public.contact_ai_usage_report(date,uuid) to authenticated;
