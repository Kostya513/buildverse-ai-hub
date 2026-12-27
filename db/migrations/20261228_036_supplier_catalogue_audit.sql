-- Immutable audit and idempotency records for supplier-owned catalogue listings.
CREATE TABLE IF NOT EXISTS buildverse_supplier_catalogue_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  entry_id TEXT NOT NULL REFERENCES buildverse_supplier_catalogue_entries(entry_id),
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action = 'supplier.catalogue_entry.created'),
  details JSONB NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL,
  UNIQUE (supplier_id, actor_user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS buildverse_supplier_catalogue_audit_entry_idx
  ON buildverse_supplier_catalogue_audit_events(supplier_id, entry_id, occurred_at DESC);
COMMENT ON TABLE buildverse_supplier_catalogue_audit_events IS
  'Append-only audit and idempotency record for supplier catalogue listing operations.';
