

## 15. Local market adapter and RFQ draft domain (2026-12-18)

- `src/infrastructure/local/LocalConstructionMarketRepository.ts`: local browser/in-memory adapter with explicit supplier/product/offer upsert methods, catalog search, regional offer/supplier lookup, offer provenance checks, known catalog-reference checks and scoped BIM requirement persistence.
- `src/infrastructure/local/LocalConstructionMarketRepository.test.ts`: persistence/reopen, ingestion validation, owner/project/model-revision scoping and duplicate requirement tests.
- `src/domain/market/ProcurementRequest.ts`: pure draft-only RFQ creation from approved BIM requirements and compatible verified market matches; requires one supplier and currency and rechecks offer validity/availability.
- `src/domain/market/ProcurementRequest.test.ts`: RFQ guardrails for approval state, compatibility, identity consistency, scope mixing and offer freshness.
- No live supplier feed, network request, outbound RFQ, purchase order, payment, award or automatic BIM mutation is implemented. Local storage is not a security boundary.
