import type { BimMaterialRequirement } from "@/domain/market/ConstructionMarket";
import type { MarketMatch } from "@/domain/market/MarketMatching";
import type { ProcurementRequest, ProcurementRequestLine } from "@/domain/market/ProcurementRequest";

export interface CreateRfqDraftInput {
  requirements: readonly BimMaterialRequirement[];
  matches: readonly MarketMatch[];
  ownerId: string;
  projectId: string;
  createdBy: string;
  createdAt: string;
  notes?: string;
  createId?: () => string;
}

/**
 * Builds an unsent RFQ draft for one supplier from explicitly approved BIM
 * requirements and fully compatible market matches. It has no send/purchase API.
 */
export const createRfqDraft = (input: CreateRfqDraftInput): ProcurementRequest => {
  if (!input.ownerId.trim() || !input.projectId.trim() || !input.createdBy.trim()) {
    throw new Error("RFQ owner, project and creator are required");
  }
  if (Number.isNaN(Date.parse(input.createdAt))) throw new Error("RFQ creation timestamp is invalid");
  if (input.matches.length === 0) throw new Error("At least one compatible market match is required");

  const approvedById = new Map(input.requirements
    .filter((requirement) => requirement.status === "approved" &&
      requirement.ownerId === input.ownerId && requirement.projectId === input.projectId)
    .map((requirement) => [requirement.id, requirement]));
  const supplierIds = new Set(input.matches.map((match) => match.supplier?.id).filter(Boolean));
  if (supplierIds.size !== 1 || input.matches.some((match) => !match.supplier)) {
    throw new Error("An RFQ draft must target exactly one identified supplier");
  }

  const supplierId = [...supplierIds][0] as string;
  const currencies = new Set(input.matches.map((match) => match.offer.currency));
  if (currencies.size !== 1) throw new Error("An RFQ draft cannot mix currencies");

  const createId = input.createId ?? (() => crypto.randomUUID());
  const lines: ProcurementRequestLine[] = input.matches.map((match) => {
    if (match.status !== "compatible") throw new Error("Only fully compatible matches can enter an RFQ draft");
    if (match.supplier?.id !== supplierId) throw new Error("RFQ supplier mismatch");
    if (match.offer.supplierId !== supplierId || match.offer.productId !== match.product.id) {
      throw new Error("Market offer provenance does not match the selected supplier/product");
    }
    const requirement = approvedById.get(matchRequirementId(match));
    if (!requirement) throw new Error("Every RFQ line must reference an approved requirement in this project");
    if (match.offer.unit.trim().toLocaleLowerCase() !== requirement.unit.trim().toLocaleLowerCase()) {
      throw new Error("RFQ quantity unit does not match the selected offer");
    }
    const subtotal = Math.round(requirement.quantity * match.offer.priceMinor);
    if (!Number.isSafeInteger(subtotal) || subtotal < 0) throw new Error("RFQ line subtotal exceeds safe integer range");
    return {
      id: createId(),
      requirementId: requirement.id,
      elementGlobalId: requirement.elementGlobalId,
      productId: match.product.id,
      offerId: match.offer.id,
      description: `${match.product.manufacturer} ${match.product.name}`.trim(),
      quantity: requirement.quantity,
      unit: requirement.unit,
      unitPriceMinor: match.offer.priceMinor,
      estimatedSubtotalMinor: subtotal,
      currency: match.offer.currency,
    };
  });

  return {
    id: createId(),
    ownerId: input.ownerId,
    projectId: input.projectId,
    supplierId,
    currency: [...currencies][0],
    status: "draft",
    lines,
    createdAt: input.createdAt,
    createdBy: input.createdBy,
    sentAt: null,
    notes: input.notes?.trim() ?? "",
  };
};

// The matcher result is intentionally linked by the BIM requirement id supplied
// by the caller through this explicit extension point (see createRfqDraftForLines).
const matchRequirementId = (match: MarketMatch): string =>
  (match as MarketMatch & { requirementId?: string }).requirementId ?? "";
