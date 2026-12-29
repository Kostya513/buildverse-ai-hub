import { createHash } from "node:crypto";
import type { CommercialContractRepository } from "@/application/ports/CommercialContractRepository";
import type { CommercialContract, CommercialContractVersion } from "@/domain/market/CommercialContract";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import { deriveCommercialContractTerms } from "@/domain/market/CommercialContractTerms";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const json = <T>(value: unknown): T => typeof value === "string" ? JSON.parse(value) as T : value as T;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const digest = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

export class PostgresCommercialContractRepository implements CommercialContractRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async createDraftFromPurchaseOrder(input: {
    id: string; ownerId: string; projectId: string; purchaseOrderId: string;
    actorId: string; createdAt: string; idempotencyKey: string;
  }): Promise<CommercialContract> {
    for (const [value, label] of [
      [input.id, "Contract id"], [input.ownerId, "Owner id"], [input.projectId, "Project id"],
      [input.purchaseOrderId, "Purchase order id"], [input.actorId, "Actor id"],
      [input.idempotencyKey, "Idempotency key"],
    ] as const) if (!value.trim()) throw new Error(label + " is required");
    if (input.idempotencyKey.length > 128) throw new Error("Idempotency key exceeds 128 characters");
    if (!Number.isFinite(Date.parse(input.createdAt))) throw new Error("Contract creation timestamp must be valid");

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
        [input.projectId,input.actorId,input.ownerId],
      );
      if (!membership.rows[0]) throw new Error("Forbidden: active project owner or admin membership required");

      const payloadHash = digest(JSON.stringify({ purchaseOrderId: input.purchaseOrderId, actorId: input.actorId }));
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        input.ownerId + ":" + input.projectId + ":commercial-contract:" + input.idempotencyKey,
      ]);
      const existing = await client.query<Row>(
        "SELECT * FROM buildverse_commercial_contracts WHERE owner_id=$1 AND project_id=$2 AND idempotency_key=$3 FOR UPDATE",
        [input.ownerId,input.projectId,input.idempotencyKey],
      );
      if (existing.rows[0]) {
        const row = existing.rows[0];
        if (String(row.payload_sha256).trim() !== payloadHash) throw new Error("Contract idempotency key was reused with a different payload");
        const version = await client.query<Row>(
          "SELECT * FROM buildverse_commercial_contract_versions WHERE contract_id=$1 AND version_number=$2",
          [String(row.id),Number(row.current_version)],
        );
        await client.query("COMMIT");
        return this.map(row, version.rows[0]);
      }

      const orderResult = await client.query<Row>(
        `SELECT * FROM buildverse_purchase_orders
          WHERE id=$1 AND owner_id=$2 AND project_id=$3 FOR UPDATE`,
        [input.purchaseOrderId,input.ownerId,input.projectId],
      );
      const orderRow = orderResult.rows[0];
      if (!orderRow) throw new Error("Approved purchase order not found in project scope");
      if (String(orderRow.status) !== "approved_pending_dispatch") {
        throw new Error("Purchase order is not eligible for contract drafting");
      }
      const order: PurchaseOrder = {
        id:String(orderRow.id), ownerId:String(orderRow.owner_id), projectId:String(orderRow.project_id),
        rfqId:String(orderRow.rfq_id), quoteId:String(orderRow.quote_id), supplierId:String(orderRow.supplier_id),
        currency:String(orderRow.currency), status:"approved_pending_dispatch",
        approvedAt:iso(orderRow.approved_at), approvedBy:String(orderRow.approved_by),
        approvalRationale:String(orderRow.approval_rationale),
        rfqSnapshot:json(orderRow.rfq_snapshot_json), quoteSnapshot:json(orderRow.quote_snapshot_json),
        assessmentSnapshot:json(orderRow.assessment_snapshot_json),
      };
      const snapshot = { ...order, commercialTerms: deriveCommercialContractTerms(order) };
      const snapshotJson = JSON.stringify(snapshot);
      const snapshotSha256 = digest(snapshotJson);
      const inserted = await client.query<Row>(
        `INSERT INTO buildverse_commercial_contracts
          (id,owner_id,project_id,purchase_order_id,supplier_id,status,current_version,idempotency_key,payload_sha256,created_by,created_at)
         VALUES($1,$2,$3,$4,$5,'draft',1,$6,$7,$8,$9) RETURNING *`,
        [input.id,input.ownerId,input.projectId,input.purchaseOrderId,order.supplierId,
          input.idempotencyKey,payloadHash,input.actorId,input.createdAt],
      );
      const contractRow = inserted.rows[0];
      const versionResult = await client.query<Row>(
        `INSERT INTO buildverse_commercial_contract_versions
          (contract_id,version_number,source_purchase_order_id,snapshot_json,snapshot_sha256,created_by,created_at)
         VALUES($1,1,$2,$3::jsonb,$4,$5,$6) RETURNING *`,
        [input.id,input.purchaseOrderId,snapshot,snapshotSha256,input.actorId,input.createdAt],
      );
      await client.query(
        `INSERT INTO buildverse_market_audit_events
          (actor_user_id,project_id,action,resource_type,resource_id,details)
         VALUES($1,$2,'market.commercial_contract.draft_created','commercial_contract',$3,$4::jsonb)`,
        [input.actorId,input.projectId,input.id,{
          purchaseOrderId:input.purchaseOrderId, supplierId:order.supplierId,
          version:1, snapshotSha256, status:"draft",
        }],
      );
      await client.query("COMMIT");
      return this.map(contractRow,versionResult.rows[0]);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new Error("A commercial contract already exists for this purchase order");
      }
      throw error;
    } finally { client.release(); }
  }

  async listForProject(input: { ownerId: string; projectId: string; actorId: string }): Promise<CommercialContract[]> {
    const client = await this.pool.connect();
    try {
      const access = await client.query<{ role: string }>(
        `SELECT m.role FROM buildverse_project_memberships m
          JOIN buildverse_projects p ON p.id=m.project_id AND p.owner_id=$2
          JOIN buildverse_account_credentials a ON a.user_id=m.user_id AND a.status='active'
         WHERE m.project_id=$1 AND m.user_id=$3 AND m.model_id IS NULL
           AND m.revoked_at IS NULL AND m.role IN ('owner','admin','editor','viewer') LIMIT 1`,
        [input.projectId,input.ownerId,input.actorId],
      );
      if (!access.rows[0]) throw new Error("Forbidden: active project membership required");
      const result = await client.query<Row>(
        `SELECT c.*,v.snapshot_json,v.snapshot_sha256,v.created_by AS version_created_by,v.created_at AS version_created_at,
                v.source_purchase_order_id
           FROM buildverse_commercial_contracts c
           JOIN buildverse_commercial_contract_versions v
             ON v.contract_id=c.id AND v.version_number=c.current_version
          WHERE c.owner_id=$1 AND c.project_id=$2 ORDER BY c.created_at DESC,c.id`,
        [input.ownerId,input.projectId],
      );
      return result.rows.map((row) => this.map(row,row));
    } finally { client.release(); }
  }

  private map(row: Row, versionRow: Row): CommercialContract {
    if (!versionRow) throw new Error("Commercial contract version is missing");
    const version: CommercialContractVersion = {
      contractId:String(row.id), versionNumber:Number(row.current_version),
      sourcePurchaseOrderId:String(versionRow.source_purchase_order_id),
      snapshot:json<PurchaseOrder>(versionRow.snapshot_json),
      snapshotSha256:String(versionRow.snapshot_sha256).trim(),
      createdBy:String(versionRow.version_created_by ?? versionRow.created_by),
      createdAt:iso(versionRow.version_created_at ?? versionRow.created_at),
    };
    return {
      id:String(row.id),ownerId:String(row.owner_id),projectId:String(row.project_id),
      purchaseOrderId:String(row.purchase_order_id),supplierId:String(row.supplier_id),
      status:row.status as CommercialContract["status"],currentVersion:Number(row.current_version),
      createdBy:String(row.created_by),createdAt:iso(row.created_at),version,
    };
  }
}