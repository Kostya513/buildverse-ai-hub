// @vitest-environment node
import { describe, expect, it } from "vitest";
import { LocalBimProductAssignmentRepository } from "./LocalBimProductAssignmentRepository";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}
const assignment = (overrides: Partial<BimProductAssignment> = {}): BimProductAssignment => ({
  id: "assignment-1", ownerId: "owner-1", projectId: "project-1",
  modelRevisionId: "revision-1", elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
  requirementId: "requirement-1", productId: "product-1", catalogueVersion: "catalogue-v1",
  specificationSnapshotId: "snapshot-1", marketOfferId: "offer-1", supplierId: "supplier-1",
  offerObservedAt: "2026-12-18T10:00:00.000Z", offerValidUntil: "2026-12-31T23:59:59.000Z",
  unitPriceMinor: 1250, currency: "EUR", taxRatePercent: 19, taxIncluded: false,
  quantity: 10, unit: "m2", status: "proposed", proposedBy: "designer-1",
  createdAt: "2026-12-18T12:00:00.000Z", ...overrides,
});
const setup = () => {
  const storage = new MemoryStorage();
  const options = { storage };
  return {
    repository: new LocalBimProductAssignmentRepository(options),
    reopen: () => new LocalBimProductAssignmentRepository(options),
  };
};

describe("LocalBimProductAssignmentRepository", () => {
  it("persists assignments and scopes reads to owner, project and model revision", async () => {
    const { repository, reopen } = setup();
    await repository.create(assignment());
    const restored = reopen();
    expect(await restored.getById("owner-1", "project-1", "assignment-1")).toEqual(assignment());
    expect(await restored.getById("owner-2", "project-1", "assignment-1")).toBeNull();
    expect(await restored.getById("owner-1", "project-2", "assignment-1")).toBeNull();
    expect(await restored.list("owner-1", "project-1", "revision-2")).toEqual([]);
    expect(await restored.list("owner-1", "project-1", "revision-1")).toEqual([assignment()]);
  });

  it("rejects duplicate IDs instead of silently overwriting the original record", async () => {
    const { repository } = setup();
    await repository.create(assignment());
    await expect(repository.create(assignment({ productId: "different-product" })))
      .rejects.toThrow("immutable");
    expect(await repository.getById("owner-1", "project-1", "assignment-1"))
      .toEqual(assignment());
  });

  it("validates records and returns detached copies", async () => {
    const { repository } = setup();
    await expect(repository.create(assignment({ unitPriceMinor: Number.MAX_SAFE_INTEGER + 1 })))
      .rejects.toThrow("safe integer");
    const saved = await repository.create(assignment());
    saved.productId = "mutated";
    expect((await repository.getById("owner-1", "project-1", "assignment-1"))?.productId)
      .toBe("product-1");
  });

  it("supports multiple assignments for one element to represent assemblies", async () => {
    const { repository } = setup();
    await repository.create(assignment());
    await repository.create(assignment({
      id: "assignment-2", productId: "product-2", specificationSnapshotId: "snapshot-2",
      marketOfferId: "offer-2", supplierId: "supplier-2",
    }));
    expect(await repository.list("owner-1", "project-1", "revision-1")).toHaveLength(2);
  });
});
