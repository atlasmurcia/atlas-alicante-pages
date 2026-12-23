-- The first-month aftercare visits use the service "Seguimiento presencial"
-- for both the osteopath and the assigned readaptation professional.
-- Preserve the installed validator body and its other clinic-specific rules.
begin;
do $migration$
declare
  function_definition text;
  old_check text := $old$if r->'services'<>jsonb_build_array(case when r->'metadata'->>'aftercareVisit'='osteo' then 'Osteopatía' else 'Readaptación' end) then raise exception 'Servicio incorrecto en la revisión presencial.';end if;$old$;
  new_check text := $new$if r->'services'<>jsonb_build_array('Seguimiento presencial') then raise exception 'Servicio incorrecto en la revisión presencial.';end if;$new$;
begin
  function_definition := pg_get_functiondef(
    'public.atlas_aftercare_validate(jsonb,jsonb,jsonb)'::regprocedure
  );
  if position(old_check in function_definition) = 0 then
    if position(new_check in function_definition) > 0 then return; end if;
    raise exception 'No se encontró la validación esperada de revisión presencial; no se modificó la función.';
  end if;
  if position(old_check in substring(function_definition from position(old_check in function_definition) + length(old_check))) > 0 then
    raise exception 'La validación antigua aparece más de una vez; no se modificó la función.';
  end if;
  execute replace(function_definition, old_check, new_check);
end;
$migration$;
commit;