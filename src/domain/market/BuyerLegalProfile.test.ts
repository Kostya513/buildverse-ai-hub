// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createBuyerLegalProfile, normalizeBuyerLegalProfileIdentity } from "./BuyerLegalProfile";

const base = {
  profileId: "buyer-profile-1", ownerId: "owner-1", projectId: "project-1",
  revisionNumber: 1,
  identity: {
    countryCode: "de", legalName: "Example GmbH",
    registrationIdentifierType: "Handelsregister", registrationIdentifier: "HRB 123456",
    taxIdentifierType: "USt-IdNr", taxIdentifier: "DE123456789",
    legalForm: "GmbH",
  },
  createdBy: "user-1", createdAt: "2026-12-30T00:00:00.000Z",
};

describe("buyer legal profile domain", () => {
  it("normalizes a submitted legal identity without claiming verification", () => {
    expect(createBuyerLegalProfile(base)).toMatchObject({
      profileId: "buyer-profile-1", ownerId: "owner-1", projectId: "project-1",
      revisionNumber: 1, countryCode: "DE", legalName: "Example GmbH",
      registrationIdentifier: "HRB 123456",
    });
  });
  it("requires a valid country code and registration identity", () => {
    expect(() => normalizeBuyerLegalProfileIdentity({ ...base.identity, countryCode: "DEU" }))
      .toThrow("country code is invalid");
    expect(() => normalizeBuyerLegalProfileIdentity({ ...base.identity, legalName: " " }))
      .toThrow("legal name");
    expect(() => normalizeBuyerLegalProfileIdentity({ ...base.identity, registrationIdentifier: " " }))
      .toThrow("registration identifier");
  });
  it("requires tax identifier and type together", () => {
    expect(() => normalizeBuyerLegalProfileIdentity({ ...base.identity, taxIdentifierType: null }))
      .toThrow("supplied together");
    expect(() => normalizeBuyerLegalProfileIdentity({ ...base.identity, taxIdentifier: null }))
      .toThrow("supplied together");
  });
  it("rejects malformed actor, revision and timestamp", () => {
    expect(() => createBuyerLegalProfile({ ...base, createdBy: " " })).toThrow("actor");
    expect(() => createBuyerLegalProfile({ ...base, revisionNumber: 0 })).toThrow("revision");
    expect(() => createBuyerLegalProfile({ ...base, createdAt: "bad" })).toThrow("timestamp");
  });
});
