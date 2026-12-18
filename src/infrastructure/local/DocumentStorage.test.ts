// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createDocumentChecksum, sanitizeDocumentFileName, validateDocumentBlob } from "@/application/ports/DocumentStorage";

describe("Document storage policy", () => {
  it("sanitizes path separators and control characters in file names", () => {
    expect(sanitizeDocumentFileName("../план\\\u0000.pdf")).toBe(".._план.pdf");
  });

  it("rejects empty and oversized files", () => {
    expect(() => validateDocumentBlob(new Blob([]), "empty.pdf")).toThrow("empty");
    expect(() => validateDocumentBlob(new Blob(["12345"]), "large.pdf", { maxSizeBytes: 4 })).toThrow("size limit");
  });

  it("enforces an explicit MIME allowlist when configured", () => {
    expect(() => validateDocumentBlob(new Blob(["x"], { type: "application/x-msdownload" }), "payload.exe", {
      maxSizeBytes: 10, allowedMimeTypes: ["application/pdf"],
    })).toThrow("MIME type");
  });

  it("calculates a stable SHA-256 checksum", async () => {
    const checksum = await createDocumentChecksum(new Blob(["BUILDVERSE"]));
    expect(checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(await createDocumentChecksum(new Blob(["BUILDVERSE"]))).toBe(checksum);
  });
});
