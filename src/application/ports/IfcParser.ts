import type { BimElement, BimValidationIssue } from "@/domain/bim/BimModel";

export interface IfcGeometryPiece {
  geometryExpressId: number;
  geometryType: number;
  /** Interleaved position/normal data copied out of WebAssembly memory. */
  vertexData: Float32Array;
  indexData: Uint32Array;
  /** Column-major 4x4 transform supplied by web-ifc. */
  transform: number[];
  color: { x: number; y: number; z: number; w: number };
  hasColor: boolean;
}

export interface IfcGeometryAsset {
  key: string;
  globalId: string;
  pieces: IfcGeometryPiece[];
}

export interface IfcParseInput {
  bytes: Uint8Array;
  modelRevisionId: string;
  onProgress?: (progress: { phase: string; completed: number; total: number }) => void;
  signal?: AbortSignal;
  /** Geometry is opt-in because detailed meshes can consume substantial memory. */
  includeGeometry?: boolean;
}

export interface IfcParseResult {
  schema: string;
  importer: string;
  importerVersion: string;
  elements: BimElement[];
  validationIssues: BimValidationIssue[];
  spatialRootGlobalIds: string[];
  geometryAssets?: IfcGeometryAsset[];
}

export interface IfcParser {
  parse(input: IfcParseInput): Promise<IfcParseResult>;
}