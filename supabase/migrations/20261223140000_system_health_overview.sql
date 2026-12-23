-- Saúde do sistema: a mesma função da tela passa a devolver também números de WhatsApp,
-- envios automáticos das últimas 24h, rotinas do banco e divisão do espaço usado.
-- Só leitura e só administrador. Mantém os campos antigos para a tela anterior continuar funcionando.
create or replace function public.get_system_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles p where p.id = (select auth.uid())
                and p.active = true and p.deleted_at is null and p.role = 'admin') then
    raise exception 'Acesso restrito a administradores';
  end if;
  select jsonb_build_object(
    'measured_at', now(),
    'database_bytes', pg_catalog.pg_database_size(pg_catalog.current_database()),
    'sales_count', (select count(*) from public.sales),
    'notifications_count', (select count(*) from public.notifications),
    'profiles_count', (select count(*) from public.profiles),

    'storage', (
      select jsonb_object_agg(g.area, g.bytes) from (
        select case
            when s.schemaname = 'evolution' then 'whatsapp'
            when s.schemaname in ('contact_guardian', 'cron', 'net') then 'logs'
            when s.relname = 'claro_cep_coverage' then 'coverage'
            when s.schemaname = 'public' then 'business'
            else 'service' end area,
          sum(pg_catalog.pg_total_relation_size(s.relid)) bytes
        from pg_catalog.pg_stat_all_tables s
        where s.schemaname in ('evolution', 'contact_guardian', 'cron', 'net', 'public',
                               'contact_attendance', 'contact_billing', 'contact_post_sale', 'meta_attendance')
        group by 1) g),

    -- connectionStatus fica "open" quando o servidor cai; por isso vai junto o último sinal de vida.
    'numbers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'label', coalesce(nullif(d.display_name, ''), i.name),
        'server', case when i."clientName" = 'contact_vps' then 'vps' else 'render' end,
        'state', i."connectionStatus",
        'last_signal', pr.last_seen_at,
        'last_message', m.last_message
      ) order by coalesce(nullif(d.display_name, ''), i.name))
      from evolution."Instance" i
      left join contact_attendance.number_display_names d on d.instance_id = i.id
      left join contact_guardian.number_presence pr on pr.instance_id = i.id
      left join (select e.instance_id, max(e.received_at) last_message
                 from contact_guardian.events e
                 where e.stage = 'persisted' and e.from_me is not true
                 group by e.instance_id) m on m.instance_id = i.id), '[]'::jsonb),

    'sends', (
      select jsonb_object_agg(k.area, jsonb_build_object(
        'sent', coalesce(t.sent, 0), 'failed', coalesce(t.failed, 0), 'uncertain', coalesce(t.uncertain, 0),
        'last_sent', t.last_sent, 'last_failed', t.last_failed))
      from (values ('ai'), ('billing'), ('post_sale')) k(area)
      left join (
        select j.area,
          count(*) filter (where j.state = 'sent') sent,
          count(*) filter (where j.state = 'failed') failed,
          count(*) filter (where j.state = 'uncertain') uncertain,
          max(j.updated_at) filter (where j.state = 'sent') last_sent,
          max(j.updated_at) filter (where j.state in ('failed', 'uncertain')) last_failed
        from (
          select 'ai' area, a.state, a.updated_at from contact_attendance.ai_jobs a
            where a.created_at > now() - interval '24 hours'
          union all
          select 'billing', b.state, b.updated_at from contact_billing.jobs b
            where b.created_at > now() - interval '24 hours'
          union all
          select 'post_sale', p.state, p.updated_at from contact_post_sale.sends p
            where p.created_at > now() - interval '24 hours'
        ) j group by j.area) t on t.area = k.area),

    'routines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', c.jobname, 'active', c.active, 'last_run', r.last_run, 'failed_24h', coalesce(r.failed, 0),
        'late', c.active and coalesce(r.last_run, '-infinity'::timestamptz) < now() - case
          when c.schedule ~ 'second' then interval '5 minutes'
          when c.schedule ~ '^\*(/[0-9]+)? \* \* \* \*$' then interval '15 minutes'
          when c.schedule ~ '^[0-9]+ \* \* \* \*$' then interval '2 hours'
          else interval '26 hours' end
      ) order by c.jobid)
      from cron.job c
      left join (select h.jobid, max(h.start_time) last_run,
                   count(*) filter (where h.status = 'failed' and h.start_time > now() - interval '24 hours') failed
                 from cron.job_run_details h group by h.jobid) r on r.jobid = c.jobid), '[]'::jsonb)
  ) into result;
  return result;
end $$;

revoke all on function public.get_system_health() from public, anon;
grant execute on function public.get_system_health() to authenticated, service_role;
