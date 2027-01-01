import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { BuildverseHttpsAlertChannel } from "./BuildverseHttpsAlertChannel";

const secret = "a".repeat(40);
const input = { alertId: "alert-123", eventCode: "queue_critical", severity: "critical", payload: { count: 12 }, idempotencyKey: "alert-123" };
const response = (status: number, headers: Record<string, string> = {}, body = "") =>
  new Response(body, { status, headers });

describe("BuildverseHttpsAlertChannel", () => {
  it("signs the exact timestamp and raw JSON body and requires a durable idempotency receipt", async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => response(202, {
      "x-buildverse-delivery-receipt": "receipt-123",
      "x-buildverse-idempotency-accepted": "true",
    }));
    const channel = new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/buildverse",
      allowedHostname: "alerts.example.net",
      secret,
      fetchImpl,
      now: () => new Date("2027-01-01T00:00:00.000Z"),
    });
    const result = await channel.deliver(input);
    expect(result).toEqual({ status: "delivered", providerReference: "receipt-123" });
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    const body = String(init.body);
    const timestamp = "1798761600";
    const expected = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
    const headers = new Headers(init.headers);
    expect(headers.get("x-buildverse-timestamp")).toBe(timestamp);
    expect(headers.get("x-buildverse-signature")).toBe("sha256=" + expected);
    expect(headers.get("x-buildverse-idempotency-key")).toBe("alert-123");
    expect(init.redirect).toBe("error");
  });

  it("rejects destinations outside the exact HTTPS hostname allowlist", () => {
    for (const endpoint of [
      "http://alerts.example.net/hook",
      "https://attacker.example.net/hook",
      "https://alerts.example.net:8443/hook",
      "https://user:pass@alerts.example.net/hook",
      "https://127.0.0.1/hook",
    ]) {
      expect(() => new BuildverseHttpsAlertChannel({ endpoint, allowedHostname: "alerts.example.net", secret })).toThrow();
    }
    expect(() => new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret: "short",
    })).toThrow("32 UTF-8 bytes");
  });

  it("classifies temporary and permanent HTTP failures without treating them as delivered", async () => {
    const temporary = new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret,
      fetchImpl: vi.fn(async () => response(503)),\n      resolveAddresses: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    const permanent = new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret,
      fetchImpl: vi.fn(async () => response(403)),\n      resolveAddresses: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    await expect(temporary.deliver(input)).resolves.toMatchObject({ status: "retryable_failure" });
    await expect(permanent.deliver(input)).resolves.toMatchObject({ status: "permanent_failure" });
  });

  it("quarantines uncertain transport and unverified receipt outcomes", async () => {
    const network = new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret,
      fetchImpl: vi.fn(async () => { throw new Error("network"); }),\n      resolveAddresses: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    const noReceipt = new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret,
      fetchImpl: vi.fn(async () => response(200)),\n      resolveAddresses: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    await expect(network.deliver(input)).resolves.toMatchObject({ status: "unknown" });
    await expect(noReceipt.deliver(input)).resolves.toMatchObject({ status: "unknown" });
  });

  it("rejects oversized payloads before network delivery", async () => {
    const fetchImpl = vi.fn();
    const channel = new BuildverseHttpsAlertChannel({
      endpoint: "https://alerts.example.net/hook", allowedHostname: "alerts.example.net", secret, fetchImpl,
    });
    const result = await channel.deliver({ ...input, payload: { detail: "x".repeat(17000) } });
    expect(result).toEqual({ status: "permanent_failure", errorCode: "alert_payload_too_large" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
