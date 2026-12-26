-- Independent legal-entity verification evidence for the single BUILDVERSE supplier registry.
-- Legacy "verified" flags without evidence are downgraded; they are not proof.
UPDATE buildverse_market_suppliers
   SET verification_status='pending', updated_at=now()
 WHERE verification_status='verified';

CREATE TABLE buildverse_supplier_legal_verifications (
  verification_id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  legal_name_checked TEXT NOT NULL CHECK (length(trim(legal_name_checked)) BETWEEN 1 AND 300),
  registration_number_checked TEXT NOT NULL CHECK (length(trim(registration_number_checked)) BETWEEN 1 AND 120),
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
  CHECK ((result='verified' AND revoked_at IS NULL) OR result<>'verified'),
  UNIQUE (supplier_id,verification_id,result,source_system,checked_at,valid_until)
);
CREATE INDEX buildverse_supplier_legal_verification_current_idx
  ON buildverse_supplier_legal_verifications(supplier_id,checked_at DESC)
  WHERE result='verified' AND revoked_at IS NULL;

ALTER TABLE buildverse_market_suppliers
  ADD COLUMN legal_verification_id TEXT NULL,
  ADD COLUMN legal_verification_result TEXT NULL
    CHECK (legal_verification_result IS NULL OR legal_verification_result IN ('verified','not_verified','review_required')),
  ADD COLUMN legal_verification_source TEXT NULL,
  ADD COLUMN legal_verification_checked_at TIMESTAMPTZ NULL,
  ADD COLUMN legal_verification_valid_until TIMESTAMPTZ NULL,
  ADD CONSTRAINT buildverse_supplier_legal_verification_evidence_check
    CHECK (
      (verification_status <> 'verified')
      OR (
        legal_verification_id IS NOT NULL
        AND legal_verification_result='verified'
        AND legal_verification_source IS NOT NULL
        AND legal_verification_checked_at IS NOT NULL
        AND legal_verification_valid_until IS NOT NULL
      )
    ),
  ADD CONSTRAINT buildverse_supplier_legal_verification_exact_fk
    FOREIGN KEY (
      id,legal_verification_id,legal_verification_result,
      legal_verification_source,legal_verification_checked_at,
      legal_verification_valid_until
    )
    REFERENCES buildverse_supplier_legal_verifications(
      supplier_id,verification_id,result,source_system,checked_at,valid_until
    );

CREATE TABLE buildverse_supplier_legal_verification_audit_events (
  event_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  verification_id TEXT NOT NULL REFERENCES buildverse_supplier_legal_verifications(verification_id),
  actor_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  action TEXT NOT NULL CHECK (action IN (
    'supplier.legal_verification_recorded',
    'supplier.legal_verification_revoked'
  )),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 128),
  payload_sha256 CHAR(64) NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(actor_user_id,idempotency_key),
  UNIQUE(supplier_id,verification_id,action)
);
CREATE INDEX buildverse_supplier_legal_verification_audit_time_idx
  ON buildverse_supplier_legal_verification_audit_events(supplier_id,occurred_at DESC);

COMMENT ON TABLE buildverse_supplier_legal_verifications IS
  'Immutable, source-attributed legal identity checks. A row is evidence, not an external registry integration by itself.';
COMMENT ON COLUMN buildverse_market_suppliers.legal_verification_id IS
  'Exact source evidence required before a supplier may carry verification_status=verified.';
