// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { IfcAPI } from "web-ifc";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";

describe("WebIfcParserAdapter real web-ifc integration", () => {
  it("parses a real IFC2X3 file and extracts its product geometry", async () => {
    const bytes = new Uint8Array(await readFile(new URL("./fixtures/ifc2x3-block.ifc", import.meta.url)));
    const api = new IfcAPI();
    const wasmDirectory = fileURLToPath(new URL("../../../node_modules/web-ifc/", import.meta.url));
    const parser = new WebIfcParserAdapter({
      api: api as unknown as WebIfcApi,
      wasmPath: wasmDirectory,
    });

    const result = await parser.parse({
      bytes,
      modelRevisionId: "real-ifc2x3-fixture",
      includeGeometry: true,
    });

    expect(result.schema.toUpperCase()).toBe("IFC2X3");
    expect(result.importer).toBe("web-ifc");
    expect(result.elements.map((element) => element.globalId)).toContain("0000000000000000000001");
    const product = result.elements.find((element) => element.globalId === "0000000000000000000001");
    expect(product?.ifcType.toUpperCase()).toBe("IFCBUILDINGELEMENTPROXY");
    expect(result.geometryAssets?.some((asset) =>
      asset.globalId === "0000000000000000000001" && asset.pieces.length > 0
    )).toBe(true);
    expect(product?.propertySets).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: "Pset_Regression",
        properties: expect.arrayContaining([
          expect.objectContaining({ name: "FireRating", value: "REI60" }),
        ]),
      }),
    ]));
    expect(product?.quantities).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Length", value: 2, quantityType: "IfcQuantityLength" }),
    ]));
    expect(product?.materialNames).toContain("Concrete C30/37");
  });
});
