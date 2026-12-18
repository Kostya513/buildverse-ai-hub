import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";

export type BimAssignmentDecision = "approved" | "rejected";

export interface BimProductAssignmentAuditEvent {
  id: string;
  ownerId: string;
  projectId: string;
  assignmentId: string;
  actorId: string;
  decision: BimAssignmentDecision;
  reason: string | null;
  occurredAt: string;
  previousStatus: "proposed";
  resultingStatus: BimAssignmentDecision;
}

/**
 * Atomic persistence boundary: implementations must compare expectedStatus and
 * persist both the changed assignment and its audit event in one transaction.
 */
export interface BimProductAssignmentReviewRepository {
  commitDecision(input: {
    assignment: BimProductAssignment;
    expectedStatus: "proposed";
    auditEvent: BimProductAssignmentAuditEvent;
  }): Promise<BimProductAssignment>;
  listAuditEvents(ownerId: string, projectId: string, assignmentId: string): Promise<BimProductAssignmentAuditEvent[]>;
}
