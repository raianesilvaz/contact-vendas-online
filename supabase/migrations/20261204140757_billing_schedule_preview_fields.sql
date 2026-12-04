CREATE OR REPLACE FUNCTION contact_billing.admin(p_operation text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare iid text; result jsonb; cfg contact_billing.control; gap integer; cooldown integer;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and active and role='admin') then raise exception 'Acesso exclusivo do administrador.' using errcode='42501'; end if;
 if p_operation in ('number','number_settings') then
   if p_operation='number_settings' then
     perform public.contact_number_settings(p_data->>'name',true,nullif(p_data->>'agent','')::uuid,p_data->>'display');
   end if;
   select id into strict iid from evolution."Instance" where name=p_data->>'name';
   if jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then raise exception 'Informe ativação válida.'; end if;
   if (p_data->>'enabled')::boolean and not exists(select 1 from contact_attendance.agent_bindings b join public.contact_ai_agents a on a.id=b.agent_id
     where b.instance_id=iid and b.enabled and a.config->>'category'='Cobrança') then raise exception 'Vincule um agente de cobrança ao número primeiro.'; end if;
   insert into contact_billing.numbers values(iid,(p_data->>'enabled')::boolean,now()) on conflict(instance_id) do update set enabled=excluded.enabled,updated_at=now();
 elsif p_operation='running' then
   if jsonb_typeof(p_data->'enabled') is distinct from 'boolean' then raise exception 'Informe ativação válida.'; end if;
   if (p_data->>'enabled')::boolean and not exists(select 1 from contact_billing.pool(false)) then raise exception 'Habilite um agente e pelo menos um número de cobrança antes de iniciar.'; end if;
   perform pg_advisory_xact_lock(hashtextextended('contact-billing-dispatch',0));
   update contact_billing.control set running=(p_data->>'enabled')::boolean,updated_at=now() where id;
 elsif p_operation='suppress' then
   if contact_billing.phone(p_data->>'phone') is null then raise exception 'Telefone inválido.'; end if;
   insert into contact_billing.suppressions(phone,reason) values(contact_billing.phone(p_data->>'phone'),'Suspenso pela administração') on conflict(phone) do nothing;
 elsif p_operation<>'snapshot' then raise exception 'Operação inválida.';
 end if;
 select * into cfg from contact_billing.control where id;
 select coalesce(max(contact_attendance.ai_number(config->>'billingInterval',20,1,1440)),20),
 coalesce(max(contact_attendance.ai_number(config->>'billingCooldown',3,1,365)),3) into gap,cooldown from contact_billing.pool(false);
 select jsonb_build_object('running',cfg.running,'server_time',now(),'last_instance',cfg.last_instance,'next_at',cfg.next_at,'batch_size',3,'batch_count',cfg.batch_count,'interval_minutes',gap,'cooldown_days',cooldown,
 'numbers',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'start',a.config->>'start','end',a.config->>'end','billingDays',coalesce(a.config->'billingDays','["Seg","Ter","Qua","Qui","Sex"]'::jsonb),'name',i.name,'display_name',coalesce(d.display_name,i.name),'state',i."connectionStatus",'agent_name',a.config->>'name',
   'agent_id',a.id,'enabled',coalesce(n.enabled,false),'agent_enabled',(a.config->>'billingEnabled'='true' and coalesce(a.config->>'enabled','true')='true'),'in_hours',contact_billing.in_hours(a.config,now())) order by i.name),'[]'::jsonb)
   from evolution."Instance" i join contact_attendance.agent_bindings b on b.instance_id=i.id and b.enabled
   join public.contact_ai_agents a on a.id=b.agent_id and a.config->>'category'='Cobrança'
   left join contact_billing.numbers n on n.instance_id=i.id left join contact_attendance.number_display_names d on d.instance_id=i.id),
 'total_eligible',(select count(*) from contact_billing.candidates(cooldown)),
 'preview',(select coalesce(jsonb_agg(to_jsonb(c)-'client_key'),'[]'::jsonb) from (select * from contact_billing.candidates(cooldown) limit 100) c),
 'history',(select coalesce(jsonb_agg(h),'[]'::jsonb) from (select j.id,j.created_at,j.sent_at,j.state,j.error_code,j.kind,j.phone,s.customer_name,s.contract_number,i.name instance_name,j.due_date,j.amount
   from contact_billing.jobs j join public.sales s on s.id=j.sale_id left join evolution."Instance" i on i.id=j.instance_id order by j.created_at desc limit 30) h)) into result;
 return result;
end$function$;
notify pgrst,'reload schema';
