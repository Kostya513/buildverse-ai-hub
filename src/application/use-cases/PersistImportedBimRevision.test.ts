// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimRevisionRepository, CommitBimRevisionInput } from "@/application/ports/BimRevisionRepository";
import type { ImportIfcModelResult } from "@/application/use-cases/ImportIfcModel";
import type { BimModelStatus } from "@/domain/bim/BimModel";
import { persistImportedBimRevision } from "./PersistImportedBimRevision";

const guid = "0A1_b2C3d4E5f6G7h8I9jK";
const element = {
  modelRevisionId: "revision-2", globalId: guid, ifcType: "IfcWall", name: "Wall", description: null,
  propertySets: [{ name: "Pset_WallCommon", properties: [{ name: "FireRating", value: "REI60" }] }],
  quantities: [{ name: "Length", value: 12, quantityType: "length", unit: "m" }],
  materialNames: ["Concrete"],
};
const imported: ImportIfcModelResult = {
  schema: "IFC4", headerSchema: "IFC4", importer: "web-ifc", importerVersion: "0.0.81",
  sourceChecksum: "a".repeat(64), elements: [element], validationIssues: [],
  spatialRootGlobalIds: [guid],
};
const setup = () => {
  let captured: CommitBimRevisionInput | undefined;
  const commitImportedRevision = vi.fn(async (input: CommitBimRevisionInput) => {
    captured = input;
    return { outcome: "created" as const, model: {
      id: input.modelId, ownerId: input.ownerId, projectId: input.projectId, title: "Building",
      sourceDocumentId: input.revision.sourceDocumentId, currentRevisionId: input.revision.id,
      status: (input.revision.status === "failed" ? "failed" : input.revision.status === "queued" || input.revision.status === "processing" ? "importing" : input.revision.status) as BimModelStatus,
      createdAt: input.revision.createdAt, updatedAt: input.revision.createdAt,
    }, revision: input.revision };
  });
  const revisions: BimRevisionRepository = {
    listModels: vi.fn(async () => []),
    commitImportedRevision,
    getRevision: vi.fn(async () => null),
  };
  return { revisions, commitImportedRevision, checksum: async () => "a".repeat(64), captured: () => captured };
};
const input = () => ({
  ownerId: "owner-1", projectId: "project-1", modelId: "model-1", revisionId: "revision-2",
  revisionNumber: 2, sourceDocumentId: "document-1", sourceDocumentRevisionId: "document-rev-2",
  fileName: "building.ifc", fileLastModified: 100, sourceBytes: new Uint8Array([1, 2, 3]),
  imported, expectedCurrentRevisionId: "revision-1", idempotencyKey: "import-request-2",
  createdAt: "2026-12-19T10:00:00.000Z",
});

describe("persistImportedBimRevision", () => {
  it("commits source, metadata, elements and geometry through one repository operation", async () => {
    const deps = setup();
    const result = await persistImportedBimRevision(input(), deps);
    expect(result.outcome).toBe("created");
    expect(deps.commitImportedRevision).toHaveBeenCalledOnce();
    expect(deps.captured()).toMatchObject({
      ownerId: "owner-1", projectId: "project-1", expectedCurrentRevisionId: "revision-1",
      idempotencyKey: "import-request-2",
      source: { fileName: "building.ifc", sizeBytes: 3, checksum: "a".repeat(64) },
      revision: { id: "revision-2", revisionNumber: 2, status: "ready", elementCount: 1 },
    });
    expect(deps.captured()?.elements[0].globalId).toBe(guid);
  });

  it("marks revisions with validation warnings as ready_with_warnings", async () => {
    const deps = setup();
    await persistImportedBimRevision({
      ...input(), imported: { ...imported, validationIssues: [{
        code: "MISSING_PROPERTY", severity: "warning", message: "Required property is missing",
      }] },
    }, deps);
    expect(deps.captured()?.revision.status).toBe("ready_with_warnings");
  });

  it("marks revisions with validation errors as failed, never ready", async () => {
    const deps = setup();
    await persistImportedBimRevision({
      ...input(), imported: { ...imported, validationIssues: [{
        code: "INVALID_SPATIAL_HIERARCHY", severity: "error", message: "Spatial hierarchy is invalid",
      }] },
    }, deps);
    expect(deps.captured()?.revision.status).toBe("failed");
  });

  it("isolates source bytes and nested parsed data from caller mutation", async () => {
    const deps = setup();
    const sourceBytes = new Uint8Array([8, 9]);
    const importedElements = [{ ...element, propertySets: element.propertySets.map((set) => ({
      ...set, properties: set.properties.map((property) => ({ ...property })),
    })) }];
    await persistImportedBimRevision({ ...input(), sourceBytes, imported: { ...imported, elements: importedElements } }, deps);
    sourceBytes.fill(0);
    importedElements[0].propertySets[0].properties[0].value = "CHANGED";
    expect(Array.from(deps.captured()!.source.bytes)).toEqual([8, 9]);
    expect(deps.captured()!.elements[0].propertySets[0].properties[0].value).toBe("REI60");
  });

  it("rejects incomplete identity and invalid source before repository access", async () => {
    const deps = setup();
    await expect(persistImportedBimRevision({ ...input(), ownerId: " " }, deps)).rejects.toThrow("Owner ID");
    await expect(persistImportedBimRevision({ ...input(), revisionNumber: 0 }, deps)).rejects.toThrow("positive integer");
    await expect(persistImportedBimRevision({ ...input(), sourceBytes: new Uint8Array() }, deps)).rejects.toThrow("source bytes");
    expect(deps.commitImportedRevision).not.toHaveBeenCalled();
  });

  it("rejects source bytes whose digest differs from the validated import", async () => {
    const deps = setup();
    deps.checksum = async () => "b".repeat(64);
    await expect(persistImportedBimRevision(input(), deps)).rejects.toThrow("do not match");
    expect(deps.commitImportedRevision).not.toHaveBeenCalled();
  });

  it("rejects elements associated with another revision", async () => {
    const deps = setup();
    await expect(persistImportedBimRevision({
      ...input(), imported: { ...imported, elements: [{ ...element, modelRevisionId: "wrong-revision" }] },
    }, deps)).rejects.toThrow("target BIM revision");
    expect(deps.commitImportedRevision).not.toHaveBeenCalled();
  });
});
