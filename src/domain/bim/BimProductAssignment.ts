import { isValidIfcGlobalId } from "@/domain/bim/BimModel";

/** Versioned link from a BIM element to a real catalogue product. */
export type BimProductAssignmentStatus = "proposed" | "approved" | "rejected";

export interface BimProductAssignment {
  id: string;
  ownerId: string;
  projectId: string;
  modelRevisionId: string;
  elementGlobalId: string;
  productId: string;
  catalogueVersion: string;
  specificationSnapshotId: string;
  quantity: number;
  unit: string;
  status: BimProductAssignmentStatus;
  proposedBy: string;
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectionReason?: string;
}

const isIsoTimestamp = (value: string): boolean =>
  !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);

/** Validate identity, catalogue provenance, quantity and approval-state invariants. */
export const assertValidBimProductAssignment = (assignment: BimProductAssignment): void => {
  const requiredIds: Array<[string, string]> = [
    ["Assignment id", assignment.id],
    ["Owner id", assignment.ownerId],
    ["Project id", assignment.projectId],
    ["Model revision id", assignment.modelRevisionId],
    ["Product id", assignment.productId],
    ["Catalogue version", assignment.catalogueVersion],
    ["Specification snapshot id", assignment.specificationSnapshotId],
    ["Proposed by", assignment.proposedBy],
  ];
  for (const [label, value] of requiredIds) {
    if (!value.trim()) throw new Error(`${label} is required`);
  }
  if (!isValidIfcGlobalId(assignment.elementGlobalId)) {
    throw new Error("Assignment must reference a valid IFC GlobalId");
  }
  if (!Number.isFinite(assignment.quantity) || assignment.quantity <= 0) {
    throw new Error("Assignment quantity must be a positive finite number");
  }
  if (!assignment.unit.trim()) throw new Error("Assignment unit is required");
  if (!isIsoTimestamp(assignment.createdAt)) {
    throw new Error("Assignment createdAt must be an ISO timestamp");
  }
  if (assignment.status === "approved") {
    if (!assignment.approvedBy?.trim() || !assignment.approvedAt || !isIsoTimestamp(assignment.approvedAt)) {
      throw new Error("Approved assignment requires approver and ISO approval timestamp");
    }
    if (assignment.rejectionReason) throw new Error("Approved assignment cannot contain a rejection reason");
  } else if (assignment.status === "proposed") {
    if (assignment.approvedBy || assignment.approvedAt || assignment.rejectionReason) {
      throw new Error("Proposed assignment cannot contain approval or rejection data");
    }
  } else if (assignment.status === "rejected") {
    if (!assignment.rejectionReason?.trim()) throw new Error("Rejected assignment requires a reason");
    if (assignment.approvedBy || assignment.approvedAt) {
      throw new Error("Rejected assignment cannot contain approval data");
    }
  }
};
