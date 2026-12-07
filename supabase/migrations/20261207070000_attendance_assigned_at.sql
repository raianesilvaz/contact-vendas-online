-- Fila "Minhas": conversa assumida agora sobe para o topo, mesmo se a última mensagem for antiga.
-- Guarda a hora em que a conversa foi assumida (assigned_at) nos dois canais e devolve nos snapshots.
-- A tela ordena "Minhas" pela última atividade: última mensagem ou hora em que foi assumida.

alter table contact_attendance.cycles add column if not exists assigned_at timestamptz;
alter table meta_attendance.conversations add column if not exists assigned_at timestamptz;

create function contact_attendance.track_assigned_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.assigned_to is null then
    new.assigned_at := null;
  elsif tg_op = 'INSERT' or old.assigned_to is distinct from new.assigned_to then
    new.assigned_at := now();
  end if;
  return new;
end $$;

create trigger cycles_track_assigned_at before insert or update of assigned_to on contact_attendance.cycles
  for each row execute function contact_attendance.track_assigned_at();
create trigger conversations_track_assigned_at before insert or update of assigned_to on meta_attendance.conversations
  for each row execute function contact_attendance.track_assigned_at();

-- Snapshots: só acrescentam assigned_at (o resto das funções fica igual).
do $mig$
declare v_def text;
begin
  v_def := pg_get_functiondef('contact_attendance.stored_snapshot'::regproc);
  if position('to_jsonb(q)||jsonb_build_object(' in v_def) = 0 then raise exception 'stored_snapshot mudou; revisar'; end if;
  execute replace(v_def, 'to_jsonb(q)||jsonb_build_object(', 'to_jsonb(q)||jsonb_build_object(''assigned_at'',c.assigned_at,');

  v_def := pg_get_functiondef('public.meta_attendance_snapshot'::regproc);
  if position('''assigned'', c.assigned_to is not null,' in v_def) = 0 then raise exception 'meta_attendance_snapshot mudou; revisar'; end if;
  execute replace(v_def, '''assigned'', c.assigned_to is not null,', '''assigned'', c.assigned_to is not null, ''assigned_at'', c.assigned_at,');
end
$mig$;
