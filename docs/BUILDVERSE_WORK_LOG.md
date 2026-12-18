# BUILDVERSE — журнал выполненной работы

Последнее обновление: 2026-12-18  
Репозиторий: `Kostya513/buildverse-ai-hub`  
Рабочая ветка: `buildverse/architecture-foundation`  
База сравнения: `main`

## Изменения в ветке

| Область | Изменение | Статус |
|---|---|---|
| Технический аудит | `docs/BUILDVERSE_TECHNICAL_AUDIT.md` | Добавлен |
| Целевая архитектура | `docs/BUILDVERSE_TARGET_ARCHITECTURE.md` | Добавлена |
| План работ | `docs/BUILDVERSE_IMPLEMENTATION_BACKLOG.md` | Добавлен |
| RLS чатов | Новая миграция проверяет, что сообщение относится к чату текущего пользователя | Добавлена, не применялась к удалённой БД |
| RLS обновлений | Явные `WITH CHECK` для owner-scoped UPDATE policies | Добавлены в миграцию, не применялись к удалённой БД |
| Git ignore | Добавлены правила для локальных `.env` файлов | Изменено; ранее отслеживаемый `.env` остаётся в Git |
| CI | Добавлен workflow: npm ci, TypeScript, lint, test, build | Добавлен, запуск ещё не подтверждён |

## Что проверено

- Сравнение рабочей ветки с `main`: ветка опережает базу; изменения находятся в feature-ветке.
- Подтверждено, что UI СтройМакса сохраняет переписку, но ответ в текущем потоке формируется фиксированной имитацией с задержкой, а не реальным вызовом LLM/tool runtime.
- Подтверждено, что текущий 3D viewer строит демонстрационную геометрию, а текущий экспорт модели формирует JSON-пакет, не полноценный IFC/RVT/DWG экспорт.
- Цифровой паспорт и уведомления используют локальные демонстрационные массивы.
- Смета использует демонстрационные позиции и расчёты на клиенте.
- В репозитории есть npm и Bun lockfiles; package scripts и README ориентированы на npm. CI пока использует npm lockfile как предполагаемый стандарт — это нужно подтвердить чистой установкой.
- Текущий единственный тест — placeholder; содержательного покрытия пока нет.
- Не обнаружена папка GitHub Actions workflow в исходной ветке.

## Что НЕ сделано и не должно считаться выполненным

- Не запускались локально `npm ci`, `tsc`, `lint`, `test`, `build`.
- Не запускалась новая GitHub Actions workflow.
- Не выполнялась проверка реального удалённого Supabase проекта.
- Новая SQL миграция не применялась ни к staging, ни к production.
- Не изменялась основная ветка `main`.
- Не создавался Pull Request.
- Отслеживаемый файл `.env` не удалялся, его значения не раскрывались и не проверялись. Добавление .gitignore не прекращает отслеживание уже закоммиченного файла и не удаляет его из истории.
- Storage bucket `uploads` остаётся публичным в текущих миграциях. Перед изменением нужно проверить все upload/download пути в приложении и спланировать совместимый переход на private storage.

## Следующий технический цикл

1. Проверить локально секреты в `.env`; если реальные ключи когда-либо были закоммичены — перевыпустить их.
2. Выполнить чистую установку и команды CI; исправить фактические ошибки.
3. Поднять изолированное Supabase staging окружение или локальный Supabase stack.
4. Применить миграцию на staging и проверить сценарии доступа двух пользователей A/B.
5. Провести полный аудит Storage upload/download paths и подготовить отдельную миграцию на private storage.
6. Добавить реальные тесты для RLS, auth и чатов.
7. Только после проверок рассматривать PR в `main`.

## Проверки RLS для миграции

- Пользователь A создаёт свой чат и может читать/добавлять сообщения.
- Пользователь B не может читать сообщения A.
- Пользователь B не может вставить сообщение в чат A, даже если знает UUID чата.
- Пользователь A не может вставить сообщение с `user_id` пользователя B.
- UPDATE профиля/чата/проекта не позволяет изменить `user_id` на чужой UUID.
- Обычные операции создания/переименования/архивирования/удаления собственных чатов продолжают работать.


## 2026-12-18 — CI baseline and first lint remediation

- Inspected GitHub Actions run `50332858519` for commit `dac519d`: `npm ci` passed and `npx tsc -b` passed; ESLint failed with 45 errors and 10 warnings. Test and production-build steps were skipped because the workflow stops on the lint failure.
- The dependency installation reported 31 audit findings: 1 low, 9 moderate, 17 high and 4 critical. The full advisory/dependency tree has not yet been reviewed; no automated force-upgrade was run.
- Corrected low-risk lint findings in HelpPage, PartnersPage, PrivacyPage, shared Command/Textarea types and Tailwind's ESM plugin import. These changes do not claim to resolve the full lint backlog; the next CI run must verify the result.
- The tracked `.env` file remains a P0 owner/security action. Its contents were not displayed or copied. Do not treat `.gitignore` as removal from Git history.
- Repository inventory from the recursive Git tree contains 143 tree objects and includes frontend modules, Supabase migrations, generated types, tests and a tracked `.env`. Full behavioral and policy review remains in progress.


## 2026-12-18 — Type-safety remediation

- Replaced unsafe `any` usage in `SettingsPage.tsx` with typed profile fields, a Lucide icon contract, and explicit notification preference keys.
- Extended the application-owned profile shape in `useAuth.tsx` to cover fields already present in the checked-in Supabase database types; this is a code-only change and does not connect to Supabase or modify a remote database.
- Replaced untyped caught errors in `PrivacyPage.tsx` with `unknown` and safe error-message narrowing.
- Static source check: no `any` tokens remain in the two remediated page components. CI verification is still pending; TypeScript, tests, and production build must be confirmed by a completed workflow before these changes are considered validated.


## 2026-12-18 — Conversation repository foundation

- Added an application-owned `ConversationRepository` port. UI and application use-cases can depend on this contract without importing Supabase SDK types.
- Added `LocalConversationRepository` with browser-local persistence and an in-memory fallback, owner scoping, conversation/message CRUD, search, archive and clone operations.
- Added unit tests for persistence across adapter instances, owner isolation, search, archive, clone and deletion.
- This is an isolated foundation: the existing `useChats` hook has not yet been switched to the adapter, and the app has not yet been verified to boot without Supabase environment variables. No Supabase credentials, remote services, or migrations were used.


## 2026-12-18 — Supabase removal approved

- Product direction changed: remove Supabase entirely; do not connect to a remote Supabase project or preserve it as an assumed future provider.
- Removed the tracked `.env` and `.env.example` from the current branch tree without displaying their contents. This does not erase historical Git blobs. If the file ever contained active credentials, rotate them; history cleanup requires a separate coordinated operation.
- Removed the Supabase-specific security review document because its migration/RLS recommendations no longer define the target architecture.
- Rewrote README and backend-independence decision to establish vendor-neutral application ports and a clearly labelled local-demo runtime.
- Runtime removal is NOT complete: auth/session, chat, profile, settings, partner, privacy and storage modules still contain direct Supabase dependencies and must be migrated before deleting the SDK/client and migrations.
- Latest verified CI before this removal work: run 50339657150 on commit f56f627 completed successfully. New commits require fresh CI validation.


## 2026-12-18 — Supabase removal implementation and CI

- Migrated `useAuth` to a clearly identified local demo identity. Registration and sign-in return explicit unavailable errors; this is not production authentication.
- Migrated `useChats` to `LocalConversationRepository` for local conversation and message workflows.
- Removed remote session restoration from `App.tsx` and deleted `useSessionRestore.tsx`.
- Migrated profile and settings persistence to local profile/preferences storage. Password changes and avatar uploads are explicitly unavailable without a backend/storage service.
- Partner applications and support/privacy contact actions no longer claim remote submission; partner/support requests are local drafts, and remote-only privacy operations are explicitly unavailable.
- Removed direct Supabase calls from HelpPage and StaticPage; static legal content is not fabricated when unpublished.
- Removed Supabase client, generated database types, SDK dependency, npm lock entries, configuration, migrations and tracked environment files from the current branch tree.
- Removed Bun lockfiles and standardized the repository on npm.
- Added a persistent local-demo mode notice in the application shell.
- CI run 50345484777 on commit `ca21afa31f9062c9be1f95c95f2ea999b4388188`: npm ci, TypeScript, ESLint, tests and production build all passed.
- A previous CI attempt identified unresolved imports in HelpPage and StaticPage; both were fixed before the successful run.
- Git history was not rewritten. Removing `.env` from the current tree does not erase historical blobs; credentials that may have been active must be rotated.
- Remaining work: full no-network runtime verification, broader application-port extraction, production backend decision, actual auth/storage/API implementation, docs reconciliation and end-to-end testing.


## 2026-12-18 — Project Core foundation and first UI integration

- Added provider-neutral `Project` domain model with object types, lifecycle stages, statuses, location, area, planned dates, owner, stable project code, timestamps and revision number.
- Added the `ProjectRepository` application port and `LocalProjectRepository` adapter with create/list/get/update/search/archive/remove operations, local persistence, owner scoping, input validation and optimistic revision checks.
- Added Vitest coverage for persistence, owner isolation, validation, revision conflicts, lifecycle operations and search.
- Replaced the hard-coded `projectsMock` section in CenterZone with a repository-backed ProjectsPage: create, list, filter, search, archive and select a project.
- Selecting a project sets the active project in the app store. New AI conversations are now associated with that active project through the existing ConversationRepository projectId field.
- This is a local-demo implementation only. Owner scoping in browser storage is not a security boundary; there is no organization/tenant membership, server authorization, audit event stream, remote synchronization or production persistence yet.
- CI run 50347674642 on commit `b8eb051781bab51f6461e34cd650c42c39f38b96`: npm ci, TypeScript, ESLint, tests and production build all passed.
- A first CI run caught an ES2020 library incompatibility in date formatting; it was corrected before the successful run.
- Next: add project application use cases and lifecycle events, then document/CDE and BIM domain contracts; design organization membership and authorization before any production multi-user backend.


## 2026-12-18 — Document Core foundation and CI

- Added provider-neutral document domain types and the `DocumentRepository` application port.
- Added `LocalDocumentRepository` with browser-local persistence, owner/project scoping, document creation, search, status changes, archive, revision history and optimistic revision conflict checks.
- Added tests for persistence, owner/project isolation, metadata validation, revision workflow, stale updates, archive and search.
- Added `DocumentsPage` and navigation integration: active-project document register, categories, statuses, search, new revisions and revision history.
- UI explicitly identifies this as a local CDE prototype. Binary file storage, downloads, malware scanning, electronic signature, legally binding approval and multi-user collaboration are not implemented.
- GitHub Actions run 50349700312 on commit `0b92e0457f12ca10d5f2437d4a226d957bb547f2`: npm ci, TypeScript, ESLint, tests and production build all passed.
- Next: add a storage port and IndexedDB-backed binary storage adapter with injected test adapter; validate file type/size/name, calculate checksum, connect each binary to a document revision, then add approval/audit and BIM element references.


## 2026-12-18 — CDE Storage foundation (in progress)

- Added `DocumentStorage` application port so binary storage is independent from the metadata repository and can later be backed by a different provider without changing document-domain contracts.
- Added an IndexedDB local adapter with owner/project scoping checks on reads and deletes, revision-scoped storage keys, configurable size cap and SHA-256 checksum metadata.
- Added file-name sanitization, empty/size validation and optional MIME allowlist policy helpers with unit tests.
- This is a local browser-storage foundation, not production object storage. IndexedDB data remains on the current browser/device profile; it is not synchronized, backed up, encrypted by an application-managed key, malware-scanned or protected by server authorization.
- Upload/download controls and linking a stored blob to a persisted document revision are the next implementation slice. CI for this change must be confirmed on the final branch head.


## 2026-12-18 — CDE local file upload/download integration (in progress)

- Fixed the CI lint blocker for intentional control-character removal in file-name sanitization; the targeted ESLint exception is limited to that one expression.
- Added caller-assigned revision IDs to the document repository input so a binary object can be stored under the exact revision identifier recorded in document metadata.
- Connected the document register to IndexedDB: upload creates a revision with file metadata and SHA-256 checksum; download retrieves the blob using owner/project scope and the stored key.
- Added upload progress/disabled state, user-visible errors and cleanup of a newly stored blob if revision persistence fails.
- Updated the UI disclaimer: files and document metadata are local to the current browser profile; no cross-device sync, server backup, application-managed encryption, malware scanning, server authorization, e-signature or legally binding approval is provided.
- Added a repository test for caller-assigned revision identity.
- That early intermediate CI run was superseded by run 50355074791 on commit `411c9796f4b169d5e2a1c6503dc46089615ac7c7`, which passed TypeScript, ESLint, all tests and production build.
- Remaining CDE hardening: IndexedDB adapter integration tests, atomic scoped delete, quota/error behavior, orphan cleanup and lifecycle policy. Do not treat this local adapter as production document storage.

- Corrected the filename test fixture so path-separator replacement and control-character removal are tested without conflating the two behaviors.
- Added a repository regression assertion that a caller-assigned revision ID survives persistence and reopening.
- Final CDE integration verification: GitHub Actions run 50355074791 on commit `411c9796f4b169d5e2a1c6503dc46089615ac7c7` passed npm install, TypeScript, ESLint, all tests and production build.
- The passing CI validates the current implementation slice only; IndexedDB adapter-level integration tests and production storage/security capabilities remain open.


## 2026-12-18 — BIM Core architecture foundation

- Audited the current 3D viewer: it renders hard-coded demonstration geometry and hard-coded object properties; it is not an IFC-backed BIM viewer.
- Found that the former IFC/RVT/DWG export controls generated JSON with misleading file extensions. Removed the mock export modal and controls; the viewer now clearly labels its geometry as a demo and states that BIM/IFC is not connected.
- Researched the openBIM baseline and parser candidates. The current published IFC baseline is IFC 4.3.2.0 (ISO 16739-1:2024); IFC 2x3 and IFC 4 remain relevant compatibility targets. Evaluated web-ifc and That Open Fragments as candidates, not yet installed dependencies.
- Added ADR-0001 documenting the IFC-first strategy, immutable source revision provenance, parser spike gates, canonical element identity and derived-cache policy.
- Added provider-neutral BIM domain contracts for models, revisions, elements, property sets, quantities, material names and validation issues.
- Added an application-level IfcParser port so the domain does not depend on a specific parsing library.
- Added IFC GlobalId syntax/uniqueness invariant tests.
- No IFC parser dependency or real model importer has been installed yet. The next step is a controlled browser/WASM spike with pinned package version and IFC 2x3/4/4.3 fixtures; only after passing it should the parser be integrated.


## 2026-12-18 — BIM ↔ construction market domain foundation

- Added provider-neutral market domain contracts for suppliers, construction products, sourced market offers and BIM-linked material requirements.
- Market offers carry source type/reference, observation timestamp, validity window, integer minor-unit price, ISO currency, unit, tax basis, availability, lead time, delivery region/terms and verification status.
- Added validation that rejects missing provenance, malformed timestamps/currency, unsafe prices, expired offers and invalid lead-time/tax values.
- Added BIM material-requirement invariants linking quantity takeoff to project, model revision and a valid IFC GlobalId.
- Added an application-owned ConstructionMarketRepository port; no supplier API, live price feed, procurement action, AI agent or marketplace UI is claimed as implemented.
- Automated tests cover offer provenance/freshness and BIM requirement identity/quantity invariants. CI on the resulting branch head is pending.
- Next: add deterministic product/offer matching with explicit unit and specification compatibility, then a local test adapter and reviewable RFQ draft workflow. External purchasing and approved-model changes must remain human-authorized.


## 2026-12-18 — Explainable BIM-to-market matching

- Added a deterministic matching engine that evaluates BIM material requirements against product catalog entries, sourced offers and supplier records.
- Hard blockers include category mismatch, unit mismatch, currency mismatch, delivery-region mismatch, invalid/expired offers, unverified offers (unless explicitly allowed), suspended suppliers, out-of-stock status and conflicting technical attributes.
- Missing technical evidence, non-transaction verification, unknown/limited/on-order availability and missing supplier identity are surfaced as review-required rather than silently treated as a match.
- Each result includes a status, score, positive reasons, blockers and missing attributes; ranking is stable and prioritizes compatibility before score and price.
- No unit conversion, FX conversion, standards equivalence or technical tolerance is guessed. These require explicit versioned registries. The matcher does not send RFQs, purchase goods or alter approved BIM data.
- Added tests for compatible matches, missing evidence, hard mismatches, expired/unverified offers and deterministic ranking. CI run for branch head fc190135 is pending at the time of this log update.
