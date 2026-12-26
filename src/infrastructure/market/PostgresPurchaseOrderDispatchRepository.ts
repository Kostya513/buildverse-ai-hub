import { createHash } from "node:crypto";
import type { PurchaseOrderDispatchCommand, PurchaseOrderDispatchRecord, PurchaseOrderDispatchRepository } from "@/application/ports/PurchaseOrderDispatchRepository";
import type { VerifiedSupplierDeliveryRoute } from "@/application/ports/ProcurementDispatchRepository";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const parseJson = <T>(value: unknown): T => typeof value === "string" ? JSON.parse(value) as T : value as T;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const nullableIso = (value: unknown): string | null => value == null ? null : iso(value);
const requireText = (value: string, label: string): void => {
  if (typeof value !== "string" || !value.trim()) throw new Error(label + " is required");
};
const canonicalJson = (value: unknown): string => {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object") return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).sort(([a],[b]) => a.localeCompare(b))
        .map(([key,nested]) => [key,normalize(nested)]),
    );
    return item;
  };
  return JSON.stringify(normalize(value));
};
const orderFrom = (row: Row): PurchaseOrder => ({
  id: String(row.id), ownerId: String(row.owner_id), projectId: String(row.project_id),
  rfqId: String(row.rfq_id), quoteId: String(row.quote_id), supplierId: String(row.supplier_id),
  currency: String(row.currency), status: "approved_pending_dispatch",
  approvedAt: iso(row.approved_at), approvedBy: String(row.approved_by),
  approvalRationale: String(row.approval_rationale),
  rfqSnapshot: parseJson(row.rfq_snapshot_json),
  quoteSnapshot: parseJson(row.quote_snapshot_json),
  assessmentSnapshot: parseJson(row.assessment_snapshot_json),
});
const routeFrom = (row: Row): VerifiedSupplierDeliveryRoute => {
  const config = parseJson<Record<string, unknown>>(row.route_json);
  const providerConfigRef = config?.providerConfigRef;
  const providerIdentity = row.provider_identity;
  if (!config || Array.isArray(config) || typeof providerConfigRef !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(providerConfigRef) ||
      Object.keys(config).some((key) => key !== "providerConfigRef") ||
      typeof providerIdentity !== "string" || !providerIdentity.trim()) {
    throw new Error("Verified supplier route has an invalid provider configuration reference");
  }
  return {
    supplierId: String(row.supplier_id), routeId: String(row.id),
    channel: row.channel as VerifiedSupplierDeliveryRoute["channel"],
    verifiedAt: iso(row.verified_at), validUntil: nullableIso(row.valid_until),
    active: Boolean(row.active), providerConfigRef, providerIdentity: providerIdentity.trim(),
  };
};
const recordFrom = (row: Row): PurchaseOrderDispatchRecord => ({
  dispatchId: String(row.dispatch_id), idempotencyKey: String(row.idempotency_key),
  ownerId: String(row.owner_id), projectId: String(row.project_id),
  requestedBy: String(row.requested_by), requestedAt: iso(row.requested_at),
  purchaseOrderId: String(row.purchase_order_id), routeId: String(row.route_id),
  supplierId: String(row.supplier_id),
  channel: row.channel as VerifiedSupplierDeliveryRoute["channel"],
  routeSnapshot: parseJson(row.route_snapshot_json),
  orderSnapshot: parseJson(row.order_snapshot_json),
  state: String(row.state) as PurchaseOrderDispatchRecord["state"],
});
const writeAudit = async (client: BimSqlClient, command: PurchaseOrderDispatchCommand, supplierId: string) => {
  await client.query(
    `INSERT INTO buildverse_market_audit_events
      (actor_user_id,project_id,action,resource_type,resource_id,details)
     VALUES($1,$2,'market.purchase_order.dispatch_queued','purchase_order_dispatch',$3,$4::jsonb)`,
    [command.requestedBy,command.projectId,command.dispatchId,JSON.stringify({
      purchaseOrderId:command.purchaseOrderId,supplierId,routeId:command.routeId,
      channel:"queued",state:"queued",
    })],
  );
};

/** Builds the dispatch snapshot from PostgreSQL; no commercial snapshot is accepted from the client. */
export class PostgresPurchaseOrderDispatchRepository implements PurchaseOrderDispatchRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async enqueue(command: PurchaseOrderDispatchCommand): Promise<PurchaseOrderDispatchRecord> {
    for (const [value,label] of [
      [command.dispatchId,"Dispatch id"],[command.idempotencyKey,"Idempotency key"],
      [command.ownerId,"Owner id"],[command.projectId,"Project id"],
      [command.requestedBy,"Requester"],[command.purchaseOrderId,"Purchase order id"],
      [command.routeId,"Route id"],
    ] as const) requireText(value,label);
    if (command.dispatchId.length > 128 || command.idempotencyKey.length > 128 ||
        command.purchaseOrderId.length > 128 || command.routeId.length > 128 ||
        !Number.isFinite(Date.parse(command.requestedAt))) {
      throw new Error("Purchase order dispatch command is invalid");
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const membership = await client.query<{role:string}>(
        `SELECT m.role FROM buildverse_project_memberships m
          JOIN buildverse_projects p ON p.id=m.project_id AND p.owner_id=$3
          JOIN buildverse_account_credentials a ON a.user_id=m.user_id AND a.status='active'
         WHERE m.project_id=$1 AND m.user_id=$2 AND m.model_id IS NULL
           AND m.revoked_at IS NULL AND m.role IN ('owner','admin','editor')
         LIMIT 1 FOR UPDATE OF m`,
        [command.projectId,command.requestedBy,command.ownerId],
      );
      if (!membership.rows[0]) throw new Error("Forbidden: active project editor membership required");

      const payloadHash = createHash("sha256").update(canonicalJson({
        purchaseOrderId:command.purchaseOrderId,routeId:command.routeId,requestedBy:command.requestedBy,
      }),"utf8").digest("hex");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        command.ownerId+":"+command.projectId+":purchase-order-dispatch:"+command.idempotencyKey,
      ]);
      const existing = await client.query<Row>(
        `SELECT * FROM buildverse_purchase_order_dispatch_outbox
          WHERE owner_id=$1 AND project_id=$2 AND idempotency_key=$3 FOR UPDATE`,
        [command.ownerId,command.projectId,command.idempotencyKey],
      );
      if (existing.rows[0]) {
        const previous = existing.rows[0];
        if (String(previous.purchase_order_id) !== command.purchaseOrderId ||
            String(previous.route_id) !== command.routeId ||
            String(previous.requested_by) !== command.requestedBy ||
            String(previous.payload_sha256).trim() !== payloadHash) {
          throw new Error("Purchase order dispatch idempotency key was reused with a different payload");
        }
        await client.query("COMMIT");
        return recordFrom(previous);
      }

      const orderResult = await client.query<Row>(
        `SELECT * FROM buildverse_purchase_orders
          WHERE id=$1 AND owner_id=$2 AND project_id=$3
          FOR UPDATE`,
        [command.purchaseOrderId,command.ownerId,command.projectId],
      );
      const orderRow = orderResult.rows[0];
      if (!orderRow) throw new Error("Approved purchase order not found in the authorized project");
      if (orderRow.status !== "approved_pending_dispatch") {
        throw new Error("Purchase order is not awaiting dispatch");
      }
      const order = orderFrom(orderRow);
      const routeResult = await client.query<Row>(
        `SELECT r.id,r.supplier_id,r.channel,r.verified_at,r.valid_until,r.active,r.route_json,r.provider_identity
           FROM buildverse_supplier_delivery_routes r
           JOIN buildverse_market_suppliers s ON s.id=r.supplier_id
          WHERE r.id=$1 AND r.supplier_id=$2 AND r.active=TRUE
            AND r.provider_identity IS NOT NULL AND r.verified_at <= $3
            AND (r.valid_until IS NULL OR r.valid_until > $3)
            AND s.verification_status='verified'
            AND s.legal_verification_result='verified'
            AND s.legal_verification_id IS NOT NULL
            AND s.legal_verification_valid_until > $3
            AND EXISTS (
              SELECT 1 FROM buildverse_supplier_legal_verifications v
               WHERE v.verification_id=s.legal_verification_id
                 AND v.supplier_id=s.id AND v.result='verified'
                 AND v.revoked_at IS NULL AND v.valid_until > $3
                 AND v.source_system=s.legal_verification_source
                 AND v.checked_at=s.legal_verification_checked_at
                 AND v.valid_until=s.legal_verification_valid_until
            )
          FOR SHARE OF r,s`,
        [command.routeId,order.supplierId,command.requestedAt],
      );
      if (!routeResult.rows[0]) throw new Error("Verified active supplier delivery route not found for this purchase order");
      const route = routeFrom(routeResult.rows[0]);
      if (!route.active || Date.parse(route.verifiedAt) > Date.parse(command.requestedAt) ||
          (route.validUntil && Date.parse(route.validUntil) <= Date.parse(command.requestedAt))) {
        throw new Error("Verified supplier delivery route is not valid at dispatch time");
      }

      const inserted = await client.query<Row>(
        `INSERT INTO buildverse_purchase_order_dispatch_outbox
          (dispatch_id,owner_id,project_id,purchase_order_id,supplier_id,route_id,channel,
           idempotency_key,payload_sha256,requested_by,requested_at,route_snapshot_json,order_snapshot_json,
           state,available_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'queued',$11)
         RETURNING *`,
        [command.dispatchId,command.ownerId,command.projectId,order.id,order.supplierId,
          route.routeId,route.channel,command.idempotencyKey,payloadHash,command.requestedBy,command.requestedAt,
          route,order],
      );
      await writeAudit(client,command,order.supplierId);
      await client.query("COMMIT");
      return recordFrom(inserted.rows[0]);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original failure */ }
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new Error("Purchase order already has a dispatch or the idempotency key is already in use");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async listForProject(input: { ownerId: string; projectId: string; actorId: string }): Promise<PurchaseOrderDispatchRecord[]> {
    const client = await this.pool.connect();
    try {
      const access = await client.query<{ role: string }>(
        `SELECT m.role FROM buildverse_project_memberships m
          JOIN buildverse_projects p ON p.id=m.project_id AND p.owner_id=$2
          JOIN buildverse_account_credentials a ON a.user_id=m.user_id AND a.status='active'
         WHERE m.project_id=$1 AND m.user_id=$3 AND m.model_id IS NULL
           AND m.revoked_at IS NULL AND m.role IN ('owner','admin','editor','viewer')
         LIMIT 1`,
        [input.projectId,input.ownerId,input.actorId],
      );
      if (!access.rows[0]) throw new Error("Forbidden: active project membership required");
      const result = await client.query<Row>(
        `SELECT * FROM buildverse_purchase_order_dispatch_outbox
          WHERE owner_id=$1 AND project_id=$2
          ORDER BY requested_at DESC,dispatch_id ASC`,
        [input.ownerId,input.projectId],
      );
      return result.rows.map(recordFrom);
    } finally { client.release(); }
  }
}
