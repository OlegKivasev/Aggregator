// ============================================================================
// Supplier Order Document Tab Editor ("Заказ поставщику")
// Built on unified 1C UI Kit (onec-ui-kit.js + documents.css)
// ============================================================================

import { createHidBarcodeScanner } from "./hid-barcode-scanner.js?v=hid-scan-3";
import { openBarcodeScanner, cancelBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-2";
import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { stockColumnHeader, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { productRowActions } from "./product-row-actions.js";
import { catalogueUrl, productCardButton } from "./product-card.js?v=pcard-redesign-3";
import { createWarningBadgeElement, matchProductWarnings } from "./product-warnings.js";
import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { openReplacementPickerDialog } from "./nomenclature-replacement-picker-dialog.js?v=repl-picker-2";
import {
  buildSupplierOrderClipboard,
  formatExportMoney,
  formatExportQuantity,
  prepareSupplierExportData,
  triggerXlsxDownload,
} from "./supplier-order-export.js?v=supplier-export-2";
import {
  money,
  qtyFmt,
  amount,
  readSharedClipboard,
  writeSharedClipboard,
  localDate,
  localDay,
  formatShortDate,
  node,
  svgIcon,
  BOX_ICON_PATHS,
  ICONS,
  playScanErrorSound,
  copyText,
  createContextMenu,
  createSearchableCombobox,
  createDataGridTable,
  compareGridValues,
  createVatModeDropdown,
  createTableActionButton,
  createClipboardButtons,
  createTableSectionTabs,
  createTableToolbar,
  createDocumentLockBanner,
  applyDocumentLockState,
  positionFloatingDropdown,
  createPickerCreateProductAction,
  applyPcRowSelectionClick,
  attachPcSelectAllShortcut,
  attachPcTableEmptyContextMenu,
  showDocPostingOverlay,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-31";

const ENDPOINT = "/api/purchasing/supplier-orders";

async function docsApi(body, signal) {
  const signals = [AbortSignal.timeout(65000)];
  if (signal) signals.push(signal);
  const res = await fetch("/api/purchasing/documents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any(signals),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || "Не удалось получить ответ 1С.");
  return data;
}

function docField(label, control) {
  const wrap = node("label", undefined, "doc-field");
  wrap.append(node("span", label), control);
  return wrap;
}

function createLookupPicker({ model, key, required = false, placeholder, onSelect, onPicked, barcode = false }) {
  const wrap = node("div", undefined, "doc-picker");
  const list = node("div", undefined, "doc-choices");
  const nameKey = key.endsWith("Id") ? key.slice(0, -2) : key;
  let timer = null;
  let pending = null;

  const syncRequired = () => {
    if (required && !onSelect) wrap.classList.toggle("dg-required-empty", !model[key]);
  };
  wrap._syncRequired = syncRequired;

  const choose = (item) => {
    clearTimeout(timer);
    pending?.abort();
    list.hidden = true;
    el.value = onSelect ? "" : item.name;
    el.setCustomValidity("");
    if (onSelect) {
      onSelect(item);
      return;
    }
    if (key === "customerOrderId" && item.orderKind === "newWorkOrder") {
      model.customerOrderId = "";
      model.customerOrder = item.name;
      model.newWorkOrder = { partyId: item.id, contractId: item.contractId || "" };
      syncRequired();
      onPicked?.(item, el);
      wrap.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    if (key === "customerOrderId") {
      model.newWorkOrder = null;
    }
    model[key] = item.id;
    model[nameKey] = item.name;
    syncRequired();
    onPicked?.(item, el);
    wrap.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const search = async (scan = false) => {
    clearTimeout(timer);
    pending?.abort();
    if (!wrap.isConnected) return;
    list.hidden = false;
    if (key === "contractId" && !model.partyId) {
      list.textContent = "Сначала выберите поставщика";
      return;
    }
    const ctrl = pending = new AbortController();
    list.textContent = "Поиск…";
    if (key === "productId") {
      positionFloatingDropdown(list, el, { minWidth: 380, maxWidth: 580, preferredMaxHeight: 320 });
    }
    try {
      const typedQuery = el.value.trim();
      const { items } = await docsApi({
        operation: "lookup",
        field: key === "customerOrderId" ? "supplierOrderId" : key,
        partyId: model.partyId || "",
        query: !onSelect && (model[key] || (key === "customerOrderId" && model.newWorkOrder)) ? "" : typedQuery,
        date: model.date || localDate(),
        barcode: scan,
      }, ctrl.signal);
      if (ctrl.signal.aborted || !wrap.isConnected) return;
      if (scan && items.length === 1) { choose(items[0]); return; }
      const ordered = key === "productId"
        ? [...items].sort((a, b) => ((typeof a?.stock === "number" && a.stock > 0) ? 0 : 1) - ((typeof b?.stock === "number" && b.stock > 0) ? 0 : 1))
        : items;
      const rendered = ordered.map((item) => {
        if (key === "productId" && typeof item.stock === "number") {
          const btn = node("button", undefined, "btn dg-picker-option");
          btn.type = "button";
          const main = node("span", undefined, "dg-picker-option__main");
          main.append(node("span", item.name, "dg-picker-option__name"));
          if (item.article) main.append(node("span", `Арт. ${item.article}`, "dg-picker-option__meta"));
          const stockBadge = node(
            "span",
            item.stock > 0 ? `Ост.: ${qtyFmt.format(item.stock)}` : "Нет",
            item.stock > 0 ? "dg-picker-option__stock is-in" : "dg-picker-option__stock is-out",
          );
          btn.append(main, stockBadge);
          btn.onclick = () => choose(item);
          return btn;
        }
        if (key === "customerOrderId" && item.orderKind === "newWorkOrder") {
          const btn = node("button", undefined, "btn dg-picker-option dg-picker-option--new-wo");
          btn.type = "button";
          const main = node("span", undefined, "dg-picker-option__main");
          main.append(
            node("span", item.name, "dg-picker-option__name"),
            node("span", "Будет создан новый заказ-наряд автоматически", "dg-picker-option__meta"),
          );
          btn.append(main, node("span", "+ Новый З-Н", "dg-picker-new-wo-badge"));
          btn.onclick = () => choose(item);
          return btn;
        }
        const btn = node("button", [item.name, item.article].filter(Boolean).join(" · "), "btn");
        btn.type = "button";
        btn.onclick = () => choose(item);
        return btn;
      });
      if (!rendered.length) rendered.push(node("div", "Ничего не найдено", "dg-picker-empty"));
      if (key === "productId") {
        const createAction = createPickerCreateProductAction({
          query: typedQuery,
          trigger: el,
          onBeforeOpen: () => { list.hidden = true; },
          onPick: (created) => choose(created),
        });
        if (createAction) rendered.push(createAction);
      }
      list.replaceChildren(...rendered);
      if (key === "productId") {
        positionFloatingDropdown(list, el, { minWidth: 380, maxWidth: 580, preferredMaxHeight: 320 });
      }
    } catch (error) {
      if (!ctrl.signal.aborted) list.textContent = error.message;
    }
  };

  const el = document.createElement("input");
  el.type = "search";
  el.value = onSelect ? "" : (model[nameKey] || "");
  el.required = required;
  el.autocomplete = "off";
  el.maxLength = 100;
  el.placeholder = placeholder || "Найти в 1С";
  el.oninput = () => {
    pending?.abort();
    clearTimeout(timer);
    if (!onSelect) {
      model[key] = "";
      model[nameKey] = "";
      if (key === "customerOrderId") model.newWorkOrder = null;
      syncRequired();
      onPicked?.(null, el);
      el.setCustomValidity(el.value ? "Выберите значение из списка" : "");
      wrap.dispatchEvent(new Event("change", { bubbles: true }));
    }
    timer = setTimeout(() => void search(false), 260);
  };
  el.onfocus = () => { el.select(); void search(false); };
  el.onkeydown = (event) => {
    if (event.key === "Escape" && !list.hidden) { event.preventDefault(); list.hidden = true; }
    if (event.key === "Enter" || (barcode && event.key === "Tab" && el.value.trim())) {
      event.preventDefault();
      if (barcode && el.value.trim()) void search(true);
      else list.querySelector("button:not(.dg-picker-create-btn)")?.click();
    }
  };
  list.hidden = true;
  list.onmousedown = (e) => e.preventDefault();
  wrap.onfocusout = (event) => {
    if (!wrap.contains(event.relatedTarget)) {
      clearTimeout(timer);
      pending?.abort();
      list.hidden = true;
    }
  };
  wrap.append(el, list);
  syncRequired();
  return { wrap, input: el, syncRequired };
}

export function createSupplierOrderTab({
  tabKey,
  initialOrder,
  newTemplate,
  lockSession = null,
  onReloadWithLock,
  noteEditor,
  productPricing,
  onBackToList,
  onCloseTab,
  onSaved,
  onCreateReceipt,
  onOpenRelatedDocs,
  onMetaChanged,
}) {
  const isNew = !initialOrder?.id;
  const orderCardProofs = new Map();

  const normalizeRow = (p) => ({
    line: p.cancelled ? 0 : (p.lineNumber || 0),
    productId: p.productId || "",
    name: p.name || "",
    article: p.article || "",
    quantity: Number(p.quantity) || 1,
    price: p.price === null || p.price === undefined ? 0 : Number(p.price) || 0,
    sum: p.amount === null || p.amount === undefined ? amount((Number(p.quantity) || 1) * (Number(p.price) || 0)) : Number(p.amount) || 0,
    tax: Number(p.tax) || 0,
    total: p.total === null || p.total === undefined ? (Number(p.amount) || 0) : Number(p.total) || 0,
    rate: Number(p.rate) || 0,
    vatRateId: p.vatRateId || "",
    vatRateName: p.vatRateName || "",
    vatCalc: Boolean(p.vatCalc),
    stock: Number(p.stock) || 0,
    stockDetails: p.stockDetails || null,
    returnDays: p.returnDays === null || p.returnDays === undefined ? 14 : Number(p.returnDays),
    expectedDate: p.expectedDate || localDay(0),
    receipt: p.receipt || (p.cancelled ? "Отменён" : "Не пришёл"),
    cancelled: Boolean(p.cancelled),
    noteKey: p.noteKey || null,
    note: p.note || null,
    cardProof: p.cardProof || null,
    replacementCardProofs: p.replacementCardProofs || null,
  });

  const model = {
    id: initialOrder?.id || "",
    version: initialOrder?.version || "",
    number: initialOrder?.number || "",
    date: initialOrder?.date || newTemplate?.date || localDate(),
    posted: Boolean(initialOrder?.posted),
    deletionMark: Boolean(initialOrder?.deletionMark),
    editable: initialOrder ? initialOrder.editable !== false : true,
    market: Boolean(initialOrder?.market),
    stateId: initialOrder?.stateId || newTemplate?.stateId || "",
    state: initialOrder?.state || newTemplate?.state || "В работе",
    states: Array.isArray(initialOrder?.states) && initialOrder.states.length
      ? initialOrder.states
      : (Array.isArray(newTemplate?.states) ? newTemplate.states : []),
    partyId: initialOrder?.partyId || "",
    party: initialOrder?.supplier || "",
    contractId: initialOrder?.contractId || "",
    contract: initialOrder?.contractName || initialOrder?.contract || "",
    customerOrderId: initialOrder?.customerOrderId || "",
    customerOrder: initialOrder?.buyer || "",
    customerOrderKind: initialOrder?.customerOrderKind || "",
    performerId: initialOrder?.performerId || "",
    performerName: initialOrder?.performerName || "",
    customerOrderResponsibleId: initialOrder?.customerOrderResponsibleId || "",
    customerOrderResponsibleName: initialOrder?.customerOrderResponsibleName || "",
    newWorkOrder: null,
    organizationId: initialOrder?.organizationId || newTemplate?.organizationId || "",
    organization: initialOrder?.organization || newTemplate?.organization || "",
    warehouseId: initialOrder?.warehouseId || newTemplate?.warehouseId || "",
    warehouse: initialOrder?.warehouse || newTemplate?.warehouse || "",
    incomingNumber: initialOrder?.incomingNumber || "",
    incomingDate: initialOrder?.incomingDate || "",
    comment: initialOrder?.comment || "",
    baseDocId: initialOrder?.baseDocId || "",
    baseDocTitle: initialOrder?.baseDocTitle || "",
    baseDocKind: initialOrder?.baseDocKind || "",
    vat: Boolean(initialOrder?.vat),
    vatIncluded: initialOrder?.vatIncluded !== false,
    vatRates: Array.isArray(initialOrder?.vatRates) && initialOrder.vatRates.length
      ? initialOrder.vatRates
      : (Array.isArray(newTemplate?.vatRates) ? newTemplate.vatRates : []),
    fixedReturnDays: Number(initialOrder?.fixedReturnDays) || 0,
    currency: initialOrder?.currency || "643",
    rows: Array.isArray(initialOrder?.products) ? initialOrder.products.map(normalizeRow) : [],
  };

  const syncProofs = () => {
    orderCardProofs.clear();
    for (const r of model.rows) {
      if (r.productId && r.cardProof) orderCardProofs.set(r.productId, r.cardProof);
      if (r.replacementCardProofs) {
        for (const [repId, proof] of Object.entries(r.replacementCardProofs)) {
          if (repId && proof) orderCardProofs.set(repId, proof);
        }
      }
    }
  };
  syncProofs();

  const resolveCardUrl = (product) => {
    const user = window.aggregatorAuthState?.user;
    if (!user || user.isAdmin || user.permissions?.includes("nomenclature")) {
      return catalogueUrl(product);
    }
    const id = product?.id || product?.productId;
    const proof = id ? orderCardProofs.get(id) : null;
    if (model.id && id && proof) {
      return `${ENDPOINT}/${encodeURIComponent(model.id)}/products/${encodeURIComponent(id)}?grant=${encodeURIComponent(proof)}`;
    }
    return null;
  };

  let tabDirty = false;
  let tabMode = "work"; // "work" | "export"
  let exportIncludePrices = true;
  let exportOnlyUnreceived = false;
  let exportSelecting = false;
  const exportExcludedIndices = new Set();
  const selectedRows = new Set();
  let selectedRowRef = null;
  let hoveredRowRef = null;
  let goodsSortKey = "";
  let goodsSortDir = "asc";
  let saving = false;
  let scanner = null;
  let selectAllShortcut = null;

  const form = node("form", undefined, "dg-shell dg-doc-form dg-supplier-order-form");
  form.noValidate = true;

  const stockPopover = createIncomingPopover(form, `so-stock-popover-${tabKey.replace(/[^a-z0-9]/gi, "")}`, productCardButton, resolveCardUrl);
  const rowCtx = createContextMenu();

  const markDirty = () => {
    if (!tabDirty) {
      tabDirty = true;
      onMetaChanged?.();
    }
  };

  const getTabTitle = () => (model.number
    ? `Заказ поставщику № ${model.number}${model.party ? ` · ${model.party}` : ""}`
    : (model.party ? `Новый заказ · ${model.party}` : "Новый заказ поставщику"));

  // --- 1. Top Command Toolbar ---
  const toolbar = node("header", undefined, "dg-toolbar dg-doc-toolbar");
  const toolLeft = node("div", undefined, "dg-toolbar__left");
  const toolRight = node("div", undefined, "dg-toolbar__right");

  const backBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  backBtn.type = "button";
  backBtn.append(svgIcon(["M10.5 3.5 5.5 8l5 4.5"], "dg-btn__icon"), node("span", "К списку"));
  backBtn.onclick = () => onBackToList?.();

  const headingEl = node("h3", model.number ? `Заказ поставщику № ${model.number} от ${formatShortDate(model.date)}` : "Новый заказ поставщику", "dg-doc-title");
  const statusPill = node("span", "", "dg-pill");
  const syncStatusPill = () => {
    if (model.deletionMark) {
      statusPill.textContent = "На удаление";
      statusPill.className = "dg-pill dg-pill--deleted";
    } else if (model.posted) {
      statusPill.textContent = "Проведён";
      statusPill.className = "dg-pill dg-pill--posted";
    } else {
      statusPill.textContent = model.id ? "Не проведён" : "Новый";
      statusPill.className = "dg-pill dg-pill--draft";
    }
    headingEl.textContent = model.number
      ? `Заказ поставщику № ${model.number} от ${formatShortDate(model.date)}`
      : "Новый заказ поставщику";
  };
  syncStatusPill();

  // "Создать на основании ▾" -> Приходная накладная
  const baseWrap = node("div", undefined, "dg-dropdown");
  const baseBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-base-btn");
  baseBtn.type = "button";
  baseBtn.disabled = !model.id || model.deletionMark;
  baseBtn.append(node("span", "Создать на основании"), svgIcon(ICONS.chevronDown, "dg-btn__icon"));
  const baseMenu = node("div", undefined, "dg-dropdown__menu");
  baseMenu.hidden = true;
  const createReceiptItem = node("button", undefined, "dg-ctx-menu__item");
  createReceiptItem.type = "button";
  createReceiptItem.append(svgIcon(ICONS.doc, "dg-ctx-menu__icon"), node("span", "Приходная накладная", "dg-ctx-menu__label"));
  createReceiptItem.onclick = () => {
    baseMenu.hidden = true;
    if (model.id) onCreateReceipt?.(model.id);
  };
  baseMenu.append(createReceiptItem);
  baseBtn.onclick = (e) => {
    e.stopPropagation();
    baseMenu.hidden = !baseMenu.hidden;
  };
  baseWrap.append(baseBtn, baseMenu);

  // "Связанные документы" tree button
  const relatedBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-related-btn");
  relatedBtn.type = "button";
  relatedBtn.title = "Связанные документы";
  relatedBtn.setAttribute("aria-label", "Связанные документы");
  relatedBtn.disabled = !model.id;
  relatedBtn.append(svgIcon(ICONS.tree, "dg-btn__icon"));
  relatedBtn.onclick = () => {
    if (model.id) onOpenRelatedDocs?.(model.id, `Заказ поставщику № ${model.number || ""}`);
  };

  // Work / Export mode segmented switcher
  const modeSeg = node("div", undefined, "dg-segmented");
  const modeWorkBtn = node("button", "Работа", "dg-segmented__btn is-active");
  modeWorkBtn.type = "button";
  const modeExportBtn = node("button", "Экспорт", "dg-segmented__btn");
  modeExportBtn.type = "button";
  modeSeg.append(modeWorkBtn, modeExportBtn);

  toolLeft.append(backBtn, headingEl, statusPill, baseWrap, relatedBtn, modeSeg);

  const postCloseBtn = node("button", "Провести и закрыть", "dg-btn dg-btn--primary");
  postCloseBtn.type = "button";
  const saveOnlyBtn = node("button", "Записать", "dg-btn dg-btn--outline");
  saveOnlyBtn.type = "button";
  const postOnlyBtn = node("button", "Провести", "dg-btn dg-btn--outline");
  postOnlyBtn.type = "button";
  const closeTabBtn = node("button", "×", "dg-btn dg-btn--ghost");
  closeTabBtn.type = "button";
  closeTabBtn.title = "Закрыть вкладку";
  closeTabBtn.setAttribute("aria-label", "Закрыть вкладку");
  closeTabBtn.onclick = () => void onCloseTab?.();

  const syncActionButtons = () => {
    const ro = !model.editable || saving;
    postCloseBtn.disabled = ro;
    saveOnlyBtn.disabled = ro;
    postOnlyBtn.disabled = ro;
    saveOnlyBtn.hidden = Boolean(model.posted && !tabDirty);
    baseBtn.disabled = !model.id || model.deletionMark;
    relatedBtn.disabled = !model.id;
  };

  toolRight.append(postCloseBtn, saveOnlyBtn, postOnlyBtn, closeTabBtn);
  toolbar.append(toolLeft, toolRight);

  const feedback = node("div", "", "dg-banner");
  feedback.setAttribute("role", "status");
  const setFeedback = (msg, tone = "") => {
    feedback.textContent = msg || "";
    if (tone) feedback.dataset.tone = tone;
    else delete feedback.dataset.tone;
  };

  // --- 2. Header Card (Visible primary fields + Collapsible Доп. реквизиты) ---
  const headerCard = node("section", undefined, "dg-doc-header");
  const headerWrap = node("div", undefined, "dg-doc-header-wrap");
  const mainGrid = node("div", undefined, "doc-grid dg-doc-header-grid");

  // Состояние
  const stateSelect = document.createElement("select");
  stateSelect.disabled = !model.editable;
  for (const st of model.states) {
    stateSelect.append(new Option(st.name, st.id, st.id === model.stateId, st.id === model.stateId));
  }
  if (!model.states.length && model.state) {
    stateSelect.append(new Option(model.state, model.stateId || "", true, true));
  }
  stateSelect.onchange = () => {
    model.stateId = stateSelect.value;
    model.state = stateSelect.selectedOptions[0]?.textContent || "";
    markDirty();
  };

  // Дата
  const dateInput = document.createElement("input");
  dateInput.type = "datetime-local";
  dateInput.step = "1";
  dateInput.value = (model.date || localDate()).slice(0, 19);
  dateInput.required = true;
  dateInput.disabled = !model.editable;
  dateInput.oninput = () => {
    model.date = dateInput.value.length === 16 ? `${dateInput.value}:00` : dateInput.value;
    dateInput.classList.toggle("dg-required-empty", !dateInput.value);
    markDirty();
  };

  // Поставщик (auto-fills contract & Market flag)
  let lastPickedParty = null;
  const partyPicker = createLookupPicker({
    model,
    key: "partyId",
    required: true,
    placeholder: "Выберите поставщика…",
    onPicked(item) {
      lastPickedParty = item;
      const isMkt = /^рынок$/i.test((model.party || "").trim());
      model.market = isMkt;
      if (item && item.contractId) {
        model.contractId = item.contractId;
        model.contract = item.contract || "Основной договор";
        contractPicker.input.value = model.contract;
        contractPicker.syncRequired();
      } else if (!item) {
        model.contractId = model.contract = "";
        contractPicker.input.value = "";
        contractPicker.syncRequired();
      }
      markDirty();
      renderRows();
    },
  });

  // Договор
  const contractPicker = createLookupPicker({
    model,
    key: "contractId",
    required: false,
    placeholder: "Основной договор",
    onPicked() { markDirty(); },
  });

  // Заказ покупателя (+ clickable link "Открыть заказ-наряд/заказ покупателя" + badge for auto-created new work order)
  const buyerWrap = node("div", undefined, "dg-so-buyer-field");
  const buyerPicker = createLookupPicker({
    model,
    key: "customerOrderId",
    required: false,
    placeholder: "Номер машины, покупатель, незавершённый З-Н или З-П",
    onPicked(item) {
      model.customerOrderKind = item ? (item.orderKind || "customerOrder") : "";
      model.customerOrderResponsibleId = item?.orderKind === "workOrder" ? (item.responsibleId || "") : "";
      model.customerOrderResponsibleName = item?.orderKind === "workOrder" ? (item.responsibleName || "") : "";
      syncBuyerLink();
      markDirty();
    },
  });
  const openBuyerLink = node("button", "Открыть заказ покупателя", "dg-so-buyer-link");
  openBuyerLink.type = "button";
  const newWorkOrderBadge = node("span", "+ Будет создан новый заказ-наряд", "dg-so-new-wo-note");
  newWorkOrderBadge.hidden = true;

  const isWorkOrderLinked = () =>
    Boolean((model.customerOrderId && model.customerOrderKind === "workOrder") || (model.newWorkOrder && !model.customerOrderId));

  const performerQuickBtn = node("button", "", "dg-mechanic-quick-btn");
  performerQuickBtn.type = "button";
  performerQuickBtn.disabled = !model.editable;
  performerQuickBtn.hidden = true;
  performerQuickBtn.title = "Назначить механика, уже указанного ответственным в заказ-наряде";

  const performerHead = node("div", undefined, "dg-mechanic-field-head");
  performerHead.append(node("span", "Ответственный механик", "dg-field__label"), performerQuickBtn);

  const performerField = node("div", undefined, "dg-field");
  let performersLoaded = false;

  const syncPerformerField = () => {
    const needed = isWorkOrderLinked();
    performerField.hidden = !needed;
    performerCombo.el.classList.toggle("dg-required-empty", needed && model.editable && !model.performerId);
    const hasAssigned = Boolean(needed && model.customerOrderResponsibleId && model.customerOrderResponsibleName);
    performerQuickBtn.hidden = !hasAssigned;
    if (hasAssigned) {
      performerQuickBtn.textContent = `Назначенный на машину: ${model.customerOrderResponsibleName}`;
      performerQuickBtn.classList.toggle("is-selected", model.performerId === model.customerOrderResponsibleId);
    }
    if (needed && !performersLoaded) {
      performersLoaded = true;
      void fetch("/api/repairs/performers", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const items = Array.isArray(data?.items) ? data.items : [];
          if (!performerCombo.el.isConnected) return;
          if (model.performerId) {
            const resolvedName = model.performerName || items.find((p) => p.id === model.performerId)?.name || "";
            if (resolvedName && !model.performerName) model.performerName = resolvedName;
            performerCombo.setOptions(items, model.performerId, resolvedName);
          } else {
            performerCombo.setOptions(items);
          }
          performerCombo.el.classList.toggle("dg-required-empty", isWorkOrderLinked() && model.editable && !model.performerId);
        })
        .catch(() => { performersLoaded = false; });
    }
  };

  const performerCombo = createSearchableCombobox({
    placeholder: "Введите ФИО или выберите механика…",
    ariaLabel: "Ответственный механик",
    emptyText: "Механик не найден",
    initialValue: model.performerId || "",
    initialLabel: model.performerName || "",
    allowClear: true,
    showChevron: true,
    onSelect: (id, name) => {
      model.performerId = id || "";
      model.performerName = name || "";
      syncPerformerField();
      markDirty();
      if (id && document.activeElement === performerCombo.input) {
        performerCombo.input.blur();
      }
    },
    onClear: () => {
      model.performerId = "";
      model.performerName = "";
      syncPerformerField();
      markDirty();
    },
  });
  if (!model.editable) {
    performerCombo.input.disabled = true;
  }
  performerField.append(performerHead, performerCombo.el);

  performerQuickBtn.onclick = () => {
    if (!model.editable || !model.customerOrderResponsibleId) return;
    model.performerId = model.customerOrderResponsibleId;
    model.performerName = model.customerOrderResponsibleName || "";
    performerCombo.setValue(model.performerId, model.performerName);
    syncPerformerField();
    markDirty();
  };

  const syncBuyerLink = () => {
    openBuyerLink.hidden = !model.customerOrderId;
    openBuyerLink.textContent = model.customerOrderKind === "workOrder"
      ? "Открыть заказ-наряд"
      : "Открыть заказ покупателя";
    newWorkOrderBadge.hidden = !model.newWorkOrder;
    buyerPicker.wrap.classList.toggle("is-new-work-order", Boolean(model.newWorkOrder));
    if (!isWorkOrderLinked()) {
      model.performerId = "";
      model.performerName = "";
      model.customerOrderResponsibleId = "";
      model.customerOrderResponsibleName = "";
      performerCombo.setValue("", "");
    }
    syncPerformerField();
  };
  openBuyerLink.onclick = () => {
    if (!model.customerOrderId) return;
    if (model.customerOrderKind === "workOrder") {
      window.__aggregatorRepairsBridge?.openWorkOrder({ documentId: model.customerOrderId, number: "", date: model.date, vehicleName: model.customerOrder });
    } else {
      window.__aggregatorRepairsBridge?.openCustomerOrder({ documentId: model.customerOrderId, number: "", date: model.date, customerName: model.customerOrder });
    }
  };
  syncBuyerLink();
  buyerWrap.append(buyerPicker.wrap, newWorkOrderBadge, openBuyerLink);

  // Комментарий
  const commentInput = document.createElement("input");
  commentInput.type = "text";
  commentInput.value = model.comment || "";
  commentInput.placeholder = "Комментарий к заказу…";
  commentInput.disabled = !model.editable;
  commentInput.oninput = () => { model.comment = commentInput.value; markDirty(); };

  // Unified 1C VAT mode toggle link dropdown ("без НДС" / "НДС в сумме" / "НДС сверху") on the right of extraBar
  const vatDropdown = createVatModeDropdown({
    getState: () => ({ vat: model.vat, vatIncluded: model.vatIncluded, editable: model.editable }),
    onChange(vatOn, vatInc) {
      if (Boolean(model.vat) === vatOn && (!vatOn || Boolean(model.vatIncluded) === vatInc)) return;
      model.vat = vatOn;
      model.vatIncluded = vatInc;
      const defRate = vatOn ? (model.vatRates.find((v) => !v.exempt && !v.calc) || model.vatRates[0]) : null;
      for (const r of model.rows) {
        if (vatOn && !r.vatRateId && defRate) {
          r.vatRateId = defRate.id;
          r.vatRateName = defRate.name;
          r.rate = defRate.rate;
          r.vatCalc = defRate.calc;
        }
      }
      recalcAllRows();
      markDirty();
      renderRows();
    },
  });

  mainGrid.append(
    docField("Состояние", stateSelect),
    docField("Дата", dateInput),
    docField("Поставщик", partyPicker.wrap),
    docField("Договор", contractPicker.wrap),
    docField("Заказ покупателя", buyerWrap),
    performerField,
    docField("Комментарий", commentInput),
  );

  // Collapsible Доп. реквизиты (Организация, Склад, № вх. документа, Дата вх. документа) + 1C VAT link on the right
  const extraBar = node("div", undefined, "dg-doc-extra-bar");
  const extraToggleBtn = node("button", "▸ Доп. реквизиты", "dg-doc-extra-toggle");
  extraToggleBtn.type = "button";
  extraToggleBtn.setAttribute("aria-expanded", "false");
  const extraSummary = node("span", "", "dg-doc-extra-summary");
  extraBar.append(extraToggleBtn, extraSummary, vatDropdown.el);

  const extraFields = node("div", undefined, "doc-grid dg-doc-header-grid dg-doc-extra-fields");
  extraFields.hidden = true;
  const orgPicker = createLookupPicker({ model, key: "organizationId", required: true, onPicked() { updateExtraSummary(); markDirty(); } });
  const whPicker = createLookupPicker({ model, key: "warehouseId", required: true, onPicked() { updateExtraSummary(); markDirty(); } });
  const incNumInput = document.createElement("input");
  incNumInput.type = "text";
  incNumInput.value = model.incomingNumber || "";
  incNumInput.disabled = !model.editable;
  incNumInput.oninput = () => { model.incomingNumber = incNumInput.value; updateExtraSummary(); markDirty(); };
  const incDateInput = document.createElement("input");
  incDateInput.type = "date";
  incDateInput.value = model.incomingDate || "";
  incDateInput.disabled = !model.editable;
  incDateInput.oninput = () => { model.incomingDate = incDateInput.value; markDirty(); };

  extraFields.append(
    docField("Организация", orgPicker.wrap),
    docField("Склад", whPicker.wrap),
    docField("№ вх. документа", incNumInput),
    docField("Дата вх. документа", incDateInput),
  );

  const updateExtraSummary = () => {
    extraSummary.textContent = [
      model.organization || "Организация не выбрана",
      model.warehouse || "Склад не выбран",
      model.incomingNumber ? `Вх. № ${model.incomingNumber}` : "",
    ].filter(Boolean).join(" · ");
    extraToggleBtn.classList.toggle("dg-required-empty", !model.organizationId || !model.warehouseId);
  };
  extraToggleBtn.onclick = () => {
    const open = extraFields.hidden;
    extraFields.hidden = !open;
    extraToggleBtn.setAttribute("aria-expanded", String(open));
    extraToggleBtn.textContent = open ? "▾ Доп. реквизиты" : "▸ Доп. реквизиты";
  };
  updateExtraSummary();

  headerWrap.append(mainGrid, extraBar, extraFields);
  headerCard.append(headerWrap);

  // --- 3. Goods Section (Unified .dg-doc-section + .dg-tabs + .dg-panel-toolbar + .dg-scroll.dg-doc-scroll) ---
  const workBody = node("div", undefined, "dg-doc-section");
  const sectionTabs = createTableSectionTabs([
    { id: "goods", label: "Товары (0)", icon: BOX_ICON_PATHS, active: true },
  ]);
  const goodsTabCtrl = sectionTabs.tabs.get("goods");

  const addEmptyBtn = createTableActionButton({
    label: "Добавить",
    icon: ICONS.plus,
    variant: "primary",
    disabled: !model.editable,
  });

  const quickCreateBtn = createTableActionButton({
    label: "Создать товар",
    icon: ICONS.plus,
    variant: "outline",
    ariaLabel: "+ Создать товар",
    disabled: !model.editable,
  });

  // Quick product search bar (right side of table toolbar)
  const addBarWrap = node("div", undefined, "dg-doc-addbar");
  const quickPicker = createLookupPicker({
    model: { productId: "", product: "", get date() { return model.date; } },
    key: "productId",
    placeholder: "Быстро добавить товар по названию, артикулу или штрихкоду…",
    barcode: true,
    onSelect(item) {
      addProductRow(item);
    },
  });
  quickPicker.input.disabled = !model.editable;
  addBarWrap.append(quickPicker.wrap);

  // Mobile-only camera barcode scanner button (per 1C standard)
  const camScanBtn = createTableActionButton({
    icon: ICONS.barcode,
    variant: "outline",
    iconOnly: true,
    title: "Сканировать штрихкод камерой",
    ariaLabel: "Сканировать штрихкод камерой",
    className: "dg-mobile-scan-btn",
    disabled: !model.editable,
    onClick: async () => {
      try {
        const code = await openBarcodeScanner();
        if (code) await handleBarcodeScan(code);
      } catch { /* cancelled */ }
    },
  });

  // Unified Copy / Paste buttons (always on the left side of the table)
  const clipCtrl = createClipboardButtons({
    copyTitle: "Копировать выделенные строки (F9)",
    pasteTitle: "Вставить строки из буфера",
    copyAriaLabel: "Копировать строки",
    pasteAriaLabel: "Вставить строки",
  });
  const copySelBtn = clipCtrl.copyBtn;
  const pasteBtn = clipCtrl.pasteBtn;

  const syncClipboardBtn = () => {
    const clip = readSharedClipboard();
    const count = clip?.itemType === "goods" ? clip.items.length : 0;
    clipCtrl.setPasteState({
      count,
      disabled: !model.editable || count === 0,
    });
  };
  syncClipboardBtn();

  const moveUpBtn = createTableActionButton({
    icon: ICONS.arrowUp,
    variant: "outline",
    iconOnly: true,
    title: "Переместить строку выше",
    ariaLabel: "Переместить строку выше",
    className: "dg-clip-btn",
  });

  const moveDownBtn = createTableActionButton({
    icon: ICONS.arrowDown,
    variant: "outline",
    iconOnly: true,
    title: "Переместить строку ниже",
    ariaLabel: "Переместить строку ниже",
    className: "dg-clip-btn",
  });

  const delRowBtn = createTableActionButton({
    icon: ICONS.trash,
    variant: "outline",
    iconOnly: true,
    title: "Удалить выделенные строки (Del)",
    ariaLabel: "Удалить выделенные строки",
    className: "dg-clip-btn",
  });

  const replToolbarBtn = createTableActionButton({
    label: "Взаимозаменяемые",
    icon: ICONS.plus,
    variant: "outline",
    title: "Указать взаимозаменяемые товары (из списка проданных) для выбранной строки",
  });
  replToolbarBtn.onclick = () => {
    const target = selectedRowRef || (model.rows.length === 1 ? model.rows[0] : null);
    if (!target?.productId) {
      setFeedback("Выберите строку с товаром, чтобы указать для него взаимозаменяемые.", "error");
      return;
    }
    openRowReplacementsPicker(target);
  };

  const panelToolbar = createTableToolbar({
    left: [addEmptyBtn, quickCreateBtn, replToolbarBtn, clipCtrl.el, moveUpBtn, moveDownBtn, delRowBtn, camScanBtn],
    right: [addBarWrap],
  }).el;

  // Table with ALL 1C columns from user's screenshot
  const editorScroll = node("div", undefined, "dg-scroll dg-doc-scroll");
  let goodsTableEl = null;
  let goodsTbody = null;

  function sortGoodsRows(key, dir) {
    goodsSortKey = key;
    goodsSortDir = dir;
    const valueOf = (r) => {
      if (key === "name") return r.name || "";
      if (key === "article") return r.article || "";
      if (key === "qty") return Number(r.quantity) || 0;
      if (key === "price") return Number(r.price) || 0;
      if (key === "stock") return Number(r.stock) || 0;
      if (key === "returnDays") return Number(r.returnDays) || 0;
      if (key === "expectedDate") return r.expectedDate || "";
      if (key === "sum") return Number(r.sum) || 0;
      if (key === "vatRate") return Number(r.rate) || 0;
      if (key === "vatSum") return Number(r.tax) || 0;
      if (key === "total") return Number(r.total) || 0;
      if (key === "receipt") return r.cancelled ? "Отменён" : (r.receipt || "");
      return "";
    };
    model.rows.sort((a, b) => compareGridValues(valueOf(a), valueOf(b), dir));
    renderRows();
  }

  function buildGoodsTableStructure() {
    const showVat = Boolean(model.vat && !model.market);
    const cols = [
      { key: "name", label: "Номенклатура", minWidth: 260, sortable: true },
      { key: "article", label: "Артикул", width: 112, sortable: true },
      { key: "qty", label: "Кол-во", width: 72, align: "right", sortable: true },
      ...(!model.market ? [{ key: "price", label: "Цена", width: 88, align: "right", sortable: true }] : []),
      { key: "stock", label: "Остаток", width: 88, align: "center", sortable: true },
      ...(!model.market ? [
        { key: "returnDays", label: "В-т", width: 54, align: "right", sortable: true },
        { key: "expectedDate", label: "Поступление", width: 108, sortable: true },
        { key: "sum", label: "Сумма", width: 96, align: "right", sortable: true },
      ] : []),
      ...(showVat ? [
        { key: "vatRate", label: "% НДС", width: 78, sortable: true },
        { key: "vatSum", label: "Сумма НДС", width: 88, align: "right", sortable: true },
        { key: "total", label: "Всего", width: 96, align: "right", sortable: true },
      ] : []),
      { key: "receipt", label: "Состояние", width: 112, sortable: true },
      { key: "cancelled", label: "Отмена", width: 72, align: "center", resizable: false },
    ];
    const built = createDataGridTable("supplier-order-goods", cols, "dg-table--editor", {
      sortKey: goodsSortKey,
      sortDirection: goodsSortDir,
      onSort: sortGoodsRows,
    });
    goodsTableEl = built.tableEl;
    goodsTbody = built.tbody;
    const stockTh = goodsTableEl.querySelector('th[data-dg-col="stock"]');
    if (stockTh) {
      const sortBtn = stockTh.querySelector(".dg-th-sort-btn");
      if (sortBtn) {
        sortBtn.replaceChildren(stockColumnHeader("Остаток"));
      }
    }
    editorScroll.replaceChildren(goodsTableEl);
    wireTableDelegation();
  }

  function recalcRow(row) {
    if (model.market || row.cancelled) {
      row.sum = model.market ? 0 : amount((Number(row.quantity) || 0) * (Number(row.price) || 0));
      row.tax = 0;
      row.total = row.sum;
      return;
    }
    row.sum = amount((Number(row.quantity) || 0) * (Number(row.price) || 0));
    if (model.vat) {
      const rateObj = model.vatRates.find((v) => v.id === row.vatRateId);
      const rateVal = rateObj ? (rateObj.exempt ? 0 : rateObj.rate) : (Number(row.rate) || 0);
      row.rate = rateVal;
      if (rateVal > 0) {
        if (model.vatIncluded) {
          row.tax = amount(row.sum * rateVal / (100 + rateVal));
          row.total = row.sum;
        } else {
          row.tax = amount(row.sum * rateVal / 100);
          row.total = amount(row.sum + row.tax);
        }
      } else {
        row.tax = 0;
        row.total = row.sum;
      }
    } else {
      row.tax = 0;
      row.total = row.sum;
    }
  }

  function recalcAllRows() {
    for (const r of model.rows) recalcRow(r);
  }

  function addProductRow(item) {
    const defVat = model.vatRates.find((v) => !v.exempt && !v.calc) || model.vatRates[0];
    const newRow = {
      line: 0,
      productId: item?.id || "",
      name: item?.name || "",
      article: item?.article || "",
      quantity: 1,
      price: Number(item?.purchasePrice) > 0 ? Number(item.purchasePrice) : 0,
      sum: 0,
      tax: 0,
      total: 0,
      rate: defVat ? defVat.rate : 0,
      vatRateId: defVat ? defVat.id : "",
      vatRateName: defVat ? defVat.name : "",
      vatCalc: Boolean(defVat?.calc),
      stock: typeof item?.stock === "number" ? item.stock : 0,
      stockDetails: null,
      returnDays: model.fixedReturnDays > 0 ? model.fixedReturnDays : 14,
      expectedDate: localDay(0),
      receipt: "Не пришёл",
      cancelled: false,
      noteKey: null,
      note: null,
    };
    recalcRow(newRow);
    model.rows.push(newRow);
    selectedRows.clear();
    selectedRows.add(newRow);
    selectedRowRef = newRow;
    markDirty();
    renderRows();
    return newRow;
  }

  // Inline click-to-edit helper (1C style: 0 inputs at rest!)
  function openInlineNumberEdit(td, row, field, opts = {}) {
    if (!model.editable || td.querySelector("input")) return;
    const prev = row[field];
    const inp = document.createElement("input");
    inp.type = "number";
    inp.className = "dg-inline-input";
    inp.step = opts.step || "any";
    inp.min = String(opts.min ?? 0);
    inp.value = prev ? String(prev) : "";
    let committed = false;
    const commit = (apply) => {
      if (committed) return;
      committed = true;
      if (apply) {
        const val = Number(inp.value);
        if (Number.isFinite(val) && val >= (opts.min ?? 0)) {
          if (field === "sum") {
            row.sum = amount(val);
            if (row.quantity > 0) row.price = amount(row.sum / row.quantity);
          } else if (field === "returnDays") {
            row.returnDays = Math.trunc(val);
          } else {
            row[field] = val;
          }
          recalcRow(row);
          markDirty();
        }
      }
      renderRows();
    };
    inp.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); commit(true); }
      else if (e.key === "Escape") { e.preventDefault(); commit(false); }
    };
    inp.onblur = () => commit(true);
    td.replaceChildren(inp);
    inp.focus();
    inp.select();
  }

  function openInlineDateEdit(td, row) {
    if (!model.editable || td.querySelector("input")) return;
    const inp = document.createElement("input");
    inp.type = "date";
    inp.className = "dg-inline-input";
    inp.value = row.expectedDate || localDay(0);
    let committed = false;
    const commit = (apply) => {
      if (committed) return;
      committed = true;
      if (apply && inp.value) {
        row.expectedDate = inp.value;
        markDirty();
      }
      renderRows();
    };
    inp.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); commit(true); }
      else if (e.key === "Escape") { e.preventDefault(); commit(false); }
    };
    inp.onblur = () => commit(true);
    td.replaceChildren(inp);
    inp.focus();
  }

  function openInlineProductEdit(td, row) {
    if (!model.editable || td.querySelector("input")) return;
    td.classList.add("dg-cell-editing");
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      td.classList.remove("dg-cell-editing");
      renderRows();
    };
    const picker = createLookupPicker({
      model: { productId: row.productId, product: row.name, get date() { return model.date; } },
      key: "productId",
      placeholder: "Введите название, артикул или штрихкод…",
      barcode: true,
      onSelect(item) {
        if (!item) return;
        finished = true;
        td.classList.remove("dg-cell-editing");
        if (item.id !== row.productId) {
          row.line = 0;
          row.productId = item.id;
          row.name = item.name;
          row.article = item.article || "";
          if (typeof item.stock === "number") row.stock = item.stock;
          if (Number(item.purchasePrice) > 0 && (!row.price || row.price <= 0)) row.price = Number(item.purchasePrice);
          recalcRow(row);
          markDirty();
        }
        renderRows();
      },
    });
    picker.input.value = row.name || "";
    picker.input.setAttribute("aria-label", "Наименование");
    picker.input.classList.add("dg-cell-input", "dg-cell-input--name");
    picker.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); finish(); }
    });
    picker.wrap.addEventListener("focusout", () => {
      setTimeout(() => {
        if (!finished && !picker.wrap.contains(document.activeElement)) finish();
      }, 140);
    });
    td.replaceChildren(picker.wrap);
    picker.input.focus();
    picker.input.select();
  }

  function openInlineVatEdit(td, row) {
    if (!model.editable || td.querySelector("select")) return;
    const sel = document.createElement("select");
    sel.className = "dg-inline-input";
    for (const vr of model.vatRates) {
      sel.append(new Option(vr.name, vr.id, vr.id === row.vatRateId, vr.id === row.vatRateId));
    }
    const commit = () => {
      const picked = model.vatRates.find((v) => v.id === sel.value);
      if (picked) {
        row.vatRateId = picked.id;
        row.vatRateName = picked.name;
        row.vatCalc = picked.calc;
        row.rate = picked.exempt ? 0 : picked.rate;
        recalcRow(row);
        markDirty();
      }
      renderRows();
    };
    sel.onchange = commit;
    sel.onblur = () => renderRows();
    sel.onkeydown = (e) => { if (e.key === "Escape") { e.preventDefault(); renderRows(); } };
    td.replaceChildren(sel);
    sel.focus();
  }

  function copySelectedRows() {
    const targets = selectedRows.size ? model.rows.filter((r) => selectedRows.has(r)) : (selectedRowRef ? [selectedRowRef] : []);
    if (!targets.length) return;
    writeSharedClipboard({
      version: 1,
      itemType: "goods",
      items: targets.filter((r) => r.productId).map((r) => ({
        productId: r.productId,
        name: r.name,
        article: r.article,
        quantity: r.quantity,
        price: r.price,
      })),
    });
    setFeedback(`Скопировано строк: ${targets.length}`, "success");
  }

  function pasteFromClipboard() {
    if (!model.editable) return;
    const clip = readSharedClipboard();
    if (!clip || clip.itemType !== "goods" || !clip.items.length) return;
    for (const it of clip.items) {
      const r = addProductRow({ id: it.productId, name: it.name, article: it.article, purchasePrice: it.price });
      r.quantity = Number(it.quantity) || 1;
      if (Number(it.price) > 0) r.price = Number(it.price);
      recalcRow(r);
    }
    markDirty();
    renderRows();
    setFeedback(`Вставлено строк: ${clip.items.length}`, "success");
  }

  function deleteSelectedRows() {
    if (!model.editable) return;
    const targets = selectedRows.size ? selectedRows : (selectedRowRef ? new Set([selectedRowRef]) : new Set());
    if (!targets.size) return;
    model.rows = model.rows.filter((r) => !targets.has(r));
    selectedRows.clear();
    selectedRowRef = model.rows[0] || null;
    markDirty();
    renderRows();
  }

  function moveSelectedRow(delta) {
    if (!model.editable || !selectedRowRef) return;
    const idx = model.rows.indexOf(selectedRowRef);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= model.rows.length) return;
    const tmp = model.rows[idx];
    model.rows[idx] = model.rows[target];
    model.rows[target] = tmp;
    markDirty();
    renderRows();
  }

  function openRowReplacementsPicker(row) {
    if (!row?.productId) return;
    rowCtx.close();
    openReplacementPickerDialog({
      title: "Взаимозаменяемые товары (Проданные)",
      baseProductId: row.productId,
      baseProductName: row.name || row.article || "",
      initialMode: "sales",
      confirmLabel: "Связать взаимозаменяемые",
      onConfirm: async (pickedItems) => {
        const targets = pickedItems.filter((it) => it?.id && it.id !== row.productId);
        if (!targets.length) return;
        setFeedback(`Связываем взаимозаменяемые товары (${targets.length}) в 1С…`, "loading");
        try {
          for (const target of targets) {
            const res = await fetch(`/api/nomenclature/products/${encodeURIComponent(row.productId)}/replacements`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ targetId: target.id, chain: true }),
              signal: AbortSignal.timeout(45000),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
              throw new Error(data?.message || "Не удалось добавить взаимозаменяемый товар в 1С.");
            }
          }
          setFeedback(`Связано взаимозаменяемых товаров для «${row.name || row.article}»: ${targets.length}.`, "success");
        } catch (err) {
          setFeedback(err instanceof Error ? err.message : "Не удалось связать взаимозаменяемые товары.", "error");
        }
      },
    });
  }

  function renameRowProduct(row) {
    if (!row?.productId || !canQuickEditNomenclature()) return;
    rowCtx.close();
    openQuickEditProductDialog(
      { id: row.productId, name: row.name || "", article: row.article || "" },
      {
        onUpdated(updated) {
          if (!updated) return;
          for (const r of model.rows) {
            if (r.productId === updated.id) {
              if (typeof updated.name === "string" && updated.name) r.name = updated.name;
              if (typeof updated.article === "string") r.article = updated.article;
            }
          }
          renderRows();
        },
      },
    );
  }

  function wireTableDelegation() {
    if (!goodsTbody) return;
    goodsTbody.addEventListener("mouseover", (event) => {
      const tr = event.target.closest("tr[data-row-idx]");
      hoveredRowRef = tr ? (model.rows[Number(tr.dataset.rowIdx)] || null) : null;
    });
    goodsTbody.addEventListener("mouseleave", () => {
      hoveredRowRef = null;
    });
    goodsTbody.addEventListener("click", (event) => {
      const tr = event.target.closest("tr[data-row-idx]");
      if (!tr) return;
      const idx = Number(tr.dataset.rowIdx);
      const row = model.rows[idx];
      if (!row) return;

      if (event.target.closest("button, a, input, select, .doc-picker")) return;

      const res = applyPcRowSelectionClick(event, {
        key: row,
        orderedKeys: model.rows,
        selectedSet: selectedRows,
        anchorKey: selectedRowRef,
      });
      if (res.textSelected) return;
      selectedRowRef = res.anchorKey;
      syncRowSelVisuals();
    });

    goodsTbody.addEventListener("dblclick", (event) => {
      const tr = event.target.closest("tr[data-row-idx]");
      if (!tr || !model.editable) return;
      if (event.target.closest("button, a, input, select, .doc-picker")) return;
      const row = model.rows[Number(tr.dataset.rowIdx)];
      const td = event.target.closest("td[data-ed-col]");
      const col = td?.dataset?.edCol;
      if (!row || !col) return;
      window.getSelection?.()?.removeAllRanges?.();
      if (col === "qty") openInlineNumberEdit(td, row, "quantity", { min: 0.001, step: "any" });
      else if (col === "price") openInlineNumberEdit(td, row, "price", { min: 0, step: "0.01" });
      else if (col === "sum") openInlineNumberEdit(td, row, "sum", { min: 0, step: "0.01" });
      else if (col === "returnDays" && model.fixedReturnDays <= 0) openInlineNumberEdit(td, row, "returnDays", { min: 0, step: "1" });
      else if (col === "expectedDate") openInlineDateEdit(td, row);
      else if (col === "vatRate") openInlineVatEdit(td, row);
      else if (col === "name") openInlineProductEdit(td, row);
    });

    goodsTbody.addEventListener("contextmenu", (event) => {
      const tr = event.target.closest("tr[data-row-idx]");
      if (!tr) return;
      const row = model.rows[Number(tr.dataset.rowIdx)];
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      if (!selectedRows.has(row)) {
        selectedRows.clear();
        selectedRows.add(row);
        selectedRowRef = row;
        syncRowSelVisuals();
      }
      const cardUrl = row.productId ? resolveCardUrl({ id: row.productId, name: row.name }) : null;
      const items = [
        {
          label: row.cancelled ? "Вернуть из отменённых" : "Отменить позицию",
          icon: row.cancelled ? ICONS.check : ICONS.close,
          disabled: !model.editable,
          run: () => {
            row.cancelled = !row.cancelled;
            row.receipt = row.cancelled ? "Отменён" : "Не пришёл";
            recalcRow(row);
            markDirty();
            renderRows();
          },
        },
        { divider: true },
        { label: "Копировать", kbd: "F9", icon: ICONS.copy, run: copySelectedRows },
        { label: "Вставить", icon: ICONS.paste, disabled: !model.editable || !readSharedClipboard(), run: pasteFromClipboard },
        { label: "Удалить", kbd: "Del", icon: ICONS.trash, danger: true, disabled: !model.editable, run: deleteSelectedRows },
        { divider: true },
        { label: "Переместить выше", icon: ICONS.arrowUp, disabled: !model.editable, run: () => moveSelectedRow(-1) },
        { label: "Переместить ниже", icon: ICONS.arrowDown, disabled: !model.editable, run: () => moveSelectedRow(1) },
        ...(row.productId ? [{
          label: "Взаимозаменяемые (Проданные…)",
          icon: ICONS.plus,
          run: () => openRowReplacementsPicker(row),
        }] : []),
        ...(row.productId && canQuickEditNomenclature() ? [{
          label: "Переименовать / категория",
          kbd: "F2",
          icon: ICONS.pencil,
          run: () => renameRowProduct(row),
        }] : []),
        ...(cardUrl ? [{
          label: "Карточка товара",
          icon: ICONS.externalLink,
          run: () => {
            const btn = productCardButton({ id: row.productId, name: row.name, article: row.article }, cardUrl, () => null);
            btn.click();
          },
        }] : []),
      ];
      rowCtx.open(event, items);
    });
  }

  function syncRowSelVisuals() {
    if (!goodsTbody) return;
    for (const tr of goodsTbody.querySelectorAll("tr[data-row-idx]")) {
      const r = model.rows[Number(tr.dataset.rowIdx)];
      tr.classList.toggle("is-selected", selectedRows.has(r));
    }
  }

  function renderRows() {
    const showVat = Boolean(model.vat && !model.market);
    const curCols = goodsTableEl?.querySelectorAll("thead th").length || 0;
    const expectedCols = 6 + (model.market ? 0 : 4) + (showVat ? 3 : 0);
    if (!goodsTableEl || curCols !== expectedCols) {
      buildGoodsTableStructure();
    }

    const frag = document.createDocumentFragment();
    if (!model.rows.length) {
      syncTableEmptyState(goodsTableEl, {
        visible: true,
        text: "В заказе нет товаров. Нажмите «+ Добавить» или найдите товар в строке поиска.",
      });
    } else {
      syncTableEmptyState(goodsTableEl, false);
      model.rows.forEach((row, idx) => {
        const tr = node("tr", undefined, `dg-ed-row${row.cancelled ? " is-cancelled" : ""}${selectedRows.has(row) ? " is-selected" : ""}`);
        tr.dataset.rowIdx = String(idx);

        // 1. Номенклатура (1C click-to-edit text + open-card icon button + warning + note + photo/pricing actions)
        const nameTd = node("td", undefined, `dg-ed-name${model.editable ? " dg-cell-editable" : ""}`);
        nameTd.dataset.edCol = "name";
        if (model.editable) nameTd.title = "Двойной клик — заменить товар · F2 — переименовать";
        const nameWrap = node("div", undefined, "dg-ed-name-wrap");
        const inferredBrand = row.name.includes("|") ? row.name.split("|").pop().trim() : "";
        const warnBadge = createWarningBadgeElement(matchProductWarnings({ title: row.name, article: row.article, brand: inferredBrand }));
        if (warnBadge) tr.classList.add("offer-row--has-warning");

        const cardUrl = row.productId ? resolveCardUrl({ id: row.productId, name: row.name }) : null;
        if (!model.editable && cardUrl) {
          const linkBtn = productCardButton({ id: row.productId, name: row.name || "Выберите товар…", article: row.article }, cardUrl, () => { stockPopover.close(); return null; });
          linkBtn.classList.add("dg-product-link");
          nameWrap.append(linkBtn);
        } else {
          const nameSpan = node("span", row.name || "Нажмите, чтобы выбрать товар…", row.productId ? "dg-ed-name-text" : "dg-ed-name-text dg-empty-cell");
          nameWrap.append(nameSpan);
        }
        if (warnBadge) nameWrap.append(" ", warnBadge);

        if (row.productId) {
          const actions = productRowActions({ name: row.name, article: row.article }, productPricing?.available() ? productPricing.open : undefined);
          if (row.noteKey && noteEditor && model.id) {
            const noteBtn = node("button", undefined, "supplier-note-button");
            const noteImg = document.createElement("img");
            noteImg.className = "supplier-note-icon";
            noteImg.src = "/product-note.png";
            noteImg.alt = "";
            noteBtn.type = "button";
            noteBtn.append(noteImg);
            const syncNote = () => {
              const lbl = row.note ? "Заметка" : "Добавить заметку";
              noteBtn.title = row.note?.text ? `${lbl}: ${row.note.text}` : lbl;
              noteBtn.setAttribute("aria-label", `${lbl}: ${row.name}`);
              noteBtn.dataset.hasNote = String(Boolean(row.note));
            };
            syncNote();
            noteBtn.onclick = (e) => {
              e.stopPropagation();
              stockPopover.close();
              noteEditor.open(model.id, row, () => { syncNote(); renderRows(); }, cardUrl);
            };
            actions.append(noteBtn);
          }
          if (model.editable && cardUrl) {
            const cardBtn = productCardButton(
              { id: row.productId, name: row.name || "Товар", article: row.article },
              cardUrl,
              () => { stockPopover.close(); return null; },
            );
            cardBtn.className = "dg-ed-open-card";
            cardBtn.textContent = "";
            cardBtn.title = "Открыть карточку товара";
            cardBtn.setAttribute("aria-label", row.name || "Открыть карточку товара");
            cardBtn.append(svgIcon(ICONS.externalLink, "dg-icon"));
            cardBtn.addEventListener("click", (e) => e.stopPropagation());
            actions.append(cardBtn);
          }
          nameWrap.append(actions);
        }
        nameTd.append(nameWrap);
        if (row.note?.text) {
          nameTd.append(node("div", row.note.text, "supplier-note-preview"));
        }

        // 2. Артикул (click-to-copy)
        const artTd = node("td", undefined, "dg-ed-art");
        artTd.dataset.edCol = "article";
        if (row.article) {
          const artBtn = node("button", row.article, "dg-copy-article");
          artBtn.type = "button";
          artBtn.title = "Нажмите, чтобы скопировать артикул";
          artBtn.onclick = (e) => {
            e.stopPropagation();
            void copyText(row.article);
            artBtn.classList.add("is-copied");
            setTimeout(() => artBtn.classList.remove("is-copied"), 900);
          };
          artTd.append(artBtn);
        }

        // 3. Кол-во
        const qtyTd = node("td", qtyFmt.format(row.quantity), "dg-align-right dg-ed-editable");
        qtyTd.dataset.edCol = "qty";

        tr.append(nameTd, artTd, qtyTd);

        // 4. Цена (hidden for Market)
        if (!model.market) {
          const priceMissing = !row.cancelled && (!row.price || row.price <= 0);
          const priceTd = node("td", row.price > 0 ? money.format(row.price) : "", `dg-align-right dg-ed-editable${priceMissing ? " dg-cell-required" : ""}`);
          priceTd.dataset.edCol = "price";
          if (priceMissing) priceTd.title = "Обязательное поле для проведения заказа";
          tr.append(priceTd);
        }

        // 5. Остаток (О | З with replacement details popover)
        const stockTd = node("td", undefined, "dg-align-center");
        stockTd.dataset.edCol = "stock";
        stockTd.append(stockQuantity(
          { id: row.productId, name: row.name, article: row.article, stockDetails: row.stockDetails },
          row.stock,
          stockPopover,
          undefined,
          { mobileTags: false },
        ));
        tr.append(stockTd);

        // 6-8. В-т, Поступление, Сумма (hidden for Market)
        if (!model.market) {
          const retTd = node("td", row.cancelled ? "—" : String(row.returnDays ?? 0), `dg-align-right${model.fixedReturnDays > 0 ? "" : " dg-ed-editable"}`);
          retTd.dataset.edCol = "returnDays";
          if (model.fixedReturnDays > 0) retTd.title = `Фиксированный срок возврата поставщика: ${model.fixedReturnDays} дн.`;

          const dateTd = node("td", row.cancelled ? "—" : (row.expectedDate ? formatShortDate(row.expectedDate) : "—"), "dg-ed-editable");
          dateTd.dataset.edCol = "expectedDate";

          const sumTd = node("td", row.sum > 0 ? money.format(row.sum) : "", "dg-ed-sum dg-align-right dg-ed-editable");
          sumTd.dataset.edCol = "sum";
          tr.append(retTd, dateTd, sumTd);
        }

        // Optional VAT columns (ONLY shown when VAT is enabled!)
        if (showVat) {
          const vrTd = node("td", row.cancelled ? "—" : (row.vatRateName || "Без НДС"), "dg-ed-editable");
          vrTd.dataset.edCol = "vatRate";
          const vSumTd = node("td", row.tax > 0 ? money.format(row.tax) : "", "dg-align-right");
          const totTd = node("td", row.total > 0 ? money.format(row.total) : "", "dg-align-right");
          tr.append(vrTd, vSumTd, totTd);
        }

        // Состояние поступления строки
        const recTd = node("td");
        const recText = row.cancelled ? "Отменён" : (row.receipt || "Не пришёл");
        const recCls = row.cancelled ? "is-cancelled"
          : recText === "Пришёл" ? "is-received"
            : recText.startsWith("Пришло ") ? "is-partial" : "is-waiting";
        recTd.append(node("span", recText, `dg-so-receipt-pill ${recCls}`));

        // Отмена (checkbox — toggles immediately without asking for reason!)
        const cancelTd = node("td", undefined, "dg-align-center");
        const cancelChk = document.createElement("input");
        cancelChk.type = "checkbox";
        cancelChk.className = "dg-so-cancel-check";
        cancelChk.checked = Boolean(row.cancelled);
        cancelChk.disabled = !model.editable;
        cancelChk.setAttribute("aria-label", `Отменить товар: ${row.name}`);
        cancelChk.title = row.cancelled ? "Снять отмену позиции" : "Отменить позицию (перенести в Отменённые запасы)";
        cancelChk.onchange = () => {
          row.cancelled = cancelChk.checked;
          row.receipt = row.cancelled ? "Отменён" : "Не пришёл";
          recalcRow(row);
          markDirty();
          renderRows();
        };
        cancelTd.append(cancelChk);

        tr.append(recTd, cancelTd);
        frag.append(tr);
      });
    }
    goodsTbody.replaceChildren(frag);
    updateTotalsFooter();
  }

  // --- 4. Embedded Export View (Excel + Clipboard for Supplier) ---
  const exportWrap = node("div", undefined, "dg-so-export-wrap");
  exportWrap.hidden = true;

  function renderExportTab() {
    const activeOrderObj = {
      number: model.number || "Новый",
      date: model.date,
      supplier: model.party,
      currency: model.currency,
      products: model.rows.filter((r) => !r.cancelled).map((r) => ({
        name: r.name,
        article: r.article,
        quantity: r.quantity,
        price: model.market ? null : (r.price > 0 ? r.price : null),
        amount: model.market ? null : (r.sum > 0 ? r.sum : null),
        receipt: r.receipt,
      })),
    };
    const data = prepareSupplierExportData(activeOrderObj, {
      includePrices: exportIncludePrices,
      onlyUnreceived: exportOnlyUnreceived,
      excludedIndices: exportExcludedIndices,
    });

    const bar = node("div", undefined, "dg-modal-toolbar");
    bar.style.borderRadius = "8px 8px 0 0";
    bar.style.border = "1px solid var(--dg-rule)";

    if (data.hasPrices) {
      const pChk = document.createElement("input");
      pChk.type = "checkbox";
      pChk.checked = data.includePrices;
      pChk.onchange = () => { exportIncludePrices = pChk.checked; renderExportTab(); };
      const pLbl = node("label", undefined, "dg-toolbar__left");
      pLbl.append(pChk, node("span", "С ценами"));
      bar.append(pLbl);
    }
    if (data.hasMixedReceipt) {
      const uChk = document.createElement("input");
      uChk.type = "checkbox";
      uChk.checked = data.onlyUnreceived;
      uChk.onchange = () => { exportOnlyUnreceived = uChk.checked; renderExportTab(); };
      const uLbl = node("label", undefined, "dg-toolbar__left");
      uLbl.append(uChk, node("span", "Только не пришедшие"));
      bar.append(uLbl);
    }

    const selBtn = node("button", exportSelecting ? "Готово" : "Выбрать позиции", "dg-btn dg-btn--ghost");
    selBtn.type = "button";
    selBtn.onclick = () => { exportSelecting = !exportSelecting; renderExportTab(); };

    const copyBtn = node("button", "Скопировать таблицу", "dg-btn dg-btn--outline");
    copyBtn.type = "button";
    copyBtn.disabled = !data.rows.length;
    copyBtn.onclick = async () => {
      const { tsv, html } = buildSupplierOrderClipboard(activeOrderObj, data);
      try {
        if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
          await navigator.clipboard.write([new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([tsv], { type: "text/plain" }),
          })]);
        } else {
          await copyText(tsv);
        }
        setFeedback("Таблица скопирована в буфер обмена.", "success");
      } catch {
        setFeedback("Не удалось скопировать таблицу.", "error");
      }
    };

    const xlsxBtn = node("button", "Скачать Excel (.xlsx)", "dg-btn dg-btn--primary");
    xlsxBtn.type = "button";
    xlsxBtn.disabled = !data.rows.length;
    xlsxBtn.onclick = () => triggerXlsxDownload(activeOrderObj, data);

    bar.append(selBtn, copyBtn, xlsxBtn);

    const cols = [
      ...(exportSelecting ? [{ key: "chk", label: "✓", width: 36, align: "center", resizable: false }] : []),
      { key: "idx", label: "№", width: 42, align: "right", resizable: false },
      { key: "name", label: "Наименование" },
      { key: "art", label: "Артикул", width: 130 },
      { key: "qty", label: "Кол-во", width: 84, align: "right" },
      ...(data.includePrices ? [
        { key: "price", label: "Цена", width: 100, align: "right" },
        { key: "sum", label: "Сумма", width: 112, align: "right" },
      ] : []),
    ];
    const { tableEl, tbody } = createDataGridTable("supplier-order-export", cols);
    const shown = exportSelecting ? data.candidateRows : data.rows;
    let visIdx = 0;
    for (const item of shown) {
      const tr = node("tr", undefined, item.selected ? "" : "dg-ed-row is-cancelled");
      if (exportSelecting) {
        const cTd = node("td", undefined, "dg-align-center");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = item.selected;
        box.onchange = () => {
          if (box.checked) exportExcludedIndices.delete(item.sourceIndex);
          else exportExcludedIndices.add(item.sourceIndex);
          renderExportTab();
        };
        cTd.append(box);
        tr.append(cTd);
      }
      if (item.selected) visIdx += 1;
      tr.append(
        node("td", item.selected ? String(visIdx) : "—", "dg-align-right"),
        node("td", item.name),
        node("td", item.article || "—"),
        node("td", formatExportQuantity(item.quantity), "dg-align-right"),
      );
      if (data.includePrices) {
        tr.append(
          node("td", formatExportMoney(item.price, data.currency), "dg-align-right"),
          node("td", formatExportMoney(item.amount, data.currency), "dg-align-right"),
        );
      }
      tbody.append(tr);
    }
    const frame = node("div", undefined, "dg-scroll");
    frame.style.border = "1px solid var(--dg-rule)";
    frame.style.borderTop = "0";
    frame.append(tableEl);
    exportWrap.replaceChildren(bar, frame);
  }

  const setMode = (next) => {
    tabMode = next === "export" ? "export" : "work";
    modeWorkBtn.classList.toggle("is-active", tabMode === "work");
    modeExportBtn.classList.toggle("is-active", tabMode === "export");
    headerCard.hidden = tabMode === "export";
    workBody.hidden = tabMode === "export";
    exportWrap.hidden = tabMode !== "export";
    if (tabMode === "export") renderExportTab();
  };
  modeWorkBtn.onclick = () => setMode("work");
  modeExportBtn.onclick = () => setMode("export");

  // --- 5. Document Footer (Основание + Active/Cancelled count + VAT + Total) ---
  const docFooter = node("footer", undefined, "dg-footer");
  const footLeft = node("div", undefined, "dg-footer__left");
  const footRight = node("div", undefined, "dg-footer__right");
  const rowsCountEl = node("span", "", "dg-footer__count");
  const baseDocEl = node("span");
  footLeft.append(rowsCountEl, baseDocEl);

  const vatSumEl = node("span", "", "dg-footer__sum-label");
  const totalSumEl = node("strong", "0,00 ₽", "dg-footer__sum-value");
  footRight.append(vatSumEl, node("span", "Всего:", "dg-footer__sum-label"), totalSumEl);
  docFooter.append(footLeft, footRight);

  function updateTotalsFooter() {
    const activeRows = model.rows.filter((r) => !r.cancelled);
    const cancelledCount = model.rows.length - activeRows.length;
    rowsCountEl.textContent = cancelledCount > 0
      ? `Позиций: ${activeRows.length} (отменено: ${cancelledCount})`
      : `Позиций: ${activeRows.length}`;

    if (model.baseDocTitle) {
      baseDocEl.replaceChildren(node("span", `Основание: ${model.baseDocTitle}`, "dg-footer__hint"));
    } else {
      baseDocEl.replaceChildren();
    }

    let totMinor = 0;
    let vatMinor = 0;
    for (const r of activeRows) {
      totMinor += Math.round((Number(r.total) || 0) * 100);
      vatMinor += Math.round((Number(r.tax) || 0) * 100);
    }
    if (model.vat && !model.market) {
      vatSumEl.hidden = false;
      vatSumEl.textContent = `НДС: ${money.format(vatMinor / 100)} ₽ ·`;
    } else {
      vatSumEl.hidden = true;
    }
    totalSumEl.textContent = model.market ? "Без цены" : `${money.format(totMinor / 100)} ₽`;
    goodsTabCtrl.setLabel(`Товары (${activeRows.length})`);
    goodsTabCtrl.setSum(model.market ? "" : `${money.format(totMinor / 100)} ₽`);
  }

  attachPcTableEmptyContextMenu(editorScroll, {
    ctxCtrl: rowCtx,
    getItems: () => (model.editable ? [{
      label: "Добавить товар",
      icon: ICONS.plus,
      run: () => addEmptyBtn.click(),
    }] : []),
  });
  workBody.append(sectionTabs.el, panelToolbar, editorScroll);
  const lockBannerHost = node("div", undefined, "dg-doc-lock-host");
  const renderPresenceBanner = () => {
    const others = lockSession?.getOthers?.() ?? [];
    const hasOthers = others.length > 0;
    applyDocumentLockState(form, hasOthers);
    lockBannerHost.replaceChildren();
    lockBannerHost.hidden = !hasOthers;
    if (!hasOthers) return;
    lockBannerHost.append(createDocumentLockBanner({
      others,
      documentLabel: "Заказ поставщику",
      onRetry: async () => {
        await lockSession?.retry();
        renderPresenceBanner();
      },
    }));
  };
  lockSession?.setCallbacks?.({
    getEditing: () => tabDirty,
    onOthersChanged: () => renderPresenceBanner(),
  });
  renderPresenceBanner();
  form.append(toolbar, lockBannerHost, feedback, headerCard, workBody, exportWrap, docFooter, rowCtx.el);

  // --- 6. Save / Post to 1C ---
  async function saveOrder({ post = false, closeAfter = false } = {}) {
    if (saving || !model.editable) return;
    if (!model.partyId) {
      partyPicker.syncRequired();
      setFeedback("Выберите поставщика.", "error");
      partyPicker.input.focus();
      return;
    }
    const validRows = model.rows.filter((r) => r.productId && Number(r.quantity) > 0);
    if (!validRows.length) {
      setFeedback("Добавьте хотя бы один товар в заказ.", "error");
      return;
    }
    if (!model.market) {
      const badPrice = validRows.find((r) => !r.cancelled && (!r.price || r.price <= 0));
      if (badPrice) {
        setFeedback(`Укажите цену больше нуля для «${badPrice.name}».`, "error");
        renderRows();
        return;
      }
    }
    if (isWorkOrderLinked() && !model.performerId) {
      syncPerformerField();
      setFeedback(
        post
          ? "Выберите ответственного механика для заказ-наряда перед проведением."
          : "Выберите ответственного механика для заказ-наряда перед сохранением.",
        "error",
      );
      performerCombo.input.focus();
      return;
    }
    saving = true;
    syncActionButtons();
    const creatingNewWorkOrder = Boolean(model.newWorkOrder && !model.customerOrderId);
    const postingOverlay = showDocPostingOverlay(form, {
      title: post ? "Проведение заказа поставщику" : "Запись заказа поставщику",
      subtitle: creatingNewWorkOrder
        ? (post ? "Создание заказ-наряда и проведение в 1С…" : "Создание заказ-наряда и запись в 1С…")
        : (post ? "Проведение документа в 1С…" : "Сохранение документа в 1С…"),
    });
    setFeedback(
      creatingNewWorkOrder
        ? (post ? "Создаём новый заказ-наряд и проводим заказ поставщику в 1С…" : "Создаём новый заказ-наряд и записываем заказ поставщику в 1С…")
        : (post ? "Проводим заказ поставщику в 1С…" : "Записываем заказ поставщику в 1С…"),
      "loading",
    );
    try {
      const res = await fetch(`${ENDPOINT}/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: model.id,
          version: model.version,
          date: model.date || localDate(),
          stateId: model.stateId,
          partyId: model.partyId,
          contractId: model.contractId,
          customerOrderId: model.customerOrderId,
          ...(creatingNewWorkOrder ? { newWorkOrder: model.newWorkOrder } : {}),
          ...(model.performerId && isWorkOrderLinked() ? { performerId: model.performerId } : {}),
          organizationId: model.organizationId,
          warehouseId: model.warehouseId,
          incomingNumber: model.incomingNumber,
          incomingDate: model.incomingDate,
          comment: model.comment,
          vat: model.vat,
          vatIncluded: model.vatIncluded,
          post,
          rows: validRows.map((r) => ({
            lineNumber: r.line > 0 ? r.line : 0,
            productId: r.productId,
            quantity: Number(r.quantity),
            price: model.market ? null : Number(r.price),
            vatRateId: r.vatRateId || "",
            returnDays: Number(r.returnDays) || 0,
            expectedDate: r.expectedDate || null,
            cancelled: Boolean(r.cancelled),
          })),
        }),
        signal: AbortSignal.timeout(65000),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось сохранить заказ поставщику.");
      }
      if (payload.order) {
        const o = payload.order;
        model.id = o.id;
        model.version = o.version || "";
        model.number = o.number || model.number;
        model.date = o.date || model.date;
        model.posted = Boolean(o.posted);
        model.deletionMark = Boolean(o.deletionMark);
        model.state = o.state || model.state;
        model.stateId = o.stateId || model.stateId;
        model.customerOrderId = o.customerOrderId || "";
        model.customerOrder = o.buyer || "";
        model.customerOrderKind = o.customerOrderKind || "";
        model.performerId = o.performerId || model.performerId || "";
        model.performerName = o.performerName || model.performerName || "";
        model.customerOrderResponsibleId = o.customerOrderResponsibleId || "";
        model.customerOrderResponsibleName = o.customerOrderResponsibleName || "";
        model.newWorkOrder = null;
        buyerPicker.input.value = model.customerOrder;
        performerCombo.setValue(model.performerId, model.performerName);
        syncBuyerLink();
        model.rows = Array.isArray(o.products) ? o.products.map(normalizeRow) : model.rows;
        syncProofs();
      } else {
        model.id = payload.orderId || model.id;
        model.posted = Boolean(payload.posted);
      }
      tabDirty = false;
      syncStatusPill();
      renderRows();
      onMetaChanged?.();
      const warningText = typeof payload.warning === "string" ? payload.warning.trim() : "";
      onSaved?.(payload.order || null, { wasNew: isNew, warning: warningText });
      window.dispatchEvent(new CustomEvent("aggregator-supplier-orders-changed", {
        detail: {
          source: "supplier-order-editor",
          orderId: model.id,
          posted: Boolean(model.posted),
        },
      }));
      if ((model.posted || creatingNewWorkOrder) && model.customerOrderId) {
        document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", {
          detail: { documentId: model.customerOrderId, source: "supplier-order-editor" },
        }));
        document.dispatchEvent(new Event("orders-updated"));
      }
      if (warningText) {
        setFeedback(warningText, "error");
        return;
      }
      if (closeAfter) {
        await onCloseTab?.(true);
        return;
      }
      setFeedback(
        creatingNewWorkOrder
          ? (post ? "Создан новый заказ-наряд, заказ поставщику проведён." : "Создан новый заказ-наряд, заказ поставщику записан.")
          : (post ? "Заказ поставщику проведён." : "Заказ поставщику записан."),
        "success",
      );
    } catch (error) {
      setFeedback(error?.message || "Не удалось сохранить заказ поставщику.", "error");
    } finally {
      postingOverlay?.close();
      saving = false;
      syncActionButtons();
    }
  }

  postCloseBtn.onclick = () => void saveOrder({ post: true, closeAfter: true });
  saveOnlyBtn.onclick = () => void saveOrder({ post: false, closeAfter: false });
  postOnlyBtn.onclick = () => void saveOrder({ post: true, closeAfter: false });

  addEmptyBtn.onclick = () => {
    const r = addProductRow(null);
    requestAnimationFrame(() => {
      const idx = model.rows.indexOf(r);
      const td = goodsTbody?.querySelector(`tr[data-row-idx="${idx}"] td[data-ed-col="name"]`);
      if (td) openInlineProductEdit(td, r);
    });
  };
  quickCreateBtn.onclick = () => {
    openCreateNomenclatureDialog({
      initialQuery: quickPicker.input.value.trim(),
      apiBase: ENDPOINT,
      trigger: quickCreateBtn,
      onCreated: (created) => addProductRow(created),
      onOpenExisting: (existing) => addProductRow(existing),
    });
  };
  copySelBtn.onclick = copySelectedRows;
  pasteBtn.onclick = pasteFromClipboard;
  moveUpBtn.onclick = () => moveSelectedRow(-1);
  moveDownBtn.onclick = () => moveSelectedRow(1);
  delRowBtn.onclick = deleteSelectedRows;

  // Barcode scan handler (background HID + camera)
  async function handleBarcodeScan(code) {
    if (!model.editable || !code) return;
    setFeedback(`Поиск штрихкода ${code}…`, "loading");
    try {
      const { items } = await docsApi({
        operation: "lookup",
        field: "productId",
        partyId: "",
        query: code,
        date: model.date || localDate(),
        barcode: true,
      });
      if (!items?.length) {
        playScanErrorSound();
        setFeedback(`Товар по штрихкоду «${code}» не найден.`, "error");
        return;
      }
      const picked = items[0];
      const existing = model.rows.find((r) => !r.cancelled && r.productId === picked.id);
      if (existing) {
        existing.quantity += 1;
        recalcRow(existing);
        markDirty();
        renderRows();
      } else {
        addProductRow(picked);
      }
      setFeedback(`Добавлен по штрихкоду: ${picked.name}`, "success");
    } catch (error) {
      playScanErrorSound();
      setFeedback(error?.message || "Ошибка поиска штрихкода.", "error");
    }
  }

  // Global document listeners tied to this tab
  const onClipChange = () => syncClipboardBtn();
  const onDocPointer = (e) => {
    if (!baseMenu.hidden && !baseWrap.contains(e.target)) baseMenu.hidden = true;
    if (!vatDropdown.menu.hidden && !vatDropdown.el.contains(e.target)) vatDropdown.close();
    if (rowCtx.isOpen() && !rowCtx.el.contains(e.target)) rowCtx.close();
  };
  const onDocKey = (e) => {
    if (!form.isConnected) return;
    const tag = e.target?.tagName;
    if (e.key === "Escape") {
      if (rowCtx.isOpen()) { e.preventDefault(); rowCtx.close(); return; }
      if (!baseMenu.hidden) { e.preventDefault(); baseMenu.hidden = true; return; }
      if (!vatDropdown.menu.hidden) { e.preventDefault(); vatDropdown.close(); return; }
    }
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "F9") { e.preventDefault(); copySelectedRows(); }
    else if (e.key === "Delete") { e.preventDefault(); deleteSelectedRows(); }
    else if (e.key === "F2") {
      const targetRow = hoveredRowRef || selectedRowRef || (model.rows.length === 1 ? model.rows[0] : null);
      if (targetRow?.productId && canQuickEditNomenclature()) {
        e.preventDefault();
        renameRowProduct(targetRow);
      }
    }
  };
  const onWarningsChanged = () => { if (form.isConnected) renderRows(); };

  window.addEventListener("aggregator-clipboard-changed", onClipChange);
  document.addEventListener("pointerdown", onDocPointer);
  document.addEventListener("keydown", onDocKey);
  document.addEventListener("aggregator-product-warnings-changed", onWarningsChanged);

  const mountedAt = Date.now();
  let reloading = false;
  buildGoodsTableStructure();
  renderRows();
  syncActionButtons();

  return {
    key: tabKey,
    form,
    getId: () => model.id,
    isDirty: () => tabDirty,
    reloadFromServer() {
      if (!model.id || tabDirty || saving || reloading || Date.now() - mountedAt < 350) return;
      reloading = true;
      Promise.resolve(onReloadWithLock?.(model.id, lockSession)).finally(() => {
        reloading = false;
      });
    },
    getMeta() {
      return {
        key: tabKey,
        id: model.id,
        title: getTabTitle(),
        isDirty: tabDirty,
        posted: model.posted,
      };
    },
    activate() {
      syncClipboardBtn();
      if (!selectAllShortcut) {
        selectAllShortcut = attachPcSelectAllShortcut({
          isActive: () => form.isConnected && !form.hidden && !form.closest("[hidden]") && tabMode === "work",
          onSelectAll: () => {
            if (!model.rows.length) return false;
            selectedRows.clear();
            for (const r of model.rows) selectedRows.add(r);
            selectedRowRef = model.rows[model.rows.length - 1];
            syncRowSelVisuals();
            return true;
          },
        });
      }
      if (!scanner && model.editable) {
        scanner = createHidBarcodeScanner({
          isActive: () => form.isConnected && tabMode === "work" && model.editable,
          searchInput: () => quickPicker.input,
          isScannableInput: (el) => form.contains(el) && (el === quickPicker.input || el.classList?.contains("dg-cell-input")),
          canScanWhenDialogOpen: () => false,
          onCancelInput: (el, prevVal) => {
            el.value = prevVal;
            if (el === quickPicker.input) {
              const choices = quickPicker.wrap.querySelector(".doc-choices");
              if (choices) choices.hidden = true;
              return;
            }
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.blur();
          },
          onScan: (code) => void handleBarcodeScan(code),
        });
      }
    },
    deactivate() {
      selectAllShortcut?.destroy?.();
      selectAllShortcut = null;
      scanner?.destroy?.();
      scanner = null;
      stockPopover.close();
      rowCtx.close();
      baseMenu.hidden = true;
      vatDropdown.close();
    },
    destroy({ keepLock = false } = {}) {
      this.deactivate();
      performerCombo.destroy();
      cancelBarcodeScanner?.();
      if (!keepLock) lockSession?.release();
      window.removeEventListener("aggregator-clipboard-changed", onClipChange);
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onDocKey);
      document.removeEventListener("aggregator-product-warnings-changed", onWarningsChanged);
    },
  };
}
