create table contact_attendance.manual_sends (
 request_id uuid primary key,
 cycle_id uuid not null references contact_attendance.cycles(id),
 actor_id uuid not null references public.profiles(id),
 message_hash bytea not null,
 state text not null check(state in ('sending','sent','uncertain')),
 receipt text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table contact_attendance.manual_sends enable row level security;
revoke all on contact_attendance.manual_sends from public,anon,authenticated;

create function public.contact_attendance_send(p_cycle uuid,p_request uuid,p_message text,p_operation text,p_receipt text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c contact_attendance.cycles; j contact_attendance.manual_sends; v_instance text; v_state text; v_created integer;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active=true and p.role='admin') then
  return jsonb_build_object('ok',false,'code','not_owner');
 end if;
 if p_message is null or length(trim(p_message)) not between 1 and 2000 or p_request is null then
  return jsonb_build_object('ok',false,'code','invalid_message');
 end if;
 select * into c from contact_attendance.cycles where id=p_cycle for update;
 if not found then return jsonb_build_object('ok',false,'code','not_owner'); end if;
 if p_operation='reserve' then
  if c.status<>'human' or c.closed_at is not null or c.assigned_to is distinct from auth.uid() then
   return jsonb_build_object('ok',false,'code','not_owner');
  end if;
  select name,"connectionStatus" into v_instance,v_state from evolution."Instance" where id=c.instance_id;
  if v_state is distinct from 'open' then return jsonb_build_object('ok',false,'code','disconnected'); end if;
  insert into contact_attendance.manual_sends(request_id,cycle_id,actor_id,message_hash,state)
   values(p_request,p_cycle,auth.uid(),extensions.digest(trim(p_message),'sha256'),'sending') on conflict do nothing;
  get diagnostics v_created=row_count;
 end if;
 select * into j from contact_attendance.manual_sends where request_id=p_request for update;
 if not found or j.cycle_id<>p_cycle or j.actor_id<>auth.uid() or j.message_hash<>extensions.digest(trim(p_message),'sha256') then
  return jsonb_build_object('ok',false,'code','invalid_request');
 end if;
 if p_operation='reserve' then
  if v_created=0 and j.state<>'sent' then return jsonb_build_object('ok',false,'code','pending'); end if;
  return jsonb_build_object('ok',true,'shouldSend',v_created=1,'instance',v_instance,'jid',c.remote_jid,'receipt',j.receipt,'at',extract(epoch from j.updated_at)*1000);
 elsif p_operation='sent' and length(coalesce(p_receipt,'')) between 1 and 200 and j.state in ('sending','sent','uncertain') then
  if j.state='sent' and j.receipt<>p_receipt then return jsonb_build_object('ok',false,'code','invalid_receipt'); end if;
  update contact_attendance.manual_sends set state='sent',receipt=p_receipt,updated_at=case when state='sent' then updated_at else clock_timestamp() end
  where request_id=p_request returning * into j;
  return jsonb_build_object('ok',true,'receipt',j.receipt,'at',extract(epoch from j.updated_at)*1000);
 elsif p_operation='uncertain' and j.state='sending' then
  update contact_attendance.manual_sends set state='uncertain',updated_at=now() where request_id=p_request;
  return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('ok',false,'code','invalid_operation');
end $$;
revoke all on function public.contact_attendance_send(uuid,uuid,text,text,text) from public,anon;
grant execute on function public.contact_attendance_send(uuid,uuid,text,text,text) to authenticated;
notify pgrst,'reload schema';
