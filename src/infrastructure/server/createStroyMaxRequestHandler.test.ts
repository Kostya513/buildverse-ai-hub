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
  it("exposes offer comparison only with explicit region and currency and compares approved requirements deterministically", async () => {
    const requirement = {
      id: "requirement-1", ownerId: "user-1", projectId: "project-1", modelRevisionId: "revision-1",
      elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete",
      specification: { strength: "C30" }, quantity: 12, unit: "m3", requiredBy: null, status: "approved",
    };
    const product = {
      id: "product-1", manufacturer: "Factory", name: "Concrete C30", category: "concrete",
      technicalAttributes: { strength: "C30" }, declaredUnit: "m3", certificates: [],
    };
    const supplier = {
      id: "supplier-1", legalName: "Factory GmbH", displayName: "Factory", countryCode: "DE",
      verificationStatus: "verified",
    };
    const offer = {
      id: "offer-1", supplierId: "supplier-1", productId: "product-1", sourceType: "manual_quote",
      sourceReference: "quote-2026-001", observedAt: "2026-12-21T10:00:00.000Z",
      validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 12500, currency: "EUR", unit: "m3",
      taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 4,
      deliveryRegion: "DE-HE", verificationStatus: "transaction_verified",
    };
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({ message: { role: "assistant", content: null, tool_calls: [
          { id: "call-compare", type: "function", function: { name: "market_compare_requirement_offers", arguments: "{\"requirementId\":\"requirement-1\"}" } },
        ] } })
        .mockResolvedValueOnce({ message: { role: "assistant", content: "Предложение соответствует заданным параметрам." } }),
    } as unknown as StroyMaxChatCompletionProvider;
    const h = makeHandler(provider);
    vi.mocked(h.market.listRequirements).mockResolvedValue([requirement] as never);
    vi.mocked(h.market.searchProducts).mockResolvedValue([product] as never);
    vi.mocked(h.market.listSuppliers).mockResolvedValue([supplier] as never);
    vi.mocked(h.market.listOffers).mockResolvedValue([offer] as never);
    const handler = createStroyMaxRequestHandler({
      authenticator: h.authenticator as never,
      pool: {
        connect: async () => ({ query: async () => ({ rows: [{ role: "owner" }], rowCount: 1 }), release: vi.fn() }),
      } as never,
      market: h.market,
      provider,
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });
    const response = await handler(request({
      message: "Сравни предложения для требования",
      projectId: "project-1", modelRevisionId: "revision-1", region: "DE-HE", currency: "EUR",
    }));
    expect(response.status).toBe(200);
    expect(h.market.listRequirements).toHaveBeenCalledWith("user-1", "project-1", "revision-1");
    expect(h.market.listOffers).toHaveBeenCalledWith("product-1", "DE-HE");
    const toolMessage = (provider.complete as ReturnType<typeof vi.fn>).mock.calls[1][0].messages.find((item: { role: string }) => item.role === "tool");
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toContain('"status":"compatible"');
    expect(toolMessage?.content).toContain('"score":100');
  });

  it("does not offer price comparison without an explicit currency", async () => {
    const provider = {
      complete: vi.fn(async () => ({ message: { role: "assistant", content: "Укажите валюту сравнения." } })),
    } as unknown as StroyMaxChatCompletionProvider;
    const { handler } = makeHandler(provider);
    const response = await handler(request({
      message: "Сравни предложения", projectId: "project-1", region: "DE-HE",
    }));
    expect(response.status).toBe(200);
    const advertised = (provider.complete as ReturnType<typeof vi.fn>).mock.calls[0][0].tools;
    expect(advertised.map((tool: { function: { name: string } }) => tool.function.name))
      .not.toContain("market_compare_requirement_offers");
  });

  it("refuses to compare a draft BIM requirement even if the model requests the tool", async () => {
    const provider = {
      complete: vi.fn()
        .mockResolvedValueOnce({ message: { role: "assistant", content: null, tool_calls: [
          { id: "call-compare", type: "function", function: { name: "market_compare_requirement_offers", arguments: "{\"requirementId\":\"requirement-1\"}" } },
        ] } })
        .mockResolvedValueOnce({ message: { role: "assistant", content: "Требование не утверждено." } }),
    } as unknown as StroyMaxChatCompletionProvider;
    const h = makeHandler(provider);
    vi.mocked(h.market.listRequirements).mockResolvedValue([{
      id: "requirement-1", ownerId: "user-1", projectId: "project-1", modelRevisionId: "revision-1",
      elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete",
      specification: {}, quantity: 1, unit: "m3", requiredBy: null, status: "draft",
    }] as never);
    const handler = createStroyMaxRequestHandler({
      authenticator: h.authenticator as never,
      pool: { connect: async () => ({ query: async () => ({ rows: [{ role: "owner" }], rowCount: 1 }), release: vi.fn() }) } as never,
      market: h.market, provider,
    });
    const response = await handler(request({
      message: "Compare this requirement", projectId: "project-1", region: "DE-HE", currency: "EUR",
    }));
    expect(response.status).toBe(200);
    const toolMessage = (provider.complete as ReturnType<typeof vi.fn>).mock.calls[1][0].messages.find((item: { role: string }) => item.role === "tool");
    expect(toolMessage?.content).toContain("Only approved BIM requirements");
    expect(h.market.searchProducts).not.toHaveBeenCalled();
  });

});
