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
    const worker = await startBuildverseProductionDispatchWorker({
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


  it("logs worker iteration failures without exposing provider or database error messages", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failingPool: BimSqlPool = {
      connect: vi.fn(async () => ({
        query: vi.fn(async () => { throw new Error("secret-bearing database diagnostic"); }),
        release: vi.fn(),
      })),
    };
    const worker = await startBuildverseProductionDispatchWorker({
      pool: failingPool,
      providers: [provider("supplier_portal"), provider("email_gateway"), provider("edi")],
      closeDatabase: vi.fn(async () => undefined),
      pollIntervalMs: 100,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await worker.close();
    expect(errorSpy).toHaveBeenCalledWith(
      "BUILDVERSE procurement dispatch worker iteration failed",
      { errorType: "Error" },
    );
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("secret-bearing");
    errorSpy.mockRestore();
  });

  it("does not close the database before worker shutdown has completed", async () => {
    const closeDatabase = vi.fn(async () => undefined);
    const databasePool = pool();
    const worker = await startBuildverseProductionDispatchWorker({
      pool: databasePool,
      providers: [provider("supplier_portal"), provider("email_gateway"), provider("edi")],
      closeDatabase,
      pollIntervalMs: 100,
    });
    await worker.close();
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it("closes the owned database when the provider registry is incomplete", async () => {
    const closeDatabase = vi.fn(async () => undefined);
    await expect(startBuildverseProductionDispatchWorker({
      pool: pool(),
      providers: [provider("edi")],
      closeDatabase,
    })).rejects.toThrow("every delivery channel");
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it("closes the owned database when worker configuration is invalid", async () => {
    const closeDatabase = vi.fn(async () => undefined);
    await expect(startBuildverseProductionDispatchWorker({
      pool: pool(),
      providers: [provider("supplier_portal"), provider("email_gateway"), provider("edi")],
      closeDatabase,
      leaseDurationMs: 1,
    })).rejects.toThrow("at least five seconds");
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it("preserves startup and cleanup failures", async () => {
    const closeDatabase = vi.fn(async () => { throw new Error("database close failed"); });
    let thrown: unknown;
    try {
      await startBuildverseProductionDispatchWorker({
        pool: pool(),
        providers: [provider("edi")],
        closeDatabase,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({
      message: "BUILDVERSE dispatch worker startup and database cleanup both failed",
    });
    const combined = thrown as Error & { errors?: unknown[] };
    expect(combined.errors).toHaveLength(2);
    expect(combined.errors?.[0]).toMatchObject({ message: "Production dispatch worker cannot start until every delivery channel has a trusted adapter" });
    expect(combined.errors?.[1]).toMatchObject({ message: "database close failed" });
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it("rejects duplicate channel adapters and closes the database", async () => {
    const closeDatabase = vi.fn(async () => undefined);
    await expect(startBuildverseProductionDispatchWorker({
      pool: pool(),
      providers: [
        provider("supplier_portal"), provider("supplier_portal"),
        provider("email_gateway"), provider("edi"),
      ],
      closeDatabase,
    })).rejects.toThrow("valid trusted adapters");
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });
});
