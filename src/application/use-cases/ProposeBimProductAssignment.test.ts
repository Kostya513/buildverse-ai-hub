// @vitest-environment node
import { describe, expect, it } from "vitest";
import { proposeBimProductAssignment } from "./ProposeBimProductAssignment";
import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { ProductSpecificationSnapshot } from "@/domain/market/CatalogueSnapshot";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";
import { matchMarketOffer } from "@/domain/market/MarketMatching";

const requirement: BimMaterialRequirement = {
  id: "req-1", ownerId: "owner-1", projectId: "project-1", modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "insulation",
  specification: { lambda: 0.035 }, quantity: 24, unit: "m2",
  requiredBy: null, status: "approved",
};
const product: ConstructionProduct = {
  id: "product-1", manufacturer: "Example Manufacturer", name: "Mineral wool board",
  category: "insulation", technicalAttributes: { lambda: 0.035 }, declaredUnit: "m2", certificates: [],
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
const snapshot: ProductSpecificationSnapshot = {
  id: "snapshot-verified-1", productId: product.id, catalogueVersion: "v7",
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
const match = () => matchMarketOffer(requirement, product, offer, supplier, {
  region: "DE-HE", currency: "EUR", now: "2026-12-18T12:00:00.000Z",
});

const setup = (currentSnapshot: ProductSpecificationSnapshot | null = snapshot) => {
  const saved: BimProductAssignment[] = [];
  const catalogue: ProductCatalogueSnapshotRepository = {
    getById: async () => currentSnapshot,
    getLatestForProduct: async () => currentSnapshot,
    saveImmutable: async (value) => value,
  };
  const assignments: BimProductAssignmentRepository = {
    create: async (value) => { saved.push(value); return value; },
    getById: async () => null,
    list: async () => saved,
  };
  return { catalogue, assignments, saved };
};

describe("proposeBimProductAssignment", () => {
  it("resolves catalogue version and snapshot ID from the trusted repository", async () => {
    const dependencies = setup();
    const result = await proposeBimProductAssignment({
      id: "assignment-1", requirement, match: match(), proposedBy: "designer-1",
      createdAt: "2026-12-18T12:01:00.000Z",
    }, { ...dependencies, now: () => "2026-12-18T12:00:00.000Z" });
    expect(result.catalogueVersion).toBe("v7");
    expect(result.specificationSnapshotId).toBe("snapshot-verified-1");
    expect(dependencies.saved).toHaveLength(1);
  });

  it("rejects missing catalogue snapshots and unapproved requirements", async () => {
    await expect(proposeBimProductAssignment({
      id: "assignment-1", requirement, match: match(), proposedBy: "designer-1",
      createdAt: "2026-12-18T12:01:00.000Z",
    }, { ...setup(null), now: () => "2026-12-18T12:00:00.000Z" })).rejects.toThrow("No trusted catalogue");
    await expect(proposeBimProductAssignment({
      id: "assignment-1", requirement: { ...requirement, status: "draft" },
      match: match(), proposedBy: "designer-1", createdAt: "2026-12-18T12:01:00.000Z",
    }, { ...setup(), now: () => "2026-12-18T12:00:00.000Z" })).rejects.toThrow("Only approved");
  });

  it("rejects mismatched product data and missing, expired or unverified datasheets", async () => {
    const changed = { ...snapshot, product: { ...product, name: "Different board" } };
    await expect(proposeBimProductAssignment({
      id: "assignment-1", requirement, match: match(), proposedBy: "designer-1",
      createdAt: "2026-12-18T12:01:00.000Z",
    }, { ...setup(changed), now: () => "2026-12-18T12:00:00.000Z" })).rejects.toThrow("does not match");
    for (const evidence of [
      { ...snapshot.evidence[0], status: "unverified" as const, verifiedAt: null },
      { ...snapshot.evidence[0], validUntil: "2026-12-17T00:00:00.000Z" },
    ]) {
      await expect(proposeBimProductAssignment({
        id: "assignment-1", requirement, match: match(), proposedBy: "designer-1",
        createdAt: "2026-12-18T12:01:00.000Z",
      }, { ...setup({ ...snapshot, evidence: [evidence] }), now: () => "2026-12-18T12:00:00.000Z" }))
        .rejects.toThrow("current verified technical datasheet");
    }
  });
});
