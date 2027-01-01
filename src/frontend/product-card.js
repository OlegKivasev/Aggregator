import { openSearchStream } from "./search-stream.js";
import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { cancelBarcodeScanner, openBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-1";
import {
  createBrandEditorForm,
  createInlineBrandCreator,
  createInlineBrandEditor,
  replaceBrandSuffix,
} from "./brand-creator.js?v=brand-edit-1";
import { matchCategoryByName, renderCategoryRulesEditor } from "./category-rules.js?v=auto-cat-1";
import { renderProductSplitView } from "./product-split-ui.js?v=split-5";
import { renderProductMergeView } from "./product-merge-ui.js?v=split-5";
import { renderProductReceiptView } from "./product-receipt-ui.js?v=receipt-2";
import { renderProductWriteOffView } from "./product-writeoff-ui.js?v=writeoff-orders-2";
import { renderProductServiceExpenseView } from "./product-service-expense-ui.js";
import { openAddToSupplierOrderDialog } from "./nomenclature-add-order-dialog.js?v=split-6";
import { googleImageSearchUrl } from "./product-row-actions.js";
import { canUseMiniPricing, createMiniPricingPanel } from "./mini-pricing.js";
import { canCheckStockAnalogs, openStockAnalogsDialog } from "./nomenclature-stock-analogs-dialog.js?v=stock-analogs-2";
import { removeDockedCard, upsertDockedCard } from "./nomenclature-card-dock.js?v=dw-1";
import { createOilSpecsEditor, hasAnyOilSpecs, isOilCategoryName, renderOilSpecsSection } from "./oil-specs.js?v=oil-5";
import { openBatteriesForProduct } from "./batteries-ui.js?v=bat-3";
import { getCartStatusForNomenclature } from "./cart-ui.js?v=partial-import-1";
import { copyText, dgConfirmDialog, showDocLoadingOverlay } from "./onec-ui-kit.js?v=dg-kit-33";
import {
  createMobileDisclosure,
  createMobilePickerCreateAction,
  createMobileSearchableCombobox,
} from "./mobile-ui-kit.js?v=mt-2";
import {
  canConfigureGlobalClientPrice,
  findPurchasePriceRow,
  formatMoneyValue,
  getCachedProductCardPricePref,
  loadProductCardPricePref,
  lookupProductByBarcode,
  renderCardStockBody,
  renderSalesHistoryViz,
  resolveCardPrices,
  saveProductCardPricePref,
} from "./product-card-shared.js?v=pcard-redesign-4";
import { renderProductCardPc } from "./product-card-pc-ui.js?v=pc-card-10";
import { openReplacementPickerDialog } from "./nomenclature-replacement-picker-dialog.js?v=repl-picker-2";

let cachedCategories = null;
let cachedCategoryRules = null;

const compactBrandKey = (value) => String(value ?? "")
  .toUpperCase()
  .replace(/Ё/g, "Е")
  .replace(/[^0-9A-ZА-Я]/g, "");

const hasNomenclatureAccess = () => {
  const auth = window.aggregatorAuthState;
  if (!auth?.enabled || !auth.user) return true;
  return auth.user.isAdmin === true || (Array.isArray(auth.user.permissions) && auth.user.permissions.includes("nomenclature"));
};

function formatNameWithBrand(rawName, nextBrand, previousBrand = "", maxLength = 100) {
  const brand = String(nextBrand ?? "").trim();
  const prev = String(previousBrand ?? "").trim();
  if (!brand && !prev) return rawName;
  const original = String(rawName ?? "");
  let base = original;
  const currentKey = compactBrandKey(brand);
  const previousKey = compactBrandKey(prev);
  let divider = base.lastIndexOf("|");
  while (divider >= 0) {
    const tail = base.slice(divider + 1).trim();
    const tailKey = compactBrandKey(tail);
    if (tail && (!tailKey || (tailKey !== currentKey && tailKey !== previousKey))) break;
    base = base.slice(0, divider).trimEnd();
    divider = base.lastIndexOf("|");
  }
  if (!brand || !base.trim()) return base;
  const suffix = ` | ${brand}`;
  if (maxLength > 0) {
    const maxBase = maxLength - suffix.length;
    if (maxBase < 1) return original;
    base = base.slice(0, maxBase);
  }
  return `${base.trim()}${suffix}`;
}

const quantity = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const month = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" });
const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" });
const currencies = new Map();
export const catalogueUrl = (product) => product.id ? `/api/nomenclature/products/${encodeURIComponent(product.id)}` : null;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, action, className = "product-card-action") {
  const node = element("button", text, className);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function iconSvg(paths) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function iconButton(text, paths, action, className = "product-card-action") {
  const node = element("button", undefined, className);
  node.type = "button";
  node.append(iconSvg(paths), element("span", text));
  node.addEventListener("click", action);
  return node;
}

const ICONS = {
  edit: ["M11.6 2.6a1.7 1.7 0 0 1 2.4 2.4L6.4 12.6l-3.1.7.7-3.1 7.6-7.6Z", "M10.2 4 12.6 6.4"],
  receipt: ["M2.5 5.2 8 2.4l5.5 2.8v5.6L8 13.6l-5.5-2.8V5.2Z", "M8 7.2v3.6", "M6.2 9h3.6"],
  writeOff: ["M2.5 5.2 8 2.4l5.5 2.8v5.6L8 13.6l-5.5-2.8V5.2Z", "M5.8 9h4.4"],
  serviceExpense: ["M3 8h9", "M9 4.5 12.5 8 9 11.5", "M3 4v8"],
  addOrder: ["M3 3h2l1.2 6.5h6.6L14 5H5.5", "M7 13a.8.8 0 1 0 0-1.6.8.8 0 0 0 0 1.6Z", "M12 13a.8.8 0 1 0 0-1.6.8.8 0 0 0 0 1.6Z"],
  pricing: ["M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10Z", "m13.5 13.5-3-3"],
  analogs: ["M3 5.5h7.5", "M8 3 10.5 5.5 8 8", "M13 10.5H5.5", "M8 8 5.5 10.5 8 13"],
  photo: ["M2.5 5.5h2l1-1.8h5l1 1.8h2a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z", "M8 11.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"],
  split: ["M2.5 8h4l4.5-4.5", "M11 3.5H8.5", "M11 3.5V6", "M6.5 8l4.5 4.5", "M11 12.5H8.5", "M11 12.5V10"],
  merge: ["M2.5 4 6.5 8h7", "M2.5 12 6.5 8", "M10.8 5.3 13.5 8l-2.7 2.7"],
  back: ["M9.8 3.5 5.3 8l4.5 4.5"],
  minimize: ["M3 11.5h10"],
  scanner: ["M2.5 3.5v9", "M5.5 3.5v9", "M8 3.5v9", "M11 3.5v9", "M13.5 3.5v9"],
  battery: ["M2 5.2h10.8a1 1 0 0 1 1 1v3.6a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V6.2a1 1 0 0 1 1-1Z", "M14.5 7v2", "M4.8 6.8v2.4M3.6 8h2.4", "M8.8 8h2.2"],
  documents: ["M4 2.5h5.5L13 6v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z", "M9.5 2.5V6H13", "M5.5 9h5", "M5.5 11.5h3.5"],
  refresh: ["M13 8a5 5 0 1 1-1.3-3.4", "M13 2.8v2.7h-2.7"],
  tree: ["M4 3v10", "M4 6.5h4.5", "M4 11h4.5", "M9 5h4v3H9Z", "M9 9.5h4v3H9Z"],
};

function facts(entries) {
  const list = element("dl", undefined, "product-card-facts");
  for (const [label, value] of entries) {
    const row = element("div");
    const detail = element("dd");
    detail.append(value || "—");
    row.append(element("dt", label), detail);
    list.append(row);
  }
  return list;
}

function section(title, ...content) {
  const node = element("section", undefined, "product-card-section");
  node.append(element("h3", title), ...content);
  return node;
}

function table(label, columns, rows) {
  if (!rows.length) return element("p", "Нет данных", "product-card-muted");
  const container = element("div", undefined, "product-card-table");
  container.tabIndex = 0;
  container.setAttribute("role", "region");
  container.setAttribute("aria-label", label);
  const node = element("table");
  const header = node.createTHead().insertRow();
  for (const [title] of columns) {
    const cell = element("th", title);
    cell.scope = "col";
    header.append(cell);
  }
  const body = node.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const [, read] of columns) line.insertCell().append(read(row) || "—");
  }
  container.append(node);
  return container;
}

const amount = (row) => {
  if (row.amount == null) return "—";
  if (!currencies.has(row.currency)) {
    currencies.set(row.currency, new Intl.NumberFormat("ru-RU", row.currency === "XXX"
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { style: "currency", currency: row.currency }));
  }
  return currencies.get(row.currency).format(row.amount);
};

const priceColumns = [["Вид цены", (row) => row.name], ["Цена", amount], ["Единица", (row) => row.unit]];
const historyColumns = [["Дата", (row) => date.format(new Date(row.date + "Z"))],
  ["Операция", (row) => row.operation], ["Документ", (row) => row.document], ["Количество", (row) => quantity.format(row.quantity)]];

function cardPriceSelection(card, url) {
  const priceId = (row) => row.typeId ?? row.name;
  const types = new Map((card.priceTypes ?? []).map(({ id, name }) => [id, name]));
  const primary = new Map();
  for (const row of card.prices) {
    const id = priceId(row);
    if (!types.has(id)) types.set(id, row.name);
    if (row.primary && !primary.has(id)) primary.set(id, row);
  }
  const defaults = [...new Set([...(card.defaultPriceTypes ?? []), ...primary.keys()])]
    .filter((id) => types.has(id)).slice(0, 3);
  const user = window.aggregatorAuthState?.user?.id ?? "local";
  const storageKey = `autoservice-aggregator.product-card-prices.${user}.default.v1`;
  let selected = defaults;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved) && saved.length === 3
      && saved.every((item) => item === null || typeof item?.id === "string" && typeof item.name === "string")) {
      selected = saved.map((item) => {
        if (!item) return "";
        if (types.has(item.id)) return item.id;
        const renamed = [...types].find(([, name]) => name === item.name);
        if (renamed) return renamed[0];
        // A version 11 worker only lists price types present on the open product.
        if (!card.priceTypes) { types.set(item.id, item.name); return item.id; }
        return "";
      });
    }
  } catch { /* Display the defaults if browser storage is unavailable. */ }
  return {
    types,
    get selected() { return selected; },
    rows: () => [...new Set(selected)].filter(Boolean).map((id) => primary.get(id) ?? { name: types.get(id) }),
    save(ids) {
      selected = ids;
      try { localStorage.setItem(storageKey, JSON.stringify(ids.map((id) => id ? { id, name: types.get(id) } : null))); }
      catch { /* Keep the current selection for this opened card. */ }
    },
  };
}

async function read(url, signal, options = {}) {
  const response = await fetch(url, {
    cache: "no-store",
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(value?.message || "Не удалось выполнить запрос к 1С.");
    error.status = response.status;
    error.payload = value;
    throw error;
  }
  return value;
}

async function loadCategories(signal) {
  if (cachedCategories) return cachedCategories;
  const payload = await read("/api/nomenclature/categories", signal);
  const items = Array.isArray(payload?.items) ? payload.items : [];
  cachedCategories = items;
  return items;
}

async function loadCategoryRules(signal) {
  if (cachedCategoryRules) return cachedCategoryRules;
  const payload = await read("/api/nomenclature/category-rules", signal);
  const rules = Array.isArray(payload?.rules) ? payload.rules : [];
  cachedCategoryRules = rules;
  return rules;
}

let view;
function createView() {
  const dialog = element("dialog", undefined, "product-card");
  dialog.setAttribute("aria-labelledby", "product-card-title");
  const header = element("header", undefined, "product-card-header");
  const heading = element("h2");
  heading.id = "product-card-title";
  const headerControls = element("div", undefined, "product-card-header-controls");
  const cartStatusBadge = element("span", "", "product-card-cart-badge");
  cartStatusBadge.hidden = true;
  const headerUtility = element("div", undefined, "product-card-header-utility");
  headerUtility.hidden = true;
  const minimizeButton = element("button", undefined, "product-card-action product-card-minimize-trigger");
  minimizeButton.type = "button";
  minimizeButton.append(iconSvg(ICONS.minimize), element("span", "Свернуть", "product-card-minimize-label"));
  minimizeButton.setAttribute("aria-label", "Свернуть карточку");
  minimizeButton.title = "Свернуть карточку в панель номенклатуры (черновик сохранится)";
  minimizeButton.addEventListener("click", () => minimizeCurrent());
  const requestCloseCurrent = async () => {
    if (!dialog.open) return;
    if (current?.pcView?.requestClose && current.activeView === "main") {
      await current.pcView.requestClose();
      return;
    }
    if (current?.mobileHasUnsavedEdits) {
      const ok = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: "В карточке номенклатуры есть несохранённые правки. Закрыть без сохранения?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Остаться",
        danger: true,
      });
      if (!ok) return;
      current.mobileHasUnsavedEdits = false;
    }
    dialog.close();
  };
  const close = button("Закрыть", () => void requestCloseCurrent(), "product-card-action product-card-close-trigger");
  close.autofocus = true;
  dialog.addEventListener("cancel", (event) => {
    if (current?.pcView?.isDirty?.() || current?.mobileHasUnsavedEdits) {
      event.preventDefault();
      void requestCloseCurrent();
    }
  });
  headerControls.append(cartStatusBadge, headerUtility, minimizeButton, close);
  header.append(heading, headerControls);
  const content = element("div", undefined, "product-card-content");
  dialog.append(header, content);
  const incomingPopover = createIncomingPopover(dialog, "product-card-incoming", productCardButton);
  document.body.append(dialog);
  const suspendedPages = new Map();
  let current;
  let openingTrigger;
  let closingForMinimize = false;
  let closingForTabSwitch = false;
  let pendingListRefresh = false;

  const isDesktopTabMode = () => {
    if (!document.documentElement.classList.contains("desktop-workspace")) return false;
    if (!document.getElementById("dw-product-card-host")) return false;
    // If another blocking modal <dialog> (e.g. supplier order or classic modal work order) is open, open product card as a modal on top of it.
    if (document.querySelector("dialog[open]:not(.product-card):not(.repair-order--workspace-tab)")) return false;
    return true;
  };

  const getCardsSnapshot = () => {
    const cards = [];
    const seen = new Set();
    for (const [key, page] of suspendedPages) {
      seen.add(key);
      cards.push({
        key,
        title: page.cardData?.name || page.title || "Карточка товара",
        subtitle: page.cardData?.article || "",
        badge: computePageBadge(page),
        hasDraft: hasAnyDraft(page),
        isActive: false,
      });
    }
    if (current && !seen.has(current.url)) {
      cards.push({
        key: current.url,
        title: current.cardData?.name || current.title || "Карточка товара",
        subtitle: current.cardData?.article || "",
        badge: computePageBadge(current),
        hasDraft: hasAnyDraft(current),
        isActive: dialog.open && dialog.classList.contains("product-card--workspace-tab"),
      });
    }
    return {
      activeKey: (current && dialog.open && dialog.classList.contains("product-card--workspace-tab")) ? current.url : null,
      cards,
    };
  };

  const notifyCardsChange = () => {
    document.dispatchEvent(new CustomEvent("aggregator-product-card-change", { detail: getCardsSnapshot() }));
  };

  const mountDialogForCurrentMode = () => {
    const tabMode = isDesktopTabMode();
    const host = tabMode ? document.getElementById("dw-product-card-host") : document.body;
    const targetParent = host || document.body;
    if (dialog.open) {
      const currentlyTab = dialog.classList.contains("product-card--workspace-tab");
      if (currentlyTab !== tabMode) {
        closingForTabSwitch = true;
        dialog.close();
      }
    }
    if (dialog.parentElement !== targetParent) {
      targetParent.append(dialog);
    }
    dialog.classList.toggle("product-card--workspace-tab", tabMode);
    return tabMode;
  };

  const showDialogForCurrentMode = (trigger) => {
    const tabMode = mountDialogForCurrentMode();
    if (!dialog.open) {
      openingTrigger = trigger;
      if (tabMode) {
        dialog.show();
      } else {
        dialog.showModal();
      }
    }
    notifyCardsChange();
    return tabMode;
  };

  const hasAnyDraft = (page) => Boolean(page?.pcHasUnsavedEdits || page?.mobileHasUnsavedEdits || (page?.drafts && (page.drafts.split || page.drafts.merge || page.drafts.edit || page.drafts.receipt || page.drafts.writeOff || page.drafts.serviceExpense)));
  const computePageBadge = (page) => {
    if (!page) return null;
    if (page.activeView === "writeOff" || page.drafts?.writeOff) {
      return page.drafts?.writeOff?.completed
        ? { text: "Списание · готово", tone: "done" }
        : { text: "Списание", tone: "writeOff" };
    }
    if (page.activeView === "serviceExpense" || page.drafts?.serviceExpense) {
      return page.drafts?.serviceExpense?.completed
        ? { text: "Расходы сервиса · готово", tone: "done" }
        : { text: "Расходы сервиса", tone: "serviceExpense" };
    }
    if (page.activeView === "receipt" || page.drafts?.receipt) {
      return page.drafts?.receipt?.completed
        ? { text: "Оприходование · готово", tone: "done" }
        : { text: "Оприходование", tone: "receipt" };
    }
    if (page.activeView === "split" || page.drafts?.split) {
      return page.drafts?.split?.completed
        ? { text: "Разделение · готово", tone: "done" }
        : { text: "Разделение", tone: "split" };
    }
    if (page.activeView === "merge" || page.drafts?.merge) {
      return page.drafts?.merge?.completed
        ? { text: "Объединение · готово", tone: "done" }
        : { text: "Объединение", tone: "merge" };
    }
    if (page.activeView === "edit" || page.drafts?.edit) {
      return { text: "Редактирование", tone: "edit" };
    }
    return null;
  };
  const syncCartBadge = (page) => {
    const article = page?.cardData?.article || page?.initialArticle || "";
    const name = page?.cardData?.name || page?.title || "";
    const brand = page?.cardData?.brand || "";
    const { directQty, replacementQty, replacementMatches } = article || page?.cardData?.replacements?.length
      ? getCartStatusForNomenclature({
        article,
        name,
        brand,
        replacements: page?.cardData?.replacements,
        stockDetails: page?.cardData?.stockDetails,
      })
      : { directQty: 0, replacementQty: 0, replacementMatches: [] };
    const inCart = directQty > 0;
    const replacementInCart = !inCart && replacementQty > 0;
    const applyCartBadge = (el) => {
      if (!el) return;
      el.classList.toggle("product-card-cart-badge--replacement", replacementInCart);
      el.hidden = !inCart && !replacementInCart;
      if (inCart) {
        el.textContent = `В корзине: ${quantity.format(directQty)} шт.`;
        const extra = replacementQty > 0 ? ` • Замена в корзине: ${quantity.format(replacementQty)} шт.` : "";
        el.title = `Товар добавлен в корзину: ${quantity.format(directQty)} шт.${extra}`;
      } else if (replacementInCart) {
        el.textContent = `Замена в корзине: ${quantity.format(replacementQty)} шт.`;
        const details = replacementMatches
          .map((m) => `${m.name || m.article}${m.name && m.article ? ` (${m.article})` : ""} — ${quantity.format(m.quantity)} шт.`)
          .join("; ");
        el.title = details ? `В корзине взаимозаменяемый товар: ${details}` : `В корзине взаимозаменяемый товар: ${quantity.format(replacementQty)} шт.`;
      } else {
        el.textContent = "";
        el.title = "";
      }
    };
    applyCartBadge(cartStatusBadge);
    applyCartBadge(page?.pcCartBadgeEl);
  };
  document.addEventListener("aggregator-cart-changed", () => {
    if (current) syncCartBadge(current);
  });
  document.addEventListener("aggregator-nomenclature-updated", (event) => {
    const updated = event?.detail;
    if (!updated?.id) return;
    const applyToPage = (page, isActive) => {
      if (!page?.product || page.product.id !== updated.id) return;
      if (typeof updated.name === "string" && updated.name) page.product.name = updated.name;
      if (!updated.isService && typeof updated.article === "string") page.product.article = updated.article;
      if (isActive && dialog.open && !dialog.closest("[hidden]") && !hasAnyDraft(page)) {
        void load(page);
      }
    };
    if (current) applyToPage(current, true);
    for (const page of suspendedPages.values()) applyToPage(page, false);
  });
  const syncHeaderUtility = (page) => {
    syncCartBadge(page);
    const usePcMain = Boolean(page && page.pcView && page.activeView === "main" && document.documentElement.classList.contains("desktop-workspace"));
    dialog.classList.toggle("product-card--pc-ui", usePcMain);
    dialog.classList.toggle("mt-sheet", !usePcMain);
    dialog.classList.toggle("mt-prod-sheet", !usePcMain);
    const show = Boolean(!usePcMain && page && page.activeView === "main" && page.headerUtilityNodes?.length);
    headerUtility.hidden = !show;
    if (show) headerUtility.replaceChildren(...page.headerUtilityNodes);
    else headerUtility.replaceChildren();
  };
  const syncToolbarDraftBadges = (page) => {
    page?.pcView?.syncOpsDraftIndicator?.();
    const root = page?.main;
    if (!root) return;
    const sync = (selector, active, label) => {
      const btn = root.querySelector(selector) || headerUtility.querySelector(selector);
      if (!btn) return;
      btn.classList.toggle("has-draft", active);
      if (active) btn.dataset.draftHint = label;
      else delete btn.dataset.draftHint;
    };
    sync(".product-card-edit-trigger", Boolean(page.drafts?.edit), "Есть сохранённый черновик редактирования");
    sync(".product-card-receipt-trigger", Boolean(page.drafts?.receipt && !page.drafts.receipt.completed), "Есть сохранённый черновик оприходования");
    sync(".product-card-writeoff-trigger", Boolean(page.drafts?.writeOff && !page.drafts.writeOff.completed), "Есть сохранённый черновик списания");
    sync(".product-card-service-expense-trigger", Boolean(page.drafts?.serviceExpense && !page.drafts.serviceExpense.completed), "Есть сохранённый черновик перемещения на расходы");
    sync(".product-card-split-trigger", Boolean(page.drafts?.split && !page.drafts.split.completed), "Есть сохранённый черновик разделения");
    sync(".product-card-merge-trigger", Boolean(page.drafts?.merge && !page.drafts.merge.completed), "Есть сохранённый черновик объединения");
  };
  const flushDirtyList = () => {
    if (!pendingListRefresh) return;
    pendingListRefresh = false;
    document.dispatchEvent(new CustomEvent("aggregator-replacements-changed"));
  };
  const destroyPage = (page, { flushIfClosed = false } = {}) => {
    if (!page) return;
    page.pcView?.destroy?.();
    page.pcView = null;
    page.pcCartBadgeEl = null;
    page.disarmHidScan?.();
    page.closeQuickPricing?.();
    if (page === current) {
      cancelBarcodeScanner();
      incomingPopover.close();
    }
    page.detailsStream?.close();
    page.historyRequest?.abort();
    page.documentsRequest?.abort();
    page.editRequest?.abort();
    page.drafts?.split?.view?.abort();
    page.drafts?.merge?.view?.abort();
    page.drafts?.receipt?.view?.abort();
    page.drafts?.writeOff?.view?.destroy?.();
    page.drafts?.serviceExpense?.view?.destroy?.();
    page.drafts?.edit?.controller?.abort();
    page.controller.abort();
    if (page.dirtyList) {
      page.dirtyList = false;
      pendingListRefresh = true;
    }
    if (flushIfClosed && !dialog.open) flushDirtyList();
  };
  const suspendPage = (page, { addToNomenclatureDock = true, silent = false } = {}) => {
    if (!page) return;
    page.disarmHidScan?.();
    page.closeQuickPricing?.();
    cancelBarcodeScanner();
    incomingPopover.close();
    page.drafts?.split?.view?.pause?.();
    page.drafts?.merge?.view?.pause?.();
    page.drafts?.receipt?.view?.pause?.();
    page.drafts?.writeOff?.view?.pause?.();
    page.drafts?.serviceExpense?.view?.pause?.();
    if (page === current) {
      if (page.activeView === "main") page.scroll = dialog.classList.contains("product-card--workspace-tab") ? window.scrollY : dialog.scrollTop;
      else page.subviewScroll = dialog.classList.contains("product-card--workspace-tab") ? window.scrollY : dialog.scrollTop;
      page.suspendedNodes = [...content.childNodes];
      content.replaceChildren();
    }
    suspendedPages.set(page.url, page);
    if (addToNomenclatureDock) {
      upsertDockedCard({
        key: page.url,
        title: page.cardData?.name || page.title || "Карточка товара",
        subtitle: page.cardData?.article || "",
        badge: computePageBadge(page),
        hasDraft: hasAnyDraft(page),
        onRestore: (restoreTrigger) => restorePage(page.url, restoreTrigger),
        onClose: () => {
          const target = suspendedPages.get(page.url);
          suspendedPages.delete(page.url);
          if (target) destroyPage(target, { flushIfClosed: true });
          notifyCardsChange();
        },
      });
    }
    if (page.dirtyList) {
      page.dirtyList = false;
      pendingListRefresh = true;
    }
    if (!silent) notifyCardsChange();
  };
  const minimizeCurrent = () => {
    if (!current || !dialog.open) return;
    const page = current;
    suspendPage(page, { addToNomenclatureDock: true, silent: true });
    current = undefined;
    closingForMinimize = true;
    dialog.close();
    notifyCardsChange();
  };
  const suspendActiveForTabSwitch = () => {
    if (!current || !dialog.open || !dialog.classList.contains("product-card--workspace-tab")) return false;
    const page = current;
    suspendPage(page, { addToNomenclatureDock: hasAnyDraft(page), silent: true });
    current = undefined;
    closingForTabSwitch = true;
    dialog.close();
    notifyCardsChange();
    return true;
  };
  const closeCardByKey = (url) => {
    if (current && current.url === url) {
      if (dialog.open && (current.pcView?.isDirty?.() || current.mobileHasUnsavedEdits)) {
        void requestCloseCurrent();
        return;
      }
      removeDockedCard(url);
      if (dialog.open) {
        dialog.close();
      } else {
        destroyPage(current, { flushIfClosed: true });
        current = undefined;
        content.replaceChildren();
        notifyCardsChange();
      }
      return;
    }
    const target = suspendedPages.get(url);
    if (target) {
      suspendedPages.delete(url);
      removeDockedCard(url);
      if (!target.lazyRestore) destroyPage(target, { flushIfClosed: true });
      notifyCardsChange();
    }
  };
  const isPageCleanMain = (page) => Boolean(
    page
    && page.activeView === "main"
    && !hasAnyDraft(page)
    && !page.pcView?.isDirty?.()
    && !page.mobileHasUnsavedEdits,
  );

  const refreshPageOnFocus = (page) => {
    if (!isPageCleanMain(page) || page.loadingInFlight) return;
    if (page.lastLoadedAt && Date.now() - page.lastLoadedAt < 300) return;
    page.detailsStream?.close();
    if (page.controller?.signal?.aborted) {
      page.controller = new AbortController();
    }
    void load(page, { preserveExistingDom: Boolean(page.cardData) }).finally(() => notifyCardsChange());
  };

  const restorePage = (url, trigger) => {
    const page = suspendedPages.get(url);
    if (!page) return;
    suspendedPages.delete(url);
    if (page.lazyRestore) {
      openProductCard({ id: page.productId || "", name: page.title || "Карточка товара", article: page.subtitle || "" }, trigger, url);
      return;
    }
    removeDockedCard(url);
    if (current && current !== page) {
      if (isDesktopTabMode() || hasAnyDraft(current)) {
        suspendPage(current, { addToNomenclatureDock: hasAnyDraft(current) });
      } else {
        destroyPage(current);
      }
    }
    current = page;
    heading.textContent = page.cardData?.name || page.title || "Карточка товара";
    minimizeButton.hidden = !document.getElementById("nomenclature-card-dock");
    if (page.suspendedNodes?.length) {
      content.replaceChildren(...page.suspendedNodes);
      page.suspendedNodes = null;
    } else if (page.main) {
      content.replaceChildren(page.main);
      page.activeView = "main";
    }
    syncHeaderUtility(page);
    syncToolbarDraftBadges(page);
    const tabMode = showDialogForCurrentMode(trigger);
    const targetScroll = page.activeView === "main" ? (page.scroll ?? 0) : (page.subviewScroll ?? 0);
    if (tabMode) {
      requestAnimationFrame(() => window.scrollTo({ top: targetScroll, behavior: "instant" }));
    } else {
      dialog.scrollTop = targetScroll;
      close.focus();
    }
    refreshPageOnFocus(page);
  };

  const status = (text, error = false) => {
    const node = element("p", text, error ? "product-card-error" : "product-card-muted");
    node.setAttribute("role", error ? "alert" : "status");
    return node;
  };
  const changeContent = (...nodes) => {
    content.replaceChildren(...nodes);
    dialog.scrollTop = 0;
  };
  const goBack = (page, trigger, { discardDraft = false } = {}) => {
    cancelBarcodeScanner();
    if (page.activeView === "split" && page.drafts?.split) {
      if (discardDraft || page.drafts.split.completed) {
        page.drafts.split.view?.abort();
        page.drafts.split = null;
      } else {
        page.drafts.split.view?.pause?.();
        page.drafts.split.scroll = dialog.scrollTop;
      }
    } else if (page.activeView === "merge" && page.drafts?.merge) {
      if (discardDraft || page.drafts.merge.completed) {
        page.drafts.merge.view?.abort();
        page.drafts.merge = null;
      } else {
        page.drafts.merge.view?.pause?.();
        page.drafts.merge.scroll = dialog.scrollTop;
      }
    } else if (page.activeView === "receipt" && page.drafts?.receipt) {
      if (discardDraft || page.drafts.receipt.completed) {
        page.drafts.receipt.view?.abort();
        page.drafts.receipt = null;
      } else {
        page.drafts.receipt.view?.pause?.();
        page.drafts.receipt.scroll = dialog.scrollTop;
      }
    } else if (page.activeView === "writeOff" && page.drafts?.writeOff) {
      if (discardDraft || page.drafts.writeOff.completed) {
        page.drafts.writeOff.view?.destroy?.();
        page.drafts.writeOff = null;
      } else {
        page.drafts.writeOff.view?.pause?.();
        page.drafts.writeOff.scroll = dialog.scrollTop;
      }
    } else if (page.activeView === "serviceExpense" && page.drafts?.serviceExpense) {
      if (discardDraft || page.drafts.serviceExpense.completed) {
        page.drafts.serviceExpense.view?.destroy?.();
        page.drafts.serviceExpense = null;
      } else {
        page.drafts.serviceExpense.view?.pause?.();
        page.drafts.serviceExpense.scroll = dialog.scrollTop;
      }
    } else if (page.activeView === "edit" && page.drafts?.edit) {
      if (discardDraft) {
        page.drafts.edit.controller?.abort();
        page.drafts.edit = null;
      } else {
        page.drafts.edit.scroll = dialog.scrollTop;
      }
    } else {
      page.historyRequest?.abort();
      page.documentsRequest?.abort();
      page.editRequest?.abort();
    }
    page.activeView = "main";
    if (page.needsRenderAfterMutation && page.cardData) {
      page.needsRenderAfterMutation = false;
      render(page, page.cardData);
    } else {
      syncHeaderUtility(page);
      changeContent(page.main);
      syncToolbarDraftBadges(page);
    }
    dialog.scrollTop = page.scroll ?? 0;
    trigger?.focus();
  };
  const createSubviewNodes = (page, title, trigger, subtitle = "", viewName = "subview") => {
    page.disarmHidScan?.();
    page.scroll = dialog.scrollTop;
    page.activeView = viewName;
    syncHeaderUtility(page);
    const bar = element("div", undefined, "product-card-subview-bar");
    const back = iconButton("К карточке товара", ICONS.back, () => goBack(page, trigger), "product-card-action product-card-back-btn");
    const titleWrap = element("div", undefined, "product-card-subview-title");
    titleWrap.append(element("h3", title));
    if (subtitle) titleWrap.append(element("p", subtitle, "product-card-subview-subtitle"));
    bar.append(back, titleWrap);
    const body = element("div", undefined, "product-card-subview-body");
    changeContent(bar, body);
    back.focus();
    return { bar, body, back };
  };
  const subview = (page, title, trigger, subtitle = "", viewName = "subview") =>
    createSubviewNodes(page, title, trigger, subtitle, viewName).body;

  function showHistory(page, trigger) {
    const body = subview(page, "История продаж и движений", trigger);
    const form = element("form", undefined, "product-card-period");
    const fields = ["from", "to"].map((key, index) => {
      const label = element("label", index ? "По" : "С");
      const input = element("input");
      input.type = "date"; input.required = true; input.value = page.period[key];
      label.append(input);
      form.append(label);
      return input;
    });
    const submit = element("button", "Показать", "product-card-action");
    form.append(submit);
    const results = element("div");
    body.append(form, results);
    async function load() {
      const [from, to] = fields.map((input) => input.value);
      page.historyRequest?.abort();
      if (!from || !to || from > to) {
        results.replaceChildren(status("Укажите обе даты. Дата «С» должна быть не позже даты «По».", true));
        return;
      }
      page.period = { from, to };
      const url = new URL(page.url, location.origin);
      url.searchParams.set("from", from);
      url.searchParams.set("to", to);
      const request = new AbortController();
      page.historyRequest = request;
      results.replaceChildren(status("Загружается история…"));
      try {
        const key = url.href;
        const history = page.history?.key === key ? page.history.value
          : await read(url, AbortSignal.any([page.controller.signal, request.signal]));
        if (request.signal.aborted || current !== page) return;
        page.history = { key, value: history };
        results.replaceChildren(history.rows.length ? table("История продаж", historyColumns, history.rows)
          : status("Продаж и движений за период нет."));
        if (history.hasMore) results.append(status("Показаны 500 последних строк. Сократите период, чтобы увидеть остальные."));
      } catch (error) {
        if (!request.signal.aborted && current === page) results.replaceChildren(status(error.message, true));
      }
    }
    form.addEventListener("submit", (event) => { event.preventDefault(); void load(); });
    void load();
  }

  function showProductBarcodes(page, card, trigger) {
    const body = subview(page, "Штрихкоды", trigger, card.name || "");
    const wrap = element("div", undefined, "mt-prod-barcodes");
    const barcodesList = Array.isArray(card.barcodes) ? card.barcodes : [];

    if (!barcodesList.length) {
      wrap.append(status("У этой номенклатуры нет штрихкодов в 1С."));
      body.append(wrap);
      return;
    }

    if (barcodesList.length > 1) {
      const topBar = element("div", undefined, "mt-prod-barcodes__bar");
      topBar.append(element("span", `Всего штрихкодов: ${barcodesList.length}`, "mt-prod-barcodes__count"));
      const copyAllBtn = button("Копировать все", () => {
        const text = barcodesList.map((b) => b.code).filter(Boolean).join("\n");
        if (!text) return;
        navigator.clipboard?.writeText(text).then(() => {
          copyAllBtn.textContent = "Скопировано";
          setTimeout(() => { copyAllBtn.textContent = "Копировать все"; }, 1400);
        }).catch(() => {});
      }, "mt-btn mt-btn--ghost");
      topBar.append(copyAllBtn);
      wrap.append(topBar);
    }

    const listEl = element("ul", undefined, "mt-prod-barcodes__list");
    for (const item of barcodesList) {
      const li = element("li", undefined, "mt-prod-barcodes__item");
      const info = element("div", undefined, "mt-prod-barcodes__info");
      info.append(element("code", item.code || "—", "mt-prod-barcodes__code"));
      const metaParts = [item.unit || card.unit || "", item.characteristic || ""].filter(Boolean);
      if (metaParts.length) {
        info.append(element("span", metaParts.join(" · "), "mt-prod-barcodes__meta"));
      }
      const copyBtn = button("Копировать", () => {
        if (!item.code) return;
        navigator.clipboard?.writeText(item.code).then(() => {
          copyBtn.textContent = "Скопировано";
          setTimeout(() => { copyBtn.textContent = "Копировать"; }, 1400);
        }).catch(() => {});
      }, "mt-btn mt-btn--ghost mt-prod-barcodes__copy");
      li.append(info, copyBtn);
      listEl.append(li);
    }
    wrap.append(listEl);
    body.append(wrap);
  }

  function showProductDocuments(page, card, productId, trigger) {
    const body = subview(page, "Документы по номенклатуре", trigger, card.name || "");
    const wrap = element("div", undefined, "mt-prod-docs");

    const DOC_GROUPS = [
      { key: "all", label: "Все" },
      { key: "orders", label: "Заказы и счета" },
      { key: "invoices", label: "Накладные" },
      { key: "retail", label: "Розница" },
      { key: "other", label: "Другие виды" },
    ];
    const PERIOD_PRESETS = [
      { key: "all", label: "Всё" },
      { key: "7d", label: "7 дн." },
      { key: "30d", label: "30 дн." },
      { key: "month", label: "Месяц" },
      { key: "year", label: "Год" },
    ];
    const localDayOffset = (offsetDays) => {
      const d = new Date();
      d.setDate(d.getDate() + offsetDays);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    const monthStart = () => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
    };
    const moneyFmt = new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency: "RUB",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const formatDocDate = (iso) => {
      if (!iso) return "—";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
      const dayIso = iso.slice(0, 10);
      const todayIso = localDayOffset(0);
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      const hh = String(d.getHours()).padStart(2, "0");
      const mi = String(d.getMinutes()).padStart(2, "0");
      if (dayIso === todayIso) return `Сегодня, ${hh}:${mi}`;
      return `${dd}.${mm}.${yyyy}`;
    };

    let allItems = page.documentsCache ? [...page.documentsCache.items] : [];
    let truncated = Boolean(page.documentsCache?.truncated);
    let loading = false;
    let activeGroup = "all";
    let activePeriod = "all";
    let searchText = "";

    // Search + Refresh row
    const searchRow = element("div", undefined, "mt-prod-docs-search-row");
    const searchBox = element("div", undefined, "mt-prod-docs-search-box");
    const searchInput = element("input", undefined, "mt-input mt-prod-docs-search-input");
    searchInput.type = "search";
    searchInput.placeholder = "Номер, контрагент, операция…";
    searchInput.setAttribute("aria-label", "Поиск по документам номенклатуры");
    searchInput.addEventListener("input", () => {
      searchText = searchInput.value.trim().toLowerCase();
      renderList();
    });
    searchBox.append(searchInput);

    const refreshBtn = element("button", undefined, "mt-icon-btn mt-prod-docs-refresh");
    refreshBtn.type = "button";
    refreshBtn.title = "Обновить документы из 1С";
    refreshBtn.setAttribute("aria-label", "Обновить документы из 1С");
    refreshBtn.append(iconSvg(ICONS.refresh));
    refreshBtn.addEventListener("click", () => void loadDocs(true));
    searchRow.append(searchBox, refreshBtn);

    // Group filter chips
    const groupsRow = element("div", undefined, "mt-prod-docs-chips");
    groupsRow.setAttribute("role", "tablist");
    groupsRow.setAttribute("aria-label", "Группы документов");
    const groupButtons = new Map();
    for (const g of DOC_GROUPS) {
      const btn = element("button", g.label, `mt-prod-docs-chip${g.key === activeGroup ? " is-active" : ""}`);
      btn.type = "button";
      btn.addEventListener("click", () => {
        activeGroup = g.key;
        syncChips();
        renderList();
      });
      groupButtons.set(g.key, btn);
      groupsRow.append(btn);
    }

    // Period filter pills
    const periodsRow = element("div", undefined, "mt-prod-docs-periods");
    const periodButtons = new Map();
    for (const p of PERIOD_PRESETS) {
      const btn = element("button", p.label, `mt-prod-docs-period${p.key === activePeriod ? " is-active" : ""}`);
      btn.type = "button";
      btn.addEventListener("click", () => {
        activePeriod = p.key;
        syncChips();
        renderList();
      });
      periodButtons.set(p.key, btn);
      periodsRow.append(btn);
    }

    const banner = element("p", "", "mt-prod-docs-banner");
    banner.hidden = true;
    const setBanner = (text, tone = "info") => {
      banner.textContent = text || "";
      banner.dataset.tone = text ? tone : "";
      banner.hidden = !text;
    };

    const summaryBar = element("div", "", "mt-prod-docs-summary");
    const listHost = element("div", undefined, "mt-prod-docs-list");

    wrap.append(searchRow, groupsRow, periodsRow, banner, summaryBar, listHost);
    body.append(wrap);

    const syncChips = () => {
      const counts = { all: allItems.length, orders: 0, invoices: 0, retail: 0, other: 0 };
      for (const it of allItems) {
        if (counts[it.group] !== undefined) counts[it.group] += 1;
        else counts.other += 1;
      }
      for (const g of DOC_GROUPS) {
        const btn = groupButtons.get(g.key);
        if (!btn) continue;
        btn.classList.toggle("is-active", g.key === activeGroup);
        btn.setAttribute("aria-selected", String(g.key === activeGroup));
        const cnt = counts[g.key] || 0;
        btn.textContent = allItems.length ? `${g.label} (${cnt})` : g.label;
      }
      for (const p of PERIOD_PRESETS) {
        const btn = periodButtons.get(p.key);
        if (!btn) continue;
        btn.classList.toggle("is-active", p.key === activePeriod);
        btn.setAttribute("aria-pressed", String(p.key === activePeriod));
      }
    };

    const getDateFrom = () => {
      if (activePeriod === "7d") return localDayOffset(-6);
      if (activePeriod === "30d") return localDayOffset(-29);
      if (activePeriod === "month") return monthStart();
      if (activePeriod === "year") return `${localDayOffset(0).slice(0, 4)}-01-01`;
      return "";
    };

    const openDocRow = async (row) => {
      if (!row) return;
      if (!row.openable) {
        setBanner(`Документ «${row.documentType} № ${row.number || "—"}» пока открывается только в 1С.`, "info");
        return;
      }
      setBanner("");
      if (row.docKind === "receipt") {
        if (dialog.open) dialog.close();
        const m = await import("./documents.js");
        m.openReceiptDocument?.(row.id);
      } else if (row.docKind === "priceSetting") {
        if (dialog.open) dialog.close();
        const m = await import("./documents.js");
        m.openPriceSettingDocument?.(row.id);
      } else if (row.docKind === "supplierOrder") {
        if (dialog.open) dialog.close();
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
        if (dialog.open) dialog.close();
        const m = await import("./inventory-ui.js?v=inv-9");
        document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "inventory" } }));
        document.getElementById("inventory-function-tab")?.click();
        m.openInventoryDocument?.(row.id);
      }
    };

    const openRelatedRow = async (row) => {
      if (!row) return;
      const m = await import("./documents.js");
      m.openRelatedDocsForDocument?.(row.id, `${row.documentType} № ${row.number || "—"} от ${formatDocDate(row.date)}`);
    };

    const renderList = () => {
      syncChips();
      const dateFrom = getDateFrom();
      const filtered = allItems.filter((it) => {
        if (activeGroup !== "all" && it.group !== activeGroup) return false;
        const day = it.date ? it.date.slice(0, 10) : "";
        if (dateFrom && day && day < dateFrom) return false;
        if (searchText) {
          const hay = `${it.number || ""} ${formatDocDate(it.date)} ${it.documentType || ""} ${it.operation || ""} ${it.counterparty || ""} ${it.organization || ""} ${it.comment || ""} ${it.amount ?? ""}`.toLowerCase();
          if (!hay.includes(searchText)) return false;
        }
        return true;
      });
      filtered.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

      if (loading && !allItems.length) {
        summaryBar.textContent = "";
        listHost.replaceChildren(status("Загружаются документы по номенклатуре из 1С…"));
        return;
      }

      const shown = filtered.length;
      const total = allItems.length;
      let sumQty = 0;
      let hasQty = false;
      let sumAmt = 0;
      let hasAmt = false;
      for (const r of filtered) {
        if (r.quantity != null) { sumQty += r.quantity; hasQty = true; }
        if (r.amount != null) { sumAmt += r.amount; hasAmt = true; }
      }
      const summaryParts = [
        shown === total
          ? `Всего: ${total}${truncated ? "+" : ""}`
          : `Показано: ${shown} из ${total}${truncated ? "+" : ""}`,
      ];
      if (hasQty) summaryParts.push(`Кол-во: ${quantity.format(sumQty)}${card.unit ? ` ${card.unit}` : ""}`);
      if (hasAmt) summaryParts.push(`Сумма: ${moneyFmt.format(sumAmt)}`);
      summaryBar.textContent = summaryParts.join(" · ");

      if (!filtered.length) {
        listHost.replaceChildren(status(allItems.length
          ? "По выбранным фильтрам документы не найдены."
          : "По этой номенклатуре документов в 1С нет."));
        return;
      }

      const frag = document.createDocumentFragment();
      for (const row of filtered) {
        const cardEl = element(
          "article",
          undefined,
          `mt-prod-doc-card${row.openable ? " is-openable" : ""}${row.deletionMark ? " is-deleted" : !row.posted ? " is-draft" : ""}`,
        );

        const topRow = element("div", undefined, "mt-prod-doc-card__top");
        const titleGroup = element("div", undefined, "mt-prod-doc-card__title-group");
        const statusDot = element("span", row.deletionMark ? "×" : row.posted ? "✓" : "•",
          `mt-prod-doc-status ${row.deletionMark ? "is-deleted" : row.posted ? "is-posted" : "is-draft"}`);
        statusDot.title = row.deletionMark ? "Помечен на удаление" : row.posted ? "Проведён" : "Не проведён";
        const typeEl = element("strong", row.documentType || "Документ", "mt-prod-doc-card__type");
        titleGroup.append(statusDot, typeEl);
        const dateEl = element("span", formatDocDate(row.date), "mt-prod-doc-card__date");
        topRow.append(titleGroup, dateEl);

        const midRow = element("div", undefined, "mt-prod-doc-card__mid");
        const metaLeft = element("div", undefined, "mt-prod-doc-card__meta");
        if (row.number) metaLeft.append(element("span", `№ ${row.number}`, "mt-prod-doc-card__num"));
        if (row.operation) metaLeft.append(element("span", row.operation, "mt-prod-doc-card__op"));

        const figures = element("div", undefined, "mt-prod-doc-card__figures");
        if (row.quantity != null) {
          figures.append(element("span", `${quantity.format(row.quantity)}${card.unit ? ` ${card.unit}` : ""}`, "mt-prod-doc-card__qty"));
        }
        if (row.amount != null) {
          figures.append(element("span", moneyFmt.format(row.amount), "mt-prod-doc-card__amt"));
        }
        midRow.append(metaLeft, figures);
        cardEl.append(topRow, midRow);

        if (row.counterparty || row.organization) {
          const partyRow = element("div", undefined, "mt-prod-doc-card__party");
          if (row.counterparty) partyRow.append(element("span", row.counterparty, "mt-prod-doc-card__counterparty"));
          if (row.organization) partyRow.append(element("span", row.organization, "mt-prod-doc-card__org"));
          cardEl.append(partyRow);
        }
        if (row.comment && row.comment.trim()) {
          cardEl.append(element("div", row.comment.trim(), "mt-prod-doc-card__comment"));
        }

        const footRow = element("div", undefined, "mt-prod-doc-card__foot");
        const relBtn = element("button", undefined, "mt-prod-doc-link");
        relBtn.type = "button";
        relBtn.append(iconSvg(ICONS.tree), element("span", "Связанные"));
        relBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          void openRelatedRow(row);
        });
        footRow.append(relBtn);
        if (row.openable) {
          const openBtn = element("button", "Открыть ›", "mt-prod-doc-link mt-prod-doc-link--primary");
          openBtn.type = "button";
          openBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            void openDocRow(row);
          });
          footRow.append(openBtn);
        } else {
          footRow.append(element("span", "Только в 1С", "mt-prod-doc-only-1c"));
        }
        cardEl.append(footRow);

        cardEl.addEventListener("click", () => void openDocRow(row));
        frag.append(cardEl);
      }
      listHost.replaceChildren(frag);
    };

    const loadDocs = async (force = false) => {
      if (page.documentsCache && !force) {
        allItems = [...page.documentsCache.items];
        truncated = Boolean(page.documentsCache.truncated);
        setBanner(truncated ? "Показаны 1 000 последних документов по номенклатуре." : "", "info");
        renderList();
        return;
      }
      page.documentsRequest?.abort();
      const request = new AbortController();
      page.documentsRequest = request;
      loading = true;
      refreshBtn.disabled = true;
      setBanner("Загружаются документы по номенклатуре из 1С…", "info");
      renderList();
      try {
        const data = await read(
          `/api/nomenclature/products/${encodeURIComponent(productId)}/documents`,
          AbortSignal.any([page.controller.signal, request.signal]),
        );
        if (request.signal.aborted || current !== page) return;
        allItems = Array.isArray(data?.items) ? data.items : [];
        truncated = Boolean(data?.truncated);
        page.documentsCache = { items: allItems, truncated };
        setBanner(truncated ? "Показаны 1 000 последних документов по номенклатуре." : "", "info");
      } catch (error) {
        if (!request.signal.aborted && current === page) {
          setBanner(error instanceof Error ? error.message : "Не удалось загрузить документы по номенклатуре.", "error");
        }
      } finally {
        loading = false;
        refreshBtn.disabled = false;
        if (!request.signal.aborted && current === page) renderList();
      }
    };

    void loadDocs(false);
  }

  function showPriceSettings(page, card, refresh, trigger) {
    const body = subview(page, "Настройка клиентских цен", trigger, "Выбранные виды цен будут показываться у всех сотрудников с переключением «Карта / Наличные».");
    const resolved = resolveCardPrices(card, getCachedProductCardPricePref());
    const savedPref = getCachedProductCardPricePref();
    const form = element("form", undefined, "product-card-price-form mt-prod-price-settings-form");

    const cardField = element("div", undefined, "mt-field");
    const cardLabel = element("label", "Оплата по карте (основная)", "mt-field__label");
    cardLabel.htmlFor = "mt-prod-client-price-select";
    const cardSelect = element("select", undefined, "mt-select");
    cardSelect.id = "mt-prod-client-price-select";
    cardSelect.append(
      new Option("Авто (по умолчанию)", ""),
      ...resolved.priceTypes.map(([id, name]) => new Option(name, id)),
    );
    cardSelect.value = savedPref?.clientPriceTypeId ?? resolved.resolvedClientTypeId ?? "";
    cardField.append(cardLabel, cardSelect);

    const cashField = element("div", undefined, "mt-field");
    const cashLabel = element("label", "Оплата наличными", "mt-field__label");
    cashLabel.htmlFor = "mt-prod-cash-price-select";
    const cashSelect = element("select", undefined, "mt-select");
    cashSelect.id = "mt-prod-cash-price-select";
    cashSelect.append(
      new Option("Авто (по умолчанию)", ""),
      ...resolved.priceTypes.map(([id, name]) => new Option(name, id)),
    );
    cashSelect.value = savedPref?.cashPriceTypeId ?? resolved.resolvedCashTypeId ?? "";
    cashField.append(cashLabel, cashSelect);

    const error = status("", true);
    error.hidden = true;
    const actions = element("div", undefined, "mt-prod-form-actions");
    const cancelBtn = button("Отмена", () => goBack(page, trigger), "mt-btn");
    const saveBtn = element("button", "Сохранить для всех", "mt-btn mt-btn--primary");
    saveBtn.type = "submit";
    actions.append(cancelBtn, saveBtn);
    form.append(cardField, cashField, error, actions);

    form.addEventListener("change", () => { error.hidden = true; });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const chosenCardId = cardSelect.value || "";
      const chosenCardName = resolved.priceTypes.find(([id]) => id === chosenCardId)?.[1] ?? null;
      const chosenCashId = cashSelect.value || "";
      const chosenCashName = resolved.priceTypes.find(([id]) => id === chosenCashId)?.[1] ?? null;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      error.hidden = true;
      try {
        await saveProductCardPricePref({
          clientPriceTypeId: chosenCardId || null,
          clientPriceTypeName: chosenCardId ? chosenCardName : null,
          cashPriceTypeId: chosenCashId || null,
          cashPriceTypeName: chosenCashId ? chosenCashName : null,
        }, { signal: page.controller.signal });
        refresh();
        goBack(page, trigger);
      } catch (err) {
        if (page.controller.signal.aborted) return;
        error.textContent = err instanceof Error ? err.message : "Не удалось сохранить настройку.";
        error.hidden = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    });
    body.append(form);
  }

  function applyBrandRenameToCard(card, brand, previousName) {
    if (!brand?.id) return;
    if (card.brandId === brand.id) {
      card.brand = brand.name;
      if (previousName && previousName !== brand.name) {
        card.name = replaceBrandSuffix(card.name, previousName, brand.name, 100);
      }
    }
    if (previousName && previousName !== brand.name) {
      if (Array.isArray(card.replacements)) {
        card.replacements = card.replacements.map((item) => (
          item.brand === previousName
            ? { ...item, brand: brand.name, name: replaceBrandSuffix(item.name, previousName, brand.name, 100) }
            : item
        ));
      }
      if (Array.isArray(card.stockDetails?.replacements)) {
        card.stockDetails = {
          ...card.stockDetails,
          replacements: card.stockDetails.replacements.map((item) => ({
            ...item,
            name: replaceBrandSuffix(item.name, previousName, brand.name, 100),
          })),
        };
      }
    }
  }

  function showBrandEdit(page, card, brandId, brandName, trigger) {
    const body = subview(page, "Редактирование бренда", trigger, "", "brand");
    const editAbort = new AbortController();
    page.editRequest?.abort();
    page.editRequest = editAbort;
    const combinedSignal = () => AbortSignal.any([page.controller.signal, editAbort.signal]);
    body.replaceChildren(status(`Загружаем данные бренда «${brandName}» из 1С…`));

    void read(`/api/nomenclature/brands/${encodeURIComponent(brandId)}`, combinedSignal())
      .then((payload) => {
        if (editAbort.signal.aborted || current !== page) return;
        if (!payload?.ok || !payload?.brand) {
          throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить бренд из 1С.");
        }
        const form = createBrandEditorForm({
          mode: "edit",
          initialBrand: payload.brand,
          classPrefix: "brand-editor",
          getSignal: combinedSignal,
          onSaved: ({ brand, previousName, updatedProductsCount }) => {
            if (current !== page || page.controller.signal.aborted) return;
            applyBrandRenameToCard(card, brand, previousName);
            page.dirtyList = true;
            editAbort.abort();
            const notice = updatedProductsCount > 0
              ? `Бренд «${brand.name}» сохранён. Обновлено товаров: ${updatedProductsCount.toLocaleString("ru-RU")}.`
              : `Бренд «${brand.name}» сохранён в 1С.`;
            page.activeView = "main";
            render(page, card, notice);
          },
          onCancel: () => goBack(page, trigger),
        });
        body.replaceChildren(form.element);
        form.focus();
      })
      .catch((error) => {
        if (editAbort.signal.aborted || current !== page) return;
        body.replaceChildren(
          status(error?.name === "TimeoutError"
            ? "1С не ответила вовремя. Повторите попытку."
            : error instanceof Error ? error.message : "Не удалось загрузить бренд из 1С.", true),
          button("Повторить", () => showBrandEdit(page, card, brandId, brandName, trigger)),
        );
      });
  }

  function showProductEdit(page, card, productId, trigger, { focusOil = false } = {}) {
    if (page.drafts.edit) {
      page.disarmHidScan?.();
      page.scroll = dialog.scrollTop;
      page.activeView = "edit";
      content.replaceChildren(page.drafts.edit.bar, page.drafts.edit.body);
      dialog.scrollTop = page.drafts.edit.scroll ?? 0;
      if (focusOil && page.drafts.edit.focusOil) page.drafts.edit.focusOil();
      else page.drafts.edit.focusInput?.focus();
      return;
    }
    const { bar, body } = createSubviewNodes(
      page,
      "Редактирование товара",
      trigger,
      "Возврат «К карточке товара» сохраняет черновик; «Отмена» сбрасывает несохранённые правки.",
      "edit",
    );
    const form = element("form", undefined, "product-card-edit-form mt-prod-edit-form");

    // 1. Наименование
    const nameField = element("div", undefined, "mt-field");
    const nameLabel = element("label", "Наименование", "mt-field__label");
    nameLabel.htmlFor = "mt-prod-edit-name";
    const nameInput = element("input", undefined, "mt-input");
    nameInput.id = "mt-prod-edit-name";
    nameInput.type = "text";
    nameInput.required = true;
    nameInput.maxLength = 100;
    nameInput.value = card.name || "";
    nameInput.autocomplete = "off";
    nameField.append(nameLabel, nameInput);

    // 2. Артикул (no separate copy button, no Ед. изм.)
    const articleField = element("div", undefined, "mt-field");
    const articleLabel = element("label", "Артикул", "mt-field__label");
    articleLabel.htmlFor = "mt-prod-edit-article";
    const articleInput = element("input", undefined, "mt-input");
    articleInput.id = "mt-prod-edit-article";
    articleInput.type = "text";
    articleInput.maxLength = 50;
    articleInput.placeholder = "Артикул детали";
    articleInput.value = card.article || "";
    articleInput.autocomplete = "off";
    articleField.append(articleLabel, articleInput);

    // 3. Бренд (searchable combobox + unified "+ Создать бренд" inside dropdown)
    let selectedBrandId = card.brandId ?? null;
    let selectedBrandName = card.brand || "";
    let selectedBrandMeta = null;
    let previousBrandName = selectedBrandName;
    let printNameInput = null;
    let printNameLinkedToName = (card.printName ?? card.name ?? "") === (card.name || "") || !card.printName;
    const syncNameWithBrand = (nextBrandName) => {
      const updated = formatNameWithBrand(nameInput.value, nextBrandName, previousBrandName, 100);
      if (updated !== nameInput.value) {
        nameInput.value = updated;
        if (printNameInput && printNameLinkedToName) printNameInput.value = updated;
      }
      previousBrandName = nextBrandName;
    };
    const brandField = element("div", undefined, "mt-field");
    const brandLabel = element("label", "Бренд", "mt-field__label");
    brandLabel.htmlFor = "mt-prod-edit-brand";
    const brandRow = element("div", undefined, "mt-prod-inline-row");
    const brandStatus = element("p", "", "product-card-muted product-card-edit-hint");
    const brandEditBtn = button("✎", () => {
      if (!selectedBrandId) return;
      brandCreator.reset();
      brandCombo.close();
      void brandEditor.open(selectedBrandMeta || { id: selectedBrandId, name: selectedBrandName });
    }, "mt-icon-btn product-card-brand-edit");
    brandEditBtn.hidden = !selectedBrandId;
    brandEditBtn.title = "Редактировать выбранный бренд в 1С";
    brandEditBtn.setAttribute("aria-label", "Редактировать бренд");

    const editAbort = new AbortController();
    const combinedSignal = () => AbortSignal.any([page.controller.signal, editAbort.signal]);

    const brandCreator = createInlineBrandCreator({
      getSignal: () => combinedSignal(),
      onCreated: (brand) => {
        selectedBrandId = brand.id;
        selectedBrandName = brand.name;
        selectedBrandMeta = brand;
        brandCombo.setValue(brand.id, brand.name);
        brandEditBtn.hidden = false;
        brandEditor.close();
        syncNameWithBrand(brand.name);
        brandStatus.textContent = `Бренд «${brand.name}» создан и выбран.`;
      },
    });
    const brandEditor = createInlineBrandEditor({
      getSignal: () => combinedSignal(),
      onUpdated: ({ brand, previousName, updatedProductsCount }) => {
        selectedBrandId = brand.id;
        selectedBrandName = brand.name;
        selectedBrandMeta = brand;
        brandCombo.setValue(brand.id, brand.name);
        brandEditBtn.hidden = false;
        syncNameWithBrand(brand.name);
        applyBrandRenameToCard(card, brand, previousName);
        if ((previousName && previousName !== brand.name) || updatedProductsCount > 0) {
          page.dirtyList = true;
        }
        brandStatus.textContent = updatedProductsCount > 0
          ? `Бренд «${brand.name}» сохранён. Обновлено товаров: ${updatedProductsCount.toLocaleString("ru-RU")}.`
          : `Бренд «${brand.name}» сохранён.`;
      },
    });

    const brandCombo = createMobileSearchableCombobox({
      id: "mt-prod-edit-brand",
      placeholder: "Начните вводить бренд или синоним…",
      ariaLabel: "Бренд",
      emptyText: "Бренды не найдены",
      value: selectedBrandId || "",
      displayValue: selectedBrandName,
      allowClear: true,
      maxLength: 100,
      remoteSearch: async (q, ctrlSignal) => {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        const payload = await read(
          `/api/nomenclature/brands${params.size ? `?${params}` : ""}`,
          AbortSignal.any([combinedSignal(), ctrlSignal]),
        );
        return Array.isArray(payload?.items) ? payload.items : [];
      },
      renderFooter: (rawQuery, matches, { closeMenu }) => {
        const trimmed = String(rawQuery || "").trim();
        if (!trimmed || !/[0-9A-Za-zА-Яа-яЁё]/.test(trimmed)) return null;
        const exactMatch = matches.some((item) => String(item.name || "").toLocaleLowerCase("ru-RU") === trimmed.toLocaleLowerCase("ru-RU"));
        if (exactMatch) return null;
        return createMobilePickerCreateAction({
          title: `+ Создать бренд «${trimmed}» в 1С`,
          hint: "Создаст новый бренд в 1С и подставит в это поле",
          dataset: { mtPickerCreateBrand: "true" },
          onClick: () => {
            closeMenu();
            brandEditor.close();
            brandCreator.open(trimmed);
          },
        });
      },
      onSelect: (id, name, opt) => {
        if (id) {
          selectedBrandId = id;
          selectedBrandName = name;
          selectedBrandMeta = opt || null;
          brandEditBtn.hidden = false;
          brandCreator.reset();
          brandEditor.close();
          syncNameWithBrand(name);
          brandStatus.textContent = "";
        } else {
          selectedBrandId = null;
          selectedBrandName = "";
          selectedBrandMeta = null;
          brandEditBtn.hidden = true;
          brandEditor.close();
        }
      },
      onClear: () => {
        selectedBrandId = null;
        selectedBrandName = "";
        selectedBrandMeta = null;
        brandEditBtn.hidden = true;
        brandCreator.reset();
        brandEditor.close();
        syncNameWithBrand("");
        brandStatus.textContent = "";
      },
    });
    const brandInput = brandCombo.input;
    brandRow.append(brandCombo.el, brandEditBtn);
    brandField.append(brandLabel, brandRow, brandStatus, brandCreator.panel, brandEditor.panel);

    // 4. Категория (searchable combobox + rules settings button)
    let selectedCategoryId = card.categoryId || "";
    let loadedCategories = cachedCategories ? [...cachedCategories] : [];
    const categoryField = element("div", undefined, "mt-field");
    const categoryLabel = element("label", "Категория", "mt-field__label");
    categoryLabel.htmlFor = "mt-prod-edit-category";
    const categoryRow = element("div", undefined, "mt-prod-inline-row");
    const categoryHint = element("p", "", "product-card-muted product-card-edit-hint");
    const rulesPanel = element("div", undefined, "category-rules-panel");
    rulesPanel.hidden = true;

    const initialCatOptions = card.categoryId && card.category
      ? [{ id: card.categoryId, name: card.category }]
      : [];
    const categoryCombo = createMobileSearchableCombobox({
      id: "mt-prod-edit-category",
      placeholder: "Начните вводить или выберите категорию…",
      ariaLabel: "Категория",
      emptyOptionLabel: "Не указана",
      emptyText: "Категории не найдены",
      allowClear: true,
      value: selectedCategoryId,
      displayValue: card.category || "",
      options: initialCatOptions,
      onSelect: (id) => {
        selectedCategoryId = id || "";
        autoChangedCategoryId = null;
        autoChangedCategoryName = "";
        categoryHint.textContent = "";
        hideAutoConfirm();
        syncOilEditorVisibility();
      },
      onClear: () => {
        selectedCategoryId = "";
        autoChangedCategoryId = null;
        autoChangedCategoryName = "";
        categoryHint.textContent = "";
        hideAutoConfirm();
        syncOilEditorVisibility();
      },
    });
    const rulesBtn = element("button", "⚙", "mt-icon-btn product-card-category-rules-btn");
    rulesBtn.type = "button";
    rulesBtn.title = "Настроить правила автоподбора категорий";
    rulesBtn.setAttribute("aria-label", "Настроить правила автоподбора категорий");
    categoryRow.append(categoryCombo.el, rulesBtn);
    categoryField.append(categoryLabel, categoryRow, categoryHint, rulesPanel);

    // 5. Доп. реквизиты spoiler (Для печати, Описание, Флаги)
    const initialPrintName = card.printName ?? card.name ?? "";
    const initialDescription = card.description ?? "";
    const initialNoFrac = Boolean(card.noFractionalQuantity);
    const initialInvalid = Boolean(card.invalid);

    const extraDetails = element("details", undefined, "mt-prod-extra");
    const extraSummary = element("summary", undefined, "mt-prod-extra__summary");
    const extraSummaryText = element("span", "", "mt-prod-extra__hint");
    extraSummary.append(element("span", "Доп. реквизиты", "mt-prod-extra__title"), extraSummaryText);
    const extraBody = element("div", undefined, "mt-prod-extra__body");

    const pNameField = element("div", undefined, "mt-field");
    const pNameLabel = element("label", "Наименование для печати", "mt-field__label");
    pNameLabel.htmlFor = "mt-prod-edit-print-name";
    printNameInput = element("input", undefined, "mt-input");
    printNameInput.id = "mt-prod-edit-print-name";
    printNameInput.type = "text";
    printNameInput.maxLength = 1000;
    printNameInput.value = initialPrintName;
    printNameInput.addEventListener("input", () => { printNameLinkedToName = false; });
    pNameField.append(pNameLabel, printNameInput);

    const descField = element("div", undefined, "mt-field");
    const descLabel = element("label", "Описание", "mt-field__label");
    descLabel.htmlFor = "mt-prod-edit-desc";
    const descriptionInput = element("textarea", undefined, "mt-textarea");
    descriptionInput.id = "mt-prod-edit-desc";
    descriptionInput.rows = 3;
    descriptionInput.maxLength = 4000;
    descriptionInput.value = initialDescription;
    descField.append(descLabel, descriptionInput);

    const noFracLabel = element("label", undefined, "mt-prod-check-row");
    const noFracInput = element("input");
    noFracInput.type = "checkbox";
    noFracInput.checked = initialNoFrac;
    noFracLabel.append(noFracInput, element("span", "Запрет дробного количества при подборе"));

    const invalidLabel = element("label", undefined, "mt-prod-check-row");
    const invalidInput = element("input");
    invalidInput.type = "checkbox";
    invalidInput.checked = initialInvalid;
    invalidLabel.append(invalidInput, element("span", "Недействительна"));

    const updateExtraHint = () => {
      const parts = [];
      if (invalidInput.checked) parts.push("Недействительна");
      if (noFracInput.checked) parts.push("Запрет дробного кол-ва");
      if (descriptionInput.value.trim()) parts.push("Есть описание");
      extraSummaryText.textContent = parts.length ? parts.join(" · ") : "Для печати, описание, флаги";
    };
    descriptionInput.addEventListener("input", updateExtraHint);
    noFracInput.addEventListener("change", updateExtraHint);
    invalidInput.addEventListener("change", updateExtraHint);
    updateExtraHint();

    extraBody.append(pNameField, descField, noFracLabel, invalidLabel);
    extraDetails.append(extraSummary, extraBody);

    const autoConfirmBox = element("div", undefined, "mt-confirm category-auto-confirm");
    autoConfirmBox.setAttribute("role", "alertdialog");
    autoConfirmBox.setAttribute("aria-live", "assertive");
    autoConfirmBox.hidden = true;
    const autoConfirmText = element("p", "", "mt-confirm__text category-auto-confirm-text");
    const autoConfirmActions = element("div", undefined, "mt-confirm__actions category-auto-confirm-actions");
    const autoConfirmYes = element("button", "Да, сохранить", "mt-btn mt-btn--primary");
    autoConfirmYes.type = "button";
    const autoConfirmNo = element("button", "Нет, изменить", "mt-btn");
    autoConfirmNo.type = "button";
    autoConfirmActions.append(autoConfirmNo, autoConfirmYes);
    autoConfirmBox.append(autoConfirmText, autoConfirmActions);

    let applyReplacementsInput = null;
    let applyReplacementsLabel = null;
    if (card.replacements.length > 0) {
      applyReplacementsLabel = element("label", undefined, "product-card-picker-chain product-card-edit-replacements");
      applyReplacementsInput = element("input");
      applyReplacementsInput.type = "checkbox";
      applyReplacementsInput.checked = false;
      const textWrap = element("span");
      textWrap.append(
        element("strong", `Применить наименование ко всем взаимозаменяемым товарам (${card.replacements.length})`),
        element("small", "У каждого взаимозаменяемого товара сохранится собственный бренд в конце наименования."),
      );
      applyReplacementsLabel.append(applyReplacementsInput, textWrap);
    }

    const editFeedback = element("p", "", "product-card-muted");
    editFeedback.setAttribute("role", "status");
    editFeedback.setAttribute("aria-live", "polite");
    editFeedback.hidden = true;

    const actions = element("div", undefined, "mt-prod-form-actions product-card-edit-actions");
    const saveBtn = element("button", "Сохранить", "mt-btn mt-btn--primary");
    saveBtn.type = "submit";
    const cancelBtn = button("Отмена", () => goBack(page, trigger, { discardDraft: true }), "mt-btn");
    actions.append(cancelBtn, saveBtn);

    const oilEditor = createOilSpecsEditor(card.oilSpecs, { idPrefix: "product-card-edit-oil" });
    const syncOilEditorVisibility = () => {
      const selectedLabel = loadedCategories.find((c) => c.id === selectedCategoryId)?.name
        || (selectedCategoryId === (card.categoryId ?? "") ? card.category : "")
        || "";
      const matchesInitialOil = Boolean(card.isOilCategory && selectedCategoryId && selectedCategoryId === (card.categoryId ?? ""));
      const visible = matchesInitialOil || isOilCategoryName(selectedLabel) || oilEditor.hasAny() || hasAnyOilSpecs(card.oilSpecs);
      oilEditor.setVisible(visible);
    };
    syncOilEditorVisibility();

    form.append(nameField, articleField, brandField, categoryField, extraDetails, oilEditor.element);
    if (applyReplacementsLabel) form.append(applyReplacementsLabel);
    form.append(autoConfirmBox, editFeedback, actions);
    body.append(form);

    let saving = false;
    let autoChangedCategoryId = null;
    let autoChangedCategoryName = "";
    let activeCategoryRules = cachedCategoryRules || [];
    let categoriesLoaded = Boolean(cachedCategories);

    const hideAutoConfirm = () => {
      autoConfirmBox.hidden = true;
    };

    const applyAutoCategoryByName = () => {
      if (!activeCategoryRules.length) return;
      const matched = matchCategoryByName(nameInput.value, activeCategoryRules);
      if (!matched || !matched.categoryId) return;
      if (selectedCategoryId === matched.categoryId) return;
      const exists = loadedCategories.some((c) => c.id === matched.categoryId);
      if (!exists && categoriesLoaded) return;
      selectedCategoryId = matched.categoryId;
      const matchedLabel = loadedCategories.find((c) => c.id === matched.categoryId)?.name || matched.categoryName || "";
      categoryCombo.setValue(matched.categoryId, matchedLabel);
      autoChangedCategoryId = matched.categoryId;
      autoChangedCategoryName = matchedLabel;
      categoryHint.textContent = `Категория подобрана автоматически: «${matchedLabel}».`;
      hideAutoConfirm();
      syncOilEditorVisibility();
    };

    nameInput.addEventListener("input", () => {
      if (printNameLinkedToName) printNameInput.value = nameInput.value;
      applyAutoCategoryByName();
    });

    rulesBtn.addEventListener("click", async () => {
      if (!rulesPanel.hidden) {
        rulesPanel.hidden = true;
        rulesPanel.replaceChildren();
        return;
      }
      rulesPanel.hidden = false;
      rulesPanel.replaceChildren(element("p", "Загружаем правила категорий…", "product-card-muted"));
      try {
        const [cats, rules] = await Promise.all([
          loadCategories(combinedSignal()),
          loadCategoryRules(combinedSignal()),
        ]);
        if (editAbort.signal.aborted || current !== page) return;
        loadedCategories = cats;
        activeCategoryRules = rules;
        renderCategoryRulesEditor({
          container: rulesPanel,
          categories: cats,
          rules,
          initialTestName: nameInput.value,
          read,
          getSignal: () => combinedSignal(),
          onSaved: (savedRules) => {
            cachedCategoryRules = savedRules;
            activeCategoryRules = savedRules;
            applyAutoCategoryByName();
          },
          onClose: () => {
            rulesPanel.hidden = true;
            rulesPanel.replaceChildren();
            rulesBtn.focus();
          },
        });
      } catch (error) {
        if (editAbort.signal.aborted || current !== page) return;
        rulesPanel.replaceChildren(element(
          "p",
          error instanceof Error ? error.message : "Не удалось загрузить правила категорий.",
          "product-card-error",
        ));
      }
    });

    page.drafts.edit = {
      bar,
      body,
      controller: editAbort,
      scroll: 0,
      focusInput: nameInput,
      focusOil: () => oilEditor.focusSae(),
    };

    const showEditStatus = (message, isError = false) => {
      editFeedback.textContent = message;
      editFeedback.className = isError ? "product-card-error" : "product-card-muted";
      editFeedback.setAttribute("role", isError ? "alert" : "status");
      editFeedback.hidden = !message;
    };

    editAbort.signal.addEventListener("abort", () => {
      brandCombo.destroy();
      categoryCombo.destroy();
      brandEditor.close();
    }, { once: true });

    // Load categories list and auto-category rules asynchronously (cached after first load).
    categoryHint.textContent = cachedCategories ? "" : "Загружаем список категорий…";
    void loadCategories(combinedSignal()).then((items) => {
      if (editAbort.signal.aborted || current !== page) return;
      categoriesLoaded = true;
      loadedCategories = items;
      const opts = items.map((c) => ({ id: c.id, name: c.name }));
      if (selectedCategoryId && !items.some((item) => item.id === selectedCategoryId) && card.category) {
        opts.push({ id: selectedCategoryId, name: card.category });
      }
      const currentName = opts.find((o) => o.id === selectedCategoryId)?.name || card.category || "";
      categoryCombo.setOptions(opts, selectedCategoryId, currentName);
      if (!autoChangedCategoryId) categoryHint.textContent = "";
      syncOilEditorVisibility();
    }).catch((error) => {
      if (editAbort.signal.aborted || current !== page) return;
      categoryHint.textContent = error instanceof Error ? error.message : "Не удалось загрузить категории.";
    });

    void loadCategoryRules(combinedSignal()).then((rules) => {
      if (editAbort.signal.aborted || current !== page) return;
      activeCategoryRules = rules;
    }).catch(() => {
      // Rules are optional if 1C worker hasn't been updated to v21 yet.
    });

    const performSave = async () => {
      if (saving) return;
      const name = nameInput.value.trim();
      const article = articleInput.value.trim();
      const printName = printNameInput.value.trim();
      const description = descriptionInput.value.trim();
      const noFractionalQuantity = Boolean(noFracInput.checked);
      const invalidFlag = Boolean(invalidInput.checked);
      const extraChanged = (!printNameLinkedToName && printName !== initialPrintName)
        || description !== initialDescription
        || noFractionalQuantity !== initialNoFrac
        || invalidFlag !== initialInvalid;
      hideAutoConfirm();
      saving = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      showEditStatus("Сохраняем изменения в 1С…");
      try {
        const includeOilSpecs = oilEditor.isVisible() || oilEditor.isDirty() || hasAnyOilSpecs(card.oilSpecs);
        const payload = await read(`/api/nomenclature/products/${encodeURIComponent(productId)}`, combinedSignal(), {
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
        if (page.controller.signal.aborted || editAbort.signal.aborted) return;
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
        if (Array.isArray(payload.replacements)) card.replacements = payload.replacements;
        if (typeof payload.stock === "number" && payload.stockDetails) {
          card.stock = payload.stock;
          card.stockDetails = payload.stockDetails;
        }
        page.dirtyList = true;
        page.drafts.edit = null;
        page.activeView = "main";
        editAbort.abort();
        const notice = payload.renamedReplacementsCount > 0
          ? `Изменения сохранены. Переименовано взаимозаменяемых товаров: ${payload.renamedReplacementsCount}.`
          : "Изменения сохранены в 1С.";
        if (current === page) render(page, card, notice);
        else page.needsRenderAfterMutation = true;
      } catch (error) {
        if (current !== page || page.controller.signal.aborted) return;
        showEditStatus(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Обновите карточку, чтобы проверить сохранение."
          : error instanceof Error ? error.message : "Не удалось сохранить товар.", true);
      } finally {
        saving = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    };

    autoConfirmYes.addEventListener("click", () => {
      autoChangedCategoryId = null;
      autoChangedCategoryName = "";
      void performSave();
    });

    autoConfirmNo.addEventListener("click", () => {
      hideAutoConfirm();
      categoryCombo.input.focus();
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (saving) return;
      const name = nameInput.value.trim();
      const article = articleInput.value.trim();
      if (!name || name.length > 100) {
        showEditStatus("Укажите наименование товара длиной до 100 символов.", true);
        nameInput.focus();
        return;
      }
      if (article.length > 50) {
        showEditStatus("Артикул должен содержать не более 50 символов.", true);
        articleInput.focus();
        return;
      }
      if (brandInput.value.trim() && !selectedBrandId) {
        showEditStatus("Выберите бренд из списка или очистите поле бренда.", true);
        brandInput.focus();
        return;
      }
      if (categoryCombo.getInputValue().trim() && !selectedCategoryId) {
        showEditStatus("Выберите категорию из списка или очистите поле категории.", true);
        categoryCombo.input.focus();
        return;
      }
      if (autoChangedCategoryId && selectedCategoryId === autoChangedCategoryId) {
        const displayName = autoChangedCategoryName
          || loadedCategories.find((c) => c.id === autoChangedCategoryId)?.name
          || "";
        autoConfirmText.textContent = `Автоматически была изменена категория на «${displayName}». Вы согласны с этим?`;
        autoConfirmBox.hidden = false;
        autoConfirmYes.focus();
        return;
      }
      await performSave();
    });

    if (focusOil && oilEditor.isVisible()) oilEditor.focusSae();
    else nameInput.focus();
  }

  function showProductReceipt(page, card, productId, trigger) {
    if (page.drafts.receipt) {
      page.disarmHidScan?.();
      page.scroll = dialog.scrollTop;
      page.activeView = "receipt";
      content.replaceChildren(page.drafts.receipt.bar, page.drafts.receipt.body);
      dialog.scrollTop = page.drafts.receipt.scroll ?? 0;
      return;
    }
    const { bar, body } = createSubviewNodes(
      page,
      "Оприходовать товар",
      trigger,
      "Проведите документ «Оприходование запасов» в 1С — остатки в карточке обновятся сразу после проведения.",
      "receipt",
    );
    const draft = { bar, body, view: null, completed: false, scroll: 0 };
    page.drafts.receipt = draft;
    draft.view = renderProductReceiptView({
      body,
      productId,
      card,
      read,
      signal: page.controller.signal,
      isCurrent: () => !page.controller.signal.aborted,
      onCompleted: (result) => {
        draft.completed = true;
        if (Array.isArray(result.replacements)) card.replacements = result.replacements;
        if (typeof result.stock === "number" && result.stockDetails) {
          card.stock = result.stock;
          card.stockDetails = result.stockDetails;
        }
        if (Array.isArray(result.prices) && result.prices.length) {
          card.prices = result.prices;
        }
        page.dirtyList = true;
        page.cardData = card;
        page.needsRenderAfterMutation = true;
        document.dispatchEvent(new CustomEvent("aggregator-product-stock-updated", {
          detail: {
            productId,
            stock: result.stock,
            unit: card.unit || "",
            purchasePrice: result.purchasePrice,
            retailPrice: result.retailPrice,
          },
        }));
      },
      onCancel: () => goBack(page, trigger, { discardDraft: true }),
    });
  }

  function showProductWriteOff(page, card, productId, trigger) {
    if (page.drafts.writeOff) {
      page.disarmHidScan?.();
      page.closeQuickPricing?.();
      page.scroll = dialog.scrollTop;
      page.activeView = "writeOff";
      content.replaceChildren(page.drafts.writeOff.bar, page.drafts.writeOff.body);
      dialog.scrollTop = page.drafts.writeOff.scroll ?? 0;
      return;
    }
    const { bar, body } = createSubviewNodes(
      page,
      "Списать товар",
      trigger,
      "Проведите документ «Списание запасов» в 1С с выбранной причиной (по умолчанию — Брак).",
      "writeOff",
    );
    const draft = { bar, body, view: null, completed: false, scroll: 0 };
    page.drafts.writeOff = draft;
    draft.view = renderProductWriteOffView({
      body,
      productId,
      card,
      read,
      signal: page.controller.signal,
      isCurrent: () => !page.controller.signal.aborted,
      onCompleted: (result) => {
        draft.completed = true;
        if (Array.isArray(result.replacements)) card.replacements = result.replacements;
        if (typeof result.stock === "number" && result.stockDetails) {
          card.stock = result.stock;
          card.stockDetails = result.stockDetails;
        }
        page.dirtyList = true;
        page.cardData = card;
        page.needsRenderAfterMutation = true;
        const docPart = result.documentNumber ? ` №${result.documentNumber}` : "";
        const updatedOrders = Array.isArray(result.updatedOrders) ? result.updatedOrders : [];
        const orderErrors = Array.isArray(result.orderErrors) ? result.orderErrors : [];
        const ordersPart = updatedOrders.length === 1
          ? ` Убрано из заказа: ${updatedOrders[0].orderLabel}.`
          : updatedOrders.length > 1
            ? ` Обновлено заказов (${updatedOrders.length}): ${updatedOrders.map((item) => item.orderLabel).join(", ")}.`
            : "";
        const errorsPart = orderErrors.length > 0
          ? ` Ошибки обновления заказов: ${orderErrors.join("; ")}.`
          : "";
        page.pendingNotice = `Списано ${quantity.format(result.quantity)} ${card.unit || "шт."} (${result.reasonName || "списание"}, документ${docPart}).${ordersPart}${errorsPart}`;
        document.dispatchEvent(new CustomEvent("aggregator-product-stock-updated", {
          detail: { productId, stock: result.stock, unit: card.unit || "" },
        }));
        goBack(page, trigger, { discardDraft: true });
      },
      onCancel: () => goBack(page, trigger, { discardDraft: true }),
    });
  }

  function showProductServiceExpense(page, card, productId, trigger) {
    if (page.drafts.serviceExpense) {
      page.disarmHidScan?.();
      page.closeQuickPricing?.();
      page.scroll = dialog.scrollTop;
      page.activeView = "serviceExpense";
      content.replaceChildren(page.drafts.serviceExpense.bar, page.drafts.serviceExpense.body);
      dialog.scrollTop = page.drafts.serviceExpense.scroll ?? 0;
      return;
    }
    const { bar, body } = createSubviewNodes(
      page,
      "Переместить на расходы сервиса",
      trigger,
      "Проведите «Перемещение запасов» с операцией «Списание на расходы» (счёт «Расходные материалы», направление «Автосервис»).",
      "serviceExpense",
    );
    const draft = { bar, body, view: null, completed: false, scroll: 0 };
    page.drafts.serviceExpense = draft;
    draft.view = renderProductServiceExpenseView({
      body,
      productId,
      card,
      read,
      signal: page.controller.signal,
      isCurrent: () => !page.controller.signal.aborted,
      onCompleted: (result) => {
        draft.completed = true;
        if (Array.isArray(result.replacements)) card.replacements = result.replacements;
        if (typeof result.stock === "number" && result.stockDetails) {
          card.stock = result.stock;
          card.stockDetails = result.stockDetails;
        }
        page.dirtyList = true;
        page.cardData = card;
        page.needsRenderAfterMutation = true;
        const docPart = result.documentNumber ? ` №${result.documentNumber}` : "";
        page.pendingNotice = `Перемещено на расходы сервиса: ${quantity.format(result.quantity)} ${card.unit || "шт."} (перемещение${docPart}).`;
        document.dispatchEvent(new CustomEvent("aggregator-product-stock-updated", {
          detail: { productId, stock: result.stock, unit: card.unit || "" },
        }));
        goBack(page, trigger, { discardDraft: true });
      },
      onCancel: () => goBack(page, trigger, { discardDraft: true }),
    });
  }

  function showProductSplit(page, card, productId, trigger) {
    if (page.drafts.split) {
      page.disarmHidScan?.();
      page.scroll = dialog.scrollTop;
      page.activeView = "split";
      syncHeaderUtility(page);
      content.replaceChildren(page.drafts.split.bar, page.drafts.split.body);
      dialog.scrollTop = page.drafts.split.scroll ?? 0;
      return;
    }
    const { bar, body } = createSubviewNodes(
      page,
      "Разделить товар",
      trigger,
      "Отделите остатки разных брендов в свои карточки — черновик сохраняется при возврате в карточку и сворачивании.",
      "split",
    );
    const draft = { bar, body, view: null, completed: false, scroll: 0 };
    page.drafts.split = draft;
    draft.view = renderProductSplitView({
      body,
      productId,
      card,
      read,
      signal: page.controller.signal,
      isCurrent: () => !page.controller.signal.aborted,
      openRelatedCard: (relatedProduct) => {
        openProductCard(relatedProduct, trigger, catalogueUrl(relatedProduct));
      },
      onCompleted: (result) => {
        draft.completed = true;
        if (result.sourceName) card.name = result.sourceName;
        if (typeof result.sourceBrand === "string") card.brand = result.sourceBrand;
        if (result.sourceBrandId !== undefined) card.brandId = result.sourceBrandId;
        if (Array.isArray(result.replacements)) card.replacements = result.replacements;
        if (typeof result.stock === "number" && result.stockDetails) {
          card.stock = result.stock;
          card.stockDetails = result.stockDetails;
        }
        if (current === page) heading.textContent = card.name || "Карточка товара";
        page.dirtyList = true;
        page.cardData = card;
        page.needsRenderAfterMutation = true;
      },
      onCancel: () => goBack(page, trigger, { discardDraft: true }),
    });
  }

  function showProductMerge(page, card, productId, trigger) {
    if (page.drafts.merge) {
      page.disarmHidScan?.();
      page.scroll = dialog.scrollTop;
      page.activeView = "merge";
      content.replaceChildren(page.drafts.merge.bar, page.drafts.merge.body);
      dialog.scrollTop = page.drafts.merge.scroll ?? 0;
      return;
    }
    const { bar, body } = createSubviewNodes(
      page,
      "Объединить карточки",
      trigger,
      "Добавьте дубликаты и отметьте основную карточку — черновик сохраняется при возврате в карточку и сворачивании.",
      "merge",
    );
    const draft = { bar, body, view: null, completed: false, promotedTarget: null, scroll: 0 };
    page.drafts.merge = draft;
    draft.view = renderProductMergeView({
      body,
      initialIds: [productId],
      defaultTargetId: productId,
      lockedProductId: productId,
      signal: page.controller.signal,
      isCurrent: () => !page.controller.signal.aborted,
      openRelatedCard: (relatedProduct) => {
        openProductCard(relatedProduct, trigger, catalogueUrl(relatedProduct));
      },
      onCompleted: (result) => {
        draft.completed = true;
        page.dirtyList = true;
        if (result.targetId === productId) {
          if (result.targetName) card.name = result.targetName;
          if (Array.isArray(result.replacements)) card.replacements = result.replacements;
          if (typeof result.stock === "number" && result.stockDetails) {
            card.stock = result.stock;
            card.stockDetails = result.stockDetails;
          }
          if (current === page) heading.textContent = card.name || "Карточка товара";
          page.cardData = card;
          page.needsRenderAfterMutation = true;
        } else if (result.targetId) {
          draft.promotedTarget = { id: result.targetId, name: result.targetName || "Основная карточка" };
        }
      },
      onCancel: () => {
        if (draft.promotedTarget) {
          const target = draft.promotedTarget;
          page.drafts.merge = null;
          openProductCard(target, trigger, catalogueUrl(target));
          return;
        }
        goBack(page, trigger, { discardDraft: true });
      },
    });
  }

  function buildReplacementsSection(page, card, productId, renderProduct, stagingCtrl) {
    const editable = hasNomenclatureAccess() && card.canEditReplacements === true;
    const {
      stagedAdds,
      stagedRemovals,
      isSaving,
      onStageChanged,
    } = stagingCtrl;
    let busy = false;
    let searchController = null;
    let searchTimer = null;
    let searchResults = [];
    let lastQuery = "";

    const container = element("section", undefined, "product-card-section product-card-replacements");
    const head = element("div", undefined, "product-card-section-head");
    const titleGroup = element("div", undefined, "product-card-section-title");
    const title = element("h3", "Взаимозаменяемые товары");
    const countBadge = element("span", "", "product-card-count");
    titleGroup.append(title, countBadge);
    head.append(titleGroup);

    const feedback = element("p", "", "product-card-replacements-feedback");
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    feedback.hidden = true;

    const showFeedback = (text, isError = false) => {
      feedback.textContent = text;
      feedback.className = isError ? "product-card-replacements-feedback product-card-error"
        : "product-card-replacements-feedback product-card-replacements-notice";
      feedback.setAttribute("role", isError ? "alert" : "status");
      feedback.hidden = !text;
    };

    const picker = element("div", undefined, "product-card-replacements-picker");
    picker.hidden = true;
    let toggleButton = null;
    let searchInput = null;
    let chainInput = null;
    let pickerStatus = null;
    let pickerList = null;

    const getDisplayedRows = () => {
      const base = Array.isArray(card.replacements) ? card.replacements : [];
      const out = base.map((r) => ({ ...r, _state: stagedRemovals.has(r.id) ? "removing" : "saved" }));
      const baseIds = new Set(base.map((r) => r.id));
      for (const added of stagedAdds.values()) {
        if (!baseIds.has(added.id)) out.push({ ...added, _state: "adding" });
      }
      return out;
    };

    const activeIds = () => {
      const set = new Set();
      for (const r of Array.isArray(card.replacements) ? card.replacements : []) {
        if (!stagedRemovals.has(r.id)) set.add(r.id);
      }
      for (const id of stagedAdds.keys()) set.add(id);
      return set;
    };

    const paintPickerResults = () => {
      if (!pickerList) return;
      pickerList.replaceChildren();
      if (!searchResults.length) return;
      const present = activeIds();
      const fragment = document.createDocumentFragment();
      for (const candidate of searchResults) {
        const item = element("div", undefined, "product-card-picker-item");
        const infoBtn = element("button", undefined, "part-card-block product-card-picker-info");
        infoBtn.type = "button";
        infoBtn.setAttribute("aria-haspopup", "dialog");
        infoBtn.addEventListener("click", () => openProductCard(candidate, infoBtn, catalogueUrl(candidate)));
        infoBtn.append(element("span", candidate.name, "part-card-block__title product-card-picker-name"));
        if (candidate.brand || candidate.article) {
          const meta = element("span", undefined, "part-card-block__meta product-card-picker-meta");
          if (candidate.brand) meta.append(element("span", candidate.brand, "product-card-picker-brand"));
          if (candidate.article) meta.append(element("span", candidate.article, "product-card-picker-article"));
          infoBtn.append(meta);
        }

        const alreadyAdded = present.has(candidate.id);
        let control;
        if (alreadyAdded) {
          control = element("span", "В списке", "product-card-picker-added");
        } else {
          control = button("Добавить", () => stageAdd(candidate), "product-card-action product-card-picker-add");
          control.disabled = busy || isSaving();
        }
        item.append(infoBtn, control);
        fragment.append(item);
      }
      pickerList.append(fragment);
    };

    const listHost = element("div", undefined, "product-card-replacements-list");

    const paintTable = () => {
      const rows = getDisplayedRows();
      const activeCount = activeIds().size;
      countBadge.textContent = activeCount ? String(activeCount) : "";
      countBadge.hidden = !activeCount;
      if (!rows.length) {
        listHost.replaceChildren(element("p",
          editable ? "Взаимозаменяемых товаров пока нет. Нажмите «Добавить товар», чтобы связать позиции в обе стороны." : "Нет данных",
          "product-card-muted"));
        paintPickerResults();
        return;
      }
      const columns = [
        ["Наименование", (row) => {
          const wrap = element("span", undefined, row._state === "removing" ? "mt-prod-repl-name--removing" : "");
          wrap.append(renderProduct(row));
          return wrap;
        }],
        ["Артикул", (row) => row.article],
        ["Бренд", (row) => row.brand],
      ];
      if (editable) {
        columns.push(["Связь", (row) => {
          const cell = element("div", undefined, "product-card-replacement-actions");
          if (row.automatic) {
            const badge = element("span", "Авто", "product-card-badge-auto");
            badge.title = "Связь создана автоматически по совпадению артикула";
            cell.append(badge);
            return cell;
          }
          if (row._state === "removing") {
            const pending = stagedRemovals.get(row.id);
            const scopeLbl = element("label", undefined, "mt-prod-repl-scope-toggle");
            const scopeCb = element("input");
            scopeCb.type = "checkbox";
            scopeCb.checked = Boolean(pending?.removeFromAll);
            scopeCb.disabled = isSaving();
            scopeCb.addEventListener("change", () => {
              if (pending) pending.removeFromAll = scopeCb.checked;
              onStageChanged();
            });
            scopeLbl.append(scopeCb, element("span", "У всех"));
            const undoBtn = button("Вернуть", () => {
              stagedRemovals.delete(row.id);
              paintTable();
              onStageChanged();
              if (!stagedAdds.size && !stagedRemovals.size) showFeedback("");
            }, "product-card-action");
            undoBtn.disabled = isSaving();
            cell.append(scopeLbl, undoBtn);
            return cell;
          }
          if (row._state === "adding") {
            cell.append(element("span", "Новая", "mt-prod-repl-badge-new"));
            const cancelAddBtn = button("×", () => {
              stagedAdds.delete(row.id);
              paintTable();
              onStageChanged();
              if (!stagedAdds.size && !stagedRemovals.size) showFeedback("");
            }, "product-card-replacement-remove");
            cancelAddBtn.disabled = isSaving();
            cancelAddBtn.setAttribute("aria-label", `Отменить добавление ${row.name}`);
            cancelAddBtn.title = "Отменить добавление";
            cell.append(cancelAddBtn);
            return cell;
          }
          const removeBtn = button("×", () => {
            if (busy || isSaving()) return;
            stagedRemovals.set(row.id, { row, removeFromAll: false });
            paintTable();
            onStageChanged();
            showFeedback(`Связь с «${row.name}» помечена на удаление. Нажмите «Записать», чтобы применить.`);
          }, "product-card-replacement-remove");
          removeBtn.disabled = busy || isSaving();
          removeBtn.setAttribute("aria-label", `Удалить связь с ${row.name}`);
          removeBtn.title = "Пометить связь на удаление (применится при записи)";
          cell.append(removeBtn);
          return cell;
        }]);
      }
      listHost.replaceChildren(table("Взаимозаменяемые товары", columns, rows));
      paintPickerResults();
    };

    const runSearch = async () => {
      if (!searchInput || !pickerStatus) return;
      const query = searchInput.value.trim();
      searchController?.abort();
      searchController = null;
      if (!query) {
        lastQuery = "";
        searchResults = [];
        pickerStatus.textContent = "Введите название или артикул товара для поиска в 1С.";
        pickerStatus.className = "product-card-muted product-card-picker-status";
        paintPickerResults();
        return;
      }
      lastQuery = query;
      const controller = new AbortController();
      searchController = controller;
      pickerStatus.textContent = "Ищем товары в 1С…";
      pickerStatus.className = "product-card-muted product-card-picker-status";
      try {
        const params = new URLSearchParams({ q: query, exclude: productId });
        const payload = await read(`/api/nomenclature/replacements/search?${params}`,
          AbortSignal.any([page.controller.signal, controller.signal]));
        if (controller.signal.aborted || current !== page) return;
        searchResults = Array.isArray(payload?.items) ? payload.items : [];
        if (!searchResults.length) {
          pickerStatus.textContent = "Подходящие товары не найдены.";
          pickerStatus.className = "product-card-muted product-card-picker-status";
        } else {
          pickerStatus.textContent = `Найдено: ${searchResults.length}`;
          pickerStatus.className = "product-card-muted product-card-picker-status";
        }
        paintPickerResults();
      } catch (error) {
        if (controller.signal.aborted || current !== page) return;
        searchResults = [];
        paintPickerResults();
        pickerStatus.textContent = error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Повторите поиск."
          : error instanceof Error ? error.message : "Не удалось выполнить поиск товаров.";
        pickerStatus.className = "product-card-error product-card-picker-status";
      }
    };

    const stageAdd = (candidate) => {
      if (isSaving() || !candidate?.id) return;
      if (candidate.id === productId) {
        showFeedback("Нельзя добавить текущий товар в его собственные замены.", true);
        return;
      }
      if (stagedRemovals.has(candidate.id)) {
        stagedRemovals.delete(candidate.id);
        paintTable();
        onStageChanged();
        showFeedback(`Удаление связи с «${candidate.name}» отменено.`);
        return;
      }
      if ((card.replacements || []).some((r) => r.id === candidate.id) || stagedAdds.has(candidate.id)) {
        showFeedback(`Товар «${candidate.name}» уже в списке взаимозаменяемых.`);
        return;
      }
      stagedAdds.set(candidate.id, {
        id: candidate.id,
        name: candidate.name || "",
        article: candidate.article || "",
        brand: candidate.brand || "",
        automatic: false,
        chain: Boolean(chainInput?.checked),
      });
      paintTable();
      onStageChanged();
      showFeedback(`Товар «${candidate.name}» добавлен. Нажмите «Записать», чтобы сохранить в 1С.`);
    };

    const addReplacementByBarcode = async (barcode) => {
      if (busy || isSaving()) return;
      busy = true;
      paintTable();
      showFeedback(`Ищем товар по штрихкоду «${barcode}»…`);
      try {
        const lookup = await lookupProductByBarcode(barcode, page.controller.signal);
        if (current !== page || page.controller.signal.aborted) return;
        const items = lookup.items.filter((it) => it.id !== productId);
        if (lookup.status === "not_found" || items.length === 0) {
          showFeedback(
            lookup.items.some((it) => it.id === productId)
              ? "Отсканирован штрихкод текущего товара."
              : `Товар со штрихкодом «${barcode}» не найден в 1С.`,
            true,
          );
          return;
        }
        if (items.length === 1) {
          stageAdd(items[0]);
        } else {
          picker.hidden = false;
          if (toggleButton) {
            toggleButton.setAttribute("aria-expanded", "true");
            toggleButton.textContent = "Скрыть поиск";
          }
          searchResults = items;
          if (pickerStatus) {
            pickerStatus.textContent = `По штрихкоду «${barcode}» найдено несколько товаров (${searchResults.length}). Выберите нужный.`;
            pickerStatus.className = "product-card-muted product-card-picker-status";
          }
          paintPickerResults();
          showFeedback("");
        }
      } catch (error) {
        if (current !== page || page.controller.signal.aborted) return;
        showFeedback(error?.name === "TimeoutError"
          ? "1С не ответила вовремя при поиске по штрихкоду."
          : error instanceof Error ? error.message : "Не удалось найти товар по штрихкоду.", true);
      } finally {
        busy = false;
        if (current === page && !page.controller.signal.aborted) paintTable();
      }
    };

    if (editable) {
      const headActions = element("div", undefined, "product-card-section-actions");
      let hidScanArmed = false;
      const hidScanLabel = element("span", "Приём сканером");
      const hidScanBtn = element("button", undefined, "product-card-action product-card-replacements-hid-scan");
      hidScanBtn.type = "button";
      hidScanBtn.setAttribute("aria-pressed", "false");
      hidScanBtn.title = "Включить приём штрихкодов со сканера ПК во взаимозаменяемые товары";
      hidScanBtn.append(iconSvg(ICONS.scanner), hidScanLabel);

      const setHidScanArmed = (armed, { announce = false } = {}) => {
        const next = Boolean(armed);
        if (hidScanArmed === next) return;
        hidScanArmed = next;
        hidScanBtn.classList.toggle("is-armed", next);
        hidScanBtn.setAttribute("aria-pressed", String(next));
        hidScanLabel.textContent = next ? "Приём сканером · Стоп" : "Приём сканером";
        hidScanBtn.title = next
          ? "Выключить приём штрихкодов со сканера ПК"
          : "Включить приём штрихкодов со сканера ПК во взаимозаменяемые товары";
        if (next) {
          cancelBarcodeScanner();
          page.hidScanHandler = (barcode) => {
            if (busy) {
              showFeedback("Дождитесь завершения добавления предыдущего товара…");
              return;
            }
            void addReplacementByBarcode(barcode);
          };
          page.disarmHidScan = () => setHidScanArmed(false);
          if (announce) {
            showFeedback("Приём сканером включён: отсканируйте штрихкод товара — он добавится во взаимозаменяемые. Повторное нажатие выключит режим.");
          }
        } else {
          page.hidScanHandler = null;
          page.disarmHidScan = null;
          if (announce) showFeedback("Приём сканером выключен.");
        }
      };

      hidScanBtn.addEventListener("click", () => {
        setHidScanArmed(!hidScanArmed, { announce: true });
      });

      const scanBtn = button("Сканировать", () => {
        if (busy) return;
        setHidScanArmed(false);
        void openBarcodeScanner({
          isActive: () => current === page && dialog.open && !page.controller.signal.aborted,
          canReturnFocus: () => current === page && dialog.open,
          returnFocusTo: scanBtn,
          onBusyChange: (scanning) => { scanBtn.disabled = scanning || busy; },
          onFeedback: (message, tone) => {
            if (tone === "error") showFeedback(message, true);
          },
          onResult: (barcode) => {
            void addReplacementByBarcode(barcode);
          },
          onCancel: () => {
            showFeedback("Сканирование отменено.");
          },
        });
      }, "product-card-action product-card-replacements-scan");
      scanBtn.title = "Добавить взаимозаменяемый товар сканером камеры";

      toggleButton = button("Добавить товар", () => {
        const nextOpen = picker.hidden;
        picker.hidden = !nextOpen;
        toggleButton.setAttribute("aria-expanded", String(nextOpen));
        toggleButton.textContent = nextOpen ? "Скрыть поиск" : "Добавить товар";
        if (nextOpen) {
          searchInput.focus();
          if (!lastQuery && pickerStatus) {
            pickerStatus.textContent = "Введите название или артикул товара для поиска в 1С.";
            pickerStatus.className = "product-card-muted product-card-picker-status";
          }
        } else {
          clearTimeout(searchTimer);
          searchController?.abort();
        }
      }, "product-card-action product-card-replacements-toggle");
      toggleButton.setAttribute("aria-expanded", "false");
      const listPickerBtn = button("Подобрать из списка", () => {
        if (busy || isSaving()) return;
        const existingIds = [
          ...(card.replacements || []).filter((r) => !stagedRemovals.has(r.id)).map((r) => r.id),
          ...stagedAdds.keys(),
        ];
        openReplacementPickerDialog({
          title: "Подбор взаимозаменяемых товаров",
          baseProductId: productId,
          baseProductName: card.name || "",
          initialMode: "ordered",
          existingIds,
          confirmLabel: "Перенести во взаимозаменяемые",
          onConfirm: (pickedItems) => {
            let addedCount = 0;
            for (const item of pickedItems) {
              if (!item?.id || item.id === productId) continue;
              if (stagedRemovals.has(item.id)) {
                stagedRemovals.delete(item.id);
                addedCount += 1;
                continue;
              }
              if ((card.replacements || []).some((r) => r.id === item.id) || stagedAdds.has(item.id)) continue;
              stagedAdds.set(item.id, {
                id: item.id,
                name: item.name || "",
                article: item.article || "",
                brand: item.brand || "",
                automatic: false,
                chain: Boolean(chainInput?.checked ?? true),
              });
              addedCount += 1;
            }
            if (addedCount > 0) {
              paintTable();
              onStageChanged();
              showFeedback(`Добавлено во взаимозаменяемые: ${addedCount}. Нажмите «Записать», чтобы сохранить в 1С.`);
            }
          },
        });
      }, "product-card-action product-card-replacements-list-picker");
      listPickerBtn.title = "Открыть список номенклатуры с фильтром «Заказанные за период»";

      headActions.append(listPickerBtn, hidScanBtn, scanBtn, toggleButton);
      head.append(headActions);

      const searchForm = element("form", undefined, "product-card-picker-search");
      searchInput = element("input");
      searchInput.type = "search";
      searchInput.maxLength = 100;
      searchInput.autocomplete = "off";
      searchInput.placeholder = "Название или артикул товара";
      searchInput.setAttribute("aria-label", "Поиск взаимозаменяемого товара");
      const searchSubmit = element("button", "Найти", "product-card-action");
      searchSubmit.type = "submit";
      searchForm.append(searchInput, searchSubmit);

      const chainLabel = element("label", undefined, "product-card-picker-chain");
      chainInput = element("input");
      chainInput.type = "checkbox";
      chainInput.checked = true;
      const chainText = element("span");
      chainText.append(
        element("strong", "Объединить замены по цепочке"),
        element("small", "Все товары из списка и их текущие замены свяжутся друг с другом в обе стороны."),
      );
      chainLabel.append(chainInput, chainText);

      pickerStatus = element("p", "", "product-card-muted product-card-picker-status");
      pickerStatus.setAttribute("role", "status");
      pickerStatus.setAttribute("aria-live", "polite");
      pickerList = element("div", undefined, "product-card-picker-list");

      searchForm.addEventListener("submit", (event) => {
        event.preventDefault();
        clearTimeout(searchTimer);
        void runSearch();
      });
      searchInput.addEventListener("input", () => {
        clearTimeout(searchTimer);
        const value = searchInput.value.trim();
        searchTimer = setTimeout(() => void runSearch(), value ? 250 : 0);
      });

      page.controller.signal.addEventListener("abort", () => {
        setHidScanArmed(false);
        clearTimeout(searchTimer);
        searchController?.abort();
      }, { once: true });

      picker.append(searchForm, chainLabel, pickerStatus, pickerList);
    }

    paintTable();
    container.append(head, feedback, picker, listHost);
    return { el: container, refresh: paintTable, clearFeedback: () => showFeedback("") };
  }

  function render(page, card, noticeText = "") {
    page.disarmHidScan?.();
    heading.textContent = card.name || "Карточка товара";
    page.period = card.period;
    page.cardData = card;
    const productUrl = new URL(page.url, location.origin);
    const productId = decodeURIComponent(productUrl.pathname.split("/").at(-1) ?? "");
    const canUseNomenclatureActions = hasNomenclatureAccess();
    page.canEdit = canUseNomenclatureActions && card.canEditProduct === true;
    page.canReceipt = page.canEdit;
    page.canWriteOff = page.canEdit;
    page.canServiceExpense = page.canEdit;
    page.canAddToOrder = canUseNomenclatureActions
      && (card.canEditProduct === true || page.url.startsWith("/api/nomenclature/"))
      && Boolean(productId);
    page.canSplit = page.canEdit && card.canEditReplacements === true;
    page.canMerge = page.canSplit;

    if (document.documentElement.classList.contains("desktop-workspace")) {
      page.pcView?.destroy?.();
      page.pcView = null;
      page.pcCartBadgeEl = null;
      const pcView = renderProductCardPc({
        page,
        card,
        productId,
        dialog,
        incomingPopover,
        noticeText,
        helpers: {
          read,
          loadCategories,
          loadCategoryRules,
          setCachedCategoryRules: (rules) => { cachedCategoryRules = rules; },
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
          showAllPrices: (p, c, trig) => {
            const body = subview(p, "Все цены", trig);
            body.append(table("Все цены", [...priceColumns, ["Характеристика", (row) => row.characteristic]], c.prices));
          },
          minimizeCurrent,
          reloadCard: (p) => load(p),
          requestCloseDialog: () => { if (dialog.open) dialog.close(); },
          loadDetails,
          loadProgressiveDetails,
          notifyCardsChange,
          onTitleChange: (nextTitle) => {
            if (current === page) heading.textContent = nextTitle;
            notifyCardsChange();
          },
          onCartBadgeMount: (badgeEl) => {
            page.pcCartBadgeEl = badgeEl;
            syncCartBadge(page);
          },
        },
      });
      page.pcView = pcView;
      page.main = pcView.element;
      page.activeView = "main";
      page.headerUtilityNodes = [];
      syncHeaderUtility(page);
      syncToolbarDraftBadges(page);
      if (current === page) changeContent(pcView.element);
      else page.suspendedNodes = [pcView.element];
      return;
    }

    const authState = window.aggregatorAuthState;
    const canQuickPrice = Boolean(card.article) && (!authState?.enabled || authState.user?.isAdmin || (Array.isArray(authState.user?.permissions) && authState.user.permissions.includes("markup")));
    const canGooglePhoto = Boolean(card.article && card.article.trim());
    const canQuickPriceAllowed = canQuickPrice && canUseMiniPricing();
    const canStockAnalogsAllowed = Boolean(card.article?.trim()) && canCheckStockAnalogs();
    const authUser = window.aggregatorAuthState?.user;
    const canOpenBatteryRegistry = !authUser || Boolean(authUser.isAdmin || authUser.permissions?.includes("nomenclature"));
    const isBatteryProduct = Boolean(card.battery?.isBattery) && canOpenBatteryRegistry;
    const canManageReplacements = canUseNomenclatureActions && card.canEditReplacements === true;

    const main = element("div", undefined, "product-card-main mt-prod-main");

    // 1. Compact Identity Strip (Код copyable, Артикул, Бренд, Категория — NO "Тип: Запас", NO "Ед. изм.")
    const identityMeta = element("div", undefined, "mt-prod-identity");
    if (card.code) {
      const codeBtn = element("button", `Код ${card.code}`, "mt-prod-code-chip");
      codeBtn.type = "button";
      codeBtn.title = "Скопировать код номенклатуры";
      codeBtn.addEventListener("click", () => {
        void copyText(card.code);
        codeBtn.classList.add("is-copied");
        setTimeout(() => codeBtn.classList.remove("is-copied"), 900);
      });
      identityMeta.append(codeBtn);
    }
    if (card.article) {
      identityMeta.append(element("span", card.article, "mt-prod-meta-pill mt-prod-meta-pill--article"));
    }
    if (card.brand) {
      if (page.canEdit && card.brandId) {
        const brandBtn = button(`${card.brand} ✎`, () => showBrandEdit(page, card, card.brandId, card.brand, brandBtn),
          "mt-prod-meta-pill mt-prod-meta-pill--brand product-card-brand-edit-link");
        brandBtn.title = "Редактировать бренд в 1С";
        brandBtn.setAttribute("aria-label", `Редактировать бренд ${card.brand}`);
        identityMeta.append(brandBtn);
      } else {
        identityMeta.append(element("span", card.brand, "mt-prod-meta-pill mt-prod-meta-pill--brand"));
      }
    }
    if (card.category) {
      identityMeta.append(element("span", card.category, "mt-prod-meta-pill"));
    }
    if (identityMeta.childElementCount) main.append(identityMeta);

    const effectiveNotice = noticeText || page.pendingNotice || "";
    page.pendingNotice = "";
    if (effectiveNotice) {
      const banner = element("p", effectiveNotice, "product-card-replacements-feedback product-card-replacements-notice");
      banner.setAttribute("role", "status");
      main.append(banner);
    }

    // Quiet header utility: Edit icon only (Google Photo is tucked in Operations; no empty photo placeholder!)
    const utilityNodes = [];
    if (page.canEdit) {
      const editIconBtn = element("button", undefined, "mt-icon-btn product-card-edit-trigger");
      editIconBtn.type = "button";
      editIconBtn.title = "Редактировать карточку товара";
      editIconBtn.setAttribute("aria-label", "Редактировать карточку товара");
      editIconBtn.append(iconSvg(ICONS.edit));
      editIconBtn.addEventListener("click", () => showProductEdit(page, card, productId, editIconBtn));
      utilityNodes.push(editIconBtn);
    }
    page.headerUtilityNodes = utilityNodes;
    syncHeaderUtility(page);

    // 2. Photo (ONLY rendered when image actually exists — hidden when empty!)
    const photo = element("div", undefined, "product-card-photo mt-prod-photo");

    // 3. Commercial Snapshot Grid (Tablet: 2 cols | Phone: 1 col — Prices + Stock FIRST!)
    const snapshotGrid = element("div", undefined, "mt-prod-snapshot-grid");

    // --- 3A. Цены Card (Клиентская цена Карта/Наличные + Закупочная цена + Все цены inline + Admin gear) ---
    const pricesCard = element("section", undefined, "mt-card mt-prod-prices-card");
    const pricesCardHead = element("div", undefined, "mt-prod-card-head");
    pricesCardHead.append(element("h3", "Цены", "mt-prod-card-title"));
    const pricesHeadTools = element("div", undefined, "mt-prod-card-head__actions");

    let allPricesExpanded = false;
    let clientPriceMode = "card";
    let lastResolvedPrices = null;
    let stagedPurchasePrice = null;
    const stagedReplAdds = new Map();
    const stagedReplRemovals = new Map();
    let savingMainStaged = false;
    let replCtrlRef = null;

    const saveBar = element("div", undefined, "mt-prod-save-bar");
    saveBar.hidden = true;
    const saveBarText = element("span", "Есть несохранённые изменения", "mt-prod-save-bar__text");
    const saveBarActions = element("div", undefined, "mt-prod-save-bar__actions");
    const saveBarCancelBtn = button("Отменить", () => {
      if (savingMainStaged) return;
      stagedPurchasePrice = null;
      stagedReplAdds.clear();
      stagedReplRemovals.clear();
      purchasePriceEditor.hidden = true;
      purchasePriceNotice.hidden = true;
      replCtrlRef?.clearFeedback();
      replCtrlRef?.refresh();
      paintPrices();
      syncMobileSaveBar();
    }, "mt-btn");
    const saveBarCommitBtn = element("button", "Записать", "mt-btn mt-btn--primary");
    saveBarCommitBtn.type = "button";
    saveBarActions.append(saveBarCancelBtn, saveBarCommitBtn);
    saveBar.append(saveBarText, saveBarActions);

    const saveBarError = element("p", "", "product-card-error mt-prod-save-error");
    saveBarError.hidden = true;

    const syncMobileSaveBar = () => {
      const dirty = stagedPurchasePrice !== null || stagedReplAdds.size > 0 || stagedReplRemovals.size > 0;
      saveBar.hidden = !dirty;
      if (!dirty) saveBarError.hidden = true;
      page.mobileHasUnsavedEdits = dirty;
      notifyCardsChange();
    };

    const commitMobileStagedChanges = async () => {
      if (savingMainStaged) return;
      savingMainStaged = true;
      saveBarCommitBtn.disabled = true;
      saveBarCancelBtn.disabled = true;
      saveBarCommitBtn.textContent = "Сохраняем…";
      saveBarError.hidden = true;
      replCtrlRef?.refresh();
      let replUpdated = false;
      let lastReplPayload = null;
      try {
        for (const [targetId, entry] of [...stagedReplRemovals.entries()]) {
          const suffix = entry.removeFromAll ? "?scope=all" : "";
          const payload = await read(
            `/api/nomenclature/products/${encodeURIComponent(productId)}/replacements/${encodeURIComponent(targetId)}${suffix}`,
            page.controller.signal,
            { method: "DELETE" },
          );
          if (page.controller.signal.aborted) return;
          stagedReplRemovals.delete(targetId);
          if (Array.isArray(payload.replacements)) card.replacements = payload.replacements;
          lastReplPayload = payload;
          replUpdated = true;
        }
        for (const [targetId, entry] of [...stagedReplAdds.entries()]) {
          const payload = await read(
            `/api/nomenclature/products/${encodeURIComponent(productId)}/replacements`,
            page.controller.signal,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ targetId, chain: Boolean(entry.chain) }),
            },
          );
          if (page.controller.signal.aborted) return;
          stagedReplAdds.delete(targetId);
          if (Array.isArray(payload.replacements)) card.replacements = payload.replacements;
          lastReplPayload = payload;
          replUpdated = true;
        }
        if (replUpdated && lastReplPayload) {
          if (typeof lastReplPayload.stock === "number" && lastReplPayload.stockDetails) {
            card.stock = lastReplPayload.stock;
            card.stockDetails = lastReplPayload.stockDetails;
            paintStock(card.stock, card.stockDetails, latestIncoming);
          }
          if (card.detailsPending) {
            page.detailsStream?.close();
            if (card.progressiveDetails) loadProgressiveDetails(page);
            else void loadDetails(page);
          }
          replCtrlRef?.clearFeedback();
        }
        if (stagedPurchasePrice !== null) {
          const priceToSave = stagedPurchasePrice;
          const response = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}/purchase-price`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ price: priceToSave }),
            signal: AbortSignal.any([page.controller.signal, AbortSignal.timeout(45_000)]),
          });
          const payload = await response.json().catch(() => null);
          if (page.controller.signal.aborted) return;
          if (!response.ok || !payload?.ok) {
            throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось изменить закупочную цену.");
          }
          stagedPurchasePrice = null;
          if (Array.isArray(payload.prices) && payload.prices.length) card.prices = payload.prices;
          document.dispatchEvent(new CustomEvent("aggregator-product-stock-updated", {
            detail: { productId, purchasePrice: payload.purchasePrice, retailPrice: payload.retailPrice },
          }));
          const docHint = payload.priceDocumentNumber ? ` (Установка цен №${payload.priceDocumentNumber})` : "";
          purchasePriceNotice.textContent = `Закупочная цена обновлена${docHint}.`;
          purchasePriceNotice.className = "product-card-muted mt-prod-purchase-notice";
          purchasePriceNotice.hidden = false;
        }
        page.dirtyList = true;
        page.cardData = card;
        paintPrices();
        replCtrlRef?.refresh();
        syncMobileSaveBar();
      } catch (err) {
        if (!page.controller.signal.aborted) {
          saveBarError.textContent = err?.name === "TimeoutError"
            ? "1С не ответила вовремя. Обновите карточку, чтобы проверить сохранение."
            : err instanceof Error ? err.message : "Не удалось сохранить изменения в 1С.";
          saveBarError.hidden = false;
          paintPrices();
          replCtrlRef?.refresh();
          syncMobileSaveBar();
        }
      } finally {
        savingMainStaged = false;
        saveBarCommitBtn.disabled = false;
        saveBarCancelBtn.disabled = false;
        saveBarCommitBtn.textContent = "Записать";
        if (!page.controller.signal.aborted) replCtrlRef?.refresh();
      }
    };
    saveBarCommitBtn.addEventListener("click", () => void commitMobileStagedChanges());

    const paintAllPricesDrawer = () => {
      allPricesDrawer.replaceChildren();
      if (!allPricesExpanded || !lastResolvedPrices?.allRows?.length) {
        allPricesDrawer.hidden = true;
        return;
      }
      const list = element("div", undefined, "mt-prod-all-prices-list");
      const clientKey = lastResolvedPrices.clientRow ? (lastResolvedPrices.clientRow.typeId ?? lastResolvedPrices.clientRow.name) : null;
      const cashKey = lastResolvedPrices.cashRow ? (lastResolvedPrices.cashRow.typeId ?? lastResolvedPrices.cashRow.name) : null;
      for (const row of lastResolvedPrices.allRows) {
        const key = row.typeId ?? row.name;
        const isClient = Boolean(row.primary && clientKey && key === clientKey);
        const isCash = Boolean(row.primary && cashKey && key === cashKey && cashKey !== clientKey);
        const item = element("div", undefined, `mt-prod-all-price-row${isClient || isCash ? " is-client" : ""}`);
        const left = element("div", undefined, "mt-prod-all-price-row__name");
        left.append(element("span", row.name || "—"));
        if (row.characteristic) left.append(element("span", row.characteristic, "mt-prod-all-price-row__char"));
        if (isClient) left.append(element("span", lastResolvedPrices.hasCashToggle ? "Карта" : "Клиентская", "mt-badge mt-badge--brand"));
        else if (isCash) left.append(element("span", "Наличные", "mt-badge mt-badge--ok"));
        item.append(left, element("span", formatMoneyValue(row), "mt-prod-all-price-row__val"));
        list.append(item);
      }
      allPricesDrawer.append(list);
      allPricesDrawer.hidden = false;
    };

    const allPricesDisclosure = createMobileDisclosure({
      label: "Все цены",
      expanded: false,
      className: "mt-prod-all-prices-btn",
      onToggle: (expanded) => {
        allPricesExpanded = expanded;
        paintAllPricesDrawer();
      },
    });
    pricesHeadTools.append(allPricesDisclosure.el);

    const canConfigurePrice = canConfigureGlobalClientPrice();
    const priceSettingsBtn = button("⚙", (event) => showPriceSettings(page, card, paintPrices, event.currentTarget),
      "mt-icon-btn product-card-price-settings");
    priceSettingsBtn.setAttribute("aria-label", "Настройки клиентской цены");
    priceSettingsBtn.title = "Настроить клиентские цены (Карта / Наличные) для всех";
    pricesHeadTools.append(priceSettingsBtn);
    pricesCardHead.append(pricesHeadTools);

    const pricesHeroHost = element("div", undefined, "mt-prod-price-hero");
    const allPricesDrawer = element("div", undefined, "mt-prod-all-prices-drawer");
    allPricesDrawer.setAttribute("role", "region");
    allPricesDrawer.setAttribute("aria-label", "Все цены");
    allPricesDrawer.hidden = true;

    const canEditPurchasePrice = page.canEdit && Boolean(productId)
      && (!authState?.enabled || authState.user?.isAdmin === true);
    const purchasePriceEditor = element("form", undefined, "product-card-purchase-price-form mt-prod-purchase-form");
    purchasePriceEditor.hidden = true;
    const purchasePriceNotice = element("p", "", "product-card-muted mt-prod-purchase-notice");
    purchasePriceNotice.hidden = true;
    let openPurchaseEditorFn = null;

    if (canEditPurchasePrice) {
      const priceInput = element("input", undefined, "mt-input product-card-purchase-price-input");
      priceInput.type = "number";
      priceInput.step = "0.01";
      priceInput.min = "0.01";
      priceInput.max = "100000000";
      priceInput.inputMode = "decimal";
      priceInput.placeholder = "Закупочная цена";
      priceInput.required = true;
      const savePriceBtn = element("button", "Применить", "mt-btn mt-btn--primary");
      savePriceBtn.type = "submit";
      const cancelPriceBtn = button("Отмена", () => {
        purchasePriceEditor.hidden = true;
        purchasePriceNotice.hidden = true;
      }, "mt-btn");
      const inputRow = element("div", undefined, "product-card-purchase-price-row");
      inputRow.append(priceInput, savePriceBtn, cancelPriceBtn);
      purchasePriceEditor.append(inputRow);
      priceInput.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          purchasePriceEditor.hidden = true;
          purchasePriceNotice.hidden = true;
        }
      });
      purchasePriceEditor.addEventListener("submit", (event) => {
        event.preventDefault();
        if (savingMainStaged) return;
        const numeric = Number(String(priceInput.value ?? "").replace(",", ".").trim());
        if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 100_000_000) {
          purchasePriceNotice.textContent = "Укажите закупочную цену больше нуля.";
          purchasePriceNotice.className = "product-card-error mt-prod-purchase-notice";
          purchasePriceNotice.hidden = false;
          priceInput.focus();
          return;
        }
        const price = Math.round(numeric * 100) / 100;
        const serverRow = findPurchasePriceRow(card);
        const serverAmt = serverRow && typeof serverRow.amount === "number" ? Math.round(serverRow.amount * 100) / 100 : null;
        stagedPurchasePrice = serverAmt !== null && price === serverAmt ? null : price;
        purchasePriceEditor.hidden = true;
        purchasePriceNotice.hidden = true;
        paintPrices();
        syncMobileSaveBar();
      });
      openPurchaseEditorFn = () => {
        if (savingMainStaged) return;
        if (!purchasePriceEditor.hidden) {
          purchasePriceEditor.hidden = true;
          return;
        }
        const found = findPurchasePriceRow(card);
        const currentAmount = stagedPurchasePrice ?? (found && typeof found.amount === "number" && found.amount > 0 ? found.amount : null);
        priceInput.value = currentAmount !== null ? String(currentAmount) : "";
        purchasePriceEditor.hidden = false;
        purchasePriceNotice.textContent = "Сохранится в 1С после нажатия «Записать».";
        purchasePriceNotice.className = "product-card-muted mt-prod-purchase-notice";
        purchasePriceNotice.hidden = false;
        priceInput.focus();
        priceInput.select();
      };
    }

    const paintPrices = () => {
      const resolved = resolveCardPrices(card, getCachedProductCardPricePref());
      lastResolvedPrices = resolved;
      if (!resolved.hasCashToggle) clientPriceMode = "card";
      pricesHeroHost.replaceChildren();
      allPricesDrawer.replaceChildren();

      const totalCount = resolved.allRows.length;
      allPricesDisclosure.el.hidden = totalCount === 0;
      allPricesDisclosure.setLabel("Все цены", totalCount > 0 ? totalCount : null);
      priceSettingsBtn.hidden = !canConfigurePrice || resolved.priceTypes.length === 0;

      const effectivePurchaseAmt = stagedPurchasePrice !== null
        ? stagedPurchasePrice
        : (resolved.purchaseRow?.amount != null ? Number(resolved.purchaseRow.amount) : null);

      if (!resolved.clientRow && !resolved.purchaseRow && stagedPurchasePrice === null) {
        pricesHeroHost.append(element("p", "Цены не заданы", "product-card-muted"));
        allPricesDrawer.hidden = true;
        return;
      }

      if (resolved.clientRow) {
        const isCashMode = resolved.hasCashToggle && clientPriceMode === "cash";
        const activeRow = isCashMode ? resolved.cashRow : resolved.clientRow;
        let activeMarkup = isCashMode ? resolved.cashMarkupPercent : resolved.markupPercent;
        if (stagedPurchasePrice !== null && activeRow?.amount != null && Number(activeRow.amount) > 0 && effectivePurchaseAmt > 0) {
          activeMarkup = Math.round(((Number(activeRow.amount) - effectivePurchaseAmt) / effectivePurchaseAmt) * 100);
        }

        const slot = element("div", undefined, `mt-prod-price-slot mt-prod-price-slot--client${isCashMode ? " is-cash" : ""}`);
        const head = element("div", undefined, "mt-prod-price-slot__head");
        const labelGroup = element("div", undefined, "mt-prod-price-slot__label-group");
        labelGroup.append(element("span", "Клиентская цена", "mt-prod-price-slot__label"));
        if (activeMarkup !== null && Number.isFinite(activeMarkup)) {
          const sign = activeMarkup > 0 ? "+" : "";
          labelGroup.append(element("span", `${sign}${activeMarkup}%`, "mt-badge mt-badge--brand"));
        }
        head.append(labelGroup);

        if (resolved.hasCashToggle) {
          const modeSwitch = element("div", undefined, "mt-prod-price-mode-toggle");
          modeSwitch.setAttribute("role", "group");
          modeSwitch.setAttribute("aria-label", "Способ оплаты для клиентской цены");
          const cardBtn = button("Карта", () => {
            if (clientPriceMode === "card") return;
            clientPriceMode = "card";
            paintPrices();
          }, `mt-prod-price-mode-btn${!isCashMode ? " is-active" : ""}`);
          cardBtn.setAttribute("aria-pressed", String(!isCashMode));
          const cashBtn = button("Наличные", () => {
            if (clientPriceMode === "cash") return;
            clientPriceMode = "cash";
            paintPrices();
          }, `mt-prod-price-mode-btn${isCashMode ? " is-active" : ""}`);
          cashBtn.setAttribute("aria-pressed", String(isCashMode));
          modeSwitch.append(cardBtn, cashBtn);
          head.append(modeSwitch);
        }

        slot.append(
          head,
          element("div", formatMoneyValue(activeRow), "mt-prod-price-slot__value mt-prod-price-slot__value--hero"),
          element("div", activeRow.name || "", "mt-prod-price-slot__sub"),
        );
        pricesHeroHost.append(slot);
      }

      if (resolved.purchaseRow || stagedPurchasePrice !== null) {
        const displayRow = stagedPurchasePrice !== null
          ? { ...(resolved.purchaseRow || { currency: "RUB" }), amount: stagedPurchasePrice }
          : resolved.purchaseRow;
        const slot = element("div", undefined, `mt-prod-price-slot mt-prod-price-slot--purchase${canEditPurchasePrice ? " is-editable" : ""}${stagedPurchasePrice !== null ? " is-staged" : ""}`);
        const head = element("div", undefined, "mt-prod-price-slot__head");
        const pGroup = element("div", undefined, "mt-prod-price-slot__label-group");
        pGroup.append(element("span", "Закупочная цена", "mt-prod-price-slot__label"));
        if (stagedPurchasePrice !== null) pGroup.append(element("span", "Изменена", "mt-badge mt-badge--warn"));
        head.append(pGroup);
        if (canEditPurchasePrice && openPurchaseEditorFn) {
          const tools = element("div", undefined, "mt-prod-price-slot__tools");
          if (stagedPurchasePrice !== null) {
            const undoBtn = button("↩", (ev) => {
              ev.stopPropagation();
              stagedPurchasePrice = null;
              purchasePriceEditor.hidden = true;
              paintPrices();
              syncMobileSaveBar();
            }, "mt-prod-price-edit-btn");
            undoBtn.title = "Отменить изменение закупочной цены";
            undoBtn.setAttribute("aria-label", "Отменить изменение закупочной цены");
            tools.append(undoBtn);
          }
          const editBtn = element("button", undefined, "mt-prod-price-edit-btn");
          editBtn.type = "button";
          editBtn.title = "Изменить закупочную цену";
          editBtn.setAttribute("aria-label", "Изменить закупочную цену");
          editBtn.append(iconSvg(ICONS.edit));
          editBtn.addEventListener("click", (ev) => { ev.stopPropagation(); openPurchaseEditorFn(); });
          tools.append(editBtn);
          head.append(tools);
          slot.addEventListener("click", () => openPurchaseEditorFn());
        }
        slot.append(head, element("div", formatMoneyValue(displayRow), "mt-prod-price-slot__value"));
        if (stagedPurchasePrice !== null && resolved.purchaseRow?.amount != null) {
          slot.append(element("div", `Было: ${formatMoneyValue(resolved.purchaseRow)}`, "mt-prod-price-slot__sub"));
        }
        pricesHeroHost.append(slot);
      }

      paintAllPricesDrawer();
    };
    paintPrices();

    if (!getCachedProductCardPricePref()) {
      void loadProductCardPricePref({ signal: page.controller.signal }).then(() => {
        if (!page.controller.signal.aborted) paintPrices();
      });
    }
    const onGlobalPricePrefChanged = () => {
      if (!page.controller.signal.aborted) paintPrices();
    };
    document.addEventListener("aggregator-product-card-price-pref-changed", onGlobalPricePrefChanged);
    page.controller.signal.addEventListener("abort", () => {
      document.removeEventListener("aggregator-product-card-price-pref-changed", onGlobalPricePrefChanged);
    }, { once: true });

    pricesCard.append(pricesCardHead, pricesHeroHost, purchasePriceEditor, purchasePriceNotice, allPricesDrawer);

    // --- 3B. Остатки Card (clean, NO redundant self-card inside "Оригинал") ---
    const stockCard = element("section", undefined, "mt-card mt-prod-stock-card");
    stockCard.append(element("h3", "Остатки", "mt-prod-card-title"));
    const stockHost = element("div", undefined, "mt-prod-stock-body");
    stockHost.id = "product-card-stock";
    const renderProduct = (row) => {
      const url = row.currentProduct ? page.url : page.related(row);
      return url ? productCardButton(row, url) : row.name;
    };
    const product = { id: productId, name: card.name };
    let incomingUrl;
    if (page.url.startsWith("/api/nomenclature/")) incomingUrl = "/api/nomenclature/incoming";
    else if (card.incomingProof) {
      productUrl.pathname = productUrl.pathname.replace(/\/products\/[^/]+$/, "/incoming");
      productUrl.searchParams.set("grant", card.incomingProof);
      incomingUrl = productUrl.pathname + productUrl.search;
    }
    let latestIncoming = card.incoming ?? null;
    let latestSalesDetails = { monthlySales: card.monthlySales, average: card.average };
    let latestRecommendation = card.recommendation ?? 0;

    const paintStock = (total, details, incomingData = latestIncoming) => {
      renderCardStockBody({
        container: stockHost,
        total,
        details,
        unit: card.unit || "",
        incoming: incomingData,
        incomingUrl,
        incomingPopover,
        productRef: product,
        pageUrl: page.url,
        relatedUrl: page.related,
        renderReplacementLink: renderProduct,
      });
    };
    paintStock(card.stock, card.stockDetails, latestIncoming);
    stockCard.append(stockHost);

    snapshotGrid.append(pricesCard, stockCard);
    main.append(saveBar, saveBarError, photo, snapshotGrid);

    // 4. Quick Daily Actions + Expandable "Операции ▾" (never pushes prices/stock off-screen!)
    const quickPricingPanel = element("div", undefined, "product-card-quick-pricing-host");
    quickPricingPanel.hidden = true;
    let quickPricingInstance = null;
    page.closeQuickPricing = () => {
      if (quickPricingInstance) {
        quickPricingInstance.destroy();
        quickPricingInstance = null;
      }
      quickPricingPanel.replaceChildren();
    };
    const toggleQuickPricing = (triggerBtn) => {
      if (!quickPricingPanel.hidden) {
        page.closeQuickPricing();
        quickPricingPanel.hidden = true;
        triggerBtn?.classList.remove("is-active");
        return;
      }
      quickPricingPanel.hidden = false;
      triggerBtn?.classList.add("is-active");
      page.closeQuickPricing();
      quickPricingInstance = createMiniPricingPanel({
        article: card.article || "",
        brand: card.brand || "",
        onClose: () => {
          page.closeQuickPricing();
          quickPricingPanel.hidden = true;
          triggerBtn?.classList.remove("is-active");
        },
        onBeforeOpenFull: () => {
          if (dialog.open) dialog.close();
        },
        signal: page.controller.signal,
      });
      quickPricingPanel.replaceChildren(quickPricingInstance.element);
    };

    const primaryTools = [];
    if (isBatteryProduct && productId) {
      const b = card.battery;
      const badgeParts = [];
      if (typeof b.inStockSerials === "number") badgeParts.push(`на складе: ${b.inStockSerials}`);
      if (typeof b.withoutSerialStock === "number" && b.withoutSerialStock > 0) badgeParts.push(`без сер.: ${b.withoutSerialStock}`);
      const serialsLabel = badgeParts.length ? `Серийные (${badgeParts.join(", ")})` : "Серийные номера";
      const serialsTrigger = iconButton(serialsLabel, ICONS.battery, () => {
        if (dialog.open) dialog.close();
        openBatteriesForProduct({ productId, productName: card.name || "" });
      }, "mt-btn mt-btn--secondary product-card-battery-serials-trigger");
      primaryTools.push(serialsTrigger);
    }
    if (canQuickPriceAllowed) {
      const pricingTrigger = iconButton("Проценить", ICONS.pricing, () => toggleQuickPricing(pricingTrigger),
        "mt-btn mt-btn--primary product-card-quick-pricing-trigger");
      primaryTools.push(pricingTrigger);
    }
    if (page.canAddToOrder) {
      const addOrderTrigger = iconButton("В заказ", ICONS.addOrder, () => openAddToSupplierOrderDialog(
        { id: productId, name: card.name || "", article: card.article || "" },
        {
          onAdded: () => {
            page.dirtyList = true;
            if (card.progressiveDetails) loadProgressiveDetails(page);
            else void loadDetails(page);
          },
        },
      ), "mt-btn mt-btn--secondary product-card-add-order-trigger");
      addOrderTrigger.title = "Добавить товар в заказ поставщику в 1С";
      primaryTools.push(addOrderTrigger);
    }
    if (canStockAnalogsAllowed) {
      const analogsTrigger = iconButton("Аналоги", ICONS.analogs, () => openStockAnalogsDialog(
        { id: productId, name: card.name || "", article: card.article || "", brand: card.brand || "" },
        {
          trigger: analogsTrigger,
          canLink: canUseNomenclatureActions && card.canEditReplacements !== false,
          onLinked: () => {
            page.dirtyList = true;
            void load(page);
          },
          onOpenProduct: (item) => {
            void openProductCard({ id: item.id, name: item.name, article: item.article }, analogsTrigger);
          },
        },
      ), "mt-btn product-card-stock-analogs-trigger");
      analogsTrigger.title = "Проверить аналоги товара на складе 1С";
      primaryTools.push(analogsTrigger);
    }
    const mobileBarcodesList = Array.isArray(card.barcodes) ? card.barcodes : [];
    const barcodesLabel = mobileBarcodesList.length ? `Штрихкоды (${mobileBarcodesList.length})` : "Штрихкоды";
    const barcodesTrigger = iconButton(barcodesLabel, ICONS.scanner, () => {
      showProductBarcodes(page, card, barcodesTrigger);
    }, "mt-btn product-card-barcodes-trigger");
    barcodesTrigger.title = "Все штрихкоды номенклатуры из 1С";
    primaryTools.push(barcodesTrigger);

    const canShowMobileDocuments = canUseNomenclatureActions && Boolean(productId) && page.url.startsWith("/api/nomenclature/");
    if (canShowMobileDocuments) {
      const docsLabel = page.documentsCache ? `Документы (${page.documentsCache.items.length})` : "Документы";
      const docsTrigger = iconButton(docsLabel, ICONS.documents, () => {
        showProductDocuments(page, card, productId, docsTrigger);
      }, "mt-btn product-card-documents-trigger");
      docsTrigger.title = "Документы по номенклатуре из 1С";
      primaryTools.push(docsTrigger);
    }

    let replacementsSectionEl = null;
    let revealMobileReplacements = null;

    const opsButtons = [];
    if (page.canReceipt) {
      opsButtons.push(iconButton("Оприходовать", ICONS.receipt,
        (ev) => showProductReceipt(page, card, productId, ev.currentTarget),
        "mt-btn product-card-receipt-trigger"));
    }
    if (page.canWriteOff) {
      opsButtons.push(iconButton("Списать", ICONS.writeOff,
        (ev) => showProductWriteOff(page, card, productId, ev.currentTarget),
        "mt-btn mt-btn--danger product-card-writeoff-trigger"));
    }
    if (page.canServiceExpense) {
      opsButtons.push(iconButton("На расходы сервиса", ICONS.serviceExpense,
        (ev) => showProductServiceExpense(page, card, productId, ev.currentTarget),
        "mt-btn product-card-service-expense-trigger"));
    }
    if (canManageReplacements) {
      opsButtons.push(iconButton("Добавить замену", ICONS.analogs,
        () => revealMobileReplacements?.(),
        "mt-btn"));
    }
    if (page.canSplit) {
      opsButtons.push(iconButton("Разделить", ICONS.split,
        (ev) => showProductSplit(page, card, productId, ev.currentTarget),
        "mt-btn product-card-split-trigger"));
    }
    if (page.canMerge) {
      opsButtons.push(iconButton("Объединить", ICONS.merge,
        (ev) => showProductMerge(page, card, productId, ev.currentTarget),
        "mt-btn product-card-merge-trigger"));
    }
    if (canGooglePhoto) {
      const photoLink = element("a", undefined, "mt-btn product-card-google-photo-trigger");
      photoLink.href = googleImageSearchUrl({ article: card.article, brand: card.brand || "" });
      photoLink.target = "_blank";
      photoLink.rel = "noopener noreferrer";
      photoLink.append(iconSvg(ICONS.photo), element("span", "Фото в Google"));
      opsButtons.push(photoLink);
    }

    if (primaryTools.length || opsButtons.length) {
      const actionsBlock = element("div", undefined, "mt-prod-actions-block");
      const actionsRow = element("div", undefined, "mt-prod-actions-row");
      actionsRow.append(...primaryTools);
      let opsDrawer = null;
      if (opsButtons.length) {
        opsDrawer = element("div", undefined, "mt-prod-ops-drawer");
        opsDrawer.hidden = true;
        opsDrawer.append(...opsButtons);
        const opsDisclosure = createMobileDisclosure({
          label: "Операции",
          expanded: false,
          className: "mt-prod-ops-toggle",
          onToggle: (expanded) => { opsDrawer.hidden = !expanded; },
        });
        actionsRow.append(opsDisclosure.el);
      }
      actionsBlock.append(actionsRow);
      if (opsDrawer) actionsBlock.append(opsDrawer);
      main.append(actionsBlock, quickPricingPanel);
    }

    // 5. Oil Specs (only if oil category / has specs)
    const showOilSection = Boolean(card.isOilCategory || isOilCategoryName(card.category) || hasAnyOilSpecs(card.oilSpecs));
    if (showOilSection) {
      main.append(renderOilSpecsSection(card, {
        canEdit: page.canEdit,
        onEdit: (triggerBtn) => showProductEdit(page, card, productId, triggerBtn, { focusOil: true }),
      }));
    }

    // 6. История продаж Card (Visual KPI strip + monthly bar chart + drilldown)
    const salesCard = element("section", undefined, "mt-card mt-prod-sales-card");
    const salesHead = element("div", undefined, "mt-prod-card-head");
    salesHead.append(
      element("h3", "История продаж", "mt-prod-card-title"),
      button("История продаж", (event) => showHistory(page, event.currentTarget), "mt-btn mt-prod-history-btn"),
    );
    const salesContent = element("div", undefined, "mt-prod-sales-body");
    const recommendationContent = element("div", undefined, "mt-prod-sales-rec");
    salesCard.append(salesHead, salesContent, recommendationContent);
    main.append(salesCard);

    // 7. Conditional Sections (HIDDEN completely when empty!)
    if (card.oem.length) {
      main.append(section("OEM-артикулы", table("OEM-артикулы", [
        ["OEM-артикул", (row) => row.article], ["Марка автомобиля", (row) => row.make],
      ], card.oem)));
    }
    if (card.applicability.length) {
      main.append(section("Применяемость", table("Применяемость", [
        ["Марка", (row) => row.make], ["Модель", (row) => row.model], ["Год с", (row) => row.from], ["Год по", (row) => row.to],
        ["Тип кузова", (row) => row.body], ["Код кузова", (row) => row.bodyCode], ["Литраж двигателя", (row) => row.engine],
        ["Код двигателя", (row) => row.engineCode], ["Уточнение", (row) => row.note],
      ], card.applicability)));
    }
    if (canManageReplacements || card.replacements.length) {
      replCtrlRef = buildReplacementsSection(page, card, productId, renderProduct, {
        stagedAdds: stagedReplAdds,
        stagedRemovals: stagedReplRemovals,
        isSaving: () => savingMainStaged,
        onStageChanged: syncMobileSaveBar,
      });
      replacementsSectionEl = replCtrlRef.el;
      replacementsSectionEl.hidden = card.replacements.length === 0 && !canManageReplacements;
      revealMobileReplacements = () => {
        replacementsSectionEl.hidden = false;
        const toggleBtn = replacementsSectionEl.querySelector(".product-card-replacements-toggle");
        if (toggleBtn && toggleBtn.getAttribute("aria-expanded") !== "true") {
          toggleBtn.click();
        }
        replacementsSectionEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
      main.append(replacementsSectionEl);
    }

    const paintSalesViz = () => {
      renderSalesHistoryViz({
        container: salesContent,
        monthlySales: latestSalesDetails.monthlySales,
        average: latestSalesDetails.average,
        stock: card.stock,
        unit: card.unit || "",
        recommendation: latestRecommendation,
      });
    };

    page.paintDetails = (details) => {
      if (details.incoming !== undefined) {
        latestIncoming = details.incoming;
        paintStock(card.stock, card.stockDetails, latestIncoming);
      }
      latestSalesDetails = {
        monthlySales: details.monthlySales,
        average: details.average,
      };
      paintSalesViz();

      photo.replaceChildren();
      if (details.image) {
        const image = element("img", undefined, "product-card-image");
        image.alt = card.name;
        image.src = details.image;
        image.decoding = "async";
        image.addEventListener("error", () => image.remove(), { once: true });
        photo.replaceChildren(image);
      }
    };
    page.detailsStatus = salesContent;
    page.recommendationStatus = recommendationContent;
    page.paintRecommendation = (recAmount) => {
      latestRecommendation = Number(recAmount) || 0;
      recommendationContent.replaceChildren();
      paintSalesViz();
    };
    page.paintDetails(card);
    page.paintRecommendation(card.recommendation);
    page.main = main;
    page.activeView = "main";
    syncToolbarDraftBadges(page);
    if (current === page) changeContent(main);
    else page.suspendedNodes = [main];
  }

  async function loadDetails(page) {
    const url = new URL(page.url, location.origin);
    url.searchParams.set("details", "1");
    page.detailsStatus.replaceChildren(status("Загружаются показатели…"));
    try {
      const details = await read(url, page.controller.signal);
      if (!page.controller.signal.aborted) {
        page.paintDetails(details);
        page.paintRecommendation(details.recommendation);
      }
    } catch (error) {
      if (!page.controller.signal.aborted) {
        page.detailsStatus.replaceChildren(status("Не удалось загрузить показатели и фото.", true),
          button("Повторить загрузку", () => void loadDetails(page)));
      }
    }
  }

  function loadProgressiveDetails(page) {
    const url = new URL(page.url, location.origin);
    url.searchParams.set("details", "stream");
    page.detailsStatus.replaceChildren(status("Загружаются показатели…"));
    page.recommendationStatus.replaceChildren();
    const stream = openSearchStream(url);
    page.detailsStream = stream;
    let receivedDetails = false;
    const fail = () => {
      stream.close();
      if (page.controller.signal.aborted) return;
      const target = receivedDetails ? page.recommendationStatus : page.detailsStatus;
      target.replaceChildren(status(receivedDetails ? "Не удалось завершить расчёт закупки." : "Не удалось загрузить показатели и фото.", true),
        button("Повторить загрузку", () => loadProgressiveDetails(page)));
    };
    stream.onerror = fail;
    stream.onmessage = ({ data }) => {
      if (page.controller.signal.aborted) { stream.close(); return; }
      const event = JSON.parse(data);
      if (event.kind === "details") {
        page.paintDetails(event.data);
        receivedDetails = true;
        page.recommendationStatus.replaceChildren(status("Рассчитывается закупка…"));
      } else if (event.kind === "recommendation") {
        page.paintRecommendation(event.data.recommendation);
        stream.close();
      } else if (event.kind === "error") fail();
    };
  }

  async function load(page, { preserveExistingDom = false } = {}) {
    page.loadingInFlight = true;
    if (current === page && !preserveExistingDom) changeContent(status("Загружается карточка товара…"));
    const loadingOverlay = current === page && !preserveExistingDom
      ? showDocLoadingOverlay(dialog, {
        title: "Открытие карточки товара",
        subtitle: "Загрузка данных из 1С…",
      })
      : null;
    try {
      const card = await read(page.url, page.controller.signal);
      if (page.controller.signal.aborted) return;
      if (preserveExistingDom && !isPageCleanMain(page)) return;
      const savedWinScroll = preserveExistingDom && dialog.classList.contains("product-card--workspace-tab") ? window.scrollY : null;
      const savedDlgScroll = preserveExistingDom && !dialog.classList.contains("product-card--workspace-tab") ? dialog.scrollTop : null;
      render(page, card);
      if (savedWinScroll !== null) {
        requestAnimationFrame(() => window.scrollTo({ top: savedWinScroll, behavior: "instant" }));
      } else if (savedDlgScroll !== null) {
        dialog.scrollTop = savedDlgScroll;
      }
      if (card.detailsPending) {
        if (card.progressiveDetails) loadProgressiveDetails(page);
        else void loadDetails(page);
      }
    } catch (error) {
      if (!page.controller.signal.aborted && !preserveExistingDom) {
        const nodes = [
          status(error.name === "TimeoutError" ? "1С не ответила вовремя." : error.message, true),
          button("Повторить", () => void load(page)),
        ];
        if (current === page) changeContent(...nodes);
        else page.suspendedNodes = nodes;
      }
    } finally {
      loadingOverlay?.close();
      page.loadingInFlight = false;
      page.lastLoadedAt = Date.now();
    }
  }
  const stop = () => {
    destroyPage(current);
  };
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    if (closingForTabSwitch) {
      closingForTabSwitch = false;
      return;
    }
    if (closingForMinimize) {
      closingForMinimize = false;
      openingTrigger?.focus?.({ preventScroll: true });
      openingTrigger = undefined;
      flushDirtyList();
      notifyCardsChange();
      return;
    }
    stop();
    current = undefined;
    content.replaceChildren();
    openingTrigger?.focus?.({ preventScroll: true });
    openingTrigger = undefined;
    flushDirtyList();
    notifyCardsChange();
  });
  return {
    dialog,
    getCardsSnapshot,
    activateCard(url) {
      if (current && current.url === url) {
        if (!dialog.open) showDialogForCurrentMode();
        else notifyCardsChange();
        refreshPageOnFocus(current);
        return;
      }
      restorePage(url);
    },
    restoreSavedCards(savedCards, activeUrl) {
      if (!Array.isArray(savedCards) || !savedCards.length) return;
      let addedLazy = false;
      let activeToOpen = null;
      for (const entry of savedCards.slice(0, 12)) {
        const key = typeof entry?.key === "string" ? entry.key.trim() : "";
        if (!key || !key.startsWith("/api/")) continue;
        if (current?.url === key || suspendedPages.has(key)) continue;
        const title = typeof entry.title === "string" && entry.title.trim() ? entry.title.trim() : "Карточка товара";
        const subtitle = typeof entry.subtitle === "string" ? entry.subtitle.trim() : "";
        if (activeUrl && key === activeUrl) {
          activeToOpen = { key, title, subtitle };
        } else {
          suspendedPages.set(key, {
            url: key,
            title,
            subtitle,
            cardData: { name: title, article: subtitle },
            lazyRestore: true,
          });
          addedLazy = true;
        }
      }
      if (addedLazy) notifyCardsChange();
      if (activeToOpen) {
        openProductCard({ name: activeToOpen.title, article: activeToOpen.subtitle }, null, activeToOpen.key);
      }
    },
    suspendActiveForTabSwitch,
    closeCardByKey,
    exitDesktopHost() {
      if (dialog.classList.contains("product-card--workspace-tab")) {
        if (dialog.open && current) {
          suspendActiveForTabSwitch();
        }
        dialog.classList.remove("product-card--workspace-tab");
        if (dialog.parentElement !== document.body) {
          document.body.append(dialog);
        }
      }
    },
    isIdleMain() {
      return dialog.open && Boolean(current) && current.activeView === "main";
    },
    isHidScanArmed() {
      return dialog.open && Boolean(current) && current.activeView === "main" && typeof current.hidScanHandler === "function";
    },
    consumeHidScan(barcode) {
      if (!this.isHidScanArmed()) return false;
      current.hidScanHandler(barcode);
      return true;
    },
    closeIfIdle() {
      if (!dialog.open || !current || current.activeView !== "main" || hasAnyDraft(current)) return false;
      dialog.close();
      return true;
    },
    open(product, trigger, url) {
      if (dialog.open && current?.url === url) {
        refreshPageOnFocus(current);
        if (dialog.classList.contains("product-card--workspace-tab")) window.scrollTo({ top: 0, behavior: "instant" });
        else { dialog.scrollTop = 0; close.focus(); }
        return;
      }
      if (suspendedPages.has(url)) {
        restorePage(url, trigger);
        return;
      }
      if (current) {
        if (isDesktopTabMode() || hasAnyDraft(current)) {
          suspendPage(current, { addToNomenclatureDock: hasAnyDraft(current) });
        } else {
          destroyPage(current);
        }
        current = undefined;
      }
      const related = url.startsWith("/api/nomenclature/") ? catalogueUrl : (row) => {
        if (!row.id || !row.cardProof) return null;
        const link = new URL(url, location.origin);
        link.pathname = link.pathname.replace(/[^/]+$/, encodeURIComponent(row.id));
        link.searchParams.set("grant", row.cardProof);
        return link.pathname + link.search;
      };
      current = {
        url,
        title: product.name || "Карточка товара",
        initialArticle: product.article || "",
        related,
        controller: new AbortController(),
        activeView: "main",
        scroll: 0,
        subviewScroll: 0,
        drafts: { split: null, merge: null, edit: null, receipt: null, writeOff: null, serviceExpense: null },
        dirtyList: false,
        headerUtilityNodes: [],
      };
      syncHeaderUtility(current);
      heading.textContent = product.name;
      minimizeButton.hidden = !document.getElementById("nomenclature-card-dock");
      const tabMode = showDialogForCurrentMode(trigger);
      if (!tabMode) close.focus();
      else window.scrollTo({ top: 0, behavior: "instant" });
      void load(current).finally(() => notifyCardsChange());
    },
  };
}

export function openProductCard(product, trigger, url = catalogueUrl(product)) {
  view ??= createView();
  view.open(product, trigger, url);
}

export function getDesktopProductCards() {
  return view ? view.getCardsSnapshot() : { activeKey: null, cards: [] };
}

export function restoreDesktopProductCards(savedCards, activeUrl = null) {
  if (!Array.isArray(savedCards) || !savedCards.length) return;
  view ??= createView();
  view.restoreSavedCards(savedCards, activeUrl);
}

export function activateDesktopProductCard(url) {
  view?.activateCard(url);
}

export function suspendActiveDesktopProductCard() {
  return Boolean(view?.suspendActiveForTabSwitch());
}

export function closeDesktopProductCard(url) {
  view?.closeCardByKey(url);
}

export function exitDesktopProductCardHost() {
  view?.exitDesktopHost();
}

export function isProductCardIdleDialog(dialogElement) {
  return Boolean(view && dialogElement === view.dialog && view.isIdleMain());
}

export function isProductCardHidScanArmed() {
  return Boolean(view?.isHidScanArmed());
}

export function consumeProductCardHidScan(barcode) {
  return Boolean(view?.consumeHidScan(barcode));
}

export function closeProductCardIfIdle() {
  return Boolean(view?.closeIfIdle());
}

export function productCardButton(product, url = catalogueUrl(product), beforeOpen) {
  const node = button(product.name, () => {
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed && sel.toString().trim() && (node.contains(sel.anchorNode) || node.contains(sel.focusNode))) {
      return;
    }
    void openProductCard(product, beforeOpen?.() ?? node, url);
  }, "product-card-link");
  node.setAttribute("aria-haspopup", "dialog");
  return node;
}
