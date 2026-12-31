-- Mutable worker scheduling is isolated from the immutable signed provider-event inbox.
CREATE TABLE buildverse_buyer_verification_reconciliation_jobs (
 event_record_id TEXT PRIMARY KEY REFERENCES buildverse_buyer_verification_provider_events(event_record_id),
 state TEXT NOT NULL CHECK(state IN ('pending','leased','completed','quarantined')),
 available_at TIMESTAMPTZ NOT NULL DEFAULT now(),attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
 lease_token TEXT NULL,lease_expires_at TIMESTAMPTZ NULL,
 last_error_code TEXT NULL CHECK(last_error_code IS NULL OR length(trim(last_error_code)) BETWEEN 1 AND 120),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK((state='leased')=(lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
 CHECK(state='leased' OR (lease_token IS NULL AND lease_expires_at IS NULL))
);
CREATE INDEX buildverse_buyer_verification_reconciliation_due_idx ON buildverse_buyer_verification_reconciliation_jobs(available_at,created_at) WHERE state IN ('pending','leased');
INSERT INTO buildverse_buyer_verification_reconciliation_jobs(event_record_id,state,available_at) SELECT event_record_id,'pending',received_at FROM buildverse_buyer_verification_provider_events WHERE state='received' ON CONFLICT(event_record_id) DO NOTHING;
COMMENT ON TABLE buildverse_buyer_verification_reconciliation_jobs IS 'Mutable scheduling and lease state; signed provider event evidence remains immutable in the inbox.';
