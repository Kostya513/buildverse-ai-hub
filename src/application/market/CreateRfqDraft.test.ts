import { describe, expect, it } from "vitest";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";
import type { MarketMatch } from "@/domain/market/MarketMatching";
import { createRfqDraft } from "./CreateRfqDraft";

const requirement: BimMaterialRequirement = {
  id: "req-a", ownerId: "owner-a", projectId: "project-a", modelRevisionId: "revision-a",
  elementGlobalId: "0abcdefghijklmnopqrstu", productCategory: "concrete",
  specification: { strengthClass: "C30/37" }, quantity: 12, unit: "m3", requiredBy: null, status: "approved",
};
const supplier: Supplier = {
  id: "supplier-a", legalName: "Example GmbH", displayName: "Example", countryCode: "DE", verificationStatus: "verified",
};
const product: ConstructionProduct = {
  id: "product-a", manufacturer: "Example", name: "Concrete C30/37", category: "concrete",
  technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [],
};
const offer: MarketOffer = {
  id: "offer-a", supplierId: supplier.id, productId: product.id, sourceType: "manual_quote",
  sourceReference: "quote:Q-1", observedAt: "2026-12-01T10:00:00.000Z",
  validUntil: "2027-01-01T10:00:00.000Z", priceMinor: 12500, currency: "EUR", unit: "m3",
  taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 4,
  deliveryRegion: "Frankfurt", verificationStatus: "transaction_verified",
};
const match = {
  product, offer, supplier, status: "compatible", score: 100, reasons: [], blockers: [], missingAttributes: [],
  requirementId: requirement.id,
} as MarketMatch;

describe("createRfqDraft", () => {
  it("creates an unsent supplier-specific draft from approved requirements", () => {
    let id = 0;
    const draft = createRfqDraft({
      requirements: [requirement], matches: [match], ownerId: "owner-a", projectId: "project-a",
      createdBy: "owner-a", createdAt: "2026-12-18T12:00:00.000Z", createId: () => `id-${++id}`,
    });
    expect(draft).toMatchObject({ supplierId: supplier.id, currency: "EUR", status: "draft", sentAt: null });
    expect(draft.lines[0]).toMatchObject({
      requirementId: "req-a", quantity: 12, unit: "m3", unitPriceMinor: 12500,
      estimatedSubtotalMinor: 150000, currency: "EUR",
    });
  });

  it("rejects unapproved requirements and review-required matches", () => {
    expect(() => createRfqDraft({
      requirements: [{ ...requirement, status: "draft" }], matches: [match],
      ownerId: "owner-a", projectId: "project-a", createdBy: "owner-a", createdAt: "2026-12-18T12:00:00.000Z",
    })).toThrow("approved requirement");
    expect(() => createRfqDraft({
      requirements: [requirement], matches: [{ ...match, status: "review_required" }],
      ownerId: "owner-a", projectId: "project-a", createdBy: "owner-a", createdAt: "2026-12-18T12:00:00.000Z",
    })).toThrow("fully compatible");
  });

  it("does not mix suppliers or currencies", () => {
    expect(() => createRfqDraft({
      requirements: [requirement], matches: [match, { ...match, supplier: { ...supplier, id: "supplier-b" } }],
      ownerId: "owner-a", projectId: "project-a", createdBy: "owner-a", createdAt: "2026-12-18T12:00:00.000Z",
    })).toThrow("exactly one");
    expect(() => createRfqDraft({
      requirements: [requirement], matches: [match, { ...match, offer: { ...offer, id: "offer-b", currency: "USD" } }],
      ownerId: "owner-a", projectId: "project-a", createdBy: "owner-a", createdAt: "2026-12-18T12:00:00.000Z",
    })).toThrow("mix currencies");
  });
});
