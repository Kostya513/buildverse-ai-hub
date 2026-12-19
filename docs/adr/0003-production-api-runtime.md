# ADR 0003: Production API runtime composition

## Decision

BUILDVERSE runs its server API in a Node.js process using the existing Fetch-handler composition, the supported `postgres` driver and the server-side WebIFC parser factory.

The production composition root is `startBuildverseProductionServer`. It validates the database settings, public origin, IFC WASM directory and HTTP port before accepting traffic. It verifies database connectivity before opening the HTTP listener. The database pool and HTTP listener are closed through the returned idempotent `close()` operation.

## Security and operations

- The public origin must be HTTPS outside localhost development.
- TLS termination belongs to the hosting edge/reverse proxy. The Node listener should remain private and must not be exposed directly to the public network.
- `BUILDVERSE_TRUSTED_PROXY_ADDRESSES` must contain the exact IP addresses of trusted immediate proxies. Do not trust arbitrary forwarded headers.
- `BUILDVERSE_DATABASE_SSL` defaults to `require`; production rejects disabling TLS.
- `BUILDVERSE_IFC_WASM_DIRECTORY` must point to the deployed Node WebIFC WASM asset directory. Browser/Vite WASM URL imports are not used by the server parser.
- Database migrations remain an explicit deployment step. API startup never mutates schema.
- The process supervisor must call the returned `close()` on termination. A hosting deployment must provide external health checks, TLS, secret injection, backups and monitoring.

## Required environment

- `NODE_ENV=production`
- `BUILDVERSE_DATABASE_URL`
- `BUILDVERSE_PUBLIC_ORIGIN`
- `BUILDVERSE_IFC_WASM_DIRECTORY`
- `BUILDVERSE_TRUSTED_PROXY_ADDRESSES`
- Optional `BUILDVERSE_HTTP_HOST`, `BUILDVERSE_HTTP_PORT`, and PostgreSQL pool settings.

## Status

This establishes a production-oriented composition root in source. It does not claim that a production database, proxy, secret store, process supervisor or public deployment has been provisioned. Those infrastructure integrations require deployment-specific configuration and acceptance tests.
