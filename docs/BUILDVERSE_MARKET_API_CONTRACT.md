# BUILDVERSE Shared Market API Contract

**Status:** production integration contract; server implementation and end-to-end verification are not yet present.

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
| POST | `/requirements` | Create/update a validated BIM material requirement |
| GET | `/requirements?projectId={id}&modelRevisionId={id}` | List requirements for the authenticated tenant/project |

The response body for successful reads is the corresponding domain object or array defined in `src/domain/market/ConstructionMarket.ts`. Successful requirement creation returns the persisted requirement (201 for creation, 200 for an idempotent update). A successful empty response may use 204.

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

## Integration status

The TypeScript HTTP adapter and contract are implemented, but no server routes, durable production database, supplier onboarding, payment/shipping integrations or real provider connection are included yet. A 404/503 from the API must surface as an error; it must not trigger local sample data.
