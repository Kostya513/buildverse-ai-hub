export type BuyerLegalVerificationResult = "verified" | "not_verified" | "review_required";

export interface BuyerLegalProfileIdentity {
  countryCode: string;
  legalName: string;
  registrationIdentifierType: string;
  registrationIdentifier: string;
  taxIdentifierType?: string | null;
  taxIdentifier?: string | null;
  legalForm?: string | null;
}

export interface BuyerLegalProfile extends BuyerLegalProfileIdentity {
  profileId: string;
  ownerId: string;
  projectId: string;
  revisionNumber: number;
  createdBy: string;
  createdAt: string;
}

export interface BuyerLegalProfileVerification {
  verificationId: string;
  profileId: string;
  sourceSystem: string;
  sourceRecordReference: string;
  verificationMethod: string;
  result: BuyerLegalVerificationResult;
  evidenceReference: string;
  evidenceSha256: string;
  verifiedBySystem: string;
  checkedAt: string;
  validUntil: string;
}

const required = (value: string, field: string, max: number): string => {
  const normalized = value.trim();
  if (!normalized || normalized.length > max) throw new Error(`Buyer legal profile ${field} is invalid`);
  return normalized;
};

export const normalizeBuyerLegalProfileIdentity = (input: BuyerLegalProfileIdentity): BuyerLegalProfileIdentity => {
  const countryCode = required(input.countryCode, "country code", 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error("Buyer legal profile country code must be ISO alpha-2");
  const taxIdentifierType = input.taxIdentifierType?.trim() || null;
  const taxIdentifier = input.taxIdentifier?.trim() || null;
  if ((taxIdentifierType === null) !== (taxIdentifier === null)) {
    throw new Error("Buyer legal profile tax identifier and type must be supplied together");
  }
  return {
    countryCode,
    legalName: required(input.legalName, "legal name", 300),
    registrationIdentifierType: required(input.registrationIdentifierType, "registration identifier type", 80),
    registrationIdentifier: required(input.registrationIdentifier, "registration identifier", 160),
    taxIdentifierType,
    taxIdentifier,
    legalForm: input.legalForm?.trim() ? required(input.legalForm, "legal form", 120) : null,
  };
};

export const createBuyerLegalProfile = (input: {
  profileId: string;
  ownerId: string;
  projectId: string;
  revisionNumber: number;
  identity: BuyerLegalProfileIdentity;
  createdBy: string;
  createdAt: string;
}): BuyerLegalProfile => {
  for (const [value, field] of [
    [input.profileId, "profile id"], [input.ownerId, "owner id"],
    [input.projectId, "project id"], [input.createdBy, "actor"],
  ] as const) required(value, field, 128);
  if (!Number.isSafeInteger(input.revisionNumber) || input.revisionNumber < 1) {
    throw new Error("Buyer legal profile revision number must be a positive safe integer");
  }
  if (!Number.isFinite(Date.parse(input.createdAt))) throw new Error("Buyer legal profile timestamp is invalid");
  return {
    ...normalizeBuyerLegalProfileIdentity(input.identity),
    profileId: input.profileId.trim(), ownerId: input.ownerId.trim(),
    projectId: input.projectId.trim(), revisionNumber: input.revisionNumber,
    createdBy: input.createdBy.trim(), createdAt: new Date(input.createdAt).toISOString(),
  };
};
