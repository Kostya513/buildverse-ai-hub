import type {
  PurchaseOrderDeliveryProvider,
  PurchaseOrderDeliveryResult,
  PurchaseOrderDispatchJob,
  PurchaseOrderDispatchWorkerRepository,
} from "@/application/ports/PurchaseOrderDispatchWorker";

const isValidResult = (value: unknown): value is PurchaseOrderDeliveryResult => {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  if (result.outcome === "rejected_before_send" || result.outcome === "unknown") {
    return typeof result.errorCode === "string" && result.errorCode.trim().length > 0;
  }
  if (result.outcome !== "accepted" || !result.receipt || typeof result.receipt !== "object") return false;
  const receipt = result.receipt as Record<string, unknown>;
  return typeof receipt.providerMessageId === "string" && receipt.providerMessageId.trim().length > 0 &&
    typeof receipt.acceptedAt === "string" && typeof receipt.channel === "string" &&
    typeof receipt.providerIdentity === "string" && receipt.providerIdentity.trim().length > 0 &&
    typeof receipt.verificationMethod === "string" && receipt.verificationMethod.trim().length > 0 &&
    typeof receipt.evidenceReference === "string" && receipt.evidenceReference.trim().length > 0 &&
    typeof receipt.verifiedAt === "string" && Number.isFinite(Date.parse(receipt.verifiedAt));
};

export interface ProcessPurchaseOrderDispatchJobInput {
  now: string;
  leaseToken: string;
  leaseDurationMs: number;
  leaseRenewalIntervalMs?: number;
  currentTime?: () => Date;
  signal?: AbortSignal;
}
export interface ProcessPurchaseOrderDispatchJobDependencies {
  jobs: PurchaseOrderDispatchWorkerRepository;
  providers: readonly PurchaseOrderDeliveryProvider[];
}

/**
 * Processes exactly one approved purchase-order dispatch. Ambiguous results,
 * aborts and malformed provider receipts are quarantined; no automatic resend
 * is performed because remote acceptance cannot be inferred from local errors.
 */
export const processPurchaseOrderDispatchJob = async (
  input: ProcessPurchaseOrderDispatchJobInput,
  dependencies: ProcessPurchaseOrderDispatchJobDependencies,
): Promise<PurchaseOrderDispatchJob | null> => {
  if (!Number.isFinite(Date.parse(input.now))) throw new Error("Worker timestamp must be valid");
  if (!Number.isSafeInteger(input.leaseDurationMs) || input.leaseDurationMs < 5_000) {
    throw new Error("Purchase order dispatch lease must be at least five seconds");
  }
  if (!input.leaseToken.trim()) throw new Error("Worker lease token is required");
  const renewalInterval = input.leaseRenewalIntervalMs ?? Math.max(1_000, Math.floor(input.leaseDurationMs / 3));
  if (!Number.isSafeInteger(renewalInterval) || renewalInterval < 100 || renewalInterval >= input.leaseDurationMs) {
    throw new Error("Lease renewal interval must be shorter than the lease");
  }
  const job = await dependencies.jobs.claimDue({
    now: input.now, leaseToken: input.leaseToken,
    leaseExpiresAt: new Date(Date.parse(input.now) + input.leaseDurationMs).toISOString(),
  });
  if (!job) return null;
  const nowMs = Date.parse(input.now);
  const orderSnapshot = job.orderSnapshot;
  if (!orderSnapshot ||
      orderSnapshot.id !== job.purchaseOrderId ||
      orderSnapshot.ownerId !== job.ownerId ||
      orderSnapshot.projectId !== job.projectId ||
      orderSnapshot.supplierId !== job.supplierId ||
      orderSnapshot.status !== "approved_pending_dispatch") {
    return dependencies.jobs.markPermanentFailed({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "PURCHASE_ORDER_DISPATCH_SNAPSHOT_MISMATCH", failedAt: input.now,
    });
  }
  const routeVerifiedAt = Date.parse(job.routeSnapshot.verifiedAt);
  const routeValidUntil = job.routeSnapshot.validUntil === null ? null : Date.parse(job.routeSnapshot.validUntil);
  if (!job.routeSnapshot.active ||
      job.routeSnapshot.supplierId !== job.supplierId ||
      job.routeSnapshot.routeId !== job.routeId ||
      job.routeSnapshot.channel !== job.channel ||
      !job.routeSnapshot.providerConfigRef.trim() ||
      !job.routeSnapshot.providerIdentity?.trim() ||
      !Number.isFinite(routeVerifiedAt) || routeVerifiedAt > nowMs ||
      (routeValidUntil !== null && (!Number.isFinite(routeValidUntil) || routeValidUntil <= nowMs))) {
    return dependencies.jobs.markPermanentFailed({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "SUPPLIER_ROUTE_INACTIVE_BEFORE_SEND", failedAt: input.now,
    });
  }
  const provider = dependencies.providers.find((candidate) => candidate.channel === job.channel);
  if (!provider) {
    return dependencies.jobs.markPermanentFailed({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "DELIVERY_PROVIDER_UNAVAILABLE", failedAt: input.now,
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
      if (!Number.isFinite(timestamp.getTime())) throw new Error("Worker clock is invalid");
      const now = timestamp.toISOString();
      const renewed = await dependencies.jobs.renewLease({
        dispatchId: job.dispatchId, leaseToken: input.leaseToken, now,
        leaseExpiresAt: new Date(timestamp.getTime() + input.leaseDurationMs).toISOString(),
      });
      if (!renewed) throw new Error("Purchase order dispatch lease was lost");
    } catch {
      leaseLost = true;
      controller.abort();
    }
  };
  const heartbeat = setInterval(() => {
    if (!renewalInFlight && !leaseLost) renewalInFlight = renew().finally(() => { renewalInFlight = null; });
  }, renewalInterval);

  let result: unknown;
  try {
    if (controller.signal.aborted) {
      result = { outcome: "unknown", errorCode: "DELIVERY_ABORTED" };
    } else {
      const delivery = provider.deliver({
        dispatchId: job.dispatchId, idempotencyKey: job.idempotencyKey,
        route: job.routeSnapshot, orderSnapshot: job.orderSnapshot, signal: controller.signal,
      });
      let abortListener: (() => void) | undefined;
      const aborted = new Promise<PurchaseOrderDeliveryResult>((resolve) => {
        abortListener = () => resolve({ outcome: "unknown", errorCode: "DELIVERY_ABORTED" });
        controller.signal.addEventListener("abort", abortListener, { once: true });
      });
      try { result = await Promise.race([delivery, aborted]); }
      finally { if (abortListener) controller.signal.removeEventListener("abort", abortListener); }
    }
  } catch {
    result = { outcome: "unknown", errorCode: "PROVIDER_TRANSPORT_ERROR" };
  } finally {
    clearInterval(heartbeat);
    input.signal?.removeEventListener("abort", abortFromParent);
    if (renewalInFlight) await renewalInFlight;
  }
  if (leaseLost) return null;
  const completed = currentTime();
  if (!Number.isFinite(completed.getTime())) throw new Error("Worker clock is invalid after provider delivery");
  const completedAt = completed.toISOString();

  if (!isValidResult(result)) {
    return dependencies.jobs.markDeliveryUnknown({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "INVALID_PROVIDER_RESPONSE", failedAt: completedAt,
    });
  }
  if (result.outcome === "unknown") {
    return dependencies.jobs.markDeliveryUnknown({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: result.errorCode, failedAt: completedAt,
    });
  }
  if (result.outcome === "rejected_before_send") {
    return dependencies.jobs.markPermanentFailed({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: result.errorCode, failedAt: completedAt,
    });
  }
  const receipt = result.receipt;
  const acceptedAt = Date.parse(receipt.acceptedAt);
  const verifiedAt = Date.parse(receipt.verifiedAt);
  if (!receipt.providerMessageId.trim() || !Number.isFinite(acceptedAt) ||
      receipt.channel !== job.channel || acceptedAt < nowMs || acceptedAt > completed.getTime() ||
      !receipt.providerIdentity.trim() || !receipt.verificationMethod.trim() || !receipt.evidenceReference.trim() ||
      !Number.isFinite(verifiedAt) || verifiedAt < acceptedAt || verifiedAt > completed.getTime()) {
    return dependencies.jobs.markDeliveryUnknown({
      dispatchId: job.dispatchId, leaseToken: input.leaseToken,
      errorCode: "INVALID_PROVIDER_RECEIPT", failedAt: completedAt,
    });
  }
  return dependencies.jobs.markDelivered({
    dispatchId: job.dispatchId, leaseToken: input.leaseToken, receipt, processedAt: completedAt,
  });
};
