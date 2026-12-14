-- Candidate only. Review and install before publishing the corresponding interface.
-- Does not update existing appointments or send messages.
create schema atlas_notice_private;
revoke all on schema atlas_notice_private from public;
create table public.appointment_change_notices (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null unique,
 organization_id uuid not null, clinic_id uuid not null,
 appointment_id uuid references public.appointments(id) on delete set null,
 patient_id uuid references public.patients(id) on delete set null,
 appointment_updated_at timestamptz not null,
 previous_starts_at timestamptz not null, starts_at timestamptz not null,
 status text not null default 'queued' check(status in ('queued','sending','sent','failed','uncertain')),
 created_by uuid not null, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(), provider_message_id text, error_message text,
 check(date_trunc('minute',previous_starts_at at time zone 'UTC')<>date_trunc('minute',starts_at at time zone 'UTC'))
);
create index appointment_change_notices_appointment_idx on public.appointment_change_notices(appointment_id) where appointment_id is not null;
create index appointment_change_notices_patient_idx on public.appointment_change_notices(patient_id) where patient_id is not null;
alter table public.appointment_change_notices enable row level security;
revoke all on public.appointment_change_notices from public,anon,authenticated,service_role;
grant select,update on public.appointment_change_notices to service_role;

create function atlas_notice_private.capture_appointment_change_notice() returns trigger
language plpgsql security definer set search_path='' as $$
declare notice jsonb; request uuid;
begin
 notice:=new.metadata->'appointmentChangeNotice';
 if notice is null or notice->>'request_id' is not distinct from old.metadata->'appointmentChangeNotice'->>'request_id'
    or date_trunc('minute',old.starts_at at time zone 'UTC')=date_trunc('minute',new.starts_at at time zone 'UTC') then return new; end if;
 if auth.uid() is null or not public.has_clinic_permission(new.organization_id,new.clinic_id,'agenda_write') then raise exception 'Sin permiso para solicitar un aviso de cambio'; end if;
 if new.patient_id is null or old.patient_id is distinct from new.patient_id or old.organization_id is distinct from new.organization_id or old.clinic_id is distinct from new.clinic_id
    or new.deleted_at is not null or old.deleted_at is not null or old.status in ('cancelled','completed','in_progress') or new.status in ('cancelled','completed','in_progress')
    or old.metadata->>'historico'='true' or new.metadata->>'historico'='true' then raise exception 'Este cambio no admite aviso de cita'; end if;
 if (notice->>'previous_starts_at')::timestamptz is distinct from old.starts_at or (notice->>'new_starts_at')::timestamptz is distinct from new.starts_at then raise exception 'El horario ha cambiado; revisa la cita antes de avisar'; end if;
 if old.metadata->>'kind' in ('direct_sale','historical_sale') or new.metadata->>'kind' in ('direct_sale','historical_sale')
    or exists(select 1 from jsonb_array_elements_text(coalesce(new.services,'[]'::jsonb)) service where lower(trim(service)) ~ '^(avisos?$|llamada|seguimiento)') then raise exception 'Esta anotación no es una cita asistencial'; end if;
 request:=(notice->>'request_id')::uuid;
 -- Unique operation IDs are never silently reused for a different edit.
 insert into public.appointment_change_notices(request_id,organization_id,clinic_id,appointment_id,patient_id,appointment_updated_at,previous_starts_at,starts_at,created_by)
 values(request,new.organization_id,new.clinic_id,new.id,new.patient_id,new.updated_at,old.starts_at,new.starts_at,auth.uid());
 return new;
end $$;
revoke all on function atlas_notice_private.capture_appointment_change_notice() from public,anon,authenticated;
create trigger atlas_capture_appointment_change_notice after update on public.appointments
for each row when (new.organization_id='f91a73e3-1e93-43ab-a9bf-0f32c309d6b2'::uuid and new.clinic_id='bb64ef32-ae0a-478f-bc30-bf6ce554567a'::uuid and new.starts_at is distinct from old.starts_at) execute function atlas_notice_private.capture_appointment_change_notice();

create function public.atlas_appointment_notice_contact_allowed(target_org uuid,target_clinic uuid,target_patient uuid,target_phone text)
returns boolean language sql stable security invoker set search_path='' as $$
 select not exists(select 1 from public.leads l where l.organization_id=target_org and l.clinic_id=target_clinic and l.deleted_at is null
  and (l.patient_id=target_patient or public.atlas_wa_phone(l.phone)=target_phone) and l.metadata->>'no_contact'='true')
 and not exists(select 1 from public.whatsapp_conversations c where c.organization_id=target_org and c.clinic_id=target_clinic
  and public.atlas_wa_phone(c.contact_phone)=target_phone and c.metadata->>'no_contact'='true');
$$;
revoke all on function public.atlas_appointment_notice_contact_allowed(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.atlas_appointment_notice_contact_allowed(uuid,uuid,uuid,text) to service_role;
