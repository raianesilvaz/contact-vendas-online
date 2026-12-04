begin;
set local statement_timeout='15s';
do $test$
declare actor uuid; a uuid; iid text; rid uuid:=gen_random_uuid(); token text:=repeat('e',64); r jsonb; cid uuid; msg_id text:='ROLLBACK_REPLY_'||gen_random_uuid()::text; out_id text:='ROLLBACK_OUT_'||gen_random_uuid()::text; running boolean; phone text:='5511999990000';
begin
 select id into strict actor from public.profiles where active and role='admin' order by id limit 1;
 select id into strict a from public.contact_ai_agents where deleted_at is null and config->>'category'='Cobrança' order by id limit 1;
 select id into strict iid from evolution."Instance" where "connectionStatus"='open' order by id limit 1;
 select c.running into running from contact_billing.control c where id;
 update public.contact_ai_agents set config=config||'{"enabled":true,"tools":["Consultar faturas"],"start":"09:00","end":"17:00"}'::jsonb where id=a;
 insert into contact_attendance.agent_bindings(instance_id,agent_id,enabled) values(iid,a,true) on conflict(instance_id) do update set agent_id=excluded.agent_id,enabled=true;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin
  perform public.contact_billing_test('config',jsonb_build_object('agent',a));
  raise exception 'Non-admin access';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',actor::text,true);
 r:=public.contact_billing_test('reserve',jsonb_build_object('request',rid,'agent',a,'instance',iid,'phone',phone,'kind','overdue'));
 if r->>'ok'<>'true' or r->>'contract'<>'TESTE-0001' or (r->>'amount')::numeric<>99.9 then raise exception 'Invalid fixture';end if;
 if (select c.running from contact_billing.control c where id) is distinct from running then raise exception 'Production queue changed';end if;
 r:=public.contact_billing_test('reserve',jsonb_build_object('request',rid,'agent',a,'instance',iid,'phone',phone,'kind','overdue'));
 if r->>'ok'<>'false' then raise exception 'Repeated request accepted';end if;
 perform public.contact_billing_test('prepare',jsonb_build_object('request',rid,'message','Rollback fixture, never sent'));
 perform public.contact_billing_test('sent',jsonb_build_object('request',rid,'receipt','ROLLBACK_ONLY'));
 if exists(select 1 from contact_billing.tests where id=rid and cycle_id is not null) then raise exception 'Outbound created an attendance';end if;
 -- Provider tables are read-only. Borrow an existing inbound payload, moving only
 -- its application link inside this rollback transaction; never send a message.
 if contact_attendance.ingest(iid,phone||'@s.whatsapp.net',out_id,now(),false) is not null then raise exception 'Outbound ingestion created a chat';end if;
 select m.id,contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1)) into strict msg_id,phone
 from evolution."Message" m where m."instanceId"=iid and m.key->>'fromMe'='false'
 and contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1)) is not null
 and not exists(select 1 from contact_attendance.cycles c where c.instance_id=iid and c.closed_at is null and c.remote_jid=contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1))||'@s.whatsapp.net')
 order by m."messageTimestamp" desc limit 1;
 update contact_billing.tests set phone=(select contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1)) from evolution."Message" m where m.id=msg_id) where id=rid;
 delete from contact_attendance.message_links where instance_id=iid and message_id=msg_id;
 insert into contact_attendance.cycles(instance_id,remote_jid,status) values(iid,phone||'@s.whatsapp.net','ai') returning id into cid;
 insert into contact_attendance.message_links(instance_id,message_id,cycle_id,message_at) values(iid,msg_id,cid,now());
 if cid is distinct from (select cycle_id from contact_billing.tests where id=rid) then raise exception 'Reply was not linked to outreach';end if;
 if contact_attendance.ingest(iid,phone||'@s.whatsapp.net',msg_id,now(),true)<>cid then raise exception 'Replay created another chat';end if;
 if not exists(select 1 from contact_attendance.cycles where id=cid and status='ai' and closed_at is null) then raise exception 'Test not in AI queue';end if;
 -- Start the inbound AI pipeline without provider messages or HTTP requests.
 insert into contact_attendance.ai_jobs(cycle_id,agent_id,message_ids,token_hash) values(cid,a,'{}',extensions.digest(token,'sha256'));
 r:=public.contact_ai_job(token,'start');
 if r->'messages'->0->>'body'<>'Rollback fixture, never sent' or r->'messages'->0->>'direction'<>'out' then raise exception 'Opening message missing from AI context';end if;
 if not exists(select 1 from jsonb_array_elements(contact_attendance.stored_snapshot()) c where c->>'cycle_id'=cid::text and c->'messages'->0->>'body'='Rollback fixture, never sent') then raise exception 'Opening missing from chat view';end if;
 if r->>'ok'<>'true' or r->'agent'->'billingLookup'->>'test_mode'<>'true' then raise exception 'Inbound AI did not receive test context';end if;
 r:=contact_attendance.billing_lookup(iid,phone||'@s.whatsapp.net','[]');
 if r->>'state'<>'cpf_required' then raise exception 'CPF not requested';end if;
 r:=contact_attendance.billing_lookup(iid,phone||'@s.whatsapp.net','[{"direction":"in","body":"12345678901"}]');
 if r->>'state'<>'not_verified' or r->>'test_mode'<>'true' then raise exception 'Real CPF escaped isolated lookup';end if;
 r:=contact_attendance.billing_lookup(iid,phone||'@s.whatsapp.net','[{"direction":"in","body":"00000000000"}]');
 if r->>'state'<>'birth_required' then raise exception 'Birth not requested';end if;
 r:=contact_attendance.billing_lookup(iid,phone||'@s.whatsapp.net','[{"direction":"in","body":"00000000000"},{"direction":"in","body":"01/01/1990"}]');
 if r->>'state'<>'verified' or r->'pending'->0->>'contract'<>'TESTE-0001' then raise exception 'Fixture not verified';end if;
 update contact_billing.tests set expires_at=now()-interval '1 second' where id=rid;
 r:=contact_attendance.billing_lookup(iid,phone||'@s.whatsapp.net','[]');
 if r->>'state'<>'test_expired' then raise exception 'Expired test reached live lookup';end if;
 perform public.contact_billing_test('finish',jsonb_build_object('request',rid));
 if not exists(select 1 from contact_attendance.cycles where id=cid and status='closed' and closed_at is not null) then raise exception 'Finish failed';end if;
 if has_function_privilege('anon','public.contact_billing_test(text,jsonb)','execute') then raise exception 'Anon grant';end if;
end;$test$;
rollback;
select (select count(*) from contact_billing.tests) as persisted_tests,(select running from contact_billing.control where id) as production_running;
