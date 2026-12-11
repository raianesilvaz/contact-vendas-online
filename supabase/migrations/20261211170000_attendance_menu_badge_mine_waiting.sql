-- Contador do menu Atendimentos: antes somava todas as mensagens não lidas de todas as conversas visíveis
-- (para admin, as de todos os atendentes: 99+ que ninguém achava na lista). Agora conta CONVERSAS que
-- precisam da pessoa: as suas com mensagem do cliente não lida e as que aguardam atendente
-- (sem responsável, ou a IA encerrou e passou para a equipe). Mesmas regras de visibilidade da lista (queue_v4).
create or replace function public.contact_attendance_unread_total()
 returns bigint
 language sql
 stable security definer
 set search_path to ''
as $function$
 select count(*) from public.contact_attendance_queue_v4() q
 where exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and (p.role='admin' or p.attendance_enabled))
   and (q.status='waiting' or (q.status='ai' and q.ai_finished)
     or (q.status='human' and q.mine and exists(
       select 1 from contact_attendance.message_links l join evolution."Message" m on m.id=l.message_id and m."instanceId"=l.instance_id
       where l.cycle_id=q.cycle_id and m.key->>'fromMe'='false'
         and not exists(select 1 from public.contact_attendance_read_receipts r where r.user_id=auth.uid() and r.cycle_id=l.cycle_id and r.message_id=l.message_id))))
$function$;
