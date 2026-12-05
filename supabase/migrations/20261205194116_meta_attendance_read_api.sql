-- Canal Meta - fase 2 (leitura): fila, assumir, devolver a IA, finalizar e historico.
-- Somente usuarios ativos admin ou com attendance_enabled. Nao altera tabelas existentes.

create function meta_attendance.can_attend() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id = (select auth.uid())
    and p.active = true and p.deleted_at is null and (p.role = 'admin' or p.attendance_enabled is true))
$$;

create function public.meta_attendance_queue() returns table(
  cycle_id uuid, source text, instance_name text, instance_label text, jid text, contact_name text,
  status text, mine boolean, opened_at timestamptz, last_inbound_at timestamptz, last_message_at timestamptz,
  owner_name text, handler text, service_window_expires_at timestamptz, free_window_expires_at timestamptz,
  from_ad boolean, last_body text, is_test boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, 'meta'::text, ch.name, ch.name,
    coalesce(ct.wa_id, ct.user_id), ct.profile_name,
    case when c.handler = 'human' then 'human' else 'ai' end,
    (c.assigned_to is not null and c.assigned_to = (select auth.uid())),
    c.opened_at, c.last_inbound_at, c.last_message_at,
    (select p.full_name from public.profiles p where p.id = c.assigned_to),
    c.handler, c.service_window_expires_at, c.free_window_expires_at,
    (c.entry_point_at is not null),
    (select m.body from meta_attendance.messages m where m.conversation_id = c.id order by m.message_at desc limit 1),
    ch.is_test
  from meta_attendance.conversations c
  join meta_attendance.channels ch on ch.id = c.channel_id
  join meta_attendance.contacts ct on ct.id = c.contact_id
  where c.status = 'open' and meta_attendance.can_attend()
  order by coalesce(c.last_message_at, c.opened_at) desc
$$;

-- Assume a conversa: so se estiver livre ou ja for do proprio usuario.
create function public.meta_attendance_claim(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not meta_attendance.can_attend() then return false; end if;
  update meta_attendance.conversations set handler = 'human', assigned_to = (select auth.uid())
  where id = p_id and status = 'open' and (assigned_to is null or assigned_to = (select auth.uid()));
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

create function public.meta_attendance_return_ai(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not meta_attendance.can_attend() then return false; end if;
  update meta_attendance.conversations set handler = 'ai', assigned_to = null
  where id = p_id and status = 'open'
    and (assigned_to = (select auth.uid()) or exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

create function public.meta_attendance_finish(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  if not meta_attendance.can_attend() then return false; end if;
  update meta_attendance.conversations set status = 'closed'
  where id = p_id and status = 'open'
    and (assigned_to = (select auth.uid()) or exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'));
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

create function public.meta_attendance_history(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not meta_attendance.can_attend() then null else (
    select jsonb_build_object(
      'cycleId', c.id, 'source', 'meta',
      'serviceWindowExpiresAt', c.service_window_expires_at, 'freeWindowExpiresAt', c.free_window_expires_at,
      'messages', coalesce((select jsonb_agg(jsonb_build_object(
          'id', m.id, 'wamid', m.wamid, 'direction', m.direction, 'type', m.type, 'body', m.body,
          'status', m.status, 'errorCode', m.error_code, 'errorTitle', m.error_title, 'at', m.message_at)
        order by m.message_at) from meta_attendance.messages m where m.conversation_id = c.id), '[]'::jsonb))
    from meta_attendance.conversations c where c.id = p_id) end
$$;

revoke all on function meta_attendance.can_attend() from public, anon, authenticated;
revoke all on function public.meta_attendance_queue(), public.meta_attendance_claim(uuid),
  public.meta_attendance_return_ai(uuid), public.meta_attendance_finish(uuid), public.meta_attendance_history(uuid)
  from public, anon;
grant execute on function public.meta_attendance_queue(), public.meta_attendance_claim(uuid),
  public.meta_attendance_return_ai(uuid), public.meta_attendance_finish(uuid), public.meta_attendance_history(uuid)
  to authenticated, service_role;
