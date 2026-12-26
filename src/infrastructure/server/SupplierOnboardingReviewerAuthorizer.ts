/** Deployment-provided privileged reviewer trust boundary; no default allow implementation exists. */
export interface SupplierOnboardingReviewerAuthorizer {
  /** Must independently authenticate privileged staff and enforce privileged-access and CSRF controls. */
  authorize(request: Request): Promise<{ reviewerUserId: string } | null>;
}
