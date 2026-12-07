-- Canal oficial: snapshot devolve o resumo que a IA deixou ao passar a conversa para a equipe.
create or replace function public.meta_attendance_snapshot(p_limit integer default 60) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not meta_attendance.can_attend() then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object(
      'cycle_id', c.id, 'instance_name', ch.name, 'instance_label', ch.name,
      'jid', coalesce(ct.wa_id, ct.user_id), 'name', ct.profile_name,
      'phone', ct.wa_id, 'status', c.handler, 'assigned', c.assigned_to is not null,
      'mine', (c.assigned_to is not null and c.assigned_to = (select auth.uid())),
      'opened_at', c.opened_at, 'owner_name', (select p.full_name from public.profiles p where p.id = c.assigned_to),
      'service_window_expires_at', c.service_window_expires_at, 'free_window_expires_at', c.free_window_expires_at,
      'from_ad', c.entry_point_at is not null, 'is_test', ch.is_test,
      'ad', meta_attendance.ad_info(c.referral),
      'handoff', case when c.handoff_summary is not null then jsonb_build_object(
        'reason', c.handoff_reason, 'summary', c.handoff_summary, 'at', c.handoff_at) end,
      'messages', coalesce((select jsonb_agg(jsonb_build_object(
          'id', coalesce(m.wamid, m.id::text), 'body', m.body,
          'at', (extract(epoch from m.message_at) * 1000)::bigint,
          'direction', m.direction, 'type', m.type, 'status', m.status,
          'errorTitle', m.error_title) order by m.message_at)
        from (select * from meta_attendance.messages x where x.conversation_id = c.id
              order by x.message_at desc limit greatest(1, least(coalesce(p_limit, 60), 200))) m), '[]'::jsonb)
    ) order by coalesce(c.last_message_at, c.opened_at) desc)
    from meta_attendance.conversations c
    join meta_attendance.channels ch on ch.id = c.channel_id
    join meta_attendance.contacts ct on ct.id = c.contact_id
    where c.status = 'open'), '[]'::jsonb) end
$$;
