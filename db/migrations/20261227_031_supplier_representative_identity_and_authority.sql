-- Independent representative identity and authority evidence.
-- Neither supplier application approval nor legal-entity verification proves that a
-- natural person may bind the supplier. Keep these trust records separate and scoped.
CREATE TABLE buildverse_supplier_representative_identity_verifications (
  verification_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  source_system TEXT NOT NULL CHECK (length(trim(source_system)) BETWEEN 1 AND 160),
  source_record_reference TEXT NOT NULL CHECK (length(trim(source_record_reference)) BETWEEN 1 AND 1000),
  verification_method TEXT NOT NULL CHECK (length(trim(verification_method)) BETWEEN 1 AND 160),
  result TEXT NOT NULL CHECK (result IN ('verified','not_verified','review_required')),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 1000),
  evidence_sha256 CHAR(64) NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  verified_by_system TEXT NOT NULL CHECK (length(trim(verified_by_system)) BETWEEN 1 AND 160),
  checked_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_until > checked_at),
  CHECK (revoked_at IS NULL OR (result='verified' AND revoked_at >= checked_at)),
  UNIQUE (user_id,verification_id,result,source_system,checked_at,valid_until)
);
CREATE INDEX buildverse_representative_identity_current_idx
  ON buildverse_supplier_representative_identity_verifications(user_id,checked_at DESC)
  WHERE result='verified' AND revoked_at IS NULL;

CREATE TABLE buildverse_supplier_representative_authorities (
  authority_id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  representative_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  identity_verification_id TEXT NOT NULL,
  identity_result TEXT NOT NULL DEFAULT 'verified' CHECK (identity_result='verified'),
  identity_source_system TEXT NOT NULL,
  identity_checked_at TIMESTAMPTZ NOT NULL,
  identity_valid_until TIMESTAMPTZ NOT NULL,
  supplier_legal_verification_id TEXT NOT NULL,
  supplier_legal_result TEXT NOT NULL DEFAULT 'verified' CHECK (supplier_legal_result='verified'),
  supplier_legal_source_system TEXT NOT NULL,
  supplier_legal_checked_at TIMESTAMPTZ NOT NULL,
  supplier_legal_valid_until TIMESTAMPTZ NOT NULL,
  authority_scope TEXT NOT NULL CHECK (authority_scope IN (
    'organization_admin','catalogue_manage','commercial_offers',
    'purchase_order_acceptance','banking_payment_admin'
  )),
  source_system TEXT NOT NULL CHECK (length(trim(source_system)) BETWEEN 1 AND 160),
  source_record_reference TEXT NOT NULL CHECK (length(trim(source_record_reference)) BETWEEN 1 AND 1000),
  instrument_type TEXT NOT NULL CHECK (length(trim(instrument_type)) BETWEEN 1 AND 160),
  evidence_reference TEXT NOT NULL CHECK (length(trim(evidence_reference)) BETWEEN 1 AND 1000),
  evidence_sha256 CHAR(64) NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  verification_method TEXT NOT NULL CHECK (length(trim(verification_method)) BETWEEN 1 AND 160),
  result TEXT NOT NULL CHECK (result IN ('verified','not_verified','review_required')),
  verified_by_system TEXT NOT NULL CHECK (length(trim(verified_by_system)) BETWEEN 1 AND 160),
  checked_at TIMESTAMPTZ NOT NULL,
  effective_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_until > effective_at),
  CHECK (identity_valid_until > checked_at),
  CHECK (supplier_legal_valid_until > checked_at),
  CHECK (revoked_at IS NULL OR (result='verified' AND revoked_at >= checked_at)),
  FOREIGN KEY (representative_user_id,identity_verification_id,identity_result,identity_source_system,identity_checked_at,identity_valid_until)
    REFERENCES buildverse_supplier_representative_identity_verifications(user_id,verification_id,result,source_system,checked_at,valid_until),
  FOREIGN KEY (supplier_id,supplier_legal_verification_id,supplier_legal_result,supplier_legal_source_system,supplier_legal_checked_at,supplier_legal_valid_until)
    REFERENCES buildverse_supplier_legal_verifications(supplier_id,verification_id,result,source_system,checked_at,valid_until)
);
CREATE INDEX buildverse_supplier_representative_authority_current_idx
  ON buildverse_supplier_representative_authorities(supplier_id,representative_user_id,authority_scope,valid_until)
  WHERE result='verified' AND revoked_at IS NULL;
CREATE UNIQUE INDEX buildverse_supplier_representative_authority_active_scope_idx
  ON buildverse_supplier_representative_authorities(supplier_id,representative_user_id,authority_scope)
  WHERE result='verified' AND revoked_at IS NULL;

CREATE TABLE buildverse_supplier_representative_authority_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  authority_id TEXT NOT NULL REFERENCES buildverse_supplier_representative_authorities(authority_id),
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action IN ('authority.recorded','authority.revoked')),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(actor_user_id,idempotency_key),
  UNIQUE(supplier_id,authority_id,action)
);
CREATE INDEX buildverse_supplier_representative_authority_audit_time_idx
  ON buildverse_supplier_representative_authority_audit_events(supplier_id,occurred_at DESC);

COMMENT ON TABLE buildverse_supplier_representative_identity_verifications IS
  'Source-attributed natural-person identity evidence bound to a BUILDVERSE account; sensitive source material remains outside the operational database.';
COMMENT ON TABLE buildverse_supplier_representative_authorities IS
  'Time-bounded mandate evidence binds one verified account holder to one exact legally verified supplier and an explicit authority scope.';
COMMENT ON COLUMN buildverse_supplier_representative_authorities.authority_scope IS
  'Explicit supplier authority: organization_admin, catalogue_manage, commercial_offers, purchase_order_acceptance, or banking_payment_admin.';
