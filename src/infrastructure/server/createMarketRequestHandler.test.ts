import { describe, expect, it, vi } from "vitest";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";
import { createMarketRequestHandler } from "./createMarketRequestHandler";

const valid = {
  id: "requirement-1", ownerId: "attacker-controlled", projectId: "project-1", modelRevisionId: "revision-1",
  elementGlobalId: "0abcdefghijklmnopqrstu", productCategory: "concrete", specification: { grade: "C30/37" },
  quantity: 2.5, unit: "m3", requiredBy: null, status: "draft" as const,
};

const harness = (authenticated = true) => {
  const saved: BimMaterialRequirement[] = [];
  const market = {
    listSuppliers: vi.fn(async () => []),
    getProduct: vi.fn(async () => null),
    searchProducts: vi.fn(async () => []),
    listOffers: vi.fn(async () => []),
    revokeOffer: vi.fn(async () => undefined),
    saveRequirement: vi.fn(async (input: BimMaterialRequirement) => { saved.push(input); return input; }),
    reviewRequirement: vi.fn(async (id: string, actor: string, decision: "approved"|"rejected") => ({...valid,id,ownerId:actor,status:decision})),
    listRequirements: vi.fn(async () => []),
  } as unknown as ConstructionMarketRepository;
  const authenticator = { authenticate: vi.fn(async () => authenticated ? { ownerId: "session-owner" } : null) };
  return { handler: createMarketRequestHandler({ authenticator, market }), market, authenticator, saved };
};

describe("shared construction market HTTP API", () => {
  it("rejects anonymous catalogue access", async () => {
    const h = harness(false);
    const r = await h.handler(new Request("https://buildverse.test/api/v1/market/products?query=brick"));
    expect(r.status).toBe(401);
    expect(h.market.searchProducts).not.toHaveBeenCalled();
  });

  it("searches the shared catalogue through the authenticated route", async () => {
    const h = harness();
    const r = await h.handler(new Request("https://buildverse.test/api/v1/market/products?query=brick&category=masonry"));
    expect(r.status).toBe(200);
    expect(h.market.searchProducts).toHaveBeenCalledWith("brick", "masonry");
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "read");
  });

  it("does not expose private evidence URIs in public offer responses", async () => {
    const h = harness();
    vi.mocked(h.market.listOffers).mockResolvedValueOnce([{
      id:"offer-1",supplierId:"supplier-1",productId:"product-1",sourceType:"supplier_feed",
      sourceReference:"feed:offer-1",observedAt:"2026-12-20T10:00:00.000Z",validUntil:"2026-12-21T10:00:00.000Z",
      priceMinor:12500,currency:"EUR",unit:"piece",taxRatePercent:19,taxIncluded:true,
      availability:"in_stock",leadTimeDays:2,deliveryRegion:"DE-HE",verificationStatus:"supplier_confirmed",
      evidenceUri:"https://private.example/evidence/secret",evidenceDocumentId:"DOC-1",
    }]);
    const r = await h.handler(new Request("https://buildverse.test/api/v1/market/products/product-1/offers?region=DE-HE"));
    expect(r.status).toBe(200);
    const payload = await r.json() as Array<Record<string, unknown>>;
    expect(payload[0]).not.toHaveProperty("evidenceUri");
    expect(payload[0]).toHaveProperty("evidenceDocumentId", "DOC-1");
  });

  it("revokes an offer using only the authenticated supplier member identity", async () => {
    const h=harness(); const r=await h.handler(new Request("https://buildverse.test/api/v1/market/offers/offer-1/revoke",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason:"Offer withdrawn"})}));
    expect(r.status).toBe(200); expect(h.market.revokeOffer).toHaveBeenCalledWith("offer-1","session-owner","Offer withdrawn");
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"write");
  });

  it("maps supplier membership denial during offer revocation to 403", async () => {
    const h=harness();
    vi.mocked(h.market.revokeOffer).mockRejectedValueOnce(new Error("Forbidden: active supplier owner or manager membership required"));
    const r=await h.handler(new Request("https://buildverse.test/api/v1/market/offers/offer-1/revoke",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason:"Withdrawn"}),
    }));
    expect(r.status).toBe(403);
  });

  it("returns an offer-specific conflict when an offer was already revoked", async () => {
    const h=harness();
    vi.mocked(h.market.revokeOffer).mockRejectedValueOnce(new Error("Market offer revocation conflict"));
    const r=await h.handler(new Request("https://buildverse.test/api/v1/market/offers/offer-1/revoke",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason:"Withdrawn"}),
    }));
    expect(r.status).toBe(409);
    await expect(r.json()).resolves.toMatchObject({code:"MARKET_OFFER_REVOCATION_CONFLICT"});
  });

  it("rejects malformed supplier offer revocation requests before repository access", async () => {
    const h=harness();
    const r=await h.handler(new Request("https://buildverse.test/api/v1/market/offers/offer-1/revoke",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason:"   "}),
    }));
    expect(r.status).toBe(400);
    expect(h.market.revokeOffer).not.toHaveBeenCalled();
  });

  it("derives requirement owner from the server session and returns the persisted domain object", async () => {
    const h = harness();
    const r = await h.handler(new Request("https://buildverse.test/api/v1/market/requirements", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://buildverse.test" },
      body: JSON.stringify(valid),
    }));
    expect(r.status).toBe(201);
    await expect(r.json()).resolves.toMatchObject({ ownerId: "session-owner", projectId: "project-1" });
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
    expect(h.market.saveRequirement).toHaveBeenCalledWith(expect.objectContaining({ ownerId: "session-owner", projectId: "project-1" }));
    expect(h.market.saveRequirement).not.toHaveBeenCalledWith(expect.objectContaining({ ownerId: "attacker-controlled" }));
  });

  it("rejects invalid BIM GlobalId before persistence", async () => {
    const h = harness();
    const r = await h.handler(new Request("https://buildverse.test/api/v1/market/requirements", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...valid, elementGlobalId: "invalid" }),
    }));
    expect(r.status).toBe(400);
    expect(h.market.saveRequirement).not.toHaveBeenCalled();
  });

  it("maps project permission failures to 403", async () => {
    const h = harness();
    vi.mocked(h.market.saveRequirement).mockRejectedValueOnce(new Error("Forbidden: project edit membership required"));
    const r = await h.handler(new Request("https://buildverse.test/api/v1/market/requirements", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(valid),
    }));
    expect(r.status).toBe(403);
  });


  it("reviews a requirement using the authenticated actor, never a payload identity", async () => {
    const h=harness();
    const r=await h.handler(new Request("https://buildverse.test/api/v1/market/requirements/req-1/review",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({decision:"approved",ownerId:"attacker",actorUserId:"attacker"}),
    }));
    expect(r.status).toBe(200);
    expect(h.market.reviewRequirement).toHaveBeenCalledWith("req-1","session-owner","approved",undefined);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request),"write");
  });

  it("requires a rejection reason and rejects invalid review payloads before repository access", async () => {
    const h=harness();
    const r=await h.handler(new Request("https://buildverse.test/api/v1/market/requirements/req-1/review",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({decision:"rejected"}),
    }));
    expect(r.status).toBe(400);
    expect(h.market.reviewRequirement).not.toHaveBeenCalled();
  });

  it("maps concurrent or already-decided requirement reviews to 409", async () => {
    const h=harness();
    vi.mocked(h.market.reviewRequirement).mockRejectedValueOnce(new Error("Market requirement review conflict"));
    const r=await h.handler(new Request("https://buildverse.test/api/v1/market/requirements/req-1/review",{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({decision:"approved"}),
    }));
    expect(r.status).toBe(409);
  });

  it("lists requirements using only session-derived tenant identity", async () => {
    const h = harness();
    const r = await h.handler(new Request("https://buildverse.test/api/v1/market/requirements?projectId=project-1&ownerId=other"));
    expect(r.status).toBe(200);
    expect(h.market.listRequirements).toHaveBeenCalledWith("session-owner", "project-1", undefined);
  });

  it("routes supplier offer operations to the dedicated authenticated supplier handler", async () => {
    const h=harness();
    const supplierOffers=vi.fn(async()=>new Response(JSON.stringify({ok:true}),{status:200}));
    const handler=createMarketRequestHandler({authenticator:h.authenticator,market:h.market,supplierOffers});
    const response=await handler(new Request("https://buildverse.test/api/v1/market/suppliers/supplier-1/offers",{method:"GET"}));
    expect(response.status).toBe(200);
    expect(supplierOffers).toHaveBeenCalledWith(expect.any(Request));
    expect(h.authenticator.authenticate).not.toHaveBeenCalled();
  });

  it("routes the nested supplier offer confirmation endpoint", async () => {
    const h=harness();
    const supplierOffers=vi.fn(async()=>new Response("{}",{status:200}));
    const handler=createMarketRequestHandler({authenticator:h.authenticator,market:h.market,supplierOffers});
    const response=await handler(new Request("https://buildverse.test/api/v1/market/suppliers/supplier-1/offers/offer-1/confirm",{method:"POST"}));
    expect(response.status).toBe(200);
    expect(supplierOffers).toHaveBeenCalledWith(expect.any(Request));
  });
});
