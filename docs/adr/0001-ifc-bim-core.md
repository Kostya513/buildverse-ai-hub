# ADR-0001: IFC-first BIM core

- Status: accepted as an implementation direction; dependency selection remains subject to a runnable compatibility spike.
- Date: 2026-12-18.

## Context

The current `Viewer3D.tsx` renders hard-coded Three.js geometry and hard-coded object properties. It is not a BIM model viewer. The previous export modal serialized a mock JSON object with `.ifc`, `.rvt` or `.dwg` extensions; that implementation has been removed. BUILDVERSE must not present placeholder geometry or mislabeled files as interoperable BIM.

The canonical data source must be an imported, revisioned openBIM model. The IFC standard is vendor-neutral and describes object identity, semantics, properties and relationships across the built-asset lifecycle. The current published IFC baseline is IFC 4.3.2.0 (ISO 16739-1:2024); IFC 2x3 and IFC 4 remain relevant for legacy exchange.

## Decision

1. **Canonical exchange source:** preserve original IFC bytes and document-revision provenance. Do not treat a viewer cache or converted mesh as the canonical source.
2. **Target schema:** design the domain to carry the exact declared schema identifier and support IFC 2x3, IFC 4 and IFC 4.3 as explicit compatibility targets. Actual support is verified per importer release and test fixture, not assumed from the file extension.
3. **Parser candidate:** evaluate `web-ifc` (That Open) as the first parser spike. It exposes JavaScript/TypeScript APIs and WebAssembly, supports IFC parsing and geometry/property extraction, and its upstream source indicates IFC4X3_ADD2 schema support. Pin a published version only after browser/WASM bundling, worker behavior, license and representative-file tests pass.
4. **Viewer/performance candidate:** evaluate That Open Fragments as a derived, schema-agnostic binary rendering/cache format. It is not the authoritative source and must retain mapping to IFC GlobalIds and source model revision. The current React Three Fiber viewer can be replaced or integrated after the import spike; do not adopt the entire UI framework without a separate evaluation.
5. **Domain separation:** define provider-neutral BIM entities and an `IfcParser` application port before binding the application to a concrete parser library.
6. **Revision integrity:** every import references a project, source CDE document and immutable source document revision, checksum, schema identifier, importer name/version and validation report. Re-imports create new model revisions; they never overwrite history.
7. **Element identity:** preserve IFC `GlobalId`, IFC class, spatial containment, property sets, quantities, material associations and relationships. Never identify an element by display name or array index.
8. **Honest capabilities:** no IFC/RVT/DWG export is advertised until a real format-valid exporter and round-trip/validation tests exist. Revit-native RVT and DWG generation are separate integration capabilities, not implied by IFC parsing.

## Import pipeline

1. Validate file presence, size, extension/MIME as hints only, and inspect IFC header/schema from bytes.
2. Store the immutable source file as a CDE document revision and calculate a checksum.
3. Create a BIM model revision in `queued` state with importer and schema provenance.
4. Parse in a worker or server-side job; report progress and cancellation.
5. Extract spatial structure, elements, GlobalIds, types, properties, quantities, materials and relationships.
6. Validate duplicate/malformed GlobalIds, unresolved references, unsupported entities, units, schema and geometry failures.
7. Persist canonical element records and a validation report; optionally create a derived Fragments cache.
8. Mark the revision `ready`, `ready_with_warnings` or `failed`. Preserve diagnostics and allow retry without overwriting the source.
9. Viewer selection resolves to `(modelRevisionId, GlobalId)`, and can navigate to linked documents, issues, quantities and future cost/schedule records.

## Non-goals of the first slice

- Rebuilding Revit, Archicad, Tekla or other authoring tools.
- Claiming full IFC conformance based on one successful sample file.
- Generating valid RVT or DWG from IFC.
- Using a proprietary viewer cache as the only stored model.
- Treating demo geometry as a BIM model.

## Acceptance gates for the parser spike

- Browser production build loads the pinned WASM asset locally; no runtime dependency on an unpinned CDN URL.
- Import at least one openly licensed IFC 2x3, IFC 4 and IFC 4.3 fixture; record unsupported classes and known losses.
- Extract stable GlobalIds, spatial hierarchy, property sets, quantities, material references and geometry.
- Close parser models and release worker/geometry resources; test cancellation and malformed input.
- Compare extracted element counts and selected properties against known fixture expectations.
- Verify dependency license and exact published package version before adding it to the application lockfile.

## References

- buildingSMART IFC standard and current release: https://www.buildingsmart.org/standards/bsi-standards/industry-foundation-classes/
- Official IFC 4.3.2.0 documentation: https://standards.buildingsmart.org/IFC/RELEASE/IFC4_3/
- web-ifc API and package: https://thatopen.github.io/engine_web-ifc/docs/ and https://www.npmjs.com/package/web-ifc
- That Open IFC loader and Fragments pipeline: https://docs.thatopen.com/Tutorials/Components/Core/IfcLoader and https://docs.thatopen.com/Tutorials/Components/Core/FragmentsManager
