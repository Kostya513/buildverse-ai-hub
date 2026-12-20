// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  assertValidBimMaterialRequirement,
  validateMarketOffer,
  validateProductCertificates,
  type BimMaterialRequirement,
  type MarketOffer,
} from "./ConstructionMarket";

const offer = (overrides: Partial<MarketOffer> = {}): MarketOffer => ({
  id: "offer-1",
  supplierId: "supplier-1",
  productId: "product-1",
  sourceType: "manual_quote",
  sourceReference: "quote-2026-001",
  observedAt: "2026-12-18T10:00:00.000Z",
  validUntil: "2026-12-31T23:59:59.000Z",
  priceMinor: 125000,
  currency: "EUR",
  unit: "m3",
  taxRatePercent: 19,
  taxIncluded: false,
  availability: "in_stock",
  leadTimeDays: 3,
  deliveryRegion: "DE-HE",
  verificationStatus: "supplier_confirmed",
  ...overrides,
});

const requirement = (overrides: Partial<BimMaterialRequirement> = {}): BimMaterialRequirement => ({
  id: "requirement-1",
  ownerId: "owner-1",
  projectId: "project-1",
  modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK",
  productCategory: "concrete",
  specification: { strengthClass: "C30/37" },
  quantity: 24.5,
  unit: "m3",
  requiredBy: null,
  status: "draft",
  ...overrides,
});

describe("construction market domain invariants", () => {
  it("accepts an offer with source, timestamp, currency, unit and tax basis", () => {
    expect(validateMarketOffer(offer())).toEqual([]);
  });

  it("rejects missing provenance, invalid currency and unsafe prices", () => {
    expect(validateMarketOffer(offer({
      sourceReference: "",
      currency: "EURO",
      priceMinor: Number.MAX_SAFE_INTEGER + 1,
    }))).toEqual(expect.arrayContaining([
      "Offer source reference is required",
      "Offer currency must be an ISO 4217 code",
      "Offer priceMinor must be a non-negative safe integer",
    ]));
  });

  it("rejects offers without a validity deadline or supplier-level confirmation", () => {
    expect(validateMarketOffer(offer({ validUntil: null }))).toContain("Published offer must have an explicit validity deadline");
    expect(validateMarketOffer(offer({ verificationStatus: "source_confirmed" }))).toContain("Published offer requires supplier or transaction verification");
  });

  it("rejects future and stale observations", () => {
    expect(validateMarketOffer(offer({ observedAt: "2026-12-21T00:00:00.000Z" }), { now: "2026-12-20T12:00:00.000Z" }))
      .toContain("Offer observedAt cannot be in the future");
    expect(validateMarketOffer(offer(), { now: "2026-12-20T12:00:00.000Z", maxObservationAgeMs: 1000 }))
      .toContain("Offer observation is stale");
  });

  it("flags expired offers instead of presenting them as current", () => {
    expect(validateMarketOffer(offer(), { now: "2027-01-01T00:00:00.000Z" })).toContain("Offer is expired");
  });

  it("validates certificate identity, validity interval and evidence integrity", () => {
    expect(validateProductCertificates([{ name: "CE declaration", issuer: "Notified body", documentId: "DOC-42",
      validFrom: "2026-01-01T00:00:00.000Z", validUntil: "2027-01-01T00:00:00.000Z", evidenceSha256: "a".repeat(64) }])).toEqual([]);
    expect(validateProductCertificates([{ name: "CE declaration", validFrom: "2027-01-01T00:00:00.000Z",
      validUntil: "2026-01-01T00:00:00.000Z", evidenceSha256: "invalid" }])).toEqual(expect.arrayContaining([
        "Certificate 1 validity must end after it begins",
        "Certificate 1 evidence SHA-256 must contain 64 lowercase hexadecimal characters",
      ]));
  });

  it("requires a BIM requirement to point to a valid IFC element identity", () => {
    expect(() => assertValidBimMaterialRequirement(requirement())).not.toThrow();
    expect(() => assertValidBimMaterialRequirement(requirement({ elementGlobalId: "not-an-ifc-id" })))
      .toThrow("valid IFC GlobalId");
  });

  it("rejects non-positive or non-finite takeoff quantities", () => {
    expect(() => assertValidBimMaterialRequirement(requirement({ quantity: 0 }))).toThrow("positive finite");
    expect(() => assertValidBimMaterialRequirement(requirement({ quantity: Number.NaN }))).toThrow("positive finite");
  });
});
