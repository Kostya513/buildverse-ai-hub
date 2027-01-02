import type { IfcParser } from "@/application/ports/IfcParser";
import type { BimSqlPool } from "@/infrastructure/bim/PostgresBimRevisionRepository";
import { PostgresProjectRepository } from "./PostgresProjectRepository";
import { PostgresConstructionMarketRepository } from "../market/PostgresConstructionMarketRepository";
import { PostgresBimProductAssignmentRepository, PostgresProductCatalogueSnapshotRepository, PostgresProcurementRequestRepository } from "../market/PostgresBimMarketDecisionRepository";
import { PostgresProcurementDispatchRepository, PostgresProcurementDispatchWorkerRepository, PostgresSupplierDeliveryRouteRepository } from "../market/PostgresProcurementDispatchRepository";
import { PostgresProcurementDispatchResolutionRepository } from "../market/PostgresProcurementDispatchResolutionRepository";
import { PostgresSupplierQuoteRepository } from "../market/PostgresSupplierQuoteRepository";
import { PostgresPurchaseOrderRepository } from "../market/PostgresPurchaseOrderRepository";
import { PostgresCommercialContractRepository } from "../market/PostgresCommercialContractRepository";
import { PostgresBuyerLegalProfileRepository } from "../market/PostgresBuyerLegalProfileRepository";
import type { BuyerLegalVerificationProvider } from "@/application/ports/BuyerLegalVerificationProvider";
import { createBuyerLegalProfileRequestHandler } from "./createBuyerLegalProfileRequestHandler";
import { createBuyerVerificationProviderWebhookHandler, type BuyerVerificationWebhookProviderConfig } from "./createBuyerVerificationProviderWebhookHandler";
import { createCommercialContractRequestHandler } from "./createCommercialContractRequestHandler";
import { PostgresPurchaseOrderDispatchRepository } from "../market/PostgresPurchaseOrderDispatchRepository";
import { PostgresSupplierOnboardingRepository } from "../market/PostgresSupplierOnboardingRepository";
import { createSupplierOnboardingRequestHandler } from "./createSupplierOnboardingRequestHandler";
import { createSupplierOnboardingReviewRequestHandler } from "./createSupplierOnboardingReviewRequestHandler";
import type { SupplierOnboardingReviewerAuthorizer } from "./SupplierOnboardingReviewerAuthorizer";
import type { SupplierLegalVerificationAuthorizer, SupplierLegalVerificationProvider, SupplierLegalVerificationRevocationAuthorizer } from "@/application/ports/SupplierLegalVerification";
import { PostgresSupplierLegalVerificationRepository } from "../market/PostgresSupplierLegalVerificationRepository";
import { PostgresSupplierRepresentativeAuthorityRepository } from "../market/PostgresSupplierRepresentativeAuthorityRepository";
import { PostgresSupplierCatalogueRepository } from "../market/PostgresSupplierCatalogueRepository";
import { PostgresSupplierOfferRepository } from "../market/PostgresSupplierOfferRepository";
import { createSupplierOfferRequestHandler } from "./createSupplierOfferRequestHandler";
import { createSupplierCatalogueRequestHandler } from "./createSupplierCatalogueRequestHandler";
import { createSupplierRepresentativeAuthorityDecisionRequestHandler } from "./createSupplierRepresentativeAuthorityDecisionRequestHandler";
import { createSupplierRepresentativeAuthorityProposalRequestHandler } from "./createSupplierRepresentativeAuthorityProposalRequestHandler";
import type { SupplierRepresentativeAuthorityProposalProvider } from "@/application/ports/SupplierRepresentativeAuthorityRepository";
import type { SupplierRepresentativeAuthorityReviewerAuthorizer } from "./SupplierRepresentativeAuthorityReviewerAuthorizer";
import { createSupplierLegalVerificationRequestHandler } from "./createSupplierLegalVerificationRequestHandler";
import { createSupplierLegalVerificationRevocationRequestHandler } from "./createSupplierLegalVerificationRevocationRequestHandler";
import { createProjectRequestHandler } from "./createProjectRequestHandler";
import { createMarketRequestHandler } from "./createMarketRequestHandler";
import { createBimMarketDecisionRequestHandler } from "./createBimMarketDecisionRequestHandler";
import type { StroyMaxChatCompletionProvider } from "@/application/ports/StroyMaxChatCompletionProvider";
import { createStroyMaxRequestHandler } from "./createStroyMaxRequestHandler";
import { PostgresAccountCredentialVerifier, PostgresAuthRateLimiter, WebCryptoPasswordHashVerifier, type PasswordHashVerifier } from "./bim/PostgresAccountSecurity";
import { PostgresBimRevisionAccessControl, PostgresBimSessionAuthenticator } from "./bim/PostgresBimAccessControl";
import { PostgresBimSessionService } from "./bim/PostgresBimSessionService";
import { PostgresProjectMembershipService } from "./bim/PostgresProjectMembershipService";
import { createBimAuthRequestHandler } from "./bim/createBimAuthRequestHandler";
import { createBimProjectMembershipRequestHandler } from "./bim/createBimProjectMembershipRequestHandler";
import { createBimRevisionServer } from "./bim/createBimRevisionServer";
import { createBuildverseApiRequestHandler } from "./createBuildverseApiRequestHandler";
import { createTrustedProxyClientKey } from "./trustedProxyClientKey";

export interface CreateBuildverseApiServerOptions {
  pool: BimSqlPool; expectedOrigin: string; trustedClientKey?(request: Request): string | null; trustedProxyAddresses?: readonly string[]; parser: IfcParser;
  passwordHashes?: PasswordHashVerifier; checksum?: (bytes: Uint8Array) => Promise<string>;
  randomBytes?: (length: number) => Uint8Array; now?: () => Date; sessionTtlSeconds?: number;
  maxAuthAttempts?: number; authRateWindowSeconds?: number; maxSourceBytes?: number;
  stroymaxProvider?: StroyMaxChatCompletionProvider | null;
  supplierOnboardingReviewer?: SupplierOnboardingReviewerAuthorizer;
  supplierLegalVerificationAuthorizer?: SupplierLegalVerificationAuthorizer;
  supplierLegalVerificationProvider?: SupplierLegalVerificationProvider;
  supplierLegalVerificationRevocationAuthorizer?: SupplierLegalVerificationRevocationAuthorizer;
  supplierRepresentativeAuthorityReviewer?: SupplierRepresentativeAuthorityReviewerAuthorizer;
  supplierRepresentativeAuthorityProvider?: SupplierRepresentativeAuthorityProposalProvider;
  buyerLegalVerificationProvider?: BuyerLegalVerificationProvider;
  buyerVerificationWebhookProviders?: Readonly<Record<string, BuyerVerificationWebhookProviderConfig>>;
}
const sha256Hex = async (value: string): Promise<string> => {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto SHA-256 is required by the BUILDVERSE API runtime");
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};
/** Production dependency composition. Real PostgreSQL, trusted proxy and IFC parser are mandatory. */
export const createBuildverseApiServer = (options: CreateBuildverseApiServerOptions) => {
  const digest = { digest: sha256Hex };
  const sessions = new PostgresBimSessionService({ pool: options.pool, digest, randomBytes: options.randomBytes, now: options.now, sessionTtlSeconds: options.sessionTtlSeconds });
  const credentials = new PostgresAccountCredentialVerifier({ pool: options.pool, passwords: options.passwordHashes ?? new WebCryptoPasswordHashVerifier() });
  const rateLimiter = new PostgresAuthRateLimiter({ pool: options.pool, maxAttempts: options.maxAuthAttempts, windowSeconds: options.authRateWindowSeconds, now: options.now });
  const trustedClientKey = options.trustedClientKey ?? createTrustedProxyClientKey({ trustedProxyAddresses: options.trustedProxyAddresses });
  const auth = createBimAuthRequestHandler({ credentials, rateLimiter, sessions, expectedOrigin: options.expectedOrigin, trustedClientKey });
  const bimAuthenticator = new PostgresBimSessionAuthenticator({ pool: options.pool, digest, expectedOrigin: options.expectedOrigin, now: options.now });
  const accessControl = new PostgresBimRevisionAccessControl(options.pool);
  const bim = createBimRevisionServer({ pool: options.pool, authenticator: bimAuthenticator, accessControl, parser: options.parser, checksum: options.checksum, maxSourceBytes: options.maxSourceBytes });
  const memberships = new PostgresProjectMembershipService(options.pool);
  const projects = new PostgresProjectRepository(options.pool);
  const market = new PostgresConstructionMarketRepository(options.pool, options.now);
  const bimProductAssignments = new PostgresBimProductAssignmentRepository(options.pool);
  const productCatalogueSnapshots = new PostgresProductCatalogueSnapshotRepository(options.pool);
  const procurementRequests = new PostgresProcurementRequestRepository(options.pool);
  const deliveryRoutes = new PostgresSupplierDeliveryRouteRepository(options.pool, options.now);
  const procurementDispatches = new PostgresProcurementDispatchRepository(options.pool);
  const procurementDispatchWorker = new PostgresProcurementDispatchWorkerRepository(options.pool);
  const procurementDispatchResolution = new PostgresProcurementDispatchResolutionRepository(options.pool);
  const supplierQuotes = new PostgresSupplierQuoteRepository(options.pool);
  const purchaseOrders = new PostgresPurchaseOrderRepository(options.pool);
  const commercialContracts = new PostgresCommercialContractRepository(options.pool);
  const buyerLegalProfiles = new PostgresBuyerLegalProfileRepository(options.pool);
  const buyerLegalProfilesHandler = createBuyerLegalProfileRequestHandler({ authenticator: bimAuthenticator, pool: options.pool, repository: buyerLegalProfiles, verificationProvider: options.buyerLegalVerificationProvider, now: options.now });
  const buyerVerificationWebhookHandler = createBuyerVerificationProviderWebhookHandler({ inbox: buyerLegalProfiles, providers: options.buyerVerificationWebhookProviders ?? {}, now: options.now });
  const commercialContractsHandler = createCommercialContractRequestHandler({ authenticator: bimAuthenticator, pool: options.pool, repository: commercialContracts, now: options.now });
  const purchaseOrderDispatches = new PostgresPurchaseOrderDispatchRepository(options.pool);
  const supplierOnboarding = new PostgresSupplierOnboardingRepository(options.pool);
  const supplierLegalVerification = new PostgresSupplierLegalVerificationRepository(options.pool);
  const supplierRepresentativeAuthority = new PostgresSupplierRepresentativeAuthorityRepository(options.pool);
  const supplierCatalogue = new PostgresSupplierCatalogueRepository(options.pool);
  const supplierCatalogueHandler = createSupplierCatalogueRequestHandler({ authenticator: bimAuthenticator, repository: supplierCatalogue, now: options.now });
  const supplierOffers = new PostgresSupplierOfferRepository(options.pool);
  const supplierOffersHandler = createSupplierOfferRequestHandler({ authenticator: bimAuthenticator, repository: supplierOffers, now: options.now });
  const supplierRepresentativeAuthorityDecisionHandler = options.supplierRepresentativeAuthorityReviewer ? createSupplierRepresentativeAuthorityDecisionRequestHandler({ authorizer: options.supplierRepresentativeAuthorityReviewer, repository: supplierRepresentativeAuthority, now: options.now }) : undefined;
  const supplierRepresentativeAuthorityProposalHandler = options.supplierRepresentativeAuthorityProvider ? createSupplierRepresentativeAuthorityProposalRequestHandler({ authenticator: bimAuthenticator, provider: options.supplierRepresentativeAuthorityProvider, repository: supplierRepresentativeAuthority, now: options.now }) : undefined;
  const legalVerificationConfigured = Boolean(options.supplierLegalVerificationAuthorizer && options.supplierLegalVerificationProvider);
  const supplierLegalVerificationHandler = legalVerificationConfigured ? createSupplierLegalVerificationRequestHandler({ authorizer: options.supplierLegalVerificationAuthorizer!, provider: options.supplierLegalVerificationProvider!, repository: supplierLegalVerification }) : undefined;
  const supplierLegalVerificationRevocationHandler = options.supplierLegalVerificationRevocationAuthorizer ? createSupplierLegalVerificationRevocationRequestHandler({ authorizer: options.supplierLegalVerificationRevocationAuthorizer, repository: supplierLegalVerification, now: options.now }) : undefined;
  const projectHandler = createProjectRequestHandler({ authenticator: bimAuthenticator, projects });
  const membershipHandler = createBimProjectMembershipRequestHandler({ authenticator: bimAuthenticator, memberships });
  const marketHandler = createMarketRequestHandler({ authenticator: bimAuthenticator, market, supplierOnboarding: createSupplierOnboardingRequestHandler({ authenticator: bimAuthenticator, repository: supplierOnboarding, now: options.now }), supplierOnboardingReview: options.supplierOnboardingReviewer ? createSupplierOnboardingReviewRequestHandler({ authorizer: options.supplierOnboardingReviewer, repository: supplierOnboarding, now: options.now }) : undefined, supplierLegalVerification: supplierLegalVerificationHandler, supplierLegalVerificationRevocation: supplierLegalVerificationRevocationHandler, supplierRepresentativeAuthorityDecision: supplierRepresentativeAuthorityDecisionHandler, supplierRepresentativeAuthorityProposal: supplierRepresentativeAuthorityProposalHandler, supplierCatalogue: supplierCatalogueHandler, supplierOffers: supplierOffersHandler });
  const stroymaxHandler = createStroyMaxRequestHandler({ authenticator: bimAuthenticator, pool: options.pool, market, provider: options.stroymaxProvider ?? null, now: options.now });
  const marketDecisionsHandler = createBimMarketDecisionRequestHandler({
    authenticator: bimAuthenticator, pool: options.pool, market,
    assignments: bimProductAssignments, reviews: bimProductAssignments,
    catalogue: productCatalogueSnapshots, procurementRequests,
    deliveryRoutes, dispatches: procurementDispatches, dispatchResolution: procurementDispatchResolution, supplierQuotes, purchaseOrders, purchaseOrderDispatches,
  });
  return {
    handleRequest: createBuildverseApiRequestHandler({ auth, bim: bim.handleRequest, memberships: membershipHandler, projects: projectHandler, market: marketHandler, marketDecisions: marketDecisionsHandler, commercialContracts: commercialContractsHandler, buyerLegalProfiles: buyerLegalProfilesHandler, buyerVerificationWebhook: buyerVerificationWebhookHandler, stroymax: stroymaxHandler, readiness: async () => {
      const client = await options.pool.connect();
      try { await client.query("SELECT 1"); return true; }
      finally { client.release(); }
    } }),
    revisions: bim.revisions, sessions, credentials, rateLimiter, accessControl, memberships, projects, market,
    bimProductAssignments, productCatalogueSnapshots, procurementRequests, deliveryRoutes, procurementDispatches, procurementDispatchWorker, procurementDispatchResolution, supplierQuotes, purchaseOrders, commercialContracts, purchaseOrderDispatches, supplierOnboarding, supplierCatalogue, supplierOffers, supplierLegalVerification, supplierRepresentativeAuthority, buyerLegalProfiles,
  };
};
