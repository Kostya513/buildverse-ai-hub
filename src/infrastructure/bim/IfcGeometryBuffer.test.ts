// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { IfcGeometryAsset, IfcGeometryPiece } from "@/application/ports/IfcParser";
import { createIfcAssetGeometries, createIfcBufferGeometry, disposeIfcGeometries } from "./IfcGeometryBuffer";

const piece = (overrides: Partial<IfcGeometryPiece> = {}): IfcGeometryPiece => ({
  geometryExpressId: 42,
  geometryType: 1,
  // position xyz followed by normal xyz
  vertexData: new Float32Array([
    0, 0, 0, 0, 0, 1,
    1, 0, 0, 0, 0, 1,
    0, 1, 0, 0, 0, 1,
  ]),
  indexData: new Uint32Array([0, 1, 2]),
  transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1],
  color: { x: 0.2, y: 0.3, z: 0.4, w: 1 },
  hasColor: true,
  ...overrides,
});

const asset: IfcGeometryAsset = {
  key: "revision-1:0A1_b2C3d4E5f6G7h8I9jK",
  globalId: "0A1_b2C3d4E5f6G7h8I9jK",
  pieces: [piece()],
};

describe("IFC geometry buffer conversion", () => {
  it("splits interleaved positions/normals, applies placement and preserves IFC identity", () => {
    const geometry = createIfcBufferGeometry(piece(), asset);
    expect(Array.from(geometry.getAttribute("position").array)).toEqual([
      5, 6, 7, 6, 6, 7, 5, 7, 7,
    ]);
    expect(Array.from(geometry.getAttribute("normal").array)).toEqual([
      0, 0, 1, 0, 0, 1, 0, 0, 1,
    ]);
    expect(Array.from(geometry.index!.array)).toEqual([0, 1, 2]);
    expect(geometry.userData.ifc).toMatchObject({
      globalId: asset.globalId,
      assetKey: asset.key,
      geometryExpressId: 42,
      geometryType: 1,
      color: { r: 0.2, g: 0.3, b: 0.4, a: 1 },
    });
    expect(geometry.boundingBox).not.toBeNull();
    geometry.dispose();
  });

  it("creates independently disposable geometries for every placed piece", () => {
    const geometries = createIfcAssetGeometries({ ...asset, pieces: [piece(), piece({ geometryExpressId: 43 })] });
    expect(geometries).toHaveLength(2);
    expect(geometries.map((geometry) => geometry.userData.ifc.geometryExpressId)).toEqual([42, 43]);
    disposeIfcGeometries(geometries);
  });

  it("rejects malformed buffers, indices and transforms", () => {
    expect(() => createIfcBufferGeometry(piece({ vertexData: new Float32Array([1, 2, 3]) }), asset))
      .toThrow("position/normal");
    expect(() => createIfcBufferGeometry(piece({ indexData: new Uint32Array([0, 1]) }), asset))
      .toThrow("complete triangles");
    expect(() => createIfcBufferGeometry(piece({ indexData: new Uint32Array([0, 1, 9]) }), asset))
      .toThrow("missing vertex");
    expect(() => createIfcBufferGeometry(piece({ transform: [1, 2] }), asset))
      .toThrow("4x4 matrix");
  });
});
