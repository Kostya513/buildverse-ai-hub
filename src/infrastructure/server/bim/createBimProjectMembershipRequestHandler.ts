import { z } from "zod";
import type { BimSessionAuthenticator } from "./createBimRevisionRequestHandler";
import { PostgresProjectMembershipService, type BuildverseProjectRole } from "./PostgresProjectMembershipService";

export interface BimProjectMembershipHandlerOptions {
  authenticator: BimSessionAuthenticator;
  memberships: PostgresProjectMembershipService;
}
const grantSchema = z.object({
  userId: z.string().trim().min(1).max(256),
  role: z.enum(["admin", "editor", "viewer"]),
  modelId: z.string().trim().min(1).max(256).nullable().optional(),
});
const json = (body: unknown, status: number): Response => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
});

/** Authenticated project membership administration; actor identity is session-derived only. */
export const createBimProjectMembershipRequestHandler = (options: BimProjectMembershipHandlerOptions) =>
  async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/v1\/projects\/([^/]+)\/memberships(?:\/([^/]+))?$/);
    if (!match) return json({ code: "MEMBERSHIP_ROUTE_NOT_FOUND", message: "Membership route not found." }, 404);
    let projectId: string; let targetUserId: string | null = null;
    try {
      projectId = decodeURIComponent(match[1]);
      targetUserId = match[2] ? decodeURIComponent(match[2]) : null;
    } catch { return json({ code: "INVALID_MEMBERSHIP_SCOPE", message: "Project or user identifier is invalid." }, 400); }
    if (!projectId.trim() || projectId.length > 256 || (targetUserId !== null && (!targetUserId.trim() || targetUserId.length > 256))) {
      return json({ code: "INVALID_MEMBERSHIP_SCOPE", message: "Project or user identifier is invalid." }, 400);
    }
    const identity = await options.authenticator.authenticate(request, "write");
    if (!identity) return json({ code: "UNAUTHENTICATED", message: "A valid session and CSRF token are required." }, 401);

    try {
      if (request.method === "POST" && !targetUserId) {
        if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
          return json({ code: "JSON_REQUIRED", message: "A JSON request body is required." }, 415);
        }
        let payload: unknown;
        try { payload = await request.json(); } catch { return json({ code: "INVALID_MEMBERSHIP", message: "Membership data is invalid." }, 400); }
        const parsed = grantSchema.safeParse(payload);
        if (!parsed.success) return json({ code: "INVALID_MEMBERSHIP", message: "Membership data is invalid." }, 400);
        await options.memberships.grant({
          actorUserId: identity.ownerId,
          projectId,
          targetUserId: parsed.data.userId,
          role: parsed.data.role as BuildverseProjectRole,
          modelId: parsed.data.modelId,
        });
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, private" } });
      }
      if (request.method === "DELETE" && targetUserId) {
        const modelId = url.searchParams.get("modelId");
        await options.memberships.revoke({
          actorUserId: identity.ownerId,
          projectId,
          targetUserId,
          modelId,
        });
        return new Response(null, { status: 204, headers: { "Cache-Control": "no-store, private" } });
      }
      return json({ code: "METHOD_NOT_ALLOWED", message: "Method not allowed." }, 405);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.startsWith("Forbidden:")) return json({ code: "FORBIDDEN", message: "You do not have permission to change project membership." }, 403);
      if (message === "Membership not found") return json({ code: "MEMBERSHIP_NOT_FOUND", message }, 404);
      if (/invalid|must retain|cannot be model-scoped|requires active project membership|target account is not active/i.test(message)) return json({ code: "INVALID_MEMBERSHIP_CHANGE", message }, 400);
      return json({ code: "MEMBERSHIP_OPERATION_FAILED", message: "Membership could not be changed." }, 500);
    }
  };
