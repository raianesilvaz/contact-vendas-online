-- One shared queue for all billing numbers. Starts paused; no customer is contacted by this migration.
create schema contact_billing;
revoke all on schema contact_billing from public,anon,authenticated;
create table contact_billing.control(
 id boolean primary key default true check(id),running boolean not null default false,
 last_instance text,batch_count integer not null default 0 check(batch_count between 0 and 3),
 next_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
insert into contact_billing.control(id) values(true);
create table contact_billing.numbers(instance_id text primary key,enabled boolean not null default false,updated_at timestamptz not null default now());
create table contact_billing.suppressions(phone text primary key,reason text not null,created_at timestamptz not null default now());
create table contact_billing.jobs(
 id uuid primary key default gen_random_uuid(),instance_id text not null,agent_id uuid not null references public.contact_ai_agents(id),
 sale_id uuid not null references public.sales(id),installment_id uuid not null references public.finance_installments(id),
 client_key text not null,phone text not null,kind text not null check(kind in ('reminder','overdue','urgent')),
 due_date date not null,amount numeric not null,token_hash bytea not null unique,
 state text not null default 'queued' check(state in ('queued','processing','sending','sent','cancelled','failed','uncertain')),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '5 minutes',
 sent_at timestamptz,sent_message_id text,message text,error_code text,cycle_id uuid references contact_attendance.cycles(id)
);
create unique index billing_one_active_global on contact_billing.jobs((true)) where state in ('queued','processing','sending');
create index billing_client_history on contact_billing.jobs(client_key,created_at desc);
create index billing_phone_history on contact_billing.jobs(phone,created_at desc);
alter table contact_billing.control enable row level security;
alter table contact_billing.numbers enable row level security;
alter table contact_billing.suppressions enable row level security;
alter table contact_billing.jobs enable row level security;
revoke all on all tables in schema contact_billing from public,anon,authenticated;

create function contact_billing.phone(p_value text) returns text language sql immutable set search_path='' as $$
 select case when v ~ '^[1-9][0-9]{9,10}$' then '55'||v when v ~ '^55[1-9][0-9]{9,10}$' then v end
 from (select regexp_replace(coalesce(p_value,''),'[^0-9]','','g') v) s
$$;
create function contact_billing.in_hours(p_config jsonb,p_at timestamptz) returns boolean language sql stable set search_path='' as $$
 select p_config->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 and p_config->>'end' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 and case when p_config->>'start'=p_config->>'end' then true
 when p_config->>'start'<p_config->>'end' then t>=p_config->>'start' and t<p_config->>'end'
 else t>=p_config->>'start' or t<p_config->>'end' end
 and (coalesce(p_config->'billingDays','["Seg","Ter","Qua","Qui","Sex"]'::jsonb) ?
   (array['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'])[extract(dow from p_at at time zone 'America/Sao_Paulo')::int+1])
 from (select to_char(p_at at time zone 'America/Sao_Paulo','HH24:MI') t) x
$$;
create function contact_billing.pool(p_available boolean default true) returns table(instance_id text,instance_name text,agent_id uuid,config jsonb)
language sql stable set search_path='' as $$
 select i.id,i.name,a.id,a.config from contact_billing.numbers n
 join evolution."Instance" i on i.id=n.instance_id
 join contact_attendance.agent_bindings b on b.instance_id=i.id and b.enabled
 join public.contact_ai_agents a on a.id=b.agent_id
 where n.enabled and a.config->>'category'='Cobrança' and a.config->>'enabled'='true' and a.config->>'billingEnabled'='true'
 and (not p_available or (i."connectionStatus"='open' and contact_billing.in_hours(a.config,now())))
 order by i.id
$$;

create function contact_billing.candidates(p_cooldown integer default 3,p_ignore_job uuid default null)
returns table(sale_id uuid,installment_id uuid,client_key text,phone text,customer_name text,contract_number text,invoice_no smallint,due_date date,amount numeric,kind text)
language sql stable set search_path='' as $$
 with base as (
 select s.id sale_id,fi.id installment_id,
   case when regexp_replace(coalesce(s.cpf,''),'[^0-9]','','g') ~ '^[0-9]{11}$'
     then 'cpf:'||regexp_replace(s.cpf,'[^0-9]','','g') else 'sale:'||s.id::text end client_key,
   coalesce(contact_billing.phone(s.phone_1),contact_billing.phone(s.phone_2)) phone,
   s.customer_name,s.contract_number,fi.installment_no invoice_no,fi.due_date,fi.amount
 from public.sales s join public.operators o on o.id=s.operator_id and lower(o.name)='claro'
 join public.finance_accounts fa on fa.sale_id=s.id and fa.status<>'renegociacao'
 join public.finance_installments fi on fi.account_id=fa.id and fi.cycle='original' and fi.installment_no between 1 and 4
 where fi.status<>'pago' and fi.due_date is not null and fi.amount>0
 and s.installation_date is not null and s.status::text not in ('cancelada','reprovada')
 ), oldest as (
 select distinct on(client_key) * from base order by client_key,due_date,invoice_no,installment_id
 ), eligible as (
 select b.*,case when b.due_date<(now() at time zone 'America/Sao_Paulo')::date-5 then 'urgent'
 when b.due_date<(now() at time zone 'America/Sao_Paulo')::date then 'overdue' else 'reminder' end kind
 from oldest b where b.phone is not null
 and b.due_date-(now() at time zone 'America/Sao_Paulo')::date<=3
 and (b.due_date<(now() at time zone 'America/Sao_Paulo')::date or b.due_date-(now() at time zone 'America/Sao_Paulo')::date in (0,2,3))
 -- Different clients sharing a registered phone require manual review, not two demands.
 and not exists(select 1 from base other where other.phone=b.phone and other.client_key<>b.client_key)
 and not exists(select 1 from contact_billing.suppressions s where s.phone=b.phone)
 and not exists(select 1 from contact_billing.jobs j where j.id is distinct from p_ignore_job and (j.client_key=b.client_key or j.phone=b.phone)
   and (j.state in ('queued','processing','sending','uncertain') or (j.state='sent' and j.sent_at>now()-make_interval(days=>greatest(1,p_cooldown)))
     or (j.state in ('cancelled','failed') and j.created_at>now()-interval '1 hour')))
 and not exists(select 1 from contact_attendance.cycles c where c.closed_at is null
   and contact_billing.phone(split_part(c.remote_jid,'@',1))=b.phone
   and c.id is distinct from (select j.cycle_id from contact_billing.jobs j where j.id=p_ignore_job)
   -- An unanswered automated opening may be revisited after the global cooldown.
   -- Any inbound response, human assignment or completed AI handoff blocks a new approach.
   and not (c.status='ai' and c.assigned_to is null and c.ai_finished_at is null
     and exists(select 1 from contact_billing.jobs old where old.cycle_id=c.id and old.state='sent')
     and not exists(select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id
       where l.cycle_id=c.id and m.key->>'fromMe'='false')))
 ) select * from eligible order by due_date,client_key
$$;

create function contact_billing.admin(p_operation text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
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
 select jsonb_build_object('running',cfg.running,'next_at',cfg.next_at,'batch_size',3,'batch_count',cfg.batch_count,'interval_minutes',gap,'cooldown_days',cooldown,
 'numbers',(select coalesce(jsonb_agg(jsonb_build_object('name',i.name,'display_name',coalesce(d.display_name,i.name),'state',i."connectionStatus",'agent_name',a.config->>'name',
   'agent_id',a.id,'enabled',coalesce(n.enabled,false),'agent_enabled',a.config->>'billingEnabled'='true','in_hours',contact_billing.in_hours(a.config,now())) order by i.name),'[]'::jsonb)
   from evolution."Instance" i join contact_attendance.agent_bindings b on b.instance_id=i.id and b.enabled
   join public.contact_ai_agents a on a.id=b.agent_id and a.config->>'category'='Cobrança'
   left join contact_billing.numbers n on n.instance_id=i.id left join contact_attendance.number_display_names d on d.instance_id=i.id),
 'total_eligible',(select count(*) from contact_billing.candidates(cooldown)),
 'preview',(select coalesce(jsonb_agg(to_jsonb(c)-'client_key'),'[]'::jsonb) from (select * from contact_billing.candidates(cooldown) limit 100) c),
 'history',(select coalesce(jsonb_agg(h),'[]'::jsonb) from (select j.id,j.created_at,j.sent_at,j.state,j.error_code,j.kind,j.phone,s.customer_name,s.contract_number,i.name instance_name,j.due_date,j.amount
   from contact_billing.jobs j join public.sales s on s.id=j.sale_id left join evolution."Instance" i on i.id=j.instance_id order by j.created_at desc limit 30) h)) into result;
 return result;
end$$;
grant usage on schema contact_billing to authenticated;
revoke all on function contact_billing.admin(text,jsonb) from public,anon;
grant execute on function contact_billing.admin(text,jsonb) to authenticated;
create function public.contact_billing_admin(p_operation text default 'snapshot',p_data jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$select contact_billing.admin(p_operation,p_data)$$;
revoke all on function public.contact_billing_admin(text,jsonb) from public,anon;
grant execute on function public.contact_billing_admin(text,jsonb) to authenticated;

create function contact_billing.dispatch() returns integer language plpgsql security definer set search_path='' as $$
declare ctl contact_billing.control; n record; c record; next_n text; token text; gap integer; cooldown integer;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('contact-billing-dispatch',0)) then return 0; end if;
 update contact_billing.jobs set state=case when state='sending' then 'uncertain' else 'failed' end,
   error_code='worker_timeout',updated_at=now() where state in ('queued','processing','sending') and expires_at<now();
 select * into ctl from contact_billing.control where id for update;
 if not ctl.running or ctl.next_at>now() or exists(select 1 from contact_billing.jobs where state in ('queued','processing','sending')) then return 0; end if;
 select coalesce(max(contact_attendance.ai_number(config->>'billingInterval',20,1,1440)),20),
 coalesce(max(contact_attendance.ai_number(config->>'billingCooldown',3,1,365)),3) into gap,cooldown from contact_billing.pool(false);
 if ctl.batch_count<3 then select instance_id into next_n from contact_billing.pool() where instance_id=ctl.last_instance; end if;
 if next_n is null then
   select instance_id into next_n from contact_billing.pool() order by (instance_id>coalesce(ctl.last_instance,'')) desc,instance_id limit 1;
 end if;
 if next_n is null then return 0; end if;
 select * into n from contact_billing.pool() where instance_id=next_n;
 select * into c from contact_billing.candidates(cooldown) limit 1;
 if not found then return 0; end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into contact_billing.jobs(instance_id,agent_id,sale_id,installment_id,client_key,phone,kind,due_date,amount,token_hash)
 values(n.instance_id,n.agent_id,c.sale_id,c.installment_id,c.client_key,c.phone,c.kind,c.due_date,c.amount,extensions.digest(token,'sha256'));
 update contact_billing.control set next_at=now()+make_interval(mins=>gap),updated_at=now() where id;
 perform net.http_post(url:='https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/agents/billing/dispatch',body:=jsonb_build_object('token',token),timeout_milliseconds:=120000);
 return 1;
end$$;

create function contact_billing.job(p_token text,p_operation text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j contact_billing.jobs; c record; n record; cooldown integer; cid uuid; ctl contact_billing.control;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
 select * into j from contact_billing.jobs where token_hash=extensions.digest(p_token,'sha256') for update;
 if not found then return jsonb_build_object('ok',false); end if;
 if p_operation in ('start','prepare') then
   if j.expires_at<now() or j.state<>(case when p_operation='start' then 'queued' else 'processing' end) then return jsonb_build_object('ok',false); end if;
   select * into n from contact_billing.pool() where instance_id=j.instance_id and agent_id=j.agent_id;
   if not found or not exists(select 1 from contact_billing.control where id and running) then
     update contact_billing.jobs set state='cancelled',error_code='automation_paused',updated_at=now() where id=j.id;return jsonb_build_object('ok',false);end if;
   select coalesce(max(contact_attendance.ai_number(config->>'billingCooldown',3,1,365)),3) into cooldown from contact_billing.pool(false);
   select * into c from contact_billing.candidates(cooldown,j.id) where installment_id=j.installment_id and client_key=j.client_key and phone=j.phone and due_date=j.due_date and amount=j.amount;
   if not found then update contact_billing.jobs set state='cancelled',error_code='financial_or_contact_changed',updated_at=now() where id=j.id;return jsonb_build_object('ok',false);end if;
   if p_operation='start' then
     update contact_billing.jobs set state='processing',updated_at=now() where id=j.id;
     return jsonb_build_object('ok',true,'instance',n.instance_name,'jid',j.phone||'@s.whatsapp.net','kind',j.kind,'customer_name',c.customer_name,
       'contract',c.contract_number,'invoice',c.invoice_no,'due_date',j.due_date,'amount',j.amount,'agent',n.config);
   end if;
   if nullif(btrim(p_data->>'message'),'') is null or length(p_data->>'message')>4000 then raise exception 'Mensagem inválida.'; end if;
   perform pg_advisory_xact_lock(hashtextextended(j.instance_id||':'||j.phone||'@s.whatsapp.net',0));
   update contact_attendance.cycles c0 set closed_at=now()
     where c0.closed_at is null and c0.remote_jid=j.phone||'@s.whatsapp.net' and c0.status='ai'
     and c0.assigned_to is null and c0.ai_finished_at is null
     and exists(select 1 from contact_billing.jobs old where old.cycle_id=c0.id and old.state='sent')
     and not exists(select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id where l.cycle_id=c0.id and m.key->>'fromMe'='false');
   if exists(select 1 from contact_attendance.cycles where instance_id=j.instance_id and remote_jid=j.phone||'@s.whatsapp.net' and closed_at is null) then
     update contact_billing.jobs set state='cancelled',error_code='conversation_opened',updated_at=now() where id=j.id;return jsonb_build_object('ok',false);end if;
   insert into contact_attendance.cycles(instance_id,remote_jid,status,opened_at) values(j.instance_id,j.phone||'@s.whatsapp.net','ai',now()) returning id into cid;
   update contact_billing.jobs set state='sending',cycle_id=cid,message=p_data->>'message',updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
 elsif p_operation='sent' and j.state in ('sending','uncertain') then
   if coalesce(p_data->>'messageId','') !~ '^[A-Za-z0-9_-]{1,200}$' then return jsonb_build_object('ok',false); end if;
   update contact_billing.jobs set state='sent',sent_message_id=p_data->>'messageId',sent_at=now(),updated_at=now(),error_code=null where id=j.id;
   select * into ctl from contact_billing.control where id for update;
   update contact_billing.control set last_instance=j.instance_id,batch_count=case when ctl.last_instance=j.instance_id and ctl.batch_count<3 then ctl.batch_count+1 else 1 end,updated_at=now() where id;
   insert into contact_attendance.internal_notes(cycle_id,body) values(j.cycle_id,'Cobrança automática iniciada. Fatura mais antiga selecionada no financeiro; envio confirmado pelo WhatsApp.');
   return jsonb_build_object('ok',true);
 elsif p_operation='fail' and j.state in ('queued','processing','sending') then
   update contact_billing.jobs set state=case when j.state='sending' then 'uncertain' else 'failed' end,
     error_code=case when j.state='sending' then 'send_uncertain' else 'pre_send_failed' end,updated_at=now() where id=j.id;
   if j.cycle_id is not null then
     update contact_attendance.cycles set status='waiting',ai_finished_at=now() where id=j.cycle_id and assigned_to is null and closed_at is null;
     insert into contact_attendance.internal_notes(cycle_id,body) values(j.cycle_id,'Cobrança sem confirmação de envio. Confira o histórico antes de qualquer nova tentativa.');
   end if;
   return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('ok',false);
end$$;
create function public.contact_billing_job(p_token text,p_operation text,p_data jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$select contact_billing.job(p_token,p_operation,p_data)$$;
-- Token-scoped worker capability, matching the existing attendance job protocol.
grant usage on schema contact_billing to anon;
revoke all on function contact_billing.job(text,text,jsonb) from public;
grant execute on function contact_billing.job(text,text,jsonb) to anon,authenticated;
revoke all on function public.contact_billing_job(text,text,jsonb) from public;
grant execute on function public.contact_billing_job(text,text,jsonb) to anon,authenticated;
revoke all on function contact_billing.phone(text),contact_billing.in_hours(jsonb,timestamptz),contact_billing.pool(boolean),contact_billing.candidates(integer,uuid),contact_billing.dispatch() from public,anon,authenticated;

create function contact_billing.capture_optout() returns trigger language plpgsql security definer set search_path='' as $$
declare m record; body text; phone text;
begin
 select key,message into m from evolution."Message" where id=new.message_id;
 if m.key->>'fromMe'='false' then
   body:=lower(coalesce(m.message->>'conversation',m.message->'extendedTextMessage'->>'text',''));
   phone:=contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1));
   if phone is not null and body ~ '(n[aã]o (me )?(mande|envie|quero receber|entre em contato)|pare de (mandar|enviar|cobrar)|n[uú]mero errado|remova meu|^\s*(stop|parar)\s*$)' then
     insert into contact_billing.suppressions values(phone,'Pedido de interrupção ou número errado',now()) on conflict(phone) do nothing;
   end if;
 end if;
 return new;
end$$;
revoke all on function contact_billing.capture_optout() from public,anon,authenticated;
create trigger billing_capture_optout after insert on contact_attendance.message_links for each row execute function contact_billing.capture_optout();
select cron.schedule('contact-billing-automatic','* * * * *','select contact_billing.dispatch()');
notify pgrst,'reload schema';
