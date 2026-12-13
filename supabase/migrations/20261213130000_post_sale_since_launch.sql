-- Pós-venda só para vendas cadastradas a partir de 13/12/2026 (horário de Brasília).
-- Vendas anteriores nunca entram, nem com mudança de data. Com isso a ativação não precisa mais
-- gravar "baseline" das vendas antigas: só registra o momento da ativação.
create or replace function contact_post_sale.candidates(p_ignore uuid default null)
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
  and s.created_at>=timestamptz '2026-12-13 00:00:00-03'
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

create or replace function contact_post_sale.activate() returns void language plpgsql security definer set search_path='' as $$
begin
 update contact_post_sale.control set activated_at=now() where id and activated_at is null;
end$$;
revoke all on function contact_post_sale.candidates(uuid),contact_post_sale.activate() from public,anon,authenticated;
notify pgrst,'reload schema';
