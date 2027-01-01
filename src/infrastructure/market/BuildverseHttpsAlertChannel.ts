import { createHmac } from "node:crypto";
import { request as httpsRequest } from "node:https";
import type { BuyerVerificationAlertChannel } from "./BuyerVerificationAlertDeliveryWorker";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface BuildverseHttpsAlertChannelOptions {
  resolveAddresses?: (hostname: string) => Promise<ReadonlyArray<{ address: string; family: number }>>;
  endpoint: string;
  allowedHostname: string;
  secret: string;
  channelId?: string;
  timeoutMs?: number;
  requestImpl?: (input: { url: URL; address: string; family: number; headers: Record<string, string>; body: string; timeoutMs: number }) => Promise<{ statusCode: number; headers: Readonly<Record<string, string | string[] | undefined>>; responseTooLarge: boolean }>;
  now?: () => Date;
}

const MAX_RESPONSE_BYTES = 8192;
const MAX_PAYLOAD_BYTES = 16384;

const isPublicAddress = (address: string): boolean => {
  const family = isIP(address);
  if (family === 4) {
    const [a, b, c] = address.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 0 || b === 88 || b === 168)) return false;
    if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
    if (a === 203 && b === 0) return false;
    if (a === 255 && b === 255 && c === 255) return false;
    return true;
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    if (!normalized.startsWith("2") && !normalized.startsWith("3")) return false;
    if (normalized.startsWith("2001:db8:") || normalized.startsWith("2001:0db8:") || normalized.startsWith("::ffff:")) return false;
    return true;
  }
  return false;
};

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

const pinnedHttpsRequest = (input: { url: URL; address: string; family: number; headers: Record<string, string>; body: string; timeoutMs: number }) =>
  new Promise<{ statusCode: number; headers: Readonly<Record<string, string | string[] | undefined>>; responseTooLarge: boolean }>((resolve, reject) => {
    let settled = false;
    let received = 0;
    const finish = (value: { statusCode: number; headers: Readonly<Record<string, string | string[] | undefined>>; responseTooLarge: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(() => {
      request.destroy(new Error("Alert webhook request timed out"));
      if (!settled) {
        settled = true;
        reject(new Error("Alert webhook request timed out"));
      }
    }, input.timeoutMs);
    const request = httpsRequest({
      protocol: "https:",
      hostname: input.url.hostname,
      port: 443,
      path: input.url.pathname,
      method: "POST",
      headers: { ...input.headers, "content-length": Buffer.byteLength(input.body, "utf8") },
      servername: input.url.hostname,
      rejectUnauthorized: true,
      lookup: (_hostname, _options, callback) => callback(null, input.address, input.family),
    }, response => {
      response.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > MAX_RESPONSE_BYTES) {
          response.destroy();
          finish({ statusCode: response.statusCode ?? 0, headers: response.headers, responseTooLarge: true });
        }
      });
      response.on("end", () => finish({ statusCode: response.statusCode ?? 0, headers: response.headers, responseTooLarge: false }));
      response.on("error", fail);
    });
    request.on("error", fail);
    request.end(input.body);
  });

/** HTTPS transport pins the validated DNS address into the TLS connection; SNI and certificate checks retain the allowlisted hostname. */
export class BuildverseHttpsAlertChannel implements BuyerVerificationAlertChannel {
  readonly channelId: string;
  private readonly endpoint: URL;
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly resolveAddresses: NonNullable<BuildverseHttpsAlertChannelOptions["resolveAddresses"]>;
  private readonly requestImpl: NonNullable<BuildverseHttpsAlertChannelOptions["requestImpl"]>;

  constructor(private readonly options: BuildverseHttpsAlertChannelOptions) {
    if (Buffer.byteLength(options.secret, "utf8") < 32) throw new Error("Alert webhook secret must contain at least 32 UTF-8 bytes");
    this.endpoint = validateEndpoint(options.endpoint, options.allowedHostname);
    this.channelId = options.channelId ?? "buildverse-https-webhook";
    this.resolveAddresses = options.resolveAddresses ?? (hostname => lookup(hostname, { all: true, verbatim: true }));
    this.requestImpl = options.requestImpl ?? pinnedHttpsRequest;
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
    if (Buffer.byteLength(body, "utf8") > MAX_PAYLOAD_BYTES) return { status: "permanent_failure", errorCode: "alert_payload_too_large" };

    let addresses: ReadonlyArray<{ address: string; family: number }>;
    try {
      addresses = await this.resolveAddresses(this.endpoint.hostname);
    } catch {
      return { status: "retryable_failure", errorCode: "alert_webhook_dns_resolution_failed" };
    }
    if (!addresses.length || addresses.some(item => !isPublicAddress(item.address) || isIP(item.address) !== item.family)) {
      return { status: "permanent_failure", errorCode: "alert_webhook_destination_not_public" };
    }
    const pinned = addresses[0];
    const timestamp = Math.floor(this.now().getTime() / 1000).toString();
    const signature = createHmac("sha256", this.options.secret).update(timestamp + "." + body, "utf8").digest("hex");
    try {
      const response = await this.requestImpl({
        url: this.endpoint,
        address: pinned.address,
        family: pinned.family,
        timeoutMs: this.timeoutMs,
        body,
        headers: {
          "content-type": "application/json",
          "x-buildverse-timestamp": timestamp,
          "x-buildverse-signature": "sha256=" + signature,
          "x-buildverse-idempotency-key": input.idempotencyKey,
        },
      });
      if (response.responseTooLarge) return { status: "unknown", errorCode: "alert_webhook_response_too_large" };
      if (response.statusCode === 429 || response.statusCode >= 500) return { status: "retryable_failure", errorCode: "alert_webhook_temporary_http_" + response.statusCode };
      if (response.statusCode < 200 || response.statusCode >= 300) return { status: "permanent_failure", errorCode: "alert_webhook_rejected_http_" + response.statusCode };
      const header = (name: string) => {
        const value = response.headers[name] ?? response.headers[name.toLowerCase()];
        return Array.isArray(value) ? value[0]?.trim() : value?.trim();
      };
      const receipt = header("x-buildverse-delivery-receipt");
      if (!receipt || receipt.length > 256 || !/^[A-Za-z0-9._:-]+$/.test(receipt) || header("x-buildverse-idempotency-accepted") !== "true") {
        return { status: "unknown", errorCode: "alert_webhook_receipt_unverified" };
      }
      return { status: "delivered", providerReference: receipt };
    } catch {
      return { status: "unknown", errorCode: "alert_webhook_delivery_unknown" };
    }
  }
}
