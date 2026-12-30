-- Immutable two-person review records for quarantined buyer legal verification attempts.
CREATE TABLE buildverse_buyer_legal_verification_reviews (
  review_id TEXT PRIMARY KEY,
  attempt_id BIGINT NOT NULL UNIQUE REFERENCES buildverse_buyer_legal_verification_attempts(attempt_id),
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  first_reviewer_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 256),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_profiles(owner_id,project_id,profile_id),
  UNIQUE (first_reviewer_id,idempotency_key)
);
CREATE TABLE buildverse_buyer_legal_verification_review_confirmations (
  review_id TEXT PRIMARY KEY REFERENCES buildverse_buyer_legal_verification_reviews(review_id),
  reviewer_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  confirmed_at TIMESTAMPTZ NOT NULL,
  UNIQUE (reviewer_id,idempotency_key)
);
CREATE OR REPLACE FUNCTION buildverse_guard_buyer_legal_review_confirmation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE proposer TEXT;
BEGIN
  SELECT first_reviewer_id INTO proposer
    FROM buildverse_buyer_legal_verification_reviews WHERE review_id=NEW.review_id;
  IF proposer IS NULL OR proposer=NEW.reviewer_id THEN
    RAISE EXCEPTION 'Buyer legal verification review requires a distinct second reviewer';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER buildverse_buyer_legal_review_confirmation_guard
  BEFORE INSERT ON buildverse_buyer_legal_verification_review_confirmations
  FOR EACH ROW EXECUTE FUNCTION buildverse_guard_buyer_legal_review_confirmation();
CREATE TRIGGER buildverse_buyer_legal_verification_reviews_no_update
  BEFORE UPDATE OR DELETE ON buildverse_buyer_legal_verification_reviews
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();
CREATE TRIGGER buildverse_buyer_legal_review_confirmations_no_update
  BEFORE UPDATE OR DELETE ON buildverse_buyer_legal_verification_review_confirmations
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();
