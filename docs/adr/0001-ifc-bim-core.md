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


## Extended technology strategy for BUILDVERSE

The BIM core is designed as a composable, open-standards platform. Technology is selected by capability and verified against real project files; no single library is assumed to solve authoring, validation, coordination, rendering, storage and lifecycle workflows.

### Standards and semantic interoperability

- **IFC:** IFC 4.3.2.0 is the forward target; IFC 2x3 and IFC 4 are explicit compatibility targets. Preserve source schema and unsupported-entity diagnostics.
- **IDS:** use buildingSMART Information Delivery Specification to express machine-checkable information requirements and validate required properties/classifications at exchange gates.
- **BCF:** use BIM Collaboration Format for issues, viewpoints, camera states, element references and coordination between authoring tools and BUILDVERSE.
- **bSDD:** evaluate buildingSMART Data Dictionary for controlled classifications, property definitions, units and multilingual terminology. Cache/version dictionary references rather than making runtime availability a hard dependency.
- **openCDE:** design integration boundaries around openCDE Documents, BCF and Foundation API concepts so CDE interoperability does not depend on one vendor.
- **Units and geometry:** preserve IFC units, placements, georeferencing, coordinate reference systems and precision. Never silently flatten engineering coordinates into arbitrary viewer-local coordinates.

### Runtime and processing candidates

| Capability | Primary candidate | Alternative / boundary |
|---|---|---|
| IFC parsing and semantic extraction | `web-ifc` via a provider-neutral `IfcParser` adapter | Evaluate server-side native parsers for large/complex jobs; package version, MPL-2.0 obligations and WASM deployment must be reviewed before adoption. |
| Web BIM rendering and progressive model cache | That Open Fragments + That Open Components | Keep the source IFC canonical. Benchmark xeokit/XKT for very large models and point-cloud workflows; check SDK and distribution licensing carefully (some viewer distributions are AGPL/commercial). |
| Geometry and scene foundation | Existing Three.js ecosystem where it remains useful | Avoid maintaining a bespoke BIM rendering engine unless measured requirements demand it. |
| Model exchange and lightweight visualization | IFC as source; GLB/glTF as derived visualization artifacts | Derived formats must retain GlobalId/revision mappings and must never be presented as editable IFC. |
| Point clouds and reality capture | LAS/LAZ ingestion and streaming; evaluate COPC for cloud-optimized point-cloud delivery | Separate point-cloud registration/processing from browser display; support scan-to-BIM alignment as a later workflow. |
| GIS and geospatial context | GeoJSON/OGC APIs and CityJSON/3D Tiles where appropriate | Preserve CRS and georeferencing; evaluate GIS provider integrations independently from BIM semantics. |
| Coordination and issue exchange | BCF topics/viewpoints plus rule-based clash detection | Clash rules must be explainable, reproducible and traceable to model revisions. |
| Information validation | IDS rules, IFC schema validation, project-specific rule packs | Validation reports are versioned artifacts, not transient UI messages. |

### Product capabilities to build on top of the core

1. **Federated models:** combine architectural, structural, MEP, site/civil and specialist models without destroying their source identities or discipline provenance.
2. **Model comparison:** compare immutable revisions by GlobalId, geometry, property values, classification and relationships; distinguish additions, removals and modifications.
3. **Spatial and element intelligence:** spatial tree, classification, property/quantity tables, material takeoffs, filters, saved selections and cross-links to CDE documents.
4. **Coordination:** BCF issue creation, assignment, status lifecycle, viewpoints, clash candidates and traceable resolution against exact model revisions.
5. **4D/5D links:** associate elements and quantities with schedule activities, cost items, procurement packages and construction progress. Keep schedule/cost systems as separate domain services linked by stable identifiers.
6. **Reality capture and digital twin:** connect point clouds, geospatial context, site observations, sensor/IoT streams and as-built records without conflating observed data with design intent.
7. **Lifecycle information:** connect commissioning, asset registers, maintenance, warranties and operation records to persistent element identities and the building's digital passport.
8. **AI interface:** let СтройМакс query structured BIM data, explain validation/clash results, draft BCF issues and orchestrate approved tools. Every action must be permission-checked, schema-validated, auditable and confirmable where it changes project data. The LLM is not the source of truth and must not invent model properties or silently rewrite IFC.

### Scalability and security architecture

- Keep parsing, geometry conversion, validation, indexing and heavy analysis off the UI thread: use Web Workers for browser-local tasks and a replaceable job/worker service boundary for future server execution.
- Store original files, normalized semantic records, spatial indexes, derived geometry and thumbnails as distinct artifacts with checksums and revision provenance.
- Use progressive loading, level-of-detail, instancing, spatial partitioning and server-side tiling when benchmarks justify them. Define performance budgets using real representative models, not synthetic demo geometry alone.
- Keep provider-specific SDKs behind application ports. A viewer/cache migration must not require rewriting the domain model or losing source data.
- Enforce tenant/project/role authorization on the server before any shared deployment. Browser owner IDs and IndexedDB scoping are convenience boundaries, not security controls.
- Plan for encryption in transit/at rest, signed download URLs, audit trails, retention/deletion policies, malware scanning, backup/restore and data residency before production CDE claims.
- Review every dependency's license, transitive dependencies, maintenance health, security advisories, bundle size, WASM compatibility and commercial redistribution terms before adoption.

### Technology adoption gates

A candidate is adopted only after:
1. a small runnable spike in this repository and the production Vite build;
2. fixture-based tests covering supported IFC schemas and known edge cases;
3. a benchmark with small, medium and large representative models, recording parse time, memory, first-visible time and interaction performance;
4. verified licensing and dependency provenance;
5. documented failure modes, cancellation, cleanup, observability and upgrade path;
6. a fallback or migration strategy that preserves original IFC and revision identity.

The immediate implementation order remains: validate parser/WASM feasibility; import and test real IFC fixtures; extract complete semantic/spatial data and geometry; persist revision-linked BIM records; establish a real viewer pipeline; then add IDS/BCF, federated coordination, model comparison, GIS/point clouds and 4D/5D links. This is a staged delivery plan, not a claim that these capabilities already exist.
