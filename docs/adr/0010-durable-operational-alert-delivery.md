# ADR 0010: Durable operational alert delivery

- Status: Accepted architecture decision; implementation in progress.
- Date: 2027-01-01
- Scope: operational alerts for the buyer legal verification reconciliation worker.

## Context

The queue monitor currently evaluates read-only PostgreSQL health and emits structured process logs when alert state changes. Logs are useful diagnostics but are not a durable notification channel: they can be missed during process restarts, are not acknowledged by a recipient, and cannot provide a delivery history.

## Decision

Introduce a durable alert transition outbox. The monitor records only state transitions, not every poll. A monitor key has one current fingerprint and severity. A transaction compares the new fingerprint with the stored one; when it changes, it writes one immutable transition event and updates current state atomically. The transition event survives worker restarts.

Severity values are healthy, warning, critical, and unavailable. A recovery transition is recorded as healthy after a prior warning/critical/unavailable state. Repeated observations of the same fingerprint do not create duplicate events.

The outbox has a separate mutable delivery lifecycle: pending, leased, delivered, dead_letter. Workers claim due events with PostgreSQL row locking and lease fencing. Each attempt is appended to a separate immutable delivery-attempt ledger. Retryable failures use bounded exponential backoff; permanent failures enter dead_letter; uncertain delivery is not blindly resent unless the configured channel supports a stable idempotency key and the adapter contract can verify it.

External credentials and destination configuration are deployment-owned secrets and never stored in the event payload or exposed to clients. A channel adapter must validate destination allowlists, TLS, timeout, response status, provider identity and response size. No arbitrary URL or user-controlled webhook destination is accepted. Delivery is not considered successful merely because a request was attempted.

## Required invariants

1. A state transition and its outbox event commit in one database transaction.
2. The unique transition key makes exact transition retries idempotent.
3. Lease token compare-and-set prevents stale workers from acknowledging another worker's delivery.
4. Every actual delivery attempt is appended once and cannot be updated or deleted.
5. The alert payload contains bounded operational facts only; never legal identity numbers, evidence references, provider secrets, or personal data.
6. No configured channel means the event remains durable and pending; it is not silently discarded.
7. No external delivery provider is considered configured until its adapter, credentials, endpoint ownership, contract, and end-to-end delivery are verified.
8. Alert delivery failures must not stop reconciliation processing or database shutdown.

## Consequences

The schema separates state, outbox, and attempt history. The next implementation adds atomic transition persistence, queue claim/ack/retry operations, a production worker runtime and injected channel adapters. Until a real channel is configured and end-to-end tested, the system provides durable internal alert events but must not claim external notifications are active.
