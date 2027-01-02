import { z } from "zod";
import type { ConstructionMarketRepository } from "@/application/ports/ConstructionMarketRepository";
import { assertValidBimMaterialRequirement, type BimMaterialRequirement } from "@/domain/market/ConstructionMarket";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";
import type { BuildverseApiRouteHandler } from "./createBuildverseApiRequestHandler";
import type { SupplierRepresentativeAuthorityApprovalRepository } from "@/application/ports/SupplierRepresentativeAuthorityRepository";

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, private" },
});

const requirementSchema = z.object({
  id: z.string().trim().min(1).max(128),
  projectId: z.string().trim().min(1).max(128),
  modelRevisionId: z.string().trim().min(1).max(128),
  elementGlobalId: z.string().trim().length(22),
  productCategory: z.string().trim().min(1).max(160),
  specification: z.record(z.string(), z.union([z.string().max(1000), z.number().finite(), z.boolean()])),
  quantity: z.number().positive().finite(),
  unit: z.string().trim().min(1).max(40),
  requiredBy: z.string().datetime().nullable(),
  status: z.literal("draft").default("draft"),
});

export interface MarketRequestHandlerOptions {
  authenticator: BimSessionAuthenticator;
  market: ConstructionMarketRepository;
  supplierOnboarding?: BuildverseApiRouteHandler;
  supplierOnboardingReview?: BuildverseApiRouteHandler;
  supplierLegalVerification?: BuildverseApiRouteHandler;
  supplierLegalVerificationRevocation?: BuildverseApiRouteHandler;
  supplierRepresentativeAuthorityDecision?: BuildverseApiRouteHandler;
  supplierRepresentativeAuthorityProposal?: BuildverseApiRouteHandler;
  supplierCatalogue?: BuildverseApiRouteHandler;
  supplierOffers?: BuildverseApiRouteHandler;
}

/** Authenticated HTTP boundary for the single shared BUILDVERSE construction market. */
export const createMarketRequestHandler = (options: MarketRequestHandlerOptions) =>
  async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path !== "/api/v1/market" && !path.startsWith("/api/v1/market/")) {
      return json({ code: "MARKET_ROUTE_NOT_FOUND" }, 404);
    }

    if(path==="/api/v1/market/my-suppliers"){if(options.supplierOffers)return options.supplierOffers(request);return json({code:"SUPPLIER_OFFERS_NOT_CONFIGURED"},503);}

    const supplierOffersMatch=path.match(/^\/api\/v1\/market\/suppliers\/[^/]+\/offers(?:\/[^/]+\/(?:confirm|publish|withdraw|revisions))?$/);
    if(supplierOffersMatch){if(options.supplierOffers)return options.supplierOffers(request);return json({code:"SUPPLIER_OFFERS_NOT_CONFIGURED"},503);}

    const supplierCatalogueMatch=path.match(/^\/api\/v1\/market\/suppliers\/[^/]+\/catalogue-entries(?:\/[^/]+(?:\/publish)?)?$/);
    if(supplierCatalogueMatch){if(options.supplierCatalogue)return options.supplierCatalogue(request);return json({code:"SUPPLIER_CATALOGUE_NOT_CONFIGURED"},503);}

    if(path==="/api/v1/market/supplier-authority-proposals") {
      if(options.supplierRepresentativeAuthorityProposal)return options.supplierRepresentativeAuthorityProposal(request);
      return json({code:"SUPPLIER_AUTHORITY_PROPOSAL_NOT_CONFIGURED"},503);
    }
    const authorityDecisionMatch=path.match(/^\/api\/v1\/market\/supplier-authority-approvals\/[^/]+\/decision$/);
    if(authorityDecisionMatch){if(options.supplierRepresentativeAuthorityDecision)return options.supplierRepresentativeAuthorityDecision(request);return json({code:"SUPPLIER_AUTHORITY_REVIEW_NOT_CONFIGURED"},503);}

    const legalVerificationRevocationMatch = path.match(/^\/api\/v1\/market\/suppliers\/([^/]+)\/legal-verifications\/([^/]+)\/revoke$/);
    if (legalVerificationRevocationMatch) {
      if (options.supplierLegalVerificationRevocation) return options.supplierLegalVerificationRevocation(request);
      return json({ code: "SUPPLIER_LEGAL_VERIFICATION_REVOCATION_NOT_CONFIGURED" }, 503);
    }
    const legalVerificationMatch = path.match(/^\/api\/v1\/market\/suppliers\/[^/]+\/legal-verification$/);
    if (legalVerificationMatch) {
      if (options.supplierLegalVerification) return options.supplierLegalVerification(request);
      return json({ code: "SUPPLIER_LEGAL_VERIFICATION_NOT_CONFIGURED" }, 503);
    }

    if (path.startsWith("/api/v1/market/supplier-onboarding/applications/") && path.endsWith("/review")) {
      if (options.supplierOnboardingReview) return options.supplierOnboardingReview(request);
      return json({ code: "SUPPLIER_REVIEW_NOT_CONFIGURED" },503);
    }

    if (path === "/api/v1/market/supplier-onboarding/applications") {
      if (options.supplierOnboarding) return options.supplierOnboarding(request);
      return json({ code: "SUPPLIER_ONBOARDING_NOT_CONFIGURED" },503);
    }

    const write = request.method !== "GET";
    const identity = await options.authenticator.authenticate(request, write ? "write" : "read");
    if (!identity?.ownerId) return json({ code: "UNAUTHENTICATED", message: "A valid session is required." }, 401);

    try {
      if (path === "/api/v1/market/suppliers" && request.method === "GET") {
        const region = url.searchParams.get("region")?.trim() || undefined;
        return json(await options.market.listSuppliers(region));
      }

      if (path === "/api/v1/market/products" && request.method === "GET") {
        const query = url.searchParams.get("query") ?? "";
        const category = url.searchParams.get("category") ?? undefined;
        if (query.trim().length < 2) {
          return json({ code: "MARKET_QUERY_INVALID", message: "Search query must contain at least two characters." }, 400);
        }
        return json(await options.market.searchProducts(query, category));
      }

      const offerMatch = path.match(/^\/api\/v1\/market\/products\/([^/]+)\/offers$/);
      if (offerMatch && request.method === "GET") {
        const region = url.searchParams.get("region")?.trim() ?? "";
        if (!region) return json({ code: "MARKET_REGION_REQUIRED" }, 400);
        const offers = await options.market.listOffers(decodeURIComponent(offerMatch[1]), region);
        // Evidence URIs remain server-side; clients receive only non-addressable provenance metadata.
        return json(offers.map(({ evidenceUri: _evidenceUri, ...offer }) => offer));
      }

      const productMatch = path.match(/^\/api\/v1\/market\/products\/([^/]+)$/);
      if (productMatch && request.method === "GET") {
        const product = await options.market.getProduct(decodeURIComponent(productMatch[1]));
        return product ? json(product) : json({ code: "MARKET_PRODUCT_NOT_FOUND" }, 404);
      }

      const revokeMatch = path.match(/^\/api\/v1\/market\/offers\/([^/]+)\/revoke$/);
      if (revokeMatch && request.method === "POST") {
        if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return json({ code: "JSON_REQUIRED" }, 415);
        let payload: unknown; try { payload = await request.json(); } catch { return json({ code: "MARKET_REVOCATION_INVALID" }, 400); }
        const parsed = z.object({ reason: z.string().trim().min(1).max(1000) }).safeParse(payload);
        if (!parsed.success) return json({ code: "MARKET_REVOCATION_INVALID" }, 400);
        await options.market.revokeOffer(decodeURIComponent(revokeMatch[1]), identity.ownerId, parsed.data.reason);
        return json({ revoked: true });
      }


      const requirementReviewMatch=path.match(/^\/api\/v1\/market\/requirements\/([^/]+)\/review$/);
      if(requirementReviewMatch&&request.method==="POST") {
        if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
        let payload:unknown;
        try{payload=await request.json();}catch{return json({code:"MARKET_REQUIREMENT_REVIEW_INVALID"},400);}
        const parsed=z.object({decision:z.enum(["approved","rejected"]),reason:z.string().trim().max(1000).optional()}).safeParse(payload);
        if(!parsed.success||(parsed.data.decision==="rejected"&&!parsed.data.reason))return json({code:"MARKET_REQUIREMENT_REVIEW_INVALID"},400);
        return json(await options.market.reviewRequirement(decodeURIComponent(requirementReviewMatch[1]),identity.ownerId,parsed.data.decision,parsed.data.reason));
      }

      if (path === "/api/v1/market/requirements" && request.method === "GET") {
        const projectId = url.searchParams.get("projectId")?.trim() ?? "";
        const revisionId = url.searchParams.get("modelRevisionId")?.trim() || undefined;
        if (!projectId) return json({ code: "MARKET_PROJECT_REQUIRED" }, 400);
        return json(await options.market.listRequirements(identity.ownerId, projectId, revisionId));
      }

      if (path === "/api/v1/market/requirements" && request.method === "POST") {
        if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
          return json({ code: "JSON_REQUIRED" }, 415);
        }
        let payload: unknown;
        try {
          payload = await request.json();
        } catch {
          return json({ code: "MARKET_REQUIREMENT_INVALID" }, 400);
        }
        const parsed = requirementSchema.safeParse(payload);
        if (!parsed.success) return json({ code: "MARKET_REQUIREMENT_INVALID", message: "BIM procurement requirement is invalid." }, 400);
        const requirement = { ...parsed.data, ownerId: identity.ownerId } as BimMaterialRequirement;
        assertValidBimMaterialRequirement(requirement);
        return json(await options.market.saveRequirement(requirement), 201);
      }

      return json({ code: "MARKET_ROUTE_NOT_FOUND" }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.startsWith("Forbidden:")) return json({ code: "FORBIDDEN", message: "Project or supplier access denied." }, 403);
      if (/Market offer revocation conflict/i.test(message)) return json({ code: "MARKET_OFFER_REVOCATION_CONFLICT", message: "The offer is no longer published or has already been revoked." }, 409);
      if (/Market requirement review conflict/i.test(message)) return json({ code: "MARKET_REQUIREMENT_REVIEW_CONFLICT", message: "The requirement is no longer awaiting review." }, 409);
      if (/already exists|conflict/i.test(message)) return json({ code: "MARKET_REQUIREMENT_CONFLICT", message: "Market operation conflicted with an existing state." }, 409);
      if (error instanceof z.ZodError || /required|valid IFC|positive finite/i.test(message)) {
        return json({ code: "MARKET_REQUEST_INVALID", message: "Market request data is invalid." }, 400);
      }
      return json({ code: "MARKET_OPERATION_FAILED", message: "Market operation could not be completed." }, 500);
    }
  };
