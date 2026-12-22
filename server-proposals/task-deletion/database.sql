-- Required for permanent deletion from the ATLAS Tareas screen.
-- Apply separately to this clinic's Supabase database after review.
-- The policies scope deletion to the signed-in user's clinic permissions.

CREATE POLICY "internal tasks delete by clinic"
ON public.atlas_internal_tasks
FOR DELETE
TO authenticated
USING (has_clinic_permission(organization_id, clinic_id, 'agenda_write'::text));

CREATE POLICY "patient task communications delete by clinic"
ON public.patient_communications
FOR DELETE
TO authenticated
USING (
  channel = 'task'
  AND has_clinic_permission(organization_id, clinic_id, 'patients_write'::text)
);
