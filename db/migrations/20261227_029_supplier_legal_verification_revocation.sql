-- Permit explicit revocation while retaining immutable verification evidence.
-- The application transaction detaches the supplier FK before setting revoked_at.
DO $$
DECLARE constraint_name text;
BEGIN
 FOR constraint_name IN SELECT conname FROM pg_constraint
  WHERE conrelid='buildverse_supplier_legal_verifications'::regclass
    AND contype='c' AND pg_get_constraintdef(oid) ILIKE '%revoked_at%'
 LOOP EXECUTE format('ALTER TABLE buildverse_supplier_legal_verifications DROP CONSTRAINT %I',constraint_name); END LOOP;
END $$;
ALTER TABLE buildverse_supplier_legal_verifications
 ADD CONSTRAINT buildverse_supplier_legal_verification_revocation_time_check
 CHECK (revoked_at IS NULL OR (result='verified' AND revoked_at >= checked_at));
COMMENT ON COLUMN buildverse_supplier_legal_verifications.revoked_at IS
 'Timestamp of explicit revocation. Revoked evidence remains historical and is never eligible for current supplier verification.';
