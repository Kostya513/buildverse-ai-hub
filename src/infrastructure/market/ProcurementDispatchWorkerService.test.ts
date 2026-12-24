// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { startProcurementDispatchWorker } from "./ProcurementDispatchWorkerService";
import type { ProcurementDeliveryProvider, ProcurementDispatchJob, ProcurementDispatchWorkerRepository } from "@/application/ports/ProcurementDispatchWorker";

const jobs = (): ProcurementDispatchWorkerRepository => ({
  claimDue: vi.fn(async () => null),
  renewLease: vi.fn(async () => true),
  markDelivered: vi.fn(async () => { throw new Error("unexpected delivery"); }),
  markFailed: vi.fn(async () => { throw new Error("unexpected failure"); }),
  markDeliveryUnknown: vi.fn(async () => { throw new Error("unexpected unknown delivery"); }),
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

  it("aborts an in-flight provider operation and finishes shutdown", async () => {
    const repository = jobs();
    const dispatchJob = {
      idempotencyKey: "key", dispatchId: "dispatch", ownerId: "owner", projectId: "project",
      requestedBy: "buyer", requestedAt: "2026-12-19T10:00:00.000Z",
      route: { supplierId: "supplier", routeId: "route", channel: "supplier_portal" as const,
        verifiedAt: "2026-12-18T10:00:00.000Z", validUntil: null, active: true,
        providerConfigRef: "provider-config" },
      rfqSnapshot: { id: "rfq", ownerId: "owner", projectId: "project", supplierId: "supplier",
        currency: "EUR", status: "draft" as const, createdAt: "2026-12-19T09:00:00.000Z",
        createdBy: "buyer", sentAt: null, notes: "", lines: [] },
      state: "processing" as const, attempt: 1, availableAt: "2026-12-19T10:00:00.000Z",
      leaseToken: "worker-lease", leaseExpiresAt: "2026-12-19T10:01:00.000Z",
      providerMessageId: null, deliveredAt: null, lastErrorCode: null,
    } satisfies ProcurementDispatchJob;
    repository.claimDue = vi.fn(async () => dispatchJob);
    repository.markDeliveryUnknown = vi.fn(async (input) => ({
      ...dispatchJob, state: "delivery_unknown" as const, lastErrorCode: input.errorCode,
    }));
    let providerStarted = false;
    const slowProvider: ProcurementDeliveryProvider = {
      channel: "supplier_portal",
      async deliver() {
        providerStarted = true;
        return new Promise(() => undefined);
      },
    };
    const worker = startProcurementDispatchWorker({
      jobs: repository,
      providers: [slowProvider, provider("email_gateway"), provider("edi")],
      pollIntervalMs: 100,
      createLeaseToken: () => "worker-lease",
    });
    await vi.waitFor(() => expect(providerStarted).toBe(true));
    await expect(worker.close()).resolves.toBeUndefined();
    expect(repository.markDeliveryUnknown).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "DELIVERY_ABORTED",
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
