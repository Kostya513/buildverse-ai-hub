import type { BimElement, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type { ImportIfcModelResult } from "@/application/use-cases/ImportIfcModel";
import type { BimRevisionRepository, CommitBimRevisionResult } from "@/application/ports/BimRevisionRepository";

export interface PersistImportedBimRevisionInput {
  ownerId: string;
  projectId: string;
  modelId: string;
  revisionId: string;
  revisionNumber: number;
  sourceDocumentId: string;
  sourceDocumentRevisionId: string;
  fileName: string;
  fileLastModified: number;
  sourceBytes: Uint8Array;
  imported: ImportIfcModelResult;
  expectedCurrentRevisionId: string | null;
  idempotencyKey: string;
  createdAt: string;
}

export interface PersistImportedBimRevisionDependencies {
  revisions: BimRevisionRepository;
  checksum: (bytes: Uint8Array) => Promise<string>;
}

const required = (value: string, label: string): void => {
  if (!value.trim()) throw new Error(`${label} is required`);
};

const cloneElements = (elements: readonly BimElement[]): BimElement[] =>
  elements.map((element) => ({
    ...element,
    propertySets: element.propertySets.map((set) => ({
      ...set, properties: set.properties.map((property) => ({ ...property })),
    })),
    quantities: element.quantities.map((quantity) => ({ ...quantity })),
    materialNames: [...element.materialNames],
  }));

const cloneGeometry = (assets: readonly IfcGeometryAsset[]): IfcGeometryAsset[] =>
  assets.map((asset) => ({
    ...asset,
    pieces: asset.pieces.map((piece) => ({
      ...piece,
      vertexData: piece.vertexData.slice(),
      indexData: piece.indexData.slice(),
      transform: [...piece.transform],
      color: { ...piece.color },
    })),
  }));

/**
 * Commits a validated IFC import as a durable model revision.
 * The repository is responsible for a single transaction and server-side ACLs.
 */
export const persistImportedBimRevision = async (
  input: PersistImportedBimRevisionInput,
  dependencies: PersistImportedBimRevisionDependencies,
): Promise<CommitBimRevisionResult> => {
  required(input.ownerId, "Owner ID");
  required(input.projectId, "Project ID");
  required(input.modelId, "Model ID");
  required(input.revisionId, "Revision ID");
  required(input.sourceDocumentId, "Source document ID");
  required(input.sourceDocumentRevisionId, "Source document revision ID");
  required(input.idempotencyKey, "Idempotency key");
  if (!Number.isSafeInteger(input.revisionNumber) || input.revisionNumber < 1) {
    throw new Error("BIM revision number must be a positive integer");
  }
  if (!Number.isFinite(Date.parse(input.createdAt))) throw new Error("BIM revision timestamp is invalid");
  if (input.sourceBytes.byteLength === 0) throw new Error("Original IFC source bytes are required");
  if (!input.fileName.trim() || !Number.isFinite(input.fileLastModified) || input.fileLastModified < 0) {
    throw new Error("Original IFC file metadata is invalid");
  }
  if (input.imported.sourceChecksum.length !== 64 || !/^[a-f0-9]{64}$/i.test(input.imported.sourceChecksum)) {
    throw new Error("Validated IFC source checksum is required");
  }
  if (input.imported.elements.some((element) => element.modelRevisionId !== input.revisionId)) {
    throw new Error("Imported elements do not belong to the target BIM revision");
  }

  const issues = input.imported.validationIssues.map((issue) => ({ ...issue }));
  const status: BimModelRevision["status"] = issues.some((issue) => issue.severity === "error")
    ? "failed"
    : issues.some((issue) => issue.severity === "warning")
      ? "ready_with_warnings"
      : "ready";
  const revision: BimModelRevision = {
    id: input.revisionId,
    modelId: input.modelId,
    revisionNumber: input.revisionNumber,
    sourceDocumentId: input.sourceDocumentId,
    sourceDocumentRevisionId: input.sourceDocumentRevisionId,
    sourceChecksum: input.imported.sourceChecksum.toLowerCase(),
    ifcSchema: input.imported.headerSchema,
    importer: input.imported.importer,
    importerVersion: input.imported.importerVersion,
    status,
    elementCount: input.imported.elements.length,
    validationIssues: issues,
    createdAt: input.createdAt,
    completedAt: input.createdAt,
  };

  const sourceBytes = input.sourceBytes.slice();
  const actualChecksum = (await dependencies.checksum(sourceBytes.slice())).toLowerCase();
  if (actualChecksum !== revision.sourceChecksum) {
    throw new Error("Original IFC source bytes do not match the validated import checksum");
  }
  return dependencies.revisions.commitImportedRevision({
    ownerId: input.ownerId,
    projectId: input.projectId,
    modelId: input.modelId,
    expectedCurrentRevisionId: input.expectedCurrentRevisionId,
    idempotencyKey: input.idempotencyKey,
    source: {
      fileName: input.fileName,
      sizeBytes: sourceBytes.byteLength,
      lastModified: input.fileLastModified,
      checksum: revision.sourceChecksum,
      bytes: sourceBytes,
    },
    revision,
    elements: cloneElements(input.imported.elements),
    geometryAssets: cloneGeometry(input.imported.geometryAssets ?? []),
  });
};
