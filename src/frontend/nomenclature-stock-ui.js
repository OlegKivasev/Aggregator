import { createNomenclatureNavigation } from "./nomenclature-navigation.js?v=dg-nom-2";
import { createStockTable, DEFAULT_STOCK_COLUMN_ORDER, DEFAULT_STOCK_HIDDEN_COLUMNS } from "./nomenclature-stock-table.js?v=row-sel-3";
import { createListNavCluster, createMoreMenuButton, openColumnOrderDialog, isPcDesktopWorkspace, ICONS } from "./onec-ui-kit.js?v=dg-kit-29";
import { createNomenclatureInterchangeableDialog } from "./nomenclature-interchangeable-dialog.js?v=interchangeable-1";
import { createNomenclatureBulkEditDialog } from "./nomenclature-bulk-edit-dialog.js?v=brand-edit-1";
import { createNomenclatureBulkRenameDialog } from "./nomenclature-bulk-rename-dialog.js?v=bulk-rename-3";
import { createNomenclatureOemImportDialog, copyOemAiPrompt } from "./nomenclature-oem-import-dialog.js?v=oem-import-1";
import { createCartToast } from "./cart-toast.js";
import { createNomenclatureExportDialog, summarizeSelectionStock } from "./nomenclature-export-dialog.js?v=nom-export-1";
import { createNomenclatureOilImportDialog } from "./nomenclature-oil-import-dialog.js?v=oil-import-2";
import { createNomenclatureMergeDialog } from "./nomenclature-merge-dialog.js?v=hid-scan-1";
import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js?v=oil-3";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { openProductCard } from "./product-card.js?v=pcard-redesign-3";
import { clearAllDockedCards } from "./nomenclature-card-dock.js?v=dw-1";
import { parseOilQueryTokens, SAE_PRESETS } from "./oil-specs.js?v=oil-5";

const stockDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Samara", year: "numeric", month: "2-digit", day: "2-digit" });
const readPeriod = (prefix) => Object.fromEntries(["enabled", "values", "from", "to", "source"].map(
  (key) => [key, document.querySelector(`#nomenclature-${prefix}-${key}`)],
));

export function bootstrapNomenclatureStock({ productPricing } = {}) {
  const status = document.querySelector("#nomenclature-stock-status");
  const table = document.querySelector("#nomenclature-stock-table");
  const refresh = document.querySelector("#nomenclature-stock-refresh");
  const input = document.querySelector("#nomenclature-stock-query");
  const form = document.querySelector("#nomenclature-stock-search");
  const sentinel = document.querySelector("#nomenclature-stock-sentinel");
  const progress = document.querySelector("#nomenclature-stock-progress");
  const loading = document.querySelector("#nomenclature-stock-loading");
  const moreLoading = document.querySelector("#nomenclature-stock-more-loading");
  const retry = document.querySelector("#nomenclature-stock-retry");
  const statistics = document.querySelector("#nomenclature-stock-statistics");
  const stockBar = document.querySelector("#nomenclature-stock-bar");
  const selectModeButton = document.querySelector("#nomenclature-select-mode");
  const selectionActions = document.querySelector("#nomenclature-selection-actions");
  const mergeProductsButton = document.querySelector("#nomenclature-merge-products");
  const makeInterchangeableButton = document.querySelector("#nomenclature-make-interchangeable");
  const bulkEditButton = document.querySelector("#nomenclature-bulk-edit");
  const bulkRenameButton = document.querySelector("#nomenclature-bulk-rename");
  const bulkOemImportButton = document.querySelector("#nomenclature-bulk-oem-import");
  const clearSelectionButton = document.querySelector("#nomenclature-clear-selection");
  const showOemToast = createCartToast(document.body);
  const createProductButton = document.querySelector("#nomenclature-create-open");
  const oilImportOpenButton = document.querySelector("#nomenclature-oil-import-open");

  const availabilityEnabled = document.querySelector("#nomenclature-availability-enabled");
  const availability = document.querySelector("#nomenclature-availability");
  const receipts = readPeriod("receipt");
  const sales = readPeriod("sale");
  const ordered = readPeriod("ordered");
  const salesCount = readPeriod("sales-count");
  const salesCountHeading = document.querySelector("#nomenclature-sales-count-heading");
  const receiptsCountHeading = document.querySelector("#nomenclature-receipts-count-heading");
  const salesCountError = document.querySelector("#nomenclature-sales-count-error");
  const purchaseRecommendationEnabled = document.querySelector("#nomenclature-purchase-recommendation-enabled");
  const purchaseRecommendationHeading = document.querySelector("#nomenclature-purchase-recommendation-heading");
  const oemEnabled = document.querySelector("#nomenclature-oem-enabled");
  const oemValues = document.querySelector("#nomenclature-oem-values");
  const oemPresence = document.querySelector("#nomenclature-oem-presence");
  const oemFilterBrand = document.querySelector("#nomenclature-oem-filter-brand");
  const filterSummary = document.querySelector("#nomenclature-filter-summary");
  let previousStockFilter;
  let defaultDay;
  const priceEnabled = document.querySelector("#nomenclature-price-enabled");
  const priceType = document.querySelector("#nomenclature-price-type");
  const priceHeading = document.querySelector("#nomenclature-stock-price-heading");
  const priceLabel = document.querySelector("#nomenclature-stock-price-label");
  const loadingCell = document.querySelector(".nomenclature-stock-loading-cell");
  const brand = document.querySelector("#nomenclature-oem-brand");
  const oilApprovedToggle = document.querySelector("#nomenclature-oil-approved");
  const oilBar = document.querySelector("#nomenclature-oil-bar");
  const settings = document.querySelector("#nomenclature-search-settings");
  const menu = document.querySelector("#nomenclature-search-menu");
  let searchMode = "text";
  let oilApprovedOnly = false;
  let navigationLoaded = false;
  let requestNavigation = true;
  const queries = { text: "", oem: "", oil: "" };
  const navigation = createNomenclatureNavigation(() => { query = normalize(input.value); restart(); });
  let totalCount;
  priceEnabled.disabled = true;
  let selectionCount = 0;
  let selectionMode = false;
  const paintSelectMode = () => {
    if (!selectModeButton) return;
    selectModeButton.classList.toggle("is-active", selectionMode);
    selectModeButton.setAttribute("aria-pressed", String(selectionMode));
    selectModeButton.textContent = selectionMode
      ? (selectionCount > 0 ? `Готово (${selectionCount.toLocaleString("ru-RU")})` : "Готово")
      : "Выбрать несколько";
  };
  const stockFiltersStorageKey = "autoservice.nomenclature.filters.v1";
  let restoringSavedFilters = false;
  let pendingSavedPriceType = "";
  const saveNomenclatureFilters = () => {
    if (restoringSavedFilters) return;
    try {
      sessionStorage.setItem(stockFiltersStorageKey, JSON.stringify({
        searchMode,
        query: input.value,
        queries,
        oilApprovedOnly,
        availabilityEnabled: availabilityEnabled.checked,
        availability: availability.value,
        priceEnabled: priceEnabled.checked,
        priceType: priceType.value || pendingSavedPriceType,
        oemEnabled: oemEnabled.checked,
        oemPresence: oemPresence.value,
        oemFilterBrand: oemFilterBrand.value,
        oemBrand: brand.value,
        purchaseRecommendationEnabled: Boolean(purchaseRecommendationEnabled?.checked),
        receipts: { enabled: receipts.enabled.checked, from: receipts.from.value, to: receipts.to.value },
        sales: { enabled: sales.enabled.checked, from: sales.from.value, to: sales.to.value },
        ordered: { enabled: ordered.enabled.checked, from: ordered.from.value, to: ordered.to.value, source: ordered.source.value },
        salesCount: { enabled: salesCount.enabled.checked, from: salesCount.from.value, to: salesCount.to.value },
        sortField,
        sortDirection,
      }));
    } catch { /* ignore storage errors */ }
  };
  const restoreNomenclatureFilters = () => {
    try {
      const raw = sessionStorage.getItem(stockFiltersStorageKey);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;
      restoringSavedFilters = true;
      if (saved.queries && typeof saved.queries === "object") {
        for (const k of ["text", "oem", "oil"]) {
          if (typeof saved.queries[k] === "string") queries[k] = saved.queries[k];
        }
      }
      if (saved.searchMode === "oem" || saved.searchMode === "oil" || saved.searchMode === "text") {
        searchMode = saved.searchMode;
        form.dataset.searchMode = searchMode;
      }
      if (typeof saved.query === "string") input.value = saved.query;
      if (typeof saved.oilApprovedOnly === "boolean") {
        oilApprovedOnly = saved.oilApprovedOnly;
        if (oilApprovedToggle) {
          oilApprovedToggle.checked = oilApprovedOnly;
          oilApprovedToggle.setAttribute("aria-pressed", String(oilApprovedOnly));
        }
      }
      if (typeof saved.availabilityEnabled === "boolean") availabilityEnabled.checked = saved.availabilityEnabled;
      if (typeof saved.availability === "string" && saved.availability) availability.value = saved.availability;
      availability.disabled = !availabilityEnabled.checked;
      if (typeof saved.priceEnabled === "boolean") priceEnabled.checked = saved.priceEnabled;
      if (typeof saved.priceType === "string" && saved.priceType) {
        pendingSavedPriceType = saved.priceType;
        if ([...priceType.options].some((o) => o.value === saved.priceType)) priceType.value = saved.priceType;
      }
      priceType.disabled = !priceEnabled.checked;
      if (typeof saved.oemEnabled === "boolean") oemEnabled.checked = saved.oemEnabled;
      if (typeof saved.oemPresence === "string") oemPresence.value = saved.oemPresence;
      if (typeof saved.oemFilterBrand === "string") oemFilterBrand.value = saved.oemFilterBrand;
      if (typeof saved.oemBrand === "string") brand.value = saved.oemBrand;
      oemValues.hidden = !oemEnabled.checked;
      if (purchaseRecommendationEnabled && typeof saved.purchaseRecommendationEnabled === "boolean") {
        purchaseRecommendationEnabled.checked = saved.purchaseRecommendationEnabled;
      }
      for (const [key, period] of [["receipts", receipts], ["sales", sales], ["ordered", ordered], ["salesCount", salesCount]]) {
        const sp = saved[key];
        if (sp && typeof sp === "object") {
          if (typeof sp.enabled === "boolean") period.enabled.checked = sp.enabled;
          if (typeof sp.from === "string" && sp.from) period.from.value = sp.from;
          if (typeof sp.to === "string" && sp.to) period.to.value = sp.to;
          if (period.source && typeof sp.source === "string" && sp.source) period.source.value = sp.source;
          period.values.hidden = !period.enabled.checked;
        }
      }
      if (typeof saved.sortField === "string" && saved.sortField) sortField = saved.sortField;
      if (saved.sortDirection === "asc" || saved.sortDirection === "desc") sortDirection = saved.sortDirection;
      query = normalize(input.value);
    } catch {
      // ignore corrupted storage
    } finally {
      restoringSavedFilters = false;
    }
  };
  const stockColumnsStorageKey = "nomenclature-stock-columns-v1";
  const stockColumnDefs = [
    { id: "name", name: "Наименование", locked: true },
    { id: "article", name: "Артикул" },
    { id: "barcode", name: "Штрихкод" },
    { id: "quantity", name: "Остаток" },
    { id: "incoming", name: "К поступлению" },
    { id: "receiptsCount", name: "Количество поступлений" },
    { id: "price", name: "Цена" },
    { id: "salesCount", name: "Количество продаж" },
    { id: "purchaseRecommendation", name: "К закупке" },
  ];
  const loadSavedColumnConfig = () => {
    const empty = {
      order: [...DEFAULT_STOCK_COLUMN_ORDER],
      hiddenIds: [...DEFAULT_STOCK_HIDDEN_COLUMNS],
      widths: {},
      labels: {},
      stretch: {},
    };
    if (!isPcDesktopWorkspace()) return empty;
    try {
      const raw = localStorage.getItem(stockColumnsStorageKey);
      if (!raw) return empty;
      const parsed = JSON.parse(raw);
      return {
        order: Array.isArray(parsed?.order) ? parsed.order : [...DEFAULT_STOCK_COLUMN_ORDER],
        hiddenIds: Array.isArray(parsed?.hiddenIds) ? parsed.hiddenIds : [...DEFAULT_STOCK_HIDDEN_COLUMNS],
        widths: parsed?.widths && typeof parsed.widths === "object" ? parsed.widths : {},
        labels: parsed?.labels && typeof parsed.labels === "object" ? parsed.labels : {},
        stretch: parsed?.stretch && typeof parsed.stretch === "object" ? parsed.stretch : {},
      };
    } catch {
      return empty;
    }
  };
  const saveColumnConfig = (cfg) => {
    try { localStorage.setItem(stockColumnsStorageKey, JSON.stringify(cfg)); } catch { /* ignore storage errors */ }
  };
  const qtyStatFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
  const paintStatistics = () => {
    let selectedSuffix = "";
    if (selectionCount > 0 && renderer) {
      const st = summarizeSelectionStock(renderer.getSelectedProducts());
      selectedSuffix = ` (на складе: ${qtyStatFormat.format(st.ownStock)}, замен/аналогов: ${qtyStatFormat.format(st.replacementStock)}, всего: ${qtyStatFormat.format(st.totalWithReplacements)})`;
    }
    statistics.textContent = `Всего строк: ${totalCount === undefined ? "—" : totalCount.toLocaleString("ru-RU")}; Выделено: ${selectionCount.toLocaleString("ru-RU")}${selectedSuffix}`;
    const canAct = selectionCount >= 2;
    if (stockBar) stockBar.classList.toggle("has-selection", canAct || selectionMode);
    if (selectionActions) selectionActions.hidden = !canAct;
    if (mergeProductsButton) {
      mergeProductsButton.disabled = !canAct;
      mergeProductsButton.textContent = canAct
        ? `Объединить в одну (${selectionCount.toLocaleString("ru-RU")})`
        : "Объединить в одну";
    }
    if (makeInterchangeableButton) {
      makeInterchangeableButton.disabled = !canAct;
      makeInterchangeableButton.textContent = canAct
        ? `Сделать взаимозаменяемыми (${selectionCount.toLocaleString("ru-RU")})`
        : "Сделать взаимозаменяемыми";
    }
    if (bulkEditButton) {
      bulkEditButton.disabled = !canAct;
      bulkEditButton.textContent = canAct
        ? `Изменить бренд / категорию (${selectionCount.toLocaleString("ru-RU")})`
        : "Изменить бренд / категорию";
    }
    if (bulkRenameButton) {
      bulkRenameButton.disabled = !canAct;
      bulkRenameButton.textContent = canAct
        ? `Массово переименовать (${selectionCount.toLocaleString("ru-RU")})`
        : "Массово переименовать";
    }
    if (bulkOemImportButton) {
      bulkOemImportButton.disabled = !canAct;
      bulkOemImportButton.textContent = canAct
        ? `Загрузить OEM из TXT (${selectionCount.toLocaleString("ru-RU")})`
        : "Загрузить OEM из TXT";
    }
    paintSelectMode();
  };
  let interchangeableDialog;
  let mergeDialog;
  let bulkEditDialog;
  let bulkRenameDialog;
  let oemImportDialog;
  const exportDialog = createNomenclatureExportDialog();
  const renderer = createStockTable(
    document.querySelector("#nomenclature-stock-rows"),
    document.querySelector("#nomenclature-stock-before"),
    document.querySelector("#nomenclature-stock-after"),
    (count) => { selectionCount = count; paintStatistics(); },
    (products) => interchangeableDialog?.open(products),
    (products) => mergeDialog?.open(products),
    (products) => bulkEditDialog?.open(products),
    productPricing,
    (products) => bulkRenameDialog?.open(products),
    (products) => exportDialog.open(products, { sourceLabel: "Выделенные позиции" }),
    (products) => oemImportDialog?.open(products),
  );
  renderer.setColumnConfig(loadSavedColumnConfig());
  document.addEventListener("aggregator-desktop-workspace-changed", () => {
    renderer.setColumnConfig(loadSavedColumnConfig());
  });
  if (stockBar) {
    const navCluster = createListNavCluster({
      onTop: () => renderer.navigate("top"),
      onUp: () => renderer.navigate("up"),
      onDown: () => renderer.navigate("down"),
      onEnd: () => renderer.navigate("end"),
    });
    navCluster.el.classList.add("dg-nom-nav-cluster");
    stockBar.append(navCluster.el);
  }
  if (refresh) {
    const moreBtn = createMoreMenuButton({
      id: "nomenclature-stock-more",
      className: "dg-nom-more-menu",
      onRefresh: () => { navigationLoaded = false; query = normalize(input.value); restart(); },
      items: () => {
        const selectedProducts = renderer.getSelectedProducts();
        const allProducts = renderer.getAllProducts();
        const exportList = selectedProducts.length > 0 ? selectedProducts : allProducts;
        return [
          {
            label: "Настройка столбцов",
            icon: ICONS.columns,
            onClick: () => {
              const cfg = renderer.getColumnConfig();
              const defMap = new Map(stockColumnDefs.map((d) => [d.id, d]));
              const items = cfg.order.map((id) => defMap.get(id)).filter(Boolean);
              const initialCfg = renderer.getColumnConfig();
              openColumnOrderDialog({
                title: "Настройка столбцов номенклатуры",
                items,
                defaultItems: stockColumnDefs,
                hiddenIds: initialCfg.hiddenIds,
                defaultHiddenIds: DEFAULT_STOCK_HIDDEN_COLUMNS,
                widths: initialCfg.widths,
                labels: initialCfg.labels,
                stretch: initialCfg.stretch,
                onPreview: (payload) => {
                  if (!payload) return;
                  renderer.setColumnConfig({
                    order: Array.isArray(payload.order) ? payload.order : initialCfg.order,
                    hiddenIds: Array.isArray(payload.hidden) ? payload.hidden : [],
                    widths: payload.widths || {},
                    labels: payload.labels || {},
                    stretch: payload.stretch || {},
                  });
                },
                onCancel: () => {
                  renderer.setColumnConfig(initialCfg);
                },
                onApply: (payload) => {
                  const nextCfg = {
                    order: Array.isArray(payload?.order) ? payload.order : initialCfg.order,
                    hiddenIds: Array.isArray(payload?.hidden) ? payload.hidden : [],
                    widths: payload?.widths || {},
                    labels: payload?.labels || {},
                    stretch: payload?.stretch || {},
                  };
                  saveColumnConfig(nextCfg);
                  renderer.setColumnConfig(nextCfg);
                },
              });
            },
          },
          {
            label: selectedProducts.length > 0
              ? `Экспорт в Excel (${selectedProducts.length.toLocaleString("ru-RU")})`
              : (allProducts.length > 0 ? `Экспорт в Excel (все ${allProducts.length.toLocaleString("ru-RU")})` : "Экспорт в Excel"),
            icon: ICONS.doc,
            disabled: exportList.length < 1,
            onClick: () => {
              if (exportList.length >= 1) {
                exportDialog.open(exportList, {
                  sourceLabel: selectedProducts.length > 0 ? "Выделенные позиции" : "Загруженные позиции",
                });
              }
            },
          },
          {
            label: selectedProducts.length > 0
              ? `Массовое переименование (${selectedProducts.length.toLocaleString("ru-RU")})`
              : "Массовое переименование (выделите строки)",
            icon: ICONS.pencil,
            disabled: selectedProducts.length < 1,
            onClick: () => {
              if (selectedProducts.length >= 1) bulkRenameDialog?.open(selectedProducts);
            },
          },
          {
            label: selectedProducts.length > 0
              ? `Загрузить OEM из TXT (${selectedProducts.length.toLocaleString("ru-RU")})`
              : "Загрузить OEM из TXT (выделите строки)",
            icon: ICONS.doc,
            disabled: selectedProducts.length < 1,
            onClick: () => {
              if (selectedProducts.length >= 1) oemImportDialog?.open(selectedProducts);
            },
          },
          {
            label: "Скопировать промпт OEM для ИИ",
            icon: ICONS.copy,
            onClick: () => {
              void copyOemAiPrompt(showOemToast);
            },
          },
        ];
      },
    });
    refresh.insertAdjacentElement("afterend", moreBtn);
  }
  const exitSelectionMode = () => {
    if (!selectionMode) return;
    selectionMode = false;
    renderer.setSelectionMode(false);
    paintStatistics();
  };
  interchangeableDialog = createNomenclatureInterchangeableDialog({
    onLinked() {
      renderer.clearSelection();
      exitSelectionMode();
      if (active) {
        query = normalize(input.value);
        restart();
      }
    },
  });
  mergeDialog = createNomenclatureMergeDialog({
    onMerged() {
      renderer.clearSelection();
      exitSelectionMode();
      if (active) {
        query = normalize(input.value);
        restart();
      }
    },
  });
  bulkEditDialog = createNomenclatureBulkEditDialog({
    onUpdated() {
      renderer.clearSelection();
      exitSelectionMode();
      if (active) {
        query = normalize(input.value);
        restart();
      }
    },
  });
  bulkRenameDialog = createNomenclatureBulkRenameDialog({
    onUpdated() {
      renderer.clearSelection();
      exitSelectionMode();
      if (active) {
        query = normalize(input.value);
        restart();
      }
    },
  });
  oemImportDialog = createNomenclatureOemImportDialog({
    onApplied() {
      renderer.clearSelection();
      exitSelectionMode();
      if (active && loaded) {
        navigationLoaded = false;
        query = normalize(input.value);
        restart();
      } else if (!active) {
        loaded = false;
      }
    },
  });
  document.addEventListener("brand-renamed", () => {
    if (!active) loaded = false;
    else if (loaded) { query = normalize(input.value); restart(); }
  });
  const oilImportDialog = createNomenclatureOilImportDialog({
    onApplied() {
      if (active && loaded) {
        query = normalize(input.value);
        restart();
      } else if (!active) {
        loaded = false;
      }
    },
  });
  createProductButton?.addEventListener("click", () => {
    openCreateNomenclatureDialog({
      initialQuery: input?.value?.trim() || "",
      apiBase: "/api/nomenclature",
      trigger: createProductButton,
      onCreated(created) {
        if (active && loaded) {
          query = normalize(input.value);
          restart();
        } else if (!active) {
          loaded = false;
        }
        if (created?.id) {
          openProductCard(created, createProductButton, `/api/nomenclature/products/${encodeURIComponent(created.id)}`);
        }
      },
      onOpenExisting(existing) {
        if (existing?.id) {
          openProductCard(existing, createProductButton, `/api/nomenclature/products/${encodeURIComponent(existing.id)}`);
        }
      },
    });
  });
  oilImportOpenButton?.addEventListener("click", () => {
    oilImportDialog.open(oilImportOpenButton);
  });
  selectModeButton?.addEventListener("click", () => {
    selectionMode = !selectionMode;
    renderer.setSelectionMode(selectionMode);
    if (!selectionMode && selectionCount === 1) renderer.clearSelection();
    paintStatistics();
  });
  mergeProductsButton?.addEventListener("click", () => {
    const selectedProducts = renderer.getSelectedProducts();
    if (selectedProducts.length >= 2) mergeDialog.open(selectedProducts, mergeProductsButton);
  });
  makeInterchangeableButton?.addEventListener("click", () => {
    const selectedProducts = renderer.getSelectedProducts();
    if (selectedProducts.length >= 2) interchangeableDialog.open(selectedProducts, makeInterchangeableButton);
  });
  bulkEditButton?.addEventListener("click", () => {
    const selectedProducts = renderer.getSelectedProducts();
    if (selectedProducts.length >= 2) bulkEditDialog.open(selectedProducts, bulkEditButton);
  });
  bulkRenameButton?.addEventListener("click", () => {
    const selectedProducts = renderer.getSelectedProducts();
    if (selectedProducts.length >= 1) bulkRenameDialog.open(selectedProducts, bulkRenameButton);
  });
  bulkOemImportButton?.addEventListener("click", () => {
    const selectedProducts = renderer.getSelectedProducts();
    if (selectedProducts.length >= 1) oemImportDialog.open(selectedProducts, bulkOemImportButton);
  });
  clearSelectionButton?.addEventListener("click", () => {
    renderer.clearSelection();
    exitSelectionMode();
  });
  let active = false;
  let loaded = false;
  let savedScrollY = 0;
  let pendingRestoreScrollTop = null;
  let controller;
  let generation = 0;
  let query = "";
  let timer;
  let prefetchTimer;
  let busy = false;
  let blocked = false;
  let nextCursor = null;
  let bufferedPage;
  let total = 0;
  let sortField = "id";
  let sortDirection = "asc";
  const sortButtons = [...document.querySelectorAll("[data-nomenclature-sort]")];
  const identities = new Set();
  const cursors = new Set();
  const normalize = (value) => value.normalize("NFC").trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");
  const stop = () => { generation += 1; clearTimeout(timer); timer = undefined; clearTimeout(prefetchTimer); prefetchTimer = undefined; controller?.abort(); controller = undefined; bufferedPage = undefined; busy = false; loading.hidden = true; moreLoading.hidden = true; retry.hidden = true; table.removeAttribute("aria-busy"); };
  const selectedPrice = () => priceEnabled.checked ? priceType.value : "";
  const selectedAvailability = () => availabilityEnabled.checked ? availability.value : "all";
  const showReceiptsCount = () => receipts.enabled.checked && receipts.from.value !== "" && receipts.to.value !== ""
    && receipts.from.value <= receipts.to.value;
  const showSalesCount = () => salesCount.enabled.checked && salesCount.from.value !== "" && salesCount.to.value !== ""
    && salesCount.from.value <= salesCount.to.value;
  const showPurchaseRecommendation = () => Boolean(purchaseRecommendationEnabled?.checked);
  const syncSortHeaders = () => {
    for (const item of sortButtons) {
      const selected = item.dataset.nomenclatureSort === sortField && (sortField !== "price" || !!selectedPrice());
      item.classList.toggle("is-active", selected);
      item.closest("th").setAttribute("aria-sort", selected ? (sortDirection === "asc" ? "ascending" : "descending") : "none");
    }
  };
  const preloadDistance = 2000;
  const nearEnd = () => sentinel.getBoundingClientRect().top < window.innerHeight + preloadDistance;
  const currentOilHighlightKeys = (rawQuery) => {
    if (searchMode !== "oil") return null;
    const tokens = parseOilQueryTokens(rawQuery);
    const set = new Set();
    for (const token of tokens) {
      set.add(token.key);
      for (const k of token.keys) set.add(k);
    }
    return set;
  };
  const renderOilBar = () => {
    if (!oilBar) return;
    oilBar.hidden = searchMode !== "oil";
    if (searchMode !== "oil") {
      oilBar.replaceChildren();
      return;
    }
    const tokens = parseOilQueryTokens(input.value);
    const fragment = document.createDocumentFragment();
    if (!tokens.length) {
      const hint = document.createElement("span");
      hint.className = "nomenclature-oil-bar__hint";
      hint.textContent = "Быстрый выбор вязкости:";
      fragment.append(hint);
      for (const grade of SAE_PRESETS) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "oil-preset-chip";
        chip.textContent = grade;
        chip.addEventListener("click", () => {
          input.value = grade;
          renderOilBar();
          query = normalize(input.value);
          restart();
          input.focus();
        });
        fragment.append(chip);
      }
    } else {
      for (let idx = 0; idx < tokens.length; idx += 1) {
        const token = tokens[idx];
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `oil-query-chip oil-query-chip--${token.kind}${token.atLeast ? " oil-query-chip--range" : ""}`;
        if (token.atLeast && token.expandedLabels?.length) {
          chip.title = token.expandedLabels.length > 1
            ? `${token.label}: ${token.expandedLabels.join(", ")}`
            : `${token.label} (максимальный класс шкалы)`;
        }
        if (token.scaleCodes?.length) {
          chip.dataset.oilScale = token.scaleCodes.join(",");
          chip.classList.add("oil-badge--has-scale");
        }
        chip.setAttribute("aria-label", `Убрать критерий ${token.label}`);
        const textSpan = document.createElement("span");
        textSpan.textContent = token.label;
        const removeSpan = document.createElement("span");
        removeSpan.className = "oil-query-chip__remove";
        removeSpan.setAttribute("aria-hidden", "true");
        removeSpan.textContent = "×";
        chip.append(textSpan, removeSpan);
        chip.addEventListener("click", () => {
          const remaining = tokens.filter((_, i) => i !== idx).map((item) => item.raw || item.label);
          input.value = remaining.join(", ");
          renderOilBar();
          query = normalize(input.value);
          restart();
          input.focus();
        });
        fragment.append(chip);
      }
      if (tokens.length >= 2) {
        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "oil-query-clear";
        clearBtn.textContent = "Очистить";
        clearBtn.addEventListener("click", () => {
          input.value = "";
          renderOilBar();
          query = "";
          restart();
          input.focus();
        });
        fragment.append(clearBtn);
      }
    }
    oilBar.replaceChildren(fragment);
  };
  const buildParameters = (forQuery, forCursor, includeNavigation) => {
    const parameters = new URLSearchParams();
    parameters.set("details", "1"); parameters.set("inventory", "1"); parameters.set("availability", selectedAvailability());
    for (const [prefix, period] of [["receipt", receipts], ["sale", sales], ["ordered", ordered]]) {
      if (!period.enabled.checked) continue;
      parameters.set(prefix + "From", period.from.value);
      parameters.set(prefix + "To", period.to.value);
      parameters.set(prefix + "Source", period.source.value);
    }
    if (showSalesCount()) {
      parameters.set("salesCountFrom", salesCount.from.value);
      parameters.set("salesCountTo", salesCount.to.value);
    }
    if (showPurchaseRecommendation()) {
      parameters.set("purchaseRecommendation", "1");
    }
    if (oemEnabled.checked) {
      parameters.set("oemPresence", oemPresence.value);
      if (oemFilterBrand.value) parameters.set("oemFilterBrand", oemFilterBrand.value);
    }
    parameters.set("searchMode", searchMode); parameters.set("navigation", includeNavigation ? "1" : "0");
    if (navigation.selected.category) parameters.set("category", navigation.selected.category);
    if (navigation.selected.group) parameters.set("group", navigation.selected.group);
    if (searchMode === "oem" && brand.value) parameters.set("oemBrand", brand.value);
    if (searchMode === "oil" && oilApprovedOnly) parameters.set("oilApprovedOnly", "1");
    if (selectedPrice()) parameters.set("priceType", selectedPrice());
    if (forCursor) parameters.set("after", forCursor);
    if (forQuery) parameters.set("q", forQuery);
    if (sortField !== "id") { parameters.set("sort", sortField); parameters.set("direction", sortDirection); }
    return parameters;
  };
  const load = async (first = false) => {
    if (!active || document.hidden || busy || blocked || (!first && !nextCursor)) return;
    if (!first && (sales.enabled.checked || showSalesCount() || showPurchaseRecommendation() || query && searchMode === "text") && !nearEnd()) return;
    // Keep one completed page ahead without downloading the entire catalogue.
    if (bufferedPage && !nearEnd()) return;
    const prepared = bufferedPage;
    bufferedPage = undefined;
    const attempt = generation;
    const abort = new AbortController();
    controller = abort; busy = true;
    progress.textContent = ""; retry.hidden = true;
    if (first) status.textContent = "";
    loading.hidden = !first; moreLoading.hidden = first; table.setAttribute("aria-busy", "true");
    const cursor = prepared?.cursor ?? nextCursor;
    try {
      const parameters = buildParameters(query, cursor, requestNavigation);
      let value = prepared?.value;
      if (!prepared) {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(35_000)]);
        const response = await fetch(`/api/nomenclature/stock${parameters.size ? `?${parameters}` : ""}`, {
          cache: "no-store", signal,
        });
        try { value = await response.json(); }
        catch (error) {
          if (signal.aborted) throw signal.reason;
          if (error instanceof TypeError) throw error;
          throw new Error(response.ok ? "Сервер вернул пустой или неполный ответ. Обновите список."
            : `Сервер не смог загрузить остатки (HTTP ${response.status}). Обновите список.`);
        }
        if (!response.ok) throw new Error(typeof value?.message === "string" ? value.message : "Не удалось загрузить остатки из 1С.");
      }
      if (!value || !Array.isArray(value.products) || value.products.length > 100 || typeof value.hasMore !== "boolean"
        || !Number.isFinite(Date.parse(value.receivedAt)) || (value.hasMore ? value.products.length !== 100
          || typeof value.nextCursor !== "string" || value.nextCursor.length > 8192
          || !value.nextCursor || value.nextCursor === cursor || cursors.has(value.nextCursor) : value.nextCursor !== null)
        || value.products.some((item) => !item || typeof item.id !== "string" || identities.has(item.id)
          || typeof item.name !== "string" || typeof item.article !== "string"
          || typeof item.quantity !== "number" || !Number.isFinite(item.quantity)
          || showSalesCount() && !Number.isFinite(item.salesCount)
          || showPurchaseRecommendation() && (!Number.isFinite(item.purchaseRecommendation) || item.purchaseRecommendation < 0)
          || !item.incoming || ![item.incoming.original, item.incoming.replacement].every((count) => Number.isFinite(count) && count >= 0)
          || selectedAvailability() === "available" && item.quantity <= 0 || selectedAvailability() === "absent" && item.quantity > 0
          || selectedPrice() && (item.price === undefined || item.price !== null && (typeof item.price.amount !== "number" || !Number.isFinite(item.price.amount)
            || item.price.amount < 0 || typeof item.price.currency !== "string" || !/^[A-Z]{3}$/.test(item.price.currency))))
        || first && (!Number.isSafeInteger(value.totalCount) || value.totalCount < value.products.length || !Array.isArray(value.priceTypes)
          || value.priceTypes.some((item) => !item || typeof item.id !== "string" || typeof item.name !== "string"))
        || new Set(value.products.map((item) => item.id)).size !== value.products.length) {
        throw new Error("Получен некорректный список остатков. Обновите список.");
      }
      if (attempt !== generation || !active) return;
      if (!first && !nearEnd()) { bufferedPage = { value, cursor }; return; }
      if (first) {
        loaded = true;
        if (requestNavigation) {
          navigation.update(value.navigation);
          for (const [select, label] of [[brand, "Все бренды OEM"], [oemFilterBrand, "Все марки"]]) {
            const selection = select.selectedOptions[0];
            const selectedBrand = selection?.value;
            select.replaceChildren(new Option(label, ""), ...value.navigation.oemBrands.map((item) => new Option(item.name, item.id)));
            if (selectedBrand) {
              if (!value.navigation.oemBrands.some((item) => item.id === selectedBrand)) select.append(selection);
              select.value = selectedBrand;
            }
          }
          navigationLoaded = true;
        }
        totalCount = value.totalCount;
        const previous = priceType.value;
        const options = value.priceTypes.map((item) => { const option = document.createElement("option"); option.value = item.id; option.textContent = item.name; return option; });
        priceType.replaceChildren(...options);
        if (value.priceTypes.some((item) => item.id === previous)) priceType.value = previous;
        priceEnabled.disabled = options.length === 0;
        priceType.disabled = !priceEnabled.checked || !options.length;
        paintStatistics();
      }
      for (const item of value.products) identities.add(item.id);
      if (cursor) cursors.add(cursor);
      total += value.products.length;
      nextCursor = value.nextCursor;
      table.hidden = false;
      table.querySelector("table").setAttribute("aria-rowcount", value.hasMore ? "-1" : String(total + 1));
      renderer.append(value.products);
      if (first && pendingRestoreScrollTop !== null) {
        const targetTop = pendingRestoreScrollTop;
        pendingRestoreScrollTop = null;
        requestAnimationFrame(() => {
          if (attempt !== generation || !active || document.hidden) return;
          const splitPane = table.closest("[data-dw-pane]");
          if (splitPane) splitPane.scrollTop = targetTop;
          else window.scrollTo(0, targetTop);
          renderer.sync();
        });
      }
      status.textContent = total ? "" : "Товары не найдены.";
      status.dataset.tone = "notice";
      progress.textContent = "";
      progress.dataset.tone = "notice";
    } catch (error) {
      if (attempt !== generation || !active) return;
      blocked = true;
      const message = error?.name === "TimeoutError" ? "1С не ответила вовремя. Повторите загрузку."
        : error instanceof TypeError ? "Соединение с агрегатором прервано. Повторите загрузку."
          : error instanceof Error ? error.message : "Не удалось загрузить остатки из 1С.";
      const feedback = first ? status : progress;
      feedback.textContent = message;
      feedback.dataset.tone = "error";
      retry.hidden = first;
    } finally {
      if (attempt === generation && active) {
        controller = undefined; busy = false; loading.hidden = true; moreLoading.hidden = true; table.removeAttribute("aria-busy");
        if (nextCursor && !blocked) {
          if (nearEnd()) void load();
          else prefetchTimer = setTimeout(() => {
            prefetchTimer = undefined;
            if (attempt === generation && active && nextCursor && !blocked && !busy) void load();
          }, 350);
        }
      }
    }
  };
  let lastRestartAt = 0;
  const restart = ({ preserveScrollTop = null } = {}) => {
    lastRestartAt = Date.now();
    saveNomenclatureFilters();
    const today = stockDay.format(new Date());
    if (!defaultDay || receipts.from.value === defaultDay && receipts.to.value === defaultDay) {
      receipts.from.value = today;
      receipts.to.value = today;
    }
    if (!defaultDay || sales.from.value === defaultDay && sales.to.value === defaultDay) {
      sales.from.value = today;
      sales.to.value = today;
    }
    if (!defaultDay || ordered.from.value === defaultDay && ordered.to.value === defaultDay) {
      ordered.from.value = today;
      ordered.to.value = today;
    }
    defaultDay = today;
    filterSummary.textContent = [
      selectedAvailability() === "available" ? "В наличии" : selectedAvailability() === "absent" ? "Отсутствуют" : "Все остатки",
      receipts.enabled.checked ? "Поступления" : "",
      showPurchaseRecommendation() ? "Рекомендации по закупке" : "",
      sales.enabled.checked ? "Продажи" : "",
      ordered.enabled.checked ? "Заказанные" : "",
      showSalesCount() ? "Количество продаж" : "",
      oemEnabled.checked ? "OEM" : "",
      selectedPrice() ? priceType.selectedOptions[0]?.textContent : "",
    ].filter(Boolean).join(" · ");
    requestNavigation = !navigationLoaded;
    loaded = false;
    savedScrollY = preserveScrollTop !== null ? preserveScrollTop : 0;
    pendingRestoreScrollTop = preserveScrollTop;
    stop(); totalCount = undefined; renderer.reset(!!selectedPrice(), query, showSalesCount(), showPurchaseRecommendation(), currentOilHighlightKeys(query), showReceiptsCount()); identities.clear(); cursors.clear();
    total = 0; nextCursor = null; blocked = false; table.hidden = !active;
    progress.textContent = "";
    priceHeading.hidden = !selectedPrice();
    priceLabel.textContent = selectedPrice() ? priceType.selectedOptions[0]?.textContent ?? "Цена" : "Цена";
    priceHeading.title = priceLabel.textContent;
    document.querySelector("#nomenclature-stock-title").textContent = selectedAvailability() === "available" ? "Товары в наличии" : "Номенклатура";
    table.querySelector("table").classList.toggle("has-price", !!selectedPrice());
    table.querySelector("table").classList.toggle("has-receipts-count", showReceiptsCount());
    table.querySelector("table").classList.toggle("has-sales-count", showSalesCount());
    table.querySelector("table").classList.toggle("has-purchase-recommendation", showPurchaseRecommendation());
    if (receiptsCountHeading) receiptsCountHeading.hidden = !showReceiptsCount();
    salesCountHeading.hidden = !showSalesCount();
    if (purchaseRecommendationHeading) purchaseRecommendationHeading.hidden = !showPurchaseRecommendation();
    salesCountError.hidden = !salesCount.enabled.checked || showSalesCount();
    if (!showReceiptsCount() && sortField === "receiptsCount") { sortField = "id"; sortDirection = "asc"; }
    if (!showSalesCount() && sortField === "salesCount") { sortField = "id"; sortDirection = "asc"; }
    if (!showPurchaseRecommendation() && sortField === "purchaseRecommendation") { sortField = "id"; sortDirection = "asc"; }
    syncSortHeaders();
    renderer.syncHeaderColumns();
    if (!active) return;
    if ([receipts, sales, ordered].some(({ enabled, from, to }) => enabled.checked && (!from.value || !to.value || from.value > to.value))) {
      status.textContent = "Укажите начало и конец периода.";
      status.dataset.tone = "error";
    } else void load(true);
  };
  const search = () => {
    if (searchMode === "oil") renderOilBar();
    const nextQuery = normalize(input.value);
    if (nextQuery === query && !timer) return;
    loaded = false; savedScrollY = 0;
    stop(); totalCount = undefined; renderer.reset(!!selectedPrice(), nextQuery, showSalesCount(), showPurchaseRecommendation(), currentOilHighlightKeys(nextQuery), showReceiptsCount()); identities.clear(); cursors.clear(); total = 0; nextCursor = null;
    table.hidden = false; blocked = true;
    status.textContent = ""; progress.textContent = "";
    timer = setTimeout(() => { query = nextQuery; restart(); }, nextQuery ? 150 : 120);
  };
  input.addEventListener("input", (event) => { if (!event.isComposing) search(); });
  input.addEventListener("compositionend", search);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    input.blur();
    const submitted = normalize(input.value);
    if (busy && !nextCursor && !timer && submitted === query) return;
    query = submitted;
    restart();
  });
  refresh.addEventListener("click", () => { navigationLoaded = false; query = normalize(input.value); restart(); });
  const closeMenu = () => { menu.hidden = true; settings.setAttribute("aria-expanded", "false"); };
  settings.addEventListener("click", () => { menu.hidden = !menu.hidden; settings.setAttribute("aria-expanded", String(!menu.hidden)); });
  document.addEventListener("click", (event) => { if (!event.target.closest(".nomenclature-search-settings")) closeMenu(); });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) { closeMenu(); settings.focus(); return; }
    if (event.key !== "F2" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!active || !canQuickEditNomenclature()) return;
    if (document.querySelector("dialog[open]:not(.product-card--workspace-tab):not(.repair-order--workspace-tab)")) return;
    const nomSection = document.getElementById("nomenclature-function");
    if (!nomSection || nomSection.hidden) return;
    const activeEl = document.activeElement;
    if (activeEl && activeEl.matches('input, textarea, select, [contenteditable="true"]')) return;
    const selectedProducts = renderer.getSelectedProducts();
    if (selectedProducts.length >= 2) {
      event.preventDefault();
      bulkEditDialog.open(selectedProducts);
      return;
    }
    const hoveredRow = document.querySelector("#nomenclature-stock-rows tr[data-product-id]:hover");
    const targetProduct = selectedProducts[0] || (hoveredRow ? renderer.getProductById(hoveredRow.dataset.productId) : null);
    if (!targetProduct) return;
    event.preventDefault();
    openQuickEditProductDialog(targetProduct);
  });
  for (const button of menu.querySelectorAll("[data-nomenclature-mode]")) button.addEventListener("click", () => {
    const next = button.dataset.nomenclatureMode;
    closeMenu();
    if (next === searchMode) return;
    queries[searchMode] = input.value; searchMode = next; input.value = queries[searchMode];
    form.dataset.searchMode = searchMode;
    input.maxLength = searchMode === "oil" ? 200 : 100;
    input.placeholder = searchMode === "oem"
      ? "OEM-артикул"
      : searchMode === "oil"
        ? "5W-30 SP< C3 MB 229.51 (знак < — класс и выше)"
        : "Название или артикул товара";
    input.setAttribute("aria-label", searchMode === "oem"
      ? "Поиск по OEM-артикулу"
      : searchMode === "oil"
        ? "Поиск по допускам масла"
        : "Поиск по наименованию или артикулу");
    brand.hidden = searchMode !== "oem";
    if (oilApprovedToggle) oilApprovedToggle.hidden = searchMode !== "oil";
    renderOilBar();
    for (const item of menu.querySelectorAll("[data-nomenclature-mode]")) item.setAttribute("aria-pressed", String(item.dataset.nomenclatureMode === searchMode));
    query = normalize(input.value); restart(); input.focus();
  });
  oilApprovedToggle?.addEventListener("click", () => {
    oilApprovedOnly = !oilApprovedOnly;
    oilApprovedToggle.setAttribute("aria-pressed", String(oilApprovedOnly));
    oilApprovedToggle.classList.toggle("is-active", oilApprovedOnly);
    query = normalize(input.value);
    restart();
  });
  brand.addEventListener("change", () => { query = normalize(input.value); restart(); });
  retry.addEventListener("click", () => { if (!active || busy) return; blocked = false; void load(); });
  const filterChanged = (event) => {
    if (event.target === salesCount.enabled && salesCount.enabled.checked) {
      const now = Date.now();
      salesCount.from.value ||= stockDay.format(new Date(now - 6 * 86_400_000));
      salesCount.to.value ||= stockDay.format(new Date(now));
    }
    if (event.target === sales.enabled) {
      if (sales.enabled.checked) {
        const today = stockDay.format(new Date());
        sales.from.value ||= today;
        sales.to.value ||= today;
        previousStockFilter = [availabilityEnabled.checked, availability.value];
        availability.value = "all";
      } else if (previousStockFilter) {
        [availabilityEnabled.checked, availability.value] = previousStockFilter;
      }
    }
    if (event.target === ordered.enabled) {
      if (ordered.enabled.checked) {
        const today = stockDay.format(new Date());
        ordered.from.value ||= today;
        ordered.to.value ||= today;
        if (!sales.enabled.checked) {
          previousStockFilter = [availabilityEnabled.checked, availability.value];
          availability.value = "all";
        }
      } else if (previousStockFilter && !sales.enabled.checked) {
        [availabilityEnabled.checked, availability.value] = previousStockFilter;
      }
    }
    for (const period of [receipts, sales, ordered, salesCount]) period.values.hidden = !period.enabled.checked;
    oemValues.hidden = !oemEnabled.checked;
    availability.disabled = !availabilityEnabled.checked;
    priceType.disabled = !priceEnabled.checked;
    if (priceEnabled.checked && !priceType.value) { priceEnabled.checked = false; priceType.disabled = true; return; }
    if (!selectedPrice() && sortField === "price") { sortField = "id"; sortDirection = "asc"; }
    query = normalize(input.value); restart();
  };
  for (const control of [availabilityEnabled, availability, priceEnabled, priceType, oemEnabled, oemPresence, oemFilterBrand,
    ...(purchaseRecommendationEnabled ? [purchaseRecommendationEnabled] : []),
    ...[receipts, sales, ordered, salesCount].flatMap(({ enabled, from, to, source }) => [enabled, from, to, ...(source ? [source] : [])])]) {
    control.addEventListener("change", filterChanged);
  }
  for (const button of sortButtons) button.addEventListener("click", () => {
    const field = button.dataset.nomenclatureSort;
    sortDirection = field === sortField && sortDirection === "asc" ? "desc" : "asc";
    sortField = field;
    syncSortHeaders();
    query = normalize(input.value);
    restart();
  });
  restoreNomenclatureFilters();
  syncSortHeaders();
  new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) void load();
  }, { rootMargin: `${preloadDistance}px 0px` }).observe(sentinel);
  const clear = () => {
    clearAllDockedCards();
    loaded = false;
    savedScrollY = 0;
    navigationLoaded = false;
    stop();
    totalCount = undefined;
    renderer.reset();
    identities.clear();
    cursors.clear();
    total = 0;
    nextCursor = null;
    blocked = false;
    status.textContent = "";
    progress.textContent = "";
    table.hidden = true;
  };
  const restorePosition = () => {
    const targetY = savedScrollY;
    window.scrollTo(0, targetY);
    renderer.sync();
    requestAnimationFrame(() => {
      if (!active || document.hidden) return;
      window.scrollTo(0, targetY);
      renderer.sync();
    });
  };
  window.addEventListener("scroll", () => {
    if (active && !document.hidden && !table.hidden && table.getClientRects().length) savedScrollY = window.scrollY;
  }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (active && !table.hidden && table.getClientRects().length) savedScrollY = window.scrollY;
      stop();
    } else if (active) {
      if (!loaded) { query = normalize(input.value); restart(); }
      else {
        restorePosition();
        if (nextCursor && !blocked) void load();
      }
    }
  });
  window.addEventListener("pagehide", stop);
  const reloadPreservingScroll = () => {
    const splitPane = table.closest("[data-dw-pane]");
    const currentTop = splitPane ? splitPane.scrollTop : window.scrollY;
    query = normalize(input.value);
    restart({ preserveScrollTop: currentTop });
  };
  document.addEventListener("aggregator-nomenclature-updated", (event) => {
    const updated = event?.detail;
    if (!updated?.id) return;
    renderer.updateProduct?.(updated);
  });
  document.addEventListener("aggregator-replacements-changed", (event) => {
    const detail = event?.detail;
    if (detail?.source === "quick-edit") {
      const hasCategoryFilter = Boolean(navigation.selected?.category);
      if (!hasCategoryFilter) return;
    }
    if (active && loaded && !document.hidden) {
      reloadPreservingScroll();
    } else if (!active) {
      loaded = false;
    }
  });
  const handleExternalStockOrOrderChange = (event) => {
    const detail = event?.detail || {};
    if (detail.productId && detail.posted && Number.isFinite(detail.quantity) && detail.quantity > 0) {
      renderer.applyIncomingDelta?.(detail.productId, detail.quantity);
    }
    if (active && loaded && !document.hidden) {
      reloadPreservingScroll();
    } else {
      loaded = false;
    }
  };
  window.addEventListener("aggregator-supplier-orders-changed", handleExternalStockOrOrderChange);
  window.addEventListener("aggregator-nomenclature-stock-changed", handleExternalStockOrOrderChange);
  return {
    clear,
    restoreSearchAfterScan(previousValue) {
      clearTimeout(timer);
      timer = undefined;
      const restored = typeof previousValue === "string" ? previousValue : "";
      input.value = restored;
      const normalized = normalize(restored);
      if (active && !loaded) {
        query = normalized;
        restart();
      }
    },
    setActive(name, options = {}) {
      const selected = name === "nomenclature";
      if (!selected) {
        if (active) {
          active = false;
          stop();
        }
        return;
      }
      const wasActive = active;
      active = true;
      if (!loaded) {
        navigationLoaded = false;
        query = normalize(input.value);
        restart();
        return;
      }
      const shouldForceRefresh = !options?.skipSectionRefresh
        && (isPcDesktopWorkspace() || Boolean(window.aggregatorAuthState?.enabled))
        && Date.now() - lastRestartAt >= 300;
      if (shouldForceRefresh) {
        const scrollToKeep = wasActive
          ? (isPcDesktopWorkspace() ? window.scrollY : savedScrollY)
          : savedScrollY;
        restart({ preserveScrollTop: scrollToKeep || null });
      } else if (!wasActive) {
        table.hidden = false;
        restorePosition();
        if (nextCursor && !blocked) void load();
      }
    },
  };
}
