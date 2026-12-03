-- Inbound WhatsApp identities are durable; opaque LIDs never become fake phone numbers.
alter table public.contact_leads
 add column if not exists name text,
 add column if not exists source text not null default 'importacao',
 add column if not exists first_inbound_at timestamptz,
 add column if not exists last_inbound_at timestamptz;
create table contact_attendance.inbound_contacts (
 instance_id text not null,
 remote_jid text not null,
 phone text check(phone is null or phone ~ '^55[1-9][0-9]{9,10}$'),
 name text,
 first_inbound_at timestamptz not null,
 last_inbound_at timestamptz not null,
 primary key(instance_id,remote_jid)
);
alter table contact_attendance.inbound_contacts enable row level security;
revoke all on contact_attendance.inbound_contacts from public,anon,authenticated;
create function contact_attendance.capture_inbound_contact(p_instance text,p_key jsonb,p_name text,p_at timestamptz,p_first timestamptz default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_jid text:=p_key->>'remoteJid'; v_phone text; candidate text; v_name text; v_first timestamptz; v_last timestamptz;
begin
 if p_instance is null or p_key->>'fromMe' is distinct from 'false' or v_jid is null or v_jid !~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$' or p_at is null then return false; end if;
 candidate:=case when v_jid like '%@s.whatsapp.net' then v_jid else p_key->>'remoteJidAlt' end;
 if candidate ~ '^55[1-9][0-9]{9,10}@s[.]whatsapp[.]net$' then v_phone:=split_part(candidate,'@',1); end if;
 if v_phone is null then
  select split_part(m.key->>'remoteJidAlt','@',1) into v_phone from evolution."Message" m
  where m."instanceId"=p_instance and m.key->>'remoteJid'=v_jid and m.key->>'remoteJidAlt' ~ '^55[1-9][0-9]{9,10}@s[.]whatsapp[.]net$'
  order by m."messageTimestamp" desc,m.id limit 1;
 end if;
 v_name:=nullif(left(btrim(p_name),120),'');
 insert into contact_attendance.inbound_contacts as existing(instance_id,remote_jid,phone,name,first_inbound_at,last_inbound_at)
 values(p_instance,v_jid,v_phone,v_name,coalesce(p_first,p_at),p_at)
 on conflict(instance_id,remote_jid) do update set
 phone=coalesce(excluded.phone,existing.phone),
 name=case when excluded.last_inbound_at>=existing.last_inbound_at then coalesce(excluded.name,existing.name) else coalesce(existing.name,excluded.name) end,
 first_inbound_at=least(existing.first_inbound_at,excluded.first_inbound_at),
 last_inbound_at=greatest(existing.last_inbound_at,excluded.last_inbound_at)
 returning phone,name,first_inbound_at,last_inbound_at into v_phone,v_name,v_first,v_last;
 if v_phone is null then return false; end if;
 insert into public.contact_leads as existing(phone,name,source,first_inbound_at,last_inbound_at)
 values(v_phone,v_name,'whatsapp',v_first,v_last)
 on conflict(phone) do update set
 name=coalesce(nullif(existing.name,''),excluded.name),
 first_inbound_at=least(existing.first_inbound_at,excluded.first_inbound_at),
 last_inbound_at=greatest(existing.last_inbound_at,excluded.last_inbound_at);
 -- Never reassign a seller or replace treatment, city or manually entered names.
 return true;
end $$;
revoke all on function contact_attendance.capture_inbound_contact(text,jsonb,text,timestamptz,timestamptz) from public,anon,authenticated;
create function contact_attendance.capture_message_contact() returns trigger
language plpgsql security definer set search_path='' as $$
declare message evolution."Message";
begin
 select * into message from evolution."Message" where id=new.message_id and "instanceId"=new.instance_id;
 if found then perform contact_attendance.capture_inbound_contact(message."instanceId",message.key,message."pushName",to_timestamp(message."messageTimestamp")); end if;
 return new;
exception when others then
 -- A contact-index failure must never discard a WhatsApp message.
 raise warning 'WhatsApp contact capture deferred (%).',sqlstate;
 return new;
end $$;
revoke all on function contact_attendance.capture_message_contact() from public,anon,authenticated;
create trigger capture_whatsapp_contact_lead after insert on contact_attendance.message_links
for each row execute function contact_attendance.capture_message_contact();
-- Include existing inbound chats without replaying messages or starting AI jobs.
create function contact_attendance.sync_inbound_contacts() returns integer
language plpgsql security definer set search_path='' as $$ declare r record; n integer:=0; begin
 for r in
 select distinct on(m."instanceId",m.key->>'remoteJid') m."instanceId" instance_id,m.key,m."pushName" name,
 min(to_timestamp(m."messageTimestamp")) over(partition by m."instanceId",m.key->>'remoteJid') first_at,
 max(to_timestamp(m."messageTimestamp")) over(partition by m."instanceId",m.key->>'remoteJid') last_at
 from evolution."Message" m
 where m.key->>'fromMe'='false' and m.key->>'remoteJid' ~ '^[0-9]+@(s[.]whatsapp[.]net|lid)$'
 order by m."instanceId",m.key->>'remoteJid',
 case when coalesce(case when m.key->>'remoteJid' like '%@s.whatsapp.net' then m.key->>'remoteJid' else m.key->>'remoteJidAlt' end,'') ~ '^55[1-9][0-9]{9,10}@s[.]whatsapp[.]net$' then 0 else 1 end,
 m."messageTimestamp" desc,m.id
 loop if contact_attendance.capture_inbound_contact(r.instance_id,r.key,r.name,r.last_at,r.first_at) then n:=n+1; end if; end loop;
return n;
end $$;
revoke all on function contact_attendance.sync_inbound_contacts() from public,anon,authenticated;
select contact_attendance.sync_inbound_contacts();
-- Reconcile metadata arriving after the first inbound message and retry failed indexing.
select cron.schedule('contact_inbound_contact_sync','*/5 * * * *','select contact_attendance.sync_inbound_contacts()');
notify pgrst,'reload schema';
