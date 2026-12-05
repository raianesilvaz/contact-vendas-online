-- Read-only administrator dashboard; no message identifiers or content.
create function contact_guardian.health_report() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.profiles where id=(select auth.uid()) and role='admin' and active=true) then
  raise exception 'Acesso exclusivo do administrador' using errcode='42501';
 end if;
 return jsonb_build_object(
 'measured_at',now(),
 'latest',(select jsonb_build_object('started_at',started_at,'status',status,'summary',summary) from contact_guardian.runs order by started_at desc limit 1),
 'runs',coalesce((select jsonb_agg(to_jsonb(r) order by r.started_at desc) from (select started_at,status,summary from contact_guardian.runs order by started_at desc limit 10) r),'[]'::jsonb),
 'numbers',coalesce((select jsonb_agg(jsonb_build_object('name',i.name,'state',i."connectionStatus",'pending',(select count(*) from contact_guardian.findings f where f.instance_id=i.id and f.status='pending' and f.last_seen>now()-interval '24 hours'),'heartbeat',(select max(received_at) from contact_guardian.events e where e.instance_id=i.id and e.stage='heartbeat')) order by i.name) from evolution."Instance" i),'[]'::jsonb),
 'errors',coalesce((select jsonb_agg(to_jsonb(e)) from (select metadata->>'error_code' as code,count(*) as total from contact_guardian.events where stage='decrypt_error' and received_at>now()-interval '24 hours' group by 1) e),'[]'::jsonb));
end $$;
revoke all on function contact_guardian.health_report() from public,anon,authenticated;
grant usage on schema contact_guardian to authenticated;
grant execute on function contact_guardian.health_report() to authenticated;
create function public.contact_guardian_health_report() returns jsonb
language sql security invoker set search_path='' as $$ select contact_guardian.health_report() $$;
revoke all on function public.contact_guardian_health_report() from public,anon,authenticated;
grant execute on function public.contact_guardian_health_report() to authenticated;
