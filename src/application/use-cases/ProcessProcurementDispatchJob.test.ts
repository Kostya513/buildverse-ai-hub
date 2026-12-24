// @vitest-environment node
import { describe, expect, it } from "vitest";
import { processProcurementDispatchJob } from "./ProcessProcurementDispatchJob";
import type {
  ProcurementDeliveryProvider, ProcurementDispatchJob, ProcurementDispatchWorkerRepository,
} from "@/application/ports/ProcurementDispatchWorker";

const job: ProcurementDispatchJob = {
  idempotencyKey: "rfq:1:dispatch:v1", dispatchId: "dispatch-1", ownerId: "owner-1",
  projectId: "project-1", requestedBy: "buyer-1", requestedAt: "2026-12-19T10:00:00.000Z",
  route: { supplierId: "supplier-1", routeId: "route-1", channel: "supplier_portal",
    verifiedAt: "2026-12-18T10:00:00.000Z", validUntil: null, active: true,
    providerConfigRef: "supplier-portal:route-1" },
  rfqSnapshot: {
    id: "rfq-1", ownerId: "owner-1", projectId: "project-1", supplierId: "supplier-1",
    currency: "EUR", status: "draft", createdAt: "2026-12-19T09:00:00.000Z",
    createdBy: "buyer-1", sentAt: null, notes: "", lines: [{
      id: "line-1", requirementId: "req-1", elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
      productId: "product-1", offerId: "offer-1", supplierId: "supplier-1",
      quantity: 2, unit: "m3", unitPriceMinor: 10000, currency: "EUR",
    }],
  },
  state: "queued", attempt: 1, availableAt: "2026-12-19T10:00:00.000Z",
  leaseToken: null, leaseExpiresAt: null, providerMessageId: null,
  deliveredAt: null, lastErrorCode: null,
};
const setup = (delivery: ProcurementDeliveryProvider["deliver"]) => {
  const calls: string[] = [];
  const failureTimes: string[] = [];
  const repository: ProcurementDispatchWorkerRepository = {
    async claimDue(input) {
      calls.push("claim");
      return { ...job, state: "processing", leaseToken: input.leaseToken, leaseExpiresAt: input.leaseExpiresAt };
    },
    async renewLease() {
      calls.push("renew");
      return true;
    },
    async markDelivered(input) {
      calls.push("delivered");
      return { ...job, state: "delivered", providerMessageId: input.receipt.providerMessageId,
        deliveredAt: input.processedAt, leaseToken: null, leaseExpiresAt: null };
    },
    async markDeliveryUnknown(input) {
      calls.push("delivery_unknown");
      failureTimes.push(input.failedAt);
      return { ...job, state: "delivery_unknown", lastErrorCode: input.errorCode, leaseToken: null, leaseExpiresAt: null };
    },
    async markFailed(input) {
      calls.push(input.retryable ? "retryable_failed" : "permanent_failed");
      failureTimes.push(input.failedAt);
      return { ...job, state: input.retryable ? "retryable_failed" : "permanent_failed",
        lastErrorCode: input.errorCode, leaseToken: null, leaseExpiresAt: null };
    },
  };
  return {
    calls, failureTimes, repository,
    providers: [{ channel: "supplier_portal" as const, deliver: delivery }],
  };
};

describe("processProcurementDispatchJob", () => {
  it("validates the lease renewal interval before claiming a job", async () => {
    const { calls, repository, providers } = setup(async () => ({
      ok: false, retryable: true, errorCode: "UNEXPECTED",
    }));
    await expect(processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      leaseRenewalIntervalMs: 30000, nextRetryAt: () => null,
    }, { jobs: repository, providers })).rejects.toThrow("shorter than the lease");
    expect(calls).toEqual([]);
  });

  it("delivers with stable idempotency and records the provider receipt", async () => {
    const { calls, repository, providers } = setup(async (request) => {
      expect(request.idempotencyKey).toBe(job.idempotencyKey);
      expect(request.providerConfigRef).toBe(job.route.providerConfigRef);
      expect(request.rfqSnapshot).toEqual(job.rfqSnapshot);
      return { ok: true, receipt: {
        providerMessageId: "provider-msg-9", acceptedAt: "2026-12-19T10:00:02.000Z",
        channel: "supplier_portal",
      } };
    });
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      currentTime: () => new Date("2026-12-19T10:00:02.000Z"),
      nextRetryAt: () => "2026-12-19T10:01:00.000Z",
    }, { jobs: repository, providers });
    expect(result?.state).toBe("delivered");
    expect(calls).toEqual(["claim", "delivered"]);
  });

  it("renews the lease while a slow provider call is in progress", async () => {
    const { calls, repository } = setup(async () => {
      await new Promise((resolve) => setTimeout(resolve, 140));
      return { ok: false, retryable: true, errorCode: "SLOW_PROVIDER" };
    });
    let clock = Date.parse("2026-12-19T10:00:01.000Z");
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30_000,
      leaseRenewalIntervalMs: 100, currentTime: () => new Date(clock += 1_000),
      nextRetryAt: () => "2026-12-19T10:01:00.000Z",
    }, { jobs: repository, providers: [{ channel: "supplier_portal", deliver: async () => {
      await new Promise((resolve) => setTimeout(resolve, 140));
      return { ok: false, retryable: true, errorCode: "SLOW_PROVIDER" };
    } }] });
    expect(result?.state).toBe("delivery_unknown");
    expect(calls).toContain("renew");
  });

  it("does not persist a provider result after lease renewal is rejected", async () => {
    const { calls, repository } = setup(async () => ({
      ok: true, receipt: { providerMessageId: "late-receipt",
        acceptedAt: "2026-12-19T10:00:02.000Z", channel: "supplier_portal" },
    }));
    repository.renewLease = async () => false;
    const providers: ProcurementDeliveryProvider[] = [{
      channel: "supplier_portal",
      async deliver({ signal }) {
        await new Promise<void>((resolve) => {
          if (signal?.aborted) return resolve();
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        return { ok: true, receipt: { providerMessageId: "late-receipt",
          acceptedAt: "2026-12-19T10:00:02.000Z", channel: "supplier_portal" } };
      },
    }];
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30_000,
      leaseRenewalIntervalMs: 100, nextRetryAt: () => null,
    }, { jobs: repository, providers });
    expect(result).toBeNull();
    expect(calls).not.toContain("delivered");
  });


  it("cancels a non-cooperative provider on worker shutdown and records a retry", async () => {
    const { calls, repository, providers } = setup(async () =>
      new Promise(() => undefined));
    const shutdown = new AbortController();
    const processing = processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      currentTime: () => new Date("2026-12-19T10:00:02.000Z"),
      nextRetryAt: () => "2026-12-19T10:00:07.000Z",
      signal: shutdown.signal,
    }, { jobs: repository, providers });
    await new Promise((resolve) => setTimeout(resolve, 0));
    shutdown.abort();
    const result = await processing;
    expect(result?.state).toBe("delivery_unknown");
    expect(calls).toEqual(["claim", "delivery_unknown"]);
  });

  it("does not call a provider when the queued route does not match the RFQ supplier", async () => {
    const { calls, repository, providers } = setup(async () => {
      throw new Error("Provider must not be called");
    });
    const mismatchedRepository: ProcurementDispatchWorkerRepository = {
      ...repository,
      async claimDue(input) {
        const claimed = await repository.claimDue(input);
        return claimed ? { ...claimed, route: { ...claimed.route, supplierId: "other-supplier" } } : null;
      },
    };
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      nextRetryAt: () => null,
    }, { jobs: mismatchedRepository, providers });
    expect(result?.state).toBe("permanent_failed");
    expect(calls).toEqual(["claim", "permanent_failed"]);
  });

  it("quarantines ambiguous retryable provider failures instead of blindly resending", async () => {
    const { calls, repository, providers } = setup(async () => ({
      ok: false, retryable: true, errorCode: "RATE_LIMITED",
    }));
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      currentTime: () => new Date("2026-12-19T10:00:02.000Z"),
      nextRetryAt: () => "2026-12-19T10:01:00.000Z",
    }, { jobs: repository, providers });
    expect(result?.state).toBe("delivery_unknown");
    expect(calls).toEqual(["claim", "delivery_unknown"]);
  });

  it("does not retry permanent provider failures", async () => {
    const { calls, repository, providers } = setup(async () => ({
      ok: false, retryable: false, errorCode: "SUPPLIER_REJECTED",
    }));
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      nextRetryAt: () => null,
    }, { jobs: repository, providers });
    expect(result?.state).toBe("permanent_failed");
    expect(calls).toEqual(["claim", "permanent_failed"]);
  });

  it("fails closed on a malformed provider receipt using completion time", async () => {
    const { calls, failureTimes, repository, providers } = setup(async () => ({
      ok: true, receipt: { providerMessageId: "", acceptedAt: "invalid", channel: "supplier_portal" },
    }));
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      currentTime: () => new Date("2026-12-19T10:00:03.000Z"),
      nextRetryAt: () => "2026-12-19T10:01:00.000Z",
    }, { jobs: repository, providers });
    expect(result?.state).toBe("permanent_failed");
    expect(calls).toEqual(["claim", "permanent_failed"]);
    expect(failureTimes).toEqual(["2026-12-19T10:00:03.000Z"]);
  });


  it("rejects a provider receipt timestamp later than local delivery completion", async () => {
    const { calls, failureTimes, repository, providers } = setup(async () => ({
      ok: true, receipt: { providerMessageId: "future-receipt",
        acceptedAt: "2026-12-19T10:00:05.000Z", channel: "supplier_portal" },
    }));
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      currentTime: () => new Date("2026-12-19T10:00:03.000Z"),
      nextRetryAt: () => "2026-12-19T10:01:00.000Z",
    }, { jobs: repository, providers });
    expect(result?.state).toBe("permanent_failed");
    expect(result?.lastErrorCode).toBe("INVALID_PROVIDER_RECEIPT");
    expect(calls).toEqual(["claim", "permanent_failed"]);
    expect(failureTimes).toEqual(["2026-12-19T10:00:03.000Z"]);
  });

  it("fails closed when a provider returns a malformed runtime response", async () => {
    const { calls, failureTimes, repository, providers } = setup(async () =>
      null as unknown as Awaited<ReturnType<ProcurementDeliveryProvider["deliver"]>>);
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      currentTime: () => new Date("2026-12-19T10:00:04.000Z"),
      nextRetryAt: () => null,
    }, { jobs: repository, providers });
    expect(result?.state).toBe("permanent_failed");
    expect(result?.lastErrorCode).toBe("INVALID_PROVIDER_RESPONSE");
    expect(calls).toEqual(["claim", "permanent_failed"]);
    expect(failureTimes).toEqual(["2026-12-19T10:00:04.000Z"]);
  });

  it("does not calculate an automatic retry time for an ambiguous transport timeout", async () => {
    const { calls, repository, providers } = setup(async () => ({
      ok: false, retryable: true, errorCode: "TIMEOUT",
    }));
    const result = await processProcurementDispatchJob({
      now: "2026-12-19T10:00:01.000Z", leaseToken: "lease-1", leaseDurationMs: 30000,
      nextRetryAt: () => { throw new Error("ambiguous delivery must not be retried automatically"); },
    }, { jobs: repository, providers });
    expect(result?.state).toBe("delivery_unknown");
    expect(calls).toEqual(["claim", "delivery_unknown"]);
  });
});
