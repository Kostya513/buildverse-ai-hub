import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresSupplierCatalogueRepository } from "./PostgresSupplierCatalogueRepository";

const makePool=(query:(sql:string,values?:readonly unknown[])=>Promise<{rows:unknown[];rowCount:number|null}>)=>{
  const client={query,release:vi.fn()} as unknown as BimSqlClient;
  return {pool:{connect:async()=>client} as BimSqlPool,client};
};

describe("PostgresSupplierCatalogueRepository",()=>{
  it("creates a private supplier listing only with current legal, identity and catalogue authority",async()=>{
    const calls:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      calls.push(sql);
      if(sql.includes("FROM buildverse_supplier_catalogue_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("SELECT s.id FROM buildverse_market_suppliers"))return {rows:[{id:"supplier-1"}],rowCount:1};
      if(sql.includes("SELECT id FROM buildverse_market_products"))return {rows:[{id:"product-1"}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_supplier_catalogue_entries"))return {rows:[{
        entry_id:"entry-1",supplier_id:"supplier-1",product_id:"product-1",supplier_sku:"SKU-1",
        catalogue_status:"draft",created_by:"actor-1",created_at:"2026-12-28T10:00:00.000Z",
        updated_at:"2026-12-28T10:00:00.000Z",published_at:null,withdrawn_at:null,
      }],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool,client}=makePool(query);
    const result=await new PostgresSupplierCatalogueRepository(pool).createDraft({
      supplierId:"supplier-1",productId:"product-1",supplierSku:"SKU-1",actorUserId:"actor-1",
      idempotencyKey:"request-1",payloadSha256:"a".repeat(64),now:"2026-12-28T10:00:00.000Z",
    });
    expect(result.replayed).toBe(false);
    expect(result.entry.catalogueStatus).toBe("draft");
    expect(calls.some(sql=>sql.includes("pg_advisory_xact_lock"))).toBe(true);
    const permissionSql=calls.find(sql=>sql.includes("FROM buildverse_market_suppliers"));
    expect(permissionSql).toContain("a.authority_scope IN ('catalogue_manage','organization_admin')");
    expect(permissionSql).toContain("i.valid_until > $3");
    expect(permissionSql).toContain("l.valid_until > $3");
    expect(permissionSql).toContain("s.legal_verification_id=l.verification_id");
    expect(calls.some(sql=>sql.includes("publication_status='published'"))).toBe(true);
    expect(calls.some(sql=>sql.includes("supplier.catalogue_entry.created"))).toBe(true);
    expect(calls.at(-1)).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("fails closed when the representative has no current catalogue authority",async()=>{
    const query=vi.fn(async(sql:string)=>sql.includes("FROM buildverse_supplier_catalogue_audit_events")
      ?{rows:[],rowCount:0}:sql.includes("FROM buildverse_market_suppliers")?{rows:[],rowCount:0}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    await expect(new PostgresSupplierCatalogueRepository(pool).createDraft({
      supplierId:"supplier-1",productId:"product-1",supplierSku:null,actorUserId:"actor-1",
      idempotencyKey:"request-1",payloadSha256:"a".repeat(64),now:"2026-12-28T10:00:00.000Z",
    })).rejects.toThrow("Forbidden");
    expect(query.mock.calls.some(([sql])=>String(sql).includes("INSERT INTO buildverse_supplier_catalogue_entries"))).toBe(false);
    expect(query.mock.calls.some(([sql])=>String(sql)==="ROLLBACK")).toBe(true);
  });

  it("requires current representative, legal and catalogue authority to read supplier listings",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_market_suppliers"))return {rows:[],rowCount:0};
      return {rows:[],rowCount:0};
    });
    const {pool}=makePool(query);
    await expect(new PostgresSupplierCatalogueRepository(pool).listEntries("supplier-1","actor-1"))
      .rejects.toThrow("current supplier identity, legal verification, membership and catalogue authority");
    const permissionSql=statements.find(sql=>sql.includes("FROM buildverse_market_suppliers"));
    expect(permissionSql).toContain("a.authority_scope IN ('catalogue_manage','organization_admin')");
    expect(permissionSql).toContain("i.valid_until > now()");
    expect(permissionSql).toContain("l.valid_until > now()");
    expect(permissionSql).toContain("FOR SHARE OF s,m,a,i,l");
    expect(statements).toContain("ROLLBACK");
    expect(statements.some(sql=>sql.includes("FROM buildverse_supplier_catalogue_entries"))).toBe(false);
  });

  it("updates only a draft listing under current supplier authority and records immutable audit",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_market_suppliers"))return {rows:[{id:"supplier-1"}],rowCount:1};
      if(sql.includes("FROM buildverse_supplier_catalogue_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("UPDATE buildverse_supplier_catalogue_entries"))return {rows:[{
        entry_id:"entry-1",supplier_id:"supplier-1",product_id:"product-1",supplier_sku:"SKU-2",
        catalogue_status:"draft",created_by:"actor-1",created_at:"2026-12-28T10:00:00.000Z",
        updated_at:"2026-12-28T11:00:00.000Z",published_at:null,withdrawn_at:null,
      }],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresSupplierCatalogueRepository(pool).updateDraft({
      supplierId:"supplier-1",entryId:"entry-1",supplierSku:"SKU-2",actorUserId:"actor-1",
      idempotencyKey:"edit-1",payloadSha256:"b".repeat(64),now:"2026-12-28T11:00:00.000Z",
    });
    expect(result.entry.supplierSku).toBe("SKU-2");
    expect(result.entry.catalogueStatus).toBe("draft");
    expect(statements.some(sql=>sql.includes("catalogue_status='draft'"))).toBe(true);
    expect(statements.some(sql=>sql.includes("supplier.catalogue_entry.updated"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("publishes only a draft under current authority and writes audit",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{statements.push(sql);
      if(sql.includes("FROM buildverse_market_suppliers"))return {rows:[{id:"supplier-1"}],rowCount:1};
      if(sql.includes("FROM buildverse_supplier_catalogue_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("FROM buildverse_supplier_catalogue_entries")&&sql.includes("FOR UPDATE"))return {rows:[{entry_id:"entry-1",product_id:"product-1"}],rowCount:1};
      if(sql.includes("FROM buildverse_market_products"))return {rows:[{id:"product-1"}],rowCount:1};
      if(sql.includes("UPDATE buildverse_supplier_catalogue_entries"))return {rows:[{entry_id:"entry-1",supplier_id:"supplier-1",product_id:"product-1",supplier_sku:"SKU-1",catalogue_status:"published",created_by:"actor-1",created_at:"2026-12-28T10:00:00Z",updated_at:"2026-12-28T11:00:00Z",published_at:"2026-12-28T11:00:00Z",withdrawn_at:null}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const result=await new PostgresSupplierCatalogueRepository(pool).publishDraft({supplierId:"supplier-1",entryId:"entry-1",actorUserId:"actor-1",idempotencyKey:"publish-1",payloadSha256:"c".repeat(64),now:"2026-12-28T11:00:00Z"});
    expect(result.entry.catalogueStatus).toBe("published");
    expect(result.entry.publishedAt).toBe("2026-12-28T11:00:00.000Z");
    expect(statements.some(sql=>sql.includes("catalogue_status='draft'"))).toBe(true);
    expect(statements.some(sql=>sql.includes("FROM buildverse_supplier_catalogue_entries")&&sql.includes("FOR UPDATE"))).toBe(true);
    expect(statements.some(sql=>sql.includes("FROM buildverse_market_products")&&sql.includes("publication_status='published'")&&sql.includes("FOR SHARE"))).toBe(true);
    expect(statements.some(sql=>sql.includes("supplier.catalogue_entry.published"))).toBe(true);
    expect(statements.at(-1)).toBe("COMMIT");
  });

  it("does not publish a draft when its canonical product has been withdrawn",async()=>{
    const statements:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      statements.push(sql);
      if(sql.includes("FROM buildverse_market_suppliers"))return {rows:[{id:"supplier-1"}],rowCount:1};
      if(sql.includes("FROM buildverse_supplier_catalogue_audit_events"))return {rows:[],rowCount:0};
      if(sql.includes("FROM buildverse_supplier_catalogue_entries")&&sql.includes("FOR UPDATE"))return {rows:[{entry_id:"entry-1",product_id:"product-1"}],rowCount:1};
      if(sql.includes("FROM buildverse_market_products"))return {rows:[],rowCount:0};
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    await expect(new PostgresSupplierCatalogueRepository(pool).publishDraft({
      supplierId:"supplier-1",entryId:"entry-1",actorUserId:"actor-1",
      idempotencyKey:"publish-withdrawn",payloadSha256:"d".repeat(64),now:"2026-12-28T11:00:00Z",
    })).rejects.toThrow("Published canonical product not found");
    expect(statements.some(sql=>sql.includes("UPDATE buildverse_supplier_catalogue_entries"))).toBe(false);
    expect(statements.at(-1)).toBe("ROLLBACK");
  });

  it("rejects a product that is not already published in the canonical catalogue",async()=>{
    const query=vi.fn(async(sql:string)=>sql.includes("FROM buildverse_supplier_catalogue_audit_events")
      ?{rows:[],rowCount:0}:sql.includes("FROM buildverse_market_suppliers")?{rows:[{id:"supplier-1"}],rowCount:1}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    await expect(new PostgresSupplierCatalogueRepository(pool).createDraft({
      supplierId:"supplier-1",productId:"unpublished",supplierSku:null,actorUserId:"actor-1",
      idempotencyKey:"request-1",payloadSha256:"a".repeat(64),now:"2026-12-28T10:00:00.000Z",
    })).rejects.toThrow("Published canonical product not found");
  });
});
