> **Inventory update (18.12.2026):** this inventory was originally created while the repository still contained Supabase. The current branch has since removed its SDK, client, generated types, configuration, migrations and environment files. The app is being migrated to local-demo adapters; absence of a remote backend is intentional at this stage.

# BUILDVERSE — repository inventory and evidence register

**Review date:** 2026-12-18  
**Repository:** `Kostya513/buildverse-ai-hub`  
**Branch:** `buildverse/architecture-foundation`  
**Purpose:** track what has actually been inspected, what the code currently proves, and what remains to be traced. This is a working register, not a claim that every file has already been audited.

## 1. Repository baseline

- Primary static audit recorded 143 repository tree objects.
- Application is a Vite/React/TypeScript frontend. Supabase has been removed from the current branch; local-demo adapters are being introduced.
- Package scripts: `dev`, `build`, `build:dev`, `lint`, `test`, `test:watch`.
- npm lockfile is present; a Bun lockfile is also present. The Bun lockfile is binary and was not decoded in this review.
- CI workflow exists in the working branch and has been triggered by the latest documentation commit. At the time of this register, the run was still in progress; no pass/fail conclusion is recorded.

## 2. Source files directly inspected in this cycle

| Path | Evidence observed | Status / next inspection |
|---|---|---|
| `package.json` | React 18, Vite, TypeScript, Router, Zustand, TanStack Query, Three.js/R3F, Vitest/Testing Library | npm is the sole package manager; no Supabase SDK dependency |
| `README.md` | Replaced with BUILDVERSE-specific developer setup, verified limitations, CI commands and branch/database safety guidance | Current developer guide; continue updating as runtime evidence changes |
| `src/App.tsx` | QueryClientProvider, AuthProvider, session restore bridge, router, toast providers | Trace auth/session lifecycle and route guards |
| `src/main.tsx` | React root bootstrap and global stylesheet | Check error boundary, telemetry and startup failure UX |
| `src/components/buildverse/CenterZone.tsx` | Main section registry and AI chat UI; reviewed send path persists user message then returns fixed text through timeout | Trace all sections and data flows; replace simulated agent with server runtime only after contracts/security |
| `src/components/buildverse/Viewer3D.tsx` | Three.js house primitives, hardcoded object list, layer/section controls, export modal entry point | Replace data source with imported model only after IFC pipeline and canonical element schema |
| `src/test/example.test.ts` | Placeholder `expect(true).toBe(true)` | Remove/replace with behavior and security tests |
| `package-lock.json` | npm lockfile v3, root package manifest corresponds to package.json | Confirm clean npm ci and CI |
| Backend configuration | No vendor backend config is included | Production provider remains undecided |

## 3. Additional findings recorded in primary audit

The following were inspected during the earlier primary static audit and summarized in `BUILDVERSE_TECHNICAL_AUDIT.md`; they still require deeper implementation-level and runtime validation:

- `src/components/buildverse/DigitalPassportPage.tsx`: demo arrays for documents/equipment/history.
- `src/components/buildverse/EstimatePage.tsx`: local estimate items and client-side calculations.
- `src/components/buildverse/ExportModelModal.tsx`: mock JSON payload; not verified IFC/RVT/DWG exchange.
- `src/hooks/useAuth` and session restore: auth exists; async profile/session error and race handling require tests.
- `src/hooks/useChats`: persistence exists; complete transaction between user message, agent run, tools, result, retries and failure handling is not verified.
- Legacy SQL migrations were removed with the Supabase integration. Server-side authorization and tenant ownership must be designed for the future backend.
- Storage migration: public `uploads` bucket/read behavior observed; upload/download callers and object path ownership need full trace.
- Public form insert policies: anti-spam, rate limits and abuse protection require review.
- Tracked `.env`: contents were not opened. Owner must determine whether real secrets were ever committed and rotate them if so.

## 4. Module status register

Status vocabulary:
- **Existing foundation:** implementation exists but not yet certified.
- **Partial:** some real behavior exists, full lifecycle not established.
- **Demo/mock:** behavior or data is demonstrative rather than production workflow.
- **Not verified:** insufficient source inspection to make a claim.
- **Missing core:** central required capability not found in reviewed implementation.

| Module | Current evidence-based status | Required proof before calling production-ready |
|---|---|---|
| Authentication/profile | Existing foundation / partial | session recovery, error states, account lifecycle, security tests |
| Organization/tenant management | Not verified | organizations, memberships, roles, invitations, server authorization |
| Project workspace | Partial / not fully traced | persistent CRUD, project membership, activity and audit |
| СтройМакс | Demo/mock in reviewed response path | real provider, orchestration, tools, approvals, tracing and evals |
| Geo-intelligence | Not verified; UI surface exists | real geospatial sources, provenance, coverage and limitations |
| 3D viewer | Demo/mock geometry | real IFC-derived geometry, properties and stable element IDs |
| BIM/openBIM | Missing core in reviewed tree | IFC parser/pipeline, canonical model, revisions, validation, element graph |
| CDE/documents | Not verified as complete lifecycle | private storage, revisions, approvals, checksum, audit |
| Digital passport | Demo/mock data | real asset register, source documents, warranties and handover |
| Estimate | Demo/mock calculations | versioned server calculation, BIM quantity links, traceable rate sources |
| Schedule/progress | Not verified | baseline, dependencies, actuals, field records and audit |
| Marketplace | Not verified end-to-end | supplier lifecycle, moderation, orders, disputes and legal terms |
| Contractors | Not verified end-to-end | evidence-backed qualification, permissions, abuse controls |
| Investments | Not verified | disclosures, permissions, legal model and financial risk controls |
| Operations/FM | Not verified | asset/equipment records, maintenance and inspection lifecycle |
| Notifications | UI/data presence needs trace | delivery provider, retries, preferences and idempotency |
| Billing/entitlements | Not verified | provider integration, server-side entitlements and reconciliation |
| Administration/support | Not verified | operator roles, audit, support and incident workflows |

## 5. Required next inspection batches

### Batch A — application topology
- Obtain full source tree and route registry.
- Inspect all page and module entry points.
- Trace navigation IDs to rendered components.
- Identify dead routes, duplicate implementations and unreachable code.
- Record role-based visibility separately from server authorization.

### Batch B — data and persistence
- Design and test authorization policies for the future backend before production data is introduced.
- Build a table inventory: columns, constraints, indexes, foreign keys, RLS policies.
- Map each frontend query/mutation to table, edge function or external API.
- Identify mock fixtures, local-only state and unused schema.
- Keep domain/application types provider-neutral; generate provider-specific types only inside an isolated adapter if ever required.

### Batch C — security
- Review every RLS policy for SELECT/INSERT/UPDATE/DELETE.
- Test cross-user and cross-organization access.
- Trace every Storage upload, download, preview and delete.
- Review public forms, uploads, rate limits and abuse paths.
- Inspect edge functions, secrets and CORS/auth checks.
- Review Git history for secret exposure only through approved safe procedures; never print values.

### Batch D — operational quality
- Run clean install and all CI commands in a reproducible environment.
- Inspect accessibility, responsive layouts and browser errors.
- Add meaningful unit/integration/e2e tests.
- Test failure modes: network loss, expired session, duplicate requests, invalid files, timeouts and provider outages.
- Establish staging deployment, backup and restore.

## 6. Evidence rules

- A screen proves only that a screen exists.
- A table proves only that a schema object exists.
- A mock fixture proves no live integration.
- A download with an extension does not prove a valid exchange format.
- A passing unit test proves only the tested behavior.
- A successful build does not prove secure or correct runtime behavior.
- The current branch contains no backend migrations; future migrations require a selected backend, tests and rollback plan.
- A feature is marked **verified** only with source evidence plus relevant automated or staging evidence.

## 7. Update log

- 2026-12-18: initial register created from primary audit and direct reinspection of package manifest, README, app bootstrap, main AI chat path, 3D viewer, placeholder test and npm lockfile.


## 8. Follow-up review additions (2026-12-18)

- Historical Supabase security-review notes were removed when the provider was removed; those findings are not a current security assessment.
- README was replaced with repository-specific setup and an explicit prototype/not-production-ready status.
- Tracked `.env` and `.env.example` files were removed from the current branch tree. Git history still requires separate credential review/rotation.
- Initial lint remediation changed catch handling and unsafe prop types in selected files and replaced CommonJS `require` in Tailwind config. CI verification of the final branch head is pending.


## 9. Project Core implementation inventory (2026-12-18)

- `src/domain/projects/Project.ts`: provider-neutral project entity, lifecycle/status/type vocabularies and create/update input types.
- `src/application/ports/ProjectRepository.ts`: application-owned repository contract.
- `src/infrastructure/local/LocalProjectRepository.ts`: browser-local/in-memory adapter with CRUD, search, archive, validation, owner scoping and revision checks.
- `src/infrastructure/local/LocalProjectRepository.test.ts`: behavior tests for persistence, isolation, validation, revision conflict and lifecycle.
- `src/components/buildverse/ProjectsPage.tsx`: repository-backed local demo workspace; replaces hard-coded project cards.
- `src/hooks/useChats.tsx`: new conversations inherit the currently selected project ID.
- Verification: GitHub Actions run 50347674642 passed npm ci, TypeScript, ESLint, tests and production build.
- Limitations: local owner scoping is not authorization; no tenant membership, server persistence, project audit events, document/BIM associations or production synchronization is implemented yet.


## 10. Document Core implementation inventory (2026-12-18)

- `src/domain/documents/Document.ts`: document categories/statuses, file metadata, revision and project-document domain types.
- `src/application/ports/DocumentRepository.ts`: provider-neutral repository contract for list/get/create/revision/status/archive/search.
- `src/infrastructure/local/LocalDocumentRepository.ts`: local browser persistence, owner/project scoping, validation, revision history, optimistic conflict checks and archive/search operations.
- `src/infrastructure/local/LocalDocumentRepository.test.ts`: behavior tests for persistence, isolation, validation, revisions, stale updates, archive and search.
- `src/components/buildverse/DocumentsPage.tsx`: project-linked document register, search, categories, statuses, revision history and archive UI.
- Navigation integration: `LeftLauncher.tsx` and `CenterZone.tsx`.
- Verification: GitHub Actions run 50349700312 on commit `0b92e0457f12ca10d5f2437d4a226d957bb547f2` passed npm ci, TypeScript, ESLint, tests and production build.
- Limitations: this is metadata/revision management in local-demo mode. No binary file storage, upload/download, malware scanning, e-signature, legally binding approval, multi-user collaboration, server authorization or production audit service.


## 11. CDE local binary storage integration (2026-12-18)

- `src/application/ports/DocumentStorage.ts`: provider-neutral binary storage contract, file policy, name sanitization, size/MIME validation and SHA-256 checksum.
- `src/infrastructure/local/IndexedDbDocumentStorage.ts`: IndexedDB adapter storing Blob data with owner/project checks and revision-scoped storage keys.
- `src/infrastructure/local/DocumentStorage.test.ts`: policy and checksum unit tests.
- `src/components/buildverse/DocumentsPage.tsx`: upload file as a new document revision and download a stored revision file.
- `src/domain/documents/Document.ts` and `LocalDocumentRepository.ts`: caller-assigned revision ID support to keep blob and metadata linked.
- Local-only limitation: no cross-device synchronization, server-side authorization, backup, app-managed encryption, malware scanning, legally binding approval or e-signature.
- Final-head CI run 50354447240 is queued; verification is pending.

- Verification update: CI run 50355074791 on commit `411c9796f4b169d5e2a1c6503dc46089615ac7c7` passed TypeScript, ESLint, test suite and production build. Adapter-level IndexedDB integration tests remain outstanding.


## 12. BIM Core foundation (2026-12-18)

- `src/components/buildverse/Viewer3D.tsx`: remains a demonstration Three.js scene with hard-coded geometry; now visibly labels itself as demo geometry and no longer offers fake exports.
- Removed `src/components/buildverse/ExportModelModal.tsx`, which generated JSON payloads with IFC/RVT/DWG extensions rather than valid exchange files.
- `docs/adr/0001-ifc-bim-core.md`: IFC-first architecture decision and parser spike acceptance gates.
- `src/domain/bim/BimModel.ts`: provider-neutral BIM model/revision/element/property/quantity/validation contracts and GlobalId invariants.
- `src/application/ports/IfcParser.ts`: parser application port; no concrete parser adapter yet.
- `src/domain/bim/BimModel.test.ts`: GlobalId syntax and uniqueness tests.
- IFC parser candidates researched: web-ifc and That Open Fragments. Dependency selection and compatibility remain unverified pending a browser/WASM spike against IFC 2x3, IFC 4 and IFC 4.3 fixtures.


## 13. BIM-connected construction market domain (2026-12-18)

- src/domain/market/ConstructionMarket.ts: supplier, product, sourced offer and BIM material requirement contracts; offer validation for provenance, timestamps, currency, minor-unit price, tax, availability, lead time and region; IFC GlobalId/quantity invariants.
- src/application/ports/ConstructionMarketRepository.ts: provider-neutral application port for supplier/product/offer discovery and project/model-revision scoped requirements.
- src/domain/market/ConstructionMarket.test.ts: behavior tests for offer provenance, expiry, currency/price validation and BIM element/quantity linkage.
- Not implemented: live supplier feeds, verified catalog ingestion, matching engine, local persistence adapter, RFQ UI, procurement, payments, agent tools or marketplace transactions. This is domain foundation only.


## 14. Explainable BIM-to-market matching (2026-12-18)

- `src/domain/market/MarketMatching.ts`: deterministic candidate evaluation and ranking; compatibility status, score, reasons, blockers and missing technical attributes.
- `src/domain/market/MarketMatching.test.ts`: tests for exact compatibility, missing evidence, unit/currency/region/specification mismatch, expired/unverified offers and stable ranking.
- Matching intentionally does not perform unit conversion, currency exchange, standards equivalence or tolerance inference. It is a domain engine only; no RFQ, supplier network or purchasing workflow is connected.
