import { describe, expect, it } from "vitest";
import { LocalConstructionMarketRepository } from "./LocalConstructionMarketRepository";
import type { MarketOffer, Supplier, ConstructionProduct, BimMaterialRequirement } from "@/domain/market/ConstructionMarket";

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}
const supplier: Supplier = {
  id: "supplier-a", legalName: "Example Materials GmbH", displayName: "Example Materials",
  countryCode: "DE", verificationStatus: "verified",
};
const product: ConstructionProduct = {
  id: "product-a", manufacturer: "Example", name: "Concrete C30/37", sku: "C30-37",
  category: "concrete", technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [],
};
const offer: MarketOffer = {
  id: "offer-a", supplierId: supplier.id, productId: product.id, sourceType: "manual_quote",
  sourceReference: "quote:Q-2026-001", observedAt: "2026-12-01T10:00:00.000Z",
  validUntil: "2027-01-01T10:00:00.000Z", priceMinor: 12500, currency: "EUR", unit: "m3",
  taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 4,
  deliveryRegion: "Frankfurt", verificationStatus: "supplier_confirmed",
};
const requirement: BimMaterialRequirement = {
  id: "req-a", ownerId: "owner-a", projectId: "project-a", modelRevisionId: "revision-a",
  elementGlobalId: "0abcdefghijklmnopqrstuv", productCategory: "concrete",
  specification: { strengthClass: "C30/37" }, quantity: 12, unit: "m3", requiredBy: null, status: "draft",
};
const setup = () => {
  const storage = new MemoryStorage();
  const options = { storage, now: () => "2026-12-18T12:00:00.000Z" };
  return { repository: new LocalConstructionMarketRepository(options), reopen: () => new LocalConstructionMarketRepository(options) };
};

describe("LocalConstructionMarketRepository", () => {
  it("persists catalogue records and returns regional offers in price order", async () => {
    const { repository, reopen } = setup();
    await repository.upsertSupplier(supplier);
    await repository.upsertProduct(product);
    await repository.upsertOffer(offer);
    expect(await repository.searchProducts("C30", "concrete")).toEqual([product]);
    expect(await repository.listSuppliers("Frankfurt")).toEqual([supplier]);
    expect(await repository.listOffers(product.id, "Frankfurt")).toEqual([offer]);
    expect(await reopen().getProduct(product.id)).toEqual(product);
  });

  it("rejects offers without a known supplier/product or valid provenance", async () => {
    const { repository } = setup();
    await expect(repository.upsertOffer(offer)).rejects.toThrow("supplier");
    await repository.upsertSupplier(supplier);
    await expect(repository.upsertOffer({ ...offer, sourceReference: " " })).rejects.toThrow("source reference");
    await repository.upsertProduct(product);
    await repository.upsertOffer(offer);
  });

  it("stores requirements and isolates owner, project and model revision", async () => {
    const { repository, reopen } = setup();
    await repository.saveRequirement(requirement);
    await repository.saveRequirement({ ...requirement, id: "req-b", modelRevisionId: "revision-b" });
    expect(await repository.listRequirements("owner-a", "project-a", "revision-a")).toEqual([requirement]);
    expect(await repository.listRequirements("owner-b", "project-a")).toEqual([]);
    expect(await repository.listRequirements("owner-a", "project-b")).toEqual([]);
    expect(await reopen().listRequirements("owner-a", "project-a")).toHaveLength(2);
  });

  it("prevents a requirement id from crossing owner/project boundaries", async () => {
    const { repository } = setup();
    await repository.saveRequirement(requirement);
    await expect(repository.saveRequirement({ ...requirement, ownerId: "owner-b" })).rejects.toThrow("already owned");
    await expect(repository.saveRequirement({ ...requirement, quantity: 0 })).rejects.toThrow("positive");
  });
});
