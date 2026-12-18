// @vitest-environment node
import { describe, expect, it } from "vitest";
import { LocalProcurementRequestRepository } from "./LocalProcurementRequestRepository";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}
const draft: ProcurementRequest = {
  id: "rfq-1", ownerId: "owner-1", projectId: "project-1", supplierId: "supplier-1",
  currency: "EUR", status: "draft", createdAt: "2026-12-19T10:00:00.000Z",
  createdBy: "owner-1", sentAt: null, notes: "Please confirm delivery date.",
  lines: [{
    id: "line-1", requirementId: "req-1", elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
    productId: "product-1", offerId: "offer-1", supplierId: "supplier-1",
    description: "Insulation board", quantity: 24, unit: "m2",
    unitPriceMinor: 1250, estimatedSubtotalMinor: 30000, currency: "EUR",
  }],
};

describe("LocalProcurementRequestRepository", () => {
  it("persists unsent drafts and scopes reads by owner and project", async () => {
    const storage = new MemoryStorage();
    const repository = new LocalProcurementRequestRepository({ storage });
    await repository.createDraft(draft);
    const reopened = new LocalProcurementRequestRepository({ storage });
    expect(await reopened.getById("owner-1", "project-1", "rfq-1")).toEqual(draft);
    expect(await reopened.getById("other-owner", "project-1", "rfq-1")).toBeNull();
    expect(await reopened.list("owner-1", "project-1")).toHaveLength(1);
  });

  it("rejects duplicate IDs, sent requests and mixed supplier/currency lines", async () => {
    const repository = new LocalProcurementRequestRepository({ storage: new MemoryStorage() });
    await repository.createDraft(draft);
    await expect(repository.createDraft(draft)).rejects.toThrow("cannot be overwritten");
    await expect(repository.createDraft({ ...draft, id: "rfq-2", sentAt: "2026-12-19T11:00:00.000Z" }))
      .rejects.toThrow("Only unsent");
    await expect(repository.createDraft({
      ...draft, id: "rfq-3", lines: [{ ...draft.lines[0], supplierId: "other-supplier" }],
    })).rejects.toThrow("consistent");
  });

  it("fails closed when stored state is corrupted", async () => {
    const storage = new MemoryStorage();
    storage.setItem("buildverse:local-procurement-requests:v1", "{invalid-json");
    const repository = new LocalProcurementRequestRepository({ storage });
    await expect(repository.createDraft(draft)).rejects.toThrow("refusing to overwrite");
  });

  it("returns detached data so callers cannot mutate stored requests", async () => {
    const repository = new LocalProcurementRequestRepository({ storage: new MemoryStorage() });
    await repository.createDraft(draft);
    const loaded = await repository.getById("owner-1", "project-1", "rfq-1");
    if (loaded) loaded.lines[0].description = "mutated";
    expect((await repository.getById("owner-1", "project-1", "rfq-1"))?.lines[0].description)
      .toBe("Insulation board");
  });
});
