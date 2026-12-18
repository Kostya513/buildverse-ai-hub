

**BV-MKT-001 / BV-MKT-002 progress (2026-12-18):** `src/infrastructure/local/LocalConstructionMarketRepository.ts` adds a local catalog/offer adapter with explicit upsert entry points, provenance validation, supplier/product reference checks, product search, regional offer lookup and persistence. It is not connected to supplier APIs and does not manufacture market data.

**BV-MKT-005 initial domain slice (2026-12-18):** `src/domain/market/ProcurementRequest.ts` creates supplier-specific RFQ drafts only from approved BIM requirements and compatible, verified, current, in-stock market matches. It has no outbound send/order capability. Supplier response management, approval records, audit service, order lifecycle, delivery reconciliation and cost/as-built feedback remain open.
