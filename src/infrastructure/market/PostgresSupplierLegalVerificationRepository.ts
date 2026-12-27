import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { SupplierLegalIdentity, SupplierLegalVerificationRepository, SupplierLegalVerificationResult } from "@/application/ports/SupplierLegalVerification";
type Row = Record<string, unknown>;
const identityFromRow = (row: Row): SupplierLegalIdentity => ({
  supplierId: String(row.id), countryCode: String(row.country_code).trim(),
  legalName: String(row.legal_name), registrationNumber: String(row.registration_number),
});
export class PostgresSupplierLegalVerificationRepository implements SupplierLegalVerificationRepository {
  constructor(private readonly pool: BimSqlPool) {}
  async getIdentity(supplierId: string): Promise<SupplierLegalIdentity | null> {
    const client = await this.pool.connect();
    try {
      const result = await client.query<Row>(
        "SELECT id,country_code,legal_name,registration_number FROM buildverse_market_suppliers WHERE id=$1",
        [supplierId],
      );
      return result.rows[0] ? identityFromRow(result.rows[0]) : null;
    } finally { client.release(); }
  }
  async findByIdempotency(input: {
    actorUserId: string; supplierId: string; idempotencyKey: string; payloadSha256: string;
  }): Promise<{ verificationId: string; result: SupplierLegalVerificationResult["result"] } | null> {
    const client = await this.pool.connect();
    try {
      const replay = await client.query<Row>(
        `SELECT a.verification_id,a.details,v.result
           FROM buildverse_supplier_legal_verification_audit_events a
           JOIN buildverse_supplier_legal_verifications v ON v.verification_id=a.verification_id
          WHERE a.actor_user_id=$1 AND a.idempotency_key=$2
          LIMIT 1`,
        [input.actorUserId,input.idempotencyKey],
      );
      if (!replay.rows[0]) return null;
      const details = replay.rows[0].details as Record<string, unknown>;
      if (String(details.payloadSha256 ?? "") !== input.payloadSha256 ||
          String(details.supplierId ?? "") !== input.supplierId) {
        throw new Error("Supplier legal verification idempotency conflict");
      }
      return {
        verificationId: String(replay.rows[0].verification_id),
        result: String(replay.rows[0].result) as SupplierLegalVerificationResult["result"],
      };
    } finally { client.release(); }
  }
  async revoke(input: { supplierId: string; verificationId: string; actorUserId: string; reason: string; idempotencyKey: string; payloadSha256: string; revokedAt: string }): Promise<{ verificationId: string; revoked: true; replayed: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const replay = await client.query<Row>(
        `SELECT verification_id,supplier_id,payload_sha256 FROM buildverse_supplier_legal_verification_audit_events WHERE actor_user_id=$1 AND idempotency_key=$2 AND action='supplier.legal_verification_revoked' FOR UPDATE`,
        [input.actorUserId,input.idempotencyKey],
      );
      if (replay.rows[0]) {
        const details = replay.rows[0].details as Record<string, unknown>;
        if (String(replay.rows[0].supplier_id)!==input.supplierId || String(replay.rows[0].verification_id)!==input.verificationId || String(replay.rows[0].payload_sha256??"").trim()!==input.payloadSha256) throw new Error("Supplier legal verification revocation idempotency conflict");
        await client.query("COMMIT");
        return {verificationId:input.verificationId,revoked:true,replayed:true};
      }
      const supplier=await client.query<Row>("SELECT id,legal_verification_id FROM buildverse_market_suppliers WHERE id=$1 FOR UPDATE",[input.supplierId]);
      if(!supplier.rows[0])throw new Error("Supplier not found");
      const evidence=await client.query<Row>("SELECT supplier_id,result,revoked_at FROM buildverse_supplier_legal_verifications WHERE verification_id=$1 FOR UPDATE",[input.verificationId]);
      if(!evidence.rows[0]||String(evidence.rows[0].supplier_id)!==input.supplierId)throw new Error("Supplier legal verification evidence not found");
      if(String(evidence.rows[0].result)!=="verified")throw new Error("Only verified supplier legal evidence can be revoked");
      if(evidence.rows[0].revoked_at)throw new Error("Supplier legal verification already revoked");
      if(String(supplier.rows[0].legal_verification_id??"")===input.verificationId) {
        await client.query(`UPDATE buildverse_market_suppliers SET verification_status='pending',legal_verification_id=NULL,legal_verification_result=NULL,legal_verification_source=NULL,legal_verification_checked_at=NULL,legal_verification_valid_until=NULL,updated_at=now() WHERE id=$1`,[input.supplierId]);
      }
      await client.query("UPDATE buildverse_supplier_legal_verifications SET revoked_at=$2 WHERE verification_id=$1 AND revoked_at IS NULL",[input.verificationId,input.revokedAt]);
      await client.query(`INSERT INTO buildverse_supplier_legal_verification_audit_events (supplier_id,verification_id,actor_user_id,action,details,idempotency_key,payload_sha256) VALUES($1,$2,$3,'supplier.legal_verification_revoked',$4::jsonb,$5,$6)`,[input.supplierId,input.verificationId,input.actorUserId,JSON.stringify({reason:input.reason,revokedAt:input.revokedAt,payloadSha256:input.payloadSha256}),input.idempotencyKey,input.payloadSha256]);
      await client.query("COMMIT");
      return {verificationId:input.verificationId,revoked:true,replayed:false};
    } catch(error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if(error&&typeof error==="object"&&"code" in error&&error.code==="23505")throw new Error("Supplier legal verification revocation conflict");
      throw error;
    } finally { client.release(); }
  }
  async record(input: SupplierLegalVerificationResult & {
    supplierId: string; expectedIdentity: SupplierLegalIdentity; actorUserId: string;
    verificationId: string; idempotencyKey: string; payloadSha256: string;
  }): Promise<{ verificationId: string; result: SupplierLegalVerificationResult["result"]; replayed: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const replay = await client.query<Row>(
        "SELECT verification_id,supplier_id,payload_sha256 FROM buildverse_supplier_legal_verification_audit_events WHERE actor_user_id=$1 AND idempotency_key=$2 AND action='supplier.legal_verification_recorded' FOR UPDATE",
        [input.actorUserId,input.idempotencyKey],
      );
      if (replay.rows[0]) {
        const details = replay.rows[0].details as Record<string, unknown>;
        if (String(replay.rows[0].supplier_id ?? "") !== input.supplierId || String(replay.rows[0].payload_sha256 ?? "").trim() !== input.payloadSha256) {
          throw new Error("Supplier legal verification idempotency conflict");
        }
        const existing = await client.query<Row>(
          "SELECT result FROM buildverse_supplier_legal_verifications WHERE verification_id=$1",
          [String(replay.rows[0].verification_id)],
        );
        if (!existing.rows[0]) throw new Error("Supplier legal verification replay evidence is missing");
        await client.query("COMMIT");
        return { verificationId: String(replay.rows[0].verification_id), result: String(existing.rows[0].result) as SupplierLegalVerificationResult["result"], replayed: true };
      }
      const selected = await client.query<Row>(
        "SELECT id,country_code,legal_name,registration_number FROM buildverse_market_suppliers WHERE id=$1 FOR UPDATE",
        [input.supplierId],
      );
      if (!selected.rows[0]) throw new Error("Supplier not found");
      const current = identityFromRow(selected.rows[0]);
      if (current.countryCode !== input.expectedIdentity.countryCode ||
          current.legalName !== input.expectedIdentity.legalName ||
          current.registrationNumber !== input.expectedIdentity.registrationNumber) {
        throw new Error("Supplier legal identity changed during verification");
      }
      const checkedAt = new Date(input.checkedAt), validUntil = new Date(input.validUntil);
      if (!Number.isFinite(checkedAt.getTime()) || !Number.isFinite(validUntil.getTime()) || validUntil <= checkedAt) {
        throw new Error("Supplier legal verification validity interval is invalid");
      }
      await client.query(
        `INSERT INTO buildverse_supplier_legal_verifications
          (verification_id,supplier_id,country_code,legal_name_checked,registration_number_checked,
           source_system,source_record_reference,verification_method,result,evidence_reference,
           evidence_sha256,verified_by_system,checked_at,valid_until)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [input.verificationId,input.supplierId,input.expectedIdentity.countryCode,input.expectedIdentity.legalName,
         input.expectedIdentity.registrationNumber,input.sourceSystem,input.sourceRecordReference,
         input.verificationMethod,input.result,input.evidenceReference,input.evidenceSha256,
         input.verifiedBySystem,checkedAt.toISOString(),validUntil.toISOString()],
      );
      if (input.result === "verified" && validUntil > new Date()) {
        await client.query(
          `UPDATE buildverse_market_suppliers SET verification_status='verified',
             legal_verification_id=$2,legal_verification_result='verified',legal_verification_source=$3,
             legal_verification_checked_at=$4,legal_verification_valid_until=$5,updated_at=now()
           WHERE id=$1`,
          [input.supplierId,input.verificationId,input.sourceSystem,checkedAt.toISOString(),validUntil.toISOString()],
        );
      } else {
        await client.query(
          `UPDATE buildverse_market_suppliers SET verification_status='pending',
             legal_verification_id=NULL,legal_verification_result=NULL,legal_verification_source=NULL,
             legal_verification_checked_at=NULL,legal_verification_valid_until=NULL,updated_at=now()
           WHERE id=$1`,[input.supplierId],
        );
      }
      await client.query(
        `INSERT INTO buildverse_supplier_legal_verification_audit_events
          (supplier_id,verification_id,actor_user_id,action,details,idempotency_key,payload_sha256)
         VALUES($1,$2,$3,'supplier.legal_verification_recorded',$4::jsonb,$5,$6)`,
        [input.supplierId,input.verificationId,input.actorUserId,
         JSON.stringify({result:input.result,sourceSystem:input.sourceSystem,checkedAt:input.checkedAt,
           validUntil:input.validUntil,payloadSha256:input.payloadSha256,supplierId:input.supplierId}),
         input.idempotencyKey,input.payloadSha256],
      );
      await client.query("COMMIT");
      return { verificationId: input.verificationId, result: input.result, replayed: false };
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original */ }
      if (error && typeof error === "object" && "code" in error && error.code === "23505") {
        throw new Error("Supplier legal verification idempotency conflict");
      }
      throw error;
    } finally { client.release(); }
  }
}
