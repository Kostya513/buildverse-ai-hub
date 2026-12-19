import { Buffer } from "node:buffer";
import type { BimElement, BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type {
  BimRevisionRepository,
  CommitBimRevisionInput,
  CommitBimRevisionResult,
} from "@/application/ports/BimRevisionRepository";

export interface BimSqlQueryResult<Row> {
  rows: Row[];
  rowCount: number | null;
}

export interface BimSqlClient {
  query<Row = Record<string, unknown>>(sql: string, values?: readonly unknown[]): Promise<BimSqlQueryResult<Row>>;
  release(): void;
}

export interface BimSqlPool {
  connect(): Promise<BimSqlClient>;
}

/**
 * Must resolve the actor from a verified server session and check project
 * membership/role. Never implement this with client-supplied owner IDs.
 */
export interface BimRevisionAccessControl {
  assertCanWrite(ownerId: string, projectId: string, modelId: string): Promise<void>;
  assertCanRead(ownerId: string, projectId: string, modelId: string): Promise<void>;
  assertCanWriteWithinTransaction?(client: BimSqlClient, ownerId: string, projectId: string, modelId: string): Promise<void>;
  assertCanReadWithinTransaction?(client: BimSqlClient, ownerId: string, projectId: string, modelId: string): Promise<void>;
}

export interface PostgresBimRevisionRepositoryOptions {
  pool: BimSqlPool;
  accessControl: BimRevisionAccessControl;
  checksum: (bytes: Uint8Array) => Promise<string>;
  maxSourceBytes?: number;
}

interface ModelRow {
  id: string;
  owner_id: string;
  project_id: string;
  title: string;
  source_document_id: string;
  current_revision_id: string | null;
  status: BimModel["status"];
  created_at: string | Date;
  updated_at: string | Date;
}

interface RevisionRow {
  revision_json: BimModelRevision | string;
  elements_json: BimElement[] | string;
  geometry_assets_json: SerializedGeometryAsset[] | string;
  geometry_buffers: Uint8Array;
  source_bytes: Uint8Array;
  source_file_name: string;
  source_file_size: number | string;
  source_file_last_modified: number | string;
}

interface SerializedGeometryPiece {
  geometryExpressId: number;
  geometryType: number;
  vertexByteOffset: number;
  vertexByteLength: number;
  indexByteOffset: number;
  indexByteLength: number;
  transform: number[];
  color: IfcGeometryAsset["pieces"][number]["color"];
  hasColor: boolean;
}

interface SerializedGeometryAsset {
  key: string;
  globalId: string;
  pieces: SerializedGeometryPiece[];
}

const iso = (value: string | Date): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

interface SerializedGeometryPayload {
  manifest: SerializedGeometryAsset[];
  bytes: Uint8Array;
}

const serializeGeometry = (assets: readonly IfcGeometryAsset[]): SerializedGeometryPayload => {
  const chunks: Buffer[] = [];
  let offset = 0;
  const manifest = assets.map((asset) => ({
    key: asset.key,
    globalId: asset.globalId,
    pieces: asset.pieces.map((piece) => {
      const vertices = Buffer.from(
        piece.vertexData.buffer, piece.vertexData.byteOffset, piece.vertexData.byteLength,
      );
      const indices = Buffer.from(
        piece.indexData.buffer, piece.indexData.byteOffset, piece.indexData.byteLength,
      );
      const serialized = {
        geometryExpressId: piece.geometryExpressId,
        geometryType: piece.geometryType,
        vertexByteOffset: offset,
        vertexByteLength: vertices.byteLength,
        indexByteOffset: offset + vertices.byteLength,
        indexByteLength: indices.byteLength,
        transform: [...piece.transform],
        color: { ...piece.color },
        hasColor: piece.hasColor,
      };
      chunks.push(vertices, indices);
      offset += vertices.byteLength + indices.byteLength;
      return serialized;
    }),
  }));
  return { manifest, bytes: Buffer.concat(chunks) };
};

const deserializeGeometry = (
  assets: SerializedGeometryAsset[],
  bytes: Uint8Array,
): IfcGeometryAsset[] => assets.map((asset) => ({
  key: asset.key,
  globalId: asset.globalId,
  pieces: asset.pieces.map((piece) => {
    const vertexBytes = Uint8Array.from(bytes.subarray(
      piece.vertexByteOffset, piece.vertexByteOffset + piece.vertexByteLength,
    ));
    const indexBytes = Uint8Array.from(bytes.subarray(
      piece.indexByteOffset, piece.indexByteOffset + piece.indexByteLength,
    ));
    if (vertexBytes.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0 ||
        indexBytes.byteLength % Uint32Array.BYTES_PER_ELEMENT !== 0) {
      throw new Error("Stored BIM geometry buffer has an invalid byte length");
    }
    return {
      geometryExpressId: piece.geometryExpressId,
      geometryType: piece.geometryType,
      vertexData: new Float32Array(vertexBytes.buffer),
      indexData: new Uint32Array(indexBytes.buffer),
      transform: [...piece.transform],
      color: { ...piece.color },
      hasColor: piece.hasColor,
    };
  }),
}));

const parseJson = <T>(value: T | string): T =>
  typeof value === "string" ? JSON.parse(value) as T : value;

const toModel = (row: ModelRow): BimModel => ({
  id: row.id,
  ownerId: row.owner_id,
  projectId: row.project_id,
  title: row.title,
  sourceDocumentId: row.source_document_id,
  currentRevisionId: row.current_revision_id,
  status: row.status,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const serializeFingerprintInput = (
  input: CommitBimRevisionInput,
  geometryManifest: SerializedGeometryAsset[],
  geometryChecksum: string,
): string => JSON.stringify({
  ownerId: input.ownerId,
  projectId: input.projectId,
  modelId: input.modelId,
  expectedCurrentRevisionId: input.expectedCurrentRevisionId,
  source: {
    fileName: input.source.fileName,
    sizeBytes: input.source.sizeBytes,
    lastModified: input.source.lastModified,
    checksum: input.source.checksum,
  },
  revision: input.revision,
  elements: input.elements,
  geometryManifest,
  geometryChecksum,
});

/**
 * PostgreSQL-backed durable BIM revision repository.
 *
 * The repository uses one SQL transaction for model/revision metadata, the
 * original IFC bytes, element index, geometry payload and idempotency record.
 * The caller must pass the owner identity derived from a verified server
 * session; accessControl is checked on every read/write.
 */
export class PostgresBimRevisionRepository implements BimRevisionRepository {
  private readonly pool: BimSqlPool;
  private readonly accessControl: BimRevisionAccessControl;
  private readonly checksum: (bytes: Uint8Array) => Promise<string>;
  private readonly maxSourceBytes: number;

  constructor(options: PostgresBimRevisionRepositoryOptions) {
    this.pool = options.pool;
    this.accessControl = options.accessControl;
    this.checksum = options.checksum;
    this.maxSourceBytes = options.maxSourceBytes ?? 100 * 1024 * 1024;
  }

  private async loadCommitted(
    client: BimSqlClient,
    ownerId: string,
    projectId: string,
    modelId: string,
    revisionId: string,
  ): Promise<{ model: BimModel; revision: BimModelRevision } | null> {
    const modelResult = await client.query<ModelRow>(
      `SELECT id, owner_id, project_id, title, source_document_id,
              current_revision_id, status, created_at, updated_at
         FROM bim_models
        WHERE owner_id = $1 AND project_id = $2 AND id = $3`,
      [ownerId, projectId, modelId],
    );
    const revisionResult = await client.query<RevisionRow>(
      `SELECT revision_json, elements_json, geometry_assets_json
         FROM bim_model_revisions
        WHERE owner_id = $1 AND project_id = $2 AND model_id = $3 AND revision_id = $4`,
      [ownerId, projectId, modelId, revisionId],
    );
    const modelRow = modelResult.rows[0];
    const revisionRow = revisionResult.rows[0];
    if (!modelRow || !revisionRow) return null;
    return {
      model: toModel(modelRow),
      revision: parseJson(revisionRow.revision_json),
    };
  }

  async commitImportedRevision(input: CommitBimRevisionInput): Promise<CommitBimRevisionResult> {
    if (input.revision.id.trim() === "" || input.revision.modelId !== input.modelId) {
      throw new Error("BIM revision identity does not match the target model");
    }
    if (input.source.bytes.byteLength <= 0 || input.source.bytes.byteLength > this.maxSourceBytes) {
      throw new Error("Original IFC source exceeds the configured persistence size limit");
    }
    if (input.source.bytes.byteLength !== input.source.sizeBytes) {
      throw new Error("Original IFC source size does not match its metadata");
    }
    const actualSourceChecksum = (await this.checksum(input.source.bytes.slice())).toLowerCase();
    if (
      actualSourceChecksum !== input.source.checksum.toLowerCase() ||
      actualSourceChecksum !== input.revision.sourceChecksum.toLowerCase()
    ) {
      throw new Error("Original IFC source bytes do not match the validated revision checksum");
    }

    const geometry = serializeGeometry(input.geometryAssets);
    const geometryChecksum = (await this.checksum(geometry.bytes)).toLowerCase();
    const fingerprintBytes = new TextEncoder().encode(
      serializeFingerprintInput(input, geometry.manifest, geometryChecksum),
    );
    const requestFingerprint = await this.checksum(fingerprintBytes);
    if (!/^[a-f0-9]{64}$/i.test(requestFingerprint)) {
      throw new Error("Idempotency fingerprint provider must return a SHA-256 hex digest");
    }

    const client = await this.pool.connect();
    let transactionOpen = false;
    try {
      await client.query("BEGIN");
      transactionOpen = true;
      if (this.accessControl.assertCanWriteWithinTransaction) {
        await this.accessControl.assertCanWriteWithinTransaction(client, input.ownerId, input.projectId, input.modelId);
      } else {
        await this.accessControl.assertCanWrite(input.ownerId, input.projectId, input.modelId);
      }

      // Serializes commits for one BIM model and idempotency scope.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1)),
                pg_advisory_xact_lock(hashtext($2))`,
        [
          `${input.ownerId}:${input.projectId}:${input.modelId}`,
          `${input.ownerId}:${input.projectId}:idempotency:${input.idempotencyKey}`,
        ],
      );

      const replay = await client.query<{
        request_fingerprint: string;
        model_id: string;
        revision_id: string;
      }>(
        `SELECT request_fingerprint, model_id, revision_id
           FROM bim_revision_idempotency
          WHERE owner_id = $1 AND project_id = $2 AND idempotency_key = $3`,
        [input.ownerId, input.projectId, input.idempotencyKey],
      );
      if (replay.rows[0]) {
        const existing = replay.rows[0];
        if (existing.request_fingerprint !== requestFingerprint) {
          throw new Error("Idempotency key was already used with a different BIM revision payload");
        }
        const committed = await this.loadCommitted(
          client, input.ownerId, input.projectId, existing.model_id, existing.revision_id,
        );
        if (!committed) throw new Error("Idempotency record points to a missing BIM revision");
        await client.query("COMMIT");
        transactionOpen = false;
        return { outcome: "replayed", ...committed };
      }

      const modelResult = await client.query<ModelRow>(
        `SELECT id, owner_id, project_id, title, source_document_id,
                current_revision_id, status, created_at, updated_at
           FROM bim_models
          WHERE owner_id = $1 AND project_id = $2 AND id = $3
          FOR UPDATE`,
        [input.ownerId, input.projectId, input.modelId],
      );
      const current = modelResult.rows[0];
      if (!current) {
        if (input.expectedCurrentRevisionId !== null) {
          throw new Error("BIM model revision conflict: model does not yet exist");
        }
        await client.query(
          `INSERT INTO bim_models
             (id, owner_id, project_id, title, source_document_id, current_revision_id, status, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, NULL, 'draft', $6, $6)`,
          [
            input.modelId, input.ownerId, input.projectId, input.source.fileName,
            input.revision.sourceDocumentId, input.revision.createdAt,
          ],
        );
      } else if (current.current_revision_id !== input.expectedCurrentRevisionId) {
        throw new Error("BIM model revision conflict: current revision changed; reload before saving");
      }

      const latestResult = await client.query<{ latest_revision: number | string }>(
        `SELECT COALESCE(MAX(revision_number), 0) AS latest_revision
           FROM bim_model_revisions
          WHERE owner_id = $1 AND project_id = $2 AND model_id = $3`,
        [input.ownerId, input.projectId, input.modelId],
      );
      const latestRevision = Number(latestResult.rows[0]?.latest_revision ?? 0);
      if (input.revision.revisionNumber !== latestRevision + 1) {
        throw new Error("BIM revision number conflict: the next revision number is no longer available");
      }

      await client.query(
        `INSERT INTO bim_model_revisions
           (owner_id, project_id, model_id, revision_id, revision_number,
            source_bytes, source_file_name, source_file_size, source_file_last_modified,
            revision_json, elements_json, geometry_assets_json, geometry_buffers)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13)`,
        [
          input.ownerId,
          input.projectId,
          input.modelId,
          input.revision.id,
          input.revision.revisionNumber,
          Buffer.from(input.source.bytes),
          input.source.fileName,
          input.source.sizeBytes,
          input.source.lastModified,
          JSON.stringify(input.revision),
          JSON.stringify(input.elements),
          JSON.stringify(geometry.manifest),
          Buffer.from(geometry.bytes),
        ],
      );

      const status = input.revision.status === "ready_with_warnings"
        ? "ready_with_warnings"
        : input.revision.status === "failed" ? "failed" : "ready";
      // A failed import is retained for diagnosis but must never replace a
      // previously usable current revision.
      await client.query(
        `UPDATE bim_models
            SET current_revision_id = CASE WHEN $4 THEN $5 ELSE current_revision_id END,
                status = CASE
                  WHEN $4 THEN $6
                  WHEN current_revision_id IS NULL THEN 'failed'
                  ELSE status
                END,
                updated_at = $7
          WHERE owner_id = $1 AND project_id = $2 AND id = $3`,
        [
          input.ownerId, input.projectId, input.modelId,
          status !== "failed", input.revision.id, status, input.revision.createdAt,
        ],
      );
      await client.query(
        `INSERT INTO bim_revision_idempotency
           (owner_id, project_id, idempotency_key, request_fingerprint, model_id, revision_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          input.ownerId, input.projectId, input.idempotencyKey, requestFingerprint,
          input.modelId, input.revision.id, input.revision.createdAt,
        ],
      );
      await client.query(
        `INSERT INTO bim_audit_events
           (owner_id, project_id, model_id, revision_id, event_type, event_payload, created_at)
         VALUES ($1, $2, $3, $4, 'bim.revision.committed', $5::jsonb, $6)`,
        [
          input.ownerId, input.projectId, input.modelId, input.revision.id,
          JSON.stringify({
            checksum: input.revision.sourceChecksum,
            schema: input.revision.ifcSchema,
            elementCount: input.revision.elementCount,
            status: input.revision.status,
          }),
          input.revision.createdAt,
        ],
      );

      const committed = await this.loadCommitted(
        client, input.ownerId, input.projectId, input.modelId, input.revision.id,
      );
      if (!committed) throw new Error("Committed BIM revision could not be reloaded");
      await client.query("COMMIT");
      transactionOpen = false;
      return { outcome: "created", ...committed };
    } catch (error) {
      if (transactionOpen) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listModels(ownerId: string, projectId: string): Promise<BimModel[]> {
    const client = await this.pool.connect();
    let transactionOpen = false;
    try {
      await client.query("BEGIN");
      transactionOpen = true;
      const result = await client.query<ModelRow>(
        `SELECT id, owner_id, project_id, title, source_document_id,
                current_revision_id, status, created_at, updated_at
           FROM bim_models
          WHERE owner_id = $1 AND project_id = $2
          ORDER BY updated_at DESC, id ASC`,
        [ownerId, projectId],
      );
      const accessible: BimModel[] = [];
      for (const row of result.rows) {
        try {
          if (this.accessControl.assertCanReadWithinTransaction) {
            await this.accessControl.assertCanReadWithinTransaction(client, ownerId, projectId, row.id);
          } else {
            await this.accessControl.assertCanRead(ownerId, projectId, row.id);
          }
          accessible.push(toModel(row));
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes("Forbidden")) throw error;
          // A model without current read permission is intentionally omitted.
        }
      }
      await client.query("COMMIT");
      transactionOpen = false;
      return accessible;
    } catch (error) {
      if (transactionOpen) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getRevision(
    ownerId: string,
    projectId: string,
    modelId: string,
    revisionId: string,
  ): Promise<{
    model: BimModel;
    revision: BimModelRevision;
    source: {
      fileName: string;
      sizeBytes: number;
      lastModified: number;
      checksum: string;
      bytes: Uint8Array;
    };
    elements: BimElement[];
    geometryAssets: IfcGeometryAsset[];
  } | null> {
    const client = await this.pool.connect();
    let transactionOpen = false;
    try {
      await client.query("BEGIN");
      transactionOpen = true;
      if (this.accessControl.assertCanReadWithinTransaction) {
        await this.accessControl.assertCanReadWithinTransaction(client, ownerId, projectId, modelId);
      } else {
        await this.accessControl.assertCanRead(ownerId, projectId, modelId);
      }
      const modelResult = await client.query<ModelRow>(
        `SELECT id, owner_id, project_id, title, source_document_id,
                current_revision_id, status, created_at, updated_at
           FROM bim_models
          WHERE owner_id = $1 AND project_id = $2 AND id = $3`,
        [ownerId, projectId, modelId],
      );
      const revisionResult = await client.query<RevisionRow>(
        `SELECT revision_json, elements_json, geometry_assets_json, geometry_buffers,
                source_bytes, source_file_name, source_file_size, source_file_last_modified
           FROM bim_model_revisions
          WHERE owner_id = $1 AND project_id = $2 AND model_id = $3 AND revision_id = $4`,
        [ownerId, projectId, modelId, revisionId],
      );
      const modelRow = modelResult.rows[0];
      const revisionRow = revisionResult.rows[0];
      if (!modelRow || !revisionRow) {
        await client.query("COMMIT");
        transactionOpen = false;
        return null;
      }
      const reopened = {
        model: toModel(modelRow),
        revision: parseJson(revisionRow.revision_json),
        source: {
          fileName: revisionRow.source_file_name,
          sizeBytes: Number(revisionRow.source_file_size),
          lastModified: Number(revisionRow.source_file_last_modified),
          checksum: parseJson(revisionRow.revision_json).sourceChecksum,
          bytes: new Uint8Array(revisionRow.source_bytes),
        },
        elements: parseJson(revisionRow.elements_json),
        geometryAssets: deserializeGeometry(
          parseJson(revisionRow.geometry_assets_json), revisionRow.geometry_buffers,
        ),
      };
      await client.query("COMMIT");
      transactionOpen = false;
      return reopened;
    } catch (error) {
      if (transactionOpen) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
