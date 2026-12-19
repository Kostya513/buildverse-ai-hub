// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresAccountCredentialVerifier, PostgresAuthRateLimiter, WebCryptoPasswordHashVerifier } from "./PostgresAccountSecurity";

const createPool = (rows: unknown[] = [], rowCount = rows.length) => {
  const query = vi.fn(async <Row = Record<string, unknown>>() => ({ rows: rows as Row[], rowCount }));
  const release = vi.fn();
  const client: BimSqlClient = { query: query as unknown as BimSqlClient["query"], release };
  const pool: BimSqlPool = { connect: async () => client };
  return { pool, query, release };
};

describe("PostgreSQL account security adapters", () => {
  it("verifies active account credentials using the stored PBKDF2-SHA-256 hash", async () => {
    const salt = new Uint8Array(16).fill(7);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("correct horse battery staple"), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 310000 }, key, 256);
    const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).split("+").join("-").split("/").join("_").replace(/=+$/g, "");
    const encoded = `bv-pbkdf2-sha256$310000$${base64url(salt)}$${base64url(new Uint8Array(bits))}`;
    const harness = createPool([{ user_id: "account-1", password_hash: encoded, status: "active" }]);
    const verifier = new PostgresAccountCredentialVerifier({ pool: harness.pool, passwords: new WebCryptoPasswordHashVerifier() });
    await expect(verifier.verify("USER@example.com", "correct horse battery staple")).resolves.toEqual({ userId: "account-1", credentialVersion: encoded });
    await expect(verifier.verify("user@example.com", "wrong password")).resolves.toBeNull();
    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining("buildverse_account_credentials"), ["user@example.com"]);
    expect(harness.release).toHaveBeenCalledTimes(2);
  });

  it("performs the minimum PBKDF2 work for malformed stored hashes instead of failing immediately", async () => {
    const deriveBits = vi.fn(async () => new Uint8Array(32).buffer);
    const cryptoProvider = {
      subtle: {
        importKey: vi.fn(async () => ({}) as CryptoKey),
        deriveBits,
      },
    } as unknown as Crypto;
    const verifier = new WebCryptoPasswordHashVerifier(cryptoProvider);
    await expect(verifier.verify("password", "corrupt-or-unsupported-hash")).resolves.toBe(false);
    expect(deriveBits).toHaveBeenCalledOnce();
    const call = deriveBits.mock.calls[0] as unknown as [Pbkdf2Params, CryptoKey, number];
    expect(call[0]).toMatchObject({
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 310000,
    });
    expect(call[0].salt).toHaveLength(16);
    expect(call[2]).toBe(256);
  });

  it("performs dummy PBKDF2 verification for unknown and inactive accounts", async () => {
    const passwords = { verify: vi.fn(async (_password: string, _encodedHash: string) => true) };
    const unknown = createPool([]);
    const verifier = new PostgresAccountCredentialVerifier({ pool: unknown.pool, passwords });
    await expect(verifier.verify("missing@example.com", "password")).resolves.toBeNull();
    expect(passwords.verify).toHaveBeenCalledOnce();
    expect(passwords.verify.mock.calls[0][1].startsWith("bv-pbkdf2-sha256$310000$")).toBe(true);

    const inactive = createPool([{ user_id: "account-1", password_hash: "stored-hash", status: "pending" }]);
    const inactiveVerifier = new PostgresAccountCredentialVerifier({ pool: inactive.pool, passwords });
    await expect(inactiveVerifier.verify("pending@example.com", "password")).resolves.toBeNull();
    expect(passwords.verify).toHaveBeenCalledTimes(2);
    const dummyHash = passwords.verify.mock.calls[0][1];
    await expect(new WebCryptoPasswordHashVerifier().verify("password", dummyHash)).resolves.toBe(false);
    await expect(new WebCryptoPasswordHashVerifier().verify("another password", dummyHash)).resolves.toBe(false);
  });

  it("uses an atomic database upsert and enforces the shared attempt threshold", async () => {
    const harness = createPool([{ attempt_count: 1 }]);
    const limiter = new PostgresAuthRateLimiter({ pool: harness.pool, maxAttempts: 2, windowSeconds: 900, now: () => new Date("2026-12-19T12:07:00.000Z") });
    await expect(limiter.consume("login:trusted-proxy:user@example.com")).resolves.toBe(true);
    expect(harness.query).toHaveBeenCalledWith(expect.stringContaining("ON CONFLICT"), [
      "login:trusted-proxy:user@example.com",
      "2026-12-19T12:00:00.000Z",
      "2026-12-19T12:15:00.000Z",
    ]);
    const limited = createPool([{ attempt_count: 3 }]);
    await expect(new PostgresAuthRateLimiter({ pool: limited.pool, maxAttempts: 2 }).consume("login:key")).resolves.toBe(false);
  });
});
