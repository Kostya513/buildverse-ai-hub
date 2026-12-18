import type { DocumentFileMetadata } from "@/domain/documents/Document";
import type { DocumentStorage, StoreDocumentFileInput, StoredDocumentFile } from "@/application/ports/DocumentStorage";
import { createDocumentChecksum, validateDocumentBlob } from "@/application/ports/DocumentStorage";

interface StoredRecord {
  storageKey: string;
  ownerId: string;
  projectId: string;
  metadata: DocumentFileMetadata;
  blob: Blob;
}

interface Options {
  indexedDB?: IDBFactory;
  databaseName?: string;
  maxSizeBytes?: number;
  createId?: () => string;
}

const STORE_NAME = "document-files";

export class IndexedDbDocumentStorage implements DocumentStorage {
  private readonly factory: IDBFactory;
  private readonly databaseName: string;
  private readonly maxSizeBytes: number;
  private readonly createId: () => string;
  private databasePromise?: Promise<IDBDatabase>;

  constructor(options: Options = {}) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new Error("IndexedDB is unavailable in this environment");
    this.factory = factory;
    this.databaseName = options.databaseName ?? "buildverse-cde-storage";
    this.maxSizeBytes = options.maxSizeBytes ?? 100 * 1024 * 1024;
    this.createId = options.createId ?? (() => crypto.randomUUID());
  }

  private open(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          const store = database.createObjectStore(STORE_NAME, { keyPath: "storageKey" });
          store.createIndex("scope", ["ownerId", "projectId"]);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Unable to open document storage"));
      request.onblocked = () => reject(new Error("Document storage upgrade is blocked by another tab"));
    });
    return this.databasePromise;
  }

  private async run<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = operation(transaction.objectStore(STORE_NAME));
      let result: T;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error ?? new Error("Document storage request failed"));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error ?? new Error("Document storage transaction failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Document storage transaction aborted"));
    });
  }

  async put(input: StoreDocumentFileInput): Promise<DocumentFileMetadata> {
    if (![input.ownerId, input.projectId, input.documentId, input.revisionId].every((value) => value.trim())) {
      throw new Error("Document storage scope is incomplete");
    }
    const fileName = validateDocumentBlob(input.file, input.fileName, { maxSizeBytes: this.maxSizeBytes });
    const mimeType = input.file.type || input.mimeType || "application/octet-stream";
    const checksum = await createDocumentChecksum(input.file);
    const storageKey = [input.ownerId, input.projectId, input.documentId, input.revisionId, this.createId()].map(encodeURIComponent).join("/");
    const metadata: DocumentFileMetadata = { fileName, mimeType, sizeBytes: input.file.size, checksum, storageKey };
    const record: StoredRecord = { storageKey, ownerId: input.ownerId, projectId: input.projectId, metadata, blob: input.file };
    await this.run("readwrite", (store) => store.put(record));
    return metadata;
  }

  async get(ownerId: string, projectId: string, storageKey: string): Promise<StoredDocumentFile | null> {
    const record = await this.run<StoredRecord | undefined>("readonly", (store) => store.get(storageKey));
    if (!record || record.ownerId !== ownerId || record.projectId !== projectId) return null;
    return { metadata: record.metadata, blob: record.blob };
  }

  async delete(ownerId: string, projectId: string, storageKey: string): Promise<void> {
    const database = await this.open();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(storageKey);
      request.onsuccess = () => {
        const record = request.result as StoredRecord | undefined;
        if (record && record.ownerId === ownerId && record.projectId === projectId) {
          store.delete(storageKey);
        }
      };
      request.onerror = () => reject(request.error ?? new Error("Document storage lookup failed"));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Document storage delete failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("Document storage delete aborted"));
    });
  }
}
