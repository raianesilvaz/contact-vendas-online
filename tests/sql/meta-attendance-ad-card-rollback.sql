-- Desfaz 20261206220000_meta_attendance_ad_card.sql: reaplique as versoes anteriores de
-- meta_attendance_snapshot (20261205195511) e meta_attendance_ai_start (20261206200000), depois:
drop function if exists meta_attendance.ad_info(jsonb);
