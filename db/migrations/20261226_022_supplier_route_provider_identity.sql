-- Purchase-order routes must be pinned to an expected supplier endpoint identity.
-- Legacy RFQ routes are retained; they are not eligible for purchase-order dispatch
-- until the supplier identity has been independently verified and populated.
ALTER TABLE buildverse_supplier_delivery_routes
  ADD COLUMN IF NOT EXISTS provider_identity TEXT NULL;

ALTER TABLE buildverse_supplier_delivery_routes
  ADD CONSTRAINT buildverse_supplier_delivery_route_provider_identity_check
  CHECK (provider_identity IS NULL OR length(trim(provider_identity)) BETWEEN 1 AND 255);

CREATE INDEX IF NOT EXISTS buildverse_supplier_delivery_route_identity_idx
  ON buildverse_supplier_delivery_routes(supplier_id, id, provider_identity)
  WHERE active=TRUE AND provider_identity IS NOT NULL;

COMMENT ON COLUMN buildverse_supplier_delivery_routes.provider_identity IS
  'Expected authenticated supplier endpoint identity, independently verified during supplier route onboarding; mandatory for purchase-order dispatch.';
