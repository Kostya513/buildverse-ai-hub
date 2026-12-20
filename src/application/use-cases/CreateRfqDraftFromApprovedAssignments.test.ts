// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createRfqDraftFromApprovedAssignments } from "./CreateRfqDraftFromApprovedAssignments";
import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { ProductSpecificationSnapshot } from "@/domain/market/CatalogueSnapshot";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";

const requirement: BimMaterialRequirement = {
  id: "req-1", ownerId: "owner-1", projectId: "project-1", modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "insulation",
  specification: { lambda: 0.035 }, quantity: 24, unit: "m2", requiredBy: null, status: "approved",
};
const product: ConstructionProduct = {
  id: "product-1", manufacturer: "Example Manufacturer", name: "Mineral wool board",
  category: "insulation", technicalAttributes: { lambda: 0.035 }, declaredUnit: "m2", certificates: [],
};
const supplier: Supplier = {
  id: "supplier-1", legalName: "Example GmbH", displayName: "Example", countryCode: "DE",
  verificationStatus: "verified",
};
const offer: MarketOffer = {
  id: "offer-1", supplierId: supplier.id, productId: product.id,
  sourceType: "manual_quote", sourceReference: "quote:Q-1",
  observedAt: "2026-12-18T10:00:00.000Z", validUntil: "2026-12-31T23:59:59.000Z",
  priceMinor: 1250, currency: "EUR", unit: "m2", taxRatePercent: 19, taxIncluded: false,
  availability: "in_stock", leadTimeDays: 2, deliveryRegion: "DE-HE",
  verificationStatus: "transaction_verified",
};
const snapshot: ProductSpecificationSnapshot = {
  id: "snapshot-1", productId: product.id, catalogueVersion: "v7",
  capturedAt: "2026-12-18T10:00:00.000Z", sourceReference: "manufacturer-feed:product-1",
  sourcePublisher: product.manufacturer, product,
  evidence: [{
    id: "datasheet-1", kind: "technical_datasheet", title: "Technical data sheet",
    issuer: product.manufacturer, sourceReference: "document:datasheet-1",
    checksumSha256: "a".repeat(64), issuedAt: "2026-01-01T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z", status: "verified",
    verifiedAt: "2026-12-18T10:00:00.000Z",
  }],
};
const assignment: BimProductAssignment = {
  id: "assignment-1", ownerId: requirement.ownerId, projectId: requirement.projectId,
  modelRevisionId: requirement.modelRevisionId, elementGlobalId: requirement.elementGlobalId,
  requirementId: requirement.id, productId: product.id, catalogueVersion: "v7",
  specificationSnapshotId: snapshot.id, marketOfferId: offer.id, supplierId: supplier.id,
  offerObservedAt: offer.observedAt, offerValidUntil: offer.validUntil, unitPriceMinor: offer.priceMinor,
  currency: offer.currency, taxRatePercent: offer.taxRatePercent, taxIncluded: offer.taxIncluded,
  quantity: requirement.quantity, unit: requirement.unit, status: "approved", proposedBy: "designer-1",
  createdAt: "2026-12-18T12:00:00.000Z", approvedBy: "reviewer-1",
  approvedAt: "2026-12-18T12:05:00.000Z",
};

const setup = (overrides: {
  savedAssignment?: BimProductAssignment | null;
  savedRequirement?: BimMaterialRequirement | null;
  savedOffer?: MarketOffer | null;
  savedProduct?: ConstructionProduct | null;
  savedSnapshot?: ProductSpecificationSnapshot | null;
  savedSupplier?: Supplier | null;
} = {}) => {
  const assignments: BimProductAssignmentRepository = {
    create: async (value) => value,
    getById: async () => overrides.savedAssignment === undefined ? assignment : overrides.savedAssignment,
    list: async () => [assignment],
  };
  const catalogue: ProductCatalogueSnapshotRepository = {
    getById: async () => overrides.savedSnapshot === undefined ? snapshot : overrides.savedSnapshot,
    getLatestForProduct: async () => snapshot,
    saveImmutable: async (value) => value,
  };
  const savedRequests: import("@/domain/market/ProcurementRequest").ProcurementRequest[] = [];
  const requests: ProcurementRequestRepository = {
    createDraft: async (value) => { savedRequests.push(value); return value; },
    getById: async () => null,
    list: async () => savedRequests,
  };
  const market: ConstructionMarketRepository = {
    listSuppliers: async () => overrides.savedSupplier === undefined ? [supplier] : (overrides.savedSupplier ? [overrides.savedSupplier] : []),
    getProduct: async () => overrides.savedProduct === undefined ? product : overrides.savedProduct,
    searchProducts: async () => [product],
    listOffers: async () => overrides.savedOffer === undefined ? [offer] : (overrides.savedOffer ? [overrides.savedOffer] : []),
    revokeOffer: async () => undefined,
    saveRequirement: async (value) => value,
    reviewRequirement: async (id, actor, decision) => ({ ...requirement, id, ownerId: actor, status: decision }),
    listRequirements: async () => overrides.savedRequirement === undefined ? [requirement] : (overrides.savedRequirement ? [overrides.savedRequirement] : []),
  };
  return { assignments, catalogue, market, requests };
};
const input = {
  id: "rfq-1", assignmentIds: ["assignment-1"], ownerId: "owner-1", projectId: "project-1",
  region: "DE-HE", currency: "EUR", createdBy: "owner-1",
  createdAt: "2026-12-19T10:00:00.000Z",
};
const now = () => "2026-12-19T10:00:00.000Z";

describe("createRfqDraftFromApprovedAssignments", () => {
  it("creates an unsent RFQ from approved assignments and current exact market terms", async () => {
    const dependencies = setup();
    const draft = await createRfqDraftFromApprovedAssignments(input, { ...dependencies, now });
    expect(draft).toMatchObject({ id: "rfq-1", status: "draft", sentAt: null, supplierId: supplier.id });
    expect(await dependencies.requests.list("owner-1", "project-1")).toHaveLength(1);
    expect(draft.lines[0]).toMatchObject({
      requirementId: requirement.id, productId: product.id, offerId: offer.id,
      quantity: 24, unitPriceMinor: 1250, estimatedSubtotalMinor: 30000,
    });
  });

  it("rejects proposed assignments and missing or changed requirements", async () => {
    await expect(createRfqDraftFromApprovedAssignments(input, {
      ...setup({ savedAssignment: { ...assignment, status: "proposed", approvedBy: undefined, approvedAt: undefined } }), now,
    })).rejects.toThrow("Only approved");
    await expect(createRfqDraftFromApprovedAssignments(input, { ...setup({ savedRequirement: null }), now }))
      .rejects.toThrow("requirement");
  });

  it("rejects changed commercial terms and stale catalogue evidence", async () => {
    await expect(createRfqDraftFromApprovedAssignments(input, {
      ...setup({ savedOffer: { ...offer, priceMinor: 1300 } }), now,
    })).rejects.toThrow("offer terms changed");
    await expect(createRfqDraftFromApprovedAssignments(input, {
      ...setup({ savedSnapshot: { ...snapshot, evidence: [{ ...snapshot.evidence[0], status: "revoked", verifiedAt: null }] } }), now,
    })).rejects.toThrow("Current verified technical evidence");
  });

  it("rejects unavailable product, offer and unverified supplier", async () => {
    await expect(createRfqDraftFromApprovedAssignments(input, { ...setup({ savedProduct: null }), now }))
      .rejects.toThrow("Current market product");
    await expect(createRfqDraftFromApprovedAssignments(input, { ...setup({ savedOffer: null }), now }))
      .rejects.toThrow("exact approved market offer");
    await expect(createRfqDraftFromApprovedAssignments(input, {
      ...setup({ savedSupplier: { ...supplier, verificationStatus: "suspended" } }), now,
    })).rejects.toThrow("no longer verified");
  });
});
