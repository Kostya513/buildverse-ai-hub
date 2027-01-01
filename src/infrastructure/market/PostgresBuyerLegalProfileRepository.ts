import { randomUUID } from "node:crypto";
import type { BuyerLegalProfileRepository } from "@/application/ports/BuyerLegalProfileRepository";
import type { BuyerVerificationProviderEventInbox, BuyerVerificationProviderEventReconciler, BuyerVerificationReconciliationQueue, BuyerVerificationReconciliationJob } from "@/application/ports/BuyerVerificationProviderEventInbox";
import type { BuyerLegalProfile, BuyerLegalProfileVerification } from "@/domain/market/BuyerLegalProfile";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const required = (value: string, label: string, max = 128): string => {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new Error(label + " is invalid");
  return normalized;
};
const validDigest = (value: string): boolean => /^[a-f0-9]{64}$/.test(value);
const mapProfile = (row: Row): BuyerLegalProfile => ({
  profileId: String(row.profile_id), ownerId: String(row.owner_id), projectId: String(row.project_id),
  revisionNumber: Number(row.revision_number), countryCode: String(row.country_code).trim(),
  legalName: String(row.legal_name), registrationIdentifierType: String(row.registration_identifier_type),
  registrationIdentifier: String(row.registration_identifier),
  taxIdentifierType: row.tax_identifier_type == null ? null : String(row.tax_identifier_type),
  taxIdentifier: row.tax_identifier == null ? null : String(row.tax_identifier),
  legalForm: row.legal_form == null ? null : String(row.legal_form),
  createdBy: String(row.created_by), createdAt: iso(row.created_at),
});

/**
 * Project-scoped buyer legal identity persistence.
 * Project owner identity is resolved from the durable project row; the actor
 * is separately authorized through active project membership.
 */
export class PostgresBuyerLegalProfileRepository implements BuyerLegalProfileRepository, BuyerVerificationProviderEventInbox, BuyerVerificationProviderEventReconciler, BuyerVerificationReconciliationQueue {
  constructor(private readonly pool: BimSqlPool) {}

  private async assertProjectAccess(
    client: import("@/infrastructure/bim/PostgresBimRevisionRepository").BimSqlClient,
    input: { ownerId: string; projectId: string; actorId: string; write: boolean },
  ): Promise<void> {
    const access = await client.query<Row>(
      `SELECT p.owner_id,m.role
         FROM buildverse_projects p
         JOIN buildverse_project_memberships m
           ON m.project_id=p.id AND m.user_id=$3 AND m.model_id IS NULL AND m.revoked_at IS NULL
         JOIN buildverse_account_credentials a
           ON a.user_id=m.user_id AND a.status='active'
        WHERE p.id=$2 AND p.owner_id=$1
          AND m.role IN ('owner','admin','editor','viewer')
        ORDER BY CASE m.role WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END DESC
        LIMIT 1
        FOR SHARE OF p,m,a`,
      [input.ownerId,input.projectId,input.actorId],
    );
    const role = access.rows[0]?.role;
    if (!role || (input.write && role !== "owner" && role !== "admin")) {
      throw new Error(input.write
        ? "Forbidden: active project owner or admin membership required"
        : "Forbidden: active project membership required");
    }
  }

  async assertCanManage(input: { ownerId: string; projectId: string; actorId: string }): Promise<void> {
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.assertProjectAccess(client,{...input,write:true});
      await client.query("COMMIT");
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }

  async createProfile(input: {
    profile: BuyerLegalProfile;
    idempotencyKey: string;
    payloadSha256: string;
  }): Promise<{ profile: BuyerLegalProfile; replayed: boolean }> {
    const p = input.profile;
    for (const [value,label] of [
      [p.profileId,"Profile id"],[p.ownerId,"Project owner id"],[p.projectId,"Project id"],
      [p.createdBy,"Actor id"],[input.idempotencyKey,"Idempotency key"],
    ] as const) required(value,label);
    if (input.idempotencyKey.length > 128 || !validDigest(input.payloadSha256)) {
      throw new Error("Buyer legal profile idempotency metadata is invalid");
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      // Serialize all profile creations within one project. The revision is
      // assigned from PostgreSQL while this transaction-level lock is held.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "buyer-legal-profile-project:"+p.ownerId+":"+p.projectId,
      ]);
      await this.assertProjectAccess(client,{ownerId:p.ownerId,projectId:p.projectId,actorId:p.createdBy,write:true});
      const replay = await client.query<Row>(
        `SELECT profile_id,action,payload_sha256
           FROM buildverse_buyer_legal_profile_audit_events
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [p.createdBy,input.idempotencyKey],
      );
      if (replay.rows[0]) {
        if (String(replay.rows[0].action)!=="buyer_legal_profile.created" ||
            String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256) {
          throw new Error("Buyer legal profile idempotency conflict");
        }
        const saved=await client.query<Row>(
          "SELECT * FROM buildverse_buyer_legal_profiles WHERE profile_id=$1 AND owner_id=$2 AND project_id=$3",
          [String(replay.rows[0].profile_id),p.ownerId,p.projectId],
        );
        if (!saved.rows[0]) throw new Error("Buyer legal profile replay record is missing");
        await client.query("COMMIT");
        return {profile:mapProfile(saved.rows[0]),replayed:true};
      }
      const revision=await client.query<{next_revision:number|string}>(
        `SELECT COALESCE(MAX(revision_number)+1,1) AS next_revision
           FROM buildverse_buyer_legal_profiles
          WHERE owner_id=$1 AND project_id=$2`,
        [p.ownerId,p.projectId],
      );
      const revisionNumber=Number(revision.rows[0]?.next_revision);
      if(!Number.isSafeInteger(revisionNumber)||revisionNumber<1) {
        throw new Error("Buyer legal profile revision could not be allocated");
      }
      const inserted=await client.query<Row>(
        `INSERT INTO buildverse_buyer_legal_profiles
          (profile_id,owner_id,project_id,revision_number,country_code,legal_name,
           registration_identifier_type,registration_identifier,tax_identifier_type,tax_identifier,
           legal_form,created_by,idempotency_key,payload_sha256,created_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING *`,
        [p.profileId,p.ownerId,p.projectId,revisionNumber,p.countryCode,p.legalName,
         p.registrationIdentifierType,p.registrationIdentifier,p.taxIdentifierType??null,
         p.taxIdentifier??null,p.legalForm??null,p.createdBy,input.idempotencyKey,
         input.payloadSha256,p.createdAt],
      );
      await client.query(
        `INSERT INTO buildverse_buyer_legal_profile_audit_events
          (owner_id,project_id,profile_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,$4,'buyer_legal_profile.created',$5::jsonb,$6,$7)`,
        [p.ownerId,p.projectId,p.profileId,p.createdBy,JSON.stringify({
          revisionNumber,countryCode:p.countryCode,
          registrationIdentifierType:p.registrationIdentifierType,
        }),input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return {profile:mapProfile(inserted.rows[0]),replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505") {
        throw new Error("Buyer legal profile already exists or idempotency key conflicts");
      }
      throw error;
    } finally { client.release(); }
  }

  async listProfiles(input: { ownerId: string; projectId: string; actorId: string }): Promise<BuyerLegalProfile[]> {
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.assertProjectAccess(client,{...input,write:false});
      const result=await client.query<Row>(
        `SELECT profile_id,owner_id,project_id,revision_number,country_code,legal_name,
                registration_identifier_type,registration_identifier,tax_identifier_type,
                tax_identifier,legal_form,created_by,created_at
           FROM buildverse_buyer_legal_profiles
          WHERE owner_id=$1 AND project_id=$2
          ORDER BY revision_number DESC,created_at DESC,profile_id`,
        [input.ownerId,input.projectId],
      );
      await client.query("COMMIT");
      return result.rows.map(mapProfile);
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }

  async claimVerificationAttempt(input: { ownerId:string; projectId:string; profileId:string; actorId:string; idempotencyKey:string; payloadSha256:string }): Promise<
    | { state:"claimed" } | { state:"in_progress" } | { state:"delivery_unknown" }
    | { state:"completed"; verificationId:string; result:BuyerLegalProfileVerification["result"] }
  > {
    for(const [value,label] of [[input.ownerId,"Owner id"],[input.projectId,"Project id"],[input.profileId,"Profile id"],[input.actorId,"Actor id"],[input.idempotencyKey,"Idempotency key"]] as const) required(value,label);
    if(input.idempotencyKey.length>128||!validDigest(input.payloadSha256)) throw new Error("Buyer verification attempt metadata is invalid");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["buyer-legal-verification-attempt:"+input.actorId+":"+input.idempotencyKey]);
      await this.assertProjectAccess(client,{ownerId:input.ownerId,projectId:input.projectId,actorId:input.actorId,write:true});
      const profile=await client.query<Row>(
        "SELECT profile_id FROM buildverse_buyer_legal_profiles WHERE profile_id=$1 AND owner_id=$2 AND project_id=$3 FOR SHARE",
        [input.profileId,input.ownerId,input.projectId],
      );
      if(!profile.rows[0]) throw new Error("Buyer legal profile not found in project scope");
      const existing=await client.query<Row>(
        `SELECT state,payload_sha256,profile_id,verification_id
           FROM buildverse_buyer_legal_verification_attempts
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.actorId,input.idempotencyKey],
      );
      if(existing.rows[0]) {
        const row=existing.rows[0];
        if(String(row.payload_sha256).trim()!==input.payloadSha256||String(row.profile_id)!==input.profileId) {
          throw new Error("Buyer legal verification idempotency conflict");
        }
        const state=String(row.state);
        if(state==="completed") {
          const saved=await client.query<Row>(
            "SELECT result FROM buildverse_buyer_legal_profile_verifications WHERE verification_id=$1",
            [String(row.verification_id)],
          );
          if(!saved.rows[0]) throw new Error("Completed buyer legal verification attempt has no evidence");
          await client.query("COMMIT");
          return {state:"completed",verificationId:String(row.verification_id),result:String(saved.rows[0].result) as BuyerLegalProfileVerification["result"]};
        }
        await client.query("COMMIT");
        return {state:state==="delivery_unknown"?"delivery_unknown":"in_progress"};
      }
      await client.query(
        `INSERT INTO buildverse_buyer_legal_verification_attempts
          (owner_id,project_id,profile_id,actor_user_id,idempotency_key,payload_sha256,state)
         VALUES($1,$2,$3,$4,$5,$6,'in_progress')`,
        [input.ownerId,input.projectId,input.profileId,input.actorId,input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return {state:"claimed"};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }

  async markVerificationAttemptUnknown(input: { ownerId:string; projectId:string; profileId:string; actorId:string; idempotencyKey:string; payloadSha256:string; reasonCode:string }): Promise<void> {
    const reason=required(input.reasonCode,"Verification failure code",120);
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["buyer-legal-verification-attempt:"+input.actorId+":"+input.idempotencyKey]);
      const updated=await client.query(
        `UPDATE buildverse_buyer_legal_verification_attempts
            SET state='delivery_unknown',failure_code=$7,updated_at=now()
          WHERE owner_id=$1 AND project_id=$2 AND profile_id=$3 AND actor_user_id=$4
            AND idempotency_key=$5 AND payload_sha256=$6 AND state='in_progress'`,
        [input.ownerId,input.projectId,input.profileId,input.actorId,input.idempotencyKey,input.payloadSha256,reason],
      );
      if(updated.rowCount!==1) throw new Error("Buyer legal verification attempt cannot be quarantined");
      await client.query("COMMIT");
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      throw error;
    } finally { client.release(); }
  }


  async submitVerificationAttemptReview(input: { ownerId:string; projectId:string; profileId:string; attemptId:number; actorId:string; evidenceReference:string; evidenceSha256:string; idempotencyKey:string; payloadSha256:string; occurredAt:string }): Promise<{ status:"pending_second_approval"|"awaiting_provider_reconciliation"; reviewId:string; firstReviewerId:string; secondReviewerId:string|null; replayed:boolean }> {
    for(const [value,label] of [[input.ownerId,"Owner id"],[input.projectId,"Project id"],[input.profileId,"Profile id"],[input.actorId,"Reviewer id"],[input.evidenceReference,"Evidence reference"],[input.evidenceSha256,"Evidence SHA-256"],[input.idempotencyKey,"Idempotency key"]] as const) required(value,label,256);
    if(!Number.isSafeInteger(input.attemptId)||input.attemptId<1||input.idempotencyKey.length>128||!validDigest(input.payloadSha256)||!validDigest(input.evidenceSha256)||!Number.isFinite(Date.parse(input.occurredAt))) throw new Error("Buyer verification review metadata is invalid");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",["buyer-verification-review:"+input.attemptId]);
      await this.assertProjectAccess(client,{ownerId:input.ownerId,projectId:input.projectId,actorId:input.actorId,write:true});
      const attempt=await client.query<Row>(
        `SELECT attempt_id,state FROM buildverse_buyer_legal_verification_attempts
          WHERE attempt_id=$1 AND owner_id=$2 AND project_id=$3 AND profile_id=$4 FOR UPDATE`,
        [input.attemptId,input.ownerId,input.projectId,input.profileId],
      );
      if(!attempt.rows[0]) throw new Error("Buyer legal verification attempt not found in profile scope");
      if(String(attempt.rows[0].state)==="completed") throw new Error("Completed verification attempt cannot be reviewed");
      const replay=await client.query<Row>(
        `SELECT r.review_id,r.first_reviewer_id,r.evidence_reference,r.evidence_sha256,r.idempotency_key,
                r.payload_sha256,a.reviewer_id AS second_reviewer_id,
                a.idempotency_key AS second_idempotency_key,a.payload_sha256 AS second_payload_sha256,a.evidence_sha256 AS second_evidence_sha256
           FROM buildverse_buyer_legal_verification_reviews r
           LEFT JOIN buildverse_buyer_legal_verification_review_confirmations a ON a.review_id=r.review_id
          WHERE r.attempt_id=$1 FOR UPDATE OF r`,
        [input.attemptId],
      );
      if(replay.rows[0]) {
        const row=replay.rows[0];
        const sameEvidence=String(row.evidence_reference)===input.evidenceReference &&
          String(row.evidence_sha256).trim()===input.evidenceSha256 &&
          String(row.payload_sha256).trim()===input.payloadSha256;
        if(String(row.first_reviewer_id)===input.actorId) {
          if(!sameEvidence||String(row.idempotency_key)!==input.idempotencyKey) throw new Error("Buyer verification review idempotency conflict");
          await client.query("COMMIT");
          return {status:row.second_reviewer_id?"awaiting_provider_reconciliation":"pending_second_approval",reviewId:String(row.review_id),firstReviewerId:String(row.first_reviewer_id),secondReviewerId:row.second_reviewer_id==null?null:String(row.second_reviewer_id),replayed:true};
        }
        if(row.second_reviewer_id!=null) {
          if(String(row.second_reviewer_id)!==input.actorId||
             String(row.second_idempotency_key)!==input.idempotencyKey||
             String(row.second_payload_sha256).trim()!==input.payloadSha256||
             String(row.second_evidence_sha256).trim()!==input.evidenceSha256||
             !sameEvidence) {
            throw new Error("Buyer verification review already has an independent confirmation");
          }
          await client.query("COMMIT");
          return {status:"awaiting_provider_reconciliation",reviewId:String(row.review_id),firstReviewerId:String(row.first_reviewer_id),secondReviewerId:String(row.second_reviewer_id),replayed:true};
        }
        if(!sameEvidence) throw new Error("Second reviewer must confirm the exact evidence reference and review payload");
        await client.query(
          `INSERT INTO buildverse_buyer_legal_verification_review_confirmations
            (review_id,reviewer_id,evidence_sha256,idempotency_key,payload_sha256,confirmed_at)
           VALUES($1,$2,$3,$4,$5,$6)`,
          [String(row.review_id),input.actorId,input.evidenceSha256,input.idempotencyKey,input.payloadSha256,input.occurredAt],
        );
        await client.query(
          `INSERT INTO buildverse_buyer_legal_verification_review_audit_events
            (event_id,review_id,attempt_id,owner_id,project_id,profile_id,actor_user_id,action,
             evidence_reference,evidence_sha256,idempotency_key,payload_sha256,occurred_at)
           VALUES($1,$2,$3,$4,$5,$6,$7,'second_reviewer_confirmed',$8,$9,$10,$11,$12)`,
          [randomUUID(),String(row.review_id),input.attemptId,input.ownerId,input.projectId,input.profileId,
            input.actorId,input.evidenceReference,input.evidenceSha256,input.idempotencyKey,input.payloadSha256,input.occurredAt],
        );
        await client.query("COMMIT");
        return {status:"awaiting_provider_reconciliation",reviewId:String(row.review_id),firstReviewerId:String(row.first_reviewer_id),secondReviewerId:input.actorId,replayed:false};
      }
      const reviewId=randomUUID();
      await client.query(
        `INSERT INTO buildverse_buyer_legal_verification_reviews
          (review_id,attempt_id,owner_id,project_id,profile_id,first_reviewer_id,evidence_reference,evidence_sha256,
           idempotency_key,payload_sha256,created_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [reviewId,input.attemptId,input.ownerId,input.projectId,input.profileId,input.actorId,input.evidenceReference,input.evidenceSha256,input.idempotencyKey,input.payloadSha256,input.occurredAt],
      );
      await client.query(
        `INSERT INTO buildverse_buyer_legal_verification_review_audit_events
          (event_id,review_id,attempt_id,owner_id,project_id,profile_id,actor_user_id,action,
           evidence_reference,evidence_sha256,idempotency_key,payload_sha256,occurred_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,'first_reviewer_submitted',$8,$9,$10,$11,$12)`,
        [randomUUID(),reviewId,input.attemptId,input.ownerId,input.projectId,input.profileId,
          input.actorId,input.evidenceReference,input.evidenceSha256,input.idempotencyKey,input.payloadSha256,input.occurredAt],
      );
      await client.query("COMMIT");
      return {status:"pending_second_approval",reviewId,firstReviewerId:input.actorId,secondReviewerId:null,replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505") throw new Error("Buyer verification review already exists or idempotency conflicts");
      throw error;
    } finally { client.release(); }
  }

  async receive(input: Parameters<BuyerVerificationProviderEventInbox["receive"]>[0]): Promise<{eventRecordId:string;replayed:boolean}> {
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      const inserted=await client.query<{event_record_id:string}>(
        `INSERT INTO buildverse_buyer_verification_provider_events
         (event_record_id,provider_id,provider_event_id,event_type,owner_id,project_id,profile_id,
          attempt_id,payload_sha256,evidence_sha256,evidence_reference,verification_method,
          provider_identity,provider_occurred_at,valid_until,state)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'received')
         ON CONFLICT(provider_id,provider_event_id) DO NOTHING RETURNING event_record_id`,
        [input.eventRecordId,input.providerId,input.providerEventId,input.eventType,input.ownerId,input.projectId,
         input.profileId,input.attemptId,input.payloadSha256,input.evidenceSha256,input.evidenceReference,
         input.verificationMethod,input.providerIdentity,input.providerOccurredAt,input.validUntil]);
      if(inserted.rows[0]){
         await client.query("INSERT INTO buildverse_buyer_verification_reconciliation_jobs(event_record_id,state,available_at) VALUES($1,'pending',$2)",[input.eventRecordId,input.providerOccurredAt]);
         await client.query("COMMIT");
         return {eventRecordId:input.eventRecordId,replayed:false};
       }
      const existing=await client.query<{event_record_id:string;payload_sha256:string}>(
        `SELECT event_record_id,payload_sha256 FROM buildverse_buyer_verification_provider_events
         WHERE provider_id=$1 AND provider_event_id=$2 FOR UPDATE`,[input.providerId,input.providerEventId]);
      if(!existing.rows[0]||String(existing.rows[0].payload_sha256).trim()!==input.payloadSha256)
        throw new Error("Provider event idempotency conflict");
      await client.query("COMMIT");
      return {eventRecordId:String(existing.rows[0].event_record_id),replayed:true};
    } catch(error) {
      try{await client.query("ROLLBACK");}catch{/* preserve original */}
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23503")
        throw new Error("Provider event attempt scope does not exist");
      throw error;
    } finally {client.release();}
  }


  async claimDue(input:{now:string;leaseToken:string;leaseExpiresAt:string}):Promise<BuyerVerificationReconciliationJob|null>{
    required(input.leaseToken,"Lease token",256);const now=new Date(input.now),expires=new Date(input.leaseExpiresAt);
    if(!Number.isFinite(now.getTime())||!Number.isFinite(expires.getTime())||expires<=now)throw new Error("Reconciliation lease interval is invalid");
    const client=await this.pool.connect();try{await client.query("BEGIN");
      const claimed=await client.query<Row>(`WITH candidate AS (
       SELECT event_record_id FROM buildverse_buyer_verification_reconciliation_jobs
       WHERE (state='pending' AND available_at<=$1) OR (state='leased' AND lease_expires_at<=$1)
       ORDER BY available_at,created_at,event_record_id FOR UPDATE SKIP LOCKED LIMIT 1)
       UPDATE buildverse_buyer_verification_reconciliation_jobs j
       SET state='leased',lease_token=$2,lease_expires_at=$3,attempt_count=j.attempt_count+1,updated_at=$1,last_error_code=NULL
       FROM candidate c,buildverse_buyer_verification_provider_events e
       WHERE j.event_record_id=c.event_record_id AND e.event_record_id=j.event_record_id
       AND e.state IN ('received','processed','quarantined')
       AND ((j.state='pending' AND j.available_at <= $1)
         OR (j.state='leased' AND j.lease_expires_at <= $1))
       RETURNING j.event_record_id,j.attempt_count,e.provider_id,e.provider_identity,e.state AS event_state`,
       [now.toISOString(),input.leaseToken,expires.toISOString()]);
      await client.query("COMMIT");const row=claimed.rows[0];
      return row?{eventRecordId:String(row.event_record_id),providerId:String(row.provider_id),providerIdentity:String(row.provider_identity),
       attemptCount:Number(row.attempt_count),eventState:String(row.event_state) as BuyerVerificationReconciliationJob["eventState"],leaseToken:input.leaseToken}:null;
    }catch(error){try{await client.query("ROLLBACK");}catch{/* preserve */}throw error;}finally{client.release();}
  }
  async reschedule(input:{eventRecordId:string;leaseToken:string;availableAt:string;errorCode:string;now:string}):Promise<boolean>{
    required(input.eventRecordId,"Event id",256);required(input.leaseToken,"Lease token",256);required(input.errorCode,"Error code",120);
    const available=new Date(input.availableAt),now=new Date(input.now);if(!Number.isFinite(available.getTime())||!Number.isFinite(now.getTime())||available<=now)throw new Error("Reconciliation retry time is invalid");
    const client=await this.pool.connect();try{
      const result=await client.query(`UPDATE buildverse_buyer_verification_reconciliation_jobs SET state='pending',available_at=$3,lease_token=NULL,lease_expires_at=NULL,last_error_code=$4,updated_at=$5 WHERE event_record_id=$1 AND state='leased' AND lease_token=$2 AND lease_expires_at>$5`,[input.eventRecordId,input.leaseToken,available.toISOString(),input.errorCode,now.toISOString()]);
      return result.rowCount===1;
    }finally{client.release();}
  }
  async finish(input:{eventRecordId:string;leaseToken:string;state:"completed"|"quarantined";now:string;errorCode?:string}):Promise<boolean>{
    required(input.eventRecordId,"Event id",256);required(input.leaseToken,"Lease token",256);const now=new Date(input.now);
    if(!Number.isFinite(now.getTime()))throw new Error("Reconciliation finish time is invalid");
    const client=await this.pool.connect();try{
      const result=await client.query(`UPDATE buildverse_buyer_verification_reconciliation_jobs SET state=$3,lease_token=NULL,lease_expires_at=NULL,last_error_code=$4,updated_at=$5 WHERE event_record_id=$1 AND state='leased' AND lease_token=$2 AND lease_expires_at>$5`,[input.eventRecordId,input.leaseToken,input.state,input.errorCode??null,now.toISOString()]);
      return result.rowCount===1;
    }finally{client.release();}
  }

  /** Trusted server-side reconciliation. Buyer sessions cannot invoke this operation. */
  async reconcile(input: { eventRecordId:string; providerId:string; providerIdentity:string; verificationId:string; processedAt:string }): Promise<
    {status:"processed";verificationId:string;replayed:boolean}|{status:"pending_review"}|{status:"quarantined";reason:string}
  > {
    for(const [value,label] of [[input.eventRecordId,"Event id"],[input.providerId,"Provider id"],[input.providerIdentity,"Provider identity"],[input.verificationId,"Verification id"]] as const) required(value,label,256);
    const processedAt=new Date(input.processedAt);
    if(!Number.isFinite(processedAt.getTime())) throw new Error("Provider reconciliation timestamp is invalid");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      const found=await client.query<Row>("SELECT * FROM buildverse_buyer_verification_provider_events WHERE event_record_id=$1 FOR UPDATE",[input.eventRecordId]);
      const event=found.rows[0];
      if(!event) throw new Error("Provider event not found");
      if(String(event.provider_id)!==input.providerId||String(event.provider_identity)!==input.providerIdentity) throw new Error("Provider event identity mismatch");
      if(String(event.state)==="processed") {
        if(String(event.verification_id)!==input.verificationId) throw new Error("Provider reconciliation idempotency conflict");
        await client.query("COMMIT");
        return {status:"processed",verificationId:input.verificationId,replayed:true};
      }
      if(String(event.state)!=="received") throw new Error("Provider event is not eligible for reconciliation");
      const checkedAt=new Date(String(event.provider_occurred_at));
      const validUntil=event.valid_until==null?new Date(NaN):new Date(String(event.valid_until));
      if(!Number.isFinite(checkedAt.getTime())||!Number.isFinite(validUntil.getTime())||checkedAt>processedAt||validUntil<=processedAt||validUntil<=checkedAt) {
        await client.query("UPDATE buildverse_buyer_verification_provider_events SET state='quarantined',failure_code='provider_evidence_time_invalid' WHERE event_record_id=$1 AND state='received'",[input.eventRecordId]);
        await client.query("COMMIT");
        return {status:"quarantined",reason:"provider_evidence_time_invalid"};
      }
      if(String(event.event_type)!=="verification.completed") {
        const reason=String(event.event_type)==="verification.rejected"?"provider_rejected":"provider_review_required";
        await client.query("UPDATE buildverse_buyer_verification_provider_events SET state='quarantined',failure_code=$2 WHERE event_record_id=$1 AND state='received'",[input.eventRecordId,reason]);
        await client.query("COMMIT");
        return {status:"quarantined",reason};
      }
      const attemptResult=await client.query<Row>("SELECT attempt_id,state FROM buildverse_buyer_legal_verification_attempts WHERE attempt_id=$1 AND owner_id=$2 AND project_id=$3 AND profile_id=$4 FOR UPDATE",[Number(event.attempt_id),String(event.owner_id),String(event.project_id),String(event.profile_id)]);
      if(!attemptResult.rows[0]||String(attemptResult.rows[0].state)!=="delivery_unknown") throw new Error("Provider event attempt is not awaiting reconciliation");
      const reviewResult=await client.query<Row>("SELECT r.evidence_reference,r.evidence_sha256,r.first_reviewer_id,c.reviewer_id,c.evidence_sha256 AS confirmed_evidence_sha256 FROM buildverse_buyer_legal_verification_reviews r JOIN buildverse_buyer_legal_verification_review_confirmations c ON c.review_id=r.review_id WHERE r.attempt_id=$1 AND r.owner_id=$2 AND r.project_id=$3 AND r.profile_id=$4 FOR SHARE OF r,c",[Number(event.attempt_id),String(event.owner_id),String(event.project_id),String(event.profile_id)]);
      const review=reviewResult.rows[0];
      if(!review) { await client.query("COMMIT"); return {status:"pending_review"}; }
      if(String(review.first_reviewer_id)===String(review.reviewer_id)||String(review.evidence_reference)!==String(event.evidence_reference)||String(review.evidence_sha256).trim()!==String(event.evidence_sha256).trim()||String(review.confirmed_evidence_sha256).trim()!==String(event.evidence_sha256).trim()) {
        await client.query("UPDATE buildverse_buyer_verification_provider_events SET state='quarantined',failure_code='reviewed_evidence_mismatch' WHERE event_record_id=$1 AND state='received'",[input.eventRecordId]);
        await client.query("COMMIT");
        return {status:"quarantined",reason:"reviewed_evidence_mismatch"};
      }
      const profile=await client.query<Row>("SELECT profile_id FROM buildverse_buyer_legal_profiles WHERE owner_id=$1 AND project_id=$2 AND profile_id=$3 FOR UPDATE",[String(event.owner_id),String(event.project_id),String(event.profile_id)]);
      if(!profile.rows[0]) throw new Error("Provider event profile scope not found");
      const revoked=await client.query<Row>("SELECT v.verification_id FROM buildverse_buyer_legal_profile_verifications v JOIN buildverse_buyer_legal_profile_verification_revocations r ON r.verification_id=v.verification_id WHERE v.owner_id=$1 AND v.project_id=$2 AND v.profile_id=$3 AND v.evidence_reference=$4 AND v.evidence_sha256=$5 LIMIT 1",[String(event.owner_id),String(event.project_id),String(event.profile_id),String(event.evidence_reference),String(event.evidence_sha256).trim()]);
      if(revoked.rows[0]) {
        await client.query("UPDATE buildverse_buyer_verification_provider_events SET state='quarantined',failure_code='provider_evidence_revoked' WHERE event_record_id=$1 AND state='received'",[input.eventRecordId]);
        await client.query("COMMIT");
        return {status:"quarantined",reason:"provider_evidence_revoked"};
      }
      await client.query("INSERT INTO buildverse_buyer_legal_profile_verifications (verification_id,owner_id,project_id,profile_id,source_system,source_record_reference,verification_method,result,evidence_reference,evidence_sha256,verified_by_system,checked_at,valid_until,provider_id,provider_event_id,provider_identity) VALUES($1,$2,$3,$4,$5,$6,$7,'verified',$8,$9,$10,$11,$12,$5,$6,$10)",[input.verificationId,String(event.owner_id),String(event.project_id),String(event.profile_id),input.providerId,String(event.provider_event_id),String(event.verification_method),String(event.evidence_reference),String(event.evidence_sha256).trim(),input.providerIdentity,checkedAt.toISOString(),validUntil.toISOString()]);
      await client.query("INSERT INTO buildverse_buyer_verification_provider_audit_events (audit_event_id,event_record_id,provider_id,provider_event_id,owner_id,project_id,profile_id,attempt_id,verification_id,provider_identity,evidence_reference,evidence_sha256,verification_method,outcome,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'verified',$14)",[randomUUID(),input.eventRecordId,input.providerId,String(event.provider_event_id),String(event.owner_id),String(event.project_id),String(event.profile_id),Number(event.attempt_id),input.verificationId,input.providerIdentity,String(event.evidence_reference),String(event.evidence_sha256).trim(),String(event.verification_method),processedAt.toISOString()]);
      const attempt=await client.query("UPDATE buildverse_buyer_legal_verification_attempts SET state='completed',verification_id=$2,failure_code=NULL,updated_at=$3 WHERE attempt_id=$1 AND state='delivery_unknown'",[Number(event.attempt_id),input.verificationId,processedAt.toISOString()]);
      if(attempt.rowCount!==1) throw new Error("Buyer verification attempt completion conflict");
      const eventUpdate=await client.query("UPDATE buildverse_buyer_verification_provider_events SET state='processed',verification_id=$2,failure_code=NULL WHERE event_record_id=$1 AND state='received'",[input.eventRecordId,input.verificationId]);
      if(eventUpdate.rowCount!==1) throw new Error("Provider event processing conflict");
      await client.query("COMMIT");
      return {status:"processed",verificationId:input.verificationId,replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505") throw new Error("Provider verification evidence or event already reconciled");
      throw error;
    } finally { client.release(); }
  }

  async recordVerification(input: {
    ownerId: string; projectId: string; profileId: string;
    verification: BuyerLegalProfileVerification; actorId: string;
    idempotencyKey: string; payloadSha256: string;
  }): Promise<{ verificationId: string; result: BuyerLegalProfileVerification["result"]; replayed: boolean }> {
    const v=input.verification;
    for(const [value,label] of [
      [input.ownerId,"Project owner id"],[input.projectId,"Project id"],[input.profileId,"Profile id"],
      [input.actorId,"Actor id"],[input.idempotencyKey,"Idempotency key"],[v.verificationId,"Verification id"],
      [v.sourceSystem,"Source system"],[v.sourceRecordReference,"Source record reference"],
      [v.verificationMethod,"Verification method"],[v.evidenceReference,"Evidence reference"],
      [v.verifiedBySystem,"Verifier"],
    ] as const) required(value,label,label==="Source record reference"||label==="Evidence reference"?1000:160);
    if(v.profileId!==input.profileId || input.idempotencyKey.length>128 ||
       !validDigest(input.payloadSha256) || !validDigest(v.evidenceSha256) ||
       !["verified","not_verified","review_required"].includes(v.result)) {
      throw new Error("Buyer legal verification evidence is invalid");
    }
    const checkedAt=new Date(v.checkedAt),validUntil=new Date(v.validUntil);
    if(!Number.isFinite(checkedAt.getTime())||!Number.isFinite(validUntil.getTime())||validUntil<=checkedAt) {
      throw new Error("Buyer legal verification validity interval is invalid");
    }
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "buyer-legal-verification:"+input.actorId+":"+input.idempotencyKey,
      ]);
      await this.assertProjectAccess(client,{ownerId:input.ownerId,projectId:input.projectId,actorId:input.actorId,write:true});
      const replay=await client.query<Row>(
        `SELECT verification_id,action,payload_sha256,details
           FROM buildverse_buyer_legal_profile_audit_events
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.actorId,input.idempotencyKey],
      );
      if(replay.rows[0]) {
        if(String(replay.rows[0].action)!=="buyer_legal_profile.verification_recorded"||
           String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256||
           String((replay.rows[0].details as Record<string,unknown>)?.profileId??"")!==input.profileId) {
          throw new Error("Buyer legal verification idempotency conflict");
        }
        const saved=await client.query<Row>(
          "SELECT result FROM buildverse_buyer_legal_profile_verifications WHERE verification_id=$1",
          [String(replay.rows[0].verification_id)],
        );
        if(!saved.rows[0])throw new Error("Buyer legal verification replay record is missing");
        await client.query("COMMIT");
        return {verificationId:String(replay.rows[0].verification_id),result:String(saved.rows[0].result) as BuyerLegalProfileVerification["result"],replayed:true};
      }
      const profile=await client.query<Row>(
        "SELECT profile_id FROM buildverse_buyer_legal_profiles WHERE profile_id=$1 AND owner_id=$2 AND project_id=$3 FOR UPDATE",
        [input.profileId,input.ownerId,input.projectId],
      );
      if(!profile.rows[0])throw new Error("Buyer legal profile not found in project scope");
      await client.query(
        `INSERT INTO buildverse_buyer_legal_profile_verifications
          (verification_id,owner_id,project_id,profile_id,source_system,source_record_reference,
           verification_method,result,evidence_reference,evidence_sha256,verified_by_system,checked_at,valid_until)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [v.verificationId,input.ownerId,input.projectId,input.profileId,v.sourceSystem,
         v.sourceRecordReference,v.verificationMethod,v.result,v.evidenceReference,
         v.evidenceSha256,v.verifiedBySystem,checkedAt.toISOString(),validUntil.toISOString()],
      );
      await client.query(
        `INSERT INTO buildverse_buyer_legal_profile_audit_events
          (owner_id,project_id,profile_id,verification_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,$4,$5,'buyer_legal_profile.verification_recorded',$6::jsonb,$7,$8)`,
        [input.ownerId,input.projectId,input.profileId,v.verificationId,input.actorId,
         JSON.stringify({result:v.result,sourceSystem:v.sourceSystem,checkedAt:v.checkedAt,
           validUntil:v.validUntil,profileId:input.profileId}),
         input.idempotencyKey,input.payloadSha256],
      );
      const completed=await client.query(
        `UPDATE buildverse_buyer_legal_verification_attempts
            SET state='completed',verification_id=$7,failure_code=NULL,updated_at=now()
          WHERE owner_id=$1 AND project_id=$2 AND profile_id=$3 AND actor_user_id=$4
            AND idempotency_key=$5 AND payload_sha256=$6 AND state='in_progress'`,
        [input.ownerId,input.projectId,input.profileId,input.actorId,input.idempotencyKey,input.payloadSha256,v.verificationId],
      );
      if(completed.rowCount!==1) throw new Error("Buyer legal verification attempt is not claimable for completion");
      await client.query("COMMIT");
      return {verificationId:v.verificationId,result:v.result,replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505") {
        throw new Error("Buyer legal verification idempotency or evidence conflict");
      }
      throw error;
    } finally { client.release(); }
  }

  async selectVerifiedProfile(input: {
    ownerId: string; projectId: string; profileId: string; verificationId: string;
    actorId: string; selectedAt: string; idempotencyKey: string; payloadSha256: string;
  }): Promise<{ profileId: string; verificationId: string; replayed: boolean }> {
    for(const [value,label] of [
      [input.ownerId,"Project owner id"],[input.projectId,"Project id"],[input.profileId,"Profile id"],
      [input.verificationId,"Verification id"],[input.actorId,"Actor id"],[input.idempotencyKey,"Idempotency key"],
    ] as const) required(value,label);
    const selectedAt=new Date(input.selectedAt);
    if(!Number.isFinite(selectedAt.getTime())||input.idempotencyKey.length>128||!validDigest(input.payloadSha256)) {
      throw new Error("Buyer legal profile selection metadata is invalid");
    }
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "buyer-legal-profile-selection:"+input.ownerId+":"+input.projectId,
      ]);
      await this.assertProjectAccess(client,{ownerId:input.ownerId,projectId:input.projectId,actorId:input.actorId,write:true});
      const replay=await client.query<Row>(
        `SELECT profile_id,verification_id,action,payload_sha256
           FROM buildverse_buyer_legal_profile_audit_events
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.actorId,input.idempotencyKey],
      );
      if(replay.rows[0]) {
        if(String(replay.rows[0].action)!=="buyer_legal_profile.selected"||
           String(replay.rows[0].profile_id)!==input.profileId||
           String(replay.rows[0].verification_id)!==input.verificationId||
           String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256) {
          throw new Error("Buyer legal profile selection idempotency conflict");
        }
        await client.query("COMMIT");
        return {profileId:input.profileId,verificationId:input.verificationId,replayed:true};
      }
      const verified=await client.query<Row>(
        `SELECT v.verification_id
           FROM buildverse_buyer_legal_profile_verifications v
           JOIN buildverse_buyer_legal_profiles p
             ON p.owner_id=v.owner_id AND p.project_id=v.project_id AND p.profile_id=v.profile_id
           LEFT JOIN buildverse_buyer_legal_profile_verification_revocations r
             ON r.verification_id=v.verification_id
          WHERE v.owner_id=$1 AND v.project_id=$2 AND v.profile_id=$3 AND v.verification_id=$4
            AND v.result='verified' AND v.checked_at <= $5 AND v.valid_until > $5
            AND r.verification_id IS NULL
          FOR SHARE OF v,p`,
        [input.ownerId,input.projectId,input.profileId,input.verificationId,selectedAt.toISOString()],
      );
      if(!verified.rows[0])throw new Error("Current unrevoked verified buyer legal evidence is required");
      await client.query(
        `INSERT INTO buildverse_project_buyer_legal_profile_selections
          (owner_id,project_id,profile_id,verification_id,selected_by,selected_at)
         VALUES($1,$2,$3,$4,$5,$6)
         ON CONFLICT(owner_id,project_id) DO UPDATE SET
           profile_id=EXCLUDED.profile_id,verification_id=EXCLUDED.verification_id,
           selected_by=EXCLUDED.selected_by,selected_at=EXCLUDED.selected_at`,
        [input.ownerId,input.projectId,input.profileId,input.verificationId,input.actorId,selectedAt.toISOString()],
      );
      await client.query(
        `INSERT INTO buildverse_buyer_legal_profile_audit_events
          (owner_id,project_id,profile_id,verification_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,$4,$5,'buyer_legal_profile.selected',$6::jsonb,$7,$8)`,
        [input.ownerId,input.projectId,input.profileId,input.verificationId,input.actorId,
         JSON.stringify({selectedAt:input.selectedAt}),input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return {profileId:input.profileId,verificationId:input.verificationId,replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505") {
        throw new Error("Buyer legal profile selection idempotency conflict");
      }
      throw error;
    } finally { client.release(); }
  }

  async revokeVerification(input: {
    ownerId:string; projectId:string; profileId:string; verificationId:string;
    actorId:string; reason:string; revokedAt:string; idempotencyKey:string; payloadSha256:string;
  }): Promise<{verificationId:string;revoked:true;replayed:boolean}> {
    for(const [value,label] of [
      [input.ownerId,"Project owner id"],[input.projectId,"Project id"],[input.profileId,"Profile id"],
      [input.verificationId,"Verification id"],[input.actorId,"Actor id"],[input.reason,"Revocation reason"],
      [input.idempotencyKey,"Idempotency key"],
    ] as const) required(value,label,label==="Revocation reason"?1000:128);
    const revokedAt=new Date(input.revokedAt);
    if(!Number.isFinite(revokedAt.getTime())||input.idempotencyKey.length>128||!validDigest(input.payloadSha256)) {
      throw new Error("Buyer legal verification revocation metadata is invalid");
    }
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "buyer-legal-verification-revocation:"+input.actorId+":"+input.idempotencyKey,
      ]);
      await this.assertProjectAccess(client,{ownerId:input.ownerId,projectId:input.projectId,actorId:input.actorId,write:true});
      const replay=await client.query<Row>(
        `SELECT verification_id,profile_id,action,payload_sha256
           FROM buildverse_buyer_legal_profile_audit_events
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.actorId,input.idempotencyKey],
      );
      if(replay.rows[0]) {
        if(String(replay.rows[0].action)!=="buyer_legal_profile.verification_revoked"||
           String(replay.rows[0].profile_id)!==input.profileId||
           String(replay.rows[0].verification_id)!==input.verificationId||
           String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256) {
          throw new Error("Buyer legal verification revocation idempotency conflict");
        }
        await client.query("COMMIT");
        return {verificationId:input.verificationId,revoked:true,replayed:true};
      }
      const evidence=await client.query<Row>(
        `SELECT verification_id FROM buildverse_buyer_legal_profile_verifications
          WHERE verification_id=$1 AND owner_id=$2 AND project_id=$3 AND profile_id=$4
          FOR UPDATE`,
        [input.verificationId,input.ownerId,input.projectId,input.profileId],
      );
      if(!evidence.rows[0])throw new Error("Buyer legal verification evidence not found in project scope");
      await client.query(
        `INSERT INTO buildverse_buyer_legal_profile_verification_revocations
          (verification_id,owner_id,project_id,profile_id,actor_user_id,reason,idempotency_key,payload_sha256,revoked_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [input.verificationId,input.ownerId,input.projectId,input.profileId,input.actorId,
         input.reason.trim(),input.idempotencyKey,input.payloadSha256,revokedAt.toISOString()],
      );
      await client.query(
        `INSERT INTO buildverse_buyer_legal_profile_audit_events
          (owner_id,project_id,profile_id,verification_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,$4,$5,'buyer_legal_profile.verification_revoked',$6::jsonb,$7,$8)`,
        [input.ownerId,input.projectId,input.profileId,input.verificationId,input.actorId,
         JSON.stringify({reason:input.reason.trim(),revokedAt:input.revokedAt}),
         input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return {verificationId:input.verificationId,revoked:true,replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505") {
        throw new Error("Buyer legal verification is already revoked or idempotency key conflicts");
      }
      throw error;
    } finally { client.release(); }
  }
}
