import { describe, expect, it } from "vitest";
import type { BuyerVerificationReconciliationQueueHealth } from "./BuyerVerificationReconciliationQueueHealth";
import {
  evaluateBuyerVerificationQueueAlerts,
  type BuyerVerificationQueueAlertThresholds,
} from "./BuyerVerificationReconciliationQueueAlertPolicy";

const thresholds: BuyerVerificationQueueAlertThresholds = {
  pending: { warningAt: 10, criticalAt: 50 },
  retrying: { warningAt: 3, criticalAt: 10 },
  quarantined: { warningAt: 1, criticalAt: 5 },
  oldestPendingAgeSeconds: { warningAt: 300, criticalAt: 1800 },
};

const health = (overrides: Partial<BuyerVerificationReconciliationQueueHealth> = {}): BuyerVerificationReconciliationQueueHealth => ({
  pending: 0,
  leased: 0,
  expiredLeases: 0,
  quarantined: 0,
  completed: 0,
  retrying: 0,
  oldestPendingAt: null,
  observedAt: "2027-01-01T10:00:00.000Z",
  ...overrides,
});

describe("evaluateBuyerVerificationQueueAlerts", () => {
  const now = new Date("2027-01-01T10:00:00.000Z");

  it("returns healthy when all queue signals are below deployment thresholds", () => {
    expect(evaluateBuyerVerificationQueueAlerts(health(), thresholds, now)).toEqual({
      status: "healthy",
      signals: [],
      evaluatedAt: now.toISOString(),
    });
  });

  it("classifies backlog, retries, quarantine and queue age as warnings", () => {
    const result = evaluateBuyerVerificationQueueAlerts(health({
      pending: 10,
      retrying: 3,
      quarantined: 1,
      oldestPendingAt: "2027-01-01T09:55:00.000Z",
    }), thresholds, now);
    expect(result.status).toBe("warning");
    expect(result.signals.map(signal => signal.code)).toEqual([
      "pending_backlog_warning",
      "retrying_jobs_warning",
      "quarantined_jobs_warning",
      "oldest_pending_age_warning",
    ]);
  });

  it("raises critical status for expired leases and critical thresholds", () => {
    const result = evaluateBuyerVerificationQueueAlerts(health({
      pending: 50,
      retrying: 10,
      quarantined: 5,
      expiredLeases: 2,
      oldestPendingAt: "2027-01-01T09:30:00.000Z",
    }), thresholds, now);
    expect(result.status).toBe("critical");
    expect(result.signals.map(signal => signal.severity)).toEqual(["critical", "critical", "critical", "critical", "critical"]);
  });

  it("rejects invalid threshold ordering and invalid queue timestamps", () => {
    expect(() => evaluateBuyerVerificationQueueAlerts(health(), {
      ...thresholds,
      pending: { warningAt: 50, criticalAt: 10 },
    }, now)).toThrow("thresholds are invalid: pending");
    expect(() => evaluateBuyerVerificationQueueAlerts(health({
      oldestPendingAt: "not-a-date",
    }), thresholds, now)).toThrow("invalid oldest pending timestamp");
    expect(() => evaluateBuyerVerificationQueueAlerts(health({
      oldestPendingAt: "2027-01-01T10:01:00.000Z",
    }), thresholds, now)).toThrow("in the future");
  });
});
