// @vitest-environment node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { IfcAPI } from "web-ifc";
import { WebIfcParserAdapter, type WebIfcApi } from "./WebIfcParserAdapter";

const cases = [
  {
    fileName: "ifc4-wall-window.ifc",
    schema: "IFC4",
    productGlobalIds: ["3ZYW59sxj8lei475l7EhLU", "0tA4DSHd50le6Ov9Yu0I9X"],
  },
  {
    fileName: "ifc4x3-wall.ifc",
    schema: "IFC4X3_ADD2",
    productGlobalIds: ["0DWgwt6o1FOx7466fPk$jl"],
  },
] as const;

describe("WebIfcParserAdapter independent IFC4 and IFC4X3 integrations", () => {
  for (const fixture of cases) {
    it(`parses ${fixture.schema} source entities and real geometry from ${fixture.fileName}`, async () => {
      const bytes = new Uint8Array(await readFile(new URL(`./fixtures/${fixture.fileName}`, import.meta.url)));
      const api = new IfcAPI();
      const wasmDirectory = fileURLToPath(new URL("../../../node_modules/web-ifc/", import.meta.url));
      const parser = new WebIfcParserAdapter({
        api: api as unknown as WebIfcApi,
        wasmPath: wasmDirectory,
      });

      const result = await parser.parse({
        bytes,
        modelRevisionId: `schema-integration-${fixture.schema.toLowerCase()}`,
        includeGeometry: true,
      });

      expect(result.schema.toUpperCase()).toBe(fixture.schema);
      expect(result.importer).toBe("web-ifc");
      for (const globalId of fixture.productGlobalIds) {
        expect(result.elements.map((element) => element.globalId)).toContain(globalId);
        expect(result.geometryAssets?.some((asset) =>
          asset.globalId === globalId && asset.pieces.length > 0
        )).toBe(true);
      }
      expect(result.spatialRootGlobalIds.length).toBeGreaterThan(0);
    });
  }
});
