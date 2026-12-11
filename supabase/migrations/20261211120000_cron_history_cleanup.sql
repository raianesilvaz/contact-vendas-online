-- Limpeza diária do histórico de execuções do pg_cron (cron.job_run_details).
-- Motivo: as rotinas de Atendimento rodam a cada 5 s e geram ~45 mil linhas/dia
-- (~7-8 MB/dia) sem nenhuma limpeza; em 2026-12-11 a tabela já ocupava 81 MB (27% do banco).
-- Mantém os últimos 3 dias para diagnóstico. Não toca em dados de clientes, vendas ou atendimentos.
-- Apaga em lotes para não travar a tabela enquanto as rotinas continuam gravando.

CREATE OR REPLACE FUNCTION public.contact_cleanup_cron_history()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = cron, pg_catalog
AS $$
DECLARE
  removed integer := 0;
  batch integer;
BEGIN
  LOOP
    DELETE FROM cron.job_run_details
    WHERE runid IN (
      SELECT runid FROM cron.job_run_details
      WHERE end_time < now() - interval '3 days'
      LIMIT 20000
    );
    GET DIAGNOSTICS batch = ROW_COUNT;
    removed := removed + batch;
    EXIT WHEN batch = 0;
  END LOOP;
  RETURN removed;
END;
$$;

REVOKE ALL ON FUNCTION public.contact_cleanup_cron_history() FROM PUBLIC, anon, authenticated;

-- Todo dia às 06:15 UTC (03:15 em Brasília), fora do expediente.
SELECT cron.schedule('contact-cron-history-cleanup', '15 6 * * *', 'SELECT public.contact_cleanup_cron_history();');
