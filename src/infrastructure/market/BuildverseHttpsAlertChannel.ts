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

const ipv4ToBigInt = (address: string): bigint | null => {
  const parts = address.split(".");
  if (parts.length !== 4 || parts.some(part => !/^\\d{1,3}$/.test(part) || Number(part) > 255)) return null;
  return parts.reduce((value, part) => (value << 8n) | BigInt(Number(part)), 0n);
};

const ipv6ToBigInt = (address: string): bigint | null => {
  let value = address.toLowerCase();
  if (value.includes(".")) {
    const separator = value.lastIndexOf(":");
    const ipv4 = ipv4ToBigInt(value.slice(separator + 1));
    if (ipv4 === null) return null;
    value = value.slice(0, separator) + ":" + ((ipv4 >> 16n).toString(16)) + ":" + ((ipv4 & 0xffffn).toString(16));
  }
  if ((value.match(/::/g) ?? []).length > 1) return null;
  const compressed = value.includes("::");
  const halves = value.split("::");
  const left = halves[0] ? halves[0].split(":") : [];
  const right = compressed && halves[1] ? halves[1].split(":") : [];
  if (!compressed && left.length !== 8) return null;
  const missing = 8 - left.length - right.length;
  if (compressed && missing < 1) return null;
  const groups = [...left, ...Array(compressed ? missing : 0).fill("0"), ...right];
  if (groups.length !== 8 || groups.some(group => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.reduce((result, group) => (result << 16n) | BigInt("0x" + group), 0n);
};

const inCidr = (value: bigint, network: bigint, prefix: number, bits: number): boolean => {
  const shift = BigInt(bits - prefix);
  return (value >> shift) === (network >> shift);
};

const ipv4BlockedCidrs: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
].map(([network, prefix]) => [network as string, prefix as number] as const);

const ipv6BlockedCidrs: ReadonlyArray<readonly [bigint, number]> = [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
].map(([network, prefix]) => [ipv6ToBigInt(network as string)!, prefix as number] as const);

const isPublicAddress = (address: string): boolean => {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4ToBigInt(address);
    return value !== null && !ipv4BlockedCidrs.some(([network, prefix]) => {
      const parsed = ipv4ToBigInt(network);
      return parsed !== null && inCidr(value, parsed, prefix, 32);
    });
  }
  if (family === 6) {
    const value = ipv6ToBigInt(address);
    if (value === null || !inCidr(value, ipv6ToBigInt("2000::")!, 3, 128)) return false;
    return !ipv6BlockedCidrs.some(([network, prefix]) => inCidr(value, network, prefix, 128));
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
