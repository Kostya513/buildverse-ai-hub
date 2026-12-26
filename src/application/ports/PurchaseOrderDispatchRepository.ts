import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { VerifiedSupplierDeliveryRoute } from "./ProcurementDispatchRepository";

export interface PurchaseOrderDispatchCommand {
  dispatchId: string;
  idempotencyKey: string;
  ownerId: string;
  projectId: string;
  requestedBy: string;
  requestedAt: string;
  purchaseOrderId: string;
  routeId: string;
}

export interface PurchaseOrderDispatchRecord extends PurchaseOrderDispatchCommand {
  supplierId: string;
  channel: VerifiedSupplierDeliveryRoute["channel"];
  routeSnapshot: VerifiedSupplierDeliveryRoute;
  orderSnapshot: PurchaseOrder;
  state: "queued" | "processing" | "delivery_unknown" | "delivered" | "permanent_failed";
}

/** Durable outbox for an approved purchase order; enqueue is not supplier acceptance. */
export interface PurchaseOrderDispatchRepository {
  enqueue(command: PurchaseOrderDispatchCommand): Promise<PurchaseOrderDispatchRecord>;
  listForProject(input: { ownerId: string; projectId: string; actorId: string }): Promise<PurchaseOrderDispatchRecord[]>;
}
