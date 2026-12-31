-- Bind both independent human reviews to the exact provider evidence digest.
ALTER TABLE buildverse_buyer_legal_verification_reviews
  ADD COLUMN evidence_sha256 CHAR(64) NOT NULL DEFAULT repeat('0',64)
  CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$');
ALTER TABLE buildverse_buyer_legal_verification_review_confirmations
  ADD COLUMN evidence_sha256 CHAR(64) NOT NULL DEFAULT repeat('0',64)
  CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$');
ALTER TABLE buildverse_buyer_legal_verification_review_audit_events
  ADD COLUMN evidence_sha256 CHAR(64) NOT NULL DEFAULT repeat('0',64)
  CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$');

-- Provider evidence validity is part of the signed immutable event envelope.
ALTER TABLE buildverse_buyer_verification_provider_events
  ADD CONSTRAINT buildverse_buyer_provider_event_validity_check
  CHECK (valid_until IS NULL OR valid_until > provider_occurred_at);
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
     NEW.valid_until IS DISTINCT FROM OLD.valid_until OR NEW.received_at<>OLD.received_at THEN
    RAISE EXCEPTION 'Buyer verification provider event identity and evidence are immutable';
  END IF;
  IF OLD.state<>'received' OR NEW.state NOT IN ('quarantined','processed') THEN
    RAISE EXCEPTION 'Buyer verification provider event transition is not allowed';
  END IF;
  RETURN NEW;
END;
$$;
