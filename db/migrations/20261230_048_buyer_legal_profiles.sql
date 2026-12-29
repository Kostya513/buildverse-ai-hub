-- Buyer legal identity is a project-scoped, source-verifiable commercial record.
-- Profiles and verification records are immutable; revocation is append-only.
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_projects_owner_id_id_uq
  ON buildverse_projects(owner_id,id);

CREATE TABLE buildverse_buyer_legal_profiles (
  profile_id TEXT PRIMARY KEY CHECK (length(trim(profile_id)) BETWEEN 1 AND 128),
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  revision_number INTEGER NOT NULL CHECK (revision_number > 0),
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  legal_name TEXT NOT NULL CHECK (length(trim(legal_name)) BETWEEN 1 AND 300),
  registration_identifier_type TEXT NOT NULL CHECK (length(trim(registration_identifier_type)) BETWEEN 1 AND 80),
  registration_identifier TEXT NOT NULL CHECK (length(trim(registration_identifier)) BETWEEN 1 AND 160),
  tax_identifier_type TEXT NULL CHECK (tax_identifier_type IS NULL OR length(trim(tax_identifier_type)) BETWEEN 1 AND 80),
  tax_identifier TEXT NULL CHECK (tax_identifier IS NULL OR length(trim(tax_identifier)) BETWEEN 1 AND 160),
  legal_form TEXT NULL CHECK (legal_form IS NULL OR length(trim(legal_form)) BETWEEN 1 AND 120),
  created_by TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((tax_identifier_type IS NULL) = (tax_identifier IS NULL)),
  FOREIGN KEY (owner_id,project_id) REFERENCES buildverse_projects(owner_id,id),
  UNIQUE (owner_id,project_id,profile_id),
  UNIQUE (owner_id,project_id,revision_number),
  UNIQUE (owner_id,project_id,idempotency_key)
);
CREATE INDEX buildverse_buyer_legal_profiles_project_idx
  ON buildverse_buyer_legal_profiles(owner_id,project_id,created_at DESC);

CREATE TABLE buildverse_buyer_legal_profile_verifications (
  verification_id TEXT PRIMARY KEY CHECK (length(trim(verification_id)) BETWEEN 1 AND 128),
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  source_system TEXT NOT NULL CHECK (length(trim(source_system)) BETWEEN 1 AND 160),
  source_record_reference TEXT NOT NULL CHECK (length(trim(source_record_reference)) BETWEEN 1 AND 1000),
  verification_method TEXT NOT NULL CHECK (length(trim(verification_method)) BETWEEN 1 AND 160),
  result TEXT NOT NULL CHECK (result IN ('verified','not_verified','review_required')),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 1000),
  evidence_sha256 CHAR(64) NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  verified_by_system TEXT NOT NULL CHECK (length(trim(verified_by_system)) BETWEEN 1 AND 160),
  checked_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_until > checked_at),
  FOREIGN KEY (owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_profiles(owner_id,project_id,profile_id),
  UNIQUE (owner_id,project_id,profile_id,verification_id)
);
CREATE INDEX buildverse_buyer_legal_verification_current_idx
  ON buildverse_buyer_legal_profile_verifications(owner_id,project_id,profile_id,checked_at DESC)
  WHERE result='verified';

CREATE TABLE buildverse_buyer_legal_profile_verification_revocations (
  verification_id TEXT PRIMARY KEY REFERENCES buildverse_buyer_legal_profile_verifications(verification_id),
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 1000),
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  revoked_at TIMESTAMPTZ NOT NULL,
  FOREIGN KEY (owner_id,project_id,profile_id,verification_id)
    REFERENCES buildverse_buyer_legal_profile_verifications(owner_id,project_id,profile_id,verification_id),
  UNIQUE(actor_user_id,idempotency_key)
);

CREATE TABLE buildverse_project_buyer_legal_profile_selections (
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  verification_id TEXT NOT NULL,
  selected_by TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  selected_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(owner_id,project_id),
  FOREIGN KEY (owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_profiles(owner_id,project_id,profile_id),
  FOREIGN KEY (owner_id,project_id,profile_id,verification_id)
    REFERENCES buildverse_buyer_legal_profile_verifications(owner_id,project_id,profile_id,verification_id)
);

CREATE OR REPLACE FUNCTION buildverse_reject_buyer_legal_record_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Buyer legal identity and verification records are immutable';
END;
$$;
CREATE TRIGGER buildverse_buyer_legal_profiles_immutable
  BEFORE UPDATE OR DELETE ON buildverse_buyer_legal_profiles
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();
CREATE TRIGGER buildverse_buyer_legal_verifications_immutable
  BEFORE UPDATE OR DELETE ON buildverse_buyer_legal_profile_verifications
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();
CREATE TRIGGER buildverse_buyer_legal_revocations_immutable
  BEFORE UPDATE OR DELETE ON buildverse_buyer_legal_profile_verification_revocations
  FOR EACH ROW EXECUTE FUNCTION buildverse_reject_buyer_legal_record_mutation();

CREATE OR REPLACE FUNCTION buildverse_validate_buyer_legal_profile_selection()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM buildverse_buyer_legal_profile_verifications v
      LEFT JOIN buildverse_buyer_legal_profile_verification_revocations r
        ON r.verification_id=v.verification_id
     WHERE v.owner_id=NEW.owner_id AND v.project_id=NEW.project_id
       AND v.profile_id=NEW.profile_id AND v.verification_id=NEW.verification_id
       AND v.result='verified' AND v.checked_at <= NEW.selected_at
       AND v.valid_until > NEW.selected_at AND r.verification_id IS NULL
  ) THEN
    RAISE EXCEPTION 'A current, unrevoked verified buyer legal profile is required for selection';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER buildverse_buyer_legal_profile_selection_verified
  BEFORE INSERT OR UPDATE ON buildverse_project_buyer_legal_profile_selections
  FOR EACH ROW EXECUTE FUNCTION buildverse_validate_buyer_legal_profile_selection();

CREATE OR REPLACE FUNCTION buildverse_clear_revoked_buyer_legal_selection()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM buildverse_project_buyer_legal_profile_selections
   WHERE owner_id=NEW.owner_id AND project_id=NEW.project_id
     AND profile_id=NEW.profile_id AND verification_id=NEW.verification_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER buildverse_buyer_legal_revocation_clears_selection
  AFTER INSERT ON buildverse_buyer_legal_profile_verification_revocations
  FOR EACH ROW EXECUTE FUNCTION buildverse_clear_revoked_buyer_legal_selection();

CREATE TABLE buildverse_buyer_legal_profile_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  profile_id TEXT NULL,
  verification_id TEXT NULL,
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action IN (
    'buyer_legal_profile.created','buyer_legal_profile.verification_recorded',
    'buyer_legal_profile.selected','buyer_legal_profile.verification_revoked'
  )),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id,project_id) REFERENCES buildverse_projects(owner_id,id),
  FOREIGN KEY (owner_id,project_id,profile_id)
    REFERENCES buildverse_buyer_legal_profiles(owner_id,project_id,profile_id),
  UNIQUE(actor_user_id,idempotency_key)
);
CREATE INDEX buildverse_buyer_legal_profile_audit_time_idx
  ON buildverse_buyer_legal_profile_audit_events(owner_id,project_id,occurred_at DESC);

COMMENT ON TABLE buildverse_buyer_legal_profiles IS
  'Immutable, project-scoped buyer legal-entity identity revisions. A submitted profile is not verified until an independent source record exists.';
COMMENT ON TABLE buildverse_buyer_legal_profile_verifications IS
  'Source-attributed and time-bounded buyer legal verification evidence. Raw documents remain outside this operational table.';
COMMENT ON TABLE buildverse_project_buyer_legal_profile_selections IS
  'At most one currently selected buyer legal identity per project; selection requires current verified and unrevoked evidence.';
