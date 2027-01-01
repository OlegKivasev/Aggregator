// ============================================================================
// Supplier Orders Journal & Tab Manager ("Заказы поставщикам")
// Built on unified 1C UI Kit (onec-ui-kit.js + documents.css)
// ============================================================================

import { catalogueUrl, productCardButton } from "./product-card.js?v=pcard-redesign-3";
import { openRelatedDocsForDocument, openNewReceiptFromDraft } from "./documents.js";
import { allCompactArticleKeys, compactArticleKey } from "./article-variants.js?v=art-var-2";
import { createSupplierOrderReconcileTab, openImportFromAggregatorDialog } from "./supplier-order-tools.js?v=import-choice-1";
import { createSupplierOrderTab } from "./supplier-order-editor.js?v=dg-so-10";
import {
  money,
  qtyFmt,
  localDay,
  monthStartDay,
  formatShortDate,
  formatLedgerDate,
  node,
  svgIcon,
  BOX_ICON_PATHS,
  DOC_ICON_PATHS,
  ICONS,
  postedStatusIcon,
  receiptStatusIcon,
  copyText,
  dgConfirmDialog,
  createContextMenu,
  createListNavCluster,
  createDataGridTable,
  createMoreMenuButton,
  createToolbarSearch,
  createCollapsibleFilterRail,
  acquireDocumentLock,
  attachPcListKeyboardNav,
  applyPcRowSelectionClick,
  showDocLoadingOverlay,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-34";

const endpoint = "/api/purchasing/supplier-orders";
const decimals = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const currencyCodes = {
  643: "RUB", 810: "RUB", 840: "USD", 978: "EUR", 156: "CNY", 398: "KZT", 933: "BYN",
  826: "GBP", 784: "AED", 392: "JPY", 756: "CHF", 949: "TRY",
};
const currencyFormats = new Map();

function formatMoney(value, currency) {
  if (value === null || value === undefined) return "";
  const code = currencyCodes[currency] ?? currency;
  if (!/^[A-Z]{3}$/.test(code)) return decimals.format(value) + (code ? ` ${code}` : "");
  if (!currencyFormats.has(code)) currencyFormats.set(code, new Intl.NumberFormat("ru-RU", { style: "currency", currency: code }));
  return currencyFormats.get(code).format(value);
}

async function read(path, controller) {
  const response = await fetch(path, { signal: controller?.signal });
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
  if (!dialog || !form) return { open() {}, close() {} };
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
      if (!result || (!response.ok && response.status !== 409)) {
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

let cachedSearchSynonymGroups = null;
let searchSynonymsPromise = null;
function loadNomenclatureSearchSynonyms() {
  if (cachedSearchSynonymGroups) return Promise.resolve(cachedSearchSynonymGroups);
  if (!searchSynonymsPromise) {
    searchSynonymsPromise = fetch("/api/nomenclature/search-synonyms", { headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const groups = Array.isArray(data?.groups) ? data.groups : (Array.isArray(data) ? data : []);
        cachedSearchSynonymGroups = groups.map((g) => {
          const raw = [g?.name, ...(Array.isArray(g?.synonyms) ? g.synonyms : [])]
            .map((s) => String(s ?? "").trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е"))
            .filter(Boolean);
          return [...new Set(raw)];
        }).filter((arr) => arr.length > 1);
        return cachedSearchSynonymGroups;
      })
      .catch(() => [])
      .finally(() => { searchSynonymsPromise = null; });
  }
  return searchSynonymsPromise;
}

const EN_LAYOUT = "qwertyuiop[]asdfghjkl;'zxcvbnm,./`";
const RU_LAYOUT = "йцукенгшщзхъфывапролджэячсмитьбю.ё";
const EN_TO_RU = new Map([...EN_LAYOUT].map((ch, i) => [ch, RU_LAYOUT[i]]));
const RU_TO_EN = new Map([...RU_LAYOUT].map((ch, i) => [ch, EN_LAYOUT[i]]));
const CYR_TO_LAT_LOOKALIKE = new Map([
  ["а", "a"], ["в", "b"], ["е", "e"], ["к", "k"], ["м", "m"], ["н", "h"],
  ["о", "o"], ["р", "p"], ["с", "c"], ["т", "t"], ["у", "y"], ["х", "x"],
]);

function normalizeSearchBase(s) {
  return String(s ?? "").normalize("NFC").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
}
function swapLayout(str, map) {
  let out = "";
  for (const ch of str) out += map.get(ch) ?? ch;
  return out;
}
function foldLookalikes(str) {
  let out = "";
  for (const ch of str) out += CYR_TO_LAT_LOOKALIKE.get(ch) ?? ch;
  return out;
}
function expandTokenVariants(rawToken, synonymGroups) {
  const base = normalizeSearchBase(rawToken);
  if (!base) return { textVariants: [], compactVariants: [] };
  const textSet = new Set([base, swapLayout(base, EN_TO_RU), swapLayout(base, RU_TO_EN)]);
  if (Array.isArray(synonymGroups) && synonymGroups.length) {
    const initial = [...textSet];
    for (const grp of synonymGroups) {
      if (initial.some((v) => v.length >= 2 && grp.some((term) => term === v || term.startsWith(v)))) {
        for (const term of grp) textSet.add(term);
      }
    }
  }
  const compactSet = new Set();
  for (const v of textSet) {
    const folded = foldLookalikes(v);
    textSet.add(folded);
    for (const k of allCompactArticleKeys(v)) {
      compactSet.add(k);
      compactSet.add(foldLookalikes(k));
    }
    const cf = compactArticleKey(folded);
    if (cf) compactSet.add(cf);
  }
  return {
    textVariants: [...textSet].filter(Boolean),
    compactVariants: [...compactSet].filter(Boolean),
  };
}
function buildRowSearchIndex(r) {
  const rawHay = normalizeSearchBase(`${r.name || ""} ${r.article || ""} ${r.orderNumber || ""} ${r.customerOrder || ""}`);
  const foldedHay = foldLookalikes(rawHay);
  const compactSet = new Set();
  for (const k of allCompactArticleKeys(r.article || "")) {
    compactSet.add(k);
    compactSet.add(foldLookalikes(k));
  }
  const numCompact = compactArticleKey(r.orderNumber || "");
  if (numCompact) compactSet.add(numCompact);
  const hayCompact = foldLookalikes(compactArticleKey(rawHay));
  if (hayCompact) compactSet.add(hayCompact);
  return { rawHay, foldedHay, compactList: [...compactSet] };
}
function matchesNomenclatureSearch(rowIndex, tokens, synonymGroups) {
  for (const rawToken of tokens) {
    const { textVariants, compactVariants } = expandTokenVariants(rawToken, synonymGroups);
    const hit = textVariants.some((v) => rowIndex.rawHay.includes(v) || rowIndex.foldedHay.includes(v))
      || compactVariants.some((cv) => cv.length >= 2 && rowIndex.compactList.some((hc) => hc.includes(cv)));
    if (!hit) return false;
  }
  return true;
}

let desktopSupplierOrdersBridge = null;

export function getDesktopSupplierOrders() {
  return desktopSupplierOrdersBridge?.getState() ?? { tabs: [], activeKey: null };
}
export function activateDesktopSupplierOrder(key) {
  desktopSupplierOrdersBridge?.activate(key);
}
export function closeDesktopSupplierOrder(key) {
  return desktopSupplierOrdersBridge ? desktopSupplierOrdersBridge.close(key) : Promise.resolve(true);
}
export function mountDesktopSupplierOrderInto(key, hostEl) {
  return desktopSupplierOrdersBridge?.mountSplit?.(key, hostEl) ?? false;
}
export function unmountDesktopSupplierOrderSplit() {
  desktopSupplierOrdersBridge?.unmountSplit?.();
}
export function restoreDesktopSupplierOrderTabs(keys, activeKey = null) {
  desktopSupplierOrdersBridge?.restoreTabs?.(keys, activeKey);
}

export function bootstrapSupplierOrders(section, productPricing) {
  const noteEditor = createNoteEditor();

  // --- Unified 1C Ledger Shell (.dg-shell + onec-ui-kit.js) ---
  const journal = node("div", undefined, "dg-shell dg-supplier-orders");

  // 1. Top Command Bar (Left: Создать, Выполнить проверку, Добавить из агрегатора | Right: Поиск + Иконка «Обновить»)
  const toolbar = node("header", undefined, "dg-toolbar");
  const toolLeft = node("div", undefined, "dg-toolbar__left");
  const toolRight = node("div", undefined, "dg-toolbar__right");

  const titleHeading = node("h3", "Заказы поставщикам", "dg-toolbar__title");
  titleHeading.id = "supplier-orders-title";

  const createBtn = node("button", undefined, "dg-btn dg-btn--primary");
  createBtn.type = "button";
  createBtn.append(svgIcon(ICONS.plus, "dg-btn__icon"), node("span", "Создать"));

  const reconcileBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  reconcileBtn.type = "button";
  reconcileBtn.title = "Сверить незавершённые заказы в 1С с историей поставщиков";
  reconcileBtn.append(svgIcon(ICONS.checkCircle, "dg-btn__icon"), node("span", "Выполнить проверку"));

  const importBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  importBtn.type = "button";
  importBtn.title = "Перенести заказы из истории Агрегатора или JSON-буфера в 1С";
  importBtn.append(svgIcon(ICONS.download, "dg-btn__icon"), node("span", "Добавить из агрегатора"));

  const pickReceiptBtn = node("button", undefined, "dg-btn dg-btn--outline");
  pickReceiptBtn.type = "button";
  pickReceiptBtn.hidden = true;
  pickReceiptBtn.title = "Выбрать пришедшие товары из выделенных заказов и создать приходную накладную";
  pickReceiptBtn.append(svgIcon(ICONS.doc, "dg-btn__icon"), node("span", "Приходная из заказов"));

  toolLeft.append(titleHeading, createBtn, reconcileBtn, importBtn, pickReceiptBtn);

  const searchCtrl = createToolbarSearch({
    asForm: true,
    formId: "supplier-orders-search",
    id: "supplier-orders-query",
    placeholder: "Номер, артикул, поставщик или покупатель…",
    ariaLabel: "Поиск заказов поставщикам",
  });
  const search = searchCtrl.el;
  const queryInput = searchCtrl.input;
  const searchClear = searchCtrl.clearBtn;

  const refresh = createMoreMenuButton({
    id: "supplier-orders-more",
    onRefresh: () => {
      orderPreviewCache.clear();
      void loadList();
    },
  });

  toolRight.append(search, refresh);
  toolbar.append(toolLeft, toolRight);

  // 2. Main 1C Ledger Table (Receipt completion circle + Box + Status + ALL 1C columns sortable by click)
  const listColumns = [
    { key: "receiptStatus", label: "Поступление товаров", width: 38, align: "center", iconHeader: "receipt", resizable: false, className: "dg-col-receipt-status", sortKey: "receiptStatus" },
    { key: "items", label: "Быстрый просмотр товаров", width: 34, align: "center", iconHeader: "box", resizable: false, className: "dg-col-box" },
    { key: "status", label: "Проведение", width: 38, align: "center", iconHeader: "doc", resizable: false, className: "dg-col-status", sortKey: "posted" },
    { key: "date", label: "Дата", width: 92, className: "dg-col-date", sortKey: "date" },
    { key: "number", label: "Номер", width: 118, className: "dg-col-number", sortKey: "number" },
    { key: "state", label: "Состояние", width: 108, className: "dg-col-state", sortKey: "state" },
    { key: "supplier", label: "Поставщик", className: "dg-col-party", sortKey: "supplier" },
    { key: "buyer", label: "Покупатель", width: 180, className: "dg-col-party", sortKey: "buyer" },
    { key: "amount", label: "Сумма", width: 108, align: "right", className: "dg-col-total", sortKey: "amount" },
    { key: "expectedDate", label: "Дата поступления", width: 150, className: "dg-col-expected", sortKey: "expectedDate" },
  ];
  let onListSort = () => {};
  const { tableEl: listTable, tbody: rows, setSort: setListSort } = createDataGridTable(
    "supplier-orders-list-v2",
    listColumns,
    "",
    {
      sortKey: "date",
      sortDirection: "desc",
      sortDataAttr: "data-supplier-sort",
      onSort: (field, nextDir) => onListSort(field, nextDir),
    },
  );
  listTable.id = "supplier-orders-table";
  rows.id = "supplier-orders-rows";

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

  // 4. Right Draggable / Collapsible Filter & Inspector Rail (Period + Completion All/Active/Completed + Purpose + Posted)
  const railCtrl = createCollapsibleFilterRail({
    storageKey: "autoservice.supplierOrders.rail.v1",
    defaultWidth: 280,
    defaultOpen: window.innerWidth > 960,
    ariaLabel: "Фильтры и сведения",
  });
  const rail = railCtrl.rail;

  const periodGroup = node("section", undefined, "dg-rail-section");
  const periodHead = node("div", undefined, "dg-rail-section__head");
  const periodText = node("span", "За всё время", "dg-rail-section__meta");
  periodHead.append(node("span", "Период", "dg-rail-section__title"), periodText);
  const presetsRow = node("div", undefined, "dg-presets");
  const presetDefs = [
    { id: "all", label: "Всё", apply: () => ["", ""] },
    { id: "today", label: "Сегодня", apply: () => [localDay(0), localDay(0)] },
    { id: "week", label: "7 дн.", apply: () => [localDay(-6), localDay(0)] },
    { id: "month", label: "Месяц", apply: () => [monthStartDay(), localDay(0)] },
  ];
  const presetButtons = new Map();
  const fromInput = document.createElement("input");
  fromInput.type = "date";
  fromInput.setAttribute("aria-label", "Период с");
  const toInput = document.createElement("input");
  toInput.type = "date";
  toInput.setAttribute("aria-label", "Период по");
  for (const preset of presetDefs) {
    const btn = node("button", preset.label, "dg-preset");
    btn.type = "button";
    btn.dataset.dgPreset = preset.id;
    presetButtons.set(preset.id, btn);
    presetsRow.append(btn);
  }
  const dateRow = node("div", undefined, "dg-date-pair");
  const fromWrap = node("label", undefined, "doc-field");
  fromWrap.append(node("span", "С"), fromInput);
  const toWrap = node("label", undefined, "doc-field");
  toWrap.append(node("span", "По"), toInput);
  dateRow.append(fromWrap, toWrap);
  periodGroup.append(periodHead, presetsRow, dateRow);

  const filtersGroup = node("section", undefined, "dg-rail-section");

  // Completion filter: ALL by default (user requested!)
  const completionWrap = node("div", undefined, "dg-field-block");
  completionWrap.append(node("span", "Состояние", "dg-field-block__label"));
  const completionSeg = node("div", undefined, "dg-segmented");
  completionSeg.setAttribute("role", "group");
  completionSeg.setAttribute("aria-label", "Фильтр по завершённости заказов");
  const completionBtns = [];
  for (const [val, label] of [["all", "Все"], ["active", "Не заверш."], ["completed", "Заверш."]]) {
    const btn = node("button", label, "dg-segmented__btn");
    btn.type = "button";
    btn.dataset.value = val;
    btn.setAttribute("aria-pressed", String(val === "all"));
    completionBtns.push(btn);
    completionSeg.append(btn);
  }
  completionWrap.append(completionSeg);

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
  filtersGroup.append(completionWrap, purposeWrap, postedWrap, resetFiltersBtn);

  const inspector = node("section", undefined, "dg-inspector");
  const inspectorTitle = node("div", "Сведения о заказе", "dg-inspector__heading");
  const inspectorBody = node("div", undefined, "dg-inspector__body");
  inspector.append(inspectorTitle, inspectorBody);
  rail.append(periodGroup, filtersGroup, inspector);

  const workspace = node("div", undefined, "dg-workspace");
  workspace.append(tablePane, railCtrl.el);

  // 5. Quick Goods Preview Popover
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

  // 6. Unified ПКМ Context Menu
  const ctxMenu = createContextMenu();

  journal.append(toolbar, workspace, goodsPopover, ctxMenu.el);
  section.replaceChildren(journal);

  // --- State (Default: all time + active/uncompleted orders, like 1C!) ---
  const defaultPeriod = () => ["", ""];
  const [initFrom, initTo] = defaultPeriod();
  let active = false;
  let nextCursor = null;
  let listRead = null;
  let searchTimer = null;
  let query = "";
  let sortField = "date";
  let direction = "desc";
  let completionFilter = "active";
  let periodFrom = initFrom;
  let periodTo = initTo;
  fromInput.value = initFrom;
  toInput.value = initTo;
  let purposeFilter = "";
  let postedFilter = "";
  let stale = false;
  let loadedOnce = false;

  const seen = new Set();
  const loadedOrders = [];
  let visibleOrders = [];
  const rowById = new Map();
  const orderByRow = new WeakMap();
  const selectedIds = new Set();
  let lastSelectedId = "";
  let activePreviewId = "";
  let inspectorHoverTimer = null;
  const orderPreviewCache = new Map();

  let popAbort = null;
  let popHoverOpenTimer = null;
  let popHoverCloseTimer = null;
  let popActiveId = "";
  let popPinnedId = "";
  let popAnchorRow = null;

  // Multi-tab document state (identical to Receipts!)
  const openTabs = new Map();
  let activeTabKey = null;
  let splitHost = null; // null | { hostEl: HTMLElement, key: string | null }
  let newTabSeq = 0;

  const notifyTabsChanged = () => {
    document.dispatchEvent(new CustomEvent("dw-supplier-orders-changed"));
  };

  let lastListLoadAt = 0;
  function triggerListRefresh() {
    if (!active || listRead || Date.now() - lastListLoadAt < 250) return;
    void loadList();
  }

  function showList(targetPane = null) {
    // If called from a sub-tab mounted inside splitHost (e.g. clicking "← К списку"), return splitHost to journal list while keeping main section untouched!
    if (splitHost && (targetPane === "split" || (targetPane === null && splitHost.key !== null && splitHost.key !== activeTabKey))) {
      if (splitHost.key && openTabs.has(splitHost.key)) {
        openTabs.get(splitHost.key).deactivate();
      }
      splitHost.key = null;
      if (splitHost.hostEl.firstElementChild !== journal) {
        splitHost.hostEl.replaceChildren(journal);
      }
      notifyTabsChanged();
      triggerListRefresh();
      return;
    }
    if (splitHost && splitHost.key === null) {
      // Journal list is already visible in splitHost
      triggerListRefresh();
      return;
    }
    if (activeTabKey && openTabs.has(activeTabKey)) {
      openTabs.get(activeTabKey).deactivate();
    }
    activeTabKey = null;
    if (section.firstElementChild !== journal) {
      section.replaceChildren(journal);
    }
    notifyTabsChanged();
    triggerListRefresh();
  }

  function activateTab(key, { forceMain = false, refresh = true } = {}) {
    if (!key) {
      showList(forceMain ? "main" : null);
      return;
    }
    const tab = openTabs.get(key);
    if (!tab) return;
    if (splitHost && !forceMain) {
      if (splitHost.key === key) {
        tab.activate();
        if (refresh) tab.reloadFromServer?.();
        return;
      }
      if (activeTabKey !== key && splitHost.key === null) {
        // User opened a document from the journal list inside splitHost -> display it right inside splitHost!
        ctxMenu.close();
        closeGoodsPopover();
        splitHost.key = key;
        splitHost.hostEl.replaceChildren(tab.form);
        tab.activate();
        if (refresh) tab.reloadFromServer?.();
        notifyTabsChanged();
        return;
      }
    }
    if (activeTabKey && activeTabKey !== key && (!splitHost || splitHost.key !== activeTabKey) && openTabs.has(activeTabKey)) {
      openTabs.get(activeTabKey).deactivate();
    }
    ctxMenu.close();
    closeGoodsPopover();
    activeTabKey = key;
    section.replaceChildren(tab.form);
    tab.activate();
    if (refresh) tab.reloadFromServer?.();
    notifyTabsChanged();
  }

  function mountSplit(key, hostEl) {
    if (!hostEl) return false;
    const normalizedKey = key ?? null;
    if (normalizedKey !== null && !openTabs.has(normalizedKey)) return false;
    if (splitHost && splitHost.key && splitHost.key !== normalizedKey && splitHost.key !== activeTabKey && openTabs.has(splitHost.key)) {
      openTabs.get(splitHost.key).deactivate();
    }
    splitHost = { hostEl, key: normalizedKey };
    if (normalizedKey === null) {
      hostEl.replaceChildren(journal);
      if (stale || !loadedOnce) void loadList();
    } else {
      const tab = openTabs.get(normalizedKey);
      hostEl.replaceChildren(tab.form);
      tab.activate();
      tab.reloadFromServer?.();
    }
    notifyTabsChanged();
    return true;
  }

  function unmountSplit() {
    if (!splitHost) return;
    const prev = splitHost;
    splitHost = null;
    if (prev.key && prev.key !== activeTabKey && openTabs.has(prev.key)) {
      openTabs.get(prev.key).deactivate();
    }
    prev.hostEl.replaceChildren();
    if (activeTabKey && openTabs.has(activeTabKey)) {
      const tab = openTabs.get(activeTabKey);
      if (section.firstElementChild !== tab.form) section.replaceChildren(tab.form);
      tab.activate();
    } else {
      activeTabKey = null;
      if (section.firstElementChild !== journal) section.replaceChildren(journal);
    }
    notifyTabsChanged();
  }

  async function closeTab(key, force = false) {
    const tab = openTabs.get(key);
    if (!tab) return true;
    if (!force && tab.isDirty()) {
      if (activeTabKey !== key && splitHost?.key !== key) activateTab(key);
      const confirmed = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: "Закрыть заказ поставщику без сохранения изменений?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Остаться",
        danger: true,
      });
      if (!confirmed) return false;
    }
    tab.destroy();
    openTabs.delete(key);
    if (splitHost && splitHost.key === key) {
      splitHost.key = null;
      splitHost.hostEl.replaceChildren();
      if (activeTabKey !== null) {
        splitHost.hostEl.replaceChildren(journal);
        if (stale || !loadedOnce) void loadList();
      }
    }
    if (activeTabKey === key) {
      activeTabKey = null;
      if (!splitHost || splitHost.key !== null) {
        section.replaceChildren(journal);
        if (stale || !loadedOnce) void loadList();
      }
    }
    notifyTabsChanged();
    return true;
  }

  desktopSupplierOrdersBridge = {
    getState() {
      const tabs = [];
      for (const tab of openTabs.values()) tabs.push(tab.getMeta());
      return { tabs, activeKey: activeTabKey, splitKey: splitHost ? splitHost.key : undefined };
    },
    activate: (key) => activateTab(key, { forceMain: true }),
    close: (key) => closeTab(key, false),
    mountSplit,
    unmountSplit,
    restoreTabs(keys, targetActiveKey) {
      if (!Array.isArray(keys) || !keys.length) return;
      for (const key of keys.slice(0, 6)) {
        if (typeof key !== "string" || !key || key.startsWith("new:")) continue;
        if (key === RECONCILE_TAB_KEY) {
          openReconcileTab({ skipActivate: targetActiveKey !== RECONCILE_TAB_KEY });
        } else if (key === targetActiveKey) {
          void openOrderTab(key);
        }
      }
      if (!targetActiveKey && activeTabKey) {
        showList();
      }
    },
  };

  async function openMultiReceiptPicker(rawIds) {
    const ids = [...new Set((rawIds || []).filter(Boolean))];
    if (!ids.length) {
      status.textContent = "Выделите один или несколько заказов одного поставщика (Ctrl / Shift + клик).";
      status.dataset.tone = "error";
      return;
    }
    status.textContent = `Загрузка непоступивших товаров из ${ids.length} заказ(ов)…`;
    status.dataset.tone = "loading";
    try {
      const res = await fetch(`${endpoint}/prepare-multi-receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
        signal: AbortSignal.timeout(60_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.header || !Array.isArray(data?.items)) {
        throw new Error(data?.message || "Не удалось загрузить товары заказов поставщику.");
      }
      status.textContent = "";
      delete status.dataset.tone;

      if (!data.items.length) {
        status.textContent = "По выбранным заказам нет непоступивших товаров.";
        status.dataset.tone = "info";
        return;
      }

      const pickerRows = data.items.map((it, idx) => {
        const rowObj = {
          key: `${it.orderId}:${it.productId}:${idx}`,
          ...it,
          maxQuantity: Number(it.quantity) || 0,
          pickQuantity: Number(it.quantity) || 0,
          pickPrice: Number(it.price) || 0,
          selected: false,
        };
        rowObj._searchIdx = buildRowSearchIndex(rowObj);
        return rowObj;
      });
      let synonymGroups = cachedSearchSynonymGroups || [];
      const tabKey = `new:multi-receipt-${++newTabSeq}`;
      const shell = node("div", undefined, "dg-shell dg-doc-form dg-multi-receipt-tab");

      const commands = node("header", undefined, "dg-toolbar dg-doc-toolbar");
      const cmdLeft = node("div", undefined, "dg-toolbar__left");
      const cmdRight = node("div", undefined, "dg-toolbar__right");

      const backBtn = node("button", "← К списку", "dg-btn dg-btn--ghost");
      backBtn.type = "button";
      backBtn.onclick = () => showList();

      const heading = node("h3", "Подбор товаров в приходную", "dg-doc-title");
      const partyPill = node("span", data.header.party || "Поставщик", "dg-pill dg-pill--new");
      const metaSpan = node("span", `Заказов: ${ids.length} · К поступлению: ${pickerRows.length}`, "dg-multi-receipt__subtitle");
      cmdLeft.append(backBtn, heading, partyPill, metaSpan);

      const createReceiptBtn = node("button", "Сформировать приходную", "dg-btn dg-btn--primary");
      createReceiptBtn.type = "button";
      createReceiptBtn.disabled = true;

      const closeTabBtn = node("button", "×", "dg-btn dg-btn--ghost dg-ro-close-btn");
      closeTabBtn.type = "button";
      closeTabBtn.title = "Закрыть вкладку";
      closeTabBtn.setAttribute("aria-label", "Закрыть вкладку");
      closeTabBtn.onclick = () => { void closeTab(tabKey, false); };

      cmdRight.append(createReceiptBtn, closeTabBtn);
      commands.append(cmdLeft, cmdRight);

      const bar = node("div", undefined, "dg-multi-receipt__bar");
      const searchInput = node("input", undefined, "dg-input dg-multi-receipt__search");
      searchInput.type = "search";
      searchInput.placeholder = "Быстрый поиск: артикул, название, синоним, № заказа, машина…";
      searchInput.autocomplete = "off";

      const filterGroup = node("div", undefined, "dg-multi-receipt__filters");
      const btnAll = node("button", `Все (${pickerRows.length})`, "dg-btn dg-btn--outline dg-btn--sm is-active");
      btnAll.type = "button";
      const btnSel = node("button", "Выбранные (0)", "dg-btn dg-btn--outline dg-btn--sm");
      btnSel.type = "button";
      const btnClearSel = node("button", "Снять всё", "dg-btn dg-btn--ghost dg-btn--sm");
      btnClearSel.type = "button";
      filterGroup.append(btnAll, btnSel, btnClearSel);
      bar.append(searchInput, filterGroup);

      const tableWrap = node("div", undefined, "dg-scroll dg-multi-receipt__scroll");
      const table = node("table", undefined, "dg-table dg-multi-receipt__table");
      const thead = table.createTHead();
      const hr = thead.insertRow();
      for (const [label, cls, width] of [
        ["", "dg-align-center", "38px"],
        ["Товар", "", ""],
        ["Артикул", "", "175px"],
        ["Заказ поставщику", "", "190px"],
        ["Покупатель / Машина", "", "210px"],
        ["Ост.", "dg-align-right", "68px"],
        ["В приход", "dg-align-right", "96px"],
        ["Цена", "dg-align-right", "114px"],
        ["Сумма", "dg-align-right", "114px"],
      ]) {
        const th = node("th", label, cls);
        if (width) th.style.width = width;
        hr.append(th);
      }
      const tbody = table.createTBody();
      tableWrap.append(table);

      const foot = node("footer", undefined, "dg-footer dg-multi-receipt__foot");
      const summaryEl = node("span", "Отметьте пришедшие позиции из накладной", "dg-multi-receipt__summary");
      const footBtns = node("div", undefined, "dg-multi-receipt__foot-btns");
      const createReceiptFootBtn = node("button", "Сформировать приходную", "dg-btn dg-btn--primary");
      createReceiptFootBtn.type = "button";
      createReceiptFootBtn.disabled = true;
      footBtns.append(createReceiptFootBtn);
      foot.append(summaryEl, footBtns);

      let onlySelected = false;
      let searchTerm = "";
      let isTabActive = false;

      const updateSummary = () => {
        const picked = pickerRows.filter((r) => r.selected && r.pickQuantity > 0);
        const orderSet = new Set(picked.map((r) => r.orderId));
        const total = picked.reduce((acc, r) => acc + Math.round(r.pickQuantity * r.pickPrice * 100) / 100, 0);
        btnSel.textContent = `Выбранные (${picked.length})`;
        createReceiptBtn.disabled = picked.length === 0;
        createReceiptFootBtn.disabled = picked.length === 0;
        summaryEl.textContent = picked.length
          ? `Выбрано: ${picked.length} поз. из ${orderSet.size} заказ(ов) · Итого: ${money.format(total)}`
          : "Отметьте пришедшие позиции из накладной";
        notifyTabsChanged();
      };

      const renderPickerRows = () => {
        const tokens = searchTerm.trim().split(/\s+/).filter(Boolean);
        const visible = pickerRows.filter((r) => {
          if (onlySelected && !r.selected) return false;
          if (!tokens.length) return true;
          return matchesNomenclatureSearch(r._searchIdx, tokens, synonymGroups);
        });
        const frag = document.createDocumentFragment();
        if (!visible.length) {
          syncTableEmptyState(tbody.closest("table"), {
            visible: true,
            text: onlySelected ? "Пока ничего не выбрано." : "По запросу ничего не найдено.",
          });
        } else {
          syncTableEmptyState(tbody.closest("table"), false);
          for (const r of visible) {
            const tr = document.createElement("tr");
            tr.className = r.selected ? "is-selected" : "";

            const cChk = tr.insertCell();
            cChk.className = "dg-align-center";
            const chk = document.createElement("input");
            chk.type = "checkbox";
            chk.checked = r.selected;
            chk.addEventListener("change", () => {
              r.selected = chk.checked;
              tr.classList.toggle("is-selected", r.selected);
              updateSummary();
            });
            cChk.append(chk);

            const cName = tr.insertCell();
            cName.textContent = r.name || "—";

            const cArt = tr.insertCell();
            cArt.className = "dg-num";
            cArt.textContent = r.article || "—";

            const cOrd = tr.insertCell();
            cOrd.className = "dg-num";
            const dtShort = r.orderDate ? formatShortDate(r.orderDate) : "";
            cOrd.textContent = `№ ${r.orderNumber || "—"}${dtShort ? ` от ${dtShort}` : ""}`;

            const cCust = tr.insertCell();
            cCust.textContent = r.customerOrder || "На склад";

            const cRem = tr.insertCell();
            cRem.className = "dg-align-right dg-num";
            cRem.textContent = String(r.maxQuantity);

            const cQty = tr.insertCell();
            cQty.className = "dg-align-right";
            const qtyInp = node("input", undefined, "dg-input dg-multi-receipt__num");
            qtyInp.type = "number";
            qtyInp.min = "0.001";
            qtyInp.step = "any";
            qtyInp.value = String(r.pickQuantity);
            const cSum = tr.insertCell();
            const cPrice = tr.insertCell();
            tr.insertBefore(cPrice, cSum);
            cPrice.className = "dg-align-right";
            cSum.className = "dg-align-right dg-num";

            const priceInp = node("input", undefined, "dg-input dg-multi-receipt__num dg-multi-receipt__price");
            priceInp.type = "number";
            priceInp.min = "0";
            priceInp.step = "0.01";
            priceInp.value = String(r.pickPrice);

            const paintRowSum = () => {
              cSum.textContent = money.format(Math.round(r.pickQuantity * r.pickPrice * 100) / 100);
            };
            paintRowSum();

            qtyInp.addEventListener("input", () => {
              const v = Number(String(qtyInp.value).replace(",", "."));
              if (Number.isFinite(v) && v > 0) {
                r.pickQuantity = Math.round(v * 1000) / 1000;
                if (!r.selected) {
                  r.selected = true;
                  chk.checked = true;
                  tr.classList.add("is-selected");
                }
                paintRowSum();
                updateSummary();
              }
            });
            priceInp.addEventListener("input", () => {
              const v = Number(String(priceInp.value).replace(",", "."));
              if (Number.isFinite(v) && v >= 0) {
                r.pickPrice = Math.round(v * 100) / 100;
                if (!r.selected) {
                  r.selected = true;
                  chk.checked = true;
                  tr.classList.add("is-selected");
                }
                paintRowSum();
                updateSummary();
              }
            });
            qtyInp.addEventListener("click", (e) => e.stopPropagation());
            priceInp.addEventListener("click", (e) => e.stopPropagation());

            cQty.append(qtyInp);
            cPrice.append(priceInp);

            tr.addEventListener("click", (e) => {
              if (e.target.closest("input")) return;
              r.selected = !r.selected;
              chk.checked = r.selected;
              tr.classList.toggle("is-selected", r.selected);
              updateSummary();
            });

            frag.append(tr);
          }
        }
        tbody.replaceChildren(frag);
      };

      searchInput.addEventListener("input", () => {
        searchTerm = searchInput.value;
        renderPickerRows();
      });
      btnAll.onclick = () => {
        onlySelected = false;
        btnAll.classList.add("is-active");
        btnSel.classList.remove("is-active");
        renderPickerRows();
      };
      btnSel.onclick = () => {
        onlySelected = true;
        btnSel.classList.add("is-active");
        btnAll.classList.remove("is-active");
        renderPickerRows();
      };
      btnClearSel.onclick = () => {
        for (const r of pickerRows) r.selected = false;
        updateSummary();
        renderPickerRows();
      };

      const submitPickedReceipt = () => {
        const picked = pickerRows.filter((r) => r.selected && r.pickQuantity > 0);
        if (!picked.length) return;
        const distinctOrderIds = [...new Set(picked.map((r) => r.orderId).filter(Boolean))];
        const singleOrder = distinctOrderIds.length === 1 ? picked.find((r) => r.orderId === distinctOrderIds[0]) : null;

        const draft = {
          ...data.header,
          editable: true,
          incomingNumber: "",
          incomingDate: localDay(0),
          comment: "",
          upd: false,
          supplierOrderId: singleOrder ? singleOrder.orderId : "",
          supplierOrder: singleOrder ? singleOrder.orderTitle : `Несколько заказов (${distinctOrderIds.length})`,
          customerOrderId: "",
          customerOrder: "",
          rows: picked.map((r) => {
            const sum = Math.round(r.pickQuantity * r.pickPrice * 100) / 100;
            return {
              line: 0,
              service: false,
              productId: r.productId,
              name: r.name,
              article: r.article,
              quantity: r.pickQuantity,
              price: r.pickPrice,
              discount: 0,
              sum,
              tax: 0,
              total: sum,
              rate: r.rate || 0,
              vatRateId: r.vatRateId || "",
              vatRateName: r.vatRateName || "",
              vatCalc: Boolean(r.vatCalc),
              supplierOrderId: r.orderId || "",
              supplierOrder: r.orderNumber ? `№ ${r.orderNumber}` : (r.orderTitle || ""),
              customerOrderId: r.customerOrderId || "",
              customerOrder: r.customerOrder || "",
            };
          }),
        };
        void closeTab(tabKey, true);
        openNewReceiptFromDraft(draft);
      };

      createReceiptBtn.onclick = submitPickedReceipt;
      createReceiptFootBtn.onclick = submitPickedReceipt;

      shell.append(commands, bar, tableWrap, foot);
      renderPickerRows();

      const tab = {
        key: tabKey,
        form: shell,
        getMeta() {
          const pickedCount = pickerRows.filter((r) => r.selected && r.pickQuantity > 0).length;
          return {
            key: tabKey,
            title: pickedCount > 0 ? `Подбор в приходную (${pickedCount})` : "Подбор в приходную",
            subtitle: data.header.party || "",
            hasDraft: pickedCount > 0,
          };
        },
        isDirty() {
          return pickerRows.some((r) => r.selected && r.pickQuantity > 0);
        },
        activate() {
          isTabActive = true;
          requestAnimationFrame(() => { if (isTabActive && shell.isConnected) searchInput.focus(); });
        },
        deactivate() {
          isTabActive = false;
        },
        destroy() {
          isTabActive = false;
          shell.remove();
        },
      };

      void loadNomenclatureSearchSynonyms().then((loaded) => {
        if (loaded?.length && shell.isConnected) {
          synonymGroups = loaded;
          if (searchTerm.trim()) renderPickerRows();
        }
      });

      openTabs.set(tabKey, tab);
      activateTab(tabKey);
      updateSummary();
    } catch (error) {
      status.textContent = error?.message || "Не удалось открыть подбор товаров для приходной.";
      status.dataset.tone = "error";
    }
  }

  pickReceiptBtn.onclick = () => {
    const selectedOrders = visibleOrders.filter((it) => selectedIds.has(it.id) && !isOrderDeleted(it));
    if (selectedOrders.length > 0) {
      void openMultiReceiptPicker(selectedOrders.map((it) => it.id));
      return;
    }
    const activeVisible = visibleOrders.filter((it) => !isOrderDeleted(it));
    const suppliers = [...new Set(activeVisible.map((it) => it.supplier).filter(Boolean))];
    if (activeVisible.length > 0 && suppliers.length === 1) {
      void openMultiReceiptPicker(activeVisible.map((it) => it.id));
      return;
    }
    status.textContent = "Выделите заказы одного поставщика (или отфильтруйте список по одному поставщику) и нажмите «Приходная из заказов».";
    status.dataset.tone = "error";
  };

  async function createReceiptFromOrder(orderId) {
    status.textContent = "Подготовка приходной накладной на основании заказа…";
    status.dataset.tone = "loading";
    try {
      const res = await fetch(`${endpoint}/${encodeURIComponent(orderId)}/prepare-receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(45000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.receipt) throw new Error(data?.message || "Не удалось подготовить приходную накладную.");
      status.textContent = "";
      delete status.dataset.tone;
      openNewReceiptFromDraft(data.receipt);
    } catch (error) {
      status.textContent = error?.message || "Не удалось создать приходную накладную на основании.";
      status.dataset.tone = "error";
    }
  }

  function mountEditorTab(tabKey, initialOrder, newTemplate, lockSession = null, { skipActivate = false } = {}) {
    const tab = createSupplierOrderTab({
      tabKey,
      initialOrder,
      newTemplate,
      lockSession,
      onReloadWithLock: async (docId, existingLock) => {
        const fresh = await read(`${endpoint}/${encodeURIComponent(docId)}`);
        if (Array.isArray(fresh?.products)) orderPreviewCache.set(docId, fresh.products);
        const prev = openTabs.get(tabKey);
        const wasMainActive = activeTabKey === tabKey;
        const wasSplitActive = splitHost?.key === tabKey;
        if (prev) {
          prev.destroy({ keepLock: true });
          openTabs.delete(tabKey);
        }
        mountEditorTab(tabKey, fresh, null, existingLock, { skipActivate: !wasMainActive && !wasSplitActive });
        if (wasSplitActive && splitHost) {
          const reloaded = openTabs.get(tabKey);
          if (reloaded) {
            splitHost.hostEl.replaceChildren(reloaded.form);
            if (active) reloaded.activate();
          }
        } else if (wasMainActive && !active) {
          openTabs.get(tabKey)?.deactivate();
        }
      },
      noteEditor,
      productPricing,
      onBackToList: () => showList(),
      onCloseTab: (force) => closeTab(tab.key, Boolean(force)),
      onSaved(savedOrder, { wasNew } = {}) {
        stale = true;
        if (savedOrder?.id) {
          if (Array.isArray(savedOrder.products)) orderPreviewCache.set(savedOrder.id, savedOrder.products);
          if (wasNew && tab.key !== savedOrder.id) {
            openTabs.delete(tab.key);
            tab.key = savedOrder.id;
            openTabs.set(tab.key, tab);
            if (activeTabKey === tabKey) activeTabKey = savedOrder.id;
          }
          const idx = loadedOrders.findIndex((x) => x.id === savedOrder.id);
          if (idx >= 0) {
            Object.assign(loadedOrders[idx], {
              number: savedOrder.number,
              date: savedOrder.date,
              supplier: savedOrder.supplier,
              buyer: savedOrder.buyer,
              amount: savedOrder.amount,
              posted: savedOrder.posted,
              deletionMark: savedOrder.deletionMark,
              state: savedOrder.state,
              expectedDate: savedOrder.expectedDate,
            });
            const tr = rowById.get(savedOrder.id);
            if (tr) updateOrderRowVisuals(tr, loadedOrders[idx]);
          }
        }
        notifyTabsChanged();
      },
      onCreateReceipt: (orderId) => void createReceiptFromOrder(orderId),
      onOpenRelatedDocs: (orderId, docTitle) => void openRelatedDocsForDocument(orderId, docTitle),
      onMetaChanged: () => notifyTabsChanged(),
    });
    openTabs.set(tabKey, tab);
    if (!skipActivate) activateTab(tabKey, { refresh: false });
    else notifyTabsChanged();
  }

  async function openOrderTab(orderOrId) {
    const id = typeof orderOrId === "string" ? orderOrId : orderOrId?.id;
    if (!id) return;
    if (openTabs.has(id)) {
      activateTab(id);
      return;
    }
    ctxMenu.close();
    closeGoodsPopover();
    status.textContent = "Открываем заказ поставщику из 1С…";
    status.dataset.tone = "loading";
    const loadingOverlay = showDocLoadingOverlay(journal, {
      title: "Открытие заказа поставщику",
      subtitle: "Загрузка документа из 1С…",
    });
    try {
      const [data, lockSession] = await Promise.all([
        read(`${endpoint}/${encodeURIComponent(id)}`),
        acquireDocumentLock({ documentType: "supplierOrder", documentId: id }),
      ]);
      if (openTabs.has(id)) {
        lockSession.release();
        activateTab(id);
        return;
      }
      if (Array.isArray(data?.products)) orderPreviewCache.set(id, data.products);
      status.textContent = "";
      delete status.dataset.tone;
      mountEditorTab(id, data, null, lockSession);
    } catch (error) {
      status.textContent = error?.message || "Не удалось открыть заказ поставщику.";
      status.dataset.tone = "error";
    } finally {
      loadingOverlay.close();
    }
  }

  async function openNewOrderTab() {
    ctxMenu.close();
    closeGoodsPopover();
    status.textContent = "Подготовка нового заказа поставщику…";
    status.dataset.tone = "loading";
    const loadingOverlay = showDocLoadingOverlay(journal, {
      title: "Новый заказ поставщику",
      subtitle: "Подготовка формы из 1С…",
    });
    try {
      const tpl = await read(`${endpoint}/new`);
      status.textContent = "";
      delete status.dataset.tone;
      const tabKey = `new:${++newTabSeq}`;
      mountEditorTab(tabKey, null, tpl);
    } catch (error) {
      status.textContent = error?.message || "Не удалось создать новый заказ поставщику.";
      status.dataset.tone = "error";
    } finally {
      loadingOverlay.close();
    }
  }

  // --- List Helpers ---
  const isOrderPosted = (order) => order.posted !== false;
  const isOrderDeleted = (order) => Boolean(order.deletionMark);

  function matchesClientFilters(order) {
    if (purposeFilter === "customer" && !order.buyer) return false;
    if (purposeFilter === "stock" && order.buyer) return false;
    if (postedFilter === "yes" && !isOrderPosted(order)) return false;
    if (postedFilter === "no" && isOrderPosted(order)) return false;
    return true;
  }

  function syncSortHeaders() {
    setListSort(sortField, direction);
  }
  syncSortHeaders();

  function syncFilterUI() {
    const [defFrom, defTo] = defaultPeriod();
    const periodModified = periodFrom !== defFrom || periodTo !== defTo;
    const activeCount = [
      completionFilter !== "active",
      periodModified,
      Boolean(purposeFilter),
      Boolean(postedFilter),
    ].filter(Boolean).length;
    railCtrl.setActiveCount(activeCount);
    resetFiltersBtn.disabled = activeCount === 0 && !query;

    const today = localDay(0);
    const week = localDay(-6);
    const mStart = monthStartDay();
    let matchedPreset = "";
    if (!periodFrom && !periodTo) matchedPreset = "all";
    else if (periodFrom === today && periodTo === today) matchedPreset = "today";
    else if (periodFrom === week && periodTo === today) matchedPreset = "week";
    else if (periodFrom === mStart && periodTo === today) matchedPreset = "month";
    for (const [id, btn] of presetButtons) {
      btn.classList.toggle("is-active", id === matchedPreset);
      btn.setAttribute("aria-pressed", String(id === matchedPreset));
    }
    if (!periodFrom && !periodTo) periodText.textContent = "За всё время";
    else if (periodFrom && periodTo) periodText.textContent = `${formatShortDate(periodFrom)} – ${formatShortDate(periodTo)}`;
    else if (periodFrom) periodText.textContent = `с ${formatShortDate(periodFrom)}`;
    else periodText.textContent = `по ${formatShortDate(periodTo)}`;

    for (const btn of completionBtns) {
      const on = btn.dataset.value === completionFilter;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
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
    const recLabels = { full: "Поступил полностью", partial: "Частично поступил", none: "Не поступил", empty: "Нет товаров" };
    addFact("Номер", `${order.number || "—"} от ${formatShortDate(order.date)}`);
    addFact("Состояние", order.state || "В работе");
    if (order.receiptStatus) addFact("Поступление", recLabels[order.receiptStatus] || "—");
    if (order.buyer) addFact("Покупатель", order.buyer);
    if (order.expectedDate) addFact("Ожидается", formatShortDate(order.expectedDate));
    addFact("Сумма", order.amount === null ? "Без цены" : formatMoney(order.amount, order.currency), "dg-inspector__sum");

    const openBtn = node("button", "Открыть заказ", "dg-btn dg-btn--outline dg-inspector__open");
    openBtn.type = "button";
    openBtn.onclick = () => void openOrderTab(order);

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
    selChip.hidden = true;
    const selectedActiveCount = visibleOrders.filter((it) => selectedIds.has(it.id) && !isOrderDeleted(it)).length;
    pickReceiptBtn.hidden = selectedActiveCount < 2;
    const pickLabel = pickReceiptBtn.querySelector("span");
    if (pickLabel) {
      pickLabel.textContent = selectedActiveCount >= 2 ? `Приходная из заказов (${selectedActiveCount})` : "Приходная из заказов";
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

  // --- Goods Popover Controller ---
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
      if (p.cancelled) {
        nameSpan.append(" ", node("span", "Отменён", "dg-goods-popover__tag"));
      } else if (p.receipt && p.receipt !== "Не пришёл") {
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

  // --- Batch Actions (ПКМ-меню) ---
  let batchStateBusy = false;

  async function runBatchSetState(completionVariant, ids, displayLabel) {
    ctxMenu.close();
    closeGoodsPopover();
    if (batchStateBusy || !ids.length) return;
    batchStateBusy = true;
    status.textContent = `Устанавливаем состояние «${displayLabel}»${ids.length > 1 ? ` (${ids.length})` : ""}…`;
    status.dataset.tone = "loading";
    try {
      const response = await fetch(`${endpoint}/batch-state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, completionVariant }),
        signal: AbortSignal.timeout(65000),
      });
      const res = await response.json().catch(() => null);
      if (!response.ok || !res) throw new Error(res?.message || "Не удалось изменить состояние в 1С.");
      const updatedList = Array.isArray(res.updated) ? res.updated : [];
      const errList = Array.isArray(res.errors) ? res.errors : [];
      let listStructureChanged = false;
      for (const u of updatedList) {
        orderPreviewCache.delete(u.id);
        const idx = loadedOrders.findIndex((x) => x.id === u.id);
        if (idx < 0) continue;
        const item = loadedOrders[idx];
        item.state = u.state || displayLabel;
        item.completed = Boolean(u.completed);
        item.cancelled = Boolean(u.cancelled);
        item.posted = Boolean(u.posted);
        const dropFromView = (completionFilter === "active" && item.completed)
          || (completionFilter === "completed" && !item.completed);
        if (dropFromView) {
          loadedOrders.splice(idx, 1);
          seen.delete(u.id);
          selectedIds.delete(u.id);
          if (lastSelectedId === u.id) lastSelectedId = "";
          if (activePreviewId === u.id) activePreviewId = "";
          listStructureChanged = true;
        } else {
          const tr = rowById.get(u.id);
          if (tr) {
            updateOrderRowVisuals(tr, item);
            const stateTd = tr.querySelector('td[data-dg-cell="state"]');
            if (stateTd) {
              stateTd.textContent = item.state || "В работе";
              stateTd.title = stateTd.textContent;
            }
          }
          if (activePreviewId === u.id) renderInspector(item);
        }
      }
      if (listStructureChanged) {
        renderFilteredRows();
        syncSelectionUI();
      }
      if (updatedList.length) {
        window.dispatchEvent(new CustomEvent("aggregator-supplier-orders-changed", {
          detail: { source: "supplier-orders-batch", orderIds: updatedList.map((u) => u.id) },
        }));
      }
      if (errList.length) {
        const firstErr = errList[0];
        const prefix = updatedList.length ? `Обновлено: ${updatedList.length}. ` : "";
        status.textContent = `${prefix}Ошибка (${firstErr.number || "заказ"}): ${firstErr.message}`;
        status.dataset.tone = "error";
      } else {
        status.textContent = updatedList.length === 1
          ? `Состояние «${displayLabel}» установлено.`
          : `Состояние «${displayLabel}» установлено (${updatedList.length}).`;
        status.dataset.tone = "success";
      }
    } catch (error) {
      status.textContent = error?.message || "Не удалось изменить состояние в 1С.";
      status.dataset.tone = "error";
    } finally {
      batchStateBusy = false;
    }
  }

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
      if (!response.ok || !res) throw new Error(res?.message || "Не удалось выполнить операцию в 1С.");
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
      if (updatedList.length) {
        window.dispatchEvent(new CustomEvent("aggregator-supplier-orders-changed", {
          detail: { source: "supplier-orders-batch", orderIds: updatedList.map((u) => u.id) },
        }));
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
    const editableItems = items.filter((x) => !isOrderDeleted(x));
    const editableIds = editableItems.map((x) => x.id);
    const hasCompletedInSelection = editableItems.some((x) => Boolean(x.completed));

    const menuItems = [
      { label: "Создать", kbd: "Ins", icon: ICONS.plus, run: () => void openNewOrderTab() },
      { label: "Открыть", kbd: "F2", icon: ICONS.openDoc, disabled: items.length !== 1, run: () => void openOrderTab(order) },
      ...(editableIds.length ? [
        { divider: true },
        {
          label: `Установить состояние${editableIds.length > 1 ? ` (${editableIds.length})` : ""}`,
          icon: ICONS.checkCircle,
          submenuName: "supplier-order-status",
          disabled: batchStateBusy,
          children: [
            ...(hasCompletedInSelection ? [
              {
                label: "В работе",
                active: editableItems.length === 1 && !editableItems[0].completed,
                disabled: batchStateBusy,
                dataAttr: { ctxStatusAction: "active" },
                run: () => void runBatchSetState("active", editableIds, "В работе"),
              },
              { divider: true },
            ] : []),
            {
              label: "Завершен успешно",
              active: editableItems.length === 1 && Boolean(editableItems[0].completed) && !editableItems[0].cancelled,
              disabled: batchStateBusy,
              dataAttr: { ctxStatusAction: "success" },
              run: () => void runBatchSetState("success", editableIds, "Завершен успешно"),
            },
            {
              label: "Завершен с отменой",
              danger: true,
              active: editableItems.length === 1 && Boolean(editableItems[0].completed) && Boolean(editableItems[0].cancelled),
              disabled: batchStateBusy,
              dataAttr: { ctxStatusAction: "cancelled" },
              run: () => void runBatchSetState("cancelled", editableIds, "Завершен с отменой"),
            },
          ],
        },
      ] : []),
      { divider: true },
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

    const activeItems = items.filter((it) => !isOrderDeleted(it));
    if (activeItems.length > 0) {
      menuItems.push({ divider: true });
      menuItems.push({
        label: activeItems.length > 1
          ? `Приходная из заказов (${activeItems.length} зак.)…`
          : "Приходная по подбору…",
        icon: ICONS.doc,
        run: () => void openMultiReceiptPicker(activeItems.map((it) => it.id)),
      });
    }

    if (items.length === 1 && !isOrderDeleted(order)) {
      menuItems.push(
        {
          label: "Создать на основании → Приходная накладная (все товары)",
          icon: ICONS.doc,
          run: () => void createReceiptFromOrder(order.id),
        },
        {
          label: "Связанные документы",
          icon: ICONS.tree,
          run: () => void openRelatedDocsForDocument(order.id, `Заказ поставщику № ${order.number || ""}`),
        },
      );
    }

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
          icon: ICONS.search,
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
        menuItems.push({ label: "Копировать", kbd: "Ctrl+C", icon: ICONS.copy, run: () => { void copyText(copyValue); } });
      }
    }

    menuItems.push(
      { divider: true },
      { label: "Обновить", icon: ICONS.refresh, run: () => { orderPreviewCache.clear(); void loadList(); } },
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
    const receiptCell = row.cells[0];
    if (receiptCell) receiptCell.replaceChildren(receiptStatusIcon(order.receiptStatus || (order.completed ? "full" : "none")));
    const statusCell = row.cells[2];
    if (statusCell) statusCell.replaceChildren(postedStatusIcon(posted, deleted));
  }

  function createOrderRow(order, todayIso) {
    const row = node("tr", undefined, "dg-row");
    row.dataset.supplierOrderId = order.id;
    row.tabIndex = 0;
    row.setAttribute("role", "row");
    row.setAttribute("aria-label", `Заказ № ${order.number}`);

    // Col 0: Receipt completion circle (none / partial / full / empty)
    const recTd = node("td", undefined, "dg-col-receipt-status dg-align-center");
    recTd.dataset.dgCell = "receiptStatus";

    // Col 1: Warehouse box icon (quick goods preview)
    const boxTd = node("td", undefined, "dg-col-box dg-align-center");
    boxTd.dataset.dgCell = "items";
    const boxBtn = node("button", undefined, "dg-box-btn");
    boxBtn.type = "button";
    boxBtn.title = "Быстрый просмотр товаров в заказе";
    boxBtn.setAttribute("aria-label", `Товары заказа № ${order.number}`);
    boxBtn.setAttribute("aria-expanded", "false");
    boxBtn.append(svgIcon(BOX_ICON_PATHS, "dg-box-icon"));
    boxTd.append(boxBtn);

    // Col 2: Status icon (posted / draft / deleted)
    const statusTd = node("td", undefined, "dg-col-status dg-align-center");
    statusTd.dataset.dgCell = "status";

    // Col 3: Date
    const dateTd = node("td", formatLedgerDate(order.date, todayIso), "dg-col-date");
    dateTd.dataset.dgCell = "date";
    dateTd.title = order.date ? formatShortDate(order.date) : "";

    // Col 4: Number
    const numberTd = node("td", order.number || "—", "dg-col-number");
    numberTd.dataset.dgCell = "number";
    numberTd.title = order.number || "";

    // Col 5: State
    const stateText = order.state || "В работе";
    const stateTd = node("td", stateText, "dg-col-state");
    stateTd.dataset.dgCell = "state";
    stateTd.title = stateText;

    // Col 6: Supplier
    const supplierTd = node("td", order.supplier || "—", "dg-col-party");
    supplierTd.dataset.dgCell = "supplier";
    supplierTd.title = order.supplier || "";

    // Col 7: Buyer
    const buyerTd = node("td", order.buyer || "", "dg-col-party");
    buyerTd.dataset.dgCell = "buyer";
    buyerTd.title = order.buyer || "";

    // Col 8: Amount
    const amountText = order.amount === null ? "" : formatMoney(order.amount, order.currency);
    const amountTd = node("td", amountText, "dg-col-total dg-align-right");
    amountTd.dataset.dgCell = "amount";

    // Col 9: Expected date
    const expectedText = order.expectedDate ? formatShortDate(order.expectedDate) : "";
    const expectedTd = node("td", expectedText, "dg-col-expected");
    expectedTd.dataset.dgCell = "expectedDate";

    row.append(recTd, boxTd, statusTd, dateTd, numberTd, stateTd, supplierTd, buyerTd, amountTd, expectedTd);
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
    listRead = null;
    rows.removeAttribute("aria-busy");
    refresh.setRefreshDisabled(false);
    scrollLoader.hidden = true;
  }

  function normalizedQuery() {
    return queryInput.value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
  }

  function maybeLoadMore() {
    const journalVisible = !activeTabKey || splitHost?.key === null;
    if (!active || !journalVisible || !nextCursor || listRead || !journal.isConnected) return;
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
    if (completionFilter) params.set("completion", completionFilter);
    if (periodFrom) params.set("from", periodFrom);
    if (periodTo) params.set("to", periodTo);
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
    if (!append) lastListLoadAt = Date.now();
    refresh.setRefreshDisabled(true);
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
      loadedOnce = true;
      stale = false;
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
          status.textContent = query ? "Заказы по запросу не найдены." : "Заказов поставщикам не найдено.";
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
        listRead = null;
        rows.removeAttribute("aria-busy");
        refresh.setRefreshDisabled(false);
        scrollLoader.hidden = true;
      }
    }
  }

  function clear() {
    active = false;
    loadedOnce = false;
    clearTimeout(searchTimer);
    clearTimeout(inspectorHoverTimer);
    ctxMenu.close();
    closeGoodsPopover();
    orderPreviewCache.clear();
    for (const tab of openTabs.values()) tab.destroy();
    openTabs.clear();
    activeTabKey = null;
    splitHost = null;
    if (section.firstElementChild !== journal) section.replaceChildren(journal);
    notifyTabsChanged();
    cancelList();
    clearRows();
    status.textContent = "";
    delete status.dataset.tone;
    noteEditor.close();
  }

  const RECONCILE_TAB_KEY = "reconcile:supplier-orders";
  function openReconcileTab({ skipActivate = false } = {}) {
    ctxMenu.close();
    closeGoodsPopover();
    const existing = openTabs.get(RECONCILE_TAB_KEY);
    if (existing) {
      if (!skipActivate) activateTab(RECONCILE_TAB_KEY);
      return;
    }
    const tab = createSupplierOrderReconcileTab({
      tabKey: RECONCILE_TAB_KEY,
      onBackToList: () => showList(),
      onCloseTab: (force) => void closeTab(RECONCILE_TAB_KEY, Boolean(force)),
      onMetaChanged: () => notifyTabsChanged(),
      onOpenOrder: (orderId) => void openOrderTab(orderId),
    });
    openTabs.set(RECONCILE_TAB_KEY, tab);
    if (skipActivate) notifyTabsChanged();
    else activateTab(RECONCILE_TAB_KEY);
  }

  // --- Event Wiring ---
  createBtn.addEventListener("click", () => void openNewOrderTab());
  reconcileBtn.addEventListener("click", () => openReconcileTab());
  importBtn.addEventListener("click", () => {
    openImportFromAggregatorDialog({
      onImported({ created, alreadyExistedCount }) {
        orderPreviewCache.clear();
        void loadList();
        if (created.length) {
          status.textContent = `Создано и проведено заказов в 1С: ${created.length}.`;
          status.dataset.tone = "success";
        } else if (alreadyExistedCount > 0) {
          status.textContent = "Выбранные заказы уже существуют в 1С.";
          status.dataset.tone = "success";
        }
      },
    });
  });
  // Refresh handled inside createMoreMenuButton ("Ещё" -> "Обновить")
  selClearBtn.addEventListener("click", () => clearSelection());

  for (const preset of presetDefs) {
    presetButtons.get(preset.id).addEventListener("click", () => {
      const [f, t] = preset.apply();
      periodFrom = fromInput.value = f;
      periodTo = toInput.value = t;
      syncFilterUI();
      void loadList();
    });
  }
  fromInput.addEventListener("change", () => { periodFrom = fromInput.value; syncFilterUI(); void loadList(); });
  toInput.addEventListener("change", () => { periodTo = toInput.value; syncFilterUI(); void loadList(); });

  for (const btn of completionBtns) {
    btn.addEventListener("click", () => {
      const val = btn.dataset.value || "all";
      if (completionFilter === val) return;
      completionFilter = val;
      syncFilterUI();
      void loadList();
    });
  }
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
    const [defFrom, defTo] = defaultPeriod();
    const serverChanged = Boolean(query) || completionFilter !== "active" || periodFrom !== defFrom || periodTo !== defTo;
    completionFilter = "active";
    periodFrom = fromInput.value = defFrom;
    periodTo = toInput.value = defTo;
    purposeFilter = "";
    postedFilter = "";
    query = "";
    queryInput.value = "";
    searchClear.hidden = true;
    syncFilterUI();
    if (serverChanged) void loadList();
    else renderFilteredRows();
  });

  popCloseBtn.addEventListener("click", () => closeGoodsPopover());
  popOpenBtn.addEventListener("click", () => {
    const id = popActiveId;
    closeGoodsPopover();
    if (id) void openOrderTab(id);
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
    const res = applyPcRowSelectionClick(event, {
      key: order.id,
      orderedKeys: visibleOrders.map((x) => x.id),
      selectedSet: selectedIds,
      anchorKey: lastSelectedId,
    });
    if (res.textSelected) return;
    lastSelectedId = res.anchorKey;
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
    void openOrderTab(order);
  });
  rows.addEventListener("contextmenu", (event) => {
    const tr = event.target.closest("tr[data-supplier-order-id]");
    if (!tr) return;
    const order = orderByRow.get(tr);
    if (!order) return;
    openOrderContextMenu(event, order, event.target.closest("td"));
  });
  attachPcListKeyboardNav({
    isActive: () => active && !activeTabKey && journal.isConnected && !journal.hidden && !journal.closest("[hidden]"),
    moveSelection: (dir) => {
      if (dir === "down") stepNav(1);
      else if (dir === "up") stepNav(-1);
      else if (dir === "top") selectAndScrollRow(0, "start");
      else if (dir === "end") {
        if (!visibleOrders.length) return;
        selectAndScrollRow(visibleOrders.length - 1, "end");
        if (nextCursor) void loadList(true);
      }
    },
    openSelected: () => {
      const id = lastSelectedId || [...selectedIds][0];
      const order = id ? visibleOrders.find((o) => o.id === id) : null;
      if (!order) return false;
      void openOrderTab(order);
      return true;
    },
    onDelete: () => {
      if (!selectedIds.size) return false;
      void runBatchOrderAction("toggleDeletionMark", [...selectedIds]);
      return true;
    },
    onSelectAll: () => {
      if (!visibleOrders.length) return false;
      selectedIds.clear();
      for (const ord of visibleOrders) selectedIds.add(ord.id);
      lastSelectedId = visibleOrders[visibleOrders.length - 1].id;
      syncSelectionUI();
      return true;
    },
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
    if (!active || activeTabKey || !journal.isConnected) return;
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
    } else if (event.key === "Insert") {
      event.preventDefault();
      void openNewOrderTab();
    }
  });
  window.addEventListener("blur", () => ctxMenu.close());

  // Cross-module open from "Связанные документы"
  window.addEventListener("aggregator-open-supplier-order", (event) => {
    const id = event.detail?.id;
    if (!id) return;
    document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "purchasing" } }));
    if (section.hidden) document.getElementById("purchasing-function-tab")?.click();
    active = true;
    void openOrderTab(id);
  });
  window.addEventListener("aggregator-supplier-orders-changed", (event) => {
    const detail = event?.detail || {};
    orderPreviewCache.clear();
    if (detail.source !== "supplier-orders-batch") {
      if (!section.hidden && !activeTabKey) void loadList();
      else stale = true;
    }
    if (detail.source !== "supplier-order-editor") {
      const targetIds = new Set();
      if (typeof detail.orderId === "string" && detail.orderId) targetIds.add(detail.orderId);
      if (Array.isArray(detail.orderIds)) {
        for (const id of detail.orderIds) {
          if (typeof id === "string" && id) targetIds.add(id);
        }
      }
      for (const id of targetIds) {
        const openTab = openTabs.get(id);
        if (openTab && !openTab.isDirty?.()) {
          openTab.reloadFromServer?.();
        }
      }
    }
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
  onListSort = (field, nextDir) => {
    sortField = field;
    direction = nextDir;
    syncSortHeaders();
    void loadList();
  };

  document.addEventListener("aggregator-auth-ready", clear);

  return {
    setActive(name, options = {}) {
      const user = window.aggregatorAuthState?.user;
      const allowed = user?.isAdmin || user?.permissions?.includes("purchasing");
      const next = name === "purchasing" && !section.hidden && allowed;
      if (next) {
        active = true;
        if (!options?.skipSectionRefresh) {
          if (activeTabKey && openTabs.has(activeTabKey)) {
            openTabs.get(activeTabKey).reloadFromServer?.();
          } else {
            triggerListRefresh();
          }
        }
      } else if (active) {
        active = false;
        ctxMenu.close();
        closeGoodsPopover();
        if (activeTabKey && openTabs.has(activeTabKey)) {
          openTabs.get(activeTabKey).deactivate();
        }
      }
    },
  };
}
