import type { ConstructionProduct } from "@/domain/market/ConstructionMarket";

export type CatalogueEvidenceKind =
  | "technical_datasheet"
  | "certificate"
  | "declaration"
  | "test_report"
  | "environmental_declaration";
export type CatalogueEvidenceStatus = "unverified" | "verified" | "expired" | "revoked";

export interface CatalogueEvidenceDocument {
  id: string;
  kind: CatalogueEvidenceKind;
  title: string;
  issuer: string;
  sourceReference: string;
  checksumSha256: string;
  issuedAt: string;
  validUntil: string | null;
  status: CatalogueEvidenceStatus;
  verifiedAt: string | null;
}

export interface ProductSpecificationSnapshot {
  id: string;
  productId: string;
  catalogueVersion: string;
  capturedAt: string;
  sourceReference: string;
  sourcePublisher: string;
  product: ConstructionProduct;
  evidence: CatalogueEvidenceDocument[];
}

/** A snapshot is immutable: a changed specification or evidence set gets a new version and ID. */
export const assertValidProductSpecificationSnapshot = (
  snapshot: ProductSpecificationSnapshot,
): void => {
  const required = [
    snapshot.id,
    snapshot.productId,
    snapshot.catalogueVersion,
    snapshot.sourceReference,
    snapshot.sourcePublisher,
    snapshot.product.id,
    snapshot.product.manufacturer,
    snapshot.product.name,
    snapshot.product.category,
    snapshot.product.declaredUnit,
  ];
  if (required.some((value) => !value.trim())) {
    throw new Error("Catalogue snapshot identity, provenance and product fields are required");
  }
  if (snapshot.product.id !== snapshot.productId) {
    throw new Error("Catalogue snapshot product identity does not match its product payload");
  }
  if (!isIsoTimestamp(snapshot.capturedAt)) {
    throw new Error("Catalogue snapshot capturedAt must be an ISO timestamp");
  }
  if (!Array.isArray(snapshot.evidence)) {
    throw new Error("Catalogue snapshot evidence must be an array");
  }
  const evidenceIds = new Set<string>();
  for (const document of snapshot.evidence) {
    if (!document.id.trim() || evidenceIds.has(document.id)) {
      throw new Error("Catalogue evidence identifiers must be non-empty and unique");
    }
    evidenceIds.add(document.id);
    if (!document.title.trim() || !document.issuer.trim() || !document.sourceReference.trim()) {
      throw new Error("Catalogue evidence title, issuer and source reference are required");
    }
    if (!/^[a-f0-9]{64}$/i.test(document.checksumSha256)) {
      throw new Error("Catalogue evidence requires a SHA-256 checksum");
    }
    if (!isIsoTimestamp(document.issuedAt) ||
        (document.validUntil !== null && !isIsoTimestamp(document.validUntil)) ||
        (document.verifiedAt !== null && !isIsoTimestamp(document.verifiedAt))) {
      throw new Error("Catalogue evidence dates must be ISO timestamps");
    }
    if (document.validUntil && Date.parse(document.validUntil) < Date.parse(document.issuedAt)) {
      throw new Error("Catalogue evidence cannot expire before it was issued");
    }
    if (document.status === "verified" && !document.verifiedAt) {
      throw new Error("Verified catalogue evidence requires verifiedAt");
    }
    if (document.status !== "verified" && document.verifiedAt) {
      throw new Error("Only verified catalogue evidence may have verifiedAt");
    }
  }
};

const isIsoTimestamp = (value: string): boolean =>
  !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);
