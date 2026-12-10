-- Volta a funcao de envio do numero oficial para so texto (reaplica a versao de 20261206180000).
drop function if exists public.meta_attendance_send(uuid, uuid, text, text, text, text, text);
-- Em seguida, rode o "create function" de supabase/migrations/20261206180000_meta_attendance_send.sql.
