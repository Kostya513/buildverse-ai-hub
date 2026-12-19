import postgres from "postgres";
import { createPostgresBimSqlPool } from "@/infrastructure/bim/createPostgresBimSqlPool";
import { createNodeWebIfcParser } from "@/infrastructure/bim/createNodeWebIfcParser";
import { readPostgresDatabaseConfig } from "./PostgresDatabaseConfig";
import { startBuildverseApiServer, type RunningBuildverseApi } from "./startBuildverseApiServer";

export interface BuildverseProductionEnvironment extends Record<string, string | undefined> {
  BUILDVERSE_DATABASE_URL?: string;
  BUILDVERSE_PUBLIC_ORIGIN?: string;
  BUILDVERSE_IFC_WASM_DIRECTORY?: string;
  BUILDVERSE_TRUSTED_PROXY_ADDRESSES?: string;
  BUILDVERSE_HTTP_HOST?: string;
  BUILDVERSE_HTTP_PORT?: string;
}

export interface BuildverseProductionConfig {
  database: ReturnType<typeof readPostgresDatabaseConfig>;
  expectedOrigin: string;
  wasmDirectory: string;
  trustedProxyAddresses: string[];
  host: string;
  port: number;
}

export const readBuildverseProductionConfig = (env: BuildverseProductionEnvironment): BuildverseProductionConfig => {
  const database = readPostgresDatabaseConfig(env);
  if (env.NODE_ENV !== "production") throw new Error("NODE_ENV=production is required by the production API runtime");
  const expectedOrigin = env.BUILDVERSE_PUBLIC_ORIGIN?.trim();
  if (!expectedOrigin) throw new Error("BUILDVERSE_PUBLIC_ORIGIN is required");
  const parsedOrigin = new URL(expectedOrigin);
  if (parsedOrigin.origin !== expectedOrigin || parsedOrigin.protocol !== "https:") {
    throw new Error("BUILDVERSE_PUBLIC_ORIGIN must be an HTTPS origin");
  }
  const wasmDirectory = env.BUILDVERSE_IFC_WASM_DIRECTORY?.trim();
  if (!wasmDirectory) throw new Error("BUILDVERSE_IFC_WASM_DIRECTORY is required");
  const portText = env.BUILDVERSE_HTTP_PORT?.trim();
  const port = portText ? Number(portText) : 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("BUILDVERSE_HTTP_PORT must be an integer from 1 to 65535");
  const trustedProxyAddresses = (env.BUILDVERSE_TRUSTED_PROXY_ADDRESSES ?? "")
    .split(",").map((address) => address.trim()).filter(Boolean);
  if (trustedProxyAddresses.length === 0) {
    throw new Error("BUILDVERSE_TRUSTED_PROXY_ADDRESSES must identify the trusted immediate reverse proxy in production");
  }
  return {
    database,
    expectedOrigin,
    wasmDirectory,
    trustedProxyAddresses,
    host: env.BUILDVERSE_HTTP_HOST?.trim() || "127.0.0.1",
    port,
  };
};

/**
 * Production composition root. Schema migrations are intentionally a separate
 * deployment operation and are never run implicitly during API startup.
 */
export const startBuildverseProductionServer = async (
  env: BuildverseProductionEnvironment,
): Promise<RunningBuildverseApi & { close(): Promise<void> }> => {
  const config = readBuildverseProductionConfig(env);
  const database = postgres(config.database.connectionString, {
    max: config.database.maxConnections,
    idle_timeout: config.database.idleTimeoutSeconds,
    connect_timeout: config.database.connectTimeoutSeconds,
    ssl: "require",
    onnotice: () => undefined,
  });
  let http: RunningBuildverseApi | undefined;
  try {
    await database.unsafe("SELECT 1");
    const pool = createPostgresBimSqlPool(database);
    http = await startBuildverseApiServer({
      pool,
      parser: createNodeWebIfcParser({ wasmDirectory: config.wasmDirectory }),
      expectedOrigin: config.expectedOrigin,
      trustedProxyAddresses: config.trustedProxyAddresses,
      host: config.host,
      port: config.port,
    });
  } catch (startupError) {
    try {
      await database.end({ timeout: 5 });
    } catch (databaseCloseError) {
      const failure = new Error("BUILDVERSE API startup and database cleanup both failed");
      Object.assign(failure, { causes: [startupError, databaseCloseError] });
      throw failure;
    }
    throw startupError;
  }

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      let httpCloseFailed = false;
      let httpCloseError: unknown;
      try {
        // Stop accepting requests and drain the HTTP server before closing its database pool.
        await http!.http.close();
      } catch (error) {
        httpCloseFailed = true;
        httpCloseError = error;
      }

      try {
        await database.end({ timeout: 10 });
      } catch (databaseCloseError) {
        if (httpCloseFailed) {
          const shutdownError = new Error("BUILDVERSE HTTP and database shutdown both failed");
          Object.assign(shutdownError, { causes: [httpCloseError, databaseCloseError] });
          throw shutdownError;
        }
        throw databaseCloseError;
      }
      if (httpCloseFailed) throw httpCloseError;
    })();
    return closing;
  };
  return { ...http, close };
};
