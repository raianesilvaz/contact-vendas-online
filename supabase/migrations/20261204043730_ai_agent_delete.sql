-- Logical deletion preserves usage and message history referenced by this agent.
alter table public.contact_ai_agents add column deleted_at timestamptz;
alter policy agent_update on public.contact_ai_agents
 using (deleted_at is null and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='admin'))
 with check (deleted_at is null and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='admin'));
alter policy agent_insert on public.contact_ai_agents
 with check (deleted_at is null and exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='admin'));
create function contact_attendance.delete_agent(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare agent public.contact_ai_agents;
begin
 if not exists(select 1 from public.profiles where id=auth.uid() and active and role='admin') then
  raise exception 'Acesso exclusivo do administrador.' using errcode='42501';
 end if;
 select * into agent from public.contact_ai_agents where id=p_id for update;
 if not found or agent.deleted_at is not null then raise exception 'Agente não encontrado ou já excluído.'; end if;
 if exists(select 1 from contact_attendance.agent_bindings where agent_id=p_id and enabled) then
  raise exception 'Este agente está vinculado a um número. Desvincule-o na tela Números antes de excluir.';
 end if;
 if exists(select 1 from contact_attendance.ai_jobs where agent_id=p_id and state in ('queued','generating','sending'))
 or exists(select 1 from contact_billing.jobs where agent_id=p_id and state in ('queued','processing','sending')) then
  raise exception 'Este agente tem um envio em andamento. Aguarde a conclusão antes de excluir.';
 end if;
 update public.contact_ai_agents set deleted_at=now(),updated_at=now(),
 config=config||'{"enabled":false,"billingEnabled":false,"follow":false}'::jsonb where id=p_id;
 return jsonb_build_object('ok',true,'id',p_id);
end$$;
revoke all on function contact_attendance.delete_agent(uuid) from public,anon;
grant execute on function contact_attendance.delete_agent(uuid) to authenticated;
create function public.contact_ai_agent_delete(p_id uuid) returns jsonb
language sql security invoker set search_path='' as $$select contact_attendance.delete_agent(p_id)$$;
revoke all on function public.contact_ai_agent_delete(uuid) from public,anon;
grant execute on function public.contact_ai_agent_delete(uuid) to authenticated;
notify pgrst,'reload schema';
