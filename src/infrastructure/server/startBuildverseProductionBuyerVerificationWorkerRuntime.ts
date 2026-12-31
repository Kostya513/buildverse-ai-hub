import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import type { BuyerVerificationReconciliationWorkerOptions } from "@/infrastructure/market/BuyerVerificationReconciliationWorkerService";
import { createPostgresBimSqlPool } from "@/infrastructure/bim/createPostgresBimSqlPool";
import { readPostgresDatabaseConfig } from "./PostgresDatabaseConfig";
import { startBuildverseBuyerVerificationWorker } from "./startBuildverseBuyerVerificationWorker";

export interface BuildverseBuyerVerificationProviderRegistryModule {
  createBuildverseBuyerVerificationProviderRegistry(input: {
    env: Readonly<Record<string, string | undefined>>;
  }): Promise<Readonly<Record<string, { providerIdentity: string }>>> | Readonly<Record<string, { providerIdentity: string }>>;
}
const positiveInteger = (value: string | undefined, fallback: number, name: string): number => {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(name + " must be a positive integer");
  return parsed;
};
export const readBuildverseBuyerVerificationWorkerRuntimeConfig = (env: Record<string, string | undefined>) => {
  if (env.NODE_ENV !== "production") throw new Error("NODE_ENV=production is required by the buyer verification worker runtime");
  const providerModulePath = env.BUILDVERSE_BUYER_VERIFICATION_PROVIDER_REGISTRY_MODULE?.trim();
  if (!providerModulePath || !isAbsolute(providerModulePath)) {
    throw new Error("BUILDVERSE_BUYER_VERIFICATION_PROVIDER_REGISTRY_MODULE must be an absolute path to the trusted provider registry module");
  }
  return {
    providerModulePath: resolve(providerModulePath),
    database: readPostgresDatabaseConfig(env),
    pollIntervalMs: positiveInteger(env.BUILDVERSE_BUYER_VERIFICATION_WORKER_POLL_INTERVAL_MS, 1000, "BUILDVERSE_BUYER_VERIFICATION_WORKER_POLL_INTERVAL_MS"),
    leaseDurationMs: positiveInteger(env.BUILDVERSE_BUYER_VERIFICATION_WORKER_LEASE_DURATION_MS, 60000, "BUILDVERSE_BUYER_VERIFICATION_WORKER_LEASE_DURATION_MS"),
    maxRetryDelayMs: positiveInteger(env.BUILDVERSE_BUYER_VERIFICATION_WORKER_MAX_RETRY_DELAY_MS, 3600000, "BUILDVERSE_BUYER_VERIFICATION_WORKER_MAX_RETRY_DELAY_MS"),
  };
};
const loadProviderRegistry = async (path: string): Promise<BuildverseBuyerVerificationProviderRegistryModule> => {
  const loaded = await import(pathToFileURL(path).href) as Partial<BuildverseBuyerVerificationProviderRegistryModule>;
  if (typeof loaded.createBuildverseBuyerVerificationProviderRegistry !== "function") {
    throw new Error("Buyer verification provider registry module must export createBuildverseBuyerVerificationProviderRegistry");
  }
  return loaded as BuildverseBuyerVerificationProviderRegistryModule;
};
/** Starts an isolated production process; provider identities come only from deployment-owned server configuration. */
export const startBuildverseProductionBuyerVerificationWorkerRuntime = async (
  env: Record<string, string | undefined>,
): Promise<{ close(): Promise<void> }> => {
  const config = readBuildverseBuyerVerificationWorkerRuntimeConfig(env);
  const providerModule = await loadProviderRegistry(config.providerModulePath);
  const providers = await providerModule.createBuildverseBuyerVerificationProviderRegistry({ env });
  if (!providers || typeof providers !== "object" || Array.isArray(providers) || Object.keys(providers).length === 0) {
    throw new Error("Buyer verification provider registry must contain at least one trusted provider");
  }
  for (const [providerId, provider] of Object.entries(providers)) {
    if (!providerId.trim() || providerId.length > 128 || !provider?.providerIdentity?.trim() || provider.providerIdentity.length > 256) {
      throw new Error("Buyer verification provider registry contains an invalid provider identity");
    }
  }
  const database = postgres(config.database.connectionString, {
    max: config.database.maxConnections,
    idle_timeout: config.database.idleTimeoutSeconds,
    connect_timeout: config.database.connectTimeoutSeconds,
    ssl: config.database.ssl ? "require" : false,
    onnotice: () => undefined,
  });
  let databaseClosed = false;
  const closeDatabase = async () => {
    if (databaseClosed) return;
    databaseClosed = true;
    await database.end({ timeout: 10 });
  };
  try {
    await database.unsafe("SELECT 1");
    return await startBuildverseBuyerVerificationWorker({
      pool: createPostgresBimSqlPool(database),
      providers,
      closeDatabase,
      pollIntervalMs: config.pollIntervalMs,
      leaseDurationMs: config.leaseDurationMs,
      maxRetryDelayMs: config.maxRetryDelayMs,
    });
  } catch (error) {
    if (!databaseClosed) {
      try { await closeDatabase(); }
      catch (closeError) {
        const combined = new Error("Buyer verification worker runtime startup and database cleanup both failed");
        Object.assign(combined, { errors: [error, closeError] });
        throw combined;
      }
    }
    throw error;
  }
};
