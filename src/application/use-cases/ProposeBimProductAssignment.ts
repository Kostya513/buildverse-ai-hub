import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import {
  createProposedBimProductAssignment,
  type BimProductAssignment,
} from "@/domain/bim/BimProductAssignment";
import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";
import type { MarketMatch } from "@/domain/market/MarketMatching";

export interface ProposeBimProductAssignmentInput {
  id: string;
  requirement: BimMaterialRequirement;
  match: MarketMatch;
  proposedBy: string;
  createdAt: string;
}

export interface ProposeBimProductAssignmentDependencies {
  catalogue: ProductCatalogueSnapshotRepository;
  assignments: BimProductAssignmentRepository;
  now?: () => string;
}

const sameProductSpecification = (
  left: MarketMatch["product"],
  right: MarketMatch["product"],
): boolean => left.id === right.id &&
  left.manufacturer === right.manufacturer &&
  left.name === right.name &&
  left.sku === right.sku &&
  left.category === right.category &&
  left.description === right.description &&
  left.declaredUnit === right.declaredUnit &&
  JSON.stringify(left.technicalAttributes) === JSON.stringify(right.technicalAttributes) &&
  JSON.stringify(left.certificates) === JSON.stringify(right.certificates);

const hasCurrentVerifiedTechnicalDatasheet = (
  snapshot: Awaited<ReturnType<ProductCatalogueSnapshotRepository["getLatestForProduct"]>>,
  now: string,
): boolean => Boolean(snapshot?.evidence.some((document) =>
  document.kind === "technical_datasheet" &&
  document.status === "verified" &&
  document.verifiedAt !== null &&
  Date.parse(document.verifiedAt) <= Date.parse(now) &&
  (document.validUntil === null || Date.parse(document.validUntil) >= Date.parse(now))
));

/** Resolves catalogue provenance server-side before creating an immutable BIM assignment proposal. */
export const proposeBimProductAssignment = async (
  input: ProposeBimProductAssignmentInput,
  dependencies: ProposeBimProductAssignmentDependencies,
): Promise<BimProductAssignment> => {
  if (input.requirement.status !== "approved") {
    throw new Error("Only approved BIM requirements can receive product assignment proposals");
  }
  if (input.match.status !== "compatible") {
    throw new Error("Only fully compatible market matches can receive product assignment proposals");
  }
  const now = (dependencies.now ?? (() => new Date().toISOString()))();
  if (Number.isNaN(Date.parse(now))) throw new Error("Catalogue validation time is invalid");

  const snapshot = await dependencies.catalogue.getLatestForProduct(input.match.product.id);
  if (!snapshot) throw new Error("No trusted catalogue snapshot exists for the selected product");
  if (Date.parse(snapshot.capturedAt) > Date.parse(now)) {
    throw new Error("Catalogue snapshot cannot be from the future");
  }
  if (!sameProductSpecification(input.match.product, snapshot.product)) {
    throw new Error("Market match product does not match the trusted catalogue snapshot");
  }
  if (!hasCurrentVerifiedTechnicalDatasheet(snapshot, now)) {
    throw new Error("A current verified technical datasheet is required for BIM assignment");
  }

  const assignment = createProposedBimProductAssignment({
    id: input.id,
    requirement: input.requirement,
    match: input.match,
    catalogueVersion: snapshot.catalogueVersion,
    specificationSnapshotId: snapshot.id,
    proposedBy: input.proposedBy,
    createdAt: input.createdAt,
  });
  return dependencies.assignments.create(assignment);
};
