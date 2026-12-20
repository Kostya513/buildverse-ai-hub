-- Authoritative catalogue, supplier and offer records for the single BUILDVERSE market.
-- Only verified suppliers and explicitly published products/offers are visible to buyer queries.
CREATE TABLE IF NOT EXISTS buildverse_market_suppliers (
  id TEXT PRIMARY KEY, legal_name TEXT NOT NULL CHECK (length(trim(legal_name)) BETWEEN 1 AND 300),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'), website TEXT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS buildverse_market_products (
  id TEXT PRIMARY KEY, manufacturer TEXT NOT NULL CHECK (length(trim(manufacturer)) BETWEEN 1 AND 200),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 300), sku TEXT NULL,
  category TEXT NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 160), description TEXT NULL,
  technical_attributes JSONB NOT NULL DEFAULT '{}'::jsonb, declared_unit TEXT NOT NULL CHECK (length(trim(declared_unit)) BETWEEN 1 AND 40),
  certificates JSONB NOT NULL DEFAULT '[]'::jsonb,
  publication_status TEXT NOT NULL DEFAULT 'draft' CHECK (publication_status IN ('draft','published','withdrawn')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buildverse_market_products_search_idx
  ON buildverse_market_products USING GIN (to_tsvector('simple', manufacturer || ' ' || name || ' ' || category || ' ' || coalesce(sku,'')));
CREATE TABLE IF NOT EXISTS buildverse_market_offers (
  id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  product_id TEXT NOT NULL REFERENCES buildverse_market_products(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('supplier_feed','manufacturer_catalog','manual_quote','public_reference','marketplace')),
  source_reference TEXT NOT NULL CHECK (length(trim(source_reference)) BETWEEN 1 AND 1000),
  observed_at TIMESTAMPTZ NOT NULL, valid_until TIMESTAMPTZ NULL, price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
  currency CHAR(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'), unit TEXT NOT NULL CHECK (length(trim(unit)) BETWEEN 1 AND 40),
  tax_rate_percent NUMERIC(5,2) NULL CHECK (tax_rate_percent IS NULL OR tax_rate_percent BETWEEN 0 AND 100),
  tax_included BOOLEAN NOT NULL,
  availability TEXT NOT NULL CHECK (availability IN ('in_stock','limited','on_order','out_of_stock','unknown')),
  lead_time_days INTEGER NULL CHECK (lead_time_days IS NULL OR lead_time_days >= 0),
  delivery_region TEXT NOT NULL CHECK (length(trim(delivery_region)) BETWEEN 1 AND 160), delivery_terms TEXT NULL,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('unverified','source_confirmed','supplier_confirmed','transaction_verified')),
  publication_status TEXT NOT NULL DEFAULT 'draft' CHECK (publication_status IN ('draft','published','withdrawn')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_until IS NULL OR valid_until >= observed_at), UNIQUE (supplier_id, source_type, source_reference)
);
CREATE INDEX IF NOT EXISTS buildverse_market_offers_product_region_idx
  ON buildverse_market_offers (product_id, delivery_region, observed_at DESC)
  WHERE publication_status = 'published';
CREATE TABLE IF NOT EXISTS buildverse_market_requirements (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
  model_revision_id TEXT NOT NULL,
  element_global_id CHAR(22) NOT NULL CHECK (element_global_id ~ '^[0-3][0-9A-Za-z_$]{21}$'),
  product_category TEXT NOT NULL, specification JSONB NOT NULL DEFAULT '{}'::jsonb,
  quantity NUMERIC(20,6) NOT NULL CHECK (quantity > 0), unit TEXT NOT NULL, required_by TIMESTAMPTZ NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','approved','procurement','fulfilled','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE INDEX IF NOT EXISTS buildverse_market_requirements_project_idx
  ON buildverse_market_requirements (owner_id, project_id, model_revision_id, created_at DESC);
CREATE TABLE IF NOT EXISTS buildverse_market_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES buildverse_projects(id),
  action TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb, occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buildverse_market_audit_project_time_idx
  ON buildverse_market_audit_events (project_id, occurred_at DESC);
COMMENT ON TABLE buildverse_market_suppliers IS 'Verified legal supplier identities for the single BUILDVERSE construction market.';
COMMENT ON TABLE buildverse_market_products IS 'Canonical product catalogue records; publication is explicit and never inferred from ingestion.';
COMMENT ON TABLE buildverse_market_offers IS 'Attributed, time-bounded supplier offers with price, tax, availability and delivery provenance.';
COMMENT ON TABLE buildverse_market_requirements IS 'Project-scoped BIM procurement requirements; writes require active project editor permissions.';
COMMENT ON TABLE buildverse_market_audit_events IS 'Transactional audit trail for project-scoped market requirement changes.';
