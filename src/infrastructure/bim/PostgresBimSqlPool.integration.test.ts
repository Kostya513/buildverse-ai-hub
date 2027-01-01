import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "./PostgresBimRevisionRepository";
import { PostgresBimRevisionRepository } from "./PostgresBimRevisionRepository";
import { PostgresBimSqlPool } from "./PostgresBimSqlPool";
import { PostgresProjectRepository } from "@/infrastructure/server/PostgresProjectRepository";
import { PostgresBimRevisionAccessControl } from "@/infrastructure/server/bim/PostgresBimAccessControl";
import { PostgresProjectMembershipService } from "@/infrastructure/server/bim/PostgresProjectMembershipService";
import { PostgresBimSessionService } from "@/infrastructure/server/bim/PostgresBimSessionService";
import { runPostgresMigrations, type PostgresMigration } from "@/infrastructure/server/PostgresMigrationRunner";
import { PostgresProcurementDispatchRepository, PostgresProcurementDispatchWorkerRepository, PostgresSupplierDeliveryRouteRepository } from "@/infrastructure/market/PostgresProcurementDispatchRepository";
import { PostgresProcurementDispatchResolutionRepository } from "@/infrastructure/market/PostgresProcurementDispatchResolutionRepository";
import { PostgresSupplierQuoteRepository } from "@/infrastructure/market/PostgresSupplierQuoteRepository";
import { PostgresPurchaseOrderRepository } from "@/infrastructure/market/PostgresPurchaseOrderRepository";
import { PostgresPurchaseOrderDispatchRepository } from "@/infrastructure/market/PostgresPurchaseOrderDispatchRepository";
import { PostgresPurchaseOrderDispatchWorkerRepository } from "@/infrastructure/market/PostgresPurchaseOrderDispatchWorkerRepository";
import { PostgresCommercialContractRepository } from "@/infrastructure/market/PostgresCommercialContractRepository";
import { PostgresSupplierOnboardingRepository } from "@/infrastructure/market/PostgresSupplierOnboardingRepository";
import { PostgresSupplierLegalVerificationRepository } from "@/infrastructure/market/PostgresSupplierLegalVerificationRepository";
import { PostgresSupplierRepresentativeAuthorityRepository } from "@/infrastructure/market/PostgresSupplierRepresentativeAuthorityRepository";
import { PostgresSupplierCatalogueRepository } from "@/infrastructure/market/PostgresSupplierCatalogueRepository";
import { PostgresSupplierOfferRepository } from "@/infrastructure/market/PostgresSupplierOfferRepository";
import { PostgresBuyerLegalProfileRepository } from "@/infrastructure/market/PostgresBuyerLegalProfileRepository";
import { readBuyerVerificationReconciliationQueueHealth } from "@/infrastructure/market/BuyerVerificationReconciliationQueueHealth";
import { PostgresBuyerVerificationAlertOutboxRepository } from "@/infrastructure/market/PostgresBuyerVerificationAlertOutboxRepository";
import { recordSupplierQuote } from "@/application/use-cases/RecordSupplierQuote";

const connectionString = process.env.BUILDVERSE_TEST_DATABASE_URL;
const enabled = Boolean(connectionString);
const pool = enabled
  ? new PostgresBimSqlPool({ connectionString: connectionString!, ssl: false, maxConnections: 3 })
  : null;

const loadMigrations = async (): Promise<PostgresMigration[]> => {
  const files = [
    "20261219_001_bim_revision_storage.sql",
    "20261219_002_bim_access_control.sql",
    "20261219_003_bim_account_security.sql",
    "20261219_004_bim_membership_audit.sql",
    "20261219_005_project_workspace.sql",
    "20261220_006_revoke_sessions_on_account_security_change.sql",
    "20261220_007_market_catalogue.sql",
    "20261220_008_market_offer_publication_integrity.sql",
    "20261220_009_market_provenance_and_revocation.sql",
    "20261220_010_market_certificate_integrity.sql",
    "20261220_011_market_supplier_offer_revocation.sql",
    "20261220_012_bim_market_decision_persistence.sql",
    "20261221_013_market_requirement_review.sql",
    "20261222_014_procurement_dispatch_outbox.sql",
    "20261225_016_procurement_dispatch_delivery_unknown.sql",
    "20261225_017_procurement_dispatch_two_person_resolution.sql",
    "20261225_018_supplier_quote_intake.sql",
    "20261226_019_purchase_order_approval.sql",
    "20261226_020_purchase_order_dispatch_outbox.sql",
    "20261226_021_purchase_order_receipt_verification.sql",
    "20261226_022_supplier_route_provider_identity.sql",
    "20261226_023_supplier_onboarding_and_route_identity_evidence.sql",
    "20261226_024_supplier_onboarding_integrity_hardening.sql",
    "20261226_025_supplier_onboarding_submission_audit.sql",
    "20261226_026_unify_supplier_membership_authority.sql",
    "20261226_027_supplier_onboarding_trusted_review.sql",
    "20261226_028_supplier_legal_verification_evidence.sql",
    "20261227_029_supplier_legal_verification_revocation.sql",
    "20261227_030_supplier_membership_pending_verification.sql",
    "20261227_031_supplier_representative_identity_and_authority.sql",
    "20261227_032_supplier_representative_authority_validity_index.sql",
    "20261227_033_supplier_representative_authority_two_person_approval.sql",
    "20261227_034_supplier_authority_approval_subject_binding.sql",
    "20261228_035_supplier_catalogue_entries.sql",
    "20261228_036_supplier_catalogue_audit.sql",
    "20261228_037_supplier_catalogue_update_audit.sql",
    "20261228_038_supplier_catalogue_publish_audit.sql",
    "20261228_039_supplier_offer_draft_audit.sql",
    "20261228_040_supplier_offer_confirmation_evidence.sql",
    "20261228_041_supplier_offer_publication.sql",
    "20261228_042_supplier_offer_withdrawal_audit.sql",
    "20261228_043_supplier_offer_revision_lineage.sql",
    "20261228_044_supplier_offer_revision_linear_chain.sql",
    "20261228_045_supplier_offer_revision_audit.sql",
    "20261229_046_commercial_contract_records.sql",
    "20261230_047_supplier_contract_signing_authority.sql",
    "20261230_048_buyer_legal_profiles.sql",
    "20261230_049_buyer_legal_verification_attempts.sql",
    "20261230_050_buyer_verification_attempt_scope_fk.sql",
    "20261230_051_buyer_verification_two_person_reviews.sql",
    "20261230_052_buyer_verification_review_audit_and_scope.sql",
    "20261230_053_buyer_verification_provider_event_inbox.sql",
    "20261231_054_buyer_verification_provider_reconciliation.sql",
    "20261231_055_buyer_verification_review_evidence_digest.sql",
    "20261231_056_buyer_verification_reconciliation_queue.sql",
    "20270101_057_buyer_verification_alert_delivery_outbox.sql",
  ];
  return Promise.all(files.map(async (file) => ({
    id: file.replace(/\.sql$/, ""),
    sql: await readFile(resolve(process.cwd(), "db/migrations", file), "utf8"),
  })));
};

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const cleanupLegallyVerifiedSupplier = async (supplierId: string): Promise<void> => {
  await pool!.query(
    `UPDATE buildverse_market_suppliers
        SET verification_status='pending',legal_verification_id=NULL,
            legal_verification_result=NULL,legal_verification_source=NULL,
            legal_verification_checked_at=NULL,legal_verification_valid_until=NULL
      WHERE id=$1`,
    [supplierId],
  );
  await pool!.query("DELETE FROM buildverse_supplier_legal_verifications WHERE supplier_id=$1",[supplierId]);
  await pool!.query("DELETE FROM buildverse_market_suppliers WHERE id=$1",[supplierId]);
};

const insertLegallyVerifiedSupplier = async (input: {
  supplierId: string; legalName: string; displayName: string; countryCode: string;
  registrationNumber: string; evidenceReference: string; verifiedAt: string;
}): Promise<void> => {
  const verificationId = `legal-verification-${input.supplierId}`;
  const checkedAt = new Date(input.verifiedAt);
  const validUntil = new Date(checkedAt.getTime() + 86_400_000);
  await pool!.query(
    `INSERT INTO buildverse_market_suppliers
      (id,legal_name,display_name,country_code,verification_status,verification_evidence_reference,verified_at)
     VALUES($1,$2,$3,$4,'pending',$5,$6)`,
    [input.supplierId,input.legalName,input.displayName,input.countryCode,input.evidenceReference,input.verifiedAt],
  );
  await pool!.query(
    `INSERT INTO buildverse_supplier_legal_verifications
      (verification_id,supplier_id,country_code,legal_name_checked,registration_number_checked,
       source_system,source_record_reference,verification_method,result,evidence_reference,
       evidence_sha256,verified_by_system,checked_at,valid_until)
     VALUES($1,$2,$3,$4,$5,'integration-authoritative-registry',$6,'integration-registry-record','verified',
       $7,$8,'integration-test-verifier',$9,$10)`,
    [verificationId,input.supplierId,input.countryCode,input.legalName,input.registrationNumber,
      `registry-record:${input.registrationNumber}`,input.evidenceReference,
      sha256(new TextEncoder().encode(input.evidenceReference)),checkedAt,validUntil],
  );
  await pool!.query(
    `UPDATE buildverse_market_suppliers
        SET verification_status='verified',legal_verification_id=$2,
            legal_verification_result='verified',legal_verification_source='integration-authoritative-registry',
            legal_verification_checked_at=$3,legal_verification_valid_until=$4
      WHERE id=$1`,
    [input.supplierId,verificationId,checkedAt,validUntil],
  );
};

describe.skipIf(!enabled)("PostgresBimSqlPool live PostgreSQL integration", () => {
  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!["127.0.0.1", "localhost", "::1", "postgres"].includes(url.hostname)) {
      throw new Error("BUILDVERSE_TEST_DATABASE_URL must target the isolated local CI PostgreSQL service");
    }
    await runPostgresMigrations(pool!, await loadMigrations());
  });

  afterAll(async () => {
    await pool?.close();
  });

  it("reads reconciliation queue health from live PostgreSQL without changing queue state", async () => {
    const now = new Date();
    const before = await pool!.query<{ state: string; count: string }>(
      "SELECT state, COUNT(*)::text AS count FROM buildverse_buyer_verification_reconciliation_jobs GROUP BY state",
    );
    const health = await readBuyerVerificationReconciliationQueueHealth(pool!, now);
    const after = await pool!.query<{ state: string; count: string }>(
      "SELECT state, COUNT(*)::text AS count FROM buildverse_buyer_verification_reconciliation_jobs GROUP BY state",
    );
    expect(after.rows).toEqual(before.rows);
    const counts = Object.fromEntries(after.rows.map((row) => [row.state, Number(row.count)]));
    expect(health.pending).toBe(counts.pending ?? 0);
    expect(health.leased).toBe(counts.leased ?? 0);
    expect(health.quarantined).toBe(counts.quarantined ?? 0);
    expect(health.completed).toBe(counts.completed ?? 0);
    expect(health.expiredLeases).toBeGreaterThanOrEqual(0);
    expect(health.retrying).toBeGreaterThanOrEqual(0);
    expect(health.observedAt).toBe(now.toISOString());
    if (health.pending === 0) expect(health.oldestPendingAt).toBeNull();
    else expect(health.oldestPendingAt).not.toBeNull();
  });

  it("persists alert transitions once and records lease-fenced delivery attempts", async () => {
    const suffix=randomUUID();
    const outbox=new PostgresBuyerVerificationAlertOutboxRepository(pool!);
    const occurredAt=new Date().toISOString();
    const first=await outbox.recordTransition({alertId:"alert-"+suffix,monitorKey:"integration-"+suffix,
      fingerprint:"critical-fingerprint",severity:"critical",eventCode:"queue_critical",
      payload:{status:"critical",signals:[{code:"expired_leases",observed:1,threshold:0}]},occurredAt});
    expect(first.recorded).toBe(true);
    const replay=await outbox.recordTransition({alertId:"alert-replay-"+suffix,monitorKey:"integration-"+suffix,
      fingerprint:"critical-fingerprint",severity:"critical",eventCode:"queue_critical",
      payload:{status:"critical"},occurredAt});
    expect(replay.recorded).toBe(false);
    const claimed=await outbox.claimDue({now:occurredAt,leaseToken:"lease-"+suffix,
      leaseExpiresAt:new Date(Date.parse(occurredAt)+30000).toISOString()});
    expect(claimed?.alertId).toBe("alert-"+suffix);
    const completed=await outbox.complete({alertId:"alert-"+suffix,leaseToken:"lease-"+suffix,
      attemptId:"attempt-"+suffix,channel:"integration",providerReference:"receipt-"+suffix,now:new Date().toISOString()});
    expect(completed).toBe(true);
    const attempts=await pool!.query("SELECT outcome,provider_reference FROM buildverse_buyer_verification_alert_delivery_attempts WHERE alert_id=$1",["alert-"+suffix]);
    expect(attempts.rows).toEqual([{outcome:"delivered",provider_reference:"receipt-"+suffix}]);
    const state=await pool!.query("SELECT state FROM buildverse_buyer_verification_alert_outbox WHERE alert_id=$1",["alert-"+suffix]);
    expect(state.rows[0]?.state).toBe("delivered");
  });

  it("applies all schema migrations and records immutable checksums", async () => {
    const result = await pool!.query<{ migration_id: string; checksum: string }>(
      "SELECT migration_id, checksum FROM buildverse_schema_migrations ORDER BY migration_id",
    );
    expect(result.rows.map((row) => row.migration_id)).toEqual([
      "20261219_001_bim_revision_storage",
      "20261219_002_bim_access_control",
      "20261219_003_bim_account_security",
      "20261219_004_bim_membership_audit",
      "20261219_005_project_workspace",
      "20261220_006_revoke_sessions_on_account_security_change",
      "20261220_007_market_catalogue",
      "20261220_008_market_offer_publication_integrity",
      "20261220_009_market_provenance_and_revocation",
      "20261220_010_market_certificate_integrity",
      "20261220_011_market_supplier_offer_revocation",
      "20261220_012_bim_market_decision_persistence",
      "20261221_013_market_requirement_review",
      "20261222_014_procurement_dispatch_outbox",
      "20261225_016_procurement_dispatch_delivery_unknown",
      "20261225_017_procurement_dispatch_two_person_resolution",
      "20261225_018_supplier_quote_intake",
      "20261226_019_purchase_order_approval",
      "20261226_020_purchase_order_dispatch_outbox",
    "20261226_021_purchase_order_receipt_verification",
    "20261226_022_supplier_route_provider_identity",
    "20261226_023_supplier_onboarding_and_route_identity_evidence",
      "20261226_024_supplier_onboarding_integrity_hardening",
      "20261226_025_supplier_onboarding_submission_audit",
      "20261226_026_unify_supplier_membership_authority",
      "20261226_027_supplier_onboarding_trusted_review",
      "20261226_028_supplier_legal_verification_evidence",
      "20261227_029_supplier_legal_verification_revocation",
      "20261227_030_supplier_membership_pending_verification",
      "20261227_031_supplier_representative_identity_and_authority",
      "20261227_032_supplier_representative_authority_validity_index",
      "20261227_033_supplier_representative_authority_two_person_approval",
      "20261227_034_supplier_authority_approval_subject_binding",
      "20261228_035_supplier_catalogue_entries",
      "20261228_036_supplier_catalogue_audit",
      "20261228_037_supplier_catalogue_update_audit",
      "20261228_038_supplier_catalogue_publish_audit",
      "20261228_039_supplier_offer_draft_audit",
      "20261228_040_supplier_offer_confirmation_evidence",
      "20261228_041_supplier_offer_publication",
      "20261228_042_supplier_offer_withdrawal_audit",
      "20261228_043_supplier_offer_revision_lineage",
      "20261228_044_supplier_offer_revision_linear_chain",
      "20261228_045_supplier_offer_revision_audit",
      "20261229_046_commercial_contract_records",
      "20261230_047_supplier_contract_signing_authority",
      "20261230_048_buyer_legal_profiles",
      "20261230_049_buyer_legal_verification_attempts",
      "20261230_050_buyer_verification_attempt_scope_fk",
      "20261230_051_buyer_verification_two_person_reviews",
      "20261230_052_buyer_verification_review_audit_and_scope",
      "20261230_053_buyer_verification_provider_event_inbox",
      "20261231_054_buyer_verification_provider_reconciliation",
      "20261231_055_buyer_verification_review_evidence_digest",
      "20261231_056_buyer_verification_reconciliation_queue",
      "20270101_057_buyer_verification_alert_delivery_outbox",
    ]);
    expect(result.rows.every((row) => /^[a-f0-9]{64}$/.test(row.checksum.trim()))).toBe(true);
    await expect(runPostgresMigrations(pool!, await loadMigrations())).resolves.toHaveLength(56);
  });



  it("enforces a single linear immutable supplier-offer revision chain", async () => {
    const suffix=randomUUID();
    const supplierId="offer-revision-supplier-"+suffix;
    const productId="offer-revision-product-"+suffix;
    const rootId="offer-revision-root-"+suffix;
    const firstRevisionId="offer-revision-first-"+suffix;
    const secondRevisionId="offer-revision-second-"+suffix;
    const branchId="offer-revision-branch-"+suffix;
    const insertOffer=async(input:{
      id:string;sourceReference:string;rootId?:string;parentId?:string;revisionNumber?:number;reason?:string;
    })=>pool!.query(
      `INSERT INTO buildverse_market_offers
        (id,supplier_id,product_id,source_type,source_reference,observed_at,price_minor,currency,
         unit,tax_included,availability,delivery_region,verification_status,publication_status,
         revision_root_offer_id,revision_of_offer_id,revision_number,revision_reason)
       VALUES($1,$2,$3,'manual_quote',$4,now(),10000,'EUR','piece',true,'in_stock','DE-Hessen',
         'unverified','draft',$5,$6,$7,$8)`,
      [input.id,supplierId,productId,input.sourceReference,input.rootId??null,input.parentId??null,
       input.revisionNumber??null,input.reason??null],
    );
    try {
      await pool!.query(
        "INSERT INTO buildverse_market_suppliers(id,legal_name,display_name,country_code,verification_status) VALUES($1,'Revision Supplier GmbH','Revision Supplier','DE','pending')",
        [supplierId],
      );
      await pool!.query(
        "INSERT INTO buildverse_market_products(id,manufacturer,name,category,declared_unit,publication_status) VALUES($1,'Revision Manufacturer','Revision Product','materials','piece','published')",
        [productId],
      );
      await insertOffer({id:rootId,sourceReference:"revision-root:"+suffix});
      await pool!.query("UPDATE buildverse_market_offers SET publication_status='withdrawn' WHERE id=$1",[rootId]);
      await insertOffer({
        id:firstRevisionId,sourceReference:"revision-first:"+suffix,rootId,parentId:rootId,
        revisionNumber:2,reason:"Updated supplier price",
      });
      await pool!.query("UPDATE buildverse_market_offers SET publication_status='withdrawn' WHERE id=$1",[firstRevisionId]);
      await insertOffer({
        id:secondRevisionId,sourceReference:"revision-second:"+suffix,rootId,parentId:firstRevisionId,
        revisionNumber:3,reason:"Updated delivery terms",
      });
      await expect(insertOffer({
        id:branchId,sourceReference:"revision-branch:"+suffix,rootId,parentId:rootId,
        revisionNumber:2,reason:"Attempted competing branch",
      })).rejects.toThrow();
      const lineage=await pool!.query<{
        id:string;revision_root_offer_id:string;revision_of_offer_id:string|null;revision_number:number;
      }>(
        "SELECT id,revision_root_offer_id,revision_of_offer_id,revision_number FROM buildverse_market_offers WHERE supplier_id=$1 ORDER BY revision_number",
        [supplierId],
      );
      expect(lineage.rows).toEqual([
        {id:rootId,revision_root_offer_id:rootId,revision_of_offer_id:null,revision_number:1},
        {id:firstRevisionId,revision_root_offer_id:rootId,revision_of_offer_id:rootId,revision_number:2},
        {id:secondRevisionId,revision_root_offer_id:rootId,revision_of_offer_id:firstRevisionId,revision_number:3},
      ]);
      await expect(pool!.query(
        "UPDATE buildverse_market_offers SET revision_of_offer_id=$2 WHERE id=$1",[secondRevisionId,rootId],
      )).rejects.toThrow("lineage is immutable");
    } finally {
      await pool!.query("DELETE FROM buildverse_market_offers WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_market_products WHERE id=$1",[productId]);
      await pool!.query("DELETE FROM buildverse_market_suppliers WHERE id=$1",[supplierId]);
    }
  });

  it("requires exact independent legal evidence before a supplier can be marked verified", async () => {
    const suffix=randomUUID(),supplierId="legal-evidence-supplier-"+suffix;
    try {
      await pool!.query(
        `INSERT INTO buildverse_market_suppliers
          (id,legal_name,display_name,country_code,verification_status,verification_evidence_reference,verified_at)
         VALUES($1,'Evidence Supplier GmbH','Evidence Supplier','DE','pending','evidence://record/123',now())`,[supplierId],
      );
      await expect(pool!.query(
        "UPDATE buildverse_market_suppliers SET verification_status='verified' WHERE id=$1",[supplierId],
      )).rejects.toThrow();
      const verificationId="legal-verification-"+suffix,checkedAt=new Date(),validUntil=new Date(checkedAt.getTime()+86400000);
      await pool!.query(
        `INSERT INTO buildverse_supplier_legal_verifications
          (verification_id,supplier_id,country_code,legal_name_checked,registration_number_checked,
           source_system,source_record_reference,verification_method,result,evidence_reference,
           evidence_sha256,verified_by_system,checked_at,valid_until)
         VALUES($1,$2,'DE','Evidence Supplier GmbH',$3,'authoritative-registry',
           'registry-record-123','registry-api-v1','verified','evidence://record/123',$4,
           'deployment-registry-verifier', $5,$6)`,
        [verificationId,supplierId,"HRB-123456","a".repeat(64),checkedAt,validUntil],
      );
      await pool!.query(
        `UPDATE buildverse_market_suppliers
            SET verification_status='verified',legal_verification_id=$2,
                legal_verification_result='verified',legal_verification_source='authoritative-registry',
                legal_verification_checked_at=$3,legal_verification_valid_until=$4
          WHERE id=$1`,[supplierId,verificationId,checkedAt,validUntil],
      );
      const saved=await pool!.query<{verification_status:string;legal_verification_id:string}>(
        "SELECT verification_status,legal_verification_id FROM buildverse_market_suppliers WHERE id=$1",[supplierId],
      );
      expect(saved.rows[0]).toEqual({verification_status:"verified",legal_verification_id:verificationId});
    } finally {
      await cleanupLegallyVerifiedSupplier(supplierId);
    }
  });

  it("binds supplier representative authority to the exact verified account and legal entity evidence", async () => {
    const suffix = randomUUID();
    const supplierId = `authority-supplier-${suffix}`;
    const otherSupplierId = `authority-other-supplier-${suffix}`;
    const userId = `authority-user-${suffix}`;
    const otherUserId = `authority-other-user-${suffix}`;
    const identityVerificationId = `identity-verification-${suffix}`;
    const unverifiedIdentityId = `identity-unverified-${suffix}`;
    const legalVerificationId = `legal-verification-${supplierId}`;
    const checkedAt = new Date();
    const identityValidUntil = new Date(checkedAt.getTime() + 2 * 86_400_000);
    const authorityValidUntil = new Date(checkedAt.getTime() + 86_400_000);
    const evidenceHash = "b".repeat(64);

    const insertAuthority = async (input: {
      authorityId: string;
      supplierId: string;
      representativeUserId: string;
      identityVerificationId: string;
      identityResult: string;
      identityCheckedAt: Date;
      identityValidUntil: Date;
      supplierLegalVerificationId: string;
      supplierLegalSourceSystem: string;
      supplierLegalCheckedAt: Date;
      supplierLegalValidUntil: Date;
      scope: string;
    }) => pool!.query(
      `INSERT INTO buildverse_supplier_representative_authorities
        (authority_id,supplier_id,representative_user_id,identity_verification_id,
         identity_result,identity_source_system,identity_checked_at,identity_valid_until,
         supplier_legal_verification_id,supplier_legal_result,supplier_legal_source_system,
         supplier_legal_checked_at,supplier_legal_valid_until,authority_scope,source_system,
         source_record_reference,instrument_type,evidence_reference,evidence_sha256,
         verification_method,result,verified_by_system,checked_at,effective_at,valid_until)
       VALUES($1,$2,$3,$4,$5,'independent-identity-source',$6,$7,$8,'verified',$9,$10,$11,
         $12,'independent-mandate-source',$13,'corporate-resolution',$14,$15,
         'registry-and-mandate-review','verified','integration-authority-verifier',$16,$16,$17)`,
      [
        input.authorityId,input.supplierId,input.representativeUserId,input.identityVerificationId,
        input.identityResult,input.identityCheckedAt,input.identityValidUntil,
        input.supplierLegalVerificationId,input.supplierLegalSourceSystem,
        input.supplierLegalCheckedAt,input.supplierLegalValidUntil,input.scope,
        `mandate-record:${input.authorityId}`,`evidence://mandate/${input.authorityId}`,
        evidenceHash,checkedAt,authorityValidUntil,
      ],
    );

    try {
      for (const [id,email] of [
        [userId,`${suffix}@authority-user.test`],
        [otherUserId,`${suffix}@authority-other-user.test`],
      ] as const) {
        await pool!.query(
          `INSERT INTO buildverse_account_credentials
            (user_id,email_normalized,password_hash,status) VALUES($1,$2,$3,'active')`,
          [id,email,"c".repeat(64)],
        );
      }
      await insertLegallyVerifiedSupplier({
        supplierId,legalName:"Authority Supplier GmbH",displayName:"Authority Supplier",
        countryCode:"DE",registrationNumber:`AUTH-${suffix}`,
        evidenceReference:`evidence://authority-supplier/${suffix}`,verifiedAt:checkedAt.toISOString(),
      });
      await insertLegallyVerifiedSupplier({
        supplierId:otherSupplierId,legalName:"Other Authority Supplier GmbH",displayName:"Other Authority Supplier",
        countryCode:"DE",registrationNumber:`OTHER-AUTH-${suffix}`,
        evidenceReference:`evidence://other-authority-supplier/${suffix}`,verifiedAt:checkedAt.toISOString(),
      });

      await pool!.query(
        `INSERT INTO buildverse_supplier_representative_identity_verifications
          (verification_id,user_id,source_system,source_record_reference,verification_method,
           result,evidence_reference,evidence_sha256,verified_by_system,checked_at,valid_until)
         VALUES($1,$2,'independent-identity-source',$3,'identity-provider-api','verified',
           $4,$5,'integration-identity-verifier',$6,$7)`,
        [identityVerificationId,userId,`identity-record:${suffix}`,`evidence://identity/${suffix}`,
          evidenceHash,checkedAt,identityValidUntil],
      );
      await pool!.query(
        `INSERT INTO buildverse_supplier_representative_identity_verifications
          (verification_id,user_id,source_system,source_record_reference,verification_method,
           result,evidence_reference,evidence_sha256,verified_by_system,checked_at,valid_until)
         VALUES($1,$2,'independent-identity-source',$3,'identity-provider-api','not_verified',
           $4,$5,'integration-identity-verifier',$6,$7)`,
        [unverifiedIdentityId,otherUserId,`identity-record-unverified:${suffix}`,
          `evidence://identity-unverified/${suffix}`,evidenceHash,checkedAt,identityValidUntil],
      );

      const legalEvidence = await pool!.query<{
        source_system: string; checked_at: Date | string; valid_until: Date | string;
      }>(
        `SELECT source_system,checked_at,valid_until
           FROM buildverse_supplier_legal_verifications WHERE verification_id=$1`,
        [legalVerificationId],
      );
      const legal = legalEvidence.rows[0];
      if (!legal) throw new Error("Supplier legal evidence fixture was not created");
      const legalCheckedAt = new Date(legal.checked_at);
      const legalValidUntil = new Date(legal.valid_until);
      const base = {
        supplierId,representativeUserId:userId,identityVerificationId,
        identityResult:"verified",identityCheckedAt:checkedAt,identityValidUntil,
        supplierLegalVerificationId:legalVerificationId,
        supplierLegalSourceSystem:legal.source_system,
        supplierLegalCheckedAt:legalCheckedAt,supplierLegalValidUntil:legalValidUntil,
        scope:"organization_admin",
      };

      await insertAuthority({...base,authorityId:`authority-valid-${suffix}`});
      const saved = await pool!.query<{authority_id:string;representative_user_id:string;authority_scope:string}>(
        `SELECT authority_id,representative_user_id,authority_scope
           FROM buildverse_supplier_representative_authorities WHERE authority_id=$1`,
        [`authority-valid-${suffix}`],
      );
      expect(saved.rows).toEqual([{
        authority_id:`authority-valid-${suffix}`,representative_user_id:userId,
        authority_scope:"organization_admin",
      }]);

      await expect(insertAuthority({
        ...base,authorityId:`authority-cross-user-${suffix}`,representativeUserId:otherUserId,
      })).rejects.toThrow();

      await expect(insertAuthority({
        ...base,authorityId:`authority-cross-supplier-${suffix}`,
        supplierId:otherSupplierId,
      })).rejects.toThrow();

      await expect(insertAuthority({
        ...base,authorityId:`authority-unverified-person-${suffix}`,
        representativeUserId:otherUserId,identityVerificationId:unverifiedIdentityId,
      })).rejects.toThrow();

      await expect(insertAuthority({
        ...base,authorityId:`authority-invalid-scope-${suffix}`,scope:"superuser",
      })).rejects.toThrow();
    } finally {
      await pool!.query(
        "DELETE FROM buildverse_supplier_representative_authority_audit_events WHERE supplier_id IN ($1,$2)",
        [supplierId,otherSupplierId],
      );
      await pool!.query(
        "DELETE FROM buildverse_supplier_representative_authorities WHERE supplier_id IN ($1,$2)",
        [supplierId,otherSupplierId],
      );
      await pool!.query(
        "DELETE FROM buildverse_supplier_representative_identity_verifications WHERE user_id IN ($1,$2)",
        [userId,otherUserId],
      );
      await cleanupLegallyVerifiedSupplier(supplierId);
      await cleanupLegallyVerifiedSupplier(otherSupplierId);
      await pool!.query(
        "DELETE FROM buildverse_account_credentials WHERE user_id IN ($1,$2)",
        [userId,otherUserId],
      );
    }
  });

  it("atomically revokes legal verification, clears supplier status, audits and prevents reuse", async () => {
    const suffix=randomUUID(),supplierId="legal-revoke-supplier-"+suffix,actorUserId="legal-revoke-actor-"+suffix;
    const verificationId="legal-verification-"+supplierId,repository=new PostgresSupplierLegalVerificationRepository(pool!);
    try {
      await pool!.query("INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status) VALUES($1,$2,$3,'active')",[actorUserId,suffix+"@legal-revoke.test","a".repeat(64)]);
      await insertLegallyVerifiedSupplier({supplierId,legalName:"Revocation Supplier GmbH",displayName:"Revocation Supplier",countryCode:"DE",registrationNumber:"REG-"+suffix,evidenceReference:"evidence://revocation/"+suffix,verifiedAt:new Date().toISOString()});
      const payloadSha256=createHash("sha256").update(JSON.stringify({supplierId,verificationId,reason:"Registry correction"})).digest("hex");
      const input={supplierId,verificationId,actorUserId,reason:"Registry correction",idempotencyKey:"revoke-"+suffix,payloadSha256,revokedAt:new Date(Date.now()+1000).toISOString()};
      const revoked=await repository.revoke(input);
      expect(revoked).toMatchObject({verificationId,revoked:true,replayed:false});
      const supplier=await pool!.query<{verification_status:string;legal_verification_id:string|null}>("SELECT verification_status,legal_verification_id FROM buildverse_market_suppliers WHERE id=$1",[supplierId]);
      expect(supplier.rows[0]).toEqual({verification_status:"pending",legal_verification_id:null});
      const evidence=await pool!.query<{revoked_at:Date|string|null}>("SELECT revoked_at FROM buildverse_supplier_legal_verifications WHERE verification_id=$1",[verificationId]);
      expect(evidence.rows[0]?.revoked_at).not.toBeNull();
      const replay=await repository.revoke(input);
      expect(replay.replayed).toBe(true);
      await expect(repository.revoke({...input,idempotencyKey:"second-"+suffix})).rejects.toThrow(/already revoked/i);
      const audit=await pool!.query<{action:string;actor_user_id:string}>("SELECT action,actor_user_id FROM buildverse_supplier_legal_verification_audit_events WHERE supplier_id=$1 AND verification_id=$2",[supplierId,verificationId]);
      expect(audit.rows).toEqual([{action:"supplier.legal_verification_revoked",actor_user_id:actorUserId}]);
    } finally {
      await pool!.query("DELETE FROM buildverse_supplier_legal_verification_audit_events WHERE supplier_id=$1",[supplierId]);
      await cleanupLegallyVerifiedSupplier(supplierId);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id=$1",[actorUserId]);
    }
  });

  it("persists supplier applications with server identity, idempotency and isolated audit", async () => {
    const suffix = randomUUID();
    const userId = `supplier-applicant-${suffix}`;
    const otherUserId = `supplier-other-${suffix}`;
    const repository = new PostgresSupplierOnboardingRepository(pool!);
    const input = {
      applicationId: `supplier-application-${suffix}`, applicantUserId: userId,
      idempotencyKey: `submit-${suffix}`, legalName: "Example Construction GmbH",
      registrationNumber: `HRB-${suffix}`, countryCode: "DE", website: "https://example.test",
      contactEmail: "procurement@example.test", submittedAt: new Date().toISOString(),
    };
    try {
      for (const [id,email] of [[userId,`${suffix}@supplier-applicant.test`],[otherUserId,`${suffix}@supplier-other.test`]] as const) {
        await pool!.query(
          `INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status)
           VALUES($1,$2,$3,'active')`,
          [id,email,"a".repeat(64)],
        );
      }
      const first = await repository.submit(input);
      expect(first.replayed).toBe(false);
      expect(first.application).toMatchObject({
        applicationId: input.applicationId, legalName: input.legalName,
        status: "submitted", reviewedAt: null, reviewReason: null,
      });
      const replay = await repository.submit({ ...input, applicationId: `different-${suffix}` });
      expect(replay.replayed).toBe(true);
      expect(replay.application.applicationId).toBe(input.applicationId);
      await expect(repository.submit({ ...input, legalName: "Different legal entity" }))
        .rejects.toThrow(/idempotency key was reused with a different payload/i);
      expect(await repository.listOwn(userId)).toHaveLength(1);
      expect(await repository.listOwn(otherUserId)).toHaveLength(0);
      const audit = await pool!.query<{ action: string; actor_user_id: string }>(
        "SELECT action,actor_user_id FROM buildverse_supplier_onboarding_audit_events WHERE application_id=$1",
        [input.applicationId],
      );
      expect(audit.rows).toEqual([{ action: "application.submitted", actor_user_id: userId }]);
    } finally {
      await pool!.query("DELETE FROM buildverse_supplier_onboarding_audit_events WHERE application_id=$1",[input.applicationId]);
      await pool!.query("DELETE FROM buildverse_supplier_onboarding_applications WHERE application_id=$1",[input.applicationId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id IN ($1,$2)",[userId,otherUserId]);
    }
  });

  it("atomically approves supplier applications but defers owner activation pending representative verification",async()=>{
    const suffix=randomUUID(),applicant="supplier-review-applicant-"+suffix,reviewer="supplier-reviewer-"+suffix,applicationId="supplier-review-application-"+suffix,registrationNumber="REG-"+suffix,reason="Legal documents reviewed by authorized onboarding staff.",repository=new PostgresSupplierOnboardingRepository(pool!);
    try{
      for(const [id,email] of [[applicant,suffix+"@applicant.test"],[reviewer,suffix+"@reviewer.test"]] as const)await pool!.query("INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status) VALUES($1,$2,$3,'active')",[id,email,"a".repeat(64)]);
      await repository.submit({applicationId,applicantUserId:applicant,idempotencyKey:"submit-"+suffix,legalName:"Reviewed Supplier GmbH",registrationNumber,countryCode:"DE",website:"https://supplier.example",contactEmail:"contact@supplier.example",submittedAt:new Date().toISOString()});
      const payloadSha256=createHash("sha256").update(JSON.stringify({applicationId,decision:"approve",reason})).digest("hex"),input={applicationId,reviewerUserId:reviewer,decision:"approve" as const,reason,idempotencyKey:"approve-"+suffix,payloadSha256,supplierId:"supplier-"+suffix,reviewedAt:new Date().toISOString()};
      const approved=await repository.review(input);expect(approved.replayed).toBe(false);expect(approved.application).toMatchObject({status:"approved",supplierId:input.supplierId,reviewReason:reason});
      const supplier=await pool!.query<{verification_status:string;registration_number:string}>("SELECT verification_status,registration_number FROM buildverse_market_suppliers WHERE id=$1",[input.supplierId]);expect(supplier.rows[0]).toEqual({verification_status:"pending",registration_number:registrationNumber});
      const membership=await pool!.query<{role:string;granted_by:string;status:string}>("SELECT role,granted_by,status FROM buildverse_supplier_organization_memberships WHERE supplier_id=$1 AND user_id=$2",[input.supplierId,applicant]);expect(membership.rows[0]).toEqual({role:"owner",granted_by:reviewer,status:"pending_verification"});
      expect((await repository.review(input)).replayed).toBe(true);
      const changed="Changed evidence";await expect(repository.review({...input,reason:changed,payloadSha256:createHash("sha256").update(JSON.stringify({applicationId,decision:"approve",reason:changed})).digest("hex")})).rejects.toThrow(/idempotency key was reused with a different payload/i);
      await expect(repository.review({...input,idempotencyKey:"second-"+suffix})).rejects.toThrow(/no longer reviewable/i);
      const audit=await pool!.query<{action:string;actor_user_id:string}>("SELECT action,actor_user_id FROM buildverse_supplier_onboarding_audit_events WHERE application_id=$1 ORDER BY event_id",[applicationId]);expect(audit.rows.map(x=>x.action)).toEqual(["application.submitted","application.approved"]);expect(audit.rows[1].actor_user_id).toBe(reviewer);
    }finally{
      await pool!.query("DELETE FROM buildverse_supplier_onboarding_audit_events WHERE application_id=$1",[applicationId]);await pool!.query("DELETE FROM buildverse_supplier_onboarding_applications WHERE application_id=$1",[applicationId]);await pool!.query("DELETE FROM buildverse_supplier_organization_memberships WHERE supplier_id=$1",["supplier-"+suffix]);await pool!.query("DELETE FROM buildverse_market_suppliers WHERE id=$1",["supplier-"+suffix]);await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id IN ($1,$2)",[applicant,reviewer]);
    }
  });

  it("permanently revokes sessions after account disablement, reactivation and password change", async () => {
    const suffix = randomUUID();
    const userId = `session-lifecycle-${suffix}`;
    const tokenHash = createHash("sha256").update(`session-${suffix}`).digest("hex");
    try {
      await pool!.query(
        `INSERT INTO buildverse_account_credentials
          (user_id, email_normalized, password_hash, status)
         VALUES ($1, $2, $3, 'active')`,
        [userId, `${suffix}@buildverse.session-lifecycle`, "e".repeat(64)],
      );
      await pool!.query(
        `INSERT INTO buildverse_auth_sessions
          (token_hash, user_id, csrf_token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        [tokenHash, userId, "f".repeat(64)],
      );
      await pool!.query(
        "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
        [userId],
      );
      const disabled = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [tokenHash],
      );
      expect(disabled.rows[0]?.revoked_at).not.toBeNull();

      await pool!.query(
        "UPDATE buildverse_account_credentials SET status = 'active', updated_at = now() WHERE user_id = $1",
        [userId],
      );
      const reactivated = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [tokenHash],
      );
      expect(reactivated.rows[0]?.revoked_at).not.toBeNull();

      const passwordChangeTokenHash = createHash("sha256").update(`password-change-session-${suffix}`).digest("hex");
      await pool!.query(
        `INSERT INTO buildverse_auth_sessions
          (token_hash, user_id, csrf_token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        [passwordChangeTokenHash, userId, "a".repeat(64)],
      );
      await pool!.query(
        "UPDATE buildverse_account_credentials SET password_hash = $2, updated_at = now() WHERE user_id = $1",
        [userId, "b".repeat(64)],
      );
      const passwordChanged = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [passwordChangeTokenHash],
      );
      expect(passwordChanged.rows[0]?.revoked_at).not.toBeNull();
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE token_hash = $1", [passwordChangeTokenHash]);
    } finally {
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE token_hash = $1", [tokenHash]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [userId]);
    }
  });

  it("rejects session issuance when the password changes after credential verification", async () => {
    const suffix = randomUUID();
    const userId = "stale-login-" + suffix;
    const oldPasswordHash = "c".repeat(64);
    const newPasswordHash = "d".repeat(64);
    try {
      await pool!.query(
        "INSERT INTO buildverse_account_credentials (user_id, email_normalized, password_hash, status) VALUES ($1, $2, $3, 'active')",
        [userId, suffix + "@buildverse.stale-login", oldPasswordHash],
      );
      // Credential verification accepted the old hash before this password update committed.
      await pool!.query(
        "UPDATE buildverse_account_credentials SET password_hash = $2, updated_at = now() WHERE user_id = $1",
        [userId, newPasswordHash],
      );
      const sessions = new PostgresBimSessionService({
        pool: pool!,
        digest: { digest: async (value) => createHash("sha256").update(value).digest("hex") },
      });
      await expect(sessions.issueForAuthenticatedUser(userId, oldPasswordHash))
        .rejects.toThrow("credentials changed during authentication");
      const persisted = await pool!.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM buildverse_auth_sessions WHERE user_id = $1",
        [userId],
      );
      expect(persisted.rows[0]?.count).toBe("0");
    } finally {
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE user_id = $1", [userId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [userId]);
    }
  });
  it("round-trips PostgreSQL BYTEA and JSONB through the real driver", async () => {
    const client = await pool!.connect();
    try {
      await client.query("CREATE TEMP TABLE buildverse_driver_probe (payload BYTEA NOT NULL, metadata JSONB NOT NULL) ON COMMIT PRESERVE ROWS");
      const bytes = Uint8Array.from([0, 1, 2, 127, 128, 255]);
      await client.query(
        "INSERT INTO buildverse_driver_probe (payload, metadata) VALUES ($1, $2::jsonb)",
        [bytes, JSON.stringify({ schema: "IFC4X3", verified: true })],
      );
      const result = await client.query<{ payload: Uint8Array; metadata: string }>(
        "SELECT payload, metadata FROM buildverse_driver_probe",
      );
      expect([...result.rows[0].payload]).toEqual([...bytes]);
      expect(JSON.parse(result.rows[0].metadata)).toEqual({ schema: "IFC4X3", verified: true });
    } finally {
      client.release();
    }
  });

  it("persists and reloads a complete BIM revision through the real PostgreSQL repository", async () => {
    const sourceBytes = new TextEncoder().encode("ISO-10303-21;\nEND-ISO-10303-21;");
    const checksum = sha256(sourceBytes);
    const revision: BimModelRevision = {
      id: "live-postgres-revision-1",
      modelId: "live-postgres-model-1",
      revisionNumber: 1,
      sourceDocumentId: "live-postgres-document-1",
      sourceDocumentRevisionId: "live-postgres-document-revision-1",
      sourceChecksum: checksum,
      ifcSchema: "IFC4",
      importer: "web-ifc",
      importerVersion: "0.0.81",
      status: "ready",
      elementCount: 1,
      validationIssues: [],
      createdAt: "2026-12-19T17:00:00.000Z",
      completedAt: "2026-12-19T17:00:00.000Z",
    };
    const geometry: IfcGeometryAsset[] = [{
      key: "live-postgres-revision-1:0A1_b2C3d4E5f6G7h8I9jK",
      globalId: "0A1_b2C3d4E5f6G7h8I9jK",
      pieces: [{
        geometryExpressId: 7,
        geometryType: 0,
        vertexData: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        indexData: new Uint32Array([0, 1, 2]),
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        color: { x: 0.5, y: 0.6, z: 0.7, w: 1 },
        hasColor: true,
      }],
    }];
    const accessControl = {
      assertCanWrite: async () => undefined,
      assertCanRead: async () => undefined,
      assertCanWriteWithinTransaction: async () => undefined,
      assertCanReadWithinTransaction: async () => undefined,
    };
    const repository = new PostgresBimRevisionRepository({
      pool: pool!,
      accessControl,
      checksum: async (bytes) => sha256(bytes),
    });
    const input = {
      ownerId: "live-postgres-owner",
      projectId: "live-postgres-project",
      modelId: revision.modelId,
      expectedCurrentRevisionId: null,
      idempotencyKey: "live-postgres-import-1",
      source: {
        fileName: "live-building.ifc",
        sizeBytes: sourceBytes.byteLength,
        lastModified: 1_797_700_000_000,
        checksum,
        bytes: sourceBytes,
      },
      revision,
      elements: [{
        modelRevisionId: revision.id,
        globalId: "0A1_b2C3d4E5f6G7h8I9jK",
        ifcType: "IfcWall",
        name: "Live PostgreSQL wall",
        description: null,
        propertySets: [{ name: "Pset_Test", properties: [{ name: "FireRating", value: "REI60" }] }],
        quantities: [],
        materialNames: ["Concrete"],
      }],
      geometryAssets: geometry,
    };

    const saved = await repository.commitImportedRevision(input);
    expect(saved.outcome).toBe("created");
    expect(saved.revision.id).toBe(revision.id);

    const reopened = await repository.getRevision(
      input.ownerId, input.projectId, input.modelId, revision.id,
    );
    expect(reopened).not.toBeNull();
    expect([...reopened!.source.bytes]).toEqual([...sourceBytes]);
    expect(reopened!.elements[0].name).toBe("Live PostgreSQL wall");
    expect(reopened!.elements[0].propertySets[0].properties[0].value).toBe("REI60");
    expect(reopened!.geometryAssets[0].pieces[0].vertexData).toBeInstanceOf(Float32Array);
    expect([...reopened!.geometryAssets[0].pieces[0].indexData]).toEqual([0, 1, 2]);

    const replay = await repository.commitImportedRevision(input);
    expect(replay.outcome).toBe("replayed");
    expect(replay.revision.id).toBe(revision.id);

    const audit = await pool!.query<{ event_type: string }>(
      "SELECT event_type FROM bim_audit_events WHERE owner_id = $1 AND project_id = $2 AND model_id = $3",
      [input.ownerId, input.projectId, input.modelId],
    );
    expect(audit.rows.map((row) => row.event_type)).toEqual(["bim.revision.committed"]);
  });

  it("persists projects and enforces active membership through the real PostgreSQL repository", async () => {
    const suffix = randomUUID();
    const ownerId = `project-integration-${suffix}`;
    const projectId = `project-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active')`,
      [ownerId, `${suffix}@buildverse.integration`, "a".repeat(64)],
    );
    const repository = new PostgresProjectRepository(pool!, () => projectId);
    try {
      const created = await repository.create({
        ownerId,
        name: "PostgreSQL integration project",
        type: "private_house",
        areaSqm: 145.5,
      });
      expect(created.id).toBe(projectId);
      expect(created.revision).toBe(1);
      expect((await repository.get(ownerId, projectId))?.name).toBe("PostgreSQL integration project");

      const updated = await repository.update(ownerId, projectId, { name: "Updated integration project" }, 1);
      expect(updated.revision).toBe(2);
      expect(updated.name).toBe("Updated integration project");

      await pool!.query(
        `UPDATE buildverse_project_memberships
            SET revoked_at = now()
          WHERE project_id = $1 AND user_id = $2 AND model_id IS NULL AND revoked_at IS NULL`,
        [projectId, ownerId],
      );
      expect(await repository.get(ownerId, projectId)).toBeNull();
      await expect(repository.update(ownerId, projectId, { name: "Must not save" })).rejects.toThrow("Forbidden");
      const persisted = await pool!.query<{ name: string; revision: number }>(
        "SELECT name, revision FROM buildverse_projects WHERE id = $1",
        [projectId],
      );
      expect(persisted.rows[0]).toEqual({ name: "Updated integration project", revision: 2 });
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
    }
  });

  it("persists buyer legal profiles, verifies evidence, selects and revokes it atomically in PostgreSQL", async () => {
    const suffix = randomUUID();
    const ownerId = `buyer-legal-owner-${suffix}`;
    const projectId = `buyer-legal-project-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id,email_normalized,password_hash,status)
       VALUES($1,$2,$3,'active')`,
      [ownerId,`${suffix}@buyer-legal.integration`,"a".repeat(64)],
    );
    const projectRepository = new PostgresProjectRepository(pool!,() => projectId);
    await projectRepository.create({ownerId,name:"Buyer legal integration",type:"private_house",areaSqm:100});
    const repository = new PostgresBuyerLegalProfileRepository(pool!);
    const now = new Date();
    const profile = {
      profileId:`buyer-profile-${suffix}`,ownerId,projectId,revisionNumber:1,
      countryCode:"DE",legalName:"Buyer Integration GmbH",
      registrationIdentifierType:"Handelsregister",registrationIdentifier:`HRB-${suffix}`,
      taxIdentifierType:"USt-IdNr",taxIdentifier:"DE123456789",legalForm:"GmbH",
      createdBy:ownerId,createdAt:now.toISOString(),
    };
    const digest = (value:string) => createHash("sha256").update(value).digest("hex");
    const createPayload = digest(JSON.stringify(profile));
    const created = await repository.createProfile({profile,idempotencyKey:`create-${suffix}`,payloadSha256:createPayload});
    expect(created.replayed).toBe(false);
    const replay = await repository.createProfile({profile,idempotencyKey:`create-${suffix}`,payloadSha256:createPayload});
    expect(replay.replayed).toBe(true);
    expect(replay.profile.profileId).toBe(profile.profileId);

    // Distinct idempotency keys racing in the same project must receive
    // sequential revisions instead of both attempting the same number.
    const concurrentProfiles = await Promise.all([
      repository.createProfile({
        profile:{...profile,profileId:`buyer-profile-a-${suffix}`,revisionNumber:2,
          registrationIdentifier:`HRB-A-${suffix}`},
        idempotencyKey:`create-a-${suffix}`,
        payloadSha256:digest(`create-a-${suffix}`),
      }),
      repository.createProfile({
        profile:{...profile,profileId:`buyer-profile-b-${suffix}`,revisionNumber:2,
          registrationIdentifier:`HRB-B-${suffix}`},
        idempotencyKey:`create-b-${suffix}`,
        payloadSha256:digest(`create-b-${suffix}`),
      }),
    ]);
    expect(concurrentProfiles.every(result=>!result.replayed)).toBe(true);
    expect(concurrentProfiles.map(result=>result.profile.revisionNumber).sort((x,y)=>x-y)).toEqual([2,3]);
    const persistedRevisions=await pool!.query<{revision_number:number}>(
      "SELECT revision_number FROM buildverse_buyer_legal_profiles WHERE owner_id=$1 AND project_id=$2 ORDER BY revision_number",
      [ownerId,projectId],
    );
    expect(persistedRevisions.rows.map(row=>row.revision_number)).toEqual([1,2,3]);

    await expect(pool!.query(
      "UPDATE buildverse_buyer_legal_profiles SET legal_name='Tampered' WHERE profile_id=$1",
      [profile.profileId],
    )).rejects.toThrow("immutable");
    const verificationId = `buyer-verification-${suffix}`;
    const checkedAt = new Date(Date.now()-1000);
    const validUntil = new Date(Date.now()+86400000);
    const verification = {
      verificationId,profileId:profile.profileId,sourceSystem:"test-registry",
      sourceRecordReference:`registry-record-${suffix}`,verificationMethod:"registry-lookup",
      result:"verified" as const,evidenceReference:`evidence://${suffix}`,
      evidenceSha256:digest("evidence-"+suffix),verifiedBySystem:"integration-verifier",
      checkedAt:checkedAt.toISOString(),validUntil:validUntil.toISOString(),
    };
    const verificationPayload=digest(JSON.stringify(verification));
    const attemptInput={ownerId,projectId,profileId:profile.profileId,actorId:ownerId,
      idempotencyKey:`verify-${suffix}`,payloadSha256:verificationPayload};
    const [attemptA,attemptB]=await Promise.all([
      repository.claimVerificationAttempt(attemptInput),repository.claimVerificationAttempt(attemptInput),
    ]);
    expect([attemptA.state,attemptB.state].sort()).toEqual(["claimed","in_progress"]);
    const recorded = await repository.recordVerification({
      ownerId,projectId,profileId:profile.profileId,verification,actorId:ownerId,
      idempotencyKey:`verify-${suffix}`,payloadSha256:verificationPayload,
    });
    const completedReplay=await repository.claimVerificationAttempt(attemptInput);
    expect(completedReplay).toMatchObject({state:"completed",verificationId,result:"verified"});
    await expect(pool!.query(
      `INSERT INTO buildverse_buyer_legal_verification_attempts
        (owner_id,project_id,profile_id,actor_user_id,idempotency_key,payload_sha256,state,verification_id)
       VALUES($1,$2,$3,$4,$5,$6,'completed',$7)`,
      [ownerId,projectId,concurrentProfiles[0].profile.profileId,ownerId,
       `cross-profile-${suffix}`,digest("cross-profile-"+suffix),verificationId],
    )).rejects.toThrow();

    await expect(repository.claimVerificationAttempt({...attemptInput,payloadSha256:digest("different identity")}))
      .rejects.toThrow("Buyer legal verification idempotency conflict");
    const unknownInput={...attemptInput,idempotencyKey:`verify-unknown-${suffix}`,payloadSha256:digest("unknown "+suffix)};
    expect(await repository.claimVerificationAttempt(unknownInput)).toEqual({state:"claimed"});
    await repository.markVerificationAttemptUnknown({...unknownInput,reasonCode:"PROVIDER_TIMEOUT"});
    expect(await repository.claimVerificationAttempt(unknownInput)).toEqual({state:"delivery_unknown"});

    expect(recorded).toMatchObject({verificationId,result:"verified",replayed:false});
    const selected = await repository.selectVerifiedProfile({
      ownerId,projectId,profileId:profile.profileId,verificationId,actorId:ownerId,
      selectedAt:new Date().toISOString(),idempotencyKey:`select-${suffix}`,
      payloadSha256:digest("select-"+suffix),
    });
    expect(selected.replayed).toBe(false);
    const activeSelection = await pool!.query(
      "SELECT profile_id,verification_id FROM buildverse_project_buyer_legal_profile_selections WHERE owner_id=$1 AND project_id=$2",
      [ownerId,projectId],
    );
    expect(activeSelection.rows).toEqual([{profile_id:profile.profileId,verification_id:verificationId}]);
    const revoked = await repository.revokeVerification({
      ownerId,projectId,profileId:profile.profileId,verificationId,actorId:ownerId,
      reason:"Independent source withdrew evidence",revokedAt:new Date().toISOString(),
      idempotencyKey:`revoke-${suffix}`,payloadSha256:digest("revoke-"+suffix),
    });
    expect(revoked).toMatchObject({verificationId,revoked:true,replayed:false});
    const clearedSelection = await pool!.query(
      "SELECT profile_id FROM buildverse_project_buyer_legal_profile_selections WHERE owner_id=$1 AND project_id=$2",
      [ownerId,projectId],
    );
    expect(clearedSelection.rows).toHaveLength(0);
    await expect(repository.selectVerifiedProfile({
      ownerId,projectId,profileId:profile.profileId,verificationId,actorId:ownerId,
      selectedAt:new Date().toISOString(),idempotencyKey:`select-again-${suffix}`,
      payloadSha256:digest("select-again-"+suffix),
    })).rejects.toThrow("Current unrevoked verified");
    const audit = await pool!.query<{action:string}>(
      "SELECT action FROM buildverse_buyer_legal_profile_audit_events WHERE owner_id=$1 AND project_id=$2 ORDER BY event_id",
      [ownerId,projectId],
    );
    expect(audit.rows.map(row=>row.action)).toEqual([
      "buyer_legal_profile.created","buyer_legal_profile.created","buyer_legal_profile.created",
      "buyer_legal_profile.verification_recorded",
      "buyer_legal_profile.selected","buyer_legal_profile.verification_revoked",
    ]);
  });


  it("enforces two-person buyer verification review, durable replay, concurrency and immutable PostgreSQL audit", async () => {
    const suffix=randomUUID();
    const ownerId=`buyer-review-owner-${suffix}`;
    const reviewerA=`buyer-review-admin-a-${suffix}`;
    const reviewerB=`buyer-review-admin-b-${suffix}`;
    const projectId=suffix;
    const profileId=`buyer-review-profile-${suffix}`;
    const attemptKey=`buyer-review-attempt-${suffix}`;
    const digest=(value:string)=>sha256(new TextEncoder().encode(value));
    const now=new Date();
    await pool!.query(
      `INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status)
       VALUES($1,$2,$3,'active'),($4,$5,$6,'active'),($7,$8,$9,'active')`,
      [ownerId,`${suffix}.owner@buyer-review.integration`,"a".repeat(64),
       reviewerA,`${suffix}.admin-a@buyer-review.integration`,"b".repeat(64),
       reviewerB,`${suffix}.admin-b@buyer-review.integration`,"c".repeat(64)],
    );
    const projects=new PostgresProjectRepository(pool!,()=>projectId);
    await projects.create({ownerId,name:"Buyer two-person review integration",type:"private_house",areaSqm:100});
    const memberships=new PostgresProjectMembershipService(pool!);
    await memberships.grant({actorUserId:ownerId,targetUserId:reviewerA,projectId,role:"admin"});
    await memberships.grant({actorUserId:ownerId,targetUserId:reviewerB,projectId,role:"admin"});
    const repository=new PostgresBuyerLegalProfileRepository(pool!);
    const profile={
      profileId,ownerId,projectId,revisionNumber:1,countryCode:"DE",
      legalName:"Two Person Buyer GmbH",registrationIdentifierType:"Handelsregister",
      registrationIdentifier:`HRB-${suffix}`,taxIdentifierType:null,taxIdentifier:null,
      legalForm:"GmbH",createdBy:ownerId,createdAt:now.toISOString(),
    };
    await repository.createProfile({profile,idempotencyKey:`profile-${suffix}`,payloadSha256:digest("profile:"+suffix)});
    const attemptPayload=digest("attempt:"+suffix);
    const attemptInput={ownerId,projectId,profileId,actorId:ownerId,idempotencyKey:attemptKey,payloadSha256:attemptPayload};
    expect(await repository.claimVerificationAttempt(attemptInput)).toEqual({state:"claimed"});
    await repository.markVerificationAttemptUnknown({...attemptInput,reasonCode:"PROVIDER_TIMEOUT"});
    const attemptResult=await pool!.query<{attempt_id:string}>(
      "SELECT attempt_id::text FROM buildverse_buyer_legal_verification_attempts WHERE actor_user_id=$1 AND idempotency_key=$2",
      [ownerId,attemptKey],
    );
    const attemptId=Number(attemptResult.rows[0]?.attempt_id);
    expect(Number.isSafeInteger(attemptId)).toBe(true);
    const evidenceReference=`evidence://buyer-review/${suffix}`;
    const firstInput={
      ownerId,projectId,profileId,attemptId,actorId:ownerId,evidenceReference,evidenceSha256:digest("provider-evidence:"+suffix),
      idempotencyKey:`review-first-${suffix}`,payloadSha256:digest("review:"+evidenceReference),
      occurredAt:now.toISOString(),
    };
    const first=await repository.submitVerificationAttemptReview(firstInput);
    expect(first).toMatchObject({status:"pending_second_approval",firstReviewerId:ownerId,secondReviewerId:null,replayed:false});
    expect(await repository.submitVerificationAttemptReview(firstInput)).toMatchObject({
      status:"pending_second_approval",reviewId:first.reviewId,replayed:true,
    });
    await expect(repository.submitVerificationAttemptReview({
      ...firstInput,evidenceReference:evidenceReference+"-changed",
      payloadSha256:digest("changed:"+suffix),
    })).rejects.toThrow("idempotency conflict");

    const secondInputs=[reviewerA,reviewerB].map((actorId,index)=>({
      ownerId,projectId,profileId,attemptId,actorId,evidenceReference,evidenceSha256:firstInput.evidenceSha256,
      idempotencyKey:`review-second-${index}-${suffix}`,
      payloadSha256:firstInput.payloadSha256,occurredAt:new Date(now.getTime()+1000+index).toISOString(),
    }));
    const race=await Promise.allSettled(secondInputs.map(input=>repository.submitVerificationAttemptReview(input)));
    expect(race.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(race.filter(result=>result.status==="rejected")).toHaveLength(1);
    const winnerIndex=race.findIndex(result=>result.status==="fulfilled");
    const winnerInput=secondInputs[winnerIndex];
    const winner=await repository.submitVerificationAttemptReview(winnerInput);
    expect(winner).toMatchObject({
      status:"awaiting_provider_reconciliation",reviewId:first.reviewId,
      firstReviewerId:ownerId,secondReviewerId:winnerInput.actorId,replayed:true,
    });
    await expect(repository.submitVerificationAttemptReview({
      ...winnerInput,evidenceReference:evidenceReference+"-tampered",
    })).rejects.toThrow();
    const loserInput=secondInputs[1-winnerIndex];
    await expect(repository.submitVerificationAttemptReview(loserInput)).rejects.toThrow(
      "already has an independent confirmation",
    );

    const providerEvent={
      eventRecordId:`provider-review-event-${suffix}`,providerId:"trusted-registry-eu",
      providerEventId:`provider-review-event-id-${suffix}`,eventType:"verification.completed" as const,
      ownerId,projectId,profileId,attemptId,payloadSha256:digest("provider-payload:"+suffix),
      evidenceSha256:firstInput.evidenceSha256,evidenceReference,
      verificationMethod:"registry_lookup",providerIdentity:"trusted-registry-eu",
      providerOccurredAt:now.toISOString(),validUntil:new Date(now.getTime()+86400000).toISOString(),
    };
    await expect(repository.receive(providerEvent)).resolves.toMatchObject({replayed:false});
    const queueLeaseAt=now.getTime()+1500;
    const queueLease=await repository.claimDue({
      now:new Date(queueLeaseAt).toISOString(),leaseToken:`worker-crash-lease-${suffix}`,
      leaseExpiresAt:new Date(queueLeaseAt+5000).toISOString(),
    });
    expect(queueLease).toMatchObject({eventRecordId:providerEvent.eventRecordId,eventState:"received"});
    const reconcileInput={
      eventRecordId:providerEvent.eventRecordId,providerId:providerEvent.providerId,
      providerIdentity:providerEvent.providerIdentity,verificationId:`verified-buyer-${suffix}`,
      processedAt:new Date(now.getTime()+2000).toISOString(),
    };
    const concurrentReconciliations=await Promise.all([
      repository.reconcile(reconcileInput),repository.reconcile(reconcileInput),
    ]);
    expect(concurrentReconciliations).toEqual(expect.arrayContaining([
      {status:"processed",verificationId:`verified-buyer-${suffix}`,replayed:false},
      {status:"processed",verificationId:`verified-buyer-${suffix}`,replayed:true},
    ]));
    expect(await repository.reconcile(reconcileInput)).toEqual({
      status:"processed",verificationId:`verified-buyer-${suffix}`,replayed:true,
    });
    // Simulate process death after the reconciliation transaction committed but
    // before the worker could acknowledge the queue lease.
    const recovered=await repository.claimDue({
      now:new Date(queueLeaseAt+5001).toISOString(),leaseToken:`worker-recovery-lease-${suffix}`,
      leaseExpiresAt:new Date(queueLeaseAt+65001).toISOString(),
    });
    expect(recovered).toMatchObject({
      eventRecordId:providerEvent.eventRecordId,eventState:"processed",attemptCount:2,
    });
    await expect(repository.finish({
      eventRecordId:providerEvent.eventRecordId,leaseToken:recovered!.leaseToken,
      state:"completed",now:new Date(queueLeaseAt+5002).toISOString(),
    })).resolves.toBe(true);
    const durableResult=await pool!.query<{state:string;verification_id:string}>(
      "SELECT state,verification_id FROM buildverse_buyer_legal_verification_attempts WHERE attempt_id=$1",[attemptId],
    );
    expect(durableResult.rows).toEqual([{state:"completed",verification_id:`verified-buyer-${suffix}`}]);
    const verified=await pool!.query<{result:string;evidence_sha256:string;provider_id:string}>(
      "SELECT result,evidence_sha256,provider_id FROM buildverse_buyer_legal_profile_verifications WHERE verification_id=$1",
      [`verified-buyer-${suffix}`],
    );
    expect(verified.rows).toEqual([{result:"verified",evidence_sha256:firstInput.evidenceSha256,provider_id:"trusted-registry-eu"}]);
    const audit=await pool!.query<{action:string;actor_user_id:string}>(`
      SELECT action,actor_user_id FROM buildverse_buyer_legal_verification_review_audit_events
       WHERE attempt_id=$1 ORDER BY action
    `,[attemptId]);
    expect(audit.rows).toEqual([
      {action:"first_reviewer_submitted",actor_user_id:ownerId},
      {action:"second_reviewer_confirmed",actor_user_id:winnerInput.actorId},
    ]);
    const confirmations=await pool!.query<{reviewer_id:string}>(`
      SELECT reviewer_id FROM buildverse_buyer_legal_verification_review_confirmations WHERE review_id=$1
    `,[first.reviewId]);
    expect(confirmations.rows).toEqual([{reviewer_id:winnerInput.actorId}]);
    await expect(pool!.query(
      "UPDATE buildverse_buyer_legal_verification_reviews SET evidence_reference='tampered' WHERE review_id=$1",
      [first.reviewId],
    )).rejects.toThrow("immutable");
    await expect(pool!.query(
      "DELETE FROM buildverse_buyer_legal_verification_review_audit_events WHERE attempt_id=$1",
      [attemptId],
    )).rejects.toThrow("immutable");
    await expect(pool!.query(
      `INSERT INTO buildverse_buyer_legal_verification_reviews
        (review_id,attempt_id,owner_id,project_id,profile_id,first_reviewer_id,evidence_reference,
         idempotency_key,payload_sha256,created_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [`wrong-scope-${suffix}`,attemptId,ownerId,projectId,`wrong-profile-${suffix}`,reviewerA,
       evidenceReference,`wrong-scope-key-${suffix}`,digest("wrong-scope"),now],
    )).rejects.toThrow();
  });


  it("enforces provider event inbox scope, uniqueness, quarantine transitions and immutability", async () => {
    const suffix=randomUUID(),ownerId=`buyer-provider-event-owner-${suffix}`,projectId=suffix;
    const profileId=`buyer-provider-event-profile-${suffix}`,attemptKey=`buyer-provider-event-attempt-${suffix}`;
    const digest=(value:string)=>sha256(new TextEncoder().encode(value));
    await pool!.query(
      `INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status)
       VALUES($1,$2,$3,'active')`,
      [ownerId,`${suffix}.owner@provider-event.integration`,"d".repeat(64)],
    );
    const projects=new PostgresProjectRepository(pool!,()=>projectId);
    await projects.create({ownerId,name:"Provider event inbox integration",type:"private_house",areaSqm:100});
    const repository=new PostgresBuyerLegalProfileRepository(pool!);
    const profile={
      profileId,ownerId,projectId,revisionNumber:1,countryCode:"DE",
      legalName:"Provider Event Buyer GmbH",registrationIdentifierType:"Handelsregister",
      registrationIdentifier:`HRB-${suffix}`,taxIdentifierType:null,taxIdentifier:null,
      legalForm:"GmbH",createdBy:ownerId,createdAt:new Date().toISOString(),
    };
    await repository.createProfile({profile,idempotencyKey:`profile-${suffix}`,payloadSha256:digest("profile:"+suffix)});
    const attemptInput={ownerId,projectId,profileId,actorId:ownerId,idempotencyKey:attemptKey,payloadSha256:digest("attempt:"+suffix)};
    expect(await repository.claimVerificationAttempt(attemptInput)).toEqual({state:"claimed"});
    await repository.markVerificationAttemptUnknown({...attemptInput,reasonCode:"PROVIDER_TIMEOUT"});
    const attempt=await pool!.query<{attempt_id:string}>(
      "SELECT attempt_id::text FROM buildverse_buyer_legal_verification_attempts WHERE actor_user_id=$1 AND idempotency_key=$2",
      [ownerId,attemptKey],
    );
    const attemptId=Number(attempt.rows[0]?.attempt_id),eventId=`provider-event-record-${suffix}`;
    const values=[eventId,"trusted-registry-eu",`event-${suffix}`,"verification.completed",
      ownerId,projectId,profileId,attemptId,digest("payload:"+suffix),digest("evidence:"+suffix),
      `evidence://registry/${suffix}`,"registry-record", "trusted-registry-eu",new Date(),new Date(Date.now()+86400000)];
    const insert=()=>pool!.query(
      `INSERT INTO buildverse_buyer_verification_provider_events
       (event_record_id,provider_id,provider_event_id,event_type,owner_id,project_id,profile_id,
        attempt_id,payload_sha256,evidence_sha256,evidence_reference,verification_method,
        provider_identity,provider_occurred_at,valid_until,state)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'received')`,values,
    );
    await insert();
    await expect(insert()).rejects.toThrow();
    await expect(pool!.query(
      `INSERT INTO buildverse_buyer_verification_provider_events
       (event_record_id,provider_id,provider_event_id,event_type,owner_id,project_id,profile_id,
        attempt_id,payload_sha256,evidence_sha256,evidence_reference,verification_method,
        provider_identity,provider_occurred_at,state)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'received')`,
      [`wrong-scope-${suffix}`,"trusted-registry-eu",`wrong-scope-event-${suffix}`,"verification.completed",
       ownerId,projectId,`wrong-profile-${suffix}`,attemptId,digest("wrong"),digest("evidence"),
       "evidence://wrong","registry-record","trusted-registry-eu",new Date()],
    )).rejects.toThrow();
    await expect(pool!.query(
      "UPDATE buildverse_buyer_verification_provider_events SET evidence_reference='evidence://tampered' WHERE event_record_id=$1",
      [eventId],
    )).rejects.toThrow("immutable");
    await expect(pool!.query(
      "UPDATE buildverse_buyer_verification_provider_events SET valid_until=valid_until+interval '1 day' WHERE event_record_id=$1",
      [eventId],
    )).rejects.toThrow("immutable");

    await pool!.query(
      "UPDATE buildverse_buyer_verification_provider_events SET state='quarantined',failure_code='REVIEW_REQUIRED' WHERE event_record_id=$1",
      [eventId],
    );
    await expect(pool!.query(
      "UPDATE buildverse_buyer_verification_provider_events SET state='processed',failure_code=NULL WHERE event_record_id=$1",
      [eventId],
    )).rejects.toThrow("transition is not allowed");
    await expect(pool!.query(
      "DELETE FROM buildverse_buyer_verification_provider_events WHERE event_record_id=$1",[eventId],
    )).rejects.toThrow("immutable");
    const saved=await pool!.query<{state:string;failure_code:string}>(
      "SELECT state,failure_code FROM buildverse_buyer_verification_provider_events WHERE event_record_id=$1",[eventId],
    );
    expect(saved.rows).toEqual([{state:"quarantined",failure_code:"REVIEW_REQUIRED"}]);
  });

  it("persists provider webhook events idempotently and rejects payload conflicts", async () => {
    const suffix=randomUUID(),ownerId=`buyer-provider-receive-owner-${suffix}`,projectId=suffix;
    const profileId=`buyer-provider-receive-profile-${suffix}`,attemptKey=`buyer-provider-receive-attempt-${suffix}`;
    const digest=(value:string)=>sha256(new TextEncoder().encode(value));
    await pool!.query(
      `INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status)
       VALUES($1,$2,$3,'active')`,
      [ownerId,`${suffix}.owner@provider-receive.integration`,"e".repeat(64)],
    );
    const projects=new PostgresProjectRepository(pool!,()=>projectId);
    await projects.create({ownerId,name:"Provider event repository integration",type:"private_house",areaSqm:100});
    const repository=new PostgresBuyerLegalProfileRepository(pool!);
    const profile={
      profileId,ownerId,projectId,revisionNumber:1,countryCode:"DE",
      legalName:"Provider Receive GmbH",registrationIdentifierType:"Handelsregister",
      registrationIdentifier:`HRB-${suffix}`,taxIdentifierType:null,taxIdentifier:null,
      legalForm:"GmbH",createdBy:ownerId,createdAt:new Date().toISOString(),
    };
    await repository.createProfile({profile,idempotencyKey:`profile-${suffix}`,payloadSha256:digest("profile:"+suffix)});
    const attemptInput={ownerId,projectId,profileId,actorId:ownerId,idempotencyKey:attemptKey,payloadSha256:digest("attempt:"+suffix)};
    expect(await repository.claimVerificationAttempt(attemptInput)).toEqual({state:"claimed"});
    await repository.markVerificationAttemptUnknown({...attemptInput,reasonCode:"PROVIDER_TIMEOUT"});
    const row=await pool!.query<{attempt_id:string}>(
      "SELECT attempt_id::text FROM buildverse_buyer_legal_verification_attempts WHERE actor_user_id=$1 AND idempotency_key=$2",
      [ownerId,attemptKey],
    );
    const attemptId=Number(row.rows[0].attempt_id);
    const eventInput={
      eventRecordId:`provider-event-record-${suffix}`,providerId:"trusted-registry-eu",
      providerEventId:`provider-event-${suffix}`,eventType:"verification.completed" as const,
      ownerId,projectId,profileId,attemptId,payloadSha256:digest("payload:"+suffix),
      evidenceSha256:digest("evidence:"+suffix),evidenceReference:`evidence://registry/${suffix}`,
      verificationMethod:"registry_lookup",providerIdentity:"trusted-registry-eu",
      providerOccurredAt:new Date().toISOString(),validUntil:new Date(Date.now()+86400000).toISOString(),
    };
    await expect(repository.receive(eventInput)).resolves.toEqual({eventRecordId:eventInput.eventRecordId,replayed:false});
    await expect(repository.receive({...eventInput,eventRecordId:`new-record-${suffix}`})).resolves.toEqual({eventRecordId:eventInput.eventRecordId,replayed:true});
    await expect(repository.receive({...eventInput,eventRecordId:`conflict-record-${suffix}`,payloadSha256:digest("tampered:"+suffix)})).rejects.toThrow("idempotency conflict");
    const saved=await pool!.query<{event_record_id:string;state:string;payload_sha256:string}>(
      "SELECT event_record_id,state,payload_sha256 FROM buildverse_buyer_verification_provider_events WHERE provider_id=$1 AND provider_event_id=$2",
      [eventInput.providerId,eventInput.providerEventId],
    );
    expect(saved.rows).toEqual([{event_record_id:eventInput.eventRecordId,state:"received",payload_sha256:eventInput.payloadSha256}]);
  });

  it("claims buyer verification reconciliation jobs atomically and fences expired leases", async () => {
    const suffix=randomUUID(),ownerId=`buyer-reconciliation-queue-owner-${suffix}`,projectId=suffix;
    const profileId=`buyer-reconciliation-queue-profile-${suffix}`,attemptKey=`buyer-reconciliation-queue-attempt-${suffix}`;
    const digest=(value:string)=>sha256(new TextEncoder().encode(value));
    await pool!.query(
      `INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status)
       VALUES($1,$2,$3,'active')`,
      [ownerId,`${suffix}.owner@reconciliation-queue.integration`,"f".repeat(64)],
    );
    const projects=new PostgresProjectRepository(pool!,()=>projectId);
    await projects.create({ownerId,name:"Buyer reconciliation queue integration",type:"private_house",areaSqm:100});
    const repository=new PostgresBuyerLegalProfileRepository(pool!);
    const profile={
      profileId,ownerId,projectId,revisionNumber:1,countryCode:"DE",
      legalName:"Reconciliation Queue Buyer GmbH",registrationIdentifierType:"Handelsregister",
      registrationIdentifier:`HRB-${suffix}`,taxIdentifierType:null,taxIdentifier:null,
      legalForm:"GmbH",createdBy:ownerId,createdAt:new Date().toISOString(),
    };
    await repository.createProfile({profile,idempotencyKey:`profile-${suffix}`,payloadSha256:digest("profile:"+suffix)});
    const attemptInput={ownerId,projectId,profileId,actorId:ownerId,idempotencyKey:attemptKey,payloadSha256:digest("attempt:"+suffix)};
    expect(await repository.claimVerificationAttempt(attemptInput)).toEqual({state:"claimed"});
    await repository.markVerificationAttemptUnknown({...attemptInput,reasonCode:"PROVIDER_TIMEOUT"});
    const attempt=await pool!.query<{attempt_id:string}>(
      "SELECT attempt_id::text FROM buildverse_buyer_legal_verification_attempts WHERE actor_user_id=$1 AND idempotency_key=$2",
      [ownerId,attemptKey],
    );
    const now=Date.now(),eventRecordId=`buyer-reconciliation-queue-event-${suffix}`;
    await repository.receive({
      eventRecordId,providerId:"trusted-registry-eu",providerEventId:`queue-event-${suffix}`,
      eventType:"verification.completed",ownerId,projectId,profileId,attemptId:Number(attempt.rows[0].attempt_id),
      payloadSha256:digest("payload:"+suffix),evidenceSha256:digest("evidence:"+suffix),
      evidenceReference:`evidence://queue/${suffix}`,verificationMethod:"registry_lookup",
      providerIdentity:"trusted-registry-eu",providerOccurredAt:new Date(now).toISOString(),
      validUntil:new Date(now+86400000).toISOString(),
    });
    // Isolate this integration fixture from unrelated due and expired jobs in the shared test database.
    await pool!.query(
      `UPDATE buildverse_buyer_verification_reconciliation_jobs
       SET available_at=$2,
           lease_expires_at=CASE WHEN state='leased' THEN $2 ELSE lease_expires_at END
       WHERE event_record_id<>$1 AND state IN ('pending','leased')`,
      [eventRecordId,"9999-12-31T23:59:59.000Z"],
    );
    await pool!.query(
      "UPDATE buildverse_buyer_verification_reconciliation_jobs SET available_at=$2 WHERE event_record_id=$1",
      [eventRecordId,"2000-01-01T00:00:00.000Z"],
    );
    const firstLeaseExpiry=new Date(now+5000).toISOString();
    const [first,contender]=await Promise.all([
      repository.claimDue({now:new Date(now).toISOString(),leaseToken:`lease-a-${suffix}`,leaseExpiresAt:firstLeaseExpiry}),
      repository.claimDue({now:new Date(now).toISOString(),leaseToken:`lease-b-${suffix}`,leaseExpiresAt:firstLeaseExpiry}),
    ]);
    const targetWinners=[first,contender].filter((value)=>value?.eventRecordId===eventRecordId);
    expect(targetWinners).toHaveLength(1);
    expect(targetWinners[0]).toMatchObject({eventRecordId,attemptCount:1,eventState:"received"});
    const oldToken=targetWinners[0]!.leaseToken;
    const reclaimed=await repository.claimDue({
      now:new Date(now+5001).toISOString(),leaseToken:`lease-reclaimed-${suffix}`,
      leaseExpiresAt:new Date(now+65001).toISOString(),
    });
    expect(reclaimed).toMatchObject({eventRecordId,attemptCount:2,leaseToken:`lease-reclaimed-${suffix}`});
    await expect(repository.finish({
      eventRecordId,leaseToken:oldToken,state:"completed",now:new Date(now+5002).toISOString(),
    })).resolves.toBe(false);
    await expect(repository.reschedule({
      eventRecordId,leaseToken:reclaimed!.leaseToken,availableAt:new Date(now+7000).toISOString(),
      errorCode:"temporary_provider_unavailable",now:new Date(now+5002).toISOString(),
    })).resolves.toBe(true);
    const retried=await repository.claimDue({
      now:new Date(now+7001).toISOString(),leaseToken:`lease-retry-${suffix}`,
      leaseExpiresAt:new Date(now+67001).toISOString(),
    });
    expect(retried).toMatchObject({eventRecordId,attemptCount:3,leaseToken:`lease-retry-${suffix}`});
    await expect(repository.finish({
      eventRecordId,leaseToken:retried!.leaseToken,state:"completed",now:new Date(now+7002).toISOString(),
    })).resolves.toBe(true);
    const saved=await pool!.query<{state:string;attempt_count:number;lease_token:string|null}>(
      "SELECT state,attempt_count,lease_token FROM buildverse_buyer_verification_reconciliation_jobs WHERE event_record_id=$1",
      [eventRecordId],
    );
    expect(saved.rows).toEqual([{state:"completed",attempt_count:3,lease_token:null}]);
  });

  it("enforces project and model BIM roles and serializes access with membership changes", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-acl-owner-${suffix}`;
    const memberId = `bim-acl-member-${suffix}`;
    const projectId = `bim-acl-project-${suffix}`;
    const modelId = `bim-acl-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.acl`, "c".repeat(64),
       memberId, `${suffix}.member@buildverse.acl`, "d".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const memberships = new PostgresProjectMembershipService(pool!);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM ACL integration", type: "private_house" });
      await memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor",
      });
      await memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId, role: "viewer",
      });

      const roleClient = await pool!.connect();
      try {
        await roleClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(roleClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();
        await expect(access.assertCanWriteWithinTransaction(roleClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await roleClient.query("ROLLBACK");
      } finally {
        roleClient.release();
      }

      await memberships.revoke({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId,
      });

      const accessClient = await pool!.connect();
      const lockProbe = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await access.assertCanWriteWithinTransaction(accessClient, memberId, projectId, modelId);
        await lockProbe.query("BEGIN");
        const blocked = await lockProbe.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", [projectId],
        );
        expect(blocked.rows[0].acquired).toBe(false);
        await accessClient.query("COMMIT");
        const released = await lockProbe.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", [projectId],
        );
        expect(released.rows[0].acquired).toBe(true);
        await lockProbe.query("COMMIT");
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        await lockProbe.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
        lockProbe.release();
      }

      const inheritedClient = await pool!.connect();
      try {
        await inheritedClient.query("BEGIN");
        await expect(access.assertCanWriteWithinTransaction(inheritedClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();
        await inheritedClient.query("COMMIT");
      } finally {
        inheritedClient.release();
      }

      await memberships.revoke({
        actorUserId: ownerId, targetUserId: memberId, projectId,
      });
      const revokedClient = await pool!.connect();
      try {
        await revokedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(revokedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await revokedClient.query("ROLLBACK");
      } finally {
        revokedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("holds a target account lock while granting membership against concurrent deactivation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-grant-owner-${suffix}`;
    const memberId = `bim-grant-member-${suffix}`;
    const projectId = `bim-grant-project-${suffix}`;
    const modelId = `bim-grant-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.grant-race`, "2".repeat(64),
       memberId, `${suffix}.member@buildverse.grant-race`, "3".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const access = new PostgresBimRevisionAccessControl(pool!);
    let releaseGrant!: () => void;
    let signalTargetLock!: () => void;
    const continueGrant = new Promise<void>((resolve) => { releaseGrant = resolve; });
    const targetLocked = new Promise<void>((resolve) => { signalTargetLock = resolve; });
    let paused = false;
    try {
      await projects.create({ ownerId, name: "BIM grant account lifecycle race", type: "private_house" });
      const baseMemberships = new PostgresProjectMembershipService(pool!);
      await baseMemberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor",
      });
      const serializedPool = {
        connect: async () => {
          const client = await pool!.connect();
          return {
            query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
              const result = await client.query<Row>(sql, values);
              if (!paused && sql.includes("SELECT user_id FROM buildverse_account_credentials AS account")) {
                paused = true;
                signalTargetLock();
                await continueGrant;
              }
              return result;
            },
            release: () => client.release(),
          };
        },
      } as BimSqlPool;
      const memberships = new PostgresProjectMembershipService(serializedPool);
      const grantPromise = memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId, role: "editor",
      });
      await targetLocked;

      const deactivationClient = await pool!.connect();
      try {
        await deactivationClient.query("BEGIN");
        let deactivationFinished = false;
        const deactivation = deactivationClient.query(
          "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
          [memberId],
        ).then(() => { deactivationFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(deactivationFinished).toBe(false);

        releaseGrant();
        await grantPromise;
        await deactivation;
        await deactivationClient.query("COMMIT");
      } finally {
        await deactivationClient.query("ROLLBACK").catch(() => undefined);
        deactivationClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden: active account is required");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      releaseGrant();
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("holds active account status through a BIM transaction and denies access after deactivation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-account-race-${suffix}`;
    const projectId = `bim-account-project-${suffix}`;
    const modelId = `bim-account-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active')`,
      [ownerId, `${suffix}@buildverse.account-race`, "e".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM account lifecycle race", type: "private_house" });
      const accessClient = await pool!.connect();
      const deactivationClient = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(accessClient, ownerId, projectId, modelId))
          .resolves.toBeUndefined();

        await deactivationClient.query("BEGIN");
        const deactivation = deactivationClient.query(
          "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
          [ownerId],
        );
        // The account row is locked FOR SHARE by the BIM transaction.
        // Deactivation must not finish until that transaction releases it.
        let deactivationFinished = false;
        void deactivation.then(() => { deactivationFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(deactivationFinished).toBe(false);

        await accessClient.query("COMMIT");
        await deactivation;
        await deactivationClient.query("COMMIT");
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        await deactivationClient.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
        deactivationClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, ownerId, projectId, modelId))
          .rejects.toThrow("Forbidden: active account is required");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
    }
  });

  it("serializes BIM reads against an actual concurrent membership revocation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-revoke-owner-${suffix}`;
    const memberId = `bim-revoke-member-${suffix}`;
    const projectId = `bim-revoke-project-${suffix}`;
    const modelId = `bim-revoke-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.revoke`, "f".repeat(64),
       memberId, `${suffix}.member@buildverse.revoke`, "1".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const memberships = new PostgresProjectMembershipService(pool!);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM membership revocation race", type: "private_house" });
      await memberships.grant({ actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor" });

      const accessClient = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(accessClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();

        let revokeFinished = false;
        const revokePromise = memberships.revoke({
          actorUserId: ownerId, targetUserId: memberId, projectId,
        }).then(() => { revokeFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(revokeFinished).toBe(false);

        await accessClient.query("COMMIT");
        await revokePromise;
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("serializes project updates against concurrent membership revocation", async () => {
    const suffix = randomUUID();
    const ownerId = "project-race-" + suffix;
    const projectId = "project-race-" + suffix;
    await pool!.query(
      "INSERT INTO buildverse_account_credentials (user_id, email_normalized, password_hash, status) VALUES ($1, $2, $3, 'active')",
      [ownerId, suffix + "@buildverse.race.integration", "b".repeat(64)],
    );
    const repository = new PostgresProjectRepository(pool!, () => projectId);
    let releaseMembershipLock!: () => void;
    let signalMembershipLock!: () => void;
    const membershipLocked = new Promise<void>((resolve) => { signalMembershipLock = resolve; });
    const continueUpdate = new Promise<void>((resolve) => { releaseMembershipLock = resolve; });
    let paused = false;
    try {
      await repository.create({ ownerId, name: "Concurrent revocation project", type: "private_house" });
      const serializedPool = {
        connect: async () => {
          const client = await pool!.connect();
          return {
            query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
              const result = await client.query<Row>(sql, values);
              if (!paused && sql.includes("SELECT role FROM buildverse_project_memberships")) {
                paused = true;
                signalMembershipLock();
                await continueUpdate;
              }
              return result;
            },
            release: () => client.release(),
          };
        },
      } as BimSqlPool;

      const updateRepository = new PostgresProjectRepository(serializedPool);
      const updatePromise = updateRepository.update(ownerId, projectId, { name: "Update holding membership lock" }, 1);
      await membershipLocked;

      const revocationClient = await pool!.connect();
      try {
        const revocationPromise = revocationClient.query(
          "UPDATE buildverse_project_memberships SET revoked_at = now() WHERE project_id = $1 AND user_id = $2 AND model_id IS NULL AND revoked_at IS NULL",
          [projectId, ownerId],
        );
        releaseMembershipLock();
        const [updated, revoked] = await Promise.all([updatePromise, revocationPromise]);
        expect(updated.name).toBe("Update holding membership lock");
        expect(revoked.rowCount).toBe(1);
      } finally {
        revocationClient.release();
      }

      await expect(repository.update(ownerId, projectId, { name: "After revocation" })).rejects.toThrow("Forbidden");
      const persisted = await pool!.query<{ name: string; revision: number }>(
        "SELECT name, revision FROM buildverse_projects WHERE id = $1", [projectId],
      );
      expect(persisted.rows[0]).toEqual({ name: "Update holding membership lock", revision: 2 });
    } finally {
      releaseMembershipLock();
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
    }
  });

  it("rolls back a failed transaction without leaving partial rows", async () => {
    const client = await pool!.connect();
    try {
      await client.query("CREATE TEMP TABLE buildverse_tx_probe (id INTEGER PRIMARY KEY) ON COMMIT PRESERVE ROWS");
      await client.query("BEGIN");
      await client.query("INSERT INTO buildverse_tx_probe (id) VALUES (1)");
      await client.query("ROLLBACK");
      const result = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM buildverse_tx_probe");
      expect(result.rows[0].count).toBe("0");
    } finally {
      client.release();
    }
  });

  it("reviews BIM procurement requirements against live PostgreSQL membership and audit state", async () => {
    const suffix = randomUUID();
    const ownerId = `market-review-owner-${suffix}`;
    const viewerId = `market-review-viewer-${suffix}`;
    const projectId = `market-review-project-${suffix}`;
    const requirementId = `market-review-requirement-${suffix}`;
    const viewerRequirementId = `market-review-viewer-requirement-${suffix}`;
    const raceRequirementId = `market-review-race-requirement-${suffix}`;
    await pool!.query(
      "INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status) VALUES ($1,$2,$3,'active'),($4,$5,$6,'active')",
      [ownerId, `${suffix}.owner@buildverse.market-review`, "a".repeat(64),
       viewerId, `${suffix}.viewer@buildverse.market-review`, "b".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const repository = new (await import("@/infrastructure/market/PostgresConstructionMarketRepository")).PostgresConstructionMarketRepository(pool!);
    const createRequirement = async (id: string) => pool!.query(
      `INSERT INTO buildverse_market_requirements
        (id,owner_id,project_id,model_revision_id,element_global_id,product_category,specification,quantity,unit,status)
       VALUES ($1,$2,$3,$4,$5,'concrete','{"grade":"C30/37"}'::jsonb,2.5,'m3','draft')`,
      [id,ownerId,projectId,`revision-${suffix}`,"0abcdefghijklmnopqrstu"],
    );
    try {
      await projects.create({ ownerId, name: "Market requirement review integration", type: "private_house" });
      await pool!.query(
        `INSERT INTO buildverse_project_memberships (project_id,user_id,model_id,role,granted_by)
         VALUES ($1,$2,NULL,'viewer',$2)`, [projectId,viewerId],
      );
      await createRequirement(requirementId);
      await createRequirement(viewerRequirementId);
      await createRequirement(raceRequirementId);

      const approved = await repository.reviewRequirement(requirementId,ownerId,"approved");
      expect(approved.status).toBe("approved");
      expect(approved.projectId).toBe(projectId);
      const audit = await pool!.query<{actor_user_id:string;action:string;details:Record<string,unknown>}>(
        `SELECT actor_user_id,action,details FROM buildverse_market_audit_events
         WHERE project_id=$1 AND resource_id=$2 AND action='market.requirement.approved'`,
        [projectId,requirementId],
      );
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({actor_user_id:ownerId,action:"market.requirement.approved"});

      await expect(repository.reviewRequirement(viewerRequirementId,viewerId,"approved")).rejects.toThrow("Forbidden");

      const race = await Promise.allSettled([
        repository.reviewRequirement(raceRequirementId,ownerId,"approved"),
        repository.reviewRequirement(raceRequirementId,ownerId,"rejected","Supplier evidence was insufficient"),
      ]);
      expect(race.filter((item) => item.status === "fulfilled")).toHaveLength(1);
      expect(race.filter((item) => item.status === "rejected")).toHaveLength(1);
      const persisted = await pool!.query<{status:string;revision:number}>(
        "SELECT status,revision FROM buildverse_market_requirements WHERE id=$1",[raceRequirementId],
      );
      expect(["approved","rejected"]).toContain(persisted.rows[0]?.status);
      expect(persisted.rows[0]?.revision).toBe(2);
      const raceAudit = await pool!.query<{count:string}>(
        "SELECT count(*)::text AS count FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2",
        [projectId,raceRequirementId],
      );
      expect(raceAudit.rows[0]?.count).toBe("1");
    } finally {
      await pool!.query("DELETE FROM buildverse_market_audit_events WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_purchase_order_dispatch_outbox WHERE project_id=$1",[projectId]);
      await pool!.query(
        "DELETE FROM buildverse_commercial_contract_versions WHERE contract_id IN (SELECT id FROM buildverse_commercial_contracts WHERE project_id=$1)",
        [projectId],
      );
      await pool!.query("DELETE FROM buildverse_commercial_contracts WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_purchase_orders WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_market_requirements WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])",[[ownerId,viewerId]]);
    }
  });

  it("persists an RFQ dispatch, replays its idempotency key and completes a leased delivery in PostgreSQL", async () => {
    const suffix = randomUUID();
    const ownerId = `dispatch-owner-${suffix}`;
    const outsiderId = `dispatch-outsider-${suffix}`;
    const projectId = `dispatch-project-${suffix}`;
    const supplierId = `dispatch-supplier-${suffix}`;
    const routeId = `dispatch-route-${suffix}`;
    const rfqId = `dispatch-rfq-${suffix}`;
    const retryRfqId = `dispatch-retry-rfq-${suffix}`;
    const retryDispatchId = `dispatch-retry-job-${suffix}`;
    const dispatchId = `dispatch-job-${suffix}`;
    const now = new Date(Date.now() - 60_000).toISOString();
    const acceptedAt = new Date().toISOString();
    const rfq = {
      id: rfqId, ownerId, projectId, supplierId, currency: "EUR", status: "draft" as const,
      lines: [{ requirementId: `requirement-${suffix}`, elementGlobalId: "0abcdefghijklmnopqrstu",
        productId: `product-${suffix}`, offerId: `offer-${suffix}`, quantity: 2,
        unit: "piece", unitPriceMinor: 1250, currency: "EUR", supplierId,
        offerSnapshot: {
          offerId: `offer-${suffix}`, revisionRootOfferId: `offer-root-${suffix}`, revisionNumber: 3,
          supplierId, productId: `product-${suffix}`, sourceType: "supplier_portal",
          sourceReference: `supplier-offer:${suffix}`, observedAt: now,
          validUntil: new Date(Date.parse(now) + 86_400_000).toISOString(),
          priceMinor: 1250, currency: "EUR", unit: "piece", taxRatePercent: 19,
          taxIncluded: true, availability: "in_stock", leadTimeDays: 5,
          deliveryRegion: "DE-Hessen", deliveryTerms: "DAP",
          verificationStatus: "verified", evidenceUri: null,
          evidenceDocumentId: null, evidenceSha256: null,
        } }],
      createdAt: now, createdBy: ownerId, sentAt: null, notes: "",
    };
    try {
      await pool!.query("INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status) VALUES ($1,$2,$3,'active'),($4,$5,$6,'active')",
        [ownerId, `${suffix}@buildverse.dispatch-integration`, "c".repeat(64),
         outsiderId, `${suffix}.outsider@buildverse.dispatch-integration`, "d".repeat(64)]);
      await new PostgresProjectRepository(pool!, () => projectId).create({
        ownerId, name: "Procurement dispatch integration", type: "private_house",
      });
      await insertLegallyVerifiedSupplier({
        supplierId, legalName: `Dispatch Supplier ${suffix}`, displayName: "Dispatch Supplier",
        countryCode: "DE", registrationNumber: `HRB-DISPATCH-${suffix}`,
        evidenceReference: `integration-evidence:${suffix}`, verifiedAt: now,
      });
      await pool!.query(`INSERT INTO buildverse_supplier_delivery_routes
        (id,supplier_id,channel,verified_at,valid_until,active,route_json)
        VALUES ($1,$2,'supplier_portal',$3,$4,TRUE,$5::jsonb)`,
        [routeId, supplierId, now, new Date(Date.now() + 86_400_000).toISOString(),
          JSON.stringify({ providerConfigRef: `integration-only:${suffix}` })]);
      await pool!.query(`INSERT INTO buildverse_procurement_requests
        (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [rfqId, ownerId, projectId, supplierId, now, JSON.stringify(rfq)]);

      const route = await new PostgresSupplierDeliveryRouteRepository(pool!, () => new Date(acceptedAt))
        .getVerifiedActiveRoute(supplierId);
      expect(route).toMatchObject({ supplierId, routeId, channel: "supplier_portal", active: true });
      const command = { idempotencyKey: `idem-${suffix}`, dispatchId, ownerId, projectId,
        requestedBy: ownerId, requestedAt: acceptedAt, route: route!, rfqSnapshot: rfq };
      const repository = new PostgresProcurementDispatchRepository(pool!);
      await expect(repository.enqueue(command)).resolves.toMatchObject({ dispatchId, status: "queued" });
      await expect(repository.enqueue(command)).resolves.toMatchObject({ dispatchId, status: "queued" });
      await expect(repository.enqueue({ ...command, rfqSnapshot: { ...rfq, notes: "changed payload" } })).rejects.toThrow("reused with a different payload");
      await expect(repository.enqueue({ ...command, requestedBy: outsiderId }))
        .rejects.toThrow("Forbidden: active project editor membership required");

      // A later supplier-offer revision must not rewrite an already queued RFQ snapshot.
      const revisedRfq = {
        ...rfq,
        lines: rfq.lines.map((line) => ({
          ...line, unitPriceMinor: 1499, offerSnapshot: {
            ...line.offerSnapshot!, revisionNumber: 4, priceMinor: 1499,
            deliveryTerms: "CPT", leadTimeDays: 8,
          },
        })),
      };
      await pool!.query("UPDATE buildverse_procurement_requests SET request_json=$2::jsonb WHERE id=$1",
        [rfqId, JSON.stringify(revisedRfq)]);

      const rollbackDispatchId = `dispatch-rollback-${suffix}`;
      const rollbackRfqId = `rfq-rollback-${suffix}`;
      const rollbackRfq = { ...rfq, id: rollbackRfqId };
      const triggerName = `reject_dispatch_audit_${suffix.replace(/-/g, "_")}`;
      const functionName = `reject_dispatch_audit_fn_${suffix.replace(/-/g, "_")}`;
      await pool!.query(`INSERT INTO buildverse_procurement_requests
        (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [rollbackRfqId, ownerId, projectId, supplierId, now, JSON.stringify(rollbackRfq)]);
      await pool!.query(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $dispatch_audit$
        BEGIN
          IF NEW.resource_id = '${rollbackDispatchId}' THEN
            RAISE EXCEPTION 'forced dispatch audit failure';
          END IF;
          RETURN NEW;
        END $dispatch_audit$`);
      await pool!.query(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON buildverse_market_audit_events
        FOR EACH ROW EXECUTE FUNCTION ${functionName}()`);
      await expect(repository.enqueue({ ...command, dispatchId: rollbackDispatchId,
        idempotencyKey: `idem-rollback-${suffix}`, rfqSnapshot: rollbackRfq }))
        .rejects.toThrow("forced dispatch audit failure");
      const rolledBack = await pool!.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id=$1",
        [rollbackDispatchId]);
      expect(rolledBack.rows[0].count).toBe("0");
      await pool!.query(`DROP TRIGGER ${triggerName} ON buildverse_market_audit_events`);
      await pool!.query(`DROP FUNCTION ${functionName}()`);

      const persisted = await pool!.query<{ state: string; rfq_snapshot: Record<string, unknown> }>(
        "SELECT state,rfq_snapshot FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id=$1", [dispatchId]);
      expect(persisted.rows).toHaveLength(1);
      expect(persisted.rows[0].state).toBe("queued");
      const persistedSnapshot = typeof persisted.rows[0].rfq_snapshot === "string"
        ? JSON.parse(persisted.rows[0].rfq_snapshot) : persisted.rows[0].rfq_snapshot;
      expect(persistedSnapshot).toEqual(rfq);
      expect(persistedSnapshot.lines[0].offerSnapshot).toMatchObject({
        revisionRootOfferId: `offer-root-${suffix}`, revisionNumber: 3,
        priceMinor: 1250, taxRatePercent: 19, taxIncluded: true,
        leadTimeDays: 5, deliveryRegion: "DE-Hessen", deliveryTerms: "DAP",
      });
      const currentRfq = await pool!.query<{ request_json: Record<string, unknown> }>(
        "SELECT request_json FROM buildverse_procurement_requests WHERE id=$1", [rfqId]);
      const currentSnapshot = typeof currentRfq.rows[0].request_json === "string"
        ? JSON.parse(currentRfq.rows[0].request_json) : currentRfq.rows[0].request_json;
      expect(currentSnapshot).toEqual(revisedRfq);
      expect(persistedSnapshot).not.toEqual(currentSnapshot);

      const worker = new PostgresProcurementDispatchWorkerRepository(pool!);
      const leaseExpiresAt = new Date(Date.parse(acceptedAt) + 60_000).toISOString();
      const competingClaims = await Promise.all([
        worker.claimDue({ now: acceptedAt, leaseToken: `lease-a-${suffix}`, leaseExpiresAt }),
        worker.claimDue({ now: acceptedAt, leaseToken: `lease-b-${suffix}`, leaseExpiresAt }),
      ]);
      expect(competingClaims.filter(Boolean)).toHaveLength(1);
      expect(competingClaims.filter((job) => job === null)).toHaveLength(1);
      const claimed = competingClaims.find((job) => job !== null)!;
      const leaseToken = claimed.leaseToken!;
      expect(claimed).toMatchObject({ dispatchId, state: "processing", attempt: 1 });
      const renewalAt = new Date(Date.parse(acceptedAt) + 30_000).toISOString();
      const renewedExpiry = new Date(Date.parse(renewalAt) + 60_000).toISOString();
      await expect(worker.renewLease({ dispatchId, leaseToken, now: renewalAt,
        leaseExpiresAt: renewedExpiry })).resolves.toBe(true);
      const expiredAt = new Date(Date.parse(renewedExpiry) + 1).toISOString();
      await expect(worker.renewLease({ dispatchId, leaseToken, now: expiredAt,
        leaseExpiresAt: new Date(Date.parse(expiredAt) + 60_000).toISOString() })).resolves.toBe(false);
      await expect(worker.markDelivered({ dispatchId, leaseToken,
        receipt: { providerMessageId: `stale-provider-message-${suffix}`, acceptedAt, channel: "supplier_portal" },
        processedAt: expiredAt })).rejects.toThrow("lease was lost");
      const replacementLease = `replacement-lease-${suffix}`;
      await expect(worker.claimDue({ now: expiredAt, leaseToken: replacementLease,
        leaseExpiresAt: new Date(Date.parse(expiredAt) + 60_000).toISOString() })).resolves.toBeNull();
      await expect(worker.renewLease({ dispatchId, leaseToken, now: expiredAt,
        leaseExpiresAt: new Date(Date.parse(expiredAt) + 120_000).toISOString() })).resolves.toBe(false);
      const quarantined = await pool!.query<{ state: string; lease_token: string | null; last_error_code: string }>(
        "SELECT state,lease_token,last_error_code FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id=$1",
        [dispatchId]);
      expect(quarantined.rows[0]).toEqual({
        state: "delivery_unknown", lease_token: null, last_error_code: "WORKER_LEASE_EXPIRED",
      });
      const audit = await pool!.query<{ action: string }>(
        "SELECT action FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2 ORDER BY occurred_at",
        [projectId, dispatchId]);
      expect(audit.rows.map((row) => row.action)).toEqual([
        "procurement.rfq.dispatch_queued", "procurement.rfq.delivery_unknown",
      ]);

      const retryRfq = { ...rfq, id: retryRfqId, createdBy: ownerId };
      await pool!.query(`INSERT INTO buildverse_procurement_requests
        (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [retryRfqId, ownerId, projectId, supplierId, now, JSON.stringify(retryRfq)]);
      const retryCommand = { ...command, dispatchId: retryDispatchId,
        idempotencyKey: `idem-retry-${suffix}`, rfqSnapshot: retryRfq };
      await expect(repository.enqueue(retryCommand)).resolves.toMatchObject({
        dispatchId: retryDispatchId, status: "queued",
      });
      const retryClaimAt = new Date(Date.parse(acceptedAt) + 2).toISOString();
      const retryLeaseToken = `retry-lease-${suffix}`;
      const retryClaim = await worker.claimDue({
        now: retryClaimAt, leaseToken: retryLeaseToken,
        leaseExpiresAt: new Date(Date.parse(retryClaimAt) + 60_000).toISOString(),
      });
      expect(retryClaim).toMatchObject({
        dispatchId: retryDispatchId, state: "processing", attempt: 1,
      });
      const failedAt = new Date(Date.parse(retryClaimAt) + 1).toISOString();
      const nextAttemptAt = new Date(Date.parse(failedAt) + 60_000).toISOString();
      await expect(worker.markFailed({
        dispatchId: retryDispatchId, leaseToken: retryLeaseToken,
        errorCode: "supplier_gateway_temporarily_unavailable",
        retryable: true, failedAt, nextAttemptAt,
      })).resolves.toMatchObject({
        state: "retryable_failed", availableAt: nextAttemptAt,
        leaseToken: null, leaseExpiresAt: null,
        lastErrorCode: "supplier_gateway_temporarily_unavailable",
      });
      const retryDeliveryLease = `retry-delivery-lease-${suffix}`;
      const retryDeliveryClaim = await worker.claimDue({
        now: nextAttemptAt, leaseToken: retryDeliveryLease,
        leaseExpiresAt: new Date(Date.parse(nextAttemptAt) + 60_000).toISOString(),
      });
      expect(retryDeliveryClaim).toMatchObject({ dispatchId: retryDispatchId, state: "processing", attempt: 2 });
      await expect(worker.markDelivered({
        dispatchId: retryDispatchId, leaseToken: retryDeliveryLease,
        receipt: { providerMessageId: `retry-provider-message-${suffix}`, acceptedAt: nextAttemptAt, channel: "supplier_portal" },
        processedAt: new Date(Date.parse(nextAttemptAt) + 1).toISOString(),
      })).resolves.toMatchObject({ state: "delivered", providerMessageId: `retry-provider-message-${suffix}` });
      const retryAudit = await pool!.query<{ action: string; details: Record<string, unknown> }>(
        "SELECT action,details FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2 ORDER BY occurred_at",
        [projectId, retryDispatchId]);
      expect(retryAudit.rows).toHaveLength(3);
      expect(retryAudit.rows.map((row) => row.action)).toEqual([
        "procurement.rfq.dispatch_queued", "procurement.rfq.retry_scheduled", "procurement.rfq.delivered",
      ]);
      expect(typeof retryAudit.rows[1].details === "string" ? JSON.parse(retryAudit.rows[1].details) : retryAudit.rows[1].details).toMatchObject({
        errorCode: "supplier_gateway_temporarily_unavailable", nextAttemptAt,
      });
    } finally {
      await pool!.query("DELETE FROM buildverse_market_audit_events WHERE project_id=$1", [projectId]);
      await pool!.query("DELETE FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id = ANY($1::text[])", [[dispatchId, retryDispatchId, `dispatch-rollback-${suffix}`]]);
      await pool!.query("DELETE FROM buildverse_procurement_requests WHERE id = ANY($1::text[])", [[rfqId, retryRfqId, `rfq-rollback-${suffix}`]]);
      await pool!.query("DELETE FROM buildverse_supplier_delivery_routes WHERE id=$1", [routeId]);
      await cleanupLegallyVerifiedSupplier(supplierId);
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id=$1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id=$1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, outsiderId]]);
    }
  });


  it("keeps two-person RFQ attestations quarantined in live PostgreSQL and rolls back failed confirmation audits", async () => {
    const suffix = randomUUID();
    const ownerId = `resolution-owner-${suffix}`;
    const adminId = `resolution-admin-${suffix}`;
    const projectId = `resolution-project-${suffix}`;
    const supplierId = `resolution-supplier-${suffix}`;
    const rfqId = `resolution-rfq-${suffix}`;
    const dispatchId = `resolution-dispatch-${suffix}`;
    const rollbackRfqId = `resolution-rollback-rfq-${suffix}`;
    const rollbackDispatchId = `resolution-rollback-dispatch-${suffix}`;
    const now = new Date().toISOString();
    const evidenceReference = `supplier-case:${suffix}`;
    const repository = new PostgresProcurementDispatchResolutionRepository(pool!);
    const memberships = new PostgresProjectMembershipService(pool!);
    const insertDispatch = async (id: string, requestId: string) => {
      const rfq = { id: requestId, ownerId, projectId, supplierId, status: "draft", createdAt: now, createdBy: ownerId, sentAt: null, lines: [] };
      await pool!.query(
        `INSERT INTO buildverse_procurement_requests
          (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
         VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [requestId, ownerId, projectId, supplierId, now, JSON.stringify(rfq)],
      );
      await pool!.query(
        `INSERT INTO buildverse_procurement_dispatch_outbox
          (dispatch_id,idempotency_key,owner_id,project_id,rfq_id,requested_by,requested_at,supplier_id,
           route_id,channel,route_snapshot,rfq_snapshot,state,available_at,last_error_code,updated_at)
         VALUES ($1,$2,$3,$4,$5,$3,$6,$7,$8,'edi','{}'::jsonb,$9::jsonb,
           'delivery_unknown',$6,'DELIVERY_OUTCOME_UNKNOWN',$6)`,
        [id,`idem-${id}`,ownerId,projectId,requestId,now,supplierId,`route-${suffix}`,JSON.stringify(rfq)],
      );
    };
    try {
      await pool!.query(
        `INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status)
         VALUES ($1,$2,$3,'active'),($4,$5,$6,'active')`,
        [ownerId,`${suffix}.owner@buildverse.resolution`,"a".repeat(64),
         adminId,`${suffix}.admin@buildverse.resolution`,"b".repeat(64)],
      );
      await new PostgresProjectRepository(pool!, () => projectId).create({
        ownerId, name: "Two-person RFQ resolution integration", type: "private_house",
      });
      await memberships.grant({ actorUserId: ownerId, targetUserId: adminId, projectId, role: "admin" });
      await insertLegallyVerifiedSupplier({
        supplierId, legalName: `Resolution Supplier ${suffix}`, displayName: "Resolution Supplier",
        countryCode: "DE", registrationNumber: `HRB-RESOLUTION-${suffix}`,
        evidenceReference: `integration-evidence:${suffix}`, verifiedAt: now,
      });
      await insertDispatch(dispatchId,rfqId);
      await insertDispatch(rollbackDispatchId,rollbackRfqId);

      const first = await repository.submitApproval({
        dispatchId,ownerId,projectId,actorId:ownerId,
        resolution:{decision:"confirm_not_delivered",evidenceReference},occurredAt:now,
      });
      expect(first).toMatchObject({status:"pending_second_approval",resultingState:"delivery_unknown",requestedBy:ownerId,confirmedBy:null});
      await expect(repository.submitApproval({
        dispatchId,ownerId,projectId,actorId:ownerId,
        resolution:{decision:"confirm_not_delivered",evidenceReference},occurredAt:now,
      })).rejects.toThrow("different project administrator");
      await expect(repository.submitApproval({
        dispatchId,ownerId,projectId,actorId:adminId,
        resolution:{decision:"confirm_not_delivered",evidenceReference:"different-evidence"},occurredAt:now,
      })).rejects.toThrow("match the first decision and evidence");

      const second = await repository.submitApproval({
        dispatchId,ownerId,projectId,actorId:adminId,
        resolution:{decision:"confirm_not_delivered",evidenceReference},occurredAt:now,
      });
      expect(second).toMatchObject({
        status:"awaiting_provider_verification",resultingState:"delivery_unknown",
        requestedBy:ownerId,confirmedBy:adminId,
      });
      await expect(repository.submitApproval({
        dispatchId,ownerId,projectId,actorId:adminId,
        resolution:{decision:"confirm_not_delivered",evidenceReference},occurredAt:now,
      })).rejects.toThrow("already been completed");
      const persisted = await pool!.query<{state:string;confirmed_by:string|null;decision:string; evidence_reference:string}>(
        `SELECT o.state,r.confirmed_by,r.decision,r.evidence_reference
           FROM buildverse_procurement_dispatch_outbox o
           JOIN buildverse_procurement_dispatch_resolution_reviews r USING(dispatch_id)
          WHERE o.dispatch_id=$1`,[dispatchId],
      );
      expect(persisted.rows[0]).toEqual({
        state:"delivery_unknown",confirmed_by:adminId,
        decision:"confirm_not_delivered",evidence_reference:evidenceReference,
      });
      const audit = await pool!.query<{action:string}>(
        "SELECT action FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2 ORDER BY event_id",
        [projectId,dispatchId],
      );
      expect(audit.rows.map(row=>row.action)).toEqual([
        "procurement.rfq.resolution_first_approval",
        "procurement.rfq.resolution_second_approval",
        "procurement.rfq.operator_attestation_completed",
      ]);

      const triggerSuffix = suffix.replace(/-/g,"_");
      const functionName = `reject_resolution_audit_${triggerSuffix}`;
      const triggerName = `reject_resolution_audit_trigger_${triggerSuffix}`;
      await pool!.query(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $resolution_audit$
        BEGIN
          IF NEW.resource_id = '${rollbackDispatchId}' AND NEW.action = 'procurement.rfq.resolution_second_approval' THEN
            RAISE EXCEPTION 'forced resolution audit failure';
          END IF;
          RETURN NEW;
        END $resolution_audit$`);
      await pool!.query(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON buildverse_market_audit_events
        FOR EACH ROW EXECUTE FUNCTION ${functionName}()`);
      await repository.submitApproval({
        dispatchId:rollbackDispatchId,ownerId,projectId,actorId:ownerId,
        resolution:{decision:"confirm_not_delivered",evidenceReference},occurredAt:now,
      });
      await expect(repository.submitApproval({
        dispatchId:rollbackDispatchId,ownerId,projectId,actorId:adminId,
        resolution:{decision:"confirm_not_delivered",evidenceReference},occurredAt:now,
      })).rejects.toThrow("forced resolution audit failure");
      await pool!.query(`DROP TRIGGER ${triggerName} ON buildverse_market_audit_events`);
      await pool!.query(`DROP FUNCTION ${functionName}()`);
      const rolledBack = await pool!.query<{confirmed_by:string|null;actions:string[]}>(
        `SELECT r.confirmed_by,
          ARRAY(SELECT a.action FROM buildverse_market_audit_events a
                 WHERE a.project_id=r.project_id AND a.resource_id=r.dispatch_id ORDER BY a.event_id) AS actions
           FROM buildverse_procurement_dispatch_resolution_reviews r WHERE r.dispatch_id=$1`,
        [rollbackDispatchId],
      );
      expect(rolledBack.rows[0]).toEqual({
        confirmed_by:null,actions:["procurement.rfq.resolution_first_approval"],
      });
      const rollbackOutbox = await pool!.query<{state:string}>(
        "SELECT state FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id=$1",[rollbackDispatchId],
      );
      expect(rollbackOutbox.rows[0]?.state).toBe("delivery_unknown");
    } finally {
      await pool!.query("DELETE FROM buildverse_market_audit_events WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_procurement_dispatch_resolution_reviews WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_procurement_dispatch_outbox WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_procurement_requests WHERE project_id=$1",[projectId]);
      await pool!.query(
        `UPDATE buildverse_supplier_delivery_routes
            SET provider_identity=NULL,identity_verification_id=NULL,identity_verified_at=NULL,
                identity_verification_method=NULL,identity_evidence_reference=NULL,identity_verified_by_system=NULL
          WHERE supplier_id=$1`,
        [supplierId],
      );
      await pool!.query(
        `UPDATE buildverse_supplier_delivery_routes
            SET provider_identity=NULL,identity_verification_id=NULL,identity_verified_at=NULL,
                identity_verification_method=NULL,identity_evidence_reference=NULL,identity_verified_by_system=NULL
          WHERE supplier_id=$1`,
        [supplierId],
      );
      await pool!.query(
        `UPDATE buildverse_supplier_delivery_routes
            SET provider_identity=NULL,identity_verification_id=NULL,identity_verified_at=NULL,
                identity_verification_method=NULL,identity_evidence_reference=NULL,identity_verified_by_system=NULL
          WHERE supplier_id=$1`,
        [supplierId],
      );
      await pool!.query("DELETE FROM buildverse_supplier_route_identity_verifications WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_delivery_routes WHERE supplier_id=$1",[supplierId]);
      await cleanupLegallyVerifiedSupplier(supplierId);
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])",[[ownerId,adminId]]);
    }
  });


  it("records supplier quotes only against delivered RFQ receipts with immutable idempotent audit in live PostgreSQL", async () => {
    const suffix=randomUUID();
    const ownerId=`quote-owner-${suffix}`;
    const projectId=`quote-project-${suffix}`;
    const supplierId=`quote-supplier-${suffix}`;
    const rfqId=`quote-rfq-${suffix}`;
    const dispatchId=`quote-dispatch-${suffix}`;
    const base=Date.now();
    const createdAt=new Date(base-30_000).toISOString();
    const sentAt=new Date(base-10_000).toISOString();
    const receivedAt=new Date(base-5_000).toISOString();
    const recordedAt=new Date(base).toISOString();
    const validUntil=new Date(base+86_400_000).toISOString();
    const rfq={
      id:rfqId,ownerId,projectId,supplierId,currency:"EUR",status:"draft" as const,
      createdAt,createdBy:ownerId,sentAt:null,notes:"",
      lines:[{id:"rfq-line-1",requirementId:"requirement-1",elementGlobalId:"0A1_b2C3d4E5f6G7h8I9jK",
        productId:"quote-product-1",offerId:"quote-offer-1",quantity:10,unit:"m3",
        unitPriceMinor:15000,currency:"EUR",supplierId,
        offerSnapshot:{
          offerId:"quote-offer-1",revisionRootOfferId:"quote-offer-root-1",revisionNumber:3,
          supplierId,productId:"quote-product-1",sourceType:"supplier_portal",
          sourceReference:"supplier-offer:quote-1",observedAt:createdAt,validUntil,
          priceMinor:15000,currency:"EUR",unit:"m3",taxRatePercent:19,taxIncluded:false,
          availability:"in_stock",leadTimeDays:4,deliveryRegion:"DE-Hessen",
          deliveryTerms:"DAP",verificationStatus:"verified",
          evidenceUri:null,evidenceDocumentId:null,evidenceSha256:null,
        }}],
    };
    const quote={
      id:`supplier-quote-${suffix}`,rfqId,supplierId,currency:"EUR",
      sourceReference:`supplier-portal:response-${suffix}`,issuedAt:sentAt,receivedAt,validUntil,notes:"",
      lines:[{id:"supplier-quote-line-1",rfqLineId:"rfq-line-1",productId:"quote-product-1",
        quantity:10,unit:"m3",unitPriceMinor:15000,taxRatePercent:19,taxIncluded:false,leadTimeDays:4}],
    };
    const repository=new PostgresSupplierQuoteRepository(pool!);
    try {
      await pool!.query(
        `INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status)
         VALUES($1,$2,$3,'active')`,
        [ownerId,`${suffix}@buildverse.quote-intake`,"c".repeat(64)],
      );
      await new PostgresProjectRepository(pool!,()=>projectId).create({
        ownerId,name:"Supplier quote intake integration",type:"private_house",
      });
      await insertLegallyVerifiedSupplier({
        supplierId, legalName: `Quote Supplier ${suffix}`, displayName: "Quote Supplier",
        countryCode: "DE", registrationNumber: `HRB-QUOTE-${suffix}`,
        evidenceReference: `quote-evidence:${suffix}`, verifiedAt: createdAt,
      });
      await pool!.query(
        `INSERT INTO buildverse_procurement_requests
          (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
         VALUES($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [rfqId,ownerId,projectId,supplierId,createdAt,JSON.stringify(rfq)],
      );
      await pool!.query(
        `INSERT INTO buildverse_procurement_dispatch_outbox
          (dispatch_id,idempotency_key,owner_id,project_id,rfq_id,requested_by,requested_at,supplier_id,
           route_id,channel,route_snapshot,rfq_snapshot,state,attempt,available_at,provider_message_id,delivered_at,updated_at)
         VALUES($1,$2,$3,$4,$5,$3,$6,$7,$8,'supplier_portal','{}'::jsonb,$9::jsonb,
           'delivered',1,$6,$10,$11,$11)`,
        [dispatchId,`dispatch-idem-${suffix}`,ownerId,projectId,rfqId,sentAt,supplierId,
          `route-${suffix}`,JSON.stringify(rfq),`provider-message-${suffix}`,sentAt],
      );
      const dependencies={rfqs:repository,quotes:repository,authorize:async()=>true};
      const first=await recordSupplierQuote({
        idempotencyKey:`quote-idem-${suffix}`,ownerId,projectId,recordedBy:ownerId,recordedAt,quote,
      },dependencies);
      expect(first.assessment.status).toBe("review_required");
      expect(first.rfq.status).toBe("sent");
      expect(first.rfq.sentAt).toBe(sentAt);
      expect(first.rfq.lines[0]?.offerSnapshot).toMatchObject({
        revisionRootOfferId:"quote-offer-root-1",revisionNumber:3,priceMinor:15000,
        taxRatePercent:19,taxIncluded:false,leadTimeDays:4,deliveryRegion:"DE-Hessen",deliveryTerms:"DAP",
      });

      const replay=await recordSupplierQuote({
        idempotencyKey:`quote-idem-${suffix}`,ownerId,projectId,recordedBy:ownerId,
        recordedAt:new Date(base+1000).toISOString(),quote,
      },dependencies);
      expect(replay.recordedAt).toBe(recordedAt);
      await expect(recordSupplierQuote({
        idempotencyKey:`quote-idem-${suffix}`,ownerId,projectId,recordedBy:ownerId,
        recordedAt:new Date(base+2000).toISOString(),quote:{...quote,sourceReference:"changed-source"},
      },dependencies)).rejects.toThrow("idempotency key was reused with a different payload");

      const persisted=await repository.getById(ownerId,projectId,quote.id);
      expect(persisted).toMatchObject({
        quote:{id:quote.id}, rfq:{id:rfqId,status:"sent",sentAt}, assessment:{status:"review_required"},
      });
      expect(persisted?.rfq.lines[0]?.offerSnapshot).toMatchObject({
        revisionRootOfferId:"quote-offer-root-1",revisionNumber:3,priceMinor:15000,
        taxRatePercent:19,leadTimeDays:4,deliveryRegion:"DE-Hessen",deliveryTerms:"DAP",
      });
      const audit=await pool!.query<{action:string}>(
        "SELECT action FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2",
        [projectId,quote.id],
      );
      expect(audit.rows.map(row=>row.action)).toEqual(["market.supplier_quote.recorded"]);
      const count=await pool!.query<{count:string}>(
        "SELECT count(*)::text AS count FROM buildverse_supplier_quote_assessments WHERE owner_id=$1 AND project_id=$2",
        [ownerId,projectId],
      );
      expect(count.rows[0]?.count).toBe("1");
      const orders = new PostgresPurchaseOrderRepository(pool!);
      const approvedAt = new Date(base + 2000).toISOString();
      const order = await orders.approveFromQuote({
        id: `purchase-order-${suffix}`, ownerId, projectId, quoteId: quote.id, rfqId,
        actorId: ownerId, approvedAt, idempotencyKey: "order-idem-" + suffix,
        rationale: "Проверены налоговые условия, срок поставки и коммерческие риски предложения.",
      });
      expect(order).toMatchObject({
        rfqId, quoteId: quote.id, supplierId, status: "approved_pending_dispatch",
        approvedBy: ownerId, approvedAt,
      });
      // Contract drafting is a separate, idempotent step and never marks the contract executed.
      const contracts = new PostgresCommercialContractRepository(pool!);
      const contractInput = {
        id: `commercial-contract-${suffix}`, ownerId, projectId, purchaseOrderId: order.id,
        actorId: ownerId, createdAt: new Date(base + 2500).toISOString(),
        idempotencyKey: `commercial-contract-idem-${suffix}`,
      };
      const contract = await contracts.createDraftFromPurchaseOrder(contractInput);
      expect(contract).toMatchObject({
        id: contractInput.id, ownerId, projectId, purchaseOrderId: order.id, supplierId,
        status: "draft", currentVersion: 1, createdBy: ownerId,
        version: {
          contractId: contractInput.id, versionNumber: 1, sourcePurchaseOrderId: order.id,
          snapshot: { id: order.id, status: "approved_pending_dispatch", rfqId, quoteId: quote.id },
        },
      });
      expect(contract.version.snapshotSha256).toMatch(/^[a-f0-9]{64}$/);
      const [contractReplayA, contractReplayB] = await Promise.all([
        contracts.createDraftFromPurchaseOrder(contractInput),
        contracts.createDraftFromPurchaseOrder(contractInput),
      ]);
      expect(contractReplayA.id).toBe(contract.id);
      expect(contractReplayB.id).toBe(contract.id);
      await expect(contracts.createDraftFromPurchaseOrder({
        ...contractInput, id: `different-contract-${suffix}`,
        purchaseOrderId: `different-po-${suffix}`, idempotencyKey: contractInput.idempotencyKey,
      })).rejects.toThrow("idempotency key was reused with a different payload");
      await expect(contracts.createDraftFromPurchaseOrder({
        ...contractInput, id: `duplicate-contract-${suffix}`,
        idempotencyKey: `different-contract-idem-${suffix}`,
      })).rejects.toThrow("already exists for this purchase order");
      const listedContracts = await contracts.listForProject({ ownerId, projectId, actorId: ownerId });
      expect(listedContracts).toMatchObject([{
        id: contract.id, status: "draft", currentVersion: 1,
        version: { snapshotSha256: contract.version.snapshotSha256 },
      }]);
      await expect(contracts.listForProject({
        ownerId, projectId, actorId: `unauthorized-${suffix}`,
      })).rejects.toThrow("Forbidden: active project membership required");
      const storedContractVersion = await pool!.query<{ snapshot_json: Record<string, unknown>; snapshot_sha256: string }>(
        "SELECT snapshot_json,snapshot_sha256 FROM buildverse_commercial_contract_versions WHERE contract_id=$1 AND version_number=1",
        [contract.id],
      );
      expect(storedContractVersion.rows[0]?.snapshot_json).toMatchObject({
        id: order.id, rfqSnapshot: { id: rfqId }, quoteSnapshot: { id: quote.id },
      });
      expect(storedContractVersion.rows[0]?.snapshot_sha256.trim()).toBe(contract.version.snapshotSha256);
      await expect(pool!.query(
        "UPDATE buildverse_commercial_contract_versions SET snapshot_sha256=$2 WHERE contract_id=$1",
        [contract.id, "0".repeat(64)],
      )).rejects.toThrow("Commercial contract versions are immutable");
      await expect(pool!.query(
        "DELETE FROM buildverse_commercial_contract_versions WHERE contract_id=$1",
        [contract.id],
      )).rejects.toThrow("Commercial contract versions are immutable");
      const contractAudit = await pool!.query<{ action: string }>(
        "SELECT action FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_type='commercial_contract' AND resource_id=$2",
        [projectId, contract.id],
      );
      expect(contractAudit.rows.map(row => row.action)).toEqual(["market.commercial_contract.draft_created"]);

      expect(order.rfqSnapshot.lines[0]?.offerSnapshot).toMatchObject({
        revisionRootOfferId:"quote-offer-root-1",revisionNumber:3,priceMinor:15000,
        taxRatePercent:19,leadTimeDays:4,deliveryRegion:"DE-Hessen",deliveryTerms:"DAP",
      });
      const storedOrder = await pool!.query<{ status: string; quote_snapshot_json: unknown }>(
        "SELECT status,quote_snapshot_json FROM buildverse_purchase_orders WHERE id=$1",
        [order.id],
      );
      expect(storedOrder.rows[0]?.status).toBe("approved_pending_dispatch");
      expect(storedOrder.rows[0]?.quote_snapshot_json).toBeTruthy();
      const orderRouteId = `order-route-${suffix}`;
      await pool!.query(
        `INSERT INTO buildverse_supplier_delivery_routes
          (id,supplier_id,channel,verified_at,valid_until,active,route_json)
         VALUES($1,$2,'supplier_portal',$3,$4,TRUE,$5::jsonb)`,
        [orderRouteId,supplierId,approvedAt,new Date(Date.parse(approvedAt)+86_400_000).toISOString(),
          JSON.stringify({providerConfigRef:`integration-order-route:${suffix}`})],
      );
      const routeVerificationId = `route-verification-${suffix}`;
      const routeEvidenceReference = `integration-route-evidence:${suffix}`;
      await pool!.query(
        `INSERT INTO buildverse_supplier_route_identity_verifications
          (verification_id,supplier_id,route_id,requested_by,challenge_digest,status,provider_identity,
           verification_method,evidence_reference,verified_by_system,expires_at,verified_at)
         VALUES($1,$2,$3,$4,$5,'verified',$6,$7,$8,$9,$10,$11)`,
        [routeVerificationId,supplierId,orderRouteId,ownerId,"b".repeat(64),"supplier.integration.example",
          "integration-provider-challenge",routeEvidenceReference,"integration-test-verifier",
          new Date(Date.parse(approvedAt)+86_400_000).toISOString(),approvedAt],
      );
      await pool!.query(
        `UPDATE buildverse_supplier_delivery_routes
            SET provider_identity=$2,identity_verification_id=$3,identity_verified_at=$4,
                identity_verification_method=$5,identity_evidence_reference=$6,identity_verified_by_system=$7
          WHERE id=$1 AND supplier_id=$8`,
        [orderRouteId,"supplier.integration.example",routeVerificationId,approvedAt,
          "integration-provider-challenge",routeEvidenceReference,"integration-test-verifier",supplierId],
      );
      await expect(pool!.query(
        `INSERT INTO buildverse_purchase_order_dispatch_outbox
          (dispatch_id,owner_id,project_id,purchase_order_id,supplier_id,route_id,channel,
           idempotency_key,payload_sha256,requested_by,requested_at,route_snapshot_json,order_snapshot_json)
         VALUES($1,$2,$3,$4,$5,$6,'edi',$7,$8,$9,$10,$11::jsonb,$12::jsonb)`,
        [`mismatched-route-${suffix}`,ownerId,projectId,order.id,supplierId,orderRouteId,
          `mismatch-idem-${suffix}`,"a".repeat(64),ownerId,approvedAt,{channel:"edi"},
          {purchaseOrderId:order.id}],
      )).rejects.toMatchObject({code:"23503"});
      const orderDispatches = new PostgresPurchaseOrderDispatchRepository(pool!);
      const dispatchCommand = {
        dispatchId: `purchase-order-dispatch-${suffix}`,
        idempotencyKey: `purchase-order-dispatch-idem-${suffix}`,
        ownerId, projectId, requestedBy: ownerId, requestedAt: new Date(base + 4000).toISOString(),
        purchaseOrderId: order.id, routeId: orderRouteId,
      };
      const queuedDispatch = await orderDispatches.enqueue(dispatchCommand);
      expect(queuedDispatch).toMatchObject({
        dispatchId: dispatchCommand.dispatchId, purchaseOrderId: order.id,
        supplierId, routeId: orderRouteId, channel: "supplier_portal", state: "queued",
        orderSnapshot: { id: order.id, status: "approved_pending_dispatch" },
        routeSnapshot: { routeId: orderRouteId, supplierId, channel: "supplier_portal", active: true },
      });
      expect(queuedDispatch.orderSnapshot.rfqSnapshot.lines[0]?.offerSnapshot).toMatchObject({
        revisionRootOfferId:"quote-offer-root-1",revisionNumber:3,priceMinor:15000,
        taxRatePercent:19,leadTimeDays:4,deliveryRegion:"DE-Hessen",deliveryTerms:"DAP",
      });
      const storedDispatchSnapshot=await pool!.query<{order_snapshot_json:unknown}>(
        "SELECT order_snapshot_json FROM buildverse_purchase_order_dispatch_outbox WHERE dispatch_id=$1",
        [dispatchCommand.dispatchId],
      );
      const persistedOrderSnapshot=typeof storedDispatchSnapshot.rows[0]?.order_snapshot_json==="string"
        ? JSON.parse(storedDispatchSnapshot.rows[0].order_snapshot_json)
        : storedDispatchSnapshot.rows[0]?.order_snapshot_json;
      expect(persistedOrderSnapshot.rfqSnapshot.lines[0].offerSnapshot).toMatchObject({
        revisionRootOfferId:"quote-offer-root-1",revisionNumber:3,priceMinor:15000,
        taxRatePercent:19,leadTimeDays:4,deliveryRegion:"DE-Hessen",deliveryTerms:"DAP",
      });
      const listedDispatches = await orderDispatches.listForProject({ ownerId, projectId, actorId: ownerId });
      expect(listedDispatches).toMatchObject([{
        dispatchId: dispatchCommand.dispatchId, purchaseOrderId: order.id,
        routeId: orderRouteId, state: "queued",
      }]);
      await expect(orderDispatches.listForProject({
        ownerId, projectId, actorId: `unauthorized-${suffix}`,
      })).rejects.toThrow("Forbidden: active project membership required");
      const replayedDispatch = await orderDispatches.enqueue({
        ...dispatchCommand, dispatchId: `different-retry-id-${suffix}`,
        requestedAt: new Date(base + 5000).toISOString(),
      });
      expect(replayedDispatch.dispatchId).toBe(dispatchCommand.dispatchId);
      await expect(orderDispatches.enqueue({
        ...dispatchCommand, routeId: `different-route-${suffix}`,
        idempotencyKey: dispatchCommand.idempotencyKey,
      })).rejects.toThrow("idempotency key was reused with a different payload");
      await expect(orderDispatches.enqueue({
        ...dispatchCommand, dispatchId: `invalid-route-dispatch-${suffix}`,
        idempotencyKey: `invalid-route-idem-${suffix}`, routeId: `missing-route-${suffix}`,
      })).rejects.toThrow("Verified active supplier delivery route not found");
      await expect(orderDispatches.enqueue({
        ...dispatchCommand, dispatchId: `unauthorized-dispatch-${suffix}`,
        idempotencyKey: `unauthorized-idem-${suffix}`, requestedBy: `unauthorized-${suffix}`,
      })).rejects.toThrow("Forbidden: active project editor membership required");
      const purchaseOrderWorker = new PostgresPurchaseOrderDispatchWorkerRepository(pool!);
      const workerNow = new Date(Date.parse(dispatchCommand.requestedAt) + 1000).toISOString();
      const workerLeaseExpiry = new Date(Date.parse(workerNow) + 60_000).toISOString();

      // A legal verification may expire after enqueue but before the worker claims the job.
      // Detach the supplier's composite FK first, then expire the immutable evidence record.
      const expiredLegalUntil = new Date(Date.parse(workerNow) - 1000).toISOString();
      const expiredEvidence = await pool!.query<{legal_verification_id:string;legal_verification_source:string;legal_verification_checked_at:Date|string}>(
        "SELECT legal_verification_id,legal_verification_source,legal_verification_checked_at FROM buildverse_market_suppliers WHERE id=$1",
        [supplierId],
      );
      const legalEvidenceId = expiredEvidence.rows[0]!.legal_verification_id;
      const legalEvidenceSource = expiredEvidence.rows[0]!.legal_verification_source;
      const legalEvidenceCheckedAt = expiredEvidence.rows[0]!.legal_verification_checked_at;
      await pool!.query(
        `UPDATE buildverse_market_suppliers
            SET verification_status='pending',legal_verification_id=NULL,legal_verification_result=NULL,
                legal_verification_source=NULL,legal_verification_checked_at=NULL,legal_verification_valid_until=NULL
          WHERE id=$1`, [supplierId],
      );
      await pool!.query(
        "UPDATE buildverse_supplier_legal_verifications SET valid_until=$2 WHERE verification_id=$1",
        [legalEvidenceId,expiredLegalUntil],
      );
      const blockedByExpiredLegalEvidence = await purchaseOrderWorker.claimDue({
        now: workerNow, leaseToken: `expired-legal-worker-${suffix}`,
        leaseExpiresAt: workerLeaseExpiry,
      });
      expect(blockedByExpiredLegalEvidence).toMatchObject({
        dispatchId: dispatchCommand.dispatchId, state: "processing",
        routeSnapshot: { active: false },
      });
      // The worker can claim for controlled failure handling, but the job carries a closed route.
      // Restore only the isolated test fixture so the subsequent happy-path assertions still run.
      await pool!.query(
        "UPDATE buildverse_supplier_legal_verifications SET valid_until=$2 WHERE verification_id=$1",
        [legalEvidenceId,new Date(Date.parse(workerNow)+86_400_000).toISOString()],
      );
      const restoredLegalUntil = new Date(Date.parse(workerNow)+86_400_000).toISOString();
      await pool!.query(
        `UPDATE buildverse_market_suppliers
            SET verification_status='verified',legal_verification_id=$2,legal_verification_result='verified',
                legal_verification_source=$3,legal_verification_checked_at=$4,legal_verification_valid_until=$5
          WHERE id=$1`,
        [supplierId,legalEvidenceId,legalEvidenceSource,legalEvidenceCheckedAt,restoredLegalUntil],
      );
      await pool!.query(
        `UPDATE buildverse_purchase_order_dispatch_outbox
            SET state='queued',attempt=0,lease_token=NULL,lease_expires_at=NULL,available_at=$2
          WHERE dispatch_id=$1`,
        [dispatchCommand.dispatchId,workerNow],
      );

      const claimedOrderDispatch = await purchaseOrderWorker.claimDue({
        now: workerNow, leaseToken: `po-worker-lease-${suffix}`, leaseExpiresAt: workerLeaseExpiry,
      });
      expect(claimedOrderDispatch).toMatchObject({
        dispatchId: dispatchCommand.dispatchId, state: "processing", attempt: 1,
        routeSnapshot: { active: true, channel: "supplier_portal" },
      });
      await expect(purchaseOrderWorker.renewLease({
        dispatchId: dispatchCommand.dispatchId, leaseToken: `po-worker-lease-${suffix}`,
        now: new Date(Date.parse(workerNow) + 1000).toISOString(),
        leaseExpiresAt: new Date(Date.parse(workerNow) + 120_000).toISOString(),
      })).resolves.toBe(true);
      await expect(purchaseOrderWorker.renewLease({
        dispatchId: dispatchCommand.dispatchId, leaseToken: "stale-worker-token",
        now: new Date(Date.parse(workerNow) + 2000).toISOString(),
        leaseExpiresAt: new Date(Date.parse(workerNow) + 180_000).toISOString(),
      })).resolves.toBe(false);
      const deliveredOrderDispatch = await purchaseOrderWorker.markDelivered({
        dispatchId: dispatchCommand.dispatchId, leaseToken: `po-worker-lease-${suffix}`,
        receipt: {
          providerMessageId: `po-provider-message-${suffix}`,
          acceptedAt: new Date(Date.parse(workerNow) + 2500).toISOString(),
          channel: "supplier_portal",
          providerIdentity:"supplier.example",
          verificationMethod:"signed-portal-receipt",
          evidenceReference:"sha256:po-order-receipt",
          verifiedAt:new Date(Date.parse(workerNow) + 2700).toISOString(),
        },
        processedAt: new Date(Date.parse(workerNow) + 3000).toISOString(),
      });
      expect(deliveredOrderDispatch).toMatchObject({ state: "delivered", providerMessageId: `po-provider-message-${suffix}` });
      await pool!.query(
        `UPDATE buildverse_purchase_order_dispatch_outbox
            SET state='processing',provider_message_id=NULL,delivered_at=NULL,
                lease_token=$2,lease_expires_at=$3
          WHERE dispatch_id=$1`,
        [dispatchCommand.dispatchId,`expired-po-worker-lease-${suffix}`,new Date(Date.parse(workerNow)-1000).toISOString()],
      );
      await expect(purchaseOrderWorker.claimDue({
        now: new Date(Date.parse(workerNow)+5000).toISOString(),
        leaseToken: `replacement-po-worker-${suffix}`,
        leaseExpiresAt: new Date(Date.parse(workerNow)+65000).toISOString(),
      })).resolves.toBeNull();
      const quarantinedOrderDispatch = await pool!.query<{state:string;last_error_code:string}>(
        "SELECT state,last_error_code FROM buildverse_purchase_order_dispatch_outbox WHERE dispatch_id=$1",
        [dispatchCommand.dispatchId],
      );
      expect(quarantinedOrderDispatch.rows[0]).toMatchObject({
        state:"delivery_unknown",last_error_code:"WORKER_LEASE_EXPIRED",
      });
      const restoredDispatches = await orderDispatches.listForProject({ ownerId, projectId, actorId: ownerId });
      expect(restoredDispatches).toMatchObject([{ dispatchId: dispatchCommand.dispatchId, state: "delivery_unknown" }]);
      const dispatchAudit = await pool!.query<{ action: string }>(
        "SELECT action FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_type='purchase_order_dispatch'",
        [projectId],
      );
      expect(dispatchAudit.rows.map(row => row.action)).toEqual(expect.arrayContaining([
        "market.purchase_order.dispatch_queued","market.purchase_order.message_delivered",
        "market.purchase_order.delivery_unknown",
      ]));
      const listedOrders = await orders.listForProject({ ownerId, projectId, actorId: ownerId });
      expect(listedOrders).toMatchObject([{
        id: order.id, rfqId, quoteId: quote.id, supplierId,
        status: "approved_pending_dispatch", approvedBy: ownerId,
      }]);
      await expect(orders.listForProject({
        ownerId, projectId, actorId: `unauthorized-${suffix}`,
      })).rejects.toThrow("Forbidden: active project membership required");
      await expect(orders.approveFromQuote({
        id: `duplicate-order-${suffix}`, ownerId, projectId, quoteId: quote.id, rfqId,
        actorId: ownerId, approvedAt: new Date(base + 3000).toISOString(), idempotencyKey: "order-idem-" + suffix,
        rationale: "Проверены налоговые условия, срок поставки и коммерческие риски предложения.",
      })).resolves.toMatchObject({ id: order.id, status: "approved_pending_dispatch" });
      await expect(orders.approveFromQuote({
        id: "changed-order-" + suffix, ownerId, projectId, quoteId: quote.id, rfqId,
        actorId: ownerId, approvedAt, idempotencyKey: "order-idem-" + suffix,
        rationale: "Другая причина повторного утверждения закупки.",
      })).rejects.toThrow("idempotency key was reused with a different payload");
      await expect(orders.approveFromQuote({
        id: "changed-rfq-order-" + suffix, ownerId, projectId, quoteId: quote.id, rfqId: "different-rfq-" + suffix,
        actorId: ownerId, approvedAt, idempotencyKey: "order-idem-" + suffix,
        rationale: "Проверены налоговые условия, срок поставки и коммерческие риски предложения.",
      })).rejects.toThrow("idempotency key was reused with a different payload");
      const orderAudit = await pool!.query<{ action: string }>(
        "SELECT action FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_type='purchase_order'",
        [projectId],
      );
      expect(orderAudit.rows.map(row => row.action)).toEqual(["market.purchase_order.approved"]);

    } finally {
      // This fixture creates an immutable commercial-contract version. Keep its
      // dependency graph in the ephemeral CI database; never bypass the DB immutability trigger.
    }
  });


  it("records and revokes representative authority only while exact identity and supplier evidence remain current", async () => {
    const suffix=randomUUID();
    const supplierId=`authority-repo-supplier-${suffix}`;
    const userId=`authority-repo-user-${suffix}`;
    const authorityId=`authority-repo-${suffix}`;
    const identityId=`identity-repo-${suffix}`;
    const actorId=`authority-reviewer-${suffix}`;
    const proposerId=`authority-proposer-${suffix}`;
    const secondReviewerId=`authority-second-reviewer-${suffix}`;
    const now=new Date();
    const checkedAt=new Date(now.getTime()-60_000);
    const validUntil=new Date(checkedAt.getTime()+86_400_000);
    const evidenceHash="d".repeat(64);
    const repository=new PostgresSupplierRepresentativeAuthorityRepository(pool!);
    const digest=sha256(new TextEncoder().encode("authority-record-payload"));
    const revokeDigest=sha256(new TextEncoder().encode("authority-revoke-payload"));
    try {
      await pool!.query(
        `INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status)
         VALUES($1,$2,$3,'active'),($4,$5,$3,'active'),($6,$7,$3,'active'),($8,$9,$3,'active')`,
        [userId,`${suffix}@representative.test`,"p".repeat(64),actorId,`${suffix}@reviewer.test`,proposerId,`${suffix}@proposer.test`,secondReviewerId,`${suffix}@second-reviewer.test`],
      );
      await insertLegallyVerifiedSupplier({
        supplierId,legalName:"Representative Authority GmbH",displayName:"Representative Authority",
        countryCode:"DE",registrationNumber:`REP-${suffix}`,
        evidenceReference:`evidence://representative-supplier/${suffix}`,
        verifiedAt:checkedAt.toISOString(),
      });
      await pool!.query(
        `INSERT INTO buildverse_supplier_representative_identity_verifications
          (verification_id,user_id,source_system,source_record_reference,verification_method,
           result,evidence_reference,evidence_sha256,verified_by_system,checked_at,valid_until)
         VALUES($1,$2,'integration-identity-provider',$3,'provider-record-match','verified',
           $4,$5,'integration-identity-verifier',$6,$7)`,
        [identityId,userId,`identity-record:${suffix}`,`evidence://identity/${suffix}`,
          evidenceHash,checkedAt,validUntil],
      );
      await pool!.query(
        `INSERT INTO buildverse_supplier_organization_memberships(supplier_id,user_id,role,status,granted_by)
         VALUES($1,$2,'owner','pending_verification',$3)`,
        [supplierId,userId,actorId],
      );
      const recordInput={
        authorityId,supplierId,representativeUserId:userId,identityVerificationId:identityId,
        supplierLegalVerificationId:`legal-verification-${supplierId}`,scope:"catalogue_manage" as const,
        sourceSystem:"integration-mandate-provider",sourceRecordReference:`mandate:${suffix}`,
        instrumentType:"commercial-power-of-attorney",evidenceReference:`evidence://mandate/${suffix}`,
        evidenceSha256:evidenceHash,verificationMethod:"registry-and-mandate-review",
        result:"verified" as const,verifiedBySystem:"integration-authority-verifier",
        checkedAt:checkedAt.toISOString(),effectiveAt:now.toISOString(),validUntil:validUntil.toISOString(),
        actorUserId:actorId,idempotencyKey:`record-${suffix}`,payloadSha256:digest,now:now.toISOString(),
      };
      await expect(repository.record({
        ...recordInput, authorityId: `high-impact-${suffix}`, scope: "organization_admin",
        idempotencyKey: `high-impact-${suffix}`,
      })).rejects.toThrow("independent second-person approval workflow");
      expect(await repository.record(recordInput)).toEqual({authorityId,replayed:false});
      expect(await repository.record(recordInput)).toEqual({authorityId,replayed:true});
      const highImpactAuthorityId=`high-impact-authority-${suffix}`;
      const highImpactRequestId=`high-impact-request-${suffix}`;
      const highImpactDigest=sha256(new TextEncoder().encode("high-impact-authority-payload"));
      const highImpactEvidence={
        authorityId:highImpactAuthorityId,supplierId,representativeUserId:userId,
        identityVerificationId:identityId,supplierLegalVerificationId:`legal-verification-${supplierId}`,
        scope:"organization_admin" as const,sourceSystem:"integration-mandate-provider",
        sourceRecordReference:`mandate-admin:${suffix}`,instrumentType:"notarial-power-of-attorney",
        evidenceReference:`evidence://mandate-admin/${suffix}`,evidenceSha256:evidenceHash,
        verificationMethod:"registry-and-mandate-review",result:"verified" as const,
        verifiedBySystem:"integration-authority-verifier",checkedAt:checkedAt.toISOString(),
        effectiveAt:now.toISOString(),validUntil:validUntil.toISOString(),
      };
      const proposalResults=await Promise.all([
        repository.proposeHighImpact({requestId:highImpactRequestId,evidence:highImpactEvidence,proposerUserId:proposerId,
          idempotencyKey:`proposal-${suffix}`,payloadSha256:highImpactDigest,now:now.toISOString(),expiresAt:validUntil.toISOString()}),
        repository.proposeHighImpact({requestId:highImpactRequestId,evidence:highImpactEvidence,proposerUserId:proposerId,
          idempotencyKey:`proposal-${suffix}`,payloadSha256:highImpactDigest,now:now.toISOString(),expiresAt:validUntil.toISOString()}),
      ]);
      expect(proposalResults.map(result=>result.replayed).sort()).toEqual([false,true]);
      expect(proposalResults.every(result=>result.requestId===highImpactRequestId&&result.status==="pending")).toBe(true);
      const proposalAudit=await pool!.query<{count:string}>(
        "SELECT count(*)::text AS count FROM buildverse_supplier_representative_authority_approval_audit_events WHERE request_id=$1 AND action='approval.proposed'",
        [highImpactRequestId],
      );
      expect(proposalAudit.rows[0]?.count).toBe("1");
      await expect(repository.decideHighImpact({
        requestId:highImpactRequestId,approverUserId:proposerId,decision:"approve",
        reason:"Self approval must be denied",idempotencyKey:`self-approve-${suffix}`,
        payloadSha256:sha256(new TextEncoder().encode("self-approve")),now:now.toISOString(),
      })).rejects.toThrow("cannot be self-approved");
      await expect(repository.decideHighImpact({
        requestId:highImpactRequestId,approverUserId:userId,decision:"approve",
        reason:"The represented person must not approve their own mandate",idempotencyKey:`subject-self-approve-${suffix}`,
        payloadSha256:sha256(new TextEncoder().encode("subject-self-approve")),now:now.toISOString(),
      })).rejects.toThrow("subject cannot approve their own mandate");
      const decisionResults=await Promise.allSettled([
        repository.decideHighImpact({requestId:highImpactRequestId,approverUserId:actorId,decision:"approve",
          reason:"Independent review completed",idempotencyKey:`approve-${suffix}`,
          payloadSha256:sha256(new TextEncoder().encode("independent-approval")),now:now.toISOString()}),
        repository.decideHighImpact({requestId:highImpactRequestId,approverUserId:secondReviewerId,decision:"approve",
          reason:"Concurrent independent review",idempotencyKey:`approve-race-${suffix}`,
          payloadSha256:sha256(new TextEncoder().encode("concurrent-independent-approval")),now:now.toISOString()}),
      ]);
      expect(decisionResults.filter(result=>result.status==="fulfilled")).toHaveLength(1);
      expect(decisionResults.filter(result=>result.status==="rejected")).toHaveLength(1);
      const savedDecision=await pool!.query<{approver_user_id:string;status:string}>(
        "SELECT approver_user_id,status FROM buildverse_supplier_representative_authority_approvals WHERE request_id=$1",
        [highImpactRequestId],
      );
      expect(savedDecision.rows[0]?.status).toBe("approved");
      const decisionWinner=savedDecision.rows[0]!.approver_user_id;
      const decisionAudit=await pool!.query<{count:string}>(
        "SELECT count(*)::text AS count FROM buildverse_supplier_representative_authority_approval_audit_events WHERE request_id=$1 AND action='approval.approved'",
        [highImpactRequestId],
      );
      expect(decisionAudit.rows[0]?.count).toBe("1");
      expect(await repository.proposeHighImpact({
        requestId:highImpactRequestId,evidence:highImpactEvidence,proposerUserId:proposerId,
        idempotencyKey:`proposal-${suffix}`,payloadSha256:highImpactDigest,
        now:now.toISOString(),expiresAt:validUntil.toISOString(),
      })).toEqual({requestId:highImpactRequestId,status:"approved",replayed:true});
      expect(await repository.record({
        ...highImpactEvidence,actorUserId:decisionWinner,idempotencyKey:`high-impact-record-${suffix}`,
        payloadSha256:highImpactDigest,now:now.toISOString(),approvalRequestId:highImpactRequestId,
      })).toEqual({authorityId:highImpactAuthorityId,replayed:false});
      const activatedMembership=await pool!.query<{status:string}>(
        "SELECT status FROM buildverse_supplier_organization_memberships WHERE supplier_id=$1 AND user_id=$2",
        [supplierId,userId],
      );
      expect(activatedMembership.rows[0]?.status).toBe("active");
      const consumedApproval=await pool!.query<{status:string}>(
        "SELECT status FROM buildverse_supplier_representative_authority_approvals WHERE request_id=$1",
        [highImpactRequestId],
      );
      expect(consumedApproval.rows[0]?.status).toBe("consumed");
      const authority=await pool!.query<{authority_scope:string;revoked_at:Date|null}>(
        "SELECT authority_scope,revoked_at FROM buildverse_supplier_representative_authorities WHERE authority_id=$1",
        [authorityId],
      );
      expect(authority.rows[0]).toEqual({authority_scope:"catalogue_manage",revoked_at:null});
      const revokeInput={
        supplierId,authorityId,actorUserId:actorId,reason:"Mandate withdrawn by supplier",
        idempotencyKey:`revoke-${suffix}`,payloadSha256:revokeDigest,revokedAt:new Date(now.getTime()+1000).toISOString(),
      };
      expect(await repository.revoke(revokeInput)).toEqual({authorityId,revoked:true,replayed:false});
      expect(await repository.revoke(revokeInput)).toEqual({authorityId,revoked:true,replayed:true});
      const revoked=await pool!.query<{revoked_at:Date|null}>(
        "SELECT revoked_at FROM buildverse_supplier_representative_authorities WHERE authority_id=$1",[authorityId],
      );
      expect(revoked.rows[0]?.revoked_at).not.toBeNull();
      const audit=await pool!.query<{action:string}>(
        "SELECT action FROM buildverse_supplier_representative_authority_audit_events WHERE authority_id=$1 ORDER BY action",
        [authorityId],
      );
      expect(audit.rows.map(row=>row.action).sort()).toEqual(["authority.recorded","authority.revoked"]);
      const revokeAdminInput={
        supplierId,authorityId:highImpactAuthorityId,actorUserId:actorId,reason:"Organization administration mandate withdrawn",
        idempotencyKey:`revoke-admin-${suffix}`,payloadSha256:sha256(new TextEncoder().encode("revoke-admin-payload")),
        revokedAt:new Date(now.getTime()+2000).toISOString(),
      };
      expect(await repository.revoke(revokeAdminInput)).toEqual({authorityId:highImpactAuthorityId,revoked:true,replayed:false});
      const deactivatedMembership=await pool!.query<{status:string}>(
        "SELECT status FROM buildverse_supplier_organization_memberships WHERE supplier_id=$1 AND user_id=$2",
        [supplierId,userId],
      );
      expect(deactivatedMembership.rows[0]?.status).toBe("pending_verification");
    } finally {
      await pool!.query("DELETE FROM buildverse_supplier_representative_authority_approval_audit_events WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_representative_authority_approvals WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_representative_authority_audit_events WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_representative_authorities WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_representative_identity_verifications WHERE user_id=$1",[userId]);
      await pool!.query("DELETE FROM buildverse_supplier_organization_memberships WHERE supplier_id=$1",[supplierId]);
      await cleanupLegallyVerifiedSupplier(supplierId);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id IN ($1,$2,$3,$4)",[userId,actorId,proposerId,secondReviewerId]);
    }
  });


  it("creates and lists supplier catalogue drafts only under current representative authority, with durable idempotency and revocation enforcement", async () => {
    const suffix=randomUUID();
    const supplierId="catalogue-integration-supplier-"+suffix;
    const userId="catalogue-integration-user-"+suffix;
    const reviewerUserId="catalogue-integration-reviewer-"+suffix;
    const identityId="catalogue-integration-identity-"+suffix;
    const authorityId="catalogue-integration-authority-"+suffix;
    const productId="catalogue-integration-product-"+suffix;
    const withdrawnProductId="catalogue-integration-withdrawn-product-"+suffix;
    const now=new Date();
    const checkedAt=new Date(now.getTime()-60_000);
    const validUntil=new Date(checkedAt.getTime()+86_400_000);
    const repository=new PostgresSupplierCatalogueRepository(pool!);
    const digest=sha256(new TextEncoder().encode("catalogue-create-payload"));
    const input={
      supplierId,productId,supplierSku:"SKU-"+suffix,actorUserId:userId,
      idempotencyKey:"catalogue-create-"+suffix,payloadSha256:digest,now:now.toISOString(),
    };
    try {
      await pool!.query(
        "INSERT INTO buildverse_account_credentials(user_id,email_normalized,password_hash,status) VALUES($1,$2,$3,'active'),($4,$5,$6,'active')",
        [userId,suffix+"@catalogue.test","p".repeat(64),reviewerUserId,suffix+"-reviewer@catalogue.test","r".repeat(64)],
      );
      await insertLegallyVerifiedSupplier({
        supplierId,legalName:"Catalogue Integration GmbH",displayName:"Catalogue Integration",
        countryCode:"DE",registrationNumber:"CAT-"+suffix,
        evidenceReference:"evidence://catalogue-supplier/"+suffix,verifiedAt:checkedAt.toISOString(),
      });
      await pool!.query(
        "INSERT INTO buildverse_supplier_representative_identity_verifications (verification_id,user_id,source_system,source_record_reference,verification_method,result,evidence_reference,evidence_sha256,verified_by_system,checked_at,valid_until) VALUES($1,$2,'integration-identity-provider',$3,'provider-record-match','verified',$4,$5,'integration-identity-verifier',$6,$7)",
        [identityId,userId,"identity-record:"+suffix,"evidence://catalogue-identity/"+suffix,"e".repeat(64),checkedAt,validUntil],
      );
      await pool!.query(
        "INSERT INTO buildverse_supplier_organization_memberships(supplier_id,user_id,role,status,granted_by) VALUES($1,$2,'operator','active',$3)",
        [supplierId,userId,reviewerUserId],
      );
      await pool!.query(
        "INSERT INTO buildverse_supplier_representative_authorities (authority_id,supplier_id,representative_user_id,identity_verification_id,identity_result,identity_source_system,identity_checked_at,identity_valid_until,supplier_legal_verification_id,supplier_legal_result,supplier_legal_source_system,supplier_legal_checked_at,supplier_legal_valid_until,authority_scope,source_system,source_record_reference,instrument_type,evidence_reference,evidence_sha256,verification_method,result,verified_by_system,checked_at,effective_at,valid_until) VALUES($1,$2,$3,$4,'verified','integration-identity-provider',$5,$6,$7,'verified','integration-authoritative-registry',$8,$9,'catalogue_manage','integration-mandate-provider',$10,'commercial-power-of-attorney',$11,$12,'registry-and-mandate-review','verified','integration-authority-verifier',$5,$13,$6)",
        [authorityId,supplierId,userId,identityId,checkedAt,validUntil,"legal-verification-"+supplierId,checkedAt,validUntil,"mandate:"+suffix,"evidence://catalogue-mandate/"+suffix,"f".repeat(64),now],
      );
      await pool!.query(
        "INSERT INTO buildverse_market_products (id,manufacturer,name,category,declared_unit,publication_status) VALUES($1,'Integration Manufacturer','Integration Product','materials','piece','published')",
        [productId],
      );

      const [concurrentA,concurrentB]=await Promise.all([
        repository.createDraft(input),
        repository.createDraft(input),
      ]);
      expect([concurrentA.replayed,concurrentB.replayed].sort()).toEqual([false,true]);
      expect(concurrentA.entry.entryId).toBe(concurrentB.entry.entryId);
      const first=concurrentA.replayed?concurrentB:concurrentA;
      await expect(repository.createDraft(input)).resolves.toMatchObject({
        replayed:true,entry:{entryId:first.entry.entryId,catalogueStatus:"draft"},
      });
      await expect(repository.createDraft({...input,payloadSha256:"9".repeat(64)})).rejects.toThrow("idempotency conflict");

      const updateInput={
        supplierId,entryId:first.entry.entryId,supplierSku:"SKU-UPDATED-"+suffix,actorUserId:userId,
        idempotencyKey:"catalogue-update-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("catalogue-update-payload")),now:now.toISOString(),
      };
      const [updateA,updateB]=await Promise.all([
        repository.updateDraft(updateInput),repository.updateDraft(updateInput),
      ]);
      expect([updateA.replayed,updateB.replayed].sort()).toEqual([false,true]);
      expect(updateA.entry.entryId).toBe(first.entry.entryId);
      await expect(repository.updateDraft(updateInput)).resolves.toMatchObject({
        replayed:true,entry:{entryId:first.entry.entryId,supplierSku:updateInput.supplierSku,catalogueStatus:"draft"},
      });
      const publishInput={supplierId,entryId:first.entry.entryId,actorUserId:userId,idempotencyKey:"catalogue-publish-"+suffix,payloadSha256:sha256(new TextEncoder().encode("catalogue-publish-payload")),now:now.toISOString()};
      const [publishA,publishB]=await Promise.all([repository.publishDraft(publishInput),repository.publishDraft(publishInput)]);
      expect([publishA.replayed,publishB.replayed].sort()).toEqual([false,true]);
      expect(publishA.entry.catalogueStatus).toBe("published");
      await expect(repository.publishDraft(publishInput)).resolves.toMatchObject({replayed:true,entry:{entryId:first.entry.entryId,catalogueStatus:"published"}});
      const listed=await repository.listEntries(supplierId,userId);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({entryId:first.entry.entryId,supplierId,productId,supplierSku:updateInput.supplierSku,catalogueStatus:"published"});
      const audit=await pool!.query<{action:string;count:string}>(
        "SELECT action,count(*)::text AS count FROM buildverse_supplier_catalogue_audit_events WHERE supplier_id=$1 GROUP BY action ORDER BY action",
        [supplierId],
      );
      expect(audit.rows).toEqual([
        {action:"supplier.catalogue_entry.created",count:"1"},
        {action:"supplier.catalogue_entry.published",count:"1"},
        {action:"supplier.catalogue_entry.updated",count:"1"},
      ]);

      await pool!.query(
        "INSERT INTO buildverse_market_products (id,manufacturer,name,category,declared_unit,publication_status) VALUES($1,'Integration Manufacturer','Withdrawn Integration Product','materials','piece','published')",
        [withdrawnProductId],
      );
      const withdrawnDraft=await repository.createDraft({
        ...input,productId:withdrawnProductId,supplierSku:"SKU-WITHDRAWN-"+suffix,
        idempotencyKey:"catalogue-withdrawn-create-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("catalogue-withdrawn-create")),
      });
      await pool!.query("UPDATE buildverse_market_products SET publication_status='withdrawn' WHERE id=$1",[withdrawnProductId]);
      await expect(repository.publishDraft({
        supplierId,entryId:withdrawnDraft.entry.entryId,actorUserId:userId,
        idempotencyKey:"catalogue-withdrawn-publish-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("catalogue-withdrawn-publish")),now:now.toISOString(),
      })).rejects.toThrow("Published canonical product not found");
      const unpublishedEntry=await pool!.query<{catalogue_status:string}>(
        "SELECT catalogue_status FROM buildverse_supplier_catalogue_entries WHERE entry_id=$1",[withdrawnDraft.entry.entryId],
      );
      expect(unpublishedEntry.rows[0]?.catalogue_status).toBe("draft");

      const commercialAuthorityId="catalogue-commercial-authority-"+suffix;
      await pool!.query(
        `INSERT INTO buildverse_supplier_representative_authorities
          (authority_id,supplier_id,representative_user_id,identity_verification_id,identity_result,
           identity_source_system,identity_checked_at,identity_valid_until,supplier_legal_verification_id,
           supplier_legal_result,supplier_legal_source_system,supplier_legal_checked_at,supplier_legal_valid_until,
           authority_scope,source_system,source_record_reference,instrument_type,evidence_reference,evidence_sha256,
           verification_method,result,verified_by_system,checked_at,effective_at,valid_until)
         SELECT $1,supplier_id,representative_user_id,identity_verification_id,identity_result,
           identity_source_system,identity_checked_at,identity_valid_until,supplier_legal_verification_id,
           supplier_legal_result,supplier_legal_source_system,supplier_legal_checked_at,supplier_legal_valid_until,
           'commercial_offers',source_system,'commercial-offer-mandate:'||$1,instrument_type,
           'evidence://commercial-offer-mandate/'||$1,evidence_sha256,verification_method,result,
           verified_by_system,checked_at,effective_at,valid_until
         FROM buildverse_supplier_representative_authorities WHERE authority_id=$2`,
        [commercialAuthorityId,authorityId],
      );
      const offerRepository=new PostgresSupplierOfferRepository(pool!);
      const offerInput={
        supplierId,productId,sourceType:"manual_quote" as const,sourceReference:"supplier-quote:"+suffix,
        validUntil:new Date(now.getTime()+3_600_000).toISOString(),priceMinor:125000,currency:"EUR",
        unit:"piece",taxRatePercent:19,taxIncluded:true,availability:"in_stock" as const,
        leadTimeDays:3,deliveryRegion:"DE-Hessen",deliveryTerms:"Delivery terms subject to confirmation",
        actorUserId:userId,idempotencyKey:"supplier-offer-create-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-payload")),now:now.toISOString(),
      };
      const [offerA,offerB]=await Promise.all([
        offerRepository.createDraft(offerInput),offerRepository.createDraft(offerInput),
      ]);
      expect([offerA.replayed,offerB.replayed].sort()).toEqual([false,true]);
      expect(offerA.offer).toMatchObject({
        supplierId,productId,sourceType:"manual_quote",priceMinor:125000,currency:"EUR",
        verificationStatus:"unverified",publicationStatus:"draft",
      });
      await expect(offerRepository.createDraft(offerInput)).resolves.toMatchObject({replayed:true,offer:{id:offerA.offer.id}});
      const confirmationInput={supplierId,offerId:offerA.offer.id,actorUserId:userId,
        idempotencyKey:"supplier-offer-confirm-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-confirm:"+offerA.offer.id)),
        now:new Date().toISOString()};
      const [confirmedA,confirmedB]=await Promise.all([
        offerRepository.confirmDraft(confirmationInput),offerRepository.confirmDraft(confirmationInput),
      ]);
      expect([confirmedA.replayed,confirmedB.replayed].sort()).toEqual([false,true]);
      expect(confirmedA.offer).toMatchObject({id:offerA.offer.id,verificationStatus:"supplier_confirmed",publicationStatus:"draft"});
      const confirmation=await pool!.query<{confirmation_id:string;snapshot_sha256:string;offer_snapshot:Record<string,unknown>;representative_user_id:string}>(
        "SELECT confirmation_id,snapshot_sha256,offer_snapshot,representative_user_id FROM buildverse_supplier_offer_confirmations WHERE offer_id=$1",
        [offerA.offer.id],
      );
      expect(confirmation.rows).toHaveLength(1);
      expect(confirmation.rows[0].snapshot_sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(confirmation.rows[0].offer_snapshot).toMatchObject({offerId:offerA.offer.id,supplierId,productId,priceMinor:"125000",currency:"EUR"});
      expect(confirmation.rows[0].representative_user_id).toBe(userId);
      await expect(pool!.query("UPDATE buildverse_supplier_offer_confirmations SET snapshot_sha256=$2 WHERE offer_id=$1",[offerA.offer.id,"0".repeat(64)])).rejects.toThrow("immutable");
      await expect(pool!.query("UPDATE buildverse_market_offers SET price_minor=price_minor+1 WHERE id=$1",[offerA.offer.id])).rejects.toThrow("snapshot does not match commercial offer");
      const offerDrafts=await offerRepository.listOffers(supplierId,userId);
      expect(offerDrafts).toHaveLength(1);
      expect(offerDrafts[0]).toMatchObject({id:offerA.offer.id,unit:"piece",deliveryRegion:"DE-Hessen",verificationStatus:"supplier_confirmed"});
      const bypassOffer=await offerRepository.createDraft({
        ...offerInput,sourceReference:"supplier-quote-bypass:"+suffix,
        idempotencyKey:"supplier-offer-bypass-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-bypass:"+suffix)),
      });
      await expect(pool!.query(
        "UPDATE buildverse_market_offers SET verification_status='supplier_confirmed' WHERE id=$1",
        [bypassOffer.offer.id],
      )).rejects.toThrow("matching current immutable confirmation evidence");
      await expect(pool!.query(
        "UPDATE buildverse_market_offers SET verification_status='supplier_confirmed',evidence_document_id=$2,evidence_sha256=$3 WHERE id=$1",
        [bypassOffer.offer.id,confirmation.rows[0].confirmation_id,confirmation.rows[0].snapshot_sha256],
      )).rejects.toThrow("matching current immutable confirmation evidence");
      const bypassStatus=await pool!.query<{verification_status:string}>(
        "SELECT verification_status FROM buildverse_market_offers WHERE id=$1",[bypassOffer.offer.id],
      );
      expect(bypassStatus.rows[0]?.verification_status).toBe("unverified");
      const supplierOfferPublishInput={supplierId,offerId:offerA.offer.id,actorUserId:userId,
        idempotencyKey:"supplier-offer-publish-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-publish:"+offerA.offer.id)),
        now:new Date().toISOString()};
      const [supplierPublishedA,supplierPublishedB]=await Promise.all([
        offerRepository.publishDraft(supplierOfferPublishInput),offerRepository.publishDraft(supplierOfferPublishInput),
      ]);
      expect([supplierPublishedA.replayed,supplierPublishedB.replayed].sort()).toEqual([false,true]);
      expect(supplierPublishedA.offer).toMatchObject({id:offerA.offer.id,verificationStatus:"supplier_confirmed",publicationStatus:"published"});
      await expect(offerRepository.publishDraft(supplierOfferPublishInput)).resolves.toMatchObject({replayed:true,offer:{id:offerA.offer.id,publicationStatus:"published"}});
      await expect(pool!.query("UPDATE buildverse_market_offers SET publication_status='draft' WHERE id=$1",[offerA.offer.id])).rejects.toThrow("may only transition to withdrawn");
      await expect(pool!.query("UPDATE buildverse_market_offers SET publication_status='published' WHERE id=$1",[bypassOffer.offer.id])).rejects.toThrow("current confirmed commercial offer");

      const revisionInput={
        supplierId,predecessorOfferId:offerA.offer.id,reason:"Updated supplier price and delivery lead time",
        sourceType:"manual_quote" as const,sourceReference:"supplier-quote-revision:"+suffix,
        validUntil:new Date(Date.now()+3_600_000).toISOString(),priceMinor:130000,currency:"EUR",unit:"piece",
        taxRatePercent:19,taxIncluded:true,availability:"limited" as const,leadTimeDays:5,
        deliveryRegion:"DE-Hessen",deliveryTerms:"Revised delivery terms",
        actorUserId:userId,idempotencyKey:"supplier-offer-revision-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-revision:"+suffix)),now:new Date().toISOString(),
      };
      const [revisionA,revisionB]=await Promise.all([
        offerRepository.createRevision(revisionInput),offerRepository.createRevision(revisionInput),
      ]);
      expect([revisionA.replayed,revisionB.replayed].sort()).toEqual([false,true]);
      expect(revisionA.offer).toMatchObject({
        supplierId,productId,priceMinor:130000,currency:"EUR",verificationStatus:"unverified",publicationStatus:"draft",
      });
      expect(revisionA.offer.id).not.toBe(offerA.offer.id);
      const lineage=await pool!.query<{id:string;publication_status:string;revision_root_offer_id:string;revision_of_offer_id:string|null;revision_number:number}>(
        "SELECT id,publication_status,revision_root_offer_id,revision_of_offer_id,revision_number FROM buildverse_market_offers WHERE id IN ($1,$2) ORDER BY revision_number",
        [offerA.offer.id,revisionA.offer.id],
      );
      expect(lineage.rows).toEqual([
        {id:offerA.offer.id,publication_status:"withdrawn",revision_root_offer_id:offerA.offer.id,revision_of_offer_id:null,revision_number:1},
        {id:revisionA.offer.id,publication_status:"draft",revision_root_offer_id:offerA.offer.id,revision_of_offer_id:offerA.offer.id,revision_number:2},
      ]);
      await expect(offerRepository.createRevision({
        ...revisionInput,reason:"Changed payload under the same key",
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-revision-mismatch:"+suffix)),
      })).rejects.toThrow("idempotency conflict");

      const revisionConfirmationInput={supplierId,offerId:revisionA.offer.id,actorUserId:userId,
        idempotencyKey:"supplier-offer-revision-confirm-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-revision-confirm:"+revisionA.offer.id)),
        now:new Date().toISOString()};
      const confirmedRevision=await offerRepository.confirmDraft(revisionConfirmationInput);
      expect(confirmedRevision.offer).toMatchObject({id:revisionA.offer.id,verificationStatus:"supplier_confirmed",publicationStatus:"draft"});
      const revisionPublishInput={supplierId,offerId:revisionA.offer.id,actorUserId:userId,
        idempotencyKey:"supplier-offer-revision-publish-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("supplier-offer-revision-publish:"+revisionA.offer.id)),
        now:new Date().toISOString()};
      const publishedRevision=await offerRepository.publishDraft(revisionPublishInput);
      expect(publishedRevision.offer).toMatchObject({id:revisionA.offer.id,publicationStatus:"published"});
      const withdrawalInput={supplierId,offerId:revisionA.offer.id,actorUserId:userId,idempotencyKey:"supplier-offer-withdraw-"+suffix,payloadSha256:sha256(new TextEncoder().encode("supplier-offer-withdraw:"+revisionA.offer.id)),now:new Date().toISOString()};
      const [withdrawA,withdrawB]=await Promise.all([offerRepository.withdrawPublished(withdrawalInput),offerRepository.withdrawPublished(withdrawalInput)]);
      expect([withdrawA.replayed,withdrawB.replayed].sort()).toEqual([false,true]);
      expect(withdrawA.offer).toMatchObject({id:revisionA.offer.id,publicationStatus:"withdrawn"});
      await expect(offerRepository.withdrawPublished(withdrawalInput)).resolves.toMatchObject({replayed:true,offer:{id:revisionA.offer.id,publicationStatus:"withdrawn"}});

      await expect(offerRepository.createDraft({...offerInput,idempotencyKey:"bad-unit-"+suffix,unit:"kg"}))
        .rejects.toThrow("canonical product unit");
      const offerAudit=await pool!.query<{action:string;count:string}>(
        "SELECT action,count(*)::text AS count FROM buildverse_supplier_offer_audit_events WHERE supplier_id=$1 GROUP BY action ORDER BY action",
        [supplierId],
      );
      expect(offerAudit.rows).toEqual([{action:"supplier.offer.draft_created",count:"2"},{action:"supplier.offer.published",count:"2"},{action:"supplier.offer.revision_created",count:"1"},{action:"supplier.offer.supplier_confirmed",count:"2"},{action:"supplier.offer.withdrawn",count:"1"}]);

      await pool!.query(
        "UPDATE buildverse_supplier_representative_identity_verifications SET revoked_at=$2 WHERE verification_id=$1",
        [identityId,new Date().toISOString()],
      );
      await expect(repository.listEntries(supplierId,userId)).rejects.toThrow("current supplier identity");
      await expect(offerRepository.listOffers(supplierId,userId)).rejects.toThrow("current supplier identity");
      await expect(offerRepository.confirmDraft({...confirmationInput,idempotencyKey:"confirm-after-revocation-"+suffix,payloadSha256:sha256(new TextEncoder().encode("confirm-after-revocation"))})).rejects.toThrow("current supplier identity");
      await expect(offerRepository.createDraft({...offerInput,idempotencyKey:"offer-after-revocation-"+suffix,payloadSha256:sha256(new TextEncoder().encode("offer-after-revocation"))})).rejects.toThrow("current supplier identity");
      await expect(repository.publishDraft({...publishInput,idempotencyKey:"publish-after-revocation-"+suffix,payloadSha256:sha256(new TextEncoder().encode("publish-after-revocation"))})).rejects.toThrow("current supplier identity");
      await expect(repository.updateDraft({
        ...updateInput,idempotencyKey:"edit-after-revocation-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("edit-after-revocation")),
      })).rejects.toThrow("current supplier identity");
      await expect(repository.createDraft({
        ...input,productId:"revoked-product-"+suffix,idempotencyKey:"after-revocation-"+suffix,
        payloadSha256:sha256(new TextEncoder().encode("after-revocation")),
      })).rejects.toThrow("current supplier identity");
    } finally {
      await pool!.query("TRUNCATE TABLE buildverse_supplier_offer_confirmations");
      await pool!.query("DELETE FROM buildverse_supplier_offer_audit_events WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_market_offers WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_catalogue_audit_events WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_catalogue_entries WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_representative_authorities WHERE supplier_id=$1",[supplierId]);
      await pool!.query("DELETE FROM buildverse_supplier_representative_identity_verifications WHERE user_id=$1",[userId]);
      await pool!.query("DELETE FROM buildverse_supplier_organization_memberships WHERE supplier_id=$1",[supplierId]);
      await cleanupLegallyVerifiedSupplier(supplierId);
      await pool!.query("DELETE FROM buildverse_market_products WHERE id IN ($1,$2)",[productId,withdrawnProductId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id IN ($1,$2)",[userId,reviewerUserId]);
    }
  });

});
