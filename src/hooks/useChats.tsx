import { useState, useCallback } from "react";
import { LocalConversationRepository } from "@/infrastructure/local/LocalConversationRepository";
import type { Conversation, ConversationMessage } from "@/application/ports/ConversationRepository";
import { useAuth } from "./useAuth";
import { useAppStore } from "@/store/useAppStore";

export interface ChatItem {
  id: string; title: string; created_at: string; updated_at: string;
  is_archived?: boolean; project_id?: string | null;
}
export interface ChatMessage {
  id: string; chat_id: string; role: "user" | "assistant"; content: string; created_at: string;
}

const repository = new LocalConversationRepository();
const toChat = (item: Conversation): ChatItem => ({
  id: item.id, title: item.title, created_at: item.createdAt, updated_at: item.updatedAt,
  is_archived: item.archived, project_id: item.projectId,
});
const toMessage = (item: ConversationMessage): ChatMessage => ({
  id: item.id, chat_id: item.conversationId, role: item.role, content: item.content, created_at: item.createdAt,
});

export const useChats = () => {
  const { user } = useAuth();
  const activeProjectId = useAppStore((state) => state.activeProject.id);
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [currentChatId, setCurrentChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);

  const loadChats = useCallback(async () => {
    setChats((await repository.list(user.id)).map(toChat));
  }, [user.id]);

  const createChat = useCallback(async (title = "Новый чат"): Promise<string | null> => {
    const chat = await repository.create({ ownerId: user.id, title, projectId: activeProjectId });
    setChats((prev) => [toChat(chat), ...prev]);
    setCurrentChatId(chat.id);
    setMessages([]);
    return chat.id;
  }, [user.id, activeProjectId]);

  const loadMessages = useCallback(async (chatId: string) => {
    setCurrentChatId(chatId);
    setLoading(true);
    try {
      setMessages((await repository.getMessages(user.id, chatId)).map(toMessage));
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  const sendMessage = useCallback(async (content: string, role: "user" | "assistant" = "user", conversationId?: string) => {
    const targetConversationId = conversationId ?? currentChatId;
    if (!targetConversationId || !content.trim()) return;
    const wasEmpty = messages.length === 0;
    const saved = await repository.addMessage({ conversationId: targetConversationId, ownerId: user.id, role, content });
    setMessages((prev) => [...prev, toMessage(saved)]);
    if (role === "user" && wasEmpty) {
      const title = content.trim().slice(0, 60);
      await repository.rename(user.id, targetConversationId, title);
    }
    await loadChats();
  }, [user.id, currentChatId, messages.length, loadChats]);

  const searchChats = useCallback(async (query: string): Promise<ChatItem[]> =>
    query.trim() ? (await repository.search(user.id, query)).map(toChat) : [], [user.id]);

  const renameChat = useCallback(async (chatId: string, title: string) => {
    if (!title.trim()) return;
    await repository.rename(user.id, chatId, title);
    await loadChats();
  }, [user.id, loadChats]);

  const archiveChat = useCallback(async (chatId: string) => {
    await repository.archive(user.id, chatId);
    await loadChats();
    if (currentChatId === chatId) { setCurrentChatId(null); setMessages([]); }
  }, [user.id, currentChatId, loadChats]);

  const deleteChat = useCallback(async (chatId: string) => {
    await repository.remove(user.id, chatId);
    await loadChats();
    if (currentChatId === chatId) { setCurrentChatId(null); setMessages([]); }
  }, [user.id, currentChatId, loadChats]);

  const cloneChat = useCallback(async (chatId: string): Promise<string | null> => {
    try { const clone = await repository.clone(user.id, chatId); await loadChats(); return clone.id; }
    catch { return null; }
  }, [user.id, loadChats]);

  const exportChat = useCallback(async (chatId: string): Promise<string> => {
    const chat = chats.find((item) => item.id === chatId);
    const exportedMessages = (await repository.getMessages(user.id, chatId)).map(toMessage);
    return JSON.stringify({ chat, messages: exportedMessages }, null, 2);
  }, [user.id, chats]);

  return { chats, currentChatId, messages, loading, loadChats, createChat, loadMessages, sendMessage, searchChats,
    setCurrentChatId, setMessages, renameChat, archiveChat, deleteChat, cloneChat, exportChat };
};
