import {
  DEFAULT_PRICING_SETTINGS,
  PRICING_PRESETS,
  formatPricingBadge,
  formatPricingSummary,
  getPricingPresetId,
  normalizePricingSettings,
} from "./pricing-access.js";

const positionsUrl = "/api/users/positions";
const nameOrder = new Intl.Collator("ru-RU");
const defaultRepairStatusTargets = ["В работе", "Готов к проверке", "Готов к отправке"];
const defaultLockedOrderStatuses = ["Готов к проверке", "Готов к отправке"];
const defaultOrderRestrictions = Object.freeze({
  canEditOrders: false,
  canCreatePayments: true,
  canEditOrderHeader: true,
  forbidGoodsPriceEdit: true,
  allowWorkPriceEdit: true,
  allowTemporaryGoodsPriceEdit: true,
  allowManualDiscounts: true,
  forbidUnpost: true,
  forbidDeletionMark: true,
  forbidEditCreatedPayments: true,
  forbidEditCompletedOrders: true,
  lockedStatuses: defaultLockedOrderStatuses,
  enforce1CStatusFlow: true,
  enforceCustomerRestrictions: true,
});

const POSITION_PERMISSION_LABELS = {
  markup: "Проценка",
  applicability: "Применимость",
  nomenclature: "Номенклатура",
  purchasing: "Закупки",
  sales: "Продажи / РМК (Касса)",
  customers: "Покупатели",
  money: "Деньги",
  personnel: "Компания",
  repairs: "Заказ-наряды",
  tasks: "Задачи",
};

export function setupUserPositions(messageFor, { onPositionsChanged } = {}) {
  const dialog = document.querySelector("#user-positions-dialog");
  const open = document.querySelector("#user-positions-open");
  const close = dialog.querySelector("#user-positions-close");
  const heading = dialog.querySelector("#user-positions-title");
  const subtitle = dialog.querySelector("#user-positions-subtitle");
  const directory = dialog.querySelector("#user-positions-directory");
  const list = dialog.querySelector("#user-positions-list");
  const empty = dialog.querySelector("#user-positions-empty");
  const add = dialog.querySelector("#user-positions-add");
  const form = dialog.querySelector("#user-positions-form");
  const back = form.querySelector("#user-positions-back");
  const remove = form.querySelector("#user-positions-delete");
  const feedback = dialog.querySelector("#user-positions-feedback");

  const workspace = form.querySelector("#user-positions-workspace");
  const nav = form.querySelector("#user-positions-nav");
  const sectionTabs = [...form.querySelectorAll("[data-position-section]")];
  const sectionPanels = [...form.querySelectorAll("[data-position-panel]")];
  const sectionsNote = form.querySelector("#user-position-sections-note");
  const noSectionsBox = form.querySelector("#user-position-no-sections");
  const noSectionsText = form.querySelector("#user-position-no-sections-text");
  const pricingBadge = form.querySelector("#user-position-badge-pricing");
  const repairsBadge = form.querySelector("#user-position-badge-repairs");
  const moneyBadge = form.querySelector("#user-position-badge-money");
  const dailyReportsBadge = form.querySelector("#user-position-badge-daily-reports");
  const employeesBadge = form.querySelector("#user-position-badge-employees");
  const repairsCustomBadge = form.querySelector("#user-position-repairs-custom");
  const repairsPresetButtons = [...form.querySelectorAll("[data-repairs-preset]")];
  const pricingCustomBadge = form.querySelector("#user-position-pricing-custom");
  const pricingPresetButtons = [...form.querySelectorAll("[data-pricing-preset]")];
  const orderRow = form.querySelector("#user-position-order-row");
  const orderHint = form.querySelector("#user-position-order-hint");

  const name = form.elements.namedItem("name");
  const positionPermInputs = [...form.querySelectorAll('#user-position-permissions input[name="positionPerm"]')];
  const positionDailyReportsInput = form.querySelector('#user-position-permissions input[name="positionDailyReports"]');
  const positionEmployeesInput = form.querySelector('#user-position-permissions input[name="positionEmployees"]');
  const pricingCanUseCart = form.elements.namedItem("pricingCanUseCart");
  const pricingCanOrder = form.elements.namedItem("pricingCanOrder");
  const pricingCanViewOrderHistory = form.elements.namedItem("pricingCanViewOrderHistory");
  const pricingCanViewOrderNotifications = form.elements.namedItem("pricingCanViewOrderNotifications");
  const pricingCanUseSearchHistory = form.elements.namedItem("pricingCanUseSearchHistory");
  const pricingCanUseGarage = form.elements.namedItem("pricingCanUseGarage");
  const moneyCanUnpost = form.elements.namedItem("moneyCanUnpost");
  const moneyCanDeletionMark = form.elements.namedItem("moneyCanDeletionMark");
  const dailyReportsCanView = form.elements.namedItem("dailyReportsCanView");
  const dailyReportsCanCreateEdit = form.elements.namedItem("dailyReportsCanCreateEdit");
  const dailyReportsCanUnpost = form.elements.namedItem("dailyReportsCanUnpost");
  const dailyReportsCanDeletionMark = form.elements.namedItem("dailyReportsCanDeletionMark");
  const dailyReportsSubToggles = [...form.querySelectorAll("[data-dr-sub-toggle]")];
  const employeesCanView = form.elements.namedItem("employeesCanView");
  const employeesCanIssuePayoutReceipt = form.elements.namedItem("employeesCanIssuePayoutReceipt");
  const employeesCanPrintWorkSheet = form.elements.namedItem("employeesCanPrintWorkSheet");
  const employeesSubToggles = [...form.querySelectorAll("[data-emp-sub-toggle]")];

  const hideArticle = form.elements.namedItem("hideArticle");
  const hideBrand = form.elements.namedItem("hideBrand");
  const showAllOpenRepairs = form.elements.namedItem("showAllOpenRepairs");
  const canViewArchive = form.elements.namedItem("canViewArchive");
  const canViewCustomerHistory = form.elements.namedItem("canViewCustomerHistory");
  const canChangeRepairStatus = form.elements.namedItem("canChangeRepairStatus");
  const canAddOrderDrafts = form.elements.namedItem("canAddOrderDrafts");
  const draftFieldsBox = form.querySelector("#user-position-draft-fields-box");
  const draftFieldPrice = form.elements.namedItem("draftFieldPrice");
  const draftFieldQuantity = form.elements.namedItem("draftFieldQuantity");
  const draftFieldTotal = form.elements.namedItem("draftFieldTotal");
  const draftFieldNoWriteOff = form.elements.namedItem("draftFieldNoWriteOff");
  const draftFieldNoAccounting = form.elements.namedItem("draftFieldNoAccounting");
  const draftFieldPerformer = form.elements.namedItem("draftFieldPerformer");
  const goodsColumnDefs = [
    ["quantity", "goodsColQuantity", "Кол-во"],
    ["price", "goodsColPrice", "Цена"],
    ["stock", "goodsColStock", "Остаток"],
    ["incoming", "goodsColIncoming", "К поступлению"],
    ["returnDays", "goodsColReturnDays", "Возврат, дн."],
    ["discount", "goodsColDiscount", "Скидка"],
    ["noWriteOff", "goodsColNoWriteOff", "Не списывать"],
    ["noAccounting", "goodsColNoAccounting", "Не учитывать"],
    ["tax", "goodsColTax", "НДС"],
    ["total", "goodsColTotal", "Сумма"],
    ["performer", "goodsColPerformer", "Механик"],
    ["seller", "goodsColSeller", "Продавец"],
  ];
  const goodsColumnInputs = goodsColumnDefs.map(([key, inputName, label]) => ({
    key,
    label,
    input: form.elements.namedItem(inputName),
  }));
  const goodsColumnsNote = form.querySelector("#user-position-goods-columns-note");
  const goodsColumnsAll = form.querySelector("#user-position-goods-columns-all");
  const goodsColumnsNone = form.querySelector("#user-position-goods-columns-none");
  const headerFieldDefs = [
    ["customer", "headerFieldCustomer", "Покупатель", true],
    ["contract", "headerFieldContract", "Договор", true],
    ["phone", "headerFieldPhone", "Телефон", true],
    ["vin", "headerFieldVin", "VIN", true],
    ["mileage", "headerFieldMileage", "Пробег", true],
    ["keySlot", "headerFieldKeySlot", "Ячейка для ключей", false],
    ["responsible", "headerFieldResponsible", "Ответственный", true],
    ["organization", "headerFieldOrganization", "Организация / Склад / Вид", true],
    ["payment", "headerFieldPayment", "Оплата и сертификаты", true],
    ["extraDetails", "headerFieldExtraDetails", "Доп. реквизиты", true],
  ];
  const headerFieldInputs = headerFieldDefs.map(([key, inputName, label, defaultValue]) => ({
    key,
    label,
    defaultValue,
    input: form.elements.namedItem(inputName),
  }));
  const headerFieldsNote = form.querySelector("#user-position-header-fields-note");
  const headerFieldsAll = form.querySelector("#user-position-header-fields-all");
  const headerFieldsNone = form.querySelector("#user-position-header-fields-none");
  const showStatus = form.elements.namedItem("showStatus");
  const showAssignee = form.elements.namedItem("showAssignee");
  const statusChoices = form.querySelector("#user-position-statuses");
  const statusNote = form.querySelector("#user-position-status-note");
  const allowedStatusBox = form.querySelector("#user-position-allowed-statuses-box");
  const allowedStatusChoices = form.querySelector("#user-position-allowed-statuses");
  const allowedStatusNote = form.querySelector("#user-position-allowed-status-note");
  const allowedStatusAll = form.querySelector("#user-position-allowed-statuses-all");
  const allowedStatusNone = form.querySelector("#user-position-allowed-statuses-none");

  const orderRestrictionsCard = form.querySelector("#user-position-order-restrictions-card");
  const orderCanEditOrders = form.elements.namedItem("orderCanEditOrders");
  const orderCanCreatePayments = form.elements.namedItem("orderCanCreatePayments");
  const orderCanEditHeader = form.elements.namedItem("orderCanEditHeader");
  const orderForbidGoodsPriceEdit = form.elements.namedItem("orderForbidGoodsPriceEdit");
  const orderAllowWorkPriceEdit = form.elements.namedItem("orderAllowWorkPriceEdit");
  const orderAllowTemporaryGoodsPriceEdit = form.elements.namedItem("orderAllowTemporaryGoodsPriceEdit");
  const orderAllowManualDiscounts = form.elements.namedItem("orderAllowManualDiscounts");
  const orderForbidUnpost = form.elements.namedItem("orderForbidUnpost");
  const orderForbidDeletionMark = form.elements.namedItem("orderForbidDeletionMark");
  const orderForbidEditCreatedPayments = form.elements.namedItem("orderForbidEditCreatedPayments");
  const orderForbidEditCompletedOrders = form.elements.namedItem("orderForbidEditCompletedOrders");
  const orderEnforce1CStatusFlow = form.elements.namedItem("orderEnforce1CStatusFlow");
  const orderEnforceCustomerRestrictions = form.elements.namedItem("orderEnforceCustomerRestrictions");
  const orderOpsBox = form.querySelector("#user-position-order-ops-box");
  const orderPricesBox = form.querySelector("#user-position-order-prices-box");
  const lockedStatusBox = form.querySelector("#user-position-locked-statuses-box");
  const lockedStatusChoices = form.querySelector("#user-position-locked-statuses");
  const lockedStatusNote = form.querySelector("#user-position-locked-status-note");
  const lockedStatusDefaultsBtn = form.querySelector("#user-position-locked-statuses-defaults");
  const lockedStatusNoneBtn = form.querySelector("#user-position-locked-statuses-none");

  let positions = [];
  let users = [];
  let editing;
  let saving = false;
  let activeSection = "pricing";
  let statuses = [];
  let selectedStatuses = new Set();
  let selectedAllowedStatusTargets = new Set();
  let selectedLockedStatuses = new Set(defaultLockedOrderStatuses);
  let statusMessage = "";
  let statusRequest;

  function fillSelect(select, selected = select.value) {
    select.replaceChildren(new Option("Без должности", ""), ...positions.map((item) => new Option(item.name, item.id)));
    select.value = positions.some((item) => item.id === selected) ? selected : "";
  }

  function updateSummary(summary, positionId) {
    const position = positions.find((item) => item.id === positionId);
    summary.dataset.userPositionSummary = positionId ?? "";
    summary.textContent = position?.name ?? "";
    summary.hidden = !position;
  }

  function setFeedback(message = "", success = false) {
    feedback.textContent = message;
    feedback.dataset.state = success ? "success" : "";
  }

  function readPricingForm() {
    const canUseCart = pricingCanUseCart.checked;
    return {
      canUseCart,
      canOrder: canUseCart && pricingCanOrder.checked,
      canViewOrderHistory: pricingCanViewOrderHistory.checked,
      canViewOrderNotifications: pricingCanViewOrderNotifications.checked,
      canUseSearchHistory: pricingCanUseSearchHistory.checked,
      canUseGarage: pricingCanUseGarage.checked,
    };
  }

  const defaultDraftFields = {
    price: true,
    quantity: true,
    total: false,
    noWriteOff: false,
    noAccounting: false,
    performer: true,
  };

  function normalizeDraftFields(raw) {
    return {
      price: raw?.price !== false,
      quantity: raw?.quantity !== false,
      total: raw?.total === true,
      noWriteOff: raw?.noWriteOff === true,
      noAccounting: raw?.noAccounting === true,
      performer: raw?.performer !== false,
    };
  }

  function applyDraftFieldsForm(raw) {
    const f = normalizeDraftFields(raw);
    if (draftFieldPrice) draftFieldPrice.checked = f.price;
    if (draftFieldQuantity) draftFieldQuantity.checked = f.quantity;
    if (draftFieldTotal) draftFieldTotal.checked = f.total;
    if (draftFieldNoWriteOff) draftFieldNoWriteOff.checked = f.noWriteOff;
    if (draftFieldNoAccounting) draftFieldNoAccounting.checked = f.noAccounting;
    if (draftFieldPerformer) draftFieldPerformer.checked = f.performer;
    syncDraftFieldControls();
  }

  function readDraftFieldsForm() {
    return {
      price: Boolean(draftFieldPrice?.checked),
      quantity: Boolean(draftFieldQuantity?.checked),
      total: Boolean(draftFieldTotal?.checked),
      noWriteOff: Boolean(draftFieldNoWriteOff?.checked),
      noAccounting: Boolean(draftFieldNoAccounting?.checked),
      performer: Boolean(draftFieldPerformer?.checked),
    };
  }

  function syncDraftFieldControls() {
    const enabled = Boolean(canAddOrderDrafts?.checked);
    if (draftFieldsBox) draftFieldsBox.hidden = !enabled;
    draftFieldsBox?.classList.toggle("is-disabled", !enabled);
    for (const input of [draftFieldPrice, draftFieldQuantity, draftFieldTotal, draftFieldNoWriteOff, draftFieldNoAccounting, draftFieldPerformer]) {
      if (input) input.disabled = !enabled || saving;
    }
  }

  function formatDraftFieldsSummary(raw) {
    const f = normalizeDraftFields(raw);
    const extras = [
      f.total && "сумма",
      f.noWriteOff && "не спис.",
      f.noAccounting && "не учит.",
    ].filter(Boolean);
    const locked = [
      !f.price && "без цены",
      !f.quantity && "без кол-ва",
    ].filter(Boolean);
    const tags = [...extras, ...locked];
    return tags.length ? `Черновики (${tags.join(", ")})` : "Черновики в заказах";
  }

  function normalizeMoneySettings(raw) {
    return {
      canUnpost: raw?.canUnpost === true,
      canDeletionMark: raw?.canDeletionMark === true,
    };
  }

  function applyMoneyForm(raw) {
    const m = normalizeMoneySettings(raw);
    if (moneyCanUnpost) moneyCanUnpost.checked = m.canUnpost;
    if (moneyCanDeletionMark) moneyCanDeletionMark.checked = m.canDeletionMark;
    syncMoneyBadge();
  }

  function readMoneyForm() {
    return {
      canUnpost: Boolean(moneyCanUnpost?.checked),
      canDeletionMark: Boolean(moneyCanDeletionMark?.checked),
    };
  }

  function formatMoneySummary(raw) {
    const m = normalizeMoneySettings(raw);
    if (m.canUnpost && m.canDeletionMark) return "Отмена проведения и удаление";
    if (m.canUnpost) return "Отмена проведения";
    if (m.canDeletionMark) return "Пометка на удаление";
    return "Только просмотр";
  }

  function syncMoneyBadge() {
    if (!moneyBadge) return;
    const m = readMoneyForm();
    moneyBadge.textContent = m.canUnpost && m.canDeletionMark
      ? "Полный"
      : m.canUnpost
        ? "Отмена"
        : m.canDeletionMark
          ? "Удаление"
          : "Просмотр";
  }

  function normalizeDailyReportsSettings(raw) {
    const canView = raw?.canView === true;
    return {
      canView,
      canCreateEdit: canView && raw?.canCreateEdit === true,
      canUnpost: canView && raw?.canUnpost === true,
      canDeletionMark: canView && raw?.canDeletionMark === true,
    };
  }

  function applyDailyReportsForm(raw) {
    const d = normalizeDailyReportsSettings(raw);
    if (dailyReportsCanView) dailyReportsCanView.checked = d.canView;
    if (dailyReportsCanCreateEdit) dailyReportsCanCreateEdit.checked = d.canCreateEdit;
    if (dailyReportsCanUnpost) dailyReportsCanUnpost.checked = d.canUnpost;
    if (dailyReportsCanDeletionMark) dailyReportsCanDeletionMark.checked = d.canDeletionMark;
    syncDailyReportsControls();
  }

  function readDailyReportsForm() {
    const canView = Boolean(dailyReportsCanView?.checked);
    return {
      canView,
      canCreateEdit: canView && Boolean(dailyReportsCanCreateEdit?.checked),
      canUnpost: canView && Boolean(dailyReportsCanUnpost?.checked),
      canDeletionMark: canView && Boolean(dailyReportsCanDeletionMark?.checked),
    };
  }

  function formatDailyReportsSummary(raw) {
    const d = normalizeDailyReportsSettings(raw);
    if (!d.canView) return "Скрыто";
    if (d.canCreateEdit && d.canUnpost && d.canDeletionMark) return "Полный доступ";
    const parts = [];
    if (d.canCreateEdit) parts.push("создание/изменение");
    if (d.canUnpost) parts.push("отмена проведения");
    if (d.canDeletionMark) parts.push("удаление");
    return parts.length ? parts.join(", ") : "Только просмотр";
  }

  function syncDailyReportsControls() {
    const canView = Boolean(dailyReportsCanView?.checked);
    if (positionDailyReportsInput && positionDailyReportsInput.checked !== canView) {
      positionDailyReportsInput.checked = canView;
    }
    for (const input of [dailyReportsCanCreateEdit, dailyReportsCanUnpost, dailyReportsCanDeletionMark]) {
      if (!input) continue;
      if (!canView) input.checked = false;
      input.disabled = !canView || saving;
    }
    for (const row of dailyReportsSubToggles) {
      row.classList.toggle("is-disabled", !canView);
    }
    if (dailyReportsBadge) {
      const d = readDailyReportsForm();
      dailyReportsBadge.textContent = !d.canView
        ? "Скрыто"
        : d.canCreateEdit && d.canUnpost && d.canDeletionMark
          ? "Полный"
          : d.canCreateEdit
            ? "Запись"
            : (d.canUnpost || d.canDeletionMark)
              ? "Действия"
              : "Просмотр";
    }
  }

  function normalizeEmployeesSettings(raw) {
    const canView = raw?.canView === true;
    return {
      canView,
      canIssuePayoutReceipt: canView && raw?.canIssuePayoutReceipt === true,
      canPrintWorkSheet: canView && raw?.canPrintWorkSheet === true,
    };
  }

  function applyEmployeesForm(raw) {
    const e = normalizeEmployeesSettings(raw);
    if (employeesCanView) employeesCanView.checked = e.canView;
    if (employeesCanIssuePayoutReceipt) employeesCanIssuePayoutReceipt.checked = e.canIssuePayoutReceipt;
    if (employeesCanPrintWorkSheet) employeesCanPrintWorkSheet.checked = e.canPrintWorkSheet;
    syncEmployeesControls();
  }

  function readEmployeesForm() {
    const canView = Boolean(employeesCanView?.checked);
    return {
      canView,
      canIssuePayoutReceipt: canView && Boolean(employeesCanIssuePayoutReceipt?.checked),
      canPrintWorkSheet: canView && Boolean(employeesCanPrintWorkSheet?.checked),
    };
  }

  function formatEmployeesSummary(raw) {
    const e = normalizeEmployeesSettings(raw);
    if (!e.canView) return "Скрыто";
    const parts = [];
    if (e.canIssuePayoutReceipt) parts.push("квитанция");
    if (e.canPrintWorkSheet) parts.push("листок работ");
    return parts.length ? `без окладов (${parts.join(", ")})` : "Только просмотр (без окладов)";
  }

  function syncEmployeesControls() {
    const canView = Boolean(employeesCanView?.checked);
    if (positionEmployeesInput && positionEmployeesInput.checked !== canView) {
      positionEmployeesInput.checked = canView;
    }
    for (const input of [employeesCanIssuePayoutReceipt, employeesCanPrintWorkSheet]) {
      if (!input) continue;
      if (!canView) input.checked = false;
      input.disabled = !canView || saving;
    }
    for (const row of employeesSubToggles) {
      row.classList.toggle("is-disabled", !canView);
    }
    if (employeesBadge) {
      const e = readEmployeesForm();
      employeesBadge.textContent = !e.canView
        ? "Скрыто"
        : e.canIssuePayoutReceipt && e.canPrintWorkSheet
          ? "Полный"
          : e.canIssuePayoutReceipt
            ? "Квитанция"
            : e.canPrintWorkSheet
              ? "Лист работ"
              : "Просмотр";
    }
  }

  function applyPricingForm(settings) {
    const normalized = normalizePricingSettings(settings);
    pricingCanUseCart.checked = normalized.canUseCart;
    pricingCanOrder.checked = normalized.canOrder;
    pricingCanViewOrderHistory.checked = normalized.canViewOrderHistory;
    pricingCanViewOrderNotifications.checked = normalized.canViewOrderNotifications;
    pricingCanUseSearchHistory.checked = normalized.canUseSearchHistory;
    pricingCanUseGarage.checked = normalized.canUseGarage;
    syncPricingControls();
  }

  function syncPricingControls() {
    const cartEnabled = pricingCanUseCart.checked;
    if (!cartEnabled) pricingCanOrder.checked = false;
    pricingCanOrder.disabled = !cartEnabled;
    orderRow?.classList.toggle("is-disabled", !cartEnabled);
    if (orderHint) {
      orderHint.textContent = cartEnabled
        ? "Отправка реальных заказов поставщикам из корзины и сверка спорных позиций."
        : "Сначала включите доступ к корзине.";
    }
    const current = readPricingForm();
    const presetId = getPricingPresetId(current);
    for (const button of pricingPresetButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.pricingPreset === presetId));
    }
    if (pricingCustomBadge) pricingCustomBadge.hidden = presetId !== "custom";
    if (pricingBadge) {
      pricingBadge.textContent = formatPricingBadge(current);
      pricingBadge.dataset.tone = current.canOrder ? "accent" : current.canUseCart ? "neutral" : "muted";
    }
  }

  function normalizeGoodsColumns(raw) {
    const result = {};
    for (const { key } of goodsColumnInputs) {
      result[key] = raw?.[key] !== false;
    }
    return result;
  }

  function applyGoodsColumnsForm(raw) {
    const normalized = normalizeGoodsColumns(raw);
    for (const { key, input } of goodsColumnInputs) {
      if (input) input.checked = normalized[key];
    }
    syncGoodsColumnsControls();
  }

  function readGoodsColumnsForm() {
    const result = {};
    for (const { key, input } of goodsColumnInputs) {
      result[key] = Boolean(input?.checked);
    }
    return result;
  }

  function syncGoodsColumnsControls() {
    if (goodsColumnsAll) goodsColumnsAll.disabled = saving;
    if (goodsColumnsNone) goodsColumnsNone.disabled = saving;
    for (const { input } of goodsColumnInputs) {
      if (input) input.disabled = saving;
    }
    if (!goodsColumnsNote) return;
    const hiddenLabels = goodsColumnInputs.filter(({ input }) => input && !input.checked).map(({ label }) => label);
    if (!hiddenLabels.length) {
      goodsColumnsNote.textContent = "Видны все столбцы. Наименование отображается всегда.";
    } else if (hiddenLabels.length <= 4) {
      goodsColumnsNote.textContent = `Скрыто: ${hiddenLabels.join(", ")}. Наименование отображается всегда; скрытие «Остатка» также скрывает его в поиске каталога.`;
    } else {
      goodsColumnsNote.textContent = `Скрыто столбцов: ${hiddenLabels.length} из ${goodsColumnInputs.length}. Наименование отображается всегда.`;
    }
  }

  function formatGoodsColumnsSummary(raw) {
    if (!raw || typeof raw !== "object") return "";
    const hiddenLabels = goodsColumnDefs
      .filter(([key]) => raw[key] === false)
      .map(([, , label]) => label);
    if (!hiddenLabels.length) return "";
    if (hiddenLabels.length <= 3) return `Скрыты столбцы: ${hiddenLabels.join(", ")}`;
    return `Скрыто столбцов: ${hiddenLabels.length}`;
  }

  function normalizeHeaderFields(raw) {
    const result = {};
    for (const { key, defaultValue } of headerFieldInputs) {
      result[key] = raw && typeof raw === "object" && typeof raw[key] === "boolean" ? raw[key] : defaultValue;
    }
    return result;
  }

  function applyHeaderFieldsForm(raw) {
    const normalized = normalizeHeaderFields(raw);
    for (const { key, input } of headerFieldInputs) {
      if (input) input.checked = normalized[key];
    }
    syncHeaderFieldsControls();
  }

  function readHeaderFieldsForm() {
    const result = {};
    for (const { key, input } of headerFieldInputs) {
      result[key] = Boolean(input?.checked);
    }
    return result;
  }

  function syncHeaderFieldsControls() {
    if (headerFieldsAll) headerFieldsAll.disabled = saving;
    if (headerFieldsNone) headerFieldsNone.disabled = saving;
    for (const { input } of headerFieldInputs) {
      if (input) input.disabled = saving;
    }
    if (!headerFieldsNote) return;
    const hiddenLabels = headerFieldInputs.filter(({ input }) => input && !input.checked).map(({ label }) => label);
    if (!hiddenLabels.length) {
      headerFieldsNote.textContent = "Видны все поля шапки заказ-наряда (номер, дата и состояние отображаются всегда).";
    } else if (hiddenLabels.length <= 4) {
      headerFieldsNote.textContent = `Скрыты поля шапки: ${hiddenLabels.join(", ")}. Номер, дата и состояние отображаются всегда.`;
    } else {
      headerFieldsNote.textContent = `Скрыто полей шапки: ${hiddenLabels.length} из ${headerFieldInputs.length}. Номер, дата и состояние отображаются всегда.`;
    }
  }

  function formatHeaderFieldsSummary(raw) {
    if (!raw || typeof raw !== "object") return "";
    const hiddenLabels = headerFieldDefs
      .filter(([key]) => raw[key] === false)
      .map(([, , label]) => label);
    if (!hiddenLabels.length) return "";
    if (hiddenLabels.length === 1 && raw.keySlot === false) return "";
    if (hiddenLabels.length <= 3) return `Шапка (скрыто: ${hiddenLabels.join(", ")})`;
    return `Шапка (скрыто полей: ${hiddenLabels.length})`;
  }

  function normalizeOrderRestrictions(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    return {
      canEditOrders: src.canEditOrders === true,
      canCreatePayments: src.canCreatePayments !== false,
      canEditOrderHeader: src.canEditOrderHeader !== false,
      forbidGoodsPriceEdit: src.forbidGoodsPriceEdit !== false,
      allowWorkPriceEdit: src.allowWorkPriceEdit !== false,
      allowTemporaryGoodsPriceEdit: src.allowTemporaryGoodsPriceEdit !== false,
      allowManualDiscounts: src.allowManualDiscounts !== false,
      forbidUnpost: src.forbidUnpost !== false,
      forbidDeletionMark: src.forbidDeletionMark !== false,
      forbidEditCreatedPayments: src.forbidEditCreatedPayments !== false,
      forbidEditCompletedOrders: src.forbidEditCompletedOrders !== false,
      lockedStatuses: Array.isArray(src.lockedStatuses)
        ? [...src.lockedStatuses]
        : (raw ? [] : [...defaultLockedOrderStatuses]),
      enforce1CStatusFlow: src.enforce1CStatusFlow !== false,
      enforceCustomerRestrictions: src.enforceCustomerRestrictions !== false,
    };
  }

  function applyOrderRestrictionsForm(raw) {
    const r = normalizeOrderRestrictions(raw);
    if (orderCanEditOrders) orderCanEditOrders.checked = r.canEditOrders;
    if (orderCanCreatePayments) orderCanCreatePayments.checked = r.canCreatePayments;
    if (orderCanEditHeader) orderCanEditHeader.checked = r.canEditOrderHeader;
    if (orderForbidGoodsPriceEdit) orderForbidGoodsPriceEdit.checked = r.forbidGoodsPriceEdit;
    if (orderAllowWorkPriceEdit) orderAllowWorkPriceEdit.checked = r.allowWorkPriceEdit;
    if (orderAllowTemporaryGoodsPriceEdit) orderAllowTemporaryGoodsPriceEdit.checked = r.allowTemporaryGoodsPriceEdit;
    if (orderAllowManualDiscounts) orderAllowManualDiscounts.checked = r.allowManualDiscounts;
    if (orderForbidUnpost) orderForbidUnpost.checked = r.forbidUnpost;
    if (orderForbidDeletionMark) orderForbidDeletionMark.checked = r.forbidDeletionMark;
    if (orderForbidEditCreatedPayments) orderForbidEditCreatedPayments.checked = r.forbidEditCreatedPayments;
    if (orderForbidEditCompletedOrders) orderForbidEditCompletedOrders.checked = r.forbidEditCompletedOrders;
    if (orderEnforce1CStatusFlow) orderEnforce1CStatusFlow.checked = r.enforce1CStatusFlow;
    if (orderEnforceCustomerRestrictions) orderEnforceCustomerRestrictions.checked = r.enforceCustomerRestrictions;
    selectedLockedStatuses = new Set(r.lockedStatuses);
    renderLockedStatuses();
    syncOrderRestrictionsControls();
  }

  function readOrderRestrictionsForm() {
    return {
      canEditOrders: Boolean(orderCanEditOrders?.checked),
      canCreatePayments: Boolean(orderCanCreatePayments?.checked),
      canEditOrderHeader: Boolean(orderCanEditHeader?.checked),
      forbidGoodsPriceEdit: Boolean(orderForbidGoodsPriceEdit?.checked),
      allowWorkPriceEdit: Boolean(orderAllowWorkPriceEdit?.checked),
      allowTemporaryGoodsPriceEdit: Boolean(orderAllowTemporaryGoodsPriceEdit?.checked),
      allowManualDiscounts: Boolean(orderAllowManualDiscounts?.checked),
      forbidUnpost: Boolean(orderForbidUnpost?.checked),
      forbidDeletionMark: Boolean(orderForbidDeletionMark?.checked),
      forbidEditCreatedPayments: Boolean(orderForbidEditCreatedPayments?.checked),
      forbidEditCompletedOrders: Boolean(orderForbidEditCompletedOrders?.checked),
      lockedStatuses: [...selectedLockedStatuses],
      enforce1CStatusFlow: Boolean(orderEnforce1CStatusFlow?.checked),
      enforceCustomerRestrictions: Boolean(orderEnforceCustomerRestrictions?.checked),
    };
  }

  function getRepairsPresetId() {
    const r = readOrderRestrictionsForm();
    if (!r.canEditOrders && !canAddOrderDrafts?.checked) {
      return "mechanic_view";
    }
    if (!r.canEditOrders && canAddOrderDrafts?.checked) {
      return "mechanic_drafts";
    }
    if (
      r.canEditOrders
      && r.forbidGoodsPriceEdit
      && r.allowWorkPriceEdit
      && r.allowTemporaryGoodsPriceEdit
      && r.allowManualDiscounts
      && r.forbidUnpost
      && r.forbidDeletionMark
      && r.forbidEditCreatedPayments
      && r.forbidEditCompletedOrders
      && r.enforce1CStatusFlow
      && r.enforceCustomerRestrictions
    ) {
      return "store_employee";
    }
    if (
      r.canEditOrders
      && !r.forbidGoodsPriceEdit
      && !r.forbidUnpost
      && !r.forbidDeletionMark
      && !r.forbidEditCreatedPayments
    ) {
      return "extended_orders";
    }
    return "custom";
  }

  function syncOrderRestrictionsControls() {
    const directOrders = Boolean(orderCanEditOrders?.checked);
    if (orderRestrictionsCard) orderRestrictionsCard.hidden = !directOrders;
    orderOpsBox?.classList.toggle("is-disabled", !directOrders);
    orderPricesBox?.classList.toggle("is-disabled", !directOrders);
    for (const input of [
      orderCanCreatePayments,
      orderCanEditHeader,
      orderForbidGoodsPriceEdit,
      orderAllowWorkPriceEdit,
      orderAllowTemporaryGoodsPriceEdit,
      orderAllowManualDiscounts,
    ]) {
      if (input) input.disabled = !directOrders || saving;
    }
    for (const input of [
      orderForbidUnpost,
      orderForbidDeletionMark,
      orderForbidEditCreatedPayments,
      orderForbidEditCompletedOrders,
      orderEnforce1CStatusFlow,
      orderEnforceCustomerRestrictions,
    ]) {
      if (input) input.disabled = saving;
    }
    if (lockedStatusDefaultsBtn) lockedStatusDefaultsBtn.disabled = saving;
    if (lockedStatusNoneBtn) lockedStatusNoneBtn.disabled = saving;
    if (lockedStatusChoices) {
      for (const input of lockedStatusChoices.querySelectorAll("input[type=checkbox]")) {
        input.disabled = saving;
      }
    }
    if (lockedStatusNote) {
      if (statusMessage && !statuses.length) {
        lockedStatusNote.textContent = statusMessage;
      } else if (selectedLockedStatuses.size === 0) {
        lockedStatusNote.textContent = "Статусы не выбраны: редактирование незавершённых нарядов не блокируется по статусу.";
      } else {
        lockedStatusNote.textContent = `Редактирование запрещено в статусах (${selectedLockedStatuses.size}): ${[...selectedLockedStatuses].join(", ")}.`;
      }
    }
    const presetId = getRepairsPresetId();
    for (const btn of repairsPresetButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.repairsPreset === presetId));
    }
    if (repairsCustomBadge) {
      repairsCustomBadge.hidden = presetId !== "custom";
    }
  }

  function renderLockedStatuses() {
    if (!lockedStatusChoices) return;
    const basePool = statuses.length ? statuses : defaultLockedOrderStatuses;
    const available = [...new Set([...basePool, ...selectedLockedStatuses])]
      .filter((s) => !/^(?:заверш[её]н|отмен[её]н)/iu.test(s.trim()))
      .sort(nameOrder.compare);
    lockedStatusChoices.replaceChildren(...available.map((status) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.lockedOrderStatus = status;
      input.checked = selectedLockedStatuses.has(status);
      input.disabled = saving;
      input.addEventListener("change", () => {
        if (input.checked) selectedLockedStatuses.add(status);
        else selectedLockedStatuses.delete(status);
        syncOrderRestrictionsControls();
        syncRepairsBadge();
      });
      label.append(input, document.createTextNode(status));
      return label;
    }));
    syncOrderRestrictionsControls();
  }

  function formatOrderRestrictionsSummary(raw) {
    if (!raw || typeof raw !== "object" || !raw.canEditOrders) return "";
    const flags = [];
    if (raw.forbidGoodsPriceEdit !== false) flags.push("без изм. цен товаров");
    if (raw.forbidUnpost !== false) flags.push("без отмены пров.");
    if (raw.forbidDeletionMark !== false) flags.push("без удаления");
    if (raw.forbidEditCompletedOrders !== false) flags.push("завершённые закр.");
    if (Array.isArray(raw.lockedStatuses) && raw.lockedStatuses.length > 0) {
      flags.push(`закр. статусов: ${raw.lockedStatuses.length}`);
    }
    return flags.length ? `Работа с заказами (${flags.join(", ")})` : "Работа с заказами (полная)";
  }

  function syncRepairsBadge() {
    if (!repairsBadge) return;
    const directOrders = Boolean(orderCanEditOrders?.checked);
    if (directOrders) {
      const preset = getRepairsPresetId();
      repairsBadge.textContent = preset === "store_employee"
        ? "Магазин (1С)"
        : preset === "extended_orders"
          ? "Полные заказы"
          : "Заказы (огр.)";
      repairsBadge.dataset.tone = "accent";
      return;
    }
    const hiddenGoodsCols = goodsColumnInputs.some(({ input }) => input && !input.checked);
    const customHeaderFields = headerFieldInputs.some(({ input, defaultValue }) => input && input.checked !== defaultValue);
    const count = [
      showAllOpenRepairs.checked,
      Boolean(canViewArchive?.checked),
      Boolean(canViewCustomerHistory?.checked),
      canChangeRepairStatus.checked,
      canAddOrderDrafts.checked,
      showStatus.checked,
      showAssignee.checked,
      hideArticle.checked,
      hideBrand.checked,
      hiddenGoodsCols,
      customHeaderFields,
      selectedStatuses.size > 0,
    ].filter(Boolean).length;
    repairsBadge.textContent = count > 0 ? `${count} настр.` : "Просмотр";
    repairsBadge.dataset.tone = count > 0 ? "neutral" : "muted";
  }

  function syncAllowedStatusControls() {
    const enabled = canChangeRepairStatus.checked;
    if (allowedStatusBox) allowedStatusBox.hidden = !enabled;
    allowedStatusBox?.classList.toggle("is-disabled", !enabled);
    if (allowedStatusAll) allowedStatusAll.disabled = !enabled || saving;
    if (allowedStatusNone) allowedStatusNone.disabled = !enabled || saving;
    if (allowedStatusChoices) {
      for (const input of allowedStatusChoices.querySelectorAll("input[type=checkbox]")) {
        input.disabled = !enabled || saving;
      }
    }
    if (allowedStatusNote) {
      if (!enabled) {
        allowedStatusNote.textContent = "Включите «Менять статус заказ-наряда», чтобы выбрать доступные статусы из 1С.";
      } else if (statusMessage) {
        allowedStatusNote.textContent = statusMessage;
      } else if (selectedAllowedStatusTargets.size === 0) {
        allowedStatusNote.textContent = "Выберите хотя бы один статус из справочника 1С.";
      } else {
        allowedStatusNote.textContent = `Выбрано статусов для установки: ${selectedAllowedStatusTargets.size}.`;
      }
    }
  }

  function renderAllowedStatusTargets() {
    if (!allowedStatusChoices) return;
    const available = [...new Set([...statuses, ...selectedAllowedStatusTargets])].sort(nameOrder.compare);
    allowedStatusChoices.replaceChildren(...available.map((status) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.allowedStatusTarget = status;
      input.checked = selectedAllowedStatusTargets.has(status);
      input.disabled = !canChangeRepairStatus.checked || saving;
      input.addEventListener("change", () => {
        if (input.checked) selectedAllowedStatusTargets.add(status);
        else selectedAllowedStatusTargets.delete(status);
        syncAllowedStatusControls();
        syncRepairsBadge();
      });
      label.append(input, document.createTextNode(status));
      return label;
    }));
    syncAllowedStatusControls();
  }

  function readPositionPermissions() {
    return positionPermInputs.filter((input) => input.checked).map((input) => input.value);
  }

  function applyPositionPermissions(list) {
    const allowed = new Set(Array.isArray(list) ? list : []);
    for (const input of positionPermInputs) {
      input.checked = allowed.has(input.value);
    }
  }

  function resolveStoredPositionPermissions(item) {
    if (!item) return [];
    if (Array.isArray(item.permissions)) return item.permissions;
    const assigned = users.filter((u) => !u.isAdmin && u.positionId === item.id);
    const union = new Set();
    for (const u of assigned) {
      if (Array.isArray(u.permissions)) {
        for (const perm of u.permissions) union.add(perm);
      }
    }
    return Object.keys(POSITION_PERMISSION_LABELS).filter((perm) => union.has(perm));
  }

  function getPositionById(positionId) {
    return positions.find((item) => item.id === positionId) ?? null;
  }

  function formatPositionPermissionsText(positionId) {
    const pos = getPositionById(positionId);
    if (!pos) return "";
    const perms = resolveStoredPositionPermissions(pos);
    const labels = perms.map((perm) => POSITION_PERMISSION_LABELS[perm] ?? perm);
    if (pos.dailyReportsSettings?.canView && !labels.includes("Ежедневные отчёты")) {
      labels.push("Ежедневные отчёты");
    }
    if (pos.employeesSettings?.canView && !labels.includes("Сотрудники") && !perms.includes("personnel")) {
      labels.push("Сотрудники");
    }
    return labels.join(", ");
  }

  const defaultSectionsNote = "Показаны настройки только для отмеченных выше разделов.";

  function getEnabledSettingsTabs(selectedPerms) {
    const visibleSections = new Set();
    if (selectedPerms.has("markup")) visibleSections.add("pricing");
    if (selectedPerms.has("repairs")) visibleSections.add("repairs");
    if (selectedPerms.has("money")) visibleSections.add("money");
    if (dailyReportsCanView?.checked) visibleSections.add("dailyReports");
    if (employeesCanView?.checked) visibleSections.add("employees");
    return visibleSections;
  }

  function selectSection(sectionId, focusTab = false) {
    activeSection = sectionId;
    for (const tab of sectionTabs) {
      const selected = !tab.hidden && tab.dataset.positionSection === sectionId;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) tab.focus();
    }
    for (const panel of sectionPanels) {
      panel.hidden = !sectionId || panel.dataset.positionPanel !== sectionId;
    }
  }

  function syncVisibleSections() {
    const selectedPerms = new Set(readPositionPermissions());
    const shown = getEnabledSettingsTabs(selectedPerms);

    for (const tab of sectionTabs) {
      tab.hidden = !shown.has(tab.dataset.positionSection);
    }

    if (nav) nav.hidden = shown.size === 0;
    workspace?.classList.toggle("is-no-tabs", shown.size === 0);
    if (sectionsNote) sectionsNote.textContent = defaultSectionsNote;

    if (shown.size === 0) {
      if (noSectionsText) {
        noSectionsText.textContent = selectedPerms.size === 0
          ? "Отметьте нужные разделы выше, чтобы открыть доступ и настроить права должности."
          : "Для выбранных разделов дополнительные настройки не требуются — доступ определяется отметками выше.";
      }
      if (noSectionsBox) noSectionsBox.hidden = false;
      selectSection("");
    } else {
      if (noSectionsBox) noSectionsBox.hidden = true;
      const target = shown.has(activeSection) ? activeSection : [...shown][0];
      selectSection(target);
    }
  }

  function showDirectory(focusId) {
    editing = undefined;
    heading.textContent = "Должности";
    if (subtitle) subtitle.textContent = "Функционал и ограничения сотрудников по каждому разделу";
    directory.hidden = false;
    form.hidden = true;
    const previous = [...list.querySelectorAll("button")].find((button) => button.dataset.positionId === focusId);
    (previous ?? add).focus();
  }

  function showEditor(item) {
    editing = item;
    setFeedback();
    heading.textContent = item ? "Настройки должности" : "Новая должность";
    if (subtitle) {
      subtitle.textContent = item
        ? `Настройте доступный функционал по разделам для должности «${item.name}»`
        : "Выберите возможности должности в каждом разделе";
    }
    directory.hidden = true;
    form.hidden = false;
    name.value = item?.name ?? "";
    applyPositionPermissions(item ? resolveStoredPositionPermissions(item) : []);
    applyPricingForm(item?.pricingSettings ?? DEFAULT_PRICING_SETTINGS);
    applyMoneyForm(item?.moneySettings);
    applyDailyReportsForm(item?.dailyReportsSettings);
    applyEmployeesForm(item?.employeesSettings);
    hideArticle.checked = item?.hideArticle ?? false;
    hideBrand.checked = item?.hideBrand ?? false;
    showAllOpenRepairs.checked = item?.showAllOpenRepairs ?? false;
    if (canViewArchive) {
      canViewArchive.checked = item ? item.repairSettings?.canViewArchive !== false : false;
    }
    if (canViewCustomerHistory) {
      canViewCustomerHistory.checked = item?.repairSettings?.canViewCustomerHistory === true;
    }
    canChangeRepairStatus.checked = item?.canChangeRepairStatus ?? false;
    canAddOrderDrafts.checked = item?.canAddOrderDrafts ?? false;
    applyDraftFieldsForm(item?.repairSettings?.draftFields ?? defaultDraftFields);
    applyGoodsColumnsForm(item?.repairSettings?.goodsColumns);
    applyHeaderFieldsForm(item?.repairSettings?.headerFields);
    applyOrderRestrictionsForm(item?.repairSettings?.orderRestrictions ?? defaultOrderRestrictions);
    showStatus.checked = item?.repairSettings?.showStatus ?? showAllOpenRepairs.checked;
    showAssignee.checked = item?.repairSettings?.showAssignee ?? showAllOpenRepairs.checked;
    selectedStatuses = new Set(item?.repairSettings?.statuses);
    selectedAllowedStatusTargets = Array.isArray(item?.repairSettings?.allowedStatusTargets)
      ? new Set(item.repairSettings.allowedStatusTargets)
      : item?.canChangeRepairStatus
        ? new Set(defaultRepairStatusTargets)
        : new Set();
    renderStatuses();
    renderAllowedStatusTargets();
    syncRepairsBadge();
    activeSection = "pricing";
    syncVisibleSections();
    remove.hidden = !item;
    name.focus();
  }

  function renderStatuses() {
    statusNote.textContent = statusMessage || "Снимите все отметки, чтобы показать все незавершённые наряды.";
    statusChoices.replaceChildren(...[...new Set([...statuses, ...selectedStatuses])].sort(nameOrder.compare).map((status) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = selectedStatuses.has(status);
      input.addEventListener("change", () => {
        if (input.checked) selectedStatuses.add(status);
        else selectedStatuses.delete(status);
        syncRepairsBadge();
      });
      label.append(input, document.createTextNode(status));
      return label;
    }));
  }

  async function loadStatuses() {
    statusRequest?.abort();
    const request = new AbortController();
    statusRequest = request;
    statusMessage = "Загружаем статусы из 1С…";
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
      const response = await fetch("/api/repairs/statuses", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Status directory unavailable");
      const payload = await response.json();
      if (!Array.isArray(payload.statuses) || payload.statuses.some((status) => typeof status !== "string")) throw new Error("Invalid directory");
      if (statusRequest !== request) return;
      statuses = payload.statuses;
      statusMessage = statuses.length ? "" : "1С ещё не передала список статусов.";
    } catch {
      if (statusRequest !== request || request.signal.aborted) return;
      statusMessage = "Не удалось загрузить статусы. Откройте «Должности» повторно.";
    }
    if (!form.hidden) {
      renderStatuses();
      renderAllowedStatusTargets();
      renderLockedStatuses();
    }
  }

  function renderPositionsList() {
    empty.hidden = positions.length > 0;
    list.replaceChildren(...positions.map((item) => {
      const row = document.createElement("li");
      row.className = "user-positions-list__item";
      const info = document.createElement("div");
      info.className = "user-positions-list__info";
      const title = document.createElement("strong");
      title.className = "user-positions-list__name";
      title.textContent = item.name;

      const sections = document.createElement("div");
      sections.className = "user-positions-list__sections";
      const posPerms = resolveStoredPositionPermissions(item);
      const permSet = new Set(posPerms);
      const showPricingChip = permSet.has("markup");
      const showRepairsChip = permSet.has("repairs");
      const showMoneyChip = permSet.has("money");
      const showDailyReportsChip = Boolean(item.dailyReportsSettings?.canView);
      const showEmployeesChip = Boolean(item.employeesSettings?.canView);

      const permsLine = document.createElement("span");
      permsLine.className = `user-positions-chip user-positions-chip--sections${posPerms.length ? "" : " is-empty"}`;
      const permsLabels = posPerms.map((p) => POSITION_PERMISSION_LABELS[p] ?? p);
      permsLine.textContent = permsLabels.length
        ? `Разделы: ${permsLabels.join(", ")}`
        : "Разделы: не выбраны";
      sections.append(permsLine);

      if (showPricingChip) {
        const pricingNormalized = normalizePricingSettings(item.pricingSettings);
        const pricingLine = document.createElement("span");
        pricingLine.className = `user-positions-chip user-positions-chip--pricing${pricingNormalized.canOrder ? " is-can-order" : !pricingNormalized.canUseCart ? " is-search-only" : ""}`;
        pricingLine.textContent = `Проценка: ${formatPricingSummary(pricingNormalized)}`;
        sections.append(pricingLine);
      }

      if (showRepairsChip) {
        const allowedStatusCount = Array.isArray(item.repairSettings?.allowedStatusTargets)
          ? item.repairSettings.allowedStatusTargets.length
          : null;
        const hiddenColsSummary = formatGoodsColumnsSummary(item.repairSettings?.goodsColumns);
        const hiddenHeaderSummary = formatHeaderFieldsSummary(item.repairSettings?.headerFields);
        const orderRestrictionsSummary = formatOrderRestrictionsSummary(item.repairSettings?.orderRestrictions);
        const repairsText = [
          orderRestrictionsSummary,
          item.showAllOpenRepairs && "Все ответственные",
          item.canChangeRepairStatus && (allowedStatusCount !== null ? `Смена статуса (${allowedStatusCount})` : "Смена статуса"),
          item.canAddOrderDrafts && formatDraftFieldsSummary(item.repairSettings?.draftFields),
          item.repairSettings?.statuses.length && item.repairSettings.statuses.join(", "),
          item.hideArticle && "Артикул скрыт",
          item.hideBrand && "Бренд скрыт",
          item.repairSettings?.canViewArchive === true && "Архив",
          item.repairSettings?.canViewArchive === false && "Архив скрыт",
          item.repairSettings?.canViewCustomerHistory === true && "История покупателя",
          hiddenHeaderSummary,
          hiddenColsSummary,
        ].filter(Boolean).join(" · ") || "Все поля видны";
        const repairsLine = document.createElement("span");
        repairsLine.className = "user-positions-chip user-positions-chip--repairs panel__meta";
        repairsLine.textContent = `Заказ-наряды: ${repairsText}`;
        sections.append(repairsLine);
      }

      if (showMoneyChip) {
        const moneyLine = document.createElement("span");
        moneyLine.className = "user-positions-chip user-positions-chip--repairs panel__meta";
        moneyLine.textContent = `Деньги: ${formatMoneySummary(item.moneySettings)}`;
        sections.append(moneyLine);
      }

      if (showDailyReportsChip) {
        const drLine = document.createElement("span");
        drLine.className = "user-positions-chip user-positions-chip--repairs panel__meta";
        drLine.textContent = `Ежедневные отчёты: ${formatDailyReportsSummary(item.dailyReportsSettings)}`;
        sections.append(drLine);
      }

      if (showEmployeesChip) {
        const empLine = document.createElement("span");
        empLine.className = "user-positions-chip user-positions-chip--repairs panel__meta";
        empLine.textContent = `Сотрудники: ${formatEmployeesSummary(item.employeesSettings)}`;
        sections.append(empLine);
      }

      if (!showPricingChip && !showRepairsChip && !showMoneyChip && !showDailyReportsChip && !showEmployeesChip && posPerms.length === 0) {
        permsLine.textContent = "Разделы не выбраны (нет доступа)";
      }

      info.append(title, sections);

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "btn btn-light";
      edit.textContent = "Изменить";
      edit.dataset.positionId = item.id;
      edit.setAttribute("aria-label", `Изменить должность ${item.name}`);
      edit.addEventListener("click", () => showEditor(item));
      row.append(info, edit);
      return row;
    }));
  }

  function setPositions(items) {
    positions = [...items].sort((a, b) => nameOrder.compare(a.name, b.name));
    for (const select of document.querySelectorAll("[data-user-position]")) fillSelect(select);
    for (const summary of document.querySelectorAll("[data-user-position-summary]")) {
      updateSummary(summary, summary.dataset.userPositionSummary);
    }
    renderPositionsList();
  }

  function setUsers(items) {
    users = Array.isArray(items) ? items : [];
    renderPositionsList();
    if (!form.hidden && editing) {
      syncVisibleSections();
    }
  }

  async function savePosition(method, payload) {
    if (saving) return;
    saving = true;
    const buttons = [close, ...form.querySelectorAll("button")];
    buttons.forEach((button) => { button.disabled = true; });
    setFeedback();
    try {
      const response = await fetch(positionsUrl, {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(await messageFor(response, "Не удалось сохранить должность."));
      if (method === "DELETE") {
        setPositions(positions.filter((item) => item.id !== payload.id));
        showDirectory();
        setFeedback("Должность удалена.", true);
        onPositionsChanged?.(positions);
      } else {
        const { position } = await response.json();
        if (typeof position?.id !== "string") throw new Error("Сервер не подтвердил сохранение должности.");
        setPositions([...positions.filter((item) => item.id !== position.id), position]);
        showDirectory(position.id);
        setFeedback("Должность сохранена.", true);
        onPositionsChanged?.(positions);
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Не удалось сохранить должность.");
    } finally {
      saving = false;
      buttons.forEach((button) => { button.disabled = false; });
      if (!form.hidden) {
        syncPricingControls();
        syncAllowedStatusControls();
        syncDraftFieldControls();
        syncGoodsColumnsControls();
        syncHeaderFieldsControls();
        syncOrderRestrictionsControls();
        syncDailyReportsControls();
        syncEmployeesControls();
      }
    }
  }

  for (const input of positionPermInputs) {
    input.addEventListener("change", () => {
      const permToTab = { markup: "pricing", repairs: "repairs", money: "money" };
      const targetTab = permToTab[input.value];
      if (input.checked && targetTab) {
        activeSection = targetTab;
      }
      syncVisibleSections();
    });
  }

  positionDailyReportsInput?.addEventListener("change", () => {
    if (dailyReportsCanView) {
      dailyReportsCanView.checked = positionDailyReportsInput.checked;
    }
    syncDailyReportsControls();
    if (positionDailyReportsInput.checked) {
      activeSection = "dailyReports";
    }
    syncVisibleSections();
  });

  positionEmployeesInput?.addEventListener("change", () => {
    if (employeesCanView) {
      employeesCanView.checked = positionEmployeesInput.checked;
    }
    if (
      positionEmployeesInput.checked
      && employeesCanIssuePayoutReceipt
      && employeesCanPrintWorkSheet
      && !employeesCanIssuePayoutReceipt.checked
      && !employeesCanPrintWorkSheet.checked
    ) {
      employeesCanIssuePayoutReceipt.checked = true;
      employeesCanPrintWorkSheet.checked = true;
    }
    syncEmployeesControls();
    if (positionEmployeesInput.checked) {
      activeSection = "employees";
    }
    syncVisibleSections();
  });

  for (const tab of sectionTabs) {
    tab.addEventListener("click", () => selectSection(tab.dataset.positionSection));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const visibleTabs = sectionTabs.filter((t) => !t.hidden);
      if (visibleTabs.length < 2) return;
      event.preventDefault();
      const current = visibleTabs.indexOf(tab);
      const next = event.key === "Home"
        ? 0
        : event.key === "End"
          ? visibleTabs.length - 1
          : (current + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1) + visibleTabs.length) % visibleTabs.length;
      selectSection(visibleTabs[next].dataset.positionSection, true);
    });
  }

  for (const button of pricingPresetButtons) {
    button.addEventListener("click", () => {
      const preset = PRICING_PRESETS[button.dataset.pricingPreset];
      if (preset) applyPricingForm(preset);
    });
  }

  for (const input of [
    pricingCanUseCart,
    pricingCanOrder,
    pricingCanViewOrderHistory,
    pricingCanViewOrderNotifications,
    pricingCanUseSearchHistory,
    pricingCanUseGarage,
  ]) {
    input?.addEventListener("change", syncPricingControls);
  }

  canChangeRepairStatus?.addEventListener("change", () => {
    if (canChangeRepairStatus.checked && selectedAllowedStatusTargets.size === 0) {
      const defaultsPresent = defaultRepairStatusTargets.filter((status) => !statuses.length || statuses.includes(status));
      for (const status of defaultsPresent.length ? defaultsPresent : statuses) {
        selectedAllowedStatusTargets.add(status);
      }
      renderAllowedStatusTargets();
    } else {
      syncAllowedStatusControls();
    }
    syncRepairsBadge();
  });

  allowedStatusAll?.addEventListener("click", () => {
    if (!canChangeRepairStatus.checked || saving) return;
    for (const status of [...statuses, ...selectedAllowedStatusTargets]) selectedAllowedStatusTargets.add(status);
    renderAllowedStatusTargets();
    syncRepairsBadge();
  });

  allowedStatusNone?.addEventListener("click", () => {
    if (!canChangeRepairStatus.checked || saving) return;
    selectedAllowedStatusTargets.clear();
    renderAllowedStatusTargets();
    syncRepairsBadge();
  });

  canAddOrderDrafts?.addEventListener("change", () => {
    syncDraftFieldControls();
    syncOrderRestrictionsControls();
    syncRepairsBadge();
  });

  for (const button of repairsPresetButtons) {
    button.addEventListener("click", () => {
      if (saving) return;
      const preset = button.dataset.repairsPreset;
      if (preset === "mechanic_view") {
        showAllOpenRepairs.checked = false;
        if (canViewArchive) canViewArchive.checked = false;
        if (canViewCustomerHistory) canViewCustomerHistory.checked = false;
        canChangeRepairStatus.checked = false;
        canAddOrderDrafts.checked = false;
        showStatus.checked = false;
        showAssignee.checked = false;
        syncAllowedStatusControls();
        syncDraftFieldControls();
        applyOrderRestrictionsForm({ ...defaultOrderRestrictions, canEditOrders: false });
      } else if (preset === "mechanic_drafts") {
        canAddOrderDrafts.checked = true;
        syncDraftFieldControls();
        applyOrderRestrictionsForm({ ...defaultOrderRestrictions, canEditOrders: false });
      } else if (preset === "store_employee") {
        showAllOpenRepairs.checked = true;
        if (canViewArchive) canViewArchive.checked = true;
        showStatus.checked = true;
        showAssignee.checked = true;
        canChangeRepairStatus.checked = true;
        if (selectedAllowedStatusTargets.size === 0) {
          for (const s of ["В работе", "Готов к проверке", "Завершен успешно"]) selectedAllowedStatusTargets.add(s);
          renderAllowedStatusTargets();
        } else {
          syncAllowedStatusControls();
        }
        canAddOrderDrafts.checked = false;
        syncDraftFieldControls();
        applyOrderRestrictionsForm({
          ...defaultOrderRestrictions,
          canEditOrders: true,
          lockedStatuses: [...defaultLockedOrderStatuses],
        });
      } else if (preset === "extended_orders") {
        showAllOpenRepairs.checked = true;
        if (canViewArchive) canViewArchive.checked = true;
        showStatus.checked = true;
        showAssignee.checked = true;
        canChangeRepairStatus.checked = true;
        if (selectedAllowedStatusTargets.size === 0) {
          for (const s of [...defaultRepairStatusTargets, "Завершен успешно", "Отменен"]) selectedAllowedStatusTargets.add(s);
          renderAllowedStatusTargets();
        } else {
          syncAllowedStatusControls();
        }
        canAddOrderDrafts.checked = false;
        syncDraftFieldControls();
        applyOrderRestrictionsForm({
          canEditOrders: true,
          canCreatePayments: true,
          canEditOrderHeader: true,
          forbidGoodsPriceEdit: false,
          allowWorkPriceEdit: true,
          allowTemporaryGoodsPriceEdit: true,
          allowManualDiscounts: true,
          forbidUnpost: false,
          forbidDeletionMark: false,
          forbidEditCreatedPayments: false,
          forbidEditCompletedOrders: true,
          lockedStatuses: [],
          enforce1CStatusFlow: false,
          enforceCustomerRestrictions: true,
        });
      }
      syncRepairsBadge();
    });
  }

  for (const input of [
    orderCanEditOrders,
    orderCanCreatePayments,
    orderCanEditHeader,
    orderForbidGoodsPriceEdit,
    orderAllowWorkPriceEdit,
    orderAllowTemporaryGoodsPriceEdit,
    orderAllowManualDiscounts,
    orderForbidUnpost,
    orderForbidDeletionMark,
    orderForbidEditCreatedPayments,
    orderForbidEditCompletedOrders,
    orderEnforce1CStatusFlow,
    orderEnforceCustomerRestrictions,
  ]) {
    input?.addEventListener("change", () => {
      syncOrderRestrictionsControls();
      syncRepairsBadge();
    });
  }

  lockedStatusDefaultsBtn?.addEventListener("click", () => {
    if (saving) return;
    selectedLockedStatuses = new Set(defaultLockedOrderStatuses);
    renderLockedStatuses();
    syncRepairsBadge();
  });

  lockedStatusNoneBtn?.addEventListener("click", () => {
    if (saving) return;
    selectedLockedStatuses.clear();
    renderLockedStatuses();
    syncRepairsBadge();
  });

  for (const input of [showAllOpenRepairs, canViewArchive, canViewCustomerHistory, showStatus, showAssignee, hideArticle, hideBrand]) {
    input?.addEventListener("change", syncRepairsBadge);
  }

  for (const input of [moneyCanUnpost, moneyCanDeletionMark]) {
    input?.addEventListener("change", syncMoneyBadge);
  }

  for (const input of [dailyReportsCanView, dailyReportsCanCreateEdit, dailyReportsCanUnpost, dailyReportsCanDeletionMark]) {
    input?.addEventListener("change", () => {
      syncDailyReportsControls();
      if (input === dailyReportsCanView) syncVisibleSections();
    });
  }

  for (const input of [employeesCanView, employeesCanIssuePayoutReceipt, employeesCanPrintWorkSheet]) {
    input?.addEventListener("change", () => {
      syncEmployeesControls();
      if (input === employeesCanView) syncVisibleSections();
    });
  }

  for (const { input } of goodsColumnInputs) {
    input?.addEventListener("change", () => {
      syncGoodsColumnsControls();
      syncRepairsBadge();
    });
  }

  goodsColumnsAll?.addEventListener("click", () => {
    if (saving) return;
    for (const { input } of goodsColumnInputs) {
      if (input) input.checked = true;
    }
    syncGoodsColumnsControls();
    syncRepairsBadge();
  });

  goodsColumnsNone?.addEventListener("click", () => {
    if (saving) return;
    for (const { input } of goodsColumnInputs) {
      if (input) input.checked = false;
    }
    syncGoodsColumnsControls();
    syncRepairsBadge();
  });

  for (const { input } of headerFieldInputs) {
    input?.addEventListener("change", () => {
      syncHeaderFieldsControls();
      syncRepairsBadge();
    });
  }

  headerFieldsAll?.addEventListener("click", () => {
    if (saving) return;
    for (const { input } of headerFieldInputs) {
      if (input) input.checked = true;
    }
    syncHeaderFieldsControls();
    syncRepairsBadge();
  });

  headerFieldsNone?.addEventListener("click", () => {
    if (saving) return;
    for (const { input } of headerFieldInputs) {
      if (input) input.checked = false;
    }
    syncHeaderFieldsControls();
    syncRepairsBadge();
  });

  open.addEventListener("click", () => {
    setFeedback();
    dialog.showModal();
    showDirectory();
    void loadStatuses();
  });
  close.addEventListener("click", () => { if (!saving) dialog.close(); });
  dialog.addEventListener("cancel", (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") event.stopPropagation();
  });
  dialog.addEventListener("close", () => { statusRequest?.abort(); open.focus({ preventScroll: true }); });
  add.addEventListener("click", () => showEditor());
  back.addEventListener("click", () => { setFeedback(); showDirectory(editing?.id); });
  remove.addEventListener("click", () => {
    if (editing && window.confirm(`Удалить должность «${editing.name}»?`)) void savePosition("DELETE", { id: editing.id });
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void savePosition(editing ? "PATCH" : "POST", {
      id: editing?.id,
      name: name.value,
      permissions: readPositionPermissions(),
      hideArticle: hideArticle.checked,
      hideBrand: hideBrand.checked,
      showAllOpenRepairs: showAllOpenRepairs.checked,
      canChangeRepairStatus: canChangeRepairStatus.checked,
      canAddOrderDrafts: canAddOrderDrafts.checked,
      repairSettings: {
        statuses: [...selectedStatuses],
        showStatus: showStatus.checked,
        showAssignee: showAssignee.checked,
        canViewArchive: Boolean(canViewArchive?.checked),
        canViewCustomerHistory: Boolean(canViewCustomerHistory?.checked),
        allowedStatusTargets: canChangeRepairStatus.checked ? [...selectedAllowedStatusTargets] : [],
        draftFields: canAddOrderDrafts.checked ? readDraftFieldsForm() : defaultDraftFields,
        goodsColumns: readGoodsColumnsForm(),
        headerFields: readHeaderFieldsForm(),
        orderRestrictions: readOrderRestrictionsForm(),
      },
      pricingSettings: readPricingForm(),
      moneySettings: readMoneyForm(),
      dailyReportsSettings: readDailyReportsForm(),
      employeesSettings: readEmployeesForm(),
    });
  });

  return { setPositions, setUsers, fillSelect, updateSummary, getPositionById, formatPositionPermissionsText };
}
