-- Authoritative account credential lookup and deployment-wide login throttling.
-- Account provisioning, password reset and email verification are performed only
-- by the trusted account lifecycle service; browser clients never write these tables.

CREATE TABLE IF NOT EXISTS buildverse_account_credentials (
  user_id TEXT PRIMARY KEY,
  email_normalized TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'locked', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT buildverse_account_email_normalized CHECK (email_normalized = lower(trim(email_normalized))),
  CONSTRAINT buildverse_account_password_hash_nonempty CHECK (length(password_hash) >= 32)
);

CREATE TABLE IF NOT EXISTS buildverse_auth_rate_limits (
  rate_key TEXT NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL CHECK (attempt_count > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (rate_key, window_started_at),
  CONSTRAINT buildverse_auth_rate_window CHECK (expires_at > window_started_at)
);

CREATE INDEX IF NOT EXISTS buildverse_auth_rate_limits_expiry_idx
  ON buildverse_auth_rate_limits (expires_at);

COMMENT ON TABLE buildverse_account_credentials IS
  'Server-managed account credential records. Only trusted account lifecycle services may provision or change password hashes.';
COMMENT ON TABLE buildverse_auth_rate_limits IS
  'Atomic shared fixed-window login throttling across all BUILDVERSE API instances.';
