-- Tela de Atendimento (etapa 1 do layout novo): cada mensagem enviada informa quem mandou
-- (atendente, IA, cobrança automática ou direto pelo celular) e o status de entrega do WhatsApp.

create index if not exists manual_sends_receipt_idx on contact_attendance.manual_sends (receipt) where receipt is not null;
create index if not exists billing_jobs_sent_message_idx on contact_billing.jobs (sent_message_id) where sent_message_id is not null;
create index if not exists billing_tests_receipt_idx on contact_billing.tests (receipt) where receipt is not null;

create or replace function contact_attendance.message_author(p_cycle uuid, p_key jsonb, p_status text, p_message text) returns jsonb
language sql stable security definer set search_path = '' as $$
  -- Status de entrega: a Evolution grava as confirmações em MessageUpdate (fica o mais avançado).
  select jsonb_build_object('status', coalesce((select u.status::text from evolution."MessageUpdate" u where u."messageId" = p_message
      order by case u.status::text when 'PLAYED' then 5 when 'READ' then 4 when 'DELIVERY_ACK' then 3 when 'SERVER_ACK' then 2 else 1 end desc limit 1), p_status)) || case when p_key->>'fromMe' is distinct from 'true' then '{}'::jsonb else coalesce(
    (select jsonb_build_object('authorKind', 'human', 'author', coalesce(p.full_name, 'Atendente'))
       from contact_attendance.manual_sends s left join public.profiles p on p.id = s.actor_id
      where s.receipt = p_key->>'id' limit 1),
    (select jsonb_build_object('authorKind', 'ai') from contact_attendance.ai_jobs j
      where j.cycle_id = p_cycle and j.sent_message_id = p_key->>'id' limit 1),
    (select jsonb_build_object('authorKind', 'billing') from contact_billing.jobs j where j.sent_message_id = p_key->>'id' limit 1),
    (select jsonb_build_object('authorKind', 'billing') from contact_billing.tests t where t.receipt = p_key->>'id' limit 1),
    jsonb_build_object('authorKind', 'phone')) end
$$;
revoke all on function contact_attendance.message_author(uuid, jsonb, text, text) from public, anon, authenticated;

do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.contact_attendance_queue_snapshot(uuid)'::regprocedure);
  if position('message_author' in v_def) = 0 then
    v_def := replace(v_def, '''[Mensagem ou mídia]'' end),8000)) obj,',
      '''[Mensagem ou mídia]'' end),8000))||contact_attendance.message_author(c.id,m.key,m.status::text,m.id) obj,');
    if position('message_author' in v_def) = 0 then raise exception 'contact_attendance_queue_snapshot: trecho não encontrado'; end if;
    execute v_def;
  end if;

  v_def := pg_get_functiondef('public.meta_attendance_queue_snapshot(uuid)'::regprocedure);
  if position('authorKind' in v_def) = 0 then
    v_def := replace(v_def, '''errorTitle'', m.error_title)',
      '''errorTitle'', m.error_title,
          ''authorKind'', case when m.direction <> ''out'' then null when m.sent_by is not null then ''human'' else ''ai'' end,
          ''author'', case when m.direction = ''out'' and m.sent_by is not null then coalesce((select p.full_name from public.profiles p where p.id = m.sent_by), ''Atendente'') end)');
    if position('authorKind' in v_def) = 0 then raise exception 'meta_attendance_queue_snapshot: trecho não encontrado'; end if;
    execute v_def;
  end if;
end $$;
