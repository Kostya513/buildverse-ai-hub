import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { BimProductAssignmentReviewRepository } from "@/application/ports/BimProductAssignmentReviewRepository";
import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";

export interface BimMarketDecisionRequestHandlerOptions {
  authenticator: BimSessionAuthenticator;
  assignments: BimProductAssignmentRepository;
  reviews: BimProductAssignmentReviewRepository;
  procurementRequests: ProcurementRequestRepository;
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
});

/** Authenticated, tenant-scoped read API for BIM product decisions and RFQ drafts. */
export const createBimMarketDecisionRequestHandler = (options: BimMarketDecisionRequestHandlerOptions) =>
  async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path !== "/api/v1/market/bim-assignments" &&
        path !== "/api/v1/market/procurement-requests" &&
        !path.startsWith("/api/v1/market/procurement-requests/")) {
      return json({ code: "BIM_MARKET_DECISION_ROUTE_NOT_FOUND" }, 404);
    }
    if (request.method !== "GET") return json({ code: "METHOD_NOT_ALLOWED" }, 405);

    const session = await options.authenticator.authenticate(request, "read");
    if (!session?.ownerId) return json({ code: "UNAUTHENTICATED" }, 401);

    const projectId = url.searchParams.get("projectId")?.trim() ?? "";
    if (!projectId) return json({ code: "MARKET_PROJECT_REQUIRED" }, 400);

    try {
      if (path === "/api/v1/market/bim-assignments") {
        const revisionId = url.searchParams.get("modelRevisionId")?.trim() || undefined;
        return json({ assignments: await options.assignments.list(session.ownerId, projectId, revisionId) });
      }
      if (path === "/api/v1/market/procurement-requests") {
        return json({ requests: await options.procurementRequests.list(session.ownerId, projectId) });
      }
      const requestId = decodeURIComponent(path.slice("/api/v1/market/procurement-requests/".length));
      if (!requestId || requestId.includes("/")) return json({ code: "PROCUREMENT_REQUEST_NOT_FOUND" }, 404);
      const procurementRequest = await options.procurementRequests.getById(session.ownerId, projectId, requestId);
      return procurementRequest
        ? json({ request: procurementRequest })
        : json({ code: "PROCUREMENT_REQUEST_NOT_FOUND" }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/Forbidden|not authorized|permission denied/i.test(message)) {
        return json({ code: "FORBIDDEN", message: "Project access denied." }, 403);
      }
      return json({ code: "BIM_MARKET_DECISION_READ_FAILED" }, 500);
    }
  };
