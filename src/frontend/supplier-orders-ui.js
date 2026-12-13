import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { stockColumnHeader, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { productRowActions } from "./product-row-actions.js";
import { catalogueUrl, productCardButton } from "./product-card.js?v=dw-2";
import { createWarningBadgeElement, matchProductWarnings } from "./product-warnings.js";
import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js";
import {
  buildSupplierOrderClipboard,
  formatExportMoney,
  formatExportQuantity,
  prepareSupplierExportData,
  triggerXlsxDownload,
} from "./supplier-order-export.js?v=supplier-export-2";
import {
  money,
  qtyFmt,
  localDay,
  formatShortDate,
  formatLedgerDate,
  node,
  svgIcon,
  BOX_ICON_PATHS,
  DOC_ICON_PATHS,
  ICONS,
  postedStatusIcon,
  copyText,
  createContextMenu,
  createListNavCluster,
  createDataGridTable,
} from "./onec-ui-kit.js?v=dg-kit-1";

const LINE_ICON_EDIT = "M12.8 3.2l2 2a1.2 1.2 0 010 1.7l-7.9 7.9-3.4.9.9-3.4 7.9-7.9a1.2 1.2 0 011.5-.2z";
const LINE_ICON_DELETE = "M4.5 4.5l9 9M13.5 4.5l-9 9";

function lineActionIcon(pathData) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function todayIsoDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Samara",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const endpoint = "/api/purchasing/supplier-orders";
const quantity = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const decimals = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const currencyCodes = { 643: "RUB", 810: "RUB", 840: "USD", 978: "EUR", 156: "CNY", 398: "KZT", 933: "BYN",
  826: "GBP", 784: "AED", 392: "JPY", 756: "CHF", 949: "TRY" };
const currencyFormats = new Map();

function formatMoney(value, currency) {
  if (value === null) return "—";
  const code = currencyCodes[currency] ?? currency;
  if (!/^[A-Z]{3}$/.test(code)) return decimals.format(value) + (code ? " " + code : "");
  if (!currencyFormats.has(code)) currencyFormats.set(code, new Intl.NumberFormat("ru-RU", { style: "currency", currency: code }));
  return currencyFormats.get(code).format(value);
}

function formatDate(date) {
  return date ? date.slice(0, 10).split("-").reverse().join(".") : "—";
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function cell(row, value, className, label) {
  const node = element("td", undefined, className);
  node.setAttribute("role", "cell");
  if (label) {
    const caption = element("span", label, "supplier-orders-label");
    caption.setAttribute("aria-hidden", "true");
    node.append(caption);
  }
  node.append(typeof value === "string" ? element("span", value) : value);
  row.append(node);
  return node;
}

async function read(path, controller) {
  const response = await fetch(path, { signal: controller.signal });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.message || "Не удалось получить данные из 1С.");
  }
  return response.json();
}

function createNoteEditor() {
  const dialog = document.getElementById("supplier-note-dialog");
  const form = document.getElementById("supplier-note-form");
  const productName = document.getElementById("supplier-note-product");
  const text = document.getElementById("supplier-note-text");
  const status = document.getElementById("supplier-note-status");
  const current = document.getElementById("supplier-note-current");
  const cancel = document.getElementById("supplier-note-cancel");
  const save = document.getElementById("supplier-note-save");
  let editing;

  function setSaving(saving) {
    text.readOnly = save.disabled = cancel.disabled = saving;
  }

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (save.disabled) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    editing = undefined;
    text.value = current.textContent = status.textContent = "";
    productName.replaceChildren();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const state = editing;
    if (!state || save.disabled) return;
    const draft = text.value.trim();
    if (draft === (state.product.note?.text ?? "")) {
      dialog.close();
      return;
    }
    setSaving(true);
    status.textContent = "Сохраняем…";
    try {
      const response = await fetch(`${endpoint}/${state.orderId}/items/${state.product.noteKey}/note`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: draft, revision: state.product.note?.revision ?? null }),
        signal: AbortSignal.timeout(10000),
      });
      const result = await response.json().catch(() => null);
      if (editing !== state || !dialog.open) return;
      if (!result || !response.ok && response.status !== 409) {
        status.textContent = result?.message || "Не удалось сохранить заметку. Повторите попытку.";
        return;
      }
      state.product.note = result.note;
      state.updateButton();
      if (response.ok) {
        dialog.close();
      } else {
        status.textContent = "Заметку уже изменили. Сверьте текст и сохраните снова.";
        current.textContent = result.note?.text ?? "Заметка очищена.";
        current.hidden = false;
      }
    } catch {
      if (editing === state && dialog.open) status.textContent = "Не удалось сохранить заметку. Повторите попытку.";
    } finally {
      if (editing === state) setSaving(false);
    }
  });

  return {
    open(orderId, product, updateButton, cardUrl) {
      editing = { orderId, product, updateButton };
      productName.replaceChildren(
        cardUrl && product.productId
          ? productCardButton({ id: product.productId, name: product.name }, cardUrl, () => { dialog.close(); })
          : document.createTextNode(product.name),
      );
      text.value = product.note?.text ?? "";
      status.textContent = "";
      current.hidden = true;
      setSaving(false);
      dialog.showModal();
    },
    close() { if (dialog.open) dialog.close(); },
  };
}

export function bootstrapSupplierOrders(section, productPricing) {
  const byId = (id) => document.getElementById(id);

  // --- Unified 1C Ledger Shell (.dg-shell + onec-ui-kit.js) ---
  const journal = node("div", undefined, "dg-shell dg-supplier-orders");

  // 1. Top Command Bar
  const toolbar = node("header", undefined, "dg-toolbar");
  const toolLeft = node("div", undefined, "dg-toolbar__left");
  const toolRight = node("div", undefined, "dg-toolbar__right");

  const titleHeading = node("h3", "Заказы поставщикам", "dg-toolbar__title");
  titleHeading.id = "supplier-orders-title";

  const refresh = node("button", undefined, "dg-btn dg-btn--ghost");
  refresh.id = "supplier-orders-refresh";
  refresh.type = "button";
  refresh.title = "Обновить список из 1С";
  refresh.setAttribute("aria-label", "Обновить список");
  refresh.append(svgIcon(ICONS.refresh, "dg-btn__icon"), node("span", "Обновить"));

  let railCollapsed = window.innerWidth <= 960;
  try {
    const savedRail = localStorage.getItem("autoservice.supplierOrders.railCollapsed.v1");
    if (savedRail === "1" || savedRail === "0") railCollapsed = savedRail === "1";
  } catch { /* ignore */ }
  const railToggleBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  railToggleBtn.type = "button";
  railToggleBtn.setAttribute("aria-pressed", String(!railCollapsed));
  railToggleBtn.title = "Показать или скрыть панель фильтров и сведений";
  const railBadge = node("span", "", "dg-filter-badge");
  railBadge.hidden = true;
  railToggleBtn.append(
    svgIcon(["M2.5 3.5h11L9.5 8.2v4.3l-3 1.2V8.2Z"], "dg-btn__icon"),
    node("span", "Фильтры"),
    railBadge,
  );

  toolLeft.append(titleHeading, refresh, railToggleBtn);

  const search = node("form", undefined, "dg-search");
  search.id = "supplier-orders-search";
  search.setAttribute("role", "search");
  const searchIcon = svgIcon(["M7.2 12.2a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z", "M13.8 13.8l-3-3"], "dg-search__icon");
  const queryInput = node("input", undefined, "dg-search__input");
  queryInput.id = "supplier-orders-query";
  queryInput.type = "search";
  queryInput.maxLength = 100;
  queryInput.autocomplete = "off";
  queryInput.placeholder = "Номер, поставщик или покупатель…";
  queryInput.setAttribute("aria-label", "Поиск заказов поставщикам");
  const searchClear = node("button", "×", "dg-search__clear");
  searchClear.type = "button";
  searchClear.hidden = true;
  searchClear.setAttribute("aria-label", "Очистить поиск");
  search.append(searchIcon, queryInput, searchClear);
  toolRight.append(search);
  toolbar.append(toolLeft, toolRight);

  // 2. Main 1C Ledger Table (exact 1C columns + resizable widths)
  const listColumns = [
    { key: "items", label: "Быстрый просмотр товаров", width: 34, align: "center", iconHeader: "box", resizable: false, className: "dg-col-box" },
    { key: "status", label: "Проведение", width: 34, align: "center", iconHeader: "doc", resizable: false, className: "dg-col-status" },
    { key: "date", label: "Дата", width: 86, className: "dg-col-date", sortKey: "date" },
    { key: "number", label: "Номер", width: 114, className: "dg-col-number", sortKey: "number" },
    { key: "state", label: "Состояние", width: 82, className: "dg-col-state" },
    { key: "supplier", label: "Поставщик", className: "dg-col-party", sortKey: "supplier" },
    { key: "buyer", label: "Покупатель", width: 185, className: "dg-col-party", sortKey: "buyer" },
    { key: "amount", label: "Сумма", width: 106, align: "right", className: "dg-col-total", sortKey: "amount" },
    { key: "expectedDate", label: "Дата поступления", width: 132, className: "dg-col-expected" },
  ];
  const { tableEl: listTable, tbody: rows } = createDataGridTable("supplier-orders-list", listColumns);
  listTable.id = "supplier-orders-table";
  rows.id = "supplier-orders-rows";

  // Wire sortable column header buttons inside createDataGridTable <thead>
  const sortButtons = [];
  for (const col of listColumns) {
    if (!col.sortKey) continue;
    const th = listTable.querySelector(`thead th[data-dg-col="${col.key}"]`);
    if (!th) continue;
    const labelSpan = th.querySelector(".dg-th-label");
    const btn = node("button", undefined, "dg-th-sort-btn");
    btn.type = "button";
    btn.dataset.supplierSort = col.sortKey;
    const arrow = node("span", "", "dg-th-sort-arrow");
    arrow.setAttribute("aria-hidden", "true");
    btn.append(node("span", col.label), arrow);
    if (labelSpan) labelSpan.replaceWith(btn);
    else th.prepend(btn);
    sortButtons.push({ field: col.sortKey, th, btn, arrow });
  }

  const scroll = node("div", undefined, "dg-scroll");
  const scrollLoader = node("div", "Загрузка следующих заказов…", "dg-scroll-loader");
  scrollLoader.hidden = true;
  const scrollSentinel = node("div", undefined, "dg-scroll-sentinel");
  scrollSentinel.setAttribute("aria-hidden", "true");
  scroll.append(listTable, scrollLoader, scrollSentinel);

  const status = node("div", "", "dg-banner");
  status.id = "supplier-orders-status";
  status.setAttribute("role", "status");

  // 3. Pinned Bottom Totals, Selection & Navigation Bar
  const listFooter = node("footer", undefined, "dg-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const countLabel = node("span", "Заказов: 0", "dg-footer__count");
  const selChip = node("span", undefined, "dg-footer__sel");
  selChip.hidden = true;
  const selCountText = node("span");
  const selClearBtn = node("button", "Снять", "dg-footer__sel-clear");
  selClearBtn.type = "button";
  selChip.append(selCountText, selClearBtn);
  const moreHint = node("span", "Листайте вниз для автоподгрузки", "dg-footer__hint");
  moreHint.hidden = true;
  footerLeft.append(countLabel, selChip, moreHint);

  const footerRight = node("div", undefined, "dg-footer__right");
  const navClusterCtrl = createListNavCluster({
    onTop: () => selectAndScrollRow(0, "start"),
    onUp: () => stepNav(-1),
    onDown: () => stepNav(1),
    onEnd: () => {
      if (!visibleOrders.length) return;
      selectAndScrollRow(visibleOrders.length - 1, "end");
      if (nextCursor) void loadList(true);
    },
  });
  navClusterCtrl.setDisabled(true);

  const sumLabel = node("span", "Итого по списку:", "dg-footer__sum-label");
  const sumValue = node("strong", "0,00 ₽", "dg-footer__sum-value");
  footerRight.append(navClusterCtrl.el, sumLabel, sumValue);
  listFooter.append(footerLeft, footerRight);

  const tablePane = node("div", undefined, "dg-table-pane");
  tablePane.append(status, scroll, listFooter);

  // 4. Right Filter & Inspector Rail (1C-Style Sidebar)
  const rail = node("aside", undefined, "dg-rail");
  rail.hidden = railCollapsed;
  railToggleBtn.classList.toggle("is-active", !railCollapsed);

  const filtersGroup = node("section", undefined, "dg-rail-section");
  const filterHead = node("div", undefined, "dg-rail-section__head");
  filterHead.append(node("span", "Отбор", "dg-rail-section__title"));
  const activeStateChip = node("span", "Не завершён", "dg-filter-chip");
  activeStateChip.title = "1С автоматически показывает только незавершённые заказы поставщикам";

  const purposeWrap = node("div", undefined, "dg-field-block");
  purposeWrap.append(node("span", "Назначение", "dg-field-block__label"));
  const purposeSeg = node("div", undefined, "dg-segmented");
  purposeSeg.setAttribute("role", "group");
  purposeSeg.setAttribute("aria-label", "Фильтр по назначению заказа");
  const purposeBtns = [];
  for (const [val, label] of [["", "Все"], ["customer", "Под заказ"], ["stock", "На склад"]]) {
    const btn = node("button", label, "dg-segmented__btn");
    btn.type = "button";
    btn.dataset.value = val;
    btn.setAttribute("aria-pressed", String(val === ""));
    purposeBtns.push(btn);
    purposeSeg.append(btn);
  }
  purposeWrap.append(purposeSeg);

  const postedWrap = node("div", undefined, "dg-field-block");
  postedWrap.append(node("span", "Проведение", "dg-field-block__label"));
  const postedSeg = node("div", undefined, "dg-segmented");
  postedSeg.setAttribute("role", "group");
  postedSeg.setAttribute("aria-label", "Фильтр по проведению");
  const postedBtns = [];
  for (const [val, label] of [["", "Все"], ["yes", "Провед."], ["no", "Непров."]]) {
    const btn = node("button", label, "dg-segmented__btn");
    btn.type = "button";
    btn.dataset.value = val;
    btn.setAttribute("aria-pressed", String(val === ""));
    postedBtns.push(btn);
    postedSeg.append(btn);
  }
  postedWrap.append(postedSeg);

  const resetFiltersBtn = node("button", "Сбросить фильтры", "dg-btn dg-btn--subtle dg-rail-reset");
  resetFiltersBtn.type = "button";
  resetFiltersBtn.disabled = true;
  filtersGroup.append(filterHead, activeStateChip, purposeWrap, postedWrap, resetFiltersBtn);

  const inspector = node("section", undefined, "dg-inspector");
  const inspectorTitle = node("div", "Сведения о заказе", "dg-inspector__heading");
  const inspectorBody = node("div", undefined, "dg-inspector__body");
  inspector.append(inspectorTitle, inspectorBody);
  rail.append(filtersGroup, inspector);

  const workspace = node("div", undefined, "dg-workspace");
  workspace.append(tablePane, rail);

  // 5. Quick Goods Preview Popover (Warehouse Box Hover / Click)
  const goodsPopover = node("div", undefined, "dg-goods-popover");
  goodsPopover.setAttribute("role", "region");
  goodsPopover.setAttribute("aria-label", "Товары в заказе поставщику");
  goodsPopover.hidden = true;
  const popHead = node("div", undefined, "dg-goods-popover__head");
  const popTitle = node("span", "", "dg-goods-popover__title");
  const popHeadActions = node("div", undefined, "dg-goods-popover__head-actions");
  const popCount = node("span", "", "dg-goods-popover__count");
  const popOpenBtn = node("button", "Открыть", "dg-goods-popover__open");
  popOpenBtn.type = "button";
  const popCloseBtn = node("button", "×", "dg-goods-popover__close");
  popCloseBtn.type = "button";
  popCloseBtn.setAttribute("aria-label", "Закрыть просмотр товаров");
  popHeadActions.append(popCount, popOpenBtn, popCloseBtn);
  popHead.append(popTitle, popHeadActions);
  const popBody = node("div", undefined, "dg-goods-popover__body");
  goodsPopover.append(popHead, popBody);

  // 6. Unified ПКМ Context Menu (from onec-ui-kit.js)
  const ctxMenu = createContextMenu();

  journal.append(toolbar, workspace, goodsPopover, ctxMenu.el);
  section.replaceChildren(journal);

  const dialog = byId("supplier-order-dialog");
  const orderCardProofs = new Map();
  let currentOrder = null;

  const resolveOrderCardUrl = (product) => {
    const user = window.aggregatorAuthState?.user;
    if (!user || user.isAdmin || user.permissions?.includes("nomenclature")) {
      return catalogueUrl(product);
    }
    const id = product?.id || product?.productId;
    const proof = id ? orderCardProofs.get(id) : null;
    if (currentOrder?.id && id && proof) {
      return `${endpoint}/${encodeURIComponent(currentOrder.id)}/products/${encodeURIComponent(id)}?grant=${encodeURIComponent(proof)}`;
    }
    return null;
  };
  const stockPopover = createIncomingPopover(dialog, "supplier-order-stock-popover", productCardButton, resolveOrderCardUrl);
  const noteEditor = createNoteEditor();
  const title = byId("supplier-order-title");
  const date = byId("supplier-order-date");
  const feedback = byId("supplier-order-status");
  const facts = byId("supplier-order-facts");
  const goodsHead = byId("supplier-order-goods-head");
  const goodsTitle = byId("supplier-order-goods-title");
  const addToggle = byId("supplier-order-add-toggle");
  const addPanel = byId("supplier-order-add-panel");
  const mutationStatus = byId("supplier-order-mutation-status");
  const goodsTable = byId("supplier-order-goods");
  const footer = byId("supplier-order-footer");
  const total = byId("supplier-order-total");
  const retry = byId("supplier-order-retry");
  const modeSwitch = byId("supplier-order-mode-switch");
  const modeWorkBtn = byId("supplier-order-mode-work");
  const modeExportBtn = byId("supplier-order-mode-export");
  const exportView = byId("supplier-order-export-view");
  const exportPricesWrap = byId("supplier-export-prices-wrap");
  const exportPricesCheck = byId("supplier-export-prices");
  const exportUnreceivedWrap = byId("supplier-export-unreceived-wrap");
  const exportUnreceivedCheck = byId("supplier-export-unreceived");
  const exportSelectToggle = byId("supplier-export-select-toggle");
  const exportCopyStatus = byId("supplier-export-copy-status");
  const exportCopyBtn = byId("supplier-export-copy");
  const exportXlsxBtn = byId("supplier-export-xlsx");
  const exportSheetTitle = byId("supplier-export-sheet-title");
  const exportSheetSupplier = byId("supplier-export-sheet-supplier");
  const exportSheetSummary = byId("supplier-export-sheet-summary");
  const exportColumns = byId("supplier-export-columns");
  const exportRows = byId("supplier-export-rows");
  const exportFoot = byId("supplier-export-foot");
  const exportEmpty = byId("supplier-export-empty");

  let active = false;
  let nextCursor = null;
  let listRead;
  let searchTimer;
  let query = "";
  let sortField = "date";
  let direction = "desc";
  let orderRead;
  let selected;
  let mutationController = null;
  let productSearchController = null;
  let productSearchTimer = 0;
  let mutating = false;
  let editingLineKey = null;
  let deletingLineKey = null;
  let dialogMode = "work";
  let exportIncludePrices = true;
  let exportOnlyUnreceived = false;
  let exportSelecting = false;
  let exportCopyTimer = 0;
  const exportExcludedIndices = new Set();
  const seen = new Set();
  const loadedOrders = [];
  let visibleOrders = [];
  const rowById = new Map();
  const orderByRow = new WeakMap();
  const selectedIds = new Set();
  let lastSelectedId = "";
  let activePreviewId = "";
  let inspectorHoverTimer = null;
  let purposeFilter = "";
  let postedFilter = "";
  const orderPreviewCache = new Map();
  let popAbort = null;
  let popHoverOpenTimer = null;
  let popHoverCloseTimer = null;
  let popActiveId = "";
  let popPinnedId = "";
  let popAnchorRow = null;
  let lastOpenedOrderId = "";

  function formatPositionsCount(count) {
    const abs = Math.abs(count) % 100;
    const mod10 = abs % 10;
    if (abs >= 11 && abs <= 19) return `${count} позиций`;
    if (mod10 === 1) return `${count} позиция`;
    if (mod10 >= 2 && mod10 <= 4) return `${count} позиции`;
    return `${count} позиций`;
  }

  function setExportCopyFeedback(message, isError = false) {
    clearTimeout(exportCopyTimer);
    if (!exportCopyStatus) return;
    exportCopyStatus.textContent = message || "";
    exportCopyStatus.dataset.tone = isError ? "error" : "";
    if (message) {
      exportCopyTimer = window.setTimeout(() => {
        if (exportCopyStatus) exportCopyStatus.textContent = "";
      }, 2400);
    }
  }

  function clearExportDom() {
    exportColumns?.replaceChildren();
    exportRows?.replaceChildren();
    exportFoot?.replaceChildren();
    if (exportView) exportView.hidden = true;
    dialog.classList.remove("supplier-orders-dialog--export");
    setExportCopyFeedback("");
  }

  function resetExportState() {
    dialogMode = "work";
    exportIncludePrices = true;
    exportOnlyUnreceived = false;
    exportSelecting = false;
    exportExcludedIndices.clear();
    if (exportPricesCheck) exportPricesCheck.checked = true;
    if (exportUnreceivedCheck) exportUnreceivedCheck.checked = false;
    if (exportSelectToggle) {
      exportSelectToggle.setAttribute("aria-pressed", "false");
      exportSelectToggle.textContent = "Выбрать позиции";
    }
    if (modeWorkBtn) modeWorkBtn.setAttribute("aria-pressed", "true");
    if (modeExportBtn) modeExportBtn.setAttribute("aria-pressed", "false");
    clearExportDom();
  }

  function getExportData(order) {
    return prepareSupplierExportData(order, {
      includePrices: exportIncludePrices,
      onlyUnreceived: exportOnlyUnreceived,
      excludedIndices: exportExcludedIndices,
    });
  }

  function renderExportView(order) {
    if (!order || !exportView || !exportColumns || !exportRows || !exportFoot) return;
    const data = getExportData(order);

    if (exportPricesWrap) exportPricesWrap.hidden = !data.hasPrices;
    if (exportPricesCheck) exportPricesCheck.checked = data.includePrices;
    if (exportUnreceivedWrap) exportUnreceivedWrap.hidden = !data.hasMixedReceipt;
    if (exportUnreceivedCheck) exportUnreceivedCheck.checked = data.onlyUnreceived;
    if (exportSelectToggle) {
      const excludedCount = data.candidateRows.length - data.rows.length;
      exportSelectToggle.setAttribute("aria-pressed", String(exportSelecting));
      exportSelectToggle.textContent = exportSelecting
        ? "Готово"
        : excludedCount > 0
          ? `Выбрано ${data.rows.length} из ${data.candidateRows.length}`
          : "Выбрать позиции";
    }

    const titleText = data.dateText
      ? `Заказ поставщику № ${data.number} от ${data.dateText}`
      : `Заказ поставщику № ${data.number}`;
    if (exportSheetTitle) exportSheetTitle.textContent = titleText;
    if (exportSheetSupplier) {
      exportSheetSupplier.textContent = data.supplier ? `Поставщик: ${data.supplier}` : "";
      exportSheetSupplier.hidden = !data.supplier;
    }
    if (exportSheetSummary) {
      exportSheetSummary.textContent = `${formatPositionsCount(data.rows.length)} · ${formatExportQuantity(data.totalQuantity)} шт.`;
    }

    const headNodes = [];
    if (exportSelecting) {
      const checkTh = element("th", undefined, "supplier-export-col-check");
      checkTh.scope = "col";
      const allBox = element("input");
      allBox.type = "checkbox";
      allBox.setAttribute("aria-label", "Выбрать все позиции");
      const allSelected = data.candidateRows.length > 0 && data.rows.length === data.candidateRows.length;
      const someSelected = data.rows.length > 0 && data.rows.length < data.candidateRows.length;
      allBox.checked = allSelected;
      allBox.indeterminate = someSelected;
      allBox.addEventListener("change", () => {
        if (allBox.checked) {
          for (const row of data.candidateRows) exportExcludedIndices.delete(row.sourceIndex);
        } else {
          for (const row of data.candidateRows) exportExcludedIndices.add(row.sourceIndex);
        }
        renderExportView(order);
      });
      checkTh.append(allBox);
      headNodes.push(checkTh);
    }

    const columns = [
      ["index", "№"],
      ["name", "Наименование"],
      ["article", "Артикул"],
      ["qty", "Кол-во"],
    ];
    if (data.includePrices) {
      columns.push(["price", "Цена"], ["amount", "Сумма"]);
    }
    for (const [key, label] of columns) {
      const th = element("th", label, `supplier-export-col-${key}`);
      th.scope = "col";
      headNodes.push(th);
    }
    exportColumns.replaceChildren(...headNodes);

    const displayRows = exportSelecting ? data.candidateRows : data.rows;
    const bodyFrag = document.createDocumentFragment();
    let visibleNumber = 0;
    for (const item of displayRows) {
      const tr = element("tr", undefined, item.selected ? "" : "is-excluded");
      if (exportSelecting) {
        const checkTd = element("td", undefined, "supplier-export-col-check");
        const box = element("input");
        box.type = "checkbox";
        box.checked = item.selected;
        box.setAttribute("aria-label", `Включить позицию: ${item.name}`);
        box.addEventListener("change", () => {
          if (box.checked) exportExcludedIndices.delete(item.sourceIndex);
          else exportExcludedIndices.add(item.sourceIndex);
          renderExportView(order);
        });
        checkTd.append(box);
        tr.append(checkTd);
      }
      if (item.selected) visibleNumber++;
      tr.append(
        element("td", item.selected ? String(visibleNumber) : "—", "supplier-export-col-index"),
        element("td", item.name, "supplier-export-col-name"),
        element("td", item.article || "—", "supplier-export-col-article"),
        element("td", formatExportQuantity(item.quantity), "supplier-export-col-qty"),
      );
      if (data.includePrices) {
        tr.append(
          element("td", formatExportMoney(item.price, data.currency), "supplier-export-col-price"),
          element("td", formatExportMoney(item.amount, data.currency), "supplier-export-col-amount"),
        );
      }
      bodyFrag.append(tr);
    }
    exportRows.replaceChildren(bodyFrag);

    if (data.rows.length > 0) {
      const footRow = element("tr");
      const labelTd = element("td", "Итого", "supplier-export-foot-label");
      labelTd.colSpan = exportSelecting ? 4 : 3;
      const qtyTd = element("td", formatExportQuantity(data.totalQuantity), "supplier-export-col-qty");
      footRow.append(labelTd, qtyTd);
      if (data.includePrices) {
        footRow.append(
          element("td", "", "supplier-export-col-price"),
          element("td", formatExportMoney(data.totalAmount, data.currency), "supplier-export-col-amount supplier-export-foot-total"),
        );
      }
      exportFoot.replaceChildren(footRow);
    } else {
      exportFoot.replaceChildren();
    }

    const hasRows = data.rows.length > 0;
    const tableWrap = exportView.querySelector(".supplier-export-table-wrap");
    if (tableWrap) tableWrap.hidden = !displayRows.length;
    if (exportEmpty) exportEmpty.hidden = hasRows;
    if (exportCopyBtn) exportCopyBtn.disabled = !hasRows;
    if (exportXlsxBtn) exportXlsxBtn.disabled = !hasRows;
  }

  function setDialogMode(nextMode) {
    if (!currentOrder) return;
    const mode = nextMode === "export" && currentOrder.products.length > 0 ? "export" : "work";
    dialogMode = mode;
    if (modeWorkBtn) modeWorkBtn.setAttribute("aria-pressed", String(mode === "work"));
    if (modeExportBtn) modeExportBtn.setAttribute("aria-pressed", String(mode === "export"));

    if (mode === "export") {
      stockPopover.close();
      closeAddPanel();
      if (editingLineKey || deletingLineKey) {
        editingLineKey = deletingLineKey = null;
        renderProducts(currentOrder.products, currentOrder);
      }
      facts.hidden = true;
      if (goodsHead) goodsHead.hidden = true;
      goodsTitle.hidden = true;
      if (mutationStatus) mutationStatus.hidden = true;
      goodsTable.hidden = true;
      footer.hidden = true;
      dialog.classList.add("supplier-orders-dialog--export");
      if (exportView) exportView.hidden = false;
      renderExportView(currentOrder);
      byId("supplier-order-content").scrollTop = 0;
      return;
    }

    exportSelecting = false;
    clearExportDom();
    facts.hidden = !facts.childElementCount;
    if (goodsHead) goodsHead.hidden = false;
    goodsTitle.hidden = false;
    if (mutationStatus) mutationStatus.hidden = !mutationStatus.textContent;
    goodsTable.hidden = !currentOrder.products.length;
    footer.hidden = currentOrder.amount === null;
  }

  function setMutationMessage(message, tone = "") {
    if (!mutationStatus) return;
    mutationStatus.textContent = message || "";
    mutationStatus.hidden = !message;
    mutationStatus.classList.toggle("is-error", tone === "error");
    mutationStatus.classList.toggle("is-warning", tone === "warning");
  }

  function syncListRow(order) {
    if (Array.isArray(order.products)) {
      orderPreviewCache.set(order.id, order.products);
    }
    const existing = loadedOrders.find((x) => x.id === order.id);
    if (existing) {
      existing.amount = order.amount;
      if (order.posted !== undefined) existing.posted = order.posted;
      if (order.deletionMark !== undefined) existing.deletionMark = order.deletionMark;
      if (order.state !== undefined) existing.state = order.state;
      if (order.expectedDate !== undefined) existing.expectedDate = order.expectedDate;
    }
    const tr = rowById.get(order.id);
    if (tr && existing) {
      updateOrderRowVisuals(tr, existing);
      const amountTd = tr.querySelector('td[data-dg-cell="amount"]');
      if (amountTd) {
        amountTd.textContent = existing.amount === null ? "" : formatMoney(existing.amount, existing.currency);
      }
      const stateTd = tr.querySelector('td[data-dg-cell="state"]');
      if (stateTd) stateTd.textContent = existing.state || "В работе";
      const expectedTd = tr.querySelector('td[data-dg-cell="expectedDate"]');
      if (expectedTd) expectedTd.textContent = existing.expectedDate ? formatShortDate(existing.expectedDate) : "";
    }
    updateFooterStats();
    if (activePreviewId === order.id && existing) renderInspector(existing);
  }

  function updateOrderProofs(order) {
    orderCardProofs.clear();
    if (!order?.products) return;
    for (const product of order.products) {
      if (product.productId && product.cardProof) {
        orderCardProofs.set(product.productId, product.cardProof);
      }
      if (product.replacementCardProofs && typeof product.replacementCardProofs === "object") {
        for (const [repId, proof] of Object.entries(product.replacementCardProofs)) {
          if (repId && proof) orderCardProofs.set(repId, proof);
        }
      }
    }
  }

  function closeAddPanel() {
    clearTimeout(productSearchTimer);
    productSearchController?.abort();
    productSearchController = null;
    if (addPanel) {
      addPanel.hidden = true;
      addPanel.replaceChildren();
    }
    if (addToggle) addToggle.setAttribute("aria-expanded", "false");
  }

  function openAddPanel() {
    if (!currentOrder || !addPanel) return;
    if (!addPanel.hidden) {
      closeAddPanel();
      return;
    }
    const order = currentOrder;
    const pricedSupplier = !order.market;
    let pickedProduct = null;

    addPanel.replaceChildren();
    const form = element("form", undefined, "supplier-order-add-form");
    const headingRow = element("div", undefined, "supplier-order-add-form__head");
    headingRow.append(element("strong", "Добавить товар в заказ"));
    const closeBtn = element("button", "×", "supplier-order-add-form__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть добавление товара");
    closeBtn.addEventListener("click", closeAddPanel);
    headingRow.append(closeBtn);

    const searchField = element("div", undefined, "supplier-order-add-field supplier-order-add-field--search");
    const searchHead = element("div", undefined, "supplier-order-add-search-head");
    const searchLabel = element("label", "Товар из каталога 1С");
    const searchInput = element("input");
    searchInput.id = "supplier-order-add-search";
    searchLabel.htmlFor = searchInput.id;
    const quickCreateBtn = element("button", "+ Создать новый товар", "supplier-order-add-create-top");
    quickCreateBtn.type = "button";
    quickCreateBtn.addEventListener("click", () => {
      openCreateNomenclatureDialog({
        initialQuery: searchInput.value.trim(),
        apiBase: endpoint,
        trigger: quickCreateBtn,
        onCreated: (created) => selectPickedProduct(created),
        onOpenExisting: (existing) => selectPickedProduct(existing),
      });
    });
    searchHead.append(searchLabel, quickCreateBtn);
    searchInput.type = "search";
    searchInput.maxLength = 100;
    searchInput.autocomplete = "off";
    searchInput.placeholder = "Введите название или артикул (от 2 символов)…";
    searchField.append(searchHead, searchInput);

    const resultsBox = element("div", undefined, "supplier-order-add-results");
    resultsBox.hidden = true;
    const pickedBox = element("div", undefined, "supplier-order-add-picked");
    pickedBox.hidden = true;

    const fieldsGrid = element("div", undefined, "supplier-order-add-fields");
    const qtyField = element("label", undefined, "supplier-order-add-field");
    qtyField.append(element("span", "Количество"));
    const qtyInput = element("input");
    qtyInput.type = "number";
    qtyInput.min = "0.001";
    qtyInput.max = "1000000";
    qtyInput.step = "any";
    qtyInput.value = "1";
    qtyInput.required = true;
    qtyField.append(qtyInput);
    fieldsGrid.append(qtyField);

    let priceInput = null;
    let returnDaysInput = null;
    let expectedDateInput = null;
    if (pricedSupplier) {
      const priceField = element("label", undefined, "supplier-order-add-field");
      priceField.append(element("span", "Цена, ₽ *"));
      priceInput = element("input");
      priceInput.type = "number";
      priceInput.min = "0.01";
      priceInput.max = "1000000000000";
      priceInput.step = "0.01";
      priceInput.required = true;
      priceInput.placeholder = "Обязательно";
      priceField.append(priceInput);

      const retField = element("label", undefined, "supplier-order-add-field");
      retField.append(element("span", "Дней на возврат *"));
      returnDaysInput = element("input");
      returnDaysInput.type = "number";
      returnDaysInput.min = "1";
      returnDaysInput.max = "9999";
      returnDaysInput.step = "1";
      returnDaysInput.required = true;
      returnDaysInput.value = "14";
      returnDaysInput.placeholder = "14";
      retField.append(returnDaysInput);

      const dateField = element("label", undefined, "supplier-order-add-field");
      dateField.append(element("span", "Дата поступления *"));
      expectedDateInput = element("input");
      expectedDateInput.type = "date";
      expectedDateInput.required = true;
      expectedDateInput.value = todayIsoDate();
      dateField.append(expectedDateInput);

      fieldsGrid.append(priceField, retField, dateField);
    }

    const panelFeedback = element("p", "", "supplier-orders-feedback supplier-order-add-feedback");
    panelFeedback.setAttribute("role", "status");

    const actionsRow = element("div", undefined, "supplier-order-add-actions");
    const cancelBtn = element("button", "Отмена", "btn btn-light btn-sm");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeAddPanel);
    const submitBtn = element("button", "Добавить в заказ", "btn btn-primary btn-sm");
    submitBtn.type = "submit";
    submitBtn.disabled = true;
    actionsRow.append(cancelBtn, submitBtn);

    const renderPicked = () => {
      pickedBox.replaceChildren();
      if (!pickedProduct) {
        pickedBox.hidden = true;
        submitBtn.disabled = true;
        return;
      }
      pickedBox.hidden = false;
      submitBtn.disabled = mutating;
      const meta = [pickedProduct.brand, pickedProduct.article].filter(Boolean).join(" · ");
      const info = element("div", undefined, "supplier-order-add-picked__info");
      info.append(element("strong", pickedProduct.name));
      if (meta) info.append(element("span", meta));
      const clearPick = element("button", "Выбрать другой", "btn btn-light btn-sm");
      clearPick.type = "button";
      clearPick.addEventListener("click", () => {
        pickedProduct = null;
        renderPicked();
        searchInput.focus();
      });
      pickedBox.append(info, clearPick);
    };

    const selectPickedProduct = (item) => {
      pickedProduct = {
        id: item.id,
        name: item.name || "",
        article: item.article || "",
        brand: item.brand || "",
      };
      resultsBox.hidden = true;
      resultsBox.replaceChildren();
      panelFeedback.textContent = "";
      renderPicked();
      if (pricedSupplier && priceInput && !priceInput.value.trim() && Number.isFinite(item.purchasePrice) && item.purchasePrice > 0) {
        priceInput.value = String(item.purchasePrice);
      }
      if (pricedSupplier && priceInput && !priceInput.value.trim()) {
        priceInput.focus();
      } else {
        qtyInput.focus();
        qtyInput.select();
      }
    };

    const appendCreateProductOption = (term, isEmpty) => {
      if (isEmpty) {
        resultsBox.append(element("p", "В каталоге 1С ничего не найдено.", "supplier-order-add-empty"));
      }
      const createBtn = element("button", undefined, "supplier-order-add-option supplier-order-add-option--create");
      createBtn.type = "button";
      createBtn.append(
        element("span", `+ Создать новую номенклатуру «${term}»`, "supplier-order-add-option__name"),
        element("span", "Создать карточку в 1С и сразу выбрать для этого заказа", "supplier-order-add-option__meta"),
      );
      createBtn.addEventListener("click", () => {
        openCreateNomenclatureDialog({
          initialQuery: term,
          apiBase: endpoint,
          trigger: createBtn,
          onCreated: (created) => selectPickedProduct(created),
          onOpenExisting: (existing) => selectPickedProduct(existing),
        });
      });
      resultsBox.append(createBtn);
    };

    const runProductSearch = async (term) => {
      productSearchController?.abort();
      if (term.length < 2) {
        resultsBox.hidden = true;
        resultsBox.replaceChildren();
        panelFeedback.textContent = "";
        return;
      }
      const controller = new AbortController();
      productSearchController = controller;
      panelFeedback.textContent = "Ищем товары в 1С…";
      try {
        const payload = await read(`${endpoint}/products/search?q=${encodeURIComponent(term)}`, controller);
        if (controller.signal.aborted) return;
        const items = Array.isArray(payload?.items) ? payload.items : [];
        resultsBox.replaceChildren();
        panelFeedback.textContent = "";
        appendCreateProductOption(term, items.length === 0);
        const frag = document.createDocumentFragment();
        for (const item of items) {
          const option = element("button", undefined, "supplier-order-add-option");
          option.type = "button";
          option.append(element("span", item.name, "supplier-order-add-option__name"));
          const sub = [item.brand, item.article].filter(Boolean).join(" · ");
          if (sub) option.append(element("span", sub, "supplier-order-add-option__meta"));
          option.addEventListener("click", () => selectPickedProduct(item));
          frag.append(option);
        }
        resultsBox.append(frag);
        resultsBox.hidden = false;
      } catch (error) {
        if (!controller.signal.aborted) {
          resultsBox.hidden = true;
          panelFeedback.textContent = error.message || "Не удалось выполнить поиск товаров.";
        }
      } finally {
        if (productSearchController === controller) productSearchController = null;
      }
    };

    searchInput.addEventListener("input", () => {
      clearTimeout(productSearchTimer);
      const term = searchInput.value.trim();
      if (term.length < 2) {
        productSearchController?.abort();
        resultsBox.hidden = true;
        resultsBox.replaceChildren();
        panelFeedback.textContent = "";
        return;
      }
      productSearchTimer = window.setTimeout(() => { void runProductSearch(term); }, 250);
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!pickedProduct || mutating || !currentOrder) return;
      const qtyVal = Number(qtyInput.value);
      if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
        panelFeedback.textContent = "Укажите корректное количество.";
        return;
      }
      const body = { productId: pickedProduct.id, quantity: qtyVal };
      if (pricedSupplier) {
        const priceVal = Number(priceInput?.value);
        if (!priceInput?.value.trim() || !Number.isFinite(priceVal) || priceVal <= 0) {
          panelFeedback.textContent = "Укажите цену больше нуля (без цены проведение заказа невозможно).";
          priceInput?.focus();
          return;
        }
        body.price = priceVal;

        const retVal = Number(returnDaysInput?.value);
        if (!returnDaysInput?.value.trim() || !Number.isInteger(retVal) || retVal < 1 || retVal > 9999) {
          panelFeedback.textContent = "Укажите количество дней на возврат (целое число от 1 до 9999).";
          returnDaysInput?.focus();
          return;
        }
        body.returnDays = retVal;

        const dateVal = expectedDateInput?.value.trim() || "";
        if (!dateVal) {
          panelFeedback.textContent = "Укажите дату поступления.";
          expectedDateInput?.focus();
          return;
        }
        body.expectedDate = dateVal;
      }
      mutating = true;
      submitBtn.disabled = cancelBtn.disabled = true;
      panelFeedback.textContent = "Добавляем товар в заказ 1С…";
      setMutationMessage("");
      mutationController?.abort();
      const controller = new AbortController();
      mutationController = controller;
      try {
        const response = await fetch(`${endpoint}/${encodeURIComponent(currentOrder.id)}/products`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        });
        const payload = await response.json().catch(() => null);
        if (controller.signal.aborted || !dialog.open) return;
        if (!response.ok || !payload?.ok) {
          panelFeedback.textContent = payload?.message || "Не удалось добавить товар в заказ.";
          return;
        }
        closeAddPanel();
        if (payload.order) {
          applyUpdatedOrder(payload.order);
        } else {
          await show(selected || currentOrder);
        }
        setMutationMessage(
          payload.warning || `Товар «${pickedProduct.name}» добавлен в заказ.`,
          payload.warning ? "warning" : "",
        );
      } catch (error) {
        if (!controller.signal.aborted && dialog.open) {
          panelFeedback.textContent = error?.message || "Не удалось добавить товар в заказ.";
        }
      } finally {
        if (mutationController === controller) mutationController = null;
        mutating = false;
        if (submitBtn.isConnected) {
          submitBtn.disabled = !pickedProduct;
          cancelBtn.disabled = false;
        }
      }
    });

    form.append(headingRow, searchField, resultsBox, pickedBox, fieldsGrid, panelFeedback, actionsRow);
    addPanel.append(form);
    addPanel.hidden = false;
    addToggle?.setAttribute("aria-expanded", "true");
    searchInput.focus();
  }

  function applyUpdatedOrder(order) {
    currentOrder = order;
    editingLineKey = null;
    deletingLineKey = null;
    exportExcludedIndices.clear();
    exportSelecting = false;
    updateOrderProofs(order);
    syncListRow(order);
    feedback.textContent = "";
    title.textContent = `Заказ поставщику № ${order.number}`;
    date.textContent = formatDate(order.date);
    renderOrder(order);
  }

  async function saveLineEdit(order, product, payloadBody, rowFeedback, disableControls) {
    if (mutating) return;
    mutating = true;
    disableControls(true);
    rowFeedback.textContent = "Сохраняем изменения в 1С…";
    setMutationMessage("");
    mutationController?.abort();
    const controller = new AbortController();
    mutationController = controller;
    try {
      const response = await fetch(
        `${endpoint}/${encodeURIComponent(order.id)}/products/${encodeURIComponent(String(product.lineNumber))}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payloadBody),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        },
      );
      const payload = await response.json().catch(() => null);
      if (controller.signal.aborted || !dialog.open) return;
      if (!response.ok || !payload?.ok) {
        rowFeedback.textContent = payload?.message || "Не удалось изменить строку заказа.";
        return;
      }
      if (payload.order) {
        applyUpdatedOrder(payload.order);
      } else {
        editingLineKey = null;
        await show(selected || order);
      }
      setMutationMessage(
        payload.warning || `Строка «${product.name}» обновлена.`,
        payload.warning ? "warning" : "",
      );
    } catch (error) {
      if (!controller.signal.aborted && dialog.open) {
        rowFeedback.textContent = error?.message || "Не удалось изменить строку заказа.";
      }
    } finally {
      if (mutationController === controller) mutationController = null;
      mutating = false;
      disableControls(false);
    }
  }

  async function deleteOrderLine(order, product, rowFeedback, disableControls) {
    if (mutating) return;
    mutating = true;
    disableControls(true);
    rowFeedback.textContent = "Удаляем строку из заказа 1С…";
    setMutationMessage("");
    mutationController?.abort();
    const controller = new AbortController();
    mutationController = controller;
    try {
      const response = await fetch(
        `${endpoint}/${encodeURIComponent(order.id)}/products/${encodeURIComponent(String(product.lineNumber))}?productId=${encodeURIComponent(product.productId)}`,
        {
          method: "DELETE",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        },
      );
      const payload = await response.json().catch(() => null);
      if (controller.signal.aborted || !dialog.open) return;
      if (!response.ok || !payload?.ok) {
        rowFeedback.textContent = payload?.message || "Не удалось удалить строку заказа.";
        return;
      }
      if (payload.order) {
        applyUpdatedOrder(payload.order);
      } else {
        deletingLineKey = null;
        await show(selected || order);
      }
      setMutationMessage(
        payload.warning || `Строка «${product.name}» удалена из заказа.`,
        payload.warning ? "warning" : "",
      );
    } catch (error) {
      if (!controller.signal.aborted && dialog.open) {
        rowFeedback.textContent = error?.message || "Не удалось удалить строку заказа.";
      }
    } finally {
      if (mutationController === controller) mutationController = null;
      mutating = false;
      disableControls(false);
    }
  }

  function isOrderPosted(order) {
    return order.posted !== false;
  }

  function isOrderDeleted(order) {
    return Boolean(order.deletionMark);
  }

  function matchesClientFilters(order) {
    if (purposeFilter === "customer" && !order.buyer) return false;
    if (purposeFilter === "stock" && order.buyer) return false;
    if (postedFilter === "yes" && !isOrderPosted(order)) return false;
    if (postedFilter === "no" && isOrderPosted(order)) return false;
    return true;
  }

  function syncSortHeaders() {
    for (const entry of sortButtons) {
      const isActive = entry.field === sortField;
      entry.btn.classList.toggle("is-active", isActive);
      entry.th.setAttribute("aria-sort", !isActive ? "none" : direction === "asc" ? "ascending" : "descending");
      entry.arrow.textContent = !isActive ? "" : direction === "asc" ? "▲" : "▼";
    }
  }
  syncSortHeaders();

  function syncFilterUI() {
    const activeCount = [purposeFilter, postedFilter].filter(Boolean).length;
    railBadge.textContent = String(activeCount);
    railBadge.hidden = activeCount === 0;
    resetFiltersBtn.disabled = activeCount === 0 && !query;
    for (const btn of purposeBtns) {
      const on = btn.dataset.value === purposeFilter;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    for (const btn of postedBtns) {
      const on = btn.dataset.value === postedFilter;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  }
  syncFilterUI();

  function renderInspector(order) {
    activePreviewId = order?.id || "";
    if (!order) {
      inspectorBody.replaceChildren(
        node("p", "Наведите или выберите заказ, чтобы увидеть реквизиты и быстро открыть его.", "dg-inspector__empty"),
      );
      return;
    }
    const posted = isOrderPosted(order);
    const deleted = isOrderDeleted(order);
    const frag = document.createDocumentFragment();
    const head = node("div", undefined, "dg-inspector__party-row");
    const statusText = deleted ? "На удаление" : posted ? "Проведён" : "Не проведён";
    const statusCls = deleted ? "dg-pill dg-pill--deleted" : posted ? "dg-pill dg-pill--posted" : "dg-pill dg-pill--draft";
    head.append(
      node("strong", order.supplier || "Без поставщика", "dg-inspector__party"),
      node("span", statusText, statusCls),
    );
    const dl = node("dl", undefined, "dg-inspector__dl");
    const addFact = (dt, dd, cls = "") => {
      const factRow = node("div", undefined, "dg-inspector__fact");
      factRow.append(node("dt", dt), node("dd", dd || "—", cls));
      dl.append(factRow);
    };
    addFact("Номер", `${order.number || "—"} от ${formatShortDate(order.date)}`);
    addFact("Состояние", order.state || "В работе");
    if (order.buyer) addFact("Покупатель", order.buyer);
    if (order.expectedDate) addFact("Поступление", formatShortDate(order.expectedDate));
    addFact("Сумма", order.amount === null ? "Без цены" : formatMoney(order.amount, order.currency), "dg-inspector__sum");

    const openBtn = node("button", "Открыть заказ", "dg-btn dg-btn--outline dg-inspector__open");
    openBtn.type = "button";
    openBtn.onclick = () => void show(order);

    frag.append(head, dl, openBtn);
    inspectorBody.replaceChildren(frag);
  }
  renderInspector(null);

  function syncSelectionUI() {
    for (const [id, tr] of rowById) {
      const sel = selectedIds.has(id);
      tr.classList.toggle("is-selected", sel);
      tr.setAttribute("aria-selected", String(sel));
    }
    if (selectedIds.size > 0) {
      selChip.hidden = false;
      selCountText.textContent = `Выделено: ${selectedIds.size}`;
    } else {
      selChip.hidden = true;
    }
  }

  function clearSelection() {
    selectedIds.clear();
    lastSelectedId = "";
    syncSelectionUI();
  }

  function updateFooterStats() {
    const shownCount = visibleOrders.length;
    const totalLoaded = loadedOrders.length;
    countLabel.textContent = shownCount !== totalLoaded
      ? `Заказов: ${shownCount.toLocaleString("ru-RU")} из ${totalLoaded.toLocaleString("ru-RU")}`
      : `Заказов: ${shownCount.toLocaleString("ru-RU")}`;
    let minor = 0;
    for (const order of visibleOrders) {
      if (typeof order.amount === "number" && Number.isFinite(order.amount)) {
        minor += Math.round(order.amount * 100);
      }
    }
    sumValue.textContent = `${money.format(minor / 100)} ₽`;
    moreHint.hidden = !nextCursor;
    navClusterCtrl.setDisabled(shownCount === 0);
  }

  function selectAndScrollRow(index, edge = "") {
    if (!visibleOrders.length) return;
    const clamped = Math.max(0, Math.min(visibleOrders.length - 1, index));
    const item = visibleOrders[clamped];
    const rowEl = rowById.get(item.id);
    selectedIds.clear();
    selectedIds.add(item.id);
    lastSelectedId = item.id;
    syncSelectionUI();
    renderInspector(item);
    if (edge === "start") scroll.scrollTop = 0;
    else if (edge === "end") scroll.scrollTop = scroll.scrollHeight;
    else rowEl?.scrollIntoView({ block: "nearest" });
    rowEl?.focus({ preventScroll: true });
  }

  function stepNav(delta) {
    if (!visibleOrders.length) return;
    const curIdx = lastSelectedId
      ? visibleOrders.findIndex((x) => x.id === lastSelectedId)
      : (delta > 0 ? -1 : visibleOrders.length);
    selectAndScrollRow((curIdx < 0 ? 0 : curIdx) + delta);
  }

  // --- Goods Preview Popover Controller (delegated, cached, 0 per-row requests unless hovered/clicked) ---
  function positionGoodsPopover(rowEl) {
    if (!rowEl || !rowEl.isConnected) return;
    const rect = rowEl.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left + 8, window.innerWidth - 360));
    const maxW = Math.min(720, window.innerWidth - left - 16);
    goodsPopover.style.left = `${left}px`;
    goodsPopover.style.maxWidth = `${Math.max(320, maxW)}px`;
    goodsPopover.style.top = `${Math.min(rect.bottom + 2, window.innerHeight - 60)}px`;
    requestAnimationFrame(() => {
      if (goodsPopover.hidden || !rowEl.isConnected) return;
      const pr = goodsPopover.getBoundingClientRect();
      if (pr.bottom > window.innerHeight - 10) {
        const above = rect.top - pr.height - 2;
        if (above >= 8) goodsPopover.style.top = `${above}px`;
        else goodsPopover.style.top = `${Math.max(8, window.innerHeight - pr.height - 10)}px`;
      }
    });
  }

  function clearPopAnchorState() {
    if (popAnchorRow) {
      popAnchorRow.classList.remove("is-preview-open");
      const btn = popAnchorRow.querySelector(".dg-box-btn");
      if (btn) {
        btn.classList.remove("is-open");
        btn.setAttribute("aria-expanded", "false");
      }
      popAnchorRow = null;
    }
  }

  function closeGoodsPopover() {
    clearTimeout(popHoverOpenTimer);
    clearTimeout(popHoverCloseTimer);
    popAbort?.abort();
    popAbort = null;
    popActiveId = "";
    popPinnedId = "";
    goodsPopover.hidden = true;
    clearPopAnchorState();
  }

  function renderPopoverProducts(products, orderId) {
    if (!products.length) {
      popCount.textContent = "0 поз.";
      popBody.replaceChildren(node("div", "В заказе нет товаров.", "dg-goods-popover__state"));
      return;
    }
    popCount.textContent = `Позиций: ${products.length}`;
    const ul = node("ul", undefined, "dg-goods-popover__list");
    const frag = document.createDocumentFragment();
    const user = window.aggregatorAuthState?.user;
    const canCatalogue = !user || user.isAdmin || user.permissions?.includes("nomenclature");
    for (const p of products) {
      const li = node("li", undefined, "dg-goods-popover__item");
      const art = node("span", p.article || "—", "dg-goods-popover__art");
      const nameSpan = node("span", undefined, "dg-goods-popover__name");
      const cardUrl = p.productId
        ? (canCatalogue
          ? catalogueUrl({ id: p.productId })
          : (p.cardProof ? `${endpoint}/${encodeURIComponent(orderId)}/products/${encodeURIComponent(p.productId)}?grant=${encodeURIComponent(p.cardProof)}` : null))
        : null;
      if (cardUrl) {
        const cardBtn = productCardButton(
          { id: p.productId, name: p.name || "Без наименования", article: p.article || "" },
          cardUrl,
          () => { closeGoodsPopover(); return null; },
        );
        cardBtn.classList.add("dg-product-link");
        nameSpan.append(cardBtn);
      } else {
        nameSpan.append(document.createTextNode(p.name || "Без наименования"));
      }
      if (p.receipt && p.receipt !== "Не пришёл") {
        nameSpan.append(" ", node("span", p.receipt, "dg-goods-popover__tag"));
      }
      const qty = node("span", `${qtyFmt.format(Number(p.quantity) || 0)} шт.`, "dg-goods-popover__qty");
      li.append(art, nameSpan, qty);
      frag.append(li);
    }
    ul.append(frag);
    popBody.replaceChildren(ul);
  }

  async function showGoodsPopover(rowEl, order, pin = false) {
    clearTimeout(popHoverOpenTimer);
    clearTimeout(popHoverCloseTimer);
    ctxMenu.close();
    if (pin && popPinnedId === order.id && !goodsPopover.hidden) {
      closeGoodsPopover();
      return;
    }
    clearPopAnchorState();
    popAnchorRow = rowEl;
    popAnchorRow.classList.add("is-preview-open");
    const boxBtn = rowEl.querySelector(".dg-box-btn");
    if (boxBtn) {
      boxBtn.classList.add("is-open");
      boxBtn.setAttribute("aria-expanded", "true");
    }
    popActiveId = order.id;
    if (pin) popPinnedId = order.id;
    popCloseBtn.hidden = !pin;
    popTitle.textContent = [order.number || "Заказ", order.supplier].filter(Boolean).join(" · ");
    goodsPopover.hidden = false;
    positionGoodsPopover(rowEl);

    const cached = orderPreviewCache.get(order.id);
    if (cached) {
      renderPopoverProducts(cached, order.id);
      positionGoodsPopover(rowEl);
      return;
    }

    popAbort?.abort();
    const controller = popAbort = new AbortController();
    popCount.textContent = "";
    popBody.replaceChildren(node("div", "Загрузка состава заказа из 1С…", "dg-goods-popover__state"));
    try {
      const data = await read(`${endpoint}/${encodeURIComponent(order.id)}`, controller);
      if (controller.signal.aborted) return;
      const products = Array.isArray(data?.products) ? data.products : [];
      orderPreviewCache.set(order.id, products);
      if (popActiveId === order.id && !goodsPopover.hidden) {
        renderPopoverProducts(products, order.id);
        positionGoodsPopover(rowEl);
      }
    } catch (error) {
      if (!controller.signal.aborted && popActiveId === order.id) {
        popBody.replaceChildren(node("div", error.message || "Не удалось загрузить состав.", "dg-goods-popover__state is-error"));
      }
    }
  }

  // --- Batch Actions via /api/purchasing/documents (relatedAction for supplierOrder) ---
  async function runBatchOrderAction(command, ids) {
    ctxMenu.close();
    closeGoodsPopover();
    if (!ids.length) return;
    const loadingLabels = {
      post: "Проведение заказов поставщикам в 1С…",
      unpost: "Отмена проведения в 1С…",
      toggleDeletionMark: "Изменение пометки удаления в 1С…",
    };
    status.textContent = loadingLabels[command] || "Выполнение операции в 1С…";
    status.dataset.tone = "loading";
    try {
      const response = await fetch("/api/purchasing/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "relatedAction",
          command,
          targets: ids.map((id) => ({ id, kind: "supplierOrder" })),
        }),
        signal: AbortSignal.timeout(65000),
      });
      const res = await response.json().catch(() => null);
      if (!response.ok || !res) {
        throw new Error(res?.message || "Не удалось выполнить операцию в 1С.");
      }
      const updatedList = Array.isArray(res.updated) ? res.updated : [];
      const errList = Array.isArray(res.errors) ? res.errors : [];
      for (const u of updatedList) {
        orderPreviewCache.delete(u.id);
        const item = loadedOrders.find((x) => x.id === u.id);
        if (item) {
          item.posted = Boolean(u.posted);
          item.deletionMark = Boolean(u.deletionMark);
        }
        const tr = rowById.get(u.id);
        if (tr && item) updateOrderRowVisuals(tr, item);
        if (activePreviewId === u.id && item) renderInspector(item);
      }
      if (errList.length) {
        const firstErr = errList[0];
        const prefix = updatedList.length ? `Выполнено: ${updatedList.length}. ` : "";
        status.textContent = `${prefix}Ошибка (${firstErr.number || "заказ"}): ${firstErr.message}`;
        status.dataset.tone = "error";
      } else {
        const okLabels = {
          post: updatedList.length === 1 ? "Заказ проведён." : `Проведено заказов: ${updatedList.length}.`,
          unpost: updatedList.length === 1 ? "Проведение отменено." : `Отменено проведение: ${updatedList.length}.`,
          toggleDeletionMark: updatedList.length === 1
            ? (updatedList[0].deletionMark ? "Заказ помечен на удаление." : "Пометка удаления снята.")
            : `Обновлено заказов: ${updatedList.length}.`,
        };
        status.textContent = okLabels[command] || "Готово.";
        status.dataset.tone = "success";
      }
    } catch (error) {
      status.textContent = error?.message || "Не удалось выполнить операцию в 1С.";
      status.dataset.tone = "error";
    }
  }

  function openOrderContextMenu(event, order, clickedCell) {
    event.preventDefault();
    event.stopPropagation();
    closeGoodsPopover();

    if (!selectedIds.has(order.id)) {
      selectedIds.clear();
      selectedIds.add(order.id);
      lastSelectedId = order.id;
      syncSelectionUI();
    }
    const ids = [...selectedIds];
    const items = ids.map((id) => loadedOrders.find((x) => x.id === id)).filter(Boolean);
    const countSuffix = items.length > 1 ? ` (${items.length})` : "";
    const allDeleted = items.every((x) => isOrderDeleted(x));
    const canPost = items.some((x) => !isOrderPosted(x) && !isOrderDeleted(x));
    const canUnpost = items.some((x) => isOrderPosted(x));

    const menuItems = [
      {
        label: "Открыть",
        kbd: "F2",
        icon: ICONS.openDoc,
        disabled: items.length !== 1,
        run: () => void show(order),
      },
      {
        label: items.length === 1
          ? (isOrderDeleted(order) ? "Снять пометку удаления" : "Пометить на удаление")
          : (allDeleted ? `Снять пометку удаления${countSuffix}` : `Пометить на удаление${countSuffix}`),
        kbd: "Del",
        icon: [...DOC_ICON_PATHS, "M5.8 8.2l4.4 4.4", "M10.2 8.2l-4.4 4.4"],
        danger: true,
        run: () => void runBatchOrderAction("toggleDeletionMark", ids),
      },
      { divider: true },
      {
        label: `Провести${countSuffix}`,
        icon: [...DOC_ICON_PATHS, "M5.5 9.6l1.7 1.7 3.6-3.8"],
        disabled: !canPost,
        run: () => void runBatchOrderAction("post", ids),
      },
      {
        label: `Отменить проведение${countSuffix}`,
        icon: [...DOC_ICON_PATHS, "M10.4 9.5H6.2l1.8-1.8", "M6.2 9.5l1.8 1.8"],
        disabled: !canUnpost,
        run: () => void runBatchOrderAction("unpost", ids),
      },
    ];

    const colKey = clickedCell?.dataset?.dgCell || "";
    const cellValue = (colKey === "number" ? order.number
      : colKey === "supplier" ? order.supplier
        : colKey === "buyer" ? order.buyer : "").trim();
    const copyValue = (clickedCell?.textContent || "").trim();

    if (cellValue || (copyValue && copyValue !== "—")) {
      menuItems.push({ divider: true });
      if (cellValue && ["number", "supplier", "buyer"].includes(colKey)) {
        const colName = colKey === "number" ? "Номер" : colKey === "supplier" ? "Поставщик" : "Покупатель";
        const shortVal = cellValue.length > 22 ? `${cellValue.slice(0, 22)}…` : cellValue;
        menuItems.push({
          label: `Найти: ${colName} — ${shortVal}`,
          icon: ["M7.2 12.2a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z", "M13.8 13.8l-3-3"],
          run: () => {
            queryInput.value = cellValue;
            query = normalizedQuery();
            searchClear.hidden = !queryInput.value;
            syncFilterUI();
            void loadList();
          },
        });
      }
      if (copyValue && copyValue !== "—") {
        menuItems.push({
          label: "Копировать",
          kbd: "Ctrl+C",
          icon: ICONS.copy,
          run: () => { void copyText(copyValue); },
        });
      }
    }

    menuItems.push(
      { divider: true },
      {
        label: "Обновить",
        icon: ICONS.refresh,
        run: () => { orderPreviewCache.clear(); void loadList(); },
      },
    );

    ctxMenu.open(event, menuItems);
  }

  function updateOrderRowVisuals(row, order) {
    const posted = isOrderPosted(order);
    const deleted = isOrderDeleted(order);
    row.className = "dg-row"
      + (deleted ? " is-deleted" : posted ? " is-posted" : " is-draft")
      + (selectedIds.has(order.id) ? " is-selected" : "");
    row.title = deleted
      ? "Помечен на удаление — двойной клик для просмотра, ПКМ для снятия пометки"
      : posted ? "Проведён — двойной клик для открытия" : "Не проведён — двойной клик для открытия";
    const statusCell = row.cells[1];
    if (statusCell) statusCell.replaceChildren(postedStatusIcon(posted, deleted));
  }

  function createOrderRow(order, todayIso) {
    const row = node("tr", undefined, "dg-row");
    row.dataset.supplierOrderId = order.id;
    row.tabIndex = 0;
    row.setAttribute("role", "row");
    row.setAttribute("aria-label", `Заказ № ${order.number}`);

    // Col 0: Warehouse box icon (quick goods preview)
    const boxTd = node("td", undefined, "dg-col-box dg-align-center");
    boxTd.dataset.dgCell = "items";
    const boxBtn = node("button", undefined, "dg-box-btn");
    boxBtn.type = "button";
    boxBtn.title = "Быстрый просмотр товаров в заказе";
    boxBtn.setAttribute("aria-label", `Товары заказа № ${order.number}`);
    boxBtn.setAttribute("aria-expanded", "false");
    boxBtn.append(svgIcon(BOX_ICON_PATHS, "dg-box-icon"));
    boxTd.append(boxBtn);

    // Col 1: Status icon (posted / draft / deleted)
    const statusTd = node("td", undefined, "dg-col-status dg-align-center");
    statusTd.dataset.dgCell = "status";

    // Col 2: Date (HH:MM for today, DD.MM.YYYY for earlier days)
    const dateTd = node("td", formatLedgerDate(order.date, todayIso), "dg-col-date");
    dateTd.dataset.dgCell = "date";
    dateTd.title = order.date ? formatShortDate(order.date) : "";

    // Col 3: Number
    const numberTd = node("td", order.number || "—", "dg-col-number");
    numberTd.dataset.dgCell = "number";
    numberTd.title = order.number || "";

    // Col 4: State ("В работе" etc.)
    const stateText = order.state || "В работе";
    const stateTd = node("td", stateText, "dg-col-state");
    stateTd.dataset.dgCell = "state";
    stateTd.title = stateText;

    // Col 5: Supplier
    const supplierTd = node("td", order.supplier || "—", "dg-col-party");
    supplierTd.dataset.dgCell = "supplier";
    supplierTd.title = order.supplier || "";

    // Col 6: Buyer
    const buyerTd = node("td", order.buyer || "", "dg-col-party");
    buyerTd.dataset.dgCell = "buyer";
    buyerTd.title = order.buyer || "";

    // Col 7: Amount
    const amountText = order.amount === null ? "" : formatMoney(order.amount, order.currency);
    const amountTd = node("td", amountText, "dg-col-total dg-align-right");
    amountTd.dataset.dgCell = "amount";

    // Col 8: Expected receipt date
    const expectedText = order.expectedDate ? formatShortDate(order.expectedDate) : "";
    const expectedTd = node("td", expectedText, "dg-col-expected");
    expectedTd.dataset.dgCell = "expectedDate";

    row.append(boxTd, statusTd, dateTd, numberTd, stateTd, supplierTd, buyerTd, amountTd, expectedTd);
    updateOrderRowVisuals(row, order);
    row.setAttribute("aria-selected", String(selectedIds.has(order.id)));
    rowById.set(order.id, row);
    orderByRow.set(row, order);
    return row;
  }

  function renderFilteredRows() {
    const todayIso = localDay(0);
    rows.replaceChildren();
    rowById.clear();
    visibleOrders = loadedOrders.filter(matchesClientFilters);
    const frag = document.createDocumentFragment();
    for (const order of visibleOrders) {
      frag.append(createOrderRow(order, todayIso));
    }
    rows.append(frag);
    if (!visibleOrders.length && loadedOrders.length) {
      status.textContent = "Нет заказов, подходящих под выбранные фильтры.";
      delete status.dataset.tone;
    } else if (visibleOrders.length && status.dataset.tone !== "error" && status.dataset.tone !== "success") {
      status.textContent = "";
      delete status.dataset.tone;
    }
    updateFooterStats();
    const previewItem = visibleOrders.find((x) => x.id === activePreviewId) || visibleOrders[0] || null;
    renderInspector(previewItem);
  }

  function clearRows() {
    rows.replaceChildren();
    seen.clear();
    loadedOrders.length = 0;
    visibleOrders = [];
    rowById.clear();
    selectedIds.clear();
    lastSelectedId = "";
    nextCursor = null;
    scrollLoader.hidden = true;
    syncSelectionUI();
    updateFooterStats();
    renderInspector(null);
  }

  function cancelList() {
    listRead?.controller.abort();
    listRead = undefined;
    rows.removeAttribute("aria-busy");
    refresh.disabled = false;
    scrollLoader.hidden = true;
  }

  function normalizedQuery() {
    return queryInput.value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
  }

  function maybeLoadMore() {
    if (!active || !nextCursor || listRead || !journal.isConnected) return;
    const sRect = scrollSentinel.getBoundingClientRect();
    const rRect = scroll.getBoundingClientRect();
    if (rRect.height > 0 && sRect.top <= rRect.bottom + 240) {
      void loadList(true);
    }
  }

  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) maybeLoadMore();
    }, { root: scroll, rootMargin: "240px 0px" }).observe(scrollSentinel);
  }

  async function loadList(append = false) {
    clearTimeout(searchTimer);
    const params = new URLSearchParams();
    if (sortField !== "date" || direction !== "desc") {
      params.set("sort", sortField);
      params.set("direction", direction);
    }
    if (query) params.set("q", query);
    const key = params.toString();
    if (!active || (append && (!nextCursor || listRead)) || (listRead?.key === key && !listRead.append)) return;
    cancelList();
    if (append) {
      params.set("after", nextCursor);
    } else {
      ctxMenu.close();
      closeGoodsPopover();
      clearRows();
    }
    const controller = new AbortController();
    const request = { controller, key, append };
    listRead = request;
    refresh.disabled = true;
    rows.setAttribute("aria-busy", "true");
    if (append) {
      scrollLoader.hidden = false;
    } else {
      status.textContent = query ? "Выполняется поиск…" : "Загрузка заказов из 1С…";
      status.dataset.tone = "loading";
    }
    try {
      const page = await read(params.size ? `${endpoint}?${params}` : endpoint, controller);
      if (controller.signal.aborted) return;
      const todayIso = localDay(0);
      const batch = document.createDocumentFragment();
      for (const order of page.orders) {
        if (seen.has(order.id)) continue;
        seen.add(order.id);
        loadedOrders.push(order);
        if (matchesClientFilters(order)) {
          visibleOrders.push(order);
          batch.append(createOrderRow(order, todayIso));
        }
      }
      rows.append(batch);
      nextCursor = page.nextCursor;
      if (!append) {
        if (!loadedOrders.length) {
          status.textContent = query ? "Заказы по запросу не найдены." : "Нет заказов поставщикам в работе.";
          delete status.dataset.tone;
        } else if (!visibleOrders.length) {
          status.textContent = "Нет заказов, подходящих под выбранные фильтры.";
          delete status.dataset.tone;
        } else {
          status.textContent = "";
          delete status.dataset.tone;
        }
      }
      updateFooterStats();
      if (!activePreviewId && visibleOrders.length) renderInspector(visibleOrders[0]);
      requestAnimationFrame(() => maybeLoadMore());
    } catch (error) {
      if (!controller.signal.aborted) {
        status.textContent = error.message;
        status.dataset.tone = "error";
      }
    } finally {
      if (listRead === request) {
        listRead = undefined;
        rows.removeAttribute("aria-busy");
        refresh.disabled = false;
        scrollLoader.hidden = true;
      }
    }
  }

  function renderProducts(products, order) {
    const pricedSupplier = !order.market;
    const titles = [["name", "Номенклатура"], ["article", "Артикул"], ["quantity", "Количество"]];
    if (pricedSupplier) titles.push(["price", "Цена"]);
    titles.push(["stock", "Остаток"]);
    if (pricedSupplier) titles.push(["returnDays", "Дней на возврат"], ["expectedDate", "Дата поступления"], ["amount", "Сумма"]);
    titles.push(["receipt", "Поступление"]);
    byId("supplier-order-columns").replaceChildren(...titles.map(([key, label]) => {
      const node = element("th", key === "stock" ? undefined : label, `supplier-order-${key}`);
      if (key === "stock") {
        node.append(stockColumnHeader(label));
        node.title = "Остаток с учётом заказов: оригинал и замена";
      }
      node.scope = "col";
      node.setAttribute("role", "columnheader");
      return node;
    }));
    const colSpan = titles.length;
    const batch = document.createDocumentFragment();
    for (const product of products) {
      const row = element("tr");
      row.setAttribute("role", "row");
      const lineKey = product.lineNumber && product.productId ? `${product.lineNumber}:${product.productId}` : null;
      const values = {
        ...product, article: product.article || "—", quantity: quantity.format(product.quantity),
        stock: stockQuantity(product, product.stock, stockPopover, undefined, { mobileTags: true }), returnDays: quantity.format(product.returnDays),
        price: formatMoney(product.price, order.currency), amount: formatMoney(product.amount, order.currency),
        expectedDate: formatDate(product.expectedDate),
      };
      const name = document.createDocumentFragment();
      const actions = productRowActions(product, productPricing?.available() ? productPricing.open : undefined);
      const cardProduct = { id: product.productId, name: product.name };
      const cardUrl = resolveOrderCardUrl(cardProduct);
      const inferredBrand = product.brand
        || (typeof product.name === "string" && product.name.includes("|") ? product.name.split("|").pop().trim() : "");
      const warningBadge = createWarningBadgeElement(matchProductWarnings({
        title: product.name,
        article: product.article,
        brand: inferredBrand,
      }));
      if (warningBadge) row.classList.add("offer-row--has-warning");
      name.append(cardUrl ? productCardButton(cardProduct, cardUrl, () => { stockPopover.close(); })
        : element("span", product.name));
      if (warningBadge) name.append(" ", warningBadge);
      name.append(actions);
      if (product.noteKey) {
        const button = element("button", undefined, "supplier-note-button");
        const icon = element("img", undefined, "supplier-note-icon");
        const preview = element("span", undefined, "supplier-note-preview");
        icon.src = "/product-note.png";
        icon.alt = "";
        button.type = "button";
        button.append(icon);
        const updateButton = () => {
          const action = product.note ? "Заметка" : "Добавить заметку";
          button.title = action;
          button.setAttribute("aria-label", `${action}: ${product.name}`);
          button.dataset.hasNote = String(Boolean(product.note));
          preview.textContent = product.note?.text ?? "";
          preview.hidden = !product.note;
        };
        updateButton();
        button.addEventListener("click", () => {
          stockPopover.close();
          noteEditor.open(order.id, product, updateButton, cardUrl);
        });
        actions.append(button);
        name.append(preview);
      }
      if (lineKey) {
        const isEditing = editingLineKey === lineKey;
        const isDeleting = deletingLineKey === lineKey;
        const editBtn = element(
          "button",
          undefined,
          `supplier-order-line-icon-btn supplier-order-line-btn${isEditing ? " is-editing" : ""}`,
        );
        editBtn.type = "button";
        editBtn.title = isEditing ? "Свернуть редактирование" : "Изменить строку";
        editBtn.setAttribute("aria-label", `Изменить строку: ${product.name}`);
        editBtn.setAttribute("aria-expanded", String(isEditing));
        editBtn.append(lineActionIcon(LINE_ICON_EDIT));
        editBtn.addEventListener("click", () => {
          stockPopover.close();
          deletingLineKey = null;
          editingLineKey = editingLineKey === lineKey ? null : lineKey;
          renderProducts(order.products, order);
        });
        const deleteBtn = element(
          "button",
          undefined,
          `supplier-order-line-icon-btn supplier-order-line-btn supplier-order-line-btn--danger${isDeleting ? " is-confirming" : ""}`,
        );
        deleteBtn.type = "button";
        deleteBtn.title = "Удалить строку из заказа";
        deleteBtn.setAttribute("aria-label", `Удалить строку: ${product.name}`);
        deleteBtn.setAttribute("aria-expanded", String(isDeleting));
        deleteBtn.append(lineActionIcon(LINE_ICON_DELETE));
        deleteBtn.addEventListener("click", () => {
          stockPopover.close();
          editingLineKey = null;
          deletingLineKey = deletingLineKey === lineKey ? null : lineKey;
          renderProducts(order.products, order);
        });
        actions.append(editBtn, deleteBtn);
      }
      values.name = name;
      for (const [key, label] of titles) {
        const node = cell(row, values[key], `supplier-order-${key}`, key === "name" ? "" : label);
        if (key === "stock" && product.stock <= 0) node.classList.add("supplier-order-no-stock");
        if (key === "receipt") node.dataset.receipt = product.receipt === "Пришёл" ? "received"
          : product.receipt.startsWith("Пришло ") ? "partial" : "waiting";
      }
      batch.append(row);

      if (lineKey && editingLineKey === lineKey) {
        const editRow = element("tr", undefined, "supplier-order-edit-row");
        const editTd = element("td");
        editTd.colSpan = colSpan;
        const form = element("form", undefined, "supplier-order-inline-edit");
        const fields = element("div", undefined, "supplier-order-inline-edit__fields");

        const qtyWrap = element("label", undefined, "supplier-order-add-field");
        qtyWrap.append(element("span", "Количество"));
        const qtyInput = element("input");
        qtyInput.type = "number";
        qtyInput.min = "0.001";
        qtyInput.max = "1000000";
        qtyInput.step = "any";
        qtyInput.value = String(product.quantity);
        qtyInput.required = true;
        qtyWrap.append(qtyInput);
        fields.append(qtyWrap);

        let priceInput = null;
        let retInput = null;
        let dateInput = null;
        if (pricedSupplier) {
          const priceWrap = element("label", undefined, "supplier-order-add-field");
          priceWrap.append(element("span", "Цена, ₽ *"));
          priceInput = element("input");
          priceInput.type = "number";
          priceInput.min = "0.01";
          priceInput.max = "1000000000000";
          priceInput.step = "0.01";
          priceInput.required = true;
          priceInput.value = product.price === null ? "" : String(product.price);
          priceWrap.append(priceInput);

          const retWrap = element("label", undefined, "supplier-order-add-field");
          retWrap.append(element("span", "Дней на возврат"));
          retInput = element("input");
          retInput.type = "number";
          retInput.min = "0";
          retInput.max = "9999";
          retInput.step = "1";
          retInput.value = String(product.returnDays ?? 0);
          retWrap.append(retInput);

          const dateWrap = element("label", undefined, "supplier-order-add-field");
          dateWrap.append(element("span", "Дата поступления"));
          dateInput = element("input");
          dateInput.type = "date";
          dateInput.value = product.expectedDate ? product.expectedDate.slice(0, 10) : "";
          dateWrap.append(dateInput);

          fields.append(priceWrap, retWrap, dateWrap);
        }

        const rowFeedback = element("p", "", "supplier-orders-feedback supplier-order-inline-edit__status");
        rowFeedback.setAttribute("role", "status");
        const btns = element("div", undefined, "supplier-order-inline-edit__actions");
        const saveBtn = element("button", "Сохранить", "btn btn-primary btn-sm");
        saveBtn.type = "submit";
        const cancelBtn = element("button", "Отмена", "btn btn-light btn-sm");
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", () => {
          editingLineKey = null;
          renderProducts(order.products, order);
        });
        btns.append(saveBtn, cancelBtn);

        form.addEventListener("submit", (event) => {
          event.preventDefault();
          const qtyVal = Number(qtyInput.value);
          if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
            rowFeedback.textContent = "Укажите корректное количество.";
            return;
          }
          const payload = { productId: product.productId, quantity: qtyVal };
          if (pricedSupplier) {
            const priceVal = Number(priceInput?.value);
            if (!priceInput?.value.trim() || !Number.isFinite(priceVal) || priceVal <= 0) {
              rowFeedback.textContent = "Укажите цену больше нуля (без цены проведение заказа невозможно).";
              priceInput?.focus();
              return;
            }
            payload.price = priceVal;
            if (retInput?.value.trim() !== "") {
              const retVal = Number(retInput.value);
              if (!Number.isInteger(retVal) || retVal < 0 || retVal > 9999) {
                rowFeedback.textContent = "Дней на возврат: целое число от 0 до 9999.";
                return;
              }
              payload.returnDays = retVal;
            }
            payload.expectedDate = dateInput?.value.trim() || null;
          }
          void saveLineEdit(order, product, payload, rowFeedback, (disabled) => {
            saveBtn.disabled = cancelBtn.disabled = qtyInput.disabled = disabled;
            if (priceInput) priceInput.disabled = disabled;
            if (retInput) retInput.disabled = disabled;
            if (dateInput) dateInput.disabled = disabled;
          });
        });

        form.append(fields, btns, rowFeedback);
        editTd.append(form);
        editRow.append(editTd);
        batch.append(editRow);
      } else if (lineKey && deletingLineKey === lineKey) {
        const delRow = element("tr", undefined, "supplier-order-edit-row supplier-order-edit-row--danger");
        const delTd = element("td");
        delTd.colSpan = colSpan;
        const bar = element("div", undefined, "supplier-order-delete-confirm");
        bar.append(element("span", `Удалить «${product.name}» (${quantity.format(product.quantity)} шт.) из заказа?`));
        const btns = element("div", undefined, "supplier-order-delete-confirm__actions");
        const confirmBtn = element("button", "Удалить строку", "btn btn-danger btn-sm");
        confirmBtn.type = "button";
        const cancelBtn = element("button", "Отмена", "btn btn-light btn-sm");
        cancelBtn.type = "button";
        const rowFeedback = element("p", "", "supplier-orders-feedback supplier-order-inline-edit__status");
        rowFeedback.setAttribute("role", "status");
        cancelBtn.addEventListener("click", () => {
          deletingLineKey = null;
          renderProducts(order.products, order);
        });
        confirmBtn.addEventListener("click", () => {
          void deleteOrderLine(order, product, rowFeedback, (disabled) => {
            confirmBtn.disabled = cancelBtn.disabled = disabled;
          });
        });
        btns.append(confirmBtn, cancelBtn);
        bar.append(btns, rowFeedback);
        delTd.append(bar);
        delRow.append(delTd);
        batch.append(delRow);
      }
    }
    byId("supplier-order-products").replaceChildren(batch);
    goodsTable.hidden = !products.length;
    if (!products.length) feedback.textContent = "В заказе нет товаров.";
  }

  function renderOrder(order) {
    facts.replaceChildren();
    for (const [label, value] of [["Поставщик", order.supplier], ["Договор", order.contract], ["Заказ покупателя", order.buyer]]) {
      if (!value) continue;
      const fact = element("div");
      fact.append(element("dt", label), element("dd", value));
      facts.append(fact);
    }
    if (modeSwitch) modeSwitch.hidden = !order.products.length;
    if (order.amount !== null) {
      total.querySelector("strong").textContent = formatMoney(order.amount, order.currency);
    }
    renderProducts(order.products, order);
    if (dialogMode === "export" && order.products.length > 0) {
      setDialogMode("export");
    } else {
      setDialogMode("work");
    }
  }

  async function show(order) {
    if (!active) return;
    ctxMenu.close();
    closeGoodsPopover();
    stockPopover.close();
    closeAddPanel();
    resetExportState();
    mutationController?.abort();
    editingLineKey = null;
    deletingLineKey = null;
    setMutationMessage("");
    orderRead?.abort();
    const controller = new AbortController();
    orderRead = controller;
    selected = order;
    lastOpenedOrderId = order.id;
    currentOrder = null;
    orderCardProofs.clear();
    const openerRow = rowById.get(order.id);
    if (openerRow && document.activeElement !== openerRow) {
      openerRow.focus({ preventScroll: true });
    }
    title.textContent = `Заказ поставщику № ${order.number}`;
    date.textContent = formatDate(order.date);
    facts.replaceChildren();
    facts.hidden = goodsTitle.hidden = goodsTable.hidden = retry.hidden = footer.hidden = true;
    if (goodsHead) goodsHead.hidden = true;
    if (modeSwitch) modeSwitch.hidden = true;
    byId("supplier-order-content").scrollTop = 0;
    feedback.textContent = "Загружаются товары…";
    if (!dialog.open) dialog.showModal();
    title.focus();
    try {
      const data = await read(`${endpoint}/${order.id}`, controller);
      if (controller.signal.aborted || !dialog.open) return;
      currentOrder = data;
      if (Array.isArray(data?.products)) orderPreviewCache.set(data.id, data.products);
      updateOrderProofs(data);
      feedback.textContent = "";
      title.textContent = `Заказ поставщику № ${data.number}`;
      date.textContent = formatDate(data.date);
      renderOrder(data);
    } catch (error) {
      if (controller.signal.aborted || !dialog.open) return;
      feedback.textContent = error.message;
      retry.hidden = false;
    }
  }

  function clear() {
    active = false;
    clearTimeout(searchTimer);
    clearTimeout(inspectorHoverTimer);
    ctxMenu.close();
    closeGoodsPopover();
    orderPreviewCache.clear();
    cancelList();
    clearRows();
    orderRead?.abort();
    mutationController?.abort();
    closeAddPanel();
    status.textContent = "";
    delete status.dataset.tone;
    noteEditor.close();
    if (dialog.open) dialog.close();
  }

  // --- List Toolbar, Rail, Popover & Delegated Row Events ---
  refresh.addEventListener("click", () => {
    orderPreviewCache.clear();
    void loadList();
  });
  railToggleBtn.addEventListener("click", () => {
    railCollapsed = !railCollapsed;
    rail.hidden = railCollapsed;
    railToggleBtn.setAttribute("aria-pressed", String(!railCollapsed));
    railToggleBtn.classList.toggle("is-active", !railCollapsed);
    try { localStorage.setItem("autoservice.supplierOrders.railCollapsed.v1", railCollapsed ? "1" : "0"); } catch { /* ignore */ }
  });
  selClearBtn.addEventListener("click", () => clearSelection());
  for (const btn of purposeBtns) {
    btn.addEventListener("click", () => {
      const val = btn.dataset.value || "";
      if (purposeFilter === val) return;
      purposeFilter = val;
      syncFilterUI();
      renderFilteredRows();
    });
  }
  for (const btn of postedBtns) {
    btn.addEventListener("click", () => {
      const val = btn.dataset.value || "";
      if (postedFilter === val) return;
      postedFilter = val;
      syncFilterUI();
      renderFilteredRows();
    });
  }
  resetFiltersBtn.addEventListener("click", () => {
    const queryChanged = Boolean(query);
    purposeFilter = "";
    postedFilter = "";
    query = "";
    queryInput.value = "";
    searchClear.hidden = true;
    syncFilterUI();
    if (queryChanged) void loadList();
    else renderFilteredRows();
  });

  popCloseBtn.addEventListener("click", () => closeGoodsPopover());
  popOpenBtn.addEventListener("click", () => {
    const id = popActiveId;
    closeGoodsPopover();
    const order = loadedOrders.find((x) => x.id === id);
    if (order) void show(order);
  });
  goodsPopover.addEventListener("mouseenter", () => { clearTimeout(popHoverCloseTimer); });
  goodsPopover.addEventListener("mouseleave", () => {
    if (popPinnedId) return;
    clearTimeout(popHoverCloseTimer);
    popHoverCloseTimer = setTimeout(() => closeGoodsPopover(), 180);
  });

  const scheduleRowInspect = (order, immediate = false) => {
    if (!order || order.id === activePreviewId) return;
    clearTimeout(inspectorHoverTimer);
    if (immediate) {
      renderInspector(order);
      return;
    }
    inspectorHoverTimer = setTimeout(() => {
      if (order.id !== activePreviewId) renderInspector(order);
    }, 90);
  };

  rows.addEventListener("mouseover", (event) => {
    const tr = event.target.closest("tr[data-supplier-order-id]");
    if (tr) {
      const order = orderByRow.get(tr);
      if (order) scheduleRowInspect(order, false);
    }
    const boxBtn = event.target.closest(".dg-box-btn");
    if (boxBtn) {
      clearTimeout(popHoverCloseTimer);
      const trBox = boxBtn.closest("tr[data-supplier-order-id]");
      const order = trBox && orderByRow.get(trBox);
      if (order && (!popPinnedId || popPinnedId === order.id)) {
        if (popActiveId === order.id && !goodsPopover.hidden) return;
        clearTimeout(popHoverOpenTimer);
        const delay = orderPreviewCache.has(order.id) ? 70 : 160;
        popHoverOpenTimer = setTimeout(() => { void showGoodsPopover(trBox, order, false); }, delay);
      }
    }
  });
  rows.addEventListener("mouseout", (event) => {
    const boxBtn = event.target.closest(".dg-box-btn");
    if (!boxBtn) return;
    if (boxBtn.contains(event.relatedTarget)) return;
    clearTimeout(popHoverOpenTimer);
    if (popPinnedId) return;
    clearTimeout(popHoverCloseTimer);
    popHoverCloseTimer = setTimeout(() => closeGoodsPopover(), 210);
  });
  rows.addEventListener("focusin", (event) => {
    const tr = event.target.closest("tr[data-supplier-order-id]");
    if (!tr) return;
    const order = orderByRow.get(tr);
    if (order) scheduleRowInspect(order, true);
  });
  rows.addEventListener("click", (event) => {
    const tr = event.target.closest("tr[data-supplier-order-id]");
    if (!tr) return;
    const order = orderByRow.get(tr);
    if (!order) return;
    if (event.target.closest(".dg-box-btn")) {
      event.stopPropagation();
      event.preventDefault();
      void showGoodsPopover(tr, order, true);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      if (selectedIds.has(order.id)) selectedIds.delete(order.id);
      else selectedIds.add(order.id);
      lastSelectedId = order.id;
      syncSelectionUI();
      scheduleRowInspect(order, true);
      return;
    }
    if (event.shiftKey && lastSelectedId) {
      event.preventDefault();
      const a = visibleOrders.findIndex((x) => x.id === lastSelectedId);
      const b = visibleOrders.findIndex((x) => x.id === order.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        selectedIds.clear();
        for (let i = lo; i <= hi; i += 1) selectedIds.add(visibleOrders[i].id);
        syncSelectionUI();
        scheduleRowInspect(order, true);
        return;
      }
    }
    selectedIds.clear();
    selectedIds.add(order.id);
    lastSelectedId = order.id;
    syncSelectionUI();
    scheduleRowInspect(order, true);
  });
  rows.addEventListener("dblclick", (event) => {
    if (event.target.closest(".dg-box-btn")) return;
    const tr = event.target.closest("tr[data-supplier-order-id]");
    if (!tr) return;
    const order = orderByRow.get(tr);
    if (!order) return;
    window.getSelection?.()?.removeAllRanges?.();
    void show(order);
  });
  rows.addEventListener("contextmenu", (event) => {
    const tr = event.target.closest("tr[data-supplier-order-id]");
    if (!tr) return;
    const order = orderByRow.get(tr);
    if (!order) return;
    openOrderContextMenu(event, order, event.target.closest("td"));
  });
  rows.addEventListener("keydown", (event) => {
    const tr = event.target.closest("tr[data-supplier-order-id]");
    if (!tr) return;
    const order = orderByRow.get(tr);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      tr.nextElementSibling?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      tr.previousElementSibling?.focus();
    } else if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      if (order) void show(order);
    } else if (event.key === "Delete" && order) {
      event.preventDefault();
      const ids = selectedIds.has(order.id) ? [...selectedIds] : [order.id];
      void runBatchOrderAction("toggleDeletionMark", ids);
    }
  });

  scroll.addEventListener("scroll", () => {
    if (ctxMenu.isOpen()) ctxMenu.close();
    if (!goodsPopover.hidden && !popPinnedId) closeGoodsPopover();
    maybeLoadMore();
  }, { passive: true });

  document.addEventListener("pointerdown", (event) => {
    if (ctxMenu.isOpen() && !ctxMenu.el.contains(event.target)) ctxMenu.close();
    if (!goodsPopover.hidden && !goodsPopover.contains(event.target) && !event.target.closest?.(".dg-box-btn")) {
      closeGoodsPopover();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (!active || !journal.isConnected || dialog.open) return;
    if (event.key === "Escape") {
      if (ctxMenu.isOpen()) { event.preventDefault(); ctxMenu.close(); return; }
      if (!goodsPopover.hidden) { event.preventDefault(); closeGoodsPopover(); return; }
      if (selectedIds.size > 0) { clearSelection(); return; }
    }
    const targetTag = event.target?.tagName;
    if (targetTag === "INPUT" || targetTag === "TEXTAREA" || targetTag === "SELECT") return;
    if (event.key === "Delete" && selectedIds.size > 0) {
      event.preventDefault();
      void runBatchOrderAction("toggleDeletionMark", [...selectedIds]);
    }
  });
  window.addEventListener("blur", () => ctxMenu.close());

  addToggle?.addEventListener("click", () => openAddPanel());
  modeWorkBtn?.addEventListener("click", () => setDialogMode("work"));
  modeExportBtn?.addEventListener("click", () => setDialogMode("export"));
  exportPricesCheck?.addEventListener("change", () => {
    exportIncludePrices = Boolean(exportPricesCheck.checked);
    if (currentOrder && dialogMode === "export") renderExportView(currentOrder);
  });
  exportUnreceivedCheck?.addEventListener("change", () => {
    exportOnlyUnreceived = Boolean(exportUnreceivedCheck.checked);
    if (currentOrder && dialogMode === "export") renderExportView(currentOrder);
  });
  exportSelectToggle?.addEventListener("click", () => {
    exportSelecting = !exportSelecting;
    if (currentOrder && dialogMode === "export") renderExportView(currentOrder);
  });
  exportCopyBtn?.addEventListener("click", async () => {
    if (!currentOrder) return;
    const data = getExportData(currentOrder);
    if (!data.rows.length) return;
    const { tsv, html } = buildSupplierOrderClipboard(currentOrder, data);
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([tsv], { type: "text/plain" }),
          }),
        ]);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(tsv);
      } else {
        throw new Error("Clipboard unavailable");
      }
      setExportCopyFeedback("Таблица скопирована");
    } catch {
      setExportCopyFeedback("Не удалось скопировать", true);
    }
  });
  exportXlsxBtn?.addEventListener("click", () => {
    if (!currentOrder) return;
    const data = getExportData(currentOrder);
    if (!data.rows.length) return;
    triggerXlsxDownload(currentOrder, data);
  });
  search.addEventListener("submit", (event) => {
    event.preventDefault();
    query = normalizedQuery();
    searchClear.hidden = !queryInput.value;
    syncFilterUI();
    void loadList();
  });
  searchClear.addEventListener("click", () => {
    queryInput.value = "";
    query = "";
    searchClear.hidden = true;
    syncFilterUI();
    void loadList();
    queryInput.focus();
  });
  function scheduleSearch(event) {
    if (event.isComposing) return;
    searchClear.hidden = !queryInput.value;
    const nextQuery = normalizedQuery();
    if (nextQuery === query) return;
    query = nextQuery;
    syncFilterUI();
    clearTimeout(searchTimer);
    cancelList();
    clearRows();
    status.textContent = "";
    delete status.dataset.tone;
    searchTimer = setTimeout(() => void loadList(), 250);
  }
  queryInput.addEventListener("input", scheduleSearch);
  queryInput.addEventListener("compositionend", scheduleSearch);
  for (const entry of sortButtons) {
    entry.btn.addEventListener("click", () => {
      const field = entry.field;
      direction = field === sortField ? (direction === "asc" ? "desc" : "asc") : (field === "date" ? "desc" : "asc");
      sortField = field;
      syncSortHeaders();
      void loadList();
    });
  }
  retry.addEventListener("click", () => { if (selected) void show(selected); });
  byId("supplier-order-back").addEventListener("click", () => dialog.close());
  byId("supplier-order-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    noteEditor.close();
    stockPopover.close();
    closeAddPanel();
    resetExportState();
    if (modeSwitch) modeSwitch.hidden = true;
    orderRead?.abort();
    mutationController?.abort();
    editingLineKey = deletingLineKey = null;
    const restoreId = lastOpenedOrderId;
    selected = orderRead = currentOrder = undefined;
    lastOpenedOrderId = "";
    orderCardProofs.clear();
    setMutationMessage("");
    facts.replaceChildren();
    byId("supplier-order-products").replaceChildren();
    if (restoreId) {
      rowById.get(restoreId)?.focus({ preventScroll: true });
    }
  });
  document.addEventListener("aggregator-auth-ready", clear);
  document.addEventListener("aggregator-product-warnings-changed", () => {
    if (dialog.open && currentOrder) renderProducts(currentOrder.products, currentOrder);
  });
  return {
    setActive(name) {
      const user = window.aggregatorAuthState?.user;
      const allowed = user?.isAdmin || user?.permissions?.includes("purchasing");
      const next = name === "purchasing" && !section.hidden && allowed;
      if (next && !active) {
        active = true;
        void loadList();
      } else if (!next && active) clear();
    },
  };
}
