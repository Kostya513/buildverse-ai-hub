import { randomUUID } from "node:crypto";
import type {
  PurchaseOrderDeliveryProvider,
  PurchaseOrderDispatchWorkerRepository,
} from "@/application/ports/PurchaseOrderDispatchWorker";
import { processPurchaseOrderDispatchJob } from "@/application/use-cases/ProcessPurchaseOrderDispatchJob";

export interface PurchaseOrderDispatchWorkerServiceOptions {
  jobs: PurchaseOrderDispatchWorkerRepository;
  providers: readonly PurchaseOrderDeliveryProvider[];
  now?: () => Date;
  createLeaseToken?: () => string;
  leaseDurationMs?: number;
  pollIntervalMs?: number;
  onError?: (error: unknown) => void;
}
export interface RunningPurchaseOrderDispatchWorker { close(): Promise<void>; }

/** Dedicated loop for the purchase-order outbox; never claims RFQ dispatch rows. */
export const startPurchaseOrderDispatchWorker = (
  options: PurchaseOrderDispatchWorkerServiceOptions,
): RunningPurchaseOrderDispatchWorker => {
  const now = options.now ?? (() => new Date());
  const createLeaseToken = options.createLeaseToken ?? randomUUID;
  const leaseDurationMs = options.leaseDurationMs ?? 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 1_000;
  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 5_000) {
    throw new Error("Purchase order worker lease must be at least five seconds");
  }
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100) {
    throw new Error("Purchase order worker poll interval must be at least 100ms");
  }
  const channels = new Set(["supplier_portal", "email_gateway", "edi"]);
  for (const provider of options.providers) {
    if (!provider || !channels.has(provider.channel) || typeof provider.deliver !== "function") {
      throw new Error("Purchase order worker provider registry is invalid");
    }
    if (!channels.delete(provider.channel)) throw new Error("Purchase order worker has duplicate channel providers");
  }
  let stopped = false;
  const controller = new AbortController();
  let wake: (() => void) | undefined;
  const wait = (): Promise<void> => new Promise((resolve) => {
    const timer = setTimeout(() => { wake = undefined; resolve(); }, pollIntervalMs);
    wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
  });
  const loop = (async () => {
    if (channels.size > 0) return;
    while (!stopped) {
      try {
        const timestamp = now();
        if (!Number.isFinite(timestamp.getTime())) throw new Error("Purchase order worker clock is invalid");
        const result = await processPurchaseOrderDispatchJob({
          now: timestamp.toISOString(), leaseToken: createLeaseToken(), leaseDurationMs,
          signal: controller.signal, currentTime: now,
        }, { jobs: options.jobs, providers: options.providers });
        if (result) continue;
      } catch (error) {
        try { options.onError?.(error); } catch { /* telemetry must not stop durable work */ }
      }
      if (!stopped) await wait();
    }
  })();
  return {
    async close() {
      stopped = true;
      controller.abort();
      wake?.();
      await loop;
    },
  };
};
