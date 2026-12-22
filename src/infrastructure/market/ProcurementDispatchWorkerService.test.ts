// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { startProcurementDispatchWorker } from "./ProcurementDispatchWorkerService";
import type { ProcurementDeliveryProvider, ProcurementDispatchWorkerRepository } from "@/application/ports/ProcurementDispatchWorker";

const jobs = (): ProcurementDispatchWorkerRepository => ({
  claimDue: vi.fn(async () => null),
  markDelivered: vi.fn(async () => { throw new Error("unexpected delivery"); }),
  markFailed: vi.fn(async () => { throw new Error("unexpected failure"); }),
});

describe("startProcurementDispatchWorker", () => {
  it("does not claim queued jobs until a trusted provider is configured", async () => {
    const repository = jobs();
    const worker = startProcurementDispatchWorker({ jobs: repository, providers: [] });
    await worker.close();
    expect(repository.claimDue).not.toHaveBeenCalled();
  });

  it("polls the durable queue when a provider is configured and shuts down cleanly", async () => {
    const repository = jobs();
    const provider = (channel: ProcurementDeliveryProvider["channel"]): ProcurementDeliveryProvider => ({
      channel, async deliver() { throw new Error("no job should be claimed in this test"); },
    });
    const worker = startProcurementDispatchWorker({
      jobs: repository, providers: [provider("supplier_portal"), provider("email_gateway"), provider("edi")], pollIntervalMs: 100,
      createLeaseToken: () => "lease-test",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    await worker.close();
    expect(repository.claimDue).toHaveBeenCalledWith(expect.objectContaining({
      leaseToken: "lease-test",
    }));
  });

  it("validates operational timing limits", () => {
    expect(() => startProcurementDispatchWorker({
      jobs: jobs(), providers: [], leaseDurationMs: 100,
    })).toThrow("at least five seconds");
  });
});
