// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { WorkerIfcParser } from "./WorkerIfcParser";

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  respond(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

describe("WorkerIfcParser", () => {
  it("transfers a private byte copy and returns worker progress/results", async () => {
    const worker = new FakeWorker();
    const parser = new WorkerIfcParser(() => worker);
    const source = new Uint8Array([1, 2, 3]);
    const progress = vi.fn();
    const promise = parser.parse({ bytes: source, modelRevisionId: "revision-1", onProgress: progress });
    const request = worker.postMessage.mock.calls[0][0] as { id: string; bytes: ArrayBuffer };
    expect([...new Uint8Array(request.bytes)]).toEqual([1, 2, 3]);
    expect(source).toEqual(new Uint8Array([1, 2, 3]));
    worker.respond({ id: request.id, type: "progress", progress: { phase: "geometry", completed: 1, total: 1 } });
    worker.respond({ id: request.id, type: "result", result: { schema: "IFC4", importer: "web-ifc", importerVersion: "0.0.81", elements: [], validationIssues: [], spatialRootGlobalIds: [] } });
    await expect(promise).resolves.toMatchObject({ schema: "IFC4" });
    expect(progress).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("terminates parsing immediately when the caller aborts", async () => {
    const worker = new FakeWorker();
    const controller = new AbortController();
    const parser = new WorkerIfcParser(() => worker);
    const promise = parser.parse({ bytes: new Uint8Array([1]), modelRevisionId: "revision-1", signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("rejects worker-reported parser errors", async () => {
    const worker = new FakeWorker();
    const parser = new WorkerIfcParser(() => worker);
    const promise = parser.parse({ bytes: new Uint8Array([1]), modelRevisionId: "revision-1" });
    const request = worker.postMessage.mock.calls[0][0] as { id: string };
    worker.respond({ id: request.id, type: "error", name: "RangeError", message: "Invalid IFC data" });
    await expect(promise).rejects.toMatchObject({ name: "RangeError", message: "Invalid IFC data" });
  });
});
