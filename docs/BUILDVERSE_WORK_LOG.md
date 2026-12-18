

## 2026-12-18 — Rule-driven BIM Quantity Takeoff

- Added `src/domain/bim/BimQuantityTakeoff.ts`: deterministic IFC element-to-procurement requirement extraction driven by explicit, versioned-in-code rules for IFC type, product category, exact quantity name, exact unit and optional technical property mappings.
- Takeoff reads only quantities and properties already present in the parsed BIM element. It does not infer material categories, calculate missing geometry, silently convert units or fabricate quantities.
- Every accepted requirement is draft-only and tied to owner, project, model revision and IFC GlobalId. Evidence records the IFC quantity name/value/unit and source property names.
- Missing/ambiguous quantities, mismatched units, duplicate rules, missing properties, unknown IFC types and revision mismatches produce structured issues and do not create procurement requirements.
- Added tests for successful extraction, missing and ambiguous quantities, unit mismatch, missing properties, ambiguous rules, unknown types and model revision isolation.
- This is the domain takeoff engine. It does not yet include a real IFC parser/import UI, geometry-based quantity calculation, approval workflow or automatic saving into the market repository.
