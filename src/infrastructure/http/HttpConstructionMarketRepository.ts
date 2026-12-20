import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import type {
  BimMaterialRequirement,
  ConstructionProduct,
  MarketOffer,
  Supplier,
} from "@/domain/market/ConstructionMarket";

export interface HttpConstructionMarketRepositoryOptions {
  basePath?: string;
  fetcher?: typeof fetch;
  csrfTokenProvider?: () => string | null;
}

export class MarketApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "MarketApiError";
  }
}

/**
 * Production HTTP adapter for the shared BUILDVERSE market API.
 * It never falls back to browser storage or sample data.
 * Authentication and tenant authorization are enforced by the API using the
 * same-origin session cookie; client-supplied owner IDs are never trusted.
 */
export class HttpConstructionMarketRepository implements ConstructionMarketRepository {
  private readonly basePath: string;
  private readonly fetcher: typeof fetch;
  private readonly csrfTokenProvider?: () => string | null;

  constructor(options: HttpConstructionMarketRepositoryOptions = {}) {
    this.basePath = (options.basePath ?? "/api/v1/market").replace(/\/$/, "");
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.csrfTokenProvider = options.csrfTokenProvider;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const method = (init.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (init.body) headers.set("Content-Type", "application/json");
    if (method !== "GET" && method !== "HEAD") {
      const csrfToken = this.csrfTokenProvider?.();
      if (!csrfToken) throw new MarketApiError("A valid CSRF token is required for market changes.", 403, "CSRF_TOKEN_MISSING");
      headers.set("x-csrf-token", csrfToken);
    }
    const response = await this.fetcher(`${this.basePath}${path}`, {
      ...init, credentials: "include", cache: "no-store", headers,
    });

    if (!response.ok) {
      let message = `Market API request failed (${response.status})`;
      let code: string | undefined;
      try {
        const payload: unknown = await response.json();
        if (typeof payload === "object" && payload !== null) {
          const record = payload as Record<string, unknown>;
          if (typeof record.message === "string") message = record.message;
          if (typeof record.code === "string") code = record.code;
        }
      } catch {
        // Keep the status-based error; response bodies are not guaranteed to be JSON.
      }
      throw new MarketApiError(message, response.status, code);
    }

    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  async listSuppliers(region?: string): Promise<Supplier[]> {
    const query = new URLSearchParams();
    if (region) query.set("region", region);
    const suffix = query.size ? `?${query.toString()}` : "";
    return this.request<Supplier[]>(`/suppliers${suffix}`);
  }

  async getProduct(productId: string): Promise<ConstructionProduct | null> {
    if (!productId.trim()) throw new Error("Product id is required");
    try {
      return await this.request<ConstructionProduct>(`/products/${encodeURIComponent(productId)}`);
    } catch (error) {
      if (error instanceof MarketApiError && error.status === 404) return null;
      throw error;
    }
  }

  async searchProducts(query: string, category?: string): Promise<ConstructionProduct[]> {
    const params = new URLSearchParams({ query });
    if (category) params.set("category", category);
    return this.request<ConstructionProduct[]>(`/products?${params.toString()}`);
  }

  async listOffers(productId: string, region: string): Promise<MarketOffer[]> {
    if (!productId.trim() || !region.trim()) throw new Error("Product id and delivery region are required");
    const params = new URLSearchParams({ region });
    return this.request<MarketOffer[]>(`/products/${encodeURIComponent(productId)}/offers?${params.toString()}`);
  }

  async revokeOffer(offerId: string, _actorUserId: string, reason: string): Promise<void> {
    if (!offerId.trim() || !reason.trim()) throw new Error("Offer id and revocation reason are required");
    await this.request<void>(`/offers/${encodeURIComponent(offerId)}/revoke`, { method: "POST", body: JSON.stringify({ reason }) });
  }

  async saveRequirement(requirement: BimMaterialRequirement): Promise<BimMaterialRequirement> {
    return this.request<BimMaterialRequirement>("/requirements", {
      method: "POST",
      body: JSON.stringify(requirement),
    });
  }

  async reviewRequirement(requirementId: string, _actorUserId: string, decision: "approved" | "rejected", reason?: string): Promise<BimMaterialRequirement> {
    if (!requirementId.trim()) throw new Error("Requirement id is required");
    return this.request<BimMaterialRequirement>(`/requirements/${encodeURIComponent(requirementId)}/review`, {
      method: "POST", body: JSON.stringify({ decision, reason }),
    });
  }

  async listRequirements(
    ownerId: string,
    projectId: string,
    modelRevisionId?: string,
  ): Promise<BimMaterialRequirement[]> {
    if (!ownerId.trim() || !projectId.trim()) throw new Error("Owner and project scope are required");
    const params = new URLSearchParams({ projectId });
    if (modelRevisionId) params.set("modelRevisionId", modelRevisionId);
    // ownerId is deliberately omitted: the server derives the tenant from the authenticated session.
    return this.request<BimMaterialRequirement[]>(`/requirements?${params.toString()}`);
  }
}
