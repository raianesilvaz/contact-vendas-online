-- Regression checks on a database with capture_whatsapp_contact_leads applied.
-- Fixtures never commit and cannot launch AI jobs or send WhatsApp messages.
begin;
do $$
declare p text:='5511999990001'; k jsonb;
begin
 if exists(select 1 from public.contact_leads where phone=p) then raise exception 'Fixture phone exists; choose another'; end if;
 k:=jsonb_build_object('remoteJid',p||'@s.whatsapp.net','fromMe',false);
 perform contact_attendance.capture_inbound_contact('capture-regression',k,'Primeiro nome',now()-interval '1 day');
 update public.contact_leads set city='Preservar' where phone=p;
 perform contact_attendance.capture_inbound_contact('capture-regression',k,'Segundo nome',now());
 assert (select count(*)=1 from public.contact_leads where phone=p and name='Primeiro nome' and city='Preservar' and source='whatsapp' and first_inbound_at<last_inbound_at),'Duplicate or overwritten contact';
 assert not contact_attendance.capture_inbound_contact('capture-regression',jsonb_build_object('remoteJid','120363000000@g.us','fromMe',false),'Grupo',now()),'Group captured';
 assert not contact_attendance.capture_inbound_contact('capture-regression',jsonb_build_object('remoteJid',p||'@s.whatsapp.net','fromMe',true),'Saída',now()),'Outbound captured';
 perform contact_attendance.capture_inbound_contact('capture-regression',jsonb_build_object('remoteJid','999999900001@lid','fromMe',false),'Pendente',now()-interval '2 days');
 assert exists(select 1 from contact_attendance.inbound_contacts where instance_id='capture-regression' and remote_jid='999999900001@lid' and phone is null),'LID converted into fake phone';
 perform contact_attendance.capture_inbound_contact('capture-regression',jsonb_build_object('remoteJid','999999900001@lid','remoteJidAlt',p||'@s.whatsapp.net','fromMe',false),'Identificado',now());
 assert exists(select 1 from contact_attendance.inbound_contacts where instance_id='capture-regression' and remote_jid='999999900001@lid' and phone=p and first_inbound_at<last_inbound_at),'Late identity resolution failed';
 assert not has_function_privilege('anon','contact_attendance.sync_inbound_contacts()','EXECUTE'),'Anonymous sync access';
 assert not has_function_privilege('authenticated','contact_attendance.capture_inbound_contact(text,jsonb,text,timestamp with time zone,timestamp with time zone)','EXECUTE'),'Public capture access';
end $$;
rollback;
