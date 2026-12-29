export type SupplierRepresentativeAuthorityScope =
  | "organization_admin"
  | "catalogue_manage"
  | "commercial_offers"
  | "purchase_order_acceptance"
  | "contract_signing"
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
    approvalRequestId?: string;
  }): Promise<{ authorityId: string; replayed: boolean }>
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


export interface SupplierRepresentativeAuthorityApprovalRepository {
  findProposalByIdempotency(input: { proposerUserId: string; idempotencyKey: string; payloadSha256: string }): Promise<{ requestId: string; status: "pending" | "approved" | "rejected" | "consumed" | "expired" } | null>;
  proposeHighImpact(input: {
    requestId: string; evidence: SupplierRepresentativeAuthorityEvidence;
    proposerUserId: string; idempotencyKey: string; payloadSha256: string;
    now: string; expiresAt: string;
  }): Promise<{ requestId: string; status: "pending" | "approved" | "rejected" | "consumed" | "expired"; replayed: boolean }>;
  decideHighImpact(input: {
    requestId: string; approverUserId: string; decision: "approve" | "reject";
    reason: string; idempotencyKey: string; payloadSha256: string; now: string;
  }): Promise<{ requestId: string; status: "approved" | "rejected"; replayed: boolean }>;
}


/** Read-only trusted boundary; verifies the exact person, supplier and mandate scope. */
export interface SupplierRepresentativeAuthorityProposalProvider {
  verify(input: { authorityId: string; supplierId: string; representativeUserId: string; scope: SupplierRepresentativeAuthorityScope; signal?: AbortSignal }): Promise<Omit<SupplierRepresentativeAuthorityEvidence, "authorityId" | "supplierId" | "representativeUserId" | "scope">>;
}
