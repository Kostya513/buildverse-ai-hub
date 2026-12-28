import { randomUUID } from "node:crypto";
import type { SupplierOfferDraft, SupplierOfferRepository } from "@/application/ports/SupplierOfferRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const iso=(value:unknown):string=>value instanceof Date?value.toISOString():new Date(String(value)).toISOString();
const mapOffer=(r:Row):SupplierOfferDraft=>({
  id:String(r.id),supplierId:String(r.supplier_id),productId:String(r.product_id),
  sourceType:r.source_type as SupplierOfferDraft["sourceType"],sourceReference:String(r.source_reference),
  observedAt:iso(r.observed_at),validUntil:iso(r.valid_until),
  priceMinor:Number(r.price_minor),currency:String(r.currency).trim(),unit:String(r.unit),
  taxRatePercent:r.tax_rate_percent==null?null:Number(r.tax_rate_percent),taxIncluded:Boolean(r.tax_included),
  availability:r.availability as SupplierOfferDraft["availability"],leadTimeDays:r.lead_time_days==null?null:Number(r.lead_time_days),
  deliveryRegion:String(r.delivery_region),deliveryTerms:r.delivery_terms==null?null:String(r.delivery_terms),
  verificationStatus:"unverified",publicationStatus:"draft",
});

/** Supplier-scoped draft offer storage; only independently verified offers can enter buyer discovery. */
export class PostgresSupplierOfferRepository implements SupplierOfferRepository {
  constructor(private readonly pool:BimSqlPool) {}

  private async assertPermission(client:Awaited<ReturnType<BimSqlPool["connect"]>>,supplierId:string,actorUserId:string,now:Date):Promise<void>{
    const access=await client.query(
      `SELECT s.id FROM buildverse_market_suppliers s
        JOIN buildverse_supplier_organization_memberships m
          ON m.supplier_id=s.id AND m.user_id=$2 AND m.status='active' AND m.role IN ('owner','admin','operator')
        JOIN buildverse_supplier_representative_authorities a
          ON a.supplier_id=s.id AND a.representative_user_id=m.user_id
         AND a.result='verified' AND a.revoked_at IS NULL
         AND a.authority_scope IN ('commercial_offers','organization_admin')
         AND a.effective_at<=$3 AND a.valid_until>$3 AND a.checked_at<=$3
        JOIN buildverse_supplier_representative_identity_verifications i
          ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id
         AND i.result='verified' AND i.revoked_at IS NULL AND i.checked_at<=$3 AND i.valid_until>$3
        JOIN buildverse_supplier_legal_verifications l
          ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id
         AND l.result='verified' AND l.revoked_at IS NULL AND l.checked_at<=$3 AND l.valid_until>$3
        WHERE s.id=$1 AND s.verification_status='verified'
          AND s.legal_verification_id=l.verification_id AND s.legal_verification_result='verified'
          AND s.legal_verification_source=l.source_system
          AND s.legal_verification_checked_at=l.checked_at
          AND s.legal_verification_valid_until=l.valid_until
        FOR SHARE OF s,m,a,i,l`,
      [supplierId,actorUserId,now],
    );
    if(!access.rows[0])throw new Error("Forbidden: current supplier identity, legal verification, membership and commercial authority are required");
  }

  async listDrafts(supplierId:string,actorUserId:string):Promise<SupplierOfferDraft[]>{
    if(!supplierId.trim()||!actorUserId.trim())throw new Error("Supplier and actor are required");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      await this.assertPermission(client,supplierId,actorUserId,new Date());
      const rows=await client.query<Row>(
        `SELECT o.* FROM buildverse_market_offers o
          JOIN buildverse_supplier_catalogue_entries e
            ON e.supplier_id=o.supplier_id AND e.product_id=o.product_id AND e.catalogue_status='published'
          JOIN buildverse_market_products p ON p.id=o.product_id AND p.publication_status='published'
          WHERE o.supplier_id=$1 AND o.publication_status='draft'
          ORDER BY o.updated_at DESC,o.id`,
        [supplierId],
      );
      await client.query("COMMIT");
      return rows.rows.map(mapOffer);
    }catch(error){try{await client.query("ROLLBACK")}catch(rollbackError){void rollbackError}throw error}
    finally{client.release()}
  }

  async createDraft(input:Parameters<SupplierOfferRepository["createDraft"]>[0]):Promise<{offer:SupplierOfferDraft;replayed:boolean}>{
    for(const [value,label] of [[input.supplierId,"Supplier id"],[input.productId,"Product id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"],[input.sourceReference,"Source reference"],[input.deliveryRegion,"Delivery region"],[input.currency,"Currency"],[input.unit,"Unit"]] as const){
      if(!value.trim())throw new Error(label+" is required");
    }
    if(input.idempotencyKey.length>128||!/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Supplier offer idempotency metadata is invalid");
    if(!["supplier_feed","manufacturer_catalog","manual_quote"].includes(input.sourceType))throw new Error("Supplier offer source type is invalid");
    if(!["in_stock","limited","on_order","out_of_stock","unknown"].includes(input.availability))throw new Error("Supplier offer availability is invalid");
    if(input.deliveryTerms!==null&&input.deliveryTerms.length>1000)throw new Error("Supplier offer delivery terms exceed their allowed length");
    if(!Number.isSafeInteger(input.priceMinor)||input.priceMinor<0)throw new Error("Offer price must be a non-negative safe integer");
    if(!/^[A-Z]{3}$/.test(input.currency))throw new Error("Offer currency must be an ISO 4217 code");
    if(input.unit.trim().length>40||input.deliveryRegion.trim().length>160||input.sourceReference.trim().length>1000)throw new Error("Supplier offer field exceeds its allowed length");
    if(input.taxRatePercent!==null&&(!Number.isFinite(input.taxRatePercent)||input.taxRatePercent<0||input.taxRatePercent>100))throw new Error("Offer tax rate is invalid");
    if(input.leadTimeDays!==null&&(!Number.isInteger(input.leadTimeDays)||input.leadTimeDays<0))throw new Error("Offer lead time is invalid");
    const now=new Date(input.now),validUntil=new Date(input.validUntil);
    if(!Number.isFinite(now.getTime())||!Number.isFinite(validUntil.getTime())||validUntil<=now)throw new Error("Offer validity must end after the current time");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["supplier-offer:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey]);
      await this.assertPermission(client,input.supplierId,input.actorUserId,now);
      const replay=await client.query<Row>(
        `SELECT offer_id,action,payload_sha256 FROM buildverse_supplier_offer_audit_events
          WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`,
        [input.supplierId,input.actorUserId,input.idempotencyKey],
      );
      if(replay.rows[0]){
        if(String(replay.rows[0].action)!=="supplier.offer.draft_created"||String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier offer idempotency conflict");
        const saved=await client.query<Row>("SELECT * FROM buildverse_market_offers WHERE id=$1 AND supplier_id=$2",[String(replay.rows[0].offer_id),input.supplierId]);
        if(!saved.rows[0])throw new Error("Supplier offer idempotency record has no offer");
        await client.query("COMMIT");return {offer:mapOffer(saved.rows[0]),replayed:true};
      }
      const product=await client.query<Row>(
        `SELECT p.id,p.declared_unit FROM buildverse_market_products p
          JOIN buildverse_supplier_catalogue_entries e ON e.product_id=p.id AND e.supplier_id=$2 AND e.catalogue_status='published'
          WHERE p.id=$1 AND p.publication_status='published' FOR SHARE OF p,e`,
        [input.productId,input.supplierId],
      );
      if(!product.rows[0])throw new Error("Published supplier catalogue product not found");
      if(String(product.rows[0].declared_unit).trim()!==input.unit.trim())throw new Error("Offer unit must match the canonical product unit");
      const offerId=randomUUID();
      const inserted=await client.query<Row>(
        `INSERT INTO buildverse_market_offers
          (id,supplier_id,product_id,source_type,source_reference,observed_at,valid_until,price_minor,currency,unit,
           tax_rate_percent,tax_included,availability,lead_time_days,delivery_region,delivery_terms,
           verification_status,publication_status,created_at,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'unverified','draft',$6,$6)
         RETURNING *`,
        [offerId,input.supplierId,input.productId,input.sourceType,input.sourceReference.trim(),now,validUntil,
          input.priceMinor,input.currency,input.unit.trim(),input.taxRatePercent,input.taxIncluded,input.availability,
          input.leadTimeDays,input.deliveryRegion.trim(),input.deliveryTerms?.trim()||null],
      );
      await client.query(
        `INSERT INTO buildverse_supplier_offer_audit_events
          (supplier_id,offer_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at)
         VALUES($1,$2,$3,'supplier.offer.draft_created',$4::jsonb,$5,$6,$7)`,
        [input.supplierId,offerId,input.actorUserId,JSON.stringify({productId:input.productId,priceMinor:input.priceMinor,currency:input.currency,validUntil:validUntil.toISOString()}),input.idempotencyKey,input.payloadSha256,now],
      );
      await client.query("COMMIT");
      return {offer:mapOffer(inserted.rows[0]),replayed:false};
    }catch(error){
      try{await client.query("ROLLBACK")}catch(rollbackError){void rollbackError}
      if(error&&typeof error==="object"&&"code"in error&&error.code==="23505")throw new Error("Supplier offer source reference is already in use");
      throw error;
    }finally{client.release()}
  }
}
