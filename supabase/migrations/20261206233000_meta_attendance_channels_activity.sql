-- Tela de Numeros: canais oficiais com a ultima mensagem recebida (mostra se o numero esta recebendo).
drop function if exists public.meta_attendance_channels();
create function public.meta_attendance_channels() returns table(
  id uuid, name text, display_phone_number text, is_test boolean, status text, agent_id uuid, agent_name text,
  last_inbound_at timestamptz, open_conversations bigint)
language sql stable security definer set search_path = '' as $$
  select ch.id, ch.name, ch.display_phone_number, ch.is_test, ch.status, ch.agent_id, a.config->>'name',
    (select max(m.message_at) from meta_attendance.messages m where m.channel_id = ch.id and m.direction = 'in'),
    (select count(*) from meta_attendance.conversations c where c.channel_id = ch.id and c.status = 'open')
    from meta_attendance.channels ch
    left join public.contact_ai_agents a on a.id = ch.agent_id and a.deleted_at is null
   where exists(select 1 from public.profiles p where p.id = (select auth.uid())
                and p.active = true and p.deleted_at is null and p.role = 'admin')
   order by ch.created_at
$$;
revoke all on function public.meta_attendance_channels() from public, anon, authenticated;
grant execute on function public.meta_attendance_channels() to authenticated, service_role;
