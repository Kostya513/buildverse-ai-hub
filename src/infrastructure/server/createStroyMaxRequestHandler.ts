import { z } from "zod";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type { StroyMaxChatCompletionProvider, StroyMaxMessage, StroyMaxToolDefinition } from "@/application/ports/StroyMaxChatCompletionProvider";
import { matchMarketOffer } from "@/domain/market/MarketMatching";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";
export interface StroyMaxRequestHandlerOptions {
  authenticator: BimSessionAuthenticator; pool: BimSqlPool; market: ConstructionMarketRepository;
  provider: StroyMaxChatCompletionProvider | null; now?: () => Date;
}
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
});
const requestSchema = z.object({
  message: z.string().trim().min(1).max(8000), projectId: z.string().trim().min(1).max(128).optional(),
  modelRevisionId: z.string().trim().min(1).max(128).optional(), region: z.string().trim().min(1).max(64).optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
});
const tools: StroyMaxToolDefinition[] = [
  { type: "function", function: { name: "market_search_products",
    description: "Search the shared BUILDVERSE construction catalogue. Returns only published server records.",
    parameters: { type: "object", properties: { query: { type: "string", minLength: 1, maxLength: 160 }, category: { type: "string", maxLength: 100 } }, required: ["query"], additionalProperties: false } } },
  { type: "function", function: { name: "market_list_offers",
    description: "List current verified supplier offers for a catalogue product in the user-provided delivery region.",
    parameters: { type: "object", properties: { productId: { type: "string", minLength: 1, maxLength: 128 } }, required: ["productId"], additionalProperties: false } } },
  { type: "function", function: { name: "bim_list_requirements",
    description: "List server-stored BIM procurement requirements in the authenticated project and optional model revision.",
    parameters: { type: "object", properties: {}, additionalProperties: false } } },
  { type: "function", function: { name: "market_compare_requirement_offers",
    description: "Deterministically compare current market offers against an approved BIM requirement. Does not approve or purchase anything.",
    parameters: { type: "object", properties: { requirementId: { type: "string", minLength: 1, maxLength: 128 } }, required: ["requirementId"], additionalProperties: false } } },
];
const parseArguments = (raw: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Tool arguments must be a JSON object");
  return value as Record<string, unknown>;
};
export const createStroyMaxRequestHandler = (options: StroyMaxRequestHandlerOptions) =>
  async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname !== "/api/v1/agent/stroymax/chat") return json({ code: "STROYMAX_ROUTE_NOT_FOUND" }, 404);
    if (request.method !== "POST") return json({ code: "METHOD_NOT_ALLOWED" }, 405);
    const session = await options.authenticator.authenticate(request, "write");
    if (!session?.ownerId) return json({ code: "UNAUTHENTICATED" }, 401);
    if (!options.provider) return json({ code: "STROYMAX_MODEL_NOT_CONFIGURED", message: "СтройМакс: серверная языковая модель не подключена." }, 503);
    if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return json({ code: "JSON_REQUIRED" }, 415);
    let body: unknown;
    try { body = await request.json(); } catch { return json({ code: "INVALID_JSON" }, 400); }
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) return json({ code: "STROYMAX_REQUEST_INVALID" }, 400);
    const { message, projectId, modelRevisionId, region, currency } = parsed.data;
    if (projectId) {
      const client = await options.pool.connect();
      try {
        const membership = await client.query<{ role: string }>(
          `SELECT role FROM buildverse_project_memberships
           WHERE project_id=$1 AND user_id=$2 AND model_id IS NULL AND revoked_at IS NULL
             AND role IN ('owner','admin','editor','viewer') LIMIT 1`, [projectId, session.ownerId],
        );
        if (!membership.rows.length) return json({ code: "FORBIDDEN", message: "Нет доступа к проекту." }, 403);
      } finally { client.release(); }
    }
    const systemPrompt = [
      "Ты — СтройМакс, главный AI-агент BUILDVERSE для строительных проектов.",
      "Работай только с подтверждёнными данными, полученными через разрешённые инструменты.",
      "Не выдумывай товары, цены, поставщиков, наличие, сроки, технические характеристики или результаты BIM.",
      "Отделяй факты каталога от предположений и явно указывай, если данных недостаточно.",
      "Сопоставление предложений выполняется детерминированным серверным инструментом.",
      "Никогда не утверждай закупку, не отправляй заказ, не заключай договор и не совершай платёж.",
      "Любое назначение товара, согласование, RFQ или закупка требуют отдельного действия и подтверждения уполномоченного пользователя.",
      projectId ? `Активный проект: ${projectId}.` : "Проект не выбран; не выполняй проектные операции.",
      modelRevisionId ? `Версия BIM-модели: ${modelRevisionId}.` : "",
      region ? `Регион поставки, указанный пользователем: ${region}.` : "Регион поставки не указан; не делай выводов о доступности доставки.",
      currency ? `Валюта сравнения, указанная пользователем: ${currency}.` : "Валюта сравнения не указана; не делай выводов о сопоставимости цен.",
      "Отвечай на языке пользователя. Будь конкретным и кратким.",
    ].filter(Boolean).join("\n");
    const conversation: StroyMaxMessage[] = [{ role: "system", content: systemPrompt }, { role: "user", content: message }];
    let toolCallCount = 0;
    try {
      for (let round = 0; round < 5; round += 1) {
        const completion = await options.provider.complete({
          messages: conversation,
          tools: projectId ? tools.filter((tool) => {
            if (tool.function.name === "market_list_offers" || tool.function.name === "market_compare_requirement_offers") return Boolean(region && currency);
            return true;
          }) : [],
        });
        conversation.push(completion.message);
        const calls = completion.message.tool_calls ?? [];
        if (!calls.length) {
          const answer = completion.message.content?.trim();
          return answer ? json({ answer: answer.slice(0, 16000), toolsUsed: toolCallCount }) : json({ code: "STROYMAX_EMPTY_RESPONSE" }, 502);
        }
        for (const call of calls) {
          toolCallCount += 1;
          if (toolCallCount > 8) return json({ code: "STROYMAX_TOOL_LIMIT" }, 502);
          let result: unknown;
          try {
            const args = parseArguments(call.function.arguments);
            switch (call.function.name) {
              case "market_search_products": {
                const input = z.object({ query: z.string().trim().min(1).max(160), category: z.string().trim().min(1).max(100).optional() }).strict().parse(args);
                result = await options.market.searchProducts(input.query, input.category); break;
              }
              case "market_list_offers": {
                const input = z.object({ productId: z.string().trim().min(1).max(128) }).strict().parse(args);
                if (!projectId || !region) throw new Error("Project and delivery region are required");
                result = await options.market.listOffers(input.productId, region); break;
              }
              case "bim_list_requirements": {
                z.object({}).strict().parse(args);
                if (!projectId) throw new Error("An active project is required");
                result = await options.market.listRequirements(session.ownerId, projectId, modelRevisionId); break;
              }
              case "market_compare_requirement_offers": {
                const input = z.object({ requirementId: z.string().trim().min(1).max(128) }).strict().parse(args);
                if (!projectId || !region || !currency) throw new Error("Project, delivery region and comparison currency are required");
                const requirements = await options.market.listRequirements(session.ownerId, projectId, modelRevisionId);
                const requirement = requirements.find((item) => item.id === input.requirementId);
                if (!requirement) throw new Error("BIM requirement not found in the active project");
                if (requirement.status !== "approved") throw new Error("Only approved BIM requirements can be compared for procurement");
                const searchText = [requirement.productCategory, ...Object.entries(requirement.specification).flatMap(([key, value]) => [key, String(value)])].join(" ");
                const products = await options.market.searchProducts(searchText, requirement.productCategory);
                const suppliers = await options.market.listSuppliers(region);
                const comparisons = [];
                for (const product of products.slice(0, 20)) {
                  const offers = await options.market.listOffers(product.id, region);
                  for (const offer of offers.slice(0, 10)) {
                    const supplier = suppliers.find((item) => item.id === offer.supplierId) ?? null;
                    const match = matchMarketOffer(requirement, product, offer, supplier, {
                      region, currency, now: (options.now ?? (() => new Date()))().toISOString(),
                    });
                    comparisons.push({ product, offer, supplier, match });
                  }
                }
                result = comparisons; break;
              }
              default: result = { error: "Tool is not permitted" };
            }
          } catch (error) {
            result = { error: error instanceof Error ? error.message : "Tool execution failed" };
          }
          conversation.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) ?? "null" });
        }
      }
      return json({ code: "STROYMAX_TOOL_ROUND_LIMIT" }, 502);
    } catch {
      return json({ code: "STROYMAX_PROVIDER_UNAVAILABLE", message: "Не удалось получить ответ от языковой модели СтройМакса." }, 502);
    }
  };
