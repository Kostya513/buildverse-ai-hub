import type { SupplierQuoteAssessmentRecord } from "@/application/ports/SupplierQuoteRepository";

export interface PurchaseOrder {
  id: string;
  ownerId: string;
  projectId: string;
  rfqId: string;
  quoteId: string;
  supplierId: string;
  currency: string;
  status: "approved_pending_dispatch";
  approvedAt: string;
  approvedBy: string;
  approvalRationale: string;
  rfqSnapshot: SupplierQuoteAssessmentRecord["rfq"];
  quoteSnapshot: SupplierQuoteAssessmentRecord["quote"];
  assessmentSnapshot: SupplierQuoteAssessmentRecord["assessment"];
}

/**
 * Creates an immutable purchase-order approval snapshot. This is an internal
 * approval only: it does not dispatch an order, create a payment or assert
 * supplier acceptance. A human rationale is mandatory for review-required quotes.
 */
export const createPurchaseOrderApproval = (input: {
  id: string;
  record: SupplierQuoteAssessmentRecord;
  approvedBy: string;
  approvedAt: string;
  rationale: string;
  expectedRfqId: string;
}): PurchaseOrder => {
  for (const [value, label] of [
    [input.id, "Purchase order id"],
    [input.approvedBy, "Approver"],
    [input.rationale, "Approval rationale"],
  ] as const) {
    if (!value.trim()) throw new Error(label + " is required");
  }
  if (!Number.isFinite(Date.parse(input.approvedAt))) {
    throw new Error("Purchase order approval timestamp must be valid");
  }
  const { record } = input;
  if (record.rfq.id !== input.expectedRfqId) {
    throw new Error("Supplier quote does not belong to the RFQ in the approval route");
  }
  if (record.assessment.status === "rejected" || record.assessment.blockers.length > 0) {
    throw new Error("A rejected supplier quote cannot be approved for purchase");
  }
  if (Date.parse(record.quote.validUntil) < Date.parse(input.approvedAt)) {
    throw new Error("An expired supplier quote cannot be approved for purchase");
  }
  if (record.assessment.status === "review_required" && input.rationale.trim().length < 20) {
    throw new Error("A substantive human review rationale of at least 20 characters is required");
  }
  if (record.assessment.quoteId !== record.quote.id ||
      record.assessment.rfqId !== record.rfq.id ||
      record.assessment.supplierId !== record.quote.supplierId ||
      record.rfq.supplierId !== record.quote.supplierId ||
      record.rfq.id !== record.quote.rfqId ||
      record.rfq.currency !== record.quote.currency) {
    throw new Error("Supplier quote, assessment and sent RFQ identities do not agree");
  }
  return {
    id: input.id,
    ownerId: record.ownerId,
    projectId: record.projectId,
    rfqId: record.rfq.id,
    quoteId: record.quote.id,
    supplierId: record.quote.supplierId,
    currency: record.quote.currency,
    status: "approved_pending_dispatch",
    approvedAt: input.approvedAt,
    approvedBy: input.approvedBy,
    approvalRationale: input.rationale.trim(),
    rfqSnapshot: structuredClone(record.rfq),
    quoteSnapshot: structuredClone(record.quote),
    assessmentSnapshot: structuredClone(record.assessment),
  };
};
