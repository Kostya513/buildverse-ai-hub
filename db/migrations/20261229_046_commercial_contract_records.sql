-- Durable commercial contract records. A draft is not an executed agreement.
CREATE TABLE IF NOT EXISTS buildverse_commercial_contracts (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) BETWEEN 1 AND 128),
  owner_id TEXT NOT NULL CHECK (length(trim(owner_id)) BETWEEN 1 AND 128),
  project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
  purchase_order_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  status TEXT NOT NULL CHECK (status IN ('draft','awaiting_signatures','executed','voided')),
  current_version INTEGER NOT NULL CHECK (current_version > 0),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  created_by TEXT NOT NULL CHECK (length(trim(created_by)) BETWEEN 1 AND 128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, project_id, purchase_order_id)
    REFERENCES buildverse_purchase_orders(owner_id, project_id, id),
  UNIQUE (owner_id, project_id, purchase_order_id),
  UNIQUE (owner_id, project_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS buildverse_commercial_contract_versions (
  contract_id TEXT NOT NULL REFERENCES buildverse_commercial_contracts(id),
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  source_purchase_order_id TEXT NOT NULL,
  snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(snapshot_json) = 'object'),
  snapshot_sha256 CHAR(64) NOT NULL CHECK (snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  created_by TEXT NOT NULL CHECK (length(trim(created_by)) BETWEEN 1 AND 128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (contract_id, version_number)
);
CREATE INDEX IF NOT EXISTS buildverse_commercial_contracts_project_idx
  ON buildverse_commercial_contracts(owner_id, project_id, created_at DESC);
CREATE OR REPLACE FUNCTION buildverse_reject_contract_version_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Commercial contract versions are immutable';
END;
$$;
DROP TRIGGER IF EXISTS buildverse_commercial_contract_versions_immutable
  ON buildverse_commercial_contract_versions;
CREATE TRIGGER buildverse_commercial_contract_versions_immutable
  BEFORE UPDATE OR DELETE ON buildverse_commercial_contract_versions
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_contract_version_mutation();
COMMENT ON TABLE buildverse_commercial_contracts IS
  'Versioned commercial contract lifecycle. Draft and awaiting_signatures do not imply execution.';
COMMENT ON TABLE buildverse_commercial_contract_versions IS
  'Immutable snapshots of approved purchase orders and commercial terms.';