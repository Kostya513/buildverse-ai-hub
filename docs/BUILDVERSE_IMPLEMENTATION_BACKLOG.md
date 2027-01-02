# BUILDVERSE — Implementation Backlog

**Working branch:** `buildverse/architecture-foundation`  
**Updated:** 2026-12-19  
**Rule:** status describes committed code only; target architecture is not delivery evidence.

## Delivery sequence

### BV-PLATFORM — Product foundation
- [x] Domain-oriented application foundation and isolated working branch.
- [ ] Production identity, organization tenancy, server-side authorization and audit infrastructure.
- [ ] Production persistence, object storage and job processing. Supabase is excluded.

### BV-BIM — IFC/BIM core
- [x] BIM model/revision/element and GlobalId contracts.
- [x] IFC header preflight and provider-neutral import orchestration.
- [x] Injected parser adapter slices for metadata, properties, quantities, materials, spatial links and opt-in geometry.
- [x] Geometry buffer validation and Three.js conversion bridge.
- [ ] Pin/install verified web-ifc package with reproducible lockfile.
- [ ] Validate IFC2X3, IFC4 and IFC4.3 against licensed real-world fixtures.
- [ ] Persist immutable source IFC, revisions, checksums, import reports and derived geometry.
- [ ] Connect real imported geometry to Viewer3D, GlobalId selection and property inspection.

### BV-MKT — Construction Store and supplier market
- [x] Supplier, product, offer and BIM requirement contracts.
- [x] Provenance validation and deterministic matching with blockers/review states.
- [x] Local market prototype and supplier-specific RFQ drafts.
- [x] Immutable product specification snapshot contract with provenance and evidence validation.
- [x] Provider-neutral product catalogue snapshot repository port.
- [x] Local immutable catalogue snapshot repository prototype with duplicate-version protection.
- [x] BIM assignment proposal use case resolves catalogue version and snapshot ID from trusted repository data.
- [x] Require exact product/specification match and a current verified technical datasheet before proposal creation.
- [ ] Production catalogue ingestion, supplier verification and versioned technical evidence.
- [ ] Verify evidence documents and maintain expiry/revocation status.
- [ ] Authorized supplier feeds, controlled quote uploads, pricing and availability freshness.
- [ ] Procurement permissions, approvals, audit events and idempotent external actions.
- [x] RFQ preparation gated by approved BIM assignments and revalidation of exact catalogue/evidence/offer/supplier state.

### BV-BIM-MKT — BIM-to-market specification lifecycle
- [x] BIM quantity takeoff and draft requirements.
- [x] RFQ draft generation without external dispatch.
- [x] Offer-backed product assignment proposal with commercial snapshot.
- [x] Owner/project/model-revision scoped local assignment repository.
- [x] Review use case with injected authorization policy, approve/reject transitions and audit-event contract.
- [x] Require a rejection reason and disallow re-review of a non-proposed assignment.
- [x] Local single-document review persistence prototype with expected-status guard and audit append; cross-tab/database transaction guarantees remain outstanding.
- [ ] Production transactional review persistence with database compare-and-set and durable audit append.
- [ ] Replace local catalogue snapshot prototype with durable immutable storage and trusted ingestion.
- [ ] Enforce server-side role/organization/project permissions and independent-review policy.
- [ ] Link approved assignments to BIM UI, assemblies, quantity recalculation and estimate revisions.
- [x] Reconcile offer expiry/price changes at RFQ preparation; changed terms are blocked pending re-approval.
- [x] Persist unsent RFQ drafts through a repository port with duplicate-ID protection and immutable line snapshots in the local prototype.
- [ ] Replace local RFQ storage with production transactional persistence and idempotent request creation.

### BV-DESIGN — AI-assisted design
- [ ] Structured design brief, evidence-backed alternatives and BIM-linked decisions.
- [ ] Residential, interior, commercial, industrial and high-rise workflows with professional sign-off boundaries.

### BV-COST — Estimates and cost intelligence
- [x] Quantity takeoff and procurement requirement flow.
- [ ] Unit conversion, rounding, waste factors and quantity provenance.
- [ ] Separate indicative prices, current offers, approved commitments and actual transactions.
- [ ] Revisioned estimates with source, timestamp, currency, tax, region, delivery and validity.

### BV-KNOWLEDGE — Evidence-based knowledge
- [ ] Versioned source records with publisher, dates, region, license and confidence.
- [ ] Review/expiry workflows; no uncontrolled model self-modification.
- [ ] Jurisdiction-aware regulatory applicability and visible uncertainty.

### BV-AGENT — СтройМакс
- [ ] Provider-neutral model/tool interfaces, persisted runs and bounded planning.
- [ ] Specialist agents for design, BIM, engineering review, cost, market search and procurement preparation.
- [ ] Tenant/project scope, tool allowlists, budgets, permission checks, cancellation and audit.
- [ ] Explicit confirmation for RFQ dispatch, orders, contract awards and approved-model changes.

### BV-CONSTRUCTION — Delivery and operations
- [ ] Schedule, field progress, inspections, RFIs and change orders linked to BIM elements.
- [ ] Deliveries, installed products, quality evidence, as-built revisions and digital passport.

### BV-RELEASE — Production readiness
- [ ] Security/privacy, licensing, backup/restore, resilience and penetration testing.
- [ ] End-to-end acceptance, support, billing, marketplace commission and release operations.

## Current verified position
The active slice is IFC ingestion foundations plus market matching, trusted catalogue snapshots, approved BIM assignments and guarded RFQ draft preparation. RFQ persistence and external dispatch remain outstanding. The next proof is a real IFC file imported, persisted, rendered and selected by GlobalId, then linked to a real catalogue item with traceable technical evidence and a defensible estimate. CI success verifies configured checks for a commit, not production readiness.


## Production-first delivery standard (mandatory)
- BUILDVERSE is developed as a real commercial product, not as an MVP/prototype that will later be rewritten.
- Demonstrations, fixtures, mocks and simulated suppliers/prices are permitted only in an isolated test/demo environment and must never leak into production data or workflows.
- Local adapters are test/development adapters only unless explicitly reviewed and approved for a narrowly defined production use; production capabilities require durable server-side persistence, authorization, concurrency control, auditability, backup/recovery and operational monitoring.
- Store listings, supplier offers, prices, availability, technical evidence and service providers must be real, attributable and freshness-aware before being exposed as production data.
- AI model connection is not a substitute for application authorization, deterministic business rules, provenance, tool permissions, human approvals or audit logs.
- Real order intake and supplier publication require validated order lifecycle, idempotency, inventory/price confirmation, customer and supplier identity, legal terms, payment/tax/shipping handling where applicable, support and security review.
- No production-readiness claim until the relevant end-to-end acceptance tests pass against real integrations and production-grade infrastructure.

- [x] Supplier quote domain contract with source provenance, currency, validity, tax and delivery lead-time fields.
- [x] Supplier quote assessment against an immutable sent-RFQ snapshot; blocks supplier/RFQ/currency mismatches, expired quotes, substitutions, quantity/unit deviations and missing/unknown lines; price deviations require human review.
- [ ] Persist supplier quote intake with durable provenance, access control, immutable revisions and audit trail.
- [ ] Implement authorized RFQ dispatch and delivery receipts; quote intake must be enabled only for actually dispatched RFQs.
- [ ] Implement human quote award/rejection decisions and order creation with transactional/idempotent controls.

- [x] Authorized supplier quote intake application boundary resolves only server-owned sent RFQ snapshots, applies project-scoped authorization and records an assessment through an idempotent persistence port.

- [x] Authorized RFQ dispatch queue boundary with a transactional-outbox repository contract, immutable RFQ snapshot, project-scoped permission check, verified active supplier route and idempotency key.
- [ ] Implement production outbox worker, provider adapters, delivery receipts/retries/dead-letter handling and sent-RFQ snapshot transition; queueing is not delivery.

- [x] Leased RFQ outbox worker application boundary with provider channel selection, stable delivery idempotency, receipt validation and retry/permanent-failure classification.
- [ ] Implement production worker repository with atomic claims, lease expiry recovery, compare-and-set receipts, durable audit and retry scheduling.
- [ ] Integrate and certify real supplier portal/email/EDI providers; do not mark RFQ sent until trusted provider acceptance receipt is durably recorded.


## Marketplace production integration gap (2026-12-19)

- Audit result: the existing left-menu marketplace is the only marketplace UI and remains mounted through `CenterZone`.
- The UI had an embedded static sample catalogue and simulated add-to-cart, order and supplier product submission. This was not a real commerce flow and did not use `ConstructionMarketRepository`.
- The static catalogue and simulated commerce actions have been removed from the existing screen. Until a production catalogue source is connected, the UI must not display fabricated products, prices, inventory or completed transactions.
- Remaining production work is explicit: production market gateway and durable storage, supplier identity/onboarding and verification, product/evidence ingestion, offer freshness and inventory confirmation, project-scoped cart/checkout/order lifecycle, payment/tax/shipping integrations, audit and permissions, then shared integration with BIM, estimate and СтройМакс. The local repository is not a production substitute.


## Shared market API integration — 2026-12-19

- [x] Define a production HTTP adapter behind the existing `ConstructionMarketRepository` port; no new marketplace UI or product store.
- [x] Define the same-origin market API contract, session-based authorization expectations, tenant-scoped project reads and commercial data provenance requirements.
- [x] Add adapter tests covering request behavior and failure handling.
- [ ] Implement server routes and durable transactional market persistence; this repository currently has no verified backend service for these endpoints.
- [ ] Implement supplier onboarding/verification, product evidence ingestion, offer freshness/inventory confirmation and audited publication.
- [ ] Wire the existing Marketplace mini-app and BIM/estimate/СтройМакс to the same configured repository instance after server endpoints and authenticated composition are available.
- [ ] Implement separate idempotent order/payment/shipping lifecycle endpoints and end-to-end acceptance tests; catalogue search must not imply a purchase.


---

## Authoritative implementation ledger — 2027-01-02

This ledger supersedes the older status snapshot above where it conflicts with later committed implementation. The original checklist is retained as historical planning context and must not be interpreted as the current complete status.

### Accepted implementation slices (code and CI)

- **BIM foundation:** server sessions, role/CSRF checks, PostgreSQL migrations and transactions, workspace-to-HTTP repository linkage, durable IFC revision round-trip with original bytes/checksum and geometry, stale-revision conflict handling, and automated IFC2X3/IFC4/IFC4X3 coverage.
- **Marketplace foundation:** shared server API and durable supplier/product/offer/project-requirement storage; authenticated project-scoped access; existing marketplace UI uses the shared API; offer provenance/freshness checks; BIM demand mapping, sourcing proposals, human approval/rejection and RFQ preparation.
- **Procurement workflow:** durable dispatch outbox, idempotent request handling, worker leases/CAS/retry and delivery receipts; quote intake and deterministic assessment; human-approved purchase orders; separate purchase-order dispatch outbox and worker. A delivered receipt proves delivery to the configured external channel endpoint only, not supplier acceptance, payment, shipment or fulfilment.
- **Supplier authority and offers:** pending supplier onboarding; legal identity/representative authority records and scoped permissions; independent two-person review for high-impact scopes; supplier catalogue and immutable offer confirmation/revision lineage; buyer views restricted to current eligible published revisions.
- **Contracts and buyer legal verification:** immutable contract snapshots created from human-approved purchase orders; explicit separation of PO approval from contract execution; project-scoped buyer legal profiles; provider verification attempt ledger and quarantine; independent two-person review; authenticated provider webhook inbox and durable reconciliation queue.
- **Operational alerting:** durable alert outbox, append-only delivery journal, leases, bounded retry/dead-letter handling, and a signed HTTPS transport adapter with hostname allowlisting, DNS address validation/pinning, TLS hostname verification, bounded payloads and receipt validation.
- **Security hardening:** special-purpose IPv4/IPv6 address classification for outbound HTTPS alert transport; IPv4 digit-matching regression corrected. Latest verified CI run: #855, commit `4ecaabe77acfd1a048ecdcd4de724cc6dae8ec6b`, completed successfully.

### Current active work — Stage VII: security and operational reliability

The latest dependency audit (CI #855) reported **33 total vulnerabilities**: 4 critical, 19 high, 9 moderate and 1 low. The production-only audit reported **16**: 1 critical, 12 high and 3 moderate. The audit is currently report-only; these findings remain open and are not accepted as resolved.

The production dependency tree includes a critical `cross-spawn` advisory and high-severity findings affecting packages including React Router, PostCSS, glob, lodash, minimatch, nanoid, source-map-js, ws and zod. The full audit also identifies development-tooling findings. Remediation must be performed with npm against the exact lockfile, in small compatible groups, followed by a fresh full and production-only audit and all configured CI checks. A major-version migration such as Zod 3 to Zod 4 requires source compatibility review and tests; do not force-upgrade or hand-edit lockfile package records.

### External production dependencies still not established

- Live production PostgreSQL provisioning, TLS/network policy, migration operations and tested backup/restore.
- Trusted account provisioning, password reset/recovery, email verification and account lifecycle administration.
- Independent external supplier and buyer legal identity verification providers, reviewer authorization, and configured supplier communication/EDI protocols.
- Configured purchase-order transport providers and independent verification of supplier receipt/acceptance.
- Configured alert destination/channel and verified end-to-end delivery.
- Payment, tax, shipping/logistics, invoicing, refunds/disputes and commercial support processes as applicable.
- Deployment secrets, egress controls, observability/alert operations, security testing and production end-to-end acceptance.
- Broader licensed real-world IFC corpus validation and end-to-end connection of the authenticated BIM workspace to deployed project storage.

**Release boundary:** CI success confirms only the checks configured for the tested commit. It does not establish public production deployment, verified external counterparties, commercial readiness or permission to accept real orders.
