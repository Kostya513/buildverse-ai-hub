-- Durable alert transitions are separated from delivery attempts and external credentials.
CREATE TABLE buildverse_buyer_verification_alert_states (
  monitor_key TEXT PRIMARY KEY CHECK(length(trim(monitor_key)) BETWEEN 1 AND 128),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint) BETWEEN 1 AND 128),
  severity TEXT NOT NULL CHECK(severity IN ('healthy','warning','critical','unavailable')),
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE buildverse_buyer_verification_alert_outbox (
  alert_id TEXT PRIMARY KEY,
  monitor_key TEXT NOT NULL REFERENCES buildverse_buyer_verification_alert_states(monitor_key),
  transition_key TEXT NOT NULL UNIQUE CHECK(length(trim(transition_key)) BETWEEN 1 AND 256),
  severity TEXT NOT NULL CHECK(severity IN ('healthy','warning','critical','unavailable')),
  event_code TEXT NOT NULL CHECK(length(trim(event_code)) BETWEEN 1 AND 128),
  payload_json JSONB NOT NULL CHECK(jsonb_typeof(payload_json)='object'),
  state TEXT NOT NULL CHECK(state IN ('pending','leased','delivered','dead_letter')),
  available_at TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
  lease_token TEXT NULL,
  lease_expires_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  last_error_code TEXT NULL CHECK(last_error_code IS NULL OR length(trim(last_error_code)) BETWEEN 1 AND 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK((state='leased')=(lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK(state='leased' OR (lease_token IS NULL AND lease_expires_at IS NULL)),
  CHECK((state='delivered')=(delivered_at IS NOT NULL))
);
CREATE INDEX buildverse_buyer_verification_alert_due_idx
  ON buildverse_buyer_verification_alert_outbox(available_at,created_at)
  WHERE state IN ('pending','leased');

CREATE TABLE buildverse_buyer_verification_alert_delivery_attempts (
  delivery_attempt_id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL REFERENCES buildverse_buyer_verification_alert_outbox(alert_id),
  attempt_number INTEGER NOT NULL CHECK(attempt_number>=1),
  channel TEXT NOT NULL CHECK(length(trim(channel)) BETWEEN 1 AND 64),
  outcome TEXT NOT NULL CHECK(outcome IN ('delivered','retryable_failure','permanent_failure','unknown')),
  provider_reference TEXT NULL,
  error_code TEXT NULL CHECK(error_code IS NULL OR length(trim(error_code)) BETWEEN 1 AND 120),
  attempted_at TIMESTAMPTZ NOT NULL,
  UNIQUE(alert_id,attempt_number)
);

CREATE FUNCTION buildverse_guard_buyer_verification_alert_attempt_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'buyer verification alert delivery attempts are append-only';
END;
$$;
CREATE TRIGGER buildverse_buyer_verification_alert_attempts_immutable
BEFORE UPDATE OR DELETE ON buildverse_buyer_verification_alert_delivery_attempts
FOR EACH ROW EXECUTE FUNCTION buildverse_guard_buyer_verification_alert_attempt_immutable();

COMMENT ON TABLE buildverse_buyer_verification_alert_outbox IS
  'Durable monitor transition events. Delivery credentials remain server-side; delivery attempts are append-only.';
