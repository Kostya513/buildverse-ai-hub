import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BimSessionDigest } from "./PostgresBimAccessControl";
export interface PostgresBimSessionServiceOptions { pool: BimSqlPool; digest: BimSessionDigest; randomBytes?: (length: number) => Uint8Array; now?: () => Date; sessionTtlSeconds?: number }
export interface IssuedBimSession { sessionToken: string; csrfToken: string; userId: string; expiresAt: string }
export interface RefreshedBimSession { csrfToken: string; userId: string; expiresAt: string }
const secureRandomBytes = (length: number): Uint8Array => {
  if (!globalThis.crypto?.getRandomValues) throw new Error("A cryptographically secure random source is required");
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
};
const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const validDigest = (value: string): string => {
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error("Session digest provider must return a SHA-256 hex digest");
  return value.toLowerCase();
};
const safeEqual = (left: string, right: string): boolean => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
};
/** Server-side lifecycle for opaque sessions; credentials are verified by the account service. */
export class PostgresBimSessionService {
  private readonly pool: BimSqlPool; private readonly digest: BimSessionDigest;
  private readonly randomBytes: (length: number) => Uint8Array; private readonly now: () => Date; private readonly ttl: number;
  constructor(options: PostgresBimSessionServiceOptions) {
    this.pool = options.pool; this.digest = options.digest; this.randomBytes = options.randomBytes ?? secureRandomBytes;
    this.now = options.now ?? (() => new Date()); this.ttl = options.sessionTtlSeconds ?? 60 * 60 * 12;
    if (!Number.isInteger(this.ttl) || this.ttl < 300 || this.ttl > 60 * 60 * 24 * 30) throw new Error("Session TTL must be between five minutes and thirty days");
  }
  private createToken(): string {
    const token = toHex(this.randomBytes(32));
    if (!/^[a-f0-9]{64}$/i.test(token)) throw new Error("Secure random source returned an invalid token");
    return token;
  }
  private async deriveCsrfToken(sessionToken: string): Promise<string> {
    // Derive a stable, domain-separated CSRF token from the 256-bit session
    // secret. Session bootstrap is therefore idempotent across tabs and races.
    return validDigest(await this.digest.digest(`buildverse-csrf-v1:${sessionToken}`));
  }
  async issueForAuthenticatedUser(userId: string, expectedCredentialVersion?: string): Promise<IssuedBimSession> {
    const subject = userId.trim();
    if (!subject || subject.length > 256) throw new Error("A verified account user ID is required");
    const sessionToken = this.createToken(); const csrfToken = await this.deriveCsrfToken(sessionToken);
    const tokenHash = validDigest(await this.digest.digest(sessionToken)); const csrfHash = validDigest(await this.digest.digest(csrfToken));
    const createdAt = this.now(); const expiresAt = new Date(createdAt.getTime() + this.ttl * 1000);
    if (!Number.isFinite(expiresAt.getTime())) throw new Error("Session expiry is invalid");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const account = await client.query<{ user_id: string }>(
        `SELECT user_id FROM buildverse_account_credentials
          WHERE user_id = $1 AND status = 'active'
            AND ($2::text IS NULL OR password_hash = $2)
          LIMIT 1 FOR SHARE`,
        [subject, expectedCredentialVersion ?? null],
      );
      if (!account.rows[0]) throw new Error("The account is inactive or its credentials changed during authentication");
      await client.query(`INSERT INTO buildverse_auth_sessions (token_hash, user_id, csrf_token_hash, created_at, expires_at) VALUES ($1, $2, $3, $4, $5)`,
        [tokenHash, subject, csrfHash, createdAt.toISOString(), expiresAt.toISOString()]);
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve the original failure */ }
      throw error;
    } finally { client.release(); }
    return { sessionToken, csrfToken, userId: subject, expiresAt: expiresAt.toISOString() };
  }
  async refreshCsrfToken(sessionToken: string): Promise<RefreshedBimSession | null> {
    if (!sessionToken || sessionToken.length < 32 || sessionToken.length > 512) return null;
    const tokenHash = validDigest(await this.digest.digest(sessionToken)); const csrfToken = await this.deriveCsrfToken(sessionToken);
    const csrfHash = validDigest(await this.digest.digest(csrfToken)); const now = this.now().toISOString();
    const client = await this.pool.connect();
    try {
      const result = await client.query<{ user_id: string; expires_at: string | Date }>(
        `UPDATE buildverse_auth_sessions SET csrf_token_hash = $2, last_seen_at = $3
          WHERE token_hash = $1
            AND revoked_at IS NULL
            AND expires_at > $3
            AND EXISTS (
              SELECT 1
                FROM buildverse_account_credentials AS account
               WHERE account.user_id = buildverse_auth_sessions.user_id
                 AND account.status = 'active'
            )
          RETURNING user_id, expires_at`,
        [tokenHash, csrfHash, now]);
      const row = result.rows[0];
      if (!row?.user_id?.trim()) return null;
      return { csrfToken, userId: row.user_id, expiresAt: new Date(row.expires_at).toISOString() };
    } finally { client.release(); }
  }
  async revokeSession(sessionToken: string, csrfToken: string): Promise<boolean> {
    if (!sessionToken || sessionToken.length < 32 || sessionToken.length > 512 || !csrfToken || csrfToken.length < 32 || csrfToken.length > 512) return false;
    const tokenHash = validDigest(await this.digest.digest(sessionToken)); const csrfHash = validDigest(await this.digest.digest(csrfToken));
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `UPDATE buildverse_auth_sessions SET revoked_at = $3
          WHERE token_hash = $1 AND csrf_token_hash = $2 AND revoked_at IS NULL AND expires_at > $3`,
        [tokenHash, csrfHash, this.now().toISOString()]);
      return result.rowCount === 1;
    } finally { client.release(); }
  }
}
export const buildverseSessionCookie = (sessionToken: string, maxAgeSeconds: number): string => {
  if (!/^[a-f0-9]{64}$/i.test(sessionToken) || !Number.isInteger(maxAgeSeconds) || maxAgeSeconds <= 0) throw new Error("Invalid session cookie parameters");
  return `__Host-buildverse_session=${sessionToken}; Path=/; Max-Age=${maxAgeSeconds}; Secure; HttpOnly; SameSite=Lax`;
};
