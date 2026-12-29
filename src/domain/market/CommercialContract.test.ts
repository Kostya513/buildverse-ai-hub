// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createCommercialContractDraft } from "./CommercialContract";
import type { PurchaseOrder } from "./PurchaseOrder";

const order: PurchaseOrder = {
  id: "po-1", ownerId: "owner-1", projectId: "project-1", rfqId: "rfq-1",
  quoteId: "quote-1", supplierId: "supplier-1", currency: "EUR",
  status: "approved_pending_dispatch", approvedAt: "2026-12-29T10:00:00.000Z",
  approvedBy: "buyer-1", approvalRationale: "Human approval after commercial review.",
  rfqSnapshot: {} as PurchaseOrder["rfqSnapshot"],
  quoteSnapshot: {} as PurchaseOrder["quoteSnapshot"],
  assessmentSnapshot: {} as PurchaseOrder["assessmentSnapshot"],
};
const base = {
  id: "contract-1", purchaseOrder: order, actorId: "buyer-1",
  createdAt: "2026-12-29T11:00:00.000Z", snapshotSha256: "a".repeat(64),
};

describe("commercial contract draft domain", () => {
  it("creates a draft scoped to the approved purchase order without claiming execution", () => {
    expect(createCommercialContractDraft(base)).toMatchObject({
      id: "contract-1", ownerId: "owner-1", projectId: "project-1",
      purchaseOrderId: "po-1", supplierId: "supplier-1",
      status: "draft", currentVersion: 1, createdBy: "buyer-1",
    });
  });

  it("rejects a purchase order that is not approved", () => {
    expect(() => createCommercialContractDraft({
      ...base, purchaseOrder: { ...order, status: "voided" } as unknown as PurchaseOrder,
    })).toThrow("requires an approved purchase order");
  });

  it("rejects missing identity, invalid timestamp and malformed digest", () => {
    expect(() => createCommercialContractDraft({ ...base, actorId: " " })).toThrow("required");
    expect(() => createCommercialContractDraft({ ...base, createdAt: "not-a-date" })).toThrow("timestamp");
    expect(() => createCommercialContractDraft({ ...base, snapshotSha256: "invalid" })).toThrow("digest");
  });
});
