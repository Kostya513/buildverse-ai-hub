-- A supplier's listing is distinct from the canonical shared product identity.
-- This table records which supplier is authorized to maintain a product listing.
-- Offer publication and product edits must require a current catalogue authority.
CREATE TABLE IF NOT EXISTS buildverse_supplier_catalogue_entries (
  entry_id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  product_id TEXT NOT NULL REFERENCES buildverse_market_products(id),
  supplier_sku TEXT NULL CHECK (supplier_sku IS NULL OR length(trim(supplier_sku)) BETWEEN 1 AND 160),
  catalogue_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (catalogue_status IN ('draft','published','withdrawn')),
  created_by TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ NULL,
  withdrawn_at TIMESTAMPTZ NULL,
  UNIQUE (supplier_id, product_id),
  CHECK (
    (catalogue_status = 'published' AND published_at IS NOT NULL AND withdrawn_at IS NULL)
    OR (catalogue_status = 'withdrawn' AND withdrawn_at IS NOT NULL)
    OR (catalogue_status = 'draft' AND published_at IS NULL AND withdrawn_at IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_catalogue_sku_idx
  ON buildverse_supplier_catalogue_entries(supplier_id, supplier_sku)
  WHERE supplier_sku IS NOT NULL AND catalogue_status <> 'withdrawn';

CREATE INDEX IF NOT EXISTS buildverse_supplier_catalogue_public_idx
  ON buildverse_supplier_catalogue_entries(supplier_id, catalogue_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS buildverse_supplier_catalogue_product_idx
  ON buildverse_supplier_catalogue_entries(product_id, catalogue_status);

COMMENT ON TABLE buildverse_supplier_catalogue_entries IS
  'Supplier-owned catalogue listings linked to canonical shared market products; ownership is explicit and independent of product manufacturer identity.';
COMMENT ON COLUMN buildverse_supplier_catalogue_entries.catalogue_status IS
  'Draft listings are private to the supplier; only published listings may be offered commercially; withdrawn listings remain auditable.';
