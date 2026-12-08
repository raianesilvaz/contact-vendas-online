-- Campo de mensagem novo da tela de Atendimento:
-- 1) Nota interna escrita pelo atendente (o cliente não vê), com o nome de quem escreveu.
-- 2) Respostas rápidas (atalho "/") compartilhadas pela equipe.

alter table contact_attendance.internal_notes add column if not exists author_id uuid references public.profiles(id);

create or replace function public.contact_attendance_add_note(p_cycle uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_body text := btrim(coalesce(p_body, '')); v_id uuid;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles p where p.id = auth.uid() and p.active = true and (p.role = 'admin' or p.attendance_enabled is true)) then
    raise exception 'Sem autorização' using errcode = '42501';
  end if;
  if v_body = '' or length(v_body) > 2000 then raise exception 'Escreva uma nota de até 2000 caracteres.'; end if;
  if not exists(select 1 from contact_attendance.cycles c where c.id = p_cycle and c.closed_at is null) then
    raise exception 'Atendimento não encontrado ou já finalizado.';
  end if;
  insert into contact_attendance.internal_notes(cycle_id, body, author_id) values (p_cycle, v_body, auth.uid()) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;
revoke all on function public.contact_attendance_add_note(uuid, text) from public, anon;
grant execute on function public.contact_attendance_add_note(uuid, text) to authenticated;

create or replace function public.contact_attendance_ai_notes(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $function$
 select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'body',n.body,'at',n.created_at,'author',pr.full_name) order by n.created_at),'[]'::jsonb)
 from contact_attendance.internal_notes n left join public.profiles pr on pr.id = n.author_id
 where n.cycle_id=p_id and exists(select 1 from contact_attendance.cycles c where c.id=p_id and c.closed_at is null) and exists(
   select 1 from public.profiles p where p.id=auth.uid() and p.active=true and (p.role='admin' or p.attendance_enabled is true))
$function$;

create table if not exists contact_attendance.quick_replies (
  id uuid primary key default gen_random_uuid(),
  shortcut text not null check (shortcut ~ '^[a-z0-9_-]{1,30}$'),
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists quick_replies_shortcut_key on contact_attendance.quick_replies (shortcut);
alter table contact_attendance.quick_replies enable row level security;

create or replace function public.contact_attendance_quick_replies() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'shortcut', q.shortcut, 'body', q.body,
           'canEdit', q.created_by = auth.uid() or exists(select 1 from public.profiles a where a.id = auth.uid() and a.role = 'admin')) order by q.shortcut), '[]'::jsonb)
  from contact_attendance.quick_replies q
  where exists(select 1 from public.profiles p where p.id = auth.uid() and p.active = true and (p.role = 'admin' or p.attendance_enabled is true))
$$;

create or replace function public.contact_attendance_quick_reply_save(p_id uuid, p_shortcut text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_short text := lower(btrim(coalesce(p_shortcut, ''))); v_body text := btrim(coalesce(p_body, '')); v_admin boolean; v_id uuid;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles p where p.id = auth.uid() and p.active = true and (p.role = 'admin' or p.attendance_enabled is true)) then
    raise exception 'Sem autorização' using errcode = '42501';
  end if;
  v_short := regexp_replace(v_short, '^/', '');
  if v_short !~ '^[a-z0-9_-]{1,30}$' then raise exception 'Atalho: use só letras minúsculas, números, - ou _ (até 30).'; end if;
  if v_body = '' or length(v_body) > 2000 then raise exception 'Escreva o texto da resposta (até 2000 caracteres).'; end if;
  select p.role = 'admin' into v_admin from public.profiles p where p.id = auth.uid();
  if exists(select 1 from contact_attendance.quick_replies q where q.shortcut = v_short and q.id is distinct from p_id) then
    raise exception 'Já existe uma resposta com o atalho /%.', v_short;
  end if;
  if p_id is null then
    insert into contact_attendance.quick_replies(shortcut, body, created_by) values (v_short, v_body, auth.uid()) returning id into v_id;
  else
    update contact_attendance.quick_replies q set shortcut = v_short, body = v_body, updated_at = now()
     where q.id = p_id and (q.created_by = auth.uid() or v_admin) returning q.id into v_id;
    if v_id is null then raise exception 'Você não pode editar esta resposta.'; end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.contact_attendance_quick_reply_delete(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sem autorização' using errcode = '42501'; end if;
  delete from contact_attendance.quick_replies q where q.id = p_id
    and (q.created_by = auth.uid() or exists(select 1 from public.profiles p where p.id = auth.uid() and p.active = true and p.role = 'admin'));
  if not found then raise exception 'Você não pode excluir esta resposta.'; end if;
end $$;

revoke all on function public.contact_attendance_quick_replies(), public.contact_attendance_quick_reply_save(uuid, text, text), public.contact_attendance_quick_reply_delete(uuid) from public, anon;
grant execute on function public.contact_attendance_quick_replies(), public.contact_attendance_quick_reply_save(uuid, text, text), public.contact_attendance_quick_reply_delete(uuid) to authenticated;
