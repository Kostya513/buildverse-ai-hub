-- Server-side opaque sessions and project/model membership used by the BIM API.
-- The account service must issue cryptographically random tokens, persist only
-- their SHA-256 digests, and set the __Host-buildverse_session cookie as
-- Secure; HttpOnly; SameSite=Lax; Path=/ (no Domain attribute).
-- Never grant database access to browser clients.

CREATE TABLE IF NOT EXISTS buildverse_auth_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id TEXT NOT NULL,
  csrf_token_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT buildverse_auth_sessions_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS buildverse_auth_sessions_user_idx
  ON buildverse_auth_sessions (user_id, expires_at DESC)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS buildverse_project_memberships (
  membership_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  model_id TEXT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ NULL,
  granted_by TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS buildverse_project_memberships_project_role_idx
  ON buildverse_project_memberships (project_id, user_id)
  WHERE model_id IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_project_memberships_model_role_idx
  ON buildverse_project_memberships (project_id, user_id, model_id)
  WHERE model_id IS NOT NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS buildverse_project_memberships_user_scope_idx
  ON buildverse_project_memberships (user_id, project_id, model_id, role)
  WHERE revoked_at IS NULL;

COMMENT ON TABLE buildverse_auth_sessions IS
  'Opaque server sessions. Only SHA-256 token digests are stored; tokens are never persisted.';
COMMENT ON TABLE buildverse_project_memberships IS
  'Authoritative project/model roles. Membership changes must be audited by the account/project service.';
