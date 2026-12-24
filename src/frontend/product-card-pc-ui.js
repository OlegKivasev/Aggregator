// ============================================================================
// Desktop PC 1C UI Kit Form for "Номенклатура" (Карточка товара)
// Tabs: "Основное" (1C 2-column inline-editable card + full-width grids)
//     | "Документы" ("Документы по номенклатуре", lazy-loaded, UI Kit ledger)
// Strictly for html.desktop-workspace; mobile & tablet keep product-card.js.
// ============================================================================

import {
  money,
  qtyFmt,
  localDay,
  monthStartDay,
  formatShortDate,
  formatLedgerDate,
  node,
  svgIcon,
  ICONS,
  postedStatusIcon,
  dgConfirmDialog,
  createContextMenu,
  createListNavCluster,
  createDataGridTable,
  openColumnOrderDialog,
  compareGridValues,
  createMoreMenuButton,
  createFormCloseButton,
  createToolbarSearch,
  createTableSectionTabs,
  createUiKitSelect,
  createCollapsibleFilterRail,
  positionFloatingDropdown,
  attachPcListKeyboardNav,
  copyText,
} from "./onec-ui-kit.js?v=dg-kit-26";
import { renderStockGroups } from "./stock-details.js?v=split-stock-1";
import {
  createInlineBrandCreator,
  createInlineBrandEditor,
} from "./brand-creator.js?v=brand-edit-1";
import { matchCategoryByName, renderCategoryRulesEditor } from "./category-rules.js?v=auto-cat-1";
import { openAddToSupplierOrderDialog } from "./nomenclature-add-order-dialog.js?v=split-6";
import { googleImageSearchUrl } from "./product-row-actions.js";
import { canUseMiniPricing, createMiniPricingPanel } from "./mini-pricing.js";
import { canCheckStockAnalogs, openStockAnalogsDialog } from "./nomenclature-stock-analogs-dialog.js?v=stock-analogs-2";
import { createOilSpecsEditor, hasAnyOilSpecs, isOilCategoryName, renderOilSpecsSection } from "./oil-specs.js?v=oil-5";
import { openBatteriesForProduct } from "./batteries-ui.js?v=bat-2";

const DOCS_COL_PREFS = "autoservice.productDocsCols.v1";
const DOCS_RAIL_KEY = "autoservice.productDocsRail.v1";

const PRICE_DOT_PALETTE = [
  "#e11d48", // Закупочная / 1
  "#16a34a", // Розничная 40% / 2
  "#f59e0b", // Розничная / 3
  "#7c3aed", // Безналичный / 4
  "#0284c7", // 5
  "#db2777", // 6
  "#0d9488", // 7
  "#ea580c", // 8
];

const DOC_GROUPS = [
  { key: "orders", label: "Заказы и счета" },
  { key: "invoices", label: "Накладные" },
  { key: "retail", label: "Розница" },
  { key: "other", label: "Другие виды" },
];

const DOCS_COLS_DEF = [
  { key: "status", label: "Проведение", iconHeader: "doc", width: 42, align: "center", resizable: false, sortable: true, locked: true },
  { key: "number", label: "Номер", width: 120, sortable: true, locked: true },
  { key: "date", label: "Дата", width: 100, sortable: true, defaultSortDir: "desc" },
  { key: "documentType", label: "Документ", width: 185, sortable: true, locked: true },
  { key: "quantity", label: "Кол-во", width: 82, align: "right", sortable: true },
  { key: "amount", label: "Сумма", width: 112, align: "right", sortable: true },
  { key: "operation", label: "Операция", width: 170, sortable: true },
  { key: "counterparty", label: "Контрагент", minWidth: 195, sortable: true },
  { key: "organization", label: "Организация", width: 145, sortable: true },
  { key: "comment", label: "Комментарий", width: 180, sortable: true },
];

const OEM_COLS_DEF = [
  { key: "article", label: "OEM-артикул", width: 165, sortable: true },
  { key: "make", label: "Марка автомобиля", minWidth: 145, sortable: true },
];

const APPLICABILITY_COLS_DEF = [
  { key: "make", label: "Марка", width: 120, sortable: true },
  { key: "model", label: "Модель", minWidth: 180, sortable: true },
  { key: "from", label: "Год с", width: 72, align: "right", sortable: true },
  { key: "to", label: "Год по", width: 72, align: "right", sortable: true },
  { key: "body", label: "Тип кузова", width: 125, sortable: true },
  { key: "bodyCode", label: "Код кузова", width: 110, sortable: true },
  { key: "engine", label: "Литраж двиг.", width: 108, sortable: true },
  { key: "engineCode", label: "Код двигателя", width: 115, sortable: true },
  { key: "note", label: "Уточнение", width: 160, sortable: true },
];

const REPLACEMENTS_COLS_DEF = [
  { key: "name", label: "Номенклатура", minWidth: 280, sortable: true },
  { key: "article", label: "Артикул", width: 135, sortable: true },
  { key: "brand", label: "Бренд", width: 135, sortable: true },
  { key: "link", label: "Авто / связь", width: 110, align: "right", resizable: false, sortable: false },
];

const monthFmt = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });

function userStorageSuffix() {
  return window.aggregatorAuthState?.user?.id || "default";
}

function loadColPrefs(prefix, defaultCols, defaultHidden = []) {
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
        : [...defaultHidden];
      return { order, hidden };
    }
  } catch { /* ignore */ }
  return { order: defaultCols.map((c) => c.key), hidden: [...defaultHidden] };
}

function saveColPrefs(prefix, prefs) {
  try {
    localStorage.setItem(`${prefix}.${userStorageSuffix()}`, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

function formatDateTimeTitle(iso) {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(iso));
  if (!m) return String(iso);
  const d = `${m[3]}.${m[2]}.${m[1]}`;
  return m[4] ? `${d} ${m[4]}:${m[5]}${m[6] ? `:${m[6]}` : ""}` : d;
}

function findPurchasePriceRow(card) {
  const rows = Array.isArray(card?.prices) ? card.prices : [];
  const defaultPurchaseId = Array.isArray(card?.defaultPriceTypes) ? card.defaultPriceTypes[0] : null;
  if (defaultPurchaseId) {
    const byId = rows.find((r) => r && r.primary && r.typeId === defaultPurchaseId)
      || rows.find((r) => r && r.typeId === defaultPurchaseId);
    if (byId) return byId;
  }
  return rows.find((r) => r && r.primary && /закупоч/i.test(String(r.name ?? "")))
    || rows.find((r) => r && /закупоч/i.test(String(r.name ?? "")))
    || null;
}

function formatPriceNumber(row) {
  if (row?.amount == null) return "—";
  return money.format(row.amount);
}

function priceDotColor(name, index) {
  const low = String(name || "").toLowerCase();
  if (low.includes("закуп")) return "#e11d48";
  if (low.includes("безнал")) return "#7c3aed";
  if (low.includes("40%")) return "#16a34a";
  if (low.includes("рознич")) return "#f59e0b";
  return PRICE_DOT_PALETTE[index % PRICE_DOT_PALETTE.length];
}

function openImageLightbox(src, title) {
  const dlg = node("dialog", undefined, "dg-confirm-dialog dg-prod-lightbox");
  const head = node("div", undefined, "dg-prod-lightbox__head");
  head.append(
    node("strong", title || "Изображение товара", "dg-prod-lightbox__title"),
    createFormCloseButton({ title: "Закрыть", ariaLabel: "Закрыть просмотр", onClick: () => dlg.close() }),
  );
  const img = node("img", undefined, "dg-prod-lightbox__img");
  img.src = src;
  img.alt = title || "";
  dlg.append(head, img);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("close", () => dlg.remove(), { once: true });
  document.body.append(dlg);
  dlg.showModal();
}

function openPriceSettingsModal(selection, onSaved) {
  const dlg = node("dialog", undefined, "dg-confirm-dialog dg-prod-price-dialog");
  const head = node("div", undefined, "dg-prod-lightbox__head");
  head.append(
    node("strong", "Настройка 3 основных видов цен", "dg-prod-lightbox__title"),
    createFormCloseButton({ title: "Закрыть", ariaLabel: "Закрыть", onClick: () => dlg.close() }),
  );
  const body = node("div", undefined, "dg-prod-price-dialog__body");
  const sortedTypes = [...selection.types].sort((a, b) => a[1].localeCompare(b[1], "ru"));
  const options = [{ value: "", label: "Не показывать" }, ...sortedTypes.map(([id, name]) => ({ value: id, label: name }))];
  const values = [selection.selected[0] ?? "", selection.selected[1] ?? "", selection.selected[2] ?? ""];
  const errEl = node("p", "Для каждой строки выберите свой вид цены.", "dg-banner");
  errEl.dataset.tone = "error";
  errEl.hidden = true;
  const selects = [];

  ["Первая цена", "Вторая цена", "Третья цена"].forEach((labelText, idx) => {
    const field = node("div", undefined, "dg-field");
    field.append(node("span", labelText, "dg-field__label"));
    const sel = createUiKitSelect({
      ariaLabel: labelText,
      options,
      value: values[idx],
      onChange: (val) => {
        values[idx] = val;
        errEl.hidden = true;
      },
    });
    selects.push(sel);
    field.append(sel.el);
    body.append(field);
  });

  const foot = node("div", undefined, "dg-prod-price-dialog__foot");
  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
  cancelBtn.type = "button";
  cancelBtn.onclick = () => dlg.close();
  const saveBtn = node("button", "Сохранить", "dg-btn dg-btn--primary");
  saveBtn.type = "button";
  saveBtn.onclick = () => {
    const chosen = values.filter(Boolean);
    if (new Set(chosen).size !== chosen.length) {
      errEl.hidden = false;
      return;
    }
    selection.save(values);
    onSaved?.();
    dlg.close();
  };
  foot.append(cancelBtn, saveBtn);
  dlg.append(head, body, errEl, foot);
  dlg.addEventListener("close", () => {
    selects.forEach((s) => s.destroy?.());
    dlg.remove();
  }, { once: true });
  document.body.append(dlg);
  dlg.showModal();
}

export function renderProductCardPc({
  page,
  card,
  productId,
  dialog,
  incomingPopover,
  noticeText = "",
  helpers,
}) {
  const {
    read,
    loadCategories,
    loadCategoryRules,
    setCachedCategoryRules,
    formatNameWithBrand,
    applyBrandRenameToCard,
    cardPriceSelection,
    hasNomenclatureAccess,
    productCardButton,
    openProductCard,
    catalogueUrl,
    showHistory,
    showProductReceipt,
    showProductWriteOff,
    showProductServiceExpense,
    showProductSplit,
    showProductMerge,
    showAllPrices,
    minimizeCurrent,
    reloadCard,
    requestCloseDialog,
    loadDetails,
    loadProgressiveDetails,
    notifyCardsChange,
    onTitleChange,
    onCartBadgeMount,
  } = helpers;

  const canUseNomenclatureActions = hasNomenclatureAccess();
  const canEdit = canUseNomenclatureActions && card.canEditProduct === true;
  const canManageReplacements = canUseNomenclatureActions && card.canEditReplacements === true;
  const canShowDocumentsTab = canUseNomenclatureActions && Boolean(productId) && page.url.startsWith("/api/nomenclature/");
  const authState = window.aggregatorAuthState;
  const canEditPurchasePrice = canEdit && Boolean(productId) && (!authState?.enabled || authState.user?.isAdmin === true);
  const canQuickPrice = Boolean(card.article)
    && (!authState?.enabled || authState.user?.isAdmin || (Array.isArray(authState.user?.permissions) && authState.user.permissions.includes("markup")));
  const canQuickPriceAllowed = canQuickPrice && canUseMiniPricing();
  const canStockAnalogsAllowed = Boolean(card.article?.trim()) && canCheckStockAnalogs();
  const authUser = authState?.user;
  const canOpenBatteryRegistry = !authUser || Boolean(authUser.isAdmin || authUser.permissions?.includes("nomenclature"));
  const isBatteryProduct = Boolean(card.battery?.isBattery) && canOpenBatteryRegistry;
  const canGooglePhoto = Boolean(card.article && card.article.trim());

  const cleanups = [];
  const registerCleanup = (fn) => { if (typeof fn === "function") cleanups.push(fn); };

  const shell = node("div", undefined, "dg-shell dg-prod-card-shell");

  // ==========================================================================
  // 1. Top Navigation Bar: [Основное] [Документы]       [В корзине] [—] [×]
  // ==========================================================================
  const tabsBar = node("div", undefined, "dg-prod-tabs-bar");
  const tabsLeft = node("div", undefined, "dg-prod-tabs-bar__left");
  const tabsRight = node("div", undefined, "dg-prod-tabs-bar__right");

  let activeTab = page.pcActiveTab === "documents" && canShowDocumentsTab ? "documents" : "main";
  const tabDefs = [
    { id: "main", label: "Основное", active: activeTab === "main", onClick: () => switchTab("main") },
  ];
  if (canShowDocumentsTab) {
    tabDefs.push({
      id: "documents",
      label: page.documentsCache ? `Документы (${page.documentsCache.items.length})` : "Документы",
      icon: ICONS.doc,
      active: activeTab === "documents",
      onClick: () => switchTab("documents"),
    });
  }
  const topTabs = createTableSectionTabs(tabDefs);
  tabsLeft.append(topTabs.el);

  const cartBadgeHost = node("span", "", "product-card-cart-badge");
  cartBadgeHost.hidden = true;
  onCartBadgeMount?.(cartBadgeHost);

  const minimizeBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-prod-minimize-btn product-card-minimize-trigger");
  minimizeBtn.type = "button";
  minimizeBtn.title = "Свернуть карточку в панель номенклатуры";
  minimizeBtn.setAttribute("aria-label", "Свернуть карточку");
  minimizeBtn.append(svgIcon(["M3 11.5h10"], "dg-btn__icon"));
  minimizeBtn.hidden = !document.getElementById("nomenclature-card-dock");
  minimizeBtn.addEventListener("click", () => minimizeCurrent());

  const closeBtn = createFormCloseButton({
    id: "dg-prod-card-close",
    title: "Закрыть карточку номенклатуры",
    ariaLabel: "Закрыть карточку номенклатуры",
    onClick: () => void handleRequestClose(),
  });
  closeBtn.classList.add("product-card-close-trigger");

  tabsRight.append(cartBadgeHost, minimizeBtn, closeBtn);
  tabsBar.append(tabsLeft, tabsRight);

  // ==========================================================================
  // Inline Editable State (Tab 1: Основное)
  // ==========================================================================
  const initial = {
    name: card.name || "",
    article: card.article || "",
    brandId: card.brandId ?? null,
    brand: card.brand || "",
    categoryId: card.categoryId ?? null,
    category: card.category || "",
    printName: card.printName ?? card.name ?? "",
    description: card.description ?? "",
    noFractionalQuantity: Boolean(card.noFractionalQuantity),
    invalid: Boolean(card.invalid),
  };

  let selectedBrandId = initial.brandId;
  let selectedBrandName = initial.brand;
  let selectedBrandMeta = null;
  let previousBrandName = initial.brand;
  let selectedCategoryId = initial.categoryId || "";
  let autoChangedCategoryId = null;
  let autoChangedCategoryName = "";
  let activeCategoryRules = [];
  let loadedCategories = [];
  let saving = false;

  const unitFmt = (count) => [qtyFmt.format(count), card.unit].filter(Boolean).join(" ");

  // ==========================================================================
  // TAB 1: ОСНОВНОЕ
  // ==========================================================================
  const mainPane = node("div", undefined, "dg-prod-pane dg-prod-pane--main");

  // --- Command Toolbar ---
  const cmdToolbar = node("header", undefined, "dg-toolbar dg-prod-cmd-toolbar");
  const cmdLeft = node("div", undefined, "dg-toolbar__left");
  const cmdRight = node("div", undefined, "dg-toolbar__right");

  let saveAndCloseBtn = null;
  let saveBtn = null;
  if (canEdit) {
    saveAndCloseBtn = node("button", "Записать и закрыть", "dg-btn dg-btn--primary dg-prod-save-close");
    saveAndCloseBtn.type = "button";
    saveAndCloseBtn.addEventListener("click", () => void handleSave({ closeAfter: true }));

    saveBtn = node("button", "Записать", "dg-btn dg-btn--outline dg-prod-save");
    saveBtn.type = "button";
    saveBtn.addEventListener("click", () => void handleSave({ closeAfter: false }));

    cmdLeft.append(saveAndCloseBtn, saveBtn, node("span", undefined, "dg-prod-toolbar-sep"));
  }

  if (isBatteryProduct && productId) {
    const b = card.battery;
    const badgeParts = [];
    if (typeof b.inStockSerials === "number") badgeParts.push(`на складе: ${b.inStockSerials}`);
    if (typeof b.withoutSerialStock === "number" && b.withoutSerialStock > 0) badgeParts.push(`без сер.: ${b.withoutSerialStock}`);
    const serialsBtn = node("button", undefined, "dg-btn dg-btn--outline product-card-battery-serials-trigger");
    serialsBtn.type = "button";
    serialsBtn.append(
      svgIcon(["M2 5.2h10.8a1 1 0 0 1 1 1v3.6a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V6.2a1 1 0 0 1 1-1Z", "M14.5 7v2"], "dg-btn__icon"),
      node("span", badgeParts.length ? `Серийные номера (${badgeParts.join(", ")})` : "Серийные номера"),
    );
    serialsBtn.title = "Открыть серийные номера и остатки по этому аккумулятору";
    serialsBtn.addEventListener("click", () => {
      if (dialog.open) dialog.close();
      openBatteriesForProduct({ productId, productName: card.name || "" });
    });
    cmdLeft.append(serialsBtn);
  }

  // Quick Pricing Host
  const quickPricingPanel = node("div", undefined, "product-card-quick-pricing-host");
  quickPricingPanel.hidden = true;
  let quickPricingInstance = null;
  page.closeQuickPricing = () => {
    if (quickPricingInstance) {
      quickPricingInstance.destroy();
      quickPricingInstance = null;
    }
    quickPricingPanel.replaceChildren();
  };
  registerCleanup(() => page.closeQuickPricing?.());

  if (canQuickPriceAllowed) {
    const pricingBtn = node("button", undefined, "dg-btn dg-btn--outline product-card-quick-pricing-trigger");
    pricingBtn.type = "button";
    pricingBtn.title = "Быстро проценить товар по артикулу у поставщиков";
    pricingBtn.append(svgIcon(ICONS.search, "dg-btn__icon"), node("span", "Проценить"));
    pricingBtn.addEventListener("click", () => {
      if (!quickPricingPanel.hidden) {
        page.closeQuickPricing();
        quickPricingPanel.hidden = true;
        pricingBtn.classList.remove("is-active");
        return;
      }
      quickPricingPanel.hidden = false;
      pricingBtn.classList.add("is-active");
      page.closeQuickPricing();
      quickPricingInstance = createMiniPricingPanel({
        article: card.article || "",
        brand: card.brand || "",
        onClose: () => {
          page.closeQuickPricing();
          quickPricingPanel.hidden = true;
          pricingBtn.classList.remove("is-active");
        },
        onBeforeOpenFull: () => {
          if (dialog.open) dialog.close();
        },
        signal: page.controller.signal,
      });
      quickPricingPanel.replaceChildren(quickPricingInstance.element);
    });
    cmdLeft.append(pricingBtn);
  }

  if (canStockAnalogsAllowed) {
    const analogsBtn = node("button", undefined, "dg-btn dg-btn--outline product-card-stock-analogs-trigger");
    analogsBtn.type = "button";
    analogsBtn.title = "Проверить аналоги товара в проценке и найти их на складе 1С";
    analogsBtn.append(
      svgIcon(["M3 5.5h7.5", "M8 3 10.5 5.5 8 8", "M13 10.5H5.5", "M8 8 5.5 10.5 8 13"], "dg-btn__icon"),
      node("span", "Аналоги на складе"),
    );
    analogsBtn.addEventListener("click", () => openStockAnalogsDialog(
      { id: productId, name: card.name || "", article: card.article || "", brand: card.brand || "" },
      {
        trigger: analogsBtn,
        canLink: canUseNomenclatureActions && card.canEditReplacements !== false,
        onLinked: () => {
          page.dirtyList = true;
          void reloadCard(page);
        },
        onOpenProduct: (item) => {
          void openProductCard({ id: item.id, name: item.name, article: item.article }, analogsBtn);
        },
      },
    ));
    cmdLeft.append(analogsBtn);
  }

  if (page.canAddToOrder) {
    const addOrderBtn = node("button", undefined, "dg-btn dg-btn--outline product-card-add-order-trigger");
    addOrderBtn.type = "button";
    addOrderBtn.title = "Добавить товар в заказ поставщику в 1С";
    addOrderBtn.append(svgIcon(ICONS.plus, "dg-btn__icon"), node("span", "В заказ поставщику"));
    addOrderBtn.addEventListener("click", () => openAddToSupplierOrderDialog(
      { id: productId, name: card.name || "", article: card.article || "" },
      {
        source: "product-card-add-order",
        onAdded: () => {
          page.dirtyList = true;
          docsLoaded = false;
          page.documentsCache = null;
          if (activeTab === "documents") void loadDocuments(true);
          if (card.progressiveDetails) loadProgressiveDetails(page);
          else void loadDetails(page);
        },
      },
    ));
    cmdLeft.append(addOrderBtn);
  }

  // Operations dropdown menu ("Операции ▾") for warehouse & maintenance actions
  const hasOpsItems = page.canReceipt || page.canWriteOff || page.canServiceExpense || page.canSplit || page.canMerge || canGooglePhoto;
  let opsMenuBtn = null;
  if (hasOpsItems) {
    const opsMenu = createMoreMenuButton({
      id: "dg-prod-ops-menu",
      label: "Операции",
      title: "Складские и служебные операции",
      ariaLabel: "Операции с товаром",
      className: "dg-prod-ops-menu",
      items: () => {
        const list = [];
        if (page.canReceipt) {
          list.push({
            label: page.drafts?.receipt && !page.drafts.receipt.completed ? "Оприходовать (черновик)" : "Оприходовать",
            icon: ICONS.plus,
            onClick: () => showProductReceipt(page, card, productId, opsMenu.trigger),
          });
        }
        if (page.canWriteOff) {
          list.push({
            label: page.drafts?.writeOff && !page.drafts.writeOff.completed ? "Списать (черновик)" : "Списать",
            icon: ICONS.trash,
            danger: true,
            onClick: () => showProductWriteOff(page, card, productId, opsMenu.trigger),
          });
        }
        if (page.canServiceExpense) {
          list.push({
            label: page.drafts?.serviceExpense && !page.drafts.serviceExpense.completed ? "На расходы сервиса (черновик)" : "На расходы сервиса",
            icon: ICONS.wrench,
            onClick: () => showProductServiceExpense(page, card, productId, opsMenu.trigger),
          });
        }
        if (list.length && (page.canSplit || page.canMerge)) list.push({ divider: true });
        if (page.canSplit) {
          list.push({
            label: page.drafts?.split && !page.drafts.split.completed ? "Разделить товар (черновик)" : "Разделить товар",
            icon: ICONS.columns,
            onClick: () => showProductSplit(page, card, productId, opsMenu.trigger),
          });
        }
        if (page.canMerge) {
          list.push({
            label: page.drafts?.merge && !page.drafts.merge.completed ? "Объединить карточки (черновик)" : "Объединить карточки",
            icon: ICONS.tree,
            onClick: () => showProductMerge(page, card, productId, opsMenu.trigger),
          });
        }
        if (canGooglePhoto) {
          if (list.length) list.push({ divider: true });
          list.push({
            label: "Фото в Google Картинках",
            icon: ICONS.externalLink,
            onClick: () => window.open(googleImageSearchUrl({ article: card.article, brand: card.brand || "" }), "_blank", "noopener,noreferrer"),
          });
        }
        return list;
      },
    });
    opsMenuBtn = opsMenu.trigger;
    cmdLeft.append(opsMenu);
  }

  const dirtyPill = node("span", "Не сохранено", "dg-prod-dirty-pill");
  dirtyPill.hidden = true;

  const mainMoreMenu = createMoreMenuButton({
    id: "dg-prod-more-menu",
    onRefresh: () => void reloadCard(page),
    items: () => {
      const extra = [];
      if (card.prices?.length) {
        extra.push({
          label: "Все цены (таблица)",
          icon: ICONS.priceTag,
          onClick: () => showAllPrices(page, card, mainMoreMenu.trigger),
        });
      }
      if (canGooglePhoto) {
        extra.push({
          label: "Фото в Google Картинках",
          icon: ICONS.externalLink,
          onClick: () => window.open(googleImageSearchUrl({ article: card.article, brand: card.brand || "" }), "_blank", "noopener,noreferrer"),
        });
      }
      return extra;
    },
  });
  cmdRight.append(dirtyPill, mainMoreMenu);
  cmdToolbar.append(cmdLeft, cmdRight);

  // --- Feedback / Auto-category Confirmation Banner ---
  const mainBanner = node("div", "", "dg-banner dg-prod-banner");
  mainBanner.setAttribute("role", "status");
  mainBanner.setAttribute("aria-live", "polite");
  const showMainBanner = (text, tone = "info") => {
    mainBanner.textContent = text || "";
    mainBanner.dataset.tone = text ? tone : "";
  };
  const effectiveNotice = noticeText || page.pendingNotice || "";
  page.pendingNotice = "";
  if (effectiveNotice) showMainBanner(effectiveNotice, "ok");

  const autoConfirmBox = node("div", undefined, "category-auto-confirm dg-prod-auto-confirm");
  autoConfirmBox.setAttribute("role", "alertdialog");
  autoConfirmBox.setAttribute("aria-live", "assertive");
  autoConfirmBox.hidden = true;
  const autoConfirmText = node("p", "", "category-auto-confirm-text");
  const autoConfirmActions = node("div", undefined, "category-auto-confirm-actions");
  const autoConfirmYes = node("button", "Да, сохранить", "dg-btn dg-btn--primary");
  autoConfirmYes.type = "button";
  const autoConfirmNo = node("button", "Нет, изменить", "dg-btn dg-btn--outline");
  autoConfirmNo.type = "button";
  autoConfirmActions.append(autoConfirmNo, autoConfirmYes);
  autoConfirmBox.append(autoConfirmText, autoConfirmActions);

  // --- Scrollable Main Content ---
  const mainBody = node("div", undefined, "dg-prod-main-body");
  const mainGrid = node("div", undefined, "dg-prod-main-grid");
  const leftCol = node("div", undefined, "dg-prod-col dg-prod-col--left");
  const rightCol = node("div", undefined, "dg-prod-col dg-prod-col--right");

  // ==========================================================================
  // LEFT COLUMN — 1C Requisites Form
  // ==========================================================================
  const formGrid = node("div", undefined, "dg-prod-form-grid");

  // Row: Тип + Код
  const typeValue = card.typeName || "Запас";
  const metaRow = node("div", undefined, "dg-prod-form-row dg-prod-form-row--meta");
  const typeFieldWrap = node("div", undefined, "dg-prod-meta-item");
  typeFieldWrap.append(
    node("span", "Тип:", "dg-prod-label"),
    node("span", typeValue, "dg-prod-readonly-pill"),
  );
  metaRow.append(typeFieldWrap);

  if (card.code) {
    const codeWrap = node("div", undefined, "dg-prod-meta-item dg-prod-meta-item--code");
    codeWrap.append(node("span", "Код:", "dg-prod-label"));
    const codeBtn = node("button", card.code, "dg-copy-article dg-prod-code-btn");
    codeBtn.type = "button";
    codeBtn.title = "Скопировать код номенклатуры";
    codeBtn.addEventListener("click", () => {
      void copyText(card.code);
      codeBtn.classList.add("is-copied");
      setTimeout(() => codeBtn.classList.remove("is-copied"), 900);
    });
    codeWrap.append(codeBtn);
    metaRow.append(codeWrap);
  }
  formGrid.append(metaRow);

  // Row: Категория (UI Kit select + rules button)
  const categoryRow = node("div", undefined, "dg-prod-form-row");
  categoryRow.append(node("span", "Категория:", "dg-prod-label"));
  const categoryCtrlWrap = node("div", undefined, "dg-prod-field-wrap");
  const categoryLine = node("div", undefined, "dg-prod-inline-row");
  let categorySelectCtrl = null;
  const categoryHint = node("p", "", "dg-prod-field-hint");
  const rulesPanel = node("div", undefined, "category-rules-panel dg-prod-rules-panel");
  rulesPanel.hidden = true;

  if (canEdit) {
    const initialCatOptions = [{ value: "", label: "Не указана" }];
    if (card.categoryId && card.category) {
      initialCatOptions.push({ value: card.categoryId, label: card.category });
    }
    categorySelectCtrl = createUiKitSelect({
      ariaLabel: "Категория",
      options: initialCatOptions,
      value: selectedCategoryId,
      onChange: (val) => {
        selectedCategoryId = val;
        autoChangedCategoryId = null;
        autoChangedCategoryName = "";
        categoryHint.textContent = "";
        autoConfirmBox.hidden = true;
        syncOilVisibility();
        syncDirtyState();
      },
    });
    registerCleanup(() => categorySelectCtrl.destroy?.());

    const rulesBtn = node("button", undefined, "dg-btn dg-btn--outline dg-btn--icon-only dg-prod-rules-btn");
    rulesBtn.type = "button";
    rulesBtn.title = "Настроить правила автоподбора категорий";
    rulesBtn.setAttribute("aria-label", "Настроить правила автоподбора категорий");
    rulesBtn.append(svgIcon(ICONS.wrench, "dg-btn__icon"));
    rulesBtn.addEventListener("click", async () => {
      if (!rulesPanel.hidden) {
        rulesPanel.hidden = true;
        rulesPanel.replaceChildren();
        return;
      }
      rulesPanel.hidden = false;
      rulesPanel.replaceChildren(node("p", "Загружаем правила категорий…", "dg-prod-muted"));
      try {
        const [cats, rules] = await Promise.all([
          loadCategories(page.controller.signal),
          loadCategoryRules(page.controller.signal),
        ]);
        if (page.controller.signal.aborted) return;
        loadedCategories = cats;
        activeCategoryRules = rules;
        renderCategoryRulesEditor({
          container: rulesPanel,
          categories: cats,
          rules,
          initialTestName: nameInput ? nameInput.value : card.name,
          read,
          getSignal: () => page.controller.signal,
          onSaved: (savedRules) => {
            setCachedCategoryRules?.(savedRules);
            activeCategoryRules = savedRules;
            applyAutoCategoryByName();
          },
          onClose: () => {
            rulesPanel.hidden = true;
            rulesPanel.replaceChildren();
            rulesBtn.focus();
          },
        });
      } catch (err) {
        if (page.controller.signal.aborted) return;
        rulesPanel.replaceChildren(node("p", err instanceof Error ? err.message : "Не удалось загрузить правила.", "dg-prod-error"));
      }
    });
    categoryLine.append(categorySelectCtrl.el, rulesBtn);
    categoryCtrlWrap.append(categoryLine, categoryHint, rulesPanel);
  } else {
    categoryCtrlWrap.append(node("div", card.category || "—", "dg-prod-readonly-val"));
  }
  categoryRow.append(categoryCtrlWrap);
  formGrid.append(categoryRow);

  // Row: Наименование
  const nameRow = node("div", undefined, "dg-prod-form-row");
  const nameLabel = node("label", "Наименование:", "dg-prod-label");
  nameLabel.htmlFor = "dg-prod-name-input";
  const nameCtrlWrap = node("div", undefined, "dg-prod-field-wrap");
  let nameInput = null;
  if (canEdit) {
    nameInput = node("input", undefined, "dg-input dg-prod-name-input");
    nameInput.id = "dg-prod-name-input";
    nameInput.type = "text";
    nameInput.required = true;
    nameInput.maxLength = 100;
    nameInput.autocomplete = "off";
    nameInput.value = initial.name;
    nameInput.addEventListener("input", () => {
      if (printNameInput && printNameLinkedToName) {
        printNameInput.value = nameInput.value;
      }
      applyAutoCategoryByName();
      syncDirtyState();
    });
    nameCtrlWrap.append(nameInput);
  } else {
    nameCtrlWrap.append(node("div", card.name || "—", "dg-prod-readonly-val dg-prod-readonly-val--strong"));
  }
  nameRow.append(nameLabel, nameCtrlWrap);
  formGrid.append(nameRow);

  // Row: Бренд (with floating dropdown + inline brand creator/editor)
  const brandRow = node("div", undefined, "dg-prod-form-row");
  brandRow.append(node("span", "Бренд:", "dg-prod-label"));
  const brandCtrlWrap = node("div", undefined, "dg-prod-field-wrap");
  let brandInput = null;
  let brandTimer = null;
  let brandAbort = null;

  const syncNameWithBrand = (nextBrandName) => {
    if (!nameInput) return;
    const updated = formatNameWithBrand(nameInput.value, nextBrandName, previousBrandName, 100);
    if (updated !== nameInput.value) {
      nameInput.value = updated;
      if (printNameInput && printNameLinkedToName) printNameInput.value = updated;
    }
    previousBrandName = nextBrandName;
  };

  if (canEdit) {
    const brandLine = node("div", undefined, "dg-prod-inline-row");
    brandInput = node("input", undefined, "dg-input dg-prod-brand-input");
    brandInput.type = "search";
    brandInput.maxLength = 100;
    brandInput.autocomplete = "off";
    brandInput.placeholder = "Начните вводить бренд или синоним…";
    brandInput.setAttribute("aria-label", "Бренд");
    brandInput.value = selectedBrandName;

    const brandEditBtn = node("button", undefined, "dg-btn dg-btn--outline dg-btn--icon-only");
    brandEditBtn.type = "button";
    brandEditBtn.title = "Редактировать выбранный бренд в 1С";
    brandEditBtn.setAttribute("aria-label", "Редактировать бренд");
    brandEditBtn.hidden = !selectedBrandId;
    brandEditBtn.append(svgIcon(ICONS.pencil, "dg-btn__icon"));

    const brandClearBtn = node("button", undefined, "dg-btn dg-btn--outline dg-btn--icon-only");
    brandClearBtn.type = "button";
    brandClearBtn.title = "Очистить бренд";
    brandClearBtn.setAttribute("aria-label", "Очистить бренд");
    brandClearBtn.hidden = !selectedBrandId;
    brandClearBtn.append(svgIcon(ICONS.close, "dg-btn__icon"));

    const brandDropdown = node("div", undefined, "dg-ctx-menu dg-prod-brand-dropdown");
    brandDropdown.hidden = true;
    const brandHint = node("p", "", "dg-prod-field-hint");

    const closeBrandDropdown = () => { brandDropdown.hidden = true; };
    const onDocDownBrand = (ev) => {
      if (!brandDropdown.hidden && !brandDropdown.contains(ev.target) && ev.target !== brandInput) {
        closeBrandDropdown();
      }
    };
    document.addEventListener("pointerdown", onDocDownBrand, true);
    registerCleanup(() => {
      document.removeEventListener("pointerdown", onDocDownBrand, true);
      clearTimeout(brandTimer);
      brandAbort?.abort();
      brandDropdown.remove();
    });
    document.body.append(brandDropdown);

    const brandCreator = createInlineBrandCreator({
      getSignal: () => page.controller.signal,
      onCreated: (brand) => {
        selectedBrandId = brand.id;
        selectedBrandName = brand.name;
        selectedBrandMeta = brand;
        brandInput.value = brand.name;
        brandEditBtn.hidden = false;
        brandClearBtn.hidden = false;
        brandEditor.close();
        closeBrandDropdown();
        syncNameWithBrand(brand.name);
        brandHint.textContent = `Бренд «${brand.name}» создан и выбран.`;
        syncDirtyState();
      },
    });
    const brandEditor = createInlineBrandEditor({
      getSignal: () => page.controller.signal,
      onUpdated: ({ brand, previousName, updatedProductsCount }) => {
        selectedBrandId = brand.id;
        selectedBrandName = brand.name;
        selectedBrandMeta = brand;
        brandInput.value = brand.name;
        brandEditBtn.hidden = false;
        brandClearBtn.hidden = false;
        syncNameWithBrand(brand.name);
        applyBrandRenameToCard(card, brand, previousName);
        if ((previousName && previousName !== brand.name) || updatedProductsCount > 0) {
          page.dirtyList = true;
        }
        brandHint.textContent = updatedProductsCount > 0
          ? `Бренд «${brand.name}» сохранён. Обновлено товаров: ${updatedProductsCount.toLocaleString("ru-RU")}.`
          : `Бренд «${brand.name}» сохранён.`;
        syncDirtyState();
      },
    });
    registerCleanup(() => brandEditor.close());

    brandEditBtn.addEventListener("click", () => {
      if (!selectedBrandId) return;
      brandCreator.reset();
      closeBrandDropdown();
      void brandEditor.open(selectedBrandMeta || { id: selectedBrandId, name: selectedBrandName });
    });

    brandClearBtn.addEventListener("click", () => {
      selectedBrandId = null;
      selectedBrandName = "";
      selectedBrandMeta = null;
      brandInput.value = "";
      brandEditBtn.hidden = true;
      brandClearBtn.hidden = true;
      brandCreator.reset();
      brandEditor.close();
      closeBrandDropdown();
      syncNameWithBrand("");
      brandHint.textContent = "Бренд очищен.";
      syncDirtyState();
      brandInput.focus();
    });

    const paintBrandDropdown = (items) => {
      brandDropdown.replaceChildren();
      if (!items.length) {
        const empty = node("div", "Бренды не найдены", "dg-prod-brand-dropdown__empty");
        brandDropdown.append(empty);
      } else {
        const frag = document.createDocumentFragment();
        for (const item of items) {
          const btn = node("button", undefined, `dg-ctx-menu__item${item.id === selectedBrandId ? " is-current" : ""}`);
          btn.type = "button";
          btn.append(node("span", item.name, "dg-ctx-menu__label"));
          if (item.synonyms) {
            btn.append(node("span", item.synonyms, "dg-prod-brand-dropdown__syn"));
          }
          btn.addEventListener("pointerdown", (e) => e.preventDefault());
          btn.addEventListener("click", () => {
            selectedBrandId = item.id;
            selectedBrandName = item.name;
            selectedBrandMeta = item;
            brandInput.value = item.name;
            brandEditBtn.hidden = false;
            brandClearBtn.hidden = false;
            brandCreator.reset();
            brandEditor.close();
            closeBrandDropdown();
            syncNameWithBrand(item.name);
            brandHint.textContent = "";
            syncDirtyState();
          });
          frag.append(btn);
        }
        brandDropdown.append(frag);
      }
      brandDropdown.hidden = false;
      positionFloatingDropdown(brandDropdown, brandInput, { minWidth: 260, maxWidth: 420, preferredMaxHeight: 240 });
    };

    const searchBrands = async () => {
      const q = brandInput.value.trim();
      brandAbort?.abort();
      const ctrl = new AbortController();
      brandAbort = ctrl;
      try {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        const payload = await read(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`,
          AbortSignal.any([page.controller.signal, ctrl.signal]));
        if (ctrl.signal.aborted) return;
        const items = Array.isArray(payload?.items) ? payload.items : [];
        paintBrandDropdown(items);
        brandCreator.syncQuery(q, items);
      } catch (err) {
        if (ctrl.signal.aborted) return;
        brandHint.textContent = err instanceof Error ? err.message : "Не удалось загрузить бренды.";
      }
    };

    brandInput.addEventListener("input", () => {
      clearTimeout(brandTimer);
      const q = brandInput.value.trim();
      if (!q || q !== selectedBrandName) {
        selectedBrandId = null;
        selectedBrandMeta = null;
        brandEditBtn.hidden = true;
        brandClearBtn.hidden = true;
        brandEditor.close();
      }
      syncDirtyState();
      brandTimer = setTimeout(() => void searchBrands(), q ? 220 : 0);
    });
    brandInput.addEventListener("focus", () => {
      if (brandDropdown.hidden) void searchBrands();
    });
    brandInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeBrandDropdown();
    });

    brandLine.append(brandInput, brandEditBtn, brandClearBtn);
    brandCtrlWrap.append(brandLine, brandHint, brandCreator.triggerButton, brandCreator.panel, brandEditor.panel);
  } else {
    brandCtrlWrap.append(node("div", card.brand || "—", "dg-prod-readonly-val"));
  }
  brandRow.append(brandCtrlWrap);
  formGrid.append(brandRow);

  // Row: Артикул + Ед. изм. хранения
  const artUnitRow = node("div", undefined, "dg-prod-form-row");
  const artLabel = node("label", "Артикул:", "dg-prod-label");
  artLabel.htmlFor = "dg-prod-article-input";
  const artUnitWrap = node("div", undefined, "dg-prod-art-unit-row");
  let articleInput = null;
  if (canEdit) {
    articleInput = node("input", undefined, "dg-input dg-prod-article-input");
    articleInput.id = "dg-prod-article-input";
    articleInput.type = "text";
    articleInput.maxLength = 50;
    articleInput.autocomplete = "off";
    articleInput.value = initial.article;
    articleInput.addEventListener("input", () => syncDirtyState());
    artUnitWrap.append(articleInput);
  } else {
    artUnitWrap.append(node("div", card.article || "—", "dg-prod-readonly-val dg-prod-tabular"));
  }
  const copyArtBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-btn--icon-only");
  copyArtBtn.type = "button";
  copyArtBtn.title = "Скопировать артикул";
  copyArtBtn.setAttribute("aria-label", "Скопировать артикул");
  copyArtBtn.append(svgIcon(ICONS.copy, "dg-btn__icon"));
  copyArtBtn.addEventListener("click", () => {
    const val = (articleInput ? articleInput.value : card.article || "").trim();
    if (!val) return;
    void copyText(val);
    copyArtBtn.classList.add("is-copied");
    setTimeout(() => copyArtBtn.classList.remove("is-copied"), 900);
  });
  const unitBadge = node("div", undefined, "dg-prod-unit-box");
  unitBadge.append(
    node("span", "Ед. изм.:", "dg-prod-label dg-prod-label--inline"),
    node("span", card.unit || "шт", "dg-prod-readonly-pill"),
  );
  artUnitWrap.append(copyArtBtn, unitBadge);
  artUnitRow.append(artLabel, artUnitWrap);
  formGrid.append(artUnitRow);

  // Optional checkbox: apply name to replacements (only if replacements exist and editable)
  let applyReplacementsInput = null;
  if (canEdit && card.replacements.length > 0) {
    const replNameRow = node("label", undefined, "dg-prod-check-row dg-prod-repl-rename");
    applyReplacementsInput = node("input");
    applyReplacementsInput.type = "checkbox";
    applyReplacementsInput.checked = false;
    replNameRow.append(
      applyReplacementsInput,
      node("span", `Применить наименование ко всем взаимозаменяемым (${card.replacements.length})`),
    );
    formGrid.append(replNameRow);
  }

  // --- Compact Spoiler: Доп. реквизиты (Наименование для печати, Описание, Флаги) ---
  const extraDetails = node("details", undefined, "dg-doc-extra dg-prod-extra");
  const extraSummary = node("summary", undefined, "dg-doc-extra__summary");
  const extraSummaryText = node("span", "", "dg-doc-extra__summary-text");
  extraSummary.append(node("span", "Доп. реквизиты", "dg-doc-extra__title"), extraSummaryText);
  extraDetails.append(extraSummary);

  const extraBody = node("div", undefined, "dg-prod-extra-body");
  let printNameInput = null;
  let printNameLinkedToName = initial.printName === initial.name || !initial.printName;
  let descriptionInput = null;
  let noFracInput = null;
  let invalidInput = null;

  const updateExtraSummary = () => {
    const parts = [];
    const curInvalid = invalidInput ? invalidInput.checked : initial.invalid;
    const curNoFrac = noFracInput ? noFracInput.checked : initial.noFractionalQuantity;
    const curDesc = descriptionInput ? descriptionInput.value.trim() : initial.description;
    if (curInvalid) parts.push("Недействительна");
    if (curNoFrac) parts.push("Запрет дробного кол-ва");
    if (curDesc) parts.push("Есть описание");
    extraSummaryText.textContent = parts.length ? parts.join(" · ") : "Наименование для печати, описание, флаги";
    extraSummaryText.classList.toggle("is-warn", curInvalid);
  };

  if (canEdit) {
    const pNameField = node("div", undefined, "dg-prod-form-row");
    const pNameLabel = node("label", "Для печати:", "dg-prod-label");
    pNameLabel.htmlFor = "dg-prod-print-name";
    printNameInput = node("input", undefined, "dg-input");
    printNameInput.id = "dg-prod-print-name";
    printNameInput.type = "text";
    printNameInput.maxLength = 1000;
    printNameInput.value = initial.printName;
    printNameInput.addEventListener("input", () => {
      printNameLinkedToName = false;
      syncDirtyState();
    });
    pNameField.append(pNameLabel, printNameInput);

    const descField = node("div", undefined, "dg-prod-form-row dg-prod-form-row--top");
    const descLabel = node("label", "Описание:", "dg-prod-label");
    descLabel.htmlFor = "dg-prod-description";
    descriptionInput = node("textarea", undefined, "dg-input dg-prod-textarea");
    descriptionInput.id = "dg-prod-description";
    descriptionInput.rows = 3;
    descriptionInput.maxLength = 4000;
    descriptionInput.value = initial.description;
    descriptionInput.addEventListener("input", () => {
      updateExtraSummary();
      syncDirtyState();
    });
    descField.append(descLabel, descriptionInput);

    const flagsRow = node("div", undefined, "dg-prod-flags-row");
    const noFracLabel = node("label", undefined, "dg-prod-check-row");
    noFracInput = node("input");
    noFracInput.type = "checkbox";
    noFracInput.checked = initial.noFractionalQuantity;
    noFracInput.addEventListener("change", () => { updateExtraSummary(); syncDirtyState(); });
    noFracLabel.append(noFracInput, node("span", "Запрет дробного количества при подборе"));

    const invalidLabel = node("label", undefined, "dg-prod-check-row");
    invalidInput = node("input");
    invalidInput.type = "checkbox";
    invalidInput.checked = initial.invalid;
    invalidInput.addEventListener("change", () => { updateExtraSummary(); syncDirtyState(); });
    invalidLabel.append(invalidInput, node("span", "Недействительна"));

    flagsRow.append(noFracLabel, invalidLabel);
    extraBody.append(pNameField, descField, flagsRow);
  } else {
    const pNameRow = node("div", undefined, "dg-prod-form-row");
    pNameRow.append(node("span", "Для печати:", "dg-prod-label"), node("div", initial.printName || "—", "dg-prod-readonly-val"));
    const descRow = node("div", undefined, "dg-prod-form-row dg-prod-form-row--top");
    descRow.append(node("span", "Описание:", "dg-prod-label"), node("div", initial.description || "—", "dg-prod-readonly-val dg-prod-readonly-val--pre"));
    const flagsText = [
      initial.noFractionalQuantity ? "Запрет дробного количества" : "",
      initial.invalid ? "Недействительна" : "",
    ].filter(Boolean).join(" · ") || "Нет активных флагов";
    const flagsRow = node("div", undefined, "dg-prod-form-row");
    flagsRow.append(node("span", "Флаги:", "dg-prod-label"), node("div", flagsText, "dg-prod-readonly-val"));
    extraBody.append(pNameRow, descRow, flagsRow);
  }
  updateExtraSummary();
  extraDetails.append(extraBody);
  formGrid.append(extraDetails);

  leftCol.append(formGrid);

  // --- Oil Specifications (for oil categories) ---
  let oilEditor = null;
  let oilReadonlyHost = null;
  const syncOilVisibility = () => {
    const selectedLabel = loadedCategories.find((c) => c.id === selectedCategoryId)?.name
      || (selectedCategoryId === (card.categoryId ?? "") ? card.category : "")
      || "";
    const matchesInitialOil = Boolean(card.isOilCategory && selectedCategoryId && selectedCategoryId === (card.categoryId ?? ""));
    const visible = matchesInitialOil || isOilCategoryName(selectedLabel) || Boolean(oilEditor?.hasAny()) || hasAnyOilSpecs(card.oilSpecs);
    if (oilEditor) oilEditor.setVisible(visible);
    if (oilReadonlyHost) oilReadonlyHost.hidden = !visible;
  };
  if (canEdit) {
    oilEditor = createOilSpecsEditor(card.oilSpecs, { idPrefix: "dg-prod-oil" });
    oilEditor.element.addEventListener("input", () => syncDirtyState());
    oilEditor.element.addEventListener("change", () => syncDirtyState());
    leftCol.append(oilEditor.element);
  } else if (card.isOilCategory || isOilCategoryName(card.category) || hasAnyOilSpecs(card.oilSpecs)) {
    oilReadonlyHost = renderOilSpecsSection(card, { canEdit: false });
    leftCol.append(oilReadonlyHost);
  }
  syncOilVisibility();

  // --- LEFT COLUMN: История продаж (1C green heading, inline period + 5 months) ---
  const salesBlock = node("section", undefined, "dg-prod-block dg-prod-sales-block");
  salesBlock.append(node("h3", "История продаж", "dg-prod-heading"));
  const periodRow = node("div", undefined, "dg-prod-period-row");
  const periodFrom = node("input", undefined, "dg-input dg-prod-date-input");
  periodFrom.type = "date";
  periodFrom.value = card.period?.from || "";
  periodFrom.setAttribute("aria-label", "Период продаж с");
  const periodTo = node("input", undefined, "dg-input dg-prod-date-input");
  periodTo.type = "date";
  periodTo.value = card.period?.to || "";
  periodTo.setAttribute("aria-label", "Период продаж по");
  const openHistoryBtn = node("button", "История продаж", "dg-btn dg-btn--outline");
  openHistoryBtn.type = "button";
  openHistoryBtn.addEventListener("click", () => {
    if (periodFrom.value && periodTo.value && periodFrom.value <= periodTo.value) {
      page.period = { from: periodFrom.value, to: periodTo.value };
    }
    showHistory(page, openHistoryBtn);
  });
  periodRow.append(
    node("span", "С:", "dg-prod-label dg-prod-label--inline"),
    periodFrom,
    node("span", "По:", "dg-prod-label dg-prod-label--inline"),
    periodTo,
    openHistoryBtn,
  );
  const salesContent = node("div", undefined, "dg-prod-sales-stats");
  const recommendationContent = node("div", undefined, "dg-prod-sales-rec");
  salesBlock.append(periodRow, salesContent, recommendationContent);
  leftCol.append(salesBlock);

  // ==========================================================================
  // RIGHT COLUMN — Фото + Остатки, Цены (все виды), OEM-артикулы
  // ==========================================================================
  const mediaStockRow = node("div", undefined, "dg-prod-media-stock");

  const photoBox = node("div", undefined, "dg-prod-photo-box");
  const paintPhoto = (imageSrc) => {
    photoBox.replaceChildren();
    if (imageSrc) {
      const btn = node("button", undefined, "dg-prod-photo-btn");
      btn.type = "button";
      btn.title = "Открыть изображение крупнее";
      const img = node("img", undefined, "dg-prod-photo-img product-card-image");
      img.src = imageSrc;
      img.alt = card.name || "";
      img.decoding = "async";
      img.addEventListener("error", () => paintPhoto(null), { once: true });
      btn.append(img);
      btn.addEventListener("click", () => openImageLightbox(imageSrc, card.name));
      photoBox.append(btn);
    } else {
      const placeholder = node("div", undefined, "dg-prod-photo-empty");
      placeholder.append(node("span", "Нет изображения", "dg-prod-photo-empty__text"));
      if (canGooglePhoto) {
        const gLink = node("a", "Найти в Google", "dg-prod-photo-empty__link");
        gLink.href = googleImageSearchUrl({ article: card.article, brand: card.brand || "" });
        gLink.target = "_blank";
        gLink.rel = "noopener noreferrer";
        placeholder.append(gLink);
      }
      photoBox.append(placeholder);
    }
  };
  paintPhoto(card.image);

  const stockBlock = node("section", undefined, "dg-prod-block dg-prod-stock-block");
  stockBlock.append(node("h3", "Остатки", "dg-prod-heading"));
  const stockTotalEl = node("p", "", "dg-prod-stock-total product-card-stock-total");
  const stockGroupsEl = node("div", undefined, "stock-detail-groups");
  stockGroupsEl.id = "product-card-stock";
  const incomingContent = node("div", undefined, "dg-prod-incoming");

  const renderRelatedProduct = (row) => {
    const url = row.currentProduct ? page.url : page.related(row);
    return url ? productCardButton(row, url) : row.name;
  };
  const paintStock = (total, details) => {
    if (total > 0) {
      stockTotalEl.textContent = unitFmt(total);
      stockTotalEl.classList.remove("is-empty");
    } else {
      stockTotalEl.textContent = "Нет остатков";
      stockTotalEl.classList.add("is-empty");
    }
    renderStockGroups(stockGroupsEl, { name: card.name, article: card.article, currentProduct: true }, details, renderRelatedProduct);
  };
  paintStock(card.stock, card.stockDetails);
  stockBlock.append(stockTotalEl, stockGroupsEl, incomingContent);

  mediaStockRow.append(photoBox, stockBlock);
  rightCol.append(mediaStockRow);

  // --- RIGHT COLUMN: Цены (все актуальные виды цен с цветными точками) ---
  const pricesBlock = node("section", undefined, "dg-prod-block dg-prod-prices-block");
  const pricesHead = node("div", undefined, "dg-prod-block-head");
  pricesHead.append(node("h3", "Цены", "dg-prod-heading"));
  const pricesHeadActions = node("div", undefined, "dg-prod-block-head__actions");
  const priceSelection = cardPriceSelection(card, page.url);
  let purchasePriceEditing = false;
  let purchasePriceSaving = false;

  const purchasePriceForm = node("form", undefined, "dg-prod-purchase-price-form");
  purchasePriceForm.hidden = true;
  const purchasePriceLabel = node("label", "Закупочная цена", "dg-prod-purchase-price-form__label");
  const purchasePriceInput = node("input", undefined, "dg-input dg-prod-purchase-price-form__input");
  const purchasePriceInputId = `dg-prod-purchase-price-${productId}`;
  purchasePriceLabel.htmlFor = purchasePriceInputId;
  purchasePriceInput.id = purchasePriceInputId;
  purchasePriceInput.type = "number";
  purchasePriceInput.step = "0.01";
  purchasePriceInput.min = "0.01";
  purchasePriceInput.max = "100000000";
  purchasePriceInput.inputMode = "decimal";
  purchasePriceInput.placeholder = "0.00";
  purchasePriceInput.required = true;
  const purchasePriceSaveBtn = node("button", "Сохранить", "dg-btn dg-btn--primary dg-btn--sm");
  purchasePriceSaveBtn.type = "submit";
  const purchasePriceCancelBtn = node("button", "Отмена", "dg-btn dg-btn--ghost dg-btn--sm");
  purchasePriceCancelBtn.type = "button";
  const purchasePriceStatus = node("p", "", "dg-prod-purchase-price-form__status");
  purchasePriceStatus.hidden = true;
  const purchasePriceRow = node("div", undefined, "dg-prod-purchase-price-form__row");
  purchasePriceRow.append(purchasePriceInput, purchasePriceSaveBtn, purchasePriceCancelBtn);
  purchasePriceForm.append(purchasePriceLabel, purchasePriceRow, purchasePriceStatus);

  const openPurchasePriceEditor = () => {
    if (!canEditPurchasePrice || purchasePriceSaving) return;
    const currentRow = findPurchasePriceRow(card);
    purchasePriceInput.value = currentRow && typeof currentRow.amount === "number" && currentRow.amount > 0
      ? String(currentRow.amount)
      : "";
    purchasePriceStatus.textContent = "Проведёт «Установку цен» и пересчитает зависимые цены.";
    purchasePriceStatus.dataset.tone = "";
    purchasePriceStatus.hidden = false;
    purchasePriceEditing = true;
    purchasePriceForm.hidden = false;
    purchasePriceInput.focus();
    purchasePriceInput.select();
  };

  const closePurchasePriceEditor = () => {
    if (purchasePriceSaving) return;
    purchasePriceEditing = false;
    purchasePriceForm.hidden = true;
    purchasePriceStatus.hidden = true;
    purchasePriceStatus.textContent = "";
    purchasePriceStatus.dataset.tone = "";
  };

  purchasePriceCancelBtn.addEventListener("click", closePurchasePriceEditor);
  purchasePriceInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePurchasePriceEditor();
    }
  });

  purchasePriceForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!canEditPurchasePrice || purchasePriceSaving) return;
    const raw = String(purchasePriceInput.value ?? "").replace(",", ".").trim();
    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 100_000_000) {
      purchasePriceStatus.textContent = "Укажите закупочную цену больше нуля.";
      purchasePriceStatus.dataset.tone = "error";
      purchasePriceStatus.hidden = false;
      purchasePriceInput.focus();
      return;
    }
    const price = Math.round(numeric * 100) / 100;
    purchasePriceSaving = true;
    purchasePriceInput.disabled = true;
    purchasePriceSaveBtn.disabled = true;
    purchasePriceCancelBtn.disabled = true;
    purchasePriceStatus.textContent = "Сохраняем закупочную цену в 1С…";
    purchasePriceStatus.dataset.tone = "";
    purchasePriceStatus.hidden = false;
    try {
      const response = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}/purchase-price`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price }),
        signal: AbortSignal.any([page.controller.signal, AbortSignal.timeout(45_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (page.controller.signal.aborted) return;
      if (!response.ok || !payload?.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось изменить закупочную цену.");
      }
      if (Array.isArray(payload.prices) && payload.prices.length) {
        card.prices = payload.prices;
      }
      page.dirtyList = true;
      page.cardData = card;
      paintPrices();
      document.dispatchEvent(new CustomEvent("aggregator-product-stock-updated", {
        detail: {
          productId,
          purchasePrice: payload.purchasePrice,
          retailPrice: payload.retailPrice,
        },
      }));
      purchasePriceSaving = false;
      purchasePriceInput.disabled = false;
      purchasePriceSaveBtn.disabled = false;
      purchasePriceCancelBtn.disabled = false;
      closePurchasePriceEditor();
      const docHint = payload.priceDocumentNumber ? ` (Установка цен №${payload.priceDocumentNumber})` : "";
      showMainBanner(`Закупочная цена обновлена${docHint}.`, "ok");
    } catch (error) {
      if (page.controller.signal.aborted) return;
      purchasePriceSaving = false;
      purchasePriceInput.disabled = false;
      purchasePriceSaveBtn.disabled = false;
      purchasePriceCancelBtn.disabled = false;
      purchasePriceStatus.textContent = error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Проверьте документ «Установка цен» в 1С."
        : error instanceof Error ? error.message : "Не удалось изменить закупочную цену.";
      purchasePriceStatus.dataset.tone = "error";
      purchasePriceStatus.hidden = false;
    }
  });

  if (canEditPurchasePrice) {
    const editPurchaseBtn = node("button", "Изменить закуп.", "dg-btn dg-btn--ghost dg-btn--sm dg-prod-purchase-price-btn");
    editPurchaseBtn.type = "button";
    editPurchaseBtn.title = "Изменить закупочную цену (создаст документ «Установка цен номенклатуры»)";
    editPurchaseBtn.addEventListener("click", () => {
      if (purchasePriceEditing) closePurchasePriceEditor();
      else openPurchasePriceEditor();
    });
    pricesHeadActions.append(editPurchaseBtn);
  }

  const hasNonPrimaryPrices = (card.prices || []).some((p) => !p.primary);
  if (hasNonPrimaryPrices) {
    const allPricesBtn = node("button", "По характеристикам", "dg-btn dg-btn--ghost dg-btn--sm");
    allPricesBtn.type = "button";
    allPricesBtn.addEventListener("click", () => showAllPrices(page, card, allPricesBtn));
    pricesHeadActions.append(allPricesBtn);
  }
  if (priceSelection.types.size) {
    const settingsBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-btn--icon-only product-card-price-settings");
    settingsBtn.type = "button";
    settingsBtn.title = "Настроить 3 основные цены (сверху списка)";
    settingsBtn.setAttribute("aria-label", "Настройки цен");
    settingsBtn.append(svgIcon(ICONS.wrench, "dg-btn__icon"));
    settingsBtn.addEventListener("click", () => openPriceSettingsModal(priceSelection, paintPrices));
    pricesHeadActions.append(settingsBtn);
  }
  pricesHead.append(pricesHeadActions);
  const pricesListEl = node("div", undefined, "dg-prod-prices-list");

  const paintPrices = () => {
    pricesListEl.replaceChildren();
    const currentSelection = cardPriceSelection(card, page.url);
    const pinnedRows = currentSelection.rows().filter((r) => r && r.name);
    const pinnedKeys = new Set(pinnedRows.map((r) => r.typeId ?? r.name));
    const otherPrimary = [];
    const seenOther = new Set();
    for (const row of card.prices || []) {
      if (!row.primary) continue;
      const key = row.typeId ?? row.name;
      if (pinnedKeys.has(key) || seenOther.has(key)) continue;
      seenOther.add(key);
      otherPrimary.push(row);
    }
    const allOrdered = [
      ...pinnedRows.map((r) => ({ row: r, pinned: true })),
      ...otherPrimary.map((r) => ({ row: r, pinned: false })),
    ];
    if (!allOrdered.length) {
      pricesListEl.append(node("p", "Цены не заданы", "dg-prod-muted"));
      return;
    }
    const purchaseRowRef = findPurchasePriceRow(card);
    const frag = document.createDocumentFragment();
    allOrdered.forEach(({ row, pinned }, idx) => {
      const isPurchaseRow = canEditPurchasePrice && (row === purchaseRowRef
        || (purchaseRowRef && row.typeId && row.typeId === purchaseRowRef.typeId)
        || (!purchaseRowRef && /закупоч/i.test(String(row.name ?? ""))));
      const line = node("div", undefined, `dg-prod-price-row${pinned ? " is-pinned" : ""}${isPurchaseRow ? " is-editable" : ""}`);
      const nameWrap = node("span", undefined, "dg-prod-price-row__name");
      const dot = node("span", undefined, "dg-prod-price-dot");
      dot.style.backgroundColor = priceDotColor(row.name, idx);
      nameWrap.append(dot, node("span", row.name));
      const valWrap = node("span", undefined, "dg-prod-price-row__right");
      const valEl = node("span", formatPriceNumber(row), "dg-prod-price-row__val");
      if (row.amount != null && row.currency && row.currency !== "RUB" && row.currency !== "XXX") {
        valEl.textContent = `${formatPriceNumber(row)} ${row.currency}`;
      }
      valWrap.append(valEl);
      if (isPurchaseRow) {
        const inlineBtn = node("button", undefined, "dg-prod-price-edit-icon");
        inlineBtn.type = "button";
        inlineBtn.title = "Изменить закупочную цену";
        inlineBtn.setAttribute("aria-label", "Изменить закупочную цену");
        inlineBtn.append(svgIcon(ICONS.pencil, "dg-btn__icon"));
        inlineBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          openPurchasePriceEditor();
        });
        valWrap.append(inlineBtn);
        line.title = "Нажмите, чтобы изменить закупочную цену";
        line.addEventListener("click", () => openPurchasePriceEditor());
      }
      line.append(nameWrap, valWrap);
      frag.append(line);
    });
    pricesListEl.append(frag);
  };
  paintPrices();
  pricesBlock.append(pricesHead, purchasePriceForm, pricesListEl);
  rightCol.append(pricesBlock);

  // --- RIGHT COLUMN: OEM-артикулы (UI Kit DataGrid + поиск) ---
  const oemBlock = node("section", undefined, "dg-prod-block dg-prod-oem-block");
  const oemHead = node("div", undefined, "dg-prod-block-head");
  const oemTitleWrap = node("div", undefined, "dg-prod-heading-wrap");
  oemTitleWrap.append(node("h3", "OEM-артикулы", "dg-prod-heading"));
  const oemRowsAll = Array.isArray(card.oem) ? card.oem : [];
  if (oemRowsAll.length) {
    oemTitleWrap.append(node("span", String(oemRowsAll.length), "product-card-count"));
  }
  oemHead.append(oemTitleWrap);

  let oemSearchText = "";
  let oemSortKey = "";
  let oemSortDir = "asc";
  if (oemRowsAll.length) {
    const oemSearch = createToolbarSearch({
      placeholder: "Поиск OEM…",
      ariaLabel: "Поиск по OEM-артикулам",
      onInput: (val) => { oemSearchText = val.trim().toLowerCase(); paintOemRows(); },
      onClear: () => { oemSearchText = ""; paintOemRows(); },
    });
    oemHead.append(oemSearch.el);
  }
  oemBlock.append(oemHead);

  const oemHost = node("div", undefined, "dg-prod-mini-grid-host");
  let oemGrid = null;
  const paintOemRows = () => {
    if (!oemRowsAll.length) {
      oemHost.replaceChildren(node("p", "OEM-артикулы не указаны", "dg-prod-muted"));
      return;
    }
    if (!oemGrid) {
      oemGrid = createDataGridTable("product-oem", OEM_COLS_DEF, "dg-prod-subgrid", {
        onSort: (key, dir) => { oemSortKey = key; oemSortDir = dir; paintOemRows(); },
      });
      const scroller = node("div", undefined, "dg-scroll dg-prod-subgrid-scroll dg-prod-subgrid-scroll--oem");
      scroller.append(oemGrid.tableEl);
      oemHost.replaceChildren(scroller);
    }
    let filtered = oemSearchText
      ? oemRowsAll.filter((r) => `${r.article} ${r.make}`.toLowerCase().includes(oemSearchText))
      : [...oemRowsAll];
    if (oemSortKey) {
      filtered.sort((a, b) => compareGridValues(a[oemSortKey], b[oemSortKey], oemSortDir));
    }
    const frag = document.createDocumentFragment();
    if (!filtered.length) {
      const tr = node("tr");
      const td = node("td", "Ничего не найдено", "dg-prod-muted");
      td.colSpan = OEM_COLS_DEF.length;
      tr.append(td);
      frag.append(tr);
    } else {
      for (const r of filtered) {
        const tr = node("tr");
        const tdArt = node("td", undefined, "dg-prod-tabular");
        if (r.article) {
          const btn = node("button", r.article, "dg-copy-article");
          btn.type = "button";
          btn.title = "Скопировать OEM-артикул";
          btn.addEventListener("click", () => {
            void copyText(r.article);
            btn.classList.add("is-copied");
            setTimeout(() => btn.classList.remove("is-copied"), 800);
          });
          tdArt.append(btn);
        } else {
          tdArt.textContent = "—";
        }
        tr.append(tdArt, node("td", r.make || "—"));
        frag.append(tr);
      }
    }
    oemGrid.tbody.replaceChildren(frag);
  };
  paintOemRows();
  oemBlock.append(oemHost);
  rightCol.append(oemBlock);

  mainGrid.append(leftCol, rightCol);
  mainBody.append(mainGrid);

  // ==========================================================================
  // BOTTOM FULL-WIDTH SECTION 1: Применяемость (UI Kit DataGrid + поиск)
  // ==========================================================================
  const appBlock = node("section", undefined, "dg-prod-full-section");
  const appHead = node("div", undefined, "dg-prod-block-head");
  const appTitleWrap = node("div", undefined, "dg-prod-heading-wrap");
  appTitleWrap.append(node("h3", "Применяемость", "dg-prod-heading"));
  const appRowsAll = Array.isArray(card.applicability) ? card.applicability : [];
  if (appRowsAll.length) appTitleWrap.append(node("span", String(appRowsAll.length), "product-card-count"));
  appHead.append(appTitleWrap);

  let appSearchText = "";
  let appSortKey = "";
  let appSortDir = "asc";
  if (appRowsAll.length) {
    const appSearch = createToolbarSearch({
      placeholder: "Поиск по применяемости…",
      ariaLabel: "Поиск по применяемости",
      onInput: (val) => { appSearchText = val.trim().toLowerCase(); paintAppRows(); },
      onClear: () => { appSearchText = ""; paintAppRows(); },
    });
    appHead.append(appSearch.el);
  }
  appBlock.append(appHead);

  const appHost = node("div", undefined, "dg-prod-grid-host");
  let appGrid = null;
  const paintAppRows = () => {
    if (!appRowsAll.length) {
      appHost.replaceChildren(node("p", "Применяемость не указана", "dg-prod-muted"));
      return;
    }
    if (!appGrid) {
      appGrid = createDataGridTable("product-applicability", APPLICABILITY_COLS_DEF, "dg-prod-subgrid", {
        onSort: (key, dir) => { appSortKey = key; appSortDir = dir; paintAppRows(); },
      });
      const scroller = node("div", undefined, "dg-scroll dg-prod-subgrid-scroll");
      scroller.append(appGrid.tableEl);
      appHost.replaceChildren(scroller);
    }
    let filtered = appSearchText
      ? appRowsAll.filter((r) => `${r.make} ${r.model} ${r.from} ${r.to} ${r.body} ${r.bodyCode} ${r.engine} ${r.engineCode} ${r.note}`.toLowerCase().includes(appSearchText))
      : [...appRowsAll];
    if (appSortKey) {
      filtered.sort((a, b) => compareGridValues(a[appSortKey], b[appSortKey], appSortDir));
    }
    const frag = document.createDocumentFragment();
    if (!filtered.length) {
      const tr = node("tr");
      const td = node("td", "Ничего не найдено", "dg-prod-muted");
      td.colSpan = APPLICABILITY_COLS_DEF.length;
      tr.append(td);
      frag.append(tr);
    } else {
      for (const r of filtered) {
        const tr = node("tr");
        tr.append(
          node("td", r.make || "—"),
          node("td", r.model || "—"),
          node("td", r.from || "—", "dg-align-right dg-prod-tabular"),
          node("td", r.to || "—", "dg-align-right dg-prod-tabular"),
          node("td", r.body || "—"),
          node("td", r.bodyCode || "—"),
          node("td", r.engine || "—"),
          node("td", r.engineCode || "—"),
          node("td", r.note || "—"),
        );
        frag.append(tr);
      }
    }
    appGrid.tbody.replaceChildren(frag);
  };
  paintAppRows();
  appBlock.append(appHost);
  mainBody.append(appBlock);

  // ==========================================================================
  // BOTTOM FULL-WIDTH SECTION 2: Взаимозаменяемые товары (UI Kit DataGrid)
  // ==========================================================================
  const replBlock = node("section", undefined, "dg-prod-full-section product-card-replacements");
  const replHead = node("div", undefined, "dg-prod-block-head");
  const replTitleWrap = node("div", undefined, "dg-prod-heading-wrap");
  replTitleWrap.append(node("h3", "Взаимозаменяемые товары", "dg-prod-heading"));
  const replCountBadge = node("span", "", "product-card-count");
  replTitleWrap.append(replCountBadge);
  replHead.append(replTitleWrap);

  const replRightControls = node("div", undefined, "dg-prod-repl-controls");
  let replRows = [...(card.replacements || [])];
  let replSearchText = "";
  let replSortKey = "";
  let replSortDir = "asc";
  let replBusy = false;
  let replConfirmingId = null;
  let replPickerController = null;
  let replPickerTimer = null;
  let replPickerResults = [];

  const replFeedback = node("div", "", "dg-banner dg-prod-banner");
  replFeedback.setAttribute("role", "status");
  const showReplFeedback = (msg, tone = "ok") => {
    replFeedback.textContent = msg || "";
    replFeedback.dataset.tone = msg ? tone : "";
  };

  const replPicker = node("div", undefined, "product-card-replacements-picker dg-prod-repl-picker");
  replPicker.hidden = true;
  let replToggleBtn = null;
  let replPickerInput = null;
  let replChainInput = null;
  let replPickerStatus = null;
  let replPickerList = null;

  const replSearch = createToolbarSearch({
    placeholder: "Поиск замен…",
    ariaLabel: "Поиск по взаимозаменяемым товарам",
    onInput: (val) => { replSearchText = val.trim().toLowerCase(); paintReplTable(); },
    onClear: () => { replSearchText = ""; paintReplTable(); },
  });

  if (canManageReplacements) {
    let hidArmed = false;
    const hidLabel = node("span", "Приём сканером");
    const hidBtn = node("button", undefined, "dg-btn dg-btn--outline product-card-replacements-hid-scan");
    hidBtn.type = "button";
    hidBtn.setAttribute("aria-pressed", "false");
    hidBtn.title = "Включить приём штрихкодов со сканера ПК во взаимозаменяемые товары";
    hidBtn.append(svgIcon(ICONS.barcode, "dg-btn__icon"), hidLabel);

    const setHidArmed = (armed, { announce = false } = {}) => {
      const next = Boolean(armed);
      if (hidArmed === next) return;
      hidArmed = next;
      hidBtn.classList.toggle("is-armed", next);
      hidBtn.setAttribute("aria-pressed", String(next));
      hidLabel.textContent = next ? "Приём сканером · Стоп" : "Приём сканером";
      if (next) {
        page.hidScanHandler = (barcode) => {
          if (replBusy) {
            showReplFeedback("Дождитесь завершения добавления предыдущего товара…", "info");
            return;
          }
          void addReplacementByBarcode(barcode);
        };
        page.disarmHidScan = () => setHidArmed(false);
        if (announce) showReplFeedback("Приём сканером включён: отсканируйте штрихкод товара — он добавится во взаимозаменяемые.", "info");
      } else {
        page.hidScanHandler = null;
        page.disarmHidScan = null;
        if (announce) showReplFeedback("Приём сканером выключен.", "info");
      }
    };
    hidBtn.addEventListener("click", () => setHidArmed(!hidArmed, { announce: true }));
    registerCleanup(() => setHidArmed(false));

    replToggleBtn = node("button", undefined, "dg-btn dg-btn--outline product-card-replacements-toggle");
    replToggleBtn.type = "button";
    replToggleBtn.setAttribute("aria-expanded", "false");
    const toggleLabel = node("span", "Добавить");
    replToggleBtn.append(svgIcon(ICONS.plus, "dg-btn__icon"), toggleLabel);
    replToggleBtn.addEventListener("click", () => {
      const nextOpen = replPicker.hidden;
      replPicker.hidden = !nextOpen;
      replToggleBtn.setAttribute("aria-expanded", String(nextOpen));
      toggleLabel.textContent = nextOpen ? "Скрыть поиск" : "Добавить";
      if (nextOpen) replPickerInput.focus();
      else {
        clearTimeout(replPickerTimer);
        replPickerController?.abort();
      }
    });

    replRightControls.append(replToggleBtn, hidBtn, replSearch.el);

    const pickerForm = node("form", undefined, "product-card-picker-search");
    replPickerInput = node("input", undefined, "dg-input");
    replPickerInput.type = "search";
    replPickerInput.maxLength = 100;
    replPickerInput.autocomplete = "off";
    replPickerInput.placeholder = "Название или артикул товара в 1С…";
    replPickerInput.setAttribute("aria-label", "Поиск взаимозаменяемого товара");
    const pickerSubmit = node("button", "Найти", "dg-btn dg-btn--primary");
    pickerSubmit.type = "submit";
    pickerForm.append(replPickerInput, pickerSubmit);

    const chainLabel = node("label", undefined, "dg-prod-check-row dg-prod-chain-check");
    replChainInput = node("input");
    replChainInput.type = "checkbox";
    replChainInput.checked = true;
    chainLabel.append(replChainInput, node("span", "Объединить замены по цепочке (в обе стороны для всей группы)"));

    replPickerStatus = node("p", "Введите название или артикул товара для поиска в 1С.", "dg-prod-muted product-card-picker-status");
    replPickerList = node("div", undefined, "product-card-picker-list");

    const runReplSearch = async () => {
      const q = replPickerInput.value.trim();
      replPickerController?.abort();
      replPickerController = null;
      if (!q) {
        replPickerResults = [];
        replPickerStatus.textContent = "Введите название или артикул товара для поиска в 1С.";
        paintReplPicker();
        return;
      }
      const ctrl = new AbortController();
      replPickerController = ctrl;
      replPickerStatus.textContent = "Ищем товары в 1С…";
      try {
        const params = new URLSearchParams({ q, exclude: productId });
        const payload = await read(`/api/nomenclature/replacements/search?${params}`,
          AbortSignal.any([page.controller.signal, ctrl.signal]));
        if (ctrl.signal.aborted) return;
        replPickerResults = Array.isArray(payload?.items) ? payload.items : [];
        replPickerStatus.textContent = replPickerResults.length ? `Найдено: ${replPickerResults.length}` : "Подходящие товары не найдены.";
        paintReplPicker();
      } catch (err) {
        if (ctrl.signal.aborted) return;
        replPickerResults = [];
        paintReplPicker();
        replPickerStatus.textContent = err instanceof Error ? err.message : "Не удалось выполнить поиск.";
      }
    };

    pickerForm.addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(replPickerTimer); void runReplSearch(); });
    replPickerInput.addEventListener("input", () => {
      clearTimeout(replPickerTimer);
      replPickerTimer = setTimeout(() => void runReplSearch(), replPickerInput.value.trim() ? 250 : 0);
    });
    registerCleanup(() => { clearTimeout(replPickerTimer); replPickerController?.abort(); });
    replPicker.append(pickerForm, chainLabel, replPickerStatus, replPickerList);
  } else {
    replRightControls.append(replSearch.el);
  }
  replHead.append(replRightControls);

  const onReplacementsMutated = (payload) => {
    if (typeof payload.stock === "number" && payload.stockDetails) {
      card.stock = payload.stock;
      card.stockDetails = payload.stockDetails;
      paintStock(card.stock, card.stockDetails);
    }
    if (card.detailsPending) {
      page.detailsStream?.close();
      if (card.progressiveDetails) loadProgressiveDetails(page);
      else void loadDetails(page);
    }
  };

  const paintReplPicker = () => {
    if (!replPickerList) return;
    replPickerList.replaceChildren();
    if (!replPickerResults.length) return;
    const existing = new Set(replRows.map((r) => r.id));
    const frag = document.createDocumentFragment();
    for (const cand of replPickerResults) {
      const item = node("div", undefined, "product-card-picker-item");
      const infoBtn = node("button", undefined, "part-card-block product-card-picker-info");
      infoBtn.type = "button";
      infoBtn.addEventListener("click", () => openProductCard(cand, infoBtn, catalogueUrl(cand)));
      infoBtn.append(node("span", cand.name, "part-card-block__title product-card-picker-name"));
      if (cand.brand || cand.article) {
        const meta = node("span", undefined, "part-card-block__meta product-card-picker-meta");
        if (cand.brand) meta.append(node("span", cand.brand, "product-card-picker-brand"));
        if (cand.article) meta.append(node("span", cand.article, "product-card-picker-article"));
        infoBtn.append(meta);
      }
      let ctrl;
      if (existing.has(cand.id)) {
        ctrl = node("span", "В списке", "product-card-picker-added");
      } else {
        ctrl = node("button", "Добавить", "dg-btn dg-btn--primary dg-btn--sm product-card-picker-add");
        ctrl.type = "button";
        ctrl.disabled = replBusy;
        ctrl.addEventListener("click", () => void addReplacement(cand, ctrl));
      }
      item.append(infoBtn, ctrl);
      frag.append(item);
    }
    replPickerList.append(frag);
  };

  const addReplacement = async (candidate, triggerBtn) => {
    if (replBusy) return;
    replBusy = true;
    replConfirmingId = null;
    if (triggerBtn) triggerBtn.textContent = "Добавляем…";
    paintReplTable();
    showReplFeedback(`Связываем с «${candidate.name}»…`, "info");
    try {
      const payload = await read(`/api/nomenclature/products/${encodeURIComponent(productId)}/replacements`, page.controller.signal, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId: candidate.id, chain: Boolean(replChainInput?.checked) }),
      });
      if (page.controller.signal.aborted) return;
      replRows = Array.isArray(payload.replacements) ? payload.replacements : replRows;
      card.replacements = replRows;
      page.dirtyList = true;
      onReplacementsMutated(payload);
      showReplFeedback(
        replChainInput?.checked && payload.linkedCount > 2
          ? `Товар «${candidate.name}» добавлен. Объединены связи всей группы (${payload.linkedCount} поз.).`
          : `Товар «${candidate.name}» добавлен в обе стороны.`,
        "ok",
      );
    } catch (err) {
      if (!page.controller.signal.aborted) {
        showReplFeedback(err instanceof Error ? err.message : "Не удалось добавить взаимозаменяемый товар.", "error");
      }
    } finally {
      replBusy = false;
      if (!page.controller.signal.aborted) paintReplTable();
    }
  };

  const addReplacementByBarcode = async (barcode) => {
    if (replBusy) return;
    replBusy = true;
    replConfirmingId = null;
    paintReplTable();
    showReplFeedback(`Ищем товар по штрихкоду «${barcode}»…`, "info");
    try {
      const payload = await read(`/api/nomenclature/products/${encodeURIComponent(productId)}/replacements`, page.controller.signal, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcode, chain: Boolean(replChainInput?.checked) }),
      });
      if (page.controller.signal.aborted) return;
      replRows = Array.isArray(payload.replacements) ? payload.replacements : replRows;
      card.replacements = replRows;
      page.dirtyList = true;
      onReplacementsMutated(payload);
      showReplFeedback(`Товар «${payload.addedProduct?.name || barcode}» добавлен по штрихкоду.`, "ok");
    } catch (err) {
      if (page.controller.signal.aborted) return;
      if (err?.status === 409 && Array.isArray(err.payload?.candidates) && err.payload.candidates.length) {
        replPicker.hidden = false;
        replPickerResults = err.payload.candidates;
        if (replPickerStatus) replPickerStatus.textContent = `Найдено несколько товаров по штрихкоду «${barcode}» (${replPickerResults.length}). Выберите нужный.`;
        paintReplPicker();
        showReplFeedback("", "info");
      } else {
        showReplFeedback(err instanceof Error ? err.message : "Не удалось добавить товар по штрихкоду.", "error");
      }
    } finally {
      replBusy = false;
      if (!page.controller.signal.aborted) paintReplTable();
    }
  };

  const removeReplacement = async (row, removeFromAll = false) => {
    if (replBusy) return;
    replBusy = true;
    paintReplTable();
    showReplFeedback(removeFromAll ? `Удаляем «${row.name}» у всех товаров…` : `Удаляем связь с «${row.name}»…`, "info");
    try {
      const suffix = removeFromAll ? "?scope=all" : "";
      const payload = await read(
        `/api/nomenclature/products/${encodeURIComponent(productId)}/replacements/${encodeURIComponent(row.id)}${suffix}`,
        page.controller.signal,
        { method: "DELETE" },
      );
      if (page.controller.signal.aborted) return;
      replConfirmingId = null;
      replRows = Array.isArray(payload.replacements) ? payload.replacements : replRows;
      card.replacements = replRows;
      page.dirtyList = true;
      onReplacementsMutated(payload);
      showReplFeedback(
        removeFromAll
          ? `Товар «${row.name}» удалён из взаимозаменяемых у всех товаров.`
          : `Связь с «${row.name}» удалена только у этого товара.`,
        "ok",
      );
    } catch (err) {
      if (!page.controller.signal.aborted) {
        replConfirmingId = null;
        showReplFeedback(err instanceof Error ? err.message : "Не удалось удалить связь.", "error");
      }
    } finally {
      replBusy = false;
      if (!page.controller.signal.aborted) paintReplTable();
    }
  };

  const replHost = node("div", undefined, "dg-prod-grid-host product-card-replacements-list");
  let replGrid = null;
  const paintReplTable = () => {
    replCountBadge.textContent = replRows.length ? String(replRows.length) : "";
    replCountBadge.hidden = !replRows.length;
    if (!replRows.length) {
      replHost.replaceChildren(node("p",
        canManageReplacements ? "Взаимозаменяемых товаров пока нет. Нажмите «Добавить», чтобы связать позиции в обе стороны." : "Нет взаимозаменяемых товаров",
        "dg-prod-muted"));
      replGrid = null;
      paintReplPicker();
      return;
    }
    const cols = canManageReplacements ? REPLACEMENTS_COLS_DEF : REPLACEMENTS_COLS_DEF.slice(0, 3);
    if (!replGrid) {
      replGrid = createDataGridTable("product-replacements", cols, "dg-prod-subgrid", {
        onSort: (key, dir) => { replSortKey = key; replSortDir = dir; paintReplTable(); },
      });
      const scroller = node("div", undefined, "dg-scroll dg-prod-subgrid-scroll");
      scroller.append(replGrid.tableEl);
      replHost.replaceChildren(scroller);
    }
    let filtered = replSearchText
      ? replRows.filter((r) => `${r.name} ${r.article} ${r.brand}`.toLowerCase().includes(replSearchText))
      : [...replRows];
    if (replSortKey) {
      filtered.sort((a, b) => compareGridValues(a[replSortKey], b[replSortKey], replSortDir));
    }
    const frag = document.createDocumentFragment();
    if (!filtered.length) {
      const tr = node("tr");
      const td = node("td", "Ничего не найдено", "dg-prod-muted");
      td.colSpan = cols.length;
      tr.append(td);
      frag.append(tr);
    } else {
      for (const row of filtered) {
        const tr = node("tr");
        const tdName = node("td");
        tdName.append(renderRelatedProduct(row));
        tr.append(tdName, node("td", row.article || "—", "dg-prod-tabular"), node("td", row.brand || "—"));
        if (canManageReplacements) {
          const tdAct = node("td", undefined, "dg-align-right");
          const wrap = node("div", undefined, "product-card-replacement-actions");
          if (row.automatic) {
            const b = node("span", "Авто", "product-card-badge-auto");
            b.title = "Связь создана автоматически по совпадению артикула";
            wrap.append(b);
          } else if (replConfirmingId === row.id) {
            const oneBtn = node("button", "У этого", "dg-btn dg-btn--danger dg-btn--sm");
            oneBtn.type = "button";
            oneBtn.disabled = replBusy;
            oneBtn.onclick = () => void removeReplacement(row, false);
            const allBtn = node("button", "У всех", "dg-btn dg-btn--danger dg-btn--sm");
            allBtn.type = "button";
            allBtn.disabled = replBusy;
            allBtn.onclick = () => void removeReplacement(row, true);
            const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline dg-btn--sm");
            cancelBtn.type = "button";
            cancelBtn.disabled = replBusy;
            cancelBtn.onclick = () => { replConfirmingId = null; paintReplTable(); };
            wrap.append(oneBtn, allBtn, cancelBtn);
          } else {
            const rmBtn = node("button", "×", "product-card-replacement-remove");
            rmBtn.type = "button";
            rmBtn.disabled = replBusy;
            rmBtn.setAttribute("aria-label", `Удалить связь с ${row.name}`);
            rmBtn.title = "Удалить связь";
            rmBtn.onclick = () => { replConfirmingId = row.id; paintReplTable(); };
            wrap.append(rmBtn);
          }
          tdAct.append(wrap);
          tr.append(tdAct);
        }
        frag.append(tr);
      }
    }
    replGrid.tbody.replaceChildren(frag);
    paintReplPicker();
  };
  paintReplTable();
  replBlock.append(replHead, replFeedback, replPicker, replHost);
  mainBody.append(replBlock);

  mainPane.append(cmdToolbar, quickPricingPanel, mainBanner, autoConfirmBox, mainBody);

  // ==========================================================================
  // Inline Save & Auto-Category Logic (Tab 1)
  // ==========================================================================
  const isFormDirty = () => {
    if (!canEdit) return false;
    if ((nameInput?.value ?? "").trim() !== initial.name) return true;
    if ((articleInput?.value ?? "").trim() !== initial.article) return true;
    if ((selectedBrandId ?? null) !== (initial.brandId ?? null)) return true;
    if ((brandInput?.value ?? "").trim() !== initial.brand) return true;
    if ((selectedCategoryId || null) !== (initial.categoryId ?? null)) return true;
    if ((printNameInput?.value ?? "").trim() !== initial.printName) return true;
    if ((descriptionInput?.value ?? "").trim() !== initial.description) return true;
    if (Boolean(noFracInput?.checked) !== initial.noFractionalQuantity) return true;
    if (Boolean(invalidInput?.checked) !== initial.invalid) return true;
    if (oilEditor?.isDirty()) return true;
    return false;
  };

  const syncDirtyState = () => {
    const dirty = isFormDirty();
    dirtyPill.hidden = !dirty;
    page.pcHasUnsavedEdits = dirty;
    notifyCardsChange?.();
  };

  const applyAutoCategoryByName = () => {
    if (!canEdit || !activeCategoryRules.length || !nameInput || !categorySelectCtrl) return;
    const matched = matchCategoryByName(nameInput.value, activeCategoryRules);
    if (!matched || !matched.categoryId) return;
    if (selectedCategoryId === matched.categoryId) return;
    const exists = loadedCategories.some((c) => c.id === matched.categoryId);
    if (!exists && loadedCategories.length) return;
    selectedCategoryId = matched.categoryId;
    categorySelectCtrl.setValue(matched.categoryId);
    const label = loadedCategories.find((c) => c.id === matched.categoryId)?.name || matched.categoryName || "";
    autoChangedCategoryId = matched.categoryId;
    autoChangedCategoryName = label;
    categoryHint.textContent = `Категория подобрана автоматически: «${label}».`;
    autoConfirmBox.hidden = true;
    syncOilVisibility();
    syncDirtyState();
  };

  let pendingCloseAfterSave = false;
  const executeSave = async (closeAfter) => {
    if (saving || !canEdit) return false;
    const name = nameInput.value.trim();
    const article = articleInput.value.trim();
    const printName = printNameInput ? printNameInput.value.trim() : initial.printName;
    const description = descriptionInput ? descriptionInput.value.trim() : initial.description;
    const noFractionalQuantity = Boolean(noFracInput?.checked);
    const invalidFlag = Boolean(invalidInput?.checked);
    const extraChanged = printName !== initial.printName
      || description !== initial.description
      || noFractionalQuantity !== initial.noFractionalQuantity
      || invalidFlag !== initial.invalid;

    autoConfirmBox.hidden = true;
    saving = true;
    if (saveBtn) saveBtn.disabled = true;
    if (saveAndCloseBtn) saveAndCloseBtn.disabled = true;
    showMainBanner("Сохраняем изменения в 1С…", "loading");
    try {
      const includeOilSpecs = Boolean(oilEditor && (oilEditor.isVisible() || oilEditor.isDirty() || hasAnyOilSpecs(card.oilSpecs)));
      const payload = await read(`/api/nomenclature/products/${encodeURIComponent(productId)}`, page.controller.signal, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          article,
          brandId: selectedBrandId,
          categoryId: selectedCategoryId || null,
          applyNameToReplacements: Boolean(applyReplacementsInput?.checked),
          ...(extraChanged ? { printName, description, noFractionalQuantity, invalid: invalidFlag } : {}),
          ...(includeOilSpecs ? { oilSpecs: oilEditor.getValue() } : {}),
        }),
      });
      if (page.controller.signal.aborted) return false;

      // Sync card and initial snapshots
      card.name = payload.name;
      card.article = payload.article;
      card.brand = payload.brand;
      card.brandId = payload.brandId ?? null;
      card.category = payload.category;
      card.categoryId = payload.categoryId ?? null;
      if (payload.printName !== undefined) card.printName = payload.printName;
      if (payload.description !== undefined) card.description = payload.description;
      if (payload.noFractionalQuantity !== undefined) card.noFractionalQuantity = payload.noFractionalQuantity;
      if (payload.invalid !== undefined) card.invalid = payload.invalid;
      if (typeof payload.isOilCategory === "boolean") card.isOilCategory = payload.isOilCategory;
      if (payload.oilSpecs && typeof payload.oilSpecs === "object") card.oilSpecs = payload.oilSpecs;
      if (Array.isArray(payload.replacements)) {
        card.replacements = payload.replacements;
        replRows = [...payload.replacements];
        paintReplTable();
      }
      if (typeof payload.stock === "number" && payload.stockDetails) {
        card.stock = payload.stock;
        card.stockDetails = payload.stockDetails;
        paintStock(card.stock, card.stockDetails);
      }

      initial.name = card.name || "";
      initial.article = card.article || "";
      initial.brandId = card.brandId ?? null;
      initial.brand = card.brand || "";
      initial.categoryId = card.categoryId ?? null;
      initial.category = card.category || "";
      initial.printName = card.printName ?? card.name ?? "";
      initial.description = card.description ?? "";
      initial.noFractionalQuantity = Boolean(card.noFractionalQuantity);
      initial.invalid = Boolean(card.invalid);

      nameInput.value = initial.name;
      articleInput.value = initial.article;
      if (printNameInput) printNameInput.value = initial.printName;
      if (descriptionInput) descriptionInput.value = initial.description;
      if (noFracInput) noFracInput.checked = initial.noFractionalQuantity;
      if (invalidInput) invalidInput.checked = initial.invalid;
      if (applyReplacementsInput) applyReplacementsInput.checked = false;
      autoChangedCategoryId = null;
      autoChangedCategoryName = "";
      categoryHint.textContent = "";
      updateExtraSummary();

      page.dirtyList = true;
      page.pcHasUnsavedEdits = false;
      onTitleChange?.(card.name || "Карточка товара");
      syncDirtyState();

      if (closeAfter) {
        requestCloseDialog();
        return true;
      }
      const msg = payload.renamedReplacementsCount > 0
        ? `Изменения сохранены. Переименовано взаимозаменяемых товаров: ${payload.renamedReplacementsCount}.`
        : "Изменения сохранены в 1С.";
      showMainBanner(msg, "ok");
      return true;
    } catch (err) {
      if (!page.controller.signal.aborted) {
        showMainBanner(err?.name === "TimeoutError"
          ? "1С не ответила вовремя. Обновите карточку, чтобы проверить сохранение."
          : err instanceof Error ? err.message : "Не удалось сохранить товар.", "error");
      }
      return false;
    } finally {
      saving = false;
      if (saveBtn) saveBtn.disabled = false;
      if (saveAndCloseBtn) saveAndCloseBtn.disabled = false;
    }
  };

  const handleSave = async ({ closeAfter = false } = {}) => {
    if (!canEdit || saving) return;
    const name = nameInput.value.trim();
    const article = articleInput.value.trim();
    if (!name || name.length > 100) {
      showMainBanner("Укажите наименование товара длиной до 100 символов.", "error");
      nameInput.focus();
      return;
    }
    if (article.length > 50) {
      showMainBanner("Артикул должен содержать не более 50 символов.", "error");
      articleInput.focus();
      return;
    }
    if (brandInput.value.trim() && !selectedBrandId) {
      showMainBanner("Выберите бренд из списка или очистите поле бренда.", "error");
      brandInput.focus();
      return;
    }
    if (autoChangedCategoryId && selectedCategoryId === autoChangedCategoryId) {
      pendingCloseAfterSave = closeAfter;
      autoConfirmText.textContent = `Автоматически была изменена категория на «${autoChangedCategoryName}». Вы согласны с этим?`;
      autoConfirmBox.hidden = false;
      autoConfirmYes.focus();
      return;
    }
    await executeSave(closeAfter);
  };

  autoConfirmYes.addEventListener("click", () => {
    autoChangedCategoryId = null;
    autoChangedCategoryName = "";
    void executeSave(pendingCloseAfterSave);
  });
  autoConfirmNo.addEventListener("click", () => {
    autoConfirmBox.hidden = true;
    categorySelectCtrl?.trigger?.focus();
  });

  // Load categories and category rules lazily in background when editable
  if (canEdit && categorySelectCtrl) {
    void loadCategories(page.controller.signal).then((items) => {
      if (page.controller.signal.aborted) return;
      loadedCategories = items;
      const opts = [{ value: "", label: "Не указана" }, ...items.map((c) => ({ value: c.id, label: c.name }))];
      if (selectedCategoryId && !items.some((c) => c.id === selectedCategoryId) && card.category) {
        opts.push({ value: selectedCategoryId, label: card.category });
      }
      categorySelectCtrl.setOptions(opts, selectedCategoryId);
      syncOilVisibility();
    }).catch(() => { /* optional */ });
    void loadCategoryRules(page.controller.signal).then((rules) => {
      if (page.controller.signal.aborted) return;
      activeCategoryRules = rules;
    }).catch(() => { /* optional */ });
  }

  // Hook progressive details / sales / photo / incoming painting onto page
  let incomingUrl;
  const productUrl = new URL(page.url, location.origin);
  if (page.url.startsWith("/api/nomenclature/")) incomingUrl = "/api/nomenclature/incoming";
  else if (card.incomingProof) {
    productUrl.pathname = productUrl.pathname.replace(/\/products\/[^/]+$/, "/incoming");
    productUrl.searchParams.set("grant", card.incomingProof);
    incomingUrl = productUrl.pathname + productUrl.search;
  }
  const productRef = { id: productId, name: card.name };

  page.paintDetails = (details) => {
    incomingContent.replaceChildren();
    const incoming = Object.entries(details.incoming ?? {}).filter(([, val]) => val > 0);
    if (incoming.length) {
      const dl = node("dl", undefined, "dg-prod-kv-list");
      for (const [side, value] of incoming) {
        const row = node("div", undefined, "dg-prod-kv-row");
        const label = side === "original" ? "К поступлению · оригинал" : "К поступлению · замены";
        row.append(node("dt", label));
        const dd = node("dd");
        if (!incomingUrl) {
          dd.textContent = unitFmt(value);
        } else {
          const trig = node("button", unitFmt(value), "nomenclature-incoming-button");
          trig.type = "button";
          trig.dataset.incomingSide = side;
          trig.setAttribute("aria-haspopup", "dialog");
          trig.setAttribute("aria-controls", incomingPopover.id);
          trig.setAttribute("aria-expanded", "false");
          trig.addEventListener("click", (ev) =>
            incomingPopover.open(trig, productRef, ev, incomingUrl, (r) => r.id === productRef.id ? page.url : page.related(r)));
          dd.append(trig);
        }
        row.append(dd);
        dl.append(row);
      }
      incomingContent.append(dl);
    }

    salesContent.replaceChildren();
    if (details.monthlySales?.length) {
      const dl = node("dl", undefined, "dg-prod-kv-list dg-prod-months-list");
      for (const m of details.monthlySales) {
        const raw = monthFmt.format(new Date(`${m.month}-01T00:00:00Z`));
        const label = raw.charAt(0).toLocaleUpperCase("ru-RU") + raw.slice(1);
        const row = node("div", undefined, "dg-prod-kv-row");
        row.append(node("dt", `${label}:`), node("dd", unitFmt(m.quantity), "dg-prod-tabular"));
        dl.append(row);
      }
      if (details.average !== null && details.average !== undefined) {
        const avgRow = node("div", undefined, "dg-prod-kv-row dg-prod-kv-row--avg");
        avgRow.append(
          node("dt", "В среднем за месяц:"),
          node("dd", unitFmt(Math.sign(details.average) * Math.ceil(Math.abs(details.average))), "dg-prod-tabular"),
        );
        dl.append(avgRow);
      }
      salesContent.append(dl);
    } else if (details.monthlySales && !details.monthlySales.length) {
      salesContent.append(node("p", "Продаж и движений нет", "dg-prod-muted"));
    }

    if (details.image !== undefined) {
      paintPhoto(details.image);
    }
  };
  page.detailsStatus = salesContent;
  page.recommendationStatus = recommendationContent;
  page.paintRecommendation = (recAmount) => {
    recommendationContent.replaceChildren();
    if (recAmount > 0) {
      const pill = node("div", undefined, "dg-prod-rec-pill");
      pill.append(
        node("span", "Рекомендованная закупка:"),
        node("strong", unitFmt(recAmount), "dg-prod-tabular"),
      );
      recommendationContent.append(pill);
    }
  };
  page.paintDetails(card);
  page.paintRecommendation(card.recommendation);

  // ==========================================================================
  // TAB 2: ДОКУМЕНТЫ («Документы по номенклатуре»)
  // ==========================================================================
  const docsPane = node("div", undefined, "dg-prod-pane dg-prod-pane--docs");
  docsPane.hidden = true;

  let docsLoaded = Boolean(page.documentsCache);
  let docsLoading = false;
  let docsAllItems = page.documentsCache ? [...page.documentsCache.items] : [];
  let docsTruncated = Boolean(page.documentsCache?.truncated);
  let docsFiltered = [];
  let docsSelectedId = null;
  let docsSortKey = "date";
  let docsSortDir = "desc";
  let docsSearchText = "";
  let docsPeriodPreset = "all"; // default "За всё время" like 1C screenshot 3
  let docsDateFrom = "";
  let docsDateTo = "";
  let docsOrgFilter = "";
  let docsPartyFilter = "";
  const docsCheckedGroups = new Set(); // empty = all groups (exact 1C behavior)
  let docsCustomMetaNames = null; // Set<string> when custom "Состав документов" applied
  let docsColPrefs = loadColPrefs(DOCS_COL_PREFS, DOCS_COLS_DEF, []);
  let docsRowById = new Map();

  // --- Docs Top Group Checkboxes Bar (matching 1C Screenshot 3) ---
  const docsGroupsBar = node("div", undefined, "dg-prod-docs-groups");
  const groupCheckInputs = new Map();
  for (const g of DOC_GROUPS) {
    const lbl = node("label", undefined, "dg-prod-docs-group-check");
    const cb = node("input");
    cb.type = "checkbox";
    cb.dataset.docGroup = g.key;
    cb.addEventListener("change", () => {
      docsCustomMetaNames = null;
      syncDocTypesBtnState();
      if (cb.checked) docsCheckedGroups.add(g.key);
      else docsCheckedGroups.delete(g.key);
      renderDocsTable();
    });
    groupCheckInputs.set(g.key, cb);
    lbl.append(cb, node("span", g.label));
    docsGroupsBar.append(lbl);
  }

  const docTypesBtn = node("button", "Состав документов", "dg-btn dg-btn--outline dg-btn--sm dg-prod-doc-types-btn");
  docTypesBtn.type = "button";
  const syncDocTypesBtnState = () => {
    const active = docsCustomMetaNames !== null;
    docTypesBtn.classList.toggle("is-active", active);
    docTypesBtn.textContent = active ? `Состав документов (${docsCustomMetaNames.size})` : "Состав документов";
  };
  docTypesBtn.addEventListener("click", () => openDocTypesPopover());
  docsGroupsBar.append(docTypesBtn);

  const openDocTypesPopover = () => {
    const typesMap = new Map();
    for (const it of docsAllItems) {
      if (!typesMap.has(it.metaName)) typesMap.set(it.metaName, { name: it.documentType, count: 0 });
      typesMap.get(it.metaName).count += 1;
    }
    const dlg = node("dialog", undefined, "dg-confirm-dialog dg-prod-doctypes-dialog");
    const head = node("div", undefined, "dg-prod-lightbox__head");
    head.append(
      node("strong", "Состав видов документов", "dg-prod-lightbox__title"),
      createFormCloseButton({ title: "Закрыть", ariaLabel: "Закрыть", onClick: () => dlg.close() }),
    );
    const listWrap = node("div", undefined, "dg-prod-doctypes-list");
    const entries = [...typesMap.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name, "ru"));
    const selectedSet = new Set(docsCustomMetaNames ? [...docsCustomMetaNames] : entries.map(([k]) => k));
    if (!entries.length) {
      listWrap.append(node("p", "Документов по номенклатуре нет.", "dg-prod-muted"));
    } else {
      for (const [metaName, info] of entries) {
        const lbl = node("label", undefined, "dg-prod-check-row");
        const cb = node("input");
        cb.type = "checkbox";
        cb.checked = selectedSet.has(metaName);
        cb.addEventListener("change", () => {
          if (cb.checked) selectedSet.add(metaName);
          else selectedSet.delete(metaName);
        });
        lbl.append(cb, node("span", `${info.name} (${info.count})`));
        listWrap.append(lbl);
      }
    }
    const foot = node("div", undefined, "dg-prod-price-dialog__foot");
    const resetBtn = node("button", "Все виды", "dg-btn dg-btn--outline");
    resetBtn.type = "button";
    resetBtn.onclick = () => {
      docsCustomMetaNames = null;
      syncDocTypesBtnState();
      renderDocsTable();
      dlg.close();
    };
    const applyBtn = node("button", "Применить", "dg-btn dg-btn--primary");
    applyBtn.type = "button";
    applyBtn.onclick = () => {
      if (selectedSet.size === entries.length || selectedSet.size === 0) {
        docsCustomMetaNames = null;
      } else {
        docsCustomMetaNames = new Set(selectedSet);
        docsCheckedGroups.clear();
        for (const cb of groupCheckInputs.values()) cb.checked = false;
      }
      syncDocTypesBtnState();
      renderDocsTable();
      dlg.close();
    };
    foot.append(resetBtn, applyBtn);
    dlg.append(head, listWrap, foot);
    dlg.addEventListener("close", () => dlg.remove(), { once: true });
    document.body.append(dlg);
    dlg.showModal();
  };

  // --- Docs Command Toolbar ---
  const docsToolbar = node("header", undefined, "dg-toolbar dg-prod-docs-toolbar");
  const docsToolLeft = node("div", undefined, "dg-toolbar__left");
  const docsToolRight = node("div", undefined, "dg-toolbar__right");

  const openDocBtn = node("button", undefined, "dg-btn dg-btn--primary");
  openDocBtn.type = "button";
  openDocBtn.disabled = true;
  openDocBtn.append(svgIcon(ICONS.openDoc, "dg-btn__icon"), node("span", "Открыть"));
  openDocBtn.addEventListener("click", () => {
    const row = docsFiltered.find((r) => r.id === docsSelectedId);
    if (row) void openDocumentRow(row);
  });

  const relDocsBtn = node("button", undefined, "dg-btn dg-btn--outline");
  relDocsBtn.type = "button";
  relDocsBtn.disabled = true;
  relDocsBtn.append(svgIcon(ICONS.tree, "dg-btn__icon"), node("span", "Связанные документы"));
  relDocsBtn.addEventListener("click", () => {
    const row = docsFiltered.find((r) => r.id === docsSelectedId);
    if (row) void openRelatedForRow(row);
  });

  docsToolLeft.append(openDocBtn, relDocsBtn);

  const docsSearchCtrl = createToolbarSearch({
    id: "dg-prod-docs-search",
    placeholder: "Поиск (Ctrl+F)…",
    ariaLabel: "Поиск по документам номенклатуры",
    onInput: (val) => { docsSearchText = val.trim().toLowerCase(); renderDocsTable(); },
    onClear: () => { docsSearchText = ""; renderDocsTable(); },
  });

  const docsMoreMenu = createMoreMenuButton({
    id: "dg-prod-docs-more",
    onRefresh: () => void loadDocumentsTab(true),
    items: () => [
      {
        label: "Изменить форму",
        icon: ICONS.columns,
        onClick: () => openColumnOrderDialog({
          title: "Настройка колонок — Документы",
          items: docsColPrefs.order.map((k) => {
            const def = DOCS_COLS_DEF.find((c) => c.key === k);
            return { id: k, name: def?.label || k, locked: Boolean(def?.locked) };
          }),
          defaultItems: DOCS_COLS_DEF.map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) })),
          hiddenIds: docsColPrefs.hidden,
          onApply: ({ order, hidden }) => {
            docsColPrefs = { order, hidden };
            saveColPrefs(DOCS_COL_PREFS, docsColPrefs);
            rebuildDocsGrid();
            renderDocsTable();
          },
        }),
      },
    ],
  });
  docsToolRight.append(docsSearchCtrl.el, docsMoreMenu);
  docsToolbar.append(docsToolLeft, docsToolRight);

  const docsBanner = node("div", "", "dg-banner dg-prod-banner");
  docsBanner.setAttribute("role", "status");
  const showDocsBanner = (msg, tone = "info") => {
    docsBanner.textContent = msg || "";
    docsBanner.dataset.tone = msg ? tone : "";
  };

  // --- Docs Body: Main Table + Right Collapsible Filter Rail ---
  const docsBody = node("div", undefined, "dg-body dg-prod-docs-body");
  const docsMain = node("div", undefined, "dg-main");
  const docsScroll = node("div", undefined, "dg-scroll dg-prod-docs-scroll");
  docsMain.append(docsScroll);

  const filterRail = createCollapsibleFilterRail({
    storageKey: DOCS_RAIL_KEY,
    defaultWidth: 250,
    minWidth: 190,
    maxWidth: 360,
    defaultOpen: true,
    ariaLabel: "Фильтры документов",
  });
  registerCleanup(() => filterRail.destroy?.());

  // Build Filter Rail contents (Period, Organization, Counterparty — matching Screenshot 3)
  const railContent = node("div", undefined, "dg-prod-rail-content");

  const periodSection = node("div", undefined, "dg-filter-group");
  periodSection.append(node("div", "Период", "dg-filter-group__label"));
  const presetsWrap = node("div", undefined, "dg-presets");
  const presetDefs = [
    { key: "all", label: "Всё" },
    { key: "7d", label: "7 дн." },
    { key: "30d", label: "30 дн." },
    { key: "month", label: "Месяц" },
    { key: "year", label: "Год" },
  ];
  const presetBtns = new Map();
  const applyPreset = (key) => {
    docsPeriodPreset = key;
    if (key === "all") { docsDateFrom = ""; docsDateTo = ""; }
    else if (key === "7d") { docsDateFrom = localDay(-6); docsDateTo = localDay(0); }
    else if (key === "30d") { docsDateFrom = localDay(-29); docsDateTo = localDay(0); }
    else if (key === "month") { docsDateFrom = monthStartDay(); docsDateTo = localDay(0); }
    else if (key === "year") { docsDateFrom = `${localDay(0).slice(0, 4)}-01-01`; docsDateTo = localDay(0); }
    railDateFrom.value = docsDateFrom;
    railDateTo.value = docsDateTo;
    syncPresetBtns();
    renderDocsTable();
  };
  const syncPresetBtns = () => {
    for (const [k, btn] of presetBtns) {
      btn.classList.toggle("is-active", k === docsPeriodPreset);
      btn.setAttribute("aria-pressed", String(k === docsPeriodPreset));
    }
  };
  for (const p of presetDefs) {
    const btn = node("button", p.label, "dg-preset");
    btn.type = "button";
    btn.addEventListener("click", () => applyPreset(p.key));
    presetBtns.set(p.key, btn);
    presetsWrap.append(btn);
  }
  const datesRow = node("div", undefined, "dg-prod-rail-dates");
  const railDateFrom = node("input", undefined, "dg-input");
  railDateFrom.type = "date";
  railDateFrom.setAttribute("aria-label", "Дата с");
  const railDateTo = node("input", undefined, "dg-input");
  railDateTo.type = "date";
  railDateTo.setAttribute("aria-label", "Дата по");
  const onManualDateChange = () => {
    docsPeriodPreset = "";
    docsDateFrom = railDateFrom.value;
    docsDateTo = railDateTo.value;
    syncPresetBtns();
    renderDocsTable();
  };
  railDateFrom.addEventListener("change", onManualDateChange);
  railDateTo.addEventListener("change", onManualDateChange);
  datesRow.append(railDateFrom, railDateTo);
  periodSection.append(presetsWrap, datesRow);
  syncPresetBtns();

  const orgSection = node("div", undefined, "dg-filter-group");
  orgSection.append(node("div", "Организация", "dg-filter-group__label"));
  const orgSelect = createUiKitSelect({
    ariaLabel: "Организация",
    options: [{ value: "", label: "Все организации" }],
    value: "",
    onChange: (val) => { docsOrgFilter = val; renderDocsTable(); },
  });
  registerCleanup(() => orgSelect.destroy?.());
  orgSection.append(orgSelect.el);

  const partySection = node("div", undefined, "dg-filter-group");
  partySection.append(node("div", "Контрагент", "dg-filter-group__label"));
  const partySelect = createUiKitSelect({
    ariaLabel: "Контрагент",
    options: [{ value: "", label: "Все контрагенты" }],
    value: "",
    onChange: (val) => { docsPartyFilter = val; renderDocsTable(); },
  });
  registerCleanup(() => partySelect.destroy?.());
  partySection.append(partySelect.el);

  const resetRailBtn = node("button", "Сбросить фильтры", "dg-btn dg-btn--outline dg-prod-rail-reset");
  resetRailBtn.type = "button";
  resetRailBtn.addEventListener("click", () => {
    docsPeriodPreset = "all";
    docsDateFrom = "";
    docsDateTo = "";
    railDateFrom.value = "";
    railDateTo.value = "";
    docsOrgFilter = "";
    docsPartyFilter = "";
    orgSelect.setValue("");
    partySelect.setValue("");
    docsCheckedGroups.clear();
    docsCustomMetaNames = null;
    for (const cb of groupCheckInputs.values()) cb.checked = false;
    syncDocTypesBtnState();
    syncPresetBtns();
    renderDocsTable();
  });

  railContent.append(periodSection, orgSection, partySection, resetRailBtn);
  filterRail.rail.append(railContent);
  docsBody.append(docsMain, filterRail.el);

  // --- Docs Footer ---
  const docsFooter = node("footer", undefined, "dg-footer");
  const docsFooterLeft = node("div", undefined, "dg-footer__left");
  const docsCountText = node("span", "Всего: 0", "dg-footer__count");
  const docsSumText = node("span", "", "dg-footer__summary");
  docsFooterLeft.append(docsCountText, docsSumText);

  const docsFooterRight = node("div", undefined, "dg-footer__right");
  const moveDocSelection = (deltaOrEdge) => {
    if (!docsFiltered.length) return;
    const idx = docsFiltered.findIndex((r) => r.id === docsSelectedId);
    let nextIdx = idx;
    if (deltaOrEdge === "top") nextIdx = 0;
    else if (deltaOrEdge === "end") nextIdx = docsFiltered.length - 1;
    else if (idx < 0) nextIdx = deltaOrEdge > 0 ? 0 : docsFiltered.length - 1;
    else nextIdx = Math.max(0, Math.min(docsFiltered.length - 1, idx + deltaOrEdge));
    selectDocRow(docsFiltered[nextIdx].id, { scrollIntoView: true });
  };
  const docsNavCluster = createListNavCluster({
    onTop: () => moveDocSelection("top"),
    onUp: () => moveDocSelection(-1),
    onDown: () => moveDocSelection(1),
    onEnd: () => moveDocSelection("end"),
  });
  docsFooterRight.append(docsNavCluster.el);
  docsFooter.append(docsFooterLeft, docsFooterRight);

  docsPane.append(docsGroupsBar, docsToolbar, docsBanner, docsBody, docsFooter);

  // --- Docs Context Menu (ПКМ) ---
  const docsCtx = createContextMenu();
  registerCleanup(() => docsCtx.close());

  const openDocumentRow = async (row) => {
    if (!row) return;
    if (!row.openable) {
      showDocsBanner(`Документ «${row.documentType} № ${row.number || "—"}» пока открывается только в 1С.`, "info");
      return;
    }
    showDocsBanner("", "info");
    if (row.docKind === "receipt") {
      const m = await import("./documents.js");
      m.openReceiptDocument?.(row.id);
    } else if (row.docKind === "priceSetting") {
      const m = await import("./documents.js");
      m.openPriceSettingDocument?.(row.id);
    } else if (row.docKind === "supplierOrder") {
      window.dispatchEvent(new CustomEvent("aggregator-open-supplier-order", { detail: { id: row.id } }));
    } else if (row.docKind === "workOrder") {
      window.__aggregatorRepairsBridge?.openWorkOrder({
        documentId: row.id,
        number: row.number,
        date: row.date,
        vehicleName: row.counterparty,
      });
    } else if (row.docKind === "customerOrder") {
      window.__aggregatorRepairsBridge?.openCustomerOrder({
        documentId: row.id,
        number: row.number,
        date: row.date,
        customerName: row.counterparty,
      });
    } else if (row.docKind === "inventory") {
      const m = await import("./inventory-ui.js?v=inv-8");
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "inventory" } }));
      m.openInventoryDocument?.(row.id);
    }
  };

  const openRelatedForRow = async (row) => {
    if (!row) return;
    const m = await import("./documents.js");
    m.openRelatedDocsForDocument?.(row.id, `${row.documentType} № ${row.number || "—"} от ${formatShortDate(row.date)}`);
  };

  // --- Docs Grid ---
  let docsGrid = null;
  let visibleDocsCols = [];
  const computeVisibleDocsCols = () => {
    const hiddenSet = new Set(docsColPrefs.hidden);
    const hasComments = docsAllItems.some((it) => it.comment && it.comment.trim());
    return docsColPrefs.order
      .map((k) => DOCS_COLS_DEF.find((c) => c.key === k))
      .filter((col) => {
        if (!col) return false;
        if (hiddenSet.has(col.key) && !col.locked) return false;
        if (col.key === "comment" && !hasComments && !docsColPrefs.hidden.includes("comment")) return false;
        return true;
      });
  };

  const rebuildDocsGrid = () => {
    visibleDocsCols = computeVisibleDocsCols();
    docsGrid = createDataGridTable("product-documents", visibleDocsCols, "dg-table--ledger", {
      sortKey: docsSortKey,
      sortDir: docsSortDir,
      onSort: (key, dir) => {
        docsSortKey = key;
        docsSortDir = dir;
        renderDocsTable();
      },
    });
    docsGrid.tbody.addEventListener("click", (ev) => {
      const tr = ev.target.closest("tr[data-doc-id]");
      if (!tr) return;
      selectDocRow(tr.dataset.docId);
    });
    docsGrid.tbody.addEventListener("dblclick", (ev) => {
      const tr = ev.target.closest("tr[data-doc-id]");
      if (!tr) return;
      const row = docsFiltered.find((r) => r.id === tr.dataset.docId);
      if (row) void openDocumentRow(row);
    });
    docsGrid.tbody.addEventListener("contextmenu", (ev) => {
      const tr = ev.target.closest("tr[data-doc-id]");
      if (!tr) return;
      ev.preventDefault();
      selectDocRow(tr.dataset.docId);
      const row = docsFiltered.find((r) => r.id === tr.dataset.docId);
      if (!row) return;
      docsCtx.open(ev, [
        {
          label: row.openable ? "Открыть документ" : "Открыть (только в 1С)",
          icon: ICONS.openDoc,
          disabled: !row.openable,
          onClick: () => void openDocumentRow(row),
        },
        {
          label: "Связанные документы",
          icon: ICONS.tree,
          onClick: () => void openRelatedForRow(row),
        },
        { divider: true },
        {
          label: "Скопировать номер",
          icon: ICONS.copy,
          disabled: !row.number,
          onClick: () => void copyText(row.number),
        },
      ]);
    });
    docsScroll.replaceChildren(docsGrid.tableEl);
  };

  const selectDocRow = (id, { scrollIntoView = false } = {}) => {
    docsSelectedId = id;
    for (const [rowId, tr] of docsRowById) {
      tr.classList.toggle("is-selected", rowId === id);
    }
    const row = docsFiltered.find((r) => r.id === id);
    openDocBtn.disabled = !row || !row.openable;
    relDocsBtn.disabled = !row;
    if (scrollIntoView && id) {
      docsRowById.get(id)?.scrollIntoView({ block: "nearest" });
    }
  };

  const syncDocsFilterOptions = () => {
    const orgs = [...new Set(docsAllItems.map((it) => it.organization).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru"));
    const parties = [...new Set(docsAllItems.map((it) => it.counterparty).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru"));
    orgSelect.setOptions([{ value: "", label: "Все организации" }, ...orgs.map((o) => ({ value: o, label: o }))], docsOrgFilter);
    partySelect.setOptions([{ value: "", label: "Все контрагенты" }, ...parties.map((p) => ({ value: p, label: p }))], docsPartyFilter);
  };

  const countActiveRailFilters = () => {
    let n = 0;
    if (docsDateFrom || docsDateTo) n += 1;
    if (docsOrgFilter) n += 1;
    if (docsPartyFilter) n += 1;
    return n;
  };

  const renderDocsTable = () => {
    if (!docsGrid) rebuildDocsGrid();
    filterRail.setActiveCount?.(countActiveRailFilters());

    const todayIso = localDay(0);
    let list = docsAllItems.filter((it) => {
      if (docsCustomMetaNames) {
        if (!docsCustomMetaNames.has(it.metaName)) return false;
      } else if (docsCheckedGroups.size > 0 && !docsCheckedGroups.has(it.group)) {
        return false;
      }
      const day = it.date ? it.date.slice(0, 10) : "";
      if (docsDateFrom && day && day < docsDateFrom) return false;
      if (docsDateTo && day && day > docsDateTo) return false;
      if (docsOrgFilter && it.organization !== docsOrgFilter) return false;
      if (docsPartyFilter && it.counterparty !== docsPartyFilter) return false;
      if (docsSearchText) {
        const hay = `${it.number} ${formatShortDate(it.date)} ${it.documentType} ${it.operation} ${it.counterparty} ${it.organization} ${it.comment} ${it.amount ?? ""}`.toLowerCase();
        if (!hay.includes(docsSearchText)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let va = a[docsSortKey];
      let vb = b[docsSortKey];
      if (docsSortKey === "status") {
        va = a.deletionMark ? -1 : a.posted ? 1 : 0;
        vb = b.deletionMark ? -1 : b.posted ? 1 : 0;
      }
      const cmp = compareGridValues(va, vb, docsSortDir);
      if (cmp !== 0) return cmp;
      return compareGridValues(a.date, b.date, "desc");
    });

    docsFiltered = list;
    docsRowById = new Map();

    const frag = document.createDocumentFragment();
    if (docsLoading && !docsAllItems.length) {
      const tr = node("tr");
      const td = node("td", "Загружаются документы по номенклатуре из 1С…", "dg-prod-muted dg-prod-docs-empty");
      td.colSpan = visibleDocsCols.length;
      tr.append(td);
      frag.append(tr);
    } else if (!list.length) {
      const tr = node("tr");
      const td = node("td", docsAllItems.length ? "По заданным фильтрам документы не найдены." : "По этой номенклатуре документов в 1С нет.", "dg-prod-muted dg-prod-docs-empty");
      td.colSpan = visibleDocsCols.length;
      tr.append(td);
      frag.append(tr);
    } else {
      for (const row of list) {
        const tr = node("tr");
        tr.dataset.docId = row.id;
        if (row.deletionMark) tr.classList.add("is-deleted");
        else if (!row.posted) tr.classList.add("is-draft");
        if (row.id === docsSelectedId) tr.classList.add("is-selected");
        if (row.openable) tr.classList.add("is-openable");

        for (const col of visibleDocsCols) {
          const td = node("td");
          if (col.key === "status") {
            td.className = "dg-align-center dg-prod-status-cell";
            td.append(postedStatusIcon(row.posted, row.deletionMark));
          } else if (col.key === "number") {
            td.className = "dg-prod-tabular";
            td.textContent = row.number || "—";
          } else if (col.key === "date") {
            td.className = "dg-prod-tabular";
            td.textContent = formatLedgerDate(row.date, todayIso);
            td.title = formatDateTimeTitle(row.date);
          } else if (col.key === "documentType") {
            td.textContent = row.documentType || "—";
            if (row.openable) {
              td.className = "dg-prod-doc-type-openable";
              td.title = "Двойной клик или Enter — открыть документ";
            }
          } else if (col.key === "quantity") {
            td.className = "dg-align-right dg-prod-tabular";
            td.textContent = row.quantity != null ? qtyFmt.format(row.quantity) : "—";
          } else if (col.key === "amount") {
            td.className = "dg-align-right dg-prod-tabular";
            td.textContent = row.amount != null ? money.format(row.amount) : "—";
          } else if (col.key === "operation") {
            td.textContent = row.operation || "—";
          } else if (col.key === "counterparty") {
            td.textContent = row.counterparty || "—";
          } else if (col.key === "organization") {
            td.textContent = row.organization || "—";
          } else if (col.key === "comment") {
            td.textContent = row.comment || "";
          }
          tr.append(td);
        }
        docsRowById.set(row.id, tr);
        frag.append(tr);
      }
    }
    docsGrid.tbody.replaceChildren(frag);

    // Update selection validity & footer totals
    if (docsSelectedId && !docsRowById.has(docsSelectedId)) {
      docsSelectedId = null;
    }
    selectDocRow(docsSelectedId);

    const shown = list.length;
    const total = docsAllItems.length;
    docsCountText.textContent = shown === total
      ? `Всего: ${total}${docsTruncated ? "+" : ""}`
      : `Показано: ${shown} из ${total}${docsTruncated ? "+" : ""}`;
    let sumQty = 0;
    let hasQty = false;
    let sumAmt = 0;
    let hasAmt = false;
    for (const r of list) {
      if (r.quantity != null) { sumQty += r.quantity; hasQty = true; }
      if (r.amount != null) { sumAmt += r.amount; hasAmt = true; }
    }
    const parts = [];
    if (hasQty) parts.push(`Кол-во: ${unitFmt(sumQty)}`);
    if (hasAmt) parts.push(`Сумма: ${money.format(sumAmt)}`);
    docsSumText.textContent = parts.join(" · ");
  };

  let docsAbort = null;
  const loadDocumentsTab = async (force = false) => {
    if (!canShowDocumentsTab) return;
    if (docsLoaded && !force) {
      syncDocsFilterOptions();
      rebuildDocsGrid();
      renderDocsTable();
      return;
    }
    docsAbort?.abort();
    const ctrl = new AbortController();
    docsAbort = ctrl;
    docsLoading = true;
    showDocsBanner("Загружаются документы по номенклатуре из 1С…", "loading");
    rebuildDocsGrid();
    renderDocsTable();
    try {
      const data = await read(`/api/nomenclature/products/${encodeURIComponent(productId)}/documents`,
        AbortSignal.any([page.controller.signal, ctrl.signal]));
      if (ctrl.signal.aborted) return;
      docsAllItems = Array.isArray(data?.items) ? data.items : [];
      docsTruncated = Boolean(data?.truncated);
      docsLoaded = true;
      page.documentsCache = { items: docsAllItems, truncated: docsTruncated };
      const docsTabEntry = topTabs.tabs.get("documents");
      docsTabEntry?.setLabel(`Документы (${docsAllItems.length}${docsTruncated ? "+" : ""})`);
      showDocsBanner(docsTruncated ? "Показаны 1 000 последних документов по номенклатуре." : "", "info");
      syncDocsFilterOptions();
      rebuildDocsGrid();
      renderDocsTable();
    } catch (err) {
      if (ctrl.signal.aborted) return;
      showDocsBanner(err instanceof Error ? err.message : "Не удалось загрузить документы по номенклатуре.", "error");
    } finally {
      docsLoading = false;
      if (!ctrl.signal.aborted) renderDocsTable();
    }
  };
  registerCleanup(() => docsAbort?.abort());

  // Keyboard nav on Documents tab (attachPcListKeyboardNav)
  const detachDocsKeyNav = attachPcListKeyboardNav({
    allowInsideDialog: true,
    isActive: () => dialog.open && shell.isConnected && activeTab === "documents" && !docsPane.hidden && !docsCtx.isOpen(),
    moveSelection: (dir) => {
      if (dir === "top" || dir === "end") moveDocSelection(dir);
      else if (dir === "up") moveDocSelection(-1);
      else if (dir === "down") moveDocSelection(1);
    },
    openSelected: () => {
      const row = docsFiltered.find((r) => r.id === docsSelectedId);
      if (row) void openDocumentRow(row);
    },
    openOnF2: true,
  });
  registerCleanup(() => detachDocsKeyNav?.destroy?.());

  // Ctrl+F shortcut inside Documents tab -> focus search
  const onDocsCtrlF = (ev) => {
    if (!dialog.open || !shell.isConnected || activeTab !== "documents" || docsPane.hidden) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "f") {
      ev.preventDefault();
      docsSearchCtrl.input?.focus();
      docsSearchCtrl.input?.select();
    }
  };
  document.addEventListener("keydown", onDocsCtrlF);
  registerCleanup(() => document.removeEventListener("keydown", onDocsCtrlF));

  // ==========================================================================
  // Tab Switching & Close Guard
  // ==========================================================================
  function switchTab(nextTab) {
    if (nextTab === "documents" && !canShowDocumentsTab) return;
    activeTab = nextTab;
    page.pcActiveTab = nextTab;
    for (const [id, entry] of topTabs.tabs) {
      entry.setActive(id === nextTab);
    }
    mainPane.hidden = nextTab !== "main";
    docsPane.hidden = nextTab !== "documents";
    if (nextTab === "documents") {
      void loadDocumentsTab(false);
    }
  }

  async function handleRequestClose() {
    if (isFormDirty()) {
      const ok = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: "В карточке номенклатуры есть несохранённые правки. Закрыть без сохранения?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Остаться",
        danger: true,
      });
      if (!ok) return;
    }
    page.pcHasUnsavedEdits = false;
    requestCloseDialog();
  }

  // Sync draft badge dot on "Операции ▾" button
  const syncOpsDraftIndicator = () => {
    if (!opsMenuBtn) return;
    const anySubDraft = Boolean(
      (page.drafts?.receipt && !page.drafts.receipt.completed)
      || (page.drafts?.writeOff && !page.drafts.writeOff.completed)
      || (page.drafts?.serviceExpense && !page.drafts.serviceExpense.completed)
      || (page.drafts?.split && !page.drafts.split.completed)
      || (page.drafts?.merge && !page.drafts.merge.completed),
    );
    opsMenuBtn.classList.toggle("has-draft", anySubDraft);
  };
  syncOpsDraftIndicator();

  const onExternalOrderOrStockChange = (event) => {
    const detail = event?.detail || {};
    page.dirtyList = true;
    docsLoaded = false;
    page.documentsCache = null;
    if (!shell.isConnected || shell.closest("[hidden]")) return;
    if (activeTab === "documents") void loadDocuments(true);
    if (detail.source === "product-card-add-order" && detail.productId === productId) return;
    if (card.progressiveDetails) loadProgressiveDetails(page);
    else void loadDetails(page);
  };
  window.addEventListener("aggregator-supplier-orders-changed", onExternalOrderOrStockChange);
  window.addEventListener("aggregator-nomenclature-stock-changed", onExternalOrderOrStockChange);
  cleanups.push(() => {
    window.removeEventListener("aggregator-supplier-orders-changed", onExternalOrderOrStockChange);
    window.removeEventListener("aggregator-nomenclature-stock-changed", onExternalOrderOrStockChange);
  });

  shell.append(tabsBar, mainPane, docsPane);
  if (activeTab === "documents") {
    switchTab("documents");
  }

  return {
    element: shell,
    syncOpsDraftIndicator,
    syncCartBadge: () => onCartBadgeMount?.(cartBadgeHost),
    isDirty: isFormDirty,
    destroy: () => {
      for (const fn of cleanups) {
        try { fn(); } catch { /* ignore */ }
      }
      cleanups.length = 0;
    },
  };
}
