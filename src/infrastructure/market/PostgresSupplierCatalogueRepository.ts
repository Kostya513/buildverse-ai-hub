import { randomUUID } from "node:crypto";
import type { SupplierCatalogueEntry, SupplierCatalogueRepository } from "@/application/ports/SupplierCatalogueRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const mapEntry = (r: Row): SupplierCatalogueEntry => ({
  entryId: String(r.entry_id), supplierId: String(r.supplier_id), productId: String(r.product_id),
  supplierSku: r.supplier_sku == null ? null : String(r.supplier_sku),
  catalogueStatus: r.catalogue_status as SupplierCatalogueEntry["catalogueStatus"],
  createdBy: String(r.created_by), createdAt: new Date(String(r.created_at)).toISOString(),
  updatedAt: new Date(String(r.updated_at)).toISOString(),
  publishedAt: r.published_at == null ? null : new Date(String(r.published_at)).toISOString(),
  withdrawnAt: r.withdrawn_at == null ? null : new Date(String(r.withdrawn_at)).toISOString(),
});

/** PostgreSQL repository for supplier-owned listings in the single shared BUILDVERSE catalogue. */
export class PostgresSupplierCatalogueRepository implements SupplierCatalogueRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async listEntries(supplierId: string, actorUserId: string): Promise<SupplierCatalogueEntry[]> {
    if (!supplierId.trim() || !actorUserId.trim()) throw new Error("Supplier and actor are required");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const access = await client.query(
        `SELECT s.id FROM buildverse_market_suppliers s
          JOIN buildverse_supplier_organization_memberships m
            ON m.supplier_id=s.id AND m.user_id=$2 AND m.status='active'
           AND m.role IN ('owner','admin','operator')
          JOIN buildverse_supplier_representative_authorities a
            ON a.supplier_id=s.id AND a.representative_user_id=m.user_id
           AND a.result='verified' AND a.revoked_at IS NULL
           AND a.authority_scope IN ('catalogue_manage','organization_admin')
           AND a.effective_at <= now() AND a.valid_until > now() AND a.checked_at <= now()
          JOIN buildverse_supplier_representative_identity_verifications i
            ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id
           AND i.result='verified' AND i.revoked_at IS NULL AND i.checked_at <= now() AND i.valid_until > now()
          JOIN buildverse_supplier_legal_verifications l
            ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id
           AND l.result='verified' AND l.revoked_at IS NULL AND l.checked_at <= now() AND l.valid_until > now()
          WHERE s.id=$1 AND s.verification_status='verified'
            AND s.legal_verification_id=l.verification_id
            AND s.legal_verification_result='verified'
            AND s.legal_verification_source=l.source_system
            AND s.legal_verification_checked_at=l.checked_at
            AND s.legal_verification_valid_until=l.valid_until
          FOR SHARE OF s,m,a,i,l`,
        [supplierId, actorUserId],
      );
      if (!access.rows[0]) throw new Error("Forbidden: current supplier identity, legal verification, membership and catalogue authority are required");
      const result = await client.query<Row>(
        `SELECT entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,
                created_at,updated_at,published_at,withdrawn_at
           FROM buildverse_supplier_catalogue_entries
          WHERE supplier_id=$1 ORDER BY updated_at DESC,entry_id`,
        [supplierId],
      );
      await client.query("COMMIT");
      return result.rows.map(mapEntry);
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }

  async createDraft(input: {
    supplierId:string; productId:string; supplierSku:string|null; actorUserId:string;
    idempotencyKey:string; payloadSha256:string; now:string;
  }): Promise<{entry:SupplierCatalogueEntry;replayed:boolean}> {
    for (const [value,label] of [[input.supplierId,"Supplier id"],[input.productId,"Product id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"]] as const) {
      if (!value.trim()) throw new Error(`${label} is required`);
    }
    if (input.idempotencyKey.length>128 || !/^[a-f0-9]{64}$/.test(input.payloadSha256)) throw new Error("Supplier catalogue idempotency metadata is invalid");
    if (input.supplierSku !== null && (!input.supplierSku.trim() || input.supplierSku.trim().length>160)) throw new Error("Supplier SKU must contain 1 to 160 characters");
    const now=new Date(input.now);
    if (!Number.isFinite(now.getTime())) throw new Error("Catalogue operation timestamp is invalid");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "supplier-catalogue:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey,
      ]);
      const permission=await client.query(
        `SELECT s.id FROM buildverse_market_suppliers s
          JOIN buildverse_supplier_organization_memberships m
            ON m.supplier_id=s.id AND m.user_id=$2 AND m.status='active'
           AND m.role IN ('owner','admin','operator')
          JOIN buildverse_supplier_representative_authorities a
            ON a.supplier_id=s.id AND a.representative_user_id=m.user_id
           AND a.result='verified' AND a.revoked_at IS NULL
           AND a.authority_scope IN ('catalogue_manage','organization_admin')
           AND a.effective_at <= $3 AND a.valid_until > $3 AND a.checked_at <= $3
          JOIN buildverse_supplier_representative_identity_verifications i
            ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id
           AND i.result='verified' AND i.revoked_at IS NULL AND i.checked_at <= $3 AND i.valid_until > $3
          JOIN buildverse_supplier_legal_verifications l
            ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id
           AND l.result='verified' AND l.revoked_at IS NULL AND l.checked_at <= $3 AND l.valid_until > $3
          WHERE s.id=$1 AND s.verification_status='verified'
            AND s.legal_verification_id=l.verification_id
            AND s.legal_verification_result='verified'
            AND s.legal_verification_source=l.source_system
            AND s.legal_verification_checked_at=l.checked_at
            AND s.legal_verification_valid_until=l.valid_until
          FOR SHARE OF s,m,a,i,l`,
        [input.supplierId,input.actorUserId,now],
      );
      if(!permission.rows[0]) throw new Error("Forbidden: current supplier identity, legal verification, membership and catalogue authority are required");
      const replay=await client.query<Row>(
        `SELECT entry_id,action,payload_sha256 FROM buildverse_supplier_catalogue_audit_events
          WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`,
        [input.supplierId,input.actorUserId,input.idempotencyKey],
      );
      if(replay.rows[0]) {
        if(String(replay.rows[0].action)!=="supplier.catalogue_entry.created" ||
          String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256) throw new Error("Supplier catalogue idempotency conflict");
        const saved=await client.query<Row>(
          `SELECT entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,created_at,updated_at,published_at,withdrawn_at
             FROM buildverse_supplier_catalogue_entries WHERE entry_id=$1`,
          [String(replay.rows[0].entry_id)],
        );
        if(!saved.rows[0]) throw new Error("Supplier catalogue idempotency record has no listing");
        await client.query("COMMIT");
        return {entry:mapEntry(saved.rows[0]),replayed:true};
      }
      const product=await client.query(
        "SELECT id FROM buildverse_market_products WHERE id=$1 AND publication_status='published' FOR SHARE",
        [input.productId],
      );
      if(!product.rows[0]) throw new Error("Published canonical product not found");
      const entryId=randomUUID();
      const inserted=await client.query<Row>(
        `INSERT INTO buildverse_supplier_catalogue_entries
          (entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,created_at,updated_at)
         VALUES($1,$2,$3,$4,'draft',$5,$6,$6)
         RETURNING entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,created_at,updated_at,published_at,withdrawn_at`,
        [entryId,input.supplierId,input.productId,input.supplierSku?.trim()||null,input.actorUserId,now],
      );
      await client.query(
        `INSERT INTO buildverse_supplier_catalogue_audit_events
          (supplier_id,entry_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at)
         VALUES($1,$2,$3,'supplier.catalogue_entry.created',$4::jsonb,$5,$6,$7)`,
        [input.supplierId,entryId,input.actorUserId,JSON.stringify({productId:input.productId,supplierSku:input.supplierSku?.trim()||null}),input.idempotencyKey,input.payloadSha256,now],
      );
      await client.query("COMMIT");
      return {entry:mapEntry(inserted.rows[0]),replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error && typeof error==="object" && "code" in error && error.code==="23505") throw new Error("Supplier catalogue listing already exists or SKU is already in use");
      throw error;
    } finally { client.release(); }
  }

  async updateDraft(input: {
    supplierId:string; entryId:string; supplierSku:string|null; actorUserId:string;
    idempotencyKey:string; payloadSha256:string; now:string;
  }): Promise<{entry:SupplierCatalogueEntry;replayed:boolean}> {
    for (const [value,label] of [[input.supplierId,"Supplier id"],[input.entryId,"Entry id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"]] as const) {
      if (!value.trim()) throw new Error(`${label} is required`);
    }
    if (input.idempotencyKey.length>128 || !/^[a-f0-9]{64}$/.test(input.payloadSha256)) throw new Error("Supplier catalogue idempotency metadata is invalid");
    if (input.supplierSku !== null && (!input.supplierSku.trim() || input.supplierSku.trim().length>160)) throw new Error("Supplier SKU must contain 1 to 160 characters");
    const now=new Date(input.now);
    if (!Number.isFinite(now.getTime())) throw new Error("Catalogue operation timestamp is invalid");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "supplier-catalogue:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey,
      ]);
      const permission=await client.query(
        `SELECT s.id FROM buildverse_market_suppliers s
          JOIN buildverse_supplier_organization_memberships m
            ON m.supplier_id=s.id AND m.user_id=$2 AND m.status='active'
           AND m.role IN ('owner','admin','operator')
          JOIN buildverse_supplier_representative_authorities a
            ON a.supplier_id=s.id AND a.representative_user_id=m.user_id
           AND a.result='verified' AND a.revoked_at IS NULL
           AND a.authority_scope IN ('catalogue_manage','organization_admin')
           AND a.effective_at <= $3 AND a.valid_until > $3 AND a.checked_at <= $3
          JOIN buildverse_supplier_representative_identity_verifications i
            ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id
           AND i.result='verified' AND i.revoked_at IS NULL AND i.checked_at <= $3 AND i.valid_until > $3
          JOIN buildverse_supplier_legal_verifications l
            ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id
           AND l.result='verified' AND l.revoked_at IS NULL AND l.checked_at <= $3 AND l.valid_until > $3
          WHERE s.id=$1 AND s.verification_status='verified'
            AND s.legal_verification_id=l.verification_id
            AND s.legal_verification_result='verified'
            AND s.legal_verification_source=l.source_system
            AND s.legal_verification_checked_at=l.checked_at
            AND s.legal_verification_valid_until=l.valid_until
          FOR SHARE OF s,m,a,i,l`,
        [input.supplierId,input.actorUserId,now],
      );
      if(!permission.rows[0]) throw new Error("Forbidden: current supplier identity, legal verification, membership and catalogue authority are required");
      const replay=await client.query<Row>(
        `SELECT entry_id,action,payload_sha256 FROM buildverse_supplier_catalogue_audit_events
          WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE`,
        [input.supplierId,input.actorUserId,input.idempotencyKey],
      );
      if(replay.rows[0]) {
        if(String(replay.rows[0].action)!=="supplier.catalogue_entry.updated" ||
          String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256) throw new Error("Supplier catalogue idempotency conflict");
        const saved=await client.query<Row>(
          `SELECT entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,created_at,updated_at,published_at,withdrawn_at
             FROM buildverse_supplier_catalogue_entries WHERE entry_id=$1 AND supplier_id=$2`,
          [String(replay.rows[0].entry_id),input.supplierId],
        );
        if(!saved.rows[0]) throw new Error("Supplier catalogue idempotency record has no listing");
        await client.query("COMMIT");
        return {entry:mapEntry(saved.rows[0]),replayed:true};
      }
      const updated=await client.query<Row>(
        `UPDATE buildverse_supplier_catalogue_entries
            SET supplier_sku=$3,updated_at=$4
          WHERE entry_id=$1 AND supplier_id=$2 AND catalogue_status='draft'
          RETURNING entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,created_at,updated_at,published_at,withdrawn_at`,
        [input.entryId,input.supplierId,input.supplierSku?.trim()||null,now],
      );
      if(!updated.rows[0]) throw new Error("Supplier catalogue draft not found or no longer editable");
      await client.query(
        `INSERT INTO buildverse_supplier_catalogue_audit_events
          (supplier_id,entry_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at)
         VALUES($1,$2,$3,'supplier.catalogue_entry.updated',$4::jsonb,$5,$6,$7)`,
        [input.supplierId,input.entryId,input.actorUserId,JSON.stringify({supplierSku:input.supplierSku?.trim()||null}),input.idempotencyKey,input.payloadSha256,now],
      );
      await client.query("COMMIT");
      return {entry:mapEntry(updated.rows[0]),replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error && typeof error==="object" && "code" in error && error.code==="23505") throw new Error("Supplier catalogue SKU is already in use");
      throw error;
    } finally { client.release(); }
  }


  async publishDraft(input:{supplierId:string;entryId:string;actorUserId:string;idempotencyKey:string;payloadSha256:string;now:string}):Promise<{entry:SupplierCatalogueEntry;replayed:boolean}>{
    for(const [v,n] of [[input.supplierId,"Supplier id"],[input.entryId,"Entry id"],[input.actorUserId,"Actor"],[input.idempotencyKey,"Idempotency key"]] as const)if(!v.trim())throw new Error(n+" is required");
    if(input.idempotencyKey.length>128||!/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Supplier catalogue idempotency metadata is invalid");
    const now=new Date(input.now);if(!Number.isFinite(now.getTime()))throw new Error("Catalogue operation timestamp is invalid");
    const c=await this.pool.connect();
    try{
      await c.query("BEGIN");
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",["supplier-catalogue:"+input.supplierId+":"+input.actorUserId+":"+input.idempotencyKey]);
      const p=await c.query(`SELECT s.id FROM buildverse_market_suppliers s
        JOIN buildverse_supplier_organization_memberships m ON m.supplier_id=s.id AND m.user_id=$2 AND m.status='active' AND m.role IN ('owner','admin','operator')
        JOIN buildverse_supplier_representative_authorities a ON a.supplier_id=s.id AND a.representative_user_id=m.user_id AND a.result='verified' AND a.revoked_at IS NULL AND a.authority_scope IN ('catalogue_manage','organization_admin') AND a.effective_at<=$3 AND a.valid_until>$3 AND a.checked_at<=$3
        JOIN buildverse_supplier_representative_identity_verifications i ON i.verification_id=a.identity_verification_id AND i.user_id=a.representative_user_id AND i.result='verified' AND i.revoked_at IS NULL AND i.checked_at<=$3 AND i.valid_until>$3
        JOIN buildverse_supplier_legal_verifications l ON l.verification_id=a.supplier_legal_verification_id AND l.supplier_id=s.id AND l.result='verified' AND l.revoked_at IS NULL AND l.checked_at<=$3 AND l.valid_until>$3
        WHERE s.id=$1 AND s.verification_status='verified' AND s.legal_verification_id=l.verification_id AND s.legal_verification_result='verified'
          AND s.legal_verification_source=l.source_system AND s.legal_verification_checked_at=l.checked_at AND s.legal_verification_valid_until=l.valid_until
        FOR SHARE OF s,m,a,i,l`,[input.supplierId,input.actorUserId,now]);
      if(!p.rows[0])throw new Error("Forbidden: current supplier identity, legal verification, membership and catalogue authority are required");
      const r=await c.query<Row>("SELECT entry_id,action,payload_sha256 FROM buildverse_supplier_catalogue_audit_events WHERE supplier_id=$1 AND actor_user_id=$2 AND idempotency_key=$3 FOR UPDATE",[input.supplierId,input.actorUserId,input.idempotencyKey]);
      if(r.rows[0]){
        if(String(r.rows[0].action)!=="supplier.catalogue_entry.published"||String(r.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier catalogue idempotency conflict");
        const saved=await c.query<Row>("SELECT entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,created_at,updated_at,published_at,withdrawn_at FROM buildverse_supplier_catalogue_entries WHERE entry_id=$1 AND supplier_id=$2",[String(r.rows[0].entry_id),input.supplierId]);
        if(!saved.rows[0])throw new Error("Supplier catalogue idempotency record has no listing");
        await c.query("COMMIT");return {entry:mapEntry(saved.rows[0]),replayed:true};
      }
      const draft=await c.query<Row>(`SELECT entry_id,product_id FROM buildverse_supplier_catalogue_entries
        WHERE entry_id=$1 AND supplier_id=$2 AND catalogue_status='draft' FOR UPDATE`,[input.entryId,input.supplierId]);
      if(!draft.rows[0])throw new Error("Supplier catalogue draft not found or no longer publishable");
      const canonical=await c.query<Row>(`SELECT id FROM buildverse_market_products
        WHERE id=$1 AND publication_status='published' FOR SHARE`,[String(draft.rows[0].product_id)]);
      if(!canonical.rows[0])throw new Error("Published canonical product not found");
      const u=await c.query<Row>(`UPDATE buildverse_supplier_catalogue_entries SET catalogue_status='published',published_at=$3,updated_at=$3
        WHERE entry_id=$1 AND supplier_id=$2 AND catalogue_status='draft'
        RETURNING entry_id,supplier_id,product_id,supplier_sku,catalogue_status,created_by,created_at,updated_at,published_at,withdrawn_at`,[input.entryId,input.supplierId,now]);
      if(!u.rows[0])throw new Error("Supplier catalogue draft not found or no longer publishable");
      await c.query(`INSERT INTO buildverse_supplier_catalogue_audit_events(supplier_id,entry_id,actor_user_id,action,details,idempotency_key,payload_sha256,occurred_at)
        VALUES($1,$2,$3,'supplier.catalogue_entry.published',$4::jsonb,$5,$6,$7)`,
        [input.supplierId,input.entryId,input.actorUserId,JSON.stringify({publishedAt:now.toISOString()}),input.idempotencyKey,input.payloadSha256,now]);
      await c.query("COMMIT");return {entry:mapEntry(u.rows[0]),replayed:false};
    }catch(e){try{await c.query("ROLLBACK")}catch(rollbackError){void rollbackError};if(e&&typeof e==="object"&&"code"in e&&e.code==="23505")throw new Error("Supplier catalogue publication conflict");throw e}
    finally{c.release()}
  }

}
