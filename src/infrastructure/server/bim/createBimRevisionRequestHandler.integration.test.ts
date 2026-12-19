// @vitest-environment node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { IfcAPI } from "web-ifc";
import { describe, expect, it } from "vitest";
import type { BimElement, BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import type {
  BimRevisionRepository,
  CommitBimRevisionInput,
  CommitBimRevisionResult,
} from "@/application/ports/BimRevisionRepository";
import { WebIfcParserAdapter, type WebIfcApi } from "@/infrastructure/bim/WebIfcParserAdapter";
import { createBimRevisionRequestHandler } from "./createBimRevisionRequestHandler";

class IsolatedRevisionRepository implements BimRevisionRepository {
  private readonly models = new Map<string, BimModel>();
  private readonly revisions = new Map<string, {
    model: BimModel;
    revision: BimModelRevision;
    source: { fileName: string; sizeBytes: number; lastModified: number; checksum: string; bytes: Uint8Array };
    elements: BimElement[];
    geometryAssets: IfcGeometryAsset[];
  }>();

  async listModels(ownerId: string, projectId: string): Promise<BimModel[]> {
    return [...this.models.values()].filter((model) => model.ownerId === ownerId && model.projectId === projectId);
  }

  async commitImportedRevision(input: CommitBimRevisionInput): Promise<CommitBimRevisionResult> {
    const key = input.modelId;
    const existing = this.models.get(key);
    const currentRevisionId = existing?.currentRevisionId ?? null;
    if (currentRevisionId !== input.expectedCurrentRevisionId) {
      throw new Error("BIM revision conflict: expected current revision does not match");
    }
    const model: BimModel = {
      id: input.modelId,
      ownerId: input.ownerId,
      projectId: input.projectId,
      title: input.source.fileName,
      sourceDocumentId: input.revision.sourceDocumentId,
      currentRevisionId: input.revision.id,
      status: input.revision.status === "failed" ? "failed" : input.revision.status === "ready_with_warnings" ? "ready_with_warnings" : "ready",
      createdAt: existing?.createdAt ?? input.revision.createdAt,
      updatedAt: input.revision.createdAt,
    };
    this.models.set(key, model);
    this.revisions.set(input.revision.id, {
      model,
      revision: input.revision,
      source: { ...input.source, bytes: input.source.bytes.slice() },
      elements: input.elements.map((element) => structuredClone(element)),
      geometryAssets: input.geometryAssets.map((asset) => ({
        ...asset,
        pieces: asset.pieces.map((piece) => ({
          ...piece,
          vertexData: piece.vertexData.slice(),
          indexData: piece.indexData.slice(),
          transform: [...piece.transform],
          color: { ...piece.color },
        })),
      })),
    });
    return { outcome: "created", model, revision: input.revision };
  }

  async getRevision(ownerId: string, projectId: string, modelId: string, revisionId: string) {
    const stored = this.revisions.get(revisionId);
    if (!stored || stored.model.ownerId !== ownerId || stored.model.projectId !== projectId || stored.model.id !== modelId) {
      return null;
    }
    return {
      ...stored,
      source: { ...stored.source, bytes: stored.source.bytes.slice() },
    };
  }
}

const checksum = async (bytes: Uint8Array): Promise<string> =>
  createHash("sha256").update(bytes).digest("hex");

describe("BIM HTTP revision lifecycle with real IFC parser", () => {
  it("uploads, persists, reopens and commits a subsequent revision through authenticated HTTP routes", async () => {
    const bytes = new Uint8Array(await readFile(new URL("../../bim/fixtures/ifc2x3-block.ifc", import.meta.url)));
    const api = new IfcAPI();
    const parser = new WebIfcParserAdapter({
      api: api as unknown as WebIfcApi,
      wasmPath: fileURLToPath(new URL("../../../../node_modules/web-ifc/", import.meta.url)),
    });
    const repository = new IsolatedRevisionRepository();
    const handler = createBimRevisionRequestHandler({
      authenticator: { authenticate: async () => ({ ownerId: "integration-owner" }) },
      revisions: repository,
      parser,
      checksum,
    });
    const base = "https://buildverse.test/api/v1/bim";
    const modelId = "integration-model";
    const projectId = "integration-project";

    const upload = async (revisionId: string, revisionNumber: number, expectedCurrentRevisionId: string | null) => {
      const form = new FormData();
      form.set("metadata", JSON.stringify({
        projectId,
        revisionId,
        revisionNumber,
        sourceDocumentId: "integration-source",
        sourceDocumentRevisionId: revisionId,
        expectedCurrentRevisionId,
        fileName: "ifc2x3-block.ifc",
        fileLastModified: 1_797_700_000_000,
        createdAt: new Date(Date.UTC(2026, 11, 19, 17, revisionNumber)).toISOString(),
      }));
      form.set("sourceFile", new Blob([bytes.slice().buffer], { type: "application/x-step" }), "ifc2x3-block.ifc");
      return handler(new Request(`${base}/models/${modelId}/revisions`, {
        method: "POST",
        headers: { "Idempotency-Key": `integration-request-${revisionNumber}` },
        body: form,
      }));
    };

    const first = await upload("integration-revision-1", 1, null);
    expect(first.status).toBe(201);
    expect((await first.json() as { revision: BimModelRevision }).revision.revisionNumber).toBe(1);

    const list = await handler(new Request(`${base}/models?projectId=${projectId}`));
    expect(list.status).toBe(200);
    expect((await list.json() as { models: BimModel[] }).models[0].currentRevisionId).toBe("integration-revision-1");

    const reopened = await handler(new Request(
      `${base}/models/${modelId}/revisions/integration-revision-1?projectId=${projectId}`,
    ));
    expect(reopened.status).toBe(200);
    const reopenedPayload = await reopened.json() as {
      revision: BimModelRevision;
      elements: BimElement[];
      geometryAssets: Array<{ globalId: string; pieces: Array<{ vertexData: number[]; indexData: number[] }> }>;
      source: { sizeBytes: number; checksum: string };
    };
    expect(reopenedPayload.revision.id).toBe("integration-revision-1");
    // The IFC contains both an IfcProject spatial root and a product. Assert the
    // product explicitly instead of assuming the parser returns only one element.
    expect(reopenedPayload.elements).toEqual(expect.arrayContaining([
      expect.objectContaining({
        globalId: "0000000000000000000001",
        ifcType: expect.stringMatching(/IFCBUILDINGELEMENTPROXY/i),
      }),
    ]));
    expect(reopenedPayload.geometryAssets).toEqual(expect.arrayContaining([
      expect.objectContaining({
        globalId: "0000000000000000000001",
        pieces: expect.arrayContaining([
          expect.objectContaining({ vertexData: expect.arrayContaining([expect.any(Number)]) }),
        ]),
      }),
    ]));

    const source = await handler(new Request(
      `${base}/models/${modelId}/revisions/integration-revision-1/source?projectId=${projectId}`,
    ));
    expect(source.status).toBe(200);
    const restoredBytes = new Uint8Array(await source.arrayBuffer());
    expect(await checksum(restoredBytes)).toBe(reopenedPayload.source.checksum);
    expect([...restoredBytes]).toEqual([...bytes]);

    const second = await upload("integration-revision-2", 2, "integration-revision-1");
    expect(second.status).toBe(201);
    const secondPayload = await second.json() as { revision: BimModelRevision };
    expect(secondPayload.revision.revisionNumber).toBe(2);

    const finalList = await handler(new Request(`${base}/models?projectId=${projectId}`));
    const finalModels = (await finalList.json() as { models: BimModel[] }).models;
    expect(finalModels).toHaveLength(1);
    expect(finalModels[0].currentRevisionId).toBe("integration-revision-2");

    const oldRevision = await repository.getRevision(
      "integration-owner", projectId, modelId, "integration-revision-1",
    );
    expect(oldRevision?.revision.revisionNumber).toBe(1);
    const currentRevision = await repository.getRevision(
      "integration-owner", projectId, modelId, "integration-revision-2",
    );
    expect(currentRevision?.revision.revisionNumber).toBe(2);
  });
});
