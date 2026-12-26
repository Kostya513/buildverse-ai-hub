-- Consolidate supplier authorization on the organization membership model.
-- Legacy rows are preserved but intentionally do not confer organization privileges:
-- the old schema has no granted_by provenance, so automatic role promotion is unsafe.
COMMENT ON TABLE buildverse_market_supplier_memberships IS
  'Legacy supplier membership records retained for controlled reconciliation only; not an authorization source for current supplier operations.';

COMMENT ON TABLE buildverse_supplier_organization_memberships IS
  'Canonical supplier organization authorization source. Active owner/admin/operator/viewer grants require trusted provenance in granted_by.';

CREATE INDEX IF NOT EXISTS buildverse_supplier_org_membership_active_authority_idx
  ON buildverse_supplier_organization_memberships(supplier_id,user_id,role)
  WHERE status='active' AND role IN ('owner','admin');
