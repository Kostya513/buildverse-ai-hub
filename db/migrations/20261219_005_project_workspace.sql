-- Durable project workspace and owner membership. Browser-local project data is never authoritative.
CREATE TABLE IF NOT EXISTS buildverse_projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  description TEXT NOT NULL DEFAULT '',
  project_type TEXT NOT NULL CHECK (project_type IN ('private_house','residential','commercial','industrial','infrastructure','other')),
  lifecycle_stage TEXT NOT NULL DEFAULT 'idea' CHECK (lifecycle_stage IN ('idea','site_selection','concept','design','documentation','construction','commissioning','operation')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','on_hold','completed','archived')),
  location_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  area_sqm NUMERIC(14,3) NULL CHECK (area_sqm IS NULL OR area_sqm > 0),
  planned_start_date DATE NULL,
  planned_end_date DATE NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK (planned_start_date IS NULL OR planned_end_date IS NULL OR planned_end_date >= planned_start_date)
);
CREATE INDEX IF NOT EXISTS buildverse_projects_owner_updated_idx
  ON buildverse_projects (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS buildverse_projects_search_idx
  ON buildverse_projects USING GIN (to_tsvector('simple', name || ' ' || code || ' ' || description));
COMMENT ON TABLE buildverse_projects IS
  'Authoritative durable BUILDVERSE project records. Access is enforced through active project memberships.';
