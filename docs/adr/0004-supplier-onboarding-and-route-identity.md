# ADR 0004: Supplier organization onboarding and delivery-route identity

## Status

Accepted as the data-model foundation. Application workflows and provider-specific verification adapters remain to be implemented.

## Context

BUILDVERSE already has buyer project roles and supplier delivery-route records. Project membership does not establish authority to represent a supplier organization. A buyer or project editor must never be able to create, claim, activate, or modify a supplier delivery route merely because they can edit a project.

A non-empty `provider_identity` string is not proof of endpoint ownership. Purchase-order dispatch needs independently verified identity evidence tied to the exact supplier and route.

## Decision

1. Supplier applications are stored separately from verified supplier catalogue records. Submission does not approve, publish, or grant supplier privileges.
2. Supplier organization roles are stored in a dedicated membership table (owner, admin, operator, viewer), independent of project roles.
3. Initial organization ownership and application approval must be granted by a trusted onboarding/review workflow. There is deliberately no public self-approval or project-role bootstrap.
4. Route identity verification is challenge-based. Only a trusted verifier may mark a challenge verified, and the record must retain the supplier, route, challenge digest, authenticated provider identity, method, evidence reference, verifier identity, and timestamp.
5. The route stores a reference to the successful verification record and matching proof metadata. Raw credentials and raw challenge secrets are not stored in these tables; provider credentials remain in a dedicated secret manager and are referenced by opaque configuration IDs.
6. Legacy routes without verification evidence remain legacy routes. They are not upgraded merely by populating a string field.
7. Activation, revocation, provider-specific protocol adapters, and API authorization are separate implementation steps. No production supplier onboarding is claimed by this schema migration alone.

## Consequences

- Supplier organization authorization can be enforced without reusing project roles.
- Auditable evidence can be attached to a specific route and endpoint identity.
- Existing routes are not silently treated as verified.
- A trusted reviewer/provisioning path and concrete provider-native challenge verification are still required before supplier self-service or purchase-order route activation can be enabled.

## Acceptance criteria for the remaining implementation

- Approved application and initial owner grant require trusted review evidence.
- Every supplier mutation checks active organization membership and role server-side.
- Route creation/update/revocation is transactional and audited.
- Identity verification is provider-native and independently authenticated; client-supplied identity strings are never accepted as proof.
- PO dispatch and worker revalidation require a matching successful verification record, active route, and current validity.
- Live PostgreSQL tests cover unauthorized cross-organization access, owner/admin/operator/viewer boundaries, duplicate memberships, challenge expiry/replay, evidence mismatch, revocation, and concurrent updates.


## Legacy membership authority transition

The earlier `buildverse_market_supplier_memberships` table used roles `owner`, `manager`, and `catalogue_editor`, but did not record who granted a membership. The organization model `buildverse_supplier_organization_memberships` records explicit roles, active/revoked state, and `granted_by`. These are not interchangeable records.

The migration `20261226_026_unify_supplier_membership_authority` designates the earlier table as legacy. It deliberately does not copy rows into the organization table: doing so would invent grant provenance and could silently grant organization-level privileges. Supplier mutations must consult only the organization-membership table. Legacy rows remain preserved for controlled reconciliation; until an authorized, evidence-backed migration or re-approval exists, they do not confer new organization permissions.

Offer revocation requires an active `owner` or `admin` organization membership. The legacy `manager` role is not automatically promoted to `admin`, and `catalogue_editor` is not automatically promoted to `operator`.

 
## Independent legal-entity verification (migration 028)

Legal-entity verification is separate from application approval and delivery-route identity verification. Migration `20261226_028_supplier_legal_verification_evidence` introduces immutable source-attributed checks, evidence digests, validity windows, and a dedicated audit stream. A supplier's `verification_status='verified'` is constrained to an exact matching successful evidence record. Legacy verified flags without evidence are downgraded to `pending`; this is intentionally fail-closed.

The schema is only an evidence foundation. It does not claim that a government registry, commercial registry, or other authoritative source has been queried. A production verifier must be a deployment-provided adapter that authenticates to an appropriate jurisdiction-specific source, verifies the exact legal name/country/registration number, preserves attributable evidence, and fails closed on unavailable, ambiguous, expired, or mismatched results. Client-supplied evidence references and status values are never sufficient. Rechecks and revocation must be implemented as audited server operations before this workflow is production-enabled.
