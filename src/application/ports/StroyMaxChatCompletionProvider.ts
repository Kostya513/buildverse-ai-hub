export interface StroyMaxToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
export interface StroyMaxMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: StroyMaxToolCall[];
}
export interface StroyMaxToolDefinition {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface StroyMaxChatCompletionInput { messages: StroyMaxMessage[]; tools: StroyMaxToolDefinition[] }
export interface StroyMaxChatCompletionResult { message: StroyMaxMessage }
export interface StroyMaxChatCompletionProvider {
  complete(input: StroyMaxChatCompletionInput): Promise<StroyMaxChatCompletionResult>;
}
