-- Desfaz 20261206200000_meta_attendance_ai_reply.sql (IA automatica no canal oficial).
drop function if exists public.meta_attendance_ai_start(text, text);
drop function if exists public.meta_attendance_ai_reply(uuid, text, text, text, text, text, jsonb, text, text);
drop function if exists public.meta_attendance_ai_usage(uuid, jsonb);
drop index if exists meta_attendance.messages_ai_reply_idx;
alter table meta_attendance.messages drop column if exists ai_reply_to;
alter table meta_attendance.conversations drop column if exists handoff_at, drop column if exists handoff_reason,
  drop column if exists handoff_summary, drop column if exists handoff_details;
