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
}
export interface SupplierOnboardingSubmissionResult {
  application: SupplierOnboardingApplication;
  replayed: boolean;
}
export interface SupplierOnboardingRepository {
  submit(input: SupplierOnboardingApplicationInput): Promise<SupplierOnboardingSubmissionResult>;
  listOwn(applicantUserId: string): Promise<SupplierOnboardingApplication[]>;
}
