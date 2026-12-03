-- Read only: authorized active cycles and their durable linked messages.
create or replace function contact_attendance.stored_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and (p.role='admin' or p.attendance_enabled is true)) then raise exception 'Sem autorização' using errcode='42501'; end if;
 select coalesce(jsonb_agg(to_jsonb(q)||jsonb_build_object(
 'name',coalesce(nullif(btrim(d.data->>'name'),''),meta.name,nullif(btrim(ct."pushName"),''),''),
 'phone',coalesce(nullif(btrim(d.data->>'phone'),''),meta.phone,case when q.jid ~ '^[1-9][0-9]{6,14}@s[.]whatsapp[.]net$' then '+'||split_part(q.jid,'@',1) end,''),
 'messages',coalesce(msg.items,'[]'::jsonb))),'[]'::jsonb) into result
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
  select jsonb_agg(jsonb_build_object('id',m.id,'jid',c.remote_jid,'direction',case when m.key->>'fromMe'='true' then 'out' else 'in' end,'at',extract(epoch from l.message_at)*1000,
   'mediaType',case when m."messageType"='imageMessage' then 'image' when m."messageType"='audioMessage' then 'audio' else null end,
   'body',left(coalesce(m.message->>'conversation',m.message#>>'{extendedTextMessage,text}',m.message#>>'{imageMessage,caption}',case when m."messageType"='audioMessage' then '[Áudio]' when m."messageType"='imageMessage' then '[Imagem]' else '[Mensagem ou mídia]' end),8000)) order by l.message_at,l.message_id) items
  from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id and m."instanceId"=l.instance_id
  where l.cycle_id=c.id and l.instance_id=c.instance_id and m.key->>'remoteJid'=c.remote_jid
 ) msg on true;
 return result;
end $$;
revoke all on function contact_attendance.stored_snapshot() from public,anon;
grant execute on function contact_attendance.stored_snapshot() to authenticated;
create or replace function public.contact_attendance_stored_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$ select contact_attendance.stored_snapshot() $$;
revoke all on function public.contact_attendance_stored_snapshot() from public,anon;
grant execute on function public.contact_attendance_stored_snapshot() to authenticated;
notify pgrst,'reload schema';
