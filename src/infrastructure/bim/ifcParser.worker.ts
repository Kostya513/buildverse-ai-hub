import type { IfcParseInput, IfcParseResult } from "@/application/ports/IfcParser";
import { createWebIfcParser } from "./createWebIfcParser";

type WorkerRequest = {
  id: string;
  bytes: ArrayBuffer;
  modelRevisionId: string;
  includeGeometry?: boolean;
};

type WorkerResponse =
  | { id: string; type: "progress"; progress: { phase: string; completed: number; total: number } }
  | { id: string; type: "result"; result: IfcParseResult }
  | { id: string; type: "error"; message: string; name?: string };

const workerScope = self as unknown as {
  addEventListener: (type: "message", listener: (event: MessageEvent<WorkerRequest>) => void) => void;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

const transferablesFor = (result: IfcParseResult): Transferable[] => {
  const transferables: Transferable[] = [];
  for (const asset of result.geometryAssets ?? []) {
    for (const piece of asset.pieces) {
      transferables.push(piece.vertexData.buffer, piece.indexData.buffer);
    }
  }
  return transferables;
};

workerScope.addEventListener("message", async (event) => {
  const request = event.data;
  if (!request || !request.id || !(request.bytes instanceof ArrayBuffer)) return;
  try {
    const input: IfcParseInput = {
      bytes: new Uint8Array(request.bytes),
      modelRevisionId: request.modelRevisionId,
      includeGeometry: request.includeGeometry,
      onProgress: (progress) => {
        const response: WorkerResponse = { id: request.id, type: "progress", progress };
        workerScope.postMessage(response);
      },
    };
    const result = await createWebIfcParser().parse(input);
    const response: WorkerResponse = { id: request.id, type: "result", result };
    workerScope.postMessage(response, transferablesFor(result));
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error("IFC worker failed");
    const response: WorkerResponse = { id: request.id, type: "error", message: error.message, name: error.name };
    workerScope.postMessage(response);
  }
});
