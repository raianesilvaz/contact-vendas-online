-- Independent, append-only financial import history. Does not replace the FPD workspace.
alter table public.finance_installments
  add column if not exists paid_on date,
  add column if not exists payment_source text,
  add column if not exists fpd_payment_details jsonb;

create table public.finance_fpd_imports (
  id uuid primary key,
  file_name text not null,
  input_hash text not null,
  imported_by uuid not null references auth.users(id),
  imported_at timestamptz not null default now(),
  result jsonb not null
);
alter table public.finance_fpd_imports enable row level security;
revoke all on public.finance_fpd_imports from anon, authenticated;
grant select, insert on public.finance_fpd_imports to authenticated;
create policy finance_fpd_imports_read on public.finance_fpd_imports for select to authenticated
  using (private.current_user_role() in ('admin'::public.user_role,'financeiro'::public.user_role));
create policy finance_fpd_imports_insert on public.finance_fpd_imports for insert to authenticated
  with check (imported_by=(select auth.uid()) and private.current_user_role() in ('admin'::public.user_role,'financeiro'::public.user_role));

create function public.finance_import_fpd_payments(
  p_file_name text, p_records jsonb, p_apply boolean default false, p_request_id uuid default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  r record; v record; v_matches integer; v_action text; v_situation text;
  v_rows jsonb:='[]'::jsonb; v_counts jsonb; v_result jsonb; v_previous record;
  v_hash text; v_updated integer:=0;
begin
  if auth.uid() is null or coalesce(private.current_user_role() in ('admin'::public.user_role,'financeiro'::public.user_role),false) is not true then
    raise exception 'Somente administradores e financeiro podem importar pagamentos.' using errcode='42501';
  end if;
  if p_apply is null or p_file_name is null or char_length(btrim(p_file_name)) not between 1 and 255
    or jsonb_typeof(p_records) is distinct from 'array' then raise exception 'Arquivo inválido.'; end if;
  if jsonb_array_length(p_records) not between 1 and 10000 then raise exception 'Importe de 1 a 10.000 linhas.'; end if;
  if exists(select 1 from jsonb_to_recordset(p_records) as x(contract_number text,invoice_no integer)
    where x.contract_number is null or x.contract_number !~ '^[0-9]{1,100}$' or x.invoice_no is null or x.invoice_no not between 1 and 4)
    then raise exception 'Contrato ou fatura inválidos.'; end if;
  if exists(select 1 from jsonb_to_recordset(p_records) as x(contract_number text,invoice_no integer)
    group by coalesce(nullif(ltrim(x.contract_number,'0'),''),'0'),x.invoice_no having count(*)>1)
    then raise exception 'Contrato e fatura duplicados no arquivo.'; end if;
  if exists(select 1 from jsonb_to_recordset(p_records) as x(payment_date text,due_date text)
    where (x.payment_date is not null and x.payment_date !~ '^\d{4}-\d{2}-\d{2}$')
      or (x.due_date is not null and x.due_date !~ '^\d{4}-\d{2}-\d{2}$'))
    then raise exception 'Datas devem estar no formato AAAA-MM-DD.'; end if;
  v_hash:=md5(p_records::text);
  if p_apply then
    if p_request_id is null then raise exception 'Identificador da importação obrigatório.'; end if;
    perform pg_advisory_xact_lock(hashtextextended('contact-finance-fpd-payments',0));
    select * into v_previous from public.finance_fpd_imports where id=p_request_id;
    if found then
      if v_previous.input_hash<>v_hash or v_previous.file_name<>btrim(p_file_name) then raise exception 'Solicitação já usada para outro conteúdo.'; end if;
      return v_previous.result;
    end if;
  end if;
  for r in select coalesce(nullif(ltrim(x.contract_number,'0'),''),'0') as contract_number,
    x.invoice_no,x.due_date,x.payment_date,x.collection_situation,x.days_open,x.follow_up,x.expected_updated_at
    from jsonb_to_recordset(p_records) as x(contract_number text,invoice_no integer,due_date date,payment_date date,
      collection_situation text,days_open integer,follow_up text,expected_updated_at timestamptz)
  loop
    if r.payment_date is not null and (r.payment_date<'1990-01-01'::date or r.payment_date>(now() at time zone 'America/Sao_Paulo')::date) then
      raise exception 'Data de pagamento inválida no contrato %.',r.contract_number;
    end if;
    select fi.*,null::text as customer_name into v from public.finance_installments fi where false;
    select count(*) into v_matches from public.finance_installments fi
      join public.finance_accounts fa on fa.id=fi.account_id
      join public.sales s on s.id=fa.sale_id join public.operators o on o.id=s.operator_id
      where coalesce(nullif(ltrim(regexp_replace(s.contract_number,'[^0-9]','','g'),'0'),''),'0')=r.contract_number
        and fi.cycle='original' and fi.installment_no=r.invoice_no and lower(o.name)='claro';
    if v_matches=0 then v_action:='unmatched';
    elsif v_matches>1 then v_action:='ambiguous';
    else
      select fi.*,s.customer_name into v from public.finance_installments fi
        join public.finance_accounts fa on fa.id=fi.account_id
        join public.sales s on s.id=fa.sale_id join public.operators o on o.id=s.operator_id
        where coalesce(nullif(ltrim(regexp_replace(s.contract_number,'[^0-9]','','g'),'0'),''),'0')=r.contract_number
          and fi.cycle='original' and fi.installment_no=r.invoice_no and lower(o.name)='claro'
        for update of fi;
      v_situation:=upper(btrim(coalesce(r.collection_situation,'')));
      if v.status='pago' then v_action:='already_paid';
      elsif r.payment_date is null or v_situation not in ('PAGAMENTO NORMAL','PAGAMENTO COM MULTA','PAGO EM EXTRATO FUTURO') then v_action:='no_payment';
      elsif p_apply and (r.expected_updated_at is null or r.expected_updated_at<>v.updated_at) then v_action:='changed';
      else
        v_action:='ready';
        if p_apply then
          update public.finance_installments set status='pago',paid_on=r.payment_date,payment_source='claro_fpd',
            fpd_payment_details=jsonb_build_object('file_name',btrim(p_file_name),'import_id',p_request_id,'imported_at',now(),
              'due_date',r.due_date,'situation',r.collection_situation,'days_open',r.days_open,'follow_up',r.follow_up)
            where id=v.id and status<>'pago';
          v_updated:=v_updated+1;v_action:='updated';
          -- Keep renegotiated accounts and manual notes intact.
          update public.finance_accounts fa set status='concluido'
            where fa.id=v.account_id and fa.status<>'renegociacao' and fa.status<>'concluido'
              and (select count(*) from public.finance_installments f where f.account_id=fa.id and f.cycle='original' and f.status='pago')=4;
        end if;
      end if;
    end if;
    v_rows:=v_rows||jsonb_build_array(jsonb_build_object('contract_number',r.contract_number,'invoice_no',r.invoice_no,
      'due_date',r.due_date,'payment_date',r.payment_date,'situation',r.collection_situation,'action',v_action,
      'customer_name',case when v_matches=1 then v.customer_name end,
      'current_status',case when v_matches=1 then v.status end,
      'current_due_date',case when v_matches=1 then v.due_date end,
      'due_mismatch',case when v_matches=1 then r.due_date is distinct from v.due_date else false end,
      'updated_at',case when v_matches=1 then v.updated_at end));
  end loop;
  select jsonb_object_agg(action,n) into v_counts from (select x->>'action' action,count(*) n from jsonb_array_elements(v_rows) x group by 1) c;
  v_result:=jsonb_build_object('total',jsonb_array_length(p_records),'counts',coalesce(v_counts,'{}'::jsonb),'rows',v_rows,'applied',p_apply);
  if p_apply then insert into public.finance_fpd_imports(id,file_name,input_hash,imported_by,result)
    values(p_request_id,btrim(p_file_name),v_hash,auth.uid(),v_result); end if;
  return v_result;
end;
$$;
revoke all on function public.finance_import_fpd_payments(text,jsonb,boolean,uuid) from public,anon;
grant execute on function public.finance_import_fpd_payments(text,jsonb,boolean,uuid) to authenticated;
