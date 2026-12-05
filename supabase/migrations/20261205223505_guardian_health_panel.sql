-- Painel "Saude do recebimento": leitura segura (somente administrador) dos dados do guardian
-- e do estado de conexao de cada numero da Evolution. Nao altera nada, so le.
create function public.contact_guardian_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid())
                and p.active = true and p.deleted_at is null and p.role = 'admin') then
    return '[]'::jsonb;
  end if;
  select jsonb_build_object(
    'monitor', (select jsonb_build_object('status', r.status, 'ran_at', r.started_at, 'summary', r.summary)
                from contact_guardian.runs r order by r.started_at desc limit 1),
    'instances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name,
        'label', coalesce(nullif(d.display_name, ''), i.name),
        'state', i."connectionStatus",
        'disconnected_at', i."disconnectionAt",
        'disconnect_code', i."disconnectionReasonCode",
        'last_heartbeat', (select max(e.received_at) from contact_guardian.events e
                            where e.instance_id = i.id and e.stage = 'heartbeat'),
        'last_message_saved', (select max(e.received_at) from contact_guardian.events e
                                where e.instance_id = i.id and e.stage = 'persisted'),
        'pending_24h', (select count(*) from contact_guardian.findings f
                         where f.instance_id = i.id and f.status = 'pending'
                           and f.last_seen > now() - interval '24 hours'),
        'decrypt_errors_24h', (select count(distinct e.message_id) from contact_guardian.events e
                                where e.instance_id = i.id and e.stage = 'decrypt_error'
                                  and e.jid_kind in ('lid', 'phone') and e.from_me is not true
                                  and e.received_at > now() - interval '24 hours')
      ) order by i.name)
      from evolution."Instance" i
      left join contact_attendance.number_display_names d on d.instance_id = i.id), '[]'::jsonb)
  ) into result;
  return result;
end $$;

revoke all on function public.contact_guardian_health() from public, anon;
grant execute on function public.contact_guardian_health() to authenticated, service_role;
