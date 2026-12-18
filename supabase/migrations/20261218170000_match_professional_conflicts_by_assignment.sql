Warning: fs was declared with const; use let for reassignable variables.
-- Match professional conflicts by the assigned professional identity.
-- The former trigger treated any simultaneous therapist-held appointments as a clash,
-- even when their professionals were different.
CREATE OR REPLACE FUNCTION public.atlas_prevent_appointment_conflicts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  conflict_kind text;
  new_professional_minutes integer;
BEGIN
  IF tg_op='UPDATE' AND old.deleted_at IS NULL AND old.status<>'cancelled'
     AND row(new.organization_id,new.clinic_id,new.patient_id,new.starts_at,new.ends_at,new.resources,new.professionals,new.forced,new.metadata->>'professional_minutes')
         IS NOT DISTINCT FROM row(old.organization_id,old.clinic_id,old.patient_id,old.starts_at,old.ends_at,old.resources,old.professionals,old.forced,old.metadata->>'professional_minutes')
  THEN RETURN new; END IF;
  IF new.deleted_at IS NOT NULL OR new.status='cancelled' THEN RETURN new; END IF;
  IF new.ends_at<=new.starts_at THEN
    RAISE EXCEPTION USING errcode='22007',message='La hora de fin debe ser posterior a la hora de inicio.';
  END IF;

  IF current_setting('atlas.migration_mode',true)='on'
     AND coalesce(new.metadata->>'migration_source','')='koibox'
     AND coalesce(new.metadata->>'migration_run_id','')<>''
  THEN RETURN new; END IF;

  new_professional_minutes:=public.atlas_appointment_professional_minutes(new.services,new.metadata,new.starts_at,new.ends_at);
  PERFORM pg_advisory_xact_lock(hashtextextended(new.clinic_id::text,0));

  WITH candidates AS MATERIALIZED (
    SELECT a.patient_id,a.resources,a.professionals,a.services,a.metadata,a.starts_at,a.ends_at
    FROM public.appointments a
    WHERE a.clinic_id=new.clinic_id
      AND a.id<>new.id
      AND a.deleted_at IS NULL
      AND a.status<>'cancelled'
      AND NOT coalesce(new.forced,false)
      AND a.starts_at<new.ends_at
      AND new.starts_at<a.ends_at
  )
  SELECT classified.kind INTO conflict_kind
  FROM (
    SELECT CASE
      WHEN a.patient_id=new.patient_id THEN 'patient'
      WHEN EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(coalesce(new.resources,'[]'::jsonb)) nr
        JOIN jsonb_array_elements_text(coalesce(a.resources,'[]'::jsonb)) ar ON ar.value=nr.value
        WHERE NOT (coalesce(new.professionals,'[]'::jsonb) ? nr.value)
          AND NOT (coalesce(a.professionals,'[]'::jsonb) ? ar.value)
      ) THEN 'resource'
      WHEN new_professional_minutes>0
        AND public.atlas_appointment_professional_minutes(a.services,a.metadata,a.starts_at,a.ends_at)>0
        AND a.starts_at<new.starts_at+make_interval(mins=>new_professional_minutes)
        AND new.starts_at<a.starts_at+make_interval(mins=>public.atlas_appointment_professional_minutes(a.services,a.metadata,a.starts_at,a.ends_at))
        AND EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(coalesce(new.professionals,'[]'::jsonb)) np
          JOIN jsonb_array_elements_text(coalesce(a.professionals,'[]'::jsonb)) ap ON ap.value=np.value
        )
      THEN 'professional'
    END AS kind
    FROM candidates a
  ) classified
  WHERE classified.kind IS NOT NULL
  LIMIT 1;

  IF conflict_kind IS NOT NULL THEN
    IF new.organization_id='f91a73e3-1e93-43ab-a9bf-0f32c309d6b2'::uuid
       AND new.clinic_id='bb64ef32-ae0a-478f-bc30-bf6ce554567a'::uuid
       AND auth.uid() IS NOT NULL
       AND public.has_clinic_permission(new.organization_id,new.clinic_id,'agenda_write')
       AND new.metadata->>'last_actor_id'=auth.uid()::text
       AND coalesce(new.metadata->>'_server_write_key','')~'^[0-9a-f]{64}$'
       AND (tg_op='INSERT' OR new.metadata->>'_server_write_key' IS DISTINCT FROM old.metadata->>'_server_write_key')
    THEN
      new.forced:=true;
      new.force_reason:='Solapamiento manual autorizado desde ATLAS Alicante';
      new.metadata:=coalesce(new.metadata,'{}'::jsonb)||jsonb_build_object(
        'overlap_authorized',true,
        'manual_overlap_authorization',jsonb_build_object(
          'actor_id',auth.uid(),'authorized_at',clock_timestamp(),
          'conflict_kind',conflict_kind,'write_key',new.metadata->>'_server_write_key'
        )
      );
      RETURN new;
    END IF;
    RAISE EXCEPTION USING errcode='23P01',
      message=CASE conflict_kind
        WHEN 'patient' THEN 'El paciente ya tiene otra cita en ese horario.'
        WHEN 'resource' THEN 'Uno de los equipos o recursos ya está reservado.'
        ELSE 'Uno de los profesionales ya está ocupado.'
      END;
  END IF;
  RETURN new;
END;
$function$
;

