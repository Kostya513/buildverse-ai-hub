-- Bind completed verification evidence to the exact profile scope of its attempt.
DO $
DECLARE
  existing_fk RECORD;
BEGIN
  FOR existing_fk IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid='buildverse_buyer_legal_verification_attempts'::regclass
       AND c.confrelid='buildverse_buyer_legal_profile_verifications'::regclass
       AND c.contype='f'
       AND c.conkey=ARRAY[(
         SELECT a.attnum
           FROM pg_attribute a
          WHERE a.attrelid='buildverse_buyer_legal_verification_attempts'::regclass
            AND a.attname='verification_id'
       )]::smallint[]
  LOOP
    EXECUTE format(
      'ALTER TABLE buildverse_buyer_legal_verification_attempts DROP CONSTRAINT %I',
      existing_fk.conname
    );
  END LOOP;
END $;

ALTER TABLE buildverse_buyer_legal_verification_attempts
  ADD CONSTRAINT buildverse_buyer_verification_attempt_evidence_scope_fk
  FOREIGN KEY (owner_id,project_id,profile_id,verification_id)
  REFERENCES buildverse_buyer_legal_profile_verifications(owner_id,project_id,profile_id,verification_id);

COMMENT ON CONSTRAINT buildverse_buyer_verification_attempt_evidence_scope_fk
  ON buildverse_buyer_legal_verification_attempts IS
  'A completed verification attempt can reference evidence only for the exact buyer legal profile and project recorded by that attempt.';
