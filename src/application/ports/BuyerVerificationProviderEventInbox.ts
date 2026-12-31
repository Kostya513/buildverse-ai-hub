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
    validUntil: string;
  }): Promise<{ eventRecordId: string; replayed: boolean }>;
}

export interface BuyerVerificationProviderEventReconciler {
  reconcile(input:{eventRecordId:string;providerId:string;providerIdentity:string;verificationId:string;processedAt:string}):Promise<
    {status:"processed";verificationId:string;replayed:boolean}|{status:"pending_review"}|{status:"quarantined";reason:string}
  >;
}
