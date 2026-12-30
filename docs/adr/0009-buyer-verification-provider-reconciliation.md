# ADR 0009: Independent buyer legal verification provider reconciliation

- Status: Accepted architecture baseline; implementation in progress.
- Date: 2026-12-30
- Scope: buyer legal identity verification events received through the authenticated provider webhook inbox.

## Context

BUILDVERSE already persists buyer legal identity profiles, verification attempts, two-person reviews, and authenticated provider webhook events. The webhook authenticates the raw request with HMAC-SHA256, binds the configured provider identity, rejects future-dated events, and stores a replay-safe inbox record. Receipt is deliberately not a verification decision: the handler returns `verificationApplied: false`.

The existing general-purpose `recordVerification` operation is buyer-session-authorized. It is not an acceptable trust boundary for provider callbacks and must not be invoked by treating provider-supplied identity fields as an authenticated buyer actor. A provider event must be reconciled by a separate server-side transaction with a distinct trust contract.

## Decision

A provider event can create a legal verification record only through a dedicated reconciliation operation. The operation must be reachable only from the authenticated provider-event processing path and must not be exposed as a buyer-controlled API field or route.

### Preconditions for a positive result

The reconciliation transaction must lock and validate all of the following before writing a verification:

1. The inbox event is in `received` state and belongs to the configured provider ID and exact provider identity authenticated at intake.
2. The event type is `verification.completed`; rejected, review-required, incomplete, or unknown event types never create a positive verification.
3. The provider event timestamp is not in the future and is within the configured acceptance/validity policy. The provider's verification validity interval is explicit and must end after the verification timestamp and before any configured maximum lifetime.
4. The owner, project, profile, and attempt identifiers match the durable attempt and buyer profile exactly.
5. The attempt is still unresolved and quarantined as `delivery_unknown`; a stale or already-completed attempt cannot be completed by a late callback.
6. Two distinct authorized human reviewers have confirmed the exact same evidence reference for this exact attempt. One reviewer cannot satisfy both roles.
7. The provider evidence reference and SHA-256 digest exactly match the two-person-reviewed evidence and the inbox event. No client-supplied digest or review flag is trusted.
8. The provider identity, verification method, source record reference, timestamps, evidence digest, and provider event ID are retained as immutable provenance.

A missing or mismatched precondition must leave the event unapplied and place it in an explicit quarantine/failure state. It must never be converted into `verified` by manual review alone.

### Atomic completion

One PostgreSQL transaction must:

- lock the provider event, attempt, profile, and review/confirmation records in a deterministic order;
- verify all preconditions above against current database state, including absence of a verification revocation;
- insert the source-attributed verification record;
- transition the exact attempt to `completed` and bind it to that verification;
- transition the exact provider event to `processed` and bind it to the same verification;
- append immutable provider reconciliation audit evidence including provider/event IDs, scope, evidence digest, verification method, and processing outcome.

Any failure rolls back all positive-result writes. The event and attempt must not be partially completed.

### Replay, ordering, and concurrency

- `(provider_id, provider_event_id)` remains the durable provider replay key.
- Exact event replay returns the original event record and never creates a second verification.
- Reuse of an event ID with a different payload digest is a conflict.
- A different event ID referring to an already-completed attempt cannot create a second verification.
- Concurrent processors serialize on the event and attempt rows; only one may complete.
- Out-of-order events, events arriving before the second review, and events with mismatched evidence remain quarantined or pending; a later valid event may be reconciled only through an explicit retry of the reconciliation operation, not by resending the external request.
- No timeout, missing response, manual attestation, or database uncertainty triggers automatic provider resend.

### Trust and operations

- Provider secrets and provider identity mapping remain server-side configuration. No secret is returned to clients.
- Missing provider configuration fails closed with HTTP 503.
- HMAC authenticates bytes and freshness; it does not itself prove the provider's legal authority, truth of the underlying registry data, or legal sufficiency.
- A production provider still requires contractual onboarding, protocol validation, key rotation, monitoring, incident response, and independently reviewed legal/data-processing terms.
- Manual reviewers authorize the evidence to be reconciled; they do not impersonate the external provider and cannot manufacture a positive provider result.

## Consequences

The existing webhook intake and inbox are necessary but not sufficient. The next implementation must add the dedicated reconciliation port/repository transaction, provider event processing state and immutable audit, a controlled processor entry point, and unit plus live-PostgreSQL tests for positive and negative paths. Until a real trusted provider is configured and end-to-end verified, BUILDVERSE must not claim buyer legal identity verification is production-ready.
