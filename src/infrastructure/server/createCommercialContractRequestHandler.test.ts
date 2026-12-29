import { describe, expect, it, vi } from "vitest";
import { createCommercialContractRequestHandler } from "./createCommercialContractRequestHandler";

const harness = (authenticated = true) => {
  const query = vi.fn(async () => ({ rows: [{ owner_id: "project-owner" }], rowCount: 1 }));
  const pool = { connect: vi.fn(async () => ({ query, release: vi.fn() })) };
  const authenticator = { authenticate: vi.fn(async (_request: Request, _intent: "read" | "write") => authenticated ? { ownerId: "session-actor" } : null) };
  const repository = {
    createDraftFromPurchaseOrder: vi.fn(async (input: unknown) => ({ id: "contract-1", ...(input as object), status: "draft" })),
    listForProject: vi.fn(async () => [{ id: "contract-1", status: "draft" }]),
  };
  const handler = createCommercialContractRequestHandler({
    authenticator, pool: pool as never, repository: repository as never,
    now: () => new Date("2026-12-29T12:00:00.000Z"),
  });
  return { handler, query, pool, authenticator, repository };
};

describe("commercial contract API", () => {
  it("requires a session before listing or creating contracts", async () => {
    const h = harness(false);
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/commercial-contracts?projectId=p1"));
    expect(response.status).toBe(401);
    expect(h.repository.listForProject).not.toHaveBeenCalled();
  });

  it("lists contracts using the server-derived project owner and session actor", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/commercial-contracts?projectId=p1&ownerId=attacker"));
    expect(response.status).toBe(200);
    expect(h.repository.listForProject).toHaveBeenCalledWith({ ownerId: "project-owner", projectId: "p1", actorId: "session-actor" });
  });

  it("requires write authentication, JSON and an idempotency key before drafting", async () => {
    const anonymous = harness(false);
    const denied = await anonymous.handler(new Request("https://buildverse.test/api/v1/market/purchase-orders/po-1/contracts?projectId=p1", { method: "POST" }));
    expect(denied.status).toBe(401);
    const missingKey = harness();
    const invalid = await missingKey.handler(new Request("https://buildverse.test/api/v1/market/purchase-orders/po-1/contracts?projectId=p1", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    }));
    expect(invalid.status).toBe(400);
    expect(missingKey.repository.createDraftFromPurchaseOrder).not.toHaveBeenCalled();
  });

  it("creates a draft from the URL purchase order and server identity, never client owner fields", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/purchase-orders/po-1/contracts?projectId=p1&ownerId=attacker", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "contract-key-1" }, body: "{}",
    }));
    expect(response.status).toBe(201);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
    expect(h.repository.createDraftFromPurchaseOrder).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: "project-owner", projectId: "p1", purchaseOrderId: "po-1",
      actorId: "session-actor", idempotencyKey: "contract-key-1",
      createdAt: "2026-12-29T12:00:00.000Z",
    }));
    await expect(response.json()).resolves.toMatchObject({ executed: false, signed: false, contract: { status: "draft" } });
  });

  it("rejects malformed or oversized purchase-order path identifiers without calling the repository", async () => {
    const malformed = harness();
    const badEscape = await malformed.handler(new Request("https://buildverse.test/api/v1/market/purchase-orders/%E0%A4%A/contracts?projectId=p1", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "contract-key-3" }, body: "{}",
    }));
    expect(badEscape.status).toBe(400);
    expect(malformed.repository.createDraftFromPurchaseOrder).not.toHaveBeenCalled();

    const oversized = harness();
    const response = await oversized.handler(new Request(`https://buildverse.test/api/v1/market/purchase-orders/${"x".repeat(129)}/contracts?projectId=p1`, {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "contract-key-4" }, body: "{}",
    }));
    expect(response.status).toBe(400);
    expect(oversized.repository.createDraftFromPurchaseOrder).not.toHaveBeenCalled();
  });

  it("rejects a client-supplied owner in the request body", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/purchase-orders/po-1/contracts?projectId=p1", {
      method: "POST", headers: { "content-type": "application/json", "idempotency-key": "contract-key-2" },
      body: JSON.stringify({ ownerId: "attacker" }),
    }));
    expect(response.status).toBe(400);
    expect(h.repository.createDraftFromPurchaseOrder).not.toHaveBeenCalled();
  });
});
