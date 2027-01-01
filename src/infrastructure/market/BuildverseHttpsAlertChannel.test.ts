import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BuildverseHttpsAlertChannel, type BuildverseHttpsAlertChannelOptions } from "./BuildverseHttpsAlertChannel";

const secret = "a".repeat(40);
const input = { alertId: "alert-123", eventCode: "queue_critical", severity: "critical", payload: { count: 12 }, idempotencyKey: "alert-123" };
const dns = async () => [{ address: "93.184.216.34", family: 4 }];
const delivered = { statusCode: 202, headers: { "x-buildverse-delivery-receipt": "receipt-123", "x-buildverse-idempotency-accepted": "true" }, responseTooLarge: false };

describe("BuildverseHttpsAlertChannel", () => {
  it("signs the exact timestamp and raw JSON body and passes the pinned address to transport", async () => {
    let capturedRequest: Parameters<NonNullable<BuildverseHttpsAlertChannelOptions["requestImpl"]>>[0] | undefined;
    const requestImpl: NonNullable<BuildverseHttpsAlertChannelOptions["requestImpl"]> = async request => {
      capturedRequest = request;
      return delivered;
    };
    const channel = new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/buildverse", allowedHostname: "alerts.example.net", secret,
      requestImpl, resolveAddresses: dns, now: () => new Date("2027-01-01T00:00:00.000Z"),
    });
    await expect(channel.deliver(input)).resolves.toEqual({ status: "delivered", providerReference: "receipt-123" });
    expect(capturedRequest).toBeDefined();
    if (!capturedRequest) throw new Error("Expected pinned HTTPS request to be captured");
    const request = capturedRequest;
    expect(request.address).toBe("93.184.216.34");
    expect(request.url.hostname).toBe("alerts.example.net");
    expect(request.headers["x-buildverse-timestamp"]).toBe("1798761600");
    const expected = createHmac("sha256", secret).update("1798761600." + request.body).digest("hex");
    expect(request.headers["x-buildverse-signature"]).toBe("sha256=" + expected);
    expect(request.headers["x-buildverse-idempotency-key"]).toBe("alert-123");
  });

  it("rejects destinations outside the exact HTTPS hostname allowlist", () => {
    for (const endpoint of ["http://alerts.example.net/hook", "https://attacker.example.net/hook", "https://alerts.example.net:8443/hook", "https://user:pass@alerts.example.net/hook", "https://127.0.0.1/hook"]) {
      expect(() => new BuildverseHttpsAlertChannel({ endpoint, allowedHostname: "alerts.example.net", secret })).toThrow();
    }
    expect(() => new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret: "short" })).toThrow("32 UTF-8 bytes");
  });

  it("rejects empty, private, mixed and family-mismatched DNS answers before transport", async () => {
    for (const addresses of [[], [{ address: "127.0.0.1", family: 4 }], [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.1", family: 4 }], [{ address: "93.184.216.34", family: 6 }]]) {
      const requestImpl = vi.fn(async () => delivered);
      const channel = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, requestImpl, resolveAddresses: async () => addresses });
      await expect(channel.deliver(input)).resolves.toMatchObject({ status: "permanent_failure", errorCode: "alert_webhook_destination_not_public" });
      expect(requestImpl).not.toHaveBeenCalled();
    }
  });

  it("rejects special-purpose IPv4 and non-global or reserved IPv6 DNS answers", async () => {
    const blocked = [
      { address: "192.0.2.10", family: 4 },
      { address: "192.88.99.1", family: 4 },
      { address: "198.51.100.8", family: 4 },
      { address: "203.0.113.9", family: 4 },
      { address: "224.0.0.1", family: 4 },
      { address: "2001:db8::1", family: 6 },
      { address: "2001:1::1", family: 6 },
      { address: "2002:c000:0201::1", family: 6 },
      { address: "3fff::1", family: 6 },
      { address: "fc00::1", family: 6 },
      { address: "fe80::1", family: 6 },
      { address: "::1", family: 6 },
    ];
    for (const address of blocked) {
      const requestImpl = vi.fn(async () => delivered);
      const channel = new BuildverseHttpsAlertChannel({
        endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret,
        requestImpl, resolveAddresses: async () => [address],
      });
      await expect(channel.deliver(input)).resolves.toMatchObject({
        status: "permanent_failure", errorCode: "alert_webhook_destination_not_public",
      });
      expect(requestImpl).not.toHaveBeenCalled();
    }
  });

  it("accepts globally routable IPv4 and IPv6 DNS answers", async () => {
    for (const address of [{ address: "93.184.216.34", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }]) {
      const requestImpl = vi.fn(async () => delivered);
      const channel = new BuildverseHttpsAlertChannel({
        endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret,
        requestImpl, resolveAddresses: async () => [address],
      });
      await expect(channel.deliver(input)).resolves.toMatchObject({ status: "delivered" });
      expect(requestImpl).toHaveBeenCalledOnce();
    }
  });

  it("classifies DNS resolution failures as retryable because no request was sent", async () => {
    const channel = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, resolveAddresses: async () => { throw new Error("DNS unavailable"); } });
    await expect(channel.deliver(input)).resolves.toMatchObject({ status: "retryable_failure", errorCode: "alert_webhook_dns_resolution_failed" });
  });

  it("classifies temporary and permanent HTTP failures", async () => {
    const temporary = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, requestImpl: async () => ({ statusCode: 503, headers: {}, responseTooLarge: false }), resolveAddresses: dns });
    const permanent = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, requestImpl: async () => ({ statusCode: 403, headers: {}, responseTooLarge: false }), resolveAddresses: dns });
    await expect(temporary.deliver(input)).resolves.toMatchObject({ status: "retryable_failure" });
    await expect(permanent.deliver(input)).resolves.toMatchObject({ status: "permanent_failure" });
  });

  it("quarantines uncertain transport and unverified receipt outcomes", async () => {
    const network = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, requestImpl: async () => { throw new Error("network"); }, resolveAddresses: dns });
    const noReceipt = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, requestImpl: async () => ({ statusCode: 200, headers: {}, responseTooLarge: false }), resolveAddresses: dns });
    await expect(network.deliver(input)).resolves.toMatchObject({ status: "unknown" });
    await expect(noReceipt.deliver(input)).resolves.toMatchObject({ status: "unknown" });
  });

  it("quarantines oversized responses and rejects oversized payloads before transport", async () => {
    const largeResponse = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, requestImpl: async () => ({ statusCode: 200, headers: {}, responseTooLarge: true }), resolveAddresses: dns });
    await expect(largeResponse.deliver(input)).resolves.toMatchObject({ status: "unknown", errorCode: "alert_webhook_response_too_large" });
    const requestImpl = vi.fn();
    const channel = new BuildverseHttpsAlertChannel({ endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, requestImpl, resolveAddresses: dns });
    await expect(channel.deliver({ ...input, payload: { detail: "x".repeat(17000) } })).resolves.toMatchObject({ status: "permanent_failure", errorCode: "alert_payload_too_large" });
    expect(requestImpl).not.toHaveBeenCalled();
  });
});
