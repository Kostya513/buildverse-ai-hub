# BUILDVERSE — Repository Inventory

**Working branch:** `buildverse/architecture-foundation`  
**Reviewed:** 2026-12-19

## Structure
- `src/domain/`: domain models and invariants.
- `src/application/`: use cases and provider-neutral ports.
- `src/infrastructure/`: adapters and local prototypes.
- `src/components/buildverse/`: product UI, including demo-only Viewer3D.
- `docs/`: architecture decisions, backlog and inventory.
- Supabase is excluded from active architecture.

## BIM/IFC
- `src/domain/bim/BimModel.ts`: model/revision/element and GlobalId contracts.
- `src/domain/bim/IfcHeader.ts`: STEP/IFC header preflight.
- `src/application/ports/IfcParser.ts`: parser contract and optional geometry buffers.
- `src/application/use-cases/ImportIfcModel.ts`: checksum, preflight, parser orchestration, cancellation and validation.
- `src/infrastructure/bim/WebIfcParserAdapter.ts`: injected structural adapter; package install and production wiring outstanding.
- `src/infrastructure/bim/IfcGeometryBuffer.ts`: Three.js geometry conversion/disposal.
- `src/components/buildverse/Viewer3D.tsx`: demo geometry only; not connected to imported IFC state.

## Market and procurement
- `src/domain/market/ConstructionMarket.ts`: supplier/product/offer/requirement contracts.
- `src/domain/market/CatalogueSnapshot.ts`: immutable product specification snapshot, source provenance and evidence validation.
- `src/application/ports/ProductCatalogueSnapshotRepository.ts`: immutable snapshot repository port.
- `src/infrastructure/local/LocalProductCatalogueSnapshotRepository.ts`: local prototype; rejects snapshot ID and product/version overwrites, returns detached copies.
- `src/application/use-cases/ProposeBimProductAssignment.ts`: resolves catalogue version/snapshot ID from repository and requires exact product match plus current verified datasheet.
- `src/application/use-cases/ProposeBimProductAssignment.test.ts`, `src/infrastructure/local/LocalProductCatalogueSnapshotRepository.test.ts`: proposal and persistence guardrail tests.
- `src/domain/market/MarketMatching.ts`: deterministic matching and explicit review/blocker states.
- `src/infrastructure/local/LocalConstructionMarketRepository.ts`: local market prototype; no live feeds.
- `src/application/market/BimTakeoff.ts`, `src/application/use-cases/GenerateBimProcurementTakeoff.ts`: takeoff to draft requirements.
- `src/application/market/CreateRfqDraft.ts`: pure supplier-specific RFQ draft builder; no external dispatch.
- `src/application/use-cases/CreateRfqDraftFromApprovedAssignments.ts`: gates RFQ draft creation on approved BIM assignments, revalidates exact catalogue snapshot/evidence, product, supplier and commercial offer state, then persists through the procurement-request port.
- `src/application/ports/ProcurementRequestRepository.ts`: provider-neutral repository contract for unsent RFQ drafts.
- `src/infrastructure/local/LocalProcurementRequestRepository.ts`: local immutable draft persistence prototype with scope checks, validation and duplicate-ID protection.
- `src/infrastructure/local/LocalProcurementRequestRepository.test.ts`: local persistence, scope, immutability and draft guardrail tests.
- `src/application/use-cases/CreateRfqDraftFromApprovedAssignments.test.ts`: tests approval gating, requirement consistency, changed offer terms, stale evidence and missing supplier/product/offer.

## BIM-to-market assignment lifecycle
- `src/domain/bim/BimProductAssignment.ts`: versioned BIM GlobalId-to-product/offer/supplier relation and commercial snapshot.
- `src/application/ports/BimProductAssignmentRepository.ts`: assignment persistence port.
- `src/infrastructure/local/LocalBimProductAssignmentRepository.ts`: scoped local prototype implementing assignment and review ports; stores state plus audit events in one document and guards stale review transitions. Not a cross-tab/database transaction.
- `src/application/ports/BimProductAssignmentReviewRepository.ts`: atomic compare-and-set + audit append contract.
- `src/application/use-cases/ReviewBimProductAssignment.ts`: permission-checked approve/reject use case; requires audit-aware repository implementation.
- Review authorization is injected. No production identity provider, role model or transactional review adapter is implemented.
- Proposal use case resolves catalogue version and specification snapshot ID from the repository; local prototype only, production trusted ingestion and durable immutable storage remain outstanding.

## Limitations
- IFC adapter tests with fake APIs do not replace integration tests against pinned web-ifc and representative real IFC fixtures.
- Canonical IFC source persistence/CDE, live supplier catalogues, server-side multi-tenant persistence and transactional approval are not complete.
- Viewer3D is not a production BIM viewer.
- No production СтройМакс orchestration or automated engineering/regulatory approval is established.
