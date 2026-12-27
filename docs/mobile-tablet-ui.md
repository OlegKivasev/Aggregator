# Единый UI Kit для мобильных телефонов и планшетов в Агрегаторе

Этот документ — **обязательный стандарт** для всех экранов, списков, открытых карточек, таблиц, модальных окон и форм Агрегатора на **телефонах (`<= 880px`)** и **планшетах (`881px–1200px`)**, аналогичный ПК-стандарту [`docs/onec-documents-ui.md`](onec-documents-ui.md).

> **Область действия (строго мобила, планшеты и ручной мобильный вид на ПК):**
> - **ПК (`hover: hover` + `pointer: fine`, не мобильная ОС — `html.dw-pc-device`):** по умолчанию открывается в **UI Kit компьютера** (`html.desktop-workspace`, [`docs/onec-documents-ui.md`](onec-documents-ui.md), `onec-ui-kit.js`, `documents.css`, `.dg-*`) независимо от ширины окна браузера (уменьшение окна на ПК не сбрасывает интерфейс в мобильный режим). Любой сотрудник (включая сотрудников без прав администратора) может вручную переключить режим кнопкой `#dw-mode-toggle` («Мобильный вид» ↔ «Вид ПК») в верхней панели.
> - **Телефон (`<= 880px`)**, **сенсорный планшет (`881px–1200px`)** и **ручной мобильный вид на ПК (`autoservice.desktopWorkspaceEnabled = "0"`)** работают в компактной оболочке (`html:not(.desktop-workspace)`) и используют единый Mobile & Tablet UI Kit (`mobile-ui-kit.js`, `mobile-ui-kit.css`, `.mt-*`, `--mt-*`).
> - Правки в Mobile & Tablet UI Kit **никогда не должны ломать ПК-версию** (`html.desktop-workspace`), а цветовые токены `--mt-*` всегда наследуются 1:1 от `--dg-*` и активной темы сайта (`--accent` / `--accent-dark`), чтобы на ПК, планшете и телефоне цвета полностью совпадали.

## Главный принцип: единый блок — правки в одном месте обновляют всё

Не дублируйте мобильные и планшетные кнопки, вкладки, чипы, шиты, брейкпоинты, цвета и липкие колонки по отдельным CSS/JS-файлам:

- **Общий JS-модуль:** [`src/frontend/mobile-ui-kit.js`](../src/frontend/mobile-ui-kit.js)
- **Общая дизайн-система (`--mt-*`, `.mt-*`):** [`src/frontend/mobile-ui-kit.css`](../src/frontend/mobile-ui-kit.css) (подключена глобально в `src/frontend/index.html` сразу после `documents.css`)
- **Эталонное применение:** карточка заказ-наряда ([`src/frontend/repair-order-view.js`](../src/frontend/repair-order-view.js), [`src/frontend/repair-order-editor.js`](../src/frontend/repair-order-editor.js), [`src/frontend/repair-order.css`](../src/frontend/repair-order.css)) и карточка номенклатуры ([`src/frontend/product-card.js`](../src/frontend/product-card.js), [`src/frontend/product-card-shared.js`](../src/frontend/product-card-shared.js), [`src/frontend/product-card.css`](../src/frontend/product-card.css))

Если пользователь указал на баг или неудобство на телефоне или планшете (например, обрезанные иконки действий, слишком широкие колонки флагов, пропавший столбец продавца, несоответствие цвета теме, мелкие тач-кнопки), исправление выносится в общий `mobile-ui-kit.css` / `mobile-ui-kit.js` и фиксируется в этом стандарте.

---

## 1. Уровни экранов и эталонные разрешения для проверки

| Уровень | Брейкпоинт / условие | Эталонное устройство для Playwright и скриншотов | Поведение интерфейса |
|---|---|---|---|
| **Телефон** (`phone`) | `max-width: 880px` | **iPhone 13 (`390×844`)**, Android (`360×800`) | Полноэкранный нижний лист (`.mt-sheet`), таблицы превращаются в карточки (`.mt-table--card-mobile`), тач-цели `>= 40–44px`, `font-size: 16px` в полях ввода (без автозума iOS Safari) |
| **Планшет** (`tablet`) | `min-width: 881px` и `max-width: 1200px` | **OnePlus Pad Lite (`960×600`, `1024×640`)**, iPad (`1024×768`) | Компактная таблица с горизонтальным скроллом (`.mt-table-host`), липкая правая колонка действий (`.mt-sticky-actions`), сокращённые заголовки флагов (`.mt-head-short`), стековые 2-строчные ячейки (`.mt-cell-stack`) |
| **ПК** (`desktop`) | `(hover: hover) and (pointer: fine)` (не мобильная ОС, любая ширина окна, `html.desktop-workspace`) | Десктоп (`1440×900`, узкое окно `960×600` / `780×700`) | ПК UI Kit ([`docs/onec-documents-ui.md`](onec-documents-ui.md)) по умолчанию + переключатель `#dw-mode-toggle` («Мобильный вид» ↔ «Вид ПК») |

---

## 2. Что брать из `src/frontend/mobile-ui-kit.js` и `mobile-ui-kit.css`

| Задача | Экспорт из `mobile-ui-kit.js` | Классы в `mobile-ui-kit.css` |
|---|---|---|
| Определение устройства / подписка на смену брейкпоинта | `PHONE_MAX_WIDTH`, `TABLET_MAX_WIDTH`, `PHONE_MEDIA`, `TABLET_MEDIA`, `COMPACT_MEDIA`, `getViewportTier()`, `isPhoneViewport()`, `isTabletViewport()`, `isCompactViewport()`, `watchViewportTier(cb)` | — |
| Модальное окно / нижний лист (`<dialog>`) | — | `.mt-sheet`, `.mt-sheet__head`, `.mt-sheet__head-row`, `.mt-sheet__title`, `.mt-sheet__subtitle`, `.mt-sheet__body`, `.mt-sheet__footer` |
| Тач-кнопки и иконки действий | `createTouchButton({ label, variant, onClick })`, `createTouchIconButton({ icon, label, variant, onClick })` | `.mt-btn`, `.mt-btn--primary`, `.mt-btn--secondary`, `.mt-btn--ghost`, `.mt-btn--danger`, `.mt-icon-btn`, `.mt-icon-btn--primary`, `.mt-icon-btn--danger` |
| Вкладки секций (Товары / Работы и т.д.) | `createMobileTabs([{ id, label, sumText, badge, active, onClick }])` | `.mt-tabs`, `.mt-tab`, `.mt-tab__sum` |
| Чипы-фильтры (исполнители, статусы) | `createFilterChips([{ id, label, active, onClick }])` | `.mt-chips`, `.mt-chip` |
| Сегментированный переключатель (Наличными / Картой, Юр. / Физ.) | `createSegmentedControl(items, { ariaLabel })` | `.mt-segmented`, `.mt-segmented__btn` |
| Бейджи статусов и семантические метки | `createStatusBadge(text, tone)` (`brand` / `success` / `warn` / `danger` / `temp` / `neutral`) | `.mt-badge`, `.mt-badge--*` |
| Сокращаемый заголовок столбца на планшете | `createResponsiveHeaderLabel(fullText, shortText)` | `.mt-head-full`, `.mt-head-short` |
| Двухстрочная ячейка (Продавец сверху + дата снизу) | `createStackedCell(primaryText, secondaryText)`, `formatCompactDateTime(iso)` | `.mt-cell-stack`, `.mt-cell-stack__primary`, `.mt-cell-stack__secondary` |
| Компактная таблица (планшет) → карточки (телефон) | — | `.mt-table-host`, `.mt-table`, `.mt-table--card-mobile`, `.mt-flag-col`, `.mt-sticky-actions`, `.mt-numeric`, `.mt-cell-label`, `.mt-cell-full` |
| Шапка реквизитов (факты документа) | — | `.mt-facts`, `.mt-facts__item`, `.mt-facts__label`, `.mt-facts__value` |
| Панель сохранения черновиков / правок | `createMobileSaveBar({ summary, note, submitLabel, cancelLabel, onSubmit, onCancel })` | `.mt-save-bar`, `.mt-save-bar__row`, `.mt-save-bar__actions` |
| Инлайн-подтверждение действия (без `window.confirm`) | `createMobileConfirmBar({ text, confirmLabel, cancelLabel, danger, onConfirm, onCancel })` | `.mt-confirm`, `.mt-confirm__text`, `.mt-confirm__actions` |
| Поля ввода, вводимые комбобоксы, раскрывашки, списки, уведомления | `createMobileSearchableCombobox(...)`, `createMobilePickerCreateAction(...)`, `createMobileDisclosure(...)` | `.mt-field`, `.mt-field__label`, `.mt-input`, `.mt-textarea`, `.mt-select`, `.mt-combo`, `.mt-picker-dropdown`, `.mt-picker-option`, `.mt-picker-create-footer`, `.mt-picker-create-btn`, `.mt-disclosure`, `.mt-metric-grid`, `.mt-feedback` (`--ok`, `--error`, `--warn`), `.mt-card`, `.mt-card-list` |

> **Обязательное правило для выбора категорий:** во всех мобильных и планшетных формах выбор категории номенклатуры **обязан** использовать вводимый комбобокс с мгновенным поиском и подсказками (`createMobileSearchableCombobox` с локальной фильтрацией), а не нативный `<select>` с длинным списком.

---

## 3. Единая палитра и полное соответствие ПК UI Kit

1. **Запрет жёстко заданных устаревших цветов:** в мобильных и планшетных стилях **запрещено** прописывать вручную старый оранжевый (`#c83e11`, `#a9320c`, `#fff4ef`, `#fff7f3`, `#fff0e8`) или случайный сланцевый (`#456177`, `#324b61`). Все акценты обязаны идти через токены:
   - основной акцент (кнопки, активные вкладки, активный переключатель, чекбоксы, фокус): `var(--mt-primary)` (`→ --dg-primary → --accent`, в Новогодней теме `#165b49`);
   - наведение и тёмный текст акцента: `var(--mt-primary-hover)` (`→ --dg-primary-hover → --accent-dark`, `#0e4436`);
   - мягкая подсветка, обводки, шапки таблиц: `var(--mt-primary-tint)`, `var(--mt-primary-tint-soft)`, `var(--mt-surface)` (`#f1f4f8`), `var(--mt-surface-strong)` (`#e6ecf3`), `var(--mt-rule)` (`#c1ccda`), `var(--mt-line)` (`#dde5ee`).
2. **Семантические маркеры строк — 1:1 с ПК и 1С:**
   - Временный товар (`Не учитывать = Ложь`): `var(--mt-temp-bg)` (`#ede6ff`) и текст `var(--mt-temp-ink)` (`#4c2d78`).
   - Цена из заказа поставщику: `var(--mt-supplier-price-bg)` (`#cceeff`).
   - Черновик / ожидание проверки: `var(--mt-warn-bg)` (`#fff9eb`), `var(--mt-warn-border)` (`#e5c36c`), `var(--mt-warn-ink)` (`#7a4f00`).
   - Срочный возврат / ошибка: `var(--mt-danger-bg)` (`#fff4f2`), `var(--mt-danger)` (`#b12620`).
   - Отсканированный штрихкодом товар: `var(--mt-scanned-bg)` (`#e6f6ec`) с левой полосой `var(--mt-scanned-bar)` (`#16a34a`).
3. **Типографика:** единый шрифт `inherit` (`Manrope`) и `font-variant-numeric: tabular-nums` для всех сумм, цен, количеств и дат.
4. **Скрытие служебных элементов:** внутри всех `.mt-sheet` обязательно действует `[hidden] { display: none !important; }`, а в `input[type="search"]` скрывается системный синий крестик (`::-webkit-search-cancel-button`).

---

## 4. Правила для планшета (`881px–1200px`, эталон OnePlus Pad Lite `960×600`)

1. **Никакого обрезания колонок и кнопок действий:**
   - Любая таблица оборачивается в `.mt-table-host` (`overflow-x: auto; max-width: 100%; -webkit-overflow-scrolling: touch;`) и получает класс `.mt-table` с обязательным **`min-width: 0`** (переопределяющим глобальное `table { min-width: 1080px; }` из `styles.css`, иначе на планшете 960px правые колонки уезжают за край, а на телефоне 390px карточки растягиваются до 1080px).
   - Правая колонка действий (`✎`, `×`, `✓`, `↩`) фиксируется на правом краю через `.mt-sticky-actions` (`position: sticky; right: 0; z-index: 2` с мягкой тенью `--mt-shadow-sticky`) и **обязательно повторяет фон состояния строки** (`is-editing`, `is-temporary`, `is-urgent`, шапка `thead`), чтобы прокручиваемые колонки не просвечивали под иконками.
2. **Экономия горизонтального пространства без потери смысла:**
   - Длинные заголовки булевых флагов сокращаются на планшете через `createResponsiveHeaderLabel` (например: `Не списывать` → `Не спис.`, `Не учитывать` → `Не учит.`, ширина колонки `40–44px`), сохраняя полный `title` и полный `aria-label` на `<input type="checkbox">`.
   - Парные текстовые метаданные (например, «Продавец» + «Время добавления») выводятся **вертикальным стеком** через `createStackedCell` (`.mt-cell-stack`: имя сверху, дата `11px` строкой ниже, **без** ` / ` в одну строку).
   - Числовые колонки (`Кол-во`, `Цена`, `Сумма`) не переносятся (`white-space: nowrap; font-variant-numeric: tabular-nums`).
3. **Компактные контролы редактирования:**
   - Инлайн-инпуты на планшете имеют сдержанную ширину (`qty ~62px`, `price ~82px`), чтобы в режиме редактирования строка не выдавливала соседние столбцы за экран.
   - Выпадающие списки подбора позиционируются с ограничением `calc(100vw - 36px)` или через `positionFloatingDropdown` (поверх `overflow` таблицы).

---

## 5. Правила для телефона (`<= 880px`, эталон iPhone 13 `390×844`)

1. **Полноэкранные нижние листы и безопасные зоны (Safe Areas):**
   - Модальные окна и карточки открываются как `.mt-sheet`: `width: 100%`, `margin: auto 0 0`, скругление только сверху (`12px 12px 0 0`), отступы с учётом чёлки и нижней полосы iPhone (`env(safe-area-inset-top)`, `env(safe-area-inset-bottom)`).
   - Диалог и скроллируемое тело **никогда не должны давать горизонтальный скролл** (`dialog.scrollWidth <= dialog.clientWidth + 1`).
2. **Трансформация таблиц в карточки (`.mt-table--card-mobile`):**
   - `<thead>` скрывается доступно (`clip-path: inset(50%)`), каждая строка `<tr>` становится CSS-grid карточкой с явными подписями ячеек `.mt-cell-label`.
   - **Критическое правило против пропажи иконок действий (`width: 1%` trap):** ячейке действий (`.mt-sticky-actions` / `.order-inline-row__actions-cell`) на телефоне **обязательно** задаётся `position: static; width: 100%; grid-column: 1 / -1; display: flex; justify-content: flex-end; box-sizing: border-box;` (переопределяя десктопное `width: 1%`, иначе кнопки уезжают за левый край экрана!).
   - **Критическое правило порядка полей в карточке:** если в карточке используется CSS `order` для перестановки полей (например, наименование `-2`, артикул `-1`, цена/кол-во/остаток/сумма `1..4`), **каждой дополнительной ячейке** (скидка, флаги `Не списывать` / `Не учитывать`, НДС, доп. поля) должен быть явно назначен `order` (например, `order: 5` с `grid-column: span 2` или `1 / -1`), иначе ячейки с дефолтным `order: 0` врезаются в середину ряда цены и суммы.
3. **Тач-эргономика и iOS Safari:**
   - Минимальная высота основных кнопок, кнопок закрытия и переключателей — `40–44px` (`--mt-touch-min`), компактных кнопок в строке — `>= 32–38px`.
   - Поля ввода (`.mt-input`, `.mt-select`) занимают `width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box;` и используют `font-size: 16px` на телефоне (чтобы iOS Safari не приближал экран при фокусе).
   - Кнопка сканера штрихкодов **камерой** отображается только на телефонах и планшетах; при ошибке сканирования вызывается `playScanErrorSound()` из `onec-ui-kit.js`.
   - Запрещены `window.confirm` / `window.alert` — для подтверждений используется инлайн-полоса `createMobileConfirmBar` с двумя равноширинными кнопками (`grid-template-columns: repeat(2, 1fr)`).

---

## 6. Обязательная проверка перед завершением любой задачи по мобиле/планшету

При любых изменениях в мобильном или планшетном интерфейсе агент обязан:

1. Проверить в **Playwright** на двух эталонных разрешениях:
   - **Планшет `960×600`** (OnePlus Pad Lite) — все колонки и иконки действий (`✎`, `×`, `✓`) в границах окна (`rect.left >= 0 && rect.right <= dialogRect.right`), заголовки флагов компактны (`<= 60px`), стековые ячейки реально выстроены вертикально (`secondary.top >= primary.bottom - 1`), нет горизонтального переполнения самого диалога.
   - **Телефон `390×844`** (iPhone 13) — `dialog.scrollWidth <= dialog.clientWidth + 1`, блок кнопок действий занимает ширину карточки (`width >= 200px`), все иконки и кнопки внутри экрана, высота тач-кнопок `>= 38–44px`, нет наложения полей.
2. Проверить вычисленные цвета при активной теме (`data-theme="new-year"` → `--accent: #165b49` / `rgb(22, 91, 73)`) — совпадение с ПК UI Kit.
3. Сделать скриншоты на `960×600` и `390×844` и **лично просмотреть их глазами**, убедившись в отсутствии визуальных дефектов.
4. В карточке номенклатуры (`.mt-prod-*`) все правки (замены, закупочная цена) буферизуются до явного нажатия «Записать» в липкой панели `.mt-prod-save-bar`, а клиентская цена поддерживает мгновенный тумблер `.mt-prod-price-mode-toggle` («Карта | Наличные»).
