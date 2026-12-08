-- Ficha do cliente e "Cadastrar venda" também nas conversas do número oficial.
-- A ficha do número oficial fica na mesma tabela, com instance_id = 'meta:<canal>' e remote_jid = telefone do contato.
create or replace function contact_attendance.details_access(p_id uuid, p_data jsonb default null::jsonb) returns jsonb
language plpgsql security definer set search_path to '' as $function$
declare c contact_attendance.cycles%rowtype; r text; editable boolean; d jsonb; k text; v jsonb;
  v_inst text; v_jid text; v_found boolean := false; m record;
begin
select role into r from public.profiles where id=auth.uid() and active=true and (role='admin' or attendance_enabled is true);
if auth.uid() is null or r is null then raise exception 'Sem autorização'; end if;
select * into c from contact_attendance.cycles where id=p_id for update;
if found then
  if r<>'admin' and c.closed_at is not null then raise exception 'Atendimento indisponível'; end if;
  editable:=r='admin' or (c.status='human' and c.closed_at is null and c.assigned_to=auth.uid());
  v_inst:=c.instance_id; v_jid:=c.remote_jid; v_found:=true;
else
  select cv.channel_id, cv.status, cv.handler, cv.assigned_to, ct.wa_id into m
    from meta_attendance.conversations cv join meta_attendance.contacts ct on ct.id=cv.contact_id where cv.id=p_id for update of cv;
  if found then
    if r<>'admin' and m.status<>'open' then raise exception 'Atendimento indisponível'; end if;
    editable:=r='admin' or (m.handler='human' and m.status='open' and m.assigned_to=auth.uid());
    v_inst:='meta:'||m.channel_id::text; v_jid:=m.wa_id; v_found:=true;
  end if;
end if;
if not v_found then raise exception 'Atendimento indisponível'; end if;
if p_data is not null then
if not editable then raise exception 'Sem autorização para editar'; end if;
if jsonb_typeof(p_data)<>'object' or octet_length(p_data::text)>12000 then raise exception 'Dados inválidos'; end if;
for k,v in select * from jsonb_each(p_data) loop
if k not in ('name','cpf','phone','cep','city','address','origin','plan','notes','birth','district','due','mother','email','phone2','number','state','autoDebit') or jsonb_typeof(v)<>'string' or length(v#>>'{}')>2000 then raise exception 'Campo inválido'; end if;
end loop;
insert into contact_attendance.contact_details(instance_id,remote_jid,data,updated_by) values(v_inst,v_jid,p_data,auth.uid()) on conflict(instance_id,remote_jid) do update set data=contact_attendance.contact_details.data||excluded.data,updated_at=now(),updated_by=auth.uid();
end if;
select data into d from contact_attendance.contact_details where instance_id=v_inst and remote_jid=v_jid;
return jsonb_build_object('editable',editable,'data',coalesce(d,'{}'::jsonb));
end $function$;
