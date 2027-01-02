import postgres from "postgres";
import { createPostgresBimSqlPool } from "@/infrastructure/bim/createPostgresBimSqlPool";
import { runPostgresMigrations, type PostgresMigration } from "./PostgresMigrationRunner";
import { readPostgresDatabaseConfig } from "./PostgresDatabaseConfig";

// Vite embeds the exact checked-in SQL files into this release artifact.
const migrationSources = import.meta.glob("../../../db/migrations/*.sql", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const migrations: PostgresMigration[] = Object.entries(migrationSources)
  .map(([path, sql]) => {
    const fileName = path.split("/").at(-1) ?? "";
    const id = fileName.replace(/\\.sql$/, "");
    return { id, sql };
  })
  .sort((left, right) => left.id.localeCompare(right.id));

if (migrations.length === 0) {
  throw new Error("No checked-in PostgreSQL migrations were bundled; refusing to run");
}

const config = readPostgresDatabaseConfig(process.env);
if (process.env.NODE_ENV !== "production") {
  throw new Error("NODE_ENV=production is required for the production migration runner");
}

const database = postgres(config.connectionString, {
  max: 1,
  idle_timeout: config.idleTimeoutSeconds,
  connect_timeout: config.connectTimeoutSeconds,
  ssl: "require",
  onnotice: () => undefined,
});

try {
  const applied = await runPostgresMigrations(createPostgresBimSqlPool(database), migrations);
  console.info("BUILDVERSE PostgreSQL migrations verified", {
    discovered: migrations.length,
    appliedOrCurrent: applied.length,
    lastMigration: applied.at(-1)?.id ?? null,
  });
} catch (error) {
  console.error("BUILDVERSE PostgreSQL migration operation failed", error);
  process.exitCode = 1;
} finally {
  await database.end({ timeout: 10 });
}
