// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { BuyerVerificationProviderEventReconciler, BuyerVerificationReconciliationJob, BuyerVerificationReconciliationQueue } from "@/application/ports/BuyerVerificationProviderEventInbox";
import { startBuyerVerificationReconciliationWorker } from "./BuyerVerificationReconciliationWorkerService";

const job = (overrides: Partial<BuyerVerificationReconciliationJob> = {}): BuyerVerificationReconciliationJob => ({
  eventRecordId: "provider-event-123",
  providerId: "registry-eu",
  providerIdentity: "trusted-registry-eu",
  attemptCount: 1,
  eventState: "received",
  leaseToken: "lease-1",
  ...overrides,
});
const queue = (): BuyerVerificationReconciliationQueue => ({
  claimDue: vi.fn(async (): Promise<BuyerVerificationReconciliationJob | null> => null),
  reschedule: vi.fn(async () => true),
  finish: vi.fn(async () => true),
});
const reconciler = (result: Awaited<ReturnType<BuyerVerificationProviderEventReconciler["reconcile"]>> = {
  status: "processed", verificationId: "verification-1", replayed: false,
}): BuyerVerificationProviderEventReconciler => ({
  reconcile: vi.fn(async () => result),
});
const providers = { "registry-eu": { providerIdentity: "trusted-registry-eu" } };
const fixedNow = () => new Date("2027-01-01T10:00:00.000Z");
const waitForClaim = async (target: ReturnType<typeof queue>) =>
  vi.waitFor(() => expect(target.claimDue).toHaveBeenCalled());

describe("startBuyerVerificationReconciliationWorker", () => {
  it("reconciles with the trusted provider and finishes the job using a stable verification id", async () => {
    const jobs = queue();
    vi.mocked(jobs.claimDue).mockResolvedValueOnce(job());
    const verifier = reconciler();
    const worker = startBuyerVerificationReconciliationWorker({
      queue: jobs, reconciler: verifier, providers, now: fixedNow,
      createLeaseToken: () => "worker-lease", pollIntervalMs: 100,
    });
    await vi.waitFor(() => expect(jobs.finish).toHaveBeenCalled());
    const stableId = "bvprov-" + createHash("sha256").update("provider-event-123").digest("hex").slice(0, 40);
    expect(verifier.reconcile).toHaveBeenCalledWith({
      eventRecordId: "provider-event-123", providerId: "registry-eu",
      providerIdentity: "trusted-registry-eu", verificationId: stableId,
      processedAt: "2027-01-01T10:00:00.000Z",
    });
    expect(jobs.finish).toHaveBeenCalledWith(expect.objectContaining({
      eventRecordId: "provider-event-123", leaseToken: "worker-lease", state: "completed",
    }));
    await worker.close();
  });

  it("schedules pending independent review for a later retry instead of busy looping", async () => {
    const jobs = queue();
    vi.mocked(jobs.claimDue).mockResolvedValueOnce(job({ attemptCount: 3 }));
    const verifier = reconciler({ status: "pending_review" });
    const worker = startBuyerVerificationReconciliationWorker({
      queue: jobs, reconciler: verifier, providers, now: fixedNow,
      createLeaseToken: () => "review-lease", pollIntervalMs: 100,
    });
    await vi.waitFor(() => expect(jobs.reschedule).toHaveBeenCalled());
    expect(jobs.reschedule).toHaveBeenCalledWith(expect.objectContaining({
      eventRecordId: "provider-event-123", leaseToken: "review-lease",
      errorCode: "awaiting_independent_review", availableAt: "2027-01-01T10:00:04.000Z",
    }));
    expect(jobs.finish).not.toHaveBeenCalled();
    await worker.close();
  });

  it("quarantines rejected provider evidence", async () => {
    const jobs = queue();
    vi.mocked(jobs.claimDue).mockResolvedValueOnce(job());
    const verifier = reconciler({ status: "quarantined", reason: "reviewed_evidence_mismatch" });
    const worker = startBuyerVerificationReconciliationWorker({
      queue: jobs, reconciler: verifier, providers, now: fixedNow, pollIntervalMs: 100,
    });
    await vi.waitFor(() => expect(jobs.finish).toHaveBeenCalled());
    expect(jobs.finish).toHaveBeenCalledWith(expect.objectContaining({
      state: "quarantined", errorCode: "reviewed_evidence_mismatch",
    }));
    await worker.close();
  });

  it("does not reconcile when the event provider identity is not in trusted configuration", async () => {
    const jobs = queue();
    vi.mocked(jobs.claimDue).mockResolvedValueOnce(job({ providerIdentity: "untrusted-identity" }));
    const verifier = reconciler();
    const worker = startBuyerVerificationReconciliationWorker({
      queue: jobs, reconciler: verifier, providers, now: fixedNow, pollIntervalMs: 100,
    });
    await vi.waitFor(() => expect(jobs.reschedule).toHaveBeenCalled());
    expect(verifier.reconcile).not.toHaveBeenCalled();
    expect(jobs.reschedule).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "trusted_provider_configuration_unavailable",
    }));
    await worker.close();
  });

  it("reschedules transient reconciliation errors with bounded backoff", async () => {
    const jobs = queue();
    vi.mocked(jobs.claimDue).mockResolvedValueOnce(job({ attemptCount: 2 }));
    const verifier: BuyerVerificationProviderEventReconciler = {
      reconcile: vi.fn(async () => { throw new Error("temporary database failure"); }),
    };
    const errors: unknown[] = [];
    const worker = startBuyerVerificationReconciliationWorker({
      queue: jobs, reconciler: verifier, providers, now: fixedNow,
      pollIntervalMs: 100, maxRetryDelayMs: 5000, onError: (error) => errors.push(error),
    });
    await vi.waitFor(() => expect(jobs.reschedule).toHaveBeenCalled());
    expect(jobs.reschedule).toHaveBeenCalledWith(expect.objectContaining({
      errorCode: "reconciliation_attempt_failed", availableAt: "2027-01-01T10:00:02.000Z",
    }));
    expect(errors).toHaveLength(1);
    await worker.close();
  });

  it("finishes already processed and quarantined inbox events without calling the provider", async () => {
    const jobs = queue();
    vi.mocked(jobs.claimDue)
      .mockResolvedValueOnce(job({ eventState: "processed" }))
      .mockResolvedValueOnce(job({ eventState: "quarantined" }));
    const verifier = reconciler();
    const worker = startBuyerVerificationReconciliationWorker({
      queue: jobs, reconciler: verifier, providers, now: fixedNow, pollIntervalMs: 100,
    });
    await vi.waitFor(() => expect(jobs.finish).toHaveBeenCalledTimes(2));
    expect(jobs.finish).toHaveBeenNthCalledWith(1, expect.objectContaining({ state: "completed" }));
    expect(jobs.finish).toHaveBeenNthCalledWith(2, expect.objectContaining({ state: "quarantined" }));
    expect(verifier.reconcile).not.toHaveBeenCalled();
    await worker.close();
  });

  it("gracefully closes after an in-flight reconciliation and does not claim another job", async () => {
    const jobs = queue();
    vi.mocked(jobs.claimDue)
      .mockResolvedValueOnce(job())
      .mockResolvedValue(null);
    let releaseReconciliation!: () => void;
    const reconciliationGate = new Promise<void>((resolve) => {
      releaseReconciliation = resolve;
    });
    const verifier: BuyerVerificationProviderEventReconciler = {
      reconcile: vi.fn(async () => {
        await reconciliationGate;
        return { status: "processed" as const, verificationId: "verification-1", replayed: false };
      }),
    };
    const worker = startBuyerVerificationReconciliationWorker({
      queue: jobs, reconciler: verifier, providers, now: fixedNow,
      pollIntervalMs: 100,
    });
    await vi.waitFor(() => expect(verifier.reconcile).toHaveBeenCalledOnce());
    let closed = false;
    const closing = worker.close().then(() => { closed = true; });
    await Promise.resolve();
    expect(closed).toBe(false);
    releaseReconciliation();
    await closing;
    expect(closed).toBe(true);
    expect(jobs.finish).toHaveBeenCalledWith(expect.objectContaining({
      eventRecordId: "provider-event-123", state: "completed",
    }));
    expect(jobs.claimDue).toHaveBeenCalledOnce();
  });

  it("validates operational timing limits before starting", () => {
    expect(() => startBuyerVerificationReconciliationWorker({
      queue: queue(), reconciler: reconciler(), providers, leaseDurationMs: 100,
    })).toThrow("at least five seconds");
  });
});
