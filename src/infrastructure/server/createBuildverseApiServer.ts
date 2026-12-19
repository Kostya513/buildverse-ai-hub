import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresAccountCredentialVerifier, PostgresAuthRateLimiter, WebCryptoPasswordHashVerifier, type PasswordHashVerifier } from "./bim/PostgresAccountSecurity";
import { PostgresBimRevisionAccessControl, PostgresBimSessionAuthenticator } from "./bim/PostgresBimAccessControl";
import { PostgresBimSessionService } from "./bim/PostgresBimSessionService";
import { createBimAuthRequestHandler } from "./bim/createBimAuthRequestHandler";
import { createBimRevisionServer } from "./bim/createBimRevisionServer";
import { createBuildverseApiRequestHandler } from "./createBuildverseApiRequestHandler";

export interface CreateBuildverseApiServerOptions {
  /** A real PostgreSQL driver-backed pool. No in-memory or demo fallback is provided. */
  pool: BimSqlPool;
  expectedOrigin: string;
  /** Must derive a stable key from trusted proxy metadata, never raw client headers. */
  trustedClientKey(request: Request): string | null;
  parser: IfcParser;
  passwordHashes?: PasswordHashVerifier;
  checksum?: (bytes: Uint8Array) => Promise<string>;
  randomBytes?: (length: number) => Uint8Array;
  now?: () => Date;
  sessionTtlSeconds?: number;
  maxAuthAttempts?: number;
  authRateWindowSeconds?: number;
  maxSourceBytes?: number;
}

const sha256Hex = async (value: string): Promise<string> => {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 is required by the BUILDVERSE API runtime");
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

/**
 * Production dependency composition for account sessions and BIM project access.
 * The hosting runtime still has to mount handleRequest and provide the real
 * PostgreSQL pool, verified account records, trusted proxy resolver and IFC WASM.
 */
export const createBuildverseApiServer = (options: CreateBuildverseApiServerOptions) => {
  const digest = { digest: sha256Hex };
  const sessions = new PostgresBimSessionService({
    pool: options.pool,
    digest,
    randomBytes: options.randomBytes,
    now: options.now,
    sessionTtlSeconds: options.sessionTtlSeconds,
  });
  const credentials = new PostgresAccountCredentialVerifier({
    pool: options.pool,
    passwords: options.passwordHashes ?? new WebCryptoPasswordHashVerifier(),
  });
  const rateLimiter = new PostgresAuthRateLimiter({
    pool: options.pool,
    maxAttempts: options.maxAuthAttempts,
    windowSeconds: options.authRateWindowSeconds,
    now: options.now,
  });
  const auth = createBimAuthRequestHandler({
    credentials,
    rateLimiter,
    sessions,
    expectedOrigin: options.expectedOrigin,
    trustedClientKey: options.trustedClientKey,
  });
  const bimAuthenticator = new PostgresBimSessionAuthenticator({
    pool: options.pool,
    digest,
    expectedOrigin: options.expectedOrigin,
    now: options.now,
  });
  const accessControl = new PostgresBimRevisionAccessControl(options.pool);
  const bim = createBimRevisionServer({
    pool: options.pool,
    authenticator: bimAuthenticator,
    accessControl,
    parser: options.parser,
    checksum: options.checksum,
    maxSourceBytes: options.maxSourceBytes,
  });
  return {
    handleRequest: createBuildverseApiRequestHandler({ auth, bim: bim.handleRequest }),
    revisions: bim.revisions,
    sessions,
    credentials,
    rateLimiter,
    accessControl,
  };
};
