import {
  createStockReplacementsPopover,
  dgConfirmDialog,
  money as moneyFormatter,
  playScanErrorSound,
  qtyFmt as qtyFormatter,
} from "./onec-ui-kit.js?v=dg-kit-29";
const money = (v) => moneyFormatter.format(Number(v) || 0);
const qtyFmt = (v) => qtyFormatter.format(Number(v) || 0);
import {
  applyStockIndication,
  renderStockGroups,
  stockColumnHeader,
  stockQuantity,
} from "./stock-details.js?v=split-stock-1";
import { createBatterySerialsBanner } from "./battery-serials-banner.js?v=bat-2";
import { openProductCard } from "./product-card.js?v=pcard-redesign-3";
import { createHidBarcodeScanner } from "./hid-barcode-scanner.js";
import { allCompactArticleKeys, compactArticleKey } from "./article-variants.js";
import {
  formatCertificatesButtonLabel,
  recalculateRmkCheck,
  round2,
  round3,
} from "./rmk-calculations.js";

const DEVICE_SETTING_KEY = "autoservice.rmk.deviceSettingId";
const RMK_ENDPOINT = "/api/sales/rmk";

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const fmtDateTime = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
};

const parseDecimalInput = (raw, fallback = 0) => {
  const cleaned = String(raw ?? "").replace(/\s+/g, "").replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
};

async function apiRmk(payload, signal) {
  const response = await fetch(RMK_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || `Ошибка РМК (${response.status})`);
  }
  return data;
}

export function bootstrapRmk(section) {
  if (!section) return { setActive() {} };

  const state = {
    active: false,
    bootstrapped: false,
    loading: false,
    submitting: false,
    settings: [],
    activeSettingId: "",
    pricing: {
      cashPriceTypeId: "",
      cardPriceTypeId: "",
      noMarkupPriceTypeId: "",
      noMarkupProductIds: [],
      cashIncludesVat: true,
      cardIncludesVat: true,
      maxCashDiscountPct: 20,
      maxCardDiscountPct: 23,
    },
    shift: null,
    cashier: { fio: "Кассир", oneCUserName: "", oneCUserId: "", isAdmin: false },
    mode: "sale", // "sale" | "return"
    sourceCheckId: "",
    sourceCheckNumber: "",
    returnReason: "",
    view: "check", // "check" | "catalog"
    rightPane: "summary", // "summary" | "customer" | "payment"
    checkDiscountOpen: false,
    cashMode: false, // Оплата наличными (галочка)
    items: [], // { uid, productId, code, article, name, unitName, cashPrice, cardPrice, noMarkup, manualPrice, qty, discountValue, discountMode, quantity, stockDetails, stockColor, barcodes }
    selectedUid: null,
    checkDiscount: { value: 0, mode: "pct" },
    customer: null, // { id, name, mainContact, debt }
    certificates: [], // { id, code, availableAmount, amount }
    payment: {
      method: "card", // "cash" | "card" | "mixed"
      cashAmount: 0,
      cashReceived: 0,
      cardAmount: 0,
      acquiringTerminalId: "",
    },
    comment: "",
    idempotencyKey: "",
    catalog: {
      query: "",
      items: [],
      hasMore: false,
      loading: false,
      selectedIndex: 0,
      abort: null,
    },
    banner: null, // { type: "error"|"warn"|"ok", text: string }
    pendingBarcodes: [],
    scanningBarcode: false,
  };

  let uidCounter = 1;
  let bannerTimer = null;
  let catalogSearchTimer = null;
  let activeDialogBarcodeHandler = null;
  let activeDialogSearchInput = null;

  const getActiveSetting = () =>
    state.settings.find((s) => s.id === state.activeSettingId) || state.settings[0] || null;

  const getSavedDeviceSettingId = () => {
    try {
      return localStorage.getItem(DEVICE_SETTING_KEY) || "";
    } catch {
      return "";
    }
  };

  const saveDeviceSettingId = (id) => {
    try {
      if (id) localStorage.setItem(DEVICE_SETTING_KEY, id);
      else localStorage.removeItem(DEVICE_SETTING_KEY);
    } catch {
      // ignore storage errors
    }
  };

  const getCalc = () => recalculateRmkCheck({
    items: state.items,
    cashMode: state.cashMode,
    mode: state.mode,
    isAdmin: Boolean(state.cashier.isAdmin),
    maxCashDiscountPct: state.pricing.maxCashDiscountPct ?? 20,
    maxCardDiscountPct: state.pricing.maxCardDiscountPct ?? 23,
    checkDiscount: state.checkDiscount,
    certificates: state.certificates,
  });

  const showBanner = (type, text, autoHideMs = 0) => {
    if (bannerTimer) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }
    state.banner = text ? { type, text } : null;
    renderBanner();
    if (autoHideMs > 0 && text) {
      bannerTimer = setTimeout(() => {
        state.banner = null;
        renderBanner();
      }, autoHideMs);
    }
  };

  // ==================== Базовая разметка секции ====================
  section.classList.add("rmk-section");
  section.replaceChildren();

  const topbar = el("header", "rmk-topbar");
  const topLeft = el("div", "rmk-topbar__left");
  const topRight = el("div", "rmk-topbar__right");
  topbar.append(topLeft, topRight);

  const catalogOpenBtn = el("button", "rmk-btn rmk-btn--icon");
  catalogOpenBtn.type = "button";
  catalogOpenBtn.title = "Каталог товаров (F4)";
  catalogOpenBtn.setAttribute("aria-label", "Открыть каталог товаров");
  catalogOpenBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="9" r="5.8"/><path d="m13.5 13.5 3.6 3.6" stroke-linecap="round"/></svg>`;

  const titleGroup = el("div", "rmk-title-group");
  const titleEl = el("h2", "rmk-title", "Продажа");
  const modeBadge = el("span", "rmk-badge rmk-badge--return", "Возврат");
  modeBadge.hidden = true;
  const shiftBadge = el("span", "rmk-badge rmk-badge--closed", "Смена закрыта");
  shiftBadge.style.cursor = "pointer";
  shiftBadge.title = "Нажмите, чтобы обновить состояние смены из 1С";
  shiftBadge.onclick = () => {
    if (!state.loading) void loadBootstrap(state.activeSettingId);
  };
  const deviceBadge = el("span", "rmk-badge rmk-badge--device");
  deviceBadge.hidden = true;
  titleGroup.append(titleEl, modeBadge, shiftBadge, deviceBadge);
  topLeft.append(catalogOpenBtn, titleGroup);

  const clearCheckBtn = el("button", "rmk-btn rmk-btn--icon");
  clearCheckBtn.type = "button";
  clearCheckBtn.title = "Очистить текущий чек";
  clearCheckBtn.setAttribute("aria-label", "Очистить чек");
  clearCheckBtn.textContent = "×";

  // Выпадающее меню Режим ▾
  const modeWrap = el("div", "rmk-dropdown");
  const modeBtn = el("button", "rmk-btn", "Режим ▾");
  modeBtn.type = "button";
  const modeMenu = el("div", "rmk-dropdown__menu");
  modeMenu.hidden = true;
  const modeSaleItem = el("button", "rmk-dropdown__item is-active", "Продажа");
  modeSaleItem.type = "button";
  const modeReturnItem = el("button", "rmk-dropdown__item", "Возврат продажи");
  modeReturnItem.type = "button";
  modeMenu.append(modeSaleItem, modeReturnItem);
  modeWrap.append(modeBtn, modeMenu);

  // Выпадающее меню Ещё ▾
  const moreWrap = el("div", "rmk-dropdown");
  const moreBtn = el("button", "rmk-btn", "Ещё ▾");
  moreBtn.type = "button";
  const moreMenu = el("div", "rmk-dropdown__menu");
  moreMenu.hidden = true;
  const openShiftItem = el("button", "rmk-dropdown__item", "Открыть смену");
  openShiftItem.type = "button";
  const closeShiftItem = el("button", "rmk-dropdown__item", "Закрыть смену (Отчёт о розн. продажах)");
  closeShiftItem.type = "button";
  const retailReportsItem = el("button", "rmk-dropdown__item", "Отчёты о розничных продажах");
  retailReportsItem.type = "button";
  const deviceBindItem = el("button", "rmk-dropdown__item", "Привязка кассы (устройство)");
  deviceBindItem.type = "button";
  const refreshCtxItem = el("button", "rmk-dropdown__item", "Обновить данные из 1С");
  refreshCtxItem.type = "button";
  moreMenu.append(
    openShiftItem,
    closeShiftItem,
    el("div", "rmk-dropdown__divider"),
    retailReportsItem,
    el("div", "rmk-dropdown__divider"),
    deviceBindItem,
    refreshCtxItem,
  );
  moreWrap.append(moreBtn, moreMenu);

  topRight.append(clearCheckBtn, modeWrap, moreWrap);

  const bannerEl = el("div", "rmk-banner");
  bannerEl.hidden = true;
  bannerEl.setAttribute("role", "status");

  const bodyEl = el("div", "rmk-body");

  // Единый поповер остатков/замен/аналогов (переиспользуется для каталога и глазика строки)
  const stockPopoverApi = createStockReplacementsPopover({
    id: "rmk-stock-popover",
    onOpenProduct: (line, trigger) => {
      if (line?.id) openProductCard({ id: line.id, name: line.name, article: line.article || "" }, trigger);
    },
  });
  const closeStockPopover = () => stockPopoverApi.close();

  // Модальный хост для диалогов РМК
  const dialogEl = el("dialog", "rmk-dialog");
  section.append(topbar, bannerEl, bodyEl, dialogEl);

  const closeMenus = () => {
    modeMenu.hidden = true;
    moreMenu.hidden = true;
  };

  document.addEventListener("click", (e) => {
    if (!modeWrap.contains(e.target)) modeMenu.hidden = true;
    if (!moreWrap.contains(e.target)) moreMenu.hidden = true;
  });

  // ==================== Рендер шапки и баннера ====================
  function renderBanner() {
    if (!state.banner) {
      bannerEl.hidden = true;
      bannerEl.replaceChildren();
      return;
    }
    bannerEl.hidden = false;
    bannerEl.className = `rmk-banner rmk-banner--${state.banner.type}`;
    const txt = el("span", "", state.banner.text);
    const closeBtn = el("button", "rmk-btn rmk-btn--icon", "×");
    closeBtn.type = "button";
    closeBtn.onclick = () => showBanner("", "");
    bannerEl.replaceChildren(txt, closeBtn);
  }

  function renderHeader() {
    const cashierLabel = state.cashier.oneCUserName || state.cashier.fio || "Кассир";
    const opTitle = state.mode === "sale" ? "Продажа" : "Возврат продажи";
    titleEl.textContent = `${opTitle}, кассир: ${cashierLabel}`;

    modeBadge.hidden = state.mode !== "return";
    modeBadge.textContent = state.sourceCheckNumber
      ? `Возврат по чеку № ${state.sourceCheckNumber}`
      : "Возврат без чека";

    const sh = state.shift;
    if (!sh) {
      shiftBadge.className = "rmk-badge rmk-badge--closed";
      shiftBadge.textContent = "Нет данных смены";
    } else if (sh.isOpen && sh.isOver24h) {
      shiftBadge.className = "rmk-badge rmk-badge--warn";
      shiftBadge.textContent = "Смена > 24 ч (нужно закрыть)";
    } else if (sh.isOpen) {
      shiftBadge.className = "rmk-badge rmk-badge--open";
      shiftBadge.textContent = `Смена открыта${sh.shiftNumber ? ` №${sh.shiftNumber}` : ""} · чеков: ${sh.checksCount}`;
    } else {
      shiftBadge.className = "rmk-badge rmk-badge--closed";
      shiftBadge.textContent = "Смена закрыта";
    }

    const activeSetting = getActiveSetting();
    if (activeSetting) {
      deviceBadge.hidden = false;
      deviceBadge.textContent = activeSetting.cashDeskName || activeSetting.name;
      deviceBadge.title = `Настройка РМК: ${activeSetting.name}\nОрганизация: ${activeSetting.organizationName}\nСклад: ${activeSetting.warehouseName}`;
    } else {
      deviceBadge.hidden = true;
    }

    clearCheckBtn.disabled = state.items.length === 0 || state.submitting;
    modeSaleItem.classList.toggle("is-active", state.mode === "sale");
    modeReturnItem.classList.toggle("is-active", state.mode === "return");
    openShiftItem.disabled = Boolean(sh?.isOpen && !sh?.isOver24h) || state.loading;
    closeShiftItem.disabled = !sh?.isOpen || state.loading;
  }

  const batteryBanner = createBatterySerialsBanner({
    mode: "rmk",
    documentType: "rmk",
    showOnlySelected: true,
    onSelectProduct: (pid) => {
      const match = state.items.find((it) => it.productId === pid);
      if (match && state.selectedUid !== match.uid) {
        state.selectedUid = match.uid;
        state.checkDiscountOpen = false;
        render();
      }
    },
  });

  // ==================== Операции со списком товаров чека ====================
  function resetCheck(keepMode = false) {
    batteryBanner.clear();
    state.items = [];
    state.selectedUid = null;
    state.checkDiscount = { value: 0, mode: "pct" };
    state.checkDiscountOpen = false;
    state.customer = null;
    state.certificates = [];
    state.cashMode = false;
    state.rightPane = "summary";
    state.comment = "";
    state.returnReason = "";
    state.idempotencyKey = "";
    if (!keepMode) {
      state.mode = "sale";
      state.sourceCheckId = "";
      state.sourceCheckNumber = "";
    }
    state.payment = {
      method: "card",
      cashAmount: 0,
      cashReceived: 0,
      cardAmount: 0,
      acquiringTerminalId: getActiveSetting()?.acquiringTerminals?.[0]?.id || "",
    };
  }

  function addProductToCheck(product, qtyToAdd = 1) {
    const existing = state.items.find((it) => it.productId === product.id);
    if (existing) {
      existing.qty = round3(existing.qty + qtyToAdd);
      if (product.barcodes?.length) {
        const merged = new Set([...(existing.barcodes || []), ...product.barcodes]);
        existing.barcodes = [...merged];
      }
      if (product.stockDetails) {
        existing.quantity = product.quantity;
        existing.stockDetails = product.stockDetails;
        existing.stockColor = product.stockColor;
      }
      if (product.isBattery === true) existing.isBattery = true;
      state.selectedUid = existing.uid;
    } else {
      const uid = `row-${uidCounter++}`;
      const noMarkup = Boolean(product.noMarkup)
        || (state.pricing.noMarkupProductIds || []).includes(product.id);
      state.items.push({
        uid,
        productId: product.id,
        code: product.code || "",
        article: product.article || "",
        name: product.name || "",
        unitName: product.unitName || "шт",
        cashPrice: Number(product.cashPrice) || 0,
        cardPrice: Number(product.cardPrice) || Number(product.cashPrice) || 0,
        noMarkup,
        manualPrice: product.manualPrice !== undefined ? product.manualPrice : null,
        qty: round3(Math.max(0.001, qtyToAdd)),
        discountValue: Number(product.discountValue) || 0,
        discountMode: product.discountMode || "pct",
        quantity: product.quantity ?? null,
        stockDetails: product.stockDetails ?? null,
        stockColor: product.stockColor || "",
        barcodes: Array.isArray(product.barcodes) ? [...product.barcodes] : [],
        isBattery: product.isBattery === true ? true : product.isBattery === false ? false : undefined,
      });
      state.selectedUid = uid;
    }
    state.idempotencyKey = "";
    if (state.rightPane === "payment") syncPaymentToTotal();
    render();
  }

  function syncPaymentToTotal() {
    const calc = getCalc();
    const total = calc.finalTotal;
    if (state.payment.method === "cash") {
      state.payment.cashAmount = total;
      state.payment.cashReceived = Math.max(total, state.payment.cashReceived || total);
      state.payment.cardAmount = 0;
    } else if (state.payment.method === "card") {
      state.payment.cashAmount = 0;
      state.payment.cashReceived = 0;
      state.payment.cardAmount = total;
    } else {
      const cash = Math.min(total, Math.max(0, round2(state.payment.cashAmount)));
      state.payment.cashAmount = cash;
      state.payment.cashReceived = Math.max(cash, round2(state.payment.cashReceived));
      state.payment.cardAmount = round2(total - cash);
    }
    if (!state.payment.acquiringTerminalId) {
      state.payment.acquiringTerminalId = getActiveSetting()?.acquiringTerminals?.[0]?.id || "";
    }
  }

  // ==================== Основной рендер тела ====================
  function render() {
    renderHeader();
    renderBanner();

    if (state.view === "catalog") {
      renderCatalogView();
      return;
    }

    if (state.items.length === 0) {
      renderEmptyView();
      return;
    }

    renderCheckWorkspace();
  }

  function renderEmptyView() {
    const cashierLabel = state.cashier.oneCUserName || state.cashier.fio || "Кассир";
    const wrap = el("div", "rmk-empty");
    wrap.append(el("div", "rmk-empty__cashier", `Кассир: ${cashierLabel}`));

    const bag = document.createElement("div");
    bag.className = "rmk-empty__bag";
    bag.innerHTML = `<svg viewBox="0 0 80 80" fill="none" stroke="currentColor" stroke-width="2.2">
      <path d="M26 26v-6a14 14 0 0 1 28 0v6" stroke="#334155"/>
      <path d="M18 26h44l5 42H13l5-42Z" fill="#e6f7ee" stroke="#334155"/>
      <path d="M40 36v20m0 0-8-8m8 8 8-8" stroke="#16a34a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
    wrap.append(bag);

    const hintText = state.mode === "sale"
      ? "Начните продажу, добавив товар сканером штрихкодов или из каталога"
      : "Режим возврата продажи: выберите исходный чек или добавьте возвращаемый товар сканером / из каталога";
    wrap.append(el("div", "rmk-empty__hint", hintText));

    const actions = el("div", "rmk-empty__actions");
    const openCatBtn = el("button", "rmk-btn rmk-btn--primary", "Открыть каталог (F4)");
    openCatBtn.type = "button";
    openCatBtn.onclick = () => openCatalog();
    actions.append(openCatBtn);

    if (state.mode === "return") {
      const pickCheckBtn = el("button", "rmk-btn", "Выбрать чек продажи для возврата");
      pickCheckBtn.type = "button";
      pickCheckBtn.onclick = () => openReturnCheckDialog();
      actions.append(pickCheckBtn);
    }

    if (state.shift && !state.shift.isOpen) {
      const openShBtn = el("button", "rmk-btn", "Открыть кассовую смену");
      openShBtn.type = "button";
      openShBtn.onclick = () => handleOpenShift();
      actions.append(openShBtn);
    }

    wrap.append(actions);
    bodyEl.replaceChildren(wrap);
  }

  // ==================== Каталог товаров (скриншот 2) ====================
  function openCatalog() {
    closeMenus();
    state.view = "catalog";
    render();
    loadCatalog(false);
  }

  function closeCatalog() {
    state.catalog.abort?.abort();
    state.view = "check";
    closeStockPopover();
    render();
  }

  async function loadCatalog(append = false) {
    state.catalog.abort?.abort();
    const controller = new AbortController();
    state.catalog.abort = controller;
    state.catalog.loading = true;
    const offset = append ? state.catalog.items.length : 0;
    renderCatalogRows();
    try {
      const res = await apiRmk({
        operation: "catalog",
        settingId: state.activeSettingId,
        mode: state.mode,
        query: state.catalog.query,
        offset,
        limit: 50,
      }, controller.signal);
      if (controller.signal.aborted) return;
      state.catalog.items = append ? [...state.catalog.items, ...res.items] : res.items;
      state.catalog.hasMore = Boolean(res.hasMore);
      if (!append) state.catalog.selectedIndex = 0;
      if (!state.shift && !state.loading) void loadBootstrap(state.activeSettingId);
    } catch (err) {
      if (!controller.signal.aborted) showBanner("error", err.message);
    } finally {
      if (!controller.signal.aborted) {
        state.catalog.loading = false;
        renderCatalogRows();
      }
    }
  }

  let catalogTbody = null;
  let catalogFooter = null;
  let catalogSearchInput = null;

  function renderCatalogView() {
    const wrap = el("div", "rmk-catalog");
    const toolbar = el("div", "rmk-catalog__toolbar");

    catalogSearchInput = el("input", "rmk-catalog__search");
    catalogSearchInput.type = "search";
    catalogSearchInput.placeholder = "Поиск по наименованию, артикулу или коду…";
    catalogSearchInput.value = state.catalog.query;
    catalogSearchInput.setAttribute("aria-label", "Поиск товара в каталоге РМК");
    catalogSearchInput.oninput = () => {
      state.catalog.query = catalogSearchInput.value;
      clearTimeout(catalogSearchTimer);
      catalogSearchTimer = setTimeout(() => loadCatalog(false), 220);
    };
    catalogSearchInput.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeCatalog();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (state.catalog.items.length) {
          state.catalog.selectedIndex = Math.min(state.catalog.items.length - 1, state.catalog.selectedIndex + 1);
          renderCatalogRows();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (state.catalog.items.length) {
          state.catalog.selectedIndex = Math.max(0, state.catalog.selectedIndex - 1);
          renderCatalogRows();
        }
      } else if (e.key === "Enter") {
        const chosen = state.catalog.items[state.catalog.selectedIndex];
        if (chosen) {
          e.preventDefault();
          pickCatalogItem(chosen);
        }
      }
    };

    const refreshBtn = el("button", "rmk-btn rmk-btn--icon");
    refreshBtn.type = "button";
    refreshBtn.title = "Обновить каталог";
    refreshBtn.setAttribute("aria-label", "Обновить каталог");
    refreshBtn.textContent = "↻";
    refreshBtn.onclick = () => loadCatalog(false);

    const closeBtn = el("button", "rmk-btn", "× Закрыть");
    closeBtn.type = "button";
    closeBtn.onclick = () => closeCatalog();

    toolbar.append(catalogSearchInput, refreshBtn, closeBtn);

    const scroll = el("div", "rmk-catalog__scroll");
    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    const thCode = el("th", "", "Код");
    const thArt = el("th", "", "Артикул");
    const thName = el("th", "", "Номенклатура");
    const thStock = el("th");
    thStock.append(stockColumnHeader("Остаток"));
    const thPrice = el("th", "num", "Цена, ₽");
    const thUnit = el("th", "", "Ед.");
    headRow.append(thCode, thArt, thName, thStock, thPrice, thUnit);
    thead.append(headRow);

    catalogTbody = document.createElement("tbody");
    catalogTbody.addEventListener("click", (e) => {
      if (e.target.closest(".stock-details-trigger, .dg-stock-repl-trigger, .stock-split-replacement-button")) return;
      const tr = e.target.closest("tr[data-idx]");
      if (!tr) return;
      const idx = Number(tr.dataset.idx);
      const item = state.catalog.items[idx];
      if (!item) return;
      pickCatalogItem(item);
    });

    table.append(thead, catalogTbody);
    scroll.append(table);

    scroll.addEventListener("scroll", () => {
      if (!state.catalog.hasMore || state.catalog.loading) return;
      if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 120) {
        loadCatalog(true);
      }
    });

    catalogFooter = el("div", "rmk-catalog__footer");
    wrap.append(toolbar, scroll, catalogFooter);
    bodyEl.replaceChildren(wrap);

    renderCatalogRows();
    requestAnimationFrame(() => catalogSearchInput?.focus());
  }

  function pickCatalogItem(item) {
    state.view = "check";
    closeStockPopover();
    addProductToCheck(item, 1);
  }

  function renderCatalogRows() {
    if (!catalogTbody) return;
    const frag = document.createDocumentFragment();
    state.catalog.items.forEach((item, idx) => {
      const tr = document.createElement("tr");
      tr.dataset.idx = String(idx);
      if (idx === state.catalog.selectedIndex) tr.classList.add("is-selected");

      tr.append(el("td", "", item.code));
      tr.append(el("td", "", item.article));
      tr.append(el("td", "", item.name));

      const tdStock = el("td", "rmk-stock-cell");
      const qtyNode = stockQuantity(item, item.quantity, stockPopoverApi);
      tdStock.append(qtyNode);
      applyStockIndication(tdStock, item, item.quantity, { allowZeroFallback: false });
      tr.append(tdStock);

      const activePrice = item.noMarkup
        ? item.cashPrice
        : (state.cashMode ? item.cashPrice : item.cardPrice);
      tr.append(el("td", "num", money(activePrice)));
      tr.append(el("td", "", item.unitName || "шт"));

      frag.append(tr);
    });

    if (!state.catalog.items.length) {
      const emptyTr = document.createElement("tr");
      const td = el("td", "", state.catalog.loading ? "Загрузка каталога из 1С…" : "Ничего не найдено");
      td.colSpan = 6;
      td.style.textAlign = "center";
      td.style.padding = "24px";
      emptyTr.append(td);
      frag.append(emptyTr);
    }
    catalogTbody.replaceChildren(frag);

    if (catalogFooter) {
      const modeHint = state.mode === "sale"
        ? "Показаны запасы в наличии (с остатком оригинала О и замен/аналогов З)"
        : "Режим возврата: показаны все запасы";
      const countText = state.catalog.loading
        ? "Загрузка…"
        : `Позиций: ${state.catalog.items.length}${state.catalog.hasMore ? "+" : ""}`;
      catalogFooter.replaceChildren(el("span", "", modeHint), el("span", "", countText));
    }
  }

  // ==================== Рабочая область чека (скриншоты 3, 4, 6, 7) ====================
  function renderCheckWorkspace() {
    const calc = getCalc();
    // Синхронизируем урезанные сертификаты если чек уменьшился
    if (calc.adjustedCertificates.length !== state.certificates.length
      || calc.adjustedCertificates.some((c, i) => c.amount !== state.certificates[i]?.amount)) {
      state.certificates = calc.adjustedCertificates;
    }

    if (!state.selectedUid || !state.items.some((i) => i.uid === state.selectedUid)) {
      state.selectedUid = state.items[0]?.uid || null;
    }

    const ws = el("div", "rmk-workspace");
    const left = el("div", "rmk-left");
    const right = el("aside", "rmk-right");

    // 0) Баннер серийных номеров АКБ (только для продажи)
    if (state.mode === "sale") {
      left.append(batteryBanner.element);
      const selectedItemForBat = state.items.find((i) => i.uid === state.selectedUid) || null;
      batteryBanner.setSelectedProduct(selectedItemForBat?.productId || "");
      void batteryBanner.syncItems(
        state.items.map((it) => ({
          productId: it.productId,
          name: it.name,
          quantity: it.qty,
          isBattery: it.isBattery,
        })),
        { fetchMissing: true },
      );
    } else {
      batteryBanner.element.hidden = true;
    }

    // 1) Верхняя панель слева: либо "Скидка на чек" (скриншот 6), либо карточка выбранного товара (скриншот 3)
    if (state.checkDiscountOpen && state.mode === "sale") {
      left.append(buildCheckDiscountEditor(calc));
    } else {
      const selectedItem = state.items.find((i) => i.uid === state.selectedUid);
      const selectedCalc = calc.lines.find((l) => l.uid === state.selectedUid);
      if (selectedItem && selectedCalc) {
        left.append(buildSelectedItemEditor(selectedItem, selectedCalc, calc.maxDiscountPct));
      }
    }

    // 2) Таблица товаров чека (скриншот 3)
    left.append(buildCheckTable(calc));

    // 3) Правая панель (скриншоты 3, 4, 7)
    renderRightPane(right, calc);

    ws.append(left, right);
    bodyEl.replaceChildren(ws);
  }

  function buildCheckDiscountEditor(calc) {
    const box = el("div", "rmk-item-editor");
    const top = el("div", "rmk-item-editor__top");
    const titleWrap = el("div");
    titleWrap.append(
      el("h3", "rmk-item-editor__title", "Скидка на чек"),
      el("div", "rmk-item-editor__meta", state.cashier.isAdmin
        ? "Администратор: скидка без ограничения"
        : `Максимальная скидка: ${calc.maxDiscountPct}% (${state.cashMode ? "наличные" : "карта"})`),
    );
    const closeBtn = el("button", "rmk-btn", "Готово");
    closeBtn.type = "button";
    closeBtn.onclick = () => {
      state.checkDiscountOpen = false;
      render();
    };
    top.append(titleWrap, closeBtn);

    const controls = el("div", "rmk-item-editor__controls");
    const grp = el("div", "rmk-field-group");
    const inp = el("input", "rmk-num-input");
    inp.type = "text";
    inp.inputMode = "decimal";
    inp.value = state.checkDiscount.value ? String(state.checkDiscount.value) : "";
    inp.placeholder = "0,00";
    inp.setAttribute("aria-label", "Размер скидки на чек");

    const applyVal = () => {
      const val = Math.max(0, round2(parseDecimalInput(inp.value, 0)));
      state.checkDiscount.value = val;
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };
    inp.onchange = applyVal;
    inp.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyVal();
      }
    };

    const pctBtn = el("button", `rmk-toggle-btn${state.checkDiscount.mode === "pct" ? " is-active" : ""}`, "%");
    pctBtn.type = "button";
    pctBtn.onclick = () => {
      state.checkDiscount.mode = "pct";
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };
    const rubBtn = el("button", `rmk-toggle-btn${state.checkDiscount.mode === "rub" ? " is-active" : ""}`, "₽");
    rubBtn.type = "button";
    rubBtn.onclick = () => {
      state.checkDiscount.mode = "rub";
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };
    const clearBtn = el("button", "rmk-btn", "Сбросить");
    clearBtn.type = "button";
    clearBtn.onclick = () => {
      state.checkDiscount = { value: 0, mode: "pct" };
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };
    grp.append(inp, pctBtn, rubBtn, clearBtn);
    controls.append(grp);

    box.append(top, controls);
    return box;
  }

  function buildSelectedItemEditor(item, calcLine, maxDiscountPct) {
    const box = el("div", `rmk-item-editor${state.mode === "return" ? " rmk-item-editor--return" : ""}`);
    const top = el("div", "rmk-item-editor__top");

    const titleWrap = el("div");
    titleWrap.append(
      el("h3", "rmk-item-editor__title", item.name),
      el("div", "rmk-item-editor__meta", `Код: ${item.code || "—"}, Арт.: ${item.article || "—"}`),
    );

    const delBtn = el("button", "rmk-btn rmk-btn--icon rmk-btn--danger");
    delBtn.type = "button";
    delBtn.title = "Удалить строку из чека (Del)";
    delBtn.setAttribute("aria-label", "Удалить строку");
    delBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 5.5h12M8 5.5V4h4v1.5M6 5.5l.8 10.5h6.4L14 5.5"/></svg>`;
    delBtn.onclick = () => {
      state.items = state.items.filter((x) => x.uid !== item.uid);
      if (state.items.length === 0) state.rightPane = "summary";
      else if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };

    top.append(titleWrap, delBtn);

    const controls = el("div", "rmk-item-editor__controls");

    // Цена (редактируемая)
    const priceGroup = el("div", "rmk-field-group");
    const priceInput = el("input", "rmk-num-input");
    priceInput.type = "text";
    priceInput.inputMode = "decimal";
    priceInput.value = calcLine.price.toFixed(2).replace(".", ",");
    priceInput.setAttribute("aria-label", "Цена товара");
    const commitPrice = () => {
      const next = Math.max(0, round2(parseDecimalInput(priceInput.value, calcLine.price)));
      item.manualPrice = next;
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };
    priceInput.onchange = commitPrice;
    priceInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitPrice();
      }
    };
    priceGroup.append(priceInput, el("span", "rmk-field-group__label", "₽"));

    // Остаток / замены (глаз) + Количество (− / input / +)
    const qtyGroup = el("div", "rmk-field-group");
    const eyeBtn = el("button", "rmk-btn rmk-btn--icon rmk-eye-btn");
    eyeBtn.type = "button";
    eyeBtn.title = item.stockDetails
      ? `Остаток: ${qtyFmt(item.quantity ?? 0)} (нажмите для просмотра замен и аналогов)`
      : "Посмотреть остаток, замены и аналоги";
    eyeBtn.setAttribute("aria-label", "Остаток, замены и аналоги");
    eyeBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2.2 10s3-5 7.8-5 7.8 5 7.8 5-3 5-7.8 5-7.8-5-7.8-5Z"/><circle cx="10" cy="10" r="2.2"/></svg>`;
    eyeBtn.onclick = (e) => {
      e.stopPropagation();
      if (item.stockDetails) {
        stockPopoverApi.open(eyeBtn, { id: item.productId, name: item.name, article: item.article, stockDetails: item.stockDetails });
      } else {
        openProductCard({ id: item.productId, name: item.name, article: item.article }, eyeBtn);
      }
    };

    const minusBtn = el("button", "rmk-btn rmk-btn--icon", "−");
    minusBtn.type = "button";
    minusBtn.setAttribute("aria-label", "Уменьшить количество");
    minusBtn.onclick = () => {
      const next = round3(item.qty - 1);
      if (next <= 0) {
        state.items = state.items.filter((x) => x.uid !== item.uid);
        if (state.items.length === 0) state.rightPane = "summary";
      } else {
        item.qty = next;
      }
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };

    const qtyInput = el("input", "rmk-num-input rmk-num-input--qty");
    qtyInput.type = "text";
    qtyInput.inputMode = "decimal";
    qtyInput.value = item.qty.toFixed(3).replace(".", ",");
    qtyInput.setAttribute("aria-label", "Количество");
    const commitQty = () => {
      const next = round3(parseDecimalInput(qtyInput.value, item.qty));
      if (next > 0) item.qty = next;
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };
    qtyInput.onchange = commitQty;
    qtyInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitQty();
      }
    };

    const plusBtn = el("button", "rmk-btn rmk-btn--icon", "+");
    plusBtn.type = "button";
    plusBtn.setAttribute("aria-label", "Увеличить количество");
    plusBtn.onclick = () => {
      item.qty = round3(item.qty + 1);
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };

    qtyGroup.append(eyeBtn, minusBtn, qtyInput, plusBtn);

    // Скидка на строку (% / ₽)
    const discGroup = el("div", "rmk-field-group");
    discGroup.append(el("span", "rmk-field-group__label", "Скидка"));
    const discInput = el("input", "rmk-num-input");
    discInput.type = "text";
    discInput.inputMode = "decimal";
    const discShown = state.checkDiscount.value > 0
      ? (item.discountMode === "rub" ? calcLine.discountAmount : calcLine.discountPct)
      : item.discountValue;
    discInput.value = discShown ? discShown.toFixed(2).replace(".", ",") : "0,00";
    discInput.setAttribute("aria-label", "Скидка на строку");
    discInput.title = state.cashier.isAdmin
      ? "Скидка на строку"
      : `Максимум ${maxDiscountPct}% (${state.cashMode ? "наличные" : "карта"})`;
    const commitDiscount = () => {
      state.checkDiscount = { value: 0, mode: "pct" };
      item.discountValue = Math.max(0, round2(parseDecimalInput(discInput.value, 0)));
      if (state.rightPane === "payment") syncPaymentToTotal();
      render();
    };
    discInput.onchange = commitDiscount;
    discInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitDiscount();
      }
    };

    const discPctBtn = el("button", `rmk-toggle-btn${item.discountMode !== "rub" ? " is-active" : ""}`, "%");
    discPctBtn.type = "button";
    discPctBtn.onclick = () => {
      state.checkDiscount = { value: 0, mode: "pct" };
      item.discountMode = "pct";
      item.discountValue = calcLine.discountPct;
      render();
    };
    const discRubBtn = el("button", `rmk-toggle-btn${item.discountMode === "rub" ? " is-active" : ""}`, "₽");
    discRubBtn.type = "button";
    discRubBtn.onclick = () => {
      state.checkDiscount = { value: 0, mode: "pct" };
      item.discountMode = "rub";
      item.discountValue = calcLine.discountAmount;
      render();
    };

    discGroup.append(discInput, discPctBtn, discRubBtn);

    controls.append(priceGroup, qtyGroup, discGroup);
    box.append(top, controls);
    return box;
  }

  function buildCheckTable(calc) {
    const scroll = el("div", "rmk-check-scroll");
    const table = el("table", "rmk-check-table");
    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    headRow.append(
      el("th", "", "Товар"),
      el("th", "num", "Цена"),
      el("th", "num", "Количество"),
      el("th", "num", "Скидка"),
      el("th", "num", "Сумма"),
    );
    thead.append(headRow);

    const tbody = document.createElement("tbody");
    tbody.addEventListener("click", (e) => {
      const link = e.target.closest(".rmk-check-item__link");
      const tr = e.target.closest("tr[data-uid]");
      if (!tr) return;
      const uid = tr.dataset.uid;
      const item = state.items.find((x) => x.uid === uid);
      if (link && item) {
        e.stopPropagation();
        openProductCard({ id: item.productId, name: item.name, article: item.article }, link);
        return;
      }
      state.selectedUid = uid;
      state.checkDiscountOpen = false;
      render();
    });

    for (const line of calc.lines) {
      const tr = document.createElement("tr");
      tr.dataset.uid = line.uid;
      if (line.uid === state.selectedUid) tr.classList.add("is-selected");

      const tdName = document.createElement("td");
      const nameBtn = el("button", "rmk-check-item__link", line.name);
      nameBtn.type = "button";
      nameBtn.title = "Открыть карточку товара";
      const sub = el("div", "rmk-check-item__sub", `Код: ${line.code || "—"}, Арт.: ${line.article || "—"}`);
      if (line.certAmount > 0) {
        sub.append(el("span", "rmk-check-item__cert", `Серт.: −${money(line.certAmount)}`));
      }
      tdName.append(nameBtn, sub);

      const tdPrice = el("td", "num", money(line.price));
      const tdQty = el("td", "num", line.qty.toFixed(3).replace(".", ","));
      const tdDisc = el("td", "num", line.discountAmount > 0 ? money(line.discountAmount) : "");
      const tdSum = el("td", "num", money(line.sum));
      tdSum.style.fontWeight = "700";

      tr.append(tdName, tdPrice, tdQty, tdDisc, tdSum);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    scroll.append(table);
    return scroll;
  }

  function renderRightPane(right, calc) {
    const top = el("div", "rmk-right__top");
    const bottom = el("div", "rmk-right__bottom");

    // Режим «Выбор покупателя» (скриншот 4)
    if (state.rightPane === "customer") {
      const tabTitle = el("div", "rmk-btn is-active", "Выбор покупателя");
      tabTitle.style.background = "#dcfce7";
      tabTitle.style.borderColor = "#16a34a";
      tabTitle.style.cursor = "default";

      const pickBtn = el("button", "rmk-btn", "Выбрать покупателя");
      pickBtn.type = "button";
      pickBtn.style.height = "38px";
      pickBtn.style.fontWeight = "600";
      pickBtn.onclick = () => openCustomerDialog();

      top.append(tabTitle, pickBtn);

      if (state.customer) {
        const info = el("div", "rmk-pay-inputs");
        info.append(
          el("strong", "", state.customer.name),
          el("div", "rmk-summary-row--sub", state.customer.mainContact ? `Контакт: ${state.customer.mainContact}` : "Контакт не указан"),
          el("div", "rmk-summary-row--sub", `Долг: ${money(state.customer.debt || 0)} ₽`),
        );
        const clearCustBtn = el("button", "rmk-btn rmk-btn--danger", "Убрать покупателя");
        clearCustBtn.type = "button";
        clearCustBtn.onclick = () => {
          state.customer = null;
          render();
        };
        info.append(clearCustBtn);
        top.append(info);
      }

      const backBtn = el("button", "rmk-btn", "Вернуться к подбору");
      backBtn.type = "button";
      backBtn.style.height = "38px";
      backBtn.onclick = () => {
        state.rightPane = "summary";
        render();
      };
      bottom.append(backBtn);
      right.append(top, bottom);
      return;
    }

    // Общая верхняя часть правой панели (скриншоты 3 и 7)
    const customerBtn = el("button", "rmk-btn rmk-customer-btn");
    customerBtn.type = "button";
    customerBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="6.5" r="3.2"/><path d="M4 16.5c.6-3 2.8-4.8 6-4.8s5.4 1.8 6 4.8"/></svg>`;
    const customerText = el("span", "rmk-customer-btn__text", state.customer ? state.customer.name : "Данные покупателя");
    customerBtn.append(customerText);
    customerBtn.onclick = () => {
      state.rightPane = "customer";
      render();
    };

    const discRow = el("div", "rmk-summary-row");
    const discBtn = el("button", "rmk-btn", "Скидка");
    discBtn.type = "button";
    discBtn.disabled = state.mode !== "sale" || state.rightPane === "payment";
    discBtn.onclick = () => {
      state.checkDiscountOpen = !state.checkDiscountOpen;
      render();
    };
    discRow.append(discBtn, el("span", "", money(calc.totalDiscount)));

    const totalRow = el("div", "rmk-summary-row rmk-summary-row--total");
    totalRow.append(el("span", "", "Итого"), el("span", "", money(calc.finalTotal)));

    const changeAmount = state.rightPane === "payment" && state.payment.cashReceived > state.payment.cashAmount
      ? round2(state.payment.cashReceived - state.payment.cashAmount)
      : 0;
    const changeRow = el("div", "rmk-summary-row rmk-summary-row--change");
    changeRow.append(el("span", "", "Сдача"), el("span", "", money(changeAmount)));

    top.append(customerBtn, discRow, totalRow, changeRow);

    if (calc.totalCertsApplied > 0) {
      const certRow = el("div", "rmk-summary-row rmk-summary-row--sub");
      certRow.append(el("span", "", "Подарочные сертификаты"), el("span", "", `−${money(calc.totalCertsApplied)} ₽`));
      top.append(certRow);
    }

    if (calc.roundingWarning) {
      const warn = el("div", "rmk-summary-row--sub", calc.roundingWarning);
      warn.style.color = "#b45309";
      top.append(warn);
    }

    // Режим «Оплата» (скриншот 7)
    if (state.rightPane === "payment") {
      const payButtons = el("div", "rmk-pay-buttons");

      const cashBtn = el("button", `rmk-btn rmk-pay-method-btn${state.payment.method === "cash" ? " is-active" : ""}`);
      cashBtn.type = "button";
      cashBtn.append(el("span", "", "Наличные"), el("span", "rmk-pay-kbd", "F6"));
      cashBtn.onclick = () => {
        state.payment.method = "cash";
        state.payment.cashAmount = calc.finalTotal;
        state.payment.cashReceived = calc.finalTotal;
        state.payment.cardAmount = 0;
        render();
      };

      const cardBtn = el("button", `rmk-btn rmk-pay-method-btn${state.payment.method === "card" ? " is-active" : ""}`);
      cardBtn.type = "button";
      cardBtn.append(el("span", "", "Карта"), el("span", "rmk-pay-kbd", "F7"));
      cardBtn.onclick = () => {
        state.payment.method = "card";
        state.payment.cashAmount = 0;
        state.payment.cashReceived = 0;
        state.payment.cardAmount = calc.finalTotal;
        render();
      };

      payButtons.append(cashBtn, cardBtn);
      top.append(payButtons);

      // Поля ввода сумм (поддержка смешанной оплаты и сдачи)
      const inputsBox = el("div", "rmk-pay-inputs");

      const cashRow = el("div", "rmk-pay-input-row");
      cashRow.append(el("span", "", "Наличные, ₽"));
      const cashInput = el("input");
      cashInput.type = "text";
      cashInput.inputMode = "decimal";
      cashInput.value = state.payment.cashAmount ? state.payment.cashAmount.toFixed(2).replace(".", ",") : "0,00";
      cashInput.setAttribute("aria-label", "Сумма наличными");
      cashInput.onchange = () => {
        const val = Math.min(calc.finalTotal, Math.max(0, round2(parseDecimalInput(cashInput.value, 0))));
        state.payment.cashAmount = val;
        state.payment.cashReceived = Math.max(val, state.payment.cashReceived);
        state.payment.cardAmount = round2(calc.finalTotal - val);
        state.payment.method = val === calc.finalTotal ? "cash" : (val === 0 ? "card" : "mixed");
        render();
      };
      cashRow.append(cashInput);

      const cardRow = el("div", "rmk-pay-input-row");
      cardRow.append(el("span", "", "Карта, ₽"));
      const cardInput = el("input");
      cardInput.type = "text";
      cardInput.inputMode = "decimal";
      cardInput.value = state.payment.cardAmount ? state.payment.cardAmount.toFixed(2).replace(".", ",") : "0,00";
      cardInput.setAttribute("aria-label", "Сумма картой");
      cardInput.onchange = () => {
        const val = Math.min(calc.finalTotal, Math.max(0, round2(parseDecimalInput(cardInput.value, 0))));
        state.payment.cardAmount = val;
        state.payment.cashAmount = round2(calc.finalTotal - val);
        state.payment.cashReceived = Math.max(state.payment.cashAmount, state.payment.cashReceived);
        state.payment.method = val === calc.finalTotal ? "card" : (val === 0 ? "cash" : "mixed");
        render();
      };
      cardRow.append(cardInput);

      inputsBox.append(cashRow, cardRow);

      if (state.payment.cashAmount > 0 && state.mode === "sale") {
        const recvRow = el("div", "rmk-pay-input-row");
        recvRow.append(el("span", "", "Получено от клиента"));
        const recvInput = el("input");
        recvInput.type = "text";
        recvInput.inputMode = "decimal";
        recvInput.value = state.payment.cashReceived ? state.payment.cashReceived.toFixed(2).replace(".", ",") : "0,00";
        recvInput.setAttribute("aria-label", "Получено наличными от клиента");
        recvInput.onchange = () => {
          state.payment.cashReceived = Math.max(0, round2(parseDecimalInput(recvInput.value, state.payment.cashAmount)));
          render();
        };
        recvRow.append(recvInput);
        inputsBox.append(recvRow);

        const quickCash = el("div", "rmk-quick-cash");
        const exactBtn = el("button", "", "Без сдачи");
        exactBtn.type = "button";
        exactBtn.onclick = () => {
          state.payment.cashReceived = state.payment.cashAmount;
          render();
        };
        quickCash.append(exactBtn);
        for (const bill of [500, 1000, 2000, 5000]) {
          if (bill >= state.payment.cashAmount) {
            const b = el("button", "", `${bill} ₽`);
            b.type = "button";
            b.onclick = () => {
              state.payment.cashReceived = bill;
              render();
            };
            quickCash.append(b);
          }
        }
        inputsBox.append(quickCash);
      }

      // Выбор эквайрингового терминала если их больше одного в настройках 1С
      const terminals = getActiveSetting()?.acquiringTerminals || [];
      if (state.payment.cardAmount > 0 && terminals.length > 1) {
        const termRow = el("div", "rmk-pay-input-row");
        termRow.append(el("span", "", "Терминал"));
        const sel = document.createElement("select");
        sel.style.height = "30px";
        sel.style.maxWidth = "160px";
        for (const t of terminals) {
          const opt = document.createElement("option");
          opt.value = t.id;
          opt.textContent = t.name;
          if (t.id === state.payment.acquiringTerminalId) opt.selected = true;
          sel.append(opt);
        }
        sel.onchange = () => { state.payment.acquiringTerminalId = sel.value; };
        termRow.append(sel);
        inputsBox.append(termRow);
      }

      if (state.mode === "return") {
        const reasonRow = el("div", "rmk-pay-input-row");
        const reasonInput = el("input");
        reasonInput.type = "text";
        reasonInput.placeholder = "Причина возврата (необязательно)";
        reasonInput.value = state.returnReason;
        reasonInput.style.width = "100%";
        reasonInput.style.textAlign = "left";
        reasonInput.style.fontWeight = "400";
        reasonInput.oninput = () => { state.returnReason = reasonInput.value; };
        reasonRow.append(reasonInput);
        inputsBox.append(reasonRow);
      }

      top.append(inputsBox);

      const backBtn = el("button", "rmk-btn", "Вернуться к подбору");
      backBtn.type = "button";
      backBtn.style.height = "38px";
      backBtn.disabled = state.submitting;
      backBtn.onclick = () => {
        state.rightPane = "summary";
        render();
      };

      const submitBtn = el("button", "rmk-btn rmk-btn--pay",
        state.submitting
          ? "Проведение в 1С…"
          : (state.mode === "sale" ? "Пробить чек" : "Пробить возврат"));
      submitBtn.type = "button";
      const paymentValid = round2(state.payment.cashAmount + state.payment.cardAmount) === calc.finalTotal
        && (state.payment.cashAmount === 0 || state.mode === "return" || state.payment.cashReceived >= state.payment.cashAmount);
      submitBtn.disabled = state.submitting || !paymentValid;
      submitBtn.onclick = () => initiateSubmitCheck(calc);

      bottom.append(backBtn, submitBtn);
      right.append(top, bottom);
      return;
    }

    // Режим «Подбор» — нижняя часть (скриншот 3: Оплата наличными + Сертификаты + Оплатить)
    if (state.mode === "sale") {
      const modeRow = el("div", "rmk-cash-mode-row");
      const cashLabel = el("label", "rmk-cash-mode-label");
      const cashCb = document.createElement("input");
      cashCb.type = "checkbox";
      cashCb.checked = state.cashMode;
      cashCb.onchange = () => {
        state.cashMode = cashCb.checked;
        // Обнуляем ручные правки цены только если кассир не вводил цену вручную; скидки обрежутся до 20%/23% автоматически
        render();
      };
      cashLabel.append(cashCb, el("span", "", "Оплата наличными"));

      const certBtn = el("button", "rmk-btn", formatCertificatesButtonLabel(state.certificates));
      certBtn.type = "button";
      certBtn.onclick = () => openCertificatesDialog(calc.totalBeforeCerts);

      modeRow.append(cashLabel, certBtn);
      bottom.append(modeRow);
    }

    const payBtn = el("button", "rmk-btn rmk-btn--pay",
      `${state.mode === "sale" ? "Оплатить" : "К возврату"} (позиций: ${state.items.length})`);
    payBtn.type = "button";
    payBtn.onclick = () => {
      state.checkDiscountOpen = false;
      state.rightPane = "payment";
      state.payment.method = state.cashMode ? "cash" : "card";
      syncPaymentToTotal();
      render();
    };
    bottom.append(payBtn);

    right.append(top, bottom);
  }

  // ==================== Пробитие чека (с выбором Счёт/Озон/Сбербанк для карты) ====================
  async function initiateSubmitCheck(calc) {
    if (state.submitting) return;

    if (state.mode === "sale" && batteryBanner.hasBatteries()) {
      const batErr = batteryBanner.validateForPost();
      if (batErr) {
        batteryBanner.revealFirstIncomplete?.();
        showBanner("error", batErr, 7000);
        return;
      }
    }

    if (!state.shift?.isOpen) {
      const ok = await dgConfirmDialog({
        title: "Кассовая смена закрыта",
        text: "Для пробития чека требуется открытая кассовая смена. Открыть смену сейчас?",
        confirmLabel: "Открыть смену",
        cancelLabel: "Отмена",
      });
      if (!ok) return;
      const opened = await handleOpenShift();
      if (!opened) return;
    }

    let cardDestination = "Счет";
    if (state.mode === "sale" && state.payment.cardAmount > 0) {
      cardDestination = await askCardDestinationDialog();
      if (!cardDestination) return;
    }

    state.submitting = true;
    if (!state.idempotencyKey) {
      state.idempotencyKey = (globalThis.crypto?.randomUUID?.() || `rmk-${Date.now()}-${Math.random().toString(16).slice(2)}`).slice(0, 64);
    }
    render();

    try {
      const res = await apiRmk({
        operation: "submitCheck",
        settingId: state.activeSettingId,
        mode: state.mode,
        cashMode: state.cashMode,
        cashAmount: round2(state.payment.cashAmount),
        cashReceived: round2(state.payment.cashReceived || state.payment.cashAmount),
        cardAmount: round2(state.payment.cardAmount),
        cardDestination,
        acquiringTerminalId: state.payment.cardAmount > 0 ? state.payment.acquiringTerminalId : "",
        customerId: state.customer?.id || "",
        sourceCheckId: state.mode === "return" ? state.sourceCheckId : "",
        comment: state.comment,
        returnReason: state.mode === "return" ? state.returnReason : "",
        idempotencyKey: state.idempotencyKey,
        items: calc.lines.map((l) => ({
          productId: l.productId,
          qty: l.qty,
          price: l.price,
          discountPct: l.discountPct,
          discountAmount: l.discountAmount,
          sum: l.sum,
          certAmount: l.certAmount,
          priceBeforeRounding: l.priceBeforeRounding,
          priceAfterRounding: l.priceAfterRounding,
          discountBeforeRounding: l.discountBeforeRounding,
          discountAfterRounding: l.discountAfterRounding,
          discountPctBeforeRounding: l.discountPctBeforeRounding,
          discountPctAfterRounding: l.discountPctAfterRounding,
          sumBeforeRounding: l.sumBeforeRounding,
          sumAfterRounding: l.sumAfterRounding,
          qtyAtRounding: l.qtyAtRounding,
        })),
        certificates: state.mode === "sale"
          ? state.certificates.filter((c) => c.amount > 0).map((c) => ({ id: c.id, amount: c.amount }))
          : [],
        ...(state.mode === "sale" && batteryBanner.hasBatteries()
          ? { batterySerials: batteryBanner.getSlotsPayload() }
          : {}),
      });

      if (res.shift) state.shift = res.shift;
      const wasSale = state.mode === "sale";
      const checkLabel = res.checkNumber ? `№ ${res.checkNumber}` : "";
      resetCheck(false);
      state.submitting = false;
      render();

      if (res.transferWarning) {
        showBanner("warn", res.transferWarning);
      } else {
        showBanner("ok", `${wasSale ? "Чек" : "Чек возврата"} ${checkLabel} на сумму ${money(res.total)} ₽ успешно проведён в 1С.`, 6000);
      }

      if (wasSale && Array.isArray(res.postSaleStock) && res.postSaleStock.length > 0) {
        openPostSaleStockDialog(res.postSaleStock, res.checkNumber);
      }
    } catch (err) {
      state.submitting = false;
      showBanner("error", err.message);
      render();
    }
  }

  // ==================== Диалог выбора поступления оплаты картой (Счёт / Озон / Сбербанк) ====================
  function askCardDestinationDialog() {
    return new Promise((resolve) => {
      dialogEl.className = "rmk-dialog rmk-dialog--compact";
      const shell = el("div", "rmk-dialog__shell");
      const header = el("header", "rmk-dialog__header");
      header.append(el("h3", "rmk-dialog__title", "Куда поступит оплата картой?"));
      const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
      closeX.type = "button";
      closeX.onclick = () => finish(null);
      header.append(closeX);

      const body = el("div", "rmk-dialog__body");
      body.append(el("p", "", "Выберите, куда поступит оплата картой (как в 1С РМК):"));
      const grid = el("div", "rmk-card-dest-grid");
      for (const [val, label] of [["Счет", "Счёт"], ["Озон", "Озон"], ["Сбербанк", "Сбербанк"]]) {
        const b = el("button", `rmk-btn rmk-card-dest-btn${val === "Счет" ? " is-default" : ""}`, label);
        b.type = "button";
        b.onclick = () => finish(val);
        grid.append(b);
      }
      body.append(grid);

      const footer = el("footer", "rmk-dialog__footer");
      const cancelBtn = el("button", "rmk-btn", "Отмена");
      cancelBtn.type = "button";
      cancelBtn.onclick = () => finish(null);
      footer.append(cancelBtn);

      shell.append(header, body, footer);
      dialogEl.replaceChildren(shell);

      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        dialogEl.close();
        resolve(value);
      };
      dialogEl.oncancel = (e) => {
        e.preventDefault();
        finish(null);
      };
      dialogEl.showModal();
    });
  }

  // ==================== Диалог остатков после продажи (АС_ОстаткиПослеПродажиРМК) ====================
  function openPostSaleStockDialog(rows, checkNumber) {
    dialogEl.className = "rmk-dialog";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", `Остатки после продажи${checkNumber ? ` (чек № ${checkNumber})` : ""}`));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    body.append(el("div", "rmk-post-sale-note",
      "Продажа завершена. Проверьте остатки с учётом активных заказов — подсвеченные позиции желательно дозаказать."));

    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(el("th", "", "Товар"), el("th", "", "Артикул"), el("th", "num", "Продано"), el("th", "num", "Остаток (с учётом заказов)"));
    thead.append(hr);

    const tbody = document.createElement("tbody");
    for (const r of rows) {
      const tr = document.createElement("tr");
      const tdName = document.createElement("td");
      const btn = el("button", "rmk-check-item__link", r.name);
      btn.type = "button";
      btn.onclick = () => {
        dialogEl.close();
        openProductCard({ id: r.productId, name: r.name, article: r.article }, btn);
      };
      tdName.append(btn);
      const tdArt = el("td", "", r.article);
      const tdSold = el("td", "num", qtyFmt(r.soldQty));
      const tdAvail = el("td", "num rmk-stock-cell", r.availableQty === 0 ? "" : qtyFmt(r.availableQty));
      applyStockIndication(tdAvail, r, r.availableQty, { allowZeroFallback: true });
      tr.append(tdName, tdArt, tdSold, tdAvail);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    body.append(table);

    const footer = el("footer", "rmk-dialog__footer");
    const okBtn = el("button", "rmk-btn rmk-btn--primary", "Понятно");
    okBtn.type = "button";
    okBtn.onclick = () => dialogEl.close();
    footer.append(okBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    dialogEl.showModal();
  }

  // ==================== Диалог выбора контрагента (скриншот 5) ====================
  function openCustomerDialog() {
    dialogEl.className = "rmk-dialog";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", "Контрагенты: Покупатели"));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    const filterBar = el("div", "rmk-item-editor__controls");

    const filters = { buyers: true, suppliers: false, other: false, query: "" };
    const mkCb = (label, key) => {
      const lbl = el("label", "rmk-cash-mode-label");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = filters[key];
      cb.onchange = () => {
        filters[key] = cb.checked;
        loadCustomers();
      };
      lbl.append(cb, el("span", "", label));
      return lbl;
    };

    const searchInp = el("input", "rmk-catalog__search");
    searchInp.type = "search";
    searchInp.placeholder = "Поиск по наименованию или ИНН…";
    let t = null;
    searchInp.oninput = () => {
      filters.query = searchInp.value;
      clearTimeout(t);
      t = setTimeout(() => loadCustomers(), 220);
    };

    filterBar.append(mkCb("Покупатели", "buyers"), mkCb("Поставщики", "suppliers"), mkCb("Прочие", "other"), searchInp);

    const tableWrap = el("div");
    tableWrap.style.maxHeight = "440px";
    tableWrap.style.overflow = "auto";
    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(el("th", "", "Представление"), el("th", "", "Основной контакт"), el("th", "num", "Долг (+ нам, - мы)"), el("th", "", "Вид"));
    thead.append(hr);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);

    let items = [];
    let selected = null;
    let abort = null;

    const chooseBtn = el("button", "rmk-btn rmk-btn--primary", "Выбрать");
    chooseBtn.type = "button";
    chooseBtn.disabled = true;
    chooseBtn.onclick = () => {
      if (!selected) return;
      state.customer = selected;
      state.rightPane = "summary";
      dialogEl.close();
      render();
    };

    tbody.addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-idx]");
      if (!tr) return;
      selected = items[Number(tr.dataset.idx)] || null;
      chooseBtn.disabled = !selected;
      tbody.querySelectorAll("tr").forEach((r) => r.classList.toggle("is-selected", r === tr));
    });
    tbody.addEventListener("dblclick", (e) => {
      const tr = e.target.closest("tr[data-idx]");
      if (!tr) return;
      selected = items[Number(tr.dataset.idx)] || null;
      if (selected) chooseBtn.click();
    });

    async function loadCustomers() {
      abort?.abort();
      abort = new AbortController();
      tbody.replaceChildren(el("tr", "", ""));
      const loadingTr = document.createElement("tr");
      const loadingTd = el("td", "", "Загрузка списка контрагентов…");
      loadingTd.colSpan = 4;
      loadingTd.style.textAlign = "center";
      loadingTd.style.padding = "18px";
      loadingTr.append(loadingTd);
      tbody.replaceChildren(loadingTr);
      try {
        const res = await apiRmk({
          operation: "customers",
          query: filters.query,
          buyers: filters.buyers,
          suppliers: filters.suppliers,
          other: filters.other,
          offset: 0,
          limit: 60,
        }, abort.signal);
        if (abort.signal.aborted) return;
        items = res.items || [];
        selected = null;
        chooseBtn.disabled = true;
        const frag = document.createDocumentFragment();
        items.forEach((c, idx) => {
          const tr = document.createElement("tr");
          tr.dataset.idx = String(idx);
          tr.append(
            el("td", "", c.name),
            el("td", "", c.mainContact || ""),
            el("td", "num", c.debt ? money(c.debt) : ""),
            el("td", "", c.kindLabel || ""),
          );
          frag.append(tr);
        });
        if (!items.length) {
          const emptyTr = document.createElement("tr");
          const td = el("td", "", "Контрагенты не найдены");
          td.colSpan = 4;
          td.style.textAlign = "center";
          td.style.padding = "18px";
          emptyTr.append(td);
          frag.append(emptyTr);
        }
        tbody.replaceChildren(frag);
      } catch (err) {
        if (!abort.signal.aborted) showBanner("error", err.message);
      }
    }

    body.append(filterBar, tableWrap);
    const footer = el("footer", "rmk-dialog__footer");
    const cancelBtn = el("button", "rmk-btn", "Отмена");
    cancelBtn.type = "button";
    cancelBtn.onclick = () => dialogEl.close();
    footer.append(cancelBtn, chooseBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    dialogEl.showModal();
    loadCustomers();
    requestAnimationFrame(() => searchInp.focus());
  }

  // ==================== Диалог подарочных сертификатов ====================
  function openCertificatesDialog(maxCheckTotal) {
    dialogEl.className = "rmk-dialog";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", `Подарочные сертификаты (сумма чека: ${money(maxCheckTotal)} ₽)`));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    const working = state.certificates.map((c) => ({ ...c }));

    const searchRow = el("div", "rmk-item-editor__controls");
    const codeInput = el("input", "rmk-catalog__search");
    codeInput.type = "search";
    codeInput.placeholder = "Введите или отсканируйте код сертификата / ФИО / телефон…";
    const findBtn = el("button", "rmk-btn", "Найти");
    findBtn.type = "button";
    searchRow.append(codeInput, findBtn);

    const appliedBox = el("div");
    const listWrap = el("div");
    listWrap.style.maxHeight = "300px";
    listWrap.style.overflow = "auto";
    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(el("th", "", "Код"), el("th", "", "Владелец"), el("th", "num", "Доступно, ₽"), el("th", "", "Действие"));
    thead.append(hr);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    listWrap.append(table);

    function renderApplied() {
      const total = round2(working.reduce((acc, c) => acc + Number(c.amount || 0), 0));
      const box = el("div", "rmk-pay-inputs");
      box.append(el("strong", "", `Применённые сертификаты (итого: ${money(total)} ₽ из ${money(maxCheckTotal)} ₽):`));
      if (!working.length) {
        box.append(el("div", "rmk-summary-row--sub", "Сертификаты не выбраны"));
      } else {
        for (const cert of working) {
          const row = el("div", "rmk-pay-input-row");
          row.append(el("span", "", `${cert.code} (доступно ${money(cert.availableAmount)} ₽)`));
          const rightGrp = el("div", "rmk-field-group");
          const amtInp = el("input");
          amtInp.type = "text";
          amtInp.inputMode = "decimal";
          amtInp.value = cert.amount.toFixed(2).replace(".", ",");
          amtInp.onchange = () => {
            const otherSum = round2(working.reduce((acc, x) => acc + (x.id === cert.id ? 0 : x.amount), 0));
            const room = Math.max(0, round2(maxCheckTotal - otherSum));
            cert.amount = Math.min(cert.availableAmount, room, Math.max(0, round2(parseDecimalInput(amtInp.value, cert.amount))));
            renderApplied();
          };
          const rmBtn = el("button", "rmk-btn rmk-btn--icon rmk-btn--danger", "×");
          rmBtn.type = "button";
          rmBtn.onclick = () => {
            const i = working.findIndex((x) => x.id === cert.id);
            if (i >= 0) working.splice(i, 1);
            renderApplied();
          };
          rightGrp.append(amtInp, rmBtn);
          row.append(rightGrp);
          box.append(row);
        }
      }
      appliedBox.replaceChildren(box);
    }

    async function loadCerts(exactCode = "") {
      const loadingTr = document.createElement("tr");
      const td = el("td", "", "Поиск сертификатов в 1С…");
      td.colSpan = 4;
      td.style.textAlign = "center";
      td.style.padding = "14px";
      loadingTr.append(td);
      tbody.replaceChildren(loadingTr);
      try {
        const res = await apiRmk({
          operation: "certificates",
          query: exactCode ? "" : codeInput.value.trim(),
          code: exactCode,
        });
        const frag = document.createDocumentFragment();
        for (const c of res.items || []) {
          const tr = document.createElement("tr");
          tr.append(
            el("td", "", c.code),
            el("td", "", [c.contactName, c.contactPhone].filter(Boolean).join(" · ") || "—"),
            el("td", "num", money(c.availableAmount)),
          );
          const tdAct = document.createElement("td");
          const addBtn = el("button", "rmk-btn", "Добавить");
          addBtn.type = "button";
          addBtn.disabled = c.status !== "active" || c.availableAmount <= 0 || working.some((w) => w.id === c.id);
          addBtn.onclick = () => {
            const used = round2(working.reduce((acc, x) => acc + x.amount, 0));
            const room = Math.max(0, round2(maxCheckTotal - used));
            const take = Math.min(c.availableAmount, room);
            if (take <= 0) return;
            working.push({ id: c.id, code: c.code, availableAmount: c.availableAmount, amount: take });
            renderApplied();
            addBtn.disabled = true;
          };
          tdAct.append(addBtn);
          tr.append(tdAct);
          frag.append(tr);
        }
        if (!res.items?.length) {
          const emptyTr = document.createElement("tr");
          const etd = el("td", "", "Доступные сертификаты не найдены");
          etd.colSpan = 4;
          etd.style.textAlign = "center";
          etd.style.padding = "14px";
          emptyTr.append(etd);
          frag.append(emptyTr);
        }
        tbody.replaceChildren(frag);
      } catch (err) {
        showBanner("error", err.message);
      }
    }

    findBtn.onclick = () => loadCerts();
    codeInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        loadCerts();
      }
    };

    body.append(appliedBox, searchRow, listWrap);
    renderApplied();

    const footer = el("footer", "rmk-dialog__footer");
    const clearBtn = el("button", "rmk-btn rmk-btn--danger", "Очистить все");
    clearBtn.type = "button";
    clearBtn.onclick = () => {
      working.length = 0;
      renderApplied();
    };
    const cancelBtn = el("button", "rmk-btn", "Отмена");
    cancelBtn.type = "button";
    cancelBtn.onclick = () => dialogEl.close();
    const applyBtn = el("button", "rmk-btn rmk-btn--primary", "Применить");
    applyBtn.type = "button";
    applyBtn.onclick = () => {
      state.certificates = working.filter((c) => c.amount > 0);
      if (state.rightPane === "payment") syncPaymentToTotal();
      dialogEl.close();
      render();
    };
    footer.append(clearBtn, cancelBtn, applyBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    dialogEl.showModal();
    loadCerts();
  }

  // ==================== Диалог выбора чека для возврата ====================
  function openReturnCheckDialog() {
    dialogEl.className = "rmk-dialog";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", "Возврат продажи — выберите исходный чек"));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    const searchRow = el("div", "rmk-item-editor__controls");
    const searchInp = el("input", "rmk-catalog__search");
    searchInp.type = "search";
    searchInp.placeholder = "Артикул, штрихкод (сканер), товар, номер чека или покупатель…";
    const noCheckBtn = el("button", "rmk-btn", "Возврат без чека");
    noCheckBtn.type = "button";
    noCheckBtn.onclick = () => {
      resetCheck(true);
      state.mode = "return";
      state.sourceCheckId = "";
      state.sourceCheckNumber = "";
      dialogEl.close();
      render();
    };
    searchRow.append(searchInp, noCheckBtn);

    const tableWrap = el("div");
    tableWrap.style.maxHeight = "380px";
    tableWrap.style.overflow = "auto";
    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(el("th", "", "Дата"), el("th", "", "Номер"), el("th", "", "Покупатель / товар"), el("th", "", "Кассир"), el("th", "num", "Сумма, ₽"), el("th", "", ""));
    thead.append(hr);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);

    const findMatchedItems = (ch, rawQuery) => {
      const q = (rawQuery || "").trim();
      if (!q) return [];
      const matchedIdSet = new Set(Array.isArray(ch.matchedProductIds) ? ch.matchedProductIds : []);
      const qNorm = q.toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
      const qCompact = compactArticleKey(q);
      const qVariants = new Set(allCompactArticleKeys(q));
      const matched = [];
      for (const it of ch.items || []) {
        if (it.productId && matchedIdSet.has(it.productId)) {
          matched.push(it);
          continue;
        }
        const artVariants = it.article ? allCompactArticleKeys(it.article) : [];
        const artHit = Boolean(qCompact) && artVariants.some((v) => qVariants.has(v) || (qCompact.length >= 3 && v.includes(qCompact)));
        if (artHit) {
          matched.push(it);
          continue;
        }
        const codeNorm = String(it.code || "").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
        const nameNorm = String(it.name || "").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
        if ((codeNorm && codeNorm.includes(qNorm)) || (nameNorm && nameNorm.includes(qNorm))) {
          matched.push(it);
        }
      }
      return matched;
    };

    const loadMoreWrap = el("div");
    loadMoreWrap.style.textAlign = "center";
    loadMoreWrap.style.padding = "10px 0 4px";
    loadMoreWrap.hidden = true;
    const loadMoreBtn = el("button", "rmk-btn", "Показать ещё чеки");
    loadMoreBtn.type = "button";
    loadMoreWrap.append(loadMoreBtn);
    tableWrap.append(loadMoreWrap);

    let loadSeq = 0;
    let loadedCount = 0;
    let hasMoreChecks = false;
    let loadingMore = false;

    const buildCheckRow = (ch, rawQuery) => {
      const returnable = (ch.items || []).filter((it) => it.availableReturnQty > 0);
      const matchedItems = findMatchedItems(ch, rawQuery);
      const matchedIds = new Set(matchedItems.map((it) => it.productId).filter(Boolean));
      const tr = document.createElement("tr");
      const buyerTd = document.createElement("td");
      buyerTd.append(el("div", "", ch.customerName || "Розничный покупатель"));
      if (matchedItems.length > 0) {
        const matchesBox = el("div", "rmk-return-matched-items");
        for (const mi of matchedItems.slice(0, 4)) {
          const line = el("div", `rmk-return-matched-item${mi.availableReturnQty <= 0 ? " is-returned" : ""}`);
          const artSpan = mi.article ? el("strong", "rmk-return-matched-item__art", mi.article) : null;
          const nameText = `${artSpan ? " · " : ""}${mi.name || mi.code || "Товар"} — ${qtyFmt(mi.qty)} ${mi.unitName || "шт"} × ${money(mi.price)} ₽${mi.availableReturnQty <= 0 ? " (возвращён)" : ""}`;
          if (artSpan) line.append(artSpan);
          line.append(document.createTextNode(nameText));
          matchesBox.append(line);
        }
        if (matchedItems.length > 4) {
          matchesBox.append(el("div", "rmk-return-matched-item", `… и ещё ${matchedItems.length - 4}`));
        }
        buyerTd.append(matchesBox);
      }
      tr.append(
        el("td", "", fmtDateTime(ch.date)),
        el("td", "", ch.number),
        buyerTd,
        el("td", "", ch.cashierName || "—"),
        el("td", "num", money(ch.total)),
      );
      const tdAct = document.createElement("td");
      const pickBtn = el("button", "rmk-btn", returnable.length ? "Выбрать" : "Возвращён");
      pickBtn.type = "button";
      pickBtn.disabled = !returnable.length;
      pickBtn.onclick = () => {
        resetCheck(true);
        state.mode = "return";
        state.sourceCheckId = ch.id;
        state.sourceCheckNumber = ch.number;
        state.cashMode = ch.cashAmount >= ch.cardAmount;
        if (ch.customerId) {
          state.customer = { id: ch.customerId, name: ch.customerName, mainContact: "", debt: 0 };
        }
        let preferredUid = null;
        for (const it of returnable) {
          const uid = `row-${uidCounter++}`;
          if (!preferredUid && it.productId && matchedIds.has(it.productId)) {
            preferredUid = uid;
          }
          state.items.push({
            uid,
            productId: it.productId,
            code: it.code,
            article: it.article,
            name: it.name,
            unitName: it.unitName,
            cashPrice: it.price,
            cardPrice: it.price,
            noMarkup: true,
            manualPrice: it.price,
            qty: it.availableReturnQty,
            discountValue: it.discountPct,
            discountMode: "pct",
            quantity: null,
            stockDetails: null,
            stockColor: "",
            barcodes: [],
          });
        }
        state.selectedUid = preferredUid || state.items[0]?.uid || null;
        dialogEl.close();
        render();
      };
      tdAct.append(pickBtn);
      tr.append(tdAct);
      return tr;
    };

    async function loadChecks({ fromScan = false, append = false } = {}) {
      if (append && (loadingMore || !hasMoreChecks)) return;
      const seq = append ? loadSeq : ++loadSeq;
      const rawQuery = searchInp.value.trim();
      const offset = append ? loadedCount : 0;
      if (append) {
        loadingMore = true;
        loadMoreBtn.disabled = true;
        loadMoreBtn.textContent = "Загружаем ещё…";
      } else {
        loadedCount = 0;
        hasMoreChecks = false;
        loadingMore = false;
        loadMoreWrap.hidden = true;
        const ltr = document.createElement("tr");
        const ltd = el("td", "", "Загрузка пробитых чеков из 1С…");
        ltd.colSpan = 6;
        ltd.style.textAlign = "center";
        ltd.style.padding = "18px";
        ltr.append(ltd);
        tbody.replaceChildren(ltr);
      }
      try {
        const res = await apiRmk({
          operation: "shiftChecks",
          settingId: state.activeSettingId,
          query: rawQuery,
          limit: 30,
          offset,
        });
        if (seq !== loadSeq) return;
        const frag = document.createDocumentFragment();
        const checks = res.checks || [];
        for (const ch of checks) {
          frag.append(buildCheckRow(ch, rawQuery));
        }
        if (append) {
          tbody.append(frag);
        } else if (!checks.length) {
          const etr = document.createElement("tr");
          const emptyMsg = rawQuery
            ? `Чеков с «${rawQuery}» не найдено`
            : "Чеков продажи не найдено";
          const etd = el("td", "", emptyMsg);
          etd.colSpan = 6;
          etd.style.textAlign = "center";
          etd.style.padding = "18px";
          etr.append(etd);
          frag.append(etr);
          if (fromScan) {
            playScanErrorSound();
            showBanner("error", emptyMsg, 4500);
          }
          tbody.replaceChildren(frag);
        } else {
          tbody.replaceChildren(frag);
        }
        loadedCount += checks.length;
        hasMoreChecks = res.hasMore === true;
        loadMoreWrap.hidden = !hasMoreChecks;
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = "Показать ещё чеки";
      } catch (err) {
        if (seq !== loadSeq) return;
        if (fromScan) playScanErrorSound();
        showBanner("error", err.message);
        loadMoreBtn.disabled = false;
        loadMoreBtn.textContent = "Показать ещё чеки";
      } finally {
        if (append) loadingMore = false;
      }
    }

    loadMoreBtn.onclick = () => { void loadChecks({ append: true }); };
    tableWrap.addEventListener("scroll", () => {
      if (!hasMoreChecks || loadingMore) return;
      if (tableWrap.scrollTop + tableWrap.clientHeight >= tableWrap.scrollHeight - 40) {
        void loadChecks({ append: true });
      }
    });

    let timer = null;
    searchInp.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void loadChecks(); }, 250);
    };
    searchInp.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        clearTimeout(timer);
        const q = searchInp.value.trim();
        const looksLikeBarcode = /^[0-9A-Za-z-]{6,}$/.test(q) && /\d{4,}/.test(q);
        void loadChecks({ fromScan: looksLikeBarcode });
      }
    };

    activeDialogSearchInput = searchInp;
    activeDialogBarcodeHandler = (barcode) => {
      clearTimeout(timer);
      searchInp.value = barcode;
      void loadChecks({ fromScan: true });
    };

    body.append(searchRow, tableWrap);
    const footer = el("footer", "rmk-dialog__footer");
    const cancelBtn = el("button", "rmk-btn", "Отмена");
    cancelBtn.type = "button";
    cancelBtn.onclick = () => dialogEl.close();
    footer.append(cancelBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    dialogEl.addEventListener("close", () => {
      clearTimeout(timer);
      if (activeDialogSearchInput === searchInp) activeDialogSearchInput = null;
      activeDialogBarcodeHandler = null;
    }, { once: true });
    dialogEl.showModal();
    searchInp.focus();
    void loadChecks();
  }

  // ==================== Смена и Отчёты о розничных продажах ====================
  async function handleOpenShift() {
    closeMenus();
    state.loading = true;
    renderHeader();
    try {
      const res = await apiRmk({ operation: "openShift", settingId: state.activeSettingId });
      if (res.shift) state.shift = res.shift;
      showBanner("ok", res.message || "Кассовая смена открыта.", 5000);
      render();
      return true;
    } catch (err) {
      showBanner("error", err.message);
      return false;
    } finally {
      state.loading = false;
      renderHeader();
    }
  }

  async function handleCloseShift() {
    closeMenus();
    const sh = state.shift;
    const ok = await dgConfirmDialog({
      title: "Закрыть смену и сформировать отчёт о розничных продажах?",
      text: sh
        ? `Чеков продажи: ${sh.checksCount} на сумму ${money(sh.salesTotal)} ₽ (нал: ${money(sh.cashTotal)} ₽, карта: ${money(sh.cardTotal)} ₽). Возвратов: ${sh.returnsCount} на сумму ${money(sh.returnsTotal)} ₽. Будет сформирован и проведён «Отчёт о розничных продажах», а смена закрыта.`
        : "Будет сформирован «Отчёт о розничных продажах» и закрыта текущая кассовая смена.",
      confirmLabel: "Закрыть смену",
      cancelLabel: "Отмена",
    });
    if (!ok) return;

    state.loading = true;
    renderHeader();
    try {
      const res = await apiRmk({ operation: "closeShift", settingId: state.activeSettingId });
      if (res.shift) state.shift = res.shift;
      showBanner("ok", res.message || "Кассовая смена закрыта.", 6000);
      render();
      if (res.report) {
        openRetailReportDetailsDialog(res.report);
      }
    } catch (err) {
      showBanner("error", err.message);
    } finally {
      state.loading = false;
      renderHeader();
    }
  }

  function openRetailReportsDialog() {
    closeMenus();
    dialogEl.className = "rmk-dialog";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", "Отчёты о розничных продажах"));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    const tableWrap = el("div");
    tableWrap.style.maxHeight = "440px";
    tableWrap.style.overflow = "auto";
    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(
      el("th", "", "Дата"),
      el("th", "", "Номер"),
      el("th", "", "Статус смены"),
      el("th", "num", "Наличные"),
      el("th", "num", "Карта"),
      el("th", "num", "Возвраты"),
      el("th", "num", "Итого, ₽"),
    );
    thead.append(hr);
    const tbody = document.createElement("tbody");
    table.append(thead, tbody);
    tableWrap.append(table);
    body.append(tableWrap);

    const footer = el("footer", "rmk-dialog__footer");
    const closeBtn = el("button", "rmk-btn", "Закрыть");
    closeBtn.type = "button";
    closeBtn.onclick = () => dialogEl.close();
    footer.append(closeBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    dialogEl.showModal();

    const loadingTr = document.createElement("tr");
    const ltd = el("td", "", "Загрузка отчётов из 1С…");
    ltd.colSpan = 7;
    ltd.style.textAlign = "center";
    ltd.style.padding = "18px";
    loadingTr.append(ltd);
    tbody.replaceChildren(loadingTr);

    apiRmk({ operation: "retailReports", settingId: state.activeSettingId, limit: 30 })
      .then((res) => {
        const frag = document.createDocumentFragment();
        for (const rep of res.reports || []) {
          const tr = document.createElement("tr");
          tr.append(
            el("td", "", fmtDateTime(rep.date)),
            el("td", "", rep.number),
            el("td", "", rep.shiftStatus || (rep.posted ? "Проведён" : "Черновик")),
            el("td", "num", money(rep.cashTotal)),
            el("td", "num", money(rep.cardTotal)),
            el("td", "num", rep.returnsTotal ? money(rep.returnsTotal) : "—"),
            el("td", "num", money(rep.total)),
          );
          tr.onclick = async () => {
            try {
              const det = await apiRmk({ operation: "retailReportDetails", reportId: rep.id });
              if (det.report) openRetailReportDetailsDialog(det.report);
            } catch (err) {
              showBanner("error", err.message);
            }
          };
          frag.append(tr);
        }
        if (!res.reports?.length) {
          const etr = document.createElement("tr");
          const etd = el("td", "", "Отчётов о розничных продажах пока нет");
          etd.colSpan = 7;
          etd.style.textAlign = "center";
          etd.style.padding = "18px";
          etr.append(etd);
          frag.append(etr);
        }
        tbody.replaceChildren(frag);
      })
      .catch((err) => showBanner("error", err.message));
  }

  function openRetailReportDetailsDialog(report) {
    dialogEl.className = "rmk-dialog";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", `Отчёт о розничных продажах № ${report.number} от ${fmtDateTime(report.date)}`));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    const summary = el("div", "rmk-pay-inputs");
    summary.append(
      el("div", "rmk-summary-row", ""),
    );
    const metaLine = el("div", "rmk-summary-row--sub",
      `Организация: ${report.organizationName || "—"} · Касса: ${report.cashDeskName || "—"} · Склад: ${report.warehouseName || "—"} · Статус: ${report.shiftStatus || "—"}`);
    const totalsLine = el("div", "rmk-summary-row");
    totalsLine.innerHTML = `<strong>Итого: ${money(report.total)} ₽</strong><span>Наличные: ${money(report.cashTotal)} ₽ · Карта: ${money(report.cardTotal)} ₽ · Возвраты: ${money(report.returnsTotal)} ₽</span>`;
    summary.replaceChildren(metaLine, totalsLine);

    const tableWrap = el("div");
    tableWrap.style.maxHeight = "340px";
    tableWrap.style.overflow = "auto";
    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(el("th", "", "№"), el("th", "", "Товар"), el("th", "", "Артикул"), el("th", "num", "Кол-во"), el("th", "num", "Цена"), el("th", "num", "Скидка"), el("th", "num", "Сумма, ₽"));
    thead.append(hr);
    const tbody = document.createElement("tbody");
    for (const it of report.items || []) {
      const tr = document.createElement("tr");
      if (it.isReturn) tr.style.background = "#fef2f2";
      tr.append(
        el("td", "", String(it.line)),
        el("td", "", `${it.isReturn ? "[Возврат] " : ""}${it.name}`),
        el("td", "", it.article),
        el("td", "num", `${qtyFmt(it.qty)} ${it.unitName}`),
        el("td", "num", money(it.price)),
        el("td", "num", it.discountAmount ? money(it.discountAmount) : ""),
        el("td", "num", money(it.sum)),
      );
      tbody.append(tr);
    }
    if (!report.items?.length) {
      const etr = document.createElement("tr");
      const etd = el("td", "", "В этом отчёте нет товарных строк");
      etd.colSpan = 7;
      etd.style.textAlign = "center";
      etd.style.padding = "14px";
      etr.append(etd);
      tbody.append(etr);
    }
    table.append(thead, tbody);
    tableWrap.append(table);

    body.append(summary, tableWrap);
    const footer = el("footer", "rmk-dialog__footer");
    const backBtn = el("button", "rmk-btn", "К списку отчётов");
    backBtn.type = "button";
    backBtn.onclick = () => openRetailReportsDialog();
    const okBtn = el("button", "rmk-btn rmk-btn--primary", "Закрыть");
    okBtn.type = "button";
    okBtn.onclick = () => dialogEl.close();
    footer.append(backBtn, okBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    if (!dialogEl.open) dialogEl.showModal();
  }

  // ==================== Привязка кассы (настройки РМК из 1С) к устройству ====================
  function openDeviceBindingDialog() {
    closeMenus();
    dialogEl.className = "rmk-dialog rmk-dialog--compact";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", "Привязка кассы к этому устройству"));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    body.append(el("div", "rmk-summary-row--sub",
      "Все параметры РМК (касса ККМ, основная касса, банковский счёт, виды цен) настраиваются в 1С. Здесь можно выбрать, к какой настройке РМК из 1С привязано текущее устройство:"));

    const sel = document.createElement("select");
    sel.style.height = "36px";
    sel.style.padding = "0 8px";
    sel.style.font = "inherit";
    for (const s of state.settings) {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = `${s.name} — ${s.cashDeskName} (${s.organizationName})`;
      if (s.id === state.activeSettingId) opt.selected = true;
      sel.append(opt);
    }
    body.append(sel);

    const active = getActiveSetting();
    if (active) {
      const details = el("div", "rmk-pay-inputs");
      details.append(
        el("div", "rmk-summary-row--sub", `Организация: ${active.organizationName}`),
        el("div", "rmk-summary-row--sub", `Склад: ${active.warehouseName}`),
        el("div", "rmk-summary-row--sub", `Основная касса: ${active.useMainCash ? active.mainCashName : "не используется"}`),
        el("div", "rmk-summary-row--sub", `Автопоступление карт: ${active.autoCardReceipt ? active.cardBankAccountName : "отключено"}`),
      );
      body.append(details);
    }

    const footer = el("footer", "rmk-dialog__footer");
    const cancelBtn = el("button", "rmk-btn", "Отмена");
    cancelBtn.type = "button";
    cancelBtn.onclick = () => dialogEl.close();
    const saveBtn = el("button", "rmk-btn rmk-btn--primary", "Привязать к устройству");
    saveBtn.type = "button";
    saveBtn.disabled = state.settings.length === 0;
    saveBtn.onclick = async () => {
      const nextId = sel.value;
      saveDeviceSettingId(nextId);
      state.activeSettingId = nextId;
      dialogEl.close();
      await loadBootstrap(nextId);
    };
    footer.append(cancelBtn, saveBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    dialogEl.showModal();
  }

  // ==================== Автоматическое сканирование штрихкодов (USB HID) ====================
  function handleBarcodeScanned(rawBarcode) {
    const barcode = String(rawBarcode || "").trim();
    if (!barcode || !state.active) return;

    // 1) Мгновенное локальное +1 без запросов к 1С, если штрихкод уже есть среди товаров чека
    const localHit = state.items.find((it) => it.barcodes?.includes(barcode));
    if (localHit) {
      if (state.view === "catalog") state.view = "check";
      addProductToCheck({ id: localHit.productId }, 1);
      return;
    }

    // 2) Очередь запросов к 1С, чтобы быстрые последовательные сканирования не терялись
    state.pendingBarcodes.push(barcode);
    drainBarcodeQueue();
  }

  async function drainBarcodeQueue() {
    if (state.scanningBarcode) return;
    state.scanningBarcode = true;
    try {
      while (state.pendingBarcodes.length > 0) {
        const barcode = state.pendingBarcodes.shift();
        const localHit = state.items.find((it) => it.barcodes?.includes(barcode));
        if (localHit) {
          if (state.view === "catalog") state.view = "check";
          addProductToCheck({ id: localHit.productId }, 1);
          continue;
        }
        try {
          const res = await apiRmk({
            operation: "scanBarcode",
            settingId: state.activeSettingId,
            barcode,
          });
          const found = res.items || [];
          if (found.length === 0) {
            playScanErrorSound();
            showBanner("error", `Товар со штрихкодом «${barcode}» не найден в 1С.`, 4500);
          } else if (found.length === 1) {
            if (state.view === "catalog") state.view = "check";
            addProductToCheck(found[0], 1);
            if (!state.shift && !state.loading) void loadBootstrap(state.activeSettingId);
          } else {
            openBarcodeDuplicateDialog(barcode, found);
            if (!state.shift && !state.loading) void loadBootstrap(state.activeSettingId);
          }
        } catch (err) {
          playScanErrorSound();
          showBanner("error", err.message, 5000);
        }
      }
    } finally {
      state.scanningBarcode = false;
    }
  }

  function openBarcodeDuplicateDialog(barcode, items) {
    dialogEl.className = "rmk-dialog";
    const shell = el("div", "rmk-dialog__shell");
    const header = el("header", "rmk-dialog__header");
    header.append(el("h3", "rmk-dialog__title", `Найдено несколько товаров по ШК «${barcode}»`));
    const closeX = el("button", "rmk-btn rmk-btn--icon", "×");
    closeX.type = "button";
    closeX.onclick = () => dialogEl.close();
    header.append(closeX);

    const body = el("div", "rmk-dialog__body");
    const table = el("table", "rmk-catalog-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(el("th", "", "Код"), el("th", "", "Артикул"), el("th", "", "Номенклатура"), el("th", "num", "Остаток"), el("th", "num", "Цена, ₽"));
    thead.append(hr);
    const tbody = document.createElement("tbody");
    for (const item of items) {
      const tr = document.createElement("tr");
      const price = item.noMarkup ? item.cashPrice : (state.cashMode ? item.cashPrice : item.cardPrice);
      tr.append(
        el("td", "", item.code),
        el("td", "", item.article),
        el("td", "", item.name),
        el("td", "num", qtyFmt(item.quantity ?? 0)),
        el("td", "num", money(price)),
      );
      tr.onclick = () => {
        dialogEl.close();
        if (state.view === "catalog") state.view = "check";
        addProductToCheck(item, 1);
      };
      tbody.append(tr);
    }
    table.append(thead, tbody);
    body.append(table);

    const footer = el("footer", "rmk-dialog__footer");
    const cancelBtn = el("button", "rmk-btn", "Отмена");
    cancelBtn.type = "button";
    cancelBtn.onclick = () => dialogEl.close();
    footer.append(cancelBtn);

    shell.append(header, body, footer);
    dialogEl.replaceChildren(shell);
    dialogEl.oncancel = null;
    dialogEl.showModal();
  }

  createHidBarcodeScanner({
    isActive: () => state.active && ((!dialogEl.open && state.rightPane !== "payment") || (dialogEl.open && typeof activeDialogBarcodeHandler === "function")),
    isSearchInput: (target) => target === catalogSearchInput || (activeDialogSearchInput !== null && target === activeDialogSearchInput),
    onCancelSearchInput: (prev) => {
      if (activeDialogSearchInput && document.activeElement === activeDialogSearchInput) {
        activeDialogSearchInput.value = prev;
        return;
      }
      if (catalogSearchInput) {
        catalogSearchInput.value = prev;
        state.catalog.query = prev;
        clearTimeout(catalogSearchTimer);
      }
    },
    onScan: (barcode) => {
      if (dialogEl.open && typeof activeDialogBarcodeHandler === "function") {
        activeDialogBarcodeHandler(barcode);
        return;
      }
      handleBarcodeScanned(barcode);
    },
  });

  // ==================== Горячие клавиши РМК (F4 каталог, F6 Наличные, F7 Карта) ====================
  document.addEventListener("keydown", (e) => {
    if (!state.active || dialogEl.open) return;
    if (e.key === "F4" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (state.view === "catalog") closeCatalog();
      else openCatalog();
      return;
    }
    if (state.rightPane === "payment" && state.items.length > 0) {
      const calc = getCalc();
      if (e.key === "F6" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        state.payment.method = "cash";
        state.payment.cashAmount = calc.finalTotal;
        state.payment.cashReceived = calc.finalTotal;
        state.payment.cardAmount = 0;
        render();
      } else if (e.key === "F7" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        state.payment.method = "card";
        state.payment.cashAmount = 0;
        state.payment.cashReceived = 0;
        state.payment.cardAmount = calc.finalTotal;
        render();
      }
    }
  });

  // ==================== Обработчики верхней панели ====================
  catalogOpenBtn.onclick = () => {
    if (state.view === "catalog") closeCatalog();
    else openCatalog();
  };

  clearCheckBtn.onclick = async () => {
    if (!state.items.length) return;
    const ok = await dgConfirmDialog({
      title: "Очистить текущий чек?",
      text: `В чеке ${state.items.length} поз. Все несохранённые позиции будут удалены.`,
      confirmLabel: "Очистить",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!ok) return;
    resetCheck(true);
    render();
  };

  modeBtn.onclick = (e) => {
    e.stopPropagation();
    moreMenu.hidden = true;
    modeMenu.hidden = !modeMenu.hidden;
  };
  moreBtn.onclick = (e) => {
    e.stopPropagation();
    modeMenu.hidden = true;
    moreMenu.hidden = !moreMenu.hidden;
  };

  modeSaleItem.onclick = () => {
    closeMenus();
    if (state.mode !== "sale") {
      resetCheck(false);
      state.mode = "sale";
      render();
    }
  };
  modeReturnItem.onclick = () => {
    closeMenus();
    openReturnCheckDialog();
  };

  openShiftItem.onclick = () => handleOpenShift();
  closeShiftItem.onclick = () => handleCloseShift();
  retailReportsItem.onclick = () => openRetailReportsDialog();
  deviceBindItem.onclick = () => openDeviceBindingDialog();
  refreshCtxItem.onclick = () => {
    closeMenus();
    loadBootstrap(state.activeSettingId);
  };

  // ==================== Инициализация из 1С ====================
  let lastBootstrapAt = 0;
  let shouldPromptOpenShiftAfterBootstrap = false;
  let openShiftPromptInFlight = false;

  async function maybePromptOpenShiftOnLogin() {
    if (openShiftPromptInFlight || !state.active) return;
    if (!state.shift || state.shift.isOpen) return;
    if (!state.cashier?.oneCUserId) return;
    openShiftPromptInFlight = true;
    try {
      const activeSetting = getActiveSetting();
      const cashDeskLabel = activeSetting?.cashDeskName || activeSetting?.name || "";
      const ok = await dgConfirmDialog({
        title: "Открыть кассовую смену?",
        text: cashDeskLabel
          ? `Кассовая смена (${cashDeskLabel}) сейчас закрыта. Открыть смену для начала работы?`
          : "Кассовая смена сейчас закрыта. Открыть смену для начала работы?",
        confirmLabel: "Открыть",
        cancelLabel: "Отмена",
      });
      if (ok && state.shift && !state.shift.isOpen) {
        await handleOpenShift();
      }
    } finally {
      openShiftPromptInFlight = false;
    }
  }

  async function loadBootstrap(settingId = "") {
    state.loading = true;
    lastBootstrapAt = Date.now();
    renderHeader();
    try {
      const requestedSettingId = settingId || getSavedDeviceSettingId();
      const res = await apiRmk({ operation: "bootstrap", settingId: requestedSettingId });
      state.settings = res.settings || [];
      state.activeSettingId = res.activeSettingId || "";
      if (state.activeSettingId && !getSavedDeviceSettingId()) {
        saveDeviceSettingId(state.activeSettingId);
      }
      if (res.pricing) state.pricing = res.pricing;
      state.shift = res.shift || null;
      if (res.cashier) state.cashier = res.cashier;
      if (!state.payment.acquiringTerminalId) {
        state.payment.acquiringTerminalId = getActiveSetting()?.acquiringTerminals?.[0]?.id || "";
      }
      state.bootstrapped = Boolean(state.shift && state.settings.length > 0);
      if (res.warning) {
        showBanner("warn", res.warning);
      } else if (state.banner?.type === "warn" || state.banner?.type === "error") {
        showBanner("", "");
      }
    } catch (err) {
      showBanner("error", err.message);
    } finally {
      state.loading = false;
      render();
      if (shouldPromptOpenShiftAfterBootstrap) {
        shouldPromptOpenShiftAfterBootstrap = false;
        void maybePromptOpenShiftOnLogin();
      }
    }
  }

  return {
    setActive(name, options = {}) {
      const nextActive = name === "rmk";
      const changed = state.active !== nextActive;
      state.active = nextActive;
      if (changed) {
        closeMenus();
        closeStockPopover();
      }
      if (nextActive) {
        if (window.__aggregatorRmkPromptOpenShift) {
          window.__aggregatorRmkPromptOpenShift = false;
          shouldPromptOpenShiftAfterBootstrap = true;
        }
        render();
        if (!options?.skipSectionRefresh && !state.loading && Date.now() - lastBootstrapAt >= 250) {
          loadBootstrap(state.activeSettingId);
        } else if (shouldPromptOpenShiftAfterBootstrap && !state.loading && state.shift) {
          shouldPromptOpenShiftAfterBootstrap = false;
          void maybePromptOpenShiftOnLogin();
        }
      }
    },
  };
}
