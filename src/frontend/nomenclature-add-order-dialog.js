import { createCartToast } from "./cart-toast.js";
import { createPartCardBlock } from "./product-card-lookup.js";
import { localDate, positionFloatingDropdown } from "./onec-ui-kit.js?v=dg-kit-29";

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

function todayIsoDate() {
  return localDate().slice(0, 10);
}

function canCreateNewOrder() {
  const auth = window.aggregatorAuthState;
  if (!auth || !auth.enabled) return true;
  const user = auth.user;
  if (!user || user.remoteReadOnly) return false;
  return Boolean(user.isAdmin || (Array.isArray(user.permissions) && user.permissions.includes("purchasing")));
}

let sharedAddOrderController = null;
let cachedNewOrderTemplate = null;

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
  let { onAdded, onMakeInterchangeable, onMergeProducts, canCheckStockAnalogs, onCheckStockAnalogs, canFindInPricing, onFindInPricing } = callbacks;
  const menu = document.getElementById("nomenclature-context-menu");
  const menuButton = document.getElementById("nomenclature-context-add-order");
  const findPricingMenuButton = document.getElementById("nomenclature-context-find-pricing");
  const checkAnalogsMenuButton = document.getElementById("nomenclature-context-check-analogs");
  const linkMenuButton = document.getElementById("nomenclature-context-make-interchangeable");
  const mergeMenuButton = document.getElementById("nomenclature-context-merge-products");
  const dialog = document.getElementById("nomenclature-add-order-dialog");
  const form = document.getElementById("nomenclature-add-order-form");
  const productLabel = document.getElementById("nomenclature-add-order-product");
  const modeTabs = document.getElementById("nomenclature-add-order-mode-tabs");
  const selectTabBtn = document.getElementById("nomenclature-add-order-tab-select");
  const createTabBtn = document.getElementById("nomenclature-add-order-tab-create");
  const qtyInput = document.getElementById("nomenclature-add-order-qty");
  const searchField = document.getElementById("nomenclature-add-order-search-field");
  const searchInput = document.getElementById("nomenclature-add-order-search");
  const partyField = document.getElementById("nomenclature-add-order-party-field");
  const partyInput = document.getElementById("nomenclature-add-order-party");
  const partyList = document.getElementById("nomenclature-add-order-party-list");
  const createFields = document.getElementById("nomenclature-add-order-create-fields");
  const contractInput = document.getElementById("nomenclature-add-order-contract");
  const contractList = document.getElementById("nomenclature-add-order-contract-list");
  const buyerInput = document.getElementById("nomenclature-add-order-buyer");
  const buyerList = document.getElementById("nomenclature-add-order-buyer-list");
  const newWoNote = document.getElementById("nomenclature-add-order-new-wo-note");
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
  let mode = "select"; // "select" | "create"
  let selectedOrderId = "";
  let nextCursor = null;
  let orders = [];
  let loadController = null;
  let templatePromise = null;
  let searchTimer = null;
  let submitting = false;

  const createModel = {
    partyId: "",
    party: "",
    market: false,
    contractId: "",
    contract: "",
    customerOrderId: "",
    customerOrder: "",
    newWorkOrder: null,
  };

  const resetCreateModel = () => {
    createModel.partyId = "";
    createModel.party = "";
    createModel.market = false;
    createModel.contractId = "";
    createModel.contract = "";
    createModel.customerOrderId = "";
    createModel.customerOrder = "";
    createModel.newWorkOrder = null;
    if (partyInput) partyInput.value = "";
    if (contractInput) contractInput.value = "";
    if (buyerInput) buyerInput.value = "";
    if (newWoNote) newWoNote.hidden = true;
  };

  const ensureNewOrderTemplate = () => {
    if (cachedNewOrderTemplate) return Promise.resolve(cachedNewOrderTemplate);
    if (templatePromise) return templatePromise;
    templatePromise = fetch("/api/purchasing/supplier-orders/new", {
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    })
      .then((res) => (res.ok ? res.json().catch(() => null) : null))
      .then((tpl) => {
        if (tpl && tpl.view === "newOrder") {
          cachedNewOrderTemplate = tpl;
        }
        return cachedNewOrderTemplate;
      })
      .catch(() => null)
      .finally(() => { templatePromise = null; });
    return templatePromise;
  };

  const openPickers = [];
  const closeAllPickers = (except = null) => {
    for (const p of openPickers) {
      if (p !== except) p.close();
    }
  };

  const attachLookupPicker = ({ input, listEl, field, getPartyId, onPick, onClear }) => {
    if (!input || !listEl) return { open() {}, close() {} };
    let pending = null;
    let timer = null;

    const close = () => {
      clearTimeout(timer);
      pending?.abort();
      pending = null;
      listEl.hidden = true;
    };

    const choose = (item) => {
      close();
      onPick(item);
    };

    const runLookup = async (rawQuery) => {
      clearTimeout(timer);
      pending?.abort();
      if (!dialog.open || submitting) return;
      if (field === "contractId" && !getPartyId?.()) {
        listEl.replaceChildren(Object.assign(document.createElement("div"), {
          className: "nomenclature-add-order__choices-empty",
          textContent: "Сначала выберите поставщика",
        }));
        listEl.hidden = false;
        positionFloatingDropdown(listEl, input, { minWidth: 240, maxWidth: 440, preferredMaxHeight: 220 });
        return;
      }
      const ctrl = pending = new AbortController();
      listEl.replaceChildren(Object.assign(document.createElement("div"), {
        className: "nomenclature-add-order__choices-empty",
        textContent: "Поиск в 1С…",
      }));
      listEl.hidden = false;
      positionFloatingDropdown(listEl, input, { minWidth: 260, maxWidth: 460, preferredMaxHeight: 240 });
      try {
        const res = await fetch("/api/purchasing/documents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operation: "lookup",
            field,
            partyId: getPartyId?.() || "",
            query: String(rawQuery ?? "").trim(),
            date: localDate(),
            barcode: false,
          }),
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(25_000)]),
        });
        const data = await res.json().catch(() => null);
        if (ctrl.signal.aborted || pending !== ctrl || !dialog.open) return;
        if (!res.ok) throw new Error(data?.message || "Ошибка поиска в 1С");
        const items = Array.isArray(data?.items) ? data.items : [];
        if (!items.length) {
          listEl.replaceChildren(Object.assign(document.createElement("div"), {
            className: "nomenclature-add-order__choices-empty",
            textContent: "Ничего не найдено",
          }));
        } else {
          const frag = document.createDocumentFragment();
          for (const item of items) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.dataset.choiceId = item.id || "";
            if (item.orderKind) btn.dataset.orderKind = item.orderKind;
            const label = document.createElement("span");
            label.textContent = item.name || "—";
            btn.append(label);
            if (item.orderKind === "newWorkOrder") {
              const badge = document.createElement("span");
              badge.className = "nomenclature-add-order__choice-badge";
              badge.textContent = "+ Новый З-Н";
              btn.append(badge);
            }
            btn.onmousedown = (e) => e.preventDefault();
            btn.onclick = () => choose(item);
            frag.append(btn);
          }
          listEl.replaceChildren(frag);
        }
        positionFloatingDropdown(listEl, input, { minWidth: 260, maxWidth: 460, preferredMaxHeight: 240 });
      } catch (err) {
        if (ctrl.signal.aborted || pending !== ctrl || !dialog.open) return;
        listEl.replaceChildren(Object.assign(document.createElement("div"), {
          className: "nomenclature-add-order__choices-empty",
          textContent: err?.message || "Не удалось загрузить справочник 1С",
        }));
      }
    };

    const picker = {
      open(q = input.value) {
        closeAllPickers(picker);
        void runLookup(q);
      },
      close,
      isOpen: () => !listEl.hidden,
      contains: (target) => input.contains(target) || listEl.contains(target),
    };
    openPickers.push(picker);

    input.addEventListener("focus", () => {
      if (submitting) return;
      closeAllPickers(picker);
      void runLookup(input.value);
    });
    input.addEventListener("input", () => {
      onClear?.();
      clearTimeout(timer);
      timer = setTimeout(() => { void runLookup(input.value); }, 180);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !listEl.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Enter" && !listEl.hidden) {
        const firstBtn = listEl.querySelector("button[data-choice-id]");
        if (firstBtn) {
          e.preventDefault();
          firstBtn.click();
        }
      }
    });

    return picker;
  };

  const partyPicker = attachLookupPicker({
    input: partyInput,
    listEl: partyList,
    field: "partyId",
    onPick(item) {
      createModel.partyId = item.id || "";
      createModel.party = item.name || "";
      createModel.market = /^рынок$/i.test(createModel.party.trim());
      if (partyInput) partyInput.value = createModel.party;
      if (item.contractId) {
        createModel.contractId = item.contractId;
        createModel.contract = item.contract || "Основной договор";
        if (contractInput) contractInput.value = createModel.contract;
      } else {
        createModel.contractId = "";
        createModel.contract = "";
        if (contractInput) contractInput.value = "";
      }
      if (!createModel.market) {
        if (returnDaysInput && !returnDaysInput.value) returnDaysInput.value = "14";
        if (dateInput && !dateInput.value) dateInput.value = todayIsoDate();
      }
      syncSubmit();
    },
    onClear() {
      if (createModel.partyId) {
        createModel.partyId = "";
        createModel.party = "";
        createModel.market = false;
        createModel.contractId = "";
        createModel.contract = "";
        if (contractInput) contractInput.value = "";
        syncSubmit();
      }
    },
  });

  attachLookupPicker({
    input: contractInput,
    listEl: contractList,
    field: "contractId",
    getPartyId: () => createModel.partyId,
    onPick(item) {
      createModel.contractId = item.id || "";
      createModel.contract = item.name || "";
      if (contractInput) contractInput.value = createModel.contract;
      syncSubmit();
    },
    onClear() {
      createModel.contractId = "";
      createModel.contract = "";
    },
  });

  attachLookupPicker({
    input: buyerInput,
    listEl: buyerList,
    field: "supplierOrderId",
    onPick(item) {
      if (item.orderKind === "newWorkOrder" && item.id) {
        createModel.customerOrderId = "";
        createModel.newWorkOrder = { partyId: item.id, contractId: item.contractId || "" };
        createModel.customerOrder = item.name || "";
      } else {
        createModel.customerOrderId = item.id || "";
        createModel.newWorkOrder = null;
        createModel.customerOrder = item.name || "";
      }
      if (buyerInput) buyerInput.value = createModel.customerOrder;
      if (newWoNote) newWoNote.hidden = !createModel.newWorkOrder;
    },
    onClear() {
      createModel.customerOrderId = "";
      createModel.newWorkOrder = null;
      createModel.customerOrder = "";
      if (newWoNote) newWoNote.hidden = true;
    },
  });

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
    if (findPricingMenuButton) {
      const allowed = typeof canFindInPricing === "function" ? canFindInPricing() : false;
      findPricingMenuButton.hidden = !(allowed && typeof onFindInPricing === "function" && product.article?.trim());
    }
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
    for (const p of openPickers) {
      if (p.isOpen() && !p.contains(event.target)) p.close();
    }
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
    if (mode === "create") {
      return Boolean(createModel.partyId && !createModel.market);
    }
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

  const syncModeUi = () => {
    const isCreate = mode === "create";
    const allowCreate = canCreateNewOrder();
    if (modeTabs) modeTabs.hidden = !allowCreate;
    if (selectTabBtn) {
      selectTabBtn.classList.toggle("is-active", !isCreate);
      selectTabBtn.setAttribute("aria-selected", String(!isCreate));
    }
    if (createTabBtn) {
      createTabBtn.classList.toggle("is-active", isCreate);
      createTabBtn.setAttribute("aria-selected", String(isCreate));
    }
    if (searchField) searchField.hidden = isCreate;
    if (partyField) partyField.hidden = !isCreate;
    if (createFields) createFields.hidden = !isCreate;
    list.hidden = isCreate;
    moreButton.hidden = isCreate || !nextCursor;
    submitButton.textContent = isCreate ? "Создать и добавить" : "Добавить";
  };

  const syncSubmit = () => {
    syncModeUi();
    syncExtraFields();
    const qty = Number(qtyInput.value);
    const hasTarget = mode === "create" ? Boolean(createModel.partyId) : Boolean(selectedOrderId);
    let valid = !submitting && hasTarget && Number.isFinite(qty) && qty > 0;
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

  const switchMode = (nextMode, { prefillSupplier = "" } = {}) => {
    if (nextMode === "create" && !canCreateNewOrder()) return;
    if (submitting) return;
    closeAllPickers();
    mode = nextMode;
    status.textContent = "";
    delete status.dataset.tone;
    if (mode === "create") {
      void ensureNewOrderTemplate();
      if (returnDaysInput && !returnDaysInput.value) returnDaysInput.value = "14";
      if (dateInput && !dateInput.value) dateInput.value = todayIsoDate();
      syncSubmit();
      if (prefillSupplier && partyInput && !createModel.partyId) {
        partyInput.value = prefillSupplier;
        partyInput.focus();
        partyPicker.open(prefillSupplier);
      } else if (partyInput && !createModel.partyId) {
        partyInput.focus();
      }
    } else {
      syncSubmit();
      searchInput.focus();
    }
  };

  selectTabBtn?.addEventListener("click", () => switchMode("select"));
  createTabBtn?.addEventListener("click", () => switchMode("create", { prefillSupplier: searchInput.value.trim() }));

  const renderOrders = () => {
    list.replaceChildren();
    if (!orders.length) {
      const wrap = document.createElement("div");
      wrap.className = "nomenclature-add-order__empty-wrap";
      const empty = document.createElement("p");
      empty.className = "nomenclature-add-order__empty";
      empty.textContent = "Активные заказы поставщикам не найдены.";
      wrap.append(empty);
      if (canCreateNewOrder()) {
        const q = searchInput.value.trim();
        const createBtn = document.createElement("button");
        createBtn.type = "button";
        createBtn.className = "btn btn-light nomenclature-add-order__empty-create-btn";
        createBtn.dataset.action = "create-new-supplier-order";
        createBtn.textContent = q
          ? `+ Создать новый заказ («${q.length > 28 ? `${q.slice(0, 27)}…` : q}»)`
          : "+ Создать новый заказ поставщику";
        createBtn.onclick = () => switchMode("create", { prefillSupplier: q });
        wrap.append(createBtn);
      }
      list.append(wrap);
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
      moreButton.hidden = mode !== "select" || !nextCursor;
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
    mode = "select";
    selectedOrderId = "";
    orders = [];
    nextCursor = null;
    submitting = false;
    closeAllPickers();
    resetCreateModel();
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

  findPricingMenuButton?.addEventListener("click", () => {
    const product = menuProduct;
    closeMenu();
    if (product && product.article?.trim()) onFindInPricing?.(product.article.trim());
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
    closeAllPickers();
    dialogProduct = null;
    selectedOrderId = "";
    orders = [];
    nextCursor = null;
    mode = "select";
    resetCreateModel();
  });

  const setFormControlsDisabled = (disabled) => {
    qtyInput.disabled = disabled;
    searchInput.disabled = disabled;
    if (partyInput) partyInput.disabled = disabled;
    if (contractInput) contractInput.disabled = disabled;
    if (buyerInput) buyerInput.disabled = disabled;
    if (selectTabBtn) selectTabBtn.disabled = disabled;
    if (createTabBtn) createTabBtn.disabled = disabled;
    if (priceInput) priceInput.disabled = disabled;
    if (returnDaysInput) returnDaysInput.disabled = disabled;
    if (dateInput) dateInput.disabled = disabled;
    cancelButton.disabled = disabled;
    moreButton.disabled = disabled;
    submitButton.disabled = disabled;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!dialogProduct || submitting) return;
    const quantity = Number(qtyInput.value);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      status.textContent = "Укажите корректное количество товара.";
      status.dataset.tone = "error";
      return;
    }

    if (mode === "create") {
      if (!createModel.partyId) {
        status.textContent = "Выберите поставщика из списка 1С.";
        status.dataset.tone = "error";
        partyInput?.focus();
        return;
      }
      let price = null;
      let returnDays = 0;
      let expectedDate = null;
      if (!createModel.market) {
        price = Number(priceInput?.value);
        returnDays = Number(returnDaysInput?.value);
        expectedDate = dateInput?.value ?? "";
        if (!Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(returnDays) || returnDays < 1 || returnDays > 9999
          || !/^\d{4}-\d{2}-\d{2}$/.test(expectedDate)) {
          status.textContent = "Для этого поставщика обязательно укажите цену, количество дней на возврат и дату поступления.";
          status.dataset.tone = "error";
          return;
        }
      }
      closeAllPickers();
      submitting = true;
      setFormControlsDisabled(true);
      const creatingNewWo = Boolean(createModel.newWorkOrder && !createModel.customerOrderId);
      status.textContent = creatingNewWo
        ? "Создаём заказ-наряд и новый заказ поставщику в 1С…"
        : "Создаём новый заказ поставщику в 1С…";
      delete status.dataset.tone;
      try {
        const tpl = await ensureNewOrderTemplate();
        const saveBody = {
          orderId: "",
          version: "",
          date: tpl?.date || localDate(),
          stateId: tpl?.stateId || "",
          partyId: createModel.partyId,
          contractId: createModel.contractId || "",
          customerOrderId: createModel.customerOrderId || "",
          ...(creatingNewWo ? { newWorkOrder: createModel.newWorkOrder } : {}),
          organizationId: tpl?.organizationId || "",
          warehouseId: tpl?.warehouseId || "",
          incomingNumber: "",
          incomingDate: "",
          comment: "",
          vat: false,
          vatIncluded: true,
          post: true,
          rows: [{
            productId: dialogProduct.id,
            quantity,
            price,
            vatRateId: "",
            returnDays,
            expectedDate,
            cancelled: false,
          }],
        };
        const response = await fetch("/api/purchasing/supplier-orders/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(saveBody),
          signal: AbortSignal.timeout(65_000),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.ok) {
          throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось создать заказ поставщику в 1С.");
        }
        const addedProduct = dialogProduct;
        const createdOrderId = payload.orderId || payload.order?.id || "";
        const orderNumber = payload.order?.number ? `№ ${payload.order.number}` : "";
        const qtyText = quantityFormat.format(quantity);
        const notice = payload.warning
          ? `Создан заказ поставщику ${orderNumber} (${qtyText} шт.), сохранён без проведения: ${payload.warning}`
          : `Создан заказ поставщику ${orderNumber} (${qtyText} шт.).`;
        const eventSource = activeSource;
        const linkedCustomerOrderId = createModel.customerOrderId || payload.order?.customerOrderId || "";
        const hadLinkedCustomer = Boolean(linkedCustomerOrderId || creatingNewWo);
        dialog.close();
        showToast(notice, Boolean(payload.warning));
        activeOnAdded?.(addedProduct, { ...payload, orderId: createdOrderId, orderNumber: payload.order?.number || "", quantity });
        activeOnAdded = null;
        onAdded?.(addedProduct, { ...payload, orderId: createdOrderId, orderNumber: payload.order?.number || "", quantity });
        window.dispatchEvent(new CustomEvent("aggregator-supplier-orders-changed", {
          detail: {
            source: eventSource,
            orderId: createdOrderId,
            productId: addedProduct.id,
            quantity,
            posted: Boolean(payload.posted),
            created: true,
          },
        }));
        if (hadLinkedCustomer) {
          if (linkedCustomerOrderId) {
            document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", {
              detail: { documentId: linkedCustomerOrderId, source: "supplier-order-create" },
            }));
          }
          document.dispatchEvent(new Event("orders-updated"));
        }
      } catch (error) {
        status.textContent = error?.name === "TimeoutError"
          ? "1С не ответила вовремя. Проверьте заказ в 1С перед повтором."
          : error instanceof Error ? error.message : "Не удалось создать заказ поставщику.";
        status.dataset.tone = "error";
      } finally {
        submitting = false;
        setFormControlsDisabled(false);
        syncSubmit();
      }
      return;
    }

    if (!selectedOrderId) return;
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
    setFormControlsDisabled(true);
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
      setFormControlsDisabled(false);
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
      if (typeof next.canFindInPricing === "function") canFindInPricing = next.canFindInPricing;
      if (typeof next.onFindInPricing === "function") onFindInPricing = next.onFindInPricing;
    },
    openMenu,
    closeMenu,
    openDialog,
  };
  sharedAddOrderController = controller;
  return controller;
}
