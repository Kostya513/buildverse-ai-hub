import { isIP } from "node:net";

const TRANSPORT_PEER_HEADER = "x-buildverse-transport-peer-address";

const normalizeIp = (value: string): string | null => {
  const candidate = value.trim();
  const version = isIP(candidate);
  if (!version) return null;
  if (candidate.toLowerCase().startsWith("::ffff:") && isIP(candidate.slice(7)) === 4) return candidate.slice(7);
  return version === 4 ? candidate : candidate.toLowerCase();
};

export interface TrustedProxyClientKeyOptions {
  /** Exact IP addresses of reverse proxies that append the connecting client to X-Forwarded-For. */
  trustedProxyAddresses?: readonly string[];
}

/**
 * Resolves a client key using the TCP peer inserted by startBuildverseNodeServer.
 * X-Forwarded-For is ignored unless that immediate peer is explicitly trusted.
 * Proxy addresses are exact IPs (not CIDRs); invalid configuration fails at startup.
 */
export const createTrustedProxyClientKey = (options: TrustedProxyClientKeyOptions = {}) => {
  const trusted = new Set((options.trustedProxyAddresses ?? []).map((address) => {
    const normalized = normalizeIp(address);
    if (!normalized) throw new Error("Trusted proxy addresses must be valid IP addresses");
    return normalized;
  }));

  return (request: Request): string | null => {
    const peer = normalizeIp(request.headers.get(TRANSPORT_PEER_HEADER) ?? "");
    if (!peer) return null;
    if (!trusted.has(peer)) return peer;

    const forwarded = request.headers.get("x-forwarded-for");
    if (!forwarded) return null;
    const chain = forwarded.split(",").map((entry) => normalizeIp(entry));
    if (chain.length === 0 || chain.some((entry) => entry === null)) return null;

    let client = peer;
    for (let index = chain.length - 1; index >= 0; index -= 1) {
      if (!trusted.has(client)) break;
      client = chain[index] as string;
    }
    return client;
  };
};
