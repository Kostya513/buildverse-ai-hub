-- Supplier-scoped authority for revoking published commercial offers.
-- Memberships are provisioned only by the trusted supplier onboarding process.
CREATE TABLE IF NOT EXISTS buildverse_market_supplier_memberships (
 supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id), user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
 role TEXT NOT NULL CHECK(role IN ('owner','manager','catalogue_editor')), granted_at TIMESTAMPTZ NOT NULL DEFAULT now(), revoked_at TIMESTAMPTZ NULL,
 PRIMARY KEY(supplier_id,user_id,granted_at), CHECK(revoked_at IS NULL OR revoked_at>=granted_at)
);
CREATE INDEX IF NOT EXISTS buildverse_market_supplier_memberships_active_idx ON buildverse_market_supplier_memberships(user_id,supplier_id) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS buildverse_market_supplier_audit_events (
 event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
 offer_id TEXT NOT NULL REFERENCES buildverse_market_offers(id), actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
 action TEXT NOT NULL CHECK(action='market.offer.revoked'), details JSONB NOT NULL, occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buildverse_market_supplier_audit_offer_idx ON buildverse_market_supplier_audit_events(supplier_id,occurred_at DESC);
COMMENT ON TABLE buildverse_market_supplier_memberships IS 'Trusted supplier-user grants; only active owners and managers may revoke supplier offers.';
COMMENT ON TABLE buildverse_market_supplier_audit_events IS 'Immutable audit trail for supplier offer revocation, independent of project audit events.';
