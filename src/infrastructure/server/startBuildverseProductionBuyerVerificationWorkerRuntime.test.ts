import { describe, expect, it } from "vitest";
import { readBuildverseBuyerVerificationWorkerRuntimeConfig } from "./startBuildverseProductionBuyerVerificationWorkerRuntime";

const validEnv = () => ({
  NODE_ENV: "production",
  BUILDVERSE_DATABASE_URL: "postgres://buildverse:secret@db.example/buildverse",
  BUILDVERSE_DATABASE_SSL: "require",
  BUILDVERSE_BUYER_VERIFICATION_PROVIDER_REGISTRY_MODULE: "/opt/buildverse/providers/buyer-verification.mjs",
});

describe("buyer verification worker runtime configuration", () => {
  it("requires production mode and a trusted absolute provider module path", () => {
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({ ...validEnv(), NODE_ENV: "development" })).toThrow("NODE_ENV=production");
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({ ...validEnv(), BUILDVERSE_BUYER_VERIFICATION_PROVIDER_REGISTRY_MODULE: "./providers.mjs" })).toThrow("absolute path");
  });
  it("requires TLS PostgreSQL and applies bounded worker defaults", () => {
    expect(readBuildverseBuyerVerificationWorkerRuntimeConfig(validEnv())).toMatchObject({
      database: { ssl: true },
      pollIntervalMs: 1000,
      leaseDurationMs: 60000,
      maxRetryDelayMs: 3600000,
    });
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(), BUILDVERSE_DATABASE_SSL: "disable",
    })).toThrow("TLS cannot be disabled in production");
  });
  it("rejects invalid worker scheduling configuration", () => {
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(), BUILDVERSE_BUYER_VERIFICATION_WORKER_POLL_INTERVAL_MS: "0",
    })).toThrow("must be a positive integer");
  });
});
