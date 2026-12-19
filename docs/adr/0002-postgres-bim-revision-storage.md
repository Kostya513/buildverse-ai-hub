# ADR 0002 — PostgreSQL persistence for BIM revisions

**Status:** Implemented as a server adapter and migration; deployment integration pending  
**Date:** 2026-12-19

## Context

An imported BIM revision must be durable and recoverable. The canonical IFC source, parsed element index, property/quantity data and derived geometry must be committed as one logical revision. Browser storage and local demo repositories are not production persistence.

## Decision

Use PostgreSQL as the transactional persistence boundary for BIM revision records.

- PostgresBimRevisionRepository uses a driver-neutral pool/client contract compatible with a PostgreSQL driver.
- The original IFC file is stored as BYTEA.
- Element/property/quantity data and a geometry manifest are stored as JSONB.
- Vertex and index arrays are stored as compact binary BYTEA buffers; the manifest records offsets, lengths, transforms and colours.
- Model revision sequencing is protected by a transaction-scoped advisory lock and a compare-and-swap check against expectedCurrentRevisionId.
- Idempotency keys are scoped to owner/project and protected against payload reuse.
- Model/revision data, source bytes, geometry and audit records are committed in one SQL transaction.
- Failed IFC revisions are retained for diagnosis but do not replace a previously usable current revision.
- Read and write operations require a mandatory BimRevisionAccessControl implementation. The API derives owner scope from a verified server session.

## Migration

Apply db/migrations/20261219_001_bim_revision_storage.sql through the deployment migration runner. It is intentionally not run automatically during application startup.

## Operational requirements before production use

This repository does not provision infrastructure or credentials. Production use requires:

1. A real PostgreSQL service and a compatible driver-backed pool.
2. Applying and validating the migration in the target environment.
3. A production session authenticator with secure cookie and CSRF/origin enforcement.
4. An access-control implementation connected to the authoritative project membership/role model.
5. Mounting the Fetch API request handler in the production server.
6. Database backup, restore drills, retention/deletion controls, monitoring and capacity limits.
7. End-to-end tests against a real PostgreSQL instance and the deployed authentication/session provider.

The current repository contains the persistence adapter, schema and API boundary. It does not claim that a live database or production authentication service has been provisioned or connected.
