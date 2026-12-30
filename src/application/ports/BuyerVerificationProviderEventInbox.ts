export interface BuyerVerificationProviderEventInbox {
  receive(input: {
    eventRecordId: string;
    providerId: string;
    providerEventId: string;
    eventType: "verification.completed" | "verification.rejected" | "verification.review_required";
    ownerId: string;
    projectId: string;
    profileId: string;
    attemptId: number;
    payloadSha256: string;
    evidenceSha256: string;
    evidenceReference: string;
    verificationMethod: string;
    providerIdentity: string;
    providerOccurredAt: string;
  }): Promise<{ eventRecordId: string; replayed: boolean }>;
}
