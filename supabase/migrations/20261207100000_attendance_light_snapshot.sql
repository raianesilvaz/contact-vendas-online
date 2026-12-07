-- Fila de atendimento mais leve: a cada atualização (5 s) o banco manda, de cada conversa aberta,
-- só a ÚLTIMA mensagem (para a lista) e o histórico completo apenas da conversa aberta na tela (p_cycle_id).
-- A contagem de não lidas passa a ser feita aqui, sem precisar mandar todas as mensagens para o navegador.
-- As funções antigas (contact_attendance_stored_snapshot / meta_attendance_snapshot) continuam existindo
-- para páginas abertas numa versão anterior.

create function public.contact_attendance_queue_snapshot(p_cycle_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $function$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and (p.role='admin' or p.attendance_enabled is true)) then raise exception 'Sem autorização' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(q)||jsonb_build_object('assigned_at',c.assigned_at,
 'name',coalesce(nullif(btrim(d.data->>'name'),''),meta.name,nullif(btrim(ct."pushName"),''),''),
 'phone',coalesce(nullif(btrim(d.data->>'phone'),''),meta.phone,case when q.jid ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$' then '+'||split_part(q.jid,'@',1) end,''),
 'full',c.id is not distinct from p_cycle_id,
 'unread',unread.n,
 'messages',case when c.id is not distinct from p_cycle_id then contact_billing.with_opening(c.id,coalesce(msg.items,'[]'::jsonb))
   else coalesce((select jsonb_agg(e) from (select e from jsonb_array_elements(contact_billing.with_opening(c.id,coalesce(msg.items,'[]'::jsonb))) e
     order by (e->>'at')::numeric desc limit 1) last_one),'[]'::jsonb) end)),'[]'::jsonb) into result
 from public.contact_attendance_queue_v4() q
 join contact_attendance.cycles c on c.id=q.cycle_id
 left join contact_attendance.contact_details d on d.instance_id=c.instance_id and d.remote_jid=c.remote_jid
 left join lateral (select x."pushName" from evolution."Contact" x where x."instanceId"=c.instance_id and x."remoteJid"=c.remote_jid order by x."updatedAt" desc nulls last limit 1) ct on true
 left join lateral (
  select (array_agg(nullif(btrim(m."pushName"),'') order by l.message_at desc,l.message_id) filter(where m.key->>'fromMe'='false' and nullif(btrim(m."pushName"),'') is not null))[1] name,
   (array_agg('+'||split_part(m.key->>'remoteJidAlt','@',1) order by l.message_at desc,l.message_id) filter(where m.key->>'remoteJidAlt' ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$'))[1] phone
  from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id and m."instanceId"=l.instance_id
  where l.cycle_id=c.id and l.instance_id=c.instance_id and m.key->>'remoteJid'=c.remote_jid
 ) meta on true
 left join lateral (
  select count(*)::integer n
  from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id and m."instanceId"=l.instance_id
  where l.cycle_id=c.id and l.instance_id=c.instance_id and m.key->>'remoteJid'=c.remote_jid and coalesce(m.key->>'fromMe','false')<>'true'
   and not exists(select 1 from public.contact_attendance_read_receipts r where r.user_id=auth.uid() and r.cycle_id=c.id and r.message_id=m.id)
 ) unread on true
 left join lateral (
  select jsonb_agg(z.obj order by z.at,z.mid) items from (
  select jsonb_build_object('id',m.id,'jid',c.remote_jid,'direction',case when m.key->>'fromMe'='true' then 'out' else 'in' end,'at',extract(epoch from l.message_at)*1000,
   'mediaType',case when m."messageType"='imageMessage' then 'image' when m."messageType"='audioMessage' then 'audio' else null end,
   'body',left(coalesce(m.message->>'conversation',m.message#>>'{extendedTextMessage,text}',m.message#>>'{imageMessage,caption}',case when m."messageType"='audioMessage' then '[Áudio]' when m."messageType"='imageMessage' then '[Imagem]' when m."messageType" in ('documentMessage','documentWithCaptionMessage') then '[Documento] '||coalesce(nullif(m.message#>>'{documentMessage,fileName}',''),nullif(m.message#>>'{documentWithCaptionMessage,message,documentMessage,fileName}',''),'arquivo')||coalesce(E'\n'||nullif(m.message#>>'{documentMessage,caption}',''),E'\n'||nullif(m.message#>>'{documentWithCaptionMessage,message,documentMessage,caption}',''),'') else '[Mensagem ou mídia]' end),8000)) obj,
   l.message_at at,l.message_id mid
  from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id and m."instanceId"=l.instance_id
  where l.cycle_id=c.id and l.instance_id=c.instance_id and m.key->>'remoteJid'=c.remote_jid
  order by l.message_at desc,l.message_id desc
  limit case when c.id is not distinct from p_cycle_id then null else 1 end) z
 ) msg on true;
 return result;
end $function$;

-- Canal oficial (Meta): mesma ideia. Não lidas = mensagens do cliente depois da última resposta (regra que a tela já usava).
create function public.meta_attendance_queue_snapshot(p_cycle_id uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $function$
  select case when not meta_attendance.can_attend() then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object(
      'cycle_id', c.id, 'instance_name', ch.name, 'instance_label', ch.name,
      'jid', coalesce(ct.wa_id, ct.user_id), 'name', ct.profile_name,
      'phone', ct.wa_id, 'status', c.handler, 'assigned', c.assigned_to is not null, 'assigned_at', c.assigned_at,
      'mine', (c.assigned_to is not null and c.assigned_to = (select auth.uid())),
      'opened_at', c.opened_at, 'owner_name', (select p.full_name from public.profiles p where p.id = c.assigned_to),
      'service_window_expires_at', c.service_window_expires_at, 'free_window_expires_at', c.free_window_expires_at,
      'from_ad', c.entry_point_at is not null, 'is_test', ch.is_test,
      'ad', meta_attendance.ad_info(c.referral),
      'handoff', case when c.handoff_summary is not null then jsonb_build_object(
        'reason', c.handoff_reason, 'summary', c.handoff_summary, 'at', c.handoff_at) end,
      'full', c.id is not distinct from p_cycle_id,
      'unread', (select count(*)::integer from meta_attendance.messages i where i.conversation_id = c.id and i.direction = 'in'
                  and i.message_at > coalesce((select max(o.message_at) from meta_attendance.messages o
                                               where o.conversation_id = c.id and o.direction = 'out'), '-infinity'::timestamptz)),
      'messages', coalesce((select jsonb_agg(jsonb_build_object(
          'id', coalesce(m.wamid, m.id::text), 'body', m.body,
          'at', (extract(epoch from m.message_at) * 1000)::bigint,
          'direction', m.direction, 'type', m.type, 'status', m.status,
          'errorTitle', m.error_title) order by m.message_at)
        from (select * from meta_attendance.messages x where x.conversation_id = c.id
              order by x.message_at desc limit case when c.id is not distinct from p_cycle_id then 60 else 1 end) m), '[]'::jsonb)
    ) order by coalesce(c.last_message_at, c.opened_at) desc)
    from meta_attendance.conversations c
    join meta_attendance.channels ch on ch.id = c.channel_id
    join meta_attendance.contacts ct on ct.id = c.contact_id
    where c.status = 'open'), '[]'::jsonb) end
$function$;

revoke all on function public.contact_attendance_queue_snapshot(uuid), public.meta_attendance_queue_snapshot(uuid) from public, anon;
grant execute on function public.contact_attendance_queue_snapshot(uuid), public.meta_attendance_queue_snapshot(uuid) to authenticated;
notify pgrst, 'reload schema';
