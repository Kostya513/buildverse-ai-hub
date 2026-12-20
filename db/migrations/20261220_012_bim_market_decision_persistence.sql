-- Durable, immutable BIM-to-market decisions and RFQ drafts.
CREATE TABLE IF NOT EXISTS buildverse_product_catalogue_snapshots (
 id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES buildverse_market_products(id),
 catalogue_version TEXT NOT NULL, captured_at TIMESTAMPTZ NOT NULL, snapshot_json JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(product_id,catalogue_version)
);
CREATE INDEX IF NOT EXISTS buildverse_catalogue_snapshot_latest_idx
 ON buildverse_product_catalogue_snapshots(product_id,captured_at DESC,catalogue_version DESC);
CREATE TABLE IF NOT EXISTS buildverse_bim_product_assignments (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
 model_revision_id TEXT NOT NULL, requirement_id TEXT NOT NULL REFERENCES buildverse_market_requirements(id),
 product_id TEXT NOT NULL REFERENCES buildverse_market_products(id),
 specification_snapshot_id TEXT NOT NULL REFERENCES buildverse_product_catalogue_snapshots(id),
 market_offer_id TEXT NOT NULL REFERENCES buildverse_market_offers(id),
 supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
 status TEXT NOT NULL CHECK(status IN ('proposed','approved','rejected')),
 assignment_json JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(owner_id,project_id,requirement_id,id)
);
CREATE INDEX IF NOT EXISTS buildverse_bim_assignment_project_idx
 ON buildverse_bim_product_assignments(owner_id,project_id,model_revision_id,created_at DESC);
CREATE TABLE IF NOT EXISTS buildverse_bim_product_assignment_audit_events (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
 assignment_id TEXT NOT NULL REFERENCES buildverse_bim_product_assignments(id),
 actor_id TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
 reason TEXT NULL, occurred_at TIMESTAMPTZ NOT NULL,
 previous_status TEXT NOT NULL CHECK(previous_status='proposed'),
 resulting_status TEXT NOT NULL CHECK(resulting_status IN ('approved','rejected'))
);
CREATE INDEX IF NOT EXISTS buildverse_bim_assignment_audit_idx
 ON buildverse_bim_product_assignment_audit_events(owner_id,project_id,assignment_id,occurred_at);
CREATE TABLE IF NOT EXISTS buildverse_procurement_requests (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
 supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
 status TEXT NOT NULL CHECK(status='draft'), created_at TIMESTAMPTZ NOT NULL, created_by TEXT NOT NULL,
 request_json JSONB NOT NULL, UNIQUE(owner_id,project_id,id)
);
CREATE INDEX IF NOT EXISTS buildverse_procurement_request_project_idx
 ON buildverse_procurement_requests(owner_id,project_id,created_at DESC);
COMMENT ON TABLE buildverse_product_catalogue_snapshots IS 'Immutable versioned product specification and evidence snapshots used by BIM assignment decisions.';
COMMENT ON TABLE buildverse_bim_product_assignments IS 'Durable BIM element to canonical product/offer decisions with commercial provenance.';
COMMENT ON TABLE buildverse_bim_product_assignment_audit_events IS 'Append-only approval/rejection audit for BIM product assignments.';
COMMENT ON TABLE buildverse_procurement_requests IS 'Immutable unsent supplier-specific RFQ drafts created from approved BIM assignments.';
