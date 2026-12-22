import type {
  ProcurementDeliveryProvider,
  ProcurementDispatchJob,
  ProcurementDispatchWorkerRepository,
} from "@/application/ports/ProcurementDispatchWorker";

export interface ProcessProcurementDispatchJobInput {
  now: string;
  leaseToken: string;
  leaseDurationMs: number;
  nextRetryAt: (attempt: number, failedAt: string) => string | null;
}

export interface ProcessProcurementDispatchJobDependencies {
  jobs: ProcurementDispatchWorkerRepository;
  providers: readonly ProcurementDeliveryProvider[];
}

/**
 * Processes one due outbox job. Provider delivery must itself honor the stable
 * idempotency key because a worker can crash after remote acceptance but before
 * local receipt persistence. The lease/CAS protects local state, not the network.
 */
export const processProcurementDispatchJob = async (
  input: ProcessProcurementDispatchJobInput,
  dependencies: ProcessProcurementDispatchJobDependencies,
): Promise<ProcurementDispatchJob | null> => {
  if (!Number.isFinite(Date.parse(input.now))) throw new Error("Worker timestamp must be valid");
  if (!Number.isSafeInteger(input.leaseDurationMs) || input.leaseDurationMs <= 0) {
    throw new Error("Worker lease duration must be a positive safe integer");
  }
  if (!input.leaseToken.trim()) throw new Error("Worker lease token is required");
  const leaseExpiresAt = new Date(Date.parse(input.now) + input.leaseDurationMs).toISOString();
  const job = await dependencies.jobs.claimDue({
    now: input.now, leaseToken: input.leaseToken, leaseExpiresAt,
  });
  if (!job) return null;
  if (!job.route.active || job.route.supplierId !== job.rfqSnapshot.supplierId ||
      !job.route.routeId.trim() || !job.idempotencyKey.trim()) {
    return dependencies.jobs.markFailed({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "SUPPLIER_ROUTE_INACTIVE", retryable: false,
      failedAt: input.now, nextAttemptAt: null,
    });
  }
  const provider = dependencies.providers.find((candidate) => candidate.channel === job.route.channel);
  if (!provider) {
    return dependencies.jobs.markFailed({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "DELIVERY_PROVIDER_UNAVAILABLE", retryable: false,
      failedAt: input.now, nextAttemptAt: null,
    });
  }

  let result;
  try {
    result = await provider.deliver({
      dispatchId: job.dispatchId,
      idempotencyKey: job.idempotencyKey,
      routeId: job.route.routeId,
      providerConfigRef: job.route.providerConfigRef,
      supplierId: job.rfqSnapshot.supplierId,
      rfqSnapshot: job.rfqSnapshot,
    });
  } catch {
    result = { ok: false as const, retryable: true, errorCode: "PROVIDER_TRANSPORT_ERROR" };
  }

  if (result.ok) {
    if (!result.receipt.providerMessageId.trim() ||
        !Number.isFinite(Date.parse(result.receipt.acceptedAt)) ||
        result.receipt.channel !== job.route.channel ||
        Date.parse(result.receipt.acceptedAt) < Date.parse(input.now)) {
      return dependencies.jobs.markFailed({
        dispatchId: job.dispatchId, leaseToken: input.leaseToken,
        errorCode: "INVALID_PROVIDER_RECEIPT", retryable: false,
        failedAt: input.now, nextAttemptAt: null,
      });
    }
    return dependencies.jobs.markDelivered({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      receipt: result.receipt, processedAt: input.now,
    });
  }

  const nextAttemptAt = result.retryable ? input.nextRetryAt(job.attempt, input.now) : null;
  if (result.retryable && (!nextAttemptAt || !Number.isFinite(Date.parse(nextAttemptAt)) ||
      Date.parse(nextAttemptAt) <= Date.parse(input.now))) {
    throw new Error("Retryable delivery failure requires a future retry timestamp");
  }
  return dependencies.jobs.markFailed({
    dispatchId: job.dispatchId, leaseToken: input.leaseToken,
    errorCode: result.errorCode, retryable: result.retryable,
    failedAt: input.now, nextAttemptAt,
  });
};
