// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createTrustedProxyClientKey } from "./trustedProxyClientKey";

const request = (peer: string, forwarded?: string) => new Request("https://buildverse.example/api/v1/auth/login", {
  headers: { "x-buildverse-transport-peer-address": peer, ...(forwarded ? { "x-forwarded-for": forwarded } : {}) },
});

describe("trusted reverse-proxy client identity", () => {
  it("ignores spoofed forwarding headers from an untrusted direct peer", () => {
    const resolve = createTrustedProxyClientKey({ trustedProxyAddresses: ["10.0.0.10"] });
    expect(resolve(request("203.0.113.8", "198.51.100.77"))).toBe("203.0.113.8");
  });

  it("resolves the first untrusted hop from a trusted proxy chain", () => {
    const resolve = createTrustedProxyClientKey({ trustedProxyAddresses: ["10.0.0.10", "10.0.0.11"] });
    expect(resolve(request("10.0.0.10", "198.51.100.20, 10.0.0.11"))).toBe("198.51.100.20");
  });

  it("fails closed for missing or malformed forwarding data from a trusted proxy", () => {
    const resolve = createTrustedProxyClientKey({ trustedProxyAddresses: ["10.0.0.10"] });
    expect(resolve(request("10.0.0.10"))).toBeNull();
    expect(resolve(request("10.0.0.10", "198.51.100.2, not-an-ip"))).toBeNull();
  });

  it("rejects invalid trusted proxy configuration", () => {
    expect(() => createTrustedProxyClientKey({ trustedProxyAddresses: ["proxy.internal"] })).toThrow(/valid IP/);
  });
});
