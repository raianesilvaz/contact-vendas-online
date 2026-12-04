alter table contact_attendance.cycles
 add column resolution_reason_id uuid references public.attendance_resolution_reasons(id) on delete set null,
 add column resolution_reason text;

create function contact_attendance.finish_with_reason(p_id uuid,p_reason uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare reason_name text;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid() and active and (role='admin' or attendance_enabled)) then return false; end if;
 select name into reason_name from public.attendance_resolution_reasons where id=p_reason for share;
 if not found then raise exception 'Selecione um motivo de resolução válido' using errcode='22023'; end if;
 if not contact_attendance.finish_owned(p_id) then return false; end if;
 update contact_attendance.cycles set resolution_reason_id=p_reason,resolution_reason=reason_name where id=p_id;
 return true;
end $$;
revoke all on function contact_attendance.finish_with_reason(uuid,uuid) from public,anon,authenticated;
grant execute on function contact_attendance.finish_with_reason(uuid,uuid) to authenticated;
create function public.contact_attendance_finish_with_reason(p_id uuid,p_reason uuid)
returns boolean language sql set search_path='' as $$ select contact_attendance.finish_with_reason(p_id,p_reason) $$;
revoke all on function public.contact_attendance_finish_with_reason(uuid,uuid) from public,anon;
grant execute on function public.contact_attendance_finish_with_reason(uuid,uuid) to authenticated;

create function contact_attendance.history_with_reasons(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb;
begin
 -- Existing history function enforces access and filters all returned cycles.
 items:=contact_attendance.history_access(p_id);
 return coalesce((select jsonb_agg(item || jsonb_build_object('resolution_reason',c.resolution_reason) order by ord)
 from jsonb_array_elements(items) with ordinality as x(item,ord)
 join contact_attendance.cycles c on c.id=(item->>'id')::uuid),'[]'::jsonb);
end $$;
revoke all on function contact_attendance.history_with_reasons(uuid) from public,anon,authenticated;
grant execute on function contact_attendance.history_with_reasons(uuid) to authenticated;
create or replace function public.contact_attendance_history(p_id uuid)
returns jsonb language sql stable set search_path='' as $$ select contact_attendance.history_with_reasons(p_id) $$;
