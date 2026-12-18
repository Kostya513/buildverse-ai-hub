export type DocumentCategory =
  | "architecture" | "structural" | "mep" | "survey" | "permit"
  | "estimate" | "contract" | "schedule" | "construction" | "commissioning" | "operation" | "other";

export type DocumentStatus = "draft" | "in_review" | "approved" | "archived";

export interface DocumentFileMetadata {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksum?: string;
  storageKey: string | null;
}

export interface DocumentRevision {
  id: string;
  revisionNumber: number;
  file: DocumentFileMetadata | null;
  changeNote: string;
  createdBy: string;
  createdAt: string;
}

export interface ProjectDocument {
  id: string;
  ownerId: string;
  projectId: string;
  code: string;
  title: string;
  description: string;
  category: DocumentCategory;
  status: DocumentStatus;
  currentRevision: number;
  revisions: DocumentRevision[];
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface CreateDocumentInput {
  ownerId: string;
  projectId: string;
  title: string;
  description?: string;
  category: DocumentCategory;
  file?: DocumentFileMetadata | null;
  changeNote?: string;
}

export interface AddDocumentRevisionInput {
  file?: DocumentFileMetadata | null;
  changeNote: string;
  createdBy: string;
  revisionId?: string;
}
