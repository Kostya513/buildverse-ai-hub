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
limits it to one BIM model.

## Operational requirements

- The account service must generate high-entropy random session and CSRF
  tokens, store only their SHA-256 digests, rotate/revoke sessions and set
  `__Host-buildverse_session` with Secure, HttpOnly, SameSite=Lax and Path=/.
- The deployment must provide the canonical HTTPS origin.
- Membership grants/revocations must be performed by a trusted server-side
  project service and audited. No browser-facing database credentials.
- Apply migration `20261219_002_bim_access_control.sql` through the deployment
  migration runner, after reviewing the database's PostgreSQL version.
- Existing local demo authentication is not a production identity provider.
  This adapter does not implement account registration, password verification,
  email verification, session issuance or deployment/runtime mounting. Those
  remain integration requirements and must not be represented as complete.

## Security boundary

The adapter rejects missing, malformed, expired and revoked sessions. Writes
also reject missing/mismatched Origin and CSRF tokens. Project membership is
rechecked in the BIM repository access-control boundary. The session lookup
does not trust request body/query identity fields.
