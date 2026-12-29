import { z } from "zod";
import type { CommercialContractRepository } from "@/application/ports/CommercialContractRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
});
const emptyBody = z.object({}).strict();

/** Authenticated contract drafting and listing. The project owner is always resolved server-side. */
export const createCommercialContractRequestHandler = (options: {
  authenticator: BimSessionAuthenticator;
  pool: BimSqlPool;
  repository: CommercialContractRepository;
  now?: () => Date;
}) => async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  const path = url.pathname;
  const collectionPath = "/api/v1/market/commercial-contracts";
  const createMatch = path.match(/^\/api\/v1\/market\/purchase-orders\/([^/]+)\/contracts$/);
  if (path !== collectionPath && !createMatch) return json({ code: "COMMERCIAL_CONTRACT_ROUTE_NOT_FOUND" }, 404);
  if (request.method !== "GET" && request.method !== "POST") return json({ code: "METHOD_NOT_ALLOWED" }, 405);
  const write = request.method === "POST";
  const session = await options.authenticator.authenticate(request, write ? "write" : "read");
  if (!session?.ownerId) return json({ code: "UNAUTHENTICATED" }, 401);
  const projectId = url.searchParams.get("projectId")?.trim() ?? "";
  if (!projectId || projectId.length > 128) return json({ code: "MARKET_PROJECT_REQUIRED" }, 400);

  try {
    const client = await options.pool.connect();
    let projectOwnerId: string | null = null;
    try {
      const project = await client.query<{ owner_id: string }>(
        "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
      );
      projectOwnerId = project.rows[0]?.owner_id ?? null;
    } finally { client.release(); }
    if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);

    if (request.method === "GET") {
      if (createMatch) return json({ code: "METHOD_NOT_ALLOWED" }, 405);
      const contracts = await options.repository.listForProject({
        ownerId: projectOwnerId, projectId, actorId: session.ownerId,
      });
      return json({ contracts });
    }

    if (!createMatch) return json({ code: "METHOD_NOT_ALLOWED" }, 405);
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      return json({ code: "JSON_REQUIRED" }, 415);
    }
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
    if (!idempotencyKey || idempotencyKey.length > 128) return json({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 400);
    let payload: unknown;
    try { payload = await request.json(); } catch { return json({ code: "COMMERCIAL_CONTRACT_REQUEST_INVALID" }, 400); }
    if (!emptyBody.safeParse(payload).success) return json({ code: "COMMERCIAL_CONTRACT_REQUEST_INVALID" }, 400);

    let purchaseOrderId: string;
    try {
      purchaseOrderId = decodeURIComponent(createMatch[1]);
    } catch {
      return json({ code: "COMMERCIAL_CONTRACT_REQUEST_INVALID" }, 400);
    }
    if (!purchaseOrderId.trim() || purchaseOrderId.length > 128) {
      return json({ code: "COMMERCIAL_CONTRACT_REQUEST_INVALID" }, 400);
    }

    const contract = await options.repository.createDraftFromPurchaseOrder({
      id: crypto.randomUUID(),
      ownerId: projectOwnerId,
      projectId,
      purchaseOrderId,
      actorId: session.ownerId,
      createdAt: (options.now ?? (() => new Date()))().toISOString(),
      idempotencyKey,
    });
    return json({ contract, executed: false, signed: false }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/Forbidden|not authorized|permission denied/i.test(message)) return json({ code: "FORBIDDEN" }, 403);
    if (/already exists|idempotency|conflict|duplicate/i.test(message)) return json({ code: "COMMERCIAL_CONTRACT_CONFLICT" }, 409);
    if (/not found/i.test(message)) return json({ code: "COMMERCIAL_CONTRACT_RESOURCE_NOT_FOUND" }, 404);
    if (/required|invalid|eligible/i.test(message)) return json({ code: "COMMERCIAL_CONTRACT_REQUEST_INVALID" }, 400);
    return json({ code: "COMMERCIAL_CONTRACT_OPERATION_FAILED" }, 500);
  }
};
