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
  it("overwrites caller-supplied transport peer headers with the actual socket address", async () => {\n    running = await startBuildverseNodeServer({ host: "127.0.0.1", port: 0, handler: async (request) => new Response(JSON.stringify({ peer: request.headers.get("x-buildverse-transport-peer-address") })) });\n    const response = await fetch("http://127.0.0.1:" + running.address.port + "/", { headers: { "x-buildverse-transport-peer-address": "198.51.100.99" } });\n    await expect(response.json()).resolves.toEqual({ peer: "127.0.0.1" });\n  });\n  it("preserves POST request bodies for Fetch API handlers", async () => {
    running = await startBuildverseNodeServer({ host: "127.0.0.1", port: 0, handler: async (request) => new Response(await request.text(), { status: 201 }) });
    const body = JSON.stringify({ email: "person@example.com" });
    const response = await fetch("http://127.0.0.1:" + running.address.port + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body });
    expect(response.status).toBe(201); await expect(response.text()).resolves.toBe(body);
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