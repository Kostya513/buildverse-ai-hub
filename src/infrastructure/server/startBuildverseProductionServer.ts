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

/**
 * Production composition root. Schema migrations are intentionally a separate
 * deployment operation and are never run implicitly during API startup.
 */
export const startBuildverseProductionServer = async (
  env: BuildverseProductionEnvironment,
): Promise<RunningBuildverseApi & { close(): Promise<void> }> => {
  const databaseConfig = readPostgresDatabaseConfig(env);
  const expectedOrigin = env.BUILDVERSE_PUBLIC_ORIGIN?.trim();
  if (!expectedOrigin) throw new Error("BUILDVERSE_PUBLIC_ORIGIN is required");
  const parsedOrigin = new URL(expectedOrigin);
  if (parsedOrigin.origin !== expectedOrigin || (parsedOrigin.protocol !== "https:" && parsedOrigin.hostname !== "localhost" && parsedOrigin.hostname !== "127.0.0.1")) {
    throw new Error("BUILDVERSE_PUBLIC_ORIGIN must be an HTTPS origin (localhost is allowed for development)");
  }
  const wasmDirectory = env.BUILDVERSE_IFC_WASM_DIRECTORY?.trim();
  if (!wasmDirectory) throw new Error("BUILDVERSE_IFC_WASM_DIRECTORY is required");
  const portText = env.BUILDVERSE_HTTP_PORT?.trim();
  const port = portText ? Number(portText) : 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("BUILDVERSE_HTTP_PORT must be an integer from 1 to 65535");
  const trustedProxyAddresses = (env.BUILDVERSE_TRUSTED_PROXY_ADDRESSES ?? "")
    .split(",").map((address) => address.trim()).filter(Boolean);

  const database = postgres(databaseConfig.connectionString, {
    max: databaseConfig.maxConnections,
    idle_timeout: databaseConfig.idleTimeoutSeconds,
    connect_timeout: databaseConfig.connectTimeoutSeconds,
    ssl: databaseConfig.ssl ? "require" : false,
    onnotice: () => undefined,
  });
  let http: RunningBuildverseApi | undefined;
  try {
    await database.unsafe("SELECT 1");
    const pool = createPostgresBimSqlPool(database);
    http = await startBuildverseApiServer({
      pool,
      parser: createNodeWebIfcParser({ wasmDirectory }),
      expectedOrigin,
      trustedProxyAddresses,
      host: env.BUILDVERSE_HTTP_HOST?.trim() || "127.0.0.1",
      port,
    });
  } catch (error) {
    await database.end({ timeout: 5 });
    throw error;
  }

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      await http!.http.close();
      await database.end({ timeout: 10 });
    })();
    return closing;
  };
  return { ...http, close };
};
