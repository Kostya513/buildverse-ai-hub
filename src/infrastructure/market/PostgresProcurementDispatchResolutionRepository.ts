import type {
  ProcurementDispatchManualResolution,
  ProcurementDispatchResolutionRepository,
  ProcurementDispatchResolutionResult,
} from "@/application/ports/ProcurementDispatchResolutionRepository";
import type { BimSqlClient, BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const requireText = (value: string, label: string) => {
  if (!value.trim()) throw new Error(label + " is required");
};
const audit = async (client: BimSqlClient, actor: string, project: string, action: string, id: string, details: unknown) => {
  await client.query(
    `INSERT INTO buildverse_market_audit_events(actor_user_id,project_id,action,resource_type,resource_id,details)
     VALUES($1,$2,$3,'procurement_dispatch',$4,$5::jsonb)`,
    [actor, project, action, id, JSON.stringify(details)],
  );
};

/** Two-person, transactionally audited manual resolution for delivery_unknown RFQs. */
export class PostgresProcurementDispatchResolutionRepository implements ProcurementDispatchResolutionRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async submitApproval(input: {
    dispatchId: string;
    ownerId: string;
    projectId: string;
    actorId: string;
    resolution: ProcurementDispatchManualResolution;
    occurredAt: string;
  }): Promise<ProcurementDispatchResolutionResult> {
    for (const [value, label] of [
      [input.dispatchId, "Dispatch id"], [input.ownerId, "Owner id"],
      [input.projectId, "Project id"], [input.actorId, "Actor id"],
      [input.resolution.evidenceReference, "Evidence reference"],
    ] as const) requireText(value, label);
    if (input.resolution.evidenceReference.length > 256 ||
        !Number.isFinite(Date.parse(input.occurredAt))) {
      throw new Error("Manual resolution metadata is invalid");
    }
    if (input.resolution.decision === "confirm_delivered" &&
        (!input.resolution.receipt.providerMessageId.trim() ||
         !Number.isFinite(Date.parse(input.resolution.receipt.acceptedAt)))) {
      throw new Error("A valid provider receipt is required to confirm delivery");
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const membership = await client.query<{ role: string }>(
        `SELECT m.role FROM buildverse_project_memberships m
          JOIN buildverse_projects p ON p.id=m.project_id AND p.owner_id=$3
          JOIN buildverse_account_credentials a ON a.user_id=m.user_id AND a.status='active'
         WHERE m.project_id=$1 AND m.user_id=$2 AND m.model_id IS NULL
           AND m.revoked_at IS NULL AND m.role IN ('owner','admin')
         LIMIT 1 FOR UPDATE OF m`,
        [input.projectId, input.actorId, input.ownerId],
      );
      if (!membership.rows[0]) throw new Error("Forbidden: active project owner or admin membership required");

      const dispatch = await client.query<Row>(
        `SELECT dispatch_id,state,requested_by,project_id,owner_id,channel
           FROM buildverse_procurement_dispatch_outbox
          WHERE dispatch_id=$1 AND owner_id=$2 AND project_id=$3
          FOR UPDATE`,
        [input.dispatchId, input.ownerId, input.projectId],
      );
      const job = dispatch.rows[0];
      if (!job) throw new Error("Procurement dispatch not found in the authorized project");
      if (job.state !== "delivery_unknown") throw new Error("Only delivery_unknown dispatches can be manually resolved");
      const receipt = input.resolution.decision === "confirm_delivered" ? input.resolution.receipt : null;
      if (receipt && receipt.channel !== job.channel) throw new Error("Provider receipt channel does not match the dispatch channel");

      const existing = await client.query<Row>(
        `SELECT * FROM buildverse_procurement_dispatch_resolution_reviews
          WHERE dispatch_id=$1 FOR UPDATE`,
        [input.dispatchId],
      );
      let result: ProcurementDispatchResolutionResult;
      if (!existing.rows[0]) {
        await client.query(
          `INSERT INTO buildverse_procurement_dispatch_resolution_reviews
            (dispatch_id,owner_id,project_id,decision,evidence_reference,provider_message_id,
             provider_accepted_at,requested_by,requested_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [input.dispatchId,input.ownerId,input.projectId,input.resolution.decision,
            input.resolution.evidenceReference,receipt?.providerMessageId ?? null,
            receipt?.acceptedAt ?? null,input.actorId,input.occurredAt],
        );
        await audit(client,input.actorId,input.projectId,"procurement.rfq.resolution_first_approval",input.dispatchId,
          {decision:input.resolution.decision,evidenceReference:input.resolution.evidenceReference,
            secondApprovalRequired:true});
        result = {
          status:"pending_second_approval",dispatchId:input.dispatchId,
          decision:input.resolution.decision,requestedBy:input.actorId,
          confirmedBy:null,resultingState:"delivery_unknown",
        };
      } else {
        const review = existing.rows[0];
        if (review.confirmed_by != null) throw new Error("Procurement dispatch resolution has already been completed");
        if (String(review.requested_by) === input.actorId) throw new Error("A different project administrator must provide the second approval");
        if (String(review.decision) !== input.resolution.decision ||
            String(review.evidence_reference) !== input.resolution.evidenceReference ||
            String(review.provider_message_id ?? "") !== String(receipt?.providerMessageId ?? "") ||
            (review.provider_accepted_at == null ? null : new Date(String(review.provider_accepted_at)).toISOString()) !==
              (receipt ? new Date(receipt.acceptedAt).toISOString() : null)) {
          throw new Error("Second approval must match the first decision and evidence exactly");
        }
        await client.query(
          `UPDATE buildverse_procurement_dispatch_resolution_reviews
              SET confirmed_by=$2,confirmed_at=$3
            WHERE dispatch_id=$1 AND confirmed_by IS NULL`,
          [input.dispatchId,input.actorId,input.occurredAt],
        );
        if (input.resolution.decision === "confirm_delivered") {
          await client.query(
            `UPDATE buildverse_procurement_dispatch_outbox
                SET state='delivered',provider_message_id=$2,delivered_at=$3,
                    last_error_code=NULL,updated_at=$4
              WHERE dispatch_id=$1 AND state='delivery_unknown'`,
            [input.dispatchId,receipt!.providerMessageId,receipt!.acceptedAt,input.occurredAt],
          );
        } else {
          await client.query(
            `UPDATE buildverse_procurement_dispatch_outbox
                SET state='queued',available_at=$2,last_error_code=NULL,updated_at=$2
              WHERE dispatch_id=$1 AND state='delivery_unknown'`,
            [input.dispatchId,input.occurredAt],
          );
        }
        await audit(client,input.actorId,input.projectId,"procurement.rfq.resolution_second_approval",input.dispatchId,
          {decision:input.resolution.decision,evidenceReference:input.resolution.evidenceReference,
            requestedBy:String(review.requested_by),confirmedBy:input.actorId});
        await audit(client,input.actorId,input.projectId,
          input.resolution.decision === "confirm_delivered" ? "procurement.rfq.manually_confirmed_delivered" : "procurement.rfq.manually_confirmed_not_delivered",
          input.dispatchId,{resolutionMethod:"two_person_operator_attestation",evidenceReference:input.resolution.evidenceReference,
            providerMessageId:receipt?.providerMessageId ?? null});
        result = {
          status:"resolved",dispatchId:input.dispatchId,decision:input.resolution.decision,
          requestedBy:String(review.requested_by),confirmedBy:input.actorId,
          resultingState:input.resolution.decision === "confirm_delivered" ? "delivered" : "queued",
        };
      }
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }
}
