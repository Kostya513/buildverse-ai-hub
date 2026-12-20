import type { BimProductAssignmentRepository } from "@/application/ports/BimProductAssignmentRepository";
import type { BimProductAssignmentAuditEvent, BimProductAssignmentReviewRepository } from "@/application/ports/BimProductAssignmentReviewRepository";
import type { ProductCatalogueSnapshotRepository } from "@/application/ports/ProductCatalogueSnapshotRepository";
import type { ProcurementRequestRepository } from "@/application/ports/ProcurementRequestRepository";
import { assertValidBimProductAssignment, type BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import { assertValidProductSpecificationSnapshot, type ProductSpecificationSnapshot } from "@/domain/market/CatalogueSnapshot";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const json = <T>(value: unknown): T => typeof value === "string" ? JSON.parse(value) as T : value as T;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const assignmentFrom = (r: Row): BimProductAssignment => json<BimProductAssignment>(r.assignment_json);
const snapshotFrom = (r: Row): ProductSpecificationSnapshot => json<ProductSpecificationSnapshot>(r.snapshot_json);
const requestFrom = (r: Row): ProcurementRequest => json<ProcurementRequest>(r.request_json);
const assertScope = (ownerId: string, projectId: string): void => {
  if (!ownerId.trim() || !projectId.trim()) throw new Error("Owner and project scope are required");
};

/**
 * Durable PostgreSQL persistence for BIM-to-market decisions. Every project write
 * checks active editor membership in the same transaction; reviews append audit
 * events atomically with a compare-and-set transition. Snapshot and RFQ payloads
 * are immutable JSONB records protected by unique identities and checksums.
 */
export class PostgresBimMarketDecisionRepository implements
  BimProductAssignmentRepository, BimProductAssignmentReviewRepository,
  ProductCatalogueSnapshotRepository, ProcurementRequestRepository {
  constructor(private readonly pool: BimSqlPool) {}

  private async assertProjectEditor(client: BimSqlClient, ownerId: string, projectId: string): Promise<void> {
    const result = await client.query<{ role: string }>(
      `SELECT role FROM buildverse_project_memberships
       WHERE project_id=$1 AND user_id=$2 AND model_id IS NULL AND revoked_at IS NULL
       AND role IN ('owner','admin','editor')
       ORDER BY CASE role WHEN 'owner' THEN 3 WHEN 'admin' THEN 2 ELSE 1 END DESC
       LIMIT 1 FOR UPDATE`, [projectId, ownerId]);
    if (!result.rows[0]) throw new Error("Forbidden: active project editor membership required");
  }

  async create(assignment: BimProductAssignment): Promise<BimProductAssignment> {
    assertValidBimProductAssignment(assignment);
    if (assignment.status !== "proposed") throw new Error("Only proposed BIM assignments can be created");
    const c=await this.pool.connect();
    try {
      await c.query("BEGIN");
      await this.assertProjectEditor(c,assignment.ownerId,assignment.projectId);
      const r=await c.query<Row>(
        `INSERT INTO buildverse_bim_product_assignments
         (id,owner_id,project_id,model_revision_id,requirement_id,product_id,specification_snapshot_id,market_offer_id,supplier_id,status,assignment_json)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'proposed',$10::jsonb) RETURNING assignment_json`,
        [assignment.id,assignment.ownerId,assignment.projectId,assignment.modelRevisionId,assignment.requirementId,
         assignment.productId,assignment.specificationSnapshotId,assignment.marketOfferId,assignment.supplierId,JSON.stringify(assignment)]);
      await c.query(`INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details)
        VALUES($1,$2,'market.bim_assignment.proposed','bim_product_assignment',$3,$4::jsonb)`,
        [assignment.proposedBy,assignment.projectId,assignment.id,JSON.stringify({requirementId:assignment.requirementId,productId:assignment.productId,offerId:assignment.marketOfferId})]);
      await c.query("COMMIT");
      return assignmentFrom(r.rows[0]);
    } catch(e) { try{await c.query("ROLLBACK");}catch{} throw e; } finally { c.release(); }
  }

  async getById(ownerId:string,projectId:string,assignmentId:string):Promise<BimProductAssignment|null> {
    assertScope(ownerId,projectId);
    const c=await this.pool.connect();
    try {
      const r=await c.query<Row>(`SELECT assignment_json FROM buildverse_bim_product_assignments
        WHERE owner_id=$1 AND project_id=$2 AND id=$3
        AND EXISTS(SELECT 1 FROM buildverse_project_memberships m WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL)`,[ownerId,projectId,assignmentId]);
      return r.rows[0]?assignmentFrom(r.rows[0]):null;
    } finally { c.release(); }
  }

  async list(ownerId:string,projectId:string,modelRevisionId?:string):Promise<BimProductAssignment[]> {
    assertScope(ownerId,projectId);
    const c=await this.pool.connect();
    try {
      const r=await c.query<Row>(`SELECT assignment_json FROM buildverse_bim_product_assignments
        WHERE owner_id=$1 AND project_id=$2 AND ($3::text IS NULL OR model_revision_id=$3)
        AND EXISTS(SELECT 1 FROM buildverse_project_memberships m WHERE m.project_id=$2 AND m.user_id=$1 AND m.model_id IS NULL AND m.revoked_at IS NULL)
        ORDER BY created_at DESC,id`,[ownerId,projectId,modelRevisionId??null]);
      return r.rows.map(assignmentFrom);
    } finally { c.release(); }
  }

  async commitDecision(input:{assignment:BimProductAssignment;expectedStatus:"proposed";auditEvent:BimProductAssignmentAuditEvent}):Promise<BimProductAssignment> {
    assertValidBimProductAssignment(input.assignment);
    const a=input.assignment,e=input.auditEvent;
    if(e.assignmentId!==a.id||e.ownerId!==a.ownerId||e.projectId!==a.projectId||e.resultingStatus!==a.status||e.previousStatus!=="proposed") {
      throw new Error("Review assignment and audit event do not describe the same transition");
    }
    const c=await this.pool.connect();
    try {
      await c.query("BEGIN");
      await this.assertProjectEditor(c,a.ownerId,a.projectId);
      const changed=await c.query<Row>(`UPDATE buildverse_bim_product_assignments SET status=$4,assignment_json=$5::jsonb,updated_at=now()
        WHERE id=$1 AND owner_id=$2 AND project_id=$3 AND status=$6 RETURNING id`,
        [a.id,a.ownerId,a.projectId,a.status,JSON.stringify(a),input.expectedStatus]);
      if(changed.rowCount!==1)throw new Error("BIM product assignment changed; expected proposed status (concurrent review)");
      await c.query(`INSERT INTO buildverse_bim_product_assignment_audit_events
        (id,owner_id,project_id,assignment_id,actor_id,decision,reason,occurred_at,previous_status,resulting_status)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [e.id,e.ownerId,e.projectId,e.assignmentId,e.actorId,e.decision,e.reason,e.occurredAt,e.previousStatus,e.resultingStatus]);
      await c.query("COMMIT"); return a;
    } catch(err) { try{await c.query("ROLLBACK");}catch{} throw err; } finally { c.release(); }
  }

  async listAuditEvents(ownerId:string,projectId:string,assignmentId:string):Promise<BimProductAssignmentAuditEvent[]> {
    assertScope(ownerId,projectId);
    const c=await this.pool.connect();
    try {
      const r=await c.query<Row>(`SELECT id,owner_id,project_id,assignment_id,actor_id,decision,reason,occurred_at,previous_status,resulting_status
        FROM buildverse_bim_product_assignment_audit_events WHERE owner_id=$1 AND project_id=$2 AND assignment_id=$3 ORDER BY occurred_at,id`,
        [ownerId,projectId,assignmentId]);
      return r.rows.map(x=>({id:String(x.id),ownerId:String(x.owner_id),projectId:String(x.project_id),assignmentId:String(x.assignment_id),
        actorId:String(x.actor_id),decision:x.decision as BimProductAssignmentAuditEvent["decision"],reason:x.reason==null?null:String(x.reason),
        occurredAt:iso(x.occurred_at),previousStatus:"proposed",resultingStatus:x.resulting_status as BimProductAssignmentAuditEvent["resultingStatus"]}));
    } finally { c.release(); }
  }

  async getByIdSnapshot(snapshotId:string):Promise<ProductSpecificationSnapshot|null> { return this.getById(snapshotId); }
  async getById(snapshotId:string):Promise<ProductSpecificationSnapshot|null> {
    const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT snapshot_json FROM buildverse_product_catalogue_snapshots WHERE id=$1",[snapshotId]);return r.rows[0]?snapshotFrom(r.rows[0]):null;}finally{c.release();}
  }
  async getLatestForProduct(productId:string):Promise<ProductSpecificationSnapshot|null> {
    const c=await this.pool.connect();try{const r=await c.query<Row>(`SELECT snapshot_json FROM buildverse_product_catalogue_snapshots WHERE product_id=$1 ORDER BY captured_at DESC,catalogue_version DESC,id DESC LIMIT 1`,[productId]);return r.rows[0]?snapshotFrom(r.rows[0]):null;}finally{c.release();}
  }
  async saveImmutable(snapshot:ProductSpecificationSnapshot):Promise<ProductSpecificationSnapshot> {
    assertValidProductSpecificationSnapshot(snapshot);
    const c=await this.pool.connect();try{
      await c.query("INSERT INTO buildverse_product_catalogue_snapshots(id,product_id,catalogue_version,captured_at,snapshot_json) VALUES($1,$2,$3,$4,$5::jsonb)",
        [snapshot.id,snapshot.productId,snapshot.catalogueVersion,snapshot.capturedAt,JSON.stringify(snapshot)]);
      return snapshot;
    }finally{c.release();}
  }

  async createDraft(request:ProcurementRequest):Promise<ProcurementRequest> {
    if(request.status!=="draft"||request.sentAt!==null||!request.lines.length)throw new Error("Only non-empty unsent RFQ drafts can be persisted");
    assertScope(request.ownerId,request.projectId);
    const c=await this.pool.connect();try{
      await c.query("BEGIN");await this.assertProjectEditor(c,request.ownerId,request.projectId);
      const r=await c.query<Row>(`INSERT INTO buildverse_procurement_requests(id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES($1,$2,$3,$4,'draft',$5,$6,$7::jsonb) RETURNING request_json`,
        [request.id,request.ownerId,request.projectId,request.supplierId,request.createdAt,request.createdBy,JSON.stringify(request)]);
      await c.query(`INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details)
        VALUES($1,$2,'market.rfq.draft_created','procurement_request',$3,$4::jsonb)`,
        [request.createdBy,request.projectId,request.id,JSON.stringify({supplierId:request.supplierId,lineCount:request.lines.length})]);
      await c.query("COMMIT");return requestFrom(r.rows[0]);
    }catch(e){try{await c.query("ROLLBACK");}catch{}throw e;}finally{c.release();}
  }
  async getRequest(ownerId:string,projectId:string,requestId:string):Promise<ProcurementRequest|null>{
    assertScope(ownerId,projectId);const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT request_json FROM buildverse_procurement_requests WHERE owner_id=$1 AND project_id=$2 AND id=$3",[ownerId,projectId,requestId]);return r.rows[0]?requestFrom(r.rows[0]):null;}finally{c.release();}
  }
  async getByIdRequest(ownerId:string,projectId:string,requestId:string):Promise<ProcurementRequest|null>{return this.getRequest(ownerId,projectId,requestId);}
  async listRequests(ownerId:string,projectId:string):Promise<ProcurementRequest[]>{assertScope(ownerId,projectId);const c=await this.pool.connect();try{const r=await c.query<Row>("SELECT request_json FROM buildverse_procurement_requests WHERE owner_id=$1 AND project_id=$2 ORDER BY created_at DESC,id",[ownerId,projectId]);return r.rows.map(requestFrom);}finally{c.release();}}
  async list(ownerId:string,projectId:string):Promise<ProcurementRequest[]>{return this.listRequests(ownerId,projectId);}
}
