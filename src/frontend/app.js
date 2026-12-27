import { buildIncompleteSearchWarnings, buildSupplierResultTooltip, formatDeliveryDate } from "./supplier-search-summary.js";
import {
  compareDeliveryDates,
  compareDeliveryDatesThenPrice,
  escapeHtml,
  findBestPriceResult,
  formatArticle,
  formatBrand,
  formatPrice,
  formatQuantity,
  formatWarehouse,
  getSafeResultLink,
  isAutopiterDealer,
  renderDeliveryWarehouse,
  renderOfferMultiplicityBadge,
} from "./result-formatting.js";
import { openSearchStream } from "./search-stream.js";
import { createPricingStockLookup } from "./pricing-stock.js";
import { compactStockText } from "./pricing-stock-key.js";
import { googleImageSearchUrl } from "./product-row-actions.js";
import { setupTabCloseMenu } from "./tab-close-menu.js";
import { setupSearchHistory } from "./search-history-ui.js";
import { getPricingAccess } from "./pricing-access.js";
import { bootstrapCart, renderCartOfferControls } from "./cart-ui.js?v=partial-import-1";
import { bootstrapOrderHistory } from "./order-history-ui.js?v=partial-import-1";
import { hasOfferDeliveryWarning, isRosskoPartnerOffer } from "./order-notices.js";
import { readArticleVariants, articleVariantNotice } from "./article-search-notice.js";
import { deliveryCalendarDay, isOfferDueSoon } from "./delivery-dates.js";
import {
  isStpartsWarehouseVisible,
  normalizeStpartsWarehouseColors,
} from "./stparts-warehouse-settings.js";
import { isPartKomReturnableVisible } from "./partkom-return-settings.js";
import { isAutopiterReturnableVisible } from "./autopiter-return-settings.js";
import { isForumAutoReturnableVisible } from "./forum-auto-return-settings.js";
import { isArmtekReturnableVisible } from "./armtek-return-settings.js";
import { bootstrapGarage } from "./garage-ui.js?v=positions-sections-1";
import { calculateMarkupPrice, markupPercentForPrice, restoreMarkupSettings, showPurchasePrice, validateMarkupRules } from "./markup-settings.js";
import { bootstrapMarkupSettings } from "./markup-settings-ui.js";
import { bootstrapRosskoOrderSettings } from "./rossko-order-settings.js";
import { bootstrapSettingsUi } from "./settings-ui.js";
import {
  compareSupplierPriority,
  loadSupplierPriorities,
  mountSupplierPrioritiesEditor,
} from "./supplier-priorities.js";
import {
  bindDelegatedWarningBadges,
  createWarningBadgeElement,
  getProductWarnings,
  loadProductWarnings,
  matchProductWarnings,
  mountProductWarningsEditor,
  renderWarningBadgeHtml,
} from "./product-warnings.js";
import {
  bindDelegatedRecommendControls,
  getBestRecommendedStars,
  getRecommendedBrands,
  isOfferRecommended,
  loadRecommendedBrands,
  matchRecommendedBrands,
  mountRecommendedBrandsEditor,
  renderBrandRecommendControlHtml,
} from "./recommended-brands.js";
import { mountSearchSynonymsEditor } from "./search-synonyms-ui.js";
import { bindPartCardLinks } from "./product-card-lookup.js";
import { bootstrapSupplierCounterpartiesSettings } from "./supplier-counterparties-settings.js";
import { setupTableColumnSettings } from "./table-column-settings-ui.js";
import {
  applySavedColumnWidths,
  applyColumnAlignment,
  fitOfferColumnWidths,
  loadSharedColumnWidths,
  restoreLocalColumnAlignments,
  restoreLocalColumnWidths,
  saveColumnWidths,
} from "./table-column-widths.js";

const form = document.querySelector("#search-form");
const articleInput = document.querySelector("#article-input");
const articleAlphabetNotice = document.querySelector("#article-alphabet-notice");
const updateArticleAlphabetNotice = () => {
  articleAlphabetNotice.hidden = !/\p{Script=Cyrillic}/u.test(articleInput.value);
};
const submitButton = document.querySelector("#submit-button");
const globalStatus = document.querySelector("#global-status");
const resultsBody = document.querySelector("#results-body");
const resultCount = document.querySelector("#result-count");
const resultsPanel = document.querySelector("#results-panel");
const resultsTable = document.querySelector("#results-table");
const resultsEmpty = document.querySelector("#results-empty");
const searchLoading = document.querySelector("#search-loading");
const searchLoadingTitle = document.querySelector("#search-loading-title");
const searchLoadingDescription = document.querySelector("#search-loading-description");
const searchLoadingNote = document.querySelector("#search-loading-note");
const searchLoadingCancel = document.querySelector("#search-loading-cancel");
const cancelSearchButton = document.querySelector("#cancel-search-button");
const tableSearchInput = document.querySelector("#table-search");
const mainDeliveryTabs = [...document.querySelectorAll("#results-delivery-tabs [data-delivery-window]")];
const analogDeliveryTabs = [...document.querySelectorAll("#analogs-delivery-tabs [data-delivery-window]")];
const sortButtons = [...resultsTable.querySelectorAll(".table-sort")];
const tableColumnInputs = [...document.querySelectorAll(".table-column-input")];
const tableColumnsReset = document.querySelector("#table-columns-reset");
const searchTabsList = document.querySelector("#search-tabs-list");
const newTabButton = document.querySelector("#new-tab-button");
const settingsToggle = document.querySelector("#settings-toggle");
const filtersToggle = document.querySelector("#filters-toggle");
const filtersSidebar = document.querySelector("#filters-sidebar");
const filtersResize = document.querySelector("#filters-resize");
const filterValueContainers = Object.fromEntries(
  [...document.querySelectorAll("[data-filter-values]")].map((container) => [container.dataset.filterValues, container]),
);
const filterSections = Object.fromEntries(
  [...document.querySelectorAll("[data-filter-section]")].map((section) => [section.dataset.filterSection, section]),
);
const filtersReset = document.querySelector("#filters-reset");
const analogFilterValueContainers = Object.fromEntries(
  [...document.querySelectorAll("[data-analog-filter-values]")].map((container) => [container.dataset.analogFilterValues, container]),
);
const analogFilterSections = Object.fromEntries(
  [...document.querySelectorAll("[data-analog-filter-section]")].map((section) => [section.dataset.analogFilterSection, section]),
);
const analogFiltersReset = document.querySelector("#analogs-filters-reset");
const analogFiltersToggle = document.querySelector("#analogs-filters-toggle");
const analogFiltersSidebar = document.querySelector("#analogs-filters-sidebar");
const analogFiltersResize = document.querySelector("#analogs-filters-resize");
const settingsDrawer = document.querySelector("#settings-drawer");
const settingsClose = document.querySelector("#settings-close");
const settingsBackdrop = document.querySelector("#settings-backdrop");
const rosskoAuthForm = document.querySelector("#rossko-auth-form");
const rosskoKey1Input = document.querySelector("#rossko-key1");
const rosskoKey2Input = document.querySelector("#rossko-key2");
const rosskoConnectButton = document.querySelector("#rossko-connect-button");
const rosskoLogoutButton = document.querySelector("#rossko-logout-button");
const rosskoSessionPill = document.querySelector("#rossko-session-pill");
const rosskoAuthFeedback = document.querySelector("#rossko-auth-feedback");
const rosskoOrderSettings = bootstrapRosskoOrderSettings();
const supplierCounterpartiesSettings = bootstrapSupplierCounterpartiesSettings();
const armtekAuthForm = document.querySelector("#armtek-auth-form");
const armtekLoginInput = document.querySelector("#armtek-login");
const armtekPasswordInput = document.querySelector("#armtek-password");
const armtekConnectButton = document.querySelector("#armtek-connect-button");
const armtekLogoutButton = document.querySelector("#armtek-logout-button");
const armtekSessionPill = document.querySelector("#armtek-session-pill");
const armtekAuthFeedback = document.querySelector("#armtek-auth-feedback");
const armtekNonReturnableInput = document.querySelector("#armtek-non-returnable");
const partKomAuthForm = document.querySelector("#part-kom-auth-form");
const partKomLoginInput = document.querySelector("#part-kom-login");
const partKomPasswordInput = document.querySelector("#part-kom-password");
const partKomConnectButton = document.querySelector("#part-kom-connect-button");
const partKomLogoutButton = document.querySelector("#part-kom-logout-button");
const partKomSessionPill = document.querySelector("#part-kom-session-pill");
const partKomAuthFeedback = document.querySelector("#part-kom-auth-feedback");
const partKomNonReturnableInput = document.querySelector("#part-kom-non-returnable");
const stpartsAuthForm = document.querySelector("#stparts-auth-form");
const stpartsLoginInput = document.querySelector("#stparts-login");
const stpartsPasswordInput = document.querySelector("#stparts-password");
const stpartsConnectButton = document.querySelector("#stparts-connect-button");
const stpartsLogoutButton = document.querySelector("#stparts-logout-button");
const stpartsSessionPill = document.querySelector("#stparts-session-pill");
const stpartsAuthFeedback = document.querySelector("#stparts-auth-feedback");
const stpartsWarehouseInputs = [...document.querySelectorAll(".stparts-warehouse-input")];
const forumAutoAuthForm = document.querySelector("#forum-auto-auth-form");
const forumAutoLoginInput = document.querySelector("#forum-auto-login");
const forumAutoPasswordInput = document.querySelector("#forum-auto-password");
const forumAutoConnectButton = document.querySelector("#forum-auto-connect-button");
const forumAutoLogoutButton = document.querySelector("#forum-auto-logout-button");
const forumAutoSessionPill = document.querySelector("#forum-auto-session-pill");
const forumAutoAuthFeedback = document.querySelector("#forum-auto-auth-feedback");
const forumAutoNonReturnableInput = document.querySelector("#forum-auto-non-returnable");
const autopiterAuthForm = document.querySelector("#autopiter-auth-form");
const autopiterLoginInput = document.querySelector("#autopiter-login");
const autopiterPasswordInput = document.querySelector("#autopiter-password");
const autopiterConnectButton = document.querySelector("#autopiter-connect-button");
const autopiterLogoutButton = document.querySelector("#autopiter-logout-button");
const autopiterSessionPill = document.querySelector("#autopiter-session-pill");
const autopiterAuthFeedback = document.querySelector("#autopiter-auth-feedback");
const autopiterNonReturnableInput = document.querySelector("#autopiter-non-returnable");
const motorDetalAuthForm = document.querySelector("#motordetal-auth-form");
const motorDetalLoginInput = document.querySelector("#motordetal-login");
const motorDetalPasswordInput = document.querySelector("#motordetal-password");
const motorDetalConnectButton = document.querySelector("#motordetal-connect-button");
const motorDetalLogoutButton = document.querySelector("#motordetal-logout-button");
const motorDetalSessionPill = document.querySelector("#motordetal-session-pill");
const motorDetalAuthFeedback = document.querySelector("#motordetal-auth-feedback");
const mladovAuthForm = document.querySelector("#mladov-auth-form");
const mladovLoginInput = document.querySelector("#mladov-login");
const mladovPasswordInput = document.querySelector("#mladov-password");
const mladovConnectButton = document.querySelector("#mladov-connect-button");
const mladovLogoutButton = document.querySelector("#mladov-logout-button");
const mladovSessionPill = document.querySelector("#mladov-session-pill");
const mladovAuthFeedback = document.querySelector("#mladov-auth-feedback");
const searchToast = document.querySelector("#garage-toast");
const supplierNotice = document.querySelector("#supplier-notice");
const articleNotice = document.querySelector("#article-variant-notice");
const articleNoticeText = document.querySelector("#article-variant-notice-text");
const supplierNoticeSummary = document.querySelector("#supplier-notice-summary");
const supplierNoticeList = document.querySelector("#supplier-notice-list");
const supplierNoticeSettingsButton = document.querySelector("#supplier-notice-settings");
const resultContextMenu = document.querySelector("#result-context-menu");
const searchResultButton = document.querySelector("#search-result-button");
const tabContextMenu = document.querySelector("#tab-context-menu");
const renameTabButton = document.querySelector("#rename-tab-button");
const warehouseTooltip = document.querySelector("#warehouse-tooltip");
const showAnalogsButton = document.querySelector("#show-analogs-button");
const findImagesButton = document.querySelector("#find-images-button");
const photoSearchButtonMarkup = '<button type="button" class="photo-search-button" aria-label="Найти изображения" title="Найти изображения"><span aria-hidden="true"></span></button>';
const analogsModal = document.querySelector("#analogs-modal");
const analogsSourceBrand = document.querySelector("#analogs-source-brand");
const analogsSourceArticle = document.querySelector("#analogs-source-article");
const analogsSourceTitle = document.querySelector("#analogs-source-title");
const analogsSourceSupplier = document.querySelector("#analogs-source-supplier");
const analogsSourcePrice = document.querySelector("#analogs-source-price");
const analogsSourceMarkupPrice = document.querySelector("#analogs-source-markup-price");
const analogsSourceDelivery = document.querySelector("#analogs-source-delivery");
const analogsSourceWarehouse = document.querySelector("#analogs-source-warehouse");
const analogsSearchLoading = document.querySelector("#analogs-search-loading");
const analogsResults = document.querySelector("#analogs-results");
const analogsResultsBody = document.querySelector("#analogs-results-body");
const analogsCount = document.querySelector("#analogs-count");
const analogsTableSearch = document.querySelector("#analogs-table-search");
const analogsShowMore = document.querySelector("#analogs-show-more");
const analogSortButtons = [...document.querySelectorAll("[data-analog-sort-key]")];
const closeAnalogsModalButtons = [...document.querySelectorAll("[data-close-analogs-modal]")];
const articleAnalogsModal = document.querySelector("#article-analogs-modal");
const articleAnalogsModalDescription = document.querySelector("#article-analogs-modal-description");
const articleAnalogsModalStatus = document.querySelector("#article-analogs-modal-status");
const articleAnalogsModalBrand = document.querySelector("#article-analogs-modal-brand");
const articleAnalogsModalBrands = document.querySelector("#article-analogs-modal-brands");
const articleAnalogsModalContinue = document.querySelector("#article-analogs-modal-continue");
const closeArticleAnalogsModalButtons = [...document.querySelectorAll("[data-close-article-analogs-modal]")];

let searchTabs = [];
let activeTabId = null;
let tabSequence = 1;
let results = [];
let sortState = { key: "markupPrice", direction: "ascending" };
let markupSettings = restoreMarkupSettings();
let sharedMarkupRules;
let markupRulesLoad;
const withSharedMarkupRules = (settings) => sharedMarkupRules ? { ...settings, ...sharedMarkupRules } : settings;
let tableSearchTerm = "";
let mainOfferWindow = "all";
let analogOfferWindow = "all";
let mainArticleProbe = null;
const articleStockBadges = [document.querySelector("#results-stock-match"), document.querySelector("#article-analogs-stock-match")];
const stockQuantityFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const stockLabel = (kind, quantity = null) => {
  const qtySuffix = typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0
    ? ` · ${stockQuantityFormatter.format(quantity)} шт.`
    : "";
  if (kind === "original") return `На складе${qtySuffix}`;
  return `Есть замена на складе${qtySuffix}`;
};
const paintSearchedArticleStock = (kind, quantity = null) => {
  for (const badge of articleStockBadges) {
    badge.hidden = !kind;
    badge.dataset.stockKind = kind ?? "";
    badge.textContent = kind ? stockLabel(kind, quantity) : "";
  }
};
const updateStockStatus = (element) => (message) => {
  element.textContent = message;
  element.hidden = !message;
};
const mainStockLookup = createPricingStockLookup(() => {
  paintSearchedArticleStock(mainStockLookup.get(mainArticleProbe), mainStockLookup.getQuantity(mainArticleProbe));
  const visible = getVisibleSupplierOffers(results.filter((result) => result.isAnalog !== true));
  showStockTab(mainDeliveryTabs, visible, mainStockLookup);
  if (mainOfferWindow === "stock") renderResults();
  else paintLocalStock(resultsBody, results, "resultIndex", mainStockLookup);
}, updateStockStatus(document.querySelector("#results-stock-status")));

const resetMainStock = () => {
  mainArticleProbe = null;
  paintSearchedArticleStock();
  mainStockLookup.reset();
};

const checkSearchedArticleStock = (tab) => {
  if (mainArticleProbe || !tab.hasSearched || tab.source) return;
  const key = compactStockText(tab.article);
  if (!key || tab.results.some((offer) => offer.isAnalog !== true && typeof offer.article === "string" && compactStockText(offer.article) === key)) return;
  mainArticleProbe = { article: tab.article, brand: "" };
  mainStockLookup.add(mainArticleProbe);
};

const analogStockLookup = createPricingStockLookup(() => {
  showStockTab(analogDeliveryTabs, getVisibleSupplierOffers(analogSearchResults), analogStockLookup);
  if (analogOfferWindow === "stock") renderAnalogRowsNow();
  else paintLocalStock(analogsResultsBody, analogSearchResults, "analogResultIndex", analogStockLookup);
}, updateStockStatus(document.querySelector("#analogs-stock-status")));
let mainSortBeforeSoon = null;
let analogSortBeforeSoon = null;
let contextMenuResult = null;
let contextMenuAnchor = null;
let contextMenuAnchorPosition = null;
let contextMenuTabId = null;
let contextMenuTabAnchor = null;
let analogSearchSources = new Set();
let analogModalReturnFocus = null;
let analogReturnResult = null;
let analogSourceResult = null;
let analogSearchResults = [];
let analogSearchResultKeys = new Set();
let analogSearchTerm = "";
let analogSortState = { key: "price", direction: "ascending" };
let analogSearchSuppliers = [];
let analogVisibleLimit = 200;
let analogRenderFrame = null;
let analogSearchCompleted = false;
let articleBrandSearchSource = null;
let articleBrandModalReturnFocus = null;
let articleBrandArticle = "";
let articleBrandCandidates = new Set();
let searchProgressTimer = null;
const selectedFilterValuesByColumn = new Map();
const filterRangesByColumn = new Map();
const selectedAnalogFilterValuesByColumn = new Map();
const analogFilterRangesByColumn = new Map();
const supplierSessionStates = new Map();

const searchStateStorageKey = "autoservice.searchState";
const tableColumnsStorageKey = "autoservice.tableColumns";
const stpartsWarehousesStorageKey = "autoservice.stpartsWarehouses";
const armtekNonReturnableStorageKey = "autoservice.armtekNonReturnable";
const partKomNonReturnableStorageKey = "autoservice.partKomNonReturnable";
const autopiterNonReturnableStorageKey = "autoservice.autopiterNonReturnable";
const forumAutoNonReturnableStorageKey = "autoservice.forumAutoNonReturnable";
const filtersWidthStorageKey = "autoservice.filtersWidth.v2";
const analogFiltersWidthStorageKey = "autoservice.analogFiltersWidth.v1";
let searchToastTimer = null;

const supplierNames = {
  rossko: "Rossko",
  armtek: "Armtek",
  "part-kom": "PartKOM",
  stparts: "STParts",
  "forum-auto": "Forum-Auto",
  autopiter: "Автопитер",
  motordetal: "MotorDetal",
  mladov: "Механик Ладов",
};
const supplierIds = Object.keys(supplierNames);
const tableColumnIds = tableColumnInputs.map((input) => input.value);
const tableColumnWidths = {
  supplier: 100,
  brand: 125,
  article: 140,
  title: 323,
  deliveryDate: 180,
  quantity: 120,
  markupPrice: 120,
};
Object.assign(tableColumnWidths, restoreLocalColumnWidths("main", tableColumnWidths));
const cartActionColumnWidth = 104;
const defaultOfferColumnAlignments = { supplier: "left", brand: "left", article: "left", title: "left", deliveryDate: "left", quantity: "center", markupPrice: "center" };
const tableColumnAlignments = restoreLocalColumnAlignments("main", defaultOfferColumnAlignments);
const analogTableColumnAlignments = tableColumnAlignments;
let visibleTableColumns = new Set(tableColumnIds);
let visibleStpartsWarehouses = new Set(["green"]);
let showArmtekNonReturnable = false;
let showPartKomNonReturnable = false;
let showForumAutoNonReturnable = false;
let showAutopiterNonReturnable = false;
const mainFilterColumns = ["supplier", "brand", "article", "warehouse", "markupPrice", "deliveryDate"];
const rangeFilterColumns = new Set(["markupPrice", "deliveryDate"]);

const getConnectedSuppliers = () => supplierIds.filter((supplier) => supplierSessionStates.get(supplier)?.authorized);

const getFilterValue = (result, column) => {
  if (column === "supplier") {
    return supplierNames[result.supplier] ?? result.supplier;
  }
  if (column === "brand") {
    return formatBrand(result.brand);
  }
  if (column === "article") {
    return formatArticle(result.article);
  }
  if (column === "warehouse") {
    return formatWarehouse(result.warehouse);
  }
  if (column === "quantity") {
    return formatQuantity(result.quantity);
  }
  if (column === "markupPrice") {
    return formatPrice(getMarkupPrice(result));
  }
  if (column === "deliveryDate") {
    return result.supplier === "mladov" && !result.deliveryDate
      ? "-"
      : formatDeliveryDate(result.deliveryDate, result.deliveryDateApproximate, result.deliveryDateTo);
  }
  return String(result[column] ?? "-");
};

const getRangeFilterValue = (result, column, settings = markupSettings) => {
  if (column === "quantity") {
    return Number.isFinite(result.quantity) ? result.quantity : null;
  }
  if (column === "markupPrice") {
    return getMarkupPrice(result, settings);
  }
  const timestamp = result.deliveryDate ? new Date(result.deliveryDate).getTime() : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
};

const getSelectedFilterValues = (column) => selectedFilterValuesByColumn.get(column) ?? new Set();

const getFilterRange = (column) => filterRangesByColumn.get(column) ?? { from: "", to: "" };

const isRangeFilterActive = (column) => {
  const range = getFilterRange(column);
  return Boolean(range.from || range.to);
};

const hasActiveFilter = (column) => (rangeFilterColumns.has(column)
  ? isRangeFilterActive(column)
  : getSelectedFilterValues(column).size > 0);

const isFilterColumnVisible = (column) => column === "warehouse" || visibleTableColumns.has(column);

const hasAnyActiveFilters = () => mainFilterColumns.some((column) => hasActiveFilter(column));

const getAveragePrice = (items, getPrice) => {
  const prices = items.map(getPrice).filter((price) => Number.isFinite(price) && price > 0);
  return prices.length ? prices.reduce((total, price) => total + price, 0) / prices.length : null;
};
const analogTableColumnWidths = tableColumnWidths;
const analogTableColumnIds = Object.keys(analogTableColumnWidths);

const renderAveragePrices = (container, items) => {
  const averages = document.createElement("div");
  averages.className = "filters-sidebar__averages";
  const appendAverage = (label, price) => {
    const line = document.createElement("div");
    const value = document.createElement("strong");
    value.textContent = formatPrice(price);
    line.append(`${label}: `, value);
    averages.append(line);
  };
  if (showPurchasePrice(markupSettings)) appendAverage("Средняя закуп. цена", getAveragePrice(items, (result) => result.price));
  appendAverage("Средняя цена", getAveragePrice(items, (result) => getMarkupPrice(result)));
  container.append(averages);
};

const getFilteredResults = (sourceResults, searchTerm, settings, ignoredFilterColumn = null) => {
  const normalizedSearchTerm = searchTerm.trim().toLocaleLowerCase();

  return sourceResults.filter((result) => {
    if (normalizedSearchTerm) {
      const searchableValues = [
        supplierNames[result.supplier] ?? result.supplier,
        formatBrand(result.brand),
        formatArticle(result.article),
        result.title,
        result.warehouse,
      ];
      if (!searchableValues.some((value) => String(value ?? "").toLocaleLowerCase().includes(normalizedSearchTerm))) {
        return false;
      }
    }

    return mainFilterColumns.every((column) => {
      if (column === ignoredFilterColumn) {
        return true;
      }

      if (!hasActiveFilter(column)) {
        return true;
      }

      if (rangeFilterColumns.has(column)) {
        const range = getFilterRange(column);
        const from = column === "deliveryDate" && range.from
          ? new Date(`${range.from}T00:00:00`).getTime()
          : Number(range.from);
        const to = column === "deliveryDate" && range.to
          ? new Date(`${range.to}T23:59:59.999`).getTime()
          : Number(range.to);
        const value = getRangeFilterValue(result, column, settings);
        return Number.isFinite(value)
          && (!range.from || value >= from)
          && (!range.to || value <= to);
      }

      return getSelectedFilterValues(column).has(getFilterValue(result, column));
    });
  });
};

const renderFilterValues = (visibleExactResults, filteredResults) => {
  mainFilterColumns.forEach((column) => {
    const container = filterValueContainers[column];
    const section = filterSections[column];
    const candidateResults = getFilteredResults(visibleExactResults, tableSearchTerm, markupSettings, column);
    container.replaceChildren();

    if (rangeFilterColumns.has(column)) {
      const hasValues = candidateResults.some((result) => Number.isFinite(getRangeFilterValue(result, column, markupSettings)));
      section.hidden = !isFilterColumnVisible(column) || !hasValues;
      if (!hasValues) {
        return;
      }

      const isDate = column === "deliveryDate";
      const createRangeInput = (bound, labelText) => {
        const label = document.createElement("label");
        label.className = "filters-sidebar__range";
        const text = document.createElement("span");
        text.textContent = labelText;
        const input = document.createElement("input");
        input.type = isDate ? "date" : "number";
        input.min = isDate ? "" : "0";
        input.step = isDate ? "" : "0.01";
        input.placeholder = isDate ? "дд.мм.гггг" : "0";
        input.value = getFilterRange(column)[bound];
        input.dataset.filterColumn = column;
        input.dataset.filterRange = bound;
        label.append(text, input);
        return label;
      };
      container.replaceChildren(
        createRangeInput("from", "От"),
        createRangeInput("to", "До"),
      );
      if (column === "markupPrice") {
        renderAveragePrices(container, filteredResults);
      }
      return;
    }

    const values = [...new Set(candidateResults.map((result) => getFilterValue(result, column)))].sort(resultCollator.compare);
    const recommendedBrandStars = column === "brand" ? new Map() : null;
    if (recommendedBrandStars) {
      for (const result of candidateResults) {
        const matches = matchRecommendedBrands(result);
        if (!matches.length) continue;
        const key = getFilterValue(result, "brand");
        const stars = getBestRecommendedStars(matches);
        if (stars > (recommendedBrandStars.get(key) ?? 0)) recommendedBrandStars.set(key, stars);
      }
    }
    section.hidden = !isFilterColumnVisible(column) || values.length === 0;
    container.replaceChildren(...values.map((value) => {
      const button = document.createElement("button");
      const selected = getSelectedFilterValues(column).has(value);
      const recStars = recommendedBrandStars?.get(value) ?? 0;
      const isRec = recStars > 0;
      button.type = "button";
      button.className = isRec ? "filters-sidebar__value filters-sidebar__value--recommended" : "filters-sidebar__value";
      button.dataset.filterColumn = column;
      button.dataset.filterValue = value;
      button.setAttribute("aria-pressed", String(selected));
      if (isRec) {
        const star = document.createElement("span");
        star.className = "filters-sidebar__rec-star";
        star.setAttribute("aria-hidden", "true");
        star.textContent = `${"★".repeat(recStars)}`;
        button.title = `Рекомендуемый бренд к покупке (${recStars} из 5)`;
        button.append(document.createTextNode(value), star);
      } else {
        button.textContent = value;
      }
      return button;
    }));
  });
  filtersReset.hidden = !hasAnyActiveFilters();
};

const getSelectedAnalogFilterValues = (column) => selectedAnalogFilterValuesByColumn.get(column) ?? new Set();

const getAnalogFilterRange = (column) => analogFilterRangesByColumn.get(column) ?? { from: "", to: "" };

const hasActiveAnalogFilter = (column) => (rangeFilterColumns.has(column)
  ? Boolean(getAnalogFilterRange(column).from || getAnalogFilterRange(column).to)
  : getSelectedAnalogFilterValues(column).size > 0);

const getFilteredAnalogResults = (sourceResults, ignoredFilterColumn = null) => {
  const normalizedSearchTerm = analogSearchTerm.trim().toLocaleLowerCase();
  return sourceResults.filter((result) => {
    if (normalizedSearchTerm && ![
      supplierNames[result.supplier] ?? result.supplier,
      formatBrand(result.brand),
      formatArticle(result.article),
      result.title,
      result.warehouse,
    ].some((value) => String(value ?? "").toLocaleLowerCase().includes(normalizedSearchTerm))) {
      return false;
    }

    return mainFilterColumns.every((column) => {
      if (column === ignoredFilterColumn || !hasActiveAnalogFilter(column)) {
        return true;
      }
      if (rangeFilterColumns.has(column)) {
        const range = getAnalogFilterRange(column);
        const from = column === "deliveryDate" && range.from
          ? new Date(`${range.from}T00:00:00`).getTime()
          : Number(range.from);
        const to = column === "deliveryDate" && range.to
          ? new Date(`${range.to}T23:59:59.999`).getTime()
          : Number(range.to);
        const value = getRangeFilterValue(result, column);
        return Number.isFinite(value)
          && (!range.from || value >= from)
          && (!range.to || value <= to);
      }
      return getSelectedAnalogFilterValues(column).has(getFilterValue(result, column));
    });
  });
};

const renderAnalogFilterValues = (visibleResults, filteredResults) => {
  mainFilterColumns.forEach((column) => {
    const container = analogFilterValueContainers[column];
    const section = analogFilterSections[column];
    const candidateResults = getFilteredAnalogResults(visibleResults, column);
    container.replaceChildren();

    if (rangeFilterColumns.has(column)) {
      const hasValues = candidateResults.some((result) => Number.isFinite(getRangeFilterValue(result, column)));
      section.hidden = !hasValues;
      if (!hasValues) {
        return;
      }
      const isDate = column === "deliveryDate";
      const createRangeInput = (bound, labelText) => {
        const label = document.createElement("label");
        label.className = "filters-sidebar__range";
        const text = document.createElement("span");
        text.textContent = labelText;
        const input = document.createElement("input");
        input.type = isDate ? "date" : "number";
        input.min = isDate ? "" : "0";
        input.step = isDate ? "" : "0.01";
        input.placeholder = isDate ? "дд.мм.гггг" : "0";
        input.value = getAnalogFilterRange(column)[bound];
        input.dataset.analogFilterColumn = column;
        input.dataset.analogFilterRange = bound;
        label.append(text, input);
        return label;
      };
      container.replaceChildren(createRangeInput("from", "От"), createRangeInput("to", "До"));
      if (column === "markupPrice") {
        renderAveragePrices(container, filteredResults);
      }
      return;
    }

    const values = [...new Set(candidateResults.map((result) => getFilterValue(result, column)))].sort(resultCollator.compare);
    const recommendedBrandStars = column === "brand" ? new Map() : null;
    if (recommendedBrandStars) {
      for (const result of candidateResults) {
        const matches = matchRecommendedBrands(result);
        if (!matches.length) continue;
        const key = getFilterValue(result, "brand");
        const stars = getBestRecommendedStars(matches);
        if (stars > (recommendedBrandStars.get(key) ?? 0)) recommendedBrandStars.set(key, stars);
      }
    }
    section.hidden = values.length === 0;
    container.replaceChildren(...values.map((value) => {
      const button = document.createElement("button");
      const selected = getSelectedAnalogFilterValues(column).has(value);
      const recStars = recommendedBrandStars?.get(value) ?? 0;
      const isRec = recStars > 0;
      button.type = "button";
      button.className = isRec ? "filters-sidebar__value filters-sidebar__value--recommended" : "filters-sidebar__value";
      button.dataset.analogFilterColumn = column;
      button.dataset.analogFilterValue = value;
      button.setAttribute("aria-pressed", String(selected));
      if (isRec) {
        const star = document.createElement("span");
        star.className = "filters-sidebar__rec-star";
        star.setAttribute("aria-hidden", "true");
        star.textContent = `${"★".repeat(recStars)}`;
        button.title = `Рекомендуемый бренд к покупке (${recStars} из 5)`;
        button.append(document.createTextNode(value), star);
      } else {
        button.textContent = value;
      }
      return button;
    }));
  });
  analogFiltersReset.hidden = !mainFilterColumns.some((column) => hasActiveAnalogFilter(column));
};

const hidePassword = (passwordField) => {
  const input = passwordField.querySelector("input");
  const toggle = passwordField.querySelector(".password-toggle");
  input.type = "password";
  toggle.setAttribute("aria-label", "Показать пароль");
  toggle.setAttribute("aria-pressed", "false");
};

const setFiltersSidebarOpen = (open) => {
  filtersSidebar.hidden = !open;
  filtersToggle.setAttribute("aria-expanded", String(open));
  filtersToggle.setAttribute("aria-label", open ? "Скрыть фильтры" : "Открыть фильтры");
  filtersToggle.title = open ? "Скрыть фильтры" : "Открыть фильтры";
};

const mobileOfferLayout = window.matchMedia("(max-width: 800px)");

const setFiltersSidebarWidth = (value) => {
  const width = Number(value);
  if (!Number.isFinite(width)) {
    return;
  }
  const normalizedWidth = Math.min(420, Math.max(180, Math.round(width / 10) * 10));
  filtersSidebar.style.setProperty("--filters-sidebar-width", `${normalizedWidth}px`);
  try {
    localStorage.setItem(filtersWidthStorageKey, String(normalizedWidth));
  } catch {
    // The panel remains resizable for this session when storage is unavailable.
  }
};

const restoreFiltersSidebarWidth = () => {
  try {
    setFiltersSidebarWidth(localStorage.getItem(filtersWidthStorageKey) ?? 200);
  } catch {
    setFiltersSidebarWidth(200);
  }
};

const normalizeTabName = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 100) : "");
const withoutOfferId = (result) => {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return result;
  }
  const { offerId: _offerId, ...persistedResult } = result;
  return persistedResult;
};

const createSearchTab = (data = {}) => ({
  id: data.id ?? `tab-${Date.now()}-${tabSequence++}`,
  article: typeof data.article === "string" ? data.article : "",
  name: normalizeTabName(data.name),
  enabledSuppliers: Array.isArray(data.enabledSuppliers) ? data.enabledSuppliers : [],
  status: typeof data.status === "string" && data.status !== "Ожидание поиска" ? data.status : "",
  results: Array.isArray(data.results) ? data.results.map(withoutOfferId).filter((result) => result?.isAnalog !== true) : [],
  hasSearched:
    typeof data.hasSearched === "boolean"
      ? data.hasSearched
      : Boolean(data.results?.length) || Boolean(data.status && data.status !== "Ожидание поиска"),
  markupSettings: restoreMarkupSettings(data.markupSettings, data.markupPercent),
  supplierStatuses: {},
  supplierStatusDetails: {},
  articleVariants: readArticleVariants(data.articleVariants),
  supplierSearchStartedAt: {},
  supplierSearchDurations: {},
  source: null,
});

const getActiveTab = () => searchTabs.find((tab) => tab.id === activeTabId);
const getNewSearchTab = () => searchTabs.find((tab) => !tab.hasSearched && !tab.source);

const searchTerminalStatuses = new Set(["completed", "timeout", "auth_error", "error"]);
const searchWaitingNotes = [
  "Отправляем запрос поставщикам и начинаем собирать предложения.",
  "Уточняем, где деталь есть в наличии и когда ее смогут доставить.",
  "Запросы обрабатываются одновременно, поэтому первые предложения появятся сразу после получения.",
  "Некоторым поставщикам требуется немного больше времени. Мы уже добавляем полученные варианты в общий список.",
  "Сравниваем цены, наличие на складах и сроки доставки. Осталось совсем немного.",
];

const getSearchWaitingNote = (elapsedMs) => searchWaitingNotes[
  Math.min(Math.floor(elapsedMs / 5_000), searchWaitingNotes.length - 1)
];

const updateSearchProgress = (tab) => {
  if (!tab?.source) {
    return;
  }

  const pendingSuppliers = tab.enabledSuppliers
    .filter((supplier) => !searchTerminalStatuses.has(tab.supplierStatuses[supplier]));
  const searchingSuppliers = pendingSuppliers.filter((supplier) => tab.supplierStatuses[supplier] === "searching");
  const foundCount = tab.results.length;
  const elapsedMs = Date.now() - tab.searchStartedAt;
  let title;
  let description;

  if (searchingSuppliers.length < pendingSuppliers.length) {
    const nextSupplier = pendingSuppliers.find((supplier) => !searchingSuppliers.includes(supplier));
    title = `Подключаемся к ${supplierNames[nextSupplier] ?? nextSupplier}`;
    description = "Проверяем сессию и отправляем запрос поставщику.";
  } else if (!pendingSuppliers.length) {
    title = "Собираем итог поиска";
    description = foundCount
      ? `Получено позиций: ${foundCount}. Завершаем обработку ответов.`
      : "Все поставщики ответили. Завершаем обработку ответов.";
  } else if (foundCount) {
    title = `Найдено позиций: ${foundCount}`;
    description = `Идет поиск: ${pendingSuppliers.map((supplier) => supplierNames[supplier] ?? supplier).join(", ")}.`;
  } else {
    title = "Сверяем предложения поставщиков";
    description = `Получаем наличие и цены: ${pendingSuppliers.map((supplier) => supplierNames[supplier] ?? supplier).join(", ")}.`;
  }

  if (elapsedMs >= 15_000 && pendingSuppliers.length) {
    description = `Идет поиск: ${pendingSuppliers.map((supplier) => supplierNames[supplier] ?? supplier).join(", ")}. Это может занять немного больше времени.`;
  }

  tab.status = title;
  if (tab.id === activeTabId) {
    globalStatus.textContent = title;
    searchLoadingTitle.textContent = title;
    searchLoadingDescription.textContent = description;
    searchLoadingNote.textContent = getSearchWaitingNote(elapsedMs);
    searchLoadingCancel.hidden = elapsedMs < 15_000;
  }
};

const updateVisibleSearchProgress = () => {
  searchTabs.forEach(updateSearchProgress);
};

const startSearchProgressTimer = () => {
  if (searchProgressTimer === null) {
    searchProgressTimer = window.setInterval(updateVisibleSearchProgress, 1000);
  }
};

const stopSearchProgressTimerIfIdle = () => {
  if (searchProgressTimer !== null && !searchTabs.some((tab) => tab.source)) {
    window.clearInterval(searchProgressTimer);
    searchProgressTimer = null;
  }
};

const setSearchUiState = (isSearching) => {
  const hasSearched = Boolean(getActiveTab()?.hasSearched);
  submitButton.disabled = isSearching;
  articleInput.disabled = isSearching;
  resultsPanel.classList.toggle("is-searching", isSearching);
  resultsPanel.setAttribute("aria-busy", String(isSearching));
  searchLoading.hidden = !isSearching;
  resultsEmpty.hidden = isSearching || hasSearched;
  resultsBody.inert = isSearching;
  updateMainResultVisibility(isSearching, hasSearched);
  resultCount.hidden = isSearching || !hasSearched;
};

const updateMainResultVisibility = (isSearching, hasSearched) => {
  const hasResults = results.length > 0;
  resultsTable.hidden = !hasSearched || isSearching && !hasResults;
  resultsPanel.classList.toggle("has-search-results", hasResults);
};

const syncActiveTab = () => {
  const tab = getActiveTab();

  if (!tab) {
    return;
  }

  tab.article = articleInput.value;
  tab.status = globalStatus.textContent;
  tab.results = results;
  tab.markupSettings = markupSettings;
};

const normalizeSessionNoticeState = (session) => {
  const authorized = Boolean(session?.authorized);
  const monitored = session?.monitored === undefined ? authorized : Boolean(session.monitored);
  const authLost = !authorized && monitored && Boolean(session?.authLost);
  return { authorized, monitored, authLost };
};

const sessionPillStatus = (session) => {
  const state = normalizeSessionNoticeState(session);
  if (state.authorized) return "completed";
  if (state.monitored || state.authLost) return "warning";
  return "idle";
};

const sessionPillText = (session) => {
  const state = normalizeSessionNoticeState(session);
  if (state.authorized) return "Подключён";
  if (state.authLost) return "Слетела авторизация";
  if (state.monitored) return "Требуется вход";
  return "Не подключён";
};

const renderSupplierNotice = () => {
  const attention = supplierIds
    .map((supplier) => ({ supplier, state: supplierSessionStates.get(supplier) }))
    .filter(({ state }) => state && !state.authorized && (state.monitored || state.authLost));

  supplierNotice.hidden = attention.length === 0;
  if (!attention.length) {
    return;
  }

  const names = attention.map(({ supplier }) => supplierNames[supplier] ?? supplier).join(", ");
  const hasAuthLost = attention.some(({ state }) => state.authLost);
  const isAdmin = Boolean(window.aggregatorAuthState?.user?.isAdmin);
  supplierNoticeSummary.textContent = hasAuthLost
    ? `Слетела авторизация: ${names}`
    : `Требуется вход: ${names}`;
  if (supplierNoticeList) {
    const scopeText = attention.length === 1
      ? "Поиск по этому поставщику приостановлен."
      : "Поиск по этим поставщикам приостановлен.";
    supplierNoticeList.textContent = isAdmin
      ? `${scopeText} Переподключите или отключите предупреждение в настройках.`
      : `${scopeText} Сообщите администратору.`;
  }
  if (supplierNoticeSettingsButton) {
    supplierNoticeSettingsButton.hidden = !isAdmin;
  }
};

const updateSupplierNotice = (session) => {
  if (!session?.supplier) {
    return;
  }
  supplierSessionStates.set(session.supplier, normalizeSessionNoticeState(session));
  renderSupplierNotice();
};

document.addEventListener("aggregator-auth-ready", renderSupplierNotice);

const resultCollator = new Intl.Collator("ru", { numeric: true, sensitivity: "base" });

const getMarkupPrice = (result, settings = markupSettings) => calculateMarkupPrice(result.price, settings);

const getSortValue = (result, key, settings = markupSettings) => {
  if (key === "supplier") {
    return supplierNames[result.supplier] ?? result.supplier;
  }

  if (key === "deliveryDate") {
    const timestamp = result.deliveryDate ? new Date(result.deliveryDate).getTime() : Number.NaN;
    return Number.isNaN(timestamp) ? null : timestamp;
  }

  if (key === "markupPrice") {
    return getMarkupPrice(result, settings);
  }

  if (key === "brand") {
    return formatBrand(result.brand);
  }

  if (key === "article") {
    return formatArticle(result.article);
  }

  return result[key];
};

const compareSortValues = (leftValue, rightValue) => {
  const leftMissing = leftValue === null || leftValue === undefined || leftValue === "";
  const rightMissing = rightValue === null || rightValue === undefined || rightValue === "";

  if (leftMissing || rightMissing) {
    return leftMissing === rightMissing ? 0 : leftMissing ? 1 : -1;
  }

  return typeof leftValue === "number" && typeof rightValue === "number"
    ? leftValue - rightValue
    : resultCollator.compare(String(leftValue), String(rightValue));
};

const compareResults = (left, right, state = sortState, settings = markupSettings, nearTerm = false) => {
  let dayComparison = 0;
  if (nearTerm && state.key === "deliveryDate") {
    const leftDay = deliveryCalendarDay(left.deliveryDate);
    const rightDay = deliveryCalendarDay(right.deliveryDate);
    if (leftDay !== null && rightDay !== null) dayComparison = leftDay - rightDay;
  }
  const comparison = dayComparison || (state.key === "deliveryDate"
    ? compareDeliveryDatesThenPrice(left, right, compareSupplierPriority)
    : compareSortValues(getSortValue(left, state.key, settings), getSortValue(right, state.key, settings)));

  if ((state.key === "markupPrice" || state.key === "price") && comparison === 0) {
    return compareDeliveryDates(left, right) || compareSupplierPriority(left, right);
  }
  return state.direction === "ascending" ? comparison : -comparison;
};

const updateSortHeaders = (buttons, state) => {
  buttons.forEach((button) => {
    const isActive = button.dataset.sortKey === state.key;
    const direction = isActive ? state.direction : "none";
    button.classList.toggle("is-active", isActive);
    button.closest("th").setAttribute("aria-sort", direction);
    button.title = isActive
      ? `Сортировка ${direction === "ascending" ? "по возрастанию" : "по убыванию"}. Нажмите, чтобы изменить`
      : "Сортировать по столбцу";
  });
};

const setupMobileOfferSort = (select, onChange) => {
  const labels = {
    markupPrice: ["Цена: сначала дешевле", "Цена: сначала дороже"],
    deliveryDate: ["Доставка: сначала ближайшие", "Доставка: сначала поздние"],
    quantity: ["Остаток: сначала больше", "Остаток: сначала меньше"],
    supplier: ["Поставщик: А–Я", "Поставщик: Я–А"],
    brand: ["Бренд: А–Я", "Бренд: Я–А"],
    article: ["Артикул: А–Я", "Артикул: Я–А"],
    title: ["Название: А–Я", "Название: Я–А"],
  };
  const states = new Map();
  for (const [key, choices] of Object.entries(labels)) {
    choices.forEach((label, index) => {
      const direction = (key === "quantity" ? index === 1 : index === 0) ? "ascending" : "descending";
      const value = `${key}:${direction}`;
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
      states.set(value, { key, direction });
    });
  }
  select.addEventListener("change", () => {
    const state = states.get(select.value);
    if (state) onChange({ ...state });
  });
  return (state) => {
    select.value = `${state.key}:${state.direction}`;
  };
};
const syncMobileMainSort = setupMobileOfferSort(document.querySelector("#results-mobile-sort"), (state) => {
  sortState = state;
  renderResults();
});
const syncMobileAnalogSort = setupMobileOfferSort(document.querySelector("#analogs-mobile-sort"), (state) => {
  analogSortState = state;
  analogVisibleLimit = 200;
  renderAnalogRowsNow();
});

const updateResultCount = (items) => {
  const supplierCounts = items.reduce((counts, result) => {
    counts[result.supplier] = (counts[result.supplier] ?? 0) + 1;
    return counts;
  }, {});
  const tab = getActiveTab();
  const breakdown = tab
    ? buildSupplierResultTooltip(tab.enabledSuppliers, items, tab.supplierSearchDurations, supplierNames)
    : Object.entries(supplierCounts)
      .map(([supplier, count]) => `${supplierNames[supplier] ?? supplier}: ${count} позиций`)
      .join("\n");

  resultCount.textContent = String(items.length);
  resultCount.dataset.tooltip = breakdown;
  resultCount.title = `Показано предложений: ${items.length}`;
  resultCount.setAttribute("aria-label", breakdown ? `По поставщикам:\n${breakdown}` : "Нет результатов");
};

const getVisibleTableColumns = () => tableColumnIds.filter((column) => visibleTableColumns.has(column));

const saveTableColumns = () => {
  try {
    localStorage.setItem(tableColumnsStorageKey, JSON.stringify(getVisibleTableColumns()));
  } catch {
    // Column preferences are optional; unavailable storage must not affect search.
  }
};

const applyTableColumns = () => {
  const visibleColumns = getVisibleTableColumns();
  const layout = fitOfferColumnWidths(tableColumnWidths, visibleColumns, resultsTable.clientWidth, cartActionColumnWidth);
  resultsTable.style.setProperty("--results-table-min-width", `${layout.totalWidth}px`);
  resultsTable.querySelectorAll("th[data-column]").forEach((header) => {
    header.style.width = visibleColumns.includes(header.dataset.column)
      ? `${layout.widths[header.dataset.column]}px`
      : "";
  });
  tableColumnsReset.hidden = visibleTableColumns.size === tableColumnIds.length;
  document.querySelectorAll("[data-column]").forEach((element) => {
    element.hidden = !visibleColumns.includes(element.dataset.column);
  });
  resultsTable.querySelectorAll("[data-column]").forEach((cell) => {
    cell.style.paddingInline = `${Math.min(12, (tableColumnWidths[cell.dataset.column] - 16) / 2)}px`;
    applyColumnAlignment(cell, tableColumnAlignments[cell.dataset.column]);
  });
  resultsBody.querySelectorAll(".results-table__empty td").forEach((cell) => {
    cell.colSpan = visibleColumns.length + 1;
  });
  Object.entries(filterSections).forEach(([column, section]) => {
    section.hidden = !isFilterColumnVisible(column);
  });
  tableColumnIds.filter((column) => !visibleTableColumns.has(column)).forEach((column) => {
    selectedFilterValuesByColumn.delete(column);
    filterRangesByColumn.delete(column);
  });
};

const restoreTableColumns = () => {
  try {
    const savedColumns = JSON.parse(localStorage.getItem(tableColumnsStorageKey));
    if (!Array.isArray(savedColumns)) {
      return;
    }
    const savedTableColumns = new Set(savedColumns.filter((column) => tableColumnIds.includes(column)));
    if (savedColumns.includes("price")) {
      savedTableColumns.add("markupPrice");
    }
    visibleTableColumns = savedColumns.includes("warehouse") && savedTableColumns.size === 0
      ? new Set(tableColumnIds)
      : savedTableColumns;
  } catch {
    localStorage.removeItem(tableColumnsStorageKey);
  }
};

const saveStpartsWarehouses = () => {
  try {
    localStorage.setItem(stpartsWarehousesStorageKey, JSON.stringify([...visibleStpartsWarehouses]));
  } catch {
    // Warehouse preferences are optional; unavailable storage must not affect search.
  }
};

const updateStpartsWarehouseInputs = () => {
  const hasSingleWarehouse = visibleStpartsWarehouses.size === 1;
  stpartsWarehouseInputs.forEach((input) => {
    input.checked = visibleStpartsWarehouses.has(input.value);
    input.disabled = hasSingleWarehouse && input.checked;
  });
};

const restoreStpartsWarehouses = () => {
  try {
    const savedColors = JSON.parse(localStorage.getItem(stpartsWarehousesStorageKey));
    visibleStpartsWarehouses = new Set(normalizeStpartsWarehouseColors(savedColors));
  } catch {
    localStorage.removeItem(stpartsWarehousesStorageKey);
  }
  updateStpartsWarehouseInputs();
};

const filterVisibleStpartsWarehouses = (items) => items.filter(
  (result) => isStpartsWarehouseVisible(result, visibleStpartsWarehouses),
);

const saveArmtekNonReturnable = () => {
  try {
    localStorage.setItem(armtekNonReturnableStorageKey, String(showArmtekNonReturnable));
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
};

const restoreArmtekNonReturnable = () => {
  try {
    showArmtekNonReturnable = localStorage.getItem(armtekNonReturnableStorageKey) === "true";
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
  armtekNonReturnableInput.checked = showArmtekNonReturnable;
};

const filterVisibleArmtekReturnable = (items) => items.filter(
  (result) => isArmtekReturnableVisible(result, showArmtekNonReturnable),
);

const savePartKomNonReturnable = () => {
  try {
    localStorage.setItem(partKomNonReturnableStorageKey, String(showPartKomNonReturnable));
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
};

const restorePartKomNonReturnable = () => {
  try {
    showPartKomNonReturnable = localStorage.getItem(partKomNonReturnableStorageKey) === "true";
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
  partKomNonReturnableInput.checked = showPartKomNonReturnable;
};

const filterVisiblePartKomReturnable = (items) => items.filter(
  (result) => isPartKomReturnableVisible(result, showPartKomNonReturnable),
);

const saveForumAutoNonReturnable = () => {
  try {
    localStorage.setItem(forumAutoNonReturnableStorageKey, String(showForumAutoNonReturnable));
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
};

const restoreForumAutoNonReturnable = () => {
  try {
    showForumAutoNonReturnable = localStorage.getItem(forumAutoNonReturnableStorageKey) === "true";
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
  forumAutoNonReturnableInput.checked = showForumAutoNonReturnable;
};

const filterVisibleForumAutoReturnable = (items) => items.filter(
  (result) => isForumAutoReturnableVisible(result, showForumAutoNonReturnable),
);

const saveAutopiterNonReturnable = () => {
  try {
    localStorage.setItem(autopiterNonReturnableStorageKey, String(showAutopiterNonReturnable));
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
};

const restoreAutopiterNonReturnable = () => {
  try {
    showAutopiterNonReturnable = localStorage.getItem(autopiterNonReturnableStorageKey) === "true";
  } catch {
    // Return preferences are optional; unavailable storage must not affect search.
  }
  autopiterNonReturnableInput.checked = showAutopiterNonReturnable;
};

const filterVisibleAutopiterReturnable = (items) => items.filter(
  (result) => isAutopiterReturnableVisible(result, showAutopiterNonReturnable),
);

const saveSearchState = () => {
  if (window.__aggregatorSuppressStateSave) return;
  if (window.aggregatorAuthState?.ready && !window.aggregatorAuthState?.user) return;
  if (document.body.classList.contains("auth-required")) return;
  try {
    syncActiveTab();
    localStorage.setItem(
      searchStateStorageKey,
      JSON.stringify({
        activeTabId,
        tabs: searchTabs.map((tab) => ({
          id: tab.id,
          article: tab.article,
          name: tab.name,
          enabledSuppliers: tab.enabledSuppliers,
          status: tab.status,
          results: tab.results.map(withoutOfferId),
          hasSearched: tab.hasSearched,
          articleVariants: tab.articleVariants,
          markupSettings: tab.markupSettings,
        })),
      }),
    );
  } catch {
    // Search state is a convenience cache; the app should keep working if storage is unavailable.
  }
};

window.addEventListener("pagehide", saveSearchState);

const restoreSearchState = () => {
  try {
    const rawState = localStorage.getItem(searchStateStorageKey);

    if (!rawState) {
      return;
    }

    const state = JSON.parse(rawState);

    if (Array.isArray(state.tabs) && state.tabs.length) {
      searchTabs = state.tabs.map((tab) => createSearchTab(tab));
      activeTabId = searchTabs.some((tab) => tab.id === state.activeTabId) ? state.activeTabId : searchTabs[0].id;
    } else {
      searchTabs = [
        createSearchTab({
          article: state.article,
          enabledSuppliers: state.enabledSuppliers,
          status: state.status,
          results: state.results,
          hasSearched: state.hasSearched,
        }),
      ];
      activeTabId = searchTabs[0].id;
    }
  } catch {
    localStorage.removeItem(searchStateStorageKey);
  }
};

const renderTabs = () => {
  newTabButton.hidden = Boolean(getNewSearchTab());
  searchTabsList.innerHTML = searchTabs
    .map((tab, index) => {
      const statusClass = tab.source ? "is-searching" : tab.results.length ? "is-completed" : "";
      const title = tab.name || tab.article || `Новый поиск ${index + 1}`;

      return `
       <button type="button" class="search-tab ${tab.id === activeTabId ? "active" : ""}" data-tab-id="${escapeHtml(tab.id)}" role="tab" aria-selected="${tab.id === activeTabId}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">
          <span class="search-tab__status ${statusClass}"></span><span class="search-tab__title">${escapeHtml(title)}</span>
           <span class="search-tab__close" data-close-tab-id="${escapeHtml(tab.id)}" aria-label="Закрыть вкладку">×</span>
        </button>
      `;
    })
    .join("");
};

const activateTab = (tabId) => {
  const tab = searchTabs.find((item) => item.id === tabId);

  if (!tab || tab.id === activeTabId) {
    return;
  }

  syncActiveTab();
  activeTabId = tab.id;
  results = tab.results;
  resetMainStock();
  results.forEach(mainStockLookup.add);
  checkSearchedArticleStock(tab);
  markupSettings = withSharedMarkupRules(tab.markupSettings);
  articleInput.value = tab.article;
  updateArticleAlphabetNotice();
  globalStatus.textContent = tab.status;
  setSearchUiState(Boolean(tab.source));
  updateSearchProgress(tab);
  renderTabs();
  renderResults();
  saveSearchState();
};

const closeTab = (tabId) => {
  const tabIndex = searchTabs.findIndex((tab) => tab.id === tabId);

  if (tabIndex === -1) {
    return;
  }

  syncActiveTab();
  const [tab] = searchTabs.splice(tabIndex, 1);
  if (tab.source) {
    tab.source.close();
    tab.source = null;
    stopSearchProgressTimerIfIdle();
  }

  if (!searchTabs.length) {
    const newTab = createSearchTab();
    searchTabs.push(newTab);
    activeTabId = null;
    renderTabs();
    activateTab(newTab.id);
    articleInput.focus();
    return;
  }

  if (tab.id === activeTabId) {
    const nextTab = searchTabs[Math.min(tabIndex, searchTabs.length - 1)];
    activeTabId = null;
    renderTabs();
    activateTab(nextTab.id);
    return;
  }

  renderTabs();
  saveSearchState();
};

const getVisibleSupplierOffers = (items) => filterVisibleAutopiterReturnable(filterVisibleArmtekReturnable(
  filterVisibleForumAutoReturnable(filterVisiblePartKomReturnable(filterVisibleStpartsWarehouses(items))),
));

const filterOfferWindow = (items, selected, lookup) => {
  if (selected === "soon") return items.filter((result) => isOfferDueSoon(result));
  if (selected === "stock") return items.filter((result) => lookup.get(result));
  if (selected === "recommended") return items.filter((result) => isOfferRecommended(result));
  if (selected === "dealer") return items.filter((result) => isAutopiterDealer(result));
  return items;
};

const showStockTab = (buttons, items, lookup) => {
  const stock = buttons.find((button) => button.dataset.deliveryWindow === "stock");
  if (stock.hidden && items.some((result) => lookup.get(result))) stock.hidden = false;
};

const syncOfferTabs = (buttons, items, lookup, selected, select) => {
  const soon = buttons.find((button) => button.dataset.deliveryWindow === "soon");
  const stock = buttons.find((button) => button.dataset.deliveryWindow === "stock");
  const recommended = buttons.find((button) => button.dataset.deliveryWindow === "recommended");
  const dealer = buttons.find((button) => button.dataset.deliveryWindow === "dealer");
  soon.hidden = !items.some((result) => isOfferDueSoon(result));
  stock.hidden = !items.some((result) => lookup.get(result));
  if (recommended) {
    let recCount = 0;
    for (const item of items) if (isOfferRecommended(item)) recCount += 1;
    recommended.hidden = recCount === 0;
    const labelEl = recommended.querySelector(".offer-recommended-label");
    if (labelEl) labelEl.textContent = recCount > 0 ? `Рекомендации к покупке (${recCount})` : "Рекомендации к покупке";
  }
  if (dealer) {
    let dealerCount = 0;
    for (const item of items) if (isAutopiterDealer(item)) dealerCount += 1;
    dealer.hidden = dealerCount === 0;
    const labelEl = dealer.querySelector(".offer-dealer-label");
    if (labelEl) labelEl.textContent = dealerCount > 0 ? `Дилер (${dealerCount})` : "Дилер";
  }
  const current = buttons.find((button) => button.dataset.deliveryWindow === selected);
  if (current.hidden) select("all");
  const active = current.hidden ? buttons[0] : current;
  for (const button of buttons) {
    button.setAttribute("aria-selected", String(button === active));
    button.tabIndex = button === active ? 0 : -1;
  }
  if (current.hidden && document.activeElement === current) active.focus({ preventScroll: true });
};

const localStockAttributes = (kind) => kind ? ` data-local-stock="${kind}"` : "";
const partLookupAttrs = (result) => `data-open-nomenclature-part data-part-article="${escapeHtml(result?.article || "")}" data-part-brand="${escapeHtml(result?.brand || "")}" data-part-title="${escapeHtml(result?.title || "")}"`;
const localStockBadge = (kind, result, quantity = null) => kind
  ? `<button type="button" class="local-stock-badge local-stock-badge--interactive" data-stock-kind="${kind}" ${partLookupAttrs(result)} title="Открыть карточку товара в 1С">${stockLabel(kind, quantity)}</button>`
  : "";

const paintLocalStock = (body, offers, index, lookup) => {
  for (const row of body.rows) {
    const offer = offers[row.dataset[index]];
    const kind = lookup.get(offer);
    const qty = lookup.getQuantity(offer);
    if (!kind) continue;
    const signature = `${kind}:${qty ?? ""}`;
    if (row.dataset.localStockSignature === signature) continue;
    row.dataset.localStock = kind;
    row.dataset.localStockSignature = signature;
    const articleCell = row.querySelector('[data-label="Артикул"]');
    const existing = articleCell?.querySelector(".local-stock-badge");
    if (existing) existing.remove();
    articleCell?.insertAdjacentHTML("beforeend", localStockBadge(kind, offer, qty));
  }
};

const selectMainOfferWindow = (selected) => {
  if (selected === "soon" && mainOfferWindow !== "soon") {
    mainSortBeforeSoon = { ...sortState };
    sortState = { key: "deliveryDate", direction: "ascending" };
  } else if (selected !== "soon" && mainOfferWindow === "soon") {
    sortState = mainSortBeforeSoon;
    mainSortBeforeSoon = null;
  }
  mainOfferWindow = selected;
};

const selectAnalogOfferWindow = (selected) => {
  if (selected === "soon" && analogOfferWindow !== "soon") {
    analogSortBeforeSoon = { ...analogSortState };
    analogSortState = { key: "deliveryDate", direction: "ascending" };
  } else if (selected !== "soon" && analogOfferWindow === "soon") {
    analogSortState = analogSortBeforeSoon;
    analogSortBeforeSoon = null;
  }
  analogOfferWindow = selected;
};

const renderOfferLink = (result, text, title = text) => {
  const link = getSafeResultLink(result.link);
  const safeText = escapeHtml(text);
  return link
    ? `<a class="result-offer-link" href="${escapeHtml(link)}" target="_blank" rel="noreferrer" title="${escapeHtml(title)}">${safeText}</a>`
    : safeText;
};

const renderOfferTitleControl = (result) => {
  const link = getSafeResultLink(result.link);
  const safeTitle = escapeHtml(result.title);
  const attrs = partLookupAttrs(result);
  if (link) {
    return `<a class="result-offer-link" href="${escapeHtml(link)}" target="_blank" rel="noreferrer" title="${safeTitle}">${safeTitle}</a>`
      + `<button type="button" class="part-card-icon-btn" ${attrs} aria-label="Открыть карточку в 1С: ${safeTitle}" title="Открыть карточку товара в 1С">1С</button>`;
  }
  return `<button type="button" class="part-card-link" ${attrs} title="Открыть карточку товара в 1С">${safeTitle}</button>`;
};

const renderResults = () => {
  const notice = articleVariantNotice(getActiveTab()?.articleVariants);
  articleNotice.hidden = !notice;
  articleNoticeText.textContent = notice;
  tableColumnIds.filter((column) => !visibleTableColumns.has(column)).forEach((column) => {
    selectedFilterValuesByColumn.delete(column);
    filterRangesByColumn.delete(column);
  });

  const exactResults = results.filter((result) => result.isAnalog !== true);
  const visible = getVisibleSupplierOffers(exactResults);
  syncOfferTabs(mainDeliveryTabs, visible, mainStockLookup, mainOfferWindow, selectMainOfferWindow);
  const visibleExactResults = filterOfferWindow(visible, mainOfferWindow, mainStockLookup);
  const filteredResults = getFilteredResults(visibleExactResults, tableSearchTerm, markupSettings);
  const sortedResults = [...filteredResults].sort((left, right) =>
    compareResults(left, right, sortState, markupSettings, mainOfferWindow === "soon"));
  const resultIndices = new Map(results.map((result, index) => [result, index]));
  const bestPrice = findBestPriceResult(filteredResults, getMarkupPrice, compareSupplierPriority);
  const isSearching = Boolean(getActiveTab()?.source);
  updateMainResultVisibility(isSearching, Boolean(getActiveTab()?.hasSearched));
  updateSortHeaders(sortButtons, sortState);
  syncMobileMainSort(sortState);
  const renderResult = (result, settings) => {
    const supplierName = supplierNames[result.supplier] ?? result.supplier;
    const deliveryDate = result.supplier === "mladov" && !result.deliveryDate
      ? "-"
      : formatDeliveryDate(result.deliveryDate, result.deliveryDateApproximate, result.deliveryDateTo);
    const isBestPrice = result === bestPrice;
    const stock = mainStockLookup.get(result);
    const warnings = matchProductWarnings(result);
    const warningMarkup = renderWarningBadgeHtml(warnings);
    const recommendedMatches = matchRecommendedBrands(result);
    const dealerRow = isAutopiterDealer(result);
    const canEditRecommended = Boolean(window.aggregatorAuthState?.user?.isAdmin);
    const brandRecommendMarkup = renderBrandRecommendControlHtml(result, recommendedMatches, canEditRecommended);

    return `
      <tr class="results-table__row main-result-row${isBestPrice ? " is-best-price" : ""}${warnings.length ? " offer-row--has-warning" : ""}${recommendedMatches.length ? " offer-row--recommended" : ""}${dealerRow ? " offer-row--dealer" : ""}" data-result-index="${resultIndices.get(result)}"${localStockAttributes(stock)} tabindex="${isSearching ? "-1" : "0"}" aria-disabled="${isSearching}" aria-label="Действия для ${escapeHtml(result.title)}">
        <td data-column="supplier" data-label="Поставщик">${escapeHtml(supplierName)}</td>
        <td data-column="brand" data-label="Бренд"><div class="offer-brand-cell"><span class="offer-brand-cell__name">${escapeHtml(formatBrand(result.brand))}</span>${brandRecommendMarkup}</div></td>
        <td data-column="article" data-label="Артикул">${renderOfferLink(result, formatArticle(result.article))}${localStockBadge(stock, result, mainStockLookup.getQuantity(result))}</td>
        <td data-column="title" data-label="Наименование"><div class="result-title-stack"><div class="result-title-cell">${renderOfferTitleControl(result)}${photoSearchButtonMarkup}</div>${warningMarkup}</div></td>
        <td data-column="deliveryDate" data-label="Доставка"><span class="delivery-date${hasOfferDeliveryWarning(result.supplier, result.deliveryDate, result.deliveryDateTo, undefined, result) ? " delivery-date--warning" : ""}"${isRosskoPartnerOffer(result) ? ' title="Партнёрский склад Росско. Неточные сроки поставки"' : ""}>${escapeHtml(deliveryDate)}</span>${renderDeliveryWarehouse(result)}</td>
        <td data-column="quantity" data-label="Остаток">${escapeHtml(formatQuantity(result.quantity))}${renderOfferMultiplicityBadge(result)}</td>
        <td data-column="markupPrice" data-label="Цена"><span class="main-result-price">${escapeHtml(formatPrice(getMarkupPrice(result, settings)))}</span>${showPurchasePrice(markupSettings) ? `<span class="main-result-purchase-price">${escapeHtml(formatPrice(result.price))}</span>` : ""}${isBestPrice ? '<span class="main-best-price">Лучшая цена</span>' : ""}</td>
        ${renderCartOfferControls(result)}
      </tr>
    `;
  };
  const renderEmptyRow = (message) => `
      <tr class="results-table__empty"><td colspan="${Math.max(getVisibleTableColumns().length + 1, 1)}">${message}</td></tr>
  `;

  const emptyMessage = exactResults.length ? "Нет позиций с выбранными условиями." : "По вашему запросу ничего не найдено.";
  hideWarehouseTooltip();
  resultsBody.innerHTML = sortedResults.length
    ? sortedResults.map((result) => renderResult(result, markupSettings)).join("")
    : renderEmptyRow(emptyMessage);
  applyTableColumns();
  updateResultCount(sortedResults);
  renderFilterValues(visibleExactResults, filteredResults);
};

const setMarkupSettings = (settings) => {
  markupSettings = settings;
  const tab = getActiveTab();
  if (tab) tab.markupSettings = settings;
  renderResults();
  if (analogSourceResult) renderAnalogSource(analogSourceResult);
  renderAnalogRowsNow();
  cartUi.renderPrices();
  saveSearchState();
};

const markupRulesPath = "/api/ui-preferences/markup";
const loadSharedMarkupRules = () => {
  markupRulesLoad ??= fetch(markupRulesPath, { cache: "no-store", signal: AbortSignal.timeout(10000) }).then(async (response) => {
    if (!response.ok) throw new Error("Не удалось загрузить общую наценку.");
    const { rules } = await response.json();
    sharedMarkupRules = rules === null ? null : validateMarkupRules(rules);
    if (sharedMarkupRules && JSON.stringify(sharedMarkupRules) !== JSON.stringify(validateMarkupRules(markupSettings))) {
      setMarkupSettings(withSharedMarkupRules(markupSettings));
    }
  }).catch(() => { markupRulesLoad = undefined; });
  return markupRulesLoad;
};

const saveMarkupSettings = async (settings) => {
  if (sharedMarkupRules === undefined) {
    throw new Error("Не удалось загрузить общую наценку. Откройте настройки повторно.");
  }
  const rulesJson = JSON.stringify(validateMarkupRules(settings));
  if (rulesJson !== JSON.stringify(sharedMarkupRules)) {
    try {
      const response = await fetch(markupRulesPath, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: rulesJson, signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      sharedMarkupRules = validateMarkupRules((await response.json()).rules);
    } catch {
      throw new Error("Не удалось сохранить общую наценку. Повторите попытку.");
    }
  }
  setMarkupSettings(withSharedMarkupRules(settings));
};

const setAnalogFiltersSidebarWidth = (value) => {
  const width = Number(value);
  if (!Number.isFinite(width)) {
    return;
  }
  const normalizedWidth = Math.min(420, Math.max(180, Math.round(width / 10) * 10));
  analogFiltersSidebar.style.setProperty("--filters-sidebar-width", `${normalizedWidth}px`);
  try {
    localStorage.setItem(analogFiltersWidthStorageKey, String(normalizedWidth));
  } catch {
    // The panel remains resizable for this session when storage is unavailable.
  }
};

const restoreAnalogFiltersSidebarWidth = () => {
  try {
    setAnalogFiltersSidebarWidth(localStorage.getItem(analogFiltersWidthStorageKey) ?? 200);
  } catch {
    setAnalogFiltersSidebarWidth(200);
  }
};

const setAnalogFiltersSidebarOpen = (open) => {
  analogFiltersSidebar.hidden = !open;
  analogFiltersToggle.setAttribute("aria-expanded", String(open));
  analogFiltersToggle.setAttribute("aria-label", open ? "Скрыть фильтры" : "Открыть фильтры");
  analogFiltersToggle.title = open ? "Скрыть фильтры" : "Открыть фильтры";
};

const resetSearchState = () => {
  tableSearchTerm = "";
  tableSearchInput.value = "";
  results = [];
  resetMainStock();
  selectedFilterValuesByColumn.clear();
  filterRangesByColumn.clear();
  const tab = getActiveTab();
  if (tab) {
    tab.results = results;
  }
  renderResults();
  saveSearchState();
};

const closeActiveSource = () => {
  const tab = getActiveTab();

  if (tab?.source) {
    tab.source.close();
    tab.source = null;
  }

  if (tab) {
    tab.source = null;
  }
  stopSearchProgressTimerIfIdle();
};

const settingsUi = bootstrapSettingsUi({
  drawer: settingsDrawer,
  closeSettings: () => closeSettings(),
});

const openSettings = (sectionId) => {
  settingsUi.open(typeof sectionId === "string" ? sectionId : undefined);
  loadSessions().catch(() => undefined);
  rosskoOrderSettings.refresh();
  supplierCounterpartiesSettings.refresh();
};

const closeSettings = () => {
  settingsUi.close();
  supplierCounterpartiesSettings.close();
};

supplierNoticeSettingsButton?.addEventListener("click", () => {
  openSettings("suppliers-settings");
});

const supplierMonitorInputs = new Map();
const feedbackBySupplier = {
  rossko: rosskoAuthFeedback,
  armtek: armtekAuthFeedback,
  "part-kom": partKomAuthFeedback,
  stparts: stpartsAuthFeedback,
  "forum-auto": forumAutoAuthFeedback,
  autopiter: autopiterAuthFeedback,
  motordetal: motorDetalAuthFeedback,
  mladov: mladovAuthFeedback,
};

for (const card of document.querySelectorAll("#suppliers-settings > .auth-card[data-supplier]")) {
  const supplier = card.dataset.supplier;
  if (!supplier || !supplierIds.includes(supplier)) continue;
  const label = document.createElement("label");
  label.className = "supplier-monitor-toggle";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.className = "supplier-monitor-input";
  input.dataset.supplierMonitor = supplier;
  const text = document.createElement("span");
  text.textContent = "Предупреждать при отключении";
  label.append(input, text);
  const feedback = card.querySelector(".auth-feedback");
  if (feedback) {
    feedback.after(label);
  } else {
    card.append(label);
  }
  supplierMonitorInputs.set(supplier, input);
  input.addEventListener("change", async () => {
    const desired = input.checked;
    input.disabled = true;
    try {
      const response = await fetch(`/api/suppliers/${encodeURIComponent(supplier)}/monitoring`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ monitored: desired }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.message ?? "Не удалось сохранить настройку предупреждений");
      }
      sessionCardUpdaters[supplier]?.(payload.session);
    } catch (error) {
      input.checked = !desired;
      const feedbackEl = feedbackBySupplier[supplier];
      if (feedbackEl) {
        feedbackEl.textContent = error instanceof Error ? error.message : "Не удалось сохранить настройку предупреждений";
      }
    } finally {
      input.disabled = false;
    }
  });
}

const syncSupplierCardChrome = (supplier, session, pill, form, connectButton, logoutButton, feedback) => {
  updateSupplierNotice(session);
  const state = normalizeSessionNoticeState(session);
  pill.dataset.status = sessionPillStatus(session);
  pill.textContent = sessionPillText(session);
  form.dataset.authorized = String(state.authorized);
  const card = form.closest(".auth-card");
  if (card) {
    card.dataset.monitored = String(state.monitored);
    card.dataset.authLost = String(state.authLost);
    card.dataset.needsAttention = String(!state.authorized && (state.monitored || state.authLost));
  }
  const monitorInput = supplierMonitorInputs.get(supplier);
  if (monitorInput) {
    monitorInput.checked = state.monitored;
  }
  connectButton.hidden = state.authorized;
  logoutButton.hidden = !state.authorized;
  feedback.textContent = "";
};

const updateRosskoSessionCard = (session) => {
  syncSupplierCardChrome("rossko", session, rosskoSessionPill, rosskoAuthForm, rosskoConnectButton, rosskoLogoutButton, rosskoAuthFeedback);
  rosskoOrderSettings.setAuthorized(session.authorized);
};

const updateArmtekSessionCard = (session) => {
  syncSupplierCardChrome("armtek", session, armtekSessionPill, armtekAuthForm, armtekConnectButton, armtekLogoutButton, armtekAuthFeedback);
};

const updatePartKomSessionCard = (session) => {
  syncSupplierCardChrome("part-kom", session, partKomSessionPill, partKomAuthForm, partKomConnectButton, partKomLogoutButton, partKomAuthFeedback);
};

const updateStpartsSessionCard = (session) => {
  syncSupplierCardChrome("stparts", session, stpartsSessionPill, stpartsAuthForm, stpartsConnectButton, stpartsLogoutButton, stpartsAuthFeedback);
};

const updateForumAutoSessionCard = (session) => {
  syncSupplierCardChrome("forum-auto", session, forumAutoSessionPill, forumAutoAuthForm, forumAutoConnectButton, forumAutoLogoutButton, forumAutoAuthFeedback);
};

const updateAutopiterSessionCard = (session) => {
  syncSupplierCardChrome("autopiter", session, autopiterSessionPill, autopiterAuthForm, autopiterConnectButton, autopiterLogoutButton, autopiterAuthFeedback);
};

const updateMotorDetalSessionCard = (session) => {
  syncSupplierCardChrome("motordetal", session, motorDetalSessionPill, motorDetalAuthForm, motorDetalConnectButton, motorDetalLogoutButton, motorDetalAuthFeedback);
};

const updateMladovSessionCard = (session) => {
  syncSupplierCardChrome("mladov", session, mladovSessionPill, mladovAuthForm, mladovConnectButton, mladovLogoutButton, mladovAuthFeedback);
};

const sessionCardUpdaters = {
  rossko: updateRosskoSessionCard,
  armtek: updateArmtekSessionCard,
  "part-kom": updatePartKomSessionCard,
  stparts: updateStpartsSessionCard,
  "forum-auto": updateForumAutoSessionCard,
  autopiter: updateAutopiterSessionCard,
  motordetal: updateMotorDetalSessionCard,
  mladov: updateMladovSessionCard,
};

const updateSessionCards = (sessions) => {
  if (Array.isArray(sessions)) {
    sessions.forEach((session) => sessionCardUpdaters[session?.supplier]?.(session));
  }
};

const loadSessions = async () => {
  const response = await fetch("/api/suppliers/sessions");
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message ?? "Не удалось получить состояние поставщиков");
  updateSessionCards(payload.sessions);
};

const postJson = async (url, body) => {
  const response = await fetch(url, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.message ?? "Request failed");
  }

  return payload;
};

const showSearchToast = (message, tone = "notice") => {
  if (searchToastTimer !== null) window.clearTimeout(searchToastTimer);
  searchToast.textContent = message;
  searchToast.dataset.tone = tone;
  searchToast.hidden = false;
  searchToastTimer = window.setTimeout(() => { searchToast.hidden = true; searchToastTimer = null; }, 4_000);
};

const showIncompleteSearchWarning = (tab) => {
  const warnings = buildIncompleteSearchWarnings(
    tab.enabledSuppliers.filter((supplier) => tab.supplierStatuses[supplier] !== "auth_error"),
    tab.supplierStatuses,
    supplierNames,
    tab.supplierStatusDetails,
  );
  if (!warnings.length) {
    return;
  }

  showSearchToast(`Поиск выполнен не полностью: ${warnings.join("; ")}`, "error");
};

const handleAuthorizeResult = (session, supplier, feedbackElement, rejectedMessage, updateSessionCard) => {
  updateSessionCard(session);

  if (session.authorized) {
    feedbackElement.textContent = "";
    return;
  }

  feedbackElement.textContent = session.details ?? rejectedMessage;
};

const showAuthorizeError = (feedbackElement, error) => {
  feedbackElement.textContent = error.message;
};

const showAuthFeedback = (feedbackElement, message = "") => {
  feedbackElement.textContent = message;
};

const setAuthCardLoading = (form, isLoading) => {
  const card = form.closest(".auth-card");

  if (!card) {
    return;
  }

  let loadingElement = card.querySelector(".auth-card__loading");

  if (!loadingElement) {
    loadingElement = document.createElement("div");
    loadingElement.className = "auth-card__loading";
    loadingElement.hidden = true;
    loadingElement.innerHTML = '<div class="auth-card__loading-content"><span class="auth-card__loading-spinner" aria-hidden="true"></span><div><strong>Подключаем</strong></div></div>';
    card.append(loadingElement);
  }

  card.toggleAttribute("data-loading", isLoading);
  loadingElement.hidden = !isLoading;
  form.querySelectorAll("input, button").forEach((element) => {
    element.disabled = isLoading;
  });
};

const clearAuthInputs = (...inputs) => {
  inputs.forEach((input) => {
    input.value = "";
  });
};

settingsToggle.addEventListener("click", openSettings);
settingsClose.addEventListener("click", closeSettings);
settingsBackdrop.addEventListener("click", closeSettings);
const syncOfferFilterLayout = () => {
  setFiltersSidebarOpen(!mobileOfferLayout.matches);
  setAnalogFiltersSidebarOpen(!mobileOfferLayout.matches && analogSearchCompleted);
};
syncOfferFilterLayout();
mobileOfferLayout.addEventListener("change", syncOfferFilterLayout);
filtersToggle.addEventListener("click", () => setFiltersSidebarOpen(filtersSidebar.hidden));
analogFiltersToggle.addEventListener("click", () => setAnalogFiltersSidebarOpen(analogFiltersSidebar.hidden));
document.addEventListener("click", (event) => {
  const toggle = event.target.closest(".password-toggle");
  if (!toggle) return;
  const input = toggle.closest(".password-field")?.querySelector("input");
  if (!input) return;
  const isHidden = input.type === "password";
  input.type = isHidden ? "text" : "password";
  toggle.setAttribute("aria-label", isHidden ? "Скрыть пароль" : "Показать пароль");
  toggle.setAttribute("aria-pressed", String(isHidden));
});
document.addEventListener("focusout", (event) => {
  const passwordField = event.target.closest(".password-field");
  if (passwordField && !passwordField.contains(event.relatedTarget)) hidePassword(passwordField);
});
document.addEventListener("click", (event) => {
  if (!resultContextMenu.hidden && !resultContextMenu.contains(event.target)) {
    hideResultContextMenu();
  }
  if (!tabContextMenu.hidden && !tabContextMenu.contains(event.target)) {
    hideTabContextMenu();
  }
});

const hideWarehouseTooltip = () => {
  const owner = document.querySelector('[aria-describedby="warehouse-tooltip"]');
  owner?.removeAttribute("aria-describedby");
  warehouseTooltip.hidden = true;
};

const showWarehouseTooltip = (owner) => {
  const text = owner.dataset.tooltip;
  if (!text) {
    return;
  }
  warehouseTooltip.textContent = text;
  warehouseTooltip.hidden = false;
  owner.setAttribute("aria-describedby", "warehouse-tooltip");
  const ownerBounds = owner.getBoundingClientRect();
  const tooltipBounds = warehouseTooltip.getBoundingClientRect();
  const left = Math.max(8, Math.min(ownerBounds.left, window.innerWidth - tooltipBounds.width - 8));
  const below = ownerBounds.bottom + 8;
  const top = below + tooltipBounds.height <= window.innerHeight - 8
    ? below
    : Math.max(8, ownerBounds.top - tooltipBounds.height - 8);
  warehouseTooltip.style.left = `${left}px`;
  warehouseTooltip.style.top = `${top}px`;
};

document.addEventListener("mouseover", (event) => {
  const owner = event.target.closest?.(".warehouse-code[data-tooltip], .autopiter-badge[data-tooltip]");
  if (owner) {
    showWarehouseTooltip(owner);
  }
});
document.addEventListener("mouseout", (event) => {
  if (event.target.closest?.(".warehouse-code[data-tooltip], .autopiter-badge[data-tooltip]")) {
    hideWarehouseTooltip();
  }
});
document.addEventListener("focusin", (event) => {
  const owner = event.target.closest?.(".warehouse-code[data-tooltip], .autopiter-badge[data-tooltip]");
  if (owner) {
    showWarehouseTooltip(owner);
  }
});
document.addEventListener("focusout", (event) => {
  if (event.target.closest?.(".warehouse-code[data-tooltip], .autopiter-badge[data-tooltip]")) {
    hideWarehouseTooltip();
  }
});
document.addEventListener("keydown", (event) => {
  const openModal = !articleAnalogsModal.hidden ? articleAnalogsModal : !analogsModal.hidden ? analogsModal : null;
  if (event.key === "Tab" && openModal) {
    const focusable = [...openModal.querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex='0']")]
      .filter((element) => element.offsetParent !== null);
    if (!focusable.length) {
      event.preventDefault();
      openModal.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === openModal)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.key !== "Escape") {
    return;
  }
  if (!tabContextMenu.hidden) {
    hideTabContextMenu(true);
  } else if (!resultContextMenu.hidden) {
    hideResultContextMenu(true);
  } else if (!articleAnalogsModal.hidden) {
    closeArticleAnalogsModal();
  } else if (!analogsModal.hidden) {
    closeAnalogsModal();
  }
});

filtersSidebar.addEventListener("click", (event) => {
  const button = event.target.closest("[data-filter-value]");
  if (!(button instanceof HTMLButtonElement)) {
    return;
  }
  const column = button.dataset.filterColumn;
  const value = button.dataset.filterValue;
  if (!column || value === undefined) {
    return;
  }
  const selectedValues = getSelectedFilterValues(column);
  if (selectedValues.has(value)) {
    selectedValues.delete(value);
  } else {
    selectedValues.add(value);
  }
  selectedFilterValuesByColumn.set(column, selectedValues);
  renderResults();
});

filtersSidebar.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) {
    return;
  }

  if (input.dataset.filterRange && input.dataset.filterColumn) {
    filterRangesByColumn.set(input.dataset.filterColumn, {
      ...getFilterRange(input.dataset.filterColumn),
      [input.dataset.filterRange]: input.value,
    });
    renderResults();
  }
});

let filtersResizeStart = null;
const filtersCloseThresholdRatio = 0.02;

const getFiltersCloseWidth = (sidebar) => {
  const workspace = sidebar.closest(".workspace, .analogs-workspace");
  return (workspace?.getBoundingClientRect().width ?? 0) * filtersCloseThresholdRatio;
};

filtersResize.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  filtersResizeStart = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startWidth: filtersSidebar.getBoundingClientRect().width,
  };
  filtersResize.setPointerCapture(event.pointerId);
});

filtersResize.addEventListener("pointermove", (event) => {
  if (!filtersResizeStart || event.pointerId !== filtersResizeStart.pointerId) {
    return;
  }
  const width = filtersResizeStart.startWidth + event.clientX - filtersResizeStart.startX;
  if (width <= getFiltersCloseWidth(filtersSidebar)) {
    filtersResizeStart = null;
    filtersResize.releasePointerCapture(event.pointerId);
    setFiltersSidebarOpen(false);
    return;
  }
  setFiltersSidebarWidth(width);
});

filtersResize.addEventListener("pointerup", (event) => {
  if (filtersResizeStart && event.pointerId === filtersResizeStart.pointerId) {
    filtersResizeStart = null;
  }
});

filtersResize.addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight"].includes(event.key)) {
    return;
  }
  event.preventDefault();
  const width = filtersSidebar.getBoundingClientRect().width;
  if (event.key === "ArrowLeft" && width <= 180) {
    setFiltersSidebarOpen(false);
    return;
  }
  setFiltersSidebarWidth(width + (event.key === "ArrowRight" ? 10 : -10));
});

filtersReset.addEventListener("click", () => {
  selectedFilterValuesByColumn.clear();
  filterRangesByColumn.clear();
  renderResults();
});

let analogFiltersResizeStart = null;

analogFiltersResize.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  analogFiltersResizeStart = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startWidth: analogFiltersSidebar.getBoundingClientRect().width,
  };
  analogFiltersResize.setPointerCapture(event.pointerId);
});

analogFiltersResize.addEventListener("pointermove", (event) => {
  if (!analogFiltersResizeStart || event.pointerId !== analogFiltersResizeStart.pointerId) {
    return;
  }
  const width = analogFiltersResizeStart.startWidth + event.clientX - analogFiltersResizeStart.startX;
  if (width <= getFiltersCloseWidth(analogFiltersSidebar)) {
    analogFiltersResizeStart = null;
    analogFiltersResize.releasePointerCapture(event.pointerId);
    setAnalogFiltersSidebarOpen(false);
    return;
  }
  setAnalogFiltersSidebarWidth(width);
});

analogFiltersResize.addEventListener("pointerup", (event) => {
  if (analogFiltersResizeStart && event.pointerId === analogFiltersResizeStart.pointerId) {
    analogFiltersResizeStart = null;
  }
});

analogFiltersResize.addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight"].includes(event.key)) {
    return;
  }
  event.preventDefault();
  const width = analogFiltersSidebar.getBoundingClientRect().width;
  if (event.key === "ArrowLeft" && width <= 180) {
    setAnalogFiltersSidebarOpen(false);
    return;
  }
  setAnalogFiltersSidebarWidth(width + (event.key === "ArrowRight" ? 10 : -10));
});

analogsModal.addEventListener("click", (event) => {
  const button = event.target.closest("[data-analog-filter-column][data-analog-filter-value]");
  if (!button) {
    return;
  }
  const column = button.dataset.analogFilterColumn;
  const value = button.dataset.analogFilterValue;
  if (!column || value === undefined) {
    return;
  }
  const selectedValues = getSelectedAnalogFilterValues(column);
  if (selectedValues.has(value)) {
    selectedValues.delete(value);
  } else {
    selectedValues.add(value);
  }
  selectedAnalogFilterValuesByColumn.set(column, selectedValues);
  analogVisibleLimit = 200;
  renderAnalogRowsNow();
});

analogsModal.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.dataset.analogFilterRange || !input.dataset.analogFilterColumn) {
    return;
  }
  analogFilterRangesByColumn.set(input.dataset.analogFilterColumn, {
    ...getAnalogFilterRange(input.dataset.analogFilterColumn),
    [input.dataset.analogFilterRange]: input.value,
  });
  analogVisibleLimit = 200;
  renderAnalogRowsNow();
});

analogFiltersReset.addEventListener("click", () => {
  selectedAnalogFilterValuesByColumn.clear();
  analogFilterRangesByColumn.clear();
  analogVisibleLimit = 200;
  renderAnalogRowsNow();
});

searchTabsList.addEventListener("click", (event) => {
  const closeButton = event.target.closest("[data-close-tab-id]");
  if (closeButton) {
    event.preventDefault();
    event.stopPropagation();
    closeTab(closeButton.dataset.closeTabId);
    return;
  }

  const tab = event.target.closest("[data-tab-id]");

  if (tab) {
    activateTab(tab.dataset.tabId);
  }
});

const hideTabContextMenu = (restoreFocus = false) => {
  tabCloseMenu.hide();
  tabContextMenu.hidden = true;
  contextMenuTabId = null;
  if (restoreFocus && contextMenuTabAnchor?.isConnected) {
    contextMenuTabAnchor.focus();
  }
  contextMenuTabAnchor = null;
};

const showTabContextMenu = (tabId, clientX, clientY, anchor) => {
  contextMenuTabId = tabId;
  contextMenuTabAnchor = anchor;
  tabCloseMenu.refresh();
  tabContextMenu.hidden = false;
  const bounds = tabContextMenu.getBoundingClientRect();
  tabContextMenu.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth - bounds.width - 8))}px`;
  tabContextMenu.style.top = `${Math.max(8, Math.min(clientY, window.innerHeight - bounds.height - 8))}px`;
  renameTabButton.focus();
};

const tabCloseMenu = setupTabCloseMenu(tabContextMenu, {
  getTabs: () => searchTabs,
  getSelectedId: () => contextMenuTabId,
  closeTabs: (ids) => {
    hideTabContextMenu();
    ids.forEach(closeTab);
    const active = [...searchTabsList.querySelectorAll("[data-tab-id]")].find((button) => button.dataset.tabId === activeTabId);
    active?.focus();
  },
});

const renameTab = (tabId) => {
  const tab = searchTabs.find((item) => item.id === tabId);
  if (!tab) {
    return;
  }
  const index = searchTabs.indexOf(tab);
  const defaultName = tab.article || `Новый поиск ${index + 1}`;
  const name = window.prompt("Введите название вкладки", tab.name || defaultName);
  if (name === null) {
    return;
  }
  tab.name = normalizeTabName(name);
  renderTabs();
  saveSearchState();
};

searchTabsList.addEventListener("contextmenu", (event) => {
  const tab = event.target.closest("[data-tab-id]");
  if (!tab) {
    return;
  }
  event.preventDefault();
  showTabContextMenu(tab.dataset.tabId, event.clientX, event.clientY, tab);
});

searchTabsList.addEventListener("keydown", (event) => {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) {
    return;
  }
  const tab = event.target.closest("[data-tab-id]");
  if (!tab) {
    return;
  }
  event.preventDefault();
  const bounds = tab.getBoundingClientRect();
  showTabContextMenu(tab.dataset.tabId, bounds.left + 16, bounds.top + 16, tab);
});

renameTabButton.addEventListener("click", () => {
  const tabId = contextMenuTabId;
  hideTabContextMenu();
  if (tabId) {
    renameTab(tabId);
  }
});

newTabButton.addEventListener("click", () => {
  syncActiveTab();

  const existingNewTab = getNewSearchTab();
  if (existingNewTab) {
    if (existingNewTab.id !== activeTabId) {
      activeTabId = null;
      activateTab(existingNewTab.id);
    }
    articleInput.focus();
    return;
  }

  const tab = createSearchTab();
  searchTabs.push(tab);
  activeTabId = null;
  renderTabs();
  activateTab(tab.id);
  articleInput.focus();
});

articleInput.addEventListener("input", () => {
  updateArticleAlphabetNotice();
  saveSearchState();
});
tableColumnInputs.forEach((input) => {
  input.addEventListener("change", () => {
    visibleTableColumns = new Set(tableColumnInputs.filter((candidate) => candidate.checked).map((candidate) => candidate.value));
    saveTableColumns();
    settingsUi.refreshBadges();
    renderResults();
  });
});
tableColumnsReset.addEventListener("click", () => {
  tableColumnInputs.forEach((input) => {
    input.checked = true;
  });
  visibleTableColumns = new Set(tableColumnIds);
  saveTableColumns();
  settingsUi.refreshBadges();
  renderResults();
});

stpartsWarehouseInputs.forEach((input) => {
  input.addEventListener("change", () => {
    const selectedColors = stpartsWarehouseInputs
      .filter((candidate) => candidate.checked)
      .map((candidate) => candidate.value);
    visibleStpartsWarehouses = new Set(normalizeStpartsWarehouseColors(selectedColors));
    updateStpartsWarehouseInputs();
    saveStpartsWarehouses();
    renderResults();
    renderAnalogRows();
  });
});

armtekNonReturnableInput.addEventListener("change", () => {
  showArmtekNonReturnable = armtekNonReturnableInput.checked;
  saveArmtekNonReturnable();
  renderResults();
  renderAnalogRows();
});

partKomNonReturnableInput.addEventListener("change", () => {
  showPartKomNonReturnable = partKomNonReturnableInput.checked;
  savePartKomNonReturnable();
  renderResults();
  renderAnalogRows();
});

forumAutoNonReturnableInput.addEventListener("change", () => {
  showForumAutoNonReturnable = forumAutoNonReturnableInput.checked;
  saveForumAutoNonReturnable();
  renderResults();
  renderAnalogRows();
});

autopiterNonReturnableInput.addEventListener("change", () => {
  showAutopiterNonReturnable = autopiterNonReturnableInput.checked;
  saveAutopiterNonReturnable();
  renderResults();
  renderAnalogRows();
});

sortButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const key = button.dataset.sortKey;
    sortState = {
      key,
      direction: sortState.key === key && sortState.direction === "ascending" ? "descending" : "ascending",
    };
    renderResults();
  });
});

const hideResultContextMenu = (restoreFocus = false) => {
  resultContextMenu.hidden = true;
  contextMenuResult = null;
  if (restoreFocus && contextMenuAnchor?.isConnected) {
    contextMenuAnchor.focus({ preventScroll: true });
  }
  contextMenuAnchor = null;
  contextMenuAnchorPosition = null;
};

const showResultContextMenu = (result, clientX, clientY, anchor, canShowAnalogs, canSearchResult) => {
  contextMenuResult = result;
  contextMenuAnchor = anchor;
  contextMenuAnchorPosition = anchor.getBoundingClientRect();
  showAnalogsButton.hidden = !canShowAnalogs;
  searchResultButton.hidden = !canSearchResult;
  resultContextMenu.hidden = false;
  const bounds = resultContextMenu.getBoundingClientRect();
  resultContextMenu.style.left = `${Math.max(8, Math.min(clientX, window.innerWidth - bounds.width - 8))}px`;
  resultContextMenu.style.top = `${Math.max(8, Math.min(clientY, window.innerHeight - bounds.height - 8))}px`;
  (canShowAnalogs ? showAnalogsButton : searchResultButton).focus({ preventScroll: true });
};

const setAnalogSearchUiState = (isSearching) => {
  analogsSearchLoading.hidden = !isSearching;
  analogsResults.hidden = isSearching && !analogSearchResults.length;
  analogsResultsBody.inert = isSearching;
  analogsShowMore.hidden = isSearching;
};

const scheduleAnalogRowsRender = () => {
  if (analogRenderFrame !== null) {
    return;
  }
  analogRenderFrame = requestAnimationFrame(() => {
    analogRenderFrame = null;
    renderAnalogRows();
  });
};

const renderAnalogRowsNow = () => {
  if (analogRenderFrame !== null) {
    cancelAnimationFrame(analogRenderFrame);
    analogRenderFrame = null;
  }
  renderAnalogRows();
};

const closeAnalogsModal = () => {
  analogStockLookup.reset();
  analogSearchSources.forEach((source) => source.close());
  analogSearchSources = new Set();
  setAnalogSearchUiState(false);
  if (analogRenderFrame !== null) {
    cancelAnimationFrame(analogRenderFrame);
    analogRenderFrame = null;
  }
  analogsModal.hidden = true;
  if (analogModalReturnFocus?.isConnected) {
    analogModalReturnFocus.focus({ preventScroll: true });
  } else if (analogReturnResult) {
    const resultIndex = results.indexOf(analogReturnResult);
    resultsBody.querySelector(`[data-result-index="${resultIndex}"]`)?.focus({ preventScroll: true });
  }
  analogModalReturnFocus = null;
  analogReturnResult = null;
};

const analogsSourcePart = document.querySelector("#analogs-source-part");
const analogsSourceWarning = document.querySelector("#analogs-source-warning");

const renderAnalogSource = (result) => {
  analogsSourceBrand.textContent = formatBrand(result.brand);
  analogsSourceArticle.textContent = formatArticle(result.article);
  analogsSourceTitle.textContent = result.title;
  analogsSourceTitle.title = result.title;
  if (analogsSourcePart) {
    analogsSourcePart.dataset.openNomenclaturePart = "";
    analogsSourcePart.dataset.partArticle = result.article || "";
    analogsSourcePart.dataset.partBrand = result.brand || "";
    analogsSourcePart.dataset.partTitle = result.title || "";
    analogsSourcePart.title = "Открыть карточку товара в 1С";
  }
  if (analogsSourceWarning) {
    const warningBadge = createWarningBadgeElement(matchProductWarnings(result));
    analogsSourceWarning.replaceChildren();
    if (warningBadge) {
      analogsSourceWarning.append(warningBadge);
      analogsSourceWarning.hidden = false;
    } else {
      analogsSourceWarning.hidden = true;
    }
  }
  analogsSourceSupplier.textContent = supplierNames[result.supplier] ?? result.supplier;
  analogsSourcePrice.textContent = formatPrice(result.price);
  analogsSourcePrice.closest("[data-analog-column]").hidden = !showPurchasePrice(markupSettings);
  analogsSourceMarkupPrice.textContent = formatPrice(getMarkupPrice(result));
  analogsSourceDelivery.textContent = result.supplier === "mladov" && !result.deliveryDate
    ? "-"
    : formatDeliveryDate(result.deliveryDate, result.deliveryDateApproximate, result.deliveryDateTo);
  analogsSourceDelivery.classList.toggle("delivery-date--warning", hasOfferDeliveryWarning(result.supplier, result.deliveryDate, result.deliveryDateTo, undefined, result));
  analogsSourceDelivery.title = isRosskoPartnerOffer(result)
    ? "Партнёрский склад Росско. Неточные сроки поставки"
    : "";
  analogsSourceWarehouse.textContent = formatWarehouse(result.warehouse);
  analogsSourceWarehouse.title = formatWarehouse(result.warehouse);
};

const renderArticleAnalogSource = (article, brand) => {
  analogsSourcePrice.closest("[data-analog-column]").hidden = !showPurchasePrice(markupSettings);
  analogsSourceBrand.textContent = formatBrand(brand);
  analogsSourceArticle.textContent = formatArticle(article);
  analogsSourceTitle.textContent = "Поиск аналогов по выбранному бренду";
  analogsSourceTitle.title = "Поиск аналогов по выбранному бренду";
  if (analogsSourcePart) {
    analogsSourcePart.dataset.openNomenclaturePart = "";
    analogsSourcePart.dataset.partArticle = article || "";
    analogsSourcePart.dataset.partBrand = brand || "";
    analogsSourcePart.dataset.partTitle = "";
  }
  if (analogsSourceWarning) {
    const warningBadge = createWarningBadgeElement(matchProductWarnings({ brand, article, title: "" }));
    analogsSourceWarning.replaceChildren();
    if (warningBadge) {
      analogsSourceWarning.append(warningBadge);
      analogsSourceWarning.hidden = false;
    } else {
      analogsSourceWarning.hidden = true;
    }
  }
  analogsSourceSupplier.textContent = "Выбранный бренд";
  analogsSourcePrice.textContent = "-";
  analogsSourceMarkupPrice.textContent = "-";
  analogsSourceDelivery.textContent = "-";
  analogsSourceDelivery.classList.remove("delivery-date--warning");
  analogsSourceWarehouse.textContent = "-";
  analogsSourceWarehouse.title = "";
};

const updateAnalogSortHeaders = () => {
  analogSortButtons.forEach((button) => {
    const isActive = button.dataset.analogSortKey === analogSortState.key;
    button.classList.toggle("is-active", isActive);
    button.closest("th").setAttribute("aria-sort", isActive ? analogSortState.direction : "none");
  });
};

const getVisibleAnalogTableColumns = () => analogTableColumnIds;

const applyAnalogTableColumns = () => {
  const visibleColumns = getVisibleAnalogTableColumns();
  const layout = fitOfferColumnWidths(analogTableColumnWidths, visibleColumns, analogsResults.clientWidth, cartActionColumnWidth);
  const analogsTable = analogsResultsBody.closest("table");
  analogsTable.style.setProperty("--analogs-results-table-min-width", `${layout.totalWidth}px`);
  analogsTable.querySelectorAll("th[data-analog-column]").forEach((header) => {
    header.style.width = visibleColumns.includes(header.dataset.analogColumn)
      ? `${layout.widths[header.dataset.analogColumn]}px`
      : "";
  });
  analogsTable.querySelectorAll("[data-analog-column]").forEach((element) => {
    const visible = visibleColumns.includes(element.dataset.analogColumn);
    element.hidden = !visible;
    element.style.display = visible ? "" : "none";
    element.style.paddingInline = `${Math.min(16, (analogTableColumnWidths[element.dataset.analogColumn] - 16) / 2)}px`;
    applyColumnAlignment(element, analogTableColumnAlignments[element.dataset.analogColumn]);
  });
};

const renderAnalogRows = () => {
  hideWarehouseTooltip();
  analogsResults.hidden = analogSearchSources.size > 0 && !analogSearchResults.length;
  applyAnalogTableColumns();
  const focusedResultIndex = analogsResultsBody.contains(document.activeElement)
    ? document.activeElement.closest("[data-analog-result-index]")?.dataset.analogResultIndex
    : null;
  const normalizedTerm = analogSearchTerm.trim().toLocaleLowerCase();
  const visible = getVisibleSupplierOffers(analogSearchResults);
  syncOfferTabs(analogDeliveryTabs, visible, analogStockLookup, analogOfferWindow, selectAnalogOfferWindow);
  const visibleResults = filterOfferWindow(visible, analogOfferWindow, analogStockLookup);
  const filteredResults = getFilteredAnalogResults(visibleResults);
  const rows = [...filteredResults].sort((left, right) => compareResults(left, right, analogSortState, markupSettings, analogOfferWindow === "soon"));
  const bestPrice = findBestPriceResult(filteredResults, getMarkupPrice, compareSupplierPriority);
  const hasActiveAnalogFilters = mainFilterColumns.some((column) => hasActiveAnalogFilter(column));
  analogsCount.textContent = normalizedTerm || hasActiveAnalogFilters ? `${rows.length} из ${visibleResults.length}` : String(visibleResults.length);
  analogsCount.title = normalizedTerm || hasActiveAnalogFilters ? "Показано с учетом поиска и фильтров" : "Всего найдено";
  const supplierBreakdown = analogSearchSuppliers
    .map((supplier) => `${supplierNames[supplier] ?? supplier}: ${rows.filter((result) => result.supplier === supplier).length} позиций`)
    .join("\n");
  analogsCount.dataset.tooltip = supplierBreakdown;
  analogsCount.setAttribute("aria-label", supplierBreakdown ? `По поставщикам:\n${supplierBreakdown}` : "Нет аналогов");
  updateAnalogSortHeaders();
  syncMobileAnalogSort(analogSortState);
  renderAnalogFilterValues(visibleResults, filteredResults);

  if (!rows.length) {
    analogsResultsBody.replaceChildren();
    analogsShowMore.hidden = true;
    return;
  }

  const displayedRows = rows.slice(0, analogVisibleLimit);
  const resultIndices = new Map(analogSearchResults.map((result, index) => [result, index]));
  analogsShowMore.hidden = displayedRows.length >= rows.length;
  analogsShowMore.textContent = analogSearchCompleted
    ? `Показать всё (показано ${displayedRows.length} из ${rows.length})`
    : `Показать ещё ${Math.min(200, rows.length - displayedRows.length)} (показано ${displayedRows.length} из ${rows.length})`;
  analogsResultsBody.innerHTML = displayedRows.map((result) => {
    const deliveryDate = formatDeliveryDate(result.deliveryDate, result.deliveryDateApproximate, result.deliveryDateTo);
    const isBestPrice = result === bestPrice;
    const stock = analogStockLookup.get(result);
    const warnings = matchProductWarnings(result);
    const warningMarkup = renderWarningBadgeHtml(warnings);
    const recommendedMatches = matchRecommendedBrands(result);
    const dealerRow = isAutopiterDealer(result);
    const canEditRecommended = Boolean(window.aggregatorAuthState?.user?.isAdmin);
    const brandRecommendMarkup = renderBrandRecommendControlHtml(result, recommendedMatches, canEditRecommended);
    return `
      <tr class="results-table__row analogs-result-row${isBestPrice ? " is-best-price" : ""}${warnings.length ? " offer-row--has-warning" : ""}${recommendedMatches.length ? " offer-row--recommended" : ""}${dealerRow ? " offer-row--dealer" : ""}" data-analog-result-index="${resultIndices.get(result)}"${localStockAttributes(stock)} tabindex="0" aria-label="Действия для ${escapeHtml(result.title)}">
        <td data-analog-column="supplier" data-label="Поставщик">${escapeHtml(supplierNames[result.supplier] ?? result.supplier)}</td>
        <td data-analog-column="brand" data-label="Бренд"><div class="offer-brand-cell"><span class="offer-brand-cell__name">${escapeHtml(formatBrand(result.brand))}</span>${brandRecommendMarkup}</div></td>
        <td data-analog-column="article" data-label="Артикул">${renderOfferLink(result, formatArticle(result.article))}${localStockBadge(stock, result, analogStockLookup.getQuantity(result))}</td>
        <td class="analogs-result-title" data-analog-column="title" data-label="Наименование"><div class="result-title-stack"><div class="result-title-cell">${renderOfferTitleControl(result)}${photoSearchButtonMarkup}</div>${warningMarkup}</div></td>
        <td data-analog-column="deliveryDate" data-label="Доставка"><span class="delivery-date${hasOfferDeliveryWarning(result.supplier, result.deliveryDate, result.deliveryDateTo, undefined, result) ? " delivery-date--warning" : ""}"${isRosskoPartnerOffer(result) ? ' title="Партнёрский склад Росско. Неточные сроки поставки"' : ""}>${escapeHtml(deliveryDate)}</span>${renderDeliveryWarehouse(result)}</td>
        <td data-analog-column="quantity" data-label="Остаток">${escapeHtml(formatQuantity(result.quantity))}${renderOfferMultiplicityBadge(result)}</td>
        <td data-analog-column="markupPrice" data-label="Цена"><span class="analogs-result-price">${escapeHtml(formatPrice(getMarkupPrice(result)))}</span>${showPurchasePrice(markupSettings) ? `<span class="analogs-result-purchase-price">${escapeHtml(formatPrice(result.price))}</span>` : ""}${isBestPrice ? '<span class="analogs-best-price">Лучшая цена</span>' : ""}</td>
        ${renderCartOfferControls(result)}
      </tr>`;
  }).join("");
  applyAnalogTableColumns();
  if (focusedResultIndex !== null) {
    analogsResultsBody.querySelector(`[data-analog-result-index="${focusedResultIndex}"]`)?.focus();
  }
};

const finishAnalogSearch = () => {
  if (analogSearchSources.size) {
    return;
  }
  analogSearchCompleted = true;
  setAnalogSearchUiState(false);
  renderAnalogRowsNow();
  setAnalogFiltersSidebarOpen(!mobileOfferLayout.matches);
};

const completeAnalogSearchSource = (source) => {
  source.close();
  analogSearchSources.delete(source);
  finishAnalogSearch();
};

const getAnalogResultKey = (result) => JSON.stringify([
  result.supplier,
  result.brand,
  result.article,
  result.title,
  result.price,
  result.quantity,
  result.warehouse,
  result.deliveryDate,
  result.deliveryDateTo,
]);

const startAnalogSearchForQuery = ({ article, brands, sourceResult, returnFocus = document.activeElement }) => {
  analogSearchSources.forEach((source) => source.close());
  analogSearchSources = new Set();
  const selectedBrands = [...new Set(brands.map((brand) => brand.trim()).filter(Boolean))];
  analogModalReturnFocus = returnFocus;
  analogReturnResult = sourceResult;
  analogSourceResult = sourceResult;
  analogSearchResults = [];
  analogStockLookup.reset();
  analogSearchResultKeys = new Set();
  selectedAnalogFilterValuesByColumn.clear();
  analogFilterRangesByColumn.clear();
  analogSearchTerm = "";
  analogOfferWindow = "all";
  analogSortBeforeSoon = null;
  analogDeliveryTabs.forEach((button) => {
    const selected = button.dataset.deliveryWindow === "all";
    button.setAttribute("aria-selected", String(selected)); button.tabIndex = selected ? 0 : -1;
  });
  analogSortState = { key: mobileOfferLayout.matches ? "markupPrice" : "price", direction: "ascending" };
  analogSearchSuppliers = [];
  analogVisibleLimit = 200;
  analogSearchCompleted = false;
  setAnalogSearchUiState(false);
  setAnalogFiltersSidebarOpen(false);
  analogsTableSearch.value = "";
  if (sourceResult) {
    renderAnalogSource(sourceResult);
  } else {
    renderArticleAnalogSource(article, selectedBrands.join(", "));
  }
  analogsModal.hidden = false;
  analogsModal.focus();
  if (!selectedBrands.length) {
    renderAnalogRowsNow();
    return;
  }
  setAnalogSearchUiState(true);
  selectedBrands.forEach((brand) => {
    const searchParams = new URLSearchParams({ stream: "once", mode: "analogs", article, brand });
    const source = openSearchStream(`/api/search?${searchParams.toString()}`);
    analogSearchSources.add(source);
    source.onmessage = (messageEvent) => {
      if (!analogSearchSources.has(source)) {
        return;
      }
      const payload = JSON.parse(messageEvent.data);
      if (payload.type === "search_started") {
        analogSearchSuppliers = [...new Set([...analogSearchSuppliers, ...payload.suppliers])];
        return;
      }
      if (payload.type === "result") {
        const resultKey = getAnalogResultKey(payload.result);
        if (analogSearchResultKeys.has(resultKey)) {
          return;
        }
        analogSearchResultKeys.add(resultKey);
        const result = { ...payload.result, offerId: typeof payload.offerId === "string" ? payload.offerId : "", cartAvailable: payload.cartAvailable !== false };
        analogSearchResults.push(result);
        analogStockLookup.add(result);
        scheduleAnalogRowsRender();
        return;
      }
      if (payload.type === "supplier_status") {
        return;
      }
      if (payload.type === "search_completed") {
        completeAnalogSearchSource(source);
        return;
      }
      if (payload.type === "fatal_error") {
        completeAnalogSearchSource(source);
      }
    };
    source.onerror = () => {
      if (!analogSearchSources.has(source)) {
        return;
      }
      completeAnalogSearchSource(source);
    };
  });
  renderAnalogRows();
};

const startAnalogSearch = (result, returnFocus = document.activeElement) => {
  startAnalogSearchForQuery({
    article: result.article,
    brands: [result.brand],
    sourceResult: result,
    returnFocus,
  });
};

const startArticleAnalogSearch = (article, brands, returnFocus = document.activeElement) => {
  startAnalogSearchForQuery({ article, brands, sourceResult: null, returnFocus });
};

const closeArticleAnalogsModal = (restoreFocus = true) => {
  articleBrandSearchSource?.close();
  articleBrandSearchSource = null;
  articleAnalogsModal.hidden = true;
  if (restoreFocus && articleBrandModalReturnFocus?.isConnected) {
    articleBrandModalReturnFocus.focus();
  }
  articleBrandModalReturnFocus = null;
};

const setArticleAnalogsModalStatus = (message, visible = true) => {
  articleAnalogsModalStatus.textContent = message;
  articleAnalogsModalStatus.hidden = !visible;
};

const renderArticleBrandCandidates = () => {
  const brands = [...articleBrandCandidates].sort((left, right) => resultCollator.compare(left, right));
  if (!brands.length) {
    closeArticleAnalogsModal();
    return;
  }

  articleAnalogsModalBrands.replaceChildren();
  brands.forEach((brand) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    const text = document.createElement("span");
    input.type = "checkbox";
    input.value = brand;
    input.className = "article-analogs-modal__brand-input";
    text.textContent = brand;
    label.append(input, text);
    articleAnalogsModalBrands.append(label);
  });
  articleAnalogsModalBrand.hidden = false;
  articleAnalogsModalContinue.hidden = false;
  articleAnalogsModalContinue.disabled = true;
  setArticleAnalogsModalStatus("Выберите один или несколько брендов для продолжения поиска по аналогам.");
};

const openArticleAnalogsModal = (tab, returnFocus = document.activeElement) => {
  articleBrandSearchSource?.close();
  articleBrandSearchSource = null;
  articleBrandModalReturnFocus = returnFocus;
  articleBrandArticle = tab.article;
  articleBrandCandidates = new Set();
  articleAnalogsModalDescription.textContent = `По артикулу ${formatArticle(articleBrandArticle)} точных предложений не найдено.`;
  articleAnalogsModalBrand.hidden = true;
  articleAnalogsModalBrands.replaceChildren();
  articleAnalogsModalContinue.hidden = true;
  articleAnalogsModalContinue.disabled = true;
  setArticleAnalogsModalStatus("Ищем бренды по артикулу…");
  articleAnalogsModal.hidden = false;
  articleAnalogsModal.focus();
  startArticleBrandSearch();
};

const startArticleBrandSearch = () => {
  const tab = getActiveTab();
  if (!tab || !articleBrandArticle) {
    return;
  }

  articleBrandCandidates = new Set();
  articleAnalogsModalBrand.hidden = true;
  articleAnalogsModalContinue.hidden = true;
  setArticleAnalogsModalStatus("Ищем бренды по артикулу…");
  const searchParams = new URLSearchParams({ stream: "once", mode: "brands", article: articleBrandArticle });
  const source = openSearchStream(`/api/search?${searchParams.toString()}`);
  articleBrandSearchSource = source;

  source.onmessage = (messageEvent) => {
    if (articleBrandSearchSource !== source) {
      return;
    }
    const payload = JSON.parse(messageEvent.data);
    if (payload.type === "brand_candidates" && Array.isArray(payload.brands)) {
      payload.brands.forEach((brand) => {
        if (typeof brand === "string" && brand.trim()) {
          articleBrandCandidates.add(brand.trim());
        }
      });
      return;
    }
    if (payload.type === "search_completed") {
      source.close();
      articleBrandSearchSource = null;
      renderArticleBrandCandidates();
      return;
    }
    if (payload.type === "fatal_error") {
      source.close();
      articleBrandSearchSource = null;
      setArticleAnalogsModalStatus("Не удалось выполнить поиск брендов. Повторите попытку позже.");
    }
  };
  source.onerror = () => {
    if (articleBrandSearchSource !== source) {
      return;
    }
    source.close();
    articleBrandSearchSource = null;
    setArticleAnalogsModalStatus("Соединение с поиском брендов прервано. Повторите попытку позже.");
  };
};

const openImageSearch = (result) => {
  const article = typeof result?.article === "string" ? result.article.trim() : "";
  if (!article) return;
  const brand = typeof result.brand === "string" ? result.brand.trim() : "";
  hideResultContextMenu();
  window.open(googleImageSearchUrl({ article, brand }), "_blank", "noopener,noreferrer");
};

const registerResultActions = (body, resolveResult, canShowAnalogs) => {
  body.addEventListener("click", (event) => {
    const menuButton = event.target.closest(".mobile-offer-menu");
    if (menuButton) {
      const row = menuButton.closest(".results-table__row");
      const result = row ? resolveResult(row) : null;
      if (result) {
        event.stopPropagation();
        const bounds = menuButton.getBoundingClientRect();
        showResultContextMenu(result, bounds.left, bounds.bottom, menuButton, canShowAnalogs, !canShowAnalogs);
      }
      return;
    }
    const button = event.target.closest(".photo-search-button");
    if (!button) return;
    const row = button.closest(".results-table__row");
    const result = row ? resolveResult(row) : null;
    if (result) openImageSearch(result);
  });
  body.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".results-table__row");
    const result = row ? resolveResult(row) : null;
    if (!result) {
      return;
    }
    event.preventDefault();
    showResultContextMenu(result, event.clientX, event.clientY, row, canShowAnalogs, !canShowAnalogs);
  });

  body.addEventListener("keydown", (event) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) {
      return;
    }
    const row = event.target.closest(".results-table__row");
    const result = row ? resolveResult(row) : null;
    if (!result) {
      return;
    }
    event.preventDefault();
    const bounds = row.getBoundingClientRect();
    showResultContextMenu(result, bounds.left + 16, bounds.top + 16, row, canShowAnalogs, !canShowAnalogs);
  });
};

registerResultActions(resultsBody, (row) => results[Number(row.dataset.resultIndex)], true);
registerResultActions(analogsResultsBody, (row) => analogSearchResults[Number(row.dataset.analogResultIndex)], false);

const startSearchForArticle = (value) => {
  const article = typeof value === "string" ? value.trim() : "";
  if (!article) {
    return;
  }
  closeAnalogsModal();
  syncActiveTab();
  const tab = createSearchTab({ article });
  searchTabs.push(tab);
  activeTabId = null;
  renderTabs();
  activateTab(tab.id);
  form.requestSubmit();
};

document.addEventListener("aggregator-pricing-search", ({ detail }) => {
  startSearchForArticle(detail);
  articleInput.focus({ preventScroll: true });
});

searchResultButton.addEventListener("click", () => {
  const article = contextMenuResult?.article;
  hideResultContextMenu();
  startSearchForArticle(article);
});

showAnalogsButton.addEventListener("click", () => {
  const result = contextMenuResult;
  const anchor = contextMenuAnchor;
  hideResultContextMenu();
  if (result) {
    startAnalogSearch(result, anchor);
  }
});

findImagesButton.addEventListener("click", () => {
  const result = contextMenuResult;
  if (result) openImageSearch(result);
});

analogsTableSearch.addEventListener("input", () => {
  analogSearchTerm = analogsTableSearch.value;
  analogVisibleLimit = 200;
  renderAnalogRowsNow();
});

analogSortButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const key = button.dataset.analogSortKey;
    analogSortState = {
      key,
      direction: analogSortState.key === key && analogSortState.direction === "ascending" ? "descending" : "ascending",
    };
    analogVisibleLimit = 200;
    renderAnalogRowsNow();
  });
});

analogsShowMore.addEventListener("click", () => {
  analogVisibleLimit = analogSearchCompleted ? Number.POSITIVE_INFINITY : analogVisibleLimit + 200;
  renderAnalogRowsNow();
});

closeAnalogsModalButtons.forEach((button) => button.addEventListener("click", closeAnalogsModal));
closeArticleAnalogsModalButtons.forEach((button) => button.addEventListener("click", () => closeArticleAnalogsModal()));
articleAnalogsModalBrands.addEventListener("change", () => {
  articleAnalogsModalContinue.disabled = !articleAnalogsModalBrands.querySelector("input:checked");
});
articleAnalogsModalContinue.addEventListener("click", () => {
  const brands = [...articleAnalogsModalBrands.querySelectorAll("input:checked")]
    .map((input) => input.value.trim())
    .filter(Boolean);
  if (!brands.length || !articleBrandArticle) {
    return;
  }
  const returnFocus = articleBrandModalReturnFocus;
  const article = articleBrandArticle;
  closeArticleAnalogsModal(false);
  startArticleAnalogSearch(article, brands, returnFocus);
});
window.addEventListener("resize", () => {
  hideResultContextMenu(true);
  hideTabContextMenu(true);
});
window.addEventListener("scroll", () => {
  if (contextMenuAnchor && contextMenuAnchorPosition) {
    const bounds = contextMenuAnchor.getBoundingClientRect();
    // A queued scroll event may arrive after opening a menu at its final position.
    if (!contextMenuAnchor.isConnected || bounds.top !== contextMenuAnchorPosition.top || bounds.left !== contextMenuAnchorPosition.left) {
      hideResultContextMenu(true);
    }
  }
  hideTabContextMenu(true);
}, true);
window.addEventListener("resize", hideWarehouseTooltip);
window.addEventListener("scroll", hideWarehouseTooltip, true);

rosskoAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(rosskoAuthForm, true);

  try {
    const payload = await postJson("/api/suppliers/rossko/authorize", {
      key1: rosskoKey1Input.value.trim(),
      key2: rosskoKey2Input.value.trim(),
    });
    handleAuthorizeResult(payload.session, "rossko", rosskoAuthFeedback, "Rossko отклонил авторизацию", updateRosskoSessionCard);
  } catch (error) {
    showAuthorizeError(rosskoAuthFeedback, error);
  } finally {
    setAuthCardLoading(rosskoAuthForm, false);
  }
});

rosskoLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/rossko/logout");
    updateRosskoSessionCard(payload.session);
    clearAuthInputs(rosskoKey1Input, rosskoKey2Input);
  } catch (error) {
    showAuthFeedback(rosskoAuthFeedback, error.message);
  }
});

armtekAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(armtekAuthForm, true);

  try {
    const payload = await postJson("/api/suppliers/armtek/authorize", {
      login: armtekLoginInput.value.trim(),
      password: armtekPasswordInput.value,
    });
    handleAuthorizeResult(payload.session, "armtek", armtekAuthFeedback, "Armtek отклонил авторизацию", updateArmtekSessionCard);
  } catch (error) {
    showAuthorizeError(armtekAuthFeedback, error);
  } finally {
    setAuthCardLoading(armtekAuthForm, false);
  }
});

armtekLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/armtek/logout");
    updateArmtekSessionCard(payload.session);
    clearAuthInputs(armtekLoginInput, armtekPasswordInput);
  } catch (error) {
    showAuthFeedback(armtekAuthFeedback, error.message);
  }
});

partKomAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(partKomAuthForm, true);

  try {
    const payload = await postJson("/api/suppliers/part-kom/authorize", {
      login: partKomLoginInput.value.trim(),
      password: partKomPasswordInput.value,
    });
    handleAuthorizeResult(payload.session, "part-kom", partKomAuthFeedback, "PartKOM API отклонил авторизацию", updatePartKomSessionCard);
  } catch (error) {
    showAuthorizeError(partKomAuthFeedback, error);
  } finally {
    setAuthCardLoading(partKomAuthForm, false);
  }
});

partKomLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/part-kom/logout");
    updatePartKomSessionCard(payload.session);
    clearAuthInputs(partKomLoginInput, partKomPasswordInput);
  } catch (error) {
    showAuthFeedback(partKomAuthFeedback, error.message);
  }
});

forumAutoAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(forumAutoAuthForm, true);

  try {
    const payload = await postJson("/api/suppliers/forum-auto/authorize", {
      login: forumAutoLoginInput.value.trim(),
      password: forumAutoPasswordInput.value,
    });
    handleAuthorizeResult(payload.session, "forum-auto", forumAutoAuthFeedback, "Forum-Auto API отклонил авторизацию", updateForumAutoSessionCard);
  } catch (error) {
    showAuthorizeError(forumAutoAuthFeedback, error);
  } finally {
    setAuthCardLoading(forumAutoAuthForm, false);
  }
});

forumAutoLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/forum-auto/logout");
    updateForumAutoSessionCard(payload.session);
    clearAuthInputs(forumAutoLoginInput, forumAutoPasswordInput);
  } catch (error) {
    showAuthFeedback(forumAutoAuthFeedback, error.message);
  }
});

autopiterAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(autopiterAuthForm, true);

  try {
    const payload = await postJson("/api/suppliers/autopiter/authorize", {
      login: autopiterLoginInput.value.trim(),
      password: autopiterPasswordInput.value,
    });
    handleAuthorizeResult(payload.session, "autopiter", autopiterAuthFeedback, "Автопитер API отклонил авторизацию", updateAutopiterSessionCard);
  } catch (error) {
    showAuthorizeError(autopiterAuthFeedback, error);
  } finally {
    setAuthCardLoading(autopiterAuthForm, false);
  }
});

autopiterLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/autopiter/logout");
    updateAutopiterSessionCard(payload.session);
    clearAuthInputs(autopiterLoginInput, autopiterPasswordInput);
  } catch (error) {
    showAuthFeedback(autopiterAuthFeedback, error.message);
  }
});

stpartsAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(stpartsAuthForm, true);

  try {
    const payload = await postJson("/api/suppliers/stparts/authorize", {
      login: stpartsLoginInput.value.trim(),
      password: stpartsPasswordInput.value,
    });
    handleAuthorizeResult(payload.session, "stparts", stpartsAuthFeedback, "STParts отклонил авторизацию", updateStpartsSessionCard);
  } catch (error) {
    showAuthorizeError(stpartsAuthFeedback, error);
  } finally {
    setAuthCardLoading(stpartsAuthForm, false);
  }
});

stpartsLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/stparts/logout");
    updateStpartsSessionCard(payload.session);
    clearAuthInputs(stpartsLoginInput, stpartsPasswordInput);
  } catch (error) {
    showAuthFeedback(stpartsAuthFeedback, error.message);
  }
});

motorDetalAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(motorDetalAuthForm, true);

  try {
    const payload = await postJson("/api/suppliers/motordetal/authorize", {
      login: motorDetalLoginInput.value.trim(),
      password: motorDetalPasswordInput.value.trim(),
    });
    handleAuthorizeResult(payload.session, "motordetal", motorDetalAuthFeedback, "MotorDetal отклонил авторизацию", updateMotorDetalSessionCard);
  } catch (error) {
    showAuthorizeError(motorDetalAuthFeedback, error);
  } finally {
    setAuthCardLoading(motorDetalAuthForm, false);
  }
});

motorDetalLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/motordetal/logout");
    updateMotorDetalSessionCard(payload.session);
    clearAuthInputs(motorDetalLoginInput, motorDetalPasswordInput);
  } catch (error) {
    showAuthFeedback(motorDetalAuthFeedback, error.message);
  }
});

mladovAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthCardLoading(mladovAuthForm, true);
  try {
    const payload = await postJson("/api/suppliers/mladov/authorize", {
      login: mladovLoginInput.value.trim(),
      password: mladovPasswordInput.value.trim(),
    });
    handleAuthorizeResult(payload.session, "mladov", mladovAuthFeedback, "Механик Ладов отклонил авторизацию", updateMladovSessionCard);
  } catch (error) {
    showAuthorizeError(mladovAuthFeedback, error);
  } finally {
    setAuthCardLoading(mladovAuthForm, false);
  }
});

mladovLogoutButton.addEventListener("click", async () => {
  try {
    const payload = await postJson("/api/suppliers/mladov/logout");
    updateMladovSessionCard(payload.session);
    clearAuthInputs(mladovLoginInput, mladovPasswordInput);
  } catch (error) {
    showAuthFeedback(mladovAuthFeedback, error.message);
  }
});

const startSearch = (article) => {
  closeActiveSource();
  resetSearchState();

  const tab = getActiveTab();
  tab.article = article;
  tab.enabledSuppliers = getConnectedSuppliers();
  tab.hasSearched = true;
  tab.status = `Ищем по артикулу ${article}`;
  tab.supplierStatuses = {};
  tab.supplierStatusDetails = {};
  tab.articleVariants = [];
  articleNotice.hidden = true;
  articleNoticeText.textContent = "";
  tab.supplierSearchStartedAt = {};
  tab.supplierSearchDurations = {};
  tab.searchStartedAt = Date.now();
  searchLoadingCancel.hidden = true;

  globalStatus.textContent = `Подготавливаем поиск по артикулу ${article}`;

  const searchParams = new URLSearchParams({ article });
  searchParams.set("stream", "once");

  const source = openSearchStream(`/api/search?${searchParams.toString()}`);
  tab.source = source;
  let resultsRenderFrame = null;
  const cancelResultsRender = () => {
    if (resultsRenderFrame !== null) {
      cancelAnimationFrame(resultsRenderFrame);
      resultsRenderFrame = null;
    }
  };
  const scheduleResultsRender = () => {
    if (resultsRenderFrame !== null) return;
    resultsRenderFrame = requestAnimationFrame(() => {
      resultsRenderFrame = null;
      if (tab.source !== source) return;
      updateSearchProgress(tab);
      if (tab.id === activeTabId) renderResults();
      renderTabs();
      saveSearchState();
    });
  };
  updateSearchProgress(tab);
  startSearchProgressTimer();
  setSearchUiState(true);
  renderTabs();
  saveSearchState();

  source.onmessage = (messageEvent) => {
    if (tab.source !== source) {
      return;
    }

    const payload = JSON.parse(messageEvent.data);

    if (payload.type === "search_started") {
      tab.enabledSuppliers = payload.suppliers;
      tab.articleVariants = readArticleVariants(payload.articleVariants);
      if (tab.id === activeTabId) {
        articleNoticeText.textContent = articleVariantNotice(tab.articleVariants);
        articleNotice.hidden = !articleNoticeText.textContent;
      }
      saveSearchState();
      return;
    }

    if (payload.type === "supplier_status") {
      tab.supplierStatuses[payload.supplier] = payload.status;
      if (typeof payload.details === "string" && payload.details.trim()) {
        tab.supplierStatusDetails[payload.supplier] = payload.details;
      }
      if (payload.status === "searching") {
        tab.supplierSearchStartedAt[payload.supplier] = Date.now();
      } else if (["completed", "timeout", "auth_error", "error"].includes(payload.status)) {
        const startedAt = tab.supplierSearchStartedAt[payload.supplier];
        if (Number.isFinite(startedAt)) {
          tab.supplierSearchDurations[payload.supplier] = Math.max(0, Date.now() - startedAt);
        }
      }
      if (payload.status === "auth_error") {
        const previous = supplierSessionStates.get(payload.supplier);
        const shouldAlert = previous ? previous.monitored || previous.authorized : true;
        sessionCardUpdaters[payload.supplier]?.({
          supplier: payload.supplier,
          authorized: false,
          monitored: shouldAlert,
          authLost: shouldAlert,
        });
        showSearchToast(`${supplierNames[payload.supplier] ?? payload.supplier}: требуется авторизация. Поиск по остальным поставщикам продолжается.`, "error");
      }
      updateSearchProgress(tab);
      renderTabs();
      saveSearchState();
      return;
    }

    if (payload.type === "result") {
      const result = { ...payload.result, offerId: typeof payload.offerId === "string" ? payload.offerId : "", cartAvailable: payload.cartAvailable !== false };
      tab.results.push(result);
      if (tab.id === activeTabId) {
        results = tab.results;
        if (result.isAnalog !== true) mainStockLookup.add(result);
      }
      scheduleResultsRender();
      return;
    }

    if (payload.type === "search_completed") {
      cancelResultsRender();
      tab.status = tab.enabledSuppliers.length ? "" : "Нет подключённых поставщиков. Обратитесь к администратору.";
      source.close();
      tab.source = null;
      stopSearchProgressTimerIfIdle();
      if (tab.id === activeTabId) {
        globalStatus.textContent = tab.status;
        setSearchUiState(false);
        renderResults();
      }
      if (tab.id === activeTabId) checkSearchedArticleStock(tab);
      showIncompleteSearchWarning(tab);
      renderTabs();
      saveSearchState();
      if (tab.id === activeTabId && tab.enabledSuppliers.length) {
        const exact = tab.results.filter((result) => result.isAnalog !== true);
        const candidates = mainOfferWindow === "all"
          ? getFilteredResults(getVisibleSupplierOffers(exact), tableSearchTerm, markupSettings)
          : exact;
        if (!candidates.length) openArticleAnalogsModal(tab, submitButton);
      }
      return;
    }

    if (payload.type === "fatal_error") {
      cancelResultsRender();
      tab.status = `Ошибка: ${payload.message}`;
      source.close();
      tab.source = null;
      stopSearchProgressTimerIfIdle();
      if (tab.id === activeTabId) {
        globalStatus.textContent = tab.status;
        setSearchUiState(false);
        renderResults();
      }
      renderTabs();
      saveSearchState();
    }
  };

  source.onerror = () => {
    if (tab.source !== source) {
      return;
    }

    cancelResultsRender();
    tab.status = "Соединение с потоком поиска было закрыто";
    source.close();
    tab.source = null;
    stopSearchProgressTimerIfIdle();
    if (tab.id === activeTabId) {
      globalStatus.textContent = tab.status;
      setSearchUiState(false);
      renderResults();
    }
    renderTabs();
    saveSearchState();
  };
};

cancelSearchButton.addEventListener("click", () => {
  const tab = getActiveTab();

  if (!tab?.source) {
    return;
  }

  tab.source.close();
  tab.source = null;
  tab.status = "";
  globalStatus.textContent = "";
  searchLoadingCancel.hidden = true;
  stopSearchProgressTimerIfIdle();
  setSearchUiState(false);
  renderResults();
  renderTabs();
  saveSearchState();
});

const searchHistory = setupSearchHistory({
  input: articleInput,
  form,
  kind: "pricing",
  isEnabled: () => getPricingAccess().canUseSearchHistory,
  onSelect: () => {
    updateArticleAlphabetNotice();
    saveSearchState();
  },
});
document.addEventListener("aggregator-auth-ready", () => {
  if (!getPricingAccess().canUseSearchHistory) searchHistory.close?.();
});
document.addEventListener("aggregator-clear-user-session-cache", () => {
  for (const tab of searchTabs) {
    if (tab.source) {
      tab.source.close();
      tab.source = null;
    }
  }
  const freshTab = createSearchTab();
  searchTabs = [freshTab];
  activeTabId = freshTab.id;
  results = [];
  resetMainStock();
  if (articleInput) articleInput.value = "";
  if (resultsBody) resultsBody.replaceChildren();
  renderTabs();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const article = articleInput.value.trim();
  if (!article) {
    return;
  }

  searchHistory.record({ query: article });
  startSearch(article);
});

restoreSearchState();
restoreFiltersSidebarWidth();
restoreAnalogFiltersSidebarWidth();
restoreTableColumns();
restoreStpartsWarehouses();
restoreArmtekNonReturnable();
restorePartKomNonReturnable();
restoreForumAutoNonReturnable();
restoreAutopiterNonReturnable();
tableColumnInputs.forEach((input) => {
  input.checked = visibleTableColumns.has(input.value);
});
settingsUi.refreshBadges();
if (!searchTabs.length) {
  const tab = createSearchTab();
  searchTabs.push(tab);
  activeTabId = tab.id;
}
const restoredTab = getActiveTab();
if (restoredTab) {
  results = restoredTab.results;
  results.forEach(mainStockLookup.add);
  checkSearchedArticleStock(restoredTab);
  markupSettings = restoredTab.markupSettings;
  articleInput.value = restoredTab.article;
  globalStatus.textContent = restoredTab.status;
}
updateArticleAlphabetNotice();
tableSearchInput.addEventListener("input", () => {
  tableSearchTerm = tableSearchInput.value;
  renderResults();
});
for (const [buttons, update] of [
  [mainDeliveryTabs, (selected) => {
    if (selected === mainOfferWindow) return;
    selectMainOfferWindow(selected);
    renderResults();
  }],
  [analogDeliveryTabs, (selected) => {
    if (selected === analogOfferWindow) return;
    selectAnalogOfferWindow(selected);
    analogVisibleLimit = 200;
    renderAnalogRowsNow();
  }],
]) {
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      if (!button.hidden) update(button.dataset.deliveryWindow);
    });
    button.addEventListener("keydown", (event) => {
      const visible = buttons.filter((tab) => !tab.hidden);
      const index = visible.indexOf(button);
      const next = event.key === "ArrowRight" ? (index + 1) % visible.length : event.key === "ArrowLeft" ? (index + visible.length - 1) % visible.length
        : event.key === "Home" ? 0 : event.key === "End" ? visible.length - 1 : null;
      if (next === null) return;
      event.preventDefault();
      visible[next].focus({ preventScroll: true });
      visible[next].click();
    });
  });
}
setSearchUiState(false);
renderTabs();
renderResults();
loadSessions().catch(() => undefined);
let garageUi;
const cartUi = bootstrapCart({
  getMarkupPrice,
  showPurchasePrice: () => showPurchasePrice(markupSettings, true),
  openPricing: (article) => {
    if (document.documentElement.classList.contains("desktop-workspace")) {
      document.dispatchEvent(new CustomEvent("aggregator-dw-open-function", { detail: { functionKey: "markup" } }));
    }
    garageUi?.exitToSearch();
    startSearchForArticle(article);
  },
  onAuthIssue: () => {
    void loadSessions().catch(() => undefined);
  },
});
garageUi = bootstrapGarage({ addToCart: cartUi.addOffers, onViewChanged: cartUi.renderPrices, getMarkupPercent: (offerId) => {
  const offer = [...results, ...analogSearchResults].find((result) => result.offerId === offerId);
  if (!offer) throw new Error("Предложение устарело. Повторите поиск перед добавлением в гараж.");
  return markupPercentForPrice(offer.price, markupSettings);
}, startSearch: startSearchForArticle });
bootstrapMarkupSettings({ getSettings: () => markupSettings, loadSettings: loadSharedMarkupRules, applySettings: saveMarkupSettings });
const syncWarningsSettingsBadge = () => {
  const badge = document.querySelector("#settings-badge-warnings");
  if (!badge) return;
  const activeCount = getProductWarnings().filter((rule) => rule.enabled !== false).length;
  badge.textContent = activeCount > 0 ? String(activeCount) : "";
  badge.hidden = activeCount === 0;
};
const syncRecommendedSettingsBadge = () => {
  const badge = document.querySelector("#settings-badge-recommended");
  if (!badge) return;
  const activeCount = getRecommendedBrands().filter((rule) => rule.enabled !== false).length;
  badge.textContent = activeCount > 0 ? String(activeCount) : "";
  badge.hidden = activeCount === 0;
};
bindDelegatedWarningBadges();
bindDelegatedRecommendControls();
bindPartCardLinks();
const supplierPrioritiesHost = document.querySelector("#supplier-priorities-host");
if (supplierPrioritiesHost) mountSupplierPrioritiesEditor(supplierPrioritiesHost);
const productWarningsHost = document.querySelector("#product-warnings-host");
if (productWarningsHost) mountProductWarningsEditor(productWarningsHost);
const recommendedBrandsHost = document.querySelector("#recommended-brands-host");
if (recommendedBrandsHost) mountRecommendedBrandsEditor(recommendedBrandsHost);
const searchSynonymsHost = document.querySelector("#search-synonyms-host");
if (searchSynonymsHost) mountSearchSynonymsEditor(searchSynonymsHost);

const rerenderOffersForPreferences = () => {
  syncWarningsSettingsBadge();
  syncRecommendedSettingsBadge();
  renderResults();
  if (analogSourceResult) renderAnalogSource(analogSourceResult);
  if (!analogsModal.hidden) renderAnalogRowsNow();
};
document.addEventListener("aggregator-supplier-priorities-changed", rerenderOffersForPreferences);
document.addEventListener("aggregator-product-warnings-changed", rerenderOffersForPreferences);
document.addEventListener("aggregator-recommended-brands-changed", rerenderOffersForPreferences);

const loadMarkupForUser = (user) => {
  if (user?.isAdmin || user?.permissions?.includes("markup")) void loadSharedMarkupRules();
  if (user) {
    void loadSupplierPriorities().then(() => {
      renderResults();
      if (!analogsModal.hidden) renderAnalogRowsNow();
    });
    void loadProductWarnings().then(() => {
      rerenderOffersForPreferences();
    });
    void loadRecommendedBrands().then(() => {
      rerenderOffersForPreferences();
    });
  }
};
document.addEventListener("aggregator-auth-ready", ({ detail }) => loadMarkupForUser(detail));
loadMarkupForUser(window.aggregatorAuthState?.user);
bootstrapOrderHistory();

const applyOfferTableColumns = () => { applyTableColumns(); applyAnalogTableColumns(); };
setupTableColumnSettings({ table: resultsTable, columnAttribute: "data-column", widths: tableColumnWidths, alignments: tableColumnAlignments,
  name: "main", title: "Столбцы проценки и аналогов", apply: applyOfferTableColumns, save: () => saveColumnWidths("main", tableColumnWidths, tableColumnAlignments) });
setupTableColumnSettings({ table: analogsResults, columnAttribute: "data-analog-column", widths: analogTableColumnWidths, alignments: analogTableColumnAlignments,
  name: "analogs", title: "Столбцы проценки и аналогов", apply: applyOfferTableColumns, save: () => saveColumnWidths("analogs", analogTableColumnWidths, analogTableColumnAlignments) });

const offerTableResizeObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    if (entry.target === resultsTable) applyTableColumns();
    else applyAnalogTableColumns();
  }
});
offerTableResizeObserver.observe(resultsTable);
offerTableResizeObserver.observe(analogsResults);
mobileOfferLayout.addEventListener("change", () => {
  if (mobileOfferLayout.matches && analogSortState.key === "price") {
    analogSortState = { ...analogSortState, key: "markupPrice" };
    renderAnalogRowsNow();
  }
});

loadSharedColumnWidths().then((savedWidths) => {
  Object.assign(tableColumnWidths, applySavedColumnWidths(tableColumnWidths, { ...savedWidths.analogs, ...savedWidths.main }));
  Object.assign(tableColumnAlignments, restoreLocalColumnAlignments("main", defaultOfferColumnAlignments));
  garageUi.applyColumnWidths(savedWidths.garage);
  renderResults();
  if (!analogsModal.hidden) renderAnalogRowsNow();
}).catch(() => {
  // The local copy remains available while the shared preference store is offline.
});
