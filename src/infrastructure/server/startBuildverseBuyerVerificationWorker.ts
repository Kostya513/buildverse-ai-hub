import { PostgresBuyerVerificationAlertOutboxRepository } from "@/infrastructure/market/PostgresBuyerVerificationAlertOutboxRepository";
import { startBuyerVerificationAlertDeliveryWorker, type BuyerVerificationAlertChannel } from "@/infrastructure/market/BuyerVerificationAlertDeliveryWorker";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BuyerVerificationQueueAlertThresholds } from "@/infrastructure/market/BuyerVerificationReconciliationQueueAlertPolicy";
import { PostgresBuyerLegalProfileRepository } from "@/infrastructure/market/PostgresBuyerLegalProfileRepository";
import { startBuyerVerificationReconciliationWorker } from "@/infrastructure/market/BuyerVerificationReconciliationWorkerService";
import { startBuyerVerificationQueueMonitor } from "@/infrastructure/market/BuyerVerificationQueueMonitor";

export interface StartBuildverseBuyerVerificationWorkerOptions {
  pool: BimSqlPool;
  closeDatabase: () => Promise<void>;
  providers: Readonly<Record<string, { providerIdentity: string }>>;
  now?: () => Date;
  pollIntervalMs?: number;
  leaseDurationMs?: number;
  maxRetryDelayMs?: number;
  healthPollIntervalMs?: number;
  alertThresholds?: BuyerVerificationQueueAlertThresholds;
  alertChannel?: BuyerVerificationAlertChannel;
  onError?: (error: unknown) => void;
}

export const startBuildverseBuyerVerificationWorker = async (
  options: StartBuildverseBuyerVerificationWorkerOptions,
) => {
  const repository = new PostgresBuyerLegalProfileRepository(options.pool);
  const alertRepository = new PostgresBuyerVerificationAlertOutboxRepository(options.pool);
  const onError = options.onError ?? ((error: unknown) => console.error(
    "BUILDVERSE buyer verification worker iteration failed",
    { errorType: error instanceof Error ? error.name : "UnknownError" },
  ));
  let worker: ReturnType<typeof startBuyerVerificationReconciliationWorker>;
  let monitor: ReturnType<typeof startBuyerVerificationQueueMonitor>;
  let alertDelivery: ReturnType<typeof startBuyerVerificationAlertDeliveryWorker> | undefined;
  try {
    worker = startBuyerVerificationReconciliationWorker({
      queue: repository,
      reconciler: repository,
      providers: options.providers,
      now: options.now,
      pollIntervalMs: options.pollIntervalMs,
      leaseDurationMs: options.leaseDurationMs,
      maxRetryDelayMs: options.maxRetryDelayMs,
      onError,
    });
    monitor = startBuyerVerificationQueueMonitor({
      pool: options.pool,
      now: options.now,
      pollIntervalMs: options.healthPollIntervalMs ?? 30000,
      thresholds: options.alertThresholds,
      alertOutbox: alertRepository,
      monitorKey: "buyer-verification-reconciliation",
      onEvaluation: evaluation => {
        if (evaluation.status === "healthy") return;
        const log = evaluation.status === "critical" ? console.error : console.warn;
        log("BUILDVERSE buyer verification queue alert", {
          status: evaluation.status,
          evaluatedAt: evaluation.evaluatedAt,
          signals: evaluation.signals,
        });
      },
      onError,
    });
    if (options.alertChannel) {
      alertDelivery = startBuyerVerificationAlertDeliveryWorker({ outbox: alertRepository, channel: options.alertChannel, onError });
    }
  } catch (startupError) {
    try {
      await options.closeDatabase();
    } catch (closeError) {
      const combined = new Error("Buyer verification worker startup and database cleanup both failed");
      Object.assign(combined, { errors: [startupError, closeError] });
      throw combined;
    }
    throw startupError;
  }

  let closing: Promise<void> | undefined;
  return {
    close() {
      closing ??= (async () => {
        const errors: unknown[] = [];
        try { await monitor.close(); } catch (error) { errors.push(error); }
        try { await alertDelivery?.close(); } catch (error) { errors.push(error); }
        try { await worker.close(); } catch (error) { errors.push(error); }
        try { await options.closeDatabase(); } catch (error) { errors.push(error); }
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) {
          const combined = new Error("Buyer verification worker shutdown encountered multiple failures");
          Object.assign(combined, { errors });
          throw combined;
        }
      })();
      return closing;
    },
  };
};
