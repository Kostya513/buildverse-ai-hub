import { randomUUID } from "node:crypto";
import type {
  ProcurementDeliveryProvider, ProcurementDispatchWorkerRepository,
} from "@/application/ports/ProcurementDispatchWorker";
import { processProcurementDispatchJob } from "@/application/use-cases/ProcessProcurementDispatchJob";

export interface ProcurementDispatchWorkerServiceOptions {
  jobs: ProcurementDispatchWorkerRepository;
  providers: readonly ProcurementDeliveryProvider[];
  now?: () => Date;
  createLeaseToken?: () => string;
  leaseDurationMs?: number;
  pollIntervalMs?: number;
  maxRetryDelayMs?: number;
  onError?: (error: unknown) => void;
}

export interface RunningProcurementDispatchWorker {
  close(): Promise<void>;
}

/**
 * Long-running, single-claim worker loop. It is deliberately not started by
 * the API server: deployments must explicitly compose trusted delivery
 * providers and their credentials before enabling supplier dispatch.
 */
export const startProcurementDispatchWorker = (
  options: ProcurementDispatchWorkerServiceOptions,
): RunningProcurementDispatchWorker => {
  const now = options.now ?? (() => new Date());
  const createLeaseToken = options.createLeaseToken ?? randomUUID;
  const leaseDurationMs = options.leaseDurationMs ?? 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 1_000;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? 60 * 60 * 1000;
  if (!Number.isSafeInteger(leaseDurationMs) || leaseDurationMs < 5_000) {
    throw new Error("Dispatch worker lease must be at least five seconds");
  }
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100) {
    throw new Error("Dispatch worker poll interval must be at least 100ms");
  }
  if (!Number.isSafeInteger(maxRetryDelayMs) || maxRetryDelayMs < 1_000) {
    throw new Error("Dispatch worker maximum retry delay must be at least one second");
  }

  const supportedChannels = new Set(["supplier_portal", "email_gateway", "edi"]);
  const configuredChannels = new Set<string>();
  for (const provider of options.providers) {
    if (!provider || !supportedChannels.has(provider.channel) || typeof provider.deliver !== "function") {
      throw new Error("Dispatch worker provider registry contains an invalid provider");
    }
    if (configuredChannels.has(provider.channel)) {
      throw new Error("Dispatch worker provider registry contains a duplicate channel");
    }
    configuredChannels.add(provider.channel);
  }

  let stopped = false;
  const shutdownController = new AbortController();
  let wake: (() => void) | undefined;
  const wait = (): Promise<void> => new Promise((resolve) => {
    const timer = setTimeout(() => { wake = undefined; resolve(); }, pollIntervalMs);
    wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
  });
  const nextRetryAt = (attempt: number, failedAt: string): string => {
    const exponent = Math.min(Math.max(attempt - 1, 0), 16);
    const delay = Math.min(5_000 * (2 ** exponent), maxRetryDelayMs);
    return new Date(Date.parse(failedAt) + delay).toISOString();
  };

  const loop = (async () => {
    // Queue claims are channel-agnostic. Require full channel coverage so a
    // partial provider registry cannot claim and permanently fail other work.
    const requiredChannels = ["supplier_portal", "email_gateway", "edi"] as const;
    if (requiredChannels.some((channel) => !configuredChannels.has(channel))) return;
    while (!stopped) {
      try {
        const timestamp = now();
        if (!Number.isFinite(timestamp.getTime())) throw new Error("Dispatch worker clock is invalid");
        const result = await processProcurementDispatchJob({
          now: timestamp.toISOString(),
          leaseToken: createLeaseToken(),
          leaseDurationMs,
          nextRetryAt: (attempt, failedAt) => nextRetryAt(attempt, failedAt),
          signal: shutdownController.signal,
        }, { jobs: options.jobs, providers: options.providers });
        if (result) continue;
      } catch (error) {
        try {
          options.onError?.(error);
        } catch {
          // A telemetry callback must never terminate the durable queue worker.
        }
      }
      if (!stopped) await wait();
    }
  })();

  return {
    async close() {
      stopped = true;
      shutdownController.abort();
      wake?.();
      await loop;
    },
  };
};
