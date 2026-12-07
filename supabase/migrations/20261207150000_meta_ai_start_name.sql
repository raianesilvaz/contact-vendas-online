-- A IA do número oficial passa a receber o nome do perfil do WhatsApp do cliente (usado no texto fixo
-- quando a primeira mensagem chega sem conteúdo). Só acrescenta o campo 'name' ao retorno.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.meta_attendance_ai_start(text, text)'::regprocedure);
  if position('''name''' in v_def) > 0 then return; end if;
  v_def := replace(v_def,
    '''messages'', coalesce(v_history, ''[]''::jsonb), ''ad'', v_ad);',
    '''messages'', coalesce(v_history, ''[]''::jsonb), ''ad'', v_ad,
    ''name'', (select ct.profile_name from meta_attendance.contacts ct where ct.id = v_conv.contact_id));');
  if position('''name''' in v_def) = 0 then raise exception 'meta_attendance_ai_start: trecho não encontrado'; end if;
  execute v_def;
end $$;
