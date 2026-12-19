import postgres, { type Options, type Sql } from "postgres";
import type {
  BimSqlClient,
  BimSqlPool,
  BimSqlQueryResult,
} from "./PostgresBimRevisionRepository";

export interface PostgresBimSqlPoolOptions {
  connectionString: string;
  maxConnections?: number;
  idleTimeoutSeconds?: number;
  connectTimeoutSeconds?: number;
  /** TLS is enabled by default. Disable only for an explicitly isolated local/test database. */
  ssl?: boolean;
  applicationName?: string;
}

const requiredConnectionString = (value: string): string => {
  const normalized = value.trim();
  if (!normalized) throw new Error("BUILDVERSE_DATABASE_URL is required");
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("BUILDVERSE_DATABASE_URL must be a valid PostgreSQL connection URL");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("BUILDVERSE_DATABASE_URL must use postgres:// or postgresql://");
  }
  if (!parsed.hostname || !parsed.username || !parsed.pathname || parsed.pathname === "/") {
    throw new Error("BUILDVERSE_DATABASE_URL must include host, user and database name");
  }
  return normalized;
};

/** Real postgres.js driver adapter for the transaction-oriented BIM SQL port. */
export class PostgresBimSqlPool implements BimSqlPool {
  private readonly sql: Sql;

  constructor(options: PostgresBimSqlPoolOptions) {
    const connectionString = requiredConnectionString(options.connectionString);
    const driverOptions: Options<Record<string, unknown>> = {
      max: options.maxConnections ?? 10,
      idle_timeout: options.idleTimeoutSeconds ?? 30,
      connect_timeout: options.connectTimeoutSeconds ?? 10,
      ssl: options.ssl === false ? false : "require",
      prepare: false,
      connection: { application_name: options.applicationName ?? "buildverse-api" },
    };
    this.sql = postgres(connectionString, driverOptions);
  }

  async connect(): Promise<BimSqlClient> {
    const reserved = await this.sql.reserve();
    let released = false;
    return {
      query: async <Row = Record<string, unknown>>(
        statement: string,
        values?: readonly unknown[],
      ): Promise<BimSqlQueryResult<Row>> => {
        if (released) throw new Error("PostgreSQL connection has already been released");
        if (!statement.trim()) throw new Error("SQL statement must not be empty");
        const result = (values === undefined
          ? await reserved.unsafe(statement)
          : await reserved.unsafe(statement, [...values])) as unknown as Row[] & { count: number };
        return { rows: [...result], rowCount: result.count ?? result.length };
      },
      release: () => {
        if (released) return;
        released = true;
        reserved.release();
      },
    };
  }

  async query<Row = Record<string, unknown>>(
    statement: string,
    values?: readonly unknown[],
  ): Promise<BimSqlQueryResult<Row>> {
    const client = await this.connect();
    try {
      return await client.query<Row>(statement, values);
    } finally {
      client.release();
    }
  }

  async ping(): Promise<void> {
    await this.sql`SELECT 1`;
  }

  async close(timeoutSeconds = 5): Promise<void> {
    await this.sql.end({ timeout: timeoutSeconds });
  }
}
