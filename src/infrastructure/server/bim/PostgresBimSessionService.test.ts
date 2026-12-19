// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { buildverseSessionCookie, PostgresBimSessionService } from "./PostgresBimSessionService";

const setup = (rows: unknown[] = [{ user_id: "verified-user" }]) => {
  const query = vi.fn(async (_sql: string, _values?: readonly unknown[]) => ({ rows, rowCount: 1 }));
  const release = vi.fn();
  const client: BimSqlClient = { query: query as unknown as BimSqlClient["query"], release };
  const pool: BimSqlPool = { connect: async () => client };
  return { pool, query, release };
};
const digest = { digest: async (value: string) => value === "token" ? "a".repeat(64) : value.startsWith("buildverse-csrf-v1:") ? "b".repeat(64) : "c".repeat(64) };
let randomSequence = 0;
const randomBytes = (length: number) => new Uint8Array(length).fill(++randomSequence);

describe("PostgresBimSessionService", () => {
  it("issues high-entropy opaque session and CSRF tokens and persists only digests", async () => {
    const db = setup();
    const service = new PostgresBimSessionService({
      pool: db.pool, digest, randomBytes,
      now: () => new Date("2026-12-19T12:00:00.000Z"),
      sessionTtlSeconds: 3600,
    });
    const issued = await service.issueForAuthenticatedUser("verified-user", "credential-hash-v1");
    expect(issued.sessionToken).toHaveLength(64);
    expect(issued.csrfToken).toHaveLength(64);
    expect(issued.expiresAt).toBe("2026-12-19T13:00:00.000Z");
    expect(db.query).toHaveBeenCalledTimes(4);
    expect(db.query.mock.calls[0][0]).toBe("BEGIN");
    expect(db.query.mock.calls[1][0]).toContain("status = 'active'");
    expect(db.query.mock.calls[1][0]).toContain("password_hash = $2");
    expect(db.query.mock.calls[1][1]).toEqual(["verified-user", "credential-hash-v1"]);
    expect(db.query.mock.calls[1][0]).toContain("FOR SHARE");
    const [sql, values] = db.query.mock.calls[2];
    expect(sql).toContain("INSERT INTO buildverse_auth_sessions");
    expect(db.query.mock.calls[3][0]).toBe("COMMIT");
    expect(values).toEqual(["c".repeat(64), "verified-user", "c".repeat(64), "2026-12-19T12:00:00.000Z", "2026-12-19T13:00:00.000Z"]);
    expect(values).not.toContain(issued.sessionToken);
    expect(values).not.toContain(issued.csrfToken);
    expect(db.release).toHaveBeenCalledOnce();
  });


  it("returns a stable CSRF token on repeated session bootstrap", async () => {
    const db = setup([{ user_id: "verified-user", expires_at: "2026-12-19T13:00:00.000Z" }]);
    const service = new PostgresBimSessionService({
      pool: db.pool, digest, randomBytes,
      now: () => new Date("2026-12-19T12:00:00.000Z"),
      sessionTtlSeconds: 3600,
    });
    const issued = await service.issueForAuthenticatedUser("verified-user");
    const first = await service.refreshCsrfToken(issued.sessionToken);
    const second = await service.refreshCsrfToken(issued.sessionToken);
    expect(first?.csrfToken).toBe(issued.csrfToken);
    expect(second?.csrfToken).toBe(issued.csrfToken);
    expect(db.query).toHaveBeenCalledTimes(6);
    const insertValues = db.query.mock.calls[2][1];
    const firstRefreshValues = db.query.mock.calls[4][1];
    const secondRefreshValues = db.query.mock.calls[5][1];
    expect(firstRefreshValues?.[1]).toBe(insertValues?.[2]);
    expect(secondRefreshValues?.[1]).toBe(insertValues?.[2]);
  });

  it("rejects an empty or untrusted account subject", async () => {
    const db = setup();
    const service = new PostgresBimSessionService({ pool: db.pool, digest, randomBytes });
    await expect(service.issueForAuthenticatedUser(" ")).rejects.toThrow(/verified account user ID/);
    expect(db.query).not.toHaveBeenCalled();
  });

  it("revokes a session by digest and always releases the connection", async () => {
    const db = setup();
    const service = new PostgresBimSessionService({
      pool: db.pool, digest, randomBytes,
      now: () => new Date("2026-12-19T12:00:00.000Z"),
    });
    await expect(service.revokeSession("valid-session-token-with-sufficient-length", "valid-csrf-token-with-sufficient-length")).resolves.toBe(true);
    expect(db.query).toHaveBeenCalledOnce();
    expect(db.query.mock.calls[0][0]).toContain("UPDATE buildverse_auth_sessions");
    expect(db.release).toHaveBeenCalledOnce();
  });

  it("sets a host-only secure HttpOnly cookie", () => {
    const cookie = buildverseSessionCookie("a".repeat(64), 3600);
    expect(cookie).toContain("__Host-buildverse_session=");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).not.toContain("Domain=");
  });
});
