// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { startProcurementDispatchWorker } from "./ProcurementDispatchWorkerService";
import type { ProcurementDeliveryProvider, ProcurementDispatchWorkerRepository } from "@/application/ports/ProcurementDispatchWorker";

const jobs = (): ProcurementDispatchWorkerRepository => ({
  claimDue: vi.fn(async () => null),
  renewLease: vi.fn(async () => true),
  markDelivered: vi.fn(async () => { throw new Error("unexpected delivery"); }),
  markFailed: vi.fn(async () => { throw new Error("unexpected failure"); }),
});

const provider = (channel: ProcurementDeliveryProvider["channel"]): ProcurementDeliveryProvider => ({
  channel, async deliver() { throw new Error("no job should be claimed in this test"); },
});

describe("startProcurementDispatchWorker", () => {
  it("does not claim queued jobs until a trusted provider is configured", async () => {
    const repository = jobs();
    const worker = startProcurementDispatchWorker({ jobs: repository, providers: [] });
    await worker.close();
    expect(repository.claimDue).not.toHaveBeenCalled();
  });

  it("polls the durable queue when all channel providers are configured and shuts down cleanly", async () => {
    const repository = jobs();
    const worker = startProcurementDispatchWorker({
      jobs: repository,
      providers: [provider("supplier_portal"), provider("email_gateway"), provider("edi")],
      pollIntervalMs: 100,
      createLeaseToken: () => "lease-test",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await worker.close();
    expect(repository.claimDue).toHaveBeenCalledWith(expect.objectContaining({
      leaseToken: "lease-test",
    }));
  });

  it("rejects duplicate channel providers before starting the worker", () => {
    expect(() => startProcurementDispatchWorker({
      jobs: jobs(),
      providers: [provider("edi"), provider("edi")],
    })).toThrow("duplicate channel");
  });

  it("rejects malformed provider registrations before starting the worker", () => {
    expect(() => startProcurementDispatchWorker({
      jobs: jobs(),
      providers: [{ channel: "smtp" } as unknown as ProcurementDeliveryProvider],
    })).toThrow("invalid provider");
  });

  it("validates operational timing limits", () => {
    expect(() => startProcurementDispatchWorker({
      jobs: jobs(), providers: [], leaseDurationMs: 100,
    })).toThrow("at least five seconds");
  });
});
