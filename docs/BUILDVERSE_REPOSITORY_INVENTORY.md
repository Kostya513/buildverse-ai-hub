

## 17. IFC import preflight (2026-12-18)

- `src/domain/bim/IfcHeader.ts`: bounded STEP header inspection, FILE_SCHEMA extraction and explicit IFC2X3/IFC4/IFC4X3/unsupported classification. This is not a full parser or schema validator.
- `src/domain/bim/IfcHeader.test.ts`: valid schema-family, malformed input, truncated header, unsupported schema and scan-bound tests.
