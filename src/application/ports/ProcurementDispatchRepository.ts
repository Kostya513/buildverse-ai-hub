import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";

export type ProcurementDispatchChannel = "supplier_portal" | "email_gateway" | "edi";

export interface VerifiedSupplierDeliveryRoute {
  supplierId: string;
  routeId: string;
  channel: ProcurementDispatchChannel;
  verifiedAt: string;
  validUntil: string | null;
  active: boolean;
  /** Opaque reference resolved by a trusted provider; never a credential or endpoint URL. */
  providerConfigRef: string;
  providerIdentity?: string;
}

export interface ProcurementDispatchCommand {
  idempotencyKey: string;
  dispatchId: string;
  ownerId: string;
  projectId: string;
  requestedBy: string;
  requestedAt: string;
  route: VerifiedSupplierDeliveryRoute;
  rfqSnapshot: ProcurementRequest;
}

export interface ProcurementDispatchOutboxRecord extends ProcurementDispatchCommand {
  status: "queued";
}

/**
 * Production adapter must atomically persist the immutable RFQ snapshot and
 * outbox event, enforce tenant-scoped idempotency and return the original
 * record for an identical retry. It must reject key reuse with different data.
 */
export interface ProcurementDispatchRepository {
  enqueue(command: ProcurementDispatchCommand): Promise<ProcurementDispatchOutboxRecord>;
}
