import { describe, expect, it, vi } from "vitest";
import { createBuildverseApiRequestHandler } from "./createBuildverseApiRequestHandler";

describe("createBuildverseApiRequestHandler", () => {
  it("dispatches authentication endpoints to the auth handler", async () => {
    const auth = vi.fn(async () => new Response("auth", { status: 200 }));
    const bim = vi.fn(async () => new Response("bim", { status: 200 }));
    const handler = createBuildverseApiRequestHandler({ auth, bim });
    const response = await handler(new Request("https://buildverse.test/api/v1/auth/session"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("auth");
    expect(auth).toHaveBeenCalledTimes(1);
    expect(bim).not.toHaveBeenCalled();
  });

  it("dispatches BIM endpoints to the BIM handler", async () => {
    const auth = vi.fn(async () => new Response("auth", { status: 200 }));
    const bim = vi.fn(async () => new Response("bim", { status: 200 }));
    const handler = createBuildverseApiRequestHandler({ auth, bim });
    const response = await handler(new Request("https://buildverse.test/api/v1/bim/models/model-1"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("bim");
    expect(bim).toHaveBeenCalledTimes(1);
    expect(auth).not.toHaveBeenCalled();
  });

  it("dispatches market endpoints to the shared market handler", async () => {
    const auth = vi.fn(async () => new Response("auth"));
    const bim = vi.fn(async () => new Response("bim"));
    const market = vi.fn(async () => new Response("market", { status: 200 }));
    const handler = createBuildverseApiRequestHandler({ auth, bim, market });
    const response = await handler(new Request("https://buildverse.test/api/v1/market/products?query=brick"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("market");
    expect(market).toHaveBeenCalledTimes(1);
    expect(auth).not.toHaveBeenCalled();
    expect(bim).not.toHaveBeenCalled();
  });

  it("does not expose market routes when the market handler is not composed", async () => {
    const handler = createBuildverseApiRequestHandler({
      auth: async () => new Response("auth"),
      bim: async () => new Response("bim"),
    });
    const response = await handler(new Request("https://buildverse.test/api/v1/market/products?query=brick"));
    expect(response.status).toBe(404);
  });

  it("rejects unknown API paths without invoking protected handlers", async () => {
    const auth = vi.fn(async () => new Response("auth"));
    const bim = vi.fn(async () => new Response("bim"));
    const market = vi.fn(async () => new Response("market"));
    const handler = createBuildverseApiRequestHandler({ auth, bim, market });
    const response = await handler(new Request("https://buildverse.test/api/v1/admin"));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(auth).not.toHaveBeenCalled();
    expect(bim).not.toHaveBeenCalled();
    expect(market).not.toHaveBeenCalled();
  });
  it("dispatches the StroyMax chat endpoint to the agent handler", async () => {
    const stroymax = vi.fn(async () => new Response("agent", { status: 200 }));
    const handler = createBuildverseApiRequestHandler({ auth: async () => new Response("auth"), bim: async () => new Response("bim"), stroymax });
    const response = await handler(new Request("https://buildverse.test/api/v1/agent/stroymax/chat", { method: "POST" }));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("agent");
    expect(stroymax).toHaveBeenCalledTimes(1);
  });

  it("returns an explicit unavailable response when StroyMax is not configured", async () => {
    const handler = createBuildverseApiRequestHandler({ auth: async () => new Response("auth"), bim: async () => new Response("bim") });
    const response = await handler(new Request("https://buildverse.test/api/v1/agent/stroymax/chat", { method: "POST" }));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: "STROYMAX_NOT_CONFIGURED" });
  });

  it("dispatches BIM market assignments and procurement routes to the decision handler before the catalogue handler", async () => {
    const auth = vi.fn(async () => new Response("auth"));
    const bim = vi.fn(async () => new Response("bim"));
    const market = vi.fn(async () => new Response("catalogue"));
    const marketDecisions = vi.fn(async () => new Response("decision", { status: 201 }));
    const handler = createBuildverseApiRequestHandler({ auth, bim, market, marketDecisions });
    const assignment = await handler(new Request("https://buildverse.test/api/v1/market/bim-assignments?projectId=p1"));
    expect(assignment.status).toBe(201);
    expect(await assignment.text()).toBe("decision");
    const rfq = await handler(new Request("https://buildverse.test/api/v1/market/procurement-requests?projectId=p1"));
    expect(rfq.status).toBe(201);
    expect(marketDecisions).toHaveBeenCalledTimes(2);
    expect(market).not.toHaveBeenCalled();
  });


  it("dispatches buyer legal profile routes to the project-scoped identity handler", async () => {
    const buyerLegalProfiles = vi.fn(async () => new Response("buyer-legal", { status: 201 }));
    const handler = createBuildverseApiRequestHandler({ auth: async () => new Response("auth"), bim: async () => new Response("bim"), buyerLegalProfiles });
    const response = await handler(new Request("https://buildverse.test/api/v1/market/buyer-legal-profiles?projectId=p1", { method: "POST" }));
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("buyer-legal");
    expect(buyerLegalProfiles).toHaveBeenCalledOnce();
  });

  it("allows only GET requests to health endpoints", async () => {
    const readiness = vi.fn(async () => true);
    const handler = createBuildverseApiRequestHandler({ auth: async () => new Response("auth"), bim: async () => new Response("bim"), readiness });
    const live = await handler(new Request("https://buildverse.test/health/live", { method: "POST" }));
    const ready = await handler(new Request("https://buildverse.test/health/ready", { method: "POST" }));
    expect(live.status).toBe(405);
    expect(live.headers.get("allow")).toBe("GET");
    expect(ready.status).toBe(405);
    expect(ready.headers.get("allow")).toBe("GET");
    expect(readiness).not.toHaveBeenCalled();
  });

  it("reports liveness without depending on PostgreSQL", async () => {
    const handler = createBuildverseApiRequestHandler({ auth: async () => new Response("auth"), bim: async () => new Response("bim") });
    const response = await handler(new Request("https://buildverse.test/health/live"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    await expect(response.json()).resolves.toEqual({ status: "live" });
  });

  it("reports readiness only when the database probe succeeds", async () => {
    const ready = vi.fn(async () => true);
    const handler = createBuildverseApiRequestHandler({ auth: async () => new Response("auth"), bim: async () => new Response("bim"), readiness: ready });
    const response = await handler(new Request("https://buildverse.test/health/ready"));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ready" });
    expect(ready).toHaveBeenCalledOnce();
  });

  it("fails readiness closed when PostgreSQL is unavailable or not configured", async () => {
    const handler = createBuildverseApiRequestHandler({ auth: async () => new Response("auth"), bim: async () => new Response("bim"), readiness: async () => { throw new Error("database unavailable"); } });
    const response = await handler(new Request("https://buildverse.test/health/ready"));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ status: "not_ready" });
  });

});
