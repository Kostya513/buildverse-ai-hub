# BUILDVERSE — Visual QA Checklist

Использовать перед merge любых UI-изменений в `design/visual-system`.

## A. Конституция
- [ ] Нет raw hex/rgb в новых/изменённых компонентах
- [ ] Нет параллельной палитры `slate-*` / `teal-*` как основы стиля
- [ ] Используются токены / классы из `docs/DESIGN_SYSTEM.md`

## B. Оболочка
- [ ] Header / LeftLauncher / RightSidebar / MobileBar визуально согласованы
- [ ] Active state = primary + glass-glow
- [ ] Focus-visible читаем на тёмном фоне

## C. Экран
- [ ] PageHeader / section rhythm соблюдены
- [ ] Empty / loading / error (где применимо)
- [ ] Disabled состояния не «ломают» layout
- [ ] Типографика: display light, body 14, meta 12, label caps

## D. BIM / data
- [ ] WorkbenchBar на токенах
- [ ] StatusBadge для semantic states
- [ ] Viewport не выбивается из glass/surface языка

## E. Adaptive
- [ ] Mobile: glass плотнее, blur снижен (см. media query в index.css)
- [ ] MobileBar не перекрывает критичный контент
- [ ] Tablet: без горизонтального «разъезда» панелей

## F. Motion
- [ ] Только duration/easing из токенов или существующие keyframes
- [ ] Нет резких spring/bounce без причины

## G. Definition of Done
Экран готов, если проходит A–F и визуально продолжает shell продукта.
