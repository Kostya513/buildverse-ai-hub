import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";

export type BuildverseFetchHandler = (request: Request) => Promise<Response>;
export interface BuildverseHttpLogEvent { requestId: string; method: string; path: string; status: number; durationMs: number; outcome: "success" | "client_error" | "server_error" }
export interface BuildverseNodeRuntimeOptions { handler: BuildverseFetchHandler; host?: string; port?: number; maxRequestBytes?: number; log?: (event: BuildverseHttpLogEvent) => void }
export interface RunningBuildverseNodeServer { server: Server; address: AddressInfo; close(): Promise<void> }
const DEFAULT_MAX_REQUEST_BYTES = 101 * 1024 * 1024;
class RequestBodyLimitError extends Error {}

const readRequestBody = async (request: IncomingMessage, maxBytes: number): Promise<Uint8Array | undefined> => {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  const declared = request.headers["content-length"];
  if (typeof declared === "string") { const length = Number(declared); if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) throw new RequestBodyLimitError(); }
  const chunks: Buffer[] = []; let total = 0;
  for await (const chunk of request) { const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); total += bytes.byteLength; if (total > maxBytes) throw new RequestBodyLimitError(); chunks.push(bytes); }
  return new Uint8Array(Buffer.concat(chunks, total));
};

const sendError = (response: ServerResponse, status: number, code: string, message: string, requestId?: string): void => {
  if (response.headersSent || response.destroyed) return;
  const body = JSON.stringify({ code, message });
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store, private", "content-length": Buffer.byteLength(body), ...(requestId ? { "x-request-id": requestId } : {}) });
  response.end(body);
};

const writeResponse = async (source: Response, target: ServerResponse): Promise<void> => {
  const headers: Record<string, string> = {}; source.headers.forEach((value, key) => { headers[key] = value; });
  target.writeHead(source.status, headers);
  if (!source.body || source.status === 204 || source.status === 304) { target.end(); return; }
  const reader = source.body.getReader();
  try { while (true) { const item = await reader.read(); if (item.done) break; if (!target.write(Buffer.from(item.value))) await new Promise<void>((resolve, reject) => { target.once("drain", resolve); target.once("error", reject); }); } target.end(); }
  catch (error) { target.destroy(error instanceof Error ? error : new Error("Response streaming failed")); }
  finally { reader.releaseLock(); }
};

const toFetchRequest = async (incoming: IncomingMessage, maxBytes: number): Promise<Request> => {
  const host = incoming.headers.host; if (!host) throw new Error("HTTP Host header is required");
  // TLS terminates at the trusted hosting proxy; the internal Node listener is HTTP.
  const url = new URL(incoming.url ?? "/", "http://" + host);
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) { if (name.toLowerCase() === "x-buildverse-transport-peer-address") continue; if (Array.isArray(value)) value.forEach((item) => headers.append(name, item)); else if (value !== undefined) headers.set(name, value); }
  // This header is overwritten from the TCP socket; caller-supplied values are never trusted.
  const peerAddress = incoming.socket.remoteAddress;
  if (peerAddress) headers.set("x-buildverse-transport-peer-address", peerAddress);
  const body = await readRequestBody(incoming, maxBytes);
  return new Request(url, { method: incoming.method, headers, body: body ? new Blob([body], { type: headers.get("content-type") ?? "application/octet-stream" }) : undefined });
};

/** Node HTTP runtime for the BUILDVERSE Fetch API. TLS must terminate at a trusted hosting proxy. */
export const startBuildverseNodeServer = async (options: BuildverseNodeRuntimeOptions): Promise<RunningBuildverseNodeServer> => {
  const port = options.port ?? 3000; const host = options.host ?? "127.0.0.1"; const maxBytes = options.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid BUILDVERSE HTTP port");
  if (!Number.isInteger(maxBytes) || maxBytes < 1024 || maxBytes > 512 * 1024 * 1024) throw new Error("Invalid BUILDVERSE HTTP request size limit");
  const log = options.log ?? ((event: BuildverseHttpLogEvent) => console.info(JSON.stringify(event)));
  const server = createServer(async (incoming, outgoing) => {
    const requestId = randomUUID();
    const startedAt = performance.now();
    const method = incoming.method ?? "UNKNOWN";
    const path = (incoming.url ?? "/").split("?")[0] || "/";
    const emitLog = (status: number, outcome: BuildverseHttpLogEvent["outcome"]): void => {
      try { log({ requestId, method, path, status, durationMs: Math.max(0, Math.round(performance.now() - startedAt)), outcome }); } catch { /* telemetry must not break request handling */ }
    };
    let request: Request;
    try {
      request = await toFetchRequest(incoming, maxBytes);
    } catch (error) {
      if (error instanceof RequestBodyLimitError) {
        sendError(outgoing, 413, "REQUEST_TOO_LARGE", "The request body exceeds the configured limit.", requestId);
        emitLog(413, "client_error");
      } else {
        sendError(outgoing, 400, "INVALID_HTTP_REQUEST", "The HTTP request could not be processed.", requestId);
        emitLog(400, "client_error");
      }
      return;
    }

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-buildverse-request-id", requestId);
    request = new Request(request, { headers: requestHeaders });
    let response: Response;
    try {
      response = await options.handler(request);
    } catch {
      sendError(outgoing, 500, "INTERNAL_SERVER_ERROR", "The server could not complete the request.", requestId);
      emitLog(500, "server_error");
      return;
    }

    const responseHeaders = new Headers(response.headers);
    responseHeaders.set("x-request-id", requestId);
    response = new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders });
    try {
      await writeResponse(response, outgoing);
      emitLog(response.status, response.status >= 500 ? "server_error" : response.status >= 400 ? "client_error" : "success");
    } catch {
      sendError(outgoing, 500, "INTERNAL_SERVER_ERROR", "The server could not complete the response.", requestId);
      emitLog(500, "server_error");
    }
  });
  await new Promise<void>((resolve, reject) => { const onError = (error: Error) => { server.off("listening", onListening); reject(error); }; const onListening = () => { server.off("error", onError); resolve(); }; server.once("error", onError); server.once("listening", onListening); server.listen(port, host); });
  const address = server.address();
  if (!address || typeof address === "string") { await new Promise<void>((resolve) => server.close(() => resolve())); throw new Error("BUILDVERSE HTTP server did not expose a TCP address"); }
  return { server, address, close: () => new Promise<void>((resolve, reject) => { server.close((error) => error ? reject(error) : resolve()); }) };
};