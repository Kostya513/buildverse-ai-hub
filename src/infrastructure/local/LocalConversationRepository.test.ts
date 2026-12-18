import { describe, expect, it } from "vitest";
import { LocalConversationRepository } from "./LocalConversationRepository";

class MemoryStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const createRepository = () => {
  let id = 0;
  let time = 0;
  const storage = new MemoryStorage();
  const options = {
    storage,
    createId: () => `id-${++id}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, time++)).toISOString(),
  };
  return {
    storage,
    repository: new LocalConversationRepository(options),
    createAnother: () => new LocalConversationRepository(options),
  };
};

describe("LocalConversationRepository", () => {
  it("persists conversations and messages across repository instances", async () => {
    const { repository, createAnother } = createRepository();
    const chat = await repository.create({ ownerId: "local-demo" });
    await repository.addMessage({
      conversationId: chat.id,
      ownerId: "local-demo",
      role: "user",
      content: "Создай проект дома",
    });

    const reopened = createAnother();
    expect(await reopened.list("local-demo")).toHaveLength(1);
    expect(await reopened.getMessages("local-demo", chat.id)).toMatchObject([
      { role: "user", content: "Создай проект дома" },
    ]);
  });

  it("isolates conversations by owner", async () => {
    const { repository } = createRepository();
    const chat = await repository.create({ ownerId: "owner-a" });

    expect(await repository.list("owner-b")).toEqual([]);
    await expect(repository.addMessage({
      conversationId: chat.id,
      ownerId: "owner-b",
      role: "user",
      content: "Unauthorized",
    })).rejects.toThrow("Conversation not found");
  });

  it("supports search, archive, clone and deletion", async () => {
    const { repository } = createRepository();
    const chat = await repository.create({ ownerId: "local-demo", title: "Проект загородного дома" });
    await repository.addMessage({
      conversationId: chat.id,
      ownerId: "local-demo",
      role: "assistant",
      content: "Подготовим концепцию.",
    });

    expect(await repository.search("local-demo", "загородного")).toHaveLength(1);
    const clone = await repository.clone("local-demo", chat.id);
    expect(await repository.getMessages("local-demo", clone.id)).toHaveLength(1);

    await repository.archive("local-demo", chat.id);
    expect(await repository.list("local-demo")).toHaveLength(1);
    expect(await repository.list("local-demo", true)).toHaveLength(2);

    await repository.remove("local-demo", chat.id);
    expect(await repository.list("local-demo", true)).toHaveLength(1);
    expect(await repository.getMessages("local-demo", chat.id)).toEqual([]);
  });
});
