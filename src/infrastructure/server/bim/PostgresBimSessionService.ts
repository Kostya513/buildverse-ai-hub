import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BimSessionDigest } from "./PostgresBimAccessControl";

export interface PostgresBimSessionServiceOptions {
  pool: BimSqlPool;
  digest: BimSessionDigest;
  randomBytes?: (length: number) => Uint8Array;
  now?: () => Date;
  sessionTtlSeconds?: number;
}

export interface IssuedBimSession {
  /** Return this value only to the trusted HTTP layer for a Set-Cookie header. */
  sessionToken: string;
  /** Return to the authenticated client in a no-store response for X-CSRF-Token. */
  csrfToken: string;
  expiresAt: string;
}

const secureRandomBytes = (length: number): Uint8Array => {
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error("A cryptographically secure random source is required");
  }
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
};

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const validDigest = (value: string): string => {
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error("Session digest provider must return a SHA-256 hex digest");
  return value.toLowerCase();
};

/**
 * Low-level session lifecycle for a trusted account service.
 * It does not authenticate passwords, accept browser-supplied user IDs,
 * or expose the raw session cookie through a browser-facing response.
 */
export class PostgresBimSessionService {
  private readonly pool: BimSqlPool;
  private readonly digest: BimSessionDigest;
  private readonly randomBytes: (length: number) => Uint8Array;
  private readonly now: () => Date;
  private readonly ttl: number;

  constructor(options: PostgresBimSessionServiceOptions) {
    this.pool = options.pool;
    this.digest = options.digest;
    this.randomBytes = options.randomBytes ?? secureRandomBytes;
    this.now = options.now ?? (() => new Date());
    this.ttl = options.sessionTtlSeconds ?? 60 * 60 * 12;
    if (!Number.isInteger(this.ttl) || this.ttl < 300 || this.ttl > 60 * 60 * 24 * 30) {
      throw new Error("Session TTL must be between five minutes and thirty days");
    }
  }

  async issueForAuthenticatedUser(userId: string): Promise<IssuedBimSession> {
    const subject = userId.trim();
    if (!subject || subject.length > 256) throw new Error("A verified account user ID is required");
    const sessionToken = toHex(this.randomBytes(32));
    const csrfToken = toHex(this.randomBytes(32));
    if (sessionToken === csrfToken) throw new Error("Session and CSRF tokens must be independent");
    if (!/^[a-f0-9]{64}$/i.test(sessionToken) || !/^[a-f0-9]{64}$/i.test(csrfToken)) {
      throw new Error("Secure random source returned an invalid token");
    }
    const tokenHash = validDigest(await this.digest.digest(sessionToken));
    const csrfHash = validDigest(await this.digest.digest(csrfToken));
    const createdAt = this.now();
    const expiresAt = new Date(createdAt.getTime() + this.ttl * 1000);
    if (!Number.isFinite(expiresAt.getTime())) throw new Error("Session expiry is invalid");

    const client = await this.pool.connect();
    try {
      await client.query(
        `INSERT INTO buildverse_auth_sessions
          (token_hash, user_id, csrf_token_hash, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [tokenHash, subject, csrfHash, createdAt.toISOString(), expiresAt.toISOString()],
      );
    } finally {
      client.release();
    }
    return { sessionToken, csrfToken, expiresAt: expiresAt.toISOString() };
  }

  async revokeSession(sessionToken: string): Promise<void> {
    if (!sessionToken || sessionToken.length < 32 || sessionToken.length > 512) return;
    const tokenHash = validDigest(await this.digest.digest(sessionToken));
    const client = await this.pool.connect();
    try {
      await client.query(
        `UPDATE buildverse_auth_sessions
            SET revoked_at = $2
          WHERE token_hash = $1 AND revoked_at IS NULL`,
        [tokenHash, this.now().toISOString()],
      );
    } finally {
      client.release();
    }
  }
}

export const buildverseSessionCookie = (sessionToken: string, maxAgeSeconds: number): string => {
  if (!/^[a-f0-9]{64}$/i.test(sessionToken) || !Number.isInteger(maxAgeSeconds) || maxAgeSeconds <= 0) {
    throw new Error("Invalid session cookie parameters");
  }
  return `__Host-buildverse_session=${sessionToken}; Path=/; Max-Age=${maxAgeSeconds}; Secure; HttpOnly; SameSite=Lax`;
};
