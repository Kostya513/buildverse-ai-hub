import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";
import { assertValidBimMaterialRequirement, validateMarketOffer, validateProductCertificates } from "@/domain/market/ConstructionMarket";

type Row = Record<string, unknown>;
const json = <T>(v: unknown, fallback: T): T => v == null ? fallback : (typeof v === "string" ? JSON.parse(v) : v) as T;
const iso = (v: unknown): string => v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
const nullableIso = (v: unknown): string | null => v == null ? null : iso(v);
const mapSupplier = (r: Row): Supplier => ({ id:String(r.id), legalName:String(r.legal_name), displayName:String(r.display_name), countryCode:String(r.country_code).trim(), website:r.website == null ? undefined : String(r.website), verificationStatus:r.verification_status as Supplier["verificationStatus"], verificationEvidenceReference:r.verification_evidence_reference == null ? null : String(r.verification_evidence_reference), verifiedAt:nullableIso(r.verified_at) });
const mapProduct = (r: Row): ConstructionProduct => {
  const certificates = json<ConstructionProduct["certificates"]>(r.certificates, []);
  const certificateIssues = validateProductCertificates(certificates);
  if (certificateIssues.length) {
    throw new Error(`Published product ${String(r.id)} has invalid certificate metadata: ${certificateIssues.join("; ")}`);
  }
  return { id:String(r.id), manufacturer:String(r.manufacturer), name:String(r.name), sku:r.sku == null ? undefined : String(r.sku), category:String(r.category), description:r.description == null ? undefined : String(r.description), technicalAttributes:json(r.technical_attributes,{}), declaredUnit:String(r.declared_unit), certificates };
};
const safeMinorUnits = (value: unknown): number => {
  const raw = typeof value === "bigint" ? value.toString() : String(value);
  if (!/^(0|[1-9]\d*)$/.test(raw)) throw new Error("Market offer price_minor must be a non-negative integer");
  const parsed = BigInt(raw);
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Market offer price_minor exceeds the safe integer range");
  }
  return Number(parsed);
};
const mapOffer = (r: Row): MarketOffer => ({ id:String(r.id), revisionRootOfferId:r.revision_root_offer_id == null ? String(r.id) : String(r.revision_root_offer_id), revisionNumber:r.revision_number == null ? 1 : Number(r.revision_number), supplierId:String(r.supplier_id), productId:String(r.product_id), sourceType:r.source_type as MarketOffer["sourceType"], sourceReference:String(r.source_reference), observedAt:iso(r.observed_at), validUntil:nullableIso(r.valid_until), priceMinor:safeMinorUnits(r.price_minor), currency:String(r.currency).trim(), unit:String(r.unit), taxRatePercent:r.tax_rate_percent == null ? null : Number(r.tax_rate_percent), taxIncluded:Boolean(r.tax_included), availability:r.availability as MarketOffer["availability"], leadTimeDays:r.lead_time_days == null ? null : Number(r.lead_time_days), deliveryRegion:String(r.delivery_region), deliveryTerms:r.delivery_terms == null ? undefined : String(r.delivery_terms), verificationStatus:r.verification_status as MarketOffer["verificationStatus"], evidenceUri:r.evidence_uri == null ? null : String(r.evidence_uri), evidenceDocumentId:r.evidence_document_id == null ? null : String(r.evidence_document_id), evidenceSha256:r.evidence_sha256 == null ? null : String(r.evidence_sha256), revokedAt:nullableIso(r.revoked_at), revocationReason:r.revocation_reason == null ? null : String(r.revocation_reason) });
const mapRequirement = (r: Row): BimMaterialRequirement => ({ id:String(r.id), ownerId:String(r.owner_id), projectId:String(r.project_id), modelRevisionId:String(r.model_revision_id), elementGlobalId:String(r.element_global_id), productCategory:String(r.product_category), specification:json(r.specification,{}), quantity:Number(r.quantity), unit:String(r.unit), requiredBy:nullableIso(r.required_by), status:r.status as BimMaterialRequirement["status"] });

/** Durable PostgreSQL adapter for the single shared BUILDVERSE construction market. */
export class PostgresConstructionMarketRepository implements ConstructionMarketRepository {
  constructor(
    private readonly pool:BimSqlPool,
    private readonly now:()=>Date=()=>new Date(),
    private readonly maxObservationAgeMs=24*60*60*1000,
  ) {
    if (!Number.isFinite(maxObservationAgeMs) || maxObservationAgeMs <= 0) {
      throw new Error("Market offer maximum observation age must be a positive finite duration");
    }
  }
  async listSuppliers(region?:string):Promise<Supplier[]> {
    const now=this.now();
    const c=await this.pool.connect(); try {
      const r=await c.query<Row>(`SELECT DISTINCT s.* FROM buildverse_market_suppliers s JOIN buildverse_market_offers o ON o.supplier_id=s.id
        WHERE s.verification_status='verified'
        AND s.legal_verification_result='verified' AND s.legal_verification_id IS NOT NULL
        AND s.legal_verification_valid_until>$1
        AND EXISTS (
          SELECT 1 FROM buildverse_supplier_legal_verifications v
           WHERE v.verification_id=s.legal_verification_id AND v.supplier_id=s.id
             AND v.result='verified' AND v.revoked_at IS NULL
             AND v.source_system=s.legal_verification_source
             AND v.checked_at=s.legal_verification_checked_at
             AND v.valid_until=s.legal_verification_valid_until AND v.valid_until>$1
        )
        AND o.publication_status='published'
        AND o.verification_status IN ('supplier_confirmed','transaction_verified')
        AND (o.verification_status='transaction_verified' OR EXISTS (
          SELECT 1 FROM buildverse_supplier_offer_confirmations c
           WHERE c.offer_id=o.id AND c.supplier_id=o.supplier_id
             AND c.confirmation_id=o.evidence_document_id
             AND c.snapshot_sha256=o.evidence_sha256
             AND c.confirmation_method='authorized_supplier_representative_attestation'
             AND c.valid_until>$1
        ))
        AND o.valid_until IS NOT NULL AND o.valid_until>$1 AND o.observed_at<=$1 AND o.observed_at>=$3 AND o.revoked_at IS NULL
        AND ($2::text IS NULL OR o.delivery_region=$2) ORDER BY s.display_name,s.id`,[now,region?.trim()||null,new Date(now.getTime()-this.maxObservationAgeMs)]);
      return r.rows.map(mapSupplier);
    } finally { c.release(); }
  }
  async getProduct(id:string):Promise<ConstructionProduct|null> {
    if(!id.trim()) throw new Error("Product id is required");
    const c=await this.pool.connect(); try { const r=await c.query<Row>("SELECT * FROM buildverse_market_products WHERE id=$1 AND publication_status='published'",[id]); return r.rows[0]?mapProduct(r.rows[0]):null; } finally { c.release(); }
  }
  async searchProducts(query:string,category?:string):Promise<ConstructionProduct[]> {
    const q=query.trim(); if(q.length<2)return [];
    const c=await this.pool.connect(); try {
      const r=await c.query<Row>(`SELECT * FROM buildverse_market_products WHERE publication_status='published'
        AND to_tsvector('simple',manufacturer||' '||name||' '||category||' '||coalesce(sku,'')) @@ plainto_tsquery('simple',$1)
        AND ($2::text IS NULL OR category=$2)
        ORDER BY ts_rank(to_tsvector('simple',manufacturer||' '||name||' '||category||' '||coalesce(sku,'')),plainto_tsquery('simple',$1)) DESC,name LIMIT 100`,[q,category?.trim()||null]);
      return r.rows.map(mapProduct);
    } finally { c.release(); }
  }
  async listOffers(productId:string,region:string):Promise<MarketOffer[]> {
    if(!productId.trim()||!region.trim())throw new Error("Product id and delivery region are required");
    const now=this.now();
    const oldestAcceptedObservation=new Date(now.getTime()-this.maxObservationAgeMs);
    const c=await this.pool.connect(); try {
      const r=await c.query<Row>(`SELECT o.*,p.declared_unit AS product_declared_unit FROM buildverse_market_offers o
        JOIN buildverse_market_products p ON p.id=o.product_id AND p.publication_status='published'
        JOIN buildverse_market_suppliers s ON s.id=o.supplier_id AND s.verification_status='verified'
        WHERE s.legal_verification_result='verified' AND s.legal_verification_id IS NOT NULL
        AND s.legal_verification_valid_until>$3
        AND EXISTS (
          SELECT 1 FROM buildverse_supplier_legal_verifications v
           WHERE v.verification_id=s.legal_verification_id AND v.supplier_id=s.id
             AND v.result='verified' AND v.revoked_at IS NULL
             AND v.source_system=s.legal_verification_source
             AND v.checked_at=s.legal_verification_checked_at
             AND v.valid_until=s.legal_verification_valid_until AND v.valid_until>$3
        )
        AND o.product_id=$1 AND o.delivery_region=$2 AND o.publication_status='published'
        AND o.verification_status IN ('supplier_confirmed','transaction_verified')
        AND (o.verification_status='transaction_verified' OR EXISTS (
          SELECT 1 FROM buildverse_supplier_offer_confirmations c
           WHERE c.offer_id=o.id AND c.supplier_id=o.supplier_id
             AND c.confirmation_id=o.evidence_document_id
             AND c.snapshot_sha256=o.evidence_sha256
             AND c.confirmation_method='authorized_supplier_representative_attestation'
             AND c.valid_until>$3
        ))
        AND o.valid_until IS NOT NULL AND o.valid_until>$3 AND o.observed_at<=$3 AND o.observed_at>=$4 AND o.revoked_at IS NULL
        ORDER BY o.observed_at DESC,o.price_minor ASC LIMIT 200`,[productId,region,now,oldestAcceptedObservation]);
      return r.rows
        .filter(row=>String(row.unit).trim()===String(row.product_declared_unit).trim())
        .map(mapOffer)
        .filter(x=>validateMarketOffer(x,{now:now.toISOString(),maxObservationAgeMs:this.maxObservationAgeMs}).length===0);
    } finally { c.release(); }
  }
  async revokeOffer(offerId:string,actorUserId:string,reason:string):Promise<void> {
    if(!offerId.trim()||!actorUserId.trim()||!reason.trim()||reason.trim().length>1000)throw new Error("Offer id, actor and a revocation reason of at most 1000 characters are required");
    const c=await this.pool.connect();
    try { await c.query("BEGIN");
      const permission=await c.query<{supplier_id:string}>(`SELECT o.supplier_id
        FROM buildverse_market_offers o
        JOIN buildverse_supplier_organization_memberships m ON m.supplier_id=o.supplier_id
        JOIN buildverse_market_suppliers s ON s.id=o.supplier_id
        JOIN buildverse_supplier_representative_authorities a
          ON a.supplier_id=s.id AND a.representative_user_id=m.user_id
         AND a.result='verified' AND a.revoked_at IS NULL
         AND a.authority_scope IN ('commercial_offers','catalogue_manage','organization_admin')
         AND a.effective_at <= now() AND a.valid_until > now() AND a.checked_at <= now()
        JOIN buildverse_supplier_representative_identity_verifications i
          ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id
         AND i.result='verified' AND i.revoked_at IS NULL
         AND i.checked_at <= now() AND i.valid_until > now()
        JOIN buildverse_supplier_legal_verifications l
          ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id
         AND l.result='verified' AND l.revoked_at IS NULL
         AND l.checked_at <= now() AND l.valid_until > now()
        WHERE o.id=$1 AND m.user_id=$2 AND m.role IN ('owner','admin') AND m.status='active'
          AND o.publication_status='published' AND o.revoked_at IS NULL
          AND s.verification_status='verified'
          AND s.legal_verification_id=l.verification_id
          AND s.legal_verification_result='verified'
          AND s.legal_verification_source=l.source_system
          AND s.legal_verification_checked_at=l.checked_at
          AND s.legal_verification_valid_until=l.valid_until
        FOR UPDATE OF o,m,s,a,i,l`,[offerId,actorUserId]);
      if(!permission.rows[0])throw new Error("Forbidden: active supplier membership with current representative identity, legal verification, and commercial authority is required");
      const updated=await c.query(`UPDATE buildverse_market_offers SET revoked_at=now(),revocation_reason=$2,publication_status='withdrawn',updated_at=now() WHERE id=$1 AND revoked_at IS NULL AND publication_status='published'`,[offerId,reason.trim()]);
      if(updated.rowCount!==1)throw new Error("Market offer revocation conflict");
      await c.query(`INSERT INTO buildverse_market_supplier_audit_events(supplier_id,offer_id,actor_user_id,action,details) VALUES($1,$2,$3,'market.offer.revoked',$4::jsonb)`,[permission.rows[0].supplier_id,offerId,actorUserId,JSON.stringify({reason:reason.trim()})]);
      await c.query("COMMIT");
    } catch(e) { try{await c.query("ROLLBACK");}catch{/* preserve original */} throw e; } finally { c.release(); }
  }
  async saveRequirement(input:BimMaterialRequirement):Promise<BimMaterialRequirement> {
    assertValidBimMaterialRequirement(input); const c=await this.pool.connect();
    try {
      await c.query("BEGIN");
      const membership=await c.query<{role:string}>(`SELECT role FROM buildverse_project_memberships
        WHERE project_id=$1 AND user_id=$2 AND model_id IS NULL AND revoked_at IS NULL
        ORDER BY CASE role WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 ELSE 0 END DESC LIMIT 1 FOR UPDATE`,[input.projectId,input.ownerId]);
      if(!membership.rows[0]||!["owner","admin","editor"].includes(membership.rows[0].role))throw new Error("Forbidden: project edit membership required");
      const r=await c.query<Row>(`INSERT INTO buildverse_market_requirements
        (id,owner_id,project_id,model_revision_id,element_global_id,product_category,specification,quantity,unit,required_by,status)
        VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING RETURNING *`,
        [input.id,input.ownerId,input.projectId,input.modelRevisionId,input.elementGlobalId,input.productCategory,JSON.stringify(input.specification),input.quantity,input.unit,input.requiredBy,input.status]);
      if(!r.rows[0])throw new Error("Requirement id already exists; immutable requirement creation was not repeated");
      await c.query(`INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details)
        VALUES($1,$2,'market.requirement.created','market_requirement',$3,$4::jsonb)`,
        [input.ownerId,input.projectId,input.id,JSON.stringify({modelRevisionId:input.modelRevisionId,elementGlobalId:input.elementGlobalId})]);
      await c.query("COMMIT"); return mapRequirement(r.rows[0]);
    } catch(e) { try{await c.query("ROLLBACK");}catch{/* preserve original */} throw e; } finally { c.release(); }
  }

  async reviewRequirement(requirementId:string,actorUserId:string,decision:"approved"|"rejected",reason?:string):Promise<BimMaterialRequirement> {
    const normalizedReason=reason?.trim()??"";
    if(!requirementId.trim()||!actorUserId.trim()||(decision==="rejected"&&!normalizedReason)||normalizedReason.length>1000) throw new Error("Requirement review needs an id, actor and a reason when rejected");
    const c=await this.pool.connect();
    try {
      await c.query("BEGIN");
      const current=await c.query<Row>(`SELECT r.* FROM buildverse_market_requirements r
        JOIN buildverse_project_memberships m ON m.project_id=r.project_id AND m.user_id=$2
        WHERE r.id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL AND m.role IN ('owner','admin','editor')
        ORDER BY CASE m.role WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 ELSE 0 END DESC
        LIMIT 1 FOR UPDATE OF r,m`,[requirementId,actorUserId]);
      if(!current.rows[0])throw new Error("Forbidden: active project editor membership required");
      const requirement=mapRequirement(current.rows[0]);
      if(requirement.status!=="draft"&&requirement.status!=="review")throw new Error("Market requirement review conflict");
      const updated=await c.query<Row>(`UPDATE buildverse_market_requirements
        SET status=$2,revision=revision+1,updated_at=now()
        WHERE id=$1 AND revision=$3 AND status IN ('draft','review') RETURNING *`,
        [requirementId,decision,Number(current.rows[0].revision)]);
      if(updated.rowCount!==1||!updated.rows[0])throw new Error("Market requirement review conflict");
      await c.query(`INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details)
        VALUES($1,$2,$3,'market_requirement',$4,$5::jsonb)`,
        [actorUserId,requirement.projectId,decision==="approved"?"market.requirement.approved":"market.requirement.rejected",
          requirementId,JSON.stringify({previousStatus:requirement.status,status:decision,reason:normalizedReason||null,revision:Number(updated.rows[0].revision)})]);
      await c.query("COMMIT");
      return mapRequirement(updated.rows[0]);
    } catch(e) { try{await c.query("ROLLBACK");}catch{/* preserve original */} throw e; } finally { c.release(); }
  }
  async listRequirements(ownerId:string,projectId:string,revisionId?:string):Promise<BimMaterialRequirement[]> {
    if(!ownerId.trim()||!projectId.trim())throw new Error("Owner and project scope are required");
    const c=await this.pool.connect(); try {
      const r=await c.query<Row>(`SELECT r.* FROM buildverse_market_requirements r WHERE r.owner_id=$1 AND r.project_id=$2
        AND ($3::text IS NULL OR r.model_revision_id=$3) AND EXISTS(SELECT 1 FROM buildverse_project_memberships m
          WHERE m.project_id=r.project_id AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL)
        ORDER BY r.created_at DESC,r.id`,[ownerId,projectId,revisionId??null]);
      return r.rows.map(mapRequirement);
    } finally { c.release(); }
  }
}
