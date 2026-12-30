-- Read-only projection for patient files. Receipt, accounting and invoice actions use payments.
create view public.atlas_patient_payment_history
with (security_invoker = true) as
select p.id, p.organization_id, p.clinic_id, p.patient_id, p.budget_id, p.appointment_id,
       p.payment_type, p.amount, p.method, p.status, p.external_reference, p.notes, p.paid_at,
       p.receipt_number, p.client_ref, p.metadata, p.cancellation_reason, p.cancelled_at,
       p.created_by, p.created_at, p.updated_at, p.deleted_at,
       coalesce(l.patient_id, p.patient_id) as history_patient_id,
       l.payment_id is not null as corrected_history
from public.payments p
left join public.atlas_patient_receipt_links l on l.payment_id=p.id
  and l.clinic_id=p.clinic_id and l.organization_id=p.organization_id
  and l.original_patient_id=p.patient_id and l.appointment_id=p.appointment_id
where p.clinic_id='bb64ef32-ae0a-478f-bc30-bf6ce554567a'
  and p.organization_id='f91a73e3-1e93-43ab-a9bf-0f32c309d6b2';
revoke all on public.atlas_patient_payment_history from public, anon, authenticated, service_role;
grant select on public.atlas_patient_payment_history to authenticated;

-- Totals use the original ledger plus a paired, read-only attribution adjustment.
-- No payment, balance or receipt is written by either view.
create view public.atlas_patient_history_adjustments
with (security_invoker = true) as
select p.organization_id, p.clinic_id, p.id, p.paid_at, effect.patient_id, effect.delta
from public.atlas_patient_payment_history p
cross join lateral (values (p.patient_id, -p.amount), (p.history_patient_id, p.amount)) effect(patient_id,delta)
where p.corrected_history and p.status='completed' and p.deleted_at is null;
revoke all on public.atlas_patient_history_adjustments from public, anon, authenticated, service_role;
grant select on public.atlas_patient_history_adjustments to authenticated;
