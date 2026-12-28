// @vitest-environment node
import { describe, expect, it } from "vitest";
import { assessSupplierQuote, assertValidSupplierQuote, type SentProcurementRequest, type SupplierQuote } from "./SupplierQuote";

const rfq: SentProcurementRequest = {
  id: "rfq-1", ownerId: "owner-1", projectId: "project-1", supplierId: "supplier-1",
  currency: "EUR", status: "sent", createdAt: "2026-12-19T09:00:00.000Z",
  createdBy: "owner-1", sentAt: "2026-12-19T10:00:00.000Z", notes: "",
  lines: [{
    id: "rfq-line-1", requirementId: "requirement-1", elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
    productId: "product-1", offerId: "offer-1", supplierId: "supplier-1",
    quantity: 10, unit: "m3", unitPriceMinor: 15000, currency: "EUR",
    offerSnapshot: {
      offerId: "offer-1", revisionRootOfferId: "offer-1", revisionNumber: 1,
      supplierId: "supplier-1", productId: "product-1", sourceType: "manual_quote",
      sourceReference: "quote-1", observedAt: "2026-12-18T10:00:00.000Z",
      validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 15000, currency: "EUR", unit: "m3",
      taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 2,
      deliveryRegion: "DE-HE", deliveryTerms: "DAP", verificationStatus: "transaction_verified",
      evidenceUri: null, evidenceDocumentId: "evidence-1", evidenceSha256: "a".repeat(64),
    },
  }],
};
const quote: SupplierQuote = {
  id: "quote-1", rfqId: "rfq-1", supplierId: "supplier-1", currency: "EUR",
  sourceReference: "supplier-portal:response-77",
  issuedAt: "2026-12-19T10:30:00.000Z", receivedAt: "2026-12-19T10:35:00.000Z",
  validUntil: "2027-01-05T00:00:00.000Z", notes: "",
  lines: [{
    id: "quote-line-1", rfqLineId: "rfq-line-1", productId: "product-1",
    quantity: 10, unit: "m3", unitPriceMinor: 15000, taxRatePercent: 19,
    taxIncluded: false, leadTimeDays: 4,
  }],
};

describe("supplier quote assessment", () => {
  it("keeps an exact quote in human review when tax and delivery terms are not specified by the RFQ", () => {
    expect(assessSupplierQuote(quote, rfq, "2026-12-19T11:00:00.000Z")).toMatchObject({
      status: "review_required", blockers: [],
      lines: [{ status: "review_required", priceDeltaMinor: 0 }],
    });
  });

  it("requires human review when the quoted price changes", () => {
    expect(assessSupplierQuote({
      ...quote, lines: [{ ...quote.lines[0], unitPriceMinor: 16000 }],
    }, rfq, "2026-12-19T11:00:00.000Z")).toMatchObject({
      status: "review_required", blockers: [],
      lines: [{ status: "review_required", priceDeltaMinor: 1000 }],
    });
  });

  it("rejects product substitution, quantity and unit deviations", () => {
    const result = assessSupplierQuote({
      ...quote, lines: [{ ...quote.lines[0], productId: "replacement", quantity: 12, unit: "kg" }],
    }, rfq, "2026-12-19T11:00:00.000Z");
    expect(result.status).toBe("rejected");
    expect(result.blockers).toHaveLength(3);
  });

  it("rejects mismatched supplier, RFQ, currency and expired quotes", () => {
    const result = assessSupplierQuote({
      ...quote, supplierId: "other", rfqId: "other-rfq", currency: "USD",
      validUntil: "2026-12-19T10:45:00.000Z",
    }, rfq, "2026-12-19T11:00:00.000Z");
    expect(result.status).toBe("rejected");
    expect(result.blockers).toHaveLength(4);
  });

  it("compares supplier tax and delivery terms with the exact pinned offer revision", () => {
    const result = assessSupplierQuote(quote, rfq, "2026-12-19T11:00:00.000Z");
    expect(result.status).toBe("review_required");
    expect(result.lines[0].reasons).toContain("Supplier tax treatment must be verified against the contract and invoice");
    expect(result.lines[0].reasons).toContain("Supplier lead time differs from the pinned offer revision and requires human review");
  });

  it("rejects a quote issued before the RFQ was sent", () => {
    expect(() => assessSupplierQuote({
      ...quote, issuedAt: "2026-12-19T09:30:00.000Z",
    }, rfq, "2026-12-19T11:00:00.000Z")).toThrow("issued before the RFQ was sent");
  });

  it("rejects a quote received after its stated validity ended", () => {
    expect(() => assertValidSupplierQuote({
      ...quote, validUntil: "2026-12-19T10:32:00.000Z",
    })).toThrow("received after its validity has ended");
  });

  it("rejects malformed empty sent RFQs and inconsistent RFQ line scope", () => {
    expect(() => assessSupplierQuote(quote, { ...rfq, lines: [] }, "2026-12-19T11:00:00.000Z"))
      .toThrow("at least one line");
    const inconsistent = { ...rfq, lines: [{ ...rfq.lines[0], currency: "USD" }] };
    const result = assessSupplierQuote(quote, inconsistent, "2026-12-19T11:00:00.000Z");
    expect(result.status).toBe("rejected");
    expect(result.blockers).toContain("RFQ line currency differs from the RFQ currency");
  });

  it("rejects a quote whose claimed receipt time is in the future", () => {
    const result = assessSupplierQuote({
      ...quote, receivedAt: "2026-12-20T12:00:00.000Z",
    }, rfq, "2026-12-19T11:00:00.000Z");
    expect(result.status).toBe("rejected");
    expect(result.blockers).toContain("Quote receipt timestamp cannot be in the future");
  });

  it("rejects incomplete and extra quote lines", () => {
    const secondRfqLine = { ...rfq.lines[0], id: "rfq-line-2", requirementId: "requirement-2", productId: "product-2" };
    const twoLineRfq = { ...rfq, lines: [...rfq.lines, secondRfqLine] };
    const missing = assessSupplierQuote(quote, twoLineRfq, "2026-12-19T11:00:00.000Z");
    expect(missing.status).toBe("rejected");
    const extra = assessSupplierQuote({
      ...quote, lines: [...quote.lines, { ...quote.lines[0], id: "quote-line-2", rfqLineId: "unknown" }],
    }, rfq, "2026-12-19T11:00:00.000Z");
    expect(extra.blockers.some((item) => item.includes("unknown RFQ line"))).toBe(true);
  });

  it("validates quote provenance, timestamps, duplicate lines and safe commercial values", () => {
    expect(() => assertValidSupplierQuote({ ...quote, sourceReference: " " })).toThrow("source reference");
    expect(() => assertValidSupplierQuote({ ...quote, receivedAt: "invalid" })).toThrow("timestamps");
    expect(() => assertValidSupplierQuote({
      ...quote, lines: [quote.lines[0], { ...quote.lines[0], id: "quote-line-2" }],
    })).toThrow("more than once");
    expect(() => assertValidSupplierQuote({
      ...quote, lines: [{ ...quote.lines[0], unitPriceMinor: Number.MAX_SAFE_INTEGER + 1 }],
    })).toThrow("safe integer");
  });
});
