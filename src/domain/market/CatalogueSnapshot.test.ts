// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  assertValidProductSpecificationSnapshot,
  type ProductSpecificationSnapshot,
} from "./CatalogueSnapshot";

const snapshot = (overrides: Partial<ProductSpecificationSnapshot> = {}): ProductSpecificationSnapshot => ({
  id: "snapshot-1",
  productId: "product-1",
  catalogueVersion: "v1",
  capturedAt: "2026-12-19T10:00:00.000Z",
  sourceReference: "manufacturer-feed:product-1",
  sourcePublisher: "Example Manufacturer",
  product: {
    id: "product-1",
    manufacturer: "Example Manufacturer",
    name: "Mineral wool board",
    category: "insulation",
    technicalAttributes: { lambda: 0.035, fireClass: "A1" },
    declaredUnit: "m2",
    certificates: [],
  },
  evidence: [{
    id: "evidence-1",
    kind: "technical_datasheet",
    title: "Technical data sheet",
    issuer: "Example Manufacturer",
    sourceReference: "document:datasheet-1",
    checksumSha256: "a".repeat(64),
    issuedAt: "2026-01-01T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z",
    status: "verified",
    verifiedAt: "2026-12-19T10:00:00.000Z",
  }],
  ...overrides,
});

describe("product catalogue specification snapshots", () => {
  it("accepts a versioned product snapshot with traceable evidence", () => {
    expect(() => assertValidProductSpecificationSnapshot(snapshot())).not.toThrow();
  });

  it("rejects a product payload whose identity differs from the snapshot key", () => {
    expect(() => assertValidProductSpecificationSnapshot(snapshot({
      product: { ...snapshot().product, id: "other-product" },
    }))).toThrow("identity does not match");
  });

  it("requires a checksum and issuer for every evidence document", () => {
    expect(() => assertValidProductSpecificationSnapshot(snapshot({
      evidence: [{ ...snapshot().evidence[0], checksumSha256: "not-a-hash", issuer: "" }],
    }))).toThrow("title, issuer and source reference");
    expect(() => assertValidProductSpecificationSnapshot(snapshot({
      evidence: [{ ...snapshot().evidence[0], checksumSha256: "bad" }],
    }))).toThrow("SHA-256 checksum");
  });

  it("does not allow verified evidence without a verification timestamp", () => {
    expect(() => assertValidProductSpecificationSnapshot(snapshot({
      evidence: [{ ...snapshot().evidence[0], verifiedAt: null }],
    }))).toThrow("requires verifiedAt");
  });

  it("rejects duplicate evidence IDs and impossible validity dates", () => {
    const evidence = snapshot().evidence[0];
    expect(() => assertValidProductSpecificationSnapshot(snapshot({
      evidence: [evidence, { ...evidence, title: "Second document" }],
    }))).toThrow("unique");
    expect(() => assertValidProductSpecificationSnapshot(snapshot({
      evidence: [{ ...evidence, validUntil: "2025-01-01T00:00:00.000Z" }],
    }))).toThrow("expire before");
  });
});
