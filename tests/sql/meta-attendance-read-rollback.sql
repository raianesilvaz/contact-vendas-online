drop function if exists public.meta_attendance_history(uuid), public.meta_attendance_finish(uuid),
  public.meta_attendance_return_ai(uuid), public.meta_attendance_claim(uuid), public.meta_attendance_queue();
drop function if exists meta_attendance.can_attend();
