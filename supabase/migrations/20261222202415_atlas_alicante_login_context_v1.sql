create function public.atlas_alicante_login_context_v1()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
 select jsonb_build_object(
   'profile',jsonb_build_object('full_name',p.full_name,'email',p.email),
   'membership',jsonb_build_object('organization_id',m.organization_id,'clinic_id',m.clinic_id,'role',m.role,'permissions',m.permissions),
   'clinic',jsonb_build_object('id',c.id,'name',c.name)
 )
 from public.profiles p
 join public.memberships m on m.user_id=p.user_id and m.active
 join public.clinics c on c.organization_id=m.organization_id and c.active
 where p.user_id=(select auth.uid())
   and c.name ilike '%Alicante%'
   and (m.clinic_id is null or m.clinic_id=c.id)
 order by (m.clinic_id is not null) desc, m.created_at desc, c.id
 limit 1
$$;
revoke all on function public.atlas_alicante_login_context_v1() from public, anon;
grant execute on function public.atlas_alicante_login_context_v1() to authenticated;
