export interface SupplierLegalIdentity {
  supplierId: string;
  countryCode: string;
  legalName: string;
  registrationNumber: string;
}
export interface SupplierLegalVerificationResult {
  sourceSystem: string;
  sourceRecordReference: string;
  verificationMethod: string;
  result: "verified" | "not_verified" | "review_required";
  evidenceReference: string;
  evidenceSha256: string;
  verifiedBySystem: string;
  checkedAt: string;
  validUntil: string;
}
export interface SupplierLegalVerificationProvider {
  verify(identity: SupplierLegalIdentity): Promise<SupplierLegalVerificationResult>;
}
export interface SupplierLegalVerificationAuthorizer {
  /** Must authenticate privileged staff and enforce CSRF/origin controls. */
  authorize(request: Request): Promise<{ actorUserId: string } | null>;
}
export interface SupplierLegalVerificationRevocationAuthorizer {
  /** Must authenticate privileged staff and enforce CSRF/origin controls. */
  authorize(request: Request): Promise<{ actorUserId: string } | null>;
}
export interface SupplierLegalVerificationRepository {
  revoke(input: { supplierId: string; verificationId: string; actorUserId: string; reason: string; idempotencyKey: string; payloadSha256: string; revokedAt: string }): Promise<{ verificationId: string; revoked: true; replayed: boolean }>;
  getIdentity(supplierId: string): Promise<SupplierLegalIdentity | null>;
  findByIdempotency(input: {
    actorUserId: string; supplierId: string; idempotencyKey: string; payloadSha256: string;
  }): Promise<{ verificationId: string; result: SupplierLegalVerificationResult["result"] } | null>;
  record(input: SupplierLegalVerificationResult & {
    supplierId: string; expectedIdentity: SupplierLegalIdentity;
    actorUserId: string; verificationId: string; idempotencyKey: string; payloadSha256: string;
  }): Promise<{ verificationId: string; result: SupplierLegalVerificationResult["result"]; replayed: boolean }>;
}
