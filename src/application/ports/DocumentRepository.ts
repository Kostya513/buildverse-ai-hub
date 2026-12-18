import type {
  AddDocumentRevisionInput, CreateDocumentInput, DocumentStatus, ProjectDocument,
} from "@/domain/documents/Document";

export interface DocumentRepository {
  list(ownerId: string, projectId: string, includeArchived?: boolean): Promise<ProjectDocument[]>;
  get(ownerId: string, projectId: string, documentId: string): Promise<ProjectDocument | null>;
  create(input: CreateDocumentInput): Promise<ProjectDocument>;
  addRevision(ownerId: string, projectId: string, documentId: string, input: AddDocumentRevisionInput, expectedRevision?: number): Promise<ProjectDocument>;
  setStatus(ownerId: string, projectId: string, documentId: string, status: Exclude<DocumentStatus, "archived">, expectedRevision?: number): Promise<ProjectDocument>;
  archive(ownerId: string, projectId: string, documentId: string): Promise<void>;
  search(ownerId: string, projectId: string, query: string): Promise<ProjectDocument[]>;
}
