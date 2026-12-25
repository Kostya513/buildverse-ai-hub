-- Durable supplier quote intake against an actually delivered, immutable RFQ snapshot.
CREATE TABLE IF NOT EXISTS buildverse_supplier_quote_assessments (
  quote_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
  rfq_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  provider_message_id TEXT NOT NULL CHECK (length(trim(provider_message_id)) BETWEEN 1 AND 256),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  quote_json JSONB NOT NULL,
  sent_rfq_snapshot_json JSONB NOT NULL,
  assessment_json JSONB NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(trim(quote_id)) BETWEEN 1 AND 128),
  CHECK (length(trim(owner_id)) BETWEEN 1 AND 128),
  CHECK (length(trim(recorded_by)) BETWEEN 1 AND 128),
  CHECK (jsonb_typeof(quote_json) = 'object'),
  CHECK (jsonb_typeof(sent_rfq_snapshot_json) = 'object'),
  CHECK (jsonb_typeof(assessment_json) = 'object'),
  PRIMARY KEY (owner_id, project_id, quote_id),
  UNIQUE (owner_id, project_id, idempotency_key),
  FOREIGN KEY (owner_id, project_id, rfq_id)
    REFERENCES buildverse_procurement_requests(owner_id, project_id, id)
);
CREATE INDEX IF NOT EXISTS buildverse_supplier_quote_project_rfq_idx
  ON buildverse_supplier_quote_assessments(owner_id, project_id, rfq_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS buildverse_supplier_quote_supplier_idx
  ON buildverse_supplier_quote_assessments(supplier_id, recorded_at DESC);

COMMENT ON TABLE buildverse_supplier_quote_assessments IS
  'Immutable, project-scoped supplier quote records and deterministic assessments. Intake requires a delivered RFQ outbox receipt; recording never accepts a quote or creates an order.';
