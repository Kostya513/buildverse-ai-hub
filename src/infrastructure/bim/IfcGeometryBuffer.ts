import { BufferGeometry, Float32BufferAttribute, Matrix4, Uint32BufferAttribute } from "three";
import type { IfcGeometryAsset, IfcGeometryPiece } from "@/application/ports/IfcParser";

export interface IfcGeometryRenderMetadata {
  globalId: string;
  assetKey: string;
  geometryExpressId: number;
  geometryType: number;
  color: { r: number; g: number; b: number; a: number } | null;
}

/**
 * Converts one owned web-ifc mesh piece into a Three.js geometry.
 * web-ifc vertex buffers are interleaved as position(xyz) + normal(xyz);
 * the instance placement is a column-major 4x4 matrix.
 */
export const createIfcBufferGeometry = (
  piece: IfcGeometryPiece,
  asset: Pick<IfcGeometryAsset, "key" | "globalId">,
): BufferGeometry => {
  if (!asset.key.trim() || !asset.globalId.trim()) {
    throw new Error("IFC geometry asset identity is incomplete");
  }
  if (piece.vertexData.length === 0 || piece.vertexData.length % 6 !== 0) {
    throw new Error("IFC geometry vertex buffer must contain position/normal tuples");
  }
  if (piece.indexData.length === 0 || piece.indexData.length % 3 !== 0) {
    throw new Error("IFC geometry index buffer must contain complete triangles");
  }
  if (piece.transform.length !== 16 || piece.transform.some((value) => !Number.isFinite(value))) {
    throw new Error("IFC geometry placement transform must be a finite 4x4 matrix");
  }

  const vertexCount = piece.vertexData.length / 6;
  if (piece.indexData.some((index) => index >= vertexCount)) {
    throw new Error("IFC geometry index references a missing vertex");
  }

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  for (let source = 0, target = 0; source < piece.vertexData.length; source += 6, target += 3) {
    positions[target] = piece.vertexData[source];
    positions[target + 1] = piece.vertexData[source + 1];
    positions[target + 2] = piece.vertexData[source + 2];
    normals[target] = piece.vertexData[source + 3];
    normals[target + 1] = piece.vertexData[source + 4];
    normals[target + 2] = piece.vertexData[source + 5];
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setIndex(new Uint32BufferAttribute(new Uint32Array(piece.indexData), 1));
  geometry.applyMatrix4(new Matrix4().fromArray(piece.transform));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const metadata: IfcGeometryRenderMetadata = {
    globalId: asset.globalId,
    assetKey: asset.key,
    geometryExpressId: piece.geometryExpressId,
    geometryType: piece.geometryType,
    color: piece.hasColor
      ? { r: piece.color.x, g: piece.color.y, b: piece.color.z, a: piece.color.w }
      : null,
  };
  geometry.userData.ifc = metadata;
  return geometry;
};

/** Creates one independently disposable Three.js geometry for each placed IFC piece. */
export const createIfcAssetGeometries = (asset: IfcGeometryAsset): BufferGeometry[] =>
  asset.pieces.map((piece) => createIfcBufferGeometry(piece, asset));

export const disposeIfcGeometries = (geometries: readonly BufferGeometry[]): void => {
  for (const geometry of geometries) geometry.dispose();
};
