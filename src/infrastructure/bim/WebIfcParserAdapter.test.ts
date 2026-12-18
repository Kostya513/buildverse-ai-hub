// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";

const guid = "0A1_b2C3d4E5f6G7h8I9jK";

const createApi = (lines: Array<{ id: number; type: string; line: Record<string, unknown> }>) => {
  const byId = new Map(lines.map((item) => [item.id, item]));
  const api: WebIfcApi = {
    Init: vi.fn(async () => undefined),
    OpenModel: vi.fn(() => 7),
    CloseModel: vi.fn(),
    GetModelSchema: vi.fn(() => "IFC4"),
    GetVersion: vi.fn(() => "0.0.81"),
    GetAllLines: vi.fn(() => ({
      size: () => lines.length,
      get: (index: number) => lines[index].id,
    })),
    GetLine: vi.fn((_modelId, expressId) => byId.get(expressId)!.line),
    GetLineType: vi.fn((_modelId, expressId) => byId.get(expressId)!.id),
    GetNameFromTypeCode: vi.fn((typeCode) => byId.get(typeCode)!.type),
    IsIfcElement: vi.fn((typeCode) => byId.get(typeCode)!.type.startsWith("IfcWall")),
  };
  return api;
};

describe("WebIfcParserAdapter", () => {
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
