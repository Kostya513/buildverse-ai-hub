import { z } from "zod";
import type { PostgresBimSessionService } from "./PostgresBimSessionService";
import { buildverseSessionCookie } from "./PostgresBimSessionService";
export interface VerifiedAccountIdentity { userId: string; credentialVersion?: string }
export interface AccountCredentialVerifier { verify(email: string, password: string): Promise<VerifiedAccountIdentity | null> }
export interface AuthRateLimiter { consume(key: string): Promise<boolean> }
export interface BimAuthRequestHandlerOptions {
  credentials: AccountCredentialVerifier; rateLimiter: AuthRateLimiter; sessions: PostgresBimSessionService;
  expectedOrigin: string; trustedClientKey(request: Request): string | null;
}
const loginSchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(1024) });
const json = (body: unknown, status = 200, headers?: HeadersInit): Response => {
  const h = new Headers(headers); h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", "no-store, private"); h.set("Pragma", "no-cache");
  return new Response(JSON.stringify(body), { status, headers: h });
};
const readCookie = (header: string | null, name: string): string | null => {
  if (!header) return null;
  for (const part of header.split(";")) { const i = part.indexOf("="); if (i < 0 || part.slice(0, i).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(i + 1).trim()) || null; } catch { return null; } }
  return null;
};
const clearCookie = (): string => "__Host-buildverse_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax";
/** Framework-neutral account session endpoints; identity and rate limiting are injected trusted services. */
export const createBimAuthRequestHandler = (options: BimAuthRequestHandlerOptions) => {
  const origin = new URL(options.expectedOrigin);
  if (origin.protocol !== "https:" && origin.hostname !== "localhost") throw new Error("Auth origin must use HTTPS");
  const expectedOrigin = origin.origin;
  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/auth/session" && request.method === "GET") {
      const requestOrigin = request.headers.get("origin"); const fetchSite = request.headers.get("sec-fetch-site");
      if ((requestOrigin && requestOrigin !== expectedOrigin) || fetchSite === "cross-site") return json({ code: "ORIGIN_REJECTED", message: "Request origin is not allowed." }, 403);
      const token = readCookie(request.headers.get("cookie"), "__Host-buildverse_session");
      if (!token) return json({ authenticated: false }, 401);
      try {
        const session = await options.sessions.refreshCsrfToken(token);
        if (!session) return json({ authenticated: false }, 401, { "Set-Cookie": clearCookie() });
        return json({ authenticated: true, userId: session.userId, csrfToken: session.csrfToken, expiresAt: session.expiresAt });
      } catch { return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503); }
    }
    if (path === "/api/v1/auth/login" && request.method === "POST") {
      if (request.headers.get("origin") !== expectedOrigin) return json({ code: "ORIGIN_REJECTED", message: "Request origin is not allowed." }, 403);
      if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return json({ code: "JSON_REQUIRED", message: "A JSON request body is required." }, 415);
      let payload: unknown; try { payload = await request.json(); } catch { return json({ code: "INVALID_REQUEST", message: "Email or password is invalid." }, 400); }
      const parsed = loginSchema.safeParse(payload); if (!parsed.success) return json({ code: "INVALID_REQUEST", message: "Email or password is invalid." }, 400);
      const clientKey = options.trustedClientKey(request)?.trim();
      if (!clientKey || clientKey.length > 128) return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503);
      const email = parsed.data.email.toLowerCase();
      let clientAllowed: boolean;
      let clientDigest: string;
      let accountDigest: string;
      try {
        // Hash identifiers before persistence: rate-limit storage must not retain
        // raw IP/client identifiers or email addresses.
        const digestIdentifier = async (value: string): Promise<string> => {
          if (!globalThis.crypto?.subtle) throw new Error("Web Crypto is required for authentication rate limiting");
          const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
          return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        };
        clientDigest = await digestIdentifier(clientKey);
        accountDigest = await digestIdentifier(email);
        // Count every request against the client ceiling before expensive PBKDF2.
        // Account counters are consumed only after a failed credential check.
        clientAllowed = await options.rateLimiter.consume(`login-client:${clientDigest}`);
      } catch { return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503); }
      if (!clientAllowed) return json({ code: "AUTH_RATE_LIMITED", message: "Too many sign-in attempts. Try again later." }, 429);
      let identity: VerifiedAccountIdentity | null;
      try { identity = await options.credentials.verify(email, parsed.data.password); }
      catch { return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503); }
      if (!identity?.userId?.trim()) {
        try {
          // Do not impose a global per-account lockout: an attacker could otherwise
          // deny service to a victim from unrelated networks. The client-wide and
          // client/account buckets still constrain guessing without locking the account.
          const clientAccountAllowed = await options.rateLimiter.consume(`login-client-account:${clientDigest}:${accountDigest}`);
          if (!clientAccountAllowed) return json({ code: "AUTH_RATE_LIMITED", message: "Too many sign-in attempts. Try again later." }, 429);
        } catch { return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503); }
        return json({ code: "AUTH_INVALID_CREDENTIALS", message: "Email or password is incorrect." }, 401);
      }
      try {
        const session = await options.sessions.issueForAuthenticatedUser(identity.userId, identity.credentialVersion);
        const maxAge = Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000);
        if (!Number.isFinite(maxAge) || maxAge <= 0) { await options.sessions.revokeSession(session.sessionToken, session.csrfToken); return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503); }
        return json({ authenticated: true, userId: session.userId, csrfToken: session.csrfToken, expiresAt: session.expiresAt }, 200, { "Set-Cookie": buildverseSessionCookie(session.sessionToken, maxAge) });
      } catch { return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503); }
    }
    if (path === "/api/v1/auth/logout" && request.method === "POST") {
      if (request.headers.get("origin") !== expectedOrigin) return json({ code: "ORIGIN_REJECTED", message: "Request origin is not allowed." }, 403);
      const token = readCookie(request.headers.get("cookie"), "__Host-buildverse_session"); const csrfToken = request.headers.get("x-csrf-token");
      if (!token || !csrfToken) return json({ code: "CSRF_REJECTED", message: "A valid session and CSRF token are required." }, 403);
      try {
        const revoked = await options.sessions.revokeSession(token, csrfToken);
        if (!revoked) return json({ code: "CSRF_REJECTED", message: "The session or CSRF token is invalid." }, 403);
      } catch { return json({ code: "AUTH_UNAVAILABLE", message: "Could not revoke the current session." }, 503); }
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, private", "Set-Cookie": clearCookie() } });
    }
    return json({ code: "AUTH_ROUTE_NOT_FOUND", message: "Route not found." }, 404);
  };
};
