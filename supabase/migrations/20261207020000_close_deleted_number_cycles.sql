-- Numero excluido na Evolution: as conversas abertas dele sao encerradas (motivo "Número excluído").
-- Nao apaga nada: ficha, notas e resumos continuam guardados. As mensagens do numero ja saem junto
-- com a exclusao na Evolution; sem isso as conversas ficavam abertas e escondidas da fila.
create function contact_attendance.close_deleted_number_cycles() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  update contact_attendance.cycles c
     set status = 'closed', closed_at = greatest(clock_timestamp(), c.opened_at), assigned_to = null,
         resolution_reason = 'Número excluído'
   where c.closed_at is null
     and not exists (select 1 from evolution."Instance" i where i.id = c.instance_id);
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function contact_attendance.close_deleted_number_cycles() from public, anon, authenticated;

-- Chamado pelo Worker logo depois de excluir um numero (somente administrador).
create function public.contact_close_deleted_number_cycles() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.active = true and p.role = 'admin') then
    raise exception 'Acesso exclusivo do administrador.' using errcode = '42501';
  end if;
  return contact_attendance.close_deleted_number_cycles();
end $$;
revoke all on function public.contact_close_deleted_number_cycles() from public, anon;
grant execute on function public.contact_close_deleted_number_cycles() to authenticated, service_role;

-- Limpeza unica das conversas que ja estavam abertas de numeros excluidos.
select contact_attendance.close_deleted_number_cycles();
