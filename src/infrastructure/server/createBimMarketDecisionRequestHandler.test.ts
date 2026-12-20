import { describe, expect, it, vi } from "vitest";
import { createBimMarketDecisionRequestHandler } from "./createBimMarketDecisionRequestHandler";

const harness = (authenticated = true) => {
  const assignments = { list: vi.fn(async () => [{ id: "assignment-1" }]) };
  const reviews = { listAuditEvents: vi.fn(async () => []) };
  const procurementRequests = {
    list: vi.fn(async () => [{ id: "rfq-1" }]),
    getById: vi.fn(async () => ({ id: "rfq-1", status: "draft" })),
  };
  const authenticator = {
    authenticate: vi.fn(async () => authenticated ? { ownerId: "session-owner" } : null),
  };
  const handler = createBimMarketDecisionRequestHandler({
    authenticator,
    assignments: assignments as never,
    reviews: reviews as never,
    procurementRequests: procurementRequests as never,
  });
  return { handler, assignments, reviews, procurementRequests, authenticator };
};

describe("BIM market decision read API", () => {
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

  it("requires a project scope before reading procurement requests", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/procurement-requests"));
    expect(response.status).toBe(400);
    expect(h.procurementRequests.list).not.toHaveBeenCalled();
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

  it("does not accept write methods on read-only routes", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/bim-assignments?projectId=p1", { method: "POST" }));
    expect(response.status).toBe(405);
    expect(h.authenticator.authenticate).not.toHaveBeenCalled();
  });
});
