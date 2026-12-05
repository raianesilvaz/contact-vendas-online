-- Desfaz a fase 1 do canal Meta. Remove TODAS as conversas e mensagens do canal oficial.
drop function if exists public.meta_attendance_health();
drop function if exists public.meta_attendance_reprocess(integer);
drop function if exists public.meta_attendance_ingest(jsonb);
drop schema if exists meta_attendance cascade;
