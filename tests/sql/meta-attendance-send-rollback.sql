drop function if exists public.meta_attendance_send(uuid, uuid, text, text, text, text);
drop index if exists meta_attendance.messages_request_idx;
alter table meta_attendance.messages drop column if exists request_id, drop column if exists sent_by;
