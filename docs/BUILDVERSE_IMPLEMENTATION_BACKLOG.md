# BUILDVERSE — Implementation Backlog

**Working branch:** `buildverse/architecture-foundation`  
**Updated:** 2026-12-19  
**Rule:** status describes committed code only; target architecture is not delivery evidence.

## Delivery sequence

### BV-PLATFORM — Product and application foundation
- [x] Establish a modular, domain-oriented application foundation.
- [x] Keep the working implementation isolated from `main`.
- [ ] Complete production identity, organization tenancy, server-side authorization and audit infrastructure.
- [ ] Select and implement production persistence, object-storage and job-processing architecture. Supabase is excluded.

### BV-BIM — IFC/BIM core
- [x] Define canonical BIM model, revision, element and GlobalId contracts.
- [x] Add IFC header preflight and provider-neutral import orchestration.
- [x] Add injected web-ifc adapter slices for metadata, properties, quantities, materials, spatial links and opt-in geometry.
- [x] Add geometry-buffer validation and Three.js conversion bridge.
- [ ] Pin/install a verified web-ifc version with reproducible lockfile changes.
- [ ] Validate IFC2X3, IFC4 and IFC4.3 against licensed real-world fixtures.
- [ ] Persist immutable source IFC bytes, checksums, revisions, import reports and derived geometry.
- [ ] Connect imported IFC geometry to Viewer3D with GlobalId selection and property inspection.
- [ ] Add revision comparison, unit/classification handling and large-model performance budgets.

### BV-MKT — Construction Store and supplier market
- [x] Define supplier, product, offer and BIM requirement contracts.
- [x] Validate offer provenance and commercial data.
- [x] Implement deterministic matching with explicit blockers/review states.
- [x] Add local prototype repository and supplier-specific RFQ drafts.
- [ ] Implement production catalogue ingestion, supplier verification and versioned technical evidence.
- [ ] Integrate authorized feeds and controlled quote uploads.
- [ ] Implement quote freshness, regional delivery, tax, lead-time and lifecycle handling.
- [ ] Implement procurement permissions, approvals, audit events and idempotent external actions.

### BV-BIM-MKT — BIM-to-market relationship
- [x] Generate procurement takeoff from approved BIM requirements and compatible offers.
- [x] Generate RFQ drafts without dispatch.
- [x] Define versioned element-to-product assignments with commercial offer snapshots.
- [x] Add owner/project/model-revision scoped local assignment persistence; reject duplicate IDs and silent overwrites.
- [ ] Add trusted catalogue/specification snapshot resolution.
- [ ] Add authorized approval/rejection use cases and append-only audit events.
- [ ] Support layered assemblies, quantity recalculation and estimate revisions.
- [ ] Reconcile offer expiry/price changes and require re-approval before changing approved assignments.

### BV-DESIGN — AI-assisted design-to-BIM
- [ ] Define structured design briefs covering site, dimensions, budget, climate, style, performance and constraints.
- [ ] Generate traceable design options with assumptions, evidence and unresolved decisions.
- [ ] Connect design decisions to BIM objects, assemblies, requirements and approved catalogue items.
- [ ] Support residential, interior, commercial, industrial and high-rise profiles without claiming automated engineering sign-off.
- [ ] Provide interactive model review and explicit approvals.

### BV-COST — Quantity, estimate and cost intelligence
- [x] Define BIM quantity takeoff and procurement requirement flow.
- [ ] Add explicit unit conversion, rounding, waste factors and quantity provenance.
- [ ] Separate indicative prices, current offers, approved commitments and actual transactions.
- [ ] Produce revisioned estimates with line-level source, timestamp, currency, tax, region, delivery and validity.
- [ ] Reconcile purchase orders, invoices, deliveries and actual costs.

### BV-KNOWLEDGE — Evidence-based knowledge engine
- [ ] Store source, publisher, publication/retrieval dates, region, version, license and confidence.
- [ ] Maintain versioned knowledge packages and review/expiry workflows; no uncontrolled model self-modification.
- [ ] Track standards/regulatory applicability by jurisdiction and project date.
- [ ] Distinguish verified facts, supplier claims, user inputs, estimates and AI hypotheses.
- [ ] Expose citations and uncertainty to agents and users.

### BV-AGENT — СтройМакс and agent orchestration
- [ ] Implement provider-neutral LLM/tool interfaces, persisted runs and bounded planning.
- [ ] Build specialist capabilities for design, BIM, engineering review, cost, market search and procurement preparation.
- [ ] Enforce tenant/project scope, tool allowlists, budgets, rate limits and permission checks.
- [ ] Require explicit confirmation for RFQ dispatch, orders, contract awards and approved-model changes.
- [ ] Persist tool inputs/outputs, approvals and audit trail; support cancellation, retries and idempotency.

### BV-CONSTRUCTION — Delivery and operations
- [ ] Link schedule, work packages, field progress, issues, inspections, RFIs and change orders to BIM elements.
- [ ] Capture actual deliveries, installed products, quality evidence and as-built revisions.
- [ ] Deliver handover, digital passport, equipment registers and operations/maintenance workflows.

### BV-UX — Premium user experience
- [ ] Replace mock screens and hardcoded demo datasets with complete vertical workflows.
- [ ] Provide role-based workspaces for owner, designer, engineer, contractor, supplier and operator.
- [ ] Meet accessibility, responsive/mobile, observability and performance requirements.

### BV-RELEASE — Production and commercialization
- [ ] Complete security threat model, privacy review, backup/restore and incident response.
- [ ] Complete legal, licensing, data-rights and jurisdictional compliance review.
- [ ] Run end-to-end acceptance, load, resilience and penetration testing.
- [ ] Establish support, billing, subscriptions, marketplace commissions and release operations.

## Current verified position
The active engineering slice is IFC ingestion and a geometry bridge, with early construction-market and BIM-to-market domain foundations. The next critical proof is a real IFC file imported, persisted, rendered and selectable by GlobalId, then linked to a real catalogue product with traceable technical evidence and a defensible estimate.

A successful CI run verifies configured automated checks for that commit; it does not prove production readiness or real-world IFC interoperability.

### BV-BIM-MKT — market-backed assignment proposal (2026-12-18)
- [x] Create a proposal only from a fully compatible market match.
- [x] Bind requirement, IFC element, catalogue product/version, specification snapshot, supplier and offer IDs.
- [x] Preserve observed offer timestamp, validity, price, currency and tax basis.
- [ ] Resolve catalogue versions and specification snapshot IDs from a trusted catalogue service.

### BV-BIM-MKT — local assignment persistence (2026-12-19)
- [x] Add a provider-neutral assignment repository port.
- [x] Add local prototype persistence with owner/project/model-revision scoped reads.
- [x] Validate assignments at persistence boundary and reject duplicate IDs instead of silently replacing records.
- [x] Return detached copies and support multiple product assignments for one BIM element.
- [ ] Add server-side authorization, transactional storage, approval transitions and append-only audit events.
