-- Preserve the internal Evolution name for routing; expose the display name separately.
create function public.contact_attendance_queue_v4()
returns table(cycle_id uuid,instance_name text,jid text,status text,mine boolean,opened_at timestamptz,owner_name text,ai_finished boolean,instance_label text)
language sql stable security definer set search_path='' as $$
 select q.*,coalesce(nullif(trim(n.display_name),''),q.instance_name)
 from public.contact_attendance_queue_v3() q
 join evolution."Instance" i on i.name=q.instance_name
 left join contact_attendance.number_display_names n on n.instance_id=i.id
 where exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active=true and (p.role='admin' or p.attendance_enabled is true))
$$;
revoke all on function public.contact_attendance_queue_v4() from public,anon;
grant execute on function public.contact_attendance_queue_v4() to authenticated;
