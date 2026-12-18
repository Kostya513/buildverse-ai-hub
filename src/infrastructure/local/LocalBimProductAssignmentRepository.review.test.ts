// @vitest-environment node
import { describe, expect, it } from "vitest";
import { LocalBimProductAssignmentRepository } from "./LocalBimProductAssignmentRepository";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { BimProductAssignmentAuditEvent } from "@/application/ports/BimProductAssignmentReviewRepository";

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  seed(key: string, value: unknown): void { this.values.set(key, JSON.stringify(value)); }
  read(key: string): unknown { return JSON.parse(this.values.get(key) ?? "null"); }
}
const proposed: BimProductAssignment = {
  id: "assignment-1", ownerId: "owner-1", projectId: "project-1",
  modelRevisionId: "revision-1", elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
  requirementId: "requirement-1", productId: "product-1", catalogueVersion: "catalogue-v1",
  specificationSnapshotId: "snapshot-1", marketOfferId: "offer-1", supplierId: "supplier-1",
  offerObservedAt: "2026-12-18T10:00:00.000Z", offerValidUntil: "2026-12-31T23:59:59.000Z",
  unitPriceMinor: 1250, currency: "EUR", taxRatePercent: 19, taxIncluded: false,
  quantity: 10, unit: "m2", status: "proposed", proposedBy: "designer-1",
  createdAt: "2026-12-18T12:00:00.000Z",
};
const approved = (): BimProductAssignment => ({
  ...proposed, status: "approved", approvedBy: "reviewer-1",
  approvedAt: "2026-12-19T10:00:00.000Z",
});
const audit = (): BimProductAssignmentAuditEvent => ({
  id: "audit-1", ownerId: "owner-1", projectId: "project-1",
  assignmentId: "assignment-1", actorId: "reviewer-1", decision: "approved",
  reason: null, occurredAt: "2026-12-19T10:00:00.000Z",
  previousStatus: "proposed", resultingStatus: "approved",
});
const key = "test:assignments";

describe("LocalBimProductAssignmentRepository review transaction", () => {
  it("writes assignment transition and audit event in the same persisted state", async () => {
    const storage = new MemoryStorage();
    const repository = new LocalBimProductAssignmentRepository({ storage, storageKey: key });
    await repository.create(proposed);
    await repository.commitDecision({ assignment: approved(), expectedStatus: "proposed", auditEvent: audit() });

    const reopened = new LocalBimProductAssignmentRepository({ storage, storageKey: key });
    expect(await reopened.getById("owner-1", "project-1", "assignment-1")).toEqual(approved());
    expect(await reopened.listAuditEvents("owner-1", "project-1", "assignment-1")).toEqual([audit()]);
    expect(storage.read(key)).toMatchObject({ assignments: [approved()], auditEvents: [audit()] });
  });

  it("rejects a stale second decision and leaves the original audit trail unchanged", async () => {
    const storage = new MemoryStorage();
    const repository = new LocalBimProductAssignmentRepository({ storage, storageKey: key });
    await repository.create(proposed);
    await repository.commitDecision({ assignment: approved(), expectedStatus: "proposed", auditEvent: audit() });

    await expect(repository.commitDecision({
      assignment: { ...proposed, status: "rejected", rejectionReason: "No certificate" },
      expectedStatus: "proposed",
      auditEvent: { ...audit(), id: "audit-2", decision: "rejected", resultingStatus: "rejected", reason: "No certificate" },
    })).rejects.toThrow("concurrent review");
    expect(await repository.listAuditEvents("owner-1", "project-1", "assignment-1")).toEqual([audit()]);
  });

  it("rejects mismatched audit identity and duplicate audit IDs without partial writes", async () => {
    const storage = new MemoryStorage();
    const repository = new LocalBimProductAssignmentRepository({ storage, storageKey: key });
    await repository.create(proposed);
    await expect(repository.commitDecision({
      assignment: approved(), expectedStatus: "proposed",
      auditEvent: { ...audit(), assignmentId: "another-assignment" },
    })).rejects.toThrow("same transition");
    await repository.commitDecision({ assignment: approved(), expectedStatus: "proposed", auditEvent: audit() });
    await expect(repository.commitDecision({
      assignment: approved(), expectedStatus: "proposed", auditEvent: audit(),
    })).rejects.toThrow("changed");
    expect(await repository.listAuditEvents("owner-1", "project-1", "assignment-1")).toHaveLength(1);
  });

  it("reads legacy assignment-only storage and upgrades it on the next write", async () => {
    const storage = new MemoryStorage();
    storage.seed(key, { assignments: [proposed] });
    const repository = new LocalBimProductAssignmentRepository({ storage, storageKey: key });
    expect(await repository.getById("owner-1", "project-1", "assignment-1")).toEqual(proposed);
    await repository.commitDecision({ assignment: approved(), expectedStatus: "proposed", auditEvent: audit() });
    expect(storage.read(key)).toMatchObject({ assignments: [approved()], auditEvents: [audit()] });
  });
});
