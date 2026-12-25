import type { SupplierQuote, SupplierQuoteAssessment, SentProcurementRequest } from "@/domain/market/SupplierQuote";

export interface SupplierQuoteAssessmentRecord {
  idempotencyKey: string;
  ownerId: string;
  projectId: string;
  rfq: SentProcurementRequest;
  quote: SupplierQuote;
  assessment: SupplierQuoteAssessment;
  recordedAt: string;
  recordedBy: string;
}

/**
 * Durable application boundary. Implementations must atomically persist the
 * immutable quote, assessment and audit metadata, and enforce idempotency.
 */
export interface SupplierQuoteRepository {
  recordAssessment(record: SupplierQuoteAssessmentRecord): Promise<SupplierQuoteAssessmentRecord>;
  getById(ownerId: string, projectId: string, quoteId: string): Promise<SupplierQuoteAssessmentRecord | null>;
  listByRfq(ownerId: string, projectId: string, rfqId: string, actorId: string): Promise<SupplierQuoteAssessmentRecord[]>;
}
