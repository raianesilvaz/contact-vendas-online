-- Save the agent and its participating numbers in a single admin-only transaction.
create function contact_billing.agent_settings(p_operation text,p_agent uuid,p_config jsonb default null,p_numbers jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_existing public.contact_ai_agents; v_numbers jsonb;
begin
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.role='admin') then raise exception 'Acesso exclusivo do administrador.' using errcode='42501';end if;
 if p_agent is null then raise exception 'Agente inválido.';end if;
 if p_operation='save' then
  if jsonb_typeof(p_config) is distinct from 'object' or p_config->>'category' is distinct from 'Cobrança' or nullif(btrim(p_config->>'name'),'') is null then raise exception 'Configuração de cobrança inválida.';end if;
  if p_numbers is not null and jsonb_typeof(p_numbers) is distinct from 'array' then raise exception 'Seleção de números inválida.';end if;
  perform pg_advisory_xact_lock(hashtextextended('contact-billing-dispatch',0));
  select * into v_existing from public.contact_ai_agents where id=p_agent for update;
  if found and v_existing.deleted_at is not null then raise exception 'Este agente foi excluído. Recarregue a página.';end if;
  if p_numbers is not null and exists(select 1 from jsonb_array_elements(p_numbers) x where jsonb_typeof(x)<>'string' or not exists(
   select 1 from contact_attendance.agent_bindings b where b.instance_id=x#>>'{}' and b.agent_id=p_agent and b.enabled)) then
   raise exception 'Um número selecionado não está mais vinculado a este agente. Recarregue a lista antes de salvar.';
  end if;
  insert into public.contact_ai_agents(id,config,updated_at) values(p_agent,p_config||jsonb_build_object('id',p_agent),now())
   on conflict(id) do update set config=excluded.config,updated_at=excluded.updated_at;
  if p_numbers is not null then
   insert into contact_billing.numbers(instance_id,enabled,updated_at)
   select b.instance_id,b.enabled and p_numbers ? b.instance_id,now() from contact_attendance.agent_bindings b where b.agent_id=p_agent
   on conflict(instance_id) do update set enabled=excluded.enabled,updated_at=excluded.updated_at;
  end if;
 elsif p_operation<>'numbers' then raise exception 'Operação inválida.';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'display_name',coalesce(d.display_name,i.name),'state',i."connectionStatus",'enabled',coalesce(n.enabled,false)) order by i.name),'[]'::jsonb) into v_numbers
 from evolution."Instance" i join contact_attendance.agent_bindings b on b.instance_id=i.id and b.agent_id=p_agent and b.enabled
 left join contact_attendance.number_display_names d on d.instance_id=i.id left join contact_billing.numbers n on n.instance_id=i.id;
 return jsonb_build_object('ok',true,'numbers',v_numbers);
end$$;
revoke all on function contact_billing.agent_settings(text,uuid,jsonb,jsonb) from public,anon;
grant execute on function contact_billing.agent_settings(text,uuid,jsonb,jsonb) to authenticated;
create function public.contact_billing_agent_settings(p_operation text,p_agent uuid,p_config jsonb default null,p_numbers jsonb default null) returns jsonb
language sql security invoker set search_path='' as $$select contact_billing.agent_settings(p_operation,p_agent,p_config,p_numbers)$$;
revoke all on function public.contact_billing_agent_settings(text,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.contact_billing_agent_settings(text,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
