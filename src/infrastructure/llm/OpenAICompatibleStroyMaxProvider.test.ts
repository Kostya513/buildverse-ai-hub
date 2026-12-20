import { describe, expect, it, vi } from "vitest";
import { OpenAICompatibleStroyMaxProvider } from "./OpenAICompatibleStroyMaxProvider";

describe("OpenAICompatibleStroyMaxProvider", () => {
  it("sends the configured model and tools to an HTTPS endpoint without exposing credentials in the URL", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: null, tool_calls: [
        { id: "call-1", type: "function", function: { name: "market_search_products", arguments: "{\"query\":\"concrete\"}" } },
      ] } }],
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const provider = new OpenAICompatibleStroyMaxProvider({
      baseUrl: "https://llm.example/v1", apiKey: "server-secret", model: "construction-model", fetcher,
    });
    const result = await provider.complete({
      messages: [{ role: "user", content: "Find concrete" }],
      tools: [{ type: "function", function: { name: "market_search_products", description: "Search", parameters: { type: "object" } } }],
    });
    expect(result.message.tool_calls?.[0]).toMatchObject({ id: "call-1", function: { name: "market_search_products" } });
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("https://llm.example/v1/chat/completions");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer server-secret");
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "construction-model", tool_choice: "auto" });
  });

  it("rejects insecure or credential-bearing endpoints", () => {
    expect(() => new OpenAICompatibleStroyMaxProvider({ baseUrl: "http://llm.example/v1", apiKey: "secret", model: "m" })).toThrow(/HTTPS/);
    expect(() => new OpenAICompatibleStroyMaxProvider({ baseUrl: "https://user:pass@llm.example/v1", apiKey: "secret", model: "m" })).toThrow(/credentials/);
  });

  it("rejects malformed provider tool calls and non-success responses", async () => {
    const malformed = new OpenAICompatibleStroyMaxProvider({
      baseUrl: "https://llm.example/v1", apiKey: "secret", model: "m",
      fetcher: async () => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", tool_calls: [{ type: "function" }] } }] }), { status: 200 }),
    });
    await expect(malformed.complete({ messages: [], tools: [] })).rejects.toThrow(/invalid tool call/);
    const unavailable = new OpenAICompatibleStroyMaxProvider({
      baseUrl: "https://llm.example/v1", apiKey: "secret", model: "m",
      fetcher: async () => new Response("unavailable", { status: 503 }),
    });
    await expect(unavailable.complete({ messages: [], tools: [] })).rejects.toThrow(/HTTP 503/);
  });
});
