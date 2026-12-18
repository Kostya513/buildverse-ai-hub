import { describe, expect, it } from "vitest";
import { LocalDocumentRepository } from "./LocalDocumentRepository";

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

const setup = () => {
  const storage = new MemoryStorage();
  let id = 0;
  let time = 0;
  const options = {
    storage, createId: () => `document-${++id}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, time++)).toISOString(),
  };
  return { repository: new LocalDocumentRepository(options), reopen: () => new LocalDocumentRepository(options) };
};

describe("LocalDocumentRepository", () => {
  it("creates project-scoped documents and persists revision history", async () => {
    const { repository, reopen } = setup();
    const created = await repository.create({ ownerId: "owner-a", projectId: "project-a", title: "План первого этажа", category: "architecture" });
    const updated = await repository.addRevision("owner-a", "project-a", created.id, { changeNote: "Уточнена планировка", createdBy: "owner-a" }, 1);
    expect(updated).toMatchObject({ currentRevision: 2, status: "draft" });
    expect(updated.revisions.map((revision) => revision.revisionNumber)).toEqual([1, 2]);
    const linked = await repository.addRevision("owner-a", "project-a", created.id, { revisionId: "storage-revision-001", changeNote: "Файл прикреплён", createdBy: "owner-a" }, 2);
    expect(linked.revisions[2].id).toBe("storage-revision-001");
    expect(await reopen().get("owner-a", "project-a", created.id)).toEqual(updated);
  });

  it("isolates both owner and project boundaries", async () => {
    const { repository } = setup();
    const document = await repository.create({ ownerId: "owner-a", projectId: "project-a", title: "Смета", category: "estimate" });
    expect(await repository.list("owner-b", "project-a")).toEqual([]);
    expect(await repository.get("owner-a", "project-b", document.id)).toBeNull();
    await expect(repository.setStatus("owner-b", "project-a", document.id, "approved")).rejects.toThrow("not found");
  });

  it("validates title, file metadata and revision notes", async () => {
    const { repository } = setup();
    await expect(repository.create({ ownerId: "owner", projectId: "project", title: " ", category: "other" })).rejects.toThrow("title");
    await expect(repository.create({ ownerId: "owner", projectId: "project", title: "Чертёж", category: "other", file: { fileName: "", mimeType: "application/pdf", sizeBytes: 2, storageKey: null } })).rejects.toThrow("file name");
    const doc = await repository.create({ ownerId: "owner", projectId: "project", title: "Чертёж", category: "other" });
    await expect(repository.addRevision("owner", "project", doc.id, { changeNote: " ", createdBy: "owner" })).rejects.toThrow("change note");
  });

  it("requires re-review after a new revision and protects stale updates", async () => {
    const { repository } = setup();
    const doc = await repository.create({ ownerId: "owner", projectId: "project", title: "Разрез", category: "architecture" });
    await repository.setStatus("owner", "project", doc.id, "in_review", 1);
    await repository.setStatus("owner", "project", doc.id, "approved", 1);
    const next = await repository.addRevision("owner", "project", doc.id, { changeNote: "Обновление", createdBy: "owner" }, 1);
    expect(next.status).toBe("draft");
    await expect(repository.setStatus("owner", "project", doc.id, "approved", 1)).rejects.toThrow("conflict");
  });

  it("archives documents and searches metadata", async () => {
    const { repository } = setup();
    const doc = await repository.create({ ownerId: "owner", projectId: "project", title: "План кровли", category: "architecture" });
    expect(await repository.search("owner", "project", "кровли")).toHaveLength(1);
    await repository.archive("owner", "project", doc.id);
    expect(await repository.list("owner", "project")).toHaveLength(0);
    expect(await repository.list("owner", "project", true)).toHaveLength(1);
  });
});
