> **Актуальное архитектурное решение (18.12.2026):** этот документ актуализируется после полного удаления Supabase. Любые исторические упоминания конкретного backend-провайдера ниже не являются текущей рекомендацией. BUILDVERSE использует собственные application ports и local-demo adapter; production backend ещё предстоит выбрать и реализовать.

# BUILDVERSE — целевая архитектура платформы

Статус: архитектурный проект / draft для обсуждения  
Рабочая ветка: `buildverse/architecture-foundation`  
Связанный аудит: `docs/BUILDVERSE_TECHNICAL_AUDIT.md`

## 1. Архитектурная цель

BUILDVERSE проектируется как расширяемая AI-native операционная среда для управления жизненным циклом объектов капитального строительства и связанных бизнес-процессов.

Это не попытка реализовать в браузере полный аналог всех профессиональных CAD/BIM/CAE-систем. BUILDVERSE владеет общей информационной моделью проекта, координацией данных и процессов, AI-оркестрацией и интеграциями; специализированные расчётные и авторские системы подключаются через открытые форматы и адаптеры.

Основной принцип: **один проект — единая связанная информационная среда**. Геометрия, свойства, документы, задачи, объёмы, сметы, календарный план, закупки, участники, решения и эксплуатационные данные должны ссылаться на общие идентификаторы и версии.

## 2. Слои системы

### A. Experience layer
- Web workspace: единая оболочка и рабочие пространства по ролям.
- Project workspace: сводка, задачи, документы, модель, бюджет, график, участники.
- Model workspace: 3D/BIM viewer, свойства, слои, фильтры, сравнение версий.
- Agent workspace: диалог со СтройМаксом, план выполнения, результаты и подтверждения.
- Responsive/mobile experience: полевые задачи, фотофиксация, приёмка и быстрые согласования.

UI не должен содержать бизнес-правила, секреты провайдеров или доверенную логику доступа.

### B. Application layer
Use cases и команды:
- CreateProject / UpdateProject / InviteMember.
- UploadDocument / CreateRevision / SubmitForApproval / ApproveDocument.
- ImportModel / ValidateModel / PublishModelRevision / CompareModelRevisions.
- CalculateQuantities / BuildEstimate / CompareOffers.
- CreateTask / UpdateSchedule / RecordFieldProgress.
- RunAgentTask / ApproveAction / CancelRun.
- CreateMaintenancePlan / RecordAssetInspection.

Каждая команда проверяет tenant, project membership, permission, входную схему и бизнес-инварианты.

### C. Domain layer
Изолированные bounded contexts:
1. Identity & Organization.
2. Project & Portfolio.
3. BIM / Asset Information.
4. CDE & Document Control.
5. Design Coordination & Issues.
6. Cost & Estimation.
7. Schedule & Construction Progress.
8. Procurement & Marketplace.
9. Contractor Network.
10. Investment & Commercial.
11. Operations & Facility Management.
12. AI Orchestration & Knowledge.

Модули не должны напрямую изменять таблицы друг друга в обход доменных сервисов/команд. Междоменные связи реализуются через стабильные идентификаторы, API и события.

### D. Infrastructure / integration layer
- Backend-neutral contracts and replaceable infrastructure adapters; no vendor backend is currently part of the repository.
- Storage с приватными bucket и временными подписанными URL.
- Edge/server functions для доверенной логики, AI-провайдеров и интеграций.
- Queue/worker runtime для длительных и повторяемых задач.
- LLM provider adapters: провайдер-независимый контракт.
- BIM adapters: IFC/openBIM import/export, валидаторы и конвертеры.
- Geo adapters: адреса, координаты, рельеф, климат, инженерные и иные геоданные.
- Observability: структурированные логи, трассировка, метрики, аудит действий.

## 3. Каноническая модель проекта

Предлагаемая иерархия:

`Organization → Project → Site → Facility/Building → Storey/Space → Model → ModelRevision → Element`

Сквозные сущности:
- ProjectMember, Role, Permission.
- Document, DocumentRevision, Approval, SignatureRecord.
- Model, ModelRevision, ModelElement, ElementProperty, ElementRelation.
- Classification, Material, System, Zone, Space.
- Issue, Clash, Task, Milestone, ScheduleActivity.
- QuantityTakeoff, Estimate, EstimateLine, RateSource, SupplierOffer.
- PurchaseRequest, ProcurementPackage, Contract, ChangeOrder.
- Asset, Equipment, Warranty, MaintenancePlan, Inspection.
- AgentRun, AgentStep, ToolInvocation, HumanApproval, KnowledgeSource.
- AuditEvent, WebhookDelivery, IntegrationConnection.

Каждая бизнес-сущность должна иметь UUID, timestamps, владельца/tenant, статус и правила доступа. Внешние идентификаторы хранятся отдельно от внутренних.

## 4. BIM ядро: принципиальные требования

### 4.1 Не путать viewer с BIM
3D-сцена — только способ визуализации. BIM-модель — структурированные данные об объектах и их взаимосвязях, геометрии, свойствах, классификации, системах, пространстве и версии.

### 4.2 Минимальная модель элемента
Каждый элемент должен иметь:
- стабильный внутренний `element_id`;
- `model_revision_id`;
- внешний идентификатор IFC (например, GlobalId), если он есть;
- тип/класс и классификационные коды;
- геометрию или ссылку на геометрический фрагмент;
- свойства и наборы свойств с типами значений и единицами;
- материал/слои/состав, если применимо;
- пространственную принадлежность;
- связи с другими элементами и системами;
- статус, происхождение и историю изменений.

### 4.3 Обмен и совместимость
- IFC — базовый открытый обменный формат; конкретную поддерживаемую версию и MVD определить после выбора библиотеки и пилотных моделей.
- Не обещать импорт/экспорт RVT или DWG, пока не реализован и не протестирован соответствующий конвертер/SDK.
- Хранить исходный файл и результат импорта как отдельные артефакты с checksum, версией парсера и отчётом валидации.
- Потерю/неподдерживаемые сущности отражать в отчёте импорта, а не молча отбрасывать.
- Разделить авторскую модель и нормализованное представление BUILDVERSE.

### 4.4 Производительность
- Не загружать тяжёлую геометрию и все свойства одним запросом.
- Использовать уровни детализации, spatial/semantic filtering, instancing и progressive loading.
- Разнести метаданные элементов и геометрические артефакты.
- Ввести лимиты размера, таймауты и фоновые задачи импорта.

## 5. СтройМакс: оркестрация, а не чат-симуляция

СтройМакс — единая точка взаимодействия и координатор. Он не должен быть одним промптом с неограниченными полномочиями.

### 5.1 Runtime
1. Принимает пользовательский запрос и контекст выбранного проекта.
2. Определяет намерение, недостающие данные и уровень риска.
3. Строит план с конкретными шагами, зависимостями и ожидаемыми результатами.
4. Выбирает специализированных агентов и инструменты из разрешённого реестра.
5. Проверяет разрешения пользователя и доступность источников.
6. Исполняет шаги через контролируемые tool adapters.
7. Валидирует результаты по схемам и доменным правилам.
8. Запрашивает подтверждение перед внешними/финансовыми/необратимыми действиями.
9. Сохраняет трассу выполнения, артефакты, источники и решения в проекте.
10. Формирует понятный пользователю итог с неопределённостью, ограничениями и следующим действием.

### 5.2 Контракт агента
Каждый агент регистрируется декларативно:
- `agent_id`, версия, описание и доменная область;
- разрешённые типы задач;
- входная и выходная JSON Schema;
- список разрешённых tools;
- требуемые роли/permissions;
- политика подтверждений;
- timeout, retry, token/cost budget;
- критерии завершения и валидации;
- политика хранения и аудита.

Агент не может сам расширять собственные права или произвольно вызывать инструменты вне allowlist.

### 5.3 Стартовые специализации
- Geo Agent.
- BIM Agent.
- Cost Agent.
- Document/CDE Agent.
- Schedule & Construction Agent.
- Procurement Agent.
- Contractor/Marketplace Agent.
- Operations/Facility Agent.
- Compliance/Knowledge Agent.

Команда агентов создаётся динамически под задачу, но состав и полномочия ограничиваются реестром и политиками проекта.

### 5.4 Статусы AgentRun
`queued → planning → awaiting_input / awaiting_approval → running → validating → completed`
Альтернативные финалы: `failed`, `cancelled`, `expired`.

Каждый ToolInvocation фиксирует actor/agent, tool, input hash, безопасный redacted summary, результат, latency, стоимость, статус и correlation id. Секреты и чувствительные данные не записываются в обычные логи.

### 5.5 Уровни риска
- Read-only: чтение и анализ доступных проектных данных.
- Reversible write: создание черновика/задачи/версии с возможностью отмены.
- External side effect: отправка заявки, публикация, заказ, уведомление внешнему лицу.
- High impact: финансовое действие, юридически значимое утверждение, изменение критичных проектных данных.

Для последних двух классов требуется явное подтверждение уполномоченного пользователя; для высокорисковых инженерных решений — проверка квалифицированным специалистом. AI не выдаёт расчёт или рекомендацию за сертифицированное инженерное заключение.

## 6. Безопасность и multi-tenancy

- Организация — tenant верхнего уровня; пользователь может состоять в нескольких организациях.
- Проверка членства и разрешений выполняется сервером и RLS, а не только скрытием кнопок.
- Все tenant-scoped таблицы имеют `organization_id` и/или однозначную связь с проектом и членством.
- Для UPDATE/DELETE обязательны корректные `USING` и `WITH CHECK`.
- Storage private by default; object paths включают tenant/project и проверяются политиками.
- Секреты LLM и внешних API хранятся только в server-side secret manager.
- Все важные действия, доступы, approvals и изменения BIM/документов попадают в неизменяемый audit trail.
- Rate limits, abuse protection, anti-spam, upload scanning, MIME validation и quotas.
- Отдельная модель retention, export и deletion для персональных данных.

## 7. Данные и события

Внутренние доменные события (примеры):
- `project.created`
- `project.member_added`
- `document.uploaded`
- `document.revision_submitted`
- `document.approved`
- `model.import_requested`
- `model.revision_published`
- `model.validation_failed`
- `estimate.generated`
- `schedule.activity_updated`
- `agent.run_started`
- `agent.approval_requested`
- `agent.run_completed`

События должны иметь schema version, event id, tenant/project scope, occurred_at и correlation id. Для критичных интеграций использовать outbox/idempotency, чтобы повторная доставка не создавала дубликаты.

## 8. API и интеграционные принципы

- Контракты API версионируются.
- Внешние системы подключаются адаптерами; доменные сущности не зависят от SDK конкретного поставщика.
- Длительные задачи запускаются асинхронно и возвращают run/job id.
- Webhooks подписываются, проверяются и обрабатываются идемпотентно.
- Каждый интеграционный коннектор имеет scopes, владельца, состояние, срок действия credentials и журнал синхронизации.
- LLM provider switching не должен менять доменные контракты.

## 9. Рекомендуемая структура кода (эволюционная)

Не перемещать весь проект механически. Вводить границы постепенно:

```text
src/
  app/                 # bootstrap, providers, routing
  modules/
    identity/
    projects/
    cde/
    bim/
    agents/
    geo/
    cost/
    schedule/
    marketplace/
    contractors/
    investments/
    operations/
  shared/
    ui/
    contracts/
    lib/
    observability/
  integrations/
    infrastructure/adapters/
    llm/
    ifc/
    geo/
supabase/
  migrations/
  functions/
docs/
  architecture/
  adr/
  security/
```

В каждом модуле разделять `domain`, `application`, `infrastructure` и `ui` настолько, насколько это оправдано зрелостью модуля. Не создавать пустую сложную абстракцию ради структуры.

## 10. План внедрения и критерии приёмки

### Phase 0 — Security & baseline
- Проверить .env и историю Git; перевыпустить реальные раскрытые секреты.
- Define and test server-side authorization, tenant boundaries and private object storage for the backend selected in a separate architecture decision.
- Добиться воспроизводимого build/lint/test.
- Добавить CI и базовые smoke tests.

**Готово, когда:** секреты не находятся в репозитории/истории после согласованной очистки, доступы проверены, сборка и тесты воспроизводимы.

### Phase 1 — Project foundation
- Organization, memberships, roles, projects, project members.
- Серверные политики авторизации и аудит.
- Реальные project CRUD flows и тесты.

**Готово, когда:** пользователь не может прочитать/изменить данные другого tenant, а проект имеет управляемый состав участников.

### Phase 2 — CDE foundation
- Private storage, Document, DocumentRevision, approval workflow.
- Метаданные, checksums, версии, история и права.
- Документы связываются с проектом и BIM элементами.

**Готово, когда:** пользователь может загрузить, версионировать, согласовать и безопасно открыть документ в пределах своих прав.

### Phase 3 — BIM foundation
- IFC import pipeline, model revision, normalized elements/properties/relations.
- Валидация и отчёт импорта.
- Viewer отображает импортированные данные и поддерживает выбор элемента/свойств.

**Готово, когда:** одна реальная тестовая IFC-модель импортируется, валидируется, версионируется и отображается без подмены mock-геометрией.

### Phase 4 — Cost & schedule linkage
- Quantity takeoff из BIM.
- Сметные строки с источником цены, датой, регионом, единицей, налогами и confidence.
- Связь объёмов с элементами/версиями модели.
- График и фактический прогресс.

**Готово, когда:** изменения модели объяснимо отражаются в объёмах/сметах и доступны для сравнения версий.

### Phase 5 — СтройМакс runtime
- Server-side agent orchestration, run persistence, tool registry.
- Human approvals, policies, traceability, budgets.
- Первые read-only сценарии по проектам и документам, затем контролируемые write actions.

**Готово, когда:** агент выполняет тестируемый end-to-end сценарий с валидируемыми инструментами, разрешениями, логом и безопасной обработкой отказов.

### Phase 6 — Industry workflows
- Geo/site analysis, design coordination, procurement, contractor marketplace, investments, operations.
- Реальные поставщики данных, договорные и платёжные процессы только после юридической и операционной проработки.

### Phase 7 — Release readiness
- E2E, security, performance, accessibility, backup/restore, monitoring.
- Документация, support, incident response, privacy/compliance review.
- Пилотная эксплуатация и формальные критерии выпуска.

## 11. Правила инженерной работы в репозитории

1. Не вносить изменения в `main`.
2. Каждую логически завершённую задачу оформлять небольшим коммитом в feature-ветке.
3. Не менять существующую схему данных без миграции и плана обратной совместимости.
4. Не удалять существующие UI/функции до подтверждения замены и проверки использования.
5. Не считать mock-данные реальными данными; все demo fixtures маркировать явно.
6. Не заявлять форматный экспорт, интеграцию или нормативную проверку без тестов на реальных образцах.
7. Каждый PR должен содержать цель, scope, риски, миграции, тесты и инструкцию проверки.
8. Все финансовые, юридические и инженерно значимые действия требуют явного контроля человека.

## 12. Открытые решения до реализации

Нужно утвердить на основании ограничений пилота:
- типы первых пилотных объектов и обязательные проектные процессы;
- IFC версии/MVD и набор обязательных классификаций;
- backend runtime/очереди для AI и BIM jobs;
- требования к хранению и локализации данных;
- LLM провайдеры, резервирование и бюджет на запросы;
- юридические роли/подписи/согласования;
- коммерческие и платёжные сценарии;
- целевые SLA, нагрузка, retention и восстановление.

До этих решений архитектура остаётся целевой рамкой, а не обещанием, что все интеграции уже существуют.
