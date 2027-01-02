# BUILDVERSE — Design Constitution

**Ветка:** `design/visual-system`  
**Режим:** dark-only premium luxury  
**Принцип:** доработка текущей структуры, без параллельных визуальных языков

---

## 1. Назначение

Этот документ — закон визуальной системы сервиса.  
Любой новый экран, компонент и состояние собираются только из утверждённых токенов, классов и паттернов.

Цель ветки: полный люксовый visual standard для всего BUILDVERSE, а не только оболочки.

---

## 2. Визуальная идентичность

- Фон: глубокий графит с холодным подтоном
- Акцент: один бирюзово-ледяной (`primary` / hue 168) — точечно
- Материал: многослойное стекло, inset-блик, контролируемый glow
- Типографика: Manrope, лёгкие display-заголовки, uppercase meta-labels
- Эмоция: архитектурная тишина, ювелирная точность, воздух

Продукт **dark-only**. Светлая тема не поддерживается.

---

## 3. Токены (источник правды — `src/index.css`)

### 3.1 Цвет и поверхности
- `--background`, `--foreground`
- `--surface-1` / `--surface-2` / `--surface-3`
- `--text-1` / `--text-2` / `--text-3`
- `--border-subtle` / `--border-strong`
- `--primary`, `--accent`, `--destructive`
- `--success`, `--warning`, `--info`

### 3.2 Стекло и панели
- `--glass-bg`, `--glass-border`, `--glass-blur-sm|md|lg`
- `--glow`, `--panel-bg`, `--panel-border`, `--overlay-bg`

### 3.3 Ритм
- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32 / 48 (`--space-*`)
- Radius: `--radius-sm|md|lg|xl`
- Type: `--text-display|title|body|meta|label`

### 3.4 Motion
- `--duration-fast` 180ms
- `--duration-base` 300ms
- `--duration-slow` 420ms
- `--ease-out` cubic-bezier(0.16, 1, 0.3, 1)

---

## 4. Классы-кирпичи

Обязательные utility/component classes:

| Класс | Назначение |
|-------|------------|
| `glass-card` | Карточки, dropdown, tooltip |
| `glass-panel` / `-left` / `-right` | Боковые панели |
| `glass-glow` | Active / focus glow |
| `btn-premium` | Primary action |
| `input-premium` | Поля с нижней акцентной линией |
| `overlay-premium` | Dim + blur overlays |
| `surface-1` / `surface-2` / `surface-3` | Плоские уровни без blur |
| `text-1` / `text-2` / `text-3` | Иерархия текста |
| `label-caps` | Meta uppercase labels |
| `page-shell` | Контейнер страницы |
| `section-header` | Заголовок секции |
| `toolbar-premium` | Плотная панель действий |
| `workbench-bar` | BIM / data command bar |
| `status-success` / `status-warning` / `status-error` / `status-info` | Статусы |
| `empty-state` | Пустые состояния |
| `skeleton-premium` | Loading skeleton |

---

## 5. Паттерны (`src/components/patterns/`)

- `PageHeader` — title + description + actions
- `EmptyState` — icon + title + description + CTA
- `StatusBadge` — semantic status chip
- `Toolbar` — dense action row
- `WorkbenchBar` — BIM/command chrome

Новые экраны сначала собираются из паттернов, затем из primitives.

---

## 6. Правила «можно / нельзя»

### Можно
- HSL через CSS-переменные (`hsl(var(--primary))`, `hsla(var(--primary) / 0.2)`)
- Tailwind semantic tokens: `bg-background`, `text-muted-foreground`, `border-primary/30`
- Классы дизайн-системы выше
- Один акцент primary на экране в зоне действия

### Нельзя
- Raw hex / rgb в компонентах (`#0b1824`, `rgb(...)`)
- Параллельные палитры (`slate-*`, `teal-*`, `zinc-*` как система цвета)
- Случайные font-family вне Manrope
- Новые blur/glow без токенов
- Mock-геометрия или demo-стиль, выдаваемый за production UI

---

## 7. Layout и плотность

- Desktop: 3 колонки (launcher / center / sidebar)
- Tablet: 2 колонки, sidebar collapse
- Mobile: bottom MobileBar, glass с повышенной opacity и меньшим blur
- Data screens: denser spacing (8–12), workbench rhythm
- Marketing/settings: more air (16–24)

---

## 8. Состояния (обязательны на каждом интерактиве)

default · hover · active · focus-visible · disabled · loading · empty · error · success

Focus ring: `ring-1 ring-primary/50` или системный `--ring`.

---

## 9. Definition of Done (люкс-экран)

Экран считается завершённым в этой ветке, если:

1. Нет raw hex/rgb и нет параллельной палитры slate/teal как основы.
2. Используются только токены и классы конституции.
3. Есть empty / loading / error (где применимо).
4. Типографика и отступы из scale.
5. Focus и disabled согласованы.
6. На mobile не ломается ритм и читаемость стекла.
7. Визуально продолжает shell (Header / Launcher), а не выглядит «другим продуктом».

---

## 10. Порядок интеграции

1. Токены и primitives
2. Паттерны
3. Shell
4. Контентные экраны
5. BIM workbench
6. Системные страницы
7. Adaptive + motion + visual QA

Хирургический принцип: **дорабатываем существующие файлы**, не создаём вторую дизайн-систему рядом.
