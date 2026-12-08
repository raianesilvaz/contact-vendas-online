-- Número oficial: a conversa aberta na tela vinha só com as últimas 60 mensagens (o começo sumia).
-- Passa a trazer até 1000; a tela mostra as mais recentes e carrega as anteriores ao rolar para cima.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.meta_attendance_queue_snapshot(uuid)'::regprocedure);
  if position('then 60 else 1 end' in v_def) > 0 then
    execute replace(v_def, 'then 60 else 1 end', 'then 1000 else 1 end');
  end if;
end $$;
