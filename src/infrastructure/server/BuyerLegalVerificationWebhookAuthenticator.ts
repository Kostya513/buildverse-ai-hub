import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies a provider webhook over the exact raw HTTP body.
 * The caller must enforce a unique provider event ID in durable storage;
 * this primitive authenticates bytes and freshness, not replay uniqueness.
 */
export interface BuyerLegalVerificationWebhookAuthenticator {
  verify(input: {
    rawBody: string;
    timestamp: string;
    signature: string;
    secret: string;
    now?: Date;
  }): boolean;
}

export class HmacBuyerLegalVerificationWebhookAuthenticator
implements BuyerLegalVerificationWebhookAuthenticator {
  constructor(private readonly maxClockSkewSeconds = 300) {
    if (!Number.isSafeInteger(maxClockSkewSeconds) || maxClockSkewSeconds < 1 || maxClockSkewSeconds > 3600) {
      throw new Error("Webhook clock skew must be an integer between 1 and 3600 seconds");
    }
  }

  verify(input: {
    rawBody: string;
    timestamp: string;
    signature: string;
    secret: string;
    now?: Date;
  }): boolean {
    if (typeof input.rawBody !== "string" || typeof input.timestamp !== "string" ||
        typeof input.signature !== "string" || typeof input.secret !== "string") return false;
    if (Buffer.byteLength(input.secret, "utf8") < 32) return false;
    if (!/^[0-9]{10}$/.test(input.timestamp)) return false;
    if (!/^sha256=[a-f0-9]{64}$/.test(input.signature)) return false;

    const now = input.now ?? new Date();
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) return false;
    const timestampSeconds = Number(input.timestamp);
    if (!Number.isSafeInteger(timestampSeconds) ||
        Math.abs(Math.floor(nowMs / 1000) - timestampSeconds) > this.maxClockSkewSeconds) return false;

    const expected = createHmac("sha256", input.secret)
      .update(input.timestamp, "utf8")
      .update(".", "utf8")
      .update(input.rawBody, "utf8")
      .digest();
    const supplied = Buffer.from(input.signature.slice("sha256=".length), "hex");
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  }
}
