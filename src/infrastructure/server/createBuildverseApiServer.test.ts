import { describe, expect, it } from "vitest";
import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { createBuildverseApiServer } from "./createBuildverseApiServer";

describe("createBuildverseApiServer", () => {
  it("composes authenticated account and BIM routes without local identity fallbacks", async () => {
    const pool = {
      connect: async () => { throw new Error("Database should not be reached by these requests"); },
    } as unknown as BimSqlPool;
    const server = createBuildverseApiServer({
      pool,
      expectedOrigin: "https://buildverse.example",
      trustedClientKey: () => "trusted-proxy:test",
      parser: {} as IfcParser,
    });

    const unauthenticated = await server.handleRequest(new Request("https://buildverse.example/api/v1/auth/session"));
    expect(unauthenticated.status).toBe(401);
    await expect(unauthenticated.json()).resolves.toMatchObject({ authenticated: false });

    const unknown = await server.handleRequest(new Request("https://buildverse.example/api/v1/unknown"));
    expect(unknown.status).toBe(404);
  });
});
