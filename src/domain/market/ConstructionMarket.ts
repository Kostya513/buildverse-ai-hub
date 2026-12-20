import { isValidIfcGlobalId } from "@/domain/bim/BimModel";

export type MarketVerificationStatus = "unverified" | "source_confirmed" | "supplier_confirmed" | "transaction_verified";
export type OfferAvailability = "in_stock" | "limited" | "on_order" | "out_of_stock" | "unknown";
export type MarketSourceType = "supplier_feed" | "manufacturer_catalog" | "manual_quote" | "public_reference" | "marketplace";

export interface Supplier {
  id: string;
  legalName: string;
  displayName: string;
  countryCode: string;
  website?: string;
  verificationStatus: "pending" | "verified" | "suspended";
  verificationEvidenceReference?: string | null;
  verifiedAt?: string | null;
}

export interface ProductCertificate {
  name: string;
  issuer?: string;
  documentId?: string;
  validFrom?: string;
  validUntil?: string;
  evidenceSha256?: string;
}

export interface ConstructionProduct {
  id: string;
  manufacturer: string;
  name: string;
  sku?: string;
  category: string;
  description?: string;
  technicalAttributes: Record<string, string | number | boolean>;
  declaredUnit: string;
  certificates: ProductCertificate[];
}

export const validateProductCertificates = (certificates: ProductCertificate[]): string[] => {
  const issues: string[] = [];
  if (!Array.isArray(certificates)) return ["Product certificates must be an array"];
  certificates.forEach((certificate, index) => {
    const prefix = `Certificate ${index + 1}`;
    if (!certificate || typeof certificate !== "object" || typeof certificate.name !== "string" || !certificate.name.trim()) {
      issues.push(`${prefix} name is required`);
      return;
    }
    if (certificate.issuer !== undefined && (typeof certificate.issuer !== "string" || !certificate.issuer.trim())) issues.push(`${prefix} issuer must be a non-empty string`);
    if (certificate.documentId !== undefined && (typeof certificate.documentId !== "string" || !certificate.documentId.trim())) issues.push(`${prefix} document id must be a non-empty string`);
    if (certificate.validFrom !== undefined && (typeof certificate.validFrom !== "string" || !isIsoDate(certificate.validFrom))) issues.push(`${prefix} validFrom must be an ISO timestamp`);
    if (certificate.validUntil !== undefined && (typeof certificate.validUntil !== "string" || !isIsoDate(certificate.validUntil))) issues.push(`${prefix} validUntil must be an ISO timestamp`);
    if (certificate.evidenceSha256 !== undefined && (typeof certificate.evidenceSha256 !== "string" || !/^[a-f0-9]{64}$/.test(certificate.evidenceSha256))) issues.push(`${prefix} evidence SHA-256 must contain 64 lowercase hexadecimal characters`);
    if (certificate.validFrom && certificate.validUntil && isIsoDate(certificate.validFrom) && isIsoDate(certificate.validUntil) &&
      Date.parse(certificate.validUntil) <= Date.parse(certificate.validFrom)) {
      issues.push(`${prefix} validity must end after it begins`);
    }
    if (certificate.evidenceSha256 !== undefined && !/^[a-f0-9]{64}$/.test(certificate.evidenceSha256)) {
      issues.push(`${prefix} evidence SHA-256 must contain 64 lowercase hexadecimal characters`);
    }
  });
  return issues;
};

export interface MarketOffer {
  id: string;
  supplierId: string;
  productId: string;
  sourceType: MarketSourceType;
  sourceReference: string;
  observedAt: string;
  validUntil: string | null;
  priceMinor: number;
  currency: string;
  unit: string;
  taxRatePercent: number | null;
  taxIncluded: boolean;
  availability: OfferAvailability;
  leadTimeDays: number | null;
  deliveryRegion: string;
  deliveryTerms?: string;
  verificationStatus: MarketVerificationStatus;
  evidenceUri?: string | null;
  evidenceDocumentId?: string | null;
  evidenceSha256?: string | null;
  revokedAt?: string | null;
  revocationReason?: string | null;
}

export interface BimMaterialRequirement {
  id: string;
  ownerId: string;
  projectId: string;
  modelRevisionId: string;
  elementGlobalId: string;
  productCategory: string;
  specification: Record<string, string | number | boolean>;
  quantity: number;
  unit: string;
  requiredBy: string | null;
  status: "draft" | "review" | "approved" | "procurement" | "fulfilled" | "cancelled";
}

export interface MarketOfferValidationContext {
  now?: string;
  maxObservationAgeMs?: number;
}

const isIsoDate = (value: string): boolean =>
  !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);

export const validateMarketOffer = (
  offer: MarketOffer,
  context: MarketOfferValidationContext = {},
): string[] => {
  const issues: string[] = [];
  if (!offer.id.trim()) issues.push("Offer id is required");
  if (!offer.supplierId.trim()) issues.push("Supplier id is required");
  if (!offer.productId.trim()) issues.push("Product id is required");
  if (!offer.sourceReference.trim()) issues.push("Offer source reference is required");
  if (!isIsoDate(offer.observedAt)) issues.push("Offer observedAt must be an ISO timestamp");
  if (!offer.validUntil) issues.push("Published offer must have an explicit validity deadline");
  if (offer.validUntil !== null && !isIsoDate(offer.validUntil)) issues.push("Offer validUntil must be an ISO timestamp");
  if (offer.validUntil && isIsoDate(offer.validUntil) && isIsoDate(offer.observedAt) &&
      Date.parse(offer.validUntil) <= Date.parse(offer.observedAt)) {
    issues.push("Offer validity must end after it was observed");
  }
  if (context.now && isIsoDate(context.now) && isIsoDate(offer.observedAt) &&
      Date.parse(offer.observedAt) > Date.parse(context.now)) {
    issues.push("Offer observedAt cannot be in the future");
  }
  if (context.now && isIsoDate(offer.validUntil ?? "") && Date.parse(offer.validUntil!) <= Date.parse(context.now)) {
    issues.push("Offer is expired");
  }
  if (context.now && context.maxObservationAgeMs !== undefined && isIsoDate(offer.observedAt) &&
      Date.parse(context.now) - Date.parse(offer.observedAt) > context.maxObservationAgeMs) {
    issues.push("Offer observation is stale");
  }
  if (!["supplier_confirmed", "transaction_verified"].includes(offer.verificationStatus)) {
    issues.push("Published offer requires supplier or transaction verification");
  }
  if (!Number.isSafeInteger(offer.priceMinor) || offer.priceMinor < 0) issues.push("Offer priceMinor must be a non-negative safe integer");
  if (!/^[A-Z]{3}$/.test(offer.currency)) issues.push("Offer currency must be an ISO 4217 code");
  if (!offer.unit.trim()) issues.push("Offer unit is required");
  if (offer.taxRatePercent !== null && (!Number.isFinite(offer.taxRatePercent) || offer.taxRatePercent < 0 || offer.taxRatePercent > 100)) {
    issues.push("Offer tax rate must be between 0 and 100");
  }
  if (offer.leadTimeDays !== null && (!Number.isInteger(offer.leadTimeDays) || offer.leadTimeDays < 0)) {
    issues.push("Offer lead time must be a non-negative integer or null");
  }
  if (!offer.deliveryRegion.trim()) issues.push("Offer delivery region is required");
  return issues;
};

export const assertValidBimMaterialRequirement = (requirement: BimMaterialRequirement): void => {
  if (!requirement.id.trim() || !requirement.ownerId.trim() || !requirement.projectId.trim() || !requirement.modelRevisionId.trim()) {
    throw new Error("Requirement, owner, project and model revision identifiers are required");
  }
  if (!isValidIfcGlobalId(requirement.elementGlobalId)) {
    throw new Error("Requirement must reference a valid IFC GlobalId");
  }
  if (!requirement.productCategory.trim() || !requirement.unit.trim()) {
    throw new Error("Requirement category and unit are required");
  }
  if (!Number.isFinite(requirement.quantity) || requirement.quantity <= 0) {
    throw new Error("Requirement quantity must be a positive finite number");
  }
};
