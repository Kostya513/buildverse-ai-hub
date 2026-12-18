# BUILDVERSE — Repository Inventory

**Working branch:** `buildverse/architecture-foundation`  
**Reviewed:** 2026-12-18  
**Purpose:** distinguish existing implementation from planned/production capabilities.

## Application foundation
- `src/`: React/TypeScript application.
- `src/components/buildverse/`: BUILDVERSE product UI, including the current 3D viewer surface.
- `src/domain/`: domain entities, invariants and domain-level tests.
- `src/application/`: use cases, orchestration and provider-neutral ports.
- `src/infrastructure/`: adapters and local prototypes.
- `docs/`: architecture decisions, implementation plan and repository inventory.
- `package.json`: Vite, React, TypeScript, Three.js and application dependencies; verify the lockfile before dependency changes.

## BIM and IFC
- `src/domain/bim/BimModel.ts`: BIM model/revision/element contracts and IFC GlobalId validation.
- `src/domain/bim/IfcHeader.ts`: STEP/IFC header preflight and schema-family classification.
- `src/domain/bim/BimQuantityTakeoff.ts`: quantity takeoff domain contracts.
- `src/application/ports/IfcParser.ts`: provider-neutral parser contract and optional geometry asset buffers.
- `src/application/use-cases/ImportIfcModel.ts`: import preflight, checksum, parser orchestration, cancellation and result validation.
- `src/infrastructure/bim/WebIfcParserAdapter.ts`: injected structural web-ifc adapter; package installation and production wiring remain outstanding.
- `src/infrastructure/bim/IfcGeometryBuffer.ts`: Three.js geometry conversion and disposal boundary.
- `src/components/buildverse/Viewer3D.tsx`: current viewer surface; still requires wiring to imported IFC model state and removal of demo-only assumptions.
- `docs/adr/0001-ifc-bim-core.md`: IFC-first architecture decision.

## Construction market and procurement
- `src/domain/market/ConstructionMarket.ts`: supplier, product, offer and BIM requirement contracts plus validation.
- `src/domain/market/MarketMatching.ts`: deterministic matching and explicit review/blocker states.
- `src/domain/market/ProcurementRequest.ts`: draft procurement/RFQ domain types and guarded draft generation.
- `src/application/ports/ConstructionMarketRepository.ts`: provider-neutral market repository contract.
- `src/infrastructure/local/LocalConstructionMarketRepository.ts`: local prototype adapter; not a live supplier network.
- `src/application/market/BimTakeoff.ts`: BIM takeoff to material requirements.
- `src/application/use-cases/GenerateBimProcurementTakeoff.ts`: takeoff use case.
- `src/application/market/CreateRfqDraft.ts`: application-level RFQ draft flow; drafts only, no dispatch or purchase.

## Test coverage present in the working branch
- Domain and adapter unit tests cover IFC GlobalId rules, IFC header preflight, import orchestration, hostile byte mutation, market offer validation, deterministic matching, local repository isolation, RFQ draft guardrails and geometry conversion.
- These tests use injected/fake APIs for some boundaries. They do not replace integration tests against the pinned parser package and representative real IFC fixtures.

## Important boundaries and gaps
1. The IFC parser is an injected adapter contract; do not describe the package as installed or production-wired until package manifest and lockfile prove it.
2. The geometry bridge converts extracted mesh buffers but is not yet a complete interactive BIM viewer.
3. No canonical IFC source-file persistence/CDE revision store has been completed in this slice.
4. The local construction market repository is a prototype, not a real supplier feed or transactional marketplace.
5. RFQ generation is draft-only. No external quote request, purchase order, payment or contract award is performed.
6. No versioned BIM-element-to-catalogue-product assignment workflow has yet been completed.
7. No production agent orchestration, self-learning pipeline, engineering approval engine or automated regulatory certification is established by these modules.
8. Supabase is excluded from the active architecture and must not be reintroduced without an explicit new decision.

## Verification discipline
- Read the exact branch head before every write.
- Commit only through Git Data API and update only `buildverse/architecture-foundation` with an expected-head lease.
- Verify `main` remains unchanged after each write.
- Record CI as passed only when the corresponding run is completed with conclusion `success`.


## BIM-to-catalogue assignment domain (added 2026-12-18)
- `src/domain/bim/BimProductAssignment.ts`: versioned relation from model revision + IFC GlobalId to a real catalogue product, pinned catalogue version and technical specification snapshot reference. Multiple records may refer to one element to represent assemblies/layers.
- `src/domain/bim/BimProductAssignment.test.ts`: tests identity, required catalogue references, positive quantities and approval/rejection invariants.
- This is a domain contract only: no persistence adapter, product snapshot resolver, UI, approval workflow or automatic recalculation is implemented yet.


## BIM-to-market assignment proposal (added 2026-12-18)
- `src/domain/bim/BimProductAssignment.ts`: assignment factory accepts only a fully compatible `MarketMatch`; binds the BIM requirement/GlobalId to product, catalogue version, specification snapshot, supplier and offer IDs, and captures price/currency/tax/validity snapshot.
- `src/domain/bim/BimProductAssignment.test.ts`: verifies successful proposal creation, rejection of review-required matches, requirement identity binding and commercial value validation.
- Catalogue version and specification snapshot identifiers are currently explicit inputs; a trusted catalogue snapshot resolver and persistence/approval workflow are still required.
