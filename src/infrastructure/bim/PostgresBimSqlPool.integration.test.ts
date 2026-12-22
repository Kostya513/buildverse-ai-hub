import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "./PostgresBimRevisionRepository";
import { PostgresBimRevisionRepository } from "./PostgresBimRevisionRepository";
import { PostgresBimSqlPool } from "./PostgresBimSqlPool";
import { PostgresProjectRepository } from "@/infrastructure/server/PostgresProjectRepository";
import { PostgresBimRevisionAccessControl } from "@/infrastructure/server/bim/PostgresBimAccessControl";
import { PostgresProjectMembershipService } from "@/infrastructure/server/bim/PostgresProjectMembershipService";
import { PostgresBimSessionService } from "@/infrastructure/server/bim/PostgresBimSessionService";
import { runPostgresMigrations, type PostgresMigration } from "@/infrastructure/server/PostgresMigrationRunner";
import { PostgresProcurementDispatchRepository, PostgresProcurementDispatchWorkerRepository, PostgresSupplierDeliveryRouteRepository } from "@/infrastructure/market/PostgresProcurementDispatchRepository";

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
    "20261219_005_project_workspace.sql",
    "20261220_006_revoke_sessions_on_account_security_change.sql",
    "20261220_007_market_catalogue.sql",
    "20261220_008_market_offer_publication_integrity.sql",
    "20261220_009_market_provenance_and_revocation.sql",
    "20261220_010_market_certificate_integrity.sql",
    "20261220_011_market_supplier_offer_revocation.sql",
    "20261220_012_bim_market_decision_persistence.sql",
    "20261221_013_market_requirement_review.sql",
    "20261222_014_procurement_dispatch_outbox.sql",
  ];
  return Promise.all(files.map(async (file) => ({
    id: file.replace(/\.sql$/, ""),
    sql: await readFile(resolve(process.cwd(), "db/migrations", file), "utf8"),
  })));
};

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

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
      "20261219_005_project_workspace",
      "20261220_006_revoke_sessions_on_account_security_change",
      "20261220_007_market_catalogue",
      "20261220_008_market_offer_publication_integrity",
      "20261220_009_market_provenance_and_revocation",
      "20261220_010_market_certificate_integrity",
      "20261220_011_market_supplier_offer_revocation",
      "20261220_012_bim_market_decision_persistence",
      "20261221_013_market_requirement_review",
      "20261222_014_procurement_dispatch_outbox",
    ]);
    expect(result.rows.every((row) => /^[a-f0-9]{64}$/.test(row.checksum.trim()))).toBe(true);
    await expect(runPostgresMigrations(pool!, await loadMigrations())).resolves.toHaveLength(14);
  });

  it("permanently revokes sessions after account disablement, reactivation and password change", async () => {
    const suffix = randomUUID();
    const userId = `session-lifecycle-${suffix}`;
    const tokenHash = createHash("sha256").update(`session-${suffix}`).digest("hex");
    try {
      await pool!.query(
        `INSERT INTO buildverse_account_credentials
          (user_id, email_normalized, password_hash, status)
         VALUES ($1, $2, $3, 'active')`,
        [userId, `${suffix}@buildverse.session-lifecycle`, "e".repeat(64)],
      );
      await pool!.query(
        `INSERT INTO buildverse_auth_sessions
          (token_hash, user_id, csrf_token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        [tokenHash, userId, "f".repeat(64)],
      );
      await pool!.query(
        "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
        [userId],
      );
      const disabled = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [tokenHash],
      );
      expect(disabled.rows[0]?.revoked_at).not.toBeNull();

      await pool!.query(
        "UPDATE buildverse_account_credentials SET status = 'active', updated_at = now() WHERE user_id = $1",
        [userId],
      );
      const reactivated = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [tokenHash],
      );
      expect(reactivated.rows[0]?.revoked_at).not.toBeNull();

      const passwordChangeTokenHash = createHash("sha256").update(`password-change-session-${suffix}`).digest("hex");
      await pool!.query(
        `INSERT INTO buildverse_auth_sessions
          (token_hash, user_id, csrf_token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        [passwordChangeTokenHash, userId, "a".repeat(64)],
      );
      await pool!.query(
        "UPDATE buildverse_account_credentials SET password_hash = $2, updated_at = now() WHERE user_id = $1",
        [userId, "b".repeat(64)],
      );
      const passwordChanged = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [passwordChangeTokenHash],
      );
      expect(passwordChanged.rows[0]?.revoked_at).not.toBeNull();
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE token_hash = $1", [passwordChangeTokenHash]);
    } finally {
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE token_hash = $1", [tokenHash]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [userId]);
    }
  });

  it("rejects session issuance when the password changes after credential verification", async () => {
    const suffix = randomUUID();
    const userId = "stale-login-" + suffix;
    const oldPasswordHash = "c".repeat(64);
    const newPasswordHash = "d".repeat(64);
    try {
      await pool!.query(
        "INSERT INTO buildverse_account_credentials (user_id, email_normalized, password_hash, status) VALUES ($1, $2, $3, 'active')",
        [userId, suffix + "@buildverse.stale-login", oldPasswordHash],
      );
      // Credential verification accepted the old hash before this password update committed.
      await pool!.query(
        "UPDATE buildverse_account_credentials SET password_hash = $2, updated_at = now() WHERE user_id = $1",
        [userId, newPasswordHash],
      );
      const sessions = new PostgresBimSessionService({
        pool: pool!,
        digest: { digest: async (value) => createHash("sha256").update(value).digest("hex") },
      });
      await expect(sessions.issueForAuthenticatedUser(userId, oldPasswordHash))
        .rejects.toThrow("credentials changed during authentication");
      const persisted = await pool!.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM buildverse_auth_sessions WHERE user_id = $1",
        [userId],
      );
      expect(persisted.rows[0]?.count).toBe("0");
    } finally {
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE user_id = $1", [userId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [userId]);
    }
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
      expect(JSON.parse(result.rows[0].metadata)).toEqual({ schema: "IFC4X3", verified: true });
    } finally {
      client.release();
    }
  });

  it("persists and reloads a complete BIM revision through the real PostgreSQL repository", async () => {
    const sourceBytes = new TextEncoder().encode("ISO-10303-21;\nEND-ISO-10303-21;");
    const checksum = sha256(sourceBytes);
    const revision: BimModelRevision = {
      id: "live-postgres-revision-1",
      modelId: "live-postgres-model-1",
      revisionNumber: 1,
      sourceDocumentId: "live-postgres-document-1",
      sourceDocumentRevisionId: "live-postgres-document-revision-1",
      sourceChecksum: checksum,
      ifcSchema: "IFC4",
      importer: "web-ifc",
      importerVersion: "0.0.81",
      status: "ready",
      elementCount: 1,
      validationIssues: [],
      createdAt: "2026-12-19T17:00:00.000Z",
      completedAt: "2026-12-19T17:00:00.000Z",
    };
    const geometry: IfcGeometryAsset[] = [{
      key: "live-postgres-revision-1:0A1_b2C3d4E5f6G7h8I9jK",
      globalId: "0A1_b2C3d4E5f6G7h8I9jK",
      pieces: [{
        geometryExpressId: 7,
        geometryType: 0,
        vertexData: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        indexData: new Uint32Array([0, 1, 2]),
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        color: { x: 0.5, y: 0.6, z: 0.7, w: 1 },
        hasColor: true,
      }],
    }];
    const accessControl = {
      assertCanWrite: async () => undefined,
      assertCanRead: async () => undefined,
      assertCanWriteWithinTransaction: async () => undefined,
      assertCanReadWithinTransaction: async () => undefined,
    };
    const repository = new PostgresBimRevisionRepository({
      pool: pool!,
      accessControl,
      checksum: async (bytes) => sha256(bytes),
    });
    const input = {
      ownerId: "live-postgres-owner",
      projectId: "live-postgres-project",
      modelId: revision.modelId,
      expectedCurrentRevisionId: null,
      idempotencyKey: "live-postgres-import-1",
      source: {
        fileName: "live-building.ifc",
        sizeBytes: sourceBytes.byteLength,
        lastModified: 1_797_700_000_000,
        checksum,
        bytes: sourceBytes,
      },
      revision,
      elements: [{
        modelRevisionId: revision.id,
        globalId: "0A1_b2C3d4E5f6G7h8I9jK",
        ifcType: "IfcWall",
        name: "Live PostgreSQL wall",
        description: null,
        propertySets: [{ name: "Pset_Test", properties: [{ name: "FireRating", value: "REI60" }] }],
        quantities: [],
        materialNames: ["Concrete"],
      }],
      geometryAssets: geometry,
    };

    const saved = await repository.commitImportedRevision(input);
    expect(saved.outcome).toBe("created");
    expect(saved.revision.id).toBe(revision.id);

    const reopened = await repository.getRevision(
      input.ownerId, input.projectId, input.modelId, revision.id,
    );
    expect(reopened).not.toBeNull();
    expect([...reopened!.source.bytes]).toEqual([...sourceBytes]);
    expect(reopened!.elements[0].name).toBe("Live PostgreSQL wall");
    expect(reopened!.elements[0].propertySets[0].properties[0].value).toBe("REI60");
    expect(reopened!.geometryAssets[0].pieces[0].vertexData).toBeInstanceOf(Float32Array);
    expect([...reopened!.geometryAssets[0].pieces[0].indexData]).toEqual([0, 1, 2]);

    const replay = await repository.commitImportedRevision(input);
    expect(replay.outcome).toBe("replayed");
    expect(replay.revision.id).toBe(revision.id);

    const audit = await pool!.query<{ event_type: string }>(
      "SELECT event_type FROM bim_audit_events WHERE owner_id = $1 AND project_id = $2 AND model_id = $3",
      [input.ownerId, input.projectId, input.modelId],
    );
    expect(audit.rows.map((row) => row.event_type)).toEqual(["bim.revision.committed"]);
  });

  it("persists projects and enforces active membership through the real PostgreSQL repository", async () => {
    const suffix = randomUUID();
    const ownerId = `project-integration-${suffix}`;
    const projectId = `project-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active')`,
      [ownerId, `${suffix}@buildverse.integration`, "a".repeat(64)],
    );
    const repository = new PostgresProjectRepository(pool!, () => projectId);
    try {
      const created = await repository.create({
        ownerId,
        name: "PostgreSQL integration project",
        type: "private_house",
        areaSqm: 145.5,
      });
      expect(created.id).toBe(projectId);
      expect(created.revision).toBe(1);
      expect((await repository.get(ownerId, projectId))?.name).toBe("PostgreSQL integration project");

      const updated = await repository.update(ownerId, projectId, { name: "Updated integration project" }, 1);
      expect(updated.revision).toBe(2);
      expect(updated.name).toBe("Updated integration project");

      await pool!.query(
        `UPDATE buildverse_project_memberships
            SET revoked_at = now()
          WHERE project_id = $1 AND user_id = $2 AND model_id IS NULL AND revoked_at IS NULL`,
        [projectId, ownerId],
      );
      expect(await repository.get(ownerId, projectId)).toBeNull();
      await expect(repository.update(ownerId, projectId, { name: "Must not save" })).rejects.toThrow("Forbidden");
      const persisted = await pool!.query<{ name: string; revision: number }>(
        "SELECT name, revision FROM buildverse_projects WHERE id = $1",
        [projectId],
      );
      expect(persisted.rows[0]).toEqual({ name: "Updated integration project", revision: 2 });
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
    }
  });

  it("enforces project and model BIM roles and serializes access with membership changes", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-acl-owner-${suffix}`;
    const memberId = `bim-acl-member-${suffix}`;
    const projectId = `bim-acl-project-${suffix}`;
    const modelId = `bim-acl-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.acl`, "c".repeat(64),
       memberId, `${suffix}.member@buildverse.acl`, "d".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const memberships = new PostgresProjectMembershipService(pool!);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM ACL integration", type: "private_house" });
      await memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor",
      });
      await memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId, role: "viewer",
      });

      const roleClient = await pool!.connect();
      try {
        await roleClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(roleClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();
        await expect(access.assertCanWriteWithinTransaction(roleClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await roleClient.query("ROLLBACK");
      } finally {
        roleClient.release();
      }

      await memberships.revoke({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId,
      });

      const accessClient = await pool!.connect();
      const lockProbe = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await access.assertCanWriteWithinTransaction(accessClient, memberId, projectId, modelId);
        await lockProbe.query("BEGIN");
        const blocked = await lockProbe.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", [projectId],
        );
        expect(blocked.rows[0].acquired).toBe(false);
        await accessClient.query("COMMIT");
        const released = await lockProbe.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", [projectId],
        );
        expect(released.rows[0].acquired).toBe(true);
        await lockProbe.query("COMMIT");
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        await lockProbe.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
        lockProbe.release();
      }

      const inheritedClient = await pool!.connect();
      try {
        await inheritedClient.query("BEGIN");
        await expect(access.assertCanWriteWithinTransaction(inheritedClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();
        await inheritedClient.query("COMMIT");
      } finally {
        inheritedClient.release();
      }

      await memberships.revoke({
        actorUserId: ownerId, targetUserId: memberId, projectId,
      });
      const revokedClient = await pool!.connect();
      try {
        await revokedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(revokedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await revokedClient.query("ROLLBACK");
      } finally {
        revokedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("holds a target account lock while granting membership against concurrent deactivation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-grant-owner-${suffix}`;
    const memberId = `bim-grant-member-${suffix}`;
    const projectId = `bim-grant-project-${suffix}`;
    const modelId = `bim-grant-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.grant-race`, "2".repeat(64),
       memberId, `${suffix}.member@buildverse.grant-race`, "3".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const access = new PostgresBimRevisionAccessControl(pool!);
    let releaseGrant!: () => void;
    let signalTargetLock!: () => void;
    const continueGrant = new Promise<void>((resolve) => { releaseGrant = resolve; });
    const targetLocked = new Promise<void>((resolve) => { signalTargetLock = resolve; });
    let paused = false;
    try {
      await projects.create({ ownerId, name: "BIM grant account lifecycle race", type: "private_house" });
      const baseMemberships = new PostgresProjectMembershipService(pool!);
      await baseMemberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor",
      });
      const serializedPool = {
        connect: async () => {
          const client = await pool!.connect();
          return {
            query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
              const result = await client.query<Row>(sql, values);
              if (!paused && sql.includes("SELECT user_id FROM buildverse_account_credentials AS account")) {
                paused = true;
                signalTargetLock();
                await continueGrant;
              }
              return result;
            },
            release: () => client.release(),
          };
        },
      } as BimSqlPool;
      const memberships = new PostgresProjectMembershipService(serializedPool);
      const grantPromise = memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId, role: "editor",
      });
      await targetLocked;

      const deactivationClient = await pool!.connect();
      try {
        await deactivationClient.query("BEGIN");
        let deactivationFinished = false;
        const deactivation = deactivationClient.query(
          "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
          [memberId],
        ).then(() => { deactivationFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(deactivationFinished).toBe(false);

        releaseGrant();
        await grantPromise;
        await deactivation;
        await deactivationClient.query("COMMIT");
      } finally {
        await deactivationClient.query("ROLLBACK").catch(() => undefined);
        deactivationClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden: active account is required");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      releaseGrant();
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("holds active account status through a BIM transaction and denies access after deactivation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-account-race-${suffix}`;
    const projectId = `bim-account-project-${suffix}`;
    const modelId = `bim-account-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active')`,
      [ownerId, `${suffix}@buildverse.account-race`, "e".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM account lifecycle race", type: "private_house" });
      const accessClient = await pool!.connect();
      const deactivationClient = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(accessClient, ownerId, projectId, modelId))
          .resolves.toBeUndefined();

        await deactivationClient.query("BEGIN");
        const deactivation = deactivationClient.query(
          "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
          [ownerId],
        );
        // The account row is locked FOR SHARE by the BIM transaction.
        // Deactivation must not finish until that transaction releases it.
        let deactivationFinished = false;
        void deactivation.then(() => { deactivationFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(deactivationFinished).toBe(false);

        await accessClient.query("COMMIT");
        await deactivation;
        await deactivationClient.query("COMMIT");
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        await deactivationClient.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
        deactivationClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, ownerId, projectId, modelId))
          .rejects.toThrow("Forbidden: active account is required");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
    }
  });

  it("serializes BIM reads against an actual concurrent membership revocation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-revoke-owner-${suffix}`;
    const memberId = `bim-revoke-member-${suffix}`;
    const projectId = `bim-revoke-project-${suffix}`;
    const modelId = `bim-revoke-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.revoke`, "f".repeat(64),
       memberId, `${suffix}.member@buildverse.revoke`, "1".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const memberships = new PostgresProjectMembershipService(pool!);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM membership revocation race", type: "private_house" });
      await memberships.grant({ actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor" });

      const accessClient = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(accessClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();

        let revokeFinished = false;
        const revokePromise = memberships.revoke({
          actorUserId: ownerId, targetUserId: memberId, projectId,
        }).then(() => { revokeFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(revokeFinished).toBe(false);

        await accessClient.query("COMMIT");
        await revokePromise;
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("serializes project updates against concurrent membership revocation", async () => {
    const suffix = randomUUID();
    const ownerId = "project-race-" + suffix;
    const projectId = "project-race-" + suffix;
    await pool!.query(
      "INSERT INTO buildverse_account_credentials (user_id, email_normalized, password_hash, status) VALUES ($1, $2, $3, 'active')",
      [ownerId, suffix + "@buildverse.race.integration", "b".repeat(64)],
    );
    const repository = new PostgresProjectRepository(pool!, () => projectId);
    let releaseMembershipLock!: () => void;
    let signalMembershipLock!: () => void;
    const membershipLocked = new Promise<void>((resolve) => { signalMembershipLock = resolve; });
    const continueUpdate = new Promise<void>((resolve) => { releaseMembershipLock = resolve; });
    let paused = false;
    try {
      await repository.create({ ownerId, name: "Concurrent revocation project", type: "private_house" });
      const serializedPool = {
        connect: async () => {
          const client = await pool!.connect();
          return {
            query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
              const result = await client.query<Row>(sql, values);
              if (!paused && sql.includes("SELECT role FROM buildverse_project_memberships")) {
                paused = true;
                signalMembershipLock();
                await continueUpdate;
              }
              return result;
            },
            release: () => client.release(),
          };
        },
      } as BimSqlPool;

      const updateRepository = new PostgresProjectRepository(serializedPool);
      const updatePromise = updateRepository.update(ownerId, projectId, { name: "Update holding membership lock" }, 1);
      await membershipLocked;

      const revocationClient = await pool!.connect();
      try {
        const revocationPromise = revocationClient.query(
          "UPDATE buildverse_project_memberships SET revoked_at = now() WHERE project_id = $1 AND user_id = $2 AND model_id IS NULL AND revoked_at IS NULL",
          [projectId, ownerId],
        );
        releaseMembershipLock();
        const [updated, revoked] = await Promise.all([updatePromise, revocationPromise]);
        expect(updated.name).toBe("Update holding membership lock");
        expect(revoked.rowCount).toBe(1);
      } finally {
        revocationClient.release();
      }

      await expect(repository.update(ownerId, projectId, { name: "After revocation" })).rejects.toThrow("Forbidden");
      const persisted = await pool!.query<{ name: string; revision: number }>(
        "SELECT name, revision FROM buildverse_projects WHERE id = $1", [projectId],
      );
      expect(persisted.rows[0]).toEqual({ name: "Update holding membership lock", revision: 2 });
    } finally {
      releaseMembershipLock();
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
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

  it("reviews BIM procurement requirements against live PostgreSQL membership and audit state", async () => {
    const suffix = randomUUID();
    const ownerId = `market-review-owner-${suffix}`;
    const viewerId = `market-review-viewer-${suffix}`;
    const projectId = `market-review-project-${suffix}`;
    const requirementId = `market-review-requirement-${suffix}`;
    const viewerRequirementId = `market-review-viewer-requirement-${suffix}`;
    const raceRequirementId = `market-review-race-requirement-${suffix}`;
    await pool!.query(
      "INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status) VALUES ($1,$2,$3,'active'),($4,$5,$6,'active')",
      [ownerId, `${suffix}.owner@buildverse.market-review`, "a".repeat(64),
       viewerId, `${suffix}.viewer@buildverse.market-review`, "b".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const repository = new (await import("@/infrastructure/market/PostgresConstructionMarketRepository")).PostgresConstructionMarketRepository(pool!);
    const createRequirement = async (id: string) => pool!.query(
      `INSERT INTO buildverse_market_requirements
        (id,owner_id,project_id,model_revision_id,element_global_id,product_category,specification,quantity,unit,status)
       VALUES ($1,$2,$3,$4,$5,'concrete','{"grade":"C30/37"}'::jsonb,2.5,'m3','draft')`,
      [id,ownerId,projectId,`revision-${suffix}`,"0abcdefghijklmnopqrstu"],
    );
    try {
      await projects.create({ ownerId, name: "Market requirement review integration", type: "private_house" });
      await pool!.query(
        `INSERT INTO buildverse_project_memberships (project_id,user_id,model_id,role,granted_by)
         VALUES ($1,$2,NULL,'viewer',$2)`, [projectId,viewerId],
      );
      await createRequirement(requirementId);
      await createRequirement(viewerRequirementId);
      await createRequirement(raceRequirementId);

      const approved = await repository.reviewRequirement(requirementId,ownerId,"approved");
      expect(approved.status).toBe("approved");
      expect(approved.projectId).toBe(projectId);
      const audit = await pool!.query<{actor_user_id:string;action:string;details:Record<string,unknown>}>(
        `SELECT actor_user_id,action,details FROM buildverse_market_audit_events
         WHERE project_id=$1 AND resource_id=$2 AND action='market.requirement.approved'`,
        [projectId,requirementId],
      );
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({actor_user_id:ownerId,action:"market.requirement.approved"});

      await expect(repository.reviewRequirement(viewerRequirementId,viewerId,"approved")).rejects.toThrow("Forbidden");

      const race = await Promise.allSettled([
        repository.reviewRequirement(raceRequirementId,ownerId,"approved"),
        repository.reviewRequirement(raceRequirementId,ownerId,"rejected","Supplier evidence was insufficient"),
      ]);
      expect(race.filter((item) => item.status === "fulfilled")).toHaveLength(1);
      expect(race.filter((item) => item.status === "rejected")).toHaveLength(1);
      const persisted = await pool!.query<{status:string;revision:number}>(
        "SELECT status,revision FROM buildverse_market_requirements WHERE id=$1",[raceRequirementId],
      );
      expect(["approved","rejected"]).toContain(persisted.rows[0]?.status);
      expect(persisted.rows[0]?.revision).toBe(2);
      const raceAudit = await pool!.query<{count:string}>(
        "SELECT count(*)::text AS count FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2",
        [projectId,raceRequirementId],
      );
      expect(raceAudit.rows[0]?.count).toBe("1");
    } finally {
      await pool!.query("DELETE FROM buildverse_market_audit_events WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_market_requirements WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])",[[ownerId,viewerId]]);
    }
  });

  it("persists an RFQ dispatch, replays its idempotency key and completes a leased delivery in PostgreSQL", async () => {
    const suffix = randomUUID();
    const ownerId = `dispatch-owner-${suffix}`;
    const projectId = `dispatch-project-${suffix}`;
    const supplierId = `dispatch-supplier-${suffix}`;
    const routeId = `dispatch-route-${suffix}`;
    const rfqId = `dispatch-rfq-${suffix}`;
    const dispatchId = `dispatch-job-${suffix}`;
    const now = new Date(Date.now() - 60_000).toISOString();
    const acceptedAt = new Date().toISOString();
    const rfq = {
      id: rfqId, ownerId, projectId, supplierId, currency: "EUR", status: "draft" as const,
      lines: [{ requirementId: `requirement-${suffix}`, elementGlobalId: "0abcdefghijklmnopqrstu",
        productId: `product-${suffix}`, offerId: `offer-${suffix}`, quantity: 2,
        unit: "piece", unitPriceMinor: 1250, currency: "EUR", supplierId }],
      createdAt: now, createdBy: ownerId, sentAt: null, notes: "",
    };
    try {
      await pool!.query("INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status) VALUES ($1,$2,$3,'active')",
        [ownerId, `${suffix}@buildverse.dispatch-integration`, "c".repeat(64)]);
      await new PostgresProjectRepository(pool!, () => projectId).create({
        ownerId, name: "Procurement dispatch integration", type: "private_house",
      });
      await pool!.query("INSERT INTO buildverse_market_suppliers (id,legal_name,display_name,country_code,verification_status,verification_evidence_reference,verified_at) VALUES ($1,$2,$3,'DE','verified',$4,$5)",
        [supplierId, `Dispatch Supplier ${suffix}`, "Dispatch Supplier", `integration-evidence:${suffix}`, now]);
      await pool!.query(`INSERT INTO buildverse_supplier_delivery_routes
        (id,supplier_id,channel,verified_at,valid_until,active,route_json)
        VALUES ($1,$2,'supplier_portal',$3,$4,TRUE,$5::jsonb)`,
        [routeId, supplierId, now, new Date(Date.now() + 86_400_000).toISOString(),
          JSON.stringify({ portalAccount: "integration-only", endpointKey: "route-reference" })]);
      await pool!.query(`INSERT INTO buildverse_procurement_requests
        (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [rfqId, ownerId, projectId, supplierId, now, JSON.stringify(rfq)]);

      const route = await new PostgresSupplierDeliveryRouteRepository(pool!, () => new Date(acceptedAt))
        .getVerifiedActiveRoute(supplierId);
      expect(route).toMatchObject({ supplierId, routeId, channel: "supplier_portal", active: true });
      const command = { idempotencyKey: `idem-${suffix}`, dispatchId, ownerId, projectId,
        requestedBy: ownerId, requestedAt: acceptedAt, route: route!, rfqSnapshot: rfq };
      const repository = new PostgresProcurementDispatchRepository(pool!);
      await expect(repository.enqueue(command)).resolves.toMatchObject({ dispatchId, status: "queued" });
      await expect(repository.enqueue(command)).resolves.toMatchObject({ dispatchId, status: "queued" });
      await expect(repository.enqueue({ ...command, rfqSnapshot: { ...rfq, notes: "changed payload" } })).rejects.toThrow("reused with a different payload");

      const rollbackDispatchId = `dispatch-rollback-${suffix}`;
      const rollbackRfqId = `rfq-rollback-${suffix}`;
      const rollbackRfq = { ...rfq, id: rollbackRfqId };
      const triggerName = `reject_dispatch_audit_${suffix.replace(/-/g, "_")}`;
      const functionName = `reject_dispatch_audit_fn_${suffix.replace(/-/g, "_")}`;
      await pool!.query(`INSERT INTO buildverse_procurement_requests
        (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [rollbackRfqId, ownerId, projectId, supplierId, now, JSON.stringify(rollbackRfq)]);
      await pool!.query(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $dispatch_audit$
        BEGIN
          IF NEW.resource_id = '${rollbackDispatchId}' THEN
            RAISE EXCEPTION 'forced dispatch audit failure';
          END IF;
          RETURN NEW;
        END $dispatch_auditimport { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "./PostgresBimRevisionRepository";
import { PostgresBimRevisionRepository } from "./PostgresBimRevisionRepository";
import { PostgresBimSqlPool } from "./PostgresBimSqlPool";
import { PostgresProjectRepository } from "@/infrastructure/server/PostgresProjectRepository";
import { PostgresBimRevisionAccessControl } from "@/infrastructure/server/bim/PostgresBimAccessControl";
import { PostgresProjectMembershipService } from "@/infrastructure/server/bim/PostgresProjectMembershipService";
import { PostgresBimSessionService } from "@/infrastructure/server/bim/PostgresBimSessionService";
import { runPostgresMigrations, type PostgresMigration } from "@/infrastructure/server/PostgresMigrationRunner";
import { PostgresProcurementDispatchRepository, PostgresProcurementDispatchWorkerRepository, PostgresSupplierDeliveryRouteRepository } from "@/infrastructure/market/PostgresProcurementDispatchRepository";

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
    "20261219_005_project_workspace.sql",
    "20261220_006_revoke_sessions_on_account_security_change.sql",
    "20261220_007_market_catalogue.sql",
    "20261220_008_market_offer_publication_integrity.sql",
    "20261220_009_market_provenance_and_revocation.sql",
    "20261220_010_market_certificate_integrity.sql",
    "20261220_011_market_supplier_offer_revocation.sql",
    "20261220_012_bim_market_decision_persistence.sql",
    "20261221_013_market_requirement_review.sql",
    "20261222_014_procurement_dispatch_outbox.sql",
  ];
  return Promise.all(files.map(async (file) => ({
    id: file.replace(/\.sql$/, ""),
    sql: await readFile(resolve(process.cwd(), "db/migrations", file), "utf8"),
  })));
};

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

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
      "20261219_005_project_workspace",
      "20261220_006_revoke_sessions_on_account_security_change",
      "20261220_007_market_catalogue",
      "20261220_008_market_offer_publication_integrity",
      "20261220_009_market_provenance_and_revocation",
      "20261220_010_market_certificate_integrity",
      "20261220_011_market_supplier_offer_revocation",
      "20261220_012_bim_market_decision_persistence",
      "20261221_013_market_requirement_review",
      "20261222_014_procurement_dispatch_outbox",
    ]);
    expect(result.rows.every((row) => /^[a-f0-9]{64}$/.test(row.checksum.trim()))).toBe(true);
    await expect(runPostgresMigrations(pool!, await loadMigrations())).resolves.toHaveLength(14);
  });

  it("permanently revokes sessions after account disablement, reactivation and password change", async () => {
    const suffix = randomUUID();
    const userId = `session-lifecycle-${suffix}`;
    const tokenHash = createHash("sha256").update(`session-${suffix}`).digest("hex");
    try {
      await pool!.query(
        `INSERT INTO buildverse_account_credentials
          (user_id, email_normalized, password_hash, status)
         VALUES ($1, $2, $3, 'active')`,
        [userId, `${suffix}@buildverse.session-lifecycle`, "e".repeat(64)],
      );
      await pool!.query(
        `INSERT INTO buildverse_auth_sessions
          (token_hash, user_id, csrf_token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        [tokenHash, userId, "f".repeat(64)],
      );
      await pool!.query(
        "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
        [userId],
      );
      const disabled = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [tokenHash],
      );
      expect(disabled.rows[0]?.revoked_at).not.toBeNull();

      await pool!.query(
        "UPDATE buildverse_account_credentials SET status = 'active', updated_at = now() WHERE user_id = $1",
        [userId],
      );
      const reactivated = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [tokenHash],
      );
      expect(reactivated.rows[0]?.revoked_at).not.toBeNull();

      const passwordChangeTokenHash = createHash("sha256").update(`password-change-session-${suffix}`).digest("hex");
      await pool!.query(
        `INSERT INTO buildverse_auth_sessions
          (token_hash, user_id, csrf_token_hash, expires_at)
         VALUES ($1, $2, $3, now() + interval '1 day')`,
        [passwordChangeTokenHash, userId, "a".repeat(64)],
      );
      await pool!.query(
        "UPDATE buildverse_account_credentials SET password_hash = $2, updated_at = now() WHERE user_id = $1",
        [userId, "b".repeat(64)],
      );
      const passwordChanged = await pool!.query<{ revoked_at: Date | string | null }>(
        "SELECT revoked_at FROM buildverse_auth_sessions WHERE token_hash = $1",
        [passwordChangeTokenHash],
      );
      expect(passwordChanged.rows[0]?.revoked_at).not.toBeNull();
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE token_hash = $1", [passwordChangeTokenHash]);
    } finally {
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE token_hash = $1", [tokenHash]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [userId]);
    }
  });

  it("rejects session issuance when the password changes after credential verification", async () => {
    const suffix = randomUUID();
    const userId = "stale-login-" + suffix;
    const oldPasswordHash = "c".repeat(64);
    const newPasswordHash = "d".repeat(64);
    try {
      await pool!.query(
        "INSERT INTO buildverse_account_credentials (user_id, email_normalized, password_hash, status) VALUES ($1, $2, $3, 'active')",
        [userId, suffix + "@buildverse.stale-login", oldPasswordHash],
      );
      // Credential verification accepted the old hash before this password update committed.
      await pool!.query(
        "UPDATE buildverse_account_credentials SET password_hash = $2, updated_at = now() WHERE user_id = $1",
        [userId, newPasswordHash],
      );
      const sessions = new PostgresBimSessionService({
        pool: pool!,
        digest: { digest: async (value) => createHash("sha256").update(value).digest("hex") },
      });
      await expect(sessions.issueForAuthenticatedUser(userId, oldPasswordHash))
        .rejects.toThrow("credentials changed during authentication");
      const persisted = await pool!.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM buildverse_auth_sessions WHERE user_id = $1",
        [userId],
      );
      expect(persisted.rows[0]?.count).toBe("0");
    } finally {
      await pool!.query("DELETE FROM buildverse_auth_sessions WHERE user_id = $1", [userId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [userId]);
    }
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
      expect(JSON.parse(result.rows[0].metadata)).toEqual({ schema: "IFC4X3", verified: true });
    } finally {
      client.release();
    }
  });

  it("persists and reloads a complete BIM revision through the real PostgreSQL repository", async () => {
    const sourceBytes = new TextEncoder().encode("ISO-10303-21;\nEND-ISO-10303-21;");
    const checksum = sha256(sourceBytes);
    const revision: BimModelRevision = {
      id: "live-postgres-revision-1",
      modelId: "live-postgres-model-1",
      revisionNumber: 1,
      sourceDocumentId: "live-postgres-document-1",
      sourceDocumentRevisionId: "live-postgres-document-revision-1",
      sourceChecksum: checksum,
      ifcSchema: "IFC4",
      importer: "web-ifc",
      importerVersion: "0.0.81",
      status: "ready",
      elementCount: 1,
      validationIssues: [],
      createdAt: "2026-12-19T17:00:00.000Z",
      completedAt: "2026-12-19T17:00:00.000Z",
    };
    const geometry: IfcGeometryAsset[] = [{
      key: "live-postgres-revision-1:0A1_b2C3d4E5f6G7h8I9jK",
      globalId: "0A1_b2C3d4E5f6G7h8I9jK",
      pieces: [{
        geometryExpressId: 7,
        geometryType: 0,
        vertexData: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        indexData: new Uint32Array([0, 1, 2]),
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        color: { x: 0.5, y: 0.6, z: 0.7, w: 1 },
        hasColor: true,
      }],
    }];
    const accessControl = {
      assertCanWrite: async () => undefined,
      assertCanRead: async () => undefined,
      assertCanWriteWithinTransaction: async () => undefined,
      assertCanReadWithinTransaction: async () => undefined,
    };
    const repository = new PostgresBimRevisionRepository({
      pool: pool!,
      accessControl,
      checksum: async (bytes) => sha256(bytes),
    });
    const input = {
      ownerId: "live-postgres-owner",
      projectId: "live-postgres-project",
      modelId: revision.modelId,
      expectedCurrentRevisionId: null,
      idempotencyKey: "live-postgres-import-1",
      source: {
        fileName: "live-building.ifc",
        sizeBytes: sourceBytes.byteLength,
        lastModified: 1_797_700_000_000,
        checksum,
        bytes: sourceBytes,
      },
      revision,
      elements: [{
        modelRevisionId: revision.id,
        globalId: "0A1_b2C3d4E5f6G7h8I9jK",
        ifcType: "IfcWall",
        name: "Live PostgreSQL wall",
        description: null,
        propertySets: [{ name: "Pset_Test", properties: [{ name: "FireRating", value: "REI60" }] }],
        quantities: [],
        materialNames: ["Concrete"],
      }],
      geometryAssets: geometry,
    };

    const saved = await repository.commitImportedRevision(input);
    expect(saved.outcome).toBe("created");
    expect(saved.revision.id).toBe(revision.id);

    const reopened = await repository.getRevision(
      input.ownerId, input.projectId, input.modelId, revision.id,
    );
    expect(reopened).not.toBeNull();
    expect([...reopened!.source.bytes]).toEqual([...sourceBytes]);
    expect(reopened!.elements[0].name).toBe("Live PostgreSQL wall");
    expect(reopened!.elements[0].propertySets[0].properties[0].value).toBe("REI60");
    expect(reopened!.geometryAssets[0].pieces[0].vertexData).toBeInstanceOf(Float32Array);
    expect([...reopened!.geometryAssets[0].pieces[0].indexData]).toEqual([0, 1, 2]);

    const replay = await repository.commitImportedRevision(input);
    expect(replay.outcome).toBe("replayed");
    expect(replay.revision.id).toBe(revision.id);

    const audit = await pool!.query<{ event_type: string }>(
      "SELECT event_type FROM bim_audit_events WHERE owner_id = $1 AND project_id = $2 AND model_id = $3",
      [input.ownerId, input.projectId, input.modelId],
    );
    expect(audit.rows.map((row) => row.event_type)).toEqual(["bim.revision.committed"]);
  });

  it("persists projects and enforces active membership through the real PostgreSQL repository", async () => {
    const suffix = randomUUID();
    const ownerId = `project-integration-${suffix}`;
    const projectId = `project-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active')`,
      [ownerId, `${suffix}@buildverse.integration`, "a".repeat(64)],
    );
    const repository = new PostgresProjectRepository(pool!, () => projectId);
    try {
      const created = await repository.create({
        ownerId,
        name: "PostgreSQL integration project",
        type: "private_house",
        areaSqm: 145.5,
      });
      expect(created.id).toBe(projectId);
      expect(created.revision).toBe(1);
      expect((await repository.get(ownerId, projectId))?.name).toBe("PostgreSQL integration project");

      const updated = await repository.update(ownerId, projectId, { name: "Updated integration project" }, 1);
      expect(updated.revision).toBe(2);
      expect(updated.name).toBe("Updated integration project");

      await pool!.query(
        `UPDATE buildverse_project_memberships
            SET revoked_at = now()
          WHERE project_id = $1 AND user_id = $2 AND model_id IS NULL AND revoked_at IS NULL`,
        [projectId, ownerId],
      );
      expect(await repository.get(ownerId, projectId)).toBeNull();
      await expect(repository.update(ownerId, projectId, { name: "Must not save" })).rejects.toThrow("Forbidden");
      const persisted = await pool!.query<{ name: string; revision: number }>(
        "SELECT name, revision FROM buildverse_projects WHERE id = $1",
        [projectId],
      );
      expect(persisted.rows[0]).toEqual({ name: "Updated integration project", revision: 2 });
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
    }
  });

  it("enforces project and model BIM roles and serializes access with membership changes", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-acl-owner-${suffix}`;
    const memberId = `bim-acl-member-${suffix}`;
    const projectId = `bim-acl-project-${suffix}`;
    const modelId = `bim-acl-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.acl`, "c".repeat(64),
       memberId, `${suffix}.member@buildverse.acl`, "d".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const memberships = new PostgresProjectMembershipService(pool!);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM ACL integration", type: "private_house" });
      await memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor",
      });
      await memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId, role: "viewer",
      });

      const roleClient = await pool!.connect();
      try {
        await roleClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(roleClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();
        await expect(access.assertCanWriteWithinTransaction(roleClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await roleClient.query("ROLLBACK");
      } finally {
        roleClient.release();
      }

      await memberships.revoke({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId,
      });

      const accessClient = await pool!.connect();
      const lockProbe = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await access.assertCanWriteWithinTransaction(accessClient, memberId, projectId, modelId);
        await lockProbe.query("BEGIN");
        const blocked = await lockProbe.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", [projectId],
        );
        expect(blocked.rows[0].acquired).toBe(false);
        await accessClient.query("COMMIT");
        const released = await lockProbe.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired", [projectId],
        );
        expect(released.rows[0].acquired).toBe(true);
        await lockProbe.query("COMMIT");
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        await lockProbe.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
        lockProbe.release();
      }

      const inheritedClient = await pool!.connect();
      try {
        await inheritedClient.query("BEGIN");
        await expect(access.assertCanWriteWithinTransaction(inheritedClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();
        await inheritedClient.query("COMMIT");
      } finally {
        inheritedClient.release();
      }

      await memberships.revoke({
        actorUserId: ownerId, targetUserId: memberId, projectId,
      });
      const revokedClient = await pool!.connect();
      try {
        await revokedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(revokedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await revokedClient.query("ROLLBACK");
      } finally {
        revokedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("holds a target account lock while granting membership against concurrent deactivation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-grant-owner-${suffix}`;
    const memberId = `bim-grant-member-${suffix}`;
    const projectId = `bim-grant-project-${suffix}`;
    const modelId = `bim-grant-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.grant-race`, "2".repeat(64),
       memberId, `${suffix}.member@buildverse.grant-race`, "3".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const access = new PostgresBimRevisionAccessControl(pool!);
    let releaseGrant!: () => void;
    let signalTargetLock!: () => void;
    const continueGrant = new Promise<void>((resolve) => { releaseGrant = resolve; });
    const targetLocked = new Promise<void>((resolve) => { signalTargetLock = resolve; });
    let paused = false;
    try {
      await projects.create({ ownerId, name: "BIM grant account lifecycle race", type: "private_house" });
      const baseMemberships = new PostgresProjectMembershipService(pool!);
      await baseMemberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor",
      });
      const serializedPool = {
        connect: async () => {
          const client = await pool!.connect();
          return {
            query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
              const result = await client.query<Row>(sql, values);
              if (!paused && sql.includes("SELECT user_id FROM buildverse_account_credentials AS account")) {
                paused = true;
                signalTargetLock();
                await continueGrant;
              }
              return result;
            },
            release: () => client.release(),
          };
        },
      } as BimSqlPool;
      const memberships = new PostgresProjectMembershipService(serializedPool);
      const grantPromise = memberships.grant({
        actorUserId: ownerId, targetUserId: memberId, projectId, modelId, role: "editor",
      });
      await targetLocked;

      const deactivationClient = await pool!.connect();
      try {
        await deactivationClient.query("BEGIN");
        let deactivationFinished = false;
        const deactivation = deactivationClient.query(
          "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
          [memberId],
        ).then(() => { deactivationFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(deactivationFinished).toBe(false);

        releaseGrant();
        await grantPromise;
        await deactivation;
        await deactivationClient.query("COMMIT");
      } finally {
        await deactivationClient.query("ROLLBACK").catch(() => undefined);
        deactivationClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden: active account is required");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      releaseGrant();
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("holds active account status through a BIM transaction and denies access after deactivation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-account-race-${suffix}`;
    const projectId = `bim-account-project-${suffix}`;
    const modelId = `bim-account-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active')`,
      [ownerId, `${suffix}@buildverse.account-race`, "e".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM account lifecycle race", type: "private_house" });
      const accessClient = await pool!.connect();
      const deactivationClient = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(accessClient, ownerId, projectId, modelId))
          .resolves.toBeUndefined();

        await deactivationClient.query("BEGIN");
        const deactivation = deactivationClient.query(
          "UPDATE buildverse_account_credentials SET status = 'disabled', updated_at = now() WHERE user_id = $1",
          [ownerId],
        );
        // The account row is locked FOR SHARE by the BIM transaction.
        // Deactivation must not finish until that transaction releases it.
        let deactivationFinished = false;
        void deactivation.then(() => { deactivationFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(deactivationFinished).toBe(false);

        await accessClient.query("COMMIT");
        await deactivation;
        await deactivationClient.query("COMMIT");
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        await deactivationClient.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
        deactivationClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, ownerId, projectId, modelId))
          .rejects.toThrow("Forbidden: active account is required");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
    }
  });

  it("serializes BIM reads against an actual concurrent membership revocation", async () => {
    const suffix = randomUUID();
    const ownerId = `bim-revoke-owner-${suffix}`;
    const memberId = `bim-revoke-member-${suffix}`;
    const projectId = `bim-revoke-project-${suffix}`;
    const modelId = `bim-revoke-model-${suffix}`;
    await pool!.query(
      `INSERT INTO buildverse_account_credentials
        (user_id, email_normalized, password_hash, status)
       VALUES ($1, $2, $3, 'active'), ($4, $5, $6, 'active')`,
      [ownerId, `${suffix}.owner@buildverse.revoke`, "f".repeat(64),
       memberId, `${suffix}.member@buildverse.revoke`, "1".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const memberships = new PostgresProjectMembershipService(pool!);
    const access = new PostgresBimRevisionAccessControl(pool!);
    try {
      await projects.create({ ownerId, name: "BIM membership revocation race", type: "private_house" });
      await memberships.grant({ actorUserId: ownerId, targetUserId: memberId, projectId, role: "editor" });

      const accessClient = await pool!.connect();
      try {
        await accessClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(accessClient, memberId, projectId, modelId))
          .resolves.toBeUndefined();

        let revokeFinished = false;
        const revokePromise = memberships.revoke({
          actorUserId: ownerId, targetUserId: memberId, projectId,
        }).then(() => { revokeFinished = true; });
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(revokeFinished).toBe(false);

        await accessClient.query("COMMIT");
        await revokePromise;
      } finally {
        await accessClient.query("ROLLBACK").catch(() => undefined);
        accessClient.release();
      }

      const deniedClient = await pool!.connect();
      try {
        await deniedClient.query("BEGIN");
        await expect(access.assertCanReadWithinTransaction(deniedClient, memberId, projectId, modelId))
          .rejects.toThrow("Forbidden");
        await deniedClient.query("ROLLBACK");
      } finally {
        deniedClient.release();
      }
    } finally {
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])", [[ownerId, memberId]]);
    }
  });

  it("serializes project updates against concurrent membership revocation", async () => {
    const suffix = randomUUID();
    const ownerId = "project-race-" + suffix;
    const projectId = "project-race-" + suffix;
    await pool!.query(
      "INSERT INTO buildverse_account_credentials (user_id, email_normalized, password_hash, status) VALUES ($1, $2, $3, 'active')",
      [ownerId, suffix + "@buildverse.race.integration", "b".repeat(64)],
    );
    const repository = new PostgresProjectRepository(pool!, () => projectId);
    let releaseMembershipLock!: () => void;
    let signalMembershipLock!: () => void;
    const membershipLocked = new Promise<void>((resolve) => { signalMembershipLock = resolve; });
    const continueUpdate = new Promise<void>((resolve) => { releaseMembershipLock = resolve; });
    let paused = false;
    try {
      await repository.create({ ownerId, name: "Concurrent revocation project", type: "private_house" });
      const serializedPool = {
        connect: async () => {
          const client = await pool!.connect();
          return {
            query: async <Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
              const result = await client.query<Row>(sql, values);
              if (!paused && sql.includes("SELECT role FROM buildverse_project_memberships")) {
                paused = true;
                signalMembershipLock();
                await continueUpdate;
              }
              return result;
            },
            release: () => client.release(),
          };
        },
      } as BimSqlPool;

      const updateRepository = new PostgresProjectRepository(serializedPool);
      const updatePromise = updateRepository.update(ownerId, projectId, { name: "Update holding membership lock" }, 1);
      await membershipLocked;

      const revocationClient = await pool!.connect();
      try {
        const revocationPromise = revocationClient.query(
          "UPDATE buildverse_project_memberships SET revoked_at = now() WHERE project_id = $1 AND user_id = $2 AND model_id IS NULL AND revoked_at IS NULL",
          [projectId, ownerId],
        );
        releaseMembershipLock();
        const [updated, revoked] = await Promise.all([updatePromise, revocationPromise]);
        expect(updated.name).toBe("Update holding membership lock");
        expect(revoked.rowCount).toBe(1);
      } finally {
        revocationClient.release();
      }

      await expect(repository.update(ownerId, projectId, { name: "After revocation" })).rejects.toThrow("Forbidden");
      const persisted = await pool!.query<{ name: string; revision: number }>(
        "SELECT name, revision FROM buildverse_projects WHERE id = $1", [projectId],
      );
      expect(persisted.rows[0]).toEqual({ name: "Update holding membership lock", revision: 2 });
    } finally {
      releaseMembershipLock();
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id = $1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = $1", [ownerId]);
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

  it("reviews BIM procurement requirements against live PostgreSQL membership and audit state", async () => {
    const suffix = randomUUID();
    const ownerId = `market-review-owner-${suffix}`;
    const viewerId = `market-review-viewer-${suffix}`;
    const projectId = `market-review-project-${suffix}`;
    const requirementId = `market-review-requirement-${suffix}`;
    const viewerRequirementId = `market-review-viewer-requirement-${suffix}`;
    const raceRequirementId = `market-review-race-requirement-${suffix}`;
    await pool!.query(
      "INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status) VALUES ($1,$2,$3,'active'),($4,$5,$6,'active')",
      [ownerId, `${suffix}.owner@buildverse.market-review`, "a".repeat(64),
       viewerId, `${suffix}.viewer@buildverse.market-review`, "b".repeat(64)],
    );
    const projects = new PostgresProjectRepository(pool!, () => projectId);
    const repository = new (await import("@/infrastructure/market/PostgresConstructionMarketRepository")).PostgresConstructionMarketRepository(pool!);
    const createRequirement = async (id: string) => pool!.query(
      `INSERT INTO buildverse_market_requirements
        (id,owner_id,project_id,model_revision_id,element_global_id,product_category,specification,quantity,unit,status)
       VALUES ($1,$2,$3,$4,$5,'concrete','{"grade":"C30/37"}'::jsonb,2.5,'m3','draft')`,
      [id,ownerId,projectId,`revision-${suffix}`,"0abcdefghijklmnopqrstu"],
    );
    try {
      await projects.create({ ownerId, name: "Market requirement review integration", type: "private_house" });
      await pool!.query(
        `INSERT INTO buildverse_project_memberships (project_id,user_id,model_id,role,granted_by)
         VALUES ($1,$2,NULL,'viewer',$2)`, [projectId,viewerId],
      );
      await createRequirement(requirementId);
      await createRequirement(viewerRequirementId);
      await createRequirement(raceRequirementId);

      const approved = await repository.reviewRequirement(requirementId,ownerId,"approved");
      expect(approved.status).toBe("approved");
      expect(approved.projectId).toBe(projectId);
      const audit = await pool!.query<{actor_user_id:string;action:string;details:Record<string,unknown>}>(
        `SELECT actor_user_id,action,details FROM buildverse_market_audit_events
         WHERE project_id=$1 AND resource_id=$2 AND action='market.requirement.approved'`,
        [projectId,requirementId],
      );
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0]).toMatchObject({actor_user_id:ownerId,action:"market.requirement.approved"});

      await expect(repository.reviewRequirement(viewerRequirementId,viewerId,"approved")).rejects.toThrow("Forbidden");

      const race = await Promise.allSettled([
        repository.reviewRequirement(raceRequirementId,ownerId,"approved"),
        repository.reviewRequirement(raceRequirementId,ownerId,"rejected","Supplier evidence was insufficient"),
      ]);
      expect(race.filter((item) => item.status === "fulfilled")).toHaveLength(1);
      expect(race.filter((item) => item.status === "rejected")).toHaveLength(1);
      const persisted = await pool!.query<{status:string;revision:number}>(
        "SELECT status,revision FROM buildverse_market_requirements WHERE id=$1",[raceRequirementId],
      );
      expect(["approved","rejected"]).toContain(persisted.rows[0]?.status);
      expect(persisted.rows[0]?.revision).toBe(2);
      const raceAudit = await pool!.query<{count:string}>(
        "SELECT count(*)::text AS count FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2",
        [projectId,raceRequirementId],
      );
      expect(raceAudit.rows[0]?.count).toBe("1");
    } finally {
      await pool!.query("DELETE FROM buildverse_market_audit_events WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_market_requirements WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id=$1",[projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id = ANY($1::text[])",[[ownerId,viewerId]]);
    }
  });

  it("persists an RFQ dispatch, replays its idempotency key and completes a leased delivery in PostgreSQL", async () => {
    const suffix = randomUUID();
    const ownerId = `dispatch-owner-${suffix}`;
    const projectId = `dispatch-project-${suffix}`;
    const supplierId = `dispatch-supplier-${suffix}`;
    const routeId = `dispatch-route-${suffix}`;
    const rfqId = `dispatch-rfq-${suffix}`;
    const dispatchId = `dispatch-job-${suffix}`;
    const now = new Date(Date.now() - 60_000).toISOString();
    const acceptedAt = new Date().toISOString();
    const rfq = {
      id: rfqId, ownerId, projectId, supplierId, currency: "EUR", status: "draft" as const,
      lines: [{ requirementId: `requirement-${suffix}`, elementGlobalId: "0abcdefghijklmnopqrstu",
        productId: `product-${suffix}`, offerId: `offer-${suffix}`, quantity: 2,
        unit: "piece", unitPriceMinor: 1250, currency: "EUR", supplierId }],
      createdAt: now, createdBy: ownerId, sentAt: null, notes: "",
    };
    try {
      await pool!.query("INSERT INTO buildverse_account_credentials (user_id,email_normalized,password_hash,status) VALUES ($1,$2,$3,'active')",
        [ownerId, `${suffix}@buildverse.dispatch-integration`, "c".repeat(64)]);
      await new PostgresProjectRepository(pool!, () => projectId).create({
        ownerId, name: "Procurement dispatch integration", type: "private_house",
      });
      await pool!.query("INSERT INTO buildverse_market_suppliers (id,legal_name,display_name,country_code,verification_status,verification_evidence_reference,verified_at) VALUES ($1,$2,$3,'DE','verified',$4,$5)",
        [supplierId, `Dispatch Supplier ${suffix}`, "Dispatch Supplier", `integration-evidence:${suffix}`, now]);
      await pool!.query(`INSERT INTO buildverse_supplier_delivery_routes
        (id,supplier_id,channel,verified_at,valid_until,active,route_json)
        VALUES ($1,$2,'supplier_portal',$3,$4,TRUE,$5::jsonb)`,
        [routeId, supplierId, now, new Date(Date.now() + 86_400_000).toISOString(),
          JSON.stringify({ portalAccount: "integration-only", endpointKey: "route-reference" })]);
      await pool!.query(`INSERT INTO buildverse_procurement_requests
        (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [rfqId, ownerId, projectId, supplierId, now, JSON.stringify(rfq)]);

      const route = await new PostgresSupplierDeliveryRouteRepository(pool!, () => new Date(acceptedAt))
        .getVerifiedActiveRoute(supplierId);
      expect(route).toMatchObject({ supplierId, routeId, channel: "supplier_portal", active: true });
      const command = { idempotencyKey: `idem-${suffix}`, dispatchId, ownerId, projectId,
        requestedBy: ownerId, requestedAt: acceptedAt, route: route!, rfqSnapshot: rfq };
      const repository = new PostgresProcurementDispatchRepository(pool!);
      await expect(repository.enqueue(command)).resolves.toMatchObject({ dispatchId, status: "queued" });
      await expect(repository.enqueue(command)).resolves.toMatchObject({ dispatchId, status: "queued" });
      await expect(repository.enqueue({ ...command, rfqSnapshot: { ...rfq, notes: "changed payload" } })).rejects.toThrow("reused with a different payload");

      const rollbackDispatchId = `dispatch-rollback-${suffix}`;
      const rollbackRfqId = `rfq-rollback-${suffix}`;
      const rollbackRfq = { ...rfq, id: rollbackRfqId };
      const triggerName = `reject_dispatch_audit_${suffix.replace(/-/g, "_")}`;
      const functionName = `reject_dispatch_audit_fn_${suffix.replace(/-/g, "_")}`;
      await pool!.query(`INSERT INTO buildverse_procurement_requests
        (id,owner_id,project_id,supplier_id,status,created_at,created_by,request_json)
        VALUES ($1,$2,$3,$4,'draft',$5,$2,$6::jsonb)`,
        [rollbackRfqId, ownerId, projectId, supplierId, now, JSON.stringify(rollbackRfq)]);
      await pool!.query(`CREATE FUNCTION ${functionName}() RETURNS trigger LANGUAGE plpgsql AS $dispatch_audit$
        BEGIN
          IF NEW.resource_id = '${rollbackDispatchId}' THEN
            RAISE EXCEPTION 'forced dispatch audit failure';
          END IF;
          RETURN NEW;
);
      await pool!.query(`CREATE TRIGGER ${triggerName} BEFORE INSERT ON buildverse_market_audit_events
        FOR EACH ROW EXECUTE FUNCTION ${functionName}()`);
      await expect(repository.enqueue({ ...command, dispatchId: rollbackDispatchId,
        idempotencyKey: `idem-rollback-${suffix}`, rfqSnapshot: rollbackRfq }))
        .rejects.toThrow("forced dispatch audit failure");
      const rolledBack = await pool!.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id=$1",
        [rollbackDispatchId]);
      expect(rolledBack.rows[0].count).toBe("0");
      await pool!.query(`DROP TRIGGER ${triggerName} ON buildverse_market_audit_events`);
      await pool!.query(`DROP FUNCTION ${functionName}()`);

      const persisted = await pool!.query<{ state: string; rfq_snapshot: Record<string, unknown> }>(
        "SELECT state,rfq_snapshot FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id=$1", [dispatchId]);
      expect(persisted.rows).toHaveLength(1);
      expect(persisted.rows[0].state).toBe("queued");
      expect(typeof persisted.rows[0].rfq_snapshot === "string" ? JSON.parse(persisted.rows[0].rfq_snapshot) : persisted.rows[0].rfq_snapshot).toEqual(rfq);

      const worker = new PostgresProcurementDispatchWorkerRepository(pool!);
      const leaseExpiresAt = new Date(Date.parse(acceptedAt) + 60_000).toISOString();
      const competingClaims = await Promise.all([
        worker.claimDue({ now: acceptedAt, leaseToken: `lease-a-${suffix}`, leaseExpiresAt }),
        worker.claimDue({ now: acceptedAt, leaseToken: `lease-b-${suffix}`, leaseExpiresAt }),
      ]);
      expect(competingClaims.filter(Boolean)).toHaveLength(1);
      expect(competingClaims.filter((job) => job === null)).toHaveLength(1);
      const claimed = competingClaims.find((job) => job !== null)!;
      const leaseToken = claimed.leaseToken!;
      expect(claimed).toMatchObject({ dispatchId, state: "processing", attempt: 1 });
      const expiredAt = new Date(Date.parse(leaseExpiresAt) + 1).toISOString();
      await expect(worker.markDelivered({ dispatchId, leaseToken,
        receipt: { providerMessageId: `stale-provider-message-${suffix}`, acceptedAt, channel: "supplier_portal" },
        processedAt: expiredAt })).rejects.toThrow("lease was lost");
      const replacementLease = `replacement-lease-${suffix}`;
      const reclaimed = await worker.claimDue({ now: expiredAt, leaseToken: replacementLease,
        leaseExpiresAt: new Date(Date.parse(expiredAt) + 60_000).toISOString() });
      expect(reclaimed).toMatchObject({ dispatchId, state: "processing", leaseToken: replacementLease, attempt: 2 });
      await expect(worker.markDelivered({ dispatchId, leaseToken: replacementLease,
        receipt: { providerMessageId: `provider-message-${suffix}`, acceptedAt: expiredAt, channel: "supplier_portal" },
        processedAt: new Date(Date.parse(expiredAt) + 1).toISOString() })).resolves.toMatchObject({
          state: "delivered", providerMessageId: `provider-message-${suffix}`,
        });
      const audit = await pool!.query<{ action: string }>(
        "SELECT action FROM buildverse_market_audit_events WHERE project_id=$1 AND resource_id=$2 ORDER BY occurred_at",
        [projectId, dispatchId]);
      expect(audit.rows.map((row) => row.action)).toEqual([
        "procurement.rfq.dispatch_queued", "procurement.rfq.delivered",
      ]);
    } finally {
      await pool!.query("DELETE FROM buildverse_market_audit_events WHERE project_id=$1", [projectId]);
      await pool!.query("DELETE FROM buildverse_procurement_dispatch_outbox WHERE dispatch_id IN ($1,$2)", [dispatchId, `dispatch-rollback-${suffix}`]);
      await pool!.query("DELETE FROM buildverse_procurement_requests WHERE id IN ($1,$2)", [rfqId, `rfq-rollback-${suffix}`]);
      await pool!.query("DELETE FROM buildverse_supplier_delivery_routes WHERE id=$1", [routeId]);
      await pool!.query("DELETE FROM buildverse_market_suppliers WHERE id=$1", [supplierId]);
      await pool!.query("DELETE FROM buildverse_project_memberships WHERE project_id=$1", [projectId]);
      await pool!.query("DELETE FROM buildverse_projects WHERE id=$1", [projectId]);
      await pool!.query("DELETE FROM buildverse_account_credentials WHERE user_id=$1", [ownerId]);
    }
  });

});
