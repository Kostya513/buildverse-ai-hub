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
    ["IFC2X3_TC1", "IFC2X3"],
    ["IFC4", "IFC4"],
    ["IFC4_ADD1", "IFC4"],
    ["IFC4_ADD2", "IFC4"],
    ["IFC4_ADD2_TC1", "IFC4"],
    ["IFC4X3", "IFC4X3"],
    ["IFC4X3_ADD1", "IFC4X3"],
    ["IFC4X3_ADD2", "IFC4X3"],
    ["IFC4X3_ADD2_TC1", "IFC4X3"],
  ] as const)("identifies supported schema %s", (schema, family) => {
    const result = inspectIfcHeader(ifc(schema));
    expect(result.schemaIdentifier).toBe(schema);
    expect(result.schemaFamily).toBe(family);
    expect(result.fileDescription).toContain("ViewDefinition");
    expect(() => assertSupportedIfcSchema(result)).not.toThrow();
  });

  it.each(["IFC5_EXPERIMENTAL", "IFC4_BOGUS", "IFC4_ADD99", "IFC4X3_BOGUS", "IFC2X3_NOT_REAL"])(
    "rejects unknown schema identifier %s",
    (schema) => {
      const result = inspectIfcHeader(ifc(schema));
      expect(result.schemaFamily).toBe("unsupported");
      expect(() => assertSupportedIfcSchema(result)).toThrow("Unsupported IFC schema");
    },
  );

  it("rejects empty files and non-STEP input", () => {
    expect(() => inspectIfcHeader(new Uint8Array())).toThrow("empty");
    expect(() => inspectIfcHeader(new TextEncoder().encode("not an IFC file"))).toThrow("signature");
  });

  it("requires a real HEADER section and its own terminator", () => {
    expect(() => inspectIfcHeader(new TextEncoder().encode("ISO-10303-21;\nDATA;\nENDSEC;")))
      .toThrow("HEADER section");
    expect(() => inspectIfcHeader(new TextEncoder().encode("ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));")))
      .toThrow("Incomplete IFC header");
  });

  it("rejects truncated headers and missing schema declarations", () => {
    expect(() => inspectIfcHeader(new TextEncoder().encode("ISO-10303-21;\nHEADER;")))
      .toThrow("Incomplete IFC header");
    const noSchema = new TextEncoder().encode("ISO-10303-21;\nHEADER;\nFILE_NAME('x');\nENDSEC;");
    expect(() => inspectIfcHeader(noSchema)).toThrow("FILE_SCHEMA");
  });

  it("does not mistake an ENDSEC before the STEP signature for the header terminator", () => {
    const malformed = new TextEncoder().encode("ENDSEC;\nISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;");
    expect(inspectIfcHeader(malformed).schemaFamily).toBe("IFC4");
  });

  it("scans only a bounded header prefix", () => {
    const input = new Uint8Array(100_000);
    input.set(ifc("IFC4"));
    const result = inspectIfcHeader(input);
    expect(result.headerBytesInspected).toBe(64 * 1024);
  });
});
