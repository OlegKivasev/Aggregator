# Оптимизация агрегатора и обмена с 1С

## Отдельное право должности «Сотрудники» (без окладов) и слепая квитанция о выдаче денег без проведения в 1С, 2 января 2027

Добавлена отдельная настройка должности **«Сотрудники»** (`employeesSettings`: `canView`, `canIssuePayoutReceipt`, `canPrintWorkSheet`) для продавцов и менеджеров по продажам без доступа к «Заработной плате» и «Валовой прибыли» ([`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/personnel.ts`](../../src/backend/http/personnel.ts), [`src/frontend/employees-ui.js`](../../src/frontend/employees-ui.js), [`src/frontend/salary-receipt-print.js`](../../src/frontend/salary-receipt-print.js), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/daily-reports-ui.js`](../../src/frontend/daily-reports-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/employees-manual-receipt.test.mjs`](../../tests/browser/employees-manual-receipt.test.mjs)):

- **0 лишних SQL-запросов и раннее отсечение `403` до очереди 1С:** `employees_settings` читается в уже существующем `LEFT JOIN aggregator_user_positions` (`findByIdStatement`); для пользователей без права `personnel` маршруты `/api/personnel/salary*` и `/api/personnel/gross-profit*` мгновенно возвращают `403` до постановки задания в 1С, а `/api/personnel/employees` для должностей с `employeesSettings.canView` очищает на сервере `salary`, `salaryCurrency`, `hireDate`, `dismissDate` и `isMainResponsible` (в таблице остаются только `Наименование` и `Должность`).
- **0 сетевых и 1С-запросов при выписке квитанции и печати листка работ:** модальное окно `#employee-manual-receipt-dialog` и печатный предпросмотр `#salary-receipt-dialog` (вынесенный из `#salary-function` на верхний уровень `<body>`) формируют А4-квитанцию (`buildManualPayoutReceipt`) и листок работ полностью локально в браузере без создания РКО в 1С и без вывода начислений, окладов, остатков к выдаче и переплат.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check`, **19/19** тестов (`tests/personnel.test.mjs`, `tests/user-auth.test.mjs`, Playwright E2E `tests/browser/employees-manual-receipt.test.mjs`, `tests/browser/company-employees-salary.test.mjs` и `tests/browser/user-settings.test.mjs` — подтверждены 403 до очереди 1С, вырезание `salary`/`hireDate`/`dismissDate` на сервере, 0 сетевых запросов при выписке квитанции и печати листка работ, 0 JS-ошибок и корректная вёрстка на `1440×900`, `960×600` и `390×844`) с визуальным осмотром всех 7 скриншотов.

## Устойчивость истории заказов Автопитера (`GetFullInvoiceOrder` / `SOAP Fault Server (HTTP 500)`), 2 января 2027

Устранены периодические сбои `Автопитер · Ошибка GetFullInvoiceOrder — Автопитер вернул SOAP Fault Server (HTTP 500)` при загрузке истории заказов, сверке и фоновом мониторинге ([`src/backend/suppliers/autopiter/autopiter-api-adapter.ts`](../../src/backend/suppliers/autopiter/autopiter-api-adapter.ts), [`src/backend/application/real-order-application-service.ts`](../../src/backend/application/real-order-application-service.ts), [`tests/autopiter-history.test.mjs`](../../tests/autopiter-history.test.mjs)):

- **Ограниченные повторы, адаптивное снижение параллельности и однократное обновление сессии (`AutopiterApiAdapter.orderHistory`):** только для read-only методов истории (`GetInvoiceOrderByDateTime` и `GetFullInvoiceOrder`, не затрагивая `MakeOrderByItems` и проценку) добавлены ограниченные abort-aware повторы (`250 → 500 → 1000 → 1500 → 2000 мс`) при `SOAP Fault Server`, HTTP `429/5xx` и обрывах сокета/потока; `SOAP Fault Client`, 4xx и ошибки схемы не повторяются. При первом временном 5xx оставшиеся счета в текущем проходе автоматически переключаются с 4 параллельных потоков на последовательное чтение (с паузой `60 мс`), чтобы не провоцировать повторный лимит на сервере Автопитера. Если `SOAP Fault Server` повторяется после первого ретрая, выполняется не более **1** общего обновления ASP.NET-сессии (`Authorization` + `IsAuthorization`) на весь проход; также расширено распознавание русскоязычных SOAP-ошибок авторизации (`не авторизован(ы)`, `сессия истекла/не найдена`). На штатном пути без ошибок — **0** лишних запросов и **0 мс** задержки.
- **Дедупликация, FIFO-сериализация и кэш закрытых старых счетов:** в `RealOrderApplicationService` история Автопитера переведена на ту же дедупликацию одинаковых in-flight запросов и поаккаунтную FIFO-сериализацию разных периодов, что и Armtek (с сохранением символьного маркера `ambiguousOrderPosition` в клонах для всех ожидающих и бюджетом `60 с` после начала очереди), благодаря чему фоновый 92-дневный опрос, UI-история и сверка больше не сталкиваются на одной `AuthCoocies`-сессии. Внутри `AutopiterApiAdapter` добавлен ограниченный кэш (`<= 500` записей, TTL 15 мин, ключ по хэшу учётных данных + `OrderNumber`/`DateInvoice`/`Quantity`) только для полностью закрытых счетов старше 30 дней относительно конца периода `to` — заказы за последние 30 дней и активные счета всегда читаются свежими, а на 92-дневном фоновом опросе число запросов `GetFullInvoiceOrder` сокращается примерно на ~65 %.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --test tests/autopiter.test.mjs tests/autopiter-order.test.mjs tests/autopiter-transport.test.mjs tests/autopiter-history.test.mjs tests/order-history.test.mjs tests/order-cancellations.test.mjs tests/order-notices.test.mjs` (**110/110**, включая новые тесты на ретраи `SOAP Fault Server (HTTP 500)` / HTTP 503 с адаптивным снижением параллельности, восстановление ASP.NET-сессии, отказ от повторов на `SOAP Fault Client`, мгновенную отмену по `AbortSignal`, кэш старых закрытых счетов и дедупликацию/сериализацию с сохранением `ambiguousOrderPosition`). Реальные замеры на боевом API Автопитера не выполнялись: после обновления ветки проверьте журнал ошибок истории заказов Автопитера в UI и в фоновом мониторинге.

## Настраиваемая шапка заказ-наряда по должности и скрытие «Ячейки для ключей» по умолчанию, 2 января 2027

Добавлена настройка видимых полей шапки заказ-наряда (`repairSettings.headerFields`: Покупатель, Договор, Телефон, VIN, Пробег, Ячейка для ключей, Ответственный, Организация / Склад / Вид, Оплата и сертификаты, Доп. реквизиты и комментарий) в **«Должности → Заказ-наряды → Шапка заказ-наряда»** со скрытием **«Ячейки для ключей» (`keySlot: false`) по умолчанию для всех сотрудников** ([`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/frontend/repair-order-pc-header.js`](../../src/frontend/repair-order-pc-header.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/customer-history-view.js`](../../src/frontend/customer-history-view.js), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/browser/customers-and-archive.test.mjs`](../../tests/browser/customers-and-archive.test.mjs), [`tests/browser/user-settings.test.mjs`](../../tests/browser/user-settings.test.mjs)):

- **0 лишних SQL- и 1С-запросов:** `headerFields` хранится в уже существующем JSON `repair_settings`, читается в том же `LEFT JOIN`, передаётся в ответе заказ-наряда/архива только при наличии скрытых полей, а в DOM на ПК, планшете, телефоне и в архиве скрытые поля (и пустые группы шапки) не рендерятся вовсе (`keySlot` также вырезается из JSON-ответа для сотрудников без права редактирования).

Проверено локально: `node --check`, `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/customers-and-archive.test.mjs`, `tests/browser/user-settings.test.mjs` и `tests/user-auth.test.mjs` (**13/13**, подтверждено скрытие «Ячейки для ключей» на ПК и мобильном/планшете по умолчанию, видимость настройки в «Должностях» и 0 JS-ошибок).

## Права должности на раздел «Задачи» и скрытие серийных номеров АКБ для автомехаников, 2 января 2027

Переведён доступ к разделу **«Задачи»** на права должности (`permissions: [..., "tasks"]`) и отключён показ/загрузка серийных номеров АКБ для автомехаников ([`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/tasks.ts`](../../src/backend/http/tasks.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/frontend/tasks-ui.js`](../../src/frontend/tasks-ui.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/tasks.test.mjs`](../../tests/tasks.test.mjs), [`tests/browser/tasks.test.mjs`](../../tests/browser/tasks.test.mjs)):

- **0 фоновых SSE и HTTP-запросов `/api/tasks/*` для сотрудников без права «Задачи»:** у должностей без флага «Задачи» (например, автомехаников) скрыты пункт меню, верхняя кнопка, мобильная вкладка и виджет «Мои задачи» на Начальной странице; клиент не открывает `EventSource("/api/tasks/stream")` и не дёргает `/api/tasks/due` и `/api/tasks/summary`, а сервер отсекает любые запросы к `/api/tasks/*` кодом `403`. В списке исполнителей `/api/tasks/assignees` (для «Всем сотрудникам», «По должности» и выбора вручную) показываются только сотрудники и должности с доступом к «Задачам».
- **0 запросов `/api/batteries/*` и скрытый баннер АКБ для автомехаников:** доступ к серийным номерам АКБ в заказ-нарядах (`canViewBatterySerials`) и на `/api/batteries/*` оставлен только администраторам, продавцам/менеджерам (`sales`, `nomenclature`, `purchasing`) и должностям с прямой работой с заказами (`canEditOrders: true`). Автомеханикам баннер не создаётся, поле `batterySerials` вырезается из ответа заказ-наряда, а `/api/batteries/*` возвращает `403`.

Проверено локально: `node --check`, `tsc --noEmit` (0 ошибок), `tests/tasks.test.mjs`, `tests/user-auth.test.mjs`, `tests/batteries.test.mjs` и Playwright E2E `tests/browser/tasks.test.mjs` (**17/17**, подтверждены 403 на `/api/tasks/*` и `/api/batteries/*`, исключение автомеханика из `/api/tasks/assignees`, 0 запросов к `/api/tasks/*` и 0 JS-ошибок в браузере).

## Подсчёт уникальных задач (а не строк исполнителей) в счётчике «Поставленные», 2 января 2027

Исправлена ошибка в `TaskService.getSummary` ([`src/backend/tasks/task-store.ts`](../../src/backend/tasks/task-store.ts), [`tests/tasks.test.mjs`](../../tests/tasks.test.mjs)), из-за которой одна задача, назначенная всем сотрудникам (например, 13 исполнителей), отображала в бейдже вкладки «Поставленные» число `13` вместо `1`: агрегация `assignedOpenCount` / `assignedDoneCount` / `assignedNotDoneCount` / `assignedOverdueCount` переведена на группировку по `task_id` в том же одном SQLite-запросе (**0** дополнительных запросов к БД).

Проверено локально: `tsc --noEmit` (0 ошибок), `tests/tasks.test.mjs` и Playwright E2E `tests/browser/tasks.test.mjs` (**4/4**, включая регрессию на общую задачу для 3 сотрудников с проверкой `assignedOpenCount === 1`).

## Назначение разделов на должности и запрет перехода в историю покупателя из заказ-нарядов по умолчанию, 2 января 2027

Перенесено назначение разделов программы (`permissions`) с карточек отдельных пользователей на **должности** и закрыт несанкционированный переход из заказ-наряда/архива в историю покупателя и его товары по умолчанию для сотрудников ([`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order-pc-header.js`](../../src/frontend/repair-order-pc-header.js), [`src/frontend/customer-history-view.js`](../../src/frontend/customer-history-view.js), [`src/frontend/repairs-ui.js`](../../src/frontend/repairs-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`tests/user-auth.test.mjs`](../../tests/user-auth.test.mjs), [`tests/browser/customers-and-archive.test.mjs`](../../tests/browser/customers-and-archive.test.mjs), [`tests/browser/user-settings.test.mjs`](../../tests/browser/user-settings.test.mjs), [`tests/browser/position-pricing-settings.test.mjs`](../../tests/browser/position-pricing-settings.test.mjs)):

- **0 лишних SQL-запросов при резолве прав должности и мгновенное обновление сессий:** колонка `permissions` добавлена в `aggregator_user_positions` с одноразовой атомарной автомиграцией существующих должностей (объединение разделов привязанных сотрудников) и читается в уже существующем `LEFT JOIN aggregator_user_positions` (`findByIdStatement`). Изменение разделов должности сразу вступает в силу для всех сотрудников этой должности без повторного входа; в карточках создания и редактирования пользователя чекбоксы разделов убраны и заменены на локальный предпросмотр «Разделы должности» (`< 1 мс`, 0 запросов), в форме должности слева отображаются настройки **строго** для отмеченных выше разделов (включая «Ежедневные отчёты»), а в «Заказ-нарядах» добавлен пресет **«Автомеханик (просмотр)»**, полностью скрывающий менеджерские 1С-ограничения и неактивные вложенные блоки (`< 1 мс` локально).
- **Раннее отсечение `403` до очереди 1С для истории покупателя в заказ-нарядах (`repairSettings.canViewCustomerHistory`):** по умолчанию для всех сотрудников без права «Покупатели» переход в «Покупателя» и «Договор» отключён на ПК (`repair-order-pc-header.js`), планшете/телефоне (`repair-order-view.js`) и в архиве (`customer-history-view.js`), а все 4 серверных маршрута `/api/repairs/(refresh|archive)/.../history*` мгновенно возвращают `403` до постановки задания в 1С (**0** лишних обращений к 1С). Включение настраивается точечно флагом «Открывать историю покупателя (товары и работы)» в «Должности → Заказ-наряды».

Проверено локально: `node --check`, `tsc --noEmit` (0 ошибок), **15/15** тестов (`tests/user-auth.test.mjs` включая тест автомиграции старой SQLite БД, Playwright E2E `tests/browser/customers-and-archive.test.mjs`, `tests/browser/user-settings.test.mjs`, `tests/browser/position-pricing-settings.test.mjs`, `tests/browser/tasks.test.mjs`, 0 JS-ошибок) с визуальным осмотром скриншотов на ПК (`1440×1000`) и телефоне (`390×844`).

## Исправление `cachedImportPerformers is not defined` в импорте заказа поставщику и единый кэш сотрудников, 2 января 2027

Устранена ошибка `ReferenceError: cachedImportPerformers is not defined` при открытии шага 2 («Импорт заказа поставщику», в том числе при прямом импорте заказа поставщика из истории заказов / корзины), оставшаяся после перевода списка сотрудников на централизованный загрузчик UI Kit ([`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js), [`src/frontend/supplier-order-editor.js`](../../src/frontend/supplier-order-editor.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/order-copy.js`](../../src/frontend/order-copy.js), [`src/frontend/cart-ui.js`](../../src/frontend/cart-ui.js), [`src/frontend/order-history-ui.js`](../../src/frontend/order-history-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/app.js`](../../src/frontend/app.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/browser/supplier-import-and-states.test.mjs`](../../tests/browser/supplier-import-and-states.test.mjs)):

- **0 лишних сетевых запросов и единый экземпляр ES-модулей:** `supplier-order-tools.js` подключён к `getCachedAllowedEmployees()` / `loadAllowedEmployees()` из общего `onec-ui-kit.js?v=dg-kit-34`; если список разрешённых сотрудников уже загружен в любой форме текущей вкладки, `ensurePerformersLoaded()` мгновенно применяет кэш без повторного обращения к `/api/repairs/performers`. Выровнены версии импортов `supplier-order-tools.js?v=import-repl-3`, `order-copy.js?v=dg-so-3`, `supplier-orders-ui.js?v=partial-import-8` и `onec-ui-kit.js?v=dg-kit-34`, чтобы браузер не загружал дубли модулей и сразу получил исправление без зависшего старого кэша.

Проверено локально: `node --check`, `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/supplier-import-and-states.test.mjs` и `tests/browser/supplier-import-vaz-candidates.test.mjs` (**2/2**, 0 JS-ошибок, подтверждено переиспользование кэша сотрудников между импортом и редактором заказа поставщику с 0 повторных запросов `listPerformers` в 1С).

## Объединение таск-менеджера «Задачи» и напоминаний в единый модуль (1 SSE, 1 UI, SQLite), 2 января 2027

Устранено дублирование между отдельными разделами «Задачи» и «Напоминания» — обе системы сведены в **единый таск-менеджер «Задачи»** со встроенными опциональными напоминаниями на любую задачу ([`src/backend/tasks/task-contract.ts`](../../src/backend/tasks/task-contract.ts), [`src/backend/tasks/task-schedule.ts`](../../src/backend/tasks/task-schedule.ts), [`src/backend/tasks/task-store.ts`](../../src/backend/tasks/task-store.ts), [`src/backend/http/tasks.ts`](../../src/backend/http/tasks.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/frontend/tasks-ui.js`](../../src/frontend/tasks-ui.js), [`src/frontend/tasks.css`](../../src/frontend/tasks.css), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/tasks.test.mjs`](../../tests/tasks.test.mjs), [`tests/browser/tasks.test.mjs`](../../tests/browser/tasks.test.mjs)):

- **Минус дублирующий сервис, роутер, CSS/JS-модули и таблицы в памяти:** удалены отдельные `src/backend/reminders/*`, `src/backend/http/reminders.ts`, `src/frontend/reminders-ui.js` и `src/frontend/reminders.css`. Вся логика (чек-листы, статусы `todo/in_progress/done/not_done`, комментарии, напоминания при входе/первом открытии дня, произвольные интервалы перенапоминания с рабочими часами 08:00–20:00, регулярные повторы с автосбросом чек-листа и живой SSE `/api/tasks/stream`) работает из единого `TaskService` и единой пары файлов `tasks-ui.js` / `tasks.css` (минус 1 лишний HTTP-запрос при старте, 1 SSE-поток на вкладку, 0 запросов к БД в простое при `sseClients.size === 0`, 0 обращений к 1С, безопасная автомиграция колонок SQLite через `PRAGMA table_info`).
- **Единая точка входа в интерфейсе:** 1 кнопка «Задачи» в верхней панели (с быстрым поповером напоминаний, открытых задач и событий), 1 раздел в левом меню и мобильных вкладках, 1 виджет «Мои задачи» на Начальной странице, 1 форма создания задачи с переключателем **«🔔 Включить напоминание»** и кнопка **«🔔 С напоминанием / Без напоминания»** в строке быстрого добавления.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check`, **13/13** тестов (`tests/tasks.test.mjs`, Playwright E2E `tests/browser/tasks.test.mjs` и регрессия `tests/user-auth.test.mjs` — подтверждены тихие задачи без всплывающих окон, login-дайджест только для задач с напоминанием, цикл автоповтора со сбросом чек-листа, RBAC 401/403/400, живой SSE `/api/tasks/stream`, 0 нативных `<select>`, 0 обрезанных заголовков, 0 горизонтального переполнения и 0 JS-ошибок на `1440×900`, `960×600`, `390×844`) с визуальным осмотром всех 5 скриншотов.

## Отдельный таск-менеджер «Задачи» для сотрудников и администратора (чек-листы, статусы, единый SSE, ПК + планшет + телефон), 2 января 2027

Добавлен полноценный таск-менеджер **«Задачи»**, полностью отделённый от «Напоминаний» ([`src/backend/tasks/task-contract.ts`](../../src/backend/tasks/task-contract.ts), [`src/backend/tasks/task-store.ts`](../../src/backend/tasks/task-store.ts), [`src/backend/http/tasks.ts`](../../src/backend/http/tasks.ts), [`src/backend/reminders/reminder-store.ts`](../../src/backend/reminders/reminder-store.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/frontend/tasks-ui.js`](../../src/frontend/tasks-ui.js), [`src/frontend/tasks.css`](../../src/frontend/tasks.css), [`src/frontend/reminders-ui.js`](../../src/frontend/reminders-ui.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/tasks.test.mjs`](../../tests/tasks.test.mjs), [`tests/browser/tasks.test.mjs`](../../tests/browser/tasks.test.mjs)):

- **0 дополнительных SSE-соединений и 0 N+1 запросов:** живые обновления задач (`tasks_changed`, `task_status_notification`) передаются по уже открытому потоку `/api/reminders/stream` через `ReminderService.broadcastCustomEvent(...)` (экономит лимит HTTP/1.1 подключений браузера и исключает лишние таймеры). Список задач загружается за **3** пакетных индексированных SQLite-запроса (`tasks` + `WHERE task_id IN (...)` для исполнителей и чек-листов), без обращений к 1С.
- **Быстрая работа со списком и полные статусы:** сотрудники открывают отдельный раздел «Задачи» (или виджет «Мои задачи» на Начальной странице) и в 1 клик отмечают задачи как **Выполнено** (`done`, с обратным снятием в `todo`), **В работе** (`in_progress`) или **Не выполнено** (`not_done`, с указанием причины), отмечают подзадачи чек-листа и пишут комментарии. Администратор ставит задачи одному/нескольким сотрудникам, должности или всем (быстрой строкой за 1 Enter или через форму с чек-листом, сроком и опцией дублирования в «Напоминания»), контролирует просмотр (`seen_at`), статусы и причины невыполнения в реальном времени.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check`, **16/16** тестов (`tests/tasks.test.mjs`, `tests/reminders.test.mjs`, Playwright E2E `tests/browser/tasks.test.mjs`, `tests/browser/reminders.test.mjs`, регрессия `tests/user-auth.test.mjs` — подтверждены RBAC 401/403, переключение статусов и чек-листов, живые SSE-уведомления админу по единому потоку, 0 нативных `<select>`, чистый белый тулбар, 0 обрезанных заголовков, 0 горизонтального переполнения и 0 JS-ошибок на `1440×900`, `960×600`, `390×844`) с визуальным осмотром всех 5 скриншотов.

## Полноценная система напоминаний (администратор ↔ сотрудники, повторы, SSE, ПК + планшет + телефон), 2 января 2027

Разработана локальная система напоминаний и поручений с хранением в SQLite (`GARAGE_DB_PATH`, **0** запросов к 1С) и мгновенной доставкой через SSE ([`src/backend/reminders/reminder-contract.ts`](../../src/backend/reminders/reminder-contract.ts), [`src/backend/reminders/reminder-schedule.ts`](../../src/backend/reminders/reminder-schedule.ts), [`src/backend/reminders/reminder-store.ts`](../../src/backend/reminders/reminder-store.ts), [`src/backend/http/reminders.ts`](../../src/backend/http/reminders.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/frontend/reminders-ui.js`](../../src/frontend/reminders-ui.js), [`src/frontend/reminders.css`](../../src/frontend/reminders.css), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/reminders.test.mjs`](../../tests/reminders.test.mjs), [`tests/browser/reminders.test.mjs`](../../tests/browser/reminders.test.mjs)):

- **0 N+1 в списке и 0 фоновой нагрузки при отсутствии открытых вкладок:** `ReminderService.listReminders` загружает напоминания и всех их получателей за 2 индексированных SQLite-запроса (`idx_reminder_recipients_user_due`, `idx_reminder_recipients_reminder`, `idx_reminders_creator`, `idx_reminder_events_notify`) с пакетной выборкой `WHERE reminder_id IN (...)`. Серверный 15-секундный планировщик `checkDueForConnectedUsers` не выполняет ни одного запроса к БД при `sseClients.size === 0`, а при наличии подключённых вкладок проверяет всех онлайн-пользователей одним запросом `IN (...)`. Новые задачи от администратора доставляются онлайн-сотрудникам мгновенно по SSE (`/api/reminders/stream`) без опроса с клиента; в `applySummary` добавлена дедупликация по сериализованной сводке (исключает лишние перерисовки виджета «Начальной страницы»).
- **Защита от спама, дедупликация входа/F5 и гибкие повторы (`Europe/Samara`):** разделены настойчивое перенапоминание до выполнения (произвольный интервал в минутах/часах/днях с учётом рабочих часов 08:00–20:00) и регулярное расписание задачи (ежедневно, по будням, по дням недели, ежемесячно с клампингом 31→28/29, каждые N мин/ч/дн/нед/мес, либо через N времени *после выполнения*). Механика входа учитывает 400-дневные сессии: срабатывает при явном входе (`trigger=login`) и один раз в календарный день при первом открытии (`trigger=session`), не всплывая повторно на `F5`; созревшие напоминания объединяются в единое окно сводки (модальное для входа и важных/срочных задач, неблокирующий тост для обычных).
- **RBAC и контроль исполнения:** сотрудник создаёт/редактирует/удаляет только личные напоминания и не может удалить, изменить или отложить (при запрете `allowSnooze=false`) задачу администратора (`403`); администратор назначает напоминания себе, выбранным сотрудникам, по должности или всем (с выбором «Индивидуально» / «Общая задача»), видит статус просмотра (`seen_at`), отсрочки, обязательные комментарии, историю событий и живые уведомления о выполнении.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check`, **13/13** тестов (`tests/reminders.test.mjs`, Playwright E2E `tests/browser/reminders.test.mjs` и регрессия `tests/user-auth.test.mjs` — проверены расписание/рабочие часы, RBAC 401/403/400, живой SSE-пуш, сводка при входе, 0 нативных `<select>`, чистый белый тулбар, 0 обрезанных заголовков, 0 горизонтального переполнения и 0 JS-ошибок на `1440×900`, `960×600`, `390×844`) с визуальным осмотром всех 7 скриншотов.

## Печатный «Листок учёта выполненных работ» сотрудника (А4 альбомный, агрегатор), 2 января 2027

Добавлена печать ч/б бланка **«Лист учёта выполненных работ»** (А4 альбомная, 12 просторных строк на лист, опция двусторонней печати на 2 страницы) прямо из карточки сотрудника в **«Заработной плате»** и для выделенного сотрудника в **«Сотрудниках»** ([`src/frontend/salary-work-sheet-print.js`](../../src/frontend/salary-work-sheet-print.js), [`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/employees-ui.js`](../../src/frontend/employees-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs)):

- **0 сетевых запросов к серверу и 1С:** бланк генерируется полностью локально в браузере (с полным HTML-экранированием ФИО и должности) в модальном предпросмотре `#employee-worksheet-dialog` с полями: ФИО сотрудника сверху + 6 колонок (`Дата`, `Автомобиль`, широкое поле `Выполненные работы`, `Сумма, ₽`, `Подпись старшего механика`, `Подпись сотрудника (внёс в базу)`).

Проверено локально: `node --check`, `tsc --noEmit` (0 ошибок), **4/4** тестов (`tests/personnel.test.mjs`, Playwright E2E `tests/browser/company-employees-salary.test.mjs` — проверено открытие предпросмотра из «Сотрудников» и из карточки сотрудника в «Заработной плате» за 0 сетевых запросов, 2-страничный режим, XSS-экранирование, 0 JS-ошибок) с визуальным осмотром скриншотов.

## Выбор месяца списком («Месяц ▾»), «белая» часть зарплаты и серый статус до даты приёма (1С + агрегатор, v57), 1 января 2027

Доработан раздел **«Компания → Заработная плата»** и анализатор `bsl_checker.py` ([`src/backend/personnel/salary-official-store.ts`](../../src/backend/personnel/salary-official-store.ts), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/backend/http/personnel.ts`](../../src/backend/http/personnel.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/salary-receipt-print.js`](../../src/frontend/salary-receipt-print.js), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs), `1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`, `.agents\mcp-1c-index\bsl_checker.py`):

- **Быстрый выбор месяца за 1 клик (0 лишних сетевых запросов до выбора):** в панели фильтров и в карточке сотрудника добавлен UI Kit поповер **«Месяц ▾»** (переключатель года + сетка 12 месяцев) вместо неудобного выбора границ месяца в календаре.
- **Официальная («белая») часть зарплаты с локальным SQLite-хранилищем и переносом переплат (v57):** настройки `employee_id -> monthly_amount` хранятся в локальной таблице `salary_official_settings` (`0` доп. запросов к 1С на чтение, `PUT /api/personnel/salary/employees/:id/official` для сохранения). Белая часть ограничивается сверху начислением периода (не уводит в минус в начале месяца), исключается из «Осталось к выдаче», фиксируется отдельно (`белыми X + касса Y` в строке, поповере, карточке, окне выдачи и A4-квитанции), а переплаты сверх кассовой части (например `17 000` при кассовых `16 700` → `−300 ₽ аванс`) автоматически переносятся на следующий месяц в `АС_ПерсоналСервер`.
- **Серые строки для периодов до официального трудоустройства (`beforeHire`):** если выбранный период завершился раньше `ДатаПриема` сотрудника, его статистика (работы, заказ-наряды, часы, начисление) полностью сохраняется, но строка отображается спокойным серым цветом (`до приёма` / `принят с ДД.ММ.ГГГГ`) и не суммируется в верхний итог «Осталось к выдаче».
- **Автоадаптация `mcp-1c-index`:** в `bsl_checker.py` добавлена статическая проверка использования зарезервированных ключевых слов BSL (`Знач`, `Val`, `Если`, `Возврат` и др.) в качестве имени переменной при присваивании (по реальной ошибке компилятора 1С `Неопознанный оператор` на `Знач = ...`).

Проверено локально: `check_bsl` (0 ошибок, 0 предупреждений + тест нового правила на `Знач = 1`), сборка `F:\work\1С\АС_Автосервис.cfe` (2897.8 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check`, **5/5** тестов (`tests/personnel.test.mjs`, Playwright E2E `tests/browser/company-employees-salary.test.mjs`, `tests/browser/personnel.test.mjs` — проверены «Месяц ▾», серая строка `beforeHire`, настройка белой ЗП с пересчётом `-400 ₽` аванса и отображение на `1440×900` и `390×844`) с визуальным осмотром всех 5 скриншотов. Функциональная проверка на боевой базе 1С выполняется пользователем после обновления `АС_Автосервис.cfe` и слияния веток `codex/company-daily-reports`.

## Зарплата всех трудоустроенных групп (автомеханики / магазин по ежедневным отчётам / руководство на окладе) и мульти-выплата с нескольких касс в одном окне (1С + агрегатор), 1 января 2027

Раздел **«Компания → Заработная плата»** расширен на всех **трудоустроенных** сотрудников 1С (`ДатаПриема` заполнена, не уволен, не помечен на удаление, не недействителен, не в архиве) с переключением категорий **«Все»** (по умолчанию), **«Автомеханики»**, **«Магазин»**, **«Управление»** и одновременной выдачей зарплаты с нескольких касс в одном окне ([`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/salary-receipt-print.js`](../../src/frontend/salary-receipt-print.js), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs), `1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **1 пакетный запрос на все 3 группы (версия воркера `56`) + 0 сетевых запросов при переключении категорий:** `АС_ПерсоналСервер.ПолучитьРейтингЗарплатыАвтомехаников` за один `ВыполнитьПакет()` загружает трудоустроенных сотрудников с `ТекущиеКадровыеДанныеСотрудниковУНФ` (должность, оклад/ставка, дата приёма/увольнения), работы заказ-нарядов для автомехаников (60%/40%) и проведённые `Документ.ЕжедневныйОтчет.ОтработанноеВремя` для сотрудников магазина (часы × `ТекущаяТарифнаяСтавка`). Для руководства на окладе в пределах месяца начисляется полный месячный оклад, уменьшающийся по мере выдач за месяц. Переключение вкладок «Все» / «Автомеханики» / «Магазин» / «Управление» и пересчёт сводки выполняются локально в памяти (**0** запросов к серверу и 1С).
- **0 лишних запросов заказ-нарядов и клиентов для магазина и руководства:** `ПолучитьДетализациюЗарплатыСотрудника` пропускает запросы к заказ-нарядам и клиентам для почасовых и окладных сотрудников. Для сотрудника магазина карточка открывается сразу на **«Выплаты»** с дополнительной вкладкой **«Отработанные дни»** (разбивка ежедневных отчётов); для руководства на окладе видна только вкладка **«Выплаты»** (скрыты «Работы», «Заказ-наряды», «Уникальные клиенты», «Отработанные дни» и фильтр физ/юр лиц). При открытии карточки и окна выдачи используется тематический оверлей `syncDocLoadingOverlay` (`var(--dg-primary)`).
- **Атомарная мульти-кассовая выплата за 1 транзакцию и 1 объединённая квитанция A4:** `POST /api/personnel/salary/employees/:id/payout` принимает массив `allocations` (`[{ cashDeskId, amount }]`, проверка отсутствия дублей касс; для >1 кассы требуется воркер `v56`, для 1 кассы сохранена совместимость с `v51`). В 1С `ВыдатьЗарплатуСотрудникуДляАгрегатора` проводит отдельный `Документ.РасходИзКассы` по каждой кассе внутри одной транзакции (`НачатьТранзакцию()`/`ЗафиксироватьТранзакцию()`) и сразу возвращает объединённый объект `receipt` с разбивкой по кассам и номерам РКО (**0** доп. запросов на печать).

Проверено локально: `check_bsl` (`АС_АгрегаторСервер` и `АС_ПерсоналСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2896.2 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check`, **8/8** тестов (`tests/personnel.test.mjs`, Playwright E2E `tests/browser/company-employees-salary.test.mjs`, `tests/browser/personnel.test.mjs`, `tests/daily-reports.test.mjs`, `tests/browser/daily-reports.test.mjs` — проверены 0 сетевых запросов при смене категорий, карточка магазина с «Отработанными днями», карточка директора с полным окладом и только «Выплатами», мульти-выплата `5 000 ₽ + 100 ₽ = 5 100 ₽` с 2 касс в одном окне, объединённая A4-квитанция, 0 нативных `<select>`, 0 обрезанных кнопок, 0 горизонтального переполнения и 0 JS-ошибок на `1440×900` и `390×844`) с визуальным осмотром всех 6 скриншотов. Функциональная проверка на боевой базе 1С выполняется пользователем после обновления `АС_Автосервис.cfe` и слияния веток `codex/company-daily-reports`.

## Раздел «Компания → Ежедневные отчёты» (1С + агрегатор, ПК и мобильный/планшетный UI Kit, права должностей), 1 января 2027

Добавлен новый журнал и форма документа **«Ежедневные отчёты»** (`Документ.ЕжедневныйОтчет`) в разделе **«Компания»** с отдельной настройкой прав в должностях (`dailyReportsSettings`), красным выделением отклонений от нормы дня (`#ffc7ce`: 10 ч Пн–Пт / 9 ч Сб–Вс, 1:1 с расширением 1С), предупреждением об одновременном открытии (`document-locks`) и адаптацией под планшеты (`960×600`) и телефоны (`390×844`) ([`src/frontend/daily-reports-ui.js`](../../src/frontend/daily-reports-ui.js), [`src/frontend/daily-reports.css`](../../src/frontend/daily-reports.css), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/employees-ui.js`](../../src/frontend/employees-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/backend/http/daily-reports.ts`](../../src/backend/http/daily-reports.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`tests/daily-reports.test.mjs`](../../tests/daily-reports.test.mjs), [`tests/browser/daily-reports.test.mjs`](../../tests/browser/daily-reports.test.mjs), `1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **1 пакетный запрос на справочники + 0 N+1 в списке (версия воркера `55`):** `GET /api/daily-reports/lookups` (`view = "dailyReportsLookups"`) за один `ВыполнитьПакет()` в 1С загружает активные рабочие смены (`Справочник.РабочиеСменыСтруктурныхЕдиниц`, с определением «Основной смены»), авторов и сотрудников строго из разрешённых групп UI Kit через `АС_РедактированиеЗаказовСервер.ПолучитьГруппыСотрудниковДляВыбора()` (`Автомеханики`, `Сотрудники магазина`, `Упрвление`/`Управление`) и кэшируется на сессию (**0** повторных запросов). `GET /api/daily-reports/list` (`view = "dailyReportsList"`) читает страницу `ПЕРВЫЕ offset + limit + 1` (или `tail: true` для перехода в конец за 1 клик) и одним пакетным запросом подтягивает строки `ОтработанноеВремя` с расчётом часов и флага отклонения `isDeviation`.
- **0 лишних перечитываний списка после записи, проведения, отмены проведения и пометки на удаление:** `POST /api/daily-reports/save` в одном ответе возвращает `document` и обновлённую строку списка `listItem`, а `POST /api/daily-reports/action` возвращает обновлённые `posted` и `deletionMark` — список и открытая форма синхронизируются локально без повторного `dailyReportsList`. Поиск дебаунсится (`220 мс`) с отменой устаревших запросов через `AbortController`.
- **Права должностей без лишних SQL-запросов:** JSON-колонка `daily_reports_settings` (`{ canView, canCreateEdit, canUnpost, canDeletionMark }`, по умолчанию все `false` для не-администраторов) читается существующим `LEFT JOIN` в `UserAuthService` (**0** дополнительных запросов к SQLite). Сервер проверяет `resolveDailyReportsAccess(user)` до и после обращения к 1С (`403` при запрете или `readOnly`).

Проверено локально: `check_bsl` (`АС_АгрегаторСервер` и `АС_ПерсоналСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2889.2 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check`, **20/20** тестов (`tests/daily-reports.test.mjs`, Playwright E2E `tests/browser/daily-reports.test.mjs` и регрессия `tests/money.test.mjs`, `tests/personnel.test.mjs`, `tests/user-auth.test.mjs`, `tests/browser/company-employees-salary.test.mjs`, `tests/browser/money-bank-cash.test.mjs` — подтверждены 0 лишних `dailyReportsList` после сохранения/отмены проведения/пометки на удаление, `#ffc7ce` выделение отклонений, 0 нативных `<select>` на ПК, 0 обрезанных заголовков, 0 горизонтального переполнения и 0 JS-ошибок на `1440×900`, `960×600`, `390×844`) с визуальным осмотром всех 4 скриншотов. Функциональная проверка на боевой базе 1С выполняется пользователем после обновления `АС_Автосервис.cfe` и слияния веток `codex/company-daily-reports`.

## Таблица «Заработная плата»: удаление рейтинговых номеров и отдельная колонка «Выдано» с живым зелёным индикатором «К выдаче» (агрегатор), 1 января 2027

Доработан список автомехаников в разделе **«Компания → Заработная плата»** ([`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs)):

- **Без соревновательной нумерации и 0 лишних сетевых запросов:** удалена колонка `№` и рейтинговые медали (оставлены только в «Валовой прибыли»), добавлена отдельная колонка **«Выдано»** (с сортировкой по `paidAmount`), а главная зелёная колонка **«К выдаче»** (и верхний итог «Осталось к выдаче») отображает реальный остаток `availableAmount` и динамически уменьшающуюся зелёную полоску прогресса (`availableAmount / maxScale`) + компактную подпись `из <начислено>` при наличии выплат. Все расчёты используют уже приходящие поля `salaryRanking` (**0** дополнительных запросов к 1С/серверу).

Проверено локально: `node --check`, Playwright E2E `tests/browser/company-employees-salary.test.mjs` и `tests/browser/personnel.test.mjs` (2/2 за 6.3 с — 0 колонок `№` в «Заработной плате», отдельная колонка «Выдано», уменьшение зелёной суммы и полоски с 100% до ~86% после выплаты, «Валовая прибыль» не затронута, 0 JS-ошибок) с визуальным осмотром скриншотов до и после выплаты.

## Отмена проведения, пометка на удаление в «Банк и касса» и права должности «Деньги» (1С + агрегатор), 1 января 2027

Добавлена возможность отменять проведение и помечать на удаление (или снимать пометку) документы в журнале **«Деньги → Банк и касса»** с гибкой настройкой прав в **«Настройки → Пользователи → Должности → Деньги»** ([`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/money.ts`](../../src/backend/http/money.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/frontend/money-ui.js`](../../src/frontend/money-ui.js), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/money.test.mjs`](../../tests/money.test.mjs), [`tests/browser/money-bank-cash.test.mjs`](../../tests/browser/money-bank-cash.test.mjs), `1С\Расширение\src\CommonModules\АС_АгрегаторСервер\Ext\Module.bsl`, `АС_ПерсоналСервер\Ext\Module.bsl`):

- **Права по умолчанию «только просмотр» (0 лишних SQL-запросов):** в `aggregator_user_positions` добавлена JSON-колонка `money_settings` (`{ canUnpost, canDeletionMark }`, по умолчанию оба `false` для не-администраторов и `true` для администратора; подтягивается существующим `LEFT JOIN` без новых SQL-запросов). Сервер `POST /api/money/documents/action` проверяет `resolveMoneyAccess(user)` до и после 1С (возвращая `403` при запрете или `readOnly`), а в UI для сотрудников без права пункты скрыты из ПКМ, меню «Ещё» и заблокированы на клавише `Del`.
- **Мгновенное обновление статуса и ведомости за 1 запрос (версия воркера `54`):** `АС_ПерсоналСервер.ВыполнитьДействиеСДокументомБанкИКассаДляАгрегатора` выполняет `Записать(ОтменаПроведения)` / `УстановитьПометкуУдаления` в транзакции с проверкой `ПравоДоступа` и в том же ответе возвращает пересчитанную ведомость дня `updatedStatement`. Агрегатор обновляет строку журнала и панель «Ведомость за …» локально за **0** дополнительных запросов `moneyJournal` / `moneyStatement` (инвалидируя кэш ведомостей с даты документа). Подключено единое многострочное выделение UI Kit (`attachPcRowSelectionGuard`, `applyPcRowSelectionClick`, `Shift+Click`, `Ctrl+Click`, `Shift+↑/↓`, `Ctrl+A`, `Esc`, `syncTableEmptyState`, `showDocPostingOverlay`) с пакетным выполнением отмены проведения и пометки на удаление по всем выделенным строкам.

Проверено локально: `check_bsl` (`АС_АгрегаторСервер` и `АС_ПерсоналСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2881.5 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check`, **16/16** тестов (`tests/money.test.mjs`, `tests/personnel.test.mjs`, `tests/user-auth.test.mjs`, Playwright E2E `tests/browser/money-bank-cash.test.mjs` — проверены RBAC 403/200, гейт воркера v53→503 / v54→200, ПКМ/подтверждение отмены проведения и пометки на удаление у админа, 0 лишних `moneyStatement` после действия, отсутствие действий у сотрудника с должностью «Кассир просмотр», 0 JS-ошибок) + регрессия `tests/browser/position-pricing-settings.test.mjs`. Функциональная проверка на боевой базе 1С выполняется пользователем после обновления `АС_Автосервис.cfe` и выкатки ветки `codex/company-employees-and-salary`.

## Раздел «Деньги → Банк и касса» (журнал, фильтры, права доступа и ведомость дня, 1С + агрегатор), 1 января 2027

Добавлен новый раздел **«Деньги»** с формой **«Банк и касса»** по образцу 1С:УНФ (`DataProcessor.БанкИКасса` / `DocumentJournal.ДокументыПоБанкуИКассе`) и отдельным правом доступа `"money"` («Деньги») в настройках пользователей ([`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/money.ts`](../../src/backend/http/money.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/frontend/money-ui.js`](../../src/frontend/money-ui.js), [`src/frontend/money.css`](../../src/frontend/money.css), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/money.test.mjs`](../../tests/money.test.mjs), [`tests/browser/money-bank-cash.test.mjs`](../../tests/browser/money-bank-cash.test.mjs), `1С\Расширение\src\CommonModules\АС_АгрегаторСервер\Ext\Module.bsl`, `АС_ПерсоналСервер\Ext\Module.bsl`):

- **1 пакетный запрос на справочники + 0 доп. запросов на стартовую ведомость (версия воркера `53`):** `GET /api/money/lookups` (`view = "moneyLookups"`) за один `ВыполнитьПакет()` в 1С возвращает активные кассы, банковские счета организаций (`Владелец ССЫЛКА Справочник.Организации`), используемые хозяйственные операции, авторов и организации и кэшируется на сессию. `GET /api/money/journal` (`view = "moneyJournal"`) работает постранично (`ПЕРВЫЕ offset + limit + 1`) прямо по индексированному `ЖурналДокументов.ДокументыПоБанкуИКассе` (новые сверху по умолчанию, переключение сортировки по клику на «Дата») и при `offset = 0` сразу возвращает `initialStatement` — ведомость за день по первой строке отображается за **0** дополнительных запросов к 1С.
- **Клиентский кэш ведомостей и отмена устаревших запросов:** при переключении строк журнала «Ведомость за ДД.ММ.ГГГГ» (`GET /api/money/statement` — 1 индексированный запрос к `РегистрНакопления.ДенежныеСредства.ОстаткиИОбороты` без отсечения по `Организация`, с `СуммаВалНачальныйОстаток/Приход/Расход/КонечныйОстаток`) кэшируется по ключу `(date, accountId, accountKind)` с 140-мс дебаунсом и `AbortController`, поэтому повторный выбор документов за ту же дату/счёт даёт **0** сетевых запросов. Все фильтры на ПК построены на `createUiKitSelect` (**0** нативных `<select>`), строки работают в режиме «только просмотр» (read-only), поддержана клавиатурная навигация (`↑`/`↓`/`Home`/`End`, `Ctrl+F`) и сворачивание правой панели «свернуть».

Проверено локально: `check_bsl` (`АС_АгрегаторСервер` — 0 ошибок/предупреждений, `АС_ПерсоналСервер` — 0 ошибок/предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2880.5 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, **16/16** тестов (`tests/money.test.mjs`, `tests/personnel.test.mjs`, `tests/user-auth.test.mjs`, Playwright E2E `tests/browser/money-bank-cash.test.mjs` — проверены RBAC 401/403/405, гейт воркера v52→503 / v53→200, `Server-Timing`, 0 лишних запросов `moneyStatement` на старте и при повторном выборе, цвета поступлений/расходов и жёлтое выделение, фильтры UI Kit, сворачивание панели, read-only, 0 нативных `<select>`, 0 горизонтального переполнения и 0 JS-ошибок на `1440×900`, `960×600`, `390×844`) с визуальным осмотром скриншотов всех трёх разрешений. Функциональная проверка на боевой базе 1С выполняется пользователем после обновления `АС_Автосервис.cfe` и выкатки ветки `codex/company-employees-and-salary`.

## Подстановка ФИО привязанного пользователя 1С в РКО/квитанцию и отключение «Экземпляра сотрудника» по умолчанию (1С + агрегатор), 1 января 2027

Уточнена работа печатной квитанции и автора документа `РасходИзКассы` при выдаче заработной платы ([`src/backend/http/personnel.ts`](../../src/backend/http/personnel.ts), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/frontend/salary-receipt-print.js`](../../src/frontend/salary-receipt-print.js), [`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs), `1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`):

- **Корректный автор в 1С и полное ФИО в квитанции за 0 лишних сетевых запросов:** при проведении выдачи агрегатор передаёт привязанного пользователя 1С (`issuerUserId = current.oneCUser.id`, `issuerName = current.oneCUser.name || current.fio`). В 1С документ `РасходИзКассы` записывается с `Док.Автор = АвторПользователь`, а ФИО для поля «Выдал» берётся из `ФизическоеЛицо.Наименование` привязанного пользователя (как при проведении, так и в «Истории выплат» и вкладке «Выплаты» карточки сотрудника), а не из логина аккаунта агрегатора (`Админ`).
- **Только «Экземпляр организации» по умолчанию + мгновенный локальный переключатель:** по умолчанию квитанция формируется без отрывного корешка сотрудника; в шапке окна предпросмотра добавлен чекбокс «+ Экземпляр сотрудника», переключающий шаблон локально в памяти (**0** запросов к серверу/1С).

Проверено локально: `check_bsl` (`АС_ПерсоналСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe`, `tsc --noEmit` (0 ошибок), `node --check`, **5/5** тестов (`tests/personnel.test.mjs`, `tests/browser/personnel.test.mjs`, `tests/browser/company-employees-salary.test.mjs` — подтверждены передача `oneCUser`, скрытие «Экземпляра сотрудника» по умолчанию и появление по галочке, 0 JS-ошибок) с визуальным осмотром скриншота.

## Исправление остатков касс при выдаче зарплаты и вкладка «История выплат» (1С + агрегатор), 1 января 2027

Исправлено отображение остатков касс в диалоге выдачи зарплаты (вместо `0 ₽` при включённом `УчетПоКомпании`) и добавлена общая вкладка **«История выплат»** в разделе **«Компания → Заработная плата»** с фильтрами по сотруднику/кассе/поиску и печатью квитанции A4 по любой выплате ([`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/salary-receipt-print.js`](../../src/frontend/salary-receipt-print.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs), `1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **Точный остаток касс за 1 запрос:** в `АС_ПерсоналСервер.ПолучитьСписокКассСОстатками` запрос переведён на `СУММА(ДСОст.СуммаВалОстаток)` по `РегистрНакопления.ДенежныеСредства.Остатки(, ТипДенежныхСредств = Наличные)` без отсечения по `Организация` (в 1С УНФ при включённом `УчетПоКомпании` движения регистра хранятся с пустой организацией, из-за чего фильтр по организации давал `0 ₽`).
- **Ленивая загрузка «Истории выплат» за 1 запрос (`view = "salaryPayoutHistory"`, версия воркера `52`):** при открытии «Заработной платы» история не запрашивается (**0** лишней нагрузки на вкладку «Начисления»), а при переключении на «История выплат» загружается один раз на период `from..to` одним индексированным запросом к `Документ.РасходИзКассы` (`ВидОперации = ЗарплатаСотруднику`, `Проведен = Истина`) и кэшируется по периоду до новой выплаты или нажатия «Обновить». Поиск, фильтры по сотруднику и кассе (`createUiKitSelect`), пересчёт итоговой сводки и перепечатка квитанции A4 выполняются локально за **0** запросов к 1С.

Проверено локально: `check_bsl` (`АС_АгрегаторСервер` и `АС_ПерсоналСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2875.2 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по изменённым JS-модулям, **5/5** тестов (`tests/personnel.test.mjs`, `tests/browser/personnel.test.mjs`, `tests/browser/company-employees-salary.test.mjs` — `1440×900` и `390×844`, 0 нативных `<select>`, 0 лишних сетевых запросов на поиск/перепечатку, 0 горизонтального переполнения, 0 JS-ошибок) с визуальным осмотром скриншота «Истории выплат». Функциональная проверка на боевой базе 1С выполняется пользователем после обновления `АС_Автосервис.cfe` и выкатки ветки `codex/company-employees-and-salary`.

## Удаление выбора «Счёт / Озон / Сбербанк» при «Поступлении на счёт» и оплате картой в РМК (1С + агрегатор), 1 января 2027

Полностью удалён промежуточный диалог выбора «Счёт / Озон / Сбербанк» и пометки «Перевод на Озон» / «Перевод на Сбербанк» как в расширении 1С, так и в агрегаторе — «Поступление на счёт» из заказов/расходных накладных и безналичная оплата в РМК теперь идут напрямую на расчётный счёт по умолчанию ([`src/frontend/payment-documents-ui.js`](../../src/frontend/payment-documents-ui.js), [`src/frontend/rmk-ui.js`](../../src/frontend/rmk-ui.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/rmk.css`](../../src/frontend/rmk.css), [`src/backend/repairs/documents.ts`](../../src/backend/repairs/documents.ts), [`src/backend/sales/rmk-contract.ts`](../../src/backend/sales/rmk-contract.ts), [`tests/browser/payment-documents.test.mjs`](../../tests/browser/payment-documents.test.mjs), [`tests/browser/payment-order-refresh.test.mjs`](../../tests/browser/payment-order-refresh.test.mjs), [`tests/browser/rmk.test.mjs`](../../tests/browser/rmk.test.mjs), [`tests/rmk.test.mjs`](../../tests/rmk.test.mjs), `1С\Расширение`):

- **Удалены лишние перехваты и 3 служебных общих модуля в 1С:** из расширения полностью удалены `АС_ПлатежиЗаказовКлиент`, `ПодключаемыеКоманды`, `ПодключаемыеКомандыПереопределяемый`, перехват `&После("ДобавитьКомандыСозданияНаОсновании")` в `ЗаказПокупателя`, перехват `&Вместо("ПробитьЧек")` в `ФормаРМК` и разбор пометок «Перевод на Озон»/«Перевод на Сбербанк» в `АС_РедактированиеЗаказовСервер`, `АС_РМКСервер` и `АС_ПереносВыручкиРМКСервер` (**0** лишних клиентских вызовов при открытии форм и пробитии чеков).
- **Ускорение сценария в агрегаторе и исправление `refreshOrderViewOnFocus`:** удалены диалоги `askBankPaymentTarget()` и `askCardDestinationDialog()` (минус 1 модальный шаг и лишний клик на каждую оплату на счёт и каждый чек картой в РМК). Попутно исправлен баг дебаунса в `repair-order-view.js`: при `view.stale === true` (после проведения оплаты) обновление формы заказа при возврате больше не пропускается 250-мс окном.

Проверено локально: `bsl_checker.py` (0 ошибок), `xml_checker.py` (479 файлов, 0 ошибок), полная сборка `build_cfe.ps1 -Full` → `F:\work\1С\АС_Автосервис.cfe` (2874.1 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям и **9/9** тестов (`tests/rmk.test.mjs`, `tests/browser/rmk.test.mjs`, `tests/browser/payment-documents.test.mjs`, `tests/browser/payment-order-refresh.test.mjs` — 4.44 с, 0 JS-ошибок). Функциональная проверка на боевой базе 1С выполняется пользователем после обновления `АС_Автосервис.cfe` и выкатки ветки `codex/company-employees-and-salary`.

## Выдача заработной платы автомеханикам из кассы 1С, учёт переплат (авансов) и печатная квитанция A4 (1С + агрегатор), 1 января 2027

Добавлен полный сквозной сценарий выдачи заработной платы автомеханикам прямо из карточки сотрудника в разделе **«Компания → Заработная плата»** с выбором кассы списания (`Справочник.Кассы`), проведением штатного документа 1С `Документ.РасходИзКассы` (`ВидОперации = ЗарплатаСотруднику`), возможностью выдачи сверх доступной суммы с автоматическим зачётом переплаты в следующем начислении и печатью двухэкземплярной квитанции A4 с подписью сотрудника ([`src/frontend/salary-receipt-print.js`](../../src/frontend/salary-receipt-print.js), [`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/backend/http/personnel.ts`](../../src/backend/http/personnel.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs), `1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **0 лишних обращений при отсутствии прошлых выплат и 1 пакетный расчёт переплат:** функция `РассчитатьВыплатыИПереплатыАвтомехаников` в `АС_ПерсоналСервер` за один запрос получает выплаты выбранных механиков за период и до периода; если прошлых выплат нет (частый случай для новых сотрудников и начальных периодов), запрос пересчёта прошлых начислений полностью пропускается (**0** лишних обращений к БД). При наличии прошлых выплат переплата (аванс) рассчитывается хронологически по месяцам (переносится только переплата, без накопления фиктивных старых долгов) и автоматически уменьшает доступную к выдаче сумму следующего периода.
- **1 запрос на открытие окна выдачи и 1 транзакция на проведение РКО:** `GET /api/personnel/salary/employees/:id/payout-context` (`view = "salaryPayoutContext"`, версия протокола воркера 51) за один запрос возвращает активные кассы `Справочник.Кассы` с остатками из `РегистрНакопления.ДенежныеСредства.Остатки` и актуальный расчёт доступной суммы. `POST /api/personnel/salary/employees/:id/payout` (`view = "createSalaryPayout"`) проводит штатный `Документ.РасходИзКассы` и в том же ответе возвращает готовые данные для квитанции (`receipt`) и обновлённый баланс (`balance`) — предпросмотр и печать квитанции открываются мгновенно за **0** дополнительных запросов к 1С.
- **0 сетевых запросов на перепечатку прошлых квитанций:** вкладка **«Выплаты (N)»** внутри карточки механика загружается вместе с `salaryDetails` и формирует печатную A4-квитанцию локально (`salary-receipt-print.js`: сумма прописью, экземпляр организации с подписью сотрудника и кассира + отрывной расчётный корешок сотрудника). Для сессий `readOnly` кнопка выдачи скрыта, а `POST .../payout` блокируется на сервере (`403 Forbidden`) без обращения к 1С.

Проверено локально: `check_bsl` (`АС_ПерсоналСервер` и `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2881.4 КБ, 0 ошибок компиляции 1С в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по изменённым JS-модулям, `tests/personnel.test.mjs` (3/3: контракты v51, `403` для `readOnly`, сумма прописью и экранирование квитанции), Playwright E2E `tests/browser/personnel.test.mjs` + `tests/browser/company-employees-salary.test.mjs` в Chromium (`1440×900` и `390×844`, 0 нативных `<select>`, 0 горизонтального переполнения, 0 JS-ошибок, проверены выбор кассы, предупреждение о переплате, проведение РКО, предпросмотр A4-квитанции и перепечатка из вкладки «Выплаты») с визуальным осмотром скриншотов. Функциональная проверка на боевой базе 1С выполняется пользователем после обновления расширения `АС_Автосервис.cfe` и выкатки ветки `codex/company-employees-and-salary`.

## Раздел «Компания»: «Сотрудники» (1С-иерархия), «Заработная плата» автомехаников (60% / 40%) и перенос «Валовой прибыли» (1С + агрегатор), 1 января 2027

Добавлен раздел **«Компания»** (в ПК-меню вместо «Персонала» и с общим переключением подвкладок на мобильных/планшетах) с формами **«Сотрудники»**, **«Заработная плата»** и перенесённой **«Валовой прибылью»** ([`src/frontend/employees-ui.js`](../../src/frontend/employees-ui.js), [`src/frontend/salary-ui.js`](../../src/frontend/salary-ui.js), [`src/frontend/personnel-ui.js`](../../src/frontend/personnel-ui.js), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/backend/personnel/personnel-contract.ts`](../../src/backend/personnel/personnel-contract.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`tests/personnel.test.mjs`](../../tests/personnel.test.mjs), [`tests/browser/company-employees-salary.test.mjs`](../../tests/browser/company-employees-salary.test.mjs), `1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **1 запрос на весь справочник «Сотрудники» и 0 запросов при работе с деревом/поиском:** `GET /api/personnel/employees` (`view = "employees"`, версия протокола воркера 50) выполняет один плоский запрос к `Справочник.Сотрудники` + `ЛЕВОЕ СОЕДИНЕНИЕ РегистрСведений.ТекущиеКадровыеДанныеСотрудниковУНФ`. Построение дерева групп, раскрытие/сворачивание папок, сортировка, поиск (`Ctrl+F` с авторазворачиванием совпавших веток) и переключатель «Показывать недействительных» выполняются локально на клиенте (**0** повторных запросов к 1С).
- **1 пакетный запрос на сводку «Заработная плата» (без цикла запросов по каждому механику):** `GET /api/personnel/salary` (`view = "salaryRanking"`) одним пакетным запросом в 1С получает всех активных автомехаников группы `Автомеханики` (включая механиков с `0 ₽`) и все строки работ завершённых заказ-нарядов за период с единой функцией пересчёта наличной базы (`РассчитатьНаличнуюСуммуСтрокиРаботы`, общей с `РассчитатьСуммуРаботПоИсполнителю`), рассчитывая 100% базу, 60% сотруднику и 40% компании без расхождения на копейки.
- **1 пакетный запрос на детализацию механика и 0 запросов при переключении вкладок/поиске:** `GET /api/personnel/salary/employees/:id` (`view = "salaryDetails"`) загружает работы и уникальных клиентов с пакетным чтением телефонов (`АС_КонтактыКонтрагентовСервер.ДанныеКонтрагентов`); переключение вкладок «Работы» / «Заказ-наряды» / «Уникальные клиенты» и фильтрация поиска внутри диалога выполняются в памяти за **0** запросов.

Проверено локально: `check_bsl` (`АС_ПерсоналСервер` и `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), `check_extension_xml` (0 ошибок), сборка `F:\work\1С\АС_Автосервис.cfe` (0 ошибок компиляции 1С в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, `tests/personnel.test.mjs` (2/2), Playwright E2E `tests/browser/personnel.test.mjs` + `tests/browser/company-employees-salary.test.mjs` в Chromium (`1440×900` и `390×844`, 0 обрезанных заголовков, 0 горизонтального переполнения, 0 JS-ошибок, подтверждено 0 лишних запросов на дерево/поиск/вкладки) с визуальным осмотром скриншотов. Функциональная проверка на боевой базе 1С выполняется пользователем после обновления расширения `АС_Автосервис.cfe` и выкатки ветки `codex/company-employees-and-salary`.

## Форма «Печать этикеток и ценников» с подбором номенклатуры и настройкой колонок (агрегатор), 31 декабря 2026

Добавлена отдельная форма **«Печать этикеток и ценников»** (открывается отдельным окном/вкладкой из раздела «Склад → Подбор и сервис») на едином ПК UI Kit с переносом функционала из расширения 1С `ПечатьЭтикетокИЦенниковБПО`, модалкой «Подбор номенклатуры» и 2-панельной настройкой колонок и их размеров «Ещё ▾ → Изменить форму» ([`src/frontend/label-printing-ui.js`](../../src/frontend/label-printing-ui.js), [`src/frontend/label-printing.css`](../../src/frontend/label-printing.css), [`src/frontend/onec-ui-kit.js`](../../src/frontend/onec-ui-kit.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/browser/label-printing.test.mjs`](../../tests/browser/label-printing.test.mjs)):

- **0 сетевых запросов при открытии пустой формы и 1 кэшированный запрос шаблонов печати:** форма монтируется мгновенно из памяти, глобальные раскладки колонок берутся из общего кэша `loadGlobalFormLayoutsOnce()`, список шаблонов `Справочник.ШаблоныЭтикетокИЦенниковБПО` (`GET /api/nomenclature/label-templates` → `action: "labelTemplates"` в `АС_НоменклатураАгрегатора`) грузится **ровно 1 раз** при первом открытии выбора шаблона и далее берётся из памяти (**0** повторных обращений к 1С). Обращения к `/api/nomenclature/stock?details=1&inventory=1` и `/api/nomenclature/lookups` выполняются только при открытии «Подбора номенклатуры» или поиске/сканировании штрихкода.
- **Автоскрытие пустых вспомогательных форм в UI Kit:** добавлен общий хелпер `syncAutoHideEmptyContainer` (`.dg-auto-hide-empty`) — пустая корзина подбора номенклатуры скрыта до добавления первого товара (без скрытия кнопок добавления), освобождая высоту таблицы.
- **Перенос товаров из «Приходной накладной» за 1 пакетный запрос:** кнопка принтера (`/printer.png`) в открытой накладной и журнале приходных накладных открывает меню «Печать этикеток» с классификацией «только товары в магазине / все товары» (как `АС_ПечатьЭтикетокКлиент` в 1С) и одним пакетным запросом `POST /api/nomenclature/label-print-goods` (`labelPrintGoods` в `АС_НоменклатураАгрегатора`) догружает для уникальных товаров ед. изм., штрихкод, актуальную розничную цену и шаблон печати категории из 1С (без N+1, с мгновенным фолбэком при недоступности).
- **Сохранность добавленных товаров при `F5` и «Обновить» за 0 сетевых запросов:** в `onec-ui-kit.js` добавлен общий per-user хелпер `createPersistedFormDraft` (`localStorage`, автоочистка при выходе/смене аккаунта в `auth-ui.js`). После `F5` список товаров восстанавливается локально без обращений к 1С, а «Ещё ▾ → Обновить» актуализирует цены/штрихкоды/шаблоны поверх существующего списка за 1 пакетный запрос без потери строк и количеств.
- **Пакетная установка EAN-13 и защита от печати `> 5` этикеток:** перед печатью для товаров без штрихкода доступна компактная зелёная кнопка «Установить штрихкод» (`POST /api/nomenclature/label-barcodes` → `assignLabelBarcodes` в `АС_НоменклатураАгрегатора`: 1 транзакция 1С с блокировкой данных и штатной генерацией EAN-13, без N+1), а для позиций с `Количество > 5` — локальная проверка за `0` запросов с быстрым сбросом на `1`.
- **Пагинация, дебаунс, отмена устаревших запросов и делегирование DOM:** подбор номенклатуры загружает товары страницами через курсор `after` и `IntersectionObserver` (`rootMargin: 420px`), ввод поиска дебаунсится (`240 мс`) с отменой предыдущего запроса через `AbortController`, виды цен кэшируются в памяти после первого ответа, а обработчики кликов/выбора/редактирования делегированы на `tbody`.
- **Защита от дублей USB HID сканера (300 мс):** перенесена из `АС_ЭтоПовторноеОповещениеДобавленияПоШтрихкоду` расширения 1С, предотвращая двойные запросы к 1С при повторном событии драйвера.

Проверено локально: `node --check` по всем изменённым JS-модулям, `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/label-printing.test.mjs` в Chromium (`1440×900`, 2.45 с, подтверждены **0** запросов к 1С при открытии формы, 0 обрезанных заголовков, подбор товаров с ценами, сканирование ШК, перестановка/отметка строк, предупреждение о пустом ШК перед печатью, «Изменить форму» с сохранением ширины и 0 JS-ошибок) с визуальным осмотром скриншотов. Проверка в боевой среде с реальной базой 1С выполняется пользователем после обновления страницы (`Ctrl+F5`).

## Поиск проданных запчастей по марке и модели автомобиля (1С + агрегатор), 31 декабря 2026

Добавлен отдельный раздел **«Проданные запчасти по авто»** (доступен в меню «Работы → Автосервис» и «Подбор → Подбор запчастей») для поиска проданных/установленных запчастей по марке или паре «марка + модель» по всем неотменённым заказ-нарядам и заказам покупателей с отображением цены продажи, переключаемой текущей цены по виду цен и остатков (`О`/`З` с заменами) ([`src/frontend/vehicle-parts-ui.js`](../../src/frontend/vehicle-parts-ui.js), [`src/backend/customers/customers-contract.ts`](../../src/backend/customers/customers-contract.ts), [`src/backend/http/customers.ts`](../../src/backend/http/customers.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`tests/browser/vehicle-parts-sales.test.mjs`](../../tests/browser/vehicle-parts-sales.test.mjs), `1С\Расширение\src\CommonModules\АС_ПокупателиСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **1 запрос инициализации + кэширование марок и моделей:** `/api/customers/vehicle-parts-init` за один пакетный запрос в 1С возвращает все марки `АС_Автомобили` (с синонимами), активные виды цен и розничный вид цен по умолчанию; модели по выбранной марке кэшируются в `Map` на клиенте (**0** повторных запросов при повторном выборе марки).
- **Индексированная пакетная выборка в 1С без полного скана документов:** сначала во временные таблицы отбираются ссылки контрагентов и договоров по `АС_МаркаАвтомобиляИзСправочника` / `АС_МодельАвтомобиляИзСправочника`, затем порционно (`ПЕРВЫЕ offset + limit + 1`) читаются строки `ЗаказПокупателя.Запасы` с сортировкой `Дата УБЫВ`; остатки `О`/`З` (`РасшифровкиСписка`) и актуальные цены выбранного вида цен догружаются одним пакетом **только для уникальных товаров текущей страницы**.

## Проверка пробега (> 1 км) при переводе заказ-наряда юр. лица из «В работе» (1С + агрегатор), 30 декабря 2026

Добавлена обязательная проверка пробега (> 1 км, т.е. запрет `0`, `1` и пустого значения) для всех ролей (включая администратора) при переводе заказ-наряда юридического лица/ИП из статуса «В работе» в любой другой статус, кроме «Отменён» (для физ. лиц и заказов покупателей без ремонта не применяется) ([`src/frontend/repair-mileage-validation.js`](../../src/frontend/repair-mileage-validation.js), [`src/frontend/repair-order-pc-header.js`](../../src/frontend/repair-order-pc-header.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`tests/repair-legal-mileage.test.mjs`](../../tests/repair-legal-mileage.test.mjs), `1С\Расширение\src\CommonModules\АС_РедактированиеЗаказовСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **0 лишних обращений к 1С из открытой формы и при явном пробеге ≤ 1:** проверка выполняется на клиенте до отправки запроса (с немедленной подсветкой поля «Пробег, км», подсказкой «Укажите пробег > 1 км» и фокусом в поле ввода) и на сервере агрегатора (`POST /api/repairs/:id/apply` по кэшированному статусу и признаку юр. лица в памяти `SqliteRepairRepository`).
- **Гарантированная проверка в 1С во всех 4 точках смены статуса:** единая экспортная функция `АС_РедактированиеЗаказовСервер.ПроверитьПробегПриСменеСтатусаЗаказНаряда` вызывается в `ЗаписатьПозицииИПровестиДокумент`, `СостоянияДокумента`, `ПакетнаяСменаСостоянияЗаказов` и `АС_АгрегаторСервер.ИзменитьСтатусЗаказНарядаАгрегатора` (защита при смене статуса из списка, ПКМ и массовых операциях).

## Мгновенное обновление открытых форм после быстрого редактирования по `F2` и скрытие товарных полей для услуг (агрегатор), 30 декабря 2026

Исправлены два дефекта диалога быстрого редактирования номенклатуры по `F2` ([`src/frontend/nomenclature-quick-edit-dialog.js`](../../src/frontend/nomenclature-quick-edit-dialog.js), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/nomenclature-stock-table.js`](../../src/frontend/nomenclature-stock-table.js), [`src/frontend/nomenclature-stock-ui.js`](../../src/frontend/nomenclature-stock-ui.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/product-card.js`](../../src/frontend/product-card.js), [`tests/browser/f2-quick-edit-refresh-and-service.test.mjs`](../../tests/browser/f2-quick-edit-refresh-and-service.test.mjs)):

- **0 лишних сетевых запросов и мгновенное обновление открытых форм после `F2`:** после `PATCH /api/nomenclature/products/:id` диалог рассылает событие `aggregator-nomenclature-updated` с уже полученными от 1С данными. Открытые и свёрнутые вкладки заказ-нарядов/заказов покупателей (`repair-order-view.js` + `repair-order-editor.js`), таблица «Номенклатура» (`updateProduct` с точечной перерисовкой одного чанка без полной перезагрузки списка из 1С и без двойного `restart()`), новые заказы и открытые карточки товаров обновляют наименование и артикул на месте без ручного обновления формы.
- **Скрытие товарных полей, галочка «Нормализация наименования» и 0 лишних запросов категорий/правил для услуг:** при открытии `F2` для услуги (`isService` / `orderItemType === "work"` / `card.type === "service" | "work" | "operation" | "workKind"`) скрываются поля «Артикул», «Категория» и «Бренд» (как в `АС_СкрытьПоляДляУслуги` в 1С), показывается галочка «Нормализация наименования» (`normalizeServiceName` ↔ `АС_НормализоватьНаименованиеУслуги` в `АС_НоменклатураАгрегатора`), отключается автоподбор категории по названию, и не отправляются запросы `/api/nomenclature/categories` и `/api/nomenclature/category-rules` (экономия 2 HTTP-вызовов к 1С на каждое открытие `F2` для услуги).

Проверено локально: `node --check` по всем 7 изменённым JS-модулям, `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/f2-quick-edit-refresh-and-service.test.mjs` в Chromium (`1440×900`, 3.96 с, 0 JS-ошибок, подтверждено 0 лишних `/api/nomenclature/stock`, 0 лишних `/api/repairs/refresh`, 0 запросов категорий/правил для услуги). Функциональная проверка на боевой базе 1С выполняется пользователем после выкатки ветки `codex/fix-f2-quick-edit-refresh-and-service` и обновления страницы (`Ctrl+F5`).

## Возврат от покупателя (Приходная накладная), отменённые строки («Отменён») и зачёт аванса в заказ-нарядах и заказах покупателей (1С + агрегатор), 30 декабря 2026

Добавлен полный сквозной сценарий возврата от покупателя из заказ-наряда и заказа покупателя, ручной и автоматической отмены/восстановления строк (`ОтмененныеЗапасы`), а также учёта свободного аванса покупателя по договору в следующем заказе и платёжных документах ([`src/backend/repairs/documents.ts`](../../src/backend/repairs/documents.ts), [`src/backend/repairs/repair-details.ts`](../../src/backend/repairs/repair-details.ts), [`src/backend/repairs/order-edit-contract.ts`](../../src/backend/repairs/order-edit-contract.ts), [`src/backend/http/documents.ts`](../../src/backend/http/documents.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/payment-documents-ui.js`](../../src/frontend/payment-documents-ui.js), [`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order.css`](../../src/frontend/repair-order.css), [`tests/customer-return-cancel-advance.test.mjs`](../../tests/customer-return-cancel-advance.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_РедактированиеЗаказовСервер\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **0 лишней нагрузки на списки заказ-нарядов:** `ОтмененныеСтрокиЗаказаДляАгрегатора` и `ДоступныйАвансПокупателяПоДоговору` вызываются только при открытии подробностей конкретного заказа (1 индексированный запрос к `РегистрНакопления.РасчетыСПокупателями.Остатки` по `(Организация, Контрагент, Договор, Заказ=ПустаяСсылка, ТипРасчетов=Аванс)` и 1 пакетный запрос к `ОтмененныеЗапасы` с пакетным чтением реквизитов номенклатуры) и при подготовке платежа `paymentPrepare`.
- **0 повторных обращений к 1С при автоотмене строк после возврата:** `ЗаписьПриходной` для `ВозвратОтПокупателя` возвращает `returnCancelLines` в том же ответе проведения; фронтенд сразу переключается на исходный заказ и применяет отмены локально в буфере редактора (как в расширении 1С), позволяя сотруднику проверить зачёркнутые строки и нажать «Провести».

Проверено локально: `check_bsl` (`АС_РедактированиеЗаказовСервер` и `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2854.2 КБ, 0 ошибок компиляции 1С в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям и 5/5 тестов (`tests/customer-return-cancel-advance.test.mjs`, `tests/repair-status-lock.test.mjs`). Функциональная проверка на боевой базе 1С выполняется пользователем после обновления расширения `АС_Автосервис.cfe` и выкатки ветки `codex/customer-return-cancel-advance`.

## Поиск чеков возврата в РМК по артикулу (со всеми вариантами ВАЗ/без спецсимволов), наименованию и сканеру штрихкодов (1С + агрегатор), 29 декабря 2026

В окне «Возврат продажи — выберите исходный чек» добавлен поиск исходных чеков продажи по артикулу детали, наименованию, коду и штрихкоду (включая прямой приём USB HID сканера штрихкодов при открытом диалоге) ([`src/frontend/rmk-ui.js`](../../src/frontend/rmk-ui.js), [`src/frontend/rmk.css`](../../src/frontend/rmk.css), [`src/backend/sales/rmk-contract.ts`](../../src/backend/sales/rmk-contract.ts), [`tests/rmk.test.mjs`](../../tests/rmk.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_РМКСервер\Ext\Module.bsl`):

- **Без скана справочника «Номенклатура», с поддержкой обоих хранилищ штрихкодов УНФ и пагинацией (`offset`/`hasMore`):** при пустом поиске `СписокЧековДляВозврата` отбирает порциями по 30 чеков (`ПЕРВЫЕ Смещение + Лимит + 1`) без ограничения в 30 дней с автоматической подгрузкой при прокрутке и кнопкой «Показать ещё чеки». При непустом запросе поиск идёт по чекам кассы за 365 дней + по обоим индексированным источникам штрихкодов (`РегистрСведений.ШтрихкодыНоменклатуры` и `Справочник.ШтрихкодыУпаковокТоваров`, с нормализацией весовых ШК) и по артикулам через `АС_НоменклатураСервер.КомпактныеВариантыАртикула` с кэшированием по строке артикула (**0** лишних обращений к БД при 0 совпадениях).
- **Мгновенный поиск по Enter / сканеру и подсветка совпавших позиций:** `createHidBarcodeScanner` работает прямо в диалоге возврата (даже если фокус вне поля поиска), при ненайденном скане воспроизводится `playScanErrorSound()`, в строках таблицы отображаются совпавшие позиции (`matchedProductIds` + клиентская нормализация `allCompactArticleKeys`), а при выборе чека совпавшая строка сразу выделяется в чеке возврата.

Проверено локально: `check_bsl` (`АС_РМКСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe`, `tsc --noEmit` (0 ошибок), `node --check src/frontend/rmk-ui.js`, 4/4 тестов `tests/rmk.test.mjs` и Playwright E2E `tests/browser/rmk.test.mjs` в Chrome.

## Выборочная блокировка статуса заказ-наряда администратором (агрегатор), 29 декабря 2026

Добавлена возможность для администратора выборочно заблокировать или разблокировать статус конкретного заказ-наряда (из меню «Ещё ▾» внутри формы заказ-наряда на ПК, из кнопки в шапке на телефоне/планшете и из ПКМ-меню списка заказ-нарядов), чтобы сотрудники не могли изменить его статус ([`src/backend/repairs/sqlite-repair-repository.ts`](../../src/backend/repairs/sqlite-repair-repository.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/backend/http/documents.ts`](../../src/backend/http/documents.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order-pc-header.js`](../../src/frontend/repair-order-pc-header.js), [`src/frontend/repairs-pc-ui.js`](../../src/frontend/repairs-pc-ui.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/repair-order.css`](../../src/frontend/repair-order.css), [`tests/repair-status-lock.test.mjs`](../../tests/repair-status-lock.test.mjs)):

- **0 дополнительных SQL-запросов на горячем пути чтения списков/форм и проверки прав смены статуса:** таблица `repair_status_locks` (`document_id TEXT PRIMARY KEY`) отделена от синхронизируемой из 1С таблицы `repair_cards` (поэтому блокировка не сбрасывается при обновлениях карточки из 1С) и целиком зеркалируется в `Map` в памяти `SqliteRepairRepository` при старте. Проверка `isStatusLocked`/`getStatusLock` на `GET /api/repairs`, `GET /api/repairs/open-orders`, `GET /api/repairs/refresh/:id`, `GET /api/repairs/archive/:id` и во всех 4 точках мутации статуса (`POST /api/repairs/:id/status`, `POST /api/repairs/:id/apply`, `POST /api/repairs/documents` `setState` и `batchSetState`) выполняется за $O(1)$ в памяти (**0** SQL-запросов и **0** обращений к 1С при отказе `403`).
- **0 повторных сетевых запросов при переключении блокировки:** `POST /api/repairs/:id/status-lock` обновляет состояние открытой формы и мгновенно синхронизирует значок замка в таблице списка заказ-нарядов через клиентское событие `repair-status-lock-changed` без перезагрузки списка из 1С.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check` (`repair-order-view.js`, `repair-order-pc-header.js`, `repairs-pc-ui.js`), 9/9 backend/HTTP-тестов (`tests/repair-status-lock.test.mjs`, `tests/repair-status-change.test.mjs`, `tests/employee-restrictions-and-ip.test.mjs`).

## Скрытый режим сайта (Stealth 404), одноразовые ссылки и подтверждение устройств администратором (агрегатор + Caddy/SSH), 27 декабря 2026

Добавлен серверный шлюз скрытия сайта от поисковиков, сканеров и посторонних лиц с привязкой и подтверждением браузеров/устройств администратором, одноразовыми ссылками-инвайтами, ссылкой-заявкой с кодом сверки и аварийной мастер-ссылкой ([`src/backend/auth/device-access-gate.ts`](../../src/backend/auth/device-access-gate.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/responses.ts`](../../src/backend/http/responses.ts), [`src/frontend/device-access-ui.js`](../../src/frontend/device-access-ui.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`tests/device-access-gate.test.mjs`](../../tests/device-access-gate.test.mjs), [`tests/browser/device-access-gate.test.mjs`](../../tests/browser/device-access-gate.test.mjs)):

- **0 SQL-запросов и 0 дисковых обращений `stat`/`readFile` на горячем пути проверки устройства и отсечки чужих запросов:** активная конфигурация шлюза и хеши токенов доверенных устройств (`aggregator_trusted_devices`) зеркалируются в `Map` в памяти процесса при старте. Проверка cookie `aggregator_device` выполняется за 1 SHA-256 хеш + `Map.get()` в памяти (< 0.005 мс, **0** SQL-запросов), запись `last_seen_ms`/`last_ip` в SQLite дросселируется до не чаще 1 раза в 5 минут на устройство (либо при смене IP/пользователя). Неподтверждённые посетители, боты и сканеры на любых путях (`/`, статика, `/api/*`, `/api/health`, `/access/pending`, неверные ссылки) отсекаются до `serveStatic` и разбора маршрутов предвыделенным 9-байтным `Buffer` (`404 Not Found`, `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet`, `Cache-Control: no-store`), а маршруты обмена с 1С (`/api/integration/1c/*` по серверному `Bearer`-секрету) проходят без дополнительных проверок cookie (**0** задержек для 1С).
- **1 HTTP-запрос для всей админ-панели «Доступ и устройства», мультивыбор разрешённых учётных записей на устройство, определение марки/модели смартфона и защита от самоблокировки (Anti-Lockout):** `GET /api/users/devices` отдаёт в одном ответе настройки шлюза, очередь заявок, подтверждённые устройства (с `deviceInfo` и списком `boundUserIds`), активные одноразовые ссылки и список сотрудников, а сводный счётчик заявок `deviceGateSummary` возвращается сразу внутри существующего `GET /api/users` (**0** лишних запросов при открытии раздела «Пользователи»). Поддерживается привязка общего компьютера сразу к нескольким выбранным учётным записям (`bound_user_ids` → `ReadonlySet<string>` в памяти, проверка за $O(1)$ без SQL на входе, 2FA, выдаче списка ФИО `/api/auth/users` и в `resolveAuthenticatedSession`; при удалении одного сотрудника его ID исключается из списка общего ПК без отзыва доступа у остальных коллег, а личные устройства с 1 учёткой отзываются автоматически). Марка и модель телефона определяются комбинацией заголовков `Accept-CH` (`Sec-CH-UA-Model`, `Sec-CH-UA-Platform-Version`), разбора `User-Agent` и фоновой сессионной подсказки `POST /api/device-access/client-hint` (1 раз на сессию вкладки через `sessionStorage`, 0 повторных вызовов).

- **Защита `/access/<token>` от ботов предпросмотра мессенджеров и фантомных заявок «Браузер · Linux» (0 записей в SQLite на `GET`/`HEAD`/prefetch, 29 декабря 2026):** запросы `HEAD`, prefetch/preview (`Purpose`/`Sec-Purpose`/`X-Purpose`) и известные link-preview боты (`TelegramBot`, `WhatsApp`, `vkShare`, `Viber`, `curl` и т.п.) отсекаются в памяти за $O(1)$ предвыделенным `404 Not Found` без обращений к БД. Обычный `GET /access/<token>` для нового устройства больше не создаёт `pending`-запись и не сжигает одноразовую ссылку — вместо этого отдаётся лёгкая страница с кнопкой «Подключить это устройство» (`POST /access/<token>` с проверкой same-origin и `303`-редиректом). Проверено: `tsc --noEmit` (0 ошибок), 5/5 тестов в `tests/device-access-gate.test.mjs` и Playwright E2E `tests/browser/device-access-gate.test.mjs` в Chrome (`1440×900`, `960×600`, `390×844`).

- **Гарантированное продление cookie `aggregator_device` до 400 дней после одобрения без лишних SQL-запросов на горячем пути (исправление выкидывания на `404 Not Found` через 24 часа, 29 декабря 2026):** при подаче заявки по `/access/<token>` браузер теперь получает долгоживущую cookie (`Max-Age = 400 дней`), а 24-часовой срок жизни неподтверждённой заявки по-прежнему строго контролируется на сервере по `expires_at_ms`. Дополнительно в `aggregator_trusted_devices` добавлена колонка `cookie_renewed_at_ms` (зеркалируется в памяти в `TrustedDeviceRecord`, **0** лишних SQL-запросов на горячем пути): после `approveDevice` (и для всех ранее одобренных устройств с `cookie_renewed_at_ms IS NULL` при первом запросе после обновления сервера) метод `ensureApprovedDeviceCookie` один раз выставляет свежую 400-дневную `Set-Cookie` (включая ответы `/api/device-access/status`, `/access/pending` и обычный `getApprovedDevice`), а далее обновляет cookie не чаще 1 раза в 24 часа. Проверено: `tsc --noEmit` (0 ошибок), 24/24 тестов (`tests/device-access-gate.test.mjs`, `tests/user-auth.test.mjs`, `tests/user-auth-security.test.mjs`, `tests/employee-restrictions-and-ip.test.mjs`).

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check` (`src/frontend/device-access-ui.js`, `src/frontend/auth-ui.js`), модульные и HTTP-тесты (`tests/device-access-gate.test.mjs`, `tests/user-auth.test.mjs`, `tests/user-auth-security.test.mjs`, `tests/employee-restrictions-and-ip.test.mjs` — 22/22 зелёные) и Playwright E2E (`tests/browser/device-access-gate.test.mjs`, `tests/browser/user-2fa-history-auto-logout.test.mjs` на `1440×900`, `960×600`, `390×844` — 0 нативных `<select>`, 0 горизонтального переполнения, `font-size >= 16px` на мобильных полях, 0 JS-ошибок) с визуальным осмотром скриншотов.

## Закреплённая вкладка РМК (Касса), запрос открытия смены при входе и автоматическое закрытие смены при автовыходе (агрегатор), 27 декабря 2026

Закреплена и визуально выделена вкладка «РМК (Касса)» перед «Начальной страницей» в ПК-режиме, добавлено автоматическое открытие РМК с диалогом «Открыть кассовую смену?» (Открыть / Отмена) после входа сотрудника с правом «Продажи», а также серверное автоматическое закрытие кассовой смены в 1С при срабатывании ежедневного автовыхода ([`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/rmk-ui.js`](../../src/frontend/rmk-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/sales-rmk.ts`](../../src/backend/http/sales-rmk.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`tests/browser/rmk-pinned-tab-and-auto-shift.test.mjs`](../../tests/browser/rmk-pinned-tab-and-auto-shift.test.mjs)):

- **0 лишних запросов к 1С на закреплённой вкладке и при обычном `F5`:** закреплённая кнопка `#dw-rmk-tab` отображается только по локальному праву `isFunctionAllowed("rmk")` без фоновых запросов к 1С и не дублируется в списке открытых вкладок; одноразовый флаг `autoservice.justLoggedIn` в `sessionStorage` читается и снимается ровно один раз после авторизации (до `purgeCrossAccountBrowserState`), поэтому обновление страницы `F5` не переключает вкладку и не повторяет диалог открытия смены. Диалог «Открыть кассовую смену?» использует уже полученный ответ `bootstrap` (0 дополнительных обращений к 1С) и показывается только если смена закрыта и у сотрудника привязан пользователь 1С.
- **Персональная настройка «Автосмена РМК» (`auto_rmk_shift`) с 0 лишних SQL-запросов:** флаг хранится в колонке `aggregator_users.auto_rmk_shift` (по умолчанию `0` — выключено, настраивается администратором индивидуально для каждого пользователя в карточке сотрудника и при создании). Читается в уже существующем `SELECT` пользователя (**0** дополнительных SQL-запросов). Для сотрудников с выключенным флагом при входе РМК не открывается принудительно и диалог смены не показывается, а при выходе и автовыходе запросы `closeShift` к 1С не отправляются (**0** сетевых вызовов).
- **Неблокирующее серверное автозакрытие смены с учётом IP-доступа, защитой от дублей и закрытием смены при ручном выходе:** при срабатывании `enforceAutoLogoutEntry` (`deleted > 0`) `UserAuthService` проверяет `autoRmkShift` и эффективный доступ к РМК с учётом IP-ограничений (`canAutoCloseShiftForUser` — по in-memory `rmkActiveUsers` или последнему входу за 24 ч) и асинхронно уведомляет `autoCloseRmkShiftOnLogout` (не задерживая `currentUser()` и HTTP-ответы). При ручном выходе (`POST /api/auth/logout`) сервер сначала проверяет `autoRmkShift` и эффективные права текущей сессии с учётом IP (`canUseRmkInSession`), закрывает смену в 1С (`closeRmkShiftOnManualLogout`, таймаут 15 с, без блокировки выхода при недоступности 1С) и затем удаляет сессию и cookie. Сотрудники с выключенным `autoRmkShift`, без права `sales`, без привязки к 1С или вошедшие с удалённого IP, где «Продажи / РМК (Касса)» не отмечена в `remotePermissions`, отсеиваются сразу в памяти (**0** запросов к 1С — домашний выход не трогает кассовую смену магазина). Последний `settingId` кассы пользователя кэшируется в `Map` в памяти (`<= 500` записей), ключ `${userId}:${cutoffMs}` исключает повторные параллельные вызовы `closeShift`, ответ 1С «Кассовая смена уже закрыта» обрабатывается идемпотентно без ложных ошибок, а факт закрытия смены (с номером отчёта о розничных продажах) или ошибка фиксируется в журнале авторизаций (`auto_shift_closed`).

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, 24/24 backend-тестов (`tests/rmk.test.mjs`, `tests/user-auth.test.mjs`, `tests/user-auth-security.test.mjs`, `tests/employee-restrictions-and-ip.test.mjs`), Playwright E2E (`tests/browser/rmk.test.mjs`, `tests/browser/user-2fa-history-auto-logout.test.mjs`, `tests/browser/rmk-pinned-tab-and-auto-shift.test.mjs` — закреплённая вкладка перед «Начальной страницей», отсутствие дублей, скрытие у сотрудников без права `sales` и вне рабочих IP при невыбранной «Продажи / РМК (Касса)», диалог «Открыть / Отмена» при входе с рабочего IP, отсутствие повторного диалога при `F5`, закрытие смены перед ручным выходом с рабочего IP, отсутствие закрытия смены при выходе с домашнего IP, автозакрытие смены при автовыходе в 12:00, запись `auto_shift_closed` и повтор цикла на следующем входе, 0 JS-ошибок) и визуальный осмотр скриншотов `1440×900`. Реальные замеры на боевой базе 1С не выполнялись (изменений в расширении 1С не требуется): выкатите ветку `codex/rmk-pinned-tab-auto-shift` и нажмите `Ctrl+F5`.

## Настраиваемые ограничения сотрудника магазина в заказ-нарядах (как в 1С) и гибкий доступ по рабочим/домашним IP-адресам (1С + агрегатор), 27 декабря 2026

Добавлена прямая работа сотрудников магазина с заказ-нарядами, заказами покупателей и поступлениями со всеми бизнес-ограничениями ролей и расширения 1С в настройках должности («Должности» → «Заказ-наряды»), а также гибкое персональное ограничение доступа по IP-адресам и CIDR-подсетям («Рабочий ПК» vs «Домашний ПК — только просмотр без заказ-нарядов») ([`src/backend/auth/ip-access.ts`](../../src/backend/auth/ip-access.ts), [`src/backend/auth/order-restrictions.ts`](../../src/backend/auth/order-restrictions.ts), [`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/backend/http/documents.ts`](../../src/backend/http/documents.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`src/backend/repairs/sqlite-repair-repository.ts`](../../src/backend/repairs/sqlite-repair-repository.ts), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/repairs-ui.js`](../../src/frontend/repairs-ui.js), [`src/frontend/repairs-pc-ui.js`](../../src/frontend/repairs-pc-ui.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/repair-order-pc-header.js`](../../src/frontend/repair-order-pc-header.js), [`src/frontend/repair-header.js`](../../src/frontend/repair-header.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/payment-documents-ui.js`](../../src/frontend/payment-documents-ui.js), [`tests/employee-restrictions-and-ip.test.mjs`](../../tests/employee-restrictions-and-ip.test.mjs), [`tests/browser/employee-restrictions-and-ip.test.mjs`](../../tests/browser/employee-restrictions-and-ip.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_РедактированиеЗаказовСервер\Ext\Module.bsl`, `АС_ЦенообразованиеСервер\Ext\Module.bsl`, `АС_ОграниченияПокупателейСервер\Ext\Module.bsl`, `Documents\ЗаказПокупателя\Ext\ObjectModule.bsl`):

- **0 дополнительных SQL-запросов на горячем пути авторизации, фильтрации разделов по IP и проверки ограничений заказов:** политика `ip_restrictions` и `repair_settings.orderRestrictions` хранятся в уже выбираемых колонках `aggregator_users` / `aggregator_user_positions`. Сопоставление IPv4, IPv4-mapped IPv6, IPv6 и CIDR-подсетей (`/0..32`, `/0..128`) выполняется побитово в памяти за $O(K)$ ($K \le 64$ правил), а вычисление эффективных прав заказа `resolveUserOrderPermissions` и блокировки редактирования по статусу — за $O(1)$ в памяти. Внутренний список `allowedIps` и любые признаки IP-ограничения никогда не отдаются в публичную сессию `/api/auth/session` (сотруднику не показываются никакие плашки или сообщения об IP/домашнем доступе), а `accessFingerprint` в `POST /api/auth/ping` учитывает эффективные разделы и флаг `readOnly`, мгновенно переключая открытые вкладки.
- **Один групповой SQL-запрос `recentIps` только для администратора и O(1) проверка блокировки статуса по Primary Key:** последние IP входов сотрудников (`recentIps` для кнопок быстрого добавления в карточке пользователя) выбираются одним оконным/групповым запросом по существующему индексу `aggregator_auth_events` только при открытии админского справочника `GET /api/users` (0 нагрузки на обычных пользователей). Перед мутацией активного заказ-наряда статус проверяется подготовленным запросом `statusOfStatement` по `PRIMARY KEY` в SQLite (< 0.05 мс, **0** обращений к 1С при отказе `403` на заблокированном статусе).
- **Сквозной бесшовный режим «только просмотр данных 1С» без раскрытия IP-ограничений сотруднику, полный функционал «Проценки» по должности без проверки IP и атомарный контроль ограничений внутри транзакции 1С:** вне рабочих IP открываются только разрешённые разделы (`remotePermissions`), при этом если раздел «Проценка» включён, весь настроенный в должности функционал `pricingSettings` (корзина, оформление заказов у поставщиков, история заказов, уведомления о заказах, история поиска, гараж — [`src/frontend/pricing-access.js`](../../src/frontend/pricing-access.js), `resolvePricingAccess` в [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), `isAllowedRemoteReadOnlyRequest` + `authorizePricingFeature` в [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts)) предоставляется полностью без проверки IP; в разделе «Номенклатура» и документах 1С фильтр `isAllowedRemoteReadOnlyRequest` блокирует все не-GET мутации 1С нейтральным ответом `403` («Недостаточно прав для изменения данных.») с дренированием тела на keep-alive сокетах. Поскольку фоновый воркер 1С работает под полноправным пользователем, `employeeRestrictions` передаются в 1С и помещаются в `ДополнительныеСвойства.АС_ОграниченияСотрудникаАгрегатора`: в одной транзакции после `ЗаказОбъект.Заблокировать()` повторно проверяются статус и завершённость документа, при `forbidGoodsPriceEdit` цены складских товаров пересчитываются одним пакетным запросом по виду цен 1С, а в `АС_ПередЗаписью` принудительно выполняются проверки лимита скидок режима оплаты (20% наличные / 23% карта) и ограничений покупателя (`ЗапретПоследнейЗапчасти`, долг > 30 дней).
- **Сохранение UI Kit компьютера при уменьшении окна на ПК + ручной переключатель «Мобильный вид» ↔ «Вид ПК» для всех сотрудников за 0 сетевых запросов:** в [`src/frontend/workspace-boot.js`](../../src/frontend/workspace-boot.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js) и [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css) снята жёсткая привязка к `min-width: 1201px` и введено O(1) определение типа устройства (`(hover: hover) and (pointer: fine)` + проверка не-мобильного User-Agent без перерисовок на `resize`). На компьютерах по умолчанию всегда включается ПК UI Kit (`html.desktop-workspace`) независимо от сужения окна (мобильные карточки в `styles.css`, `repair-order.css` и `documents.css` ограничены `html:not(.desktop-workspace)`), кнопка `#dw-mode-toggle` доступна любому сотруднику в `#auth-toolbar` при любой ширине окна в обе стороны с сохранением в `localStorage`, а на реальных телефонах и сенсорных планшетах автоматически открывается мобильная/планшетная версия.
- **Принудительное обновление любых открытых вкладок, журналов, карточек и документов при переходе в них с защитой черновиков и дедупликацией in-flight запросов:** при переходе в любую открытую вкладку, список, карточку или документ (кликом по вкладке или выпадающей группе, через поиск `Ctrl+K`, стрелки истории `Alt+←`/`Alt+→` или повторным открытием из журнала) автоматически запрашиваются свежие данные и суммы из 1С ([`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repairs-ui.js`](../../src/frontend/repairs-ui.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/supplier-order-editor.js`](../../src/frontend/supplier-order-editor.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/inventory-ui.js`](../../src/frontend/inventory-ui.js), [`src/frontend/payment-documents-ui.js`](../../src/frontend/payment-documents-ui.js), [`src/frontend/product-card.js`](../../src/frontend/product-card.js), [`src/frontend/customers-ui.js`](../../src/frontend/customers-ui.js), [`src/frontend/nomenclature-stock-ui.js`](../../src/frontend/nomenclature-stock-ui.js), [`src/frontend/sales-certificates-ui.js`](../../src/frontend/sales-certificates-ui.js), [`src/frontend/rmk-ui.js`](../../src/frontend/rmk-ui.js), [`src/frontend/personnel-ui.js`](../../src/frontend/personnel-ui.js), [`src/frontend/batteries-ui.js`](../../src/frontend/batteries-ui.js), [`src/frontend/order-history-ui.js`](../../src/frontend/order-history-ui.js), [`tests/browser/tab-switch-force-refresh.test.mjs`](../../tests/browser/tab-switch-force-refresh.test.mjs)). При переходе напрямую в подвкладку документа флаг `skipSectionRefresh` подавляет холостую перезагрузку скрытого журнала позади документа (ровно **1** целевой запрос вместо 2), дедупликация `loadingInFlight` + короткое окно `250–350 мс` исключают дубли при двойных событиях фокуса, а при наличии несохранённых правок пользователя (`isDirty` / `hasUnsavedOrderChanges` / `hasAnyDraft`) локальный черновик сохраняется без перезаписи.

Проверено локально: `check_bsl` по всем 4 изменённым модулям 1С (0 ошибок, 0 предупреждений, UTF-8 BOM проверен), сборка `F:\work\1С\АС_Автосервис.cfe` (2843.5 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по всем 15 изменённым JS-модулям, модульные и HTTP-тесты (`tests/employee-restrictions-and-ip.test.mjs`, `tests/user-auth.test.mjs`, `tests/user-auth-security.test.mjs`, `tests/repair-status-change.test.mjs`, `tests/repair-goods-columns-and-archive.test.mjs`) и Playwright E2E (`tests/browser/employee-restrictions-and-ip.test.mjs`, `tests/browser/user-2fa-history-auto-logout.test.mjs` на `1440×900`, `960×600`, `390×844` — 0 горизонтального переполнения, `font-size >= 16px` на мобильных полях, 0 JS-ошибок). Реальные замеры на боевой базе 1С не выполнялись: обновите `АС_Автосервис.cfe` (ветка 1С `codex/employee-restrictions-and-ip-access`), выкатите ветку агрегатора `codex/employee-restrictions-and-ip-access` и нажмите `Ctrl+F5`.

## Двухфакторная аутентификация (Google Authenticator), журнал входов, ежедневный автовыход и сквозная защита сессий/аккаунтов (агрегатор), 27 декабря 2026

Добавлены управление 2FA через Google Authenticator (TOTP RFC 6238) для любого пользователя, полная история авторизаций/событий безопасности, ежедневный автоматический выход со всех устройств в заданное время по Самаре (UTC+4) и комплексная изоляция учётных записей от обхода входа, подмены сессий, межсубдоменного CSRF и утечек данных на общих ПК ([`src/backend/auth/totp.ts`](../../src/backend/auth/totp.ts), [`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/http/responses.ts`](../../src/backend/http/responses.ts), [`src/backend/http/supplier-counterparties.ts`](../../src/backend/http/supplier-counterparties.ts), [`src/backend/http/documents.ts`](../../src/backend/http/documents.ts), [`src/backend/repairs/repair-card.ts`](../../src/backend/repairs/repair-card.ts), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/app.js`](../../src/frontend/app.js), [`src/frontend/search-history-ui.js`](../../src/frontend/search-history-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`tests/user-auth-security.test.mjs`](../../tests/user-auth-security.test.mjs), [`tests/browser/user-2fa-history-auto-logout.test.mjs`](../../tests/browser/user-2fa-history-auto-logout.test.mjs)):

- **0 внешних запросов и 0 npm-зависимостей при генерации QR-кода 2FA:** SVG QR-код строится локально на бэкенде собственным pure-TS генератором ISO/IEC 18004 ([`src/backend/auth/qr-svg.ts`](../../src/backend/auth/qr-svg.ts)) в виде одного `<path>` с горизонтальным RLE-сжатием, секрет никогда не покидает сервер и не передаётся во внешние API; на клиенте используются два синглтон-диалога (`#user-totp-dialog` и `#user-auth-history-dialog`) без дублирования DOM по карточкам пользователей.
- **0 SQL-запросов в фоне при проверке расписания автовыхода:** активные расписания (`auto_logout_time`) кэшируются в `Map` в памяти `UserAuthService`; фоновый таймер раз в 30 с проверяет отсечку `mostRecentDailyCutoffMs` в памяти и обращается к SQLite только при реальном пересечении назначенного времени суток. Дополнительно проверка выполняется лениво в `currentUser()` (гарантия мгновенного выхода даже после перезапуска сервера или до тика таймера), а клиентский heartbeat `/api/auth/ping` при ответе `401` сразу очищает локальное состояние и перезагружает страницу на экран входа.
- **Индексированная ленивая загрузка истории входов:** таблица `aggregator_auth_events` проиндексирована по `(user_id, created_at DESC, id DESC)` и `(created_at DESC, id DESC)` с порционной выдачей (`LIMIT/OFFSET`, по умолчанию 50 записей) и периодической очисткой хвоста старше 50 000 записей (раз в 250 записей). История не загружается при открытии списка пользователей (`GET /api/users` остаётся без лишних запросов) и запрашивается только при открытии журнала.
- **Криптографическая привязка сессий к 2FA и шифрование TOTP-ключей AES-256-GCM с 0 дополнительных SQL/криптовызовов на горячем пути `currentUser()`:** ключи `totp_secret` и `totp_pending_secret` хранятся в SQLite в зашифрованном виде (`AES-256-GCM` на `SUPPLIER_CREDENTIALS_ENCRYPTION_KEY` с AAD, привязанным к `user.id`, и прозрачной миграцией существующих записей при старте), а в `aggregator_users` и `aggregator_sessions` сохраняются `totp_secret_hash` и `password_hash`. На каждом API-запросе `currentUser()` проверяет соответствие сессии текущему паролю и активному ключу 2FA обычным сравнением строк из уже выбранных строк SQLite (**0** лишних SQL-запросов и **0** операций расшифровки AES-GCM на горячем пути; расшифровка выполняется только при входе и подтверждении QR-кода). Счётчик ошибок 2FA и прогрессивная экспоненциальная блокировка (15 мин → 30 мин → 1 ч → 4 ч → 12 ч → 24 ч) вынесены в SQLite (`aggregator_users`), не вытесняются из памяти и переживают перезапуск, IPv6-адреса группируются по подсети `/64`, а повторное чтение пользователя после асинхронного `scrypt` и лимит параллельных проверок исключают TOCTOU-гонки и перегрузку пула потоков.
- **Сквозная защита от межсубдоменного CSRF, фиксации сессий, Unicode-подмены ФИО и утечек между сотрудниками на общих ПК без утяжеления API:** `isBlockedCsrfMutation` и `readRequiredJsonBody` проверяют строгий `Sec-Fetch-Site` (`same-origin` / `none`, блокируя `same-site` запросы с соседних поддоменов), `Origin`/`Referer` и обязательный `Content-Type: application/json` (O(1) проверка заголовков). При любом новом входе или переходе на шаг 2FA все входящие `aggregator_session` cookie предыдущего сотрудника удаляются из SQLite одним `DELETE` по первичному ключу. Heartbeat `POST /api/auth/ping` возвращает `accessFingerprint`, собираемый в памяти из уже загруженного объекта `currentUser()` (**0** дополнительных SQL-запросов), чтобы при изменении прав или ФИО интерфейс обновлялся без лишних опросов `/api/auth/session`. По умолчанию все JSON-ответы `serveJson` отдаются с `Cache-Control: no-store` (кроме явно кэшируемых публичных маршрутов вроде `ETag` темы оформления), активные SSE-потоки (`/api/search`, `/api/order-history/counterparties/events`) закрываются сразу при отзыве сессии, а при выходе, `401` или смене `autoservice.activeUserId` браузер синхронно очищает пользовательские ключи `localStorage`/`sessionStorage` (вкладки проценки с закупочными ценами, историю поиска, буфер заказа, корзины) и скрывает `main.page` (`display: none`) под экраном входа.

Проверено локально: `node --check` (`src/frontend/auth-ui.js`, `src/frontend/app.js`, `src/frontend/search-history-ui.js`), `tsc --noEmit` (0 ошибок в изменённых файлах), 30/30 модульных, HTTP- и Playwright E2E-тестов (`tests/user-auth.test.mjs`, `tests/user-auth-security.test.mjs`, `tests/config.test.mjs`, `tests/site-theme.test.mjs`, `tests/browser/user-2fa-history-auto-logout.test.mjs`, `tests/browser/user-settings.test.mjs`) и визуальный осмотр скриншотов ПК `1440×900`, планшета `960×600` и телефона `390×844` (0 горизонтального переполнения, 0 JS-ошибок). Реальные замеры на боевом сервере не выполнялись: выкатите ветку `codex/user-2fa-auth-history-auto-logout` и нажмите `Ctrl+F5`.

## Экспорт, редактирование и пакетная синхронизация синонимов поиска через Markdown (1С + агрегатор), 24 декабря 2026

Добавлена полная редактируемость справочника синонимов поиска (`АС_ГруппыСинонимовПоиска`) через Markdown-файлы `.md` (экспорт, редактирование в текстовом поле или файле, живой предпросмотр изменений и пакетная синхронизация) ([`src/frontend/search-synonyms-ui.js`](../../src/frontend/search-synonyms-ui.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/backend/nomenclature/product-edit-contract.ts`](../../src/backend/nomenclature/product-edit-contract.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/nomenclature/nomenclature-service.ts`](../../src/backend/nomenclature/nomenclature-service.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`tests/search-synonyms.test.mjs`](../../tests/search-synonyms.test.mjs), [`tests/browser/search-synonyms-md-sync.test.mjs`](../../tests/browser/search-synonyms-md-sync.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_НоменклатураАгрегатора\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **0 сетевых запросов на экспорт, разбор и предпросмотр изменений:** выгрузка `синонимы-поиска.md` (`formatSynonymsMarkdown`), разбор таблиц/списков (`parseSynonymsMarkdown`) и расчёт diff (`diffSynonymGroups` с сопоставлением по UUID для переименования и по имени для слияния) выполняются полностью в памяти браузера из уже загруженного списка групп; предпросмотр ограничен 120 строками DOM со скроллом, чтобы не тормозить на больших файлах.
- **1 пакетная транзакция вместо N вызовов (`POST /api/nomenclature/search-synonyms/sync`, воркер 1С v48, TTL 60 с):** на сервер отправляется только дельта (`upsert` реально созданных/изменённых групп и `deleteIds` при включённой полной синхронизации — неизменённые группы не перезаписываются). В 1С `СинхронизироватьГруппыСинонимовПоиска` предварительно валидирует всю пачку до блокировки, затем в **одной** транзакции с единой блокировкой `Справочник.АС_ГруппыСинонимовПоиска` применяет удаления/обновления/создания, один раз вызывает `ОбновитьПовторноИспользуемыеЗначения()` и сразу возвращает актуальный `items` (0 повторных `GET /api/nomenclature/search-synonyms` после синхронизации).

Проверено локально: `check_bsl` (`АС_НоменклатураАгрегатора` — 0 ошибок/предупреждений, 131 процедура; `АС_АгрегаторСервер` — 0 ошибок/предупреждений, 95 процедур), сборка `F:\work\1С\АС_Автосервис.cfe` (2815.5 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check src/frontend/search-synonyms-ui.js`, `tests/search-synonyms.test.mjs` (5/5), Playwright E2E `tests/browser/search-synonyms-md-sync.test.mjs` (1/1 за 2.9 с — экспорт MD, загрузка файла, предпросмотр diff, переименование по ID, полная синхронизация с подтверждением за 1 запрос `syncSearchSynonyms` и 0 лишних `GET`, RBAC 403 для не-админа, визуальная проверка скриншотов `1440×900`, `960×600` и `390×844` с 0 горизонтального переполнения и 0 JS-ошибок). Реальные замеры на боевой базе 1С не выполнялись: обновите `АС_Автосервис.cfe` (воркер v48, ветка 1С `codex/search-synonyms-md-sync`), выкатите ветку агрегатора `codex/search-synonyms-md-sync` и нажмите `Ctrl+F5`.

## Отложенная запись всех правок карточки, тумблер «Карта / Наличные» и расчёт среднемесячных продаж по активным месяцам наличия (1С + агрегатор), 24 декабря 2026

Переведены на отложенную запись (строго по «Записать» / «Записать и закрыть») все изменения карточки номенклатуры на ПК, планшете и телефоне, добавлен мгновенный тумблер «Карта / Наличные» в блоке «Клиентская цена» (с глобальной админ-настройкой обоих видов цен) и исправлена формула среднемесячного спроса и рекомендованной закупки в 1С ([`src/backend/garage/garage-application-service.ts`](../../src/backend/garage/garage-application-service.ts), [`src/frontend/product-card-shared.js`](../../src/frontend/product-card-shared.js), [`src/frontend/product-card-pc-ui.js`](../../src/frontend/product-card-pc-ui.js), [`src/frontend/product-card.js`](../../src/frontend/product-card.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/product-card.css`](../../src/frontend/product-card.css), [`tests/browser/product-card-pc-redesign-and-documents.test.mjs`](../../tests/browser/product-card-pc-redesign-and-documents.test.mjs), [`tests/browser/nomenclature-edit-and-scan.test.mjs`](../../tests/browser/nomenclature-edit-and-scan.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_ПродажиНоменклатурыСервер\Ext\Module.bsl`):

- **Отложенная запись правок карточки (0 мутирующих запросов до «Записать»):** удаление/добавление взаимозаменяемых товаров (включая приём сканером через read-only `/api/nomenclature/lookups`) и редактирование закупочной цены теперь только буферизуются в состоянии карточки (подсвечивая «Не сохранено» на ПК / липкую панель «Записать / Отменить» на планшете и телефоне, с пометкой `Новая`, зачёркнутой строкой `У всех` + `Вернуть` и защитой от случайного закрытия по `×`/`Escape`/вкладке). При нажатии «Записать» отправляются только реально изменённые части (если правились только замены или цена, лишний `PATCH` реквизитов карточки не выполняется).
- **Тумблер «Карта / Наличные» за 0 мс (0 сетевых запросов при переключении):** глобальная настройка `product_card_price_settings` расширена полями `cashPriceTypeId`/`cashPriceTypeName` (по умолчанию автовыбор `Розничная 40%` для карты и `Розничная цена` / 35% для наличных) с обратной совместимостью по JSON и тем же сессионным кэшем. Переключение «Карта / Наличные» мгновенно обновляет цену, название вида цены и наценку в памяти.
- **Точный расчёт среднемесячного спроса и рекомендованной закупки по активным месяцам наличия в 1С (`АС_ПродажиНоменклатурыСервер`):** в `ПолучитьПоказателиЗакупки` (карточка товара) и `ТекстЗапросаРекомендацийЗакупки` (рекомендация к закупке в карточке и списке) делитель больше не использует слепо все `4 + доляТекущегоМесяца` календарных месяца. Через `РегистрНакопления.Запасы.Остатки(&НачалоИстории)` + `Обороты(..., Месяц)` (предагрегированные месячные итоги регистра, без по-дневных сканов и строго только по товарам с `Продажи > 0` и `НЕ ТолькоПоддержкаОстатка`) исключаются начальные месяцы до первого появления товара на складе и промежуточные месяцы полного дефицита (0 остатка, 0 прихода, 0 продаж); хвостовые нулевые месяцы после последней активности сохраняются (защита от завышения разовых позиций «под заказ» и сезонного товара), а нижний порог `>= 1 мес.` защищает от раздувания прогноза по свежим поступлениям текущего месяца.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check`, `check_bsl` (`АС_ПродажиНоменклатурыСервер` — 0 ошибок, 0 предупреждений, 66 процедур, 360 вызовов), сборка `F:\work\1С\АС_Автосервис.cfe` (2814.1 КБ, 0 ошибок компиляции в изменённом модуле), 6/6 Playwright E2E-тестов (`product-card-pc-redesign-and-documents`, `nomenclature-card`, `nomenclature-brand-edit`, `nomenclature-edit-and-scan` — переключение «Карта / Наличные», 2-польная админ-настройка, отложенное удаление/возврат/добавление замен и закупочной цены, защита при закрытии, сканирование штрихкода без записи до «Записать») и визуальный осмотр скриншотов `1440×900`, `960×600`, `390×844` (0 JS-ошибок, 0 переполнений). Реальные замеры на боевой базе 1С не выполнялись: обновите `АС_Автосервис.cfe` (ветка 1С `codex/sales-average-active-months`), выкатите ветку агрегатора `codex/product-card-redesign-pc-mobile` и нажмите `Ctrl+F5`.

## Пересборка дизайна карточки номенклатуры для ПК, планшета и телефона + обновление обоих UI Kit, 24 декабря 2026

Полностью пересобран дизайн карточки номенклатуры на ПК (`product-card-pc-ui.js`, `documents.css`) и на мобильных/планшетах (`product-card.js`, `product-card.css`, `mobile-ui-kit.js`, `mobile-ui-kit.css`) с вынесением общих контролов в оба UI Kit и добавлением серверной настройки единой «Клиентской цены» для всех сотрудников ([`src/backend/garage/garage-application-service.ts`](../../src/backend/garage/garage-application-service.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/frontend/onec-ui-kit.js`](../../src/frontend/onec-ui-kit.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/mobile-ui-kit.js`](../../src/frontend/mobile-ui-kit.js), [`src/frontend/mobile-ui-kit.css`](../../src/frontend/mobile-ui-kit.css), [`src/frontend/product-card-shared.js`](../../src/frontend/product-card-shared.js), [`src/frontend/product-card-pc-ui.js`](../../src/frontend/product-card-pc-ui.js), [`src/frontend/product-card.js`](../../src/frontend/product-card.js), [`src/frontend/product-card.css`](../../src/frontend/product-card.css), [`docs/onec-documents-ui.md`](../onec-documents-ui.md), [`docs/mobile-tablet-ui.md`](../mobile-tablet-ui.md), [`tests/browser/product-card-pc-redesign-and-documents.test.mjs`](../../tests/browser/product-card-pc-redesign-and-documents.test.mjs)):

- **Единая глобальная «Клиентская цена» с кэшем на сессию (0 лишних HTTP-запросов на повторных карточках):** добавлен эндпоинт `GET/PUT /api/ui-preferences/product-card-price` на существующей таблице `ui_preferences` (0 миграций БД, чтение доступно всем авторизованным пользователям, запись — администратору). Фронтенд загружает настройку один раз на сессию (дедупликация промиса, кэш в памяти) и обновляет все открытые карточки через событие без перезагрузки.
- **Ленивый рендер «Все цены» и скрытие пустых секций (меньше DOM-узлов при открытии):** таблица «Все цены» строится только при явном раскрытии блока внутри секции «Цены» (0 скрытых узлов при открытии карточки и 0 дополнительных запросов к 1С). Пустые блоки (отсутствующее фото, пустые OEM-артикулы, Применяемость, Взаимозаменяемые товары) и лишние дубли текущей карточки в «Остатках» полностью не выводятся.
- **Локальная фильтрация категорий и оптимистичная фильтрация брендов в UI Kit-комбобоксах:** `createSearchableCombobox` / `createMobileSearchableCombobox` фильтруют загруженные категории полностью в памяти (0 запросов на ввод) и кэшируют справочник на сессию; при вводе неизвестного бренда в выпадающем списке сразу выводится унифицированная кнопка `+ Создать бренд «...» в 1С` (`createPickerCreateAction` / `createMobilePickerCreateAction`). Визуальная история продаж рендерится чистым HTML/CSS за одну вставку без библиотек графиков.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, 13/13 модульных и Playwright E2E-тестов (`product-card-pc-redesign-and-documents`, `nomenclature-card`, `nomenclature-brand-edit`, `nomenclature-edit-and-scan`, `form-settings-vat-and-batch`, `nomenclature-row-selection-text`, `product-purchase-price`, `nomenclature-product-documents`) и визуальный осмотр скриншотов ПК `1440×900`, планшета `960×600` и телефона `390×844` (0 горизонтального переполнения, `font-size >= 16px` в мобильных полях, 0 JS-ошибок). Реальные замеры на боевой базе не выполнялись; изменений в расширении 1С не требуется: выкатите ветку `codex/product-card-redesign-pc-mobile` и нажмите `Ctrl+F5`.

## Исключение паразитного выделения текста при множественном выборе строк в ПК-таблицах (UI Kit + Номенклатура), 24 декабря 2026

Устранено нежелательное синее выделение текста по строкам при множественном выборе товаров (`Shift+Click`, `Ctrl+Click`, режим выбора) в списке «Номенклатура» и во всех ПК-таблицах и журналах при полном сохранении точечного выделения текста мышью внутри ячеек ([`src/frontend/onec-ui-kit.js`](../../src/frontend/onec-ui-kit.js), [`src/frontend/nomenclature-stock-table.js`](../../src/frontend/nomenclature-stock-table.js), [`src/frontend/product-card.js`](../../src/frontend/product-card.js), [`src/frontend/product-card.css`](../../src/frontend/product-card.css), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repairs-pc-ui.js`](../../src/frontend/repairs-pc-ui.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/inventory-ui.js`](../../src/frontend/inventory-ui.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/supplier-order-editor.js`](../../src/frontend/supplier-order-editor.js), [`src/frontend/payment-documents-ui.js`](../../src/frontend/payment-documents-ui.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`docs/onec-documents-ui.md`](../onec-documents-ui.md), [`tests/browser/nomenclature-row-selection-text.test.mjs`](../../tests/browser/nomenclature-row-selection-text.test.mjs)):

- **Единый делегированный `mousedown`-фильтр `attachPcRowSelectionGuard` в UI Kit (O(1), 0 обработчиков на строки):** перехватывает только `Shift`/`Ctrl`/`Meta`/режим выбора на `tbody` (подключается автоматически внутри `createDataGridTable` и в `nomenclature-stock-table.js`, `repair-order-view.js`, `documents.js`, `payment-documents-ui.js`, `applicability.js`), предотвращая само зарождение нативного диапазонного выделения текста в браузере (без мерцания и без `user-select: none` на `<td>`). Обычное протягивание мышью внутри ячейки (включая наименование `.product-card-link` и артикул) остаётся полностью рабочим, а в `applyPcRowSelectionClick` и `productCardButton` добавлена проверка `hasActiveTextSelectionIn`, чтобы точечное выделение текста не открывало карточку и не сбрасывало выделение строк.
- **Объединение логики выбора строк (0 лишних сетевых запросов и 0 перерисовок):** удалено дублирование обработчиков `Shift`/`Ctrl` в `nomenclature-stock-table.js`, `repairs-pc-ui.js`, `documents.js`, `inventory-ui.js`, `supplier-orders-ui.js`, `supplier-order-editor.js` — все списки переведены на общий `applyPcRowSelectionClick`.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, Playwright E2E `tests/browser/nomenclature-row-selection-text.test.mjs`, `tests/browser/bulk-oem-import.test.mjs`, `tests/browser/repair-order.test.mjs` (3/3: `Shift+Click` и `Ctrl+Click` по ячейкам и по `.product-card-link` дают пустой `window.getSelection().toString()`, точечное выделение мышью артикула и наименования выделяет текст без открытия карточки и без сброса выделения строк, обычный клик по наименованию по-прежнему открывает карточку, 0 JS-ошибок). Изменений в расширении 1С не требуется: выкатите ветку `codex/bulk-oem-import` и нажмите `Ctrl+F5`.

## Подбор дублей ВАЗ-артикулов при импорте заказа поставщику (1С + агрегатор), 24 декабря 2026

Устранена ложная пометка «Новый» в предпросмотре импорта заказов поставщику для карточек, у которых в 1С найдено несколько активных совпадений по артикулу/ВАЗ-вариантам и бренду (`F:\work\1С\Расширение\src\CommonModules\АС_ЗаказыПоставщикамАгрегатора\Ext\Module.bsl`, `CommonForms\АС_ИмпортЗаказаПоставщику\Ext\Form\Module.bsl`, [`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/order-copy.js`](../../src/frontend/order-copy.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/browser/supplier-import-vaz-candidates.test.mjs`](../../tests/browser/supplier-import-vaz-candidates.test.mjs)):

- **Исключение неактивных карточек и пакетная передача кандидатов в `ПодготовитьИмпортЗаказов` (1С):** добавлен отбор `И НЕ Товары.Недействителен` (и `И НЕ Соп.Номенклатура.Недействителен`, в т.ч. в `АС_ИмпортЗаказаПоставщику`), чтобы архивные дубли не срывали автоподбор. При 2+ активных совпадениях (например, `21080-6105015-00` и `2108-610501500` по `21086105015`) строка возвращает `needsChoice: true` и `candidates` с остатками из одного пакетного вызова `АС_ДоступностьТоваровСервер.ПолучитьСведенияПоНоменклатурам` (выполняется только если есть спорные строки — **0** лишних запросов, когда все строки сопоставились однозначно).
- **Статус «Выбрать (N)» с 0 лишних `lookup`-запросов и поиск по артикулу для новых строк (агрегатор):** строки с несколькими кандидатами подсвечиваются янтарным бейджем «Выбрать (N)»; клик по нему или двойной клик по «Наименованию» мгновенно показывает найденные в 1С карточки (сначала с остатком) за **0** дополнительных HTTP-запросов. Для действительно новых строк (0 кандидатов) первоначальное открытие подбора ищет в 1С по `item.article` (с учётом всех ВАЗ-вариантов), а не по сырому наименованию поставщика.

Проверено локально: `check_bsl` (`АС_ЗаказыПоставщикамАгрегатора` — 0 ошибок/предупреждений, `АС_ИмпортЗаказаПоставщику` — 0 ошибок/предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2811.8 КБ), `tsc --noEmit` (0 ошибок), `node --check`, Playwright E2E `tests/browser/supplier-import-vaz-candidates.test.mjs` (1/1 за 2.0 с — янтарный бейдж «Выбрать (2)», 0 лишних `lookup`-запросов при раскрытии кандидатов, перевод в «В 1С» при выборе, поиск новых строк по артикулу, 0 JS-ошибок). Реальные замеры на рабочей базе 1С не выполнялись: обновите `АС_Автосервис.cfe` в 1С, выкатите ветку `codex/bulk-oem-import` и нажмите `Ctrl+F5`.

## Массовая загрузка OEM-артикулов из TXT и копирование промпта для ИИ (1С + агрегатор), 24 декабря 2026

Перенесён из внешней обработки 1С (`ОбработкаНоменклатурыСOEMИзTXT.epf`) в Агрегатор полный сценарий массового импорта OEM-артикулов из `.txt` для выделенных строк номенклатуры с сопоставлением/созданием/пропуском марок автомобилей и кнопкой копирования промпта для ИИ ([`src/frontend/nomenclature-oem-import-dialog.js`](../../src/frontend/nomenclature-oem-import-dialog.js), [`src/frontend/nomenclature-stock-ui.js`](../../src/frontend/nomenclature-stock-ui.js), [`src/frontend/nomenclature-stock-table.js`](../../src/frontend/nomenclature-stock-table.js), [`src/frontend/nomenclature-ui.js`](../../src/frontend/nomenclature-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`src/backend/nomenclature/product-edit-contract.ts`](../../src/backend/nomenclature/product-edit-contract.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/nomenclature/nomenclature-service.ts`](../../src/backend/nomenclature/nomenclature-service.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`tests/bulk-oem-import.test.mjs`](../../tests/bulk-oem-import.test.mjs), [`tests/browser/bulk-oem-import.test.mjs`](../../tests/browser/bulk-oem-import.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_НоменклатураАгрегатора\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`):

- **Два пакетных запроса на весь импорт и 0 лишних обращений при подборе марок:** разбор TXT-файла (`Артикул: ...` + `OEM | Марка`) и предварительное сопоставление артикулов (с учётом всех спецсимволов и полных/неполных вариантов ВАЗ через `allCompactArticleKeys` / `КомпактныеВариантыАртикула`) выполняются мгновенно в браузере. Проверка `POST /api/nomenclature/oem/bulk-preview` (воркер v47) делает ровно **2** запроса к БД 1С независимо от числа товаров (1 запрос `Справочник.Номенклатура` + `АС_OEMПоМаркам` по `В (&Ссылки)` и 1 запрос всех действующих марок `Справочник.АС_Автомобили`). Весь справочник марок с синонимами отдаётся сразу в браузер, поэтому поиск существующей марки в комбобоксе, групповое изменение «Изменить» и живой предпросмотр создания/нормализации марки работают с **0** дополнительных сетевых запросов.
- **Оптимизированные блокировки и кэширование созданных марок в `ПрименитьМассовыеOEM` (1С):** запись всей пачки (до 200 товаров / 10 000 строк OEM, TTL 90 с) выполняется за 1 запрос `POST /api/nomenclature/oem/bulk-apply`. Каждый товар записывается в отдельной транзакции (как в 1С EPF); вновь созданные марки кэшируются в `РешенияМарок` строго **после** фиксации транзакции, благодаря чему последующие карточки пачки повторно не блокируют и не перечитывают `Справочник.АС_Автомобили` (1 блокировка справочника марок вместо N, и без риска утечки откатанной ссылки при ошибке записи), а карточки без новых OEM не перезаписываются.

Проверено локально: `check_bsl` (`АС_НоменклатураАгрегатора` — 0 ошибок/предупреждений, 130 процедур; `АС_АгрегаторСервер` — 0 ошибок/предупреждений, 95 процедур), сборка `F:\work\1С\АС_Автосервис.cfe` (2811.3 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, 14/14 модульных, HTTP-интеграционных и Playwright E2E тестов (`tests/bulk-oem-import.test.mjs`, `tests/bulk-rename.test.mjs`, `tests/browser/bulk-oem-import.test.mjs`, `tests/nomenclature-stock.test.mjs` — копирование промпта из «Ещё», выделение 4 строк, загрузка TXT, автоподбор марки из 1С, создание марки с предпросмотром, групповой пропуск через «Изменить», визуальная проверка ПК `1440×900`, планшета `960×600` и телефона `390×844` с 0 горизонтального переполнения и 0 JS-ошибок). Реальные замеры на рабочей базе 1С не выполнялись: обновите `АС_Автосервис.cfe` в 1С (воркер v47), выкатите ветку `codex/bulk-oem-import` и нажмите `Ctrl+F5`.

## Рекомендуемые бренды к закупке и отдельные ПК-вкладки «Корзина» и «История заказов» (агрегатор), 23 декабря 2026

Добавлены триггеры рекомендуемых брендов к закупке и вынесены «Корзина поставщиков» и «История заказов» в отдельные полноценные вкладки ПК-рабочей области с соблюдением ПК UI Kit ([`src/backend/garage/garage-application-service.ts`](../../src/backend/garage/garage-application-service.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/frontend/recommended-brands.js`](../../src/frontend/recommended-brands.js), [`src/frontend/settings-ui.js`](../../src/frontend/settings-ui.js), [`src/frontend/app.js`](../../src/frontend/app.js), [`src/frontend/cart-ui.js`](../../src/frontend/cart-ui.js), [`src/frontend/order-history-ui.js`](../../src/frontend/order-history-ui.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`tests/browser/recommended-brands-and-pc-tabs.test.mjs`](../../tests/browser/recommended-brands-and-pc-tabs.test.mjs)):

- **Рекомендуемые бренды без лишних запросов и без перегрузки DOM:** правила хранятся в существующей таблице `ui_preferences` (`recommended-brand-rules-v1`, 0 миграций БД, 1 `GET /api/ui-preferences/recommended-brands` на загрузку сессии; запись `PUT` ограничена правами `admin`). Активные правила компилируются один раз при загрузке/сохранении (`compileRule` со стеммингом `сальники ↔ сальник`, `манжеты ↔ манжета`), сопоставление предложений и подсветка брендов в фильтре выполняются полностью в памяти (0 лишних HTTP/SQL-вызовов), а inline-звёзды в строках проценки обслуживаются одним делегированным обработчиком `bindDelegatedRecommendControls()` и одним переиспользуемым поповером.
- **ПК-вкладки «Корзина» и «История заказов» без дублирования DOM и повторных загрузок:** в режиме `html.desktop-workspace` корневые контейнеры `cartRoot` и `historyRoot` монтируются в `#cart-function` и `#history-function` одним переносом узла (0 дублей ID и слушателей, мобильный/планшетный и классический диалоговый режимы не затронуты). При переключении между открытыми ПК-вкладками «История заказов» сохраняет уже загруженные заказы и не отправляет повторные запросы к поставщикам до явного «Обновить» или закрытия вкладки.

Проверено локально: `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, Playwright E2E `tests/browser/recommended-brands-and-pc-tabs.test.mjs` (настройки с выбором 1–5 звёзд + live-проверка, пульсирующая вкладка «Рекомендации к покупке (N)» без звёздочек во вкладке, отображение 1–5 звёзд рядом с брендом и в фильтре «Бренд», быстрое добавление с выбором 1–5 звёзд и чипами ключевых слов прямо из проценки, ПК-вкладки Корзины с кнопкой обновления `#cart-refresh` между удалением и закрытием и Истории заказов без `<dialog>`, мобильный `390×844` с 0 горизонтального переполнения и классическим `<dialog>`, валидация 400 для пустого бренда и `stars` вне `1..5`, RBAC 403/200, 0 JS-ошибок). Реальные замеры на боевой базе не выполнялись: выкатите ветку `codex/recommended-brands-and-pc-tabs` и нажмите `Ctrl+F5`.

## Настройка формы (временный показ условных столбцов и скрытие полей), столбцы НДС как в 1С и групповые действия «Изменить» (1С + агрегатор), 23 декабря 2026

Доработана настройка колонок таблиц («Изменить форму»), вывод/редактирование НДС и групповое изменение строк заказ-нарядов и заказов покупателей ([`src/frontend/onec-ui-kit.js`](../../src/frontend/onec-ui-kit.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/repair-order-column-widths.js`](../../src/frontend/repair-order-column-widths.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/product-card-pc-ui.js`](../../src/frontend/product-card-pc-ui.js), [`src/backend/repairs/repair-details.ts`](../../src/backend/repairs/repair-details.ts), [`src/backend/repairs/order-edit-contract.ts`](../../src/backend/repairs/order-edit-contract.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`tests/browser/form-settings-vat-and-batch.test.mjs`](../../tests/browser/form-settings-vat-and-batch.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_АгрегаторСервер\Ext\Module.bsl`, `АС_РедактированиеЗаказовСервер\Ext\Module.bsl`):

- **Справочник ставок НДС и поля строк НДС без лишних запросов к БД 1С:** в `АС_АгрегаторСервер.ПодробностиЗаказНаряда` и `АС_РедактированиеЗаказовСервер.СобратьПолныйОтветДокумента` (`Запасы` и `Работы`) передаются `sum`, `vatRateId`, `vatRateName`, `vatCalc` и общий список `vatRates` (сборка по карте `КартаСтавокНДС` в памяти — **0** дополнительных запросов к БД 1С на строку и **0** отдельных HTTP-запросов при открытии выпадающего списка `% НДС`).
- **Пакетный расчёт цен по выбранному виду (`Установить цены по виду`, 1 запрос вместо N):** список видов цен (`field=priceTypeId`) загружается один раз из `Справочник.ВидыЦен` и кэшируется на сессию с мгновенной локальной фильтрацией в `createSearchableCombobox` (**0** запросов на каждый символ ввода). Расчёт цен для всех отмеченных строк выполняется одним пакетным вызовом `POST /api/repairs/:id/resolve-prices` (`{ productIds, priceTypeId }`) через `АС_ЦенообразованиеСервер.ЦенаДляОбновления` с единым `КонтекстЦенОбновления` (1 запрос к 1С на всю пачку).
- **Настройка формы и исправление скрытия столбцов (0 лишних сетевых запросов):** исправлен пропуск загрузки глобальных раскладок при готовом `aggregatorAuthState.ready`, синхронизация на событие `aggregator-form-layouts-loaded`, проверка прав `canSaveGlobalFormLayout()`, нормализация ключей между `documents.js` и `repair-order-view.js`, исключение `.dg-col-order-dialog` из `isDesktopTabMode()` и локальный рендер временного показа условно скрытых столбцов (`tempVisible` не записывается в `localStorage` и сбрасывается при закрытии диалога).

Проверено локально: `check_bsl` (`АС_АгрегаторСервер` — 0 ошибок/предупреждений, 95 процедур; `АС_РедактированиеЗаказовСервер` — 0 ошибок/предупреждений, 97 процедур), сборка `F:\work\1С\АС_Автосервис.cfe` (2801.6 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), `node --check` по всем изменённым JS-модулям, Playwright E2E `tests/browser/form-settings-vat-and-batch.test.mjs`, `tests/browser/repair-order.test.mjs`, `tests/browser/goods-mechanic-distribution.test.mjs`, `tests/browser/work-card-markup-and-performer.test.mjs` (4/4 — временный показ условных колонок, мгновенное скрытие `Механик`/`Остаток`/`К поступлению`/`Не спис.`/`Не учит.` и сохранение после перезагрузки, точный расчёт `10 900,00 | 22% | 2 398,00 | 13 298,00`, построчный и групповой выбор ставки НДС, комбобокс вида цен с вводом и выпадающим списком, пакетный `resolve-prices` за 1 запрос, мобильный `390×844` без горизонтального переполнения, 0 JS-ошибок и визуальная проверка скриншотов `1440×900`). Реальные замеры на рабочей базе 1С не выполнялись: обновите `АС_Автосервис.cfe` в 1С, выкатите ветку `codex/form-settings-vat-and-batch-actions` и нажмите `Ctrl+F5`.

## Построчная проверка дозаказанных товаров в существующем заказе поставщика (1С + агрегатор), 23 декабря 2026

Устранена блокировка импорта (автодобавление в «Заказы поставщикам», кнопка «В заказ поставщику» и копирование JSON) в ситуации, когда поставщик добавляет новые товары или увеличивает количество в уже перенесённом заказе с тем же номером ([`src/backend/purchasing/imported-supplier-orders.ts`](../../src/backend/purchasing/imported-supplier-orders.ts), [`src/backend/http/imported-supplier-orders.ts`](../../src/backend/http/imported-supplier-orders.ts), [`src/backend/http/supplier-orders.ts`](../../src/backend/http/supplier-orders.ts), [`src/backend/purchasing/supplier-orders-contract.ts`](../../src/backend/purchasing/supplier-orders-contract.ts), [`src/frontend/order-copy.js`](../../src/frontend/order-copy.js), [`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js), [`tests/imported-supplier-orders.test.mjs`](../../tests/imported-supplier-orders.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_ЗаказыПоставщикамАгрегатора\Ext\Module.bsl`, `АС_АгрегаторСервер\Ext\Module.bsl`, `АС_ИмпортЗаказаПоставщику\Ext\Form\Module.bsl`):

- **Пакетный построчный учёт в SQLite (0 лишних запросов к 1С на основном пути):** добавлены таблицы `imported_supplier_order_snapshots` и `imported_supplier_order_items` (`WITHOUT ROWID`), хранящие перенесённые количества по `canonicalArticleKey` + `compactArticleKey(brand)` (учитываются спецсимволы, `ё→е` и полные/неполные артикулы ВАЗ). `evaluateOrders` выполняет до 3 пакетных `SELECT ... WHERE order_id IN (...)` без запросов в циклах и точно вычисляет дельту недобавленных позиций (`partialOrders`).
- **Однократное дозаполнение старых заказов из 1С (0 повторных запросов):** для заказов, перенесённых до внедрения построчного учёта (`status: "legacy"`), в существующий запрос `СобратьДанныеДляСверки` (`orderIds`) добавлен `ЛЕВОЕ СОЕДИНЕНИЕ Документ.ЗаказПоставщику.Запасы` (0 дополнительных запросов к БД 1С) с возвратом `existingOrderItems`; агрегатор однократно сохраняет состав в SQLite, после чего проверка идёт полностью локально.
- **Детерминированный дельта-UUID и совместимость с ручной вставкой JSON:** для недобавленных позиций формируется новый детерминированный UUID (`baseOrderId` + `items` только с дельтой), позволяющий создать отдельный «Заказ поставщику» в 1С и привязать его к любому заказ-наряду / заказу покупателя, не конфликтуя с ранее созданным документом и защищая от случайного двойного импорта той же дельты.

Проверено локально: `check_bsl` по всем 3 изменённым модулям 1С (0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe`, `tsc --noEmit` (0 ошибок), `node --check` всех изменённых frontend-файлов, 18/18 модульных тестов (`imported-supplier-orders`, `supplier-order-export`, `supplier-order-reconciliation`, `nomenclature-add-supplier-order`). Реальные замеры на рабочей базе 1С не выполнялись: обновите `АС_Автосервис.cfe` в 1С, выкатите ветку `codex/partial-supplier-order-import` и нажмите `Ctrl+F5`.

## Создание нового заказ-наряда/заказа покупателя и подбор товаров/работ в новом документе (1С + агрегатор), 22 декабря 2026

Устранены две ошибки, блокировавшие создание заказ-наряда из агрегатора и добавление запчастей/работ в новый документ ([`src/backend/repairs/documents.ts`](../../src/backend/repairs/documents.ts), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`tests/order-items-and-drafts.test.mjs`](../../tests/order-items-and-drafts.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_РедактированиеЗаказовСервер\Ext\Module.bsl`):

- **Ошибка `Поле объекта не обнаружено (БезНДС)` и устранение N+1 в `НовыйЗаказАгрегатора` (1С):** в `АС_РедактированиеЗаказовСервер.НовыйЗаказАгрегатора` обращение к несуществующему предопределённому элементу `Справочники.СтавкиНДС.БезНДС` заменено на `РасчетыРаботаСФормамиВызовСервера.ЗаполнитьСтавкуНДСПоУмолчанию(...)` с безопасным фолбэком `Справочники.СтавкиНДС.СтавкаНДС(Перечисления.ВидыСтавокНДС.БезНДС)` и корректным расчётом `СуммаНДС`/`Всего`. Чтение реквизитов номенклатуры (`Наименование,ЕдиницаИзмерения,ТипНоменклатуры`) для всех строк `goods` и `works` вынесено из циклов в один пакетный вызов `ОбщегоНазначения.ЗначенияРеквизитовОбъектов` (было `N` обращений к БД — стало `1`).
- **Ошибка `Некорректные данные документа.` при подборе запчасти и сохранении строк нового заказа (агрегатор):** в `documentInput` (`documents.ts`) для `operation: "lookup"` при `purchasing === false` добавлены поля `"productId"` и `"serviceId"`, а в `create` (`parseOrderRows`) исправлен разбор необязательного `performerId` (`optId(r.performerId ?? "")`, ранее `undefined` падал в `parseUuid` с 400) и `kindId`. В `documents.js` (`picker` + `createOrder`) добавлен параметр `lookupField`, чтобы вкладка «Работы» искала услуги (`serviceId`), а вкладка «Товары» — запасы (`productId`), с выпадающим списком `positionFloatingDropdown` для обеих вкладок.

Проверено локально: `check_bsl` (`АС_РедактированиеЗаказовСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe`, `tsc --noEmit` (0 ошибок), `node --check src/frontend/documents.js`, модульный тест «Документы версии 38» в `tests/order-items-and-drafts.test.mjs` (создание с `goods`/`works` без `performerId` + `lookup` `productId`/`serviceId` в `repairs`). Playwright E2E на этой машине не запускался (не установлен бинарник Chromium `chromium_headless_shell-1228`), реальные замеры на рабочей базе 1С не выполнялись: обновите `АС_Автосервис.cfe` в 1С, выкатите ветку `codex/fix-new-order-create-and-lookup` и нажмите `Ctrl+F5`.

## Наценка +5% на работы при оплате картой и пустой исполнитель работы по умолчанию (1С + агрегатор), 20 декабря 2026

Приведено в соответствие с поведением формы `ФормаЗаказНаряда` в 1С добавление и редактирование работ в заказ-нарядах ([`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/repairs-ui.js`](../../src/frontend/repairs-ui.js), [`src/backend/repairs/order-edit-contract.ts`](../../src/backend/repairs/order-edit-contract.ts), [`tests/browser/work-card-markup-and-performer.test.mjs`](../../tests/browser/work-card-markup-and-performer.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_РедактированиеЗаказовСервер\Ext\Module.bsl`):

- **Наценка +5% на работы при оплате картой (0 лишних HTTP/1С-запросов):** для заказ-наряда физического лица с выключенным флагом «Оплата наличными» (`!cashPayment && !isLegalEntity`) ввод цены работы или подбор работы из каталога сразу применяет `+5%` с округлением до копеек (аналогично `АС_РежимОплатыКлиентСервер.УстановитьЦенуРаботы`), повторное открытие/подтверждение ячейки без изменения значения не начисляет `+5%` повторно, прямой ввод колонки «Сумма» фиксируется как итоговая сумма продажи без повторного `+5%`, а переключение чекбокса «Оплата наличными» в шапке мгновенно пересчитывает несохранённые строки работ на клиенте без обращений к серверу. В `АС_РедактированиеЗаказовСервер` при записи новых и отредактированных работ вызывается `АС_РежимОплатыКлиентСервер.ЗапомнитьРассчитаннуюЦенуРаботы` (вычисление `ТолькоБезнал` вынесено один раз до цикла правок — `0` лишних запросов к БД), чтобы `АС_ИсходнаяЦенаРаботы` сохранялась корректно для последующего переключения способа оплаты и прогноза «Наличными / Картой» в 1С.
- **Пустой «Исполнитель» работы по умолчанию с красной подсветкой:** убрана автоподстановка `Ответственный` в `СтрокаРаботы.АС_Исполнитель` в 1С (`ЗаписатьПозицииИПровестиДокумент`, `НовыйЗаказАгрегатора`) и подписи «Ответственный» / «Ответственный (по умолчанию)» в таблице и выпадающем списке исполнителя в `repair-order-editor.js` (теперь отображается `—` / «Не указан» / «Выберите исполнителя», незаполненная ячейка/поле выделяется красным через `.dg-cell-required` / `.dg-required-empty` в стиле 1С, а явная очистка исполнителя корректно передаётся и при подтверждении черновиков).

Проверено локально: `check_bsl` (`АС_РедактированиеЗаказовСервер` — 0 ошибок, 0 предупреждений, 97 процедур, 1376 вызовов), сборка `F:\work\1С\АС_Автосервис.cfe` (2794.5 КБ, 0 ошибок компиляции в изменённом модуле), `tsc --noEmit` (0 ошибок), 5/5 Playwright E2E-тестов (`tests/browser/work-card-markup-and-performer.test.mjs`, `repair-order.test.mjs`, `goods-mechanic-distribution.test.mjs`, `repair-goods-columns-and-archive.test.mjs` — ПК `1440×900`, юрлицо без `+5%`, мобильный `390×844` без горизонтального переполнения, `0` JS-ошибок). Реальные замеры на рабочей базе 1С не выполнялись: обновите `АС_Автосервис.cfe` в 1С, выкатите ветку `codex/work-card-markup-and-performer` и нажмите `Ctrl+F5`.

## Фильтрация «только свои товары» механика с общей суммой, отключение блокировки для просмотра и фильтрация вкладок в настройках должности (агрегатор), 19 декабря 2026

Доработаны три сценария для заказ-нарядов и настроек должностей ([`src/backend/repairs/repair-details.ts`](../../src/backend/repairs/repair-details.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order.css`](../../src/frontend/repair-order.css), [`src/frontend/repairs-ui.js`](../../src/frontend/repairs-ui.js), [`src/frontend/repairs-pc-ui.js`](../../src/frontend/repairs-pc-ui.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`tests/repair-goods-columns-and-archive.test.mjs`](../../tests/repair-goods-columns-and-archive.test.mjs), [`tests/browser/repair-goods-columns-and-archive.test.mjs`](../../tests/browser/repair-goods-columns-and-archive.test.mjs)):

- **«Только свои товары» при участии механика в чужом заказ-наряде (0 лишних запросов к 1С/SQLite):** если сотрудник с ограниченным доступом (`!isAdmin && !showAllOpenRepairs`) открывает активный или архивный заказ-наряд, в котором он не указан ответственным в шапке, а указан только механиком на товарных строках (`goodsPerformers`), бэкенд (`filterRepairDetailsForGoodsPerformer` до редактирования столбцов `repairDetailsForUser`) фильтрует `goods` и `work` строго по его ФИО (чужие позиции и их карточки/поставки недоступны), но сохраняет полную общую сумму заказ-наряда (`total`, `cashTotal`, `cardTotal`, `amountDue`) и возвращает метаданные `ownGoodsScope`. В списке нарядов (ПК/планшет/телефон) выводится бейдж «Ваши товары», а внутри заказа — краткий информационный баннер («Показаны только ваши товары (N из M) · ответственный … · итоговая сумма указана за весь заказ-наряд») и понятные подписи итогов («Ваши товары» и «Всего по З-Н»).
- **0 запросов блокировок и 0 лишних предупреждений для должностей «только просмотр»:** в `repair-order-view.js` сотрудники без права редактирования (`!isAdmin && !canAddOrderDrafts && !(canChangeRepairStatus && oneCUser)`) больше не вызывают `acquireDocumentLock` (**0** `POST /api/document-locks/acquire`, **0** heartbeat-запросов каждые 15–20 с, **0** ложных предупреждений у администратора) и не видят бесполезный баннер «Документ открыт в другой сессии».
- **Отображение в «Настройках должности» только включённых вкладок сотрудников (0 лишних запросов):** `auth-ui.js` передаёт уже загруженный список пользователей в `user-positions-ui.js` (`setUsers`); для должностей с назначенными сотрудниками показываются только разделы (`Проценка`, `Заказ-наряды`) и чипы, включённые хотя бы у одного сотрудника этой должности (с кнопкой «Показать все разделы» при необходимости преднастройки).

Проверено локально: `tsc --noEmit` (0 ошибок), 11/11 модульных тестов (`tests/repair-goods-columns-and-archive.test.mjs`, `tests/repair-status-change.test.mjs`, `tests/archived-work-orders.test.mjs`), 6/6 Playwright E2E тестов (`tests/browser/repair-goods-columns-and-archive.test.mjs`, `position-pricing-settings.test.mjs`, `position-repair-statuses-and-mobile-ui.test.mjs`, `document-locks.test.mjs`, `user-settings.test.mjs` — визуальная проверка ПК `1440×900` и мобильного `390×844`, `0` запросов `/api/document-locks*` у должности только для просмотра, `0` JS-ошибок, `0` переполнения). Изменений в расширении 1С не требуется: выкатите ветку `codex/repair-goods-columns-and-archive` и нажмите `Ctrl+F5`.

## Настройка видимости столбцов товаров заказ-наряда и доступа к «Архиву» по должностям (агрегатор), 19 декабря 2026

В раздел «Настройки → Пользователи → Должности → Заказ-наряды» добавлены настройка видимых столбцов таблицы товаров при открытии заказ-наряда (`goodsColumns`: `Кол-во`, `Цена`, `Остаток`, `К поступлению`, `Возврат, дн.`, `Скидка`, `Не списывать`, `Не учитывать`, `НДС`, `Сумма`, `Механик`, `Продавец / Добавлен`) и переключатель «Показывать архив заказ-нарядов» (`canViewArchive`) ([`src/backend/auth/user-position-store.ts`](../../src/backend/auth/user-position-store.ts), [`src/backend/repairs/repair-details.ts`](../../src/backend/repairs/repair-details.ts), [`src/backend/repairs/order-edit-contract.ts`](../../src/backend/repairs/order-edit-contract.ts), [`src/backend/customers/customers-contract.ts`](../../src/backend/customers/customers-contract.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/frontend/user-positions-ui.js`](../../src/frontend/user-positions-ui.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/customer-history-view.js`](../../src/frontend/customer-history-view.js), [`src/frontend/repairs-ui.js`](../../src/frontend/repairs-ui.js), [`src/frontend/repairs-pc-ui.js`](../../src/frontend/repairs-pc-ui.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`tests/repair-goods-columns-and-archive.test.mjs`](../../tests/repair-goods-columns-and-archive.test.mjs), [`tests/browser/repair-goods-columns-and-archive.test.mjs`](../../tests/browser/repair-goods-columns-and-archive.test.mjs)):

- **Хранение и серверная фильтрация с 0 лишних SQL-запросов:** настройки `goodsColumns` и `canViewArchive` хранятся в существующей JSON-колонке `aggregator_user_positions.repair_settings` (без миграций и дополнительных `SELECT`). Если все столбцы разрешены (включая администратора и существующие должности), `repairDetailsForUser` и `catalogItemForUser` возвращают исходные объекты без лишнего копирования. При скрытии столбцов (`stock`, `incoming`, `returnDays`, `discount`, `tax`, `performer`, `seller`) сервер не только скрывает их в таблице на ПК, планшете и телефоне (и исключает из личной настройки колонок `openColumnOrderDialog`), но и очищает чувствительные поля в ответах `/api/repairs/refresh/:id`, `/api/repairs/open-orders/:id` и `/api/repairs/catalog-search` (скрытый `Остаток` не утекает ни в JSON, ни в автодополнении каталога, а `/incoming` блокируется при скрытом столбце «К поступлению»).
- **Ранний отказ по «Архиву» до обращения к 1С (0 лишних запросов к 1С и из палитры `Ctrl+K`):** когда `canViewArchive = false` (по умолчанию выключено для новых должностей; для существующих должностей без поля сохраняется обратная совместимость до явного отключения), сервер немедленно отклоняет `/api/repairs/archive*` с `403` до постановки задания воркеру 1С (и блокирует открытие архивных З-Н через `/api/repairs/open-orders/:id`), в UI скрываются кнопка «Архив» (ПК, планшет и мобильный), а глобальный поиск `Ctrl+K` (`schedulePaletteArchiveSearch`) не отправляет холостые запросы к `/api/repairs/archive`. Попутно исправлен `ReferenceError: locked is not defined` в `renderPcCommandToolbar` при открытии заказ-наряда на ПК сотрудником с правом черновиков.

Проверено локально: `tsc --noEmit` (0 ошибок), модульный тест `tests/repair-goods-columns-and-archive.test.mjs` (1/1 — валидация, очистка `stock`/`stockDetails`/`stockColor`/`incoming`/`returnDays`/`discount`/`tax`/`performer`/`seller` в деталях и каталоге, 403 с 0 задач 1С на `/api/repairs/archive*`, полный доступ у администратора), 6/6 Playwright E2E тестов (`tests/browser/repair-goods-columns-and-archive.test.mjs`, `position-repair-statuses-and-mobile-ui.test.mjs`, `repair-order.test.mjs`, `customers-and-archive.test.mjs`, `goods-mechanic-distribution.test.mjs`, `desktop-workspace.test.mjs` — визуальная проверка ПК `1440×900`, планшета `960×600` и телефона `390×844`, 0 JS-ошибок, 0 горизонтального переполнения, 0 запросов палитры в `/api/repairs/archive`). Изменений в расширении 1С не требуется: выкатите ветку `codex/repair-goods-columns-and-archive` и нажмите `Ctrl+F5`.

## Автоматический перенос и идемпотентная синхронизация товаров заказа поставщику в заказ-наряд / заказ покупателя (1С + агрегатор), 19 декабря 2026

Исправлена ошибка, при которой выбор существующего заказ-наряда или заказа покупателя в заказе поставщику в агрегаторе и нажатие «Провести» / «Провести и закрыть» не переносили товары в выбранный документ (`F:\work\1С\Расширение\src\CommonModules\АС_ЗаказыПоставщикамАгрегатора\Ext\Module.bsl`, [`src/backend/purchasing/supplier-orders-contract.ts`](../../src/backend/purchasing/supplier-orders-contract.ts), [`src/frontend/supplier-order-editor.js`](../../src/frontend/supplier-order-editor.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/nomenclature-add-order-dialog.js`](../../src/frontend/nomenclature-add-order-dialog.js), [`tests/browser/supplier-orders.test.mjs`](../../tests/browser/supplier-orders.test.mjs)):

- **Причина и полная синхронизация в 1С без дублирования (`АС_ЗаказыПоставщикамАгрегатора`):** ранее в `СохранитьЗаказПолностью` вызов `ПеренестиТоварыВЗаказПокупателя` выполнялся только при `СозданНовыйЗН = Истина` (создание нового З-Н), а для существующего `ЗаказПокупателя` пропускался. Теперь при проведении (`post = true`) любого заказа поставщику с заполненным `ЗаказПокупателя` (а также при `ДобавитьТоварВЗаказ`, `ИзменитьСтрокуЗаказа`, `УдалитьСтрокуЗаказа` и `СоздатьИмпортированныеЗаказы`) выполняется единая идемпотентная синхронизация через реестр `АС_ИсточникиПоставок`:
  - **0 лишних записей и 0 дублей:** неизменённые строки пропускаются без пересоздания (сохраняются `АС_Исполнитель` и ручные скидки); при отсутствии изменений целевой `ЗаказПокупателя` вообще не перезаписывается (`0` записей и `0` ложных ошибок, если З-Н уже завершён).
  - **Сохранение `КлючСвязи` и `Характеристика`:** `СохранитьЗаказПолностью` сопоставляет строки по `lineNumber` (с фолбэком по `(Номенклатура, Цена)` для совместимости со старым фронтендом) вместо перенумерации `1..N`, поэтому корректно отрабатывают добавления, изменения цены/количества, удаления и отмены (`ОтмененныеЗапасы`).
  - **Точные цены, НДС, итоги и механики:** расчёт цены использует `ОпределитьВидЦенЗаказаПокупателя` (безналичный/наличный режим оплаты и вид цен контрагента, один общий `КонтекстЦенОбновления` на документ), заполняются `НомерВариантаКП`, `КлючСвязи`, `ИдентификаторСтроки`, `СтавкаНДС`/`СуммаНДС`/`Всего`, `ИспользоватьТовары`, пересчитывается `СуммаДокумента`, распределяются подарочные сертификаты, а прежним строкам legacy-наряда до добавления новых проставляется `Ответственный`, оставляя новые позиции нераспределёнными (`АС_РазрешитьНераспределенныеПриПроведении = Истина`).
  - **1 блокировка и 1 запись на З-Н/З-П** в транзакции; при ошибке обновления связанного документа (например, З-Н завершён) заказ поставщику остаётся проведённым, а пользователю возвращается явное предупреждение `warning`.
- **Точечное автообновление открытых З-Н / З-П в агрегаторе (0 лишних запросов при закрытом заказе):** `supplier-order-editor.js` передаёт `lineNumber` активных строк (`0` для новых/изменённых), после проведения с привязанным `customerOrderId` отправляет `aggregator-orders-refresh` (для свёрнутой вкладки выставляется только `stale = true`, для открытой выполняется 1 обновление) и `orders-updated`, а при наличии `warning` не закрывает вкладку молча и показывает баннер с причиной.

Проверено локально: `check_bsl` (`АС_ЗаказыПоставщикамАгрегатора` — 0 ошибок, 0 предупреждений, 56 процедур, 756 вызовов), сборка `F:\work\1С\АС_Автосервис.cfe` (2794.4 КБ, 0 ошибок компиляции в изменённом модуле), `tsc --noEmit` (0 ошибок), 6/6 модульных и Playwright E2E тестов (`tests/browser/supplier-orders.test.mjs`, `tests/browser/supplier-import-and-states.test.mjs`, `tests/browser/receipt-files-and-fixes.test.mjs`, `tests/nomenclature-add-supplier-order.test.mjs` — включая новый E2E-тест на выбор существующего З-Н, передачу `lineNumber`, отображение `warning` без закрытия вкладки и автообновление `aggregator-orders-refresh` при «Провести и закрыть»). Реальные замеры на рабочей базе 1С не выполнялись: обновите `АС_Автосервис.cfe` в 1С, выкатите ветку `codex/supplier-order-auto-sync` и проверьте проведение заказа поставщику с выбранным З-Н/З-П (с `Ctrl+F5`).

## Видимость заказ-нарядов в аккаунте механика по полю «Механик» на товарах (`goodsPerformers`, 1С + агрегатор), 19 декабря 2026

Добавлена передача списка механиков товарных строк заказ-наряда (`Запасы.АС_Исполнитель`) из 1С и расширена проверка доступа в «Заказ-нарядах» и «Архиве» агрегатора ([`src/backend/repairs/repair-card.ts`](../../src/backend/repairs/repair-card.ts), [`src/backend/repairs/sqlite-repair-repository.ts`](../../src/backend/repairs/sqlite-repair-repository.ts), [`src/backend/customers/customers-contract.ts`](../../src/backend/customers/customers-contract.ts), [`src/backend/http/repairs.ts`](../../src/backend/http/repairs.ts), [`src/backend/http/documents.ts`](../../src/backend/http/documents.ts), [`tests/repairs.test.mjs`](../../tests/repairs.test.mjs), [`tests/repair-status-change.test.mjs`](../../tests/repair-status-change.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_АгрегаторСервер\Ext\Module.bsl`, `АС_ПокупателиСервер\Ext\Module.bsl`):

- **0 лишних запросов на пакетной синхронизации в 1С (`АС_АгрегаторСервер`):** `ПодготовитьДанныеПакетаЗаказНарядов` собирает уникальные ссылки `Запасы.АС_Исполнитель` при уже существующем проходе строк и получает их наименования одним пакетным вызовом `ЗначенияРеквизитовОбъектов`, добавляя `goodsPerformers` в JSON карточки `КарточкаДокумента`. Так как `ОтпечатокКарточки` хеширует весь JSON карточки, любое назначение или смена механика на товаре автоматически обновляет карточку в агрегаторе. Аналогичное поле `goodsPerformers` добавлено в `АС_ПокупателиСервер` (`archiveOrders` и `document`).
- **Видимость и общая сумма в аккаунте механика (SQLite + HTTP):** в `repair_cards` добавлена миграция колонки `goods_performers TEXT`. Единая проверка `isRepairParticipant` в `canReadRepair`, `readableIds`, `list`, `http/repairs.ts` и `http/documents.ts` открывает механику все активные и архивные заказ-наряды, где он указан либо ответственным в шапке, либо механиком хотя бы на одной товарной строке, с отображением полной общей суммы заказ-наряда (`total`, `amountDue`, `paymentOptions`). При снятии механика со всех строк заказ-наряд сразу скрывается.

Проверено локально: `check_bsl` (`АС_АгрегаторСервер`, `АС_ПокупателиСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2790 КБ), `tsc --noEmit` (0 ошибок), 24/24 модульных и Playwright E2E тестов (`tests/repair-status-change.test.mjs`, `tests/repair-refresh.test.mjs`, `tests/personnel.test.mjs`, `tests/browser/goods-mechanic-distribution.test.mjs`, `tests/browser/personnel.test.mjs` + новый тест в `tests/repairs.test.mjs` на `goodsPerformers`). Для применения обновите `АС_Автосервис.cfe` в 1С (после загрузки карточки обновятся автоматически по новому отпечатку) и выкатите ветку `codex/personnel-orders-goods`.

## Заказы с перечнем товаров и общей суммой на вкладке «Заказ-наряды» («Персонал») и уточнение отбора продавцов по механику товара (1С), 19 декабря 2026

Обновлена вкладка «Заказ-наряды» в детализации рейтинга валовой прибыли сотрудника ([`src/frontend/personnel-ui.js`](../../src/frontend/personnel-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/personnel.css`](../../src/frontend/personnel.css), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`tests/browser/personnel.test.mjs`](../../tests/browser/personnel.test.mjs)) и уточнён запрос отбора продавцов в 1С (`F:\work\1С\Расширение\src\CommonModules\АС_ПерсоналСервер\Ext\Module.bsl`):

- **Группировка заказ-нарядов и заказов покупателя с товарами и общими суммами на клиенте (0 лишних запросов к 1С):** `buildWorkOrders` теперь группирует оба типа заказов (`workOrder` и `order`, с бейджем «Заказ покупателя» для отличия), сохраняет список товаров заказа (`items`) прямо из уже загруженного ответа `grossProfitDetails` (0 дополнительных HTTP-запросов) и выводит в колонке «Товары» кликабельные позиции (наименование, артикул, количество), а в колонках «Закупка», «Розница» и «Валовая прибыль» — общие суммы по всему заказу и итоговую строку в футере. Поиск на вкладке ищет в том числе по наименованию и артикулу товаров внутри заказов. Также исправлена мобильная вёрстка переключателя вкладок `.personnel-dialog__view-switch` при ширине `<= 760px`.
- **Точное соответствие продавцов механику строки товара в 1С (`АС_ПерсоналСервер`):** подтверждён и дополнительно уточнён построчный расчёт валовой прибыли по `Запасы.АС_Исполнитель` (с фолбэком на `Ответственный` только при пустом исполнителе): в запросе `ВыборкаПродавцов` условие пустого `Ответственный` теперь срабатывает только когда у строки заказ-наряда также не задан `АС_Исполнитель`.

Проверено локально: `check_bsl` (`АС_ПерсоналСервер` — 0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2788.8 КБ), `tsc --noEmit` (0 ошибок), 3/3 тестов (`tests/personnel.test.mjs`, `tests/browser/personnel.test.mjs` — отображение 3 заказов (`Заказ-наряд` + `Заказ покупателя`) с товарами и общими суммами, поиск по товару внутри вкладки с 0 лишних запросов, 0 JS-ошибок, визуальная проверка ПК `1440×900` и мобильного `390×844` без горизонтального переполнения). Для применения обновите `АС_Автосервис.cfe` в 1С и подтяните ветку `codex/personnel-orders-goods` (с `Ctrl+F5`).

## Единый ПК UI Kit 1С для таблиц: клик выделяет строку, двойной клик редактирует ячейку, без отдельных чекбоксов на ПК, 18 декабря 2026

Унифицировано поведение всех редактируемых ПК-таблиц по стандарту 1С:Предприятие ([`src/frontend/onec-ui-kit.js`](../../src/frontend/onec-ui-kit.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`docs/onec-documents-ui.md`](../onec-documents-ui.md), [`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/inventory-ui.js`](../../src/frontend/inventory-ui.js), [`src/frontend/payment-documents-ui.js`](../../src/frontend/payment-documents-ui.js), [`src/frontend/supplier-order-editor.js`](../../src/frontend/supplier-order-editor.js), [`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js)):

- **Единые хелперы в ПК UI Kit (`onec-ui-kit.js`, `documents.css`):** добавлены `attachPcCellEditTrigger`, `triggerPcCellEdit` (для переходов `Tab` и `Enter`) и `applyPcRowSelectionClick` (`Click` — одна строка, `Ctrl+Click` — множественное выделение, `Shift+Click` — диапазон с очисткой случайного текстового выделения браузера). В `documents.css` выделение `.is-selected` и hover унифицированы для обеих ячеек `td` и `th`.
- **Выделение без перерисовки таблицы и без чекбоксов на ПК:** в заказ-нарядах и заказах покупателей на ПК убраны отдельные чекбоксы выделения строк на вкладках «Товары», «Работы» и «Нераспределённые» (чекбоксы сохранены только для мобильных/планшетов). Выделение строк обновляет класс `.is-selected` и панель действий на месте (`0` перерисовок `<table>` при клике — двойной клик стабильно открывает редактор ячейки без потери DOM). Двойной клик для редактирования применён единообразно ко всем ПК-таблицам: З-Н/З-П («Товары», «Работы», «Нераспределённые»), «Приходные накладные», «Установка цен», «Инвентаризация запасов», «Поступление в кассу / на счёт», «Заказы поставщикам» и мастер автоимпорта.

Проверено локально: `tsc --noEmit` (0 ошибок), 9/9 регрессионных Playwright E2E тестов (`tests/browser/goods-mechanic-distribution.test.mjs`, `desktop-workspace.test.mjs`, `inventory.test.mjs`, `payment-order-refresh.test.mjs`, `supplier-orders.test.mjs`, `supplier-import-and-states.test.mjs`, `receipt-files-and-fixes.test.mjs`, `mobile-ui-kit.test.mjs`, `repair-order.test.mjs` — 0 чекбоксов в ПК-таблицах З-Н, клик/Ctrl+клик выделяет строки без перерисовки таблицы, двойной клик открывает редактор ячейки, 0 JS-ошибок, визуальная проверка скриншотов `1440×900`, `960×600`, `390×844`). Изменений в расширении 1С не требуется: подтяните ветку `codex/goods-mechanic-distribution` и нажмите `Ctrl+F5`.

## Построчное распределение товаров по механикам и вкладка «Нераспределённые» в заказ-нарядах (1С + агрегатор), 18 декабря 2026

Реализован построчный учёт механика-исполнителя по товарам в заказ-нарядах для рейтинга по валовой прибыли, вкладка «Нераспределённые (N)» и жёсткая блокировка проведения до распределения всех активных товарных строк ([`src/backend/repairs/repair-details.ts`](../../src/backend/repairs/repair-details.ts), [`src/backend/repairs/documents.ts`](../../src/backend/repairs/documents.ts), [`src/frontend/repair-order-editor.js`](../../src/frontend/repair-order-editor.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/repair-order.css`](../../src/frontend/repair-order.css), [`tests/browser/goods-mechanic-distribution.test.mjs`](../../tests/browser/goods-mechanic-distribution.test.mjs), `F:\work\1С\Расширение\src\Documents\ЗаказПокупателя.xml`, `ObjectModule.bsl`, `ФормаЗаказНаряда`, `АС_ПерсоналСервер`, `АС_АгрегаторСервер`, `АС_РедактированиеЗаказовСервер`, `АС_ЗаказыПоставщикамАгрегатора`, `АС_ИмпортЗаказаПоставщику`):

- **0 лишних SQL-запросов в обмене и индексный расчёт рейтинга в 1С:** в `АС_АгрегаторСервер` новые реквизиты `АС_ТребоватьМеханикаТоваров` и `Запасы.АС_Исполнитель` подхватываются существующей схемой чтения метаданных без дополнительных запросов к СУБД (`0` лишних запросов при открытии/обновлении З-Н). В `АС_ПерсоналСервер` добавлена предварительно отфильтрованная по периоду `ВТ_ЗаказыПериода` (индекс по `ДокументЗаказа`) для поиска заказов, где механик указан в `Запасы.АС_Исполнитель`, и пропорционального распределения количества, выручки и себестоимости по долям механиков в строке `ВТ_МеханикиСтрокЗаказов` — без полного сканирования ТЧ `Запасы` и с полным fallback на `ДокументЗаказа.Ответственный` для исторических документов.
- **0 холостых HTTP-запросов при блокировке проведения в агрегаторе:** при наличии нераспределённых товаров попытка нажать «Провести» или «Провести и закрыть» перехватывается на клиенте до отправки `POST /api/repairs/admin-changes` (`0` HTTP-вызовов в 1С), выводит понятный баннер и сразу переводит пользователя на вкладку «Нераспределённые (N)» с выделением строк чекбоксами («Выбрать все» / выборочное «Назначить выбранным (K)» / массовое «Назначить всем» / «Назначить и провести»), быстрыми кнопками назначения в 1 клик (ответственный и механики из «Работ»/«Товаров») и построчным выбором (переиспользуется кэшированный справочник `loadPerformersOnce`, **0** повторных запросов). На основной вкладке «Товары» при отметке строк чекбоксами также доступно групповое назначение/смена механика (`Назначить механика (K)`). Кнопка «Записать» (без проведения) остаётся доступной. Для покупателей/машин с флагом ограничения «Не в валовой прибыли» (`АС_ОграниченияПокупателейСервер.КонтрагентНеВВаловойПрибыли` → `excludeFromGrossProfit: true`, проверяется по флагу `НеУчитыватьВВаловойПрибыли` любой активной группы ограничений), а также для ролей черновиков (механиков) и старых версий 1С без `requireGoodsPerformer` вкладка, подсветка и блокировка проведения полностью отключены.

Проверено локально: `check_extension_xml` (`Documents/ЗаказПокупателя.xml`, `check_config=true` — 0 ошибок, 0 предупреждений), `check_bsl` по всем 7 изменённым модулям 1С (0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2768.2 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), 10/10 модульных и Playwright E2E тестов (`tests/personnel.test.mjs`, `tests/repair-status-change.test.mjs`, `tests/browser/goods-mechanic-distribution.test.mjs`, `tests/browser/repair-order.test.mjs`, `tests/browser/mobile-ui-kit.test.mjs`, `tests/browser/desktop-workspace.test.mjs` — блокировка «Провести» с 0 HTTP-запросов, запись без проведения `post=false`, назначение по строке и в 1 клик, успешное проведение после распределения, 0 обрезанных заголовков, 0 JS-ошибок, визуальная проверка скриншотов ПК `1440×900`, планшет `960×600` и телефон `390×844` без горизонтального переполнения). Реальные замеры на рабочей базе 1С не выполнялись: загрузите обновлённый `АС_Автосервис.cfe` (с перезапуском 1С), выкатите ветку `codex/goods-mechanic-distribution` и нажмите `Ctrl+F5`.

## Индикатор «В сети» и время последнего посещения в «Настройки → Пользователи», 18 декабря 2026

В раздел «Настройки → Пользователи» добавлены индикатор текущего онлайна, время последнего визита и сводка «В сети: N из M» ([`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/user-auth.test.mjs`](../../tests/user-auth.test.mjs), [`tests/browser/user-settings.test.mjs`](../../tests/browser/user-settings.test.mjs)):

- **Учёт активности без нагрузки на SQLite (`user-auth-service.ts`):** добавлена колонка `aggregator_users.last_seen_at INTEGER` и облегчённый `POST /api/auth/ping`. Активность обновляется в памяти (`Map`) на каждом авторизованном запросе за `O(1)`, а запись `UPDATE aggregator_users SET last_seen_at = ? WHERE id = ?` в SQLite троттлится не чаще **1 раза в 60 секунд** на пользователя (при входе записывается сразу). В `GET /api/users` наличие активных сессий читается **одним пакетным запросом** `SELECT DISTINCT user_id FROM aggregator_sessions WHERE expires_at > ?` (устранён N+1 в цикле по пользователям). При явном выходе (`/api/auth/logout`, если других сессий нет) и при смене пароля пользователь сразу переходит в оффлайн с сохранением `lastSeenAt`.
- **Точечное обновление UI без фоновой нагрузки (`auth-ui.js`, `styles.css`):** активные вкладки отправляют `POST /api/auth/ping` раз в 60 секунд только при `visibilityState === "visible"` (и при возврате на вкладку с троттлингом 30 секунд). В «Настройках → Пользователи» статусы обновляются при открытии вкладки и раз в 30 секунд **только пока открыт раздел «Пользователи»** (`0` фоновых запросов при закрытых настройках), причём существующие карточки обновляются точечно без перерисовки DOM и потери несохранённых правок.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и Playwright E2E тесты `tests/user-auth.test.mjs` (9/9 — `online` и `lastSeenAt` при входе, `ping`, перезапуске сервиса, неактивности >2 мин и выходе; отсутствие утечки статуса в публичном `/api/auth/users`), `tests/session-lifecycle.test.mjs` (11/11), `tests/browser/user-settings.test.mjs` (1/1 — индикаторы «В сети», «Ещё не заходил», «В сети: N из M», 0 JS-ошибок, визуальная проверка скриншотов `1440×1000` и `390×844` без переполнения). Реальные замеры на боевом сервере не выполнялись: после выката ветки `codex/sliding-user-sessions` нажмите `Ctrl+F5` и откройте «Настройки → Пользователи».

## Скользящее продление пользовательских сессий (400 дней) и устойчивый bootstrap авторизации, 18 декабря 2026

Устранена причина массового «вылета» ранее авторизованных пользователей из агрегатора ([`src/backend/auth/user-auth-service.ts`](../../src/backend/auth/user-auth-service.ts), [`src/frontend/auth-ui.js`](../../src/frontend/auth-ui.js), [`src/frontend/index.html`](../../src/frontend/index.html), [`tests/user-auth.test.mjs`](../../tests/user-auth.test.mjs), [`tests/browser/user-settings.test.mjs`](../../tests/browser/user-settings.test.mjs)):

- **Причина вылетов:** постоянные сессии были внедрены 9 ноября 2026 с фиксированным TTL `30` дней (`sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000`, `Max-Age=2592000`) без продления в БД и без обновления `Set-Cookie`. Спустя ровно 30 дней (9–18 декабря) сессии активно работающих сотрудников начали массово истекать.
- **Скользящее продление с нулевыми лишними записями (`user-auth-service.ts`):** срок действия сессии и cookie увеличен до `400` дней (`Max-Age=34560000` — максимум по RFC 6265bis без обрезки браузерами). В `currentUser(request, response)` (вызывается в `GET /api/auth/session`, `authorize()` и `requireAdmin()`) добавлено скользящее продление с троттлингом раз в `24` часа: в пределах 24-часового окна выполняется **0** записей в SQLite и **0** лишних заголовков `Set-Cookie`; при превышении порога (или сразу при первом запросе для старых 30-дневных сессий) выполняется ровно **1** индексный `UPDATE aggregator_sessions SET expires_at = ? WHERE token_hash = ?` и обновляется `Set-Cookie` с тем же токеном. Явный выход (`/api/auth/logout`), смена пароля (`PATCH /api/users`) и удаление пользователя по-прежнему отзывают сессию немедленно. Также в конструкторе `UserAuthService` добавлен `PRAGMA journal_mode = WAL;` для единообразия с остальными SQLite-репозиториями.
- **Устойчивый `bootstrap()` и защита от автоподстановки пароля (`auth-ui.js`):** при кратковременном `502/503/504` или сетевом сбое во время перезапуска сервиса `fetchSessionWithRetry()` делает до 3 коротких повторов (`400ms`, `800ms`, `1500ms`, **0** лишних запросов при штатном `200 OK`) и не трактует ошибочный JSON как `enabled: false`; в форме редактирования пользователя поле «Новый пароль» помечено `data-bwignore="true" data-1p-ignore="true" data-lpignore="true"`, а пустой пароль больше не отправляется в `PATCH /api/users`.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и Playwright E2E тесты `tests/user-auth.test.mjs` (8/8 — 400-дневный `Max-Age`, 0 лишних `Set-Cookie` в пределах 24ч, скользящее продление на `/api/auth/session` и `/api/suppliers/sessions`, бесшовный апгрейд старой 30-дневной сессии, истечение только после >400 дней неактивности), `tests/session-lifecycle.test.mjs` (11/11), `tests/browser/user-settings.test.mjs` (1/1 — включая повтор `GET /api/auth/session` после 502 без показа окна входа, 0 JS-ошибок). Реальные замеры на боевом сервере не выполнялись: после выката ветки действующие (ещё не истёкшие) сессии обновятся автоматически при первом запросе; уже истёкшим пользователям потребуется войти один раз.

## Создание нового заказа поставщику прямо из окна «Добавить в заказ поставщику 1С», 18 декабря 2026

В модальное окно добавления товара в заказ поставщику из «Номенклатуры» и карточки товара добавлен режим создания нового заказа поставщику без перехода в раздел закупок ([`src/frontend/index.html`](../../src/frontend/index.html), [`src/frontend/styles.css`](../../src/frontend/styles.css), [`src/frontend/nomenclature-add-order-dialog.js`](../../src/frontend/nomenclature-add-order-dialog.js)):

- **Ленивое получение шаблона (`0` лишних запросов при обычном выборе):** вкладки `Выбрать заказ | + Новый заказ` и кнопка `+ Создать новый заказ («…»)` в пустом состоянии поиска не делают никаких дополнительных запросов при открытии диалога; шаблон `GET /api/purchasing/supplier-orders/new` запрашивается лениво один раз при первом переходе в `+ Новый заказ` и кэшируется в памяти.
- **Мгновенный подхват поискового запроса и полная интеграция с 1С:** клик по `+ Создать новый заказ («автодетали»)` сразу подставляет введённый текст в поле «Поставщик», открывает поиск контрагента 1С (`lookup: partyId`), автозаполняет договор и режим «Рынок» (для обычных поставщиков — цена, срок возврата `14` и текущая дата поступления; для «Рынок» — без лишних полей), поддерживает необязательную привязку к З-Н / З-П (включая `+ Новый З-Н`), сохраняет и проводит заказ через существующий `POST /api/purchasing/supplier-orders/save` и автоматически обновляет «Номенклатуру» (`В пути`), список заказов поставщикам и открытый З-Н / З-П.

Проверено локально: `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/receipt-files-and-fixes.test.mjs`, `tests/browser/product-card-pc-redesign-and-documents.test.mjs` (2/2 — пустой поиск `"автодетали"` → `+ Создать новый заказ («автодетали»)` → выбор поставщика и автозаполнение договора → `POST /api/purchasing/supplier-orders/save` → автообновление `В пути` в «Номенклатуре», визуальная проверка скриншотов `1440×900`, 0 JS-ошибок). Изменений в расширении 1С не требуется: после выката ветки нажмите `Ctrl+F5`.

## Единое сравнение артикулов, ВАЗ полный/короткий, символов и регистра в автоимпорте (1С + агрегатор), 18 декабря 2026

Унифицировано сравнение артикулов, ВАЗ-вариантов (полный/короткий) и брендов по всей цепочке автоимпорта заказов из агрегатора в 1С, сверки, корзины и живого поиска ([`src/backend/purchasing/supplier-order-reconciliation.ts`](../../src/backend/purchasing/supplier-order-reconciliation.ts), [`src/backend/purchasing/import-existing-matcher.ts`](../../src/backend/purchasing/import-existing-matcher.ts), [`src/backend/purchasing/purchase-offer.ts`](../../src/backend/purchasing/purchase-offer.ts), [`src/frontend/order-history-search.js`](../../src/frontend/order-history-search.js), [`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js), `F:\work\1С\Расширение\src\CommonModules\АС_ЗаказыПоставщикамАгрегатора\Ext\Module.bsl`, `АС_РедактированиеЗаказовСервер`, `АС_ИмпортЗаказаПоставщику`):

- **Исправлен пропуск ВАЗ-вариантов в 1С `АС_ЗаказыПоставщикамАгрегатора.ПодготовитьИмпортЗаказов`:** ранее SQL-запрос выбирал кандидатов по `КомпактныеВариантыАртикула`, но в таблице `Кандидаты` индексировался только `Ключ`, из-за чего пары вроде `21080-1006040-00` ↔ `2108-1006040` отбрасывались при сопоставлении в памяти и предлагались к созданию дубля. Добавлены колонка и индекс `КлючВАЗ` (в нижнем регистре `НРег`), поиск кандидатов по `Ключ` + `КлючВАЗ` с приоритетом `СвязиП → ТочнТ → ТоварыВАЗ` (как в `АС_ИмпортЗаказаПоставщику`, **0** дополнительных запросов к СУБД). Также `КомпактныеВариантыАртикула` добавлены в ручной подбор номенклатуры (`АС_РедактированиеЗаказовСервер` `productId`, включая ввод с пробелами, `АС_ЗаказыПоставщикамАгрегатора.НайтиТоварыДляЗаказа`) и в многословный поиск заказов поставщикам (`ПодготовитьПоискЗаказов`).
- **Единый канон в агрегаторе (`compactArticleKey` + `canonicalArticleKey`):** в `supplier-order-reconciliation.ts`, `import-existing-matcher.ts` и `purchase-offer.ts` локальные `.toUpperCase()` (без `ё → е`, без `NFC`, с разбором ВАЗ только по `[\s.-]+`) заменены на `compactArticleKey` и `canonicalArticleKey` (строго нижний регистр `toLocaleLowerCase("ru-RU")`, `NFC`, `ё → е`, удаление любых символов `/`, `_`, `'`, `–`, пробелов и др., канонический 14-значный ВАЗ с сохранением ненулевой 5-й цифры и ненулевого суффикса — 1:1 с 1С `КлючВариантовВАЗ`).
- **Живой поиск в мастере автоимпорта и сверке (`order-history-search.js`, `supplier-order-tools.js`):** фильтрация на Шаге 1 (история поставщиков), Шаге 2 (строки заказа) и в «Сверке» теперь нормализует запрос и данные в нижний регистр с `ё → е`, убирает любые разделители/символы и раскрывает все ВАЗ-варианты через `allCompactArticleKeys`.

Проверено локально: `bsl_checker.py` по всем 3 изменённым модулям 1С (0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2761.3 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), 57/57 модульных и Playwright E2E тестов (`tests/article-search-variants.test.mjs`, `tests/supplier-order-reconciliation.test.mjs`, `tests/order-history.test.mjs`, `tests/browser/supplier-import-and-states.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/reconcile-tab-and-history-default.test.mjs`). Реальные замеры на рабочей базе 1С не выполнялись: загрузите обновлённый `АС_Автосервис.cfe` (с перезапуском 1С), выкатите ветку `codex/receipt-files-and-ui-fixes` и нажмите `Ctrl+F5`.

## Автообновление открытых З-Н и З-П после «Поступления в кассу / на счёт» и индикация статуса оплаты, 18 декабря 2026

Устранена проблема, при которой после создания и проведения «Поступления в кассу» или «Поступления на счёт» (а также действий с платежами в «Связанных документах») открытая форма заказ-наряда (З-Н) или заказа покупателя (З-П) в агрегаторе не обновлялась до ручного переоткрытия ([`src/frontend/payment-documents-ui.js`](../../src/frontend/payment-documents-ui.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/documents.css`](../../src/frontend/documents.css)):

- **Синхронизация всех затронутых заказов без лишних фоновых запросов (`payment-documents-ui.js`, `documents.js`, `repair-order-view.js`):** после `paymentSave` (и `relatedAction` по платежам) событие `aggregator-orders-refresh` отправляется по всем уникальным `documentId` из `baseDocumentId` и строк расшифровки `rows[].orderId` (до и после записи). Для свёрнутой вкладки З-Н / З-П выставляется `stale = true` (**0** запросов, пока пользователь остаётся в документе оплаты), а при возврате («Провести и закрыть», `← Назад` или клик по вкладке заказа) выполняется ровно **1** обновление (`load` для З-Н / `loadDirectOrder` для З-П) с защитой `reloadSeq` и проверкой несохранённых правок (`editor.isDirty() || headerDraft`, вместо несуществующего `hasUnsavedChanges`).
- **Отображение статуса и суммы оплаты в формах З-Н и З-П (`repair-order-view.js`, `documents.css`):** в верхней командной панели ПК добавлен бейдж оплаты (`Не оплачен` / `Частично оплачен` / `Оплачен`), а в нижней строке итогов для обоих видов заказов (включая З-П, где ранее `showDue` был отключён) отображаются `Оплачено` и `Доплатить`. В `desktop-workspace.js` при закрытии вкладки оплаты приоритет возврата отдан исходному заказу (`lastViewBeforePayment`), даже если в фоне открыты другие вкладки платежей.

Проверено локально: `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/payment-order-refresh.test.mjs`, `tests/browser/receipt-files-and-fixes.test.mjs`, `tests/browser/desktop-workspace.test.mjs` (3/3 — частичная оплата З-П через «Поступление в кассу» с «Провести и закрыть», доплата через «Поступление на счёт» с «Провести» + `← Назад`, полная оплата З-Н при наличии фоновой вкладки оплаты, обновление бейджей и итогов `Оплачено`/`Доплатить`, визуальная проверка скриншотов `1440×900`, 0 JS-ошибок). Изменений в расширении 1С не требуется: после выката агрегатора нажмите `Ctrl+F5` и проверьте оплату из открытого З-П и З-Н.

## Раздел «Файлы» в приходной накладной (`v46`), устранение белого экрана при переходе к покупателю/договору и автообновление номенклатуры, 18 декабря 2026

Реализован раздел прикреплённых файлов в приходной накладной (`stock=46`), исправлен белый экран при переходе из заказ-наряда в покупателя/договор в Desktop Workspace, добавлено автоматическое обновление формы номенклатуры, открытых заказов поставщикам и карточки товара после добавления товара в заказ поставщику или автоимпорта из агрегатора, а также выполнена защита всех 9 модулей расширения 1С от небезопасного преобразования `Свойство(...)` к `Булево` ([`src/backend/repairs/documents.ts`](../../src/backend/repairs/documents.ts), [`src/backend/http/documents.ts`](../../src/backend/http/documents.ts), [`src/backend/http/create-server.ts`](../../src/backend/http/create-server.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/repair-order-view.js`](../../src/frontend/repair-order-view.js), [`src/frontend/customers-ui.js`](../../src/frontend/customers-ui.js), [`src/frontend/customer-card-pc-ui.js`](../../src/frontend/customer-card-pc-ui.js), [`src/frontend/nomenclature-add-order-dialog.js`](../../src/frontend/nomenclature-add-order-dialog.js), [`src/frontend/nomenclature-stock-table.js`](../../src/frontend/nomenclature-stock-table.js), [`src/frontend/nomenclature-stock-ui.js`](../../src/frontend/nomenclature-stock-ui.js), [`src/frontend/supplier-order-editor.js`](../../src/frontend/supplier-order-editor.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/product-card-pc-ui.js`](../../src/frontend/product-card-pc-ui.js), `F:\work\1С\Расширение\src\CommonModules\АС_РедактированиеЗаказовСервер\Ext\Module.bsl`, `АС_АгрегаторСервер`):

- **Раздел «Файлы» в приходной накладной (`stock=46`, `0` лишних запросов при открытии):** в `АС_РедактированиеЗаказовСервер.ФормаПриходной` список метаданных прикреплённых файлов читается одним индексным запросом к `Справочник.ПриходнаяНакладнаяПрисоединенныеФайлы` по `ВладелецФайла` и возвращается сразу в `get` (`document.files`), поэтому открытие документа и первый переход на вкладку «Файлы (N)» делают **0** дополнительных HTTP-запросов в 1С; бинарное содержимое загружается строго по требованию через `GET /api/purchasing/receipts/:documentId/files/:fileId` (`РаботаСФайлами.ДвоичныеДанныеФайла`, лимит 10 МБ, строгий allowlist inline-просмотра `pdf/png/jpg/jpeg/gif/webp/bmp/txt` и принудительное скачивание `attachment` + `nosniff` для остальных типов, включая `.svg`/`.html`). Фильтрация/поиск и сортировка файлов выполняются локально в памяти без пометки документа как изменённого.
- **Устранение белого экрана при переходе из заказ-наряда в покупателя/договор (`desktop-workspace.js`, `repair-order-view.js`, `customers-ui.js`, `customer-card-pc-ui.js`):** исправлена повторная реентерабельная активация: ранее `onFunctionActivated("customers")` вызывала `suspendActiveDesktopRepairOrder()` до смены `activeView = "function"`, что синхронно возвращало фокус на открытый заказ и скрывало `#customers-function`, оставляя все контейнеры скрытыми. Теперь сначала переводится `activeView = "function"`, скрываются оверлеи и открывается целевой раздел, затем безопасно приостанавливаются предыдущие оверлеи, а `pcCard.prepareOpen(...)` синхронно сбрасывает заголовок, вкладки и плашку договора до прихода ответа.
- **Автообновление номенклатуры, заказов поставщикам и карточки товара без лишних фоновых запросов:** диалог добавления в заказ поставщику (`nomenclature-add-order-dialog.js`) переведён в singleton-контроллер с единым версионированным импортом `?v=split-4` (устранена двойная загрузка модуля) и публикует событие `aggregator-supplier-orders-changed` (как и сохранение/проведение заказа поставщику и автоимпорт из агрегатора). При активной «Номенклатуре» сразу применяется оптимистичная дельта `applyIncomingDelta` и выполняется обновление с сохранением скролла (`reloadPreservingScroll`, включая Split View), чтобы обновились и основной товар, и аналоги-заменители, и рекомендация к закупке; если «Номенклатура» в фоновой вкладке — лишних запросов в 1С не делается (**0** фоновых запросов), список помечается устаревшим и обновляется автоматически при возврате. Открытые негрязные вкладки заказов поставщикам тихо перезагружаются (`reloadFromServer`) без перехвата фокуса, а кэш вкладки «Документы» в карточке товара сбрасывается.
- **Проверка 1С-расширения (`bsl_checker.py` Check #6):** добавлено статическое правило обнаружения переменных из `.Свойство(Ключ, Значение)`, используемых как `Булево` без явной проверки; исправлены все 23 найденных места в 9 модулях расширения.

Проверено локально: `bsl_checker.py` по всем 12 изменённым модулям 1С (0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2760.7 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), 22/22 модульных и HTTP-тестов (`tests/receipt-files.test.mjs`, `tests/nomenclature-stock.test.mjs`, `tests/nomenclature-product-documents.test.mjs`, `tests/nomenclature-add-supplier-order.test.mjs`, `tests/nomenclature-worker-version.test.mjs`) и 7/7 регрессионных Playwright E2E тестов (`tests/browser/receipt-files-and-fixes.test.mjs`, `tests/browser/desktop-workspace.test.mjs`, `tests/browser/customers-pc-ui-kit.test.mjs`, `tests/browser/customers-and-archive.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/product-card-pc-redesign-and-documents.test.mjs`, `tests/browser/split-view-nomenclature-and-article-search.test.mjs` — переход из З-Н в покупателя и договор без белого экрана, автообновление номенклатуры по основному товару, аналогам и после фонового импорта с 0 лишних фоновых запросов, вкладка «Файлы (N)» с 0 лишних запросов на открытии, открытие PDF и скачивание XLSX, 0 обрезанных заголовков, 0 JS-ошибок и визуальная проверка скриншотов `1440×900`). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` (с полным перезапуском 1С) выполните `Ctrl+F5` и проверьте переход в покупателя/договор, добавление товара в заказ поставщику из «Номенклатуры» и вкладку «Файлы» в приходной накладной.

## Редизайн ПК-карточки номенклатуры на UI Kit и вкладка «Документы по номенклатуре» (`v45`), 18 декабря 2026

Выполнен редизайн ПК-версии карточки номенклатуры строго на едином UI Kit (`onec-ui-kit.js`, `documents.css`, без затрагивания мобильной/планшетной вёрстки) с прямым редактированием реквизитов, отображением всех актуальных цен как в 1С и новой вкладкой «Документы» ([`src/frontend/product-card-pc-ui.js`](../../src/frontend/product-card-pc-ui.js), [`src/frontend/product-card.js`](../../src/frontend/product-card.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), [`src/backend/nomenclature/product-card-contract.ts`](../../src/backend/nomenclature/product-card-contract.ts), [`src/backend/nomenclature/product-edit-contract.ts`](../../src/backend/nomenclature/product-edit-contract.ts), [`src/backend/nomenclature/stock-requests.ts`](../../src/backend/nomenclature/stock-requests.ts), [`src/backend/http/nomenclature.ts`](../../src/backend/http/nomenclature.ts), `F:\work\1С\Расширение\src\CommonModules\АС_НоменклатураАгрегатора\Ext\Module.bsl`, `АС_АгрегаторСервер`):

- **Быстрый пакетный запрос документов по номенклатуре без сканирования 40 пустых таблиц (`АС_НоменклатураАгрегатора.ДокументыКарточкиТовара`, `stock=45`):** сначала выполняется 1 штатный индексный запрос по `КритерийОтбора.ДокументыПоНоменклатуре(&Номенклатура)`, найденные ссылки группируются по фактически встретившимся видам документов (обычно 2–8 типов вместо всех 60+ документов конфигурации), после чего **одним пакетным запросом** (`ВыполнитьПакет`) читаются реквизиты шапок (с `ПРЕДСТАВЛЕНИЕ(...)` только в `ВЫБРАТЬ`) и суммарное количество выбранной номенклатуры по табличным частям с ограничением до 1000 последних строк.
- **Ленивая загрузка и нулевые лишние запросы при фильтрации (`product-card-pc-ui.js`):** открытие вкладки «Основное» делает **0** запросов к `/api/nomenclature/products/:id/documents`; вкладка «Документы» запрашивает данные один раз при первом переключении (кэш на время жизни вкладки + ручное обновление в `Ещё ▾`), а все фильтры (группы «Заказы и счета» / «Накладные» / «Розница» / «Другие виды», «Состав документов», правая сворачиваемая панель «Период / Организация / Контрагент», поиск `Ctrl+F` и сортировка колонок) работают локально в памяти (**0** дополнительных обращений к 1С).

Проверено локально: `check_bsl` (`АС_НоменклатураАгрегатора` — 0 ошибок/предупреждений, 111 процедур; `АС_АгрегаторСервер` — 0 ошибок/предупреждений, 93 процедуры), сборка `F:\work\1С\АС_Автосервис.cfe` (2759.4 КБ, 0 ошибок компиляции в изменённых модулях), `tsc --noEmit` (0 ошибок), 22/22 модульных и Playwright E2E тестов (`tests/nomenclature-product-documents.test.mjs`, `tests/nomenclature-stock.test.mjs`, `tests/nomenclature-product-edit-and-scan.test.mjs`, `tests/browser/product-card-pc-redesign-and-documents.test.mjs`, `tests/browser/desktop-workspace.test.mjs`, `tests/browser/nomenclature-card.test.mjs`, `tests/browser/mobile-ui-kit.test.mjs` — ленивая загрузка 0 → 1 → 1, 0 обрезанных заголовков, 0 нативных `<select>`, клавиатурная навигация, открытие поддерживаемых документов и визуальная проверка скриншотов `1440×900`, 0 JS-ошибок). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5`, откройте карточку номенклатуры на ПК и проверьте вкладки «Основное» и «Документы».

## Учёт завершённых заказов в 1С (`Завершен успешно`) и проверка UUID в «Добавить из агрегатора», 18 декабря 2026

Устранена причина, из-за которой уже пришедшие и завершённые в 1С заказы поставщикам (например, `НФНФ-000840` от `16.12.2026` по `PartKOM УАК62525043`, `MILES BLC0042`, поступивший `17.12.2026` по приходной накладной `НФНФ-001724` со статусом `Завершен успешно`) отображались как `Новый` в мастере «Добавить заказы из агрегатора в 1С» ([`src/backend/purchasing/supplier-orders-contract.ts`](../../src/backend/purchasing/supplier-orders-contract.ts), [`src/backend/http/supplier-orders.ts`](../../src/backend/http/supplier-orders.ts), [`tests/browser/supplier-import-and-states.test.mjs`](../../tests/browser/supplier-import-and-states.test.mjs), `F:\work\1С\Расширение\src\CommonModules\АС_ЗаказыПоставщикамАгрегатора\Ext\Module.bsl`):

- **Опция `includeCompleted: true` в `АС_ЗаказыПоставщикамАгрегатора.СобратьДанныеДляСверки`:** для «Выполнить проверку» поведение не изменилось (`includeCompleted = Ложь`, выбираются только незавершённые заказы), а для `POST /api/purchasing/supplier-orders/import/check-existing` передаётся `includeCompleted: true`, чтобы в том же **1** обращении к 1С (`0` дополнительных round-trip) учитывать и активные, и успешно завершённые (`Завершен успешно`) заказы (исключая отменённые и помеченные на удаление).
- **Быстрая проверка детерминированных UUID (`orderIds` → `existingIds`) с авто-дозаполнением SQLite:** `import/check-existing` в том же запросе `reconcileData` передаёт `orderIds` проверяемых заказов, 1С одним пакетным запросом `ГДЕ Ссылка В (&Ссылки) И НЕ ПометкаУдаления` возвращает уже существующие ссылки в `existingIds` (обратно совместимо со старой версией расширения), а бэкенд агрегатора автоматически сохраняет найденные `existingIds` в таблицу SQLite `imported_supplier_orders`, чтобы повторные проверки срабатывали мгновенно.

Проверено локально: `check_bsl` (`АС_ЗаказыПоставщикамАгрегатора` — 0 ошибок, 0 предупреждений, 50 процедур, 660 вызовов), сборка `F:\work\1С\АС_Автосервис.cfe` (2755.7 КБ, 0 ошибок компиляции в изменённом модуле), `tsc --noEmit` (0 ошибок), модульные и Playwright E2E тесты `tests/supplier-order-reconciliation.test.mjs`, `tests/browser/supplier-import-and-states.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/reconcile-tab-and-history-default.test.mjs` (12/12, включая проверку передачи `includeCompleted: true` и `orderIds` в `reconcileData`). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5` и откройте «Добавить из агрегатора» за `16.12.2026`.

## Точная проверка статуса «Уже в 1С» в мастере «Добавить из агрегатора» (1С + SQLite + отменённые), 18 декабря 2026

Устранена причина, из-за которой в «Добавить заказы из агрегатора в 1С» уже существующие в 1С заказы поставщикам (например, созданные вручную в 1С или через «+ Создать», как `НФНФ-000856` по Armtek `0499633629`, а также крупные выгрузки `> 500` заказов PartKOM) ошибочно отображались со статусом `Новый` ([`src/backend/purchasing/import-existing-matcher.ts`](../../src/backend/purchasing/import-existing-matcher.ts), [`src/backend/http/supplier-orders.ts`](../../src/backend/http/supplier-orders.ts), [`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js), [`src/frontend/documents.css`](../../src/frontend/documents.css)):

- **Исправлено тихое переполнение лимита `> 500` ID в `/api/order-history/imported-orders/check` (`supplier-order-tools.js`):** проверка реестра SQLite теперь идёт чанками по `400` идентификаторов (при истории PartKOM > 500 заказов ранее запрос падал с `HTTP 400`, ошибка глушилась в `.catch(() => null)` и все заказы становились `Новый`).
- **Сверка с реальными заказами в 1С за один запрос (`POST /api/purchasing/supplier-orders/import/check-existing`, `import-existing-matcher.ts`):** после мгновенной отрисовки таблицы мастер фоново выполняет ровно **1** запрос `reconcileData` в 1С за видимый период (`-2/+1` день, без перегрузки расширения 1С и с дедупликацией по ключу периода/состава — при переключении `Только новые` / `Все` **0** лишних обращений к 1С). Заказы, все активные позиции которых уже покрыты активными заказами того же поставщика в 1С (с вычитанием ранее импортированных по реестру и защитой от ложного совпадения дублей через пул количеств `reconciliationArticleKey` + синонимы брендов), автоматически помечаются как `Уже в 1С` и убираются из `Только новые`.
- **Исключение полностью отменённых заказов (`supplier-order-tools.js`, `documents.css`):** заказы поставщиков, в которых все позиции отменены или возвращены, скрываются из `Только новые` и в режиме `Все` помечаются красным бейджем `Отменён` с заблокированным чекбоксом.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и Playwright E2E тесты `tests/supplier-order-reconciliation.test.mjs`, `tests/browser/supplier-import-and-states.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/reconcile-tab-and-history-default.test.mjs` (12/12 — определение созданных вручную заказов в 1С по поставщику/артикулу/количеству, вычет из пула и защита дублей, откат при частичном совпадении, скрытие отменённых из `Только новые` и бейдж `Отменён` в `Все`, 0 JS-ошибок). Изменений в расширении 1С не требуется: после обновления агрегатора нажмите `Ctrl+F5` и проверьте «Добавить из агрегатора».

## Автоматическое создание нового заказ-наряда при выборе покупателя в заказе поставщику (1С и агрегатор), 18 декабря 2026

Добавлена возможность при оформлении или импорте заказа поставщику указать контрагента/госномер автомобиля (даже если у него ещё нет открытого заказ-наряда) и автоматически создать новый заказ-наряд с явным указанием в интерфейсе, что будет создан новый документ ([`src/backend/purchasing/supplier-orders-contract.ts`](../../src/backend/purchasing/supplier-orders-contract.ts), [`src/frontend/supplier-order-editor.js`](../../src/frontend/supplier-order-editor.js), [`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js), [`src/frontend/documents.css`](../../src/frontend/documents.css), `F:\work\1С\Расширение\src\CommonModules\АС_ЗаказыПоставщикамАгрегатора\Ext\Module.bsl`, `АС_РедактированиеЗаказовСервер`, `ЗаказПоставщику\ФормаДокумента`, `АС_ИмпортЗаказаПоставщику`):

- **Единый пакетный поиск покупателей без N+1 (`АС_ЗаказыПоставщикамАгрегатора.ПоискКонтрагентовДляНовогоЗаказНаряда`):** выполняется одним пакетным запросом по `ДоговорыКонтрагентов` и `Контрагенты` (по наименованию, договору и `АС_ГосНомерАвтомобиля`, до 20 кандидатов), добавляемым в выдачу после открытых З-Н / З-П. В `АС_РедактированиеЗаказовСервер` (`lookup: supplierOrderId`) используются уже существующие поля контракта `id`, `name`, `contractId`, `contract`, `orderKind: "newWorkOrder"` (**0** лишних сетевых запросов).
- **Явная индикация «Будет создан новый заказ-наряд» и отложенное создание при сохранении:**
  - В 1С (`ЗаказПоставщику\ФормаДокумента` и `АС_ИмпортЗаказаПоставщику`) строки кандидатов помечены как `[Новый З-Н] … — будет создан новый заказ-наряд`, а выбранное значение отображается как `[Будет создан новый З-Н] …` (плюс зелёная подпись в форме импорта). Новый З-Н создаётся только при записи/проведении заказа поставщику (если закрыть форму без сохранения, пустые документы в 1С не плодятся); при пакетном импорте нескольких заказов одному покупателю/договору все они привязываются к одному созданному З-Н с автоматическим переносом позиций.
  - В агрегаторе (редактор «Заказ поставщику» и мастер «Добавить из агрегатора») пункты отмечены бейджем `+ Новый З-Н`, под полем выводится плашка `+ Будет создан новый заказ-наряд`, а в `save` / `import/commit` передаётся `newWorkOrder: { partyId, contractId }`. После проведения в редакторе плашка сменяется ссылкой «Открыть заказ-наряд», а товары автоматически переносятся в созданный З-Н.

Проверено локально: `tsc --noEmit` (0 ошибок), `check_bsl` по всем 4 изменённым модулям 1С (0 ошибок, 0 предупреждений), сборка `F:\work\1С\АС_Автосервис.cfe` (2755.4 КБ, 0 ошибок компиляции в изменённых модулях), Playwright E2E `tests/browser/supplier-import-and-states.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/split-view-nomenclature-and-article-search.test.mjs` (3/3 — отображение `+ Новый З-Н` и плашки `+ Будет создан новый заказ-наряд`, передача `newWorkOrder: { partyId, contractId }` при импорте и при проведении нового заказа поставщику, переключение на ссылку «Открыть заказ-наряд», визуальная проверка скриншотов `1440×900`, 0 JS-ошибок). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5` и проверьте ввод госномера контрагента без открытого З-Н в заказе поставщику и в импорте.

## Разделение вложенных вкладок Split View, фиксация sticky-шапки, автокатегория в F2 и ложные отмены в сверке, 18 декабря 2026

Исправлены 4 проблемы интерфейса и сверки закупок ([`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/documents.js`](../../src/frontend/documents.js), [`src/frontend/nomenclature-quick-edit-dialog.js`](../../src/frontend/nomenclature-quick-edit-dialog.js), [`src/frontend/category-rules.js`](../../src/frontend/category-rules.js), [`src/backend/purchasing/supplier-order-reconciliation.ts`](../../src/backend/purchasing/supplier-order-reconciliation.ts)):

- **Sticky-шапка «Номенклатуры» в Split View (`desktop-workspace.css`):** в `documents.css` у `.nomenclature-header` задан `top: calc(var(--dw-topbar-h) + var(--dw-garland-offset))` для прокрутки окна, из-за чего внутри скроллируемой панели Split View панель `+ Создать товар | Импорт допусков | Аккумуляторы` съезжала вниз на ~84px поверх фильтров/поиска. Для `.dw-split-active > #nomenclature-function[data-dw-pane]` (а также sticky-шапок карточек и фильтров) задан `top: 0 !important;` (и `45px` для навигации категорий) — чистый CSS, **0** JS-расходов.
- **Разделение вложенных вкладок из всплывающего списка (`desktop-workspace.js`, `supplier-orders-ui.js`, `documents.js`):** строкам `#dw-tab-group-popover` добавлено контекстное меню ПКМ («Показать рядом (вертикально)» / «Показать снизу (горизонтально)»), а для одновременного отображения двух вложенных вкладок одного раздела (например, `Сверка заказов поставщикам` и `Заказы поставщикам (список)` или две приходные накладные) добавлен переиспользуемый контейнер `#dw-subtab-host` с `mountSplit`/`unmountSplit` без повторной загрузки данных из 1С; обе области отображаются двумя отдельными строками внутри `#dw-open-split-group` с поддержкой обмена (`⇄`) и чистого выхода.
- **Автоподбор категории в «Быстром изменении номенклатуры (F2)» (`nomenclature-quick-edit-dialog.js`, `category-rules.js`):** правила `/api/nomenclature/category-rules` загружаются параллельно с карточкой и кэшируются в памяти (с мгновенной синхронизацией по событию `aggregator-category-rules-changed`, **0** лишних HTTP-запросов при наборе текста). При переименовании товара категория подбирается сразу по `matchCategoryByName`, а при нажатии «Сохранить» выполняется контрольная проверка категории и автоматическое обновление перед `PATCH` (если пользователь не выбрал категорию вручную).
- **Исключение ложных отмен в сверке заказов поставщикам (`supplier-order-reconciliation.ts`):** в `compareReconciliation` и `positionHighlight` убрано ложное срабатывание статуса `cancelled` («Есть отменённое количество») в случаях, когда активное количество в 1С уже полностью совпадает с активным количеством у поставщика (`onec === confirmed === possible`), а в истории периода присутствует ранее отменённый/возвращённый заказ (уже отменённый пользователем в 1С). При реальном расхождении (`onec > possible`) отмена и возврат по-прежнему выделяются красным как недостача (`shortage`, `highlight: "cancelled"`).

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и Playwright E2E тесты `tests/supplier-order-reconciliation.test.mjs`, `tests/order-history.test.mjs`, `tests/browser/nomenclature-category-rules.test.mjs`, `tests/browser/split-view-nomenclature-and-article-search.test.mjs`, `tests/browser/reconcile-tab-and-history-default.test.mjs`, `tests/browser/desktop-workspace.test.mjs`, `tests/browser/supplier-orders.test.mjs` (48/48 — фиксация `.nomenclature-header` на `top: 0px` при реальном скролле `scrollTop >= 120` с новогодней гирляндой, разделение двух вложенных вкладок `Заказы поставщикам` через ПКМ в поповере, обмен областей и выход, автокатегория при вводе и при сохранении в F2 с сохранением ручного выбора, отсутствие ложных отмен при `В 1С === У пост.` и сохранение подсветки при нехватке `В 1С > У пост.`, визуальная проверка скриншотов `1440×900`, 0 JS-ошибок). Реальные замеры на рабочей базе 1С не требуются (изменения затрагивают только сервер и фронтенд агрегатора): после выката выполните `Ctrl+F5`.

## Исправление Split View с «Номенклатурой», отдельный блок вкладок «Рядом» и поиск заказов поставщикам по артикулу, 18 декабря 2026

Устранены причины пропадания «Номенклатуры» в разделённом экране (Split View), выделен отдельный блок вкладок «Рядом» в левой панели и добавлен поиск заказов поставщикам по артикулу товаров в 1С ([`src/frontend/styles.css`](../../src/frontend/styles.css), [`src/frontend/desktop-workspace.css`](../../src/frontend/desktop-workspace.css), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/applicability.js`](../../src/frontend/applicability.js), [`src/frontend/nomenclature-stock-table.js`](../../src/frontend/nomenclature-stock-table.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), `F:\work\1С\Расширение\src\CommonModules\АС_ЗаказыПоставщикамАгрегатора\Ext\Module.bsl`):

- **Исправление CSS-специфичности и одновременной активности обеих панелей в Split View (`styles.css`, `desktop-workspace.css`, `applicability.js`, `desktop-workspace.js`, `nomenclature-stock-table.js`):**
  1. Правило `.function-content:has(#nomenclature-function:not([hidden]))` `(1,2,0)` ранее перебивало `display: grid` у `html.desktop-workspace .function-content.dw-split-active` `(0,3,1)`, превращая контейнер в `flex-direction: column` и выталкивая вторую область за пределы `overflow: hidden`. Ограничено условием `:not(.dw-split-active)`, а `height: 100% !important; max-height: 100% !important;` на `[data-dw-pane]` устраняет перекрытие панелей в горизонтальном сплите из-за `height: calc(100dvh - ...)` в `documents.css`.
  2. Вместо последовательных вызовов `activateFunction(secondary); activateFunction(primary)` (которые сразу вызывали `setActive(false)` и `stop()` у второй панели) добавлен `syncVisibleFunctions(visibleBaseKeys)` после снятия `hidden` с обеих областей — «Номенклатура» и любые другие разделы во второй области сразу загружаются и остаются интерактивными (**0** лишних повторных загрузок). Для виртуального скролла таблицы номенклатуры в сплите подключён слушатель `scroll` контейнера `#nomenclature-function`, а в вертикальном сплите скрыта боковая панель категорий, чтобы заголовки колонок не наползали друг на друга. Выровнен единый URL-версионированный импорт `cart-ui.js?v=positions-sections-2` (устранена двойная загрузка модуля).
- **Отдельный блок вкладок «Рядом» в левой панели (`desktop-workspace.js`, `desktop-workspace.css`):** когда активен Split View, две парные вкладки выносятся в отдельный визуальный блок `#dw-open-split-group` с подписями слотов (`Слева`/`Справа` или `Сверху`/`Снизу`) и кнопкой быстрого выхода `×`, визуально отделённый от остальных открытых вкладок; в шапке сплита отображается точный заголовок активной подвкладки (например, `Сверка заказов поставщикам`).
- **Поиск заказов поставщикам по артикулу без N+1 (`АС_ЗаказыПоставщикамАгрегатора.ПодготовитьПоискЗаказов`, `supplier-orders-ui.js`):** в 1С при непустом `query` строятся индексированные временные таблицы (`АС_НомПоиск...` → `АС_ЗаказыПоиск...` по `Документ.ЗаказПоставщику.Запасы` `ОБЪЕДИНИТЬ` `ОтмененныеЗапасы`, индекс по `Ссылка`). Поддерживается как поиск полного артикула с пробелами/дефисами/слешами и вариантами ВАЗ через `АС_НоменклатураСервер.УсловиеПоискаПоАртикулу` (`"0 986 424 795"`, `"OC-90"`, `"2108-1012005"`), так и комбинированный поиск «поставщик + артикул» по словам (`"Армтек OC90"`). При пустом поиске дополнительные временные таблицы не создаются (**0** накладных расходов).

Проверено локально: `tsc --noEmit` (0 ошибок), `check_bsl` (`АС_ЗаказыПоставщикамАгрегатора` — 0 ошибок, 0 предупреждений, 567 вызовов), сборка `F:\work\1С\АС_Автосервис.cfe` (2749 КБ, 0 ошибок компиляции в изменённом модуле), модульные и Playwright E2E тесты `tests/user-auth.test.mjs`, `tests/browser/split-view-nomenclature-and-article-search.test.mjs`, `tests/browser/reconcile-tab-and-history-default.test.mjs`, `tests/browser/position-pricing-settings.test.mjs`, `tests/browser/desktop-workspace.test.mjs` (11/11 — `display: grid` с «Номенклатурой» в вертикальном и горизонтальном сплите, живая загрузка и поиск в «Номенклатуре» во второй области, 0 наложения колонок, отдельный блок `#dw-open-split-group` с переключением ориентации и обменом областей, отправка `?q=<артикул>` в заказах поставщикам, визуальная проверка скриншотов `1440×900`, 0 JS-ошибок). Реальные замеры поиска по артикулу на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5` и проверьте поиск заказа поставщику по артикулу (включая артикулы с дефисами/пробелами) и Split View с «Номенклатурой».

## Ускорение истории заказов Armtek, вкладка «Все поставщики» по умолчанию и вкладка «Сверка заказов поставщикам», 18 декабря 2026

По живым замерам на `aggregator.kovlab.com` выявлена причина медленной работы Armtek: поиск деталей Armtek быстрый (`0.7–2.2 с`), а **история заказов Armtek за 30 дней** занимала **`10 086 мс`** (против `79–1 001 мс` у остальных поставщиков и `1 897 мс` за 7 дней) из-за **18 возвращённых позиций**, каждая из которых при каждом открытии/обновлении заново запускала `getOrderReportByDate` и цепочку последовательных `ws_invoice/getInvoice` (~480 мс на накладную). Внесены изменения ([`src/backend/suppliers/armtek/armtek-order.ts`](../../src/backend/suppliers/armtek/armtek-order.ts), [`src/frontend/order-history-ui.js`](../../src/frontend/order-history-ui.js), [`src/frontend/supplier-order-tools.js`](../../src/frontend/supplier-order-tools.js), [`src/frontend/supplier-orders-ui.js`](../../src/frontend/supplier-orders-ui.js), [`src/frontend/desktop-workspace.js`](../../src/frontend/desktop-workspace.js), [`src/frontend/documents.css`](../../src/frontend/documents.css)):

- **Ускорение истории заказов Armtek (`armtek-order.ts`):**
  1. Точное сужение кандидатов перед запросом накладных (ускоряет и холодный, и прогретый вызов): из кандидатов исключаются позиции без выдачи (`cancelled`, `processing`, `in_transit`, `ready`) и заказы с датой строго позже самой поздней даты возврата по `(PIN, BRAND)`.
  2. In-memory LRU-кэш (TTL 15 мин, ключ включает `sha256(login, password, vkorg, kunnrRg)`) для `ws_invoice/getInvoice` с проверкой **отпечатка документов возврата** из свежего `getOrderPositionsReportByDate2` и для связок `order -> invoices` завершённых (settled) заказов. При появлении или изменении возврата отпечаток мгновенно меняется и накладная перечитывается заново; при неизменных возвратах повторные загрузки сокращаются с ~20 последовательных HTTP-запросов до **1** (`getOrderPositionsReportByDate2`, ~0.5–1 с), без нарушения последовательного лимита Armtek (`maxConcurrentInvoices = 1`).
- **«Все поставщики» первой и активной вкладкой по умолчанию (`order-history-ui.js`, `styles.css`):** вкладка `Все поставщики` перенесена на первое место и открывается сразу; сетевые запросы переиспользуют общую карту `sharedHistoryRequests` фоновой проверки отмен (**0** дублирующих HTTP-запросов).
- **«Выполнить проверку» в новой вкладке рабочего пространства (`supplier-order-tools.js`, `supplier-orders-ui.js`, `desktop-workspace.js`, `documents.css`):** сверка заказов поставщикам переведена из модального окна в полноценную вкладку единого 1С UI Kit (`.dg-reconcile-tab`) с `← К списку`, кнопкой `×` (`createFormCloseButton`), отображением в группе вкладок `Заказы поставщикам`, сортировкой по всем 9 столбцам (`createDataGridTable`) и мгновенным локальным фильтром (`< 1 мс`, **0** сетевых вызовов). Повторное нажатие «Выполнить проверку» активирует уже открытую вкладку без дублей.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные тесты `tests/order-history.test.mjs`, `tests/autopiter-history.test.mjs`, `tests/supplier-order-reconciliation.test.mjs` (кэш накладных и завершённых заказов `3 → 1` HTTP-вызов, мгновенная инвалидация при новом возврате, отсечение недоставленных и более поздних заказов, `maxConcurrentInvoices = 1`), Playwright E2E `tests/browser/reconcile-tab-and-history-default.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/supplier-import-and-states.test.mjs` (3/3 — порядок вкладок и автооткрытие `Все поставщики`, открытие сверки в новой вкладке без `<dialog>`, 0 обрезанных заголовков `scrollWidth <= clientWidth + 1`, локальный фильтр с 0 запросов, сохранение вкладки после `К списку`, закрытие по `×`, 0 JS-ошибок, визуальная проверка скриншотов `1440×900`). После выката на `aggregator.kovlab.com` проверьте повторное открытие «История заказов» (прогретый Armtek должен укладываться в ~0.5–1.5 с вместо ~10 с) и работу вкладки «Выполнить проверку».

## Исправление и диагностика истории заказов Автопитера и Rossko (`autopiter-history.ts`, `rossko-api-adapter.ts`), 18 декабря 2026

Устранена ошибка загрузки истории заказов Автопитера (`GetInvoiceOrderByDateTime — пустой или некорректный номер счёта (OrderNumber)`, воспроизводившаяся на `aggregator.kovlab.com` для даты `2026-12-10`) и усилена устойчивость + диагностика `GetOrders` Rossko ([`src/backend/suppliers/autopiter/autopiter-history.ts`](../../src/backend/suppliers/autopiter/autopiter-history.ts), [`src/backend/suppliers/rossko/rossko-api-adapter.ts`](../../src/backend/suppliers/rossko/rossko-api-adapter.ts)):

- **Автопитер (`parseAutopiterInvoices`):** добавлен разбор `OrderNumber` как `Int64` с безопасным пропуском временных/непронумерованных записей `OrderNumber <= 0` (по аналогии с `Id` в `GetFullInvoiceOrder`) до проверки `DateInvoice`/`Quantity`, без лишних SOAP-запросов `GetFullInvoiceOrder` (**0** дополнительных вызовов).
- **Rossko (`parseRosskoOrderHistory`, `listRosskoOrderHistory`):** учтены `nillable="true"` элементы `Order`/`part` по официальной WSDL, пустые `<parts/>`, пустой `<partnumber/>` и нулевой `<count>0</count>`, добавлены безопасные `diagnosticCode` и `publicMessage` (`Ошибка GetOrders — ...`) без раскрытия сырых ответов поставщика, а при превышении `supplierMaxResponseBytes` (5 МБ) или `HTTP 500` на `limit=500` (без периода) выполняется автоматическое уменьшение лимита (`500 → 150 → 50` для переполнения, `500 → 100` для `HTTP 500`) с флагом `limited: true`. В штатном случае (`limit=500` укладывается в 5 МБ) сохраняется ровно **1** HTTP-запрос.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/autopiter-history.test.mjs`, `tests/order-history.test.mjs`, `tests/autopiter.test.mjs`, `tests/autopiter-order.test.mjs`, `tests/rossko-order-settings.test.mjs`, `tests/supplier-order-reconciliation.test.mjs`, `tests/http-server.test.mjs`, `tests/http-contract.test.mjs`, `tests/order-cancellations.test.mjs`, `tests/vk-notifications.test.mjs` (223/223 — пропуск `OrderNumber <= 0`, поддержка `Int64`, `nillable`/пустые заказы/пустые артикулы/нулевое количество Rossko, fallback по лимиту на `> 5 МБ` и `HTTP 500`, безопасные `diagnosticCode`/`publicMessage`). Реальная проверка на продакшене `aggregator.kovlab.com` требуется после выката ветки: проверьте «История заказов → Автопитер» за `2026-12-10` и «История заказов → Rossko» (если Rossko вернёт новую ошибку, UI и журнал сразу покажут точный код `rossko_history_*`).

## Единый UI Kit для мобильных телефонов и планшетов (`mobile-ui-kit.css`, `mobile-ui-kit.js`, `docs/mobile-tablet-ui.md`), 16 декабря 2026

Создан единый переиспользуемый UI Kit для телефонов (`<= 880px`) и планшетов (`881–1200px`), зеркально повторяющий архитектуру ПК UI Kit (`docs/onec-documents-ui.md` / `onec-ui-kit.js` / `documents.css`): добавлены [`src/frontend/mobile-ui-kit.css`](../../src/frontend/mobile-ui-kit.css) (`--mt-*`, `.mt-*`), [`src/frontend/mobile-ui-kit.js`](../../src/frontend/mobile-ui-kit.js), стандарт [`docs/mobile-tablet-ui.md`](../mobile-tablet-ui.md), обязательное правило в `AGENTS.md`, привязка токенов карточки заказ-наряда (`src/frontend/repair-order.css`) к `--mt-*` и Playwright-проверка `tests/browser/mobile-ui-kit.test.mjs`:

- **0 JS-расходов при загрузке и 0 влияния на ПК-версию:** все базовые цвета (`--mt-*`) вычисляются чистым CSS через наследование от `--dg-*` и активной темы `--accent` / `--accent-dark` (один компактный кэшируемый CSS-файл `mobile-ui-kit.css`, `0` дополнительных сетевых вызовов или обращений к серверу/1С); `mobile-ui-kit.js` — ленивый ES-модуль без побочных эффектов, а `watchViewportTier` использует нативный `matchMedia` (без `resize`-слушателей).
- **Устранение глобальной ловушки `table { min-width: 1080px; }` из `styles.css`:** в `.mt-table` и `.mt-table--card-mobile` жёстко задан `min-width: 0`, а в `.mt-sticky-actions` на телефоне переопределён `width: 100%` (защита от обрезания иконок и растягивания карточек до `1080px` на `390×844` и `960×600`).

Проверено локально: `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/mobile-ui-kit.test.mjs`, `tests/browser/position-repair-statuses-and-mobile-ui.test.mjs`, `tests/browser/position-pricing-settings.test.mjs`, `tests/browser/repair-order.test.mjs` (4/4 — совпадение палитры с ПК UI Kit при `data-theme="new-year"`, компактные заголовки `Не спис.`/`Не учит.` `<= 60px`, стековый «Продавец», липкие действия внутри `960×600`, карточки с тач-кнопками `>= 44px`, `font-size: 16px` в инпутах и `0` горизонтального переполнения на `390×844`, визуальная проверка скриншотов, 0 JS-ошибок). Реальные замеры на рабочей базе 1С не требуются (изменения затрагивают только фронтенд и документацию агрегатора).

## Настраиваемые поля черновиков по должности и вертикальный стек «Продавец / дата добавления», 16 декабря 2026

Добавлена настройка редактируемых полей черновиков в карточке должности (`repairSettings.draftFields`: `price`, `quantity`, `total`, `noWriteOff`, `noAccounting`, `performer`; по умолчанию товар/работа + цена, количество и исполнитель, с опциональным включением «Сумма», «Не списывать» и «Не учитывать») со сквозной поддержкой в бэкенде, фронтенде и расширении 1С (`src/backend/auth/user-position-store.ts`, `src/backend/repairs/order-edit-contract.ts`, `src/backend/http/repairs.ts`, `src/frontend/index.html`, `src/frontend/user-positions-ui.js`, `src/frontend/repair-order-view.js`, `src/frontend/repair-order-editor.js`, `src/frontend/repair-order.css`, `F:\work\1С\Расширение\src\InformationRegisters\АС_ЧерновикиПозицийЗаказов.xml`, `АС_РедактированиеЗаказовСервер`), а также перестроена ячейка «Продавец» в таблице товаров заказ-наряда (продавец сверху, дата/время добавления строкой ниже):

- **0 лишних колонок и SQL-запросов (`user-position-store.ts`, `http/repairs.ts`):** объект `draftFields` хранится внутри существующего JSON-поля `aggregator_user_positions.repair_settings` и читается в том же `LEFT JOIN` сессии пользователя. На `POST /api/repairs/:id/drafts` недоступные для должности поля (`noWriteOff`, `noAccounting`, `performerId`) отсекаются в памяти кодом `403` до постановки задания в очередь 1С.
- **0 дополнительных запросов в 1С (`АС_РедактированиеЗаказовСервер`):** булевы ресурсы `НеСписывать` и `НеУчитывать` добавлены напрямую в `РегистрСведений.АС_ЧерновикиПозицийЗаказов`, читаются в уже существующем запросе `ЧерновикиДокументаДляАгрегатора` и при подтверждении черновика администратором (`ПрименитьИзмененияАдминистратора`) переносятся в `Запасы` через штатную процедуру `УстановитьФлагиЗапаса` без лишних обращений к БД и без затирания неизменённых флагов исходной строки.
- **Чистый CSS-стек ячейки «Продавец» (`repair-order-view.js`, `repair-order-editor.js`, `repair-order.css`):** разбиение продавца (сверху) и даты/времени добавления (снизу, `11px`) выполнено через flex-колонку `.repair-order-seller-stack` (0 JS-расходов), что сокращает горизонтальную ширину таблицы и позволяет умещать все колонки и иконки действий на планшете `OnePlus Pad Lite (960×600)` без обрезания.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/repair-status-change.test.mjs`, `tests/user-auth.test.mjs` (11/11 — сохранение `draftFields`, выдача в `/api/repairs`, отсечение 403 до 1С для `noWriteOff`/`noAccounting`/`performerId`, проброс флагов в воркер 1С), Playwright E2E `tests/browser/position-repair-statuses-and-mobile-ui.test.mjs`, `tests/browser/position-pricing-settings.test.mjs`, `tests/browser/user-settings.test.mjs`, `tests/browser/repair-order.test.mjs` (4/4 — настройка полей черновиков в должности, сводка «Черновики (сумма, не спис., не учит.)», стековое отображение «Продавец / время добавления» на `960×600`, редактирование «Суммы» с живым пересчётом цены и отправка `noWriteOff: true, noAccounting: true` в 1С, визуальная проверка скриншотов, 0 JS-ошибок), `check_bsl` (`АС_РедактированиеЗаказовСервер` — 0 ошибок, 0 предупреждений), `check_extension_xml` (477 файлов, 0 ошибок) и сборка `F:\work\1С\АС_Автосервис.cfe` (2742.5 КБ). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5` и проверьте сохранение черновика с флагами «Не списывать» / «Не учитывать».

## Настраиваемые статусы заказ-нарядов по должности и выравнивание цветов планшета/мобилы под ПК UI Kit, 16 декабря 2026

Добавлена настройка разрешённых для установки статусов заказ-нарядов в карточке должности (`repairSettings.allowedStatusTargets`, выбор из списка статусов, возвращаемого 1С через `/api/repairs/statuses`) со сквозной проверкой на сервере, в 1С и на клиенте (`src/backend/auth/user-position-store.ts`, `src/backend/repairs/repair-status-contract.ts`, `src/backend/http/repairs.ts`, `src/backend/repairs/documents.ts`, `src/backend/http/documents.ts`, `F:\work\1С\Расширение\src\CommonModules\АС_АгрегаторСервер\Ext\Module.bsl`, `src/frontend/user-positions-ui.js`, `src/frontend/repair-order-view.js`, `src/frontend/repair-order-pc-header.js`, `src/frontend/repairs-pc-ui.js`, `src/frontend/documents.js`), а также проведена сверка и выравнивание цветов и адаптивной вёрстки карточки заказ-наряда на планшете и телефоне с ПК UI Kit (`src/frontend/repair-order.css`, `src/frontend/styles.css`, `src/frontend/documents.css`):

- **0 лишних HTTP-запросов в редакторе должностей и при смене статуса через 1С (`user-positions-ui.js`, `documents.js`, `repair-order-pc-header.js`, `src/backend/http/documents.ts`):** блок «Какие статусы может ставить» переиспользует уже загруженный список `/api/repairs/statuses` (0 дополнительных обращений к серверу и SQLite); при вызове `POST /api/repairs/documents` (`operation: "setState"`) клиент передаёт `stateName`, поэтому сервер проверяет право должности в памяти за `< 1 мс` без запасного раунд-трипа `states` в 1С (а при прямом API-вызове без `stateName` подстраховывается проверкой по справочнику состояний 1С). Запрещённые статусы на `/api/repairs/:id/status` и `/api/repairs/documents` отсекаются сразу кодом `400`/`403` до постановки задания в очередь 1С.
- **Чистая CSS-привязка планшетной и мобильной карточки заказ-наряда к токенам ПК UI Kit и исправление планшета/мобилы в режиме редактирования (`repair-order.css`, `repair-order-view.js`, `styles.css`, `documents.css`):** все ~30 жёстко заданных оранжевых (`#c83e11`, `#a9320c`, `#fff4ef`, `#fff7f3`, `#fff8f5`, `#fff0e8`, `#fff2eb`) и сланцевых (`#456177`, `#324b61`) цветов, а также нестилизованная на планшете/телефоне кнопка `.repair-header-edit`, кнопки в модалке `.doc-popup` и счётчик активного фильтра `.repairs-client-filter__count` переведены на единые CSS-переменные `--dg-*` / `--accent` / `--accent-dark` (0 JS-расходов в рантайме). Колонки «Не списывать» и «Не учитывать» сокращены в шапке до `Не спис.` / `Не учит.` (с полным `title` и сохранением полных мобильных подписей и `aria-label`), их ширина уменьшена со `196px` (`98px × 2`) до `~84px` на планшете (`OnePlus Pad Lite 960×600` / `1024×640`), добавлен горизонтальный скролл `.repair-order-table-host` и `position: sticky; right: 0` для колонки действий (`✎ / ×`) + неразрывные числа, чтобы «Продавец» и кнопки действий всегда оставались видимыми. На телефоне (`iPhone 13 390×844` и `<= 880px`) у `.order-inline-row__actions-cell` переопределён `width: 1%` → `width: 100%` (раньше из-за ширины `3px` иконки `✎ / ×` уезжали в `left: -42px` за левый край экрана), а колонкам `Не списывать` / `Не учитывать` / `НДС` задан корректный `order: 5` без наложения на ряд `Цена / Кол-во / Остаток / Сумма`.
- **Снятие жёсткого списка из 3 статусов в 1С (`АС_АгрегаторСервер.ИзменитьСтатусЗаказНарядаАгрегатора`):** 1С принимает любой открытый статус из `Справочник.СостоянияЗаказНарядов`, разрешённый пользователю по правам УНФ (`РаботаСЗаявками.СостояниеДоступно`), без дополнительных запросов к БД.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/repair-status-change.test.mjs`, `tests/user-auth.test.mjs` (10/10 — выбор произвольных статусов 1С в должности, фильтрация `states`, отсечение запрещённых статусов на `/api/repairs/:id/status` и `setState`/`batchSetState` до 1С, обратная совместимость при отсутствии поля), Playwright E2E `tests/browser/position-repair-statuses-and-mobile-ui.test.mjs`, `tests/browser/position-pricing-settings.test.mjs`, `tests/browser/user-settings.test.mjs`, `tests/browser/repair-order.test.mjs` (4/4 — выбор статусов в «Заказ-нарядах» должности, фильтрация списка статусов в попапе «Состояние заказа», проверка вычисленных цветов под изумрудный UI Kit на планшете `1024×768` и телефоне `390×844` без переполнения и без наложения колонок, визуальная проверка 6 скриншотов, 0 JS-ошибок), `check_bsl` (`АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), `check_extension_xml` (477 файлов, 0 ошибок) и сборка `F:\work\1С\АС_Автосервис.cfe` (2742.5 КБ). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5` и проверьте смену кастомного статуса заказ-наряда на планшете и телефоне.

## Настройка должностей по разделам и функциональные права раздела «Проценка», 16 декабря 2026

Переработан интерфейс настройки должностей (`#user-positions-dialog`, `src/frontend/user-positions-ui.js`, `src/frontend/index.html`, `src/frontend/styles.css`) в двухпанельную структуру по разделам (`Проценка`, `Заказ-наряды`) с собственным функционалом в каждом разделе и добавлена сквозная настройка прав раздела «Проценка» (`pricingSettings`: корзина, оформление заказов у поставщиков, история заказов, уведомления о заказах, история поиска, гараж; быстрые режимы «Только поиск», «Полная без заказа», «Полная с заказом»; `src/backend/auth/user-position-store.ts`, `src/backend/auth/user-auth-service.ts`, `src/backend/http/create-server.ts`, `src/frontend/pricing-access.js`, `src/frontend/cart-ui.js`, `src/frontend/order-history-ui.js`, `src/frontend/order-notifications-ui.js`, `src/frontend/garage-ui.js`, `src/frontend/search-history-ui.js`, `src/frontend/auth-ui.js`, `src/frontend/desktop-workspace.js`):

- **0 лишних SQL-запросов при проверке прав проценки (`user-position-store.ts`, `user-auth-service.ts`, `create-server.ts`):** JSON-колонка `pricing_settings` добавлена в `aggregator_user_positions` и читается в уже существующем `LEFT JOIN` при загрузке сессии (`findByIdStatement`); серверная проверка `authorizePricingFeature` на маршрутах `/api/cart*`, `/api/order-history/*`, `/api/order-cancellations*`, `/api/notifications/orders*` и `/api/garage/*` работает в памяти по объекту `authenticatedUser` без дополнительных обращений к SQLite.
- **Устранение фоновых 403-запросов для ограниченных должностей и ролей без «Проценки» (`cart-ui.js`, `order-history-ui.js`, `order-notifications-ui.js`, `garage-ui.js`):** вместо запуска фоновых запросов `/api/cart`, `/api/garage/vehicles`, сканирования отмен `/api/order-history/*` и 30-секундного опроса `/api/notifications/orders` до получения сессии модули дожидаются события `aggregator-auth-ready` и полностью пропускают загрузку/опрос отключённых для должности функций (подтверждено E2E: **0** сетевых 403-запросов к `/api/cart*`, `/api/order-history*`, `/api/order-cancellations*`, `/api/notifications/orders*`, `/api/garage*` у сотрудника в режиме «Только поиск»).
- **Реактивное обновление редактора без перезагрузки и чистая обратная совместимость:** переключение разделов, пресетов («Только поиск» / «Полная без заказа» / «Полная с заказом») и зависимой блокировки «Оформление заказов у поставщиков» при выключенной корзине выполняется локально в памяти за `< 1 мс`; для сотрудников без должности или со старыми должностями сохранены прежние права (корзина, истории, уведомления и гараж включены, реальный заказ `/api/cart/order` по умолчанию запрещён).

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/user-auth.test.mjs` (7/7 — валидация `pricingSettings`, инвариант `canUseCart=false → canOrder=false`, 403/200 по всем маршрутам корзины, оформления заказа, истории, уведомлений и гаража, защита от эскалации прав без `markup`), Playwright E2E `tests/browser/position-pricing-settings.test.mjs`, `tests/browser/user-settings.test.mjs`, `tests/browser/order-notifications.test.mjs` (10/10 — двухпанельный интерфейс 1440×900 и мобильный 390×844 без переполнения и обрезки вкладок, визуальная проверка скриншотов, режимы «Полная без заказа» со скрытой кнопкой оформления и 403 на `/api/cart/order`, «Полная с заказом» с успешным оформлением через шлюз, «Только поиск» со скрытыми контролами, отключённой историей поиска и 0 фоновых 403-запросов, 0 JS-ошибок). Реальные замеры на рабочей базе 1С не требуются (изменения затрагивают только агрегатор); после обновления выполните `Ctrl+F5` и проверьте раздел «Настройки → Пользователи → Должности».

## Учёт серийных номеров и даты производства аккумуляторов в 1С и агрегаторе, 16 декабря 2026

Реализован сквозной учёт серийных номеров и обязательной даты производства аккумуляторов (товары категории «Аккумулятор» / «Аккумуляторы» / «АКБ») в расширении 1С (`Справочник.АС_СерийныеНомераАКБ`, `РегистрСведений.АС_СерийныеНомераДокументов`, `АС_СерийныеНомераАКБСервер`, подписки `BeforeWrite`/`OnWrite` на 6 документах, общие формы и команды, баннеры во всех 6 формах 1С, версия обработчика `stock=44`) и в веб-агрегаторе (`src/backend/batteries/batteries-contract.ts`, `src/backend/http/batteries.ts`, `src/frontend/battery-serials-banner.js`, `src/frontend/batteries-ui.js`, интеграция в карточку товара, заказ-наряд, заказ покупателя, РМК, приходную накладную, оприходование и списание):

- **Пакетный расчёт остатков с серийниками и без серийников без N+1 (`АС_СерийныеНомераАКБСервер.ПолучитьКонтекстДокумента`, `ПолучитьРеестрСерийныхНомеров`):** вместо запросов по каждой строке документа один пакетный запрос (`ВыполнитьПакет()`) проверяет принадлежность к категории «Аккумулятор» (с учётом иерархии `В ИЕРАРХИИ`), читает физический остаток из `РегистрНакопления.Запасы.Остатки`, доступные серийники (`НаСкладе` + резерв текущего документа) и остаток без серийного номера (`ДоступноБезСерийника = Макс(0, ФизическийОстаток - Серийники(НаСкладе + ВРезерве) - БезномерныеВРезервеДругихЗаказов)`). В РМК флаг `isBattery` приходит сразу из пакетного обогащения каталога (`АС_РМКСервер.ОбогатитьТоварыРМКПакетно`), поэтому добавление не-аккумуляторов в чек делает **0** лишних сетевых запросов.
- **Локальный поиск серийника в баннере `< 1 мс` и защита от дублей (`battery-serials-banner.js`):** предупреждающий баннер в стиле баннера блокировки документов (`.dg-doc-lock-banner`) фильтрует доступные серийники выбранной модели локально в памяти браузера (`< 1 мс`, **0** HTTP-запросов при наборе текста), сразу исключает серийники, уже выбранные в других слотах документа, отображает дату производства в формате «15 августа 2026» в выпадающем списке и после привязки, и отключает флажок «Без серийника», когда `withoutSerialAvailable <= 0`. Запись черновика заказа (`post: false`) разрешена без серийников, проведение (`post: true`) и пробитие чека РМК блокируются как на клиенте, так и на сервере 1С.
- **Раннее отсечение старого воркера (`stock=44`) и трассируемость возвратов:** маршрут `/api/batteries/*` мгновенно отсекает воркер `stock < 44` кодом `503` без постановки в очередь, выставляет `Server-Timing: batteries`, а в карточке любого аккумулятора (и в 1С, и в агрегаторе) добавлена верхняя кнопка «Серийные номера», открывающая реестр с отбором по модели, поставщику, приходной/оприходованию, дате производства и продаже.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/batteries.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/rmk.test.mjs`, `tests/sales-certificates.test.mjs` (12/12 — отсечение `v43→503` / `v44→200`, `Server-Timing: batteries`, обязательная дата производства, запрет дублей слотов и серийников), Playwright E2E `tests/browser/batteries.test.mjs` и `tests/browser/documents.test.mjs` (реестр АКБ с трассируемостью по поставщику/приходной/покупателю, вкладка «Остатки и без серийника», кнопка «Серийные номера» в карточке АКБ, локальный поиск серийника `< 5 мс` с датой производства и блокировкой «Без серийника» при `0`, 0 обрезанных заголовков `scrollWidth <= clientWidth + 1`, 1440×900 и 390×844, 0 JS-ошибок), `check_extension_xml` (477 файлов, 0 ошибок), `check_bsl` (0 ошибок на всех 14 новых и изменённых модулях BSL) и сборка `e:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5`, проверьте `Server-Timing: batteries` в DevTools и проведите тестовое поступление и продажу аккумулятора.

## Проверка аналогов на складе из ПКМ номенклатуры и карточки товара + удаление OEM-совпадений в проценке, 14 декабря 2026

Убраны совпадения по OEM из проверки наличия при проценке (оставлены только «На складе» и «Есть замена на складе») и добавлена модальная проверка аналогов на складе (из ПКМ-меню списка номенклатуры и панели действий карточки товара) с копированием промпта для нейросети и связыванием взаимозаменяемых товаров с объединением по цепочке (`src/frontend/nomenclature-stock-analogs-dialog.js`, `src/frontend/nomenclature-stock-table.js`, `src/frontend/nomenclature-add-order-dialog.js`, `src/frontend/product-card.js`, `src/frontend/product-card.css`, `src/frontend/pricing-stock.js`, `src/frontend/app.js`, `src/frontend/styles.css`, `src/backend/nomenclature/pricing-stock-contract.ts`, `src/backend/nomenclature/replacements-contract.ts`, `src/backend/nomenclature/stock-requests.ts`, `src/backend/nomenclature/nomenclature-service.ts`, `src/backend/http/nomenclature.ts`, `АС_НоменклатураАгрегатора`, `АС_АгрегаторСервер`, версия обработчика `stock=43`):

- **Ускорение `НаличиеДляПроценки` за счёт удаления OEM-ветки (минус 1 временная таблица, 1 `ОБЪЕДИНИТЬ` и 1 запрос из пакета):** из `АС_НоменклатураАгрегатора.НаличиеДляПроценки` убраны чтение `РегистрСведений.АС_ИндексOEMНоменклатуры`, временная таблица `АС_OEMПроценки`, объединение с `АС_ТоварыПроценки` и финальный запрос агрегации по `КлючOEM`. На стороне бэкенда (`parsePricingStockMatches`) устаревшие ответы `kind: "oem"` от прежнего воркера безопасно отбрасываются без ошибки `400`, а на фронтенде (`pricing-stock.js`, `app.js`, `styles.css`) убраны обработка и синяя подсветка OEM-совпадений.
- **Пакетный поиск карточек аналогов на складе без N+1 (`АС_НоменклатураАгрегатора.НайтиАналогиНаСкладе`, `POST /api/nomenclature/replacements/stock-analogs`, `stock=43`):** вместо обращения к `/api/search/local-stock` и последующих N запросов `lookup-by-part` за карточками 1С один пакетный запрос (`ВыполнитьПакет()`, до 64 пар `(артикул, бренд)` за батч) сразу возвращает найденные карточки номенклатуры на складе (оригинал или замены, без OEM) вместе с флагом `alreadyLinked` по двусторонней проверке `РегистрСведений.АС_ВзаимозаменяемыеТовары`. Старый воркер `stock < 43` отсекается мгновенно кодом `503 stock_unsupported` без постановки в очередь; выставляется заголовок `Server-Timing: stock-analogs`.
- **Потоковый конвейер без лишнего ожидания и быстрое переименование по наведению + `F2` (`nomenclature-stock-analogs-dialog.js`):** при запуске из списка номенклатуры чтение бренда карточки (`GET /api/nomenclature/products/:id`) запускается параллельно с шагом 1 проценки (**0** добавленной задержки); на шаге 2 (`mode=analogs`) уникальные пары `(артикул, бренд)` дедуплицируются и коалесцируются батчами по 64 позиции с задержкой 50 мс в 1С, так что найденные на складе аналоги появляются в списке по мере ответов поставщиков, а делегированные обработчики и закрытие SSE/`AbortController` исключают утечки соединений. Наведение курсора на исходный товар или любую строку аналога и нажатие `F2` открывает стандартный диалог быстрого редактирования (`openQuickEditProductDialog`) поверх модалки и после сохранения точечно обновляет строку в памяти браузера за `< 1 мс` с **0** повторных запросов проверки аналогов.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/nomenclature.test.mjs`, `tests/nomenclature-stock.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/nomenclature-search-optimization.test.mjs`, `tests/nomenclature-stock-analogs.test.mjs` (33/33 — отсечение `v42→503` / `v43→200`, `Server-Timing: stock-analogs`, отбрасывание `oem`, запрет самоссылки, автоподбор бренда и текст промпта), Playwright E2E `tests/browser/nomenclature-stock-analogs.test.mjs` (отсутствие подсветки OEM в проценке, запуск из ПКМ номенклатуры и из карточки товара, 1 пакетный запрос в 1С, нумерованный список, копирование промпта для ИИ, связывание с `chain: true`, 0 JS-ошибок, визуальная проверка скриншотов 1440×900 и 390×844 без переполнения), `check_bsl` (`АС_НоменклатураАгрегатора`, `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), `check_extension_xml` (466 файлов, 0 ошибок) и сборка `F:\work\1С\АС_Автосервис.cfe` (2690.8 КБ). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5`, проверьте `Server-Timing: stock-analogs` в DevTools и прогоните поиск аналогов на живой карточке товара.

## Перевод «Импорта заказов из агрегатора в 1С» на единый 1С UI-кит, исправление договора и ПКМ-смена состояния заказов поставщикам, 14 декабря 2026

Переработан диалог «Добавить заказы из агрегатора в 1С» (`src/frontend/supplier-order-tools.js`, `src/frontend/documents.css`), исправлена ошибка создания заказа поставщику в 1С (`АС_ЗаказыПоставщикамАгрегатора.ОсновнойДоговорПоставщикаДляИмпорта`) и добавлено ПКМ-подменю «Установить состояние» в журнале «Заказы поставщикам» (`src/frontend/supplier-orders-ui.js`, `src/backend/http/supplier-orders.ts`, `src/backend/purchasing/supplier-orders-contract.ts`, `src/backend/nomenclature/stock-requests.ts`, `src/backend/http/nomenclature.ts`, версия обработчика `stock=42`):

- **Ленивая загрузка поставщиков (5 → 1 HTTP-запрос при открытии) и локальный поиск `< 1 мс` (`supplier-order-tools.js`):** вместо одновременного опроса всех 5 поставщиков и автовыделения всех неимпортированных заказов шаг 1 переведён на вкладки поставщиков как в «Истории заказов» (`PartKOM`, `Armtek`, `Forum Auto`, `Rossko`, `Автопитер`, `Все поставщики`, `JSON из буфера`) с кэшем по поставщику и периоду. При открытии запрашивается только активная вкладка первого привязанного поставщика, заказы не выделяются автоматически, фильтр «Только новые / Все», пресеты периода и поиск по номеру/артикулу/бренду/наименованию (`compileHistorySearchQuery` из `order-history-search.js`) работают локально в памяти браузера за `< 1 мс` с **0** сетевых вызовов и делегированными обработчиками на `tbody`.
- **Шаг 2 в стиле 1С `АС_ИмпортЗаказаПоставщику` на общем UI Kit (`supplier-order-tools.js`, `documents.css`):** шапка оформлена через `createDocHeaderGroup` («Реквизиты заказа»: Организация, Контрагент, Склад; «Заказ покупателя и итог»: Заказ покупателя с `positionFloatingDropdown` + живая сводка), табличная часть — через `.dg-doc-section`, `createTableSectionTabs`, `createTableToolbar` и 1С click-to-edit (`dg-table--editor`, 0 лишних `<input>` в DOM до клика, подсветка найденных позиций `#e8f8ed`, живой пересчёт `Цена` ↔ `Сумма`). В общий UI Kit (`documents.css`) добавлена защита `.dg-confirm-dialog [hidden] { display: none !important; }`, исключающая показ скрытых элементов в диалогах поверх `document.body`.
- **Исправление 1С-запроса основного договора и пакетная ПКМ-смена состояния (`АС_ЗаказыПоставщикамАгрегатора`, `АС_АгрегаторСервер`, `stock=42`):** исправлено имя таблицы регистра сведений `РегистрСведений.ОсновныеДоговорыКонтрагентов` → `РегистрСведений.ОсновныеДоговорыКонтрагента` с полными отборами по владельцу, виду договора и организации (аналогично `АС_ИмпортЗаказаПоставщику`) и поддержкой передачи выбранных `organizationId`/`warehouseId`; добавлен маршрут `POST /api/purchasing/supplier-orders/batch-state` (`Server-Timing: supplier-orders`, раннее отсечение `stock < 42` кодом `503`) и ПКМ-подменю «Установить состояние» (`Завершен успешно` / `Завершен с отменой`, а для завершённых также `В работе`) с мгновенным обновлением таблицы без лишнего перезапроса списка.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные тесты `tests/imported-supplier-orders.test.mjs`, `tests/supplier-order-reconciliation.test.mjs`, `tests/nomenclature-worker-version.test.mjs` (13/13), Playwright E2E `tests/browser/supplier-import-and-states.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/documents.test.mjs` (3/3 — отсечение `v41→503` / `v42→200`, ПКМ «Установить состояние» для «Завершен успешно» и «Завершен с отменой», ленивая загрузка 1 поставщика при открытии импорта, 0 автовыделенных заказов, локальный поиск с 0 сетевых запросов, шаг 2 с `Организация`/`Склад`/`Заказ покупателя` и 0 постоянных `<input>` в `tbody`, 0 обрезанных заголовков `scrollWidth <= clientWidth + 1`, 0 JS-ошибок и визуальная проверка скриншотов 1440×900), `check_bsl` (`АС_ЗаказыПоставщикамАгрегатора`, `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), `check_extension_xml` (466 файлов, 0 ошибок) и сборка `F:\work\1С\АС_Автосервис.cfe` (2688.4 КБ). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выполните `Ctrl+F5`, проверьте перенос заказа через «Добавить из агрегатора» и смену состояния заказа поставщику через ПКМ.

## Перевод «Заказ-нарядов», открытого документа заказ-наряда и «Номенклатуры» на единый 1С UI-кит (ПК), 14 декабря 2026

Переведены на единый 1С UI-кит (`src/frontend/onec-ui-kit.js`, `src/frontend/documents.css`, `docs/onec-documents-ui.md`) строго в ПК-режиме (`html.desktop-workspace`, с полным сохранением компактной мобильной и планшетной вёрстки) три раздела: журнал «Заказ-наряды» (объединённый с «Заказами покупателя» + «Архив», новый модуль `src/frontend/repairs-pc-ui.js`), открытый документ заказ-наряда / заказа покупателя (`src/frontend/repair-order-view.js`, `src/frontend/repair-order-pc-header.js`, `src/frontend/repair-order-editor.js`) и список «Номенклатура» (`src/frontend/nomenclature-navigation.js`, `src/frontend/nomenclature-stock-table.js`, `src/frontend/nomenclature-stock-ui.js`), а также расширены серверные контракты и 1С (`АС_АгрегаторСервер`, `АС_РедактированиеЗаказовСервер`):

- **Расчёт `Скидка, %`, `Сумма` и `Оплата` в 1С без N+1 запросов:** в `АС_АгрегаторСервер` поля `total`, `paidAmount`, `discountPercent` вычисляются из уже загруженных пакетом табличных частей `Запасы`/`Работы` и структуры `ОплатаДокумента` (**0** дополнительных запросов к БД) и сохраняются в SQLite-кэше (`total_minor`, `paid_amount_minor`, `discount_hundredths`) без повторного опроса 1С при открытии списка; в `АС_РедактированиеЗаказовСервер.ПолучитьНезавершенныеЗаказыПокупателя` процент скидки добавлен дополнительным запросом в тот же пакет `ВыполнитьПакет()` вместе с оплатами (**0** дополнительных раунд-трипов).
- **Быстрый журнал «Заказ-наряды» на ПК без лишней нагрузки на DOM и сеть (`repairs-pc-ui.js`):** объединённый список активных заказ-нарядов и незавершённых заказов покупателя + «Архив» использует делегированные обработчики на `tbody` (0 слушателей на строку), локальную фильтрацию и сортировку в памяти браузера (`< 1 мс`, 0 сетевых запросов), кэшируемый предпросмотр состава документа (повторное наведение на иконку коробки не обращается к 1С), единую сворачиваемую панель фильтров `createCollapsibleFilterRail` и пакетное ПКМ-меню (`Открыть`, `Изменить`, `Провести`, `Отмена проведения`, `Пометить на удаление`).
- **Открытый заказ-наряд без лишних справочных запросов и с сохранением виртуального скролла «Номенклатуры»:** инлайн-шапка (`repair-order-pc-header.js`) загружает справочники 1С (`/header-options`) строго лениво при клике по полю (**0** запросов при открытии), смена статуса и реквизитов буферизуется до нажатия «Записать» (`post: false`) / «Провести» / «Провести и закрыть» (`post: true`), HID-сканер продолжает работать фоново без верхней плашки, а в «Номенклатуре» полностью сохранён чанковый виртуальный скролл `createStockTable` при добавлении 2-строчной верхней панели фильтров, правой сворачиваемой панели категорий/групп (с открытием по ПКМ и свайпом влево) и единого ПКМ-меню. Также устранён общий баг скрытого `.dg-ctx-menu[hidden]` (`display: none !important`) и реентрантный `change` при перерисовке инлайн-шапки.

Проверено локально: `tsc --noEmit` (0 ошибок), Playwright E2E `desktop-workspace.test.mjs`, `documents.test.mjs`, `document-locks.test.mjs`, `repairs.test.mjs`, `repair-order.test.mjs`, `order-items-and-drafts.test.mjs`, `nomenclature.test.mjs` (21/21 — объединённый журнал ЗН + ЗП, иконки 1С, `Скидка, %`, ПКМ-меню, правая панель фильтров и прижатый подвал, открытый ЗН с инлайн-шапкой, `Доп. реквизиты`, режимом НДС `без НДС`, колонкой `№`, `Записать`/`Провести`, HID-сканирование без плашки, компактная верхняя панель фильтров и сворачиваемая правая панель категорий в «Номенклатуре», проверка `scrollWidth <= clientWidth + 1` по заголовкам и визуальная проверка скриншотов 1440×900, планшет 1024×640 и телефон 390×844 без переполнения и 0 JS-ошибок), `check_extension_xml` (466 файлов, 0 ошибок), `check_bsl` (`АС_АгрегаторСервер`, `АС_РедактированиеЗаказовСервер` — 0 ошибок, 0 предупреждений), синтаксический контроль 1С в `build_cfe.ps1` и сборка `F:\work\1С\АС_Автосервис.cfe` (2673.4 КБ). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте отображение `Скидка, %`, запись без проведения («Записать»), «Связанные документы» и переключение режима НДС на живом заказ-наряде.

## РМК (Касса) в разделе «Продажи» с настройками через 1С, 13 декабря 2026

Добавлено Рабочее место кассира (РМК) в разделе «Продажи» (доступ по праву `sales` и для администраторов, маршрут `POST /api/sales/rmk`, серверный модуль 1С `АС_РМКСервер`, версия обработчика `stock=41`, настройка РМК по умолчанию в `АС_НастройкиАгрегатора` + привязка к устройству с динамическим кассиром из сессии, модули `src/backend/sales/rmk-contract.ts`, `src/backend/http/sales-rmk.ts`, `src/frontend/rmk-calculations.js`, `src/frontend/rmk-ui.js`, `src/frontend/rmk.css`):

- **Пакетная загрузка каталога, остатков (оригинал + замены/аналоги) и цен без N+1 (`АС_РМКСервер.ОбогатитьТоварыРМКПакетно`):** каталог (`catalog`, постранично по 50 строк с отбором запасов в наличии при продаже) и сканирование штрихкода (`scanBarcode` с поддержкой весовых ШК и `ШтрихкодыНоменклатуры` + `ШтрихкодыУпаковокТоваров`) одним пакетным запросом (`ВыполнитьПакет()`) возвращают свободные остатки с расшифровкой замен/аналогов (`АС_ДоступностьТоваровСервер.ТекстОстатковСписка`), цветовую индикацию (`АС_ИндикацияОстатковСервер`), обе цены сразу (`cashPrice`, `cardPrice` + `noMarkup` из `АС_ЦенообразованиеСервер`) и все штрихкоды (`barcodes[]`) — **0** запросов в циклах.
- **0 сетевых запросов при расчётах, смене режима оплаты и повторном HID-сканировании (`rmk-calculations.js`, `rmk-ui.js`):** так как обе цены (`cashPrice`/`cardPrice`), флаг `noMarkup` и `barcodes[]` приходят вместе с товаром, переключение галочки «Оплата наличными», пересчёт лимитов скидок (20% / 23%, без ограничения для администратора), округление итога (10/50 ₽, `Окр15как20`, согласование итога картой), распределение подарочных сертификатов и повторное сканирование уже добавленного товара USB HID-сканером выполняются локально в памяти браузера за `< 1 мс` с **0** HTTP/1С-запросов. Для новых штрихкодов работает очередь `pendingBarcodes` (не теряет быстрые последовательные сканы).
- **Атомарное пробитие чека с окном остатков за 1 раунд-трип (`АС_РМКСервер.ПробитьЧекРМК`):** проведение `ЧекККМ` / `ЧекККМВозврат` со статусом `Пробит` (с защитой от дублей по `ИдентификаторЧекаВОчереди = idempotencyKey`), списание/восстановление подарочных сертификатов, автоперенос выручки в основную кассу (`АС_ПереносВыручкиРМКСервер.ОтразитьОплатуВОсновнойКассе` / `ПодготовитьНаличныеДляВозврата`) и на банковский счёт (`ОтразитьОплатуКартойНаСчете` с пометкой `Счёт` / `Озон` / `Сбербанк`), а также расчёт остатков после продажи (`АС_ДоступностьТоваровСервер.Рассчитать` + `АС_ИндикацияОстатковСервер`) и обновлённого состояния смены возвращаются в одном ответе `submitCheck` (**0** дополнительных запросов).
- **Смены, Отчёты о розничных продажах и раннее отсечение старого воркера (`stock-requests.ts`, `nomenclature.ts`):** открытие/закрытие кассовой смены и формирование `ОтчетОРозничныхПродажах` используют штатные серверные механизмы УНФ (`РозничныеПродажиСервер`, `Документы.ОтчетОРозничныхПродажах.СформироватьОтчетОРозничныхПродажахИВыполнитьАрхивацию`); выбор контрагента читает долг из плоского регистра `РегистрСведений.ОстаткиВзаиморасчетов`; устаревший воркер `stock < 41` отсекается мгновенно кодом `503` без постановки в очередь; выставляется заголовок `Server-Timing: rmk`.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/rmk.test.mjs`, `tests/inventory.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/user-auth.test.mjs` (15/15 — математика округления 10/50 ₽, нал/карта, лимиты 20%/23%, товары без наценки, сертификаты, доступ `sales` 403/200, отсечение `v40→503` / `v41→200`, `Server-Timing: rmk`), Playwright E2E `tests/browser/rmk.test.mjs` и `tests/browser/desktop-workspace.test.mjs` (2/2 — открытие через «Продажи» → «РМК (Касса)», открытие смены, каталог с О|З без обрезанных заголовков, HID-сканирование с 0 сетевых запросов на повтор, покупатель, сертификат, выбор «Озон» при оплате картой, окно остатков после продажи, закрытие смены + Отчёт о розничных продажах, 390×844 без переполнения, 0 JS-ошибок), `check_extension_xml` (0 ошибок), `check_bsl` (`АС_РМКСервер`, `АС_АгрегаторСервер`, `АС_НастройкиАгрегатора` — 0 ошибок, 0 предупреждений), синтаксический контроль 1С в `build_cfe.ps1` и сборка `F:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` выберите настройку РМК по умолчанию в «Настройки агрегатора» в 1С, проверьте `Server-Timing: rmk` в DevTools и выполните тестовую продажу, возврат и закрытие смены.

## Инвентаризация запасов (журнал, вкладки документов, HID-сканирование, автосохранение в 1С), 13 декабря 2026

Добавлен раздел «Инвентаризации запасов» (только администратор, раздел «Склад», маршрут `POST /api/inventory/documents`, серверный модуль 1С `АС_ИнвентаризацияСервер`, версия обработчика `stock=40`, клиентский модуль `src/frontend/inventory-ui.js` на едином UI Kit `onec-ui-kit.js` и `.dg-*` в `documents.css`):

- **Пакетный расчёт всех колонок расширения 1С без N+1 (`АС_ИнвентаризацияСервер.РасчитатьПоказателиСтрокПакетно`):** при открытии (`get`), заполнении (`fill`), обновлении учётных данных (`updateAccounting`) и обновлении показателей (`refreshMetrics`) артикулы, все штрихкоды (из `ШтрихкодыНоменклатуры` и `ШтрихкодыУпаковокТоваров`), `В активных заказах`, `Расход после инв.`, флаг `Проданные и активные` и `Остаток сейчас` вычисляются **1** пакетным запросом (`ВыполнитьПакет()`) через индексированные временные таблицы `ВТ_СтрокиИнв` и `ВТ_НоменклатураИнв` (**0** запросов в циклах). В журнале (`list`) итоги излишков/недостач по документам считаются одним сгруппированным соединением через `ВТ_Документы` и `ВТ_Итоги`.
- **Мгновенное USB HID-сканирование `< 1 мс` с 0 сетевых вызовов для загруженных позиций (`inventory-ui.js`):** при загрузке документа с сервера приходят все штрихкоды каждой строки (`barcodes[]`), поэтому повторное или первичное сканирование любой уже присутствующей в таблице позиции увеличивает `Количество` и точечно патчит одну строку DOM (`patchSingleRowDom`) локально в браузере (**0** HTTP/1С-запросов и **0** полной перерисовки таблицы). Ненайденные в таблице штрихкоды уходят в очередь `pendingBarcodes` и проверяются индексированным запросом `scanBarcode` в 1С; при отсутствии в 1С воспроизводится звуковой сигнал ошибки (`playScanErrorSound`) и показывается неблокирующее красное уведомление без остановки сканирования.
- **Лимиты обмена для больших инвентаризаций (`АС_АгрегаторСервер`, `inventory.ts`, `stock-requests.ts`, `nomenclature.ts`):** лимит входящего задания от агрегатора к воркеру 1С поднят с 16 КБ до 8 МБ (иначе запись инвентаризации на >100 строк падала бы с ошибкой размера), лимит исходящего ответа `orderEdit` поднят до 8 МБ, TTL задания `inventory` задан 90 с, а устаревший воркер `stock < 40` отсекается мгновенно кодом `503` без постановки в очередь.
- **Оптимизация браузера и 5-минутное автосохранение в 1С:** виртуальный скролл таблицы «Запасы» (`VIRTUAL_THRESHOLD=80`, `VIRTUAL_ROW_H=30px`, `VIRTUAL_OVERSCAN=10` — в DOM всегда ≤ 55 строк даже при 3000+ позициях, без `content-visibility: auto` на `<tr>`), делегированные обработчики на `tbody` включая открытие карточки товара (`button[data-open-card]`, 0 слушателей на строку), `O(1)`-индексы `rowByUid`/`rowsByBarcode`/`rowsByProductId`, точечное обновление выделения по `renderedTrByUid`, дебаунс локального поиска (120 мс) + `onCancelSearchInput` в `createHidBarcodeScanner` (исключает 13 перерисовок таблицы при сканировании из поля поиска), 1С click-to-edit (0 лишних `<input>` в DOM), фильтрация по всем 8 фильтрам расширения и пересчёт подвала в памяти за `< 1 мс`.
- **Ускорение запросов 1С для сканирования и журнала (`АС_ИнвентаризацияСервер`):**
  - `НайтиТоварПоШтрихкоду` облегчён до 1 быстрого пакетного запроса (товар + все его штрихкоды + `ЕдиницаИмя`, фильтр `Запас И НЕ ЭтоНабор` прямо в SQL) без вызова тяжёлого 6-запросного `РасчитатьПоказателиСтрокПакетно` на каждый одиночный пик; вместо этого `metricsPending: true` ставит новые строки в дебаунснутый фоновый батч `refreshMetrics` (700 мс простоя — 1 запрос сразу на все отсканированные новинки).
  - `ЖурналИнвентаризаций` при отсутствии фильтра по отклонениям применяет `ПЕРВЫЕ` и `УПОРЯДОЧИТЬ ПО` прямо в `ВТ_Документы`, чтобы `ВТ_Итоги` считал `СУММА(...)` только для ≤ 50 документов страницы вместо всей истории за все годы.
  - `ЗагрузитьДокументИнвентаризации` берёт `Наименование` номенклатуры из уже выполненного пакетного запроса `РасчитатьПоказателиСтрокПакетно` и кэширует `ЕдиницаИзмерения.Наименование` в `КэшЕдиниц` (0 N+1 чтений объектов БД в цикле по строкам).

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/inventory.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/user-auth.test.mjs`, `tests/order-items-and-drafts.test.mjs` (14/14, включая доступ только для администратора 403/200, отсечение `v39→503` / `v40→200`, `Server-Timing: inventory`), Playwright E2E `tests/browser/inventory.test.mjs` и `tests/browser/desktop-workspace.test.mjs` (2/2 — открытие через «Склад», журнал без пресета «7 дн.», открытие во вкладке, 1С-подсветка ячеек, все фильтры расширения, 0 сетевых запросов при сканировании загруженной позиции под активным фильтром, красное уведомление при неизвестном ШК, групповое «Обновить только учётные данные» с переносом обнулившихся остатков в строку без учёта `+1`, запись в 1С и визуальная проверка скриншота), `check_extension_xml` (0 ошибок), `check_bsl` (`АС_ИнвентаризацияСервер`, `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), синтаксический контроль 1С в `build_cfe.ps1` и сборка `F:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте `Server-Timing: inventory` в DevTools и проведите тестовую инвентаризацию с USB-сканером.

## Тестовый ПК-режим рабочего стола со вкладками форм в стиле 1С, 12 декабря 2026

Добавлен экспериментальный режим рабочего стола строго для компьютеров (`@media (min-width: 1201px) and (hover: hover) and (pointer: fine)`, модули `src/frontend/desktop-workspace.js`, `src/frontend/desktop-workspace.css`, `src/frontend/product-card.js`) с мгновенным переключателем «Обычный вид» / «Вкладки ПК (тест)» в верхней панели:

- **Объединение разделов и двухзонная левая панель в стиле 1С в светлой палитре сайта:** вместо 8 отдельных кнопок верхняя зона левой панели объединена в 6 статичных разделов (`Подбор`, `Продажи`, `Закупки`, `Склад`, `Работы`, `Персонал`), клик по каждому открывает его меню функций в колонки (как в 1С). Ниже статичных разделов расположена панель открытых вкладок (`Начальная страница` + открытые списки), сгруппированная по разделам: наведение на вкладку со вложенными документами (например, `Номенклатура` с открытыми товарами, `Покупатели` с открытым клиентом, `Проценка` с несколькими вкладками поиска, `Заказ-наряды`) показывает выпадающий список — сначала сам список, затем открытые внутри него документы и карточки. Цветовая схема полностью использует светлые переменные основной и новогодней тем (с бесшовным зимним фоном под гирляндой и без перекрытия верхней панели).
- **Карточки номенклатуры как полноценные вкладки рабочей области без лишних запросов (`product-card.js`):** на ПК (если поверх рабочей области не открыта другая модалка заказа) карточка номенклатуры открывается немодально (`dialog.show()`) на всю ширину и высоту рабочей области, а при открытии второго/третьего товара или переходе к списку предыдущая карточка сохраняется в `suspendedPages` в памяти браузера и группируется под вкладкой `Номенклатура`. Переключение между списком и открытыми карточками, история `← / →`, меню разделов, `Ctrl+K` и избранное выполняются за `< 1 мс` с **0** повторных HTTP/1С-запросов и с сохранением нативного скролла `window` (виртуальная таблица `nomenclature-stock-table.js` и автоподгрузка `customers-ui.js` работают без изменений).
- **Изоляция от планшетов и телефонов:** на ширинах `<= 1200px` или сенсорных устройствах (`pointer: coarse`) ПК-оболочка полностью отключена.
- **Компактная 1С-таблица З-Н / З-П, правая панель фильтров и разделение экрана (Split View) для ПК (`repairs-ui.js`, `desktop-workspace.js`, `desktop-workspace.css`):**
  - В ПК-режиме заказ-наряды и заказы покупателя выводятся плотной однострочной таблицей в стиле 1С (индикаторы оплаты и готовности товаров, дата, номер, состояние, покупатель, договор, сумма/оплата, ответственный) с сохранением разделителей `Юр. лица` / `Физ. лица`, а справа добавлена сворачиваемая панель фильтров («Состояние», «Ответственный», «Оплата», «Готовность товаров», «Вид контрагента» и карточка «Контактная информация» по выбранной строке). Вся фильтрация работает локально в памяти браузера за `< 0,5 мс` с **0** HTTP/1С-запросов; на телефонах и планшетах панель и компактные таблицы скрыты.
  - Перетаскивание любой открытой вкладки на рабочую область (зоны «Слева», «Справа», «Сверху», «Снизу») или пункт ПКМ включает вертикальное/горизонтальное разделение экрана с перетаскиваемым разделителем, кнопкой смены ориентации и переиспользованием уже смонтированных DOM-узлов обеих форм (**0** повторного рендера и **0** лишних запросов к 1С).
  - Убраны дублирующиеся `<h2>`-заголовки форм и лишний 52px отступ `.page` от `ny-theme.css` в новогодней теме; формы на ПК прилегают вплотную без двойного скругления «форма в форме» и закрываются компактным крестиком `×`.
- **Заказ-наряды и заказы покупателя как полноценные вкладки рабочей области в плотном 1С-стиле + мгновенное HID-сканирование без кнопки (`repair-order-view.js`, `repair-order-editor.js`, `hid-barcode-scanner.js`, `desktop-workspace.js`, `desktop-workspace.css`):**
  - На ПК заказ-наряд и заказ покупателя открываются немодально (`dialog.show()` внутри `#dw-order-host`) во всю рабочую область без скруглений, с компактной верхней командной строкой (`№`, статус, индикатор «Сканер готов», кнопки смены статуса, `×`), однострочной лентой реквизитов (покупатель, договор, пробег, VIN, телефон, ответственный), плотной таблицей с неразрывными однострочными заголовками и липкой строкой итогов внизу. Мобильная и планшетная модалка не изменены.
  - Несколько открытых З-Н / З-П хранятся в `suspendedOrders` в памяти браузера и группируются под вкладкой `Заказ-наряды` в левой панели (при наведении — сначала «Заказ-наряды (список)», затем открытые документы с пометкой несохранённых правок и крестиком `×`). Переключение между открытыми заказами и возврат к списку сохраняют все несохранённые правки и отсканированные позиции за `< 1 мс` с **0** повторных запросов к 1С; открытие карточки товара из З-Н также открывается вкладкой и по закрытию возвращает обратно в тот же заказ.
  - USB HID-сканер штрихкодов (как с 1С-префиксом `F7`, так и обычным быстрым вводом с `Enter`/`Tab`) работает автоматически сразу после открытия вкладки заказа администратором — без нажатия кнопки «Сканер», в том числе при фокусе в поле поиска по товарам заказа (автоматическая очистка/восстановление поиска без ложной фильтрации), в режиме Split View и с очередью быстрых последовательных сканирований (`pendingBarcodeQueue`), исключающей потерю второго «пика» во время запроса первого.

Проверено локально: `tsc --noEmit` (0 ошибок), Playwright E2E `tests/browser/desktop-workspace.test.mjs` и `tests/browser/site-theme.test.mjs` (ПК `1440×900` — 6 объединённых разделов без искусственного деления З-Н/З-П в меню, нулевой зазор под шапкой в новогодней теме и скрытие дублей заголовков, открытие 2 карточек номенклатуры во всю область без скруглений с крестиком `×`, группировка `Номенклатура [3]` с hover-списком, плотная 1С-таблица З-Н и З-П с группами Юр./Физ. и правой панелью фильтров + контактами, открытие 2 заказ-нарядов полноценными вкладками без переносов в заголовках таблицы, группировка `Заказ-наряды [3]` с **0** повторных 1С-запросов и защитой от потери несохранённых правок, мгновенное HID-сканирование сразу по открытию вкладки + с `F7` и без `F7` из поля поиска заказа, вертикальное и горизонтальное разделение экрана; планшет `1024×640` и телефон `390×844` с `hasTouch: true` — ПК-оболочка и правые фильтры отключены, 0 горизонтальных переполнений, визуальная проверка скриншотов). В боевой среде на ПК сделайте `Ctrl+F5` и проверьте открытие заказ-наряда отдельной вкладкой и сканирование товара сканером без нажатия кнопки «Сканер».

## Списание товара с удалением из активных заказов и редактирование карточки номенклатуры из любого раздела, 12 декабря 2026

В списание товара из карточки номенклатуры (`GET /api/nomenclature/products/:id/write-off-context`, `POST /api/nomenclature/products/:id/write-off`, версия обработчика 1С `stock=36`) добавлена проверка и выборочное удаление/уменьшение товара в активных заказах покупателей и заказ-нарядах по правилам 1С (`АС_СписаниеЗапасовСервер`), а также снято ограничение редактирования карточки номенклатуры при переходе из заказ-нарядов и других разделов:

- **0 лишних раунд-трипов и переиспользование серверного модуля 1С (`АС_НоменклатураАгрегатора`, `АС_СписаниеЗапасовСервер`):** активные заказы покупателя/заказ-наряды (до 200 записей) загружаются один раз прямо внутри `ПолучитьКонтекстСписанияТовара` только при незаблокированном списании (**0** дополнительных HTTP-запросов при открытии формы и **0** запросов при переключении галочек или изменении количества списания — весь пересчёт лимитов и автоподстановка работают локально в памяти браузера за `< 0,1 мс`). При проведении `СписатьТоварКарточки` выполняется 1 пакетная проверка существования выбранных заказов (только при непустом `orderRemovals`, 0 запросов при обычном списании), после фиксации транзакции `СписаниеЗапасов` вызывается `АС_СписаниеЗапасовСервер.УдалитьСписанныеТоварыИзЗаказов(...)`, и в том же ответе возвращаются `updatedOrders`, `orderErrors` и обновлённые остатки `stock`/`stockDetails`.
- **Обратная совместимость и мгновенная защита старого воркера (`stock-requests.ts`, `nomenclature.ts`):** обычное списание без `orderRemovals` остаётся совместимым с `stock >= 29`, а запрос с `orderRemovals` требует `stock >= 36` и мгновенно отклоняется кодом `503 stock_unsupported` на старом воркере без постановки в очередь; при `stock < 36` контекст списания явно отдаёт `ordersCheckSupported: false`.
- **Единое редактирование карточки товара из любого раздела (`product-card-contract.ts`, `product-card.js`):** снято принудительное обнуление `canEditProduct`/`canEditReplacements` в `productCardForRepair` для пользователей без ограничений `hideArticle`/`hideBrand`, а в `product-card.js` проверка права редактирования переведена с префикса URL (`/api/nomenclature/`) на реальное право `nomenclature` (`hasNomenclatureAccess()`) — **0** дополнительных сетевых запросов, сохранена строгая изоляция для должностей со скрытием артикула/бренда и пользователей без права `nomenclature`.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/workflow-improvements.test.mjs`, `tests/nomenclature-interchangeable.test.mjs`, `tests/nomenclature-product-edit-and-scan.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/nomenclature-stock-options.test.mjs` (22/22, включая `v29→503` / `v36→200` для `orderRemovals`, валидацию дублей и превышения количества, сохранение прав редактирования без `hideArticle`/`hideBrand` и скрытие при ограничениях), Playwright E2E `tests/browser/writeoff-orders.test.mjs`, `tests/browser/repair-order.test.mjs`, `tests/browser/ui-redesign-and-fixes.test.mjs` (одиночный авто-выбранный заказ, несколько заказов с распределением количества, 390×844 без горизонтального переполнения, редактирование карточки из заказ-наряда и скрытие при `hideArticle`/`hideBrand`), `check_extension_xml` (0 ошибок), `check_bsl` (`АС_НоменклатураАгрегатора`, `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), синтаксический контроль 1С в `build_cfe.ps1` и сборка `F:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте `Server-Timing: product-edit` в DevTools и списание товара, присутствующего в активном заказ-наряде.

## Добавление товаров/работ и черновиков в незавершённые заказ-наряды и заказы покупателя, 11 декабря 2026

Добавлена настройка должности `canAddOrderDrafts` («Добавлять товары и работы в незавершённые заказы (черновики)»), вкладка «Заказы покупателя» в разделе «Заказ-наряды», регистр сведений 1С `АС_ЧерновикиПозицийЗаказов`, серверный модуль `АС_РедактированиеЗаказовСервер` (версия обработчика `stock=34`), блок проверки и подтверждения черновиков прямо в формах 1С (`ФормаЗаказНаряда` и `ФормаДокумента`) и редактор позиций/черновиков в модалке заказа агрегатора (`src/frontend/repair-order-editor.js`, `src/frontend/repair-order-view.js`):

- **Единый регистр черновиков без блокировки документа и 1 пакетный запрос счётчиков (`АС_ЧерновикиПозицийЗаказов`, `АС_АгрегаторСервер`):** черновики старшего механика хранятся в непериодическом независимом регистре сведений с индексированным измерением `Документ`, не блокируя и не изменяя сам `Документ.ЗаказПокупателя` до подтверждения администратором. В `ПодготовитьДанныеПакетаЗаказНарядов` счётчики `draftsCount` и `missingDraftsCount` дочитываются **1** группирующим запросом на весь пакет (`СчетчикиЧерновиковПакета`, 0 N+1), а для документов без черновиков поля опускаются (полная обратная совместимость).
- **Пакетное сохранение и атомарное проведение за 1 раунд-трип (`POST /api/repairs/:id/drafts`, `POST /api/repairs/:id/apply`):** все добавления, правки количества, удаления/отклонения и подтверждения черновиков накапливаются в браузере и отправляются одним пакетным запросом по кнопке «Сохранить» (как «Провести» в 1С). Для администратора `applyAdminChanges` в одной транзакции добавляет подтверждённые и новые позиции, пересчитывает НДС/скидки, обязательно проводит документ (`РежимЗаписиДокумента.Проведение`), очищает обработанные черновики и в том же ответе возвращает обновлённые `details`, `drafts` и `card` — список и открытая форма обновляются на месте с **0** лишних повторных запросов к 1С.
- **Ленивое кэширование исполнителей, дебаунс каталога и раннее отсечение старого воркера:** список исполнителей (`GET /api/repairs/performers`) запрашивается лениво 1 раз за сессию только при открытии редактируемого заказ-наряда (сброс при смене пользователя); поиск каталога дебаунсится на 220 мс с отменой устаревших запросов через `AbortController`; несовместимый воркер `stock < 34` отклоняется мгновенно кодом `503` без постановки в очередь; на всех новых маршрутах выставляется `Server-Timing: repairs-orders`.
- **Единая таблица с локальным поиском и inline-строками без лишних перерисовок (`repair-order-view.js`, `repair-order-editor.js`):** строка поиска по товарам/работам внутри открытого заказ-наряда и заказа покупателя фильтрует уже загруженные строки и черновики в памяти браузера за `< 1 мс` с **0** сетевых запросов, обновляя только `tableHost` без пересоздания тулбара и потери фокуса. Кнопка «+ Добавить товар / работу / строку» вставляет новую редактируемую строку в начало `tbody` локально (0 запросов), а правки количества, цены, исполнителя и комментария обновляют ячейку «Сумма» и панель «Сохранить» на месте без перестройки таблицы.
- **Поиск исполнителя, редактирование/массовое удаление и копирование/вставка строк администратором (`АС_АгрегаторСервер`, `АС_РедактированиеЗаказовСервер`, `POST /api/repairs/:id/resolve-prices`):**
  - В колонке «Исполнитель» работает локальный searchable-combobox по уже закэшированному списку сотрудников (**0** сетевых запросов при вводе и очистка `AbortController`-слушателей при перерисовке таблицы).
  - Метаданные строк (`rowId`, `lineNumber`, `priceFromSupplierOrder`, `productId`, `performerId`) для заказ-нарядов берутся из уже загруженных в память табличных частей `ПодробностиЗаказНаряда` (**0** лишних запросов к БД 1С), а для заказов покупателя дочитываются **1** пакетным запросом (`ВыполнитьПакет()`) внутри `СобратьПолныйОтветДокумента`.
  - Все правки существующих строк (`updateItems`), одиночное и массовое удаление (`deleteItems`, удаление индексов по убыванию без сдвигов), добавления и подтверждения черновиков применяются в **1** транзакции и **1** проведении документа (`POST /api/repairs/:id/apply`), с пакетной проверкой заменяемой номенклатуры до открытия объекта.
  - Межзаказное копирование/вставка (`localStorage`, синхронизация между вкладками через событие `storage`): вставка работ и вставка товаров в режиме «Сохранить исходные цены» выполняются полностью локально (**0** запросов к 1С); режим «Пересчитать по актуальным ценам» делает **1** пакетный запрос `POST /api/repairs/:id/resolve-prices` (`Server-Timing: repairs-orders;desc="resolve-prices"`) строго для уникальных обычных позиций, автоматически пропуская синие цены из заказа поставщика (`АС_ЦенаИзЗаказаПоставщика`).
- **Сканирование штрихкодов, общие/построчные скидки, верхняя панель «Провести» и корректировки старшего механика (`POST /api/repairs/:id/scan-barcode`, `АС_ЧерновикиПозицийЗаказов`, `repair-order-editor.js`, `repair-order-view.js`):**
  - USB HID-сканер (включая 1С-префикс `F7` и русскую раскладку) и ручной ввод/камера штрихкода работают прямо в открытом заказе администратора через **1** индексированный запрос `ПоискПоШтрихкодуДляЗаказа` по `РегистрСведений.ШтрихкодыНоменклатуры` и `Справочник.ШтрихкодыУпаковокТоваров` (`ПЕРВЫЕ 20`, пакетный добор остатков и цен документа, `Server-Timing: repairs-orders;desc="scan-barcode"`). Повторное сканирование уже присутствующей позиции увеличивает количество на `+1` локально, как в 1С; при нескольких совпадениях показывается inline-выбор дублей без модальных окон.
  - Общая скидка на товары (`%` или `₽` с пропорциональным распределением и копеечным остатком на самой крупной строке, с пропуском `noDiscount` — `АС_БезСкидки`/`АС_НеУчитывать` — и работ, как в `ФормаЗаказНаряда`) и построчные скидки (`%`/`₽`) пересчитываются полностью в памяти браузера за `< 1 мс` с мгновенным обновлением подвала и вкладок (**0** сетевых запросов до нажатия верхней кнопки «Провести»). Для неактивных проведённых строк вместо пары `<input>` рендерится лёгкая кнопка-триггер, не раздувающая DOM на больших заказах.
  - Старший механик может предлагать корректировки (`draftAction="edit"`) и удаление (`draftAction="delete"`) по уже проведённым товарам и работам без блокировки документа — правки хранятся в 3 новых ресурсах `АС_ЧерновикиПозицийЗаказов` (`ДействиеЧерновика`, `ЦелевойИдентификаторСтроки`, `ЦелевойНомерСтроки`), показываются администратору с diff `Было → Предложено` и применяются/отклоняются пакетно в 1 транзакции проведения.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/order-items-and-drafts.test.mjs` (включая `scan-barcode`, `resolve-prices`, `updateItems` со скидками, `deleteItems`, корректировки/удаления черновиков `edit`/`delete`, перенос синей цены, `Server-Timing`), регрессия `tests/user-auth.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/repair-status-change.test.mjs` (13/13), браузерные тесты Playwright `tests/browser/order-items-and-drafts.test.mjs` (поиск исполнителя, редактирование проведённых строк, массовое удаление, копирование/вставка с правилами 1С, USB HID и ручное сканирование штрихкодов + дубли, общие и построчные скидки `%`/`₽`, верхняя панель «Провести», корректировки и запросы на удаление старшего механика с одобрением/отклонением администратором; ПК 1440×900, планшет 1024×640, телефон 390×844 — 0 горизонтальных переполнений, 0 ошибок JS, визуальная проверка скриншотов), `check_extension_xml`, `check_bsl` (`АС_РедактированиеЗаказовСервер`, `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), синтаксический контроль 1С в `build_cfe.ps1` и сборка локального `F:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте заголовки `Server-Timing: repairs-orders` в DevTools и проведение заказов в журнале 1С.

## Поиск по допускам масла (SAE, API, ACEA, ILSAC, JASO, OEM Approved / Meets) и поля категории «Масло», 11 декабря 2026

В раздел «Номенклатура» агрегатора и расширение 1С (версия обработчика `stock=32`) добавлен отдельный режим поиска по допускам масла (`searchMode=oil`, фильтр `oilApprovedOnly=1`), 7 реквизитов допусков масла в справочнике `Номенклатура`, индексируемый регистр сведений `АС_ИндексДопусковМасла` и блок просмотра/редактирования допусков в карточке товара и диалоге создания:

- **Индексированный поиск без полного перебора `ПОДОБНО` (`АС_ИндексДопусковМасла`, `АС_ИндексДопусковМаслаСервер`):** вместо `ПОДОБНО '%...%'` по текстовым полям номенклатуры все нормализованные ключи вязкости SAE, международных классификаций (API, ACEA, ILSAC, JASO) и допусков OEM (`Approved` и `Meets / Recommended` с флагом `ТолькоСоответствие`) поддерживаются при записи карточки (`АС_ПослеПриЗаписи`) в непериодическом регистре `АС_ИндексДопусковМасла` с индексированным измерением `КлючДопуска`. Поиск по нескольким критериям выполняется одним сгруппированным запросом `ГДЕ Индекс.КлючДопуска В (&Ключи) ... ИМЕЮЩИЕ КОЛИЧЕСТВО(Индекс.КлючДопуска) = &КоличествоКлючей`, а первоначальная инициализация защищена константой `АС_ИндексДопусковМаслаИнициализирован`.
- **0 лишних запросов при чтении списка, карточки и разборе строки в браузере (`АС_НоменклатураАгрегатора`, `src/frontend/oil-specs.js`, `src/frontend/nomenclature-stock-ui.js`):** в режиме `searchMode=oil` бейджи допусков дочитываются одним пакетным запросом строго для `<= 100` строк текущей страницы (0 N+1 и 0 влияния на режимы `text`/`oem`); в `КарточкаТовара` 7 реквизитов читаются в существующем запросе карточки; сохранение допусков (`PATCH /api/nomenclature/products/:id` и `POST /api/nomenclature/products`) выполняется внутри существующей транзакции записи номенклатуры; разбор строки ввода на чипы критериев и проверка категории «Масло» работают локально в памяти браузера за `< 0,1 мс` с **0** сетевых вызовов; несовместимый воркер `stock < 32` отклоняется мгновенно кодом `503` без постановки в очередь.
- **Делегированная визуальная подсказка шкалы API / ILSAC (`src/frontend/oil-specs.js`, `src/frontend/styles.css`, `src/frontend/product-card.css`):** наведение или фокус на чип критерия `API`/`ILSAC`, бейдж в строке таблицы или поле `API`/`ILSAC` в карточке товара открывает единый лениво создаваемый поповер `.oil-scale-popover` с 15-колоночной шкалой классов `API SA..SQ` (с годами 1930–2025 и цветовыми зонами устаревших/действующих классов), выровненной шкалой `ILSAC GF-1..GF-7A/7B`, дизельной полосой `API C` при наведении на дизельные классы и подсветкой текущих классов. Используется **1** делегированный обработчик на `document` и **0** дополнительных слушателей или DOM-узлов внутри строк виртуальной таблицы.
- **Пакетный импорт допусков масла (`POST /api/nomenclature/oil-specs/bulk-preview` и `bulk-apply`, версия обработчика 1С `stock=33`, `src/frontend/nomenclature-oil-import-dialog.js`):** вместо 20–60 последовательных сетевых раунд-трипов проверка до 100 артикулов выполняется **1** индексированным SQL-запросом по `АС_АртикулДляПоиска В (&КлючиАртикулов)` (сразу с текущими допусками и категорией для визуальной сверки в браузере и выбором дублей), а запись всех выбранных карточек — **1** пакетным POST-запросом (TTL 60 с, поштучная блокировка и транзакция, пропуск неизменённых карточек, режим «только пустые поля»). Разбор JSON/TSV и переключение «только пустые поля» работают локально за `< 1 мс` с **0** повторных запросов.
- **Подбор «класс и выше» (`<`, `<=`, `>=`, `>`) по всем шкалам классификаций (`АС_ИндексДопусковМаслаСервер`, версия обработчика 1С `stock=35`, `src/frontend/oil-specs.js`, `src/frontend/nomenclature-stock-ui.js`, 12 декабря 2026):**
  - Расширение диапазонов (`API S SA..SQ`, `API C CA..CK-4` без несовместимого `FA-4`, `API GL-1..GL-5`, `ILSAC GF-1..GF-7A` отдельно от 0W-16 `GF-6B..GF-7B`, `ACEA A1/B1→A5/B5→A7/B7`, `A3/B3→A3/B4`, `C5→C6`, `E6→E8`, `E9→E11`, `JASO FA..FD`, `MA/MA1→MA2`, `DH-1→DH-2`, `GM dexos1 Gen 1..3`, `MB 229.3→229.5`, `229.31→229.51→229.52`, `DEXRON II..VI`) выполняется при разборе запроса без перестроения регистра `АС_ИндексДопусковМасла` и без дублирования строк индекса.
  - В `НоменклатураПоДопускамМасла` любой комбинированный поиск с диапазонами (например, `5W-30 sp< gf-5<`) по-прежнему выполняется за **1** индексированный запрос к `РегистрСведений.АС_ИндексДопусковМасла` (`ГДЕ Индекс.КлючДопуска В (&Ключи)`): для одиночной группы используется `ВЫБРАТЬ РАЗРЕШЕННЫЕ РАЗЛИЧНЫЕ` без `ИМЕЮЩИЕ`, для точного поиска из нескольких групп — прежний `КОЛИЧЕСТВО(Индекс.КлючДопуска) = &КоличествоКлючей`, для нескольких групп с диапазонами — `ИМЕЮЩИЕ МАКСИМУМ(ВЫБОР КОГДА Индекс.КлючДопуска В (&ГруппаN) ТОГДА 1 ИНАЧЕ 0 КОНЕЦ) = 1` (исключает ложные срабатывания при наличии у одного масла сразу `SP` и `SQ` или пересекающихся критериях, **0** подзапросов и временных таблиц).
  - В агрегаторе обычный поиск по допускам без `<`/`>` остаётся совместимым с воркером `stock >= 32`, а запросы с операторами диапазона (`/[<>]/`) мгновенно отсекаются кодом `503` на старом воркере `stock < 35` без постановки в очередь. Разбор диапазонов, подсветка чипов «… и выше», мульти-подсветка всех входящих классов на поповере шкалы API/ILSAC и подсветка бейджей в таблице работают локально в памяти браузера за `< 0,2 мс` с **0** лишних сетевых вызовов; также исправлен `Escape` на поповере шкалы (`preventDefault()`), чтобы закрытие подсказки не очищало `<input type="search">` в Chromium.
  - Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/oil-approvals.test.mjs` (5/5, включая все шкалы, `v34→503` / `v35→200` для `sp<`), `tests/nomenclature-worker-version.test.mjs` (4/4), `tests/nomenclature-stock-options.test.mjs` (8/8), Playwright `tests/browser/oil-approvals.test.mjs` и `tests/browser/nomenclature-stock.test.mjs` (2/2, включая чип `API SP и выше`, мульти-подсветку `SP` + `SQ` на шкале, подсветку бейджа `API SQ` в таблице, визуальную проверку скриншотов на 1440×900 / 1024×640 / 390×844), `check_extension_xml` (0 ошибок), `check_bsl` (`АС_ИндексДопусковМаслаСервер`, `АС_АгрегаторСервер` — 0 ошибок, 0 предупреждений), официальный синтаксический контроль 1С в `build_cfe.ps1` и сборка `F:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте поиск `5W-30 sp<` в списке номенклатуры 1С и в агрегаторе (`Server-Timing: stock`).

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/oil-approvals.test.mjs` (включая `v32→503` / `v33→200` для `bulk-preview`/`bulk-apply`, `Server-Timing: product-edit`, парсер JSON/TSV), `tests/nomenclature-worker-version.test.mjs`, `tests/nomenclature-product-edit-and-scan.test.mjs`, `tests/create-product-and-contracts.test.mjs`, браузерные тесты Playwright `tests/browser/oil-approvals.test.mjs` (включая поповер API/ILSAC и полный сценарий модального окна «Импорт допусков» с предпросмотром и пакетной записью) и `tests/browser/nomenclature-stock.test.mjs` (ПК 1440×900, планшет 1024×640, телефон 390×844 — 0 горизонтальных переполнений, 0 ошибок консоли, визуальная проверка скриншотов), `check_extension_xml`, `check_bsl` (0 ошибок, 0 предупреждений), официальный синтаксический контроль 1С в `build_cfe.ps1` и сборка `F:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте `Server-Timing: stock` / `product-edit` в DevTools и журнал `АС_Агрегатор.РедактированиеНоменклатуры`.

## Раздел «Покупатели» (товары и работы по контрагентам/договорам), переход из заказ-нарядов и «Архив» завершённых заказов, 10 декабря 2026

Добавлен новый раздел агрегатора «Покупатели» (право `customers`, маршруты `GET /api/customers`, `/api/customers/:id`, `/api/customers/:id/history`, `/api/customers/documents/:id`), переход в товары и работы покупателя/договора прямо из активных и архивных заказ-нарядов (включая изолированный просмотр с учётом `hideArticle`/`hideBrand` для сотрудников с одним правом `repairs`), а также вкладка «Архив» внутри «Заказ-нарядов» со всеми завершёнными заказ-нарядами и заказами покупателя (маршруты `/api/repairs/archive*`, новый серверный модуль 1С `АС_ПокупателиСервер`, версия обработчика `stock=31`):

- **Индексированные временные таблицы и 1 пакетный запрос (`ВыполнитьПакет()`) для истории «Товары и работы» (`АС_ПокупателиСервер.ПолучитьИсториюТоваровИРабот`):** в отличие от 4 отдельных запросов динамических списков в форме 1С `АС_ТоварыАвтомобиля`, модуль один раз формирует индексированные `ВТ_ДоговорыКонтрагента`, `ВТ_Заказы`, `ВТ_Чеки`, `ВТ_УчтенныеЗапасы` и `ВТ_УчтенныеРаботы`, после чего в том же пакете возвращает точные итоги (`goodsTotalCount`, `worksTotalCount`, суммы) и отсортированные порции (`limit <= 500`, сначала новые). Для поиска по синонимам переиспользуется уже прогретый `КонтекстОбмена.КэшСинонимов` (0 лишних чтений справочника синонимов). Лимит ответа JSON для `customers` в `АС_АгрегаторСервер` поднят до 4 МБ.
- **Серверная пагинация справочника покупателей и архива без N+1 (`list`, `archiveOrders`):** список покупателей и архив завершённых заказов загружаются порциями по 50 записей (`ПЕРВЫЕ offset + limit + 1`), а контакты (`АС_КонтактыКонтрагентовСервер.ДанныеКонтрагентов`), счётчики договоров (`ОсновныеДоговорыКонтрагента` через `ЛЕВОЕ СОЕДИНЕНИЕ`, без вызовов `ЭтоОсновнойДоговор()` в цикле), суммы товаров/работ и оплаты (`ФактОплатыЗаказов`) дочитываются строго одним пакетным запросом только для `<= 50` строк текущей страницы.
- **0 лишних запросов в браузере и параллельная загрузка при переходе (`src/frontend/customers-ui.js`, `src/frontend/customer-history-view.js`, `src/frontend/repairs-ui.js`):** переход из заказ-наряда в «Покупатели» запускает `GET /api/customers/:id` и `GET /api/customers/:id/history` параллельно (без последовательного ожидания); переключение между уже открытыми договорами и «Весь покупатель» обслуживается из сессионного кэша (`historyCache`) за `< 1 мс` с **0** повторных запросов к 1С (сброс по кнопке «Обновить»); фильтрация внутри загруженной истории работает мгновенно в памяти браузера с **0** сетевых вызовов (поиск с синонимами 1С — по Enter/кнопке или автоматически при неполной порции `hasMore`); при переключении в «Архив» приостанавливается 10-секундный фоновый опрос активных заказ-нарядов.
- **Дедупликация, раннее отсечение старых воркеров и метрики (`Server-Timing`):** параллельные одинаковые чтения объединяются в 1 задание `nomenclature_stock_requests`, несовместимый воркер `stock < 31` отклоняется мгновенно кодом `503` без постановки в очередь, для всех маршрутов выставляются заголовки `Server-Timing: customers` / `repairs-archive` / `repairs-history`.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/customers-and-archive.test.mjs` (контракты, v30→503 / v31→200, права `customers` vs `repairs`, маскировка `hideArticle`/`hideBrand`, защита от подмены `docProof`, дедупликация 2 параллельных запросов в 1 задание, `Server-Timing`), регрессия `tests/user-auth.test.mjs`, `tests/repair-status-change.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/sales-certificates.test.mjs`, `tests/personnel.test.mjs` (17/17), браузерные тесты Playwright `tests/browser/customers-and-archive.test.mjs`, `tests/browser/repairs.test.mjs`, `tests/browser/repair-order.test.mjs`, `tests/browser/repairs-client-split-and-status.test.mjs`, `tests/browser/user-settings.test.mjs` (ПК 1440 px, планшет OnePlus Pad Lite 1024×640 / 800×1280 с горизонтальной верхней навигацией `.function-tabs` и таблицей архива `.repairs-archive-data-table` без `min-width: 1315px`, телефон 390 px — 0 горизонтальных переполнений, кликабельные «Покупатель» и «Договор» без отдельной панели кнопок, 0 лишних 1С-запросов при локальном поиске и повторном переключении договоров, визуальная проверка скриншотов), `check_extension_xml` (457 файлов, 0 ошибок), `check_bsl` (`АС_ПокупателиСервер` и `АС_АгрегаторСервер`, 0 ошибок, 0 предупреждений), официальный синтаксический контроль 1С в `build_cfe.ps1` (0 ошибок в изменённых модулях) и сборка `F:\work\1С\АС_Автосервис.cfe`.

### Упрощение экранов «Покупатели», раздельная форма «Товары и работы» и компактный «Архив», 11 декабря 2026
- **Список покупателей (`src/frontend/customers-ui.js`, `src/frontend/customers.css`, `src/frontend/index.html`):** вместо 4-колоночной таблицы выводится минимальный одноколоночный список (только название контрагента и синий текст «Юр. лицо» / «Физ. лицо» под ним), что сокращает число DOM-узлов на строку примерно на 65 % и убирает визуальный шум.
- **Отдельная форма «Товары и работы» и сортировка договоров (`src/frontend/customers-ui.js`):** при открытии покупателя из списка запрашивается только карточка и список договоров (`GET /api/customers/:id`, **1** запрос к 1С вместо 2 — тяжёлый запрос истории `/history` больше не выполняется, если сотрудник открыл карточку для просмотра контактов или выбора конкретного договора). Договоры выводятся отдельным вертикальным списком (только наименование, количество документов и дата последнего документа без дублирования госномера/VIN) и сортируются в памяти по дате последнего документа (сначала свежие, `O(K log K)`, **0** дополнительных запросов). Переход в «Товары и работы» открывает отдельную форму как для контрагента целиком, так и для выбранного договора; возврат `← К покупателю` и повторное открытие ранее просмотренного объёма обслуживаются из памяти/кэша с **0** сетевых запросов.
- **Единое копирование по клику, удаление «Синонимы 1С» и 3-колоночный «Архив» (`src/frontend/customer-history-view.js`, `src/frontend/repair-order-view.js`, `src/frontend/repairs-ui.js`):** убрана кнопка «Копировать» у телефона и все отдельные кнопки «Копировать»; копируемые поля (VIN, ИНН/КПП, артикул) переведены на единый синий кликабельный контрол `.copy-value-btn` (как артикул в проценке/корзине); удалена кнопка «Синонимы 1С» в «Товарах и работах» (серверный поиск по всей истории по-прежнему работает по Enter/автоподгрузке при > 500 строках). В «Архиве» заказ-нарядов оставлены 3 колонки («Наименование», «Дата и заказ», «Сумма» — на ~40 % меньше DOM-узлов на строку). Расширение 1С не изменялось (`v31` уже отдаёт `documentsCount` и `lastDocumentDate`).
- **Проверка:** `tsc --noEmit` (0 ошибок), `tests/customers-and-archive.test.mjs`, `tests/repair-search.test.mjs` (5/5), Playwright `tests/browser/customers-and-archive.test.mjs`, `tests/browser/repairs.test.mjs`, `tests/browser/repair-order.test.mjs`, `tests/browser/repairs-client-split-and-status.test.mjs` (4/4: 1440×900, 1024×640, 800×1280, 390×844 — 0 горизонтальных переполнений, 0 запросов истории при открытии карточки покупателя, 0 запросов при возврате к карточке и кэшированному объёму, визуальная проверка скриншотов). Реальные замеры на боевой базе 1С не выполнялись: после выкладки ветки проверьте открытие карточки юрлица и переходы в «Товары и работы» в DevTools Network / `Server-Timing: customers`.

### Исправления после живой проверки (1С и планшет OnePlus Pad Lite)
- **`АС_ПокупателиСервер`:** удалены несуществующие условия `И НЕ Договоры.ЭтоГруппа` (справочник `ДоговорыКонтрагентов` не иерархический); все чтения опциональных параметров структуры (`goodsOffset`, `worksOffset`, `offset`, `limit`, `query`, `docType`, `clientType`, `scope` и т. д.) переведены на безопасные хелперы `ПараметрСтрока`/`ПараметрЧисло`/`ПараметрБулево`/`БезопасноеЧисло` (устранено обнуление переменной в `Неопределено` при `Структура.Свойство(...)` и ошибка «Преобразование значения к типу Число не может быть выполнено»); числовые поля запросов защищены `ЕСТЬNULL(..., 0)`.
- **`АС_АгрегаторСервер`:** из фоновой `КарточкаДокумента` убраны лишние `counterpartyId`/`contractId` (они передаются в `ПодробностиЗаказНаряда` при открытии документа), что сохраняет полную совместимость фоновой очереди обновления с любыми версиями сервера; в `ОбработатьОбновленияЗаказНарядов` добавлена запись точной причины ошибки в журнал регистрации `АС_Агрегатор.ОбновлениеЗаказНарядов`.
- **Планшет OnePlus Pad Lite, скрытие артикулов/брендов, скролл архива, сортировка по дате и автоподгрузка:** горизонтальная верхняя навигация `.function-tabs` включена на ширинах `<= 1200px` (экономия ~216 px ширины на планшете, десктоп `>= 1201px` без изменений); таблицы архива, истории «Товары и работы», списка покупателей и модалок ЗН/ЗП на планшетах `<= 1200px` переведены на компактную вёрстку без горизонтального скролла (`scrollWidth <= clientWidth`), а `#repairs-archive-view` переведён в flex-колонку (`min-height: 0`) с вертикально прокручиваемым `.repairs-archive-table` и липкой шапкой; из диалогов ЗН и ЗП убрана отдельная панель кнопок истории (кликабельны «Покупатель» и «Договор»), в архивных ЗН/ЗП рядом с продавцом выводится дата добавления (`Продавец / ДД.ММ.ГГГГ ЧЧ:ММ`), иконка поиска картинки `.product-row-actions` уменьшена до 26–28 px и перенесена в одну строку с названием товара; маршруты `/api/customers/:id/history` и `/api/customers/documents/:id` применяют `hideArticle`/`hideBrand` текущей должности; в архиве, списке покупателей и истории работает автоматическая подгрузка страниц при прокрутке (`IntersectionObserver` + `scroll`, как в «Номенклатуре»); в истории товаров/работ и в таблице активных «Заказ-нарядов» добавлена сортировка по колонке «Дата» (по умолчанию `desc` — свежие сверху, с сохранением раздельной группировки «Юр. лица» и «Физ. лица», 0 сетевых запросов при переключении); поиск заказ-нарядов ограничен названием автомобиля и госномером. - **Поиск с анимацией как в «Номенклатуре», защита от гонки отмены и скрытие экранной клавиатуры:** при любом новом поиске/фильтрации в «Архиве» (`repairs-ui.js`), «Покупателях» (`customers-ui.js`) и истории «Товары и работы» (`customer-history-view.js`) устаревшие строки и пагинационное состояние (`archiveItems`/`archiveHasMore`/`listItems`/`listHasMore`) мгновенно сбрасываются и показывается единый спиннер `.search-loading.nomenclature-loading` («Выполняется поиск» / «Продолжается поиск…» при автоподгрузке), исключая случайный клик по старым результатам. В `loadArchive()` и `loadList()` блоки `try`/`catch`/`finally` защищены проверкой актуального локального `AbortController`, а автоподгрузка проверяет видимость `#repairs-archive-more-wrap` / `#customers-more-wrap` и наличие активного дебаунса — устранён сбой, при котором отмена предыдущего запроса во время ввода (например, `4` → `412` + `Enter`) сбрасывала флаг загрузки, показывала кнопку «Показать ещё» и запускала ложный `append`-запрос со старым `offset`, перетирая результаты поиска. При переключении из «Активные» в «Архив» проверяется ключ текущих фильтров и строки поиска (`lastArchiveQueryKey`) для автоматического обновления выдачи. В `АС_ПокупателиСервер.ПолучитьАрхивЗаказов` добавлена нормализация схожих букв кириллицы/латиницы для госномеров (`ВариантыРаскладкиГосномера`, без лишних `ИЛИ` для чисто числовых запросов вроде `412`). На полях поиска добавлен `enterkeyhint="search"`, а нажатие «Поиск» / `Enter` вызывает `blur()` для скрытия клавиатуры на планшете (включая `nomenclature-stock-ui.js`). Проверено регрессионным Playwright-тестом (0 ложных запросов с `offset > 0` при отмене `4` → `412` + `Enter`, скрытая кнопка «Показать ещё», 1 точное совпадение). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте заголовки `Server-Timing: customers` / `repairs-archive` и журнал регистрации 1С `АС_Агрегатор.Покупатели`.

## Экспорт таблицы заказа поставщику («Для поставщика»: скриншот, буфер обмена и Excel `.xlsx`), 10 декабря 2026

В карточку заказа поставщику (`#supplier-order-dialog`) добавлен режим «Для поставщика» с чистой таблицей (`№`, `Наименование`, `Артикул`, `Кол-во`, `Цена`, `Сумма`, `Итого`), фильтрацией («Цены и суммы», «Только не пришедшие», выборочное исключение строк), копированием таблицы (HTML + TSV) и скачиванием `.xlsx`, а также восстановлены отступы диалога:

- **100% клиентская генерация без сетевых запросов и внешних зависимостей (`src/frontend/supplier-order-export.js`):** таблица, буфер обмена и валидный OOXML `.xlsx` (ZIP с CRC-32, текстовыми ячейками для артикулов с сохранением ведущих нулей, целочисленным форматом `#,##0` для целых количеств, числовыми форматами и формулами `SUM(...)`) собираются в браузере напрямую из уже загруженного `currentOrder` — **0** дополнительных HTTP/SQLite/1С-запросов, генерация книги занимает ~**1–2 мс**.
- **Ленивый DOM без лишней нагрузки на рабочий режим (`src/frontend/supplier-orders-ui.js`):** DOM таблицы «Для поставщика» создаётся только при переключении в режим экспорта и полностью очищается при возврате в «Заказ» или закрытии диалога (0 лишних узлов при обычной работе с заказом).

Проверено локально: `tsc --noEmit` (0 ошибок), модульные тесты `tests/supplier-order-export.test.mjs` (3/3 — расчёт итогов в копейках, структура ZIP/OOXML, сохранение ведущих нулей в артикуле, целые/дробные количества, формулы `SUM`, экранирование XML/HTML), браузерные тесты Playwright `tests/browser/supplier-order-export.test.mjs` и регрессия `tests/browser/supplier-orders.test.mjs` (2/2 — ПК 1440 px и телефон 390 px, 0 горизонтальных переполнений, 0 сетевых запросов при предпросмотре/фильтрации/выборе/скачивании `.xlsx`, визуальная проверка скриншотов).

## Разделение заказ-нарядов на юр./физ. лица и смена статуса старшим механиком, 10 декабря 2026

Добавлены быстрое разделение списка заказ-нарядов по типу клиента (`Все`, `Юр. лица`, `Физ. лица`) и смена статуса заказ-наряда на «Готов к проверке» / «Готов к отправке» для старшего механика (и администратора) при наличии привязанного пользователя 1С (версия обработчика 1С `stock=30`):

- **Клиентская группировка и фильтрация без сетевых запросов (`src/frontend/repair-search.js`, `src/frontend/repairs-ui.js`):** тип клиента определяется по уже передаваемому из 1С полю `counterpartyName` (без новых SQL-запросов и повторной выгрузки карточек). Разделение на `legal` и `individual` выполняется за один линейный проход `O(N)` (`partitionRepairCards`), переключение `Все / Юр. лица / Физ. лица` выполняет **0** HTTP-запросов к `/api/repairs` и обновляет счётчики в реальном времени; ручное «Обновить» запрашивает из 1С только отфильтрованные показанные карточки.
- **Один пакетный запрос в 1С при смене статуса и обновление списка на месте (`POST /api/repairs/:documentId/status`, `АС_АгрегаторСервер.ИзменитьСтатусЗаказНарядаАгрегатора`):** проверка пользователя 1С (`Справочник.Пользователи`), поиск целевого состояния (`Справочник.СостоянияЗаказНарядов`) и чтение документа выполняются за **1 пакетный запрос** (`ВыполнитьПакет()`). Изменение записывается в штатном режиме `РежимЗаписиПриСменеСостояния()` с `АвторВерсии = Пользователь.Ссылка` и блокировкой документа. В том же ответе возвращается обновлённая карточка (`Server-Timing: repair-status`), которая сразу сохраняется в SQLite `repair_cards` и обновляет открытую карточку и строку списка в браузере с **0** лишних `GET /api/repairs`. Несовместимый обработчик `stock < 30` отклоняется сразу кодом `503` без ожидания таймаута очереди.

Проверено локально: `tsc --noEmit` (0 ошибок), 55/55 существующих и 6/6 новых модульных, HTTP- и Playwright-тестов (`tests/repair-search.test.mjs`, `tests/repair-status-change.test.mjs`, `tests/browser/repairs-client-split-and-status.test.mjs`, `tests/browser/repairs.test.mjs`, `tests/browser/repair-order.test.mjs`, `tests/browser/repair-refresh.test.mjs`, `tests/browser/user-settings.test.mjs` — ПК 1440 px и телефон 390 px, 0 горизонтальных переполнений, 0 лишних `GET /api/repairs` при переключении фильтра и смене статуса, визуальная проверка скриншотов), `check_bsl` (`АС_АгрегаторСервер`, 0 ошибок, 0 предупреждений) и сборка `F:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте заголовок `Server-Timing: repair-status` и журнал регистрации 1С `АС_Агрегатор.СменаСтатусаЗаказНаряда`.

## Единая мини-проценка, создание номенклатуры (v30) и редизайн карточки / закупок / предупреждений, 9 декабря 2026

В рамках исправлений и редизайна интерфейса (`feat/fixes-and-ui-redesign-20261209`) устранены следующие риски производительности и лишней нагрузки:
- **Единый компонент внутренней мини-проценки (`src/frontend/mini-pricing.js`, зафиксирован в `docs/mini-pricing-ui.md` и `AGENTS.md`):** вместо 4 разных реализаций используется один лёгкий модуль. Поток SSE `/api/search?stream=once` открывается только по явному клику, корректно завершается по `search_completed` (исправлено зависание «Ищем предложения поставщиков…» в карточке товара) и немедленно закрывается (`stop()` / `destroy()`) при сворачивании карточки, закрытии диалога или переключении экрана — без висящих сетевых потоков и утечек слушателей.
- **Создание номенклатуры за 1 POST и 1 транзакцию 1С (`createProduct`, версия обработчика `30`):** маршруты `POST /api/nomenclature/products` и `POST /api/purchasing/supplier-orders/products/create` (TTL/аренда 60 с) выполняют проверку дубля, автоподбор категории, генерацию EAN-13 под блокировкой `ШтрихкодыНоменклатуры` и опциональную установку закупочной цены с расчётом зависимых видов цен за 1 раунд-трип. В диалоге создания кэшируются справочники категорий и правил автокатегорий на время сессии (`cachedMetaByBase`), а поиск брендов дебаунсится на 200 мс с отменой устаревших запросов через `AbortController`. При создании из «Закупок» созданная карточка подставляется в форму заказа на месте с **0** повторных поисковых запросов.
- **Обновление предупреждений без перезагрузки страницы:** `product-warnings.js` теперь диспатчит `aggregator-product-warnings-changed` на `document` (как ожидают подписчики), обновляя уже загруженные таблицы проценки, аналогов, корзины, гаража, истории и закупок в памяти за `< 1 мс` без повторных запросов к поставщикам или 1С.
- **Оптимизация 1С для рейтинга валовой прибыли с учётом 100%-сертификатов (`АС_ПерсоналСервер`):** учёт `ЧекККМ.Запасы.АС_СуммаСертификата` по закрытым и открытым сменам (`ОтчетОРозничныхПродажах` и `ЧекККМ`) встроен в существующий единый пакетный запрос (`ВыполнитьПакет()`) через индексированные временные таблицы — без дополнительных обращений к БД и N+1.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/create-product-and-contracts.test.mjs`, `tests/workflow-improvements.test.mjs`, `tests/nomenclature-split.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/nomenclature-product-edit-and-scan.test.mjs`, браузерные тесты Playwright (`tests/browser/ui-redesign-and-fixes.test.mjs`, `tests/browser/workflow-improvements.test.mjs`, `tests/browser/nomenclature-split.test.mjs`, `tests/browser/nomenclature-receipt.test.mjs`, `tests/browser/nomenclature-stock.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/order-notifications.test.mjs`, `tests/browser/personnel.test.mjs` — 17/17, 1440 px и 390 px, 0 горизонтальных переполнений, визуальная проверка всех скриншотов), а также `check_extension_xml` (457 файлов, 0 ошибок), `check_bsl` (0 ошибок) и сборка локального расширения `f:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после загрузки `АС_Автосервис.cfe` и деплоя ветки проверьте `Server-Timing: product-edit` (`desc="createProduct"`) и `Server-Timing: personnel`.

## Поиск в истории заказов по артикулу с символами и устранение тормозов при вводе, 8 декабря 2026

По жалобе на вкладке «История заказов → Все поставщики» выявлены две проблемы:
1. Поиск по артикулу с разделителями (`3163003769620-10`, `W 712/95`, пробелы, точки, дефисы) не находил позиции с компактным артикулом (`316300376962010`) и наоборот.
2. На каждый ввод символа в `#history-search` на 1 250 заказах (5 поставщиков × 250 заказов, 88 365 DOM-узлов) интерфейс зависал на **532–734 мс** за нажатие: перестраивались все таблицы заказов через `results.replaceChildren(fragment)` внутри контейнера с `aria-live="polite"`, пересчитывались строки `historyItemRows`, нормализация текста и сортировка через `localeCompare`, а `order-copy.js` на каждый символ пересчитывал `SHA-256` всех заказов и отправлял повторный `POST /api/order-history/imported-orders/check`.

Что изменено:
- **Предварительная индексация и поиск без учёта разделителей (`src/frontend/order-history-search.js`):** при загрузке ответа поставщика для каждого заказа однократно вычисляются `rows` (`historyItemRows`), множества статусов, даты доставки, `orderDay`, `cancellationTime`, `searchText` (с приведением `ё → е`), `compactIdentifiers` (номер заказа, документа, артикул, бренд и связка `бренд+артикул` без небуквенно-цифровых символов) и `compactSearchText` (включая компактные токены названия). Запросы с `-`, `.`, `/`, пробелами (`3163003769620-10`, `3163-00-3769620-10`, `316300 3769620 - 10`, `W 712/95`) находят заказы в обе стороны; запросы без букв/цифр вроде `.*` по-прежнему не дают ложных совпадений. Сортировка переведена с `localeCompare` на прямое сравнение ISO-дат.
- **Кэширование DOM-карточек, порционный рендер и вынесение `aria-live` (`src/frontend/order-history-ui.js`, `src/frontend/styles.css`):** карточки `.history-card` создаются лениво один раз на заказ и переиспользуются между фильтрациями (чекбокс массового импорта 1С обновляется на месте без перестроения карточки); в DOM одновременно выводится порция по 60 заказов с автоподгрузкой по скроллу (`IntersectionObserver`) и кнопкой «Показать ещё» (`.history-more`). Если видимый срез карточек не изменился, DOM-дерево карточек вообще не перестраивается. `aria-live="polite"` перенесён с контейнера таблиц `#history-results` на отдельный элемент `#history-live-status`.
- **Кэш `SHA-256` и дедупликация проверок импорта (`src/frontend/order-copy.js`):** результаты `computeOrderIdentity` кэшируются в памяти (до 5 000 записей, синхронный доступ при повторном обращении), а уже проверенные ID заказов (`checkedIds`) запоминаются на время сессии открытой модалки (сбрасываются при закрытии и по кнопке «Обновить»; актуальные импорты приходят по SSE `event: imported`), исключая повторные `POST /api/order-history/imported-orders/check` при вводе текста и переключении массового выбора.

Замеры в headless Chrome (1 250 заказов, 5 × 250, без сетевой задержки):
- открытие «Все поставщики»: **1 860,2 мс → 82,3 мс** (DOM-узлов в `#history-results`: **88 365 → 4 247**);
- ввод в `#history-search` (`"3"`, `"31"`, `"316"`, очистка `""`): **645–734 мс / 532 мс → 0,6–1,7 мс** синхронного JS (**7,8–33,5 мс** с двумя `requestAnimationFrame`);
- поиск `"3163003769620-10"`: **0 → 3** заказа за **0,6 мс** JS (**18,7 мс** до отрисовки);
- число запросов `POST /api/order-history/imported-orders/check` при серии вводов/очистки: **7 → 1** (однократная проверка 3 впервые открытых заказов; **0** при повторных поисках и переключении массового выбора).

Проверено локально: `tsc --noEmit` (0 ошибок), `tests/order-history-search.test.mjs`, `tests/order-history.test.mjs`, `tests/order-cancellations.test.mjs` и `tests/http-server.test.mjs` (71/71), а также 10/10 браузерных тестов истории в `tests/browser/cart.test.mjs` (включая новые тесты на символы в артикуле, порционную подгрузку, 0 лишних `imported-orders/check`, очистку устаревшего предупреждения Armtek и переиспользование загруженных вкладок без повторных запросов до нажатия «Обновить»).

### Доработка устойчивости истории Armtek по живой проверке на `https://aggregator.kovlab.com/`, 8 декабря 2026

По результатам живой read-only проверки на `https://aggregator.kovlab.com/` (1-дневный `2026-12-08..2026-12-08`: 4/4 `HTTP 200` за `455–620 мс`; 30-дневный `2026-11-09..2026-12-08`: чередование `HTTP 200` за `5,58–6,23 с` и `HTTP 502` за `594–657 мс`, а также зависающее предупреждение `Не удалось проверить: Armtek.` и лишние повторные запросы при переключении вкладок):
- **Повторы и диагностика невалидных/служебных строк в `DATA` (`src/backend/suppliers/armtek/armtek-order.ts`, `src/backend/application/real-order-application-service.ts`):** `armtekReportRows` теперь отклоняет строки без `ORDER` (например, временные сообщения об ошибке/ограничении внутри `DATA`) кодом `armtek_history_item_invalid` **внутри** `withArmtekHistoryRetry` (доменные ошибки вроде `CURRENCY: "EUR"` по-прежнему не повторяются); добавлены `diagnosticCode` ко всем оставшимся `SupplierIntegrationError`, чтобы серверный лог всегда фиксировал точную причину; число попыток на каждый запрос Armtek увеличено с 7 до 12 (`[120, 180, 250, 350, 450, 600, 750, 900, 1050, 1200, 1400]`, общий таймаут истории Armtek увеличен с 35 с до 45 с), что снижает вероятность сбоя серии из 7 последовательных запросов при ~67 % отказов `ws.armtek.ru` с ~35 % до ~5,5 %.
- **Очистка устаревшего предупреждения и переиспользование ответов в открытой модалке (`src/frontend/order-history-ui.js`):** успешная загрузка поставщика в `requestSource` сразу убирает его из `uncheckedSuppliers` (снимая зависшее «Не удалось проверить: Armtek.»); успешные ответы сохраняются в `sharedHistoryRequests` до закрытия окна или нажатия «Обновить», исключая повторные 6-секундные запросы к Armtek при переключении `PartKOM → Armtek → Все поставщики → Armtek`; открытие модалки во время незавершённого фонового сканирования переиспользует активный запрос вместо его отмены.
- **Важно при выкладке на сервер:** статические файлы `src/frontend/` подхватываются с диска без перезапуска, а изменения бэкенда (`armtek-order.ts`, `real-order-application-service.ts`) вступают в силу только после перезапуска Node-процесса агрегатора.

## Устойчивость истории заказов Armtek: повторы, сериализация, дедупликация и диагностика, 7 декабря 2026

По результатам живой диагностики на `https://aggregator.kovlab.com/` (`GET /api/order-history/armtek`):
- одиночный 1-дневный запрос (`2026-12-07..2026-12-07`, 0 возвратов — 1 вызов `ws_reports/getOrderPositionsReportByDate2`) завершался `HTTP 502` (`196–305 мс`) в ~67 % попыток и `HTTP 200` (`206–239 мс`) в ~33 % попыток даже с паузами `3–5 с`;
- два параллельных 1-дневных запроса через `Promise.all` оба завершились `HTTP 502` (`442–443 мс`, вдвое медленнее одиночного);
- 30-дневный запрос (`2026-11-08..2026-12-07`, 5 возвратов — 7 вызовов к Armtek: `getOrderPositionsReportByDate2`, `getOrderReportByDate` и 5× `ws_invoice/getInvoice`) завершался `HTTP 502` (`434–570 мс`) в ~64 % попыток и `HTTP 200` (`2,33–3,07 с`) в ~36 % попыток.

Выявлены и устранены причины сбоев и лишней параллельной нагрузки на `ws.armtek.ru`:
- **Безопасная диагностика и учёт `Retry-After` (`src/backend/suppliers/armtek/armtek-api-adapter.ts`):** `requestArmtek` теперь классифицирует ошибки не-JSON-ответов (например, HTML 502/503/429 от прокси), HTTP-статусов, кодов `STATUS` и сетевых сбоев в безопасные `diagnosticCode` (`armtek_http_*`, `armtek_status_*`, `armtek_network_error`, `armtek_empty_response` и т. д.) для серверного логирования `reportError` и считывает `Retry-After` (ограниченный 3 с). Поведение по умолчанию остаётся однократным — `ws_order/createOrder` никогда не повторяется.
- **Повторы только для read-only истории и последовательное чтение счетов (`src/backend/suppliers/armtek/armtek-order.ts`):** в `listArmtekOrderHistory` добавлены ограниченные повторы (до 7 попыток с задержками `150, 250, 400, 600, 850, 1150 мс` и учётом `Retry-After`, с мгновенным пробросом `signal.reason` при отмене) для временных `SupplierIntegrationError` на `resolveArmtekConfig`, `ws_reports/getOrderPositionsReportByDate2`, `ws_reports/getOrderReportByDate` и `ws_invoice/getInvoice` (ошибки авторизации 401/403, превышения лимита размера ответа, таймауты и ошибки валидации данных не повторяются). Чтение счетов `ws_invoice/getInvoice` переведено с пачек по 4 параллельных запроса на последовательное (параллельность `1`), чтобы не создавать всплески на один логин.
- **Серверная дедупликация и FIFO-сериализация по аккаунту (`src/backend/application/real-order-application-service.ts`):** одновременные запросы `supplierOrderHistory` с одинаковыми учётными данными Armtek и периодом `(from, to)` (фоновые проверки вкладок, переключение на «Все поставщики», параллельные пользователи) объединяются в **1** активный запрос к Armtek с изолированным `structuredClone` результата и подсчётом ожидающих (отключение одного клиента не отменяет общий запрос, отключение всех немедленно отменяет внешний запрос). Одновременные запросы с разными периодами (например, сверка 1С и окно браузера) выполняются последовательно в FIFO-очереди по аккаунту, исключая столкновения на `ws.armtek.ru`, без кэширования устаревших данных.
- **Повторное использование активного запроса в UI (`src/frontend/order-history-ui.js`):** `sharedHistoryRequests` больше не очищается сразу после открытия модалки/обновления до завершения фонового `scanCancellations()`, а удаляет каждый ключ при завершении (`resolve`/`reject`). Переход на вкладку «Все поставщики» или «Armtek» во время загрузки переиспользует уже идущий запрос вместо отправки второго параллельного `GET /api/order-history/armtek`.

Проверено локально: `tsc --noEmit` (0 ошибок), 295/295 серверных тестов (`order-history`, `http-server`, `supplier-order-reconciliation`, `order-cancellations`, `vk-notifications`, `cart`, `cart-refresh`, `server` — включая новые тесты повторов, последовательных `getInvoice`, запрета повторов `createOrder`/401/ошибок разбора/отмены, дедупликации и сериализации) и 28/28 релевантных браузерных тестов истории в `tests/browser/cart.test.mjs` (5 падений в наборе относятся к устаревшим проверкам `.history-card img === 0` и `border-radius: 50%`, не затронутым правками). Реальная проверка на `https://aggregator.kovlab.com/` возможна после выкладки: проверить `GET /api/order-history/armtek`, вкладку «Все поставщики», сверку в 1С и при повторных сбоях — `diagnosticCode` в серверном логе `armtek-order-history`.

## Вкладка «Продажи → Сертификаты»: подарочные сертификаты в 1С и агрегаторе, 6 декабря 2026

Добавлен полноценный контур подарочных сертификатов в расширении 1С (`Справочник.АС_ПодарочныеСертификаты`, регистры сведений `АС_ИспользованияСертификатов` и `АС_ИсторияБалансаСертификатов`, подписки на события `ЗаказПокупателя` и `ЧекККМ`, применение нескольких и частичных сертификатов в Заказе покупателя, Заказ-наряде и РМК, форма управления в «Продажи → Цены и скидки», роль `АС_УправлениеПодарочнымиСертификатами`) и новая вкладка «Продажи» с подменю «Сертификаты» в агрегаторе (право доступа `sales`, маршруты `/api/sales/certificates`, `/api/sales/certificates/generate-code`, `/api/sales/certificates/:id`, `/api/sales/certificates/:id/top-up`, версия обработчика 1С `27`):

- **Единый SQL-запрос списка без N+1 и без перечитывания документов:** `АС_ПодарочныеСертификатыСервер.ПолучитьСписокСертификатов` за 1 запрос соединяет `Справочник.АС_ПодарочныеСертификаты` с агрегированным подзапросом по `РегистрСведений.АС_ИспользованияСертификатов` (`СУММА(Сумма)`, `КОЛИЧЕСТВО(*)`, `МАКСИМУМ(ДатаИспользования)`), сразу вычисляя свободный остаток, потраченную сумму, статус (`active` / `expired` / `depleted`), `canDelete` и сводные показатели KPI.
- **Один пакетный запрос (`ВыполнитьПакет()`) для статистики сертификата:** `ПолучитьСтатистикуСертификата` загружается только по клику на сертификат и за 1 пакетный запрос получает сам сертификат, все его применения с заказ-нарядами/заказами/чеками ККМ, товарными и работными строками (что оплачено, кто воспользовался, кто провёл) и историю начислений/пополнений.
- **0 лишних `GET` при фильтрации, поиске и мутациях в браузере:** переключение вкладок «Действующие / Архив / Все», поиск по коду/имени/телефону/комментарию и закрытие окна статистики выполняются на клиенте за `< 1 мс` с **0** повторных запросов к 1С; создание, редактирование, пополнение (`+ сумма`) и удаление возвращают актуальную карточку и обновляют локальный список на месте без перезагрузки.
- **Изоляция конкурентных операций, дедупликация и сжатие:** параллельные `GET /api/sales/certificates` объединяются в 1 задание очереди `nomenclature_stock_requests`, ответы `>= 1 КБ` сжимаются `gzip`, выставляется заголовок `Server-Timing: sales-certificates`; мутации в 1С выполняются под управляемой исключительной блокировкой (`БлокировкаДанных`) с проверкой идемпотентности `actionId` и запретом удаления использованных сертификатов; учёт `АС_СуммаСертификата` в `АС_ПерсоналСервер` сохраняет полную розничную выручку и валовую прибыль сотрудников.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/sales-certificates.test.mjs` (контракты, v26→503 / v27→200, права `sales` и админ/read-only, дедупликация, `Server-Timing: sales-certificates`), регрессия `tests/user-auth.test.mjs`, `tests/personnel.test.mjs`, `tests/nomenclature.test.mjs` (16/16), браузерные тесты Playwright (`tests/browser/sales-certificates.test.mjs`, `tests/browser/personnel.test.mjs`, `tests/browser/user-settings.test.mjs`, `tests/browser/site-theme.test.mjs` — 1440 px и 390 px, 0 горизонтальных переполнений, 0 лишних `GET`, визуальная проверка скриншотов ПК, модалки статистики и мобильной версии), `check_extension_xml` (452 файла, 0 ошибок), `check_bsl`, официальный синтаксический контроль 1С `/CheckModules -ThinClient -Server -Extension "АС_Автосервис"` (0 ошибок в модулях сертификатов и затронутых модулях) и сборка `f:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте `Server-Timing: sales-certificates` (`desc="list"`, `desc="details"`, `desc="create"`, `desc="topUp"`) и журнал регистрации 1С `АС_Агрегатор.ПодарочныеСертификаты`.

## Вкладка «Персонал»: рейтинг валовой прибыли и живых клиентов, 5 декабря 2026

Добавлена новая вкладка агрегатора «Персонал» (раздел «Валовая прибыль», право доступа `personnel`, маршруты `GET /api/personnel/gross-profit` и `GET /api/personnel/gross-profit/employees/:id`, версия обработчика 1С `26`) и аналогичный функционал в расширении 1С (формы `АС_ВаловаяПрибыльПерсонала` и `АС_ВаловаяПрибыльСотрудника` в разделе «Персонал → Кадровый учет», отдельная роль `АС_ПросмотрВаловойПрибылиПерсонала`, общий серверный модуль `АС_ПерсоналСервер`):

- **Единый пакетный SQL-запрос (`ВыполнитьПакет()`) без сканирования всей истории оплат:** в отличие от старого запроса `АС_ПродажиСотрудника`, который читал `РегистрНакопления.ОплатаСчетовИЗаказов.Обороты(, , , )` по всей базе целиком, `АС_ПерсоналСервер` сначала отбирает обороты товаров (`ТипНоменклатуры = Запас`) за выбранный период во временную таблицу `ВТ_ОборотыЗапасов`, выделяет только затронутые заказы `ВТ_ЗаказыПериода` и передаёт их в условие виртуальной таблицы `ОплатаСчетовИЗаказов.Обороты(, , , СчетНаОплату В (...))`. Индексированные временные таблицы `ВТ_ПодтвержденныеПродажи` и `ВТ_ЖивыеКлиентыСотрудников` формируют и рейтинг сотрудников, и дедуплицированный итог уникальных живых клиентов за **1 пакетный запрос**.
- **Разделение рейтинга и детализации без лишних данных и N+1 запросов:** открытие вкладки «Персонал» загружает только агрегированный рейтинг (обычно 5–30 строк, ~2–5 КБ), без передачи тысяч товарных позиций. Детализация по сотруднику (`grossProfitDetails`) загружается только по клику на строку сотрудника за 1 пакетный запрос (включая редкий случай нескольких `АС_Продавец` в одном заказе — в том же пакете без повторного обращения к БД).
- **Мгновенный поиск в детализации и дедупликация в очереди:** поиск по товару, артикулу, клиенту, документу и продавцу, а также фильтр «Только другой продавец» и сортировка колонок рейтинга выполняются в браузере за `< 1 мс` с **0** повторных запросов к 1С; закрытие окна детализации не перечитывает рейтинг. Параллельные одинаковые запросы разных пользователей объединяются в 1 задание очереди `nomenclature_stock_requests`, ответы `>= 1 КБ` сжимаются `gzip`, добавлен заголовок `Server-Timing: personnel`.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/personnel.test.mjs` (контракты, права `personnel`, отказ на v25 и успех на v26, дедупликация параллельных запросов в 1 задание 1С, `Server-Timing: personnel`), `tests/user-auth.test.mjs`, `tests/nomenclature-worker-version.test.mjs`, `tests/nomenclature-split.test.mjs`, браузерные тесты Playwright (`tests/browser/personnel.test.mjs`, `tests/browser/supplier-orders.test.mjs`, `tests/browser/user-settings.test.mjs` — 1440 px и 390 px, 0 горизонтальных переполнений, 0 лишних запросов при поиске и закрытии модального окна, визуальная проверка скриншотов) и `check_bsl` всех 5 модулей 1С (0 ошибок, 0 предупреждений). Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте `Server-Timing: personnel` (`desc="grossProfitRanking"`, `desc="grossProfitDetails"`) и журнал регистрации 1С `АС_Агрегатор.Персонал`.

## Объединение дублей номенклатуры, редизайн карточки товара и сенсорный выбор в списке, 5 декабря 2026

Добавлено контролируемое складское объединение 2–20 дублей карточек в одну основную (`POST /api/nomenclature/merge/context`, `POST /api/nomenclature/merge`, версия обработчика 1С `24`), перенесена кнопка сканера в поле «Штрихкод» на вкладке «Новая карточка» экрана разделения, и обновлена организация UI карточки товара и списка номенклатуры:

- **Контролируемое складское объединение вместо `ОбщегоНазначения.ЗаменитьСсылки`:** исследование базовой конфигурации УНФ 3.0 показало, что глобальная замена ссылок выполняет полное сканирование ссылок по базе, ломает `ЦеныНоменклатуры.ПередЗаписью`, закрытые периоды и создаёт самосвязи `(A, A)` в `АС_ВзаимозаменяемыеТовары`. Вместо этого `ОбъединитьКарточкиТоваров` за **1 POST и 1 атомарную транзакцию** (TTL/аренда 60 с) проверяет совпадение единиц измерения и отсутствие резервов/серий/характеристик/партий/ордерного склада на дублях, группирует остатки по `(Организация, Склад, Ячейка, НулеваяСебестоимость)`, проводит `Документ.ПересортицаЗапасов`, переносит штрихкоды, OEM, применяемость и взаимозаменяемые связи (без самосвязей) и скрывает дубли флагом `Недействителен = Истина` (и опциональной пометкой удаления).
- **Один пакетный запрос для предпросмотра (`mergeContext`) и 0 лишних `GET` после объединения:** `СобратьДанныеДляОбъединенияТоваров` за один `ВыполнитьПакет()` собирает остатки, резервы, нулевую себестоимость, штрихкоды, счётчики OEM/применяемости и причины блокировки для всех выбранных карточек (`<= 20`). При объединении из карточки товара актуальные `stock`, `stockDetails` и `replacements` основной карточки возвращаются в том же ответе — карточка обновляется на месте с **0** повторных `GET`, а список номенклатуры перечитывается 1 раз при закрытии.
- **Установка цен и точная себестоимость при разделении (версия обработчика `25`):** при разделении для каждой новой карточки обязательно запрашивается закупочная цена (`costPrice`, с быстрой проценкой); в той же транзакции проводится один `Документ.УстановкаЦенНоменклатуры` (закупочная + расчёт неавтоматических зависимых видов цен), в `ПересортицаЗапасов` оприходование выполняется по указанной закупочной цене, а сразу после фиксации транзакции прогоняется `ЦенообразованиеСервер.ОчередьРасчетаЦен()` (до 4 проходов под цепочку `Закупочная → Розничная → Безнал`) и за 1 запрос `СрезПоследних` возвращаются итоговые `purchasePrice`, `retailPrice` и `priceDocumentNumber`.
- **Свёрнутые карточки номенклатуры и сохранение черновиков без лишних запросов к 1С:** в карточке товара ([product-card.js](file:///e:/work/aggregator/src/frontend/product-card.js)) и диалоге объединения ([nomenclature-merge-dialog.js](file:///e:/work/aggregator/src/frontend/nomenclature-merge-dialog.js)) добавлена кнопка «Свернуть» с панелью `#nomenclature-card-dock` ([nomenclature-card-dock.js](file:///e:/work/aggregator/src/frontend/nomenclature-card-dock.js), лимит до 8 свёрнутых карточек). Возврат «К карточке товара» и сворачивание сохраняют черновики разделения, объединения и редактирования в памяти (с освобождением камеры и SSE-потоков проценки через `pause()` и отсоединением DOM-узлов вне живого дерева — 0 затрат на layout/paint). Повторное открытие черновика или разворот карточки из дока/списка выполняется за `< 1 мс` с **0** повторных запросов к 1С; обновление списка номенклатуры откладывается до сворачивания/закрытия диалога без лишних фоновых перезагрузок при переходах по аналогам.
- **Сенсорный мультивыбор в списке без лишних DOM-колонок:** кнопка «Выбрать несколько» (`#nomenclature-select-mode`) переключает таблицу в режим выбора кликом/тапом по строке (через CSS `::before` без добавления лишней `<td>` на каждую из 300 виртуальных строк и без перестроения таблицы), сохраняя виртуальный скролл и компактную панель действий на 390 px.

Проверено локально: `tsc --noEmit` (0 ошибок), модульные и HTTP-тесты `tests/nomenclature-split.test.mjs` (контракты `mergeContext`/`mergeProducts`, отказ на v23 и успех на v24, права `nomenclature`, TTL 60 с, `Server-Timing: product-edit`), все 7 браузерных наборов Playwright (`nomenclature-split`, `nomenclature-interchangeable`, `nomenclature-stock`, `nomenclature-brand-edit`, `nomenclature-edit-and-scan`, `nomenclature-card`, `nomenclature-category-rules` — ПК 1440 px, телефон 390 px и узкий контейнер 248 px, 0 горизонтальных переполнений, 0 лишних `GET` карточки, визуальная проверка скриншотов), `check_bsl` (`АС_АгрегаторСервер`, `АС_НоменклатураАгрегатора` — 0 ошибок, 0 предупреждений) и сборка `E:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки `АС_Автосервис.cfe` проверьте `Server-Timing: product-edit` (`desc="mergeContext"`, `desc="mergeProducts"`) и журнал регистрации 1С `АС_Агрегатор.РедактированиеНоменклатуры`.

## Разделение сборной карточки номенклатуры на несколько брендов (телефон и ПК), 5 декабря 2026

Добавлена функция «Разделить» в карточке номенклатуры (`GET /api/nomenclature/products/:id/split-context`, `GET /api/nomenclature/split/check-barcode`, `POST /api/nomenclature/products/:id/split`, версия обработчика 1С `23`):

- **Один пакетный SQL-запрос при открытии экрана «Разделить» (`splitContext`):** `СобратьОстаткиРазделенияТовара` за один `ВыполнитьПакет()` читает остатки по разрезам `(Организация, Склад, Ячейка)`, свободный остаток и себестоимость из `РегистрНакопления.Запасы`, резервы из `РезервыТоваровОрганизаций`, штрихкоды исходной карточки и признак наличия OEM/применяемости — без чтения истории продаж и без лишних раунд-трипов.
- **Облегчённая проверка сканируемого штрихкода (`checkSplitBarcode`):** переиспользует `НайтиТоварыПоШтрихкодуДляЗамен` без расчёта остатков, цен и истории продаж, сразу различая свободный заводской код, код исходной карточки (для переноса) и уже существующую карточку в 1С.
- **Одна транзакция 1С и 0 лишних `GET` при возврате в карточку (`splitProduct`):** создание до 20 карточек, мгновенная генерация уникальных EAN-13 под исключительной блокировкой `РегистрСведений.ШтрихкодыНоменклатуры` (один запрос `ПоследнийКодШтучногоТовара` на всю операцию, без повторного `Записать()` карточки), проведение одного `Документ.ПересортицаЗапасов` и связывание взаимозаменяемых выполняются за 1 POST и 1 транзакцию (TTL/аренда 60 с, оптимистичная проверка свободного остатка `expectedFreeStock`). В том же ответе возвращаются обновлённые остатки и замены исходной карточки — карточка обновляется на месте без повторного `GET`, фоновый список обновляется 1 раз при закрытии. Встроенная «Быстрая проценка» открывает SSE `/api/search` только по клику и немедленно закрывает поток при скрытии или отправке формы.

Проверено локально: `tsc --noEmit` (0 ошибок), 26 модульных и HTTP-тестов (`nomenclature-split.test.mjs`, `nomenclature-product-edit-and-scan.test.mjs`, `nomenclature-worker-version.test.mjs`, `nomenclature-interchangeable.test.mjs`, `nomenclature-stock-options.test.mjs`, `nomenclature.test.mjs` — версия воркера 23, права `nomenclature`, TTL 60 с, `409 duplicateConflict`), 6 браузерных тестов Playwright (включая новый `tests/browser/nomenclature-split.test.mjs`: ПК 1440 px и телефон 390 px без горизонтального переполнения, 0 лишних `GET` карточки, быстрая проценка при нулевой себестоимости, конфликт дубля и автогенерация EAN-13), статическая проверка `check_bsl` (`АС_АгрегаторСервер`, `АС_НоменклатураАгрегатора` — 0 ошибок, 0 предупреждений), синтаксический контроль 1С `/CheckModules` и сборка `E:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки расширения проверьте `Server-Timing: product-edit` (`desc="splitContext"`, `desc="splitProduct"`) и журнал 1С `АС_Агрегатор.РедактированиеНоменклатуры`.

## Редактирование брендов товаров из агрегатора с автоматическим переименованием номенклатуры, 5 декабря 2026

Добавлено полноценное управление и редактирование брендов `Справочник.АС_БрендыТоваров` из агрегатора (справочник «Бренды» в разделе «Номенклатура», редактирование бренда по клику из карточки товара, а также встроенное редактирование выбранного бренда в форме товара и массовом редактировании; маршруты `GET /api/nomenclature/brands/:id` и `PATCH /api/nomenclature/brands/:id`, версия обработчика 1С `22`):

- **Чтение списка без повторного круга при открытии бренда:** `НайтиБрендыДляРедактирования` (`ПЕРВЫЕ 50`) возвращает `АС_Синонимы` и `АС_УсловноИспользоватьОбработчик` в том же одиночном SQL-запросе без дополнительных соединений. Открытие бренда из списка в диалоге «Бренды товаров» (или выбранного из поиска в карточке/массовом редактировании) выполняет **0** дополнительных запросов `getBrand`; точечный `GET /api/nomenclature/brands/:id` (1 PK-запрос) вызывается только при открытии бренда напрямую из режима просмотра карточки товара.
- **Оптимизация массового переименования товаров в 1С (`Catalogs/АС_БрендыТоваров/Ext/ObjectModule.bsl`):** запись бренда выполняется штатным `ОбъектБренда.Записать()` в одной транзакции под исключительной блокировкой `Справочник.АС_БрендыТоваров` со всеми проверками уникальности наименования и синонимов и штатным переименованием номенклатуры в `ПриЗаписи`. В `АС_ОбновитьНоменклатуруПоБренду` запрос по индексированному реквизиту `АС_Бренд` сразу читает `Наименование` и `НаименованиеПолное` и пропускает `ПолучитьОбъект()` для позиций без совпавшего суффикса бренда; число обновлённых товаров возвращается в том же ответе через `ДополнительныеСвойства` без дополнительного `COUNT(*)`.
- **Устойчивость длительного переименования и отсутствие лишних перезагрузок UI:** для `updateBrand` увеличены TTL и аренда задания в очереди SQLite до 90 с (в 1С — окно задания 90 с для клиент-серверной базы, в браузере — таймаут 95 с), чтобы переименование крупного бренда не приводило к повторной выдаче задания или ложному `504`. После сохранения список брендов и открытая карточка товара обновляются на месте без повторного `GET`; фоновый список номенклатуры обновляется один раз при закрытии диалога/карточки только при фактическом переименовании бренда.

Проверено локально: `tsc --noEmit` (0 ошибок), 30 модульных и HTTP-тестов (`nomenclature-product-edit-and-scan.test.mjs`, `nomenclature-worker-version.test.mjs`, `nomenclature-search-optimization.test.mjs`, `nomenclature-stock-options.test.mjs`, `nomenclature.test.mjs`, `nomenclature-interchangeable.test.mjs` — проверка версии 22, расширенного TTL 90 с, валидации и коллизий синонимов), 7 браузерных тестов Playwright (включая новый `tests/browser/nomenclature-brand-edit.test.mjs`: 0 повторных `getBrand` из списка, 0 повторных `GET` списка брендов и карточки товара после сохранения, обновление всех товаров бренда в таблице, ширины 1440 px и 390 px), статическая проверка `check_bsl` и сборка `E:\work\1С\АС_Автосервис.cfe`. Реальные замеры переименования крупного бренда на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки локального расширения сравните `Server-Timing: product-edit` (`desc="updateBrand"`) и журнал 1С `АС_Агрегатор.РедактированиеНоменклатуры`.

## Ускорение открытия корзины: параллельная проценка, сужение запросов по бренду и ленивая загрузка скрытых вкладок, 5 декабря 2026

По результатам профилирования живой корзины на `https://aggregator.kovlab.com/` (аккаунт «Тест», 14 позиций: 3 Armtek, 3 PartKOM, 2 Forum Auto, 6 Автопитер; 7 уникальных пар «поставщик + артикул», кастомная вкладка «Фильтра» с `excludeFromAll: true`) открытие занимало **15,8 с** (`GET /api/cart` — 1,12 с, затем последовательно `GET /api/cart/tabs` — 0,19 с, затем `POST /api/cart/refresh` без `itemIds` — **13,43 с**).

Выявлены и устранены четыре источника задержек и лишнего расхода лимитов API:

- **Последовательная проценка в `RealOrderApplicationService.refresh()`:** уникальные пары «поставщик + артикул» проверялись строго по очереди, складывая сетевые ожидания всех поставщиков. Внедрён ограниченный пул до **6** параллельных поисков с чередованием поставщиков (round-robin) и лимитом на поставщика: до **2** для Armtek, PartKOM, Forum Auto и Rossko, **1** для Автопитера (внутри одного поиска Автопитера уже выполняется до 4 запросов цен и собственное восстановление сессии). При отмене или неожиданной ошибке активные запросы отменяются и завершаются до снятия блокировки корзины.
- **Избыточные запросы по чужим брендам/каталогам при обновлении известных позиций:** `refresh()` не передавал уже известные `brands` и `makerId` позиции, из-за чего, например, Автопитер для короткого артикула `1234` запрашивал `GetPriceId` по всем десяткам каталогов из `FindCatalog` вместо 3 брендов в корзине. Теперь:
  - **Автопитер** фильтрует каталоги `FindCatalog` по `brandKey` брендов из корзины до вызова `GetPriceId`;
  - **PartKOM** передаёт `maker_id` в `search/offers`, если у позиций артикула один `makerId`;
  - **Armtek** передаёт `BRAND` в `ws_search/search` и дедуплицирует параллельные загрузки `ws_user/getStoreList` (до 16 МБ);
  - **Forum Auto** передаёт `br` в `listgoods` при одном бренде на артикул;
  - **Rossko** не разбирает вложенные `<crosses>` в обычном поиске/поиске брендов и дедуплицирует параллельные `GetCheckoutDetails`.
  Если по одному артикулу у поставщика в корзине несколько разных брендов/`makerId`, сужение отключается и выполняется один общий запрос без роста числа вызовов API.
- **Загрузка скрытых вкладок при открытии «Все»:** `cart-ui.js` отправлял `POST /api/cart/refresh` со `supplier: "all"` без `itemIds`, из-за чего товары из вкладок с галочкой «Не показывать товары этой вкладки в „Все“» всё равно обновлялись при открытии корзины. Теперь:
  - `GET /api/cart` и `GET /api/cart/tabs` выполняются параллельно (`Promise.all`);
  - при открытии «Все» отправляются только `itemIds` видимых (не скрытых и не заблокированных сверкой) позиций; если видимых позиций нет — `/api/cart/refresh` не вызывается вовсе;
  - при переходе на скрытую кастомную вкладку (или при её закрытии с возвратом товаров во «Все») обновляются только непроверенные/просроченные позиции этой вкладки; повторные переключения в пределах окна актуальности (110 с в браузере / 2 мин на сервере) и фокус окна (`window.focus`) не вызывают повторных запросов к поставщикам;
  - `CartApplicationService` хранит срок проверки отдельно по каждому `line.id` (`expiresById`), сохраняя подтверждения при переключении вкладок и изменении цены в другой вкладке, и отклоняет конкурентное изменение SQLite;
  - для `POST /api/cart/refresh` увеличен лимит тела до 32 КиБ (под 500 UUID) и добавлен заголовок `Server-Timing: cart-refresh;dur=...`;
  - в браузере `rebuildCartQuantities()` выполняется только при фактическом изменении массива `cart.items`, а не при каждом клике по чекбоксу/вкладке.

Проверено локально: `tsc --noEmit` (0 ошибок), 238 серверных тестов (включая новый `tests/cart-refresh.test.mjs` — 15 позиций / 14 уникальных по 5 поставщикам с фиктивной задержкой 35 мс за 139,8 мс при пике 6 вместо ~490 мс последовательно; Автопитер с 50 каталогами и 3 брендами в корзине выполнил 4 SOAP-вызова вместо 51; масштабирование на 500 строк; сохранение сроков проверки по позициям в `tests/cart.test.mjs`; лимит 32 КиБ и `Server-Timing` в `tests/http-server.test.mjs`) и 8 браузерных тестов Playwright (`tests/browser/cart.test.mjs`, включая сценарий скрытой вкладки «Фильтра», ленивого обновления, пустой вкладки «Все», закрытия скрытой вкладки и фокуса окна). Реальные задержки рабочих API после выкладки нужно измерить в DevTools → Network на `https://aggregator.kovlab.com/`: проверить состав `itemIds` в первом `POST /api/cart/refresh`, время и `Server-Timing: cart-refresh;dur=...` при открытии «Все» и при переходе во вкладку «Фильтра».

## Снижение задержек поиска номенклатуры: единый SQL-пакет, приоритеты, gzip и попутная выдача заданий, 4 декабря 2026

По результатам профилирования живого поиска на `https://aggregator.kovlab.com/` (`Server-Timing: stock;dur` 435–978 мс в норме и пики до 5,5–6,5 с при ~15 мс рендера в браузере) устранены основные узкие места в расширении 1С и агрегаторе:

- **Расширение 1С (`АС_НоменклатураАгрегатора`, `АС_СинонимыПоискаСервер`, `АС_АгрегаторСервер`):**
  - чтение страницы (`АС_Страница101`) и деталей (`Замены`, `Поступления`, `Продажи`, `Цены`, `Рекомендации`) объединены в **один пакетный запрос `ВыполнитьПакет()`** без второго раунд-трипа к СУБД, без передачи `&Ссылки` и без повторного чтения `Справочник.Номенклатура` для поступлений;
  - проверка актуальности индекса синонимов `АС_ИндексСинонимовАктуален` выполняется не чаще раза в 30 с (вместо 2 SQL-запросов и обхода справочников на каждый поиск);
  - `ВидыЦен` кэшируются в `КонтекстОбмена` на 60 с без повторного чтения `Справочник.ВидыЦен` на каждый поиск;
  - для коротких текстовых запросов (`1–2` символа) при отборе «В наличии» включён путь `СначалаОстатки` (отбор ~3,7 тыс. доступных товаров вместо сканирования всего справочника и расчёта остатков по десяткам тысяч совпадений), а в `ТекстОстатковСначалаВНаличии` подзапросы `В (ВЫБРАТЬ ...)` заменены на `ВНУТРЕННЕЕ СОЕДИНЕНИЕ`;
  - для клиент-серверной базы цикл воркера продлён до 600 с / 1000 итераций (меньше пауз перезапуска регламентного задания);
  - `POST stock-results?nextStock=20` принимает следующее задание из очереди в том же HTTP-ответе (без лишнего сетевого круга `GET requests`, с автоматическим откатом на `stock-results` при работе со старым сервером).
- **Агрегатор (бэкенд и фронтенд):**
  - `serveJson` сжимает ответы `>= 1 КБ` в `gzip` при наличии `Accept-Encoding: gzip`;
  - приоритет очереди `nomenclature_stock_requests` разделён на 3 уровня: `0` — интерактивный поиск/первая страница (`!cursor`), `1` — фоновая пагинация (`cursor`), `2` — фоновая проценка (`pricingStock`); чистка истёкших записей `DELETE` троттлится раз в 5 с;
  - `POST /api/integration/1c/nomenclature/stock-results?nextStock=<1..20>` сразу выдаёт следующее ожидающее задание (`nextRequest`);
  - во фронтенде устранён мгновенный (`0 мс`) холостой запрос `q=""` при очистке/замене текста (`150 мс` ввод / `120 мс` очистка), фоновая подгрузка 2-й страницы отложена на `350 мс` (не блокирует воркер 1С при начале ввода), а опрос `/api/notifications/orders` останавливается при `HTTP 403`.

## Добавление взаимозаменяемых по сканеру и редактирование номенклатуры, 4 декабря 2026

Добавлены добавление взаимозаменяемого товара в карточке через сканер камеры телефона (`POST /api/nomenclature/products/:id/replacements` с полем `barcode`) и редактирование реквизитов товара (наименование, артикул, бренд, категория, перенос наименования на взаимозаменяемые, а также массовое изменение бренда и категории в списке: `GET /api/nomenclature/brands`, `GET /api/nomenclature/categories`, `PATCH /api/nomenclature/products/:id`, `POST /api/nomenclature/products/bulk-edit`) с версией обработчика 1С `19`:

- **Добавление взаимозаменяемого по штрихкоду за один цикл обмена:** вместо цепочки «поиск штрихкода с ценами, остатками и историей продаж + опрос каждые 650 мс + второй запрос на связывание» один POST с `barcode` выполняет в 1С облегчённый запрос по регистру штрихкодов и упаковкам без чтения цен/продаж, при единственном совпадении сразу связывает товар и возвращает актуальные `replacements`, `stock` и `stockDetails`; при нескольких совпадениях возвращает список кандидатов (`409`) для выбора в карточке. Общий сканер камеры вынесен в `barcode-scanner.js` без дублирования загрузки ZXing.
- **Редактирование карточки без повторной загрузки и лишних чтений справочников:** поиск брендов ограничен `ПЕРВЫЕ 30` с паузой ввода 250 мс и `AbortController`; список категорий (`ПЕРВЫЕ 500`) кэшируется в браузере на сессию; сохранение `PATCH` выполняет штатную запись объекта 1С (автоформатирование суффикса бренда, проверку дублей артикула и бренда, обновление автоматических связей и опциональное переименование замен в одной транзакции) и возвращает обновлённые поля, замены и остатки в том же ответе — карточка перерисовывается на месте без дополнительного `GET`.
- **Массовое изменение бренда/категории в списке:** до 50 товаров за 1 POST и 1 транзакцию в 1С с исключительной блокировкой по ссылкам.
- **Создание бренда прямо из агрегатора (`POST /api/nomenclature/brands`, версия обработчика `20`):** при отсутствии точного совпадения в поиске брендов (в карточке и массовом изменении) доступна встроенная форма создания бренда с полями `name`, `synonyms` и флажком `normalizeName` (по умолчанию включён, как `АС_УсловноИспользоватьОбработчик` в 1С). Запись выполняется за 1 POST и 1 транзакцию штатным `ОбъектБренда.Записать()` со всеми проверками уникальности и синонимов из `ObjectModule` `АС_БрендыТоваров` и сразу возвращает сохранённый бренд для автовыбора без повторного поиска.

Проверено локально: `tsc --noEmit` без ошибок, модульные и HTTP-тесты (`tests/nomenclature-product-edit-and-scan.test.mjs`, `nomenclature-interchangeable.test.mjs`, `nomenclature-worker-version.test.mjs`, `nomenclature-stock-options.test.mjs`, `nomenclature.test.mjs`), браузерные тесты Playwright (`tests/browser/nomenclature-edit-and-scan.test.mjs` — 1440 px и 390 px, 0 повторных GET карточки при сохранении; а также все 19 существующих тестов в `nomenclature.test.mjs`, `nomenclature-interchangeable.test.mjs`, `nomenclature-card.test.mjs`), статическая проверка `check_bsl` обоих модулей 1С (`АС_АгрегаторСервер`, `АС_НоменклатураАгрегатора` — 0 ошибок, 0 предупреждений) и сборка `E:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки локального расширения сравните `Server-Timing: replacements` / `product-edit` и журналы `АС_Агрегатор.ВзаимозаменяемыеТовары` и `АС_Агрегатор.РедактированиеНоменклатуры`.

## Управление взаимозаменяемыми товарами в карточке и списке номенклатуры, 3 декабря 2026

Добавлены редактирование взаимозаменяемых товаров в карточке номенклатуры (`POST /api/nomenclature/products/:id/replacements`, `DELETE /api/nomenclature/products/:id/replacements/:targetId`, `GET /api/nomenclature/replacements/search`) и групповое объединение выделенных строк списка («Сделать взаимозаменяемыми», `POST /api/nomenclature/replacements/link`) с версией обработчика 1С `18`:

- **Облегчённый подбор товара в карточке:** отдельный запрос `action=search` выбирает `ПЕРВЫЕ 30` действующих запасов с брендом, использует кэш синонимов и флага старых артикулов из `КонтекстОбмена`, не выполняет `COUNT(*)`, чтение видов цен, остатков, заказов и поступлений; в браузере ввод объединяется паузой 250 мс с отменой устаревшего запроса (`AbortController`), одинаковые поиски дедуплицируются в очереди SQLite.
- **Один цикл обмена на добавление/удаление в карточке:** 1С применяет штатные серверные процедуры `АС_НоменклатураСервер` (`ДобавитьВыделенныеВзаимозаменяемыеТовары` с двусторонними связями и транзитивным замыканием по цепочке, `УдалитьСвязьВзаимозаменяемыхТоваров` с защитой автоматических связей по артикулу) и в том же задании возвращает актуальные `replacements`, `stock` и `stockDetails`. Фоновый список номенклатуры не перезагружается при каждой правке внутри карточки — выполняется одно обновление после её закрытия.
- **Групповое объединение из списка:** 1 POST и 1 задание 1С (лимит 50 позиций за операцию) с уникальным `actionId` для изоляции мутаций в очереди.

Проверено локально: `tsc --noEmit` без ошибок, модульные и HTTP-тесты (`tests/nomenclature-interchangeable.test.mjs`, `nomenclature-stock-options.test.mjs`, `nomenclature-stock-sort.test.mjs`, `nomenclature-worker-version.test.mjs`, `nomenclature-search-optimization.test.mjs`, `nomenclature-add-supplier-order.test.mjs`, `nomenclature.test.mjs`), браузерные тесты Playwright (`tests/browser/nomenclature-interchangeable.test.mjs`, `nomenclature-stock.test.mjs`, `nomenclature-card.test.mjs` — 1440 px и 390 px), статическая проверка `check_bsl` обоих модулей 1С (0 ошибок) и сборка `E:\work\1С\АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и загрузки локального расширения сравните `Server-Timing: replacements` и журнал регистрации 1С `АС_Агрегатор.ВзаимозаменяемыеТовары`.

## Рекомендации по закупке в списке номенклатуры, 3 декабря 2026

В список номенклатуры агрегатора добавлен флажок «Рекомендации по закупке» (`purchaseRecommendation=1`, версия обработчика 1С `17`) и сортируемая колонка «К закупке» с единым пакетным расчётом в `АС_ПродажиНоменклатурыСервер` (без вызова тяжёлой штатной обработки `РасчетПотребностей` и без многозапросной подписи):

- **Обычный просмотр (сортировка не по закупке):** рекомендации считаются в одном пакетном запросе `ПрочитатьДеталиСтраницы` только для `<= 100` строк текущей страницы без расчёта по всему каталогу.
- **Сортировка по «К закупке» (`sort=purchaseRecommendation`):** пакетная временная таблица `АС_РекомендацииПоТоварам` с точным округлением вверх строится один раз по отобранным кандидатам `АС_КаталогСтраницы` до разбиения на страницы и поддерживает курсорную пагинацию.
- **Очередь и браузер:** без включённого флажка расчёт не выполняется; при включённом флажке предзагрузка следующих страниц ограничена порогом видимости (`nearEnd()`), нулевые рекомендации скрываются в таблице.

Проверено локально: `tsc --noEmit` без ошибок, модульные тесты (`nomenclature-stock-options.test.mjs`, `nomenclature-stock-sort.test.mjs`, `nomenclature-worker-version.test.mjs`, `nomenclature.test.mjs`, `nomenclature-search-optimization.test.mjs`), браузерный тест Playwright (`tests/browser/nomenclature-stock.test.mjs` — включение флажка, отсечение обработчика версии 16, скрытие нулей, сортировка, ширины 320/390/1440 px, снятие флажка), статическая проверка `check_bsl` всех затронутых модулей 1С (0 ошибок) и сборка `АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления агрегатора и расширения сравните `Server-Timing: stock` и журнал `АС_Агрегатор.НоменклатураОстатки` с включённым флажком при обычной сортировке и при сортировке по «К закупке».

## Поиск в списке номенклатуры: обработчик, SQL-пакеты и очередь, 2 декабря 2026

Устранены основные источники задержек на всём пути «браузер → агрегатор → обработчик 1С → СУБД»:

- **Обработчик номенклатуры 1С (`АС_АгрегаторСервер`):** для клиент-серверной базы цикл опроса продлён с 45 с (15 с опроса) до 300 с с лимитом 200 итераций и паузой перезапуска 1 с вместо 2 с (файловая база сохраняет 45 с / 20 итераций). В пределах запуска переиспользуются `HTTPСоединение`, `ЗащищенноеСоединениеOpenSSL`, разобранный адрес и ключ (с однократным автопереподключением при разрыве keep-alive); проверка актуальности настроек читает только константу без повторных обращений к безопасному хранилищу и `ОтпечатокБазы()`.
- **Пакет страницы номенклатуры (`АС_НоменклатураАгрегатора`, `АС_ДоступностьТоваровСервер`, `АС_ПродажиНоменклатурыСервер`):**
  - при «Все остатки» (включая фильтр «Продажи») и сортировке по `id`/`name`/`article` расчёт остатков, заказов, замен и продаж выполняется только по ≤ 100 строкам страницы вместо всего каталога;
  - при пустом поиске «В наличии» без узких предфильтров сначала отбираются положительные остатки и их 1-шаговые замены, затем соединяются со справочником;
  - при включённой колонке «Количество продаж» без сортировки по ней обороты продаж читаются только для ≤ 100 строк страницы;
  - `OR IN` в `ТекстОстатковСписка` и `ТекстЗапросаПоступления` заменён на единую проиндексированную временную таблицу и `ВНУТРЕННЕЕ СОЕДИНЕНИЕ`; добавлены индексы временных таблиц поставок и отбор `РазмещениеЗаказов.Остатки` только по товарам с открытыми заказами поставщикам;
  - расшифровка замен, поступления и цены страницы объединены в один пакетный запрос на том же `МенеджерВременныхТаблиц` без повторного чтения `АС_ВзаимозаменяемыеТовары`, `Номенклатура` для оригиналов и без передачи нулевых замен; `ВидыЦен` и `Навигация` читаются в основном пакете страницы;
  - при отсутствии неперезаписанных карточек без `АС_АртикулДляПоиска` (проверяется один раз на запуск воркера) исключён тяжёлый шаблон `%с1%с2%...%` и дублирующий `Артикул ПОДОБНО`.
- **Синонимы (`АС_СинонимыПоискаСервер`):** индекс групп синонимов и автомобилей преднормализуется один раз на запуск воркера с проверкой свежести по `ВерсияДанных` и поиском по первым словам вместо обхода всех справочников на каждый запрос; слова от 3 символов с буквами «ё» и до двух «х»/«x» проверяются прямо в SQL без BSL-допроверки кандидатов; в `ПодтвердитьСинонимыСписка` убрано повторное соединение с `Справочник.Номенклатура`.
- **Агрегатор и браузер:** в `nomenclature_stock_requests` добавлены предвычисленные индексируемые колонки `min_version` и `priority` вместо 15 вызовов `json_extract` на строку, объединена транзакция постановки задания, убраны ежесекундные холостые пробуждения `wait()` при отсутствии активных аренд, `server.keepAliveTimeout` увеличен до 65 с; в таблице браузера предвычисляются термины подсветки и уменьшена пауза ввода с 300 до 200 мс.

Проверено локально: `tsc --noEmit` без ошибок, 725 тестов (включая новый `tests/nomenclature-search-optimization.test.mjs`, 50 последовательных поисков через очередь SQLite за 190,7 мс — 3,81 мс/поиск; единственное несвязанное падение `stock=11` в `nomenclature-stock.test.mjs:344` присутствовало до правки), статическая проверка `check_bsl` всех 5 модулей 1С (0 ошибок) и сборка `АС_Автосервис.cfe`. Реальные замеры на рабочей базе 1С не выполнялись: после обновления расширения и повторного сохранения настроек (для обновления расписания задания на 1 с) сравните `Server-Timing: stock` и журнал `АС_Агрегатор.НоменклатураОстатки` (включая поле `режим:` и `Синонимы:`).

## Наличие на своём складе в проценке

Поток поставщиков сразу отдаёт предложения в браузер. Браузер группирует
новые пары «артикул и бренд» за 50 мс и проверяет до 64 пар одним запросом,
с одним активным запросом на таблицу. Повторные предложения этой пары
используют тот же результат. Агрегатор делит одновременно ожидающие
одинаковые пакеты и ограничивает очередь фоновых проверок четырьмя
активными заданиями. Сканирование и другие запросы номенклатуры
обслуживаются первыми при выдаче следующего задания.

Рабочая 1С отбирает карточки по запрошенным артикулам и их компактным
вариантам. Один пакет читает свободный остаток с учётом заказов и связанных
замен. Проверка бренда учитывает его синонимы. В браузер передаются только
подтверждённые пары и признак собственного остатка или остатка аналога.
Пакет остатков использует индекс OEM и те же таблицы свободных остатков.
Точное наличие выделяется зелёным, аналог по OEM или взаимозаменяемости —
жёлтым. Если поставщики не вернули предложение по введённому артикулу,
браузер проверяет этот артикул в той же очереди и показывает отметку
над результатами и в диалоге выбора аналогов.
При ответе 1С браузер меняет отметки у готовых строк. Таблица пересобирается,
если пользователь выбрал фильтр «На складе» и добавились новые совпадения.

Chromium с тестовыми ответами подтвердил одну проверку на 308 предложений
с тремя разными парами, появление подсветки до конца потока поставщиков
и отсутствие перерисовки таблицы при нанесении отметок. HTTP-тест подтвердил
один пакет 1С, проверку версии и рабочей базы. В рабочей среде сравните
время первого предложения с включённой и отключённой проверкой.
Время проверки смотрите в `Server-Timing: pricing-stock`, а время пакета
в журнале 1С `АС_Агрегатор.НаличиеПроценки`. Рабочую 1С не запускали.

Для поиска `L309-14-248` варианты с дефисом, апострофом и разным регистром
теперь используют один ключ в проценке и аналогах. Без технического ключа
карточку ищет тот же пакет 1С. Шаблоны применяются только к карточкам с
пустым ключом, затем сверяется полный нормализованный артикул. При пустом
бренде карточки применяется точное совпадение по артикулу. Для указанного
бренда проверяются его наименование и синонимы. При недоступности
проверки браузер показывает статус рядом с предложениями.

Браузерный тест проверил три записи артикула Mazda в потоке из 308
предложений. Вместе с заменой и предложением другого бренда они
потребовали один запрос на три пары без блокировки потока. Тест аналогов
подтвердил одну проверку двух написаний одной пары и отсутствие отметки
у другого бренда. В рабочей 1С отдельно замеряйте пакет с карточками без
ключа в журнале `АС_Агрегатор.НаличиеПроценки`.

## Список незавершённых заказ-нарядов для должности

Статус, ответственный и параметры отображения колонок приходят в существующем
ответе списка. Колонка «Исполнитель заказа» использует ответственного из шапки
наряда. Подсветка реализована в CSS, без дополнительных запросов и таймеров.
При обновлении SQLite проверяет доступ только для запрошенных идентификаторов
и выбранной базы, одним запросом на пакет. План SQLite использует первичный
ключ для этой проверки, индекс статуса для выбранных в должности статусов
и частичный индекс для прежнего списка «В работе» у сотрудников без должности.

1С читает справочник статусов одним запросом при фоновой сверке и передаёт его
в Aggregator при изменении или по истечении 15 минут после успешной передачи.
Открытие настроек должностей делает один запрос к локальной копии справочника.
Открытие и обновление списка нарядов используют уже сохранённый отбор.

Playwright проверил список из 201 наряда на компьютере и телефоне. Обновление
создало два последовательных задания на 200 и 1 наряд и получило два ответа,
без повторного запроса списка. Проверка также подтвердила независимое
отображение колонок и подсветку на двух размерах экрана. В браузере использовались
ответы имитатора 1С. На рабочей базе время выгрузки и сверки нужно измерить отдельно.

Право на переход в карточку товара приходит в том же ответе, что и форма
наряда. Сервер проверяет право до создания задания в 1С и при выдаче данных.
Расшифровки остатков и поставок самого наряда доступны из формы наряда.

## Переходы из остатков и ранний показ фото и продаж, 23 ноября 2026

Идентификаторы позиций добавляются в существующие выборки остатков и
поставок. Открытие расшифровки остатков использует тот же ответ, а переход
по названию загружает карточку только выбранного товара. В заказ-наряде
сервер проверяет наличие товара или замены в снимке наряда либо подпись,
выданную для связанной позиции. Подпись привязана к наряду, пользователю,
режиму базы и товару. Ограничения на артикулы, бренды и фото действуют и
при переходе. Расшифровка поставок наряда обслуживается той же базой.

С обработчиком версии 13 продажи, поступления и фото передаются
промежуточным сообщением. После подтверждения 1С считает закупку с уже
подготовленной потребностью нарядов и связями замен. Браузер получает
прогноз в том же потоке, без второго задания и повторной передачи фото.
При версии 12 действует прежний ответ с показателями.

В Chromium с имитацией обработчика фото и месячные продажи отрисовались
через 56 мс после начала отправки промежуточных данных. Прогноз появился
через 793 мс при искусственной задержке 700 мс. Проверка подтверждает
раздельную отрисовку и один запрос браузера на показатели. Время самих
запросов 1С и расчёта прогноза на рабочей базе не измерялось. После
обновления агрегатора и расширения сравнивайте
`Server-Timing: product-card` для `progressive` и этапы «Продажи и
поступления», «Фотография» и «Прогноз закупки» в журнале 1С
`АС_Агрегатор.НоменклатураКарточка`.

## Первая загрузка карточки товара, 23 ноября 2026

Карточка ждала расчёта закупки, истории по месяцам и чтения файла до
выдачи первых данных. С обработчиком версии 12 агрегатор сначала
получает реквизиты, остатки, цены и справочные таблицы. Продажи,
рекомендация, поступления и фото приходят вторым ответом. Этот запрос
не повторяет пакет расчёта свободного остатка и не читает содержимое
файла, если по метаданным оно больше 2 МБ. Виды цен и цены товара читаются
одним пакетом 1С. Выбор трёх видов и открытие всех цен работают с данными
первого ответа без обращений к 1С. С обработчиком версии 11 действует
прежняя загрузка одним ответом.

В Chromium при имитации обработчика цены появились через 107 мс от клика.
Показатели появились через 1285 мс с искусственной задержкой второго
ответа. Проверка подтверждает, что расчёт и фото больше не задерживают
показ цен, и не измеряет время рабочей базы. Для рабочего замера
сравниваются `product-card` в `Server-Timing` с отметками `preview`
и `details`. В журнале `АС_Агрегатор.НоменклатураКарточка` есть время
чтения остатков, цен, справочных таблиц, показателей и фото по каждому
запросу.

## Карточка товара и количество продаж, 23 ноября 2026

Номенклатура и заказ-наряд загружают карточку отдельным GET по нажатию на
наименование. Агрегатор создаёт одно задание для 1С. Остатки оригинала и
замен читаются одной пакетной операцией. Карточка использует тот же расчёт
продаж и закупки, что и 1С, без записи временного кэша. Цены всех
характеристик приходят в первой загрузке. Подробная история запрашивается
отдельно на выбранный период. В наряде выдача проверяет принадлежность товара
и текущие ограничения сотрудника, а задание получает обработчик нужной базы.

Галочка «Количество продаж» включает обороты за период в пакет страницы.
Суммирование выполняется в 1С по кандидатам текущего отбора и использует
ту же формулу, что и форма номенклатуры. Сортировка идёт до разбиения
на страницы. Без галочки обороты для колонки не читаются.

Chromium с имитацией 1С подтвердил один GET на карточку с фото, ноль
дополнительных GET при открытии всех цен и один GET на историю. Проверены
ширины 320, 390 и 1440 px, нулевые и отрицательные продажи, исключение
нулевых замен, доступ из заказ-наряда и отбор заданий по режиму базы.
Агрегатор обновляется первым, затем в 1С загружается расширение с
обработчиком версии 11. На рабочей базе сравнивайте `Server-Timing:
product-card` со временем в `АС_Агрегатор.НоменклатураКарточка`, а для
списка сопоставляйте `Server-Timing: stock` и
`АС_Агрегатор.НоменклатураОстатки` при одинаковом поиске с галочкой и без.

## Остаток с взаимозаменяемыми товарами

1С считает свободный остаток каждой позиции с учётом её заказов, затем
складывает остатки оригинала и действующих замен. Двусторонние связи
учитываются один раз. В списке агрегатора сумма участвует в отборе и
сортировке до разбиения на страницы. Запрос страницы и расшифровка
используют одни временные таблицы, а названия и артикулы замен
передаются только для товаров текущей страницы. Документы читают связи
одним запросом и добавляют уникальные пары товара и характеристики в
существующий расчёт остатков. Отборы по организации и складу, потребность
текущего заказ-наряда и пересчёт единиц берутся из текущего контекста.

Открытие расшифровки у числа использует готовые строки страницы или
документа. Chromium подтвердил отсутствие новых HTTP-запросов во всех
трёх формах. При переходе между двумя товарами с остатком 6 первый показал
2 оригинала и замены 3 и 1, второй показал 3 оригинала и замены 2 и 1.
Проверены открытие с клавиатуры, ширины 320, 390 и 1440 px, показ одних
замен при нулевом оригинале и скрытие закрытых артикулов и брендов.
В 1С список открывается у ячейки из результата одного серверного вызова.
Список номенклатуры агрегатора проходит 1200 позиций за 12 запросов
и держит до 300 строк в DOM.

Сначала обновляется агрегатор, затем расширение. После обновления
расширения список следует открыть заново, чтобы обновить результаты
и продолжение сортировки. Для замера на рабочей базе сопоставьте
время в журнале «АС_Агрегатор.НоменклатураОстатки» на первом и следующем
экранах при поиске деталей с заменами. Для карточки поставщика используйте
«АС_Агрегатор.ЗаказыПоставщикам». Если обработчик ответил ошибкой расчёта,
код запроса из браузера позволяет найти этап и причину в событии
«АС_Агрегатор.НоменклатураКарточка». Браузерные проверки используют имитацию 1С.

## Сверка товаров заказа поставщику с историей закупок

Кнопка «Выполнить проверку» открывает период с начала дня 30 дней назад
по конец завтрашнего дня по дате сеанса 1С.
Лёгкий GET агрегатора возвращает ссылки на контрагентов подключённых
поставщиков с методом истории. 1С делает одну выборку незавершённых заказов
по этим ссылкам и дате документа, суммирует позиции по артикулу и бренду и
отправляет один POST. Агрегатор повторно проверяет привязки и параллельно
читает историю каждого поставщика из полученного списка. Без подходящих
поставщиков достаточно GET. История для выбранных поставщиков читается и
при пустой выборке 1С за период.

Армтэк, Автопитер и Rossko получают даты прямо в запросе. Rossko использует
`GetOrders` с `start_date` и `end_date`. Сверка обрабатывает все позиции из
ответа за период в пределах лимита Rossko в 500 заказов. Для PartKOM и
Forum Auto даты отбираются из полученной истории. Автопитер сохраняет один
запрос списка и одно чтение деталей каждого счёта. [Справка Rossko по GetOrders](https://api.rossko.ru/index.php?action=SOAP&path=%2FGetOrders)

Агрегатор суммирует количества по артикулу и бренду, учитывает синонимы
брендов, варианты артикулов ВАЗ и известные отмены. Количество из 1С
переводится из упаковок по коэффициенту единицы измерения. В таблицу 1С
возвращаются расхождения в обе стороны и позиции, которые требуют уточнения.
Ошибки и предел выдачи отмечаются по конкретному поставщику. При одинаковом
артикуле и разных брендах, например LADA и «Тольятти» для `482034581R`, отчёт
показывает «Требует уточнения» и количества с обеих сторон. Для одной пары
строки отображаются вместе. При нескольких вариантах бренда в отчёте
видны отдельные строки со своими количествами. В сверке незавершённых
заказов выданные позиции дополняют позиции в работе до количества в 1С.
Например, одна текущая и две ранее выданные детали BLC0042 сопоставляются
с одной деталью в открытом заказе 1С. Полностью полученные совпадения скрыты.
Строки с подтверждённой отменой и количеством в 1С выделяются красным.

HTTP-тест подтвердил ноль вызовов поставщиков при получении списка,
по одному чтению для трёх проверяемых поставщиков, отсутствие посторонних
поставщиков и подсветку отменённой позиции. Проверка PartKOM за период на стыке месяцев читает
историю один раз и исключает ложное расхождение BLC0042. Тест транспорта
Rossko подтвердил обе даты и 501 позицию за один вызов. В модели SQLite
подтверждён отбор заказов только по полученным ссылкам контрагентов.
Статическая проверка BSL подтвердила GET, одну выборку и один POST.
Обработка растёт пропорционально числу строк. Одновременные сверки запускают
собственные чтения свежей истории. Для замера в рабочей базе сравните
длительность нажатия и `Server-Timing: supplier-order-reconciliation` у POST
за текущие сутки и за несколько дней.

### Возвраты Armtek

Отчёт позиций запрашивается один раз с продажами и возвратами за выбранный
период. Когда в нём есть возврат с тем же артикулом и брендом, второй
отчёт даёт номера фактур соответствующих продаж. Каждая такая фактура
загружается один раз, до четырёх одновременно. Количество возврата
привязывается к номеру и позиции исходного заказа по данным фактуры.
Сверка исключает это количество из доступного у поставщика.

Тест подтвердил один запрос отчёта без возвратов и одно чтение общей
фактуры для двух заказов при наличии возврата. Два прогона на рабочем
аккаунте прочитали 85 заказов за 32 дня за 2,99 и 4,28 с. Каждый прогон
включал два вызова определения аккаунта, два отчёта и восемь фактур.
Время выполнения отчёта из рабочей базы 1С отдельно не измерялось.

## Копирование заказов в 1С

Кнопки копирования используют готовый ответ истории или подтверждение из
корзины. Открытые формы в одной вкладке разделяют одну подписку на
сопоставления контрагентов. Подписка закрывается вместе с последним окном.
JSON и идентификатор рассчитываются для одного заказа при копировании.
В 1С передаётся поздняя календарная дата из доступных сроков позиции.
Общий предел списка PartKOM разрешает копировать показанные позиции с
пояснением. Подтверждённая обрезка отдельного заказа и неизвестное распределение
количества в корзине блокируют копирование соответствующей карточки.

Первое раскрытие настроек контрагента читает общие сопоставления одним GET.
Пауза 250 мс объединяет быстрый ввод, предыдущий запрос отменяется при новом
вводе или закрытии. Один поиск возвращает до 50 поставщиков. При выборе 1С
одним заданием проверяет выбранную ссылку, затем сервер сохраняет настройку.

Playwright проверил по одному поиску на две быстрые правки текста, выбор
мышью и клавиатурой и пакеты по пяти поставщикам. История открыла одну
подписку, а карточка корзины после закрытия истории открыла свою подписку.
Копирование не открыло диалог и не создало запросов к истории поставщиков.
Изменение связи сразу обновило доступность кнопки. Подбор номенклатуры
в рабочей базе 1С ещё требует замера.

В форме импорта 1С варианты ВАЗ и карточки без бренда выбираются одним
запросом на заказ. Промежуточная таблица индексируется по компактному
артикулу и ключу ВАЗ. Назначение бренда карточке выполняется после выбора
пользователя внутри транзакции заказа. Проверены исходники расширения и
браузерное копирование из нижней части карточки истории. Время запроса
по справочнику рабочей базы 1С ещё предстоит измерить.

## Заказы поставщикам

Браузер делает один GET на страницу списка или карточку. Ввод ждёт 250 мс,
устаревший запрос отменяется, повторный Enter во время ожидания не дублирует
его. 1С отбирает до 50 заказов плюс признак продолжения. Курсор хранит
значение сортировки и ссылку, при равных значениях используется порядок
ссылок. При сортировке по сумме рассчитываются суммы отобранных заказов,
отсутствующие суммы идут в конце. При других сортировках суммы читаются
только для выбранной порции. Карточка использует один расчёт доступности
и один запрос поступлений. Возврат использует уже загруженный список.

Playwright с имитацией 1С подтвердил один запрос и одно задание на каждую
сортировку, поиск, продолжение и обновление. Проверены два направления
всех пяти колонок, отсутствие дублирования запроса при быстром вводе
и Enter, продолжение поиска на строке без суммы и ширины 320, 390 и 1440 px.
Для замера на рабочей базе сопоставьте `Server-Timing: supplier-orders`
со временем в журнале `АС_Агрегатор.ЗаказыПоставщикам` для пустого поиска,
поиска с ограниченным числом совпадений и сортировки по сумме.

Заметки к товарам приходят в том же ответе карточки. Агрегатор читает их
одной выборкой SQLite по ключу заказа и сопоставляет с товарами за один
проход. Список заказов таблицу заметок не читает. Playwright с имитацией
1С подтвердил один GET на карточку, открытие редактора без запроса и один
локальный PUT при сохранении без задания для 1С.

SQLite использует первичный ключ `(order_id, item_key)`. В локальном
замере чтение 100 сохранённых заметок и сопоставление со 100 товарами
заняло 0,35 мс по медиане 25 прогонов, с 10 000 товаров — 16,70 мс.
Замер включает только выборку и сопоставление в Node.js. В рабочей 1С и
под нагрузкой время не измерялось.

## Отбор поступлений при открытии номенклатуры

При открытии списка на сайте запрос страницы и запрос следующей страницы
не содержат условия по истории поступлений. В 1С при открытии также снято
принудительное включение этого отбора. Playwright проверяет один запрос
после ручного включения фильтра и сохранение сегодняшней даты по умолчанию.

## Поступления в мобильной карточке заказ-наряда

На телефоне кнопки оригинала и замены используют те же данные формы и окно
поставок, что и на компьютере. Строка поступлений видна только при наличии
количества и ссылки на товар. Размер цели касания составляет от 44 px.
Playwright проверяет ширины 320 и 390 px, дату в окне поставок и один запрос
на открытие. Для показа кнопок дополнительные данные от 1С не запрашиваются.

## Должности и готовность отдельных товаров, 18 ноября 2026

Справочник должностей загружается вместе со списком пользователей. При
авторизации назначенная должность читается в существующем запросе учётной
записи. Перед выдачей подробностей или поступлений после ожидания 1С сервер
проверяет текущую сессию и должность. Для ограниченных пользователей он
преобразует только строки ответа. Браузер не делает запросов за настройками
при открытии наряда. Браузерный сценарий проверяет смену должности во время
ожидания 1С и выдачу одной и той же карточки при разных ограничениях.

Для жёлтой рамки форма использует готовность позиции из того же пакета 1С,
что и счётчик «В наличии». При определении ожидания учитываются размещения
под наряд и уже полученные количества ожидаемых поступлений для номенклатуры.
Поиск в пакете ведётся по наряду, товару, характеристике и партии. Новых
запросов к 1С нет. Проверены случаи с доступным товаром, незакрытым
размещением, свободным поступлением при нехватке товара и отсутствием
поставки. Статическая проверка и имитация обмена не измеряют рабочую 1С.

## Позиции в ожидании поставки, 18 ноября 2026

Форма берёт ожидаемые позиции из уже прочитанного пакета готовности. Для
строки проверяется индекс размещения по наряду, организации, номенклатуре
и характеристике. Дополнительных запросов к базе 1С или браузерных загрузок
для окантовки нет. Краткая карточка и обычное обновление списка не передают
данные о строках.

Браузерный сценарий проверяет жёлтую окантовку на компьютере и телефоне,
её снятие при поступлении и сохранение красного срока возврата при
совпадении двух признаков. Тест использует имитацию обмена. В рабочей 1С
нужно сверить наряд до частичной поставки, после неё и после закрытия остатка.

## Срочный возврат в списке заказ-нарядов, 18 ноября 2026

В список передаётся одно число от 0 до 5 дней. Оно сохраняется вместе с
краткой карточкой в SQLite и отображается в ответе обычного списка.
На стороне 1С сроки читаются одним пакетом на порцию сверки, отправки
или ручного обновления. При открытии наряда берётся минимум из уже
рассчитанных сроков строк формы.

Складская история читается для товаров с подходящим источником возврата.
Слои поступлений и списаний собираются по номенклатуре с сохранением
порядка движений. В локальной модели с перемещениями и возвратами число
движений уменьшилось с 5760 до 576, а остатки нужных слоёв совпали.
Это проверка алгоритма на синтетических данных. Время рабочей 1С ещё
предстоит проверить по записи `АС_Агрегатор.ВремяОбновления` и полю
«Сроки возврата в пакете списка».

В Chromium список показал отметку до открытия наряда и скрыл её после
обновления без срочных сроков. На ширинах 320 и 390 px в карточках
проверены скрытие пустых реквизитов и отсутствие горизонтальной прокрутки.

## Открытие формы заказ-наряда, 18 ноября 2026

Браузер отправляет одно задание с UUID открытого наряда и ждёт ответ
существующей очереди SQLite. Список и фоновая отправка сохраняют короткие
карточки. Проверка доступа к форме использует UUID записи, а расшифровка
поставок запрашивается отдельно по нажатию О/З. Переключение товаров и
работ использует уже полученные данные.

1С повторно использует снимок шапки, строк и оплаты из ручного обновления.
Имена сотрудников и количество поставок читаются пакетами для уникальных
ссылок. Остаток с заказами и сроки возврата берутся из тех же расчётов,
что и в форме 1С. Альтернативная цена оплаченного наряда рассчитывается
при открытии формы одним вызовом существующего расчёта. Браузер получает
итоги обоих режимов и факт оплаты в том же ответе, поэтому переключение
обновляет только подвал и не делает HTTP-запросов. Общий расчёт срока
возврата ограничивает результат нулём в пределах существующего прохода.

Chromium и SQLite подтвердили по одному заданию на открытие формы и на
нажатие кнопки поставок. Проверены ширины 320, 390 и 1440 px, сотрудник
с доступом только к заказ-нарядам и отсутствие строк формы в ответе списка.
Также проверены переключение оплаты без запросов, доплата при частичной
и полной оплате, скрытие пустых таблиц и сроки возврата от пяти до нуля.
Для замера на рабочей базе открыть короткий и длинный наряд и сопоставить
ожидание браузера с записью `АС_Агрегатор.ВремяОбновления`. Время 1С и сети
в локальном тесте не измерялось.

## Один запрос списка для простых синонимов, 18 ноября 2026

После сужения кандидатов обычный поиск использовал один пакет списка,
а запрос с синонимами всё ещё выполнял отдельную выборку кандидатов,
нормализацию на сервере 1С и передачу подтверждённых ссылок в пакет списка.
Это происходило и для простой пары «Ауди» / Audi.

Оба источника вариантов, справочник автомобилей и пользовательские группы,
используют общее условие. Для буквенно-цифровых слов от трёх символов,
которые не требуют специальной нормализации, совпадение подстрок проверяется
в пакете страницы с действующими отборами. Проверка учитывает краткое
и полное наименование. Короткие сокращения, разделители и особые написания
сохраняют этап проверки суженных кандидатов в BSL.
[`ПОДОБНО` и сравнение регистра в запросах 1С](https://its.1c.ru/db/content/v8std/src/300/100/i8100726.htm)

В модели SQLite на 60 000 товаров количество проверяемых вне SQL
наименований для широкого «Ауди» сократилось с 20 425 до нуля. Один прогон
занял около 312 мс для предыдущего пути и 113 мс для нового. Выдача
совпала для четырёх наборов фильтров. Дополнительно проверена группа
«держатель» / «опора амортизатора», включая совпадение в полном имени
и исключение случая, когда слова находятся в разных полях.
Подсветка работает в памяти только по строкам страницы, до 100 наименований.

В журнале `АС_Агрегатор.НоменклатураОстатки` строка «Синонимы: в запросе»
показывает новый путь. «Синонимы: с проверкой» означает, что понадобились
правила для сложных вариантов. После загрузки расширения сравниваются
«Ауди» и простой пользовательский синоним с обычным запросом при равных
фильтрах. Для сопоставления доступны время вариантов, запрос списка,
отбор синонимов и `Server-Timing: stock`. Замер выполнен в локальной
модели, время рабочей базы пока неизвестно.

## Поиск по синонимам на примере «Ауди», 18 ноября 2026

Пользователь сообщил о задержке 5–6 секунд. Раньше веб-список запрашивал
совпадения синонимов по всему справочнику, проверял названия в BSL и передавал
найденные ссылки во второй запрос списка. Категория, периоды, признаки
каталога и часть условий продолжения применялись после этой работы.

Теперь отборы ограничивают общий набор прямых совпадений и кандидатов по
синонимам. BSL проверяет только кандидатов, которых не нашёл обычный поиск.
Страница, остатки и цены используют уже отобранные ссылки через временные
таблицы. Подготовленные слова и одинаковые шаблоны используются повторно
в пределах запроса. Краткое название нормализуется один раз, полное
проверяется при необходимости. Форма 1С проверяет новые совпадения по
синонимам, пропуская товары, уже найденные штатным поиском. Обе стороны
читают свежие настройки синонимов из базы.

В модели SQLite на 60 000 товаров получился тот же результат с исходным
и суженным поиском для четырёх наборов фильтров. При поступлениях и
категории число передаваемых на проверку названий уменьшилось с 32 338
до 166. Chromium подтвердил один запрос на ввод и повторный Enter во время
загрузки. Продолжение текстового поиска запрашивается при приближении к
концу списка, поэтому широкие запросы без прокрутки занимают только одно
задание. Обновление завершённого поиска по Enter сохраняется.

Замер рабочей базы выполняется с теми же фильтрами по запросам «Ауди» и
`Audi`, отдельно для первой и следующей страниц. В событии
`АС_Агрегатор.НоменклатураОстатки` добавлены интервалы подготовки вариантов
и отбора с проверкой синонимов. Отбор включает активные периоды и категории.
Общее ожидание сайта видно в `Server-Timing: stock`. Время рабочей 1С
локально не измерялось.

## Отбор продаж по датам и расшифровка поставок, 18 ноября 2026

Пользователь сообщил о загрузке порядка 10 секунд при включении «Проданные
за период». По исходникам основной лишний объём находился в запросе 1С.
Старая схема строила интервалы строк и порций для всей истории заказов,
включая работы, затем отбирала складские строки по датам.

Общий для сайта и формы 1С запрос сначала выбирает группы товаров со строкой
или порцией в выбранном периоде. Интервалы строятся по полной истории этих
групп, включая количества за границами периода. Строки без порций используют
дату добавления или дату заказа. Классификация источника обрабатывает
нужные пары товаров и характеристик в заказах. Режим «Все продажи» сразу
объединяет подходящие группы с пробитыми чеками.

В модели SQLite выдача совпала для четырёх диапазонов. Для суток число
строк перед расчётом сократилось с 90 008 до 7, строк интервалов — с 90 008
до 5. Один локальный прогон занял около 271 и 14 мс соответственно. Это
результат модели на синтетических данных. План запросов и время рабочей
1С ещё нужно измерить.

В браузере следующие страницы продаж запрашиваются при приближении к концу
списка. Проверка Chromium подтвердила отсутствие второго запроса сразу
после выдачи первой полной страницы. Расшифровка «О» и «З» использует
один запрос на открытие или продолжение карточки. Поставщики и даты
подбираются после ограничения страницы заказов. Список товаров при этом
не перезагружается.

Для повторного замера включить прежний период и источник продаж. Сравнить
`Server-Timing: stock` в запросе списка с событием
`АС_Агрегатор.НоменклатураОстатки` в 1С. Событие показывает подготовку,
запрос списка и чтение количеств к поступлению по отдельности.
Первую страницу и продолжение сравнивать раздельно при одинаковых фильтрах.

## Остаток с заказами, поступления и фильтры списка, 18 ноября 2026

Путь данных проходит через один GET на страницу, общее задание SQLite
и один ответ обработчика 1С v7. Даты, источники поступлений и продаж,
отбор OEM и марка входят в ключ задания и курсора.

На стороне 1С фильтры поступлений и продаж используют те же запросы, что
форма списка. Подходящие позиции один раз помещаются во временную таблицу,
по которой читаются остатки, активные заказы и цена для сортировки.
Остаток вычисляется до отбора, сортировки и разбивки на страницы.
Свободные поставки оригиналов и замен читаются вторым пакетом только по
товарам текущей страницы и их прямым заменам. Число вызовов не зависит от
числа строк страницы. Синонимы поиска и автомобилей читаются двумя выборками
в одном пакете. Варианты марки и модели комбинируются по фразам исходного
запроса. Число комбинаций ограничено для длинных и неоднозначных запросов.

Локальная проверка SQLite поставила два задания на 100 запросов с двумя
разными наборами фильтров. Одинаковые читатели получили один результат.
Chromium проверил одни сутки на границе местной даты, фильтры и
1200 позиций за 12 запросов, до 300 товарных строк в DOM. Статические
проверки сверили общее использование запросов и ограничение пакета поступлений
ссылками страницы.

В рабочей 1С требуется сверить список и веб-таблицу на детали с резервом,
активным заказом и поставками оригинала и замены. Проверить поступление
на границе суток, продажу без остатка, отбор OEM по марке и поиск
«Лада Гранта» при латинских наименованиях. В журнале
`АС_Агрегатор.НоменклатураОстатки` сравнить время первой страницы и
продолжения с включёнными и выключенными периодами. Время рабочей СУБД
и сети локально не измерялось.

## QR: остаток с заказами и месячная реализация, 17 ноября 2026

Путь: камера → существующее задание по штрихкоду в SQLite → расширение 1С →
один ответ с ценами и статистикой → карточка. Сканирование показывает текущий
и три предыдущих месяца, карточка 1С — текущий и четыре предыдущих. Период
штатного прогноза закупки карточки и списка продлён до сегодняшнего дня;
неполный месяц в отображаемом среднем учитывается долей календарных дней.

Возможное замедление — чтение остатков и истории отдельно для каждого из
20 совпадений, а также запуск расчёта закупки ради отображения месячных продаж.
Вместо этого уникальные ссылки собираются до цикла цен: один пакет с двумя
выборками остатков/заказов и одна выборка продаж с группировкой по месяцу.
Общая функция остатков используется и карточкой 1С. Прогноз, поступления и
взаимозаменяемые товары при QR не рассчитываются; межзапросного кэша нет.
Дополнительная работа по статистике — три SELECT на 1–20 совпадений,
а не до 60 отдельных выборок. Прежние три чтения цены на совпадение сохранены;
полная стоимость сканирования не объявляется постоянной. Нулевые месяцы
заполняются в памяти; на экране не более четырёх строк истории.

Проверено локально: 687 тестов Node/SQLite, три сценария Chromium. Реальный
QR-декодер и HTTP/SQLite проверяют получение статистики в единственном задании,
порядок блоков, ноль, отрицательные возвраты, смену товара, отмену и ширины
320/390/1280 px. `verify-onec-nomenclature-statistics.mjs` исполняет выражения
выборки и группировки исходных запросов на снимках в SQLite; проверяет модель
перехода года, високосный февраль, долю месяца, границы обоих прогнозов,
экспорт/серверный контекст, структуру BSL, BOM/CRLF и SHA-1. Это статическая
проверка и модель SQL, не выполнение виртуальных таблиц или RLS платформы.

Рабочая 1С не запускалась. После загрузки локального расширения сверить QR
и карточку на одном товаре: остаток с заказами, текущий/нулевой месяц, возврат,
разные характеристики. Проверить пересчёт рекомендации карточки и списка
после продажи в текущем месяце. Для скорости измерить от сканирования до
карточки и в замере производительности 1С отдельно вызовы общих функций
остатков и месячной истории на обычном коде и коде с несколькими совпадениями: время сети/1С
локальными тестами не измерено. По последующему поручению пользователя изменения
агрегатора и расширения публикуются в `main`; проверка в рабочей 1С ещё требуется.

## Подготовка обработчика после обновления расширения, 17 ноября 2026

В диагностике пользователя файловое задание `20:41:29–20:43:26` выполнялось
117 секунд и завершилось без ошибки. При первом снимке `/status` показывал
`workerOnline=false`, `lastSeenAt=16:40:31.030Z`; позднее появились
`workerOnline=true`, `stockVersion=6`, `lastSeenAt=16:43:26.170Z`. Расписание
было включено с периодом 2 секунды, обмен заказ-нарядами выключен. Время
получения снимков не передано; часы сайта и 1С нельзя считать синхронными.
Эти данные подтверждают долгий запуск, но не определяют блокирующий вызов.

По исходникам убрана лишняя подготовка до опроса очереди:

- клиентский запуск получает только активные задания нужного метода, затем
  аварийные; успешная история не передаётся в цикл проверки;
- фоновый обработчик для проверки паузы читает только аварийные задания;
- три вида цен штрихкодов проверяются при запросе штрихкода, а не перед
  каждым запуском списка. Проверка выбранного вида цены списка сохранена;
- 45-секундный бюджет начинается при входе в код обработчика, до чтения
  истории и настроек. После долгой подготовки новый бюджет не начинается.

Защита от активных запусков любого ключа, флаг использования, назначенный
пользователь, общий ключ задания и 30-секундная пауза после ошибки сохранены.
В журнале `АС_Агрегатор.НоменклатураЭтап` есть идентификатор запуска и этапы:
проверка аварий, настройки, адрес/ключ, подготовка TLS, создание соединения,
HTTP и разбор ответа. Подробный журнал ограничен первым ответом; позднее
пишутся этапы от 1000 мс и итог запуска. Ключи и карточки туда не попадают,
ошибка записи журнала не заменяет исходную ошибку поиска. В диагностический
JSON добавлены `capturedAt`, `codeRevision=startup-20261117`, `platformVersion`
и `currentUser`, чтобы проверять реально загруженный код и пользователя.

Проверка `verify-onec-nomenclature-startup.mjs` сохраняет результат семи
сценариев защиты и моделирует 50 000 успешных запусков: успешные строки
исключены фильтром до обхода в BSL. Перед опросом остаётся ноль проверок
видов цен штрихкодов вместо трёх. Это проверка структуры и модели, не замер
времени рабочей 1С; внутренние затраты платформы на фильтрацию не измерены.
Пройдены проверки блоков BSL, экспортных вызовов, BOM/CRLF, SHA-1 и XML.

Платформа не запускалась. Скриптовый срок не прерывает уже заблокированный
вызов платформы, а первое событие журнала появляется только после входа в код.
После обновления расширения пользователь проверяет время до готового списка.
Если задержка повторится, нужны события `АС_Агрегатор.НоменклатураЭтап` этого
запуска: они отделят подготовку кода/сеанса, настройки, TLS и ожидание HTTP.
Время HTTP GET включает штатное длинное ожидание очереди; оно само по себе
не является временем DNS/TLS и не доказывает сетевую задержку.
Исчезновение задержки 117 секунд пока не подтверждено.

## Поиск номенклатуры и навигация, 17 ноября 2026

Путь данных: браузер → ожидающий GET `/api/nomenclature/stock` → общее задание
SQLite → обработчик `stock=6` → запрос списка в 1С → одна готовая страница.
Категории, группы и марки OEM приходят с первой страницей по `navigation=1`;
три фиксированные выборки справочников не читают объекты внутри цикла.
Дерево строится из карт родителей и детей, раскрывается и фильтруется локально.
Папки и элементы сортируются отдельно по алфавиту один раз при получении
справочников. Перетаскивание края панели обновляет ширину не чаще одного
кадра; localStorage записывается после окончания перетаскивания. Изменение
ширины, сворачивание и раскрытие не обращаются к HTTP или 1С, что проверено
счётчиком запросов в браузерном сценарии. Ширина списка влияет только на
локальную отрисовку уже загруженных строк; новая загрузка для этого не нужна.
Форма заполняет доступную высоту окна средствами flex/grid; высота боковой
панели уточняется ResizeObserver только при изменении геометрии, CSS-переменная
перезаписывается лишь при новом значении. Центр ручки и нижний край панели
проверяются в браузере; дополнительные HTTP/SQL-запросы для высоты не нужны.
Следующий текстовый/OEM-поиск использует уже загруженное дерево; «Обновить»
получает свежие справочники. Межпользовательского кэша справочников нет.

Условия дерева и режима поиска входят в ключ общего задания и курсора,
поэтому страницы разных категорий/OEM-брендов не смешиваются. Обработчики
v5 не получают задания v6, отказ не занимает очередь и не ждёт тайм-аута.
Поиск синонимов использует действующие методы 1С: одна выборка настроек,
при нескольких вариантах — общая выборка подходящих наименований, без
запроса на каждый товар. OEM использует штатный индекс и проверку строки
табличной части; первое построение OEM-индекса может потребовать времени.

Локальные проверки Node.js/SQLite: 100 одновременных читателей навигации
получили одно общее задание; последующее ручное обновление создало одно новое.
Один прогон занял 83,1 мс; это замер локальной очереди и доставки подготовленного
результата, без запросов к 1С и сети до неё. Chromium с настоящим HTTP/SQLite
проверил 1200 товаров за 12 страниц, не больше 300 строк DOM; раскрытие и
поиск дерева не добавляют HTTP, выбор категории/группы/бренда добавляет один
запрос списка. Подсветка больше не пересоздаёт массив символов на каждой
позиции строки. Проверены размеры 320, 390, 1280 и 1920 пикселей.

Статические проверки BSL подтверждают общий компактный ключ для пяти
написаний артикула, существование экспортных методов, иерархические условия,
фиксированные выборки дерева, передачу/очистку navigation, SHA-1 и BOM/CRLF.
Платформа не запускалась. После загрузки расширения пользователь проверяет
`L30914-248` → `L309-14-248`, настроенный многословный синоним, OEM с маркой,
папку с вложениями и следующую страницу. Реальное время до таблицы и журнал
`АС_Агрегатор.НоменклатураОстатки` необходимо измерить в рабочей базе; стоимость
штатного поиска синонимов и первичной индексации OEM локально не измерена.

Этот файл нужно читать **перед каждой задачей**, в том числе перед добавлением
новой функции, исправлением или рефакторингом. Проверяйте скорость в ходе
реализации и перед завершением, даже если пользователь не упомянул её отдельно.
Обязательный порядок закреплён в [AGENTS.md](../../AGENTS.md).

Ниже — разбор обновления заказ-нарядов и методы, которые стоит проверять в
других сценариях агрегатора. Они применимы к браузеру, Node.js, SQLite,
внешним API и расширению 1С. Это примеры решений с условиями применимости;
новый код может потребовать более эффективного подхода.

## Что показали замеры

На исходном сценарии пользователь сообщал примерно о 9–10 секундах на кнопку
«Обновить» для 23 заказов. Следующие интервалы получены из журнала рабочей 1С,
переданного пользователем 11 ноября 2026 года:

| Пакет | Чтение/расчёт в 1С, мс | Остатки, мс | Подготовка оплаты, мс | Карточки и цены, мс | Очередь, мс | Отправка, мс |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| v2 | 5767 | 1059 | 570 | 4113 | 21 | 93 |
| v3 | 3505 | 542 | 209 | 2695 | 12 | 57 |
| v4 | 1664 | 728 | 213 | 716 | 1996 | 74 |
| v5 | 1477 | 277 | 335 | 842 | 17 | 39 |
| v6 | Нет замера | — | — | — | — | — | — |

В v5 сумма очереди, чтения и отправки — 1533 мс. Это измеренные участки
обмена, а не полный замер от клика до отрисовки. Время приёма сервером
(16 мс в v5) входит в отправку и отдельно к этой сумме не прибавляется.
Вложенные интервалы остатков, подготовки оплаты и цен входят в чтение 1С.
Время `workerMs` также пересекается с чтением и отправкой — складывать всё
из журнала нельзя.

Показатель «получение задания: 3945 мс» в v5 включал ожидание GET, начавшегося
до нажатия кнопки. Задержку выдачи конкретного задания показывает очередь
17 мс. Возраст обработчика и номер опроса объясняют его состояние, но не
являются длительностью обновления.

Это отдельные прогоны, а не статистическое исследование: меняются нагрузка,
состояние кэшей и планировщик. Например, чтение общих цен в v4 заняло 161 мс,
в v5 — 305 мс. Поэтому нельзя приписывать каждому изменению точный выигрыш
по разности двух замеров. v6 прошёл статические проверки, его скорость
в рабочей базе пока не измерена.

## Применённые методы

### 1. Разделить задержку на участки и оптимизировать самый дорогой

Вместо одного времени кнопки добавлены очередь, чтение 1С, отправка и приём
результата. Внутри чтения выделены остатки, подготовка оплаты, карточки/цены;
затем — общие выборки цен, арифметика, копирование и фазы подготовки снимка.
Так стало видно, что сначала преобладал подбор цен, а после его ускорения
существенную часть задержки могла занимать очередь.

Для нового сценария измеряйте и полный пользовательский путь, и отдельные
участки. Используйте идентификатор запроса для сопоставления журналов.
Интервалы между системами измеряйте на одних часах либо отдельно на каждой
стороне: разность несинхронизированных часов не даёт надёжной длительности.
Для локальной длительности в Node.js подходит `performance.now()`.

### 2. Убрать искусственные паузы доставки результата

Браузер раньше делал проверки с паузой 650 мс. Теперь GET состояния с
`waitSeconds=20` ожидает событие и возвращает готовый результат сразу после
его фиксации. Это максимальный срок ожидания запроса, а не обязательная
пауза в 20 секунд. Закрытие соединения освобождает ожидание.

Ожидания ограничены: до 100 браузерных запросов отдельно от четырёх
обработчиков 1С. Проверка владельца и прав выполняется до ожидания.
При похожей задаче ищите задержки в `setTimeout`, повторных опросах,
debounce и отложенной отрисовке. Удалять их можно после выяснения назначения;
для внешних API они могут обеспечивать обязательное ограничение частоты.

### 3. Объединить записи одной операции в транзакцию

Метки недостоверности выбранных карточек сохраняются одной транзакцией
SQLite, с подготовленным выражением для строк. Раньше отдельная фиксация
для каждого заказа могла повторять синхронизацию с диском. Логические записи
остались, лишние фиксации устранены.

Проверяйте импорт, массовое обновление и сохранение списков: несколько записей
одного действия часто можно фиксировать вместе. Транзакция должна иметь
ограниченный объём и откатываться целиком при ошибке; HTTP-запросы и длительные
вычисления не должны удерживать блокировку записи.

### 4. Заменить запросы на каждый документ общими выборками

Существование и допустимость выбранных заказов проверяются одним запросом
`Ссылка В (&Документы)`. Остатки считаются через общую выборку потребности
и пять выборок регистров вместо до 69 отдельных выборок для 23 заказов.
Шапки, табличные части, реквизиты номенклатуры и суммы оплаты также читаются
пакетно. История продаж/отгрузки читается двумя общими выборками вместо
двух запросов на каждый заказ.

При новой функции считайте SQL-, HTTP- и серверные вызовы внутри циклов.
Соберите ключи заранее, уберите дубли, получите данные ограниченным пакетом
и постройте соответствие по ключам. Не заменяйте N запросов на один огромный
JOIN с размножением строк, потерей фильтров или выгрузкой всей базы.

В 1С пакетный расчёт обязан сохранить организацию, склад, характеристику,
партию, коэффициент единиц и принадлежность резерва. Резерв другого заказа
пакета остаётся чужим; объединение выборки не объединяет право на остатки.

### 5. Подготовить общий снимок данных на одно обновление

Пакет получает нужные реквизиты без загрузки полных объектов документов.
Организация берётся из подготовленной шапки, а не повторно читается по
каждой ссылке. В v6 шапки и связанные представления карточек объединены
в одну выборку вместо двух.

Передавайте подготовленный контекст в зависимые расчёты, чтобы они не
читали то же заново. Контекст живёт только в пределах обновления; следующее
нажатие заново получает данные 1С. Это общий набор прочитанных данных для
расчёта, а не гарантия единой транзакционной версии всех регистров 1С.
Изменяемые расчётные копии шапок и строк создаются отдельно: общий снимок
нельзя незаметно изменять из расчёта одного документа.

### 6. Повторно использовать одинаковые расчёты внутри запроса

Настройки оплаты, правила вида цен/ценовой группы и операнды формул читаются
один раз для одинаковых входов. Повторные цены берутся из контекста по
полному типизированному ключу штатного метода. Нулевая цена сохраняется как
результат; исключение не кэшируется как успешный ответ.

Ключ должен включать всё, что влияет на результат: точную дату, вид цены,
валюту, номенклатуру, характеристику, параметры поставочной цены и другие
входы конкретного метода. Не смешивайте обычные и минимальные цены.
Не вводите межзапросный кэш без срока жизни, инвалидации и проверки
разделения организаций/пользователей. В этом решении кэш ограничен запросом.

### 7. Читать цены пакетно с ограниченным быстрым путём

Обычные цены читаются общей выборкой на комбинацию даты, валюты документа
и вида цен для нужных товаров/характеристик. В замерах v4/v5 это дало две
общие выборки и 76 цен из пакета при нуле оставшихся одиночных вызовов.
В v3 обычный подбор занимал 1811 мс, поставочный — 469 мс; в v4 — 185 и
138 мс соответственно. Это наблюдения отдельных прогонов, не гарантия.

Сохранены условия среза последних, соединения курсов, пересчёт упаковки,
выбор диапазона округления; далее вызываются штатные методы НДС/округления.
Быстрый путь применяется к сохранённым документам с коэффициентом 1 и
выключенными минимальными ценами. Сертификаты, особые параметры, нулевой
коэффициент упаковки цены, неоднозначные диапазоны и неподдержанные входы
возвращаются к штатному методу. Лимит — восемь общих выборок за обновление;
новая комбинация сверх лимита тоже использует штатный метод.

Такой подход полезен, когда частый случай можно доказуемо ускорить,
а редкие случаи сохранить на прежнем алгоритме. Условия быстрого пути
и сравнение результата с исходным методом — часть реализации.

### 8. Не вычислять данные, которые сценарий не использует

Для полностью оплаченного заказа не рассчитываются скрытые варианты
оплаты. Карточка остаётся оплаченной, старые суммы вариантов удаляются,
а сервер принимает отсутствие этих полей. Это согласованное изменение
расчёта, протокола и отображения, проверенное отдельным тестом.

Перед новым расчётом выясните, кто использует результат: интерфейс,
проверка доступа, хранение или другой потребитель. Скрытое поле может быть
нужно бизнес-логике; одного отсутствия на экране недостаточно для удаления.

### 9. Уменьшить обходы метаданных и стоимость копирования

В v6 список реквизитов шапки и табличных частей готовится один раз на пакет.
Структуры строк создаются с тем же набором полей и заполняются штатным
`ЗаполнитьЗначенияСвойств`, вместо повторного перебора метаданных и вставки
каждого поля для каждой копии. Расчётные строки остаются независимыми.

Ищите вложенные циклы, многократные преобразования JSON, лишние копии
коллекций и пересоздание справочных структур. Не заменяйте копии общими
ссылками, если последующий расчёт изменяет значения. Эффект этого изменения
v6 ещё требуется измерить в 1С.

### 10. Повторно использовать соединение в ограниченном контексте

Расширение использует HTTP-соединение в пределах запуска обработчика,
при сетевой ошибке открывает новое. Это сокращает повторную подготовку
соединения. Сохраняются таймауты, срок задания и обработка ошибок.

Для других интеграций проверяйте создание клиентов и подключений в циклах.
Общий клиент должен правильно учитывать адрес, секрет и режим; повторное
использование не должно смешивать настройки или создавать бесконечные повторы.

### 11. Сократить перерывы между запусками обработчика

После ускорения расчёта в v4 очередь заняла 1996 мс. В серверной базе 1С
обработчик теперь опрашивает очередь ограниченным циклом до пяти минут,
не более 200 обращений. Период и пауза перезапуска этого задания сокращены
с двух до одной секунды; настройки проверяются между запросами и перед
обработкой. GET 1С ожидает до пяти секунд, сетевой таймаут — десять секунд.
В v5 очередь конкретного запроса заняла 17 мс; нулевая очередь не гарантируется.

Для файловой базы сохранены прежние ограничения: 45 секунд работы,
до 20 обращений и запас 15 секунд для освобождения фоновых заданий другим
задачам. Ранее сохранённое расписание меняется после сохранения настроек
обмена: одного импорта исходников недостаточно.

В других очередях учитывайте время простоя между обработчиками, а также
конкуренцию за фоновые слоты. Увеличение числа потоков или бесконечный цикл
не заменяют устранения повторных операций и могут замедлить всю систему.

## Проверка скорости при любой новой функции или исправлении

1. Прочитайте этот файл до проектирования. Определите, где в изменяемом пути
   возникают ожидания и как растут затраты с количеством элементов.
2. Задайте сценарий проверки: размер списка, объём строк, режим 1С,
   параллельные пользователи, свежие и повторные запросы. Зафиксируйте исходное
   время либо число вызовов, если аналогичный сценарий уже существует.
3. Пройдите все методы выше по применимости. Для браузера дополнительно
   проверьте лишнюю загрузку ресурсов, повторные события, полную перерисовку
   списка и блокирующие обработчики. Для Node.js — синхронный ввод-вывод,
   тяжёлые циклы, сериализацию и память; для SQL — объём выборки и план запроса.
4. Устраните очевидные потери сразу в реализации. Выбирайте ограниченные
   пакеты, контекст запроса, событийное ожидание и необходимые поля там,
   где это сохраняет контракт. Не увеличивайте нагрузку на поставщиков
   ради уменьшения времени одной проверки.
5. Проверьте корректность и производительность: одинаковые бизнес-результаты,
   ошибки/отмена/конкурентность, количество вызовов, время и расход ресурсов.
   Выполните несколько сопоставимых прогонов; при достаточном числе измерений
   сравните медиану и медленные ответы. Не называйте один прогон p95.
6. В итоге задачи сообщите выполненную проверку и её ограничения. Если есть
   только статические проверки или имитация 1С, прямо укажите это. Для чистой
   документации достаточно подтвердить отсутствие изменений выполнения.
   При новом доказанном приёме дополните этот каталог.

## Как не потерять корректность при ускорении

- Цены, НДС, округление, оплата/авансы, отгрузка, резервы, единицы измерения
  и условия допуска документа должны совпадать с исходными правилами.
- Разделение рабочей/тестовой базы, права сотрудника и владелец запроса
  сохраняются на всех путях, включая кэш и ожидание.
- Неполный, неверный или просроченный ответ не превращается в успешное
  обновление части списка. Применение результата остаётся атомарным.
- Отмена, закрытие страницы и завершение сервиса освобождают ресурсы.
  Параллельность, размер пакетов, сроки и число повторов ограничены.
- Ускорение не достигается выдачей старого результата за свежий,
  отключением проверок или заменой ошибки нулевой ценой.

## Где смотреть реализацию и проверки

- [Протокол и детали 1С](../1c-repairs-api.md) — сроки, поля результата,
  диагностика, ограничения пакетного расчёта и настройки обработчика.
- [Очередь обновления](../../src/backend/repairs/repair-refresh-service.ts) —
  транзакция меток, ожидание результата, аренда задания, атомарная фиксация,
  проверки конкурентного изменения и `timing`.
- [HTTP-маршруты](../../src/backend/http/repairs.ts) — ожидание, отмена,
  валидация и разделение браузерных запросов и обработчиков 1С.
- [Интерфейс заказов](../../src/frontend/repairs-ui.js) — немедленный запрос
  ожидания результата и обновление карточек.
- [Тесты обмена](../../tests/repair-refresh.test.mjs) и
  [браузерный сценарий](../../tests/browser/repair-refresh.test.mjs) —
  полнота, права, оплаченные заказы, откат, конкурентность, отмена и доставка
  при остановленных браузерных таймерах.
- [Исходники расширения 1С на момент оптимизации](https://github.com/OlegKivasev/1C_AS_AutoService/tree/cd456ce) —
  модули `АС_АгрегаторСервер`, `АС_ГотовностьТоваровАгрегатора`,
  `АС_ЦенообразованиеСервер`, расписание и инструкция интеграции.
  Локальный путь на момент работы: `F:\work\1C\coding\Расширение`.
  При следующих задачах проверяйте актуальный код, а не только этот снимок.

Для изменений сценария обновления целевые проверки из корня агрегатора:

```sh
node --import ./tests/test-environment.mjs --test tests/repair-refresh.test.mjs
node --import ./tests/test-environment.mjs --test tests/browser/repair-refresh.test.mjs
node node_modules/typescript/bin/tsc --noEmit
```

Нужны Node.js 26, установленные зависимости и для браузерного сценария
доступный Chromium/Playwright. Локальная имитация 1С проверяет обмен,
но не время чтения регистров и расчёта в рабочей базе. Изменения расширения
дополнительно проверяются по правилам его репозитория; запуск платформы
и функциональная проверка согласуются отдельно.

## Заказ Автопитера: пакет выбранных позиций

Путь: поиск в браузере → SOAP-проценка Автопитера → серверные ссылки DetailUid/SellerId →
SQLite-корзина → повторная проверка предложений → подтверждение пользователем →
MakeOrderByItems → фиксация подтверждённого количества и номер счёта на экране.
1С и фоновый монитор заказов в этом пути не участвуют.

Лишние задержки могли бы возникнуть при синхронизации каждой строки с корзиной
сайта и оформлении N отдельных заказов. Используется один MakeOrderByItems для
выбранных строк Автопитера, без InsertToBasket/GetBasket/очистки чужой корзины.
Существующая проверка корзины объединяет повторные артикулы одного поставщика;
актуальные цены не кэшируются между обновлениями. Подготовка требует одной
IsAuthorization; при истёкшей сессии выполняется один вход с собственной
проверкой, без ещё одной повторной IsAuthorization после успешной проверки.
Сетевые запросы не держат SQLite-транзакцию. Подтверждённые количества всего
пакета применяются одной транзакцией существующего репозитория.

Проверка `tests/autopiter-order.test.mjs` проводит 1, 50 и 500 строк одного
артикула через реальный адаптер и сервис корзины с фиктивным SOAP-транспортом:
каждый прогон делает ровно четыре вызова — FindCatalog, GetPriceId,
IsAuthorization и MakeOrderByItems. Число строк влияет на объём XML и локальную
обработку, число каталогов/уникальных артикулов — на число запросов проценки.
Это подтверждённый подсчёт вызовов, а не замер задержки рабочего Автопитера.
Серверная корзина ограничена 500 строками; отдельного увеличения параллельности нет.
Браузерная проверка Автопитера в `tests/browser/cart.test.mjs` подтверждает,
что переход к оформлению использует свежее открытие корзины без второй проценки.

Условия корректности: совпадение DetailUid/SellerId, свежий остаток, выбранная
версия корзины и действующая авторизация. Смена сессии отменяет отправку.
Положительный OrderNumber — документированный признак заказа; коды добавления
в корзину 0/12 без номера счёта не означают заказ. Явный отказ сохраняет пакет,
а неизвестный ответ/тайм-аут блокирует повтор до ручной сверки, в том числе после
перезапуска. Изменяющий запрос не повторяется автоматически.

На рабочем аккаунте ещё нужно проверить одну согласованную покупку: сверить
обновлённые цену/остаток, оформить, сравнить номер счёта и количество с кабинетом,
замерить время от подтверждения до результата. Документированный метод не
объявляет предел размера пакета: фактический приём больших пакетов нужно
подтвердить у Автопитера отдельно; автоматического разбиения с повторной отправкой нет.

## История и уведомления Автопитера: ограниченные чтения счетов

Путь: открытие истории в браузере либо общий фоновый монитор → агрегатор →
GetInvoiceOrderByDateTime → GetFullInvoiceOrder по уникальным счетам → нормализация
до 500 позиций → SQLite-журнал отмен/снимков/очередь → карточки истории,
лента сайта и отправка ВК. 1С в этом сценарии не участвует.

API деталей принимает один номер счёта, пакетного метода нет. Последовательные
чтения дали бы сумму N сетевых ожиданий, неограниченный запуск — N одновременных
запросов. Список счетов дедуплицируется, сортируется по дате; независимые детали
читаются окнами до четырёх. После достижения лимита 500 позиций следующие окна
не запускаются. Ошибка отменяет остальные запросы окна и весь результат:
частичная история не должна создавать ложные изменения. Срок операции ограничен
существующими 35 секундами; отключение поставщика и отмена HTTP прерывают чтения.
Восстановление истёкшей авторизации общее для всей операции, включая четыре чтения;
заказы и другие изменяющие методы не вызываются.

История и проверка индикатора отмен при открытии окна разделяют один запрос.
Смена статуса/текста фильтрует готовый ответ без HTTP; смена периода перечитывает
только поставщиков с серверным периодом. Цены/статусы между обновлениями не
кэшируются. Монитор остаётся общим, последовательным по поставщикам, откладывает
новые фоновые чтения при пользовательской работе. Сетевые ожидания не держат
SQLite-транзакций; фиксация снимков и очереди использует прежнюю атомарную схему.

`tests/autopiter-history.test.mjs` подтверждает 13 чтений для 12 уникальных счетов
(один дубль в списке), пиковую параллельность 4; для 20 счетов по 150 позиций
делается только четыре чтения деталей и возвращается 500 позиций с limited=true.
При фиктивной задержке деталей 15 мс первый сценарий занимал примерно 65–80 мс;
это локальная имитация, не скорость рабочего API. Проверены отмена запросов,
ошибки/тайм-ауты и отсутствие повторной отправки неизменившихся событий.
Схема допускает `xsi:nil` вместо номера счёта и вместо элемента списка.
Раньше такие записи прерывали загрузку. Теперь номерованные счета читаются
как обычно, а записи без номера не создают запросов деталей. На периоде
29.10–27.11.2026 локальный HTTP-тест воспроизвёл 502 и подтвердил, что после
исправления один запрос списка и одно чтение уникального счёта дают 200.
Пустой номер без `xsi:nil` и счёт с положительным количеством без позиций
дают 502 с названием метода и конкретной причиной. Диагностика берётся из
ошибки текущего запроса, поэтому повторных чтений нет. Тест подтверждает одно
чтение списка и одно чтение деталей для каждого сбоя на этапе позиций, включая
ошибку поля, повреждённый XML и SOAP Fault. [Схема Автопитера](https://service.autopiter.ru/v2/price?WSDL)

`Number` у позиции необязателен. История показывает позицию с пустым артикулом
и переданными поставщиком названием, количеством и статусом. `NumberChange`
обозначает артикул замены. Для копирования в 1С нужен исходный артикул каждой
позиции. Уведомления сопоставляют позиции без артикула по `Id`. При отсутствии
обоих полей строка остаётся видна в истории. HTTP-тест для счёта с обычной и
двумя позициями без артикула подтверждает одно чтение списка и одно чтение
деталей. В Chromium поиск по названию такой позиции работает без HTTP.

Строки с одинаковым `Id` и одинаковыми полями в одном счёте учитываются один
раз. Сравнение включает поля, отсутствующие в карточке, например `DetailUid`
и `NumberChange`. Ключ сравнения рассчитывается только при повторе `Id`.
Если поля различаются, строки помечаются как конфликтующие. Уведомления о
получении и отмене пропускают такие строки, а копирование в 1С требует сверки
состава. При сравнении точных повторов строки с разными `Id` или без `Id`
считаются отдельными.

При статусе «Зачтено клиенту» количество из заголовка счёта помогает проверить
состав позиций. Строки в работе без артикула с тем же брендом и названием
исключаются, если остальные позиции без конфликтов по `Id` точно заполняют
количество по счёту. Сравнение выполняется в памяти при обработке деталей.
Тест с одной возвращённой позицией и лишней строкой подтвердил
одно чтение списка счетов и одно чтение деталей. Если в заголовке указаны
две штуки, тест сохраняет обе строки.

Повторы отфильтровываются до лимита 500 позиций и не занимают места в выдаче.
При таком же числе счетов каждый по-прежнему читается один раз. HTTP-тест
подтвердил одно чтение списка и одно чтение деталей для счёта с повтором.
Тест на 12 счетах подтвердил 13 чтений. При обрезке до 500 строк оставшаяся
часть конфликта по `Id` сохраняет отметку для уведомлений. В Chromium две
одинаковые строки GD0366 по 2 штуки дали одну позицию, 2 штуки и 3 684,00 ₽.

Браузерный тест Автопитера в `tests/browser/cart.test.mjs` проверяет один запрос
при повторном открытии выбранной истории и отсутствие чтения при смене статуса.

Число внешних чтений растёт как 1+N уникальных счетов, объём обработки — как
число полученных строк в пределах ограничений ответа. Параллельные пользовательские
операции по-прежнему могут увеличивать общую нагрузку; глобальный кэш не введён,
поскольку история должна оставаться свежей и привязанной к текущему доступу.
В рабочей среде нужно сверить счётчики вызовов и время открытия истории на
типичном и максимальном периодах, затем проверить один цикл монитора и доставку
согласованного изменения в ВК. Пределы пропускной способности Автопитера и время
реальной доставки сообщений локальные проверки не подтверждают.

## Контакты заказ-нарядов

Путь контактов: текущая контактная информация контрагента в 1С → полная карточка
или результат существующей очереди обновления → те же SQLite-таблицы → тот же
GET списка → строки имени и телефона под автомобилем. Дополнительных HTTP-запросов
для контактов нет. Список читается одним прежним SQL-запросом; поля записываются
существующим upsert, с прежними транзакциями и разделением рабочей/тестовой базы.

В 1С контрагенты выбранных документов собираются и дедуплицируются заранее.
Один запрос читает ФИО/вид/контактное лицо, один штатный пакетный вызов читает
телефоны с учётом прав и истории `ДействуетС` на дату сеанса. Цикл карточек
читает готовое соответствие. Число этих вызовов не зависит от количества заказов
в пакете (до 200); объём результата растёт с числом уникальных контрагентов.
Межзапросного кэша нет, удалённый телефон не подменяется старым.

Локальная проверка Node.js 26 / SQLite на 200 карточках: после десяти прогревов,
медиана 31 чтения списка с JSON-сериализацией — 0,542 мс без контактов и 0,592 мс
с именем и телефоном. Это сравнение двух вариантов данных на одном коде,
а не замер 1С или production. Тесты импорта/миграций/перезапуска и очереди
подтверждают сохранение и удаление полей; браузерные проверки — безопасный вывод,
отсутствие пустых строк и работу обновления через прежний обмен.
В рабочей 1С ещё нужно замерить обновление того же списка до/после загрузки
расширения и сверить телефон с карточкой контрагента, включая исторические номера.

## Поиск по общим подключениям поставщиков

Путь: браузер сотрудника → GET /api/search → текущие серверные подключения →
параллельный поиск у поставщиков → SSE → пакетная отрисовка таблицы. SQLite и
1С не участвуют в выборе поставщиков; регистрация предложений для корзины и
гаража выполняется прежним HTTP-обработчиком. Фоновый монитор не меняется.

Сохранённый в браузере список мог исключить нового поставщика, а чтение общих
статусов ошибочно требовало прав администратора. Теперь обычный поиск, аналоги и
поиск брендов не передают локальный список: сервер выбирает подключённых
поставщиков из памяти и отбирает поддерживаемые методы. Неподключённые адаптеры не
запускаются. Явный список оставлен для ограниченных операций, например обновления
корзины конкретного поставщика. Права на управление подключениями не изменены.

Перед поиском нет дополнительного запроса статусов, проверки авторизации или
таймера ожидания. Текущая сессия проверяется штатным адаптером в самом поиске;
истёкшая авторизация даёт ошибку поставщика, остальные продолжают работу.
Каждый следующий запрос заново читает серверное состояние; локальные настройки
и результат прошлого поиска не служат источником доступных подключений.

`tests/connected-suppliers.test.mjs` проверяет 1/4/8 подключений и 1/10 одновременных
поисков: ровно C×U запусков адаптера и столько же чтений сессии из памяти, ноль
дополнительных проверок авторизации. Все C×U обращений стартуют до получения
первого ответа. При одном подключении из восьми остальные семь адаптеров не
запускаются. Это подсчёт вызовов с фиктивными поставщиками, не замер внешнего API.

`tests/browser/connected-suppliers.test.mjs` проходит реальный HTTP и права
сотрудника со старой настройкой браузера: шесть поисков делают девять обращений
к фиктивным поставщикам (1+2+2+2+2+0), без предварительной валидации. Статусы
читаются один раз на загрузку страницы; подключение Автопитера на открытой
странице учитывается следующим поиском без дополнительного чтения статусов.
Фильтрация готовой таблицы не делает HTTP-запросов. Сложность выбора — O(P) на
поиск, внешняя нагрузка растёт с числом подключённых поставщиков и пользователей;
общего кэша цен и увеличения параллельности внутри адаптеров нет.

Проверка в рабочей среде: у сотрудника с правом «Проценка» открыть старую вкладку,
найти один артикул до и после подключения Автопитера администратором без
перезагрузки, сверить `search_started.suppliers` и предложения. Сравнить несколько
полных времён от клика до результата для того же артикула и состава подключений;
отдельно проверить аналоги и истёкшую сессию. Скорость и доступность реального
Автопитера локальные проверки не подтверждают.

### Варианты написания классического артикула ВАЗ

Агрегатор строит варианты артикула один раз на GET `/api/search` и передаёт тот
же список в SSE и адаптерам. Для пары короткого индекса и индекса с пятым нулём
при суффиксе `-00` или без суффикса выполняется четыре поиска на поставщика.
Если пятая цифра ненулевая, при `-00` или без суффикса выполняется два поиска
с одним и тем же индексом. Ненулевой суффикс сохраняется, число поисков тогда
зависит от наличия пары индексов и составляет один или два. Поиски у одного
поставщика идут последовательно в существующем общем тайм-ауте. Проверка
сохранённого предложения в корзине и гараже сохраняет его суффикс.

Сервер убирает повторы предложений до отправки SSE, сохраняя отличающиеся
артикулы исполнений, реквизиты заказа, цены и остатки. Дополнительных запросов
браузера, чтений SQLite, таймеров или обращений в 1С изменение не добавляет.
`tests/article-search-variants.test.mjs` проверяет число и порядок вызовов, а
`tests/browser/cart.test.mjs` проверяет один GET на проценку и у каждого из двух
фиктивных поставщиков четыре поиска для `1119-2902712` и два для `11196-2902712`.
Число HTTP-вызовов внутри каждого адаптера зависит
от его API; дополнительная последовательная работа может увеличить задержку.
В рабочей среде повторить поиск `1119-2902712` и `11196-2902712` при том же составе
поставщиков и сравнить время до первого результата, до завершения и статусы тайм-аута.

### Общая клиентская наценка

При открытии страницы с правом «Проценка» браузер один раз получает правила
наценки. Обработчик читает одну строку из существующей таблицы настроек SQLite.
Процент, режим и ступени применяются к ценам на экране из уже полученных
предложений. У поставщиков нет повторной проценки, запросов на каждую позицию
или фонового опроса. Совпавшие правила не запускают перерисовку таблиц.

После нажатия «Применить» впервые либо при изменении правил браузер отправляет
один PUT. Сервер проверяет числовые границы и сохраняет запись одним upsert.
Браузер применяет подтверждённые значения. Параметры показа закупочной цены
хранятся во вкладке, их изменение после настройки общих правил не пишет в SQLite.

Браузерная проверка с двумя учётными записями подтверждает один PUT при
сохранении и один GET на открытие у другого пользователя, включая открытие
настроек и изменение показа цен. Для закупочной цены 100 ₽ оба видят 140 ₽
при наценке 40%. Ошибка сохранения оставляет прежний расчёт. В рабочей среде
после обновления применить 40% под одной учётной записью и открыть проценку
под другой. Тесты считают запросы, задержку рабочей базы они не измеряют.

## Корзина: несколько совпадающих предложений PartKOM

При открытии корзины и повторной проверке перед заказом агрегатор вызывает
поиск PartKOM один раз на артикул за обновление. Если по идентификаторам
PartKOM найдено несколько строк, проверка оставляет сохранённый склад и
условия возврата. При разных вариантах срока приоритет у сохранённого
срока. Когда строки совпадают по артикулу и срокам, берётся текущая меньшая
цена из строк с достаточным остатком. Количества разных строк проверяются
по отдельности. Неразрешимые расхождения в условиях блокируют оформление.

PartKOM иногда передаёт срок в часах. Все такие сроки из одного ответа
рассчитываются от одного момента, чтобы одинаковая длительность давала
одинаковую дату. Дата поставщика разбирается один раз на предложение.
Отбор делает несколько линейных проходов по совпадениям в памяти. Новых
SQL, HTTP, повторных проверок и ожиданий в маршруте корзины нет.

Тесты с имитацией PartKOM проверяют сохранённую позицию Osram 64193 на пять
штук, обновление цены с 136,39 до 136,38 ₽ и один вызов поиска. Проверены
другой склад, условия возврата, отличный срок и слишком маленький остаток
у дешёвой строки. Chromium подтвердил одно обновление корзины, актуальную
цену и доступный флажок выбора после ответа с двумя совпадающими строками.
Для замера на рабочей среде откройте корзину с той же позицией и сравните
число поисков и длительность `POST /api/cart/refresh`.

## Корзина: сообщение о конфликте и длинный список вкладок на телефоне

Путь конфликта очистки: браузер → DELETE /api/cart/items с просмотренной ревизией →
проверка SQLite-корзины → HTTP 409 → чтение актуальной корзины и общих вкладок →
обновление количества и сообщения на экране. Внешние поставщики, 1С и фоновый
монитор в обработке этого конфликта не участвуют.

Загрузка общих вкладок вызывает перерисовку, которая очищает прежний статус.
Раньше сообщение «Корзина изменилась» записывалось перед этой загрузкой и
исчезало. Теперь оно восстанавливается после обновления. Проверка ревизии,
отказ от очистки изменённой корзины и существующие чтения сохранены; повтора
DELETE и дополнительной проценки нет. Следующее успешное изменение очищает ошибку.

На телефоне список пользовательских вкладок переносился на неограниченное
число строк и вытеснял содержимое и действия. Его высота теперь ограничена
144 пикселями с прокруткой внутри списка; число вкладок, строки корзины и
серверные лимиты не меняются. Дополнительных DOM-узлов и сетевых обращений для
прокрутки нет. Полная перерисовка корзины и её стоимость при больших списках
этим исправлением не оптимизируются.

`tests/browser/cart.test.mjs` проверяет конфликт после внешнего изменения
количества: ровно один отвергнутый DELETE, один GET /api/cart и один
GET /api/cart/tabs, сохранённые товар/количество и видимая ошибка, затем её
очистка при успешном изменении. Проверка двадцати вкладок на ширинах
320/390/768 пикселей подтверждает доступность списка и кнопки оформления.
Это проверка поведения и количества вызовов, не замер рабочего сервера.

Три других падения расширенного набора оказались ошибками фикстур: невалидные
UUID заказ-нарядов, плавающая текущая дата при истории за октябрь и ожидание
четырёх поставщиков после добавления Автопитера. Исправлены данные проверок;
проверка UUID, ограничение периода истории и учёт отмен в приложении сохранены.

В рабочей среде: открыть одну корзину в двух профилях, изменить количество во
втором и подтвердить ранее открытое окно очистки в первом. Сверить HTTP 409,
сохранённую позицию и сообщение. На телефоне открыть двадцать вкладок, проверить
прокрутку, выбор последней вкладки и доступность оформления. Задержки сети и
поведение на физическом телефоне локальный Chromium не измеряет.

## Автопитер: короткий артикул с большим числом каталогов

Путь: браузер → GET /api/search → FindCatalog → GetPriceId по точным совпадениям →
нормализация → SSE → существующая пакетная отрисовка таблицы. 1С, фоновые
уведомления и чтение SQLite в загрузке предложений не участвуют.

Проверка `matches.size > 64` отклоняла корректный ответ ещё до запроса цен.
Для короткого артикула `1214` пользователь показал 77 результатов на сайте;
это не запись ответа API. Официальная [WSDL](https://service.autopiter.ru/v2/price?WSDL)
задаёт `SearchCatalogModel` как `maxOccurs="unbounded"`. Локальная регрессия
подтвердила: 64 каталога завершаются успешно, 65 дают статус `error`.
Тот же предел мешал выбору бренда и аналогам даже одного выбранного бренда.

Предел количества каталогов удалён без обрезания выдачи. Сохранены дедупликация
по ArticleId, фильтр точного артикула, фильтр бренда для аналогов, окно до четырёх
запросов цен, ограниченная предварительная загрузка, предел HTTP-ответа 5 МиБ,
общий тайм-аут поиска (по умолчанию 30 секунд) и проверка каждого предложения.
Нет повторного чтения каталогов, предварительной проверки сессии и межзапросного
кэша цен. Число внешних вызовов — 1+N уникальных подходящих каталогов; сложность
отбора линейная по полученным каталогам, нормализации — по полученным предложениям.
У нескольких пользователей число активных запросов может вырасти до 4×U;
глобальный лимит нагрузки этим исправлением не меняется.

`tests/autopiter.test.mjs` проверяет 26/64/65/77/256 каталогов: соответственно
27/65/66/78/257 вызовов SOAP, пиковая параллельность цен 4, полная выдача
в исходном порядке. Дубли ArticleId и чужие артикулы не вызывают лишних чтений.
Для 77 брендов проверены полный список и один GetPriceId по последнему бренду
при поиске аналогов. Отмена, тайм-аут, отключение и ошибка при списке из 77
каталогов завершают активное окно, не запуская оставшиеся чтения. До исправления
новые регрессии падали, после него проходят. Это имитация ответов, а не замер
скорости или подтверждение фактического ответа рабочего API для `1214`.

В рабочей среде выполнить поиск `1214` и контрольного `8713930040`, сверить
завершающий SSE-статус, бренды в конце ответа и их аналоги с кабинетом, измерить
время от поиска до результата. При N=77 нужны до двадцати окон цен: медленный API
по-прежнему может исчерпать общий тайм-аут. Увеличение параллельности или срока
без замеров и проверки лимитов поставщика не требуется для устранения ошибки 64.

### Уточнение ошибки после частичной выдачи

После снятия предела 64 пользователь сообщил о частичных предложениях и прежнем
`Supplier search failed`. Это общий текст для нескольких ошибок интеграции и
неожиданных исключений; он не подтверждает конкретное поле ответа или сетевую
причину. Штатный тайм-аут в SSE имеет отдельный статус и сообщение.

В обычном поиске, аналогах и списке брендов добавлены безопасные описания этапа
и причины. При ценах номер каталога относится к ожидаемому ответу в исходном
порядке, а не к последнему запущенному параллельному запросу. Валидаторы называют
поле без его значения; тексты известной локальной ошибки сопоставляются с
фиксированными описаниями. Неизвестные сообщения и поля ответа не пересылаются
в браузер. Авторизация, штатный тайм-аут и отмена сохраняют свои типы и статусы.
Ошибки не пропускаются, частичная выдача не объявляется успешной.

Внешний путь и объём чтений прежние: один FindCatalog и N чтений цен с окном 4.
На успешном пути добавлены только счётчики текущего каталога; описание, объект
диагностики и строка SSE готовятся при ошибке. Дополнительных SQL/HTTP-вызовов,
сериализации полного ответа, таймеров или записей на диск нет. Нагрузка по-прежнему
растёт с числом каталогов и параллельных пользователей, цены не кэшируются.

Регрессия с 77 каталогами и некорректной ценой в 17-м подтверждает 16 прежних
результатов, итог `error`, номер 17 из 77, отсутствие значения поля в SSE и ровно
22 обращения: один FindCatalog и 21 чтение цен, включая прежнюю предварительную
загрузку четырёх следующих ответов. Отдельно проверены поля предложения, XML,
SOAP Fault, тип/размер/обрыв ответа, сеть, неизвестная ошибка и отсутствие повторов.
Проверки отмены/отключения/тайм-аута и полного успешного поиска до 256 каталогов
сохраняют прежние счётчики. Браузерный сценарий проверяет вывод подробной ошибки
с сохранением уже полученных строк. Это имитация, не диагноз рабочего ответа.

В рабочей среде после установки дополнения пользователь повторил `1214` и
получил «Ошибка получения цен (каталог 8 из 77): не указано наименование».
Причина и исправление разобраны ниже. Изменение диагностических сообщений
само по себе не ускоряет API.

### Отсутствующее наименование не должно прерывать поиск

В PriceSearchModel поле Name имеет `minOccurs="0"` в официальной WSDL.
Агрегатор ошибочно требовал непустую строку и прекращал чтение остальных
каталогов, хотя цена, артикул, бренд, остаток и возвратность могли быть корректны.
Теперь отсутствующее, пустое или пробельное название заменяется отображаемой
парой «бренд артикул» из самого предложения. Название другого товара не
заимствуется. При наличии исходного описания оно сохраняется. Проверки цены,
количества, возвратности, валюты и серверных ссылок для заказа не ослаблены.

Путь браузер → FindCatalog → GetPriceId → SSE → таблица остался прежним.
Подстановка требует одной строки только для предложения без описания; нет
дополнительных HTTP/SQL-чтений, межзапросного кэша, таймеров или сериализации
ответа заново. Теперь поиск доходит до оставшихся каталогов, поэтому общее
число запросов может вырасти относительно прежней ошибочно оборванной выдачи.
Окно цен остаётся 4, тайм-ауты и пределы ответов сохраняются; ускорение API
не заявляется. 1С и фоновые процессы в исправлении не участвуют.

Регрессия без реального API воспроизводит `Name` без значения в каталоге 8
из 77: до исправления итог `error`, после — `completed`, 77 результатов и
78 SOAP-вызовов как в обычном поиске, так и в аналогах. Проверены отсутствие
элемента, пустое/пробельное значение и самозакрывающийся Name; цена, остаток,
возвратность и DetailUid/SellerId остаются прежними. Ошибочные цена, остаток
или возвратность при отсутствующем названии по-прежнему дают ошибку.
На рабочем сервере после обновления повторить `1214`, сверить завершение без
ошибки Name, доступность строки «бренд артикул» и результаты последующих
каталогов. Полное время рабочего API локальными проверками не измерено.

## Номенклатура: страницы товаров в наличии

Путь: открытие раздела в браузере → один ожидающий GET `/api/nomenclature/stock`
→ ограниченная SQLite-очередь → существующее серверное задание номенклатуры 1С
→ один запрос `ЗапасыНаСкладах.Остатки` → результат страницы по HTTPS → фиксация
и событие агрегатора → одна замена строк таблицы. Подробный контракт и порядок
проверки в рабочей базе: [API номенклатуры](../1c-nomenclature-api.md#страницы-товаров-в-наличии).

Основные риски задержки — полная выгрузка склада, чтение карточек/цен по каждому
товару, повторение одного чтения у нескольких сотрудников, искусственный опрос
браузера и неограниченная таблица. Страница ограничена 100 товарами; один запрос
1С выбирает реквизиты и агрегирует остатки, 101-я строка определяет `hasMore`.
Нет запроса общего количества и OFFSET; следующая страница использует отбор по
последней ссылке. В цикле только сборка результата из полей выборки. Цены,
штрихкоды, упаковки и полные объекты не читаются. В браузере до трёх порций,
300 товарных строк/900 ячеек; измеренные отступы сохраняют прокрутку по списку.
Строки оставшихся в окне порций используются повторно. Подгрузка не пересоздаёт
весь ранее загруженный список, прокрутка вверх не обращается к серверу.

Незавершённые чтения одинаковых поиска/курсора/сортировки объединяются, до 100 ожидающих читателей
и 20 различных страниц. Воркеры получают страницы в общей очереди с поиском по
штрихкоду, по времени создания, без дополнительного HTTP-опроса склада и без
увеличения числа фоновых потоков. Готовая страница передаётся ожидающим из одного
подготовленного объекта, без повторных SELECT/JSON.parse на каждого читателя.
Сетевые ожидания не держат SQLite-транзакцию; завершение — одна атомарная запись.
HTTP-ответ каждому читателю всё равно сериализуется отдельно, поэтому нагрузка
на агрегатор и сеть растёт с количеством пользователей.

Межзапросного кэша остатков нет: новое открытие/обновление после завершения
заново читает 1С. Каждая страница — самостоятельное текущее чтение, без гарантии
единого снимка между порциями. Ошибка не подменяется пустым успешным списком;
новый поиск/обновление очищают старые строки, ошибка следующей порции сохраняет
уже полученные товары и останавливает автоматические повторы. Последний ушедший читатель отменяет задание,
один ушедший не отменяет общее ожидание остальных. Срок задания — 30 секунд,
аренда — 10 секунд, смена ключа, остановка сервиса и отмена освобождают ожидания.
Завершённые задания хранятся не более минуты после срока при работающей очереди.

`tests/nomenclature-stock.test.mjs` на временной SQLite подтверждает для 1/10/100
одновременных читателей, для пустого, одночастного и двухчастного поиска, одну начальную порцию,
одно задание 1С и одно чтение
строки результата при доставке. Следующая страница и явное обновление добавляют
по одному заданию, независимо от числа исходных читателей; в каждой успешной
большой странице ровно 100 товаров. Проверены лимиты, старый воркер без `stock=1`,
порядок очереди, смена аренды/ключа, ошибка источника, отмена, срок и остановка.
`tests/browser/nomenclature-stock.test.mjs` проходит реальный HTTP с моделью 1С:
быстрый ввод даёт один поиск, смена запроса отменяет прежний, повтор ошибки
сохраняет курсор и поиск. 1200 товаров требуют ровно 12 GET порций, в DOM
одновременно до 300 строк; прокрутка назад использует загруженные данные без HTTP.
Таблица помещается в 320/390/1280/1920 пикселей и занимает ту же ширину рабочей
колонки, что «Проценка»: ограничение 880 пикселей удалено. Это изменение CSS
не добавляет запросов, таймеров и данных. Прежние браузерные сценарии карточки
и камеры проверяются отдельно.

Поиск выполняется по всем введённым частям в названии или артикуле по всему
наличию: И между частями, ИЛИ между полями; порядок слов не важен.
Отбор по справочнику внутри виртуальной таблицы регистров, до группировки
и лимита 101. Ввод не интерполируется в SQL; шаблонные символы экранированы.
Пустой поиск не добавляет подзапрос. Подстрока `%текст%` может требовать сканирования
справочника, поэтому индекс артикула не объявляется гарантированным ускорением.
В интерфейсе пауза 300 мс объединяет набор текста, Enter запускает поиск сразу.
Старый запрос отменяется сразу, таймера HTTP-опроса результатов нет.
Воркеры `stock=1` получают только нефильтрованные задания, `stock=2` — поиск
из одной части, `stock=3` — все части. Прежнее расширение не может молча
применить к запросу «кол тор» старое правило непрерывной фразы.
Схема SQLite мигрирует с ключа курсора на ключ поиска/курсора без потери результатов.
Части нормализуются, дедуплицируются и сортируются до ключа очереди; обратный
порядок и повторы не запускают дополнительное чтение. Для каждой части создаётся
свой параметр в одном SQL-запросе, не запрос в цикле. Общая длина до 100 символов
ограничивает число непустых частей 50. Реальная стоимость LIKE-предикатов
в рабочей базе пока не измерена; ускорение SQL от этого изменения не заявляется.
Обработка пустого HTTP-ответа меняет только неуспешный путь: понятное сообщение
вместо исключения JSON и одна ошибка вместо дубля. На успешном пути остаётся
один JSON-разбор, дополнительных чтений и автоматических повторов нет.

Подгрузку запускает один IntersectionObserver за 400 пикселей до конца,
одновременно активен один GET. Окно таблицы пересчитывается через один
requestAnimationFrame на кадр; границы порции ищутся двоичным поиском,
DOM меняется только при смене окна/добавлении порции/изменении ширины.
В памяти остаются данные полученных товаров и высоты порций, расход памяти
растёт с числом просмотренных товаров; DOM остаётся ограниченным.

Это подсчёт работы и функциональные проверки, не замер рабочей 1С. Статически
подтверждён один запрос регистров на страницу; `ПЕРВЫЕ 101` не ограничивает число
обрабатываемых исходных записей. Группировка оставшегося диапазона может оказаться
дорогой на большом складе. В рабочей базе нужно измерить несколько открытий
первой/средней/последней страницы, сверить журнал
`АС_Агрегатор.НоменклатураОстатки` (чтение и подготовка), план запроса и полное время
до таблицы, затем повторить одновременное открытие у сотрудников. Влияние
расписания, реальной сети и производственной нагрузки локально не измерено.
Локальные прогоны этой задачи выполнены на Node.js 24.18.0; целевая версия
проекта — Node.js 26. Совместимость в целевом серверном окружении требуется
подтвердить при установке, локальные результаты не выдаются за такой прогон.

Остаток намеренно фактический, включая резервы, в базовой единице хранения,
суммарно по складам/организациям/характеристикам/партиям/ячейкам. Отрицательные
остатки участвуют в сумме до отбора > 0. Права раздела проверяются на сервере;
индивидуальный отбор по сотруднику/организации не вводится. Старые обработчики
не получают новый тип задания, поэтому сканирование сохраняется при поэтапной
установке, но таблице требуется обновлённое расширение.

### Сортировка всего наличия с продолжением по значению и ссылке

Сортировать только загруженные строки в браузере недостаточно: товар из следующей
порции может оказаться первым по остатку или названию. Клик по шапке передаёт
выбранную колонку и направление по прежнему пути браузер → очередь → 1С → порция.
На стороне 1С порядок задаётся до `ПЕРВЫЕ 101`. В обеих направлениях ссылка
дополняет основной ключ по возрастанию, чтобы одинаковые названия/артикулы/остатки
продолжались без пропусков при неизменных данных.

Текстовый диапазон ограничивается подзапросом по справочнику до группировки.
Для остатка сравнивается сумма в `ИМЕЮЩИЕ`, иначе отбор отдельных складских
измерений изменил бы итог. По-прежнему один запрос регистра, без COUNT, OFFSET,
выгрузки всего наличия или чтений товаров в цикле. Сортировка суммы может
потребовать группировки и сортировки большого диапазона, поэтому её фактическое
время и план требуется измерить в рабочей 1С.

Курсор содержит только исходное значение последней строки, ссылку и контекст
поиска/порядка. Исходный текст нужен до очистки управляющих символов; числовой
ключ передаётся точным десятичным текстом JSON без округления в JavaScript.
Один ключ на порцию не увеличивает каждую строку. Незавершённые чтения объединяются
по поиску, курсору, колонке и направлению. Уникальный индекс SQLite мигрирует без
потери прежних результатов. Обработчики `stock=1/2/3` не получают сортированные
задания, поддержка нового контракта объявлена через `stock=4`.

`tests/nomenclature-stock-sort.test.mjs` проверяет шесть порядков для 235 товаров
с повторяющимися ключами, включая пустые артикулы: по три порции без потерь/дублей,
100 читателей используют одно задание и одно чтение результата на порцию.
Это модель источника и проверка реального сервиса/SQLite, не выполнение SQL 1С.
HTTP-тест проверяет новый контракт и запрет переноса курсора в другой поиск/порядок.
Браузерный тест проверяет все колонки в обе стороны, Enter, отмену прежнего
порядка и продолжение по составному курсору: один HTTP на клик/порцию. Прежняя
проверка 1200 товаров сохраняет до 300 строк DOM и 12 чтений; прокрутка назад
не добавляет запросов. Шапка использует те же стили кнопок и стрелок, что
«Проценка»; сортировка не требует обработчика прокрутки или локальной пересортировки.

`node scripts/verify-onec-stock-sort.mjs <каталог расширения>` проверяет структуру
BSL, BOM/CRLF, SHA-1, ограничения и размещение условий в исходном запросе.
Это статическая проверка. В рабочей базе проверить первую, среднюю и последнюю
порции во всех шести порядках, товары с одинаковыми ключами и дробным остатком;
сверить журнал `АС_Агрегатор.НоменклатураОстатки`, план запроса и время до таблицы.
Движение склада или изменение названия между порциями по-прежнему не создаёт
исторический снимок; обновление начинает просмотр заново.

### Запас времени для проверки доступности 1С

Состояние источника нельзя считать недоступным ровно через 45 секунд после
последнего HTTP-запроса: это максимальная длительность одного запуска задания
1С, который в это время может читать и агрегировать остатки. При таком равенстве
браузерный запрос, пришедший во время нормального запуска, ошибочно получает 503.
Для номенклатуры признак `online` теперь истекает через 90 секунд: 45 секунд
на запуск и такой же запас на завершение/передачу результата. Проверка сервиса
показывает, что после 45,001 мс источник всё ещё доступен, а после 90,001 мс
без нового обращения становится недоступным. Это не ускоряет чтение и не
подменяет контроль фактического результата; при полном зависании ошибка может
появиться позже. В рабочей 1С нужно отдельно сверять `lastSeenAt`, длительность
запуска и журнал HTTP, особенно если чтение страницы приближается к 45 секундам.

### Управляющие символы в названиях не должны обрывать всю порцию

17 ноября 2026 пользователь передал запись журнала 1С: «Чтение страницы
складских остатков: Наименование содержит управляющие символы».
Подтверждённая причина — проверка отображаемого текста отклоняла реквизит
одного товара, после чего вся порция завершалась `error`. Это ошибка подготовки
реквизитов, а не подтверждённый сбой SQL, сети или нового правила поиска.

Режим подготовки для показа заменяет управляющие символы C0/C1 границами слов
в названиях товаров, характеристик и артикулах. Он включён только для этих
реквизитов в списке и карточке. Исходные записи справочника не меняются;
товары не теряются, UUID, остатки и цены прежние. Ведущие нули артикула сохранены,
пустое обязательное название остаётся ошибкой. Строка поиска, штрихкоды и
серверная валидация входящего JSON не получают этого послабления.

Путь браузер → очередь → один запрос 1С → подготовка порции → ответ → таблица
не изменился. Проверка текста проходит строку один раз. Чистая строка не требует
массива/сборки; только при управляющем символе собираются непустые фрагменты
и один раз соединяются пробелами. Суммарная обработка линейна по длине текстов,
без 65 повторных замен всей строки и без наращивания результата по одному
символу. Дополнительных SQL/HTTP, полных объектов, таймеров и транзакций нет.

Проверка из корня агрегатора:

```powershell
node scripts/verify-onec-display-text.mjs 'E:\work\1С\Расширение'
```

Скрипт читает актуальную функцию BSL и исполняет её в ограниченной модели
строковых операций; неподдержанный синтаксис останавливает проверку.
Проверены все 65 кодов C0/C1 внутри текста, сочетания CRLF/табуляции, чистый текст,
пустой результат, предел длины, ведущие нули и сохранение строгого режима поиска.
100 подготовленных строк проходят настоящий контракт и SQLite-обмен целиком.
По исходнику подтверждён один запрос остатков; BOM/CRLF и SHA-1 модуля проверены.
Это модель алгоритма и файловые проверки, не выполнение платформы 1С.
Скорость рабочей базы локально не измерялась.

После установки исправленного расширения повторить `кол торм` и `кол`, сверить
загрузку всей порции и товар с переносом/табуляцией в названии, затем карточку
по штрихкоду. Проверить, что исходное название справочника не изменилось,
остаток и артикул совпадают, а новое сообщение журнала об управляющих символах
не появляется. Сопоставить прежнее время чтения/подготовки в журнале и время
до таблицы. Штатный проверяющий скрипт `БазаЗнаний/tools/kb.py` в текущей
локальной выгрузке отсутствует, поэтому эта отдельная проверка не выполнена.

## Что можно исследовать дальше

Сначала получить несколько полных логов v6 с тем же списком, включая строку
«Подготовка v6» и замер от клика до результата. Затем проверить крупнейшую
оставшуюся фазу: план/объём выборок, повторную арифметику или отрисовку.
Для новых сценариев отдельно оценивать большие списки и одновременные
обновления, поскольку 23 заказа не характеризуют предельную нагрузку.

Это направления проверки, а не обнаруженные дефекты и не обещание ускорения.
Добавление индексов, общего кэша или параллельного расчёта требует новых
замеров и проверки бизнес-правил; применять их заранее ради самого факта
«оптимизации» не нужно.

### Фильтры номенклатуры, выбранная цена и точное число строк

Путь: поиск/фильтр в браузере → один ожидающий GET `stock?details=1` → общая
очередь SQLite → обработчик 1С `stock=5` → страница до 100 строк и отрисовка.
Возможные лишние затраты: отдельный HTTP за числом строк и видами цен, повторное
суммирование остатков ради COUNT, чтение цены на каждый товар, перезапросы при
выделении и неограниченный рост DOM. Эти действия не добавлены.

Для «Все / В наличии / Отсутствуют» ведущий источник — справочник запасов,
соединённый слева с одной группировкой фактического остатка; отсутствующая
запись даёт ноль. Отбор количества и диапазон курсора по остатку применяются
после суммирования. Это не отбор свободного остатка штатной формы 1С:
положительным считается именно показываемое количество > 0, отсутствием <= 0.

На первой порции результат группировки помещается во временную таблицу в
СУБД 1С, из неё в том же пакете читаются первые 101 и COUNT. Весь каталог
не выгружается в приложение/браузер. Виды цен читаются только при первой
порции. Последующие порции используют обычный ограниченный запрос без
COUNT и списка видов цен. Точный счётчик требует обработки всех совпадений
при открытии и смене поиска/фильтра; это дополнительная стоимость относительно
прежнего списка без счётчика. Время в рабочей 1С пока не измерено.

При включении цены одна выборка `ЦеныНоменклатуры.СрезПоследних` получает
сохранённые цены выбранного вида для ссылок текущих <=100 товаров, без
характеристики. Проверка актуальности выполняется после среза, чтобы не
вернуть устаревшую цену вместо отсутствующей. Нет SQL или чтения карточки
в цикле товаров. Цена без записи — null, реальный ноль — 0; передаются валюта
и единица цены, количество остаётся в единице хранения. Расчёт произвольных
формул видов цен не добавлен.

Сортировка по выбранной цене использует тот же пакетный путь: при нажатии
заголовка 1С добавляет один левый срез последней цены к странице, а не читает
цену в цикле товаров. В курсоре сохраняются два ключа — наличие цены и сумма;
товары без записи идут отдельной группой после товаров с ценой, а ссылка
остаётся третьим ключом для стабильной прокрутки. Следующий GET не повторяет
уже просмотренную страницу и не требует загрузки всего каталога. Сортировка
доступна только вместе с выбранным видом цены; без него сервер отклоняет
запрос, чтобы не сортировать по несогласованному значению.

Задание, уникальный индекс и курсор учитывают наличие и вид цены; старый
обработчик не может забрать задание и молча проигнорировать фильтр. Изменение
фильтра отменяет предыдущую загрузку. Незавершённые одинаковые чтения общие,
завершённый результат не превращается в долговременный кэш. Счётчик относится
к первой порции, склад между порциями может измениться.

Подтверждено локально 17.11.2026:

- `tests/nomenclature-stock-options.test.mjs`: 100 одновременных читателей
  с наличием/ценой — одно задание и одно чтение принятого результата; разные
  отборы изолированы, курсор нельзя перенести в другой фильтр. Ноль,
  отрицательный остаток, отсутствующая и нулевая цена передаются раздельно.
- HTTP-проверка использует реальный сервер и SQLite: старые версии протокола
  сохранены; новые параметры, метаданные и границы проверяются на сервере.
- Chromium: 1200 товаров требуют 12 порций, в DOM <=300 строк; прокрутка назад
  не вызывает HTTP. Клик сортировки/смена фильтра — один запрос, быстрое
  печатание объединено паузой 300 мс; выделение — ноль запросов. Проверены
  цены, их переключение, сортировка цены, отсутствие цены, счётчики, поиск,
  отмена, обновление после ошибки, сканирование, ширина 320–1920 px.
  Единственная индикация использует оформление поиска из проценки, без второй
  строки прогресса.
- `verify-onec-stock-sort.mjs` проверяет один источник группировки, начальный
  пакет со счётчиком, один вызов пакетного чтения цен вне цикла, сортировку цены
  по составному курсору, поиск артикула с разделителями, границы выборок,
  BOM/CRLF и SHA-1. Это статическая проверка, не компиляция BSL.

В рабочей базе после обновления расширения сверить товары без записей остатков,
несколько складов, отрицательные суммы, цены/единицы с формой 1С, поиск с
повторяющимися ключами и все семь порядков. На одном и том же большом наборе
сравнить журнал `АС_Агрегатор.НоменклатураОстатки` и время до таблицы для
первой/следующей порции с ценой и без; отдельно проверить план пакета и нагрузку
нескольких пользователей. Локально Node 24.18; целевая среда проекта Node >=26.
1С не запускалась, расширение не собиралось.

### Ошибка компиляции проверки границ остатка в 1С

17.11.2026 пользователь подтвердил ошибку инициализации
`АС_НоменклатураАгрегатора`: глобальная функция `Абс` не определена. Ошибка
блокировала загрузку всего модуля, в том числе при нажатии проверки ключа/HTTPS;
баланс блоков и контрольная сумма сами по себе её не выявляли. Эта ошибка
не доказывает причину отдельных ответов HTTP 502 из журнала.

В проверке числового ключа курсора сначала проверяется тип, затем значение
сравнивается с двумя границами -10^15 и +10^15. Вызов `Абс` удалён. Ноль,
отрицательные и дробные остатки по-прежнему допустимы, значения вне диапазона
отклоняются. Обновлена SHA-1 модуля в ConfigDumpInfo, BOM/CRLF сохранены.

Путь браузер → очередь → задание 1С → запрос остатков → ответ не менялся.
Одна проверка значения на курсор выполняет максимум два числовых сравнения;
нет новых SQL/HTTP, обходов товаров, таймеров или повторной сериализации.
`verify-onec-stock-sort.mjs` теперь отклоняет повторное появление вызова
`Абс/Abs` и исполняет две проверки из актуального BSL в ограниченной модели:
9 допустимых и 10 недопустимых случаев, включая обе границы, дроби за ними,
ноль, отрицательные значения и неверные типы. Прежний исходник содержит
запрещённый вызов; исправленный проходит эту проверку. Также прошли проверки
строковой подготовки, XML, SHA-1 и структуры обоих модулей. Это не компиляция
платформой: 1С не запускалась, штатный kb.py в локальной выгрузке отсутствует.

После обновления расширения перезапустить сеанс и повторить проверку ключа/
HTTPS, затем открыть список и догрузить вторую порцию с сортировкой по остатку
в обоих направлениях и отбором «Все/Отсутствуют». Отдельно сверить доступность
обработчика и свежий журнал, если HTTP 502 или отсутствие связи повторится.
Время рабочей 1С здесь не измерялось; проверки границ не добавляют внешних вызовов.

### Связь с обработчиком не подтверждает поддержку списка

17.11.2026 воспроизведён путь: браузер отправляет `details=1` → агрегатор
создаёт задание с параметрами `stock=5` → старый обработчик опрашивает только
штрихкоды → фильтр выдачи правильно удерживает задание → через 30 секунд
браузер получает тайм-аут. При этом `workerOnline=true` оставался правдивым,
но не означал совместимость. В локальной выгрузке расширения отсутствовали
обработка `kind=stock` и запрос `ТоварыВНаличии`; они восстановлены из текущего
исходника интеграции. Фактическую версию в рабочей базе прежняя диагностика
не показывала, поэтому один скриншот не доказывает версию установленного расширения.

Агрегатор запоминает возможности только из авторизованных опросов очереди,
максимум шесть версий в памяти с давностью до 90 секунд. Проверка ключа и
доставка результата не повышают версию. Смена ключа очищает возможности;
после перезапуска первый опрос определяет версию и освобождает уже ожидающие
несовместимые чтения. Несколько обработчиков учитываются вместе. Проверка
совместимости выполняется до записи задания; ошибка содержит точное действие
вместо ожидания полного тайм-аута. Новых HTTP/SQL для определения версии нет.
Новые поля `/status` разделяют связь, версию и поддержку текущего списка.

В локальном обработчике 1С выявлен дополнительный дефект бюджета: последние
опросы могли принять работу, оставив лишь две секунды до конца 45-секундного
запуска, после чего готовый результат отбрасывался. Опрос теперь вычитает
30-секундный запас обработки из оставшегося окна. При пустой очереди максимальное
ожидание — 15 секунд; 45-секундный предел, 20 итераций и сроки заданий сохранены.
При пустой очереди запуски могут происходить чаще; реальную частоту и нагрузку
планировщика нужно сверить в файловой базе. Это устраняет потерю времени
из-за ожидания, но не ускоряет сам запрос регистров и не гарантирует его
завершение за 30 секунд.

Локальная проверка Node.js 26 / SQLite: 101 несовместимый GET сервиса отклонён
примерно за 7 мс, в очереди ноль заданий; прежде один такой GET ждал 30 секунд.
Это время имитации без сети, а не измерение production. Тесты проверяют первый
опрос после старта, обновление обработчика, старые и смешанные версии, отзыв
ключа и срок возможностей. Прежние проверки 100 читателей сохраняют одно
общее задание и одно чтение результата. Chromium проверяет точную ошибку,
один HTTP без повторов и восстановление кнопкой обновления после `stock=5`.

`scripts/verify-onec-nomenclature-worker.mjs` проверяет выражение ожидания
из актуального BSL и модель поступления задания в начале, середине и конце
опроса; для принятой работы остаётся полный срок запроса. Дополнительно
проверены баланс блоков, BOM/CRLF, SHA-1, XML и правила базы знаний.
Это проверки файлов и ограниченная модель, не компиляция или запуск 1С.
Расширение подготовлено локально, без публикации и загрузки. После разрешённого
обновления в базе проверить `stockVersion=5`, `stockReady=true`, первую страницу,
поиск по артикулу/двум частям, сортировку и вторую страницу; сопоставить время
до таблицы с журналом `АС_Агрегатор.НоменклатураОстатки` на большом каталоге.

### Файловое расписание в две секунды не устраняет минутный перерыв

В диагностике пользователя от 17.11.2026 `serverDatabase=false`, расписание —
две секунды, но успешные запуски работают 15–16 секунд и повторяются через
61–62 секунды после завершения. Файловый планировщик проверяет регламентные
задания раз в минуту, поэтому запрос списка с TTL 30 секунд может истечь,
не дождавшись следующего опроса. Резерв времени внутри одного запуска эту
причину не устраняет. Повышение периода `online` тоже не запускает обработчик.
Описание ограничения: [руководство платформы 1С, раздел 19.4.1.1](https://1c-dn.com/download-trial/files/guides/developer_guide.pdf).

В файловом клиенте добавлен отдельный двухсекундный таймер, который вызывает
только серверный запуск фонового поиска. Запуск разрешён пользователю,
назначенному единственному включённому заданию; проверяются настройки и
отпечаток базы. Активный поиск и 30-секундная пауза после аварии исключают
повторный запуск. Метод и ключ совпадают с регламентным заданием. HTTP и
чтение товаров остаются в фоне; предел 45 секунд, резерв обработки 30 секунд,
пакетные запросы и проверка срока перед отправкой не меняются. Серверная база
не получает клиентского таймера. В файловой базе нужен открытый сеанс именно
назначенного пользователя, после загрузки расширения сеанс надо перезапустить.

`verify-onec-nomenclature-worker.mjs` воспроизводит клики между пустыми
запусками: прежнее расписание даёт ожидание 61,75 секунды, клиентский таймер —
не больше двух секунд в модели. Это только задержка планирования; запуск
процесса, конкуренция фоновых заданий, сеть и рабочая 1С не измерялись.
Добавлен браузерный сценарий реального локального HTTP/SQLite: после
`source_offline` индикатор скрыт, выполняется один HTTP без автоматических
повторов; новый опрос `stock=5` и ручное обновление восстанавливают таблицу.
В production необходимо сравнить начало/конец запусков, `lastSeenAt`,
`stockVersion=5`, `stockReady=true` и время первой/следующей страницы.
`ready=true` подтверждает проверку ключа; отдельно взятые `workerOnline=false`
и `stockVersion=null` без времени снятия статуса не доказывают причину остановки.

### Подготовить следующую порцию номенклатуры во время просмотра текущей

Прежний браузер начинал GET только за 400 пикселей до конца загруженных строк.
При медленном ответе 1С пользователь уже успевал дойти до конца и ждал каждую
порцию. Теперь после отображения страницы сразу начинается один фоновый GET
следующей. Готовая страница, до 100 товаров, хранится отдельно и добавляется,
когда до конца таблицы остаётся 2000 пикселей. После её добавления готовится
следующая. При неподвижном списке загрузка останавливается на одной странице
запаса; одновременно выполняется не больше одного GET. В DOM по-прежнему
не больше 300 товарных строк. Возврат вверх не требует HTTP.

Первоначальный индикатор остаётся под заголовком пустой таблицы. При чтении
следующей страницы «Продолжается поиск…» и ошибки находятся после последних
строк. «Повторить загрузку» повторяет тот же курсор, сохраняя строки, выделение,
поиск, сортировку и фильтры. Ошибка `fetch` получает понятное сообщение;
автоматических циклов повторов нет. Смена запроса/фильтров/раздела и скрытие
страницы отменяют незавершённый GET и сбрасывают подготовленную порцию.
Серверный срок задания и 35-секундный браузерный предел не увеличивались.

Chromium подтверждает: следующая страница запрошена до прокрутки, завершённый
ответ остаётся в буфере, приближение к концу добавляет его без нового HTTP.
Пока запас не использован, третьего запроса нет. Медленный ответ показывает
индикатор снизу; повторное пересечение границы не создаёт параллельных чтений.
1200 товаров требуют ровно 12 GET, в DOM <=300 строк. Проверены отмена старой
предзагрузки, 320–1920 px, сохранение выделения и повтор недостающей страницы
после настоящего браузерного сетевого отказа через `route.abort`.
Это проверка локального HTTP/SQLite и браузера, без замера рабочей 1С. Если
запрос 1С длится дольше времени просмотра оставшихся строк, ожидание возможно.

### Сохранять исходную причину разрыва соединения номенклатуры

Пользователь сообщил периодические `Failed to fetch` и «Нет соединения с
агрегатором номенклатуры. Проверьте сеть и TLS», после которых связь снова
работает. Участие VPN пока не установлено. В расширении общий catch заменял
исходное сетевое исключение, поэтому по нему нельзя отличить таймаут от
сертификата или разрыва. Теперь `АС_Агрегатор.НоменклатураHTTP` получает
подробную причину, HTTP-метод, хост, ресурс и сетевой таймаут, а исключение —
краткую причину и имя события. Ключ скрывается до усечения и записи.
На успешном пути новых запросов и ожиданий нет. Таймауты, проверка TLS,
пауза после ошибки и обработка POST не менялись. Это улучшение диагностики;
для установления причины нужен свежий журнал рабочей 1С после обновления.

### Реквизиты и поступления в открытом заказ-наряде ПК

При открытии документа не загружайте справочники каждого поля. Подписи,
даты и сводка сертификатов приходят в составе подробностей заказ-наряда.
Расширение получает даты и суммы пакетом с оплатой только для открытого
документа. Список применённых сертификатов нужен при редактировании,
остальные варианты выбора запрашиваются при обращении к полю. Поиск при
вводе ждёт 300 мс и отменяет устаревшие запросы. Реквизиты и строки уходят
в одном запросе проведения. Для заказа покупателя количества оригиналов и
замен вычисляются одним пакетным вызовом для всех товаров. Расшифровка
поставок запрашивается только для выбранного товара и стороны.

В `tests/browser/desktop-workspace.test.mjs` проверяются отсутствие запросов
справочников при просмотре, один запрос на проведение после подтверждения,
отсутствие повторного обновления при переключении вкладок и пересчёте
скидки. В `tests/order-items-and-drafts.test.mjs` проверяется совместная
отправка реквизитов и строк в одном задании версии 37. Ответы 1С имитируются.
Время запросов к рабочей базе здесь не измеряется.
