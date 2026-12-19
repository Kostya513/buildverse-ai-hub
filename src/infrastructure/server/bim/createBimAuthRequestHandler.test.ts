// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { PostgresBimSessionService } from "./PostgresBimSessionService";
import { createBimAuthRequestHandler } from "./createBimAuthRequestHandler";

const createHarness = (overrides: Partial<{
  verify: (email: string, password: string) => Promise<{ userId: string } | null>;
  consume: (key: string) => Promise<boolean>;
  issue: (userId: string) => Promise<{ sessionToken: string; csrfToken: string; userId: string; expiresAt: string }>;
  revoke: (token: string, csrf: string) => Promise<boolean>;
  refresh: (token: string) => Promise<{ csrfToken: string; userId: string; expiresAt: string } | null>;
}> = {}) => {
  const verify = vi.fn(overrides.verify ?? (async () => ({ userId: "verified-user" })));
  const consume = vi.fn(overrides.consume ?? (async () => true));
  const issue = vi.fn(overrides.issue ?? (async () => ({
    sessionToken: "a".repeat(64),
    csrfToken: "b".repeat(64),
    userId: "verified-user",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  })));
  const revoke = vi.fn(overrides.revoke ?? (async () => true));
  const refresh = vi.fn(overrides.refresh ?? (async () => ({ csrfToken: "d".repeat(64), userId: "verified-user", expiresAt: new Date(Date.now() + 3600_000).toISOString() })));
  const sessions = {
    issueForAuthenticatedUser: issue,
    revokeSession: revoke,
    refreshCsrfToken: refresh,
  } as unknown as PostgresBimSessionService;
  const handler = createBimAuthRequestHandler({
    credentials: { verify },
    rateLimiter: { consume },
    sessions,
    expectedOrigin: "https://app.buildverse.test",
    trustedClientKey: () => "proxy-resolved-client",
  });
  const login = (body: unknown, headers: HeadersInit = {}) => handler(new Request(
    "https://app.buildverse.test/api/v1/auth/login",
    {
      method: "POST",
      headers: { origin: "https://app.buildverse.test", "content-type": "application/json", ...Object.fromEntries(new Headers(headers)) },
      body: JSON.stringify(body),
    },
  ));
  return { handler, login, verify, consume, issue, revoke, refresh };
};

describe("BIM account session HTTP handler", () => {
  it("issues a secure HttpOnly cookie only after trusted credential verification", async () => {
    const deps = createHarness();
    const response = await deps.login({ email: "USER@example.com", password: "correct-password" });
    expect(response.status).toBe(200);
    expect(deps.verify).toHaveBeenCalledWith("user@example.com", "correct-password");
    expect(deps.issue).toHaveBeenCalledWith("verified-user");
    expect(response.headers.get("set-cookie")).toContain("__Host-buildverse_session=");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(response.headers.get("cache-control")).toContain("no-store");
    const payload = await response.json() as { csrfToken: string };
    expect(payload.csrfToken).toBe("b".repeat(64));
  });

  it("applies both client-wide and per-account login rate limits", async () => {
    const deps = createHarness();
    const response = await deps.login({ email: "user@example.com", password: "correct-password" });
    expect(response.status).toBe(200);
    const digest = async (value: string): Promise<string> => {
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
      return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
    };
    const clientDigest = await digest("proxy-resolved-client");
    const accountDigest = await digest("user@example.com");
    expect(deps.consume.mock.calls).toEqual([
      [`login-client:${clientDigest}`],
      [`login-account:${accountDigest}`],
      [`login-client-account:${clientDigest}:${accountDigest}`],
    ]);

    const blocked = createHarness({ consume: async (key) => !key.startsWith("login-client:") });
    expect((await blocked.login({ email: "other@example.com", password: "password" })).status).toBe(429);
    expect(blocked.verify).not.toHaveBeenCalled();
    expect(blocked.consume).toHaveBeenCalledOnce();

    const accountBlocked = createHarness({ consume: async (key) => !key.startsWith("login-account:") });
    expect((await accountBlocked.login({ email: "user@example.com", password: "password" })).status).toBe(429);
    expect(accountBlocked.verify).not.toHaveBeenCalled();
    expect(accountBlocked.consume).toHaveBeenCalledTimes(2);
  });

  it("does not issue a session for invalid credentials or rate-limited requests", async () => {
    const invalid = createHarness({ verify: async () => null });
    expect((await invalid.login({ email: "user@example.com", password: "bad" })).status).toBe(401);
    expect(invalid.issue).not.toHaveBeenCalled();

    const limited = createHarness({ consume: async () => false });
    expect((await limited.login({ email: "user@example.com", password: "bad" })).status).toBe(429);
    expect(limited.verify).not.toHaveBeenCalled();
  });

  it("rejects foreign origins before credential verification", async () => {
    const deps = createHarness();
    const response = await deps.login(
      { email: "user@example.com", password: "password" },
      { origin: "https://attacker.test" },
    );
    expect(response.status).toBe(403);
    expect(deps.verify).not.toHaveBeenCalled();
  });

  it("restores a valid cookie session and rotates the CSRF token without exposing the cookie", async () => {
    const deps = createHarness();
    const response = await deps.handler(new Request("https://app.buildverse.test/api/v1/auth/session", {
      headers: { cookie: `__Host-buildverse_session=${"c".repeat(64)}`, "sec-fetch-site": "same-origin" },
    }));
    expect(response.status).toBe(200);
    expect(deps.refresh).toHaveBeenCalledWith("c".repeat(64));
    expect(await response.json()).toMatchObject({ authenticated: true, userId: "verified-user", csrfToken: "d".repeat(64) });
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("rejects cross-site session bootstrap and clears invalid sessions", async () => {
    const deps = createHarness();
    const crossSite = await deps.handler(new Request("https://app.buildverse.test/api/v1/auth/session", {
      headers: { cookie: `__Host-buildverse_session=${"c".repeat(64)}`, "sec-fetch-site": "cross-site" },
    }));
    expect(crossSite.status).toBe(403);
    expect(deps.refresh).not.toHaveBeenCalled();
    const invalid = createHarness({ refresh: async () => null });
    const expired = await invalid.handler(new Request("https://app.buildverse.test/api/v1/auth/session", {
      headers: { cookie: `__Host-buildverse_session=${"c".repeat(64)}` },
    }));
    expect(expired.status).toBe(401);
    expect(expired.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("revokes the opaque cookie session on logout and clears the cookie", async () => {
    const deps = createHarness();
    const response = await deps.handler(new Request("https://app.buildverse.test/api/v1/auth/logout", {
      method: "POST",
      headers: {
        origin: "https://app.buildverse.test",
        cookie: `__Host-buildverse_session=${"c".repeat(64)}`,
        "x-csrf-token": "d".repeat(64),
      },
    }));
    expect(response.status).toBe(204);
    expect(deps.revoke).toHaveBeenCalledWith("c".repeat(64), "d".repeat(64));
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
  });
});
