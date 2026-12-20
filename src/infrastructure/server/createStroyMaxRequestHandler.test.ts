import { describe, expect, it, vi } from "vitest";
import type { StroyMaxChatCompletionProvider } from "@/application/ports/StroyMaxChatCompletionProvider";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { createStroyMaxRequestHandler } from "./createStroyMaxRequestHandler";

const makeHandler = (provider: StroyMaxChatCompletionProvider | null, role = "owner") => {
  const market = {
    searchProducts: vi.fn(async () => [{ id: "product-1", manufacturer: "Factory", name: "Concrete", category: "concrete", declaredUnit: "m3", technicalAttributes: {}, certificates: [] }]),
    listOffers: vi.fn(async () => []),
    listRequirements: vi.fn(async () => []),
    listSuppliers: vi.fn(async () => []),
  } as unknown as ConstructionMarketRepository;
  const pool = {
    connect: async () => ({
      query: async () => ({ rows: [{ role }], rowCount: 1 }),
      release: vi.fn(),
    }),
  } as unknown as BimSqlPool;
  const authenticator = { authenticate: vi.fn(async () => ({ ownerId: "user-1" })) };
  return { handler: createStroyMaxRequestHandler({ authenticator, pool, market, provider }), market, authenticator };
};
const request = (body: unknown) => new Request("https://buildverse.test/api/v1/agent/stroymax/chat", {
  method: "POST", headers: { "content-type": "application/json", "x-csrf-token": "valid" }, body: JSON.stringify(body),
});

describe("createStroyMaxRequestHandler", () => {
  it("returns an explicit unavailable response when no language model is configured", async () => {
    const { handler } = makeHandler(null);
    const response = await handler(request({ message: "Hello" }));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({ code: "STROYMAX_MODEL_NOT_CONFIGURED" });
  });

  it("uses only the authenticated project membership and server-side catalogue tools", async () => {
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({ message: { role: "assistant", content: null, tool_calls: [
          { id: "call-1", type: "function", function: { name: "market_search_products", arguments: "{\"query\":\"concrete\"}" } },
        ] } })
        .mockResolvedValueOnce({ message: { role: "assistant", content: "В каталоге найден бетон." } }),
    } as unknown as StroyMaxChatCompletionProvider;
    const { handler, market } = makeHandler(provider);
    const response = await handler(request({ message: "Найди бетон", projectId: "project-1" }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ answer: "В каталоге найден бетон.", toolsUsed: 1 });
    expect(market.searchProducts).toHaveBeenCalledWith("concrete", undefined);
    expect(provider.complete).toHaveBeenCalledTimes(2);
  });

  it("does not execute model tools for an unauthorized project", async () => {
    const provider = { complete: vi.fn(async () => ({ message: { role: "assistant", content: "answer" } })) } as unknown as StroyMaxChatCompletionProvider;
    const { handler, market } = makeHandler(provider);
    const pool = {
      connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release: vi.fn() }),
    } as unknown as BimSqlPool;
    const guarded = createStroyMaxRequestHandler({
      authenticator: { authenticate: async () => ({ ownerId: "user-1" }) }, pool, market, provider,
    });
    const response = await guarded(request({ message: "List requirements", projectId: "foreign-project" }));
    expect(response.status).toBe(403);
    expect(provider.complete).not.toHaveBeenCalled();
  });

  it("rejects malformed input and requires the authenticated session", async () => {
    const { handler } = makeHandler({ complete: async () => ({ message: { role: "assistant", content: "ok" } }) });
    expect((await handler(request({ message: "" }))).status).toBe(400);
    const unauthenticated = createStroyMaxRequestHandler({
      authenticator: { authenticate: async () => null },
      pool: {} as BimSqlPool,
      market: {} as ConstructionMarketRepository,
      provider: { complete: async () => ({ message: { role: "assistant", content: "ok" } }) },
    });
    expect((await unauthenticated(request({ message: "Hello" }))).status).toBe(401);
  });
});
