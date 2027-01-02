import type { BimAuthRequestHandlerOptions } from "./bim/createBimAuthRequestHandler";
import { createBimAuthRequestHandler } from "./bim/createBimAuthRequestHandler";

export type BuildverseApiRouteHandler = (request: Request) => Promise<Response>;

export interface BuildverseApiRequestHandlerOptions {
  auth: BuildverseApiRouteHandler;
  bim: BuildverseApiRouteHandler;
  memberships?: BuildverseApiRouteHandler;
  projects?: BuildverseApiRouteHandler;
  market?: BuildverseApiRouteHandler;
  marketDecisions?: BuildverseApiRouteHandler;
  commercialContracts?: BuildverseApiRouteHandler;
  buyerLegalProfiles?: BuildverseApiRouteHandler;
  buyerVerificationWebhook?: BuildverseApiRouteHandler;
  stroymax?: BuildverseApiRouteHandler;
  readiness?: () => Promise<boolean>;
}

/** Single API composition point. No fallback identities or authorization bypasses. */
export const createBuildverseApiRequestHandler = (
  options: BuildverseApiRequestHandlerOptions,
): BuildverseApiRouteHandler => async (request) => {
  const path = new URL(request.url).pathname;
  if (path === "/health/live" || path === "/health/ready") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { "Allow": "GET", "Cache-Control": "no-store, private" } });
  }
  if (path === "/health/live") {
    return new Response(JSON.stringify({ status: "live" }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" } });
  }
  if (path === "/health/ready") {
    let ready = false;
    try { ready = await options.readiness?.() ?? false; } catch { ready = false; }
    return new Response(JSON.stringify({ status: ready ? "ready" : "not_ready" }), { status: ready ? 200 : 503, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" } });
  }
  if (path === "/api/v1/auth/login" || path === "/api/v1/auth/logout" || path === "/api/v1/auth/session") {
    return options.auth(request);
  }
  if (path === "/api/v1/bim" || path.startsWith("/api/v1/bim/")) return options.bim(request);
  if (path === "/api/v1/agent/stroymax/chat") {
    if (options.stroymax) return options.stroymax(request);
    return new Response(JSON.stringify({ code: "STROYMAX_NOT_CONFIGURED" }), { status: 503, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" } });
  }
  if (path.startsWith("/api/v1/market/buyer-legal-verification-webhooks/")) {
    if (options.buyerVerificationWebhook) return options.buyerVerificationWebhook(request);
    return new Response(JSON.stringify({ code: "BUYER_VERIFICATION_WEBHOOK_NOT_CONFIGURED" }), { status: 503, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" } });
  }
  if (path === "/api/v1/market/buyer-legal-profiles" || path.startsWith("/api/v1/market/buyer-legal-profiles/")) {
    if (options.buyerLegalProfiles) return options.buyerLegalProfiles(request);
  }
  if ((path === "/api/v1/market/commercial-contracts" || path.startsWith("/api/v1/market/purchase-orders/") && path.endsWith("/contracts")) && options.commercialContracts) {
    return options.commercialContracts(request);
  }
  if (path === "/api/v1/market/bim-assignments" || path.startsWith("/api/v1/market/bim-assignments/") ||
      path === "/api/v1/market/procurement-requests" || path.startsWith("/api/v1/market/procurement-requests/")) {
    if (options.marketDecisions) return options.marketDecisions(request);
  }
  if (path === "/api/v1/market" || path.startsWith("/api/v1/market/")) {
    if (options.market) return options.market(request);
  }
  if (path === "/api/v1/projects" || path.startsWith("/api/v1/projects/")) {
    if (path.includes("/memberships") && options.memberships) return options.memberships(request);
    if (options.projects) return options.projects(request);
  }
  return new Response(JSON.stringify({ code: "API_ROUTE_NOT_FOUND", message: "API route not found." }), {
    status: 404,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
  });
};

export const createBuildverseApiRequestHandlerFromAuthOptions = (
  authOptions: BimAuthRequestHandlerOptions,
  bim: BuildverseApiRouteHandler,
): BuildverseApiRouteHandler => createBuildverseApiRequestHandler({
  auth: createBimAuthRequestHandler(authOptions),
  bim,
});
