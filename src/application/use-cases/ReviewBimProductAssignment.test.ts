// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { BimProductAssignmentReviewRepository } from "@/application/ports/BimProductAssignmentReviewRepository";
import { reviewBimProductAssignment } from "./ReviewBimProductAssignment";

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
const input = (decision: "approved" | "rejected", overrides: Record<string, unknown> = {}) => ({
  ownerId: "owner-1", projectId: "project-1", assignmentId: "assignment-1",
  actorId: "reviewer-1", decision, occurredAt: "2026-12-19T10:00:00.000Z",
  auditEventId: "audit-1", ...(overrides as object),
});
const setup = (current = proposed, allowed = true) => {
  const assignments: BimProductAssignmentRepository = {
    create: vi.fn(), getById: vi.fn(async () => current),
    list: vi.fn(async () => [current]),
  };
  const reviews: BimProductAssignmentReviewRepository = {
    commitDecision: vi.fn(async ({ assignment }) => assignment),
    listAuditEvents: vi.fn(async () => []),
  };
  const authorization = { canReview: vi.fn(async () => allowed) };
  return { assignments, reviews, authorization, dependencies: { assignments, reviews, authorization } };
};

describe("reviewBimProductAssignment", () => {
  it("approves only after authorization and commits an audit event with the transition", async () => {
    const deps = setup();
    const result = await reviewBimProductAssignment(input("approved"), deps.dependencies);
    expect(result.assignment.status).toBe("approved");
    expect(result.assignment.approvedBy).toBe("reviewer-1");
    expect(result.assignment.approvedAt).toBe("2026-12-19T10:00:00.000Z");
    expect(result.auditEvent).toMatchObject({
      actorId: "reviewer-1", decision: "approved",
      previousStatus: "proposed", resultingStatus: "approved",
    });
    expect(deps.reviews.commitDecision).toHaveBeenCalledWith(expect.objectContaining({
      expectedStatus: "proposed", auditEvent: result.auditEvent,
    }));
  });

  it("requires a reason to reject", async () => {
    const deps = setup();
    await expect(reviewBimProductAssignment(input("rejected"), deps.dependencies))
      .rejects.toThrow("rejection reason");
    expect(deps.authorization.canReview).not.toHaveBeenCalled();
  });

  it("does not commit when the actor lacks permission", async () => {
    const deps = setup(proposed, false);
    await expect(reviewBimProductAssignment(input("approved"), deps.dependencies))
      .rejects.toThrow("not authorized");
    expect(deps.reviews.commitDecision).not.toHaveBeenCalled();
  });

  it("rejects missing and already-reviewed assignments", async () => {
    const missing = setup(null as unknown as BimProductAssignment);
    await expect(reviewBimProductAssignment(input("approved"), missing.dependencies))
      .rejects.toThrow("not found");
    const approved = setup({ ...proposed, status: "approved", approvedBy: "other", approvedAt: "2026-12-19T09:00:00.000Z" });
    await expect(reviewBimProductAssignment(input("approved"), approved.dependencies))
      .rejects.toThrow("Only proposed");
    expect(approved.reviews.commitDecision).not.toHaveBeenCalled();
  });

  it("persists rejection reason and prevents direct approval mutation", async () => {
    const deps = setup();
    const result = await reviewBimProductAssignment(input("rejected", { reason: "Certificate not accepted" }), deps.dependencies);
    expect(result.assignment.status).toBe("rejected");
    expect(result.assignment.rejectionReason).toBe("Certificate not accepted");
    expect(result.assignment.approvedBy).toBeUndefined();
    expect(result.auditEvent.reason).toBe("Certificate not accepted");
  });
});
