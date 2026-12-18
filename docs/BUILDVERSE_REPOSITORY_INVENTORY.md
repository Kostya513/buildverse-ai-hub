# BUILDVERSE — Repository Inventory

**Working branch:** `buildverse/architecture-foundation`  
**Reviewed:** 2026-12-19  
**Purpose:** distinguish existing implementation from planned/production capabilities.

## Application foundation
- `src/`: React/TypeScript application.
- `src/components/buildverse/`: BUILDVERSE product UI, including current 3D viewer surface.
- `src/domain/`: domain entities, invariants and domain-level tests.
- `src/application/`: use cases, orchestration and provider-neutral ports.
- `src/infrastructure/`: adapters and local prototypes.
- `docs/`: architecture decisions, implementation plan and repository inventory.
- Supabase is excluded from the active architecture.

## BIM and IFC
- `src/domain/bim/BimModel.ts`: model/revision/element contracts and IFC GlobalId validation.
- `src/domain/bim/IfcHeader.ts`: STEP/IFC header preflight and schema-family classification.
- `src/domain/bim/BimQuantityTakeoff.ts`: quantity takeoff contracts.
- `src/application/ports/IfcParser.ts`: parser contract and optional geometry buffers.
- `src/application/use-cases/ImportIfcModel.ts`: preflight, checksum, parser orchestration, cancellation and result validation.
- `src/infrastructure/bim/WebIfcParserAdapter.ts`: injected structural adapter; package installation and production wiring remain outstanding.
- `src/infrastructure/bim/IfcGeometryBuffer.ts`: Three.js geometry conversion/disposal boundary.
- `src/components/buildverse/Viewer3D.tsx`: demo viewer surface; not yet wired to imported IFC state.
- `docs/adr/0001-ifc-bim-core.md`: IFC-first architecture decision.

## Construction market and procurement
- `src/domain/market/ConstructionMarket.ts`: supplier, product, offer and BIM requirement contracts.
- `src/domain/market/MarketMatching.ts`: deterministic matching with explicit blockers/review states.
- `src/domain/market/ProcurementRequest.ts`: procurement/RFQ draft types and guarded draft generation.
- `src/application/ports/ConstructionMarketRepository.ts`: provider-neutral market repository.
- `src/infrastructure/local/LocalConstructionMarketRepository.ts`: local prototype; not a live supplier network.
- `src/application/market/BimTakeoff.ts` and `src/application/use-cases/GenerateBimProcurementTakeoff.ts`: BIM takeoff flow.
- `src/application/market/CreateRfqDraft.ts`: RFQ draft only; no external dispatch or purchase.

## BIM-to-market assignments
- `src/domain/bim/BimProductAssignment.ts`: market-backed relation from model revision + IFC GlobalId to product, catalogue/specification snapshot references, supplier and offer; preserves commercial terms.
- `src/application/ports/BimProductAssignmentRepository.ts`: persistence boundary for assignment records.
- `src/infrastructure/local/LocalBimProductAssignmentRepository.ts`: local prototype with scoped reads, validation, duplicate-ID protection and detached copies.
- `src/infrastructure/local/LocalBimProductAssignmentRepository.test.ts`: persistence, scope isolation, immutability and multi-assignment tests.
- The repository creates immutable records only. Approval/rejection, authorization, audit, trusted catalogue snapshot resolution and production transactions are not implemented.

## Test coverage and limitations
- Unit tests cover IFC GlobalId/header/import orchestration, byte ownership, market offer validation/matching, local market persistence, RFQ draft guardrails, assignment creation/persistence and geometry conversion.
- Some IFC adapter tests use injected fake APIs. They do not replace integration tests against a pinned parser package and representative real IFC fixtures.
- No canonical IFC source-file persistence/CDE revision store is complete.
- The geometry bridge is not a complete interactive BIM viewer.
- The local market and assignment repositories are prototypes, not production multi-tenant databases.
- No production agent orchestration, engineering approval engine or automated regulatory certification is established.

## Verification discipline
- Read exact branch head before every write.
- Commit through Git Data API and update only `buildverse/architecture-foundation` with expected-head lease.
- Verify `main` remains unchanged after each write.
- Record CI as passed only when the corresponding run is completed with conclusion `success`.
