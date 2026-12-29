import { lazy, useState, Suspense, useEffect } from "react";
import { CHAT_INPUT_EVENT } from "@/lib/chatInputBus";
import {
  Paperclip, Send, Mic, ThumbsUp, ThumbsDown, Volume2,
  Download, RefreshCw, Copy, FileText,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import type { useChats } from "@/hooks/useChats";

const IfcModelWorkspace = lazy(() => import("./IfcModelWorkspace"));

interface AgentResponse {
  text: string;
  visible: boolean;
}

interface AIChatContentProps {
  onNavigate: (id: string) => void;
  userRole?: string | null;
  chatHook?: ReturnType<typeof useChats>;
}

export const AIChatContent = ({ onNavigate, userRole, chatHook }: AIChatContentProps) => {
  const { user, profile } = useAuth();
  const [input, setInput] = useState("");
  const [responses, setResponses] = useState<AgentResponse[]>([]);
  const [isThinking, setIsThinking] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const [overlayText, setOverlayText] = useState("");
  const [overlayActions, setOverlayActions] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      const text = (e as CustomEvent<string>).detail;
      if (typeof text === "string") {
        setInput((prev) => (prev ? `${prev} ${text}` : text));
      }
    };
    window.addEventListener(CHAT_INPUT_EVENT, handler);
    return () => window.removeEventListener(CHAT_INPUT_EVENT, handler);
  }, []);

  const handleSend = async () => {
    if (!input.trim() || isThinking) return;
    const query = input;
    setInput("");
    setIsThinking(true);

    setOverlayVisible(true);
    setOverlayText("");
    setOverlayActions(false);

    if (user && chatHook) {
      if (!chatHook.currentChatId) {
        await chatHook.createChat(query.slice(0, 60));
      }
      await chatHook.sendMessage(query, "user");
    }

    setTimeout(() => {
      const agentText = `Анализирую ваш запрос: «${query}»\n\nДля полной работы с вашим проектом мне потребуется:\n\n• Геоинтеллект — анализ участка\n• BIM Studio — 3D-моделирование\n• Смета — расчёт бюджета\n\nЭти инструменты готовы к работе в экосистеме. Выберите сервис в боковом меню или уточните задачу.`;

      if (user && chatHook) {
        chatHook.sendMessage(agentText, "assistant");
      }

      setOverlayText(agentText);
      setOverlayActions(true);

      setResponses((prev) => [...prev, { text: agentText, visible: true }]);
      setIsThinking(false);

      setTimeout(() => {
        setOverlayVisible(false);
        setOverlayText("");
        setOverlayActions(false);
      }, 8000);
    }, 2000);
  };

  const dismissOverlay = () => {
    setOverlayVisible(false);
    setOverlayText("");
    setOverlayActions(false);
  };

  return (
    <div className="flex flex-col gap-2" style={{ height: "calc(100vh - 580px)", minHeight: "600px" }}>
      {/* ── AI Agent Chat ── */}
      <div style={{ height: "180px", flexShrink: 0 }} className="flex flex-col rounded-2xl glass-card overflow-hidden">
        <div className="flex-1 overflow-y-auto scrollbar-none p-4 space-y-3">
          {responses.length === 0 && (!chatHook?.messages || chatHook.messages.length === 0) && (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <h3 className="text-lg font-light text-foreground mb-1 tracking-wide">
                <span className="bg-gradient-to-r from-emerald-400 via-primary to-amber-400 bg-clip-text text-transparent">
                  BUILDVERSE
                </span>
              </h3>
              <p className="text-xs text-muted-foreground max-w-sm">
                {user && profile?.display_name
                  ? `${profile.display_name}, я готов к реализации ваших проектов.`
                  : user
                  ? `${user.email?.split("@")[0]}, я готов к реализации ваших проектов.`
                  : "Расскажите о вашем проекте — от идеи до реальности."}
              </p>
            </div>
          )}
          {chatHook?.loading && (
            <div className="flex items-center gap-2 px-2">
              <div className="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
              <span className="text-xs text-muted-foreground">Загрузка чата…</span>
            </div>
          )}
          {chatHook?.messages?.map((m) => (
            <div
              key={m.id}
              className={`glass-card rounded-xl p-3 transition-all ${
                m.role === "user" ? "bg-primary/10 ml-8" : "mr-8"
              }`}
            >
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1 label-caps">
                {m.role === "user" ? "Вы" : "BUILDVERSE AI"}
              </p>
              <p className="text-xs text-foreground whitespace-pre-line leading-relaxed">{m.content}</p>
            </div>
          ))}
          {responses.map((r, i) => (
            <div
              key={`r-${i}`}
              className={`glass-card rounded-xl p-4 transition-all duration-500 ${
                r.visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2"
              }`}
            >
              <p className="text-xs text-muted-foreground whitespace-pre-line leading-relaxed">{r.text}</p>
            </div>
          ))}
          {isThinking && (
            <div className="flex items-center gap-2 px-2">
              <div className="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin" />
              <span className="text-xs text-muted-foreground">Обрабатываю запрос…</span>
            </div>
          )}
        </div>

        <div className="p-3 border-t border-white/10">
          <div className="flex items-center gap-2">
            <button
              className="text-muted-foreground hover:text-primary transition-colors p-1.5 shrink-0"
              title="Прикрепить файл (чертёж, фото, документ)"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSend()}
              placeholder="Опишите ваш проект: участок, площадь, бюджет..."
              className="flex-1 bg-transparent border-0 text-foreground placeholder:text-muted-foreground/50 focus-visible:ring-0 text-sm h-9 input-premium"
            />
            <button
              className="text-muted-foreground hover:text-primary transition-colors p-1.5 shrink-0"
              title="Нажмите для голосового ввода"
            >
              <Mic className="w-4 h-4" />
            </button>
            {isThinking ? (
              <div className="w-4 h-4 border-2 border-primary/30 border-t-primary rounded-full animate-spin shrink-0" />
            ) : (
              <button
                onClick={handleSend}
                className="text-primary hover:text-primary/80 transition-colors p-1.5 shrink-0"
                title="Отправить запрос агенту"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── 3D Viewer ── */}
      <div
        className="relative rounded-2xl overflow-hidden"
        style={{ aspectRatio: "1/1", maxHeight: "calc(100vh - 260px)", width: "100%" }}
      >
        <Suspense
          fallback={
            <div className="w-full h-full glass-card rounded-2xl flex items-center justify-center">
              <div className="text-center space-y-3">
                <div className="w-8 h-8 border-2 border-primary/30 border-t-primary rounded-full animate-spin mx-auto" />
                <p className="text-sm text-muted-foreground">Загрузка 3D-сцены…</p>
              </div>
            </div>
          }
        >
          <IfcModelWorkspace />
        </Suspense>

        {overlayVisible && (
          <div
            className="absolute inset-0 z-20 flex flex-col items-center justify-center transition-all duration-500 overlay-premium"
            onClick={() => overlayText && dismissOverlay()}
          >
            {!overlayText ? (
              <div className="text-center animate-fade-in">
                <h2 className="text-3xl md:text-4xl font-light tracking-[0.15em] mb-4">
                  <span className="bg-gradient-to-r from-emerald-400 via-primary to-amber-400 bg-clip-text text-transparent animate-pulse">
                    BUILDVERSE
                  </span>
                </h2>
                <p className="text-sm text-muted-foreground animate-pulse">
                  BUILDVERSE проводит анализ...
                </p>
                <div className="mt-4 w-6 h-6 border-2 border-primary/30 border-t-primary rounded-full animate-spin mx-auto" />
              </div>
            ) : (
              <div className="max-w-2xl w-full px-6 animate-fade-in overflow-y-auto max-h-[80%]">
                <p className="text-sm text-foreground/90 whitespace-pre-line leading-relaxed">
                  {overlayText}
                </p>

                {overlayActions && (
                  <div className="flex flex-wrap gap-2 mt-6 animate-fade-in">
                    {[
                      { icon: Copy, label: "Скопировать" },
                      { icon: RefreshCw, label: "Перегенерировать" },
                      { icon: Volume2, label: "Озвучить" },
                      { icon: Download, label: "Скачать" },
                      { icon: ThumbsUp, label: "" },
                      { icon: ThumbsDown, label: "" },
                      { icon: FileText, label: "PDF" },
                    ].map((action, i) => (
                      <button
                        key={i}
                        onClick={(e) => e.stopPropagation()}
                        className="glass-card rounded-lg px-3 py-2 text-xs text-muted-foreground hover:text-primary hover:bg-white/10 transition-all flex items-center gap-1.5"
                      >
                        <action.icon className="w-3.5 h-3.5" />
                        {action.label}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  onClick={dismissOverlay}
                  className="mt-4 text-xs text-primary hover:underline"
                >
                  Закрыть и вернуться к модели
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
