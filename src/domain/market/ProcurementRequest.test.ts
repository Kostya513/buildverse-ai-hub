// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createProcurementRequestDraft } from "./ProcurementRequest";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "./ConstructionMarket";
import type { MarketMatch } from "./MarketMatching";

const requirement: BimMaterialRequirement = {
  id: "req-1", ownerId: "owner-1", projectId: "project-1", modelRevisionId: "rev-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete",
  specification: { strengthClass: "C30/37" }, quantity: 10, unit: "m3", requiredBy: null, status: "approved",
};
const product: ConstructionProduct = {
  id: "product-1", manufacturer: "Producer", name: "Concrete", category: "concrete",
  technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [],
};
const supplier: Supplier = {
  id: "supplier-1", legalName: "Supplier GmbH", displayName: "Supplier", countryCode: "DE", verificationStatus: "verified",
};
const offer: MarketOffer = {
  id: "offer-1", supplierId: supplier.id, productId: product.id, sourceType: "manual_quote",
  sourceReference: "quote-1", observedAt: "2026-12-18T10:00:00.000Z",
  validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 15000, currency: "EUR", unit: "m3",
  taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 2,
  deliveryRegion: "DE-HE", verificationStatus: "transaction_verified",
};
const match: MarketMatch = {
  requirementId: requirement.id, product, offer, supplier, status: "compatible", score: 100,
  reasons: [], blockers: [], missingAttributes: [],
};
const input = { id: "rfq-1", createdAt: "2026-12-18T12:00:00.000Z", requirements: [requirement], selectedMatches: [match] };

describe("procurement request draft", () => {
  it("creates a supplier-specific RFQ draft without sending it", () => {
    expect(createProcurementRequestDraft(input)).toMatchObject({
      id: "rfq-1", supplierId: "supplier-1", currency: "EUR", status: "draft",
      lines: [{
        requirementId: "req-1", quantity: 10, unit: "m3", unitPriceMinor: 15000,
        offerSnapshot: {
          offerId: "offer-1", revisionRootOfferId: "offer-1", revisionNumber: 1,
          supplierId: "supplier-1", productId: "product-1", sourceType: "manual_quote",
          sourceReference: "quote-1", observedAt: "2026-12-18T10:00:00.000Z",
          validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 15000, currency: "EUR", unit: "m3",
          taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 2,
          deliveryRegion: "DE-HE", deliveryTerms: null, verificationStatus: "transaction_verified",
          evidenceUri: null, evidenceDocumentId: null, evidenceSha256: null,
        },
      }],
    });
  });

  it("requires approved requirements and fully compatible verified matches", () => {
    expect(() => createProcurementRequestDraft({
      ...input, requirements: [{ ...requirement, status: "draft" }],
    })).toThrow("Only approved");
    expect(() => createProcurementRequestDraft({
      ...input, selectedMatches: [{ ...match, status: "review_required" }],
    })).toThrow("fully compatible");
  });

  it("prevents mixing projects, model revisions, suppliers or currencies", () => {
    expect(() => createProcurementRequestDraft({
      ...input, requirements: [requirement, { ...requirement, id: "req-2", projectId: "project-2" }],
      selectedMatches: [match, { ...match, requirementId: "req-2" }],
    })).toThrow("cannot mix");
    expect(() => createProcurementRequestDraft({
      ...input, selectedMatches: [{ ...match, supplier: { ...supplier, id: "supplier-2" } }],
    })).toThrow("identities do not agree");
  });

  it("rejects stale or unavailable offers", () => {
    expect(() => createProcurementRequestDraft({
      ...input, selectedMatches: [{ ...match, offer: { ...offer, validUntil: "2026-12-17T00:00:00.000Z" } }],
    })).toThrow("current and in stock");
  });
});
