import { randomUUID } from "node:crypto";
import type { BuyerVerificationAlertOutbox } from "@/application/ports/BuyerVerificationAlertOutbox";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { readBuyerVerificationReconciliationQueueHealth } from "./BuyerVerificationReconciliationQueueHealth";
import {
  evaluateBuyerVerificationQueueAlerts,
  type BuyerVerificationQueueAlertEvaluation,
  type BuyerVerificationQueueAlertThresholds,
} from "./BuyerVerificationReconciliationQueueAlertPolicy";

export interface BuyerVerificationQueueMonitorOptions {
  pool: BimSqlPool;
  alertOutbox?: BuyerVerificationAlertOutbox;
  monitorKey?: string;
  now?: () => Date;
  pollIntervalMs?: number;
  thresholds?: BuyerVerificationQueueAlertThresholds;
  onEvaluation: (evaluation: BuyerVerificationQueueAlertEvaluation) => void;
  onError?: (error: unknown) => void;
  onRecovery?: () => void;
}

const DEFAULT_THRESHOLDS: BuyerVerificationQueueAlertThresholds = {
  pending: { warningAt: 25, criticalAt: 100 },
  retrying: { warningAt: 5, criticalAt: 20 },
  quarantined: { warningAt: 1, criticalAt: 10 },
  oldestPendingAgeSeconds: { warningAt: 300, criticalAt: 1800 },
};

/** Polls read-only queue health, deduplicates state changes and suppresses repeated outage logs. */
export const startBuyerVerificationQueueMonitor = (
  options: BuyerVerificationQueueMonitorOptions,
) => {
  const now = options.now ?? (() => new Date());
  const pollIntervalMs = options.pollIntervalMs ?? 30000;
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1000) {
    throw new Error("Buyer verification queue monitor interval must be at least one second");
  }
  let stopped = false;
  let wake: (() => void) | undefined;
  let previousFingerprint: string | undefined;
  let databaseUnavailable = false;
  const wait = () => new Promise<void>(resolve => {
    const timer = setTimeout(() => { wake = undefined; resolve(); }, pollIntervalMs);
    wake = () => { clearTimeout(timer); wake = undefined; resolve(); };
  });
  const loop = (async () => {
    while (!stopped) {
      try {
        const observedAt = now();
        const health = await readBuyerVerificationReconciliationQueueHealth(options.pool, observedAt);
        if (databaseUnavailable) {
          databaseUnavailable = false;
          try { options.onRecovery?.(); } catch (error) { options.onError?.(error); }
        }
        const evaluation = evaluateBuyerVerificationQueueAlerts(
          health, options.thresholds ?? DEFAULT_THRESHOLDS, observedAt,
        );
        const fingerprint = JSON.stringify({
          status: evaluation.status,
          signals: evaluation.signals.map(({ code, observed, threshold }) => ({ code, observed, threshold })),
        });
        if (fingerprint !== previousFingerprint) {
          let transitionPersisted = true;
          if (options.alertOutbox) {
            try {
              await options.alertOutbox.recordTransition({
                alertId: randomUUID(),
                monitorKey: options.monitorKey ?? "buyer-verification-reconciliation",
                fingerprint,
                severity: evaluation.status,
                eventCode: "buyer_verification_queue_" + evaluation.status,
                payload: {
                  status: evaluation.status,
                  evaluatedAt: evaluation.evaluatedAt,
                  signals: evaluation.signals.map(({ code, severity, observed, threshold }) => ({
                    code, severity, observed, threshold,
                  })),
                },
                occurredAt: evaluation.evaluatedAt,
              });
            } catch (error) {
              transitionPersisted = false;
              try { options.onError?.(error); } catch { /* keep monitor alive */ }
            }
          }
          if (transitionPersisted) previousFingerprint = fingerprint;
          try { options.onEvaluation(evaluation); } catch (error) { options.onError?.(error); }
        }
      } catch (error) {
        if (!databaseUnavailable) {
          databaseUnavailable = true;
          try { options.onError?.(error); } catch { /* keep monitor alive */ }
        }
      }
      if (!stopped) await wait();
    }
  })();
  return {
    async close() {
      stopped = true;
      wake?.();
      await loop;
    },
  };
};
