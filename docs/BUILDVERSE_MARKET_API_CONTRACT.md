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


## Separate purchase-order dispatch outbox (schema foundation)

Migration `20261226_020_purchase_order_dispatch_outbox.sql` introduces a dedicated durable outbox for approved purchase orders. It is intentionally separate from the RFQ dispatch outbox: an RFQ asks for a quote, while a purchase order is a commercial commitment requiring its own authorization and lifecycle. The table binds each dispatch to one immutable approved purchase-order snapshot, a verified supplier route snapshot, project scope and an idempotency key. It supports queued/processing/delivered/permanent-failed states and a `delivery_unknown` quarantine state; ambiguous outcomes are never automatically resent. The schema alone does not enqueue, send or confirm orders. A trusted order-dispatch API, worker/provider protocol, supplier acceptance and reconciliation must be implemented and tested before production use.
