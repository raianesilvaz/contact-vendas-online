-- Disposable agent only; all changes and temporary bindings are rolled back.
begin;
set local statement_timeout='15s';
do $test$
declare admin_id uuid; agent uuid:=gen_random_uuid(); bound_agent uuid:=gen_random_uuid(); instance text; r jsonb;
begin
 select id into strict admin_id from public.profiles where active and role='admin' order by id limit 1;
 insert into public.contact_ai_agents(id,config) values
  (agent,jsonb_build_object('id',agent,'name','Rollback deletion fixture','enabled',true,'billingEnabled',true,'follow',true)),
  (bound_agent,jsonb_build_object('id',bound_agent,'name','Rollback bound fixture','enabled',true));
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.contact_ai_agent_delete(agent);
  raise exception 'Non-admin deleted an agent';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 select id into strict instance from evolution."Instance" order by id limit 1;
 insert into contact_attendance.agent_bindings(instance_id,agent_id,enabled) values(instance,bound_agent,true)
  on conflict(instance_id) do update set agent_id=excluded.agent_id,enabled=true;
 begin
  perform public.contact_ai_agent_delete(bound_agent);
  raise exception 'Bound agent deletion was accepted';
 exception when raise_exception then
  if sqlerrm not like '%vinculado%' then raise; end if;
 end;
 r:=public.contact_ai_agent_delete(agent);
 if r->>'ok'<>'true' or not exists(select 1 from public.contact_ai_agents where id=agent and deleted_at is not null
   and config->>'enabled'='false' and config->>'billingEnabled'='false' and config->>'follow'='false') then
  raise exception 'Logical deletion did not disable all automation';
 end if;
 begin
  perform public.contact_ai_agent_delete(agent);
  raise exception 'Repeated deletion was accepted';
 exception when raise_exception then
  if sqlerrm not like '%já excluído%' then raise; end if;
 end;
 -- Authenticated admin cannot revive a deleted agent via stale browser upsert/update.
 execute 'set local role authenticated';
 update public.contact_ai_agents set config=config||'{"enabled":true}'::jsonb where id=agent;
 if found then raise exception 'Archived agent could be reactivated'; end if;
 execute 'reset role';
 if has_function_privilege('anon','public.contact_ai_agent_delete(uuid)','execute') then raise exception 'Anonymous delete grant'; end if;
end;$test$;
rollback;
select true as deletion_guards_passed;
