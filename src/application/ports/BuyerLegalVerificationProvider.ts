import type { BuyerLegalProfileIdentity, BuyerLegalProfileVerification } from "@/domain/market/BuyerLegalProfile";

/** Trusted server-side provider. Implementations must verify the exact submitted legal identity against an authoritative source. */
export interface BuyerLegalVerificationProvider {
  verify(input: { identity: BuyerLegalProfileIdentity; idempotencyKey: string }): Promise<Omit<BuyerLegalProfileVerification,"verificationId"|"profileId">>;
}
