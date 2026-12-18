

## 16. BIM quantity takeoff to procurement requirements (2026-12-18)

- `src/domain/bim/BimQuantityTakeoff.ts`: rule-driven extraction from parsed IFC element quantities/properties into draft `BimMaterialRequirement` records with evidence and structured issues.
- `src/domain/bim/BimQuantityTakeoff.test.ts`: extraction, absent/ambiguous quantities, unit mismatch, missing properties, ambiguous rules, unknown IFC type and revision checks.
- `src/application/use-cases/GenerateBimProcurementTakeoff.ts`: orchestration that persists generated draft requirements via `ConstructionMarketRepository` and separately reports persistence failures.
- `src/application/use-cases/GenerateBimProcurementTakeoff.test.ts`: persistence and failure reporting tests.
- The takeoff consumes already parsed `BimElement` records. A production IFC parser/import pipeline, rule administration UI, geometry-based quantities, approval and commercial total calculations are not yet present.
