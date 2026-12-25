-- A purchase order has a distinct supplier-dispatch lifecycle from an RFQ.
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_purchase_orders_scope_id_idx
  ON buildverse_purchase_orders(owner_id, project_id, id);
-- This outbox stores the immutable approved order snapshot; it does not send anything.
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_delivery_routes_scope_channel_idx
  ON buildverse_supplier_delivery_routes(supplier_id, id, channel);
CREATE TABLE IF NOT EXISTS buildverse_purchase_order_dispatch_outbox (
  dispatch_id TEXT PRIMARY KEY CHECK (length(trim(dispatch_id)) BETWEEN 1 AND 128),
  owner_id TEXT NOT NULL CHECK (length(trim(owner_id)) BETWEEN 1 AND 128),
  project_id TEXT NOT NULL,
  purchase_order_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  route_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('supplier_portal','email_gateway','edi')),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}  requested_by TEXT NOT NULL CHECK (length(trim(requested_by)) BETWEEN 1 AND 128),
  requested_at TIMESTAMPTZ NOT NULL,
  route_snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(route_snapshot_json) = 'object'),
  order_snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(order_snapshot_json) = 'object'),
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','processing','delivery_unknown','delivered','permanent_failed')),
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_token TEXT NULL,
  lease_expires_at TIMESTAMPTZ NULL,
  provider_message_id TEXT NULL,
  delivered_at TIMESTAMPTZ NULL,
  last_error_code TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, project_id, purchase_order_id)
    REFERENCES buildverse_purchase_orders(owner_id, project_id, id),
  FOREIGN KEY (supplier_id, route_id, channel)
    REFERENCES buildverse_supplier_delivery_routes(supplier_id, id, channel),
  UNIQUE (owner_id, project_id, purchase_order_id),
  UNIQUE (owner_id, project_id, idempotency_key),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
  CHECK ((state = 'processing') = (lease_token IS NOT NULL)),
  CHECK ((provider_message_id IS NULL) = (delivered_at IS NULL)),
  CHECK ((state = 'delivered') = (provider_message_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS buildverse_purchase_order_dispatch_due_idx
  ON buildverse_purchase_order_dispatch_outbox (available_at, created_at)
  WHERE state = 'queued';
CREATE INDEX IF NOT EXISTS buildverse_purchase_order_dispatch_lease_idx
  ON buildverse_purchase_order_dispatch_outbox (lease_expires_at)
  WHERE state = 'processing';
COMMENT ON TABLE buildverse_purchase_order_dispatch_outbox IS
  'Separate purchase-order dispatch outbox. RFQ delivery state is never reused; ambiguous outcomes are quarantined and never automatically resent.';
),
  requested_by TEXT NOT NULL CHECK (length(trim(requested_by)) BETWEEN 1 AND 128),
  requested_at TIMESTAMPTZ NOT NULL,
  route_snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(route_snapshot_json) = 'object'),
  order_snapshot_json JSONB NOT NULL CHECK (jsonb_typeof(order_snapshot_json) = 'object'),
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN ('queued','processing','delivery_unknown','delivered','permanent_failed')),
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_token TEXT NULL,
  lease_expires_at TIMESTAMPTZ NULL,
  provider_message_id TEXT NULL,
  delivered_at TIMESTAMPTZ NULL,
  last_error_code TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, project_id, purchase_order_id)
    REFERENCES buildverse_purchase_orders(owner_id, project_id, id),
  FOREIGN KEY (supplier_id, route_id, channel)
    REFERENCES buildverse_supplier_delivery_routes(supplier_id, id, channel),
  UNIQUE (owner_id, project_id, purchase_order_id),
  UNIQUE (owner_id, project_id, idempotency_key),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
  CHECK ((state = 'processing') = (lease_token IS NOT NULL)),
  CHECK ((provider_message_id IS NULL) = (delivered_at IS NULL)),
  CHECK ((state = 'delivered') = (provider_message_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS buildverse_purchase_order_dispatch_due_idx
  ON buildverse_purchase_order_dispatch_outbox (available_at, created_at)
  WHERE state = 'queued';
CREATE INDEX IF NOT EXISTS buildverse_purchase_order_dispatch_lease_idx
  ON buildverse_purchase_order_dispatch_outbox (lease_expires_at)
  WHERE state = 'processing';
COMMENT ON TABLE buildverse_purchase_order_dispatch_outbox IS
  'Separate purchase-order dispatch outbox. RFQ delivery state is never reused; ambiguous outcomes are quarantined and never automatically resent.';
