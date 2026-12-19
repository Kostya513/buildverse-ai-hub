import type { BimElement, BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";

export interface CommitBimRevisionInput {
  ownerId: string;
  projectId: string;
  modelId: string;
  expectedCurrentRevisionId: string | null;
  idempotencyKey: string;
  source: {
    fileName: string;
    sizeBytes: number;
    lastModified: number;
    checksum: string;
    bytes: Uint8Array;
  };
  revision: BimModelRevision;
  elements: readonly BimElement[];
  geometryAssets: readonly IfcGeometryAsset[];
}

export type CommitBimRevisionResult =
  | { outcome: "created"; model: BimModel; revision: BimModelRevision }
  | { outcome: "replayed"; model: BimModel; revision: BimModelRevision };

/**
 * Atomic persistence boundary for an imported BIM revision.
 *
 * Implementations MUST enforce tenant/project/model authorization server-side,
 * compare expectedCurrentRevisionId transactionally, and persist the original
 * IFC bytes, revision metadata, element index and geometry as one commit.
 * idempotencyKey must be unique within the owner/project scope. A repeated key
 * with the same request fingerprint returns the original result; a different
 * payload under the same key must be rejected.
 */
export interface StoredBimSource {
  fileName: string;
  sizeBytes: number;
  lastModified: number;
  checksum: string;
  bytes: Uint8Array;
}

export interface BimRevisionRepository {
  listModels(ownerId: string, projectId: string): Promise<BimModel[]>;
  commitImportedRevision(input: CommitBimRevisionInput): Promise<CommitBimRevisionResult>;
  getRevision(ownerId: string, projectId: string, modelId: string, revisionId: string): Promise<{
    model: BimModel;
    revision: BimModelRevision;
    source: StoredBimSource;
    elements: BimElement[];
    geometryAssets: IfcGeometryAsset[];
  } | null>;
}
