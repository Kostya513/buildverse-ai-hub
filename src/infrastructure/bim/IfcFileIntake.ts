import { assertSupportedIfcSchema, inspectIfcHeader, type IfcHeaderInspection } from "@/domain/bim/IfcHeader";

export interface IfcUploadPolicy {
  maxBytes: number;
}

export interface PreparedIfcUpload {
  fileName: string;
  sizeBytes: number;
  lastModified: number;
  header: IfcHeaderInspection;
  bytes: Uint8Array;
}

export const DEFAULT_IFC_UPLOAD_POLICY: Readonly<IfcUploadPolicy> = Object.freeze({
  maxBytes: 512 * 1024 * 1024,
});

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new DOMException("IFC upload was cancelled", "AbortError");
};

/**
 * Validates an IFC file before it enters the parser pipeline.
 * Browser MIME types are intentionally not trusted; the extension, size,
 * STEP signature and declared IFC schema are checked independently.
 */
export const prepareIfcUpload = async (
  file: File,
  options: { policy?: IfcUploadPolicy; signal?: AbortSignal } = {},
): Promise<PreparedIfcUpload> => {
  const policy = options.policy ?? DEFAULT_IFC_UPLOAD_POLICY;
  throwIfAborted(options.signal);

  if (!file || typeof file.arrayBuffer !== "function") {
    throw new Error("A readable IFC file is required");
  }
  if (!Number.isSafeInteger(policy.maxBytes) || policy.maxBytes <= 0) {
    throw new Error("IFC upload size policy is invalid");
  }
  if (!file.name.toLowerCase().endsWith(".ifc")) {
    throw new Error("Only IFC (.ifc) files are accepted");
  }
  if (file.size === 0) throw new Error("IFC file is empty");
  if (file.size > policy.maxBytes) {
    throw new Error(`IFC file exceeds the ${policy.maxBytes} byte upload limit`);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  throwIfAborted(options.signal);
  if (bytes.byteLength !== file.size) {
    throw new Error("IFC file size changed while it was being read");
  }

  const header = inspectIfcHeader(bytes);
  assertSupportedIfcSchema(header);
  throwIfAborted(options.signal);

  return {
    fileName: file.name,
    sizeBytes: bytes.byteLength,
    lastModified: file.lastModified,
    header,
    bytes,
  };
};
