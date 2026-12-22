CREATE OR REPLACE FUNCTION public.atlas_upsert_budget_checked(p_patient_id uuid, p_client_ref text, p_budget jsonb, p_lines jsonb, p_expected_updated_at timestamp with time zone, p_operation_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_clinic uuid;
  v_old public.budgets;
begin
  if auth.uid() is null or nullif(p_operation_id, '') is null then
    raise exception 'Se requiere una sesión y referencia de guardado';
  end if;

  select clinic_id
  into v_clinic
  from public.patients
  where id = p_patient_id
    and deleted_at is null;

  if v_clinic is null then
    raise exception 'Paciente no disponible';
  end if;

  if not pg_try_advisory_xact_lock(hashtextextended(v_clinic::text || ':' || p_client_ref, 0)) then
    raise exception 'Otro guardado de este presupuesto sigue en curso. Vuelve a intentarlo.'
      using errcode = 'PT409';
  end if;

  select *
  into v_old
  from public.budgets
  where clinic_id = v_clinic
    and client_ref = p_client_ref
  for update;

  if found then
    if v_old.patient_id <> p_patient_id or v_old.deleted_at is not null then
      raise exception 'Presupuesto no disponible';
    end if;
    if v_old.metadata ->> 'last_server_operation' = p_operation_id then
      return jsonb_build_object(
        'id', v_old.id,
        'budget_number', v_old.budget_number,
        'client_ref', v_old.client_ref,
        'updated_at', v_old.updated_at
      );
    end if;
    if p_expected_updated_at is null or v_old.updated_at is distinct from p_expected_updated_at then
      raise exception 'Otro usuario ha actualizado este presupuesto. Revisa la versión del servidor antes de guardar.'
        using errcode = 'PT409';
    end if;
  end if;

  return public.atlas_upsert_budget(
    p_patient_id,
    p_client_ref,
    jsonb_set(
      p_budget,
      '{metadata}',
      coalesce(p_budget -> 'metadata', '{}'::jsonb)
        || jsonb_build_object('last_server_operation', p_operation_id)
    ),
    p_lines
  );
end;
$function$
;

