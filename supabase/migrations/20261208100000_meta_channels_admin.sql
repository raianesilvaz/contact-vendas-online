-- Lista dos números oficiais (só administrador), usada pelo teste de custos da Meta na tela Desempenho dos anúncios.
create function public.meta_channels_admin() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin' and p.active)
    then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'waba_id', c.waba_id, 'phone_number_id', c.phone_number_id) order by c.name)
                   from meta_attendance.channels c), '[]'::jsonb)
    else '[]'::jsonb end
$$;
revoke all on function public.meta_channels_admin() from public, anon;
grant execute on function public.meta_channels_admin() to authenticated;
notify pgrst, 'reload schema';
