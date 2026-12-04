create or replace function contact_billing.link_reply() returns trigger language plpgsql security definer set search_path='' as $$
declare m record; v_phone text; linked uuid; kind text; cycle_status text;
begin
 select key into m from evolution."Message" where id=new.message_id and "instanceId"=new.instance_id;
 if m.key->>'fromMe' is distinct from 'false' then return new;end if;
 v_phone:=contact_billing.phone(split_part(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'@',1));
 if v_phone is null then return new;end if;
 select status into cycle_status from contact_attendance.cycles where id=new.cycle_id;
 -- Recovered closed history must not claim a new outreach.
 if cycle_status='closed' then return new;end if;
 select id into linked from contact_billing.jobs j where j.instance_id=new.instance_id and j.phone=v_phone and j.cycle_id is null and j.state in ('sending','sent','uncertain') and j.created_at<=new.message_at+interval '1 second' order by j.created_at desc limit 1 for update;
 if linked is not null then
  update contact_billing.jobs set cycle_id=new.cycle_id where id=linked;
  insert into contact_attendance.internal_notes(cycle_id,body) values(new.cycle_id,'Cliente respondeu à cobrança automática. Mensagem inicial preservada no histórico; atendimento iniciado na resposta.');
 end if;
 linked:=null;
 select id into linked from contact_billing.tests t where t.instance_id=new.instance_id and t.phone=v_phone and t.cycle_id is null and t.state in ('sending','sent','uncertain') and t.created_at<=new.message_at+interval '1 second' order by t.created_at desc limit 1 for update;
 if linked is not null then
  update contact_billing.tests set cycle_id=new.cycle_id where id=linked;
  insert into contact_attendance.internal_notes(cycle_id,body) values(new.cycle_id,'TESTE DE COBRANÇA: fatura fictícia de R$ 99,90, contrato TESTE-0001. CPF: 00000000000. Nascimento: 01/01/1990. Atendimento iniciado na resposta.');
 end if;
 return new;
end$$;
