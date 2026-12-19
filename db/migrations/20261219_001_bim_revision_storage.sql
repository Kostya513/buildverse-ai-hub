-- Durable IFC source, parsed element index and geometry are committed atomically.
-- Apply through the deployment migration runner; never execute automatically at app startup.

CREATE TABLE IF NOT EXISTS bim_models (
  id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  source_document_id TEXT NOT NULL,
  current_revision_id TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'importing', 'ready', 'ready_with_warnings', 'failed', 'archived')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, project_id, id)
);

CREATE TABLE IF NOT EXISTS bim_model_revisions (
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  revision_number INTEGER NOT NULL CHECK (revision_number > 0),
  source_bytes BYTEA NOT NULL,
  source_file_name TEXT NOT NULL,
  source_file_size BIGINT NOT NULL CHECK (source_file_size > 0),
  source_file_last_modified BIGINT NOT NULL CHECK (source_file_last_modified >= 0),
  revision_json JSONB NOT NULL,
  elements_json JSONB NOT NULL,
  geometry_assets_json JSONB NOT NULL,
  geometry_buffers BYTEA NOT NULL,
  PRIMARY KEY (owner_id, project_id, model_id, revision_id),
  UNIQUE (owner_id, project_id, model_id, revision_number),
  FOREIGN KEY (owner_id, project_id, model_id)
    REFERENCES bim_models (owner_id, project_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bim_revision_idempotency (
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint CHAR(64) NOT NULL,
  model_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (owner_id, project_id, idempotency_key),
  FOREIGN KEY (owner_id, project_id, model_id, revision_id)
    REFERENCES bim_model_revisions (owner_id, project_id, model_id, revision_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bim_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS bim_model_revisions_model_idx
  ON bim_model_revisions (owner_id, project_id, model_id, revision_number DESC);
CREATE INDEX IF NOT EXISTS bim_audit_events_scope_idx
  ON bim_audit_events (owner_id, project_id, model_id, created_at DESC);
