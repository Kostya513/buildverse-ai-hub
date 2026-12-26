-- Supplier organization governance and independently verified route identity evidence.
-- Applications are requests, not verified supplier accounts. Only a trusted review
-- workflow may approve an application and provision organization memberships.
CREATE TABLE IF NOT EXISTS buildverse_supplier_onboarding_applications (
  application_id TEXT PRIMARY KEY,
  applicant_user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  legal_name TEXT NOT NULL CHECK (length(trim(legal_name)) BETWEEN 1 AND 300),
  registration_number TEXT NOT NULL CHECK (length(trim(registration_number)) BETWEEN 1 AND 120),
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  website TEXT NULL,
  contact_email TEXT NOT NULL CHECK (length(trim(contact_email)) BETWEEN 3 AND 320),
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted','under_review','approved','rejected','withdrawn')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ NULL,
  reviewed_by TEXT NULL,
  review_reason TEXT NULL,
  CHECK ((status IN ('approved','rejected')) = (reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)),
  CHECK (reviewed_by IS NULL OR reviewed_by <> applicant_user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_onboarding_active_applicant_idx
  ON buildverse_supplier_onboarding_applications(applicant_user_id, country_code, registration_number)
  WHERE status IN ('submitted','under_review');

CREATE TABLE IF NOT EXISTS buildverse_supplier_organization_memberships (
  membership_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES buildverse_market_suppliers(id),
  user_id TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  role TEXT NOT NULL CHECK (role IN ('owner','admin','operator','viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  granted_by TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ NULL,
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  CHECK (granted_by <> user_id OR role = 'owner')
);
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_membership_active_user_idx
  ON buildverse_supplier_organization_memberships(supplier_id,user_id)
  WHERE status='active';
CREATE INDEX IF NOT EXISTS buildverse_supplier_membership_user_idx
  ON buildverse_supplier_organization_memberships(user_id,supplier_id,role)
  WHERE status='active';

CREATE TABLE IF NOT EXISTS buildverse_supplier_route_identity_verifications (
  verification_id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL,
  route_id TEXT NOT NULL,
  requested_by TEXT NOT NULL REFERENCES buildverse_account_credentials(user_id),
  challenge_digest CHAR(64) NOT NULL CHECK (challenge_digest ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','verified','failed','expired','revoked')),
  provider_identity TEXT NULL CHECK (provider_identity IS NULL OR length(trim(provider_identity)) BETWEEN 1 AND 255),
  verification_method TEXT NULL CHECK (verification_method IS NULL OR length(trim(verification_method)) BETWEEN 1 AND 120),
  evidence_reference TEXT NULL CHECK (evidence_reference IS NULL OR length(trim(evidence_reference)) BETWEEN 1 AND 1000),
  verified_by_system TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ NULL,
  FOREIGN KEY (supplier_id,route_id)
    REFERENCES buildverse_supplier_delivery_routes(supplier_id,id),
  CHECK (expires_at > created_at),
  CHECK (
    (status = 'verified' AND provider_identity IS NOT NULL AND verification_method IS NOT NULL
      AND evidence_reference IS NOT NULL AND verified_by_system IS NOT NULL AND verified_at IS NOT NULL)
    OR
    (status <> 'verified' AND verified_at IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS buildverse_supplier_route_verification_pending_idx
  ON buildverse_supplier_route_identity_verifications(supplier_id,route_id,expires_at)
  WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_route_verification_active_idx
  ON buildverse_supplier_route_identity_verifications(supplier_id,route_id)
  WHERE status='pending';

-- Existing provider_identity values predate the independent verification record.
-- Fail closed: preserve legacy RFQ routes, but require a new verified challenge for PO use.
UPDATE buildverse_supplier_delivery_routes
   SET provider_identity = NULL
 WHERE provider_identity IS NOT NULL;

ALTER TABLE buildverse_supplier_delivery_routes
  ADD COLUMN IF NOT EXISTS identity_verification_id TEXT NULL
    REFERENCES buildverse_supplier_route_identity_verifications(verification_id),
  ADD COLUMN IF NOT EXISTS identity_verified_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS identity_verification_method TEXT NULL,
  ADD COLUMN IF NOT EXISTS identity_evidence_reference TEXT NULL,
  ADD COLUMN IF NOT EXISTS identity_verified_by_system TEXT NULL;

ALTER TABLE buildverse_supplier_delivery_routes
  ADD CONSTRAINT buildverse_supplier_route_identity_evidence_check
  CHECK (
    (provider_identity IS NULL AND identity_verification_id IS NULL
      AND identity_verified_at IS NULL AND identity_verification_method IS NULL
      AND identity_evidence_reference IS NULL AND identity_verified_by_system IS NULL)
    OR
    (provider_identity IS NOT NULL AND identity_verification_id IS NOT NULL
      AND identity_verified_at IS NOT NULL AND identity_verification_method IS NOT NULL
      AND identity_evidence_reference IS NOT NULL AND identity_verified_by_system IS NOT NULL)
  );

COMMENT ON TABLE buildverse_supplier_onboarding_applications IS
  'Untrusted supplier applications awaiting independent review; submission never verifies or publishes a supplier.';
COMMENT ON TABLE buildverse_supplier_organization_memberships IS
  'Supplier-organization roles, separate from project membership; grants must originate from a trusted onboarding or owner-administration workflow.';
COMMENT ON TABLE buildverse_supplier_route_identity_verifications IS
  'Challenge-based route identity verification evidence; raw challenge secrets are never persisted.';
COMMENT ON COLUMN buildverse_supplier_delivery_routes.identity_verification_id IS
  'Links the route identity to a completed independent verification record; provider_identity without this evidence is rejected by the schema.';
