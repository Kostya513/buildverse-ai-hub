import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";

/** Persistence boundary for unsent, immutable RFQ draft records. */
export interface ProcurementRequestRepository {
  createDraft(request: ProcurementRequest): Promise<ProcurementRequest>;
  getById(ownerId: string, projectId: string, requestId: string): Promise<ProcurementRequest | null>;
  list(ownerId: string, projectId: string): Promise<ProcurementRequest[]>;
}
