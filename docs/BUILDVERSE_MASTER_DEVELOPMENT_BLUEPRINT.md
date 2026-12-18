# BUILDVERSE — Master Development Blueprint

**Status:** living master plan; baseline established, implementation not yet production-validated  
**Repository:** `Kostya513/buildverse-ai-hub`  
**Working branch:** `buildverse/architecture-foundation`  
**Baseline:** `main`  
**Last reviewed:** 2026-12-18

> This document is the controlling product and engineering blueprint. It distinguishes verified repository facts, target-state decisions, assumptions and unresolved decisions. A feature is not considered delivered because a screen, database table, mock response or marketing statement exists.

---

## 1. Product definition

BUILDVERSE is an AI-native operating environment for the built-asset lifecycle. It connects people, organizations, projects, sites, design information, BIM, documents, cost, schedule, procurement, construction, commissioning and operations through one governed project information environment.

BUILDVERSE is not intended to recreate Revit, Archicad, Tekla, specialist analysis packages, ERP systems or every supplier platform. It owns the shared project context, canonical information model, workflows, coordination, traceability and integrations. Specialist tools remain authoritative for authoring and discipline-specific calculations where appropriate.

### Product promise

A participant should be able to move from an idea/site to a delivered and operated asset while retaining:
- one project identity and controlled membership;
- traceable versions of models, documents, decisions and estimates;
- explicit links between BIM elements and project processes;
- reliable collaboration and approvals;
- AI assistance grounded in authorized project data;
- a durable digital record of the asset.

### Product principles

1. **One project, connected information:** avoid isolated module silos and duplicate truth.
2. **BIM as information infrastructure:** a viewer alone is not BIM.
3. **AI with bounded authority:** agents plan and assist; permissions, validation and human approvals govern execution.
4. **Open integration:** IFC/openBIM and documented APIs first; vendor-specific adapters where justified.
5. **Security by design:** tenant isolation, least privilege, private files, auditability and privacy.
6. **Evidence-based readiness:** no unsupported claims about formats, integrations, compliance, guarantees or reliability.
7. **Progressive delivery:** design for the full platform, release complete vertical slices.
8. **Evolution over rewrite:** preserve proven code; refactor or replace only after tracing dependencies and behavior.

---

## 2. Current repository baseline — verified findings

The following are findings from the primary static review of the repository and selected source files. They are not a substitute for runtime, staging or production validation.

| Area | Observed state | Classification |
|---|---|---|
| Frontend | React 18, TypeScript, Vite, React Router, Tailwind, Radix/shadcn | Existing foundation |
| State/data | Zustand, TanStack Query, application-owned repositories | Existing foundation; backend migration in progress |
| 3D | Three.js, React Three Fiber, Drei | Existing visualization foundation |
| Auth | Explicit local demo identity; no production auth provider | Local-only; production authentication not implemented |
| Chat | LocalConversationRepository behind application-owned port | Local-only persistence; production shared storage not implemented |
| СтройМакс | Reviewed UI response path uses fixed text and timeout; no verified LLM/tool runtime in that path | Mock/placeholder |
| BIM | Viewer builds demo geometry; no verified IFC pipeline/canonical element model | Missing core |
| Export | Export modal creates JSON-like mock payload, not verified IFC/RVT/DWG exchange | Misrepresented capability risk |
| Digital passport | Local demo datasets for documents/equipment/history | Mock/partial |
| Estimate | Local demo line items and client-side totals | Mock/partial |
| Other modules | Some local mock data; CRUD, permissions and external workflows not yet traced end-to-end | Unknown/partial |
| Data backend | No backend provider selected or included | Requires architecture decision, server-side authorization and operational design |
| Storage | Existing migration creates public `uploads` bucket and broad read behavior | Security risk |
| Secrets | A tracked `.env` file exists in repository history/current tree; contents were not opened | Critical owner action |
| Tests | The reviewed test is a placeholder assertion | Insufficient |
| CI | Workflow added in feature branch; successful execution not yet confirmed | Unverified |
| Documentation | README remains generic Lovable template | Incomplete |

### Known security and delivery caveats

- Supabase migrations, client, generated types and SDK have been removed from the current branch. No remote database was connected or modified.
- Adding `.env` patterns to `.gitignore` does not untrack a previously committed file and does not erase Git history.
- Any real credentials ever committed must be rotated. History rewriting requires a separate coordinated operation.
- Changing the Storage bucket to private without tracing every upload/download path may break existing user flows.
- The current CI workflow has not yet been observed passing. Lockfile consistency and clean installation remain to be verified.
- No production-readiness conclusion is authorized by the current evidence.

---

## 3. Target platform architecture

### 3.1 Logical layers

1. **Experience:** role-based workspace, project workspace, model workspace, agent workspace, mobile field experience.
2. **Application:** use cases, commands, queries, validation, authorization gates and workflow orchestration.
3. **Domain:** identity/tenancy, projects, BIM/assets, CDE, coordination, cost, schedule, procurement, marketplace, investments, operations and AI.
4. **Integration:** provider-neutral backend contracts, object storage, LLM providers, IFC processors, geospatial sources, ERP/CRM, payment providers and webhooks. Select providers behind application-owned adapters.
5. **Platform operations:** CI/CD, secrets, observability, queues, backups, restore, security monitoring and support tooling.

### 3.2 Bounded contexts

- Identity, Organization & Access
- Portfolio, Project & Site
- BIM & Asset Information
- Common Data Environment (CDE)
- Design Coordination & Issues
- Cost, Quantities & Estimation
- Schedule & Construction Progress
- Procurement & Supplier Network
- Contractor Network & Marketplace
- Investment & Commercial Workflows
- Handover, Digital Passport & Operations
- AI Orchestration & Knowledge
- Geo-intelligence
- Platform Administration & Integrations

Each context owns its application rules and data contracts. Cross-context access must use explicit services, APIs or versioned events, not arbitrary UI-level table coupling.

### 3.3 Canonical hierarchy

`Organization → Portfolio → Project → Site → Facility/Building → Storey/Space → Model → ModelRevision → Element`

Shared entities include members/roles, documents/revisions, tasks/issues, approvals, assets/equipment, quantities, estimates, schedule activities, procurement packages, contracts, agent runs, tool invocations, audit events and integration connections.

Every tenant-scoped record must have an unambiguous ownership path and server-enforced access rules.

### 3.4 Architectural constraints

- Modular monolith first unless measured scale or independent deployment needs justify services.
- Stable domain contracts; provider-specific SDKs remain behind adapters.
- API and event schemas are versioned.
- Long-running model/AI jobs run asynchronously with persisted status and retry/idempotency behavior.
- Files and heavy geometry are object-storage artifacts; relational metadata remains queryable.
- No secrets or trusted business rules in the browser.
- No agent may expand its own permissions or call tools outside an allowlist.

---

## 4. Product capability map and acceptance outcomes

### A. Identity, organizations and permissions
**Scope:** authentication, profiles, organizations, memberships, roles, project membership, invitations, access reviews, audit.  
**Acceptance:** multi-organization membership works; every read/write is tenant- and permission-checked server-side; cross-tenant negative tests pass.

### B. Project and portfolio core
**Scope:** project creation, lifecycle, site, participants, metadata, tasks, decisions, activity feed and project settings.  
**Acceptance:** project data is real persisted data; all related records have stable IDs and ownership; create/read/update/archive flows have integration tests.

### C. CDE and document control
**Scope:** private upload, metadata, checksum, MIME/size validation, revisions, transmittals, review/approval, signatures where legally supported, retention and audit.  
**Acceptance:** users can upload, revise, review, approve, download and archive only within granted permissions; historical revisions remain immutable.

### D. BIM/openBIM foundation
**Scope:** IFC intake, validation, source-file preservation, canonical element representation, properties, units, classifications, materials, spatial containment, relations, model revisions, viewer linkage and change comparison.  
**Acceptance:** a real licensed test IFC model imports; a selected element in the viewer resolves to stored properties and linked documents/issues; import warnings and unsupported entities are reported. IFC version/MVD support must be explicitly declared and tested.

### E. 3D/model workspace
**Scope:** progressive geometry loading, selection, semantic filtering, visibility, sectioning, viewpoints, element properties, model comparison and issue pinning.  
**Acceptance:** geometry and properties derive from imported model artifacts, not hardcoded demo arrays; performance is measured on representative model sizes.

### F. СтройМакс and agent runtime
**Scope:** provider abstraction, planning, agent registry, dynamic team composition, tool registry, schema validation, project context retrieval, approvals, cancellation, budgets, tracing and evaluation.  
**Acceptance:** a real read-only project question completes end-to-end with authorized retrieval, source references, persisted run trace and negative permission tests. Write actions require risk-based approvals.

### G. Geo-intelligence
**Scope:** site/address/geospatial context, map layers, constraints, terrain/climate/utility data where licensed and available, provenance and confidence.  
**Acceptance:** every data layer has a named source, date, spatial reference, coverage and limitations; no fabricated site conclusions.

### H. Quantities, estimate and budget
**Scope:** quantity takeoff linked to model revision/elements, estimate versions, rate source/date/region/unit, taxes, contingencies, offers, budget and change control.  
**Acceptance:** every calculated quantity and price is reproducible and traceable; model changes create explainable deltas and do not silently rewrite approved estimates.

### I. Schedule and construction progress
**Scope:** activities, dependencies, baseline, actual progress, constraints, look-ahead, site reports, photos and change events.  
**Acceptance:** baseline and actual are separately preserved; progress records are attributable and auditable.

### J. Procurement and suppliers
**Scope:** packages, requests, specifications, supplier offers, comparison, approvals, orders, delivery and receipt.  
**Acceptance:** offer comparisons preserve source, timestamp, currency, tax, availability and terms; order placement is an approved external side effect.

### K. Contractor network and marketplace
**Scope:** profiles, qualification evidence, categories, geography, requests, proposals, contracts, reviews, disputes and moderation.  
**Acceptance:** verification claims are evidence-backed; ranking and reviews have anti-abuse controls; payments/escrow are not advertised until legally and technically implemented.

### L. Investment and commercial
**Scope:** project/investment data room, disclosures, investor permissions, due diligence workflow and commercial analytics.  
**Acceptance:** access is explicitly permissioned; financial projections disclose assumptions and are not represented as guaranteed returns; regulated activities receive legal review.

### M. Digital passport and operations
**Scope:** asset register, equipment, warranties, O&M manuals, commissioning, inspections, maintenance plans, defects and operational history.  
**Acceptance:** passport records trace to real approved source documents and model/asset IDs; handover and maintenance workflows are tested.

### N. Notifications, search and collaboration
**Scope:** in-app/email notifications, mentions, comments, global/project search, subscriptions and digest preferences.  
**Acceptance:** delivery is idempotent, preferences are respected, failures are visible and tenant boundaries are tested.

### O. Billing, plans and administration
**Scope:** plan entitlements, usage metering, invoices/subscriptions, quotas, organization administration, support and audit.  
**Acceptance:** entitlements are enforced server-side; usage and billing reconcile; no paid capability is exposed based only on frontend flags.

---

## 5. СтройМакс — required execution model

### Run lifecycle

`queued → planning → awaiting_input / awaiting_approval → running → validating → completed`

Terminal alternatives: `failed`, `cancelled`, `expired`.

### Agent contract

Each agent must declare:
- stable ID and version;
- domain and task types;
- input/output JSON Schema;
- permitted tools and data scopes;
- required user permissions;
- risk class and approval policy;
- timeout, retry and cost/token budgets;
- validation and completion criteria;
- logging, retention and privacy rules.

### Tool contract

Every tool must define input/output schema, permission scope, risk class, idempotency strategy, timeout, rate limit, error model and audit fields.

### Dynamic teams

The planner may assemble a task-specific team from registered specialists (Geo, BIM, Cost, CDE, Schedule, Procurement, Compliance, Operations, etc.). Team composition is dynamic; authority is not. The orchestrator enforces tool allowlists, tenant scope, budget, approvals and validation.

### Risk gates

- Read-only analysis: permitted within user access.
- Reversible draft writes: explicit user permission and undo/history.
- External side effects: explicit confirmation.
- Financial, legal or high-impact engineering actions: authorized human approval and qualified professional review where applicable.

AI output must expose sources, assumptions, uncertainty and limitations. It must not impersonate a licensed professional or certify engineering compliance.

---

## 6. Cross-cutting quality requirements

- **Security:** threat model, least privilege, tenant isolation, secure sessions, private storage, secret rotation, abuse/rate controls, dependency scanning.
- **Privacy:** data minimization, purpose limitation, retention/deletion/export, regional hosting decisions, processor agreements and applicable legal review (including GDPR and, where applicable, 152-FZ).
- **Reliability:** idempotency, retries, timeouts, graceful degradation, queue recovery, backup and tested restore.
- **Performance:** measurable budgets for initial load, project workspace, model load, search, agent response and large data sets.
- **Accessibility:** keyboard navigation, focus, contrast, semantic controls and assistive-technology testing.
- **Observability:** structured redacted logs, metrics, traces, correlation IDs, alerting and audit trail.
- **Internationalization:** locale-aware language, units, dates, currencies and regional rules.
- **Maintainability:** typed contracts, code ownership, ADRs, migration discipline and useful automated tests.

Targets for uptime, response time, model size, concurrency, recovery point/time and support coverage must be selected from pilot requirements before being promised publicly.

---

## 7. Release strategy — complete vertical slices

### Release 0 — engineering and security baseline
- Resolve secret exposure and Git history with repository owner.
- Confirm lockfile and reproducible clean install.
- Run typecheck, lint, meaningful tests and production build.
- Complete RLS and Storage threat review.
- Establish staging, backups and restore test.

**Exit gate:** no unresolved critical security finding; CI is green; staging deployment and rollback are repeatable.

### Release 1 — secure project workspace pilot
- Identity/organization/membership.
- Real project CRUD and roles.
- Private CDE with document revisions and audit.
- Notifications and activity.
- Supportable responsive UX.

**Exit gate:** two-tenant adversarial tests pass; pilot users can complete project and document workflows without mock data.

### Release 2 — BIM foundation pilot
- IFC pipeline selection by ADR.
- Real model upload, validation, versioning and canonical elements.
- Viewer bound to model data.
- Element-to-document/issue links.

**Exit gate:** representative real IFC fixtures pass import/validation/viewer acceptance and documented limitations.

### Release 3 — trusted СтройМакс
- Server-side LLM adapter.
- Read-only project retrieval.
- Agent/tool registry, traces, citations and budgets.
- Approval workflow for controlled writes.

**Exit gate:** reproducible end-to-end tests, prompt-injection/tool-abuse tests and permission boundaries pass.

### Release 4 — connected delivery controls
- BIM quantities → estimates → budget revisions.
- Schedule and progress.
- Procurement packages and supplier comparison.

**Exit gate:** changes are versioned, traceable and reconciled; no silent mutation of approved baselines.

### Release 5 — lifecycle expansion
- Geo-intelligence, contractor marketplace, investments, handover and operations.
- External connectors and commercial workflows.
- Billing/entitlements and administration.

**Exit gate:** each module has real data sources, operational owner, legal review where needed and end-to-end acceptance evidence.

### General availability gate
- Security review and remediation.
- Performance/load and accessibility testing.
- Backup/restore and incident-response exercise.
- Privacy/legal review and user-facing terms.
- Support, monitoring, analytics and release/rollback runbooks.
- Pilot feedback and defect closure.
- Explicit go/no-go sign-off.

---

## 8. Required engineering governance

1. Work only in `buildverse/architecture-foundation` or a reviewed child feature branch; do not commit directly to `main`.
2. One coherent task per change set; use descriptive commits.
3. Every database change includes migration, forward test, rollback/compatibility plan and staging evidence.
4. Never print secrets into chat, issues, logs or documentation.
5. Never mutate any remote production data without explicit environment confirmation, backup and approval.
6. Do not remove a screen or flow until its dependencies and replacement are verified.
7. Mark demo fixtures and non-production functionality clearly.
8. Every feature has acceptance criteria and tests at the appropriate layer.
9. Every external integration has ownership, credentials lifecycle, scopes, failure handling and data provenance.
10. A release claim must link to evidence: CI run, test report, staging scenario, security review or operational exercise.

---

## 9. Decisions still required

These are genuine product/business decisions, not details to invent in code:

- First paid pilot segment and primary buyer/user roles.
- First pilot project type(s) and geographic/legal jurisdiction.
- Initial IFC version/MVD, classifications and representative model fixtures.
- Hosting/data residency and privacy obligations for target customers.
- LLM providers, fallback policy, per-plan budgets and data-processing terms.
- Queue/worker and BIM processing runtime.
- Required professional integrations and licensing constraints.
- Signature, approval, contract, payment and dispute models.
- Commercial packaging, quotas, service levels and support model.
- Target scale: organizations, concurrent users, model sizes, storage and jobs.

Until these decisions are made, build abstractions and testable pilot capabilities; do not claim a universal enterprise-ready configuration.

---

## 10. Immediate execution queue

| Priority | Work item | Deliverable / evidence |
|---|---|---|
| P0 | Secret exposure response | Owner-confirmed rotation and history remediation plan |
| P0 | Full repository inventory | File/module/route/data-flow register |
| P0 | Build baseline | Clean install, typecheck, lint, tests, build results |
| P0 | Backend security architecture | Identity, tenant/project access, private storage, auditability and adversarial tests for the provider selected later |
| P0 | Staging environment | Isolated project, migrations, backup and restore evidence |
| P1 | Domain/API contracts | Canonical entities, commands, events and ADRs |
| P1 | Project core | Real tenant-safe project/member workflows |
| P1 | CDE | Private versioned document lifecycle |
| P1 | IFC technology decision | Comparative ADR, license and fixture-based proof |
| P1 | AI runtime decision | Provider/queue/security architecture and read-only spike |
| P2 | BIM quantities/cost/schedule | Traceable model-linked workflow |
| P2 | Procurement/contractor workflows | Real lifecycle and external-action gates |
| P3 | Investment/marketplace/operations expansion | Individually validated vertical slices |

---

## 11. Definition of done

A module is **Done** only when:
- scope and non-goals are documented;
- user roles and permission matrix are implemented server-side;
- real persistence and error states work;
- no hidden mock path is presented as production functionality;
- validation, audit and observability are present;
- unit/integration/e2e tests cover success and failure/abuse paths;
- migrations are applied and verified in staging;
- performance/accessibility requirements are checked;
- operational documentation and rollback are available;
- product copy accurately describes supported capability.

A release is **Production-ready** only after all release gates are evidenced. A green frontend build alone is not production readiness.

---

## 12. Change log

- 2026-12-18: initial master blueprint created from the primary static audit, target architecture and implementation backlog. Current repository evidence and unverified items are explicitly separated.
