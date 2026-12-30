import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { HmacBuyerLegalVerificationWebhookAuthenticator } from "./BuyerLegalVerificationWebhookAuthenticator";

const secret = "production-provider-webhook-secret-with-32-bytes-minimum";
const timestamp = "1798632000";
const now = new Date(Number(timestamp) * 1000);
const body = JSON.stringify({
  eventId: "provider-event-1",
  eventType: "buyer.legal_verification.completed",
  providerIdentity: "trusted-registry-eu",
  attemptId: 42,
  ownerId: "owner-1",
  projectId: "project-1",
  profileId: "profile-1",
});
const sign = (rawBody: string, signedAt = timestamp, key = secret) =>
  "sha256=" + createHmac("sha256", key).update(signedAt).update(".").update(rawBody).digest("hex");

describe("HmacBuyerLegalVerificationWebhookAuthenticator", () => {
  const verifier = new HmacBuyerLegalVerificationWebhookAuthenticator(300);

  it("authenticates the exact raw body and timestamp", () => {
    expect(verifier.verify({ rawBody: body, timestamp, signature: sign(body), secret, now })).toBe(true);
  });

  it("rejects a changed body even when the event fields look equivalent", () => {
    expect(verifier.verify({ rawBody: body + " ", timestamp, signature: sign(body), secret, now })).toBe(false);
  });

  it("rejects a signature produced with another provider secret", () => {
    expect(verifier.verify({ rawBody: body, timestamp, signature: sign(body, timestamp, "different-provider-secret-with-more-than-32-bytes"), secret, now })).toBe(false);
  });

  it("rejects stale timestamps to limit captured-request replay", () => {
    const stale = String(Number(timestamp) - 301);
    expect(verifier.verify({ rawBody: body, timestamp: stale, signature: sign(body, stale), secret, now })).toBe(false);
  });

  it("rejects malformed timestamps, signatures and weak secrets", () => {
    expect(verifier.verify({ rawBody: body, timestamp: "not-a-time", signature: sign(body), secret, now })).toBe(false);
    expect(verifier.verify({ rawBody: body, timestamp, signature: "sha256=bad", secret, now })).toBe(false);
    expect(verifier.verify({ rawBody: body, timestamp, signature: sign(body), secret: "short", now })).toBe(false);
  });

  it("rejects timestamps outside the allowed future window", () => {
    const future = String(Number(timestamp) + 301);
    expect(verifier.verify({ rawBody: body, timestamp: future, signature: sign(body, future), secret, now })).toBe(false);
  });
});
