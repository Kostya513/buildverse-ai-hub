import type { SupplierQuoteRepository, SupplierQuoteAssessmentRecord } from "@/application/ports/SupplierQuoteRepository";
import type { SentProcurementRequest, SupplierQuote } from "@/domain/market/SupplierQuote";
import { assessSupplierQuote } from "@/domain/market/SupplierQuote";

export interface SentRfqSnapshotRepository {
  getSentSnapshot(ownerId: string, projectId: string, rfqId: string): Promise<SentProcurementRequest | null>;
}

export interface RecordSupplierQuoteInput {
  idempotencyKey: string;
  ownerId: string;
  projectId: string;
  recordedBy: string;
  recordedAt: string;
  quote: SupplierQuote;
}

export interface RecordSupplierQuoteDependencies {
  rfqs: SentRfqSnapshotRepository;
  quotes: SupplierQuoteRepository;
  authorize: (input: {
    actorId: string;
    ownerId: string;
    projectId: string;
    supplierId: string;
  }) => Promise<boolean>;
}

/** Records an attributable supplier response only against a server-owned sent RFQ. */
export const recordSupplierQuote = async (
  input: RecordSupplierQuoteInput,
  dependencies: RecordSupplierQuoteDependencies,
): Promise<SupplierQuoteAssessmentRecord> => {
  if (![input.idempotencyKey, input.ownerId, input.projectId, input.recordedBy].every((value) => value.trim())) {
    throw new Error("Quote intake scope, actor and idempotency key are required");
  }
  if (!Number.isFinite(Date.parse(input.recordedAt))) throw new Error("Quote intake timestamp must be valid");
  const authorized = await dependencies.authorize({
    actorId: input.recordedBy,
    ownerId: input.ownerId,
    projectId: input.projectId,
    supplierId: input.quote.supplierId,
  });
  if (!authorized) throw new Error("Actor is not authorized to record a supplier quote in this project");

  const rfq = await dependencies.rfqs.getSentSnapshot(input.ownerId, input.projectId, input.quote.rfqId);
  if (!rfq) throw new Error("A dispatched RFQ snapshot was not found in this project scope");
  if (rfq.ownerId !== input.ownerId || rfq.projectId !== input.projectId) {
    throw new Error("Sent RFQ snapshot scope does not match the quote intake scope");
  }
  const assessment = assessSupplierQuote(input.quote, rfq, input.recordedAt);
  return dependencies.quotes.recordAssessment({
    idempotencyKey: input.idempotencyKey,
    ownerId: input.ownerId,
    projectId: input.projectId,
    rfq,
    quote: input.quote,
    assessment,
    recordedAt: input.recordedAt,
    recordedBy: input.recordedBy,
  });
};
