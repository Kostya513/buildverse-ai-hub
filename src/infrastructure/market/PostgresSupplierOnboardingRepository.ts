import { createHash } from "node:crypto";
import type {
  SupplierOnboardingApplication, SupplierOnboardingApplicationInput,
  SupplierOnboardingRepository, SupplierOnboardingSubmissionResult,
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
});

/** Persists untrusted supplier applications; this repository cannot approve or provision suppliers. */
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
      await client.query(
        `INSERT INTO buildverse_supplier_onboarding_audit_events
          (application_id,actor_user_id,action,details)
         VALUES($1,$2,'application.submitted',$3::jsonb)`,
        [input.applicationId,input.applicantUserId,JSON.stringify({
          countryCode: input.countryCode, registrationNumber: input.registrationNumber,
        })],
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

  async listOwn(applicantUserId: string): Promise<SupplierOnboardingApplication[]> {
    if (!applicantUserId.trim()) throw new Error("Applicant identity is required");
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        `SELECT application_id,legal_name,registration_number,country_code,website,contact_email,
                status,submitted_at,reviewed_at,review_reason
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
