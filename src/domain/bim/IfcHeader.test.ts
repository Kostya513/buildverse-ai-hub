// @vitest-environment node
import { describe, expect, it } from "vitest";
import { assertSupportedIfcSchema, inspectIfcHeader } from "./IfcHeader";

const ifc = (schema: string): Uint8Array => new TextEncoder().encode(
  `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('sample.ifc','2026-12-18T00:00:00',('BUILDVERSE'),('BUILDVERSE'),'','BUILDVERSE','');
FILE_SCHEMA(('${schema}'));
ENDSEC;
DATA;
ENDSEC;
END-ISO-10303-21;`,
);

describe("IFC STEP header inspection", () => {
  it.each([
    ["IFC2X3", "IFC2X3"],
    ["IFC4", "IFC4"],
    ["IFC4_ADD2", "IFC4"],
    ["IFC4X3_ADD2", "IFC4X3"],
  ] as const)("identifies %s without parsing model data", (schema, family) => {
    const result = inspectIfcHeader(ifc(schema));
    expect(result.schemaIdentifier).toBe(schema);
    expect(result.schemaFamily).toBe(family);
    expect(result.fileDescription).toContain("ViewDefinition");
    expect(() => assertSupportedIfcSchema(result)).not.toThrow();
  });

  it("rejects empty files and non-STEP input", () => {
    expect(() => inspectIfcHeader(new Uint8Array())).toThrow("empty");
    expect(() => inspectIfcHeader(new TextEncoder().encode("not an IFC file"))).toThrow("signature");
  });

  it("rejects truncated headers and missing schema declarations", () => {
    expect(() => inspectIfcHeader(new TextEncoder().encode("ISO-10303-21;\nHEADER;"))).toThrow("Incomplete IFC header");
    const noSchema = new TextEncoder().encode("ISO-10303-21;\nHEADER;\nFILE_NAME('x');\nENDSEC;");
    expect(() => inspectIfcHeader(noSchema)).toThrow("FILE_SCHEMA");
  });

  it("keeps unknown schema identifiers explicit and rejects them at the compatibility gate", () => {
    const result = inspectIfcHeader(ifc("IFC5_EXPERIMENTAL"));
    expect(result.schemaFamily).toBe("unsupported");
    expect(() => assertSupportedIfcSchema(result)).toThrow("Unsupported IFC schema");
  });

  it("scans only a bounded header prefix", () => {
    const input = new Uint8Array(100_000);
    input.set(ifc("IFC4"));
    const result = inspectIfcHeader(input);
    expect(result.headerBytesInspected).toBe(64 * 1024);
  });
});
