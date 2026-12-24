import type { ProcurementDispatchCommand, ProcurementDispatchChannel } from "./ProcurementDispatchRepository";

export type ProcurementDispatchState = "queued" | "processing" | "delivered" | "retryable_failed" | "permanent_failed" | "delivery_unknown";

export interface ProcurementDispatchJob extends ProcurementDispatchCommand {
  state: ProcurementDispatchState;
  attempt: number;
  availableAt: string;
  leaseToken: string | null;
  leaseExpiresAt: string | null;
  providerMessageId: string | null;
  deliveredAt: string | null;
  lastErrorCode: string | null;
}

export interface ProcurementDeliveryReceipt {
  providerMessageId: string;
  acceptedAt: string;
  channel: ProcurementDispatchChannel;
}

export type ProcurementDeliveryResult =
  | { ok: true; receipt: ProcurementDeliveryReceipt }
  | { ok: false; retryable: boolean; errorCode: string };

export interface ProcurementDispatchWorkerRepository {
  /** Atomically claims one due job and assigns a unique, expiring lease. */
  claimDue(input: { now: string; leaseToken: string; leaseExpiresAt: string }): Promise<ProcurementDispatchJob | null>;
  /** Extends a live lease only while this worker still owns the unexpired processing job. */
  renewLease(input: { dispatchId: string; leaseToken: string; now: string; leaseExpiresAt: string }): Promise<boolean>;
  /** Records an ambiguous remote outcome and removes it from automatic send retries. */
  markDeliveryUnknown(input: { dispatchId: string; leaseToken: string; errorCode: string; failedAt: string }): Promise<ProcurementDispatchJob>;
  /** Compare-and-set by dispatch ID + lease token; append immutable delivery audit. */
  markDelivered(input: {
    dispatchId: string; leaseToken: string; receipt: ProcurementDeliveryReceipt; processedAt: string;
  }): Promise<ProcurementDispatchJob>;
  /** Compare-and-set by dispatch ID + lease token; retryable failures must schedule a future attempt. */
  markFailed(input: {
    dispatchId: string; leaseToken: string; errorCode: string; retryable: boolean;
    failedAt: string; nextAttemptAt: string | null;
  }): Promise<ProcurementDispatchJob>;
}

export interface ProcurementDeliveryProvider {
  readonly channel: ProcurementDispatchChannel;
  deliver(input: {
    dispatchId: string;
    idempotencyKey: string;
    routeId: string;
    providerConfigRef: string;
    supplierId: string;
    rfqSnapshot: ProcurementDispatchCommand["rfqSnapshot"];
    signal?: AbortSignal;
  }): Promise<ProcurementDeliveryResult>;
}
