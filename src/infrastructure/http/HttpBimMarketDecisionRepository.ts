import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { BimProductAssignmentAuditEvent, BimAssignmentDecision } from "@/application/ports/BimProductAssignmentReviewRepository";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { CommercialContract } from "@/domain/market/CommercialContract";
import type { VerifiedSupplierDeliveryRoute } from "@/application/ports/ProcurementDispatchRepository";

export interface PurchaseOrderDeliveryRouteOption {
  routeId: string;
  channel: VerifiedSupplierDeliveryRoute["channel"];
  verifiedAt: string;
  validUntil: string | null;
}

export interface PurchaseOrderDispatchSummary {
  dispatchId: string;
  purchaseOrderId: string;
  supplierId: string;
  routeId: string;
  channel: VerifiedSupplierDeliveryRoute["channel"];
  state: "queued" | "processing" | "delivery_unknown" | "delivered" | "permanent_failed";
  requestedAt: string;
}

export class BimMarketDecisionApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "BimMarketDecisionApiError";
  }
}

export interface HttpBimMarketDecisionRepositoryOptions {
  basePath?: string;
  fetcher?: typeof fetch;
  csrfTokenProvider?: () => string | null;
}

/** Same-origin, session-authenticated adapter for BIM sourcing decisions and RFQ drafts. */
export class HttpBimMarketDecisionRepository {
  private readonly basePath: string;
  private readonly fetcher: typeof fetch;
  private readonly csrfTokenProvider?: () => string | null;

  constructor(options: HttpBimMarketDecisionRepositoryOptions = {}) {
    this.basePath = (options.basePath ?? "/api/v1/market").replace(/\/$/, "");
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.csrfTokenProvider = options.csrfTokenProvider;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (init.body) headers.set("Content-Type", "application/json");
    if (method !== "GET" && method !== "HEAD") {
      const token = this.csrfTokenProvider?.();
      if (!token) throw new BimMarketDecisionApiError("A valid CSRF token is required.", 403, "CSRF_TOKEN_MISSING");
      headers.set("x-csrf-token", token);
    }
    const response = await this.fetcher(`${this.basePath}${path}`, {
      ...init, credentials: "include", cache: "no-store", headers,
    });
    if (!response.ok) {
      let message = `BIM market API request failed (${response.status})`;
      let code: string | undefined;
      try {
        const payload: unknown = await response.json();
        if (payload && typeof payload === "object") {
          const record = payload as Record<string, unknown>;
          if (typeof record.message === "string") message = record.message;
          if (typeof record.code === "string") code = record.code;
        }
      } catch { /* status remains authoritative */ }
      throw new BimMarketDecisionApiError(message, response.status, code);
    }
    return response.json() as Promise<T>;
  }

  async listAssignments(projectId: string, modelRevisionId?: string): Promise<BimProductAssignment[]> {
    const params = new URLSearchParams({ projectId });
    if (modelRevisionId) params.set("modelRevisionId", modelRevisionId);
    const result = await this.request<{ assignments: BimProductAssignment[] }>(`/bim-assignments?${params}`);
    return result.assignments;
  }

  async proposeAssignment(input: {
    projectId: string; requirementId: string; productId: string;
    offerId: string; region: string; currency: string;
  }): Promise<BimProductAssignment> {
    const { projectId, ...body } = input;
    const result = await this.request<{ assignment: BimProductAssignment }>(
      `/bim-assignments?projectId=${encodeURIComponent(projectId)}`,
      { method: "POST", body: JSON.stringify(body) },
    );
    return result.assignment;
  }

  async reviewAssignment(input: {
    projectId: string; assignmentId: string; decision: BimAssignmentDecision; reason?: string;
  }): Promise<BimProductAssignment> {
    const { projectId, assignmentId, ...body } = input;
    const result = await this.request<{ assignment: BimProductAssignment; auditEvent: BimProductAssignmentAuditEvent }>(
      `/bim-assignments/${encodeURIComponent(assignmentId)}/review?projectId=${encodeURIComponent(projectId)}`,
      { method: "POST", body: JSON.stringify(body) },
    );
    return result.assignment;
  }

  async listAuditEvents(projectId: string, assignmentId: string): Promise<BimProductAssignmentAuditEvent[]> {
    const result = await this.request<{ events: BimProductAssignmentAuditEvent[] }>(
      `/bim-assignments/${encodeURIComponent(assignmentId)}/audit?projectId=${encodeURIComponent(projectId)}`,
    );
    return result.events;
  }

  async listProcurementRequests(projectId: string): Promise<ProcurementRequest[]> {
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ requests: ProcurementRequest[] }>(`/procurement-requests?${params}`);
    return result.requests;
  }

  async listCommercialContracts(projectId: string): Promise<CommercialContract[]> {
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ contracts: CommercialContract[] }>(`/commercial-contracts?${params}`);
    return result.contracts;
  }

  async createCommercialContractDraft(input: {
    projectId: string; purchaseOrderId: string; idempotencyKey: string;
  }): Promise<CommercialContract> {
    const { projectId, purchaseOrderId, idempotencyKey } = input;
    if (!idempotencyKey.trim() || idempotencyKey.length > 128) {
      throw new BimMarketDecisionApiError("A valid idempotency key is required.", 400, "IDEMPOTENCY_KEY_REQUIRED");
    }
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ contract: CommercialContract; executed: false; signed: false }>(
      `/purchase-orders/${encodeURIComponent(purchaseOrderId)}/contracts?${params}`,
      { method: "POST", headers: { "idempotency-key": idempotencyKey }, body: JSON.stringify({}) },
    );
    if (result.executed !== false || result.signed !== false || result.contract.status !== "draft") {
      throw new Error("Commercial contract API returned an unexpected lifecycle state");
    }
    return result.contract;
  }

  async listPurchaseOrders(projectId: string): Promise<PurchaseOrder[]> {
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ orders: PurchaseOrder[] }>(`/procurement-requests/orders?${params}`);
    return result.orders;
  }

  async listPurchaseOrderDispatches(projectId: string) {
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ dispatches: Array<{
      dispatchId: string; purchaseOrderId: string; supplierId: string; routeId: string;
      channel: "supplier_portal" | "email_gateway" | "edi";
      state: "queued" | "processing" | "delivery_unknown" | "delivered" | "permanent_failed";
      requestedAt: string;
    }> }>(`/purchase-orders/dispatches?${params}`);
    return result.dispatches;
  }

  async listPurchaseOrderDeliveryRoutes(projectId: string, purchaseOrderId: string): Promise<PurchaseOrderDeliveryRouteOption[]> {
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ routes: PurchaseOrderDeliveryRouteOption[] }>(
      `/purchase-orders/${encodeURIComponent(purchaseOrderId)}/delivery-routes?${params}`,
    );
    return result.routes;
  }

  async dispatchPurchaseOrder(input: {
    projectId: string; purchaseOrderId: string; routeId: string; idempotencyKey: string;
  }) {
    const { projectId, purchaseOrderId, routeId, idempotencyKey } = input;
    if (!idempotencyKey.trim() || idempotencyKey.length > 128) {
      throw new BimMarketDecisionApiError("A valid idempotency key is required.", 400, "IDEMPOTENCY_KEY_REQUIRED");
    }
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{
      dispatch: { dispatchId: string; state: "queued" | "processing" | "delivery_unknown" | "delivered" | "permanent_failed" };
      sent: false; supplierAccepted: false;
    }>(
      `/purchase-orders/${encodeURIComponent(purchaseOrderId)}/dispatch?${params}`,
      { method: "POST", headers: { "idempotency-key": idempotencyKey }, body: JSON.stringify({ routeId }) },
    );
    if (result.sent !== false || result.supplierAccepted !== false || result.dispatch.state !== "queued") {
      throw new Error("Purchase order dispatch API returned an unexpected queue state");
    }
    return result.dispatch;
  }

  async approveSupplierQuote(input: {
    projectId: string; rfqId: string; quoteId: string; rationale: string; idempotencyKey: string;
  }): Promise<PurchaseOrder> {
    const { projectId, rfqId, quoteId, rationale, idempotencyKey } = input;
    if (!idempotencyKey.trim() || idempotencyKey.length > 128) {
      throw new BimMarketDecisionApiError("A valid idempotency key is required.", 400, "IDEMPOTENCY_KEY_REQUIRED");
    }
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ order: PurchaseOrder; dispatched: false }>(
      `/procurement-requests/${encodeURIComponent(rfqId)}/quotes/${encodeURIComponent(quoteId)}/award?${params}`,
      { method: "POST", headers: { "idempotency-key": idempotencyKey }, body: JSON.stringify({ rationale }) },
    );
    if (result.dispatched !== false) throw new Error("Purchase order API returned an unexpected dispatch state");
    return result.order;
  }

  async listSupplierQuotes(projectId: string, rfqId: string) {
    const params = new URLSearchParams({ projectId });
    const result = await this.request<{ quotes: import("@/application/ports/SupplierQuoteRepository").SupplierQuoteAssessmentRecord[] }>(
      `/procurement-requests/${encodeURIComponent(rfqId)}/quotes?${params}`,
    );
    return result.quotes;
  }

  async createRfqDraft(input: {
    projectId: string; assignmentIds: string[]; region: string; currency: string; notes?: string;
  }): Promise<ProcurementRequest> {
    const { projectId, ...body } = input;
    const result = await this.request<{ request: ProcurementRequest; sent: false }>(
      `/procurement-requests?projectId=${encodeURIComponent(projectId)}`,
      { method: "POST", body: JSON.stringify(body) },
    );
    if (result.sent !== false) throw new Error("RFQ API returned an unexpected dispatch state");
    return result.request;
  }
}
