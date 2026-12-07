-- Documentos (PDF, Word...) na tela de atendimento: mostram "[Documento] nome.pdf" (e a legenda) em vez de
-- "[Mensagem ou mídia]". Vale para os enviados pela equipe e para os que o cliente manda.
-- Só troca o texto exibido em contact_attendance.stored_snapshot; o resto da função fica igual.
do $mig$
declare
  v_def text := pg_get_functiondef('contact_attendance.stored_snapshot'::regproc);
  v_old text := $o$when m."messageType"='imageMessage' then '[Imagem]' else '[Mensagem ou mídia]' end$o$;
  v_new text := $n$when m."messageType"='imageMessage' then '[Imagem]' when m."messageType" in ('documentMessage','documentWithCaptionMessage') then '[Documento] '||coalesce(nullif(m.message#>>'{documentMessage,fileName}',''),nullif(m.message#>>'{documentWithCaptionMessage,message,documentMessage,fileName}',''),'arquivo')||coalesce(E'\n'||nullif(m.message#>>'{documentMessage,caption}',''),E'\n'||nullif(m.message#>>'{documentWithCaptionMessage,message,documentMessage,caption}',''),'') else '[Mensagem ou mídia]' end$n$;
begin
  if position(v_old in v_def) = 0 then raise exception 'stored_snapshot mudou; revisar esta migração'; end if;
  execute replace(v_def, v_old, v_new);
end
$mig$;
