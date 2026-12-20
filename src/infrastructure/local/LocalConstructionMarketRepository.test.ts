// @vitest-environment node
import { describe, expect, it } from "vitest";
import { LocalConstructionMarketRepository } from "./LocalConstructionMarketRepository";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}
const supplier: Supplier = {
  id: "supplier-1", legalName: "Bau GmbH", displayName: "Bau", countryCode: "DE", verificationStatus: "verified",
};
const product: ConstructionProduct = {
  id: "product-1", manufacturer: "Producer", name: "Concrete C30/37", sku: "C3037",
  category: "concrete", technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [],
};
const offer: MarketOffer = {
  id: "offer-1", supplierId: supplier.id, productId: product.id, sourceType: "manual_quote",
  sourceReference: "quote-001", observedAt: "2026-12-18T10:00:00.000Z",
  validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 12500, currency: "EUR", unit: "m3",
  taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 2,
  deliveryRegion: "DE-HE", verificationStatus: "supplier_confirmed",
};
const requirement: BimMaterialRequirement = {
  id: "req-1", ownerId: "owner-a", projectId: "project-a", modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete",
  specification: { strengthClass: "C30/37" }, quantity: 12, unit: "m3", requiredBy: null, status: "draft",
};
const setup = () => {
  const storage = new MemoryStorage();
  const options = { storage, now: () => "2026-12-18T12:00:00.000Z" };
  return { repository: new LocalConstructionMarketRepository(options), reopen: () => new LocalConstructionMarketRepository(options) };
};

describe("LocalConstructionMarketRepository", () => {
  it("ingests suppliers, products and sourced offers and persists them across instances", async () => {
    const { repository, reopen } = setup();
    await repository.upsertSupplier(supplier);
    await repository.upsertProduct(product);
    await repository.upsertOffer(offer);
    const restored = reopen();
    expect(await restored.searchProducts("c30", "concrete")).toEqual([product]);
    expect(await restored.listOffers(product.id, "de-he")).toEqual([offer]);
    expect(await restored.listSuppliers("DE-HE")).toEqual([supplier]);
  });

  it("rejects offers without provenance or catalog references", async () => {
    const { repository } = setup();
    await repository.upsertSupplier(supplier);
    await expect(repository.upsertOffer(offer)).rejects.toThrow("product must exist");
    await repository.upsertProduct(product);
    await expect(repository.upsertOffer({ ...offer, sourceReference: "" })).rejects.toThrow("source reference");
  });

  it("keeps requirements isolated by owner and project and rejects duplicate element/category rows", async () => {
    const { repository, reopen } = setup();
    await repository.saveRequirement(requirement);
    expect(await reopen().listRequirements("owner-b", "project-a")).toEqual([]);
    expect(await reopen().listRequirements("owner-a", "project-b")).toEqual([]);
    expect(await reopen().listRequirements("owner-a", "project-a", "revision-1")).toEqual([requirement]);
    await expect(repository.saveRequirement({ ...requirement, id: "req-duplicate" })).rejects.toThrow("already exists");
  });

  it("reviews only owner-scoped draft requirements and rejects repeated decisions", async () => {
    const { repository, reopen } = setup();
    await repository.saveRequirement(requirement);
    await expect(repository.reviewRequirement("req-1", "another-user", "approved")).rejects.toThrow("Forbidden");
    await expect(repository.reviewRequirement("req-1", "owner-a", "rejected")).rejects.toThrow("rejection reason");
    await expect(repository.reviewRequirement("req-1", "owner-a", "approved")).resolves.toMatchObject({ status: "approved" });
    expect(await reopen().listRequirements("owner-a", "project-a")).toMatchObject([{ status: "approved" }]);
    await expect(repository.reviewRequirement("req-1", "owner-a", "rejected", "Changed mind")).rejects.toThrow("conflict");
  });

  it("allows an explicit upsert of an existing catalog identity", async () => {
    const { repository } = setup();
    await repository.upsertProduct(product);
    await repository.upsertProduct({ ...product, name: "Updated concrete" });
    expect(await repository.searchProducts("updated")).toHaveLength(1);
  });
});
