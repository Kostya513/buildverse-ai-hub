import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresBimSqlPool } from "./PostgresBimSqlPool";
import { runPostgresMigrations, type PostgresMigration } from "@/infrastructure/server/PostgresMigrationRunner";

const connectionString = process.env.BUILDVERSE_TEST_DATABASE_URL;
const enabled = Boolean(connectionString);
const pool = enabled
  ? new PostgresBimSqlPool({ connectionString: connectionString!, ssl: false, maxConnections: 3 })
  : null;

const loadMigrations = async (): Promise<PostgresMigration[]> => {
  const files = [
    "20261219_001_bim_revision_storage.sql",
    "20261219_002_bim_access_control.sql",
    "20261219_003_bim_account_security.sql",
    "20261219_004_bim_membership_audit.sql",
  ];
  return Promise.all(files.map(async (file) => ({
    id: file.replace(/\.sql$/, ""),
    sql: await readFile(resolve(process.cwd(), "db/migrations", file), "utf8"),
  })));
};

describe.skipIf(!enabled)("PostgresBimSqlPool live PostgreSQL integration", () => {
  beforeAll(async () => {
    const url = new URL(connectionString!);
    if (!["127.0.0.1", "localhost", "::1", "postgres"].includes(url.hostname)) {
      throw new Error("BUILDVERSE_TEST_DATABASE_URL must target the isolated local CI PostgreSQL service");
    }
    await runPostgresMigrations(pool!, await loadMigrations());
  });

  afterAll(async () => {
    await pool?.close();
  });

  it("applies all schema migrations and records immutable checksums", async () => {
    const result = await pool!.query<{ migration_id: string; checksum: string }>(
      "SELECT migration_id, checksum FROM buildverse_schema_migrations ORDER BY migration_id",
    );
    expect(result.rows.map((row) => row.migration_id)).toEqual([
      "20261219_001_bim_revision_storage",
      "20261219_002_bim_access_control",
      "20261219_003_bim_account_security",
      "20261219_004_bim_membership_audit",
    ]);
    expect(result.rows.every((row) => /^[a-f0-9]{64}$/.test(row.checksum.trim()))).toBe(true);
    await expect(runPostgresMigrations(pool!, await loadMigrations())).resolves.toHaveLength(4);
  });

  it("round-trips PostgreSQL BYTEA and JSONB through the real driver", async () => {
    const client = await pool!.connect();
    try {
      await client.query("CREATE TEMP TABLE buildverse_driver_probe (payload BYTEA NOT NULL, metadata JSONB NOT NULL) ON COMMIT PRESERVE ROWS");
      const bytes = Uint8Array.from([0, 1, 2, 127, 128, 255]);
      await client.query(
        "INSERT INTO buildverse_driver_probe (payload, metadata) VALUES ($1, $2::jsonb)",
        [bytes, JSON.stringify({ schema: "IFC4X3", verified: true })],
      );
      const result = await client.query<{ payload: Uint8Array; metadata: string }>(
        "SELECT payload, metadata FROM buildverse_driver_probe",
      );
      expect([...result.rows[0].payload]).toEqual([...bytes]);
      // postgres.js returns JSONB text from unsafe(); the BIM repository
      // deliberately normalizes both parsed objects and JSON text on reads.
      expect(JSON.parse(result.rows[0].metadata)).toEqual({ schema: "IFC4X3", verified: true });
    } finally {
      client.release();
    }
  });

  it("rolls back a failed transaction without leaving partial rows", async () => {
    const client = await pool!.connect();
    try {
      await client.query("CREATE TEMP TABLE buildverse_tx_probe (id INTEGER PRIMARY KEY) ON COMMIT PRESERVE ROWS");
      await client.query("BEGIN");
      await client.query("INSERT INTO buildverse_tx_probe (id) VALUES (1)");
      await client.query("ROLLBACK");
      const result = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM buildverse_tx_probe");
      expect(result.rows[0].count).toBe("0");
    } finally {
      client.release();
    }
  });
});
