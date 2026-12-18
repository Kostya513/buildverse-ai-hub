import { isValidIfcGlobalId } from "@/domain/bim/BimModel";
import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";
import type { MarketMatch } from "@/domain/market/MarketMatching";

/** Versioned link from a BIM element to a real catalogue product and offer. */
export type BimProductAssignmentStatus = "proposed" | "approved" | "rejected";

export interface BimProductAssignment {
  id: string;
  ownerId: string;
  projectId: string;
  modelRevisionId: string;
  elementGlobalId: string;
  requirementId: string;
  productId: string;
  catalogueVersion: string;
  specificationSnapshotId: string;
  marketOfferId: string;
  supplierId: string;
  offerObservedAt: string;
  offerValidUntil: string | null;
  unitPriceMinor: number;
  currency: string;
  taxRatePercent: number | null;
  taxIncluded: boolean;
  quantity: number;
  unit: string;
  status: BimProductAssignmentStatus;
  proposedBy: string;
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
  rejectionReason?: string;
}

export interface CreateBimProductAssignmentInput {
  id: string;
  requirement: BimMaterialRequirement;
  match: MarketMatch;
  catalogueVersion: string;
  specificationSnapshotId: string;
  proposedBy: string;
  createdAt: string;
}

const isIsoTimestamp = (value: string): boolean =>
  !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);

/** Create a proposal only from an exact, fully compatible market match. */
export const createProposedBimProductAssignment = (
  input: CreateBimProductAssignmentInput,
): BimProductAssignment => {
  const { requirement, match } = input;
  if (match.requirementId !== requirement.id) {
    throw new Error("Market match belongs to a different BIM requirement");
  }
  if (match.status !== "compatible" || match.blockers.length > 0 || match.missingAttributes.length > 0) {
    throw new Error("Only fully compatible market matches can become BIM product assignment proposals");
  }
  if (match.offer.productId !== match.product.id || !match.supplier ||
      match.offer.supplierId !== match.supplier.id) {
    throw new Error("Market match product, offer and supplier identities do not agree");
  }
  if (!input.id.trim() || !input.catalogueVersion.trim() ||
      !input.specificationSnapshotId.trim() || !input.proposedBy.trim()) {
    throw new Error("Assignment, catalogue version, specification snapshot and proposer are required");
  }

  const assignment: BimProductAssignment = {
    id: input.id,
    ownerId: requirement.ownerId,
    projectId: requirement.projectId,
    modelRevisionId: requirement.modelRevisionId,
    elementGlobalId: requirement.elementGlobalId,
    requirementId: requirement.id,
    productId: match.product.id,
    catalogueVersion: input.catalogueVersion,
    specificationSnapshotId: input.specificationSnapshotId,
    marketOfferId: match.offer.id,
    supplierId: match.supplier.id,
    offerObservedAt: match.offer.observedAt,
    offerValidUntil: match.offer.validUntil,
    unitPriceMinor: match.offer.priceMinor,
    currency: match.offer.currency,
    taxRatePercent: match.offer.taxRatePercent,
    taxIncluded: match.offer.taxIncluded,
    quantity: requirement.quantity,
    unit: requirement.unit,
    status: "proposed",
    proposedBy: input.proposedBy,
    createdAt: input.createdAt,
  };
  assertValidBimProductAssignment(assignment);
  return assignment;
};

/** Validate identity, catalogue provenance, commercial snapshot and approval invariants. */
export const assertValidBimProductAssignment = (assignment: BimProductAssignment): void => {
  const requiredIds: Array<[string, string]> = [
    ["Assignment id", assignment.id],
    ["Owner id", assignment.ownerId],
    ["Project id", assignment.projectId],
    ["Model revision id", assignment.modelRevisionId],
    ["Requirement id", assignment.requirementId],
    ["Product id", assignment.productId],
    ["Catalogue version", assignment.catalogueVersion],
    ["Specification snapshot id", assignment.specificationSnapshotId],
    ["Market offer id", assignment.marketOfferId],
    ["Supplier id", assignment.supplierId],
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
  if (!Number.isSafeInteger(assignment.unitPriceMinor) || assignment.unitPriceMinor < 0) {
    throw new Error("Assignment unit price must be a non-negative safe integer");
  }
  if (!/^[A-Z]{3}$/.test(assignment.currency)) throw new Error("Assignment currency must be an ISO 4217 code");
  if (assignment.taxRatePercent !== null &&
      (!Number.isFinite(assignment.taxRatePercent) || assignment.taxRatePercent < 0 || assignment.taxRatePercent > 100)) {
    throw new Error("Assignment tax rate must be between 0 and 100");
  }
  if (!assignment.unit.trim()) throw new Error("Assignment unit is required");
  if (!isIsoTimestamp(assignment.createdAt) || !isIsoTimestamp(assignment.offerObservedAt)) {
    throw new Error("Assignment and offer timestamps must be ISO timestamps");
  }
  if (assignment.offerValidUntil !== null && !isIsoTimestamp(assignment.offerValidUntil)) {
    throw new Error("Assignment offer validity must be an ISO timestamp or null");
  }
  if (assignment.offerValidUntil && Date.parse(assignment.offerValidUntil) < Date.parse(assignment.offerObservedAt)) {
    throw new Error("Assignment offer validity cannot precede its observation timestamp");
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
