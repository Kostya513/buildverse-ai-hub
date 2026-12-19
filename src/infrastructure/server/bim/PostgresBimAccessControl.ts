import type { BimRevisionAccessControl, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

export interface BimSessionDigest {
  digest(token: string): Promise<string>;
}

export interface PostgresBimSessionAuthenticatorOptions {
  pool: BimSqlPool;
  digest: BimSessionDigest;
  expectedOrigin: string;
  cookieName?: string;
  now?: () => Date;
}

interface SessionRow {
  user_id: string;
  csrf_token_hash: string;
  expires_at: string | Date;
  revoked_at: string | Date | null;
}

const safeEqual = (left: string, right: string): boolean => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
};

const readCookie = (header: string | null, name: string): string | null => {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      const value = decodeURIComponent(part.slice(separator + 1).trim());
      return value || null;
    } catch {
      return null;
    }
  }
  return null;
};

/**
 * Resolves opaque, server-issued session cookies against PostgreSQL.
 * Session creation, email verification and password handling belong to the
 * account service; this adapter never accepts a user ID from the browser.
 */
export class PostgresBimSessionAuthenticator {
  private readonly pool: BimSqlPool;
  private readonly digest: BimSessionDigest;
  private readonly expectedOrigin: string;
  private readonly cookieName: string;
  private readonly now: () => Date;

  constructor(options: PostgresBimSessionAuthenticatorOptions) {
    const origin = new URL(options.expectedOrigin);
    if (origin.protocol !== "https:" && origin.hostname !== "localhost") {
      throw new Error("BIM session origin must use HTTPS");
    }
    this.pool = options.pool;
    this.digest = options.digest;
    this.expectedOrigin = origin.origin;
    this.cookieName = options.cookieName ?? "__Host-buildverse_session";
    if (this.cookieName.startsWith("__Host-") && options.cookieName && options.cookieName !== "__Host-buildverse_session") {
      throw new Error("Only the canonical BUILDVERSE host session cookie is supported");
    }
    this.now = options.now ?? (() => new Date());
  }

  async authenticate(request: Request, intent: "read" | "write"): Promise<{ ownerId: string } | null> {
    if (intent === "write") {
      const origin = request.headers.get("origin");
      if (!origin || origin !== this.expectedOrigin) return null;
    }
    const token = readCookie(request.headers.get("cookie"), this.cookieName);
    if (!token || token.length < 32 || token.length > 512) return null;

    const tokenHash = await this.digest.digest(token);
    if (!/^[a-f0-9]{64}$/i.test(tokenHash)) {
      throw new Error("Session digest provider must return a SHA-256 hex digest");
    }
    const client = await this.pool.connect();
    try {
      const result = await client.query<SessionRow>(
        `SELECT session.user_id, session.csrf_token_hash, session.expires_at, session.revoked_at
           FROM buildverse_auth_sessions AS session
          WHERE session.token_hash = $1
            AND EXISTS (
              SELECT 1
                FROM buildverse_account_credentials AS account
               WHERE account.user_id = session.user_id
                 AND account.status = 'active'
            )
          LIMIT 1`,
        [tokenHash.toLowerCase()],
      );
      const session = result.rows[0];
      const expiresAt = session ? new Date(session.expires_at).getTime() : Number.NaN;
      if (!session || session.revoked_at || !Number.isFinite(expiresAt) || expiresAt <= this.now().getTime()) {
        return null;
      }
      if (!session.user_id?.trim()) return null;

      if (intent === "write") {
        const csrfToken = request.headers.get("x-csrf-token");
        if (!csrfToken || csrfToken.length < 32 || csrfToken.length > 512) return null;
        const csrfHash = await this.digest.digest(csrfToken);
        if (!safeEqual(session.csrf_token_hash.toLowerCase(), csrfHash.toLowerCase())) return null;
      }
      return { ownerId: session.user_id };
    } finally {
      client.release();
    }
  }
}

export class PostgresBimRevisionAccessControl implements BimRevisionAccessControl {
  constructor(private readonly pool: BimSqlPool) {}

  private async assertRole(
    userId: string,
    projectId: string,
    modelId: string,
    allowedRoles: readonly string[],
  ): Promise<void> {
    if (!userId.trim() || !projectId.trim() || !modelId.trim()) {
      throw new Error("Forbidden: project access scope is invalid");
    }
    const client = await this.pool.connect();
    try {
      const result = await client.query<{ role: string }>(
        `SELECT role
           FROM buildverse_project_memberships
          WHERE user_id = $1
            AND project_id = $2
            AND revoked_at IS NULL
            AND (model_id IS NULL OR (
              model_id = $3
              AND EXISTS (
                SELECT 1 FROM buildverse_project_memberships AS project_membership
                 WHERE project_membership.project_id = buildverse_project_memberships.project_id
                   AND project_membership.user_id = buildverse_project_memberships.user_id
                   AND project_membership.model_id IS NULL
                   AND project_membership.revoked_at IS NULL
              )
            ))
          ORDER BY
            CASE WHEN model_id = $3 THEN 1 ELSE 0 END DESC,
            CASE role
              WHEN 'owner' THEN 4
              WHEN 'admin' THEN 3
              WHEN 'editor' THEN 2
              WHEN 'viewer' THEN 1
              ELSE 0
            END DESC
          LIMIT 1`,
        [userId, projectId, modelId],
      );
      if (!result.rows[0] || !allowedRoles.includes(result.rows[0].role)) {
        throw new Error("Forbidden: project membership does not grant this BIM operation");
      }
    } finally {
      client.release();
    }
  }

  assertCanRead(userId: string, projectId: string, modelId: string): Promise<void> {
    return this.assertRole(userId, projectId, modelId, ["owner", "admin", "editor", "viewer"]);
  }

  assertCanWrite(userId: string, projectId: string, modelId: string): Promise<void> {
    return this.assertRole(userId, projectId, modelId, ["owner", "admin", "editor"]);
  }
}
