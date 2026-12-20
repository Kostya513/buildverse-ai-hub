import type {
  BimMaterialRequirement,
  ConstructionProduct,
  MarketOffer,
  Supplier,
} from "@/domain/market/ConstructionMarket";

export interface ConstructionMarketRepository {
  listSuppliers(region?: string): Promise<Supplier[]>;
  getProduct(productId: string): Promise<ConstructionProduct | null>;
  searchProducts(query: string, category?: string): Promise<ConstructionProduct[]>;
  listOffers(productId: string, region: string): Promise<MarketOffer[]>;
  revokeOffer(offerId: string, actorUserId: string, reason: string): Promise<void>;
  saveRequirement(requirement: BimMaterialRequirement): Promise<BimMaterialRequirement>;
  reviewRequirement(requirementId: string, actorUserId: string, decision: "approved" | "rejected", reason?: string): Promise<BimMaterialRequirement>;
  listRequirements(ownerId: string, projectId: string, modelRevisionId?: string): Promise<BimMaterialRequirement[]>;
}
