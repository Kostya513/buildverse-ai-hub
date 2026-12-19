import { z } from "zod";
import type { IfcParser, IfcGeometryAsset } from "@/application/ports/IfcParser";
import type { BimRevisionRepository } from "@/application/ports/BimRevisionRepository";
import { sanitizeDocumentFileName } from "@/application/ports/DocumentStorage";
import { importIfcModel } from "@/application/use-cases/ImportIfcModel";
import { persistImportedBimRevision } from "@/application/use-cases/PersistImportedBimRevision";

export interface BimAuthenticatedSession {
  /** Tenant/owner identity obtained from the verified server-side session. */
  ownerId: string;
}

export interface BimSessionAuthenticator {
  /**
   * Must validate the secure session cookie. For write requests it must also
   * enforce the deployment's CSRF/origin policy. Never trust owner IDs in forms.
   */
  authenticate(request: Request, intent: "read" | "write"): Promise<BimAuthenticatedSession | null>;
}

export interface BimRevisionRequestHandlerOptions {
  authenticator: BimSessionAuthenticator;
  revisions: BimRevisionRepository;
  parser: IfcParser;
  checksum: (bytes: Uint8Array) => Promise<string>;
  now?: () => string;
  maxFileBytes?: number;
}

const metadataSchema = z.object({
  projectId: z.string().trim().min(1).max(128),
  revisionId: z.string().trim().min(1).max(128),
  revisionNumber: z.number().int().positive(),
  sourceDocumentId: z.string().trim().min(1).max(128),
  sourceDocumentRevisionId: z.string().trim().min(1).max(128),
  expectedCurrentRevisionId: z.string().nullable(),
  fileName: z.string().trim().min(1).max(180),
  fileLastModified: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
});

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const errorResponse = (error: unknown): Response => {
  const message = error instanceof Error ? error.message : "BIM request failed";
  if (/Forbidden|not authorized|permission denied/i.test(message)) {
    return json({ code: "BIM_FORBIDDEN", message: "You do not have permission to access this project." }, 403);
  }
  if (/conflict|idempotency key/i.test(message)) {
    return json({ code: "BIM_REVISION_CONFLICT", message }, 409);
  }
  if (/exceeds.*size|too large|file is empty/i.test(message)) {
    return json({ code: "BIM_FILE_TOO_LARGE", message }, 413);
  }
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return json({ code: "BIM_REQUEST_INVALID", message: "BIM request metadata is invalid." }, 400);
  }
  if (/IFC|GlobalId|checksum|schema|header|source bytes|revision number/i.test(message)) {
    return json({ code: "BIM_IMPORT_INVALID", message }, 422);
  }
  return json({ code: "BIM_INTERNAL_ERROR", message: "BIM operation failed. Please retry or contact support." }, 500);
};

const serializeGeometry = (assets: IfcGeometryAsset[]) => assets.map((asset) => ({
  key: asset.key,
  globalId: asset.globalId,
  pieces: asset.pieces.map((piece) => ({
    geometryExpressId: piece.geometryExpressId,
    geometryType: piece.geometryType,
    vertexData: Array.from(piece.vertexData),
    indexData: Array.from(piece.indexData),
    transform: [...piece.transform],
    color: { ...piece.color },
    hasColor: piece.hasColor,
  })),
}));

const readLimitedBody = async (request: Request, maxBytes: number): Promise<Uint8Array> => {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("BIM upload body is missing");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("BIM upload exceeds the request size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

const decodePath = (pathname: string): string[] | null => {
  try {
    return pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  } catch {
    return null;
  }
};

/**
 * Framework-neutral Node Fetch API handler. Mount it at the production
 * server's /api/v1/bim route. Auth/session and project ACL implementations
 * are mandatory dependencies; missing auth is never replaced with demo access.
 */
export const createBimRevisionRequestHandler = (options: BimRevisionRequestHandlerOptions) => {
  const now = options.now ?? (() => new Date().toISOString());
  const maxFileBytes = options.maxFileBytes ?? 100 * 1024 * 1024;
  const maxRequestBytes = maxFileBytes + 1024 * 1024;

  return async (request: Request): Promise<Response> => {
    const parts = decodePath(new URL(request.url).pathname);
    if (!parts || parts[0] !== "api" || parts[1] !== "v1" || parts[2] !== "bim" || parts[3] !== "models") {
      return json({ code: "BIM_ROUTE_NOT_FOUND", message: "Route not found" }, 404);
    }
    if (request.method === "GET" && parts.length === 4) {
      const session = await options.authenticator.authenticate(request, "read");
      if (!session?.ownerId) return json({ code: "AUTH_REQUIRED", message: "Authentication required" }, 401);
      const projectId = new URL(request.url).searchParams.get("projectId")?.trim();
      if (!projectId) return json({ code: "BIM_PROJECT_REQUIRED", message: "Project ID is required" }, 400);
      try {
        return json({ models: await options.revisions.listModels(session.ownerId, projectId) });
      } catch (error) {
        return errorResponse(error);
      }
    }

    const modelId = parts[4];
    if (!modelId) return json({ code: "BIM_MODEL_REQUIRED", message: "Model ID is required" }, 400);

    if (request.method === "POST" && parts.length === 6 && parts[5] === "revisions") {
      const session = await options.authenticator.authenticate(request, "write");
      if (!session?.ownerId) return json({ code: "AUTH_REQUIRED", message: "Authentication required" }, 401);
      try {
        if (!request.headers.get("content-type")?.toLowerCase().includes("multipart/form-data")) {
          return json({ code: "BIM_MULTIPART_REQUIRED", message: "A multipart IFC upload is required" }, 415);
        }
        const contentLength = Number(request.headers.get("content-length"));
        if (Number.isFinite(contentLength) && contentLength > maxRequestBytes) {
          return json({ code: "BIM_FILE_TOO_LARGE", message: "IFC upload exceeds the server request size limit" }, 413);
        }
        // Enforce a streaming request-body limit before multipart parsing allocates the upload.
        const requestBytes = await readLimitedBody(request, maxRequestBytes);
        const uploadRequest = new Request(request.url, {
          method: "POST",
          headers: request.headers,
          body: new Blob([requestBytes.buffer]),
        });
        const form = await uploadRequest.formData();
        const rawMetadata = form.get("metadata");
        const sourceFile = form.get("sourceFile");
        if (typeof rawMetadata !== "string" || !sourceFile || typeof sourceFile === "string" ||
            typeof sourceFile.arrayBuffer !== "function" || typeof sourceFile.size !== "number") {
          return json({ code: "BIM_UPLOAD_INVALID", message: "IFC file or revision metadata is missing" }, 400);
        }
        const metadata = metadataSchema.parse(JSON.parse(rawMetadata));
        const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
        if (!idempotencyKey) return json({ code: "IDEMPOTENCY_REQUIRED", message: "Idempotency-Key is required" }, 400);
        if (sourceFile.size <= 0 || sourceFile.size > maxFileBytes) {
          return json({ code: "BIM_FILE_TOO_LARGE", message: "IFC file is empty or exceeds the server size limit" }, 413);
        }
        const sourceBytes = new Uint8Array(await sourceFile.arrayBuffer());
        const imported = await importIfcModel({
          bytes: sourceBytes,
          modelRevisionId: metadata.revisionId,
          includeGeometry: true,
        }, {
          parser: options.parser,
          checksum: options.checksum,
        });
        const result = await persistImportedBimRevision({
          ownerId: session.ownerId,
          projectId: metadata.projectId,
          modelId,
          revisionId: metadata.revisionId,
          revisionNumber: metadata.revisionNumber,
          sourceDocumentId: metadata.sourceDocumentId,
          sourceDocumentRevisionId: metadata.sourceDocumentRevisionId,
          fileName: sanitizeDocumentFileName(metadata.fileName),
          fileLastModified: metadata.fileLastModified,
          sourceBytes,
          imported,
          expectedCurrentRevisionId: metadata.expectedCurrentRevisionId,
          idempotencyKey,
          createdAt: metadata.createdAt,
        }, {
          revisions: options.revisions,
          checksum: options.checksum,
        });
        return json(result, result.outcome === "created" ? 201 : 200);
      } catch (error) {
        return errorResponse(error);
      }
    }

    if (request.method === "GET" && parts.length === 7 && parts[5] === "revisions") {
      const session = await options.authenticator.authenticate(request, "read");
      if (!session?.ownerId) return json({ code: "AUTH_REQUIRED", message: "Authentication required" }, 401);
      const projectId = new URL(request.url).searchParams.get("projectId")?.trim();
      if (!projectId) return json({ code: "BIM_PROJECT_REQUIRED", message: "Project ID is required" }, 400);
      try {
        const stored = await options.revisions.getRevision(session.ownerId, projectId, modelId, parts[6]);
        if (!stored) return json({ code: "BIM_REVISION_NOT_FOUND", message: "BIM revision not found" }, 404);
        return json({
          model: stored.model,
          revision: stored.revision,
          source: {
            fileName: stored.source.fileName,
            sizeBytes: stored.source.sizeBytes,
            lastModified: stored.source.lastModified,
            checksum: stored.source.checksum,
          },
          elements: stored.elements,
          geometryAssets: serializeGeometry(stored.geometryAssets),
        });
      } catch (error) {
        return errorResponse(error);
      }
    }

    if (request.method === "GET" && parts.length === 8 && parts[5] === "revisions" && parts[7] === "source") {
      const session = await options.authenticator.authenticate(request, "read");
      if (!session?.ownerId) return json({ code: "AUTH_REQUIRED", message: "Authentication required" }, 401);
      const projectId = new URL(request.url).searchParams.get("projectId")?.trim();
      if (!projectId) return json({ code: "BIM_PROJECT_REQUIRED", message: "Project ID is required" }, 400);
      try {
        const stored = await options.revisions.getRevision(session.ownerId, projectId, modelId, parts[6]);
        if (!stored) return json({ code: "BIM_REVISION_NOT_FOUND", message: "BIM revision not found" }, 404);
        const actualChecksum = (await options.checksum(stored.source.bytes.slice())).toLowerCase();
        if (actualChecksum !== stored.source.checksum.toLowerCase()) {
          throw new Error("Stored IFC source integrity check failed");
        }
        const safeFileName = sanitizeDocumentFileName(stored.source.fileName).replace(/["\\r\\n]/g, "_");
        return new Response(new Blob([stored.source.bytes.slice().buffer]), {
          status: 200,
          headers: {
            "Content-Type": "application/x-step",
            "Content-Length": String(stored.source.sizeBytes),
            "Content-Disposition": `attachment; filename="${safeFileName}"`,
            "Cache-Control": "private, no-store",
          },
        });
      } catch (error) {
        return errorResponse(error);
      }
    }

    return json({ code: "BIM_ROUTE_NOT_FOUND", message: "Route not found" }, 404);
  };
};
