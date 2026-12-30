-- Durable, replay-safe inbox for independently authenticated buyer verification events.
CREATE TABLE buildverse_buyer_verification_provider_events (
  event_record_id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL CHECK (length(trim(provider_id)) BETWEEN 1 AND 128),
  provider_event_id TEXT NOT NULL CHECK (length(trim(provider_event_id)) BETWEEN 1 AND 256),
  event_type TEXT NOT NULL CHECK (event_type IN ('verification.completed','verification.rejected','verification.review_required')),
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  attempt_id BIGINT NOT NULL,
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_sha256 CHAR(64) NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 512),
  verification_method TEXT NOT NULL CHECK (length(trim(verification_method)) BETWEEN 1 AND 120),
  provider_identity TEXT NOT NULL CHECK (length(trim(provider_identity)) BETWEEN 1 AND 256),
  provider_occurred_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  state TEXT NOT NULL CHECK (state IN ('received','quarantined','processed')),
  verification_id TEXT NULL REFERENCES buildverse_buyer_legal_profile_verifications(verification_id),
  failure_code TEXT NULL CHECK (failure_code IS NULL OR length(trim(failure_code)) BETWEEN 1 AND 120),
  FOREIGN KEY (attempt_id,owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_verification_attempts(attempt_id,owner_id,project_id,profile_id),
  UNIQUE (provider_id,provider_event_id),
  CHECK ((state='processed')=(verification_id IS NOT NULL)),
  CHECK (state<>'processed' OR failure_code IS NULL)
);
CREATE INDEX buildverse_buyer_verification_provider_events_scope_idx
  ON buildverse_buyer_verification_provider_events(owner_id,project_id,profile_id,received_at DESC);
CREATE OR REPLACE FUNCTION buildverse_guard_buyer_verification_provider_event()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.event_record_id<>OLD.event_record_id OR NEW.provider_id<>OLD.provider_id OR
     NEW.provider_event_id<>OLD.provider_event_id OR NEW.event_type<>OLD.event_type OR
     NEW.owner_id<>OLD.owner_id OR NEW.project_id<>OLD.project_id OR
     NEW.profile_id<>OLD.profile_id OR NEW.attempt_id<>OLD.attempt_id OR
     NEW.payload_sha256<>OLD.payload_sha256 OR NEW.evidence_sha256<>OLD.evidence_sha256 OR
     NEW.evidence_reference<>OLD.evidence_reference OR NEW.verification_method<>OLD.verification_method OR
     NEW.provider_identity<>OLD.provider_identity OR NEW.provider_occurred_at<>OLD.provider_occurred_at OR
     NEW.received_at<>OLD.received_at THEN
    RAISE EXCEPTION 'Buyer verification provider event identity and evidence are immutable';
  END IF;
  IF OLD.state<>'received' OR NEW.state NOT IN ('quarantined','processed') THEN
    RAISE EXCEPTION 'Buyer verification provider event transition is not allowed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER buildverse_buyer_verification_provider_event_guard
  BEFORE UPDATE ON buildverse_buyer_verification_provider_events
  FOR EACH ROW EXECUTE FUNCTION buildverse_guard_buyer_verification_provider_event();
CREATE TRIGGER buildverse_buyer_verification_provider_event_no_delete
  BEFORE DELETE ON buildverse_buyer_verification_provider_events
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();
COMMENT ON TABLE buildverse_buyer_verification_provider_events IS
  'Append-only identity/evidence inbox for authenticated provider webhooks. Event replay is keyed by provider and provider event ID; only a trusted reconciliation transaction may mark an event processed.';
