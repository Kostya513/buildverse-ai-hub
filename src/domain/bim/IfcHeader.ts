export type IfcSchemaFamily = "IFC2X3" | "IFC4" | "IFC4X3" | "unsupported";

export interface IfcHeaderInspection {
  schemaIdentifier: string;
  schemaFamily: IfcSchemaFamily;
  fileDescription: string | null;
  implementationLevel: string | null;
  headerBytesInspected: number;
}

const HEADER_SCAN_LIMIT = 64 * 1024;

const classifySchema = (schema: string): IfcSchemaFamily => {
  const normalized = schema.trim().toUpperCase();
  if (normalized.startsWith("IFC2X3")) return "IFC2X3";
  if (normalized === "IFC4" || /^IFC4_(ADD[0-9]+|ADD[0-9]+_TC[0-9]+)$/.test(normalized)) return "IFC4";
  if (normalized.startsWith("IFC4X3")) return "IFC4X3";
  return "unsupported";
};

/**
 * Inspects the STEP physical-file header only. It does not claim schema
 * conformance and does not parse entities, properties, quantities or geometry.
 */
export const inspectIfcHeader = (bytes: Uint8Array): IfcHeaderInspection => {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error("IFC file is empty");
  }

  const inspected = bytes.subarray(0, Math.min(bytes.byteLength, HEADER_SCAN_LIMIT));
  const text = new TextDecoder("utf-8").decode(inspected).replace(/^\uFEFF/, "");
  const headerStart = text.search(/ISO-10303-21\s*;/i);
  if (headerStart < 0) throw new Error("Missing ISO-10303-21 STEP file signature");

  const headerEnd = text.search(/ENDSEC\s*;/i);
  if (headerEnd < 0 || headerEnd < headerStart) {
    throw new Error("Incomplete IFC header: HEADER section terminator not found");
  }

  const header = text.slice(headerStart, headerEnd);
  const schemaMatch = header.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i);
  if (!schemaMatch?.[1]) throw new Error("IFC header does not declare FILE_SCHEMA");

  const descriptionMatch = header.match(/FILE_DESCRIPTION\s*\(\s*\(\s*'([^']*)'/i);
  const levelMatch = header.match(/FILE_DESCRIPTION\s*\(\s*\([^)]*\)\s*,\s*'([^']*)'/i);
  const schemaIdentifier = schemaMatch[1].trim();

  return {
    schemaIdentifier,
    schemaFamily: classifySchema(schemaIdentifier),
    fileDescription: descriptionMatch?.[1] ?? null,
    implementationLevel: levelMatch?.[1] ?? null,
    headerBytesInspected: inspected.byteLength,
  };
};

export const assertSupportedIfcSchema = (inspection: IfcHeaderInspection): void => {
  if (inspection.schemaFamily === "unsupported") {
    throw new Error(`Unsupported IFC schema: ${inspection.schemaIdentifier}`);
  }
};
