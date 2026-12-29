import type { CommercialContract } from "@/domain/market/CommercialContract";

export interface CommercialContractRepository {
  createDraftFromPurchaseOrder(input: {
    id: string;
    ownerId: string;
    projectId: string;
    purchaseOrderId: string;
    actorId: string;
    createdAt: string;
    idempotencyKey: string;
  }): Promise<CommercialContract>;
  listForProject(input: {
    ownerId: string;
    projectId: string;
    actorId: string;
  }): Promise<CommercialContract[]>;
}