import type { DocumentFileMetadata } from "@/domain/documents/Document";

export interface StoreDocumentFileInput {
  ownerId: string;
  projectId: string;
  documentId: string;
  revisionId: string;
  file: Blob;
  fileName: string;
  mimeType: string;
}

export interface StoredDocumentFile {
  metadata: DocumentFileMetadata;
  blob: Blob;
}

export interface DocumentStorage {
  put(input: StoreDocumentFileInput): Promise<DocumentFileMetadata>;
  get(ownerId: string, projectId: string, storageKey: string): Promise<StoredDocumentFile | null>;
  delete(ownerId: string, projectId: string, storageKey: string): Promise<void>;
}

export interface DocumentFilePolicy {
  maxSizeBytes: number;
  allowedMimeTypes?: readonly string[];
}

export const DEFAULT_DOCUMENT_FILE_POLICY: DocumentFilePolicy = {
  maxSizeBytes: 100 * 1024 * 1024,
};

export const sanitizeDocumentFileName = (fileName: string): string => {
  // eslint-disable-next-line no-control-regex
  const normalized = fileName.normalize("NFKC").replace(/[\\/\\\\]/g, "_").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!normalized || normalized === "." || normalized === "..") throw new Error("Document file name is invalid");
  return normalized.slice(0, 180);
};

export const validateDocumentBlob = (blob: Blob, fileName: string, policy: DocumentFilePolicy = DEFAULT_DOCUMENT_FILE_POLICY): string => {
  const safeName = sanitizeDocumentFileName(fileName);
  if (blob.size <= 0) throw new Error("Document file is empty");
  if (blob.size > policy.maxSizeBytes) throw new Error("Document file exceeds the configured size limit");
  if (policy.allowedMimeTypes?.length && !policy.allowedMimeTypes.includes(blob.type || "application/octet-stream")) {
    throw new Error("Document MIME type is not allowed");
  }
  return safeName;
};

export const createDocumentChecksum = async (blob: Blob): Promise<string> => {
  if (!globalThis.crypto?.subtle) throw new Error("Secure checksum API is unavailable in this environment");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
