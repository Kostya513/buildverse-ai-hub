# Production runtime readiness audit — 2027-01-02

## Purpose and scope

This is a source-level readiness audit of the active `buildverse/architecture-foundation` branch. It reviews the API composition root, PostgreSQL configuration and migration runner, Node HTTP adapter, account/session security, trusted-proxy client identity, and the three dedicated worker runtime compositions.

This document does not certify a deployed environment. No production database, identity provider, reverse proxy, secrets store, alert destination, supplier protocol, or backup target was provisioned or exercised as part of this source review. Passing CI proves only the tested commit and configured test environment.

## Findings already present in code

### API and database foundation

- The production API has an explicit composition root and requires `NODE_ENV=production`, an HTTPS public origin, an IFC WebAssembly directory, trusted proxy IPs, and a PostgreSQL connection string.
- PostgreSQL connection pool size and timeouts are configurable. The API runtime performs a database connectivity preflight before listening.
- PostgreSQL TLS cannot be disabled by the production configuration. The API and procurement worker runtimes currently instantiate postgres.js with `ssl: "require"`; the buyer-verification worker derives the setting from the validated database config.
- Schema migrations are deliberately separate from API startup. The standalone production migration entrypoint bundles the checked-in SQL files, requires production mode and TLS, and invokes the checksummed runner. The runner uses a PostgreSQL advisory lock, transactional application, SHA-256 checksums, and refuses changed or unknown applied migrations.
- The API composition wires account sessions, BIM, projects, supplier/catalogue/offer flows, procurement, purchase orders, commercial contracts, buyer legal profiles, webhooks, and СтройМакс routes into one server handler.
- HTTP request bodies have a configurable upper bound. The Node adapter overwrites the internal transport-peer header with the actual TCP peer address, rather than trusting a client-supplied value.

### Authentication and authorization

- Account credential verification uses active server-provisioned accounts and PBKDF2-SHA-256 verification. Unknown/inactive accounts perform dummy password-hash work.
- Opaque session tokens are generated from a cryptographically secure random source; only their digest is persisted. Session cookies use the `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Lax`, and `Path=/`.
- Login requires the configured origin and JSON content type. Authentication throttling is backed by PostgreSQL and hashes client/email identifiers before persistence.
- Write authentication checks the exact expected origin and a CSRF token. BIM access checks active account state and project/model membership inside the database transaction; membership changes are serialized against protected BIM operations.
- The trusted proxy resolver accepts exact configured proxy IP addresses, not CIDR ranges. It ignores forwarded client identity unless the immediate TCP peer is trusted.

## Production blockers and deployment dependencies

1. **No production environment has been proven.** A successful PostgreSQL 16 CI service test is not evidence that a production database exists, is reachable, correctly provisioned, monitored, or recoverable.
2. **Migration tooling is implemented, but no production migration has been executed.** The release now exposes `build:migrations` and `migrate:production`, with an operator procedure in `docs/operations/postgresql.md`. A deployment owner must still define approval, target selection, backup evidence, lock/timeouts monitoring, compatibility checks, and forward-fix/recovery responsibilities.
3. **TLS and network trust need deployment verification.** Production requires a TLS-terminating reverse proxy and exact immediate proxy IP allowlisting. The network must prevent direct public access to the internal HTTP listener, and the proxy must append the real upstream address consistently. The DB TLS mode is configured, but CA pinning/rotation and the actual server certificate chain must be validated against the chosen provider.
4. **Account lifecycle is incomplete.** The API verifies provisioned credentials and issues/revokes sessions, but trusted account provisioning, email verification, password reset/recovery, credential rotation policy, and account lifecycle administration are not yet connected to a production identity workflow.
5. **Supplier and buyer legal verification providers are deployment-owned.** The API composition supports provider interfaces, but the reviewed production API composition does not instantiate live supplier/buyer legal verification providers, reviewer authorizers, or webhook provider configuration. The dedicated buyer-verification worker requires an external provider registry module. These must be implemented, reviewed, secret-managed, and tested against real provider sandbox/production contracts before legal verification can be treated as operational.
6. **Procurement and purchase-order delivery adapters are external.** Their worker runtimes require absolute-path deployment-owned provider modules. The code intentionally has no fake fallback. Real supplier channels, endpoint identity, credential resolution, idempotency behavior, receipts, and uncertain-delivery reconciliation must be tested with each provider before sending real RFQs or purchase orders.
7. **Alert delivery is not automatically available.** The buyer-verification worker can be configured with a signed HTTPS alert destination, but no destination, secret, egress policy, or end-to-end receipt was verified. Other critical services still need a unified operational alerting and escalation plan.
8. **Backup and restore are not established by this repository review.** There is no verified production backup schedule, encryption/key custody, retention policy, point-in-time recovery target, restore drill, or disaster-recovery runbook. These are launch blockers for customer data.
9. **Application-wide health and observability need completion.** The reviewed API router does not expose a dedicated readiness/liveness contract. Structured request correlation, service metrics, traces, SLOs, database-pool saturation alerts, and a tested incident workflow need to be established at the runtime/deployment boundary. Worker-specific buyer-verification queue diagnostics do not replace platform-wide observability.
10. **Deployment hardening remains environment-specific.** The production listener defaults to loopback, which is appropriate behind a local proxy, but the deployment must explicitly enforce private binding, firewall rules, process supervision, graceful restart, resource limits, log retention, secret rotation, patch cadence, and artifact provenance.
11. **Commercial integrations are not ready for live transactions solely because the API exists.** Payment, tax, shipping/logistics, contract signature, invoice/settlement, supplier acceptance and customer support processes require real integrations and end-to-end operational acceptance.

## Required next work sequence

### Gate A — infrastructure and deployment contract

- Define supported deployment topology and trust boundaries (public edge, TLS proxy, private API, isolated workers, PostgreSQL, secrets manager, object/file storage).
- Define environment-variable schemas and secret ownership/rotation for API and each worker.
- Keep the standalone migration/release command and operator runbook aligned with the deployment process; verify it against a disposable production-like PostgreSQL target before any customer database.
- Add health/readiness endpoints and platform-wide structured logs, metrics, tracing and alert rules.
- Establish encrypted backups, retention, point-in-time recovery and a successful restore drill with recorded RPO/RTO.

### Gate B — identity, authorization and security acceptance

- Connect trusted account provisioning, verification, recovery and account lifecycle administration.
- Perform threat-model review and independent security testing of session, CSRF, origin, proxy, tenant isolation, rate-limit and privileged reviewer flows.
- Verify TLS certificate validation, proxy network isolation, secret storage, key rotation, dependency/artifact integrity and vulnerability response in the target hosting environment.

### Gate C — external provider acceptance

- Implement and configure buyer/supplier verification providers and independent reviewer authorization.
- Implement procurement and purchase-order provider adapters for the chosen supplier channels.
- Verify provider identity, signed responses/webhooks, idempotency, receipts, retries, delivery-unknown quarantine and manual reconciliation in sandbox and production.
- Verify alert-channel delivery and outage/recovery behavior.

### Gate D — production-like end-to-end acceptance

- Run tests against a separately provisioned PostgreSQL environment with production-like TLS, roles, migrations and network policy.
- Exercise full tenant-isolated workflows from account login through BIM demand, supplier offer revision, RFQ, quote, human approval, purchase order, external delivery receipt, contract and audit history.
- Run backup restore, worker crash/restart, database failover, provider timeout/duplicate event, rate-limit, load, security and incident drills.
- Record evidence, owners and sign-off for each release gate before enabling real customer transactions.

## Current conclusion

The repository contains substantial, test-backed production-oriented foundations. It is not yet possible to declare BUILDVERSE production-ready or commercially operational: the deployment environment, identity lifecycle, external provider adapters, backup/restore, platform-wide observability, and production end-to-end acceptance remain open. No live procurement, payment, legal verification, or customer-data operation should be enabled until the corresponding gates are completed and evidenced.

## Review limitations

This review is based on the source files named above and the current repository documentation. It is not a penetration test, legal opinion, infrastructure inspection, or certification of the hosting provider. Configuration and provider behavior must be re-reviewed against the actual deployment target.
