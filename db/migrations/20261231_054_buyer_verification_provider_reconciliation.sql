-- Trusted provider reconciliation provenance and safe completion of quarantined attempts.
ALTER TABLE buildverse_buyer_verification_provider_events ADD COLUMN valid_until TIMESTAMPTZ NULL;
ALTER TABLE buildverse_buyer_legal_profile_verifications
  ADD COLUMN provider_id TEXT NULL, ADD COLUMN provider_event_id TEXT NULL, ADD COLUMN provider_identity TEXT NULL;
ALTER TABLE buildverse_buyer_legal_profile_verifications
  ADD CONSTRAINT buildverse_buyer_verification_provider_provenance_check
  CHECK ((provider_id IS NULL AND provider_event_id IS NULL AND provider_identity IS NULL)
      OR (provider_id IS NOT NULL AND provider_event_id IS NOT NULL AND provider_identity IS NOT NULL));
CREATE UNIQUE INDEX buildverse_buyer_verification_provider_event_uq
  ON buildverse_buyer_legal_profile_verifications(provider_id,provider_event_id) WHERE provider_id IS NOT NULL;
CREATE TABLE buildverse_buyer_verification_provider_audit_events (
  audit_event_id TEXT PRIMARY KEY,
  event_record_id TEXT NOT NULL REFERENCES buildverse_buyer_verification_provider_events(event_record_id),
  provider_id TEXT NOT NULL, provider_event_id TEXT NOT NULL,
  owner_id TEXT NOT NULL, project_id TEXT NOT NULL, profile_id TEXT NOT NULL,
  attempt_id BIGINT NOT NULL,
  verification_id TEXT NOT NULL REFERENCES buildverse_buyer_legal_profile_verifications(verification_id),
  provider_identity TEXT NOT NULL, evidence_reference TEXT NOT NULL,
  evidence_sha256 CHAR(64) NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  verification_method TEXT NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('verified')),
  occurred_at TIMESTAMPTZ NOT NULL, UNIQUE(provider_id,provider_event_id),
  FOREIGN KEY(attempt_id,owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_verification_attempts(attempt_id,owner_id,project_id,profile_id)
);
CREATE TRIGGER buildverse_buyer_verification_provider_audit_immutable
  BEFORE UPDATE OR DELETE ON buildverse_buyer_verification_provider_audit_events
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();
CREATE OR REPLACE FUNCTION buildverse_guard_buyer_legal_verification_attempt()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.owner_id<>OLD.owner_id OR NEW.project_id<>OLD.project_id OR
     NEW.profile_id<>OLD.profile_id OR NEW.actor_user_id<>OLD.actor_user_id OR
     NEW.idempotency_key<>OLD.idempotency_key OR NEW.payload_sha256<>OLD.payload_sha256 OR
     NEW.created_at<>OLD.created_at THEN
    RAISE EXCEPTION 'Buyer legal verification attempt identity is immutable';
  END IF;
  IF NOT ((OLD.state='in_progress' AND NEW.state IN ('delivery_unknown','completed')) OR
          (OLD.state='delivery_unknown' AND NEW.state='completed')) THEN
    RAISE EXCEPTION 'Buyer legal verification attempt transition is not allowed';
  END IF;
  RETURN NEW;
END;
$$;
