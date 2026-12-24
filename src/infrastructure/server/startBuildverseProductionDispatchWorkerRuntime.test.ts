// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readBuildverseDispatchWorkerRuntimeConfig } from "./startBuildverseProductionDispatchWorkerRuntime";

const validEnvironment = (): Record<string, string | undefined> => ({
  NODE_ENV: "production",
  BUILDVERSE_DISPATCH_PROVIDER_MODULE: "/opt/buildverse/providers/dispatch-providers.mjs",
  BUILDVERSE_DATABASE_URL: "postgres://buildverse:secret@db.internal:5432/buildverse",
});

describe("readBuildverseDispatchWorkerRuntimeConfig", () => {
  it("accepts an absolute trusted provider module path and production PostgreSQL TLS config", () => {
    const config = readBuildverseDispatchWorkerRuntimeConfig(validEnvironment());
    expect(config.providerModulePath).toBe("/opt/buildverse/providers/dispatch-providers.mjs");
    expect(config.database).toMatchObject({
      connectionString: "postgres://buildverse:secret@db.internal:5432/buildverse",
      maxConnections: 10,
      idleTimeoutSeconds: 30,
      connectTimeoutSeconds: 10,
      ssl: true,
    });
  });

  it("rejects non-production execution", () => {
    expect(() => readBuildverseDispatchWorkerRuntimeConfig({
      ...validEnvironment(),
      NODE_ENV: "test",
    })).toThrow("NODE_ENV=production is required");
  });

  it.each([undefined, "", "relative/providers.mjs"])(
    "rejects a missing or relative provider module path (%s)",
    (providerModulePath) => {
      expect(() => readBuildverseDispatchWorkerRuntimeConfig({
        ...validEnvironment(),
        BUILDVERSE_DISPATCH_PROVIDER_MODULE: providerModulePath,
      })).toThrow("must be an absolute path");
    },
  );

  it("rejects missing database credentials", () => {
    const env = validEnvironment();
    delete env.BUILDVERSE_DATABASE_URL;
    expect(() => readBuildverseDispatchWorkerRuntimeConfig(env)).toThrow("BUILDVERSE_DATABASE_URL is required");
  });

  it("rejects disabled PostgreSQL TLS in production", () => {
    expect(() => readBuildverseDispatchWorkerRuntimeConfig({
      ...validEnvironment(),
      BUILDVERSE_DATABASE_SSL: "disable",
    })).toThrow("PostgreSQL TLS cannot be disabled in production");
  });

  it("rejects invalid pool configuration", () => {
    expect(() => readBuildverseDispatchWorkerRuntimeConfig({
      ...validEnvironment(),
      BUILDVERSE_DATABASE_POOL_MAX: "0",
    })).toThrow("BUILDVERSE_DATABASE_POOL_MAX must be a positive integer");
  });
});
