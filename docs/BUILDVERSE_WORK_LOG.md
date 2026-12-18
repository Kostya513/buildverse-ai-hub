

## 2026-12-18 — Local construction market and RFQ draft foundation

- Added `LocalConstructionMarketRepository` with explicit supplier/product/offer ingestion methods, browser-local persistence and a memory fallback. This is a local adapter; no live supplier feeds or external prices are implied.
- Catalog ingestion validates supplier identity/country, product essentials, offer provenance/freshness/commercial fields and references to known local supplier/product records.
- Added catalog search, region-scoped supplier/offer discovery, deterministic offer ordering and owner/project/model-revision scoped BIM requirement persistence. Duplicate requirement rows for the same BIM element/category/revision are rejected.
- Added `ProcurementRequest` domain draft generation. It accepts only approved BIM requirements and fully compatible matches from a verified supplier, requires one supplier/currency and current in-stock offers, and preserves BIM GlobalId, model revision, offer and price references.
- The RFQ domain object is draft-only. There is deliberately no send, award, purchase, payment or model-mutation operation.
- Automated tests cover adapter persistence/reopen, catalog ingestion and validation, scope isolation, duplicate requirements and RFQ draft guardrails.
- CI for the resulting commit must pass before this slice is considered verified. Browser local storage remains a prototype persistence boundary, not multi-user authorization or production procurement infrastructure.
