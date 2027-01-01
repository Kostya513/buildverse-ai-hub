import { afterEach, describe, expect, it, vi } from "vitest";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { startBuyerVerificationQueueMonitor } from "./BuyerVerificationQueueMonitor";

afterEach(() => {
  vi.useRealTimers();
});

describe("startBuyerVerificationQueueMonitor", () => {
  it("emits health transitions and suppresses duplicate alert states", async () => {
    vi.useFakeTimers();
    const evaluations = [
      { pending: "0", leased: "0", expired_leases: "0", quarantined: "0", completed: "0", retrying: "0", oldest_pending_at: null },
      { pending: "30", leased: "0", expired_leases: "0", quarantined: "0", completed: "0", retrying: "0", oldest_pending_at: new Date("2027-01-01T09:55:00.000Z") },
      { pending: "30", leased: "0", expired_leases: "0", quarantined: "0", completed: "0", retrying: "0", oldest_pending_at: new Date("2027-01-01T09:55:00.000Z") },
    ];
    let index = 0;
    const client = {
      query: vi.fn(async () => ({ rows: [evaluations[Math.min(index++, evaluations.length - 1)]], rowCount: 1 })),
      release: vi.fn(),
    };
    const pool = { connect: vi.fn(async () => client) } as unknown as BimSqlPool;
    const onEvaluation = vi.fn();
    const monitor = startBuyerVerificationQueueMonitor({
      pool, pollIntervalMs: 1000,
      now: () => new Date("2027-01-01T10:00:00.000Z"),
      onEvaluation,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    await monitor.close();
    expect(onEvaluation).toHaveBeenCalledTimes(2);
    expect(onEvaluation.mock.calls[0][0].status).toBe("healthy");
    expect(onEvaluation.mock.calls[1][0].status).toBe("warning");
    expect(client.release).toHaveBeenCalledTimes(3);
  });

  it("reports a database outage once and emits recovery when health reads resume", async () => {
    vi.useFakeTimers();
    const healthy = { rows: [{
      pending: "0", leased: "0", expired_leases: "0", quarantined: "0",
      completed: "0", retrying: "0", oldest_pending_at: null,
    }], rowCount: 1 };
    const query = vi.fn()
      .mockRejectedValueOnce(new Error("temporary database failure"))
      .mockRejectedValueOnce(new Error("database still unavailable"))
      .mockResolvedValue(healthy);
    const onError = vi.fn();
    const onRecovery = vi.fn();
    const onEvaluation = vi.fn();
    const pool = { connect: vi.fn(async () => ({ query, release: vi.fn() })) } as unknown as BimSqlPool;
    const monitor = startBuyerVerificationQueueMonitor({
      pool, pollIntervalMs: 1000, onEvaluation, onError, onRecovery,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    await monitor.close();
    expect(onError).toHaveBeenCalledOnce();
    expect(onRecovery).toHaveBeenCalledOnce();
    expect(onEvaluation).toHaveBeenCalledOnce();
  });
});
