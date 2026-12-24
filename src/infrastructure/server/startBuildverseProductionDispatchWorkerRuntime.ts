import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import type { ProcurementDeliveryProvider } from "@/application/ports/ProcurementDispatchWorker";
import { createPostgresBimSqlPool } from "@/infrastructure/bim/createPostgresBimSqlPool";
import { readPostgresDatabaseConfig } from "./PostgresDatabaseConfig";
import { startBuildverseProductionDispatchWorker } from "./startBuildverseProductionDispatchWorker";

export interface BuildverseDispatchProviderModule {
  createBuildverseProcurementDeliveryProviders(input: {
    env: Readonly<Record<string, string | undefined>>;
  }): Promise<readonly ProcurementDeliveryProvider[]> | readonly ProcurementDeliveryProvider[];
}

export interface BuildverseDispatchWorkerRuntimeConfig {
  providerModulePath: string;
  database: ReturnType<typeof readPostgresDatabaseConfig>;
}

export const readBuildverseDispatchWorkerRuntimeConfig = (
  env: Record<string, string | undefined>,
): BuildverseDispatchWorkerRuntimeConfig => {
  if (env.NODE_ENV !== "production") {
    throw new Error("NODE_ENV=production is required by the dispatch worker runtime");
  }
  const providerModulePath = env.BUILDVERSE_DISPATCH_PROVIDER_MODULE?.trim();
  if (!providerModulePath || !isAbsolute(providerModulePath)) {
    throw new Error("BUILDVERSE_DISPATCH_PROVIDER_MODULE must be an absolute path to the trusted deployment provider module");
  }
  return {
    providerModulePath: resolve(providerModulePath),
    database: readPostgresDatabaseConfig(env),
  };
};

const loadProviderModule = async (modulePath: string): Promise<BuildverseDispatchProviderModule> => {
  const loaded = await import(pathToFileURL(modulePath).href) as Partial<BuildverseDispatchProviderModule>;
  if (typeof loaded.createBuildverseProcurementDeliveryProviders !== "function") {
    throw new Error("Dispatch provider module must export createBuildverseProcurementDeliveryProviders");
  }
  return loaded as BuildverseDispatchProviderModule;
};

/**
 * Starts the dedicated production worker process. The deployment-owned module
 * supplies real protocol adapters and a server-side secret resolver; there is
 * deliberately no built-in fake provider or implicit network destination.
 */
export const startBuildverseProductionDispatchWorkerRuntime = async (
  env: Record<string, string | undefined>,
): Promise<{ close(): Promise<void> }> => {
  const config = readBuildverseDispatchWorkerRuntimeConfig(env);
  const providerModule = await loadProviderModule(config.providerModulePath);
  const providers = await providerModule.createBuildverseProcurementDeliveryProviders({ env });
  if (!Array.isArray(providers)) {
    throw new Error("Dispatch provider factory must return an array of trusted delivery providers");
  }

  const database = postgres(config.database.connectionString, {
    max: config.database.maxConnections,
    idle_timeout: config.database.idleTimeoutSeconds,
    connect_timeout: config.database.connectTimeoutSeconds,
    ssl: "require",
    onnotice: () => undefined,
  });
  let databaseClosed = false;
  const closeDatabase = async (): Promise<void> => {
    if (databaseClosed) return;
    databaseClosed = true;
    await database.end({ timeout: 10 });
  };

  try {
    await database.unsafe("SELECT 1");
    return await startBuildverseProductionDispatchWorker({
      pool: createPostgresBimSqlPool(database),
      providers,
      closeDatabase,
    });
  } catch (error) {
    if (!databaseClosed) {
      try {
        await closeDatabase();
      } catch (closeError) {
        const combined = new Error("BUILDVERSE dispatch worker runtime startup and database cleanup both failed");
        Object.assign(combined, { errors: [error, closeError] });
        throw combined;
      }
    }
    throw error;
  }
};
