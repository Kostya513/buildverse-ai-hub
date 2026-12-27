export type SupplierRepresentativeAuthorityScope =
  | "organization_admin"
  | "catalogue_manage"
  | "commercial_offers"
  | "purchase_order_acceptance"
  | "banking_payment_admin";

export interface SupplierRepresentativeAuthorityEvidence {
  authorityId: string;
  supplierId: string;
  representativeUserId: string;
  identityVerificationId: string;
  supplierLegalVerificationId: string;
  scope: SupplierRepresentativeAuthorityScope;
  sourceSystem: string;
  sourceRecordReference: string;
  instrumentType: string;
  evidenceReference: string;
  evidenceSha256: string;
  verificationMethod: string;
  result: "verified" | "not_verified" | "review_required";
  verifiedBySystem: string;
  checkedAt: string;
  effectiveAt: string;
  validUntil: string;
}

export interface SupplierRepresentativeAuthorityRepository {
  record(input: SupplierRepresentativeAuthorityEvidence & {
    actorUserId: string;
    idempotencyKey: string;
    payloadSha256: string;
    now: string;
  }): Promise<{ authorityId: string; replayed: boolean }>;
  revoke(input: {
    supplierId: string;
    authorityId: string;
    actorUserId: string;
    reason: string;
    idempotencyKey: string;
    payloadSha256: string;
    revokedAt: string;
  }): Promise<{ authorityId: string; revoked: true; replayed: boolean }>;
}
