-- Tighten supplier onboarding and route-evidence integrity without rewriting accepted migrations.
-- A reviewed application must resolve to one canonical supplier record; only approved
-- applications may carry that link. Reviewer identity remains an authenticated account.
ALTER TABLE buildverse_supplier_onboarding_applications
  ADD COLUMN supplier_id TEXT NULL
    REFERENCES buildverse_market_suppliers(id);

ALTER TABLE buildverse_supplier_onboarding_applications
  ADD CONSTRAINT buildverse_supplier_onboarding_review_state_check
  CHECK (
    (
      status IN ('approved','rejected')
      AND reviewed_at IS NOT NULL
      AND reviewed_by IS NOT NULL
      AND length(trim(coalesce(review_reason,''))) BETWEEN 1 AND 2000
    )
    OR
    (
      status IN ('submitted','under_review','withdrawn')
      AND reviewed_at IS NULL
      AND reviewed_by IS NULL
      AND review_reason IS NULL
    )
  ),
  ADD CONSTRAINT buildverse_supplier_onboarding_supplier_link_check
  CHECK (
    (status = 'approved' AND supplier_id IS NOT NULL)
    OR
    (status <> 'approved' AND supplier_id IS NULL)
  ),
  ADD CONSTRAINT buildverse_supplier_onboarding_reviewer_fk
  FOREIGN KEY (reviewed_by) REFERENCES buildverse_account_credentials(user_id);

CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_onboarding_supplier_idx
  ON buildverse_supplier_onboarding_applications(supplier_id)
  WHERE supplier_id IS NOT NULL;

-- An organization has at most one active owner. Ownership transfer must revoke the
-- previous owner and grant the new one in a single audited transaction.
CREATE UNIQUE INDEX IF NOT EXISTS buildverse_supplier_membership_single_active_owner_idx
  ON buildverse_supplier_organization_memberships(supplier_id)
  WHERE status='active' AND role='owner';

-- A route's identity evidence must be the exact evidence row for that same supplier
-- and route, including the authenticated identity and every provenance field.
ALTER TABLE buildverse_supplier_route_identity_verifications
  ADD CONSTRAINT buildverse_supplier_route_verification_evidence_unique
  UNIQUE (
    supplier_id, route_id, verification_id, provider_identity,
    verification_method, evidence_reference, verified_by_system, verified_at
  ),
  ADD CONSTRAINT buildverse_supplier_route_verification_state_check
  CHECK (
    (
      status = 'verified'
      AND provider_identity IS NOT NULL
      AND verification_method IS NOT NULL
      AND evidence_reference IS NOT NULL
      AND verified_by_system IS NOT NULL
      AND verified_at IS NOT NULL
    )
    OR
    (
      status <> 'verified'
      AND provider_identity IS NULL
      AND verification_method IS NULL
      AND evidence_reference IS NULL
      AND verified_by_system IS NULL
      AND verified_at IS NULL
    )
  );

ALTER TABLE buildverse_supplier_delivery_routes
  ADD CONSTRAINT buildverse_supplier_route_exact_identity_evidence_fk
  FOREIGN KEY (
    supplier_id, id, identity_verification_id, provider_identity,
    identity_verification_method, identity_evidence_reference,
    identity_verified_by_system, identity_verified_at
  )
  REFERENCES buildverse_supplier_route_identity_verifications (
    supplier_id, route_id, verification_id, provider_identity,
    verification_method, evidence_reference, verified_by_system, verified_at
  );

COMMENT ON COLUMN buildverse_supplier_onboarding_applications.supplier_id IS
  'Canonical supplier created by trusted approval; null for every non-approved application.';
