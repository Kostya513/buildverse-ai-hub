import type { BimMaterialRequirement } from "./ConstructionMarket";
import type { MarketMatch } from "./MarketMatching";

export interface ProcurementOfferSnapshot {
  offerId: string;
  revisionRootOfferId: string;
  revisionNumber: number;
  supplierId: string;
  productId: string;
  sourceType: string;
  sourceReference: string;
  observedAt: string;
  validUntil: string | null;
  priceMinor: number;
  currency: string;
  unit: string;
  taxRatePercent: number | null;
  taxIncluded: boolean;
  availability: string;
  leadTimeDays: number | null;
  deliveryRegion: string;
  deliveryTerms: string | null;
  verificationStatus: string;
  evidenceUri: string | null;
  evidenceDocumentId: string | null;
  evidenceSha256: string | null;
}

export interface ProcurementRequestLine {
  id?: string;
  description?: string;
  estimatedSubtotalMinor?: number;
  /** Immutable commercial terms copied from the exact selected offer revision. Optional only for legacy RFQs. */
  offerSnapshot?: ProcurementOfferSnapshot;
  requirementId: string;
  elementGlobalId: string;
  productId: string;
  offerId: string;
  quantity: number;
  unit: string;
  unitPriceMinor: number;
  currency: string;
  supplierId: string;
}

export interface ProcurementRequestDraft {
  id: string;
  ownerId: string;
  projectId: string;
  modelRevisionId: string;
  supplierId: string;
  currency: string;
  lines: ProcurementRequestLine[];
  status: "draft";
  createdAt: string;
  sourceRequirementIds: string[];
}

export interface ProcurementRequest {
  id: string;
  ownerId: string;
  projectId: string;
  supplierId: string;
  currency: string;
  status: "draft";
  lines: ProcurementRequestLine[];
  createdAt: string;
  createdBy: string;
  sentAt: string | null;
  notes: string;
}

export interface CreateProcurementRequestInput {
  id: string;
  createdAt: string;
  requirements: BimMaterialRequirement[];
  selectedMatches: MarketMatch[];
}

/**
 * Builds a reviewable, supplier-specific RFQ draft from approved BIM requirements.
 * This pure domain operation has no network/send/order capability.
 */
export const createProcurementRequestDraft = (
  input: CreateProcurementRequestInput,
): ProcurementRequestDraft => {
  const { requirements, selectedMatches } = input;
  if (!input.id.trim()) throw new Error("Procurement request id is required");
  if (Number.isNaN(Date.parse(input.createdAt))) throw new Error("Procurement request createdAt must be a valid timestamp");
  if (requirements.length === 0) throw new Error("At least one approved BIM requirement is required");
  if (selectedMatches.length !== requirements.length) throw new Error("Select exactly one market match for every requirement");

  const first = requirements[0];
  const seenRequirements = new Set<string>();
  const seenMatches = new Set<string>();
  const lines: ProcurementRequestLine[] = [];

  for (const requirement of requirements) {
    if (requirement.status !== "approved") throw new Error("Only approved BIM requirements can enter a procurement request");
    if (requirement.ownerId !== first.ownerId || requirement.projectId !== first.projectId ||
        requirement.modelRevisionId !== first.modelRevisionId) {
      throw new Error("A procurement request cannot mix owners, projects or model revisions");
    }
    if (seenRequirements.has(requirement.id)) throw new Error("Duplicate BIM requirement in procurement request");
    seenRequirements.add(requirement.id);

    const matches = selectedMatches.filter((match) => match.requirementId === requirement.id);
    if (matches.length !== 1) throw new Error("Each requirement must have exactly one selected market match");
    const [match] = matches;
    if (seenMatches.has(match.requirementId)) throw new Error("Duplicate selected market match");
    seenMatches.add(match.requirementId);
    if (match.status !== "compatible") throw new Error("Only fully compatible market matches can enter an RFQ draft");
    if (!match.supplier || match.supplier.verificationStatus !== "verified") {
      throw new Error("A verified supplier is required for an RFQ draft");
    }
    if (match.offer.supplierId !== match.supplier.id || match.offer.productId !== match.product.id) {
      throw new Error("Selected offer, product and supplier identities do not agree");
    }
    if (match.offer.unit !== requirement.unit) {
      throw new Error("Selected offer unit must match the BIM requirement");
    }
    if (match.offer.availability !== "in_stock" || match.offer.validUntil === null ||
        Date.parse(match.offer.validUntil) < Date.parse(input.createdAt)) {
      throw new Error("Selected offer must be current and in stock when the RFQ draft is created");
    }
    lines.push({
      requirementId: requirement.id,
      elementGlobalId: requirement.elementGlobalId,
      productId: match.product.id,
      offerId: match.offer.id,
      quantity: requirement.quantity,
      unit: requirement.unit,
      unitPriceMinor: match.offer.priceMinor,
      currency: match.offer.currency,
      supplierId: match.supplier.id,
      offerSnapshot: {
        offerId: match.offer.id,
        revisionRootOfferId: match.offer.revisionRootOfferId ?? match.offer.id,
        revisionNumber: match.offer.revisionNumber ?? 1,
        supplierId: match.offer.supplierId,
        productId: match.offer.productId,
        sourceType: match.offer.sourceType,
        sourceReference: match.offer.sourceReference,
        observedAt: match.offer.observedAt,
        validUntil: match.offer.validUntil,
        priceMinor: match.offer.priceMinor,
        currency: match.offer.currency,
        unit: match.offer.unit,
        taxRatePercent: match.offer.taxRatePercent,
        taxIncluded: match.offer.taxIncluded,
        availability: match.offer.availability,
        leadTimeDays: match.offer.leadTimeDays,
        deliveryRegion: match.offer.deliveryRegion,
        deliveryTerms: match.offer.deliveryTerms ?? null,
        verificationStatus: match.offer.verificationStatus,
        evidenceUri: match.offer.evidenceUri ?? null,
        evidenceDocumentId: match.offer.evidenceDocumentId ?? null,
        evidenceSha256: match.offer.evidenceSha256 ?? null,
      },
    });
  }

  const supplierIds = new Set(lines.map((line) => line.supplierId));
  const currencies = new Set(lines.map((line) => line.currency));
  if (supplierIds.size !== 1) throw new Error("A procurement request draft must target one supplier");
  if (currencies.size !== 1) throw new Error("A procurement request draft must use one currency");

  return {
    id: input.id,
    ownerId: first.ownerId,
    projectId: first.projectId,
    modelRevisionId: first.modelRevisionId,
    supplierId: lines[0].supplierId,
    currency: lines[0].currency,
    lines,
    status: "draft",
    createdAt: input.createdAt,
    sourceRequirementIds: requirements.map((requirement) => requirement.id),
  };
};
