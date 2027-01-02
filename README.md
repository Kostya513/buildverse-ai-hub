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

- The browser authentication hook now calls the session, login and logout API contracts; it no longer creates a local demo identity. PostgreSQL-backed credential verification, session issuance/revocation, CSRF validation and shared rate limiting are implemented and covered by tests. Trusted account provisioning, password reset, email verification, recovery and account lifecycle administration are not yet connected to a production identity workflow.
- The account and BIM request handlers have a unified Fetch API router and a Node HTTP runtime composition root. An executable production API entry point now starts the configured runtime and handles SIGINT/SIGTERM shutdown. Deployment configuration, secrets, live infrastructure provisioning and production end-to-end acceptance still require environment-specific verification.
- A PostgreSQL driver adapter exists and is exercised against an isolated PostgreSQL 16 CI service. No live production database has been provisioned, migrated or connected.
- PostgreSQL-backed project/model membership checks and membership administration adapters are implemented and tested, but authoritative membership provisioning/administration is not yet connected to the platform project lifecycle.
- Reverse-proxy client identity uses the actual TCP peer and an explicit exact-IP trust list. CIDR ranges are not supported. Deployment must configure every trusted proxy address and ensure each trusted proxy appends the immediate upstream address to X-Forwarded-For; direct client-supplied forwarding headers are not trusted.
- Backup/restore, production monitoring and alert-channel configuration, deployment secrets, live identity provisioning and production end-to-end acceptance are not yet verified.
- Automated schema and geometry coverage includes IFC2X3, IFC4 and IFC4X3. This code/test acceptance does not replace validation against a broader licensed corpus of real-world IFC files from different authoring tools.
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
