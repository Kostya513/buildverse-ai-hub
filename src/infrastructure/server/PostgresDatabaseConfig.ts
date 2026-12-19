export interface PostgresDatabaseConfig {
  connectionString: string;
  maxConnections: number;
  idleTimeoutSeconds: number;
  connectTimeoutSeconds: number;
  ssl: boolean;
}

const positiveInteger = (value: string | undefined, fallback: number, name: string): number => {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
};

/** Reads only server-side environment configuration; never expose this to Vite/client code. */
export const readPostgresDatabaseConfig = (
  env: Record<string, string | undefined>,
): PostgresDatabaseConfig => {
  const connectionString = env.BUILDVERSE_DATABASE_URL?.trim();
  if (!connectionString) throw new Error("BUILDVERSE_DATABASE_URL is required");
  const environment = env.NODE_ENV ?? "development";
  const sslSetting = (env.BUILDVERSE_DATABASE_SSL ?? "require").toLowerCase();
  if (!["require", "disable"].includes(sslSetting)) {
    throw new Error("BUILDVERSE_DATABASE_SSL must be 'require' or 'disable'");
  }
  if (environment === "production" && sslSetting !== "require") {
    throw new Error("PostgreSQL TLS cannot be disabled in production");
  }
  return {
    connectionString,
    maxConnections: positiveInteger(env.BUILDVERSE_DATABASE_POOL_MAX, 10, "BUILDVERSE_DATABASE_POOL_MAX"),
    idleTimeoutSeconds: positiveInteger(env.BUILDVERSE_DATABASE_IDLE_TIMEOUT, 30, "BUILDVERSE_DATABASE_IDLE_TIMEOUT"),
    connectTimeoutSeconds: positiveInteger(env.BUILDVERSE_DATABASE_CONNECT_TIMEOUT, 10, "BUILDVERSE_DATABASE_CONNECT_TIMEOUT"),
    ssl: sslSetting === "require",
  };
};
