INSERT INTO evolution."Instance" VALUES('fixture','open');
INSERT INTO contact_guardian.events(event_id,instance_id,process_id,observed_at,stage,message_id,jid_kind,from_me) VALUES
(gen_random_uuid(),'fixture','test',now()-interval '5 minutes','upsert_received','missing','lid',false),
(gen_random_uuid(),'fixture','test',now()-interval '5 minutes','upsert_received','saved','lid',false),
(gen_random_uuid(),'fixture','test',now()-interval '4 minutes','persisted','saved','lid',false),
(gen_random_uuid(),'fixture','test',now()-interval '5 minutes','upsert_received','outgoing','phone',true),
(gen_random_uuid(),'fixture','test',now()-interval '5 minutes','upsert_received','group','group',false),
(gen_random_uuid(),'fixture','test',now(),'heartbeat',null,null,null);
DO $$ DECLARE r jsonb; BEGIN
 r=contact_guardian.check_monitor();
 IF (r->>'pending_messages')::int<>1 OR (r->>'sensors_missing')::int<>0 OR (r->>'recovery_enabled')::boolean THEN RAISE EXCEPTION 'guardian_pending_test_failed: %',r; END IF;
END $$;
INSERT INTO contact_guardian.events(event_id,instance_id,process_id,observed_at,stage,message_id,jid_kind,from_me) VALUES(gen_random_uuid(),'fixture','test',now(),'persisted','missing','lid',false);
DO $$ DECLARE r jsonb; BEGIN
 r=contact_guardian.check_monitor();
 IF (r->>'pending_messages')::int<>0 THEN RAISE EXCEPTION 'guardian_resolution_test_failed'; END IF;
 IF has_table_privilege('contact_evolution','contact_guardian.events','SELECT') OR has_table_privilege('anon','contact_guardian.events','INSERT') THEN RAISE EXCEPTION 'guardian_privilege_test_failed'; END IF;
END $$;
DELETE FROM contact_guardian.events WHERE stage='heartbeat';
DO $$ DECLARE r jsonb; BEGIN
 r=contact_guardian.check_monitor();
 IF (r->>'sensors_missing')::int<>1 OR NOT EXISTS(SELECT 1 FROM contact_guardian.runs WHERE status='monitoring_unavailable') THEN RAISE EXCEPTION 'guardian_missing_sensor_test_failed'; END IF;
END $$;
SET LOCAL ROLE contact_evolution;
INSERT INTO contact_guardian.events(event_id,instance_id,process_id,observed_at,stage,metadata) VALUES('00000000-0000-4000-8000-000000000109','fixture','test',now(),'heartbeat','{}') ON CONFLICT DO NOTHING;
RESET ROLE;
ROLLBACK;
