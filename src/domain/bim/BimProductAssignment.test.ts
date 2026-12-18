// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createProposedBimProductAssignment, assertValidBimProductAssignment } from "./BimProductAssignment";
import { matchMarketOffer } from "@/domain/market/MarketMatching";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";

const requirement: BimMaterialRequirement = {
  id: "req-1", ownerId: "owner-1", projectId: "project-1", modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "insulation",
  specification: { lambda: 0.035, fireClass: "A1" }, quantity: 24, unit: "m2",
  requiredBy: null, status: "approved",
};
const product: ConstructionProduct = {
  id: "product-1", manufacturer: "Example Manufacturer", name: "Mineral wool board",
  category: "insulation", technicalAttributes: { lambda: 0.035, fireClass: "A1" },
  declaredUnit: "m2", certificates: [],
};
const supplier: Supplier = {
  id: "supplier-1", legalName: "Example GmbH", displayName: "Example",
  countryCode: "DE", verificationStatus: "verified",
};
const offer: MarketOffer = {
  id: "offer-1", supplierId: supplier.id, productId: product.id,
  sourceType: "manual_quote", sourceReference: "quote-001",
  observedAt: "2026-12-18T10:00:00.000Z", validUntil: "2026-12-31T23:59:59.000Z",
  priceMinor: 1250, currency: "EUR", unit: "m2", taxRatePercent: 19, taxIncluded: false,
  availability: "in_stock", leadTimeDays: 2, deliveryRegion: "DE-HE",
  verificationStatus: "transaction_verified",
};

const create = () => {
  const match = matchMarketOffer(requirement, product, offer, supplier, {
    region: "DE-HE", currency: "EUR", now: "2026-12-18T12:00:00.000Z",
  });
  return createProposedBimProductAssignment({
    id: "assignment-1", requirement, match, catalogueVersion: "catalogue-v7",
    specificationSnapshotId: "product-1:snapshot-7", proposedBy: "designer-1",
    createdAt: "2026-12-18T12:01:00.000Z",
  });
};

describe("BIM product assignment creation", () => {
  it("creates a proposal from a fully compatible real product and offer match", () => {
    const assignment = create();
    expect(assignment.status).toBe("proposed");
    expect(assignment.productId).toBe(product.id);
    expect(assignment.marketOfferId).toBe(offer.id);
    expect(assignment.supplierId).toBe(supplier.id);
    expect(assignment.quantity).toBe(requirement.quantity);
    expect(assignment.unitPriceMinor).toBe(offer.priceMinor);
    expect(assignment.specificationSnapshotId).toBe("product-1:snapshot-7");
  });

  it("rejects review-required or technically incompatible market matches", () => {
    const match = matchMarketOffer(requirement, product, { ...offer, availability: "limited" }, supplier, {
      region: "DE-HE", currency: "EUR", now: "2026-12-18T12:00:00.000Z",
    });
    expect(match.status).toBe("review_required");
    expect(() => createProposedBimProductAssignment({
      id: "assignment-1", requirement, match, catalogueVersion: "v7",
      specificationSnapshotId: "snapshot-7", proposedBy: "designer-1",
      createdAt: "2026-12-18T12:01:00.000Z",
    })).toThrow("Only fully compatible");
  });

  it("rejects a match produced for a different requirement", () => {
    const assignment = create();
    const match = matchMarketOffer(requirement, product, offer, supplier, {
      region: "DE-HE", currency: "EUR", now: "2026-12-18T12:00:00.000Z",
    });
    expect(() => createProposedBimProductAssignment({
      id: "assignment-1", requirement: { ...requirement, id: "other-req" }, match,
      catalogueVersion: "v7", specificationSnapshotId: "snapshot-7",
      proposedBy: "designer-1", createdAt: "2026-12-18T12:01:00.000Z",
    })).toThrow("different BIM requirement");
    expect(() => assertValidBimProductAssignment({ ...assignment, unitPriceMinor: Number.MAX_SAFE_INTEGER + 1 }))
      .toThrow("safe integer");
  });
});
