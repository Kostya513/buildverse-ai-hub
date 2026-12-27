import { createHash } from "node:crypto";
import type {
  SupplierOnboardingApplication, SupplierOnboardingApplicationInput,
  SupplierOnboardingRepository, SupplierOnboardingSubmissionResult,
  SupplierOnboardingReviewInput, SupplierOnboardingReviewResult,
} from "@/application/ports/SupplierOnboardingRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

type Row = Record<string, unknown>;
const iso = (value: unknown): string => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const canonicalJson = (value: unknown): string => JSON.stringify(Object.fromEntries(
  Object.entries(value as Record<string, unknown>).sort(([a],[b]) => a.localeCompare(b)),
));
const fromRow = (row: Row): SupplierOnboardingApplication => ({
  applicationId: String(row.application_id),
  legalName: String(row.legal_name),
  registrationNumber: String(row.registration_number),
  countryCode: String(row.country_code).trim(),
  website: row.website == null ? null : String(row.website),
  contactEmail: String(row.contact_email),
  status: row.status as SupplierOnboardingApplication["status"],
  submittedAt: iso(row.submitted_at),
  reviewedAt: row.reviewed_at == null ? null : iso(row.reviewed_at),
  reviewReason: row.review_reason == null ? null : String(row.review_reason),
  supplierId: row.supplier_id == null ? null : String(row.supplier_id),
});

/** Persists applications and executes decisions for server-authorized reviewer identities. */
export class PostgresSupplierOnboardingRepository implements SupplierOnboardingRepository {
  constructor(private readonly pool: BimSqlPool) {}

  async submit(input: SupplierOnboardingApplicationInput): Promise<SupplierOnboardingSubmissionResult> {
    if (!input.applicantUserId.trim() || !input.applicationId.trim() || !input.idempotencyKey.trim()) {
      throw new Error("Supplier application identity and idempotency key are required");
    }
    if (input.idempotencyKey.length > 128) throw new Error("Supplier application idempotency key is invalid");
    const payloadHash = createHash("sha256").update(canonicalJson({
      legalName: input.legalName, registrationNumber: input.registrationNumber,
      countryCode: input.countryCode, website: input.website, contactEmail: input.contactEmail,
    }), "utf8").digest("hex");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        "supplier-onboarding:" + input.applicantUserId + ":" + input.idempotencyKey,
      ]);
      const existing = await client.query<Row>(
        `SELECT * FROM buildverse_supplier_onboarding_applications
          WHERE applicant_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,
        [input.applicantUserId,input.idempotencyKey],
      );
      if (existing.rows[0]) {
        if (String(existing.rows[0].payload_sha256).trim() !== payloadHash) {
          throw new Error("Supplier application idempotency key was reused with a different payload");
        }
        await client.query("COMMIT");
        return { application: fromRow(existing.rows[0]), replayed: true };
      }
      const inserted = await client.query<Row>(
        `INSERT INTO buildverse_supplier_onboarding_applications
          (application_id,applicant_user_id,legal_name,registration_number,country_code,website,
           contact_email,status,submitted_at,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,$4,$5,$6,$7,'submitted',$8,$9,$10)
         RETURNING *`,
        [input.applicationId,input.applicantUserId,input.legalName,input.registrationNumber,
          input.countryCode,input.website,input.contactEmail,input.submittedAt,input.idempotencyKey,payloadHash],
      );
      const auditIdempotencyKey = "submit:" + createHash("sha256").update(input.idempotencyKey).digest("hex");
      await client.query(
        `INSERT INTO buildverse_supplier_onboarding_audit_events
          (application_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,'application.submitted',$3::jsonb,$4,$5)`,
        [input.applicationId,input.applicantUserId,JSON.stringify({
          countryCode: input.countryCode, registrationNumber: input.registrationNumber,
        }),auditIdempotencyKey,payloadHash],
      );
      await client.query("COMMIT");
      return { application: fromRow(inserted.rows[0]), replayed: false };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new Error("Supplier application already exists or conflicts with an active application");
      }
      throw error;
    } finally { client.release(); }
  }


  async review(input: SupplierOnboardingReviewInput): Promise<SupplierOnboardingReviewResult> {
    if (!input.applicationId.trim() || !input.reviewerUserId.trim() || !input.idempotencyKey.trim() ||
        input.idempotencyKey.length > 128 || !/^[a-f0-9]{64}$/.test(input.payloadSha256) ||
        !input.reason.trim() || input.reason.trim().length > 2000) throw new Error("Supplier application review input is invalid");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["supplier-review:"+input.reviewerUserId+":"+input.idempotencyKey]);
      const auditIdempotencyKey = "review:" + createHash("sha256").update(input.idempotencyKey).digest("hex");
      const replay=await client.query<Row>(`SELECT application_id,payload_sha256 FROM buildverse_supplier_onboarding_audit_events WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE`,[input.reviewerUserId,auditIdempotencyKey]);
      if(replay.rows[0]){
        if(String(replay.rows[0].application_id)!==input.applicationId||String(replay.rows[0].payload_sha256).trim()!==input.payloadSha256)throw new Error("Supplier review idempotency key was reused with a different payload");
        const existing=await client.query<Row>("SELECT * FROM buildverse_supplier_onboarding_applications WHERE application_id=$1",[input.applicationId]);
        if(!existing.rows[0])throw new Error("Supplier application review target was not found");
        await client.query("COMMIT");return{application:fromRow(existing.rows[0]) as SupplierOnboardingReviewResult["application"],replayed:true};
      }
      const selected=await client.query<Row>("SELECT * FROM buildverse_supplier_onboarding_applications WHERE application_id=$1 FOR UPDATE",[input.applicationId]);
      const app=selected.rows[0];if(!app)throw new Error("Supplier application review target was not found");
      if(String(app.applicant_user_id)===input.reviewerUserId)throw new Error("Supplier applicant cannot review their own application");
      if(!["submitted","under_review"].includes(String(app.status)))throw new Error("Supplier application review conflict: application is no longer reviewable");
      let supplierId:string|null=null;
      if(input.decision==="approve"){
        supplierId=input.supplierId;
        await client.query(`INSERT INTO buildverse_market_suppliers(id,legal_name,display_name,country_code,website,verification_status,registration_number) VALUES($1,$2,$2,$3,$4,'pending',$5)`,[supplierId,app.legal_name,app.country_code,app.website,app.registration_number]);
        await client.query(`INSERT INTO buildverse_supplier_organization_memberships(supplier_id,user_id,role,status,granted_by) VALUES($1,$2,'owner','pending_verification',$3)`,[supplierId,app.applicant_user_id,input.reviewerUserId]);
      }
      const status=input.decision==="approve"?"approved":"rejected";
      const updated=await client.query<Row>(`UPDATE buildverse_supplier_onboarding_applications SET status=$2,supplier_id=$3,reviewed_at=$4,reviewed_by=$5,review_reason=$6 WHERE application_id=$1 RETURNING *`,[input.applicationId,status,supplierId,input.reviewedAt,input.reviewerUserId,input.reason.trim()]);
      const action=input.decision==="approve"?"application.approved":"application.rejected";
      await client.query(`INSERT INTO buildverse_supplier_onboarding_audit_events(application_id,actor_user_id,action,details,idempotency_key,payload_sha256) VALUES($1,$2,$3,$4::jsonb,$5,$6)`,[input.applicationId,input.reviewerUserId,action,JSON.stringify({decision:input.decision,reason:input.reason.trim(),supplierId,supplierVerificationStatus:supplierId?"pending":null,initialMembershipRole:supplierId?"owner":null}),auditIdempotencyKey,input.payloadSha256]);
      await client.query("COMMIT");return{application:fromRow(updated.rows[0]) as SupplierOnboardingReviewResult["application"],replayed:false};
    }catch(error){try{await client.query("ROLLBACK");}catch{/* preserve original */}if(error&&typeof error==="object"&&"code" in error&&error.code==="23505")throw new Error("Supplier application review conflict: legal identity or ownership already exists");throw error;}
    finally{client.release();}
  }

  async listOwn(applicantUserId: string): Promise<SupplierOnboardingApplication[]> {
    if (!applicantUserId.trim()) throw new Error("Applicant identity is required");
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        `SELECT application_id,legal_name,registration_number,country_code,website,contact_email,
                status,submitted_at,reviewed_at,review_reason,supplier_id
           FROM buildverse_supplier_onboarding_applications
          WHERE applicant_user_id=$1
          ORDER BY submitted_at DESC,application_id DESC`,
        [applicantUserId],
      );
      return result.rows.map(fromRow);
    } finally {
      client.release();
    }
  }
}
