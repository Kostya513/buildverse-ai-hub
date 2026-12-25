-- Two-person operator attestation for quarantined RFQ deliveries.
-- This is a controlled exception path, not a substitute for provider-native reconciliation.
CREATE TABLE IF NOT EXISTS buildverse_procurement_dispatch_resolution_reviews (
  dispatch_id TEXT PRIMARY KEY REFERENCES buildverse_procurement_dispatch_outbox(dispatch_id),
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('confirm_delivered','confirm_not_delivered')),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 256),
  provider_message_id TEXT NULL,
  provider_accepted_at TIMESTAMPTZ NULL,
  requested_by TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL,
  confirmed_by TEXT NULL,
  confirmed_at TIMESTAMPTZ NULL,
  CHECK (
    (decision = 'confirm_delivered' AND provider_message_id IS NOT NULL AND provider_accepted_at IS NOT NULL)
    OR
    (decision = 'confirm_not_delivered' AND provider_message_id IS NULL AND provider_accepted_at IS NULL)
  ),
  CHECK (
    (confirmed_by IS NULL AND confirmed_at IS NULL)
    OR
    (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_by <> requested_by)
  )
);
CREATE INDEX IF NOT EXISTS buildverse_procurement_dispatch_resolution_project_idx
  ON buildverse_procurement_dispatch_resolution_reviews (owner_id, project_id, requested_at DESC);

COMMENT ON TABLE buildverse_procurement_dispatch_resolution_reviews IS
  'Two-person operator attestation for delivery_unknown RFQs. Evidence references are audited pointers; this workflow does not claim provider-native verification.';
