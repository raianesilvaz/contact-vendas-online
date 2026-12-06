-- Desfaz 20261206210000_meta_attendance_reopen_ai.sql.
drop trigger if exists conversations_reopen_as_new on meta_attendance.conversations;
drop function if exists meta_attendance.reopen_as_new();
