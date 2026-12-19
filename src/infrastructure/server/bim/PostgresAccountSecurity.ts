import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { AccountCredentialVerifier, AuthRateLimiter, VerifiedAccountIdentity } from "./createBimAuthRequestHandler";

interface AccountCredentialRow { user_id: string; password_hash: string; status: string }
export interface PasswordHashVerifier { verify(password: string, encodedHash: string): Promise<boolean> }
export interface PostgresAccountCredentialVerifierOptions { pool: BimSqlPool; passwords: PasswordHashVerifier }

/** Reads only active, server-provisioned accounts; never accepts a user ID from a request. */
const DUMMY_ACCOUNT_PASSWORD_HASH = "bv-pbkdf2-sha256$310000$AAECAwQFBgcICQoLDA0ODw$4NwluSYjNBM2XAc8_D60ozh-bLGEiQRvoXt4uRTlF9I";

export class PostgresAccountCredentialVerifier implements AccountCredentialVerifier {
  constructor(private readonly options: PostgresAccountCredentialVerifierOptions) {}
  async verify(email: string, password: string): Promise<VerifiedAccountIdentity | null> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || normalizedEmail.length > 254 || !password) return null;
    const client = await this.options.pool.connect();
    try {
      const result = await client.query<AccountCredentialRow>(
        `SELECT user_id, password_hash, status
           FROM buildverse_account_credentials
          WHERE email_normalized = $1
          LIMIT 1`,
        [normalizedEmail],
      );
      const account = result.rows[0];
      // Match PBKDF2 work for unknown and inactive accounts to reduce timing leaks.
      if (!account || account.status !== "active") {
        await this.options.passwords.verify(password, DUMMY_ACCOUNT_PASSWORD_HASH);
        return null;
      }
      const valid = await this.options.passwords.verify(password, account.password_hash);
      return valid && account.user_id.trim() ? { userId: account.user_id, credentialVersion: account.password_hash } : null;
    } finally { client.release(); }
  }
}

export interface PostgresAuthRateLimiterOptions {
  pool: BimSqlPool;
  maxAttempts?: number;
  windowSeconds?: number;
  now?: () => Date;
}

/** Atomic, cross-instance fixed-window limiter backed by PostgreSQL. */
export class PostgresAuthRateLimiter implements AuthRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowSeconds: number;
  private readonly now: () => Date;
  constructor(private readonly options: PostgresAuthRateLimiterOptions) {
    this.maxAttempts = options.maxAttempts ?? 8;
    this.windowSeconds = options.windowSeconds ?? 900;
    this.now = options.now ?? (() => new Date());
    if (!Number.isInteger(this.maxAttempts) || this.maxAttempts < 1 || this.maxAttempts > 1000) throw new Error("Invalid authentication attempt limit");
    if (!Number.isInteger(this.windowSeconds) || this.windowSeconds < 60 || this.windowSeconds > 86400) throw new Error("Invalid authentication rate-limit window");
  }
  async consume(key: string): Promise<boolean> {
    const normalized = key.trim();
    if (!normalized || normalized.length > 512) throw new Error("Invalid authentication rate-limit key");
    const now = this.now();
    const windowStart = new Date(Math.floor(now.getTime() / (this.windowSeconds * 1000)) * this.windowSeconds * 1000);
    const client = await this.options.pool.connect();
    try {
      // Opportunistically bound table growth without making login latency depend
      // on a full-table cleanup. Each request removes at most 100 expired rows.
      await client.query(
        `DELETE FROM buildverse_auth_rate_limits
          WHERE ctid IN (
            SELECT ctid FROM buildverse_auth_rate_limits
             WHERE expires_at <= $1
             LIMIT 100
          )`,
        [now.toISOString()],
      );
      const result = await client.query<{ attempt_count: number | string }>(
        `INSERT INTO buildverse_auth_rate_limits (rate_key, window_started_at, attempt_count, expires_at)
         VALUES ($1, $2, 1, $3)
         ON CONFLICT (rate_key, window_started_at)
         DO UPDATE SET attempt_count = buildverse_auth_rate_limits.attempt_count + 1,
                       expires_at = EXCLUDED.expires_at
         RETURNING attempt_count`,
        [normalized, windowStart.toISOString(), new Date(windowStart.getTime() + this.windowSeconds * 1000).toISOString()],
      );
      const attempts = Number(result.rows[0]?.attempt_count);
      return Number.isSafeInteger(attempts) && attempts >= 1 && attempts <= this.maxAttempts;
    } finally { client.release(); }
  }
}

/** PBKDF2-SHA-256 password format: bv-pbkdf2-sha256$iterations$salt-base64url$hash-base64url. */
export class WebCryptoPasswordHashVerifier implements PasswordHashVerifier {
  private readonly cryptoProvider: Crypto;
  constructor(cryptoProvider: Crypto = globalThis.crypto) {
    if (!cryptoProvider?.subtle) throw new Error("Web Crypto is required for password verification");
    this.cryptoProvider = cryptoProvider;
  }
  async verify(password: string, encodedHash: string): Promise<boolean> {
    const decode = (value: string): Uint8Array | null => {
      if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
      try {
        const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
        const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
        return Uint8Array.from(binary, (character) => character.charCodeAt(0));
      } catch { return null; }
    };
    const parts = encodedHash.split("$");
    const iterations = Number(parts[1]);
    const salt = parts.length === 4 && parts[0] === "bv-pbkdf2-sha256" &&
      Number.isInteger(iterations) && iterations >= 310000 && iterations <= 2000000
      ? decode(parts[2]) : null;
    const expected = salt ? decode(parts[3]) : null;
    const validFormat = !!salt && salt.length >= 16 && salt.length <= 64 &&
      !!expected && expected.length === 32;
    // Corrupt/unsupported stored hashes must not become a fast account-enumeration
    // path. Perform the same minimum PBKDF2 work as a normal credential check.
    const workSalt = validFormat ? salt! : decode("AAECAwQFBgcICQoLDA0ODw")!;
    const workIterations = validFormat ? iterations : 310000;
    const workExpected = validFormat ? expected! : new Uint8Array(32);
    const key = await this.cryptoProvider.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await this.cryptoProvider.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: workSalt, iterations: workIterations }, key, 256);
    const actual = new Uint8Array(bits);
    let difference = 0;
    for (let index = 0; index < 32; index += 1) difference |= actual[index] ^ workExpected[index];
    return validFormat && difference === 0;
  }
}
