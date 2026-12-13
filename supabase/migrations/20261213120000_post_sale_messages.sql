-- Pós-venda: 3 mensagens automáticas por venda (contrato fechado, aviso 2h antes da instalação, boas-vindas ao conectar),
-- enviadas pelos números vinculados a um agente da categoria "Pós-venda".
-- Começa desligado: nada é enviado até a primeira ativação no agente. Na ativação, as vendas que já existem
-- entram como "baseline" e não recebem mensagens (só mudanças de agendamento posteriores geram envio).
-- Cada (venda, tipo, agendamento) é enviado no máximo uma vez; trocar status não reenvia.
-- Números de pós-venda não abrem conversa em Atendimentos.
create schema contact_post_sale;
revoke all on schema contact_post_sale from public,anon,authenticated;

create table contact_post_sale.control(
 id boolean primary key default true check(id),
 activated_at timestamptz
);
insert into contact_post_sale.control(id) values(true);

create table contact_post_sale.sends(
 id uuid primary key default gen_random_uuid(),
 sale_id uuid not null references public.sales(id) on delete cascade,
 kind text not null check(kind in ('contract','install_reminder','welcome')),
 schedule_key text not null,
 instance_id text,
 agent_id uuid references public.contact_ai_agents(id),
 phone text,
 token_hash bytea unique,
 state text not null check(state in ('baseline','queued','processing','sending','sent','cancelled','failed','uncertain')),
 message text,
 sent_message_id text,
 error_code text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 expires_at timestamptz,
 sent_at timestamptz
);
create unique index post_sale_one_active on contact_post_sale.sends((true)) where state in ('queued','processing','sending');
create unique index post_sale_once on contact_post_sale.sends(sale_id,kind,schedule_key)
 where state in ('baseline','queued','processing','sending','sent','uncertain');
create index post_sale_history on contact_post_sale.sends(created_at desc) where state<>'baseline';
create index post_sale_instance on contact_post_sale.sends(instance_id,created_at desc);
alter table contact_post_sale.control enable row level security;
alter table contact_post_sale.sends enable row level security;
revoke all on all tables in schema contact_post_sale from public,anon,authenticated;

-- Chave do agendamento: mudou data ou horário, é um agendamento novo (mensagens 1 e 2 voltam a valer).
create function contact_post_sale.skey(p_date date,p_start time,p_end time) returns text
language sql immutable set search_path='' as $$
 select p_date::text||' '||p_start::text||'-'||coalesce(p_end::text,'')
$$;

create function contact_post_sale.in_hours(p_config jsonb,p_at timestamptz) returns boolean
language sql stable set search_path='' as $$
 select contact_billing.in_hours(jsonb_build_object(
  'start',coalesce(nullif(p_config->>'postSaleStart',''),'06:00'),
  'end',coalesce(nullif(p_config->>'postSaleEnd',''),'18:00'),
  'billingDays','["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"]'::jsonb),p_at)
$$;

-- Modo de teste: com "Telefones de teste" preenchido no agente, só esses telefones recebem.
create function contact_post_sale.allowed(p_config jsonb,p_phone text) returns boolean
language sql immutable set search_path='' as $$
 select case when coalesce(btrim(p_config->>'postSaleTestPhones'),'')='' then true
  else p_phone in (select contact_billing.phone(x) from regexp_split_to_table(p_config->>'postSaleTestPhones','[,;\s]+') x) end
$$;

create function contact_post_sale.pool(p_available boolean default true)
returns table(instance_id text,instance_name text,agent_id uuid,config jsonb)
language sql stable set search_path='' as $$
 select i.id,i.name,a.id,a.config from evolution."Instance" i
 join contact_attendance.agent_bindings b on b.instance_id=i.id and b.enabled
 join public.contact_ai_agents a on a.id=b.agent_id and a.deleted_at is null
 where a.config->>'category'='Pós-venda' and a.config->>'postSaleEnabled'='true'
 and (not p_available or (i."connectionStatus"='open' and contact_post_sale.in_hours(a.config,now())))
 order by i.id
$$;

create function contact_post_sale.candidates(p_ignore uuid default null)
returns table(sale_id uuid,kind text,schedule_key text,phone text,customer_name text,contract_number text,
              operator_name text,plan_name text,install_date date,install_start time,install_end time)
language sql stable set search_path='' as $$
 with s as (
  select s.id,s.status::text st,coalesce(contact_billing.phone(s.phone_1),contact_billing.phone(s.phone_2)) phone,
   s.customer_name,nullif(btrim(s.contract_number),'') contract_number,o.name operator_name,s.plan_name,
   s.scheduled_installation_date d,s.scheduled_installation_start t0,s.scheduled_installation_end t1,
   contact_post_sale.skey(s.scheduled_installation_date,s.scheduled_installation_start,s.scheduled_installation_end) skey,
   (s.scheduled_installation_date+s.scheduled_installation_start) at time zone 'America/Sao_Paulo' starts_at
  from public.sales s left join public.operators o on o.id=s.operator_id
  where s.status::text not in ('cancelada','reprovada')
 ), k as (
  select s.*,'contract'::text kind,s.skey k from s
   where s.contract_number is not null and s.d is not null and s.t0 is not null and s.starts_at>now() and s.st<>'conectado'
  union all
  select s.*,'install_reminder',s.skey from s
   where s.contract_number is not null and s.d is not null and s.t0 is not null
   and now()>=s.starts_at-interval '2 hours' and now()<s.starts_at and s.st<>'conectado'
  union all
  select s.*,'welcome','welcome' from s where s.st='conectado'
 )
 select k.id,k.kind,k.k,k.phone,k.customer_name,k.contract_number,k.operator_name,k.plan_name,k.d,k.t0,k.t1 from k
 where k.phone is not null
 and not exists(select 1 from contact_billing.suppressions x where x.phone=k.phone)
 and not exists(select 1 from contact_post_sale.sends j where j.sale_id=k.id and j.kind=k.kind and j.schedule_key=k.k
   and j.id is distinct from p_ignore and j.state in ('baseline','queued','processing','sending','sent','uncertain'))
 and (select count(*) from contact_post_sale.sends j where j.sale_id=k.id and j.kind=k.kind and j.schedule_key=k.k
   and j.state in ('failed','cancelled'))<3
 and not exists(select 1 from contact_post_sale.sends j where j.sale_id=k.id and j.kind=k.kind and j.schedule_key=k.k
   and j.state in ('failed','cancelled') and j.updated_at>now()-interval '15 minutes')
 order by case k.kind when 'install_reminder' then 0 when 'contract' then 1 else 2 end,k.d nulls last,k.t0 nulls last,k.id
$$;

-- Primeira ativação: tudo o que já existe vira baseline e não é enviado.
create function contact_post_sale.activate() returns void language plpgsql security definer set search_path='' as $$
declare ctl contact_post_sale.control;
begin
 select * into ctl from contact_post_sale.control where id for update;
 if ctl.activated_at is not null then return; end if;
 insert into contact_post_sale.sends(sale_id,kind,schedule_key,state)
 select s.id,k.kind,
  case when k.kind='welcome' then 'welcome'
   else contact_post_sale.skey(s.scheduled_installation_date,s.scheduled_installation_start,s.scheduled_installation_end) end,
  'baseline'
 from public.sales s cross join (values('contract'),('install_reminder'),('welcome')) k(kind)
 where (k.kind='welcome' and s.status::text='conectado')
  or (k.kind<>'welcome' and s.scheduled_installation_date is not null and s.scheduled_installation_start is not null)
 on conflict do nothing;
 update contact_post_sale.control set activated_at=now() where id;
end$$;

create function contact_post_sale.dispatch() returns integer language plpgsql security definer set search_path='' as $$
declare n record; c record; token text; gap integer;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('contact-post-sale-dispatch',0)) then return 0; end if;
 update contact_post_sale.sends set state=case when state='sending' then 'uncertain' else 'failed' end,
   error_code='worker_timeout',updated_at=now() where state in ('queued','processing','sending') and expires_at<now();
 if not exists(select 1 from contact_post_sale.control where id and activated_at is not null) then return 0; end if;
 if exists(select 1 from contact_post_sale.sends where state in ('queued','processing','sending')) then return 0; end if;
 select coalesce(max(contact_attendance.ai_number(config->>'postSaleInterval',2,1,1440)),2) into gap from contact_post_sale.pool(false);
 select p.* into n from contact_post_sale.pool() p
   left join lateral (select max(j.created_at) at from contact_post_sale.sends j where j.instance_id=p.instance_id) l on true
  where l.at is null or l.at<=now()-make_interval(mins=>gap)+interval '30 seconds'
  order by l.at nulls first,p.instance_id limit 1;
 if not found then return 0; end if;
 select * into c from contact_post_sale.candidates() x where contact_post_sale.allowed(n.config,x.phone) limit 1;
 if not found then return 0; end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into contact_post_sale.sends(sale_id,kind,schedule_key,instance_id,agent_id,phone,token_hash,state,expires_at)
 values(c.sale_id,c.kind,c.schedule_key,n.instance_id,n.agent_id,c.phone,extensions.digest(token,'sha256'),'queued',now()+interval '5 minutes');
 perform net.http_post(url:='https://contact-vendas-online.raianesilvaazevedo.workers.dev/api/agents/post-sale/dispatch',
   body:=jsonb_build_object('token',token),timeout_milliseconds:=120000);
 return 1;
end$$;

create function contact_post_sale.job(p_token text,p_operation text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j contact_post_sale.sends; c record; n record;
begin
 if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return jsonb_build_object('ok',false); end if;
 select * into j from contact_post_sale.sends where token_hash=extensions.digest(p_token,'sha256') for update;
 if not found then return jsonb_build_object('ok',false); end if;
 if p_operation in ('start','prepare') then
   if j.expires_at<now() or j.state<>(case when p_operation='start' then 'queued' else 'processing' end) then return jsonb_build_object('ok',false); end if;
   select * into n from contact_post_sale.pool() where instance_id=j.instance_id and agent_id=j.agent_id;
   if not found then
     update contact_post_sale.sends set state='cancelled',error_code='automation_paused',updated_at=now() where id=j.id;
     return jsonb_build_object('ok',false);
   end if;
   select * into c from contact_post_sale.candidates(j.id)
    where sale_id=j.sale_id and kind=j.kind and schedule_key=j.schedule_key and phone=j.phone
      and contact_post_sale.allowed(n.config,phone);
   if not found then
     update contact_post_sale.sends set state='cancelled',error_code='sale_changed',updated_at=now() where id=j.id;
     return jsonb_build_object('ok',false);
   end if;
   if p_operation='start' then
     update contact_post_sale.sends set state='processing',updated_at=now() where id=j.id;
     return jsonb_build_object('ok',true,'instance',n.instance_name,'jid',j.phone||'@s.whatsapp.net','kind',j.kind,
       'customer_name',c.customer_name,'contract',c.contract_number,'operator',c.operator_name,'plan',c.plan_name,
       'install_date',c.install_date,'install_start',c.install_start,'install_end',c.install_end,'agent',n.config);
   end if;
   if nullif(btrim(p_data->>'message'),'') is null or length(p_data->>'message')>4000 then raise exception 'Mensagem inválida.'; end if;
   update contact_post_sale.sends set state='sending',message=p_data->>'message',updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
 elsif p_operation='sent' and j.state in ('sending','uncertain') then
   if coalesce(p_data->>'messageId','') !~ '^[A-Za-z0-9_-]{1,200}$' then return jsonb_build_object('ok',false); end if;
   update contact_post_sale.sends set state='sent',sent_message_id=p_data->>'messageId',sent_at=now(),updated_at=now(),error_code=null where id=j.id;
   return jsonb_build_object('ok',true);
 elsif p_operation='fail' and j.state in ('queued','processing','sending') then
   update contact_post_sale.sends set state=case when j.state='sending' then 'uncertain' else 'failed' end,
     error_code=case when j.state='sending' then 'send_uncertain'
       when coalesce(p_data->>'reason','') ~ '^[a-z_]{1,40}$' then p_data->>'reason' else 'pre_send_failed' end,
     updated_at=now() where id=j.id;
   return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('ok',false);
end$$;

-- Tela do agente (somente admin): salvar o agente e ver números, fila e histórico.
create function contact_post_sale.agent_settings(p_operation text,p_agent uuid,p_config jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_existing public.contact_ai_agents; v_active boolean;
begin
 if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.role='admin') then
   raise exception 'Acesso exclusivo do administrador.' using errcode='42501'; end if;
 if p_agent is null then raise exception 'Agente inválido.'; end if;
 if p_operation='save' then
   if jsonb_typeof(p_config) is distinct from 'object' or p_config->>'category' is distinct from 'Pós-venda'
      or nullif(btrim(p_config->>'name'),'') is null then raise exception 'Configuração de pós-venda inválida.'; end if;
   perform pg_advisory_xact_lock(hashtextextended('contact-post-sale-dispatch',0));
   select * into v_existing from public.contact_ai_agents where id=p_agent for update;
   if found and v_existing.deleted_at is not null then raise exception 'Este agente foi excluído. Recarregue a página.'; end if;
   insert into public.contact_ai_agents(id,config,updated_at) values(p_agent,p_config||jsonb_build_object('id',p_agent),now())
    on conflict(id) do update set config=excluded.config,updated_at=excluded.updated_at;
   if p_config->>'postSaleEnabled'='true' then perform contact_post_sale.activate(); end if;
 elsif p_operation<>'snapshot' then raise exception 'Operação inválida.'; end if;
 v_active:=exists(select 1 from contact_post_sale.control where id and activated_at is not null);
 return jsonb_build_object('ok',true,
  'activated_at',(select activated_at from contact_post_sale.control where id),
  'numbers',(select coalesce(jsonb_agg(jsonb_build_object('name',i.name,'display_name',coalesce(d.display_name,i.name),
      'state',i."connectionStatus",'last_send_at',(select max(j.created_at) from contact_post_sale.sends j where j.instance_id=i.id)) order by i.name),'[]'::jsonb)
    from evolution."Instance" i join contact_attendance.agent_bindings b on b.instance_id=i.id and b.agent_id=p_agent and b.enabled
    left join contact_attendance.number_display_names d on d.instance_id=i.id),
  'pending',case when v_active then (select count(*) from contact_post_sale.candidates()) else 0 end,
  'preview',case when v_active then (select coalesce(jsonb_agg(jsonb_build_object('kind',c.kind,'customer_name',c.customer_name,
      'install_date',c.install_date,'install_start',c.install_start)),'[]'::jsonb)
    from (select * from contact_post_sale.candidates() limit 20) c) else '[]'::jsonb end,
  'history',(select coalesce(jsonb_agg(h),'[]'::jsonb) from (
    select j.created_at,j.sent_at,j.state,j.error_code,j.kind,s.customer_name,s.contract_number,coalesce(d.display_name,i.name) number
    from contact_post_sale.sends j join public.sales s on s.id=j.sale_id
    left join evolution."Instance" i on i.id=j.instance_id left join contact_attendance.number_display_names d on d.instance_id=j.instance_id
    where j.state<>'baseline' order by j.created_at desc limit 30) h));
end$$;

-- Permissões: funções internas fechadas; tela só via agent_settings (admin); Worker só com token do envio.
revoke all on function contact_post_sale.skey(date,time,time),contact_post_sale.in_hours(jsonb,timestamptz),contact_post_sale.allowed(jsonb,text),
 contact_post_sale.pool(boolean),contact_post_sale.candidates(uuid),contact_post_sale.activate(),contact_post_sale.dispatch()
 from public,anon,authenticated;
grant usage on schema contact_post_sale to anon,authenticated;
revoke all on function contact_post_sale.agent_settings(text,uuid,jsonb) from public,anon;
grant execute on function contact_post_sale.agent_settings(text,uuid,jsonb) to authenticated;
create function public.contact_post_sale_agent_settings(p_operation text,p_agent uuid,p_config jsonb default null) returns jsonb
language sql security invoker set search_path='' as $$select contact_post_sale.agent_settings(p_operation,p_agent,p_config)$$;
revoke all on function public.contact_post_sale_agent_settings(text,uuid,jsonb) from public,anon;
grant execute on function public.contact_post_sale_agent_settings(text,uuid,jsonb) to authenticated;
revoke all on function contact_post_sale.job(text,text,jsonb) from public;
grant execute on function contact_post_sale.job(text,text,jsonb) to anon,authenticated;
create function public.contact_post_sale_job(p_token text,p_operation text,p_data jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$select contact_post_sale.job(p_token,p_operation,p_data)$$;
revoke all on function public.contact_post_sale_job(text,text,jsonb) from public;
grant execute on function public.contact_post_sale_job(text,text,jsonb) to anon,authenticated;

-- Número de pós-venda não abre conversa em Atendimentos (só envia).
create or replace function contact_attendance.ingest(p_instance text,p_jid text,p_message text,p_at timestamptz,p_incoming boolean)
returns uuid language plpgsql set search_path='' as $$
declare v_id uuid; v_closed timestamptz;
begin
 if p_instance is null or p_message is null or p_at is null or p_jid is null or p_jid !~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$' then return null; end if;
 if exists(select 1 from contact_attendance.agent_bindings b join public.contact_ai_agents a on a.id=b.agent_id
   where b.instance_id=p_instance and b.enabled and a.deleted_at is null and a.config->>'category'='Pós-venda') then return null; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_instance||':'||p_jid,0));
 select cycle_id into v_id from contact_attendance.message_links where instance_id=p_instance and message_id=p_message;
 if found then return v_id; end if;
 -- Historical messages belong to the corresponding closed cycle, never reopen it.
 select id into v_id from contact_attendance.cycles where instance_id=p_instance and remote_jid=p_jid
 and closed_at is not null and p_at between opened_at and closed_at order by opened_at desc limit 1;
 if v_id is null then
   select max(closed_at) into v_closed from contact_attendance.cycles where instance_id=p_instance and remote_jid=p_jid;
   if p_at<=v_closed then return null; end if;
   select id into v_id from contact_attendance.cycles where instance_id=p_instance and remote_jid=p_jid and closed_at is null for update;
   if v_id is not null then
     -- A late history batch can predate the first message received after reconnect.
     update contact_attendance.cycles set opened_at=least(opened_at,p_at) where id=v_id;
   elsif p_incoming then
     insert into contact_attendance.cycles(instance_id,remote_jid,opened_at) values(p_instance,p_jid,p_at) returning id into v_id;
   else return null;
   end if;
 end if;
 insert into contact_attendance.message_links(instance_id,message_id,cycle_id,message_at) values(p_instance,p_message,v_id,p_at) on conflict do nothing;
 return v_id;
end $$;

-- Tela Números: permitir vincular agente de Pós-venda ao número.
do $mig$
declare
  v_def text := pg_get_functiondef('public.contact_number_agent'::regproc);
  v_old text := $o$config->>'category' in ('Vendas','Cobrança')$o$;
begin
  if position(v_old in v_def)=0 then raise exception 'public.contact_number_agent mudou; revisar esta migração'; end if;
  execute replace(v_def,v_old,$n$config->>'category' in ('Vendas','Cobrança','Pós-venda')$n$);
end
$mig$;

select cron.schedule('contact-post-sale','* * * * *','select contact_post_sale.dispatch()');
notify pgrst,'reload schema';
