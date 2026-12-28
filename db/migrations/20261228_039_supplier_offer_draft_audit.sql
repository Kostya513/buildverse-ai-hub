-- Durable supplier-side audit and idempotency for commercial offer draft creation.
CREATE TABLE IF NOT EXISTS buildverse_supplier_offer_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  offer_id TEXT NOT NULL REFERENCES buildverse_market_offers(id),
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action='supplier.offer.draft_created'),
  details JSONB NOT NULL,
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL,
  UNIQUE (supplier_id,actor_user_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS buildverse_supplier_offer_audit_supplier_time_idx
  ON buildverse_supplier_offer_audit_events(supplier_id,occurred_at DESC);
COMMENT ON TABLE buildverse_supplier_offer_audit_events IS
  'Immutable idempotency-backed audit for supplier offer drafts. Draft creation never verifies or publishes an offer.';
