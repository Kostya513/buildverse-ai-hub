# ADR-0003: Server authentication and BIM access control

## Status

Implemented as server components with automated unit coverage, but not deployed or production-operational. The real application runtime, authoritative account service, distributed rate limiter, live PostgreSQL service and frontend integration remain outstanding.

## Decisions

- BIM requests derive identity exclusively from an opaque server-issued Secure, HttpOnly, SameSite=Lax, host-only session cookie. Browser-supplied user IDs are never authority.
- Session and CSRF secrets use a cryptographically secure random source; only SHA-256 digests are persisted.
- Login requires an injected authoritative credential verifier and deployment-wide atomic rate limiter. The handler rejects foreign origins and requires a trusted reverse-proxy client-key resolver.
- GET /api/v1/auth/session validates the cookie and rotates the CSRF secret, returning it only in a Cache-Control: no-store response. Foreign Origin and cross-site Fetch Metadata are rejected; invalid sessions are cleared.
- Logout revokes the server-side session and clears the cookie.
- BIM read/write access is checked against active project/model memberships. Model-specific membership takes precedence over inherited project membership. Viewers are read-only; editors, admins and owners can write.
- BIM write endpoints require exact Origin and a valid CSRF token.

## Required deployment integrations (not yet implemented)

1. Mount auth and BIM handlers in the real server runtime with strict route/method dispatch.
2. Connect an authoritative account store and secure password verifier, including account lifecycle, recovery and abuse controls.
3. Supply a distributed rate limiter and trusted proxy identity resolver.
4. Apply migrations to managed PostgreSQL and verify database roles, TLS, backups and restore.
5. Connect frontend login/logout/session bootstrap with credentials: include; keep CSRF state in memory and never persist session secrets in localStorage.
6. Implement and verify project membership administration and account-to-project provisioning.
7. Run live integration, concurrency, security and end-to-end acceptance tests.

No production readiness claim is made until these integrations are deployed and verified.
