-- Transferir atendimento para outra pessoa (atendentes, vendedoras com atendimento habilitado e admins).
-- Quem transfere: o responsável atual ou um admin. Quem recebe: perfil ativo que pode atender (admin ou
-- attendance_enabled). A conversa fica "human" com o novo responsável e ganha uma nota interna com o registro.

-- Pessoas que podem receber uma transferência (menos quem está pedindo).
create or replace function public.contact_attendance_transfer_targets()
 returns table(id uuid, name text, role text)
 language sql
 stable security definer
 set search_path to ''
as $function$
 select p.id, p.full_name, p.role::text from public.profiles p
 where exists(select 1 from public.profiles me where me.id=auth.uid() and me.active and me.deleted_at is null and (me.role='admin' or me.attendance_enabled))
   and p.active and p.deleted_at is null and (p.role='admin' or p.attendance_enabled) and p.id<>auth.uid()
 order by p.full_name
$function$;

create or replace function contact_attendance.can_receive_transfer(p_user uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
 select exists(select 1 from public.profiles p where p.id=p_user and p.active and p.deleted_at is null and (p.role='admin' or p.attendance_enabled))
$function$;

-- WhatsApp (Evolution).
create or replace function public.contact_attendance_transfer(p_id uuid, p_to uuid)
 returns boolean
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_user uuid := auth.uid(); v_admin boolean; v_from text; v_to text;
begin
 if v_user is null or not contact_attendance.can_receive_transfer(v_user) then raise exception 'Acesso negado' using errcode='42501'; end if;
 if p_to is null or p_to=v_user or not contact_attendance.can_receive_transfer(p_to) then return false; end if;
 select exists(select 1 from public.profiles where id=v_user and role='admin') into v_admin;
 update contact_attendance.cycles set assigned_to=p_to, status='human', assigned_at=now()
  where id=p_id and closed_at is null and assigned_to is distinct from p_to
    and ((status='human' and assigned_to=v_user) or v_admin);
 if not found then return false; end if;
 select full_name into v_from from public.profiles where id=v_user;
 select full_name into v_to from public.profiles where id=p_to;
 insert into contact_attendance.internal_notes(cycle_id, body, author_id)
 values(p_id, 'Atendimento transferido por '||coalesce(v_from,'?')||' para '||coalesce(v_to,'?')||'.', v_user);
 return true;
end $function$;

-- WhatsApp oficial (Meta).
create or replace function public.meta_attendance_transfer(p_id uuid, p_to uuid)
 returns boolean
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_user uuid := auth.uid(); v_admin boolean;
begin
 if v_user is null or not meta_attendance.can_attend() then return false; end if;
 if p_to is null or p_to=v_user or not contact_attendance.can_receive_transfer(p_to) then return false; end if;
 select exists(select 1 from public.profiles where id=v_user and role='admin') into v_admin;
 update meta_attendance.conversations set handler='human', assigned_to=p_to, assigned_at=now()
  where id=p_id and status='open' and assigned_to is distinct from p_to
    and ((handler='human' and assigned_to=v_user) or v_admin);
 return found;
end $function$;

revoke all on function public.contact_attendance_transfer_targets() from public, anon;
revoke all on function contact_attendance.can_receive_transfer(uuid) from public, anon;
revoke all on function public.contact_attendance_transfer(uuid, uuid) from public, anon;
revoke all on function public.meta_attendance_transfer(uuid, uuid) from public, anon;
grant execute on function public.contact_attendance_transfer_targets() to authenticated;
grant execute on function contact_attendance.can_receive_transfer(uuid) to authenticated;
grant execute on function public.contact_attendance_transfer(uuid, uuid) to authenticated;
grant execute on function public.meta_attendance_transfer(uuid, uuid) to authenticated;
