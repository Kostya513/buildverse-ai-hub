# ADR 0008: Buyer legal verification attempt resolution

- Status: Accepted design; implementation pending.
- Date: 2026-12-30.

## Context

Buyer legal verification calls are recorded in `buildverse_buyer_legal_verification_attempts` before an external provider is invoked. The durable states are `in_progress`, `delivery_unknown`, and `completed`. A timeout, process crash, malformed provider response, or persistence failure can leave an attempt without a trustworthy final result.

The system must not automatically resend an external verification request or infer that a request succeeded or failed from a timeout. Provider idempotency is not assumed unless a concrete adapter documents and proves it.

## Decision

Introduce a separate, audited, two-person resolution workflow. It does not mutate or delete the original attempt and does not permit an operator to manufacture a verification result.

### Resolution stages

1. **Open review.** An active project owner/admin records the attempt, reason for review, and a reference to independently obtained evidence. The server verifies the attempt's exact owner/project/profile/actor/idempotency scope. The proposer cannot approve their own review.
2. **Independent confirmation.** A second distinct active project owner/admin confirms the same attempt, evidence reference, and proposed resolution. The second reviewer must have current authorization at confirmation time. Any mismatch rejects the confirmation.
3. **Independent provider reconciliation.** A trusted server-side verifier adapter checks the external provider using a documented lookup/reconciliation protocol. It must return authenticated evidence tied to the exact attempt and original request identity. A human attestation or uploaded reference alone is not provider verification.
4. **Outcome recording.** Only a verified provider result can be recorded as completed. A verified non-result or confirmed absence may be recorded as a separately typed reconciliation outcome, but it does not authorize automatic resend. A fresh verification request, if appropriate, requires a new idempotency key and explicit authorized action after reconciliation.
5. **Unresolved.** If the provider cannot independently establish the outcome, the attempt remains quarantined. No transition to completed and no automatic retry.

### Security and integrity

- Resolution records are append-only and transactionally audited.
- Two reviewers must be different users; both must be active project owner/admin members at their respective action times.
- Evidence is bound to the exact attempt ID, owner, project, profile, actor, idempotency key and payload digest.
- The verifier protocol, source identity, verification method, evidence digest, checked time and validity are persisted.
- The verification record remains bound by the composite foreign key to the exact profile scope.
- Manual confirmation cannot set `result=verified`, create verification evidence, select a buyer profile, or change the original attempt state by itself.
- No state change is inferred from an email, screenshot, operator note, HTTP status, timeout or provider message ID without authenticated protocol verification.
- Every action is idempotent and safe under concurrent requests; database transactions and row/advisory locks serialize review transitions.

## Explicit non-goals

- No automatic resend or blind retry.
- No bypass of provider authentication or legal identity verification.
- No automatic transition from `in_progress` or `delivery_unknown` to `completed` based on two human approvals alone.
- No assumption that a generic provider interface constitutes a working external verification integration.
- No claim of legal compliance until jurisdiction-specific provider, evidence, retention and regulatory requirements are independently reviewed.

## Acceptance criteria for implementation

- Live PostgreSQL tests prove one first reviewer and one distinct second reviewer are required.
- Concurrent duplicate submissions converge through idempotency without duplicate review records.
- Cross-project, cross-profile, cross-attempt, mismatched digest and expired authorization attempts are rejected.
- The same person cannot submit and confirm.
- Manual review alone cannot create a verification record or release quarantine.
- Only a trusted verifier result can complete reconciliation; unresolved cases remain quarantined.
- All outcomes and evidence references are audited, and immutable history is retained.
- TypeScript, lint, isolated PostgreSQL integration tests, and all production builds pass.
