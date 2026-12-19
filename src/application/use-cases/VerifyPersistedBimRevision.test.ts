import { describe, expect, it, vi } from "vitest";
import type { BimElement, BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import { verifyPersistedBimRevision } from "./VerifyPersistedBimRevision";

const bytes = new Uint8Array([1, 2, 3, 4]);
const checksumValue = "a".repeat(64);
const element: BimElement = {
  modelRevisionId: "revision-1", globalId: "0A1_b2C3d4E5f6G7h8I9jK",
  ifcType: "IfcWall", name: "Wall", description: null,
  propertySets: [{ name: "Pset_WallCommon", properties: [{ name: "FireRating", value: "2h" }] }],
  quantities: [{ name: "NetVolume", value: 2.5, quantityType: "volume", unit: "m3" }],
  materialNames: ["Concrete"], geometryAssetKey: "wall-geometry",
};
const geometry: IfcGeometryAsset = {
  key: "wall-geometry", globalId: element.globalId,
  pieces: [{
    geometryExpressId: 12, geometryType: 0,
    vertexData: new Float32Array([0, 0, 0, 1, 0, 0]),
    indexData: new Uint32Array([0, 1, 0]),
    transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    color: { x: 0.5, y: 0.5, z: 0.5, w: 1 }, hasColor: true,
  }],
};
const model: BimModel = {
  id: "model-1", ownerId: "user-1", projectId: "project-1", title: "building.ifc",
  sourceDocumentId: "doc-1", currentRevisionId: "revision-1", status: "ready",
  createdAt: "2026-12-19T10:00:00.000Z", updatedAt: "2026-12-19T10:00:00.000Z",
};
const revision: BimModelRevision = {
  id: "revision-1", modelId: "model-1", revisionNumber: 1,
  sourceDocumentId: "doc-1", sourceDocumentRevisionId: "doc-rev-1",
  sourceChecksum: checksumValue, ifcSchema: "IFC4", importer: "web-ifc",
  importerVersion: "0.0.81", status: "ready", elementCount: 1,
  validationIssues: [], createdAt: model.createdAt, completedAt: model.createdAt,
};
const createInput = () => ({
  expectedModelId: "model-1", expectedRevisionId: "revision-1",
  expectedChecksum: checksumValue, expectedSourceBytes: bytes.slice(),
  expectedElements: [element], expectedGeometryAssets: [geometry],
  model, revision, source: {
    fileName: "building.ifc", sizeBytes: bytes.byteLength, lastModified: 1,
    checksum: checksumValue, bytes: bytes.slice(),
  },
  elements: [{ ...element, propertySets: [{ ...element.propertySets[0], properties: [...element.propertySets[0].properties] }] }],
  geometryAssets: [{
    ...geometry, pieces: [{
      ...geometry.pieces[0], vertexData: geometry.pieces[0].vertexData.slice(),
      indexData: geometry.pieces[0].indexData.slice(),
    }],
  }],
});
const checksum = vi.fn(async () => checksumValue);

describe("verifyPersistedBimRevision", () => {
  it("verifies source bytes, revision pointer, IFC element data and rehydrated geometry", async () => {
    await expect(verifyPersistedBimRevision(createInput(), checksum)).resolves.toBeUndefined();
    expect(checksum).toHaveBeenCalledOnce();
  });

  it("rejects altered source bytes even when metadata claims the expected checksum", async () => {
    const input = createInput();
    input.source.bytes[0] = 9;
    await expect(verifyPersistedBimRevision(input, checksum)).rejects.toThrow("source bytes differ");
  });

  it("rejects altered IFC properties and geometry buffers", async () => {
    const badElement = createInput();
    badElement.elements[0].name = "Changed wall";
    await expect(verifyPersistedBimRevision(badElement, checksum)).rejects.toThrow("element identities or IFC properties");
    const badGeometry = createInput();
    badGeometry.geometryAssets[0].pieces[0].vertexData[0] = 99;
    await expect(verifyPersistedBimRevision(badGeometry, checksum)).rejects.toThrow("geometry differs");
  });

  it("rejects a stale current-revision pointer", async () => {
    const input = createInput();
    input.model.currentRevisionId = "revision-old";
    await expect(verifyPersistedBimRevision(input, checksum)).rejects.toThrow("identity or current revision pointer");
  });
});
