-- Canal oficial: atendimento finalizado que o cliente reabre volta para a fila da IA.
-- Antes: finalizar fechava a conversa mas mantinha handler 'human' e o atendente; a nova mensagem
-- do cliente reabria a conversa direto em "Minhas", sem a IA. Agora toda reabertura comeca um
-- atendimento novo: sem dono, com a IA do canal e sem o resumo de transferencia anterior.
create function meta_attendance.reopen_as_new() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'closed' and new.status = 'open' then
    new.handler := 'ai';
    new.assigned_to := null;
    new.opened_at := now();
    new.handoff_at := null;
    new.handoff_reason := null;
    new.handoff_summary := null;
    new.handoff_details := null;
  end if;
  return new;
end $$;

create trigger conversations_reopen_as_new before update of status on meta_attendance.conversations
  for each row execute function meta_attendance.reopen_as_new();
