-- Etiquetas passam a ser do CLIENTE (telefone), e não mais do par "número de cobrança + WhatsApp".
-- Valem em qualquer conversa: Cobrança 1/2/3, IA, canal oficial (Datafy) e atendimentos futuros.
-- Chave do cliente: telefone brasileiro normalizado (com o 9 do celular). Quando o WhatsApp só informa o
-- identificador interno (@lid), ele também é usado como chave, para não perder a etiqueta.
-- A tabela antiga contact_attendance.contact_labels fica intacta (só deixa de ser usada).

-- Telefone canônico: 55 + DDD + número, com o 9 inserido nos celulares de 8 dígitos.
create function contact_attendance.canon_phone(p_value text) returns text
language sql immutable set search_path = '' as $$
  select case when d ~ '^55[1-9][0-9][6-9][0-9]{7}$' then substr(d, 1, 4) || '9' || substr(d, 5) else d end
    from (select contact_billing.phone(p_value) d) x
$$;

-- Chaves do cliente de um atendimento (Evolution ou canal oficial): telefone e, se houver, o @lid.
-- A etiqueta é gravada em todas as chaves, para bater em qualquer canal por onde o cliente voltar.
create function contact_attendance.customer_keys(p_cycle uuid) returns text[]
language plpgsql stable set search_path = '' as $$
declare c contact_attendance.cycles; v_keys text[] := '{}'; v_alt text; v_wa text;
begin
  select * into c from contact_attendance.cycles where id = p_cycle;
  if found then
    if c.remote_jid ~ '@s[.]whatsapp[.]net$' then
      v_keys := v_keys || contact_attendance.canon_phone(split_part(c.remote_jid, '@', 1));
    else
      select m.key->>'remoteJidAlt' into v_alt
        from contact_attendance.message_links l join evolution."Message" m on m.id = l.message_id and m."instanceId" = l.instance_id
       where l.cycle_id = c.id and m.key->>'remoteJidAlt' ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$'
       order by l.message_at desc limit 1;
      if v_alt is null then
        -- Cobrança automática: o job que abriu a conversa guarda o telefone.
        select j.phone into v_alt from contact_billing.jobs j where j.cycle_id = c.id and j.phone is not null order by j.created_at desc limit 1;
      end if;
      if v_alt is not null then v_keys := v_keys || contact_attendance.canon_phone(split_part(v_alt, '@', 1)); end if;
      v_keys := v_keys || c.remote_jid;
    end if;
  else
    select ct.wa_id into v_wa from meta_attendance.conversations mc join meta_attendance.contacts ct on ct.id = mc.contact_id
     where mc.id = p_cycle;
    if v_wa is not null then v_keys := v_keys || contact_attendance.canon_phone(v_wa); end if;
  end if;
  return array_remove(v_keys, null);
end $$;

create table contact_attendance.customer_labels (
  customer_key text not null,
  label_id uuid not null references public.attendance_labels(id) on delete cascade,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (customer_key, label_id)
);
alter table contact_attendance.customer_labels enable row level security;
revoke all on contact_attendance.customer_labels from public, anon, authenticated;

-- Copia as etiquetas atuais para o cliente, em todas as chaves conhecidas. Só nesta cópia, procura o telefone
-- de quem aparece apenas como @lid em qualquer mensagem do WhatsApp (consulta pesada, feita uma única vez).
insert into contact_attendance.customer_labels (customer_key, label_id, updated_by, updated_at)
select distinct on (k.key, l.label_id) k.key, l.label_id, l.updated_by, l.updated_at
  from contact_attendance.contact_labels l
  cross join lateral (
    select unnest(
      coalesce((select contact_attendance.customer_keys(c.id) from contact_attendance.cycles c
                 where c.instance_id = l.instance_id and c.remote_jid = l.remote_jid order by c.opened_at desc limit 1), '{}')
      || array[case when l.remote_jid ~ '@s[.]whatsapp[.]net$' then contact_attendance.canon_phone(split_part(l.remote_jid, '@', 1)) else l.remote_jid end]
      || case when l.remote_jid like '%@lid' then array(
           select contact_attendance.canon_phone(split_part(m.key->>'remoteJidAlt', '@', 1)) from evolution."Message" m
            where m.key->>'remoteJid' = l.remote_jid and m.key->>'remoteJidAlt' ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$'
            order by m."messageTimestamp" desc limit 1) else '{}'::text[] end) key) k
 where k.key is not null
 order by k.key, l.label_id, l.updated_at desc
on conflict do nothing;

-- Aplicar / remover / listar etiquetas de um atendimento (Evolution ou canal oficial).
create or replace function public.contact_attendance_labels(p_cycle uuid, p_label uuid default null, p_apply boolean default null)
returns jsonb language plpgsql security definer set search_path = '' as $function$
declare c contact_attendance.cycles; mc meta_attendance.conversations; r text; editable boolean; v_keys text[]; result jsonb;
begin
 select role into r from public.profiles where id=(select auth.uid()) and active=true and (role='admin' or attendance_enabled is true);
 if r is null then raise exception 'Sem autorização' using errcode='42501'; end if;
 select * into c from contact_attendance.cycles where id=p_cycle for update;
 if found then
   if r<>'admin' and c.closed_at is not null then raise exception 'Atendimento indisponível' using errcode='42501'; end if;
   editable:=r='admin' or (c.status='human' and c.closed_at is null and c.assigned_to=auth.uid());
 else
   select * into mc from meta_attendance.conversations where id=p_cycle for update;
   if not found or not meta_attendance.can_attend() or (r<>'admin' and mc.status<>'open') then raise exception 'Atendimento indisponível' using errcode='42501'; end if;
   editable:=r='admin' or (mc.handler='human' and mc.status='open' and mc.assigned_to=auth.uid());
 end if;
 v_keys:=contact_attendance.customer_keys(p_cycle);
 if p_apply is not null then
   if not editable then raise exception 'Assuma o atendimento para alterar etiquetas' using errcode='42501'; end if;
   if p_label is null or not exists(select 1 from public.attendance_labels where id=p_label) then raise exception 'Etiqueta indisponível'; end if;
   if cardinality(v_keys)=0 then raise exception 'Não foi possível identificar o cliente desta conversa'; end if;
   if p_apply then
     insert into contact_attendance.customer_labels(customer_key,label_id,updated_by)
     select k,p_label,auth.uid() from unnest(v_keys) k on conflict(customer_key,label_id) do nothing;
   else
     delete from contact_attendance.customer_labels where customer_key=any(v_keys) and label_id=p_label;
   end if;
 end if;
 select jsonb_build_object('editable',editable,
 'available',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'color',color) order by name) from public.attendance_labels),'[]'::jsonb),
 'applied',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'color',a.color) order by a.name)
   from public.attendance_labels a where exists(select 1 from contact_attendance.customer_labels l where l.label_id=a.id and l.customer_key=any(v_keys))),'[]'::jsonb)) into result;
 return result;
end $function$;

-- Etiquetas de todas as conversas abertas na fila (Evolution + canal oficial).
create or replace function public.contact_attendance_label_snapshot() returns jsonb
language sql stable security definer set search_path = '' as $function$
 select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from (
  select x.cycle_id, jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'color',a.color) order by a.name) labels
    from (select q.cycle_id from public.contact_attendance_queue_v4() q
          union
          select mc.id from meta_attendance.conversations mc where mc.status='open' and meta_attendance.can_attend()) x
    cross join lateral (select contact_attendance.customer_keys(x.cycle_id) keys) k
    join public.attendance_labels a on exists(select 1 from contact_attendance.customer_labels l where l.label_id=a.id and l.customer_key=any(k.keys))
   group by x.cycle_id
 ) t
$function$;

revoke all on function contact_attendance.canon_phone(text), contact_attendance.customer_keys(uuid) from public, anon, authenticated;
notify pgrst, 'reload schema';
