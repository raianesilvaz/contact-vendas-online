-- Número oficial: quando a IA passa um pedido para análise de crédito, os dados vão também para a ficha do cliente
-- (igual à Evolution), para o "Cadastrar venda" abrir preenchido. O que o atendente já digitou na ficha é mantido.
create or replace function meta_attendance.handoff_details_to_contact()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_wa text; v_data jsonb;
begin
  if new.handoff_reason is distinct from 'pedido_para_analise_de_credito' or jsonb_typeof(new.handoff_details) <> 'object'
     or octet_length(new.handoff_details::text) >= 12000 then
    return new;
  end if;
  select ct.wa_id into v_wa from meta_attendance.contacts ct where ct.id = new.contact_id;
  if v_wa is null then return new; end if;
  select coalesce(jsonb_object_agg(k, to_jsonb(btrim(v #>> '{}'))), '{}'::jsonb) into v_data
    from jsonb_each(new.handoff_details) as d(k, v)
   where k in ('name','cpf','birth','mother','email','phone','phone2','cep','city','address','number','district','state','plan','due','autoDebit')
     and jsonb_typeof(v) = 'string' and length(btrim(v #>> '{}')) between 1 and 200;
  if v_data = '{}'::jsonb then return new; end if;
  insert into contact_attendance.contact_details (instance_id, remote_jid, data)
  values ('meta:' || new.channel_id::text, v_wa, v_data)
  on conflict (instance_id, remote_jid) do update
    set data = excluded.data || contact_attendance.contact_details.data, updated_at = now();
  return new;
end $function$;

revoke all on function meta_attendance.handoff_details_to_contact() from public, anon, authenticated;

drop trigger if exists handoff_details_to_contact on meta_attendance.conversations;
create trigger handoff_details_to_contact
  after insert or update of handoff_details, handoff_reason on meta_attendance.conversations
  for each row when (new.handoff_details is not null)
  execute function meta_attendance.handoff_details_to_contact();

-- Pedidos que a IA já passou: copia para a ficha (sem sobrescrever o que já existe).
insert into contact_attendance.contact_details (instance_id, remote_jid, data)
select 'meta:' || c.channel_id::text, ct.wa_id, x.data
  from meta_attendance.conversations c
  join meta_attendance.contacts ct on ct.id = c.contact_id
  cross join lateral (
    select coalesce(jsonb_object_agg(k, to_jsonb(btrim(v #>> '{}'))), '{}'::jsonb) data
      from jsonb_each(c.handoff_details) as d(k, v)
     where k in ('name','cpf','birth','mother','email','phone','phone2','cep','city','address','number','district','state','plan','due','autoDebit')
       and jsonb_typeof(v) = 'string' and length(btrim(v #>> '{}')) between 1 and 200
  ) x
 where c.handoff_reason = 'pedido_para_analise_de_credito' and jsonb_typeof(c.handoff_details) = 'object'
   and octet_length(c.handoff_details::text) < 12000 and ct.wa_id is not null and x.data <> '{}'::jsonb
on conflict (instance_id, remote_jid) do update
  set data = excluded.data || contact_attendance.contact_details.data, updated_at = now();
