import type { BimElement, BimValidationIssue } from "@/domain/bim/BimModel";
import type { IfcParser, IfcParseInput, IfcParseResult } from "@/application/ports/IfcParser";

interface WebIfcVector<T> {
  size(): number;
  get(index: number): T;
}

interface WebIfcPropertiesApi {
  getPropertySets(modelId: number, elementId: number, recursive?: boolean, includeTypeProperties?: boolean): Promise<unknown[]>;
  getMaterialsProperties(modelId: number, elementId: number, recursive?: boolean, includeTypeMaterials?: boolean): Promise<unknown[]>;
  getSpatialStructure(modelId: number, includeProperties?: boolean): Promise<unknown>;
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
  GetAllLines(modelId: number): WebIfcVector<number>;
  GetLine(modelId: number, expressId: number, flatten?: boolean, inverse?: boolean): WebIfcLine;
  GetLineType(modelId: number, expressId: number): number;
  GetNameFromTypeCode(typeCode: number): string;
  IsIfcElement(typeCode: number): boolean;
  properties: WebIfcPropertiesApi;
}

export interface WebIfcParserOptions {
  api: WebIfcApi;
  batchSize?: number;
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

const normalizeSets = (sets: unknown[]) => {
  const propertySets = [];
  const quantities = [];
  for (const raw of sets) {
    const set = recordOf(raw);
    if (!set) continue;
    const setType = typeof set.type === "string" ? set.type : "IFCPROPERTYSET";
    for (const rawQuantity of listOf(set.Quantities)) {
      const quantity = recordOf(rawQuantity);
      if (!quantity) continue;
      const fields = ["LengthValue", "AreaValue", "VolumeValue", "CountValue", "WeightValue", "TimeValue"];
      const field = fields.find((candidate) => candidate in quantity);
      if (!field) continue;
      const value = primitive(quantity[field]);
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      quantities.push({
        name: stringValue(quantity.Name) ?? "Unnamed quantity",
        value,
        quantityType: typeof quantity.type === "string" ? quantity.type : field.replace("Value", "").toLowerCase(),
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
 * First production-facing web-ifc adapter slice:
 * reads actual IFC entity records and stable GlobalIds. Property-set,
 * quantity-set and geometry extraction are deliberately separate follow-up
 * slices; this adapter never fabricates those values.
 */
export class WebIfcParserAdapter implements IfcParser {
  private readonly api: WebIfcApi;
  private readonly batchSize: number;

  constructor(options: WebIfcParserOptions) {
    this.api = options.api;
    this.batchSize = Math.max(1, Math.floor(options.batchSize ?? 500));
  }

  async parse(input: IfcParseInput): Promise<IfcParseResult> {
    if (!input.modelRevisionId.trim()) throw new Error("Model revision ID is required");
    if (input.signal?.aborted) throw new DOMException("IFC import was cancelled", "AbortError");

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

      for (let index = 0; index < elements.length; index += 1) {
        if (input.signal?.aborted) throw new DOMException("IFC import was cancelled", "AbortError");
        const element = elements[index];
        const expressId = expressIdByGlobalId.get(element.globalId);
        if (expressId === undefined) continue;
        const [rawSets, rawMaterials] = await Promise.all([
          this.api.properties.getPropertySets(modelId, expressId, true, true),
          this.api.properties.getMaterialsProperties(modelId, expressId, true, true),
        ]);
        const normalized = normalizeSets(rawSets);
        element.propertySets = normalized.propertySets;
        element.quantities = normalized.quantities;
        element.materialNames = rawMaterials
          .map(recordOf)
          .map((material) => material ? stringValue(material.Name) : null)
          .filter((name): name is string => Boolean(name));
        if (index % this.batchSize === 0 || index === elements.length - 1) {
          input.onProgress?.({ phase: "web-ifc-read-properties", completed: index + 1, total: elements.length });
        }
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
        if (element && parentGlobalId && !SPATIAL_TYPES.has(element.ifcType.toUpperCase())) {
          element.spatialParentGlobalId = parentGlobalId;
        }
        for (const child of listOf(node.children)) visitSpatial(child, currentGlobalId ?? parentGlobalId);
      };
      visitSpatial(spatialTree);

      return {
        schema,
        importer: "web-ifc",
        importerVersion: this.api.GetVersion(),
        elements,
        validationIssues,
        spatialRootGlobalIds,
      };
    } finally {
      this.api.CloseModel(modelId);
    }
  }
}
