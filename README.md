# BUILDVERSE

BUILDVERSE is being engineered as a production-first, AI-native commercial platform for the lifecycle of physical construction projects and built assets: project intelligence, BIM/openBIM, construction procurement, delivery workflows and digital building records.

## Product engineering standard

BUILDVERSE is developed toward a real premium commercial product, not an MVP or disposable prototype. Demo and synthetic data are permitted only in isolated test environments. Production workflows must never present local fixtures, simulated integrations or unverified market information as real.

A passing CI run validates only the exact commit and configured checks. It does not by itself establish production readiness or authorize real commercial operations.

## Verified BIM implementation

The active BIM implementation currently includes:

- IFC intake and schema preflight for IFC2X3, IFC4 and IFC4X3 schema families.
- web-ifc parsing in a dedicated Web Worker for browser imports.
- A real IFC2X3 integration fixture exercised against the actual web-ifc WebAssembly parser. The fixture verifies product geometry, property sets, a quantity and a material association.
- IFC GlobalId validation, parser provenance, source SHA-256, spatial relationships and geometry validation.
- A Three.js BIM viewer with IFC spatial tree, search, visibility controls, element selection and a property/quantity/material panel.
- A PostgreSQL BIM revision repository and migration. Original IFC bytes, revision metadata, element data and compact binary mesh buffers are committed transactionally, with revision conflict checks, idempotency and audit records.
- An authenticated BIM API request handler and HTTP client adapter. The server reparses the original IFC upload and derives the owner scope from a verified session rather than trusting a browser-supplied owner ID.

## Current production integration boundary

The following dependencies are not yet connected or verified as live production infrastructure:

- The browser authentication hook now calls the session, login and logout API contracts; it no longer creates a local demo identity. However, those API handlers are not mounted in a deployed server runtime, and no authoritative account credential verifier or distributed rate limiter is connected. Registration and profile management remain unavailable.
- The account and BIM request handlers now have a unified Fetch API router with route-dispatch tests. This is an application composition point only: it is not yet mounted in a deployed Node/serverless runtime.
- A PostgreSQL driver/connection and the BIM migration have not been provisioned or applied to a live database.
- PostgreSQL-backed project/model membership checks and their migration are implemented and covered by adapter tests, but no authoritative project membership provisioning/administration service is connected to the platform account/project lifecycle.
- Backup/restore, operational monitoring, deployment secrets and production end-to-end acceptance are not yet verified.
- Real-file integration coverage currently proves IFC2X3. IFC4 and IFC4X3 still require independent real-file integration fixtures.
- The visible BIM workspace is not yet connected to a selected authenticated project and the new HTTP repository.

Until these dependencies are connected and tested end to end, the BIM workspace must not claim that a revision has been saved to shared server storage. The production API and repository code are foundations for that connection, not evidence of a deployed database.

## Architecture direction

UI → application use-cases → domain contracts → infrastructure adapters

Supabase is not an approved runtime or architectural dependency. Backend and storage integrations must remain behind application-owned ports.

See:
- Master Development Blueprint: docs/BUILDVERSE_MASTER_DEVELOPMENT_BLUEPRINT.md
- Target Architecture: docs/BUILDVERSE_TARGET_ARCHITECTURE.md
- Repository Inventory: docs/BUILDVERSE_REPOSITORY_INVENTORY.md
- Technical Audit: docs/BUILDVERSE_TECHNICAL_AUDIT.md
- Implementation Backlog: docs/BUILDVERSE_IMPLEMENTATION_BACKLOG.md
- Backend Independence: docs/BUILDVERSE_BACKEND_INDEPENDENCE.md
- Production-First Product Delivery Standard: docs/BUILDVERSE_PRODUCTION_FIRST_STANDARD.md

## Technology

- React 18, TypeScript, Vite
- React Router, Zustand, TanStack Query
- Three.js, React Three Fiber and Drei
- Tailwind CSS, Radix UI and shadcn-style components
- web-ifc and WebAssembly for IFC parsing
- Vitest and Testing Library

## Requirements

- Node.js 20.x
- npm 10.x
- Install dependencies with npm ci.

## Local development

1. Clone the repository.
2. Install dependencies with npm ci.
3. Start the frontend development server with npm run dev.

The local-demo identity is not authentication and is not a security boundary. Production operations require the authenticated server runtime and the corresponding real integrations.

## Quality gates

Run:
- npx tsc -b
- npm run lint
- npm test
- npm run build
