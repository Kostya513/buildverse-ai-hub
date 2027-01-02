# BUILDVERSE — AI-управляемая строительная экосистема

## Обзор
Платформа с премиальным тёмным glassmorphism-дизайном.  
**Конституция:** `docs/DESIGN_SYSTEM.md`  
**Visual QA:** `docs/VISUAL_QA.md`  
Визуальная система на CSS-токенах в `src/index.css`, паттерны в `src/components/patterns/`, UI на shadcn/ui.

Продукт **dark-only**: на `<html>` класс `dark`, `color-scheme: dark`.

---

## 1. Визуальная тема (luxury)
- Фон: глубокий графит, радиальный градиент
- Surface hierarchy: surface-1 / surface-2 / surface-3
- Text hierarchy: text-1 / text-2 / text-3
- Glass: blur 12 / 18 / 24 + inset highlight
- Акцент: primary hue 168 — только точечно
- Semantic: success / warning / info / destructive
- Spacing scale 4–48, type scale display→label, motion tokens
- Шрифт: Manrope 300–700
- Favicon / placeholder: брендированные SVG

## 2. Паттерны
- `PageHeader`, `EmptyState`, `StatusBadge`, `Toolbar`, `WorkbenchBar`
- Классы: `page-shell`, `section-header`, `toolbar-premium`, `workbench-bar`, `empty-state`, `skeleton-premium`, `status-*`

## 3. Хедер
- Fixed glass, логотип через `--primary` / `--glow`
- Auth dropdown, SideDrawer

## 4. Layout
### LeftLauncher — 11 плиток
Чат, Геоинтеллект, Мои проекты, Документы, Стройнет, Смета, Цифровой паспорт, Уведомления, Инвестиции, Маркетплейс, Подрядчики

### Center
- AIChatContent + lazy BIM (`IfcModelWorkspace` на токенах workbench)
- Geo / Stroynet / Market / Invest / Contractors — паттерны PageHeader / EmptyState

### RightSidebar + MobileBar
Glass panels; mobile active = primary + glow

## 5. BIM Workspace
- WorkbenchBar, btn-premium, StatusBadge
- Без slate/teal/hex
- Session IFC import + Viewer3D

## 6. Компоненты
- btn-premium, input-premium, glass-card/panel, overlay-premium
- Sonner dark, scrollbar primary

## 7. Адаптив
- Mobile media: выше opacity стекла, blur 10px
- MobileBar bottom
- Desktop 3 колонки

## 8. Статус ветки (дорожная карта)
| Этап | Статус |
|------|--------|
| 0 Конституция | ✅ `docs/DESIGN_SYSTEM.md` |
| 1 Токены | ✅ extended `index.css` |
| 2 Паттерны | ✅ patterns/* |
| 3 Shell | ✅ MobileBar + существующий shell |
| 4–5 Контент wave | ✅ Geo, Market, Contractors, Invest, Stroynet |
| 6 BIM visual | ✅ IfcModelWorkspace на токенах |
| 7 Системные страницы | 🔄 Settings / Passport / Pricing / Help — следующий хирургический проход |
| 8 Adaptive/motion | ✅ mobile glass + motion tokens |
| 9 Visual QA | ✅ `docs/VISUAL_QA.md` |

## 9. Футер
© СтарТехПро
