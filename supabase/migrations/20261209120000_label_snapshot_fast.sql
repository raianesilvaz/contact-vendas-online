-- Etiquetas da fila: mesma saída, mas calcula as chaves do cliente uma vez por conversa
-- (antes levava ~1,5 s por chamada e atrasava a atualização de 5 em 5 s da tela).
create or replace function public.contact_attendance_label_snapshot()
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
 with x as materialized (
   select q.cycle_id from public.contact_attendance_queue_v4() q
   union
   select mc.id from meta_attendance.conversations mc where mc.status='open' and meta_attendance.can_attend()
 ),
 k as materialized (
   select x.cycle_id, unnest(contact_attendance.customer_keys(x.cycle_id)) ckey from x
 ),
 l as materialized (
   select distinct k.cycle_id, cl.label_id
     from k join contact_attendance.customer_labels cl on cl.customer_key = k.ckey
 )
 select coalesce(jsonb_agg(to_jsonb(z)),'[]'::jsonb) from (
   select l.cycle_id, jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'color',a.color) order by a.name) labels
     from l join public.attendance_labels a on a.id = l.label_id
    group by l.cycle_id
 ) z
$function$;
