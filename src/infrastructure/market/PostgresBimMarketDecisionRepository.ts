import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { BimProductAssignmentAuditEvent, BimProductAssignmentReviewRepository } from "@/application/ports/BimProductAssignmentReviewRepository";
import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import { assertValidBimProductAssignment, type BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import { assertValidProductSpecificationSnapshot, type ProductSpecificationSnapshot } from "@/domain/market/CatalogueSnapshot";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row=Record<string,unknown>;
const json=<T>(v:unknown):T=>typeof v==="string"?JSON.parse(v) as T:v as T;
const iso=(v:unknown):string=>v instanceof Date?v.toISOString():new Date(String(v)).toISOString();
const scope=(owner:string,project:string)=>{if(!owner.trim()||!project.trim())throw new Error("Owner and project scope are required");};
const assertEditor=async(c:BimSqlClient,owner:string,project:string)=>{
 const r=await c.query<{role:string}>(`SELECT role FROM buildverse_project_memberships WHERE project_id=$1 AND user_id=$2 AND model_id IS NULL AND revoked_at IS NULL AND role IN ('owner','admin','editor') ORDER BY CASE role WHEN 'owner' THEN 3 WHEN 'admin' THEN 2 ELSE 1 END DESC LIMIT 1 FOR UPDATE`,[project,owner]);
 if(!r.rows[0])throw new Error("Forbidden: active project editor membership required");
};
const assignment=(r:Row)=>json<BimProductAssignment>(r.assignment_json);
const snapshot=(r:Row)=>json<ProductSpecificationSnapshot>(r.snapshot_json);
const request=(r:Row)=>json<ProcurementRequest>(r.request_json);

export class PostgresBimProductAssignmentRepository implements BimProductAssignmentRepository,BimProductAssignmentReviewRepository {
 constructor(private readonly pool:BimSqlPool){}
 async create(a:BimProductAssignment):Promise<BimProductAssignment>{
  assertValidBimProductAssignment(a);if(a.status!=="proposed")throw new Error("Only proposed BIM assignments can be created");
  const c=await this.pool.connect();try{await c.query("BEGIN");await assertEditor(c,a.proposedBy,a.projectId);
   const r=await c.query<Row>(`INSERT INTO buildverse_bim_product_assignments(id,owner_id,project_id,model_revision_id,requirement_id,product_id,specification_snapshot_id,market_offer_id,supplier_id,status,assignment_json) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'proposed',$10::jsonb) RETURNING assignment_json`,
   [a.id,a.ownerId,a.projectId,a.modelRevisionId,a.requirementId,a.productId,a.specificationSnapshotId,a.marketOfferId,a.supplierId,JSON.stringify(a)]);
   await c.query(`INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details) VALUES($1,$2,'market.bim_assignment.proposed','bim_product_assignment',$3,$4::jsonb)`,[a.proposedBy,a.projectId,a.id,JSON.stringify({requirementId:a.requirementId,productId:a.productId,offerId:a.marketOfferId})]);
   await c.query("COMMIT");return assignment(r.rows[0]);
  }catch(e){try{await c.query("ROLLBACK");}catch { /* Preserve the original transaction error if rollback also fails. */ } throw e;}finally{c.release();}
 }
 async getById(owner:string,project:string,id:string):Promise<BimProductAssignment|null>{
  scope(owner,project);const c=await this.pool.connect();try{const r=await c.query<Row>(`SELECT assignment_json FROM buildverse_bim_product_assignments WHERE owner_id=$1 AND project_id=$2 AND id=$3 AND EXISTS(SELECT 1 FROM buildverse_project_memberships m WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL)`,[owner,project,id]);return r.rows[0]?assignment(r.rows[0]):null;}finally{c.release();}
 }
 async list(owner:string,project:string,revision?:string):Promise<BimProductAssignment[]>{
  scope(owner,project);const c=await this.pool.connect();try{const r=await c.query<Row>(`SELECT assignment_json FROM buildverse_bim_product_assignments WHERE owner_id=$1 AND project_id=$2 AND ($3::text IS NULL OR model_revision_id=$3) AND EXISTS(SELECT 1 FROM buildverse_project_memberships m WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL) ORDER BY created_at DESC,id`,[owner,project,revision??null]);return r.rows.map(assignment);}finally{c.release();}
 }
 async commitDecision(input:{assignment:BimProductAssignment;expectedStatus:"proposed";auditEvent:BimProductAssignmentAuditEvent}):Promise<BimProductAssignment>{
  const a=input.assignment,e=input.auditEvent;assertValidBimProductAssignment(a);
  if(e.assignmentId!==a.id||e.ownerId!==a.ownerId||e.projectId!==a.projectId||e.resultingStatus!==a.status||e.previousStatus!=="proposed")throw new Error("Review assignment and audit event do not describe the same transition");
  const c=await this.pool.connect();try{await c.query("BEGIN");await assertEditor(c,e.actorId,a.projectId);
   const r=await c.query(`UPDATE buildverse_bim_product_assignments SET status=$4,assignment_json=$5::jsonb,updated_at=now() WHERE id=$1 AND owner_id=$2 AND project_id=$3 AND status=$6 RETURNING id`,[a.id,a.ownerId,a.projectId,a.status,JSON.stringify(a),input.expectedStatus]);
   if(r.rowCount!==1)throw new Error("BIM product assignment changed; expected proposed status (concurrent review)");
   await c.query(`INSERT INTO buildverse_bim_product_assignment_audit_events(id,owner_id,project_id,assignment_id,actor_id,decision,reason,occurred_at,previous_status,resulting_status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[e.id,e.ownerId,e.projectId,e.assignmentId,e.actorId,e.decision,e.reason,e.occurredAt,e.previousStatus,e.resultingStatus]);
   await c.query("COMMIT");return a;
  }catch(err){try{await c.query("ROLLBACK");}catch { /* Preserve the original transaction error if rollback also fails. */ } throw err;}finally{c.release();}
 }
 async listAuditEvents(owner:string,project:string,id:string):Promise<BimProductAssignmentAuditEvent[]>{
  scope(owner,project);const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT id,owner_id,project_id,assignment_id,actor_id,decision,reason,occurred_at,resulting_status FROM buildverse_bim_product_assignment_audit_events WHERE owner_id=$1 AND project_id=$2 AND assignment_id=$3 AND EXISTS(SELECT 1 FROM buildverse_project_memberships m WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL) ORDER BY occurred_at,id",[owner,project,id]);return r.rows.map(x=>({id:String(x.id),ownerId:String(x.owner_id),projectId:String(x.project_id),assignmentId:String(x.assignment_id),actorId:String(x.actor_id),decision:x.decision as BimProductAssignmentAuditEvent["decision"],reason:x.reason==null?null:String(x.reason),occurredAt:iso(x.occurred_at),previousStatus:"proposed",resultingStatus:x.resulting_status as BimProductAssignmentAuditEvent["resultingStatus"]}));}finally{c.release();}
 }
}

export class PostgresProductCatalogueSnapshotRepository implements ProductCatalogueSnapshotRepository{
 constructor(private readonly pool:BimSqlPool){}
 async getById(id:string):Promise<ProductSpecificationSnapshot|null>{const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT snapshot_json FROM buildverse_product_catalogue_snapshots WHERE id=$1",[id]);return r.rows[0]?snapshot(r.rows[0]):null;}finally{c.release();}}
 async getLatestForProduct(id:string):Promise<ProductSpecificationSnapshot|null>{const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT snapshot_json FROM buildverse_product_catalogue_snapshots WHERE product_id=$1 ORDER BY captured_at DESC,catalogue_version DESC,id DESC LIMIT 1",[id]);return r.rows[0]?snapshot(r.rows[0]):null;}finally{c.release();}}
 async saveImmutable(s:ProductSpecificationSnapshot):Promise<ProductSpecificationSnapshot>{assertValidProductSpecificationSnapshot(s);const c=await this.pool.connect();try{await c.query("INSERT INTO buildverse_product_catalogue_snapshots(id,product_id,catalogue_version,captured_at,snapshot_json) VALUES($1,$2,$3,$4,$5::jsonb)",[s.id,s.productId,s.catalogueVersion,s.capturedAt,JSON.stringify(s)]);return s;}finally{c.release();}}
}

export class PostgresProcurementRequestRepository implements ProcurementRequestRepository{
 constructor(private readonly pool:BimSqlPool){}
 async createDraft(r:ProcurementRequest):Promise<ProcurementRequest>{
  if(r.status!=="draft"||r.sentAt!==null||!r.lines.length)throw new Error("Only non-empty unsent RFQ drafts can be persisted");scope(r.ownerId,r.projectId);
  if(r.lines.some((line)=>line.supplierId!==r.supplierId))throw new Error("Every RFQ line must belong to the request supplier");
  if(r.lines.some((line)=>line.currency!==r.currency))throw new Error("Every RFQ line must use the request currency");
  if(r.lines.some((line)=>!Number.isFinite(line.quantity)||line.quantity<=0||!Number.isSafeInteger(line.unitPriceMinor)||line.unitPriceMinor<0))throw new Error("RFQ line quantity and unit price must be valid");
  const c=await this.pool.connect();try{await c.query("BEGIN");await assertEditor(c,r.createdBy,r.projectId);
   const saved=await c.query<Row>(`INSERT INTO buildverse_procurement_requests(id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json) VALUES($1,$2,$3,$4,'draft',$5,$6,$7::jsonb) RETURNING request_json`,[r.id,r.ownerId,r.projectId,r.supplierId,r.createdAt,r.createdBy,JSON.stringify(r)]);
   await c.query(`INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details) VALUES($1,$2,'market.rfq.draft_created','procurement_request',$3,$4::jsonb)`,[r.createdBy,r.projectId,r.id,JSON.stringify({supplierId:r.supplierId,lineCount:r.lines.length})]);
   await c.query("COMMIT");return request(saved.rows[0]);
  }catch(e){try{await c.query("ROLLBACK");}catch { /* Preserve the original transaction error if rollback also fails. */ } throw e;}finally{c.release();}
 }
 async getById(owner:string,project:string,id:string):Promise<ProcurementRequest|null>{scope(owner,project);const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT request_json FROM buildverse_procurement_requests WHERE owner_id=$1 AND project_id=$2 AND id=$3 AND EXISTS(SELECT 1 FROM buildverse_project_memberships m WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL)",[owner,project,id]);return r.rows[0]?request(r.rows[0]):null;}finally{c.release();}}
 async list(owner:string,project:string):Promise<ProcurementRequest[]>{scope(owner,project);const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT request_json FROM buildverse_procurement_requests WHERE owner_id=$1 AND project_id=$2 AND EXISTS(SELECT 1 FROM buildverse_project_memberships m WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL) ORDER BY created_at DESC,id",[owner,project]);return r.rows.map(request);}finally{c.release();}}
}
