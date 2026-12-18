import type { DocumentRepository } from "@/application/ports/DocumentRepository";
import type {
  AddDocumentRevisionInput, CreateDocumentInput, DocumentFileMetadata, DocumentStatus, ProjectDocument,
} from "@/domain/documents/Document";

interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void }
interface State { documents: ProjectDocument[] }
interface Options { storage?: StorageLike; storageKey?: string; createId?: () => string; now?: () => string }

const browserStorage: StorageLike | undefined = typeof localStorage === "undefined" ? undefined : localStorage;
const empty = (): State => ({ documents: [] });

const validateFile = (file: DocumentFileMetadata | null | undefined): void => {
  if (!file) return;
  if (!file.fileName.trim()) throw new Error("Document file name is required");
  if (!Number.isFinite(file.sizeBytes) || file.sizeBytes < 0) throw new Error("Document file size is invalid");
  if (!file.mimeType.trim()) throw new Error("Document MIME type is required");
};

export class LocalDocumentRepository implements DocumentRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private readonly createId: () => string;
  private readonly now: () => string;
  private memory = empty();

  constructor(options: Options = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-documents:v1";
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private read(): State {
    if (!this.storage) return this.memory;
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return empty();
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null && "documents" in parsed && Array.isArray(parsed.documents)) return parsed as State;
    } catch { /* Corrupt local demo data is ignored and repaired on next write. */ }
    return empty();
  }

  private write(state: State): void {
    this.memory = state;
    this.storage?.setItem(this.storageKey, JSON.stringify(state));
  }

  private find(ownerId: string, projectId: string, documentId: string, state = this.read()): ProjectDocument {
    const document = state.documents.find((item) => item.id === documentId && item.ownerId === ownerId && item.projectId === projectId);
    if (!document) throw new Error("Document not found for this local owner and project");
    return document;
  }

  async list(ownerId: string, projectId: string, includeArchived = false): Promise<ProjectDocument[]> {
    return this.read().documents
      .filter((item) => item.ownerId === ownerId && item.projectId === projectId && (includeArchived || item.status !== "archived"))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(ownerId: string, projectId: string, documentId: string): Promise<ProjectDocument | null> {
    return this.read().documents.find((item) => item.id === documentId && item.ownerId === ownerId && item.projectId === projectId) ?? null;
  }

  async create(input: CreateDocumentInput): Promise<ProjectDocument> {
    if (!input.ownerId.trim() || !input.projectId.trim()) throw new Error("Document owner and project are required");
    if (!input.title.trim()) throw new Error("Document title cannot be empty");
    validateFile(input.file);
    const timestamp = this.now();
    const id = this.createId();
    const revision = {
      id: this.createId(), revisionNumber: 1, file: input.file ?? null,
      changeNote: input.changeNote?.trim() || "Первичная редакция",
      createdBy: input.ownerId, createdAt: timestamp,
    };
    const document: ProjectDocument = {
      id, ownerId: input.ownerId, projectId: input.projectId,
      code: `DOC-${timestamp.slice(0, 10).replace(/-/g, "")}-${id.slice(0, 6).toUpperCase()}`,
      title: input.title.trim(), description: input.description?.trim() ?? "",
      category: input.category, status: "draft", currentRevision: 1, revisions: [revision],
      createdAt: timestamp, updatedAt: timestamp, archivedAt: null,
    };
    this.write({ documents: [document, ...this.read().documents] });
    return document;
  }

  async addRevision(ownerId: string, projectId: string, documentId: string, input: AddDocumentRevisionInput, expectedRevision?: number): Promise<ProjectDocument> {
    if (!input.changeNote.trim()) throw new Error("Revision change note is required");
    validateFile(input.file);
    const state = this.read();
    const current = this.find(ownerId, projectId, documentId, state);
    if (current.status === "archived") throw new Error("Archived documents cannot receive revisions");
    if (expectedRevision !== undefined && current.currentRevision !== expectedRevision) throw new Error("Document revision conflict");
    const timestamp = this.now();
    const nextNumber = current.currentRevision + 1;
    const revision = {
      id: input.revisionId ?? this.createId(), revisionNumber: nextNumber, file: input.file ?? null,
      changeNote: input.changeNote.trim(), createdBy: input.createdBy, createdAt: timestamp,
    };
    const updated: ProjectDocument = {
      ...current, revisions: [...current.revisions, revision], currentRevision: nextNumber,
      status: "draft", updatedAt: timestamp,
    };
    this.write({ documents: state.documents.map((item) => item.id === documentId ? updated : item) });
    return updated;
  }

  async setStatus(ownerId: string, projectId: string, documentId: string, status: Exclude<DocumentStatus, "archived">, expectedRevision?: number): Promise<ProjectDocument> {
    const state = this.read();
    const current = this.find(ownerId, projectId, documentId, state);
    if (expectedRevision !== undefined && current.currentRevision !== expectedRevision) throw new Error("Document revision conflict");
    if (current.status === "archived") throw new Error("Archived documents cannot change status");
    if (status === "approved" && current.revisions.length === 0) throw new Error("A document needs a revision before approval");
    const updated = { ...current, status, updatedAt: this.now() };
    this.write({ documents: state.documents.map((item) => item.id === documentId ? updated : item) });
    return updated;
  }

  async archive(ownerId: string, projectId: string, documentId: string): Promise<void> {
    const state = this.read();
    const current = this.find(ownerId, projectId, documentId, state);
    const timestamp = this.now();
    this.write({ documents: state.documents.map((item) => item.id === documentId ? { ...current, status: "archived", archivedAt: timestamp, updatedAt: timestamp } : item) });
  }

  async search(ownerId: string, projectId: string, query: string): Promise<ProjectDocument[]> {
    const term = query.trim().toLocaleLowerCase();
    if (!term) return [];
    return (await this.list(ownerId, projectId, true)).filter((item) =>
      [item.title, item.code, item.description, item.category].some((value) => value.toLocaleLowerCase().includes(term)));
  }
}
