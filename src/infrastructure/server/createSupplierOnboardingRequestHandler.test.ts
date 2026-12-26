import { describe, expect, it, vi } from "vitest";
import type { SupplierOnboardingRepository } from "@/application/ports/SupplierOnboardingRepository";
import { createSupplierOnboardingRequestHandler } from "./createSupplierOnboardingRequestHandler";

const valid = {
  legalName: "Example Construction GmbH",
  registrationNumber: "HRB-123456",
  countryCode: "de",
  website: "https://example.test",
  contactEmail: "BUYER@EXAMPLE.TEST",
};
const app = {
  applicationId: "application-1", legalName: valid.legalName,
  registrationNumber: valid.registrationNumber, countryCode: "DE",
  website: valid.website, contactEmail: "buyer@example.test",
  status: "submitted" as const, submittedAt: "2026-12-26T10:00:00.000Z",
  reviewedAt: null, reviewReason: null,
};
const harness = (authenticated = true) => {
  const repository = {
    submit: vi.fn(async () => ({ application: app, replayed: false })),
    listOwn: vi.fn(async () => [app]),
  } as unknown as SupplierOnboardingRepository;
  const authenticator = { authenticate: vi.fn(async () => authenticated ? { ownerId: "session-user" } : null) };
  const handler = createSupplierOnboardingRequestHandler({
    authenticator, repository, now: () => new Date("2026-12-26T10:00:00.000Z"), createId: () => "application-1",
  });
  return { handler, repository, authenticator };
};
const post = (body: unknown, key = "request-1") => new Request(
  "https://buildverse.test/api/v1/market/supplier-onboarding/applications",
  { method: "POST", headers: { "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(body) },
);

describe("supplier onboarding applicant API", () => {
  it("requires a verified session before reading or writing", async () => {
    const h = harness(false);
    expect((await h.handler(post(valid))).status).toBe(401);
    expect((await h.handler(new Request("https://buildverse.test/api/v1/market/supplier-onboarding/applications"))).status).toBe(401);
    expect(h.repository.submit).not.toHaveBeenCalled();
    expect(h.repository.listOwn).not.toHaveBeenCalled();
  });

  it("derives applicant identity from the session and normalizes submitted fields", async () => {
    const h = harness();
    const response = await h.handler(post(valid));
    expect(response.status).toBe(201);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
    expect(h.repository.submit).toHaveBeenCalledWith(expect.objectContaining({
      applicantUserId: "session-user", applicationId: "application-1",
      countryCode: "DE", contactEmail: "buyer@example.test", idempotencyKey: "request-1",
    }));
  });

  it("rejects client attempts to set applicant, supplier, review or membership authority", async () => {
    const h = harness();
    for (const field of ["applicantUserId","supplierId","status","reviewedBy","reviewedAt","reviewReason","role","providerIdentity"]) {
      expect((await h.handler(post({ ...valid, [field]: "attacker-value" }))).status).toBe(400);
    }
    expect(h.repository.submit).not.toHaveBeenCalled();
  });

  it("requires an idempotency key and validates legal identity fields", async () => {
    const h = harness();
    expect((await h.handler(post(valid, ""))).status).toBe(400);
    expect((await h.handler(post({ ...valid, countryCode: "DEU" }))).status).toBe(400);
    expect((await h.handler(post({ ...valid, contactEmail: "invalid" }))).status).toBe(400);
    expect(h.repository.submit).not.toHaveBeenCalled();
  });

  it("accepts only HTTP and HTTPS website URLs", async () => {
    const h = harness();
    expect((await h.handler(post({ ...valid, website: "ftp://example.test/catalog" }))).status).toBe(400);
    expect((await h.handler(post({ ...valid, website: "javascript:alert(1)" }))).status).toBe(400);
    expect((await h.handler(post({ ...valid, website: "https://example.test" }))).status).toBe(201);
  });

  it("lists only the authenticated applicant's own applications", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/supplier-onboarding/applications?applicantUserId=attacker"));
    expect(response.status).toBe(200);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "read");
    expect(h.repository.listOwn).toHaveBeenCalledWith("session-user");
    await expect(response.json()).resolves.toMatchObject({ applications: [app] });
  });

  it("returns replay status from the durable repository", async () => {
    const h = harness();
    vi.mocked(h.repository.submit).mockResolvedValueOnce({ application: app, replayed: true });
    const response = await h.handler(post(valid));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ replayed: true, status: "submitted" });
  });

  it("does not expose approval or review endpoints", async () => {
    const h = harness();
    const response = await h.handler(new Request("https://buildverse.test/api/v1/market/supplier-onboarding/applications/application-1/approve", { method: "POST" }));
    expect(response.status).toBe(404);
    expect(h.repository.submit).not.toHaveBeenCalled();
  });
});
