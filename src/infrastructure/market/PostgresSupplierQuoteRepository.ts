import { createHash } from "node:crypto";
import type { SupplierQuoteRepository, SupplierQuoteAssessmentRecord } from "@/application/ports/SupplierQuoteRepository";
import type { SentRfqSnapshotRepository } from "@/application/use-cases/RecordSupplierQuote";
import type { SentProcurementRequest } from "@/domain/market/SupplierQuote";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const parseJson = <T>(value: unknown): T => typeof value === "string" ? JSON.parse(value) as T : value as T;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const requireText = (value: string, label: string): void => { if (!value.trim()) throw new Error(label + " is required"); };
const canonicalJson = (value: unknown): string => {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object") {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b)).map(([key, nested]) => [key, normalize(nested)]));
    }
    return item;
  };
  return JSON.stringify(normalize(value));
};
const hash = (value: unknown): string => createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
const fromRow = (row: Row): SupplierQuoteAssessmentRecord => ({
  idempotencyKey: String(row.idempotency_key),
  ownerId: String(row.owner_id),
  projectId: String(row.project_id),
  rfq: parseJson<SentProcurementRequest>(row.sent_rfq_snapshot_json),
  quote: parseJson(row.quote_json),
  assessment: parseJson(row.assessment_json),
  recordedAt: iso(row.recorded_at),
  recordedBy: String(row.recorded_by),
});
const toDraft = (rfq: SentProcurementRequest): ProcurementRequest => ({
  ...rfq, status: "draft", sentAt: null,
});

/**
 * Durable quote intake. A quote is accepted for assessment only when a trusted
 * worker has persisted a provider receipt for the exact RFQ in the project.
 * This repository records immutable evidence; it never creates an order.
 */
export class PostgresSupplierQuoteRepository implements SupplierQuoteRepository, SentRfqSnapshotRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async getSentSnapshot(ownerId: string, projectId: string, rfqId: string): Promise<SentProcurementRequest | null> {
    for (const [value, label] of [[ownerId, "Owner id"], [projectId, "Project id"], [rfqId, "RFQ id"], [actorId, "Actor id"]] as const) requireText(value, label);
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        `SELECT o.rfq_snapshot,o.delivered_at,o.provider_message_id
           FROM buildverse_procurement_dispatch_outbox o
          WHERE o.owner_id=$1 AND o.project_id=$2 AND o.rfq_id=$3
            AND o.state='delivered' AND o.provider_message_id IS NOT NULL AND o.delivered_at IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM buildverse_project_memberships m
               WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL
            )
          ORDER BY o.delivered_at DESC,o.dispatch_id DESC
          LIMIT 1`,
        [ownerId, projectId, rfqId],
      );
      const row = result.rows[0];
      if (!row) return null;
      const draft = parseJson<ProcurementRequest>(row.rfq_snapshot);
      if (draft.ownerId !== ownerId || draft.projectId !== projectId || draft.id !== rfqId ||
          draft.status !== "draft" || draft.sentAt !== null || !draft.lines.length) {
        throw new Error("Persisted delivered RFQ snapshot is inconsistent with its project scope");
      }
      return { ...draft, status: "sent", sentAt: iso(row.delivered_at) };
    } finally { client.release(); }
  }

  async recordAssessment(record: SupplierQuoteAssessmentRecord): Promise<SupplierQuoteAssessmentRecord> {
    for (const [value, label] of [
      [record.idempotencyKey, "Idempotency key"], [record.ownerId, "Owner id"],
      [record.projectId, "Project id"], [record.recordedBy, "Recorder"],
      [record.quote.id, "Quote id"], [record.quote.rfqId, "RFQ id"],
      [record.quote.supplierId, "Supplier id"],
    ] as const) requireText(value, label);
    if (record.idempotencyKey.length > 128) throw new Error("Idempotency key exceeds 128 characters");
    if (record.assessment.quoteId !== record.quote.id || record.assessment.rfqId !== record.quote.rfqId ||
        record.assessment.supplierId !== record.quote.supplierId) {
      throw new Error("Supplier quote assessment identity does not match the quote");
    }
    const payloadHash = hash({
      ownerId: record.ownerId, projectId: record.projectId, rfq: record.rfq,
      quote: record.quote, recordedBy: record.recordedBy,
    });
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const membership = await client.query<{ role: string }>(
        `SELECT role FROM buildverse_project_memberships
          WHERE project_id=$1 AND user_id=$2 AND model_id IS NULL AND revoked_at IS NULL
            AND role IN ('owner','admin','editor')
          ORDER BY CASE role WHEN 'owner' THEN 3 WHEN 'admin' THEN 2 ELSE 1 END DESC
          LIMIT 1 FOR UPDATE`,
        [record.projectId, record.recordedBy],
      );
      if (!membership.rows[0]) throw new Error("Forbidden: active project editor membership required");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `${record.ownerId}:${record.projectId}:supplier-quote:${record.idempotencyKey}`,
      ]);
      const existing = await client.query<Row>(
        `SELECT * FROM buildverse_supplier_quote_assessments
          WHERE owner_id=$1 AND project_id=$2 AND idempotency_key=$3 FOR UPDATE`,
        [record.ownerId, record.projectId, record.idempotencyKey],
      );
      if (existing.rows[0]) {
        if (String(existing.rows[0].payload_sha256).trim() !== payloadHash) {
          throw new Error("Supplier quote idempotency key was reused with a different payload");
        }
        await client.query("COMMIT");
        return fromRow(existing.rows[0]);
      }
      const rfqResult = await client.query<Row>(
        `SELECT o.rfq_snapshot,o.delivered_at,o.provider_message_id
           FROM buildverse_procurement_dispatch_outbox o
          WHERE o.owner_id=$1 AND o.project_id=$2 AND o.rfq_id=$3
            AND o.state='delivered' AND o.provider_message_id IS NOT NULL AND o.delivered_at IS NOT NULL
          ORDER BY o.delivered_at DESC,o.dispatch_id DESC
          LIMIT 1 FOR SHARE`,
        [record.ownerId, record.projectId, record.rfq.id],
      );
      const delivered = rfqResult.rows[0];
      if (!delivered) throw new Error("Supplier quote requires a provider-confirmed delivered RFQ");
      const persistedDraft = parseJson<ProcurementRequest>(delivered.rfq_snapshot);
      if (canonicalJson(persistedDraft) !== canonicalJson(toDraft(record.rfq)) ||
          record.rfq.ownerId !== record.ownerId || record.rfq.projectId !== record.projectId ||
          record.rfq.id !== record.quote.rfqId || record.rfq.supplierId !== record.quote.supplierId ||
          iso(delivered.delivered_at) !== record.rfq.sentAt) {
        throw new Error("Supplier quote does not match the immutable delivered RFQ snapshot");
      }
      if (!record.rfq || typeof record.rfq !== "object" || Array.isArray(record.rfq)) {
        throw new Error("Supplier quote sent RFQ snapshot must be a JSON object");
      }
      const snapshotJson = JSON.stringify(record.rfq);
      if (!snapshotJson || snapshotJson === "null") {
        throw new Error("Supplier quote sent RFQ snapshot cannot be empty");
      }
      const inserted = await client.query<Row>(
        `INSERT INTO buildverse_supplier_quote_assessments
          (quote_id,owner_id,project_id,rfq_id,supplier_id,provider_message_id,idempotency_key,payload_sha256,
           quote_json,sent_rfq_snapshot_json,assessment_json,recorded_at,recorded_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13)
         RETURNING *`,
        [record.quote.id, record.ownerId, record.projectId, record.rfq.id, record.quote.supplierId,
          String(delivered.provider_message_id), record.idempotencyKey, payloadHash, record.quote,
          record.rfq, record.assessment, record.recordedAt, record.recordedBy],
      );
      await client.query(
        `INSERT INTO buildverse_market_audit_events
          (actor_user_id,project_id,action,resource_type,resource_id,details)
         VALUES($1,$2,'market.supplier_quote.recorded','supplier_quote',$3,$4::jsonb)`,
        [record.recordedBy, record.projectId, record.quote.id,
          JSON.stringify({ rfqId: record.rfq.id, supplierId: record.quote.supplierId,
            assessmentStatus: record.assessment.status, blockerCount: record.assessment.blockers.length,
            sourceReference: record.quote.sourceReference, providerMessageId: String(delivered.provider_message_id) })],
      );
      await client.query("COMMIT");
      return fromRow(inserted.rows[0]);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }

  async listByRfq(ownerId: string, projectId: string, rfqId: string, actorId: string): Promise<SupplierQuoteAssessmentRecord[]> {
    for (const [value, label] of [[ownerId, "Owner id"], [projectId, "Project id"], [rfqId, "RFQ id"]] as const) requireText(value, label);
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        `SELECT q.* FROM buildverse_supplier_quote_assessments q
          WHERE q.owner_id=$1 AND q.project_id=$2 AND q.rfq_id=$3
            AND EXISTS (SELECT 1 FROM buildverse_project_memberships m
              WHERE m.project_id=$2 AND m.user_id=$4 AND m.model_id IS NULL AND m.revoked_at IS NULL AND m.role IN ('owner','admin','editor','viewer'))
          ORDER BY q.recorded_at DESC,q.quote_id DESC`,
        [ownerId, projectId, rfqId, actorId],
      );
      return result.rows.map(fromRow);
    } finally { client.release(); }
  }

  async getById(ownerId: string, projectId: string, quoteId: string): Promise<SupplierQuoteAssessmentRecord | null> {
    for (const [value, label] of [[ownerId, "Owner id"], [projectId, "Project id"], [quoteId, "Quote id"]] as const) requireText(value, label);
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        `SELECT * FROM buildverse_supplier_quote_assessments
          WHERE owner_id=$1 AND project_id=$2 AND quote_id=$3
            AND EXISTS (SELECT 1 FROM buildverse_project_memberships m
              WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL)`,
        [ownerId, projectId, quoteId],
      );
      return result.rows[0] ? fromRow(result.rows[0]) : null;
    } finally { client.release(); }
  }
}
