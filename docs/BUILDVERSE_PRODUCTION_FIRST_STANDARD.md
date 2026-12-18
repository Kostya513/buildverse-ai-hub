# BUILDVERSE — Production-First Product Delivery Standard

**Status:** Mandatory engineering policy  
**Applies to:** All BUILDVERSE domains, interfaces, integrations, data and release work.

## 1. Product objective
BUILDVERSE is being engineered as a real premium commercial platform for the construction lifecycle. It is not an MVP, disposable prototype or a demo-first product. Architecture and implementation decisions must support real users, projects, suppliers, products, prices, orders and accountable business operations.

## 2. Strict separation of test and production
- Demo data, mock suppliers, fabricated prices, simulated inventory, placeholder documents and synthetic model geometry may exist only in isolated test/demo environments.
- Test fixtures must be clearly labelled and must not be selectable, publishable, purchasable or visible as real market data in production.
- Production UI must not imply that a simulated integration, local-only record or unverified offer is real.
- Test adapters are not production infrastructure. Local browser storage may support tests or isolated development, but cannot be represented as durable multi-user production persistence.

## 3. Production engineering requirements
Production capabilities must be designed with:
- durable server-side persistence, migrations, backup and recovery;
- tenant, organization, project and role-scoped authorization enforced server-side;
- transactional state changes, concurrency control and idempotency;
- immutable, attributable audit events for consequential actions;
- observability, error handling, rate limits and operational controls;
- data provenance, validation, freshness, expiry and revocation where applicable;
- security, privacy, licensing and applicable legal/regulatory review.

## 4. Real marketplace and commerce
A product or offer may be presented as a real commercial listing only when its identity, supplier, technical evidence, price, currency, unit, tax treatment, availability, delivery conditions and update time are attributable and validated. Publication, quote submission, order acceptance, payment and fulfilment are distinct lifecycle actions. No action may be simulated in a production flow or silently inferred from an AI response.

## 5. СтройМакс and language models
Language models provide reasoning and language capabilities; they do not replace deterministic domain validation or authorization. СтройМакс must use bounded, permissioned tools, scoped project context, provenance-aware knowledge, explicit approval gates, cancellation, budgets and audit trails. Model output must not directly create binding orders, contracts, payments or engineering approvals without the required application checks and authorized confirmation.

## 6. Go-live gate
Connecting a database and a language model is necessary for some capabilities but is not, by itself, sufficient for commercial launch. Before accepting real customer orders or publishing supplier products, the applicable flows must have production persistence, identity and access control, validated catalogue and supplier onboarding, price/stock confirmation, order state transitions, idempotency, payment/tax/shipping handling as applicable, legal terms, customer support, monitoring, security testing and end-to-end acceptance against real integrations.

## 7. Definition of done
A feature is not complete because its UI exists, its domain types compile or its local tests pass. It is complete only when its real operational dependencies, failure modes, permissions, auditability, user experience, automated tests and production acceptance criteria are implemented. Until then, its status must be stated accurately as foundation, adapter, integration pending or test-only.
