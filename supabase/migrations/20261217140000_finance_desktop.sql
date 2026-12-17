-- Financeiro Desktop: conta com as 2 primeiras faturas para vendas Desktop
-- instaladas a partir de 01/11/2026 (Claro continua com 4 faturas).
-- A cobrança automática (contact_billing.candidates) continua só para Claro.

-- Trava do Financeiro: aceita Claro e Desktop instalada a partir de 01/11/2026.
create or replace function public.validate_finance_account_eligibility()
returns trigger language plpgsql set search_path = '' as $$
declare
  sale_installation_date date;
  op_name text;
begin
  select s.installation_date, lower(trim(coalesce(o.name, '')))
    into sale_installation_date, op_name
    from public.sales s
    join public.operators o on o.id = s.operator_id
   where s.id = new.sale_id;

  if sale_installation_date is null
     or not (op_name = 'claro'
             or (op_name = 'desktop' and sale_installation_date >= date '2026-11-01')) then
    raise exception 'Somente vendas Claro, ou Desktop instaladas a partir de 01/11/2026, com data de instalação podem entrar no Financeiro.'
      using errcode = '23514';
  end if;

  new.installation_date := sale_installation_date;
  return new;
end $$;

create or replace function public.create_finance_account_for_connected_claro()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  op_name text;
  v_count integer;
  v_account_id uuid;
  month_start date;
  candidate_due date;
  first_month date;
begin
  select lower(trim(coalesce(o.name, ''))) into op_name
    from public.operators o where o.id = new.operator_id;

  if new.installation_date is null then return new; end if;
  if op_name = 'claro' then
    v_count := 4;
  elsif op_name = 'desktop' and new.installation_date >= date '2026-11-01' then
    v_count := 2;
  else
    return new;
  end if;

  insert into public.finance_accounts (sale_id, installation_date)
  values (new.id, new.installation_date)
  on conflict (sale_id) do update set installation_date = excluded.installation_date
  returning id into v_account_id;

  if not exists (select 1 from public.finance_installments fi
                  where fi.account_id = v_account_id and fi.cycle = 'original') then
    month_start := date_trunc('month', new.installation_date)::date;
    candidate_due := private.finance_due_date(month_start, new.due_day, 0);
    first_month := case when candidate_due >= new.installation_date then month_start
                        else (month_start + interval '1 month')::date end;

    insert into public.finance_installments (account_id, cycle, installment_no, due_date, amount, status)
    select v_account_id, 'original', n,
           private.finance_due_date(first_month, new.due_day, n - 1),
           case when new.has_promotion and n <= coalesce(new.promotion_months, 0) then new.value
                when new.has_promotion then coalesce(new.post_promo_value, new.value)
                else new.value end,
           case when n = 1 then 'pendente' else 'futuro' end
      from generate_series(1, v_count) as n;

    update public.finance_accounts fa
       set first_due_date = private.finance_due_date(first_month, new.due_day, 0),
           invoice_value = new.value,
           status = 'em_acompanhamento'
     where fa.id = v_account_id;
  end if;
  return new;
end $$;

-- Cria as contas das vendas Desktop já instaladas desde 01/11/2026.
-- Dispara o gatilho acima regravando a mesma data de instalação.
update public.sales s set installation_date = s.installation_date
  from public.operators o
 where o.id = s.operator_id and lower(trim(o.name)) = 'desktop'
   and s.installation_date >= date '2026-11-01'
   and not exists (select 1 from public.finance_accounts fa where fa.sale_id = s.id);
