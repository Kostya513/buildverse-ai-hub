-- Bind completed verification evidence to the exact profile scope of its attempt.
ALTER TABLE buildverse_buyer_legal_verification_attempts
  DROP CONSTRAINT buildverse_buyer_legal_verification_attempts_verification_id_fkey;

ALTER TABLE buildverse_buyer_legal_verification_attempts
  ADD CONSTRAINT buildverse_buyer_verification_attempt_evidence_scope_fk
  FOREIGN KEY (owner_id,project_id,profile_id,verification_id)
  REFERENCES buildverse_buyer_legal_profile_verifications(owner_id,project_id,profile_id,verification_id);

COMMENT ON CONSTRAINT buildverse_buyer_verification_attempt_evidence_scope_fk
  ON buildverse_buyer_legal_verification_attempts IS
  'A completed verification attempt can reference evidence only for the exact buyer legal profile and project recorded by that attempt.';
