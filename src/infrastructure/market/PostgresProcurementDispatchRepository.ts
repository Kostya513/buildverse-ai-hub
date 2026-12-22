import type { ProcurementDispatchRepository, ProcurementDispatchCommand, ProcurementDispatchOutboxRecord, VerifiedSupplierDeliveryRoute } from "@/application/ports/ProcurementDispatchRepository";
import type { ProcurementDispatchJob, ProcurementDispatchWorkerRepository, ProcurementDeliveryReceipt } from "@/application/ports/ProcurementDispatchWorker";
import type { SupplierDeliveryRouteRepository } from "@/application/use-cases/QueueProcurementDispatch";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const parseJson = <T>(value: unknown): T => typeof value === "string" ? JSON.parse(value) as T : value as T;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const nullableIso = (value: unknown): string | null => value == null ? null : iso(value);
const requireText = (value: string, label: string): void => { if (!value.trim()) throw new Error(label + " is required"); };
const routeFrom = (row: Row): VerifiedSupplierDeliveryRoute => ({
  supplierId: String(row.supplier_id), routeId: String(row.id),
  channel: row.channel as VerifiedSupplierDeliveryRoute["channel"],
  verifiedAt: iso(row.verified_at), validUntil: nullableIso(row.valid_until),
  active: Boolean(row.active),
});
const commandFrom = (row: Row): ProcurementDispatchCommand => ({
  idempotencyKey: String(row.idempotency_key), dispatchId: String(row.dispatch_id),
  ownerId: String(row.owner_id), projectId: String(row.project_id),
  requestedBy: String(row.requested_by), requestedAt: iso(row.requested_at),
  route: {
    supplierId: String(row.supplier_id), routeId: String(row.route_id),
    channel: row.channel as VerifiedSupplierDeliveryRoute["channel"],
    verifiedAt: iso(row.route_verified_at), validUntil: nullableIso(row.route_valid_until), active: true,
  },
  rfqSnapshot: parseJson(row.rfq_snapshot),
});
const jobFrom = (row: Row): ProcurementDispatchJob => ({
  ...commandFrom(row),
  state: row.state as ProcurementDispatchJob["state"],
  attempt: Number(row.attempt), availableAt: iso(row.available_at),
  leaseToken: row.lease_token == null ? null : String(row.lease_token),
  leaseExpiresAt: nullableIso(row.lease_expires_at),
  providerMessageId: row.provider_message_id == null ? null : String(row.provider_message_id),
  deliveredAt: nullableIso(row.delivered_at),
  lastErrorCode: row.last_error_code == null ? null : String(row.last_error_code),
});
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const audit = async (client: BimSqlClient, actor: string, project: string, action: string, id: string, details: unknown) => {
  await client.query(
    `INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details)
     VALUES($1,$2,$3,'procurement_dispatch',$4,$5::jsonb)`,
    [actor, project, action, id, JSON.stringify(details)],
  );
};

/** Reads only currently verified, active supplier routes; callers still validate the RFQ supplier. */
export class PostgresSupplierDeliveryRouteRepository implements SupplierDeliveryRouteRepository {
  constructor(private readonly pool: BimSqlPool, private readonly now: () => Date = () => new Date()) {}
  async getVerifiedActiveRoute(supplierId: string): Promise<VerifiedSupplierDeliveryRoute | null> {
    requireText(supplierId, "Supplier id");
    const now = this.now();
    if (!Number.isFinite(now.getTime())) throw new Error("Route repository clock is invalid");
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        `SELECT id,supplier_id,channel,verified_at,valid_until,active,route_json
           FROM buildverse_supplier_delivery_routes
          WHERE supplier_id=$1 AND active=TRUE AND verified_at <= $2
            AND (valid_until IS NULL OR valid_until > $2)
          ORDER BY verified_at DESC,id LIMIT 1`,
        [supplierId, now],
      );
      return result.rows[0] ? routeFrom(result.rows[0]) : null;
    } finally { client.release(); }
  }
}

/** Atomically stores immutable RFQ/route snapshots and a tenant-scoped outbox key. */
export class PostgresProcurementDispatchRepository implements ProcurementDispatchRepository {
  constructor(private readonly pool: BimSqlPool) {}
  async enqueue(command: ProcurementDispatchCommand): Promise<ProcurementDispatchOutboxRecord> {
    for (const [value,label] of [[command.idempotencyKey,"Idempotency key"],[command.dispatchId,"Dispatch id"],[command.ownerId,"Owner id"],[command.projectId,"Project id"],[command.requestedBy,"Requester"],[command.route.supplierId,"Route supplier"],[command.route.routeId,"Route id"]] as const) requireText(value,label);
    if (!Number.isFinite(Date.parse(command.requestedAt)) || command.route.supplierId !== command.rfqSnapshot.supplierId ||
        command.rfqSnapshot.ownerId !== command.ownerId || command.rfqSnapshot.projectId !== command.projectId ||
        command.rfqSnapshot.id.trim() === "" || command.rfqSnapshot.status !== "draft" || command.rfqSnapshot.sentAt !== null) {
      throw new Error("Dispatch snapshot, route and project scope are inconsistent");
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const membership = await client.query<{role:string}>(
        `SELECT role FROM buildverse_project_memberships WHERE project_id=$1 AND user_id=$2
          AND model_id IS NULL AND revoked_at IS NULL AND role IN ('owner','admin','editor')
          ORDER BY CASE role WHEN 'owner' THEN 3 WHEN 'admin' THEN 2 ELSE 1 END DESC LIMIT 1 FOR UPDATE`,
        [command.projectId, command.requestedBy],
      );
      if (!membership.rows[0]) throw new Error("Forbidden: active project editor membership required");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[`${command.ownerId}:${command.projectId}:dispatch:${command.idempotencyKey}`]);
      const existing = await client.query<Row>(
        `SELECT o.*,r.verified_at AS route_verified_at,r.valid_until AS route_valid_until
           FROM buildverse_procurement_dispatch_outbox o
           JOIN buildverse_supplier_delivery_routes r ON r.supplier_id=o.supplier_id AND r.id=o.route_id
          WHERE o.owner_id=$1 AND o.project_id=$2 AND o.idempotency_key=$3 FOR UPDATE OF o`,
        [command.ownerId,command.projectId,command.idempotencyKey],
      );
      if (existing.rows[0]) {
        const previous = commandFrom(existing.rows[0]);
        if (previous.dispatchId !== command.dispatchId || previous.requestedBy !== command.requestedBy ||
            previous.requestedAt !== new Date(command.requestedAt).toISOString() ||
            !sameJson(previous.route,command.route) || !sameJson(previous.rfqSnapshot,command.rfqSnapshot)) {
          throw new Error("Dispatch idempotency key was reused with a different payload");
        }
        await client.query("COMMIT");
        return { ...previous, status: "queued" };
      }
      const route = await client.query<Row>(
        `SELECT id,supplier_id,channel,verified_at,valid_until,active FROM buildverse_supplier_delivery_routes
          WHERE id=$1 AND supplier_id=$2 AND active=TRUE AND verified_at <= $3
            AND (valid_until IS NULL OR valid_until > $3) FOR SHARE`,
        [command.route.routeId,command.route.supplierId,command.requestedAt],
      );
      if (!route.rows[0] || routeFrom(route.rows[0]).channel !== command.route.channel) throw new Error("Verified supplier route is no longer active");
      await client.query(
        `INSERT INTO buildverse_procurement_dispatch_outbox
          (dispatch_id,idempotency_key,owner_id,project_id,rfq_id,requested_by,requested_at,supplier_id,
           route_id,channel,route_snapshot,rfq_snapshot,state,available_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,'queued',$7)`,
        [command.dispatchId,command.idempotencyKey,command.ownerId,command.projectId,command.rfqSnapshot.id,
          command.requestedBy,command.requestedAt,command.route.supplierId,command.route.routeId,
          command.route.channel,JSON.stringify(command.route),JSON.stringify(command.rfqSnapshot)],
      );
      await audit(client,command.requestedBy,command.projectId,"procurement.rfq.dispatch_queued",command.dispatchId,
        {rfqId:command.rfqSnapshot.id,supplierId:command.route.supplierId,routeId:command.route.routeId});
      await client.query("COMMIT");
      return { ...command, status: "queued" };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }
}

/** Lease/CAS worker persistence. Provider delivery remains at-least-once across remote/database crashes. */
export class PostgresProcurementDispatchWorkerRepository implements ProcurementDispatchWorkerRepository {
  constructor(private readonly pool: BimSqlPool) {}
  async claimDue(input:{now:string;leaseToken:string;leaseExpiresAt:string}):Promise<ProcurementDispatchJob|null> {
    requireText(input.leaseToken,"Lease token");
    const now=Date.parse(input.now), expiry=Date.parse(input.leaseExpiresAt);
    if (!Number.isFinite(now)||!Number.isFinite(expiry)||expiry<=now) throw new Error("A valid future worker lease expiry is required");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result=await client.query<Row>(
        `WITH candidate AS (
           SELECT dispatch_id FROM buildverse_procurement_dispatch_outbox
            WHERE (state IN ('queued','retryable_failed') AND available_at <= $1)
               OR (state='processing' AND lease_expires_at <= $1)
            ORDER BY available_at,created_at,dispatch_id
            FOR UPDATE SKIP LOCKED LIMIT 1
         )
         UPDATE buildverse_procurement_dispatch_outbox o
            SET state='processing',attempt=o.attempt+1,lease_token=$2,lease_expires_at=$3,
                provider_message_id=NULL,delivered_at=NULL,last_error_code=NULL,updated_at=$1
           FROM candidate c WHERE o.dispatch_id=c.dispatch_id
         RETURNING o.*,(SELECT verified_at FROM buildverse_supplier_delivery_routes r WHERE r.id=o.route_id) AS route_verified_at,
                   (SELECT valid_until FROM buildverse_supplier_delivery_routes r WHERE r.id=o.route_id) AS route_valid_until`,
        [input.now,input.leaseToken,input.leaseExpiresAt],
      );
      await client.query("COMMIT");
      return result.rows[0]?jobFrom(result.rows[0]):null;
    } catch(error) { try{await client.query("ROLLBACK");}catch{/* preserve */} throw error; }
    finally { client.release(); }
  }
  async markDelivered(input:{dispatchId:string;leaseToken:string;receipt:ProcurementDeliveryReceipt;processedAt:string}):Promise<ProcurementDispatchJob> {
    requireText(input.dispatchId,"Dispatch id");requireText(input.leaseToken,"Lease token");requireText(input.receipt.providerMessageId,"Provider message id");
    if(!Number.isFinite(Date.parse(input.processedAt))||!Number.isFinite(Date.parse(input.receipt.acceptedAt)))throw new Error("Delivery receipt timestamps must be valid");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result=await client.query<Row>(
        `UPDATE buildverse_procurement_dispatch_outbox
            SET state='delivered',provider_message_id=$3,delivered_at=$4,lease_token=NULL,lease_expires_at=NULL,updated_at=$5
          WHERE dispatch_id=$1 AND lease_token=$2 AND state='processing' AND channel=$6
          RETURNING *, (SELECT verified_at FROM buildverse_supplier_delivery_routes r WHERE r.id=route_id) AS route_verified_at,
                       (SELECT valid_until FROM buildverse_supplier_delivery_routes r WHERE r.id=route_id) AS route_valid_until`,
        [input.dispatchId,input.leaseToken,input.receipt.providerMessageId,input.receipt.acceptedAt,input.processedAt,input.receipt.channel],
      );
      if(result.rowCount!==1||!result.rows[0])throw new Error("Dispatch lease was lost or provider receipt channel mismatched");
      const job=jobFrom(result.rows[0]);
      await audit(client,job.requestedBy,job.projectId,"procurement.rfq.delivered",job.dispatchId,
        {providerMessageId:input.receipt.providerMessageId,acceptedAt:input.receipt.acceptedAt,attempt:job.attempt});
      await client.query("COMMIT");
      return job;
    } catch(error) { try{await client.query("ROLLBACK");}catch{/* preserve */} throw error; }
    finally { client.release(); }
  }
  async markFailed(input:{dispatchId:string;leaseToken:string;errorCode:string;retryable:boolean;failedAt:string;nextAttemptAt:string|null}):Promise<ProcurementDispatchJob> {
    requireText(input.dispatchId,"Dispatch id");requireText(input.leaseToken,"Lease token");requireText(input.errorCode,"Error code");
    const failed=Date.parse(input.failedAt), next=input.nextAttemptAt===null?NaN:Date.parse(input.nextAttemptAt);
    if(!Number.isFinite(failed)||(input.retryable&&(!Number.isFinite(next)||next<=failed))||(!input.retryable&&input.nextAttemptAt!==null))throw new Error("Retryable failure must schedule a future attempt; permanent failure cannot schedule one");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result=await client.query<Row>(
        `UPDATE buildverse_procurement_dispatch_outbox
            SET state=$3,available_at=CASE WHEN $3='retryable_failed' THEN $4 ELSE available_at END,
                lease_token=NULL,lease_expires_at=NULL,last_error_code=$5,updated_at=$6
          WHERE dispatch_id=$1 AND lease_token=$2 AND state='processing'
          RETURNING *, (SELECT verified_at FROM buildverse_supplier_delivery_routes r WHERE r.id=route_id) AS route_verified_at,
                       (SELECT valid_until FROM buildverse_supplier_delivery_routes r WHERE r.id=route_id) AS route_valid_until`,
        [input.dispatchId,input.leaseToken,input.retryable?"retryable_failed":"permanent_failed",input.nextAttemptAt,input.errorCode,input.failedAt],
      );
      if(result.rowCount!==1||!result.rows[0])throw new Error("Dispatch lease was lost or job is no longer processing");
      const job=jobFrom(result.rows[0]);
      await audit(client,job.requestedBy,job.projectId,input.retryable?"procurement.rfq.retry_scheduled":"procurement.rfq.delivery_failed",
        job.dispatchId,{errorCode:input.errorCode,attempt:job.attempt,nextAttemptAt:input.nextAttemptAt});
      await client.query("COMMIT");
      return job;
    } catch(error) { try{await client.query("ROLLBACK");}catch{/* preserve */} throw error; }
    finally { client.release(); }
  }
}
