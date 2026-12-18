# BUILDVERSE

BUILDVERSE is an AI-native workspace concept for the lifecycle of built assets: project intelligence, BIM/openBIM, delivery workflows, commercial collaboration and digital building records.

## Repository status

**Development prototype / architecture foundation. Not production-ready.**

Known limitations:
- СтройМакс currently has a simulated response path; a production LLM orchestration runtime is not verified.
- The 3D workspace uses demonstration geometry; a production IFC/openBIM processing pipeline is not verified.
- Model export actions are not validated IFC/RVT/DWG exchange exports.
- Several product areas still use demonstration data or require end-to-end implementation and testing.
- Security, privacy, authorization, operational resilience and legal compliance require independent implementation and review.

## Architecture direction

BUILDVERSE is being decoupled from Supabase. The target dependency direction is:

`UI → application use-cases → domain contracts → infrastructure adapters`

No backend vendor is currently approved as a platform dependency. Local demo behavior must be clearly distinguished from authenticated, shared, production persistence.

See:
- [Master Development Blueprint](docs/BUILDVERSE_MASTER_DEVELOPMENT_BLUEPRINT.md)
- [Target Architecture](docs/BUILDVERSE_TARGET_ARCHITECTURE.md)
- [Repository Inventory](docs/BUILDVERSE_REPOSITORY_INVENTORY.md)
- [Technical Audit](docs/BUILDVERSE_TECHNICAL_AUDIT.md)
- [Implementation Backlog](docs/BUILDVERSE_IMPLEMENTATION_BACKLOG.md)
- [Backend Independence](docs/BUILDVERSE_BACKEND_INDEPENDENCE.md)
- [Work Log](docs/BUILDVERSE_WORK_LOG.md)

## Technology

- React 18, TypeScript, Vite
- React Router, Zustand, TanStack Query
- Three.js, React Three Fiber and Drei
- Tailwind CSS, Radix UI and shadcn-style components
- Vitest and Testing Library

## Requirements

- Node.js 20.x
- npm 10.x
- Install dependencies with `npm ci`.

## Local setup

1. Clone the repository.
2. Install dependencies with `npm ci`.
3. Start the development server with `npm run dev`.

The application is being migrated to a local-demo runtime. Until that migration is complete, some existing screens may still require removal of legacy backend dependencies before startup without credentials.

## Quality gates

Run:
- `npx tsc -b`
- `npm run lint`
- `npm test`
- `npm run build`

A passing CI run validates only the exact commit and checks configured in that workflow; it does not establish production readiness.
