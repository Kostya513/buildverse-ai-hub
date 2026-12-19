import { z } from "zod";
import type { PostgresBimSessionService } from "./PostgresBimSessionService";
import { buildverseSessionCookie } from "./PostgresBimSessionService";

export interface VerifiedAccountIdentity {
  userId: string;
}

export interface AccountCredentialVerifier {
  /** Verifies credentials against the authoritative account store and password hash. */
  verify(email: string, password: string): Promise<VerifiedAccountIdentity | null>;
}

export interface AuthRateLimiter {
  /** Must atomically enforce a deployment-wide limit for the supplied key. */
  consume(key: string): Promise<boolean>;
}

export interface BimAuthRequestHandlerOptions {
  credentials: AccountCredentialVerifier;
  rateLimiter: AuthRateLimiter;
  sessions: PostgresBimSessionService;
  expectedOrigin: string;
  /** Resolve the client address from trusted hosting-proxy metadata, not request headers. */
  trustedClientKey(request: Request): string | null;
}

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(1024),
});

const json = (body: unknown, status = 200, headers?: HeadersInit): Response => {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store, private");
  responseHeaders.set("Pragma", "no-cache");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
};

const readCookie = (header: string | null, name: string): string | null => {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim()) || null;
    } catch {
      return null;
    }
  }
  return null;
};

const clearCookie = (): string =>
  "__Host-buildverse_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax";

/**
 * Framework-neutral account session endpoints. Credential verification,
 * trusted client-address resolution and distributed rate limiting are
 * mandatory server dependencies; browser-supplied identity is never trusted.
 */
export const createBimAuthRequestHandler = (options: BimAuthRequestHandlerOptions) => {
  const origin = new URL(options.expectedOrigin);
  if (origin.protocol !== "https:" && origin.hostname !== "localhost") {
    throw new Error("Auth origin must use HTTPS");
  }
  const expectedOrigin = origin.origin;

  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/auth/login" && request.method === "POST") {
      if (request.headers.get("origin") !== expectedOrigin) {
        return json({ code: "ORIGIN_REJECTED", message: "Request origin is not allowed." }, 403);
      }
      if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
        return json({ code: "JSON_REQUIRED", message: "A JSON request body is required." }, 415);
      }
      let payload: unknown;
      try {
        payload = await request.json();
      } catch {
        return json({ code: "INVALID_REQUEST", message: "Email or password is invalid." }, 400);
      }
      const parsed = loginSchema.safeParse(payload);
      if (!parsed.success) {
        return json({ code: "INVALID_REQUEST", message: "Email or password is invalid." }, 400);
      }
      const clientKey = options.trustedClientKey(request)?.trim();
      if (!clientKey || clientKey.length > 128) {
        return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503);
      }
      const email = parsed.data.email.toLowerCase();
      let allowed: boolean;
      try {
        allowed = await options.rateLimiter.consume(`login:${clientKey}:${email}`);
      } catch {
        return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503);
      }
      if (!allowed) {
        return json({ code: "AUTH_RATE_LIMITED", message: "Too many sign-in attempts. Try again later." }, 429);
      }
      let identity: VerifiedAccountIdentity | null;
      try {
        identity = await options.credentials.verify(email, parsed.data.password);
      } catch {
        return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503);
      }
      if (!identity?.userId?.trim()) {
        return json({ code: "AUTH_INVALID_CREDENTIALS", message: "Email or password is incorrect." }, 401);
      }
      try {
        const session = await options.sessions.issueForAuthenticatedUser(identity.userId);
        const maxAge = Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000);
        if (!Number.isFinite(maxAge) || maxAge <= 0) {
          await options.sessions.revokeSession(session.sessionToken);
          return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503);
        }
        return json({
          authenticated: true,
          csrfToken: session.csrfToken,
          expiresAt: session.expiresAt,
        }, 200, { "Set-Cookie": buildverseSessionCookie(session.sessionToken, maxAge) });
      } catch {
        return json({ code: "AUTH_UNAVAILABLE", message: "Authentication is temporarily unavailable." }, 503);
      }
    }

    if (path === "/api/v1/auth/logout" && request.method === "POST") {
      if (request.headers.get("origin") !== expectedOrigin) {
        return json({ code: "ORIGIN_REJECTED", message: "Request origin is not allowed." }, 403);
      }
      const token = readCookie(request.headers.get("cookie"), "__Host-buildverse_session");
      if (token) {
        try {
          await options.sessions.revokeSession(token);
        } catch {
          return json({ code: "AUTH_UNAVAILABLE", message: "Could not revoke the current session." }, 503);
        }
      }
      return new Response(null, {
        status: 204,
        headers: {
          "Cache-Control": "no-store, private",
          "Set-Cookie": clearCookie(),
        },
      });
    }

    return json({ code: "AUTH_ROUTE_NOT_FOUND", message: "Route not found." }, 404);
  };
};
