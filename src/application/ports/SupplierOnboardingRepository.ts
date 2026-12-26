export interface SupplierOnboardingApplicationInput {
  applicationId: string;
  applicantUserId: string;
  idempotencyKey: string;
  legalName: string;
  registrationNumber: string;
  countryCode: string;
  website: string | null;
  contactEmail: string;
  submittedAt: string;
}
export interface SupplierOnboardingApplication {
  applicationId: string;
  legalName: string;
  registrationNumber: string;
  countryCode: string;
  website: string | null;
  contactEmail: string;
  status: "submitted" | "under_review" | "approved" | "rejected" | "withdrawn";
  submittedAt: string;
  reviewedAt: string | null;
  reviewReason: string | null;
  supplierId?: string | null;
}
export interface SupplierOnboardingSubmissionResult {
  application: SupplierOnboardingApplication;
  replayed: boolean;
}
export interface SupplierOnboardingRepository {
  submit(input: SupplierOnboardingApplicationInput): Promise<SupplierOnboardingSubmissionResult>;
  listOwn(applicantUserId: string): Promise<SupplierOnboardingApplication[]>;
  review(input: SupplierOnboardingReviewInput): Promise<SupplierOnboardingReviewResult>;
}
export interface SupplierOnboardingReviewInput {
  applicationId: string; reviewerUserId: string; decision: "approve" | "reject";
  reason: string; idempotencyKey: string; payloadSha256: string; supplierId: string; reviewedAt: string;
}
export interface SupplierOnboardingReviewResult {
  application: SupplierOnboardingApplication & { supplierId: string | null }; replayed: boolean;
}
