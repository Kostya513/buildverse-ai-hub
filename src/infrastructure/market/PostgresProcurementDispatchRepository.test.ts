import { describe, expect, it, vi } from "vitest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresProcurementDispatchRepository, PostgresProcurementDispatchWorkerRepository, PostgresSupplierDeliveryRouteRepository } from "./PostgresProcurementDispatchRepository";
import type { ProcurementDispatchCommand } from "@/application/ports/ProcurementDispatchRepository";

const route={supplierId:"supplier-1",routeId:"route-1",channel:"supplier_portal" as const,verifiedAt:"2026-12-22T06:00:00.000Z",validUntil:"2027-01-22T06:00:00.000Z",active:true,providerConfigRef:"supplier-portal:route-1"};
const rfq={id:"rfq-1",ownerId:"owner-1",projectId:"project-1",supplierId:"supplier-1",currency:"EUR",status:"draft" as const,lines:[{requirementId:"req-1",elementGlobalId:"0abcdefghijklmnopqrstu",productId:"product-1",offerId:"offer-1",quantity:2,unit:"piece",unitPriceMinor:1000,currency:"EUR",supplierId:"supplier-1"}],createdAt:"2026-12-22T06:05:00.000Z",createdBy:"editor-1",sentAt:null,notes:""};
const command:ProcurementDispatchCommand={idempotencyKey:"idem-1",dispatchId:"dispatch-1",ownerId:"owner-1",projectId:"project-1",requestedBy:"editor-1",requestedAt:"2026-12-22T06:10:00.000Z",route,rfqSnapshot:rfq};
const makePool=(query: (sql:string,values?:readonly unknown[])=>Promise<{rows:unknown[];rowCount:number|null}>)=>{
 const client={query,release:vi.fn()} as unknown as BimSqlClient;
 return {pool:{connect:async()=>client} as BimSqlPool,client};
};

describe("PostgreSQL procurement dispatch repositories",()=>{
 it("returns only a currently verified active supplier route",async()=>{
  const query=vi.fn(async(_sql:string,_values?:readonly unknown[])=>({rows:[{id:"route-1",supplier_id:"supplier-1",channel:"supplier_portal",verified_at:route.verifiedAt,valid_until:route.validUntil,active:true,route_json:{providerConfigRef:route.providerConfigRef}}],rowCount:1}));
  const {pool}=makePool(query);
  const repository=new PostgresSupplierDeliveryRouteRepository(pool,()=>new Date("2026-12-22T06:30:00.000Z"));
  await expect(repository.getVerifiedActiveRoute("supplier-1")).resolves.toEqual(route);
  expect(query.mock.calls[0][0]).toContain("valid_until > $2");
 });

 it("rejects supplier route configuration containing arbitrary endpoint or secret fields",async()=>{
  const query=vi.fn(async()=>({rows:[{id:"route-1",supplier_id:"supplier-1",channel:"supplier_portal",
   verified_at:route.verifiedAt,valid_until:route.validUntil,active:true,
   route_json:{providerConfigRef:route.providerConfigRef,endpoint:"https://untrusted.example"}}],rowCount:1}));
  const {pool}=makePool(query);
  const repository=new PostgresSupplierDeliveryRouteRepository(pool,()=>new Date("2026-12-22T06:30:00.000Z"));
  await expect(repository.getVerifiedActiveRoute("supplier-1"))
   .rejects.toThrow("only a valid opaque provider configuration reference");
 });

 it("writes the immutable RFQ and route snapshots with the outbox and audit in one transaction",async()=>{
  const calls:string[]=[];
  const query=vi.fn(async(sql:string,_values?:readonly unknown[])=>{
   calls.push(sql);
   if(sql.includes("FROM buildverse_project_memberships m"))return {rows:[{role:"editor"}],rowCount:1};
   if(sql.includes("SELECT * FROM buildverse_procurement_dispatch_outbox"))return {rows:[],rowCount:0};
   if(sql.includes("SELECT id,supplier_id,channel,verified_at,valid_until,active,route_json FROM buildverse_supplier_delivery_routes"))return {rows:[{id:"route-1",supplier_id:"supplier-1",channel:"supplier_portal",verified_at:route.verifiedAt,valid_until:route.validUntil,active:true,route_json:{providerConfigRef:route.providerConfigRef}}],rowCount:1};
   if(sql.includes("SELECT request_json FROM buildverse_procurement_requests"))return {rows:[{request_json:rfq}],rowCount:1};
   return {rows:[],rowCount:1};
  });
  const {pool,client}=makePool(query);
  const repository=new PostgresProcurementDispatchRepository(pool);
  await expect(repository.enqueue(command)).resolves.toMatchObject({dispatchId:"dispatch-1",status:"queued"});
  expect(calls.some(sql=>sql.includes("INSERT INTO buildverse_procurement_dispatch_outbox"))).toBe(true);
  expect(query.mock.calls.some(([,values])=>values?.includes("procurement.rfq.dispatch_queued"))).toBe(true);
  expect(calls[0]).toBe("BEGIN");
  expect(calls.at(-1)).toBe("COMMIT");
  expect(client.release).toHaveBeenCalledOnce();
 });

 it("rejects a route belonging to a different RFQ supplier before enqueue",async()=>{
  const query=vi.fn(async(sql:string,_values?:readonly unknown[])=>sql.includes("FROM buildverse_project_memberships m")?{rows:[{role:"editor"}],rowCount:1}:{rows:[],rowCount:0});
  const {pool}=makePool(query);
  await expect(new PostgresProcurementDispatchRepository(pool).enqueue({...command,route:{...route,supplierId:"other-supplier"}})).rejects.toThrow("inconsistent");
 });

 it("claims a due job with a lease and skips locked work",async()=>{
  const row={dispatch_id:command.dispatchId,idempotency_key:command.idempotencyKey,owner_id:command.ownerId,project_id:command.projectId,requested_by:command.requestedBy,requested_at:command.requestedAt,route_snapshot:JSON.stringify(route),rfq_snapshot:JSON.stringify(rfq),state:"processing",attempt:1,available_at:command.requestedAt,lease_token:"lease-1",lease_expires_at:"2026-12-22T06:20:00.000Z",provider_message_id:null,delivered_at:null,last_error_code:null};
  const query=vi.fn(async(sql:string)=>sql.includes("WITH candidate")?{rows:[row],rowCount:1}:{rows:[],rowCount:1});
  const {pool,client}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  const job=await repository.claimDue({now:"2026-12-22T06:10:00.000Z",leaseToken:"lease-1",leaseExpiresAt:"2026-12-22T06:20:00.000Z"});
  expect(job).toMatchObject({dispatchId:"dispatch-1",state:"processing",attempt:1,leaseToken:"lease-1",route,rfqSnapshot:rfq});
  expect(query.mock.calls.some(([sql])=>sql.includes("FOR UPDATE OF o SKIP LOCKED"))).toBe(true);
  expect(query.mock.calls[0][0]).toBe("BEGIN");
  expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  expect(client.release).toHaveBeenCalledOnce();
 });

 it("quarantines expired in-flight leases instead of reclaiming and resending the RFQ",async()=>{
  const expiredRow={dispatch_id:command.dispatchId,idempotency_key:command.idempotencyKey,owner_id:command.ownerId,project_id:command.projectId,requested_by:command.requestedBy,requested_at:command.requestedAt,route_snapshot:JSON.stringify(route),rfq_snapshot:JSON.stringify(rfq),state:"delivery_unknown",attempt:1,available_at:command.requestedAt,lease_token:null,lease_expires_at:null,provider_message_id:null,delivered_at:null,last_error_code:"WORKER_LEASE_EXPIRED"};
  const query=vi.fn(async(sql:string,_values?:readonly unknown[])=>{
   if(sql.includes("UPDATE buildverse_procurement_dispatch_outbox") && sql.includes("WORKER_LEASE_EXPIRED"))return {rows:[expiredRow],rowCount:1};
   return {rows:[],rowCount:0};
  });
  const {pool,client}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  await expect(repository.claimDue({now:"2026-12-22T06:30:00.000Z",leaseToken:"lease-2",leaseExpiresAt:"2026-12-22T06:40:00.000Z"})).resolves.toBeNull();
  expect(query.mock.calls.some(([,values])=>values?.includes("procurement.rfq.delivery_unknown"))).toBe(true);
  const claimSql=query.mock.calls.find(([sql])=>sql.includes("WITH candidate"))?.[0] ?? "";
  expect(claimSql).toContain("o.state IN ('queued','retryable_failed')");
  expect(claimSql).not.toContain("o.state='processing'");
  expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  expect(client.release).toHaveBeenCalledOnce();
 });

 it("marks a claimed job inactive when its verified supplier route has expired or been revoked",async()=>{
  const row={dispatch_id:command.dispatchId,idempotency_key:command.idempotencyKey,owner_id:command.ownerId,project_id:command.projectId,requested_by:command.requestedBy,requested_at:command.requestedAt,route_snapshot:JSON.stringify(route),rfq_snapshot:JSON.stringify(rfq),state:"processing",attempt:1,available_at:command.requestedAt,lease_token:"lease-1",lease_expires_at:"2026-12-22T06:20:00.000Z",provider_message_id:null,delivered_at:null,last_error_code:null,route_current:false};
  const query=vi.fn(async(sql:string)=>sql.includes("WITH candidate")?{rows:[row],rowCount:1}:{rows:[],rowCount:1});
  const {pool}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  const job=await repository.claimDue({now:"2026-12-22T06:30:00.000Z",leaseToken:"lease-1",leaseExpiresAt:"2026-12-22T06:40:00.000Z"});
  expect(job?.route.active).toBe(false);
  const claimSql=query.mock.calls.find(([sql])=>sql.includes("WITH candidate"))?.[0] ?? "";
  expect(claimSql).toContain("buildverse_supplier_delivery_routes");
  expect(claimSql).toContain("route_current");
 });

 it("renews only the current unexpired processing lease using compare-and-set",async()=>{
  const query=vi.fn(async(sql:string)=>sql.includes("UPDATE buildverse_procurement_dispatch_outbox")?{rows:[{dispatch_id:"dispatch-1"}],rowCount:1}:{rows:[],rowCount:1});
  const {pool,client}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  await expect(repository.renewLease({dispatchId:"dispatch-1",leaseToken:"lease-1",now:"2026-12-22T06:10:00.000Z",leaseExpiresAt:"2026-12-22T06:20:00.000Z"})).resolves.toBe(true);
  expect(query.mock.calls[0][0]).toContain("lease_expires_at > $3");
  expect(query.mock.calls[0][0]).toContain("AND $4 > lease_expires_at");
  expect(client.release).toHaveBeenCalledOnce();
 });
 it("commits delivery receipt and audit only for the current lease",async()=>{
  const row={dispatch_id:command.dispatchId,idempotency_key:command.idempotencyKey,owner_id:command.ownerId,project_id:command.projectId,requested_by:command.requestedBy,requested_at:command.requestedAt,route_snapshot:JSON.stringify(route),rfq_snapshot:JSON.stringify(rfq),state:"delivered",attempt:1,available_at:command.requestedAt,lease_token:null,lease_expires_at:null,provider_message_id:"provider-42",delivered_at:"2026-12-22T06:11:00.000Z",last_error_code:null};
  const query=vi.fn(async(sql:string,_values:readonly unknown[] = [])=>sql.includes("UPDATE buildverse_procurement_dispatch_outbox")?{rows:[row],rowCount:1}:{rows:[],rowCount:1});
  const {pool}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  await expect(repository.markDelivered({dispatchId:"dispatch-1",leaseToken:"lease-1",receipt:{providerMessageId:"provider-42",acceptedAt:"2026-12-22T06:11:00.000Z",channel:"supplier_portal"},processedAt:"2026-12-22T06:11:01.000Z"})).resolves.toMatchObject({state:"delivered",providerMessageId:"provider-42"});
  expect(query.mock.calls.some(([,values])=>values?.includes("procurement.rfq.delivered"))).toBe(true);
 });

 it("schedules retryable failures strictly after updated_at and rejects a lost lease",async()=>{
  const query=vi.fn(async(sql:string)=>sql.includes("UPDATE buildverse_procurement_dispatch_outbox")?{rows:[],rowCount:0}:{rows:[],rowCount:1});
  const {pool}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  await expect(repository.markFailed({dispatchId:"dispatch-1",leaseToken:"stale-lease",errorCode:"TEMPORARY",retryable:true,failedAt:"2026-12-22T06:10:00.000Z",nextAttemptAt:"2026-12-22T06:15:00.000Z"})).rejects.toThrow("lease was lost");
  await expect(repository.markFailed({dispatchId:"dispatch-1",leaseToken:"lease-1",errorCode:"TEMPORARY",retryable:true,failedAt:"2026-12-22T06:10:00.000Z",nextAttemptAt:"2026-12-22T06:10:00.000Z"})).rejects.toThrow("future attempt");
 });
 it("quarantines ambiguous delivery outcomes and audits the state transition transactionally",async()=>{
  const row={dispatch_id:command.dispatchId,idempotency_key:command.idempotencyKey,owner_id:command.ownerId,project_id:command.projectId,requested_by:command.requestedBy,requested_at:command.requestedAt,route_snapshot:JSON.stringify(route),rfq_snapshot:JSON.stringify(rfq),state:"delivery_unknown",attempt:1,available_at:command.requestedAt,lease_token:null,lease_expires_at:null,provider_message_id:null,delivered_at:null,last_error_code:"DELIVERY_ABORTED"};
  const query=vi.fn(async(sql:string,_values?:readonly unknown[])=>sql.includes("UPDATE buildverse_procurement_dispatch_outbox")?{rows:[row],rowCount:1}:{rows:[],rowCount:1});
  const {pool,client}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  await expect(repository.markDeliveryUnknown({dispatchId:"dispatch-1",leaseToken:"lease-1",errorCode:"DELIVERY_ABORTED",failedAt:"2026-12-22T06:11:00.000Z"}))
   .resolves.toMatchObject({state:"delivery_unknown",leaseToken:null,lastErrorCode:"DELIVERY_ABORTED"});
  expect(query.mock.calls[0][0]).toBe("BEGIN");
  expect(query.mock.calls[1][0]).toContain("state='delivery_unknown'");
  expect(query.mock.calls[1][0]).toContain("lease_expires_at > $4");
  expect(query.mock.calls.some(([,values])=>values?.includes("procurement.rfq.delivery_unknown"))).toBe(true);
  expect(query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
  expect(client.release).toHaveBeenCalledOnce();
 });

 it("rejects quarantining an ambiguous outcome after the worker lease is lost",async()=>{
  const query=vi.fn(async(sql:string)=>sql.includes("UPDATE buildverse_procurement_dispatch_outbox")?{rows:[],rowCount:0}:{rows:[],rowCount:1});
  const {pool}=makePool(query);
  const repository=new PostgresProcurementDispatchWorkerRepository(pool);
  await expect(repository.markDeliveryUnknown({dispatchId:"dispatch-1",leaseToken:"stale-lease",errorCode:"DELIVERY_ABORTED",failedAt:"2026-12-22T06:11:00.000Z"}))
   .rejects.toThrow("lease was lost");
 });

});