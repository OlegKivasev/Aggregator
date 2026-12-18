import { createCartToast } from "./cart-toast.js";
import { createPartCardBlock } from "./product-card-lookup.js";

const currencyCodes = {
  643: "RUB", 810: "RUB", 840: "USD", 978: "EUR", 156: "CNY", 398: "KZT", 933: "BYN",
  826: "GBP", 784: "AED", 392: "JPY", 756: "CHF", 949: "TRY",
};
const currencyFormats = new Map();
const decimals = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const quantityFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

function formatMoney(value, currency) {
  if (value === null || value === undefined) return "";
  const code = currencyCodes[currency] ?? currency;
  if (!/^[A-Z]{3}$/.test(code)) return decimals.format(value) + (code ? " " + code : "");
  if (!currencyFormats.has(code)) currencyFormats.set(code, new Intl.NumberFormat("ru-RU", { style: "currency", currency: code }));
  return currencyFormats.get(code).format(value);
}

function formatDate(date) {
  return date ? date.slice(0, 10).split("-").reverse().join(".") : "—";
}

let sharedAddOrderController = null;

export function openAddToSupplierOrderDialog(product, options = {}) {
  if (!sharedAddOrderController) {
    sharedAddOrderController = createNomenclatureAddOrder({});
  }
  sharedAddOrderController?.openDialog?.(product, options);
}

export function createNomenclatureAddOrder(callbacks = {}) {
  if (sharedAddOrderController && sharedAddOrderController._isBound) {
    sharedAddOrderController._mergeCallbacks(callbacks);
    return sharedAddOrderController;
  }
  let { onAdded, onMakeInterchangeable, onMergeProducts, canCheckStockAnalogs, onCheckStockAnalogs } = callbacks;
  const menu = document.getElementById("nomenclature-context-menu");
  const menuButton = document.getElementById("nomenclature-context-add-order");
  const checkAnalogsMenuButton = document.getElementById("nomenclature-context-check-analogs");
  const linkMenuButton = document.getElementById("nomenclature-context-make-interchangeable");
  const mergeMenuButton = document.getElementById("nomenclature-context-merge-products");
  const dialog = document.getElementById("nomenclature-add-order-dialog");
  const form = document.getElementById("nomenclature-add-order-form");
  const productLabel = document.getElementById("nomenclature-add-order-product");
  const qtyInput = document.getElementById("nomenclature-add-order-qty");
  const searchInput = document.getElementById("nomenclature-add-order-search");
  const list = document.getElementById("nomenclature-add-order-list");
  const moreButton = document.getElementById("nomenclature-add-order-more");
  const extraFields = document.getElementById("nomenclature-add-order-extra");
  const priceInput = document.getElementById("nomenclature-add-order-price");
  const returnDaysInput = document.getElementById("nomenclature-add-order-return-days");
  const dateInput = document.getElementById("nomenclature-add-order-date");
  const status = document.getElementById("nomenclature-add-order-status");
  const cancelButton = document.getElementById("nomenclature-add-order-cancel");
  const submitButton = document.getElementById("nomenclature-add-order-submit");
  const showToast = createCartToast(document.body);

  if (!menu || !menuButton || !dialog || !form || !list) {
    return { openMenu() {}, closeMenu() {} };
  }

  let menuProduct = null;
  let menuSelectedProducts = [];
  let dialogProduct = null;
  let selectedOrderId = "";
  let nextCursor = null;
  let orders = [];
  let loadController = null;
  let searchTimer = null;
  let submitting = false;

  const closeMenu = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    menuProduct = null;
    menuSelectedProducts = [];
  };

  const openMenu = (product, event, selectedProducts = []) => {
    if (!product) return;
    event.preventDefault();
    menuProduct = product;
    menuSelectedProducts = Array.isArray(selectedProducts) ? selectedProducts : [];
    if (checkAnalogsMenuButton) {
      const allowed = typeof canCheckStockAnalogs === "function" ? canCheckStockAnalogs() : true;
      checkAnalogsMenuButton.hidden = !(allowed && typeof onCheckStockAnalogs === "function" && product.article?.trim());
    }
    if (linkMenuButton) {
      const canLink = menuSelectedProducts.length >= 2 && typeof onMakeInterchangeable === "function";
      linkMenuButton.hidden = !canLink;
      linkMenuButton.textContent = canLink
        ? `Сделать взаимозаменяемыми (${menuSelectedProducts.length})`
        : "Сделать взаимозаменяемыми";
    }
    if (mergeMenuButton) {
      const canMerge = menuSelectedProducts.length >= 2 && typeof onMergeProducts === "function";
      mergeMenuButton.hidden = !canMerge;
      mergeMenuButton.textContent = canMerge
        ? `Объединить в одну карточку (${menuSelectedProducts.length})`
        : "Объединить в одну карточку";
    }
    menu.hidden = false;
    const width = menu.offsetWidth || 240;
    const height = menu.offsetHeight || 44;
    const left = Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menuButton.focus();
  };

  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !menu.contains(event.target)) closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      event.preventDefault();
      closeMenu();
    }
  });
  window.addEventListener("scroll", closeMenu, { passive: true });
  window.addEventListener("blur", closeMenu);

  const selectedOrder = () => orders.find((order) => order.id === selectedOrderId) ?? null;
  const requiresExtraFields = () => {
    const order = selectedOrder();
    return Boolean(order && order.market !== true);
  };

  const syncExtraFields = () => {
    const required = requiresExtraFields();
    if (extraFields) extraFields.hidden = !required;
    if (priceInput) priceInput.required = required;
    if (returnDaysInput) returnDaysInput.required = required;
    if (dateInput) dateInput.required = required;
  };

  const syncSubmit = () => {
    syncExtraFields();
    const qty = Number(qtyInput.value);
    let valid = !submitting && Boolean(selectedOrderId) && Number.isFinite(qty) && qty > 0;
    if (valid && requiresExtraFields()) {
      const price = Number(priceInput?.value);
      const returnDays = Number(returnDaysInput?.value);
      const expectedDate = dateInput?.value ?? "";
      valid = Number.isFinite(price) && price > 0
        && Number.isSafeInteger(returnDays) && returnDays >= 1 && returnDays <= 9999
        && /^\d{4}-\d{2}-\d{2}$/.test(expectedDate);
    }
    submitButton.disabled = !valid;
  };

  const renderOrders = () => {
    list.replaceChildren();
    if (!orders.length) {
      const empty = document.createElement("p");
      empty.className = "nomenclature-add-order__empty";
      empty.textContent = "Активные заказы поставщикам не найдены.";
      list.append(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const order of orders) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nomenclature-add-order__item";
      button.dataset.orderId = order.id;
      const isSelected = order.id === selectedOrderId;
      button.classList.toggle("is-selected", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));

      const top = document.createElement("div");
      top.className = "nomenclature-add-order__item-top";
      const title = document.createElement("strong");
      title.textContent = `№ ${order.number || "—"} от ${formatDate(order.date)}`;
      const amount = document.createElement("span");
      amount.className = "nomenclature-add-order__item-amount";
      amount.textContent = formatMoney(order.amount, order.currency);
      top.append(title, amount);

      const meta = document.createElement("div");
      meta.className = "nomenclature-add-order__item-meta";
      const parts = [order.supplier || "Поставщик не указан"];
      if (order.buyer) parts.push(`Покупатель: ${order.buyer}`);
      meta.textContent = parts.join(" · ");

      button.append(top, meta);
      fragment.append(button);
    }
    list.append(fragment);
  };

  const loadOrders = async (append = false) => {
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    if (!append) {
      orders = [];
      selectedOrderId = "";
      nextCursor = null;
      list.replaceChildren();
      moreButton.hidden = true;
      syncSubmit();
    }
    status.textContent = "Загружаем заказы поставщикам…";
    delete status.dataset.tone;
    moreButton.disabled = true;
    try {
      const params = new URLSearchParams();
      const query = searchInput.value.trim();
      if (query) params.set("q", query);
      if (append && nextCursor) params.set("after", nextCursor);
      const response = await fetch(`/api/nomenclature/supplier-orders${params.size ? `?${params}` : ""}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await response.json().catch(() => null);
      if (controller !== loadController || !dialog.open) return;
      if (!response.ok || !Array.isArray(payload?.orders)) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить заказы поставщикам.");
      }
      orders = append ? [...orders, ...payload.orders] : payload.orders;
      nextCursor = typeof payload.nextCursor === "string" ? payload.nextCursor : null;
      moreButton.hidden = !nextCursor;
      status.textContent = "";
      renderOrders();
      syncSubmit();
    } catch (error) {
      if (controller !== loadController || !dialog.open) return;
      status.textContent = error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Повторите загрузку."
        : error instanceof Error ? error.message : "Не удалось загрузить заказы поставщикам.";
      status.dataset.tone = "error";
    } finally {
      if (controller === loadController) moreButton.disabled = false;
    }
  };

  let activeOnAdded = null;
  let activeSource = "nomenclature-add-order";

  const openDialog = (product, options = {}) => {
    dialogProduct = product;
    activeOnAdded = typeof options?.onAdded === "function" ? options.onAdded : null;
    activeSource = typeof options?.source === "string" && options.source ? options.source : "nomenclature-add-order";
    selectedOrderId = "";
    orders = [];
    nextCursor = null;
    submitting = false;
    const article = product.article ? ` (${product.article})` : "";
    productLabel.replaceChildren();
    if (product.id) {
      productLabel.append(createPartCardBlock({
        productId: product.id,
        brand: product.brand || "",
        article: product.article || "",
        title: product.name || "",
        brandFirst: false,
      }));
    } else {
      productLabel.textContent = `${product.name}${article}`;
    }
    qtyInput.value = "1";
    searchInput.value = "";
    if (priceInput) priceInput.value = "";
    if (returnDaysInput) returnDaysInput.value = "";
    if (dateInput) dateInput.value = "";
    status.textContent = "";
    delete status.dataset.tone;
    moreButton.hidden = true;
    syncSubmit();
    dialog.showModal();
    void loadOrders(false);
  };

  menuButton.addEventListener("click", () => {
    const product = menuProduct;
    closeMenu();
    if (product) openDialog(product);
  });

  checkAnalogsMenuButton?.addEventListener("click", () => {
    const product = menuProduct;
    closeMenu();
    if (product && product.article?.trim()) onCheckStockAnalogs?.(product);
  });

  linkMenuButton?.addEventListener("click", () => {
    const products = menuSelectedProducts;
    closeMenu();
    if (products.length >= 2) onMakeInterchangeable?.(products);
  });

  mergeMenuButton?.addEventListener("click", () => {
    const products = menuSelectedProducts;
    closeMenu();
    if (products.length >= 2) onMergeProducts?.(products);
  });

  list.addEventListener("click", (event) => {
    const item = event.target.closest("[data-order-id]");
    if (!item || submitting) return;
    selectedOrderId = item.dataset.orderId;
    for (const node of list.querySelectorAll("[data-order-id]")) {
      const active = node.dataset.orderId === selectedOrderId;
      node.classList.toggle("is-selected", active);
      node.setAttribute("aria-pressed", String(active));
    }
    syncSubmit();
  });

  qtyInput.addEventListener("input", syncSubmit);
  priceInput?.addEventListener("input", syncSubmit);
  returnDaysInput?.addEventListener("input", syncSubmit);
  dateInput?.addEventListener("input", syncSubmit);
  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { void loadOrders(false); }, 250);
  });
  moreButton.addEventListener("click", () => {
    if (nextCursor && !moreButton.disabled) void loadOrders(true);
  });
  cancelButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (submitting) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    clearTimeout(searchTimer);
    loadController?.abort();
    loadController = null;
    dialogProduct = null;
    selectedOrderId = "";
    orders = [];
    nextCursor = null;
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!dialogProduct || !selectedOrderId || submitting) return;
    const quantity = Number(qtyInput.value);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      status.textContent = "Укажите корректное количество товара.";
      status.dataset.tone = "error";
      return;
    }
    const payloadBody = { orderId: selectedOrderId, productId: dialogProduct.id, quantity };
    if (requiresExtraFields()) {
      const price = Number(priceInput?.value);
      const returnDays = Number(returnDaysInput?.value);
      const expectedDate = dateInput?.value ?? "";
      if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(returnDays) || returnDays < 1 || returnDays > 9999
        || !/^\d{4}-\d{2}-\d{2}$/.test(expectedDate)) {
        status.textContent = "Для этого поставщика обязательно укажите цену, количество дней на возврат и дату поступления.";
        status.dataset.tone = "error";
        return;
      }
      payloadBody.price = price;
      payloadBody.returnDays = returnDays;
      payloadBody.expectedDate = expectedDate;
    }
    submitting = true;
    qtyInput.disabled = true;
    searchInput.disabled = true;
    if (priceInput) priceInput.disabled = true;
    if (returnDaysInput) returnDaysInput.disabled = true;
    if (dateInput) dateInput.disabled = true;
    cancelButton.disabled = true;
    moreButton.disabled = true;
    submitButton.disabled = true;
    status.textContent = "Добавляем товар в заказ…";
    delete status.dataset.tone;
    try {
      const response = await fetch("/api/nomenclature/supplier-orders/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payloadBody),
        signal: AbortSignal.timeout(35_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось добавить товар в заказ поставщику.");
      }
      const addedProduct = dialogProduct;
      const targetOrderId = payload.orderId || selectedOrderId;
      const addedQty = payload.quantity ?? quantity;
      const number = payload.orderNumber ? `№ ${payload.orderNumber}` : "";
      const qtyText = quantityFormat.format(addedQty);
      const notice = payload.warning
        ? `Товар добавлен в заказ ${number} (${qtyText} шт.), но сохранён без проведения: ${payload.warning}`
        : `Товар добавлен в заказ поставщику ${number} (${qtyText} шт.).`;
      const eventSource = activeSource;
      dialog.close();
      showToast(notice, Boolean(payload.warning));
      activeOnAdded?.(addedProduct, payload);
      activeOnAdded = null;
      onAdded?.(addedProduct, payload);
      window.dispatchEvent(new CustomEvent("aggregator-supplier-orders-changed", {
        detail: {
          source: eventSource,
          orderId: targetOrderId,
          productId: addedProduct.id,
          quantity: addedQty,
          posted: Boolean(payload.posted),
        },
      }));
    } catch (error) {
      status.textContent = error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Проверьте заказ в 1С перед повтором."
        : error instanceof Error ? error.message : "Не удалось добавить товар в заказ поставщику.";
      status.dataset.tone = "error";
    } finally {
      submitting = false;
      qtyInput.disabled = false;
      searchInput.disabled = false;
      if (priceInput) priceInput.disabled = false;
      if (returnDaysInput) returnDaysInput.disabled = false;
      if (dateInput) dateInput.disabled = false;
      cancelButton.disabled = false;
      moreButton.disabled = false;
      syncSubmit();
    }
  });

  const controller = {
    _isBound: true,
    _mergeCallbacks(next = {}) {
      if (typeof next.onAdded === "function") onAdded = next.onAdded;
      if (typeof next.onMakeInterchangeable === "function") onMakeInterchangeable = next.onMakeInterchangeable;
      if (typeof next.onMergeProducts === "function") onMergeProducts = next.onMergeProducts;
      if (typeof next.canCheckStockAnalogs === "function") canCheckStockAnalogs = next.canCheckStockAnalogs;
      if (typeof next.onCheckStockAnalogs === "function") onCheckStockAnalogs = next.onCheckStockAnalogs;
    },
    openMenu,
    closeMenu,
    openDialog,
  };
  sharedAddOrderController = controller;
  return controller;
}
