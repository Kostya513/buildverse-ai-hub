

**BV-BIM-IFC-003 first adapter slice:** added an injected web-ifc API adapter that opens/closes real IFC models, enumerates actual entity records, indexes IfcElement plus spatial-root entities, retains GlobalIds/type/name/description and reports missing IDs. It intentionally does not claim property-set, quantity-set, material, spatial-parent or geometry extraction; those remain explicit next slices. The package dependency is not yet installed or wired into the runtime.


**BV-BIM-IFC-004 first data extraction slice:** the adapter now requests recursive IFC property/type-property sets and material associations per indexed element, normalizes supported single-value properties and common quantity value fields, and maps spatial hierarchy parents back to IFC GlobalIds. Quantities without explicit units remain unitless; no project-unit inference or conversion is performed. Real IFC fixture verification and pinned package wiring remain pending.


**BV-BIM-IFC-005 geometry extraction slice:** added opt-in geometry streaming through `StreamAllMeshes`. Each placed geometry piece is copied out of WebAssembly memory into owned typed arrays before its native geometry handle is deleted and before the IFC model closes. Pieces retain source GlobalId, geometry express ID/type, color metadata and column-major placement transform. Geometry is opt-in (`includeGeometry`) because full mesh data can be memory intensive; it is not yet persisted or rendered in the application. Quantity-set normalization also resolves numeric IFC type codes through the parser API.


**BV-BIM-IFC-004 correctness refinement:** web-ifc's helper returns either instance-level definitions or type-level definitions depending on the `includeTypeProperties` / `includeTypeMaterials` flag; it does not combine them in one call. The adapter now explicitly requests both sets and merges them, avoiding loss of instance properties/materials when type inheritance is enabled.


**BV-BIM-IFC-006 import-boundary hardening:** exposed opt-in geometry extraction through the application use case and added validation for asset-to-element identity, unique keys, mesh handles, 4x4 finite transforms, vertex/index buffer shape and index bounds, and element-to-asset references. Geometry remains optional and is never silently requested for metadata-only imports.


**BV-BIM-IFC-007 viewer geometry bridge:** added a Three.js conversion boundary for imported IFC mesh pieces. It separates web-ifc interleaved position/normal tuples, applies the per-placement column-major transform, computes bounds, and retains GlobalId, asset key, express ID, IFC geometry type and source color in geometry metadata. Each piece remains independently disposable. This is a tested rendering adapter only; the demo Viewer3D is not yet wired to imported model state and real IFC fixture validation remains pending.


**BV-BIM-MKT review persistence prototype:** extended the local BIM product assignment adapter to implement the review repository port. Assignment state and audit events now share one versioned storage document; a review validates the expected `proposed` state, checks assignment/audit identity consistency, rejects duplicate audit IDs, and persists the transition plus audit event in one storage write. Legacy assignment-only documents remain readable and are upgraded on write. This is a local prototype only: browser localStorage does not provide cross-tab/database transaction guarantees, server-side authorization or durable production audit storage.

**BV-MKT catalogue foundation:** introduced immutable product specification snapshot contracts and a provider-neutral repository port. A snapshot binds a product identity and catalogue version to captured technical attributes, source publisher/reference, and individually checksummed evidence documents with issuer, issue/expiry dates and explicit verification state. Domain tests cover identity mismatch, evidence provenance, checksum, duplicate evidence IDs and date/verification invariants. This is a domain/port foundation only: no supplier feed ingestion, document storage, cryptographic verification service or production immutable persistence is claimed.

**BV-BIM-MKT trusted catalogue resolution:** added a local immutable snapshot repository and an application use case that resolves catalogue version/snapshot IDs from the repository instead of accepting them from the proposal caller. Proposal creation now requires an approved BIM requirement, an exact product match against the trusted snapshot, a non-future snapshot timestamp and a current verified technical datasheet. The local adapter rejects duplicate snapshot IDs and duplicate product/version pairs and returns detached copies. This remains a local prototype; evidence authenticity, durable storage and supplier feed ingestion are not implemented.


**BV-BIM-MKT approved-assignment RFQ gate:** added an application use case that builds an unsent supplier RFQ only from approved BIM product assignments. At RFQ preparation it reloads the scoped BIM requirements, exact immutable catalogue snapshot, current verified technical datasheet, current product, exact offer and verified supplier; it rejects changed quantities/specifications, changed commercial terms, expired/out-of-stock offers, mixed model revisions and duplicate requirements. A changed offer requires a new proposal/review rather than silently repricing an approved assignment. This is still a draft-generation use case: RFQ persistence, supplier dispatch, order placement and transactional production authorization are not implemented.


**BV-MKT RFQ draft persistence prototype:** introduced a provider-neutral procurement-request repository port and local adapter for immutable, unsent RFQ draft records. The adapter validates owner/project/supplier/currency scope, unique requirement and line identities, IFC element references, quantities and safe-integer prices; duplicate request IDs cannot overwrite existing drafts, and reads return detached copies. The approved-assignment RFQ use case now persists the validated draft through this port. This remains browser-local prototype storage, not production transactional persistence or supplier dispatch.


**BV-MKT supplier quote assessment foundation:** introduced a supplier quote contract carrying RFQ and supplier identity, source reference, issue/receipt/expiry timestamps, currency, exact RFQ line references, product, quantity, unit, unit price, tax terms and lead time. A deterministic assessment compares responses only against a sent-RFQ snapshot. Supplier/RFQ/currency mismatch, expired quotes, substitutions, quantity/unit deviations and missing/unknown lines are hard blockers; price changes require human review. The domain operation does not dispatch RFQs, accept/award quotes, create orders or perform payments. Durable quote intake, audit persistence and authorized commercial transitions remain outstanding.

**BV-MKT supplier quote intake boundary:** added an application use case that requires project-scoped authorization, resolves the sent RFQ from a trusted repository, assesses the supplier response and delegates atomic/idempotent persistence to a durable repository port. The repository implementation is intentionally not replaced with browser-local storage; production persistence and audited supplier-channel integrations remain required.

**BV-MKT RFQ dispatch boundary:** added an explicitly authorized application use case that loads an owner/project-scoped unsent RFQ draft, resolves a verified active supplier delivery route, and enqueues an immutable RFQ snapshot through a transactional-outbox port with an idempotency key. Queue acceptance is deliberately distinct from actual supplier delivery. Provider workers, receipts, retries, dead-letter handling and the persisted sent-RFQ transition are not yet implemented; no supplier was contacted by this change.

**BV-MKT delivery worker boundary:** introduced leased outbox job contracts and a worker orchestration use case. It claims due work with a lease, selects a provider by the verified route channel, sends the immutable RFQ snapshot with a stable idempotency key, validates provider receipts, and records delivered/retryable/permanent outcomes through compare-and-set repository operations. A remote provider must honor idempotency because a worker can crash after remote acceptance. No concrete email/EDI/portal provider, durable worker repository or real supplier delivery is connected yet.


## Marketplace integration audit — 2026-12-19

- Confirmed the marketplace is the existing `market` section rendered by `CenterZone` and launched through the current left mini-app navigation; no second marketplace UI was introduced.
- Found that the existing `MarketplaceContent` still used a hard-coded sample product array, local component-only cart state, and simulated supplier listing/order completion. These were not connected to the shared market repository port or supplier quote/procurement workflows.
- Removed the simulated catalogue, fake prices, local-only cart/order completion and fake supplier product submission from the existing marketplace screen. The screen now states clearly that the production catalogue source is not connected and does not present sample commercial data as live offers.
- Existing market domain models, validation, matching, BIM assignments and procurement use cases remain application/domain layers; they are not yet wired to a production catalogue API or persistence adapter. The localStorage market repository remains a test/development adapter only.
- Next required work: define and implement the production market data gateway in the existing application composition, connect the existing marketplace screen to it, and use the same service from BIM/estimate/СтройМакс. No duplicate product store or second marketplace app is permitted.


## Shared market API boundary — 2026-12-19

- Added `HttpConstructionMarketRepository`, implementing the existing `ConstructionMarketRepository` port against a documented same-origin `/api/v1/market` contract. It sends authenticated same-origin requests, disables caching for commercial data, encodes identifiers, and surfaces API failures without local fallback.
- Added adapter tests for search, offer lookup, tenant identity handling, missing products, API failures and requirement writes.
- Added `docs/BUILDVERSE_MARKET_API_CONTRACT.md` with endpoint, security, tenancy, commercial provenance and error-response requirements.
- This is a client transport boundary and API contract, not a live backend. The repository currently has no verified server routes or durable production market database; the adapter cannot return real data until those server components are implemented and deployed.
