import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresConstructionMarketRepository } from "./PostgresConstructionMarketRepository";

const makePool = (query: (sql:string, values?:readonly unknown[])=>Promise<{rows:unknown[];rowCount:number|null}>) => {
  const client = { query, release: vi.fn() } as unknown as BimSqlClient;
  return { pool:{ connect:async()=>client } as BimSqlPool, client };
};

describe("PostgresConstructionMarketRepository", () => {
  it("returns only published offers from verified suppliers and excludes expired offers", async () => {
    const query=vi.fn(async (sql:string, _values?:readonly unknown[]) => sql.includes("SELECT o.*") ? { rows:[{
      id:"offer-1",revision_root_offer_id:"offer-root-1",revision_number:3,supplier_id:"supplier-1",product_id:"product-1",product_declared_unit:"piece",
      source_reference:"feed:offer-1",observed_at:"2026-12-20T10:00:00.000Z",valid_until:"2026-12-21T10:00:00.000Z",
      price_minor:"12500",currency:"EUR",unit:"piece",tax_rate_percent:"19",tax_included:true,
      availability:"in_stock",lead_time_days:2,delivery_region:"DE-HE",delivery_terms:"DAP",
      verification_status:"supplier_confirmed",
    }],rowCount:1 } : {rows:[],rowCount:0});
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool,()=>new Date("2026-12-20T12:00:00.000Z"));
    const offers=await repository.listOffers("product-1","DE-HE");
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({id:"offer-1",revisionRootOfferId:"offer-root-1",revisionNumber:3,supplierId:"supplier-1",priceMinor:12500,currency:"EUR",taxRatePercent:19,availability:"in_stock"});
    expect(query.mock.calls[0][0]).toContain("s.verification_status='verified'");
    expect(query.mock.calls[0][0]).toContain("s.legal_verification_valid_until>$3");
    expect(query.mock.calls[0][0]).toContain("v.revoked_at IS NULL");
    expect(query.mock.calls[0][0]).toContain("v.source_system=s.legal_verification_source");
    expect(query.mock.calls[0][0]).toContain("o.publication_status='published'");
    expect(query.mock.calls[0][0]).toContain("buildverse_supplier_offer_confirmations");
    expect(query.mock.calls[0][0]).toContain("c.confirmation_id=o.evidence_document_id");
    expect(query.mock.calls[0][0]).toContain("c.snapshot_sha256=o.evidence_sha256");
    expect(query.mock.calls[0][0]).toContain("o.observed_at>=$4");
    expect(query.mock.calls[0][0]).toContain("o.revoked_at IS NULL");
    expect(query.mock.calls[0][1]?.[3]).toEqual(new Date("2026-12-19T12:00:00.000Z"));
  });


  it("rejects database prices outside the safe integer range instead of rounding them", async () => {
    const query=vi.fn(async (sql:string) => sql.includes("SELECT o.*") ? {rows:[{
      id:"offer-unsafe-price",supplier_id:"supplier-1",product_id:"product-1",product_declared_unit:"piece",
      source_type:"supplier_feed",source_reference:"feed:offer-unsafe-price",
      observed_at:"2026-12-20T10:00:00.000Z",valid_until:"2026-12-21T10:00:00.000Z",
      price_minor:"9007199254740993",currency:"EUR",unit:"piece",tax_rate_percent:"19",tax_included:true,
      availability:"in_stock",lead_time_days:2,delivery_region:"DE-HE",
      verification_status:"supplier_confirmed",revoked_at:null,
    }],rowCount:1}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool,()=>new Date("2026-12-20T12:00:00.000Z"));
    await expect(repository.listOffers("product-1","DE-HE")).rejects.toThrow("exceeds the safe integer range");
  });

  it("does not expose offers whose commercial unit differs from the canonical product unit", async () => {
    const query=vi.fn(async (sql:string) => sql.includes("SELECT o.*") ? {rows:[{
      id:"offer-unit-mismatch",supplier_id:"supplier-1",product_id:"product-1",product_declared_unit:"m3",
      source_type:"supplier_feed",source_reference:"feed:offer-unit-mismatch",
      observed_at:"2026-12-20T10:00:00.000Z",valid_until:"2026-12-21T10:00:00.000Z",
      price_minor:"12500",currency:"EUR",unit:"piece",tax_rate_percent:"19",tax_included:true,
      availability:"in_stock",lead_time_days:2,delivery_region:"DE-HE",
      verification_status:"supplier_confirmed",revoked_at:null,
    }],rowCount:1}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool,()=>new Date("2026-12-20T12:00:00.000Z"));
    expect(await repository.listOffers("product-1","DE-HE")).toEqual([]);
    expect(query.mock.calls[0][0]).toContain("p.declared_unit AS product_declared_unit");
  });

  it("rejects stale offer observations using the configured freshness window", async () => {
    const query=vi.fn(async (sql:string, _values?:readonly unknown[]) => sql.includes("SELECT o.*") ? {rows:[{
      id:"offer-stale",supplier_id:"supplier-1",product_id:"product-1",product_declared_unit:"piece",source_type:"supplier_feed",
      source_reference:"feed:offer-stale",observed_at:"2026-12-18T10:00:00.000Z",valid_until:"2026-12-22T10:00:00.000Z",
      price_minor:"12500",currency:"EUR",unit:"piece",tax_rate_percent:"19",tax_included:true,
      availability:"in_stock",lead_time_days:2,delivery_region:"DE-HE",delivery_terms:"DAP",
      verification_status:"supplier_confirmed",
    }],rowCount:1}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool,()=>new Date("2026-12-20T12:00:00.000Z"),6*60*60*1000);
    expect(await repository.listOffers("product-1","DE-HE")).toEqual([]);
    expect(query.mock.calls[0][1]?.[3]).toEqual(new Date("2026-12-20T06:00:00.000Z"));
  });

  it("rejects invalid freshness configuration", () => {
    const {pool}=makePool(async()=>({rows:[],rowCount:0}));
    expect(()=>new PostgresConstructionMarketRepository(pool,()=>new Date(),0)).toThrow("positive finite duration");
    expect(()=>new PostgresConstructionMarketRepository(pool,()=>new Date(),Number.NaN)).toThrow("positive finite duration");
  });


  it("fails closed when a published product contains invalid certificate metadata", async () => {
    const invalidProduct = {
      id:"product-invalid",manufacturer:"Manufacturer",name:"Product",category:"concrete",
      technical_attributes:{},declared_unit:"m3",
      certificates:[{name:"CE declaration",validFrom:"2027-01-01T00:00:00.000Z",
        validUntil:"2026-01-01T00:00:00.000Z",evidenceSha256:"invalid"}],
    };
    const query=vi.fn(async () => ({rows:[invalidProduct],rowCount:1}));
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool);
    await expect(repository.getProduct("product-invalid")).rejects.toThrow("invalid certificate metadata");
    await expect(repository.searchProducts("concrete")).rejects.toThrow("invalid certificate metadata");
  });

  it("revokes an offer only for an active owner/admin with current identity, legal proof, and commercial authority", async () => {
    const calls:string[]=[]; const query=vi.fn(async (sql:string)=>{calls.push(sql);if(sql.includes("SELECT o.supplier_id"))return {rows:[{supplier_id:"supplier-1"}],rowCount:1};if(sql.includes("UPDATE buildverse_market_offers"))return {rows:[],rowCount:1};return {rows:[],rowCount:1};});
    const {pool,client}=makePool(query); const repository=new PostgresConstructionMarketRepository(pool);
    await repository.revokeOffer("offer-1","supplier-user-1","Offer no longer valid");
    expect(calls[0]).toBe("BEGIN"); expect(calls.some(sql=>sql.includes("buildverse_supplier_organization_memberships"))).toBe(true);
    expect(calls.some(sql=>sql.includes("m.role IN ('owner','admin')")&&sql.includes("m.status='active'"))).toBe(true);
    expect(calls.some(sql=>sql.includes("buildverse_supplier_representative_authorities")&&sql.includes("a.authority_scope IN ('commercial_offers','catalogue_manage','organization_admin')"))).toBe(true);
    expect(calls.some(sql=>sql.includes("buildverse_supplier_representative_identity_verifications")&&sql.includes("i.valid_until > now()"))).toBe(true);
    expect(calls.some(sql=>sql.includes("buildverse_supplier_legal_verifications")&&sql.includes("l.valid_until > now()"))).toBe(true);
    expect(calls.some(sql=>sql.includes("s.legal_verification_id=l.verification_id"))).toBe(true);

    expect(calls.some(sql=>sql.includes("buildverse_market_supplier_memberships"))).toBe(false);
    expect(calls.some(sql=>sql.includes("market.offer.revoked"))).toBe(true); expect(calls.at(-1)).toBe("COMMIT"); expect(client.release).toHaveBeenCalledOnce();
  });

  it("denies revocation when the actor has no active supplier owner or admin membership", async () => {
    const query=vi.fn(async (sql:string) => sql.includes("SELECT o.supplier_id")
      ? {rows:[],rowCount:0} : {rows:[],rowCount:0});
    const {pool,client}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool);
    await expect(repository.revokeOffer("offer-1","outsider-user","Withdrawn")).rejects.toThrow("Forbidden");
    expect(query.mock.calls.some(([sql])=>String(sql).includes("UPDATE buildverse_market_offers"))).toBe(false);
    expect(query.mock.calls.some(([sql])=>String(sql)==="ROLLBACK")).toBe(true);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back offer revocation when the supplier audit append fails", async () => {
    const query=vi.fn(async (sql:string) => {
      if(sql.includes("SELECT o.supplier_id"))return {rows:[{supplier_id:"supplier-1"}],rowCount:1};
      if(sql.includes("UPDATE buildverse_market_offers"))return {rows:[],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_market_supplier_audit_events"))throw new Error("supplier audit unavailable");
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool);
    await expect(repository.revokeOffer("offer-1","supplier-user-1","Withdrawn")).rejects.toThrow("supplier audit unavailable");
    expect(query.mock.calls.some(([sql])=>String(sql)==="ROLLBACK")).toBe(true);
    expect(query.mock.calls.some(([sql])=>String(sql)==="COMMIT")).toBe(false);
  });


  it("approves a draft requirement with a project-role check and atomic audit event", async () => {
    const calls:string[]=[];
    const query=vi.fn(async (sql:string) => {
      calls.push(sql.trim());
      if(sql.includes("SELECT r.* FROM buildverse_market_requirements"))return {rows:[{
        id:"req-review",owner_id:"user-1",project_id:"project-1",model_revision_id:"revision-1",element_global_id:"0abcdefghijklmnopqrstu",
        product_category:"concrete",specification:{grade:"C30/37"},quantity:"2.5",unit:"m3",required_by:null,status:"draft",revision:1,
      }],rowCount:1};
      if(sql.includes("UPDATE buildverse_market_requirements"))return {rows:[{
        id:"req-review",owner_id:"user-1",project_id:"project-1",model_revision_id:"revision-1",element_global_id:"0abcdefghijklmnopqrstu",
        product_category:"concrete",specification:{grade:"C30/37"},quantity:"2.5",unit:"m3",required_by:null,status:"approved",revision:2,
      }],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool,client}=makePool(query);
    const result=await new PostgresConstructionMarketRepository(pool).reviewRequirement("req-review","reviewer-1","approved");
    expect(result.status).toBe("approved");
    expect(calls[0]).toBe("BEGIN");
    expect(calls.some(sql=>sql.includes("FOR UPDATE OF r,m"))).toBe(true);
    expect(calls.some(sql=>sql.includes("revision=revision+1"))).toBe(true);
    expect(calls.some(sql=>sql.includes("INSERT INTO buildverse_market_audit_events"))).toBe(true);
    expect(calls.at(-1)).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("requires a reason to reject a requirement and rejects stale review transitions", async () => {
    const {pool}=makePool(async (sql:string)=>sql.includes("SELECT r.* FROM buildverse_market_requirements")
      ? {rows:[{id:"req-review",owner_id:"user-1",project_id:"project-1",model_revision_id:"revision-1",element_global_id:"0abcdefghijklmnopqrstu",
          product_category:"concrete",specification:{},quantity:"1",unit:"m3",required_by:null,status:"approved",revision:2}],rowCount:1}
      : {rows:[],rowCount:0});
    const repository=new PostgresConstructionMarketRepository(pool);
    await expect(repository.reviewRequirement("req-review","reviewer-1","rejected")).rejects.toThrow("reason when rejected");
    await expect(repository.reviewRequirement("req-review","reviewer-1","approved")).rejects.toThrow("review conflict");
  });

  it("creates a project-scoped BIM requirement and its audit event in one transaction", async () => {
    const calls:string[]=[];
    const query=vi.fn(async (sql:string) => {
      calls.push(sql.trim().split(/\\s+/).slice(0,3).join(" "));
      if(sql.includes("SELECT role FROM buildverse_project_memberships"))return {rows:[{role:"editor"}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_market_requirements"))return {rows:[{
        id:"req-1",owner_id:"user-1",project_id:"project-1",model_revision_id:"revision-1",
        element_global_id:"0abcdefghijklmnopqrstu",product_category:"concrete",
        specification:{grade:"C30/37"},quantity:"2.5",unit:"m3",required_by:null,status:"draft",
      }],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool,client}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool);
    const result=await repository.saveRequirement({
      id:"req-1",ownerId:"user-1",projectId:"project-1",modelRevisionId:"revision-1",
      elementGlobalId:"0abcdefghijklmnopqrstu",productCategory:"concrete",
      specification:{grade:"C30/37"},quantity:2.5,unit:"m3",requiredBy:null,status:"draft",
    });
    expect(result.quantity).toBe(2.5);
    expect(calls[0]).toBe("BEGIN");
    expect(query.mock.calls.some(([sql])=>String(sql).includes("INSERT INTO buildverse_market_audit_events"))).toBe(true);
    expect(calls.at(-1)).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back requirement creation when the audit append fails", async () => {
    const query=vi.fn(async (sql:string) => {
      if(sql.includes("SELECT role FROM buildverse_project_memberships"))return {rows:[{role:"owner"}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_market_requirements"))return {rows:[{
        id:"req-1",owner_id:"user-1",project_id:"project-1",model_revision_id:"revision-1",
        element_global_id:"0abcdefghijklmnopqrstu",product_category:"concrete",
        specification:{},quantity:"1",unit:"m3",required_by:null,status:"draft",
      }],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_market_audit_events"))throw new Error("audit unavailable");
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool);
    await expect(repository.saveRequirement({
      id:"req-1",ownerId:"user-1",projectId:"project-1",modelRevisionId:"revision-1",
      elementGlobalId:"0abcdefghijklmnopqrstu",productCategory:"concrete",
      specification:{},quantity:1,unit:"m3",requiredBy:null,status:"draft",
    })).rejects.toThrow("audit unavailable");
    expect(query.mock.calls.some(([sql])=>String(sql)==="ROLLBACK")).toBe(true);
  });

  it("does not allow a viewer to create procurement requirements", async () => {
    const query=vi.fn(async (sql:string) => sql.includes("SELECT role FROM buildverse_project_memberships")
      ? {rows:[{role:"viewer"}],rowCount:1} : {rows:[],rowCount:0});
    const {pool}=makePool(query);
    const repository=new PostgresConstructionMarketRepository(pool);
    await expect(repository.saveRequirement({
      id:"req-2",ownerId:"user-1",projectId:"project-1",modelRevisionId:"revision-1",
      elementGlobalId:"0abcdefghijklmnopqrstu",productCategory:"concrete",
      specification:{},quantity:1,unit:"m3",requiredBy:null,status:"draft",
    })).rejects.toThrow("Forbidden");
    expect(query.mock.calls.some(([sql])=>String(sql).includes("INSERT INTO buildverse_market_requirements"))).toBe(false);
  });
  it("excludes suppliers whose current legal verification evidence is expired, revoked or detached", async () => {
    const query=vi.fn(async (sql:string, _values?:readonly unknown[]) => sql.includes("SELECT DISTINCT s.*")
      ? {rows:[],rowCount:0}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    const now=new Date("2026-12-27T12:00:00.000Z");
    const repository=new PostgresConstructionMarketRepository(pool,()=>now);
    expect(await repository.listSuppliers("DE-HE")).toEqual([]);
    const sql=query.mock.calls[0][0];
    expect(sql).toContain("s.legal_verification_valid_until>$1");
    expect(sql).toContain("v.revoked_at IS NULL");
    expect(sql).toContain("v.source_system=s.legal_verification_source");
    expect(sql).toContain("v.checked_at=s.legal_verification_checked_at");
    expect(sql).toContain("v.valid_until=s.legal_verification_valid_until");
    expect(sql).toContain("buildverse_supplier_offer_confirmations");
    expect(sql).toContain("c.valid_until>$1");
    expect(query.mock.calls[0][1]?.[0]).toBe(now);
  });

  it("filters product offers when the supplier legal verification is no longer current", async () => {
    const query=vi.fn(async (sql:string, _values?:readonly unknown[]) => sql.includes("SELECT o.*")
      ? {rows:[],rowCount:0}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    const now=new Date("2026-12-27T12:00:00.000Z");
    const repository=new PostgresConstructionMarketRepository(pool,()=>now);
    expect(await repository.listOffers("product-1","DE-HE")).toEqual([]);
    const sql=query.mock.calls[0][0];
    expect(sql).toContain("s.legal_verification_valid_until>$3");
    expect(sql).toContain("v.revoked_at IS NULL");
    expect(sql).toContain("v.source_system=s.legal_verification_source");
    expect(sql).toContain("v.checked_at=s.legal_verification_checked_at");
    expect(sql).toContain("v.valid_until=s.legal_verification_valid_until");
    expect(sql).toContain("buildverse_supplier_offer_confirmations");
    expect(sql).toContain("c.valid_until>$3");
    expect(query.mock.calls[0][1]?.[2]).toBe(now);
  });

});
