import type { IfcParser, IfcParseResult } from "@/application/ports/IfcParser";
import { assertSupportedIfcSchema, inspectIfcHeader } from "@/domain/bim/IfcHeader";
import { assertUniqueIfcGlobalIds } from "@/domain/bim/BimModel";

export interface ImportIfcModelInput {
  bytes: Uint8Array;
  modelRevisionId: string;
  signal?: AbortSignal;
  includeGeometry?: boolean;
  onProgress?: (progress: { phase: string; completed: number; total: number }) => void;
}

export interface ImportIfcModelResult extends IfcParseResult {
  sourceChecksum: string;
  headerSchema: string;
}

export interface ImportIfcModelDependencies {
  parser: IfcParser;
  checksum: (bytes: Uint8Array) => Promise<string>;
}

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new DOMException("IFC import was cancelled", "AbortError");
};

/**
 * Validated application boundary for IFC parsing. The parser is replaceable;
 * the caller's source bytes are isolated from injected providers and never mutated.
 */
export const importIfcModel = async (
  input: ImportIfcModelInput,
  dependencies: ImportIfcModelDependencies,
): Promise<ImportIfcModelResult> => {
  if (!input.modelRevisionId.trim()) throw new Error("Model revision ID is required");
  throwIfAborted(input.signal);

  const header = inspectIfcHeader(input.bytes);
  assertSupportedIfcSchema(header);
  input.onProgress?.({ phase: "preflight", completed: 1, total: 3 });

  // Injected providers are not trusted with the caller's canonical byte buffer.
  const sourceChecksum = await dependencies.checksum(input.bytes.slice());
  if (!/^[a-f0-9]{64}$/i.test(sourceChecksum)) {
    throw new Error("Checksum provider must return a SHA-256 hex digest");
  }
  throwIfAborted(input.signal);

  const parsed = await dependencies.parser.parse({
    bytes: input.bytes.slice(),
    modelRevisionId: input.modelRevisionId,
    signal: input.signal,
    includeGeometry: input.includeGeometry,
    onProgress: (progress) => input.onProgress?.(progress),
  });
  throwIfAborted(input.signal);

  if (parsed.schema.trim().toUpperCase() !== header.schemaIdentifier.toUpperCase()) {
    throw new Error("Parsed IFC schema does not match the source header");
  }
  if (!parsed.importer.trim() || !parsed.importerVersion.trim()) {
    throw new Error("IFC parser provenance is incomplete");
  }
  if (parsed.elements.some((element) => element.modelRevisionId !== input.modelRevisionId)) {
    throw new Error("Parsed element references a different model revision");
  }

  assertUniqueIfcGlobalIds(parsed.elements);
  const elementIds = new Set(parsed.elements.map((element) => element.globalId));
  const rootIds = new Set<string>();
  for (const rootId of parsed.spatialRootGlobalIds) {
    if (!elementIds.has(rootId)) throw new Error(`Spatial root references an unknown IFC element: ${rootId}`);
    if (rootIds.has(rootId)) throw new Error(`Duplicate spatial root GlobalId: ${rootId}`);
    rootIds.add(rootId);
  }


  const geometryAssets = parsed.geometryAssets ?? [];
  const geometryKeys = new Set<string>();
  for (const asset of geometryAssets) {
    if (!elementIds.has(asset.globalId)) {
      throw new Error(`Geometry asset references an unknown IFC element: ${asset.globalId}`);
    }
    if (!asset.key.trim() || geometryKeys.has(asset.key)) {
      throw new Error(`Geometry asset key is empty or duplicated: ${asset.key}`);
    }
    geometryKeys.add(asset.key);
    if (!asset.pieces.length) throw new Error(`Geometry asset has no mesh pieces: ${asset.key}`);
    for (const piece of asset.pieces) {
      if (!Number.isSafeInteger(piece.geometryExpressId) || piece.geometryExpressId < 0) {
        throw new Error(`Geometry asset has an invalid express ID: ${asset.key}`);
      }
      if (!Number.isInteger(piece.geometryType) || piece.geometryType < 0) {
        throw new Error(`Geometry asset has an invalid geometry type: ${asset.key}`);
      }
      if (piece.transform.length !== 16 || piece.transform.some((value) => !Number.isFinite(value))) {
        throw new Error(`Geometry asset has an invalid placement transform: ${asset.key}`);
      }
      if (piece.vertexData.length % 6 !== 0 || piece.vertexData.some((value) => !Number.isFinite(value))) {
        throw new Error(`Geometry asset has invalid vertex data: ${asset.key}`);
      }
      const vertexCount = piece.vertexData.length / 6;
      if (piece.indexData.some((value) => value >= vertexCount)) {
        throw new Error(`Geometry asset contains an out-of-range mesh index: ${asset.key}`);
      }
      if ([piece.color.x, piece.color.y, piece.color.z, piece.color.w].some((value) => !Number.isFinite(value))) {
        throw new Error(`Geometry asset has invalid color data: ${asset.key}`);
      }
    }
  }
  for (const element of parsed.elements) {
    if (element.geometryAssetKey && !geometryAssets.some((asset) =>
      asset.key === element.geometryAssetKey && asset.globalId === element.globalId
    )) {
      throw new Error(`Element references a missing or mismatched geometry asset: ${element.globalId}`);
    }
  }

  input.onProgress?.({ phase: "validated", completed: 3, total: 3 });
  return { ...parsed, sourceChecksum: sourceChecksum.toLowerCase(), headerSchema: header.schemaIdentifier };
};
