import { describe, expect, it, vi } from "vitest";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { readBuyerVerificationReconciliationQueueHealth } from "./BuyerVerificationReconciliationQueueHealth";

describe("readBuyerVerificationReconciliationQueueHealth", () => {
  it("returns an operational snapshot without mutating queue state", async () => {
    const query = vi.fn(async (_sql: string) => ({
      rows: [{
        pending: "4", leased: "2", expired_leases: "1", quarantined: "3",
        completed: "12", retrying: "2", oldest_pending_at: new Date("2027-01-01T09:00:00.000Z"),
      }],
      rowCount: 1,
    }));
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn(async () => client) } as unknown as BimSqlPool;
    await expect(readBuyerVerificationReconciliationQueueHealth(pool, new Date("2027-01-01T10:00:00.000Z"))).resolves.toEqual({
      pending: 4, leased: 2, expiredLeases: 1, quarantined: 3, completed: 12,
      retrying: 2, oldestPendingAt: "2027-01-01T09:00:00.000Z",
      observedAt: "2027-01-01T10:00:00.000Z",
    });
    expect(query).toHaveBeenCalledOnce();
    expect(client.release).toHaveBeenCalledOnce();
    expect(query.mock.calls[0][0]).toContain("COUNT(*) FILTER");
    expect(query.mock.calls[0][0]).not.toMatch(/UPDATE|DELETE|INSERT/i);
  });

  it("releases the database client when the health query fails", async () => {
    const query = vi.fn(async () => { throw new Error("database unavailable"); });
    const release = vi.fn();
    const pool = { connect: vi.fn(async () => ({ query, release })) } as unknown as BimSqlPool;
    await expect(readBuyerVerificationReconciliationQueueHealth(pool)).rejects.toThrow("database unavailable");
    expect(release).toHaveBeenCalledOnce();
  });

  it("rejects missing aggregate rows and invalid oldest-pending timestamps", async () => {
    const release = vi.fn();
    const missingRowPool = {
      connect: vi.fn(async () => ({ query: vi.fn(async () => ({ rows: [], rowCount: 0 })), release })),
    } as unknown as BimSqlPool;
    await expect(readBuyerVerificationReconciliationQueueHealth(missingRowPool)).rejects.toThrow("returned no aggregate row");
    expect(release).toHaveBeenCalledOnce();

    const invalidTimestampPool = {
      connect: vi.fn(async () => ({
        query: vi.fn(async () => ({ rows: [{
          pending: "1", leased: "0", expired_leases: "0", quarantined: "0",
          completed: "0", retrying: "0", oldest_pending_at: "not-a-date",
        }], rowCount: 1 })),
        release: vi.fn(),
      })),
    } as unknown as BimSqlPool;
    await expect(readBuyerVerificationReconciliationQueueHealth(invalidTimestampPool)).rejects.toThrow("invalid oldest pending timestamp");
  });

  it("rejects invalid counts and invalid clocks", async () => {
    const query = vi.fn(async () => ({ rows: [{
      pending: "-1", leased: "0", expired_leases: "0", quarantined: "0",
      completed: "0", retrying: "0", oldest_pending_at: null,
    }], rowCount: 1 }));
    const pool = { connect: vi.fn(async () => ({ query, release: vi.fn() })) } as unknown as BimSqlPool;
    await expect(readBuyerVerificationReconciliationQueueHealth(pool, new Date("invalid"))).rejects.toThrow("clock is invalid");
    await expect(readBuyerVerificationReconciliationQueueHealth(pool, new Date("2027-01-01T10:00:00.000Z"))).rejects.toThrow("invalid pending count");
  });
});
