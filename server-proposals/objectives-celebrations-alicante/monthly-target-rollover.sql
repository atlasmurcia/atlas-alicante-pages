CREATE OR REPLACE FUNCTION public.atlas_objectives_alicante_targets(
  p_organization_id uuid, p_clinic_id uuid, p_period date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  selected_month date := date_trunc('month', p_period)::date;
  configured jsonb;
  current_month date;
  previous_results jsonb;
  metric text;
  override_value jsonb;
  prior_target numeric;
  achieved numeric;
  targets jsonb := '{}'::jsonb;
BEGIN
  SELECT s.payload->'team_goals'->'periods' INTO configured
  FROM public.clinic_settings s
  WHERE s.organization_id = p_organization_id
    AND s.clinic_id = p_clinic_id AND s.section = 'other';

  SELECT min(to_date(period_key || '-01', 'YYYY-MM-DD')) INTO current_month
  FROM jsonb_object_keys(coalesce(configured, '{}'::jsonb)) AS periods(period_key)
  WHERE period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND period_key <= to_char(selected_month, 'YYYY-MM');

  WHILE current_month <= selected_month LOOP
    IF targets <> '{}'::jsonb THEN
      previous_results := public.atlas_objectives_alicante_values(
        p_organization_id, p_clinic_id, (current_month - interval '1 month')::date);
    END IF;
    FOREACH metric IN ARRAY ARRAY[
      'team_net_invoicing', 'team_traction_paid_sessions', 'team_mbst_paid_sessions',
      'team_bomba_paid_sessions', 'team_brains_paid_sessions'
    ] LOOP
      override_value := configured->to_char(current_month, 'YYYY-MM')->metric;
      prior_target := coalesce((targets->>metric)::numeric, 0);
      achieved := coalesce((previous_results->>metric)::numeric, 0);

      IF override_value IS NOT NULL THEN
        prior_target := CASE WHEN override_value->>'active' = 'false' THEN 0
          ELSE greatest(0, coalesce((override_value->>'target')::numeric, 0)) END;
      ELSIF prior_target > 0 AND achieved >= prior_target THEN
        prior_target := achieved + CASE WHEN metric = 'team_net_invoicing' THEN 5000 ELSE 10 END;
      END IF;
      targets := jsonb_set(targets, ARRAY[metric], to_jsonb(prior_target));
    END LOOP;
    current_month := (current_month + interval '1 month')::date;
  END LOOP;
  RETURN targets;
END;
$$;

REVOKE ALL ON FUNCTION public.atlas_objectives_alicante_targets(uuid,uuid,date)
  FROM public, anon, authenticated;
