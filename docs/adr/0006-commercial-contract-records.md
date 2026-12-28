# ADR 0006: Immutable commercial contract records

- Status: accepted architectural direction; implementation pending
- Date: 2026-12-28
- Scope: commercial contracts created from human-approved purchase orders in the single BUILDVERSE marketplace

## Context

BUILDVERSE now records an immutable purchase-order approval snapshot and a separate, durable supplier-dispatch lifecycle. Neither event is a legally executed contract. Internal approval does not prove that the supplier received or accepted the order; channel delivery does not prove supplier acceptance; and a supplier acknowledgement is not proof of a legally valid signature unless its origin, signer authority, document digest and signing protocol are independently verified.

The commercial lifecycle therefore needs a contract record that preserves the exact negotiated terms without silently converting an internal purchase-order approval or a delivery receipt into an executed agreement.

## Decision

A contract is a separate, project-scoped, supplier-scoped aggregate created only from a persisted, human-approved purchase order. It is not created from a cart, BIM recommendation, unapproved quote or LLM output.

The contract stores immutable snapshots of:
- the originating purchase order and its RFQ, selected offer revision, supplier quote and assessment;
- buyer and supplier legal identities as verified at contract creation, including the evidence record identifiers and validity timestamps;
- contract subject, line items, quantities, units, prices, currency, tax treatment and total calculation inputs;
- delivery region, address/reference, delivery terms, lead times and acceptance requirements;
- payment schedule and milestones, with each amount and due condition expressed deterministically;
- governing-law/jurisdiction and dispute-resolution terms only when explicitly supplied and reviewed;
- the exact document artifact digest, format/version and generation metadata.

The server must calculate totals from validated integer minor-unit amounts and explicit tax rules. It must not infer missing legal or tax terms. Unsupported, ambiguous or inconsistent terms block contract generation and require human completion.

## Contract lifecycle

The initial implementation must distinguish these states:
1. `draft`: generated from the approved purchase-order snapshot; editable only by creating a new version.
2. `awaiting_signatures`: exact document version and digest frozen and presented for the required parties' signatures.
3. `executed`: every required party has a verified signature bound to the exact document digest and signing context.
4. `voided`: a contract that is explicitly cancelled with actor, reason, timestamp and audit event.

A contract is not executed because an email was sent, a PDF was downloaded, a checkbox was selected, a provider returned HTTP 200, or an unverified signature image was uploaded.

Each change to commercial terms creates a new immutable contract version. A version in `awaiting_signatures` cannot be edited in place. If terms change, the pending version is superseded through an audited transition and a new draft version is generated. A fully executed contract is never overwritten; later changes require a separately linked amendment with its own review and signature lifecycle.

## Party identity and signing authority

At contract creation, buyer and supplier identities are snapshotted from authoritative server-side records. A user-provided organization name, email address, uploaded stamp or typed name is not proof of legal identity or signing authority.

Each signature record must bind:
- contract ID and immutable version ID;
- exact document SHA-256 digest;
- party legal identity and party role;
- authenticated representative identity;
- current, unrevoked authority for the contract-signing scope;
- signing provider identity and protocol;
- provider verification method and opaque evidence reference/digest;
- trusted signing timestamp and verification timestamp.

The server must re-check current identity, legal evidence, membership and representative authority at signature submission and verification. High-impact authority grants retain the existing independent two-person approval requirement. A generic signature-provider interface is not a real integration: each provider adapter must authenticate the provider response and verify the signature against the provider's documented protocol and the exact document digest. Until a trusted provider is configured and contract-tested, BUILDVERSE must not mark contracts executed.

## Payment schedule boundary

A contract may contain a reviewed payment schedule, but recording a schedule does not create a payment, debit an account, reserve funds or confirm settlement. Payment obligations, invoices, payment intents, provider receipts, refunds and reconciliation are separate aggregates and require their own idempotent APIs, provider verification, audit and permissions.

Milestones must be explicit, typed and linked to objective acceptance conditions. No AI-generated milestone may become binding without human review. Amounts must reconcile to the contract total under an explicit rounding and tax policy; otherwise the contract cannot advance to signature.

## Database and API invariants

- Contract IDs and version IDs are immutable and globally unique.
- Every contract is scoped to the same owner, project, supplier and approved purchase order.
- A purchase order may have at most one active contract lineage; amendments belong to that lineage.
- Contract version numbers are strictly increasing and cannot branch from the same predecessor.
- The originating purchase-order snapshot is immutable and pinned by digest.
- The generated document digest is immutable after entering `awaiting_signatures`.
- Required parties and signing scopes are derived server-side from the contract party snapshots.
- Signature records are append-only and cannot be edited or deleted by ordinary application roles.
- `executed` is a database-guarded state requiring verified signatures for every required party, each bound to the exact document digest and current signing authority.
- Any unknown, malformed, expired or unverifiable provider result fails closed and remains pending/quarantined; it must not be interpreted as a signature.
- Every state transition and version creation is transactional, idempotent and audited.
- Tenant/project authorization and current membership are rechecked before idempotent replay.
- No client-supplied owner, actor, party identity, authority, signature verification status or executed status is trusted.

## Security, privacy and retention

Contract documents and evidence references are commercially sensitive. Reads and downloads require project-scoped authorization; signed artifacts and evidence must use private object storage with encryption, retention policy, access logging and short-lived access grants. Secrets and raw provider credentials must never be copied into contract snapshots or audit metadata. Deletion, retention, legal hold and export policies must be defined against applicable law and contractual obligations before production activation.

## Required acceptance tests

- Reject contract creation from a draft RFQ, unapproved quote or missing purchase order.
- Create a draft from an approved PO and verify the complete PO/RFQ/offer-revision/quote snapshots and digest are pinned.
- Reject missing or inconsistent legal party identities, price/currency/unit/tax terms, delivery conditions or payment schedule totals.
- Verify totals and tax calculations with integer minor units, explicit rounding and currency precision.
- Same idempotency key and payload replays the same contract; changed payload conflicts.
- Concurrent creation cannot create two active contract lineages for one PO.
- A draft amendment creates a new version; no existing version or document digest is mutated.
- A pending-signature version cannot be edited; changing terms requires a superseding version.
- Reject signatures from expired/revoked identities or authorities and signatures bound to another document digest.
- Reject unsigned, malformed, duplicate, stale, wrong-party or unverifiable provider evidence.
- The database rejects transition to `executed` until every required party has a verified signature.
- Provider timeout or ambiguous result never marks a contract executed.
- Every create, version, submission, verification, supersession and void transition has atomic audit coverage.
- Run repository and API tests plus isolated PostgreSQL 16 integration tests, including concurrency and rollback.

## Consequences

The contract module is a controlled legal-record and signing workflow, not a PDF generator that pretends to execute agreements. The first implementation milestone is durable contract/version storage and draft generation from an approved PO. Signature-provider integration, legal templates by jurisdiction and production execution remain separate gates and must not be represented as operational until independently implemented and tested.

This ADR is an architectural decision only. It does not claim that contract storage, signature verification, payment execution or legal compliance is already implemented.
