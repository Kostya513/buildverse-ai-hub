import type { BimElement, BimValidationIssue } from "@/domain/bim/BimModel";

export interface IfcParseInput {
  bytes: Uint8Array;
  modelRevisionId: string;
  onProgress?: (progress: { phase: string; completed: number; total: number }) => void;
  signal?: AbortSignal;
}

export interface IfcParseResult {
  schema: string;
  importer: string;
  importerVersion: string;
  elements: BimElement[];
  validationIssues: BimValidationIssue[];
  spatialRootGlobalIds: string[];
}

export interface IfcParser {
  parse(input: IfcParseInput): Promise<IfcParseResult>;
}
