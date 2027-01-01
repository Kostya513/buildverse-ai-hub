import { createHmac } from "node:crypto";
import type { BuyerVerificationAlertChannel } from "./BuyerVerificationAlertDeliveryWorker";

export interface BuildverseHttpsAlertChannelOptions {
  endpoint: string;
  allowedHostname: string;
  secret: string;
  channelId?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

const MAX_RESPONSE_BYTES = 8192;
const MAX_PAYLOAD_BYTES = 16384;

const validateEndpoint = (endpoint: string, allowedHostname: string): URL => {
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new Error("Alert endpoint must be a valid HTTPS URL"); }
  const host = allowedHostname.trim().toLowerCase();
  if (!host || url.protocol !== "https:" || url.hostname.toLowerCase() !== host ||
      url.port !== "" || url.username || url.password || url.search || url.hash ||
      url.hostname === "localhost" || url.hostname.endsWith(".localhost") ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) || url.hostname.includes(":")) {
    throw new Error("Alert endpoint must use HTTPS on the exact deployment-allowlisted hostname and default port");
  }
  return url;
};

/** Server-owned HTTPS alert transport. A receiver must durably deduplicate X-Buildverse-Idempotency-Key. */
export class BuildverseHttpsAlertChannel implements BuyerVerificationAlertChannel {
  readonly channelId: string;
  private readonly endpoint: URL;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly timeoutMs: number;

  constructor(private readonly options: BuildverseHttpsAlertChannelOptions) {
    if (Buffer.byteLength(options.secret, "utf8") < 32) throw new Error("Alert webhook secret must contain at least 32 UTF-8 bytes");
    this.endpoint = validateEndpoint(options.endpoint, options.allowedHostname);
    this.channelId = options.channelId ?? "buildverse-https-webhook";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.timeoutMs = options.timeoutMs ?? 5000;
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 250 || this.timeoutMs > 30000) {
      throw new Error("Alert webhook timeout must be between 250 and 30000 milliseconds");
    }
  }

  async deliver(input: Parameters<BuyerVerificationAlertChannel["deliver"]>[0]): ReturnType<BuyerVerificationAlertChannel["deliver"]> {
    const body = JSON.stringify({
      schema: "buildverse.operational-alert.v1",
      alertId: input.alertId,
      eventCode: input.eventCode,
      severity: input.severity,
      occurredAt: this.now().toISOString(),
      payload: input.payload,
    });
    if (Buffer.byteLength(body, "utf8") > MAX_PAYLOAD_BYTES) {
      return { status: "permanent_failure", errorCode: "alert_payload_too_large" };
    }
    const timestamp = Math.floor(this.now().getTime() / 1000).toString();
    const signature = createHmac("sha256", this.options.secret)
      .update(timestamp + "." + body, "utf8").digest("hex");
    let response: Response;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: "POST",
        redirect: "error",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          "x-buildverse-timestamp": timestamp,
          "x-buildverse-signature": "sha256=" + signature,
          "x-buildverse-idempotency-key": input.idempotencyKey,
        },
        body,
      });
    } catch {
      return { status: "unknown", errorCode: "alert_webhook_delivery_unknown" };
    } finally {
      clearTimeout(timeout);
    }
    try {
      if (response.body) {
        const reader = response.body.getReader();
        let receivedBytes = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          receivedBytes += chunk.value.byteLength;
          if (receivedBytes > MAX_RESPONSE_BYTES) {
            await reader.cancel();
            return { status: "unknown", errorCode: "alert_webhook_response_too_large" };
          }
        }
      }
    } catch {
      return { status: "unknown", errorCode: "alert_webhook_response_unreadable" };
    }
    if (response.status === 429 || response.status >= 500) {
      return { status: "retryable_failure", errorCode: "alert_webhook_temporary_http_" + response.status };
    }
    if (!response.ok) {
      return { status: "permanent_failure", errorCode: "alert_webhook_rejected_http_" + response.status };
    }
    const receipt = response.headers.get("x-buildverse-delivery-receipt")?.trim();
    const idempotencyAccepted = response.headers.get("x-buildverse-idempotency-accepted");
    if (!receipt || receipt.length > 256 || !/^[A-Za-z0-9._:-]+$/.test(receipt) || idempotencyAccepted !== "true") {
      return { status: "unknown", errorCode: "alert_webhook_receipt_unverified" };
    }
    return { status: "delivered", providerReference: receipt };
  }
}
