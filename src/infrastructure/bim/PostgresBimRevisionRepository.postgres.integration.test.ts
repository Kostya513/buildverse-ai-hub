// @vitest-environment node
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { createPostgresBimSqlPool } from "./createPostgresBimSqlPool";
import { PostgresBimRevisionRepository } from "./PostgresBimRevisionRepository";
import { IfcAPI } from "web-ifc";
import { fileURLToPath } from "node:url";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";
import { HttpBimRevisionRepository } from "@/infrastructure/http/HttpBimRevisionRepository";
import { createBimRevisionRequestHandler } from "@/infrastructure/server/bim/createBimRevisionRequestHandler";
import { importIfcModel } from "@/application/use-cases/ImportIfcModel";
import { verifyPersistedBimRevision } from "@/application/use-cases/VerifyPersistedBimRevision";

const databaseUrl = process.env.BUILDVERSE_TEST_DATABASE_URL;
const integrationDescribe = databaseUrl ? describe : describe.skip;

integrationDescribe("PostgresBimRevisionRepository against PostgreSQL", () => {
  const schema = `bv_bim_it_${randomUUID().replace(/-/g, "")}`;
  const admin = postgres(databaseUrl!, { max: 1 });
  const database = postgres(databaseUrl!, { max: 2, connection: { search_path: schema } });
  const digest = (bytes: Uint8Array) =>
    createHash("sha256").update(bytes).digest("hex");

  afterAll(async () => {
    try {
      await admin.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await database.end();
      await admin.end();
    }
  });

  it("persists and reopens IFC source, element index and geometry through the real driver", async () => {
    await admin.unsafe(`CREATE SCHEMA ${schema}`);
    const migration = readFileSync(
      new URL("../../../db/migrations/20261219_001_bim_revision_storage.sql", import.meta.url),
      "utf8",
    );
    const migrationConnection = await database.reserve();
    try {
      await migrationConnection.unsafe(`SET search_path TO ${schema}`);
      await migrationConnection.unsafe(migration);
    } finally {
      migrationConnection.release();
    }

    const pool = createPostgresBimSqlPool(database);
    const accessControl = {
      assertCanWrite: async () => undefined,
      assertCanRead: async () => undefined,
      assertCanWriteWithinTransaction: async () => undefined,
      assertCanReadWithinTransaction: async () => undefined,
    };
    const repository = new PostgresBimRevisionRepository({
      pool,
      accessControl,
      checksum: async (bytes) => digest(bytes),
    });

    const sourceBytes = new Uint8Array([0x49, 0x46, 0x43, 0x2d, 0x44, 0x41, 0x54, 0x41]);
    const sourceChecksum = digest(sourceBytes);
    const createdAt = "2026-12-19T10:00:00.000Z";
    const modelId = "integration-model";
    const revisionId = "integration-revision-1";
    const globalId = "0A1_b2C3d4E5f6G7h8I9jK";
    const geometry = [{
      key: `${revisionId}:${globalId}`,
      globalId,
      pieces: [{
        geometryExpressId: 7,
        geometryType: 0,
        vertexData: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        indexData: new Uint32Array([0, 1, 2]),
        transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
        color: { x: 0.4, y: 0.5, z: 0.6, w: 1 },
        hasColor: true,
      }],
    }];
    const input = {
      ownerId: "integration-owner",
      projectId: "integration-project",
      modelId,
      expectedCurrentRevisionId: null,
      idempotencyKey: "integration-import-1",
      source: {
        fileName: "integration.ifc",
        sizeBytes: sourceBytes.byteLength,
        lastModified: 1_797_686_400_000,
        checksum: sourceChecksum,
        bytes: sourceBytes,
      },
      revision: {
        id: revisionId,
        modelId,
        revisionNumber: 1,
        sourceDocumentId: "integration-document",
        sourceDocumentRevisionId: "integration-document-revision-1",
        sourceChecksum,
        ifcSchema: "IFC4",
        importer: "web-ifc",
        importerVersion: "0.0.81",
        status: "ready" as const,
        elementCount: 1,
        validationIssues: [],
        createdAt,
        completedAt: createdAt,
      },
      elements: [{
        modelRevisionId: revisionId,
        globalId,
        ifcType: "IfcWall",
        name: "Integration wall",
        description: null,
        propertySets: [{ name: "Pset_WallCommon", properties: [{ name: "IsExternal", value: true }] }],
        quantities: [],
        materialNames: ["Concrete"],
      }],
      geometryAssets: geometry,
    };

    const committed = await repository.commitImportedRevision(input);
    expect(committed.outcome).toBe("created");
    expect(committed.model.currentRevisionId).toBe(revisionId);

    const reopened = await repository.getRevision(
      input.ownerId, input.projectId, modelId, revisionId,
    );
    expect(reopened).not.toBeNull();
    expect(Array.from(reopened!.source.bytes)).toEqual(Array.from(sourceBytes));
    expect(reopened!.source.checksum).toBe(sourceChecksum);
    expect(reopened!.elements).toEqual(input.elements);
    expect(reopened!.geometryAssets[0].globalId).toBe(globalId);
    expect(Array.from(reopened!.geometryAssets[0].pieces[0].vertexData))
      .toEqual(Array.from(geometry[0].pieces[0].vertexData));
    expect(Array.from(reopened!.geometryAssets[0].pieces[0].indexData)).toEqual([0, 1, 2]);

    const replay = await repository.commitImportedRevision(input);
    expect(replay.outcome).toBe("replayed");
    expect(replay.revision.id).toBe(revisionId);

    await expect(repository.commitImportedRevision({
      ...input,
      source: { ...input.source, fileName: "different-name.ifc" },
    })).rejects.toThrow(/different BIM revision payload/);

    const concurrentRevision = (id: string, idempotencyKey: string) => ({
      ...input,
      expectedCurrentRevisionId: revisionId,
      idempotencyKey,
      revision: {
        ...input.revision,
        id,
        revisionNumber: 2,
        sourceDocumentRevisionId: `${id}-document-revision`,
        createdAt: "2026-12-19T10:01:00.000Z",
        completedAt: "2026-12-19T10:01:00.000Z",
      },
      elements: input.elements.map((element) => ({ ...element, modelRevisionId: id })),
      geometryAssets: geometry.map((asset) => ({
        ...asset,
        key: `${id}:${asset.globalId}`,
      })),
    });

    const concurrentResults = await Promise.allSettled([
      repository.commitImportedRevision(concurrentRevision("integration-revision-2a", "integration-import-2a")),
      repository.commitImportedRevision(concurrentRevision("integration-revision-2b", "integration-import-2b")),
    ]);
    expect(concurrentResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(concurrentResults.filter((result) => result.status === "rejected")).toHaveLength(1);

    const afterConcurrency = await repository.listModels(input.ownerId, input.projectId);
    expect(afterConcurrency).toHaveLength(1);
    const winningRevisionId = afterConcurrency[0].currentRevisionId;
    expect(["integration-revision-2a", "integration-revision-2b"]).toContain(winningRevisionId);

    const failedRevisionId = "integration-revision-failed";
    const failedResult = await repository.commitImportedRevision({
      ...input,
      expectedCurrentRevisionId: winningRevisionId,
      idempotencyKey: "integration-import-failed",
      revision: {
        ...input.revision,
        id: failedRevisionId,
        revisionNumber: 3,
        sourceDocumentRevisionId: "integration-document-revision-failed",
        status: "failed",
        createdAt: "2026-12-19T10:02:00.000Z",
        completedAt: "2026-12-19T10:02:00.000Z",
      },
      elements: input.elements.map((element) => ({
        ...element,
        modelRevisionId: failedRevisionId,
      })),
      geometryAssets: geometry.map((asset) => ({
        ...asset,
        key: `${failedRevisionId}:${asset.globalId}`,
      })),
    });
    expect(failedResult.revision.id).toBe(failedRevisionId);
    const afterFailedRevision = await repository.listModels(input.ownerId, input.projectId);
    expect(afterFailedRevision[0].currentRevisionId).toBe(winningRevisionId);

    // Force a late transaction failure after revision/model/idempotency writes.
    // The failed transaction must leave no partial revision or current pointer.
    await admin.unsafe(`
      CREATE FUNCTION ${schema}.reject_bim_audit_insert()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'integration audit failure';
      END;
      $$;
      CREATE TRIGGER reject_bim_audit_insert
      BEFORE INSERT ON ${schema}.bim_audit_events
      FOR EACH ROW EXECUTE FUNCTION ${schema}.reject_bim_audit_insert();
    `);
    const rollbackRevisionId = "integration-revision-rollback";
    const rollbackInput = {
      ...input,
      expectedCurrentRevisionId: winningRevisionId,
      idempotencyKey: "integration-import-rollback",
      revision: {
        ...input.revision,
        id: rollbackRevisionId,
        revisionNumber: 4,
        sourceDocumentRevisionId: "integration-document-revision-rollback",
        createdAt: "2026-12-19T10:03:00.000Z",
        completedAt: "2026-12-19T10:03:00.000Z",
      },
      elements: input.elements.map((element) => ({
        ...element,
        modelRevisionId: rollbackRevisionId,
      })),
      geometryAssets: geometry.map((asset) => ({
        ...asset,
        key: `${rollbackRevisionId}:${asset.globalId}`,
      })),
    };
    try {
      await expect(repository.commitImportedRevision(rollbackInput))
        .rejects.toThrow(/integration audit failure/);
    } finally {
      await admin.unsafe(`
        DROP TRIGGER IF EXISTS reject_bim_audit_insert ON ${schema}.bim_audit_events;
        DROP FUNCTION IF EXISTS ${schema}.reject_bim_audit_insert();
      `);
    }
    const afterRollback = await repository.listModels(input.ownerId, input.projectId);
    expect(afterRollback[0].currentRevisionId).toBe(winningRevisionId);
    await expect(repository.getRevision(
      input.ownerId, input.projectId, modelId, rollbackRevisionId,
    )).resolves.toBeNull();

    // A successful retry with the same idempotency key proves that the failed
    // transaction did not leave its idempotency record behind.
    const retried = await repository.commitImportedRevision(rollbackInput);
    expect(retried.outcome).toBe("created");
    expect(retried.revision.id).toBe(rollbackRevisionId);
    const afterRetry = await repository.listModels(input.ownerId, input.projectId);
    expect(afterRetry[0].currentRevisionId).toBe(rollbackRevisionId);

    // Exercise the complete HTTP -> authenticated handler -> real PostgreSQL ->
    // HTTP read-back path using a real IFC file and independent server parser.
    const realIfcBytes = new Uint8Array(readFileSync(
      new URL("./fixtures/ifc2x3-block.ifc", import.meta.url),
    ));
    const wasmDirectory = fileURLToPath(new URL("../../../node_modules/web-ifc/", import.meta.url));
    const createRealParser = () => new WebIfcParserAdapter({
      api: new IfcAPI() as unknown as WebIfcApi,
      wasmPath: wasmDirectory,
    });
    const clientParser = createRealParser();
    const serverParser = createRealParser();
    const imported = await importIfcModel({
      bytes: realIfcBytes,
      modelRevisionId: "http-e2e-revision",
      includeGeometry: true,
    }, { parser: clientParser, checksum: async (bytes) => digest(bytes) });
    const e2eModelId = "http-e2e-model";
    const e2eRevisionId = "http-e2e-revision";
    const e2eProjectId = "http-e2e-project";
    const e2eOwnerId = "http-e2e-owner";
    const e2eCreatedAt = "2026-12-19T10:10:00.000Z";
    const e2eHandler = createBimRevisionRequestHandler({
      authenticator: {
        authenticate: async () => ({ ownerId: e2eOwnerId }),
      },
      revisions: repository,
      parser: serverParser,
      checksum: async (bytes) => digest(bytes),
      now: () => e2eCreatedAt,
    });
    const e2eFetcher: typeof fetch = async (input, init) => {
      const requestUrl = new URL(String(input), "https://buildverse.test");
      return e2eHandler(new Request(requestUrl, init));
    };
    const httpRepository = new HttpBimRevisionRepository({
      fetcher: e2eFetcher,
      csrfToken: () => "integration-csrf-token",
    });
    const e2eChecksum = digest(realIfcBytes);
    const e2eRevision = {
      id: e2eRevisionId,
      modelId: e2eModelId,
      revisionNumber: 1,
      sourceDocumentId: "http-e2e-document",
      sourceDocumentRevisionId: "http-e2e-document-revision",
      sourceChecksum: e2eChecksum,
      ifcSchema: imported.headerSchema,
      importer: imported.importer,
      importerVersion: imported.importerVersion,
      status: imported.validationIssues.some((issue) => issue.severity === "error")
        ? "failed" as const
        : imported.validationIssues.some((issue) => issue.severity === "warning")
          ? "ready_with_warnings" as const
          : "ready" as const,
      elementCount: imported.elements.length,
      validationIssues: imported.validationIssues,
      createdAt: e2eCreatedAt,
      completedAt: e2eCreatedAt,
    };
    const e2eInput = {
      ownerId: e2eOwnerId,
      projectId: e2eProjectId,
      modelId: e2eModelId,
      expectedCurrentRevisionId: null,
      idempotencyKey: "http-e2e-ifc-upload-1",
      source: {
        fileName: "ifc2x3-block.ifc",
        sizeBytes: realIfcBytes.byteLength,
        lastModified: 1_797_686_400_000,
        checksum: e2eChecksum,
        bytes: realIfcBytes,
      },
      revision: e2eRevision,
      elements: imported.elements,
      geometryAssets: imported.geometryAssets ?? [],
    };
    const e2eCommit = await httpRepository.commitImportedRevision(e2eInput);
    expect(e2eCommit.outcome).toBe("created");
    expect(e2eCommit.model.currentRevisionId).toBe(e2eRevisionId);
    const e2eReopened = await httpRepository.getRevision(
      e2eOwnerId, e2eProjectId, e2eModelId, e2eRevisionId,
    );
    expect(e2eReopened).not.toBeNull();
    await verifyPersistedBimRevision({
      expectedModelId: e2eModelId,
      expectedRevisionId: e2eRevisionId,
      expectedChecksum: e2eChecksum,
      expectedSourceBytes: realIfcBytes,
      expectedElements: imported.elements,
      expectedGeometryAssets: imported.geometryAssets ?? [],
      ...e2eReopened!,
    }, async (bytes) => digest(bytes));
    expect(e2eReopened!.elements.some((element) =>
      element.globalId === "0000000000000000000001"
    )).toBe(true);
    expect(e2eReopened!.geometryAssets.length).toBeGreaterThan(0);

    // Repeating the same HTTP save must be idempotent and must not create
    // another revision or alter the current-revision pointer.
    const replayedHttpCommit = await httpRepository.commitImportedRevision(e2eInput);
    expect(replayedHttpCommit.outcome).toBe("replayed");
    expect(replayedHttpCommit.revision.id).toBe(e2eRevisionId);

    // A competing write based on a stale current revision must be rejected
    // by the repository transaction and surfaced as HTTP 409.
    const conflictingHttpCommit = await httpRepository.commitImportedRevision({
      ...e2eInput,
      revision: {
        ...e2eRevision,
        id: "http-e2e-conflicting-revision",
        revisionNumber: 2,
        sourceDocumentRevisionId: "http-e2e-conflicting-document-revision",
      },
      idempotencyKey: "http-e2e-ifc-conflict",
    }).then(
      () => { throw new Error("Expected stale HTTP BIM revision to be rejected"); },
      (error: unknown) => error,
    );
    expect(conflictingHttpCommit).toMatchObject({
      name: "BimRevisionApiError",
      status: 409,
      code: "BIM_REVISION_CONFLICT",
    });

    // A valid next revision advances the model pointer while retaining the
    // original immutable revision and its source/geometry payload.
    const secondRevisionId = "http-e2e-revision-2";
    const secondRevision = {
      ...e2eRevision,
      id: secondRevisionId,
      revisionNumber: 2,
      sourceDocumentRevisionId: "http-e2e-document-revision-2",
      createdAt: "2026-12-19T10:11:00.000Z",
      completedAt: "2026-12-19T10:11:00.000Z",
    };
    const secondRevisionInput = {
      ...e2eInput,
      expectedCurrentRevisionId: e2eRevisionId,
      idempotencyKey: "http-e2e-ifc-upload-2",
      revision: secondRevision,
      elements: imported.elements.map((element) => ({
        ...element,
        modelRevisionId: secondRevisionId,
        geometryAssetKey: element.geometryAssetKey
          ? `${secondRevisionId}:${element.globalId}`
          : undefined,
      })),
      geometryAssets: (imported.geometryAssets ?? []).map((asset) => ({
        ...asset,
        key: `${secondRevisionId}:${asset.globalId}`,
      })),
    };
    const secondHttpCommit = await httpRepository.commitImportedRevision(secondRevisionInput);
    expect(secondHttpCommit.outcome).toBe("created");
    expect(secondHttpCommit.model.currentRevisionId).toBe(secondRevisionId);

    const reopenedSecondRevision = await httpRepository.getRevision(
      e2eOwnerId, e2eProjectId, e2eModelId, secondRevisionId,
    );
    expect(reopenedSecondRevision).not.toBeNull();
    await verifyPersistedBimRevision({
      expectedModelId: e2eModelId,
      expectedRevisionId: secondRevisionId,
      expectedChecksum: e2eChecksum,
      expectedSourceBytes: realIfcBytes,
      expectedElements: secondRevisionInput.elements,
      expectedGeometryAssets: secondRevisionInput.geometryAssets,
      ...reopenedSecondRevision!,
    }, async (bytes) => digest(bytes));

    const finalHttpModels = await httpRepository.listModels(e2eOwnerId, e2eProjectId);
    expect(finalHttpModels).toHaveLength(1);
    expect(finalHttpModels[0].currentRevisionId).toBe(secondRevisionId);
    const originalHttpRevision = await httpRepository.getRevision(
      e2eOwnerId, e2eProjectId, e2eModelId, e2eRevisionId,
    );
    expect(originalHttpRevision?.revision.id).toBe(e2eRevisionId);
    expect(originalHttpRevision?.source.checksum).toBe(e2eChecksum);
  });
});
