begin;

do $$
declare
  v_org uuid;
  v_clinic uuid;
  v_period date;
  v_payload jsonb;
  v_values jsonb;
  v_targets jsonb;
  metric record;
begin
  select organization_id,id into strict v_org,v_clinic
  from public.clinics where name='FisioSport Alicante';

  foreach v_period in array array[date '2026-11-01',date '2026-12-01'] loop
    v_payload:=public.atlas_team_goals_sync_payload(v_period);
    v_values:=public.atlas_objectives_alicante_values(v_org,v_clinic,v_period);
    v_targets:=public.atlas_objectives_alicante_targets(v_org,v_clinic,v_period);
    if v_payload->>'p_source_clinic' is distinct from 'Alicante'
       or (v_payload->>'p_period')::date is distinct from v_period then
      raise exception 'Clínica o mes incorrectos';
    end if;
    for metric in select * from (values
      ('team_net_invoicing','p_revenue','p_revenue_target'),
      ('team_mbst_paid_sessions','p_mbst_sessions','p_mbst_target'),
      ('team_bomba_paid_sessions','p_bomba_sessions','p_bomba_target'),
      ('team_traction_paid_sessions','p_robot_traction_sessions','p_robot_traction_target'),
      ('team_brains_paid_sessions','p_brains_sessions','p_brains_target')
    ) as mapping(local_key,value_key,target_key) loop
      if (v_payload->>metric.value_key)::numeric is distinct from coalesce((v_values->>metric.local_key)::numeric,0)
         or (v_payload->>metric.target_key)::numeric is distinct from coalesce((v_targets->>metric.local_key)::numeric,0) then
        raise exception 'La métrica % difiere del panel de Alicante para %',metric.local_key,v_period;
      end if;
    end loop;
  end loop;
end
$$;

rollback;
