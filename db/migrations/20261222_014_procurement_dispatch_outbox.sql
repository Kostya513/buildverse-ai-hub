-- Durable supplier delivery routes and transactional RFQ dispatch outbox.
-- No delivery is considered complete until a trusted worker stores a provider receipt.
CREATE TABLE IF NOT EXISTS buildverse_supplier_delivery_routes (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  channel TEXT NOT NULL CHECK (channel IN ('supplier_portal','email_gateway','edi')),
  verified_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  route_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until > verified_at),
  UNIQUE (supplier_id, id)
);
CREATE INDEX IF NOT EXISTS buildverse_supplier_delivery_route_lookup_idx
  ON buildverse_supplier_delivery_routes (supplier_id, active, verified_at DESC);

CREATE TABLE IF NOT EXISTS buildverse_procurement_dispatch_outbox (
  dispatch_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
  rfq_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  route_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('supplier_portal','email_gateway','edi')),
  route_snapshot JSONB NOT NULL,
  rfq_snapshot JSONB NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','processing','delivered','retryable_failed','permanent_failed')),
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_token TEXT NULL,
  lease_expires_at TIMESTAMPTZ NULL,
  provider_message_id TEXT NULL,
  delivered_at TIMESTAMPTZ NULL,
  last_error_code TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, project_id, rfq_id)
    REFERENCES buildverse_procurement_requests(owner_id, project_id, id),
  UNIQUE (owner_id, project_id, idempotency_key),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
  CHECK ((state = 'processing') = (lease_token IS NOT NULL)),
  CHECK ((provider_message_id IS NULL) = (delivered_at IS NULL)),
  CHECK ((state = 'delivered') = (provider_message_id IS NOT NULL)),
  CHECK (state <> 'retryable_failed' OR available_at > updated_at)
);
CREATE INDEX IF NOT EXISTS buildverse_procurement_dispatch_due_idx
  ON buildverse_procurement_dispatch_outbox (available_at, created_at)
  WHERE state IN ('queued','retryable_failed');
CREATE INDEX IF NOT EXISTS buildverse_procurement_dispatch_lease_idx
  ON buildverse_procurement_dispatch_outbox (lease_expires_at)
  WHERE state = 'processing';

COMMENT ON TABLE buildverse_supplier_delivery_routes IS
  'Verified supplier delivery endpoints; route_json is retained as the reviewed route configuration.';
COMMENT ON TABLE buildverse_procurement_dispatch_outbox IS
  'Transactional outbox of immutable RFQ snapshots. Delivery requires a worker receipt and lease-protected state transition.';
