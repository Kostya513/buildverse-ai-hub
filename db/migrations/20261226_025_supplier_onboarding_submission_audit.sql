-- Durable, replay-safe supplier application submission and organization-scoped audit.
ALTER TABLE buildverse_supplier_onboarding_applications
  ADD COLUMN idempotency_key TEXT,
  ADD COLUMN payload_sha256 CHAR(64);

UPDATE buildverse_supplier_onboarding_applications
   SET idempotency_key = 'legacy:' || application_id,
       payload_sha256 = repeat('0',64)
 WHERE idempotency_key IS NULL OR payload_sha256 IS NULL;

ALTER TABLE buildverse_supplier_onboarding_applications
  ALTER COLUMN idempotency_key SET NOT NULL,
  ALTER COLUMN payload_sha256 SET NOT NULL,
  ADD CONSTRAINT buildverse_supplier_onboarding_idempotency_key_check
    CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  ADD CONSTRAINT buildverse_supplier_onboarding_payload_hash_check
    CHECK (payload_sha256 ~ '^[a-f0-9]{64}$');

CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_onboarding_idempotency_idx
  ON buildverse_supplier_onboarding_applications(applicant_user_id,idempotency_key);

CREATE TABLE IF NOT EXISTS buildverse_supplier_onboarding_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES buildverse_supplier_onboarding_applications(application_id),
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action IN ('application.submitted')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buildverse_supplier_onboarding_audit_application_time_idx
  ON buildverse_supplier_onboarding_audit_events(application_id,occurred_at DESC);
CREATE INDEX IF NOT EXISTS buildverse_supplier_onboarding_audit_actor_time_idx
  ON buildverse_supplier_onboarding_audit_events(actor_user_id,occurred_at DESC);

COMMENT ON TABLE buildverse_supplier_onboarding_audit_events IS
  'Append-only audit trail for supplier onboarding outside project-scoped market audit.';
