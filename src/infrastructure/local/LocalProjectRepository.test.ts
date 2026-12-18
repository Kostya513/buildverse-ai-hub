import { describe, expect, it } from "vitest";
import { LocalProjectRepository } from "./LocalProjectRepository";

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
    storage,
    createId: () => `project-${++id}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, time++)).toISOString(),
  };
  return {
    repository: new LocalProjectRepository(options),
    reopen: () => new LocalProjectRepository(options),
  };
};

describe("LocalProjectRepository", () => {
  it("creates and persists a project with lifecycle defaults", async () => {
    const { repository, reopen } = setup();
    const created = await repository.create({
      ownerId: "demo-owner", name: "Дом в сосновом лесу", type: "private_house",
      location: { country: "RU", city: "Казань" }, areaSqm: 180,
    });
    expect(created).toMatchObject({ lifecycleStage: "idea", status: "draft", revision: 1, areaSqm: 180 });
    expect(await reopen().get("demo-owner", created.id)).toEqual(created);
  });

  it("isolates projects by owner", async () => {
    const { repository } = setup();
    const project = await repository.create({ ownerId: "owner-a", name: "Объект А", type: "commercial" });
    expect(await repository.list("owner-b")).toEqual([]);
    expect(await repository.get("owner-b", project.id)).toBeNull();
    await expect(repository.update("owner-b", project.id, { name: "Подмена" })).rejects.toThrow("Project not found");
  });

  it("validates names, areas and date ranges", async () => {
    const { repository } = setup();
    await expect(repository.create({ ownerId: "owner", name: " ", type: "other" })).rejects.toThrow("name");
    await expect(repository.create({ ownerId: "owner", name: "Объект", type: "other", areaSqm: 0 })).rejects.toThrow("area");
    await expect(repository.create({
      ownerId: "owner", name: "Объект", type: "other",
      plannedStartDate: "2026-10-01", plannedEndDate: "2026-09-01",
    })).rejects.toThrow("end date");
  });

  it("uses revisions to prevent stale updates and supports lifecycle operations", async () => {
    const { repository } = setup();
    const created = await repository.create({ ownerId: "owner", name: "Склад", type: "industrial" });
    const updated = await repository.update("owner", created.id, {
      lifecycleStage: "design", location: { city: "Тула" },
    }, created.revision);
    expect(updated).toMatchObject({ revision: 2, lifecycleStage: "design", location: { city: "Тула" } });
    await expect(repository.update("owner", created.id, { name: "Устаревшая запись" }, created.revision)).rejects.toThrow("revision conflict");
    await repository.archive("owner", created.id);
    expect(await repository.list("owner")).toHaveLength(0);
    expect(await repository.list("owner", true)).toHaveLength(1);
    await repository.remove("owner", created.id);
    expect(await repository.get("owner", created.id)).toBeNull();
  });

  it("searches project names, codes and location", async () => {
    const { repository } = setup();
    await repository.create({ ownerId: "owner", name: "Бизнес-центр", type: "commercial", location: { city: "Казань" } });
    expect(await repository.search("owner", "казань")).toHaveLength(1);
    expect(await repository.search("owner", "бизнес")).toHaveLength(1);
  });
});
