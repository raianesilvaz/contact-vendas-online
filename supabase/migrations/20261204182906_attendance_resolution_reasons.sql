-- Name-only resolution catalog. Completion flow is intentionally unchanged.
create table public.attendance_resolution_reasons (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(btrim(name)) between 1 and 60)
);
create unique index attendance_resolution_reasons_name_unique on public.attendance_resolution_reasons (lower(btrim(name)));
alter table public.attendance_resolution_reasons enable row level security;
revoke all on public.attendance_resolution_reasons from anon;
grant select,insert,update,delete on public.attendance_resolution_reasons to authenticated;
create policy read_attendance on public.attendance_resolution_reasons for select to authenticated
 using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and (p.role='admin' or p.attendance_enabled)));
create policy manage_admin on public.attendance_resolution_reasons for all to authenticated
 using (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='admin'))
 with check (exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='admin'));
