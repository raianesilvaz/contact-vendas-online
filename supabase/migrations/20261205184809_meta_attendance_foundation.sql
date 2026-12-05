-- Canal oficial do WhatsApp (Meta Cloud API) - fase 1: recebimento de mensagens.
-- Schema separado: nao altera nenhuma tabela da Evolution nem de contact_attendance.
-- As tabelas NAO ficam expostas pela API REST; o acesso e feito so pelas funcoes
-- public.meta_attendance_* abaixo, executaveis apenas pelo service_role (Worker).

create schema if not exists meta_attendance;
revoke all on schema meta_attendance from public, anon, authenticated;

-- Um registro por numero oficial (o numero de teste da Meta e o real convivem aqui).
create table meta_attendance.channels (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone_number_id text not null unique,
  waba_id text,
  display_phone_number text,
  is_test boolean not null default false,
  status text not null default 'active' check (status in ('active','paused','disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Caixa de entrada bruta: todo webhook valido e gravado como veio, antes de processar.
create table meta_attendance.webhook_events (
  id bigint generated always as identity primary key,
  payload_hash text not null unique,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  attempts integer not null default 1,
  error text
);
create index webhook_events_pending_idx on meta_attendance.webhook_events (received_at) where processed_at is null;

-- O cliente pode vir identificado por telefone (wa_id), por ID de usuario da Meta (user_id) ou pelos dois.
create table meta_attendance.contacts (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references meta_attendance.channels(id) on delete cascade,
  wa_id text,
  user_id text,
  profile_name text,
  first_seen_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  constraint contacts_has_identity check (wa_id is not null or user_id is not null)
);
create unique index contacts_channel_wa_idx on meta_attendance.contacts (channel_id, wa_id) where wa_id is not null;
create unique index contacts_channel_user_idx on meta_attendance.contacts (channel_id, user_id) where user_id is not null;

-- Uma conversa por cliente em cada numero, com o controle das janelas de atendimento.
create table meta_attendance.conversations (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references meta_attendance.channels(id) on delete cascade,
  contact_id uuid not null references meta_attendance.contacts(id) on delete cascade,
  status text not null default 'open' check (status in ('open','closed')),
  handler text not null default 'ai' check (handler in ('ai','human')),
  assigned_to uuid,
  opened_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  last_message_at timestamptz,
  service_window_expires_at timestamptz,   -- 24h apos a ultima mensagem do cliente
  entry_point_at timestamptz,              -- quando veio de anuncio (referral)
  entry_point_source text,
  ctwa_clid text,
  referral jsonb,
  free_window_expires_at timestamptz,      -- preenchido na fase de envio
  unique (channel_id, contact_id)
);

create table meta_attendance.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references meta_attendance.conversations(id) on delete cascade,
  channel_id uuid not null references meta_attendance.channels(id) on delete cascade,
  direction text not null check (direction in ('in','out')),
  wamid text,
  type text not null default 'text',
  body text,
  media jsonb,
  raw jsonb,
  status text not null default 'received' check (status in ('received','pending','sent','delivered','read','failed')),
  error_code integer,
  error_title text,
  message_at timestamptz not null,
  status_updated_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index messages_channel_wamid_idx on meta_attendance.messages (channel_id, wamid) where wamid is not null;
create index messages_conversation_idx on meta_attendance.messages (conversation_id, message_at);

-- Historico de status (enviado/entregue/lido/falhou) e cobranca informada pela Meta.
create table meta_attendance.status_events (
  id bigint generated always as identity primary key,
  channel_id uuid not null references meta_attendance.channels(id) on delete cascade,
  wamid text not null,
  status text not null,
  event_at timestamptz not null,
  error_code integer,
  error_title text,
  pricing jsonb,
  raw jsonb not null,
  unique (channel_id, wamid, status)
);

alter table meta_attendance.channels enable row level security;
alter table meta_attendance.webhook_events enable row level security;
alter table meta_attendance.contacts enable row level security;
alter table meta_attendance.conversations enable row level security;
alter table meta_attendance.messages enable row level security;
alter table meta_attendance.status_events enable row level security;

create function meta_attendance.status_rank(p_status text) returns integer
language sql immutable set search_path = '' as $$
  select case p_status
    when 'pending' then 0 when 'received' then 0 when 'sent' then 1
    when 'delivered' then 2 when 'read' then 3 when 'failed' then 9 else -1 end
$$;

create function meta_attendance.message_body(p_msg jsonb) returns text
language sql immutable set search_path = '' as $$
  select coalesce(
    p_msg->'text'->>'body',
    p_msg->'button'->>'text',
    p_msg->'interactive'->'button_reply'->>'title',
    p_msg->'interactive'->'list_reply'->>'title',
    p_msg->'image'->>'caption',
    p_msg->'video'->>'caption',
    p_msg->'document'->>'caption',
    '[' || coalesce(p_msg->>'type', 'mensagem') || ']'
  )
$$;

-- Processa um evento ja gravado. Idempotente: reprocessar o mesmo evento nao duplica nada.
create function meta_attendance.process_event(p_event_id bigint, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_entry jsonb; v_change jsonb; v_value jsonb; v_msg jsonb; v_status jsonb; v_contact jsonb;
  v_pnid text; v_channel uuid; v_contact_id uuid; v_conv_id uuid; v_msg_id uuid;
  v_wa text; v_uid text; v_name text; v_at timestamptz; v_referral jsonb; v_new text;
  v_new_msgs int := 0; v_dup_msgs int := 0; v_skipped int := 0; v_stats int := 0; v_unknown int := 0;
begin
  for v_entry in select e from jsonb_array_elements(coalesce(p_payload->'entry', '[]'::jsonb)) as t(e) loop
    for v_change in select c from jsonb_array_elements(coalesce(v_entry->'changes', '[]'::jsonb)) as t(c) loop
      if v_change->>'field' is distinct from 'messages' then continue; end if;
      v_value := v_change->'value';
      v_pnid := v_value->'metadata'->>'phone_number_id';
      v_channel := null;
      select ch.id into v_channel from meta_attendance.channels ch
        where ch.phone_number_id = v_pnid and ch.status <> 'disabled';
      if v_channel is null then v_unknown := v_unknown + 1; continue; end if;

      for v_msg in select m from jsonb_array_elements(coalesce(v_value->'messages', '[]'::jsonb)) as t(m) loop
        v_wa := nullif(v_msg->>'from', '');
        v_uid := nullif(v_msg->>'from_user_id', '');
        if v_wa is null and v_uid is null then v_skipped := v_skipped + 1; continue; end if;
        v_at := to_timestamp((v_msg->>'timestamp')::bigint);

        v_contact := null;
        select t.c into v_contact from jsonb_array_elements(coalesce(v_value->'contacts', '[]'::jsonb)) as t(c)
          where (v_wa is not null and t.c->>'wa_id' = v_wa) or (v_uid is not null and t.c->>'user_id' = v_uid) limit 1;
        v_name := v_contact->'profile'->>'name';

        v_contact_id := null;
        select ct.id into v_contact_id from meta_attendance.contacts ct
          where ct.channel_id = v_channel
            and ((v_uid is not null and ct.user_id = v_uid) or (v_wa is not null and ct.wa_id = v_wa))
          order by (ct.user_id = v_uid) desc nulls last limit 1;
        if v_contact_id is null then
          begin
            insert into meta_attendance.contacts (channel_id, wa_id, user_id, profile_name, first_seen_at, last_inbound_at)
            values (v_channel, v_wa, v_uid, v_name, v_at, v_at) returning id into v_contact_id;
          exception when unique_violation then
            select ct.id into v_contact_id from meta_attendance.contacts ct
              where ct.channel_id = v_channel
                and ((v_uid is not null and ct.user_id = v_uid) or (v_wa is not null and ct.wa_id = v_wa)) limit 1;
          end;
        end if;
        update meta_attendance.contacts set
          wa_id = coalesce(wa_id, v_wa), user_id = coalesce(user_id, v_uid),
          profile_name = coalesce(v_name, profile_name),
          last_inbound_at = greatest(coalesce(last_inbound_at, v_at), v_at)
        where id = v_contact_id;

        insert into meta_attendance.conversations
          (channel_id, contact_id, opened_at, last_inbound_at, last_message_at, service_window_expires_at)
        values (v_channel, v_contact_id, v_at, v_at, v_at, v_at + interval '24 hours')
        on conflict (channel_id, contact_id) do update set
          last_inbound_at = greatest(coalesce(meta_attendance.conversations.last_inbound_at, excluded.last_inbound_at), excluded.last_inbound_at),
          last_message_at = greatest(coalesce(meta_attendance.conversations.last_message_at, excluded.last_message_at), excluded.last_message_at),
          service_window_expires_at = greatest(coalesce(meta_attendance.conversations.service_window_expires_at, excluded.service_window_expires_at), excluded.service_window_expires_at),
          status = 'open'
        returning id into v_conv_id;

        v_referral := v_msg->'referral';
        if jsonb_typeof(v_referral) = 'object' then
          update meta_attendance.conversations set
            entry_point_at = v_at, entry_point_source = v_referral->>'source_type',
            ctwa_clid = v_referral->>'ctwa_clid', referral = v_referral
          where id = v_conv_id and (entry_point_at is null or v_at >= entry_point_at);
        end if;

        v_msg_id := null;
        insert into meta_attendance.messages
          (conversation_id, channel_id, direction, wamid, type, body, media, raw, status, message_at)
        values (v_conv_id, v_channel, 'in', v_msg->>'id', coalesce(v_msg->>'type', 'unknown'),
          meta_attendance.message_body(v_msg),
          case when v_msg->>'type' in ('image','audio','video','document','sticker') then v_msg->(v_msg->>'type') end,
          v_msg, 'received', v_at)
        on conflict (channel_id, wamid) where wamid is not null do nothing
        returning id into v_msg_id;
        if v_msg_id is null then v_dup_msgs := v_dup_msgs + 1; else v_new_msgs := v_new_msgs + 1; end if;
      end loop;

      for v_status in select s from jsonb_array_elements(coalesce(v_value->'statuses', '[]'::jsonb)) as t(s) loop
        if nullif(v_status->>'id', '') is null or nullif(v_status->>'status', '') is null then continue; end if;
        v_at := to_timestamp((v_status->>'timestamp')::bigint);
        v_new := v_status->>'status';
        insert into meta_attendance.status_events (channel_id, wamid, status, event_at, error_code, error_title, pricing, raw)
        values (v_channel, v_status->>'id', v_new, v_at,
          (v_status->'errors'->0->>'code')::integer, v_status->'errors'->0->>'title', v_status->'pricing', v_status)
        on conflict (channel_id, wamid, status) do nothing;
        if v_new in ('sent','delivered','read','failed') then
          update meta_attendance.messages set
            status = v_new, status_updated_at = v_at,
            error_code = case when v_new = 'failed' then (v_status->'errors'->0->>'code')::integer else error_code end,
            error_title = case when v_new = 'failed' then v_status->'errors'->0->>'title' else error_title end
          where channel_id = v_channel and wamid = v_status->>'id' and direction = 'out'
            and meta_attendance.status_rank(v_new) > meta_attendance.status_rank(status);
        end if;
        v_stats := v_stats + 1;
      end loop;
    end loop;
  end loop;

  update meta_attendance.webhook_events set processed_at = now(), error = null where id = p_event_id;
  return jsonb_build_object('messages_new', v_new_msgs, 'messages_duplicate', v_dup_msgs, 'messages_skipped', v_skipped,
    'statuses', v_stats, 'unknown_channel', v_unknown);
end $$;

-- Ponto de entrada do Worker: grava o evento bruto e so depois processa.
-- Se o processamento falhar, o evento continua gravado (com o erro) e pode ser reprocessado.
create function public.meta_attendance_ingest(p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hash text; v_id bigint; v_done timestamptz; v_result jsonb;
begin
  if jsonb_typeof(p_payload) is distinct from 'object' then
    return jsonb_build_object('ok', false, 'code', 'invalid_payload');
  end if;
  v_hash := encode(sha256(convert_to(p_payload::text, 'utf8')), 'hex');
  insert into meta_attendance.webhook_events (payload_hash, payload) values (v_hash, p_payload)
  on conflict (payload_hash) do update set attempts = meta_attendance.webhook_events.attempts + 1
  returning id, processed_at into v_id, v_done;
  if v_done is not null then
    return jsonb_build_object('ok', true, 'duplicate', true, 'event_id', v_id);
  end if;
  begin
    v_result := meta_attendance.process_event(v_id, p_payload);
  exception when others then
    update meta_attendance.webhook_events set error = left(sqlerrm, 1000) where id = v_id;
    return jsonb_build_object('ok', false, 'code', 'process_failed', 'event_id', v_id);
  end;
  return jsonb_build_object('ok', true, 'event_id', v_id) || v_result;
end $$;

-- Reprocessa eventos gravados que nao chegaram a ser processados.
create function public.meta_attendance_reprocess(p_limit integer default 100) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ev record; v_ok int := 0; v_fail int := 0;
begin
  for v_ev in select id, payload from meta_attendance.webhook_events
      where processed_at is null order by id limit greatest(1, least(coalesce(p_limit, 100), 500)) loop
    begin
      perform meta_attendance.process_event(v_ev.id, v_ev.payload);
      v_ok := v_ok + 1;
    exception when others then
      update meta_attendance.webhook_events set error = left(sqlerrm, 1000), attempts = attempts + 1 where id = v_ev.id;
      v_fail := v_fail + 1;
    end;
  end loop;
  return jsonb_build_object('reprocessed', v_ok, 'failed', v_fail);
end $$;

-- Para monitoramento: ultima atividade por numero e eventos pendentes ou com erro.
create function public.meta_attendance_health() returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'pending_events', (select count(*) from meta_attendance.webhook_events where processed_at is null),
    'channels', coalesce((select jsonb_agg(jsonb_build_object(
      'name', ch.name, 'phone_number_id', ch.phone_number_id, 'is_test', ch.is_test, 'status', ch.status,
      'last_inbound_at', (select max(m.message_at) from meta_attendance.messages m where m.channel_id = ch.id and m.direction = 'in')
    ) order by ch.created_at) from meta_attendance.channels ch), '[]'::jsonb))
$$;

revoke all on function meta_attendance.status_rank(text), meta_attendance.message_body(jsonb),
  meta_attendance.process_event(bigint, jsonb) from public, anon, authenticated;
revoke all on function public.meta_attendance_ingest(jsonb), public.meta_attendance_reprocess(integer),
  public.meta_attendance_health() from public, anon, authenticated;
grant execute on function public.meta_attendance_ingest(jsonb), public.meta_attendance_reprocess(integer),
  public.meta_attendance_health() to service_role;

-- Numero de teste da Meta (so identificadores, sem segredos).
insert into meta_attendance.channels (name, phone_number_id, waba_id, display_phone_number, is_test)
values ('Numero de teste Meta', '1396518613551845', '1011678455349366', '15551945234', true)
on conflict (phone_number_id) do nothing;
