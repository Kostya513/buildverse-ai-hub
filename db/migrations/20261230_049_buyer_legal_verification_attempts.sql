-- Durable idempotency and quarantine for external buyer legal verification calls.
CREATE TABLE buildverse_buyer_legal_verification_attempts (
  attempt_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  state TEXT NOT NULL CHECK (state IN ('in_progress','delivery_unknown','completed')),
  verification_id TEXT NULL,
  failure_code TEXT NULL CHECK (failure_code IS NULL OR length(trim(failure_code)) BETWEEN 1 AND 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_profiles(owner_id,project_id,profile_id),
  FOREIGN KEY (verification_id)
    REFERENCES buildverse_buyer_legal_profile_verifications(verification_id),
  UNIQUE (actor_user_id,idempotency_key),
  CHECK ((state='completed')=(verification_id IS NOT NULL)),
  CHECK (state<>'completed' OR failure_code IS NULL)
);
CREATE INDEX buildverse_buyer_legal_verification_attempt_scope_idx
  ON buildverse_buyer_legal_verification_attempts(owner_id,project_id,profile_id,created_at DESC);

CREATE OR REPLACE FUNCTION buildverse_guard_buyer_legal_verification_attempt()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.owner_id<>OLD.owner_id OR NEW.project_id<>OLD.project_id OR
     NEW.profile_id<>OLD.profile_id OR NEW.actor_user_id<>OLD.actor_user_id OR
     NEW.idempotency_key<>OLD.idempotency_key OR NEW.payload_sha256<>OLD.payload_sha256 OR
     NEW.created_at<>OLD.created_at THEN
    RAISE EXCEPTION 'Buyer legal verification attempt identity is immutable';
  END IF;
  IF OLD.state<>'in_progress' OR NEW.state NOT IN ('delivery_unknown','completed') THEN
    RAISE EXCEPTION 'Buyer legal verification attempt transition is not allowed';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER buildverse_buyer_legal_verification_attempt_guard
  BEFORE UPDATE ON buildverse_buyer_legal_verification_attempts
  FOR EACH ROW EXECUTE FUNCTION buildverse_guard_buyer_legal_verification_attempt();
CREATE TRIGGER buildverse_buyer_legal_verification_attempt_immutable
  BEFORE DELETE ON buildverse_buyer_legal_verification_attempts
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();

COMMENT ON TABLE buildverse_buyer_legal_verification_attempts IS
  'Durable idempotency ledger for external buyer legal verification. In-progress and unknown outcomes are never automatically resent; independent resolution is required.';
