-- Solo para pruebas aisladas. La tabla y su política ya existen en Alicante.
create table public.atlas_patient_receipt_links (
  payment_id uuid primary key references public.payments(id) on delete restrict,
  organization_id uuid not null,
  clinic_id uuid not null,
  original_patient_id uuid not null references public.patients(id) on delete restrict,
  patient_id uuid not null references public.patients(id) on delete restrict,
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (patient_id<>original_patient_id),
  check (clinic_id='bb64ef32-ae0a-478f-bc30-bf6ce554567a' and organization_id='f91a73e3-1e93-43ab-a9bf-0f32c309d6b2')
);
alter table public.atlas_patient_receipt_links enable row level security;
revoke all on public.atlas_patient_receipt_links from public, anon, authenticated, service_role;
grant select on public.atlas_patient_receipt_links to authenticated;
create policy read_patient_receipt_links on public.atlas_patient_receipt_links for select to authenticated
using (public.has_clinic_permission(organization_id,clinic_id,'patients_read')
   and public.has_clinic_permission(organization_id,clinic_id,'payments_read')
   and exists (select 1 from public.payments p where p.id=payment_id and p.clinic_id=atlas_patient_receipt_links.clinic_id
      and p.organization_id=atlas_patient_receipt_links.organization_id and p.patient_id=original_patient_id
      and p.appointment_id=atlas_patient_receipt_links.appointment_id and p.deleted_at is null));
comment on table public.atlas_patient_receipt_links is 'Correcciones documentadas de asociación en fichas. El justificante original y su titular de emisión permanecen inalterados.';
