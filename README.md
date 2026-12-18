# BUILDVERSE

BUILDVERSE is an AI-native workspace concept for the built-asset lifecycle. The repository currently contains a React/TypeScript frontend, Supabase integration, a Three.js-based 3D workspace and early product modules. The target platform architecture and the verified implementation status are documented separately; the presence of a screen does not imply that its backend workflow is production-ready.

## Repository status

**Current status: development prototype / architecture foundation. Not production-ready.**

Known limitations at the current audit baseline:

- СтройМакс has a simulated response path; a production LLM orchestration runtime is not yet verified.
- The 3D workspace currently includes demonstration geometry; a production IFC/openBIM processing pipeline is not yet verified.
- Model export actions currently produce mock payloads, not validated IFC/RVT/DWG exchange files.
- Some product areas use local demonstration data or have not yet been traced end-to-end.
- Supabase Storage and RLS policies require a full security review. Do not use this repository as evidence of compliance or a production security guarantee.
- CI has been introduced; typecheck passed in the first observed run, but lint failed and tests/build were skipped. Check the latest Actions run before relying on any result.

See:
- [Master Development Blueprint](docs/BUILDVERSE_MASTER_DEVELOPMENT_BLUEPRINT.md)
- [Target Architecture](docs/BUILDVERSE_TARGET_ARCHITECTURE.md)
- [Repository Inventory](docs/BUILDVERSE_REPOSITORY_INVENTORY.md)
- [Technical Audit](docs/BUILDVERSE_TECHNICAL_AUDIT.md)
- [Implementation Backlog](docs/BUILDVERSE_IMPLEMENTATION_BACKLOG.md)
- [Supabase Security Review](docs/BUILDVERSE_SUPABASE_SECURITY_REVIEW.md)
- [Work Log](docs/BUILDVERSE_WORK_LOG.md)

## Technology

- React 18, TypeScript, Vite
- React Router, Zustand, TanStack Query
- Supabase Auth, Postgres and Storage
- Three.js, React Three Fiber and Drei
- Tailwind CSS, Radix UI and shadcn-style components
- Vitest and Testing Library

## Requirements

- Node.js 20.x
- npm 10.x (use the committed `package-lock.json` as the reproducible dependency source)

Bun lockfiles are also present in the repository, but npm is the currently configured package manager for CI. Do not mix package managers in one install workflow.

## Local setup

1. Clone the repository and enter its directory.
2. Install dependencies with `npm ci`.
3. Create a local `.env` file from `.env.example`.
4. Set the Supabase project URL, project ID and publishable client key for a dedicated development project.
5. Start the Vite development server.

```bash
git clone https://github.com/Kostya513/buildverse-ai-hub.git
cd buildverse-ai-hub
npm ci
cp .env.example .env
npm run dev
```

Never put Supabase `service_role` keys, database passwords, signing secrets or other privileged credentials in `VITE_*` variables. Vite exposes `VITE_*` values to browser code. Use only a publishable/anon client key in the frontend and enforce access through RLS and trusted server-side functions.

## Quality commands

```bash
npx tsc -b
npm run lint
npm test
npm run build
```

A successful typecheck or build alone does not establish functional correctness, tenant isolation, accessibility, performance or production readiness. CI is the source of truth for the exact commit being evaluated.

## Database and Supabase

- SQL migrations are stored in `supabase/migrations`.
- Review each migration and target environment before applying it.
- Use an isolated local or staging Supabase project for migration and RLS testing.
- Do not apply branch migrations to production without a verified backup, rollback plan and explicit release approval.
- The branch security-hardening migration is committed as source; it is not evidence that a remote database has been updated.

## Branch and change policy

- Keep ongoing work in `buildverse/architecture-foundation` or a reviewed child feature branch.
- Do not commit directly to `main`.
- Keep changes coherent and include tests/acceptance evidence for behavior changes.
- Never commit local `.env` files or secrets.
- Do not claim support for a BIM exchange format, external integration, payment flow or compliance standard until it has been tested and documented.

## Product and engineering direction

BUILDVERSE is intended to connect project identity, CDE/document control, BIM/openBIM, coordination, cost, schedule, procurement, AI orchestration, handover and operations. It is not intended to replace specialist authoring tools such as Revit, Archicad or Tekla. The platform should own the shared project context, traceability, workflows and integrations.

Implementation is being delivered in complete, verifiable vertical slices. The target architecture may cover the long-term platform, while only explicitly tested capabilities should be presented as available in a release.
