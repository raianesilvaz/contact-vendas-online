-- Cobrança: a resposta do cliente não era ligada ao card enviado quando o WhatsApp identifica o número
-- sem o 9 (ex.: 553491483648) e a cobrança foi enviada com o 9 (5534991483648). Sem a ligação, o card
-- com os dados da fatura não aparecia no histórico da conversa nem chegava ao agente de Cobrança.
-- Agora compara também pela forma canônica (com o 9). Religa as conversas abertas afetadas.

create or replace function contact_billing.link_reply()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare m record; v_phone text; v_canon text; linked uuid; cycle_status text;
begin
 select key into m from evolution."Message" where id=new.message_id and "instanceId"=new.instance_id;
 if m.key->>'fromMe' is distinct from 'false' then return new;end if;
 v_phone:=contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1));
 if v_phone is null then return new;end if;
 v_canon:=contact_attendance.canon_phone(v_phone);
 select status into cycle_status from contact_attendance.cycles where id=new.cycle_id;
 -- Recovered closed history must not claim a new outreach.
 if cycle_status='closed' then return new;end if;
 select id into linked from contact_billing.jobs j where j.instance_id=new.instance_id and j.phone in (v_phone,v_canon) and j.cycle_id is null and j.state in ('sending','sent','uncertain') and j.created_at<=new.message_at+interval '1 second' order by j.created_at desc limit 1 for update;
 if linked is not null then
  update contact_billing.jobs set cycle_id=new.cycle_id where id=linked;
  insert into contact_attendance.internal_notes(cycle_id,body) values(new.cycle_id,'Cliente respondeu à cobrança automática. Mensagem inicial preservada no histórico; atendimento iniciado na resposta.');
 end if;
 linked:=null;
 select id into linked from contact_billing.tests t where t.instance_id=new.instance_id and t.phone in (v_phone,v_canon) and t.cycle_id is null and t.state in ('sending','sent','uncertain') and t.created_at<=new.message_at+interval '1 second' order by t.created_at desc limit 1 for update;
 if linked is not null then
  update contact_billing.tests set cycle_id=new.cycle_id where id=linked;
  insert into contact_attendance.internal_notes(cycle_id,body) values(new.cycle_id,'TESTE DE COBRANÇA: fatura fictícia de R$ 99,90, contrato TESTE-0001. CPF: 00000000000. Nascimento: 01/01/1990. Atendimento iniciado na resposta.');
 end if;
 return new;
end$function$;

-- Conversas abertas que ficaram sem o card (cobrança enviada até 3 dias antes da resposta).
do $$
declare r record;
begin
 for r in
  select distinct on (j.id) c.id cycle_id, j.id job_id
    from contact_attendance.cycles c
    cross join lateral (select x from unnest(contact_attendance.customer_keys(c.id)) x where x ~ '^[0-9]+$' limit 1) k
    join contact_billing.jobs j on j.instance_id=c.instance_id and j.cycle_id is null and j.state in ('sending','sent','uncertain')
     and contact_attendance.canon_phone(j.phone)=k.x and j.created_at<=c.opened_at+interval '1 second' and j.created_at>c.opened_at-interval '3 days'
   where c.closed_at is null and c.status<>'closed'
     and not exists(select 1 from contact_billing.jobs o where o.cycle_id=c.id)
   order by j.id, c.opened_at
 loop
  update contact_billing.jobs set cycle_id=r.cycle_id where id=r.job_id and cycle_id is null;
  insert into contact_attendance.internal_notes(cycle_id,body) values(r.cycle_id,'Cliente respondeu à cobrança automática. Mensagem inicial preservada no histórico; atendimento iniciado na resposta.');
 end loop;
end $$;
