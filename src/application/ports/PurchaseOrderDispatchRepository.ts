import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { ProcurementDispatchChannel, VerifiedSupplierDeliveryRoute } from "./ProcurementDispatchRepository";

export interface PurchaseOrderDispatchCommand {
  dispatchId: string;
  idempotencyKey: string;
  ownerId: string;
  projectId: string;
  requestedBy: string;
  requestedAt: string;
  route: VerifiedSupplierDeliveryRoute;
  orderSnapshot: PurchaseOrder;
}

export interface PurchaseOrderDispatchRecord extends PurchaseOrderDispatchCommand {
  state: "queued";
}

/**
 * A separate durable outbox for supplier purchase orders. It must persist the
 * immutable approved order + verified route atomically and enforce
 * owner/project-scoped idempotency. Enqueueing is not supplier acceptance.
 */
export interface PurchaseOrderDispatchRepository {
  enqueue(command: PurchaseOrderDispatchCommand): Promise<PurchaseOrderDispatchRecord>;
}

export type PurchaseOrderDeliveryChannel = ProcurementDispatchChannel;
