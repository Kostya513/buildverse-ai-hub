import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { BimProductAssignmentAuditEvent } from "@/application/ports/BimProductAssignmentReviewRepository";
import { PostgresBimProductAssignmentRepository, PostgresProcurementRequestRepository } from "./PostgresBimMarketDecisionRepository";

const assignment: BimProductAssignment = {
  id:"assignment-1", ownerId:"owner-1", projectId:"project-1", modelRevisionId:"revision-1",
  elementGlobalId:"0A1_b2C3d4E5f6G7h8I9jK", requirementId:"requirement-1",
  productId:"product-1", catalogueVersion:"v7", specificationSnapshotId:"snapshot-1",
  marketOfferId:"offer-1", supplierId:"supplier-1",
  offerObservedAt:"2026-12-20T10:00:00.000Z", offerValidUntil:"2026-12-31T23:59:59.000Z",
  unitPriceMinor:1250, currency:"EUR", taxRatePercent:19, taxIncluded:false,
  quantity:10, unit:"m2", status:"proposed", proposedBy:"owner-1",
  createdAt:"2026-12-20T11:00:00.000Z",
};
const auditEvent: BimProductAssignmentAuditEvent = {
  id:"audit-1", ownerId:"owner-1", projectId:"project-1", assignmentId:assignment.id,
  actorId:"reviewer-1", decision:"approved", reason:null,
  occurredAt:"2026-12-20T12:00:00.000Z", previousStatus:"proposed", resultingStatus:"approved",
};
const makePool = (query:(sql:string,values?:readonly unknown[])=>Promise<{rows:unknown[];rowCount:number|null}>) => {
  const client={query,release:vi.fn()} as unknown as BimSqlClient;
  return {pool:{connect:vi.fn(async()=>client)} as BimSqlPool,client};
};

describe("PostgresBimProductAssignmentRepository",()=>{
  it("creates a proposed assignment and its audit event atomically after project-role validation",async()=>{
    const calls:string[]=[];
    const query=vi.fn(async(sql:string)=>{
      calls.push(sql.trim());
      if(sql.includes("SELECT role FROM buildverse_project_memberships"))return {rows:[{role:"editor"}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_bim_product_assignments"))return {rows:[{assignment_json:assignment}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool,client}=makePool(query);
    const saved=await new PostgresBimProductAssignmentRepository(pool).create(assignment);
    expect(saved).toEqual(assignment);
    expect(calls[0]).toBe("BEGIN");
    expect(calls.some(sql=>sql.includes("buildverse_project_memberships")&&sql.includes("FOR UPDATE"))).toBe(true);
    expect(calls.some(sql=>sql.includes("INSERT INTO buildverse_market_audit_events"))).toBe(true);
    expect(calls.at(-1)).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back assignment creation when audit persistence fails",async()=>{
    const query=vi.fn(async(sql:string)=>{
      if(sql.includes("SELECT role FROM buildverse_project_memberships"))return {rows:[{role:"owner"}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_bim_product_assignments"))return {rows:[{assignment_json:assignment}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_market_audit_events"))throw new Error("audit unavailable");
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    await expect(new PostgresBimProductAssignmentRepository(pool).create(assignment)).rejects.toThrow("audit unavailable");
    expect(query.mock.calls.some(([sql])=>String(sql)==="ROLLBACK")).toBe(true);
    expect(query.mock.calls.some(([sql])=>String(sql)==="COMMIT")).toBe(false);
  });

  it("denies assignment creation for a viewer before inserting any assignment",async()=>{
    const query=vi.fn(async(sql:string)=>sql.includes("SELECT role FROM buildverse_project_memberships")
      ? {rows:[{role:"viewer"}],rowCount:1}:{rows:[],rowCount:0});
    const {pool}=makePool(query);
    await expect(new PostgresBimProductAssignmentRepository(pool).create(assignment)).rejects.toThrow("Forbidden");
    expect(query.mock.calls.some(([sql])=>String(sql).includes("INSERT INTO buildverse_bim_product_assignments"))).toBe(false);
  });

  it("commits an approved/rejected transition and audit event in one transaction",async()=>{
    const approved={...assignment,status:"approved" as const,approvedBy:"reviewer-1",approvedAt:auditEvent.occurredAt};
    const query=vi.fn(async(sql:string)=>{
      if(sql.includes("SELECT role FROM buildverse_project_memberships"))return {rows:[{role:"admin"}],rowCount:1};
      if(sql.includes("UPDATE buildverse_bim_product_assignments"))return {rows:[{id:assignment.id}],rowCount:1};
      return {rows:[],rowCount:1};
    });
    const {pool,client}=makePool(query);
    const result=await new PostgresBimProductAssignmentRepository(pool).commitDecision({
      assignment:approved,expectedStatus:"proposed",auditEvent,
    });
    expect(result).toEqual(approved);
    expect(query.mock.calls.some(([sql])=>String(sql).includes("WHERE id=$1 AND owner_id=$2 AND project_id=$3 AND status=$6"))).toBe(true);
    expect(query.mock.calls.some(([sql])=>String(sql).includes("INSERT INTO buildverse_bim_product_assignment_audit_events"))).toBe(true);
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rejects a concurrent assignment decision and rolls back without an audit append",async()=>{
    const rejected={...assignment,status:"rejected" as const,rejectedBy:"reviewer-1",rejectedAt:auditEvent.occurredAt,rejectionReason:"Not suitable"};
    const query=vi.fn(async(sql:string)=>sql.includes("SELECT role FROM buildverse_project_memberships")
      ? {rows:[{role:"editor"}],rowCount:1}
      : sql.includes("UPDATE buildverse_bim_product_assignments")?{rows:[],rowCount:0}:{rows:[],rowCount:1});
    const {pool}=makePool(query);
    await expect(new PostgresBimProductAssignmentRepository(pool).commitDecision({
      assignment:rejected,expectedStatus:"proposed",
      auditEvent:{...auditEvent,decision:"rejected",reason:"Not suitable",resultingStatus:"rejected"},
    })).rejects.toThrow("concurrent review");
    expect(query.mock.calls.some(([sql])=>String(sql).includes("INSERT INTO buildverse_bim_product_assignment_audit_events"))).toBe(false);
    expect(query.mock.calls.some(([sql])=>String(sql)==="ROLLBACK")).toBe(true);
  });
});

describe("PostgresProcurementRequestRepository",()=>{
  const draft={
    id:"rfq-1",ownerId:"owner-1",projectId:"project-1",supplierId:"supplier-1",currency:"EUR",
    status:"draft" as const,createdAt:"2026-12-20T12:00:00.000Z",createdBy:"owner-1",
    sentAt:null,notes:null,lines:[{
      id:"line-1",requirementId:"requirement-1",elementGlobalId:"0A1_b2C3d4E5f6G7h8I9jK",
      productId:"product-1",offerId:"offer-1",supplierId:"supplier-1",quantity:10,unit:"m2",unitPriceMinor:1250,
      currency:"EUR",taxRatePercent:19,taxIncluded:false,estimatedSubtotalMinor:12500,
    }],
  };
  it("persists an unsent RFQ and audit event atomically",async()=>{
    const query=vi.fn(async(sql:string)=>sql.includes("INSERT INTO buildverse_procurement_requests")
      ? {rows:[{request_json:draft}],rowCount:1}:{rows:[{role:"owner"}],rowCount:1});
    const {pool,client}=makePool(query);
    const saved=await new PostgresProcurementRequestRepository(pool).createDraft(draft);
    expect(saved).toEqual(draft);
    expect(query.mock.calls.some(([sql])=>String(sql).includes("INSERT INTO buildverse_market_audit_events"))).toBe(true);
    expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("rolls back an RFQ draft when its audit append fails",async()=>{
    const query=vi.fn(async(sql:string)=>{
      if(sql.includes("SELECT role FROM buildverse_project_memberships"))return {rows:[{role:"owner"}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_procurement_requests"))return {rows:[{request_json:draft}],rowCount:1};
      if(sql.includes("INSERT INTO buildverse_market_audit_events"))throw new Error("audit unavailable");
      return {rows:[],rowCount:1};
    });
    const {pool}=makePool(query);
    await expect(new PostgresProcurementRequestRepository(pool).createDraft(draft)).rejects.toThrow("audit unavailable");
    expect(query.mock.calls.some(([sql])=>String(sql)==="ROLLBACK")).toBe(true);
    expect(query.mock.calls.some(([sql])=>String(sql)==="COMMIT")).toBe(false);
  });

  it("rejects RFQ lines assigned to a different supplier or currency before opening a transaction",async()=>{
    const query=vi.fn(async()=>({rows:[],rowCount:0}));
    const {pool}=makePool(query);
    const repository=new PostgresProcurementRequestRepository(pool);
    await expect(repository.createDraft({...draft,lines:[{...draft.lines[0],supplierId:"supplier-2"}]})).rejects.toThrow("Every RFQ line must belong to the request supplier");
    await expect(repository.createDraft({...draft,lines:[{...draft.lines[0],currency:"USD"}]})).rejects.toThrow("Every RFQ line must use the request currency");
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("refuses an empty or already-sent RFQ draft",async()=>{
    const {pool}=makePool(async()=>({rows:[],rowCount:0}));
    const repository=new PostgresProcurementRequestRepository(pool);
    await expect(repository.createDraft({...draft,lines:[]})).rejects.toThrow("Only non-empty unsent RFQ drafts");
    await expect(repository.createDraft({...draft,sentAt:"2026-12-20T13:00:00.000Z"})).rejects.toThrow("Only non-empty unsent RFQ drafts");
  });
});
