

**BV-BIM-IFC-001 progress (2026-12-18):** Added bounded STEP/IFC header inspection and schema-family compatibility gate in `src/domain/bim/IfcHeader.ts`, with tests for IFC2X3, IFC4, IFC4X3, malformed/truncated headers and unknown schema identifiers. This is preflight validation only; parser integration, semantic extraction, geometry, worker execution and persistence are still outstanding.
