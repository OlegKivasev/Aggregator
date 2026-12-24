import { renderStockGroups } from "./stock-details.js?v=split-stock-1";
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
import { openBatteriesForProduct } from "./batteries-ui.js?v=bat-2";
import { getCartStatusForNomenclature } from "./cart-ui.js?v=partial-import-1";
import { renderProductCardPc } from "./product-card-pc-ui.js?v=pc-card-3";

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
  const close = button("Закрыть", () => dialog.close(), "product-card-action product-card-close-trigger");
  close.autofocus = true;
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

  const hasAnyDraft = (page) => Boolean(page?.pcHasUnsavedEdits || (page?.drafts && (page.drafts.split || page.drafts.merge || page.drafts.edit || page.drafts.receipt || page.drafts.writeOff || page.drafts.serviceExpense)));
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
  const syncHeaderUtility = (page) => {
    syncCartBadge(page);
    const usePcMain = Boolean(page && page.pcView && page.activeView === "main" && document.documentElement.classList.contains("desktop-workspace"));
    dialog.classList.toggle("product-card--pc-ui", usePcMain);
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

  function showPriceSettings(page, selection, refresh, trigger) {
    const body = subview(page, "Настройки цен карточки", trigger);
    const form = element("form", undefined, "product-card-price-form");
    const options = [...selection.types].sort((left, right) => left[1].localeCompare(right[1], "ru"));
    const fields = ["Первая цена", "Вторая цена", "Третья цена"].map((title, index) => {
      const label = element("label", title);
      const select = element("select");
      select.append(new Option("Не показывать", ""), ...options.map(([id, name]) => new Option(name, id)));
      select.value = selection.selected[index] ?? "";
      label.append(select);
      form.append(label);
      return select;
    });
    const error = status("Для каждой строки выберите свой вид цены.", true);
    error.hidden = true;
    form.append(error, element("button", "Сохранить", "product-card-action"));
    form.addEventListener("change", () => { error.hidden = true; });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const ids = fields.map((select) => select.value);
      const chosen = ids.filter(Boolean);
      if (new Set(chosen).size !== chosen.length) { error.hidden = false; return; }
      selection.save(ids);
      refresh();
      goBack(page, trigger);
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
    const form = element("form", undefined, "product-card-edit-form");

    const nameField = element("label", undefined, "product-card-edit-field");
    nameField.append(element("span", "Наименование", "product-card-edit-label"));
    const nameInput = element("input");
    nameInput.type = "text";
    nameInput.required = true;
    nameInput.maxLength = 100;
    nameInput.value = card.name || "";
    nameInput.autocomplete = "off";
    nameField.append(nameInput);

    const articleField = element("label", undefined, "product-card-edit-field");
    articleField.append(element("span", "Артикул", "product-card-edit-label"));
    const articleInput = element("input");
    articleInput.type = "text";
    articleInput.maxLength = 50;
    articleInput.value = card.article || "";
    articleInput.autocomplete = "off";
    articleField.append(articleInput);

    let selectedBrandId = card.brandId ?? null;
    let selectedBrandName = card.brand || "";
    let selectedBrandMeta = null;
    let previousBrandName = selectedBrandName;
    const syncNameWithBrand = (nextBrandName) => {
      const updated = formatNameWithBrand(nameInput.value, nextBrandName, previousBrandName, 100);
      if (updated !== nameInput.value) nameInput.value = updated;
      previousBrandName = nextBrandName;
    };
    const brandField = element("div", undefined, "product-card-edit-field");
    brandField.append(element("span", "Бренд", "product-card-edit-label"));
    const brandRow = element("div", undefined, "product-card-brand-row");
    const brandInput = element("input");
    brandInput.type = "search";
    brandInput.maxLength = 100;
    brandInput.autocomplete = "off";
    brandInput.placeholder = "Начните вводить бренд или синоним";
    brandInput.setAttribute("aria-label", "Бренд");
    brandInput.value = selectedBrandName;
    const brandEditBtn = button("Изменить", () => {
      if (!selectedBrandId) return;
      brandCreator.reset();
      brandList.replaceChildren();
      void brandEditor.open(selectedBrandMeta || { id: selectedBrandId, name: selectedBrandName });
    }, "product-card-action product-card-brand-edit");
    brandEditBtn.hidden = !selectedBrandId;
    brandEditBtn.title = "Редактировать выбранный бренд в 1С";
    const brandClear = button("Очистить", () => {
      selectedBrandId = null;
      selectedBrandName = "";
      selectedBrandMeta = null;
      brandInput.value = "";
      brandEditBtn.hidden = true;
      brandClear.hidden = true;
      brandList.replaceChildren();
      brandCreator.reset();
      brandEditor.close();
      syncNameWithBrand("");
      brandStatus.textContent = "Бренд очищен.";
      brandInput.focus();
    }, "product-card-action product-card-brand-clear");
    brandClear.hidden = !selectedBrandId;
    brandRow.append(brandInput, brandEditBtn, brandClear);
    const brandStatus = element("p", "", "product-card-muted product-card-edit-hint");
    const brandList = element("div", undefined, "product-card-brand-list");
    const brandCreator = createInlineBrandCreator({
      getSignal: () => combinedSignal(),
      onCreated: (brand) => {
        selectedBrandId = brand.id;
        selectedBrandName = brand.name;
        selectedBrandMeta = brand;
        brandInput.value = brand.name;
        brandEditBtn.hidden = false;
        brandClear.hidden = false;
        brandEditor.close();
        syncNameWithBrand(brand.name);
        brandStatus.textContent = `Бренд «${brand.name}» создан и выбран.`;
        brandList.replaceChildren();
      },
    });
    const brandEditor = createInlineBrandEditor({
      getSignal: () => combinedSignal(),
      onUpdated: ({ brand, previousName, updatedProductsCount }) => {
        selectedBrandId = brand.id;
        selectedBrandName = brand.name;
        selectedBrandMeta = brand;
        brandInput.value = brand.name;
        brandEditBtn.hidden = false;
        brandClear.hidden = false;
        syncNameWithBrand(brand.name);
        applyBrandRenameToCard(card, brand, previousName);
        if ((previousName && previousName !== brand.name) || updatedProductsCount > 0) {
          page.dirtyList = true;
        }
        brandStatus.textContent = updatedProductsCount > 0
          ? `Бренд «${brand.name}» сохранён. Обновлено товаров: ${updatedProductsCount.toLocaleString("ru-RU")}.`
          : `Бренд «${brand.name}» сохранён.`;
        brandList.replaceChildren();
      },
    });
    brandField.append(brandRow, brandStatus, brandList, brandCreator.triggerButton, brandCreator.panel, brandEditor.panel);

    const categoryField = element("div", undefined, "product-card-edit-field");
    const categoryLabel = element("label", "Категория", "product-card-edit-label");
    categoryLabel.htmlFor = "product-card-edit-category";
    const categoryRow = element("div", undefined, "product-card-category-row");
    const categorySelect = element("select");
    categorySelect.id = "product-card-edit-category";
    categorySelect.append(new Option("Не указана", ""));
    if (card.categoryId && card.category) {
      categorySelect.append(new Option(card.category, card.categoryId));
      categorySelect.value = card.categoryId;
    }
    const rulesBtn = element("button", "⚙", "product-card-action product-card-category-rules-btn");
    rulesBtn.type = "button";
    rulesBtn.title = "Настроить правила автоподбора категорий";
    rulesBtn.setAttribute("aria-label", "Настроить правила автоподбора категорий");
    categoryRow.append(categorySelect, rulesBtn);
    const categoryHint = element("p", "", "product-card-muted product-card-edit-hint");
    const rulesPanel = element("div", undefined, "category-rules-panel");
    rulesPanel.hidden = true;
    categoryField.append(categoryLabel, categoryRow, categoryHint, rulesPanel);

    const autoConfirmBox = element("div", undefined, "category-auto-confirm");
    autoConfirmBox.setAttribute("role", "alertdialog");
    autoConfirmBox.setAttribute("aria-live", "assertive");
    autoConfirmBox.hidden = true;
    const autoConfirmText = element("p", "", "category-auto-confirm-text");
    const autoConfirmActions = element("div", undefined, "category-auto-confirm-actions");
    const autoConfirmYes = element("button", "Да, сохранить", "product-card-action product-card-picker-add");
    autoConfirmYes.type = "button";
    const autoConfirmNo = element("button", "Нет, изменить", "product-card-action");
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

    const actions = element("div", undefined, "product-card-edit-actions");
    const saveBtn = element("button", "Сохранить", "product-card-action product-card-picker-add");
    saveBtn.type = "submit";
    const cancelBtn = button("Отмена", () => goBack(page, trigger, { discardDraft: true }));
    actions.append(cancelBtn, saveBtn);

    const oilEditor = createOilSpecsEditor(card.oilSpecs, { idPrefix: "product-card-edit-oil" });
    const syncOilEditorVisibility = () => {
      const selectedVal = categorySelect.value;
      const selectedLabel = categorySelect.selectedOptions[0]?.textContent || "";
      const matchesInitialOil = Boolean(card.isOilCategory && selectedVal && selectedVal === (card.categoryId ?? ""));
      const visible = matchesInitialOil || isOilCategoryName(selectedLabel) || oilEditor.hasAny() || hasAnyOilSpecs(card.oilSpecs);
      oilEditor.setVisible(visible);
    };
    syncOilEditorVisibility();

    form.append(nameField, articleField, brandField, categoryField, oilEditor.element);
    if (applyReplacementsLabel) form.append(applyReplacementsLabel);
    form.append(autoConfirmBox, editFeedback, actions);
    body.append(form);

    let brandTimer = null;
    let brandController = null;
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
      if (categorySelect.value === matched.categoryId) return;
      const hasOption = [...categorySelect.options].some((opt) => opt.value === matched.categoryId);
      if (!hasOption) {
        if (!categoriesLoaded && matched.categoryName) {
          categorySelect.append(new Option(matched.categoryName, matched.categoryId));
        } else {
          return;
        }
      }
      categorySelect.value = matched.categoryId;
      const matchedLabel = [...categorySelect.options].find((opt) => opt.value === matched.categoryId)?.textContent
        || matched.categoryName;
      autoChangedCategoryId = matched.categoryId;
      autoChangedCategoryName = matchedLabel;
      categoryHint.textContent = `Категория подобрана автоматически: «${matchedLabel}».`;
      hideAutoConfirm();
      syncOilEditorVisibility();
    };

    nameInput.addEventListener("input", () => {
      applyAutoCategoryByName();
    });

    categorySelect.addEventListener("change", () => {
      autoChangedCategoryId = null;
      autoChangedCategoryName = "";
      categoryHint.textContent = "";
      hideAutoConfirm();
      syncOilEditorVisibility();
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

    const editAbort = new AbortController();
    page.drafts.edit = {
      bar,
      body,
      controller: editAbort,
      scroll: 0,
      focusInput: nameInput,
      focusOil: () => oilEditor.focusSae(),
    };
    const combinedSignal = () => AbortSignal.any([page.controller.signal, editAbort.signal]);

    const showEditStatus = (message, isError = false) => {
      editFeedback.textContent = message;
      editFeedback.className = isError ? "product-card-error" : "product-card-muted";
      editFeedback.setAttribute("role", isError ? "alert" : "status");
      editFeedback.hidden = !message;
    };

    const paintBrands = (items) => {
      brandList.replaceChildren();
      if (!items.length) return;
      const fragment = document.createDocumentFragment();
      for (const item of items) {
        const optionBtn = button(item.name, () => {
          selectedBrandId = item.id;
          selectedBrandName = item.name;
          selectedBrandMeta = item;
          brandInput.value = item.name;
          brandEditBtn.hidden = false;
          brandClear.hidden = false;
          brandCreator.reset();
          brandEditor.close();
          syncNameWithBrand(item.name);
          brandStatus.textContent = `Выбран бренд: ${item.name}`;
          brandList.replaceChildren();
        }, "product-card-brand-option" + (item.id === selectedBrandId ? " is-selected" : ""));
        fragment.append(optionBtn);
      }
      brandList.append(fragment);
    };

    const searchBrands = async () => {
      const q = brandInput.value.trim();
      brandController?.abort();
      const ctrl = new AbortController();
      brandController = ctrl;
      brandStatus.textContent = "Ищем бренды в 1С…";
      try {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        const payload = await read(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`,
          AbortSignal.any([combinedSignal(), ctrl.signal]));
        if (ctrl.signal.aborted || current !== page) return;
        const items = Array.isArray(payload?.items) ? payload.items : [];
        brandStatus.textContent = items.length ? `Найдено брендов: ${items.length}` : "Бренды не найдены.";
        paintBrands(items);
        brandCreator.syncQuery(q, items);
      } catch (error) {
        if (ctrl.signal.aborted || current !== page) return;
        brandStatus.textContent = error instanceof Error ? error.message : "Не удалось загрузить бренды.";
        brandList.replaceChildren();
      }
    };

    brandInput.addEventListener("input", () => {
      clearTimeout(brandTimer);
      const q = brandInput.value.trim();
      if (!q) {
        selectedBrandId = null;
        selectedBrandName = "";
        selectedBrandMeta = null;
        brandEditBtn.hidden = true;
        brandClear.hidden = true;
        brandEditor.close();
      } else if (q !== selectedBrandName) {
        selectedBrandId = null;
        selectedBrandMeta = null;
        brandEditBtn.hidden = true;
        brandClear.hidden = true;
        brandEditor.close();
      }
      brandTimer = setTimeout(() => void searchBrands(), q ? 250 : 0);
    });
    brandInput.addEventListener("focus", () => {
      if (!brandList.childElementCount) void searchBrands();
    });

    editAbort.signal.addEventListener("abort", () => {
      clearTimeout(brandTimer);
      brandController?.abort();
      brandEditor.close();
    }, { once: true });

    // Load categories list and auto-category rules asynchronously (cached after first load).
    categoryHint.textContent = cachedCategories ? "" : "Загружаем список категорий…";
    void loadCategories(combinedSignal()).then((items) => {
      if (editAbort.signal.aborted || current !== page) return;
      categoriesLoaded = true;
      const currentVal = categorySelect.value;
      categorySelect.replaceChildren(new Option("Не указана", ""));
      for (const item of items) {
        categorySelect.append(new Option(item.name, item.id));
      }
      if (currentVal && !items.some((item) => item.id === currentVal) && card.category) {
        categorySelect.append(new Option(card.category, currentVal));
      }
      categorySelect.value = currentVal;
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
            categoryId: categorySelect.value || null,
            applyNameToReplacements: Boolean(applyReplacementsInput?.checked),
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
      categorySelect.focus();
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
      if (autoChangedCategoryId && categorySelect.value === autoChangedCategoryId) {
        const displayName = autoChangedCategoryName
          || [...categorySelect.options].find((opt) => opt.value === autoChangedCategoryId)?.textContent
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

  function buildReplacementsSection(page, card, productId, renderProduct, onUpdated) {
    const editable = hasNomenclatureAccess() && card.canEditReplacements === true;
    let rows = [...card.replacements];
    let confirmingId = null;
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

    const existingIds = () => new Set(rows.map((item) => item.id));

    const paintPickerResults = () => {
      if (!pickerList) return;
      pickerList.replaceChildren();
      if (!searchResults.length) return;
      const present = existingIds();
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
          control = button("Добавить", () => void addReplacement(candidate, control), "product-card-action product-card-picker-add");
          control.disabled = busy;
        }
        item.append(infoBtn, control);
        fragment.append(item);
      }
      pickerList.append(fragment);
    };

    const listHost = element("div", undefined, "product-card-replacements-list");

    const paintTable = () => {
      countBadge.textContent = rows.length ? String(rows.length) : "";
      countBadge.hidden = !rows.length;
      if (!rows.length) {
        listHost.replaceChildren(element("p",
          editable ? "Взаимозаменяемых товаров пока нет. Нажмите «Добавить товар», чтобы связать позиции в обе стороны." : "Нет данных",
          "product-card-muted"));
        paintPickerResults();
        return;
      }
      const columns = [
        ["Наименование", renderProduct],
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
          if (confirmingId === row.id) {
            const promptWrap = element("div", undefined, "product-card-replacement-confirm");
            const promptLabel = element("span", "Удалить у всех или только у этого?", "product-card-replacement-confirm__label");
            const oneBtn = button("Только у этого", () => void removeReplacement(row, false), "product-card-action product-card-danger");
            oneBtn.disabled = busy;
            const allBtn = button("У всех товаров", () => void removeReplacement(row, true), "product-card-action product-card-danger-strong");
            allBtn.disabled = busy;
            const cancelBtn = button("Отмена", () => { confirmingId = null; paintTable(); }, "product-card-action");
            cancelBtn.disabled = busy;
            promptWrap.append(promptLabel, oneBtn, allBtn, cancelBtn);
            cell.append(promptWrap);
            return cell;
          }
          const removeBtn = button("×", () => {
            if (busy) return;
            confirmingId = row.id;
            paintTable();
          }, "product-card-replacement-remove");
          removeBtn.disabled = busy;
          removeBtn.setAttribute("aria-label", `Удалить связь с ${row.name}`);
          removeBtn.title = "Удалить связь в обе стороны";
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

    const addReplacement = async (candidate, triggerBtn) => {
      if (busy) return;
      busy = true;
      confirmingId = null;
      if (triggerBtn) triggerBtn.textContent = "Добавляем…";
      paintTable();
      showFeedback(`Связываем с «${candidate.name}»…`);
      try {
        const payload = await read(`/api/nomenclature/products/${encodeURIComponent(productId)}/replacements`, page.controller.signal, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetId: candidate.id, chain: Boolean(chainInput?.checked) }),
        });
        if (current !== page || page.controller.signal.aborted) return;
        rows = Array.isArray(payload.replacements) ? payload.replacements : rows;
        card.replacements = rows;
        page.dirtyList = true;
        onUpdated(payload);
        const message = chainInput?.checked && Number.isSafeInteger(payload.linkedCount) && payload.linkedCount > 2
          ? `Товар «${candidate.name}» добавлен. Объединены связи всей группы (${payload.linkedCount} поз.) в обе стороны.`
          : `Товар «${candidate.name}» добавлен. Связь сохранена в обе стороны.`;
        showFeedback(message);
      } catch (error) {
        if (current !== page || page.controller.signal.aborted) return;
        showFeedback(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Обновите карточку, чтобы проверить связи."
          : error instanceof Error ? error.message : "Не удалось добавить взаимозаменяемый товар.", true);
      } finally {
        busy = false;
        if (current === page && !page.controller.signal.aborted) paintTable();
      }
    };

    const addReplacementByBarcode = async (barcode) => {
      if (busy) return;
      busy = true;
      confirmingId = null;
      paintTable();
      showFeedback(`Ищем и добавляем товар по штрихкоду «${barcode}»…`);
      try {
        const payload = await read(`/api/nomenclature/products/${encodeURIComponent(productId)}/replacements`, page.controller.signal, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ barcode, chain: Boolean(chainInput?.checked) }),
        });
        if (current !== page || page.controller.signal.aborted) return;
        rows = Array.isArray(payload.replacements) ? payload.replacements : rows;
        card.replacements = rows;
        page.dirtyList = true;
        onUpdated(payload);
        const addedName = payload.addedProduct?.name || barcode;
        const message = chainInput?.checked && Number.isSafeInteger(payload.linkedCount) && payload.linkedCount > 2
          ? `Товар «${addedName}» добавлен по штрихкоду. Объединены связи всей группы (${payload.linkedCount} поз.) в обе стороны.`
          : `Товар «${addedName}» добавлен по штрихкоду. Связь сохранена в обе стороны.`;
        showFeedback(message);
      } catch (error) {
        if (current !== page || page.controller.signal.aborted) return;
        if (error?.status === 409 && Array.isArray(error.payload?.candidates) && error.payload.candidates.length > 0) {
          picker.hidden = false;
          if (toggleButton) {
            toggleButton.setAttribute("aria-expanded", "true");
            toggleButton.textContent = "Скрыть поиск";
          }
          searchResults = error.payload.candidates;
          if (pickerStatus) {
            pickerStatus.textContent = `По штрихкоду «${barcode}» найдено несколько товаров (${searchResults.length}). Выберите нужный.`;
            pickerStatus.className = "product-card-muted product-card-picker-status";
          }
          paintPickerResults();
          showFeedback("");
        } else {
          showFeedback(error?.name === "TimeoutError"
            ? "1С не ответила вовремя. Обновите карточку, чтобы проверить связи."
            : error instanceof Error ? error.message : "Не удалось добавить товар по штрихкоду.", true);
        }
      } finally {
        busy = false;
        if (current === page && !page.controller.signal.aborted) paintTable();
      }
    };

    const removeReplacement = async (row, removeFromAll = false) => {
      if (busy) return;
      busy = true;
      paintTable();
      showFeedback(removeFromAll
        ? `Удаляем «${row.name}» из взаимозаменяемых у всех товаров…`
        : `Удаляем связь с «${row.name}»…`);
      try {
        const suffix = removeFromAll ? "?scope=all" : "";
        const payload = await read(
          `/api/nomenclature/products/${encodeURIComponent(productId)}/replacements/${encodeURIComponent(row.id)}${suffix}`,
          page.controller.signal,
          { method: "DELETE" },
        );
        if (current !== page || page.controller.signal.aborted) return;
        confirmingId = null;
        rows = Array.isArray(payload.replacements) ? payload.replacements : rows;
        card.replacements = rows;
        page.dirtyList = true;
        onUpdated(payload);
        if (removeFromAll) {
          const countPart = typeof payload.removedCount === "number" ? ` (удалено связей: ${payload.removedCount})` : "";
          showFeedback(`Товар «${row.name}» удалён из взаимозаменяемых у всех товаров${countPart}.`);
        } else {
          showFeedback(`Связь с «${row.name}» удалена только у этого товара.`);
        }
      } catch (error) {
        if (current !== page || page.controller.signal.aborted) return;
        confirmingId = null;
        showFeedback(error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Обновите карточку, чтобы проверить связи."
          : error instanceof Error ? error.message : "Не удалось удалить взаимозаменяемый товар.", true);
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
      headActions.append(hidScanBtn, scanBtn, toggleButton);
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
    return container;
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
    const offers = element("div", undefined, "product-card-column");
    const brandFact = page.canEdit && card.brandId && card.brand
      ? (() => {
        const trigger = button(`${card.brand} ✎`, () => showBrandEdit(page, card, card.brandId, card.brand, trigger),
          "product-card-link product-card-brand-edit-link");
        trigger.title = "Редактировать бренд в 1С";
        trigger.setAttribute("aria-label", `Редактировать бренд ${card.brand}`);
        return trigger;
      })()
      : card.brand;
    const identity = facts([["Категория", card.category], ["Бренд", brandFact], ["Артикул", card.article]]);
    identity.classList.add("product-card-identity");
    const stock = element("div", undefined, "stock-detail-groups");
    stock.id = "product-card-stock";
    const renderProduct = (row) => {
      const url = row.currentProduct ? page.url : page.related(row);
      return url ? productCardButton(row, url) : row.name;
    };
    const unit = (count) => [quantity.format(count), card.unit].filter(Boolean).join(" ");
    const stockTotal = element("p", unit(card.stock), "product-card-stock-total");
    const paintStock = (total, details) => {
      stockTotal.textContent = unit(total);
      renderStockGroups(stock, { name: card.name, article: card.article, currentProduct: true }, details, renderProduct);
    };
    paintStock(card.stock, card.stockDetails);
    const availability = section("Остатки", stockTotal, stock);
    const incomingContent = element("div");
    availability.append(incomingContent);
    const product = { id: productId, name: card.name };
    let incomingUrl;
    if (page.url.startsWith("/api/nomenclature/")) incomingUrl = "/api/nomenclature/incoming";
    else if (card.incomingProof) {
      productUrl.pathname = productUrl.pathname.replace(/\/products\/[^/]+$/, "/incoming");
      productUrl.searchParams.set("grant", card.incomingProof);
      incomingUrl = productUrl.pathname + productUrl.search;
    }
    const salesContent = element("div");
    const recommendationContent = element("div");
    const sales = section("Продажи и закупка", salesContent, recommendationContent,
      button("История продаж", (event) => showHistory(page, event.currentTarget)));
    const showOilSection = Boolean(card.isOilCategory || isOilCategoryName(card.category) || hasAnyOilSpecs(card.oilSpecs));
    if (showOilSection) {
      offers.append(
        identity,
        renderOilSpecsSection(card, {
          canEdit: page.canEdit,
          onEdit: (triggerBtn) => showProductEdit(page, card, productId, triggerBtn, { focusOil: true }),
        }),
        availability,
        sales,
      );
    } else {
      offers.append(identity, availability, sales);
    }

    const catalog = element("div", undefined, "product-card-column");
    const photo = element("div", undefined, "product-card-photo");
    const priceSelection = cardPriceSelection(card, page.url);
    const priceTable = element("div");
    const paintPrices = () => {
      const currentSelection = cardPriceSelection(card, page.url);
      priceTable.replaceChildren(table("Основные цены", priceColumns, currentSelection.rows()));
    };
    paintPrices();
    const priceActions = element("div", undefined, "product-card-price-actions");
    const canEditPurchasePrice = page.canEdit && Boolean(productId)
      && (!authState?.enabled || authState.user?.isAdmin === true);
    const purchasePriceEditor = element("form", undefined, "product-card-purchase-price-form");
    purchasePriceEditor.hidden = true;
    const purchasePriceNotice = element("p", "", "product-card-muted");
    purchasePriceNotice.hidden = true;
    if (canEditPurchasePrice) {
      const findPurchaseAmount = () => {
        const rows = Array.isArray(card.prices) ? card.prices : [];
        const defaultId = Array.isArray(card.defaultPriceTypes) ? card.defaultPriceTypes[0] : null;
        const found = (defaultId && (rows.find((r) => r && r.primary && r.typeId === defaultId) || rows.find((r) => r && r.typeId === defaultId)))
          || rows.find((r) => r && r.primary && /закупоч/i.test(String(r.name ?? "")))
          || rows.find((r) => r && /закупоч/i.test(String(r.name ?? "")));
        return found && typeof found.amount === "number" && found.amount > 0 ? String(found.amount) : "";
      };
      const priceInput = element("input", undefined, "product-card-purchase-price-input");
      priceInput.type = "number";
      priceInput.step = "0.01";
      priceInput.min = "0.01";
      priceInput.max = "100000000";
      priceInput.inputMode = "decimal";
      priceInput.placeholder = "Закупочная цена";
      priceInput.required = true;
      const savePriceBtn = element("button", "Сохранить", "product-card-action product-card-action-primary");
      savePriceBtn.type = "submit";
      const cancelPriceBtn = button("Отмена", () => {
        if (savingPurchasePrice) return;
        purchasePriceEditor.hidden = true;
        purchasePriceNotice.hidden = true;
      });
      const inputRow = element("div", undefined, "product-card-purchase-price-row");
      inputRow.append(priceInput, savePriceBtn, cancelPriceBtn);
      purchasePriceEditor.append(inputRow);
      let savingPurchasePrice = false;
      priceInput.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !savingPurchasePrice) {
          event.preventDefault();
          purchasePriceEditor.hidden = true;
          purchasePriceNotice.hidden = true;
        }
      });
      purchasePriceEditor.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (savingPurchasePrice) return;
        const numeric = Number(String(priceInput.value ?? "").replace(",", ".").trim());
        if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 100_000_000) {
          purchasePriceNotice.textContent = "Укажите закупочную цену больше нуля.";
          purchasePriceNotice.className = "product-card-error";
          purchasePriceNotice.hidden = false;
          priceInput.focus();
          return;
        }
        const price = Math.round(numeric * 100) / 100;
        savingPurchasePrice = true;
        priceInput.disabled = true;
        savePriceBtn.disabled = true;
        cancelPriceBtn.disabled = true;
        purchasePriceNotice.textContent = "Сохраняем закупочную цену в 1С…";
        purchasePriceNotice.className = "product-card-muted";
        purchasePriceNotice.hidden = false;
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
          purchasePriceEditor.hidden = true;
          const docHint = payload.priceDocumentNumber ? ` (Установка цен №${payload.priceDocumentNumber})` : "";
          purchasePriceNotice.textContent = `Закупочная цена обновлена${docHint}.`;
          purchasePriceNotice.className = "product-card-muted";
          purchasePriceNotice.hidden = false;
        } catch (error) {
          if (page.controller.signal.aborted) return;
          purchasePriceNotice.textContent = error?.name === "TimeoutError"
            ? "1С не ответила вовремя. Проверьте «Установку цен» в 1С."
            : error instanceof Error ? error.message : "Не удалось изменить закупочную цену.";
          purchasePriceNotice.className = "product-card-error";
          purchasePriceNotice.hidden = false;
        } finally {
          savingPurchasePrice = false;
          priceInput.disabled = false;
          savePriceBtn.disabled = false;
          cancelPriceBtn.disabled = false;
        }
      });
      priceActions.append(button("Изменить закупочную", () => {
        if (!purchasePriceEditor.hidden) {
          purchasePriceEditor.hidden = true;
          return;
        }
        priceInput.value = findPurchaseAmount();
        purchasePriceEditor.hidden = false;
        purchasePriceNotice.hidden = true;
        priceInput.focus();
        priceInput.select();
      }));
    }
    const prices = section("Цены", priceTable, purchasePriceEditor, purchasePriceNotice, priceActions);
    if (card.prices.length) {
      priceActions.append(button("Все цены", (event) => {
        const body = subview(page, "Все цены", event.currentTarget);
        body.append(table("Все цены", [...priceColumns, ["Характеристика", (row) => row.characteristic]], card.prices));
      }));
    }
    if (priceSelection.types.size) {
      const settings = button("⚙", (event) => showPriceSettings(page, priceSelection, paintPrices, event.currentTarget),
        "product-card-action product-card-price-settings");
      settings.setAttribute("aria-label", "Настройки цен");
      settings.title = "Настройки цен";
      priceActions.append(settings);
    }
    catalog.append(photo, prices);
    if (card.oem.length) catalog.append(section("OEM-артикулы", table("OEM-артикулы", [
      ["OEM-артикул", (row) => row.article], ["Марка автомобиля", (row) => row.make],
    ], card.oem)));
    const grid = element("div", undefined, "product-card-grid");
    grid.append(offers, catalog);
    const main = element("div", undefined, "product-card-main");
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

    // Quiet icon-only header utility actions (Редактировать + Фото Google)
    const utilityNodes = [];
    if (page.canEdit) {
      const editIconBtn = element("button", undefined, "product-card-action product-card-icon-btn product-card-edit-trigger");
      editIconBtn.type = "button";
      editIconBtn.title = "Редактировать карточку товара";
      editIconBtn.setAttribute("aria-label", "Редактировать карточку товара");
      editIconBtn.append(iconSvg(ICONS.edit));
      editIconBtn.addEventListener("click", () => showProductEdit(page, card, productId, editIconBtn));
      utilityNodes.push(editIconBtn);
    }
    if (canGooglePhoto) {
      const photoIconLink = element("a", undefined, "product-card-action product-card-icon-btn product-card-google-photo-trigger");
      photoIconLink.href = googleImageSearchUrl({ article: card.article, brand: card.brand || "" });
      photoIconLink.target = "_blank";
      photoIconLink.rel = "noopener noreferrer";
      photoIconLink.title = "Фото в Google Картинках";
      photoIconLink.setAttribute("aria-label", "Фото в Google Картинках");
      photoIconLink.append(iconSvg(ICONS.photo));
      utilityNodes.push(photoIconLink);
    }
    page.headerUtilityNodes = utilityNodes;
    syncHeaderUtility(page);

    const canQuickPriceAllowed = canQuickPrice && canUseMiniPricing();
    const canStockAnalogsAllowed = Boolean(card.article?.trim()) && canCheckStockAnalogs();
    const authUser = window.aggregatorAuthState?.user;
    const canOpenBatteryRegistry = !authUser || Boolean(authUser.isAdmin || authUser.permissions?.includes("nomenclature"));
    const isBatteryProduct = Boolean(card.battery?.isBattery) && canOpenBatteryRegistry;
    const hasAnyTool = isBatteryProduct || page.canReceipt || page.canWriteOff || page.canServiceExpense
      || page.canAddToOrder || canQuickPriceAllowed || canStockAnalogsAllowed || page.canSplit || page.canMerge;
    if (hasAnyTool) {
      const toolbar = element("div", undefined, "product-card-toolbar");
      toolbar.setAttribute("role", "toolbar");
      toolbar.setAttribute("aria-label", "Действия с карточкой");

      const appendGroup = (buttons, extraClass = "") => {
        if (!buttons.length) return;
        const group = element("div", undefined, `product-card-toolbar-group${extraClass ? ` ${extraClass}` : ""}`);
        group.append(...buttons);
        toolbar.append(group);
      };

      // Tier 1: Закупка и проценка (главные ежедневные действия)
      const primaryTools = [];
      if (isBatteryProduct && productId) {
        const b = card.battery;
        const badgeParts = [];
        if (typeof b.inStockSerials === "number") badgeParts.push(`на складе: ${b.inStockSerials}`);
        if (typeof b.withoutSerialStock === "number" && b.withoutSerialStock > 0) badgeParts.push(`без сер.: ${b.withoutSerialStock}`);
        const serialsLabel = badgeParts.length
          ? `Серийные номера (${badgeParts.join(", ")})`
          : "Серийные номера";
        const serialsTrigger = iconButton(
          serialsLabel,
          ICONS.battery,
          () => {
            if (dialog.open) dialog.close();
            openBatteriesForProduct({ productId, productName: card.name || "" });
          },
          "product-card-action product-card-tool product-card-tool--accent product-card-battery-serials-trigger",
        );
        serialsTrigger.title = "Открыть серийные номера и остатки по этому аккумулятору";
        primaryTools.push(serialsTrigger);
      }
      if (canQuickPriceAllowed) {
        const pricingTrigger = iconButton(
          "Проценить",
          ICONS.pricing,
          () => toggleQuickPricing(pricingTrigger),
          "product-card-action product-card-tool product-card-tool--accent product-card-quick-pricing-trigger",
        );
        pricingTrigger.title = "Быстро проценить товар по артикулу у поставщиков";
        primaryTools.push(pricingTrigger);
      }
      if (canStockAnalogsAllowed) {
        const analogsTrigger = iconButton(
          "Аналоги на складе",
          ICONS.analogs,
          () => openStockAnalogsDialog(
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
          ),
          "product-card-action product-card-tool product-card-tool--primary product-card-stock-analogs-trigger",
        );
        analogsTrigger.title = "Проверить аналоги товара в проценке и найти их на складе 1С";
        primaryTools.push(analogsTrigger);
      }
      if (page.canAddToOrder) {
        const addOrderTrigger = iconButton(
          "В заказ поставщику",
          ICONS.addOrder,
          () => openAddToSupplierOrderDialog(
            { id: productId, name: card.name || "", article: card.article || "" },
            {
              onAdded: () => {
                page.dirtyList = true;
                if (card.progressiveDetails) loadProgressiveDetails(page);
                else void loadDetails(page);
              },
            },
          ),
          "product-card-action product-card-tool product-card-tool--primary product-card-add-order-trigger",
        );
        addOrderTrigger.title = "Добавить товар в заказ поставщику в 1С";
        primaryTools.push(addOrderTrigger);
      }
      appendGroup(primaryTools, "product-card-toolbar-group--primary");

      // Tier 2: Складские операции (семантически разделены цветом и иконками)
      const stockTools = [];
      if (page.canReceipt) {
        const receiptTrigger = iconButton(
          "Оприходовать",
          ICONS.receipt,
          () => showProductReceipt(page, card, productId, receiptTrigger),
          "product-card-action product-card-tool product-card-tool--positive product-card-receipt-trigger",
        );
        receiptTrigger.title = "Оформить документ «Оприходование запасов» в 1С";
        stockTools.push(receiptTrigger);
      }
      if (page.canWriteOff) {
        const writeOffTrigger = iconButton(
          "Списать",
          ICONS.writeOff,
          () => showProductWriteOff(page, card, productId, writeOffTrigger),
          "product-card-action product-card-tool product-card-tool--danger product-card-writeoff-trigger",
        );
        writeOffTrigger.title = "Списать товар с выбором причины (по умолчанию — Брак)";
        stockTools.push(writeOffTrigger);
      }
      if (page.canServiceExpense) {
        const serviceTrigger = iconButton(
          "На расходы сервиса",
          ICONS.serviceExpense,
          () => showProductServiceExpense(page, card, productId, serviceTrigger),
          "product-card-action product-card-tool product-card-tool--service product-card-service-expense-trigger",
        );
        serviceTrigger.title = "Переместить товар на расходы сервиса (Перемещение запасов → Списание на расходы)";
        stockTools.push(serviceTrigger);
      }
      appendGroup(stockTools, "product-card-toolbar-group--stock");

      // Tier 3: Обслуживание карточек (второстепенные операции)
      const cardTools = [];
      if (page.canSplit) {
        const splitTrigger = iconButton(
          "Разделить",
          ICONS.split,
          () => showProductSplit(page, card, productId, splitTrigger),
          "product-card-action product-card-tool product-card-tool--ghost product-card-split-trigger",
        );
        splitTrigger.title = "Разделить остатки разных брендов по отдельным карточкам";
        cardTools.push(splitTrigger);
      }
      if (page.canMerge) {
        const mergeTrigger = iconButton(
          "Объединить",
          ICONS.merge,
          () => showProductMerge(page, card, productId, mergeTrigger),
          "product-card-action product-card-tool product-card-tool--ghost product-card-merge-trigger",
        );
        mergeTrigger.title = "Объединить дубликаты в одну карточку номенклатуры";
        cardTools.push(mergeTrigger);
      }
      appendGroup(cardTools, "product-card-toolbar-group--catalog");

      main.append(toolbar, quickPricingPanel);
    }
    const effectiveNotice = noticeText || page.pendingNotice || "";
    page.pendingNotice = "";
    if (effectiveNotice) {
      const banner = element("p", effectiveNotice, "product-card-replacements-feedback product-card-replacements-notice");
      banner.setAttribute("role", "status");
      main.append(banner);
    }
    main.append(grid);
    if (card.applicability.length) main.append(section("Применяемость", table("Применяемость", [
      ["Марка", (row) => row.make], ["Модель", (row) => row.model], ["Год с", (row) => row.from], ["Год по", (row) => row.to],
      ["Тип кузова", (row) => row.body], ["Код кузова", (row) => row.bodyCode], ["Литраж двигателя", (row) => row.engine],
      ["Код двигателя", (row) => row.engineCode], ["Уточнение", (row) => row.note],
    ], card.applicability)));
    const canManageReplacements = canUseNomenclatureActions && card.canEditReplacements === true;
    if (canManageReplacements || card.replacements.length) {
      main.append(buildReplacementsSection(page, card, productId, renderProduct, (updated) => {
        if (typeof updated.stock === "number" && updated.stockDetails) {
          card.stock = updated.stock;
          card.stockDetails = updated.stockDetails;
          paintStock(card.stock, card.stockDetails);
        }
        if (card.detailsPending) {
          page.detailsStream?.close();
          if (card.progressiveDetails) loadProgressiveDetails(page);
          else void loadDetails(page);
        }
      }));
    }
    page.paintDetails = (details) => {
      incomingContent.replaceChildren();
      const incoming = Object.entries(details.incoming ?? {}).filter(([, value]) => value > 0);
      if (incoming.length) incomingContent.append(facts(incoming.map(([side, value]) => {
        const label = side === "original" ? "К поступлению · оригинал" : "К поступлению · замены";
        if (!incomingUrl) return [label, unit(value)];
        const trigger = button(unit(value), (event) =>
          incomingPopover.open(trigger, product, event, incomingUrl, (row) => row.id === product.id ? page.url : page.related(row)),
        "nomenclature-incoming-button");
        trigger.dataset.incomingSide = side;
        trigger.setAttribute("aria-label", `${label}, ${unit(value)}`);
        trigger.setAttribute("aria-haspopup", "dialog");
        trigger.setAttribute("aria-controls", incomingPopover.id);
        trigger.setAttribute("aria-expanded", "false");
        return [label, trigger];
      })));
      salesContent.replaceChildren();
      if (details.monthlySales?.length) salesContent.append(facts(details.monthlySales.map((row) => {
        const title = month.format(new Date(row.month + "-01T00:00:00Z"));
        return [title.charAt(0).toLocaleUpperCase("ru-RU") + title.slice(1), unit(row.quantity)];
      })));
      if (details.average !== null) salesContent.append(facts([
        ["В среднем за месяц", unit(Math.sign(details.average) * Math.ceil(Math.abs(details.average)))],
      ]));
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
    page.paintRecommendation = (amount) => {
      recommendationContent.replaceChildren();
      if (amount > 0) {
        const row = facts([["Рекомендованная закупка", unit(amount)]]);
        row.classList.add("product-card-recommendation");
        recommendationContent.append(row);
      }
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

  async function load(page) {
    if (current === page) changeContent(status("Загружается карточка товара…"));
    try {
      const card = await read(page.url, page.controller.signal);
      if (page.controller.signal.aborted) return;
      render(page, card);
      if (card.detailsPending) {
        if (card.progressiveDetails) loadProgressiveDetails(page);
        else void loadDetails(page);
      }
    } catch (error) {
      if (!page.controller.signal.aborted) {
        const nodes = [
          status(error.name === "TimeoutError" ? "1С не ответила вовремя." : error.message, true),
          button("Повторить", () => void load(page)),
        ];
        if (current === page) changeContent(...nodes);
        else page.suspendedNodes = nodes;
      }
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
      openingTrigger?.focus({ preventScroll: true });
      openingTrigger = undefined;
      flushDirtyList();
      notifyCardsChange();
      return;
    }
    stop();
    current = undefined;
    content.replaceChildren();
    openingTrigger?.focus({ preventScroll: true });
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
