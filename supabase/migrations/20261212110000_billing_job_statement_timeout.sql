-- Cobranças automáticas: o worker chama contact_billing_job como anon (statement_timeout=3s).
-- contact_billing.candidates() passou a levar ~3,3 s, e as etapas start/prepare eram canceladas
-- (HTTP 500 → pre_send_failed). O PostgREST aplica o statement_timeout configurado na função.
alter function public.contact_billing_job(text,text,jsonb) set statement_timeout = '15s';
notify pgrst, 'reload schema';
