# BUILDVERSE — Implementation Backlog

**Working branch:** `buildverse/architecture-foundation`  
**Updated:** 2026-12-18  
**Rule:** status describes committed code only; target architecture is not delivery evidence.

## Delivery sequence

### BV-PLATFORM — Product and application foundation
- [x] Establish a modular, domain-oriented application foundation.
- [x] Keep the working implementation isolated from `main`.
- [ ] Complete production identity, organization tenancy, server-side authorization and audit infrastructure.
- [ ] Select and implement the production persistence, object-storage and job-processing architecture. Supabase is excluded from the current solution.

### BV-BIM — IFC/BIM core
- [x] Define canonical BIM model, revision, element and GlobalId contracts.
- [x] Add IFC header preflight and supported-schema classification.
- [x] Add provider-neutral IFC parser port and import orchestration.
- [x] Add injected web-ifc adapter slices for entity metadata, property/quantity sets, material associations, spatial links and opt-in geometry extraction.
- [x] Add geometry-buffer validation and a Three.js conversion bridge.
- [ ] Pin and install a verified web-ifc version with reproducible lockfile changes.
- [ ] Build a licensed IFC fixture corpus covering IFC2X3, IFC4 and IFC4.3; test real-world exporter variations and unsupported constructs.
- [ ] Persist immutable source IFC bytes, checksums, model revisions, import reports and derived geometry assets.
- [ ] Connect imported model state and geometry to Viewer3D; implement GlobalId selection, properties, visibility, viewpoints and disposal.
- [ ] Add model revision comparison, unit/classification handling and measurable large-model performance budgets.

### BV-MKT — Construction Store and supplier market
- [x] Define supplier, product, offer and BIM material-requirement domain contracts.
- [x] Validate offer provenance, price/currency/unit, validity window, region and availability fields.
- [x] Implement deterministic requirement-to-product/offer matching with explicit blockers and review states.
- [x] Add a local prototype repository and supplier-specific RFQ draft generation.
- [ ] Implement production catalogue ingestion, supplier identity verification, catalogue versioning and technical-document evidence.
- [ ] Integrate authorized supplier/manufacturer feeds and controlled quote uploads; never assume every supplier has an API.
- [ ] Implement price/availability freshness, regional delivery, tax basis, lead time and quote lifecycle.
- [ ] Implement procurement permissions, approvals, audit events and idempotent external actions.

### BV-BIM-MKT — BIM-to-market relationship
- [x] Generate procurement takeoff from approved BIM material requirements and compatible offers.
- [x] Generate draft RFQs without sending them.
- [ ] Create versioned element-to-product/assembly assignments with proposed/approved/rejected states.
- [ ] Support multiple product assignments per BIM element for layered assemblies and component breakdowns.
- [ ] Preserve the exact catalogue/specification snapshot used by an approved design and estimate.
- [ ] Recalculate quantities, cost and affected engineering checks when a proposed product changes.
- [ ] Require authorized human approval for changes to approved model specifications; never silently substitute products.

### BV-DESIGN — AI-assisted design-to-BIM
- [ ] Define a structured design brief: purpose, site, dimensions, budget, climate, style, performance targets, constraints and user preferences.
- [ ] Generate traceable design options with assumptions, evidence, uncertainty and unresolved decisions.
- [ ] Connect design decisions to BIM objects, assemblies, requirements and approved catalogue items.
- [ ] Support residential, interior, commercial, industrial and high-rise project profiles without claiming automated engineering sign-off.
- [ ] Provide interactive model review, comparison and a clear approval workflow.

### BV-COST — Quantity, estimate and cost intelligence
- [x] Define BIM quantity takeoff and procurement requirement flow.
- [ ] Add explicit unit conversion rules, rounding, waste factors and quantity provenance.
- [ ] Separate indicative reference prices, current supplier offers, approved commitments and actual transactions.
- [ ] Produce a revisioned estimate with line-level source, timestamp, currency, tax, region, delivery and validity.
- [ ] Reconcile purchase orders, invoices, deliveries and actual costs against the approved estimate.

### BV-KNOWLEDGE — Evidence-based knowledge engine
- [ ] Store source, author/publisher, publication date, retrieval date, region, version, license and confidence for each evidence item.
- [ ] Maintain versioned knowledge packages and review/expiry workflows; do not allow uncontrolled self-modification of model weights or rules.
- [ ] Track standards and regulatory applicability by jurisdiction and project date.
- [ ] Distinguish verified facts, supplier claims, user inputs, estimates and AI-generated hypotheses.
- [ ] Expose citations and uncertainty to the agent and user.

### BV-AGENT — СтройМакс and agent orchestration
- [ ] Implement provider-neutral LLM and tool interfaces, persisted agent runs and bounded planning.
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

The active engineering slice is **BV-BIM: IFC ingestion and geometry bridge**, with early **BV-MKT / BV-BIM-MKT** domain foundations. The next critical proof is a real IFC file imported, persisted, rendered and selectable by GlobalId, then linked to a real catalogue product with traceable technical evidence and a defensible estimate.

A successful CI run verifies the configured automated checks for that commit; it does not prove production readiness or real-world IFC interoperability.


### BV-BIM-MKT — first versioned assignment contract (2026-12-18)
- [x] Add a domain contract linking an IFC element GlobalId to a catalogue product ID, catalogue version and immutable specification snapshot reference.
- [x] Allow multiple assignments per element (the model is a relation, not a single material field).
- [x] Validate positive quantities, units, project/model ownership identifiers and proposed/approved/rejected state invariants.
- [x] Require explicit approver identity and timestamp for approval; require a reason for rejection.
- [ ] Add repository persistence, catalogue snapshot resolution, role-based approval use cases and audit events.
- [ ] Connect assignments to live BIM elements, market matching, quantity recalculation and estimate revisions.


### BV-BIM-MKT — market-backed assignment proposal (2026-12-18)
- [x] Create a proposed BIM product assignment only from a fully compatible market match.
- [x] Bind the assignment to exact requirement, IFC element, catalogue product/version, specification snapshot, supplier and market offer IDs.
- [x] Preserve observed offer timestamp, validity, unit price, currency and tax basis as an immutable commercial snapshot.
- [x] Reject review-required/rejected matches, identity mismatches and invalid commercial snapshots.
- [ ] Resolve catalogue versions and specification snapshot IDs from a versioned catalogue service rather than caller-supplied metadata.
- [ ] Persist assignments and implement authorized approval/rejection use cases with audit events.
- [ ] Reconcile offer expiry/price changes and require explicit re-approval before changing approved assignments.
