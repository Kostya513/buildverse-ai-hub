// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimRevisionRepository, CommitBimRevisionInput } from "@/application/ports/BimRevisionRepository";
import type { BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import { createBimRevisionRequestHandler } from "./createBimRevisionRequestHandler";

const sourceText = "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC2X3'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;";
const sourceBytes = new TextEncoder().encode(sourceText);
const element = {
  modelRevisionId: "revision-1",
  globalId: "0A1_b2C3d4E5f6G7h8I9jK",
  ifcType: "IfcWall",
  name: "Wall",
  description: null,
  propertySets: [],
  quantities: [],
  materialNames: [],
};
const revision: BimModelRevision = {
  id: "revision-1", modelId: "model-1", revisionNumber: 1,
  sourceDocumentId: "document-1", sourceDocumentRevisionId: "document-rev-1",
  sourceChecksum: "a".repeat(64), ifcSchema: "IFC2X3", importer: "web-ifc",
  importerVersion: "0.0.81", status: "ready", elementCount: 1,
  validationIssues: [], createdAt: "2026-12-19T10:00:00.000Z",
  completedAt: "2026-12-19T10:00:00.000Z",
};
const model: BimModel = {
  id: "model-1", ownerId: "session-owner", projectId: "project-1",
  title: "building.ifc", sourceDocumentId: "document-1",
  currentRevisionId: "revision-1", status: "ready",
  createdAt: revision.createdAt, updatedAt: revision.createdAt,
};
const createHarness = (authenticated = true) => {
  const parser: IfcParser = {
    parse: vi.fn(async () => ({
      schema: "IFC2X3", importer: "web-ifc", importerVersion: "0.0.81",
      elements: [element], validationIssues: [], spatialRootGlobalIds: [],
      geometryAssets: [],
    })),
  };
  const commitImportedRevision = vi.fn(async (input: CommitBimRevisionInput) => ({
    outcome: "created" as const,
    model: { ...model, ownerId: input.ownerId, projectId: input.projectId },
    revision: input.revision,
  }));
  const stored = {
    model,
    revision,
    source: {
      fileName: "building.ifc", sizeBytes: sourceBytes.byteLength,
      lastModified: 100, checksum: "a".repeat(64), bytes: sourceBytes,
    },
    elements: [element],
    geometryAssets: [],
  };
  const revisions: BimRevisionRepository = {
    listModels: vi.fn(async () => [model]),
    commitImportedRevision,
    getRevision: vi.fn(async () => stored),
  };
  const authenticator = {
    authenticate: vi.fn(async () => authenticated ? { ownerId: "session-owner" } : null),
  };
  const handler = createBimRevisionRequestHandler({
    authenticator, revisions, parser,
    checksum: async () => "a".repeat(64),
    now: () => "2026-12-19T10:00:00.000Z",
  });
  return { handler, parser, revisions, authenticator, commitImportedRevision };
};

const createUploadRequest = () => {
  const form = new FormData();
  form.set("metadata", JSON.stringify({
    projectId: "project-1", revisionId: "revision-1", revisionNumber: 1,
    sourceDocumentId: "document-1", sourceDocumentRevisionId: "document-rev-1",
    expectedCurrentRevisionId: null, fileName: "building.ifc",
    fileLastModified: 100, createdAt: revision.createdAt,
  }));
  form.set("sourceFile", new Blob([sourceBytes], { type: "application/x-step" }), "building.ifc");
  return new Request("https://buildverse.test/api/v1/bim/models/model-1/revisions", {
    method: "POST",
    headers: { "Idempotency-Key": "ifc-upload-1" },
    body: form,
  });
};

describe("BIM revision request handler", () => {
  it("rejects unauthenticated writes before reading or persisting an upload", async () => {
    const deps = createHarness(false);
    const response = await deps.handler(createUploadRequest());
    expect(response.status).toBe(401);
    expect(deps.commitImportedRevision).not.toHaveBeenCalled();
  });

  it("derives owner scope from the verified session and reparses the original IFC on the server", async () => {
    const deps = createHarness();
    const response = await deps.handler(createUploadRequest());
    expect(response.status).toBe(201);
    expect(deps.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
    expect(deps.parser.parse).toHaveBeenCalledOnce();
    expect(deps.commitImportedRevision).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: "session-owner",
      projectId: "project-1",
      modelId: "model-1",
      revision: expect.objectContaining({ status: "ready", importer: "web-ifc" }),
      source: expect.objectContaining({ fileName: "building.ifc", sizeBytes: sourceBytes.byteLength }),
    }));
  });

  it("lists only server-authorized BIM models for the authenticated project", async () => {
    const deps = createHarness();
    const response = await deps.handler(new Request(
      "https://buildverse.test/api/v1/bim/models?projectId=project-1",
    ));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ models: [model] });
    expect(deps.revisions.listModels).toHaveBeenCalledWith("session-owner", "project-1");
    expect(deps.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "read");
  });

  it("serves revision details and original IFC bytes only after read authentication", async () => {
    const deps = createHarness();
    const details = await deps.handler(new Request(
      "https://buildverse.test/api/v1/bim/models/model-1/revisions/revision-1?projectId=project-1",
    ));
    expect(details.status).toBe(200);
    const payload = await details.json() as { source: { sizeBytes: number }; elements: unknown[] };
    expect(payload.source.sizeBytes).toBe(sourceBytes.byteLength);
    expect(payload.elements).toHaveLength(1);

    const source = await deps.handler(new Request(
      "https://buildverse.test/api/v1/bim/models/model-1/revisions/revision-1/source?projectId=project-1",
    ));
    expect(source.status).toBe(200);
    expect(new Uint8Array(await source.arrayBuffer())).toEqual(sourceBytes);
    expect(deps.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "read");
  });
});
