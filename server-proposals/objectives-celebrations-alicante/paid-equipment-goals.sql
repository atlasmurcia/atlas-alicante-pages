-- Objetivos de equipos: unidades pagadas, con liquidación completa para presupuestos.
-- Tracción se atribuye al servicio, nunca al recurso de agenda.
CREATE OR REPLACE FUNCTION public.atlas_objectives_alicante_values(p_organization_id uuid, p_clinic_id uuid, p_period date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 with bounds as (
  select (date_trunc('month',p_period::timestamp) at time zone 'Europe/Madrid') from_at,
   (date_trunc('month',p_period::timestamp) at time zone 'Europe/Madrid')+interval '1 month' to_at
 ), payment_events as (
  select p.paid_at event_at,case when lower(p.payment_type)='refund' then -abs(p.amount) else p.amount end amount
  from public.payments p,bounds b
  where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
   and p.status in ('completed','cancelled','refunded') and p.paid_at>=b.from_at and p.paid_at<b.to_at
  union all
  select p.cancelled_at,-abs(p.amount)
  from public.payments p,bounds b
  where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
   and lower(p.payment_type)<>'refund' and p.cancelled_at>=b.from_at and p.cancelled_at<b.to_at
 ), equipment_labels as (
  select coalesce(s->>'name','') as name, coalesce(s->>'category','') as category
  from public.clinic_settings c
  cross join lateral jsonb_array_elements(coalesce(c.payload->'services','[]'::jsonb)) s
  where c.organization_id=p_organization_id and c.clinic_id=p_clinic_id and c.section='sales'
 ), period_budgets as (
  select distinct p.budget_id
  from public.payments p,bounds b
  where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id
   and p.budget_id is not null and p.deleted_at is null
   and (p.paid_at>=b.from_at and p.paid_at<b.to_at or p.cancelled_at>=b.from_at and p.cancelled_at<b.to_at)
 ), budget_events as (
  select p.budget_id,p.paid_at event_at,case when lower(p.payment_type)='refund' then -abs(p.amount) else p.amount end amount
  from public.payments p join period_budgets x on x.budget_id=p.budget_id
  cross join bounds b
  where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
   and p.status in ('completed','cancelled','refunded') and p.paid_at<b.to_at
  union all
  select p.budget_id,p.cancelled_at,-abs(p.amount)
  from public.payments p join period_budgets x on x.budget_id=p.budget_id
  cross join bounds b
  where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
   and lower(p.payment_type)<>'refund' and p.cancelled_at<b.to_at
 ), budget_balances as (
  select budget_id,event_at,sum(amount) amount,
    sum(sum(amount)) over (partition by budget_id order by event_at) balance
  from budget_events
  group by budget_id,event_at
 ), budget_units as (
  select l.service_name label, l.sessions * ((e.balance>=bu.total)::int-(e.balance-e.amount>=bu.total)::int) units
  from budget_balances e
  join public.budgets bu on bu.id=e.budget_id and bu.organization_id=p_organization_id
   and bu.clinic_id=p_clinic_id and bu.deleted_at is null and bu.total>0
  join public.budget_lines l on l.budget_id=bu.id and l.organization_id=bu.organization_id
  cross join bounds b
  where e.event_at>=b.from_at and e.event_at<b.to_at
   and (e.balance>=bu.total)<>(e.balance-e.amount>=bu.total)
   and coalesce(l.metadata->>'line_kind',l.metadata->>'kind','service')='service'
   and l.unit_price>0 and coalesce(l.discount,0)<100
 ), direct_events as (
  select p.metadata,case when lower(p.payment_type)='refund' then -1 else 1 end direction
  from public.payments p,bounds b
  where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
   and p.budget_id is null and p.amount<>0
   and p.status in ('completed','cancelled','refunded') and p.paid_at>=b.from_at and p.paid_at<b.to_at
  union all
  select p.metadata,-1
  from public.payments p,bounds b
  where p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null
   and p.budget_id is null and p.amount<>0 and lower(p.payment_type)<>'refund'
   and p.cancelled_at>=b.from_at and p.cancelled_at<b.to_at
 ), direct_units as (
  select regexp_replace(coalesce(x->>'service',x->>'description',x->>'name',''),
      '[[:space:]]*·[[:space:]]*[0-9]{4}-[0-9]{2}-[0-9]{2}([[:space:]]+[0-9]{2}:[0-9]{2})?[[:space:]]*$','') label,
    d.direction * case when coalesce(x->>'quantity','1') ~ '^[0-9]+([.][0-9]+)?$'
      then coalesce(x->>'quantity','1')::numeric else 0 end units
  from direct_events d
  cross join lateral jsonb_array_elements(case when jsonb_typeof(d.metadata->'invoice_lines')='array'
    then d.metadata->'invoice_lines' else '[]'::jsonb end) x
  where coalesce(x->>'kind','service')='service'
   and coalesce(x->>'statistics_excluded','false')<>'true'
   and case when coalesce(x->>'amount','') ~ '^-?[0-9]+([.][0-9]+)?$'
      then (x->>'amount')::numeric<>0 else false end
 ), normalized_units as (
  select btrim(regexp_replace(translate(lower(btrim(label)),'áéíóúüñ','aeiouun'),
    '[[:space:]]+club (de )?afiliados[[:space:]]*$','','i')) label, units
  from (select * from budget_units union all select * from direct_units) u
 ), classified as (
  select case when u.label='traccion' then 'team_traction_paid_sessions'
    when match.metric<>'team_traction_paid_sessions' then match.metric end metric,u.units
  from normalized_units u
  cross join lateral (
    select coalesce(public.atlas_objectives_alicante_metric(u.label),
      public.atlas_objectives_alicante_metric(
        (select min(category) from equipment_labels e where
           translate(lower(btrim(e.name)),'áéíóúüñ','aeiouun')=u.label
           having count(distinct category)=1))) metric
  ) match
 ), counts as (
  select metric,sum(units) value from classified where metric is not null group by metric
 )
 select jsonb_build_object(
  'team_net_invoicing',round(coalesce((select sum(amount) from payment_events),0),2),
  'team_traction_paid_sessions',coalesce((select value from counts where metric='team_traction_paid_sessions'),0),
  'team_mbst_paid_sessions',coalesce((select value from counts where metric='team_mbst_paid_sessions'),0),
  'team_bomba_paid_sessions',coalesce((select value from counts where metric='team_bomba_paid_sessions'),0),
  'team_brains_paid_sessions',coalesce((select value from counts where metric='team_brains_paid_sessions'),0)
 )
$function$;

REVOKE ALL ON FUNCTION public.atlas_objectives_alicante_values(uuid,uuid,date) FROM public, anon, authenticated;
