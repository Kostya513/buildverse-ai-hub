// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresBimRevisionAccessControl, PostgresBimSessionAuthenticator } from "./PostgresBimAccessControl";

const createPool = (rows: unknown[]) => {
  const queryMock = vi.fn(async <Row = Record<string, unknown>>(
    _sql: string,
    _values?: readonly unknown[],
  ) => ({ rows: rows as Row[], rowCount: rows.length }));
  const release = vi.fn();
  const client: BimSqlClient = {
    query: queryMock as unknown as BimSqlClient["query"],
    release,
  };
  const pool: BimSqlPool = { connect: async () => client };
  return { pool, query: queryMock, release };
};

const digest = { digest: async (value: string) => value === "session-token-012345678901234567890123456789"
  ? "a".repeat(64)
  : value === "csrf-token-012345678901234567890123456789" ? "b".repeat(64) : "c".repeat(64) };

describe("PostgresBimSessionAuthenticator", () => {
  it("rejects a write with an absent or foreign Origin before querying sessions", async () => {
    const db = createPool([{ user_id: "user-1", csrf_token_hash: "b".repeat(64), expires_at: "2027-01-01T00:00:00Z", revoked_at: null }]);
    const auth = new PostgresBimSessionAuthenticator({
      pool: db.pool, digest, expectedOrigin: "https://app.buildverse.test",
      now: () => new Date("2026-12-19T12:00:00Z"),
    });
    const request = new Request("https://app.buildverse.test/api/v1/bim", {
      headers: { cookie: "__Host-buildverse_session=session-token-012345678901234567890123456789", origin: "https://evil.test", "x-csrf-token": "csrf-token-012345678901234567890123456789" },
    });
    await expect(auth.authenticate(request, "write")).resolves.toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });

  it("resolves only a valid active server session and requires the CSRF digest for writes", async () => {
    const db = createPool([{ user_id: "user-1", csrf_token_hash: "b".repeat(64), expires_at: "2027-01-01T00:00:00Z", revoked_at: null }]);
    const auth = new PostgresBimSessionAuthenticator({
      pool: db.pool, digest, expectedOrigin: "https://app.buildverse.test",
      now: () => new Date("2026-12-19T12:00:00Z"),
    });
    const headers = {
      cookie: "__Host-buildverse_session=session-token-012345678901234567890123456789",
      origin: "https://app.buildverse.test",
      "x-csrf-token": "csrf-token-012345678901234567890123456789",
    };
    await expect(auth.authenticate(new Request("https://app.buildverse.test/api/v1/bim", { headers }), "write"))
      .resolves.toEqual({ ownerId: "user-1" });
    expect(db.query.mock.calls[0][0]).toContain("buildverse_account_credentials");
    expect(db.query.mock.calls[0][0]).toContain("account.status = 'active'");
    await expect(auth.authenticate(new Request("https://app.buildverse.test/api/v1/bim", {
      headers: { ...headers, "x-csrf-token": "wrong-token" },
    }), "write")).resolves.toBeNull();
    expect(db.release).toHaveBeenCalledTimes(2);
  });

  it("rejects sessions with an invalid expiry timestamp", async () => {
    const db = createPool([{ user_id: "user-1", csrf_token_hash: "b".repeat(64), expires_at: "not-a-date", revoked_at: null }]);
    const auth = new PostgresBimSessionAuthenticator({
      pool: db.pool, digest, expectedOrigin: "https://app.buildverse.test",
      now: () => new Date("2026-12-19T12:00:00Z"),
    });
    await expect(auth.authenticate(new Request("https://app.buildverse.test", {
      headers: { cookie: "__Host-buildverse_session=session-token-012345678901234567890123456789" },
    }), "read")).resolves.toBeNull();
    expect(db.release).toHaveBeenCalledTimes(1);
  });

  it("rejects expired and revoked sessions", async () => {
    const expired = createPool([{ user_id: "user-1", csrf_token_hash: "b".repeat(64), expires_at: "2026-12-18T00:00:00Z", revoked_at: null }]);
    const auth = new PostgresBimSessionAuthenticator({
      pool: expired.pool, digest, expectedOrigin: "https://app.buildverse.test",
      now: () => new Date("2026-12-19T12:00:00Z"),
    });
    await expect(auth.authenticate(new Request("https://app.buildverse.test", {
      headers: { cookie: "__Host-buildverse_session=session-token-012345678901234567890123456789" },
    }), "read")).resolves.toBeNull();
    const revoked = createPool([{ user_id: "user-1", csrf_token_hash: "b".repeat(64), expires_at: "2027-01-01T00:00:00Z", revoked_at: "2026-12-18T00:00:00Z" }]);
    const revokedAuth = new PostgresBimSessionAuthenticator({
      pool: revoked.pool, digest, expectedOrigin: "https://app.buildverse.test",
    });
    await expect(revokedAuth.authenticate(new Request("https://app.buildverse.test", {
      headers: { cookie: "__Host-buildverse_session=session-token-012345678901234567890123456789" },
    }), "read")).resolves.toBeNull();
  });
});

describe("PostgresBimRevisionAccessControl", () => {
  it("allows viewer reads but denies viewer writes", async () => {
    const db = createPool([{ role: "viewer" }]);
    const access = new PostgresBimRevisionAccessControl(db.pool);
    await expect(access.assertCanRead("user-1", "project-1", "model-1")).resolves.toBeUndefined();
    await expect(access.assertCanWrite("user-1", "project-1", "model-1")).rejects.toThrow(/Forbidden/);
    expect(db.query.mock.calls.filter(([sql]) => sql === "BEGIN")).toHaveLength(2);
    expect(db.query.mock.calls.filter(([sql]) => sql === "COMMIT")).toHaveLength(1);
    expect(db.query.mock.calls.filter(([sql]) => sql === "ROLLBACK")).toHaveLength(1);
    expect(db.release).toHaveBeenCalledTimes(2);
  });

  it("prioritizes an explicit model membership over inherited project membership", async () => {
    const db = createPool([{ role: "viewer" }]);
    const access = new PostgresBimRevisionAccessControl(db.pool);
    await expect(access.assertCanWrite("user-1", "project-1", "model-1")).rejects.toThrow(/Forbidden/);
    const sql = db.query.mock.calls.find(([statement]) => statement.includes("model_id = $3"))?.[0] ?? "";
    const modelScopeOrder = sql.indexOf("model_id = $3");
    const roleOrder = sql.indexOf("CASE role");
    expect(modelScopeOrder).toBeGreaterThanOrEqual(0);
    expect(roleOrder).toBeGreaterThan(modelScopeOrder);
  });

  it("denies missing project membership", async () => {
    const db = createPool([]);
    const access = new PostgresBimRevisionAccessControl(db.pool);
    await expect(access.assertCanRead("user-1", "project-1", "model-1")).rejects.toThrow(/Forbidden/);
  });
});
