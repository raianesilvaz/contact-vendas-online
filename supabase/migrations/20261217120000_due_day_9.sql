-- Vencimento dia 9 liberado para vendas e campanhas.
alter table public.sales drop constraint sales_due_day_check;
alter table public.sales add constraint sales_due_day_check
  check (due_day = any (array[5,9,10,15,20,25]::smallint[]));

alter table public.campaigns drop constraint campaigns_due_day_check;
alter table public.campaigns add constraint campaigns_due_day_check
  check (due_day = any (array[5,9,10,15,20,25]));
