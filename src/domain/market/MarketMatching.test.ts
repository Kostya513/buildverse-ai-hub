// @vitest-environment node
import { describe, expect, it } from "vitest";
import { rankMarketOffers, type MarketMatchContext } from "./MarketMatching";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "./ConstructionMarket";

const requirement: BimMaterialRequirement = {
  id: "req-1", ownerId: "owner-1", projectId: "project-1", modelRevisionId: "rev-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete",
  specification: { strengthClass: "C30/37", density: 2400 }, quantity: 24.5,
  unit: "m3", requiredBy: null, status: "draft",
};
const product = (overrides: Partial<ConstructionProduct> = {}): ConstructionProduct => ({
  id: "product-1", manufacturer: "Example", name: "Ready-mix concrete", category: "concrete",
  technicalAttributes: { strengthClass: "C30/37", density: 2400 }, declaredUnit: "m3", certificates: [],
  ...overrides,
});
const offer = (overrides: Partial<MarketOffer> = {}): MarketOffer => ({
  id: "offer-1", supplierId: "supplier-1", productId: "product-1", sourceType: "manual_quote",
  sourceReference: "quote-001", observedAt: "2026-12-18T10:00:00.000Z",
  validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 125000, currency: "EUR", unit: "m3",
  taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 3,
  deliveryRegion: "DE-HE", verificationStatus: "transaction_verified", ...overrides,
});
const supplier: Supplier = {
  id: "supplier-1", legalName: "Example GmbH", displayName: "Example", countryCode: "DE",
  verificationStatus: "verified",
};
const context: MarketMatchContext = {
  region: "DE-HE", currency: "EUR", now: "2026-12-18T12:00:00.000Z",
};

describe("explainable BIM-to-market matching", () => {
  it("marks a fully evidenced, technically matching offer as compatible", () => {
    const [match] = rankMarketOffers(requirement, [{ product: product(), offer: offer(), supplier }], context);
    expect(match.status).toBe("compatible");
    expect(match.score).toBe(100);
    expect(match.blockers).toEqual([]);
  });

  it("requires review when required technical evidence is missing", () => {
    const [match] = rankMarketOffers(requirement, [{
      product: product({ technicalAttributes: { strengthClass: "C30/37" } }), offer: offer(), supplier,
    }], context);
    expect(match.status).toBe("review_required");
    expect(match.missingAttributes).toContain("density");
  });

  it("rejects unit, currency, region and technical mismatches instead of guessing conversions", () => {
    const [match] = rankMarketOffers(requirement, [{
      product: product({ technicalAttributes: { strengthClass: "C25/30", density: 2400 } }),
      offer: offer({ unit: "ton", currency: "USD", deliveryRegion: "DE-BY" }), supplier,
    }], context);
    expect(match.status).toBe("rejected");
    expect(match.blockers).toEqual(expect.arrayContaining([
      "Unit mismatch; automatic conversion is not enabled",
      "Currency differs; no exchange-rate conversion was applied",
      "Offer delivery region does not match the requested region",
      "Technical attribute differs: strengthClass",
    ]));
  });

  it("does not rank expired or unverified offers as compatible", () => {
    const [expired] = rankMarketOffers(requirement, [{
      product: product(), offer: offer({ validUntil: "2026-12-17T00:00:00.000Z" }), supplier,
    }], context);
    const [unverified] = rankMarketOffers(requirement, [{
      product: product(), offer: offer({ verificationStatus: "unverified" }), supplier,
    }], context);
    expect(expired.status).toBe("rejected");
    expect(unverified.status).toBe("rejected");
  });

  it("sorts compatible and reviewable candidates before rejected candidates deterministically", () => {
    const candidates = [
      { product: product({ id: "bad", technicalAttributes: { strengthClass: "C20/25", density: 2400 } }), offer: offer({ id: "bad", productId: "bad" }), supplier },
      { product: product({ id: "review", technicalAttributes: { strengthClass: "C30/37" } }), offer: offer({ id: "review", productId: "review", verificationStatus: "supplier_confirmed" }), supplier },
      { product: product(), offer: offer({ id: "good" }), supplier },
    ];
    expect(rankMarketOffers(requirement, candidates, context).map((match) => match.offer.id))
      .toEqual(["good", "review", "bad"]);
  });
});
