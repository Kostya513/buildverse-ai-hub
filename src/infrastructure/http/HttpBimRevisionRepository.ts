import type { BimElement, BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type {
  BimRevisionRepository,
  CommitBimRevisionInput,
  CommitBimRevisionResult,
  StoredBimSource,
} from "@/application/ports/BimRevisionRepository";

interface GeometryPieceWire {
  geometryExpressId: number;
  geometryType: number;
  vertexData: number[];
  indexData: number[];
  transform: number[];
  color: IfcGeometryAsset["pieces"][number]["color"];
  hasColor: boolean;
}

interface GeometryAssetWire {
  key: string;
  globalId: string;
  pieces: GeometryPieceWire[];
}

interface RevisionResponse {
  model: BimModel;
  revision: BimModelRevision;
  source: Omit<StoredBimSource, "bytes">;
  elements: BimElement[];
  geometryAssets: GeometryAssetWire[];
}

export interface HttpBimRevisionRepositoryOptions {
  basePath?: string;
  fetcher?: typeof fetch;
  csrfToken?: () => string | null;
}

export class BimRevisionApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "BimRevisionApiError";
  }
}

const hydrateGeometry = (assets: GeometryAssetWire[]): IfcGeometryAsset[] =>
  assets.map((asset) => ({
    key: asset.key,
    globalId: asset.globalId,
    pieces: asset.pieces.map((piece) => ({
      geometryExpressId: piece.geometryExpressId,
      geometryType: piece.geometryType,
      vertexData: new Float32Array(piece.vertexData),
      indexData: new Uint32Array(piece.indexData),
      transform: [...piece.transform],
      color: { ...piece.color },
      hasColor: piece.hasColor,
    })),
  }));

/**
 * Browser adapter for the authenticated BIM API. It sends the original IFC
 * bytes only; the server must parse and validate them again before commit.
 * It never falls back to localStorage or a local demo repository.
 */
export class HttpBimRevisionRepository implements BimRevisionRepository {
  private readonly basePath: string;
  private readonly fetcher: typeof fetch;
  private readonly csrfToken: () => string | null;

  constructor(options: HttpBimRevisionRepositoryOptions = {}) {
    this.basePath = (options.basePath ?? "/api/v1/bim").replace(/\/$/, "");
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.csrfToken = options.csrfToken ?? (() => null);
  }

  private async json<T>(url: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetcher(url, {
      ...init,
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json", ...init.headers },
    });
    if (!response.ok) {
      let message = `BIM API request failed (${response.status})`;
      let code: string | undefined;
      try {
        const payload: unknown = await response.json();
        if (payload && typeof payload === "object") {
          const record = payload as Record<string, unknown>;
          if (typeof record.message === "string") message = record.message;
          if (typeof record.code === "string") code = record.code;
        }
      } catch {
        // Keep the status-based message for non-JSON responses.
      }
      throw new BimRevisionApiError(message, response.status, code);
    }
    return response.json() as Promise<T>;
  }

  async listModels(_ownerId: string, projectId: string): Promise<BimModel[]> {
    const params = new URLSearchParams({ projectId });
    const payload = await this.json<{ models: BimModel[] }>(`${this.basePath}/models?${params.toString()}`);
    return payload.models;
  }

  async commitImportedRevision(input: CommitBimRevisionInput): Promise<CommitBimRevisionResult> {
    const csrfToken = this.csrfToken();
    if (!csrfToken) throw new BimRevisionApiError("A valid CSRF token is required to save a BIM revision", 403, "CSRF_REQUIRED");
    const form = new FormData();
    form.set("metadata", JSON.stringify({
      projectId: input.projectId,
      revisionId: input.revision.id,
      revisionNumber: input.revision.revisionNumber,
      sourceDocumentId: input.revision.sourceDocumentId,
      sourceDocumentRevisionId: input.revision.sourceDocumentRevisionId,
      expectedCurrentRevisionId: input.expectedCurrentRevisionId,
      fileName: input.source.fileName,
      fileLastModified: input.source.lastModified,
      createdAt: input.revision.createdAt,
    }));
    form.set("sourceFile", new Blob([input.source.bytes.slice().buffer], { type: "application/x-step" }), input.source.fileName);
    const path = `${this.basePath}/models/${encodeURIComponent(input.modelId)}/revisions`;
    return this.json<CommitBimRevisionResult>(path, {
      method: "POST",
      headers: { "Idempotency-Key": input.idempotencyKey, "x-csrf-token": csrfToken },
      body: form,
    });
  }

  async getRevision(
    ownerId: string,
    projectId: string,
    modelId: string,
    revisionId: string,
  ): Promise<{
    model: BimModel;
    revision: BimModelRevision;
    source: StoredBimSource;
    elements: BimElement[];
    geometryAssets: IfcGeometryAsset[];
  } | null> {
    // ownerId is deliberately not sent; the server derives it from the verified session.
    void ownerId;
    const base = `${this.basePath}/models/${encodeURIComponent(modelId)}/revisions/${encodeURIComponent(revisionId)}`;
    const params = new URLSearchParams({ projectId });
    let details: RevisionResponse;
    try {
      details = await this.json<RevisionResponse>(`${base}?${params.toString()}`);
    } catch (error) {
      if (error instanceof BimRevisionApiError && error.status === 404) return null;
      throw error;
    }
    const sourceResponse = await this.fetcher(`${base}/source?${params.toString()}`, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/octet-stream" },
    });
    if (!sourceResponse.ok) {
      throw new BimRevisionApiError(`BIM source retrieval failed (${sourceResponse.status})`, sourceResponse.status);
    }
    const bytes = new Uint8Array(await sourceResponse.arrayBuffer());
    if (bytes.byteLength !== details.source.sizeBytes) {
      throw new Error("Stored IFC source size does not match its server metadata");
    }
    return {
      model: details.model,
      revision: details.revision,
      source: { ...details.source, bytes },
      elements: details.elements,
      geometryAssets: hydrateGeometry(details.geometryAssets),
    };
  }
}
