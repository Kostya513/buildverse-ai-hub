import { createHash } from "node:crypto";
import type { PurchaseOrderRepository } from "@/application/ports/PurchaseOrderRepository";
import type { SupplierQuoteAssessmentRecord } from "@/application/ports/SupplierQuoteRepository";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import { createPurchaseOrderApproval } from "@/domain/market/PurchaseOrder";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const parseJson = <T>(value: unknown): T => typeof value === "string" ? JSON.parse(value) as T : value as T;

export class PostgresPurchaseOrderRepository implements PurchaseOrderRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async listForProject(input: { ownerId: string; projectId: string; actorId: string }): Promise<PurchaseOrder[]> {
    const client = await this.pool.connect();
    try {
      const access = await client.query<{ role: string }>(
        `SELECT m.role FROM buildverse_project_memberships m
          JOIN buildverse_projects p ON p.id=m.project_id AND p.owner_id=$2
          JOIN buildverse_account_credentials a ON a.user_id=m.user_id AND a.status='active'
         WHERE m.project_id=$1 AND m.user_id=$3 AND m.model_id IS NULL
           AND m.revoked_at IS NULL AND m.role IN ('owner','admin','editor','viewer')
         LIMIT 1`,
        [input.projectId, input.ownerId, input.actorId],
      );
      if (!access.rows[0]) throw new Error("Forbidden: active project membership required");
      const result = await client.query<Row>(
        `SELECT * FROM buildverse_purchase_orders
          WHERE owner_id=$1 AND project_id=$2 ORDER BY approved_at DESC, id ASC`,
        [input.ownerId, input.projectId],
      );
      return result.rows.map((row) => ({
        id: String(row.id), ownerId: String(row.owner_id), projectId: String(row.project_id),
        rfqId: String(row.rfq_id), quoteId: String(row.quote_id), supplierId: String(row.supplier_id),
        currency: String(row.currency), status: "approved_pending_dispatch",
        approvedAt: row.approved_at instanceof Date ? row.approved_at.toISOString() : new Date(String(row.approved_at)).toISOString(),
        approvedBy: String(row.approved_by), approvalRationale: String(row.approval_rationale),
        rfqSnapshot: parseJson<SupplierQuoteAssessmentRecord["rfq"]>(row.rfq_snapshot_json),
        quoteSnapshot: parseJson<SupplierQuoteAssessmentRecord["quote"]>(row.quote_snapshot_json),
        assessmentSnapshot: parseJson<SupplierQuoteAssessmentRecord["assessment"]>(row.assessment_snapshot_json),
      }));
    } finally { client.release(); }
  }

  async approveFromQuote(input: {
    id: string; ownerId: string; projectId: string; quoteId: string; rfqId: string;
    actorId: string; approvedAt: string; rationale: string; idempotencyKey: string;
  }): Promise<PurchaseOrder> {
    for (const [value, label] of [
      [input.id, "Purchase order id"], [input.ownerId, "Owner id"],
      [input.projectId, "Project id"], [input.quoteId, "Quote id"],
      [input.actorId, "Approver"], [input.rationale, "Approval rationale"], [input.idempotencyKey, "Idempotency key"],
    ] as const) {
      if (!value.trim()) throw new Error(label + " is required");
    }
    if (!Number.isFinite(Date.parse(input.approvedAt))) throw new Error("Approval timestamp must be valid");

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const membership = await client.query<{ role: string }>(
        `SELECT m.role FROM buildverse_project_memberships m
          JOIN buildverse_projects p ON p.id=m.project_id AND p.owner_id=$3
          JOIN buildverse_account_credentials a ON a.user_id=m.user_id AND a.status='active'
         WHERE m.project_id=$1 AND m.user_id=$2 AND m.model_id IS NULL
           AND m.revoked_at IS NULL AND m.role IN ('owner','admin')
         LIMIT 1 FOR UPDATE OF m`,
        [input.projectId, input.actorId, input.ownerId],
      );
      if (!membership.rows[0]) throw new Error("Forbidden: active project owner or admin membership required");

      if (input.idempotencyKey.length > 128) throw new Error("Idempotency key exceeds 128 characters");
      const payloadHash = createHash("sha256").update(JSON.stringify({ rfqId: input.rfqId, quoteId: input.quoteId, actorId: input.actorId, rationale: input.rationale.trim() }), "utf8").digest("hex");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [input.ownerId + ":" + input.projectId + ":purchase-order:" + input.idempotencyKey]);
      const existing = await client.query<Row>("SELECT * FROM buildverse_purchase_orders WHERE owner_id=$1 AND project_id=$2 AND idempotency_key=$3 FOR UPDATE", [input.ownerId,input.projectId,input.idempotencyKey]);
      if (existing.rows[0]) {
        const previous = existing.rows[0];
        if (String(previous.payload_sha256).trim() !== payloadHash) throw new Error("Purchase order idempotency key was reused with a different payload");
        await client.query("COMMIT");
        return { id:String(previous.id), ownerId:String(previous.owner_id), projectId:String(previous.project_id), rfqId:String(previous.rfq_id), quoteId:String(previous.quote_id), supplierId:String(previous.supplier_id), currency:String(previous.currency), status:"approved_pending_dispatch", approvedAt:previous.approved_at instanceof Date ? previous.approved_at.toISOString() : new Date(String(previous.approved_at)).toISOString(), approvedBy:String(previous.approved_by), approvalRationale:String(previous.approval_rationale), rfqSnapshot:parseJson<SupplierQuoteAssessmentRecord["rfq"]>(previous.rfq_snapshot_json), quoteSnapshot:parseJson<SupplierQuoteAssessmentRecord["quote"]>(previous.quote_snapshot_json), assessmentSnapshot:parseJson<SupplierQuoteAssessmentRecord["assessment"]>(previous.assessment_snapshot_json) };
      }
      const quoteResult = await client.query<Row>(
        `SELECT * FROM buildverse_supplier_quote_assessments
          WHERE owner_id=$1 AND project_id=$2 AND quote_id=$3
          FOR UPDATE`,
        [input.ownerId, input.projectId, input.quoteId],
      );
      const row = quoteResult.rows[0];
      if (!row) throw new Error("Supplier quote not found in the authorized project");
      const record: SupplierQuoteAssessmentRecord = {
        idempotencyKey: String(row.idempotency_key),
        ownerId: String(row.owner_id),
        projectId: String(row.project_id),
        rfq: parseJson<SupplierQuoteAssessmentRecord["rfq"]>(row.sent_rfq_snapshot_json),
        quote: parseJson<SupplierQuoteAssessmentRecord["quote"]>(row.quote_json),
        assessment: parseJson<SupplierQuoteAssessmentRecord["assessment"]>(row.assessment_json),
        recordedAt: row.recorded_at instanceof Date ? row.recorded_at.toISOString() : new Date(String(row.recorded_at)).toISOString(),
        recordedBy: String(row.recorded_by),
      };
      const order = createPurchaseOrderApproval({
        id: input.id, record, approvedBy: input.actorId,
        approvedAt: input.approvedAt, rationale: input.rationale, expectedRfqId: input.rfqId,
      });

      const inserted = await client.query<Row>(
        `INSERT INTO buildverse_purchase_orders
          (id,owner_id,project_id,rfq_id,quote_id,supplier_id,currency,status,approved_at,approved_by,approval_rationale,idempotency_key,payload_sha256,rfq_snapshot_json,quote_snapshot_json,assessment_snapshot_json)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb)
         RETURNING *`,
        [order.id,order.ownerId,order.projectId,order.rfqId,order.quoteId,order.supplierId,
          order.currency,order.status,order.approvedAt,order.approvedBy,order.approvalRationale,
          input.idempotencyKey,payloadHash,order.rfqSnapshot,order.quoteSnapshot,order.assessmentSnapshot],
      );
      await client.query(
        `INSERT INTO buildverse_market_audit_events
          (actor_user_id,project_id,action,resource_type,resource_id,details)
         VALUES($1,$2,'market.purchase_order.approved','purchase_order',$3,$4::jsonb)`,
        [input.actorId,input.projectId,order.id,JSON.stringify({
          rfqId:order.rfqId,quoteId:order.quoteId,supplierId:order.supplierId,
          status:order.status,assessmentStatus:order.assessmentSnapshot.status,
          rationale:order.approvalRationale,
        })],
      );
      await client.query("COMMIT");
      const saved = inserted.rows[0];
      return {
        ...order,
        id: String(saved.id),
        approvedAt: saved.approved_at instanceof Date ? saved.approved_at.toISOString() : new Date(String(saved.approved_at)).toISOString(),
      };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new Error("A purchase order has already been approved for this RFQ");
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
