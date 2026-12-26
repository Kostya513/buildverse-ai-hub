// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  BimMarketDecisionApiError,
  HttpBimMarketDecisionRepository,
} from "./HttpBimMarketDecisionRepository";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { BimProductAssignmentAuditEvent } from "@/application/ports/BimProductAssignmentReviewRepository";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";

const assignment: BimProductAssignment = {
  id: "assignment-1",
  ownerId: "owner-1",
  projectId: "project-1",
  modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
  requirementId: "requirement-1",
  productId: "product-1",
  catalogueVersion: "catalogue-v1",
  specificationSnapshotId: "spec-snapshot-1",
  marketOfferId: "offer-1",
  supplierId: "supplier-1",
  offerObservedAt: "2026-12-21T09:00:00.000Z",
  offerValidUntil: "2026-12-28T09:00:00.000Z",
  unitPriceMinor: 12500,
  currency: "EUR",
  taxRatePercent: 19,
  taxIncluded: false,
  quantity: 12,
  unit: "m3",
  status: "proposed",
  proposedBy: "user-1",
  createdAt: "2026-12-21T09:05:00.000Z",
};

const auditEvent: BimProductAssignmentAuditEvent = {
  id: "audit-1",
  ownerId: "owner-1",
  projectId: "project-1",
  assignmentId: assignment.id,
  actorId: "user-1",
  decision: "approved",
  reason: null,
  occurredAt: "2026-12-21T09:10:00.000Z",
  previousStatus: "proposed",
  resultingStatus: "approved",
};

const procurementRequest: ProcurementRequest = {
  id: "rfq-1",
  ownerId: "owner-1",
  projectId: "project-1",
  supplierId: "supplier-1",
  currency: "EUR",
  status: "draft",
  lines: [{
    requirementId: "requirement-1",
    elementGlobalId: assignment.elementGlobalId,
    productId: "product-1",
    offerId: "offer-1",
    quantity: 12,
    unit: "m3",
    unitPriceMinor: 12500,
    currency: "EUR",
    supplierId: "supplier-1",
  }],
  createdAt: "2026-12-21T09:15:00.000Z",
  createdBy: "user-1",
  sentAt: null,
  notes: "Please confirm current availability.",
};

const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
} as Response);

describe("HttpBimMarketDecisionRepository", () => {
  it("lists assignments scoped to a project and optional model revision", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ assignments: [assignment] }));
    const repository = new HttpBimMarketDecisionRepository({ fetcher });

    await expect(repository.listAssignments("project-1", "revision-1")).resolves.toEqual([assignment]);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/bim-assignments?projectId=project-1&modelRevisionId=revision-1",
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
  });

  it("proposes an assignment through the authenticated API and adds CSRF protection", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ assignment }, 201));
    const repository = new HttpBimMarketDecisionRepository({
      fetcher,
      csrfTokenProvider: () => "csrf-token",
    });

    await expect(repository.proposeAssignment({
      projectId: "project-1",
      requirementId: "requirement-1",
      productId: "product-1",
      offerId: "offer-1",
      region: "DE-HE",
      currency: "EUR",
    })).resolves.toEqual(assignment);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/bim-assignments?projectId=project-1",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({
          requirementId: "requirement-1",
          productId: "product-1",
          offerId: "offer-1",
          region: "DE-HE",
          currency: "EUR",
        }),
      }),
    );
    const init = fetcher.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("csrf-token");
  });

  it("reviews an assignment and encodes its identifier", async () => {
    const approved = { ...assignment, status: "approved" as const, approvedBy: "user-1", approvedAt: auditEvent.occurredAt };
    const fetcher = vi.fn().mockResolvedValue(response({ assignment: approved, auditEvent }));
    const repository = new HttpBimMarketDecisionRepository({
      fetcher,
      csrfTokenProvider: () => "csrf-token",
    });

    await expect(repository.reviewAssignment({
      projectId: "project-1",
      assignmentId: "assignment/1",
      decision: "approved",
    })).resolves.toEqual(approved);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/bim-assignments/assignment%2F1/review?projectId=project-1",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
  });

  it("loads assignment audit events without accepting a client actor identity", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ events: [auditEvent] }));
    const repository = new HttpBimMarketDecisionRepository({ fetcher });

    await expect(repository.listAuditEvents("project-1", "assignment-1")).resolves.toEqual([auditEvent]);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/bim-assignments/assignment-1/audit?projectId=project-1",
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
  });

  it("lists persisted RFQ drafts for the active project without sending a write request", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ requests: [procurementRequest] }));
    const repository = new HttpBimMarketDecisionRepository({ fetcher });

    await expect(repository.listProcurementRequests("project-1")).resolves.toEqual([procurementRequest]);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/procurement-requests?projectId=project-1",
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
  });

  it("lists saved purchase orders from the project-scoped API", async () => {
    const order = { id: "po-1", status: "approved_pending_dispatch" } as PurchaseOrder;
    const fetcher = vi.fn().mockResolvedValue(response({ orders: [order] }));
    const repository = new HttpBimMarketDecisionRepository({ fetcher });
    await expect(repository.listPurchaseOrders("project-1")).resolves.toEqual([order]);
    expect(fetcher).toHaveBeenCalledWith("/api/v1/market/procurement-requests/orders?projectId=project-1",
      expect.objectContaining({ credentials: "include", cache: "no-store" }));
  });

  it("lists persisted purchase order dispatch states", async () => {
    const dispatches = [{ dispatchId: "dispatch-1", purchaseOrderId: "po-1", supplierId: "supplier-1",
      routeId: "route-1", channel: "supplier_portal", state: "queued", requestedAt: "2026-12-26T10:00:00.000Z" }];
    const fetcher = vi.fn().mockResolvedValue(response({ dispatches }));
    const repository = new HttpBimMarketDecisionRepository({ fetcher });
    await expect(repository.listPurchaseOrderDispatches("project-1")).resolves.toEqual(dispatches);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/purchase-orders/dispatches?projectId=project-1",
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
  });

  it("lists verified delivery routes for a saved purchase order", async () => {
    const routes = [{ routeId: "route-1", channel: "supplier_portal", verifiedAt: "2026-12-20T00:00:00.000Z", validUntil: null }];
    const fetcher = vi.fn().mockResolvedValue(response({ routes }));
    const repository = new HttpBimMarketDecisionRepository({ fetcher });
    await expect(repository.listPurchaseOrderDeliveryRoutes("project-1", "po/1")).resolves.toEqual(routes);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/purchase-orders/po%2F1/delivery-routes?projectId=project-1",
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
  });

  it("queues a purchase order with CSRF and idempotency without claiming it was sent", async () => {
    const dispatch = { dispatchId: "dispatch-1", state: "queued" as const };
    const fetcher = vi.fn().mockResolvedValue(response({ dispatch, sent: false, supplierAccepted: false }, 202));
    const repository = new HttpBimMarketDecisionRepository({ fetcher, csrfTokenProvider: () => "csrf-token" });
    await expect(repository.dispatchPurchaseOrder({
      projectId: "project-1", purchaseOrderId: "po/1", routeId: "route-1", idempotencyKey: "po-1",
    })).resolves.toEqual(dispatch);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/purchase-orders/po%2F1/dispatch?projectId=project-1",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ routeId: "route-1" }) }),
    );
    const init = fetcher.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("csrf-token");
    expect(new Headers(init.headers).get("idempotency-key")).toBe("po-1");
  });

  it("approves a saved quote with CSRF and idempotency without dispatching", async () => {
    const order = { id: "po-1", status: "approved_pending_dispatch" } as PurchaseOrder;
    const fetcher = vi.fn().mockResolvedValue(response({ order, dispatched: false }, 201));
    const repository = new HttpBimMarketDecisionRepository({ fetcher, csrfTokenProvider: () => "csrf-token" });
    await expect(repository.approveSupplierQuote({
      projectId: "project-1", rfqId: "rfq/1", quoteId: "quote/1",
      rationale: "Проверены коммерческие условия и налоговые риски.", idempotencyKey: "approval-key-1",
    })).resolves.toEqual(order);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/procurement-requests/rfq%2F1/quotes/quote%2F1/award?projectId=project-1",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ rationale: "Проверены коммерческие условия и налоговые риски." }) }),
    );
    const init = fetcher.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("csrf-token");
    expect(new Headers(init.headers).get("idempotency-key")).toBe("approval-key-1");
  });

  it("creates an RFQ draft and verifies that it was not dispatched", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ request: procurementRequest, sent: false }, 201));
    const repository = new HttpBimMarketDecisionRepository({
      fetcher,
      csrfTokenProvider: () => "csrf-token",
    });

    await expect(repository.createRfqDraft({
      projectId: "project-1",
      assignmentIds: ["assignment-1"],
      region: "DE-HE",
      currency: "EUR",
      notes: procurementRequest.notes,
    })).resolves.toEqual(procurementRequest);

    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/procurement-requests?projectId=project-1",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          assignmentIds: ["assignment-1"],
          region: "DE-HE",
          currency: "EUR",
          notes: procurementRequest.notes,
        }),
      }),
    );
    const init = fetcher.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("csrf-token");
  });

  it("refuses write requests when a CSRF token is unavailable", async () => {
    const fetcher = vi.fn();
    const repository = new HttpBimMarketDecisionRepository({ fetcher });

    await expect(repository.reviewAssignment({
      projectId: "project-1",
      assignmentId: "assignment-1",
      decision: "approved",
    })).rejects.toMatchObject({
      name: "BimMarketDecisionApiError",
      status: 403,
      code: "CSRF_TOKEN_MISSING",
    } satisfies Partial<BimMarketDecisionApiError>);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("preserves API status and error code for authorization and conflict responses", async () => {
    const forbidden = new HttpBimMarketDecisionRepository({
      fetcher: vi.fn().mockResolvedValue(response({ code: "FORBIDDEN", message: "Project access denied." }, 403)),
    });
    await expect(forbidden.listAssignments("project-1")).rejects.toMatchObject({
      name: "BimMarketDecisionApiError",
      status: 403,
      code: "FORBIDDEN",
      message: "Project access denied.",
    });

    const conflict = new HttpBimMarketDecisionRepository({
      fetcher: vi.fn().mockResolvedValue(response({ code: "BIM_MARKET_DECISION_CONFLICT" }, 409)),
      csrfTokenProvider: () => "csrf-token",
    });
    await expect(conflict.reviewAssignment({
      projectId: "project-1",
      assignmentId: "assignment-1",
      decision: "rejected",
      reason: "Does not meet the project specification.",
    })).rejects.toMatchObject({
      name: "BimMarketDecisionApiError",
      status: 409,
      code: "BIM_MARKET_DECISION_CONFLICT",
    });
  });

  it("rejects an RFQ response that claims it was sent", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ request: procurementRequest, sent: true }, 201));
    const repository = new HttpBimMarketDecisionRepository({
      fetcher,
      csrfTokenProvider: () => "csrf-token",
    });

    await expect(repository.createRfqDraft({
      projectId: "project-1",
      assignmentIds: ["assignment-1"],
      region: "DE-HE",
      currency: "EUR",
    })).rejects.toThrow("RFQ API returned an unexpected dispatch state");
  });
});
