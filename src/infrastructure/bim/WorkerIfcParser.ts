import type { IfcParser, IfcParseInput, IfcParseResult } from "@/application/ports/IfcParser";

interface IfcWorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

type WorkerResponse =
  | { id: string; type: "progress"; progress: { phase: string; completed: number; total: number } }
  | { id: string; type: "result"; result: IfcParseResult }
  | { id: string; type: "error"; message: string; name?: string };

const createWorker = (): IfcWorkerLike =>
  new Worker(new URL("./ifcParser.worker.ts", import.meta.url), { type: "module" });

/**
 * Runs WebAssembly IFC parsing off the UI thread. Each import owns a worker;
 * cancellation terminates that worker so a synchronous geometry stream cannot
 * keep the page blocked after the user cancels.
 */
export class WorkerIfcParser implements IfcParser {
  constructor(private readonly workerFactory: () => IfcWorkerLike = createWorker) {}

  parse(input: IfcParseInput): Promise<IfcParseResult> {
    if (input.signal?.aborted) {
      return Promise.reject(new DOMException("IFC import was cancelled", "AbortError"));
    }

    return new Promise((resolve, reject) => {
      const worker = this.workerFactory();
      const requestId = globalThis.crypto.randomUUID();
      let settled = false;

      const cleanup = () => {
        input.signal?.removeEventListener("abort", onAbort);
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
      };
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        callback();
      };
      const onAbort = () => finish(() => reject(new DOMException("IFC import was cancelled", "AbortError")));

      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const message = event.data;
        if (!message || message.id !== requestId) return;
        if (message.type === "progress") {
          input.onProgress?.(message.progress);
        } else if (message.type === "result") {
          finish(() => resolve(message.result));
        } else {
          const error = new Error(message.message);
          error.name = message.name || "Error";
          finish(() => reject(error));
        }
      };
      worker.onerror = (event) => finish(() => reject(new Error(event.message || "IFC worker crashed")));
      input.signal?.addEventListener("abort", onAbort, { once: true });

      // Transfer a private copy: the caller's canonical source bytes stay intact.
      const bytes = input.bytes.slice();
      worker.postMessage({
        id: requestId,
        bytes: bytes.buffer,
        modelRevisionId: input.modelRevisionId,
        includeGeometry: input.includeGeometry,
      }, [bytes.buffer]);
    });
  }
}
