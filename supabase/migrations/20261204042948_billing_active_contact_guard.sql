-- Match open conversations whose WhatsApp uses a LID instead of the registered phone.
create or replace function contact_billing.candidates(p_cooldown integer default 3,p_ignore_job uuid default null)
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
   and (contact_billing.phone(split_part(c.remote_jid,'@',1))=b.phone
     or exists(select 1 from contact_attendance.message_links alias_link join evolution."Message" alias_message on alias_message.id=alias_link.message_id
       where alias_link.cycle_id=c.id and contact_billing.phone(split_part(alias_message.key->>'remoteJidAlt','@',1))=b.phone))
   and c.id is distinct from (select j.cycle_id from contact_billing.jobs j where j.id=p_ignore_job)
   -- An unanswered automated opening may be revisited after the global cooldown.
   -- Any inbound response, human assignment or completed AI handoff blocks a new approach.
   and not (c.status='ai' and c.assigned_to is null and c.ai_finished_at is null
     and exists(select 1 from contact_billing.jobs old where old.cycle_id=c.id and old.state='sent')
     and not exists(select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id
       where l.cycle_id=c.id and m.key->>'fromMe'='false')))
 ) select * from eligible order by due_date,client_key
$$;
