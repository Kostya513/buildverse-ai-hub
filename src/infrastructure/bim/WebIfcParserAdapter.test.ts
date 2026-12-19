// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";

const guid = "0A1_b2C3d4E5f6G7h8I9jK";

const createApi = (lines: Array<{ id: number; type: string; line: Record<string, unknown> }>) => {
  const byId = new Map(lines.map((item) => [item.id, item]));
  const api: WebIfcApi = {
    Init: vi.fn(async () => undefined),
    SetWasmPath: vi.fn(),
    OpenModel: vi.fn(() => 7),
    CloseModel: vi.fn(),
    GetModelSchema: vi.fn(() => "IFC4"),
    GetVersion: vi.fn(() => "0.0.81"),
    GetAllLines: vi.fn(() => ({ size: () => lines.length, get: (index: number) => lines[index].id })),
    GetLine: vi.fn((_modelId, expressId) => byId.get(expressId)!.line),
    GetLineType: vi.fn((_modelId, expressId) => byId.get(expressId)!.id),
    GetNameFromTypeCode: vi.fn((typeCode) => byId.get(typeCode)!.type),
    IsIfcElement: vi.fn((typeCode) => byId.get(typeCode)!.type.startsWith("IfcWall")),
    properties: {
      getPropertySets: vi.fn(async () => []),
      getTypeProperties: vi.fn(async () => []),
      getMaterialsProperties: vi.fn(async () => []),
      getSpatialStructure: vi.fn(async () => null),
    },
    StreamAllMeshes: vi.fn(),
    GetGeometry: vi.fn(() => ({
      delete: vi.fn(),
      GetVertexData: () => 10, GetVertexDataSize: () => 6,
      GetIndexData: () => 20, GetIndexDataSize: () => 3,
    })),
    GetVertexArray: vi.fn(() => new Float32Array([0, 0, 0, 0, 1, 0])),
    GetIndexArray: vi.fn(() => new Uint32Array([0, 1, 2])),
  };
  return api;
};

describe("WebIfcParserAdapter", () => {
  it("sets the bundled WASM asset path before initializing web-ifc", async () => {
    const api = createApi([]);
    await new WebIfcParserAdapter({ api, wasmPath: "/assets/web-ifc.wasm" }).parse({
      bytes: new Uint8Array([1]), modelRevisionId: "revision-1",
    });
    expect(api.SetWasmPath).toHaveBeenCalledWith("/assets/web-ifc.wasm", true);
    expect(vi.mocked(api.SetWasmPath).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(api.Init).mock.invocationCallOrder[0]);
  });

  it("opens IFC, indexes element and spatial records, and always closes the model", async () => {
    const api = createApi([
      { id: 1, type: "IfcProject", line: { GlobalId: { value: guid }, Name: { value: "Project" } } },
      { id: 2, type: "IfcWall", line: { GlobalId: { value: "1A1_b2C3d4E5f6G7h8I9jK" }, Name: { value: "Wall A" }, Description: { value: "External wall" } } },
      { id: 3, type: "IfcCartesianPoint", line: {} },
    ]);
    const parser = new WebIfcParserAdapter({ api });
    const parsed = await parser.parse({
      bytes: new Uint8Array([1, 2, 3]),
      modelRevisionId: "revision-1",
    });

    expect(api.Init).toHaveBeenCalledOnce();
    expect(api.OpenModel).toHaveBeenCalledOnce();
    expect(parsed.schema).toBe("IFC4");
    expect(parsed.importer).toBe("web-ifc");
    expect(parsed.elements).toHaveLength(2);
    expect(parsed.elements[1]).toMatchObject({
      globalId: "1A1_b2C3d4E5f6G7h8I9jK",
      ifcType: "IfcWall",
      name: "Wall A",
      description: "External wall",
      modelRevisionId: "revision-1",
    });
    expect(parsed.spatialRootGlobalIds).toEqual([guid]);
    expect(api.CloseModel).toHaveBeenCalledWith(7);
  });

  it("treats an absent optional HasPropertySets aggregate as an empty type-property collection", async () => {
    const api = createApi([{
      id: 2,
      type: "IfcWall",
      line: { GlobalId: { value: "1A1_b2C3d4E5f6G7h8I9jK" }, Name: { value: "Wall A" } },
    }]);
    vi.mocked(api.properties.getTypeProperties).mockResolvedValue([{ HasPropertySets: null }]);
    const parsed = await new WebIfcParserAdapter({ api }).parse({
      bytes: new Uint8Array([1]),
      modelRevisionId: "revision-optional-type-sets",
    });
    expect(parsed.elements).toHaveLength(1);
    expect(parsed.elements[0].propertySets).toEqual([]);
  });

  it("extracts property sets, quantities, materials and spatial parents", async () => {
    const api = createApi([
      { id: 1, type: "IfcBuildingStorey", line: { GlobalId: { value: guid }, Name: { value: "Level 01" } } },
      { id: 2, type: "IfcWall", line: { GlobalId: { value: "1A1_b2C3d4E5f6G7h8I9jK" }, Name: { value: "Wall A" } } },
    ]);
    vi.mocked(api.properties.getPropertySets).mockImplementation(async (_modelId, _elementId, _recursive, includeTypeProperties) =>
      includeTypeProperties ? [] : [
        { type: "IFCPROPERTYSET", Name: { value: "Pset_WallCommon" }, HasProperties: [
          { Name: { value: "FireRating" }, NominalValue: { value: "REI 60", type: "IfcLabel" } },
        ] },
        { type: "IFCELEMENTQUANTITY", Name: { value: "Qto_WallBaseQuantities" }, Quantities: [
          { type: "IfcQuantityLength", Name: { value: "Length" }, LengthValue: { value: 12.5 } },
        ] },
      ]);
    vi.mocked(api.properties.getMaterialsProperties).mockImplementation(async (_modelId, _elementId, _recursive, includeTypeMaterials) =>
      includeTypeMaterials ? [] : [{ Name: { value: "Concrete C30/37" } }]);
    vi.mocked(api.properties.getSpatialStructure).mockResolvedValue({
      expressID: 1, type: "IFCBUILDINGSTOREY",
      children: [{ expressID: 2, type: "IFCWALL", children: [] }],
    });
    const parsed = await new WebIfcParserAdapter({ api, propertyConcurrency: 2 }).parse({
      bytes: new Uint8Array([1]), modelRevisionId: "revision-1",
    });
    const wall = parsed.elements.find((element) => element.ifcType === "IfcWall");
    expect(wall?.propertySets).toMatchObject([
      { name: "Pset_WallCommon", properties: [{ name: "FireRating", value: "REI 60" }] },
    ]);
    expect(wall?.quantities).toMatchObject([{ name: "Length", value: 12.5, quantityType: "IfcQuantityLength" }]);
    expect(wall?.materialNames).toEqual(["Concrete C30/37"]);
    expect(wall?.spatialParentGlobalId).toBe(guid);
  });

  it("copies streamed geometry out of WebAssembly memory and links it to GlobalId", async () => {
    const api = createApi([{ id: 2, type: "IfcWall", line: { GlobalId: { value: "1A1_b2C3d4E5f6G7h8I9jK" }, Name: { value: "Wall A" } } }]);
    const vertices = new Float32Array([0, 0, 0, 0, 1, 0]);
    const indices = new Uint32Array([0, 1, 2]);
    vi.mocked(api.GetVertexArray).mockReturnValue(vertices);
    vi.mocked(api.GetIndexArray).mockReturnValue(indices);
    vi.mocked(api.StreamAllMeshes).mockImplementation((_modelId, callback) => {
      callback({ expressID: 2, geometries: {
        size: () => 1,
        get: () => ({ geometryExpressID: 99, geomType: 0,
          flatTransformation: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          color: { x: 0.5, y: 0.6, z: 0.7, w: 1 }, hasColor: true }),
      } }, 0, 1);
    });
    const parsed = await new WebIfcParserAdapter({ api }).parse({
      bytes: new Uint8Array([1]), modelRevisionId: "revision-1", includeGeometry: true,
    });
    expect(parsed.geometryAssets).toHaveLength(1);
    expect(parsed.geometryAssets?.[0].globalId).toBe("1A1_b2C3d4E5f6G7h8I9jK");
    expect(parsed.geometryAssets?.[0].pieces[0].vertexData).toEqual(vertices);
    expect(parsed.geometryAssets?.[0].pieces[0].indexData).toEqual(indices);
    expect(parsed.elements[0].geometryAssetKey).toBe("revision-1:1A1_b2C3d4E5f6G7h8I9jK");
    expect(api.GetGeometry).toHaveBeenCalledWith(7, 99);
  });
  it("excludes elements without readable GlobalIds and reports validation issues", async () => {
    const api = createApi([{ id: 1, type: "IfcWall", line: { Name: { value: "Unidentified" } } }]);
    const parsed = await new WebIfcParserAdapter({ api }).parse({
      bytes: new Uint8Array([1]), modelRevisionId: "revision-1",
    });
    expect(parsed.elements).toHaveLength(0);
    expect(parsed.validationIssues.map((issue) => issue.code)).toContain("IFC_ELEMENT_MISSING_GLOBAL_ID");
    expect(parsed.validationIssues.map((issue) => issue.code)).toContain("IFC_MODEL_HAS_NO_INDEXABLE_ELEMENTS");
  });

  it("closes model if reading fails", async () => {
    const api = createApi([]);
    vi.mocked(api.GetModelSchema).mockImplementation(() => { throw new Error("read failure"); });
    await expect(new WebIfcParserAdapter({ api }).parse({
      bytes: new Uint8Array([1]), modelRevisionId: "revision-1",
    })).rejects.toThrow("read failure");
    expect(api.CloseModel).toHaveBeenCalledWith(7);
  });

  it("honors cancellation before opening a model", async () => {
    const api = createApi([]);
    const controller = new AbortController();
    controller.abort();
    await expect(new WebIfcParserAdapter({ api }).parse({
      bytes: new Uint8Array([1]), modelRevisionId: "revision-1", signal: controller.signal,
    })).rejects.toMatchObject({ name: "AbortError" });
    expect(api.OpenModel).not.toHaveBeenCalled();
  });
});
