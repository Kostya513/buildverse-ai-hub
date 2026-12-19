-- Durable audit trail for project and model membership administration.
-- Membership writes are performed by PostgresProjectMembershipService inside a
-- transaction protected by a project-scoped advisory lock.
CREATE TABLE IF NOT EXISTS buildverse_membership_audit (
  audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id TEXT NOT NULL,
  model_id TEXT NULL,
  actor_user_id TEXT NOT NULL,
  target_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('grant', 'revoke')),
  previous_role TEXT NULL CHECK (previous_role IS NULL OR previous_role IN ('owner', 'admin', 'editor', 'viewer')),
  new_role TEXT NULL CHECK (new_role IS NULL OR new_role IN ('owner', 'admin', 'editor', 'viewer')),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT buildverse_membership_audit_role_transition CHECK (
    (action = 'grant' AND new_role IS NOT NULL) OR
    (action = 'revoke' AND new_role IS NULL AND previous_role IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS buildverse_membership_audit_project_time_idx
  ON buildverse_membership_audit (project_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS buildverse_membership_audit_target_time_idx
  ON buildverse_membership_audit (target_user_id, occurred_at DESC);
