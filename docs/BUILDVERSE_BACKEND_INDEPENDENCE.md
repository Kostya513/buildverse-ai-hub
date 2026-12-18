# BUILDVERSE — Backend independence and local-first development

**Decision date:** 2026-12-18  
**Decision:** Supabase is not required for the current development phase. Do not connect to, inspect, mutate or deploy against any remote Supabase project as part of this phase.

## 1. Goal

Allow BUILDVERSE product development, UI work, domain logic, tests and demonstrations to run without a live Supabase project or remote credentials. The product must not make its domain model dependent on Supabase SDK types or database query syntax.

This is an architectural decoupling task, not a decision to permanently reject Supabase. A provider can be selected later behind stable application contracts.

## 2. Current observed coupling

The current frontend imports the Supabase client directly from multiple areas, including:

- `src/hooks/useAuth.tsx` — authentication, session restoration and profile operations.
- `src/hooks/useChats.tsx` and chat-related UI — conversations and messages.
- `src/components/buildverse/PartnersPage.tsx` — partner applications, contact messages and file uploads.
- `src/components/buildverse/PrivacyPage.tsx` — privacy requests, cookie preferences and contact uploads.
- `src/components/buildverse/SettingsPage.tsx` — profile and notification preferences.
- `src/integrations/supabase/client.ts` — client creation from Vite environment variables.

This coupling means that simply omitting Supabase environment variables may prevent application startup, and replacing the database later would require changes across UI components. No remote service was contacted during this review.

## 3. Target application architecture

Use dependency direction:

`UI → application use-cases → domain contracts → infrastructure adapters`

The UI must not import Supabase directly. Infrastructure adapters implement application-owned interfaces.

Suggested boundaries:

- `AuthPort`: sign in, sign up, sign out, session state and current identity.
- `ProfileRepository`: read and update profile data.
- `ProjectRepository`: project lifecycle and membership.
- `ConversationRepository`: chats and messages.
- `DocumentStoragePort`: upload, download, metadata and access references.
- `PartnerRepository`: partner applications and directory data.
- `PrivacyRepository`: privacy requests and consent preferences.
- `NotificationPreferencesRepository`: notification settings.
- `AuditLogPort`: actor, action, entity, timestamp and correlation ID.

Domain/application contracts must use platform-owned TypeScript types. Do not expose Supabase-generated types, query builders, storage response objects or auth SDK objects outside infrastructure adapters.

## 4. Development profiles

### Profile A — local demo (required now)

- No remote Supabase connection.
- No Supabase credentials required for basic application startup.
- Deterministic seeded demo data.
- Local adapter with explicit in-memory or browser-local persistence.
- Clear demo identity and visible indication that data is local/demo-only.
- No claim that local data is backed up, shared, secure for multi-user use or production-persistent.
- Tests use deterministic fixtures and resettable stores.

### Profile B — automated test

- Isolated fixtures and fake adapters.
- No network calls.
- Tests assert use-case behavior, permission decisions and error handling.
- Each test can reset state independently.

### Profile C — production adapter (later decision)

- A provider adapter may be implemented after the provider and deployment architecture are approved.
- Remote configuration must be validated explicitly.
- Secrets must never be embedded in browser bundles.
- Provider-specific migrations and deployment steps require separate review and approval.

## 5. Migration sequence

1. Introduce application-owned domain types and ports without changing visible behavior.
2. Move direct Supabase queries from components/hooks into infrastructure adapters.
3. Add deterministic local demo adapters and fixture data.
4. Add an explicit runtime profile selector/configuration with safe defaults for local development.
5. Make the app boot without Supabase environment variables; show clear unavailable/disabled states for remote-only actions.
6. Add tests proving that local mode performs no network requests and that domain use-cases work against fake adapters.
7. Only after these steps, consider implementing or enabling a remote adapter.

## 6. Non-goals and guardrails

- Do not silently fake successful authentication, payments, uploads, AI execution or external integrations.
- Demo mode must be clearly labelled and must not be presented as production persistence.
- Do not weaken authorization requirements to make local demos work.
- Do not add a hard dependency on another backend provider.
- Do not connect to any Supabase project or apply migrations during the current phase.
- Do not delete existing Supabase integration yet; first isolate it behind ports and preserve compatibility.
- Do not place service-role credentials or other privileged secrets in client-side environment variables.

## 7. Acceptance criteria

The decoupling milestone is complete only when:

1. The application starts with no Supabase environment variables configured.
2. Local demo flows work using deterministic fixtures.
3. UI components do not import Supabase SDK/client directly.
4. Application/domain layers contain no Supabase-generated types or query syntax.
5. Automated tests run without network access.
6. Remote-only operations are explicitly disabled or reported unavailable in local mode, never falsely reported as successful.
7. The selected runtime profile and data persistence limitations are visible to the developer/tester.
8. CI typecheck, lint, tests and production build pass on the exact branch commit.

## 8. Current status

This document records the approved direction. The codebase is not yet decoupled and local-first startup is not yet verified. The implementation is pending and must be delivered in small, testable changes.
