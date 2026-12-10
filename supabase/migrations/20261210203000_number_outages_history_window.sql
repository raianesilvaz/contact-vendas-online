-- Quedas dos números QR: a Evolution avisa "estou no ar" a cada minuto e, ao reconectar,
-- o banco devolve desde quando o número estava fora. A recuperação passa a cobrir esse período
-- (no mínimo 9h, no máximo 72h), e o card do número mostra o relatório de cada queda.
create table contact_guardian.number_presence(
 instance_id text primary key,
 last_seen_at timestamptz not null
);
create table contact_guardian.number_outages(
 id bigint generated always as identity primary key,
 instance_id text not null,
 started_at timestamptz not null,
 ended_at timestamptz not null,
 created_at timestamptz not null default now(),
 check (ended_at >= started_at)
);
create index number_outages_recent on contact_guardian.number_outages(instance_id, ended_at desc);
alter table contact_guardian.number_presence enable row level security;
alter table contact_guardian.number_outages enable row level security;
revoke all on contact_guardian.number_presence, contact_guardian.number_outages from public, anon, authenticated;

-- Batimento do número (a cada minuto, enquanto conectado).
create function contact_guardian.number_heartbeat(p_instance text) returns void
language sql security definer set search_path = '' as $$
 insert into contact_guardian.number_presence(instance_id, last_seen_at)
 select p_instance, now() where exists(select 1 from evolution."Instance" where id = p_instance)
 on conflict (instance_id) do update set last_seen_at = excluded.last_seen_at;
$$;

-- Chamada quando o número conecta. Se o último sinal tem mais de 3 minutos, registra a queda
-- e devolve o início dela; senão devolve null (janela padrão de 9h).
create function contact_guardian.number_online(p_instance text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_last timestamptz;
begin
 if p_instance is null or not exists(select 1 from evolution."Instance" where id = p_instance) then return null; end if;
 select last_seen_at into v_last from contact_guardian.number_presence where instance_id = p_instance for update;
 insert into contact_guardian.number_presence(instance_id, last_seen_at) values(p_instance, now())
 on conflict (instance_id) do update set last_seen_at = excluded.last_seen_at;
 if v_last is not null and now() - v_last > interval '3 minutes' then
  insert into contact_guardian.number_outages(instance_id, started_at, ended_at) values(p_instance, v_last, now());
  return v_last;
 end if;
 return null;
end $$;
revoke all on function contact_guardian.number_heartbeat(text), contact_guardian.number_online(text) from public, anon, authenticated;
grant execute on function contact_guardian.number_heartbeat(text), contact_guardian.number_online(text) to contact_evolution;

-- Início da janela de recuperação do número: 10 min antes da queda das últimas 24h, entre 9h e 72h atrás.
create function contact_attendance.recovery_cutoff(p_instance text) returns timestamptz
language sql stable security definer set search_path = '' as $$
 select greatest(now() - interval '72 hours', least(now() - interval '9 hours',
  coalesce((select min(o.started_at) from contact_guardian.number_outages o
            where o.instance_id = p_instance and o.ended_at > now() - interval '24 hours'), now()) - interval '10 minutes'));
$$;
revoke all on function contact_attendance.recovery_cutoff(text) from public, anon, authenticated;

-- Igual à versão de 20261203083604, trocando o corte fixo de 9h pelo corte de cada número.
create or replace function contact_attendance.recover_messages(p_instance text default null, p_limit integer default 500)
returns jsonb language plpgsql set search_path = '' as $$
declare m record; cid uuid; n integer := 0; checked integer := 0; hours integer;
begin
 if not pg_catalog.pg_try_advisory_xact_lock(7120261202::bigint) then
   return jsonb_build_object('busy',true,'restored',0,'checked',0,'skipped',0);
 end if;
 for m in
 select e."instanceId" instance_id,e.id,e.key,to_timestamp(e."messageTimestamp") ts
 from evolution."Instance" i
 cross join lateral (select contact_attendance.recovery_cutoff(i.id) cutoff) w
 join evolution."Message" e on e."instanceId"=i.id
 where (p_instance is null or i.id=p_instance) and (p_instance is not null or i."connectionStatus"='open')
 and e."messageTimestamp">=ceil(extract(epoch from w.cutoff)) and e."messageTimestamp"<=extract(epoch from now())
 and e.key->>'remoteJid' ~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$' and e.key->>'fromMe' in ('true','false')
 and not exists(select 1 from contact_attendance.message_links l where l.instance_id=e."instanceId" and l.message_id=e.id)
 -- Avoid repeatedly filling the batch with outbound-only or unassignable old messages.
 and (exists(select 1 from contact_attendance.cycles c where c.instance_id=e."instanceId" and c.remote_jid=e.key->>'remoteJid'
       and ((c.closed_at is null and not exists(select 1 from contact_attendance.cycles old where old.instance_id=c.instance_id and old.remote_jid=c.remote_jid and old.closed_at>=to_timestamp(e."messageTimestamp")))
         or (c.closed_at is not null and to_timestamp(e."messageTimestamp") between c.opened_at and c.closed_at)))
   or (e.key->>'fromMe'='false' and not exists(select 1 from contact_attendance.cycles c where c.instance_id=e."instanceId" and c.remote_jid=e.key->>'remoteJid' and c.closed_at>=to_timestamp(e."messageTimestamp"))))
 order by e."messageTimestamp",e.id limit greatest(1,least(coalesce(p_limit,500),10000))
 loop
   checked:=checked+1;
   cid:=contact_attendance.ingest(m.instance_id,m.key->>'remoteJid',m.id,m.ts,m.key->>'fromMe'='false');
   if cid is not null then n:=n+1; end if;
 end loop;
 hours := case when p_instance is null then 9 else ceil(extract(epoch from now()-contact_attendance.recovery_cutoff(p_instance))/3600)::integer end;
 return jsonb_build_object('busy',false,'restored',n,'checked',checked,'skipped',checked-n,'windowHours',hours,'source','evolution');
end $$;

-- Relatório das quedas para o card do número (admin): últimas 5 quedas dos últimos 7 dias.
create function public.contact_number_outages(p_name text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare iid text; result jsonb;
begin
 if not exists(select 1 from public.profiles where id=(select auth.uid()) and active and role='admin') then raise exception 'Sem autorização' using errcode='42501'; end if;
 select id into iid from evolution."Instance" where name=p_name;
 if iid is null then return jsonb_build_object('tracking',false,'outages','[]'::jsonb); end if;
 select jsonb_build_object(
  'tracking', p.instance_id is not null,
  'lastSeenAt', p.last_seen_at,
  'outages', coalesce((
   select jsonb_agg(x order by x->>'startedAt' desc) from (
    select jsonb_build_object(
     'startedAt', o.started_at, 'endedAt', o.ended_at,
     'clientMessages', count(e.id),
     'recovered', count(e.id) filter (where e.id like 'contact-history-%'),
     'inContact', count(e.id) filter (where l.message_id is not null),
     'missing', count(e.id) filter (where l.message_id is null),
     'missingChats', count(distinct e.key->>'remoteJid') filter (where l.message_id is null),
     'unreadable', (select count(*) from contact_guardian.events g where g.instance_id=iid
        and g.stage in ('decrypt_error','unpersisted_gap') and g.observed_at between o.started_at and o.ended_at + interval '30 minutes')
    ) x
    from (select * from contact_guardian.number_outages where instance_id=iid and ended_at > now() - interval '7 days' order by ended_at desc limit 5) o
    left join evolution."Message" e on e."instanceId"=iid
      and e."messageTimestamp" between floor(extract(epoch from o.started_at)) and ceil(extract(epoch from o.ended_at))
      and e.key->>'fromMe'='false' and e.key->>'remoteJid' ~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$'
    left join contact_attendance.message_links l on l.instance_id=iid and l.message_id=e.id
    group by o.id, o.started_at, o.ended_at
   ) t), '[]'::jsonb)
 ) into result
 from (select 1) one left join contact_guardian.number_presence p on p.instance_id=iid;
 return result;
end $$;
revoke all on function public.contact_number_outages(text) from public, anon;
grant execute on function public.contact_number_outages(text) to authenticated;
