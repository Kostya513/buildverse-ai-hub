import type { BuyerLegalProfile, BuyerLegalProfileIdentity, BuyerLegalProfileVerification } from "@/domain/market/BuyerLegalProfile";

export interface BuyerLegalProfileRepository {
  createProfile(input: {
    profile: BuyerLegalProfile;
    idempotencyKey: string;
    payloadSha256: string;
  }): Promise<{ profile: BuyerLegalProfile; replayed: boolean }>;
  listProfiles(input: { ownerId: string; projectId: string; actorId: string }): Promise<BuyerLegalProfile[]>;
  assertCanManage(input: { ownerId: string; projectId: string; actorId: string }): Promise<void>;
  claimVerificationAttempt(input: { ownerId:string; projectId:string; profileId:string; actorId:string; idempotencyKey:string; payloadSha256:string }): Promise<
    | { state:"claimed" }
    | { state:"in_progress" }
    | { state:"delivery_unknown" }
    | { state:"completed"; verificationId:string; result:BuyerLegalProfileVerification["result"] }
  >;
  markVerificationAttemptUnknown(input: { ownerId:string; projectId:string; profileId:string; actorId:string; idempotencyKey:string; payloadSha256:string; reasonCode:string }): Promise<void>;
  submitVerificationAttemptReview(input: { ownerId:string; projectId:string; profileId:string; attemptId:number; actorId:string; evidenceReference:string; evidenceSha256:string; idempotencyKey:string; payloadSha256:string; occurredAt:string }): Promise<{ status:"pending_second_approval"|"awaiting_provider_reconciliation"; reviewId:string; firstReviewerId:string; secondReviewerId:string|null; replayed:boolean }>;
  recordVerification(input: {
    ownerId: string;
    projectId: string;
    profileId: string;
    verification: BuyerLegalProfileVerification;
    actorId: string;
    idempotencyKey: string;
    payloadSha256: string;
  }): Promise<{ verificationId: string; result: BuyerLegalProfileVerification["result"]; replayed: boolean }>;
  revokeVerification(input: {
    ownerId: string; projectId: string; profileId: string; verificationId: string;
    actorId: string; reason: string; revokedAt: string; idempotencyKey: string; payloadSha256: string;
  }): Promise<{ verificationId: string; revoked: true; replayed: boolean }>;
  selectVerifiedProfile(input: {
    ownerId: string;
    projectId: string;
    profileId: string;
    verificationId: string;
    actorId: string;
    selectedAt: string;
    idempotencyKey: string;
    payloadSha256: string;
  }): Promise<{ profileId: string; verificationId: string; replayed: boolean }>;
}
