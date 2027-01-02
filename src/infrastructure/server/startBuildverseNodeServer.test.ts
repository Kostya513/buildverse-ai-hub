// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { startBuildverseNodeServer, type RunningBuildverseNodeServer } from "./startBuildverseNodeServer";

describe("BUILDVERSE Node HTTP runtime", () => {
  let running: RunningBuildverseNodeServer | undefined;
  afterEach(async () => { if (running) { await running.close(); running = undefined; } });
  it("serves Fetch API routes through a real local Node HTTP listener", async () => {
    running = await startBuildverseNodeServer({ host: "127.0.0.1", port: 0, handler: async (request) => new Response(JSON.stringify({ method: request.method, path: new URL(request.url).pathname, origin: request.headers.get("origin") })) });
    const response = await fetch("http://127.0.0.1:" + running.address.port + "/api/v1/auth/session", { headers: { origin: "https://buildverse.example" } });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ method: "GET", path: "/api/v1/auth/session", origin: "https://buildverse.example" });
  });
  it("overwrites caller-supplied transport peer headers with the actual socket address", async () => {
    running = await startBuildverseNodeServer({ host: "127.0.0.1", port: 0, handler: async (request) => new Response(JSON.stringify({ peer: request.headers.get("x-buildverse-transport-peer-address") })) });
    const response = await fetch("http://127.0.0.1:" + running.address.port + "/", { headers: { "x-buildverse-transport-peer-address": "198.51.100.99" } });
    await expect(response.json()).resolves.toEqual({ peer: "127.0.0.1" });
  });
  it("preserves POST request bodies for Fetch API handlers", async () => {
    running = await startBuildverseNodeServer({ host: "127.0.0.1", port: 0, handler: async (request) => new Response(await request.text(), { status: 201 }) });
    const body = JSON.stringify({ email: "person@example.com" });
    const response = await fetch("http://127.0.0.1:" + running.address.port + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(response.status).toBe(201); await expect(response.text()).resolves.toBe(body);
  });
  it("assigns a server-owned correlation ID and emits a privacy-safe structured request event", async () => {
    const events: Array<{ requestId: string; method: string; path: string; status: number; durationMs: number; outcome: string }> = [];
    running = await startBuildverseNodeServer({
      host: "127.0.0.1",
      port: 0,
      log: (event) => { events.push(event); },
      handler: async (request) => new Response(JSON.stringify({ requestId: request.headers.get("x-buildverse-request-id") })),
    });
    const response = await fetch("http://127.0.0.1:" + running.address.port + "/api/v1/projects?token=must-not-be-logged", {
      headers: { "x-buildverse-request-id": "caller-controlled", "x-request-id": "caller-controlled" },
    });
    const body = await response.json() as { requestId: string };
    expect(response.headers.get("x-request-id")).toBe(body.requestId);
    expect(body.requestId).not.toBe("caller-controlled");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ requestId: body.requestId, method: "GET", path: "/api/v1/projects", status: 200, outcome: "success" });
    expect(events[0].durationMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(events[0])).not.toContain("must-not-be-logged");
  });

  it("returns a server error when an API handler fails without exposing the exception", async () => {
    running = await startBuildverseNodeServer({
      host: "127.0.0.1",
      port: 0,
      handler: async () => { throw new Error("database password must not leak"); },
    });
    const response = await fetch("http://127.0.0.1:" + running.address.port + "/api/v1/bim/models");
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      code: "INTERNAL_SERVER_ERROR",
      message: "The server could not complete the request.",
    });
  });
  it("rejects declared oversized bodies before calling the API handler", async () => {
    let called = false;
    running = await startBuildverseNodeServer({ host: "127.0.0.1", port: 0, maxRequestBytes: 1024, handler: async () => { called = true; return new Response("unexpected"); } });
    const response = await fetch("http://127.0.0.1:" + running.address.port + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: "x".repeat(2048) });
    expect(response.status).toBe(413); expect(called).toBe(false);
  });
});