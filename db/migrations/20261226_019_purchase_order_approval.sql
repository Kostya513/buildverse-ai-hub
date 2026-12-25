-- Human-approved, immutable purchase-order snapshot. Approval does not dispatch an order.
CREATE TABLE IF NOT EXISTS buildverse_purchase_orders (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) BETWEEN 1 AND 128),
  owner_id TEXT NOT NULL CHECK (length(trim(owner_id)) BETWEEN 1 AND 128),
  project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
  rfq_id TEXT NOT NULL,
  quote_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL CHECK (status IN ('approved_pending_dispatch')),
  approved_at TIMESTAMPTZ NOT NULL,
  approved_by TEXT NOT NULL CHECK (length(trim(approved_by)) BETWEEN 1 AND 128),
  approval_rationale TEXT NOT NULL CHECK (length(trim(approval_rationale)) BETWEEN 1 AND 4000),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  rfq_snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(rfq_snapshot_json) = 'object'),
  quote_snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(quote_snapshot_json) = 'object'),
  assessment_snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(assessment_snapshot_json) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, project_id, rfq_id)
    REFERENCES buildverse_procurement_requests(owner_id, project_id, id),
  FOREIGN KEY (owner_id, project_id, quote_id)
    REFERENCES buildverse_supplier_quote_assessments(owner_id, project_id, quote_id),
  UNIQUE (owner_id, project_id, rfq_id),
  UNIQUE (owner_id, project_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS buildverse_purchase_orders_supplier_idx
  ON buildverse_purchase_orders(supplier_id, approved_at DESC);

COMMENT ON TABLE buildverse_purchase_orders IS
  'Immutable human-approved purchase order snapshots. approved_pending_dispatch is not a supplier-confirmed order and does not imply payment or fulfilment.';
