/** Deployment-provided privileged reviewer boundary. Implementations must authenticate staff identity, enforce a dedicated review permission and validate CSRF/origin for writes. */
export interface SupplierRepresentativeAuthorityReviewerAuthorizer {
  authorize(request: Request): Promise<{ reviewerUserId: string } | null>;
}
