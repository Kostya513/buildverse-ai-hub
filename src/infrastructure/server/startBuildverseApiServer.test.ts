// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { startBuildverseApiServer, type RunningBuildverseApi } from "./startBuildverseApiServer";

describe("startBuildverseApiServer", () => {
  let running: RunningBuildverseApi | undefined;
  afterEach(async () => { if (running) { await running.http.close(); running = undefined; } });
  it("mounts the composed auth and BIM API on a real HTTP listener", async () => {
    const pool = { connect: async () => { throw new Error("Unauthenticated request must not query PostgreSQL"); } } as unknown as BimSqlPool;
    running = await startBuildverseApiServer({ pool, parser: {} as IfcParser, expectedOrigin: "https://buildverse.example", trustedClientKey: () => "trusted-proxy:test", host: "127.0.0.1", port: 0 });
    const response = await fetch("http://127.0.0.1:" + running.http.address.port + "/api/v1/auth/session");
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ authenticated: false });
  });
});