

**BV-BIM-TAKEOFF progress (2026-12-18):** Domain extraction and application orchestration are implemented in `src/domain/bim/BimQuantityTakeoff.ts` and `src/application/use-cases/GenerateBimProcurementTakeoff.ts`. Explicit rules map IFC types to categories, exact IFC quantity names/units and selected IFC properties; generated requirements remain drafts, are persisted through the market repository, and retain source evidence. Missing/ambiguous data is reported, not estimated. Real IFC parsing, UI rule configuration, geometric calculations, human approval and cost aggregation remain open.
