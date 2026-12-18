import type {
  AddConversationMessageInput,
  Conversation,
  ConversationMessage,
  ConversationRepository,
  CreateConversationInput,
} from "@/application/ports/ConversationRepository";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface LocalConversationState {
  conversations: Conversation[];
  messages: ConversationMessage[];
}

interface LocalRepositoryOptions {
  storage?: StorageLike;
  storageKey?: string;
  createId?: () => string;
  now?: () => string;
}

const emptyState = (): LocalConversationState => ({ conversations: [], messages: [] });

const browserStorage: StorageLike | undefined =
  typeof localStorage === "undefined" ? undefined : localStorage;

export class LocalConversationRepository implements ConversationRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private readonly createId: () => string;
  private readonly now: () => string;
  private memoryState = emptyState();

  constructor(options: LocalRepositoryOptions = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-conversations:v1";
    this.createId = options.createId ?? (() => crypto.randomUUID());
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private read(): LocalConversationState {
    if (!this.storage) return this.memoryState;
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return emptyState();

    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "conversations" in parsed &&
        "messages" in parsed &&
        Array.isArray(parsed.conversations) &&
        Array.isArray(parsed.messages)
      ) {
        return parsed as LocalConversationState;
      }
    } catch {
      // Corrupt local data is ignored; the next write replaces it with a valid state.
    }
    return emptyState();
  }

  private write(state: LocalConversationState): void {
    this.memoryState = state;
    this.storage?.setItem(this.storageKey, JSON.stringify(state));
  }

  async list(ownerId: string, includeArchived = false): Promise<Conversation[]> {
    return this.read().conversations
      .filter((item) => item.ownerId === ownerId && (includeArchived || !item.archived))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async create(input: CreateConversationInput): Promise<Conversation> {
    const timestamp = this.now();
    const conversation: Conversation = {
      id: this.createId(),
      ownerId: input.ownerId,
      title: input.title?.trim() || "Новый чат",
      createdAt: timestamp,
      updatedAt: timestamp,
      archived: false,
      projectId: input.projectId ?? null,
    };
    const state = this.read();
    this.write({ ...state, conversations: [conversation, ...state.conversations] });
    return conversation;
  }

  async getMessages(ownerId: string, conversationId: string): Promise<ConversationMessage[]> {
    const state = this.read();
    const ownsConversation = state.conversations.some(
      (item) => item.id === conversationId && item.ownerId === ownerId,
    );
    if (!ownsConversation) return [];
    return state.messages.filter(
      (item) => item.conversationId === conversationId && item.ownerId === ownerId,
    );
  }

  async addMessage(input: AddConversationMessageInput): Promise<ConversationMessage> {
    const state = this.read();
    const ownsConversation = state.conversations.some(
      (item) => item.id === input.conversationId && item.ownerId === input.ownerId,
    );
    if (!ownsConversation) throw new Error("Conversation not found for this local owner");

    const message: ConversationMessage = {
      id: this.createId(),
      conversationId: input.conversationId,
      ownerId: input.ownerId,
      role: input.role,
      content: input.content,
      createdAt: this.now(),
    };
    const conversations = state.conversations.map((item) =>
      item.id === input.conversationId
        ? { ...item, updatedAt: message.createdAt }
        : item,
    );
    this.write({ conversations, messages: [...state.messages, message] });
    return message;
  }

  async search(ownerId: string, query: string): Promise<Conversation[]> {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return [];
    return (await this.list(ownerId)).filter((item) =>
      item.title.toLocaleLowerCase().includes(normalized),
    ).slice(0, 10);
  }

  async rename(ownerId: string, conversationId: string, title: string): Promise<void> {
    const normalized = title.trim();
    if (!normalized) throw new Error("Conversation title cannot be empty");
    const state = this.read();
    const exists = state.conversations.some(
      (item) => item.id === conversationId && item.ownerId === ownerId,
    );
    if (!exists) throw new Error("Conversation not found for this local owner");
    const conversations = state.conversations.map((item) =>
      item.id === conversationId && item.ownerId === ownerId
        ? { ...item, title: normalized, updatedAt: this.now() }
        : item,
    );
    this.write({ ...state, conversations });
  }

  async archive(ownerId: string, conversationId: string): Promise<void> {
    const state = this.read();
    const conversations = state.conversations.map((item) =>
      item.id === conversationId && item.ownerId === ownerId
        ? { ...item, archived: true, updatedAt: this.now() }
        : item,
    );
    this.write({ ...state, conversations });
  }

  async remove(ownerId: string, conversationId: string): Promise<void> {
    const state = this.read();
    const conversations = state.conversations.filter(
      (item) => !(item.id === conversationId && item.ownerId === ownerId),
    );
    const messages = state.messages.filter(
      (item) => !(item.conversationId === conversationId && item.ownerId === ownerId),
    );
    this.write({ conversations, messages });
  }

  async clone(ownerId: string, conversationId: string): Promise<Conversation> {
    const state = this.read();
    const source = state.conversations.find(
      (item) => item.id === conversationId && item.ownerId === ownerId,
    );
    if (!source) throw new Error("Conversation not found for this local owner");

    const timestamp = this.now();
    const clone: Conversation = {
      ...source,
      id: this.createId(),
      title: `Копия ${source.title}`,
      createdAt: timestamp,
      updatedAt: timestamp,
      archived: false,
    };
    const copiedMessages = state.messages
      .filter((item) => item.conversationId === conversationId && item.ownerId === ownerId)
      .map((item) => ({
        ...item,
        id: this.createId(),
        conversationId: clone.id,
        createdAt: timestamp,
      }));
    this.write({
      conversations: [clone, ...state.conversations],
      messages: [...state.messages, ...copiedMessages],
    });
    return clone;
  }
}
