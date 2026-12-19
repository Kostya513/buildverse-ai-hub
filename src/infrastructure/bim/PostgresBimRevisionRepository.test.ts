// @vitest-environment node
import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import type { BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { BimSqlClient, BimSqlPool } from "./PostgresBimRevisionRepository";
import { PostgresBimRevisionRepository } from "./PostgresBimRevisionRepository";

const checksum = "a".repeat(64);
const revision: BimModelRevision = {
  id: "revision-2",
  modelId: "model-1",
  revisionNumber: 2,
  sourceDocumentId: "document-1",
  sourceDocumentRevisionId: "document-rev-2",
  sourceChecksum: checksum,
  ifcSchema: "IFC2X3",
  importer: "web-ifc",
  importerVersion: "0.0.81",
  status: "ready",
  elementCount: 1,
  validationIssues: [],
  createdAt: "2026-12-19T10:00:00.000Z",
  completedAt: "2026-12-19T10:00:00.000Z",
};
const model: BimModel = {
  id: "model-1",
  ownerId: "owner-1",
  projectId: "project-1",
  title: "building.ifc",
  sourceDocumentId: "document-1",
  currentRevisionId: "revision-2",
  status: "ready",
  createdAt: revision.createdAt,
  updatedAt: revision.createdAt,
};
const geometry = [{
  key: "revision-2:0A1_b2C3d4E5f6G7h8I9jK",
  globalId: "0A1_b2C3d4E5f6G7h8I9jK",
  pieces: [{
    geometryExpressId: 10,
    geometryType: 0,
    vertexData: new Float32Array([0, 0, 0, 0, 1, 0]),
    indexData: new Uint32Array([0, 1, 2]),
    transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    color: { x: 0.5, y: 0.6, z: 0.7, w: 1 },
    hasColor: true,
  }],
}];
const input = () => ({
  ownerId: "owner-1",
  projectId: "project-1",
  modelId: "model-1",
  expectedCurrentRevisionId: null,
  idempotencyKey: "import-2",
  source: {
    fileName: "building.ifc",
    sizeBytes: 3,
    lastModified: 100,
    checksum,
    bytes: new Uint8Array([1, 2, 3]),
  },
  revision: { ...revision, revisionNumber: 1 },
  elements: [{
    modelRevisionId: "revision-2",
    globalId: "0A1_b2C3d4E5f6G7h8I9jK",
    ifcType: "IfcWall",
    name: "Wall",
    description: null,
    propertySets: [],
    quantities: [],
    materialNames: [],
  }],
  geometryAssets: geometry,
});
const modelRow = () => ({
  id: model.id, owner_id: model.ownerId, project_id: model.projectId, title: model.title,
  source_document_id: model.sourceDocumentId, current_revision_id: model.currentRevisionId,
  status: model.status, created_at: model.createdAt, updated_at: model.updatedAt,
});
const revisionRow = () => ({
  revision_json: revision,
  elements_json: input().elements,
  geometry_assets_json: [{
    key: geometry[0].key,
    globalId: geometry[0].globalId,
    pieces: [{
      geometryExpressId: 10, geometryType: 0,
      vertexByteOffset: 0, vertexByteLength: 24,
      indexByteOffset: 24, indexByteLength: 12,
      transform: geometry[0].pieces[0].transform,
      color: geometry[0].pieces[0].color, hasColor: true,
    }],
  }],
  geometry_buffers: Buffer.concat([
    Buffer.from(geometry[0].pieces[0].vertexData.buffer),
    Buffer.from(geometry[0].pieces[0].indexData.buffer),
  ]),
  source_bytes: Buffer.from([1, 2, 3]),
  source_file_name: "building.ifc",
  source_file_size: 3,
  source_file_last_modified: 100,
});

const setup = (options: { existingModel?: boolean; replayFingerprint?: string } = {}) => {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const query = vi.fn(async (sql: string, values?: readonly unknown[]) => {
    calls.push({ sql, values });
    if (sql.includes("FROM bim_revision_idempotency")) {
      return { rows: options.replayFingerprint ? [{
        request_fingerprint: options.replayFingerprint, model_id: "model-1", revision_id: "revision-2",
      }] : [], rowCount: options.replayFingerprint ? 1 : 0 };
    }
    if (sql.includes("FROM bim_models") && sql.includes("FOR UPDATE")) {
      return { rows: options.existingModel ? [modelRow()] : [], rowCount: options.existingModel ? 1 : 0 };
    }
    if (sql.includes("MAX(revision_number)")) {
      return { rows: [{ latest_revision: options.existingModel ? 1 : 0 }], rowCount: 1 };
    }
    if (sql.includes("FROM bim_models")) return { rows: [modelRow()], rowCount: 1 };
    if (sql.includes("FROM bim_model_revisions")) return { rows: [revisionRow()], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
  const client = { query, release: vi.fn() } as unknown as BimSqlClient;
  const pool = { connect: vi.fn(async () => client) } as BimSqlPool;
  const accessControl = {
    assertCanWrite: vi.fn(async () => undefined),
    assertCanRead: vi.fn(async () => undefined),
    assertCanWriteWithinTransaction: vi.fn(async () => undefined),
    assertCanReadWithinTransaction: vi.fn(async () => undefined),
  };
  const repository = new PostgresBimRevisionRepository({
    pool,
    accessControl,
    checksum: async () => checksum,
  });
  return { repository, pool, accessControl, calls, query };
};

describe("PostgresBimRevisionRepository", () => {
  it("lists persisted project models only after server-side read authorization", async () => {
    const deps = setup();
    const models = await deps.repository.listModels("owner-1", "project-1");
    expect(models).toEqual([model]);
    expect(deps.accessControl.assertCanReadWithinTransaction).toHaveBeenCalledWith(
      expect.anything(), "owner-1", "project-1", "model-1",
    );
    expect(deps.calls.find((call) => call.sql.includes("FROM bim_models"))?.sql)
      .toContain("WHERE owner_id = $1 AND project_id = $2");
    expect(deps.pool.connect).toHaveBeenCalledOnce();
  });

  it("does not expose project models when the actor lacks read permission", async () => {
    const deps = setup();
    deps.accessControl.assertCanReadWithinTransaction.mockRejectedValue(new Error("Forbidden"));
    await expect(deps.repository.listModels("owner-1", "project-1")).resolves.toEqual([]);
  });

  it("commits source, revision, element index and geometry in one SQL transaction", async () => {
    const deps = setup();
    const result = await deps.repository.commitImportedRevision(input());
    expect(result.outcome).toBe("created");
    expect(deps.calls[0].sql).toBe("BEGIN");
    expect(deps.calls.some((call) => call.sql === "COMMIT")).toBe(true);
    expect(deps.calls.some((call) => call.sql === "ROLLBACK")).toBe(false);
    const revisionInsert = deps.calls.find((call) => call.sql.includes("INSERT INTO bim_model_revisions"));
    expect(revisionInsert).toBeDefined();
    expect(Buffer.isBuffer(revisionInsert?.values?.[5])).toBe(true);
    expect(Buffer.isBuffer(revisionInsert?.values?.[12])).toBe(true);
    expect(deps.accessControl.assertCanWriteWithinTransaction).toHaveBeenCalledWith(
      expect.anything(), "owner-1", "project-1", "model-1",
    );
  });

  it("rejects a reused idempotency key with a different payload and rolls back", async () => {
    const deps = setup({ replayFingerprint: "b".repeat(64) });
    await expect(deps.repository.commitImportedRevision(input())).rejects.toThrow("different BIM revision payload");
    expect(deps.calls.some((call) => call.sql === "ROLLBACK")).toBe(true);
    expect(deps.calls.some((call) => call.sql === "COMMIT")).toBe(false);
  });

  it("does not replace a usable current revision when a failed import is committed", async () => {
    const deps = setup({ existingModel: true });
    const failedInput = {
      ...input(),
      revision: { ...revision, status: "failed" as const, revisionNumber: 2 },
      expectedCurrentRevisionId: "revision-2",
    };
    await deps.repository.commitImportedRevision(failedInput);
    const update = deps.calls.find((call) => call.sql.includes("UPDATE bim_models"));
    expect(update?.values?.[3]).toBe(false);
    expect(update?.values?.[4]).toBe("revision-2");
    expect(update?.values?.[5]).toBe("failed");
  });

  it("restores original IFC bytes and typed geometry arrays on retrieval", async () => {
    const deps = setup();
    const result = await deps.repository.getRevision("owner-1", "project-1", "model-1", "revision-2");
    expect(result?.source.fileName).toBe("building.ifc");
    expect(Array.from(result!.source.bytes)).toEqual([1, 2, 3]);
    expect(result?.geometryAssets[0].pieces[0].vertexData).toBeInstanceOf(Float32Array);
    expect(Array.from(result!.geometryAssets[0].pieces[0].indexData)).toEqual([0, 1, 2]);
    expect(deps.accessControl.assertCanReadWithinTransaction).toHaveBeenCalledWith(
      expect.anything(), "owner-1", "project-1", "model-1",
    );
  });

  it("fails closed when the caller has no project write permission", async () => {
    const deps = setup();
    deps.accessControl.assertCanWriteWithinTransaction.mockRejectedValue(new Error("Forbidden"));
    await expect(deps.repository.commitImportedRevision(input())).rejects.toThrow("Forbidden");
    expect(deps.calls.some((call) => call.sql === "BEGIN")).toBe(true);
    expect(deps.calls.some((call) => call.sql === "ROLLBACK")).toBe(true);
    expect(deps.calls.some((call) => call.sql === "COMMIT")).toBe(false);
  });
});
