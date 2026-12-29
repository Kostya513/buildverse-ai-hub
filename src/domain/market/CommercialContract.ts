import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";

export type CommercialContractStatus = "draft" | "awaiting_signatures" | "executed" | "voided";

export interface CommercialContractVersion {
  contractId: string;
  versionNumber: number;
  sourcePurchaseOrderId: string;
  snapshot: PurchaseOrder;
  snapshotSha256: string;
  createdBy: string;
  createdAt: string;
}

export interface CommercialContract {
  id: string;
  ownerId: string;
  projectId: string;
  purchaseOrderId: string;
  supplierId: string;
  status: CommercialContractStatus;
  currentVersion: number;
  createdBy: string;
  createdAt: string;
  version: CommercialContractVersion;
}

/** A contract draft starts from an approved, immutable purchase-order snapshot. */
export const createCommercialContractDraft = (input: {
  id: string;
  purchaseOrder: PurchaseOrder;
  actorId: string;
  createdAt: string;
  snapshotSha256: string;
}): Omit<CommercialContract, "version"> => {
  if (!input.id.trim() || !input.actorId.trim()) throw new Error("Contract id and actor are required");
  if (!Number.isFinite(Date.parse(input.createdAt))) throw new Error("Contract creation timestamp must be valid");
  if (!/^[a-f0-9]{64}$/.test(input.snapshotSha256)) throw new Error("Contract snapshot digest is invalid");
  if (input.purchaseOrder.status !== "approved_pending_dispatch") {
    throw new Error("A commercial contract requires an approved purchase order");
  }
  return {
    id: input.id,
    ownerId: input.purchaseOrder.ownerId,
    projectId: input.purchaseOrder.projectId,
    purchaseOrderId: input.purchaseOrder.id,
    supplierId: input.purchaseOrder.supplierId,
    status: "draft",
    currentVersion: 1,
    createdBy: input.actorId,
    createdAt: input.createdAt,
  };
};