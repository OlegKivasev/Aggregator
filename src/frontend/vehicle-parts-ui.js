import {
  ICONS,
  attachManualTableColumnResizers,
  attachPcListKeyboardNav,
  attachPcRowSelectionGuard,
  applyPcRowSelectionClick,
  copyText,
  createContextMenu,
  createListNavCluster,
  createMoreMenuButton,
  createRefreshIconButton,
  createSearchableCombobox,
  createUiKitSelect,
  formatLedgerDate,
  isPcDesktopWorkspace,
  money,
  node,
  openColumnOrderDialog,
  qtyFmt,
} from "./onec-ui-kit.js?v=dg-kit-29";
import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { applyStockIndication, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { catalogueUrl, openProductCard, productCardButton } from "./product-card.js?v=pcard-redesign-3";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { createCustomerDocumentDialog } from "./customer-history-view.js?v=customers-5";

const COL_PREFS_KEY = "autoservice.vehiclePartsCols.v1";
const PAGE_SIZE = 100;

const PERIOD_OPTIONS = [
  { value: "all", label: "За всё время" },
  { value: "365", label: "За год" },
  { value: "730", label: "За 2 года" },
  { value: "90", label: "За 90 дней" },
  { value: "30", label: "За 30 дней" },
];

const ALL_COLUMNS = [
  { key: "date", label: "Дата", defaultWidth: 112, defaultVisible: true },
  { key: "document", label: "Документ", defaultWidth: 126, defaultVisible: true },
  { key: "vehicle", label: "Автомобиль", defaultWidth: 210, defaultVisible: true },
  { key: "name", label: "Номенклатура", defaultWidth: 260, defaultVisible: true, locked: true },
  { key: "article", label: "Артикул", defaultWidth: 132, defaultVisible: true },
  { key: "quantity", label: "Кол-во", defaultWidth: 74, defaultVisible: true, align: "right" },
  { key: "salePrice", label: "Цена продажи", defaultWidth: 108, defaultVisible: true, align: "right" },
  { key: "currentPrice", label: "Текущая цена", defaultWidth: 116, defaultVisible: true, align: "right" },
  { key: "stock", label: "Остаток", defaultWidth: 88, defaultVisible: true, align: "center" },
  { key: "saleTotal", label: "Сумма", defaultWidth: 102, defaultVisible: false, align: "right" },
  { key: "mileage", label: "Пробег", defaultWidth: 88, defaultVisible: false, align: "right" },
  { key: "vin", label: "VIN", defaultWidth: 150, defaultVisible: false },
  { key: "status", label: "Статус", defaultWidth: 128, defaultVisible: false },
];

const numFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });

function loadColPrefs() {
  const defaultOrder = ALL_COLUMNS.map((c) => c.key);
  const defaultHidden = ALL_COLUMNS.filter((c) => !c.defaultVisible).map((c) => c.key);
  try {
    const raw = JSON.parse(localStorage.getItem(COL_PREFS_KEY) || "null");
    if (!raw || typeof raw !== "object") return { order: defaultOrder, hidden: defaultHidden };
    const valid = new Set(defaultOrder);
    const order = Array.isArray(raw.order) ? raw.order.filter((k) => valid.has(k)) : [];
    for (const k of defaultOrder) if (!order.includes(k)) order.push(k);
    const hidden = Array.isArray(raw.hidden)
      ? raw.hidden.filter((k) => valid.has(k) && !ALL_COLUMNS.find((c) => c.key === k)?.locked)
      : defaultHidden;
    return { order, hidden };
  } catch {
    return { order: defaultOrder, hidden: defaultHidden };
  }
}

function saveColPrefs(prefs) {
  try {
    localStorage.setItem(COL_PREFS_KEY, JSON.stringify({ order: prefs.order, hidden: prefs.hidden }));
  } catch {
    // ignore storage errors
  }
}

function computeDateFrom(periodValue) {
  const days = Number(periodValue);
  if (!Number.isFinite(days) || days <= 0) return "";
  const d = new Date(Date.now() - days * 86_400_000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDocLabel(row) {
  const prefix = row.documentType === "workOrder" ? "ЗН" : "ЗПк";
  const num = String(row.documentNumber || "").replace(/^[А-ЯA-ZЁ]+-?0*/iu, "") || row.documentNumber || "—";
  return `${prefix} ${num}`;
}

function formatVehicleCell(row) {
  const car = [row.vehicleBrand, row.vehicleModel].filter(Boolean).join(" ").trim();
  const parts = [];
  if (car) parts.push(car);
  if (row.plate) parts.push(row.plate);
  const main = parts.join(" · ") || row.contractName || row.customerName || "—";
  const sub = row.isLegalEntity
    ? [row.customerName, row.contractName && row.contractName !== main ? row.contractName : ""].filter(Boolean).join(" · ")
    : (row.customerName && row.customerName !== main ? row.customerName : "");
  return { main, sub };
}

export function bootstrapVehicleParts(section, { productPricing, onActivate } = {}) {
  if (!section) {
    return { setActive() {}, openForVehicle() {} };
  }

  let active = false;
  let initialized = false;
  let initPromise = null;
  let brands = [];
  let priceTypes = [];
  let defaultPriceTypeId = "";
  const modelsByBrand = new Map();

  let selectedBrandId = "";
  let selectedBrandName = "";
  let selectedModelId = "";
  let selectedModelName = "";
  let selectedPriceTypeId = "";
  let selectedPriceTypeName = "";
  let selectedPeriod = "all";

  let rows = [];
  let hasMore = false;
  let hasPrev = false;
  let inTailMode = false;
  let nextRowUid = 0;
  let hideArticles = false;
  let canOpenProductCards = true;
  let loading = false;
  let activeController = null;
  let colPrefs = loadColPrefs();
  const selectedKeys = new Set();
  let anchorKey = null;

  const incomingPopover = createIncomingPopover(document.body, "vp-incoming-popover", productCardButton, catalogueUrl);
  const ctxMenu = createContextMenu();
  const docDialog = createCustomerDocumentDialog({ productPricing });

  // Build UI shell
  const shell = node("div", undefined, "vp-shell dg-doc-section");

  // Error banner (shown only when an error occurs)
  const statusBar = node("div", "", "vp-status");
  statusBar.dataset.tone = "error";
  statusBar.setAttribute("role", "alert");
  statusBar.hidden = true;

  // Filter form bar
  const filterBar = document.createElement("form");
  filterBar.className = "vp-filters";
  filterBar.noValidate = true;

  const brandField = node("div", undefined, "vp-field vp-field--brand");
  const brandLabel = node("label", "Марка", "vp-field__label");
  brandLabel.htmlFor = "vp-brand-input";
  const brandCombo = createSearchableCombobox({
    id: "vp-brand-input",
    placeholder: "Выберите марку авто…",
    ariaLabel: "Марка автомобиля",
    emptyOptionLabel: "Не выбрана",
    emptyText: "Марки не найдены",
    allowClear: true,
    onSelect: (id, name) => {
      if (id === selectedBrandId) return;
      selectedBrandId = id || "";
      selectedBrandName = name || "";
      selectedModelId = "";
      selectedModelName = "";
      modelCombo.setOptions([], "", "");
      modelCombo.setDisabled(!selectedBrandId);
      if (selectedBrandId) {
        void loadModelsForBrand(selectedBrandId);
        void runSearch({ reset: true });
      } else {
        rows = [];
        hasMore = false;
        hasPrev = false;
        inTailMode = false;
        renderTable();
      }
    },
    onClear: () => {
      selectedBrandId = "";
      selectedBrandName = "";
      selectedModelId = "";
      selectedModelName = "";
      modelCombo.setOptions([], "", "");
      modelCombo.setDisabled(true);
      rows = [];
      hasMore = false;
      hasPrev = false;
      inTailMode = false;
      renderTable();
    },
  });
  brandField.append(brandLabel, brandCombo.el);

  const modelField = node("div", undefined, "vp-field vp-field--model");
  const modelLabel = node("label", "Модель (необязательно)", "vp-field__label");
  modelLabel.htmlFor = "vp-model-input";
  const modelCombo = createSearchableCombobox({
    id: "vp-model-input",
    placeholder: "Все модели марки",
    ariaLabel: "Модель автомобиля",
    emptyOptionLabel: "Все модели марки",
    emptyText: "Модели не найдены",
    allowClear: true,
    onSelect: (id, name) => {
      selectedModelId = id || "";
      selectedModelName = name || "";
      if (selectedBrandId) void runSearch({ reset: true });
    },
    onClear: () => {
      selectedModelId = "";
      selectedModelName = "";
      if (selectedBrandId) void runSearch({ reset: true });
    },
  });
  modelCombo.setDisabled(true);
  modelField.append(modelLabel, modelCombo.el);

  const queryField = node("div", undefined, "vp-field vp-field--query");
  const queryLabel = node("label", "Запчасть / артикул", "vp-field__label");
  queryLabel.htmlFor = "vp-query-input";
  const queryInput = document.createElement("input");
  queryInput.id = "vp-query-input";
  queryInput.type = "search";
  queryInput.className = "dg-input vp-query-input";
  queryInput.maxLength = 100;
  queryInput.placeholder = "Название, артикул, бренд…";
  queryInput.autocomplete = "off";
  queryField.append(queryLabel, queryInput);

  const priceField = node("div", undefined, "vp-field vp-field--price");
  const priceLabel = node("label", "Вид цен", "vp-field__label");
  const priceSelect = createUiKitSelect({
    ariaLabel: "Вид цен для текущей цены",
    placeholder: "Вид цен",
    options: [],
    value: "",
    onChange: (val) => {
      selectedPriceTypeId = val || "";
      const found = priceTypes.find((p) => p.id === selectedPriceTypeId);
      selectedPriceTypeName = found?.name || "";
      if (selectedBrandId) void runSearch({ reset: true });
    },
  });
  priceField.append(priceLabel, priceSelect.el);

  const periodField = node("div", undefined, "vp-field vp-field--period");
  const periodLabel = node("label", "Период", "vp-field__label");
  const periodSelect = createUiKitSelect({
    ariaLabel: "Период продаж",
    options: PERIOD_OPTIONS,
    value: selectedPeriod,
    onChange: (val) => {
      selectedPeriod = val || "all";
      if (selectedBrandId) void runSearch({ reset: true });
    },
  });
  periodField.append(periodLabel, periodSelect.el);

  const actionsWrap = node("div", undefined, "vp-actions");
  const searchBtn = document.createElement("button");
  searchBtn.type = "submit";
  searchBtn.className = "btn btn-primary vp-search-btn";
  searchBtn.textContent = "Найти";

  const refreshBtn = createRefreshIconButton({
    title: "Обновить список",
    onClick: () => {
      if (selectedBrandId) void runSearch({ reset: true });
      else void ensureInit(true);
    },
  });

  const moreBtn = createMoreMenuButton({
    items: () => [
      {
        label: "Порядок и видимость колонок",
        icon: ICONS.columns,
        run: () => {
          const allDefs = ALL_COLUMNS.map((c) => ({
            id: c.key,
            label: c.key === "currentPrice" && selectedPriceTypeName ? selectedPriceTypeName : c.label,
            locked: Boolean(c.locked),
          }));
          openColumnOrderDialog({
            title: "Колонки: Проданные запчасти по авто",
            columns: allDefs,
            order: colPrefs.order,
            hiddenIds: colPrefs.hidden,
            onSave: ({ order, hiddenIds }) => {
              colPrefs = { order, hidden: hiddenIds };
              saveColPrefs(colPrefs);
              renderTable();
            },
          });
        },
      },
    ],
  });
  actionsWrap.append(searchBtn, refreshBtn, moreBtn);

  filterBar.append(brandField, modelField, queryField, priceField, periodField, actionsWrap);

  // Table container
  const scrollWrap = node("div", undefined, "dg-scroll dg-doc-scroll vp-scroll");
  const topSentinel = node("div", undefined, "vp-sentinel");
  topSentinel.setAttribute("aria-hidden", "true");
  const table = document.createElement("table");
  table.className = "dg-table dg-table--selectable vp-table mt-table mt-table--card-mobile";
  const thead = document.createElement("thead");
  const tbody = document.createElement("tbody");
  table.append(thead, tbody);
  const scrollSentinel = node("div", undefined, "vp-sentinel");
  scrollSentinel.setAttribute("aria-hidden", "true");
  scrollWrap.append(topSentinel, table, scrollSentinel);

  // Standard 1C UI Kit Footer (.dg-footer)
  const footerWrap = node("footer", undefined, "dg-footer vp-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const countMeta = node("span", "Всего: 0", "dg-footer__meta");
  const loadMoreStatus = node("span", "", "vp-load-more-status");
  loadMoreStatus.hidden = true;
  const loadMoreBtn = document.createElement("button");
  loadMoreBtn.type = "button";
  loadMoreBtn.className = "btn btn-light vp-load-more";
  loadMoreBtn.textContent = "Повторить подгрузку";
  loadMoreBtn.hidden = true;
  loadMoreBtn.addEventListener("click", () => {
    if (loading || !selectedBrandId) return;
    if (inTailMode && hasPrev) void runSearch({ reset: false, prepend: true });
    else if (!inTailMode && hasMore) void runSearch({ reset: false });
  });
  footerLeft.append(countMeta, loadMoreStatus, loadMoreBtn);

  const footerRight = node("div", undefined, "dg-footer__right");
  const selectRowAtIndex = (idx, edge = "") => {
    if (!rows.length) return;
    const clamped = Math.max(0, Math.min(rows.length - 1, idx));
    const nextKey = rowKeyOf(rows[clamped], clamped);
    selectedKeys.clear();
    selectedKeys.add(nextKey);
    anchorKey = nextKey;
    syncSelectionDom();
    const tr = tbody.querySelector(`tr[data-vp-key="${CSS.escape(nextKey)}"]`);
    if (edge === "end") {
      scrollWrap.scrollTop = scrollWrap.scrollHeight;
      requestAnimationFrame(() => {
        scrollWrap.scrollTop = scrollWrap.scrollHeight;
      });
    } else if (edge === "start") {
      scrollWrap.scrollTop = 0;
    } else {
      tr?.scrollIntoView({ block: "nearest" });
    }
  };
  const moveSelection = (dir) => {
    if (!rows.length) return;
    if (dir === "end" && hasMore && !inTailMode) {
      void runSearch({ reset: true, tail: true, selectEdge: "end" });
      return;
    }
    if (dir === "top" && inTailMode && hasPrev) {
      void runSearch({ reset: true, tail: false, selectEdge: "start" });
      return;
    }
    const orderedKeys = rows.map((r, i) => rowKeyOf(r, i));
    const curIdx = anchorKey ? orderedKeys.indexOf(anchorKey) : -1;
    let nextIdx = 0;
    if (dir === "top") nextIdx = 0;
    else if (dir === "end") nextIdx = orderedKeys.length - 1;
    else if (dir === "up") nextIdx = curIdx > 0 ? curIdx - 1 : 0;
    else if (dir === "down") nextIdx = curIdx >= 0 ? Math.min(orderedKeys.length - 1, curIdx + 1) : 0;
    selectRowAtIndex(nextIdx, dir === "end" ? "end" : dir === "top" ? "start" : "");
  };
  const navCluster = createListNavCluster({
    onTop: () => moveSelection("top"),
    onUp: () => moveSelection("up"),
    onDown: () => moveSelection("down"),
    onEnd: () => moveSelection("end"),
  });
  navCluster.setDisabled(true);
  footerRight.append(navCluster.el);
  footerWrap.append(footerLeft, footerRight);

  shell.append(statusBar, filterBar, scrollWrap, footerWrap);
  section.replaceChildren(shell);

  attachPcRowSelectionGuard(tbody);

  const rowKeyOf = (row) => {
    if (!row._vpKey) row._vpKey = `r${++nextRowUid}`;
    return row._vpKey;
  };

  const openOrderForRow = (row, trigger) => {
    if (!row?.documentId) return;
    if (isPcDesktopWorkspace()) {
      const bridge = window.__aggregatorRepairsBridge;
      if (row.documentType === "workOrder") {
        const isArchived = /завершен|завершён|отменен|отменён/i.test(String(row.documentStatus || ""));
        const activeSnap = typeof bridge?.getSnapshot === "function" ? bridge.getSnapshot() : null;
        const inActiveList = Boolean(activeSnap?.workOrders?.some((w) => w.documentId === row.documentId));
        if ((isArchived || !inActiveList) && typeof bridge?.openArchiveOrder === "function") {
          bridge.openArchiveOrder({
            documentId: row.documentId,
            documentType: "workOrder",
            number: row.documentNumber || "",
            date: row.date || "",
            status: row.documentStatus || "Завершен успешно",
            customerName: row.customerName || "",
            contractName: row.contractName || "",
            vehicleName: row.contractName || row.customerName || "",
          });
          return;
        }
        if (typeof bridge?.openWorkOrder === "function") {
          bridge.openWorkOrder({
            documentId: row.documentId,
            number: row.documentNumber || "",
            date: row.date || "",
            vehicleName: row.contractName || row.customerName || "",
          });
          return;
        }
      }
      if (row.documentType === "order") {
        const isArchived = /завершен|завершён|отменен|отменён/i.test(String(row.documentStatus || ""));
        if (isArchived && typeof bridge?.openArchiveOrder === "function") {
          bridge.openArchiveOrder({
            documentId: row.documentId,
            documentType: "order",
            number: row.documentNumber || "",
            date: row.date || "",
            status: row.documentStatus || "Завершен успешно",
            customerName: row.customerName || "",
            contractName: row.contractName || "",
            vehicleName: row.contractName || row.customerName || "",
          });
          return;
        }
        if (typeof bridge?.openCustomerOrder === "function") {
          bridge.openCustomerOrder({
            documentId: row.documentId,
            number: row.documentNumber || "",
            date: row.date || "",
            customerName: row.customerName || "",
          });
          return;
        }
      }
    }
    docDialog.open({
      url: `/api/customers/documents/${encodeURIComponent(row.documentId)}?type=order`,
      title: `${row.documentType === "workOrder" ? "Заказ-наряд" : "Заказ покупателя"} № ${row.documentNumber}`,
      number: row.documentNumber,
      trigger,
    });
  };

  const setError = (text) => {
    statusBar.textContent = text || "";
    statusBar.dataset.tone = "error";
    statusBar.hidden = !text;
  };

  const visibleColumns = () => {
    const hiddenSet = new Set(colPrefs.hidden);
    if (hideArticles) hiddenSet.add("article");
    return colPrefs.order
      .map((key) => ALL_COLUMNS.find((c) => c.key === key))
      .filter((c) => c && (c.locked || !hiddenSet.has(c.key)));
  };

  const syncSelectionDom = () => {
    for (const tr of tbody.querySelectorAll("tr[data-vp-key]")) {
      const k = tr.dataset.vpKey || "";
      tr.classList.toggle("is-selected", selectedKeys.has(k));
      tr.setAttribute("aria-selected", String(selectedKeys.has(k)));
    }
  };

  const renderTable = ({ preserveScroll = null, skipAutoLoad = false } = {}) => {
    incomingPopover.close();
    const cols = visibleColumns();
    const headRow = document.createElement("tr");
    for (const col of cols) {
      const th = document.createElement("th");
      th.dataset.colKey = col.key;
      if (col.align === "right") th.className = "dg-num";
      else if (col.align === "center") th.className = "dg-center";
      th.textContent = col.key === "currentPrice" && selectedPriceTypeName
        ? selectedPriceTypeName
        : col.label;
      headRow.append(th);
    }
    thead.replaceChildren(headRow);

    if (!rows.length) {
      const emptyTr = document.createElement("tr");
      const emptyTd = document.createElement("td");
      emptyTd.colSpan = cols.length;
      emptyTd.className = "vp-empty-cell";
      emptyTd.textContent = !selectedBrandId
        ? "Выберите марку автомобиля (и при необходимости модель), чтобы увидеть проданные запчасти."
        : loading
          ? "Ищем проданные запчасти в 1С…"
          : "По выбранным параметрам проданных запчастей не найдено.";
      emptyTr.append(emptyTd);
      tbody.replaceChildren(emptyTr);
      loadMoreBtn.hidden = true;
      countMeta.textContent = "Всего: 0";
      navCluster.setDisabled(true);
      return;
    }

    countMeta.textContent = `Всего: ${rows.length}${hasMore || hasPrev ? "+" : ""}`;
    navCluster.setDisabled(false);

    const frag = document.createDocumentFragment();
    rows.forEach((row, idx) => {
      const key = rowKeyOf(row, idx);
      const tr = document.createElement("tr");
      tr.dataset.vpKey = key;
      tr.dataset.vpIndex = String(idx);
      if (row.productId) tr.dataset.productId = row.productId;
      tr.tabIndex = 0;
      if (selectedKeys.has(key)) {
        tr.classList.add("is-selected");
        tr.setAttribute("aria-selected", "true");
      }

      for (const col of cols) {
        const td = document.createElement("td");
        td.dataset.label = col.key === "currentPrice" && selectedPriceTypeName ? selectedPriceTypeName : col.label;
        if (col.align === "right") td.className = "dg-num";
        else if (col.align === "center") td.className = "dg-center";

        if (col.key === "date") {
          td.textContent = formatLedgerDate(row.date);
        } else if (col.key === "document") {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "dg-link-btn vp-doc-link";
          btn.textContent = formatDocLabel(row);
          btn.title = `${row.documentType === "workOrder" ? "Заказ-наряд" : "Заказ покупателя"} № ${row.documentNumber} (${row.documentStatus || "—"})`;
          btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            openOrderForRow(row, btn);
          });
          td.append(btn);
        } else if (col.key === "vehicle") {
          const info = formatVehicleCell(row);
          const wrap = node("div", undefined, "vp-vehicle-cell");
          wrap.append(node("div", info.main, "vp-vehicle-cell__main"));
          if (info.sub) wrap.append(node("div", info.sub, "vp-vehicle-cell__sub"));
          td.append(wrap);
        } else if (col.key === "name") {
          if (row.productId && canOpenProductCards) {
            const link = document.createElement("button");
            link.type = "button";
            link.className = "product-card-link vp-product-link";
            link.textContent = row.name || "—";
            link.addEventListener("click", (ev) => {
              ev.stopPropagation();
              const prod = { id: row.productId, name: row.name, article: row.article || "" };
              void openProductCard(prod, catalogueUrl(prod));
            });
            td.append(link);
          } else {
            td.textContent = row.name || "—";
          }
        } else if (col.key === "article") {
          td.textContent = row.article || "";
        } else if (col.key === "quantity") {
          td.textContent = qtyFmt.format(Number(row.quantity) || 0);
        } else if (col.key === "salePrice") {
          td.textContent = money.format(Number(row.salePrice) || 0);
        } else if (col.key === "currentPrice") {
          td.textContent = row.currentPrice != null ? money.format(Number(row.currentPrice) || 0) : "—";
        } else if (col.key === "stock") {
          if (row.productId) {
            td.classList.add("nomenclature-stock-split", "nomenclature-stock-split-values");
            td.append(stockQuantity(row, row.stock, incomingPopover));
            applyStockIndication(td, row, row.stock, { allowZeroFallback: false });
          } else {
            td.textContent = "—";
          }
        } else if (col.key === "saleTotal") {
          td.textContent = money.format(Number(row.saleTotal) || 0);
        } else if (col.key === "mileage") {
          td.textContent = row.mileage > 0 ? `${numFmt.format(row.mileage)} км` : "—";
        } else if (col.key === "vin") {
          td.textContent = row.vin || "—";
        } else if (col.key === "status") {
          td.textContent = row.documentStatus || "—";
        }
        tr.append(td);
      }
      frag.append(tr);
    });
    tbody.replaceChildren(frag);
    loadMoreBtn.hidden = true;
    loadMoreStatus.hidden = true;

    attachManualTableColumnResizers(table, {
      storageKey: "autoservice.vehiclePartsColWidths.v1",
      defaultWidths: Object.fromEntries(ALL_COLUMNS.map((c) => [c.key, c.defaultWidth])),
    });
    if (preserveScroll) {
      const delta = scrollWrap.scrollHeight - preserveScroll.prevScrollHeight;
      scrollWrap.scrollTop = Math.max(0, preserveScroll.prevScrollTop + delta);
    }
    if (!skipAutoLoad) maybeTriggerAutoLoadMore();
  };

  const maybeTriggerAutoLoadMore = () => {
    if (!active || section.hidden || loading || !selectedBrandId || !rows.length) return;
    const scrollable = Math.max(0, scrollWrap.scrollHeight - scrollWrap.clientHeight);
    const prefetchPx = Math.min(1400, Math.max(120, Math.floor(scrollable * 0.45)));
    if (inTailMode) {
      if (!hasPrev) return;
      if (scrollable <= 60 || scrollWrap.scrollTop <= prefetchPx) {
        void runSearch({ reset: false, prepend: true });
      }
      return;
    }
    if (!hasMore) return;
    const remainingBottom = scrollWrap.scrollHeight - (scrollWrap.scrollTop + scrollWrap.clientHeight);
    if (scrollable <= 60 || remainingBottom <= prefetchPx) {
      void runSearch({ reset: false });
    }
  };

  if (typeof IntersectionObserver === "function") {
    const sentinelObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          maybeTriggerAutoLoadMore();
        }
      },
      { root: scrollWrap, rootMargin: "120px 0px" },
    );
    sentinelObserver.observe(topSentinel);
    sentinelObserver.observe(scrollSentinel);
  }
  scrollWrap.addEventListener("scroll", maybeTriggerAutoLoadMore, { passive: true });

  tbody.addEventListener("click", (event) => {
    if (event.target.closest("button, a, .stock-details-trigger")) return;
    const tr = event.target.closest("tr[data-vp-key]");
    if (!tr) return;
    const orderedKeys = rows.map((r, i) => rowKeyOf(r, i));
    const res = applyPcRowSelectionClick(event, {
      key: tr.dataset.vpKey,
      orderedKeys,
      selectedSet: selectedKeys,
      anchorKey,
    });
    if (res.textSelected) return;
    anchorKey = res.anchorKey;
    syncSelectionDom();
  });

  tbody.addEventListener("dblclick", (event) => {
    if (event.target.closest("button, a, .stock-details-trigger")) return;
    const tr = event.target.closest("tr[data-vp-index]");
    if (!tr) return;
    const row = rows[Number(tr.dataset.vpIndex)];
    if (row) openOrderForRow(row, tr);
  });

  tbody.addEventListener("contextmenu", (event) => {
    const tr = event.target.closest("tr[data-vp-index]");
    if (!tr) return;
    const row = rows[Number(tr.dataset.vpIndex)];
    if (!row) return;
    event.preventDefault();
    const key = tr.dataset.vpKey;
    if (key && !selectedKeys.has(key)) {
      selectedKeys.clear();
      selectedKeys.add(key);
      anchorKey = key;
      syncSelectionDom();
    }
    const items = [
      {
        label: row.documentType === "workOrder" ? "Открыть заказ-наряд" : "Открыть заказ покупателя",
        icon: ICONS.openDoc,
        kbd: "Enter",
        run: () => openOrderForRow(row, tr),
      },
    ];
    if (row.productId && canOpenProductCards) {
      items.push({
        label: "Карточка товара",
        icon: ICONS.externalLink,
        run: () => {
          const prod = { id: row.productId, name: row.name, article: row.article || "" };
          void openProductCard(prod, catalogueUrl(prod));
        },
      });
    }
    if (row.productId && canQuickEditNomenclature()) {
      items.push({
        label: "Быстро изменить товар",
        icon: ICONS.pencil,
        kbd: "F2",
        run: () => openQuickEditProductDialog({ id: row.productId, name: row.name, article: row.article || "" }),
      });
    }
    if (row.article && !hideArticles && productPricing?.available?.()) {
      items.push({
        label: "Найти в Проценке",
        icon: ICONS.search,
        run: () => productPricing.open(row.article),
      });
    }
    items.push({ divider: true });
    if (row.name) {
      items.push({ label: "Скопировать наименование", icon: ICONS.copy, run: () => void copyText(row.name) });
    }
    if (row.article && !hideArticles) {
      items.push({ label: "Скопировать артикул", icon: ICONS.copy, run: () => void copyText(row.article) });
    }
    ctxMenu.open(event, items);
  });

  attachPcListKeyboardNav({
    isActive: () => active && !section.hidden && !document.querySelector("dialog[open]:not(.product-card--workspace-tab):not(.repair-order--workspace-tab)"),
    tbody,
    rowSelector: "tr[data-vp-key]",
    getRowKey: (tr) => tr.dataset.vpKey || "",
    getSelectedKeys: () => [...selectedKeys],
    setSelectedKey: (k) => {
      selectedKeys.clear();
      if (k) selectedKeys.add(k);
      anchorKey = k || null;
      syncSelectionDom();
    },
    onSelectAll: () => {
      selectedKeys.clear();
      for (let i = 0; i < rows.length; i += 1) selectedKeys.add(rowKeyOf(rows[i], i));
      syncSelectionDom();
    },
    onOpen: (k) => {
      const tr = tbody.querySelector(`tr[data-vp-key="${CSS.escape(k)}"]`);
      const row = tr ? rows[Number(tr.dataset.vpIndex)] : null;
      if (row) openOrderForRow(row, tr);
    },
    openOnF2: false,
  });

  document.addEventListener("keydown", (event) => {
    if (!active || section.hidden) return;
    if (event.key !== "F2" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!canQuickEditNomenclature()) return;
    const ae = document.activeElement;
    if (ae && ae.matches('input, textarea, select, [contenteditable="true"]')) return;
    if (document.querySelector("dialog[open]:not(.product-card--workspace-tab):not(.repair-order--workspace-tab)")) return;
    const targetTr = tbody.querySelector("tr[data-vp-index]:hover") || tbody.querySelector("tr[data-vp-index].is-selected");
    const row = targetTr ? rows[Number(targetTr.dataset.vpIndex)] : null;
    if (!row?.productId) return;
    event.preventDefault();
    openQuickEditProductDialog({ id: row.productId, name: row.name, article: row.article || "" });
  });

  document.addEventListener("aggregator-nomenclature-updated", (event) => {
    const updated = event?.detail;
    if (!updated?.id || !rows.length) return;
    let changed = false;
    for (const row of rows) {
      if (row.productId !== updated.id) continue;
      if (typeof updated.name === "string" && updated.name && row.name !== updated.name) {
        row.name = updated.name;
        changed = true;
      }
      if (!updated.isService && typeof updated.article === "string" && row.article !== updated.article) {
        row.article = updated.article;
        changed = true;
      }
    }
    if (changed) renderTable();
  });

  const ensureInit = async (force = false) => {
    if (initialized && !force) return true;
    if (initPromise && !force) return initPromise;
    initPromise = (async () => {
      setError("");
      try {
        const res = await fetch("/api/customers/vehicle-parts-init", {
          cache: "no-store",
          signal: AbortSignal.timeout(30_000),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить справочник автомобилей из 1С.");
        brands = Array.isArray(payload?.brands) ? payload.brands : [];
        priceTypes = Array.isArray(payload?.priceTypes) ? payload.priceTypes : [];
        defaultPriceTypeId = payload?.defaultPriceTypeId || priceTypes[0]?.id || "";
        brandCombo.setOptions(
          brands.map((b) => ({ id: b.id, name: b.name, synonyms: b.synonyms || "" })),
          selectedBrandId,
          selectedBrandName,
        );
        if (!selectedPriceTypeId && defaultPriceTypeId) {
          selectedPriceTypeId = defaultPriceTypeId;
        }
        const activePrice = priceTypes.find((p) => p.id === selectedPriceTypeId);
        selectedPriceTypeName = activePrice?.name || "";
        priceSelect.setOptions(
          priceTypes.map((p) => ({ value: p.id, label: p.name })),
          selectedPriceTypeId,
        );
        initialized = true;
        setError("");
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось загрузить справочник автомобилей.");
        return false;
      } finally {
        initPromise = null;
      }
    })();
    return initPromise;
  };

  const loadModelsForBrand = async (brandId) => {
    if (!brandId) return [];
    if (modelsByBrand.has(brandId)) {
      const cached = modelsByBrand.get(brandId);
      if (selectedBrandId === brandId) {
        modelCombo.setOptions(cached, selectedModelId, selectedModelName);
        modelCombo.setDisabled(false);
      }
      return cached;
    }
    modelCombo.setDisabled(true);
    try {
      const res = await fetch(`/api/customers/vehicle-options?kind=model&brandId=${encodeURIComponent(brandId)}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить модели.");
      const list = Array.isArray(payload?.items) ? payload.items : [];
      modelsByBrand.set(brandId, list);
      if (selectedBrandId === brandId) {
        modelCombo.setOptions(list, selectedModelId, selectedModelName);
        modelCombo.setDisabled(false);
      }
      return list;
    } catch {
      if (selectedBrandId === brandId) {
        modelCombo.setOptions([], "", "");
        modelCombo.setDisabled(false);
      }
      return [];
    }
  };

  const runSearch = async ({ reset = true, prepend = false, tail = false, selectEdge = "" } = {}) => {
    if (!selectedBrandId) {
      setError("Сначала выберите марку автомобиля.");
      brandCombo.input?.focus();
      return;
    }
    if (!reset && prepend && (!inTailMode || !hasPrev)) return;
    if (!reset && !prepend && (inTailMode || !hasMore)) return;
    activeController?.abort();
    const ctrl = new AbortController();
    activeController = ctrl;
    loading = true;
    searchBtn.disabled = true;
    loadMoreBtn.disabled = true;
    const useTail = reset ? Boolean(tail) : inTailMode;
    const offset = reset ? 0 : rows.length;
    if (reset) {
      inTailMode = useTail;
      hasPrev = false;
      hasMore = false;
      rows = [];
      selectedKeys.clear();
      anchorKey = null;
      loadMoreBtn.hidden = true;
      loadMoreStatus.hidden = true;
      setError("");
      renderTable();
    } else {
      loadMoreBtn.hidden = true;
      loadMoreStatus.textContent = prepend ? "Подгружаем предыдущие записи…" : "Подгружаем ещё записи…";
      loadMoreStatus.hidden = false;
    }
    try {
      const params = new URLSearchParams();
      params.set("brandId", selectedBrandId);
      if (selectedModelId) params.set("modelId", selectedModelId);
      const q = queryInput.value.trim();
      if (q) params.set("query", q);
      if (selectedPriceTypeId) params.set("priceTypeId", selectedPriceTypeId);
      const dateFrom = computeDateFrom(selectedPeriod);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (useTail) params.set("tail", "1");
      params.set("offset", String(offset));
      params.set("limit", String(PAGE_SIZE));

      const res = await fetch(`/api/customers/vehicle-parts-sales?${params}`, {
        cache: "no-store",
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(45_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!res.ok) throw new Error(payload?.message || "Не удалось выполнить поиск по авто.");
      const nextItems = Array.isArray(payload?.items) ? payload.items : [];
      const preserveScroll = prepend
        ? { prevScrollHeight: scrollWrap.scrollHeight, prevScrollTop: scrollWrap.scrollTop }
        : null;
      if (reset) {
        rows = nextItems;
      } else if (prepend) {
        rows = [...nextItems, ...rows];
      } else {
        rows = [...rows, ...nextItems];
      }
      if (inTailMode) {
        hasMore = false;
        hasPrev = Boolean(payload?.hasMore);
      } else {
        hasMore = Boolean(payload?.hasMore);
        hasPrev = false;
      }
      hideArticles = Boolean(payload?.hideArticles);
      canOpenProductCards = payload?.canOpenProductCards !== false;
      if (payload?.priceTypeName) selectedPriceTypeName = payload.priceTypeName;
      loading = false;
      setError("");
      renderTable({ preserveScroll, skipAutoLoad: Boolean(selectEdge) });
      if (rows.length) {
        if (selectEdge === "end") selectRowAtIndex(rows.length - 1, "end");
        else if (selectEdge === "start") selectRowAtIndex(0, "start");
      }
      if (selectEdge) requestAnimationFrame(() => maybeTriggerAutoLoadMore());
    } catch (err) {
      if (ctrl.signal.aborted) return;
      loading = false;
      loadMoreStatus.hidden = true;
      if (!reset && (hasMore || hasPrev)) loadMoreBtn.hidden = false;
      setError(err instanceof Error ? err.message : "Не удалось выполнить поиск по авто.");
      if (reset) renderTable();
    } finally {
      if (activeController === ctrl) {
        loading = false;
        searchBtn.disabled = false;
        loadMoreBtn.disabled = false;
        loadMoreStatus.hidden = true;
      }
    }
  };

  filterBar.addEventListener("submit", (event) => {
    event.preventDefault();
    void runSearch({ reset: true });
  });

  const openForVehicle = async ({ brandName = "", modelName = "", query = "" } = {}) => {
    onActivate?.();
    const ok = await ensureInit();
    if (!ok) return;
    if (query) queryInput.value = query;
    const norm = (s) => String(s || "").trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
    if (brandName) {
      const target = norm(brandName);
      const foundBrand = brands.find((b) => norm(b.name) === target || norm(b.name).includes(target) || target.includes(norm(b.name)));
      if (foundBrand) {
        selectedBrandId = foundBrand.id;
        selectedBrandName = foundBrand.name;
        selectedModelId = "";
        selectedModelName = "";
        brandCombo.setOptions(
          brands.map((b) => ({ id: b.id, name: b.name, synonyms: b.synonyms || "" })),
          selectedBrandId,
          selectedBrandName,
        );
        const models = await loadModelsForBrand(foundBrand.id);
        if (modelName) {
          const mTarget = norm(modelName);
          const foundModel = models.find((m) => norm(m.name) === mTarget || norm(m.name).includes(mTarget) || mTarget.includes(norm(m.name)));
          if (foundModel) {
            selectedModelId = foundModel.id;
            selectedModelName = foundModel.name;
            modelCombo.setOptions(models, selectedModelId, selectedModelName);
          }
        }
        await runSearch({ reset: true });
      }
    }
  };

  const api = {
    setActive(isActive, options = {}) {
      active = Boolean(isActive);
      if (!active) {
        incomingPopover.close();
        return;
      }
      void ensureInit().then((ok) => {
        if (ok && selectedBrandId && !options?.skipSectionRefresh && !loading) {
          void runSearch({ reset: true });
        }
      });
    },
    openForVehicle,
  };

  window.__aggregatorVehiclePartsBridge = api;
  renderTable();
  return api;
}
