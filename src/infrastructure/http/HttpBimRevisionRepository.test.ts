import { describe, expect, it, vi } from "vitest";
import { HttpBimRevisionRepository, BimRevisionApiError } from "./HttpBimRevisionRepository";
import type { BimModel } from "@/domain/bim/BimModel";
import type { CommitBimRevisionInput } from "@/application/ports/BimRevisionRepository";

describe("HttpBimRevisionRepository", () => {
  it("lists models for the selected project using the authenticated server session", async () => {
    const models = [{ id: "model-1", projectId: "project-1" }] as BimModel[];
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ models }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    const repository = new HttpBimRevisionRepository({ fetcher });

    await expect(repository.listModels("browser-owner-is-not-sent", "project-1")).resolves.toEqual(models);

    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("/api/v1/bim/models?projectId=project-1");
    expect(init?.credentials).toBe("include");
    expect(init?.cache).toBe("no-store");
    expect(init?.headers).toMatchObject({ Accept: "application/json" });
    expect(String(url)).not.toContain("owner");
  });

  it("preserves server authorization failures instead of returning an empty model list", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      message: "Project access denied",
      code: "PROJECT_FORBIDDEN",
    }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    }));
    const repository = new HttpBimRevisionRepository({ fetcher });

    await expect(repository.listModels("user-1", "project-1")).rejects.toMatchObject({
      name: "BimRevisionApiError",
      status: 403,
      code: "PROJECT_FORBIDDEN",
      message: "Project access denied",
    } satisfies Partial<BimRevisionApiError>);
  });

  it("uploads the original IFC with CSRF and idempotency headers without sending browser owner identity", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(JSON.stringify({
        outcome: "created",
        model: { id: "model-1" },
        revision: { id: "revision-1" },
      }), { status: 201, headers: { "Content-Type": "application/json" } });
    });
    const repository = new HttpBimRevisionRepository({
      fetcher,
      csrfToken: () => "csrf-token",
    });
    const input = {
      ownerId: "browser-owner-must-not-be-sent",
      projectId: "project-1",
      modelId: "model/1",
      expectedCurrentRevisionId: null,
      idempotencyKey: "ifc-save-1",
      source: {
        fileName: "building.ifc",
        sizeBytes: 4,
        lastModified: 100,
        checksum: "a".repeat(64),
        bytes: new Uint8Array([1, 2, 3, 4]),
      },
      revision: {
        id: "revision-1",
        revisionNumber: 1,
        sourceDocumentId: "document-1",
        sourceDocumentRevisionId: "document-rev-1",
        createdAt: "2026-12-19T10:00:00.000Z",
      },
    } as CommitBimRevisionInput;

    await expect(repository.commitImportedRevision(input)).resolves.toMatchObject({
      outcome: "created",
      revision: { id: "revision-1" },
    });

    expect(capturedUrl).toBe("/api/v1/bim/models/model%2F1/revisions");
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.credentials).toBe("include");
    expect(capturedInit?.cache).toBe("no-store");
    expect(capturedInit?.headers).toMatchObject({
      "Idempotency-Key": "ifc-save-1",
      "x-csrf-token": "csrf-token",
    });
    expect(capturedInit?.headers).not.toHaveProperty("Content-Type");
    const form = capturedInit?.body as FormData;
    const metadata = JSON.parse(String(form.get("metadata"))) as Record<string, unknown>;
    expect(metadata).toMatchObject({
      projectId: "project-1",
      revisionId: "revision-1",
      expectedCurrentRevisionId: null,
      fileName: "building.ifc",
    });
    expect(JSON.stringify(metadata)).not.toContain("browser-owner");
    const uploaded = form.get("sourceFile");
    expect(uploaded).toBeInstanceOf(Blob);
    expect((uploaded as Blob).size).toBe(4);
    const uploadedBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(uploaded as Blob);
    });
    expect(new Uint8Array(uploadedBytes)).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it("refuses a write before network access when the CSRF token is unavailable", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const repository = new HttpBimRevisionRepository({ fetcher });
    const input = {
      projectId: "project-1",
      modelId: "model-1",
      idempotencyKey: "save-1",
      source: { fileName: "building.ifc", sizeBytes: 1, lastModified: 0, checksum: "a".repeat(64), bytes: new Uint8Array([1]) },
      revision: { id: "revision-1" },
    } as CommitBimRevisionInput;
    await expect(repository.commitImportedRevision(input)).rejects.toMatchObject({
      status: 403,
      code: "CSRF_REQUIRED",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("reopens revision metadata, original IFC bytes and typed geometry buffers", async () => {
    const sourceBytes = new Uint8Array([10, 20, 30, 40]);
    const details = {
      model: { id: "model-1", projectId: "project-1" },
      revision: { id: "revision-1", modelId: "model-1" },
      source: {
        fileName: "building.ifc",
        sizeBytes: sourceBytes.byteLength,
        lastModified: 100,
        checksum: "a".repeat(64),
      },
      elements: [{ globalId: "0A1_b2C3d4E5f6G7h8I9jK", ifcType: "IfcWall" }],
      geometryAssets: [{
        key: "wall-geometry",
        globalId: "0A1_b2C3d4E5f6G7h8I9jK",
        pieces: [{
          geometryExpressId: 7,
          geometryType: 0,
          vertexData: [0, 1, 2, 3, 4, 5],
          indexData: [0, 1, 2],
          transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          color: { x: 0.2, y: 0.3, z: 0.4, w: 1 },
          hasColor: true,
        }],
      }],
    };
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(details), {
        status: 200, headers: { "Content-Type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(sourceBytes, {
        status: 200, headers: { "Content-Type": "application/octet-stream" },
      }));
    const repository = new HttpBimRevisionRepository({ fetcher });

    const reopened = await repository.getRevision(
      "browser-owner-is-not-sent", "project-1", "model-1", "revision-1",
    );

    expect(reopened?.source.bytes).toEqual(sourceBytes);
    expect(reopened?.source.checksum).toBe("a".repeat(64));
    expect(reopened?.elements[0].globalId).toBe("0A1_b2C3d4E5f6G7h8I9jK");
    expect(reopened?.geometryAssets[0].pieces[0].vertexData).toBeInstanceOf(Float32Array);
    expect(reopened?.geometryAssets[0].pieces[0].indexData).toBeInstanceOf(Uint32Array);
    expect(Array.from(reopened?.geometryAssets[0].pieces[0].vertexData ?? [])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(Array.from(reopened?.geometryAssets[0].pieces[0].indexData ?? [])).toEqual([0, 1, 2]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[0][0])).toContain("projectId=project-1");
    expect(String(fetcher.mock.calls[1][0])).toContain("/source?projectId=project-1");
    expect(fetcher.mock.calls.every(([url]) => !String(url).includes("browser-owner"))).toBe(true);
    expect(fetcher.mock.calls[1][1]?.credentials).toBe("include");
    expect(fetcher.mock.calls[1][1]?.cache).toBe("no-store");
  });
});
