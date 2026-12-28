-- Read-only campaign cohort report. All monetary values come from actual Atlas payments.
create or replace function public.atlas_marketing_campaign_roas(p_clinic uuid, p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_org uuid;
  v_today date := (now() at time zone 'Europe/Madrid')::date;
  v_result jsonb;
begin
  select organization_id into v_org from public.clinics where id=p_clinic;
  if auth.uid() is null or v_org is null or not exists (
    select 1 from public.memberships m where m.user_id=auth.uid() and m.active
      and m.organization_id=v_org and (m.clinic_id is null or m.clinic_id=p_clinic)
      and (m.role in ('owner','administrator') or m.permissions->>'management'='true'
        or m.permissions->>'management_access'='true' or (jsonb_typeof(m.permissions)='array' and m.permissions ? 'management')
        or lower(translate(coalesce(m.permissions->>'display_role',''),'Óó','Oo'))='gestion')
      and public.has_clinic_permission(v_org,p_clinic,'payments_read')
      and public.has_clinic_permission(v_org,p_clinic,'patients_read')
  ) then
    raise exception 'Acceso reservado a Gestión de esta clínica' using errcode='42501';
  end if;
  if p_from is not null and p_to is not null and p_from>p_to then
    raise exception 'El inicio del periodo debe ser anterior al final' using errcode='22023';
  end if;

  with
  whatsapp_attribution as materialized (
    select w.lead_id,count(distinct nullif(w.campaign_id,'')) campaign_count,
      min(nullif(w.campaign_id,'')) campaign_id,
      (array_agg(nullif(w.campaign_name,'') order by w.received_at desc nulls last,w.created_at desc))[1] campaign_name
    from public.whatsapp_ad_attribution w
    where w.organization_id=v_org and w.clinic_id=p_clinic and w.lead_id is not null
    group by w.lead_id
  ),
  meta_leads as materialized (
    select l.id,l.patient_id,l.created_at lead_at,
      case
        when w.campaign_count>1 then 'unassigned'
        when l.metadata->>'campaign_id' ~ '^[0-9]+$' and l.metadata->>'campaign_attribution' in ('campaign_id','ad_id')
          and w.campaign_id is not null and w.campaign_id<>(l.metadata->>'campaign_id') then 'unassigned'
        when l.metadata->>'campaign_id' ~ '^[0-9]+$' and l.metadata->>'campaign_attribution' in ('campaign_id','ad_id') then l.metadata->>'campaign_id'
        when w.campaign_count=1 and w.campaign_id ~ '^[0-9]+$' then w.campaign_id
        else 'unassigned'
      end campaign_key,
      case
        when w.campaign_count>1 then null
        when l.metadata->>'campaign_id' ~ '^[0-9]+$' and l.metadata->>'campaign_attribution' in ('campaign_id','ad_id')
          and w.campaign_id is not null and w.campaign_id<>(l.metadata->>'campaign_id') then null
        when l.metadata->>'campaign_id' ~ '^[0-9]+$' and l.metadata->>'campaign_attribution' in ('campaign_id','ad_id') then coalesce(nullif(l.metadata->>'campaign_name',''),w.campaign_name)
        when w.campaign_count=1 and w.campaign_id ~ '^[0-9]+$' then w.campaign_name
        else null
      end campaign_name,
      regexp_replace(regexp_replace(coalesce(l.phone,''),'[^0-9]','','g'),'^(0034|34)(?=[0-9]{9}$)','','g') phone_key,
      regexp_replace(lower(translate(concat_ws(' ',l.first_name,l.last_name),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN')),'[^a-z0-9]','','g') name_key
    from public.leads l
    left join whatsapp_attribution w on w.lead_id=l.id
    where l.organization_id=v_org and l.clinic_id=p_clinic and l.deleted_at is null and lower(l.source)='meta'
      and l.status<>'duplicate' and coalesce(l.metadata->>'archived_as_test','false')<>'true'
      and coalesce(l.metadata->>'funnel_exclusion_reason','') not in ('technical_test','duplicate_phone')
      and coalesce(l.metadata->>'workflow','')<>'appointment_cancellation_rebook'
      and coalesce(l.metadata->>'workflow_category','')<>'internal_rebooking'
  ),
  patient_keys as materialized (
    select p.id,
      regexp_replace(regexp_replace(coalesce(p.phone,''),'[^0-9]','','g'),'^(0034|34)(?=[0-9]{9}$)','','g') phone_key,
      regexp_replace(lower(translate(concat_ws(' ',p.first_name,p.last_name_1,p.last_name_2),'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN')),'[^a-z0-9]','','g') name_key
    from public.patients p where p.organization_id=v_org and p.clinic_id=p_clinic and p.deleted_at is null
  ),
  contact_matches as (
    select l.id lead_id,p.id patient_id,
      case when l.name_key=p.name_key and length(l.name_key)>=8 then 1 else 2 end priority
    from meta_leads l join patient_keys p on p.phone_key=l.phone_key
    where l.patient_id is null and length(l.phone_key)>=9
    union all
    select l.id,p.id,3
    from meta_leads l join patient_keys p on p.name_key=l.name_key
    where l.patient_id is null and length(l.name_key)>=8
  ),
  candidates as (
    select lead_id,patient_id,min(priority) priority from contact_matches group by lead_id,patient_id
  ),
  best_candidates as (
    select lead_id,patient_id,dense_rank() over(partition by lead_id order by priority) as preference from candidates
  ),
  unique_contact as (
    select lead_id,min(patient_id::text)::uuid patient_id from best_candidates where preference=1 group by lead_id having count(*)=1
  ),
  direct_patient_candidates as (
    select l.id lead_id,a.patient_id from meta_leads l join public.appointments a
      on coalesce(a.lead_id::text,nullif(a.metadata->>'lead_id',''),nullif(a.metadata->'leadContext'->>'id',''),nullif(a.metadata->'leadContext'->>'lead_id',''))=l.id::text
    where a.organization_id=v_org and a.clinic_id=p_clinic and a.deleted_at is null and (l.patient_id is null or l.patient_id=a.patient_id)
    union
    select l.id,b.patient_id from meta_leads l join public.budgets b
      on coalesce(b.lead_id::text,nullif(b.metadata->>'lead_id',''),nullif(b.metadata->'leadContext'->>'id',''),nullif(b.metadata->'leadContext'->>'lead_id',''))=l.id::text
    where b.organization_id=v_org and b.clinic_id=p_clinic and b.deleted_at is null and (l.patient_id is null or l.patient_id=b.patient_id)
    union
    select l.id,p.patient_id from meta_leads l join public.payments p on nullif(p.metadata->>'lead_id','')=l.id::text
    where p.organization_id=v_org and p.clinic_id=p_clinic and p.deleted_at is null and (l.patient_id is null or l.patient_id=p.patient_id)
  ),
  direct_patient_unique as (
    select lead_id,min(patient_id::text)::uuid patient_id from direct_patient_candidates
    group by lead_id having count(distinct patient_id)=1
  ),
  linked as materialized (
    select l.*,coalesce(p.id,d.patient_id,u.patient_id) resolved_patient_id,(p.id is null and d.patient_id is null and u.patient_id is not null) contact_match
    from meta_leads l left join patient_keys p on p.id=l.patient_id
    left join unique_contact u on u.lead_id=l.id
    left join direct_patient_unique d on d.lead_id=l.id
  ),
  selected as materialized (
    select * from linked where (p_from is null or lead_at >= p_from::timestamp at time zone 'Europe/Madrid')
      and (p_to is null or lead_at < (p_to+1)::timestamp at time zone 'Europe/Madrid')
  ),
  -- Assign a patient to the first lead only when every known Meta lead has the same campaign.
  -- This prevents double counting even when the period changes. Missing or conflicting campaigns stay pending.
  patient_history as (
    select resolved_patient_id patient_id,min(lead_at) first_lead_at,
      count(distinct campaign_key) campaign_count,min(campaign_key) campaign_key,
      bool_and(contact_match) contact_only
    from linked where resolved_patient_id is not null group by resolved_patient_id
  ),
  cohort as materialized (
    select * from patient_history where (p_from is null or first_lead_at>=p_from::timestamp at time zone 'Europe/Madrid')
      and (p_to is null or first_lead_at<(p_to+1)::timestamp at time zone 'Europe/Madrid')
  ),
  direct_campaign_evidence as materialized (
    select a.patient_id,l.campaign_key
    from public.appointments a join linked l on coalesce(a.lead_id::text,nullif(a.metadata->>'lead_id',''),nullif(a.metadata->'leadContext'->>'id',''),nullif(a.metadata->'leadContext'->>'lead_id',''))=l.id::text and l.resolved_patient_id=a.patient_id
    where a.organization_id=v_org and a.clinic_id=p_clinic and a.deleted_at is null and a.status='completed' and a.starts_at>=l.lead_at and a.starts_at<=now() and l.campaign_key<>'unassigned'
    union
    select b.patient_id,l.campaign_key
    from public.budgets b join linked l on coalesce(b.lead_id::text,nullif(b.metadata->>'lead_id',''),nullif(b.metadata->'leadContext'->>'id',''),nullif(b.metadata->'leadContext'->>'lead_id',''))=l.id::text and l.resolved_patient_id=b.patient_id
    where b.organization_id=v_org and b.clinic_id=p_clinic and b.deleted_at is null and b.status='accepted' and b.accepted_at>=l.lead_at and b.accepted_at<=now() and l.campaign_key<>'unassigned'
    union
    select p.patient_id,l.campaign_key
    from public.payments p join linked l on nullif(p.metadata->>'lead_id','')=l.id::text and l.resolved_patient_id=p.patient_id
    where p.organization_id=v_org and p.clinic_id=p_clinic and p.deleted_at is null and p.status='completed' and p.paid_at>=l.lead_at and p.paid_at<=now() and l.campaign_key<>'unassigned'
  ),
  direct_campaigns as (
    select patient_id,count(distinct campaign_key) campaign_count,min(campaign_key) campaign_key
    from direct_campaign_evidence group by patient_id
  ),
  cohort_resolved as materialized (
    select h.*,
      case when h.campaign_count=1 and h.campaign_key<>'unassigned' then h.campaign_key
        when d.campaign_count=1 then d.campaign_key else 'unassigned' end attributed_campaign_key,
      not (h.campaign_count=1 and h.campaign_key<>'unassigned') and coalesce(d.campaign_count,0)=1 direct_attribution
    from cohort h left join direct_campaigns d on d.patient_id=h.patient_id
  ),
  attributed as materialized (
    select patient_id,first_lead_at,contact_only,attributed_campaign_key campaign_key,direct_attribution
    from cohort_resolved where attributed_campaign_key<>'unassigned'
  ),
  service_catalog as (
    select distinct upper(regexp_replace(translate(coalesce(s->>'name',s->>'service_name',''),'ÁÉÍÓÚÜÑáéíóúüñºª','AEIOUUNaeiouun'),'[^[:alnum:]]','','g')) service_norm,
      upper(regexp_replace(translate(coalesce(s->>'category',s->>'category_name',''),'ÁÉÍÓÚÜÑáéíóúüñºª','AEIOUUNaeiouun'),'[^[:alnum:]]','','g')) category_norm
    from public.clinic_settings cs cross join lateral jsonb_array_elements(case when jsonb_typeof(cs.payload->'services')='array' then cs.payload->'services' else '[]'::jsonb end) s
    where cs.organization_id=v_org and cs.clinic_id=p_clinic and cs.section='sales'
  ),
  appointment_services as (
    select h.patient_id,a.id,a.starts_at,
      upper(regexp_replace(translate(s.value,'ÁÉÍÓÚÜÑáéíóúüñºª','AEIOUUNaeiouun'),'[^[:alnum:]]','','g')) service_norm
    from attributed h join public.appointments a on a.patient_id=h.patient_id and a.organization_id=v_org and a.clinic_id=p_clinic
      and a.deleted_at is null and a.status='completed' and a.starts_at>=h.first_lead_at and a.starts_at<=now()
    cross join lateral jsonb_array_elements_text(case when jsonb_typeof(a.services)='array' then a.services else '[]'::jsonb end) s(value)
  ),
  appointment_flags as (
    select a.patient_id,a.id,a.starts_at,
      bool_or(a.service_norm like '%VALORACION%' or c.category_norm like '%VALORACION%') valuation,
      bool_or(a.service_norm like '1CONSULTA%' or a.service_norm like '%PRIMERACONSULTA%' or c.category_norm like '1CONSULTA%') first_consult,
      bool_or(coalesce(c.category_norm,'') ~ '^(FISIOTERAPIA|FISIOCONTROL|MBST|BOMBA|DPA|TRACCION|PONOS|ONDAS?DECHOQUE|IMOOVE|VACU|READAPTACION|MAGNETO|BRAINSWAY|SIS|ROBOT|PHYSICALM|NUTRICION)'
        and a.service_norm !~ 'VALORACION|^1CONSULTA|PRIMERACONSULTA|AVISO|LLAMADA|TELEF|REUNION|RESERVA') treatment
    from appointment_services a left join service_catalog c on c.service_norm=a.service_norm
    group by a.patient_id,a.id,a.starts_at
  ),
  first_visit as (
    select patient_id,min(starts_at) filter(where valuation or first_consult) first_visit_at,
      bool_or(valuation) valuation,bool_or(first_consult) first_consult
    from appointment_flags group by patient_id
  ),
  treatment as (
    select a.patient_id,true started from appointment_flags a join first_visit v on v.patient_id=a.patient_id
      where a.treatment and v.first_visit_at is not null and a.starts_at>=v.first_visit_at group by a.patient_id
  ),
  accepted_budgets as (
    select h.patient_id,count(*) accepted,coalesce(sum(b.total),0) accepted_amount
    from attributed h join public.budgets b on b.patient_id=h.patient_id and b.organization_id=v_org and b.clinic_id=p_clinic
      and b.deleted_at is null and b.status='accepted' and b.accepted_at>=h.first_lead_at and b.accepted_at<=now()
    group by h.patient_id
  ),
  net_payments as (
    select h.patient_id,coalesce(sum(case when p.payment_type='refund' then -abs(p.amount) else p.amount end),0) cash
    from cohort h join public.payments p on p.patient_id=h.patient_id and p.organization_id=v_org and p.clinic_id=p_clinic
      and p.deleted_at is null and (p.status='completed' or (p.status='refunded' and p.payment_type='refund' and p.amount<0))
      and p.paid_at>=h.first_lead_at and p.paid_at<=now()
    group by h.patient_id
  ),
  net_invoices as (
    select h.patient_id,coalesce(sum(case when i.invoice_type='R1' then -abs(i.total) else i.total end),0) invoiced
    from cohort h
      join public.payments p on p.patient_id=h.patient_id and p.organization_id=v_org and p.clinic_id=p_clinic
        and p.deleted_at is null and p.paid_at>=h.first_lead_at and p.paid_at<=now()
      join public.sales_invoices i on i.payment_id=p.id and i.organization_id=v_org and i.clinic_id=p_clinic and i.status in ('issued','rectified')
    group by h.patient_id
  ),
  prior_payers as materialized (
    select h.patient_id from attributed h where exists (
      select 1 from public.payments p where p.patient_id=h.patient_id and p.organization_id=v_org and p.clinic_id=p_clinic
        and p.deleted_at is null and p.status='completed' and p.payment_type<>'refund' and p.amount>0 and p.paid_at<h.first_lead_at
    )
  ),
  outcome as (
    select h.campaign_key,count(*) patients,
      count(*) filter(where h.contact_only) contact_patients,
      count(*) filter(where h.direct_attribution) direct_attributed_patients,
      count(*) filter(where v.valuation) valuations,count(*) filter(where v.first_consult) first_consults,
      count(*) filter(where v.valuation or v.first_consult) visits,
      count(*) filter(where t.started) started_treatments,count(*) filter(where b.accepted>0) accepted_budgets,
      count(*) filter(where t.started or b.accepted>0) treatments_closed,
      coalesce(sum(b.accepted_amount),0) accepted_amount,
      coalesce(sum(p.cash),0) cash,coalesce(sum(p.cash) filter(where h.contact_only),0) cash_contact,
      coalesce(sum(i.invoiced),0) invoiced,
      coalesce(sum(p.cash) filter(where prior.patient_id is not null),0) cash_prior,
      count(*) filter(where prior.patient_id is not null) prior_patients
    from attributed h left join first_visit v on v.patient_id=h.patient_id left join treatment t on t.patient_id=h.patient_id
      left join accepted_budgets b on b.patient_id=h.patient_id left join net_payments p on p.patient_id=h.patient_id
      left join net_invoices i on i.patient_id=h.patient_id
      left join prior_payers prior on prior.patient_id=h.patient_id
    group by h.campaign_key
  ),
  lead_counts as (
    select campaign_key,count(*) leads,count(*) filter(where resolved_patient_id is not null) linked_leads,
      count(*) filter(where resolved_patient_id is null) unlinked_leads,
      (array_agg(campaign_name order by lead_at desc) filter(where campaign_name is not null))[1] campaign_name
    from selected group by campaign_key
  ),
  spend_history as materialized (
    select campaign_id,campaign_name,day,spend,platform_leads,updated_at
    from public.marketing_ad_spend where organization_id=v_org and clinic_id=p_clinic and platform='meta' and currency='EUR'
  ),
  spend_coverage as (
    select min(day) spend_from,max(day) spend_to,max(updated_at) spend_updated_at from spend_history
  ),
  spend as (
    select campaign_id,sum(spend) spend,sum(platform_leads) platform_leads,
      (array_agg(campaign_name order by day desc))[1] campaign_name
    from spend_history where (p_from is null or day>=p_from) and (p_to is null or day<=p_to) group by campaign_id
  ),
  campaign_keys as (
    select campaign_key from lead_counts union select campaign_id from spend union select campaign_key from outcome
  ),
  bounds as (
    select coalesce(p_from,least((select min(lead_at at time zone 'Europe/Madrid')::date from selected),spend_from),spend_from) period_from,
      coalesce(p_to,v_today) period_to,spend_from,spend_to,spend_updated_at from spend_coverage
  ),
  report_rows as (
    select k.campaign_key campaign_id,
      case when k.campaign_key='unassigned' then 'Sin campaña identificada' else coalesce(s.campaign_name,l.campaign_name,k.campaign_key) end campaign_name,
      coalesce(l.leads,0) leads,coalesce(l.linked_leads,0) linked_leads,coalesce(l.unlinked_leads,0) unlinked_leads,
      s.platform_leads,s.spend,coalesce(o.patients,0) patients,coalesce(o.contact_patients,0) contact_patients,
      coalesce(o.valuations,0) valuations,coalesce(o.first_consults,0) first_consults,coalesce(o.visits,0) visits,
      coalesce(o.started_treatments,0) started_treatments,coalesce(o.accepted_budgets,0) accepted_budgets,
      coalesce(o.treatments_closed,0) treatments_closed,coalesce(o.accepted_amount,0) accepted_amount,
      coalesce(o.invoiced,0) invoiced_amount,
      coalesce(o.direct_attributed_patients,0) direct_attributed_patients,
      coalesce(o.cash,0) cash,coalesce(o.cash_contact,0) cash_contact,coalesce(o.cash_prior,0) cash_prior,coalesce(o.prior_patients,0) prior_patients
    from campaign_keys k left join lead_counts l using(campaign_key) left join outcome o using(campaign_key)
      left join spend s on s.campaign_id=k.campaign_key
  )
  select jsonb_build_object(
    'campaigns',coalesce((select jsonb_agg(to_jsonb(r) order by r.spend desc nulls last,r.leads desc,r.campaign_id) from report_rows r),'[]'::jsonb),
    'period_from',b.period_from,'period_to',b.period_to,'spend_from',b.spend_from,'spend_to',b.spend_to,'spend_updated_at',b.spend_updated_at,
    'spend_complete',coalesce(b.period_from>=b.spend_from and b.period_to<=b.spend_to,false),
    'invoice_tracking',true,
    'direct_lead_attribution',true,
    'pending',jsonb_build_object(
      'leads_without_patient',(select count(*) from selected where resolved_patient_id is null),
      'leads_without_campaign',(select count(*) from selected where campaign_key='unassigned'),
      'patients_multiple_campaigns',(select count(*) from cohort_resolved where campaign_count>1 and attributed_campaign_key='unassigned'),
      'patients_without_campaign',(select count(*) from cohort_resolved where campaign_count=1 and campaign_key='unassigned' and attributed_campaign_key='unassigned'),
      'patients_resolved_by_direct_lead',(select count(*) from cohort_resolved where direct_attribution),
      'cash_unassigned',(select coalesce(sum(p.cash),0) from cohort_resolved h join net_payments p on p.patient_id=h.patient_id where h.attributed_campaign_key='unassigned'),
      'invoiced_unassigned',(select coalesce(sum(i.invoiced),0) from cohort_resolved h join net_invoices i on i.patient_id=h.patient_id where h.attributed_campaign_key='unassigned')
    )
  ) into v_result from bounds b;
  return v_result;
end;
$$;
revoke all on function public.atlas_marketing_campaign_roas(uuid,date,date) from public,anon;
grant execute on function public.atlas_marketing_campaign_roas(uuid,date,date) to authenticated;
