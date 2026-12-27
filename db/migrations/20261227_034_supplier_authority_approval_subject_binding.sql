-- Bind every two-person approval directly to the representative account.
-- The JSON evidence remains an immutable snapshot; this typed FK is the authorization guard.
ALTER TABLE buildverse_supplier_representative_authority_approvals
  ADD COLUMN representative_user_id TEXT;

UPDATE buildverse_supplier_representative_authority_approvals
   SET representative_user_id = COALESCE(
     evidence_json->>'representativeUserId',
     evidence_json->>'representative_user_id'
   )
 WHERE representative_user_id IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM buildverse_supplier_representative_authority_approvals
     WHERE representative_user_id IS NULL OR length(trim(representative_user_id))=0
  ) THEN
    RAISE EXCEPTION 'Existing authority approval is missing its representative identity binding';
  END IF;
END $$;

ALTER TABLE buildverse_supplier_representative_authority_approvals
  ALTER COLUMN representative_user_id SET NOT NULL,
  ADD CONSTRAINT buildverse_supplier_authority_approval_subject_fk
    FOREIGN KEY (representative_user_id)
    REFERENCES buildverse_account_credentials(user_id);

CREATE INDEX buildverse_supplier_authority_approval_subject_idx
  ON buildverse_supplier_representative_authority_approvals(representative_user_id, status);
