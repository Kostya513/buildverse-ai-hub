# ADR-0003: Server authentication and BIM access control

## Status

Server authentication components and browser session integration are implemented and covered by automated tests, but are not deployed or production-operational. The real application runtime, authoritative account service, distributed rate limiter, live PostgreSQL service, and project provisioning remain outstanding.

## Decisions

- BIM requests derive identity exclusively from an opaque server-issued Secure, HttpOnly, SameSite=Lax, host-only session cookie. Browser-supplied user IDs are never authority.
- Session and CSRF secrets use a cryptographically secure random source; only SHA-256 digests are persisted.
- Login requires an injected authoritative credential verifier and deployment-wide atomic rate limiter. The handler rejects foreign origins and requires a trusted reverse-proxy client-key resolver.
- GET /api/v1/auth/session validates the cookie and derives a stable, domain-separated CSRF token from the high-entropy session secret. This avoids cross-tab token invalidation; session revocation and expiry invalidate both. It returns the authenticated user ID and CSRF token only in a Cache-Control: no-store same-origin response.
- Logout requires both the opaque cookie and the current CSRF token, verifies both digests in the database, revokes the session and clears the cookie.
- The browser requests use credentials: include. CSRF state is held in memory; session authentication is never restored from localStorage or persisted Zustand state.
- BIM read/write access is checked against active project/model memberships. Model-specific membership takes precedence over inherited project membership. Viewers are read-only; editors, admins and owners can write.
- BIM write endpoints require exact Origin and a valid CSRF token.

## Required deployment integrations (not yet implemented)

1. Mount auth and BIM handlers in the real server runtime with strict route/method dispatch.
2. Connect an authoritative account store and secure password verifier, including account lifecycle, recovery and abuse controls.
3. Supply a distributed rate limiter and trusted proxy identity resolver. The current PostgreSQL limiter is atomic and shared across API instances; client, global-account and client/account ceilings are enforced. Rate-limit identifiers are currently SHA-256 pseudonyms, not keyed HMACs; protect the database and consider keyed pseudonymization with managed secret rotation before production. The trusted proxy resolver and its deployment allowlist are still outstanding.
4. Apply migrations to managed PostgreSQL and verify database roles, TLS, backups and restore.
5. Connect account profile and registration APIs; registration is deliberately disabled until a real account lifecycle is provided.
6. Implement and verify project membership administration and account-to-project provisioning.
7. Run live integration, concurrency, security and end-to-end acceptance tests.

No production readiness claim is made until these integrations are deployed and verified.
