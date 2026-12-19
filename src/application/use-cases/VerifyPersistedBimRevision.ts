import type { BimElement, BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type { StoredBimSource } from "@/application/ports/BimRevisionRepository";

export interface VerifyPersistedBimRevisionInput {
  expectedModelId: string;
  expectedRevisionId: string;
  expectedChecksum: string;
  expectedSourceBytes: Uint8Array;
  expectedElements: readonly BimElement[];
  expectedGeometryAssets: readonly IfcGeometryAsset[];
  model: BimModel;
  revision: BimModelRevision;
  source: StoredBimSource;
  elements: readonly BimElement[];
  geometryAssets: readonly IfcGeometryAsset[];
}

const canonicalJson = (value: unknown): string => JSON.stringify(
  value,
  (_key, nested: unknown) => {
    if (!nested || typeof nested !== "object" || Array.isArray(nested)) return nested;
    return Object.fromEntries(
      Object.entries(nested as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)),
    );
  },
);

const equalJson = (left: unknown, right: unknown): boolean =>
  canonicalJson(left) === canonicalJson(right);

export const verifyPersistedBimRevision = async (
  input: VerifyPersistedBimRevisionInput,
  checksum: (bytes: Uint8Array) => Promise<string>,
): Promise<void> => {
  const actualChecksum = (await checksum(input.source.bytes.slice())).toLowerCase();
  const expectedChecksum = input.expectedChecksum.toLowerCase();
  if (actualChecksum !== expectedChecksum ||
      input.source.checksum.toLowerCase() !== expectedChecksum ||
      input.revision.sourceChecksum.toLowerCase() !== expectedChecksum) {
    throw new Error("Persisted IFC source checksum does not match the imported source");
  }
  if (input.source.bytes.byteLength !== input.expectedSourceBytes.byteLength ||
      !input.source.bytes.every((byte, index) => byte === input.expectedSourceBytes[index])) {
    throw new Error("Persisted IFC source bytes differ from the imported source");
  }
  if (input.model.id !== input.expectedModelId ||
      input.model.currentRevisionId !== input.expectedRevisionId ||
      input.revision.id !== input.expectedRevisionId ||
      input.revision.modelId !== input.expectedModelId) {
    throw new Error("Persisted BIM model/revision identity or current revision pointer is inconsistent");
  }
  if (input.revision.status !== "ready" && input.revision.status !== "ready_with_warnings") {
    throw new Error("Persisted BIM revision is not in a usable state");
  }
  if (input.revision.elementCount !== input.expectedElements.length ||
      input.elements.length !== input.expectedElements.length) {
    throw new Error("Persisted BIM element count differs from the imported model");
  }
  const elementProjection = (elements: readonly BimElement[]) =>
    elements.map((element) => ({
      modelRevisionId: element.modelRevisionId,
      globalId: element.globalId,
      ifcType: element.ifcType,
      name: element.name,
      description: element.description,
      predefinedType: element.predefinedType,
      spatialParentGlobalId: element.spatialParentGlobalId,
      propertySets: element.propertySets,
      quantities: element.quantities,
      materialNames: element.materialNames,
      geometryAssetKey: element.geometryAssetKey,
    })).sort((a, b) => a.globalId.localeCompare(b.globalId));
  if (!equalJson(elementProjection(input.elements), elementProjection(input.expectedElements))) {
    throw new Error("Persisted BIM element identities or IFC properties differ from the imported model");
  }
  const geometryProjection = (assets: readonly IfcGeometryAsset[]) =>
    assets.map((asset) => ({
      key: asset.key,
      globalId: asset.globalId,
      pieces: asset.pieces.map((piece) => ({
        geometryExpressId: piece.geometryExpressId,
        geometryType: piece.geometryType,
        vertexData: Array.from(piece.vertexData),
        indexData: Array.from(piece.indexData),
        transform: piece.transform,
        color: piece.color,
        hasColor: piece.hasColor,
      })),
    })).sort((a, b) => a.globalId.localeCompare(b.globalId));
  if (!equalJson(geometryProjection(input.geometryAssets), geometryProjection(input.expectedGeometryAssets))) {
    throw new Error("Persisted BIM geometry differs from the imported geometry");
  }
};
