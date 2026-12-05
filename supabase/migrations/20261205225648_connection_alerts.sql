-- Aviso de numero desconectado para qualquer atendente ativo (sem dados sensiveis: so nome e desde quando).
create function public.contact_connection_alerts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid())
                and p.active = true and p.deleted_at is null) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'label', coalesce(nullif(d.display_name, ''), i.name),
      'since', i."disconnectionAt") order by i.name)
    from evolution."Instance" i
    left join contact_attendance.number_display_names d on d.instance_id = i.id
    where i."connectionStatus" <> 'open'
      and i."ownerJid" is not null), '[]'::jsonb);
end $$;
revoke all on function public.contact_connection_alerts() from public, anon;
grant execute on function public.contact_connection_alerts() to authenticated, service_role;
