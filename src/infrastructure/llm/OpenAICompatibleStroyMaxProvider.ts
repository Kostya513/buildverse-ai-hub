import type {
  StroyMaxChatCompletionInput, StroyMaxChatCompletionProvider, StroyMaxChatCompletionResult, StroyMaxToolCall,
} from "@/application/ports/StroyMaxChatCompletionProvider";
interface ProviderResponse {
  choices?: Array<{ message?: { role?: string; content?: string | null; tool_calls?: Array<{
    id?: string; type?: string; function?: { name?: string; arguments?: string };
  }> } }>;
}
export interface OpenAICompatibleStroyMaxProviderOptions {
  baseUrl: string; apiKey: string; model: string; fetcher?: typeof fetch; timeoutMs?: number;
}
const normalizeEndpoint = (value: string): string => {
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("StroyMax model endpoint must use HTTPS");
  if (url.username || url.password || url.search || url.hash) throw new Error("StroyMax model endpoint must not contain credentials, query parameters or fragments");
  const base = url.toString().replace(/\/$/, "");
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
};
/** Server-only OpenAI-compatible transport. Credentials never leave the server runtime. */
export class OpenAICompatibleStroyMaxProvider implements StroyMaxChatCompletionProvider {
  private readonly endpoint: string;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;
  constructor(private readonly options: OpenAICompatibleStroyMaxProviderOptions) {
    if (!options.apiKey.trim() || !options.model.trim()) throw new Error("StroyMax model API key and model name are required");
    this.endpoint = normalizeEndpoint(options.baseUrl);
    this.fetcher = options.fetcher ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1_000 || this.timeoutMs > 120_000) {
      throw new Error("StroyMax model timeout must be between 1000 and 120000 milliseconds");
    }
  }
  async complete(input: StroyMaxChatCompletionInput): Promise<StroyMaxChatCompletionResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetcher(this.endpoint, {
        method: "POST", signal: controller.signal,
        headers: { Authorization: `Bearer ${this.options.apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ model: this.options.model, messages: input.messages,
          ...(input.tools.length ? { tools: input.tools, tool_choice: "auto" } : {}) }),
      });
      if (!response.ok) throw new Error(`StroyMax model provider returned HTTP ${response.status}`);
      const payload = await response.json() as ProviderResponse;
      const message = payload.choices?.[0]?.message;
      if (!message || message.role !== "assistant") throw new Error("StroyMax model provider returned an invalid assistant response");
      const toolCalls: StroyMaxToolCall[] = (message.tool_calls ?? []).map((call) => {
        if (!call.id || call.type !== "function" || !call.function?.name || typeof call.function.arguments !== "string") {
          throw new Error("StroyMax model provider returned an invalid tool call");
        }
        return { id: call.id, type: "function", function: { name: call.function.name, arguments: call.function.arguments } };
      });
      return { message: { role: "assistant", content: typeof message.content === "string" ? message.content : null,
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } };
    } finally { clearTimeout(timeout); }
  }
}
