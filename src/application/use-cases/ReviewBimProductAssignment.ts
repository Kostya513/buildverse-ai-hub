import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type {
  BimAssignmentDecision,
  BimProductAssignmentAuditEvent,
  BimProductAssignmentReviewRepository,
} from "@/application/ports/BimProductAssignmentReviewRepository";
import {
  assertValidBimProductAssignment,
  type BimProductAssignment,
} from "@/domain/bim/BimProductAssignment";

export interface ReviewBimProductAssignmentInput {
  ownerId: string;
  projectId: string;
  assignmentId: string;
  actorId: string;
  decision: BimAssignmentDecision;
  reason?: string;
  occurredAt: string;
  auditEventId: string;
}

export interface BimProductAssignmentReviewAuthorization {
  canReview(input: {
    actorId: string;
    assignment: BimProductAssignment;
    decision: BimAssignmentDecision;
  }): Promise<boolean>;
}

export interface ReviewBimProductAssignmentDependencies {
  assignments: BimProductAssignmentRepository;
  reviews: BimProductAssignmentReviewRepository;
  authorization: BimProductAssignmentReviewAuthorization;
}

/**
 * Review is a permission-checked, one-way transition. The review repository
 * owns the atomic compare-and-set + audit append; callers cannot skip the audit.
 */
export const reviewBimProductAssignment = async (
  input: ReviewBimProductAssignmentInput,
  dependencies: ReviewBimProductAssignmentDependencies,
): Promise<{ assignment: BimProductAssignment; auditEvent: BimProductAssignmentAuditEvent }> => {
  if (!input.ownerId.trim() || !input.projectId.trim() || !input.assignmentId.trim() ||
      !input.actorId.trim() || !input.auditEventId.trim()) {
    throw new Error("Owner, project, assignment, actor and audit event IDs are required");
  }
  if (!Number.isFinite(Date.parse(input.occurredAt)) ||
      !/^\d{4}-\d{2}-\d{2}T/.test(input.occurredAt)) {
    throw new Error("Review timestamp must be an ISO timestamp");
  }
  if (input.decision === "rejected" && !input.reason?.trim()) {
    throw new Error("A rejection reason is required");
  }

  const current = await dependencies.assignments.getById(
    input.ownerId, input.projectId, input.assignmentId,
  );
  if (!current) throw new Error("BIM product assignment was not found in this project");
  if (current.status !== "proposed") {
    throw new Error("Only proposed BIM product assignments can be reviewed");
  }
  const allowed = await dependencies.authorization.canReview({
    actorId: input.actorId,
    assignment: current,
    decision: input.decision,
  });
  if (!allowed) throw new Error("Actor is not authorized to review this BIM product assignment");

  const assignment: BimProductAssignment = input.decision === "approved"
    ? {
        ...current,
        status: "approved",
        approvedBy: input.actorId,
        approvedAt: input.occurredAt,
      }
    : {
        ...current,
        status: "rejected",
        rejectionReason: input.reason!.trim(),
      };
  assertValidBimProductAssignment(assignment);

  const auditEvent: BimProductAssignmentAuditEvent = {
    id: input.auditEventId,
    ownerId: current.ownerId,
    projectId: current.projectId,
    assignmentId: current.id,
    actorId: input.actorId,
    decision: input.decision,
    reason: input.decision === "rejected" ? input.reason!.trim() : (input.reason?.trim() || null),
    occurredAt: input.occurredAt,
    previousStatus: "proposed",
    resultingStatus: input.decision,
  };
  const saved = await dependencies.reviews.commitDecision({
    assignment,
    expectedStatus: "proposed",
    auditEvent,
  });
  return { assignment: saved, auditEvent };
};
