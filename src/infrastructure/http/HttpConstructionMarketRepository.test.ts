// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { HttpConstructionMarketRepository, MarketApiError } from "./HttpConstructionMarketRepository";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";

const supplier: Supplier = {
  id: "supplier-1", legalName: "Bau GmbH", displayName: "Bau", countryCode: "DE", verificationStatus: "verified",
};
const product: ConstructionProduct = {
  id: "product/1", manufacturer: "Producer", name: "Concrete C30/37",
  category: "concrete", technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [],
};
const offer: MarketOffer = {
  id: "offer-1", supplierId: supplier.id, productId: product.id, sourceType: "manual_quote",
  sourceReference: "quote-001", observedAt: "2026-12-18T10:00:00.000Z",
  validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 12500, currency: "EUR", unit: "m3",
  taxRatePercent: 19, taxIncluded: false, availability: "in_stock", leadTimeDays: 2,
  deliveryRegion: "DE-HE", verificationStatus: "supplier_confirmed",
};
const requirement: BimMaterialRequirement = {
  id: "req-1", ownerId: "owner-a", projectId: "project-a", modelRevisionId: "revision-1",
  elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete",
  specification: { strengthClass: "C30/37" }, quantity: 12, unit: "m3", requiredBy: null, status: "draft",
};

const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
} as Response);

describe("HttpConstructionMarketRepository", () => {
  it("uses the shared API with same-origin credentials and no-store caching", async () => {
    const fetcher = vi.fn().mockResolvedValue(response([product]));
    const repository = new HttpConstructionMarketRepository({ fetcher });
    await expect(repository.searchProducts("concrete", "concrete")).resolves.toEqual([product]);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/products?query=concrete&category=concrete",
      expect.objectContaining({ credentials: "include", cache: "no-store" }),
    );
  });

  it("encodes product identifiers and requests region-specific offers", async () => {
    const fetcher = vi.fn().mockResolvedValue(response([offer]));
    const repository = new HttpConstructionMarketRepository({ fetcher });
    await expect(repository.listOffers("product/1", "DE-HE")).resolves.toEqual([offer]);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/products/product%2F1/offers?region=DE-HE",
      expect.any(Object),
    );
  });

  it("does not send caller-supplied owner identity as an authorization claim", async () => {
    const fetcher = vi.fn().mockResolvedValue(response([requirement]));
    const repository = new HttpConstructionMarketRepository({ fetcher });
    await repository.listRequirements("owner-a", "project-a", "revision-1");
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/requirements?projectId=project-a&modelRevisionId=revision-1",
      expect.any(Object),
    );
  });

  it("reviews a requirement through the authenticated API with CSRF protection", async () => {
    const reviewed = { ...requirement, status: "approved" as const };
    const fetcher = vi.fn().mockResolvedValue(response(reviewed));
    const repository = new HttpConstructionMarketRepository({ fetcher, csrfTokenProvider: () => "csrf-token" });
    await expect(repository.reviewRequirement("req-1", "untrusted-client-actor", "approved")).resolves.toEqual(reviewed);
    expect(fetcher).toHaveBeenCalledWith("/api/v1/market/requirements/req-1/review", expect.objectContaining({
      method: "POST", body: JSON.stringify({ decision: "approved", reason: undefined }),
    }));
    const init = fetcher.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("x-csrf-token")).toBe("csrf-token");
  });

  it("returns null only for a missing product and propagates other API errors", async () => {
    const missing = new HttpConstructionMarketRepository({
      fetcher: vi.fn().mockResolvedValue(response({ code: "NOT_FOUND", message: "Missing" }, 404)),
    });
    await expect(missing.getProduct("missing")).resolves.toBeNull();

    const unavailable = new HttpConstructionMarketRepository({
      fetcher: vi.fn().mockResolvedValue(response({ code: "UNAVAILABLE", message: "Try later" }, 503)),
    });
    await expect(unavailable.getProduct("product-1")).rejects.toMatchObject({
      name: "MarketApiError", status: 503, code: "UNAVAILABLE",
    } satisfies Partial<MarketApiError>);
  });

  it("sends requirements as authenticated POST requests", async () => {
    const fetcher = vi.fn().mockResolvedValue(response(requirement, 201));
    const repository = new HttpConstructionMarketRepository({ fetcher, csrfTokenProvider: () => "csrf-token" });
    await expect(repository.saveRequirement(requirement)).resolves.toEqual(requirement);
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/market/requirements",
      expect.objectContaining({ method: "POST", credentials: "include", body: JSON.stringify(requirement) }),
    );
    const requestInit = fetcher.mock.calls[0][1] as RequestInit;
    expect(new Headers(requestInit.headers).get("x-csrf-token")).toBe("csrf-token");
  });
});
