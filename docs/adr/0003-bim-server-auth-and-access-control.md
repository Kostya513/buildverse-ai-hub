# ADR 0003: BIM server sessions and project authorization

## Decision

The BIM HTTP API resolves identity only from an opaque server-issued session
cookie. The browser never supplies an owner/user ID. PostgreSQL stores the
SHA-256 digest of the session token and the CSRF token digest, not raw tokens.
Write requests require the configured exact origin and a matching
`X-CSRF-Token`. Expired and revoked sessions are rejected.

BIM read and write permissions are checked on every repository operation
against `buildverse_project_memberships`. Project/model roles are explicit:
owner, admin, editor and viewer. Viewers may read; only owner/admin/editor may
write. A null model scope grants the role at project level; a non-null scope
limits it to one BIM model. When both scopes match, the explicit model-level
membership takes precedence over the inherited project-level role, including
when the model-level role is more restrictive.

## Implemented foundation

- `PostgresBimSessionService` issues cryptographically random session and
  CSRF tokens for an already authenticated account subject, stores only their
  SHA-256 digests and supports revocation.
- `buildverseSessionCookie` builds a host-only Secure, HttpOnly,
  SameSite=Lax cookie.
- `PostgresBimSessionAuthenticator` validates active sessions, exact Origin
  and CSRF on writes.
- `PostgresBimRevisionAccessControl` enforces project/model membership roles.
- Unit tests cover session issuance/revocation, cookie flags, origin/CSRF,
  expiry/revocation and role enforcement. These tests use a SQL test double,
  not a live PostgreSQL server.

## Remaining production integration requirements

- A trusted account identity provider/service must verify credentials and
  return the authenticated account subject. The session service deliberately
  does not accept a browser-supplied user ID and does not implement password
  verification itself.
- Account registration, email verification, password reset, credential
  storage/hashing, abuse/rate limiting and account recovery are not implemented.
- Session issue/revoke HTTP routes and cookie/CSRF delivery are not mounted in
  an executable server runtime. The current repository frontend still has a
  local demo auth context; it is not connected to these server services.
- A real PostgreSQL driver/pool, deployed database, applied migrations,
  trusted project-membership management service and runtime configuration
  remain required.
- Existing local demo authentication/profile persistence is not production
  identity or persistence and must never be treated as such.

## Operational and security requirements

- The account service must issue high-entropy tokens, store only SHA-256
  digests, rotate/revoke sessions and use the host-only cookie flags above.
- The deployment must provide the canonical HTTPS origin.
- Membership grants/revocations must be performed by a trusted server-side
  project service and audited. No browser-facing database credentials.
- Apply migrations `20261219_001_bim_revision_storage.sql` and
  `20261219_002_bim_access_control.sql` through a deployment migration
  runner after reviewing the target PostgreSQL version.
- Never expose the raw session token except through the trusted HTTP layer's
  Set-Cookie response. CSRF token delivery must use a no-store response.
