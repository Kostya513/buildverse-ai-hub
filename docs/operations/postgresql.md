# BUILDVERSE PostgreSQL operations

## Runtime configuration

The API reads database settings only on the server:

- `BUILDVERSE_DATABASE_URL` — required PostgreSQL connection URL. Store it in the deployment secret manager; never commit it or expose it through `VITE_*`.
- `BUILDVERSE_DATABASE_SSL=require|disable` — defaults to `require`; production rejects `disable`.
- `BUILDVERSE_DATABASE_POOL_MAX` — defaults to 10.
- `BUILDVERSE_DATABASE_IDLE_TIMEOUT` — seconds, defaults to 30.
- `BUILDVERSE_DATABASE_CONNECT_TIMEOUT` — seconds, defaults to 10.

The database role used by the API must be a dedicated least-privilege role. Schema migrations should use a separate deployment role with DDL permissions. The runtime role should not own the schema and should not have superuser or role-management privileges.

## Migrations

Run the ordered SQL migrations as a deployment step using `runPostgresMigrations`. The runner:

- obtains a PostgreSQL advisory lock so only one deployer migrates at a time;
- records migration IDs and SHA-256 checksums;
- applies each migration in a transaction;
- rejects modified historical migrations and unknown database migrations;
- never runs automatically during normal API startup.

Back up the database before schema deployment and verify restore procedures in the target environment. Do not run integration tests against production or shared customer databases.

## Operational requirements before production traffic

Configure encrypted connections, network allowlists, credential rotation, connection limits, backups/PITR, restore drills, monitoring for pool saturation and query failures, and alerting. Keep database credentials exclusively in server-side secret storage.
