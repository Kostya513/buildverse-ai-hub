

## 18. IFC import orchestration (2026-12-18)

- `src/application/use-cases/ImportIfcModel.ts`: parser-independent import boundary with header preflight, injected SHA-256 checksum provider, cancellation, parser provenance/schema checks and identity/reference validation.
- `src/application/use-cases/ImportIfcModel.test.ts`: valid import orchestration, unsupported schema, checksum, schema mismatch, parser provenance, GlobalId/revision integrity, spatial-root integrity and cancellation tests.
- No concrete parser, storage adapter or real IFC fixture is included in this slice.
