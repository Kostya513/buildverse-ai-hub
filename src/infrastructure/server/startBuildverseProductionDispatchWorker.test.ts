// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { ProcurementDeliveryProvider } from "@/application/ports/ProcurementDispatchWorker";
import { startBuildverseProductionDispatchWorker } from "./startBuildverseProductionDispatchWorker";

const pool = (): BimSqlPool => ({
  connect: vi.fn(async () => ({
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    release: vi.fn(),
  })),
});
const provider = (channel: ProcurementDeliveryProvider["channel"]): ProcurementDeliveryProvider => ({
  channel,
  async deliver() { throw new Error("unexpected delivery"); },
});

describe("startBuildverseProductionDispatchWorker", () => {
  it("composes the PostgreSQL worker and closes the database after stopping the worker", async () => {
    const databasePool = pool();
    const closeDatabase = vi.fn(async () => undefined);
    const worker = startBuildverseProductionDispatchWorker({
      pool: databasePool,
      providers: [provider("supplier_portal"), provider("email_gateway"), provider("edi")],
      closeDatabase,
      pollIntervalMs: 100,
      createLeaseToken: () => "production-lease-test",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await worker.close();
    await worker.close();
    expect(databasePool.connect).toHaveBeenCalled();
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it("does not close the database before worker shutdown has completed", async () => {
    const closeDatabase = vi.fn(async () => undefined);
    const databasePool = pool();
    const worker = startBuildverseProductionDispatchWorker({
      pool: databasePool,
      providers: [provider("supplier_portal"), provider("email_gateway"), provider("edi")],
      closeDatabase,
      pollIntervalMs: 100,
    });
    await worker.close();
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it("fails closed without claiming jobs when the provider registry is incomplete", async () => {
    const databasePool = pool();
    const closeDatabase = vi.fn(async () => undefined);
    const worker = startBuildverseProductionDispatchWorker({
      pool: databasePool,
      providers: [provider("edi")],
      closeDatabase,
    });
    await worker.close();
    expect(databasePool.connect).not.toHaveBeenCalled();
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });
});
