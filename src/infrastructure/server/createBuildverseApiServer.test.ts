import { describe, expect, it } from "vitest";
import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { createBuildverseApiServer } from "./createBuildverseApiServer";

describe("createBuildverseApiServer", () => {
  it("uses the built-in trusted-proxy resolver when no custom client resolver is supplied", async () => {
    const queries: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const pool = {
      connect: async () => ({
        query: async (sql: string, values?: readonly unknown[]) => {
          queries.push({ sql, values });
          if (sql.includes("buildverse_auth_rate_limits")) return { rows: [{ attempt_count: 1 }], rowCount: 1 };
          if (sql.includes("buildverse_account_credentials")) return { rows: [], rowCount: 0 };
          throw new Error("Unexpected SQL query");
        },
        release: () => undefined,
      }),
    } as unknown as BimSqlPool;
    const server = createBuildverseApiServer({
      pool,
      expectedOrigin: "https://buildverse.example",
      trustedProxyAddresses: ["10.0.0.10"],
      parser: {} as IfcParser,
    });

    const response = await server.handleRequest(new Request("https://buildverse.example/api/v1/auth/login", {
      method: "POST",
      headers: {
        origin: "https://buildverse.example",
        "content-type": "application/json",
        "x-buildverse-transport-peer-address": "203.0.113.8",
        "x-forwarded-for": "198.51.100.77",
      },
      body: JSON.stringify({ email: "person@example.com", password: "incorrect-password" }),
    }));

    expect(response.status).toBe(401);
    const clientRateLimitQuery = queries.find(({ sql }) =>
      sql.includes("INSERT INTO buildverse_auth_rate_limits"),
    );
    expect(clientRateLimitQuery).toBeDefined();
    const peerDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("203.0.113.8"));
    const peerKey = "login-client:" + Array.from(new Uint8Array(peerDigest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    expect(clientRateLimitQuery?.values?.[0]).toBe(peerKey);
    expect(clientRateLimitQuery?.values?.[0]).not.toContain("198.51.100.77");
  });

  it("composes authenticated account and BIM routes without local identity fallbacks", async () => {
    const pool = {
      connect: async () => { throw new Error("Database should not be reached by these requests"); },
    } as unknown as BimSqlPool;
    const server = createBuildverseApiServer({
      pool,
      expectedOrigin: "https://buildverse.example",
      trustedClientKey: () => "trusted-proxy:test",
      parser: {} as IfcParser,
    });

    const unauthenticated = await server.handleRequest(new Request("https://buildverse.example/api/v1/auth/session"));
    expect(unauthenticated.status).toBe(401);
    await expect(unauthenticated.json()).resolves.toMatchObject({ authenticated: false });

    const unknown = await server.handleRequest(new Request("https://buildverse.example/api/v1/unknown"));
    expect(unknown.status).toBe(404);
  });
});
