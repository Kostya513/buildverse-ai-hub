import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimSqlPool, BimRevisionAccessControl } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresBimRevisionRepository } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import {
  createBimRevisionRequestHandler,
  type BimSessionAuthenticator,
} from "./createBimRevisionRequestHandler";

export interface CreateBimRevisionServerOptions {
  /** A real PostgreSQL driver-backed pool supplied by the hosting server. */
  pool: BimSqlPool;
  /** Secure session resolver with CSRF/origin enforcement for writes. */
  authenticator: BimSessionAuthenticator;
  /** Authoritative project membership and role checks. */
  accessControl: BimRevisionAccessControl;
  /** Server-side web-ifc parser with a correctly resolved WASM binary. */
  parser: IfcParser;
  checksum?: (bytes: Uint8Array) => Promise<string>;
  maxSourceBytes?: number;
}

const sha256 = async (bytes: Uint8Array): Promise<string> => {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto SHA-256 is required by the BIM server runtime");
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes.slice().buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

/**
 * Production composition root for the BIM revision API. The hosting server
 * supplies real PostgreSQL, session and project-authorization adapters; this
 * function deliberately has no local-demo or permissive fallback.
 */
export const createBimRevisionServer = (options: CreateBimRevisionServerOptions) => {
  const checksum = options.checksum ?? sha256;
  const revisions = new PostgresBimRevisionRepository({
    pool: options.pool,
    accessControl: options.accessControl,
    checksum,
    maxSourceBytes: options.maxSourceBytes,
  });
  const handleRequest = createBimRevisionRequestHandler({
    authenticator: options.authenticator,
    revisions,
    parser: options.parser,
    checksum,
    maxFileBytes: options.maxSourceBytes,
  });
  return { handleRequest, revisions };
};
