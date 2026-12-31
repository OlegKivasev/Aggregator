// ============================================================================
// Desktop PC 1C UI Kit Journal for "Заказ-наряды" (merged Work Orders +
// Customer Orders) and "Архив".
// Built strictly on unified onec-ui-kit.js + documents.css (.dg-*).
// Mobile & tablet keep the compact layout in repairs-ui.js untouched.
// ============================================================================

import {
  money,
  formatLedgerDate,
  formatShortDate,
  localDay,
  monthStartDay,
  node,
  ICONS,
  postedStatusIcon,
  paymentStatusIcon,
  receiptStatusIcon,
  copyText,
  dgConfirmDialog,
  createContextMenu,
  createListNavCluster,
  createDataGridTable,
  openColumnOrderDialog,
  compareGridValues,
  createMoreMenuButton,
  createToolbarSearch,
  createCollapsibleFilterRail,
  createTableActionButton,
  createUiKitSelect,
  attachPcListKeyboardNav,
  applyPcRowSelectionClick,
  loadVehicleSynonymsIndex,
  matchesVehicleSynonymQuery,
} from "./onec-ui-kit.js?v=dg-kit-29";
import { startCashReceiptFromOrder, startBankReceiptFromOrder } from "./payment-documents-ui.js?v=pay-8";
import { splitRepairVehicleName } from "./repair-vehicle-presentation.js";

const ACTIVE_COL_PREFS_PREFIX = "autoservice.repairsActiveCols.v1";
const ARCHIVE_COL_PREFS_PREFIX = "autoservice.repairsArchiveCols.v2";

const ORDER_SIGNALS = new Map([
  ["готов к проверке", "review"],
  ["готов к отправке", "send"],
  ["обратить внимание", "attention"],
]);

const ACTIVE_DEFAULT_COLS = [
  { key: "posted", label: "Проведение", iconHeader: "doc", width: 30, align: "center", resizable: false, sortable: true, locked: true },
  { key: "payment", label: "Оплата", iconHeader: "money", width: 34, align: "center", resizable: false, sortable: true, locked: true },
  { key: "readiness", label: "Готовность товаров", iconHeader: "receipt", width: 34, align: "center", resizable: false, sortable: true, locked: true },
  { key: "date", label: "Дата", width: 84, sortable: true, defaultSortDir: "desc", locked: true },
  { key: "number", label: "Номер", width: 100, sortable: true, locked: true },
  { key: "status", label: "Состояние", width: 136, sortable: true },
  { key: "buyer", label: "Покупатель", minWidth: 210, sortable: true, locked: true },
  { key: "contract", label: "Договор", width: 175, sortable: true },
  { key: "total", label: "Сумма", width: 98, align: "right", sortable: true },
  { key: "paid", label: "Долг / Оплата", width: 102, align: "right", sortable: true },
  { key: "discount", label: "Скидка, %", width: 78, align: "right", sortable: true },
  { key: "responsible", label: "Ответственный", width: 155, sortable: true },
];

const ARCHIVE_DEFAULT_COLS = [
  { key: "posted", label: "Статус", iconHeader: "doc", width: 30, align: "center", resizable: false, locked: true },
  { key: "payment", label: "Оплата", iconHeader: "money", width: 34, align: "center", resizable: false, sortable: true, locked: true },
  { key: "date", label: "Дата", width: 88, sortable: true, defaultSortDir: "desc", locked: true },
  { key: "number", label: "Номер", width: 104, sortable: true, locked: true },
  { key: "docType", label: "Вид", width: 74, sortable: true },
  { key: "status", label: "Состояние", width: 110, sortable: true },
  { key: "buyer", label: "Покупатель / Автомобиль", minWidth: 240, sortable: true, locked: true },
  { key: "contract", label: "Договор", width: 185, sortable: true },
  { key: "total", label: "Сумма", width: 108, align: "right", sortable: true },
  { key: "paid", label: "Долг / Оплата", width: 102, align: "right", sortable: true },
];

function userStorageSuffix() {
  return window.aggregatorAuthState?.user?.id || "default";
}

function loadColPrefs(prefix, defaultCols) {
  try {
    const raw = JSON.parse(localStorage.getItem(`${prefix}.${userStorageSuffix()}`) || "null");
    if (raw && Array.isArray(raw.order)) {
      const valid = new Set(defaultCols.map((c) => c.key));
      const order = raw.order.filter((k) => valid.has(k));
      for (const c of defaultCols) {
        if (!order.includes(c.key)) order.push(c.key);
      }
      const hidden = Array.isArray(raw.hidden)
        ? raw.hidden.filter((k) => valid.has(k) && !defaultCols.find((c) => c.key === k)?.locked)
        : [];
      return { order, hidden };
    }
  } catch { /* ignore */ }
  return { order: defaultCols.map((c) => c.key), hidden: [] };
}

function saveColPrefs(prefix, prefs) {
  try {
    localStorage.setItem(`${prefix}.${userStorageSuffix()}`, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

function formatShortNumber(fullNumber) {
  const s = String(fullNumber || "").trim();
  const match = s.match(/[\d\s]+$/);
  if (!match) return s;
  return match[0].replace(/\s/g, "").replace(/^0+(?=\d)/, "") || s;
}

function formatDiscountPct(val) {
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) return "";
  const rounded = Math.round(val * 100) / 100;
  if (rounded === Math.round(rounded)) return `${Math.round(rounded)}%`;
  if (Math.round(rounded * 10) / 10 === rounded) return `${rounded.toFixed(1).replace(".", ",")}%`;
  return `${rounded.toFixed(2).replace(".", ",")}%`;
}

function readinessToneOf(readiness) {
  if (!readiness) return "unknown";
  if (readiness.totalPositions === 0) return "empty";
  return readiness.availablePositions === readiness.totalPositions ? "ready" : "waiting";
}

function readinessToReceiptIcon(item) {
  if (item._docKind === "customerOrder") {
    const icon = receiptStatusIcon("empty");
    icon.title = "Заказ покупателя";
    icon.setAttribute("aria-label", "Заказ покупателя");
    return icon;
  }
  const r = item.goodsReadiness;
  const tone = readinessToneOf(r);
  const status = tone === "ready" ? "full" : tone === "waiting" ? "partial" : "empty";
  const icon = receiptStatusIcon(status);
  let tip = "Наличие не проверено";
  if (r) {
    tip = r.totalPositions === 0
      ? "Нет товаров в заказе"
      : r.availablePositions === r.totalPositions
        ? `Все товары в наличии (${r.availablePositions} из ${r.totalPositions})`
        : `Есть товары к получению (в наличии ${r.availablePositions} из ${r.totalPositions})`;
  }
  if (item.urgentReturnDays !== undefined) {
    icon.classList.add("has-urgent-return");
    tip += ` · Срочный возврат: ${item.urgentReturnDays} дн.`;
  }
  icon.title = tip;
  icon.setAttribute("aria-label", tip);
  return icon;
}

function effectivePaymentStatusOf(item) {
  if (!item) return "unknown";
  if ((item.paymentStatus === "paid" || item.paymentStatus === "overpaid")
    && typeof item.paidAmount === "number" && typeof item.total === "number"
    && item.paidAmount > item.total + 0.005) {
    return "overpaid";
  }
  return item.paymentStatus || "unknown";
}

function paymentTooltipOf(item) {
  const s = effectivePaymentStatusOf(item);
  const base = s === "overpaid"
    ? "Переплата"
    : s === "paid"
      ? "Оплачен"
      : s === "partially_paid"
        ? "Частично оплачен"
        : s === "payment_required"
          ? "Не оплачен"
          : s === "cancelled"
            ? "Отменён"
            : "Оплата не проверена";
  if (s === "overpaid") {
    const over = Math.round((item.paidAmount - item.total) * 100) / 100;
    return `${base}: ${money.format(over)} (оплачено ${money.format(item.paidAmount)} из ${money.format(item.total)})`;
  }
  if (s === "paid") return base;
  if (item.paymentOptions) {
    let tip = `${base} · Картой: ${money.format(item.paymentOptions.cardAmountDue)}`;
    if (item.paymentOptions.cashAmountDue != null) {
      tip += ` · Наличка: ${money.format(item.paymentOptions.cashAmountDue)}`;
      if (item.paymentOptions.cashDiscountPercent != null) {
        tip += ` (скидка ${Math.round(item.paymentOptions.cashDiscountPercent)}%)`;
      }
    }
    return tip;
  }
  if (typeof item.amountDue === "number" && item.amountDue > 0) {
    return `${base} · Осталось: ${money.format(item.amountDue)}`;
  }
  return base;
}

/** Normalize work order (RepairCard) & open customer order into unified row model. */
function normalizeActiveItem(raw, docKind) {
  if (docKind === "customerOrder") {
    const isLegal = Boolean(raw.isLegalEntity);
    return {
      _docKind: "customerOrder",
      _raw: raw,
      documentId: raw.documentId,
      number: raw.number || "",
      date: raw.date || "",
      status: raw.status || "",
      unposted: raw.unposted === true,
      isLegal,
      buyer: raw.customerName || "—",
      contract: raw.contractName || "Основной договор",
      responsibleFio: raw.responsibleFio || "",
      contactName: raw.contactName || "",
      contactPhone: raw.contactPhone || "",
      paymentStatus: raw.paymentStatus || "unknown",
      amountDue: typeof raw.amountDue === "number" ? raw.amountDue : null,
      total: typeof raw.total === "number" ? raw.total : null,
      paidAmount: typeof raw.paidAmount === "number" ? raw.paidAmount : null,
      discountPercent: typeof raw.discountPercent === "number" ? raw.discountPercent : null,
      paymentOptions: null,
      goodsReadiness: null,
      urgentReturnDays: undefined,
      draftsCount: raw.draftsCount || 0,
      missingDraftsCount: raw.missingDraftsCount || 0,
    };
  }
  const isLegal = Boolean(raw.counterpartyName);
  const buyer = isLegal ? raw.counterpartyName : (raw.vehicleName || "—");
  const contract = isLegal ? (raw.vehicleName || "Основной договор") : "Основной договор";
  const totalFromOpts = typeof raw.total === "number"
    ? raw.total
    : (typeof raw.amountDue === "number" && raw.paymentStatus === "payment_required"
      ? raw.amountDue
      : (raw.paymentOptions && raw.paymentStatus === "payment_required" ? raw.paymentOptions.cardAmountDue : null));
  return {
    _docKind: "workOrder",
    _raw: raw,
    documentId: raw.documentId,
    number: raw.number || "",
    date: raw.date || "",
    status: raw.status || "",
    unposted: raw.unposted === true,
    isLegal,
    buyer,
    contract,
    responsibleFio: raw.responsibleFio || "",
    contactName: raw.contactName || "",
    contactPhone: raw.contactPhone || "",
    paymentStatus: raw.paymentStatus || "unknown",
    amountDue: typeof raw.amountDue === "number" ? raw.amountDue : null,
    total: totalFromOpts,
    paidAmount: typeof raw.paidAmount === "number" ? raw.paidAmount : null,
    discountPercent: typeof raw.discountPercent === "number" ? raw.discountPercent : null,
    paymentOptions: raw.paymentOptions || null,
    goodsReadiness: raw.goodsReadiness || null,
    urgentReturnDays: raw.urgentReturnDays,
    draftsCount: raw.draftsCount || 0,
    missingDraftsCount: raw.missingDraftsCount || 0,
  };
}

export function createRepairsPcJournal({
  mountEl,
  getMode,
  setMode,
  getClientFilter,
  setClientFilter,
  getSearchValue,
  setSearchValue,
  getAuthUser,
  getOrderPermissions,
  getCanChangeStatus,
  getCanViewArchive,
  getArchiveFilters,
  onArchiveFiltersChange,
  onCreateWorkOrder,
  onRefresh,
  onOpenWorkOrder,
  onOpenCustomerOrder,
  onOpenArchiveOrder,
  onLoadMoreArchive,
  onAfterBatchAction,
}) {
  if (!mountEl) return null;

  const shell = node("div", undefined, "dg-shell dg-repairs-journal");

  // --- 1. Top Command Toolbar (.dg-toolbar) ---
  const toolbar = node("header", undefined, "dg-toolbar");
  const tbLeft = node("div", undefined, "dg-toolbar__left");
  const tbRight = node("div", undefined, "dg-toolbar__right");

  const modeGroup = node("div", undefined, "dg-btn-group dg-repairs-mode-group");
  modeGroup.setAttribute("role", "group");
  modeGroup.setAttribute("aria-label", "Раздел заказ-нарядов");
  const modeActiveBtn = node("button", "Заказ-наряды", "dg-btn dg-btn--outline dg-repairs-mode-btn");
  modeActiveBtn.type = "button";
  modeActiveBtn.dataset.pcMode = "active";
  modeActiveBtn.setAttribute("aria-pressed", "true");
  const modeArchiveBtn = node("button", "Архив", "dg-btn dg-btn--outline dg-repairs-mode-btn");
  modeArchiveBtn.type = "button";
  modeArchiveBtn.dataset.pcMode = "archive";
  modeArchiveBtn.setAttribute("aria-pressed", "false");
  modeGroup.append(modeActiveBtn, modeArchiveBtn);

  const createBtn = createTableActionButton({
    label: "Создать",
    icon: ICONS.plus,
    variant: "primary",
    title: "Создать новый заказ-наряд",
    className: "dg-repairs-create-btn",
    onClick: () => onCreateWorkOrder?.(),
  });

  tbLeft.append(modeGroup, createBtn);

  const searchCtrl = createToolbarSearch({
    id: "dg-repairs-search",
    placeholder: "Покупатель, авто, номер, телефон…",
    ariaLabel: "Поиск по заказ-нарядам",
    onInput: (val) => {
      if (getMode?.() !== "archive" && String(val || "").trim()) {
        void loadVehicleSynonymsIndex().then((newlyLoaded) => {
          if (newlyLoaded && getMode?.() !== "archive" && searchCtrl.input.value.trim()) render();
        });
      }
      setSearchValue?.(val);
    },
    onClear: () => setSearchValue?.(""),
  });

  const moreBtn = createMoreMenuButton({
    id: "dg-repairs-more",
    onRefresh: () => onRefresh?.(),
    items: [
      {
        label: "Изменить форму",
        icon: ICONS.columns,
        onClick: () => openColumnsSettings(),
      },
    ],
  });

  tbRight.append(searchCtrl.el, moreBtn);
  toolbar.append(tbLeft, tbRight);

  // --- 2. Feedback / Status Banner ---
  const banner = node("div", "", "dg-banner");
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");

  // --- 3. Workspace (.dg-workspace = .dg-table-pane + right collapsible filter rail) ---
  const body = node("div", undefined, "dg-workspace");
  const main = node("div", undefined, "dg-table-pane");
  const scrollWrap = node("div", undefined, "dg-table-wrap dg-repairs-scroll");
  const tableHost = node("div", undefined, "dg-repairs-table-host");
  const archiveSentinel = node("div", undefined, "dg-sentinel");
  archiveSentinel.hidden = true;
  scrollWrap.append(tableHost, archiveSentinel);

  // --- 4. Footer (.dg-footer) ---
  const footer = node("footer", undefined, "dg-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const footerRight = node("div", undefined, "dg-footer__right");
  const navCluster = createListNavCluster({
    onTop: () => moveSelection("top"),
    onUp: () => moveSelection("up"),
    onDown: () => moveSelection("down"),
    onEnd: () => moveSelection("end"),
  });
  const countMeta = node("span", "", "dg-footer__meta");
  const selMeta = node("span", "", "dg-footer__sel");
  footerLeft.append(countMeta, selMeta);
  const sumMeta = node("span", "", "dg-footer__sum");
  footerRight.append(sumMeta, navCluster.el);
  footer.append(footerLeft, footerRight);

  main.append(scrollWrap, footer);

  // --- 5. Collapsible & Draggable Filter Rail (UI Kit) ---
  const railCtrl = createCollapsibleFilterRail({
    storageKey: "autoservice.repairsRail.v1",
    defaultWidth: 260,
    minWidth: 200,
    maxWidth: 380,
    defaultOpen: true,
    ariaLabel: "Фильтры заказ-нарядов",
    toggleTitle: "Открыть панель фильтров (ПКМ или клик)",
  });

  // Active mode filters inside rail
  const activeFiltersBox = node("div", undefined, "dg-rail-section");
  const makeRailField = (labelText, control) => {
    const f = node("div", undefined, "dg-rail-field");
    const lbl = node("label", labelText, "dg-rail-label");
    if (control.id) lbl.htmlFor = control.id;
    f.append(lbl, control);
    return f;
  };

  const selStatus = createUiKitSelect({
    ariaLabel: "Фильтр по состоянию",
    options: [{ value: "", label: "Все состояния" }],
    value: "",
    onChange: (val) => { filters.status = val; render(); },
  });
  selStatus.trigger.id = "dg-rep-filter-status";

  const selResponsible = createUiKitSelect({
    ariaLabel: "Фильтр по ответственному",
    options: [{ value: "", label: "Все ответственные" }],
    value: "",
    onChange: (val) => { filters.responsible = val; render(); },
  });
  selResponsible.trigger.id = "dg-rep-filter-resp";

  const selPayment = createUiKitSelect({
    ariaLabel: "Фильтр по оплате",
    options: [
      { value: "", label: "Любая оплата" },
      { value: "payment_required", label: "Не оплачен" },
      { value: "partially_paid", label: "Частично оплачен" },
      { value: "paid", label: "Оплачен" },
      { value: "overpaid", label: "Переплата" },
    ],
    value: "",
    onChange: (val) => { filters.payment = val; render(); },
  });
  selPayment.trigger.id = "dg-rep-filter-pay";

  const selReadiness = createUiKitSelect({
    ariaLabel: "Фильтр по готовности товаров",
    options: [
      { value: "", label: "Любая готовность" },
      { value: "ready", label: "Все товары в наличии" },
      { value: "waiting", label: "Есть товары к получению" },
      { value: "empty", label: "Нет товаров" },
    ],
    value: "",
    onChange: (val) => { filters.readiness = val; render(); },
  });
  selReadiness.trigger.id = "dg-rep-filter-ready";

  const selDocKind = createUiKitSelect({
    ariaLabel: "Фильтр по виду документа",
    options: [
      { value: "", label: "Все (ЗН + Заказы)" },
      { value: "workOrder", label: "Только заказ-наряды" },
      { value: "customerOrder", label: "Только заказы покупателя" },
    ],
    value: "",
    onChange: (val) => { filters.docKind = val; render(); },
  });
  selDocKind.trigger.id = "dg-rep-filter-kind";

  const clientChipsWrap = node("div", undefined, "dg-rail-chips");
  clientChipsWrap.setAttribute("role", "group");
  clientChipsWrap.setAttribute("aria-label", "Вид контрагента");
  const clientChipBtns = [
    ["all", "Все"],
    ["legal", "Юр."],
    ["individual", "Физ."],
  ].map(([val, label]) => {
    const b = node("button", label, "dg-rail-chip");
    b.type = "button";
    b.dataset.clientVal = val;
    b.setAttribute("aria-pressed", String(val === "all"));
    b.onclick = () => setClientFilter?.(val);
    clientChipsWrap.append(b);
    return b;
  });

  const resetActiveBtn = node("button", "Сбросить фильтры", "dg-btn dg-btn--outline dg-rail-reset");
  resetActiveBtn.type = "button";

  // Contact inspector card inside rail
  const contactCard = node("div", undefined, "dg-rail-inspector");
  contactCard.hidden = true;
  const contactTitle = node("div", "Контактная информация", "dg-rail-inspector__title");
  const contactBody = node("div", undefined, "dg-rail-inspector__body");
  contactCard.append(contactTitle, contactBody);

  activeFiltersBox.append(
    makeRailField("Состояние", selStatus.el),
    makeRailField("Ответственный", selResponsible.el),
    makeRailField("Оплата", selPayment.el),
    makeRailField("Готовность товаров", selReadiness.el),
    makeRailField("Вид документа", selDocKind.el),
    makeRailField("Вид контрагента", clientChipsWrap),
    resetActiveBtn,
    contactCard,
  );

  // Archive mode filters inside rail
  const archiveFiltersBox = node("div", undefined, "dg-rail-section");
  archiveFiltersBox.hidden = true;

  const archTypeWrap = node("div", undefined, "dg-rail-chips");
  archTypeWrap.setAttribute("role", "group");
  archTypeWrap.setAttribute("aria-label", "Вид документа в архиве");
  const archTypeBtns = [
    ["all", "Все"],
    ["workOrder", "ЗН"],
    ["order", "Заказы"],
  ].map(([val, label]) => {
    const b = node("button", label, "dg-rail-chip");
    b.type = "button";
    b.dataset.archType = val;
    b.setAttribute("aria-pressed", String(val === "all"));
    b.onclick = () => onArchiveFiltersChange?.({ docType: val });
    archTypeWrap.append(b);
    return b;
  });

  const archClientWrap = node("div", undefined, "dg-rail-chips");
  const archClientBtns = [
    ["all", "Все"],
    ["legal", "Юр."],
    ["individual", "Физ."],
  ].map(([val, label]) => {
    const b = node("button", label, "dg-rail-chip");
    b.type = "button";
    b.dataset.clientVal = val;
    b.setAttribute("aria-pressed", String(val === "all"));
    b.onclick = () => setClientFilter?.(val);
    archClientWrap.append(b);
    return b;
  });

  const archPresets = node("div", undefined, "dg-rail-presets");
  for (const [label, fn] of [
    ["7 дн.", () => ({ dateFrom: localDay(-6), dateTo: localDay(0) })],
    ["30 дн.", () => ({ dateFrom: localDay(-29), dateTo: localDay(0) })],
    ["Месяц", () => ({ dateFrom: monthStartDay(), dateTo: localDay(0) })],
    ["Всё", () => ({ dateFrom: "", dateTo: "" })],
  ]) {
    const p = node("button", label, "dg-rail-chip");
    p.type = "button";
    p.onclick = () => onArchiveFiltersChange?.(fn());
    archPresets.append(p);
  }
  const archFrom = node("input", undefined, "dg-rail-input");
  archFrom.type = "date";
  archFrom.id = "dg-rep-arch-from";
  archFrom.onchange = () => onArchiveFiltersChange?.({ dateFrom: archFrom.value });
  const archTo = node("input", undefined, "dg-rail-input");
  archTo.type = "date";
  archTo.id = "dg-rep-arch-to";
  archTo.onchange = () => onArchiveFiltersChange?.({ dateTo: archTo.value });
  const archResetBtn = node("button", "Сбросить фильтры", "dg-btn dg-btn--outline dg-rail-reset");
  archResetBtn.type = "button";
  archResetBtn.onclick = () => {
    onArchiveFiltersChange?.({ docType: "all", dateFrom: "", dateTo: "" });
    if (getClientFilter?.() !== "all") setClientFilter?.("all");
  };

  archiveFiltersBox.append(
    makeRailField("Вид документа", archTypeWrap),
    makeRailField("Вид контрагента", archClientWrap),
    makeRailField("Быстрый период", archPresets),
    makeRailField("Период с", archFrom),
    makeRailField("Период по", archTo),
    archResetBtn,
  );

  railCtrl.rail.append(activeFiltersBox, archiveFiltersBox);
  body.append(main, railCtrl.el);

  // --- 6. Context Menu (ПКМ) ---
  const ctxCtrl = createContextMenu();

  shell.append(toolbar, banner, body, ctxCtrl.el);
  mountEl.replaceChildren(shell);

  // --- State ---
  const filters = { status: "", responsible: "", payment: "", readiness: "", docKind: "" };
  let activeSort = { key: "date", dir: "desc" };
  let archiveSort = { key: "date", dir: "desc" };
  let activeColPrefs = loadColPrefs(ACTIVE_COL_PREFS_PREFIX, ACTIVE_DEFAULT_COLS);
  let archiveColPrefs = loadColPrefs(ARCHIVE_COL_PREFS_PREFIX, ARCHIVE_DEFAULT_COLS);

  let latestWorkOrders = [];
  let latestCustomerOrders = [];
  let latestArchiveItems = [];
  let latestArchiveTotal = null;
  let latestArchiveHasMore = false;
  let latestArchiveLoading = false;
  let latestBusy = false;

  let visibleActiveRows = []; // normalized items in current rendered order
  let visibleArchiveRows = [];
  const selectedIds = new Set();
  let lastSelectedId = "";
  let rowElById = new Map();
  let currentGrid = null;
  let currentGridMode = "";
  let batchBusy = false;

  // --- Helpers ---
  const isPcVisible = () => document.documentElement.classList.contains("desktop-workspace");

  const docKindOf = (it) => (
    it?._docKind === "customerOrder"
    || (it?._docKind !== "workOrder" && it?.documentType && it.documentType !== "workOrder")
  ) ? "customerOrder" : "workOrder";

  const getOrderedColumns = (defaultCols, prefs) => {
    const byKey = new Map(defaultCols.map((c) => [c.key, c]));
    const hiddenSet = new Set(prefs.hidden || []);
    return prefs.order
      .map((k) => byKey.get(k))
      .filter((c) => c && (c.locked || !hiddenSet.has(c.key)));
  };

  const syncSelect = (selectCtrl, values, placeholder, current) => {
    const unique = [...new Set(values.filter((v) => typeof v === "string" && v.trim()))].sort((a, b) => a.localeCompare(b, "ru-RU"));
    const opts = [{ value: "", label: placeholder }, ...unique.map((v) => ({ value: v, label: v }))];
    if (current && !unique.includes(current)) opts.push({ value: current, label: current });
    selectCtrl.setOptions(opts, current);
  };

  const renderContactCard = (item) => {
    if (!item || (!item.contactName && !item.contactPhone)) {
      contactCard.hidden = true;
      contactBody.replaceChildren();
      return;
    }
    contactCard.hidden = false;
    const frag = document.createDocumentFragment();
    if (item.contactName) {
      frag.append(node("div", item.contactName, "dg-rail-inspector__name"));
    }
    if (item.contactPhone) {
      const phoneBtn = node("button", `Телефон: ${item.contactPhone}`, "dg-rail-inspector__phone");
      phoneBtn.type = "button";
      phoneBtn.title = "Нажмите, чтобы скопировать телефон";
      phoneBtn.onclick = async () => {
        const ok = await copyText(item.contactPhone);
        if (ok) {
          phoneBtn.classList.add("is-copied");
          setTimeout(() => phoneBtn.classList.remove("is-copied"), 1300);
        }
      };
      frag.append(phoneBtn);
    }
    contactBody.replaceChildren(frag);
  };

  const activeFilterCount = () => {
    const mode = getMode?.() === "archive" ? "archive" : "active";
    if (mode === "archive") {
      const af = getArchiveFilters?.() || {};
      let n = 0;
      if (af.docType && af.docType !== "all") n += 1;
      if (getClientFilter?.() !== "all") n += 1;
      if (af.dateFrom) n += 1;
      if (af.dateTo) n += 1;
      return n;
    }
    let n = 0;
    if (filters.status) n += 1;
    if (filters.responsible) n += 1;
    if (filters.payment) n += 1;
    if (filters.readiness) n += 1;
    if (filters.docKind) n += 1;
    if (getClientFilter?.() !== "all") n += 1;
    return n;
  };

  const syncRailUi = () => {
    const mode = getMode?.() === "archive" ? "archive" : "active";
    const isArch = mode === "archive";
    activeFiltersBox.hidden = isArch;
    archiveFiltersBox.hidden = !isArch;
    const cf = getClientFilter?.() || "all";
    for (const b of clientChipBtns) b.setAttribute("aria-pressed", String(b.dataset.clientVal === cf));
    for (const b of archClientBtns) b.setAttribute("aria-pressed", String(b.dataset.clientVal === cf));
    if (isArch) {
      const af = getArchiveFilters?.() || {};
      for (const b of archTypeBtns) b.setAttribute("aria-pressed", String(b.dataset.archType === (af.docType || "all")));
      if (archFrom.value !== (af.dateFrom || "")) archFrom.value = af.dateFrom || "";
      if (archTo.value !== (af.dateTo || "")) archTo.value = af.dateTo || "";
    }
    const cnt = activeFilterCount();
    railCtrl.setActiveCount(cnt);
    resetActiveBtn.disabled = cnt === 0;
    archResetBtn.disabled = cnt === 0;
  };

  const resolveOrderPerms = () => {
    const p = getOrderPermissions?.();
    if (p && typeof p === "object") return p;
    const u = getAuthUser?.();
    if (!u) return null;
    if (u.isAdmin) {
      return {
        isFullAdmin: true,
        canEditOrders: true,
        canCreateOrders: true,
        canCreatePayments: true,
        forbidUnpost: false,
        forbidDeletionMark: false,
      };
    }
    const r = u.repairSettings?.orderRestrictions;
    if (!u.readOnly && r?.canEditOrders) {
      return {
        isFullAdmin: false,
        canEditOrders: true,
        canCreateOrders: true,
        canCreatePayments: r.canCreatePayments !== false,
        forbidUnpost: r.forbidUnpost !== false,
        forbidDeletionMark: r.forbidDeletionMark !== false,
      };
    }
    return null;
  };

  const syncToolbarUi = () => {
    const canArchive = getCanViewArchive ? Boolean(getCanViewArchive()) : true;
    modeArchiveBtn.hidden = !canArchive;
    modeGroup.classList.toggle("is-single-mode", !canArchive);
    const mode = canArchive && getMode?.() === "archive" ? "archive" : "active";
    const isArch = mode === "archive";
    modeActiveBtn.setAttribute("aria-pressed", String(!isArch));
    modeArchiveBtn.setAttribute("aria-pressed", String(isArch));
    const user = getAuthUser?.();
    const ordPerms = resolveOrderPerms();
    createBtn.hidden = !(user?.isAdmin || ordPerms?.canCreateOrders) || isArch;
    searchCtrl.input.placeholder = isArch
      ? "Поиск по архиву (авто, клиент, номер)…"
      : "Покупатель, авто, номер, статус, ответственный…";
    const currentQ = getSearchValue?.() || "";
    if (searchCtrl.input.value !== currentQ) searchCtrl.setValue(currentQ);
  };

  const syncSelectionDom = () => {
    for (const [id, tr] of rowElById) {
      const sel = selectedIds.has(id);
      tr.classList.toggle("is-selected", sel);
      tr.setAttribute("aria-selected", String(sel));
    }
    selMeta.textContent = "";
    selMeta.hidden = true;
    const mode = getMode?.() === "archive" ? "archive" : "active";
    if (mode !== "archive") {
      const primaryId = lastSelectedId && selectedIds.has(lastSelectedId)
        ? lastSelectedId
        : [...selectedIds][0];
      const item = visibleActiveRows.find((r) => r.documentId === primaryId) || null;
      renderContactCard(item);
    }
  };

  const currentRowList = () => (getMode?.() === "archive" ? visibleArchiveRows : visibleActiveRows);

  const selectSingle = (id, scrollIntoView = false) => {
    selectedIds.clear();
    if (id) {
      selectedIds.add(id);
      lastSelectedId = id;
    }
    syncSelectionDom();
    if (scrollIntoView && id) {
      rowElById.get(id)?.scrollIntoView({ block: "nearest" });
    }
  };

  const moveSelection = (dir) => {
    const rows = currentRowList();
    if (!rows.length) return;
    const ids = rows.map((r) => r.documentId);
    const curIdx = lastSelectedId ? ids.indexOf(lastSelectedId) : -1;
    let nextIdx = 0;
    if (dir === "top") nextIdx = 0;
    else if (dir === "end") nextIdx = ids.length - 1;
    else if (dir === "up") nextIdx = curIdx > 0 ? curIdx - 1 : 0;
    else if (dir === "down") nextIdx = curIdx >= 0 ? Math.min(ids.length - 1, curIdx + 1) : 0;
    selectSingle(ids[nextIdx], true);
  };

  const openItemById = (id) => {
    const mode = getMode?.() === "archive" ? "archive" : "active";
    if (mode === "archive") {
      const it = visibleArchiveRows.find((r) => r.documentId === id);
      if (it) onOpenArchiveOrder?.(it.documentId, it, rowElById.get(id));
      return;
    }
    const it = visibleActiveRows.find((r) => r.documentId === id);
    if (!it) return;
    if (it._docKind === "customerOrder") onOpenCustomerOrder?.(it._raw, rowElById.get(id));
    else onOpenWorkOrder?.(it._raw, rowElById.get(id));
  };

  const runBatchDocAction = async (command, items) => {
    if (batchBusy || !items.length) return;
    const label = command === "post"
      ? "Провести"
      : command === "unpost"
        ? "Отменить проведение"
        : "Пометить на удаление";
    if (command === "toggleDeletionMark") {
      const ok = await dgConfirmDialog({
        title: "Пометка на удаление",
        text: items.length === 1
          ? `Изменить пометку на удаление для документа № ${formatShortNumber(items[0].number)}?`
          : `Изменить пометку на удаление для выбранных документов (${items.length} шт.)?`,
        confirmLabel: "Подтвердить",
        cancelLabel: "Отмена",
        danger: true,
      });
      if (!ok) return;
    }
    batchBusy = true;
    setFeedback(`${label} (${items.length})…`, "loading");
    try {
      const res = await fetch("/api/repairs/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "relatedAction",
          command,
          targets: items.map((it) => ({
            id: it.documentId,
            kind: docKindOf(it),
          })),
        }),
        signal: AbortSignal.timeout(45_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || "Не удалось выполнить действие в 1С.");
      const okCount = Array.isArray(data?.updated) ? data.updated.length : 0;
      const errs = Array.isArray(data?.errors) ? data.errors : [];
      if (errs.length) {
        const msg = errs.map((e) => `${e.number ? `№ ${e.number}: ` : ""}${e.message}`).join("; ");
        setFeedback(`Выполнено: ${okCount}. Ошибки: ${msg}`, "error");
      } else {
        setFeedback(`${label}: выполнено (${okCount}).`, "success");
      }
      onAfterBatchAction?.(data?.updated || [], command);
    } catch (err) {
      setFeedback(err?.message || "Не удалось выполнить действие в 1С.", "error");
    } finally {
      batchBusy = false;
    }
  };

  const isWorkOrderOf = (it) => (getMode?.() === "archive"
    ? it.documentType === "workOrder"
    : it._docKind !== "customerOrder");

  const statesCache = new Map(); // cacheKey -> { ts, items }
  const FALLBACK_ACTIVE_STATES = ["В работе", "Готов к проверке", "Готов к отправке", "Обратить внимание"];

  const buildStatusSubmenuItems = (rawItems, primaryItem, targets) => {
    const isArch = getMode?.() === "archive";
    const single = targets.length === 1;
    const curNorm = single ? (primaryItem.status || "").trim().toLocaleLowerCase("ru-RU") : "";
    const activeItems = [];
    let terminalSuccess = null;
    let terminalCancelled = null;
    for (const st of rawItems) {
      if (st.completed || /^заверш[её]н/iu.test(st.name || "") || /^отмен[её]н/iu.test(st.name || "")) {
        if (st.completionVariant === "cancelled" || /^отмен[её]н/iu.test(st.name || "")) terminalCancelled = st;
        else terminalSuccess = st;
      } else {
        activeItems.push(st);
      }
    }
    const menuItems = activeItems.map((st, idx) => {
      const numbered = /^\d+\.\s/.test(st.name) ? st.name : `${idx + 1}. ${st.name}`;
      const isCurrent = single && !isArch && (Boolean(st.current) || st.name.trim().toLocaleLowerCase("ru-RU") === curNorm);
      return {
        label: numbered,
        active: isCurrent,
        disabled: batchBusy,
        dataAttr: { ctxStatusName: st.name },
        run: () => {
          void runBatchSetState({
            items: targets,
            stateId: st.id || "",
            stateName: st.name,
            completionVariant: "",
            label: st.name,
          });
        },
      };
    });
    const isAdminUser = Boolean(getAuthUser?.()?.isAdmin);
    const showSuccess = isAdminUser || Boolean(terminalSuccess);
    const showCancelled = isAdminUser || Boolean(terminalCancelled);
    if (menuItems.length && (showSuccess || showCancelled)) menuItems.push({ divider: true });
    if (showSuccess) {
      menuItems.push({
        label: "Завершен успешно",
        kbd: "Alt+Y",
        active: single && isArch && !primaryItem.cancelled,
        disabled: batchBusy,
        dataAttr: { ctxStatusAction: "success" },
        run: () => {
          void runBatchSetState({
            items: targets,
            stateId: terminalSuccess?.id || "",
            stateName: "Завершен успешно",
            completionVariant: "success",
            label: "Завершен успешно",
          });
        },
      });
    }
    if (showCancelled) {
      menuItems.push({
        label: "Отменен",
        kbd: "Alt+N",
        danger: true,
        active: single && isArch && Boolean(primaryItem.cancelled),
        disabled: batchBusy,
        dataAttr: { ctxStatusAction: "cancelled" },
        run: () => {
          void runBatchSetState({
            items: targets,
            stateId: terminalCancelled?.id || terminalSuccess?.id || "",
            stateName: "Отменен",
            completionVariant: "cancelled",
            label: "Отменен",
          });
        },
      });
    }
    return menuItems;
  };

  const loadStatesForSubmenu = async (primaryItem, targets) => {
    const isArch = getMode?.() === "archive";
    const workOrder = isWorkOrderOf(primaryItem);
    const cacheKey = `${workOrder ? "wo" : "co"}:${primaryItem.documentId}:${isArch ? "a" : "o"}`;
    const cached = statesCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 30_000) {
      return buildStatusSubmenuItems(cached.items, primaryItem, targets);
    }
    try {
      const res = await fetch("/api/repairs/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "states",
          documentId: primaryItem.documentId,
          workOrder,
          archive: isArch,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && Array.isArray(data?.items) && data.items.length) {
        statesCache.set(cacheKey, { ts: Date.now(), items: data.items });
        return buildStatusSubmenuItems(data.items, primaryItem, targets);
      }
    } catch {
      // Fall back to standard active + completion states
    }
    const fallback = FALLBACK_ACTIVE_STATES.map((name) => ({ id: "", name, current: false, completed: false }));
    return buildStatusSubmenuItems(fallback, primaryItem, targets);
  };

  const runBatchSetState = async ({ items, stateId = "", stateName = "", completionVariant = "", label = "" }) => {
    if (batchBusy || !items.length) return;
    const isArch = getMode?.() === "archive";
    const displayLabel = label || stateName || (completionVariant === "cancelled" ? "Отменен" : "Завершен успешно");
    batchBusy = true;
    setFeedback(`Устанавливаем состояние «${displayLabel}» (${items.length})…`, "loading");
    try {
      const res = await fetch("/api/repairs/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "batchSetState",
          targets: items.map((it) => ({
            id: it.documentId,
            workOrder: isWorkOrderOf(it),
            archive: isArch,
          })),
          ...(stateId ? { stateId } : {}),
          ...(stateName ? { stateName } : {}),
          ...(completionVariant ? { completionVariant } : {}),
        }),
        signal: AbortSignal.timeout(45_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || "Не удалось изменить состояние в 1С.");
      statesCache.clear();
      const okCount = Array.isArray(data?.updated) ? data.updated.length : 0;
      const errs = Array.isArray(data?.errors) ? data.errors : [];
      if (errs.length) {
        const msg = errs.map((e) => `${e.number ? `№ ${e.number}: ` : ""}${e.message}`).join("; ");
        setFeedback(`Состояние «${displayLabel}»: обновлено ${okCount}. Ошибки: ${msg}`, "error");
      } else {
        setFeedback(`Состояние «${displayLabel}»: установлено (${okCount}).`, "success");
      }
      onAfterBatchAction?.(data?.updated || [], "setState");
      document.dispatchEvent(new Event("orders-updated"));
    } catch (err) {
      setFeedback(err?.message || "Не удалось изменить состояние в 1С.", "error");
    } finally {
      batchBusy = false;
    }
  };

  const openRowContextMenu = (event, item) => {
    event.preventDefault();
    if (!selectedIds.has(item.documentId)) {
      selectSingle(item.documentId);
    }
    const rows = currentRowList();
    const targets = rows.filter((r) => selectedIds.has(r.documentId));
    const single = targets.length === 1;
    const isArch = getMode?.() === "archive";
    const user = getAuthUser?.();
    const isAdmin = Boolean(user?.isAdmin);
    const canSetStatus = isAdmin || Boolean(getCanChangeStatus?.());
    const suffix = targets.length > 1 ? ` (${targets.length})` : "";
    const items = [
      { label: "Открыть", icon: ICONS.openDoc, kbd: "Enter", disabled: !single, run: () => openItemById(item.documentId) },
      { label: "Изменить", icon: ICONS.pencil, kbd: "F2", disabled: !single, run: () => openItemById(item.documentId) },
    ];
    const toggleListStatusLock = async (targetItem) => {
      if (!targetItem?.documentId || batchBusy) return;
      batchBusy = true;
      const nextLocked = !targetItem.statusLocked;
      try {
        const res = await fetch(`/api/repairs/${encodeURIComponent(targetItem.documentId)}/status-lock`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ locked: nextLocked }),
          signal: AbortSignal.timeout(15_000),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось изменить блокировку статуса.");
        }
        document.dispatchEvent(new CustomEvent("repair-status-lock-changed", {
          detail: {
            documentId: targetItem.documentId,
            statusLocked: payload?.statusLocked === true,
            statusLock: payload?.statusLock ?? null,
          },
        }));
      } catch (err) {
        setFeedback(err instanceof Error ? err.message : "Не удалось изменить блокировку статуса.", "error");
      } finally {
        batchBusy = false;
      }
    };

    if (canSetStatus) {
      items.push(
        { divider: true },
        {
          label: `Установить состояние${suffix}`,
          icon: ICONS.checkCircle,
          disabled: batchBusy,
          submenuName: "set-status",
          dataAttr: { ctxMenuAction: "setStatus" },
          loadChildren: () => loadStatesForSubmenu(item, targets),
        },
      );
    }
    if (isAdmin && single && !isArch) {
      items.push({
        label: item.statusLocked ? "Разблокировать статус" : "Заблокировать статус",
        icon: ICONS.lock,
        disabled: batchBusy,
        dataAttr: { ctxMenuAction: "toggleStatusLock" },
        run: () => void toggleListStatusLock(item),
      });
    }
    const ordPerms = resolveOrderPerms();
    const canDirectOrders = isAdmin || Boolean(ordPerms?.canEditOrders);
    const canUnpost = isAdmin || (canDirectOrders && !ordPerms?.forbidUnpost);
    const canDeleteMark = isAdmin || (canDirectOrders && !ordPerms?.forbidDeletionMark);
    const canCreatePay = isAdmin || Boolean(ordPerms?.canCreatePayments);
    if (canDirectOrders || canUnpost || canDeleteMark) {
      items.push({ divider: true });
      if (canDirectOrders) {
        items.push({ label: `Провести${suffix}`, icon: ICONS.check, disabled: batchBusy, run: () => void runBatchDocAction("post", targets) });
      }
      if (canUnpost) {
        items.push({ label: `Отмена проведения${suffix}`, icon: ICONS.close, disabled: batchBusy, run: () => void runBatchDocAction("unpost", targets) });
      }
      if (canDeleteMark) {
        items.push({ label: `Пометить на удаление${suffix}`, icon: ICONS.trash, kbd: "Del", danger: true, disabled: batchBusy, run: () => void runBatchDocAction("toggleDeletionMark", targets) });
      }
    }
    if (!isArch && canCreatePay) {
      items.push(
        { divider: true },
        {
          label: "Создать на основании",
          icon: ICONS.plus,
          disabled: !single || batchBusy,
          submenuName: "create-based-on",
          dataAttr: { ctxMenuAction: "createBasedOn" },
          children: [
            {
              label: "Поступление в кассу",
              icon: ["M2 4.5h12v7H2Z", "M8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z", "M4 6.5v3", "M12 6.5v3"],
              dataAttr: { ctxBaseAction: "cashReceipt" },
              run: () => { void startCashReceiptFromOrder(item.documentId); },
            },
            {
              label: "Поступление на счёт",
              icon: ["M2 4.5h12v7H2Z", "M2 7h12", "M4.5 9.5h3"],
              dataAttr: { ctxBaseAction: "bankReceipt" },
              run: () => { void startBankReceiptFromOrder(item.documentId); },
            },
          ],
        },
      );
    }
    ctxCtrl.open(event, items);
  };

  const activeSortValue = (item, key) => {
    switch (key) {
      case "posted": return item.unposted ? 0 : 1;
      case "payment": {
        const order = { paid: 3, partially_paid: 2, payment_required: 1, unknown: 0 };
        return order[item.paymentStatus] ?? 0;
      }
      case "readiness": {
        if (item._docKind === "customerOrder") return -1;
        const t = readinessToneOf(item.goodsReadiness);
        return t === "ready" ? 3 : t === "waiting" ? 2 : t === "empty" ? 1 : 0;
      }
      case "date": return item.date || "";
      case "number": return item.number || "";
      case "status": return item.status || "";
      case "buyer": return item.buyer || "";
      case "contract": return item.contract || "";
      case "total": return item.total ?? -1;
      case "paid": return item.amountDue ?? item.paidAmount ?? -1;
      case "discount": return item.discountPercent ?? -1;
      case "responsible": return item.responsibleFio || "";
      default: return "";
    }
  };

  const archiveSortValue = (item, key) => {
    switch (key) {
      case "payment": {
        const order = { paid: 4, partially_paid: 3, payment_required: 2, cancelled: 1, unknown: 0 };
        return order[item.paymentStatus] ?? 0;
      }
      case "date": return item.date || "";
      case "number": return item.number || "";
      case "docType": return item.documentType === "workOrder" ? "ЗН" : "Заказ";
      case "status": return item.cancelled ? "Отменён" : "Завершён";
      case "buyer": return (item.isLegalEntity ? item.customerName : item.customerName || item.vehicleName) || "";
      case "contract": return item.contractName || "";
      case "total": return typeof item.total === "number" ? item.total : -1;
      case "paid": return item.amountDue ?? item.paidAmount ?? -1;
      default: return "";
    }
  };

  const ensureGrid = (mode) => {
    const defaultCols = mode === "archive" ? ARCHIVE_DEFAULT_COLS : ACTIVE_DEFAULT_COLS;
    const prefs = mode === "archive" ? archiveColPrefs : activeColPrefs;
    const cols = getOrderedColumns(defaultCols, prefs);
    const sig = `${mode}:${cols.map((c) => c.key).join(",")}`;
    if (currentGrid && currentGridMode === sig) return { grid: currentGrid, cols };

    const sortState = mode === "archive" ? archiveSort : activeSort;
    const grid = createDataGridTable(
      mode === "archive" ? "repairs-archive-v1" : "repairs-active-v1",
      cols,
      "dg-table--grouped dg-repairs-table",
      {
        sortKey: sortState.key,
        sortDirection: sortState.dir,
        onSort: (key, dir) => {
          if (mode === "archive") archiveSort = { key, dir };
          else activeSort = { key, dir };
          render();
        },
      },
    );

    // Delegated tbody events (0 per-row listeners)
    grid.tbody.addEventListener("click", (event) => {
      const tr = event.target.closest("tr[data-dg-id]");
      if (!tr) return;
      const id = tr.dataset.dgId;
      const rows = currentRowList();
      const ids = rows.map((r) => r.documentId);
      const res = applyPcRowSelectionClick(event, {
        key: id,
        orderedKeys: ids,
        selectedSet: selectedIds,
        anchorKey: lastSelectedId && ids.includes(lastSelectedId) ? lastSelectedId : null,
      });
      if (res.textSelected) return;
      lastSelectedId = res.anchorKey;
      syncSelectionDom();
    });

    grid.tbody.addEventListener("dblclick", (event) => {
      const tr = event.target.closest("tr[data-dg-id]");
      if (!tr) return;
      openItemById(tr.dataset.dgId);
    });

    grid.tbody.addEventListener("contextmenu", (event) => {
      const tr = event.target.closest("tr[data-dg-id]");
      if (!tr) return;
      const rows = currentRowList();
      const item = rows.find((r) => r.documentId === tr.dataset.dgId);
      if (item) openRowContextMenu(event, item);
    });

    tableHost.replaceChildren(grid.tableEl);
    currentGrid = grid;
    currentGridMode = sig;
    return { grid, cols };
  };

  const buildGroupRow = (label, count, colSpan, isSplit) => {
    const tr = node("tr", undefined, isSplit ? "dg-group-row dg-group-row--split" : "dg-group-row");
    const td = document.createElement("td");
    td.colSpan = colSpan;
    const inner = node("div", undefined, "dg-group-row__inner");
    inner.append(node("span", label, "dg-group-row__title"), node("span", String(count), "dg-group-row__count"));
    td.append(inner);
    tr.append(td);
    return tr;
  };

  const normalizeOwnerName = (s) => String(s || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU");
  const isOwnGoodsOnlyRow = (item) => {
    const user = getAuthUser?.();
    if (!user || user.isAdmin || user.showAllOpenRepairs) return false;
    const userFio = normalizeOwnerName(user.fio);
    if (!userFio) return false;
    return normalizeOwnerName(item?.responsibleFio) !== userFio;
  };
  const ownGoodsTitle = (item) => (
    item?.responsibleFio
      ? `Показаны только ваши товары (ответственный: ${item.responsibleFio}). Сумма указана общая по всему заказ-наряду.`
      : "Показаны только ваши товары в этом заказ-наряде. Сумма указана общая по всему заказ-наряду."
  );

  const buildActiveRow = (item, cols, todayIso) => {
    const tr = node("tr", undefined, "dg-row");
    tr.dataset.dgId = item.documentId;
    tr.dataset.repairDocumentId = item.documentId;
    tr.dataset.docKind = item._docKind;
    tr.dataset.repairClientType = item.isLegal ? "legal" : "individual";
    const signal = ORDER_SIGNALS.get((item.status || "").toLocaleLowerCase("ru-RU"));
    if (signal) tr.dataset.repairSignal = signal;
    if (selectedIds.has(item.documentId)) {
      tr.classList.add("is-selected");
      tr.setAttribute("aria-selected", "true");
    }

    for (const col of cols) {
      const td = document.createElement("td");
      td.dataset.dgCell = col.key;
      if (col.align === "right") td.classList.add("dg-align-right");
      else if (col.align === "center") td.classList.add("dg-align-center");

      switch (col.key) {
        case "posted":
          td.append(postedStatusIcon(!item.unposted, false));
          break;
        case "payment":
          td.append(paymentStatusIcon(effectivePaymentStatusOf(item), paymentTooltipOf(item)));
          break;
        case "readiness":
          td.append(readinessToReceiptIcon(item));
          break;
        case "date":
          td.classList.add("dg-num-cell");
          td.textContent = formatLedgerDate(item.date, todayIso);
          td.title = item.date ? `${formatShortDate(item.date)} ${item.date.slice(11, 16)}` : "";
          break;
        case "number":
          td.classList.add("dg-num-cell");
          td.textContent = formatShortNumber(item.number) || item.number;
          td.title = item.number;
          break;
        case "status": {
          const wrap = node("div", undefined, "dg-repairs-status-cell");
          if (item._docKind === "customerOrder") {
            const tag = node("span", "ЗП", "dg-doc-kind-tag");
            tag.title = "Заказ покупателя";
            wrap.append(tag);
          }
          const badge = node("span", item.status || "—", signal ? `dg-status-pill is-${signal}` : "dg-status-text");
          wrap.append(badge);
          if (item.statusLocked) {
            const lockEl = node("span", undefined, "dg-status-lock-icon");
            lockEl.dataset.statusLocked = "true";
            const who = item.statusLock?.lockedByFio ? ` (${item.statusLock.lockedByFio})` : "";
            lockEl.title = `Статус заблокирован администратором${who}`;
            lockEl.append(svgIcon(ICONS.lock, "dg-status-lock-icon__svg"));
            wrap.append(lockEl);
          }
          td.append(wrap);
          break;
        }
        case "buyer": {
          const wrap = node("div", undefined, "dg-repairs-buyer-cell");
          const text = node("span", item.buyer, "dg-ellipsis");
          text.title = item.buyer;
          wrap.append(text);
          if (item.draftsCount > 0) {
            const db = node("span", `+${item.draftsCount}`, item.missingDraftsCount > 0 ? "dg-draft-badge is-missing" : "dg-draft-badge");
            db.title = item.missingDraftsCount > 0
              ? `Черновики: ${item.draftsCount} (нет в базе: ${item.missingDraftsCount})`
              : `Черновики: ${item.draftsCount}`;
            wrap.append(db);
          }
          if (item._docKind === "workOrder" && isOwnGoodsOnlyRow(item)) {
            const tag = node("span", "Ваши товары", "dg-own-goods-tag");
            tag.title = ownGoodsTitle(item);
            wrap.append(tag);
          }
          td.append(wrap);
          break;
        }
        case "contract":
          td.textContent = item.contract;
          td.title = item.contract;
          break;
        case "total":
          td.classList.add("dg-num-cell");
          td.textContent = item.total != null ? money.format(item.total) : "—";
          break;
        case "paid":
          td.classList.add("dg-num-cell");
          if (item.paymentStatus === "paid") {
            td.textContent = "Оплачен";
            td.classList.add("dg-text-paid");
          } else if (item.amountDue != null) {
            td.textContent = money.format(item.amountDue);
            td.title = paymentTooltipOf(item);
          } else if (item.paymentOptions) {
            td.textContent = money.format(item.paymentOptions.cardAmountDue);
            td.title = paymentTooltipOf(item);
          } else {
            td.textContent = "—";
          }
          break;
        case "discount":
          td.classList.add("dg-num-cell");
          td.textContent = formatDiscountPct(item.discountPercent);
          break;
        case "responsible":
          td.textContent = item.responsibleFio || "—";
          td.title = item.responsibleFio || "";
          break;
      }
      tr.append(td);
    }
    rowElById.set(item.documentId, tr);
    return tr;
  };

  const buildArchiveRow = (item, cols, todayIso) => {
    const tr = node("tr", undefined, "dg-row");
    tr.dataset.dgId = item.documentId;
    tr.dataset.archiveDocumentId = item.documentId;
    if (selectedIds.has(item.documentId)) {
      tr.classList.add("is-selected");
      tr.setAttribute("aria-selected", "true");
    }
    const buyerText = item.isLegalEntity
      ? (item.customerName || "—")
      : (item.customerName || item.vehicleName || "—");
    const contractText = item.isLegalEntity
      ? (item.contractName || "Основной договор")
      : (item.contractName || "Основной договор");
    const { name: vName, plate } = splitRepairVehicleName(buyerText);

    for (const col of cols) {
      const td = document.createElement("td");
      td.dataset.dgCell = col.key;
      if (col.align === "right") td.classList.add("dg-align-right");
      else if (col.align === "center") td.classList.add("dg-align-center");

      switch (col.key) {
        case "posted":
          td.append(postedStatusIcon(!item.cancelled, Boolean(item.cancelled)));
          break;
        case "payment":
          td.append(paymentStatusIcon(effectivePaymentStatusOf(item), paymentTooltipOf(item)));
          break;
        case "date":
          td.classList.add("dg-num-cell");
          td.textContent = formatLedgerDate(item.date, todayIso);
          td.title = item.date ? `${formatShortDate(item.date)} ${item.date.slice(11, 16)}` : "";
          break;
        case "number":
          td.classList.add("dg-num-cell");
          td.textContent = formatShortNumber(item.number) || item.number;
          td.title = item.number;
          break;
        case "docType": {
          const isWo = item.documentType === "workOrder";
          const tag = node("span", isWo ? "ЗН" : "Заказ", isWo ? "dg-doc-kind-tag is-wo" : "dg-doc-kind-tag");
          td.append(tag);
          break;
        }
        case "status": {
          const st = node("span", item.cancelled ? "Отменён" : "Завершён", item.cancelled ? "dg-status-pill is-attention" : "dg-status-text");
          td.append(st);
          break;
        }
        case "buyer": {
          const wrap = node("div", undefined, "dg-repairs-buyer-cell");
          wrap.append(node("span", vName || buyerText, "dg-ellipsis"));
          if (plate) wrap.append(node("span", plate, "dg-plate-tag"));
          if (item.documentType === "workOrder" && isOwnGoodsOnlyRow(item)) {
            const tag = node("span", "Ваши товары", "dg-own-goods-tag");
            tag.title = ownGoodsTitle(item);
            wrap.append(tag);
          }
          td.title = buyerText;
          td.append(wrap);
          break;
        }
        case "contract":
          td.textContent = contractText;
          td.title = contractText;
          break;
        case "total":
          td.classList.add("dg-num-cell");
          td.textContent = typeof item.total === "number" ? money.format(item.total) : "—";
          break;
        case "paid":
          td.classList.add("dg-num-cell");
          if (item.cancelled || item.paymentStatus === "cancelled") {
            td.textContent = "—";
            td.title = "Заказ отменён";
          } else if (item.paymentStatus === "paid") {
            td.textContent = "Оплачен";
            td.classList.add("dg-text-paid");
            td.title = paymentTooltipOf(item);
          } else if (item.amountDue != null) {
            td.textContent = money.format(item.amountDue);
            td.title = paymentTooltipOf(item);
          } else {
            td.textContent = "—";
          }
          break;
      }
      tr.append(td);
    }
    rowElById.set(item.documentId, tr);
    return tr;
  };

  const renderActive = () => {
    const { grid, cols } = ensureGrid("active");
    const todayIso = localDay(0);
    archiveSentinel.hidden = true;

    // Combine work orders + open customer orders (dedup by documentId just in case)
    const seen = new Set();
    const combined = [];
    for (const wo of latestWorkOrders) {
      if (!wo?.documentId || seen.has(wo.documentId)) continue;
      seen.add(wo.documentId);
      combined.push(normalizeActiveItem(wo, "workOrder"));
    }
    for (const co of latestCustomerOrders) {
      if (!co?.documentId || seen.has(co.documentId)) continue;
      seen.add(co.documentId);
      combined.push(normalizeActiveItem(co, "customerOrder"));
    }

    syncSelect(selStatus, combined.map((c) => c.status), "Все состояния", filters.status);
    syncSelect(selResponsible, combined.map((c) => c.responsibleFio), "Все ответственные", filters.responsible);

    const needle = (getSearchValue?.() || "").trim().toLocaleLowerCase("ru-RU");
    const cf = getClientFilter?.() || "all";
    const filtered = combined.filter((item) => {
      if (cf === "legal" && !item.isLegal) return false;
      if (cf === "individual" && item.isLegal) return false;
      if (filters.status && item.status !== filters.status) return false;
      if (filters.responsible && item.responsibleFio !== filters.responsible) return false;
      if (filters.payment && item.paymentStatus !== filters.payment) return false;
      if (filters.docKind && item._docKind !== filters.docKind) return false;
      if (filters.readiness) {
        if (item._docKind !== "workOrder") return false;
        if (readinessToneOf(item.goodsReadiness) !== filters.readiness) return false;
      }
      if (needle) {
        const hay = [
          item.buyer, item.contract, item.number, item.status, item.responsibleFio, item.contactName, item.contactPhone,
        ].join(" ");
        if (!matchesVehicleSynonymQuery(hay, needle)) return false;
      }
      return true;
    });

    const sortCmp = (a, b) => {
      const cmp = compareGridValues(activeSortValue(a, activeSort.key), activeSortValue(b, activeSort.key), activeSort.dir);
      return cmp !== 0 ? cmp : compareGridValues(a.documentId, b.documentId, "asc");
    };

    const legal = filtered.filter((i) => i.isLegal).sort(sortCmp);
    const individual = filtered.filter((i) => !i.isLegal).sort(sortCmp);
    const showGroups = cf === "all" && legal.length > 0 && individual.length > 0;
    visibleActiveRows = showGroups ? [...legal, ...individual] : [...filtered].sort(sortCmp);

    rowElById = new Map();
    const frag = document.createDocumentFragment();
    if (!visibleActiveRows.length) {
      const tr = node("tr", undefined, "dg-empty-row");
      const td = document.createElement("td");
      td.colSpan = cols.length;
      td.textContent = combined.length
        ? "По текущим фильтрам заказ-наряды и заказы не найдены."
        : "Активных заказ-нарядов и заказов покупателя пока нет.";
      tr.append(td);
      frag.append(tr);
    } else if (showGroups) {
      frag.append(buildGroupRow("Юр. лица", legal.length, cols.length, false));
      for (const item of legal) frag.append(buildActiveRow(item, cols, todayIso));
      frag.append(buildGroupRow("Физ. лица", individual.length, cols.length, true));
      for (const item of individual) frag.append(buildActiveRow(item, cols, todayIso));
    } else {
      for (const item of visibleActiveRows) frag.append(buildActiveRow(item, cols, todayIso));
    }
    grid.tbody.replaceChildren(frag);

    // Prune stale selection
    const validIds = new Set(visibleActiveRows.map((r) => r.documentId));
    for (const id of [...selectedIds]) {
      if (!validIds.has(id)) selectedIds.delete(id);
    }
    if (!selectedIds.size && visibleActiveRows.length) {
      const firstContact = visibleActiveRows.find((r) => r.contactName || r.contactPhone) || visibleActiveRows[0];
      selectedIds.add(firstContact.documentId);
      lastSelectedId = firstContact.documentId;
    }
    syncSelectionDom();

    const woCount = visibleActiveRows.filter((r) => r._docKind === "workOrder").length;
    const coCount = visibleActiveRows.length - woCount;
    const countLabel = coCount > 0
      ? `Документов: ${visibleActiveRows.length} (ЗН: ${woCount}, Заказов: ${coCount})`
      : `Заказ-нарядов: ${visibleActiveRows.length}`;
    countMeta.textContent = visibleActiveRows.length !== combined.length
      ? `${countLabel} из ${combined.length}`
      : countLabel;

    let totalMinor = 0;
    let hasAnyTotal = false;
    for (const r of visibleActiveRows) {
      if (typeof r.total === "number") {
        totalMinor += Math.round(r.total * 100);
        hasAnyTotal = true;
      }
    }
    sumMeta.textContent = hasAnyTotal ? `Итого: ${money.format(totalMinor / 100)} ₽` : "";
    navCluster.setDisabled(!visibleActiveRows.length);
  };

  const renderArchive = () => {
    const { grid, cols } = ensureGrid("archive");
    const todayIso = localDay(0);
    const sortCmp = (a, b) => compareGridValues(archiveSortValue(a, archiveSort.key), archiveSortValue(b, archiveSort.key), archiveSort.dir);
    visibleArchiveRows = [...latestArchiveItems].sort(sortCmp);

    rowElById = new Map();
    const frag = document.createDocumentFragment();
    if (!visibleArchiveRows.length) {
      const tr = node("tr", undefined, "dg-empty-row");
      const td = document.createElement("td");
      td.colSpan = cols.length;
      td.textContent = latestArchiveLoading
        ? "Загрузка архива из 1С…"
        : "По текущему отбору завершённых заказов не найдено.";
      tr.append(td);
      frag.append(tr);
    } else {
      for (const item of visibleArchiveRows) frag.append(buildArchiveRow(item, cols, todayIso));
    }
    grid.tbody.replaceChildren(frag);
    archiveSentinel.hidden = !latestArchiveHasMore;
    archiveSentinel.textContent = latestArchiveLoading && visibleArchiveRows.length > 0 ? "Загружаем ещё…" : "";

    const validIds = new Set(visibleArchiveRows.map((r) => r.documentId));
    for (const id of [...selectedIds]) {
      if (!validIds.has(id)) selectedIds.delete(id);
    }
    syncSelectionDom();

    countMeta.textContent = typeof latestArchiveTotal === "number"
      ? `Показано: ${visibleArchiveRows.length} из ${latestArchiveTotal}`
      : `Документов: ${visibleArchiveRows.length}`;
    let totalMinor = 0;
    for (const r of visibleArchiveRows) {
      if (typeof r.total === "number") totalMinor += Math.round(r.total * 100);
    }
    sumMeta.textContent = visibleArchiveRows.length ? `Сумма показанных: ${money.format(totalMinor / 100)} ₽` : "";
    navCluster.setDisabled(!visibleArchiveRows.length);
  };

  const render = () => {
    if (!isPcVisible()) return;
    syncToolbarUi();
    syncRailUi();
    const mode = getMode?.() === "archive" ? "archive" : "active";
    if (mode === "archive") renderArchive();
    else renderActive();
  };

  const setFeedback = (text, tone = "") => {
    banner.textContent = text || "";
    if (tone) banner.dataset.tone = tone;
    else delete banner.dataset.tone;
  };

  const openColumnsSettings = () => {
    const isArch = getMode?.() === "archive";
    const defaultCols = isArch ? ARCHIVE_DEFAULT_COLS : ACTIVE_DEFAULT_COLS;
    const prefs = isArch ? archiveColPrefs : activeColPrefs;
    const prefix = isArch ? ARCHIVE_COL_PREFS_PREFIX : ACTIVE_COL_PREFS_PREFIX;
    const byKey = new Map(defaultCols.map((c) => [c.key, c]));
    const items = prefs.order
      .map((k) => byKey.get(k))
      .filter(Boolean)
      .map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) }));
    const defaultItems = defaultCols.map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) }));
    openColumnOrderDialog({
      title: isArch ? "Колонки архива" : "Колонки заказ-нарядов",
      items,
      defaultItems,
      hiddenIds: prefs.hidden,
      onApply: (next) => {
        if (isArch) archiveColPrefs = next;
        else activeColPrefs = next;
        saveColPrefs(prefix, next);
        currentGridMode = "";
        render();
      },
    });
  };

  // --- Wire Events ---
  document.addEventListener("repair-status-lock-changed", (event) => {
    const detail = event?.detail;
    if (!detail?.documentId) return;
    const targetId = String(detail.documentId).toLowerCase();
    let changed = false;
    const patchList = (list) => {
      for (const row of list) {
        if (String(row?.documentId || "").toLowerCase() !== targetId) continue;
        row.statusLocked = Boolean(detail.statusLocked);
        row.statusLock = detail.statusLock ?? null;
        changed = true;
      }
    };
    patchList(latestWorkOrders);
    patchList(latestCustomerOrders);
    if (changed) render();
  });
  modeActiveBtn.onclick = () => setMode?.("active");
  modeArchiveBtn.onclick = () => {
    if (getCanViewArchive && !getCanViewArchive()) return;
    setMode?.("archive");
  };

  resetActiveBtn.onclick = () => {
    filters.status = filters.responsible = filters.payment = filters.readiness = filters.docKind = "";
    selStatus.setValue("");
    selResponsible.setValue("");
    selPayment.setValue("");
    selReadiness.setValue("");
    selDocKind.setValue("");
    if (getClientFilter?.() !== "all") setClientFilter?.("all");
    else render();
  };

  // Global dismiss for context menu
  document.addEventListener("pointerdown", (e) => {
    if (ctxCtrl.isOpen() && !ctxCtrl.el.contains(e.target)) ctxCtrl.close();
  }, true);

  attachPcListKeyboardNav({
    isActive: () => isPcVisible() && shell.isConnected && !shell.closest("[hidden]"),
    moveSelection: (dir) => { moveSelection(dir); },
    openSelected: () => {
      const id = lastSelectedId || [...selectedIds][0];
      if (!id) return false;
      openItemById(id);
      return true;
    },
    onDelete: () => {
      const ordPerms = resolveOrderPerms();
      const canDel = Boolean(getAuthUser?.()?.isAdmin) || (Boolean(ordPerms?.canEditOrders) && !ordPerms?.forbidDeletionMark);
      if (!canDel || selectedIds.size === 0) return false;
      const targets = currentRowList().filter((r) => selectedIds.has(r.documentId));
      if (!targets.length) return false;
      void runBatchDocAction("toggleDeletionMark", targets);
      return true;
    },
    onSelectAll: () => {
      const rows = currentRowList();
      if (!rows.length) return false;
      selectedIds.clear();
      for (const r of rows) selectedIds.add(r.documentId);
      lastSelectedId = rows[rows.length - 1].documentId;
      syncSelectionDom();
      return true;
    },
  });

  shell.addEventListener("keydown", (e) => {
    if (!isPcVisible() || shell.closest("[hidden]")) return;
    if (e.target.closest("input, select, textarea")) return;
    if (e.key === "Escape") {
      if (ctxCtrl.isOpen()) { e.preventDefault(); ctxCtrl.close(); }
    } else if (e.altKey && !e.ctrlKey && !e.metaKey && selectedIds.size > 0
      && (getAuthUser?.()?.isAdmin || getCanChangeStatus?.())) {
      if (e.code === "KeyY") {
        e.preventDefault();
        const targets = currentRowList().filter((r) => selectedIds.has(r.documentId));
        if (targets.length) {
          void runBatchSetState({ items: targets, completionVariant: "success", label: "Завершен успешно" });
        }
      } else if (e.code === "KeyN") {
        e.preventDefault();
        const targets = currentRowList().filter((r) => selectedIds.has(r.documentId));
        if (targets.length) {
          void runBatchSetState({ items: targets, completionVariant: "cancelled", label: "Отменен" });
        }
      }
    }
  });

  // Infinite scroll for Archive via IntersectionObserver (no "Показать ещё" button!)
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && getMode?.() === "archive" && latestArchiveHasMore && !latestArchiveLoading) {
        onLoadMoreArchive?.();
      }
    }, { root: scrollWrap, rootMargin: "240px 0px" }).observe(archiveSentinel);
  }

  return {
    updateActiveData({ workOrders, customerOrders }) {
      if (Array.isArray(workOrders)) latestWorkOrders = workOrders;
      if (Array.isArray(customerOrders)) latestCustomerOrders = customerOrders;
      render();
    },
    updateArchiveData({ items, totalCount, hasMore, loading }) {
      if (Array.isArray(items)) latestArchiveItems = items;
      if (totalCount !== undefined) latestArchiveTotal = totalCount;
      if (typeof hasMore === "boolean") latestArchiveHasMore = hasMore;
      if (typeof loading === "boolean") latestArchiveLoading = loading;
      render();
    },
    setBusy(busy) {
      latestBusy = Boolean(busy);
      moreBtn.setRefreshDisabled(latestBusy);
    },
    setFeedback,
    sync: render,
    resetForAuth() {
      activeColPrefs = loadColPrefs(ACTIVE_COL_PREFS_PREFIX, ACTIVE_DEFAULT_COLS);
      archiveColPrefs = loadColPrefs(ARCHIVE_COL_PREFS_PREFIX, ARCHIVE_DEFAULT_COLS);
      currentGridMode = "";
      selectedIds.clear();
      lastSelectedId = "";
      latestWorkOrders = [];
      latestCustomerOrders = [];
      latestArchiveItems = [];
      render();
    },
  };
}
