import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarketplaceContent from "./MarketplaceContent";
const mocks = vi.hoisted(() => ({ searchProducts: vi.fn(), listOffers: vi.fn(), listSuppliers: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ getCurrentCsrfToken: () => "csrf-token" }));
vi.mock("@/infrastructure/http/HttpConstructionMarketRepository", () => ({
  HttpConstructionMarketRepository: class {
    searchProducts = mocks.searchProducts;
    listOffers = mocks.listOffers;
    listSuppliers = mocks.listSuppliers;
  },
  MarketApiError: class extends Error { status = 401; },
}));
describe("MarketplaceContent", () => {
  afterEach(() => { mocks.searchProducts.mockReset(); mocks.listOffers.mockReset(); mocks.listSuppliers.mockReset(); });
  it("searches the server catalogue and renders only returned products", async () => {
    mocks.searchProducts.mockResolvedValue([{ id: "p-1", manufacturer: "Producer", name: "Concrete C30/37", category: "concrete", technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [] }]);
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "concrete" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    expect(await screen.findByText("Concrete C30/37")).toBeInTheDocument();
    expect(mocks.searchProducts).toHaveBeenCalledWith("concrete");
  });
  it("does not display fabricated results when the server returns an empty catalogue", async () => {
    mocks.searchProducts.mockResolvedValue([]);
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "brick" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    expect(await screen.findByText("По этому запросу опубликованные товары не найдены.")).toBeInTheDocument();
  });
  it("loads region-specific offers and supplier identities from the shared API", async () => {
    mocks.searchProducts.mockResolvedValue([{ id: "p-1", manufacturer: "Producer", name: "Concrete C30/37", category: "concrete", technicalAttributes: {}, declaredUnit: "m3", certificates: [] }]);
    mocks.listOffers.mockResolvedValue([{ id: "o-1", supplierId: "s-1", productId: "p-1", sourceType: "manual_quote", sourceReference: "quote-1", observedAt: "2026-12-20T10:00:00.000Z", validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 12500, currency: "EUR", unit: "m3", taxRatePercent: 19, taxIncluded: true, availability: "in_stock", leadTimeDays: 2, deliveryRegion: "DE-HE", verificationStatus: "supplier_confirmed" }]);
    mocks.listSuppliers.mockResolvedValue([{ id: "s-1", legalName: "Bau GmbH", displayName: "Bau GmbH", countryCode: "DE", verificationStatus: "verified" }]);
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "concrete" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    await screen.findByText("Concrete C30/37");
    fireEvent.change(screen.getByLabelText("Регион доставки для просмотра предложений"), { target: { value: "DE-HE" } });
    fireEvent.click(screen.getByRole("button", { name: "Предложения поставщиков" }));
    expect(await screen.findByText("Bau GmbH")).toBeInTheDocument();
    expect(mocks.listOffers).toHaveBeenCalledWith("p-1", "DE-HE");
  });
  it("shows a server error without replacing it with sample products", async () => {
    mocks.searchProducts.mockRejectedValue(new Error("network unavailable"));
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "brick" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось получить каталог с сервера.");
    await waitFor(() => expect(screen.queryByText("Concrete C30/37")).not.toBeInTheDocument());
  });
});
