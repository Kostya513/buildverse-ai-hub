import type {
  SupplierRepresentativeAuthorityEvidence,
  SupplierRepresentativeAuthorityRepository,
  SupplierRepresentativeAuthorityApprovalRepository,
} from "@/application/ports/SupplierRepresentativeAuthorityRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const required = (value: string, label: string): void => {
  if (!value.trim()) throw new Error(label + " is required");
};
const validDate = (value: string, label: string): Date => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(label + " must be a valid timestamp");
  return date;
};

/**
 * Persists independently verified supplier mandates. The provider/authorizer
 * must be injected by the server; this repository rechecks all source evidence
 * under row locks and never trusts client-supplied identity or legal status.
 */
export class PostgresSupplierRepresentativeAuthorityRepository implements SupplierRepresentativeAuthorityRepository, SupplierRepresentativeAuthorityApprovalRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async record(input: SupplierRepresentativeAuthorityEvidence & {
    actorUserId: string; idempotencyKey: string; payloadSha256: string; now: string; approvalRequestId?: string;
  }): Promise<{ authorityId: string; replayed: boolean }> {
    for (const [value,label] of [
      [input.authorityId,"Authority id"],[input.supplierId,"Supplier id"],
      [input.representativeUserId,"Representative identity"],[input.identityVerificationId,"Identity verification id"],
      [input.supplierLegalVerificationId,"Supplier legal verification id"],[input.actorUserId,"Actor"],
      [input.idempotencyKey,"Idempotency key"],[input.sourceSystem,"Source system"],
      [input.sourceRecordReference,"Source record reference"],[input.instrumentType,"Instrument type"],
      [input.evidenceReference,"Evidence reference"],[input.verificationMethod,"Verification method"],
      [input.verifiedBySystem,"Verifier"],
    ] as const) required(value,label);
    if(input.idempotencyKey.length>128 || !/^[a-f0-9]{64}$/.test(input.payloadSha256) ||
       !/^[a-f0-9]{64}$/.test(input.evidenceSha256) || input.result!=="verified") {
      throw new Error("Supplier representative authority evidence is invalid");
    }
    const highImpact=input.scope==="organization_admin" || input.scope==="purchase_order_acceptance" || input.scope==="contract_signing" || input.scope==="banking_payment_admin";
    if(highImpact && !input.approvalRequestId) {
      throw new Error("High-impact supplier authority requires an independent second-person approval workflow");
    }
    const now=validDate(input.now,"Current time");
    const checkedAt=validDate(input.checkedAt,"Evidence checkedAt");
    const effectiveAt=validDate(input.effectiveAt,"Authority effectiveAt");
    const validUntil=validDate(input.validUntil,"Authority validUntil");
    if(validUntil<=effectiveAt || checkedAt>now || effectiveAt<checkedAt || validUntil<=now) {
      throw new Error("Supplier representative authority validity interval is invalid");
    }
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "supplier-representative-authority:"+input.actorUserId+":"+input.idempotencyKey,
      ]);
      const replay=await client.query<Row>(
        `SELECT authority_id,supplier_id,payload_sha256,action
           FROM buildverse_supplier_representative_authority_audit_events
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.actorUserId,input.idempotencyKey],
      );
      if(replay.rows[0]){
        if(String(replay.rows[0].action)!=="authority.recorded" ||
           String(replay.rows[0].supplier_id)!==input.supplierId ||
           String(replay.rows[0].authority_id)!==input.authorityId ||
           String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256){
          throw new Error("Supplier representative authority idempotency conflict");
        }
        await client.query("COMMIT");
        return {authorityId:input.authorityId,replayed:true};
      }
      if(highImpact) {
        const expectedEvidence={...input} as Record<string,unknown>;
        delete expectedEvidence.actorUserId;
        delete expectedEvidence.idempotencyKey;
        delete expectedEvidence.payloadSha256;
        delete expectedEvidence.now;
        delete expectedEvidence.approvalRequestId;
        const approval=await client.query<Row>(
          `SELECT request_id,supplier_id,authority_id,proposer_user_id,approver_user_id,status,
                  payload_sha256,expires_at
             FROM buildverse_supplier_representative_authority_approvals
            WHERE request_id=$1 AND evidence_json=$2::jsonb AND payload_sha256=$3 FOR UPDATE`,
          [input.approvalRequestId,JSON.stringify(expectedEvidence),input.payloadSha256],
        );
        const approved=approval.rows[0];
        if(!approved || String(approved.status)!=="approved" ||
           String(approved.supplier_id)!==input.supplierId ||
           String(approved.authority_id)!==input.authorityId ||
           String(approved.proposer_user_id)===input.actorUserId ||
           String(approved.approver_user_id)!==input.actorUserId ||
           new Date(String(approved.expires_at))<=now) {
          throw new Error("Independent second-person authority approval is missing, expired, or mismatched");
        }
      }
      const supplier=await client.query<Row>(
        `SELECT id,verification_status,legal_verification_id,legal_verification_result,
                legal_verification_source,legal_verification_checked_at,legal_verification_valid_until
           FROM buildverse_market_suppliers WHERE id=$1 FOR UPDATE`,
        [input.supplierId],
      );
      const selected=supplier.rows[0];
      if(!selected)throw new Error("Supplier not found");
      const identity=await client.query<Row>(
        `SELECT i.user_id,i.result,i.source_system,i.checked_at,i.valid_until,i.revoked_at
           FROM buildverse_supplier_representative_identity_verifications i
           JOIN buildverse_account_credentials c ON c.user_id=i.user_id AND c.status='active'
          WHERE i.verification_id=$1 AND i.user_id=$2 AND i.checked_at <= $3
          FOR UPDATE OF i,c`,
        [input.identityVerificationId,input.representativeUserId,now.toISOString()],
      );
      const identityRow=identity.rows[0];
      if(!identityRow || String(identityRow.result)!=="verified" || identityRow.revoked_at ||
         new Date(String(identityRow.valid_until))<=now){
        throw new Error("Current verified representative identity evidence is required");
      }
      const legal=await client.query<Row>(
        `SELECT verification_id,supplier_id,result,source_system,checked_at,valid_until,revoked_at
           FROM buildverse_supplier_legal_verifications
          WHERE verification_id=$1 AND supplier_id=$2 FOR UPDATE`,
        [input.supplierLegalVerificationId,input.supplierId],
      );
      const legalRow=legal.rows[0];
      if(!legalRow || String(legalRow.result)!=="verified" || legalRow.revoked_at ||
         new Date(String(legalRow.valid_until))<=now ||
         String(selected.verification_status)!=="verified" ||
         String(selected.legal_verification_id)!==input.supplierLegalVerificationId ||
         String(selected.legal_verification_result)!=="verified" ||
         String(selected.legal_verification_source)!==String(legalRow.source_system) ||
         new Date(String(selected.legal_verification_checked_at)).getTime()!==new Date(String(legalRow.checked_at)).getTime() ||
         new Date(String(selected.legal_verification_valid_until)).getTime()!==new Date(String(legalRow.valid_until)).getTime() ||
         new Date(String(selected.legal_verification_valid_until))<=now){
        throw new Error("Current verified legal evidence for this supplier is required");
      }
      const overlap=await client.query<Row>(
        `SELECT authority_id FROM buildverse_supplier_representative_authorities
          WHERE supplier_id=$1 AND representative_user_id=$2 AND authority_scope=$3
            AND result='verified' AND revoked_at IS NULL
            AND valid_until > $4 AND effective_at < $5
          LIMIT 1 FOR UPDATE`,
        [input.supplierId,input.representativeUserId,input.scope,effectiveAt.toISOString(),validUntil.toISOString()],
      );
      if(overlap.rows[0])throw new Error("Overlapping verified supplier representative authority already exists");
      await client.query(
        `INSERT INTO buildverse_supplier_representative_authorities
          (authority_id,supplier_id,representative_user_id,identity_verification_id,identity_result,
           identity_source_system,identity_checked_at,identity_valid_until,supplier_legal_verification_id,
           supplier_legal_result,supplier_legal_source_system,supplier_legal_checked_at,supplier_legal_valid_until,
           authority_scope,source_system,source_record_reference,instrument_type,evidence_reference,
           evidence_sha256,verification_method,result,verified_by_system,checked_at,effective_at,valid_until)
         VALUES($1,$2,$3,$4,'verified',$5,$6,$7,$8,'verified',$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
           'verified',$19,$20,$21,$22)`,
        [input.authorityId,input.supplierId,input.representativeUserId,input.identityVerificationId,
         identityRow.source_system,identityRow.checked_at,identityRow.valid_until,
         input.supplierLegalVerificationId,legalRow.source_system,legalRow.checked_at,legalRow.valid_until,
         input.scope,input.sourceSystem,input.sourceRecordReference,input.instrumentType,input.evidenceReference,
         input.evidenceSha256,input.verificationMethod,input.verifiedBySystem,checkedAt.toISOString(),
         effectiveAt.toISOString(),validUntil.toISOString()],
      );
      if(input.scope==="organization_admin") {
        const activated=await client.query(
          `UPDATE buildverse_supplier_organization_memberships
              SET status='active'
            WHERE supplier_id=$1 AND user_id=$2 AND role IN ('owner','admin')
              AND status='pending_verification'`,
          [input.supplierId,input.representativeUserId],
        );
        if(activated.rowCount!==1) {
          throw new Error("Organization administration authority requires one pending owner or admin membership to activate");
        }
      }
      await client.query(
        `INSERT INTO buildverse_supplier_representative_authority_audit_events
          (supplier_id,authority_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,'authority.recorded',$4::jsonb,$5,$6)`,
        [input.supplierId,input.authorityId,input.actorUserId,
         JSON.stringify({representativeUserId:input.representativeUserId,scope:input.scope,
           sourceSystem:input.sourceSystem,checkedAt:input.checkedAt,effectiveAt:input.effectiveAt,
           validUntil:input.validUntil}),input.idempotencyKey,input.payloadSha256],
      );
      if(highImpact) {
        await client.query(
          `UPDATE buildverse_supplier_representative_authority_approvals
              SET status='consumed',consumed_at=$2
            WHERE request_id=$1 AND status='approved'`,
          [input.approvalRequestId,now.toISOString()],
        );
      }
      await client.query("COMMIT");
      return {authorityId:input.authorityId,replayed:false};
    }catch(error){
      try{await client.query("ROLLBACK");}catch{/* preserve original */}
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505"){
        throw new Error("Supplier representative authority conflict");
      }
      throw error;
    }finally{client.release();}
  }


  async findProposalByIdempotency(input: { proposerUserId: string; idempotencyKey: string; payloadSha256: string }): Promise<{ requestId: string; status: "pending" | "approved" | "rejected" | "consumed" | "expired" } | null> {
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        `SELECT request_id,status,payload_sha256 FROM buildverse_supplier_representative_authority_approvals
          WHERE proposer_user_id=$1 AND proposal_idempotency_key=$2`,
        [input.proposerUserId,input.idempotencyKey],
      );
      const row=result.rows[0];
      if(!row)return null;
      if(String(row.payload_sha256).trim()!==input.payloadSha256)throw new Error("Authority approval idempotency conflict");
      return {requestId:String(row.request_id),status:String(row.status) as "pending"|"approved"|"rejected"|"consumed"|"expired"};
    } finally {
      client.release();
    }
  }

  async proposeHighImpact(input: {
    requestId:string; evidence:SupplierRepresentativeAuthorityEvidence; proposerUserId:string;
    idempotencyKey:string; payloadSha256:string; now:string; expiresAt:string;
  }):Promise<{requestId:string;status:"pending"|"approved"|"rejected"|"consumed"|"expired";replayed:boolean}> {
    const highImpact=input.evidence.scope==="organization_admin" ||
      input.evidence.scope==="purchase_order_acceptance" || input.evidence.scope==="contract_signing" || input.evidence.scope==="banking_payment_admin";
    if(!highImpact)throw new Error("Two-person approval is reserved for high-impact supplier authority");
    for(const [value,label] of [[input.requestId,"Request id"],[input.proposerUserId,"Proposer"],
      [input.idempotencyKey,"Idempotency key"]] as const)required(value,label);
    if(input.idempotencyKey.length>128 || !/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Authority approval input is invalid");
    const now=validDate(input.now,"Current time"), expiresAt=validDate(input.expiresAt,"Approval expiry");
    if(expiresAt<=now)throw new Error("Authority approval expiry must be in the future");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "supplier-authority-approval:"+input.proposerUserId+":"+input.idempotencyKey,
      ]);
      const replay=await client.query<Row>(
        `SELECT request_id,payload_sha256,status FROM buildverse_supplier_representative_authority_approvals
          WHERE proposer_user_id=$1 AND proposal_idempotency_key=$2 FOR UPDATE`,
        [input.proposerUserId,input.idempotencyKey],
      );
      if(replay.rows[0]) {
        if(String(replay.rows[0].request_id)!==input.requestId ||
           String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256 ||
           !["pending","approved","rejected","consumed","expired"].includes(String(replay.rows[0].status)))throw new Error("Authority approval idempotency conflict");
        await client.query("COMMIT");
        return {requestId:input.requestId,status:String(replay.rows[0].status) as "pending"|"approved"|"rejected"|"consumed"|"expired",replayed:true};
      }
      const actor=await client.query<Row>(
        "SELECT user_id FROM buildverse_account_credentials WHERE user_id=$1 AND status='active' FOR UPDATE",
        [input.proposerUserId],
      );
      if(!actor.rows[0])throw new Error("Active authority proposer account is required");
      await client.query(
        `INSERT INTO buildverse_supplier_representative_authority_approvals
          (request_id,supplier_id,authority_id,proposer_user_id,representative_user_id,status,evidence_json,payload_sha256,
           proposal_idempotency_key,created_at,expires_at)
         VALUES($1,$2,$3,$4,$5,'pending',$6::jsonb,$7,$8,$9,$10)`,
        [input.requestId,input.evidence.supplierId,input.evidence.authorityId,input.proposerUserId,
         input.evidence.representativeUserId,JSON.stringify(input.evidence),input.payloadSha256,input.idempotencyKey,
         now.toISOString(),expiresAt.toISOString()],
      );
      await client.query(
        `INSERT INTO buildverse_supplier_representative_authority_approval_audit_events
          (request_id,supplier_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,'approval.proposed',$4::jsonb,$5,$6)`,
        [input.requestId,input.evidence.supplierId,input.proposerUserId,
         JSON.stringify({authorityId:input.evidence.authorityId,scope:input.evidence.scope,expiresAt:expiresAt.toISOString()}),
         input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return {requestId:input.requestId,status:"pending",replayed:false};
    } catch(error) {
      try{await client.query("ROLLBACK");}catch{/* preserve original */}
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505")throw new Error("Authority approval request conflict");
      throw error;
    } finally {client.release();}
  }

  async decideHighImpact(input:{
    requestId:string;approverUserId:string;decision:"approve"|"reject";reason:string;
    idempotencyKey:string;payloadSha256:string;now:string;
  }):Promise<{requestId:string;status:"approved"|"rejected";replayed:boolean}> {
    for(const [value,label] of [[input.requestId,"Request id"],[input.approverUserId,"Approver"],
      [input.reason,"Decision reason"],[input.idempotencyKey,"Idempotency key"]] as const)required(value,label);
    if(input.idempotencyKey.length>128 || !/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Authority decision input is invalid");
    const now=validDate(input.now,"Decision time");
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "supplier-authority-decision:"+input.approverUserId+":"+input.idempotencyKey,
      ]);
      const replay=await client.query<Row>(
        `SELECT request_id,action,payload_sha256 FROM buildverse_supplier_representative_authority_approval_audit_events
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.approverUserId,input.idempotencyKey],
      );
      if(replay.rows[0]) {
        const action=input.decision==="approve"?"approval.approved":"approval.rejected";
        if(String(replay.rows[0].request_id)!==input.requestId ||
           String(replay.rows[0].action)!==action ||
           String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Authority decision idempotency conflict");
        await client.query("COMMIT");
        return {requestId:input.requestId,status:input.decision==="approve"?"approved":"rejected",replayed:true};
      }
      const request=await client.query<Row>(
        `SELECT request_id,supplier_id,proposer_user_id,status,expires_at,representative_user_id
           FROM buildverse_supplier_representative_authority_approvals WHERE request_id=$1 FOR UPDATE`,
        [input.requestId],
      );
      const row=request.rows[0];
      if(!row)throw new Error("Authority approval request not found");
      if(String(row.proposer_user_id)===input.approverUserId)throw new Error("Second-person authority approval cannot be self-approved");
      if(String(row.representative_user_id)===input.approverUserId)throw new Error("Authority subject cannot approve their own mandate");
      if(String(row.status)!=="pending" || new Date(String(row.expires_at))<=now)throw new Error("Authority approval request is no longer pending");
      const actor=await client.query<Row>(
        "SELECT user_id FROM buildverse_account_credentials WHERE user_id=$1 AND status='active' FOR UPDATE",
        [input.approverUserId],
      );
      if(!actor.rows[0])throw new Error("Active independent approver account is required");
      const status=input.decision==="approve"?"approved":"rejected";
      await client.query(
        `UPDATE buildverse_supplier_representative_authority_approvals
            SET status=$2,approver_user_id=$3,decided_at=$4,decision_reason=$5
          WHERE request_id=$1 AND status='pending'`,
        [input.requestId,status,input.approverUserId,now.toISOString(),input.reason.trim()],
      );
      await client.query(
        `INSERT INTO buildverse_supplier_representative_authority_approval_audit_events
          (request_id,supplier_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,$4,$5::jsonb,$6,$7)`,
        [input.requestId,String(row.supplier_id),input.approverUserId,
         input.decision==="approve"?"approval.approved":"approval.rejected",
         JSON.stringify({reason:input.reason.trim(),decidedAt:now.toISOString()}),input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return {requestId:input.requestId,status,replayed:false};
    } catch(error) {
      try{await client.query("ROLLBACK");}catch{/* preserve original */}
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505")throw new Error("Authority decision conflict");
      throw error;
    } finally {client.release();}
  }

  async revoke(input:{supplierId:string;authorityId:string;actorUserId:string;reason:string;
    idempotencyKey:string;payloadSha256:string;revokedAt:string}):
    Promise<{authorityId:string;revoked:true;replayed:boolean}>{
    for(const [value,label] of [[input.supplierId,"Supplier id"],[input.authorityId,"Authority id"],
      [input.actorUserId,"Actor"],[input.reason,"Reason"],[input.idempotencyKey,"Idempotency key"]] as const)required(value,label);
    if(input.idempotencyKey.length>128 || !/^[a-f0-9]{64}$/.test(input.payloadSha256))throw new Error("Authority revocation input is invalid");
    const revokedAt=validDate(input.revokedAt,"Revocation time");
    const client=await this.pool.connect();
    try{
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[
        "supplier-representative-authority:"+input.actorUserId+":"+input.idempotencyKey,
      ]);
      const replay=await client.query<Row>(
        `SELECT authority_id,supplier_id,payload_sha256,action FROM buildverse_supplier_representative_authority_audit_events
          WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.actorUserId,input.idempotencyKey],
      );
      if(replay.rows[0]){
        if(String(replay.rows[0].action)!=="authority.revoked" ||
           String(replay.rows[0].authority_id)!==input.authorityId ||
           String(replay.rows[0].supplier_id)!==input.supplierId ||
           String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier representative authority idempotency conflict");
        await client.query("COMMIT");
        return {authorityId:input.authorityId,revoked:true,replayed:true};
      }
      await client.query("SELECT id FROM buildverse_market_suppliers WHERE id=$1 FOR UPDATE",[input.supplierId]);
      const authority=await client.query<Row>(
        `SELECT authority_id,supplier_id,representative_user_id,authority_scope,result,revoked_at FROM buildverse_supplier_representative_authorities
          WHERE authority_id=$1 AND supplier_id=$2 FOR UPDATE`,
        [input.authorityId,input.supplierId],
      );
      const row=authority.rows[0];
      if(!row)throw new Error("Supplier representative authority not found");
      if(String(row.result)!=="verified" || row.revoked_at)throw new Error("Supplier representative authority already revoked or not verified");
      await client.query(
        `UPDATE buildverse_supplier_representative_authorities SET revoked_at=$2
          WHERE authority_id=$1 AND supplier_id=$3 AND revoked_at IS NULL`,
        [input.authorityId,revokedAt.toISOString(),input.supplierId],
      );
      if(String(row.authority_scope)==="organization_admin") {
        await client.query(
          `UPDATE buildverse_supplier_organization_memberships m
              SET status='pending_verification'
            WHERE m.supplier_id=$1 AND m.user_id=$2 AND m.role IN ('owner','admin')
              AND m.status='active'
              AND NOT EXISTS (
                SELECT 1 FROM buildverse_supplier_representative_authorities a
                 WHERE a.supplier_id=m.supplier_id AND a.representative_user_id=m.user_id
                   AND a.authority_scope='organization_admin' AND a.result='verified'
                   AND a.revoked_at IS NULL AND a.effective_at <= $3 AND a.valid_until > $3
              )`,
          [input.supplierId,String(row.representative_user_id),revokedAt.toISOString()],
        );
      }
      await client.query(
        `INSERT INTO buildverse_supplier_representative_authority_audit_events
          (supplier_id,authority_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,'authority.revoked',$4::jsonb,$5,$6)`,
        [input.supplierId,input.authorityId,input.actorUserId,
         JSON.stringify({reason:input.reason.trim(),revokedAt:revokedAt.toISOString()}),
         input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return {authorityId:input.authorityId,revoked:true,replayed:false};
    }catch(error){
      try{await client.query("ROLLBACK");}catch{/* preserve original */}
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505")throw new Error("Supplier representative authority revocation conflict");
      throw error;
    }finally{client.release();}
  }
}
