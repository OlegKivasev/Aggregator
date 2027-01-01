import { createHidBarcodeScanner } from "./hid-barcode-scanner.js?v=hid-scan-3";
import { catalogueUrl, productCardButton } from "./product-card.js?v=pcard-redesign-3";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import {
  money, qtyFmt, amount,
  readSharedClipboard, writeSharedClipboard,
  localDate, localDay, monthStartDay, formatShortDate, formatLedgerDate,
  node, svgIcon, BOX_ICON_PATHS, ICONS,
  postedStatusIcon, inventoryDeviationIcon, playScanErrorSound,
  copyText, dgConfirmDialog,
  createContextMenu, createListNavCluster, createDataGridTable, openColumnOrderDialog, isPcDesktopWorkspace,
  compareGridValues,
  createMoreMenuButton, createMoreMenuDeletionItem, createToolbarSearch, createCollapsibleFilterRail,
  createTableActionButton, createClipboardButtons, createTableSectionTabs, createTableToolbar,
  acquireDocumentLock, createDocumentLockBanner, applyDocumentLockState,
  positionFloatingDropdown, createPickerCreateProductAction,
  attachPcListKeyboardNav,
  attachPcSelectAllShortcut,
  applyPcRowSelectionClick,
  showDocLoadingOverlay,
  showDocPostingOverlay,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-34";

const AUTOSAVE_SETTINGS_PREFIX = "autoservice.invAutosave.v1";
const COL_ORDER_PREFIX = "autoservice.invCols.v1";
const QTY_FMT_3 = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

function fmtQty3(value, blankZero = false) {
  const n = Number(value) || 0;
  if (blankZero && Math.abs(n) < 1e-9) return "";
  return QTY_FMT_3.format(n);
}

function fmtQtyCompact(value) {
  const n = Number(value) || 0;
  if (Math.abs(n) < 1e-9) return "0";
  return QTY_FMT_3.format(n);
}

function round3(value) {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

function storageUserSuffix() {
  return window.aggregatorAuthState?.user?.id || "default";
}

function loadAutosaveSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(`${AUTOSAVE_SETTINGS_PREFIX}.${storageUserSuffix()}`) || "null");
    if (raw && typeof raw === "object") {
      const minutes = Math.max(1, Math.min(60, Math.round(Number(raw.minutes) || 5)));
      return { enabled: raw.enabled !== false, minutes };
    }
  } catch { /* ignore */ }
  return { enabled: true, minutes: 5 };
}

function saveAutosaveSettings(settings) {
  try {
    localStorage.setItem(`${AUTOSAVE_SETTINGS_PREFIX}.${storageUserSuffix()}`, JSON.stringify(settings));
  } catch { /* ignore */ }
}

const DEFAULT_ROW_COLUMNS = [
  { id: "line", label: "N", locked: true },
  { id: "name", label: "Номенклатура", locked: true },
  { id: "article", label: "Артикул" },
  { id: "barcode", label: "Штрихкод" },
  { id: "agreed", label: "Согласованность" },
  { id: "deviation", label: "Отклонение" },
  { id: "qty", label: "Количество", locked: true },
  { id: "activeOrdersQty", label: "В активных заказах" },
  { id: "expenseAfterQty", label: "Расход после инв." },
  { id: "qtyAccounting", label: "Количество (учет)" },
  { id: "currentStock", label: "Остаток сейчас" },
  { id: "price", label: "Цена" },
  { id: "sum", label: "Сумма" },
  { id: "sumAccounting", label: "Сумма (учет)" },
];

function loadRowColumnPrefs() {
  if (!isPcDesktopWorkspace()) {
    return { order: DEFAULT_ROW_COLUMNS.map((c) => c.id), hidden: [] };
  }
  try {
    const raw = JSON.parse(localStorage.getItem(`${COL_ORDER_PREFIX}.${storageUserSuffix()}`) || "null");
    if (raw && Array.isArray(raw.order)) {
      const validIds = new Set(DEFAULT_ROW_COLUMNS.map((c) => c.id));
      const order = raw.order.filter((id) => validIds.has(id));
      for (const c of DEFAULT_ROW_COLUMNS) {
        if (!order.includes(c.id)) order.push(c.id);
      }
      const hidden = Array.isArray(raw.hidden)
        ? raw.hidden.filter((id) => validIds.has(id) && !DEFAULT_ROW_COLUMNS.find((c) => c.id === id)?.locked)
        : [];
      return { order, hidden };
    }
  } catch { /* ignore */ }
  return { order: DEFAULT_ROW_COLUMNS.map((c) => c.id), hidden: [] };
}

function saveRowColumnPrefs(prefs) {
  try {
    localStorage.setItem(`${COL_ORDER_PREFIX}.${storageUserSuffix()}`, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

async function invApi(body, signal) {
  const signals = [AbortSignal.timeout(95_000)];
  if (signal) signals.push(signal);
  const res = await fetch("/api/inventory/documents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any(signals),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || "Не удалось получить ответ 1С.");
  return data;
}

// Compute exact 1C + extension derived flags for a row
function computeRowDerived(row) {
  const qty = round3(row.qty);
  const qtyAcc = round3(row.qtyAccounting);
  const deviation = round3(qty - qtyAcc);
  const surplus = deviation > 0 ? deviation : 0;
  const shortage = deviation < 0 ? -deviation : 0;
  const surplusMatch = surplus !== 0;
  // Exact 1C extension rule (АС_ОбработатьОтклоненияПосле): qty === 0 is NOT shortage filter match!
  const shortageMatch = qty !== 0 && shortage !== 0;
  const deviationMatch = deviation !== 0;
  // Exact 1C extension rule: АС_Несогласован = (НЕ АС_Согласованность) И (Количество <> 0)
  const unagreedMatch = !row.agreed && qty !== 0;
  const currentStock = round3(row.currentStock);
  const needsRefresh = Math.abs(qtyAcc - currentStock) > 1e-9;
  return {
    deviation,
    surplus,
    shortage,
    surplusMatch,
    shortageMatch,
    deviationMatch,
    unagreedMatch,
    needsRefresh,
  };
}

const FILTER_DEFS = [
  { key: "all", label: "Все строки", match: () => true },
  { key: "deviations", label: "Отклонения", match: (r) => computeRowDerived(r).deviationMatch },
  { key: "shortages", label: "Недостачи", match: (r) => computeRowDerived(r).shortageMatch },
  { key: "missing", label: "Отсутствующие", match: (r) => round3(r.qty) === 0 },
  { key: "agreed", label: "Согласованные", match: (r) => Boolean(r.agreed) },
  { key: "unagreed", label: "Несогласованные", match: (r) => computeRowDerived(r).unagreedMatch },
  { key: "soldOrActive", label: "Проданные и активные", match: (r) => Boolean(r.soldOrActive) || round3(r.activeOrdersQty) > 0 || round3(r.expenseAfterQty) > 0 },
  { key: "needsRefresh", label: "Требуется обновить", match: (r) => computeRowDerived(r).needsRefresh },
  { key: "surpluses", label: "Излишки", match: (r) => computeRowDerived(r).surplusMatch },
];

function rowMatchesFilter(row, filterKey) {
  const def = FILTER_DEFS.find((f) => f.key === filterKey);
  return def ? def.match(row) : true;
}

function rowMatchesSearch(row, needle) {
  if (!needle) return true;
  const q = needle.toLowerCase();
  if ((row.name || "").toLowerCase().includes(q)) return true;
  if ((row.article || "").toLowerCase().includes(q)) return true;
  if ((row.barcode || "").toLowerCase().includes(q)) return true;
  if (Array.isArray(row.barcodes) && row.barcodes.some((b) => b.toLowerCase().includes(q))) return true;
  return false;
}

// Reusable searchable 1C reference picker
function createRefPicker({ field, placeholder, valueId, valueName, warehouseIdGetter, required = false, onSelect }) {
  const wrap = node("div", undefined, "doc-picker dg-inv-picker");
  const input = node("input", undefined, "dg-inv-picker__input");
  input.type = "text";
  input.autocomplete = "off";
  input.placeholder = placeholder || "";
  input.value = valueName || "";
  const clearBtn = node("button", "×", "dg-inv-picker__clear");
  clearBtn.type = "button";
  clearBtn.title = "Очистить";
  clearBtn.hidden = !valueId;
  const list = node("div", undefined, "doc-choices");
  list.hidden = true;

  let curId = valueId || "";
  let curName = valueName || "";
  let timer = null;
  let pending = null;

  const syncReq = () => {
    if (required) wrap.classList.toggle("dg-required-empty", !curId);
    clearBtn.hidden = !curId;
  };
  syncReq();

  const choose = (item) => {
    clearTimeout(timer);
    pending?.abort();
    list.hidden = true;
    curId = item ? item.id : "";
    curName = item ? item.name : "";
    input.value = curName;
    syncReq();
    onSelect?.(item);
  };

  const loadChoices = async (q) => {
    pending?.abort();
    const ctrl = new AbortController();
    pending = ctrl;
    try {
      const res = await invApi({
        operation: "lookup",
        field,
        query: q,
        warehouseId: warehouseIdGetter ? (warehouseIdGetter() || "") : "",
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      list.replaceChildren();
      if (!res.items?.length) {
        const empty = node("div", "Ничего не найдено", "dg-inv-picker__empty");
        list.append(empty);
      } else {
        for (const it of res.items) {
          const btn = node("button", undefined, "dg-inv-picker__option");
          btn.type = "button";
          btn.append(node("span", it.name, "dg-inv-picker__opt-name"));
          if (it.article) btn.append(node("span", it.article, "dg-inv-picker__opt-meta"));
          if (typeof it.stock === "number") {
            const st = node("span", it.stock > 0 ? `Ост.: ${qtyFmt.format(it.stock)}` : "Нет",
              it.stock > 0 ? "dg-inv-picker__opt-stock is-pos" : "dg-inv-picker__opt-stock");
            btn.append(st);
          }
          btn.onmousedown = (e) => {
            e.preventDefault();
            choose(it);
          };
          list.append(btn);
        }
      }
      if (field === "productId") {
        const createAction = createPickerCreateProductAction({
          query: q,
          trigger: input,
          onBeforeOpen: () => { list.hidden = true; },
          onPick: (created) => choose(created),
        });
        if (createAction) list.append(createAction);
      }
      list.hidden = false;
      if (field === "productId") {
        positionFloatingDropdown(list, input, { minWidth: 380, maxWidth: 580, preferredMaxHeight: 320 });
      }
    } catch { /* ignore aborted */ }
  };

  input.onfocus = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { void loadChoices(input.value.trim()); }, 80);
  };
  input.oninput = () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q && curId) choose(null);
    timer = setTimeout(() => { void loadChoices(q); }, 180);
  };
  input.onblur = () => {
    setTimeout(() => {
      list.hidden = true;
      if (input.value !== curName) input.value = curName;
    }, 140);
  };
  input.onkeydown = (e) => {
    if (e.key === "Escape") {
      list.hidden = true;
      input.value = curName;
    }
  };
  clearBtn.onclick = (e) => {
    e.stopPropagation();
    choose(null);
  };

  wrap.append(input, clearBtn, list);
  return {
    el: wrap,
    input,
    setValue(id, name) {
      curId = id || "";
      curName = name || "";
      input.value = curName;
      syncReq();
    },
    getValue() { return { id: curId, name: curName }; },
  };
}

// Related documents modal (1C Структура подчиненности)
async function openInventoryRelatedDocsDialog(documentId, title) {
  const dialog = node("dialog", undefined, "dg-confirm-dialog dg-related-dialog");
  const head = node("header", undefined, "dg-confirm-dialog__head");
  const closeBtn = node("button", "×", "dg-confirm-dialog__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  head.append(node("h3", `Связанные документы — ${title || "Инвентаризация"}`, "dg-confirm-dialog__title"), closeBtn);

  const body = node("div", "Загрузка связанных документов из 1С…", "dg-confirm-dialog__body dg-related-body");
  const actions = node("footer", undefined, "dg-confirm-dialog__actions");
  const okBtn = node("button", "Закрыть", "dg-btn dg-btn--outline");
  okBtn.type = "button";
  actions.append(okBtn);

  const finish = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  closeBtn.onclick = finish;
  okBtn.onclick = finish;
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });

  dialog.append(head, body, actions);
  document.body.append(dialog);
  dialog.showModal();

  try {
    const res = await invApi({ operation: "relatedDocs", documentId });
    body.replaceChildren();
    if (!res.items?.length) {
      body.textContent = "Связанных документов не найдено.";
      return;
    }
    const { tableEl, tbody } = createDataGridTable("inventory-related-docs", [
      { key: "status", label: "Статус", width: 40, align: "center" },
      { key: "title", label: "Документ", minWidth: 240 },
      { key: "date", label: "Дата", width: 100 },
      { key: "sum", label: "Сумма", width: 110, align: "right" },
      { key: "party", label: "Склад", width: 170 },
    ], "dg-table--related");
    for (const item of res.items) {
      const tr = tbody.insertRow();
      if (item.current) tr.classList.add("is-current-doc");
      const stTd = tr.insertCell();
      stTd.className = "dg-align-center";
      stTd.append(postedStatusIcon(item.posted, item.deletionMark));
      const titleTd = tr.insertCell();
      const indent = node("span", item.level > 0 ? "↳ " : "", "dg-related-indent");
      if (item.level > 0) indent.style.paddingLeft = `${item.level * 14}px`;
      titleTd.append(indent, node("span", item.title));
      tr.insertCell().textContent = formatShortDate(item.date);
      const sumTd = tr.insertCell();
      sumTd.className = "dg-align-right dg-num";
      sumTd.textContent = item.sum ? money.format(item.sum) : "—";
      tr.insertCell().textContent = item.party || "—";
    }
    const wrap = node("div", undefined, "dg-table-wrap");
    wrap.append(tableEl);
    body.append(wrap);
  } catch (err) {
    body.textContent = err.message || "Ошибка загрузки связанных документов.";
  }
}

// Desktop workspace bridge (exact pattern of documents.js)
let desktopInventoryBridge = null;

export function getDesktopInventories() {
  return desktopInventoryBridge?.getState() ?? { tabs: [], activeKey: null };
}

export function activateDesktopInventory(key) {
  desktopInventoryBridge?.activate(key);
}

export function closeDesktopInventory(key) {
  return desktopInventoryBridge ? desktopInventoryBridge.close(key) : Promise.resolve(true);
}

export function openInventoryDocument(documentId) {
  return desktopInventoryBridge?.openDocument(documentId);
}

export function bootstrapInventory(section) {
  if (!section) return { setActive() {} };

  const shell = node("div", undefined, "dg-shell dg-inventory");
  const openTabs = new Map();
  let activeTabKey = null;
  let newTabSeq = 0;
  let sectionActive = false;

  const notifyWorkspace = () => {
    document.dispatchEvent(new CustomEvent("dw-inventories-changed", {
      detail: getTabBridgeState(),
    }));
  };

  function getTabBridgeState() {
    return {
      tabs: [...openTabs.values()].map((t) => ({
        key: t.key,
        id: t.id,
        title: t.getTitle(),
        subtitle: t.getSubtitle(),
        isDirty: t.isDirty(),
      })),
      activeKey: activeTabKey,
    };
  }

  // Fallback tab strip when Desktop Workspace mode is off
  const localTabStrip = node("div", undefined, "dg-local-tabs");
  localTabStrip.hidden = true;

  const renderLocalTabStrip = () => {
    const isDesktopWs = document.documentElement.classList.contains("desktop-workspace");
    if (isDesktopWs || openTabs.size === 0) {
      localTabStrip.hidden = true;
      localTabStrip.replaceChildren();
      return;
    }
    localTabStrip.hidden = false;
    const frag = document.createDocumentFragment();
    const listBtn = node("button", "Инвентаризации запасов (список)", `dg-local-tab${!activeTabKey ? " is-active" : ""}`);
    listBtn.type = "button";
    listBtn.onclick = () => showList();
    frag.append(listBtn);
    for (const tab of openTabs.values()) {
      const btn = node("div", undefined, `dg-local-tab${activeTabKey === tab.key ? " is-active" : ""}`);
      const lbl = node("button", `${tab.isDirty() ? "• " : ""}${tab.getTitle()}`, "dg-local-tab__label");
      lbl.type = "button";
      lbl.onclick = () => showTab(tab.key);
      const cls = node("button", "×", "dg-local-tab__close");
      cls.type = "button";
      cls.setAttribute("aria-label", "Закрыть вкладку");
      cls.onclick = (e) => { e.stopPropagation(); void closeTab(tab.key); };
      btn.append(lbl, cls);
      frag.append(btn);
    }
    localTabStrip.replaceChildren(frag);
  };

  // ===================== LIST VIEW =====================
  const listView = node("div", undefined, "dg-list-view dg-inv-list");
  const docHost = node("div", undefined, "dg-doc-host");
  docHost.hidden = true;

  // Per user instruction: NO 7-day default period! Default = all time.
  const listQuery = { query: "", warehouse: "", organization: "", from: "", to: "", deviations: "" };
  let listLoaded = false;
  let listLoading = false;
  let lastListLoadAt = 0;
  const triggerInvListRefresh = () => {
    if (listLoading || Date.now() - lastListLoadAt < 250) return;
    void loadList(false);
  };
  let listPending = null;
  let listTimer = null;
  let listOffset = 0;
  let listHasMore = false;
  let listLoadingMore = false;
  let listItems = [];
  let listDefaults = null;
  let listSortKey = "date";
  let listSortDir = "desc";
  const selectedListIds = new Set();
  let lastSelectedListId = "";

  const listToolbar = node("div", undefined, "dg-toolbar dg-toolbar--list");
  const createBtn = node("button", undefined, "dg-btn dg-btn--primary");
  createBtn.type = "button";
  createBtn.append(svgIcon(ICONS.plus, "dg-icon"), node("span", "Создать"));
  createBtn.onclick = () => { void openTab(""); };

  const listRelatedBtn = node("button", undefined, "dg-btn dg-btn--outline");
  listRelatedBtn.type = "button";
  listRelatedBtn.disabled = true;
  listRelatedBtn.append(svgIcon(ICONS.tree, "dg-icon"), node("span", "Связанные документы"));
  listRelatedBtn.onclick = () => {
    const id = [...selectedListIds][0];
    const item = listItems.find((x) => x.id === id);
    if (item) void openInventoryRelatedDocsDialog(item.id, `№ ${item.number || "—"} от ${formatShortDate(item.date)}`);
  };

  const listMoreBtn = createMoreMenuButton({
    id: "dg-inv-list-more",
    onRefresh: () => { void loadList(false); },
  });

  const listSearchCtrl = createToolbarSearch({
    placeholder: "Поиск по номеру, складу, комментарию…",
    ariaLabel: "Поиск по инвентаризациям",
    onInput: (val) => {
      listQuery.query = val.trim();
      clearTimeout(listTimer);
      listTimer = setTimeout(() => { void loadList(false); }, 220);
    },
    onClear: () => {
      listQuery.query = "";
      clearTimeout(listTimer);
      void loadList(false);
    },
  });
  const listSearchInput = listSearchCtrl.input;

  const listLeftTools = node("div", undefined, "dg-toolbar__left");
  listLeftTools.append(createBtn, listRelatedBtn);
  const listRightTools = node("div", undefined, "dg-toolbar__right");
  listRightTools.append(listSearchCtrl.el, listMoreBtn);
  listToolbar.append(listLeftTools, listRightTools);

  const listFeedback = node("div", "", "dg-feedback");
  listFeedback.hidden = true;

  // Main split: left table + right collapsible filter rail
  const listBody = node("div", undefined, "dg-list-body");
  const listMain = node("div", undefined, "dg-list-main");
  const listTableWrap = node("div", undefined, "dg-table-wrap");

  const listColumns = [
    { key: "deviation", label: "Отклонения", width: 40, align: "center", iconHeader: "deviation", sortKey: "deviation", resizable: false },
    { key: "status", label: "Статус", width: 40, align: "center", iconHeader: "doc", sortKey: "status", resizable: false },
    { key: "date", label: "Дата", width: 110, sortKey: "date" },
    { key: "number", label: "Номер", width: 140, sortKey: "number" },
    { key: "warehouse", label: "Склад", minWidth: 260, sortKey: "warehouse" },
  ];

  const listGrid = createDataGridTable("inventory-list", listColumns, "dg-table--list", {
    sortKey: listSortKey,
    sortDirection: listSortDir,
    onSort: (key, dir) => {
      listSortKey = key;
      listSortDir = dir;
      renderListRows();
    },
  });
  listTableWrap.append(listGrid.tableEl);

  const listSentinel = node("div", undefined, "dg-list-sentinel");
  listTableWrap.append(listSentinel);

  const listFooter = node("div", undefined, "dg-list-footer");
  const listCountEl = node("span", "Документов: 0", "dg-list-count");
  const navCluster = createListNavCluster({
    onTop: () => selectListIndex(0, true),
    onUp: () => moveListSelection(-1),
    onDown: () => moveListSelection(1),
    onEnd: () => { void jumpListEnd(); },
  });
  listFooter.append(listCountEl, navCluster.el);
  listMain.append(listTableWrap, listFooter);

  // Right draggable/collapsible filter rail (matches Screenshot 1: Период / Склад / Организация / Отклонения; NO 7-day preset!)
  const listRailCtrl = createCollapsibleFilterRail({
    storageKey: "autoservice.inventory.rail.v1",
    defaultWidth: 280,
    ariaLabel: "Фильтры инвентаризаций",
    railClassName: "dg-filter-rail",
  });
  const listSidebar = listRailCtrl.rail;
  const syncListRailBadge = () => {
    const activeCount = [listQuery.from || listQuery.to, listQuery.warehouse, listQuery.organization, listQuery.deviations].filter(Boolean).length;
    listRailCtrl.setActiveCount(activeCount);
  };
  const periodLabel = node("div", "Период: за всё время", "dg-filter-rail__heading");
  const periodPresets = node("div", undefined, "dg-period-presets");
  const presetButtons = [];
  const makePreset = (label, getRange) => {
    const b = node("button", label, "dg-period-btn");
    b.type = "button";
    b.onclick = () => {
      const [f, t] = getRange();
      listQuery.from = f;
      listQuery.to = t;
      fromInput.value = f;
      toInput.value = t;
      syncPeriodUI();
      void loadList(false);
    };
    presetButtons.push({ btn: b, label, getRange });
    periodPresets.append(b);
  };
  makePreset("Всё", () => ["", ""]);
  makePreset("Сегодня", () => [localDay(0), localDay(0)]);
  makePreset("Месяц", () => [monthStartDay(), localDay(0)]);

  const dateRangeRow = node("div", undefined, "dg-date-range");
  const fromInput = node("input", undefined, "dg-input dg-input--sm");
  fromInput.type = "date";
  fromInput.title = "Дата с";
  const toInput = node("input", undefined, "dg-input dg-input--sm");
  toInput.type = "date";
  toInput.title = "Дата по";
  const onDateChange = () => {
    listQuery.from = fromInput.value;
    listQuery.to = toInput.value;
    syncPeriodUI();
    void loadList(false);
  };
  fromInput.onchange = onDateChange;
  toInput.onchange = onDateChange;
  dateRangeRow.append(fromInput, node("span", "–", "dg-date-sep"), toInput);

  const syncPeriodUI = () => {
    if (!listQuery.from && !listQuery.to) {
      periodLabel.textContent = "Период: за всё время";
    } else {
      periodLabel.textContent = `Период: ${listQuery.from ? formatShortDate(listQuery.from) : "…"} — ${listQuery.to ? formatShortDate(listQuery.to) : "…"}`;
    }
    for (const p of presetButtons) {
      const [f, t] = p.getRange();
      p.btn.classList.toggle("is-active", listQuery.from === f && listQuery.to === t);
    }
    syncListRailBadge();
  };
  syncPeriodUI();

  const whFilterSelect = node("select", undefined, "dg-select");
  whFilterSelect.append(new Option("Склад (все)", ""));
  whFilterSelect.onchange = () => {
    listQuery.warehouse = whFilterSelect.value;
    syncListRailBadge();
    void loadList(false);
  };

  const orgFilterSelect = node("select", undefined, "dg-select");
  orgFilterSelect.append(new Option("Организация (все)", ""));
  orgFilterSelect.onchange = () => {
    listQuery.organization = orgFilterSelect.value;
    syncListRailBadge();
    void loadList(false);
  };

  const devFilterSelect = node("select", undefined, "dg-select");
  devFilterSelect.append(
    new Option("Отклонения (все)", ""),
    new Option("Есть отклонения", "any"),
    new Option("Без отклонений", "none"),
    new Option("С излишками", "surplus"),
    new Option("С недостачами", "shortage"),
  );
  devFilterSelect.onchange = () => {
    listQuery.deviations = devFilterSelect.value;
    syncListRailBadge();
    void loadList(false);
  };

  const resetFiltersBtn = node("button", "Сбросить фильтры", "dg-btn dg-btn--outline dg-btn--sm");
  resetFiltersBtn.type = "button";
  resetFiltersBtn.onclick = () => {
    listQuery.query = "";
    listQuery.warehouse = "";
    listQuery.organization = "";
    listQuery.from = "";
    listQuery.to = "";
    listQuery.deviations = "";
    listSearchCtrl.setValue("");
    fromInput.value = "";
    toInput.value = "";
    whFilterSelect.value = "";
    orgFilterSelect.value = "";
    devFilterSelect.value = "";
    syncPeriodUI();
    void loadList(false);
  };

  const wrapFilterField = (label, el) => {
    const f = node("label", undefined, "dg-filter-field");
    f.append(node("span", label, "dg-filter-field__label"), el);
    return f;
  };
  listSidebar.append(
    periodLabel,
    periodPresets,
    dateRangeRow,
    wrapFilterField("Склад", whFilterSelect),
    wrapFilterField("Организация", orgFilterSelect),
    wrapFilterField("Отклонения", devFilterSelect),
    resetFiltersBtn,
  );

  listBody.append(listMain, listRailCtrl.el);
  listView.append(listToolbar, listFeedback, listBody);

  const listCtx = createContextMenu();
  document.body.append(listCtx.el);
  document.addEventListener("click", (e) => {
    if (listCtx.isOpen() && !listCtx.el.contains(e.target)) listCtx.close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && listCtx.isOpen()) listCtx.close();
  });

  function populateFilterDropdowns(defs) {
    if (!defs) return;
    if (Array.isArray(defs.warehouses)) {
      const cur = whFilterSelect.value;
      whFilterSelect.replaceChildren(new Option("Склад (все)", ""));
      for (const w of defs.warehouses) whFilterSelect.append(new Option(w.name, w.name));
      whFilterSelect.value = cur;
    }
    if (Array.isArray(defs.organizations)) {
      const cur = orgFilterSelect.value;
      orgFilterSelect.replaceChildren(new Option("Организация (все)", ""));
      for (const o of defs.organizations) orgFilterSelect.append(new Option(o.name, o.name));
      orgFilterSelect.value = cur;
    }
  }

  function sortedListItems() {
    const arr = [...listItems];
    const devOrder = { both: 3, shortage: 2, surplus: 1, none: 0 };
    arr.sort((a, b) => {
      if (listSortKey === "deviation") return compareGridValues(devOrder[a.deviationStatus] ?? 0, devOrder[b.deviationStatus] ?? 0, listSortDir);
      if (listSortKey === "status") return compareGridValues(a.deletionMark ? 1 : 0, b.deletionMark ? 1 : 0, listSortDir);
      if (listSortKey === "date") return compareGridValues(a.date, b.date, listSortDir);
      if (listSortKey === "number") return compareGridValues(a.number, b.number, listSortDir);
      if (listSortKey === "warehouse") return compareGridValues(a.warehouse, b.warehouse, listSortDir);
      return 0;
    });
    return arr;
  }

  function syncListSelectionUI() {
    const trs = listGrid.tbody.querySelectorAll("tr[data-doc-id]");
    for (const tr of trs) {
      tr.classList.toggle("is-selected", selectedListIds.has(tr.dataset.docId));
    }
    listRelatedBtn.disabled = selectedListIds.size !== 1;
  }

  function selectListIndex(idx, scroll = false) {
    const items = sortedListItems();
    if (!items.length) return;
    const clamped = Math.max(0, Math.min(items.length - 1, idx));
    const item = items[clamped];
    selectedListIds.clear();
    selectedListIds.add(item.id);
    lastSelectedListId = item.id;
    syncListSelectionUI();
    if (scroll) {
      listGrid.tbody.querySelector(`tr[data-doc-id="${item.id}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }

  function moveListSelection(delta) {
    const items = sortedListItems();
    if (!items.length) return;
    const curIdx = items.findIndex((x) => x.id === lastSelectedListId);
    const nextIdx = curIdx < 0 ? (delta > 0 ? 0 : items.length - 1) : curIdx + delta;
    selectListIndex(nextIdx, true);
  }

  async function jumpListEnd() {
    if (listHasMore) {
      await loadList(false, true);
    }
    const items = sortedListItems();
    if (items.length) selectListIndex(items.length - 1, true);
  }

  function renderListRows() {
    const items = sortedListItems();
    const todayIso = localDay(0);
    const frag = document.createDocumentFragment();
    if (!items.length) {
      listGrid.tbody.replaceChildren();
      syncTableEmptyState(listGrid.tableEl, {
        visible: true,
        text: listLoaded ? "Инвентаризации по заданным фильтрам не найдены." : "Загрузка…",
      });
    } else {
      syncTableEmptyState(listGrid.tableEl, false);
      for (const item of items) {
        const tr = document.createElement("tr");
        tr.dataset.docId = item.id;
        if (selectedListIds.has(item.id)) tr.classList.add("is-selected");
        if (item.deletionMark) tr.classList.add("is-deleted-row");

        const tdDev = document.createElement("td");
        tdDev.className = "dg-align-center";
        tdDev.append(inventoryDeviationIcon(item.deviationStatus));

        const tdSt = document.createElement("td");
        tdSt.className = "dg-align-center";
        tdSt.append(postedStatusIcon(!item.deletionMark, item.deletionMark));

        const tdDate = document.createElement("td");
        tdDate.className = "dg-num";
        tdDate.textContent = formatLedgerDate(item.date, todayIso);
        tdDate.title = item.date.replace("T", " ");

        const tdNum = document.createElement("td");
        tdNum.className = "dg-num";
        tdNum.textContent = item.number || "—";

        const tdWh = document.createElement("td");
        tdWh.textContent = item.cell ? `${item.warehouse} (${item.cell})` : (item.warehouse || "—");

        tr.append(tdDev, tdSt, tdDate, tdNum, tdWh);
        frag.append(tr);
      }
    }
    listGrid.tbody.replaceChildren(frag);
    listCountEl.textContent = `Документов: ${items.length}${listHasMore ? "+" : ""}`;
    syncListSelectionUI();
  }

  // Single delegated handlers on list tbody (0 per-row listeners!)
  listGrid.tbody.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-doc-id]");
    if (!tr) return;
    const id = tr.dataset.docId;
    const items = sortedListItems();
    const res = applyPcRowSelectionClick(e, {
      key: id,
      orderedKeys: items.map((x) => x.id),
      selectedSet: selectedListIds,
      anchorKey: lastSelectedListId,
    });
    if (res.textSelected) return;
    lastSelectedListId = res.anchorKey;
    syncListSelectionUI();
  });

  listGrid.tbody.addEventListener("dblclick", (e) => {
    const tr = e.target.closest("tr[data-doc-id]");
    if (!tr) return;
    void openTab(tr.dataset.docId);
  });

  listGrid.tbody.addEventListener("contextmenu", (e) => {
    const tr = e.target.closest("tr[data-doc-id]");
    if (!tr) return;
    e.preventDefault();
    const id = tr.dataset.docId;
    if (!selectedListIds.has(id)) {
      selectedListIds.clear();
      selectedListIds.add(id);
      lastSelectedListId = id;
      syncListSelectionUI();
    }
    const ids = [...selectedListIds];
    const item = listItems.find((x) => x.id === id);
    const cellText = (e.target.closest("td")?.textContent || "").trim();
    listCtx.open(e, [
      { label: "Открыть", icon: ICONS.openDoc, kbd: "Enter", disabled: ids.length !== 1, run: () => { void openTab(id); } },
      { label: "Связанные документы", icon: ICONS.tree, disabled: ids.length !== 1, run: () => {
        if (item) void openInventoryRelatedDocsDialog(item.id, `№ ${item.number || "—"} от ${formatShortDate(item.date)}`);
      } },
      { divider: true },
      {
        label: item?.deletionMark ? "Снять пометку удаления" : "Пометить на удаление",
        icon: ICONS.trash,
        kbd: "Del",
        danger: !item?.deletionMark,
        run: () => { void runListBatchDeleteMark(ids); },
      },
      { divider: true },
      { label: "Скопировать значение", icon: ICONS.copy, disabled: !cellText, run: () => { void copyText(cellText); } },
      { label: "Обновить", icon: ICONS.refresh, run: () => { void loadList(false); } },
    ]);
  });

  async function runListBatchDeleteMark(ids) {
    if (!ids.length) return;
    const ok = await dgConfirmDialog({
      title: "Пометка на удаление",
      text: ids.length === 1
        ? "Изменить пометку на удаление для выбранного документа инвентаризации?"
        : `Изменить пометку на удаление для ${ids.length} выбранных документов?`,
      confirmLabel: "Выполнить",
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await invApi({ operation: "batchAction", command: "toggleDeletionMark", documentIds: ids });
      for (const u of res.updated || []) {
        const it = listItems.find((x) => x.id === u.id);
        if (it) it.deletionMark = u.deletionMark;
      }
      renderListRows();
      if (res.errors?.length) {
        showListFeedback(res.errors.map((e) => e.message).join(" "), true);
      }
    } catch (err) {
      showListFeedback(err.message, true);
    }
  }

  function showListFeedback(text, isError = false) {
    listFeedback.textContent = text || "";
    listFeedback.hidden = !text;
    listFeedback.classList.toggle("is-error", isError);
  }

  async function loadList(append = false, tail = false) {
    if (append && (listLoadingMore || !listHasMore)) return;
    listPending?.abort();
    const ctrl = new AbortController();
    listPending = ctrl;
    if (append) listLoadingMore = true;
    else {
      listOffset = 0;
      showListFeedback("Загрузка списка инвентаризаций…", false);
    }
    if (!append) {
      listLoading = true;
      lastListLoadAt = Date.now();
    }
    try {
      const res = await invApi({
        operation: "list",
        ...listQuery,
        offset: append ? listOffset : 0,
        ...(tail ? { tail: true } : {}),
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (res.defaults) {
        listDefaults = res.defaults;
        populateFilterDropdowns(res.defaults);
      }
      const nextItems = res.items || [];
      if (append) {
        const seen = new Set(listItems.map((x) => x.id));
        for (const it of nextItems) {
          if (!seen.has(it.id)) listItems.push(it);
        }
      } else {
        listItems = nextItems;
      }
      listOffset = listItems.length;
      listHasMore = Boolean(res.hasMore);
      listLoaded = true;
      showListFeedback("", false);
      renderListRows();
    } catch (err) {
      if (ctrl.signal.aborted) return;
      showListFeedback(err.message || "Ошибка загрузки инвентаризаций.", true);
    } finally {
      listLoadingMore = false;
      if (!append) listLoading = false;
    }
  }

  const sentinelObserver = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && listHasMore && !listLoadingMore && !activeTabKey && sectionActive) {
      void loadList(true);
    }
  }, { root: listTableWrap, rootMargin: "120px" });
  sentinelObserver.observe(listSentinel);

  // Keyboard shortcuts in list view (unified UI Kit PC navigation)
  listView.tabIndex = -1;
  attachPcListKeyboardNav({
    isActive: () => sectionActive && !activeTabKey && listView.isConnected && !listView.hidden && !listView.closest("[hidden]"),
    moveSelection: (dir) => {
      if (dir === "down") moveListSelection(1);
      else if (dir === "up") moveListSelection(-1);
      else if (dir === "top" && listItems.length) {
        selectedListIds.clear();
        selectedListIds.add(listItems[0].id);
        lastSelectedListId = listItems[0].id;
        syncListSelectionUI();
        listTbody.querySelector(`tr[data-inv-id="${CSS.escape(listItems[0].id)}"]`)?.scrollIntoView({ block: "nearest" });
      } else if (dir === "end" && listItems.length) {
        const last = listItems[listItems.length - 1];
        selectedListIds.clear();
        selectedListIds.add(last.id);
        lastSelectedListId = last.id;
        syncListSelectionUI();
        listTbody.querySelector(`tr[data-inv-id="${CSS.escape(last.id)}"]`)?.scrollIntoView({ block: "nearest" });
      }
    },
    openSelected: () => {
      const id = lastSelectedListId || [...selectedListIds][0];
      if (!id) return false;
      void openTab(id);
      return true;
    },
    onDelete: () => {
      if (!selectedListIds.size) return false;
      void runListBatchDeleteMark([...selectedListIds]);
      return true;
    },
    onSelectAll: () => {
      if (!listItems.length) return false;
      selectedListIds.clear();
      for (const it of listItems) selectedListIds.add(it.id);
      lastSelectedListId = listItems[listItems.length - 1].id;
      syncListSelectionUI();
      return true;
    },
  });

  // ===================== DOCUMENT TAB EDITOR =====================
  function showList({ refresh = true } = {}) {
    activeTabKey = null;
    listView.hidden = false;
    docHost.hidden = true;
    for (const tab of openTabs.values()) tab.el.hidden = true;
    renderLocalTabStrip();
    notifyWorkspace();
    if (refresh && sectionActive) triggerInvListRefresh();
  }

  function showTab(key, { refresh = true } = {}) {
    const tab = openTabs.get(key);
    if (!tab) { showList({ refresh }); return; }
    activeTabKey = key;
    listView.hidden = true;
    docHost.hidden = false;
    for (const [k, t] of openTabs) t.el.hidden = k !== key;
    renderLocalTabStrip();
    notifyWorkspace();
    if (refresh) tab.reloadFromServer?.();
  }

  async function closeTab(key) {
    const tab = openTabs.get(key);
    if (!tab) return true;
    if (tab.isDirty()) {
      const ok = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: `В документе «${tab.getTitle()}» есть несохранённые изменения. Закрыть без сохранения?`,
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Остаться",
        danger: true,
      });
      if (!ok) return false;
    }
    tab.destroy();
    openTabs.delete(key);
    if (activeTabKey === key) {
      const remaining = [...openTabs.keys()];
      if (remaining.length) showTab(remaining[remaining.length - 1]);
      else showList();
    } else {
      renderLocalTabStrip();
      notifyWorkspace();
    }
    return true;
  }

  async function openTab(documentId) {
    if (documentId) {
      for (const tab of openTabs.values()) {
        if (tab.id === documentId) {
          showTab(tab.key);
          return tab;
        }
      }
    }
    const key = documentId ? `inv:${documentId}` : `inv:new:${++newTabSeq}`;
    const tab = createInventoryDocumentTab(key, documentId);
    openTabs.set(key, tab);
    docHost.append(tab.el);
    showTab(key, { refresh: false });
    await tab.load();
    return tab;
  }

  function createInventoryDocumentTab(key, initialDocId) {
    const root = node("div", undefined, "dg-doc-view dg-inv-doc");
    let docId = initialDocId || "";
    let docVersion = "";
    let doc = null;
    let dirty = false;
    let saving = false;
    let destroyed = false;
    let lockSession = null;
    let lockedByOther = false;
    let lockBannerEl = null;

    let rows = [];
    let rowUidSeq = 1;
    let activeFilter = "all";
    let localSearch = "";
    let rowSortKey = "";
    let rowSortDir = "asc";
    let batchMode = false;
    let batchBackup = null;
    let selectedRowUids = new Set();
    let lastSelectedRowUid = 0;

    // Fill condition state (Условия заполнения)
    const fillCond = {
      groups: [],     // { id, name }
      categories: [], // { id, name }
      brands: [],     // { id, name }
      products: [],   // { id, name }
      endOfDay: false,
    };

    // Autosave to 1C state (default 5 minutes, user-configurable)
    let autosaveCfg = loadAutosaveSettings();
    let autosaveTimer = null;
    let lastSavedTimeStr = "";

    // Barcode queue (rapid scans never dropped)
    const pendingBarcodes = [];
    let processingScan = false;
    let scanToastTimer = null;

    // Column preferences
    let colPrefs = loadRowColumnPrefs();

    const getTitle = () => {
      if (!doc) return docId ? "Загрузка инвентаризации…" : "Новая инвентаризация";
      if (!doc.number) return "Новая инвентаризация запасов";
      return `Инвентаризация № ${doc.number} от ${formatShortDate(doc.date)}`;
    };

    const getSubtitle = () => {
      if (!doc) return "Документ 1С";
      return `${doc.warehouse || "Склад не выбран"} · ${rows.length} поз.`;
    };

    const markDirty = (val = true) => {
      if (dirty === val) return;
      dirty = val;
      syncHeaderState();
      renderLocalTabStrip();
      notifyWorkspace();
    };

    // --- Top Toolbar ---
    const toolbar = node("div", undefined, "dg-toolbar dg-toolbar--doc");
    const backBtn = node("button", "← К списку", "dg-btn dg-btn--outline");
    backBtn.type = "button";
    backBtn.onclick = () => showList();

    const titleEl = node("h2", getTitle(), "dg-doc-title");
    const statusPill = node("span", "Загрузка…", "dg-pill");

    const relatedBtn = node("button", undefined, "dg-btn dg-btn--outline");
    relatedBtn.type = "button";
    relatedBtn.hidden = !docId;
    relatedBtn.append(svgIcon(ICONS.tree, "dg-icon"), node("span", "Связанные"));
    relatedBtn.onclick = () => {
      if (docId) void openInventoryRelatedDocsDialog(docId, getTitle());
    };

    const tbLeft = node("div", undefined, "dg-toolbar__group");
    tbLeft.append(backBtn, titleEl, statusPill, relatedBtn);

    // Autosave pill & settings dropdown
    const autosaveWrap = node("div", undefined, "dg-inv-autosave");
    const autosaveToggleBtn = node("button", undefined, "dg-btn dg-btn--outline dg-btn--sm dg-inv-autosave__btn");
    autosaveToggleBtn.type = "button";
    autosaveToggleBtn.title = "Настройка автосохранения документа в 1С";
    const autosavePop = node("div", undefined, "dg-dropdown__menu dg-inv-autosave__pop");
    autosavePop.hidden = true;

    const autosaveCheckLabel = node("label", undefined, "dg-inv-autosave__row");
    const autosaveCheck = node("input");
    autosaveCheck.type = "checkbox";
    autosaveCheck.checked = autosaveCfg.enabled;
    autosaveCheckLabel.append(autosaveCheck, node("span", "Автосохранять в 1С"));

    const autosaveMinLabel = node("label", undefined, "dg-inv-autosave__row");
    const autosaveMinInput = node("input", undefined, "dg-input dg-input--sm dg-inv-autosave__min");
    autosaveMinInput.type = "number";
    autosaveMinInput.min = "1";
    autosaveMinInput.max = "60";
    autosaveMinInput.value = String(autosaveCfg.minutes);
    autosaveMinLabel.append(node("span", "Каждые (мин):"), autosaveMinInput);

    const autosaveHint = node("div", "Сохраняет изменения напрямую в 1С, если в документе есть несохранённые правки.", "dg-inv-autosave__hint");
    autosavePop.append(autosaveCheckLabel, autosaveMinLabel, autosaveHint);

    const syncAutosaveUI = () => {
      autosaveToggleBtn.replaceChildren(
        svgIcon(ICONS.clock, "dg-icon"),
        node("span", autosaveCfg.enabled
          ? `Автосохр. ${autosaveCfg.minutes} мин${lastSavedTimeStr ? ` · ${lastSavedTimeStr}` : ""}`
          : "Автосохр. выкл."),
      );
      autosaveToggleBtn.classList.toggle("is-active", autosaveCfg.enabled);
    };

    const restartAutosaveTimer = () => {
      if (autosaveTimer) { clearInterval(autosaveTimer); autosaveTimer = null; }
      if (!autosaveCfg.enabled || destroyed) return;
      autosaveTimer = setInterval(() => {
        if (!destroyed && dirty && !saving && doc && doc.warehouseId && doc.organizationId) {
          void saveDocument({ closeAfter: false, isAuto: true });
        }
      }, autosaveCfg.minutes * 60 * 1000);
    };

    autosaveCheck.onchange = () => {
      autosaveCfg = { ...autosaveCfg, enabled: autosaveCheck.checked };
      saveAutosaveSettings(autosaveCfg);
      syncAutosaveUI();
      restartAutosaveTimer();
    };
    autosaveMinInput.onchange = () => {
      const m = Math.max(1, Math.min(60, Math.round(Number(autosaveMinInput.value) || 5)));
      autosaveMinInput.value = String(m);
      autosaveCfg = { ...autosaveCfg, minutes: m };
      saveAutosaveSettings(autosaveCfg);
      syncAutosaveUI();
      restartAutosaveTimer();
    };
    autosaveToggleBtn.onclick = (e) => {
      e.stopPropagation();
      autosavePop.hidden = !autosavePop.hidden;
    };
    autosaveWrap.append(autosaveToggleBtn, autosavePop);
    syncAutosaveUI();

    const saveCloseBtn = node("button", "Записать и закрыть", "dg-btn dg-btn--primary");
    saveCloseBtn.type = "button";
    saveCloseBtn.onclick = () => { void saveDocument({ closeAfter: true, isAuto: false }); };

    const saveBtn = node("button", "Записать", "dg-btn dg-btn--outline");
    saveBtn.type = "button";
    saveBtn.onclick = () => { void saveDocument({ closeAfter: false, isAuto: false }); };

    let deletionBusy = false;
    const toggleInventoryDeletionMark = async () => {
      if (!docId || !doc || deletionBusy || saving) return;
      const curDeleted = Boolean(doc.deletionMark);
      const docLabel = getTitle();
      const confirmed = await dgConfirmDialog({
        title: curDeleted ? "Снять пометку на удаление" : "Пометить на удаление",
        text: curDeleted
          ? `Снять пометку на удаление с документа «${docLabel}» в 1С?`
          : `Пометить документ «${docLabel}» на удаление в 1С?`,
        confirmLabel: curDeleted ? "Снять пометку" : "Пометить на удаление",
        cancelLabel: "Отмена",
        danger: !curDeleted,
      });
      if (!confirmed) return;

      deletionBusy = true;
      const overlay = showDocPostingOverlay(root, {
        title: curDeleted ? "Снятие пометки на удаление" : "Пометка на удаление",
        subtitle: "Выполнение операции в 1С…",
      });
      try {
        const res = await invApi({
          operation: "batchAction",
          command: "toggleDeletionMark",
          documentIds: [docId],
        });
        const errs = Array.isArray(res?.errors) ? res.errors : [];
        if (errs.length) {
          throw new Error(errs.map((e) => (typeof e === "string" ? e : (e?.message || "Ошибка в 1С."))).join("; "));
        }
        const updated = Array.isArray(res?.updated) ? res.updated[0] : null;
        doc.deletionMark = updated ? Boolean(updated.deletionMark) : !curDeleted;
        const listRow = listItems.find((x) => x.id === docId);
        if (listRow) listRow.deletionMark = Boolean(doc.deletionMark);
        if (doc.deletionMark) {
          dirty = false;
          overlay?.close();
          deletionBusy = false;
          void closeTab(key);
          return;
        }
        syncHeaderState();
        renderLocalTabStrip();
        notifyWorkspace();
        showToast("Пометка удаления снята в 1С.", "success");
      } catch (error) {
        showToast(error?.message || "Не удалось изменить пометку удаления.", "error", 7000);
      } finally {
        overlay?.close();
        deletionBusy = false;
      }
    };

    const docMoreBtn = createMoreMenuButton({
      title: "Ещё команды формы",
      onRefresh: async () => {
        if (!docId || saving || deletionBusy) return;
        if (dirty) {
          const ok = await dgConfirmDialog({
            title: "Обновить документ из 1С?",
            text: "Несохранённые изменения будут потеряны. Продолжить?",
            confirmLabel: "Обновить",
            cancelLabel: "Отмена",
          });
          if (!ok) return;
        }
        void load(true);
      },
      items: () => {
        if (!docId || !doc) return [];
        const authUser = window.aggregatorAuthState?.user;
        const canDeleteInv = !authUser || Boolean(authUser.isAdmin) || Boolean(!authUser.readOnly);
        if (!canDeleteInv) return [];
        return [createMoreMenuDeletionItem({
          deletionMark: Boolean(doc.deletionMark),
          disabled: deletionBusy || saving,
          onClick: () => void toggleInventoryDeletionMark(),
        })];
      },
    });
    docMoreBtn.hidden = !docId;

    const closeBtn = node("button", "×", "dg-btn dg-btn--ghost dg-btn--close");
    closeBtn.type = "button";
    closeBtn.title = "Закрыть вкладку";
    closeBtn.setAttribute("aria-label", "Закрыть вкладку");
    closeBtn.onclick = () => { void closeTab(key); };

    const tbRight = node("div", undefined, "dg-toolbar__group dg-toolbar__group--right");
    tbRight.append(autosaveWrap, saveCloseBtn, saveBtn, docMoreBtn, closeBtn);
    toolbar.append(tbLeft, tbRight);

    // Live toast / feedback banner (non-blocking red error toast for unknown barcode + scan info)
    const toastBar = node("div", "", "dg-inv-toast");
    toastBar.setAttribute("role", "status");
    toastBar.setAttribute("aria-live", "polite");
    toastBar.hidden = true;

    function showToast(text, tone = "info", durationMs = 4500) {
      clearTimeout(scanToastTimer);
      toastBar.textContent = text;
      toastBar.className = `dg-inv-toast is-${tone}`;
      toastBar.hidden = !text;
      if (text && durationMs > 0) {
        scanToastTimer = setTimeout(() => { toastBar.hidden = true; }, durationMs);
      }
    }

    // --- Header (Склад, Ячейка, Номер, Дата + "на время", Условия заполнения, Доп. реквизиты) ---
    const headerBox = node("div", undefined, "dg-doc-header dg-inv-header");
    const mainRow = node("div", undefined, "dg-inv-header__row");

    const whPicker = createRefPicker({
      field: "warehouseId",
      placeholder: "Выберите склад…",
      required: true,
      onSelect: (it) => {
        if (!doc) return;
        doc.warehouseId = it?.id || "";
        doc.warehouse = it?.name || "";
        markDirty(true);
        syncHeaderState();
      },
    });
    const cellPicker = createRefPicker({
      field: "cellId",
      placeholder: "Ячейка",
      warehouseIdGetter: () => doc?.warehouseId || "",
      onSelect: (it) => {
        if (!doc) return;
        doc.cellId = it?.id || "";
        doc.cell = it?.name || "";
        markDirty(true);
        syncHeaderState();
      },
    });
    const cellFieldWrap = node("label", undefined, "dg-field dg-inv-field--cell");
    cellFieldWrap.append(node("span", "Ячейка", "dg-field__label"), cellPicker.el);

    const numberInput = node("input", undefined, "dg-input dg-inv-number");
    numberInput.type = "text";
    numberInput.readOnly = true;
    numberInput.placeholder = "<Авто>";

    const dateInput = node("input", undefined, "dg-input dg-inv-date");
    dateInput.type = "datetime-local";
    dateInput.step = "1";
    dateInput.onchange = () => {
      if (!doc || !dateInput.value) return;
      doc.date = dateInput.value.length === 16 ? `${dateInput.value}:00` : dateInput.value.slice(0, 19);
      markDirty(true);
      syncHeaderState();
    };

    const timeLinkBtn = node("button", "на время", "dg-link-btn");
    timeLinkBtn.type = "button";
    timeLinkBtn.title = "Установить текущее время или конец дня (23:59:59)";
    timeLinkBtn.onclick = () => {
      if (!doc) return;
      const dayPart = (doc.date || localDate()).slice(0, 10);
      const isEnd = (doc.date || "").endsWith("23:59:59");
      doc.date = isEnd ? localDate() : `${dayPart}T23:59:59`;
      dateInput.value = doc.date.slice(0, 19);
      timeLinkBtn.textContent = isEnd ? "на время" : "на конец дня";
      markDirty(true);
    };

    const condLinkBtn = node("button", "Условия заполнения: по всей номенклатуре", "dg-link-btn dg-inv-cond-link");
    condLinkBtn.type = "button";
    condLinkBtn.onclick = () => openFillConditionsDialog();
    const condResetBtn = node("button", "×", "dg-inv-cond-reset");
    condResetBtn.type = "button";
    condResetBtn.title = "Сбросить условия заполнения";
    condResetBtn.hidden = true;
    condResetBtn.onclick = () => {
      fillCond.groups = [];
      fillCond.categories = [];
      fillCond.brands = [];
      fillCond.products = [];
      fillCond.endOfDay = false;
      syncFillCondLabel();
    };

    function syncFillCondLabel() {
      const parts = [];
      if (fillCond.groups.length) parts.push(`группы: ${fillCond.groups.map((x) => x.name).join(", ")}`);
      if (fillCond.categories.length) parts.push(`категории: ${fillCond.categories.map((x) => x.name).join(", ")}`);
      if (fillCond.brands.length) parts.push(`бренды: ${fillCond.brands.map((x) => x.name).join(", ")}`);
      if (fillCond.products.length) parts.push(`товары: ${fillCond.products.length} шт.`);
      if (fillCond.endOfDay) parts.push("на конец дня");
      condLinkBtn.textContent = parts.length
        ? `Условия заполнения: ${parts.join("; ")}`
        : "Условия заполнения: по всей номенклатуре";
      condResetBtn.hidden = parts.length === 0;
    }

    const mkField = (labelText, control, extraCls = "") => {
      const f = node("label", undefined, `dg-field ${extraCls}`.trim());
      f.append(node("span", labelText, "dg-field__label"), control);
      return f;
    };

    const dateWrap = node("div", undefined, "dg-inv-date-wrap");
    dateWrap.append(dateInput, timeLinkBtn);
    const condWrap = node("div", undefined, "dg-inv-cond-wrap");
    condWrap.append(condLinkBtn, condResetBtn);

    mainRow.append(
      mkField("Склад", whPicker.el, "dg-inv-field--wh"),
      cellFieldWrap,
      mkField("Номер", numberInput, "dg-inv-field--num"),
      mkField("от", dateWrap, "dg-inv-field--date"),
      condWrap,
    );

    // Collapsible Extra Requisites (Организация, Подписи и другие реквизиты, Автор)
    const extraDetails = node("details", undefined, "dg-doc-extra-details");
    const extraSummary = node("summary", "Доп. реквизиты и подписи", "dg-doc-extra-summary");
    const extraGrid = node("div", undefined, "dg-inv-extra-grid");

    const orgPicker = createRefPicker({
      field: "organizationId",
      placeholder: "Организация…",
      required: true,
      onSelect: (it) => {
        if (!doc) return;
        doc.organizationId = it?.id || "";
        doc.organization = it?.name || "";
        markDirty(true);
        syncHeaderState();
      },
    });
    const endDateInput = node("input", undefined, "dg-input");
    endDateInput.type = "datetime-local";
    endDateInput.onchange = () => {
      if (!doc) return;
      doc.endDate = endDateInput.value ? (endDateInput.value.length === 16 ? `${endDateInput.value}:00` : endDateInput.value) : "";
      markDirty(true);
    };
    const basisNumInput = node("input", undefined, "dg-input");
    basisNumInput.type = "text";
    basisNumInput.placeholder = "Номер приказа/основания";
    basisNumInput.oninput = () => { if (doc) { doc.basisNumber = basisNumInput.value; markDirty(true); } };

    const basisDateInput = node("input", undefined, "dg-input");
    basisDateInput.type = "date";
    basisDateInput.onchange = () => {
      if (!doc) return;
      doc.basisDate = basisDateInput.value ? `${basisDateInput.value}T00:00:00` : "";
      markDirty(true);
    };

    const commissionPicker = createRefPicker({
      field: "commissionId",
      placeholder: "Комиссия…",
      onSelect: (it) => {
        if (!doc) return;
        doc.commissionId = it?.id || "";
        doc.commission = it?.name || "";
        markDirty(true);
        syncHeaderState();
      },
    });
    const mol1Picker = createRefPicker({
      field: "signatureId",
      placeholder: "МОЛ (1)…",
      onSelect: (it) => { if (doc) { doc.signMol1Id = it?.id || ""; doc.signMol1 = it?.name || ""; markDirty(true); } },
    });
    const mol2Picker = createRefPicker({
      field: "signatureId",
      placeholder: "МОЛ (2)…",
      onSelect: (it) => { if (doc) { doc.signMol2Id = it?.id || ""; doc.signMol2 = it?.name || ""; markDirty(true); } },
    });
    const inspectorPicker = createRefPicker({
      field: "signatureId",
      placeholder: "Проверяющий…",
      onSelect: (it) => { if (doc) { doc.signInspectorId = it?.id || ""; doc.signInspector = it?.name || ""; markDirty(true); } },
    });
    const authorValue = node("span", "—", "dg-readonly-val");

    extraGrid.append(
      mkField("Организация", orgPicker.el),
      mkField("Дата окончания", endDateInput),
      mkField("Основание (№)", basisNumInput),
      mkField("Основание (дата)", basisDateInput),
      mkField("Комиссия", commissionPicker.el),
      mkField("МОЛ (1)", mol1Picker.el),
      mkField("МОЛ (2)", mol2Picker.el),
      mkField("Проверяющий", inspectorPicker.el),
      mkField("Автор", authorValue),
    );
    extraDetails.append(extraSummary, extraGrid);
    headerBox.append(mainRow, extraDetails);

    // --- Table Command Bar (all green-highlighted buttons + Filter funnel + local search) ---
    // 1. Добавить
    const addRowBtn = createTableActionButton({
      label: "Добавить",
      icon: ICONS.plus,
      variant: "primary",
      onClick: () => openAddProductDialog(),
    });

    // 2. Поиск по штрихкоду (F7)
    const barcodeBtn = createTableActionButton({
      icon: ICONS.barcode,
      variant: "outline",
      iconOnly: true,
      title: "Поиск по штрихкоду (F7). USB-сканер также работает автоматически.",
      ariaLabel: "Поиск по штрихкоду",
      onClick: () => openManualBarcodeDialog(),
    });

    // 3. Копировать / Вставить строки (unified shared clipboard buttons on left side)
    const clipCtrl = createClipboardButtons({
      copyTitle: "Копировать выделенные строки (Ctrl+Alt+C)",
      pasteTitle: "Вставить строки из буфера (Ctrl+Alt+V)",
      copyAriaLabel: "Копировать строки",
      pasteAriaLabel: "Вставить строки",
      onCopy: () => copySelectedRowsToClipboard(),
      onPaste: () => { void pasteRowsFromClipboard(); },
    });

    const syncClipboardBadge = () => {
      const clip = readSharedClipboard();
      const cnt = clip?.itemType === "goods" ? clip.items.length : 0;
      clipCtrl.setPasteState({ count: cnt, disabled: !cnt });
    };
    syncClipboardBadge();

    // 4. Заполнить ▾
    const fillDrop = node("div", undefined, "dg-dropdown");
    const fillBtn = createTableActionButton({
      label: "Заполнить",
      trailingIcon: ICONS.chevronDown,
      variant: "outline",
    });
    const fillMenu = node("div", undefined, "dg-dropdown__menu");
    fillMenu.hidden = true;

    const fillByCondItem = node("button", "Остатками по условию", "dg-ctx-menu__item");
    fillByCondItem.type = "button";
    fillByCondItem.onclick = () => { fillMenu.hidden = true; void runFillFromStock(); };

    const fillCustomItem = node("button", "Настроить условия заполнения…", "dg-ctx-menu__item");
    fillCustomItem.type = "button";
    fillCustomItem.onclick = () => { fillMenu.hidden = true; openFillConditionsDialog(); };

    fillMenu.append(fillByCondItem, fillCustomItem);
    fillBtn.onclick = (e) => {
      e.stopPropagation();
      filterMenu.hidden = true;
      autosavePop.hidden = true;
      fillMenu.hidden = !fillMenu.hidden;
    };
    fillDrop.append(fillBtn, fillMenu);

    // 5. Изменить (group row modification panel, 1-to-1 with 1C + extension)
    const editRowsBtn = createTableActionButton({
      label: "Изменить",
      icon: ICONS.pencil,
      variant: "outline",
      onClick: () => toggleBatchEditMode(!batchMode),
    });

    // 6. Фильтр-воронка ▽ ▾ (all 8 filters 1-to-1 with extension)
    const filterDrop = node("div", undefined, "dg-dropdown");
    const filterBtn = node("button", undefined, "dg-btn dg-btn--outline");
    filterBtn.type = "button";
    filterBtn.title = "Фильтр строк таблицы (как в расширении 1С)";
    const filterBtnBadge = node("span", "", "dg-inv-filter-count");
    filterBtnBadge.hidden = true;
    filterBtn.append(svgIcon(ICONS.filter, "dg-btn__icon"), filterBtnBadge, svgIcon(ICONS.chevronDown, "dg-icon dg-icon--xs"));
    const filterMenu = node("div", undefined, "dg-dropdown__menu dg-inv-filter-menu");
    filterMenu.hidden = true;

    const rebuildFilterMenu = () => {
      filterMenu.replaceChildren();
      for (const f of FILTER_DEFS) {
        const cnt = f.key === "all" ? rows.length : rows.reduce((acc, r) => acc + (f.match(r) ? 1 : 0), 0);
        const item = node("button", undefined, `dg-ctx-menu__item${activeFilter === f.key ? " is-active" : ""}`);
        item.type = "button";
        item.append(
          node("span", f.label, "dg-ctx-menu__label"),
          node("span", String(cnt), "dg-inv-filter-menu__cnt"),
        );
        item.onclick = () => {
          filterMenu.hidden = true;
          activeFilter = f.key;
          if (f.key === "soldOrActive" || f.key === "needsRefresh") {
            void refreshLiveMetrics(true);
          }
          syncFilterRibbon();
          renderRowsTable();
        };
        filterMenu.append(item);
      }
    };

    filterBtn.onclick = (e) => {
      e.stopPropagation();
      fillMenu.hidden = true;
      autosavePop.hidden = true;
      if (filterMenu.hidden) rebuildFilterMenu();
      filterMenu.hidden = !filterMenu.hidden;
    };
    filterDrop.append(filterBtn, filterMenu);

    // Refresh live metrics button (icon-only, placed right of table search)
    const refreshMetricsBtn = createMoreMenuButton({
      title: "Ещё команды таблицы",
      refreshLabel: "Обновить расчётные колонки",
      onRefresh: () => { void refreshLiveMetrics(false); },
    });

    // Local table search (debounced 120ms so fast typing / scanner bursts never freeze main thread)
    let tableSearchTimer = null;
    const tableSearchCtrl = createToolbarSearch({
      placeholder: "Поиск по товарам, артикулу, ШК…",
      ariaLabel: "Поиск по товарам в инвентаризации",
      className: "dg-inv-tbl-search",
      onInput: (val) => {
        clearTimeout(tableSearchTimer);
        const next = val.trim();
        tableSearchTimer = setTimeout(() => {
          if (localSearch === next) return;
          localSearch = next;
          renderRowsTable();
        }, 120);
      },
      onClear: () => {
        clearTimeout(tableSearchTimer);
        if (!localSearch) return;
        localSearch = "";
        renderRowsTable();
      },
    });
    const tableSearchInput = tableSearchCtrl.input;

    const tableMoreBtn = createMoreMenuButton({
      items: [{
        label: "Порядок и видимость колонок",
        icon: ICONS.columns,
        onClick: () => {
          const items = colPrefs.order.map((id) => DEFAULT_ROW_COLUMNS.find((c) => c.id === id)).filter(Boolean);
          openColumnOrderDialog({
            title: "Колонки таблицы «Запасы»",
            items,
            defaultItems: DEFAULT_ROW_COLUMNS,
            hiddenIds: colPrefs.hidden,
            onApply: (newOrder, newHidden) => {
              colPrefs = { order: newOrder.map((x) => x.id), hidden: newHidden };
              saveRowColumnPrefs(colPrefs);
              rebuildRowsGrid();
            },
          });
        },
      }],
    });

    const sectionTabs = createTableSectionTabs([
      { id: "goods", label: "Запасы (0)", icon: BOX_ICON_PATHS, active: true },
    ]);
    const goodsTabCtrl = sectionTabs.tabs.get("goods");

    const tblBar = createTableToolbar({
      className: "dg-inv-tblbar",
      left: [addRowBtn, barcodeBtn, clipCtrl.el, fillDrop, editRowsBtn, filterDrop],
      right: [tableSearchCtrl.el, refreshMetricsBtn, tableMoreBtn],
    }).el;

    // --- Group Row Modification Bar (shown when Изменить clicked, 1-to-1 with 1C) ---
    const batchBar = node("div", undefined, "dg-inv-batch-bar");
    batchBar.hidden = true;

    const markAllBtn = node("button", undefined, "dg-btn dg-btn--outline dg-btn--sm");
    markAllBtn.type = "button";
    markAllBtn.title = "Отметить все видимые строки";
    markAllBtn.append(svgIcon(ICONS.checkAll, "dg-icon"));
    markAllBtn.onclick = () => {
      for (const r of getFilteredRows()) r.marked = true;
      renderRowsTable();
    };

    const unmarkAllBtn = node("button", undefined, "dg-btn dg-btn--outline dg-btn--sm");
    unmarkAllBtn.type = "button";
    unmarkAllBtn.title = "Снять пометки со всех строк";
    unmarkAllBtn.append(svgIcon(ICONS.uncheckAll, "dg-icon"));
    unmarkAllBtn.onclick = () => {
      for (const r of rows) r.marked = false;
      renderRowsTable();
    };

    const batchActionSelect = node("select", undefined, "dg-select dg-inv-batch-select");
    batchActionSelect.append(
      new Option("Обновить только учётные данные", "updateAccountingCurrent"),
      new Option("Заполнить только учетные данные", "fillAccountingDocDate"),
      new Option("Заполнить фактические данные учетными", "fillFactFromAccounting"),
      new Option("Обнулить фактическое количество", "zeroFactQty"),
      new Option("Заполнить по виду цен", "fillByPriceType"),
    );

    const priceTypeSelect = node("select", undefined, "dg-select dg-inv-pricetype-select");
    priceTypeSelect.hidden = true;
    batchActionSelect.onchange = () => {
      priceTypeSelect.hidden = batchActionSelect.value !== "fillByPriceType";
    };

    const batchExecBtn = node("button", "Выполнить", "dg-btn dg-btn--primary dg-btn--sm");
    batchExecBtn.type = "button";
    batchExecBtn.onclick = () => { void executeBatchAction(); };

    const batchCancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline dg-btn--sm");
    batchCancelBtn.type = "button";
    batchCancelBtn.onclick = () => cancelBatchEditMode();

    const batchDoneBtn = node("button", "Готово", "dg-btn dg-btn--outline dg-btn--sm");
    batchDoneBtn.type = "button";
    batchDoneBtn.onclick = () => toggleBatchEditMode(false, false);

    batchBar.append(
      markAllBtn,
      unmarkAllBtn,
      node("span", "Действие:", "dg-inv-batch-lbl"),
      batchActionSelect,
      priceTypeSelect,
      batchExecBtn,
      batchDoneBtn,
      batchCancelBtn,
    );

    // --- Active Filter Ribbon (1C ДекорацияОтбор) ---
    const filterRibbon = node("div", undefined, "dg-inv-filter-ribbon");
    filterRibbon.hidden = true;
    const filterRibbonText = node("span", "", "dg-inv-filter-ribbon__text");
    const filterRibbonClear = node("button", "Сбросить отбор ×", "dg-link-btn");
    filterRibbonClear.type = "button";
    filterRibbonClear.onclick = () => {
      activeFilter = "all";
      syncFilterRibbon();
      renderRowsTable();
    };
    filterRibbon.append(filterRibbonText, filterRibbonClear);

    function syncFilterRibbon() {
      if (activeFilter === "all") {
        filterRibbon.hidden = true;
        filterBtn.classList.remove("is-active");
        filterBtnBadge.hidden = true;
        return;
      }
      const def = FILTER_DEFS.find((f) => f.key === activeFilter);
      const cnt = rows.reduce((acc, r) => acc + (rowMatchesFilter(r, activeFilter) ? 1 : 0), 0);
      filterRibbonText.textContent = `Отбор: ${def?.label || activeFilter} (${cnt})`;
      filterRibbon.hidden = false;
      filterBtn.classList.add("is-active");
      filterBtnBadge.textContent = String(cnt);
      filterBtnBadge.hidden = false;
    }

    // --- Data Grid Table Host (unified .dg-doc-section + .dg-tabs + .dg-panel-toolbar + .dg-scroll.dg-doc-scroll) ---
    const tableWrap = node("div", undefined, "dg-scroll dg-doc-scroll dg-inv-table-wrap");
    let rowsGrid = null;
    let visibleColDefs = [];

    // O(1) lookup indexes + Virtual Scroll state (renders only ~40-55 visible rows for 60 FPS on 3000+ rows)
    const VIRTUAL_THRESHOLD = 80;
    const VIRTUAL_ROW_H = 30;
    const VIRTUAL_OVERSCAN = 10;
    const rowByUid = new Map();
    const rowsByBarcode = new Map();
    const rowsByProductId = new Map();
    const renderedTrByUid = new Map();
    let cachedVisibleRows = [];
    let virtStart = -1;
    let virtEnd = -1;
    let virtScrollRaf = 0;
    const pendingMetricsUids = new Set();
    let pendingMetricsTimer = null;

    function indexRow(row) {
      rowByUid.set(row._uid, row);
      if (row.productId) {
        let arr = rowsByProductId.get(row.productId);
        if (!arr) {
          arr = [];
          rowsByProductId.set(row.productId, arr);
        }
        if (!arr.includes(row)) arr.push(row);
      }
      const addCode = (c) => {
        const norm = typeof c === "string" ? c.trim() : "";
        if (!norm) return;
        let set = rowsByBarcode.get(norm);
        if (!set) {
          set = new Set();
          rowsByBarcode.set(norm, set);
        }
        set.add(row);
      };
      if (row.barcode) addCode(row.barcode);
      if (Array.isArray(row.barcodes)) {
        for (const c of row.barcodes) addCode(c);
      }
    }

    function rebuildRowIndexes() {
      rowByUid.clear();
      rowsByBarcode.clear();
      rowsByProductId.clear();
      for (const r of rows) indexRow(r);
    }

    tableWrap.addEventListener("scroll", () => {
      if (cachedVisibleRows.length <= VIRTUAL_THRESHOLD || virtScrollRaf) return;
      virtScrollRaf = requestAnimationFrame(() => {
        virtScrollRaf = 0;
        renderVirtualWindow(false);
      });
    }, { passive: true });

    const COL_SPEC = {
      mark: { key: "mark", label: "", width: 34, align: "center" },
      line: { key: "line", label: "N", width: 46, align: "right", sortKey: "line" },
      name: { key: "name", label: "Номенклатура", minWidth: 260, sortKey: "name" },
      article: { key: "article", label: "Артикул", width: 130, sortKey: "article" },
      barcode: { key: "barcode", label: "Штрихкод", width: 132, sortKey: "barcode" },
      agreed: { key: "agreed", label: "Согласованность", width: 134, align: "center", sortKey: "agreed" },
      deviation: { key: "deviation", label: "Отклонение", width: 112, align: "right", sortKey: "deviation" },
      qty: { key: "qty", label: "Количество", width: 112, align: "right", sortKey: "qty" },
      activeOrdersQty: { key: "activeOrdersQty", label: "В активных заказах", width: 152, align: "right", sortKey: "activeOrdersQty" },
      expenseAfterQty: { key: "expenseAfterQty", label: "Расход после инв.", width: 144, align: "right", sortKey: "expenseAfterQty" },
      qtyAccounting: { key: "qtyAccounting", label: "Количество (учет)", width: 144, align: "right", sortKey: "qtyAccounting" },
      currentStock: { key: "currentStock", label: "Остаток сейчас", width: 130, align: "right", sortKey: "currentStock" },
      price: { key: "price", label: "Цена", width: 92, align: "right", sortKey: "price" },
      sum: { key: "sum", label: "Сумма", width: 100, align: "right", sortKey: "sum" },
      sumAccounting: { key: "sumAccounting", label: "Сумма (учет)", width: 122, align: "right", sortKey: "sumAccounting" },
    };

    const rowCtx = createContextMenu();
    document.body.append(rowCtx.el);

    function rebuildRowsGrid() {
      const activePrefs = isPcDesktopWorkspace()
        ? colPrefs
        : { order: DEFAULT_ROW_COLUMNS.map((c) => c.id), hidden: [] };
      const hiddenSet = new Set(activePrefs.hidden);
      visibleColDefs = [];
      if (batchMode) visibleColDefs.push(COL_SPEC.mark);
      for (const id of activePrefs.order) {
        if (!hiddenSet.has(id) && COL_SPEC[id]) visibleColDefs.push(COL_SPEC[id]);
      }
      rowsGrid = createDataGridTable("inventory-rows-v2", visibleColDefs, "dg-table--editor dg-inv-table", {
        sortKey: rowSortKey,
        sortDirection: rowSortDir,
        onSort: (k, dir) => {
          rowSortKey = k;
          rowSortDir = dir;
          renderRowsTable();
        },
      });
      attachRowsTbodyDelegation(rowsGrid.tbody);
      tableWrap.replaceChildren(rowsGrid.tableEl);
      renderRowsTable();
    }

    // --- Footer (Комментарий + green-highlighted 3-block summary) ---
    const footer = node("div", undefined, "dg-doc-footer dg-inv-footer");
    const commentInput = node("textarea", undefined, "dg-textarea dg-inv-comment");
    commentInput.rows = 2;
    commentInput.placeholder = "Комментарий";
    commentInput.oninput = () => {
      if (!doc) return;
      doc.comment = commentInput.value;
      markDirty(true);
    };

    const totalsWrap = node("div", undefined, "dg-inv-totals");
    const mkTotalItem = (label, extraCls = "") => {
      const row = node("div", undefined, `dg-inv-totals__row ${extraCls}`.trim());
      const val = node("span", "0,000", "dg-inv-totals__val dg-num");
      row.append(node("span", label, "dg-inv-totals__lbl"), val);
      return { row, val };
    };
    const totSurplus = mkTotalItem("Излишки", "is-surplus");
    const totShortage = mkTotalItem("Недостачи", "is-shortage");
    const totQtyAcc = mkTotalItem("Количество (учет)");
    const totQty = mkTotalItem("Количество");
    const totSumAcc = mkTotalItem("Сумма (учет)");
    const totSum = mkTotalItem("Сумма");

    const grpDev = node("div", undefined, "dg-inv-totals__group");
    grpDev.append(totSurplus.row, totShortage.row);
    const grpQty = node("div", undefined, "dg-inv-totals__group");
    grpQty.append(totQtyAcc.row, totQty.row);
    const grpSum = node("div", undefined, "dg-inv-totals__group");
    grpSum.append(totSumAcc.row, totSum.row);
    totalsWrap.append(grpDev, grpQty, grpSum);

    footer.append(commentInput, totalsWrap);

    const docSection = node("div", undefined, "dg-doc-section");
    docSection.append(sectionTabs.el, tblBar, batchBar, filterRibbon, tableWrap);

    root.append(toolbar, toastBar, headerBox, docSection, footer);

    // Render empty table header immediately so grid chrome is visible even while loading
    rebuildRowsGrid();

    // --- Helper Calculations & DOM Patching ---
    function recalcTotals() {
      let sumSurplus = 0;
      let sumShortage = 0;
      let sumQtyAcc = 0;
      let sumQty = 0;
      let sumSumAcc = 0;
      let sumSum = 0;
      for (const r of rows) {
        const d = computeRowDerived(r);
        sumSurplus += d.surplus;
        sumShortage += d.shortage;
        sumQtyAcc += Number(r.qtyAccounting) || 0;
        sumQty += Number(r.qty) || 0;
        sumSumAcc += Number(r.sumAccounting) || 0;
        sumSum += Number(r.sum) || 0;
      }
      totSurplus.val.textContent = fmtQty3(sumSurplus);
      totShortage.val.textContent = fmtQty3(sumShortage);
      totQtyAcc.val.textContent = fmtQty3(sumQtyAcc);
      totQty.val.textContent = fmtQty3(sumQty);
      totSumAcc.val.textContent = money.format(amount(sumSumAcc));
      totSum.val.textContent = money.format(amount(sumSum));
      goodsTabCtrl.setLabel(`Запасы (${rows.length})`);
      goodsTabCtrl.setSum(sumSumAcc > 0 ? `${money.format(amount(sumSumAcc))} ₽` : "");
    }

    function getFilteredRows() {
      let list = rows.filter((r) => rowMatchesFilter(r, activeFilter) && rowMatchesSearch(r, localSearch));
      if (rowSortKey) {
        list = [...list].sort((a, b) => {
          const val = (r) => {
            if (rowSortKey === "line") return r._lineNum;
            if (rowSortKey === "deviation") return computeRowDerived(r).deviation;
            if (rowSortKey === "agreed") return r.agreed ? 1 : 0;
            return r[rowSortKey];
          };
          return compareGridValues(val(a), val(b), rowSortDir);
        });
      }
      return list;
    }

    function assignLineNumbers() {
      for (let i = 0; i < rows.length; i++) rows[i]._lineNum = i + 1;
    }

    function buildRowTr(row) {
      const tr = document.createElement("tr");
      tr.dataset.rowUid = String(row._uid);
      if (selectedRowUids.has(row._uid)) tr.classList.add("is-selected");
      const d = computeRowDerived(row);

      for (const col of visibleColDefs) {
        const td = document.createElement("td");
        td.dataset.col = col.key;
        if (col.align === "right") td.classList.add("dg-align-right");
        if (col.align === "center") td.classList.add("dg-align-center");

        if (col.key === "mark") {
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "dg-inv-mark-cb";
          cb.checked = Boolean(row.marked);
          td.append(cb);
        } else if (col.key === "line") {
          td.classList.add("dg-num", "dg-muted");
          td.textContent = String(row._lineNum);
        } else if (col.key === "name") {
          const wrap = node("div", undefined, "dg-inv-name-cell");
          const nm = node("span", row.name || "—", "dg-inv-name-cell__text");
          nm.title = row.name || "";
          wrap.append(nm);
          if (row.productId) {
            // Lightweight button with 0 per-row listeners (delegated click on tbody opens product card on demand)
            const cardBtn = document.createElement("button");
            cardBtn.type = "button";
            cardBtn.dataset.openCard = "1";
            cardBtn.className = "dg-ed-open-card dg-inv-card-link";
            cardBtn.title = "Открыть карточку товара";
            cardBtn.setAttribute("aria-label", `Открыть карточку товара ${row.name || ""}`);
            cardBtn.append(svgIcon(ICONS.externalLink, "dg-icon dg-icon--xs"));
            wrap.append(cardBtn);
          }
          td.append(wrap);
        } else if (col.key === "article") {
          if (row.article) {
            const sp = node("span", row.article, "dg-copy-article");
            sp.title = "Клик — скопировать артикул";
            td.append(sp);
          }
        } else if (col.key === "barcode") {
          td.classList.add("dg-num");
          if (row.barcode) {
            const sp = node("span", row.barcode, "dg-copy-article");
            sp.title = "Клик — скопировать штрихкод";
            td.append(sp);
          }
        } else if (col.key === "agreed") {
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "dg-inv-agreed-cb";
          cb.checked = Boolean(row.agreed);
          cb.disabled = lockedByOther;
          cb.title = "Согласованность";
          td.append(cb);
        } else if (col.key === "deviation") {
          td.classList.add("dg-num");
          td.textContent = fmtQty3(d.deviation, true);
          if (d.deviation > 0) td.classList.add("dg-inv-dev-pos");
          else if (d.deviation < 0) td.classList.add("dg-inv-dev-neg");
        } else if (col.key === "qty") {
          td.classList.add("dg-num", "dg-editable");
          if (round3(row.qty) === 0) {
            td.textContent = "Отсутствует";
            td.classList.add("dg-inv-qty-zero");
          } else {
            td.textContent = fmtQty3(row.qty);
          }
          if (d.surplusMatch) td.classList.add("dg-inv-cell-surplus");
          else if (d.shortageMatch) td.classList.add("dg-inv-cell-shortage");
        } else if (col.key === "activeOrdersQty") {
          td.classList.add("dg-num");
          td.textContent = fmtQtyCompact(row.activeOrdersQty);
          if (round3(row.activeOrdersQty) > 0) td.classList.add("dg-inv-has-active");
        } else if (col.key === "expenseAfterQty") {
          td.classList.add("dg-num");
          td.textContent = fmtQtyCompact(row.expenseAfterQty);
          if (round3(row.expenseAfterQty) > 0) td.classList.add("dg-inv-has-expense");
        } else if (col.key === "qtyAccounting") {
          td.classList.add("dg-num", "dg-muted");
          td.textContent = fmtQty3(row.qtyAccounting);
        } else if (col.key === "currentStock") {
          td.classList.add("dg-num");
          // Exact 1C extension rule: СкрытьНулевоеКоличество + pink highlight when needsRefresh
          td.textContent = fmtQty3(row.currentStock, true);
          if (d.needsRefresh) td.classList.add("dg-inv-cell-stale");
        } else if (col.key === "price") {
          td.classList.add("dg-num", "dg-editable");
          td.textContent = row.price ? money.format(row.price) : "";
        } else if (col.key === "sum") {
          td.classList.add("dg-num", "dg-editable");
          td.textContent = row.sum ? money.format(row.sum) : "";
        } else if (col.key === "sumAccounting") {
          td.classList.add("dg-num", "dg-muted");
          td.textContent = row.sumAccounting ? money.format(row.sumAccounting) : "";
        }
        tr.append(td);
      }
      return tr;
    }

    function renderVirtualWindow(force = false) {
      if (!rowsGrid) return;
      const total = cachedVisibleRows.length;
      if (!total) {
        renderedTrByUid.clear();
        virtStart = 0;
        virtEnd = 0;
        rowsGrid.tbody.replaceChildren();
        syncTableEmptyState(rowsGrid.tableEl, {
          visible: true,
          text: rows.length
            ? "Нет строк, соответствующих текущему фильтру или поиску."
            : "Таблица пуста. Нажмите «Заполнить», «Добавить» или отсканируйте штрихкод.",
        });
        return;
      }
      syncTableEmptyState(rowsGrid.tableEl, false);

      const useVirt = total > VIRTUAL_THRESHOLD;
      let start = 0;
      let end = total;
      if (useVirt) {
        const scrollTop = tableWrap.scrollTop || 0;
        const viewH = tableWrap.clientHeight || 560;
        start = Math.max(0, Math.floor(scrollTop / VIRTUAL_ROW_H) - VIRTUAL_OVERSCAN);
        end = Math.min(total, Math.ceil((scrollTop + viewH) / VIRTUAL_ROW_H) + VIRTUAL_OVERSCAN);
      }

      if (!force && start === virtStart && end === virtEnd && renderedTrByUid.size > 0) {
        return;
      }
      virtStart = start;
      virtEnd = end;
      renderedTrByUid.clear();

      const frag = document.createDocumentFragment();
      if (useVirt && start > 0) {
        const topSp = document.createElement("tr");
        topSp.className = "dg-virt-spacer";
        topSp.setAttribute("aria-hidden", "true");
        const td = document.createElement("td");
        td.colSpan = visibleColDefs.length || 1;
        td.style.height = `${start * VIRTUAL_ROW_H}px`;
        topSp.append(td);
        frag.append(topSp);
      }

      for (let i = start; i < end; i++) {
        const r = cachedVisibleRows[i];
        const tr = buildRowTr(r);
        renderedTrByUid.set(r._uid, tr);
        frag.append(tr);
      }

      if (useVirt && end < total) {
        const botSp = document.createElement("tr");
        botSp.className = "dg-virt-spacer";
        botSp.setAttribute("aria-hidden", "true");
        const td = document.createElement("td");
        td.colSpan = visibleColDefs.length || 1;
        td.style.height = `${(total - end) * VIRTUAL_ROW_H}px`;
        botSp.append(td);
        frag.append(botSp);
      }

      rowsGrid.tbody.replaceChildren(frag);
    }

    function scrollToRowUid(uid, { flash = false } = {}) {
      if (!rowsGrid) return null;
      const idx = cachedVisibleRows.findIndex((r) => r._uid === uid);
      if (idx < 0) return null;
      if (cachedVisibleRows.length > VIRTUAL_THRESHOLD && (idx < virtStart || idx >= virtEnd)) {
        const viewH = tableWrap.clientHeight || 520;
        tableWrap.scrollTop = Math.max(0, idx * VIRTUAL_ROW_H - Math.floor(viewH / 2) + VIRTUAL_ROW_H);
        renderVirtualWindow(true);
      }
      const tr = renderedTrByUid.get(uid) || rowsGrid.tbody.querySelector(`tr[data-row-uid="${uid}"]`);
      if (tr) {
        tr.scrollIntoView({ block: "nearest" });
        if (flash) {
          tr.classList.add("dg-inv-scan-flash");
          setTimeout(() => tr.classList.remove("dg-inv-scan-flash"), 900);
        }
      }
      return tr;
    }

    function patchSingleRowDom(row) {
      if (!rowsGrid) return false;
      const stillVisible = rowMatchesFilter(row, activeFilter) && rowMatchesSearch(row, localSearch);
      const oldTr = renderedTrByUid.get(row._uid);
      if (!stillVisible) {
        const idx = cachedVisibleRows.indexOf(row);
        if (idx >= 0) cachedVisibleRows.splice(idx, 1);
        if (oldTr) {
          renderedTrByUid.delete(row._uid);
          if (cachedVisibleRows.length <= VIRTUAL_THRESHOLD) oldTr.remove();
          else renderVirtualWindow(true);
        }
        syncFilterRibbon();
        recalcTotals();
        return false;
      }
      if (oldTr && oldTr.isConnected) {
        const nextTr = buildRowTr(row);
        oldTr.replaceWith(nextTr);
        renderedTrByUid.set(row._uid, nextTr);
        recalcTotals();
        syncFilterRibbon();
        return true;
      }
      // Row is visible in filter but currently outside virtual scroll viewport: no DOM rebuild needed
      if (cachedVisibleRows.includes(row)) {
        recalcTotals();
        syncFilterRibbon();
        return true;
      }
      return false;
    }

    function renderRowsTable() {
      if (!rowsGrid) return;
      assignLineNumbers();
      rebuildRowIndexes();
      cachedVisibleRows = getFilteredRows();
      renderVirtualWindow(true);
      recalcTotals();
      syncFilterRibbon();
    }

    function syncRowSelectionDOM() {
      if (!rowsGrid) return;
      for (const [uid, tr] of renderedTrByUid) {
        tr.classList.toggle("is-selected", selectedRowUids.has(uid));
      }
    }

    // Click-to-edit inline numeric cell (1C standard, 0 idle inputs!)
    function openCellEditor(td, row, field) {
      if (td.querySelector("input")) return;
      // Preserve next visible row UID before edit (1C extension АС_ЗапасыКоличествоПриИзмененииПеред!)
      const visibleBefore = getFilteredRows();
      const idxBefore = visibleBefore.findIndex((r) => r._uid === row._uid);
      const nextFallbackUid = idxBefore >= 0
        ? (visibleBefore[idxBefore + 1]?._uid ?? visibleBefore[idxBefore - 1]?._uid ?? 0)
        : 0;

      const inp = document.createElement("input");
      inp.type = "text";
      inp.inputMode = "decimal";
      inp.className = "dg-cell-input dg-num";
      inp.value = row[field] ? String(row[field]) : "0";
      td.replaceChildren(inp);
      inp.focus();
      inp.select();

      let committed = false;
      const commit = (cancel = false, moveDir = 0) => {
        if (committed) return;
        committed = true;
        if (!cancel) {
          const parsed = Number(String(inp.value).replace(/\s+/g, "").replace(",", "."));
          if (Number.isFinite(parsed) && parsed >= 0) {
            if (field === "qty") {
              row.qty = round3(parsed);
              row.sum = amount(row.qty * (Number(row.price) || 0));
            } else if (field === "price") {
              row.price = amount(parsed);
              row.sum = amount((Number(row.qty) || 0) * row.price);
            } else if (field === "sum") {
              row.sum = amount(parsed);
              if (row.qty > 0) row.price = amount(row.sum / row.qty);
            }
            markDirty(true);
          }
        }
        const stillInDom = patchSingleRowDom(row);
        if (!stillInDom && nextFallbackUid) {
          // Exact 1C extension cursor preservation when edited row drops out of active filter!
          selectedRowUids.clear();
          selectedRowUids.add(nextFallbackUid);
          lastSelectedRowUid = nextFallbackUid;
          syncRowSelectionDOM();
          scrollToRowUid(nextFallbackUid);
        } else if (moveDir !== 0) {
          const vis = cachedVisibleRows;
          const curIdx = vis.findIndex((r) => r._uid === row._uid);
          const target = vis[curIdx + moveDir];
          if (target) {
            selectedRowUids.clear();
            selectedRowUids.add(target._uid);
            lastSelectedRowUid = target._uid;
            syncRowSelectionDOM();
            const targetTr = scrollToRowUid(target._uid);
            const nextTd = targetTr?.querySelector(`td[data-col="${field}"]`);
            if (nextTd) openCellEditor(nextTd, target, field);
          }
        }
      };

      inp.onkeydown = (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(false, e.shiftKey ? -1 : 1); }
        else if (e.key === "Escape") { e.preventDefault(); commit(true, 0); }
        else if (e.key === "Tab") { e.preventDefault(); commit(false, 0); }
      };
      inp.onblur = () => commit(false, 0);
    }

    function openProductCardForRow(row) {
      if (!row?.productId) return;
      const btn = productCardButton(
        { id: row.productId, name: row.name || "", article: row.article || "" },
        catalogueUrl({ id: row.productId }),
      );
      btn.click();
    }

    function attachRowsTbodyDelegation(tbody) {
      tbody.addEventListener("change", (e) => {
        const tr = e.target.closest("tr[data-row-uid]");
        if (!tr) return;
        const row = rowByUid.get(Number(tr.dataset.rowUid));
        if (!row) return;
        if (e.target.classList.contains("dg-inv-agreed-cb")) {
          if (lockedByOther) {
            e.target.checked = Boolean(row.agreed);
            return;
          }
          const idxBefore = cachedVisibleRows.indexOf(row);
          const nextUid = idxBefore >= 0 ? (cachedVisibleRows[idxBefore + 1]?._uid ?? cachedVisibleRows[idxBefore - 1]?._uid ?? 0) : 0;
          row.agreed = e.target.checked;
          markDirty(true);
          const kept = patchSingleRowDom(row);
          if (!kept && nextUid) {
            selectedRowUids.clear();
            selectedRowUids.add(nextUid);
            lastSelectedRowUid = nextUid;
            syncRowSelectionDOM();
          }
        } else if (e.target.classList.contains("dg-inv-mark-cb")) {
          row.marked = e.target.checked;
        }
      });

      tbody.addEventListener("click", (e) => {
        const cardBtn = e.target.closest("button[data-open-card]");
        if (cardBtn) {
          const tr = cardBtn.closest("tr[data-row-uid]");
          const row = tr ? rowByUid.get(Number(tr.dataset.rowUid)) : null;
          if (row) openProductCardForRow(row);
          return;
        }
        if (e.target.closest("input, button, a")) return;
        const tr = e.target.closest("tr[data-row-uid]");
        if (!tr) return;
        const uid = Number(tr.dataset.rowUid);
        const row = rowByUid.get(uid);
        if (!row) return;

        // Selection
        const vis = cachedVisibleRows;
        const res = applyPcRowSelectionClick(e, {
          key: uid,
          orderedKeys: vis.map((r) => r._uid),
          selectedSet: selectedRowUids,
          anchorKey: lastSelectedRowUid,
        });
        if (res.textSelected) return;
        lastSelectedRowUid = res.anchorKey;
        syncRowSelectionDOM();

        const td = e.target.closest("td[data-col]");
        if (!td) return;
        const col = td.dataset.col;
        if ((col === "article" || col === "barcode") && td.textContent.trim()) {
          void copyText(td.textContent.trim()).then((ok) => {
            if (ok) showToast(`Скопировано: ${td.textContent.trim()}`, "info", 1800);
          });
        }
      });

      tbody.addEventListener("dblclick", (e) => {
        if (lockedByOther) return;
        if (e.target.closest("input, button, a")) return;
        const tr = e.target.closest("tr[data-row-uid]");
        const td = e.target.closest("td[data-col]");
        if (!tr || !td) return;
        const row = rowByUid.get(Number(tr.dataset.rowUid));
        if (!row) return;
        const col = td.dataset.col;
        if (col === "qty" || col === "price" || col === "sum") {
          window.getSelection?.()?.removeAllRanges?.();
          openCellEditor(td, row, col);
        }
      });

      tbody.addEventListener("contextmenu", (e) => {
        const tr = e.target.closest("tr[data-row-uid]");
        if (!tr) return;
        e.preventDefault();
        const uid = Number(tr.dataset.rowUid);
        if (!selectedRowUids.has(uid)) {
          selectedRowUids.clear();
          selectedRowUids.add(uid);
          lastSelectedRowUid = uid;
          syncRowSelectionDOM();
        }
        const row = rowByUid.get(uid);
        const selCount = selectedRowUids.size;
        rowCtx.open(e, [
          {
            label: "Карточка товара",
            icon: ICONS.externalLink,
            disabled: selCount !== 1 || !row?.productId,
            run: () => openProductCardForRow(row),
          },
          {
            label: "Переименовать товар",
            icon: ICONS.pencil,
            kbd: "F2",
            disabled: selCount !== 1 || !row?.productId || !canQuickEditNomenclature(),
            run: () => {
              if (!row?.productId) return;
              openQuickEditProductDialog(
                { id: row.productId, name: row.name || "", article: row.article || "" },
                {
                  onUpdated(updated) {
                    if (!updated) return;
                    for (const r of rows) {
                      if (r.productId === row.productId) {
                        if (updated.name) r.name = updated.name;
                        if (updated.article !== undefined) r.article = updated.article;
                      }
                    }
                    renderRowsTable();
                  },
                },
              );
            },
          },
          { divider: true },
          { label: "Скопировать строки", icon: ICONS.copy, kbd: "F9", run: () => copySelectedRowsToClipboard() },
          { label: "Переместить вверх", icon: ICONS.arrowUp, kbd: "Ctrl+Shift+↑", run: () => moveSelectedRows(-1) },
          { label: "Переместить вниз", icon: ICONS.arrowDown, kbd: "Ctrl+Shift+↓", run: () => moveSelectedRows(1) },
          { divider: true },
          { label: `Удалить (${selCount})`, icon: ICONS.trash, kbd: "Del", danger: true, run: () => deleteSelectedRows() },
        ]);
      });
    }

    function moveSelectedRows(delta) {
      if (!selectedRowUids.size) return;
      if (delta < 0) {
        for (let i = 1; i < rows.length; i++) {
          if (selectedRowUids.has(rows[i]._uid) && !selectedRowUids.has(rows[i - 1]._uid)) {
            [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]];
          }
        }
      } else {
        for (let i = rows.length - 2; i >= 0; i--) {
          if (selectedRowUids.has(rows[i]._uid) && !selectedRowUids.has(rows[i + 1]._uid)) {
            [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]];
          }
        }
      }
      markDirty(true);
      renderRowsTable();
    }

    function deleteSelectedRows() {
      if (lockedByOther || !selectedRowUids.size) return;
      rows = rows.filter((r) => !selectedRowUids.has(r._uid));
      selectedRowUids.clear();
      lastSelectedRowUid = 0;
      markDirty(true);
      renderRowsTable();
    }

    function copySelectedRowsToClipboard() {
      const sel = rows.filter((r) => selectedRowUids.has(r._uid));
      const source = sel.length ? sel : rows;
      if (!source.length) return;
      writeSharedClipboard({
        version: 1,
        itemType: "goods",
        source: "inventory",
        items: source.map((r) => ({
          productId: r.productId,
          name: r.name,
          article: r.article,
          quantity: r.qty || 1,
          price: r.price || 0,
        })),
      });
      showToast(`Скопировано строк: ${source.length}`, "info", 2200);
    }

    async function pasteRowsFromClipboard() {
      if (lockedByOther) return;
      const clip = readSharedClipboard();
      if (!clip || clip.itemType !== "goods" || !clip.items?.length) return;
      const addedIndices = [];
      for (const it of clip.items) {
        if (!it.productId) continue;
        const qty = round3(Number(it.quantity) || 1);
        const price = amount(Number(it.price) || 0);
        const existing = rows.find((r) => r.productId === it.productId && !r.characteristicId && !r.batchId);
        if (existing) {
          existing.qty = round3(existing.qty + qty);
          existing.sum = amount(existing.qty * existing.price);
        } else {
          rows.push({
            _uid: rowUidSeq++,
            productId: it.productId,
            name: it.name || "",
            article: it.article || "",
            barcode: "",
            barcodes: [],
            unitId: "",
            unitName: "",
            characteristicId: "",
            batchId: "",
            series: "",
            linkKey: 0,
            cellId: "",
            agreed: false,
            qty,
            qtyAccounting: 0,
            activeOrdersQty: 0,
            expenseAfterQty: 0,
            soldOrActive: false,
            currentStock: 0,
            needsRefresh: false,
            price,
            sum: amount(qty * price),
            sumAccounting: 0,
            marked: false,
          });
          addedIndices.push(rows.length - 1);
        }
      }
      markDirty(true);
      renderRowsTable();
      showToast(`Вставлено позиций: ${clip.items.length}`, "success", 2500);
      if (addedIndices.length) void refreshLiveMetrics(true);
    }

    // --- Group Row Modification Mode (Изменить — 1-to-1 with 1C + extension) ---
    function toggleBatchEditMode(enable, saveSnapshot = true) {
      if (enable === batchMode) return;
      batchMode = enable;
      batchBar.hidden = !batchMode;
      editRowsBtn.classList.toggle("is-active", batchMode);
      if (batchMode) {
        if (saveSnapshot) batchBackup = rows.map((r) => ({ ...r, barcodes: [...(r.barcodes || [])] }));
        // Exact 1C behavior (ЗапасыИзменитьСтроки): mark only currently visible (filtered) rows!
        const visSet = new Set(getFilteredRows().map((r) => r._uid));
        for (const r of rows) r.marked = visSet.has(r._uid);
        // Populate price types dropdown
        priceTypeSelect.replaceChildren();
        for (const pt of doc?.priceTypes || []) priceTypeSelect.append(new Option(pt.name, pt.id));
        priceTypeSelect.hidden = batchActionSelect.value !== "fillByPriceType";
      } else {
        batchBackup = null;
        for (const r of rows) r.marked = false;
      }
      rebuildRowsGrid();
    }

    function cancelBatchEditMode() {
      if (batchBackup) {
        rows = batchBackup;
        batchBackup = null;
      }
      toggleBatchEditMode(false, false);
    }

    async function executeBatchAction() {
      const action = batchActionSelect.value;
      const markedRows = rows.filter((r) => r.marked);
      if (!markedRows.length) {
        showToast("Не отмечены строки для группового изменения.", "error", 3500);
        return;
      }

      if (action === "fillFactFromAccounting") {
        // Exact 1C base КомандаЗаполнитьФактическиеДанныеУчетнымиФрагмент
        for (const r of markedRows) {
          r.qty = Math.max(0, round3(r.qtyAccounting));
          r.sum = amount(r.sumAccounting);
        }
        markDirty(true);
        renderRowsTable();
        showToast(`Фактические данные заполнены учётными (${markedRows.length} стр.)`, "success");
        return;
      }

      if (action === "zeroFactQty") {
        // Exact 1C base КомандаОбнулитьКоличествоИСуммуФрагмент
        for (const r of markedRows) {
          r.qty = 0;
          r.sum = 0;
        }
        markDirty(true);
        renderRowsTable();
        showToast(`Фактическое количество обнулено (${markedRows.length} стр.)`, "info");
        return;
      }

      if (action === "fillByPriceType") {
        const priceTypeId = priceTypeSelect.value;
        if (!priceTypeId) {
          showToast("Выберите вид цен.", "error", 3000);
          return;
        }
        batchExecBtn.disabled = true;
        try {
          const uniqueIds = [...new Set(markedRows.map((r) => r.productId).filter(Boolean))];
          const res = await invApi({
            operation: "pricesByType",
            priceTypeId,
            date: doc.date || localDate(),
            productIds: uniqueIds,
          });
          const map = new Map((res.items || []).map((x) => [x.productId, x.price]));
          for (const r of markedRows) {
            const p = map.get(r.productId);
            if (p !== undefined) {
              r.price = amount(p);
              r.sum = amount(round3(r.qty) * r.price);
            }
          }
          markDirty(true);
          renderRowsTable();
          showToast(`Цены заполнены (${markedRows.length} стр.)`, "success");
        } catch (err) {
          showToast(err.message, "error", 4500);
        } finally {
          batchExecBtn.disabled = false;
        }
        return;
      }

      if (action === "updateAccountingCurrent" || action === "fillAccountingDocDate") {
        if (!doc?.warehouseId || !doc?.organizationId) {
          showToast("Укажите склад и организацию в шапке документа.", "error", 4000);
          return;
        }
        batchExecBtn.disabled = true;
        try {
          const mode = action === "updateAccountingCurrent" ? "current" : "docDate";
          const res = await invApi({
            operation: "updateAccounting",
            mode,
            warehouseId: doc.warehouseId,
            organizationId: doc.organizationId,
            cellId: doc.cellId || "",
            date: doc.date || localDate(),
            rows: markedRows.map((r) => ({
              productId: r.productId,
              characteristicId: r.characteristicId || "",
              batchId: r.batchId || "",
              unitId: r.unitId || "",
            })),
          });
          const byIdx = new Map((res.items || []).map((it) => [it.index, it]));
          const toDelete = new Set();

          for (let i = 0; i < markedRows.length; i++) {
            const r = markedRows[i];
            const upd = byIdx.get(i);
            if (!upd) continue;
            const oldQtyAcc = round3(r.qtyAccounting);
            const newQtyAcc = round3(upd.qtyAccounting);
            const newSumAcc = amount(upd.sumAccounting);

            if (mode === "current" && oldQtyAcc !== 0 && newQtyAcc === 0) {
              // Exact 1C extension logic: АС_ОбновитьТолькоУчетныеДанныеНаСервере ->
              // АС_ДобавитьЕдиницуТовараБезУчета + удалить старую строку с сериями!
              const zeroRow = rows.find((cand) =>
                !toDelete.has(cand._uid)
                && cand._uid !== r._uid
                && cand.productId === r.productId
                && (cand.characteristicId || "") === (r.characteristicId || "")
                && (cand.batchId || "") === (r.batchId || "")
                && (cand.unitId || "") === (r.unitId || "")
                && round3(cand.qtyAccounting) === 0
                && !(cand.series || ""),
              );
              if (zeroRow) {
                if (!zeroRow.price) zeroRow.price = r.price;
                zeroRow.qty = round3(zeroRow.qty + 1);
                zeroRow.sum = amount(zeroRow.qty * zeroRow.price);
                zeroRow.qtyAccounting = 0;
                zeroRow.sumAccounting = 0;
                zeroRow.marked = true;
                zeroRow.currentStock = 0;
                zeroRow.needsRefresh = false;
                zeroRow.activeOrdersQty = upd.activeOrdersQty;
                zeroRow.expenseAfterQty = upd.expenseAfterQty;
                zeroRow.soldOrActive = upd.soldOrActive;
              } else {
                rows.push({
                  ...r,
                  _uid: rowUidSeq++,
                  series: "",
                  linkKey: 0,
                  qty: 1,
                  qtyAccounting: 0,
                  sumAccounting: 0,
                  sum: amount(1 * (Number(r.price) || 0)),
                  marked: true,
                  currentStock: 0,
                  needsRefresh: false,
                  activeOrdersQty: upd.activeOrdersQty,
                  expenseAfterQty: upd.expenseAfterQty,
                  soldOrActive: upd.soldOrActive,
                  barcodes: [...(r.barcodes || [])],
                });
              }
              toDelete.add(r._uid);
            } else {
              r.qtyAccounting = newQtyAcc;
              r.sumAccounting = newSumAcc;
              r.activeOrdersQty = upd.activeOrdersQty;
              r.expenseAfterQty = upd.expenseAfterQty;
              r.soldOrActive = upd.soldOrActive;
              r.currentStock = round3(upd.currentStock);
              r.needsRefresh = Boolean(upd.needsRefresh);
            }
          }

          if (toDelete.size) {
            rows = rows.filter((r) => !toDelete.has(r._uid));
          }
          markDirty(true);
          renderRowsTable();
          showToast(
            mode === "current"
              ? `Учётные данные обновлены по текущим остаткам (${markedRows.length} стр.${toDelete.size ? `, перенесено без учёта: ${toDelete.size}` : ""})`
              : `Учётные данные заполнены на дату документа (${markedRows.length} стр.)`,
            "success",
          );
        } catch (err) {
          showToast(err.message, "error", 5000);
        } finally {
          batchExecBtn.disabled = false;
        }
      }
    }

    // --- Fill from 1C stock balances (Заполнить -> Остатками по условию) ---
    async function runFillFromStock() {
      if (!doc?.warehouseId || !doc?.organizationId) {
        showToast("Сначала выберите склад и организацию.", "error", 4000);
        return;
      }
      if (rows.length) {
        const ok = await dgConfirmDialog({
          title: "Перезаполнить таблицу «Запасы»?",
          text: `В таблице уже есть ${rows.length} строк. Заполнение по остаткам заменит текущий список.`,
          confirmLabel: "Заполнить заново",
          danger: true,
        });
        if (!ok) return;
      }
      fillBtn.disabled = true;
      showToast("Заполнение остатков из 1С…", "info", 0);
      try {
        const res = await invApi({
          operation: "fill",
          warehouseId: doc.warehouseId,
          organizationId: doc.organizationId,
          cellId: doc.cellId || "",
          date: doc.date || localDate(),
          endOfDay: fillCond.endOfDay,
          groupIds: fillCond.groups.map((x) => x.id),
          categoryIds: fillCond.categories.map((x) => x.id),
          brandIds: fillCond.brands.map((x) => x.id),
          productIds: fillCond.products.map((x) => x.id),
        });
        rows = (res.rows || []).map((r) => ({ ...r, _uid: rowUidSeq++, marked: false }));
        selectedRowUids.clear();
        markDirty(true);
        renderRowsTable();
        showToast(`Заполнено позиций по остаткам: ${rows.length}`, "success", 3500);
      } catch (err) {
        showToast(err.message || "Ошибка заполнения остатков.", "error", 5000);
      } finally {
        fillBtn.disabled = false;
      }
    }

    // --- Fill Conditions Dialog (Условия заполнения) ---
    function openFillConditionsDialog() {
      const dialog = node("dialog", undefined, "dg-confirm-dialog dg-inv-cond-dialog");
      const head = node("header", undefined, "dg-confirm-dialog__head");
      const xBtn = node("button", "×", "dg-confirm-dialog__close");
      xBtn.type = "button";
      head.append(node("h3", "Условия заполнения остатками", "dg-confirm-dialog__title"), xBtn);

      const draft = {
        groups: [...fillCond.groups],
        categories: [...fillCond.categories],
        brands: [...fillCond.brands],
        products: [...fillCond.products],
        endOfDay: fillCond.endOfDay,
      };

      const body = node("div", undefined, "dg-confirm-dialog__body dg-inv-cond-body");
      const makeMultiPicker = (title, field, listArr) => {
        const box = node("div", undefined, "dg-inv-cond-section");
        const chips = node("div", undefined, "dg-inv-chips");
        const renderChips = () => {
          chips.replaceChildren();
          if (!listArr.length) {
            chips.append(node("span", "Не ограничено (все)", "dg-muted"));
            return;
          }
          for (const it of listArr) {
            const chip = node("span", undefined, "dg-inv-chip");
            const rm = node("button", "×", "dg-inv-chip__rm");
            rm.type = "button";
            rm.onclick = () => {
              const idx = listArr.findIndex((x) => x.id === it.id);
              if (idx >= 0) listArr.splice(idx, 1);
              renderChips();
            };
            chip.append(node("span", it.name), rm);
            chips.append(chip);
          }
        };
        const picker = createRefPicker({
          field,
          placeholder: `Добавить: ${title.toLowerCase()}…`,
          onSelect: (it) => {
            if (!it) return;
            if (!listArr.some((x) => x.id === it.id)) listArr.push({ id: it.id, name: it.name });
            picker.setValue("", "");
            renderChips();
          },
        });
        renderChips();
        box.append(node("div", title, "dg-field__label"), picker.el, chips);
        return box;
      };

      const eodLabel = node("label", undefined, "dg-inv-autosave__row");
      const eodCb = document.createElement("input");
      eodCb.type = "checkbox";
      eodCb.checked = draft.endOfDay;
      eodCb.onchange = () => { draft.endOfDay = eodCb.checked; };
      eodLabel.append(eodCb, node("span", "Брать остатки на конец дня даты документа (23:59:59)"));

      body.append(
        makeMultiPicker("Группы номенклатуры", "groupId", draft.groups),
        makeMultiPicker("Категории номенклатуры", "categoryId", draft.categories),
        makeMultiPicker("Бренды", "brandId", draft.brands),
        makeMultiPicker("Конкретная номенклатура", "productId", draft.products),
        eodLabel,
      );

      const actions = node("footer", undefined, "dg-confirm-dialog__actions");
      const cancelB = node("button", "Отмена", "dg-btn dg-btn--outline");
      cancelB.type = "button";
      const applyOnlyB = node("button", "Сохранить условие", "dg-btn dg-btn--outline");
      applyOnlyB.type = "button";
      const applyFillB = node("button", "Заполнить по условию", "dg-btn dg-btn--primary");
      applyFillB.type = "button";

      const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
      const applyDraft = () => {
        fillCond.groups = draft.groups;
        fillCond.categories = draft.categories;
        fillCond.brands = draft.brands;
        fillCond.products = draft.products;
        fillCond.endOfDay = draft.endOfDay;
        syncFillCondLabel();
      };
      xBtn.onclick = close;
      cancelB.onclick = close;
      applyOnlyB.onclick = () => { applyDraft(); close(); };
      applyFillB.onclick = () => { applyDraft(); close(); void runFillFromStock(); };
      dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });

      actions.append(cancelB, applyOnlyB, applyFillB);
      dialog.append(head, body, actions);
      document.body.append(dialog);
      dialog.showModal();
    }

    // --- Add Product Dialog (Добавить) ---
    function openAddProductDialog() {
      const dialog = node("dialog", undefined, "dg-confirm-dialog dg-inv-add-dialog");
      const head = node("header", undefined, "dg-confirm-dialog__head");
      const xBtn = node("button", "×", "dg-confirm-dialog__close");
      xBtn.type = "button";
      head.append(node("h3", "Добавить товар в инвентаризацию", "dg-confirm-dialog__title"), xBtn);

      const body = node("div", undefined, "dg-confirm-dialog__body");
      let chosen = null;
      const qtyInp = node("input", undefined, "dg-input");
      qtyInp.type = "number";
      qtyInp.step = "any";
      qtyInp.min = "0";
      qtyInp.value = "1";

      const prodPicker = createRefPicker({
        field: "productId",
        placeholder: "Введите наименование или артикул…",
        onSelect: (it) => { chosen = it; },
      });
      body.append(
        mkField("Номенклатура", prodPicker.el),
        mkField("Количество", qtyInp),
      );

      const actions = node("footer", undefined, "dg-confirm-dialog__actions");
      const cancelB = node("button", "Отмена", "dg-btn dg-btn--outline");
      cancelB.type = "button";
      const addB = node("button", "Добавить", "dg-btn dg-btn--primary");
      addB.type = "button";

      const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
      xBtn.onclick = close;
      cancelB.onclick = close;
      addB.onclick = () => {
        if (!chosen?.id) {
          showToast("Выберите номенклатуру из списка.", "error", 2500);
          return;
        }
        const q = Math.max(0, round3(Number(qtyInp.value) || 0));
        const existing = rows.find((r) => r.productId === chosen.id && !r.characteristicId && !r.batchId);
        let targetRow;
        if (existing) {
          existing.qty = round3(existing.qty + q);
          existing.sum = amount(existing.qty * existing.price);
          targetRow = existing;
        } else {
          targetRow = {
            _uid: rowUidSeq++,
            productId: chosen.id,
            name: chosen.name,
            article: chosen.article || "",
            barcode: "",
            barcodes: [],
            unitId: chosen.unitId || "",
            unitName: chosen.unitName || "",
            characteristicId: "",
            batchId: "",
            series: "",
            linkKey: 0,
            cellId: "",
            agreed: false,
            qty: q,
            qtyAccounting: 0,
            activeOrdersQty: 0,
            expenseAfterQty: 0,
            soldOrActive: false,
            currentStock: round3(chosen.stock || 0),
            needsRefresh: round3(chosen.stock || 0) !== 0,
            price: 0,
            sum: 0,
            sumAccounting: 0,
            marked: false,
          };
          rows.push(targetRow);
        }
        markDirty(true);
        renderRowsTable();
        close();
        selectedRowUids.clear();
        selectedRowUids.add(targetRow._uid);
        lastSelectedRowUid = targetRow._uid;
        syncRowSelectionDOM();
        rowsGrid?.tbody.querySelector(`tr[data-row-uid="${targetRow._uid}"]`)?.scrollIntoView({ block: "nearest" });
        void refreshLiveMetrics(true);
      };

      dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
      actions.append(cancelB, addB);
      dialog.append(head, body, actions);
      document.body.append(dialog);
      dialog.showModal();
      prodPicker.input.focus();
    }

    // --- Manual Barcode Input Dialog (F7) ---
    function openManualBarcodeDialog() {
      const dialog = node("dialog", undefined, "dg-confirm-dialog dg-inv-barcode-dialog");
      const head = node("header", undefined, "dg-confirm-dialog__head");
      const xBtn = node("button", "×", "dg-confirm-dialog__close");
      xBtn.type = "button";
      head.append(node("h3", "Поиск по штрихкоду (F7)", "dg-confirm-dialog__title"), xBtn);

      const form = node("form", undefined, "dg-confirm-dialog__body");
      const inp = node("input", undefined, "dg-input");
      inp.type = "text";
      inp.placeholder = "Отсканируйте или введите штрихкод…";
      inp.required = true;
      form.append(mkField("Штрихкод", inp));

      const actions = node("footer", undefined, "dg-confirm-dialog__actions");
      const cancelB = node("button", "Отмена", "dg-btn dg-btn--outline");
      cancelB.type = "button";
      const okB = node("button", "Найти и добавить", "dg-btn dg-btn--primary");
      okB.type = "submit";
      actions.append(cancelB, okB);
      form.append(actions);

      const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
      xBtn.onclick = close;
      cancelB.onclick = close;
      form.onsubmit = (e) => {
        e.preventDefault();
        const code = inp.value.trim();
        close();
        if (code) enqueueBarcodeScan(code);
      };
      dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
      dialog.append(head, form);
      document.body.append(dialog);
      dialog.showModal();
      inp.focus();
    }

    // --- Duplicate Barcode Selector Dialog ---
    function openDuplicateBarcodeDialog(barcode, matches, scannedQty) {
      const dialog = node("dialog", undefined, "dg-confirm-dialog");
      const head = node("header", undefined, "dg-confirm-dialog__head");
      const xBtn = node("button", "×", "dg-confirm-dialog__close");
      xBtn.type = "button";
      head.append(node("h3", `Несколько товаров со штрихкодом ${barcode}`, "dg-confirm-dialog__title"), xBtn);

      const body = node("div", undefined, "dg-confirm-dialog__body dg-inv-dups");
      const close = () => { if (dialog.open) dialog.close(); dialog.remove(); };
      for (const m of matches) {
        const b = node("button", undefined, "dg-inv-dup-btn");
        b.type = "button";
        b.append(
          node("strong", m.name),
          node("span", `${m.article ? `Арт.: ${m.article} · ` : ""}Остаток сейчас: ${qtyFmt.format(m.currentStock || 0)}`, "dg-muted"),
        );
        b.onclick = () => {
          close();
          applyMatchedProductScan(m, scannedQty);
        };
        body.append(b);
      }
      xBtn.onclick = close;
      dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
      dialog.append(head, body);
      document.body.append(dialog);
      dialog.showModal();
    }

    // --- Background Debounced Batch Metrics Refresh for Newly Scanned Rows ---
    function schedulePendingMetricsFlush() {
      if (!pendingMetricsUids.size || destroyed) return;
      clearTimeout(pendingMetricsTimer);
      pendingMetricsTimer = setTimeout(() => {
        pendingMetricsTimer = null;
        void flushPendingMetrics();
      }, 700);
    }

    async function flushPendingMetrics() {
      if (destroyed || !doc || !pendingMetricsUids.size) return;
      const targetRows = [];
      for (const uid of pendingMetricsUids) {
        const r = rowByUid.get(uid);
        if (r && r.productId) targetRows.push(r);
      }
      pendingMetricsUids.clear();
      if (!targetRows.length) return;
      try {
        const res = await invApi({
          operation: "refreshMetrics",
          warehouseId: doc.warehouseId || "",
          organizationId: doc.organizationId || "",
          cellId: doc.cellId || "",
          date: doc.date || localDate(),
          rows: targetRows.map((r) => ({
            productId: r.productId,
            characteristicId: r.characteristicId || "",
            batchId: r.batchId || "",
            unitId: r.unitId || "",
          })),
        });
        if (destroyed) return;
        for (const it of res.items || []) {
          const r = targetRows[it.index];
          if (!r) continue;
          if (!r.article && it.article) r.article = it.article;
          if (!r.barcode && it.barcode) r.barcode = it.barcode;
          if (Array.isArray(it.barcodes) && it.barcodes.length) r.barcodes = it.barcodes;
          r.activeOrdersQty = round3(it.activeOrdersQty);
          r.expenseAfterQty = round3(it.expenseAfterQty);
          r.soldOrActive = Boolean(it.soldOrActive);
          r.currentStock = round3(it.currentStock);
          r.needsRefresh = Math.abs(round3(r.qtyAccounting) - r.currentStock) > 1e-9;
          indexRow(r);
          patchSingleRowDom(r);
        }
      } catch {
        // Silent background enrichment: user continues scanning uninterrupted
      }
    }

    // --- Barcode Scanning Core (1-to-1 with 1C + User Filter & Sound Rules) ---
    function applyMatchedProductScan(match, scannedQty) {
      const qtyAdd = round3(scannedQty || 1);
      // O(1) lookup via rowsByProductId (1C merges on Номенклатура + empty Характеристика/Партия)
      const candidates = rowsByProductId.get(match.productId) || [];
      let row = candidates.find((r) => !(r.characteristicId || "") && !(r.batchId || "")) || candidates[0] || null;

      let isNewRow = false;
      if (row) {
        row.qty = round3((Number(row.qty) || 0) + qtyAdd);
        row.sum = amount(row.qty * (Number(row.price) || 0));
        if (!row.barcode && match.barcode) row.barcode = match.barcode;
        if (Array.isArray(match.barcodes)) {
          const set = new Set([...(row.barcodes || []), ...match.barcodes]);
          row.barcodes = [...set];
        }
        indexRow(row);
      } else {
        isNewRow = true;
        row = {
          _uid: rowUidSeq++,
          _lineNum: rows.length + 1,
          productId: match.productId,
          name: match.name,
          article: match.article || "",
          barcode: match.barcode || "",
          barcodes: Array.isArray(match.barcodes) ? [...match.barcodes] : (match.barcode ? [match.barcode] : []),
          unitId: match.unitId || "",
          unitName: match.unitName || "",
          characteristicId: "",
          batchId: "",
          series: "",
          linkKey: 0,
          cellId: "",
          agreed: false,
          qty: qtyAdd,
          qtyAccounting: 0,
          activeOrdersQty: round3(match.activeOrdersQty || 0),
          expenseAfterQty: round3(match.expenseAfterQty || 0),
          soldOrActive: Boolean(match.soldOrActive),
          currentStock: round3(match.currentStock || 0),
          needsRefresh: Math.abs(0 - round3(match.currentStock || 0)) > 1e-9,
          price: 0,
          sum: 0,
          sumAccounting: 0,
          marked: false,
        };
        rows.push(row);
        indexRow(row);
        if (match.metricsPending) {
          pendingMetricsUids.add(row._uid);
          schedulePendingMetricsFlush();
        }
      }

      markDirty(true);

      // Update DOM fast (O(1) single-row patch or O(1) virtual window append)
      const visibleAfter = rowMatchesFilter(row, activeFilter) && rowMatchesSearch(row, localSearch);
      if (!isNewRow && visibleAfter) {
        if (!patchSingleRowDom(row)) renderRowsTable();
      } else if (isNewRow && visibleAfter && !rowSortKey) {
        cachedVisibleRows.push(row);
        renderVirtualWindow(true);
        recalcTotals();
        syncFilterRibbon();
      } else {
        renderRowsTable();
      }

      if (visibleAfter) {
        selectedRowUids.clear();
        selectedRowUids.add(row._uid);
        lastSelectedRowUid = row._uid;
        syncRowSelectionDOM();
        scrollToRowUid(row._uid, { flash: true });
        showToast(
          isNewRow
            ? `Добавлен: ${row.name} (${qtyFmt.format(row.qty)} шт.)`
            : `+${qtyFmt.format(qtyAdd)}: ${row.name} (стало ${qtyFmt.format(row.qty)})`,
          "success",
          3000,
        );
      } else {
        // Exact user rule: DO NOT reset filter, NO error — inform that qty was incremented even though row is outside current filter!
        const def = FILTER_DEFS.find((f) => f.key === activeFilter);
        const filterNote = activeFilter !== "all" ? `фильтр «${def?.label || activeFilter}»` : "текущий поиск";
        showToast(
          `+${qtyFmt.format(qtyAdd)}: ${row.name} (стало ${qtyFmt.format(row.qty)} — сейчас вне «${filterNote}»)`,
          "info",
          4200,
        );
      }
    }

    function enqueueBarcodeScan(rawCode) {
      const code = String(rawCode || "").trim();
      if (!code || !doc) return;
      pendingBarcodes.push(code);
      if (!processingScan) void drainBarcodeQueue();
    }

    async function drainBarcodeQueue() {
      processingScan = true;
      try {
        while (pendingBarcodes.length && !destroyed) {
          const code = pendingBarcodes.shift();
          // O(1) fast-path (<1ms, 0 network): unique match in already-loaded document rows' barcode index
          const localSet = rowsByBarcode.get(code);
          if (localSet && localSet.size > 0) {
            const uniqueLocalProducts = new Set();
            let first = null;
            for (const r of localSet) {
              if (!first) first = r;
              uniqueLocalProducts.add(r.productId);
            }
            if (uniqueLocalProducts.size === 1 && first) {
              applyMatchedProductScan({
                productId: first.productId,
                name: first.name,
                article: first.article,
                barcode: first.barcode || code,
                barcodes: first.barcodes,
              }, 1);
              continue;
            }
          }

          // Server lookup in 1C (lightweight 1-batch query, no heavy register scans)
          try {
            const res = await invApi({
              operation: "scanBarcode",
              barcode: code,
              warehouseId: doc?.warehouseId || "",
              organizationId: doc?.organizationId || "",
              cellId: doc?.cellId || "",
              date: doc?.date || localDate(),
            });
            const matches = res.matches || [];
            if (!matches.length) {
              // Exact user rule: audible error sound + red non-blocking notification, user keeps scanning!
              playScanErrorSound();
              showToast(`Ошибка: штрихкод «${code}» не найден в 1С`, "error", 5500);
            } else if (matches.length === 1) {
              applyMatchedProductScan(matches[0], res.scannedQty || 1);
            } else {
              openDuplicateBarcodeDialog(res.barcode || code, matches, res.scannedQty || 1);
            }
          } catch (err) {
            playScanErrorSound();
            showToast(`Ошибка сканирования «${code}»: ${err.message}`, "error", 5500);
          }
        }
      } finally {
        processingScan = false;
      }
    }

    // Always-active PC USB HID barcode scanner (when this inventory tab is active & visible)
    const hidScanner = createHidBarcodeScanner({
      isActive: () => !destroyed && !lockedByOther && sectionActive && activeTabKey === key && !root.hidden && Boolean(doc),
      searchInput: () => tableSearchInput,
      canScanWhenDialogOpen: () => false,
      onCancelSearchInput: (prevValue) => {
        clearTimeout(tableSearchTimer);
        tableSearchCtrl.setValue(prevValue);
        const next = String(prevValue || "").trim();
        if (localSearch !== next) {
          localSearch = next;
          renderRowsTable();
        }
      },
      onScan: (barcode) => enqueueBarcodeScan(barcode),
    });

    const selectAllShortcut = attachPcSelectAllShortcut({
      isActive: () => !destroyed && sectionActive && activeTabKey === key && !root.hidden && root.isConnected,
      onSelectAll: () => {
        if (!cachedVisibleRows.length) return false;
        selectedRowUids.clear();
        for (const r of cachedVisibleRows) selectedRowUids.add(r._uid);
        lastSelectedRowUid = cachedVisibleRows[cachedVisibleRows.length - 1]._uid;
        syncRowSelectionDOM();
        return true;
      },
    });

    const onDocKeydown = (e) => {
      if (destroyed || !sectionActive || activeTabKey !== key || root.hidden) return;
      if (e.key === "F7" && !document.querySelector("dialog[open]")) {
        // Note: if HID scanner sends F7 prefix, hidScanner captures rapid keys; standalone F7 opens manual input on short wait or direct click
        return;
      }
      if (e.target.closest("input, textarea, select")) return;
      if ((e.ctrlKey || e.metaKey) && e.altKey && (e.key === "c" || e.key === "C" || e.key === "с" || e.key === "С")) {
        e.preventDefault();
        copySelectedRowsToClipboard();
      } else if ((e.ctrlKey || e.metaKey) && e.altKey && (e.key === "v" || e.key === "V" || e.key === "м" || e.key === "М")) {
        e.preventDefault();
        void pasteRowsFromClipboard();
      } else if (e.key === "F2" && selectedRowUids.size === 1 && canQuickEditNomenclature()) {
        const uid = [...selectedRowUids][0];
        const row = rows.find((r) => r._uid === uid);
        if (row?.productId) {
          e.preventDefault();
          openQuickEditProductDialog(
            { id: row.productId, name: row.name || "", article: row.article || "" },
            {
              onUpdated(updated) {
                if (!updated) return;
                for (const r of rows) {
                  if (r.productId === row.productId) {
                    if (updated.name) r.name = updated.name;
                    if (updated.article !== undefined) r.article = updated.article;
                  }
                }
                renderRowsTable();
              },
            },
          );
        }
      } else if (e.key === "F9" && selectedRowUids.size) {
        e.preventDefault();
        copySelectedRowsToClipboard();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "ArrowUp") {
        e.preventDefault();
        moveSelectedRows(-1);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "ArrowDown") {
        e.preventDefault();
        moveSelectedRows(1);
      } else if (e.key === "Delete" && selectedRowUids.size) {
        e.preventDefault();
        deleteSelectedRows();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "S" || e.key === "ы" || e.key === "Ы")) {
        e.preventDefault();
        void saveDocument({ closeAfter: false, isAuto: false });
      }
    };
    document.addEventListener("keydown", onDocKeydown);

    const onGlobalClickCloseMenus = (e) => {
      if (rowCtx.isOpen() && !rowCtx.el.contains(e.target)) rowCtx.close();
      if (!fillMenu.hidden && !fillDrop.contains(e.target)) fillMenu.hidden = true;
      if (!filterMenu.hidden && !filterDrop.contains(e.target)) filterMenu.hidden = true;
      if (!autosavePop.hidden && !autosaveWrap.contains(e.target)) autosavePop.hidden = true;
    };
    document.addEventListener("click", onGlobalClickCloseMenus);

    const onClipChanged = () => syncClipboardBadge();
    window.addEventListener("aggregator-clipboard-changed", onClipChanged);

    // --- Refresh Live Computed Metrics (1 batch query) ---
    async function refreshLiveMetrics(silent = false) {
      if (!doc || !rows.length) return;
      refreshMetricsBtn.setRefreshDisabled(true);
      try {
        const res = await invApi({
          operation: "refreshMetrics",
          warehouseId: doc.warehouseId || "",
          organizationId: doc.organizationId || "",
          cellId: doc.cellId || "",
          date: doc.date || localDate(),
          rows: rows.map((r) => ({
            productId: r.productId,
            characteristicId: r.characteristicId || "",
            batchId: r.batchId || "",
            unitId: r.unitId || "",
          })),
        });
        for (const it of res.items || []) {
          const r = rows[it.index];
          if (!r) continue;
          if (!r.article && it.article) r.article = it.article;
          if (!r.barcode && it.barcode) r.barcode = it.barcode;
          if (Array.isArray(it.barcodes) && it.barcodes.length) r.barcodes = it.barcodes;
          r.activeOrdersQty = round3(it.activeOrdersQty);
          r.expenseAfterQty = round3(it.expenseAfterQty);
          r.soldOrActive = Boolean(it.soldOrActive);
          r.currentStock = round3(it.currentStock);
          r.needsRefresh = Math.abs(round3(r.qtyAccounting) - r.currentStock) > 1e-9;
        }
        renderRowsTable();
        if (!silent) showToast("Показатели остатков и активных заказов обновлены.", "info", 2200);
      } catch (err) {
        if (!silent) showToast(err.message, "error", 4000);
      } finally {
        refreshMetricsBtn.setRefreshDisabled(false);
      }
    }

    // --- Header Sync ---
    function syncHeaderState() {
      titleEl.textContent = getTitle();
      relatedBtn.hidden = !docId;
      docMoreBtn.hidden = !docId;
      if (!doc) {
        statusPill.textContent = "Загрузка…";
        statusPill.className = "dg-pill";
        return;
      }
      if (doc.deletionMark) {
        statusPill.textContent = "Помечен на удаление";
        statusPill.className = "dg-pill is-danger";
      } else if (!docId) {
        statusPill.textContent = "Новый документ";
        statusPill.className = "dg-pill is-warn";
      } else if (dirty) {
        statusPill.textContent = "Есть несохранённые правки";
        statusPill.className = "dg-pill is-warn";
      } else {
        statusPill.textContent = "Записан";
        statusPill.className = "dg-pill is-ok";
      }
      const extraParts = [];
      if (doc.organization) extraParts.push(`Организация: ${doc.organization}`);
      if (doc.commission) extraParts.push(`Комиссия: ${doc.commission}`);
      if (doc.author) extraParts.push(`Автор: ${doc.author}`);
      extraSummary.textContent = extraParts.length
        ? `Доп. реквизиты и подписи (${extraParts.join(" · ")})`
        : "Доп. реквизиты и подписи";
    }

    function syncLockUI() {
      lockBannerEl?.remove();
      lockBannerEl = null;
      const others = lockSession?.getOthers?.() ?? [];
      const hasOthers = others.length > 0;
      applyDocumentLockState(root, hasOthers);
      saveBtn.disabled = saving;
      saveCloseBtn.disabled = saving;
      autosaveToggleBtn.disabled = false;
      headerBox.inert = false;
      tblBar.inert = false;
      batchBar.inert = false;
      if (hasOthers) {
        lockBannerEl = createDocumentLockBanner({
          others,
          documentLabel: "Инвентаризация",
          onRetry: async () => {
            if (!lockSession) return;
            await lockSession.retry();
            syncLockUI();
          },
        });
        toolbar.after(lockBannerEl);
      }
    }

    // --- Load Document from 1C ---
    let loadingDoc = false;
    let lastDocLoadAt = 0;
    async function load(reuseExistingLock = false) {
      loadingDoc = true;
      lastDocLoadAt = Date.now();
      showToast("Загрузка инвентаризации из 1С…", "info", 0);
      const loadingOverlay = !doc
        ? showDocLoadingOverlay(root, {
          title: "Открытие инвентаризации",
          subtitle: "Загрузка данных из 1С…",
        })
        : null;
      try {
        const shouldLock = Boolean(docId) && !reuseExistingLock;
        const [res, acquired] = shouldLock
          ? await Promise.all([
              invApi({ operation: "get", documentId: docId }),
              acquireDocumentLock({ documentType: "inventory", documentId: docId }),
            ])
          : [await invApi({ operation: "get", documentId: docId }), null];
        if (destroyed) {
          acquired?.release();
          return;
        }
        if (acquired) {
          lockSession?.release();
          lockSession = acquired;
          lockedByOther = false;
          lockSession.setCallbacks?.({
            getEditing: () => dirty,
            onOthersChanged: () => syncLockUI(),
          });
        }
        doc = res.document;
        docId = res.documentId || doc.id || "";
        docVersion = res.version || doc.version || "";
        rows = (doc.rows || []).map((r) => ({ ...r, _uid: rowUidSeq++, marked: false }));

        whPicker.setValue(doc.warehouseId, doc.warehouse);
        cellPicker.setValue(doc.cellId, doc.cell);
        cellFieldWrap.hidden = !doc.useCells && !doc.cellId;
        numberInput.value = doc.number || "";
        dateInput.value = (doc.date || localDate()).slice(0, 19);
        orgPicker.setValue(doc.organizationId, doc.organization);
        endDateInput.value = doc.endDate ? doc.endDate.slice(0, 19) : "";
        basisNumInput.value = doc.basisNumber || "";
        basisDateInput.value = doc.basisDate ? doc.basisDate.slice(0, 10) : "";
        commissionPicker.setValue(doc.commissionId, doc.commission);
        mol1Picker.setValue(doc.signMol1Id, doc.signMol1);
        mol2Picker.setValue(doc.signMol2Id, doc.signMol2);
        inspectorPicker.setValue(doc.signInspectorId, doc.signInspector);
        authorValue.textContent = doc.author || "—";
        commentInput.value = doc.comment || "";

        dirty = false;
        syncHeaderState();
        syncLockUI();
        rebuildRowsGrid();
        showToast("", "info", 0);
        if (!lockedByOther) restartAutosaveTimer();
        renderLocalTabStrip();
        notifyWorkspace();
      } catch (err) {
        showToast(err.message || "Не удалось загрузить инвентаризацию.", "error", 0);
      } finally {
        loadingDoc = false;
        loadingOverlay?.close();
      }
    }

    // --- Save Document to 1C (manual or 5-min autosave) ---
    async function saveDocument({ closeAfter = false, isAuto = false }) {
      if (!doc || saving || lockedByOther) return false;
      if (!doc.warehouseId || !doc.organizationId) {
        if (!isAuto) showToast("Заполните обязательные поля: Склад и Организация.", "error", 4000);
        return false;
      }
      saving = true;
      saveBtn.disabled = true;
      saveCloseBtn.disabled = true;
      if (!isAuto) showToast("Запись инвентаризации в 1С…", "info", 0);
      const postingOverlay = !isAuto
        ? showDocPostingOverlay(root, {
          title: "Запись инвентаризации",
          subtitle: "Сохранение документа в 1С…",
        })
        : null;
      try {
        const res = await invApi({
          operation: "save",
          documentId: docId,
          version: docVersion,
          date: doc.date || localDate(),
          warehouseId: doc.warehouseId,
          cellId: doc.cellId || "",
          organizationId: doc.organizationId,
          comment: doc.comment || "",
          endDate: doc.endDate || "",
          basisNumber: doc.basisNumber || "",
          basisDate: doc.basisDate || "",
          commissionId: doc.commissionId || "",
          signMol1Id: doc.signMol1Id || "",
          signMol2Id: doc.signMol2Id || "",
          signInspectorId: doc.signInspectorId || "",
          rows: rows.map((r) => ({
            productId: r.productId,
            unitId: r.unitId || "",
            characteristicId: r.characteristicId || "",
            batchId: r.batchId || "",
            cellId: r.cellId || "",
            series: r.series || "",
            linkKey: r.linkKey || 0,
            agreed: Boolean(r.agreed),
            qty: round3(r.qty),
            qtyAccounting: round3(r.qtyAccounting),
            price: amount(r.price),
            sum: amount(r.sum),
            sumAccounting: amount(r.sumAccounting),
          })),
        });
        if (destroyed) return true;
        docId = res.documentId;
        docVersion = res.version;
        doc.id = docId;
        doc.number = res.number;
        doc.date = res.date;
        numberInput.value = doc.number || "";
        dateInput.value = (doc.date || "").slice(0, 19);

        const now = new Date();
        lastSavedTimeStr = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
        syncAutosaveUI();
        dirty = false;
        syncHeaderState();
        renderLocalTabStrip();
        notifyWorkspace();

        showToast(
          isAuto
            ? `Автосохранено в 1С (${lastSavedTimeStr})`
            : `Инвентаризация № ${doc.number} записана в 1С`,
          "success",
          3000,
        );
        void loadList(false);
        if (closeAfter) {
          postingOverlay?.close();
          void closeTab(key);
        }
        return true;
      } catch (err) {
        showToast(
          isAuto ? `Ошибка автосохранения в 1С: ${err.message}` : `Ошибка записи: ${err.message}`,
          "error",
          6000,
        );
        return false;
      } finally {
        postingOverlay?.close();
        saving = false;
        saveBtn.disabled = false;
        saveCloseBtn.disabled = false;
      }
    }

    function destroy() {
      destroyed = true;
      if (autosaveTimer) { clearInterval(autosaveTimer); autosaveTimer = null; }
      clearTimeout(scanToastTimer);
      clearTimeout(tableSearchTimer);
      clearTimeout(pendingMetricsTimer);
      if (virtScrollRaf) { cancelAnimationFrame(virtScrollRaf); virtScrollRaf = 0; }
      hidScanner.destroy();
      selectAllShortcut.destroy();
      lockSession?.release();
      lockSession = null;
      document.removeEventListener("keydown", onDocKeydown);
      document.removeEventListener("click", onGlobalClickCloseMenus);
      window.removeEventListener("aggregator-clipboard-changed", onClipChanged);
      rowCtx.el.remove();
      root.remove();
    }

    return {
      key,
      get id() { return docId; },
      el: root,
      getTitle,
      getSubtitle,
      isDirty: () => dirty,
      load: async (reuseExistingLock = false) => {
        try {
          return await load(reuseExistingLock);
        } finally {
          loadingDoc = false;
          lastDocLoadAt = Date.now();
        }
      },
      reloadFromServer() {
        if (!docId || dirty || saving || destroyed || loadingDoc || Date.now() - lastDocLoadAt < 350) return;
        void load(true).finally(() => {
          loadingDoc = false;
          lastDocLoadAt = Date.now();
        });
      },
      destroy,
    };
  }

  shell.append(localTabStrip, listView, docHost);
  section.replaceChildren(shell);

  desktopInventoryBridge = {
    getState: getTabBridgeState,
    activate: (key) => {
      if (section.hidden) document.getElementById("inventory-function-tab")?.click();
      if (!key) showList();
      else showTab(key);
    },
    close: (key) => closeTab(key),
    openDocument: (documentId) => {
      if (section.hidden) document.getElementById("inventory-function-tab")?.click();
      return openTab(documentId);
    },
  };

  return {
    setActive(name, options = {}) {
      sectionActive = name === "inventory";
      if (sectionActive) {
        if (!options?.skipSectionRefresh) {
          if (activeTabKey && openTabs.has(activeTabKey)) {
            openTabs.get(activeTabKey).reloadFromServer?.();
          } else {
            triggerInvListRefresh();
          }
        }
        renderLocalTabStrip();
      }
    },
    openDocument: (documentId) => openTab(documentId),
  };
}
