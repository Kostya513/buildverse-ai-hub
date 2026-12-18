// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { IfcParser, IfcParseInput } from "@/application/ports/IfcParser";
import type { IfcParseResult } from "@/application/ports/IfcParser";
import { runIfcImportPipeline } from "./IfcImportPipeline";

const source = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('CoordinationView'),'2;1');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
ENDSEC;
END-ISO-10303-21;`;

const fileOf = (name: string, content: string): File => {
  const bytes = new TextEncoder().encode(content);
  return {
    name, type: "application/octet-stream", size: bytes.byteLength, lastModified: 1234,
    arrayBuffer: async () => bytes.slice().buffer,
  } as File;
};

const parsed: IfcParseResult = {
  schema: "IFC4", importer: "test-parser", importerVersion: "1.0",
  elements: [], validationIssues: [], spatialRootGlobalIds: [],
};

describe("runIfcImportPipeline", () => {
  it("runs file intake, checksum, parser and model validation in order", async () => {
    const order: string[] = [];
    const parser: IfcParser = {
      parse: vi.fn(async (_input: IfcParseInput) => {
        order.push("parse");
        return parsed;
      }),
    };
    const progress: string[] = [];
    const result = await runIfcImportPipeline(
      fileOf("building.ifc", source),
      {
        modelRevisionId: "revision-1",
        onProgress: (value) => progress.push(value.stage),
      },
      {
        parser,
        checksum: async () => {
          order.push("checksum");
          return "a".repeat(64);
        },
      },
    );
    expect(order).toEqual(["checksum", "parse"]);
    expect(result.fileName).toBe("building.ifc");
    expect(result.model.sourceChecksum).toBe("a".repeat(64));
    expect(result.model.headerSchema).toBe("IFC4");
    expect(progress).toContain("validating_file");
    expect(progress).toContain("parsing_model");
    expect(progress.at(-1)).toBe("completed");
  });

  it("rejects invalid file before invoking checksum or parser", async () => {
    const parser: IfcParser = { parse: vi.fn(async () => parsed) };
    const checksum = vi.fn(async () => "a".repeat(64));
    await expect(runIfcImportPipeline(
      fileOf("invalid.ifc", "not IFC"),
      { modelRevisionId: "revision-1" },
      { parser, checksum },
    )).rejects.toThrow("Missing ISO-10303-21");
    expect(checksum).not.toHaveBeenCalled();
    expect(parser.parse).not.toHaveBeenCalled();
  });

  it("forwards cancellation and geometry preference", async () => {
    const parser: IfcParser = { parse: vi.fn(async () => parsed) };
    const controller = new AbortController();
    await runIfcImportPipeline(
      fileOf("building.ifc", source),
      { modelRevisionId: "revision-2", signal: controller.signal, includeGeometry: false },
      { parser, checksum: async () => "b".repeat(64) },
    );
    expect(vi.mocked(parser.parse).mock.calls[0][0].includeGeometry).toBe(false);
  });
});
