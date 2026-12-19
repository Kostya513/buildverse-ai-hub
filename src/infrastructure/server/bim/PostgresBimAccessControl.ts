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

  private async assertRoleWithinTransaction(
    client: import("@/infrastructure/bim/PostgresBimRevisionRepository").BimSqlClient,
    userId: string,
    projectId: string,
    modelId: string,
    allowedRoles: readonly string[],
  ): Promise<void> {
    if (!userId.trim() || !projectId.trim() || !modelId.trim()) {
      throw new Error("Forbidden: project access scope is invalid");
    }
    // Membership administration takes the matching exclusive project advisory lock.
    // Holding the shared variant until the caller's transaction ends serializes
    // both grants and revocations against BIM reads and writes.
    await client.query("SELECT pg_advisory_xact_lock_shared(hashtext($1))", [projectId]);
    // Keep the account active for the full BIM transaction. Account lifecycle
    // updates take a row-level write lock, so deactivation waits for in-flight
    // reads/writes and every subsequent operation observes the disabled status.
    const accountResult = await client.query<{ user_id: string }>(
      `SELECT user_id
         FROM buildverse_account_credentials
        WHERE user_id = $1 AND status = 'active'
        LIMIT 1
        FOR SHARE`,
      [userId],
    );
    if (!accountResult.rows[0]) {
      throw new Error("Forbidden: active account is required");
    }
    const projectResult = await client.query<{ role: string }>(
      `SELECT role
         FROM buildverse_project_memberships
        WHERE user_id = $1 AND project_id = $2
          AND model_id IS NULL AND revoked_at IS NULL
        ORDER BY CASE role
          WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END DESC
        LIMIT 1
        FOR SHARE`,
      [userId, projectId],
    );
    const projectMembership = projectResult.rows[0];
    if (!projectMembership) {
      throw new Error("Forbidden: active project membership is required");
    }
    const modelResult = await client.query<{ role: string }>(
      `SELECT role
         FROM buildverse_project_memberships
        WHERE user_id = $1 AND project_id = $2
          AND model_id = $3 AND revoked_at IS NULL
        ORDER BY CASE role
          WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 ELSE 0 END DESC
        LIMIT 1
        FOR SHARE`,
      [userId, projectId, modelId],
    );
    const effectiveRole = modelResult.rows[0]?.role ?? projectMembership.role;
    if (!allowedRoles.includes(effectiveRole)) {
      throw new Error("Forbidden: project membership does not grant this BIM operation");
    }
  }

  private async assertRole(
    userId: string,
    projectId: string,
    modelId: string,
    allowedRoles: readonly string[],
  ): Promise<void> {
    const client = await this.pool.connect();
    let transactionOpen = false;
    try {
      await client.query("BEGIN");
      transactionOpen = true;
      await this.assertRoleWithinTransaction(client, userId, projectId, modelId, allowedRoles);
      await client.query("COMMIT");
      transactionOpen = false;
    } catch (error) {
      if (transactionOpen) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  assertCanReadWithinTransaction(
    client: import("@/infrastructure/bim/PostgresBimRevisionRepository").BimSqlClient,
    userId: string, projectId: string, modelId: string,
  ): Promise<void> {
    return this.assertRoleWithinTransaction(client, userId, projectId, modelId, ["owner", "admin", "editor", "viewer"]);
  }

  assertCanWriteWithinTransaction(
    client: import("@/infrastructure/bim/PostgresBimRevisionRepository").BimSqlClient,
    userId: string, projectId: string, modelId: string,
  ): Promise<void> {
    return this.assertRoleWithinTransaction(client, userId, projectId, modelId, ["owner", "admin", "editor"]);
  }

  assertCanRead(userId: string, projectId: string, modelId: string): Promise<void> {
    return this.assertRole(userId, projectId, modelId, ["owner", "admin", "editor", "viewer"]);
  }

  assertCanWrite(userId: string, projectId: string, modelId: string): Promise<void> {
    return this.assertRole(userId, projectId, modelId, ["owner", "admin", "editor"]);
  }
}
