create table contact_attendance.contact_labels (
 instance_id text not null, remote_jid text not null,
 label_id uuid not null references public.attendance_labels(id) on delete cascade,
 updated_by uuid references public.profiles(id) on delete set null,
 updated_at timestamptz not null default now(),
 primary key(instance_id,remote_jid,label_id)
);
alter table contact_attendance.contact_labels enable row level security;
revoke all on contact_attendance.contact_labels from public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.contact_attendance_label_snapshot()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from (
 select q.cycle_id,jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'color',a.color) order by a.name) labels
 from public.contact_attendance_queue_v4() q join evolution."Instance" i on i.name=q.instance_name
 join contact_attendance.contact_labels l on l.instance_id=i.id and l.remote_jid=q.jid
 join public.attendance_labels a on a.id=l.label_id group by q.cycle_id
 ) t
$function$
;

CREATE OR REPLACE FUNCTION public.contact_attendance_labels(p_cycle uuid, p_label uuid DEFAULT NULL::uuid, p_apply boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c contact_attendance.cycles; r text; editable boolean; result jsonb;
begin
 select role into r from public.profiles where id=(select auth.uid()) and active=true and (role='admin' or attendance_enabled is true);
 if r is null then raise exception 'Sem autorização' using errcode='42501'; end if;
 select * into c from contact_attendance.cycles where id=p_cycle for update;
 if not found or (r<>'admin' and c.closed_at is not null) then raise exception 'Atendimento indisponível' using errcode='42501'; end if;
 editable:=r='admin' or (c.status='human' and c.closed_at is null and c.assigned_to=auth.uid());
 if p_apply is not null then
   if not editable then raise exception 'Assuma o atendimento para alterar etiquetas' using errcode='42501'; end if;
   if p_label is null or not exists(select 1 from public.attendance_labels where id=p_label) then raise exception 'Etiqueta indisponível'; end if;
   if p_apply then
     insert into contact_attendance.contact_labels(instance_id,remote_jid,label_id,updated_by)
     values(c.instance_id,c.remote_jid,p_label,auth.uid()) on conflict(instance_id,remote_jid,label_id) do nothing;
   else
     delete from contact_attendance.contact_labels where instance_id=c.instance_id and remote_jid=c.remote_jid and label_id=p_label;
   end if;
 end if;
 select jsonb_build_object('editable',editable,
 'available',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'color',color) order by name) from public.attendance_labels),'[]'::jsonb),
 'applied',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'color',a.color) order by a.name)
 from contact_attendance.contact_labels l join public.attendance_labels a on a.id=l.label_id
 where l.instance_id=c.instance_id and l.remote_jid=c.remote_jid),'[]'::jsonb)) into result;
 return result;
end $function$
;

revoke all on function public.contact_attendance_labels(uuid,uuid,boolean) from public,anon;
grant execute on function public.contact_attendance_labels(uuid,uuid,boolean) to authenticated;
revoke all on function public.contact_attendance_label_snapshot() from public,anon;
grant execute on function public.contact_attendance_label_snapshot() to authenticated;
