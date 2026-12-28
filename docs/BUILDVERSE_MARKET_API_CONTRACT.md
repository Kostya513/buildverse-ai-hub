# BUILDVERSE Shared Market API Contract

**Status:** authenticated market routes are composed into the production API server and covered by automated routing, authentication and repository tests. External supplier onboarding and live commercial provider integrations remain separate production work.

## Architectural placement

The existing left-launcher Marketplace mini-app is the single market UI. It and other modules (BIM, estimate and СтройМакс) consume the same application port: `ConstructionMarketRepository`. The HTTP adapter in `src/infrastructure/http/HttpConstructionMarketRepository.ts` is the production transport boundary. Local repositories are development/test adapters only and must never be selected as a silent production fallback.

## Base path and security

Base path: `/api/v1/market`.

- All endpoints require an authenticated server session.
- Browser requests use same-origin credentials and disable HTTP cache for commercial data.
- The server derives user and tenant identity from the authenticated session. It must not trust a client-supplied `ownerId` for authorization.
- Every project-scoped read/write must verify tenant membership and project permissions server-side.
- State-changing requests require CSRF protection appropriate to the session mechanism.
- Apply request validation, rate limits, audit events and structured error responses.
- Return `Cache-Control: no-store` for user-specific and time-sensitive offer/stock data.

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/suppliers?region={region}` | Verified/visible suppliers, optionally filtered by delivery region |
| GET | `/products?query={query}&category={category}` | Search the shared product catalogue |
| GET | `/products/{productId}` | Read a product; 404 means not found |
| GET | `/products/{productId}/offers?region={region}` | Current offers for product and delivery region |
| POST | `/requirements` | Create a validated BIM material requirement; returns the persisted requirement |
| GET | `/requirements?projectId={id}&modelRevisionId={id}` | List requirements for the authenticated tenant/project |

The response body for successful reads is the corresponding domain object or array defined in `src/domain/market/ConstructionMarket.ts`. Requirement creation returns the persisted requirement object with HTTP 201.

Error shape:

```json
{
  "code": "STABLE_MACHINE_READABLE_CODE",
  "message": "Safe user-facing explanation"
}
```

## Commercial data requirements

A product identity is not a supplier offer. Every offer must retain supplier/product identity, source type and source reference, observed timestamp, validity, price in minor currency units, ISO currency, declared unit, tax treatment, availability, lead time, delivery region and verification status. The server must reject invalid or stale offers and preserve provenance/history. Supplier status and product evidence must be verified independently of LLM output.

## Order lifecycle is deliberately separate

This read/catalogue contract does not create orders, accept supplier quotes, charge payments or confirm fulfilment. Those actions require separate authenticated, audited and idempotent endpoints and explicit user approval. Do not infer a purchase from a cart, BIM match or AI recommendation.

## Human-approved purchase-order snapshot

`POST /api/v1/market/procurement-requests/{rfqId}/quotes/{quoteId}/award?projectId={projectId}` creates an immutable internal purchase-order approval snapshot. The endpoint requires an authenticated write session, CSRF protection, an Idempotency-Key header (1–128 characters) and a non-empty human rationale. Identical retries replay the original order; reusing the key with a changed payload is rejected. The persistence boundary independently requires an active project owner/admin account, locks the quote record, rejects expired or rejected assessments, and transactionally stores the order and audit event. A unique project/RFQ constraint prevents a second award for the same RFQ.

The initial order state is `approved_pending_dispatch`. It is not a supplier-confirmed purchase order: this operation does not send an order to a supplier, reserve stock, create an invoice, charge a payment method, or confirm delivery. Quotes marked `review_required` remain eligible only after an explicit human rationale; tax and lead-time terms are included in the immutable quote snapshot and must be considered by the approver. Supplier quote intake is currently buyer-authenticated record entry, not proof of supplier identity or a live supplier portal integration.

## Integration status

The shared market handler is mounted in the central API composition and uses the same PostgreSQL pool and authenticated session service as the BIM API. The browser HTTP adapter is implemented. Existing marketplace UI integration and end-to-end browser acceptance are the next stage; external supplier onboarding, live provider connections, payments, shipping and commercial operations are not yet claimed as complete.


## Purchase-order dispatch API and durable worker

Migration `20261226_020_purchase_order_dispatch_outbox.sql` introduces a dedicated durable outbox for approved purchase orders, separate from the RFQ dispatch outbox. The outbox binds a dispatch to one immutable approved-order snapshot, a verified supplier-route snapshot, project scope, channel and project-scoped idempotency key. It supports `queued`, `processing`, `delivery_unknown`, `delivered` and `permanent_failed`. An ambiguous provider outcome is quarantined and is never automatically resent.

Authenticated API routes:
- `GET /api/v1/market/purchase-orders/dispatches?projectId={id}` lists project-scoped dispatch states.
- `GET /api/v1/market/purchase-orders/{purchaseOrderId}/delivery-routes?projectId={id}` lists currently active verified delivery routes for the order's supplier.
- `POST /api/v1/market/purchase-orders/{purchaseOrderId}/dispatch?projectId={id}` enqueues the approved order. It requires a JSON `routeId`, an authenticated write session, CSRF protection and an `Idempotency-Key` header. The response is `202` with `sent:false` and `supplierAccepted:false`: enqueue is not transmission or supplier acceptance.

The dedicated purchase-order worker uses its own PostgreSQL outbox repository, lease/CAS transitions and lease renewal. It is a separate process from the public API and the RFQ worker. Production startup requires `NODE_ENV=production`, PostgreSQL TLS and an absolute `BUILDVERSE_PURCHASE_ORDER_DISPATCH_PROVIDER_MODULE` path to a trusted deployment-owned provider module. The provider module must register exactly one adapter for each supported channel: `supplier_portal`, `email_gateway` and `edi`. The process does not start automatically with the API server.

### Provider adapter contract and evidence

The shared `ResolvedPurchaseOrderDeliveryProvider` is a security boundary, not a supplier integration. It:
- resolves opaque credentials server-side, scoped to owner, project, supplier, route, channel and provider configuration reference;
- fails closed when credentials or route/snapshot validation are missing or inconsistent;
- passes the immutable approved order snapshot and stable dispatch idempotency key to the trusted channel transport;
- validates the transport result shape and receipt channel/timestamp/message identifier;
- returns an unknown outcome on cancellation or malformed/ambiguous provider response, leaving the durable worker to quarantine it.

A channel-specific deployment adapter remains responsible for authenticating the remote endpoint and verifying the returned receipt against the provider's actual protocol (for example signed webhook/API response, authenticated EDI acknowledgement or supplier-portal transaction reference). A non-empty message ID or syntactically valid timestamp alone is not proof of authenticity. A transport must not return `accepted` until it has verified provider-origin evidence. Provider-specific idempotency must be documented and tested; the BUILDVERSE idempotency key does not force an external supplier to deduplicate.

### What is and is not operational

The API enqueue/list routes, durable outbox, worker lifecycle and generic provider boundary are implemented and covered by repository tests and CI. The worker's production provider module is deployment-supplied. No real supplier portal, email gateway or EDI adapter is currently claimed as connected. No route enqueue means the order was sent; no dispatch receipt means the supplier accepted the order; and supplier acceptance is not payment, shipment or delivery. Unknown outcomes require controlled reconciliation and must not be blindly retried.

CI must build both isolated workers independently: `npm run build:worker` for RFQ dispatch and `npm run build:purchase-order-worker` for purchase-order dispatch. Production readiness also requires real provider contract tests, supplier onboarding, key/secret rotation, monitoring/alerting, backup/restore drills, legal terms and end-to-end acceptance in a controlled supplier environment.


### Verified supplier receipt requirement

A purchase-order dispatch may enter `delivered` only after a channel-specific trusted verifier authenticates the raw provider response against the actual supplier protocol. The generic transport returns raw response data; `PurchaseOrderProviderReceiptVerifier` must bind verification to the dispatch idempotency key, route and immutable order snapshot. A message ID, timestamp or HTTP success code alone is insufficient.

The persisted receipt includes provider identity, verification method, opaque evidence reference/digest and verification timestamp. Raw credentials and sensitive response payloads must not be copied into audit metadata. The database enforces that all provenance fields exist before a row can be `delivered`. Migration `20261226_021_purchase_order_receipt_verification.sql` moves legacy delivered rows without verifiable evidence to `delivery_unknown`, records an audit event and blocks automatic resend.

The verifier is provider-specific and remains a deployment responsibility. Until an actual supplier protocol and trusted verifier are configured and contract-tested, production dispatch must remain disabled for that supplier route.

### Supplier route identity pinning

Migration `20261226_022_supplier_route_provider_identity.sql` adds nullable `provider_identity` to supplier delivery routes. It represents the expected authenticated identity of the remote supplier endpoint, not a user-editable label or a value inferred from an email address. Legacy routes with no identity remain available only to legacy RFQ workflows and are excluded from the purchase-order route picker and dispatch eligibility. A purchase-order route must have a non-empty identity established during a controlled supplier onboarding process and independently verified against the actual endpoint. The receipt verifier must compare the authenticated receipt identity to this exact pinned route identity. The schema field and runtime checks are implemented; a controlled route-onboarding/provisioning workflow and real protocol-specific identity verification are still outstanding.


## Supplier offer attestation and publication boundary

A supplier offer is created as `unverified/draft`. It cannot be made buyer-visible by client-supplied status fields.

The authenticated supplier confirmation operation records a point-in-time attestation by a representative whose account identity, supplier legal verification, active membership, and `commercial_offers` (or `organization_admin`) authority are current at confirmation time. The server snapshots the complete commercial terms, calculates SHA-256, binds the record to the representative and the exact identity, authority, and legal-verification records, and appends an idempotency-backed audit event.

This status means **the authorized supplier representative attested to the snapshot**. It is not independent proof that an external feed, document, stock count, or price source is authentic. The confirmation record and confirmed commercial fields are immutable. Its validity is bounded by the earliest of offer expiry, identity evidence expiry, supplier legal evidence expiry, and authority expiry.

Buyer discovery accepts `supplier_confirmed` offers only when the confirmation record exists, matches the offer's evidence document identifier and snapshot digest, and remains current. `transaction_verified` remains a separate status for future independently verified transaction/provider evidence. Confirmation does not publish an offer; publication is a separate operation and must be implemented with its own checks and audit.
