export type ConversationMessageRole = "user" | "assistant";

export interface Conversation {
  id: string;
  ownerId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  projectId: string | null;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  ownerId: string;
  role: ConversationMessageRole;
  content: string;
  createdAt: string;
}

export interface CreateConversationInput {
  ownerId: string;
  title?: string;
  projectId?: string | null;
}

export interface AddConversationMessageInput {
  conversationId: string;
  ownerId: string;
  role: ConversationMessageRole;
  content: string;
}

export interface ConversationRepository {
  list(ownerId: string, includeArchived?: boolean): Promise<Conversation[]>;
  create(input: CreateConversationInput): Promise<Conversation>;
  getMessages(ownerId: string, conversationId: string): Promise<ConversationMessage[]>;
  addMessage(input: AddConversationMessageInput): Promise<ConversationMessage>;
  search(ownerId: string, query: string): Promise<Conversation[]>;
  rename(ownerId: string, conversationId: string, title: string): Promise<void>;
  archive(ownerId: string, conversationId: string): Promise<void>;
  remove(ownerId: string, conversationId: string): Promise<void>;
  clone(ownerId: string, conversationId: string): Promise<Conversation>;
}
