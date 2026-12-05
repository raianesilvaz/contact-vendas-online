-- Dedicated private telemetry; no writes to Evolution or attendance tables.
CREATE SCHEMA IF NOT EXISTS contact_guardian;
REVOKE ALL ON SCHEMA contact_guardian FROM PUBLIC, anon, authenticated;
CREATE TABLE contact_guardian.events (
 event_id uuid PRIMARY KEY, instance_id text NOT NULL, process_id text NOT NULL,
 observed_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 stage text NOT NULL, message_id text, jid_kind text, from_me boolean,
 metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX guardian_events_time ON contact_guardian.events(received_at);
CREATE INDEX guardian_events_correlation ON contact_guardian.events(instance_id,process_id,message_id,observed_at);
CREATE TABLE contact_guardian.findings (
 instance_id text NOT NULL, process_id text NOT NULL, message_id text NOT NULL,
 first_seen timestamptz NOT NULL, last_seen timestamptz NOT NULL, last_stage text NOT NULL,
 status text NOT NULL CHECK(status IN ('pending','resolved')), checked_at timestamptz NOT NULL,
 PRIMARY KEY(instance_id,process_id,message_id)
);
CREATE TABLE contact_guardian.runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), started_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz, status text NOT NULL, summary jsonb NOT NULL DEFAULT '{}'::jsonb
);
ALTER TABLE contact_guardian.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_guardian.findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_guardian.runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA contact_guardian FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA contact_guardian TO contact_evolution;
GRANT INSERT ON contact_guardian.events TO contact_evolution;
CREATE POLICY guardian_collector_insert ON contact_guardian.events FOR INSERT TO contact_evolution WITH CHECK (true);

CREATE FUNCTION contact_guardian.check_monitor() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET statement_timeout='10s' AS $$
DECLARE run_id uuid; result jsonb; pending_count bigint; sensor_missing bigint; closed_count bigint;
BEGIN
 IF NOT pg_try_advisory_xact_lock(710903,109) THEN RETURN jsonb_build_object('status','busy'); END IF;
 INSERT INTO contact_guardian.runs(status) VALUES('running') RETURNING id INTO run_id;
 BEGIN
  WITH grouped AS (
   SELECT instance_id,process_id,message_id,min(observed_at) first_seen,max(observed_at) last_seen,
    (array_agg(stage ORDER BY observed_at DESC))[1] last_stage,
    bool_or(stage IN ('transport_received','upsert_received','handler_entered','decrypt_error','original_absent','persistence_error','persistence_disabled')) suspect,
    bool_or(stage IN ('persisted','duplicate') OR (stage='filtered' AND metadata->>'outcome' IN ('edit_event','event_type'))) terminal
   FROM contact_guardian.events
   WHERE received_at>now()-interval '24 hours' AND message_id IS NOT NULL
    AND from_me IS NOT TRUE AND jid_kind IN ('lid','phone')
   GROUP BY instance_id,process_id,message_id
  )
  INSERT INTO contact_guardian.findings(instance_id,process_id,message_id,first_seen,last_seen,last_stage,status,checked_at)
   SELECT instance_id,process_id,message_id,first_seen,last_seen,last_stage,
    CASE WHEN terminal THEN 'resolved' ELSE 'pending' END,now()
   FROM grouped WHERE suspect AND (terminal OR first_seen<now()-interval '3 minutes')
   ON CONFLICT(instance_id,process_id,message_id) DO UPDATE SET last_seen=excluded.last_seen,last_stage=excluded.last_stage,status=excluded.status,checked_at=excluded.checked_at;
  SELECT count(*) INTO pending_count FROM contact_guardian.findings WHERE status='pending' AND last_seen>now()-interval '24 hours';
  SELECT count(*) INTO sensor_missing FROM evolution."Instance" i WHERE i."connectionStatus"='open' AND NOT EXISTS (
   SELECT 1 FROM contact_guardian.events e WHERE e.instance_id=i.id AND e.stage='heartbeat' AND e.received_at>now()-interval '3 minutes');
  SELECT count(*) INTO closed_count FROM evolution."Instance" WHERE "connectionStatus"<>'open';
  result=jsonb_build_object('mode','monitor_only','recovery_enabled',false,'interval_seconds',180,'pending_messages',pending_count,'sensors_missing',sensor_missing,'disconnected_instances',closed_count);
  UPDATE contact_guardian.runs SET finished_at=now(),status=CASE WHEN sensor_missing>0 THEN 'monitoring_unavailable' WHEN pending_count>0 THEN 'attention' ELSE 'ok' END,summary=result WHERE id=run_id;
  DELETE FROM contact_guardian.events WHERE event_id IN (SELECT event_id FROM contact_guardian.events WHERE received_at<now()-interval '7 days' LIMIT 10000);
  DELETE FROM contact_guardian.findings WHERE last_seen<now()-interval '7 days';
  DELETE FROM contact_guardian.runs WHERE started_at<now()-interval '30 days';
  RETURN result;
 EXCEPTION WHEN OTHERS THEN
  UPDATE contact_guardian.runs SET finished_at=now(),status='monitoring_unavailable',summary=jsonb_build_object('error_code',SQLSTATE,'mode','monitor_only','recovery_enabled',false) WHERE id=run_id;
  RETURN jsonb_build_object('status','monitoring_unavailable','error_code',SQLSTATE);
 END;
END;
$$;
REVOKE ALL ON FUNCTION contact_guardian.check_monitor() FROM PUBLIC, anon, authenticated, contact_evolution;
SELECT cron.schedule('contact-guardian-monitor','*/3 * * * *','SELECT contact_guardian.check_monitor();');
