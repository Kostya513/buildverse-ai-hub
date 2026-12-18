# BUILDVERSE — implementation backlog и критерии приёмки

Статус: рабочий backlog, сформирован по первичному аудиту  
Базовая ветка: `main`  
Рабочая ветка: `buildverse/architecture-foundation`

## Правила
- P0 — блокирует безопасную работу с реальными данными или выпуск.
- P1 — обязательная основа платформы.
- P2 — важная функциональность после фундамента.
- P3 — расширение и масштабирование.
- Задача не считается завершённой только потому, что экран отображает данные. Нужны серверный источник истины, права, ошибки, аудит и тесты.
- Не выполнять массовый рефакторинг и не менять схему БД без отдельной миграции и проверяемого плана.

## Epic 0. Security baseline — P0

### BV-SEC-001. Инвентаризация секретов
**Scope:** проверить tracked `.env`, историю Git и настройки окружения; не выводить секреты в логи/комментарии.  
**Действия:** владелец проекта проверяет, являются ли значения действующими; при подтверждении — ротация ключей у соответствующих провайдеров; затем согласованная очистка истории и проверка CI/deployment secrets.  
**Приёмка:** действующие секреты отсутствуют в текущем дереве и доступной истории; приложение использует только переменные окружения/secret manager; значения не попали в отчёты.

### BV-SEC-002. Изоляция сообщений по владельцу чата
**Scope:** исправить RLS INSERT/SELECT/UPDATE/DELETE для `messages`, проверяя принадлежность родительского `chat_id` текущему пользователю/организации.  
**Приёмка:** тесты доказывают, что пользователь A не может читать, создавать, менять или удалять сообщения в чате пользователя B, даже если знает UUID.

### BV-SEC-003. Приватность Storage
**Scope:** инвентаризировать buckets и политики; пользовательские и проектные документы сделать private-by-default; проверять tenant/project membership и принадлежность object path.  
**Приёмка:** неавторизованный пользователь не может получить объект; временная ссылка ограничена временем; тесты проверяют попытки подмены пути и доступа между организациями.

### BV-SEC-004. Единая модель авторизации
**Scope:** описать Organization, Membership, Role, Permission и ProjectMember; проверить все политики RLS и UPDATE `USING/WITH CHECK`.  
**Приёмка:** матрица ролей покрыта позитивными и негативными тестами; UI не является единственным барьером доступа.

### BV-SEC-005. Публичные формы и abuse protection
**Scope:** ограничить публичные INSERT, добавить серверную валидацию, rate limits, антиспам и защиту загрузок.  
**Приёмка:** проверены лимиты, типы/размер файлов, повторные запросы и автоматизированные злоупотребления.

## Epic 1. Reproducible engineering — P0

### BV-ENG-001. Воспроизводимая установка
**Scope:** выбрать один основной package manager и lockfile; зафиксировать версию runtime и инструкции. В репозитории обнаружены npm и Bun lockfiles — определить, какой из них является источником истины.  
**Приёмка:** чистая установка на поддерживаемой среде проходит по документированной команде.

### BV-ENG-002. Build, lint, test baseline
**Scope:** запустить существующие `build`, `lint`, `test`, зафиксировать исходные ошибки и исправить блокирующие проблемы без скрытия предупреждений.  
**Приёмка:** все три команды проходят; результат воспроизводим; CI повторяет те же проверки.

### BV-ENG-003. CI workflow
**Scope:** добавить GitHub Actions для install, lint, tests и production build на pull request и push в защищённые ветки.  
**Приёмка:** PR получает обязательный зелёный статус; секреты не нужны для unit/build checks, если они не требуются самим приложением.

### BV-ENG-004. Полезные тесты вместо placeholder
**Scope:** заменить тест `expect(true).toBe(true)` на тесты реальной логики; добавить тесты auth, чатов, RLS policies и критичных утилит.  
**Приёмка:** тесты проверяют поведение и ошибки, а не только факт запуска Vitest.

## Epic 2. Project core — P1

**Implementation note (2026-12-18):** a first local-demo slice is now implemented: provider-neutral Project model, ProjectRepository port, LocalProjectRepository, project workspace UI and project-linked chat creation. CI is green on commit `b8eb051`. This does not complete this epic: organization/tenant memberships, server authorization, audit events, shared persistence and production CRUD remain open.

### BV-PRJ-001. Организации и участники
**Scope:** организация как tenant; memberships, роли, приглашения, проектные участники и статусы.  
**Приёмка:** пользователь может состоять в нескольких организациях; доступ к проекту определяется membership и permission на сервере.

### BV-PRJ-002. Проект как корневая сущность
**Scope:** проект, объект/площадка, жизненный цикл, участники, статусы, события и audit log.  
**Приёмка:** проект имеет владельца/tenant, историю изменений и единые ID для связанных модулей.

### BV-PRJ-003. Реальные CRUD-потоки
**Scope:** проверить и довести создание/чтение/редактирование/архивирование проектов; убрать неявное использование mock data.  
**Приёмка:** пользовательские данные загружаются из БД, ошибки показываются корректно, доступ проверяется сервером.

## Epic 3. CDE и цифровой паспорт — P1

**Implementation note (2026-12-18):** Document Core first slice is implemented and CI-verified on commit `0b92e045`. CDE Storage foundation is now in progress: a provider-neutral binary storage port, IndexedDB adapter, file-name/size/MIME policy hooks and SHA-256 checksum helper have been added. The adapter is browser-local only; upload/download UI integration, storage lifecycle tests against IndexedDB, malware scanning, approvals, signatures, collaboration and server-side authorization remain open.

### BV-CDE-001. Документы и ревизии
**Scope:** Document, DocumentRevision, checksum, MIME/size, uploader, project scope, status, approvals и audit events.  
**Приёмка:** загрузка, новая ревизия, просмотр, скачивание, согласование и архивирование работают с приватным Storage.

### BV-CDE-002. Связь паспорта с проектом и BIM
**Scope:** паспорт перестаёт быть отдельным набором демонстрационных карточек; каждый документ/оборудование/гарантия связан с реальным объектом и/или элементом модели.  
**Приёмка:** пользователь открывает карточку здания и видит актуальные документы, оборудование, гарантии, историю и источник данных.

### BV-CDE-003. Экспорт архива
**Scope:** реализовать фактическую сборку архива с правами доступа и журналом экспорта; убрать пустые обработчики.  
**Приёмка:** скачанный архив содержит выбранные документы/метаданные и корректную структуру, что проверяется интеграционным тестом.

## Epic 4. BIM foundation — P1

### BV-BIM-001. Выбор IFC pipeline
**Scope:** исследовать подходящие библиотеки/сервисы, версии IFC, поддерживаемые сущности, лицензии и ограничения.  
**Приёмка:** ADR фиксирует выбранный стек, поддерживаемые форматы и известные потери/ограничения.

### BV-BIM-002. Model & ModelRevision
**Scope:** хранить исходные файлы и ревизии, checksum, importer version, status, validation report и связь с проектом.  
**Приёмка:** повторная загрузка не перезаписывает историю; ошибки импорта доступны пользователю.

### BV-BIM-003. Canonical element model
**Scope:** стабильные ID элементов, IFC GlobalId, тип, свойства, единицы, материалы, пространственная принадлежность, отношения и геометрические артефакты.  
**Приёмка:** один импортированный IFC объект открывается в viewer и показывает свойства из импортированной модели, а не из hardcoded массива.

### BV-BIM-004. Viewer от данных
**Scope:** заменить демонстрационную геометрию реальной загруженной моделью; selection связывает геометрию, свойства, документы и issues.  
**Приёмка:** viewer корректно показывает реальную тестовую модель и сохраняет связь между выбранным элементом и доменными данными.

### BV-BIM-005. Model validation и сравнение ревизий
**Scope:** отчёт по неподдерживаемым сущностям, обязательным свойствам, классификации и изменённым элементам.  
**Приёмка:** сравнение двух ревизий показывает добавленные, удалённые и изменённые элементы с понятным происхождением.

## Epic 5. СтройМакс runtime — P1

### BV-AI-001. Server-side provider abstraction
**Scope:** единый контракт LLM provider; секреты только на сервере; таймауты, лимиты, логирование и обработка ошибок.  
**Приёмка:** тестовый запрос идёт через серверный endpoint; переключение провайдера не меняет UI/domain contract.

### BV-AI-002. AgentRun и ToolInvocation
**Scope:** сохранять run, шаги, tool calls, входные/выходные схемы, статусы, correlation id, стоимость и длительность.  
**Приёмка:** пользователь может открыть ход выполнения и увидеть, что именно было выполнено и где возникла ошибка.

### BV-AI-003. Tool registry и permission gates
**Scope:** реестр инструментов с JSON Schema, scopes, ролями, рисками, лимитами и политикой подтверждений.  
**Приёмка:** агент не может вызвать незарегистрированный tool или совершить действие без требуемого разрешения.

### BV-AI-004. Первый end-to-end сценарий
**Scope:** безопасный read-only сценарий: СтройМакс получает вопрос по выбранному проекту, извлекает разрешённые данные, вызывает профильного агента и возвращает ответ со ссылками на источники.  
**Приёмка:** результат воспроизводим, трассируется и ограничен доступом пользователя.

### BV-AI-005. Human approval
**Scope:** подтверждения для внешних действий, публикаций, заявок, платежей и юридически значимых операций.  
**Приёмка:** без явного подтверждения действие не исполняется; подтверждение фиксируется в audit log.

## Epic 6. Смета, график и снабжение — P2

- BV-COST-001: QuantityTakeoff с привязкой к ModelRevision и Element.
- BV-COST-002: EstimateLine с единицей, источником расценки, регионом, датой, налогами и версией.
- BV-COST-003: сравнение поставщицких предложений и история цен.
- BV-SCH-001: календарный план, зависимости, базовый план и факт.
- BV-PROC-001: заявки на закупку, пакеты, согласования и статусы поставки.

**Критерий:** количества, смета, график и закупки связаны с конкретной версией проекта/модели; изменение модели не переписывает прошлые утверждённые версии расчётов.

## Epic 7. Geo, marketplace, contractors, investment, operations — P2/P3

Каждый модуль должен пройти одинаковую проверку:
1. реальный источник данных;
2. серверный use case и доменная модель;
3. роли и разрешения;
4. валидация и защита от злоупотреблений;
5. статусы и история;
6. интеграции и юридические условия;
7. unit/integration/e2e tests.

Особенно: не заявлять эскроу, гарантии платежей, верификацию подрядчиков, SLA 99,9%, безлимитные AI-запросы, DWG/IFC экспорт или готовность нормативного контроля, пока соответствующий процесс реально не реализован и не проверен.

## Первая рекомендуемая последовательность выполнения

1. BV-SEC-001 — владелец проверяет и ротирует возможные секреты; значения не передаются в чат.
2. BV-ENG-001/002 — определить lockfile и получить честный build/lint/test baseline.
3. BV-SEC-002/003 — закрыть межпользовательский доступ к чатам и файлам.
4. BV-ENG-003/004 — CI и реальные тесты безопасности.
5. BV-PRJ-001/002 — сформировать безопасное проектное ядро.
6. BV-CDE-001 и BV-BIM-001 — параллельно проработать документы и IFC pipeline.
7. BV-AI-001 — только после согласования server runtime и secret management.

## Что пока не делаем

- Не удаляем текущие интерфейсы.
- Не делаем косметический редизайн как замену системной работы.
- Не реализуем «собственный Revit» с нуля.
- Не добавляем платёжные/эскроу механизмы без юридической и финансовой архитектуры.
- Не подключаем внешние LLM ключи через frontend.
- Не подключаем Supabase: его SDK, конфигурация и миграции удалены. Любой будущий production backend требует отдельного архитектурного решения, резервного копирования и rollback-плана.


## CDE-001 — Current implementation status (2026-12-18)

**Implemented in local prototype:** document metadata/revisions, IndexedDB Blob storage, file name/size validation, SHA-256 checksum, revision-linked upload and download UI. **Not yet accepted as production-ready:** IndexedDB integration tests, atomic lifecycle cleanup, malware scanning, server-side access control, remote object storage, backup/restore, collaboration, electronic signature and legally binding approval remain open. CI run 50355074791 on commit `411c9796f4b169d5e2a1c6503dc46089615ac7c7` passed TypeScript, ESLint, tests and production build. Do not mark this epic complete until the remaining gaps are addressed and verified.


## BIM-001 — Foundation progress (2026-12-18)

- Completed: IFC-first ADR, provider-neutral BIM model/revision/element contracts, parser port, GlobalId validation tests, removal of mock export behavior.
- In progress: select and pin a concrete parser after a browser/WASM spike; build a real IFC import pipeline and revision-linked element store.
- Not implemented: actual IFC parsing, geometry extraction, real model viewer, valid IFC export, RVT/DWG conversion. The existing viewer is explicitly demo-only.


## Epic 6A. BIM-connected construction market — P1

**Implementation note (2026-12-18):** initial domain contracts and repository port are implemented in src/domain/market/ConstructionMarket.ts and src/application/ports/ConstructionMarketRepository.ts. Unit tests cover offer provenance/freshness and BIM-linked requirement invariants. This is not a live marketplace or procurement integration.

### BV-MKT-001. Supplier and product catalog
**Scope:** canonical supplier/product identities, manufacturer/SKU, technical attributes, units, certificates, source provenance and moderation status.
**Acceptance:** duplicate identities are handled deterministically; supplier verification and catalog source are visible.

### BV-MKT-002. Time-bounded market offers
**Scope:** source reference, observedAt, validUntil, integer minor-unit price, currency, unit, tax basis, availability, lead time, delivery region and verification level.
**Acceptance:** expired/unverified offers are never silently represented as confirmed current prices; price comparisons normalize tax and units explicitly.

### BV-MKT-003. BIM quantity-to-market requirements
**Scope:** create requirements from a specific ModelRevision and IFC GlobalId, preserving source quantity, unit and technical specification.
**Acceptance:** every requirement is traceable to a model element and revision; invalid identity/quantity is rejected.

### BV-MKT-004. Deterministic matching and substitutions
**Scope:** compare category, technical attributes, standards/certificates, unit, availability, delivery and price; expose reasons and missing evidence.
**Acceptance:** no opaque AI-only ranking; substitutions are proposals and never mutate an approved BIM specification without authorized approval.

### BV-MKT-005. RFQ and procurement workflow
**Scope:** draft RFQ, supplier responses, comparison, approval, order, delivery and as-built/cost feedback.
**Acceptance:** outbound RFQ, award, purchase and approved-model changes require explicit permission and audit evidence.


**BV-MKT-004 progress (2026-12-18):** `src/domain/market/MarketMatching.ts` implements explainable deterministic matching and ranking. It rejects hard incompatibilities, marks incomplete evidence for human review, and exposes reasons/blockers/missing attributes. No implicit unit/FX conversion or AI-inferred technical equivalence is permitted. Tests are in `src/domain/market/MarketMatching.test.ts`.
