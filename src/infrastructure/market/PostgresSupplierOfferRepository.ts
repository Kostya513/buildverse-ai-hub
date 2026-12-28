import { createHash, randomUUID } from "node:crypto";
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
  verificationStatus:r.verification_status as SupplierOfferDraft["verificationStatus"],publicationStatus:r.publication_status as SupplierOfferDraft["publicationStatus"],
  revisionRootOfferId:r.revision_root_offer_id==null?undefined:String(r.revision_root_offer_id),
  revisionOfOfferId:r.revision_of_offer_id==null?null:String(r.revision_of_offer_id),
  revisionNumber:r.revision_number==null?undefined:Number(r.revision_number),
  revisionReason:r.revision_reason==null?null:String(r.revision_reason),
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

  async listAuthorizedSuppliers(actorUserId:string):Promise<Array<{id:string;legalName:string;displayName:string}>>{
    if(!actorUserId.trim())throw new Error("Actor is required");
    const client=await this.pool.connect();
    try{
      const rows=await client.query<Row>(
        `SELECT DISTINCT s.id,s.legal_name,s.display_name
           FROM buildverse_market_suppliers s
           JOIN buildverse_supplier_organization_memberships m ON m.supplier_id=s.id AND m.user_id=$1 AND m.status='active' AND m.role IN ('owner','admin','operator')
           JOIN buildverse_supplier_representative_authorities a ON a.supplier_id=s.id AND a.representative_user_id=m.user_id AND a.result='verified' AND a.revoked_at IS NULL AND a.authority_scope IN ('commercial_offers','organization_admin') AND a.effective_at<=now() AND a.valid_until>now() AND a.checked_at<=now()
           JOIN buildverse_supplier_representative_identity_verifications i ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id AND i.result='verified' AND i.revoked_at IS NULL AND i.checked_at<=now() AND i.valid_until>now()
           JOIN buildverse_supplier_legal_verifications l ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id AND l.result='verified' AND l.revoked_at IS NULL AND l.checked_at<=now() AND l.valid_until>now()
          WHERE s.verification_status='verified' AND s.legal_verification_id=l.verification_id AND s.legal_verification_result='verified' AND s.legal_verification_source=l.source_system AND s.legal_verification_checked_at=l.checked_at AND s.legal_verification_valid_until=l.valid_until
          ORDER BY s.display_name,s.id`,[actorUserId]);
      return rows.rows.map(row=>({id:String(row.id),legalName:String(row.legal_name),displayName:String(row.display_name)}));
    }finally{client.release()}
  }
  async listOffers(supplierId:string,actorUserId:string):Promise<SupplierOfferDraft[]>{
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
          WHERE o.supplier_id=$1
          ORDER BY o.updated_at DESC,o.id`,
        [supplierId],
      );
      await client.query("COMMIT");
      return rows.rows.map(mapOffer);
    }catch(error){try{await client.query("ROLLBACK")}catch(rollbackError){void rollbackError}throw error}
    finally{client.release()}
  }

  async confirmDraft(input:{supplierId:string;offerId:string;actorUserId:string;idempotencyKey:string;payloadSha256:string;now:string}):Promise<{offer:SupplierOfferDraft;replayed:boolean}>{
    for(const [value,label] of [[input.supplierId,"Supplier id"],[input.offerId,"Offer id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"]] as const){
      if(!value.trim())throw new Error(label+" is required");
    }
    if(input.idempotencyKey.length>128||!/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Supplier offer confirmation idempotency metadata is invalid");
    const now=new Date(input.now);
    if(!Number.isFinite(now.getTime()))throw new Error("Supplier offer confirmation time is invalid");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["supplier-offer-confirm:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey]);
      const permission=await client.query<Row>(
        "SELECT a.authority_id,a.identity_verification_id,a.supplier_legal_verification_id,a.valid_until AS authority_valid_until,i.valid_until AS identity_valid_until,l.valid_until AS legal_valid_until FROM buildverse_market_suppliers s "+
        "JOIN buildverse_supplier_organization_memberships m ON m.supplier_id=s.id AND m.user_id=$2 AND m.status='active' AND m.role IN ('owner','admin','operator') "+
        "JOIN buildverse_supplier_representative_authorities a ON a.supplier_id=s.id AND a.representative_user_id=m.user_id AND a.result='verified' AND a.revoked_at IS NULL AND a.authority_scope IN ('commercial_offers','organization_admin') AND a.effective_at<=$3 AND a.valid_until>$3 AND a.checked_at<=$3 "+
        "JOIN buildverse_supplier_representative_identity_verifications i ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id AND i.result='verified' AND i.revoked_at IS NULL AND i.checked_at<=$3 AND i.valid_until>$3 "+
        "JOIN buildverse_supplier_legal_verifications l ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id AND l.result='verified' AND l.revoked_at IS NULL AND l.checked_at<=$3 AND l.valid_until>$3 "+
        "WHERE s.id=$1 AND s.verification_status='verified' AND s.legal_verification_id=l.verification_id AND s.legal_verification_result='verified' AND s.legal_verification_source=l.source_system AND s.legal_verification_checked_at=l.checked_at AND s.legal_verification_valid_until=l.valid_until FOR SHARE OF s,m,a,i,l",
        [input.supplierId,input.actorUserId,now],
      );
      if(!permission.rows[0])throw new Error("Forbidden: current supplier identity, legal verification, membership and commercial authority are required");
      const replay=await client.query<Row>(
        "SELECT offer_id,action,payload_sha256 FROM buildverse_supplier_offer_audit_events WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE",
        [input.supplierId,input.actorUserId,input.idempotencyKey],
      );
      if(replay.rows[0]){
        if(String(replay.rows[0].action)!=="supplier.offer.supplier_confirmed"||String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier offer confirmation idempotency conflict");
        const saved=await client.query<Row>("SELECT * FROM buildverse_market_offers WHERE id=$1 AND supplier_id=$2",[String(replay.rows[0].offer_id),input.supplierId]);
        if(!saved.rows[0])throw new Error("Supplier offer confirmation replay has no offer");
        await client.query("COMMIT");
        return {offer:mapOffer(saved.rows[0]),replayed:true};
      }
      const selected=await client.query<Row>(
        "SELECT o.*,p.declared_unit AS product_declared_unit FROM buildverse_market_offers o "+
        "JOIN buildverse_market_products p ON p.id=o.product_id AND p.publication_status='published' "+
        "JOIN buildverse_supplier_catalogue_entries e ON e.supplier_id=o.supplier_id AND e.product_id=o.product_id AND e.catalogue_status='published' "+
        "WHERE o.id=$1 AND o.supplier_id=$2 AND o.publication_status='draft' AND o.verification_status='unverified' AND o.revoked_at IS NULL AND o.valid_until>$3 AND o.observed_at<=$3 FOR UPDATE OF o,p,e",
        [input.offerId,input.supplierId,now],
      );
      if(!selected.rows[0])throw new Error("Supplier offer confirmation conflict: draft, catalogue product or validity is no longer eligible");
      const offer=selected.rows[0];
      if(String(offer.unit).trim()!==String(offer.product_declared_unit).trim())throw new Error("Supplier offer unit no longer matches the canonical product");
      const snapshot={
        offerId:String(offer.id),supplierId:String(offer.supplier_id),productId:String(offer.product_id),
        sourceType:String(offer.source_type),sourceReference:String(offer.source_reference),
        observedAt:iso(offer.observed_at),validUntil:iso(offer.valid_until),
        priceMinor:String(offer.price_minor),currency:String(offer.currency).trim(),unit:String(offer.unit).trim(),
        taxRatePercent:offer.tax_rate_percent==null?null:String(offer.tax_rate_percent),taxIncluded:Boolean(offer.tax_included),
        availability:String(offer.availability),leadTimeDays:offer.lead_time_days==null?null:Number(offer.lead_time_days),
        deliveryRegion:String(offer.delivery_region),deliveryTerms:offer.delivery_terms==null?null:String(offer.delivery_terms),
      };
      const snapshotJson=JSON.stringify(snapshot);
      const snapshotSha256=createHash("sha256").update(snapshotJson).digest("hex");
      const confirmationId=randomUUID();
      const confirmationValidUntil=new Date(Math.min(new Date(String(offer.valid_until)).getTime(),new Date(String(permission.rows[0].authority_valid_until)).getTime(),new Date(String(permission.rows[0].identity_valid_until)).getTime(),new Date(String(permission.rows[0].legal_valid_until)).getTime()));
      if(confirmationValidUntil<=now)throw new Error("Supplier offer confirmation evidence is expired");
      await client.query(
        "INSERT INTO buildverse_supplier_offer_confirmations (confirmation_id,supplier_id,offer_id,representative_user_id,identity_verification_id,authority_id,supplier_legal_verification_id,confirmation_method,offer_snapshot,snapshot_sha256,confirmed_at,valid_until) "+
        "VALUES($1,$2,$3,$4,$5,$6,$7,'authorized_supplier_representative_attestation',$8::jsonb,$9,$10,$11)",
        [confirmationId,input.supplierId,input.offerId,input.actorUserId,String(permission.rows[0].identity_verification_id),String(permission.rows[0].authority_id),String(permission.rows[0].supplier_legal_verification_id),snapshot,snapshotSha256,now,confirmationValidUntil],
      );
      const updated=await client.query<Row>(
        "UPDATE buildverse_market_offers SET verification_status='supplier_confirmed',evidence_document_id=$3,evidence_sha256=$4,updated_at=$5 "+
        "WHERE id=$1 AND supplier_id=$2 AND publication_status='draft' AND verification_status='unverified' AND revoked_at IS NULL RETURNING *",
        [input.offerId,input.supplierId,confirmationId,snapshotSha256,now],
      );
      if(updated.rowCount!==1)throw new Error("Supplier offer confirmation conflict");
      await client.query(
        "INSERT INTO buildverse_supplier_offer_audit_events (supplier_id,offer_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at) "+
        "VALUES($1,$2,$3,'supplier.offer.supplier_confirmed',$4::jsonb,$5,$6,$7)",
        [input.supplierId,input.offerId,input.actorUserId,JSON.stringify({confirmationId,snapshotSha256,identityVerificationId:permission.rows[0].identity_verification_id,authorityId:permission.rows[0].authority_id,supplierLegalVerificationId:permission.rows[0].supplier_legal_verification_id,attestation:"authorized supplier representative attested to this exact commercial snapshot"}),input.idempotencyKey,input.payloadSha256,now],
      );
      await client.query("COMMIT");
      return {offer:mapOffer(updated.rows[0]),replayed:false};
    }catch(error){
      try{await client.query("ROLLBACK")}catch(rollbackError){void rollbackError}
      if(error&&typeof error==="object"&&"code"in error&&error.code==="23505")throw new Error("Supplier offer confirmation conflict");
      throw error;
    }finally{client.release()}
  }

  async publishDraft(input:{supplierId:string;offerId:string;actorUserId:string;idempotencyKey:string;payloadSha256:string;now:string}):Promise<{offer:SupplierOfferDraft;replayed:boolean}>{
    for(const [value,label] of [[input.supplierId,"Supplier id"],[input.offerId,"Offer id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"]] as const){
      if(!value.trim())throw new Error(label+" is required");
    }
    if(input.idempotencyKey.length>128||!/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Supplier offer publication idempotency metadata is invalid");
    const now=new Date(input.now);
    if(!Number.isFinite(now.getTime()))throw new Error("Supplier offer publication time is invalid");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["supplier-offer-publish:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey]);
      await this.assertPermission(client,input.supplierId,input.actorUserId,now);
      const replay=await client.query<Row>(
        "SELECT offer_id,action,payload_sha256 FROM buildverse_supplier_offer_audit_events WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE",
        [input.supplierId,input.actorUserId,input.idempotencyKey],
      );
      if(replay.rows[0]){
        if(String(replay.rows[0].action)!=="supplier.offer.published"||String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier offer publication idempotency conflict");
        const saved=await client.query<Row>("SELECT * FROM buildverse_market_offers WHERE id=$1 AND supplier_id=$2",[String(replay.rows[0].offer_id),input.supplierId]);
        if(!saved.rows[0])throw new Error("Supplier offer publication replay has no offer");
        await client.query("COMMIT");
        return {offer:mapOffer(saved.rows[0]),replayed:true};
      }
      const eligible=await client.query<Row>(
        `SELECT o.* FROM buildverse_market_offers o
          JOIN buildverse_market_products p ON p.id=o.product_id AND p.publication_status='published'
          JOIN buildverse_supplier_catalogue_entries e ON e.supplier_id=o.supplier_id AND e.product_id=o.product_id AND e.catalogue_status='published'
          JOIN buildverse_market_suppliers s ON s.id=o.supplier_id AND s.verification_status='verified'
          JOIN buildverse_supplier_offer_confirmations c ON c.offer_id=o.id AND c.supplier_id=o.supplier_id
            AND c.confirmation_id=o.evidence_document_id AND c.snapshot_sha256=o.evidence_sha256
            AND c.confirmation_method='authorized_supplier_representative_attestation' AND c.valid_until>$3
          JOIN buildverse_supplier_representative_identity_verifications i ON i.verification_id=c.identity_verification_id
            AND i.user_id=c.representative_user_id AND i.result='verified' AND i.revoked_at IS NULL
            AND i.checked_at<=$3 AND i.valid_until>$3
          JOIN buildverse_supplier_representative_authorities a ON a.authority_id=c.authority_id
            AND a.supplier_id=s.id AND a.representative_user_id=c.representative_user_id
            AND a.result='verified' AND a.revoked_at IS NULL
            AND a.authority_scope IN ('commercial_offers','organization_admin')
            AND a.effective_at<=$3 AND a.checked_at<=$3 AND a.valid_until>$3
          JOIN buildverse_supplier_legal_verifications l ON l.verification_id=c.supplier_legal_verification_id
            AND l.supplier_id=s.id AND l.result='verified' AND l.revoked_at IS NULL
            AND l.checked_at<=$3 AND l.valid_until>$3
          WHERE o.id=$1 AND o.supplier_id=$2 AND o.publication_status='draft'
            AND o.verification_status='supplier_confirmed' AND o.revoked_at IS NULL
            AND o.observed_at<=$3 AND o.valid_until>$3
            AND s.legal_verification_id=l.verification_id AND s.legal_verification_result='verified'
            AND s.legal_verification_source=l.source_system
            AND s.legal_verification_checked_at=l.checked_at
            AND s.legal_verification_valid_until=l.valid_until
          FOR UPDATE OF o,p,e,s,c,i,a,l`,
        [input.offerId,input.supplierId,now],
      );
      if(!eligible.rows[0])throw new Error("Supplier offer publication conflict: current confirmation, authority, legal evidence, catalogue product or validity is missing");
      const updated=await client.query<Row>(
        "UPDATE buildverse_market_offers SET publication_status='published',updated_at=$3 WHERE id=$1 AND supplier_id=$2 AND publication_status='draft' AND verification_status='supplier_confirmed' AND revoked_at IS NULL AND valid_until>$3 RETURNING *",
        [input.offerId,input.supplierId,now],
      );
      if(updated.rowCount!==1||!updated.rows[0])throw new Error("Supplier offer publication conflict");
      await client.query(
        "INSERT INTO buildverse_supplier_offer_audit_events (supplier_id,offer_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at) VALUES($1,$2,$3,'supplier.offer.published',$4::jsonb,$5,$6,$7)",
        [input.supplierId,input.offerId,input.actorUserId,JSON.stringify({verificationStatus:"supplier_confirmed",publicationStatus:"published",confirmationReference:eligible.rows[0].evidence_document_id}),input.idempotencyKey,input.payloadSha256,now],
      );
      await client.query("COMMIT");
      return {offer:mapOffer(updated.rows[0]),replayed:false};
    }catch(error){
      try{await client.query("ROLLBACK")}catch(rollbackError){void rollbackError}
      if(error&&typeof error==="object"&&"code"in error&&error.code==="23505")throw new Error("Supplier offer publication conflict");
      throw error;
    }finally{client.release()}
  }

  async withdrawPublished(input:{supplierId:string;offerId:string;actorUserId:string;idempotencyKey:string;payloadSha256:string;now:string}):Promise<{offer:SupplierOfferDraft;replayed:boolean}>{
    for(const [value,label] of [[input.supplierId,"Supplier id"],[input.offerId,"Offer id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"]] as const){if(!value.trim())throw new Error(label+" is required");}
    if(input.idempotencyKey.length>128||!/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Supplier offer withdrawal idempotency metadata is invalid");
    const now=new Date(input.now);if(!Number.isFinite(now.getTime()))throw new Error("Supplier offer withdrawal time is invalid");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["supplier-offer-withdraw:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey]);
      await this.assertPermission(client,input.supplierId,input.actorUserId,now);
      const replay=await client.query<Row>("SELECT offer_id,action,payload_sha256 FROM buildverse_supplier_offer_audit_events WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE",[input.supplierId,input.actorUserId,input.idempotencyKey]);
      if(replay.rows[0]){
        if(String(replay.rows[0].action)!=="supplier.offer.withdrawn"||String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier offer withdrawal idempotency conflict");
        const saved=await client.query<Row>("SELECT * FROM buildverse_market_offers WHERE id=$1 AND supplier_id=$2",[String(replay.rows[0].offer_id),input.supplierId]);
        if(!saved.rows[0])throw new Error("Supplier offer withdrawal replay has no offer");
        await client.query("COMMIT");return {offer:mapOffer(saved.rows[0]),replayed:true};
      }
      const current=await client.query<Row>("SELECT * FROM buildverse_market_offers WHERE id=$1 AND supplier_id=$2 AND publication_status='published' FOR UPDATE",[input.offerId,input.supplierId]);
      if(!current.rows[0])throw new Error("Supplier offer withdrawal conflict: published offer not found");
      const updated=await client.query<Row>("UPDATE buildverse_market_offers SET publication_status='withdrawn',updated_at=$3 WHERE id=$1 AND supplier_id=$2 AND publication_status='published' RETURNING *",[input.offerId,input.supplierId,now]);
      if(updated.rowCount!==1||!updated.rows[0])throw new Error("Supplier offer withdrawal conflict");
      await client.query("INSERT INTO buildverse_supplier_offer_audit_events (supplier_id,offer_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at) VALUES($1,$2,$3,'supplier.offer.withdrawn',$4::jsonb,$5,$6,$7)",[input.supplierId,input.offerId,input.actorUserId,JSON.stringify({previousStatus:"published",publicationStatus:"withdrawn"}),input.idempotencyKey,input.payloadSha256,now]);
      await client.query("COMMIT");return {offer:mapOffer(updated.rows[0]),replayed:false};
    }catch(error){try{await client.query("ROLLBACK")}catch(rollbackError){void rollbackError}if(error&&typeof error==="object"&&"code"in error&&error.code==="23505")throw new Error("Supplier offer withdrawal conflict");throw error;}finally{client.release()}
  }
  async createRevision(input:Parameters<SupplierOfferRepository["createRevision"]>[0]):Promise<{offer:SupplierOfferDraft;replayed:boolean}>{
    for(const [value,label] of [[input.supplierId,"Supplier id"],[input.predecessorOfferId,"Predecessor offer id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"],[input.reason,"Revision reason"],[input.sourceReference,"Source reference"],[input.deliveryRegion,"Delivery region"],[input.currency,"Currency"],[input.unit,"Unit"]] as const){if(!value.trim())throw new Error(label+" is required");}
    if(input.reason.trim().length>1000||input.idempotencyKey.length>128||!/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Supplier offer revision metadata is invalid");
    if(!["supplier_feed","manufacturer_catalog","manual_quote"].includes(input.sourceType)||!["in_stock","limited","on_order","out_of_stock","unknown"].includes(input.availability))throw new Error("Supplier offer revision terms are invalid");
    if(!Number.isSafeInteger(input.priceMinor)||input.priceMinor<0||!/^[A-Z]{3}$/.test(input.currency)||input.unit.trim().length>40||input.deliveryRegion.trim().length>160||input.sourceReference.trim().length>1000)throw new Error("Supplier offer revision terms are invalid");
    if(input.taxRatePercent!==null&&(!Number.isFinite(input.taxRatePercent)||input.taxRatePercent<0||input.taxRatePercent>100))throw new Error("Supplier offer revision tax rate is invalid");
    if(input.leadTimeDays!==null&&(!Number.isInteger(input.leadTimeDays)||input.leadTimeDays<0))throw new Error("Supplier offer revision lead time is invalid");
    if(input.deliveryTerms!==null&&input.deliveryTerms.length>1000)throw new Error("Supplier offer revision delivery terms are invalid");
    const now=new Date(input.now),validUntil=new Date(input.validUntil);if(!Number.isFinite(now.getTime())||!Number.isFinite(validUntil.getTime())||validUntil<=now)throw new Error("Offer validity must end after the current time");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["supplier-offer-revision:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey]);
      await this.assertPermission(client,input.supplierId,input.actorUserId,now);
      const replay=await client.query<Row>("SELECT offer_id,action,payload_sha256 FROM buildverse_supplier_offer_audit_events WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE",[input.supplierId,input.actorUserId,input.idempotencyKey]);
      if(replay.rows[0]){
        if(String(replay.rows[0].action)!=="supplier.offer.revision_created"||String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier offer revision idempotency conflict");
        const saved=await client.query<Row>("SELECT * FROM buildverse_market_offers WHERE id=$1 AND supplier_id=$2",[String(replay.rows[0].offer_id),input.supplierId]);
        if(!saved.rows[0])throw new Error("Supplier offer revision replay has no offer");
        await client.query("COMMIT");return {offer:mapOffer(saved.rows[0]),replayed:true};
      }
      const selected=await client.query<Row>(
        `SELECT o.*,p.declared_unit FROM buildverse_market_offers o
          JOIN buildverse_market_products p ON p.id=o.product_id AND p.publication_status='published'
          JOIN buildverse_supplier_catalogue_entries e ON e.supplier_id=o.supplier_id AND e.product_id=o.product_id AND e.catalogue_status='published'
          JOIN buildverse_market_suppliers s ON s.id=o.supplier_id AND s.verification_status='verified'
          JOIN buildverse_supplier_offer_confirmations c ON c.offer_id=o.id AND c.supplier_id=o.supplier_id
            AND c.confirmation_id=o.evidence_document_id AND c.snapshot_sha256=o.evidence_sha256
            AND c.confirmation_method='authorized_supplier_representative_attestation' AND c.valid_until>$3
          JOIN buildverse_supplier_representative_identity_verifications i ON i.verification_id=c.identity_verification_id
            AND i.user_id=c.representative_user_id AND i.result='verified' AND i.revoked_at IS NULL
            AND i.checked_at<=$3 AND i.valid_until>$3
          JOIN buildverse_supplier_representative_authorities a ON a.authority_id=c.authority_id
            AND a.supplier_id=s.id AND a.representative_user_id=c.representative_user_id
            AND a.result='verified' AND a.revoked_at IS NULL
            AND a.authority_scope IN ('commercial_offers','organization_admin')
            AND a.effective_at<=$3 AND a.checked_at<=$3 AND a.valid_until>$3
          JOIN buildverse_supplier_legal_verifications l ON l.verification_id=c.supplier_legal_verification_id
            AND l.supplier_id=s.id AND l.result='verified' AND l.revoked_at IS NULL
            AND l.checked_at<=$3 AND l.valid_until>$3
          WHERE o.id=$1 AND o.supplier_id=$2 AND o.publication_status='published'
            AND o.verification_status='supplier_confirmed' AND o.revoked_at IS NULL
            AND o.valid_until>$3 AND o.observed_at<=$3
            AND s.legal_verification_id=l.verification_id AND s.legal_verification_result='verified'
            AND s.legal_verification_source=l.source_system
            AND s.legal_verification_checked_at=l.checked_at
            AND s.legal_verification_valid_until=l.valid_until
          FOR UPDATE OF o,p,e,s,c,i,a,l`,
        [input.predecessorOfferId,input.supplierId,now],
      );
      const parent=selected.rows[0];if(!parent)throw new Error("Supplier offer revision conflict: current published predecessor not found");
      if(String(parent.unit).trim()!==String(parent.declared_unit).trim()||input.unit.trim()!==String(parent.declared_unit).trim())throw new Error("Supplier offer revision unit must match the canonical product");
      const withdrawn=await client.query<Row>("UPDATE buildverse_market_offers SET publication_status='withdrawn',updated_at=$3 WHERE id=$1 AND supplier_id=$2 AND publication_status='published' RETURNING id",[input.predecessorOfferId,input.supplierId,now]);
      if(withdrawn.rowCount!==1)throw new Error("Supplier offer revision predecessor could not be superseded");
      const offerId=randomUUID();
      const inserted=await client.query<Row>("INSERT INTO buildverse_market_offers (id,supplier_id,product_id,source_type,source_reference,observed_at,valid_until,price_minor,currency,unit,tax_rate_percent,tax_included,availability,lead_time_days,delivery_region,delivery_terms,verification_status,publication_status,created_at,updated_at,revision_root_offer_id,revision_of_offer_id,revision_number,revision_reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'unverified','draft',$6,$6,$17,$18,$19,$20) RETURNING *",[offerId,input.supplierId,String(parent.product_id),input.sourceType,input.sourceReference.trim(),now,validUntil,input.priceMinor,input.currency,input.unit.trim(),input.taxRatePercent,input.taxIncluded,input.availability,input.leadTimeDays,input.deliveryRegion.trim(),input.deliveryTerms?.trim()||null,String(parent.revision_root_offer_id),input.predecessorOfferId,Number(parent.revision_number)+1,input.reason.trim()]);
      await client.query("INSERT INTO buildverse_supplier_offer_audit_events (supplier_id,offer_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at) VALUES($1,$2,$3,'supplier.offer.revision_created',$4::jsonb,$5,$6,$7)",[input.supplierId,offerId,input.actorUserId,JSON.stringify({predecessorOfferId:input.predecessorOfferId,revisionRootOfferId:String(parent.revision_root_offer_id),revisionNumber:Number(parent.revision_number)+1,reason:input.reason.trim(),predecessorPublicationStatus:"withdrawn",newPublicationStatus:"draft",confirmationEvidenceCopied:false}),input.idempotencyKey,input.payloadSha256,now]);
      await client.query("COMMIT");return {offer:mapOffer(inserted.rows[0]),replayed:false};
    }catch(error){try{await client.query("ROLLBACK")}catch(rollbackError){void rollbackError}if(error&&typeof error==="object"&&"code"in error&&error.code==="23505")throw new Error("Supplier offer revision conflict");throw error;}finally{client.release()}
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
