-- Integration test uses synthetic attendance IDs only. Evolution remains read-only.
begin;
do $$
declare iid text; adm uuid; prefix text:='restore-test-'||extensions.gen_random_uuid();
 jid text:='5511000000000@s.whatsapp.net'; human_jid text:='5511000000001@s.whatsapp.net'; closed_jid text:='5511000000002@s.whatsapp.net';
 cid uuid; same_id uuid; human_cycle uuid; closed_cycle uuid; result jsonb; before_count bigint; after_count bigint;
begin
 select b.instance_id into iid from contact_attendance.agent_bindings b join evolution."Instance" i on i.id=b.instance_id where b.enabled and i."connectionStatus"='open' limit 1;
 if iid is null then raise exception 'No connected test context'; end if;
 if exists(select 1 from contact_attendance.cycles where instance_id=iid and remote_jid in(jid,human_jid,closed_jid)) then raise exception 'Fixture JIDs already in use'; end if;
 select id into adm from public.profiles where role='admin' and active limit 1;
 cid:=contact_attendance.ingest(iid,jid,prefix||'-new',now()-interval '1 minute',true);
 if cid is null or not exists(select 1 from contact_attendance.cycles where id=cid and status='ai') then raise exception 'New chat not routed to AI'; end if;
 same_id:=contact_attendance.ingest(iid,jid,prefix||'-new',now()-interval '1 minute',true);
 if same_id<>cid or (select count(*) from contact_attendance.message_links where message_id=prefix||'-new')<>1 then raise exception 'Duplicate message/chat'; end if;
 same_id:=contact_attendance.ingest(iid,jid,prefix||'-history',now()-interval '30 minutes',true);
 if same_id<>cid or not exists(select 1 from contact_attendance.cycles where id=cid and opened_at<=now()-interval '30 minutes') then raise exception 'Late history lost existing context'; end if;
 insert into contact_attendance.cycles(instance_id,remote_jid,status,assigned_to,opened_at) values(iid,human_jid,'human',adm,now()-interval '10 minutes') returning id into human_cycle;
 same_id:=contact_attendance.ingest(iid,human_jid,prefix||'-human',now()-interval '20 minutes',true);
 if same_id<>human_cycle or not exists(select 1 from contact_attendance.cycles where id=human_cycle and status='human' and assigned_to=adm and opened_at<=now()-interval '20 minutes') then raise exception 'Human ownership not preserved'; end if;
 insert into contact_attendance.cycles(instance_id,remote_jid,status,opened_at,closed_at) values(iid,closed_jid,'closed',now()-interval '2 hours',now()-interval '1 hour') returning id into closed_cycle;
 same_id:=contact_attendance.ingest(iid,closed_jid,prefix||'-closed',now()-interval '90 minutes',true);
 if same_id<>closed_cycle or not exists(select 1 from contact_attendance.cycles where id=closed_cycle and status='closed' and closed_at is not null) then raise exception 'Closed history reopened'; end if;
 -- New incoming after closure starts a separate AI cycle.
 same_id:=contact_attendance.ingest(iid,closed_jid,prefix||'-after-close',now()-interval '1 minute',true);
 if same_id=closed_cycle or same_id is null then raise exception 'New chat after closure not created'; end if;
 select count(*) into before_count from contact_attendance.message_links;
 result:=contact_attendance.recover_messages(iid,10000);
 if result->>'windowHours'<>'9' or result->>'source'<>'evolution' then raise exception 'Wrong recovery window/source'; end if;
 select count(*) into before_count from contact_attendance.message_links;
 perform contact_attendance.recover_messages(iid,10000);
 select count(*) into after_count from contact_attendance.message_links;
 if before_count<>after_count then raise exception 'Second restore was not idempotent'; end if;
 perform set_config('request.jwt.claim.sub','',true);
 begin perform public.contact_restore_number_messages((select name from evolution."Instance" where id=iid));raise exception 'Non-admin accepted';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',adm::text,true);
 result:=public.contact_restore_number_messages((select name from evolution."Instance" where id=iid));
 if result->>'busy'='true' then raise exception 'Manual restore lock error'; end if;
 -- The dispatcher and send preflight must both ignore inbound preceding a later reply.
 if position('answered."messageTimestamp">m."messageTimestamp"' in pg_get_functiondef('contact_attendance.dispatch_ai()'::regprocedure))=0 then raise exception 'Replay protection absent in dispatch'; end if;
 if position('answered."messageTimestamp">e."messageTimestamp"' in pg_get_functiondef('public.contact_ai_job(text,text,jsonb)'::regprocedure))=0 then raise exception 'Replay protection absent in preflight'; end if;
end $$;
rollback;
select 'New AI routing, preserved context/ownership, closed history, deduplication, replay guards and admin access passed; fixture rolled back' as validation;
