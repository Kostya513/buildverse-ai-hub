# BUILDVERSE BIM Studio — Product and Engineering Blueprint

- Status: implementation baseline; capabilities are delivered only when their acceptance gates pass.
- Date: 2026-12-19.
- Product rule: production-first. Test fixtures and simulated integrations must remain isolated from production.

## Product definition

BIM Studio is the spatial and technical source of truth for a built asset across design, procurement, construction, handover and operation. It is not a standalone CAD clone, a decorative 3D viewer, or a second product catalogue.

The product is one integrated workflow inside BUILDVERSE:

`Project → Site & brief → BIM model/revision → Element & requirement → Quantity → BUILDVERSE market product/offer → Estimate → Approved procurement → Delivery/work → As-built → Digital passport`

Three systems are inseparable:

1. **BIM** owns model identity, geometry, spatial structure, classifications, properties, quantities, revisions and design intent.
2. **СтройМакс** interprets the user's brief, queries authorized BIM and market data, coordinates specialist agents, explains alternatives and prepares decisions.
3. **The existing BUILDVERSE marketplace mini-app** owns normalized products, manufacturers, suppliers, service listings, offer provenance, prices, stock, delivery terms, RFQs and order lifecycle. BIM must reuse its application services and catalogue; it must not create another catalogue or independent shopping cart.

## Premium user experience

### Workspace layout

The BIM workspace belongs in the existing application shell and mini-app navigation. It should use the existing design tokens, typography, spacing, surfaces and interaction patterns; no parallel shell or duplicate marketplace navigation.

- **Top command bar:** project/model selector, revision state, save/sync state, undo/redo where editing is supported, search/command palette, share/permissions, export only for validated formats.
- **Left model explorer:** federated model tree, disciplines, storeys, systems, classifications, saved selections and visibility.
- **Central viewport:** high-performance model canvas with progressive loading, selection, orbit/pan/zoom, fit-to-view, orthographic/perspective, section planes, clipping, measurement, isolate/hide, color modes and view presets.
- **Right contextual inspector:** selected element identity, IFC class, properties, quantities, materials, documents, issues, validation and linked market items.
- **Bottom workbench:** takeoff, specifications, issues/BCF, comparison, procurement packages, schedule/cost links and processing diagnostics.
- **СтройМакс side panel:** contextual conversation grounded in current project, selected element, model revision and authorized marketplace records. Agent suggestions are traceable and never silently modify design or place orders.

Responsive behavior must preserve the main model workflow on tablets and provide a deliberate read/review experience on phones. Do not shrink a desktop BIM control panel into an unusable mobile layout.

### Primary user journeys

1. **Start a project:** capture asset type, purpose, site, location, constraints, target performance, budget range, schedule and user-provided documents. Missing engineering inputs are explicit.
2. **Create or bring a model:** import validated IFC; connect a supported authoring/CDE integration; create a conceptual brief only as a clearly labelled design-intent artifact. Do not represent generated concept geometry as a coordinated/permit-ready BIM model.
3. **Inspect and coordinate:** navigate spatial hierarchy, select an element, inspect properties/quantities, compare revisions, create issues and review model validation.
4. **Build a specification:** derive material/product requirements from selected elements and approved takeoff rules. Every quantity has source revision, GlobalId(s), unit, formula/rule version and assumptions.
5. **Find real products:** search the existing BUILDVERSE marketplace by category, performance, dimensions, certification, region, availability, delivery, budget and lifecycle criteria. Results must be actual catalogue product/offer records, not generated suggestions.
6. **Compare and approve:** show technical fit, missing evidence, deviations, supplier, SKU, price, currency, tax basis, unit, stock, lead time, delivery and offer freshness. A substitution is a proposal requiring authorized human approval.
7. **Procure and track:** create RFQ drafts from approved assignments; dispatch only through authorized provider routes; receive and compare supplier quotes; separate quote acceptance, order placement, payment, shipment, receipt and acceptance.
8. **Close the loop:** record actual quantities, prices, substitutions, deliveries, work evidence and as-built changes against model revision and element identities; update the digital passport.

## Real product-to-element relationship

The durable relationship is:

`Project → ModelRevision → Element(GlobalId) → Requirement → Quantity/Specification → Product → SupplierOffer → Quote → OrderLine → Delivery/Acceptance → AsBuiltEvidence`

A BIM assignment must preserve:
- tenant/owner, project, model revision and IFC GlobalId;
- requirement and takeoff rule version;
- product identity, manufacturer, SKU and immutable catalogue/specification snapshot;
- offer and supplier identity;
- offer observed time, validity, price, currency, unit, tax basis, stock and delivery terms;
- technical evidence and compatibility assessment;
- proposer, approver, approval timestamp and audit trail.

A catalogue product is not the same as a supplier offer. Product facts, supplier claims, independently verified certificates, user-uploaded quotes and executed transaction facts must remain distinguishable.

### Matching policy

- Hard constraints: required performance, dimensions/tolerances, fire and safety properties, structural class, environmental conditions, applicable standards and project-specific approved requirements.
- Commercial constraints: region, currency, tax basis, unit, minimum order, availability, lead time, delivery and budget.
- Preferences: brand, sustainability, local sourcing, warranty, lifecycle cost and service level.

No LLM-only compatibility decisions. Matching is deterministic, explainable and versioned. Missing evidence is a blocker or explicit uncertainty, not a pass. AI may summarize evidence and propose candidates but may not invent product properties, supplier stock or prices.

## BIM information and technology architecture

### Canonical information

- Preserve original IFC bytes as immutable source documents with checksum and provenance.
- Use model revisions; never overwrite a previously imported revision.
- Preserve exact IFC schema identifier, GlobalIds, entity classes, relationships, spatial containment, units, placements, georeferencing, property sets, quantities and material associations.
- Keep normalized domain records separate from derived rendering/analysis caches.
- Every derived artifact maps back to source model revision and source element identity.
- Maintain validation reports, unsupported-entity diagnostics and import provenance as versioned artifacts.

### Open standards and interoperability

- IFC 2x3, IFC 4 and IFC 4.3 are explicit compatibility targets, validated per parser release and fixture corpus.
- IDS for machine-checkable information delivery requirements.
- BCF for coordination issues, viewpoints, camera states and element references.
- bSDD for controlled classifications, property definitions and terminology, with versioned local cache.
- openCDE concepts for document, issue and project information interoperability.
- OGC/GeoJSON/3D Tiles/CityJSON where appropriate for site, GIS and city context.
- glTF/GLB and Fragments are derived visualization artifacts, never substitutes for canonical IFC.

### Runtime candidates and adoption gates

- `web-ifc`: IFC parsing and geometry extraction behind the existing `IfcParser` port. Pin the published package and verify MPL-2.0 obligations, browser/WASM asset resolution, worker behavior, memory limits and representative models before adoption.
- That Open Fragments: evaluate as a derived high-performance model cache/viewer pipeline. Benchmark against existing Three.js/R3F and xeokit for real large-model workloads; do not adopt solely on marketing claims or assume all licensing/distribution terms are identical.
- Three.js / React Three Fiber: retain only where they meet measured requirements; avoid a bespoke rendering engine.
- Web Workers for local parsing and responsiveness; a replaceable server job worker boundary for large imports and shared production processing.
- IFC source plus immutable revision store; normalized semantic index; geometry/cache artifacts; spatial indexes; thumbnails; validation outputs.

A candidate is adopted only after a production build spike, fixture-based tests, benchmark, license review, failure/cancellation/cleanup tests, and documented fallback. Package versions are pinned; WASM must be served from the application's controlled deployment, not an unpinned CDN.

## Capability domains

1. Model intake and CDE: file validation, malware scanning, immutable source storage, revisions, checksums, permissions and retention.
2. IFC runtime: parser adapter, worker, progress, cancellation, resource limits, schema/provenance and diagnostics.
3. Semantic BIM core: spatial tree, elements, properties, quantities, materials, relationships, classifications, units and georeferencing.
4. Visualization: progressive geometry, selection, visibility, sectioning, measurement, filtering, multi-model federation and performance budgets.
5. Model coordination: revision diff, BCF issues, clash candidates, assignment, comments, approvals and audit.
6. Information quality: IDS rules, required attributes, schema validation, unit checks and project-specific rule packs.
7. Quantity and specification: deterministic takeoff, waste factors, calculation-rule versioning, source traceability and requirement generation.
8. Marketplace bridge: shared catalogue/product/supplier/offer services; product matching; evidence; regional price/stock/delivery freshness; no duplicate catalogue.
9. Commercial workflow: estimate, RFQ, supplier quote, approved substitution, purchase order, payment, logistics, receipt, returns and acceptance.
10. Construction progress: schedule links, work packages, contractor scopes, site evidence, progress and actual cost.
11. As-built and operations: accepted changes, asset register, warranties, commissioning, maintenance and digital passport.
12. СтройМакс orchestration: permissioned retrieval, tool scopes, grounded explanations, draft actions, explicit approvals and audit.
13. Governance: tenant/project RBAC, data residency, encryption, retention/deletion, licensing, backups, restore drills, observability and incident response.

## Production invariants

- No localStorage, browser state or local adapters as production source of truth.
- Local adapters and mock fixtures are permitted only in isolated test/development configurations and cannot be selected by production configuration.
- Server authorization is mandatory for every tenant/project/model/market action. Client-supplied owner IDs are never trusted.
- Writes use transactions, optimistic concurrency or equivalent conflict control, idempotency keys and durable audit events.
- Original files and immutable revisions are protected by checksums, backup and tested restore.
- AI tool calls are permission-checked and schema-validated. Agent read, draft, dispatch, approve, purchase and payment scopes are distinct.
- Publishing a product, submitting a quote, accepting an order, charging payment and confirming fulfilment are separate explicit actions.
- Market offers show provenance, region, currency, unit, tax basis, observedAt, validUntil and freshness/verification state.
- Engineering, statutory and safety-critical decisions require qualified human review. The platform must not claim regulatory approval or engineering adequacy without the relevant verified workflow.

## Delivery sequence and exit criteria

This sequence is an implementation dependency order, not an MVP or disposable prototype strategy. Each delivered slice must meet production-first quality and remain part of the final architecture.

### Gate 1 — Real IFC runtime
- Pin and install web-ifc through the package manager; commit lockfile.
- Serve WASM locally in production build.
- Instantiate real IfcAPI and adapt it to existing WebIfcParserAdapter.
- Add openly licensed IFC 2x3, IFC 4 and IFC 4.3 fixtures with provenance and expected counts/properties.
- Pass malformed file, cancellation, cleanup, large-file/resource and browser build tests.

### Gate 2 — Persistent model lifecycle
- Production CDE file/revision storage and metadata.
- Durable import jobs, progress, retry, cancellation and diagnostics.
- Tenant/project authorization, audit, retention, backup/restore.
- Persist extracted semantic records and derived geometry with revision mapping.

### Gate 3 — Real BIM workspace
- Replace all hard-coded demo geometry and OBJECTS with imported model data.
- Real spatial explorer, element inspector, properties, quantities, material associations, selection and visibility.
- Multi-model coordination, sections, measurement, saved views and responsive workspace.
- No fake IFC/RVT/DWG export; only validated export paths.

### Gate 4 — Quality and coordination
- IDS rule execution, model validation, revision comparison, BCF issue lifecycle and explainable clash workflows.
- Reports linked to exact model revision and elements.

### Gate 5 — BIM ↔ BUILDVERSE marketplace
- Reuse existing marketplace application services and catalogue.
- Real product/offer search, specification matching and evidence review.
- BIM takeoff to requirements and product assignment.
- Live price/stock/lead-time freshness and supplier quote ingestion.
- Explicit human approval for substitutions and commercial commitments.

### Gate 6 — Construction and asset lifecycle
- Approved RFQs, quote comparison, order/payment/logistics integrations, receipt and acceptance.
- Schedule/progress, contractors, actual costs and as-built evidence.
- Digital passport, asset register, commissioning, warranties and maintenance.

### Gate 7 — Premium operational readiness
- Security threat model, privacy/legal/licensing review, accessibility, localization, observability, load/performance benchmarks, backup/restore and end-to-end acceptance.
- Production configuration must fail closed if required services or security controls are missing.
- Commercial release only after real integrations and operational ownership are verified.

## Current implementation truth

The repository already contains domain and application foundations for IFC parsing, BIM quantity takeoff, product assignments, catalogue snapshots and guarded RFQ drafts. The parser adapter is currently exercised with fake API tests; a real `web-ifc` runtime and real fixture acceptance have not yet been demonstrated. The current `Viewer3D.tsx` contains hard-coded demo geometry and must be replaced with actual imported geometry before it can be called a BIM viewer. Production persistence, CDE storage, server authorization and live marketplace connectors remain separate delivery gates.

This document defines the product target and acceptance gates. It does not claim that any undelivered capability is already operational.
