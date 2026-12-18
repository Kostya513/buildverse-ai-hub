import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import {
  assertValidBimMaterialRequirement,
  validateMarketOffer,
  type BimMaterialRequirement,
  type ConstructionProduct,
  type MarketOffer,
  type Supplier,
} from "@/domain/market/ConstructionMarket";

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
interface State {
  suppliers: Supplier[];
  products: ConstructionProduct[];
  offers: MarketOffer[];
  requirements: BimMaterialRequirement[];
}
interface Options {
  storage?: StorageLike;
  storageKey?: string;
  now?: () => string;
}
const empty = (): State => ({ suppliers: [], products: [], offers: [], requirements: [] });
const browserStorage: StorageLike | undefined = typeof localStorage === "undefined" ? undefined : localStorage;
const normalize = (value: string): string => value.trim().toLocaleLowerCase();

const isState = (value: unknown): value is State => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<State>;
  return Array.isArray(candidate.suppliers) && Array.isArray(candidate.products) &&
    Array.isArray(candidate.offers) && Array.isArray(candidate.requirements);
};

/**
 * Browser-local market adapter for prototypes and offline workflows.
 * It deliberately contains no network integration and no invented market data.
 */
export class LocalConstructionMarketRepository implements ConstructionMarketRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private readonly now: () => string;
  private memory = empty();

  constructor(options: Options = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-construction-market:v1";
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private read(): State {
    if (!this.storage) return this.memory;
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return empty();
    try {
      const parsed: unknown = JSON.parse(raw);
      return isState(parsed) ? parsed : empty();
    } catch {
      return empty();
    }
  }

  private write(state: State): void {
    this.memory = state;
    this.storage?.setItem(this.storageKey, JSON.stringify(state));
  }

  /** Explicit ingestion hook. Callers must supply sourced supplier records. */
  async upsertSupplier(supplier: Supplier): Promise<void> {
    if (!supplier.id.trim() || !supplier.legalName.trim() || !supplier.displayName.trim()) {
      throw new Error("Supplier id and legal/display names are required");
    }
    const state = this.read();
    this.write({ ...state, suppliers: [...state.suppliers.filter((item) => item.id !== supplier.id), supplier] });
  }

  /** Explicit ingestion hook. No product is created from a BIM description implicitly. */
  async upsertProduct(product: ConstructionProduct): Promise<void> {
    if (!product.id.trim() || !product.name.trim() || !product.category.trim() || !product.declaredUnit.trim()) {
      throw new Error("Product id, name, category and declared unit are required");
    }
    const state = this.read();
    this.write({ ...state, products: [...state.products.filter((item) => item.id !== product.id), product] });
  }

  /** Offer records are accepted only with source provenance and valid price metadata. */
  async upsertOffer(offer: MarketOffer): Promise<void> {
    const issues = validateMarketOffer(offer, { now: this.now() });
    if (issues.length) throw new Error(`Invalid market offer: ${issues.join("; ")}`);
    const state = this.read();
    if (!state.suppliers.some((supplier) => supplier.id === offer.supplierId)) {
      throw new Error("Offer supplier must exist in the local market catalogue");
    }
    if (!state.products.some((product) => product.id === offer.productId)) {
      throw new Error("Offer product must exist in the local market catalogue");
    }
    this.write({ ...state, offers: [...state.offers.filter((item) => item.id !== offer.id), offer] });
  }

  async listSuppliers(region?: string): Promise<Supplier[]> {
    const suppliers = this.read().suppliers;
    if (!region?.trim()) return suppliers;
    const regionKey = normalize(region);
    const state = this.read();
    const supplierIdsWithRegionalOffers = new Set(state.offers
      .filter((offer) => normalize(offer.deliveryRegion) === regionKey)
      .map((offer) => offer.supplierId));
    return suppliers.filter((supplier) => supplierIdsWithRegionalOffers.has(supplier.id));
  }

  async getProduct(productId: string): Promise<ConstructionProduct | null> {
    return this.read().products.find((product) => product.id === productId) ?? null;
  }

  async searchProducts(query: string, category?: string): Promise<ConstructionProduct[]> {
    const term = normalize(query);
    const categoryKey = category?.trim() ? normalize(category) : null;
    return this.read().products.filter((product) => {
      if (categoryKey && normalize(product.category) !== categoryKey) return false;
      if (!term) return true;
      return [product.name, product.manufacturer, product.sku ?? "", product.category, product.description ?? ""]
        .some((value) => normalize(value).includes(term));
    });
  }

  async listOffers(productId: string, region: string): Promise<MarketOffer[]> {
    const regionKey = normalize(region);
    return this.read().offers
      .filter((offer) => offer.productId === productId && normalize(offer.deliveryRegion) === regionKey)
      .sort((a, b) => a.priceMinor - b.priceMinor || a.id.localeCompare(b.id));
  }

  async saveRequirement(requirement: BimMaterialRequirement): Promise<BimMaterialRequirement> {
    assertValidBimMaterialRequirement(requirement);
    const state = this.read();
    const existing = state.requirements.find((item) => item.id === requirement.id);
    if (existing && (existing.ownerId !== requirement.ownerId || existing.projectId !== requirement.projectId)) {
      throw new Error("Requirement id is already owned by another owner or project");
    }
    const saved = { ...requirement, specification: { ...requirement.specification } };
    this.write({ ...state, requirements: [...state.requirements.filter((item) => item.id !== saved.id), saved] });
    return saved;
  }

  async listRequirements(ownerId: string, projectId: string, modelRevisionId?: string): Promise<BimMaterialRequirement[]> {
    if (!ownerId.trim() || !projectId.trim()) return [];
    return this.read().requirements.filter((item) =>
      item.ownerId === ownerId && item.projectId === projectId &&
      (!modelRevisionId || item.modelRevisionId === modelRevisionId));
  }
}
