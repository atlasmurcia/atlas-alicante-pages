-- Candidate only. Review the real schema/guards and obtain installation approval first.
-- No historical rows, policies, existing functions, or security protections are changed.
begin;
create function public.atlas_rebook_cancelled_appointment(
 p_organization_id uuid,p_clinic_id uuid,p_appointment_id uuid,p_client_ref text,
 p_expected_updated_at timestamptz,p_starts_at timestamptz,p_ends_at timestamptz,p_actor_name text
) returns jsonb language plpgsql security invoker set search_path = '' as $function$
declare
 original public.appointments%rowtype; saved public.appointments%rowtype;
 replacement_ref text; meta jsonb; at_time timestamptz := clock_timestamp(); actor text;
begin
 if auth.uid() is null or not public.has_clinic_permission(p_organization_id,p_clinic_id,'agenda_read') or not public.has_clinic_permission(p_organization_id,p_clinic_id,'agenda_write') then
  raise exception using errcode='42501',message='La sesión no tiene permiso para reprogramar en esta clínica.';
 end if;
 if (p_appointment_id is null and nullif(p_client_ref,'') is null) or p_expected_updated_at is null or p_starts_at is null or p_ends_at is null
  or not isfinite(p_starts_at) or not isfinite(p_ends_at) or p_ends_at<=p_starts_at then
  raise exception 'Actualiza la ficha y selecciona una fecha y hora válidas.';
 end if;
 -- Same short lock used by atomic planning: also serializes legacy REST writers.
 -- No network work occurs while held. Existing triggers still run on the INSERT.
 perform set_config('lock_timeout','5s',true);
 lock table public.appointments in share row exclusive mode;
 select * into original from public.appointments a where a.organization_id=p_organization_id and a.clinic_id=p_clinic_id
  and ((p_appointment_id is not null and a.id=p_appointment_id) or (p_appointment_id is null and a.client_ref=p_client_ref)) for update;
 if not found or original.deleted_at is not null then raise exception 'No se encuentra la cita cancelada en esta clínica.'; end if;
 if p_client_ref is not null and original.client_ref is distinct from p_client_ref then raise exception 'La referencia de la cita ha cambiado. Actualiza la ficha.'; end if;
 if original.status<>'cancelled' or coalesce(original.metadata->>'historico','false')='true' then raise exception 'La cita no está cancelada o es histórica y está protegida.'; end if;
 if original.updated_at is distinct from p_expected_updated_at then raise exception 'Otra persona ha modificado la cita. Actualiza la ficha antes de reprogramarla.'; end if;
 if p_ends_at-p_starts_at is distinct from original.ends_at-original.starts_at then raise exception 'La reprogramación debe conservar la duración original.'; end if;
 if not exists(select 1 from public.patients p where p.id=original.patient_id and p.organization_id=p_organization_id and p.clinic_id=p_clinic_id and p.deleted_at is null) then raise exception 'No se ha podido confirmar la ficha del paciente.'; end if;
 replacement_ref:='reschedule:'||original.id::text;
 select * into saved from public.appointments a where a.organization_id=p_organization_id and a.clinic_id=p_clinic_id and a.client_ref=replacement_ref;
 if found then
  if saved.deleted_at is not null or saved.status<>'pending' or saved.patient_id is distinct from original.patient_id
   or saved.starts_at is distinct from p_starts_at or saved.ends_at is distinct from p_ends_at
   or saved.metadata->'reprogrammedFrom'->>'id' is distinct from original.id::text
   or saved.services is distinct from original.services or not (saved.resources @> original.resources and original.resources @> saved.resources) or not (saved.professionals @> original.professionals and original.professionals @> saved.professionals) then
   raise exception 'Esta cita ya tiene una reprogramación. Revisa la nueva cita en la ficha; no se ha creado otra.';
  end if;
  return jsonb_build_object('original',to_jsonb(original),'appointment',to_jsonb(saved),'alreadyApplied',true);
 end if;
 if exists(select 1 from public.appointments a where a.organization_id=p_organization_id and a.clinic_id=p_clinic_id and a.patient_id=original.patient_id
  and a.deleted_at is null and a.status<>'cancelled' and a.starts_at<p_ends_at and a.ends_at>p_starts_at) then
  raise exception using errcode='23P01',message='El paciente ya tiene otra cita en ese horario. Selecciona otra fecha u hora.';
 end if;
 actor:=coalesce(nullif(left(btrim(p_actor_name),160),''),'Usuario de ATLAS');
 meta:=(coalesce(original.metadata,'{}'::jsonb)-'reprogrammedTo'-'_server_write_key'-'centralId'-'centralRef'-'centralUpdatedAt'-'id'-'localId'-'_serverSavePending'-'_serverSaveError'-'_serverFailedFingerprint')
  ||jsonb_build_object('status','Pendiente','planConflict',false,'overlap_authorized',false,'conflictOverride',false,'forced',false,'forceReason','','cancelledAt',null,'cancelledBy',null,'cancelReason','',
   'reprogrammedFrom',jsonb_build_object('id',original.id,'clientRef',original.client_ref,'startsAt',original.starts_at,'endsAt',original.ends_at),
   'last_actor_id',auth.uid(),'last_actor_name',actor,
   'history',(case when jsonb_typeof(original.metadata->'history')='array' then original.metadata->'history' else '[]'::jsonb end)||jsonb_build_array(jsonb_build_object('at',at_time,'user',actor,'action','Nueva cita pendiente reprogramada; cancelación original conservada','originalAppointmentId',original.id)));
 -- Copy the authoritative treatment and assignments; never reconstruct from browser defaults.
 insert into public.appointments(organization_id,clinic_id,patient_id,starts_at,ends_at,status,services,resources,professionals,notes,forced,force_reason,cancelled_at,cancellation_reason,client_ref,created_by,metadata,lead_id,lead_attribution_method)
 values(original.organization_id,original.clinic_id,original.patient_id,p_starts_at,p_ends_at,'pending',original.services,original.resources,original.professionals,original.notes,false,null,null,null,replacement_ref,auth.uid(),meta,original.lead_id,original.lead_attribution_method)
 returning * into saved;
 -- A pre-existing clinic rule may reject or normalize an old treatment.
 -- Confirm invariants inside this transaction so a mismatch rolls back the insert.
 if saved.status<>'pending' or saved.starts_at is distinct from p_starts_at or saved.ends_at is distinct from p_ends_at
  or saved.services is distinct from original.services or saved.notes is distinct from original.notes
  or not (saved.resources @> original.resources and original.resources @> saved.resources)
  or not (saved.professionals @> original.professionals and original.professionals @> saved.professionals)
  or saved.forced or saved.deleted_at is not null then
  raise exception 'Las reglas de la clínica no permiten conservar esta duración o asignación. Revisa la cita original antes de reprogramar; no se ha creado ninguna reserva.';
 end if;
 return jsonb_build_object('original',to_jsonb(original),'appointment',to_jsonb(saved),'alreadyApplied',false);
end;
$function$;
revoke all on function public.atlas_rebook_cancelled_appointment(uuid,uuid,uuid,text,timestamptz,timestamptz,timestamptz,text) from public,anon;
grant execute on function public.atlas_rebook_cancelled_appointment(uuid,uuid,uuid,text,timestamptz,timestamptz,timestamptz,text) to authenticated;
comment on function public.atlas_rebook_cancelled_appointment(uuid,uuid,uuid,text,timestamptz,timestamptz,timestamptz,text) is 'Creates one pending replacement for a cancelled appointment without modifying its original record. Exact retries are idempotent. Runs as caller with existing RLS and triggers.';
-- An older open screen must not reactivate the original after a replacement exists.
create function public.atlas_guard_rebooked_cancellation()
returns trigger language plpgsql security invoker set search_path = '' as $guard$
begin
 if old.status='cancelled' and new.status<>'cancelled' and exists(
  select 1 from public.appointments a where a.organization_id=old.organization_id and a.clinic_id=old.clinic_id
   and a.client_ref='reschedule:'||old.id::text
 ) then raise exception 'Esta cancelación ya tiene una cita reprogramada. Conserva el original y gestiona la nueva cita desde la ficha.'; end if;
 return new;
end;
$guard$;
revoke all on function public.atlas_guard_rebooked_cancellation() from public,anon;
create trigger atlas_guard_rebooked_cancellation before update of status on public.appointments
for each row execute function public.atlas_guard_rebooked_cancellation();
commit;
