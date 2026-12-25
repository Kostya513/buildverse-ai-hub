import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";

export interface PurchaseOrderRepository {
  approveFromQuote(input: {
    id: string;
    ownerId: string;
    projectId: string;
    quoteId: string;
    rfqId: string;
    actorId: string;
    approvedAt: string;
    rationale: string;
    idempotencyKey: string;
  }): Promise<PurchaseOrder>;
}
