# BUILDVERSE — Backend independence

**Decision date:** 2026-12-18  
**Decision:** Remove Supabase from BUILDVERSE. It is not an approved runtime, development dependency, or future architectural assumption.

## Target architecture

`UI → application use-cases → domain contracts → infrastructure adapters`

Application and domain code own all contracts and types. Infrastructure adapters may be replaced without changing product modules. Do not introduce a hard dependency on any backend vendor.

## Required application ports

- `AuthPort` and `ProfileRepository`
- `ProjectRepository` and membership/permission policies
- `ConversationRepository`
- `DocumentStoragePort`
- `PartnerRepository`
- `PrivacyRepository`
- `NotificationPreferencesRepository`
- `AuditLogPort`

## Runtime profiles

### Local demo
- Runs without remote credentials and without network access for local workflows.
- Uses deterministic fixtures and explicitly local persistence.
- Demo identity is not authentication and local owner scoping is not a security boundary.
- Remote-only operations must be disabled with clear explanations; never report fake success for uploads, payments, messages or AI execution.

### Production
- Backend/provider selection is a separate architecture decision.
- Authorization must be enforced server-side, with tenant/project boundaries, auditability, backups and tested recovery.
- No privileged secrets in browser bundles.
- Legal/security compliance must be independently assessed before launch.

## Removal sequence

1. Replace auth/session restoration with application-owned local-demo behavior and explicit unavailable states.
2. Migrate chats/messages to `ConversationRepository`.
3. Extract profile, settings, partner, privacy and document workflows behind application ports.
4. Remove all direct vendor imports and generated vendor types from UI/application layers.
5. Remove vendor SDK, environment variables, config, migrations, generated types and vendor-specific documentation.
6. Verify clean install, typecheck, lint, tests, production build and no-network startup on the exact branch commit.
7. Review repository history for previously tracked credentials. Deleting a file from HEAD does not remove it from Git history; rotate any credential that may have been valid.

## Acceptance criteria

- No Supabase references, SDK, environment variables, migrations, generated types or runtime requests remain.
- App boots with no backend credentials.
- Local demo flows work and clearly disclose local-only behavior.
- All persistence and external actions use application-owned ports.
- Tests run offline and cover isolation, errors and reset behavior.
- CI passes on the exact commit.

## Current implementation status

Supabase removal is in progress. The previous frontend was coupled to Supabase in auth/session, chat, profile, settings, partner, privacy and storage workflows. The local conversation repository exists, but the application hooks and remaining modules still require migration. Do not claim removal complete until the acceptance criteria are verified.
