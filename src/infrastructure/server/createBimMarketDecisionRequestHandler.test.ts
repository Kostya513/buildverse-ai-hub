import { describe, expect, it, vi } from "vitest";
import { createBimMarketDecisionRequestHandler } from "./createBimMarketDecisionRequestHandler";

const harness = (authenticated = true, assignmentRecord: unknown = null) => {
  const assignments = { list: vi.fn(async () => [{ id: "assignment-1" }]), getById: vi.fn(async () => assignmentRecord), create: vi.fn(async (value: unknown) => value) };
  const reviews = { listAuditEvents: vi.fn(async () => []), commitDecision: vi.fn(async (value: { assignment: unknown }) => value.assignment) };
  const procurementRequests = {
    list: vi.fn(async () => [{ id: "rfq-1" }]),
    getById: vi.fn(async () => ({ id: "rfq-1", ownerId: "session-owner", projectId: "p1", supplierId: "supplier-1", status: "draft", createdAt: "2026-12-20T00:00:00.000Z", sentAt: null })),
    createDraft: vi.fn(async (value: unknown) => value),
  };
  const market = {
    listRequirements: vi.fn(async () => []), getProduct: vi.fn(async () => null),
    listOffers: vi.fn(async () => []), listSuppliers: vi.fn(async () => []),
  };
  const catalogue = { getLatestForProduct: vi.fn(async () => null), getById: vi.fn(async () => null) };
  const projectScopeQuery = vi.fn(async (sql: string) => {
    if (sql.includes("SELECT owner_id FROM buildverse_projects")) return { rows: [{ owner_id: "project-owner" }], rowCount: 1 };
    if (sql.includes("FROM buildverse_supplier_delivery_routes")) return { rows: [
      { id: "route-1", channel: "supplier_portal", verified_at: new Date("2026-12-20T00:00:00.000Z"), valid_until: null },
    ], rowCount: 1 };
    return { rows: [{ role: "editor" }], rowCount: 1 };
  });
  const pool = {
    connect: vi.fn(async () => ({
      query: projectScopeQuery,
      release: vi.fn(),
    })),
  };
  const authenticator = {
    authenticate: vi.fn(async (_request: Request, _intent: "read" | "write") => authenticated ? { ownerId: "session-owner" } : null),
  };
  const deliveryRoutes = { getVerifiedActiveRoute: vi.fn(async () => ({ supplierId: "supplier-1", routeId: "route-1", channel: "supplier_portal" as const, verifiedAt: "2026-12-20T00:00:00.000Z", validUntil: null, active: true })) };
  const dispatches = { enqueue: vi.fn(async (value: unknown) => ({ ...value as object, status: "queued" })) };
  const sentRfq = {
    id:"rfq-1",ownerId:"project-owner",projectId:"p1",supplierId:"supplier-1",currency:"EUR",
    status:"sent" as const,createdAt:"2026-12-20T09:00:00.000Z",createdBy:"project-owner",
    sentAt:"2026-12-20T10:00:00.000Z",notes:"",
    lines:[{id:"rfq-line-1",requirementId:"req-1",elementGlobalId:"0A1_b2C3d4E5f6G7h8I9jK",
      productId:"product-1",offerId:"offer-1",quantity:10,unit:"m3",unitPriceMinor:15000,
      currency:"EUR",supplierId:"supplier-1"}],
  };
  const supplierQuotes = {
    getSentSnapshot: vi.fn(async (): Promise<typeof sentRfq | null> => sentRfq),
    recordAssessment: vi.fn(async (value: unknown) => value),
    getById: vi.fn(async () => null),
  };
  const purchaseOrders = { listForProject: vi.fn(async () => [{ id: "po-1", status: "approved_pending_dispatch" }]), approveFromQuote: vi.fn(async (value: unknown) => ({ id: "po-1", ...(value as object), status: "approved_pending_dispatch" })) };
  const purchaseOrderDispatches = {
    enqueue: vi.fn(async (value: unknown) => ({ dispatchId: "po-dispatch-1", ...(value as object), state: "queued" })),
    listForProject: vi.fn(async () => []),
  };
  const dispatchResolution = { submitApproval: vi.fn(async (value: unknown) => ({ status: "pending_second_approval", ...(value as object), resultingState: "delivery_unknown" })) };
  const handler = createBimMarketDecisionRequestHandler({
    authenticator, pool: pool as never, market: market as never,
    assignments: assignments as never, reviews: reviews as never,
    catalogue: catalogue as never, procurementRequests: procurementRequests as never,
    deliveryRoutes: deliveryRoutes as never, dispatches: dispatches as never,
    dispatchResolution: dispatchResolution as never, supplierQuotes: supplierQuotes as never, purchaseOrders: purchaseOrders as never, purchaseOrderDispatches: purchaseOrderDispatches as never,
  });
  return { handler, assignments, reviews, procurementRequests, market, catalogue, pool, authenticator, deliveryRoutes, dispatches, dispatchResolution, supplierQuotes, purchaseOrders, purchaseOrderDispatches };
};

describe("BIM market decision API", () => {
  it("rejects anonymous assignment reads", async () => {
    const h = harness(false);
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/bim-assignments?projectId=p1"));
    expect(response.status).toBe(401);
    expect(h.assignments.list).not.toHaveBeenCalled();
  });

  it("scopes assignment reads to the authenticated tenant and requested project", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/bim-assignments?projectId=p1&ownerId=attacker&modelRevisionId=r1"));
    expect(response.status).toBe(200);
    expect(h.assignments.list).toHaveBeenCalledWith("session-owner", "p1", "r1");
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "read");
  });

  it("lists procurement requests using the server-derived tenant identity", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests?projectId=p1&ownerId=attacker"));
    expect(response.status).toBe(200);
    expect(h.procurementRequests.list).toHaveBeenCalledWith("session-owner", "p1");
  });

  it("reads one procurement draft only within the authenticated project scope", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1?projectId=p1"));
    expect(response.status).toBe(200);
    expect(h.procurementRequests.getById).toHaveBeenCalledWith("session-owner", "p1", "rfq-1");
    await expect(response.json()).resolves.toMatchObject({ request: { id: "rfq-1", status: "draft" } });
  });

  it("returns assignment audit events only within the session project scope", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/bim-assignments/a1/audit?projectId=p1"));
    expect(response.status).toBe(200);
    expect(h.reviews.listAuditEvents).toHaveBeenCalledWith("session-owner", "p1", "a1");
  });

  it("requires a project scope before reading procurement requests", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests"));
    expect(response.status).toBe(400);
    expect(h.procurementRequests.list).not.toHaveBeenCalled();
  });

  it("requires write authentication for assignment proposal", async () => {
    const h = harness(false);
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/bim-assignments?projectId=p1", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ requirementId: "r", productId: "p", offerId: "o", region: "DE-HE", currency: "EUR" }),
    }));
    expect(response.status).toBe(401);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
  });

  it("does not accept unsupported methods", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/bim-assignments?projectId=p1", { method: "PUT" }));
    expect(response.status).toBe(405);
  });

  it("does not accept a client-supplied owner as identity on RFQ draft writes", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests?projectId=p1", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ownerId: "attacker", assignmentIds: [], region: "DE-HE", currency: "EUR" }),
    }));
    expect(response.status).toBe(400);
    expect(h.procurementRequests.createDraft).not.toHaveBeenCalled();
  });

  it("approves a proposed assignment using the authenticated actor and records the transition", async () => {
    const assignment = {
      id: "assignment-1",
      ownerId: "session-owner",
      projectId: "p1",
      modelRevisionId: "revision-1",
      requirementId: "requirement-1",
      elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
      productId: "product-1",
      specificationSnapshotId: "snapshot-1",
      catalogueVersion: "catalogue-v7",
      marketOfferId: "offer-1",
      supplierId: "supplier-1",
      offerObservedAt: "2026-12-20T10:00:00.000Z",
      offerValidUntil: "2026-12-31T23:59:59.000Z",
      unitPriceMinor: 1250,
      currency: "EUR",
      taxRatePercent: 19,
      taxIncluded: false,
      quantity: 10,
      unit: "m2",
      status: "proposed",
      proposedBy: "session-owner",
      createdAt: "2026-12-20T11:00:00.000Z",
    };
    const h = harness(true, assignment);
    const response = await h.handler(new Request(
      "https://buildverse.test/api/v1/market/bim-assignments/assignment-1/review?projectId=p1",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "approved" }) },
    ));
    expect(response.status).toBe(200);
    expect(h.reviews.commitDecision).toHaveBeenCalledWith(expect.objectContaining({
      expectedStatus: "proposed",
      assignment: expect.objectContaining({ status: "approved", approvedBy: "session-owner" }),
      auditEvent: expect.objectContaining({
        actorId: "session-owner",
        previousStatus: "proposed",
        resultingStatus: "approved",
      }),
    }));
  });

});

describe("RFQ dispatch API", () => {
  it("requires a session and idempotency key before dispatching", async () => {
    const anonymous = harness(false);
    const denied = await anonymous.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/dispatch?projectId=p1", { method: "POST", headers: { "idempotency-key": "key-1" } }));
    expect(denied.status).toBe(401);
    const missingKey = harness();
    const invalid = await missingKey.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/dispatch?projectId=p1", { method: "POST" }));
    expect(invalid.status).toBe(400);
    expect(missingKey.dispatches.enqueue).not.toHaveBeenCalled();
  });

  it("queues a server-scoped RFQ using the session identity and idempotency key", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/dispatch?projectId=p1&ownerId=attacker", {
      method: "POST", headers: { "idempotency-key": "dispatch-key-1" },
    }));
    expect(response.status).toBe(202);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
    expect(h.procurementRequests.getById).toHaveBeenCalledWith("session-owner", "p1", "rfq-1");
    expect(h.deliveryRoutes.getVerifiedActiveRoute).toHaveBeenCalledWith("supplier-1");
    expect(h.dispatches.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: "dispatch-key-1", ownerId: "session-owner", projectId: "p1", requestedBy: "session-owner",
    }));
  });
});

describe("RFQ delivery uncertainty resolution API", () => {
  it("requires authentication and submits a server-scoped resolution request", async () => {
    const anonymous = harness(false);
    const denied = await anonymous.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/d1/delivery-resolution?projectId=p1", {
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({decision:"confirm_not_delivered",evidenceReference:"case:SUP-1"}),
    }));
    expect(denied.status).toBe(401);
    const h=harness();
    const response=await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/d1/delivery-resolution?projectId=p1&ownerId=attacker",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({decision:"confirm_not_delivered",evidenceReference:"case:SUP-1"}),
    }));
    expect(response.status).toBe(202);
    expect(h.pool.connect).toHaveBeenCalled();

    expect(h.dispatchResolution.submitApproval).toHaveBeenCalledWith(expect.objectContaining({
      dispatchId:"d1",ownerId:"project-owner",projectId:"p1",actorId:"session-owner",
      resolution:{decision:"confirm_not_delivered",evidenceReference:"case:SUP-1"},
    }));
  });


  it("returns 202 while a second administrator attestation still awaits provider verification", async () => {
    const h = harness();
    h.dispatchResolution.submitApproval.mockResolvedValue({
      status:"awaiting_provider_verification",
      resultingState:"delivery_unknown",
    });
    const response = await h.handler(new Request(
      "https://buildverse.test/api/v1/market/procurement-requests/d1/delivery-resolution?projectId=p1",
      { method:"POST", headers:{"content-type":"application/json"},
        body:JSON.stringify({decision:"confirm_not_delivered",evidenceReference:"case:SUP-1"}) },
    ));
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toMatchObject({
      resolution:{status:"awaiting_provider_verification",resultingState:"delivery_unknown"},
    });
  });

  it("requires a channel and valid receipt fields for a delivered attestation", async () => {
    const h=harness();
    const response=await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/d1/delivery-resolution?projectId=p1",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({decision:"confirm_delivered",evidenceReference:"case:SUP-1",providerMessageId:"message-1",acceptedAt:"2026-12-25T09:59:00.000Z"}),
    }));
    expect(response.status).toBe(400);
    expect(h.dispatchResolution.submitApproval).not.toHaveBeenCalled();
  });
});

describe("Supplier quote intake API", () => {
  const quote = {
    id:"quote-1",rfqId:"rfq-1",supplierId:"supplier-1",currency:"EUR",
    sourceReference:"supplier-portal:response-77",issuedAt:"2026-12-20T10:30:00.000Z",
    receivedAt:"2026-12-20T10:35:00.000Z",validUntil:"2027-01-05T00:00:00.000Z",notes:"",
    lines:[{id:"quote-line-1",rfqLineId:"rfq-line-1",productId:"product-1",quantity:10,
      unit:"m3",unitPriceMinor:15000,taxRatePercent:19,taxIncluded:false,leadTimeDays:4}],
  };
  it("requires a session and idempotency key before supplier quote intake", async () => {
    const anonymous=harness(false);
    const denied=await anonymous.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/quotes?projectId=p1",{
      method:"POST",headers:{"content-type":"application/json","idempotency-key":"quote-key"},
      body:JSON.stringify({quote}),
    }));
    expect(denied.status).toBe(401);
    const missing=harness();
    const response=await missing.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/quotes?projectId=p1",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({quote}),
    }));
    expect(response.status).toBe(400);
    expect(missing.supplierQuotes.recordAssessment).not.toHaveBeenCalled();
  });

  it("allows a project editor to record a quote using server-derived project ownership", async () => {
    const h=harness();
    const response=await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/quotes?projectId=p1&ownerId=attacker",{
      method:"POST",headers:{"content-type":"application/json","idempotency-key":"quote-key-1"},
      body:JSON.stringify({quote}),
    }));
    expect(response.status).toBe(201);
    expect(h.supplierQuotes.getSentSnapshot).toHaveBeenCalledWith("project-owner","p1","rfq-1");
    expect(h.supplierQuotes.recordAssessment).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey:"quote-key-1",ownerId:"project-owner",projectId:"p1",recordedBy:"session-owner",
      quote:expect.objectContaining({id:"quote-1",supplierId:"supplier-1"}),
    }));
  });

  it("rejects a quote whose RFQ identity differs from the route", async () => {
    const h=harness();
    const response=await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-other/quotes?projectId=p1",{
      method:"POST",headers:{"content-type":"application/json","idempotency-key":"quote-key-2"},
      body:JSON.stringify({quote}),
    }));
    expect(response.status).toBe(400);
    expect(h.supplierQuotes.recordAssessment).not.toHaveBeenCalled();
  });

  it("does not record a quote when no provider-confirmed delivered RFQ exists", async () => {
    const h=harness();
    h.supplierQuotes.getSentSnapshot.mockResolvedValue(null);
    const response=await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/quotes?projectId=p1",{
      method:"POST",headers:{"content-type":"application/json","idempotency-key":"quote-key-3"},
      body:JSON.stringify({quote}),
    }));
    expect(response.status).toBe(404);
    expect(h.supplierQuotes.recordAssessment).not.toHaveBeenCalled();
  });
});


describe("Purchase order listing API", () => {
  it("lists persisted orders within the server-derived project owner scope", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/orders?projectId=p1&ownerId=attacker"));
    expect(response.status).toBe(200);
    expect(h.purchaseOrders.listForProject).toHaveBeenCalledWith({ ownerId: "project-owner", projectId: "p1", actorId: "session-owner" });
    await expect(response.json()).resolves.toMatchObject({ orders: [{ id: "po-1" }] });
  });
  it("rejects anonymous order listing", async () => {
    const h = harness(false);
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/orders?projectId=p1"));
    expect(response.status).toBe(401);
    expect(h.purchaseOrders.listForProject).not.toHaveBeenCalled();
  });
});

describe("Purchase order approval API", () => {
  it("requires authentication, an idempotency key and a human rationale", async () => {
    const anonymous = harness(false);
    const denied = await anonymous.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/quotes/quote-1/award?projectId=p1", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "order-key" },
      body: JSON.stringify({ rationale: "Проверены условия закупки и коммерческие риски." }),
    }));
    expect(denied.status).toBe(401);
    const missing = harness();
    const response = await missing.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/quotes/quote-1/award?projectId=p1", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ rationale: "Проверены условия закупки и коммерческие риски." }),
    }));
    expect(response.status).toBe(400);
    expect(missing.purchaseOrders.approveFromQuote).not.toHaveBeenCalled();
  });

  it("creates an internal order approval from the quote and RFQ in the route", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests/rfq-1/quotes/quote-1/award?projectId=p1&ownerId=attacker", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "order-key-1" },
      body: JSON.stringify({ rationale: "Проверены налоговые условия, срок поставки и коммерческие риски." }),
    }));
    expect(response.status).toBe(201);
    expect(h.purchaseOrders.approveFromQuote).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: "project-owner", projectId: "p1", rfqId: "rfq-1", quoteId: "quote-1",
      actorId: "session-owner", idempotencyKey: "order-key-1",
    }));
    await expect(response.json()).resolves.toMatchObject({
      dispatched: false, order: { status: "approved_pending_dispatch" },
    });
  });
});

describe("Purchase order dispatch listing API", () => {
  it("lists persisted dispatch states using the server-derived project owner", async () => {
    const h = harness();
    h.purchaseOrderDispatches.listForProject.mockResolvedValue([{
      dispatchId: "dispatch-1", purchaseOrderId: "po-1", supplierId: "supplier-1",
      routeId: "route-1", channel: "supplier_portal", state: "queued", requestedAt: "2026-12-26T10:00:00.000Z",
    } as never]);
    const response = await h.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/dispatches?projectId=p1&ownerId=attacker",
    ));
    expect(response.status).toBe(200);
    expect(h.purchaseOrderDispatches.listForProject).toHaveBeenCalledWith({
      ownerId: "project-owner", projectId: "p1", actorId: "session-owner",
    });
    await expect(response.json()).resolves.toMatchObject({
      dispatches: [{ dispatchId: "dispatch-1", purchaseOrderId: "po-1", state: "queued" }],
    });
  });

  it("rejects anonymous dispatch status reads", async () => {
    const h = harness(false);
    const response = await h.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/dispatches?projectId=p1",
    ));
    expect(response.status).toBe(401);
    expect(h.purchaseOrderDispatches.listForProject).not.toHaveBeenCalled();
  });
});

describe("Purchase order delivery route API", () => {
  it("returns active verified routes only for an order in the authorized project", async () => {
    const h = harness();
    const response = await h.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/po-1/delivery-routes?projectId=p1&ownerId=attacker",
    ));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      routes: [{ routeId: "route-1", channel: "supplier_portal", validUntil: null }],
    });
    expect(h.purchaseOrders.listForProject).toHaveBeenCalledWith({
      ownerId: "project-owner", projectId: "p1", actorId: "session-owner",
    });
    const routeQuery = h.pool.connect.mock.results[1]?.value;
    expect(routeQuery).toBeDefined();
    const sql = h.pool.connect.mock.results[1]?.value;
    expect(sql).toBeDefined();
    expect(h.pool.connect).toHaveBeenCalledTimes(2);
    const routeClient = await h.pool.connect.mock.results[1].value;
    expect(routeClient.query.mock.calls[0][0]).toContain("provider_identity IS NOT NULL");
    expect(routeClient.query.mock.calls[0][0]).toContain("length(trim(provider_identity)) > 0");
  });

  it("rejects anonymous reads and orders outside the project", async () => {
    const anonymous = harness(false);
    const denied = await anonymous.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/po-1/delivery-routes?projectId=p1",
    ));
    expect(denied.status).toBe(401);

    const missingOrder = harness();
    missingOrder.purchaseOrders.listForProject.mockResolvedValue([]);
    const missing = await missingOrder.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/po-1/delivery-routes?projectId=p1",
    ));
    expect(missing.status).toBe(404);
  });
});

describe("Purchase order dispatch API", () => {
  it("requires authentication and an idempotency key before enqueue", async () => {
    const anonymous = harness(false);
    const denied = await anonymous.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/po-1/dispatch?projectId=p1",
      { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "po-key" },
        body: JSON.stringify({ routeId: "route-1" }) },
    ));
    expect(denied.status).toBe(401);
    expect(anonymous.purchaseOrderDispatches.enqueue).not.toHaveBeenCalled();

    const missingKey = harness();
    const missing = await missingKey.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/po-1/dispatch?projectId=p1",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ routeId: "route-1" }) },
    ));
    expect(missing.status).toBe(400);
    expect(missingKey.purchaseOrderDispatches.enqueue).not.toHaveBeenCalled();
  });

  it("queues a project-scoped order with server-derived owner and actor without claiming supplier delivery", async () => {
    const h = harness();
    const response = await h.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/po-1/dispatch?projectId=p1&ownerId=attacker",
      { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "po-dispatch-key" },
        body: JSON.stringify({ routeId: "route-1" }) },
    ));
    expect(response.status).toBe(202);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
    expect(h.purchaseOrderDispatches.enqueue).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: "po-dispatch-key", ownerId: "project-owner", projectId: "p1",
      requestedBy: "session-owner", purchaseOrderId: "po-1", routeId: "route-1",
    }));
    await expect(response.json()).resolves.toMatchObject({
      dispatch: { state: "queued" }, sent: false, supplierAccepted: false,
    });
  });

  it("rejects malformed route identifiers before touching the dispatch repository", async () => {
    const h = harness();
    const response = await h.handler(new Request(
      "https://buildverse.test/api/v1/market/purchase-orders/po-1/dispatch?projectId=p1",
      { method: "POST", headers: { "content-type": "application/json", "idempotency-key": "po-key" },
        body: JSON.stringify({ routeId: "" }) },
    ));
    expect(response.status).toBe(400);
    expect(h.purchaseOrderDispatches.enqueue).not.toHaveBeenCalled();
  });
});
