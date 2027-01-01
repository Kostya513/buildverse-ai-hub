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
      healthPollIntervalMs: 30000,
      alertWebhook: undefined,
      alertThresholds: {
        pending: { warningAt: 25, criticalAt: 100 },
        retrying: { warningAt: 5, criticalAt: 20 },
        quarantined: { warningAt: 1, criticalAt: 10 },
        oldestPendingAgeSeconds: { warningAt: 300, criticalAt: 1800 },
      },
    });
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(), BUILDVERSE_DATABASE_SSL: "disable",
    })).toThrow("TLS cannot be disabled in production");
  });
  it("allows deployment-owned alert thresholds and health polling interval", () => {
    expect(readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(),
      BUILDVERSE_BUYER_VERIFICATION_HEALTH_POLL_INTERVAL_MS: "45000",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_PENDING_WARNING_AT: "40",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_PENDING_CRITICAL_AT: "120",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_OLDEST_PENDING_SECONDS_WARNING_AT: "600",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_OLDEST_PENDING_SECONDS_CRITICAL_AT: "2400",
    })).toMatchObject({
      healthPollIntervalMs: 45000,
      alertThresholds: {
        pending: { warningAt: 40, criticalAt: 120 },
        oldestPendingAgeSeconds: { warningAt: 600, criticalAt: 2400 },
      },
    });
  });
  it("rejects invalid worker scheduling and inverted alert thresholds", () => {
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(), BUILDVERSE_BUYER_VERIFICATION_WORKER_POLL_INTERVAL_MS: "0",
    })).toThrow("must be a positive integer");
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(),
      BUILDVERSE_BUYER_VERIFICATION_ALERT_PENDING_WARNING_AT: "100",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_PENDING_CRITICAL_AT: "50",
    })).toThrow("critical threshold must be greater than or equal to warning threshold");
  });
  it("enables webhook delivery only with complete server-owned configuration", () => {
    expect(readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(),
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_ENDPOINT: "https://alerts.example.net/buildverse",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_ALLOWED_HOSTNAME: "alerts.example.net",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_SECRET: "s".repeat(40),
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_TIMEOUT_MS: "7000",
    }).alertWebhook).toEqual({
      endpoint: "https://alerts.example.net/buildverse",
      allowedHostname: "alerts.example.net",
      secret: "s".repeat(40),
      timeoutMs: 7000,
    });
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(),
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_ENDPOINT: "https://alerts.example.net/buildverse",
    })).toThrow("provide endpoint, allowlisted hostname and secret together");
    expect(() => readBuildverseBuyerVerificationWorkerRuntimeConfig({
      ...validEnv(),
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_ENDPOINT: "https://alerts.example.net/buildverse",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_ALLOWED_HOSTNAME: "alerts.example.net",
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_SECRET: "s".repeat(40),
      BUILDVERSE_BUYER_VERIFICATION_ALERT_WEBHOOK_TIMEOUT_MS: "100",
    })).toThrow("must be a positive integer");
  });

});
