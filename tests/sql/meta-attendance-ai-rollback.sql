alter table meta_attendance.channels drop column if exists agent_id cascade;
alter table meta_attendance.messages drop column if exists ai_claimed_at;
drop function if exists public.meta_attendance_ai_claim(uuid), public.meta_attendance_channels(), public.meta_attendance_set_agent(uuid, uuid);
