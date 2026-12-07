-- Número oficial (Datafy): finalizar passa a salvar o motivo (mesmos motivos da Evolution), quem finalizou e quando.
-- Como a conversa do canal oficial é reaberta quando o cliente volta, cada atendimento finalizado vira uma linha
-- em meta_attendance.closures (histórico), com o anúncio de origem e a passagem para a equipe daquele ciclo.
-- É a base do analítico de leads dos anúncios. Nenhum motivo novo é criado.

create table meta_attendance.closures (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references meta_attendance.conversations(id) on delete cascade,
  channel_id uuid not null,
  contact_id uuid not null,
  opened_at timestamptz not null,
  closed_at timestamptz not null default now(),
  closed_by uuid,
  assigned_to uuid,
  reason_id uuid references public.attendance_resolution_reasons(id) on delete set null,
  reason_name text,
  entry_point_at timestamptz,
  entry_point_source text,
  ctwa_clid text,
  referral jsonb,
  handoff_at timestamptz,
  handoff_reason text
);
create index closures_conversation_idx on meta_attendance.closures (conversation_id, closed_at);
create index closures_closed_at_idx on meta_attendance.closures (closed_at);
alter table meta_attendance.closures enable row level security;
revoke all on meta_attendance.closures from public, anon, authenticated;

create function public.meta_attendance_finish_with_reason(p_id uuid, p_reason uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_reason text; c meta_attendance.conversations;
begin
  if not meta_attendance.can_attend() then return false; end if;
  if p_reason is not null then
    select name into v_reason from public.attendance_resolution_reasons where id = p_reason for share;
    if not found then raise exception 'Selecione um motivo de resolução válido' using errcode = '22023'; end if;
  end if;
  select * into c from meta_attendance.conversations
   where id = p_id and status = 'open'
     and (assigned_to = (select auth.uid()) or exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'))
   for update;
  if not found then return false; end if;
  insert into meta_attendance.closures (conversation_id, channel_id, contact_id, opened_at, closed_by, assigned_to, reason_id, reason_name,
    entry_point_at, entry_point_source, ctwa_clid, referral, handoff_at, handoff_reason)
  values (c.id, c.channel_id, c.contact_id, c.opened_at, auth.uid(), c.assigned_to, p_reason, v_reason,
    c.entry_point_at, c.entry_point_source, c.ctwa_clid, c.referral, c.handoff_at, c.handoff_reason);
  update meta_attendance.conversations set status = 'closed' where id = c.id;
  return true;
end $$;

-- Versão antiga (páginas abertas antes da atualização): continua funcionando, registra sem motivo.
create or replace function public.meta_attendance_finish(p_id uuid) returns boolean
language sql security definer set search_path = '' as $$
  select public.meta_attendance_finish_with_reason(p_id, null)
$$;

revoke all on function public.meta_attendance_finish_with_reason(uuid, uuid) from public, anon;
grant execute on function public.meta_attendance_finish_with_reason(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
