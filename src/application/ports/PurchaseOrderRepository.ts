import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";

export interface PurchaseOrderRepository {
  listForProject(input: { ownerId: string; projectId: string; actorId: string }): Promise<PurchaseOrder[]>;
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
