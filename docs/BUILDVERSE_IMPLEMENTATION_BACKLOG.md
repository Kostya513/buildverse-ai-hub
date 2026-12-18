

**BV-BIM-IFC-002 progress (2026-12-18):** Added `importIfcModel` orchestration and tests. It preflights schema, requires SHA-256 source provenance, delegates to the provider-neutral `IfcParser`, verifies parser/schema/revision identity, validates unique GlobalIds and spatial-root references, and propagates cancellation/progress. Concrete web-ifc adapter, canonical file storage, revision persistence and real fixture integration remain open.
