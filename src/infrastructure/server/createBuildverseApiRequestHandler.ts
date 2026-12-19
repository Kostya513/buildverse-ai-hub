import type { BimAuthRequestHandlerOptions } from "./bim/createBimAuthRequestHandler";
import { createBimAuthRequestHandler } from "./bim/createBimAuthRequestHandler";

export type BuildverseApiRouteHandler = (request: Request) => Promise<Response>;

export interface BuildverseApiRequestHandlerOptions {
  auth: BuildverseApiRouteHandler;
  bim: BuildverseApiRouteHandler;
}

/**
 * Single API composition point for authenticated BUILDVERSE account and BIM endpoints.
 * Each handler retains its own validation; this router never supplies fallback identities.
 */
export const createBuildverseApiRequestHandler = (
  options: BuildverseApiRequestHandlerOptions,
): BuildverseApiRouteHandler => {
  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/auth/login" || path === "/api/v1/auth/logout" || path === "/api/v1/auth/session") {
      return options.auth(request);
    }
    if (path === "/api/v1/bim" || path.startsWith("/api/v1/bim/")) return options.bim(request);
    return new Response(JSON.stringify({ code: "API_ROUTE_NOT_FOUND", message: "API route not found." }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
    });
  };
};

export const createBuildverseApiRequestHandlerFromAuthOptions = (
  authOptions: BimAuthRequestHandlerOptions,
  bim: BuildverseApiRouteHandler,
): BuildverseApiRouteHandler => createBuildverseApiRequestHandler({
  auth: createBimAuthRequestHandler(authOptions),
  bim,
});