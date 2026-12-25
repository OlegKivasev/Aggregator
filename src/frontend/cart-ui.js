import { escapeHtml, formatArticle, formatBrand, formatPrice } from "./result-formatting.js";
import { googleImageSearchUrl } from "./product-row-actions.js";
import { formatDeliveryDate } from "./supplier-search-summary.js";
import { hasOfferDeliveryWarning } from "./order-notices.js";
import { supplierNames, orderReceiptCard, partKomReceiptNode, forumAutoReceiptNode, supplierOrderReceiptNode } from "./order-receipts.js";
import { setupCartTabs } from "./cart-tabs-ui.js?v=cart-actions-1";
import { createCartToast } from "./cart-toast.js";
import { createOrderCopyControls } from "./order-copy.js?v=dg-so-2";
import { latestDeliveryDay } from "./order-date-formatting.js";
import { confirmAutopiterCartAdd } from "./autopiter-return-memo.js?v=edit-scan-2";
import { matchProductWarnings, renderWarningBadgeHtml } from "./product-warnings.js";
import { canonicalArticleKey, compactArticleKey } from "./article-variants.js?v=art-var-2";
import { getPricingAccess } from "./pricing-access.js";

const maximumQuantity = (result) => Number.isFinite(result.quantity) ? Math.min(1_000_000, Math.floor(result.quantity)) : 0;
const cartIcon = '<img src="/shopping-cart.png" alt="" aria-hidden="true">';
const articleCopyIcons = '<svg class="cart-item-article__icon cart-item-article__icon--copy" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.75 5.25V3.6A1.35 1.35 0 0 0 9.4 2.25H3.6A1.35 1.35 0 0 0 2.25 3.6v5.8A1.35 1.35 0 0 0 3.6 10.75h1.65" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg><svg class="cart-item-article__icon cart-item-article__icon--done" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.25 8.5 6.5 11.75 12.75 4.75" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const cartPriceFormat = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function copyArticleText(text, fallbackContainer) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* Fall back to a temporary input inside the dialog when Clipboard API is blocked. */ }
  }
  const previousFocus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.className = "visually-hidden";
  fallbackContainer.append(field);
  field.select();
  field.setSelectionRange(0, text.length);
  let copied = false;
  try { copied = document.execCommand("copy"); }
  catch { copied = false; }
  finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
  return copied;
}

function checkoutCopyItem(product, receipt, quantity) {
  const expectedDate = latestDeliveryDay(receipt?.expectedDate, receipt?.guaranteedDate,
    receipt?.deliveryStart, receipt?.deliveryEnd, receipt?.deliveryAt, product.deliveryDateTo)
    ?? latestDeliveryDay(product.deliveryDate);
  const text = (...values) => values.find((value) => typeof value === "string" && value.trim());
  return {
    article: text(receipt?.article, receipt?.detailNum, product.article),
    brand: text(receipt?.brand, receipt?.maker, product.brand),
    title: text(receipt?.title, receipt?.description, product.title),
    price: Number.isFinite(receipt?.price) && receipt.price >= 0 ? receipt.price : product.price,
    returnDays: receipt?.returnDays,
    quantity,
    expectedDate,
  };
}


export const formatCartLatestDeliveryDate = (items) => {
  if (!items.length) return "Не указана";
  let latest = null;
  let approximate = false;
  for (const { result } of items) {
    const from = typeof result.deliveryDate === "string" ? Date.parse(result.deliveryDate) : Number.NaN;
    const end = result.deliveryDateTo ?? result.deliveryDate;
    const to = typeof end === "string" ? Date.parse(end) : Number.NaN;
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return "Не указана";
    if (latest === null || to > Date.parse(latest)) latest = end;
    approximate ||= result.deliveryDateApproximate === true;
  }
  return formatDeliveryDate(latest, approximate);
};

const sharedCartState = globalThis.__aggregatorCartState ??= {
  cartQuantities: new Map(),
  cartNomenclatureItems: new Map(),
};
const { cartQuantities, cartNomenclatureItems } = sharedCartState;

const matchNomenclatureCartEntries = (article, name = "", brand = "", excludeEntries = null) => {
  const articleKey = canonicalArticleKey(article);
  if (!articleKey) return [];
  const entries = cartNomenclatureItems.get(articleKey);
  if (!entries?.length) return [];
  const available = excludeEntries ? entries.filter((entry) => !excludeEntries.has(entry)) : entries;
  if (!available.length) return [];
  const rawName = String(name ?? "");
  const explicitBrand = compactArticleKey(brand);
  let brandPart = explicitBrand;
  if (!brandPart) {
    const pipeIndex = rawName.lastIndexOf("|");
    if (pipeIndex >= 0) brandPart = compactArticleKey(rawName.slice(pipeIndex + 1));
  }
  if (brandPart) {
    return available.filter((entry) => !entry.brandKey
      || entry.brandKey === brandPart
      || brandPart.includes(entry.brandKey)
      || entry.brandKey.includes(brandPart));
  }
  const nameKey = compactArticleKey(rawName);
  const brandMatched = available.filter((entry) => entry.brandKey && nameKey.includes(entry.brandKey));
  return brandMatched.length > 0 ? brandMatched : available;
};

export const cartOfferKey = (result) => {
  if (!result || typeof result !== "object") return "";
  const norm = (value) => String(value ?? "").normalize("NFC").trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");
  const price = Number.isFinite(result.price) ? Number(result.price).toFixed(2) : "";
  return [norm(result.supplier), norm(result.brand), norm(result.article), norm(result.warehouse), price].join("\u001f");
};

export const getCartOfferQuantity = (result) => cartQuantities.get(cartOfferKey(result)) ?? 0;

export const getCartQuantityForNomenclature = (article, name = "", brand = "") => {
  const matched = matchNomenclatureCartEntries(article, name, brand);
  let total = 0;
  for (const entry of matched) total += entry.quantity;
  return total;
};

export const getCartStatusForNomenclature = (product) => {
  if (!product || typeof product !== "object") {
    return { directQty: 0, replacementQty: 0, replacementMatches: [] };
  }
  const directEntries = matchNomenclatureCartEntries(product.article, product.name, product.brand);
  const seenEntries = new Set(directEntries);
  let directQty = 0;
  for (const entry of directEntries) directQty += entry.quantity;

  const replacementList = [];
  const seenReplacementKeys = new Set();
  const pushReplacement = (item) => {
    if (!item || typeof item !== "object" || !item.article) return;
    const key = item.id
      ? `id:${item.id}`
      : `art:${canonicalArticleKey(item.article)}|${compactArticleKey(item.brand || item.name)}`;
    if (seenReplacementKeys.has(key)) return;
    seenReplacementKeys.add(key);
    replacementList.push(item);
  };
  if (Array.isArray(product.replacements)) {
    for (const item of product.replacements) pushReplacement(item);
  }
  if (Array.isArray(product.stockDetails?.replacements)) {
    for (const item of product.stockDetails.replacements) pushReplacement(item);
  }

  let replacementQty = 0;
  const replacementMatches = [];

  // Same canonical article in cart under a different brand (analog/interchangeable even if 1C has no card for that brand).
  const ownArticleKey = canonicalArticleKey(product.article);
  if (ownArticleKey) {
    const sameArticleEntries = cartNomenclatureItems.get(ownArticleKey);
    if (sameArticleEntries?.length) {
      for (const entry of sameArticleEntries) {
        if (seenEntries.has(entry)) continue;
        seenEntries.add(entry);
        replacementQty += entry.quantity;
        replacementMatches.push({
          name: entry.brand || "Аналог",
          article: entry.article || String(product.article || ""),
          brand: entry.brand || "",
          quantity: entry.quantity,
        });
      }
    }
  }

  for (const rep of replacementList) {
    const matched = matchNomenclatureCartEntries(rep.article, rep.name, rep.brand, seenEntries);
    if (!matched.length) continue;
    let qty = 0;
    for (const entry of matched) {
      seenEntries.add(entry);
      qty += entry.quantity;
    }
    if (qty > 0) {
      replacementQty += qty;
      replacementMatches.push({
        name: String(rep.name || ""),
        article: String(rep.article || ""),
        brand: String(rep.brand || ""),
        quantity: qty,
      });
    }
  }
  return { directQty, replacementQty, replacementMatches };
};

export const syncCartOfferIndicators = (root = document) => {
  for (const cell of root.querySelectorAll(".cart-add-cell[data-cart-key]")) {
    const qty = cartQuantities.get(cell.dataset.cartKey) ?? 0;
    const indicator = cell.querySelector(".cart-in-cart-badge");
    const button = cell.querySelector(".cart-offer-button");
    if (indicator) {
      indicator.hidden = qty <= 0;
      indicator.textContent = qty > 0 ? `В корзине: ${qty}` : "";
      indicator.title = qty > 0 ? `В корзине: ${qty} шт.` : "";
    }
    if (button) button.classList.toggle("is-in-cart", qty > 0);
  }
};

const rebuildCartQuantities = (items) => {
  cartQuantities.clear();
  cartNomenclatureItems.clear();
  for (const item of items) {
    if (!Number.isFinite(item?.quantity) || item.quantity <= 0) continue;
    const key = cartOfferKey(item.result);
    if (key) cartQuantities.set(key, (cartQuantities.get(key) ?? 0) + item.quantity);
    if (!item.unavailable) {
      const articleKey = canonicalArticleKey(item.result?.article);
      if (articleKey) {
        const list = cartNomenclatureItems.get(articleKey) ?? [];
        list.push({
          brandKey: compactArticleKey(item.result?.brand),
          article: String(item.result?.article ?? ""),
          brand: String(item.result?.brand ?? ""),
          quantity: item.quantity,
        });
        cartNomenclatureItems.set(articleKey, list);
      }
    }
  }
  syncCartOfferIndicators();
  if (typeof document !== "undefined") {
    document.dispatchEvent(new CustomEvent("aggregator-cart-changed"));
  }
};

export const renderCartOfferControls = (result) => {
  const access = getPricingAccess();
  const maximum = maximumQuantity(result);
  const supported = Object.hasOwn(supplierNames, result.supplier);
  const hasOfferId = typeof result.offerId === "string" && /^[0-9a-f-]{36}$/.test(result.offerId);
  const enabled = access.canUseCart && supported && maximum > 0 && result.cartAvailable !== false && hasOfferId;
  const stale = access.canUseCart && supported && maximum > 0 && result.cartAvailable !== false && !hasOfferId;
  const title = !supported ? "Корзина доступна для PartKOM, Armtek, Forum Auto, Rossko и Автопитера" : maximum < 1
    ? "Нет подтверждённого остатка" : !hasOfferId ? "Предложение устарело. Повторите поиск для добавления в корзину"
      : result.cartAvailable === false ? "Предложение недоступно для заказа" : "Добавить в корзину";
  const key = cartOfferKey(result);
  const inCart = access.canUseCart ? (cartQuantities.get(key) ?? 0) : 0;
  return `<td class="cart-add-cell" data-cart-key="${escapeHtml(key)}"><div class="cart-offer-controls">
    <button type="button" class="mobile-offer-menu" aria-label="Действия с предложением" aria-haspopup="menu" aria-controls="result-context-menu">⋯</button>
    <input class="cart-quantity" type="number" min="1" max="${Math.max(1, maximum)}" step="1" value="1" inputmode="numeric"
      aria-label="Количество для ${escapeHtml(result.article)}" ${enabled ? "" : "disabled"}${access.canUseCart ? "" : " hidden"}>
    <div class="cart-offer-actions">
      <button type="button" class="cart-offer-button${inCart > 0 ? " is-in-cart" : ""}${stale ? " is-stale" : ""}" data-cart-offer-id="${escapeHtml(result.offerId ?? "")}" data-cart-supplier="${escapeHtml(result.supplier ?? "")}"${stale ? ' data-cart-stale="1"' : ""} ${enabled || stale ? "" : "disabled"}${access.canUseCart ? "" : " hidden"}
        aria-label="Добавить в корзину" title="${title}">${cartIcon}</button>
      <button type="button" class="garage-offer-button" draggable="${Boolean(result.offerId) && access.canUseGarage}"
        data-garage-offer-id="${escapeHtml(result.offerId ?? "")}" data-garage-offer-quantity="${Number.isFinite(result.quantity) && result.quantity >= 0 ? result.quantity : ""}"
        aria-disabled="${!result.offerId}" aria-label="Добавить в гараж" title="Добавить в гараж"${access.canUseGarage ? "" : " hidden"}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5.1 9.75 1.25-3.2A2.25 2.25 0 0 1 8.45 5h7.1a2.25 2.25 0 0 1 2.1 1.55l1.25 3.2"/><path d="M4.5 10.25h15a1.5 1.5 0 0 1 1.5 1.5v4.75h-2.25V19H16.5v-2.5h-9V19H5.25v-2.5H3v-4.75a1.5 1.5 0 0 1 1.5-1.5Z"/><circle cx="7.25" cy="13.5" r="1"/><circle cx="16.75" cy="13.5" r="1"/></svg></button>
    </div></div><span class="cart-in-cart-badge"${inCart > 0 ? "" : " hidden"} title="${inCart > 0 ? `В корзине: ${inCart} шт.` : ""}">${inCart > 0 ? `В корзине: ${inCart}` : ""}</span></td>`;
};

const api = async (path, options = {}) => {
  const response = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось выполнить действие в корзине.");
  if (!payload || typeof payload !== "object") throw new Error("Не удалось получить корзину.");
  return payload;
};

const validateCart = (value) => {
  if (!Array.isArray(value.items) || value.items.length > 500 || !Number.isSafeInteger(value.revision) || value.revision < 0
    || !Number.isSafeInteger(value.count) || value.count < 0 || !Number.isFinite(value.total) || value.total < 0
    || typeof value.testing !== "boolean" || value.items.some((item) => !item || typeof item.id !== "string"
      || !/^[0-9a-f-]{36}$/.test(item.id) || !Number.isSafeInteger(item.quantity) || item.quantity < 1
      || !item.result || !Object.hasOwn(supplierNames, item.result.supplier)
      || [item.result.article, item.result.brand, item.result.title].some((text) => typeof text !== "string")
      || item.result.warehouse !== null && typeof item.result.warehouse !== "string"
      || !Number.isFinite(item.result.price) || item.result.price <= 0 || item.quantity > maximumQuantity(item.result))) {
    throw new Error("Некорректные данные корзины.");
  }
  if (value.count !== value.items.reduce((sum, item) => sum + item.quantity, 0)
    || Math.abs(value.total - value.items.reduce((sum, item) => sum + item.quantity * item.result.price, 0)) > .005) {
    throw new Error("Некорректные данные корзины.");
  }
  if (!Array.isArray(value.pendingIds) || value.pendingIds.some((id) => typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id))) {
    throw new Error("Некорректный статус заказов в корзине.");
  }
  if (value.items.some((item) => item.unavailable != null && (typeof item.unavailable !== "object"
    || !["not_found", "insufficient_stock", "check_failed"].includes(item.unavailable.reason)
    || typeof item.unavailable.message !== "string" || !item.unavailable.message || item.unavailable.message.length > 6000))) {
    throw new Error("Некорректный результат обновления корзины.");
  }
  return value;
};

export const bootstrapCart = ({ getMarkupPrice, showPurchasePrice, openPricing, onAuthIssue }) => {
  const renderPartCell = (result, locked) => {
    const rawArticle = typeof result.article === "string" ? result.article.trim() : "";
    const formattedArticle = formatArticle(result.article);
    const copyValue = rawArticle ? formatArticle(rawArticle) : "";
    const rawBrand = typeof result.brand === "string" ? result.brand.trim() : "";
    const articleNode = rawArticle
      ? `<button type="button" class="cart-item-article" draggable="false" data-copy-article="${escapeHtml(copyValue)}" title="Скопировать артикул ${escapeHtml(copyValue)}" aria-label="Скопировать артикул ${escapeHtml(copyValue)}">${escapeHtml(formattedArticle)}${articleCopyIcons}</button>`
      : `<span class="cart-item-article">${escapeHtml(formattedArticle)}</span>`;
    const actionsNode = rawArticle
      ? `<div class="product-row-actions cart-item-actions"><a class="photo-search-button" href="${escapeHtml(googleImageSearchUrl({ article: rawArticle, brand: rawBrand }))}" target="_blank" rel="noopener noreferrer" draggable="false" title="Поиск в Google Картинках" aria-label="Найти картинки в Google: ${escapeHtml(copyValue)}"><span aria-hidden="true"></span></a>${openPricing ? `<button type="button" class="product-pricing-button" draggable="false" data-pricing-article="${escapeHtml(rawArticle)}" title="Найти в проценке" aria-label="Проценить ${escapeHtml(copyValue)}" ${locked ? "disabled" : ""}><span class="product-search-icon" aria-hidden="true"></span></button>` : ""}</div>`
      : "";
    return `<td class="cart-item-part"><span class="cart-item-brand">${escapeHtml(formatBrand(result.brand))}</span>${articleNode}${actionsNode}</td>`;
  };
  const renderPrices = (result, quantity = 1) => `<span class="cart-price main-result-price" title="Цена с наценкой">${escapeHtml(cartPriceFormat.format(getMarkupPrice(result) * quantity))}</span>
    ${showPurchasePrice() ? `<span class="cart-purchase-price main-result-purchase-price" title="Закупочная цена">${escapeHtml(cartPriceFormat.format(result.price * quantity))}</span>` : ""}`;
  const renderTotals = (items) => {
    const price = items.reduce((sum, item) => sum + getMarkupPrice(item.result) * item.quantity, 0);
    const purchasePrice = items.reduce((sum, item) => sum + item.result.price * item.quantity, 0);
    return `<strong class="cart-total-price" title="Сумма с наценкой">${escapeHtml(formatPrice(price))}</strong>
      ${showPurchasePrice() ? `<span class="cart-purchase-price main-result-purchase-price" title="Закупочная сумма">${escapeHtml(formatPrice(purchasePrice))}</span>` : ""}`;
  };
  const toggle = document.querySelector("#cart-toggle");
  const badge = document.querySelector("#cart-badge");
  const desktopHost = document.querySelector("#cart-function");
  const modal = document.createElement("dialog");
  modal.id = "cart-modal";
  modal.className = "cart-modal";
  modal.setAttribute("aria-labelledby", "cart-title");
  const cartRoot = document.createElement("div");
  cartRoot.className = "cart-workspace-root";
  cartRoot.innerHTML = `<header class="analogs-modal__header cart-workspace-header"><h2 id="cart-title">Корзина</h2>
    <div class="cart-header-actions"><button type="button" class="btn btn-light cart-clear-button" id="cart-clear" aria-label="Очистить вкладку «Все»" title="Очистить вкладку «Все»"><img src="/recycle-bin.png" alt="" aria-hidden="true"></button>
      <button type="button" class="btn btn-light cart-refresh-button" id="cart-refresh" aria-label="Обновить корзину" title="Обновить цены, остатки и сроки в корзине"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.45-3.73"/><path d="M13.5 2.75v2.75h-2.75"/></svg></button>
      <button type="button" class="btn btn-light analogs-modal__close" id="cart-close" aria-label="Закрыть корзину">×</button></div></header>
    <div class="cart-tabs" id="cart-tabs" role="tablist" aria-label="Вкладки корзины"></div>
    <div class="cart-content" id="cart-tab-panel" role="tabpanel" aria-labelledby="cart-tab-all">
      <div class="cart-table-scroll"><table class="table align-middle cart-table"><thead><tr>
        <th class="cart-select-column"><label class="cart-selection"><input id="cart-select-all" type="checkbox" aria-label="Выбрать все товары вкладки" title="Выбрать все товары вкладки"><span class="cart-mobile-label">Выбрать все</span></label></th><th>Запчасть</th><th>Наименование</th><th id="cart-supplier-column">Поставщик</th><th>Доставка</th><th class="cart-price-column">Цена, ₽</th><th class="cart-quantity-column">Кол-во</th><th class="cart-price-column">Стоимость, ₽</th><th><span class="visually-hidden">Удалить</span></th>
      </tr></thead><tbody id="cart-items"></tbody></table></div>
      <p id="cart-summary"></p>
      <p class="cart-status" id="cart-status" role="status" aria-live="polite"></p></div>
    <footer class="cart-footer"><div class="cart-footer__summary"><span>К заказу</span><span>Дата поставки выбранных товаров</span>
      <div id="cart-total"></div><strong id="cart-delivery-date"></strong></div>
      <button type="button" class="btn btn-primary" id="cart-checkout">Оформить заказы</button></footer>
    <div class="cart-refresh-overlay" id="cart-refresh-overlay" role="status" aria-live="polite" tabindex="-1" hidden>
      <div class="cart-refresh-overlay__message"><span class="cart-refresh-overlay__spinner" aria-hidden="true"></span>
        <strong>Обновляем корзину</strong><span>Проверяем цены, остатки и сроки у поставщиков…</span></div></div>`;
  modal.append(cartRoot);
  document.body.append(modal);
  const isDesktopWorkspace = () => document.documentElement.classList.contains("desktop-workspace");
  const isCartMountedInTab = () => Boolean(desktopHost && desktopHost.contains(cartRoot));
  const isCartOpen = () => modal.open || Boolean(isCartMountedInTab() && !desktopHost.hidden);
  const mountCartToDesktopTab = () => {
    if (!desktopHost) return false;
    if (modal.open) modal.close();
    if (!desktopHost.contains(cartRoot)) {
      desktopHost.append(cartRoot);
    }
    cartRoot.classList.add("cart-workspace-root--pc");
    return true;
  };
  const unmountCartToModal = () => {
    if (!modal.contains(cartRoot)) {
      modal.append(cartRoot);
    }
    cartRoot.classList.remove("cart-workspace-root--pc");
  };
  const clearDialog = document.createElement("dialog");
  clearDialog.id = "cart-clear-confirm";
  clearDialog.className = "cart-modal cart-clear-confirm";
  clearDialog.setAttribute("aria-labelledby", "cart-clear-title");
  clearDialog.innerHTML = `<h3 id="cart-clear-title"></h3><div class="cart-confirm-actions">
    <button type="button" class="btn btn-light" id="cart-clear-cancel" autofocus>Отмена</button>
    <button type="button" class="btn btn-primary" id="cart-clear-accept">Очистить</button></div>`;
  document.body.append(clearDialog);
  const resolveDialog = document.createElement("dialog");
  resolveDialog.id = "cart-resolve-confirm";
  resolveDialog.className = "cart-modal cart-resolve-confirm";
  resolveDialog.setAttribute("aria-labelledby", "cart-resolve-title");
  resolveDialog.innerHTML = `<h3 id="cart-resolve-title">Сверка заказа с поставщиком</h3>
    <p id="cart-resolve-description"></p>
    <fieldset class="cart-resolve-options"><legend>Результат проверки в кабинете поставщика</legend>
      <label><input type="radio" name="cart-resolution" value="placed">Заказ оформлен — убрать позицию из корзины</label>
      <label><input type="radio" name="cart-resolution" value="missing">Заказа нет — разблокировать позицию</label></fieldset>
    <p id="cart-resolve-consequence"></p>
    <label class="cart-resolve-acknowledgement"><input id="cart-resolve-checked" type="checkbox">
      <span id="cart-resolve-acknowledgement"></span></label>
    <p id="cart-resolve-status" role="status" aria-live="polite"></p>
    <div class="cart-confirm-actions"><button type="button" class="btn btn-light" id="cart-resolve-cancel" autofocus>Отмена</button>
      <button type="button" class="btn btn-primary" id="cart-resolve-accept" disabled>Подтвердить сверку</button></div>`;
  document.body.append(resolveDialog);
  const orderDialog = document.createElement("dialog");
  orderDialog.id = "cart-order-confirm";
  orderDialog.className = "cart-modal cart-order-confirm";
  orderDialog.setAttribute("aria-labelledby", "cart-order-title");
  orderDialog.setAttribute("aria-describedby", "cart-order-intro");
  orderDialog.innerHTML = `<header class="analogs-modal__header"><h2 id="cart-order-title">Подтверждение заказа</h2></header>
    <div class="cart-content"><p class="cart-order-intro" id="cart-order-intro">Внимательно проверьте товары, количество, склады, сроки доставки и суммы перед заказом.</p>
      <div id="cart-order-groups"></div>
      <div id="cart-order-receipt" class="cart-order-receipt" hidden></div>
      <p class="cart-order-status" id="cart-order-status" role="status" aria-live="polite"></p></div>
    <footer class="cart-footer"><div><span>Итого</span><div id="cart-order-total"></div></div>
      <div class="cart-confirm-actions"><button type="button" class="btn btn-light" id="cart-order-cancel" autofocus>Вернуться в корзину</button>
        <button type="button" class="btn cart-order-submit" id="cart-order-accept">Заказать</button></div></footer>`;
  document.body.append(orderDialog);
  const copyControls = createOrderCopyControls(orderDialog);
  const notify = createCartToast(document.body);
  const modalNotify = createCartToast(cartRoot.querySelector(":scope > .cart-footer"));
  const body = cartRoot.querySelector("#cart-items");
  const status = cartRoot.querySelector("#cart-status");
  const refreshOverlay = cartRoot.querySelector("#cart-refresh-overlay");
  const checkoutButton = cartRoot.querySelector("#cart-checkout");
  const clearButton = cartRoot.querySelector("#cart-clear");
  const refreshButton = cartRoot.querySelector("#cart-refresh");
  const clearCancel = clearDialog.querySelector("#cart-clear-cancel");
  const clearAccept = clearDialog.querySelector("#cart-clear-accept");
  const resolveChecked = resolveDialog.querySelector("#cart-resolve-checked");
  const resolveAccept = resolveDialog.querySelector("#cart-resolve-accept");
  const orderCancel = orderDialog.querySelector("#cart-order-cancel");
  const orderAccept = orderDialog.querySelector("#cart-order-accept");
  const orderStatus = orderDialog.querySelector("#cart-order-status");
  const orderReceipt = orderDialog.querySelector("#cart-order-receipt");
  let orderTarget = null;
  let clearTarget = null;
  let resolveTarget = null;
  let cart = null;
  let busy = false;
  let checking = false;
  let returnFocus = toggle;
  let skipReturnFocus = false;
  let copiedButtonTimer = null;
  let copiedButton = null;
  let refreshedRevision = null;
  let refreshedUntilById = new Map();
  let lastQuantitiesItems = null;
  const selectedIds = new Set();

  const setCartRefreshing = (refreshing) => {
    const overlayHadFocus = document.activeElement === refreshOverlay;
    refreshOverlay.hidden = !refreshing;
    modal.classList.toggle("is-refreshing", refreshing);
    cartRoot.classList.toggle("is-refreshing", refreshing);
    for (const section of cartRoot.children) if (section !== refreshOverlay) section.inert = refreshing;
    if (refreshing && isCartOpen()) refreshOverlay.focus();
    else if (!refreshing && isCartOpen() && (overlayHadFocus || !cartRoot.contains(document.activeElement))) {
      cartRoot.querySelector("#cart-close").focus();
    }
  };

  const cartTabs = setupCartTabs({ modal: cartRoot, supplierNames, getCart: () => cart,
    getSelectedIds: () => selectedIds,
    isLocked: () => busy || checking || Boolean(cart?.testing),
    onChange: (options) => { status.textContent = ""; render(); if (options?.tabActivated) void refreshActiveTab(); }, notify, api });
  let lastIndicatorSignature = "";
  const render = () => {
    const access = getPricingAccess();
    if (!access.canUseCart) {
      badge.hidden = true;
      toggle.hidden = true;
      if (modal.open) modal.close();
      if (orderDialog.open) orderDialog.close();
      return;
    }
    if (!cart) return;
    const focusedControl = document.activeElement.closest?.("#cart-items input, #cart-items button, #cart-items a");
    const focusedId = focusedControl?.closest("tr")?.dataset.cartItemId;
    const focusedSelector = focusedControl?.matches(".cart-item-select") ? ".cart-item-select"
      : focusedControl?.matches("input") ? ".cart-quantity"
        : focusedControl?.matches(".cart-item-article") ? ".cart-item-article"
          : focusedControl?.matches(".photo-search-button") ? ".photo-search-button"
            : focusedControl?.matches(".product-pricing-button") ? ".product-pricing-button"
              : focusedControl?.matches(".cart-resolve-button") ? ".cart-resolve-button" : ".cart-remove";
    const locked = busy || checking || cart.testing || cartTabs.isPending();
    cartTabs.render();
    const supplierView = cartTabs.getSupplier() !== "all";
    const items = cartTabs.getItems();
    const indicatorItems = cartTabs.getIndicatorItems();
    const indicatorSignature = indicatorItems.map((it) => `${it.id}:${it.quantity}`).join("|");
    if (cart.items !== lastQuantitiesItems || indicatorSignature !== lastIndicatorSignature) {
      lastQuantitiesItems = cart.items;
      lastIndicatorSignature = indicatorSignature;
      rebuildCartQuantities(indicatorItems);
    }
    const indicatorCount = indicatorItems.reduce((sum, item) => sum + item.quantity, 0);
    const count = items.reduce((sum, item) => sum + item.quantity, 0);
    const currentIds = new Set(cart.items.map((item) => item.id));
    for (const id of selectedIds) if (!currentIds.has(id)) selectedIds.delete(id);
    const pending = new Set(cart.pendingIds ?? []);
    for (const item of cart.items) if (item.unavailable || pending.has(item.id)) selectedIds.delete(item.id);
    const selected = items.filter((item) => selectedIds.has(item.id));
    const selectable = items.filter((item) => !pending.has(item.id) && !item.unavailable);
    cartRoot.querySelector("#cart-supplier-column").hidden = supplierView;
    cartRoot.querySelector(".cart-table").classList.toggle("is-supplier-view", supplierView);
    badge.textContent = String(indicatorCount);
    badge.hidden = indicatorCount === 0;
    toggle.hidden = cart.count === 0 && !toggle.closest("#garage-tools");
    toggle.setAttribute("aria-label", `Открыть корзину: ${indicatorCount} шт.`);
    cartRoot.querySelector("#cart-summary").textContent = `Количество: ${count} шт. Выбрано к заказу: ${selected.reduce((sum, item) => sum + item.quantity, 0)} шт.`;
    cartRoot.querySelector("#cart-total").innerHTML = renderTotals(selected);
    cartRoot.querySelector("#cart-delivery-date").textContent = formatCartLatestDeliveryDate(selected);
    const selectAll = cartRoot.querySelector("#cart-select-all");
    selectAll.disabled = locked || !selectable.length;
    selectAll.checked = selectable.length > 0 && selected.length === selectable.length;
    selectAll.indeterminate = selected.length > 0 && selected.length < selectable.length;
    body.innerHTML = items.length ? items.map((item) => {
      const result = item.result;
      const unresolved = pending.has(item.id);
      const blocked = unresolved || Boolean(item.unavailable);
      const warnings = matchProductWarnings(result);
      const warningHtml = renderWarningBadgeHtml(warnings);
      const titleButton = `<button type="button" class="part-card-link" data-open-nomenclature-part="1" data-part-article="${escapeHtml(result.article ?? "")}" data-part-brand="${escapeHtml(result.brand ?? "")}" data-part-title="${escapeHtml(result.title ?? "")}" title="Открыть карточку номенклатуры">${escapeHtml(result.title)}</button>`;
      const rowClass = [item.unavailable ? "is-unavailable" : selectedIds.has(item.id) ? "is-selected" : "", warnings.length ? "offer-row--has-warning" : ""].filter(Boolean).join(" ");
      return `<tr data-cart-item-id="${escapeHtml(item.id)}" draggable="${!locked}" class="${rowClass}"><td class="cart-select-cell"><label class="cart-selection"><input class="cart-item-select" type="checkbox" aria-label="Выбрать для заказа ${escapeHtml(result.article)}" ${selectedIds.has(item.id) ? "checked" : ""} ${locked || blocked ? "disabled" : ""}><span class="cart-mobile-label">К заказу</span></label></td>${renderPartCell(result, locked)}
        <td class="cart-item-name"><div class="result-title-stack">${titleButton}${warningHtml}</div>${unresolved ? '<span class="cart-item-check">Статус заказа требует сверки с поставщиком.</span>' : item.unavailable ? `<span class="cart-item-check">${escapeHtml(item.unavailable.message)}</span>` : ""}${unresolved && access.canOrder ? `<button type="button" class="cart-resolve-button" ${locked ? "disabled" : ""}>Сверить заказ</button>` : ""}</td>
        ${!supplierView ? `<td class="cart-item-supplier" data-label="Поставщик / склад">${escapeHtml(supplierNames[result.supplier] ?? result.supplier)}<span class="cart-item-warehouse">${escapeHtml(result.warehouse ?? "Склад не указан")}</span></td>` : ""}
        <td class="cart-item-delivery" data-label="Доставка"><span class="${hasOfferDeliveryWarning(result.supplier, result.deliveryDate, result.deliveryDateTo) ? "delivery-date--warning" : ""}">${escapeHtml(formatDeliveryDate(result.deliveryDate, result.deliveryDateApproximate, result.deliveryDateTo))}</span>${supplierView ? `<span class="cart-item-warehouse">${escapeHtml(result.warehouse ?? "Склад не указан")}</span>` : ""}</td>
        <td class="cart-item-price" data-label="Цена, ₽">${renderPrices(result)}</td>
        <td class="cart-item-quantity" data-label="Количество"><input class="cart-quantity" type="number" min="1" max="${maximumQuantity(result)}" step="1" value="${item.quantity}" inputmode="numeric"
          aria-label="Количество для ${escapeHtml(result.article)}" ${locked || blocked ? "disabled" : ""}><span class="cart-item-stock">${item.unavailable ? "—" : `из ${maximumQuantity(result)}`}</span></td>
        <td class="cart-item-sum" data-label="Стоимость, ₽">${renderPrices(result, item.quantity)}</td>
        <td class="cart-item-remove"><button type="button" class="cart-remove btn btn-light" aria-label="Удалить ${escapeHtml(result.article)}" title="Удалить" ${locked || unresolved ? "disabled" : ""}>×</button></td></tr>`;
    }).join("") : `<tr><td colspan="${supplierView ? 8 : 9}" class="cart-empty">${cart.items.length ? "В этой вкладке нет товаров. Перетащите сюда товар из другой вкладки." : "Корзина пуста. Добавьте товары из таблицы предложений."}</td></tr>`;
    checkoutButton.hidden = !access.canOrder;
    checkoutButton.disabled = !access.canOrder || locked || !selected.length;
    checkoutButton.textContent = checking ? "Оформляем…" : supplierView ? "Оформить заказ" : "Оформить заказы";
    if (!access.canOrder && orderDialog.open) orderDialog.close();
    clearButton.disabled = locked || !items.length || items.some((item) => pending.has(item.id));
    if (refreshButton) refreshButton.disabled = locked;
    const clearLabel = `Очистить вкладку «${cartTabs.getName()}»`;
    clearButton.title = clearLabel;
    clearButton.setAttribute("aria-label", clearLabel);
    if (isCartOpen() && focusedId) {
      const replacement = body.querySelector(`[data-cart-item-id="${CSS.escape(focusedId)}"] ${focusedSelector}`);
      if (replacement && !replacement.disabled) replacement.focus();
      else cartRoot.querySelector("#cart-close").focus();
    }
  };
  const refresh = async () => {
    if (!getPricingAccess().canUseCart) {
      badge.hidden = true;
      toggle.hidden = true;
      return;
    }
    const [nextCart] = await Promise.all([api("/api/cart"), cartTabs.load()]);
    cart = validateCart(nextCart);
    render();
  };
  const isFresh = (id) => refreshedRevision === cart.revision && (refreshedUntilById.get(id) ?? 0) > Date.now();
  const refreshOffers = async (supplier, itemIds) => {
    const previous = refreshedRevision === cart.revision ? refreshedUntilById : new Map();
    const requested = new Set(itemIds);
    refreshedRevision = null;
    cart = validateCart(await api("/api/cart/refresh", { method: "POST", body: JSON.stringify({ revision: cart.revision, supplier, itemIds }) }));
    const now = Date.now();
    const present = new Set(cart.items.map((item) => item.id));
    refreshedUntilById = new Map([...previous].filter(([id, expires]) => present.has(id) && !requested.has(id) && expires > now));
    for (const item of cart.items) if (requested.has(item.id) && !cart.pendingIds.includes(item.id) && !item.unavailable) {
      refreshedUntilById.set(item.id, now + 110_000);
    }
    if (cart.items.some((item) => requested.has(item.id) && item.unavailable?.message?.includes("требуется авторизация"))) {
      onAuthIssue?.();
    }
    refreshedRevision = cart.revision;
  };
  const visibleRefreshIds = () => {
    const pending = new Set(cart.pendingIds);
    return cartTabs.getItems().filter((item) => !pending.has(item.id) && !isFresh(item.id)).map((item) => item.id);
  };
  const refreshActiveTab = async () => {
    if (!isCartOpen() || !cart || busy || checking || cart.testing || cartTabs.isPending()) return;
    const itemIds = visibleRefreshIds();
    if (!itemIds.length) return;
    busy = true;
    setCartRefreshing(true);
    render();
    try { await refreshOffers(cartTabs.getSupplier(), itemIds); }
    catch (error) { status.textContent = error.message; }
    finally { busy = false; setCartRefreshing(false); render(); }
  };
  const flyToCart = (source) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !source.isConnected || !source.getClientRects().length) return;
    const from = source.getBoundingClientRect();
    const to = toggle.getBoundingClientRect();
    const flying = document.createElement("span");
    flying.className = "cart-flying-icon";
    flying.innerHTML = cartIcon;
    flying.style.left = `${from.left + from.width / 2 - 18}px`;
    flying.style.top = `${from.top + from.height / 2 - 18}px`;
    document.body.append(flying);
    const dx = to.left + to.width / 2 - from.left - from.width / 2;
    const dy = to.top + to.height / 2 - from.top - from.height / 2;
    const animation = flying.animate([
      { transform: "translate(0, 0) scale(1)", opacity: 1 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 65}px) scale(.9)`, opacity: .95, offset: .5 },
      { transform: `translate(${dx}px, ${dy}px) scale(.35)`, opacity: .2 },
    ], { duration: 520, easing: "ease-in-out" });
    animation.finished.catch(() => {}).finally(() => flying.remove()); // Cancellation is normal when the page closes.
  };
  const mutate = async (path, method, fields, source) => {
    if (busy || checking || cart?.testing) { notify("Дождитесь завершения действия в корзине."); return false; }
    busy = true;
    if (source) source.disabled = true;
    try {
      if (!cart) await refresh();
      const previousRevision = cart.revision;
      cart = validateCart(await api(path, { method, body: JSON.stringify({ revision: cart.revision, ...fields }) }));
      if (path.startsWith("/api/cart/items/") && (method === "DELETE" || method === "PATCH") && refreshedRevision === previousRevision) {
        refreshedRevision = cart.revision;
        const available = new Set(cart.items.filter((item) => !item.unavailable).map((item) => item.id));
        refreshedUntilById = new Map([...refreshedUntilById].filter(([id]) => available.has(id)));
      }
      status.textContent = "";
      if (source?.matches(".cart-offer-button")) { flyToCart(source); notify("Товар добавлен в корзину."); }
      return true;
    } catch (error) {
      notify(error.message, true);
      try { await refresh(); } catch { /* The original actionable error remains visible. */ }
      // Loading shared tabs redraws the cart and clears the previous status.
      status.textContent = error.message;
      return false;
    } finally { busy = false; if (source) source.disabled = false; render(); }
  };

  const openAndRefreshCart = async ({ resetTabs = true } = {}) => {
    if (resetTabs) {
      cartTabs.reset();
      selectedIds.clear();
    }
    if (busy || checking) return;
    busy = true;
    setCartRefreshing(true);
    render();
    status.textContent = "";
    try {
      refreshedRevision = null;
      refreshedUntilById.clear();
      await refresh();
      const itemIds = visibleRefreshIds();
      if (itemIds.length) await refreshOffers(cartTabs.getSupplier(), itemIds);
      status.textContent = "";
    } catch (error) { refreshedRevision = null; status.textContent = error.message; }
    finally { busy = false; setCartRefreshing(false); render(); }
  };

  toggle.addEventListener("click", async () => {
    if (!getPricingAccess().canUseCart) return;
    if (isDesktopWorkspace() && desktopHost) {
      document.dispatchEvent(new CustomEvent("aggregator-dw-open-function", { detail: { functionKey: "cart" } }));
      return;
    }
    unmountCartToModal();
    returnFocus = document.activeElement;
    if (!modal.open) modal.showModal();
    await openAndRefreshCart({ resetTabs: true });
  });
  cartRoot.querySelector("#cart-close").addEventListener("click", () => {
    if (isCartMountedInTab()) {
      document.dispatchEvent(new CustomEvent("aggregator-dw-close-function", { detail: { functionKey: "cart" } }));
    } else {
      modal.close();
    }
  });
  refreshButton?.addEventListener("click", () => {
    if (!getPricingAccess().canUseCart || busy || checking || cart?.testing) return;
    void openAndRefreshCart({ resetTabs: false });
  });
  let cartTabInitialized = false;
  document.addEventListener("aggregator-cart-tab-active", (event) => {
    const active = Boolean(event.detail?.active);
    if (!active) return;
    if (!isDesktopWorkspace() || !desktopHost || !getPricingAccess().canUseCart) return;
    const wasMounted = isCartMountedInTab();
    mountCartToDesktopTab();
    const shouldReset = !cartTabInitialized || !wasMounted;
    cartTabInitialized = true;
    void openAndRefreshCart({ resetTabs: shouldReset });
  });
  document.addEventListener("aggregator-cart-tab-closed", () => {
    cartTabInitialized = false;
    selectedIds.clear();
    clearTimeout(copiedButtonTimer);
    copiedButton?.classList.remove("is-copied");
    copiedButton = null;
    modalNotify("");
  });
  document.addEventListener("aggregator-dw-mode-changed", (event) => {
    if (!event.detail?.active) {
      cartTabInitialized = false;
      unmountCartToModal();
    }
  });
  clearButton.addEventListener("click", () => {
    if (busy || checking || cart?.testing || !cart?.items.length) return;
    clearTarget = { supplier: cartTabs.getSupplier(), revision: cart.revision, itemIds: cartTabs.getItems().map((item) => item.id) };
    clearDialog.querySelector("#cart-clear-title").textContent = `Очистить вкладку «${cartTabs.getName()}»?`;
    clearDialog.showModal();
  });
  clearCancel.addEventListener("click", () => clearDialog.close());
  clearAccept.addEventListener("click", () => {
    const target = clearTarget;
    clearDialog.close();
    if (target) void mutate("/api/cart/items", "DELETE", target, clearButton);
  });
  clearDialog.addEventListener("close", () => {
    clearTarget = null;
    if (isCartOpen()) (clearButton.disabled ? cartRoot.querySelector("#cart-close") : clearButton).focus();
  });
  clearDialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    if (event.shiftKey && document.activeElement === clearCancel) { event.preventDefault(); clearAccept.focus(); }
    else if (!event.shiftKey && document.activeElement === clearAccept) { event.preventDefault(); clearCancel.focus(); }
  });
  modal.addEventListener("click", (event) => { if (event.target === modal && !modal.classList.contains("is-refreshing")) {
    const rect = modal.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) modal.close();
  } });
  modal.addEventListener("cancel", (event) => { if (modal.classList.contains("is-refreshing")) event.preventDefault(); });
  modal.addEventListener("close", () => {
    clearTimeout(copiedButtonTimer);
    copiedButton?.classList.remove("is-copied");
    copiedButton = null;
    modalNotify("");
    if (skipReturnFocus) { skipReturnFocus = false; return; }
    const target = returnFocus?.hidden ? document.querySelector("#submit-button") : returnFocus;
    target?.focus();
  });
  modal.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    if (modal.classList.contains("is-refreshing")) { event.preventDefault(); refreshOverlay.focus(); return; }
    const controls = [...modal.querySelectorAll('button:not(:disabled):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), input:not(:disabled), [tabindex="0"]')]
      .filter((node) => node.getClientRects().length > 0);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  document.addEventListener("input", (event) => {
    const input = event.target.closest?.(".cart-quantity");
    if (!input || input.value === "") return;
    const value = Number(input.value);
    if (Number.isFinite(value)) input.value = String(Math.max(1, Math.min(Number(input.max), Math.floor(value))));
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest?.(".cart-offer-button");
    if (button && !button.disabled) {
      if (!getPricingAccess().canUseCart) return;
      event.stopPropagation();
      if (button.dataset.cartStale === "1" || !button.dataset.cartOfferId) {
        notify("Предложение устарело. Повторите поиск, чтобы добавить товар в корзину.", true);
        return;
      }
      const input = button.closest(".cart-offer-controls").querySelector(".cart-quantity");
      if (!input.reportValidity()) return;
      const offerId = button.dataset.cartOfferId;
      const quantity = Number(input.value);
      const isAutopiter = button.dataset.cartSupplier === "autopiter";
      void (async () => {
        if (isAutopiter && !(await confirmAutopiterCartAdd(button))) return;
        await mutate("/api/cart/items", "POST", { offerId, quantity }, button);
      })();
    }
    const remove = event.target.closest?.(".cart-remove");
    if (remove) void mutate(`/api/cart/items/${encodeURIComponent(remove.closest("tr").dataset.cartItemId)}`, "DELETE", {}, remove);
    const resolve = event.target.closest?.(".cart-resolve-button");
    if (resolve && !resolve.disabled) {
      if (!getPricingAccess().canOrder) return;
      const item = cart.items.find((candidate) => candidate.id === resolve.closest("tr").dataset.cartItemId);
      if (busy || checking || cart.testing || !item || !cart.pendingIds.includes(item.id)) return;
      resolveTarget = { id: item.id, revision: cart.revision };
      const supplier = supplierNames[item.result.supplier];
      resolveDialog.querySelector("#cart-resolve-title").textContent = `Сверка заказа ${supplier}`;
      resolveDialog.querySelector("#cart-resolve-description").textContent = `${item.result.brand} ${item.result.article} · ${item.quantity} шт. · ${item.result.warehouse ?? "Склад не указан"}. Проверьте товар и всё количество в кабинете ${supplier}.`;
      resolveDialog.querySelector("#cart-resolve-acknowledgement").textContent = `Я проверил кабинет ${supplier} и подтверждаю выбранный результат для всех ${item.quantity} шт.`;
      resolveDialog.querySelector("#cart-resolve-consequence").textContent = "Сверка сама по себе не отправляет и не отменяет заказ у поставщика.";
      resolveDialog.querySelector("#cart-resolve-status").textContent = "";
      for (const choice of resolveDialog.querySelectorAll('[name="cart-resolution"]')) choice.checked = false;
      resolveChecked.checked = false;
      resolveAccept.disabled = true;
      resolveAccept.textContent = "Подтвердить сверку";
      resolveDialog.showModal();
    }
  });
  resolveDialog.addEventListener("change", (event) => {
    const resolution = resolveDialog.querySelector('[name="cart-resolution"]:checked')?.value;
    if (event.target.name === "cart-resolution") resolveChecked.checked = false;
    resolveDialog.querySelector("#cart-resolve-consequence").textContent = resolution === "placed"
      ? "Позиция будет убрана из корзины. Заказ у поставщика останется без изменений."
      : resolution === "missing" ? "Позицию можно будет изменить или удалить. Повторное оформление отправит новый заказ."
        : "Сверка сама по себе не отправляет и не отменяет заказ у поставщика.";
    resolveAccept.textContent = resolution === "placed" ? "Убрать из корзины" : resolution === "missing" ? "Разблокировать" : "Подтвердить сверку";
    resolveAccept.disabled = busy || !resolveChecked.checked || !resolution;
  });
  resolveDialog.querySelector("#cart-resolve-cancel").addEventListener("click", () => { if (!busy) resolveDialog.close(); });
  resolveDialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
  resolveAccept.addEventListener("click", async () => {
    const resolution = resolveDialog.querySelector('[name="cart-resolution"]:checked')?.value;
    if (busy || checking || !resolveTarget || !resolveChecked.checked || !resolution) return;
    busy = true;
    resolveAccept.disabled = true;
    for (const control of resolveDialog.querySelectorAll("input, button")) control.disabled = true;
    try {
      cart = validateCart(await api("/api/cart/uncertain/resolve", { method: "POST", body: JSON.stringify({
        ...resolveTarget, ...(resolution === "placed" ? { confirmedPlaced: true } : { confirmedAbsent: true }),
      }) }));
      selectedIds.delete(resolveTarget.id);
      refreshedRevision = null;
      refreshedUntilById.clear();
      status.textContent = resolution === "placed"
        ? "Позиция убрана из корзины после сверки. Заказ у поставщика не изменён."
        : "Блокировка снята после сверки. Позицию можно изменить, удалить или заказать заново.";
      resolveDialog.close();
    } catch (error) {
      resolveDialog.querySelector("#cart-resolve-status").textContent = error.message;
      try { await refresh(); } catch { /* Keep the original action error visible. */ }
    } finally {
      busy = false;
      for (const control of resolveDialog.querySelectorAll("input, button")) control.disabled = false;
      resolveAccept.disabled = !resolveChecked.checked || !resolveDialog.querySelector('[name="cart-resolution"]:checked');
      render();
    }
  });
  body.addEventListener("click", (event) => {
    const copyButton = event.target.closest?.("button.cart-item-article[data-copy-article]");
    if (copyButton) {
      const article = copyButton.dataset.copyArticle;
      if (!article) return;
      void copyArticleText(article, cartRoot).then((copied) => {
        if (!isCartOpen()) return;
        if (!copied) {
          modalNotify("Не удалось скопировать артикул. Проверьте доступ к буферу обмена.", true);
          return;
        }
        clearTimeout(copiedButtonTimer);
        copiedButton?.classList.remove("is-copied");
        copiedButton = copyButton;
        copyButton.classList.add("is-copied");
        modalNotify(`Артикул ${article} скопирован.`);
        copiedButtonTimer = setTimeout(() => {
          copyButton.classList.remove("is-copied");
          if (copiedButton === copyButton) copiedButton = null;
        }, 1600);
      });
      return;
    }
    const pricingButton = event.target.closest?.(".product-pricing-button[data-pricing-article]");
    if (pricingButton && !pricingButton.disabled && openPricing) {
      const article = pricingButton.dataset.pricingArticle;
      if (!article || busy || checking || cart?.testing || cartTabs.isPending()) return;
      skipReturnFocus = true;
      if (modal.open) modal.close();
      openPricing(article);
    }
  });
  body.addEventListener("change", (event) => {
    const choice = event.target.closest(".cart-item-select");
    if (choice) {
      const id = choice.closest("tr").dataset.cartItemId;
      if (choice.checked) selectedIds.add(id); else selectedIds.delete(id);
      render();
      return;
    }
    const input = event.target.closest(".cart-quantity");
    if (!input || !input.reportValidity()) return;
    void mutate(`/api/cart/items/${encodeURIComponent(input.closest("tr").dataset.cartItemId)}`, "PATCH", { quantity: Number(input.value) });
  });
  cartRoot.querySelector("#cart-select-all").addEventListener("change", (event) => {
    const items = cartTabs.getItems();
    const pending = new Set(cart.pendingIds ?? []);
    for (const item of items) if (!pending.has(item.id) && !item.unavailable) {
      if (event.target.checked) selectedIds.add(item.id); else selectedIds.delete(item.id);
    }
    render();
  });

  const validateOrderChoices = (items, choices) => {
    const suppliers = new Set(items.map((item) => item.result.supplier));
    if (suppliers.has("part-kom")) {
      const deliveries = choices?.partKom?.deliveries;
      if (!Array.isArray(deliveries) || deliveries.length !== 1 || deliveries[0]?.id !== "regular" || deliveries[0]?.type !== "regular") {
        throw new Error("PartKOM не подтвердил обычную доставку.");
      }
    }
  };
  checkoutButton.addEventListener("click", async () => {
    if (!getPricingAccess().canOrder) return;
    if (busy || checking || cart?.testing || !cart?.items.length || !selectedIds.size) return;
    const supplier = cartTabs.getSupplier();
    busy = true;
    render();
    try {
      await refresh();
      if (!isCartOpen()) return;
      if (cart.testing) throw new Error("Дождитесь завершения действия в корзине.");
      const itemIds = cartTabs.getItems()
        .filter((item) => selectedIds.has(item.id) && !cart.pendingIds.includes(item.id) && !item.unavailable).map((item) => item.id);
      if (!itemIds.length) throw new Error("Выберите товары для заказа.");
      const staleIds = itemIds.filter((id) => !isFresh(id));
      if (staleIds.length) {
        setCartRefreshing(true);
        try { await refreshOffers(supplier, staleIds); }
        finally { setCartRefreshing(false); }
        const unavailable = cart.items.find((item) => itemIds.includes(item.id) && item.unavailable);
        if (unavailable) throw new Error(unavailable.unavailable.message);
      }
      status.textContent = "";
      render();
      const items = cartTabs.getItems()
        .filter((item) => selectedIds.has(item.id) && !cart.pendingIds.includes(item.id) && !item.unavailable);
      if (!items.length) throw new Error("Выберите товары для заказа.");
      const choices = await api("/api/cart/order-options", { method: "POST", body: JSON.stringify({ revision: cart.revision, supplier, itemIds }) });
      if (!isCartOpen()) return;
      orderTarget = { supplier, revision: cart.revision, items: structuredClone(items), itemIds, choices };
      orderDialog.classList.remove("is-success");
      orderDialog.querySelector("#cart-order-title").textContent = "Подтверждение заказа";
      orderDialog.querySelector("#cart-order-groups").innerHTML = Object.entries(supplierNames).map(([supplier, name]) => {
        const group = items.filter((item) => item.result.supplier === supplier);
        if (!group.length) return "";
        const count = group.reduce((sum, item) => sum + item.quantity, 0);
        return `<section class="cart-order-group" data-cart-order-supplier="${supplier}" aria-labelledby="cart-order-group-${supplier}">
          <header class="cart-order-group-header"><div><h3 id="cart-order-group-${supplier}">${name}</h3><span>${group.length} поз. / ${count} шт.</span></div>
            <div class="cart-order-group-total">${renderTotals(group)}</div></header>
          <div class="cart-table-scroll"><table class="cart-table cart-order-table"><thead><tr><th>Запчасть</th><th>Наименование / доставка</th>
            <th class="cart-quantity-column">Кол-во</th><th class="cart-price-column">Цена, ₽</th><th class="cart-price-column">Стоимость, ₽</th></tr></thead><tbody>
            ${group.map(({ result, quantity }) => {
              const warnings = matchProductWarnings(result);
              return `<tr${warnings.length ? ' class="offer-row--has-warning"' : ""}><td class="cart-item-part"><span>${escapeHtml(formatBrand(result.brand))}</span>
              <span class="cart-item-article">${escapeHtml(formatArticle(result.article))}</span></td><td class="cart-item-name"><div class="result-title-stack"><span>${escapeHtml(result.title)}</span>${renderWarningBadgeHtml(warnings)}</div>
              <span class="cart-item-warehouse">${escapeHtml(result.warehouse ?? "Склад не указан")}</span>
              <span class="cart-item-warehouse"><span class="${hasOfferDeliveryWarning(result.supplier, result.deliveryDate, result.deliveryDateTo, undefined, result) ? "delivery-date--warning" : ""}"${result.supplier === "rossko" && result.rosskoStockType === 1 ? ' title="Партнёрский склад Росско. Неточные сроки поставки"' : ""}>${escapeHtml(formatDeliveryDate(result.deliveryDate, result.deliveryDateApproximate, result.deliveryDateTo))}</span></span></td>
              <td class="cart-item-quantity" data-label="Кол-во">${quantity}</td><td class="cart-item-price" data-label="Цена, ₽">${renderPrices(result)}</td>
              <td class="cart-item-sum" data-label="Стоимость, ₽">${renderPrices(result, quantity)}</td></tr>`;
            }).join("")}
          </tbody></table></div><p class="cart-order-delivery">Дата поставки с учётом всех товаров: ${escapeHtml(formatCartLatestDeliveryDate(group))}</p></section>`;
      }).join("");
      orderDialog.querySelector("#cart-order-total").innerHTML = renderTotals(items);
      validateOrderChoices(items, choices);
      orderReceipt.hidden = true;
      orderReceipt.textContent = "";
      orderStatus.textContent = "";
      orderStatus.classList.remove("is-error");
      orderAccept.hidden = false;
      orderAccept.disabled = false;
      orderCancel.textContent = "Вернуться в корзину";
      orderDialog.showModal();
    } catch (error) { status.textContent = error.message; }
    finally { busy = false; render(); }
  });
  orderCancel.addEventListener("click", () => orderDialog.close());
  orderDialog.addEventListener("cancel", (event) => { if (checking) event.preventDefault(); });
  orderDialog.addEventListener("close", () => {
    orderTarget = null;
    if (isCartOpen()) (checkoutButton.disabled ? cartRoot.querySelector("#cart-close") : checkoutButton).focus();
  });
  orderDialog.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") return;
    const controls = [...orderDialog.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled)")]
      .filter((element) => element.getClientRects().length > 0);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  orderAccept.addEventListener("click", async () => {
    if (!getPricingAccess().canOrder) return;
    if (busy || checking || !orderTarget || !orderDialog.open) return;
    const { supplier, revision, items, itemIds, choices } = orderTarget;
    const details = choices?.partKom ? { partKom: { deliveryId: "regular" } } : {};
    checking = true;
    orderAccept.disabled = true;
    orderCancel.disabled = true;
    orderStatus.textContent = "Отправляем заказ поставщикам…";
    orderStatus.classList.remove("is-error");
    render();
    try {
      if (cart.revision !== revision) throw new Error("Корзина изменилась. Вернитесь в корзину и проверьте заказ заново.");
      refreshedRevision = null;
      refreshedUntilById.clear();
      const result = await api("/api/cart/order", { method: "POST", body: JSON.stringify({ revision, supplier, itemIds, details }) });
      if (result.supplier !== supplier || !Array.isArray(result.results) || !result.results.length) {
        throw new Error("Не удалось подтвердить результат заказа.");
      }
      const nextCart = validateCart(result.cart);
      const known = new Map(items.map((item) => [item.id, item]));
      const receipts = [];
      const supplierReceiptCards = new Map();
      let accepted = 0;
      let failed = 0;
      let uncertain = 0;
      for (const group of result.results) {
        if (!group || !Object.hasOwn(supplierNames, group.supplier) || !["confirmed", "uncertain"].includes(group.status)) {
          throw new Error("Некорректный результат заказа.");
        }
        if (group.status === "uncertain") {
          failed++;
          uncertain++;
          const row = document.createElement("p");
          row.textContent = typeof group.message === "string" && group.message.length <= 300
            ? group.message : `${supplierNames[group.supplier]}: статус не подтверждён. Проверьте кабинет поставщика перед повторной попыткой.`;
          receipts.push(row);
          continue;
        }
        if (!Array.isArray(group.result?.confirmed) || !Array.isArray(group.result?.rejected)) throw new Error("Некорректный результат заказа.");
        for (const line of group.result.confirmed) {
          if (!known.has(line.id) || !Number.isSafeInteger(line.acceptedQuantity) || line.acceptedQuantity < 1
            || !Array.isArray(line.orderIds) || !line.orderIds.length || line.orderIds.some((id) => typeof id !== "string" || !id || id.length > 100)) {
            throw new Error("Некорректное подтверждение поставщика.");
          }
          const selectedItem = known.get(line.id);
          if (selectedItem.result.supplier !== group.supplier) throw new Error("Некорректное подтверждение поставщика.");
          accepted++;
          const renderedOrderIds = new Set();
          const detailQuantities = new Map();
          const appendReceipt = (orderId, renderReceipt, receipt, exactQuantity = true) => {
            const key = JSON.stringify([group.supplier, orderId]);
            const existing = supplierReceiptCards.get(key);
            const card = renderReceipt(existing?.card);
            if (!card) return;
            renderedOrderIds.add(orderId);
            const order = existing?.order ?? { number: orderId, date: null, items: [] };
            order.date ??= receipt?.orderDate ?? receipt?.createdAt ?? null;
            if (exactQuantity) {
              const quantity = receipt?.quantity ?? receipt?.orderedQuantity ?? line.acceptedQuantity;
              detailQuantities.set(order, (detailQuantities.get(order) ?? 0) + quantity);
              order.items.push(checkoutCopyItem(selectedItem.result, receipt, quantity));
            } else order.itemsLimited = true;
            if (!existing) {
              supplierReceiptCards.set(key, { card, order, supplier: group.supplier });
              receipts.push(card);
            }
          };
          if (group.supplier === "part-kom" && Array.isArray(line.partKomOrders)) {
            for (const receipt of line.partKomOrders) appendReceipt(receipt?.orderNumber,
              (card) => partKomReceiptNode(receipt, line.orderIds, line.acceptedQuantity, card), receipt);
          } else if (group.supplier === "forum-auto") {
            appendReceipt(line.forumAutoOrder?.orderId,
              (card) => forumAutoReceiptNode(line.forumAutoOrder, line.orderIds, line.acceptedQuantity, card), line.forumAutoOrder);
          } else if (group.supplier === "rossko" || group.supplier === "armtek" || group.supplier === "autopiter") {
            const supplierOrders = group.supplier === "rossko" ? line.rosskoOrders : group.supplier === "armtek" ? line.armtekOrders : line.autopiterOrders;
            if (Array.isArray(supplierOrders)) for (const receipt of supplierOrders) appendReceipt(receipt?.orderId,
              (card) => supplierOrderReceiptNode(group.supplier, receipt, line.orderIds, line.acceptedQuantity, selectedItem.result, card), receipt);
          }
          const orderIds = [...new Set(line.orderIds)];
          for (const orderId of orderIds) {
            if (renderedOrderIds.has(orderId)) continue;
            appendReceipt(orderId, (existingCard) => {
              const card = orderReceiptCard(group.supplier, orderId, existingCard);
              const row = document.createElement("p");
              row.className = "cart-supplier-receipt__item";
              const part = [selectedItem.result.article, selectedItem.result.brand, selectedItem.result.title].join(" · ");
              const quantityLabel = orderIds.length === 1 ? "Заказано" : "Подтверждено по позиции во всех заказах";
              row.textContent = `${part} · ${quantityLabel}: ${line.acceptedQuantity} шт.`;
              card.append(row);
              return card;
            }, null, orderIds.length === 1);
          }
          const counted = [...detailQuantities.values()].reduce((total, quantity) => total + quantity, 0);
          if (counted > line.acceptedQuantity || (detailQuantities.size === orderIds.length && counted !== line.acceptedQuantity)) {
            for (const order of detailQuantities.keys()) order.itemsLimited = true;
          }
          if (typeof line.message === "string" && line.message) {
            const note = document.createElement("p");
            note.textContent = line.message;
            receipts.push(note);
          }
        }
        for (const line of group.result.rejected) {
          if (!known.has(line.id) || typeof line.message !== "string") throw new Error("Некорректный отказ поставщика.");
          failed++;
          const row = document.createElement("p");
          row.textContent = `${supplierNames[group.supplier]}: ${line.message}`;
          receipts.push(row);
        }
      }
      if (uncertain && !result.results.some((group) => group.supplier === "armtek" && group.status === "uncertain")
        && accepted + failed < items.length) {
        const row = document.createElement("p");
        row.textContent = `Остальные выбранные товары не отправлялись: ${items.length - accepted - failed} поз.`;
        receipts.push(row);
      }
      cart = nextCart;
      selectedIds.clear();
      render();
      const complete = accepted === items.length && failed === 0 && !items.some((item) => cart.items.some((remaining) => remaining.id === item.id));
      const message = complete ? ""
        : accepted ? "Часть заказа оформлена. Подтверждённые товары удалены из корзины; остальные оставлены для проверки."
          : uncertain ? "Заказ не подтверждён. Проверьте результат у поставщика перед повторной попыткой."
            : "Заказ не оформлен. Поставщик отклонил выбранные товары.";
      copyControls.clear();
      const bulkEntries = [];
      for (const { card, order, supplier } of supplierReceiptCards.values()) {
        const heading = document.createElement("div");
        heading.className = "cart-supplier-receipt__heading";
        const title = card.firstElementChild;
        title.before(heading);
        const options = order.itemsLimited ? { issue: "Поставщик не подтвердил количество по этому номеру заказа." } : undefined;
        bulkEntries.push({ order, supplier, options });
        heading.append(title, copyControls.add(order, supplier, options));
      }
      if (bulkEntries.length > 1) {
        receipts.unshift(copyControls.addBulk(bulkEntries));
      }
      orderReceipt.replaceChildren(...receipts);
      orderReceipt.hidden = false;
      orderReceipt.classList.toggle("is-error", !complete);
      status.textContent = message;
      orderStatus.textContent = message;
      orderDialog.classList.toggle("is-success", complete);
      orderStatus.classList.toggle("is-error", !complete);
      orderDialog.querySelector("#cart-order-title").textContent = complete ? "Заказ" : accepted ? "Часть заказа оформлена"
        : uncertain ? "Статус заказа" : "Заказ не оформлен";
      orderAccept.hidden = true;
      orderCancel.textContent = "Закрыть";
    } catch (error) {
      status.textContent = error.message;
      orderStatus.textContent = error.message;
      orderStatus.classList.add("is-error");
    }
    finally {
      checking = false;
      orderCancel.disabled = false;
      orderCancel.focus();
      try { await refresh(); } catch { render(); } // The saved receipt remains visible if the optional refresh fails.
    }
  });
  const syncPricingAccess = () => {
    const access = getPricingAccess();
    if (!access.canUseCart) {
      badge.hidden = true;
      toggle.hidden = true;
      if (modal.open) modal.close();
      if (orderDialog.open) orderDialog.close();
      rebuildCartQuantities([]);
      return;
    }
    if (cart) render();
    else if (!busy && !checking) void refresh().catch(() => { badge.hidden = true; });
  };
  document.addEventListener("aggregator-auth-ready", syncPricingAccess);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !busy && !checking && getPricingAccess().canUseCart) void refresh().catch(() => {}); }); // Background refresh is optional.
  window.addEventListener("aggregator-product-warnings-changed", () => { if (cart) render(); });
  const waitForAuth = Boolean(document.querySelector("#auth-screen")) && !window.aggregatorAuthState?.ready;
  if (!waitForAuth && getPricingAccess().canUseCart) {
    void refresh().catch(() => { badge.hidden = true; }); // Opening the cart shows any loading error.
  }
  return { renderPrices: render, async addOffers(offers, source) {
    if (!getPricingAccess().canUseCart) return false;
    if (offers.some((item) => item?.supplier === "autopiter") && !(await confirmAutopiterCartAdd(source))) {
      return false;
    }
    const added = await mutate("/api/cart/items/batch", "POST", { offers: offers.map(({ offerId, quantity }) => ({ offerId, quantity })) }, source);
    if (added && source) flyToCart(source);
    return added;
  } };
};
