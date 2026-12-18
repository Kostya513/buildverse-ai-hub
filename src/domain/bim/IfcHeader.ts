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
  if (/^IFC2X3(?:_TC1)?$/.test(normalized)) return "IFC2X3";
  if (/^IFC4(?:_ADD[12](?:_TC1)?)?$/.test(normalized)) return "IFC4";
  if (/^IFC4X3(?:_ADD[12](?:_TC1)?)?$/.test(normalized)) return "IFC4X3";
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
  const signatureStart = text.search(/ISO-10303-21\s*;/i);
  if (signatureStart < 0) throw new Error("Missing ISO-10303-21 STEP file signature");

  const afterSignature = text.slice(signatureStart);
  const headerStartMatch = /\bHEADER\s*;/i.exec(afterSignature);
  if (!headerStartMatch) throw new Error("Missing IFC HEADER section");
  const headerContentStart = signatureStart + headerStartMatch.index + headerStartMatch[0].length;
  const headerRemainder = text.slice(headerContentStart);
  const headerEndMatch = /\bENDSEC\s*;/i.exec(headerRemainder);
  if (!headerEndMatch) {
    throw new Error("Incomplete IFC header: HEADER section terminator not found");
  }

  const header = headerRemainder.slice(0, headerEndMatch.index);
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
