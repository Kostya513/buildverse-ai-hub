import type { BimElement, BimValidationIssue } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset, IfcParser, IfcParseInput, IfcParseResult } from "@/application/ports/IfcParser";

interface WebIfcVector<T> {
  size(): number;
  get(index: number): T;
}

interface WebIfcPropertiesApi {
  getPropertySets(modelId: number, elementId: number, recursive?: boolean, includeTypeProperties?: boolean): Promise<unknown[]>;
  getTypeProperties(modelId: number, elementId: number, recursive?: boolean): Promise<unknown[]>;
  getMaterialsProperties(modelId: number, elementId: number, recursive?: boolean, includeTypeMaterials?: boolean): Promise<unknown[]>;
  getSpatialStructure(modelId: number, includeProperties?: boolean): Promise<unknown>;
}

interface WebIfcGeometry {
  delete(): void;
  GetVertexData(): number;
  GetVertexDataSize(): number;
  GetIndexData(): number;
  GetIndexDataSize(): number;
}

interface WebIfcPlacedGeometry {
  geometryExpressID: number;
  geomType: number;
  flatTransformation: number[];
  color: { x: number; y: number; z: number; w: number };
  hasColor: boolean;
}

interface WebIfcFlatMesh {
  expressID: number;
  geometries: WebIfcVector<WebIfcPlacedGeometry>;
}

interface WebIfcLine {
  GlobalId?: unknown;
  Name?: unknown;
  Description?: unknown;
  PredefinedType?: unknown;
  [key: string]: unknown;
}

/**
 * Structural subset of web-ifc's documented IfcAPI. Keeping the API injected
 * avoids coupling the application layer to a particular package build.
 */
export interface WebIfcApi {
  Init(): Promise<void>;
  OpenModel(bytes: Uint8Array): number;
  CloseModel(modelId: number): void;
  GetModelSchema(modelId: number): string;
  GetVersion(): string;
  SetWasmPath?(path: string, absolute?: boolean): void;
  GetAllLines(modelId: number): WebIfcVector<number>;
  GetLine(modelId: number, expressId: number, flatten?: boolean, inverse?: boolean): WebIfcLine;
  GetLineType(modelId: number, expressId: number): number;
  GetNameFromTypeCode(typeCode: number): string;
  IsIfcElement(typeCode: number): boolean;
  properties: WebIfcPropertiesApi;
  StreamAllMeshes(modelId: number, callback: (mesh: WebIfcFlatMesh, index: number, total: number) => void, applyLinearScalingFactor?: boolean): void;
  GetGeometry(modelId: number, geometryExpressId: number): WebIfcGeometry;
  GetVertexArray(pointer: number, size: number): Float32Array;
  GetIndexArray(pointer: number, size: number): Uint32Array;
}

export interface WebIfcParserOptions {
  api: WebIfcApi;
  batchSize?: number;
  /** Maximum number of elements whose property/material relations are read concurrently. */
  propertyConcurrency?: number;
  wasmPath?: string;
}

const SPATIAL_TYPES = new Set([
  "IFCPROJECT", "IFCSITE", "IFCBUILDING", "IFCBUILDINGSTOREY", "IFCSPACE",
]);

const scalar = (value: unknown): string | null => {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "value" in value) {
    const nested = (value as { value?: unknown }).value;
    return typeof nested === "string" ? nested : null;
  }
  return null;
};

const recordOf = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" ? value as Record<string, unknown> : null;

const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value : value == null ? [] : [value];

const primitive = (value: unknown): string | number | boolean | null => {
  const record = recordOf(value);
  const candidate = record && "value" in record ? record.value : value;
  return typeof candidate === "string" || typeof candidate === "number" || typeof candidate === "boolean"
    ? candidate : null;
};

const stringValue = (value: unknown): string | null => {
  const result = primitive(value);
  return typeof result === "string" ? result : null;
};

const unitName = (value: unknown): string | undefined => {
  const unit = recordOf(value);
  if (!unit) return undefined;
  const name = stringValue(unit.Name);
  return name ? `${stringValue(unit.Prefix) ?? ""}${name}` : undefined;
};

const normalizeSets = (sets: unknown[], getTypeName: (typeCode: number) => string) => {
  const propertySets = [];
  const quantities = [];
  for (const raw of sets) {
    const set = recordOf(raw);
    if (!set) continue;
    const setType = typeof set.type === "string" ? set.type : typeof set.type === "number" ? getTypeName(set.type) : "IFCPROPERTYSET";
    for (const rawQuantity of listOf(set.Quantities)) {
      const quantity = recordOf(rawQuantity);
      if (!quantity) continue;
      const fields = ["LengthValue", "AreaValue", "VolumeValue", "CountValue", "WeightValue", "TimeValue"];
      const field = fields.find((candidate) => candidate in quantity);
      if (!field) continue;
      const value = primitive(quantity[field]);
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const quantityTypeByField: Record<string, string> = {
        LengthValue: "IfcQuantityLength",
        AreaValue: "IfcQuantityArea",
        VolumeValue: "IfcQuantityVolume",
        CountValue: "IfcQuantityCount",
        WeightValue: "IfcQuantityWeight",
        TimeValue: "IfcQuantityTime",
      };
      const declaredType = typeof quantity.type === "string"
        ? quantity.type
        : typeof quantity.type === "number"
          ? getTypeName(quantity.type)
          : quantityTypeByField[field] ?? field.replace("Value", "").toLowerCase();
      quantities.push({
        name: stringValue(quantity.Name) ?? "Unnamed quantity",
        value,
        quantityType: declaredType,
        unit: unitName(quantity.Unit),
      });
    }
    if (setType.toUpperCase().includes("QUANTITY") || "Quantities" in set) continue;
    const properties = listOf(set.HasProperties).flatMap((rawProperty) => {
      const property = recordOf(rawProperty);
      if (!property) return [];
      const value = primitive(property.NominalValue ?? property.Value);
      if (value === null) return [];
      return [{
        name: stringValue(property.Name) ?? "Unnamed property",
        value,
        valueType: typeof recordOf(property.NominalValue)?.type === "string"
          ? String(recordOf(property.NominalValue)?.type) : undefined,
        unit: unitName(property.Unit),
      }];
    });
    propertySets.push({
      name: stringValue(set.Name) ?? "Unnamed IFC property set",
      globalId: stringValue(set.GlobalId) ?? undefined,
      properties,
    });
  }
  return { propertySets, quantities };
};

const safeProgress = (
  callback: IfcParseInput["onProgress"],
  completed: number,
  total: number,
) => callback?.({ phase: "web-ifc-read-lines", completed, total });

/**
 * Extracts IFC entity metadata, property/quantity sets, material associations,
 * spatial hierarchy and optionally streamed mesh geometry. Geometry buffers
 * are copied out of WebAssembly memory and linked to source GlobalIds.
 */
export class WebIfcParserAdapter implements IfcParser {
  private readonly api: WebIfcApi;
  private readonly batchSize: number;
  private readonly propertyConcurrency: number;
  private readonly wasmPath?: string;

  constructor(options: WebIfcParserOptions) {
    this.api = options.api;
    this.batchSize = Math.max(1, Math.floor(options.batchSize ?? 500));
    this.propertyConcurrency = Math.max(1, Math.min(32, Math.floor(options.propertyConcurrency ?? 8)));
    this.wasmPath = options.wasmPath;
  }

  private async getTypePropertySets(modelId: number, elementId: number): Promise<unknown[]> {
    // web-ifc 0.0.81's includeTypeProperties path blindly iterates
    // IfcTypeObject.HasPropertySets. IFC4/IFC4X3 permit this optional
    // aggregate to be absent, so resolve type relations and references
    // explicitly and treat an absent aggregate as an empty collection.
    const types = await this.api.properties.getTypeProperties(modelId, elementId, false);
    const propertySets: unknown[] = [];
    for (const rawType of types) {
      const type = recordOf(rawType);
      if (!type) continue;
      for (const rawReference of listOf(type.HasPropertySets)) {
        const reference = recordOf(rawReference);
        const expressId = primitive(reference?.value ?? reference?.expressID);
        if (typeof expressId !== "number" || !Number.isInteger(expressId) || expressId <= 0) continue;
        propertySets.push(this.api.GetLine(modelId, expressId, true, false));
      }
    }
    return propertySets;
  }

  async parse(input: IfcParseInput): Promise<IfcParseResult> {
    if (!input.modelRevisionId.trim()) throw new Error("Model revision ID is required");
    if (input.signal?.aborted) throw new DOMException("IFC import was cancelled", "AbortError");

    if (this.wasmPath) {
      if (!this.api.SetWasmPath) throw new Error("The web-ifc API does not support explicit WASM asset configuration");
      this.api.SetWasmPath(this.wasmPath, true);
    }
    await this.api.Init();
    const modelId = this.api.OpenModel(input.bytes);
    if (modelId < 0) throw new Error("web-ifc could not open the IFC model");

    try {
      const schema = this.api.GetModelSchema(modelId);
      const lines = this.api.GetAllLines(modelId);
      const total = lines.size();
      const elements: BimElement[] = [];
      const validationIssues: BimValidationIssue[] = [];
      const expressIdByGlobalId = new Map<string, number>();

      for (let index = 0; index < total; index += 1) {
        if (input.signal?.aborted) throw new DOMException("IFC import was cancelled", "AbortError");
        const expressId = lines.get(index);
        const typeCode = this.api.GetLineType(modelId, expressId);
        const ifcType = this.api.GetNameFromTypeCode(typeCode);
        const normalizedType = ifcType.toUpperCase();
        if (!this.api.IsIfcElement(typeCode) && !SPATIAL_TYPES.has(normalizedType)) {
          if (index % this.batchSize === 0 || index === total - 1) {
            safeProgress(input.onProgress, index + 1, total);
          }
          continue;
        }

        const line = this.api.GetLine(modelId, expressId, false, false);
        const globalId = scalar(line.GlobalId);
        if (!globalId) {
          validationIssues.push({
            code: "IFC_ELEMENT_MISSING_GLOBAL_ID",
            severity: "error",
            message: `${ifcType} (#${expressId}) has no readable GlobalId and was excluded from the BIM element index`,
          });
          continue;
        }
        expressIdByGlobalId.set(globalId, expressId);
        elements.push({
          modelRevisionId: input.modelRevisionId,
          globalId,
          ifcType,
          name: scalar(line.Name),
          description: scalar(line.Description),
          predefinedType: scalar(line.PredefinedType) ?? undefined,
          propertySets: [],
          quantities: [],
          materialNames: [],
        });

        if (index % this.batchSize === 0 || index === total - 1) {
          safeProgress(input.onProgress, index + 1, total);
        }
      }

      for (let startIndex = 0; startIndex < elements.length; startIndex += this.propertyConcurrency) {
        if (input.signal?.aborted) throw new DOMException("IFC import was cancelled", "AbortError");
        const batch = elements.slice(startIndex, startIndex + this.propertyConcurrency);
        await Promise.all(batch.map(async (element) => {
          const expressId = expressIdByGlobalId.get(element.globalId);
          if (expressId === undefined) return;
          const [instanceSets, typeSets, instanceMaterials, typeMaterials] = await Promise.all([
            this.api.properties.getPropertySets(modelId, expressId, true, false),
            this.getTypePropertySets(modelId, expressId),
            this.api.properties.getMaterialsProperties(modelId, expressId, true, false),
            this.api.properties.getMaterialsProperties(modelId, expressId, true, true),
          ]);
          const normalized = normalizeSets(
            [...instanceSets, ...typeSets],
            (typeCode) => this.api.GetNameFromTypeCode(typeCode),
          );
          element.propertySets = normalized.propertySets;
          element.quantities = normalized.quantities;
          element.materialNames = [...instanceMaterials, ...typeMaterials]
            .map(recordOf)
            .map((material) => material ? stringValue(material.Name) : null)
            .filter((name): name is string => Boolean(name));
        }));
        input.onProgress?.({
          phase: "web-ifc-read-properties",
          completed: Math.min(startIndex + batch.length, elements.length),
          total: elements.length,
        });
      }

      if (elements.length === 0) {
        validationIssues.push({
          code: "IFC_MODEL_HAS_NO_INDEXABLE_ELEMENTS",
          severity: "error",
          message: "No IFC elements with readable GlobalIds were found",
        });
      }

      const spatialRootGlobalIds = elements
        .filter((element) => SPATIAL_TYPES.has(element.ifcType.toUpperCase()))
        .map((element) => element.globalId);
      const spatialTree = recordOf(await this.api.properties.getSpatialStructure(modelId, false));
      const globalIdByExpressId = new Map(
        [...expressIdByGlobalId.entries()].map(([globalId, expressId]) => [expressId, globalId] as const),
      );
      const byGlobalId = new Map(elements.map((element) => [element.globalId, element] as const));
      const visitSpatial = (rawNode: unknown, parentGlobalId: string | null = null): void => {
        const node = recordOf(rawNode);
        if (!node) return;
        const expressId = typeof node.expressID === "number" ? node.expressID : null;
        const currentGlobalId = expressId === null ? null : globalIdByExpressId.get(expressId) ?? null;
        const element = currentGlobalId ? byGlobalId.get(currentGlobalId) : undefined;
        if (element && parentGlobalId && parentGlobalId !== element.globalId) {
          element.spatialParentGlobalId = parentGlobalId;
        }
        for (const child of listOf(node.children)) visitSpatial(child, currentGlobalId ?? parentGlobalId);
      };
      visitSpatial(spatialTree);

      const geometryAssets: IfcGeometryAsset[] = [];
      if (input.includeGeometry) {
        const assetsByGlobalId = new Map<string, IfcGeometryAsset>();
        this.api.StreamAllMeshes(modelId, (mesh, index, totalMeshes) => {
          if (input.signal?.aborted) throw new DOMException("IFC import was cancelled", "AbortError");
          const globalId = globalIdByExpressId.get(mesh.expressID);
          if (!globalId) return;
          let asset = assetsByGlobalId.get(globalId);
          if (!asset) {
            asset = { key: `${input.modelRevisionId}:${globalId}`, globalId, pieces: [] };
            assetsByGlobalId.set(globalId, asset);
          }
          for (let pieceIndex = 0; pieceIndex < mesh.geometries.size(); pieceIndex += 1) {
            const placed = mesh.geometries.get(pieceIndex);
            const geometry = this.api.GetGeometry(modelId, placed.geometryExpressID);
            try {
              const vertexData = new Float32Array(this.api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize()));
              const indexData = new Uint32Array(this.api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize()));
              asset.pieces.push({
                geometryExpressId: placed.geometryExpressID,
                geometryType: placed.geomType,
                vertexData,
                indexData,
                transform: Array.from(placed.flatTransformation),
                color: { ...placed.color },
                hasColor: placed.hasColor,
              });
            } finally {
              geometry.delete();
            }
          }
          if (index % this.batchSize === 0 || index === totalMeshes - 1) {
            input.onProgress?.({ phase: "web-ifc-read-geometry", completed: index + 1, total: totalMeshes });
          }
        }, true);
        for (const asset of assetsByGlobalId.values()) {
          if (asset.pieces.length === 0) continue;
          byGlobalId.get(asset.globalId)!.geometryAssetKey = asset.key;
          geometryAssets.push(asset);
        }
      }
      return {
        schema,
        importer: "web-ifc",
        importerVersion: this.api.GetVersion(),
        elements,
        validationIssues,
        spatialRootGlobalIds,
        ...(input.includeGeometry ? { geometryAssets } : {}),
      };
    } finally {
      this.api.CloseModel(modelId);
    }
  }
}
