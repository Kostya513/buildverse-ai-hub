import type { ProcurementRequest, ProcurementRequestLine } from "./ProcurementRequest";

/** A supplier response captured against an actually dispatched RFQ snapshot. */
export type SentProcurementRequest = Omit<ProcurementRequest, "status" | "sentAt"> & {
  status: "sent";
  sentAt: string;
};

export interface SupplierQuoteLine {
  id: string;
  rfqLineId: string;
  productId: string;
  quantity: number;
  unit: string;
  unitPriceMinor: number;
  taxRatePercent: number;
  taxIncluded: boolean;
  leadTimeDays: number;
}

export interface SupplierQuote {
  id: string;
  rfqId: string;
  supplierId: string;
  currency: string;
  sourceReference: string;
  issuedAt: string;
  receivedAt: string;
  validUntil: string;
  lines: SupplierQuoteLine[];
  notes: string;
}

export type SupplierQuoteAssessmentStatus = "compatible" | "review_required" | "rejected";

export interface SupplierQuoteLineAssessment {
  rfqLineId: string;
  quoteLineId: string | null;
  status: "compatible" | "review_required" | "rejected";
  reasons: string[];
  priceDeltaMinor: number | null;
}

export interface SupplierQuoteAssessment {
  quoteId: string;
  rfqId: string;
  supplierId: string;
  status: SupplierQuoteAssessmentStatus;
  reasons: string[];
  blockers: string[];
  lines: SupplierQuoteLineAssessment[];
}

const isTimestamp = (value: string): boolean =>
  value.trim().length > 0 && Number.isFinite(Date.parse(value));

const assertNonEmpty = (value: string, field: string): void => {
  if (!value.trim()) throw new Error(`${field} is required`);
};

/** Validates the supplier response as an attributable, internally consistent record. */
export const assertValidSupplierQuote = (quote: SupplierQuote): void => {
  for (const [value, field] of [
    [quote.id, "Quote ID"], [quote.rfqId, "RFQ ID"], [quote.supplierId, "Supplier ID"],
    [quote.currency, "Quote currency"], [quote.sourceReference, "Quote source reference"],
  ] as const) assertNonEmpty(value, field);
  if (!/^[A-Z]{3}$/.test(quote.currency)) throw new Error("Quote currency must be an ISO 4217 code");
  if (![quote.issuedAt, quote.receivedAt, quote.validUntil].every(isTimestamp)) {
    throw new Error("Quote timestamps must be valid");
  }
  if (Date.parse(quote.issuedAt) > Date.parse(quote.receivedAt)) {
    throw new Error("Quote cannot be received before it was issued");
  }
  if (Date.parse(quote.validUntil) < Date.parse(quote.issuedAt)) {
    throw new Error("Quote validity cannot end before issue time");
  }
  if (Date.parse(quote.validUntil) < Date.parse(quote.receivedAt)) {
    throw new Error("Quote cannot be received after its validity has ended");
  }
  if (!Array.isArray(quote.lines) || quote.lines.length === 0) {
    throw new Error("Supplier quote must contain at least one line");
  }
  const ids = new Set<string>();
  const rfqLineIds = new Set<string>();
  for (const line of quote.lines) {
    for (const [value, field] of [
      [line.id, "Quote line ID"], [line.rfqLineId, "RFQ line ID"],
      [line.productId, "Quoted product ID"], [line.unit, "Quote line unit"],
    ] as const) assertNonEmpty(value, field);
    if (ids.has(line.id)) throw new Error("Supplier quote line IDs must be unique");
    if (rfqLineIds.has(line.rfqLineId)) throw new Error("Supplier quote cannot quote an RFQ line more than once");
    ids.add(line.id);
    rfqLineIds.add(line.rfqLineId);
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new Error("Quoted quantity must be a positive finite number");
    }
    if (!Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0) {
      throw new Error("Quoted unit price must be a non-negative safe integer");
    }
    if (!Number.isFinite(line.taxRatePercent) || line.taxRatePercent < 0 || line.taxRatePercent > 100) {
      throw new Error("Quoted tax rate must be between 0 and 100 percent");
    }
    if (!Number.isSafeInteger(line.leadTimeDays) || line.leadTimeDays < 0) {
      throw new Error("Quoted lead time must be a non-negative integer");
    }
  }
};

/**
 * Compares a quote only with an immutable sent RFQ snapshot. Product, quantity,
 * unit and currency deviations are blockers; price changes require human review.
 * This operation never accepts a quote or places an order.
 */
export const assessSupplierQuote = (
  quote: SupplierQuote,
  rfq: SentProcurementRequest,
  assessedAt: string,
): SupplierQuoteAssessment => {
  assertValidSupplierQuote(quote);
  if (!isTimestamp(assessedAt)) throw new Error("Assessment timestamp must be valid");
  if (!isTimestamp(rfq.sentAt) || !isTimestamp(rfq.createdAt)) {
    throw new Error("Sent RFQ timestamps must be valid");
  }
  if (Date.parse(rfq.sentAt) < Date.parse(rfq.createdAt)) {
    throw new Error("RFQ cannot be sent before it was created");
  }

  if (!Array.isArray(rfq.lines) || rfq.lines.length === 0) {
    throw new Error("Sent RFQ must contain at least one line");
  }
  if (Date.parse(quote.issuedAt) < Date.parse(rfq.sentAt)) {
    throw new Error("Supplier quote cannot be issued before the RFQ was sent");
  }

  const blockers: string[] = [];
  const reasons: string[] = [];
  if (quote.rfqId !== rfq.id) blockers.push("Quote references a different RFQ");
  if (quote.supplierId !== rfq.supplierId) blockers.push("Quote supplier does not match the RFQ supplier");
  if (quote.currency !== rfq.currency) blockers.push("Quote currency does not match the RFQ currency");
  if (Date.parse(quote.receivedAt) < Date.parse(rfq.sentAt)) {
    blockers.push("Quote was received before the RFQ was sent");
  }
  if (Date.parse(quote.receivedAt) > Date.parse(assessedAt)) {
    blockers.push("Quote receipt timestamp cannot be in the future");
  }
  if (Date.parse(quote.validUntil) < Date.parse(assessedAt)) {
    blockers.push("Supplier quote has expired");
  }

  const rfqLines = new Map<string, ProcurementRequestLine>();
  for (const line of rfq.lines) {
    if (!line.id || rfqLines.has(line.id)) {
      throw new Error("Sent RFQ must contain unique, persistent line IDs");
    }
    rfqLines.set(line.id, line);
  }
  const quoteLines = new Map(quote.lines.map((line) => [line.rfqLineId, line]));
  const lineAssessments: SupplierQuoteLineAssessment[] = [];

  for (const rfqLine of rfq.lines) {
    const quoteLine = rfqLine.id ? quoteLines.get(rfqLine.id) : undefined;
    if (!quoteLine) {
      blockers.push(`RFQ line ${rfqLine.id ?? "without ID"} is missing from the supplier quote`);
      lineAssessments.push({
        rfqLineId: rfqLine.id ?? "", quoteLineId: null, status: "rejected",
        reasons: ["Supplier quote does not cover this RFQ line"], priceDeltaMinor: null,
      });
      continue;
    }
    const lineBlockers: string[] = [];
    const lineReasons: string[] = [];
    if (rfqLine.currency !== rfq.currency) {
      lineBlockers.push("RFQ line currency differs from the RFQ currency");
    }
    if (rfqLine.supplierId !== rfq.supplierId) {
      lineBlockers.push("RFQ line supplier differs from the RFQ supplier");
    }
    if (quoteLine.productId !== rfqLine.productId) lineBlockers.push("Product substitution is not permitted");
    if (quoteLine.quantity !== rfqLine.quantity) lineBlockers.push("Quoted quantity differs from the RFQ");
    if (quoteLine.unit.trim().toLocaleLowerCase() !== rfqLine.unit.trim().toLocaleLowerCase()) {
      lineBlockers.push("Quoted unit differs from the RFQ");
    }
    if (quoteLine.unitPriceMinor !== rfqLine.unitPriceMinor) {
      lineReasons.push("Quoted unit price differs from the RFQ estimate and requires review");
    }
    // The sent RFQ pins the exact commercial offer revision. Quote deviations from
    // those terms are visible, but tax and schedule still require human approval.
    const pinnedOffer = rfqLine.offerSnapshot;
    if (!pinnedOffer) {
      lineReasons.push("Legacy RFQ has no immutable offer terms snapshot; tax and delivery terms require human review");
    } else {
      if (quoteLine.taxRatePercent !== pinnedOffer.taxRatePercent ||
          quoteLine.taxIncluded !== pinnedOffer.taxIncluded) {
        lineReasons.push("Supplier tax treatment differs from the pinned offer revision and requires human review");
      } else {
        lineReasons.push("Supplier tax treatment must be verified against the contract and invoice");
      }
      if (quoteLine.leadTimeDays !== pinnedOffer.leadTimeDays) {
        lineReasons.push("Supplier lead time differs from the pinned offer revision and requires human review");
      } else {
        lineReasons.push("Supplier lead time requires human review against the project delivery schedule");
      }
    }
    const priceDeltaMinor = quoteLine.unitPriceMinor - rfqLine.unitPriceMinor;
    lineAssessments.push({
      rfqLineId: rfqLine.id!, quoteLineId: quoteLine.id,
      status: lineBlockers.length ? "rejected" : lineReasons.length ? "review_required" : "compatible",
      reasons: [...lineBlockers, ...lineReasons],
      priceDeltaMinor,
    });
    blockers.push(...lineBlockers);
    reasons.push(...lineReasons);
  }

  for (const quoteLine of quote.lines) {
    if (!rfqLines.has(quoteLine.rfqLineId)) {
      blockers.push(`Quote contains unknown RFQ line ${quoteLine.rfqLineId}`);
    }
  }
  if (blockers.length) reasons.push("Quote requires correction or a new RFQ; no automatic substitution is allowed");
  const status: SupplierQuoteAssessmentStatus = blockers.length
    ? "rejected"
    : reasons.length ? "review_required" : "compatible";
  return {
    quoteId: quote.id, rfqId: rfq.id, supplierId: quote.supplierId,
    status, reasons, blockers, lines: lineAssessments,
  };
};
