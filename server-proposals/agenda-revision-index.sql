-- ATLAS Alicante: apply as a transaction through the migration service.
-- No appointment rows, policies or functions change. Abort rather than wait
-- behind active writes or keep writers waiting for a long index build.
-- The revision probe deliberately includes soft-deleted appointments so other
-- reception desks detect deletions too; its index must not be a partial index.
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';
CREATE INDEX IF NOT EXISTS appointments_org_clinic_revision_all_idx
  ON public.appointments (organization_id, clinic_id, updated_at DESC);
