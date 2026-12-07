-- Áudios e imagens que o WhatsApp marca como "editados" (status EDITED) chegam na Evolution sem o conteúdo
-- e ela grava message = null por cima da mensagem original. Sem a chave da mídia, o CONTACT não consegue
-- mais buscar o arquivo no WhatsApp ("Imagem indisponível"). Esta trava mantém o conteúdo original
-- nesse caso. Não guarda arquivo nenhum: só não deixa apagar os dados que a própria Evolution já tinha.
create function contact_attendance.keep_edited_message_content() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'EDITED' and (new.message is null or jsonb_typeof(new.message) = 'null')
     and jsonb_typeof(old.message) = 'object' then
    new.message := old.message;
  end if;
  return new;
end $$;
revoke all on function contact_attendance.keep_edited_message_content() from public, anon, authenticated;

create trigger contact_keep_edited_message_content
  before update on evolution."Message"
  for each row execute function contact_attendance.keep_edited_message_content();
