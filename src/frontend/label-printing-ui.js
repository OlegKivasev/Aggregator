// ============================================================================
// Label & Price Tag Printing Form ("Печать этикеток и ценников")
// Ported from 1C extension DataProcessors/ПечатьЭтикетокИЦенниковБПО
// Built on Unified 1C PC UI Kit (onec-ui-kit.js + documents.css).
// ============================================================================

import {
  ICONS,
  attachManualTableColumnResizers,
  attachPcCellEditTrigger,
  attachPcListKeyboardNav,
  attachPcRowSelectionGuard,
  attachPcSelectAllShortcut,
  attachPcTableEmptyContextMenu,
  applyPcRowSelectionClick,
  compareGridValues,
  copyText,
  createContextMenu,
  createFormCloseButton,
  createListNavCluster,
  createMoreMenuButton,
  createPersistedFormDraft,
  createTableActionButton,
  createTableToolbar,
  createToolbarSearch,
  createUiKitSelect,
  dgConfirmDialog,
  getCachedGlobalFormLayout,
  hasActiveTextSelectionIn,
  isPcDesktopWorkspace,
  loadDgStretch,
  loadDgWidths,
  loadGlobalFormLayoutsOnce,
  money,
  node,
  openColumnOrderDialog,
  playScanErrorSound,
  positionFloatingDropdown,
  qtyFmt,
  saveDgStretch,
  saveDgWidths,
  showDocPostingOverlay,
  stepPcRowCellEditor,
  svgIcon,
  syncAutoHideEmptyContainer,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-31";
import { createHidBarcodeScanner, normalizeScannedBarcode } from "./hid-barcode-scanner.js";
import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { applyStockIndication, stockColumnHeader, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { catalogueUrl, openProductCard, productCardButton } from "./product-card.js?v=pcard-redesign-3";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js?v=oil-3";

const FORM_KEY = "autoservice.labelPrintCols.v1";
const TABLE_ID = "label-printing-goods";
const SCAN_DEDUP_MS = 300; // Matches 1C extension АС_ЭтоПовторноеОповещениеДобавленияПоШтрихкоду (0.3s)
const BARCODE_POLL_DELAYS_MS = [150, 250, 400, 650];

const ALL_COLUMNS = [
  { key: "selected", label: "Выбран", defaultWidth: 66, minWidth: 48, defaultVisible: true, defaultStretch: false, align: "center", sortable: false },
  { key: "name", label: "Номенклатура", defaultWidth: 280, minWidth: 160, defaultVisible: true, defaultStretch: true, align: "left", sortable: true },
  { key: "article", label: "Артикул", defaultWidth: 132, minWidth: 80, defaultVisible: true, defaultStretch: false, align: "left", sortable: true },
  { key: "unit", label: "Ед. изм.", defaultWidth: 78, minWidth: 56, defaultVisible: true, defaultStretch: false, align: "center", sortable: true },
  { key: "barcode", label: "Штрихкод", defaultWidth: 146, minWidth: 96, defaultVisible: true, defaultStretch: false, align: "left", sortable: true },
  { key: "price", label: "Цена", defaultWidth: 96, minWidth: 68, defaultVisible: true, defaultStretch: false, align: "right", sortable: true },
  { key: "template", label: "Шаблон печати", defaultWidth: 168, minWidth: 100, defaultVisible: true, defaultStretch: false, align: "left", sortable: true },
  { key: "quantity", label: "Количество", defaultWidth: 96, minWidth: 68, defaultVisible: true, defaultStretch: false, align: "right", sortable: true },
  { key: "line", label: "№", defaultWidth: 44, minWidth: 34, defaultVisible: false, defaultStretch: false, align: "center", sortable: false },
  { key: "party", label: "Партия", defaultWidth: 128, minWidth: 72, defaultVisible: false, defaultStretch: false, align: "left", sortable: true },
  { key: "series", label: "Серия", defaultWidth: 128, minWidth: 72, defaultVisible: false, defaultStretch: false, align: "left", sortable: true },
  { key: "stock", label: "Остаток", defaultWidth: 88, minWidth: 64, defaultVisible: false, defaultStretch: false, align: "center", sortable: true },
];

const COL_BY_KEY = new Map(ALL_COLUMNS.map((c) => [c.key, c]));
const DEFAULT_ORDER = ALL_COLUMNS.map((c) => c.key);
const DEFAULT_HIDDEN = ALL_COLUMNS.filter((c) => !c.defaultVisible).map((c) => c.key);

const EDITABLE_KEYS = new Set(["unit", "barcode", "price", "template", "quantity", "party", "series"]);
const NUMERIC_EDIT_KEYS = new Set(["price", "quantity"]);

const availabilityOptions = [
  { value: "all", label: "Все" },
  { value: "available", label: "В наличии" },
  { value: "absent", label: "Нет в наличии" },
];

function userPrefsStorageKey() {
  const uid = window.aggregatorAuthState?.user?.id || "default";
  return `${FORM_KEY}.${uid}`;
}

function loadColPrefs() {
  const globalDef = getCachedGlobalFormLayout(FORM_KEY);
  try {
    const raw = localStorage.getItem(userPrefsStorageKey());
    const parsed = raw ? JSON.parse(raw) : null;
    const source = parsed && typeof parsed === "object" ? parsed : (globalDef || null);
    if (!source) {
      return { order: [...DEFAULT_ORDER], hidden: [...DEFAULT_HIDDEN], labels: {} };
    }
    const order = Array.isArray(source.order)
      ? source.order.filter((k) => COL_BY_KEY.has(k))
      : [];
    for (const k of DEFAULT_ORDER) if (!order.includes(k)) order.push(k);
    const hidden = Array.isArray(source.hidden)
      ? source.hidden.filter((k) => COL_BY_KEY.has(k))
      : [...DEFAULT_HIDDEN];
    const labels = source.labels && typeof source.labels === "object" ? { ...source.labels } : {};
    return { order, hidden, labels };
  } catch {
    return { order: [...DEFAULT_ORDER], hidden: [...DEFAULT_HIDDEN], labels: {} };
  }
}

function saveColPrefs(prefs) {
  try {
    if (!prefs) localStorage.removeItem(userPrefsStorageKey());
    else localStorage.setItem(userPrefsStorageKey(), JSON.stringify({
      order: prefs.order || [],
      hidden: prefs.hidden || [],
      labels: prefs.labels || {},
    }));
  } catch { /* ignore */ }
}

function firstBarcode(product) {
  if (typeof product?.barcode === "string" && product.barcode.trim()) return product.barcode.trim();
  if (Array.isArray(product?.barcodes)) {
    for (const bc of product.barcodes) {
      if (typeof bc === "string" && bc.trim()) return bc.trim();
    }
  }
  return "";
}

function extractProductPrice(product) {
  if (typeof product?.price === "number" && Number.isFinite(product.price)) return product.price;
  if (product?.price && typeof product.price.amount === "number" && Number.isFinite(product.price.amount)) {
    return product.price.amount;
  }
  if (product?.prices?.retail && typeof product.prices.retail.amount === "number") {
    return product.prices.retail.amount;
  }
  if (product?.prices?.retailCashless && typeof product.prices.retailCashless.amount === "number") {
    return product.prices.retailCashless.amount;
  }
  return null;
}

function extractProductUnit(product) {
  const unit = product?.unit || product?.price?.unit || product?.statistics?.unit || "";
  return typeof unit === "string" && unit.trim() ? unit.trim() : "шт";
}

function formatPriceCell(value) {
  return value === null || value === undefined || !Number.isFinite(Number(value))
    ? ""
    : money.format(Number(value));
}

function normalizeQuery(value) {
  return String(value ?? "").normalize("NFC").trim().toLocaleLowerCase("ru-RU");
}

function parsePositiveIntOrZero(raw) {
  const cleaned = String(raw ?? "").replace(",", ".").replace(/\s+/g, "").trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function parsePriceNumber(raw) {
  const cleaned = String(raw ?? "").replace(",", ".").replace(/\s+/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 100) / 100;
}

// 1C extension rule: ПроверитьВозможностьВыбораТовара (quantity > 0; template is optional in UI-mockup stage)
function canSelectRowForPrint(row) {
  return Number(row?.quantity) > 0;
}

async function lookupProductByBarcode(barcode, signal) {
  const startRes = await fetch("/api/nomenclature/lookups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ barcode }),
    cache: "no-store",
    signal,
  });
  const startJson = await startRes.json().catch(() => null);
  if (!startRes.ok) {
    throw new Error(startJson?.message || "Не удалось выполнить поиск по штрихкоду.");
  }
  let lookup = startJson?.lookup;
  if (!lookup?.id) throw new Error("Некорректный ответ поиска по штрихкоду.");

  let attempt = 0;
  while (lookup.status === "pending") {
    const delay = BARCODE_POLL_DELAYS_MS[Math.min(attempt, BARCODE_POLL_DELAYS_MS.length - 1)];
    attempt += 1;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, delay);
      if (signal) {
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      }
    });
    const pollRes = await fetch(`/api/nomenclature/lookups/${encodeURIComponent(lookup.id)}`, {
      cache: "no-store",
      signal,
    });
    const pollJson = await pollRes.json().catch(() => null);
    if (!pollRes.ok) {
      throw new Error(pollJson?.message || "Ошибка получения результата поиска по штрихкоду.");
    }
    lookup = pollJson?.lookup;
    if (!lookup) break;
  }

  if (lookup?.status === "found" && Array.isArray(lookup.products) && lookup.products.length > 0) {
    return lookup.products.map((p) => ({
      id: p.id,
      name: p.name,
      article: p.article || "",
      barcodes: [barcode],
      barcode,
      unit: extractProductUnit(p),
      price: extractProductPrice(p),
      quantity: p.statistics?.stockWithOrders ?? 0,
      stockDetails: null,
    }));
  }

  // Fallback to stock search by exact barcode/article text in case barcode is stored as article or secondary code
  const stockParams = new URLSearchParams({ details: "1", availability: "all", q: barcode });
  const stockRes = await fetch(`/api/nomenclature/stock?${stockParams.toString()}`, {
    cache: "no-store",
    signal,
  });
  const stockJson = await stockRes.json().catch(() => null);
  if (stockRes.ok && Array.isArray(stockJson?.products) && stockJson.products.length > 0) {
    const exact = stockJson.products.filter((p) =>
      (Array.isArray(p.barcodes) && p.barcodes.some((b) => String(b).trim() === barcode))
      || String(p.article || "").trim().toLowerCase() === barcode.toLowerCase(),
    );
    const list = exact.length > 0 ? exact : (stockJson.products.length === 1 ? stockJson.products : []);
    if (list.length > 0) {
      return list.map((p) => ({
        id: p.id,
        name: p.name,
        article: p.article || "",
        barcodes: p.barcodes || [],
        barcode: firstBarcode(p) || barcode,
        unit: extractProductUnit(p),
        price: extractProductPrice(p),
        quantity: p.quantity ?? 0,
        stockDetails: p.stockDetails || null,
        replacements: p.replacements || [],
      }));
    }
  }

  return [];
}

/**
 * Modal dialog "Подбор номенклатуры" matching 1C screenshot 3:
 * - Top basket of selected items with Quantity editing & "Перенести в документ", "Очистить", "Показать в списке", "свернуть"
 * - Filters block ("Остатки", "Цены") with UI Kit selects
 * - Command bar ("Создать", barcode lookup, search input)
 * - Live nomenclature stock table (Наименование, Артикул, Остаток О/З, Поступление О/З, Штрихкод, Цена) with infinite scroll
 */
function createNomenclaturePickerModal({ onTransfer, onBarcodeRequest }) {
  const dialog = document.createElement("dialog");
  dialog.className = "lp-picker-dialog";
  dialog.setAttribute("aria-label", "Подбор номенклатуры");

  const incomingPopover = createIncomingPopover(document.body, "lp-picker-incoming-popover", productCardButton, catalogueUrl);

  let isOpen = false;
  let basketCollapsed = false;
  let basketItems = []; // { key, productId, name, article, unit, barcode, price, quantity, stock, stockDetails, replacements }
  let selectedBasketKey = null;

  let stockRows = [];
  const selectedStockIds = new Set();
  let anchorStockId = null;
  let focusStockId = null;
  let nextCursor = null;
  let hasMore = false;
  let loading = false;
  let fetchController = null;
  let searchTimer = null;

  let availabilityEnabled = true;
  let availabilityValue = "all";
  let priceEnabled = true;
  let priceTypeValue = "";
  let cachedPriceTypes = [];
  let currentQuery = "";

  // Header
  const header = node("header", undefined, "lp-picker__header");
  const titleEl = node("h2", "Подбор номенклатуры", "lp-picker__title");
  const closeBtn = createFormCloseButton({
    title: "Закрыть подбор",
    ariaLabel: "Закрыть подбор номенклатуры",
    onClick: () => close(),
  });
  header.append(titleEl, closeBtn);

  const body = node("div", undefined, "lp-picker__body");

  // --- 1. Top basket (auto-hidden via UI Kit rule when empty) ---
  const basketWrap = node("div", undefined, "lp-basket dg-auto-hide-empty");
  basketWrap.hidden = true;
  const basketScroll = node("div", undefined, "lp-basket__scroll");
  const basketTable = node("table", undefined, "dg-table lp-basket__table");
  basketTable.innerHTML = `
    <colgroup>
      <col style="width: auto">
      <col style="width: 132px">
      <col style="width: 96px">
      <col style="width: 68px">
      <col style="width: 98px">
      <col style="width: 36px">
    </colgroup>
    <thead>
      <tr>
        <th>Номенклатура</th>
        <th>Артикул</th>
        <th class="lp-col-num">Количество</th>
        <th class="lp-col-center">Ед.</th>
        <th class="lp-col-num">Цена</th>
        <th></th>
      </tr>
    </thead>
    <tbody></tbody>
  `;
  const basketTbody = basketTable.querySelector("tbody");
  basketScroll.append(basketTable);

  const basketBar = node("div", undefined, "lp-basket__bar");
  const basketActions = node("div", undefined, "lp-basket__actions");
  const transferBtn = createTableActionButton({
    label: "Перенести в документ",
    variant: "primary",
    onClick: () => {
      if (!basketItems.length) return;
      onTransfer(basketItems.map((item) => ({ ...item })));
      basketItems = [];
      selectedBasketKey = null;
      renderBasket();
      close();
    },
  });
  const clearBasketBtn = createTableActionButton({
    label: "Очистить",
    variant: "outline",
    onClick: () => {
      basketItems = [];
      selectedBasketKey = null;
      renderBasket();
      syncListBasketMarks();
    },
  });
  const showInListBtn = createTableActionButton({
    label: "Показать в списке",
    variant: "outline",
    onClick: () => {
      const item = basketItems.find((b) => b.key === selectedBasketKey) || basketItems[0];
      if (!item) return;
      const existingTr = listTbody.querySelector(`tr[data-product-id="${CSS.escape(item.productId)}"]`);
      if (existingTr) {
        selectedStockIds.clear();
        selectedStockIds.add(item.productId);
        anchorStockId = item.productId;
        focusStockId = item.productId;
        syncListSelection();
        existingTr.scrollIntoView({ block: "center" });
        return;
      }
      // Search for it in the list
      const term = item.article || item.name;
      if (term) {
        searchCtrl.setValue(term);
        currentQuery = term;
        void loadStockPage({ reset: true });
      }
    },
  });
  basketActions.append(transferBtn, clearBasketBtn, showInListBtn);

  const basketMeta = node("div", undefined, "lp-basket__meta");
  const basketSummary = node("span", "0 на сумму 0,00");
  const toggleBasketBtn = node("button", "свернуть", "lp-basket__toggle");
  toggleBasketBtn.type = "button";
  toggleBasketBtn.addEventListener("click", () => {
    basketCollapsed = !basketCollapsed;
    basketWrap.classList.toggle("is-collapsed", basketCollapsed);
    toggleBasketBtn.textContent = basketCollapsed ? "развернуть" : "свернуть";
  });
  basketMeta.append(basketSummary, toggleBasketBtn);
  basketBar.append(basketActions, basketMeta);
  basketWrap.append(basketScroll, basketBar);

  // --- 2. Filters block (1C style) ---
  const filtersDetails = document.createElement("details");
  filtersDetails.className = "lp-picker-filters";
  filtersDetails.open = true;
  const filtersSummary = node("summary", "▾ Фильтры", "lp-picker-filters__summary");
  filtersDetails.addEventListener("toggle", () => {
    filtersSummary.textContent = filtersDetails.open ? "▾ Фильтры" : "▸ Фильтры";
  });

  const filtersRow = node("div", undefined, "lp-picker-filters__row");

  // Availability filter
  const availWrap = node("label", undefined, "lp-picker-filter-item");
  const availCheck = document.createElement("input");
  availCheck.type = "checkbox";
  availCheck.className = "lp-check-input";
  availCheck.checked = availabilityEnabled;
  const availSelect = createUiKitSelect({
    ariaLabel: "Фильтр по остаткам",
    options: availabilityOptions,
    value: availabilityValue,
    onChange: (val) => {
      availabilityValue = val;
      if (availabilityEnabled) void loadStockPage({ reset: true });
    },
  });
  availCheck.addEventListener("change", () => {
    availabilityEnabled = availCheck.checked;
    availSelect.setDisabled(!availabilityEnabled);
    void loadStockPage({ reset: true });
  });
  availWrap.append(availCheck, node("span", "Остатки"), availSelect.el);

  // Prices filter
  const priceWrap = node("label", undefined, "lp-picker-filter-item");
  const priceCheck = document.createElement("input");
  priceCheck.type = "checkbox";
  priceCheck.className = "lp-check-input";
  priceCheck.checked = priceEnabled;
  const priceTypeSelect = createUiKitSelect({
    ariaLabel: "Вид цен",
    options: [{ value: "", label: "Розничная (по умолчанию)" }],
    value: "",
    onChange: (val) => {
      priceTypeValue = val;
      if (priceEnabled) void loadStockPage({ reset: true });
    },
  });
  priceCheck.addEventListener("change", () => {
    priceEnabled = priceCheck.checked;
    priceTypeSelect.setDisabled(!priceEnabled);
    syncPickerPriceColumn();
    void loadStockPage({ reset: true });
  });
  priceWrap.append(priceCheck, node("span", "Цены"), priceTypeSelect.el);

  filtersRow.append(availWrap, priceWrap);
  filtersDetails.append(filtersSummary, filtersRow);

  // --- 3. Picker list toolbar & table ---
  const listWrap = node("div", undefined, "lp-picker__list-wrap");

  const createBtn = createTableActionButton({
    label: "Создать",
    icon: ICONS.plus,
    title: "Создать новый товар в 1С",
    onClick: () => {
      openCreateNomenclatureDialog({
        initialQuery: currentQuery,
        trigger: createBtn,
        onCreated: (created) => {
          if (!created?.id) return;
          addToBasket({
            id: created.id,
            name: created.name,
            article: created.article || "",
            barcodes: created.barcode ? [created.barcode] : [],
            unit: created.unit || "шт",
            price: created.price ?? null,
            quantity: 0,
          });
          void loadStockPage({ reset: true });
        },
      });
    },
  });

  const pickerBarcodeBtn = createTableActionButton({
    icon: ICONS.barcode,
    iconOnly: true,
    title: "Найти по штрихкоду (F7)",
    ariaLabel: "Найти по штрихкоду",
    onClick: () => {
      onBarcodeRequest?.({
        onFound: (product) => {
          addToBasket(product);
        },
      });
    },
  });

  const searchCtrl = createToolbarSearch({
    placeholder: "Поиск по названию, артикулу, ШК…",
    ariaLabel: "Поиск номенклатуры",
    className: "lp-picker__search-wrap",
    onInput: (val) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        currentQuery = val.trim();
        void loadStockPage({ reset: true });
      }, 240);
    },
    onClear: () => {
      clearTimeout(searchTimer);
      currentQuery = "";
      void loadStockPage({ reset: true });
    },
  });
  searchCtrl.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      clearTimeout(searchTimer);
      currentQuery = searchCtrl.input.value.trim();
      void loadStockPage({ reset: true });
    }
  });

  const addSelectedBtn = createTableActionButton({
    label: "Добавить в подбор",
    icon: ICONS.plus,
    variant: "primary",
    title: "Добавить выделенные товары в подбор (Enter)",
    onClick: () => addSelectedToBasket(),
  });
  addSelectedBtn.id = "lp-picker-add-selected-btn";
  addSelectedBtn.hidden = true;

  const pickerToolbar = createTableToolbar({
    left: [createBtn, pickerBarcodeBtn, addSelectedBtn],
    right: [searchCtrl.el],
  });

  const listScroll = node("div", undefined, "dg-scroll dg-doc-scroll lp-picker__scroll");
  const listTable = node("table", undefined, "dg-table lp-picker__table");
  const listThead = document.createElement("thead");
  const listHeadTr = document.createElement("tr");
  const thPickerName = node("th", "Наименование");
  const thPickerArticle = node("th", "Артикул");
  const thPickerStock = node("th", undefined, "lp-col-split");
  thPickerStock.append(stockColumnHeader("Остаток"));
  const thPickerIncoming = node("th", undefined, "lp-col-split");
  thPickerIncoming.append(stockColumnHeader("Поступление"));
  const thPickerBarcode = node("th", "Штрихкод");
  const thPickerPrice = node("th", "Цена", "lp-col-num");
  thPickerPrice.dataset.pickerPriceTh = "1";
  listHeadTr.append(thPickerName, thPickerArticle, thPickerStock, thPickerIncoming, thPickerBarcode, thPickerPrice);
  listThead.append(listHeadTr);
  const listTbody = document.createElement("tbody");
  listTable.append(listThead, listTbody);

  attachManualTableColumnResizers(listTable, "label-printing-picker", [
    { th: thPickerName, key: "name", label: "Наименование", minWidth: 220, stretch: true },
    { th: thPickerArticle, key: "article", label: "Артикул", width: 145, minWidth: 80, stretch: false },
    { th: thPickerStock, key: "stock", label: "Остаток", width: 96, minWidth: 80, stretch: false },
    { th: thPickerIncoming, key: "incoming", label: "Поступление", width: 112, minWidth: 104, stretch: false },
    { th: thPickerBarcode, key: "barcode", label: "Штрихкод", width: 148, minWidth: 96, stretch: false },
    { th: thPickerPrice, key: "price", label: "Цена", width: 102, minWidth: 72, stretch: false },
  ], { title: "Ширина столбцов — Подбор номенклатуры" });
  attachPcRowSelectionGuard(listTable);

  const priceColEl = listTable.querySelector('colgroup col[data-dg-col="price"]');
  const priceThEl = thPickerPrice;
  const sentinel = node("div");
  sentinel.style.height = "1px";
  listScroll.append(listTable, sentinel);

  listWrap.append(pickerToolbar.el, listScroll);

  // Picker footer with status + 1C list nav cluster
  const pickerFooter = node("div", undefined, "lp-picker__footer");
  const pickerStatus = node("span", "Двойной клик, Enter или Shift/Ctrl + клик добавляет товары в подбор.", "lp-picker__status");
  const pickerNav = createListNavCluster({
    onTop: () => {
      if (!stockRows.length) return;
      selectedStockIds.clear();
      selectedStockIds.add(stockRows[0].id);
      anchorStockId = stockRows[0].id;
      focusStockId = stockRows[0].id;
      syncListSelection();
      listScroll.scrollTop = 0;
    },
    onUp: () => moveStockSelection(-1),
    onDown: () => moveStockSelection(1),
    onEnd: () => {
      if (!stockRows.length) return;
      const last = stockRows[stockRows.length - 1];
      selectedStockIds.clear();
      selectedStockIds.add(last.id);
      anchorStockId = last.id;
      focusStockId = last.id;
      syncListSelection();
      listScroll.scrollTop = listScroll.scrollHeight;
    },
  });
  pickerFooter.append(pickerStatus, pickerNav.el);

  const pickerCtxMenu = createContextMenu();

  body.append(basketWrap, filtersDetails, listWrap, pickerFooter);
  dialog.append(header, body, pickerCtxMenu.el);
  document.body.append(dialog);

  const syncPickerPriceColumn = () => {
    if (priceColEl) priceColEl.style.display = priceEnabled ? "" : "none";
    if (priceThEl) priceThEl.hidden = !priceEnabled;
    for (const td of listTbody.querySelectorAll("td[data-picker-price-td]")) {
      td.hidden = !priceEnabled;
    }
  };

  const renderBasket = () => {
    const visible = syncAutoHideEmptyContainer(basketWrap, basketItems.length, { hasTriggerInside: false });
    if (!visible) {
      basketCollapsed = false;
      basketWrap.classList.remove("is-collapsed");
      toggleBasketBtn.textContent = "свернуть";
      basketTbody.replaceChildren();
      transferBtn.disabled = true;
      clearBasketBtn.disabled = true;
      showInListBtn.disabled = true;
      basketSummary.textContent = "0 на сумму 0,00";
      return;
    }

    basketTbody.replaceChildren();
    let totalQty = 0;
    let totalSum = 0;
    for (const item of basketItems) {
      totalQty += Number(item.quantity) || 0;
      if (item.price !== null && Number.isFinite(Number(item.price))) {
        totalSum += (Number(item.quantity) || 0) * Number(item.price);
      }
      const tr = document.createElement("tr");
      tr.className = "dg-row";
      tr.dataset.basketKey = item.key;
      if (item.key === selectedBasketKey) tr.classList.add("is-selected");

      const tdName = node("td", item.name);
      tdName.title = item.name;
      const tdArt = node("td", item.article || "");
      tdArt.title = item.article || "";

      const tdQty = node("td");
      tdQty.style.textAlign = "right";
      const qtyInput = document.createElement("input");
      qtyInput.type = "number";
      qtyInput.min = "1";
      qtyInput.step = "1";
      qtyInput.value = String(item.quantity);
      qtyInput.className = "lp-basket__qty-input";
      qtyInput.dataset.basketQty = item.key;
      qtyInput.setAttribute("aria-label", `Количество: ${item.name}`);
      tdQty.append(qtyInput);

      const tdUnit = node("td", item.unit || "шт");
      tdUnit.style.textAlign = "center";

      const tdPrice = node("td", formatPriceCell(item.price) || "—");
      tdPrice.style.textAlign = "right";

      const tdDel = node("td");
      tdDel.style.textAlign = "center";
      const delBtn = node("button", "×", "lp-basket__remove");
      delBtn.type = "button";
      delBtn.dataset.basketRemove = item.key;
      delBtn.title = "Убрать из подбора";
      delBtn.setAttribute("aria-label", `Убрать ${item.name}`);
      tdDel.append(delBtn);

      tr.append(tdName, tdArt, tdQty, tdUnit, tdPrice, tdDel);
      basketTbody.append(tr);
    }

    transferBtn.disabled = false;
    clearBasketBtn.disabled = false;
    showInListBtn.disabled = false;
    basketSummary.textContent = `${qtyFmt.format(totalQty)} на сумму ${money.format(totalSum)}`;
  };

  const syncListBasketMarks = () => {
    const ids = new Set(basketItems.map((i) => i.productId));
    for (const tr of listTbody.querySelectorAll("tr[data-product-id]")) {
      tr.classList.toggle("is-in-basket", ids.has(tr.dataset.productId));
    }
  };

  const addProductsToBasket = (products, qtyDelta = 1) => {
    const list = Array.isArray(products) ? products.filter(Boolean) : [];
    if (!list.length) return;
    let lastKey = "";
    for (const product of list) {
      const key = product.id || `${product.name}::${product.article || ""}`;
      lastKey = key;
      const existing = basketItems.find((b) => b.key === key);
      if (existing) {
        existing.quantity = Math.max(1, (Number(existing.quantity) || 0) + qtyDelta);
      } else {
        basketItems.push({
          key,
          productId: product.id || "",
          name: product.name || "",
          article: product.article || "",
          unit: extractProductUnit(product),
          barcode: firstBarcode(product),
          price: extractProductPrice(product),
          quantity: Math.max(1, qtyDelta),
          stock: Number.isFinite(Number(product.quantity)) ? Number(product.quantity) : null,
          stockDetails: product.stockDetails || null,
          replacements: product.replacements || [],
        });
      }
    }
    renderBasket();
    syncListBasketMarks();
    if (lastKey) {
      const tr = basketTbody.querySelector(`tr[data-basket-key="${CSS.escape(lastKey)}"]`);
      tr?.scrollIntoView({ block: "nearest" });
    }
  };

  const addToBasket = (product, qtyDelta = 1) => {
    if (!product) return;
    addProductsToBasket([product], qtyDelta);
  };

  const addSelectedToBasket = () => {
    if (!selectedStockIds.size) return;
    const chosen = stockRows.filter((p) => selectedStockIds.has(p.id));
    if (!chosen.length) return;
    addProductsToBasket(chosen, 1);
  };

  basketTbody.addEventListener("click", (event) => {
    const removeBtn = event.target.closest("[data-basket-remove]");
    if (removeBtn) {
      const key = removeBtn.dataset.basketRemove;
      basketItems = basketItems.filter((b) => b.key !== key);
      if (selectedBasketKey === key) selectedBasketKey = basketItems[0]?.key || null;
      renderBasket();
      syncListBasketMarks();
      return;
    }
    const tr = event.target.closest("tr[data-basket-key]");
    if (tr) {
      selectedBasketKey = tr.dataset.basketKey;
      for (const row of basketTbody.querySelectorAll("tr[data-basket-key]")) {
        row.classList.toggle("is-selected", row.dataset.basketKey === selectedBasketKey);
      }
    }
  });

  basketTbody.addEventListener("input", (event) => {
    const input = event.target.closest("[data-basket-qty]");
    if (!input) return;
    const item = basketItems.find((b) => b.key === input.dataset.basketQty);
    if (!item) return;
    const parsed = parsePositiveIntOrZero(input.value);
    if (parsed !== null && parsed > 0) {
      item.quantity = parsed;
      let totalQty = 0;
      let totalSum = 0;
      for (const b of basketItems) {
        totalQty += Number(b.quantity) || 0;
        if (b.price !== null && Number.isFinite(Number(b.price))) {
          totalSum += (Number(b.quantity) || 0) * Number(b.price);
        }
      }
      basketSummary.textContent = `${qtyFmt.format(totalQty)} на сумму ${money.format(totalSum)}`;
    }
  });

  const syncListSelection = () => {
    for (const tr of listTbody.querySelectorAll("tr[data-product-id]")) {
      tr.classList.toggle("is-selected", selectedStockIds.has(tr.dataset.productId));
    }
    const count = selectedStockIds.size;
    addSelectedBtn.hidden = count === 0;
    const labelSpan = addSelectedBtn.querySelector("span:last-child");
    if (labelSpan) {
      labelSpan.textContent = count > 1 ? `Добавить выбранные (${count})` : "Добавить в подбор";
    }
  };

  const selectAllStockRows = () => {
    if (!stockRows.length) return;
    selectedStockIds.clear();
    for (const p of stockRows) selectedStockIds.add(p.id);
    if (!anchorStockId || !selectedStockIds.has(anchorStockId)) anchorStockId = stockRows[0].id;
    focusStockId = stockRows[stockRows.length - 1].id;
    syncListSelection();
  };

  const clearStockSelection = () => {
    selectedStockIds.clear();
    anchorStockId = null;
    focusStockId = null;
    syncListSelection();
  };

  const moveStockSelection = (delta, { extend = false } = {}) => {
    if (!stockRows.length) return;
    const curId = focusStockId || anchorStockId;
    const idx = stockRows.findIndex((p) => p.id === curId);
    const nextIdx = idx < 0
      ? (delta > 0 ? 0 : stockRows.length - 1)
      : Math.max(0, Math.min(stockRows.length - 1, idx + delta));
    const nextId = stockRows[nextIdx].id;
    if (extend && anchorStockId) {
      const anchorIdx = stockRows.findIndex((p) => p.id === anchorStockId);
      const from = anchorIdx < 0 ? nextIdx : Math.min(anchorIdx, nextIdx);
      const to = anchorIdx < 0 ? nextIdx : Math.max(anchorIdx, nextIdx);
      selectedStockIds.clear();
      for (let i = from; i <= to; i += 1) selectedStockIds.add(stockRows[i].id);
      focusStockId = nextId;
    } else {
      selectedStockIds.clear();
      selectedStockIds.add(nextId);
      anchorStockId = nextId;
      focusStockId = nextId;
    }
    syncListSelection();
    const tr = listTbody.querySelector(`tr[data-product-id="${CSS.escape(nextId)}"]`);
    tr?.scrollIntoView({ block: "nearest" });
  };

  const createStockRowEl = (product) => {
    const tr = document.createElement("tr");
    tr.className = "dg-row";
    tr.dataset.productId = product.id;
    if (selectedStockIds.has(product.id)) tr.classList.add("is-selected");
    if (basketItems.some((b) => b.productId === product.id)) tr.classList.add("is-in-basket");

    // Наименование
    const tdName = node("td");
    tdName.title = product.name;
    const nameWrap = node("span", undefined, "lp-picker__name-cell");
    nameWrap.append(svgIcon(ICONS.box, "lp-picker__name-icon"), node("span", product.name, "lp-picker__name-text"));
    tdName.append(nameWrap);

    // Артикул
    const tdArt = node("td", product.article || "");
    tdArt.title = product.article || "";

    // Остаток О | З (unified UI Kit stockQuantity + applyStockIndication)
    const tdStock = node("td", undefined, "lp-col-center");
    tdStock.append(stockQuantity(product, product.quantity, incomingPopover, catalogueUrl(product)));
    applyStockIndication(tdStock, product, product.quantity);

    // Поступление О | З
    const tdInc = node("td", undefined, "lp-col-center");
    const incPair = node("div", undefined, "lp-picker__pair");
    const incOrig = Number(product.incoming?.original) || 0;
    const incRepl = Number(product.incoming?.replacement) || 0;
    incPair.append(
      node("span", incOrig > 0 ? qtyFmt.format(incOrig) : ""),
      node("span", incRepl > 0 ? qtyFmt.format(incRepl) : ""),
    );
    tdInc.append(incPair);

    // Штрихкод
    const bc = firstBarcode(product);
    const tdBc = node("td", bc);
    tdBc.title = bc;

    // Цена
    const tdPrice = node("td", formatPriceCell(extractProductPrice(product)) || "—", "lp-col-num");
    tdPrice.dataset.pickerPriceTd = "1";
    tdPrice.hidden = !priceEnabled;

    tr.append(tdName, tdArt, tdStock, tdInc, tdBc, tdPrice);
    return tr;
  };

  const renderStockRows = (append = false, newItems = []) => {
    if (!append) {
      listTbody.replaceChildren();
      if (!stockRows.length && !loading) {
        syncTableEmptyState(listScroll, {
          visible: true,
          text: "Товары не найдены.",
        });
        return;
      }
    }
    syncTableEmptyState(listScroll, false);
    const fragment = document.createDocumentFragment();
    for (const product of (append ? newItems : stockRows)) {
      fragment.append(createStockRowEl(product));
    }
    listTbody.append(fragment);
  };

  const populatePriceTypes = (list) => {
    if (!Array.isArray(list) || !list.length) return false;
    cachedPriceTypes = list;
    const retail = list.find((pt) => /розничн/iu.test(pt.name) && !/безнал/iu.test(pt.name))
      || list.find((pt) => /розничн/iu.test(pt.name))
      || list[0];
    const prevValue = priceTypeValue;
    if (!priceTypeValue && retail?.id) {
      priceTypeValue = retail.id;
    }
    priceTypeSelect.setOptions(list.map((pt) => ({ value: pt.id, label: pt.name })));
    priceTypeSelect.setValue(priceTypeValue || list[0].id);
    return Boolean(!prevValue && priceTypeValue);
  };

  const loadStockPage = async ({ reset = false } = {}) => {
    if (!isOpen) return;
    if (reset) {
      fetchController?.abort();
      nextCursor = null;
      hasMore = false;
      stockRows = [];
    } else if (loading || !hasMore || !nextCursor) {
      return;
    }

    const controller = new AbortController();
    fetchController = controller;
    loading = true;
    pickerStatus.dataset.tone = "";
    pickerStatus.textContent = reset ? "Загрузка номенклатуры из 1С…" : "Подгрузка следующей страницы…";

    try {
      const params = new URLSearchParams();
      params.set("details", "1");
      params.set("inventory", "1");
      params.set("availability", availabilityEnabled ? availabilityValue : "all");
      if (priceEnabled && priceTypeValue) params.set("priceType", priceTypeValue);
      if (currentQuery) params.set("q", currentQuery);
      if (!reset && nextCursor) params.set("after", nextCursor);

      const res = await fetch(`/api/nomenclature/stock?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(payload?.message || `Ошибка загрузки номенклатуры (HTTP ${res.status}).`);
      }
      if (controller.signal.aborted) return;

      let discoveredPriceType = false;
      if (Array.isArray(payload?.priceTypes) && payload.priceTypes.length > 0 && !cachedPriceTypes.length) {
        discoveredPriceType = populatePriceTypes(payload.priceTypes);
      }

      const incoming = Array.isArray(payload?.products) ? payload.products : [];
      if (reset) {
        stockRows = incoming;
        selectedStockIds.clear();
        anchorStockId = null;
        focusStockId = null;
        syncListSelection();
        // Sync prices into already-added basket items if prices just arrived
        if (basketItems.length > 0) {
          let basketUpdated = false;
          for (const b of basketItems) {
            if (b.price === null) {
              const match = stockRows.find((p) => p.id === b.productId);
              const p = match ? extractProductPrice(match) : null;
              if (p !== null) { b.price = p; basketUpdated = true; }
            }
          }
          if (basketUpdated) renderBasket();
        }
        renderStockRows(false);
        listScroll.scrollTop = 0;
      } else {
        const seen = new Set(stockRows.map((p) => p.id));
        const fresh = incoming.filter((p) => !seen.has(p.id));
        stockRows.push(...fresh);
        renderStockRows(true, fresh);
      }

      hasMore = Boolean(payload?.hasMore);
      nextCursor = payload?.nextCursor || null;

      const totalHint = typeof payload?.totalCount === "number"
        ? `Показано ${stockRows.length} из ${payload.totalCount}`
        : `Загружено: ${stockRows.length}${hasMore ? "+" : ""}`;
      pickerStatus.textContent = `${totalHint} · Двойной клик, Enter или Shift/Ctrl + клик — добавить в подбор`;

      if (discoveredPriceType && priceEnabled && reset && stockRows.length > 0 && stockRows.every((p) => p.price === undefined)) {
        loading = false;
        void loadStockPage({ reset: true });
        return;
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      pickerStatus.dataset.tone = "error";
      pickerStatus.textContent = err instanceof Error ? err.message : "Не удалось загрузить номенклатуру.";
      if (reset) renderStockRows(false);
    } finally {
      if (fetchController === controller) {
        loading = false;
      }
    }
  };

  // Delegated clicks (with Shift/Ctrl multi-select), double-click & ПКМ in picker list
  listTbody.addEventListener("click", (event) => {
    if (event.target.closest("button, a")) return;
    if (hasActiveTextSelectionIn(listTable)) return;
    const tr = event.target.closest("tr[data-product-id]");
    if (!tr) return;
    const id = tr.dataset.productId;
    const res = applyPcRowSelectionClick(event, {
      key: id,
      orderedKeys: stockRows.map((p) => p.id),
      selectedSet: selectedStockIds,
      anchorKey: anchorStockId,
    });
    if (res.changed) {
      anchorStockId = res.anchorKey;
      focusStockId = id;
      if (document.activeElement === searchCtrl.input) searchCtrl.input.blur();
      syncListSelection();
    }
  });

  listTbody.addEventListener("dblclick", (event) => {
    if (event.target.closest("button, a")) return;
    const tr = event.target.closest("tr[data-product-id]");
    if (!tr) return;
    window.getSelection?.()?.removeAllRanges?.();
    const product = stockRows.find((p) => p.id === tr.dataset.productId);
    if (product) addToBasket(product, 1);
  });

  listTbody.addEventListener("contextmenu", (event) => {
    const tr = event.target.closest("tr[data-product-id]");
    if (!tr) return;
    event.preventDefault();
    event.stopPropagation();
    const id = tr.dataset.productId;
    if (!selectedStockIds.has(id)) {
      selectedStockIds.clear();
      selectedStockIds.add(id);
      anchorStockId = id;
      focusStockId = id;
      syncListSelection();
    }
    const count = selectedStockIds.size;
    pickerCtxMenu.open(event, [
      {
        label: count > 1 ? `Добавить выбранные (${count}) в подбор` : "Добавить в подбор",
        icon: ICONS.plus,
        run: () => addSelectedToBasket(),
      },
      { divider: true },
      {
        label: "Выделить все (Ctrl+A)",
        icon: ICONS.checkAll,
        disabled: stockRows.length === 0,
        run: () => selectAllStockRows(),
      },
      {
        label: "Снять выделение",
        icon: ICONS.uncheckAll,
        disabled: count === 0,
        run: () => clearStockSelection(),
      },
    ]);
  });

  // Infinite scroll inside picker list
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && isOpen && hasMore && !loading) {
      void loadStockPage({ reset: false });
    }
  }, { root: listScroll, rootMargin: "420px 0px" });
  observer.observe(sentinel);

  // Keyboard navigation & Shift/Ctrl selection inside picker dialog
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (pickerCtxMenu.isOpen()) {
        pickerCtxMenu.close();
        return;
      }
      close();
      return;
    }
    if (event.key === "F7") {
      event.preventDefault();
      pickerBarcodeBtn.click();
      return;
    }
    const target = event.target;
    const inInput = target instanceof Element && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
    if (inInput) return;
    if ((event.ctrlKey || event.metaKey) && event.code === "KeyA") {
      event.preventDefault();
      selectAllStockRows();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveStockSelection(1, { extend: event.shiftKey });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveStockSelection(-1, { extend: event.shiftKey });
    } else if (event.key === "Enter" && selectedStockIds.size > 0) {
      event.preventDefault();
      addSelectedToBasket();
    }
  });

  const open = () => {
    if (isOpen) return;
    isOpen = true;
    renderBasket();
    syncPickerPriceColumn();
    syncListSelection();
    if (!dialog.open) dialog.showModal();
    searchCtrl.input.focus();
    if (!stockRows.length) {
      void loadStockPage({ reset: true });
    }
  };

  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    fetchController?.abort();
    incomingPopover.close();
    pickerCtxMenu.close();
    if (dialog.open) dialog.close();
  };

  dialog.addEventListener("close", () => {
    isOpen = false;
    fetchController?.abort();
    incomingPopover.close();
    pickerCtxMenu.close();
  });

  return {
    dialog,
    open,
    close,
    isOpen: () => isOpen,
    addToBasket,
  };
}

/**
 * Compact 1C UI Kit dialog for manual barcode input ("Поиск по штрихкоду", F7)
 */
function createBarcodeInputDialog({ onSubmitBarcode }) {
  const dialog = document.createElement("dialog");
  dialog.className = "lp-barcode-dialog";
  dialog.setAttribute("aria-label", "Поиск по штрихкоду");

  const head = node("div", undefined, "lp-barcode-dialog__head");
  head.append(node("h3", "Поиск по штрихкоду"));
  const closeBtn = createFormCloseButton({
    title: "Закрыть",
    ariaLabel: "Закрыть диалог штрихкода",
    onClick: () => dialog.close(),
  });
  head.append(closeBtn);

  const form = document.createElement("form");
  form.noValidate = true;

  const body = node("div", undefined, "lp-barcode-dialog__body");
  const field = node("label", undefined, "dg-field");
  field.append(node("span", "Штрихкод или артикул товара", "dg-field__label"));
  const input = document.createElement("input");
  input.type = "text";
  input.className = "dg-input";
  input.placeholder = "Отсканируйте или введите штрихкод…";
  input.autocomplete = "off";
  field.append(input);

  const errEl = node("p", "", "lp-barcode-dialog__error");
  errEl.hidden = true;
  errEl.setAttribute("role", "alert");

  body.append(field, errEl);

  const foot = node("div", undefined, "lp-barcode-dialog__foot");
  const cancelBtn = createTableActionButton({
    label: "Отмена",
    variant: "outline",
    onClick: () => dialog.close(),
  });
  const submitBtn = createTableActionButton({
    label: "Найти и добавить",
    variant: "primary",
  });
  submitBtn.type = "submit";
  foot.append(cancelBtn, submitBtn);

  form.append(body, foot);
  dialog.append(head, form);
  document.body.append(dialog);

  let currentOnFound = null;
  let busy = false;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const code = normalizeScannedBarcode(input.value);
    if (!code) {
      errEl.textContent = "Введите штрихкод.";
      errEl.hidden = false;
      input.focus();
      return;
    }
    busy = true;
    submitBtn.disabled = true;
    errEl.hidden = true;
    try {
      const ok = await onSubmitBarcode(code, { onFound: currentOnFound });
      if (ok) {
        input.value = "";
        dialog.close();
      } else {
        errEl.textContent = `Товар со штрихкодом «${code}» не найден.`;
        errEl.hidden = false;
        input.select();
      }
    } catch (err) {
      errEl.textContent = err instanceof Error ? err.message : "Ошибка поиска по штрихкоду.";
      errEl.hidden = false;
      input.select();
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  });

  const open = ({ onFound = null } = {}) => {
    currentOnFound = onFound;
    errEl.hidden = true;
    input.value = "";
    if (!dialog.open) dialog.showModal();
    input.focus();
  };

  return {
    dialog,
    open,
    isOpen: () => dialog.open,
  };
}

export function bootstrapLabelPrinting(section, { onClose } = {}) {
  if (!section) {
    return { setActive() {}, addProducts() {} };
  }

  let active = false;
  let rows = []; // { uid, selected, productId, name, article, unit, barcode, price, templateId, template, quantity, party, series, stock, stockDetails, replacements }
  let nextUid = 1;
  let searchFilter = "";
  let sortKey = "";
  let sortDir = "asc";
  let colPrefs = loadColPrefs();
  const draftStore = createPersistedFormDraft("label-printing.v1");
  let hydratedDraftKey = "";

  const serializeRowForDraft = (r) => ({
    selected: Boolean(r.selected),
    productId: r.productId || "",
    name: r.name || "",
    article: r.article || "",
    unit: r.unit || "шт",
    barcode: r.barcode || "",
    price: r.price === null || r.price === undefined ? null : Number(r.price),
    templateId: r.templateId || "",
    template: r.template || "",
    quantity: Math.max(0, Number(r.quantity) || 0),
    party: r.party || "",
    series: r.series || "",
    stock: r.stock === null || r.stock === undefined ? null : Number(r.stock),
  });

  const persistRows = () => {
    hydratedDraftKey = draftStore.getKey();
    draftStore.save(rows.map(serializeRowForDraft));
  };

  const restoreDraftIfNeeded = ({ force = false } = {}) => {
    const key = draftStore.getKey();
    if (!force && hydratedDraftKey === key) return;
    hydratedDraftKey = key;
    if (rows.length > 0 && !force) return;
    const saved = draftStore.load();
    if (!Array.isArray(saved) || !saved.length) return;
    rows = saved
      .filter((item) => item && typeof item === "object" && typeof item.name === "string" && item.name.trim())
      .map((item) => ({
        uid: `lp-${nextUid++}`,
        selected: Boolean(item.selected) && Number(item.quantity) > 0,
        productId: typeof item.productId === "string" ? item.productId : "",
        name: item.name.trim(),
        article: typeof item.article === "string" ? item.article.trim() : "",
        unit: typeof item.unit === "string" && item.unit.trim() ? item.unit.trim() : "шт",
        barcode: typeof item.barcode === "string" ? item.barcode.trim() : "",
        price: typeof item.price === "number" && Number.isFinite(item.price) ? item.price : null,
        templateId: typeof item.templateId === "string" ? item.templateId : "",
        template: typeof item.template === "string" ? item.template : "",
        quantity: Number.isFinite(Number(item.quantity)) && Number(item.quantity) >= 0 ? Math.round(Number(item.quantity)) : 1,
        party: typeof item.party === "string" ? item.party : "",
        series: typeof item.series === "string" ? item.series : "",
        stock: typeof item.stock === "number" && Number.isFinite(item.stock) ? item.stock : null,
        stockDetails: null,
        replacements: [],
      }));
  };

  const selectedUids = new Set();
  let anchorUid = null;
  let lastScanCode = "";
  let lastScanAt = 0;
  let activeLookupController = null;
  let cachedTemplates = null;
  let templatesPromise = null;

  const loadLabelTemplatesOnce = async ({ force = false } = {}) => {
    if (!force && Array.isArray(cachedTemplates)) return cachedTemplates;
    if (force) {
      cachedTemplates = null;
      templatesPromise = null;
    }
    if (!templatesPromise) {
      templatesPromise = (async () => {
        const res = await fetch("/api/nomenclature/label-templates", {
          cache: "no-store",
          signal: AbortSignal.timeout(25_000),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          const msg = payload?.message || `HTTP ${res.status}`;
          throw new Error(
            /неизвестн.*действие/iu.test(msg)
              ? "Обновите расширение 1С (АС_Автосервис.cfe) для загрузки шаблонов печати."
              : msg,
          );
        }
        const items = Array.isArray(payload?.items)
          ? payload.items.filter((x) => x && typeof x.id === "string" && x.id && typeof x.name === "string" && x.name.trim())
          : [];
        cachedTemplates = items;
        return items;
      })().finally(() => {
        templatesPromise = null;
      });
    }
    return templatesPromise;
  };

  const ctxMenu = createContextMenu();
  document.body.append(ctxMenu.el);
  const stockPopover = createIncomingPopover(document.body, "lp-stock-popover", productCardButton, catalogueUrl);

  // Load global admin defaults once (no extra requests on subsequent opens)
  void loadGlobalFormLayoutsOnce();

  // --- Root Shell (no duplicate top title bar — active form title is in desktop-workspace topbar) ---
  const shell = node("div", undefined, "lp-shell dg-doc-section");

  const openColumnsDialog = () => {
    const globalDef = getCachedGlobalFormLayout(FORM_KEY);
    const personalWidths = loadDgWidths(TABLE_ID);
    const personalStretch = loadDgStretch(TABLE_ID);
    const mergedWidths = { ...(globalDef?.widths || {}), ...personalWidths };
    const mergedStretch = { ...(globalDef?.stretch || {}), ...personalStretch };
    for (const c of ALL_COLUMNS) {
      if (typeof mergedStretch[c.key] !== "boolean") mergedStretch[c.key] = Boolean(c.defaultStretch);
    }

    const prefs = loadColPrefs();
    const order = [...prefs.order.filter((k) => COL_BY_KEY.has(k))];
    for (const c of ALL_COLUMNS) if (!order.includes(c.key)) order.push(c.key);

    const initialPrefsRaw = (() => {
      try { return localStorage.getItem(userPrefsStorageKey()); } catch { return null; }
    })();
    const initialWidths = { ...personalWidths };
    const initialStretch = { ...personalStretch };

    const applySnapshot = (next, { scope = "self" } = {}) => {
      if (scope === "all") {
        saveColPrefs(null);
        saveDgWidths(TABLE_ID, {});
        saveDgStretch(TABLE_ID, {});
      } else {
        saveColPrefs({ order: next.order, hidden: next.hidden, labels: next.labels || {} });
        const nextW = {};
        const nextS = {};
        for (const c of ALL_COLUMNS) {
          if (next.widths && next.widths[c.key]) nextW[c.key] = next.widths[c.key];
          if (next.stretch && typeof next.stretch[c.key] === "boolean") nextS[c.key] = next.stretch[c.key];
        }
        saveDgWidths(TABLE_ID, nextW);
        saveDgStretch(TABLE_ID, nextS);
      }
      colPrefs = loadColPrefs();
      renderTable();
    };

    const toDialogItem = (c) => ({
      id: c.key,
      name: c.label,
      width: c.defaultWidth,
    });

    openColumnOrderDialog({
      title: "Настройка формы — Печать этикеток и ценников",
      formKey: FORM_KEY,
      items: order.map((k) => toDialogItem(COL_BY_KEY.get(k))),
      defaultItems: ALL_COLUMNS.map(toDialogItem),
      hiddenIds: prefs.hidden,
      defaultHiddenIds: DEFAULT_HIDDEN,
      widths: mergedWidths,
      labels: prefs.labels || {},
      stretch: mergedStretch,
      onPreview: (next) => applySnapshot(next, { scope: "self" }),
      onCancel: () => {
        try {
          if (initialPrefsRaw === null) localStorage.removeItem(userPrefsStorageKey());
          else localStorage.setItem(userPrefsStorageKey(), initialPrefsRaw);
        } catch { /* ignore */ }
        saveDgWidths(TABLE_ID, initialWidths);
        saveDgStretch(TABLE_ID, initialStretch);
        colPrefs = loadColPrefs();
        renderTable();
      },
      onApply: (next, opts) => applySnapshot(next, opts),
    });
  };

  const refreshRowsFrom1C = async () => {
    const productIds = [...new Set(rows.map((r) => r.productId).filter(Boolean))];
    let updatedGoodsCount = 0;
    let templatesCount = null;
    try {
      const tasks = [
        loadLabelTemplatesOnce({ force: true })
          .then((list) => { templatesCount = list.length; })
          .catch(() => null),
      ];
      if (productIds.length > 0) {
        tasks.push(
          fetch("/api/nomenclature/label-print-goods", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ productIds }),
            cache: "no-store",
            signal: AbortSignal.timeout(20_000),
          })
            .then(async (res) => {
              if (!res.ok) return;
              const payload = await res.json().catch(() => null);
              const byId = new Map();
              for (const entry of (Array.isArray(payload?.items) ? payload.items : [])) {
                if (entry?.productId) byId.set(entry.productId, entry);
              }
              for (const row of rows) {
                const info = byId.get(row.productId);
                if (!info) continue;
                if (info.unit) row.unit = info.unit;
                if (info.barcode) row.barcode = info.barcode;
                if (info.price !== null && info.price !== undefined) row.price = info.price;
                if (!row.template && info.template) {
                  row.template = info.template;
                  row.templateId = info.templateId || "";
                }
                updatedGoodsCount += 1;
              }
            })
            .catch(() => null),
        );
      }
      await Promise.all(tasks);
      if (updatedGoodsCount > 0) {
        persistRows();
        renderTable();
      }
      const parts = [];
      if (productIds.length > 0) parts.push(`обновлено строк: ${updatedGoodsCount}`);
      if (templatesCount !== null) parts.push(`шаблонов из 1С: ${templatesCount}`);
      showBanner(
        parts.length ? `Данные актуализированы (${parts.join(", ")}). Список товаров сохранён.` : "Список товаров сохранён.",
        "info",
        3000,
      );
    } catch (err) {
      showBanner(err instanceof Error ? err.message : "Не удалось обновить данные из 1С.", "error");
    }
  };

  const moreMenu = createMoreMenuButton({
    id: "lp-more-menu-btn",
    title: "Ещё (обновить, настройка формы и действия)",
    onRefresh: () => { void refreshRowsFrom1C(); },
    items: [
      {
        label: "Изменить форму",
        icon: ICONS.columns,
        onClick: () => openColumnsDialog(),
      },
      {
        label: "Очистить таблицу",
        icon: ICONS.trash,
        danger: true,
        disabled: () => rows.length === 0,
        onClick: async () => {
          if (!rows.length) return;
          const ok = await dgConfirmDialog({
            title: "Очистить список товаров?",
            text: `Удалить все строки (${rows.length}) из таблицы печати этикеток и ценников?`,
            confirmLabel: "Очистить",
            cancelLabel: "Отмена",
            danger: true,
          });
          if (!ok) return;
          rows = [];
          selectedUids.clear();
          anchorUid = null;
          persistRows();
          renderTable();
          hideBanner();
        },
      },
    ],
  });

  const formCloseBtn = createFormCloseButton({
    id: "lp-close-btn",
    title: "Закрыть форму",
    ariaLabel: "Закрыть форму «Печать этикеток и ценников»",
    onClick: async () => {
      if (rows.length > 0) {
        const ok = await dgConfirmDialog({
          title: "Закрыть форму печати?",
          text: `В списке есть добавленные товары (${rows.length}). При закрытии список будет очищен. Закрыть окно?`,
          confirmLabel: "Закрыть",
          cancelLabel: "Остаться",
        });
        if (!ok) return;
      }
      clearFormData();
      onClose?.();
    },
  });

  // "Ещё ▾" and "×" live on the right side of the unified table toolbar (UI Kit standard)

  // --- Non-blocking info/warning banner ---
  const banner = node("div", undefined, "lp-banner");
  banner.hidden = true;
  const bannerText = node("span");
  const bannerClose = node("button", "×", "lp-banner__close");
  bannerClose.type = "button";
  bannerClose.setAttribute("aria-label", "Скрыть уведомление");
  bannerClose.addEventListener("click", () => { banner.hidden = true; });
  banner.append(bannerText, bannerClose);

  let bannerTimer = null;
  const showBanner = (text, tone = "info", autoHideMs = 4500) => {
    clearTimeout(bannerTimer);
    bannerText.textContent = text;
    banner.dataset.tone = tone;
    banner.hidden = false;
    if (autoHideMs > 0) {
      bannerTimer = setTimeout(() => { banner.hidden = true; }, autoHideMs);
    }
  };
  const hideBanner = () => {
    clearTimeout(bannerTimer);
    banner.hidden = true;
  };

  // --- 2. Body: Table command bar (only red-highlighted controls) + Data Grid ---
  const body = node("div", undefined, "lp-body");

  const HIGH_QTY_THRESHOLD = 5;

  const openMissingBarcodeDialog = (missingRows) => new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "dg-confirm-dialog lp-print-check-dialog";
    dialog.setAttribute("aria-label", "Печать этикеток и ценников — нет штрихкода");

    const head = node("header", undefined, "dg-confirm-dialog__head");
    const closeBtn = node("button", "×", "dg-confirm-dialog__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    head.append(node("h3", "Нет штрихкода у выбранных товаров", "dg-confirm-dialog__title"), closeBtn);

    const bodyEl = node("div", undefined, "dg-confirm-dialog__body");
    bodyEl.append(
      node(
        "div",
        `Для ${missingRows.length === 1 ? "одного выбранного товара" : `нескольких выбранных товаров (${missingRows.length})`} не указан штрихкод:`,
      ),
    );

    const listEl = node("ul", undefined, "lp-check-list");
    for (const r of missingRows) {
      const li = node("li", undefined, "lp-check-list__item");
      const info = node("div", undefined, "lp-check-list__info");
      const nameEl = node("span", r.name, "lp-check-list__name");
      nameEl.title = r.name;
      info.append(nameEl);
      if (r.article) info.append(node("span", r.article, "lp-check-list__art"));
      li.append(info);
      listEl.append(li);
    }
    bodyEl.append(listEl);

    const errEl = node("p", "", "lp-check-error");
    errEl.hidden = true;
    errEl.setAttribute("role", "alert");
    bodyEl.append(errEl);

    const actions = node("footer", undefined, "dg-confirm-dialog__actions lp-print-check-actions");
    const cancelBtn = node("button", "Отменить печать", "dg-btn dg-btn--ghost");
    cancelBtn.type = "button";
    const skipBtn = node("button", "Печатать без ШК", "dg-btn dg-btn--outline");
    skipBtn.type = "button";

    const assignableIds = [...new Set(missingRows.map((r) => r.productId).filter(Boolean))];
    const assignBtn = node("button", "Установить штрихкод", "dg-btn dg-btn--green");
    assignBtn.type = "button";
    assignBtn.title = "Установить штрихкод EAN-13 товарам, у которых его нет";
    assignBtn.disabled = assignableIds.length === 0;

    let settled = false;
    const finish = (choice) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(choice);
    };

    cancelBtn.onclick = () => finish("cancel");
    skipBtn.onclick = () => finish("proceed");
    closeBtn.onclick = () => finish("cancel");
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish("cancel"); });

    assignBtn.onclick = async () => {
      if (!assignableIds.length) return;
      errEl.hidden = true;
      assignBtn.disabled = true;
      skipBtn.disabled = true;
      cancelBtn.disabled = true;
      const prevLabel = assignBtn.textContent;
      assignBtn.textContent = "Установка…";
      const postingOverlay = showDocPostingOverlay(dialog, {
        title: "Установка штрихкодов",
        subtitle: `Генерация и запись EAN-13 (${assignableIds.length}) в 1С…`,
      });
      try {
        const res = await fetch("/api/nomenclature/label-barcodes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: assignableIds }),
          cache: "no-store",
          signal: AbortSignal.timeout(25_000),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(payload?.message || `Не удалось установить штрихкоды (HTTP ${res.status}).`);
        }
        const byId = new Map();
        for (const item of (Array.isArray(payload?.items) ? payload.items : [])) {
          if (item?.productId && item?.barcode) byId.set(item.productId, item.barcode);
        }
        let assignedCount = 0;
        for (const row of rows) {
          if (!String(row.barcode || "").trim() && row.productId && byId.has(row.productId)) {
            row.barcode = byId.get(row.productId);
            assignedCount += 1;
          }
        }
        persistRows();
        renderTable();
        if (assignedCount > 0) {
          showBanner(`Установлены штрихкоды EAN-13 в 1С для позиций: ${assignedCount}`, "info", 4000);
        }
        postingOverlay.close();
        finish("assigned");
      } catch (err) {
        postingOverlay.close();
        errEl.textContent = err instanceof Error ? err.message : "Ошибка установки штрихкодов в 1С.";
        errEl.hidden = false;
        assignBtn.disabled = false;
        skipBtn.disabled = false;
        cancelBtn.disabled = false;
        assignBtn.textContent = prevLabel;
      }
    };

    actions.append(cancelBtn, skipBtn, assignBtn);
    dialog.append(head, bodyEl, actions);
    document.body.append(dialog);
    dialog.showModal();
    assignBtn.focus();
  });

  const openHighQuantityDialog = (highQtyRows) => new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "dg-confirm-dialog lp-print-check-dialog";
    dialog.setAttribute("aria-label", "Проверка большого количества этикеток");

    const head = node("header", undefined, "dg-confirm-dialog__head");
    const closeBtn = node("button", "×", "dg-confirm-dialog__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    head.append(node("h3", "Проверьте количество этикеток", "dg-confirm-dialog__title"), closeBtn);

    const bodyEl = node("div", undefined, "dg-confirm-dialog__body");
    bodyEl.append(
      node(
        "div",
        `Для следующих товаров указано количество больше ${HIGH_QTY_THRESHOLD}. Точно ли правильно указано количество для печати?`,
      ),
    );

    const listEl = node("ul", undefined, "lp-check-list");
    for (const r of highQtyRows) {
      const li = node("li", undefined, "lp-check-list__item");
      const info = node("div", undefined, "lp-check-list__info");
      const nameEl = node("span", r.name, "lp-check-list__name");
      nameEl.title = r.name;
      info.append(nameEl);
      if (r.article) info.append(node("span", r.article, "lp-check-list__art"));

      const right = node("div", undefined, "lp-check-list__right");
      const qtyBadge = node("span", `${qtyFmt.format(Number(r.quantity))} шт.`, "lp-check-list__qty");
      const setOneBtn = node("button", "→ 1", "dg-btn dg-btn--outline lp-check-list__set1");
      setOneBtn.type = "button";
      setOneBtn.title = "Уменьшить количество до 1";
      setOneBtn.onclick = () => {
        r.quantity = 1;
        qtyBadge.textContent = "1 шт.";
        qtyBadge.style.background = "#dcfce7";
        qtyBadge.style.borderColor = "#16a34a";
        qtyBadge.style.color = "#166534";
        setOneBtn.disabled = true;
        persistRows();
        renderTable();
      };
      right.append(qtyBadge, setOneBtn);
      li.append(info, right);
      listEl.append(li);
    }
    bodyEl.append(listEl);

    const actions = node("footer", undefined, "dg-confirm-dialog__actions lp-print-check-actions");
    const cancelBtn = node("button", "Отменить печать", "dg-btn dg-btn--outline");
    cancelBtn.type = "button";
    const confirmBtn = node("button", "Да, печатать", "dg-btn dg-btn--primary");
    confirmBtn.type = "button";

    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(ok);
    };

    cancelBtn.onclick = () => finish(false);
    confirmBtn.onclick = () => finish(true);
    closeBtn.onclick = () => finish(false);
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(false); });

    actions.append(cancelBtn, confirmBtn);
    dialog.append(head, bodyEl, actions);
    document.body.append(dialog);
    dialog.showModal();
    cancelBtn.focus();
  });

  const handlePrint = async () => {
    const checked = rows.filter((r) => r.selected);
    if (!checked.length) {
      showBanner("Отметьте галочкой хотя бы один товар для печати.", "warn");
      return;
    }

    // 1. Missing barcode check with green "Установить штрихкод" action (1C EAN-13)
    const withoutBarcode = checked.filter((r) => !String(r.barcode || "").trim());
    if (withoutBarcode.length > 0) {
      const choice = await openMissingBarcodeDialog(withoutBarcode);
      if (choice === "cancel") return;
    }

    // 2. High quantity (> 5) safeguard to prevent accidentally printing 50 labels for small fasteners
    const highQtyRows = rows.filter((r) => r.selected && Number(r.quantity) > HIGH_QTY_THRESHOLD);
    if (highQtyRows.length > 0) {
      const proceed = await openHighQuantityDialog(highQtyRows);
      if (!proceed) return;
    }

    const finalChecked = rows.filter((r) => r.selected);
    const totalLabels = finalChecked.reduce((acc, r) => acc + Math.max(0, Number(r.quantity) || 0), 0);
    await dgConfirmDialog({
      title: "Печать на принтере (макет)",
      text: `Готово к печати: позиций — ${finalChecked.length}, всего этикеток/ценников — ${qtyFmt.format(totalLabels)}. Модуль прямой печати на принтере будет подключён на следующем этапе.`,
      confirmLabel: "Понятно",
      alertOnly: true,
    });
  };

  const printBtn = createTableActionButton({
    label: "Печать",
    icon: ICONS.printer,
    variant: "primary",
    title: "Печать выбранных этикеток и ценников",
    onClick: () => void handlePrint(),
  });
  printBtn.id = "lp-print-btn";

  const pickGoodsBtn = createTableActionButton({
    label: "Подобрать товары...",
    icon: ICONS.box,
    variant: "outline",
    title: "Открыть подбор номенклатуры",
    onClick: () => pickerModal.open(),
  });
  pickGoodsBtn.id = "lp-pick-goods-btn";

  const barcodeBtn = createTableActionButton({
    icon: ICONS.barcode,
    iconOnly: true,
    variant: "outline",
    title: "Найти по штрихкоду (F7)",
    ariaLabel: "Найти по штрихкоду",
    onClick: () => barcodeDialog.open(),
  });
  barcodeBtn.id = "lp-barcode-btn";

  const moveRows = (direction) => {
    if (!selectedUids.size || rows.length < 2) return;
    if (sortKey) {
      sortKey = "";
    }
    const indices = rows
      .map((r, i) => (selectedUids.has(r.uid) ? i : -1))
      .filter((i) => i >= 0);
    if (!indices.length) return;
    if (direction < 0) {
      if (indices[0] === 0) return;
      for (const idx of indices) {
        const tmp = rows[idx - 1];
        rows[idx - 1] = rows[idx];
        rows[idx] = tmp;
      }
    } else {
      if (indices[indices.length - 1] === rows.length - 1) return;
      for (let k = indices.length - 1; k >= 0; k -= 1) {
        const idx = indices[k];
        const tmp = rows[idx + 1];
        rows[idx + 1] = rows[idx];
        rows[idx] = tmp;
      }
    }
    persistRows();
    renderTable();
  };

  const moveUpBtn = createTableActionButton({
    icon: ICONS.arrowUp,
    iconOnly: true,
    variant: "outline",
    title: "Переместить вверх",
    ariaLabel: "Переместить вверх",
    onClick: () => moveRows(-1),
  });
  moveUpBtn.id = "lp-move-up-btn";

  const moveDownBtn = createTableActionButton({
    icon: ICONS.arrowDown,
    iconOnly: true,
    variant: "outline",
    title: "Переместить вниз",
    ariaLabel: "Переместить вниз",
    onClick: () => moveRows(1),
  });
  moveDownBtn.id = "lp-move-down-btn";

  // 1C extension: АС_ОтметитьВсе
  const checkAllBtn = createTableActionButton({
    icon: ICONS.checkAll,
    iconOnly: true,
    variant: "outline",
    title: "Отметить все",
    ariaLabel: "Отметить все",
    onClick: () => {
      if (!rows.length) return;
      let checkedCount = 0;
      for (const row of rows) {
        row.selected = canSelectRowForPrint(row);
        if (row.selected) checkedCount += 1;
      }
      persistRows();
      renderTable();
      if (checkedCount < rows.length) {
        showBanner(`Отмечено ${checkedCount} из ${rows.length}. Строки с количеством 0 не могут быть выбраны.`, "warn");
      }
    },
  });
  checkAllBtn.id = "lp-check-all-btn";

  // 1C extension: АС_СнятьВсеОтметки
  const uncheckAllBtn = createTableActionButton({
    icon: ICONS.uncheckAll,
    iconOnly: true,
    variant: "outline",
    title: "Снять все отметки",
    ariaLabel: "Снять все отметки",
    onClick: () => {
      if (!rows.length) return;
      for (const row of rows) row.selected = false;
      persistRows();
      renderTable();
    },
  });
  uncheckAllBtn.id = "lp-uncheck-all-btn";

  const rowToolsGroup = node("div", undefined, "dg-btn-group");
  rowToolsGroup.append(moveUpBtn, moveDownBtn, checkAllBtn, uncheckAllBtn);

  const tableSearch = createToolbarSearch({
    id: "lp-table-search",
    placeholder: "Поиск в таблице…",
    ariaLabel: "Поиск в таблице печати",
    onInput: (val) => {
      searchFilter = normalizeQuery(val);
      renderTable();
    },
    onClear: () => {
      searchFilter = "";
      renderTable();
    },
  });

  const toolbar = createTableToolbar({
    left: [printBtn, pickGoodsBtn, barcodeBtn, rowToolsGroup],
    right: [tableSearch.el, moreMenu, formCloseBtn],
  });

  const tableScroll = node("div", undefined, "dg-scroll dg-doc-scroll");
  const tableEl = node("table", undefined, "dg-table dg-table--editor lp-table");
  const thead = document.createElement("thead");
  const tbody = document.createElement("tbody");
  tableEl.append(thead, tbody);
  tableScroll.append(tableEl);
  body.append(toolbar.el, tableScroll);

  // --- 3. Footer (summary + 1C list nav cluster) ---
  const footer = node("div", undefined, "dg-footer lp-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const summaryEl = node("span", "", "lp-footer__summary");
  footerLeft.append(summaryEl);

  const footerRight = node("div", undefined, "dg-footer__right");
  const navCluster = createListNavCluster({
    onTop: () => selectByDisplayedIndex(0),
    onUp: () => moveSelection(-1),
    onDown: () => moveSelection(1),
    onEnd: () => selectByDisplayedIndex(getDisplayedRows().length - 1),
  });
  footerRight.append(navCluster.el);
  footer.append(footerLeft, footerRight);

  shell.append(banner, body, footer);
  section.replaceChildren(shell);

  // --- Helpers for columns & data ---
  const getVisibleColumns = () => {
    const globalDef = getCachedGlobalFormLayout(FORM_KEY);
    const personalWidths = loadDgWidths(TABLE_ID);
    const personalStretch = loadDgStretch(TABLE_ID);
    const hiddenSet = new Set(colPrefs.hidden || []);
    const labels = colPrefs.labels || {};

    const orderedKeys = [...(colPrefs.order || []).filter((k) => COL_BY_KEY.has(k))];
    for (const k of DEFAULT_ORDER) if (!orderedKeys.includes(k)) orderedKeys.push(k);

    const visible = [];
    for (const key of orderedKeys) {
      if (hiddenSet.has(key)) continue;
      const base = COL_BY_KEY.get(key);
      if (!base) continue;
      const explicitW = personalWidths[key]
        ?? (globalDef?.widths?.[key] ? Number(globalDef.widths[key]) : undefined)
        ?? base.defaultWidth;
      const explicitStretch = typeof personalStretch[key] === "boolean"
        ? personalStretch[key]
        : (typeof globalDef?.stretch?.[key] === "boolean" ? globalDef.stretch[key] : Boolean(base.defaultStretch));
      visible.push({
        ...base,
        label: (typeof labels[key] === "string" && labels[key].trim()) ? labels[key].trim() : base.label,
        width: explicitW,
        stretch: explicitStretch,
      });
    }
    return visible.length ? visible : [{ ...COL_BY_KEY.get("name"), width: 280, stretch: true }];
  };

  const getDisplayedRows = () => {
    let list = rows;
    if (searchFilter) {
      list = rows.filter((r) => {
        const hay = `${r.name} ${r.article} ${r.barcode} ${r.template} ${r.party} ${r.series}`.toLocaleLowerCase("ru-RU");
        return hay.includes(searchFilter);
      });
    }
    if (!sortKey) return list;
    const copy = [...list];
    copy.sort((a, b) => compareGridValues(a[sortKey], b[sortKey], sortDir));
    return copy;
  };

  const addOrMergeRows = (incomingItems, { flash = true } = {}) => {
    const addedUids = [];
    for (const item of incomingItems) {
      const bc = firstBarcode(item);
      const pid = item.productId || item.id || "";
      const qtyAdd = Math.max(1, Number(item.quantity) || 1);

      // Deduplicate by productId (or non-empty barcode when productId absent), matching 1C ОбработкаОповещения
      const existing = rows.find((r) =>
        (pid && r.productId === pid)
        || (!pid && bc && r.barcode === bc),
      );
      if (existing) {
        existing.quantity = Math.max(1, (Number(existing.quantity) || 0) + qtyAdd);
        if (!existing.barcode && bc) existing.barcode = bc;
        if (existing.price === null && item.price !== null && item.price !== undefined) {
          existing.price = extractProductPrice(item);
        }
        existing.selected = canSelectRowForPrint(existing);
        addedUids.push(existing.uid);
      } else {
        const uid = `lp-${nextUid++}`;
        const priceVal = extractProductPrice(item);
        const newRow = {
          uid,
          selected: qtyAdd > 0,
          productId: pid,
          name: String(item.name || "").trim() || "Без наименования",
          article: String(item.article || "").trim(),
          unit: extractProductUnit(item),
          barcode: bc,
          price: priceVal,
          templateId: typeof item.templateId === "string" ? item.templateId : "",
          template: typeof item.template === "string" ? item.template : "",
          quantity: qtyAdd,
          party: typeof item.party === "string" ? item.party : "",
          series: typeof item.series === "string" ? item.series : "",
          stock: item.stock ?? (Number.isFinite(Number(item.stockQuantity)) ? Number(item.stockQuantity) : null),
          stockDetails: item.stockDetails || null,
          replacements: item.replacements || [],
        };
        rows.push(newRow);
        addedUids.push(uid);
      }
    }

    // Do not auto-select rows on add/transfer (UI Kit: rows are highlighted only on explicit user click/keyboard nav)
    selectedUids.clear();
    anchorUid = null;

    persistRows();
    renderTable({ flashUids: flash ? new Set(addedUids) : null });

    const lastAdded = addedUids[addedUids.length - 1];
    if (lastAdded) {
      const tr = tbody.querySelector(`tr[data-row-uid="${CSS.escape(lastAdded)}"]`);
      tr?.scrollIntoView({ block: "nearest" });
    }
  };

  const handleBarcodeLookup = async (rawCode, { onFound = null } = {}) => {
    const code = normalizeScannedBarcode(rawCode);
    if (!code) return false;

    const now = performance.now();
    if (code === lastScanCode && (now - lastScanAt) < SCAN_DEDUP_MS) {
      return true; // 1C extension 0.3s duplicate scan suppression
    }
    lastScanCode = code;
    lastScanAt = now;

    activeLookupController?.abort();
    const controller = new AbortController();
    activeLookupController = controller;

    try {
      const found = await lookupProductByBarcode(code, controller.signal);
      if (controller.signal.aborted) return false;
      if (!found.length) {
        playScanErrorSound();
        showBanner(`Товар со штрихкодом «${code}» не найден в 1С.`, "error");
        return false;
      }
      const product = found[0];
      if (onFound) {
        onFound(product);
      } else {
        addOrMergeRows([{ ...product, quantity: 1 }]);
        showBanner(`Добавлен товар: ${product.name}`, "info", 2800);
      }
      return true;
    } catch (err) {
      if (err?.name === "AbortError") return false;
      playScanErrorSound();
      showBanner(err instanceof Error ? err.message : "Ошибка поиска по штрихкоду.", "error");
      throw err;
    }
  };

  const barcodeDialog = createBarcodeInputDialog({
    onSubmitBarcode: (code, opts) => handleBarcodeLookup(code, opts),
  });

  const pickerModal = createNomenclaturePickerModal({
    onTransfer: (items) => {
      addOrMergeRows(items);
      showBanner(`Добавлено позиций в список печати: ${items.length}`, "info", 3000);
    },
    onBarcodeRequest: ({ onFound }) => {
      barcodeDialog.open({ onFound });
    },
  });

  // --- Rendering main table ---
  const syncSelectionStyles = () => {
    for (const tr of tbody.querySelectorAll("tr[data-row-uid]")) {
      tr.classList.toggle("is-selected", selectedUids.has(tr.dataset.rowUid));
    }
    const hasSelection = selectedUids.size > 0;
    moveUpBtn.disabled = !hasSelection || rows.length < 2;
    moveDownBtn.disabled = !hasSelection || rows.length < 2;
  };

  const updateFooterSummary = () => {
    const checkedCount = rows.filter((r) => r.selected).length;
    const totalLabels = rows.reduce((sum, r) => sum + (r.selected ? Math.max(0, Number(r.quantity) || 0) : 0), 0);
    summaryEl.innerHTML = `Позиций: <strong>${rows.length}</strong> · Выбрано: <strong>${checkedCount}</strong> · К печати: <strong>${qtyFmt.format(totalLabels)}</strong>`;
    checkAllBtn.disabled = rows.length === 0;
    uncheckAllBtn.disabled = rows.length === 0;
  };

  const openTemplatePicker = (td, targetRows) => {
    const listRows = Array.isArray(targetRows) ? targetRows.filter(Boolean) : [targetRows].filter(Boolean);
    if (!td || !listRows.length) return;
    if (td.classList.contains("dg-cell-editing")) return;

    const primaryRow = listRows[0];
    td.classList.add("dg-cell-editing");

    const menu = node("div", undefined, "dg-dropdown__menu dg-select-menu lp-template-menu");
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Шаблон печати из 1С");

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      td.classList.remove("dg-cell-editing");
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onKey, true);
      menu.remove();
    };

    const applyChoice = (opt, stepDir = 0) => {
      for (const r of listRows) {
        r.templateId = opt ? opt.id : "";
        r.template = opt ? opt.name : "";
      }
      cleanup();
      persistRows();
      renderTable();
      if (stepDir !== 0 && listRows.length === 1) {
        const tr = tbody.querySelector(`tr[data-row-uid="${CSS.escape(primaryRow.uid)}"]`);
        if (tr) stepPcRowCellEditor(tr, "template", stepDir);
      }
    };

    const onOutside = (event) => {
      if (menu.contains(event.target) || td.contains(event.target)) return;
      cleanup();
    };

    const onKey = (event) => {
      const opts = [...menu.querySelectorAll('button[role="option"]')];
      const idx = opts.indexOf(document.activeElement);
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cleanup();
      } else if (event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        const dir = event.shiftKey ? -1 : 1;
        cleanup();
        if (listRows.length === 1) {
          const tr = tbody.querySelector(`tr[data-row-uid="${CSS.escape(primaryRow.uid)}"]`);
          if (tr) stepPcRowCellEditor(tr, "template", dir);
        }
      } else if (event.key === "ArrowDown" && opts.length) {
        event.preventDefault();
        opts[(idx + 1 + opts.length) % opts.length].focus();
      } else if (event.key === "ArrowUp" && opts.length) {
        event.preventDefault();
        opts[(idx - 1 + opts.length) % opts.length].focus();
      }
    };

    const anchorWidth = Math.round(td.getBoundingClientRect().width) || 180;
    const positionMenu = () => {
      positionFloatingDropdown(menu, td, {
        minWidth: Math.max(220, anchorWidth),
        maxWidth: Math.max(360, anchorWidth),
        preferredMaxHeight: 320,
      });
    };

    const renderOptions = (items, errorText = "") => {
      if (finished) return;
      menu.replaceChildren();
      if (errorText) {
        const errDiv = node("div", errorText, "dg-select-menu__empty lp-template-menu__error");
        menu.append(errDiv);
        positionMenu();
        return;
      }
      if (!items.length) {
        menu.append(node("div", "В 1С не найдено шаблонов этикеток и ценников.", "dg-select-menu__empty"));
        positionMenu();
        return;
      }

      let activeBtn = null;
      const curId = primaryRow.templateId || "";
      const curName = (primaryRow.template || "").trim();

      for (const opt of items) {
        const isSelected = curId ? opt.id === curId : (curName && opt.name === curName);
        const btn = node("button", undefined, `dg-ctx-menu__item dg-select-menu__opt${isSelected ? " is-current is-selected" : ""}`);
        btn.type = "button";
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", String(Boolean(isSelected)));
        btn.dataset.templateId = opt.id;
        btn.append(
          node("span", isSelected ? "✓" : "", "dg-select-menu__check"),
          node("span", opt.name, "lp-template-menu__name"),
        );
        if (opt.templateType) {
          btn.append(node("span", opt.templateType, "lp-template-menu__type"));
        }
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          applyChoice(opt, 0);
        });
        if (isSelected) activeBtn = btn;
        menu.append(btn);
      }

      if (curId || curName) {
        const divider = node("div", undefined, "dg-ctx-menu__divider");
        const clearBtn = node("button", undefined, "dg-ctx-menu__item dg-select-menu__opt lp-template-menu__clear");
        clearBtn.type = "button";
        clearBtn.setAttribute("role", "option");
        clearBtn.setAttribute("aria-selected", "false");
        clearBtn.append(node("span", "", "dg-select-menu__check"), node("span", "Очистить шаблон"));
        clearBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          applyChoice(null, 0);
        });
        menu.append(divider, clearBtn);
      }

      positionMenu();
      queueMicrotask(() => (activeBtn || menu.querySelector('button[role="option"]'))?.focus());
    };

    document.body.append(menu);
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onKey, true);

    if (Array.isArray(cachedTemplates)) {
      renderOptions(cachedTemplates);
    } else {
      menu.append(node("div", "Загрузка шаблонов из 1С…", "dg-select-menu__empty"));
      positionMenu();
      void loadLabelTemplatesOnce()
        .then((items) => renderOptions(items))
        .catch((err) => renderOptions([], err instanceof Error ? err.message : "Не удалось загрузить шаблоны из 1С."));
    }
  };

  const startInlineEdit = (td, row, colKey) => {
    if (!td || !row || !EDITABLE_KEYS.has(colKey)) return;
    if (colKey === "template") {
      openTemplatePicker(td, [row]);
      return;
    }
    if (td.classList.contains("dg-cell-editing")) return;

    const prevContent = td.textContent;
    td.classList.add("dg-cell-editing");

    const input = document.createElement("input");
    input.className = `lp-cell-input${NUMERIC_EDIT_KEYS.has(colKey) ? " lp-cell-input--num" : ""}`;
    if (colKey === "quantity") {
      input.type = "number";
      input.min = "0";
      input.step = "1";
      input.value = String(row.quantity ?? 0);
    } else if (colKey === "price") {
      input.type = "text";
      input.inputMode = "decimal";
      input.value = row.price === null || row.price === undefined ? "" : String(row.price);
    } else {
      input.type = "text";
      input.value = String(row[colKey] ?? "");
    }

    td.replaceChildren(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = (commit, stepDir = 0) => {
      if (finished) return;
      finished = true;
      td.classList.remove("dg-cell-editing");
      if (commit) {
        if (colKey === "quantity") {
          const parsed = parsePositiveIntOrZero(input.value);
          if (parsed !== null) {
            row.quantity = parsed;
            if (parsed <= 0) row.selected = false;
          }
        } else if (colKey === "price") {
          const parsed = parsePriceNumber(input.value);
          if (parsed !== undefined) row.price = parsed;
        } else {
          row[colKey] = input.value.trim();
        }
        persistRows();
        renderTable();
        if (stepDir !== 0) {
          const tr = tbody.querySelector(`tr[data-row-uid="${CSS.escape(row.uid)}"]`);
          if (tr) stepPcRowCellEditor(tr, colKey, stepDir);
        }
      } else {
        td.textContent = prevContent;
      }
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        finish(true, 0);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false, 0);
      } else if (event.key === "Tab") {
        event.preventDefault();
        finish(true, event.shiftKey ? -1 : 1);
      }
    });
    input.addEventListener("blur", () => finish(true, 0));
  };

  const renderTable = ({ flashUids = null } = {}) => {
    const visibleCols = getVisibleColumns();
    const displayed = getDisplayedRows();

    // Render thead
    const headTr = document.createElement("tr");
    const leafCols = [];
    for (const col of visibleCols) {
      const th = document.createElement("th");
      th.dataset.dgCol = col.key;
      if (col.key === "selected") th.className = "lp-col-check";
      else if (col.align === "right") th.className = "lp-col-num";
      else if (col.align === "center") th.className = "lp-col-center";

      if (col.key === "stock") {
        th.append(stockColumnHeader(col.label));
      } else if (col.sortable) {
        const sortBtn = node("button", undefined, "dg-th-sort-btn");
        sortBtn.type = "button";
        const arrow = sortKey === col.key ? (sortDir === "asc" ? " ▲" : " ▼") : "";
        sortBtn.textContent = `${col.label}${arrow}`;
        th.setAttribute("aria-sort", sortKey === col.key ? (sortDir === "asc" ? "ascending" : "descending") : "none");
        sortBtn.addEventListener("click", () => {
          if (sortKey === col.key) {
            sortDir = sortDir === "asc" ? "desc" : "asc";
          } else {
            sortKey = col.key;
            sortDir = "asc";
          }
          renderTable();
        });
        th.append(sortBtn);
      } else {
        th.textContent = col.label;
      }

      headTr.append(th);
      leafCols.push({
        th,
        key: col.key,
        label: col.label,
        width: col.width,
        minWidth: col.minWidth,
        stretch: col.stretch,
        resizable: col.key !== "selected",
      });
    }
    thead.replaceChildren(headTr);

    // Attach unified PC column resizers + stretch/width persistence
    attachManualTableColumnResizers(tableEl, TABLE_ID, leafCols, {
      title: "Ширина столбцов — Печать этикеток и ценников",
    });

    // Apply colgroup stretch widths properly so empty table doesn't collapse
    const colgroup = tableEl.querySelector(":scope > colgroup");
    if (colgroup) {
      let hasStretched = false;
      let totalMin = 0;
      const colEls = [...colgroup.querySelectorAll("col")];
      leafCols.forEach((col, i) => {
        const colEl = colEls[i];
        if (!colEl) return;
        if (col.stretch) {
          hasStretched = true;
          colEl.style.width = "";
          colEl.dataset.dgStretch = "1";
          const minW = Math.max(col.minWidth || 120, col.width || 180);
          colEl.style.minWidth = `${minW}px`;
          totalMin += minW;
        } else {
          colEl.dataset.dgStretch = "0";
          const w = col.width || 90;
          colEl.style.width = `${w}px`;
          totalMin += w;
        }
      });
      if (hasStretched) {
        tableEl.style.width = "100%";
        tableEl.style.minWidth = `${totalMin}px`;
      } else {
        tableEl.style.width = `${totalMin}px`;
        tableEl.style.minWidth = `${totalMin}px`;
      }
    }

    // Render tbody (empty state is rendered outside <table> via UI Kit syncTableEmptyState)
    tbody.replaceChildren();
    if (!displayed.length) {
      syncTableEmptyState(tableScroll, rows.length === 0
        ? {
          visible: true,
          title: "Список товаров для печати пуст",
          hint: "Нажмите «Подобрать товары...», отсканируйте штрихкод или нажмите F7 для добавления позиций.",
        }
        : {
          visible: true,
          hint: "По фильтру поиска ничего не найдено.",
        });
      syncSelectionStyles();
      updateFooterSummary();
      return;
    }
    syncTableEmptyState(tableScroll, false);

    const fragment = document.createDocumentFragment();
    displayed.forEach((row, index) => {
      const tr = document.createElement("tr");
      tr.dataset.rowUid = row.uid;
      if (selectedUids.has(row.uid)) tr.classList.add("is-selected");
      if (!row.selected) tr.classList.add("is-unchecked");
      if (flashUids?.has(row.uid)) tr.classList.add("is-flash");

      for (const col of visibleCols) {
        const td = document.createElement("td");
        td.dataset.colKey = col.key;

        if (col.key === "selected") {
          td.className = "lp-col-check";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "lp-check-input";
          cb.checked = Boolean(row.selected);
          cb.dataset.rowCheck = row.uid;
          cb.setAttribute("aria-label", `Выбрать для печати: ${row.name}`);
          td.append(cb);
        } else if (col.key === "line") {
          td.className = "lp-col-center";
          td.textContent = String(index + 1);
        } else if (col.key === "name") {
          td.textContent = row.name;
          td.title = row.name;
        } else if (col.key === "article") {
          td.textContent = row.article || "";
          td.title = row.article || "";
        } else if (col.key === "unit") {
          td.className = "lp-col-center dg-cell-editable";
          td.textContent = row.unit || "шт";
        } else if (col.key === "barcode") {
          td.className = "dg-cell-editable";
          if (row.barcode) {
            td.textContent = row.barcode;
            td.title = row.barcode;
          } else {
            td.textContent = "—";
            td.classList.add("lp-barcode-missing");
            td.title = "Штрихкод не указан (двойной клик для ввода)";
          }
        } else if (col.key === "price") {
          td.className = "lp-col-num dg-cell-editable";
          td.textContent = formatPriceCell(row.price) || "—";
          if (row.price === null || row.price === undefined) td.classList.add("lp-cell-missing");
        } else if (col.key === "template") {
          td.className = "dg-cell-editable";
          td.textContent = row.template || "";
          td.title = row.template || "Двойной клик для выбора шаблона печати";
        } else if (col.key === "quantity") {
          td.className = "lp-col-num dg-cell-editable";
          td.textContent = qtyFmt.format(Number(row.quantity) || 0);
        } else if (col.key === "party") {
          td.className = "dg-cell-editable";
          td.textContent = row.party || "";
        } else if (col.key === "series") {
          td.className = "dg-cell-editable";
          td.textContent = row.series || "";
        } else if (col.key === "stock") {
          td.className = "lp-col-center";
          if (row.stockDetails) {
            const prodRef = {
              id: row.productId,
              name: row.name,
              article: row.article,
              stockDetails: row.stockDetails,
              replacements: row.replacements || [],
            };
            td.append(stockQuantity(prodRef, row.stock ?? 0, stockPopover, catalogueUrl(prodRef)));
            applyStockIndication(td, prodRef, row.stock ?? 0);
          } else if (row.stock !== null && row.stock !== undefined) {
            td.textContent = qtyFmt.format(row.stock);
          } else {
            td.textContent = "—";
            td.classList.add("lp-cell-missing");
          }
        }

        if (EDITABLE_KEYS.has(col.key)) {
          attachPcCellEditTrigger(td, () => startInlineEdit(td, row, col.key));
        }

        tr.append(td);
      }

      fragment.append(tr);
    });
    tbody.append(fragment);
    syncSelectionStyles();
    updateFooterSummary();
  };

  // --- Row selection, keyboard nav, Delete, F2, F7, Ctrl+A, Context menu ---
  attachPcRowSelectionGuard(tableEl);

  const selectByDisplayedIndex = (idx) => {
    const list = getDisplayedRows();
    if (!list.length) return;
    const clamped = Math.max(0, Math.min(list.length - 1, idx));
    const target = list[clamped];
    selectedUids.clear();
    selectedUids.add(target.uid);
    anchorUid = target.uid;
    syncSelectionStyles();
    const tr = tbody.querySelector(`tr[data-row-uid="${CSS.escape(target.uid)}"]`);
    tr?.scrollIntoView({ block: "nearest" });
  };

  const moveSelection = (delta) => {
    const list = getDisplayedRows();
    if (!list.length) return;
    const curIdx = list.findIndex((r) => r.uid === anchorUid);
    if (curIdx < 0) selectByDisplayedIndex(delta > 0 ? 0 : list.length - 1);
    else selectByDisplayedIndex(curIdx + delta);
  };

  const deleteSelectedRows = () => {
    if (!selectedUids.size) return;
    rows = rows.filter((r) => !selectedUids.has(r.uid));
    selectedUids.clear();
    anchorUid = null;
    persistRows();
    renderTable();
  };

  const clearFormData = () => {
    rows = [];
    selectedUids.clear();
    anchorUid = null;
    searchFilter = "";
    tableSearch.setValue?.("");
    if (tableSearch.input) tableSearch.input.value = "";
    hydratedDraftKey = draftStore.getKey();
    draftStore.clear();
    ctxMenu.close();
    stockPopover.close();
    hideBanner();
    renderTable();
  };

  // Delegated click & checkbox change on tbody
  tbody.addEventListener("change", (event) => {
    const cb = event.target.closest("input[data-row-check]");
    if (!cb) return;
    const row = rows.find((r) => r.uid === cb.dataset.rowCheck);
    if (!row) return;
    if (cb.checked && !canSelectRowForPrint(row)) {
      cb.checked = false;
      row.selected = false;
      showBanner("Нельзя выбрать товар с нулевым количеством для печати.", "warn");
      return;
    }
    row.selected = cb.checked;
    const tr = cb.closest("tr");
    tr?.classList.toggle("is-unchecked", !row.selected);
    persistRows();
    updateFooterSummary();
  });

  tbody.addEventListener("click", (event) => {
    if (event.target.closest("input, button, a")) return;
    if (hasActiveTextSelectionIn(tableEl)) return;
    const tr = event.target.closest("tr[data-row-uid]");
    if (!tr) return;
    const displayed = getDisplayedRows();
    const orderedKeys = displayed.map((r) => r.uid);
    const uid = tr.dataset.rowUid;
    const res = applyPcRowSelectionClick(event, {
      key: uid,
      orderedKeys,
      selectedSet: selectedUids,
      anchorKey: anchorUid,
    });
    if (res.changed) {
      anchorUid = res.anchorKey;
      syncSelectionStyles();
    }
  });

  // Row context menu (ПКМ)
  tbody.addEventListener("contextmenu", (event) => {
    const tr = event.target.closest("tr[data-row-uid]");
    if (!tr) return;
    event.preventDefault();
    event.stopPropagation();
    const uid = tr.dataset.rowUid;
    if (!selectedUids.has(uid)) {
      selectedUids.clear();
      selectedUids.add(uid);
      anchorUid = uid;
      syncSelectionStyles();
    }
    const row = rows.find((r) => r.uid === uid);
    if (!row) return;

    const items = [];
    if (row.productId) {
      items.push({
        label: "Открыть карточку товара",
        icon: ICONS.externalLink,
        run: () => {
          const prod = { id: row.productId, name: row.name, article: row.article };
          void openProductCard(prod, tr, catalogueUrl(prod));
        },
      });
      if (canQuickEditNomenclature()) {
        items.push({
          label: "Быстрое редактирование (F2)",
          icon: ICONS.pencil,
          run: () => openQuickEditProductDialog({
            id: row.productId,
            name: row.name,
            article: row.article,
          }),
        });
      }
      items.push({ divider: true });
    }

    items.push(
      {
        label: selectedUids.size > 1 ? `Установить шаблон печати (${selectedUids.size})…` : "Выбрать шаблон печати…",
        icon: ICONS.priceTag,
        run: () => {
          const targetCell = tr.querySelector('td[data-col-key="template"]') || tr.firstElementChild;
          const selectedRows = rows.filter((r) => selectedUids.has(r.uid));
          openTemplatePicker(targetCell, selectedRows.length ? selectedRows : [row]);
        },
      },
      {
        label: "Переместить вверх",
        icon: ICONS.arrowUp,
        disabled: rows.length < 2,
        run: () => moveRows(-1),
      },
      {
        label: "Переместить вниз",
        icon: ICONS.arrowDown,
        disabled: rows.length < 2,
        run: () => moveRows(1),
      },
      {
        label: "Дублировать строку",
        icon: ICONS.copy,
        run: () => {
          const idx = rows.findIndex((r) => r.uid === row.uid);
          const clone = { ...row, uid: `lp-${nextUid++}` };
          rows.splice(idx + 1, 0, clone);
          selectedUids.clear();
          selectedUids.add(clone.uid);
          anchorUid = clone.uid;
          persistRows();
          renderTable();
        },
      },
    );

    if (row.article) {
      items.push({
        label: "Скопировать артикул",
        icon: ICONS.copy,
        run: () => void copyText(row.article),
      });
    }
    if (row.barcode) {
      items.push({
        label: "Скопировать штрихкод",
        icon: ICONS.barcode,
        run: () => void copyText(row.barcode),
      });
    }

    items.push(
      { divider: true },
      {
        label: selectedUids.size > 1 ? `Удалить выбранные (${selectedUids.size})` : "Удалить строку (Del)",
        icon: ICONS.trash,
        danger: true,
        run: () => deleteSelectedRows(),
      },
    );

    ctxMenu.open(event, items);
  });

  // Empty table area ПКМ menu
  attachPcTableEmptyContextMenu(tableScroll, {
    ctxCtrl: ctxMenu,
    getItems: () => [
      {
        label: "Подобрать товары…",
        icon: ICONS.box,
        run: () => pickerModal.open(),
      },
      {
        label: "Найти по штрихкоду (F7)",
        icon: ICONS.barcode,
        run: () => barcodeDialog.open(),
      },
    ],
  });

  // Keyboard navigation + Ctrl+A
  attachPcListKeyboardNav({
    isActive: () => active && isPcDesktopWorkspace() && !pickerModal.isOpen() && !barcodeDialog.isOpen() && !ctxMenu.isOpen(),
    moveSelection: (dir) => {
      if (dir === "top") selectByDisplayedIndex(0);
      else if (dir === "end") selectByDisplayedIndex(getDisplayedRows().length - 1);
      else moveSelection(dir === "up" ? -1 : 1);
    },
    openSelected: () => {
      const row = rows.find((r) => r.uid === anchorUid);
      if (row?.productId) {
        const prod = { id: row.productId, name: row.name, article: row.article };
        void openProductCard(prod, tableEl, catalogueUrl(prod));
      }
    },
    onDelete: () => deleteSelectedRows(),
    openOnF2: false,
    onSelectAll: () => {
      const displayed = getDisplayedRows();
      if (!displayed.length) return;
      selectedUids.clear();
      for (const r of displayed) selectedUids.add(r.uid);
      anchorUid = displayed[displayed.length - 1].uid;
      syncSelectionStyles();
    },
  });

  attachPcSelectAllShortcut({
    isActive: () => active && isPcDesktopWorkspace() && !pickerModal.isOpen() && !barcodeDialog.isOpen(),
    onSelectAll: () => {
      const displayed = getDisplayedRows();
      if (!displayed.length) return;
      selectedUids.clear();
      for (const r of displayed) selectedUids.add(r.uid);
      anchorUid = displayed[displayed.length - 1].uid;
      syncSelectionStyles();
    },
  });

  // Global shortcuts F7 (barcode) & F2 (quick edit)
  document.addEventListener("keydown", (event) => {
    if (!active || pickerModal.isOpen() || barcodeDialog.isOpen()) return;
    const tag = event.target?.tagName;
    const inEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable;
    if (event.key === "F7") {
      event.preventDefault();
      barcodeDialog.open();
    } else if (event.key === "F2" && !inEditable && canQuickEditNomenclature()) {
      const row = rows.find((r) => r.uid === anchorUid);
      if (row?.productId) {
        event.preventDefault();
        openQuickEditProductDialog({ id: row.productId, name: row.name, article: row.article });
      }
    }
  });

  // Background USB HID barcode scanner (works on form & inside picker modal)
  createHidBarcodeScanner({
    isActive: () => active,
    searchInput: () => tableSearch.input,
    canScanWhenDialogOpen: (openDialog) => openDialog === pickerModal.dialog,
    onScan: (code) => {
      if (pickerModal.isOpen()) {
        void handleBarcodeLookup(code, { onFound: (product) => pickerModal.addToBasket(product, 1) });
      } else {
        void handleBarcodeLookup(code);
      }
    },
  });

  // Live sync when product is renamed via F2 anywhere in Aggregator
  document.addEventListener("aggregator-nomenclature-updated", (event) => {
    const updated = event.detail;
    if (!updated?.id) return;
    let touched = false;
    for (const row of rows) {
      if (row.productId === updated.id) {
        if (typeof updated.name === "string" && updated.name.trim()) row.name = updated.name.trim();
        if (typeof updated.article === "string") row.article = updated.article.trim();
        touched = true;
      }
    }
    if (touched) {
      persistRows();
      renderTable();
    }
  });

  // Restore per-user persisted draft once auth state is ready; clear memory on account switch/logout
  document.addEventListener("aggregator-auth-ready", () => {
    restoreDraftIfNeeded();
    if (active) renderTable();
  });

  // Clear working list & persisted draft when the tab/form is explicitly closed
  document.addEventListener("aggregator-dw-function-closed", (event) => {
    if (event.detail?.functionKey !== "label-printing") return;
    clearFormData();
  });

  document.addEventListener("aggregator-clear-user-session-cache", () => {
    rows = [];
    selectedUids.clear();
    anchorUid = null;
    hydratedDraftKey = "";
    renderTable();
  });

  // Sync when global form layouts finish loading
  document.addEventListener("aggregator-form-layouts-loaded", () => {
    colPrefs = loadColPrefs();
    renderTable();
  });

  // Initial hydrate & render (0 network calls on mount)
  restoreDraftIfNeeded();
  renderTable();

  return {
    setActive(isNowActive) {
      active = Boolean(isNowActive);
      if (active) {
        colPrefs = loadColPrefs();
        restoreDraftIfNeeded();
        renderTable();
      } else {
        ctxMenu.close();
        stockPopover.close();
      }
    },
    addProducts(items) {
      if (Array.isArray(items) && items.length) {
        addOrMergeRows(items);
      }
    },
    openWithProducts(items, { replace = false, sourceTitle = "" } = {}) {
      if (replace) {
        rows = [];
        selectedUids.clear();
        anchorUid = null;
        searchFilter = "";
        tableSearch.setValue?.("");
        if (tableSearch.input) tableSearch.input.value = "";
      }
      if (Array.isArray(items) && items.length) {
        addOrMergeRows(items);
        if (sourceTitle) {
          showBanner(`Перенесено товаров из документа «${sourceTitle}»: ${rows.length}`, "info", 4200);
        }
      } else {
        persistRows();
        renderTable();
      }
    },
  };
}
