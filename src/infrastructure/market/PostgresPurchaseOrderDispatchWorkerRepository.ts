import type {
  PurchaseOrderDispatchJob,
  PurchaseOrderDispatchReceipt,
  PurchaseOrderDispatchWorkerRepository,
} from "@/application/ports/PurchaseOrderDispatchWorker";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { VerifiedSupplierDeliveryRoute } from "@/application/ports/ProcurementDispatchRepository";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const parseJson = <T>(value: unknown): T => typeof value === "string" ? JSON.parse(value) as T : value as T;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const nullableIso = (value: unknown): string | null => value == null ? null : iso(value);
const requireText = (value: string, label: string): void => { if (!value.trim()) throw new Error(label + " is required"); };
const jobFrom = (row: Row): PurchaseOrderDispatchJob => ({
  dispatchId: String(row.dispatch_id), idempotencyKey: String(row.idempotency_key),
  ownerId: String(row.owner_id), projectId: String(row.project_id),
  requestedBy: String(row.requested_by), requestedAt: iso(row.requested_at),
  purchaseOrderId: String(row.purchase_order_id), supplierId: String(row.supplier_id),
  routeId: String(row.route_id), channel: row.channel as VerifiedSupplierDeliveryRoute["channel"],
  routeSnapshot: { ...parseJson<VerifiedSupplierDeliveryRoute>(row.route_snapshot_json), active:
    Boolean(parseJson<VerifiedSupplierDeliveryRoute>(row.route_snapshot_json).active) && row.route_current !== false },
  orderSnapshot: parseJson<PurchaseOrder>(row.order_snapshot_json),
  state: row.state as PurchaseOrderDispatchJob["state"], attempt: Number(row.attempt),
  availableAt: iso(row.available_at), leaseToken: row.lease_token == null ? null : String(row.lease_token),
  leaseExpiresAt: nullableIso(row.lease_expires_at),
  providerMessageId: row.provider_message_id == null ? null : String(row.provider_message_id),
  deliveredAt: nullableIso(row.delivered_at), lastErrorCode: row.last_error_code == null ? null : String(row.last_error_code),
});
const audit = async (client: BimSqlClient, job: PurchaseOrderDispatchJob, action: string, details: unknown) => {
  await client.query(
    `INSERT INTO buildverse_market_audit_events
      (actor_user_id,project_id,action,resource_type,resource_id,details)
     VALUES($1,$2,$3,'purchase_order_dispatch',$4,$5::jsonb)`,
    [job.requestedBy,job.projectId,action,job.dispatchId,JSON.stringify(details)],
  );
};

/** Worker-only CAS repository for the distinct purchase-order dispatch outbox. */
export class PostgresPurchaseOrderDispatchWorkerRepository implements PurchaseOrderDispatchWorkerRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async claimDue(input: { now: string; leaseToken: string; leaseExpiresAt: string }): Promise<PurchaseOrderDispatchJob | null> {
    requireText(input.leaseToken,"Lease token");
    const now=Date.parse(input.now), expiry=Date.parse(input.leaseExpiresAt);
    if(!Number.isFinite(now)||!Number.isFinite(expiry)||expiry<=now)throw new Error("A valid future worker lease expiry is required");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      const expired=await client.query<Row>(
        `UPDATE buildverse_purchase_order_dispatch_outbox
            SET state='delivery_unknown',lease_token=NULL,lease_expires_at=NULL,
                last_error_code='WORKER_LEASE_EXPIRED',updated_at=$1
          WHERE state='processing' AND lease_expires_at <= $1
          RETURNING *`,
        [input.now],
      );
      for(const row of expired.rows){
        const job=jobFrom(row);
        await audit(client,job,"market.purchase_order.delivery_unknown",{
          errorCode:"WORKER_LEASE_EXPIRED",attempt:job.attempt,automaticRetryBlocked:true,
        });
      }
      const result=await client.query<Row>(
        `WITH candidate AS (
           SELECT o.dispatch_id,
             EXISTS (
               SELECT 1 FROM buildverse_supplier_delivery_routes r
                JOIN buildverse_market_suppliers s ON s.id=r.supplier_id
                WHERE r.id=o.route_id AND r.supplier_id=o.supplier_id AND r.channel=o.channel
                  AND r.active=TRUE AND r.provider_identity IS NOT NULL AND length(trim(r.provider_identity))>0
                  AND r.verified_at <= $1 AND (r.valid_until IS NULL OR r.valid_until > $1)
                  AND s.verification_status='verified' AND s.legal_verification_result='verified'
                  AND s.legal_verification_id IS NOT NULL AND s.legal_verification_valid_until > $1
                  AND EXISTS (
                    SELECT 1 FROM buildverse_supplier_legal_verifications v
                     WHERE v.verification_id=s.legal_verification_id AND v.supplier_id=s.id
                       AND v.result='verified' AND v.revoked_at IS NULL AND v.valid_until > $1
                       AND v.source_system=s.legal_verification_source
                       AND v.checked_at=s.legal_verification_checked_at
                       AND v.valid_until=s.legal_verification_valid_until
                  )
             ) AS route_current
            FROM buildverse_purchase_order_dispatch_outbox o
           WHERE o.state='queued' AND o.available_at <= $1
           ORDER BY o.available_at,o.created_at,o.dispatch_id
           FOR UPDATE OF o SKIP LOCKED LIMIT 1
         )
         UPDATE buildverse_purchase_order_dispatch_outbox o
            SET state='processing',attempt=o.attempt+1,lease_token=$2,lease_expires_at=$3,
                last_error_code=NULL,updated_at=$1
           FROM candidate c WHERE o.dispatch_id=c.dispatch_id
         RETURNING o.*,c.route_current`,
        [input.now,input.leaseToken,input.leaseExpiresAt],
      );
      await client.query("COMMIT");
      return result.rows[0]?jobFrom(result.rows[0]):null;
    } catch(error) { try{await client.query("ROLLBACK");}catch{/* preserve */} throw error; }
    finally { client.release(); }
  }

  async renewLease(input: { dispatchId:string; leaseToken:string; now:string; leaseExpiresAt:string }): Promise<boolean> {
    requireText(input.dispatchId,"Dispatch id");requireText(input.leaseToken,"Lease token");
    const now=Date.parse(input.now),expiry=Date.parse(input.leaseExpiresAt);
    if(!Number.isFinite(now)||!Number.isFinite(expiry)||expiry<=now)throw new Error("A valid future lease expiry is required");
    const client=await this.pool.connect();
    try{
      const result=await client.query(
        `UPDATE buildverse_purchase_order_dispatch_outbox
            SET lease_expires_at=$4,updated_at=$3
          WHERE dispatch_id=$1 AND lease_token=$2 AND state='processing'
            AND lease_expires_at>$3 AND $4>lease_expires_at
          RETURNING dispatch_id`,
        [input.dispatchId,input.leaseToken,input.now,input.leaseExpiresAt],
      );
      return result.rowCount===1;
    }finally{client.release();}
  }

  async markDelivered(input: { dispatchId:string; leaseToken:string; receipt:PurchaseOrderDispatchReceipt; processedAt:string }): Promise<PurchaseOrderDispatchJob> {
    requireText(input.dispatchId,"Dispatch id");requireText(input.leaseToken,"Lease token");
    requireText(input.receipt.providerMessageId,"Provider message id");
    requireText(input.receipt.providerIdentity,"Verified provider identity");
    requireText(input.receipt.verificationMethod,"Receipt verification method");
    requireText(input.receipt.evidenceReference,"Receipt evidence reference");
    if(!Number.isFinite(Date.parse(input.processedAt))||!Number.isFinite(Date.parse(input.receipt.acceptedAt))||
       !Number.isFinite(Date.parse(input.receipt.verifiedAt))||Date.parse(input.receipt.verifiedAt)<Date.parse(input.receipt.acceptedAt)||
       Date.parse(input.receipt.verifiedAt)>Date.parse(input.processedAt))throw new Error("Verified receipt timestamps must be valid and ordered");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      const result=await client.query<Row>(
        `UPDATE buildverse_purchase_order_dispatch_outbox
            SET state='delivered',provider_message_id=$3,delivered_at=$4,
                provider_identity=$7,verification_method=$8,evidence_reference=$9,receipt_verified_at=$10,
                lease_token=NULL,lease_expires_at=NULL,updated_at=$5
          WHERE dispatch_id=$1 AND lease_token=$2 AND state='processing'
            AND channel=$6 AND lease_expires_at>$5
          RETURNING *`,
        [input.dispatchId,input.leaseToken,input.receipt.providerMessageId,input.receipt.acceptedAt,input.processedAt,input.receipt.channel,
         input.receipt.providerIdentity,input.receipt.verificationMethod,input.receipt.evidenceReference,input.receipt.verifiedAt],
      );
      if(result.rowCount!==1||!result.rows[0])throw new Error("Purchase order dispatch lease lost or receipt channel mismatch");
      const job=jobFrom(result.rows[0]);
      await audit(client,job,"market.purchase_order.message_delivered",{
        providerMessageId:input.receipt.providerMessageId,acceptedAt:input.receipt.acceptedAt,attempt:job.attempt,
        providerIdentity:input.receipt.providerIdentity,verificationMethod:input.receipt.verificationMethod,
        evidenceReference:input.receipt.evidenceReference,verifiedAt:input.receipt.verifiedAt,
      });
      await client.query("COMMIT");
      return job;
    }catch(error){try{await client.query("ROLLBACK");}catch{/* preserve */}throw error;}
    finally{client.release();}
  }

  private async transition(input:{dispatchId:string;leaseToken:string;errorCode:string;at:string},state:"delivery_unknown"|"permanent_failed"):Promise<PurchaseOrderDispatchJob>{
    requireText(input.dispatchId,"Dispatch id");requireText(input.leaseToken,"Lease token");requireText(input.errorCode,"Error code");
    if(!Number.isFinite(Date.parse(input.at)))throw new Error("Worker transition timestamp must be valid");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      const result=await client.query<Row>(
        `UPDATE buildverse_purchase_order_dispatch_outbox
            SET state=$3,last_error_code=$4,lease_token=NULL,lease_expires_at=NULL,updated_at=$5
          WHERE dispatch_id=$1 AND lease_token=$2 AND state='processing' AND lease_expires_at>$5
          RETURNING *`,
        [input.dispatchId,input.leaseToken,state,input.errorCode,input.at],
      );
      if(result.rowCount!==1||!result.rows[0])throw new Error("Purchase order dispatch lease lost or job is no longer processing");
      const job=jobFrom(result.rows[0]);
      await audit(client,job,state==="delivery_unknown"?"market.purchase_order.delivery_unknown":"market.purchase_order.delivery_failed",{
        errorCode:input.errorCode,attempt:job.attempt,automaticRetryBlocked:state==="delivery_unknown",
      });
      await client.query("COMMIT");
      return job;
    }catch(error){try{await client.query("ROLLBACK");}catch{/* preserve */}throw error;}
    finally{client.release();}
  }
  markDeliveryUnknown(input:{dispatchId:string;leaseToken:string;errorCode:string;failedAt:string}):Promise<PurchaseOrderDispatchJob>{
    return this.transition({dispatchId:input.dispatchId,leaseToken:input.leaseToken,errorCode:input.errorCode,at:input.failedAt},"delivery_unknown");
  }
  markPermanentFailed(input:{dispatchId:string;leaseToken:string;errorCode:string;failedAt:string}):Promise<PurchaseOrderDispatchJob>{
    return this.transition({dispatchId:input.dispatchId,leaseToken:input.leaseToken,errorCode:input.errorCode,at:input.failedAt},"permanent_failed");
  }
}
