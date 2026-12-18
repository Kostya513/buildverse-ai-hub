import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import { assertValidProductSpecificationSnapshot } from "@/domain/market/CatalogueSnapshot";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import type { ConstructionProduct, MarketOffer } from "@/domain/market/ConstructionMarket";
import { matchMarketOffer, type MarketMatch } from "@/domain/market/MarketMatching";
import { createRfqDraft } from "@/application/market/CreateRfqDraft";

export interface CreateRfqFromApprovedAssignmentsInput {
  id: string;
  assignmentIds: readonly string[];
  ownerId: string;
  projectId: string;
  region: string;
  currency: string;
  createdBy: string;
  createdAt: string;
  notes?: string;
  createLineId?: () => string;
}

export interface CreateRfqFromApprovedAssignmentsDependencies {
  assignments: BimProductAssignmentRepository;
  catalogue: ProductCatalogueSnapshotRepository;
  market: ConstructionMarketRepository;
  requests: ProcurementRequestRepository;
  now?: () => string;
}

const sameProductSpecification = (
  left: ConstructionProduct,
  right: ConstructionProduct,
): boolean => left.id === right.id &&
  left.manufacturer === right.manufacturer &&
  left.name === right.name &&
  left.sku === right.sku &&
  left.category === right.category &&
  left.description === right.description &&
  left.declaredUnit === right.declaredUnit &&
  JSON.stringify(left.technicalAttributes) === JSON.stringify(right.technicalAttributes) &&
  JSON.stringify(left.certificates) === JSON.stringify(right.certificates);

const sameApprovedCommercialTerms = (
  assignment: BimProductAssignment,
  offer: MarketOffer,
): boolean => offer.id === assignment.marketOfferId &&
  offer.productId === assignment.productId &&
  offer.supplierId === assignment.supplierId &&
  offer.priceMinor === assignment.unitPriceMinor &&
  offer.currency === assignment.currency &&
  offer.unit.trim().toLocaleLowerCase() === assignment.unit.trim().toLocaleLowerCase() &&
  offer.taxRatePercent === assignment.taxRatePercent &&
  offer.taxIncluded === assignment.taxIncluded &&
  offer.validUntil === assignment.offerValidUntil &&
  Date.parse(offer.observedAt) >= Date.parse(assignment.offerObservedAt);

/**
 * Creates an unsent RFQ only from approved BIM assignments. It rechecks the
 * exact catalogue snapshot, evidence, supplier and commercial offer at draft
 * time; changed/expired terms require a new proposal and approval.
 */
export const createRfqDraftFromApprovedAssignments = async (
  input: CreateRfqFromApprovedAssignmentsInput,
  dependencies: CreateRfqFromApprovedAssignmentsDependencies,
): Promise<ProcurementRequest> => {
  if (!input.id.trim() || !input.ownerId.trim() || !input.projectId.trim() ||
      !input.region.trim() || !input.currency.trim() || !input.createdBy.trim()) {
    throw new Error("RFQ identity, owner, project, region, currency and creator are required");
  }
  if (input.assignmentIds.length === 0) throw new Error("At least one approved BIM assignment is required");
  if (new Set(input.assignmentIds).size !== input.assignmentIds.length) {
    throw new Error("Duplicate assignment IDs are not allowed in an RFQ");
  }
  const now = (dependencies.now ?? (() => new Date().toISOString()))();
  if (Number.isNaN(Date.parse(now)) || Number.isNaN(Date.parse(input.createdAt))) {
    throw new Error("RFQ validation and creation timestamps must be valid");
  }
  if (Date.parse(input.createdAt) > Date.parse(now)) {
    throw new Error("RFQ creation timestamp cannot be in the future");
  }

  const assignments = await Promise.all(input.assignmentIds.map((id) =>
    dependencies.assignments.getById(input.ownerId, input.projectId, id)
  ));
  if (assignments.some((assignment) => !assignment)) {
    throw new Error("One or more BIM assignments were not found in this owner/project scope");
  }
  const approved = assignments as BimProductAssignment[];
  if (approved.some((assignment) => assignment.status !== "approved")) {
    throw new Error("Only approved BIM product assignments can enter an RFQ");
  }
  const modelRevisionIds = new Set(approved.map((assignment) => assignment.modelRevisionId));
  if (modelRevisionIds.size !== 1) {
    throw new Error("An RFQ cannot mix BIM model revisions");
  }
  const requirementIds = new Set(approved.map((assignment) => assignment.requirementId));
  if (requirementIds.size !== approved.length) {
    throw new Error("Only one approved product assignment per BIM requirement may enter an RFQ");
  }

  const modelRevisionId = approved[0].modelRevisionId;
  const requirements = await dependencies.market.listRequirements(
    input.ownerId, input.projectId, modelRevisionId
  );
  const suppliers = await dependencies.market.listSuppliers(input.region);
  const selectedMatches: MarketMatch[] = [];

  for (const assignment of approved) {
    const requirement = requirements.find((item) =>
      item.id === assignment.requirementId &&
      item.ownerId === input.ownerId &&
      item.projectId === input.projectId &&
      item.modelRevisionId === assignment.modelRevisionId &&
      item.elementGlobalId === assignment.elementGlobalId &&
      item.status === "approved"
    );
    if (!requirement) {
      throw new Error("Approved BIM requirement for an assignment is missing or has changed");
    }
    if (requirement.quantity !== assignment.quantity ||
        requirement.unit.trim().toLocaleLowerCase() !== assignment.unit.trim().toLocaleLowerCase()) {
      throw new Error("BIM requirement quantity or unit changed after product approval");
    }

    const snapshot = await dependencies.catalogue.getById(assignment.specificationSnapshotId);
    if (!snapshot) throw new Error("The approved catalogue snapshot is no longer available");
    assertValidProductSpecificationSnapshot(snapshot);
    if (snapshot.productId !== assignment.productId ||
        snapshot.catalogueVersion !== assignment.catalogueVersion) {
      throw new Error("Approved catalogue snapshot identity/version does not match the assignment");
    }
    if (Date.parse(snapshot.capturedAt) > Date.parse(now)) {
      throw new Error("Catalogue snapshot cannot be from the future");
    }
    const currentDatasheet = snapshot.evidence.some((document) =>
      document.kind === "technical_datasheet" &&
      document.status === "verified" &&
      document.verifiedAt !== null &&
      Date.parse(document.verifiedAt) <= Date.parse(now) &&
      (document.validUntil === null || Date.parse(document.validUntil) >= Date.parse(now))
    );
    if (!currentDatasheet) {
      throw new Error("Current verified technical evidence is required before RFQ creation");
    }

    const product = await dependencies.market.getProduct(assignment.productId);
    if (!product || !sameProductSpecification(product, snapshot.product)) {
      throw new Error("Current market product differs from the approved catalogue specification");
    }
    const offer = (await dependencies.market.listOffers(assignment.productId, input.region))
      .find((candidate) => candidate.id === assignment.marketOfferId);
    if (!offer) throw new Error("The exact approved market offer is no longer available");
    if (!sameApprovedCommercialTerms(assignment, offer)) {
      throw new Error("Approved offer terms changed; a new BIM product approval is required");
    }
    if (offer.currency !== input.currency || offer.availability !== "in_stock" ||
        offer.validUntil === null || Date.parse(offer.validUntil) < Date.parse(now)) {
      throw new Error("Approved offer is no longer current, in stock or in the requested currency");
    }
    const supplier = suppliers.find((candidate) => candidate.id === assignment.supplierId);
    if (!supplier || supplier.verificationStatus !== "verified") {
      throw new Error("Approved RFQ supplier is missing or no longer verified");
    }

    const match = matchMarketOffer(requirement, product, offer, supplier, {
      region: input.region,
      currency: input.currency,
      now,
    });
    if (match.status !== "compatible" || match.blockers.length || match.missingAttributes.length) {
      throw new Error("Current product/offer match is no longer fully compatible");
    }
    selectedMatches.push(match);
  }

  const generatedDraft = createRfqDraft({
    requirements: approved.map((assignment) =>
      requirements.find((item) => item.id === assignment.requirementId)!
    ),
    matches: selectedMatches,
    ownerId: input.ownerId,
    projectId: input.projectId,
    createdBy: input.createdBy,
    createdAt: input.createdAt,
    notes: input.notes,
    createId: input.createLineId ?? (() => crypto.randomUUID()),
  });
  const draft: ProcurementRequest = { ...generatedDraft, id: input.id };
  return dependencies.requests.createDraft(draft);
};
