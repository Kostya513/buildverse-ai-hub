-- An approved application establishes a supplier record, not the applicant's authority to act for it.
-- Keep the initial owner grant inert until independent representative identity and mandate evidence
-- have been checked by a trusted workflow and explicitly activated.
ALTER TABLE buildverse_supplier_organization_memberships
  DROP CONSTRAINT IF EXISTS buildverse_supplier_organization_memberships_status_check;

ALTER TABLE buildverse_supplier_organization_memberships
  ADD CONSTRAINT buildverse_supplier_organization_memberships_status_check
  CHECK (status IN ('pending_verification','active','revoked'));

-- Downgrade previously auto-provisioned applicant owner memberships as well.
-- Approval alone never established representative identity or authority.
UPDATE buildverse_supplier_organization_memberships AS membership
   SET status='pending_verification'
  FROM buildverse_supplier_onboarding_applications AS application
 WHERE application.status='approved'
   AND application.supplier_id=membership.supplier_id
   AND application.applicant_user_id=membership.user_id
   AND application.reviewed_by=membership.granted_by
   AND membership.role='owner'
   AND membership.status='active';

CREATE INDEX IF NOT EXISTS buildverse_supplier_membership_pending_verification_idx
  ON buildverse_supplier_organization_memberships(supplier_id,user_id,granted_at)
  WHERE status='pending_verification';

COMMENT ON COLUMN buildverse_supplier_organization_memberships.status IS
  'pending_verification grants no permissions; active grants only after trusted representative identity and authority checks; revoked grants none.';
