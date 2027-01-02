import { createHash } from "node:crypto";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";

export interface PostgresMigration {
  id: string;
  sql: string;
}

export interface AppliedPostgresMigration {
  id: string;
  checksum: string;
}

const digest = (sql: string): string => createHash("sha256").update(sql, "utf8").digest("hex");

/**
 * Applies ordered, immutable migrations under a PostgreSQL session advisory lock.
 * Each migration is transactional and its content checksum is recorded. Runtime
 * application startup must not call this runner; invoke it as a deployment step.
 */
export const runPostgresMigrations = async (
  pool: BimSqlPool,
  migrations: readonly PostgresMigration[],
): Promise<AppliedPostgresMigration[]> => {
  if (migrations.length === 0) throw new Error("No PostgreSQL migrations were supplied");

  const ordered = [...migrations].sort((a, b) => a.id.localeCompare(b.id));
  const seen = new Set<string>();
  for (const migration of ordered) {
    if (!/^[0-9]{8}_[0-9]{3}_[a-z0-9_]+$/.test(migration.id)) {
      throw new Error(`Invalid PostgreSQL migration id: ${migration.id}`);
    }
    if (seen.has(migration.id)) throw new Error(`Duplicate PostgreSQL migration id: ${migration.id}`);
    if (!migration.sql.trim()) throw new Error(`Migration ${migration.id} is empty`);
    seen.add(migration.id);
  }

  const client = await pool.connect();
  let locked = false;
  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", ["buildverse:schema:migrations"]);
    locked = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS buildverse_schema_migrations (
        migration_id TEXT PRIMARY KEY,
        checksum CHAR(64) NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const appliedResult = await client.query<{ migration_id: string; checksum: string }>(
      "SELECT migration_id, checksum FROM buildverse_schema_migrations ORDER BY migration_id",
    );
    const applied = new Map(appliedResult.rows.map((row) => [row.migration_id, row.checksum.trim()]));
    const known = new Set(ordered.map((migration) => migration.id));
    for (const id of applied.keys()) {
      if (!known.has(id)) throw new Error(`Database contains unknown migration ${id}; refusing unsafe downgrade`);
    }

    for (const migration of ordered) {
      const checksum = digest(migration.sql);
      const previous = applied.get(migration.id);
      if (previous) {
        if (previous !== checksum) {
          throw new Error(`Applied migration ${migration.id} has changed; add a new migration instead`);
        }
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO buildverse_schema_migrations (migration_id, checksum) VALUES ($1, $2)",
          [migration.id, checksum],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    return ordered.map((migration) => ({ id: migration.id, checksum: digest(migration.sql) }));
  } finally {
    if (locked) {
      try {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", ["buildverse:schema:migrations"]);
      } finally {
        client.release();
      }
    } else {
      client.release();
    }
  }
};
