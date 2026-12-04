-- All configuration changes are rolled back. No customer is contacted.
begin;
set local statement_timeout='20s';
do $test$
declare v_admin uuid; v_agent uuid; v_config jsonb; v_ids text[]; v_other text; v_running boolean; v_result jsonb; v_new uuid:=gen_random_uuid();
begin
 select id into strict v_admin from public.profiles where active and role='admin' order by id limit 1;
 select a.id,a.config into strict v_agent,v_config from public.contact_ai_agents a where deleted_at is null and config->>'category'='Cobrança' order by id limit 1;
 select array_agg(instance_id order by instance_id) into v_ids from contact_attendance.agent_bindings where agent_id=v_agent and enabled;
 if cardinality(v_ids)<2 then raise exception 'Need two configured numbers for this test';end if;
 select instance_id into strict v_other from contact_attendance.agent_bindings where agent_id<>v_agent order by instance_id limit 1;
 select running into v_running from contact_billing.control where id;
 update public.contact_ai_agents set config=config||'{"billingEnabled":false}'::jsonb where id<>v_agent and config->>'category'='Cobrança';
 v_config:=v_config||'{"billingEnabled":false}'::jsonb;
 insert into contact_billing.numbers(instance_id,enabled) values(v_other,true) on conflict(instance_id) do update set enabled=true;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.contact_billing_agent_settings('numbers',v_agent);
  raise exception 'Non-admin accessed selection';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',v_admin::text,true);
 v_result:=public.contact_billing_agent_settings('save',v_agent,v_config||'{"billingEnabled":true}'::jsonb,jsonb_build_array(v_ids[1]));
 if v_result->>'ok'<>'true' or not exists(select 1 from contact_billing.numbers where instance_id=v_ids[1] and enabled)
  or exists(select 1 from contact_billing.numbers where instance_id=v_ids[2] and enabled) then raise exception 'Selection not saved';end if;
 if not (select running from contact_billing.control where id) then raise exception 'Enabled agent did not start its queue';end if;
 if not exists(select 1 from contact_billing.numbers where instance_id=v_other and enabled) then raise exception 'Other agent number was affected';end if;
 -- Saving an unrelated agent tab keeps the selection if it was not loaded.
 perform public.contact_billing_agent_settings('save',v_agent,v_config,null);
 if not exists(select 1 from contact_billing.numbers where instance_id=v_ids[1] and enabled) then raise exception 'Null selection cleared the numbers';end if;
 -- An invalid channel fails atomically without saving the changed agent config.
 begin
  perform public.contact_billing_agent_settings('save',v_agent,v_config||'{"name":"MUST_NOT_SAVE"}'::jsonb,jsonb_build_array(v_other));
  raise exception 'Foreign channel accepted';
 exception when raise_exception then
  if sqlerrm not like '%não está mais vinculado%' then raise;end if;
 end;
 if exists(select 1 from public.contact_ai_agents where id=v_agent and config->>'name'='MUST_NOT_SAVE') then raise exception 'Invalid save partially changed the config';end if;
 v_result:=public.contact_billing_agent_settings('numbers',v_agent);
 if jsonb_array_length(v_result->'numbers')<>cardinality(v_ids) then raise exception 'Selection showed wrong agent channels';end if;
 perform public.contact_billing_agent_settings('save',v_agent,v_config,'[]'::jsonb);
 if exists(select 1 from contact_billing.numbers n join contact_attendance.agent_bindings b on b.instance_id=n.instance_id where b.agent_id=v_agent and n.enabled) then raise exception 'Deselect-all did not apply';end if;
 -- New agent creation remains supported before numbers are bound.
 perform public.contact_billing_agent_settings('save',v_new,v_config||'{"name":"Rollback new billing agent"}'::jsonb,'[]'::jsonb);
 if not exists(select 1 from public.contact_ai_agents where id=v_new and config->>'id'=v_new::text) then raise exception 'New agent creation failed';end if;
 -- Single-switch activation preserves selection and works outside the daily window.
 perform public.contact_billing_agent_settings('save',v_agent,v_config||'{"billingEnabled":true,"billingDays":[]}'::jsonb,jsonb_build_array(v_ids[1]));
 if not (select running from contact_billing.control where id) or exists(select 1 from contact_billing.pool()) then raise exception 'Outside-hours activation failed';end if;
 perform public.contact_billing_agent_settings('save',v_agent,v_config,null);
 if (select running from contact_billing.control where id) then raise exception 'Agent switch did not stop new dispatches';end if;
 if not exists(select 1 from contact_billing.numbers where instance_id=v_ids[1] and enabled) then raise exception 'Disabling agent lost its number selection';end if;
 perform public.contact_billing_agent_settings('save',v_agent,v_config||'{"billingEnabled":true}'::jsonb,null);
 if not (select running from contact_billing.control where id) then raise exception 'Re-enabling agent did not resume';end if;
 -- Disabling this agent does not stop another enabled billing agent.
 update contact_attendance.agent_bindings set agent_id=v_new,enabled=true where instance_id=v_other;
 update public.contact_ai_agents set config=config||'{"billingEnabled":true,"enabled":true}'::jsonb where id=v_new;
 perform public.contact_billing_agent_settings('save',v_agent,v_config,null);
 if not (select running from contact_billing.control where id) then raise exception 'Disabled another active agent';end if;
 if exists(select 1 from contact_billing.pool(false) where agent_id=v_agent) then raise exception 'Disabled agent remained eligible';end if;
 if has_function_privilege('anon','public.contact_billing_agent_settings(text,uuid,jsonb,jsonb)','execute') then raise exception 'Anonymous grant';end if;
end;$test$;
rollback;
select true as selection_guards_passed,(select running from contact_billing.control where id) as running;
