import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SupplierWorkspace from "./SupplierWorkspace";

vi.mock("@/hooks/useAuth", () => ({ getCurrentCsrfToken: () => "csrf-token" }));

const supplier = { id: "supplier-1", legalName: "Supplier GmbH", displayName: "Supplier" };
const entry = { entryId: "entry-1", supplierId: "supplier-1", productId: "product-1", supplierSku: "SKU-1", catalogueStatus: "published" as const };
const publishedOffer = {
  id: "offer-1", supplierId: "supplier-1", productId: "product-1", sourceType: "manual_quote",
  sourceReference: "quote-1", observedAt: "2026-12-28T10:00:00.000Z", validUntil: "2099-01-05T10:00:00.000Z",
  priceMinor: 125000, currency: "EUR", unit: "piece", taxRatePercent: 19, taxIncluded: true,
  availability: "in_stock", leadTimeDays: 3, deliveryRegion: "DE-Hessen", deliveryTerms: null,
  verificationStatus: "supplier_confirmed" as const, publicationStatus: "published" as const,
};
type TestOffer = Omit<typeof publishedOffer, "verificationStatus" | "publicationStatus"> & { verificationStatus: "supplier_confirmed" | "unverified"; publicationStatus: "published" | "draft" | "withdrawn" };
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("SupplierWorkspace", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let offers: TestOffer[];
  let uuid: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    offers = [{ ...publishedOffer }];
    uuid = vi.fn().mockReturnValueOnce("stable-key-1").mockReturnValueOnce("stable-key-2");
    vi.stubGlobal("crypto", { randomUUID: uuid });
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.endsWith("/api/v1/market/my-suppliers")) return jsonResponse([supplier]);
      if (url.endsWith("/catalogue-entries")) return jsonResponse([entry]);
      if (url.endsWith("/offers") && method === "GET") return jsonResponse(offers);
      if (url.endsWith("/offers/offer-1/revisions") && method === "POST") {
        const payload = JSON.parse(String(init?.body));
        const created = { ...publishedOffer, id: "offer-2", priceMinor: payload.priceMinor,
          sourceReference: payload.sourceReference, verificationStatus: "unverified" as const,
          publicationStatus: "draft" as const };
        offers = [...offers, created];
        return jsonResponse({ offer: created, replayed: false }, 201);
      }
      if (url.endsWith("/offers/offer-1/withdraw") && method === "POST") {
        const calls = fetchMock.mock.calls.filter(call => String(call[0]).endsWith("/offers/offer-1/withdraw"));
        if (calls.length === 1) return jsonResponse({ code: "TEMPORARY_FAILURE" }, 503);
        offers = [{ ...publishedOffer, publicationStatus: "withdrawn" }];
        return jsonResponse({ offer: offers[0], replayed: false });
      }
      if (url.endsWith("/offers") && method === "POST") {
        const payload = JSON.parse(String(init?.body));
        const calls = fetchMock.mock.calls.filter(call => String(call[0]).endsWith("/offers") && (call[1]?.method ?? "GET") === "POST");
        if (calls.length === 1) return jsonResponse({ code: "TEMPORARY_FAILURE" }, 503);
        const created = { ...publishedOffer, id: "offer-new", priceMinor: payload.priceMinor,
          sourceReference: payload.sourceReference, verificationStatus: "unverified" as const,
          publicationStatus: "draft" as const };
        offers = [...offers, created];
        return jsonResponse({ offer: created, replayed: false }, 201);
      }
      return jsonResponse({ code: "NOT_FOUND" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("loads the authorized supplier workspace and displays server-backed offers", async () => {
    render(<SupplierWorkspace />);
    expect(await screen.findByText("Рабочее пространство поставщика")).toBeTruthy();
    expect(await screen.findByText("Товар product-1 · 125000 EUR/piece")).toBeTruthy();
    expect(screen.getByText(/Опубликовано · Подтверждено поставщиком/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/market/my-suppliers", expect.objectContaining({ credentials: "include", cache: "no-store" }));
  });

  it("uses a new idempotency key when commercial data changes after a failed create", async () => {
    render(<SupplierWorkspace />);
    await screen.findByText("Рабочее пространство поставщика");
    const price = await screen.findByLabelText("Цена в минимальных единицах");
    fireEvent.change(price, { target: { value: "125000" } });
    fireEvent.change(screen.getByLabelText("Источник / номер документа"), { target: { value: "quote-1" } });
    fireEvent.change(screen.getByLabelText("Регион доставки"), { target: { value: "DE-Hessen" } });
    const save = screen.getByRole("button", { name: "Сохранить черновик" });
    fireEvent.click(save);
    await screen.findByRole("alert");
    fireEvent.change(price, { target: { value: "130000" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить черновик" }));
    await screen.findByText("Черновик сохранён на сервере. Он ещё не подтверждён и не опубликован.");
    const calls = fetchMock.mock.calls.filter(call => String(call[0]).endsWith("/offers") && call[1]?.method === "POST");
    expect(calls).toHaveLength(2);
    expect(new Headers(calls[0][1]?.headers).get("Idempotency-Key")).toBe("stable-key-1");
    expect(new Headers(calls[1][1]?.headers).get("Idempotency-Key")).toBe("stable-key-2");
    expect(JSON.parse(String(calls[0][1]?.body)).priceMinor).toBe(125000);
    expect(JSON.parse(String(calls[1][1]?.body)).priceMinor).toBe(130000);
  });

  it("creates a new immutable revision from the published supplier offer", async () => {
    render(<SupplierWorkspace />);
    await screen.findByText("Рабочее пространство поставщика");
    fireEvent.click(await screen.findByRole("button", { name: "Создать новую редакцию" }));
    fireEvent.change(screen.getByLabelText("Причина изменения"), { target: { value: "Обновление прайс-листа поставщика" } });
    fireEvent.change(screen.getByLabelText("Новая цена в минимальных единицах"), { target: { value: "135000" } });
    fireEvent.change(screen.getAllByLabelText("Источник / номер документа")[1], { target: { value: "quote-revision-2" } });
    fireEvent.change(screen.getByLabelText("Новый срок действия"), { target: { value: "2099-01-10T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить новую редакцию" }));
    await screen.findByText("Новая редакция сохранена отдельной записью. Предыдущая редакция и её условия не перезаписаны.");
    const call=fetchMock.mock.calls.find(call=>String(call[0]).endsWith("/offers/offer-1/revisions"));
    expect(call).toBeTruthy();
    expect(JSON.parse(String(call?.[1]?.body))).toEqual(expect.objectContaining({reason:"Обновление прайс-листа поставщика",priceMinor:135000,currency:"EUR",unit:"piece",sourceReference:"quote-revision-2"}));
    expect(new Headers(call?.[1]?.headers).get("Idempotency-Key")).toBe("stable-key-1");
  });

  it("reuses the same idempotency key when retrying a failed withdrawal", async () => {
    render(<SupplierWorkspace />);
    const withdraw = await screen.findByRole("button", { name: "Снять с публикации" });
    fireEvent.click(withdraw);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Снять с публикации" }));
    await screen.findByText("Снято с публикации. Запись сохранена в истории.");
    const calls = fetchMock.mock.calls.filter(call => String(call[0]).endsWith("/offers/offer-1/withdraw"));
    expect(calls).toHaveLength(2);
    expect(new Headers(calls[0][1]?.headers).get("Idempotency-Key")).toBe("stable-key-1");
    expect(new Headers(calls[1][1]?.headers).get("Idempotency-Key")).toBe("stable-key-1");
  });
});
