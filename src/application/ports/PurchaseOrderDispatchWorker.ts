import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { VerifiedSupplierDeliveryRoute } from "./ProcurementDispatchRepository";

export interface PurchaseOrderDispatchReceipt {
  providerMessageId: string;
  acceptedAt: string;
  channel: VerifiedSupplierDeliveryRoute["channel"];
  providerIdentity: string;
  verificationMethod: string;
  evidenceReference: string;
  verifiedAt: string;
}

export type PurchaseOrderDeliveryResult =
  | { outcome: "accepted"; receipt: PurchaseOrderDispatchReceipt }
  | { outcome: "rejected_before_send"; errorCode: string }
  | { outcome: "unknown"; errorCode: string };

export interface PurchaseOrderDispatchJob {
  dispatchId: string;
  idempotencyKey: string;
  ownerId: string;
  projectId: string;
  requestedBy: string;
  requestedAt: string;
  purchaseOrderId: string;
  supplierId: string;
  routeId: string;
  channel: VerifiedSupplierDeliveryRoute["channel"];
  routeSnapshot: VerifiedSupplierDeliveryRoute;
  orderSnapshot: PurchaseOrder;
  state: "queued" | "processing" | "delivery_unknown" | "delivered" | "permanent_failed";
  attempt: number;
  availableAt: string;
  leaseToken: string | null;
  leaseExpiresAt: string | null;
  providerMessageId: string | null;
  deliveredAt: string | null;
  lastErrorCode: string | null;
}

export interface PurchaseOrderDispatchWorkerRepository {
  claimDue(input: { now: string; leaseToken: string; leaseExpiresAt: string }): Promise<PurchaseOrderDispatchJob | null>;
  renewLease(input: { dispatchId: string; leaseToken: string; now: string; leaseExpiresAt: string }): Promise<boolean>;
  markDelivered(input: { dispatchId: string; leaseToken: string; receipt: PurchaseOrderDispatchReceipt; processedAt: string }): Promise<PurchaseOrderDispatchJob>;
  markDeliveryUnknown(input: { dispatchId: string; leaseToken: string; errorCode: string; failedAt: string }): Promise<PurchaseOrderDispatchJob>;
  markPermanentFailed(input: { dispatchId: string; leaseToken: string; errorCode: string; failedAt: string }): Promise<PurchaseOrderDispatchJob>;
}

export interface PurchaseOrderDeliveryProvider {
  readonly channel: VerifiedSupplierDeliveryRoute["channel"];
  deliver(input: {
    dispatchId: string;
    idempotencyKey: string;
    route: VerifiedSupplierDeliveryRoute;
    orderSnapshot: PurchaseOrder;
    signal?: AbortSignal;
  }): Promise<PurchaseOrderDeliveryResult>;
}
