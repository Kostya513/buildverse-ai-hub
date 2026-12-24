import type {
  ProcurementDeliveryProvider,
  ProcurementDeliveryResult,
  ProcurementDispatchJob,
  ProcurementDispatchWorkerRepository,
} from "@/application/ports/ProcurementDispatchWorker";

const isValidDeliveryResult = (value: unknown): value is ProcurementDeliveryResult => {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  if (result.ok === false) {
    return typeof result.retryable === "boolean" &&
      typeof result.errorCode === "string" && result.errorCode.trim().length > 0;
  }
  if (result.ok !== true || !result.receipt || typeof result.receipt !== "object") return false;
  const receipt = result.receipt as Record<string, unknown>;
  return typeof receipt.providerMessageId === "string" &&
    typeof receipt.acceptedAt === "string" && typeof receipt.channel === "string";
};

export interface ProcessProcurementDispatchJobInput {
  now: string;
  leaseToken: string;
  leaseDurationMs: number;
  nextRetryAt: (attempt: number, failedAt: string) => string | null;
  /** Defaults to one third of the lease duration. */
  leaseRenewalIntervalMs?: number;
  currentTime?: () => Date;
  /** Aborts an in-flight provider operation during graceful worker shutdown. */
  signal?: AbortSignal;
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
  const renewalIntervalMs = input.leaseRenewalIntervalMs ?? Math.max(1_000, Math.floor(input.leaseDurationMs / 3));
  if (!Number.isSafeInteger(renewalIntervalMs) || renewalIntervalMs < 100 ||
      renewalIntervalMs >= input.leaseDurationMs) {
    throw new Error("Lease renewal interval must be a positive value shorter than the lease");
  }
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

  const currentTime = input.currentTime ?? (() => new Date());
  const controller = new AbortController();
  const abortFromParent = (): void => controller.abort();
  if (input.signal?.aborted) controller.abort();
  else input.signal?.addEventListener("abort", abortFromParent, { once: true });
  let leaseLost = false;
  let renewalInFlight: Promise<void> | null = null;
  const renew = async (): Promise<void> => {
    if (leaseLost) return;
    try {
      const timestamp = currentTime();
      if (!Number.isFinite(timestamp.getTime())) throw new Error("Worker clock is invalid during lease renewal");
      const now = timestamp.toISOString();
      const leaseExpiresAt = new Date(timestamp.getTime() + input.leaseDurationMs).toISOString();
      const renewed = await dependencies.jobs.renewLease({
        dispatchId: job.dispatchId, leaseToken: input.leaseToken, now, leaseExpiresAt,
      });
      if (!renewed) throw new Error("Dispatch lease is no longer owned by this worker");
    } catch {
      leaseLost = true;
      controller.abort();
    }
  };
  const heartbeat = setInterval(() => {
    if (!renewalInFlight && !leaseLost) {
      renewalInFlight = renew().finally(() => { renewalInFlight = null; });
    }
  }, renewalIntervalMs);

  let result: unknown;
  try {
    if (controller.signal.aborted) {
      result = { ok: false as const, retryable: true, errorCode: "DELIVERY_ABORTED" };
    } else {
      const delivery = provider.deliver({
        dispatchId: job.dispatchId,
        idempotencyKey: job.idempotencyKey,
        routeId: job.route.routeId,
        providerConfigRef: job.route.providerConfigRef,
        supplierId: job.rfqSnapshot.supplierId,
        rfqSnapshot: job.rfqSnapshot,
        signal: controller.signal,
      });
      let abortListener: (() => void) | undefined;
      const aborted = new Promise<ProcurementDeliveryResult>((resolve) => {
        abortListener = () => resolve({
          ok: false, retryable: true, errorCode: "DELIVERY_ABORTED",
        });
        controller.signal.addEventListener("abort", abortListener, { once: true });
      });
      try {
        result = await Promise.race([delivery, aborted]);
      } finally {
        if (abortListener) controller.signal.removeEventListener("abort", abortListener);
      }
    }
  } catch {
    if (leaseLost) return null;
    result = { ok: false as const, retryable: true, errorCode: "PROVIDER_TRANSPORT_ERROR" };
  } finally {
    clearInterval(heartbeat);
    input.signal?.removeEventListener("abort", abortFromParent);
    if (renewalInFlight) await renewalInFlight;
  }
  // Never write a result after a failed/expired lease renewal. The remote
  // transport must honor AbortSignal where possible and the stable idempotency
  // key remains mandatory for crash/retry safety.
  if (leaseLost) return null;
  const completedAtDate = currentTime();
  if (!Number.isFinite(completedAtDate.getTime())) throw new Error("Worker clock is invalid after provider delivery");
  const completedAt = completedAtDate.toISOString();

  if (!isValidDeliveryResult(result)) {
    return dependencies.jobs.markFailed({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "INVALID_PROVIDER_RESPONSE", retryable: false,
      failedAt: completedAt, nextAttemptAt: null,
    });
  }

  if (result.ok === true) {
    if (!result.receipt.providerMessageId.trim() ||
        !Number.isFinite(Date.parse(result.receipt.acceptedAt)) ||
        result.receipt.channel !== job.route.channel ||
        Date.parse(result.receipt.acceptedAt) < Date.parse(input.now) ||
        Date.parse(result.receipt.acceptedAt) > completedAtDate.getTime()) {
      return dependencies.jobs.markFailed({
        dispatchId: job.dispatchId, leaseToken: input.leaseToken,
        errorCode: "INVALID_PROVIDER_RECEIPT", retryable: false,
        failedAt: completedAt, nextAttemptAt: null,
      });
    }
    return dependencies.jobs.markDelivered({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      receipt: result.receipt, processedAt: completedAt,
    });
  }

  const failureResult = result as Extract<ProcurementDeliveryResult, { ok: false }>;
  // A retryable transport failure does not prove that the supplier did not
  // accept the RFQ. Keep it out of the send queue until provider reconciliation
  // can establish whether a resend is safe.
  if (failureResult.retryable) {
    return dependencies.jobs.markDeliveryUnknown({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: failureResult.errorCode, failedAt: completedAt,
    });
  }
  return dependencies.jobs.markFailed({
    dispatchId: job.dispatchId, leaseToken: input.leaseToken,
    errorCode: failureResult.errorCode, retryable: false,
    failedAt: completedAt, nextAttemptAt: null,
  });
};
