import { describe, expect, it } from "vitest";
import type { BimSqlClient, BimSqlPool, BimSqlQueryResult } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { runPostgresMigrations, type PostgresMigration } from "./PostgresMigrationRunner";

const firstId = "20270102_001_initial";
const secondId = "20270102_002_followup";

class MigrationTestPool implements BimSqlPool {
  readonly applied = new Map<string, string>();
  readonly executed: string[] = [];
  connectCount = 0;
  releaseCount = 0;
  lockCount = 0;
  unlockCount = 0;
  rollbackCount = 0;

  async connect(): Promise<BimSqlClient> {
    this.connectCount += 1;
    const state = {
      applied: this.applied,
      executed: this.executed,
      release: () => { this.releaseCount += 1; },
      lock: () => { this.lockCount += 1; },
      unlock: () => { this.unlockCount += 1; },
      rollback: () => { this.rollbackCount += 1; },
    };

    return {
      query: async <Row = Record<string, unknown>>(
        sql: string,
        values: readonly unknown[] = [],
      ): Promise<BimSqlQueryResult<Row>> => {
        const statement = sql.trim();
        if (statement.startsWith("SELECT pg_advisory_lock")) {
          state.lock();
          return { rows: [], rowCount: null };
        }
        if (statement.startsWith("SELECT pg_advisory_unlock")) {
          state.unlock();
          return { rows: [], rowCount: null };
        }
        if (statement.startsWith("CREATE TABLE IF NOT EXISTS buildverse_schema_migrations")) {
          return { rows: [], rowCount: null };
        }
        if (statement.startsWith("SELECT migration_id, checksum FROM buildverse_schema_migrations")) {
          return {
            rows: [...state.applied.entries()].map(([migration_id, checksum]) => ({
              migration_id,
              checksum,
            })) as Row[],
            rowCount: state.applied.size,
          };
        }
        if (statement === "BEGIN" || statement === "COMMIT") {
          return { rows: [], rowCount: null };
        }
        if (statement === "ROLLBACK") {
          state.rollback();
          return { rows: [], rowCount: null };
        }
        if (statement.startsWith("INSERT INTO buildverse_schema_migrations")) {
          state.applied.set(String(values[0]), String(values[1]));
          return { rows: [], rowCount: 1 };
        }
        if (statement.startsWith("FAIL ")) throw new Error("simulated migration failure");
        state.executed.push(statement);
        return { rows: [], rowCount: null };
      },
      release: state.release,
    };
  }
}

const migration = (id: string, sql: string): PostgresMigration => ({ id, sql });

describe("runPostgresMigrations", () => {
  it("validates migration identities and contents before opening a database connection", async () => {
    const pool = new MigrationTestPool();

    await expect(runPostgresMigrations(pool, [])).rejects.toThrow("No");
    await expect(runPostgresMigrations(pool, [migration("bad-id", "SELECT 1")]))
      .rejects.toThrow("Invalid PostgreSQL migration id");
    await expect(runPostgresMigrations(pool, [
      migration(firstId, "SELECT 1"),
      migration(firstId, "SELECT 2"),
    ])).rejects.toThrow("Duplicate PostgreSQL migration id");
    await expect(runPostgresMigrations(pool, [migration(firstId, "  \\n  ")]))
      .rejects.toThrow("is empty");

    expect(pool.connectCount).toBe(0);
  });

  it("sorts migrations, records checksums, and makes a second run idempotent", async () => {
    const pool = new MigrationTestPool();
    const migrations = [
      migration(secondId, "SELECT 'second'"),
      migration(firstId, "SELECT 'first'"),
    ];

    const first = await runPostgresMigrations(pool, migrations);
    expect(pool.executed).toEqual(["SELECT 'first'", "SELECT 'second'"]);
    expect(first.map((entry) => entry.id)).toEqual([firstId, secondId]);
    expect(first.every((entry) => /^[a-f0-9]{64}$/.test(entry.checksum))).toBe(true);

    const second = await runPostgresMigrations(pool, migrations);
    expect(second).toEqual(first);
    expect(pool.executed).toHaveLength(2);
    expect(pool.connectCount).toBe(2);
    expect(pool.releaseCount).toBe(2);
    expect(pool.lockCount).toBe(2);
    expect(pool.unlockCount).toBe(2);
  });

  it("refuses to modify an already-applied migration", async () => {
    const pool = new MigrationTestPool();
    await runPostgresMigrations(pool, [migration(firstId, "SELECT 1")]);

    await expect(runPostgresMigrations(pool, [migration(firstId, "SELECT 2")]))
      .rejects.toThrow("has changed; add a new migration instead");
    expect(pool.executed).toEqual(["SELECT 1"]);
    expect(pool.releaseCount).toBe(2);
    expect(pool.unlockCount).toBe(2);
  });

  it("refuses database migration IDs that are absent from the release", async () => {
    const pool = new MigrationTestPool();
    pool.applied.set("20261201_001_retired", "a".repeat(64));

    await expect(runPostgresMigrations(pool, [migration(firstId, "SELECT 1")]))
      .rejects.toThrow("unknown migration 20261201_001_retired");
    expect(pool.executed).toHaveLength(0);
    expect(pool.releaseCount).toBe(1);
    expect(pool.unlockCount).toBe(1);
  });

  it("rolls back a failed migration and always releases the lock and connection", async () => {
    const pool = new MigrationTestPool();

    await expect(runPostgresMigrations(pool, [migration(firstId, "FAIL intentional")]))
      .rejects.toThrow("simulated migration failure");

    expect(pool.rollbackCount).toBe(1);
    expect(pool.applied.size).toBe(0);
    expect(pool.unlockCount).toBe(1);
    expect(pool.releaseCount).toBe(1);
  });
});
