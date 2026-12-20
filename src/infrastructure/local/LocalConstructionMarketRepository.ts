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
interface MarketState {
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
const emptyState = (): MarketState => ({ suppliers: [], products: [], offers: [], requirements: [] });
const browserStorage: StorageLike | undefined = typeof localStorage === "undefined" ? undefined : localStorage;

const isMarketState = (value: unknown): value is MarketState => {
  if (typeof value !== "object" || value === null) return false;
  const state = value as Record<string, unknown>;
  return ["suppliers", "products", "offers", "requirements"].every((key) => Array.isArray(state[key]));
};
const normalize = (value: string): string => value.trim().toLocaleLowerCase();

export class LocalConstructionMarketRepository implements ConstructionMarketRepository {
  private readonly storage: StorageLike | undefined;
  private readonly storageKey: string;
  private readonly now: () => string;
  private memory = emptyState();

  constructor(options: Options = {}) {
    this.storage = options.storage ?? browserStorage;
    this.storageKey = options.storageKey ?? "buildverse:local-construction-market:v1";
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private read(): MarketState {
    if (!this.storage) return this.memory;
    const raw = this.storage.getItem(this.storageKey);
    if (!raw) return emptyState();
    try {
      const parsed: unknown = JSON.parse(raw);
      return isMarketState(parsed) ? parsed : emptyState();
    } catch {
      return emptyState();
    }
  }

  private write(state: MarketState): void {
    this.memory = state;
    this.storage?.setItem(this.storageKey, JSON.stringify(state));
  }

  /** Explicit catalog ingestion entry point; no external feed is implied. */
  async upsertSupplier(supplier: Supplier): Promise<Supplier> {
    if (!supplier.id.trim() || !supplier.legalName.trim() || !supplier.displayName.trim()) {
      throw new Error("Supplier identity and legal/display names are required");
    }
    if (!/^[A-Z]{2}$/.test(supplier.countryCode)) throw new Error("Supplier countryCode must be an ISO 3166-1 alpha-2 code");
    const state = this.read();
    this.write({ ...state, suppliers: [supplier, ...state.suppliers.filter((item) => item.id !== supplier.id)] });
    return supplier;
  }

  /** Product records are supplied by an importer, operator or explicit manual entry. */
  async upsertProduct(product: ConstructionProduct): Promise<ConstructionProduct> {
    if (!product.id.trim() || !product.manufacturer.trim() || !product.name.trim() ||
        !product.category.trim() || !product.declaredUnit.trim()) {
      throw new Error("Product identity, manufacturer, name, category and unit are required");
    }
    const state = this.read();
    this.write({ ...state, products: [product, ...state.products.filter((item) => item.id !== product.id)] });
    return product;
  }

  /** Offers are accepted only with source provenance and structurally valid commercial data. */
  async upsertOffer(offer: MarketOffer): Promise<MarketOffer> {
    const issues = validateMarketOffer(offer, { now: this.now() });
    if (issues.length) throw new Error(`Invalid market offer: ${issues.join("; ")}`);
    const state = this.read();
    if (!state.suppliers.some((item) => item.id === offer.supplierId)) throw new Error("Offer supplier must exist in the local catalog");
    if (!state.products.some((item) => item.id === offer.productId)) throw new Error("Offer product must exist in the local catalog");
    this.write({ ...state, offers: [offer, ...state.offers.filter((item) => item.id !== offer.id)] });
    return offer;
  }

  async listSuppliers(region?: string): Promise<Supplier[]> {
    const state = this.read();
    if (!region) return [...state.suppliers];
    const supplierIds = new Set(state.offers
      .filter((offer) => normalize(offer.deliveryRegion) === normalize(region))
      .map((offer) => offer.supplierId));
    return state.suppliers.filter((supplier) => supplierIds.has(supplier.id));
  }

  async getProduct(productId: string): Promise<ConstructionProduct | null> {
    return this.read().products.find((product) => product.id === productId) ?? null;
  }

  async searchProducts(query: string, category?: string): Promise<ConstructionProduct[]> {
    const state = this.read();
    const needle = normalize(query);
    const categoryNeedle = category ? normalize(category) : null;
    return state.products.filter((product) => {
      if (categoryNeedle && normalize(product.category) !== categoryNeedle) return false;
      if (!needle) return true;
      return [product.name, product.manufacturer, product.sku ?? "", product.category, product.description ?? ""]
        .some((value) => normalize(value).includes(needle));
    });
  }

  async listOffers(productId: string, region: string): Promise<MarketOffer[]> {
    return this.read().offers
      .filter((offer) => offer.productId === productId && normalize(offer.deliveryRegion) === normalize(region))
      .sort((a, b) => a.priceMinor - b.priceMinor || a.id.localeCompare(b.id));
  }

  async revokeOffer(offerId: string, _actorUserId: string, reason: string): Promise<void> {
    if (!offerId.trim() || !reason.trim()) throw new Error("Offer id and revocation reason are required");
    const state=this.read(); const offer=state.offers.find(item=>item.id===offerId); if(!offer)throw new Error("Market offer not found");
    this.write({...state,offers:state.offers.map(item=>item.id===offerId?{...item,revokedAt:this.now(),revocationReason:reason.trim()}:item)});
  }

  async saveRequirement(requirement: BimMaterialRequirement): Promise<BimMaterialRequirement> {
    assertValidBimMaterialRequirement(requirement);
    const state = this.read();
    const duplicate = state.requirements.find((item) =>
      item.id !== requirement.id &&
      item.ownerId === requirement.ownerId &&
      item.projectId === requirement.projectId &&
      item.modelRevisionId === requirement.modelRevisionId &&
      item.elementGlobalId === requirement.elementGlobalId &&
      item.productCategory === requirement.productCategory
    );
    if (duplicate) throw new Error("A requirement for this BIM element and category already exists in this model revision");
    this.write({ ...state, requirements: [requirement, ...state.requirements.filter((item) => item.id !== requirement.id)] });
    return requirement;
  }

  async reviewRequirement(requirementId: string, actorUserId: string, decision: "approved" | "rejected", reason?: string): Promise<BimMaterialRequirement> {
    const normalizedReason = reason?.trim() ?? "";
    if (!requirementId.trim() || !actorUserId.trim() || (decision === "rejected" && !normalizedReason)) {
      throw new Error("Requirement id, actor and rejection reason are required");
    }
    const state = this.read();
    const current = state.requirements.find((item) => item.id === requirementId);
    if (!current || current.ownerId !== actorUserId) throw new Error("Forbidden: requirement owner is required in local test mode");
    if (current.status !== "draft" && current.status !== "review") throw new Error("Market requirement review conflict");
    const updated = { ...current, status: decision };
    this.write({ ...state, requirements: state.requirements.map((item) => item.id === requirementId ? updated : item) });
    return updated;
  }

  async listRequirements(ownerId: string, projectId: string, modelRevisionId?: string): Promise<BimMaterialRequirement[]> {
    return this.read().requirements.filter((requirement) =>
      requirement.ownerId === ownerId &&
      requirement.projectId === projectId &&
      (!modelRevisionId || requirement.modelRevisionId === modelRevisionId)
    );
  }
}
