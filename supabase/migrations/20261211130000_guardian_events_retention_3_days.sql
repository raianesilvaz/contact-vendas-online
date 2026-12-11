-- Guardião: eventos passam a ser guardados por 3 dias (antes: 7).
-- Motivo: contact_guardian.events grava ~40 mil linhas/dia (~5 MB/dia); com 7 dias fica em ~35 MB.
-- Com 3 dias estabiliza em ~15 MB. Única mudança em relação à versão em produção (lida em 2026-12-11):
-- o intervalo do DELETE de contact_guardian.events, de '7 days' para '3 days'.
-- Não muda: alertas de 24 h, sinal de vida (3 min), findings (7 dias), runs (30 dias) e o histórico
-- de quedas (contact_guardian.number_outages). Efeitos aceitos: "Última mensagem recebida" fica vazio
-- para número sem mensagens há mais de 3 dias, e quedas com mais de 3 dias mostram 0 em "não puderam ser lidas".
CREATE OR REPLACE FUNCTION contact_guardian.check_monitor()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '10s'
AS $function$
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
  DELETE FROM contact_guardian.events WHERE event_id IN (SELECT event_id FROM contact_guardian.events WHERE received_at<now()-interval '3 days' LIMIT 10000);
  DELETE FROM contact_guardian.findings WHERE last_seen<now()-interval '7 days';
  DELETE FROM contact_guardian.runs WHERE started_at<now()-interval '30 days';
  RETURN result;
 EXCEPTION WHEN OTHERS THEN
  UPDATE contact_guardian.runs SET finished_at=now(),status='monitoring_unavailable',summary=jsonb_build_object('error_code',SQLSTATE,'mode','monitor_only','recovery_enabled',false) WHERE id=run_id;
  RETURN jsonb_build_object('status','monitoring_unavailable','error_code',SQLSTATE);
 END;
END;
$function$;
