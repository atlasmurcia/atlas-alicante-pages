-- Felicitación privada al alcanzar 100 € netos de cobro vinculado al presupuesto.
-- La fecha de registro del pago limita el cambio a las nuevas operaciones.
CREATE OR REPLACE FUNCTION public.atlas_objectives_alicante_snapshot(p_organization_id uuid, p_clinic_id uuid, p_period date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
 v_period date:=coalesce(date_trunc('month',p_period)::date,date_trunc('month',timezone('Europe/Madrid',now()))::date);
 v_values jsonb;v_targets jsonb;v_settings public.objective_settings%rowtype;v_now timestamptz:=now();v_hour timestamptz;
 v_metric record;
begin
 if not public.atlas_objectives_alicante_is_member(p_organization_id,p_clinic_id) then raise exception 'Acceso no autorizado';end if;
 insert into public.objective_settings(organization_id,clinic_id) values(p_organization_id,p_clinic_id) on conflict(clinic_id) do nothing;
 select * into v_settings from public.objective_settings where clinic_id=p_clinic_id and organization_id=p_organization_id;
 v_values:=public.atlas_objectives_alicante_values(p_organization_id,p_clinic_id,v_period);
 v_targets:=public.atlas_objectives_alicante_targets(p_organization_id,p_clinic_id,v_period);

 for v_metric in select key,value from jsonb_each(v_targets) loop
  if (v_metric.value#>>'{}')::numeric>0 and coalesce((v_values->>v_metric.key)::numeric,0)>=(v_metric.value#>>'{}')::numeric then
   insert into public.objective_notifications(organization_id,clinic_id,recipient_user_id,kind,period,metric,title,body,payload,dedupe_key)
   select p_organization_id,p_clinic_id,m.user_id,'goal_reached',v_period,v_metric.key,'¡Objetivo conseguido!',
    '🎊 ¡Alicante ha alcanzado el objetivo de '||case v_metric.key when 'team_net_invoicing' then 'Facturación' when 'team_traction_paid_sessions' then 'Tracción' when 'team_mbst_paid_sessions' then 'MBST' when 'team_bomba_paid_sessions' then 'Bomba' else 'Brains' end||'! ¡Superfiesta, equipo!',
    jsonb_build_object('values',v_values,'target',v_metric.value),'goal:'||p_clinic_id||':'||v_period||':'||v_metric.key
   from public.memberships m where m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id)
   on conflict do nothing;
  end if;
 end loop;

 -- Se conserva una instantánea para la comparativa, sin generar avisos horarios.
 v_hour:=date_bin(make_interval(mins=>v_settings.hourly_frequency_minutes),v_now,timestamptz '2000-01-01 00:00:00+00');
 insert into public.objective_progress_snapshots(organization_id,clinic_id,period,snapshot_hour,values)
 values(p_organization_id,p_clinic_id,v_period,v_hour,v_values) on conflict(clinic_id,snapshot_hour) do update set values=excluded.values;

 with accepted as (
  select b.id, b.patient_id, coalesce(b.accepted_at, payments.first_payment) as accepted_at,
         b.metadata, payments.last_payment
  from public.budgets b
  join lateral (
   select sum(case when pay.payment_type='refund' then -abs(pay.amount)
                   when pay.status='completed' and pay.cancelled_at is null then pay.amount
                   else 0 end) as net_paid,
          min(pay.paid_at) filter (where pay.status='completed' and pay.cancelled_at is null
            and pay.payment_type<>'refund' and pay.amount>0) as first_payment,
          max(pay.created_at) filter (where pay.status='completed' and pay.cancelled_at is null
            and pay.payment_type<>'refund' and pay.amount>0) as last_payment,
          bool_or(pay.payment_type='deposit' and pay.status='completed'
            and pay.cancelled_at is null and pay.amount>0) as has_deposit
   from public.payments pay
   where pay.budget_id=b.id and pay.organization_id=b.organization_id and pay.clinic_id=b.clinic_id
     and pay.deleted_at is null and pay.status in ('completed','cancelled','refunded')
  ) payments on payments.net_paid>=100
  where b.organization_id=p_organization_id and b.clinic_id=p_clinic_id
    and b.deleted_at is null and b.total>0
    and (b.status='accepted' or (b.status in ('draft','delivered') and payments.has_deposit))
    and payments.last_payment>=timestamptz '2026-12-29 15:33:06.695102+00'
    and coalesce(b.accepted_at, payments.first_payment) is not null
 ), candidates as (
  select b.id,b.accepted_at,b.last_payment,a.id valuation_id, evaluator.user_id evaluator_id, presenter.user_id presenter_id
  from accepted b
  join lateral (
   select ap.id,ap.professionals
   from public.appointments ap
   where ap.organization_id=p_organization_id and ap.clinic_id=p_clinic_id
     and ap.patient_id=b.patient_id and ap.deleted_at is null and ap.status='completed'
     and ap.starts_at between b.accepted_at-interval '14 days' and b.accepted_at
     and exists (select 1 from jsonb_array_elements_text(ap.services) s(label)
                 where translate(lower(regexp_replace(btrim(coalesce(s.label,'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun') ~ '(valoraci|1.*consulta)')
   order by ap.starts_at desc, ap.id limit 1
  ) a on true
  left join lateral (
   select (array_agg(distinct pr.user_id))[1] user_id
   from public.profiles pr join public.memberships m on m.user_id=pr.user_id
   where m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id)
     and m.role in ('owner','therapist')
     and translate(lower(regexp_replace(btrim(coalesce(pr.full_name,'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun') = translate(lower(regexp_replace(btrim(coalesce(coalesce(nullif(btrim(b.metadata->>'valuation_professional'),''),
       case when jsonb_typeof(a.professionals)='array' then
         case when jsonb_array_length(a.professionals)=1 then a.professionals->>0 end
       end),'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun')
   having count(distinct pr.user_id)=1
  ) evaluator on true
  left join lateral (
   select (array_agg(distinct pr.user_id))[1] user_id
   from public.profiles pr join public.memberships m on m.user_id=pr.user_id
   where m.organization_id=p_organization_id and m.active and (m.clinic_id is null or m.clinic_id=p_clinic_id)
     and m.role in ('reception','assistant')
     and case when nullif(btrim(b.metadata->>'budget_presenter_user_id'),'') is not null
       then pr.user_id::text=lower(btrim(b.metadata->>'budget_presenter_user_id'))
       else translate(lower(regexp_replace(btrim(coalesce(pr.full_name,'')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun')=translate(lower(regexp_replace(btrim(coalesce(b.metadata->>'budget_presenter_name','')), '[[:space:]]+', ' ', 'g')), 'áéíóúüñ', 'aeiouun')
     end
   having count(distinct pr.user_id)=1
  ) presenter on true
 )
 insert into public.objective_notifications
  (organization_id,clinic_id,recipient_user_id,kind,period,title,body,payload,dedupe_key)
 select p_organization_id,p_clinic_id,r.recipient_id,'personal_sale',
   date_trunc('month',c.last_payment at time zone 'Europe/Madrid')::date,
   '¡Tratamiento confirmado!',
   '🎉 ¡Enhorabuena! Tu trabajo ha contribuido a confirmar un tratamiento. Gracias por tu aportación al equipo.',
   '{}'::jsonb,'sale:'||c.id
 from candidates c
 cross join lateral (select distinct recipient_id from unnest(array[c.evaluator_id,c.presenter_id])
                     as recipient(recipient_id) where recipient_id is not null) r
 on conflict do nothing;

 return jsonb_build_object('period',v_period,'values',v_values,'targets',v_targets,
  'settings',jsonb_build_object('sound_key',v_settings.sound_key,'hourly_frequency_minutes',v_settings.hourly_frequency_minutes,'opening_hours',v_settings.opening_hours),
  'notifications',(select coalesce(jsonb_agg(n order by n.created_at),'[]'::jsonb) from public.objective_notifications n where n.recipient_user_id=(select auth.uid()) and n.acknowledged_at is null and n.kind<>'personal_sale'));
end $function$
