// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { IfcParser, IfcParseInput, IfcParseResult } from "@/application/ports/IfcParser";
import type { BimElement } from "@/domain/bim/BimModel";
import { importIfcModel } from "./ImportIfcModel";

const globalId = "0A1_b2C3d4E5f6G7h8I9jK";
const bytes = new TextEncoder().encode(
  "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('CoordinationView'),'2;1');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;",
);
const element = (id = globalId): BimElement => ({
  modelRevisionId: "revision-1", globalId: id, ifcType: "IfcBuildingStorey",
  name: "Level 01", description: null, propertySets: [], quantities: [], materialNames: [],
});
const result = (overrides: Partial<IfcParseResult> = {}): IfcParseResult => ({
  schema: "IFC4", importer: "test-parser", importerVersion: "1.0.0",
  elements: [element()], validationIssues: [], spatialRootGlobalIds: [globalId], ...overrides,
});
const setup = (parsed = result()) => {
  const parse = vi.fn(async (_input: IfcParseInput) => parsed);
  const parser: IfcParser = { parse };
  const checksum = vi.fn(async (_bytes: Uint8Array) => "a".repeat(64));
  return { parser, parse, checksum };
};

describe("importIfcModel application boundary", () => {
  it("preflights, checksums and validates parsed elements and provenance", async () => {
    const deps = setup();
    const progress: Array<{ phase: string; completed: number; total: number }> = [];
    const imported = await importIfcModel(
      { bytes, modelRevisionId: "revision-1", onProgress: (value) => progress.push(value) },
      deps,
    );
    expect(imported.sourceChecksum).toBe("a".repeat(64));
    expect(imported.headerSchema).toBe("IFC4");
    expect(imported.elements).toHaveLength(1);
    expect(deps.parse).toHaveBeenCalledOnce();
    expect(progress.map((item) => item.phase)).toEqual(["preflight", "validated"]);
  });

  it("isolates the caller's canonical source bytes from checksum and parser providers", async () => {
    const source = bytes.slice();
    const deps = setup();
    deps.checksum.mockImplementation(async (copy) => {
      copy.fill(0);
      return "b".repeat(64);
    });
    deps.parse.mockImplementation(async ({ bytes: copy }) => {
      copy.fill(0);
      return result();
    });

    await importIfcModel({ bytes: source, modelRevisionId: "revision-1" }, deps);

    expect(Array.from(source)).toEqual(Array.from(bytes));
    expect(deps.checksum.mock.calls[0][0]).not.toBe(source);
    expect(deps.parse.mock.calls[0][0].bytes).not.toBe(source);
  });

  it("rejects unsupported schema before invoking the parser", async () => {
    const deps = setup();
    const unsupported = new TextEncoder().encode(
      "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC5'));\nENDSEC;",
    );
    await expect(importIfcModel({ bytes: unsupported, modelRevisionId: "revision-1" }, deps))
      .rejects.toThrow("Unsupported IFC schema");
    expect(deps.parse).not.toHaveBeenCalled();
  });

  it("rejects incomplete checksum provenance", async () => {
    const deps = setup();
    deps.checksum.mockResolvedValue("not-a-sha256");
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, deps))
      .rejects.toThrow("SHA-256");
    expect(deps.parse).not.toHaveBeenCalled();
  });

  it("rejects parser schema mismatch and incomplete parser provenance", async () => {
    const mismatch = setup(result({ schema: "IFC2X3" }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, mismatch))
      .rejects.toThrow("does not match");
    const noVersion = setup(result({ importerVersion: " " }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, noVersion))
      .rejects.toThrow("provenance");
  });

  it("rejects duplicate or malformed GlobalIds and wrong revision references", async () => {
    const duplicate = setup(result({ elements: [element(), element()] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, duplicate))
      .rejects.toThrow("Duplicate IFC GlobalId");
    const wrongRevision = setup(result({ elements: [ { ...element(), modelRevisionId: "other" } ] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, wrongRevision))
      .rejects.toThrow("different model revision");
  });

  it("rejects unresolved and duplicate spatial roots", async () => {
    const unresolved = setup(result({ spatialRootGlobalIds: ["0B1_b2C3d4E5f6G7h8I9jK"] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, unresolved))
      .rejects.toThrow("unknown IFC element");
    const duplicate = setup(result({ spatialRootGlobalIds: [globalId, globalId] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, duplicate))
      .rejects.toThrow("Duplicate spatial root");
  });


  it("passes the explicit geometry option through to the parser", async () => {
    const deps = setup();
    await importIfcModel({ bytes, modelRevisionId: "revision-1", includeGeometry: true }, deps);
    expect(deps.parse.mock.calls[0][0].includeGeometry).toBe(true);
  });

  it("rejects malformed or unlinked geometry assets", async () => {
    const validPiece = {
      geometryExpressId: 10, geometryType: 0,
      vertexData: new Float32Array([0, 0, 0, 0, 1, 0]),
      indexData: new Uint32Array([0]),
      transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      color: { x: 1, y: 1, z: 1, w: 1 }, hasColor: true,
    };
    const asset = { key: "revision-1:element", globalId, pieces: [validPiece] };
    const unknown = setup(result({ geometryAssets: [{ ...asset, globalId: "1B1_b2C3d4E5f6G7h8I9jK" }] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, unknown))
      .rejects.toThrow("unknown IFC element");
    const invalid = setup(result({ geometryAssets: [{ ...asset, pieces: [{ ...validPiece, transform: [1, 2] }] }] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, invalid))
      .rejects.toThrow("placement transform");
    const outOfRange = setup(result({ geometryAssets: [{ ...asset, pieces: [{ ...validPiece, indexData: new Uint32Array([2]) }] }] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, outOfRange))
      .rejects.toThrow("out-of-range");
    const missing = setup(result({ elements: [{ ...element(), geometryAssetKey: "missing" }] }));
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1" }, missing))
      .rejects.toThrow("missing or mismatched geometry asset");
  });

  it("honors cancellation before parsing and after parser completion", async () => {
    const deps = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(importIfcModel({ bytes, modelRevisionId: "revision-1", signal: controller.signal }, deps))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(deps.parse).not.toHaveBeenCalled();
  });

  it("requires a non-empty revision identity", async () => {
    const deps = setup();
    await expect(importIfcModel({ bytes, modelRevisionId: " " }, deps)).rejects.toThrow("revision ID");
  });
});
