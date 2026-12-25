// @vitest-environment node
import { describe, expect, it } from "vitest";
import { recordSupplierQuote } from "./RecordSupplierQuote";
import type { SupplierQuoteRepository, SupplierQuoteAssessmentRecord } from "@/application/ports/SupplierQuoteRepository";
import type { SentProcurementRequest, SupplierQuote } from "@/domain/market/SupplierQuote";

const rfq: SentProcurementRequest = {
  id: "rfq-1", ownerId: "owner-1", projectId: "project-1", supplierId: "supplier-1",
  currency: "EUR", status: "sent", createdAt: "2026-12-19T09:00:00.000Z",
  createdBy: "owner-1", sentAt: "2026-12-19T10:00:00.000Z", notes: "",
  lines: [{
    id: "rfq-line-1", requirementId: "req-1", elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
    productId: "product-1", offerId: "offer-1", supplierId: "supplier-1",
    quantity: 10, unit: "m3", unitPriceMinor: 15000, currency: "EUR",
  }],
};
const quote: SupplierQuote = {
  id: "quote-1", rfqId: "rfq-1", supplierId: "supplier-1", currency: "EUR",
  sourceReference: "supplier-portal:response-77", issuedAt: "2026-12-19T10:30:00.000Z",
  receivedAt: "2026-12-19T10:35:00.000Z", validUntil: "2027-01-05T00:00:00.000Z",
  notes: "", lines: [{
    id: "quote-line-1", rfqLineId: "rfq-line-1", productId: "product-1",
    quantity: 10, unit: "m3", unitPriceMinor: 15000, taxRatePercent: 19,
    taxIncluded: false, leadTimeDays: 4,
  }],
};
const input = {
  idempotencyKey: "supplier-1:quote-1", ownerId: "owner-1", projectId: "project-1",
  recordedBy: "buyer-1", recordedAt: "2026-12-19T11:00:00.000Z", quote,
};
const createDependencies = (overrides: Partial<{
  authorized: boolean;
  snapshot: SentProcurementRequest | null;
}> = {}) => {
  const saved: SupplierQuoteAssessmentRecord[] = [];
  const quotes: SupplierQuoteRepository = {
    async recordAssessment(record) { saved.push(record); return record; },
    async getById() { return saved[0] ?? null; },
    async listByRfq() { return saved; },
  };
  return {
    saved,
    dependencies: {
      rfqs: { async getSentSnapshot() { return overrides.snapshot === undefined ? rfq : overrides.snapshot; } },
      quotes,
      async authorize() { return overrides.authorized ?? true; },
    },
  };
};

describe("recordSupplierQuote", () => {
  it("authorizes, assesses and records a supplier quote against a sent RFQ", async () => {
    const { saved, dependencies } = createDependencies();
    const result = await recordSupplierQuote(input, dependencies);
    expect(result.assessment.status).toBe("review_required");
    expect(saved).toHaveLength(1);
    expect(saved[0].recordedBy).toBe("buyer-1");
  });

  it("rejects unauthorized intake before loading the RFQ or writing", async () => {
    const { saved, dependencies } = createDependencies({ authorized: false });
    await expect(recordSupplierQuote(input, dependencies)).rejects.toThrow("not authorized");
    expect(saved).toHaveLength(0);
  });

  it("rejects quotes without a sent RFQ snapshot", async () => {
    const { saved, dependencies } = createDependencies({ snapshot: null });
    await expect(recordSupplierQuote(input, dependencies)).rejects.toThrow("dispatched RFQ");
    expect(saved).toHaveLength(0);
  });

  it("does not bypass assessment blockers when recording a substitution", async () => {
    const { saved, dependencies } = createDependencies();
    const result = await recordSupplierQuote({
      ...input, quote: { ...quote, lines: [{ ...quote.lines[0], productId: "substitute" }] },
    }, dependencies);
    expect(result.assessment.status).toBe("rejected");
    expect(result.assessment.blockers).toContain("Product substitution is not permitted");
  });
});
