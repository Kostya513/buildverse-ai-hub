# ADR 0007: Verified buyer legal identity and contract-party binding

- Status: accepted architectural direction; implementation pending
- Date: 2026-12-30
- Scope: buyer legal identity, contract party snapshots and representative signing authority in the single BUILDVERSE marketplace

## Context

Commercial contract drafts now preserve the approved purchase order, RFQ, selected supplier offer revision, quote, assessment and calculated commercial terms in an immutable version snapshot. Supplier legal verification and supplier representative identity/authority records exist. A separate supplier authority scope for `contract_signing` has been introduced and is subject to independent two-person approval.

The buyer side does not yet have an equivalent legal-entity record or contract-signing authority model. A BUILDVERSE account, project owner ID, email address, project membership, typed organization name or LLM-generated text is not proof that a legal person is the buyer or that a user may bind that person to a contract.

A contract cannot safely advance to signature until both parties are bound to independently verified legal identities and the acting representatives have current, unrevoked authority for the exact signing action.

## Decision

### Buyer legal profile

Create a durable buyer legal profile scoped to a BUILDVERSE project and its server-derived owner. The profile must capture, at minimum:
- country/jurisdiction code;
- exact legal name;
- registration identifier and identifier type;
- tax/VAT identifier and type only where applicable and supplied;
- legal form only where applicable and verified;
- authoritative verification record, source system, source record reference and method;
- evidence reference and SHA-256 digest, not raw identity documents or secrets;
- checked-at, valid-until and revocation timestamps;
- actor, audit event and idempotency metadata.

The account holder or project owner may submit a profile for review, but submission is not verification. Only an injected trusted verification provider/authorized reviewer may attest the result. Provider absence, malformed response, expired evidence, mismatch or ambiguous result fails closed. No placeholder, synthetic or inferred legal values may be used in a real contract.

A project may have a buyer legal profile in draft/review states, but only one current verified profile may be selected for new contract drafts. Changing legal identity creates a new immutable profile revision or a new profile record; it must not rewrite a legal identity already snapshotted into a contract version. Revocation blocks new signature progression and is audited; it does not rewrite an executed historical contract.

### Buyer representative identity and authority

Buyer representative identity must be independently verified and bound to an active BUILDVERSE account. Do not treat a project role as legal signing authority. Create an explicit buyer authority mandate scoped to the exact buyer legal profile and representative, with at least `contract_signing` as a distinct scope. Include source/instrument/evidence digest, effective and expiry timestamps, revocation, verifier provenance and audit.

High-impact buyer signing authority requires independent two-person approval: proposer and approver must be distinct authenticated users. The grant must be revalidated at the time of signing. Account identity, project owner, profile submitter and legal representative are separate concepts and must not be conflated.

The existing supplier-side `contract_signing` scope remains separate from `purchase_order_acceptance`. Supplier and buyer signing authority must be checked independently for their respective contract party roles.

### Contract party binding

A contract version must pin immutable buyer and supplier party snapshots:
- legal profile IDs and immutable revision IDs;
- exact legal names, jurisdiction, registration/tax identifiers and legal form where verified;
- verification record IDs, evidence digests, source/method and validity timestamps;
- the buyer and supplier organization identifiers;
- required signing party roles and signing scopes.

Do not copy raw identity documents, bank details, credentials or sensitive source payloads into contract snapshots. Store only opaque evidence references and cryptographic digests. Access to evidence remains separately authorized and logged.

Supplier identity must be resolved from the purchase order's supplier ID and current supplier legal verification; buyer identity must be resolved from the server-authorized project profile. The client cannot choose arbitrary party IDs or override owner/project/supplier identity.

A draft may be created while legal parties are incomplete, but it must be visibly incomplete and cannot transition to `awaiting_signatures`. A new contract version is required when the party identity or commercial terms change. A legal profile update must never silently mutate an existing contract version.

### Signature readiness gate

Implement a deterministic server-side readiness validator. It must verify, at one consistent point in time:
- approved purchase order and immutable commercial snapshot;
- current buyer and supplier legal verification, matching exact contract party identities;
- active project membership and supplier organization membership as appropriate;
- current verified representative identity for each signer;
- current, unrevoked `contract_signing` authority scoped to the exact legal entity;
- distinct two-person approval for high-impact authority grants;
- required contract terms, tax review, delivery/acceptance conditions and reviewed payment schedule;
- governing law/dispute terms or an explicit reviewed exclusion;
- a generated immutable document artifact and digest before signature submission.

The validator returns structured missing/invalid reasons; it does not repair, infer or invent missing legal data. Only when every required condition passes may a version transition from `draft` to `awaiting_signatures`.

### Lifecycle and provider boundary

Preserve the lifecycle distinction:
- `draft`: incomplete or ready-to-review contract version;
- `awaiting_signatures`: exact frozen document digest submitted to required parties;
- `executed`: every required party has a cryptographically/provider-verified signature bound to the exact digest and current signing authority;
- `voided`: explicit audited cancellation.

A successful API response, email delivery, PDF download, typed name, checkbox, image of a stamp, or unverified provider callback is not a signature. A real signature provider adapter must authenticate provider responses and verify its documented protocol. Until configured and tested, the system must not mark contracts executed.

## Database invariants

- Buyer legal profiles and revisions are scoped to owner and project; all reads and writes re-check active project membership and role.
- A profile revision is immutable after verification; amendments create a new revision.
- Verification evidence is source-attributed, time-bounded and revocable.
- One active verified buyer legal profile may be selected per project for new contract creation.
- Buyer authority references the exact buyer profile/revision and exact representative identity record.
- Authority grants for `contract_signing` require a distinct second approver.
- Authority and identity validity is rechecked at use time, not only at grant time.
- Contract party snapshots are immutable and covered by the version digest.
- No client-supplied actor, owner, project, legal party, verification status, authority or signature result is trusted.
- Idempotency replay rechecks current authorization before returning a result.
- All profile, verification, authority, revocation and contract-party transitions are transactional and audited.

## Privacy and legal boundary

Legal identity data is sensitive commercial/personal information. Collect only fields required for the selected jurisdiction and purpose. Raw identity documents should remain in a dedicated encrypted evidence store with restricted access, retention and legal-hold controls; operational records store opaque references and digests. Define jurisdiction-specific retention, correction, export and deletion rules before production activation.

This ADR does not claim legal compliance in any jurisdiction. Verification providers, authoritative registries, evidence retention, electronic signature law, qualified signature requirements and cross-border transfer controls require separate jurisdiction-specific review and production configuration.

## Required acceptance tests

- Reject profile creation without authorized project role or with client-supplied owner/project override.
- Verify profile submission alone does not mark the legal entity verified.
- Reject missing, malformed, expired, revoked or identity-mismatched verification evidence.
- Preserve immutable profile revisions and contract party snapshots after profile changes.
- Enforce one current verified buyer profile per project.
- Enforce current buyer and supplier legal evidence before signature readiness.
- Reject project membership as a substitute for legal signing authority.
- Reject wrong-entity, expired, revoked, wrong-scope or unverified representative authority.
- Require distinct proposer and approver for buyer `contract_signing` grants.
- Reject client-supplied party IDs and signer identities that differ from server-derived contract parties.
- Verify readiness returns explicit blockers and cannot transition the contract on partial data.
- Verify idempotency, concurrent updates, revocation races, rollback and audit behavior against isolated PostgreSQL 16.
- Verify no document or contract can become `executed` without provider-verified signatures for every required party and the exact immutable digest.

## Consequences

The next implementation milestone is the buyer legal profile and its verification/audit boundary, followed by buyer representative identity/authority and immutable buyer/supplier party binding in contract versions. Signature readiness, document generation and real signature-provider integration remain later gates. No production contract execution is claimed until all gates are implemented and independently tested.
