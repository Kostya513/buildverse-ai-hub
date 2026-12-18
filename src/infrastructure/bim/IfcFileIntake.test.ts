import { describe, expect, it } from "vitest";
import { DEFAULT_IFC_UPLOAD_POLICY, prepareIfcUpload } from "./IfcFileIntake";

const validIfc = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('sample.ifc','2026-12-19T00:00:00',('BUILDVERSE'),('BUILDVERSE'),'','', '');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
ENDSEC;
END-ISO-10303-21;`;

const fileOf = (name: string, content: string, type = "application/octet-stream"): File => {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    type,
    size: bytes.byteLength,
    lastModified: 1234,
    arrayBuffer: async () => bytes.slice().buffer,
  } as File;
};

describe("prepareIfcUpload", () => {
  it("accepts a valid IFC4 file even when browser MIME type is generic", async () => {
    const prepared = await prepareIfcUpload(fileOf("building.IFC", validIfc));
    expect(prepared.fileName).toBe("building.IFC");
    expect(prepared.header.schemaIdentifier).toBe("IFC4");
    expect(prepared.sizeBytes).toBe(new TextEncoder().encode(validIfc).byteLength);
    expect(prepared.bytes).toBeInstanceOf(Uint8Array);
  });

  it("rejects a non-IFC extension before reading content", async () => {
    await expect(prepareIfcUpload(fileOf("building.pdf", validIfc)))
      .rejects.toThrow("Only IFC (.ifc) files are accepted");
  });

  it("rejects empty and oversized files", async () => {
    await expect(prepareIfcUpload(fileOf("empty.ifc", ""))).rejects.toThrow("IFC file is empty");
    await expect(prepareIfcUpload(fileOf("large.ifc", validIfc), {
      policy: { maxBytes: 10 },
    })).rejects.toThrow("upload limit");
  });

  it("rejects content without an IFC STEP header", async () => {
    await expect(prepareIfcUpload(fileOf("not-ifc.ifc", "plain text")))
      .rejects.toThrow("Missing ISO-10303-21 STEP file signature");
  });

  it("rejects unsupported declared schemas", async () => {
    const unsupported = validIfc.replace("IFC4", "IFC5");
    await expect(prepareIfcUpload(fileOf("future.ifc", unsupported)))
      .rejects.toThrow("Unsupported IFC schema: IFC5");
  });

  it("honors cancellation before reading", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(prepareIfcUpload(fileOf("building.ifc", validIfc), { signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
  });

  it("uses a bounded production upload policy by default", () => {
    expect(DEFAULT_IFC_UPLOAD_POLICY.maxBytes).toBe(512 * 1024 * 1024);
  });
});
