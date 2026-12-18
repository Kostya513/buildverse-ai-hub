import {
  validateMarketOffer,
  type BimMaterialRequirement,
  type ConstructionProduct,
  type MarketOffer,
  type Supplier,
} from "@/domain/market/ConstructionMarket";

export type MarketMatchStatus = "compatible" | "review_required" | "rejected";

export interface MarketMatch {
  requirementId: string;
  product: ConstructionProduct;
  offer: MarketOffer;
  supplier: Supplier | null;
  status: MarketMatchStatus;
  score: number;
  reasons: string[];
  blockers: string[];
  missingAttributes: string[];
}

export interface MarketMatchContext {
  region: string;
  currency: string;
  now: string;
  allowUnverifiedOffers?: boolean;
}

const normalize = (value: string): string => value.trim().toLocaleLowerCase();

const compareAttribute = (
  key: string,
  expected: string | number | boolean,
  actual: string | number | boolean | undefined,
): { compatible: boolean; reason: string } => {
  if (actual === undefined) return { compatible: false, reason: `Missing technical attribute: ${key}` };
  if (typeof expected !== typeof actual) return { compatible: false, reason: `Attribute type mismatch: ${key}` };
  const compatible = typeof expected === "string"
    ? normalize(expected) === normalize(actual as string)
    : expected === actual;
  return {
    compatible,
    reason: compatible ? `Technical attribute matched: ${key}` : `Technical attribute differs: ${key}`,
  };
};

/**
 * Explainable, deterministic matching. It intentionally does not infer unit
 * conversions, currency exchange, standards equivalence or technical tolerances.
 * Those require explicit, versioned domain registries before they can be safe.
 */
export const matchMarketOffer = (
  requirement: BimMaterialRequirement,
  product: ConstructionProduct,
  offer: MarketOffer,
  supplier: Supplier | null,
  context: MarketMatchContext,
): MarketMatch => {
  const reasons: string[] = [];
  const blockers: string[] = [];
  const missingAttributes: string[] = [];

  if (offer.productId !== product.id) blockers.push("Offer references a different product");
  if (supplier && offer.supplierId !== supplier.id) blockers.push("Offer references a different supplier");

  if (normalize(requirement.productCategory) !== normalize(product.category)) {
    blockers.push("Product category does not match the BIM requirement");
  } else {
    reasons.push("Product category matched");
  }

  if (normalize(requirement.unit) !== normalize(product.declaredUnit) ||
      normalize(requirement.unit) !== normalize(offer.unit)) {
    blockers.push("Unit mismatch; automatic conversion is not enabled");
  } else {
    reasons.push("Requirement, product and offer units matched");
  }

  if (normalize(offer.deliveryRegion) !== normalize(context.region)) {
    blockers.push("Offer delivery region does not match the requested region");
  } else {
    reasons.push("Delivery region matched");
  }

  if (offer.currency !== context.currency) {
    blockers.push("Currency differs; no exchange-rate conversion was applied");
  } else {
    reasons.push("Currency matched");
  }

  const offerIssues = validateMarketOffer(offer, { now: context.now });
  blockers.push(...offerIssues);
  if (offer.verificationStatus === "unverified" && !context.allowUnverifiedOffers) {
    blockers.push("Offer is unverified");
  }
  if (supplier?.verificationStatus === "suspended") {
    blockers.push("Supplier is suspended");
  }
  if (offer.availability === "out_of_stock") {
    blockers.push("Product is out of stock");
  }

  for (const [key, expected] of Object.entries(requirement.specification)) {
    const comparison = compareAttribute(key, expected, product.technicalAttributes[key]);
    if (comparison.compatible) reasons.push(comparison.reason);
    else if (comparison.reason.startsWith("Missing")) {
      missingAttributes.push(key);
      reasons.push(comparison.reason);
    } else {
      blockers.push(comparison.reason);
    }
  }

  if (!supplier) reasons.push("Supplier identity is not available for verification");
  else if (supplier.verificationStatus !== "verified") reasons.push("Supplier is not verified");
  else reasons.push("Supplier is verified");

  if (offer.validUntil === null) reasons.push("Offer has no stated validity end date");
  if (offer.availability === "unknown") reasons.push("Availability is unknown");
  if (offer.availability === "limited") reasons.push("Availability is limited");
  if (offer.availability === "on_order") reasons.push("Product is available on order");

  const status: MarketMatchStatus = blockers.length > 0
    ? "rejected"
    : missingAttributes.length > 0 || !supplier || supplier.verificationStatus !== "verified" ||
      offer.verificationStatus !== "transaction_verified" || offer.availability !== "in_stock" || offer.validUntil === null
      ? "review_required"
      : "compatible";

  const matchedAttributes = Object.keys(requirement.specification).length - missingAttributes.length;
  const attributeScore = Object.keys(requirement.specification).length === 0
    ? 1
    : Math.max(0, matchedAttributes) / Object.keys(requirement.specification).length;
  const score = status === "rejected"
    ? 0
    : Math.round((0.5 + 0.3 * attributeScore +
      (supplier?.verificationStatus === "verified" ? 0.1 : 0) +
      (offer.verificationStatus === "transaction_verified" ? 0.1 : 0)) * 100);

  return { requirementId: requirement.id, product, offer, supplier, status, score, reasons, blockers, missingAttributes };
};

export const rankMarketOffers = (
  requirement: BimMaterialRequirement,
  candidates: Array<{ product: ConstructionProduct; offer: MarketOffer; supplier: Supplier | null }>,
  context: MarketMatchContext,
): MarketMatch[] => candidates
  .map(({ product, offer, supplier }) => matchMarketOffer(requirement, product, offer, supplier, context))
  .sort((a, b) => {
    const statusOrder: Record<MarketMatchStatus, number> = {
      compatible: 0,
      review_required: 1,
      rejected: 2,
    };
    return statusOrder[a.status] - statusOrder[b.status] ||
      b.score - a.score ||
      a.offer.priceMinor - b.offer.priceMinor ||
      a.offer.id.localeCompare(b.offer.id);
  });
