-- Bind every review to the exact verification-attempt scope and persist append-only audit events.
ALTER TABLE buildverse_buyer_legal_verification_attempts
  ADD CONSTRAINT buildverse_buyer_verification_attempt_scope_unique
  UNIQUE (attempt_id,owner_id,project_id,profile_id);

ALTER TABLE buildverse_buyer_legal_verification_reviews
  ADD CONSTRAINT buildverse_buyer_verification_review_attempt_scope_fk
  FOREIGN KEY (attempt_id,owner_id,project_id,profile_id)
  REFERENCES buildverse_buyer_legal_verification_attempts(attempt_id,owner_id,project_id,profile_id);

CREATE TABLE buildverse_buyer_legal_verification_review_audit_events (
  event_id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL REFERENCES buildverse_buyer_legal_verification_reviews(review_id),
  attempt_id BIGINT NOT NULL,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action IN ('first_reviewer_submitted','second_reviewer_confirmed')),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 256),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (attempt_id,owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_verification_attempts(attempt_id,owner_id,project_id,profile_id),
  UNIQUE (actor_user_id,idempotency_key),
  UNIQUE (review_id,action)
);
CREATE INDEX buildverse_buyer_verification_review_audit_scope_idx
  ON buildverse_buyer_legal_verification_review_audit_events(owner_id,project_id,profile_id,occurred_at);

CREATE TRIGGER buildverse_buyer_legal_review_audit_no_mutation
  BEFORE UPDATE OR DELETE ON buildverse_buyer_legal_verification_review_audit_events
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();
