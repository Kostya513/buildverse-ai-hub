// @vitest-environment node
import { describe, expect, it } from "vitest";
import { LocalProductCatalogueSnapshotRepository } from "./LocalProductCatalogueSnapshotRepository";
import type { ProductSpecificationSnapshot } from "@/domain/market/CatalogueSnapshot";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const makeSnapshot = (id = "snapshot-1", version = "v1"): ProductSpecificationSnapshot => ({
  id, productId: "product-1", catalogueVersion: version,
  capturedAt: version === "v1" ? "2026-12-18T10:00:00.000Z" : "2026-12-19T10:00:00.000Z",
  sourceReference: "manufacturer-feed:product-1", sourcePublisher: "Example Manufacturer",
  product: {
    id: "product-1", manufacturer: "Example Manufacturer", name: "Mineral wool board",
    category: "insulation", technicalAttributes: { lambda: 0.035 }, declaredUnit: "m2", certificates: [],
  },
  evidence: [{
    id: `datasheet-${version}`, kind: "technical_datasheet", title: "Technical data sheet",
    issuer: "Example Manufacturer", sourceReference: `document:${version}`,
    checksumSha256: "a".repeat(64), issuedAt: "2026-01-01T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z", status: "verified",
    verifiedAt: "2026-12-18T10:00:00.000Z",
  }],
});

describe("LocalProductCatalogueSnapshotRepository", () => {
  it("persists immutable snapshots and returns the latest product version", async () => {
    const storage = new MemoryStorage();
    const repository = new LocalProductCatalogueSnapshotRepository({ storage });
    await repository.saveImmutable(makeSnapshot());
    await repository.saveImmutable(makeSnapshot("snapshot-2", "v2"));
    const reopened = new LocalProductCatalogueSnapshotRepository({ storage });
    expect((await reopened.getById("snapshot-1"))?.catalogueVersion).toBe("v1");
    expect((await reopened.getLatestForProduct("product-1"))?.id).toBe("snapshot-2");
  });

  it("rejects overwriting snapshot IDs and reusing a product version", async () => {
    const repository = new LocalProductCatalogueSnapshotRepository({ storage: new MemoryStorage() });
    await repository.saveImmutable(makeSnapshot());
    await expect(repository.saveImmutable(makeSnapshot())).rejects.toThrow("snapshots are immutable");
    await expect(repository.saveImmutable(makeSnapshot("snapshot-other"))).rejects.toThrow("version already exists");
  });

  it("returns detached records so callers cannot mutate stored snapshots", async () => {
    const repository = new LocalProductCatalogueSnapshotRepository({ storage: new MemoryStorage() });
    await repository.saveImmutable(makeSnapshot());
    const loaded = await repository.getById("snapshot-1");
    if (loaded) loaded.product.name = "Mutated";
    expect((await repository.getById("snapshot-1"))?.product.name).toBe("Mineral wool board");
  });
});
