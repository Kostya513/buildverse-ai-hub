# ADR 0005: Immutable supplier commercial-offer revisions

- Status: accepted architectural direction; implementation pending
- Date: 2026-12-28
- Scope: supplier commercial offers in the single BUILDVERSE marketplace

## Context

A supplier-confirmed offer is an immutable attestation to a specific commercial snapshot. The current database protections intentionally prevent changing price, currency, unit, tax, availability, delivery terms, validity, source provenance, or confirmation evidence after confirmation. Published offers can only transition to withdrawn.

This is necessary: editing a confirmed or published row in place would make the supplier's attestation and audit history ambiguous. However, suppliers need to change commercial conditions over time. That must create a new revision, not mutate the existing one.

## Decision

A commercial change creates a new offer revision linked to the prior offer. Each revision is a separate immutable offer row with its own identity, source/provenance, validity interval, confirmation evidence, publication state, and audit history.

The revision chain is supplier- and product-scoped. The database must prevent cross-supplier or cross-product links, self-parenting, cycles, duplicate revision numbers, and multiple active successor drafts for the same predecessor.

The first revision may be created from a current supplier offer in published or withdrawn state. The operation must:
1. Authenticate a write session and validate CSRF/origin through the existing authenticator.
2. Derive the actor from the server session; ignore any client-supplied actor or supplier identity.
3. Re-check current active supplier membership, representative identity, current legal verification, and unrevoked commercial-offer authority inside the transaction.
4. Lock the supplier, predecessor offer, product and catalogue entry in a deterministic order.
5. Require the predecessor to belong to the requested supplier and canonical product and to have an auditable prior state.
6. Validate all new commercial fields against the canonical product unit and supported enumerations.
7. Create a new draft with a fresh offer ID, revision number, and predecessor link. Do not copy confirmation evidence or publication state.
8. Preserve the predecessor row and all prior confirmations and audit events. Do not rewrite its historical commercial snapshot.
9. Record the revision creation and predecessor/successor relationship in one transaction with an idempotency key and payload hash.
10. Require a new representative confirmation for the new exact snapshot, then a separate publication action.

The predecessor remains historically queryable. It must not be silently overwritten or deleted. The buyer-facing discovery query must expose only the current eligible published revision for a given supplier/product/offer lineage; older revisions remain available to authorized audit/history views but not as competing current offers.

If the predecessor is still published, superseding it and creating the successor draft must be atomic. The predecessor transitions to withdrawn with an explicit superseded reason and successor ID in its audit details. The new revision remains draft and invisible to buyers until it is independently confirmed and published. If creation fails, the predecessor remains published.

## Revision identity and source provenance

The revision relationship is not inferred from sourceReference. sourceReference remains a source-document/feed locator and is subject to its existing uniqueness rules. Each new revision must provide its own source reference when the underlying source document changes; if the same source document remains authoritative, the source reference may be reused only after a deliberate schema decision removes or refines the existing uniqueness constraint and adds an unambiguous source identity model.

Revision metadata must include predecessor offer ID, revision number, creation actor, creation time, and reason. A revision must never inherit a prior representative's confirmation or imply independent verification of the new source.

## Idempotency and concurrency

Idempotency is scoped by supplier, actor, operation and key. A repeated request with the same canonical payload returns the same revision. Reuse of the key with a different payload or operation is a conflict.

Concurrent attempts to revise the same predecessor must serialize under a row lock and a database uniqueness constraint. At most one active successor draft may be created from a predecessor. Retrying after a lost response must not create another successor.

Permission checks occur before returning an idempotent replay, so revoked or expired representatives cannot use old keys to read or mutate supplier data.

## Buyer visibility and downstream consumers

Buyer queries must resolve the latest active revision in a lineage and apply all existing publication gates:
- canonical product is published;
- supplier catalogue entry is published;
- supplier legal verification is current and unrevoked;
- offer is current, supplier-confirmed, unrevoked and published;
- exact confirmation evidence and representative authority remain current;
- region, currency, unit, tax, price, stock and lead-time fields are present and validated.

BIM sourcing and СтройМакс must consume only this buyer-eligible revision. RFQs and purchase orders must snapshot the selected offer revision ID and exact commercial terms so a later revision cannot silently change an already approved procurement decision.

## Required acceptance tests

- Create revision from a published predecessor; predecessor becomes withdrawn atomically and successor is draft.
- Create revision from an already withdrawn predecessor.
- Reject wrong supplier, wrong product, non-published canonical product, or unpublished supplier catalogue entry.
- Reject expired/revoked representative identity, legal verification, membership or authority.
- Same idempotency key and same payload returns the same successor; changed payload or action conflicts.
- Concurrent revision requests produce one successor and one revision audit.
- Failure during successor insert or audit rolls back predecessor withdrawal.
- New revision has no copied confirmation evidence and cannot publish before fresh confirmation.
- Direct SQL mutation of predecessor commercial snapshot remains rejected by existing immutability trigger.
- Buyer discovery never returns superseded revisions, drafts, withdrawn, expired or unconfirmed offers.
- BIM sourcing/RFQ/PO snapshots remain pinned to the selected offer revision.
- Tests run against isolated PostgreSQL 16 as well as repository and HTTP handler tests.

## Consequences

The supplier UI will expose a distinct “Create new revision” action for an existing offer. Editing a confirmed or published offer in place will remain unavailable. Every new revision repeats confirmation and publication. Historical price and terms remain auditable.

This ADR defines the target behavior; it does not claim the revision workflow or buyer-query filtering is implemented until code, PostgreSQL integration tests, and CI all pass.
