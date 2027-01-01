import type { BuyerVerificationReconciliationQueueHealth } from "./BuyerVerificationReconciliationQueueHealth";

export type BuyerVerificationQueueAlertSeverity = "warning" | "critical";
export type BuyerVerificationQueueAlertStatus = "healthy" | BuyerVerificationQueueAlertSeverity;

export interface BuyerVerificationQueueAlertThresholds {
  pending: { warningAt: number; criticalAt: number };
  retrying: { warningAt: number; criticalAt: number };
  quarantined: { warningAt: number; criticalAt: number };
  oldestPendingAgeSeconds: { warningAt: number; criticalAt: number };
}

export interface BuyerVerificationQueueAlertSignal {
  code:
    | "pending_backlog_warning"
    | "pending_backlog_critical"
    | "retrying_jobs_warning"
    | "retrying_jobs_critical"
    | "quarantined_jobs_warning"
    | "quarantined_jobs_critical"
    | "oldest_pending_age_warning"
    | "oldest_pending_age_critical"
    | "expired_leases";
  severity: BuyerVerificationQueueAlertSeverity;
  observed: number;
  threshold: number;
}

export interface BuyerVerificationQueueAlertEvaluation {
  status: BuyerVerificationQueueAlertStatus;
  signals: BuyerVerificationQueueAlertSignal[];
  evaluatedAt: string;
}

const assertThresholdPair = (
  pair: { warningAt: number; criticalAt: number },
  field: string,
): void => {
  if (
    !Number.isSafeInteger(pair.warningAt) ||
    !Number.isSafeInteger(pair.criticalAt) ||
    pair.warningAt < 1 ||
    pair.criticalAt < pair.warningAt
  ) {
    throw new Error("Buyer verification queue alert thresholds are invalid: " + field);
  }
};

const assertCount = (value: number, field: string): void => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error("Buyer verification queue health contains an invalid " + field);
  }
};

/** Deterministic alert classification. Thresholds must be supplied by deployment policy. */
export const evaluateBuyerVerificationQueueAlerts = (
  health: BuyerVerificationReconciliationQueueHealth,
  thresholds: BuyerVerificationQueueAlertThresholds,
  now: Date,
): BuyerVerificationQueueAlertEvaluation => {
  if (!Number.isFinite(now.getTime())) throw new Error("Buyer verification queue alert clock is invalid");
  assertThresholdPair(thresholds.pending, "pending");
  assertThresholdPair(thresholds.retrying, "retrying");
  assertThresholdPair(thresholds.quarantined, "quarantined");
  assertThresholdPair(thresholds.oldestPendingAgeSeconds, "oldest pending age");

  assertCount(health.pending, "pending count");
  assertCount(health.retrying, "retrying count");
  assertCount(health.quarantined, "quarantined count");
  assertCount(health.expiredLeases, "expired lease count");

  const signals: BuyerVerificationQueueAlertSignal[] = [];
  const addThresholdSignals = (
    value: number,
    pair: { warningAt: number; criticalAt: number },
    warningCode: BuyerVerificationQueueAlertSignal["code"],
    criticalCode: BuyerVerificationQueueAlertSignal["code"],
  ) => {
    if (value >= pair.criticalAt) {
      signals.push({ code: criticalCode, severity: "critical", observed: value, threshold: pair.criticalAt });
    } else if (value >= pair.warningAt) {
      signals.push({ code: warningCode, severity: "warning", observed: value, threshold: pair.warningAt });
    }
  };

  addThresholdSignals(health.pending, thresholds.pending, "pending_backlog_warning", "pending_backlog_critical");
  addThresholdSignals(health.retrying, thresholds.retrying, "retrying_jobs_warning", "retrying_jobs_critical");
  addThresholdSignals(health.quarantined, thresholds.quarantined, "quarantined_jobs_warning", "quarantined_jobs_critical");

  if (health.expiredLeases > 0) {
    signals.push({ code: "expired_leases", severity: "critical", observed: health.expiredLeases, threshold: 0 });
  }

  if (health.oldestPendingAt !== null) {
    const oldestPendingAt = new Date(health.oldestPendingAt);
    if (!Number.isFinite(oldestPendingAt.getTime())) {
      throw new Error("Buyer verification queue health contains an invalid oldest pending timestamp");
    }
    const ageSeconds = Math.floor((now.getTime() - oldestPendingAt.getTime()) / 1000);
    if (ageSeconds < 0) throw new Error("Buyer verification queue oldest pending timestamp is in the future");
    addThresholdSignals(
      ageSeconds,
      thresholds.oldestPendingAgeSeconds,
      "oldest_pending_age_warning",
      "oldest_pending_age_critical",
    );
  }

  return {
    status: signals.some(signal => signal.severity === "critical")
      ? "critical"
      : signals.length > 0 ? "warning" : "healthy",
    signals,
    evaluatedAt: now.toISOString(),
  };
};
