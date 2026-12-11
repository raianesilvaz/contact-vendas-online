-- Atendimentos: mensagem que o cliente apagou "para todos" no WhatsApp.
-- A Evolution trata o aviso de exclusão como edição: grava status EDITED e apaga o conteúdo
-- (message = null). A tela mostrava "Visualizar imagem" ou "[Mensagem ou mídia]" e o botão
-- respondia "mídia não ficou salva". Agora a bolha diz "Mensagem apagada para todos" e
-- não oferece botão de imagem/áudio. Só muda o rótulo; nenhum dado é alterado.

do $$
declare
  v_def text;
  v_fn text;
  v_deleted constant text := $d$m.status::text='EDITED' and coalesce(jsonb_typeof(m.message),'null')<>'object'$d$;
  v_body_old constant text := $o$case when m."messageType"='audioMessage' then '[Áudio]'$o$;
  v_media_old constant text := $o$'mediaType',case when m."messageType"='imageMessage' then 'image'$o$;
begin
  foreach v_fn in array array[
    'public.contact_attendance_queue_snapshot(uuid)',
    'contact_attendance.stored_snapshot()',
    'contact_attendance.history_access(uuid)'
  ] loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    if position('Mensagem apagada' in v_def) > 0 then continue; end if;

    if position(v_body_old in v_def) = 0 then raise exception '%: trecho do texto não encontrado', v_fn; end if;
    v_def := replace(v_def, v_body_old,
      'case when ' || v_deleted || $n$ then '🚫 Mensagem apagada para todos' when m."messageType"='audioMessage' then '[Áudio]'$n$);

    -- history_access não tem mediaType; as outras duas têm.
    if position(v_media_old in v_def) > 0 then
      v_def := replace(v_def, v_media_old,
        $n$'mediaType',case when $n$ || v_deleted || $n$ then null when m."messageType"='imageMessage' then 'image'$n$);
    elsif v_fn <> 'contact_attendance.history_access(uuid)' then
      raise exception '%: trecho do mediaType não encontrado', v_fn;
    end if;

    execute v_def;
  end loop;
end $$;
