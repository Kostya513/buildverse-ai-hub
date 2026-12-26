import { z } from "zod";
import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { BimProductAssignmentReviewRepository } from "@/application/ports/BimProductAssignmentReviewRepository";
import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { proposeBimProductAssignment } from "@/application/use-cases/ProposeBimProductAssignment";
import { reviewBimProductAssignment } from "@/application/use-cases/ReviewBimProductAssignment";
import { createRfqDraftFromApprovedAssignments } from "@/application/use-cases/CreateRfqDraftFromApprovedAssignments";
import { matchMarketOffer } from "@/domain/market/MarketMatching";
import { queueProcurementDispatch } from "@/application/use-cases/QueueProcurementDispatch";
import type { ProcurementDispatchRepository } from "@/application/ports/ProcurementDispatchRepository";
import type { ProcurementDispatchManualResolution, ProcurementDispatchResolutionRepository } from "@/application/ports/ProcurementDispatchResolutionRepository";
import type { SupplierDeliveryRouteRepository } from "@/application/use-cases/QueueProcurementDispatch";
import type { SupplierQuoteRepository } from "@/application/ports/SupplierQuoteRepository";
import type { PurchaseOrderRepository } from "@/application/ports/PurchaseOrderRepository";
import type { SupplierQuote } from "@/domain/market/SupplierQuote";
import { recordSupplierQuote, type SentRfqSnapshotRepository } from "@/application/use-cases/RecordSupplierQuote";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";

export interface BimMarketDecisionRequestHandlerOptions {
  authenticator: BimSessionAuthenticator;
  pool: BimSqlPool;
  market: ConstructionMarketRepository;
  assignments: BimProductAssignmentRepository;
  reviews: BimProductAssignmentReviewRepository;
  catalogue: ProductCatalogueSnapshotRepository;
  procurementRequests: ProcurementRequestRepository;
  deliveryRoutes?: SupplierDeliveryRouteRepository;
  dispatches?: ProcurementDispatchRepository;
  dispatchResolution?: ProcurementDispatchResolutionRepository;
  supplierQuotes?: SupplierQuoteRepository & SentRfqSnapshotRepository;
  purchaseOrders?: PurchaseOrderRepository;
  purchaseOrderDispatches?: import("@/application/ports/PurchaseOrderDispatchRepository").PurchaseOrderDispatchRepository;
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
});
const assignmentProposalSchema = z.object({
  requirementId: z.string().trim().min(1).max(128),
  productId: z.string().trim().min(1).max(128),
  offerId: z.string().trim().min(1).max(128),
  region: z.string().trim().min(1).max(64),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
const reviewSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(1000).optional(),
});
const dispatchResolutionSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("confirm_not_delivered"), evidenceReference: z.string().trim().min(1).max(256) }),
  z.object({ decision: z.literal("confirm_delivered"), evidenceReference: z.string().trim().min(1).max(256),
    providerMessageId: z.string().trim().min(1).max(256), acceptedAt: z.string().datetime(),
    channel: z.enum(["supplier_portal", "email_gateway", "edi"]) }),
]);
const supplierQuoteSchema = z.object({
  id: z.string().trim().min(1).max(128),
  rfqId: z.string().trim().min(1).max(128),
  supplierId: z.string().trim().min(1).max(128),
  currency: z.string().regex(/^[A-Z]{3}$/),
  sourceReference: z.string().trim().min(1).max(1000),
  issuedAt: z.string().datetime(),
  receivedAt: z.string().datetime(),
  validUntil: z.string().datetime(),
  notes: z.string().max(4000),
  lines: z.array(z.object({
    id: z.string().trim().min(1).max(128),
    rfqLineId: z.string().trim().min(1).max(128),
    productId: z.string().trim().min(1).max(128),
    quantity: z.number().positive().finite(),
    unit: z.string().trim().min(1).max(40),
    unitPriceMinor: z.number().int().nonnegative().safe(),
    taxRatePercent: z.number().min(0).max(100).finite(),
    taxIncluded: z.boolean(),
    leadTimeDays: z.number().int().nonnegative(),
  })).min(1).max(500),
});
const rfqSchema = z.object({
  assignmentIds: z.array(z.string().trim().min(1).max(128)).min(1).max(100),
  region: z.string().trim().min(1).max(64),
  currency: z.string().regex(/^[A-Z]{3}$/),
  notes: z.string().trim().max(4000).optional(),
});
const readJson = async (request: Request): Promise<unknown | null> => {
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return null;
  try { return await request.json(); } catch { return null; }
};

/** Authenticated, tenant-scoped BIM market decisions and unsent RFQ draft API. */
export const createBimMarketDecisionRequestHandler = (options: BimMarketDecisionRequestHandlerOptions) =>
  async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname;
    const assignmentsPath = "/api/v1/market/bim-assignments";
    const procurementPath = "/api/v1/market/procurement-requests";
    const purchaseOrdersPath = "/api/v1/market/purchase-orders";
    if (path !== assignmentsPath && path !== procurementPath &&
        !path.startsWith(`${purchaseOrdersPath}/`) &&
        !path.startsWith(`${assignmentsPath}/`) && !path.startsWith(`${procurementPath}/`)) {
      return json({ code: "BIM_MARKET_DECISION_ROUTE_NOT_FOUND" }, 404);
    }
    const write = request.method !== "GET";
    if (!["GET", "POST"].includes(request.method)) return json({ code: "METHOD_NOT_ALLOWED" }, 405);
    const session = await options.authenticator.authenticate(request, write ? "write" : "read");
    if (!session?.ownerId) return json({ code: "UNAUTHENTICATED" }, 401);

    const projectId = url.searchParams.get("projectId")?.trim() || "";
    if (!projectId) return json({ code: "MARKET_PROJECT_REQUIRED" }, 400);

    try {
      if (request.method === "GET" && path === assignmentsPath) {
        const revisionId = url.searchParams.get("modelRevisionId")?.trim() || undefined;
        return json({ assignments: await options.assignments.list(session.ownerId, projectId, revisionId) });
      }
      const auditMatch = path.match(/^\/api\/v1\/market\/bim-assignments\/([^/]+)\/audit$/);
      if (request.method === "GET" && auditMatch) {
        return json({ events: await options.reviews.listAuditEvents(session.ownerId, projectId, decodeURIComponent(auditMatch[1])) });
      }
      if (request.method === "POST" && path === assignmentsPath) {
        const payload = await readJson(request);
        const parsed = assignmentProposalSchema.safeParse(payload);
        if (!parsed.success) return json({ code: "BIM_ASSIGNMENT_PROPOSAL_INVALID" }, 400);
        const { requirementId, productId, offerId, region, currency } = parsed.data;
        const requirements = await options.market.listRequirements(session.ownerId, projectId);
        const requirement = requirements.find((item) => item.id === requirementId);
        if (!requirement) return json({ code: "BIM_REQUIREMENT_NOT_FOUND" }, 404);
        const product = await options.market.getProduct(productId);
        if (!product) return json({ code: "MARKET_PRODUCT_NOT_FOUND" }, 404);
        const offer = (await options.market.listOffers(productId, region)).find((item) => item.id === offerId);
        if (!offer) return json({ code: "MARKET_OFFER_NOT_AVAILABLE" }, 404);
        const suppliers = await options.market.listSuppliers(region);
        const supplier = suppliers.find((item) => item.id === offer.supplierId) ?? null;
        const match = matchMarketOffer(requirement, product, offer, supplier, {
          region, currency, now: new Date().toISOString(),
        });
        if (match.status !== "compatible") {
          return json({ code: "BIM_MARKET_MATCH_NOT_COMPATIBLE", match }, 409);
        }
        const assignment = await proposeBimProductAssignment({
          id: crypto.randomUUID(), requirement, match,
          proposedBy: session.ownerId, createdAt: new Date().toISOString(),
        }, { catalogue: options.catalogue, assignments: options.assignments });
        return json({ assignment }, 201);
      }
      const reviewMatch = path.match(/^\/api\/v1\/market\/bim-assignments\/([^/]+)\/review$/);
      if (request.method === "POST" && reviewMatch) {
        const payload = await readJson(request);
        const parsed = reviewSchema.safeParse(payload);
        if (!parsed.success || (parsed.data.decision === "rejected" && !parsed.data.reason?.trim())) {
          return json({ code: "BIM_ASSIGNMENT_REVIEW_INVALID" }, 400);
        }
        const result = await reviewBimProductAssignment({
          ownerId: session.ownerId, projectId,
          assignmentId: decodeURIComponent(reviewMatch[1]),
          actorId: session.ownerId, decision: parsed.data.decision,
          reason: parsed.data.reason, occurredAt: new Date().toISOString(),
          auditEventId: crypto.randomUUID(),
        }, {
          assignments: options.assignments, reviews: options.reviews,
          authorization: {
            canReview: async ({ actorId, assignment }) => {
              const client = await options.pool.connect();
              try {
                const access = await client.query<{ role: string }>(
                  `SELECT role FROM buildverse_project_memberships
                   WHERE project_id=$1 AND user_id=$2 AND model_id IS NULL AND revoked_at IS NULL
                     AND role IN ('owner','admin','editor')
                   LIMIT 1`,
                  [assignment.projectId, actorId],
                );
                return access.rows.length > 0;
              } finally { client.release(); }
            },
          },
        });
        return json(result);
      }
      if (request.method === "POST" && path === procurementPath) {
        const payload = await readJson(request);
        const parsed = rfqSchema.safeParse(payload);
        if (!parsed.success || new Set(parsed.data.assignmentIds).size !== parsed.data.assignmentIds.length) {
          return json({ code: "PROCUREMENT_DRAFT_INVALID" }, 400);
        }
        const draft = await createRfqDraftFromApprovedAssignments({
          id: crypto.randomUUID(), assignmentIds: parsed.data.assignmentIds,
          ownerId: session.ownerId, projectId, region: parsed.data.region,
          currency: parsed.data.currency, createdBy: session.ownerId,
          createdAt: new Date().toISOString(), notes: parsed.data.notes,
        }, {
          assignments: options.assignments, catalogue: options.catalogue,
          market: options.market, requests: options.procurementRequests,
        });
        return json({ request: draft, sent: false }, 201);
      }
      const resolutionMatch = path.match(/^\/api\/v1\/market\/procurement-requests\/([^/]+)\/delivery-resolution$/);
      if (request.method === "POST" && resolutionMatch) {
        if (!options.dispatchResolution) return json({ code: "PROCUREMENT_RESOLUTION_NOT_CONFIGURED" }, 503);
        const payload = await readJson(request);
        const parsed = dispatchResolutionSchema.safeParse(payload);
        if (!parsed.success) return json({ code: "PROCUREMENT_RESOLUTION_INVALID" }, 400);
        const resolution: ProcurementDispatchManualResolution = parsed.data.decision === "confirm_delivered"
          ? { decision: "confirm_delivered" as const, evidenceReference: parsed.data.evidenceReference,
              receipt: { providerMessageId: parsed.data.providerMessageId, acceptedAt: parsed.data.acceptedAt,
                channel: parsed.data.channel } }
          : { decision: "confirm_not_delivered" as const, evidenceReference: parsed.data.evidenceReference };
        const projectClient = await options.pool.connect();
        let projectOwnerId: string | undefined;
        try {
          const projectScope = await projectClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id = $1 LIMIT 1",
            [projectId],
          );
          projectOwnerId = projectScope.rows[0]?.owner_id;
        } finally {
          projectClient.release();
        }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const result = await options.dispatchResolution.submitApproval({
          dispatchId: decodeURIComponent(resolutionMatch[1]), ownerId: projectOwnerId, projectId,
          actorId: session.ownerId, resolution, occurredAt: new Date().toISOString(),
        });
        return json({ resolution: result }, 202);
      }
      if (request.method === "GET" && path === `${purchaseOrdersPath}/dispatches`) {
        if (!options.purchaseOrderDispatches) return json({ code: "PURCHASE_ORDER_DISPATCH_NOT_CONFIGURED" }, 503);
        const scopeClient = await options.pool.connect();
        let projectOwnerId: string | null = null;
        try {
          const project = await scopeClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
          );
          projectOwnerId = project.rows[0]?.owner_id ?? null;
        } finally { scopeClient.release(); }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const dispatches = await options.purchaseOrderDispatches.listForProject({
          ownerId: projectOwnerId, projectId, actorId: session.ownerId,
        });
        return json({ dispatches: dispatches.map((item) => ({
          dispatchId: item.dispatchId, purchaseOrderId: item.purchaseOrderId,
          supplierId: item.supplierId, routeId: item.routeId, channel: item.channel,
          state: item.state, requestedAt: item.requestedAt,
        })) });
      }
      const purchaseOrderRoutesMatch = path.match(/^\/api\/v1\/market\/purchase-orders\/([^/]+)\/delivery-routes$/);
      if (request.method === "GET" && purchaseOrderRoutesMatch) {
        if (!options.purchaseOrders) return json({ code: "PURCHASE_ORDER_APPROVAL_NOT_CONFIGURED" }, 503);
        const scopeClient = await options.pool.connect();
        let projectOwnerId: string | null = null;
        try {
          const project = await scopeClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
          );
          projectOwnerId = project.rows[0]?.owner_id ?? null;
        } finally { scopeClient.release(); }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const orders = await options.purchaseOrders.listForProject({
          ownerId: projectOwnerId, projectId, actorId: session.ownerId,
        });
        const order = orders.find((item) => item.id === decodeURIComponent(purchaseOrderRoutesMatch[1]));
        if (!order || order.status !== "approved_pending_dispatch") {
          return json({ code: "PURCHASE_ORDER_NOT_FOUND" }, 404);
        }
        const now = new Date();
        const routesClient = await options.pool.connect();
        try {
          const routes = await routesClient.query<{
            id: string; channel: "supplier_portal" | "email_gateway" | "edi";
            verified_at: string | Date; valid_until: string | Date | null;
          }>(
            `SELECT id,channel,verified_at,valid_until
               FROM buildverse_supplier_delivery_routes
              WHERE supplier_id=$1 AND active=TRUE AND verified_at <= $2
                AND (valid_until IS NULL OR valid_until > $2)
                AND provider_identity IS NOT NULL AND length(trim(provider_identity)) > 0
              ORDER BY verified_at DESC,id`,
            [order.supplierId, now],
          );
          return json({ routes: routes.rows.map((route) => ({
            routeId: route.id, channel: route.channel,
            verifiedAt: route.verified_at instanceof Date ? route.verified_at.toISOString() : new Date(route.verified_at).toISOString(),
            validUntil: route.valid_until == null ? null :
              (route.valid_until instanceof Date ? route.valid_until.toISOString() : new Date(route.valid_until).toISOString()),
          })) });
        } finally { routesClient.release(); }
      }
      const purchaseOrderDispatchMatch = path.match(/^\/api\/v1\/market\/purchase-orders\/([^/]+)\/dispatch$/);
      if (request.method === "POST" && purchaseOrderDispatchMatch) {
        if (!options.purchaseOrderDispatches) return json({ code: "PURCHASE_ORDER_DISPATCH_NOT_CONFIGURED" }, 503);
        const payload = await readJson(request);
        const parsed = z.object({ routeId: z.string().trim().min(1).max(128) }).safeParse(payload);
        if (!parsed.success) return json({ code: "PURCHASE_ORDER_DISPATCH_INVALID" }, 400);
        const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
        if (!idempotencyKey || idempotencyKey.length > 128) return json({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 400);
        const scopeClient = await options.pool.connect();
        let projectOwnerId: string | null = null;
        try {
          const project = await scopeClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
          );
          projectOwnerId = scopeClient ? (project.rows[0]?.owner_id ?? null) : null;
        } finally { scopeClient.release(); }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const dispatch = await options.purchaseOrderDispatches.enqueue({
          dispatchId: crypto.randomUUID(), idempotencyKey, ownerId: projectOwnerId,
          projectId, requestedBy: session.ownerId, requestedAt: new Date().toISOString(),
          purchaseOrderId: decodeURIComponent(purchaseOrderDispatchMatch[1]), routeId: parsed.data.routeId,
        });
        return json({ dispatch, sent: false, supplierAccepted: false }, 202);
      }
      if (request.method === "GET" && path === `${procurementPath}/orders`) {
        if (!options.purchaseOrders) return json({ code: "PURCHASE_ORDER_APPROVAL_NOT_CONFIGURED" }, 503);
        const scopeClient = await options.pool.connect();
        let projectOwnerId: string | null = null;
        try {
          const project = await scopeClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
          );
          projectOwnerId = project.rows[0]?.owner_id ?? null;
        } finally { scopeClient.release(); }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const orders = await options.purchaseOrders.listForProject({ ownerId: projectOwnerId, projectId, actorId: session.ownerId });
        return json({ orders });
      }
      const awardMatch = path.match(/^\/api\/v1\/market\/procurement-requests\/([^/]+)\/quotes\/([^/]+)\/award$/);
      if (request.method === "POST" && awardMatch) {
        if (!options.purchaseOrders) return json({ code: "PURCHASE_ORDER_APPROVAL_NOT_CONFIGURED" }, 503);
        const payload = await readJson(request);
        const parsed = z.object({ rationale: z.string().trim().min(1).max(4000) }).safeParse(payload);
        if (!parsed.success) return json({ code: "PURCHASE_ORDER_APPROVAL_INVALID" }, 400);
        const projectClient = await options.pool.connect();
        let projectOwnerId: string | null = null;
        try {
          const project = await projectClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
          );
          projectOwnerId = project.rows[0]?.owner_id ?? null;
        } finally { projectClient.release(); }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
        if (!idempotencyKey || idempotencyKey.length > 128) return json({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 400);
        const order = await options.purchaseOrders.approveFromQuote({
          id: crypto.randomUUID(), ownerId: projectOwnerId, projectId,
          rfqId: decodeURIComponent(awardMatch[1]), quoteId: decodeURIComponent(awardMatch[2]), actorId: session.ownerId,
          approvedAt: new Date().toISOString(), rationale: parsed.data.rationale, idempotencyKey,
        });
        return json({ order, dispatched: false }, 201);
      }
      const quoteMatch = path.match(/^\/api\/v1\/market\/procurement-requests\/([^/]+)\/quotes$/);
      if (request.method === "GET" && quoteMatch) {
        if (!options.supplierQuotes) return json({ code: "SUPPLIER_QUOTE_INTAKE_NOT_CONFIGURED" }, 503);
        const scopeClient = await options.pool.connect();
        let projectOwnerId: string | null = null;
        try {
          const project = await scopeClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
          );
          projectOwnerId = project.rows[0]?.owner_id ?? null;
        } finally { scopeClient.release(); }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const quotes = await options.supplierQuotes.listByRfq(projectOwnerId, projectId, decodeURIComponent(quoteMatch[1]), session.ownerId);
        return json({ quotes });
      }

      if (request.method === "POST" && quoteMatch) {
        if (!options.supplierQuotes) return json({ code: "SUPPLIER_QUOTE_INTAKE_NOT_CONFIGURED" }, 503);
        const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
        if (!idempotencyKey || idempotencyKey.length > 128) return json({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 400);
        const payload = await readJson(request);
        if (!payload || typeof payload !== "object" || !("quote" in payload)) {
          return json({ code: "SUPPLIER_QUOTE_INVALID" }, 400);
        }
        const parsed = supplierQuoteSchema.safeParse((payload as { quote: unknown }).quote);
        const rfqId = decodeURIComponent(quoteMatch[1]);
        if (!parsed.success || parsed.data.rfqId !== rfqId) return json({ code: "SUPPLIER_QUOTE_INVALID" }, 400);
        const quote = parsed.data as SupplierQuote;
        const scopeClient = await options.pool.connect();
        let projectOwnerId: string | null = null;
        try {
          const project = await scopeClient.query<{ owner_id: string }>(
            "SELECT owner_id FROM buildverse_projects WHERE id=$1 LIMIT 1", [projectId],
          );
          projectOwnerId = project.rows[0]?.owner_id ?? null;
        } finally { scopeClient.release(); }
        if (!projectOwnerId) return json({ code: "MARKET_PROJECT_NOT_FOUND" }, 404);
        const result = await recordSupplierQuote({
          idempotencyKey, ownerId: projectOwnerId, projectId, recordedBy: session.ownerId,
          recordedAt: new Date().toISOString(), quote,
        }, {
          rfqs: options.supplierQuotes, quotes: options.supplierQuotes,
          authorize: async ({ actorId, projectId: scopeProject }) => {
            const client = await options.pool.connect();
            try {
              const access = await client.query<{ role: string }>(
                `SELECT role FROM buildverse_project_memberships
                  WHERE project_id=$1 AND user_id=$2 AND model_id IS NULL AND revoked_at IS NULL
                    AND role IN ('owner','admin','editor')
                  LIMIT 1`,
                [scopeProject, actorId],
              );
              return access.rows.length > 0;
            } finally { client.release(); }
          },
        });
        return json({ quote: result }, 201);
      }
      const dispatchMatch = path.match(/^\/api\/v1\/market\/procurement-requests\/([^/]+)\/dispatch$/);
      if (request.method === "POST" && dispatchMatch) {
        if (!options.deliveryRoutes || !options.dispatches) {
          return json({ code: "PROCUREMENT_DISPATCH_NOT_CONFIGURED" }, 503);
        }
        const idempotencyKey = request.headers.get("idempotency-key")?.trim() ?? "";
        if (!idempotencyKey || idempotencyKey.length > 128) {
          return json({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 400);
        }
        const dispatch = await queueProcurementDispatch({
          idempotencyKey,
          dispatchId: crypto.randomUUID(),
          ownerId: session.ownerId,
          projectId,
          rfqId: decodeURIComponent(dispatchMatch[1]),
          requestedBy: session.ownerId,
          requestedAt: new Date().toISOString(),
        }, {
          requests: options.procurementRequests,
          routes: options.deliveryRoutes,
          dispatches: options.dispatches,
          authorize: async ({ actorId, ownerId, projectId: scopeProject }) => {
            const client = await options.pool.connect();
            try {
              const access = await client.query<{ role: string }>(
                `SELECT m.role FROM buildverse_project_memberships m
                 JOIN buildverse_projects p ON p.id=m.project_id AND p.owner_id=$3
                 WHERE m.project_id=$1 AND m.user_id=$2 AND m.model_id IS NULL
                   AND m.revoked_at IS NULL AND m.role IN ('owner','admin','editor')
                 LIMIT 1`,
                [scopeProject, actorId, ownerId],
              );
              return access.rows.length > 0;
            } finally { client.release(); }
          },
        });
        return json({ dispatch }, 202);
      }
      if (request.method === "GET" && path === procurementPath) {
        return json({ requests: await options.procurementRequests.list(session.ownerId, projectId) });
      }
      const requestMatch = path.match(/^\/api\/v1\/market\/procurement-requests\/([^/]+)$/);
      if (request.method === "GET" && requestMatch) {
        const procurementRequest = await options.procurementRequests.getById(
          session.ownerId, projectId, decodeURIComponent(requestMatch[1]),
        );
        return procurementRequest
          ? json({ request: procurementRequest })
          : json({ code: "PROCUREMENT_REQUEST_NOT_FOUND" }, 404);
      }
      return json({ code: "BIM_MARKET_DECISION_ROUTE_NOT_FOUND" }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/Forbidden|not authorized|permission denied/i.test(message)) {
        return json({ code: "FORBIDDEN", message: "Project access denied." }, 403);
      }
      if (/idempotency key|concurrent review|changed|conflict|already exists|duplicate key|unique constraint|different project administrator|already been completed|already been approved for this RFQ|must match the first|does not match the immutable delivered RFQ|requires a provider-confirmed delivered RFQ/i.test(message)) {
        return json({ code: "BIM_MARKET_DECISION_CONFLICT", message: "The market decision changed; reload and review the current state." }, 409);
      }
      if (/not found/i.test(message)) return json({ code: "BIM_MARKET_RESOURCE_NOT_FOUND" }, 404);
      if (/verified, active supplier delivery route|Verified active supplier delivery route|Only an unsent RFQ draft|not awaiting dispatch/i.test(message)) return json({ code: "PROCUREMENT_DISPATCH_NOT_ALLOWED", message: "The RFQ is not eligible for dispatch." }, 409);
      if (/required|invalid|only approved|compatible|verified|snapshot|offer|supplier|currency|revision|delivery_unknown|provider receipt|channel does not match/i.test(message)) {
        return json({ code: "BIM_MARKET_DECISION_INVALID", message: "The BIM market decision failed domain validation." }, 400);
      }
      return json({ code: "BIM_MARKET_DECISION_OPERATION_FAILED" }, 500);
    }
  };
