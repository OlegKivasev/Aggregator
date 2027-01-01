import { createHidBarcodeScanner } from "./hid-barcode-scanner.js?v=hid-scan-3";
import { openBarcodeScanner, cancelBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-2";
import { catalogueUrl, openProductCard, productCardButton } from "./product-card.js?v=pcard-redesign-3";
import { productRowActions } from "./product-row-actions.js";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { createBatterySerialsBanner } from "./battery-serials-banner.js?v=bat-2";
import {
  attachRepairOrderColumnResizers,
  loadRepairOrderColumnWidths,
  saveRepairOrderColumnWidths,
  loadRepairOrderColumnStretch,
  saveRepairOrderColumnStretch,
} from "./repair-order-column-widths.js?v=ro-col-8";
import {
  money, qtyFmt, pctFmt, amount,
  readSharedClipboard, writeSharedClipboard,
  localDate, localDay, monthStartDay, formatShortDate, formatLedgerDate,
  node, svgIcon, BOX_ICON_PATHS, DOC_ICON_PATHS, WRENCH_ICON_PATHS, ICONS,
  postedStatusIcon, playScanErrorSound, copyText, dgConfirmDialog,
  createContextMenu, createListNavCluster, createDataGridTable, openColumnOrderDialog, getCachedGlobalFormLayout, saveGlobalFormLayout, isPcDesktopWorkspace,
  attachManualTableColumnResizers,
  compareGridValues, createVatModeDropdown,
  createRefreshIconButton, createMoreMenuButton, createMoreMenuDeletionItem, createFormCloseButton, createToolbarSearch, createCollapsibleFilterRail,
  loadAllowedEmployees,
  createTableActionButton, createClipboardButtons, createTableToolbar, createTableSectionTabs,
  acquireDocumentLock, createDocumentLockBanner, applyDocumentLockState,
  positionFloatingDropdown, createPickerCreateProductAction,
  createStockReplacementsPopover, createStockReplacementTrigger,
  attachPcListKeyboardNav,
  attachPcSelectAllShortcut,
  attachPcCellEditTrigger,
  triggerPcCellEdit,
  stepPcRowCellEditor,
  applyPcRowSelectionClick,
  attachPcRowSelectionGuard,
  attachPcTableEmptyContextMenu,
  formatShortFio,
  formatRuPhone,
  attachRuPhoneMask,
  showDocLoadingOverlay,
  showDocPostingOverlay,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-34";

const PREVIEWABLE_FILE_EXTS = new Set(["pdf", "png", "jpg", "jpeg", "gif", "webp", "bmp", "txt"]);
const FILE_DATE_FMT = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function formatReceiptFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n < 1024) return `${Math.round(n)} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} КБ`;
  return `${(n / (1024 * 1024)).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} МБ`;
}

function formatReceiptFileDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return FILE_DATE_FMT.format(d).replace(",", "");
}

function receiptFileBadgeKind(ext) {
  const e = String(ext || "").trim().toLowerCase().replace(/^\.+/, "");
  if (e === "pdf") return { label: "PDF", cls: "is-pdf" };
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp"].includes(e)) return { label: e.toUpperCase(), cls: "is-img" };
  if (["xls", "xlsx", "ods", "csv"].includes(e)) return { label: e.toUpperCase(), cls: "is-sheet" };
  if (["doc", "docx", "rtf", "odt", "txt"].includes(e)) return { label: e.toUpperCase(), cls: "is-doc" };
  if (["zip", "rar", "7z"].includes(e)) return { label: e.toUpperCase(), cls: "is-arc" };
  if (["xml", "sig", "p7s"].includes(e)) return { label: e.toUpperCase(), cls: "is-xml" };
  return { label: e ? e.slice(0, 5).toUpperCase() : "ФАЙЛ", cls: "is-other" };
}

function button(label, action, primary = false) {
  const el = node("button", label, primary ? "btn btn-primary" : "btn btn-light");
  el.type = "button";
  el.onclick = action;
  return el;
}
function field(label, control) {
  const isPicker = Boolean(control?.classList?.contains("doc-picker") || control?.querySelector?.(".doc-choices"));
  const wrap = node(isPicker ? "div" : "label", undefined, "doc-field");
  wrap.append(node("span", label), control);
  return wrap;
}
function input(type, value, onInput, required = false) {
  const el = node("input");
  el.type = type;
  el.value = value ?? "";
  el.required = required;
  el.oninput = () => onInput(el.value);
  return el;
}
async function api(purchasing, body, signal) {
  const signals = [AbortSignal.timeout(65000)];
  if (signal) signals.push(signal);
  const res = await fetch(purchasing ? "/api/purchasing/documents" : "/api/repairs/documents", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.any(signals),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || "Не удалось получить ответ 1С.");
  return data;
}
function popup(title) {
  const dialog = node("dialog", undefined, "doc-popup");
  const body = node("form", undefined, "business-document");
  const heading = node("header", undefined, "doc-bar");
  heading.append(node("h3", title), button("Закрыть", () => dialog.close()));
  const message = node("p", "", "doc-feedback");
  message.setAttribute("role", "status");
  dialog.oncancel = event => { if (body.inert) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  dialog.append(body);
  body.append(heading, message);
  document.body.append(dialog);
  return { dialog, body, message };
}

export function stateButton(documentId, workOrder, archive, onSuccess, isBusy = () => false) {
  return button("Изменить статус", async () => {
    if (isBusy()) {
      await dgConfirmDialog({
        title: "Есть несохранённые правки",
        text: "Сначала сохраните или отмените правки заказа.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
      return;
    }
    const { dialog, body, message } = popup("Состояние заказа");
    const scope = { documentId, workOrder, archive };
    message.textContent = "Получаем доступные состояния из 1С…";
    dialog.showModal();
    try {
      const { items, version } = await api(false, { operation: "states", ...scope });
      if (!dialog.open) return;
      const select = node("select");
      select.append(new Option("Выберите состояние", ""), ...items.map(x => new Option(x.name, x.id, x.current, x.current)));
      select.required = true;
      const apply = button("Применить", null, true);
      apply.type = "submit";
      message.textContent = "";
      body.append(field("Состояние", select), apply);
      body.onsubmit = async event => {
        event.preventDefault();
        if (body.inert || items.some(x => x.current && x.id === select.value)) return;
        body.inert = true;
        message.textContent = "Сохраняем в 1С…";
        try {
          const selected = items.find(x => x.id === select.value);
          const result = await api(false, {
            operation: "setState",
            ...scope,
            stateId: select.value,
            stateName: selected?.name || undefined,
            version,
          });
          dialog.close();
          onSuccess(result);
          document.dispatchEvent(new Event("orders-updated"));
        } catch (error) { message.textContent = error.message; body.inert = false; }
      };
    } catch (error) { message.textContent = error.message; }
  });
}

// Справочник читается при обращении к полю. Текст сам по себе не является ссылкой 1С.
function picker({ purchasing, model, key, lookupField = key, required = false, onSelect, placeholder, barcode = false, onPicked, onCreateCustomer }) {
  const wrap = node("div", undefined, "doc-picker");
  const list = node("div", undefined, "doc-choices");
  const name = key.slice(0, -2);
  const isCatalogPicker = lookupField === "productId" || lookupField === "serviceId";
  const isProductLookup = lookupField === "productId";
  let timer, pending;
  let outsideClickBound = false;
  const onOutsidePointerDown = (event) => {
    if (!wrap.isConnected || !wrap.contains(event.target)) {
      closeList();
    }
  };
  function closeList() {
    clearTimeout(timer);
    pending?.abort();
    list.hidden = true;
    if (outsideClickBound) {
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
      outsideClickBound = false;
    }
  }
  function openList() {
    list.hidden = false;
    if (!outsideClickBound) {
      document.addEventListener("pointerdown", onOutsidePointerDown, true);
      outsideClickBound = true;
    }
  }
  const syncRequired = () => {
    if (required && !onSelect) wrap.classList.toggle("dg-required-empty", !model[key]);
  };
  wrap._syncRequired = syncRequired;
  function choose(item) {
    closeList();
    el.value = onSelect ? "" : item.name;
    el.setCustomValidity("");
    if (onSelect) { onSelect(item); return; }
    model[key] = item.id;
    model[name] = item.name;
    syncRequired();
    onPicked?.(item, el);
    wrap.dispatchEvent(new Event("change", { bubbles: true }));
  }
  wrap._setItem = (item, { silent = false } = {}) => {
    closeList();
    if (!item || !item.id) {
      model[key] = "";
      model[name] = "";
      el.value = "";
      el.setCustomValidity("");
      syncRequired();
      if (!silent) wrap.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    model[key] = item.id;
    model[name] = item.name || "";
    el.value = item.name || "";
    el.setCustomValidity("");
    syncRequired();
    onPicked?.(item, el);
    if (!silent) wrap.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const search = async (scan = false) => {
    clearTimeout(timer);
    pending?.abort();
    if (!wrap.isConnected) return;
    openList();
    if (key === "contractId" && !model.partyId) {
      list.textContent = purchasing ? "Сначала выберите поставщика" : "Сначала выберите покупателя";
      return;
    }
    const controller = new AbortController();
    pending = controller;
    list.textContent = "Поиск…";
    if (isCatalogPicker) {
      positionFloatingDropdown(list, el, { minWidth: 380, maxWidth: 580, preferredMaxHeight: 320 });
    }
    try {
      const typedQuery = el.value.trim();
      const { items } = await api(purchasing, { operation: "lookup", field: lookupField, partyId: model.partyId || "",
        query: model[key] ? "" : typedQuery, date: model.date || localDate(), barcode: scan }, controller.signal);
      if (controller.signal.aborted || !wrap.isConnected) return;
      if (scan && items.length === 1) { choose(items[0]); return; }
      const ordered = isProductLookup
        ? [...items].sort((a, b) => {
          const aIn = typeof a?.stock === "number" && a.stock > 0 ? 0 : 1;
          const bIn = typeof b?.stock === "number" && b.stock > 0 ? 0 : 1;
          return aIn - bIn;
        })
        : items;
      const rendered = ordered.map(item => {
        if (isProductLookup && typeof item.stock === "number") {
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
        return button([item.name, item.article].filter(Boolean).join(" · "), () => choose(item));
      });
      if (!rendered.length) rendered.push(node("div", "Ничего не найдено", "dg-picker-empty"));
      if (isProductLookup) {
        const createAction = createPickerCreateProductAction({
          query: typedQuery,
          trigger: el,
          onBeforeOpen: () => { list.hidden = true; },
          onPick: (created) => choose(created),
        });
        if (createAction) rendered.push(createAction);
      }
      if (!purchasing && key === "partyId" && typeof onCreateCustomer === "function") {
        const createBtn = node("button", "+ Создать нового покупателя", "btn dg-picker-create-btn");
        createBtn.type = "button";
        createBtn.onclick = () => {
          list.hidden = true;
          onCreateCustomer({ query: el.value.trim(), choose });
        };
        rendered.push(createBtn);
      }
      list.replaceChildren(...rendered);
      if (isCatalogPicker) {
        positionFloatingDropdown(list, el, { minWidth: 380, maxWidth: 580, preferredMaxHeight: 320 });
      }
    } catch (error) { if (!controller.signal.aborted) list.textContent = error.message; }
  };
  const el = input("search", model[name] || "", value => {
    pending?.abort();
    clearTimeout(timer);
    if (!onSelect) {
      model[key] = model[name] = "";
      syncRequired();
      onPicked?.(null, el);
      el.setCustomValidity(value ? "Выберите значение из списка" : "");
      wrap.dispatchEvent(new Event("change", { bubbles: true }));
    }
    timer = setTimeout(search, 300);
  }, required);
  el.autocomplete = "off";
  el.maxLength = 100;
  el.placeholder = placeholder || "Найти в 1С";
  el.onfocus = () => { el.select(); void search(); };
  el.onkeydown = event => {
    if (event.key === "Escape" && !list.hidden) { event.preventDefault(); closeList(); }
    if (event.key === "Enter" || (barcode && event.key === "Tab" && el.value.trim())) {
      event.preventDefault();
      if (barcode && el.value.trim()) void search(true);
      else list.querySelector("button:not(.dg-picker-create-btn)")?.click();
    }
  };
  list.hidden = true;
  list.onmousedown = e => e.preventDefault();
  list.addEventListener("click", (e) => e.stopPropagation());
  wrap.onfocusout = event => {
    if (!wrap.contains(event.relatedTarget)) { closeList(); }
  };
  wrap.append(el, list);
  syncRequired();
  return wrap;
}

function headerFields(purchasing, model, { onCreateCustomer } = {}) {
  const wrap = purchasing ? node("div", undefined, "dg-doc-header-wrap") : null;
  const grid = node("div", undefined, purchasing ? "doc-grid dg-doc-header-grid" : "doc-grid");
  const date = input("datetime-local", model.date, v => {
    model.date = v.length === 16 ? v + ":00" : v;
    date.classList.toggle("dg-required-empty", !v);
  }, true);
  date.step = 1;
  date.classList.toggle("dg-required-empty", !date.value);
  const links = {};
  const pickerControls = {};
  const addTo = (target, key, label, required = true, opts = {}) => {
    const control = picker({ purchasing, model, key, required, ...opts });
    links[key] = control.querySelector("input");
    pickerControls[key] = control;
    target.append(field(label, control));
    return control;
  };
  const add = (key, label, required = true, opts = {}) => addTo(grid, key, label, required, opts);

  let extraFields = null;
  let extraToggleBtn = null;
  let extraSummary = null;
  const updateExtraSummary = () => {
    if (!extraSummary) return;
    const parts = [
      model.warehouse || "Склад не выбран",
      model.organization || "Организация не выбрана",
    ].filter(Boolean);
    extraSummary.textContent = parts.join(" · ");
    extraToggleBtn?.classList.toggle("dg-required-empty", !model.warehouseId || !model.organizationId);
  };

  if (purchasing) {
    let lastPickedPartyItem = null;
    add("partyId", "Поставщик", true, {
      onPicked: (item) => { lastPickedPartyItem = item; },
    });
    grid.append(field("Дата", date));
    add("contractId", "Договор");

    // Smart "Заказ" field: supports both Заказ поставщику and Заказ-наряд (by car license plate / customer / number)
    const orderDisplay = model.supplierOrder || model.customerOrder || "";
    const orderProxy = {
      orderId: model.supplierOrderId || model.customerOrderId || "",
      order: orderDisplay,
      get partyId() { return model.partyId || ""; },
      get date() { return model.date || localDate(); },
    };
    const orderPicker = picker({
      purchasing: true,
      model: {
        get partyId() { return model.partyId || ""; },
        get date() { return model.date || localDate(); },
        get supplierOrderId() { return orderProxy.orderId; },
        set supplierOrderId(v) { orderProxy.orderId = v; },
        get supplierOrder() { return orderProxy.order; },
        set supplierOrder(v) { orderProxy.order = v; },
      },
      key: "supplierOrderId",
      required: false,
      placeholder: "Номер машины, незавершённый З-Н или З-П",
      onPicked(item) {
        if (!item) {
          model.supplierOrderId = model.supplierOrder = "";
          model.customerOrderId = model.customerOrder = "";
          orderProxy.orderId = orderProxy.order = "";
          return;
        }
        if (item.orderKind === "customerOrder") {
          model.customerOrderId = item.id;
          model.customerOrder = item.name;
          model.supplierOrderId = model.supplierOrder = "";
        } else {
          model.supplierOrderId = item.id;
          model.supplierOrder = item.name;
          model.customerOrderId = model.customerOrder = "";
        }
      },
    });
    links.supplierOrderId = orderPicker.querySelector("input");
    links.supplierOrderId.value = orderDisplay;
    grid.append(field("Заказ", orderPicker));

    const incNumInput = input("text", model.incomingNumber, v => { model.incomingNumber = v; });
    incNumInput.placeholder = "Номер входящей накладной…";
    const incDateInput = input("date", model.incomingDate, v => { model.incomingDate = v; });
    grid.append(field("Входящий номер", incNumInput));
    grid.append(field("Дата входящего документа", incDateInput));

    // Collapsible secondary fields (Склад, Организация) — auto-filled & hidden by default
    const extraBar = node("div", undefined, "dg-doc-extra-bar");
    extraToggleBtn = node("button", "▸ Доп. реквизиты", "dg-doc-extra-toggle");
    extraToggleBtn.type = "button";
    extraToggleBtn.setAttribute("aria-expanded", "false");
    extraSummary = node("span", "", "dg-doc-extra-summary");
    extraBar.append(extraToggleBtn, extraSummary);

    extraFields = node("div", undefined, "doc-grid dg-doc-header-grid dg-doc-extra-fields");
    extraFields.hidden = true;
    addTo(extraFields, "warehouseId", "Склад", true, { onPicked: () => updateExtraSummary() });
    addTo(extraFields, "organizationId", "Организация", true, { onPicked: () => updateExtraSummary() });

    const setExtraOpen = (open) => {
      extraFields.hidden = !open;
      extraToggleBtn.setAttribute("aria-expanded", String(open));
      extraToggleBtn.textContent = open ? "▾ Доп. реквизиты" : "▸ Доп. реквизиты";
    };
    extraToggleBtn.onclick = () => setExtraOpen(extraFields.hidden);
    updateExtraSummary();

    wrap.append(grid, extraBar, extraFields);
    wrap._expandExtra = () => setExtraOpen(true);

    let party = model.partyId;
    let contractAbort = null;
    wrap.addEventListener("change", async () => {
      if (party === model.partyId) { updateExtraSummary(); return; }
      party = model.partyId;
      contractAbort?.abort();
      model.contractId = model.contract = links.contractId.value = "";
      links.contractId.setCustomValidity("");
      pickerControls.contractId?._syncRequired?.();
      if (model.supplierOrderId) {
        model.supplierOrderId = model.supplierOrder = "";
        if (!model.customerOrderId) {
          orderProxy.orderId = orderProxy.order = "";
          links.supplierOrderId.value = "";
          links.supplierOrderId.setCustomValidity("");
        }
      }
      if (!party) return;
      // 1) Instant 0-request auto-fill from supplier's default contract returned by 1C
      if (lastPickedPartyItem && lastPickedPartyItem.id === party && lastPickedPartyItem.contractId) {
        model.contractId = lastPickedPartyItem.contractId;
        model.contract = lastPickedPartyItem.contract || "Основной договор";
        links.contractId.value = model.contract;
        links.contractId.setCustomValidity("");
        pickerControls.contractId?._syncRequired?.();
        return;
      }
      // 2) Fallback: fetch contracts for selected supplier and pick "Основной договор" or single contract
      const ctrl = contractAbort = new AbortController();
      try {
        const { items } = await api(true, {
          operation: "lookup", field: "contractId", partyId: party, query: "", date: model.date || localDate(), barcode: false,
        }, ctrl.signal);
        if (ctrl.signal.aborted || model.partyId !== party || model.contractId) return;
        const primary = items.find(x => /^основной договор$/i.test((x.name || "").trim())) || (items.length === 1 ? items[0] : items[0]);
        if (primary) {
          model.contractId = primary.id;
          model.contract = primary.name;
          links.contractId.value = primary.name;
          links.contractId.setCustomValidity("");
          pickerControls.contractId?._syncRequired?.();
        }
      } catch { /* user can pick contract manually */ }
    });
    return wrap;
  }

  let lastPickedCustomerItem = null;
  grid.append(field("Дата", date));
  add("partyId", "Покупатель", true, {
    onPicked: (item) => { lastPickedCustomerItem = item; },
    onCreateCustomer,
  });
  add("contractId", "Договор");
  add("organizationId", "Организация");
  add("warehouseId", "Склад");
  add("responsibleId", "Ответственный");
  if (model.workOrder) {
    add("kindId", "Вид заказ-наряда", false);
    links.kindId.placeholder = "Основной";
    const mechPhoneSimple = input("tel", "", v => model.phone = v);
    mechPhoneSimple.placeholder = "8 (999) 123-45-67";
    attachRuPhoneMask(mechPhoneSimple);
    grid.append(field("Механик контрагента", input("text", "", v => model.mechanic = v)),
      field("Телефон механика", mechPhoneSimple));
  }
  let party = model.partyId;
  let contractAbort = null;
  const autoFillCustomerContract = async (partyId, prefetchedContracts = null) => {
    contractAbort?.abort();
    pickerControls.contractId?._setItem(null, { silent: true });
    if (!partyId) return;
    if (Array.isArray(prefetchedContracts) && prefetchedContracts.length) {
      const primary = prefetchedContracts.length === 1
        ? prefetchedContracts[0]
        : (prefetchedContracts.find((c) => c.isMain)
          || prefetchedContracts.find((c) => /^основной договор$/i.test((c.name || "").trim()))
          || prefetchedContracts[0]);
      if (primary?.id) {
        pickerControls.contractId?._setItem({ id: primary.id, name: primary.name || "Основной договор" }, { silent: true });
        return;
      }
    }
    if (lastPickedCustomerItem && lastPickedCustomerItem.id === partyId && lastPickedCustomerItem.contractId) {
      pickerControls.contractId?._setItem({
        id: lastPickedCustomerItem.contractId,
        name: lastPickedCustomerItem.contract || "Основной договор",
      }, { silent: true });
      return;
    }
    const ctrl = contractAbort = new AbortController();
    try {
      const { items } = await api(false, {
        operation: "lookup",
        field: "contractId",
        partyId,
        query: "",
        date: model.date || localDate(),
        barcode: false,
      }, ctrl.signal);
      if (ctrl.signal.aborted || model.partyId !== partyId || model.contractId) return;
      const primary = items.length === 1
        ? items[0]
        : (items.find((x) => x.isMain)
          || items.find((x) => /^основной договор$/i.test((x.name || "").trim()))
          || items[0]);
      if (primary?.id) {
        pickerControls.contractId?._setItem(primary, { silent: true });
      }
    } catch { /* user can pick contract manually */ }
  };
  grid.addEventListener("change", () => {
    if (party === model.partyId) return;
    party = model.partyId;
    if (links.supplierOrderId) {
      model.supplierOrderId = model.supplierOrder = links.supplierOrderId.value = "";
      links.supplierOrderId.setCustomValidity("");
    }
    void autoFillCustomerContract(party);
  });
  grid._applyDefaults = (defs) => {
    if (!defs) return;
    if (!model.organizationId && defs.organizationId) {
      pickerControls.organizationId?._setItem({ id: defs.organizationId, name: defs.organization || "" }, { silent: true });
    }
    if (!model.warehouseId && defs.warehouseId) {
      pickerControls.warehouseId?._setItem({ id: defs.warehouseId, name: defs.warehouse || "" }, { silent: true });
    }
  };
  grid._setParty = (customer, contracts = null) => {
    if (!customer?.id) return;
    lastPickedCustomerItem = { id: customer.id, name: customer.name };
    party = customer.id;
    pickerControls.partyId?._setItem({ id: customer.id, name: customer.name }, { silent: true });
    void autoFillCustomerContract(customer.id, contracts);
  };
  grid._focusParty = () => links.partyId?.focus();
  return grid;
}

let cachedOrderDefaults = null;
let orderDefaultsPending = null;
let draftOrderSeq = 0;

async function loadOrderDefaults(date) {
  if (cachedOrderDefaults) return cachedOrderDefaults;
  if (orderDefaultsPending) return orderDefaultsPending;
  const d = date || localDate();
  orderDefaultsPending = Promise.allSettled([
    api(false, { operation: "lookup", field: "organizationId", partyId: "", query: "", date: d, barcode: false }),
    api(false, { operation: "lookup", field: "warehouseId", partyId: "", query: "", date: d, barcode: false }),
  ]).then(([orgRes, whRes]) => {
    const orgItems = orgRes.status === "fulfilled" && Array.isArray(orgRes.value?.items) ? orgRes.value.items : [];
    const whItems = whRes.status === "fulfilled" && Array.isArray(whRes.value?.items) ? whRes.value.items : [];
    const org = orgItems.find((x) => /ип\s+кивас[её]в/i.test((x.name || "").trim())) || orgItems[0] || null;
    const wh = whItems.find((x) => /основн/i.test((x.name || "").trim())) || whItems[0] || null;
    const resolved = {
      organizationId: org?.id || "",
      organization: org?.name || "",
      warehouseId: wh?.id || "",
      warehouse: wh?.name || "",
    };
    if (resolved.organizationId || resolved.warehouseId) cachedOrderDefaults = resolved;
    return resolved;
  }).finally(() => {
    orderDefaultsPending = null;
  });
  return orderDefaultsPending;
}

export function createOrder(workOrder, onCreated, { productPricing = null } = {}) {
  const model = {
    date: localDate(),
    workOrder,
    mechanic: "",
    phone: "",
    kindId: "",
    organizationId: cachedOrderDefaults?.organizationId || "",
    organization: cachedOrderDefaults?.organization || "",
    warehouseId: cachedOrderDefaults?.warehouseId || "",
    warehouse: cachedOrderDefaults?.warehouse || "",
  };
  const titleText = workOrder ? "Новый заказ-наряд" : "Новый заказ покупателя";
  const draftBridge = window.__aggregatorOrderDraftBridge;
  const isDesktop = document.documentElement.classList.contains("desktop-workspace") && Boolean(draftBridge);

  if (isDesktop) {
    const draftKey = `draft-${workOrder ? "wo" : "co"}-${++draftOrderSeq}`;
    model.goods = [];
    model.works = [];
    model.mileage = "";
    model.comment = "";
    model.cashPayment = false;

    const form = node("form", undefined, "dg-shell dg-doc-form doc-form business-document dg-new-order-tab");
    const commands = node("header", undefined, "dg-toolbar dg-doc-toolbar");
    const cmdLeft = node("div", undefined, "dg-toolbar__left");
    const cmdRight = node("div", undefined, "dg-toolbar__right");

    let draftScanner = null;
    let draftSelectAllShortcut = null;
    let draftCleanedUp = false;
    const cleanupDraftResources = () => {
      if (draftCleanedUp) return;
      draftCleanedUp = true;
      draftScanner?.destroy();
      draftScanner = null;
      draftSelectAllShortcut?.destroy();
      draftSelectAllShortcut = null;
      document.removeEventListener("pointerdown", onOrderDocPointerDown, true);
    };
    const closeTab = () => {
      cleanupDraftResources();
      draftBridge.closeDraftTab(draftKey);
    };
    const backBtn = node("button", "← К списку", "dg-btn dg-btn--ghost");
    backBtn.type = "button";
    backBtn.onclick = closeTab;

    const docHeading = node("h3", titleText, "dg-doc-title");
    const statusPill = node("span", "Новый документ", "dg-pill dg-pill--new");
    cmdLeft.append(backBtn, docHeading, statusPill);

    let submitMode = "postAndClose"; // "postAndClose" | "save" | "post"
    const submitButtons = [];
    for (const [label, modeKey, isPrimary] of [
      ["Провести и закрыть", "postAndClose", true],
      ["Записать", "save", false],
      ["Провести", "post", false],
    ]) {
      const btn = node("button", label, isPrimary ? "dg-btn dg-btn--primary" : "dg-btn dg-btn--outline");
      btn.type = "submit";
      btn.addEventListener("click", () => { submitMode = modeKey; });
      submitButtons.push(btn);
      cmdRight.append(btn);
    }
    const closeBtn = createFormCloseButton({
      id: `dg-new-order-close-${draftOrderSeq}`,
      title: `Закрыть «${titleText}»`,
      ariaLabel: `Закрыть «${titleText}»`,
      onClick: closeTab,
    });
    cmdRight.append(closeBtn);
    commands.append(cmdLeft, cmdRight);

    const banner = node("div", "", "dg-banner");
    banner.setAttribute("role", "status");
    banner.hidden = true;
    const setBanner = (msg, tone = "info") => {
      banner.textContent = msg || "";
      banner.dataset.tone = tone;
      banner.hidden = !msg;
    };

    // --- Compact Header (matching Новая приходная накладная) ---
    const headerWrap = node("div", undefined, "dg-doc-header-wrap");
    const primaryGrid = node("div", undefined, "doc-grid dg-doc-header-grid");

    const dateInput = input("datetime-local", model.date, (v) => {
      model.date = v.length === 16 ? v + ":00" : v;
      dateInput.classList.toggle("dg-required-empty", !v);
    }, true);
    dateInput.step = 1;
    dateInput.classList.toggle("dg-required-empty", !dateInput.value);

    let lastPickedCustomer = null;
    let contractAbort = null;
    let customerIsLegal = false;

    const WORK_CARD_MARKUP_FACTOR = 1.05;
    const isWorkCardMarkupEnabled = () => Boolean(workOrder && !customerIsLegal && !model.cashPayment);
    const applyWorkCardMarkup = (basePrice) => {
      const clean = amount(Math.max(0, Number(basePrice) || 0));
      return isWorkCardMarkupEnabled() ? amount(clean * WORK_CARD_MARKUP_FACTOR) : clean;
    };
    const unapplyWorkCardMarkup = (finalPrice) => {
      const clean = amount(Math.max(0, Number(finalPrice) || 0));
      return isWorkCardMarkupEnabled() ? clean / WORK_CARD_MARKUP_FACTOR : clean;
    };
    let onWorkCardMarkupChanged = () => {};

    const paymentToggleGroup = node("div", undefined, "repair-order-payment");
    paymentToggleGroup.setAttribute("role", "group");
    paymentToggleGroup.setAttribute("aria-label", "Способ оплаты");
    const paymentCashBtn = node("button", "Наличными");
    paymentCashBtn.type = "button";
    paymentCashBtn.dataset.payment = "cash";
    const paymentCardBtn = node("button", "Картой");
    paymentCardBtn.type = "button";
    paymentCardBtn.dataset.payment = "card";
    paymentToggleGroup.append(paymentCashBtn, paymentCardBtn);
    let onPaymentToggleLayoutChanged = () => {};
    const syncPaymentToggleUi = () => {
      if (!workOrder || customerIsLegal) {
        paymentToggleGroup.hidden = true;
        onPaymentToggleLayoutChanged();
        return;
      }
      paymentToggleGroup.hidden = false;
      paymentCashBtn.setAttribute("aria-pressed", String(Boolean(model.cashPayment)));
      paymentCardBtn.setAttribute("aria-pressed", String(!model.cashPayment));
      onPaymentToggleLayoutChanged();
    };
    paymentCashBtn.addEventListener("click", () => {
      if (customerIsLegal || model.cashPayment) return;
      model.cashPayment = true;
      syncPaymentToggleUi();
      onWorkCardMarkupChanged();
    });
    paymentCardBtn.addEventListener("click", () => {
      if (customerIsLegal || !model.cashPayment) return;
      model.cashPayment = false;
      syncPaymentToggleUi();
      onWorkCardMarkupChanged();
    });
    syncPaymentToggleUi();

    const mileageInput = input("number", "", (v) => { model.mileage = v; });
    mileageInput.min = "0";
    mileageInput.placeholder = "0";

    const phoneInput = input("tel", "", (v) => { model.phone = v; });
    phoneInput.placeholder = "8 (999) 123-45-67";
    attachRuPhoneMask(phoneInput);
    const phoneField = field("Телефон", phoneInput);

    const mechanicInput = input("text", "", (v) => { model.mechanic = v; });
    mechanicInput.placeholder = "Имя механика";
    const mechanicField = field("Механик", mechanicInput);

    const mechPhoneInput = input("tel", "", (v) => { model.phone = v; });
    mechPhoneInput.placeholder = "8 (999) 123-45-67";
    attachRuPhoneMask(mechPhoneInput);
    const mechPhoneField = field("Телефон механика", mechPhoneInput);

    const legalContactRow = node("div", undefined, "dg-header-split-pair");
    legalContactRow.append(mechanicField, mechPhoneField);

    const syncContactFieldsForCustomer = (customerItem) => {
      if (!workOrder) return;
      const prevMarkup = isWorkCardMarkupEnabled();
      const isLegal = Boolean(customerItem?.isLegal || customerItem?.clientKind === "legal");
      customerIsLegal = isLegal;
      if (isLegal) {
        model.cashPayment = false;
        phoneField.hidden = true;
        legalContactRow.hidden = false;
        mechanicField.hidden = false;
        mechPhoneField.hidden = false;
        const mechName = typeof customerItem?.mechanic === "string" ? customerItem.mechanic : "";
        const mechPhone = typeof customerItem?.mechanicPhone === "string" ? formatRuPhone(customerItem.mechanicPhone) : "";
        model.mechanic = mechName;
        model.phone = mechPhone;
        mechanicInput.value = mechName;
        mechPhoneInput.value = mechPhone;
      } else {
        legalContactRow.hidden = true;
        mechanicField.hidden = true;
        mechPhoneField.hidden = true;
        model.mechanic = "";
        mechanicInput.value = "";
        phoneField.hidden = false;
        const custPhone = typeof customerItem?.phone === "string" ? formatRuPhone(customerItem.phone) : "";
        model.phone = custPhone;
        phoneInput.value = custPhone;
      }
      syncPaymentToggleUi();
      if (isWorkCardMarkupEnabled() !== prevMarkup) {
        onWorkCardMarkupChanged();
      }
    };

    const partyPicker = picker({
      purchasing: false,
      model,
      key: "partyId",
      required: true,
      onPicked: (item) => {
        lastPickedCustomer = item;
        syncContactFieldsForCustomer(item);
      },
      onCreateCustomer: ({ query }) => {
        const custBridge = window.__aggregatorCustomersBridge;
        if (!custBridge?.openNewCustomerForPicker) return;
        custBridge.openNewCustomerForPicker({
          initialQuery: query,
          onCreated: (customer, contracts) => {
            draftBridge.activateOrder(draftKey);
            lastPickedCustomer = {
              id: customer.id,
              name: customer.name,
              isLegal: customer.clientKind === "legal",
              phone: customer.phone || "",
            };
            partyPicker._setItem({ id: customer.id, name: customer.name }, { silent: true });
            syncContactFieldsForCustomer(lastPickedCustomer);
            void autoFillContract(customer.id, contracts);
            draftBridge.notifyOrdersChange?.();
          },
          onCancel: () => {
            draftBridge.activateOrder(draftKey);
          },
        });
      },
    });
    const contractPicker = picker({ purchasing: false, model, key: "contractId", required: true });
    const responsiblePicker = picker({ purchasing: false, model, key: "responsibleId", required: true });

    if (workOrder) {
      const contractMileageRow = node("div", undefined, "dg-header-split-pair");
      contractMileageRow.append(field("Договор", contractPicker), field("Пробег, км", mileageInput));

      const contactSlot = node("div", undefined, "dg-header-contact-slot");
      contactSlot.append(phoneField, legalContactRow);

      primaryGrid.append(
        field("Покупатель", partyPicker),
        field("Дата", dateInput),
        contractMileageRow,
        field("Ответственный", responsiblePicker),
        contactSlot,
      );
      syncContactFieldsForCustomer(null);
    } else {
      primaryGrid.append(
        field("Покупатель", partyPicker),
        field("Дата", dateInput),
        field("Договор", contractPicker),
        field("Ответственный", responsiblePicker),
      );
    }

    const autoFillContract = async (partyId, prefetchedContracts = null) => {
      contractAbort?.abort();
      contractPicker._setItem(null, { silent: true });
      if (!partyId) return;
      if (Array.isArray(prefetchedContracts) && prefetchedContracts.length) {
        const primary = prefetchedContracts.length === 1
          ? prefetchedContracts[0]
          : (prefetchedContracts.find((c) => c.isMain)
            || prefetchedContracts.find((c) => /^основной договор$/i.test((c.name || "").trim()))
            || prefetchedContracts[0]);
        if (primary?.id) {
          contractPicker._setItem({ id: primary.id, name: primary.name || "Основной договор" }, { silent: true });
          return;
        }
      }
      if (lastPickedCustomer?.id === partyId && lastPickedCustomer.contractId) {
        contractPicker._setItem({
          id: lastPickedCustomer.contractId,
          name: lastPickedCustomer.contract || "Основной договор",
        }, { silent: true });
        return;
      }
      const ctrl = contractAbort = new AbortController();
      try {
        const { items } = await api(false, {
          operation: "lookup",
          field: "contractId",
          partyId,
          query: "",
          date: model.date || localDate(),
          barcode: false,
        }, ctrl.signal);
        if (ctrl.signal.aborted || model.partyId !== partyId || model.contractId) return;
        const primary = items.length === 1
          ? items[0]
          : (items.find((x) => x.isMain)
            || items.find((x) => /^основной договор$/i.test((x.name || "").trim()))
            || items[0]);
        if (primary?.id) contractPicker._setItem(primary, { silent: true });
      } catch { /* manual pick */ }
    };

    let currentPartyId = model.partyId || "";
    primaryGrid.addEventListener("change", () => {
      if (currentPartyId === (model.partyId || "")) return;
      currentPartyId = model.partyId || "";
      void autoFillContract(currentPartyId);
    });

    // Collapsible Доп. реквизиты (auto-filled Склад & Организация!)
    const extraBar = node("div", undefined, "dg-doc-extra-bar");
    const extraToggleBtn = node("button", "▸ Доп. реквизиты", "dg-doc-extra-toggle");
    extraToggleBtn.type = "button";
    extraToggleBtn.setAttribute("aria-expanded", "false");
    const extraSummary = node("span", "", "dg-doc-extra-summary");
    extraBar.append(extraToggleBtn, extraSummary);

    const extraFields = node("div", undefined, "doc-grid dg-doc-header-grid dg-doc-extra-fields");
    extraFields.hidden = true;
    const updateExtraSummary = () => {
      const parts = [
        model.warehouse || "Склад не выбран",
        model.organization || "Организация не выбрана",
        workOrder ? (model.kind || "Основной") : "",
      ].filter(Boolean);
      extraSummary.textContent = parts.join(" · ");
      extraToggleBtn.classList.toggle("dg-required-empty", !model.warehouseId || !model.organizationId);
    };
    const orgPicker = picker({ purchasing: false, model, key: "organizationId", required: true, onPicked: updateExtraSummary });
    const whPicker = picker({ purchasing: false, model, key: "warehouseId", required: true, onPicked: updateExtraSummary });
    extraFields.append(field("Организация", orgPicker), field("Склад", whPicker));
    if (workOrder) {
      const kindPicker = picker({ purchasing: false, model, key: "kindId", required: false, placeholder: "Основной", onPicked: updateExtraSummary });
      extraFields.append(field("Вид заказ-наряда", kindPicker));
    }
    extraFields.append(field("Комментарий", input("text", "", (v) => { model.comment = v; })));
    extraToggleBtn.onclick = () => {
      extraFields.hidden = !extraFields.hidden;
      extraToggleBtn.setAttribute("aria-expanded", String(!extraFields.hidden));
      extraToggleBtn.textContent = extraFields.hidden ? "▸ Доп. реквизиты" : "▾ Доп. реквизиты";
    };
    updateExtraSummary();
    headerWrap.append(primaryGrid, extraBar, extraFields);

    // --- Table Section (Товары / Работы) built 100% on Unified PC UI Kit ---
    const sectionWrap = node("section", undefined, "dg-doc-section");
    const tabsHost = node("div", undefined, "dg-new-order-tabs-host");
    let activeLinesTab = "goods"; // "goods" | "works"
    let lineSearchQuery = "";
    const selectedRows = new Set();
    let anchorRow = null;
    let activeCell = null;
    const closeActiveCell = (commit = true) => {
      if (!activeCell) return;
      const ed = activeCell;
      activeCell = null;
      ed.finish(commit);
    };

    const rowCtx = createContextMenu();
    form.append(rowCtx.el);
    const onOrderDocPointerDown = (e) => {
      if (rowCtx.isOpen() && !rowCtx.el.contains(e.target)) rowCtx.close();
    };
    document.addEventListener("pointerdown", onOrderDocPointerDown, true);

    const addRowBtn = createTableActionButton({
      label: "Добавить товар",
      icon: ICONS.plus,
      variant: "primary",
      onClick: () => {
        const list = activeLinesTab === "works" ? model.works : model.goods;
        const fresh = { productId: "", product: "", article: "", quantity: 1, price: 0, _openPicker: true };
        list.push(fresh);
        selectedRows.clear();
        selectedRows.add(fresh);
        anchorRow = fresh;
        renderRows();
      },
    });

    const copySelectedOrderRows = () => {
      const list = activeLinesTab === "works" ? model.works : model.goods;
      const picked = list.filter((r) => selectedRows.has(r) && (r.productId || r.product));
      if (!picked.length) return;
      writeSharedClipboard({
        itemType: activeLinesTab === "works" ? "work" : "goods",
        items: picked.map((r) => ({
          productId: r.productId || "",
          name: r.product || "",
          article: r.article || "",
          quantity: Number(r.quantity) || 1,
          price: Number(r.price) || 0,
        })),
      });
      syncClipboardButtons();
    };

    const pasteOrderRows = () => {
      const clip = readSharedClipboard();
      if (!clip?.items?.length) return;
      const list = activeLinesTab === "works" ? model.works : model.goods;
      for (const it of clip.items) {
        list.push({
          productId: it.productId || "",
          product: it.name || "",
          article: it.article || "",
          quantity: Number(it.quantity) || 1,
          price: Number(it.price) || 0,
        });
      }
      renderRows();
    };

    const clipButtons = createClipboardButtons({
      onCopy: copySelectedOrderRows,
      onPaste: pasteOrderRows,
    });
    const syncClipboardButtons = () => {
      const list = activeLinesTab === "works" ? model.works : model.goods;
      const selCount = list.filter((r) => selectedRows.has(r)).length;
      clipButtons.copyBtn.disabled = selCount === 0;
      clipButtons.setCopyActive(selCount > 0);
      const clip = readSharedClipboard();
      const pasteCount = clip?.items?.length || 0;
      clipButtons.setPasteState({ count: pasteCount, disabled: pasteCount === 0 });
    };

    const RO_GOODS_COLS_KEY = "autoservice.roGoodsCols.v1";
    const RO_WORK_COLS_KEY = "autoservice.roWorkCols.v1";
    const loadRoCols = (prefix) => {
      if (!isPcDesktopWorkspace()) return { order: [], hidden: [], labels: {} };
      try {
        const uid = window.aggregatorAuthState?.user?.id || "default";
        const raw = JSON.parse(localStorage.getItem(`${prefix}.${uid}`) || "null");
        if (raw && Array.isArray(raw.order)) {
          return {
            order: raw.order,
            hidden: Array.isArray(raw.hidden) ? raw.hidden : [],
            labels: raw.labels && typeof raw.labels === "object" ? raw.labels : {},
          };
        }
      } catch { /* ignore */ }
      const globalDef = getCachedGlobalFormLayout(prefix);
      if (globalDef) {
        return {
          order: Array.isArray(globalDef.order) ? globalDef.order : [],
          hidden: Array.isArray(globalDef.hidden) ? globalDef.hidden : [],
          labels: globalDef.labels && typeof globalDef.labels === "object" ? globalDef.labels : {},
        };
      }
      return { order: [], hidden: [], labels: {} };
    };
    const saveRoCols = (prefix, prefs) => {
      try {
        const uid = window.aggregatorAuthState?.user?.id || "default";
        localStorage.setItem(`${prefix}.${uid}`, JSON.stringify(prefs));
      } catch { /* ignore */ }
    };
    const getAllColsForTab = (tabKey) => (tabKey === "works"
      ? [
        { key: "line", label: "№", className: "dg-align-center dg-ro-line-col" },
        { key: "name", label: "Наименование", className: "dg-ed-name" },
        { key: "performer", label: "Исполнитель", className: "repair-order-performer-col" },
        { key: "price", label: "Цена", className: "dg-align-right" },
        { key: "multiplier", label: "Кратность", className: "dg-align-right" },
        { key: "sum", label: "Сумма", className: "dg-align-right" },
        { key: "seller", label: "Продавец", className: "repair-order-seller" },
      ]
      : [
        { key: "line", label: "№", className: "dg-align-center dg-ro-line-col" },
        { key: "name", label: "Наименование", className: "dg-ed-name" },
        { key: "article", label: "Артикул", className: "dg-ed-article" },
        { key: "quantity", label: "Кол-во", className: "dg-align-right" },
        { key: "price", label: "Цена", className: "dg-align-right" },
        { key: "stock", label: "Остаток", className: "dg-align-center" },
        { key: "incoming", label: "К поступлению", className: "dg-align-center" },
        { key: "noWriteOff", label: "Не спис.", className: "dg-align-center" },
        { key: "noAccounting", label: "Не учит.", className: "dg-align-center" },
        { key: "sum", label: "Сумма", className: "dg-align-right" },
        ...(workOrder ? [{ key: "performer", label: "Механик", className: "repair-order-performer-col" }] : []),
        { key: "seller", label: "Продавец", className: "repair-order-seller" },
      ]);
    const normalizeNewOrderColKey = (k) => (
      k === "supply" ? "incoming"
        : k === "doNotWriteOff" ? "noWriteOff"
          : k === "doNotAccount" ? "noAccounting"
            : k
    );
    const getVisibleColsForTab = (tabKey) => {
      const all = getAllColsForTab(tabKey);
      const prefix = tabKey === "works" ? RO_WORK_COLS_KEY : RO_GOODS_COLS_KEY;
      const prefs = loadRoCols(prefix);
      const labelsMap = {};
      for (const [k, v] of Object.entries(prefs.labels || {})) {
        const nk = normalizeNewOrderColKey(k);
        if (typeof v === "string" && v.trim()) labelsMap[nk] = v;
      }
      const withLabel = (c) => (labelsMap[c.key] ? { ...c, label: labelsMap[c.key] } : c);
      if (!prefs.order.length && !prefs.hidden.length && !Object.keys(labelsMap).length) return all;
      const hiddenSet = new Set(prefs.hidden.map(normalizeNewOrderColKey));
      const byKey = new Map(all.map((c) => [c.key, c]));
      const ordered = [];
      const orderList = prefs.order.map(normalizeNewOrderColKey);
      if (orderList.includes("total") && !orderList.includes("sum")) {
        orderList.splice(orderList.indexOf("total"), 0, "sum");
      }
      for (const k of orderList) {
        const c = byKey.get(k);
        if (c && !hiddenSet.has(k)) {
          ordered.push(withLabel(c));
          byKey.delete(k);
        }
      }
      for (const c of all) {
        if (byKey.has(c.key) && !hiddenSet.has(c.key)) ordered.push(withLabel(c));
      }
      return ordered.length ? ordered : all.map(withLabel);
    };

    let performersList = [];
    if (workOrder) {
      void loadAllowedEmployees().then((items) => {
        if (Array.isArray(items)) performersList = items;
      });
    }

    const lineSearchCtrl = createToolbarSearch({
      id: `dg-new-order-search-${draftOrderSeq}`,
      placeholder: "Поиск по товарам…",
      ariaLabel: "Поиск по позициям заказа",
      onInput: (val) => { lineSearchQuery = val.trim().toLowerCase(); renderRows(); },
      onClear: () => { lineSearchQuery = ""; renderRows(); },
    });

    const newOrderMoreBtn = createMoreMenuButton({
      items: [{
        label: "Изменить форму",
        icon: ICONS.columns,
        onClick: () => {
          const isWorks = activeLinesTab === "works";
          const all = getAllColsForTab(activeLinesTab);
          const prefix = isWorks ? RO_WORK_COLS_KEY : RO_GOODS_COLS_KEY;
          const widthKey = isWorks ? "works" : "goods";
          const toCanonical = normalizeNewOrderColKey;
          const toLocal = normalizeNewOrderColKey;
          const prefs = loadRoCols(prefix);
          const globalDef = getCachedGlobalFormLayout(prefix) || {};
          const byKey = new Map(all.map((c) => [c.key, c]));
          const order = [];
          for (const rawKey of prefs.order) {
            const lk = toLocal(rawKey);
            if (byKey.has(lk) && !order.includes(lk)) order.push(lk);
          }
          for (const c of all) if (!order.includes(c.key)) order.push(c.key);
          const hiddenLocal = prefs.hidden.map(toLocal);
          const labelsLocal = {};
          for (const c of all) {
            const custom = prefs.labels?.[c.key] || prefs.labels?.[toCanonical(c.key)];
            if (custom) labelsLocal[c.key] = custom;
          }
          const savedWidths = loadRepairOrderColumnWidths();
          const savedStretch = loadRepairOrderColumnStretch();
          const initialWidths = {};
          const initialStretch = {};
          for (const c of all) {
            const ck = toCanonical(c.key);
            const w = savedWidths[c.key] ?? savedWidths[ck] ?? globalDef.widths?.[c.key] ?? globalDef.widths?.[ck];
            if (Number.isFinite(Number(w)) && Number(w) >= 12) initialWidths[c.key] = Math.round(Number(w));
            const st = typeof savedStretch[c.key] === "boolean"
              ? savedStretch[c.key]
              : (typeof savedStretch[ck] === "boolean"
                ? savedStretch[ck]
                : (typeof globalDef.stretch?.[c.key] === "boolean"
                  ? globalDef.stretch[c.key]
                  : (typeof globalDef.stretch?.[ck] === "boolean" ? globalDef.stretch[ck] : undefined)));
            if (typeof st === "boolean") initialStretch[c.key] = st;
            else if (c.key === "name") initialStretch[c.key] = true;
          }
          const snapshotPrefs = {
            order: [...prefs.order],
            hidden: [...prefs.hidden],
            labels: { ...(prefs.labels || {}) },
          };
          const snapshotWidths = { ...savedWidths };
          const snapshotStretch = { ...savedStretch };
          const toCanonicalPayload = (next) => {
            const orderC = (next.order || []).map(toCanonical);
            const hiddenC = (next.hidden || []).map(toCanonical);
            const widthsC = {};
            const labelsC = {};
            const stretchC = {};
            for (const [k, v] of Object.entries(next.widths || {})) widthsC[toCanonical(k)] = v;
            for (const [k, v] of Object.entries(next.labels || {})) labelsC[toCanonical(k)] = v;
            for (const [k, v] of Object.entries(next.stretch || {})) {
              if (typeof v === "boolean") stretchC[toCanonical(k)] = v;
            }
            return { order: orderC, hidden: hiddenC, widths: widthsC, labels: labelsC, stretch: stretchC };
          };
          const applyLocalState = (next) => {
            const payload = toCanonicalPayload(next);
            saveRoCols(prefix, { order: payload.order, hidden: payload.hidden, labels: payload.labels });
            const mergedW = { ...loadRepairOrderColumnWidths() };
            const mergedS = { ...loadRepairOrderColumnStretch() };
            for (const c of all) {
              const ck = toCanonical(c.key);
              if (payload.widths[ck]) mergedW[ck] = payload.widths[ck];
              else delete mergedW[ck];
              if (typeof payload.stretch[ck] === "boolean") mergedS[ck] = payload.stretch[ck];
              else delete mergedS[ck];
            }
            saveRepairOrderColumnWidths(mergedW);
            saveRepairOrderColumnStretch(mergedS);
            renderRows();
          };
          openColumnOrderDialog({
            title: isWorks ? "Настройка формы — Работы" : "Настройка формы — Товары",
            formKey: prefix,
            items: order.map((k) => ({ id: k, name: byKey.get(k).label })),
            defaultItems: all.map((c) => ({ id: c.key, name: c.label })),
            hiddenIds: hiddenLocal,
            widths: initialWidths,
            labels: labelsLocal,
            stretch: initialStretch,
            onPreview: (next) => applyLocalState(next),
            onCancel: () => {
              saveRoCols(prefix, snapshotPrefs);
              saveRepairOrderColumnWidths(snapshotWidths);
              saveRepairOrderColumnStretch(snapshotStretch);
              renderRows();
            },
            onApply: (next, opts) => {
              if (opts?.scope === "all") {
                const uid = window.aggregatorAuthState?.user?.id || "default";
                try { localStorage.removeItem(`${prefix}.${uid}`); } catch { /* ignore */ }
                const mergedW = { ...loadRepairOrderColumnWidths() };
                const mergedS = { ...loadRepairOrderColumnStretch() };
                for (const c of all) {
                  const ck = toCanonical(c.key);
                  delete mergedW[ck];
                  delete mergedS[ck];
                }
                saveRepairOrderColumnWidths(mergedW);
                saveRepairOrderColumnStretch(mergedS);
                renderRows();
              } else {
                applyLocalState(next);
              }
            },
          });
        },
      }],
    });

    const tableBar = createTableToolbar({
      left: [addRowBtn, clipButtons.el],
      right: [lineSearchCtrl.el, newOrderMoreBtn],
      className: "dg-ro-panel-toolbar",
    }).el;

    const scroll = node("div", undefined, "dg-scroll dg-doc-scroll");
    attachPcTableEmptyContextMenu(scroll, {
      ctxCtrl: rowCtx,
      getItems: () => [{
        label: activeLinesTab === "works" ? "Добавить работу" : "Добавить товар",
        icon: ICONS.plus,
        run: () => addRowBtn.click(),
      }],
    });
    const currentUserSeller = window.aggregatorAuthState?.user?.displayName || window.aggregatorAuthState?.user?.name || "—";

    const currencyMoney = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
    const footer = node("footer", undefined, "repair-order-footer dg-new-order-footer");
    const footerLedger = node("div", undefined, "repair-order-footer__ledger");
    if (workOrder) footerLedger.append(paymentToggleGroup);
    const footerDiscountSlot = node("div", undefined, "dg-new-order-footer__discount-slot");
    footerDiscountSlot.hidden = true;
    const footerTotals = node("dl");
    footerTotals.setAttribute("aria-live", "polite");
    footerTotals.setAttribute("aria-atomic", "true");
    footerLedger.append(footerDiscountSlot, footerTotals);
    footer.append(footerLedger);

    const authUserCreate = window.aggregatorAuthState?.user;
    const isFullAdminCreate = !authUserCreate || Boolean(authUserCreate.isAdmin);
    const ordRestrCreate = authUserCreate?.repairSettings?.orderRestrictions;
    const allowManualDiscountsCreate = isFullAdminCreate || ordRestrCreate?.allowManualDiscounts !== false;
    const maxManualDiscountPctCreate = () => {
      if (isFullAdminCreate) return 100;
      const cash = Boolean(workOrder && !customerIsLegal && model.cashPayment);
      const rawMax = cash
        ? (typeof ordRestrCreate?.maxCashDiscountPercent === "number" ? ordRestrCreate.maxCashDiscountPercent : 20)
        : (typeof ordRestrCreate?.maxCardDiscountPercent === "number" ? ordRestrCreate.maxCardDiscountPercent : 23);
      return Math.max(0, Math.min(100, rawMax));
    };

    const calcGoodsRowGross = (r) => amount((Number(r?.quantity) || 0) * (Number(r?.price) || 0));
    const calcGoodsRowDiscount = (r) => {
      if (!r || r.noAccounting) return 0;
      const gross = calcGoodsRowGross(r);
      if (gross <= 0) return 0;
      if (r.discountMode === "amount") return Math.min(gross, amount(Math.max(0, Number(r.discountAmount) || 0)));
      const pct = Number(r.discountPercent) || 0;
      if (pct > 0) return Math.min(gross, amount((gross * pct) / 100));
      return Math.min(gross, amount(Math.max(0, Number(r.discountAmount) || 0)));
    };
    const calcGoodsRowNet = (r) => {
      if (!r || r.noAccounting) return 0;
      return Math.max(0, amount(calcGoodsRowGross(r) - calcGoodsRowDiscount(r)));
    };
    const calcGoodsSum = (arr) => arr.reduce((acc, r) => amount(acc + calcGoodsRowNet(r)), 0);
    const calcWorksSum = (arr) => arr.reduce((acc, r) => amount(acc + amount((Number(r.quantity) || 0) * (Number(r.price) || 0))), 0);

    const computeNewGoodsDiscountSummary = () => {
      let discountableCount = 0;
      let totalGross = 0;
      let totalDiscountAmount = 0;
      for (const r of model.goods) {
        if (!r || !r.productId || r.noAccounting) continue;
        discountableCount += 1;
        const gross = calcGoodsRowGross(r);
        totalGross = amount(totalGross + gross);
        totalDiscountAmount = amount(totalDiscountAmount + calcGoodsRowDiscount(r));
      }
      const totalDiscountPercent = totalGross > 0 && totalDiscountAmount > 0
        ? Math.round((totalDiscountAmount / totalGross) * 10000) / 100
        : 0;
      return { discountableCount, totalGross, totalDiscountAmount, totalDiscountPercent };
    };

    const applyNewGoodsDiscountPercent = (rawPct) => {
      if (!allowManualDiscountsCreate) return;
      const pct = Math.max(0, Math.min(maxManualDiscountPctCreate(), Math.round((Number(rawPct) || 0) * 100) / 100));
      for (const r of model.goods) {
        if (!r || !r.productId || r.noAccounting) continue;
        const gross = calcGoodsRowGross(r);
        r.discountPercent = pct;
        r.discountAmount = amount((gross * pct) / 100);
        r.discountMode = "percent";
      }
      renderRows();
    };

    const applyNewGoodsDiscountAmount = (rawAmt) => {
      if (!allowManualDiscountsCreate) return;
      const targets = [];
      let totalGrossMinor = 0;
      for (const r of model.goods) {
        if (!r || !r.productId || r.noAccounting) continue;
        const grossMinor = Math.round(calcGoodsRowGross(r) * 100);
        if (grossMinor <= 0) continue;
        totalGrossMinor += grossMinor;
        targets.push({ r, grossMinor });
      }
      if (!targets.length || totalGrossMinor <= 0) return;
      const maxAllowedMinor = Math.round((totalGrossMinor * maxManualDiscountPctCreate()) / 100);
      const targetMinor = Math.min(maxAllowedMinor, Math.max(0, Math.round((Number(rawAmt) || 0) * 100)));
      let distributedMinor = 0;
      let largestIdx = 0;
      const shares = targets.map((t, idx) => {
        if (t.grossMinor > targets[largestIdx].grossMinor) largestIdx = idx;
        const share = Math.min(t.grossMinor, Math.floor((targetMinor * t.grossMinor) / totalGrossMinor));
        distributedMinor += share;
        return share;
      });
      const remainder = targetMinor - distributedMinor;
      if (remainder > 0) shares[largestIdx] = Math.min(targets[largestIdx].grossMinor, shares[largestIdx] + remainder);
      targets.forEach((t, idx) => {
        t.r.discountAmount = shares[idx] / 100;
        t.r.discountPercent = t.grossMinor > 0 ? Math.round((shares[idx] / t.grossMinor) * 10000) / 100 : 0;
        t.r.discountMode = "amount";
      });
      renderRows();
    };

    const renderNewFooterLedger = (gSum, wSum) => {
      const hidePayment = !workOrder || customerIsLegal;
      footerLedger.classList.toggle("repair-order-footer__ledger--single", hidePayment);

      const discSummary = computeNewGoodsDiscountSummary();
      const showDiscount = allowManualDiscountsCreate && discSummary.discountableCount > 0;
      const activeInDiscount = footerDiscountSlot.contains(document.activeElement);
      if (showDiscount) {
        if (!activeInDiscount) {
          const bar = node("div", undefined, "order-discount-bar");
          bar.dataset.orderDiscountBar = "true";
          const label = node("span", "Общая скидка на товары:", "order-discount-bar__label");
          const controls = node("div", undefined, "order-discount-bar__controls");

          const pctWrap = node("label", undefined, "order-discount-inputs__field");
          const pctInput = document.createElement("input");
          pctInput.className = "order-edit-input order-edit-input--disc-total-pct";
          pctInput.type = "number";
          pctInput.min = "0";
          pctInput.max = String(maxManualDiscountPctCreate());
          pctInput.step = "0.01";
          pctInput.placeholder = "0";
          pctInput.dataset.orderTotalDiscountPct = "true";
          pctInput.setAttribute("aria-label", "Общая скидка, %");
          pctInput.value = discSummary.totalDiscountPercent > 0 ? String(discSummary.totalDiscountPercent) : "";
          pctInput.addEventListener("change", () => {
            const val = pctInput.value.trim() === "" ? 0 : Math.max(0, Number(pctInput.value.replace(",", ".")) || 0);
            applyNewGoodsDiscountPercent(val);
          });
          pctInput.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") { ev.preventDefault(); pctInput.blur(); }
          });
          pctWrap.append(pctInput, node("span", "%", "order-discount-inputs__unit"));

          const amtWrap = node("label", undefined, "order-discount-inputs__field");
          const amtInput = document.createElement("input");
          amtInput.className = "order-edit-input order-edit-input--disc-total-amt";
          amtInput.type = "number";
          amtInput.min = "0";
          amtInput.step = "0.01";
          amtInput.placeholder = "0";
          amtInput.dataset.orderTotalDiscountAmt = "true";
          amtInput.setAttribute("aria-label", "Общая скидка, ₽");
          amtInput.value = discSummary.totalDiscountAmount > 0 ? String(discSummary.totalDiscountAmount) : "";
          amtInput.addEventListener("change", () => {
            const val = amtInput.value.trim() === "" ? 0 : Math.max(0, Number(amtInput.value.replace(",", ".")) || 0);
            applyNewGoodsDiscountAmount(val);
          });
          amtInput.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") { ev.preventDefault(); amtInput.blur(); }
          });
          amtWrap.append(amtInput, node("span", "₽", "order-discount-inputs__unit"));

          controls.append(pctWrap, amtWrap);
          if (discSummary.totalDiscountAmount > 0 || discSummary.totalDiscountPercent > 0) {
            const resetBtn = node("button", "Сбросить", "order-edit-btn order-edit-btn--ghost order-edit-btn--sm");
            resetBtn.type = "button";
            resetBtn.dataset.orderTotalDiscountReset = "true";
            resetBtn.addEventListener("click", () => applyNewGoodsDiscountPercent(0));
            controls.append(resetBtn);
          }
          bar.append(label, controls);
          footerDiscountSlot.replaceChildren(bar);
        }
        footerDiscountSlot.hidden = false;
      } else {
        footerDiscountSlot.hidden = true;
        footerDiscountSlot.replaceChildren();
      }

      const items = [];
      if (workOrder) {
        if (model.goods.length > 0 || gSum > 0) {
          items.push(["Товары", currencyMoney.format(gSum), "repair-order-subtotal-item"]);
        }
        if (model.works.length > 0 || wSum > 0) {
          items.push(["Работы", currencyMoney.format(wSum), "repair-order-subtotal-item"]);
        }
      }
      items.push(["Всего", currencyMoney.format(amount(gSum + wSum)), "repair-order-total-item"]);

      const frag = document.createDocumentFragment();
      for (const [labelText, valueText, className] of items) {
        const row = node("div", undefined, className);
        row.append(node("dt", labelText), node("dd", valueText));
        frag.append(row);
      }
      footerTotals.replaceChildren(frag);
    };

    const paintTabs = () => {
      const gSum = calcGoodsSum(model.goods);
      const wSum = calcWorksSum(model.works);
      const tabSpecs = [
        {
          id: "goods",
          label: `Товары (${model.goods.length})`,
          icon: BOX_ICON_PATHS,
          sumText: `${money.format(gSum)} ₽`,
          active: activeLinesTab === "goods",
          onClick: () => { activeLinesTab = "goods"; selectedRows.clear(); renderRows(); },
        },
      ];
      if (workOrder) {
        tabSpecs.push({
          id: "works",
          label: `Работы (${model.works.length})`,
          icon: WRENCH_ICON_PATHS,
          sumText: `${money.format(wSum)} ₽`,
          active: activeLinesTab === "works",
          onClick: () => { activeLinesTab = "works"; selectedRows.clear(); renderRows(); },
        });
      }
      tabsHost.replaceChildren(createTableSectionTabs(tabSpecs).el);
    };
    const syncTotals = () => {
      const gSum = calcGoodsSum(model.goods);
      const wSum = calcWorksSum(model.works);
      paintTabs();
      renderNewFooterLedger(gSum, wSum);
      syncClipboardButtons();
    };
    onPaymentToggleLayoutChanged = () => {
      if (footerTotals.isConnected) syncTotals();
    };

    const deleteOrderRows = (targets) => {
      const list = activeLinesTab === "works" ? model.works : model.goods;
      closeActiveCell(false);
      for (const r of targets) {
        const pos = list.indexOf(r);
        if (pos >= 0) list.splice(pos, 1);
        selectedRows.delete(r);
      }
      renderRows();
    };

    const WORK_STEP_ORDER = ["name", "performer", "price", "multiplier"];
    const GOODS_STEP_ORDER = ["name", "quantity", "price", "performer"];

    onWorkCardMarkupChanged = () => {
      if (!workOrder || !model.works.length) return;
      for (const r of model.works) {
        const base = typeof r.basePrice === "number" && Number.isFinite(r.basePrice)
          ? r.basePrice
          : (Number(r.price) || 0);
        r.basePrice = base;
        r.price = applyWorkCardMarkup(base);
      }
      renderRows();
    };

    const rowMap = new Map();
    const syncSelDom = () => {
      for (const [trEl, r] of rowMap) {
        trEl.classList.toggle("is-selected", selectedRows.has(r));
      }
      syncClipboardButtons();
    };

    const renderRows = () => {
      closeActiveCell(true);
      const list = activeLinesTab === "works" ? model.works : model.goods;
      const addLabelSpan = addRowBtn.querySelector(".dg-btn__label");
      if (addLabelSpan) addLabelSpan.textContent = activeLinesTab === "works" ? "Добавить работу" : "Добавить товар";
      lineSearchCtrl.input.placeholder = activeLinesTab === "works" ? "Поиск по работам…" : "Поиск по товарам…";

      const visibleCols = getVisibleColsForTab(activeLinesTab);
      const tableEl = node("table", undefined, "dg-table dg-table--editor repair-order-table");
      tableEl.setAttribute("aria-label", activeLinesTab === "works" ? "Работы" : "Товары");
      const thead = tableEl.createTHead();
      const headTr = thead.insertRow();
      for (const col of visibleCols) {
        const th = node("th", col.label, col.className || "");
        th.scope = "col";
        headTr.append(th);
      }
      const tbody = tableEl.createTBody();
      attachPcRowSelectionGuard(tbody);
      rowMap.clear();
      const filtered = lineSearchQuery
        ? list.filter((r) => `${r.product || ""} ${r.article || ""} ${r.performerName || ""}`.toLowerCase().includes(lineSearchQuery))
        : list;

      if (!filtered.length) {
        attachRepairOrderColumnResizers(tableEl, visibleCols, {
          globalWidths: getCachedGlobalFormLayout(activeLinesTab === "works" ? RO_WORK_COLS_KEY : RO_GOODS_COLS_KEY)?.widths || null,
          globalStretch: getCachedGlobalFormLayout(activeLinesTab === "works" ? RO_WORK_COLS_KEY : RO_GOODS_COLS_KEY)?.stretch || null,
        });
        scroll.replaceChildren(tableEl);
        syncTableEmptyState(scroll, {
          visible: true,
          text: activeLinesTab === "works"
            ? "В заказ-наряде пока нет работ — нажмите «Добавить работу»."
            : "В заказ-наряде пока нет товаров — нажмите «Добавить товар».",
        });
        syncTotals();
        return;
      }
      syncTableEmptyState(scroll, false);

      let openPickerFn = null;
      filtered.forEach((rowObj, idx) => {
        const tr = node("tr", undefined, "dg-row");
        if (selectedRows.has(rowObj)) tr.classList.add("is-selected");
        rowMap.set(tr, rowObj);

        tr.addEventListener("click", (ev) => {
          if (ev.target instanceof Element && ev.target.closest("input, button, a, .dg-cell-editing")) return;
          const res = applyPcRowSelectionClick(ev, {
            key: rowObj,
            orderedKeys: filtered,
            selectedSet: selectedRows,
            anchorKey: anchorRow,
          });
          anchorRow = res.anchorKey;
          syncSelDom();
        });

        tr.addEventListener("contextmenu", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!selectedRows.has(rowObj)) {
            selectedRows.clear();
            selectedRows.add(rowObj);
            anchorRow = rowObj;
            syncSelDom();
          }
          const targets = filtered.filter((r) => selectedRows.has(r));
          const ctxItems = [];
          if (activeLinesTab !== "works" && rowObj.productId) {
            ctxItems.push({
              label: "Карточка товара",
              icon: ICONS.externalLink,
              run: () => {
                void openProductCard(
                  { id: rowObj.productId, name: rowObj.product || "", article: rowObj.article || "" },
                  catalogueUrl({ id: rowObj.productId }),
                );
              },
            });
          }
          if (rowObj.productId && canQuickEditNomenclature()) {
            const isWorkRow = activeLinesTab === "works";
            ctxItems.push({
              label: isWorkRow ? "Переименовать услугу" : "Переименовать / редактировать товар",
              icon: ICONS.pencil,
              kbd: "F2",
              run: () => openQuickEditProductDialog(
                {
                  id: rowObj.productId,
                  name: rowObj.product || "",
                  article: isWorkRow ? "" : (rowObj.article || ""),
                  isService: isWorkRow,
                },
                {
                  onUpdated(updated) {
                    if (!updated) return;
                    for (const list of [state.goods, state.works]) {
                      if (!Array.isArray(list)) continue;
                      const isWorksList = list === state.works;
                      for (const r of list) {
                        if (r?.productId !== updated.id) continue;
                        if (updated.name) r.product = updated.name;
                        if (!isWorksList && !updated.isService && updated.article !== undefined) r.article = updated.article;
                      }
                    }
                    renderRows();
                  },
                },
              ),
            });
          }
          if (activeLinesTab !== "works" && rowObj.article && productPricing?.available()) {
            ctxItems.push({
              label: "Найти в Проценке",
              icon: ICONS.search,
              run: () => productPricing.open(rowObj.article),
            });
          }
          if (ctxItems.length) ctxItems.push({ divider: true });
          ctxItems.push(
            { label: "Копировать", icon: ICONS.copy, kbd: "F9", run: copySelectedOrderRows },
            { label: "Вставить", icon: ICONS.paste, disabled: !(readSharedClipboard()?.items?.length > 0), run: pasteOrderRows },
            { divider: true },
            {
              label: targets.length > 1 ? "Удалить выбранные" : "Удалить строку",
              icon: ICONS.trash,
              kbd: "Del",
              danger: true,
              run: () => deleteOrderRows(targets.length ? targets : [rowObj]),
            },
          );
          rowCtx.open(ev, ctxItems);
        });

        let tdArt = null;
        let tdStock = null;
        let tdQty = null;
        let tdPrice = null;
        let tdSum = null;

        const authUserForOrder = window.aggregatorAuthState?.user;
        const isFullAdminForOrder = !authUserForOrder || Boolean(authUserForOrder.isAdmin);
        const ordRestrForCreate = authUserForOrder?.repairSettings?.orderRestrictions;
        const allowPriceCellEdit = isFullAdminForOrder
          ? true
          : (activeLinesTab === "works"
            ? ordRestrForCreate?.allowWorkPriceEdit !== false
            : ordRestrForCreate?.forbidGoodsPriceEdit === false);

        const isWorksTab = activeLinesTab === "works";
        const rowStepOrder = isWorksTab ? WORK_STEP_ORDER : GOODS_STEP_ORDER;

        const paintNums = () => {
          if (tdQty && activeCell?.td !== tdQty) tdQty.textContent = qtyFmt.format(Number(rowObj.quantity) || 0);
          if (tdPrice && activeCell?.td !== tdPrice) {
            tdPrice.textContent = money.format(Number(rowObj.price) || 0);
            tdPrice.classList.toggle("dg-cell-required", allowPriceCellEdit && !(Number(rowObj.price) > 0));
          }
          if (tdSum && activeCell?.td !== tdSum) {
            const s = isWorksTab
              ? amount((Number(rowObj.quantity) || 0) * (Number(rowObj.price) || 0))
              : calcGoodsRowNet(rowObj);
            tdSum.textContent = money.format(s);
          }
        };

        const bindNumCell = (td, {
          cellKey,
          getVal,
          onInputVal,
          onCommitVal,
          captureSnapshot,
          onRevertVal,
          step,
          min,
          advanceOnEnter = false,
        }) => {
          attachPcCellEditTrigger(td, () => {
            if (activeCell?.td === td) return;
            closeActiveCell(true);
            td.classList.add("dg-cell-editing");
            const snapshot = captureSnapshot ? captureSnapshot() : getVal();
            let dirtyInput = false;
            const inp = input("number", getVal(), (v) => {
              dirtyInput = true;
              const parsed = Number(v);
              if (Number.isFinite(parsed) && parsed >= 0) {
                onInputVal(parsed);
                paintNums();
                syncTotals();
              }
            }, true);
            inp.className = "dg-cell-input dg-cell-input--inline";
            inp.step = step;
            inp.min = min;
            let done = false;
            const finish = (commit = true) => {
              if (done) return;
              done = true;
              if (activeCell?.td === td) activeCell = null;
              if (!commit) {
                onRevertVal(snapshot);
              } else if (onCommitVal) {
                const parsed = Number(inp.value);
                if (Number.isFinite(parsed) && parsed >= 0) {
                  onCommitVal(parsed, { changed: dirtyInput });
                }
              }
              td.classList.remove("dg-cell-editing");
              paintNums();
              syncTotals();
            };
            inp.addEventListener("keydown", (ke) => {
              if (ke.key === "Enter") {
                ke.preventDefault();
                finish(true);
                if (advanceOnEnter) {
                  stepPcRowCellEditor(tr, cellKey, 1, { fieldOrder: rowStepOrder, wrapToNextRow: false });
                }
              } else if (ke.key === "Escape") {
                ke.preventDefault();
                ke.stopPropagation();
                finish(false);
              } else if (ke.key === "Tab") {
                ke.preventDefault();
                finish(true);
                stepPcRowCellEditor(tr, cellKey, ke.shiftKey ? -1 : 1, { fieldOrder: rowStepOrder });
              }
            });
            inp.addEventListener("blur", () => finish(true));
            activeCell = { td, finish };
            td.replaceChildren(inp);
            inp.focus();
            inp.select();
          });
        };

        let openNameEditorForRow = null;
        for (const col of visibleCols) {
          if (col.key === "line") {
            tr.append(node("td", String(idx + 1), "dg-align-center dg-num dg-ro-line-col"));
          } else if (col.key === "name") {
            const tdName = node("td", undefined, "dg-ed-name dg-cell-editable");
            tdName.dataset.dgEditCell = "name";
            const paintName = () => {
              tdName.classList.remove("dg-cell-editing");
              const wrap = node("div", undefined, "repair-order-line-name-row dg-ro-name-edit-wrap");
              wrap.append(node("span", rowObj.product || (activeLinesTab === "works" ? "Выберите работу…" : "Выберите товар…"), rowObj.product ? "dg-ed-name-text" : "dg-empty-cell"));
              if (activeLinesTab !== "works" && rowObj.productId) {
                const cardBtn = productCardButton(
                  { id: rowObj.productId, name: rowObj.product || "", article: rowObj.article || "" },
                  catalogueUrl({ id: rowObj.productId }),
                );
                cardBtn.className = "dg-ed-open-card";
                cardBtn.textContent = "";
                cardBtn.title = "Открыть карточку товара";
                cardBtn.setAttribute("aria-label", `Открыть карточку: ${rowObj.product || ""}`);
                cardBtn.append(svgIcon(["M6 3.5h6.5V10", "M12.5 3.5 5 11", "M11 12.5H3.5V5"], "dg-icon"));
                cardBtn.addEventListener("click", (e) => e.stopPropagation());
                wrap.append(cardBtn);
              }
              if (activeLinesTab !== "works" && rowObj.article) {
                const actions = productRowActions(
                  { name: rowObj.product || "", article: rowObj.article },
                  productPricing?.available() ? (article) => productPricing.open(article) : undefined,
                );
                actions.addEventListener("click", (e) => e.stopPropagation());
                wrap.append(actions);
              }
              tdName.replaceChildren(wrap);
              tdName.title = rowObj.product || "";
            };
            paintName();
            const openNameEditor = () => {
              if (activeCell?.td === tdName) return;
              closeActiveCell(true);
              tdName.classList.add("dg-cell-editing");
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                if (activeCell?.td === tdName) activeCell = null;
                tdName.classList.remove("dg-cell-editing");
                paintName();
              };
              const prodPicker = picker({
                purchasing: false,
                model: rowObj,
                key: "productId",
                lookupField: activeLinesTab === "works" ? "serviceId" : "productId",
                required: true,
                placeholder: activeLinesTab === "works" ? "Найти работу в 1С…" : "Найти товар в 1С…",
                onPicked: (item) => {
                  if (!item) return;
                  rowObj.article = item.article || "";
                  if (typeof item.stock === "number") rowObj.stock = item.stock;
                  if (tdArt) tdArt.textContent = rowObj.article || "—";
                  if (tdStock) tdStock.textContent = typeof rowObj.stock === "number" ? qtyFmt.format(rowObj.stock) : "—";
                  if (!allowPriceCellEdit) {
                    const rawPrice = typeof item.price === "number" && item.price > 0 ? item.price : 0;
                    if (isWorksTab) {
                      rowObj.basePrice = rawPrice;
                      rowObj.price = applyWorkCardMarkup(rawPrice);
                    } else {
                      rowObj.price = rawPrice;
                    }
                  } else if (typeof item.price === "number" && item.price > 0 && !Number(rowObj.price)) {
                    if (isWorksTab) {
                      rowObj.basePrice = item.price;
                      rowObj.price = applyWorkCardMarkup(item.price);
                    } else {
                      rowObj.price = item.price;
                    }
                  }
                  finish();
                  paintNums();
                  syncTotals();
                  stepPcRowCellEditor(tr, "name", 1, { fieldOrder: rowStepOrder, wrapToNextRow: false });
                },
              });
              const pInp = prodPicker.querySelector("input");
              if (pInp) {
                pInp.classList.add("dg-cell-input", "dg-cell-input--name");
                pInp.addEventListener("keydown", (ke) => {
                  if (ke.key === "Escape") { ke.preventDefault(); ke.stopPropagation(); finish(); }
                  else if (ke.key === "Tab") {
                    ke.preventDefault();
                    finish();
                    stepPcRowCellEditor(tr, "name", ke.shiftKey ? -1 : 1, { fieldOrder: rowStepOrder });
                  }
                });
              }
              prodPicker.addEventListener("focusout", () => {
                setTimeout(() => { if (!done && !tdName.contains(document.activeElement)) finish(); }, 150);
              });
              activeCell = { td: tdName, finish };
              tdName.replaceChildren(prodPicker);
              if (pInp) { pInp.focus(); pInp.select(); }
            };
            attachPcCellEditTrigger(tdName, openNameEditor);
            openNameEditorForRow = openNameEditor;
            tr.append(tdName);
          } else if (col.key === "article") {
            tdArt = node("td", rowObj.article || "—", "dg-ed-article dg-num");
            tr.append(tdArt);
          } else if (col.key === "quantity" || col.key === "multiplier") {
            tdQty = node("td", undefined, "dg-ed-num dg-align-right dg-cell-editable");
            tdQty.dataset.dgEditCell = col.key;
            bindNumCell(tdQty, {
              cellKey: col.key,
              getVal: () => Number(rowObj.quantity) || 1,
              onInputVal: (v) => { rowObj.quantity = v > 0 ? v : 1; },
              onRevertVal: (snap) => { rowObj.quantity = snap; },
              step: "any",
              min: "0.001",
              advanceOnEnter: !isWorksTab && allowPriceCellEdit,
            });
            tr.append(tdQty);
          } else if (col.key === "price") {
            tdPrice = node("td", undefined, allowPriceCellEdit ? "dg-ed-num dg-align-right dg-cell-editable" : "dg-ed-num dg-align-right");
            if (allowPriceCellEdit) {
              tdPrice.dataset.dgEditCell = "price";
              bindNumCell(tdPrice, {
                cellKey: "price",
                getVal: () => Number(rowObj.price) || 0,
                captureSnapshot: () => ({ price: Number(rowObj.price) || 0, basePrice: rowObj.basePrice }),
                onInputVal: (v) => {
                  if (isWorksTab) {
                    rowObj.basePrice = amount(v);
                    rowObj.price = applyWorkCardMarkup(v);
                  } else {
                    rowObj.price = amount(v);
                  }
                },
                onCommitVal: (v, meta) => {
                  if (isWorksTab && !meta?.changed) return;
                  if (isWorksTab) {
                    rowObj.basePrice = amount(v);
                    rowObj.price = applyWorkCardMarkup(v);
                  } else {
                    rowObj.price = amount(v);
                  }
                },
                onRevertVal: (snap) => {
                  rowObj.price = snap.price;
                  rowObj.basePrice = snap.basePrice;
                },
                step: "0.01",
                min: "0",
                advanceOnEnter: isWorksTab,
              });
            }
            tr.append(tdPrice);
          } else if (col.key === "stock") {
            tdStock = node("td", typeof rowObj.stock === "number" ? qtyFmt.format(rowObj.stock) : "—", "dg-align-center dg-num");
            tr.append(tdStock);
          } else if (col.key === "incoming" || col.key === "supply") {
            tr.append(node("td", "—", "dg-align-center dg-num"));
          } else if (col.key === "noWriteOff" || col.key === "noAccounting") {
            const tdChk = node("td", undefined, "dg-align-center");
            const chk = document.createElement("input");
            chk.type = "checkbox";
            chk.checked = Boolean(rowObj[col.key]);
            chk.setAttribute("aria-label", col.label);
            chk.addEventListener("change", () => {
              rowObj[col.key] = chk.checked;
              if (col.key === "noAccounting") {
                paintNums();
                syncTotals();
              }
            });
            tdChk.append(chk);
            tr.append(tdChk);
          } else if (col.key === "sum" || col.key === "total") {
            tdSum = node("td", undefined, allowPriceCellEdit ? "dg-ed-sum dg-align-right dg-num dg-cell-editable" : "dg-ed-sum dg-align-right dg-num");
            if (allowPriceCellEdit) {
              tdSum.dataset.dgEditCell = "sum";
              bindNumCell(tdSum, {
                cellKey: "sum",
                getVal: () => amount((Number(rowObj.quantity) || 0) * (Number(rowObj.price) || 0)),
                captureSnapshot: () => ({ price: Number(rowObj.price) || 0, basePrice: rowObj.basePrice }),
                onInputVal: (v) => {
                  const q = Number(rowObj.quantity) || 1;
                  rowObj.price = amount(v / q);
                  if (isWorksTab) rowObj.basePrice = unapplyWorkCardMarkup(rowObj.price);
                },
                onRevertVal: (snap) => {
                  rowObj.price = snap.price;
                  rowObj.basePrice = snap.basePrice;
                },
                step: "0.01",
                min: "0",
              });
            }
            tr.append(tdSum);
          } else if (col.key === "performer") {
            const tdPerf = node("td", undefined, "repair-order-performer-col dg-cell-editable");
            tdPerf.dataset.dgEditCell = "performer";
            const paintPerf = () => {
              tdPerf.classList.remove("dg-cell-editing");
              const missingWorkPerf = isWorksTab && !rowObj.performerId;
              tdPerf.classList.toggle("dg-cell-required", missingWorkPerf);
              tdPerf.textContent = rowObj.performerName ? formatShortFio(rowObj.performerName) : "—";
              if (missingWorkPerf) tdPerf.title = "Укажите исполнителя работы";
              else if (rowObj.performerName) tdPerf.title = rowObj.performerName;
              else tdPerf.removeAttribute("title");
            };
            paintPerf();
            attachPcCellEditTrigger(tdPerf, () => {
              if (activeCell?.td === tdPerf) return;
              closeActiveCell(true);
              tdPerf.classList.remove("dg-cell-required");
              tdPerf.classList.add("dg-cell-editing");
              const wrap = node("div", undefined, "order-performer-combo");
              const inp = document.createElement("input");
              inp.type = "text";
              inp.className = "order-performer-combo__input";
              inp.value = rowObj.performerName || "";
              inp.placeholder = activeLinesTab === "works" ? "Выберите исполнителя" : "Выберите механика";
              const drop = node("div", undefined, "order-composer__dropdown order-performer-combo__dropdown");
              drop.setAttribute("role", "listbox");
              let done = false;
              let currentOpts = [];
              let activeOptIdx = 0;
              const finish = () => {
                if (done) return;
                done = true;
                if (activeCell?.td === tdPerf) activeCell = null;
                drop.remove();
                paintPerf();
              };
              const pickPerformerOption = (opt) => {
                if (!opt) return;
                rowObj.performerId = opt.id;
                rowObj.performerName = opt.isDefault ? "" : opt.name;
                finish();
                if (isWorksTab && opt.id) {
                  stepPcRowCellEditor(tr, "performer", 1, { fieldOrder: rowStepOrder, wrapToNextRow: false });
                }
              };
              const syncActiveOpt = () => {
                const btns = [...drop.querySelectorAll('button[role="option"]')];
                btns.forEach((b, i) => {
                  b.classList.toggle("is-active", i === activeOptIdx);
                  b.setAttribute("aria-selected", String(i === activeOptIdx));
                });
                btns[activeOptIdx]?.scrollIntoView({ block: "nearest" });
              };
              const renderOpts = (q = "") => {
                const needle = q.trim().toLowerCase();
                const opts = isWorksTab ? [] : [{ id: "", name: "Не распределён", isDefault: true }];
                for (const p of performersList) {
                  if (!needle || String(p.name || "").toLowerCase().includes(needle)) {
                    opts.push({ id: p.id, name: p.name, isDefault: false });
                  }
                }
                currentOpts = opts;
                const matchedIdx = opts.findIndex((o) => o.id && o.id === (rowObj.performerId || ""));
                activeOptIdx = matchedIdx >= 0 ? matchedIdx : (isWorksTab ? 0 : (opts.length > 1 ? 1 : 0));
                const frag = document.createDocumentFragment();
                if (!opts.length) {
                  frag.append(node("div", "Сотрудники не найдены", "order-composer__status"));
                } else {
                  opts.forEach((opt, i) => {
                    const b = node("button", opt.name, `order-performer-combo__option${opt.isDefault ? " is-default" : ""}${opt.id === (rowObj.performerId || "") ? " is-selected" : ""}${i === activeOptIdx ? " is-active" : ""}`);
                    b.type = "button";
                    b.setAttribute("role", "option");
                    b.setAttribute("aria-selected", String(i === activeOptIdx));
                    b.addEventListener("mousedown", (me) => me.preventDefault());
                    b.addEventListener("mouseenter", () => {
                      activeOptIdx = i;
                      syncActiveOpt();
                    });
                    b.addEventListener("click", () => pickPerformerOption(opt));
                    frag.append(b);
                  });
                }
                drop.replaceChildren(frag);
                const w = Math.round(wrap.getBoundingClientRect().width) || 240;
                positionFloatingDropdown(drop, wrap, { minWidth: Math.max(240, w), maxWidth: Math.max(w, window.innerWidth - 16), preferredMaxHeight: 280 });
              };
              inp.addEventListener("input", () => renderOpts(inp.value));
              inp.addEventListener("keydown", (ke) => {
                if (ke.key === "ArrowDown") {
                  ke.preventDefault();
                  if (currentOpts.length) {
                    activeOptIdx = (activeOptIdx + 1) % currentOpts.length;
                    syncActiveOpt();
                  }
                } else if (ke.key === "ArrowUp") {
                  ke.preventDefault();
                  if (currentOpts.length) {
                    activeOptIdx = (activeOptIdx - 1 + currentOpts.length) % currentOpts.length;
                    syncActiveOpt();
                  }
                } else if (ke.key === "Enter") {
                  ke.preventDefault();
                  pickPerformerOption(currentOpts[activeOptIdx] || currentOpts[0]);
                } else if (ke.key === "Tab") {
                  ke.preventDefault();
                  finish();
                  stepPcRowCellEditor(tr, "performer", ke.shiftKey ? -1 : 1, { fieldOrder: rowStepOrder });
                } else if (ke.key === "Escape") {
                  ke.preventDefault();
                  ke.stopPropagation();
                  finish();
                }
              });
              inp.addEventListener("blur", () => setTimeout(() => { if (!done) finish(); }, 140));
              wrap.append(inp, drop);
              activeCell = { td: tdPerf, finish };
              tdPerf.replaceChildren(wrap);
              inp.focus();
              inp.select();
              renderOpts("");
            });
            tr.append(tdPerf);
          } else if (col.key === "seller") {
            const tdSel = node("td", formatShortFio(currentUserSeller) || "—", "repair-order-seller");
            if (currentUserSeller && currentUserSeller !== "—") tdSel.title = currentUserSeller;
            tr.append(tdSel);
          }
        }
        paintNums();
        tbody.append(tr);

        if (rowObj._openPicker) {
          delete rowObj._openPicker;
          openPickerFn = openNameEditorForRow;
        }
      });
      attachRepairOrderColumnResizers(tableEl, visibleCols, {
          globalWidths: getCachedGlobalFormLayout(activeLinesTab === "works" ? RO_WORK_COLS_KEY : RO_GOODS_COLS_KEY)?.widths || null,
          globalStretch: getCachedGlobalFormLayout(activeLinesTab === "works" ? RO_WORK_COLS_KEY : RO_GOODS_COLS_KEY)?.stretch || null,
        });
      scroll.replaceChildren(tableEl);
      syncTotals();
      if (openPickerFn) requestAnimationFrame(() => openPickerFn());
    };

    form.addEventListener("keydown", (ev) => {
      if (ev.key === "Delete" && selectedRows.size > 0 && !(ev.target instanceof Element && ev.target.closest("input, textarea, select"))) {
        ev.preventDefault();
        const list = activeLinesTab === "works" ? model.works : model.goods;
        deleteOrderRows(list.filter((r) => selectedRows.has(r)));
      }
    });

    const scanMatchesBar = node("div", undefined, "dg-scan-matches");
    scanMatchesBar.hidden = true;

    const addOrIncrementDraftProduct = (item) => {
      if (!item?.id) return;
      scanMatchesBar.hidden = true;
      scanMatchesBar.replaceChildren();
      activeLinesTab = "goods";
      const existing = model.goods.find((r) => r.productId === item.id);
      let targetRow = existing;
      if (existing) {
        existing.quantity = Math.round(((Number(existing.quantity) || 0) + 1) * 1000) / 1000;
        if (typeof item.stock === "number") existing.stock = item.stock;
        setBanner(`Отсканировано: «${existing.product}» — количество увеличено до ${qtyFmt.format(existing.quantity)}.`, "info");
      } else {
        targetRow = {
          productId: item.id,
          product: item.name || "",
          article: item.article || "",
          ...(typeof item.stock === "number" ? { stock: item.stock } : {}),
          quantity: 1,
          price: Number(item.price) || 0,
        };
        model.goods.unshift(targetRow);
        setBanner(`Добавлено по штрихкоду: «${targetRow.product}» (1 шт., ${money.format(targetRow.price)} ₽).`, "info");
      }
      selectedRows.clear();
      selectedRows.add(targetRow);
      anchorRow = targetRow;
      renderRows();
      draftBridge.notifyOrdersChange?.();
    };

    const lookupDraftBarcodeItems = async (code) => {
      try {
        const res = await fetch("/api/sales/rmk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ operation: "scanBarcode", barcode: code }),
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) {
          const payload = await res.json().catch(() => null);
          if (Array.isArray(payload?.items)) {
            return payload.items.map((it) => ({
              id: it.id,
              name: it.name || "",
              article: it.article || "",
              ...(typeof it.quantity === "number" ? { stock: it.quantity } : {}),
              price: Number(it.cardPrice || it.cashPrice) || 0,
            }));
          }
        }
      } catch {
        // Fallback to standard documents lookup below.
      }
      const { items } = await api(false, {
        operation: "lookup",
        field: "productId",
        partyId: model.partyId || "",
        query: code,
        date: model.date || localDate(),
        barcode: true,
      });
      return Array.isArray(items) ? items : [];
    };

    const draftScanQueue = [];
    let draftScanBusy = false;
    const drainDraftScanQueue = async () => {
      if (draftScanBusy || !form.isConnected || form.inert) return;
      draftScanBusy = true;
      try {
        while (draftScanQueue.length && form.isConnected && !form.inert) {
          const code = draftScanQueue.shift();
          setBanner(`Поиск по штрихкоду «${code}»…`, "info");
          try {
            const items = await lookupDraftBarcodeItems(code);
            if (!form.isConnected) return;
            if (items.length === 1) {
              addOrIncrementDraftProduct(items[0]);
            } else if (items.length > 1) {
              setBanner("", "info");
              scanMatchesBar.replaceChildren(
                node("span", `Найдено по штрихкоду «${code}»:`, "dg-scan-matches__label"),
                ...items.slice(0, 8).map((item) => {
                  const b = node("button", [item.name, item.article].filter(Boolean).join(" · "), "dg-btn dg-btn--outline");
                  b.type = "button";
                  b.onclick = () => addOrIncrementDraftProduct(item);
                  return b;
                }),
                (() => {
                  const cancel = node("button", "×", "dg-btn dg-btn--subtle");
                  cancel.type = "button";
                  cancel.onclick = () => { scanMatchesBar.hidden = true; scanMatchesBar.replaceChildren(); };
                  return cancel;
                })(),
              );
              scanMatchesBar.hidden = false;
            } else {
              playScanErrorSound();
              setBanner(`Товар со штрихкодом «${code}» не найден в 1С.`, "error");
            }
          } catch (error) {
            if (form.isConnected) {
              playScanErrorSound();
              setBanner(error?.message || "Ошибка поиска по штрихкоду.", "error");
            }
          }
        }
      } finally {
        draftScanBusy = false;
      }
    };

    draftScanner = createHidBarcodeScanner({
      isActive: () => (
        form.isConnected
        && !form.hidden
        && !form.closest("[hidden]")
        && !form.inert
        && !document.querySelector("dialog[open]")
      ),
      searchInput: () => lineSearchCtrl.input,
      isScannableInput: (el) => form.contains(el) && el.classList?.contains("dg-cell-input"),
      canScanWhenDialogOpen: () => false,
      onCancelInput: (el, prevVal) => {
        if (el === lineSearchCtrl.input) {
          lineSearchCtrl.input.value = prevVal ?? "";
          lineSearchCtrl.input.dispatchEvent(new Event("input", { bubbles: true }));
          return;
        }
        el.value = prevVal ?? "";
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.blur();
      },
      onScan: (code) => {
        if (draftScanQueue.length < 20) draftScanQueue.push(code);
        void drainDraftScanQueue();
      },
    });

    draftSelectAllShortcut = attachPcSelectAllShortcut({
      isActive: () => (
        form.isConnected
        && !form.hidden
        && !form.closest("[hidden]")
        && !form.inert
      ),
      onSelectAll: () => {
        const rows = [...rowMap.values()];
        if (!rows.length) return false;
        selectedRows.clear();
        for (const r of rows) selectedRows.add(r);
        anchorRow = rows[rows.length - 1];
        syncSelDom();
        return true;
      },
    });

    sectionWrap.append(tabsHost, tableBar, scanMatchesBar, scroll, footer);
    form.append(commands, banner, headerWrap, sectionWrap);
    renderRows();

    form.onsubmit = async (event) => {
      event.preventDefault();
      if (form.inert) return;
      if (!model.organizationId || !model.warehouseId) {
        extraFields.hidden = false;
        extraToggleBtn.setAttribute("aria-expanded", "true");
        extraToggleBtn.textContent = "▾ Доп. реквизиты";
        setBanner("Выберите организацию и склад в «Доп. реквизитах».", "error");
        return;
      }
      const goodsPayload = model.goods
        .filter((r) => r.productId)
        .map((r) => ({
          productId: r.productId,
          quantity: Number(r.quantity) || 1,
          price: Number(r.price) || 0,
          ...(r.performerId ? { performerId: r.performerId } : {}),
          ...(r.noWriteOff ? { noWriteOff: true } : {}),
          ...(r.noAccounting ? { noAccounting: true } : {}),
          ...(!r.noAccounting && Number(r.discountPercent) > 0 ? { discountPercent: Number(r.discountPercent) } : {}),
          ...(!r.noAccounting && Number(r.discountAmount) > 0 ? { discountAmount: Number(r.discountAmount) } : {}),
        }));
      const worksPayload = model.works
        .filter((r) => r.productId)
        .map((r) => ({
          productId: r.productId,
          quantity: Number(r.quantity) || 1,
          price: Number(r.price) || 0,
          ...(r.performerId ? { performerId: r.performerId } : {}),
        }));
      if (workOrder) {
        const missingWorkPerf = model.works.find((r) => r.productId && !r.performerId);
        if (missingWorkPerf) {
          if (activeLinesTab !== "works") {
            activeLinesTab = "works";
            renderRows();
          }
          setBanner(`Укажите исполнителя для работы «${missingWorkPerf.product || "без названия"}».`, "error");
          const targetTr = [...rowMap.entries()].find(([, r]) => r === missingWorkPerf)?.[0];
          const perfTd = targetTr?.querySelector('td[data-dg-edit-cell="performer"]');
          if (perfTd) requestAnimationFrame(() => triggerPcCellEdit(perfTd));
          return;
        }
      }

      const shouldPost = submitMode === "post" || submitMode === "postAndClose";
      setBanner(shouldPost ? "Проводим заказ в 1С…" : "Записываем в 1С…", "info");
      form.inert = true;
      submitButtons.forEach((b) => { b.disabled = true; });
      const postingOverlay = showDocPostingOverlay(form, {
        title: shouldPost
          ? (workOrder ? "Проведение заказ-наряда" : "Проведение заказа покупателя")
          : (workOrder ? "Запись заказ-наряда" : "Запись заказа покупателя"),
        subtitle: shouldPost ? "Создание и проведение в 1С…" : "Сохранение документа в 1С…",
      });
      const { date, partyId, organizationId, contractId, warehouseId, responsibleId, kindId, mechanic, phone, mileage, comment, cashPayment } = model;
      try {
        const result = await api(false, {
          operation: "create",
          date,
          partyId,
          organizationId,
          contractId,
          warehouseId,
          responsibleId,
          kindId,
          mechanic,
          phone,
          ...(mileage ? { mileage: Number(mileage) } : {}),
          ...(comment ? { comment } : {}),
          ...(workOrder ? { cashPayment: Boolean(cashPayment) } : {}),
          goods: goodsPayload,
          works: worksPayload,
          post: shouldPost,
          workOrder,
        });
        postingOverlay?.close();
        cleanupDraftResources();
        draftBridge.closeDraftTab(draftKey);
        if (submitMode === "postAndClose") {
          document.dispatchEvent(new Event("orders-updated"));
        } else {
          onCreated(result.documentId);
        }
      } catch (error) {
        postingOverlay?.close();
        form.inert = false;
        submitButtons.forEach((b) => { b.disabled = false; });
        setBanner(error?.message || "Не удалось создать заказ в 1С.", "error");
      }
    };

    draftBridge.openDraftTab({
      key: draftKey,
      title: titleText,
      fullTitle: titleText,
      subtitle: "Создание",
      documentType: workOrder ? "workOrder" : "order",
      el: form,
      isDirty: () => Boolean(model.partyId || model.responsibleId || model.goods.length || model.works.length),
      onClose: closeTab,
    });

    void loadOrderDefaults(model.date).then((defs) => {
      if (!form.isConnected || !defs) return;
      if (!model.organizationId && defs.organizationId) {
        orgPicker._setItem({ id: defs.organizationId, name: defs.organization || "" }, { silent: true });
      }
      if (!model.warehouseId && defs.warehouseId) {
        whPicker._setItem({ id: defs.warehouseId, name: defs.warehouse || "" }, { silent: true });
      }
      updateExtraSummary();
    });
    return;
  }

  const { dialog, body, message } = popup(titleText);
  const submit = button("Записать и открыть", null, true);
  submit.type = "submit";
  const fieldsEl = headerFields(false, model);
  body.append(fieldsEl, node("small", "После записи в 1С можно добавить позиции и провести заказ."), submit);
  void loadOrderDefaults(model.date).then((defs) => {
    if (dialog.isConnected) fieldsEl._applyDefaults(defs);
  });
  body.onsubmit = async event => {
    event.preventDefault();
    if (body.inert) return;
    message.textContent = "Записываем в 1С…";
    body.inert = true;
    const { date, partyId, organizationId, contractId, warehouseId, responsibleId, kindId, mechanic, phone } = model;
    try {
      const result = await api(false, { operation: "create", date, partyId, organizationId, contractId,
        warehouseId, responsibleId, kindId, mechanic, phone, workOrder });
      dialog.close();
      onCreated(result.documentId);
    } catch (error) { body.inert = false; message.textContent = error.message; }
  };
  dialog.showModal();
}

let desktopReceiptsBridge = null;

export function getDesktopReceipts() {
  return desktopReceiptsBridge?.getState() ?? { tabs: [], activeKey: null };
}
export function activateDesktopReceipt(key) {
  desktopReceiptsBridge?.activate(key);
}
export function closeDesktopReceipt(key) {
  return desktopReceiptsBridge ? desktopReceiptsBridge.close(key) : Promise.resolve(true);
}
export function mountDesktopReceiptInto(key, hostEl) {
  return desktopReceiptsBridge?.mountSplit?.(key, hostEl) ?? false;
}
export function unmountDesktopReceiptSplit() {
  desktopReceiptsBridge?.unmountSplit?.();
}
export function openRelatedDocsForDocument(documentId, title, options = {}) {
  return desktopReceiptsBridge?.openRelatedDocs?.(documentId, title, options);
}
export function getDesktopRelatedDocs() {
  return desktopReceiptsBridge?.getRelatedState?.() ?? { docs: [], activeKey: null };
}
export function activateDesktopRelatedDoc(key) {
  desktopReceiptsBridge?.activateRelated?.(key);
}
export function closeDesktopRelatedDoc(key) {
  return desktopReceiptsBridge ? (desktopReceiptsBridge.closeRelated?.(key) ?? Promise.resolve(true)) : Promise.resolve(true);
}
export function suspendActiveDesktopRelatedDoc() {
  desktopReceiptsBridge?.suspendRelated?.();
}
export function exitDesktopRelatedDocHost() {
  desktopReceiptsBridge?.exitRelatedHost?.();
}
export function openNewReceiptFromDraft(receiptDraft) {
  return desktopReceiptsBridge?.openReceiptFromDraft?.(receiptDraft);
}
export function openCustomerReturnFromOrder(baseDocumentId, options = {}) {
  return desktopReceiptsBridge?.openCustomerReturnFromOrder?.(baseDocumentId, options);
}
export function openReceiptDocument(receiptId) {
  return desktopReceiptsBridge?.openReceiptById?.(receiptId);
}
export function openPriceSettingDocument(priceDocId) {
  return desktopReceiptsBridge?.openPriceSettingById?.(priceDocId);
}

export function bootstrapReceipts(section) {
  const journal = node("div", undefined, "dg-shell dg-receipts");

  // Default period = last 7 days so history doesn't load everything at once
  const defaultPeriod = () => [localDay(-6), localDay(0)];
  const [initFrom, initTo] = defaultPeriod();
  const query = { query: "", warehouse: "", organization: "", from: initFrom, to: initTo, posted: "" };
  let loaded = false, pending, timer, offset = 0, stale = false;
  let hasMore = false, loadingMore = false, inTailMode = false;
  let loadedItems = [];
  let activePreviewId = "";
  let inspectorHoverTimer = null;
  let receiptDefaults = null;
  const openTabs = new Map();
  let activeTabKey = null;
  let newTabSeq = 0;
  const selectedIds = new Set();
  let lastSelectedId = "";
  const goodsCache = new Map();
  const relOrderGoodsCache = new Map();
  const openRelatedTabs = new Map();
  let activeRelatedTabKey = null;

  const getRelatedDocsState = () => {
    const docs = [];
    for (const entry of openRelatedTabs.values()) {
      docs.push(entry.getMeta());
    }
    return { docs, activeKey: activeRelatedTabKey };
  };
  const notifyRelatedTabsChanged = () => {
    window.dispatchEvent(new CustomEvent("dw-related-docs-changed", { detail: getRelatedDocsState() }));
  };
  const activateRelatedTab = (key, { forceRefresh = false } = {}) => {
    const host = document.getElementById("dw-related-host");
    const entry = openRelatedTabs.get(key);
    if (!host || !entry) return;
    if (activeRelatedTabKey && activeRelatedTabKey !== key) {
      openRelatedTabs.get(activeRelatedTabKey)?.deactivate?.();
    }
    activeRelatedTabKey = key;
    host.replaceChildren(entry.el);
    entry.activate?.({ forceRefresh });
    notifyRelatedTabsChanged();
  };
  const suspendRelatedTab = () => {
    if (activeRelatedTabKey) {
      openRelatedTabs.get(activeRelatedTabKey)?.deactivate?.();
    }
    activeRelatedTabKey = null;
  };
  const closeRelatedTab = (key) => {
    const entry = openRelatedTabs.get(key);
    if (!entry) return Promise.resolve(true);
    const wasActive = activeRelatedTabKey === key;
    entry.destroy?.();
    openRelatedTabs.delete(key);
    if (wasActive) {
      activeRelatedTabKey = null;
      const host = document.getElementById("dw-related-host");
      if (host) host.replaceChildren();
    }
    notifyRelatedTabsChanged();
    return Promise.resolve(true);
  };
  const exitRelatedHost = () => {
    for (const entry of openRelatedTabs.values()) {
      entry.destroy?.();
    }
    openRelatedTabs.clear();
    activeRelatedTabKey = null;
    const host = document.getElementById("dw-related-host");
    if (host) host.replaceChildren();
    notifyRelatedTabsChanged();
  };

  const isDesktopWorkspace = () => document.documentElement.classList.contains("desktop-workspace");
  const notifyTabsChanged = () => {
    document.dispatchEvent(new CustomEvent("dw-receipts-changed"));
  };
  const hasAnyDirtyTab = () => {
    for (const tab of openTabs.values()) {
      if (tab.isDirty()) return true;
    }
    return false;
  };
  let lastListLoadAt = 0;
  const triggerReceiptsListRefresh = () => {
    if (!journal.isConnected || pending || Date.now() - lastListLoadAt < 250) return;
    load();
  };
  let splitHost = null; // null | { hostEl: HTMLElement, key: string | null }
  const showList = (targetPane = null) => {
    if (splitHost && (targetPane === "split" || (targetPane === null && splitHost.key !== null && splitHost.key !== activeTabKey))) {
      if (splitHost.key && openTabs.has(splitHost.key)) {
        openTabs.get(splitHost.key).deactivate();
      }
      splitHost.key = null;
      if (splitHost.hostEl.firstElementChild !== journal) {
        splitHost.hostEl.replaceChildren(journal);
      }
      notifyTabsChanged();
      triggerReceiptsListRefresh();
      return;
    }
    if (splitHost && splitHost.key === null) {
      triggerReceiptsListRefresh();
      return;
    }
    if (activeTabKey && openTabs.has(activeTabKey)) {
      openTabs.get(activeTabKey).deactivate();
    }
    activeTabKey = null;
    if (section.firstElementChild !== journal) {
      section.replaceChildren(journal);
    }
    notifyTabsChanged();
    triggerReceiptsListRefresh();
  };
  const activateTab = (key, { forceMain = false, refresh = true } = {}) => {
    if (!key) {
      showList(forceMain ? "main" : null);
      return;
    }
    const tab = openTabs.get(key);
    if (!tab) return;
    if (splitHost && !forceMain) {
      if (splitHost.key === key) {
        tab.activate();
        if (refresh) tab.reloadFromServer?.();
        return;
      }
      if (activeTabKey !== key && splitHost.key === null) {
        closeContextMenu();
        closeGoodsPopover();
        splitHost.key = key;
        splitHost.hostEl.replaceChildren(tab.form);
        tab.activate();
        if (refresh) tab.reloadFromServer?.();
        notifyTabsChanged();
        return;
      }
    }
    if (activeTabKey && activeTabKey !== key && (!splitHost || splitHost.key !== activeTabKey) && openTabs.has(activeTabKey)) {
      openTabs.get(activeTabKey).deactivate();
    }
    closeContextMenu();
    closeGoodsPopover();
    activeTabKey = key;
    section.replaceChildren(tab.form);
    tab.activate();
    if (refresh) tab.reloadFromServer?.();
    notifyTabsChanged();
  };
  const mountSplit = (key, hostEl) => {
    if (!hostEl) return false;
    const normalizedKey = key ?? null;
    if (normalizedKey !== null && !openTabs.has(normalizedKey)) return false;
    if (splitHost && splitHost.key && splitHost.key !== normalizedKey && splitHost.key !== activeTabKey && openTabs.has(splitHost.key)) {
      openTabs.get(splitHost.key).deactivate();
    }
    splitHost = { hostEl, key: normalizedKey };
    if (normalizedKey === null) {
      hostEl.replaceChildren(journal);
      if (stale || !loaded) load();
    } else {
      const tab = openTabs.get(normalizedKey);
      hostEl.replaceChildren(tab.form);
      tab.activate();
      tab.reloadFromServer?.();
    }
    notifyTabsChanged();
    return true;
  };
  const unmountSplit = () => {
    if (!splitHost) return;
    const prev = splitHost;
    splitHost = null;
    if (prev.key && prev.key !== activeTabKey && openTabs.has(prev.key)) {
      openTabs.get(prev.key).deactivate();
    }
    prev.hostEl.replaceChildren();
    if (activeTabKey && openTabs.has(activeTabKey)) {
      const tab = openTabs.get(activeTabKey);
      if (section.firstElementChild !== tab.form) section.replaceChildren(tab.form);
      tab.activate();
    } else {
      activeTabKey = null;
      if (section.firstElementChild !== journal) section.replaceChildren(journal);
    }
    notifyTabsChanged();
  };
  const closeTab = async (key, force = false) => {
    const tab = openTabs.get(key);
    if (!tab) return true;
    if (!force && tab.isDirty()) {
      if (activeTabKey !== key && splitHost?.key !== key) activateTab(key);
      const confirmed = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: "Закрыть приходную накладную без сохранения изменений?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Остаться",
        danger: true,
      });
      if (!confirmed) return false;
    }
    tab.destroy();
    openTabs.delete(key);
    if (splitHost && splitHost.key === key) {
      splitHost.key = null;
      splitHost.hostEl.replaceChildren();
      if (activeTabKey !== null) {
        splitHost.hostEl.replaceChildren(journal);
        if (stale || !loaded) load();
      }
    }
    if (activeTabKey === key) {
      activeTabKey = null;
      if (!splitHost || splitHost.key !== null) {
        section.replaceChildren(journal);
        if (stale || !loaded) load();
      }
    }
    notifyTabsChanged();
    return true;
  };

  desktopReceiptsBridge = {
    getState() {
      const tabs = [];
      for (const tab of openTabs.values()) {
        tabs.push(tab.getMeta());
      }
      return { tabs, activeKey: activeTabKey, splitKey: splitHost ? splitHost.key : undefined };
    },
    activate(key) {
      activateTab(key, { forceMain: true });
    },
    close(key) {
      return closeTab(key, false);
    },
    mountSplit,
    unmountSplit,
    openRelatedDocs(docId, docTitle, options = {}) {
      return openRelatedDocsView(docId, docTitle, options);
    },
    getRelatedState: getRelatedDocsState,
    activateRelated: (key) => activateRelatedTab(key, { forceRefresh: true }),
    closeRelated: closeRelatedTab,
    suspendRelated: suspendRelatedTab,
    exitRelatedHost,
    openReceiptFromDraft(draft) {
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
      if (section.hidden) {
        document.getElementById("receipts-function-tab")?.click();
      }
      const normalizedRows = Array.isArray(draft?.rows)
        ? draft.rows.map((r) => ({
            ...r,
            service: Boolean(r?.service),
            line: Number.isInteger(r?.line) ? r.line : 0,
            discount: Number.isFinite(Number(r?.discount)) ? Number(r.discount) : 0,
          }))
        : [];
      const nowIso = localDate();
      edit({
        document: {
          editable: true,
          incomingNumber: "",
          incomingDate: nowIso.slice(0, 10),
          comment: "",
          upd: false,
          supplierOrderId: "",
          customerOrderId: "",
          operationName: "Поступление от поставщика",
          ...draft,
          date: nowIso,
          incomingDate: draft?.incomingDate || nowIso.slice(0, 10),
          rows: normalizedRows,
        },
      });
    },
    async openCustomerReturnFromOrder(baseDocumentId) {
      if (!baseDocumentId) return;
      try {
        const prepared = await api(false, { operation: "returnPrepare", baseDocumentId });
        edit({
          documentId: "",
          version: "",
          document: {
            ...prepared.document,
            operationKind: "customerReturn",
            operationName: prepared.document?.operationName || "Возврат от покупателя",
            editable: true,
            rows: Array.isArray(prepared.document?.rows)
              ? prepared.document.rows.map((r) => ({ ...r, maxReturnQty: Number(r.quantity) || 0 }))
              : [],
          },
        });
        document.dispatchEvent(new CustomEvent("dw-open-function", {
          detail: { key: "receipts", skipSectionRefresh: true },
        }));
        if (section.hidden) {
          document.getElementById("receipts-function-tab")?.click();
        }
      } catch (error) {
        await dgConfirmDialog({
          title: "Возврат от покупателя",
          text: error.message || "Не удалось подготовить возврат от покупателя.",
          confirmLabel: "Понятно",
          alertOnly: true,
        });
      }
    },
    openReceiptById(receiptId) {
      if (!receiptId) return;
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
      if (section.hidden) {
        document.getElementById("receipts-function-tab")?.click();
      }
      void load(false, receiptId);
    },
    openPriceSettingById(priceDocId) {
      if (!priceDocId) return;
      document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
      if (section.hidden) {
        document.getElementById("receipts-function-tab")?.click();
      }
      void openPriceSetting({ priceDocId });
    },
  };

  // --- 1. Top Command Bar (1C Precision Toolbar) ---
  const toolbar = node("header", undefined, "dg-toolbar");
  const toolLeft = node("div", undefined, "dg-toolbar__left");
  const toolRight = node("div", undefined, "dg-toolbar__right");

  const titleEl = node("h3", "Приходные накладные", "dg-toolbar__title");
  const createBtn = node("button", undefined, "dg-btn dg-btn--primary");
  createBtn.type = "button";
  createBtn.append(svgIcon(["M8 3.2v9.6", "M3.2 8h9.6"], "dg-btn__icon"), node("span", "Создать"));
  createBtn.onclick = () => { closeContextMenu(); closeGoodsPopover(); edit(); };

  let showExtraCols = false;
  try { showExtraCols = localStorage.getItem("autoservice.receipts.extraCols.v1") === "1"; } catch { /* ignore */ }
  const colsToggleBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  colsToggleBtn.type = "button";
  colsToggleBtn.setAttribute("aria-pressed", String(showExtraCols));
  colsToggleBtn.title = "Показать или скрыть колонки «Склад» и «Организация» в таблице";
  colsToggleBtn.append(svgIcon(["M2.5 3h11v10h-11Z", "M6.5 3v10", "M10 3v10"], "dg-btn__icon"), node("span", "Склад и орг."));

  const listPrintWrap = node("div", undefined, "dg-dropdown");
  const listPrintBtn = node("button", undefined, "dg-btn dg-btn--outline dg-print-btn");
  listPrintBtn.type = "button";
  listPrintBtn.title = "Печать";
  listPrintBtn.setAttribute("aria-label", "Печать");
  listPrintBtn.setAttribute("aria-haspopup", "menu");
  listPrintBtn.setAttribute("aria-expanded", "false");
  const listPrintImg = document.createElement("img");
  listPrintImg.src = "/printer.png";
  listPrintImg.alt = "";
  listPrintImg.width = 15;
  listPrintImg.height = 15;
  listPrintImg.className = "dg-print-btn__img";
  listPrintImg.setAttribute("aria-hidden", "true");
  listPrintBtn.append(listPrintImg, svgIcon(ICONS.chevronDown, "dg-btn__icon"));

  const listPrintMenu = node("div", undefined, "dg-dropdown__menu");
  listPrintMenu.setAttribute("role", "menu");
  listPrintMenu.hidden = true;
  const closeListPrintMenu = () => {
    listPrintMenu.hidden = true;
    listPrintBtn.setAttribute("aria-expanded", "false");
  };
  const listPrintLabelsItem = node("button", undefined, "dg-ctx-menu__item");
  listPrintLabelsItem.type = "button";
  listPrintLabelsItem.setAttribute("role", "menuitem");
  listPrintLabelsItem.append(
    svgIcon(ICONS.priceTag, "dg-ctx-menu__icon"),
    node("span", "Печать этикеток", "dg-ctx-menu__label"),
  );
  listPrintLabelsItem.onclick = () => {
    closeListPrintMenu();
    const selId = lastSelectedId || [...selectedIds][0];
    const selItem = selId ? loadedItems.find((it) => it.id === selId) : null;
    if (!selItem) {
      void dgConfirmDialog({
        title: "Печать этикеток",
        text: "Выберите приходную накладную в списке.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
      return;
    }
    void openLabelPrintingFromReceiptId(selItem.id, `Приходная накладная № ${selItem.number || ""}`);
  };
  listPrintMenu.append(listPrintLabelsItem);
  listPrintBtn.onclick = (e) => {
    e.stopPropagation();
    const nextOpen = listPrintMenu.hidden;
    closeContextMenu();
    listPrintMenu.hidden = !nextOpen;
    listPrintBtn.setAttribute("aria-expanded", String(nextOpen));
  };
  listPrintWrap.append(listPrintBtn, listPrintMenu);
  document.addEventListener("pointerdown", (e) => {
    if (!listPrintMenu.hidden && !listPrintWrap.contains(e.target)) closeListPrintMenu();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !listPrintMenu.hidden) closeListPrintMenu();
  }, true);

  toolLeft.append(titleEl, createBtn, listPrintWrap, colsToggleBtn);

  // Right side of toolbar: Search + Icon-only Refresh button (right of search)
  const searchCtrl = createToolbarSearch({
    placeholder: "Номер, № вх. документа или поставщик…",
    ariaLabel: "Поиск по приходным накладным",
    onInput: (value) => {
      query.query = value;
      syncFilterState();
      schedule();
    },
    onClear: () => {
      query.query = "";
      syncFilterState();
      load();
    },
  });
  const search = searchCtrl.input;
  const searchClear = searchCtrl.clearBtn;

  const moreMenuBtn = createMoreMenuButton({
    id: "dg-receipts-more",
    onRefresh: () => { goodsCache.clear(); load(); },
  });

  toolRight.append(searchCtrl.el, moreMenuBtn);
  toolbar.append(toolLeft, toolRight);

  // --- 2. Main Ledger Table (Warehouse Box + Status + ALL 1C Columns sortable by click) ---
  const columns = [
    { key: "items", label: "Быстрый просмотр товаров", width: 34, align: "center", iconHeader: "box", resizable: false, className: "dg-col-box" },
    { key: "status", label: "Проведение", width: 36, align: "center", iconHeader: "doc", resizable: false, className: "dg-col-status", sortable: true },
    { key: "date", label: "Дата", width: 104, className: "dg-col-date", sortable: true },
    { key: "incomingNumber", label: "№ вх. документа", width: 168, className: "dg-col-incoming", sortable: true },
    { key: "number", label: "Номер", width: 134, className: "dg-col-number", sortable: true },
    { key: "party", label: "Поставщик / Покупатель", className: "dg-col-party", sortable: true },
    { key: "warehouse", label: "Склад", width: 185, optional: true, className: "dg-col-warehouse", sortable: true },
    { key: "organization", label: "Организация", width: 140, optional: true, className: "dg-col-org", sortable: true },
    { key: "total", label: "Сумма", width: 128, align: "right", className: "dg-col-total", sortable: true },
  ];
  let receiptsSortKey = "date";
  let receiptsSortDir = "desc";
  let onReceiptsSort = () => {};
  const { tableEl: list, tbody, syncOptionalCols } = createDataGridTable("receipts", columns, "", {
    sortKey: receiptsSortKey,
    sortDirection: receiptsSortDir,
    onSort: (key, dir) => onReceiptsSort(key, dir),
  });
  syncOptionalCols(showExtraCols);

  colsToggleBtn.onclick = () => {
    showExtraCols = !showExtraCols;
    syncOptionalCols(showExtraCols);
    colsToggleBtn.setAttribute("aria-pressed", String(showExtraCols));
    colsToggleBtn.classList.toggle("is-active", showExtraCols);
    try { localStorage.setItem("autoservice.receipts.extraCols.v1", showExtraCols ? "1" : "0"); } catch { /* ignore */ }
  };
  colsToggleBtn.classList.toggle("is-active", showExtraCols);

  const scroll = node("div", undefined, "dg-scroll");
  const scrollLoader = node("div", "Загрузка следующих накладных…", "dg-scroll-loader");
  scrollLoader.hidden = true;
  const scrollSentinel = node("div", undefined, "dg-scroll-sentinel");
  scrollSentinel.setAttribute("aria-hidden", "true");
  scroll.append(list, scrollLoader, scrollSentinel);

  const status = node("div", "", "dg-banner");
  status.setAttribute("role", "status");

  // --- 3. Pinned Bottom Totals & Selection Bar (NO "Показать ещё" button) ---
  const listFooter = node("footer", undefined, "dg-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const countLabel = node("span", "Документов: 0", "dg-footer__count");
  const selChip = node("span", undefined, "dg-footer__sel");
  selChip.hidden = true;
  const selCountText = node("span");
  const selClearBtn = node("button", "Снять", "dg-footer__sel-clear");
  selClearBtn.type = "button";
  selClearBtn.onclick = () => clearSelection();
  selChip.append(selCountText, selClearBtn);
  const moreHint = node("span", "Листайте вниз для автоподгрузки", "dg-footer__hint");
  moreHint.hidden = true;
  footerLeft.append(countLabel, selChip, moreHint);

  const footerRight = node("div", undefined, "dg-footer__right");
  const selectAndScrollRow = (index, edge = "") => {
    if (!loadedItems.length) return;
    const clamped = Math.max(0, Math.min(loadedItems.length - 1, index));
    const item = loadedItems[clamped];
    const rowEl = rowById.get(item.id);
    selectedIds.clear();
    selectedIds.add(item.id);
    lastSelectedId = item.id;
    syncSelectionUI();
    renderInspector(item);
    if (edge === "start") scroll.scrollTop = 0;
    else if (edge === "end") scroll.scrollTop = scroll.scrollHeight;
    else rowEl?.scrollIntoView({ block: "nearest" });
    rowEl?.focus({ preventScroll: true });
    if (edge === "end" && hasMore) maybeLoadMore();
  };
  const stepNav = (delta) => {
    if (!loadedItems.length) return;
    const curIdx = lastSelectedId ? loadedItems.findIndex(x => x.id === lastSelectedId) : (delta > 0 ? -1 : loadedItems.length);
    selectAndScrollRow((curIdx < 0 ? 0 : curIdx) + delta);
  };
  const navClusterCtrl = createListNavCluster({
    onTop: () => {
      if (inTailMode) { void load(false, "", { selectEdge: "start" }); return; }
      selectAndScrollRow(0, "start");
    },
    onUp: () => stepNav(-1),
    onDown: () => stepNav(1),
    onEnd: () => {
      if (hasMore) { void load(false, "", { tail: true, selectEdge: "end" }); return; }
      selectAndScrollRow(loadedItems.length - 1, "end");
    },
  });
  navClusterCtrl.setDisabled(true);

  const sumLabel = node("span", "Итого по списку:", "dg-footer__sum-label");
  const sumValue = node("strong", "0,00 ₽", "dg-footer__sum-value");
  footerRight.append(navClusterCtrl.el, sumLabel, sumValue);
  listFooter.append(footerLeft, footerRight);

  const tablePane = node("div", undefined, "dg-table-pane");
  tablePane.append(status, scroll, listFooter);

  // --- 4. Right Draggable / Collapsible Filter & Inspector Rail ---
  const railCtrl = createCollapsibleFilterRail({
    storageKey: "autoservice.receipts.rail.v1",
    defaultWidth: 280,
    ariaLabel: "Фильтры и сведения",
  });
  const rail = railCtrl.rail;

  const schedule = () => { clearTimeout(timer); pending?.abort(); timer = setTimeout(load, 320); };

  // Period section with quick presets (default: 7 days)
  const periodGroup = node("section", undefined, "dg-rail-section");
  const periodHead = node("div", undefined, "dg-rail-section__head");
  const periodTitle = node("span", "Период", "dg-rail-section__title");
  const periodText = node("span", "", "dg-rail-section__meta");
  periodHead.append(periodTitle, periodText);

  const presetsRow = node("div", undefined, "dg-presets");
  const presetDefs = [
    { id: "all", label: "Всё", apply: () => ["", ""] },
    { id: "today", label: "Сегодня", apply: () => [localDay(0), localDay(0)] },
    { id: "week", label: "7 дн.", apply: () => [localDay(-6), localDay(0)] },
    { id: "month", label: "Месяц", apply: () => [monthStartDay(), localDay(0)] },
  ];
  const presetButtons = new Map();
  const fromInput = input("date", initFrom, value => { query.from = value; syncFilterState(); schedule(); });
  const toInput = input("date", initTo, value => { query.to = value; syncFilterState(); schedule(); });
  fromInput.setAttribute("aria-label", "Период с");
  toInput.setAttribute("aria-label", "Период по");

  for (const preset of presetDefs) {
    const btn = node("button", preset.label, "dg-preset");
    btn.type = "button";
    btn.dataset.dgPreset = preset.id;
    btn.onclick = () => {
      const [f, t] = preset.apply();
      query.from = fromInput.value = f;
      query.to = toInput.value = t;
      syncFilterState();
      load();
    };
    presetButtons.set(preset.id, btn);
    presetsRow.append(btn);
  }
  const dateRow = node("div", undefined, "dg-date-pair");
  dateRow.append(field("С", fromInput), field("По", toInput));
  periodGroup.append(periodHead, presetsRow, dateRow);

  // Filters section
  const filtersGroup = node("section", undefined, "dg-rail-section");
  const warehouseInput = input("search", "", value => { query.warehouse = value; syncFilterState(); schedule(); });
  warehouseInput.placeholder = "Все склады";
  const orgInput = input("search", "", value => { query.organization = value; syncFilterState(); schedule(); });
  orgInput.placeholder = "Все организации";

  const postedWrap = node("div", undefined, "dg-field-block");
  postedWrap.append(node("span", "Проведение", "dg-field-block__label"));
  const postedSeg = node("div", undefined, "dg-segmented");
  postedSeg.setAttribute("role", "group");
  postedSeg.setAttribute("aria-label", "Фильтр по проведению");
  const postedBtns = [];
  for (const [val, label] of [["", "Все"], ["yes", "Провед."], ["no", "Непров."]]) {
    const btn = node("button", label, "dg-segmented__btn");
    btn.type = "button";
    btn.dataset.value = val;
    btn.setAttribute("aria-pressed", String(val === ""));
    btn.onclick = () => {
      if (query.posted === val) return;
      query.posted = val;
      syncFilterState();
      load();
    };
    postedBtns.push(btn);
    postedSeg.append(btn);
  }
  postedWrap.append(postedSeg);

  const resetFiltersBtn = node("button", "Сбросить фильтры", "dg-btn dg-btn--subtle dg-rail-reset");
  resetFiltersBtn.type = "button";
  resetFiltersBtn.disabled = true;
  resetFiltersBtn.onclick = () => {
    const [defF, defT] = defaultPeriod();
    query.query = "";
    query.warehouse = "";
    query.organization = "";
    query.posted = "";
    query.from = defF;
    query.to = defT;
    search.value = "";
    searchClear.hidden = true;
    fromInput.value = defF;
    toInput.value = defT;
    warehouseInput.value = "";
    orgInput.value = "";
    syncFilterState();
    load();
  };
  filtersGroup.append(field("Склад", warehouseInput), field("Организация", orgInput), postedWrap, resetFiltersBtn);

  // Inspector Card ("Сведения о накладной" — 1C right-hand details panel)
  const inspector = node("section", undefined, "dg-inspector");
  const inspectorTitle = node("div", "Сведения о накладной", "dg-inspector__heading");
  const inspectorBody = node("div", undefined, "dg-inspector__body");
  inspector.append(inspectorTitle, inspectorBody);

  function renderInspector(item) {
    activePreviewId = item?.id || "";
    if (!item) {
      inspectorBody.replaceChildren(node("p", "Наведите на строку списка, чтобы увидеть склад, организацию и реквизиты документа.", "dg-inspector__empty"));
      return;
    }
    const frag = document.createDocumentFragment();
    const head = node("div", undefined, "dg-inspector__party-row");
    const statusText = item.deletionMark ? "На удаление" : item.posted ? "Проведена" : "Не проведена";
    const statusCls = item.deletionMark ? "dg-pill dg-pill--deleted" : item.posted ? "dg-pill dg-pill--posted" : "dg-pill dg-pill--draft";
    head.append(
      node("strong", item.party || "Без контрагента", "dg-inspector__party"),
      node("span", statusText, statusCls),
    );
    const dl = node("dl", undefined, "dg-inspector__dl");
    const addFact = (dt, dd, cls = "") => {
      const row = node("div", undefined, "dg-inspector__fact");
      row.append(node("dt", dt), node("dd", dd || "—", cls));
      dl.append(row);
    };
    addFact("Номер", `${item.number || "—"} от ${formatShortDate(item.date)}`);
    if (item.incomingNumber) addFact("Вх. документ", item.incomingNumber);
    addFact("Склад", item.warehouse);
    addFact("Организация", item.organization);
    addFact("Сумма", `${money.format(item.total)} ₽`, "dg-inspector__sum");
    if (item.posted && !item.deletionMark) {
      addFact("Цены", item.pricesSet === false ? "Не установлены" : "Установлены", item.pricesSet === false ? "dg-inspector__price-warn" : "dg-inspector__price-ok");
    }

    const openBtn = node("button", "Открыть накладную", "dg-btn dg-btn--outline dg-inspector__open");
    openBtn.type = "button";
    openBtn.onclick = () => load(false, item.id);

    frag.append(head, dl, openBtn);
    if (item.posted && !item.deletionMark && item.pricesSet === false) {
      const setPricesBtn = node("button", "Установить цены", "dg-btn dg-btn--warn dg-inspector__open");
      setPricesBtn.type = "button";
      setPricesBtn.onclick = () => { void startPriceSettingFromReceipt(item.id); };
      frag.append(setPricesBtn);
    }
    inspectorBody.replaceChildren(frag);
  }
  renderInspector(null);

  rail.append(periodGroup, filtersGroup, inspector);

  const grid = node("div", undefined, "dg-workspace");
  grid.append(tablePane, railCtrl.el);

  // --- 5. Quick Goods Preview Popover (Warehouse Box Hover / Click) ---
  const goodsPopover = node("div", undefined, "dg-goods-popover");
  goodsPopover.setAttribute("role", "region");
  goodsPopover.setAttribute("aria-label", "Товары в накладной");
  goodsPopover.hidden = true;
  const popHead = node("div", undefined, "dg-goods-popover__head");
  const popTitle = node("span", "", "dg-goods-popover__title");
  const popHeadActions = node("div", undefined, "dg-goods-popover__head-actions");
  const popCount = node("span", "", "dg-goods-popover__count");
  const popOpenBtn = node("button", "Открыть", "dg-goods-popover__open");
  popOpenBtn.type = "button";
  const popCloseBtn = node("button", "×", "dg-goods-popover__close");
  popCloseBtn.type = "button";
  popCloseBtn.setAttribute("aria-label", "Закрыть просмотр товаров");
  popHeadActions.append(popCount, popOpenBtn, popCloseBtn);
  popHead.append(popTitle, popHeadActions);
  const popBody = node("div", undefined, "dg-goods-popover__body");
  goodsPopover.append(popHead, popBody);

  // --- 6. 1C Right-Click Context Menu for Selected Rows ---
  const ctxMenu = node("div", undefined, "dg-ctx-menu");
  ctxMenu.setAttribute("role", "menu");
  ctxMenu.hidden = true;

  journal.append(toolbar, grid, goodsPopover, ctxMenu);
  section.append(journal);

  // --- Goods Popover Controller (delegated, 0 per-row listeners, cached) ---
  let popAbort = null;
  let popHoverOpenTimer = null;
  let popHoverCloseTimer = null;
  let popActiveId = "";
  let popPinnedId = "";
  let popAnchorRow = null;

  function positionGoodsPopover(rowEl) {
    if (!rowEl || !rowEl.isConnected) return;
    const rect = rowEl.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left + 8, window.innerWidth - 360));
    const maxW = Math.min(720, window.innerWidth - left - 16);
    goodsPopover.style.left = `${left}px`;
    goodsPopover.style.maxWidth = `${Math.max(320, maxW)}px`;
    goodsPopover.style.top = `${Math.min(rect.bottom + 2, window.innerHeight - 60)}px`;
    requestAnimationFrame(() => {
      if (goodsPopover.hidden || !rowEl.isConnected) return;
      const pr = goodsPopover.getBoundingClientRect();
      if (pr.bottom > window.innerHeight - 10) {
        const above = rect.top - pr.height - 2;
        if (above >= 8) goodsPopover.style.top = `${above}px`;
        else goodsPopover.style.top = `${Math.max(8, window.innerHeight - pr.height - 10)}px`;
      }
    });
  }

  function clearPopAnchorState() {
    if (popAnchorRow) {
      popAnchorRow.classList.remove("is-preview-open");
      const btn = popAnchorRow.querySelector(".dg-box-btn");
      if (btn) {
        btn.classList.remove("is-open");
        btn.setAttribute("aria-expanded", "false");
      }
      popAnchorRow = null;
    }
  }

  function closeGoodsPopover() {
    clearTimeout(popHoverOpenTimer);
    clearTimeout(popHoverCloseTimer);
    popAbort?.abort();
    popAbort = null;
    popActiveId = "";
    popPinnedId = "";
    goodsPopover.hidden = true;
    clearPopAnchorState();
  }

  popCloseBtn.onclick = () => closeGoodsPopover();
  popOpenBtn.onclick = () => {
    const id = popActiveId;
    closeGoodsPopover();
    if (id) load(false, id);
  };
  goodsPopover.addEventListener("mouseenter", () => { clearTimeout(popHoverCloseTimer); });
  goodsPopover.addEventListener("mouseleave", () => {
    if (popPinnedId) return;
    clearTimeout(popHoverCloseTimer);
    popHoverCloseTimer = setTimeout(() => closeGoodsPopover(), 180);
  });

  function renderPopoverRows(rows) {
    if (!rows.length) {
      popCount.textContent = "0 поз.";
      popBody.replaceChildren(node("div", "В накладной нет товаров и услуг.", "dg-goods-popover__state"));
      return;
    }
    popCount.textContent = `Позиций: ${rows.length}`;
    const ul = node("ul", undefined, "dg-goods-popover__list");
    const frag = document.createDocumentFragment();
    for (const r of rows) {
      const li = node("li", undefined, "dg-goods-popover__item");
      const art = node("span", r.article || "—", "dg-goods-popover__art");
      const nameSpan = node("span", undefined, "dg-goods-popover__name");
      if (r.service) nameSpan.append(node("span", "Услуга", "dg-goods-popover__tag"));
      if (r.productId && !r.service) {
        const cardBtn = productCardButton(
          { id: r.productId, name: r.name || "Без наименования", article: r.article || "" },
          catalogueUrl({ id: r.productId }),
          () => { closeGoodsPopover(); return null; },
        );
        cardBtn.classList.add("dg-product-link");
        nameSpan.append(cardBtn);
      } else {
        nameSpan.append(document.createTextNode(r.name || "Без наименования"));
      }
      const qty = node("span", `${qtyFmt.format(Number(r.quantity) || 0)} шт.`, "dg-goods-popover__qty");
      li.append(art, nameSpan, qty);
      frag.append(li);
    }
    ul.append(frag);
    popBody.replaceChildren(ul);
  }

  async function showGoodsPopover(rowEl, item, pin = false) {
    clearTimeout(popHoverOpenTimer);
    clearTimeout(popHoverCloseTimer);
    closeContextMenu();
    if (pin && popPinnedId === item.id && !goodsPopover.hidden) {
      closeGoodsPopover();
      return;
    }
    clearPopAnchorState();
    popAnchorRow = rowEl;
    popAnchorRow.classList.add("is-preview-open");
    const boxBtn = rowEl.querySelector(".dg-box-btn");
    if (boxBtn) {
      boxBtn.classList.add("is-open");
      boxBtn.setAttribute("aria-expanded", "true");
    }
    popActiveId = item.id;
    if (pin) popPinnedId = item.id;
    popCloseBtn.hidden = !pin;
    popTitle.textContent = [item.number || "Накладная", item.party].filter(Boolean).join(" · ");
    goodsPopover.hidden = false;
    positionGoodsPopover(rowEl);

    const cached = goodsCache.get(item.id);
    if (cached) {
      renderPopoverRows(cached);
      positionGoodsPopover(rowEl);
      return;
    }

    popAbort?.abort();
    const controller = popAbort = new AbortController();
    popCount.textContent = "";
    popBody.replaceChildren(node("div", "Загрузка состава товаров из 1С…", "dg-goods-popover__state"));
    try {
      const res = await api(true, { operation: "get", documentId: item.id }, controller.signal);
      if (controller.signal.aborted) return;
      const rows = Array.isArray(res?.document?.rows) ? res.document.rows : [];
      goodsCache.set(item.id, rows);
      if (popActiveId === item.id && !goodsPopover.hidden) {
        renderPopoverRows(rows);
        positionGoodsPopover(rowEl);
      }
    } catch (error) {
      if (!controller.signal.aborted && popActiveId === item.id) {
        popBody.replaceChildren(node("div", error.message || "Не удалось загрузить состав.", "dg-goods-popover__state is-error"));
      }
    }
  }

  // --- Selection & Right-Click Context Menu ---
  const rowById = new Map();
  const itemByRow = new WeakMap();

  function syncSelectionUI() {
    for (const [id, tr] of rowById) {
      tr.classList.toggle("is-selected", selectedIds.has(id));
      tr.setAttribute("aria-selected", String(selectedIds.has(id)));
    }
    selChip.hidden = true;
  }

  function clearSelection() {
    selectedIds.clear();
    lastSelectedId = "";
    syncSelectionUI();
  }

  function closeContextMenu() {
    ctxMenu.hidden = true;
    ctxMenu.replaceChildren();
  }

  async function runBatchAction(action, ids) {
    closeContextMenu();
    closeGoodsPopover();
    if (!ids.length) return;
    const actionLabels = {
      post: "Проведение накладных в 1С…",
      unpost: "Отмена проведения в 1С…",
      toggleDeletionMark: "Изменение пометки удаления в 1С…",
    };
    status.textContent = actionLabels[action] || "Выполнение операции в 1С…";
    status.dataset.tone = "loading";
    try {
      const res = await api(true, { operation: "batchAction", command: action, documentIds: ids });
      const updatedList = Array.isArray(res.updated) ? res.updated : [];
      const errList = Array.isArray(res.errors) ? res.errors : [];
      for (const u of updatedList) {
        goodsCache.delete(u.id);
        const item = loadedItems.find(x => x.id === u.id);
        if (item) {
          item.posted = Boolean(u.posted);
          item.deletionMark = Boolean(u.deletionMark);
        }
        const tr = rowById.get(u.id);
        if (tr && item) updateReceiptRowVisuals(tr, item);
        if (activePreviewId === u.id && item) renderInspector(item);
      }
      if (updatedList.length) {
        window.dispatchEvent(new CustomEvent("aggregator-nomenclature-stock-changed", {
          detail: { source: "receipt-batch", documentIds: updatedList.map((u) => u.id) },
        }));
      }
      if (errList.length) {
        const firstErr = errList[0];
        const prefix = updatedList.length ? `Выполнено: ${updatedList.length}. ` : "";
        status.textContent = `${prefix}Ошибка (${firstErr.number || "документ"}): ${firstErr.message}`;
        status.dataset.tone = "error";
      } else {
        const okLabels = {
          post: updatedList.length === 1 ? "Накладная проведена." : `Проведено накладных: ${updatedList.length}.`,
          unpost: updatedList.length === 1 ? "Проведение отменено." : `Отменено проведение: ${updatedList.length}.`,
          toggleDeletionMark: updatedList.length === 1
            ? (updatedList[0].deletionMark ? "Накладная помечена на удаление." : "Пометка удаления снята.")
            : `Обновлено накладных: ${updatedList.length}.`,
        };
        status.textContent = okLabels[action] || "Готово.";
        status.dataset.tone = "success";
      }
    } catch (error) {
      status.textContent = error.message || "Не удалось выполнить операцию в 1С.";
      status.dataset.tone = "error";
    }
  }

  function openContextMenu(event, rowEl, item, clickedCell) {
    event.preventDefault();
    event.stopPropagation();
    closeGoodsPopover();

    if (!selectedIds.has(item.id)) {
      selectedIds.clear();
      selectedIds.add(item.id);
      lastSelectedId = item.id;
      syncSelectionUI();
    }
    const ids = [...selectedIds];
    const items = ids.map(id => loadedItems.find(x => x.id === id)).filter(Boolean);
    const countSuffix = items.length > 1 ? ` (${items.length})` : "";

    ctxMenu.replaceChildren();
    if (items.length > 1) {
      ctxMenu.append(node("div", `Выбрано накладных: ${items.length}`, "dg-ctx-menu__head"));
    }

    const addItem = ({ label, kbd, icon, cls = "", disabled = false, onClick }) => {
      const btn = node("button", undefined, cls ? `dg-ctx-menu__item ${cls}` : "dg-ctx-menu__item");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.disabled = disabled;
      if (icon) btn.append(svgIcon(icon, "dg-ctx-menu__icon"));
      btn.append(node("span", label, "dg-ctx-menu__label"));
      if (kbd) btn.append(node("span", kbd, "dg-ctx-menu__kbd"));
      btn.onclick = () => {
        closeContextMenu();
        onClick();
      };
      ctxMenu.append(btn);
    };
    const addSep = () => ctxMenu.append(node("div", undefined, "dg-ctx-menu__sep"));

    addItem({
      label: "Создать",
      kbd: "Ins",
      icon: ["M8 3.2v9.6", "M3.2 8h9.6"],
      onClick: () => edit(),
    });
    addItem({
      label: "Изменить",
      kbd: "F2",
      icon: ["M11.6 2.4l2 2-7.8 7.8-2.6.6.6-2.6 7.8-7.8Z"],
      disabled: items.length !== 1,
      onClick: () => load(false, item.id),
    });

    const allDeleted = items.every(x => x.deletionMark);
    const delLabel = items.length === 1
      ? (item.deletionMark ? "Снять пометку удаления" : "Пометить на удаление")
      : (allDeleted ? `Снять пометку удаления${countSuffix}` : `Пометить на удаление / Снять пометку${countSuffix}`);
    addItem({
      label: delLabel,
      kbd: "Del",
      cls: "is-danger",
      icon: [...DOC_ICON_PATHS, "M5.8 8.2l4.4 4.4", "M10.2 8.2l-4.4 4.4"],
      onClick: () => runBatchAction("toggleDeletionMark", ids),
    });

    addSep();

    const canPost = items.some(x => !x.posted && !x.deletionMark);
    const canUnpost = items.some(x => x.posted);
    addItem({
      label: `Провести${countSuffix}`,
      cls: "is-post",
      icon: [...DOC_ICON_PATHS, "M5.5 9.6l1.7 1.7 3.6-3.8"],
      disabled: !canPost,
      onClick: () => runBatchAction("post", ids),
    });
    addItem({
      label: `Отменить проведение${countSuffix}`,
      cls: "is-unpost",
      icon: [...DOC_ICON_PATHS, "M10.4 9.5H6.2l1.8-1.8", "M6.2 9.5l1.8 1.8"],
      disabled: !canUnpost,
      onClick: () => runBatchAction("unpost", ids),
    });

    if (items.length === 1 && !item.deletionMark) {
      addSep();
      addItem({
        label: "Печать этикеток",
        icon: ICONS.printer,
        onClick: () => { void openLabelPrintingFromReceiptId(item.id, `Приходная накладная № ${item.number || ""}`); },
      });
      addItem({
        label: "Создать на основании → Установка цен",
        icon: ["M2.5 8.5 8.5 2.5h5v5l-6 6Z", "M10.5 5.5h.01"],
        onClick: () => { void startPriceSettingFromReceipt(item.id); },
      });
      addItem({
        label: "Связанные документы",
        icon: ["M3 3h4v3H3Z", "M9 6.5h4v3H9Z", "M9 11h4v3H9Z", "M5 6v6.5h4", "M5 8h4"],
        onClick: () => { void openRelatedDocsView(item.id, `Приходная накладная № ${item.number || ""}`); },
      });
    }

    // Quick find & copy from clicked cell
    const colKey = clickedCell?.dataset?.dgCell || "";
    const cellValue = (colKey === "incomingNumber" ? item.incomingNumber
      : colKey === "number" ? item.number
        : colKey === "party" ? item.party
          : colKey === "warehouse" ? item.warehouse
            : colKey === "organization" ? item.organization : "").trim();
    const copyValue = (clickedCell?.textContent || "").trim();

    if (cellValue || (copyValue && copyValue !== "—")) {
      addSep();
      if (cellValue && ["incomingNumber", "number", "party"].includes(colKey)) {
        const colName = colKey === "incomingNumber" ? "№ вх. документа" : colKey === "number" ? "Номер" : "Поставщик";
        const shortVal = cellValue.length > 22 ? `${cellValue.slice(0, 22)}…` : cellValue;
        addItem({
          label: `Найти: ${colName} — ${shortVal}`,
          icon: ["M7.2 12.2a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z", "M13.8 13.8l-3-3"],
          onClick: () => {
            search.value = cellValue;
            query.query = cellValue;
            searchClear.hidden = false;
            syncFilterState();
            load();
          },
        });
      }
      if (copyValue && copyValue !== "—") {
        addItem({
          label: "Копировать",
          kbd: "Ctrl+C",
          icon: ["M5.5 5.5h7.5v8.5h-7.5Z", "M3 10.5V3h7.5"],
          onClick: () => { void copyText(copyValue); },
        });
      }
    }

    ctxMenu.hidden = false;
    ctxMenu.style.left = `${event.clientX}px`;
    ctxMenu.style.top = `${event.clientY}px`;
    const rect = ctxMenu.getBoundingClientRect();
    const clampedX = Math.max(8, Math.min(event.clientX, window.innerWidth - rect.width - 8));
    const clampedY = Math.max(8, Math.min(event.clientY, window.innerHeight - rect.height - 8));
    ctxMenu.style.left = `${clampedX}px`;
    ctxMenu.style.top = `${clampedY}px`;
  }

  // Global dismissal for popover & context menu
  document.addEventListener("pointerdown", (event) => {
    if (!ctxMenu.hidden && !ctxMenu.contains(event.target)) closeContextMenu();
    if (!goodsPopover.hidden && !goodsPopover.contains(event.target) && !event.target.closest?.(".dg-box-btn")) {
      closeGoodsPopover();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (!journal.isConnected) return;
    if (event.key === "Escape") {
      if (!ctxMenu.hidden) { event.preventDefault(); closeContextMenu(); return; }
      if (!goodsPopover.hidden) { event.preventDefault(); closeGoodsPopover(); return; }
      if (selectedIds.size > 0) { clearSelection(); return; }
    }
    const targetTag = event.target?.tagName;
    if (targetTag === "INPUT" || targetTag === "TEXTAREA" || targetTag === "SELECT") return;
    if (event.key === "Delete" && selectedIds.size > 0) {
      event.preventDefault();
      void runBatchAction("toggleDeletionMark", [...selectedIds]);
    } else if (event.key === "Insert") {
      event.preventDefault();
      closeContextMenu();
      closeGoodsPopover();
      edit();
    }
  });
  scroll.addEventListener("scroll", () => {
    if (!ctxMenu.hidden) closeContextMenu();
    if (!goodsPopover.hidden && !popPinnedId) closeGoodsPopover();
    maybeLoadMore();
  }, { passive: true });
  window.addEventListener("blur", () => closeContextMenu());

  // --- Filter & Footer Helpers ---
  function syncFilterState() {
    const [defFrom, defTo] = defaultPeriod();
    const isCustomPeriod = query.from !== defFrom || query.to !== defTo;
    const activeCount = [isCustomPeriod, query.warehouse, query.organization, query.posted].filter(Boolean).length;
    railCtrl.setActiveCount(activeCount);
    resetFiltersBtn.disabled = activeCount === 0 && !query.query;

    const today = localDay(0);
    const week = localDay(-6);
    const mStart = monthStartDay();
    let matchedPreset = "";
    if (!query.from && !query.to) matchedPreset = "all";
    else if (query.from === today && query.to === today) matchedPreset = "today";
    else if (query.from === week && query.to === today) matchedPreset = "week";
    else if (query.from === mStart && query.to === today) matchedPreset = "month";

    for (const [id, btn] of presetButtons) {
      btn.classList.toggle("is-active", id === matchedPreset);
      btn.setAttribute("aria-pressed", String(id === matchedPreset));
    }
    if (!query.from && !query.to) periodText.textContent = "За всё время";
    else if (query.from && query.to) periodText.textContent = `${formatShortDate(query.from)} – ${formatShortDate(query.to)}`;
    else if (query.from) periodText.textContent = `с ${formatShortDate(query.from)}`;
    else periodText.textContent = `по ${formatShortDate(query.to)}`;

    for (const btn of postedBtns) {
      const on = btn.dataset.value === query.posted;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  }
  syncFilterState();

  function updateFooterStats() {
    countLabel.textContent = inTailMode
      ? `Конец списка (последние ${loadedItems.length.toLocaleString("ru-RU")})`
      : `Документов: ${loadedItems.length.toLocaleString("ru-RU")}`;
    let minor = 0;
    for (const item of loadedItems) minor += Math.round((Number(item.total) || 0) * 100);
    sumValue.textContent = `${money.format(minor / 100)} ₽`;
    moreHint.hidden = !hasMore && !inTailMode;
    moreHint.textContent = inTailMode ? "Показан конец списка · нажмите ⇤ для возврата в начало" : "Листайте вниз для автоподгрузки";
    navClusterCtrl.setDisabled(loadedItems.length === 0);
  }

  function updateReceiptRowVisuals(row, item) {
    row.className = "dg-row"
      + (item.deletionMark ? " is-deleted" : item.posted ? " is-posted" : " is-draft")
      + (selectedIds.has(item.id) ? " is-selected" : "");
    row.title = item.deletionMark
      ? "Помечена на удаление — двойной клик для просмотра, ПКМ для снятия пометки"
      : item.posted ? "Проведена — двойной клик для открытия" : "Не проведена — двойной клик для открытия";
    const statusCell = row.cells[1];
    if (statusCell) statusCell.replaceChildren(postedStatusIcon(item.posted, item.deletionMark));
  }

  // --- Delegated Row Hover, Focus, Click, DblClick, Box-Hover & Context Menu ---
  const scheduleRowInspect = (item, immediate = false) => {
    if (!item || item.id === activePreviewId) return;
    clearTimeout(inspectorHoverTimer);
    if (immediate) {
      renderInspector(item);
      return;
    }
    inspectorHoverTimer = setTimeout(() => {
      if (item.id !== activePreviewId) renderInspector(item);
    }, 90);
  };
  tbody.addEventListener("mouseover", (event) => {
    const tr = event.target.closest("tr[data-receipt-id]");
    if (tr) {
      const item = itemByRow.get(tr);
      if (item) scheduleRowInspect(item, false);
    }
    const boxBtn = event.target.closest(".dg-box-btn");
    if (boxBtn) {
      clearTimeout(popHoverCloseTimer);
      const trBox = boxBtn.closest("tr[data-receipt-id]");
      const item = trBox && itemByRow.get(trBox);
      if (item && (!popPinnedId || popPinnedId === item.id)) {
        if (popActiveId === item.id && !goodsPopover.hidden) return;
        clearTimeout(popHoverOpenTimer);
        const delay = goodsCache.has(item.id) ? 70 : 160;
        popHoverOpenTimer = setTimeout(() => { void showGoodsPopover(trBox, item, false); }, delay);
      }
    }
  });
  tbody.addEventListener("mouseout", (event) => {
    const boxBtn = event.target.closest(".dg-box-btn");
    if (!boxBtn) return;
    if (boxBtn.contains(event.relatedTarget)) return;
    clearTimeout(popHoverOpenTimer);
    if (popPinnedId) return;
    clearTimeout(popHoverCloseTimer);
    popHoverCloseTimer = setTimeout(() => closeGoodsPopover(), 210);
  });
  tbody.addEventListener("focusin", (event) => {
    const tr = event.target.closest("tr[data-receipt-id]");
    if (!tr) return;
    const item = itemByRow.get(tr);
    if (item) scheduleRowInspect(item, true);
  });
  tbody.addEventListener("click", (event) => {
    const tr = event.target.closest("tr[data-receipt-id]");
    if (!tr) return;
    const item = itemByRow.get(tr);
    if (!item) return;
    if (event.target.closest(".dg-box-btn")) {
      event.stopPropagation();
      event.preventDefault();
      void showGoodsPopover(tr, item, true);
      return;
    }
    const res = applyPcRowSelectionClick(event, {
      key: item.id,
      orderedKeys: loadedItems.map((x) => x.id),
      selectedSet: selectedIds,
      anchorKey: lastSelectedId,
    });
    if (res.textSelected) return;
    lastSelectedId = res.anchorKey;
    syncSelectionUI();
    scheduleRowInspect(item, true);
  });
  tbody.addEventListener("dblclick", (event) => {
    if (event.target.closest(".dg-box-btn")) return;
    const tr = event.target.closest("tr[data-receipt-id]");
    if (!tr) return;
    const item = itemByRow.get(tr);
    if (!item) return;
    window.getSelection?.()?.removeAllRanges?.();
    void load(false, item.id);
  });
  tbody.addEventListener("contextmenu", (event) => {
    const tr = event.target.closest("tr[data-receipt-id]");
    if (!tr) return;
    const item = itemByRow.get(tr);
    if (!item) return;
    const td = event.target.closest("td");
    openContextMenu(event, tr, item, td);
  });
  attachPcListKeyboardNav({
    isActive: () => journal.isConnected && !journal.hidden && !journal.closest("[hidden]") && !activeTabKey,
    moveSelection: (dir) => {
      if (dir === "down") stepNav(1);
      else if (dir === "up") stepNav(-1);
      else if (dir === "top") {
        if (inTailMode) { inTailMode = false; void load(false, "", { selectEdge: "start" }); return; }
        selectAndScrollRow(0, "start");
      } else if (dir === "end") {
        if (hasMore) { void load(false, "", { tail: true, selectEdge: "end" }); return; }
        selectAndScrollRow(loadedItems.length - 1, "end");
      }
    },
    openSelected: () => {
      const id = lastSelectedId || [...selectedIds][0];
      if (!id) return false;
      load(false, id);
      return true;
    },
    onDelete: () => {
      if (!selectedIds.size) return false;
      void runBatchAction("toggleDeletionMark", [...selectedIds]);
      return true;
    },
    onSelectAll: () => {
      if (!loadedItems.length) return false;
      selectedIds.clear();
      for (const it of loadedItems) selectedIds.add(it.id);
      lastSelectedId = loadedItems[loadedItems.length - 1].id;
      syncSelectionUI();
      return true;
    },
  });

  // --- Infinite Scroll (Auto-load next page like Nomenclature) ---
  function maybeLoadMore() {
    if (!hasMore || loadingMore || pending || !loaded || offset === 0 || !journal.isConnected) return;
    const sRect = scrollSentinel.getBoundingClientRect();
    const rRect = scroll.getBoundingClientRect();
    if (rRect.height > 0 && sRect.top <= rRect.bottom + 240) {
      void load(true);
    }
  }
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) maybeLoadMore();
    }, { root: scroll, rootMargin: "240px 0px" }).observe(scrollSentinel);
  }

  async function load(append = false, documentId = "", opts = {}) {
    const jumpTail = Boolean(opts.tail);
    const selectEdge = opts.selectEdge || "";
    if (documentId && openTabs.has(documentId)) {
      activateTab(documentId);
      return;
    }
    if (append && (loadingMore || !hasMore || pending || inTailMode)) return;
    clearTimeout(timer);
    clearTimeout(inspectorHoverTimer);
    if (!append) {
      pending?.abort();
      closeContextMenu();
      closeGoodsPopover();
    }
    const controller = pending = new AbortController();
    if (!append && !documentId) lastListLoadAt = Date.now();
    if (append) {
      loadingMore = true;
      scrollLoader.hidden = false;
    } else {
      status.textContent = documentId ? "Открываем накладную из 1С…" : (jumpTail ? "Переход в конец списка…" : "Загрузка из 1С…");
      status.dataset.tone = "loading";
    }
    moreMenuBtn.setRefreshDisabled(true);
    const loadingOverlay = documentId
      ? showDocLoadingOverlay(journal, {
        title: "Открытие приходной накладной",
        subtitle: "Загрузка документа из 1С…",
      })
      : null;
    try {
      const payload = documentId
        ? { operation: "get", documentId }
        : { operation: "list", ...query, offset: append ? offset : 0, ...(jumpTail ? { tail: true } : {}) };
      const [result, lockSession] = documentId
        ? await Promise.all([
            api(true, payload, controller.signal),
            acquireDocumentLock({ documentType: "receipt", documentId }),
          ])
        : [await api(true, payload, controller.signal), null];
      if (controller.signal.aborted) {
        lockSession?.release();
        return;
      }
      if (!append) {
        status.textContent = "";
        delete status.dataset.tone;
      }
      if (documentId) {
        if (Array.isArray(result?.document?.rows)) goodsCache.set(documentId, result.document.rows);
        edit(result, "", null, lockSession);
        return;
      }
      loaded = true;
      stale = false;
      if (result.defaults && typeof result.defaults === "object") {
        receiptDefaults = result.defaults;
      }
      if (!append) {
        inTailMode = jumpTail;
        tbody.replaceChildren();
        rowById.clear();
        loadedItems = [];
        selectedIds.clear();
        lastSelectedId = "";
        offset = 0;
        scroll.scrollTop = 0;
      }
      const buildReceiptRow = (item, todayIso) => {
        const row = document.createElement("tr");
        row.tabIndex = 0;
        row.dataset.receiptId = item.id;
        rowById.set(item.id, row);
        itemByRow.set(row, item);

        // Col 0: Warehouse box icon (quick goods preview on hover or click)
        const cBox = row.insertCell();
        cBox.className = "dg-col-box dg-align-center";
        const boxBtn = node("button", undefined, "dg-box-btn");
        boxBtn.type = "button";
        boxBtn.setAttribute("aria-label", `Товары накладной ${item.number || ""}`.trim());
        boxBtn.setAttribute("aria-expanded", "false");
        boxBtn.title = "Наведите или нажмите, чтобы посмотреть товары";
        boxBtn.append(svgIcon(BOX_ICON_PATHS, "dg-box-svg"));
        cBox.append(boxBtn);

        // Col 1: Posted / Unposted / Deleted status icon
        const cStatus = row.insertCell();
        cStatus.className = "dg-col-status dg-align-center";
        cStatus.append(postedStatusIcon(item.posted, item.deletionMark));

        const cDate = row.insertCell();
        cDate.className = "dg-col-date";
        cDate.dataset.dgCell = "date";
        cDate.textContent = formatLedgerDate(item.date, todayIso);
        if (item.date) {
          cDate.title = item.date.length >= 16
            ? `${formatShortDate(item.date)} ${item.date.slice(11, 16)}`
            : formatShortDate(item.date);
        }

        const cIncoming = row.insertCell();
        cIncoming.className = "dg-col-incoming";
        cIncoming.dataset.dgCell = "incomingNumber";
        if (item.incomingNumber) {
          cIncoming.textContent = item.incomingNumber;
          cIncoming.title = item.incomingNumber;
        } else {
          cIncoming.append(node("span", "—", "dg-empty-cell"));
        }

        const cNum = row.insertCell();
        cNum.className = "dg-col-number";
        cNum.dataset.dgCell = "number";
        cNum.textContent = item.number || "—";

        const cParty = row.insertCell();
        cParty.className = "dg-col-party";
        cParty.dataset.dgCell = "party";
        cParty.title = item.party || "";
        if (item.posted && !item.deletionMark && item.pricesSet === false) {
          const wrap = node("span", undefined, "dg-party-cell-wrap");
          const badge = node("span", "Нет цен", "dg-price-warn-badge");
          badge.title = "Цены по этой приходной ещё не установлены — откройте накладную или нажмите ПКМ → Установка цен";
          wrap.append(node("span", item.party || "—", "dg-party-cell-text"), badge);
          cParty.append(wrap);
        } else {
          cParty.textContent = item.party || "—";
        }

        const cWh = row.insertCell();
        cWh.className = "dg-col-warehouse";
        cWh.dataset.dgCell = "warehouse";
        cWh.dataset.dgOptional = "1";
        cWh.textContent = item.warehouse || "—";
        cWh.title = item.warehouse || "";

        const cOrg = row.insertCell();
        cOrg.className = "dg-col-org";
        cOrg.dataset.dgCell = "organization";
        cOrg.dataset.dgOptional = "1";
        cOrg.textContent = item.organization || "—";
        cOrg.title = item.organization || "";

        const cSum = row.insertCell();
        cSum.className = "dg-col-total dg-align-right";
        cSum.dataset.dgCell = "total";
        cSum.textContent = money.format(item.total);

        updateReceiptRowVisuals(row, item);
        return row;
      };
      const sortLoadedReceipts = (key, dir) => {
        receiptsSortKey = key;
        receiptsSortDir = dir;
        if (!loadedItems.length) return;
        const val = (it) => (
          key === "total" ? (Number(it.total) || 0)
            : key === "status" ? (it.deletionMark ? 0 : it.posted ? 2 : 1)
              : (it[key] || "")
        );
        loadedItems.sort((a, b) => compareGridValues(val(a), val(b), dir));
        const todayNow = localDay(0);
        const sortedFrag = document.createDocumentFragment();
        rowById.clear();
        for (const it of loadedItems) sortedFrag.append(buildReceiptRow(it, todayNow));
        tbody.replaceChildren(sortedFrag);
        syncSelectionUI();
      };
      onReceiptsSort = sortLoadedReceipts;

      const frag = document.createDocumentFragment();
      const todayIso = localDay(0);
      for (const item of result.items) {
        loadedItems.push(item);
        frag.append(buildReceiptRow(item, todayIso));
      }
      if (receiptsSortKey !== "date" || receiptsSortDir !== "desc") {
        sortLoadedReceipts(receiptsSortKey, receiptsSortDir);
      } else {
        tbody.append(frag);
      }
      offset += result.items.length;
      hasMore = !inTailMode && result.hasMore === true && result.items.length > 0;
      syncSelectionUI();
      updateFooterStats();
      if (loadedItems.length > 0) {
        if (selectEdge === "end") {
          selectAndScrollRow(loadedItems.length - 1, "end");
        } else if (selectEdge === "start") {
          selectAndScrollRow(0, "start");
        } else if (!activePreviewId || !append) {
          renderInspector(loadedItems[0]);
        }
      } else {
        renderInspector(null);
      }
      if (!offset) {
        status.textContent = "Накладные по выбранным фильтрам не найдены.";
        status.dataset.tone = "empty";
      }
      if (hasMore && !inTailMode) requestAnimationFrame(() => maybeLoadMore());
    } catch (error) {
      if (!controller.signal.aborted) {
        status.textContent = error.message;
        status.dataset.tone = "error";
        hasMore = false;
      }
    } finally {
      loadingOverlay?.close();
      if (pending === controller) {
        pending = null;
        loadingMore = false;
        scrollLoader.hidden = true;
        moreMenuBtn.setRefreshDisabled(false);
      }
    }
  }

  // --- 7. Receipt Document Editor (1C Header + Work-Order-Style Goods Table + Multi-Tab + HID Scanner) ---
  function edit(saved = {}, success = "", replaceTabKey = null, lockSession = null) {
    pending?.abort();
    pending = null;
    clearTimeout(timer);
    closeContextMenu();
    closeGoodsPopover();

    const targetKey = saved.documentId || replaceTabKey || `new:${++newTabSeq}`;
    if (replaceTabKey && openTabs.has(replaceTabKey)) {
      openTabs.get(replaceTabKey).destroy();
      openTabs.delete(replaceTabKey);
    } else if (!replaceTabKey && saved.documentId && openTabs.has(saved.documentId)) {
      lockSession?.release();
      activateTab(saved.documentId);
      return;
    }

    let tabDirty = false;
    let tabScanner = null;
    let editorSelectAllShortcut = null;
    let lockHandedOff = false;
    const selectedRows = new Set();
    let selectedRowRef = null;
    let rowCtxActiveRow = null;
    const rowCtxCtrl = createContextMenu();
    const rowCtxMenu = rowCtxCtrl.el;
    const closeRowCtxMenu = () => {
      rowCtxCtrl.close();
      rowCtxActiveRow = null;
    };
    const model = saved.document ?? {
      date: localDate(),
      supplierOrderId: "",
      supplierOrder: "",
      customerOrderId: "",
      customerOrder: "",
      warehouseId: receiptDefaults?.warehouseId || "",
      warehouse: receiptDefaults?.warehouse || "",
      organizationId: receiptDefaults?.organizationId || "",
      organization: receiptDefaults?.organization || "",
      incomingNumber: "",
      incomingDate: localDate().slice(0, 10),
      upd: false,
      vat: false,
      vatIncluded: true,
      vatRates: receiptDefaults?.vatRates || [],
      comment: "",
      rows: [],
      editable: true,
      operationName: "Поступление от поставщика",
    };
    if (!saved.documentId && model.editable === undefined) {
      model.editable = true;
    }
    if (!Array.isArray(model.vatRates) || !model.vatRates.length) {
      model.vatRates = receiptDefaults?.vatRates || [];
    }
    const findDefaultVatRate = () =>
      model.vatRates.find(v => !v.exempt && !v.calc && v.rate > 0)
      || model.vatRates.find(v => !v.exempt && v.rate > 0)
      || model.vatRates[0]
      || null;

    const form = node("form", undefined, "dg-shell dg-doc-form doc-form");
    const commands = node("header", undefined, "dg-toolbar dg-doc-toolbar");
    const cmdLeft = node("div", undefined, "dg-toolbar__left");
    const cmdRight = node("div", undefined, "dg-toolbar__right");

    const backBtn = node("button", "← К списку", "dg-btn dg-btn--ghost");
    backBtn.type = "button";
    backBtn.onclick = () => {
      if (isDesktopWorkspace()) showList();
      else void closeTab(targetKey, false);
    };

    const isCustomerReturn = model.operationKind === "customerReturn"
      || /возврат от покупателя/iu.test(model.operationName || "");
    const docHeading = node(
      "h3",
      saved.documentId
        ? `${isCustomerReturn ? "Возврат от покупателя" : "Приходная накладная"} № ${model.number}`
        : (isCustomerReturn ? "Новый возврат от покупателя" : "Новая приходная накладная"),
      "dg-doc-title",
    );
    const syncReceiptStatusPill = () => {
      if (!saved.documentId) {
        statusPill.textContent = "Новый документ";
        statusPill.className = "dg-pill dg-pill--new";
      } else if (model.deletionMark) {
        statusPill.textContent = "Помечена на удаление";
        statusPill.className = "dg-pill is-danger";
      } else if (model.posted) {
        statusPill.textContent = "Проведена";
        statusPill.className = "dg-pill dg-pill--posted";
      } else {
        statusPill.textContent = "Не проведена";
        statusPill.className = "dg-pill dg-pill--draft";
      }
    };
    const statusPill = node("span", "", "dg-pill");
    syncReceiptStatusPill();
    cmdLeft.append(backBtn, docHeading, statusPill);
    if (isCustomerReturn && model.baseOrderTitle) {
      cmdLeft.append(node("span", `Основание: ${model.baseOrderTitle}`, "dg-pill dg-pill--draft"));
    }
    if (!model.editable) {
      cmdLeft.append(node("span", "Только просмотр", "dg-pill dg-pill--readonly"));
    }

    // Print dropdown [🖨 ▾] + "Создать на основании ▾" + "Связанные документы" (matching 1C toolbar)
    let printMenuEl = null;
    const closePrintMenu = () => {
      if (printMenuEl) {
        printMenuEl.hidden = true;
        printMenuEl.previousElementSibling?.setAttribute("aria-expanded", "false");
      }
    };
    let baseMenuEl = null;
    const closeBaseMenu = () => { if (baseMenuEl) baseMenuEl.hidden = true; };
    const priceStatusChip = node("button", "", "dg-price-status-chip");
    priceStatusChip.type = "button";
    priceStatusChip.hidden = true;

    const printWrap = node("div", undefined, "dg-dropdown");
    const printBtn = node("button", undefined, "dg-btn dg-btn--outline dg-print-btn");
    printBtn.type = "button";
    printBtn.title = "Печать";
    printBtn.setAttribute("aria-label", "Печать");
    printBtn.setAttribute("aria-haspopup", "menu");
    printBtn.setAttribute("aria-expanded", "false");
    const printImg = document.createElement("img");
    printImg.src = "/printer.png";
    printImg.alt = "";
    printImg.width = 15;
    printImg.height = 15;
    printImg.className = "dg-print-btn__img";
    printImg.setAttribute("aria-hidden", "true");
    printBtn.append(printImg, svgIcon(ICONS.chevronDown, "dg-btn__icon"));
    printMenuEl = node("div", undefined, "dg-dropdown__menu");
    printMenuEl.setAttribute("role", "menu");
    printMenuEl.hidden = true;
    const printLabelsMenuItem = node("button", undefined, "dg-ctx-menu__item");
    printLabelsMenuItem.type = "button";
    printLabelsMenuItem.setAttribute("role", "menuitem");
    printLabelsMenuItem.append(
      svgIcon(ICONS.priceTag, "dg-ctx-menu__icon"),
      node("span", "Печать этикеток", "dg-ctx-menu__label"),
    );
    printLabelsMenuItem.onclick = () => {
      closePrintMenu();
      const docTitle = saved.documentId
        ? `${isCustomerReturn ? "Возврат от покупателя" : "Приходная накладная"} № ${model.number}`
        : "Новая приходная накладная";
      void openLabelPrintingFromReceiptRows(model.rows, docTitle);
    };
    printMenuEl.append(printLabelsMenuItem);
    printBtn.onclick = (e) => {
      e.stopPropagation();
      closeBaseMenu();
      const nextOpen = printMenuEl.hidden;
      printMenuEl.hidden = !nextOpen;
      printBtn.setAttribute("aria-expanded", String(nextOpen));
    };
    printWrap.append(printBtn, printMenuEl);
    cmdLeft.append(printWrap);

    if (saved.documentId) {
      const baseWrap = node("div", undefined, "dg-dropdown");
      const baseBtn = node("button", undefined, "dg-btn dg-btn--outline dg-base-btn");
      baseBtn.type = "button";
      baseBtn.append(node("span", "Создать на основании"), svgIcon(["M4.5 6.5 8 10l3.5-3.5"], "dg-btn__icon"));
      baseMenuEl = node("div", undefined, "dg-dropdown__menu");
      baseMenuEl.setAttribute("role", "menu");
      baseMenuEl.hidden = true;
      const setPricesMenuItem = node("button", undefined, "dg-ctx-menu__item");
      setPricesMenuItem.type = "button";
      setPricesMenuItem.setAttribute("role", "menuitem");
      setPricesMenuItem.append(
        svgIcon(["M2.5 8.5 8.5 2.5h5v5l-6 6Z", "M10.5 5.5h.01"], "dg-ctx-menu__icon"),
        node("span", "Установка цен", "dg-ctx-menu__label"),
      );
      setPricesMenuItem.onclick = () => {
        closeBaseMenu();
        void startPriceSettingFromReceipt(saved.documentId);
      };
      baseMenuEl.append(setPricesMenuItem);
      baseBtn.onclick = (e) => {
        e.stopPropagation();
        closePrintMenu();
        baseMenuEl.hidden = !baseMenuEl.hidden;
      };
      baseWrap.append(baseBtn, baseMenuEl);

      const relatedBtn = node("button", undefined, "dg-btn dg-btn--outline dg-related-btn");
      relatedBtn.type = "button";
      relatedBtn.title = "Связанные документы";
      relatedBtn.setAttribute("aria-label", "Связанные документы");
      relatedBtn.append(svgIcon(["M3 3h4v3H3Z", "M9 6.5h4v3H9Z", "M9 11h4v3H9Z", "M5 6v6.5h4", "M5 8h4"], "dg-btn__icon"));
      relatedBtn.onclick = () => {
        closePrintMenu();
        closeBaseMenu();
        void openRelatedDocsView(saved.documentId, `Приходная накладная № ${model.number}`);
      };

      cmdLeft.append(baseWrap, relatedBtn, priceStatusChip);
    }

    if (model.editable) {
      for (const action of ["Провести и закрыть", "Записать", "Провести"]) {
        if (model.posted && action === "Записать") continue;
        const submit = node("button", action, action === "Провести и закрыть" ? "dg-btn dg-btn--primary" : "dg-btn dg-btn--outline");
        submit.type = "submit";
        cmdRight.append(submit);
      }
    }
    if (saved.documentId) {
      const authUser = window.aggregatorAuthState?.user;
      const isFullAdmin = !authUser || Boolean(authUser.isAdmin);
      const hasPurchasing = isFullAdmin || Boolean(!authUser?.readOnly && authUser?.permissions?.includes("purchasing"));
      const ordRestr = authUser?.repairSettings?.orderRestrictions;
      const canDeleteReceipt = isCustomerReturn
        ? (isFullAdmin || Boolean(!authUser?.readOnly && ordRestr?.canEditOrders && ordRestr?.forbidDeletionMark === false))
        : hasPurchasing;
      let receiptDeletionBusy = false;

      const reloadReceiptDoc = async () => {
        if (receiptDeletionBusy) return;
        if (tabDirty) {
          const ok = await dgConfirmDialog({
            title: "Обновить документ из 1С?",
            text: "Несохранённые изменения будут потеряны. Продолжить?",
            confirmLabel: "Обновить",
            cancelLabel: "Отмена",
          });
          if (!ok) return;
        }
        message.textContent = "Обновление документа из 1С…";
        message.dataset.tone = "loading";
        try {
          const refreshed = await api(!isCustomerReturn, { operation: "get", documentId: saved.documentId });
          if (Array.isArray(refreshed?.document?.rows)) goodsCache.set(saved.documentId, refreshed.document.rows);
          lockHandedOff = true;
          edit(refreshed, "Документ обновлён из 1С.", targetKey, lockSession);
        } catch (error) {
          message.textContent = error?.message || "Не удалось обновить документ из 1С.";
          message.dataset.tone = "error";
        }
      };

      const toggleReceiptDeletionMark = async () => {
        if (receiptDeletionBusy) return;
        const curDeleted = Boolean(model.deletionMark);
        const docLabel = `${isCustomerReturn ? "Возврат от покупателя" : "Приходная накладная"} № ${model.number || ""}`.trim();
        const confirmed = await dgConfirmDialog({
          title: curDeleted ? "Снять пометку на удаление" : "Пометить на удаление",
          text: curDeleted
            ? `Снять пометку на удаление с документа «${docLabel}» в 1С?`
            : `Пометить документ «${docLabel}» на удаление в 1С?`,
          confirmLabel: curDeleted ? "Снять пометку" : "Пометить на удаление",
          cancelLabel: "Отмена",
          danger: !curDeleted,
        });
        if (!confirmed) return;

        receiptDeletionBusy = true;
        const overlay = showDocPostingOverlay(form, {
          title: curDeleted ? "Снятие пометки на удаление" : "Пометка на удаление",
          subtitle: "Выполнение операции в 1С…",
        });
        try {
          const res = isCustomerReturn
            ? await api(false, {
              operation: "relatedAction",
              command: "toggleDeletionMark",
              targets: [{ id: saved.documentId, kind: "receipt" }],
            })
            : await api(true, {
              operation: "batchAction",
              command: "toggleDeletionMark",
              documentIds: [saved.documentId],
            });
          const errs = Array.isArray(res?.errors) ? res.errors : [];
          if (errs.length) {
            throw new Error(errs.map(formatRelatedActionError).filter(Boolean).join("; ") || "Ошибка в 1С.");
          }
          const updated = Array.isArray(res?.updated) ? res.updated[0] : null;
          model.deletionMark = updated ? Boolean(updated.deletionMark) : !curDeleted;
          if (updated && "posted" in updated) model.posted = Boolean(updated.posted);
          syncReceiptStatusPill();
          const listItem = loadedItems.find((x) => x.id === saved.documentId);
          if (listItem) {
            listItem.posted = Boolean(model.posted);
            listItem.deletionMark = Boolean(model.deletionMark);
            const listRow = rowById.get(saved.documentId);
            if (listRow) updateReceiptRowVisuals(listRow, listItem);
            if (activePreviewId === saved.documentId) renderInspector(listItem);
          }
          goodsCache.delete(saved.documentId);
          stale = true;
          window.dispatchEvent(new CustomEvent("aggregator-nomenclature-stock-changed", {
            detail: { source: "receipt-form-deletion", documentIds: [saved.documentId] },
          }));
          if (isCustomerReturn) {
            document.dispatchEvent(new Event("orders-updated"));
          }
          if (model.deletionMark) {
            overlay?.close();
            receiptDeletionBusy = false;
            void closeTab(targetKey, true);
            return;
          }
          message.textContent = "Пометка удаления снята в 1С.";
          message.dataset.tone = "success";
        } catch (error) {
          message.textContent = error?.message || "Не удалось изменить пометку удаления.";
          message.dataset.tone = "error";
        } finally {
          overlay?.close();
          receiptDeletionBusy = false;
        }
      };

      const receiptMoreBtn = createMoreMenuButton({
        title: "Ещё команды формы",
        onRefresh: () => void reloadReceiptDoc(),
        items: () => (canDeleteReceipt
          ? [createMoreMenuDeletionItem({
            deletionMark: Boolean(model.deletionMark),
            disabled: receiptDeletionBusy,
            onClick: () => void toggleReceiptDeletionMark(),
          })]
          : []),
      });
      cmdRight.append(receiptMoreBtn);
    }

    const closeDocBtn = node("button", "×", "dg-btn dg-btn--ghost dg-doc-close-btn");
    closeDocBtn.type = "button";
    closeDocBtn.title = "Закрыть накладную (Alt+W)";
    closeDocBtn.setAttribute("aria-label", "Закрыть накладную");
    closeDocBtn.onclick = () => { void closeTab(targetKey, false); };
    cmdRight.append(closeDocBtn);
    commands.append(cmdLeft, cmdRight);

    // Prominent "Цены не установлены" alert bar inside posted receipt without posted Установка цен
    const priceAlertBar = node("div", undefined, "dg-price-alert");
    priceAlertBar.hidden = true;
    const priceAlertText = node("span", "Цены по этой приходной накладной ещё не установлены", "dg-price-alert__text");
    const priceAlertBtn = node("button", "Установить цены", "dg-btn dg-btn--warn dg-price-alert__btn");
    priceAlertBtn.type = "button";
    priceAlertBtn.onclick = () => { if (saved.documentId) void startPriceSettingFromReceipt(saved.documentId); };
    priceAlertBar.append(
      svgIcon(["M8 2.5 14 13H2L8 2.5Z", "M8 6.5v3", "M8 11.2h.01"], "dg-price-alert__icon"),
      priceAlertText,
      priceAlertBtn,
    );

    const receiptStockPopover = createStockReplacementsPopover({
      id: `dg-receipt-stock-popover-${Math.random().toString(36).slice(2, 8)}`,
    });

    const syncReceiptPriceBanner = () => {
      const showWarn = Boolean(saved.documentId && model.posted && model.editable && model.pricesSet === false);
      priceAlertBar.hidden = !showWarn;
      if (saved.documentId && model.priceDocId) {
        priceStatusChip.hidden = false;
        priceStatusChip.className = model.priceDocPosted
          ? "dg-price-status-chip is-posted"
          : "dg-price-status-chip is-draft";
        priceStatusChip.textContent = model.priceDocPosted
          ? `Цены установлены · № ${model.priceDocNumber || "—"}`
          : `Черновик цен · № ${model.priceDocNumber || "—"}`;
        priceStatusChip.title = "Открыть документ «Установка цен»";
        priceStatusChip.onclick = () => { void openPriceSetting({ priceDocId: model.priceDocId }); };
      } else {
        priceStatusChip.hidden = true;
      }
    };
    syncReceiptPriceBanner();

    const markDirty = () => {
      if (!tabDirty) {
        tabDirty = true;
        notifyTabsChanged();
      }
    };

    const message = node("div", success, "dg-banner");
    message.setAttribute("role", "status");
    if (success) message.dataset.tone = "success";

    const fields = node("fieldset", undefined, "dg-doc-body");
    fields.disabled = !model.editable;

    const headerWrap = node("div", undefined, "dg-doc-header");
    const headerNode = headerFields(true, model);
    headerWrap.append(headerNode);

    // Unified 1C VAT mode toggle link ("без НДС" / "НДС в сумме" / "НДС сверху") on the right of extraBar
    const vatDropdownCtrl = createVatModeDropdown({
      getState: () => ({ vat: model.vat, vatIncluded: model.vatIncluded, editable: model.editable }),
      onChange(vatOn, vatInc) {
        if (Boolean(model.vat) === vatOn && (!vatOn || Boolean(model.vatIncluded) === vatInc)) return;
        model.vat = vatOn;
        model.vatIncluded = vatInc;
        const defRate = vatOn ? findDefaultVatRate() : null;
        for (const r of model.rows) {
          delete r.total;
          delete r.sum;
          if (vatOn && !r.vatRateId && defRate) {
            r.vatRateId = defRate.id;
            r.vatRateName = defRate.name;
            r.rate = defRate.rate;
            r.vatCalc = defRate.calc;
          }
        }
        markDirty();
        paintEditorTable();
        totals();
      },
    });
    const vatWrap = vatDropdownCtrl.el;
    const vatMenuEl = vatDropdownCtrl.menu;
    const closeVatMenu = vatDropdownCtrl.close;
    const syncVatLinkLabel = vatDropdownCtrl.sync;
    const extraBarEl = headerNode.querySelector(".dg-doc-extra-bar");
    if (extraBarEl) extraBarEl.append(vatWrap);
    else headerWrap.append(vatWrap);

    // Work-Order-style padded document section: Folder Tabs + Attached Panel Toolbar + Bordered Table
    const docSection = node("div", undefined, "dg-doc-section");
    const tabs = node("nav", undefined, "dg-tabs");
    let rowFilterQuery = "";
    const rowSearchCtrl = createToolbarSearch({
      placeholder: "Поиск по товарам в накладной…",
      ariaLabel: "Поиск по строкам накладной",
      onInput: (value) => {
        rowFilterQuery = value;
        paintEditorTable();
      },
      onClear: () => {
        rowFilterQuery = "";
        paintEditorTable();
      },
    });
    const rowFilterInput = rowSearchCtrl.input;

    const mobileScanBtn = createTableActionButton({
      icon: ICONS.barcode,
      variant: "outline",
      iconOnly: true,
      title: "Сканировать штрихкод камерой",
      ariaLabel: "Сканировать штрихкод камерой",
      className: "dg-mobile-scan-btn",
    });
    mobileScanBtn.hidden = !model.editable;
    mobileScanBtn.onclick = () => {
      if (!model.editable) return;
      void openBarcodeScanner({
        trigger: mobileScanBtn,
        isActive: () => activeTabKey === targetKey && form.isConnected && model.editable,
        onResult(code) {
          if (activeTabKey === targetKey && form.isConnected && model.editable) {
            scanQueue.push(code);
            void drainScanQueue();
          }
        },
        onFeedback(text, tone) {
          if (form.isConnected && text) {
            message.textContent = text;
            message.dataset.tone = tone === "error" ? "error" : "loading";
          }
        },
      });
    };

    let addingInlineRow = false;
    const primaryAddBtn = createTableActionButton({
      label: "Добавить товар",
      icon: ICONS.plus,
      variant: "primary",
      ariaLabel: "+ Добавить товар",
      className: "dg-doc-add-btn",
      onClick: () => {
        addingInlineRow = true;
        paintEditorTable();
        viewport.querySelector(".dg-inline-add-row input")?.focus();
      },
    });
    primaryAddBtn.hidden = !model.editable;

    const secondaryTabBtn = createTableActionButton({
      label: "Добавить услугу",
      icon: ICONS.plus,
      variant: "outline",
      ariaLabel: "+ Добавить услугу",
    });
    secondaryTabBtn.hidden = true;

    // Unified 1C-style Copy & Paste toolbar buttons on the left side of the table
    const clipCtrl = createClipboardButtons({
      copyTitle: "Копировать выделенные строки (в буфер обмена для приходных и заказов)",
      pasteTitle: "Вставить строки из буфера обмена",
      copyAriaLabel: "Копировать строки",
      pasteAriaLabel: "Вставить строки",
    });
    const copyRowsBtn = clipCtrl.copyBtn;
    const pasteRowsBtn = clipCtrl.pasteBtn;

    const syncClipboardButtons = () => {
      const targetType = service ? "work" : "goods";
      const clip = readSharedClipboard();
      const compat = clip && clip.itemType === targetType ? clip : null;
      clipCtrl.setPasteState({
        count: compat ? compat.items.length : 0,
        disabled: !model.editable || !compat,
        title: compat
          ? `Вставить из буфера (${compat.items.length} поз.${compat.sourceNumber ? ` из № ${compat.sourceNumber}` : ""})`
          : "Вставить строки из буфера обмена (буфер пуст)",
      });
      const selCount = model.rows.filter(r => r.service === service && selectedRows.has(r)).length;
      clipCtrl.setCopyActive(
        selCount > 0,
        selCount > 0
          ? `Копировать выделенные строки (${selCount}) в буфер обмена`
          : "Копировать выделенные строки в буфер обмена (выделите строки кликом)",
      );
    };
    copyRowsBtn.onclick = () => {
      const picked = model.rows.filter(r => r.service === service && selectedRows.has(r) && r.productId);
      const source = picked.length ? picked : model.rows.filter(r => r.service === service && r.productId);
      if (!source.length) {
        message.textContent = "Нет строк для копирования.";
        message.dataset.tone = "error";
        return;
      }
      const targetType = service ? "work" : "goods";
      const copied = source.map(r => (service ? {
        itemType: "work",
        productId: r.productId,
        name: r.name,
        quantity: Number(r.quantity) || 1,
        price: Number(r.price) || 0,
        performerId: "",
        performerName: "",
      } : {
        itemType: "goods",
        productId: r.productId,
        name: r.name,
        article: r.article || "",
        stock: null,
        quantity: Number(r.quantity) || 1,
        price: Number(r.price) || 0,
        discountPercent: Number(r.discount) || 0,
        discountAmount: 0,
        priceFromSupplierOrder: false,
      }));
      writeSharedClipboard({
        version: 1,
        itemType: targetType,
        copiedAt: new Date().toISOString(),
        sourceDocumentId: saved.documentId || "",
        sourceNumber: model.number || "",
        items: copied,
      });
      syncClipboardButtons();
      message.textContent = `Скопировано строк: ${copied.length} (можно вставить в другую приходную или заказ).`;
      message.dataset.tone = "success";
    };
    pasteRowsBtn.onclick = () => {
      if (!model.editable) return;
      const clip = readSharedClipboard();
      const targetType = service ? "work" : "goods";
      if (!clip || clip.itemType !== targetType || !clip.items.length) return;
      if (model.rows.length + clip.items.length > 1000) {
        message.textContent = "Достигнут предел в 1000 строк.";
        message.dataset.tone = "error";
        return;
      }
      const inserted = [];
      for (const it of clip.items) {
        if (!it.productId) continue;
        const rowObj = {
          service,
          line: 0,
          productId: it.productId,
          name: it.name || "Без наименования",
          article: it.article || "",
          quantity: Number(it.quantity) > 0 ? Number(it.quantity) : 1,
          price: Number(it.price) >= 0 ? Number(it.price) : 0,
          discount: 0,
        };
        model.rows.push(rowObj);
        inserted.push(rowObj);
      }
      if (!inserted.length) {
        message.textContent = "В буфере нет позиций с номенклатурой 1С.";
        message.dataset.tone = "error";
        return;
      }
      selectedRows.clear();
      for (const r of inserted) selectedRows.add(r);
      selectedRowRef = inserted[inserted.length - 1];
      markDirty();
      renderRows();
      message.textContent = `Вставлено строк из буфера: ${inserted.length}.`;
      message.dataset.tone = "success";
    };
    const onClipboardChanged = () => syncClipboardButtons();

    const panelToolbar = createTableToolbar({
      left: [primaryAddBtn, secondaryTabBtn, clipCtrl.el, mobileScanBtn],
      right: [rowSearchCtrl.el],
    }).el;

    const scanMatchesBar = node("div", undefined, "dg-scan-matches");
    scanMatchesBar.hidden = true;

    const viewport = node("div", undefined, "dg-scroll dg-doc-scroll");
    attachPcTableEmptyContextMenu(viewport, {
      ctxCtrl: rowCtxCtrl,
      getItems: () => {
        if (!model.editable) return [];
        return [{
          label: service ? "Добавить услугу" : "Добавить товар",
          icon: ICONS.plus,
          run: () => primaryAddBtn.click(),
        }];
      },
    });
    docSection.append(tabs, panelToolbar, scanMatchesBar, viewport);

    let lastScannedRowRef = null;
    let lastScannedTimer = null;
    let editorRowMap = new Map();
    let activeCellEditor = null;
    const closeActiveCellEditor = (commit = true) => {
      if (!activeCellEditor) return;
      const ed = activeCellEditor;
      activeCellEditor = null;
      ed.finish(commit);
    };

    let syncReceiptBatterySelection = () => {};
    const syncEditorRowSelection = () => {
      for (const [tr, rowObj] of editorRowMap) {
        tr.classList.toggle("is-selected", selectedRows.has(rowObj));
      }
      syncClipboardButtons();
      syncReceiptBatterySelection();
    };

    const getOrderedSelectedRows = (fallbackRow = null) => {
      const picked = model.rows.filter(r => r.service === service && selectedRows.has(r));
      if (picked.length) return picked;
      return fallbackRow && model.rows.includes(fallbackRow) ? [fallbackRow] : [];
    };

    const renameRowProduct = (row) => {
      if (!row?.productId || row.service || !canQuickEditNomenclature()) return;
      closeRowCtxMenu();
      openQuickEditProductDialog(
        { id: row.productId, name: row.name || "", article: row.article || "" },
        {
          onUpdated(updated) {
            if (!updated) return;
            for (const r of model.rows) {
              if (!r.service && r.productId === updated.id) {
                if (typeof updated.name === "string" && updated.name) r.name = updated.name;
                if (typeof updated.article === "string") r.article = updated.article;
              }
            }
            for (const cachedRows of goodsCache.values()) {
              for (const cr of cachedRows) {
                if (!cr.service && cr.productId === updated.id) {
                  if (typeof updated.name === "string" && updated.name) cr.name = updated.name;
                  if (typeof updated.article === "string") cr.article = updated.article;
                }
              }
            }
            paintEditorTable();
          },
        },
      );
    };

    const duplicateRows = (rowsToCopy) => {
      if (!model.editable || !rowsToCopy.length) return;
      if (model.rows.length + rowsToCopy.length > 1000) {
        message.textContent = "Достигнут предел в 1000 строк.";
        message.dataset.tone = "error";
        return;
      }
      let lastIdx = -1;
      for (const r of rowsToCopy) {
        const idx = model.rows.indexOf(r);
        if (idx > lastIdx) lastIdx = idx;
      }
      if (lastIdx < 0) return;
      const copies = rowsToCopy.map(row => ({
        service: row.service,
        line: 0,
        productId: row.productId,
        name: row.name,
        article: row.article,
        quantity: row.quantity,
        price: row.price,
        discount: row.discount,
        rate: row.rate,
        buyer: row.buyer,
      }));
      model.rows.splice(lastIdx + 1, 0, ...copies);
      selectedRows.clear();
      for (const c of copies) selectedRows.add(c);
      selectedRowRef = copies[copies.length - 1] || null;
      markDirty();
      renderRows();
    };

    const deleteRows = (rowsToDelete) => {
      if (!model.editable || !rowsToDelete.length) return;
      const toRemove = new Set(rowsToDelete);
      let firstIdx = -1;
      for (let i = model.rows.length - 1; i >= 0; i -= 1) {
        if (toRemove.has(model.rows[i])) {
          firstIdx = i;
          model.rows.splice(i, 1);
        }
      }
      selectedRows.clear();
      const sameType = model.rows.filter(r => r.service === service);
      const next = sameType[Math.min(Math.max(0, firstIdx), sameType.length - 1)] || null;
      if (next) selectedRows.add(next);
      selectedRowRef = next;
      markDirty();
      renderRows();
    };

    const moveRows = (rowsToMove, delta) => {
      if (!model.editable || !rowsToMove.length || rowFilterQuery.trim()) return;
      const moving = new Set(rowsToMove);
      const sameTypeIndices = [];
      for (let i = 0; i < model.rows.length; i += 1) {
        if (model.rows[i].service === service) sameTypeIndices.push(i);
      }
      const selectedPositions = [];
      for (let p = 0; p < sameTypeIndices.length; p += 1) {
        if (moving.has(model.rows[sameTypeIndices[p]])) selectedPositions.push(p);
      }
      if (!selectedPositions.length) return;
      if (delta < 0 && selectedPositions[0] <= 0) return;
      if (delta > 0 && selectedPositions[selectedPositions.length - 1] >= sameTypeIndices.length - 1) return;
      const ordered = delta < 0 ? selectedPositions : [...selectedPositions].reverse();
      for (const p of ordered) {
        const fromIdx = sameTypeIndices[p];
        const toIdx = sameTypeIndices[p + delta];
        const tmp = model.rows[fromIdx];
        model.rows[fromIdx] = model.rows[toIdx];
        model.rows[toIdx] = tmp;
      }
      markDirty();
      renderRows();
    };

    const openRowCtxMenu = (event, row, tr) => {
      event.preventDefault();
      event.stopPropagation();
      if (!selectedRows.has(row)) {
        selectedRows.clear();
        selectedRows.add(row);
      }
      selectedRowRef = row;
      rowCtxActiveRow = row;
      syncEditorRowSelection();

      const targetRows = getOrderedSelectedRows(row);
      const multiCount = targetRows.length;
      const sameType = model.rows.filter(r => r.service === row.service);
      const targetSet = new Set(targetRows);
      const positions = [];
      for (let i = 0; i < sameType.length; i += 1) {
        if (targetSet.has(sameType[i])) positions.push(i);
      }
      const filtered = Boolean(rowFilterQuery.trim());
      const canUp = model.editable && !filtered && positions.length > 0 && positions[0] > 0;
      const canDown = model.editable && !filtered && positions.length > 0 && positions[positions.length - 1] < sameType.length - 1;
      const canRename = multiCount === 1 && !row.service && Boolean(row.productId) && canQuickEditNomenclature();
      const canOpenCard = multiCount === 1 && !row.service && Boolean(row.productId);
      const countSuffix = multiCount > 1 ? ` (${multiCount})` : "";

      const items = [
        {
          label: `Скопировать${countSuffix}`,
          kbd: "F9",
          icon: ["M5.5 5.5h7v8h-7Z", "M3.5 10.5v-7h7"],
          disabled: !model.editable,
          run: () => duplicateRows(targetRows),
        },
        {
          label: `Удалить${countSuffix}`,
          kbd: "Del",
          icon: ["M4 4l8 8", "M12 4l-8 8"],
          danger: true,
          disabled: !model.editable,
          run: () => deleteRows(targetRows),
        },
        { divider: true },
        {
          label: "Переместить вверх",
          kbd: "Ctrl+Shift+↑",
          icon: ["M8 12.5V3.5", "M4.5 7 8 3.5 11.5 7"],
          disabled: !canUp,
          run: () => moveRows(targetRows, -1),
        },
        {
          label: "Переместить вниз",
          kbd: "Ctrl+Shift+↓",
          icon: ["M8 3.5v9", "M4.5 9 8 12.5 11.5 9"],
          disabled: !canDown,
          run: () => moveRows(targetRows, 1),
        },
      ];
      if (canRename || canOpenCard) {
        items.push({ divider: true });
      }
      if (canRename) {
        items.push({
          label: "Переименовать",
          kbd: "F2",
          icon: ["M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-3 .8.8-3Z"],
          run: () => renameRowProduct(row),
        });
      }
      if (canOpenCard) {
        items.push({
          label: "Карточка товара",
          icon: BOX_ICON_PATHS,
          run: () => {
            const linkBtn = tr?.querySelector?.(".dg-ed-open-card, .dg-product-link");
            linkBtn?.click();
          },
        });
      }

      rowCtxCtrl.open(event, items);
    };

    const resolveTargetRow = () => {
      const hovered = viewport.querySelector("tbody tr[data-dg-row]:hover");
      if (hovered && editorRowMap.has(hovered)) return editorRowMap.get(hovered);
      const focusedTr = document.activeElement?.closest?.("tr[data-dg-row]");
      if (focusedTr && editorRowMap.has(focusedTr)) return editorRowMap.get(focusedTr);
      if (selectedRowRef && model.rows.includes(selectedRowRef) && selectedRowRef.service === service) return selectedRowRef;
      return null;
    };

    const onEditorDocPointerDown = (event) => {
      if (!rowCtxMenu.hidden && !rowCtxMenu.contains(event.target)) {
        closeRowCtxMenu();
      }
      if (printMenuEl && !printMenuEl.hidden && !printMenuEl.parentElement.contains(event.target)) {
        closePrintMenu();
      }
      if (baseMenuEl && !baseMenuEl.hidden && !baseMenuEl.parentElement.contains(event.target)) {
        closeBaseMenu();
      }
      if (vatMenuEl && !vatMenuEl.hidden && !vatMenuEl.parentElement.contains(event.target)) {
        closeVatMenu();
      }
    };
    const onEditorDocKeyDown = (event) => {
      if (activeTabKey !== targetKey || !form.isConnected || form.inert) return;
      if (document.querySelector("dialog[open]")) return;

      if (event.key === "Escape") {
        if (!rowCtxMenu.hidden) {
          event.preventDefault();
          closeRowCtxMenu();
          return;
        }
        if (printMenuEl && !printMenuEl.hidden) {
          event.preventDefault();
          closePrintMenu();
          return;
        }
        if (baseMenuEl && !baseMenuEl.hidden) {
          event.preventDefault();
          closeBaseMenu();
          return;
        }
        if (vatMenuEl && !vatMenuEl.hidden) {
          event.preventDefault();
          closeVatMenu();
          return;
        }
        if (activeCellEditor) {
          event.preventDefault();
          event.stopPropagation();
          closeActiveCellEditor(false);
          return;
        }
        if (addingInlineRow) {
          event.preventDefault();
          addingInlineRow = false;
          paintEditorTable();
        }
        return;
      }

      if (event.key === "F2" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const row = resolveTargetRow();
        if (row && !row.service && row.productId && canQuickEditNomenclature()) {
          event.preventDefault();
          event.stopPropagation();
          renameRowProduct(row);
        }
        return;
      }

      if (event.key === "F9" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const rows = getOrderedSelectedRows(resolveTargetRow());
        if (model.editable && rows.length) {
          event.preventDefault();
          event.stopPropagation();
          duplicateRows(rows);
        }
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey
        && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        const rows = getOrderedSelectedRows(resolveTargetRow());
        if (model.editable && rows.length && !rowFilterQuery.trim()) {
          event.preventDefault();
          event.stopPropagation();
          moveRows(rows, event.key === "ArrowUp" ? -1 : 1);
        }
        return;
      }

      if (event.key === "Delete" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const active = document.activeElement;
        if (active && active.matches("input, textarea, select, [contenteditable='true']")) return;
        const rows = getOrderedSelectedRows(resolveTargetRow());
        if (model.editable && rows.length) {
          event.preventDefault();
          event.stopPropagation();
          deleteRows(rows);
        }
      }
    };
    const attachEditorShortcuts = () => {
      document.addEventListener("pointerdown", onEditorDocPointerDown, true);
      document.addEventListener("keydown", onEditorDocKeyDown, true);
      window.addEventListener("storage", onClipboardChanged);
      window.addEventListener("aggregator-clipboard-changed", onClipboardChanged);
      syncClipboardButtons();
    };
    const detachEditorShortcuts = () => {
      closeRowCtxMenu();
      closePrintMenu();
      closeBaseMenu();
      closeVatMenu();
      document.removeEventListener("pointerdown", onEditorDocPointerDown, true);
      document.removeEventListener("keydown", onEditorDocKeyDown, true);
      window.removeEventListener("storage", onClipboardChanged);
      window.removeEventListener("aggregator-clipboard-changed", onClipboardChanged);
    };
    function addOrIncrementProduct(item, fromScan = false) {
      if (model.rows.length >= 1000) {
        message.textContent = "Достигнут предел в 1000 строк.";
        message.dataset.tone = "error";
        return;
      }
      if (fromScan && service) {
        showGoodsTab = true;
        service = false;
      }
      const existing = fromScan && !service
        ? model.rows.find(r => !r.service && r.productId === item.id)
        : null;
      let targetRow;
      if (existing) {
        existing.quantity = Math.round(((Number(existing.quantity) || 0) + 1) * 1000) / 1000;
        delete existing.total;
        delete existing.sum;
        targetRow = existing;
      } else {
        const defRate = model.vat ? findDefaultVatRate() : null;
        const knownStock = Number(item.stock);
        const origStock = Number.isFinite(knownStock) && knownStock > 0 ? knownStock : 0;
        targetRow = {
          service: fromScan ? false : service,
          line: 0,
          productId: item.id,
          name: item.name,
          article: item.article,
          quantity: 1,
          price: 0,
          discount: 0,
          rate: defRate ? defRate.rate : 0,
          vatRateId: defRate ? defRate.id : "",
          vatRateName: defRate ? defRate.name : "Без НДС",
          vatCalc: defRate ? Boolean(defRate.calc) : false,
          stockOrig: origStock,
          stockRepl: 0,
          hadStockBefore: origStock > 0,
        };
        model.rows.push(targetRow);
      }
      markDirty();
      lastScannedRowRef = targetRow;
      clearTimeout(lastScannedTimer);
      lastScannedTimer = setTimeout(() => { lastScannedRowRef = null; }, 2200);
      scanMatchesBar.hidden = true;
      scanMatchesBar.replaceChildren();
      renderRows();
      const targetTr = viewport.querySelector("tr.is-just-scanned") || viewport.querySelector("tbody tr:last-child");
      targetTr?.scrollIntoView({ block: "nearest" });
      if (fromScan) {
        selectedRows.clear();
        selectedRows.add(targetRow);
        selectedRowRef = targetRow;
        syncEditorRowSelection();
        // Keep focus OUT of numeric price/qty inputs so consecutive scans never type digits into Цена!
        closeActiveCellEditor(true);
        if (document.activeElement instanceof HTMLElement && form.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      } else {
        selectedRows.clear();
        selectedRows.add(targetRow);
        selectedRowRef = targetRow;
        syncEditorRowSelection();
        if (!existing) {
          targetTr?.querySelector('td[data-dg-edit-cell="price"]')?.click();
        }
      }
    }

    // Automatic USB HID barcode scanner (1C F7 prefix + standard rapid HID keyboard wedge)
    const scanQueue = [];
    let scanBusy = false;
    async function drainScanQueue() {
      if (scanBusy || !form.isConnected || !model.editable) return;
      scanBusy = true;
      try {
        while (scanQueue.length && form.isConnected && model.editable) {
          const code = scanQueue.shift();
          message.textContent = `Поиск по штрихкоду «${code}»…`;
          message.dataset.tone = "loading";
          try {
            const { items } = await api(true, {
              operation: "lookup",
              field: "productId",
              partyId: model.partyId || "",
              query: code,
              date: model.date || localDate(),
              barcode: true,
            });
            if (!form.isConnected) return;
            if (items.length === 1) {
              message.textContent = "";
              delete message.dataset.tone;
              addOrIncrementProduct(items[0], true);
            } else if (items.length > 1) {
              message.textContent = "";
              delete message.dataset.tone;
              scanMatchesBar.replaceChildren(
                node("span", `Найдено по штрихкоду «${code}»:`, "dg-scan-matches__label"),
                ...items.slice(0, 8).map(item => {
                  const b = node("button", [item.name, item.article].filter(Boolean).join(" · "), "dg-btn dg-btn--outline");
                  b.type = "button";
                  b.onclick = () => addOrIncrementProduct(item, true);
                  return b;
                }),
                (() => {
                  const cancel = node("button", "×", "dg-btn dg-btn--subtle");
                  cancel.type = "button";
                  cancel.onclick = () => { scanMatchesBar.hidden = true; scanMatchesBar.replaceChildren(); };
                  return cancel;
                })(),
              );
              scanMatchesBar.hidden = false;
            } else {
              playScanErrorSound();
              message.textContent = `Товар со штрихкодом «${code}» не найден в 1С.`;
              message.dataset.tone = "error";
            }
          } catch (error) {
            if (form.isConnected) {
              playScanErrorSound();
              message.textContent = error.message || "Ошибка поиска по штрихкоду.";
              message.dataset.tone = "error";
            }
          }
        }
      } finally {
        scanBusy = false;
      }
    }
    const armScanner = () => {
      if (!editorSelectAllShortcut) {
        editorSelectAllShortcut = attachPcSelectAllShortcut({
          isActive: () => activeTabKey === targetKey && activeFormSection === "main" && form.isConnected && !form.hidden && !form.closest("[hidden]") && !form.inert,
          onSelectAll: () => {
            const rows = [...editorRowMap.values()];
            if (!rows.length) return false;
            selectedRows.clear();
            for (const r of rows) selectedRows.add(r);
            selectedRowRef = rows[rows.length - 1];
            syncEditorRowSelection();
            return true;
          },
        });
      }
      if (!model.editable || tabScanner) return;
      tabScanner = createHidBarcodeScanner({
        isActive: () => activeTabKey === targetKey && activeFormSection === "main" && form.isConnected && !form.inert && model.editable && !document.querySelector("dialog[open]"),
        searchInput: () => rowFilterInput,
        isScannableInput: (el) => form.contains(el) && el.classList?.contains("dg-cell-input"),
        canScanWhenDialogOpen: () => false,
        onCancelInput: (el, prevVal) => {
          if (el === rowFilterInput) {
            rowFilterInput.value = prevVal;
            rowFilterQuery = prevVal;
            paintEditorTable();
            return;
          }
          el.value = prevVal;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.blur();
        },
        onScan: (code) => {
          scanQueue.push(code);
          void drainScanQueue();
        },
      });
    };
    const disarmScanner = () => {
      editorSelectAllShortcut?.destroy();
      editorSelectAllShortcut = null;
      tabScanner?.destroy();
      tabScanner = null;
      cancelBarcodeScanner();
    };

    const footer = node("footer", undefined, "dg-footer dg-doc-footer");
    const commentInput = input("text", model.comment, value => model.comment = value);
    commentInput.placeholder = "Комментарий к накладной…";
    const commentWrap = node("label", undefined, "dg-doc-comment");
    commentWrap.append(node("span", "Комментарий"), commentInput);

    const upd = input("checkbox", "", () => model.upd = upd.checked);
    upd.checked = model.upd;
    const updWrap = node("label", undefined, "dg-doc-upd");
    updWrap.append(upd, node("span", "УПД"));

    const total = node("strong", "", "dg-doc-total");
    footer.append(commentWrap, updWrap, total);

    const rowAmounts = (row) => {
      const base = amount((Number(row.quantity) || 0) * (Number(row.price) || 0) * (1 - (Number(row.discount) || 0) / 100));
      if (!model.vat) return { sum: base, tax: 0, total: base };
      if (row.total !== undefined && row.sum !== undefined) {
        return { sum: Number(row.sum) || 0, tax: Number(row.tax) || 0, total: Number(row.total) || 0 };
      }
      if (row.total !== undefined && row.sum === undefined) {
        const t = Number(row.total) || 0;
        const v = Number(row.tax) || 0;
        return { sum: model.vatIncluded ? t : amount(t - v), tax: v, total: t };
      }
      const rate = Number(row.rate) || 0;
      if (!(rate > 0)) return { sum: base, tax: 0, total: base };
      const vat = (model.vatIncluded || row.vatCalc)
        ? amount(base * rate / (100 + rate))
        : amount(base * rate / 100);
      return { sum: base, tax: vat, total: model.vatIncluded ? base : amount(base + vat) };
    };
    const tax = row => {
      const a = rowAmounts(row);
      return [a.total, a.tax];
    };
    const sumOfType = (isSvc) => model.rows
      .filter(r => r.service === isSvc)
      .reduce((acc, row) => acc + (Number.isFinite(tax(row)[0]) ? tax(row)[0] : 0), 0);

    const totals = () => {
      const sum = model.rows.reduce(([s, v], row) => { const [t, n] = tax(row); return [s + t, v + n]; }, [0, 0]);
      total.textContent = (tabDirty || !saved.documentId ? "Предварительно · " : "") +
        (model.vat ? "НДС " + money.format(sum[1]) + " ₽   ·   " : "") + "Всего " + money.format(sum[0]) + " ₽";
      updateTabSums();
    };

    let service = model.rows.length > 0 && model.rows.every(r => r.service === true);
    let showServicesTab = model.rows.some(r => r.service === true);
    let showGoodsTab = !service || model.rows.some(r => !r.service);

    const tabSumEls = new Map();
    function updateTabSums() {
      for (const [isSvc, el] of tabSumEls) {
        const s = sumOfType(isSvc);
        el.textContent = `${money.format(s)} ₽`;
      }
    }

    secondaryTabBtn.onclick = () => {
      if (service) {
        showGoodsTab = true;
        service = false;
      } else {
        showServicesTab = true;
        service = true;
      }
      addingInlineRow = true;
      renderRows();
      viewport.querySelector(".dg-inline-add-row input")?.focus();
    };

    function paintEditorTable() {
      const typeRows = model.rows.filter(line => line.service === service);
      const needle = rowFilterQuery.trim().toLocaleLowerCase("ru-RU");
      const visibleRows = needle
        ? typeRows.filter(r =>
          (r.name && r.name.toLocaleLowerCase("ru-RU").includes(needle))
          || (r.article && r.article.toLocaleLowerCase("ru-RU").includes(needle))
          || (r.buyer && r.buyer.toLocaleLowerCase("ru-RU").includes(needle)))
        : typeRows;

      const showDiscount = typeRows.some(r => Number(r.discount) !== 0);
      const showStock = !service;
      const showVatCols = Boolean(model.vat);
      const showBuyer = !service || typeRows.some(r => Boolean(r.buyer && String(r.buyer).trim()));

      closeActiveCellEditor(true);
      const t = node("table", undefined, `dg-table dg-table--editor${showStock ? " dg-table--grouped" : ""}`);
      const thead = document.createElement("thead");
      const r1 = document.createElement("tr");
      const r2 = showStock ? document.createElement("tr") : null;
      const leafCols = [];
      const addTh = (key, label, cls, widthPx, resizable = true) => {
        const th = node("th", label, cls);
        if (showStock) th.rowSpan = 2;
        if (widthPx) th.style.width = `${widthPx}px`;
        r1.append(th);
        leafCols.push({ th, key, label, width: widthPx, resizable });
      };
      addTh("index", "№", "dg-ed-index dg-align-center", 40, false);
      addTh("name", "Наименование", "dg-ed-name dg-ed-col-name");
      addTh("article", "Артикул", "dg-ed-article", 148);
      addTh("quantity", "Кол-во", "dg-ed-num dg-align-right", 80);
      addTh("price", "Цена", "dg-ed-num dg-align-right", 96);
      if (showDiscount) addTh("discount", "Скидка, %", "dg-ed-num dg-align-right", 82);
      if (showStock) {
        const thStock = node("th", "Остаток", "dg-ed-stock-group");
        thStock.colSpan = 2;
        r1.append(thStock);
        const thO = node("th", "О", "dg-ed-stock-sub dg-align-right");
        thO.style.width = "44px";
        thO.title = "Свободный остаток именно этого товара на всех складах с учётом заказов";
        const thZ = node("th", "З", "dg-ed-stock-sub dg-align-right");
        thZ.style.width = "44px";
        thZ.title = "Свободный остаток взаимозаменяемых товаров с учётом заказов";
        r2.append(thO, thZ);
        leafCols.push(
          { th: thO, key: "stockO", label: "Остаток (О)", width: 44 },
          { th: thZ, key: "stockZ", label: "Остаток (З)", width: 44 },
        );
      }
      addTh("sum", "Сумма", "dg-ed-sum dg-align-right", 104);
      if (showVatCols) {
        addTh("vatRate", "% НДС", "dg-ed-vat-rate dg-align-center", 92);
        addTh("vatSum", "Сумма НДС", "dg-ed-sum dg-align-right", 96);
        addTh("total", "Всего", "dg-ed-sum dg-align-right", 104);
      }
      if (showBuyer) addTh("buyer", "Контрагент заказа покупателя", "dg-ed-buyer", 210);
      thead.append(r1);
      if (r2) thead.append(r2);
      const body = document.createElement("tbody");
      attachPcRowSelectionGuard(body);
      t.append(thead, body);
      attachManualTableColumnResizers(
        t,
        service ? "receipt-editor-services" : "receipt-editor-goods",
        leafCols,
        { title: service ? "Ширина столбцов: Услуги" : "Ширина столбцов: Товары" },
      );

      editorRowMap = new Map();
      const frag = document.createDocumentFragment();

      if (model.editable && addingInlineRow) {
        const draftTr = document.createElement("tr");
        draftTr.className = "dg-inline-add-row";
        const dIdx = draftTr.insertCell();
        dIdx.className = "dg-ed-index dg-align-center";
        dIdx.textContent = "+";

        const dName = draftTr.insertCell();
        dName.className = "dg-ed-name dg-inline-add-cell";
        const inlinePicker = picker({
          purchasing: true,
          model,
          key: service ? "serviceId" : "productId",
          placeholder: service ? "Выберите услугу…" : "Введите название, артикул или штрихкод…",
          barcode: !service,
          onSelect(item) {
            addingInlineRow = false;
            addOrIncrementProduct(item, false);
          },
        });
        dName.append(inlinePicker);

        const dArt = draftTr.insertCell();
        dArt.className = "dg-ed-article";
        dArt.append(node("span", "—", "dg-empty-cell"));

        const dQty = draftTr.insertCell();
        dQty.className = "dg-ed-num dg-align-right";
        dQty.append(node("span", "1", "dg-empty-cell"));

        const dPrice = draftTr.insertCell();
        dPrice.className = "dg-ed-num dg-align-right";
        dPrice.append(node("span", "0,00", "dg-empty-cell"));

        if (showDiscount) {
          const dDisc = draftTr.insertCell();
          dDisc.className = "dg-ed-num dg-align-right";
          dDisc.append(node("span", "0", "dg-empty-cell"));
        }
        if (showStock) {
          draftTr.insertCell().className = "dg-ed-stock-o dg-align-right";
          draftTr.insertCell().className = "dg-ed-stock-z dg-align-right";
        }
        const dSum = draftTr.insertCell();
        dSum.className = "dg-ed-sum dg-align-right";
        dSum.append(node("span", "0,00", "dg-empty-cell"));

        if (showVatCols) {
          const dRate = draftTr.insertCell();
          dRate.className = "dg-ed-vat-rate dg-align-center";
          dRate.append(node("span", "—", "dg-empty-cell"));
          const dVat = draftTr.insertCell();
          dVat.className = "dg-ed-sum dg-align-right";
          dVat.append(node("span", "—", "dg-empty-cell"));
          const dTot = draftTr.insertCell();
          dTot.className = "dg-ed-sum dg-align-right";
          dTot.append(node("span", "0,00", "dg-empty-cell"));
        }
        if (showBuyer) {
          const dBuyer = draftTr.insertCell();
          dBuyer.className = "dg-ed-buyer";
          dBuyer.append(node("span", "—", "dg-empty-cell"));
        }
        draftTr.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          event.stopPropagation();
          rowCtxCtrl.open(event, [{
            label: "Удалить строку",
            icon: ICONS.trash,
            kbd: "Del",
            danger: true,
            run: () => { addingInlineRow = false; paintEditorTable(); },
          }]);
        });
        frag.append(draftTr);
      }

      visibleRows.forEach((row, index) => {
        const tr = document.createElement("tr");
        tr.dataset.dgRow = "1";
        if (row.productId) tr.dataset.productId = row.productId;
        if (!row.service && row.hadStockBefore && Number(row.quantity) > 0) tr.classList.add("is-had-stock");
        if (row === lastScannedRowRef) tr.classList.add("is-just-scanned");
        if (selectedRows.has(row)) tr.classList.add("is-selected");
        editorRowMap.set(tr, row);
        tr.addEventListener("click", (event) => {
          if (event.target.closest(".dg-row-remove, input, textarea, select, .dg-cell-editing")) return;
          const res = applyPcRowSelectionClick(event, {
            key: row,
            orderedKeys: visibleRows,
            selectedSet: selectedRows,
            anchorKey: selectedRowRef,
          });
          if (res.textSelected) return;
          selectedRowRef = res.anchorKey;
          syncEditorRowSelection();
        });
        tr.addEventListener("contextmenu", (event) => openRowCtxMenu(event, row, tr));

        const cIdx = tr.insertCell();
        cIdx.className = "dg-ed-index dg-align-center";
        cIdx.textContent = String(index + 1);

        const cName = tr.insertCell();
        cName.className = "dg-ed-name";
        cName.dataset.dgEditCell = "name";
        cName.title = row.name;
        let openCardBtn = null;

        const paintNameDisplay = () => {
          cName.classList.remove("dg-cell-editing", "dg-inline-add-cell");
          cName.title = row.name;
          cName.replaceChildren();
          const wrap = node("div", undefined, "dg-ed-name-wrap");
          if (row.productId && !row.service) {
            const cardBtn = productCardButton(
              { id: row.productId, name: row.name, article: row.article || "" },
              catalogueUrl({ id: row.productId }),
            );
            openCardBtn = cardBtn;
            if (model.editable) {
              cardBtn.className = "dg-ed-open-card";
              cardBtn.textContent = "";
              cardBtn.title = "Открыть карточку товара";
              cardBtn.setAttribute("aria-label", `Открыть карточку: ${row.name}`);
              cardBtn.append(svgIcon(["M6 3.5h6.5V10", "M12.5 3.5 5 11", "M11 12.5H3.5V5"], "dg-icon"));
              cardBtn.addEventListener("click", (e) => e.stopPropagation());
              wrap.append(node("span", row.name, "dg-ed-name-text"), cardBtn);
            } else {
              cardBtn.classList.add("dg-product-link");
              wrap.append(cardBtn);
            }
          } else {
            openCardBtn = null;
            wrap.append(node("span", row.name, "dg-ed-name-text"));
          }
          cName.append(wrap);
        };
        paintNameDisplay();

        const startNameEdit = () => {
          if (!model.editable) return;
          if (activeCellEditor?.td === cName) return;
          closeActiveCellEditor(true);
          cName.classList.add("dg-cell-editing", "dg-inline-add-cell");
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            if (activeCellEditor?.td === cName) activeCellEditor = null;
            paintNameDisplay();
          };
          const replacePicker = picker({
            purchasing: true,
            model,
            key: row.service ? "serviceId" : "productId",
            placeholder: row.service ? "Выберите услугу…" : "Введите название, артикул или штрихкод…",
            barcode: !row.service,
            onSelect(item) {
              if (!item) return;
              finished = true;
              if (activeCellEditor?.td === cName) activeCellEditor = null;
              if (item.id !== row.productId) {
                row.line = 0;
                row.productId = item.id;
                row.name = item.name;
                row.article = item.article || "";
                const st = Number(item.stock);
                row.stockOrig = Number.isFinite(st) && st > 0 ? st : 0;
                row.stockRepl = 0;
                row.hadStockBefore = row.stockOrig > 0;
                delete row.total;
                delete row.sum;
                markDirty();
              }
              renderRows();
            },
          });
          const pickInput = replacePicker.querySelector("input");
          pickInput.value = row.name || "";
          pickInput.setAttribute("aria-label", "Наименование");
          pickInput.classList.add("dg-cell-input", "dg-cell-input--name");
          pickInput.addEventListener("keydown", (e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              finish();
              stepCellEditor(tr, "name", e.shiftKey ? -1 : 1);
            }
          });
          replacePicker.addEventListener("focusout", () => {
            setTimeout(() => {
              if (!finished && !replacePicker.contains(document.activeElement)) finish();
            }, 140);
          });
          activeCellEditor = { row, key: "name", td: cName, finish };
          cName.replaceChildren(replacePicker);
          pickInput.focus();
          pickInput.select();
        };

        if (model.editable) {
          cName.classList.add("dg-cell-editable");
          attachPcCellEditTrigger(cName, startNameEdit, {
            ignoreSelector: ".dg-ed-open-card, .doc-picker, input, button, a",
          });
        }

        const cArt = tr.insertCell();
        cArt.className = "dg-ed-article";
        if (row.article) {
          const copyBtn = node("button", row.article, "dg-copy-article");
          copyBtn.type = "button";
          copyBtn.title = "Нажмите, чтобы скопировать артикул";
          copyBtn.onclick = async () => {
            if (await copyText(row.article)) {
              copyBtn.classList.add("is-copied");
              setTimeout(() => copyBtn.classList.remove("is-copied"), 900);
            }
          };
          cArt.append(copyBtn);
        } else {
          cArt.append(node("span", "—", "dg-empty-cell"));
        }

        const cellDisplays = {};
        const numKeys = showDiscount ? ["quantity", "price", "discount"] : ["quantity", "price"];
        const isCellRequiredMissing = (key) => model.editable && (
          (key === "price" && !(Number(row.price) > 0))
          || (key === "quantity" && !(Number(row.quantity) > 0))
        );
        const formatCellVal = (key) => {
          if (key === "quantity") {
            if (isCellRequiredMissing("quantity")) return "";
            return Number.isFinite(Number(row.quantity)) ? qtyFmt.format(Number(row.quantity)) : "—";
          }
          if (key === "price") {
            if (isCellRequiredMissing("price")) return "";
            return Number.isFinite(Number(row.price)) ? money.format(Number(row.price)) : "—";
          }
          if (key === "discount") return Number.isFinite(Number(row.discount)) ? qtyFmt.format(Number(row.discount)) : "0";
          const a = rowAmounts(row);
          if (model.editable && !(Number(row.price) > 0) && a.sum === 0) return "";
          return Number.isFinite(a.sum) ? money.format(a.sum) : "—";
        };
        const syncRequiredCellClass = (cell, key) => {
          cell.classList.toggle("dg-cell-required", isCellRequiredMissing(key) && activeCellEditor?.td !== cell);
        };
        const editableOrder = ["name", ...numKeys, "sum"];
        const stepCellEditor = (curTr, curKey, dir) => stepPcRowCellEditor(curTr, curKey, dir, {
          fieldOrder: editableOrder,
          siblingFilter: (s) => s.dataset?.dgRow === "1",
        });

        const openNumericEditor = (cell, key) => {
          if (!model.editable) return;
          if (activeCellEditor?.td === cell) return;
          closeActiveCellEditor(true);
          cell.classList.remove("dg-cell-required");
          cell.classList.add("dg-cell-editing");

          const snapshot = {
            quantity: row.quantity,
            price: row.price,
            discount: row.discount,
            total: row.total,
          };
          const initialRaw = key === "sum"
            ? (() => { const a = rowAmounts(row); return Number.isFinite(a.sum) ? String(a.sum) : ""; })()
            : (Number.isFinite(Number(row[key])) ? String(row[key]) : "");

          let finished = false;
          const el = input("number", initialRaw, v => {
            if (key === "sum") {
              const entered = v === "" ? NaN : Number(v);
              const qty = Number(row.quantity);
              const factor = 1 - (Number(row.discount) || 0) / 100;
              if (Number.isFinite(entered) && entered >= 0 && qty > 0 && factor > 0) {
                row.price = amount(entered / (qty * factor));
                delete row.total;
                delete row.sum;
                update("sum");
              }
            } else {
              row[key] = v === "" ? NaN : Number(v);
              delete row.total;
              delete row.sum;
              update("field");
            }
          }, key !== "sum");

          el.dataset.key = key;
          el.className = `dg-cell-input dg-cell-input--inline${key === "sum" ? " dg-cell-input--sum" : ""}`;
          el.setAttribute("aria-label", ({ quantity: "Количество", price: "Цена", discount: "Скидка", sum: "Сумма" })[key]);
          el.step = key === "quantity" ? "0.001" : "0.01";
          el.min = key === "quantity" ? "0.001" : (key === "price" || key === "sum") ? "0" : "-1000";
          if (key === "discount") el.max = "100";

          const finish = (commit = true) => {
            if (finished) return;
            finished = true;
            if (activeCellEditor?.td === cell) activeCellEditor = null;
            if (!commit) {
              row.quantity = snapshot.quantity;
              row.price = snapshot.price;
              row.discount = snapshot.discount;
              if (snapshot.total !== undefined) row.total = snapshot.total;
              else delete row.total;
            }
            cell.classList.remove("dg-cell-editing");
            update("commit");
          };

          el.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              finish(false);
            } else if (e.key === "Tab") {
              e.preventDefault();
              finish(true);
              stepCellEditor(tr, key, e.shiftKey ? -1 : 1);
            }
          });
          el.addEventListener("blur", () => finish(true));

          activeCellEditor = { row, key, td: cell, finish };
          cell.replaceChildren(el);
          el.focus();
          el.select();
        };

        for (const key of numKeys) {
          const cell = tr.insertCell();
          cell.className = `dg-ed-num dg-align-right${model.editable ? " dg-cell-editable" : ""}`;
          cell.dataset.dgEditCell = key;
          cell.setAttribute("aria-label", ({ quantity: "Количество", price: "Цена", discount: "Скидка" })[key]);
          cell.textContent = formatCellVal(key);
          syncRequiredCellClass(cell, key);
          cellDisplays[key] = cell;
          if (model.editable) {
            attachPcCellEditTrigger(cell, () => openNumericEditor(cell, key));
          }
        }

        if (showStock) {
          const cOrig = tr.insertCell();
          cOrig.className = "dg-ed-stock-o dg-align-right";
          const origVal = Number(row.stockOrig) || 0;
          if (origVal > 0) {
            cOrig.textContent = qtyFmt.format(origVal);
            cOrig.title = `Свободный остаток этого товара: ${qtyFmt.format(origVal)}`;
          }
          const cRepl = tr.insertCell();
          cRepl.className = "dg-ed-stock-z dg-align-right";
          const replVal = Number(row.stockRepl) || 0;
          if (replVal > 0) {
            cRepl.append(createStockReplacementTrigger({
              product: {
                id: row.productId,
                name: row.name,
                article: row.article,
                stockRepl: replVal,
                stockDetails: row.stockDetails || null,
              },
              total: origVal + replVal,
              replacement: replVal,
              popover: receiptStockPopover,
              cardUrl: catalogueUrl,
            }));
          }
        }

        const sumCell = tr.insertCell();
        const initAmts = rowAmounts(row);
        sumCell.className = `dg-ed-sum dg-align-right dg-ed-sum-val${model.editable ? " dg-cell-editable" : ""}`;
        sumCell.dataset.dgEditCell = "sum";
        sumCell.setAttribute("aria-label", "Сумма");
        sumCell.textContent = formatCellVal("sum");
        cellDisplays.sum = sumCell;
        if (model.editable) {
          attachPcCellEditTrigger(sumCell, () => openNumericEditor(sumCell, "sum"));
        }

        const vatRateCell = showVatCols ? tr.insertCell() : null;
        const taxCell = showVatCols ? tr.insertCell() : null;
        const totalCell = showVatCols ? tr.insertCell() : null;
        const paintVatRateDisplay = () => {
          if (!vatRateCell) return;
          vatRateCell.classList.remove("dg-cell-editing");
          const label = row.vatRateName || (Number(row.rate) > 0 ? `${row.rate}%` : "Без НДС");
          vatRateCell.textContent = label;
        };
        if (vatRateCell) {
          vatRateCell.className = `dg-ed-vat-rate dg-align-center${model.editable && model.vatRates.length ? " dg-cell-editable" : ""}`;
          vatRateCell.dataset.dgEditCell = "vatRate";
          paintVatRateDisplay();
          if (model.editable && model.vatRates.length) {
            attachPcCellEditTrigger(vatRateCell, () => {
              if (activeCellEditor?.td === vatRateCell) return;
              closeActiveCellEditor(true);
              vatRateCell.classList.add("dg-cell-editing");
              const sel = document.createElement("select");
              sel.className = "dg-cell-select";
              sel.setAttribute("aria-label", "Ставка НДС");
              for (const vr of model.vatRates) {
                const opt = document.createElement("option");
                opt.value = vr.id;
                opt.textContent = vr.name;
                if (vr.id === row.vatRateId || (!row.vatRateId && vr.name === row.vatRateName)) opt.selected = true;
                sel.append(opt);
              }
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                if (activeCellEditor?.td === vatRateCell) activeCellEditor = null;
                paintVatRateDisplay();
              };
              sel.addEventListener("change", () => {
                const chosen = model.vatRates.find(vr => vr.id === sel.value);
                if (chosen) {
                  row.vatRateId = chosen.id;
                  row.vatRateName = chosen.name;
                  row.rate = chosen.rate;
                  row.vatCalc = chosen.calc;
                  delete row.total;
                  delete row.sum;
                  markDirty();
                  update("vat");
                }
                finish();
              });
              sel.addEventListener("blur", finish);
              sel.addEventListener("keydown", (ke) => {
                if (ke.key === "Escape") { ke.preventDefault(); ke.stopPropagation(); finish(); }
              });
              activeCellEditor = { row, key: "vatRate", td: vatRateCell, finish };
              vatRateCell.replaceChildren(sel);
              sel.focus();
            });
          }
        }
        if (taxCell) {
          taxCell.className = "dg-ed-sum dg-align-right";
          taxCell.textContent = initAmts.tax > 0 ? money.format(initAmts.tax) : "";
        }
        if (totalCell) {
          totalCell.className = "dg-ed-sum dg-align-right dg-ed-sum-val";
          totalCell.textContent = Number.isFinite(initAmts.total) ? money.format(initAmts.total) : "—";
        }

        const update = (source = "field") => {
          const a = rowAmounts(row);
          tr.classList.toggle("is-had-stock", !row.service && Boolean(row.hadStockBefore) && Number(row.quantity) > 0);
          for (const k of numKeys) {
            const c = cellDisplays[k];
            if (c && activeCellEditor?.td !== c) {
              c.textContent = formatCellVal(k);
              syncRequiredCellClass(c, k);
            }
          }
          if (activeCellEditor?.td !== sumCell || source === "commit") {
            sumCell.textContent = formatCellVal("sum");
          }
          if (taxCell) taxCell.textContent = a.tax > 0 ? money.format(a.tax) : "";
          if (totalCell) totalCell.textContent = Number.isFinite(a.total) ? money.format(a.total) : "—";
          totals();
          if (!row.service && row.productId) {
            syncReceiptBatteryBanner();
          }
        };

        if (showBuyer) {
          const cBuyer = tr.insertCell();
          cBuyer.className = "dg-ed-buyer";
          cBuyer.title = row.buyer || "";
          if (row.buyerOrderId && row.buyer) {
            const bLink = node("button", row.buyer, "dg-buyer-order-link");
            bLink.type = "button";
            bLink.title = `Открыть ${row.buyerOrderKind === "workOrder" ? "заказ-наряд" : "заказ покупателя"} № ${row.buyerOrderNumber || ""}`.trim();
            bLink.onclick = (e) => {
              e.stopPropagation();
              if (row.buyerOrderKind === "workOrder") {
                window.__aggregatorRepairsBridge?.openWorkOrder({
                  documentId: row.buyerOrderId,
                  number: row.buyerOrderNumber || "",
                  date: row.buyerOrderDate || "",
                  vehicleName: row.buyer,
                });
              } else {
                window.__aggregatorRepairsBridge?.openCustomerOrder({
                  documentId: row.buyerOrderId,
                  number: row.buyerOrderNumber || "",
                  date: row.buyerOrderDate || "",
                  customerName: row.buyer,
                });
              }
            };
            cBuyer.append(bLink);
          } else if (row.buyer) {
            cBuyer.textContent = row.buyer;
          }
        }

        frag.append(tr);
      });
      body.append(frag);
      if (!visibleRows.length && !addingInlineRow) {
        const emptyText = needle
          ? `По запросу «${rowFilterQuery.trim()}» строки не найдены.`
          : (service ? "В накладной пока нет услуг — нажмите «+ Добавить услугу»." : "В накладной пока нет товаров — нажмите «+ Добавить товар» или отсканируйте штрихкод.");
        viewport.replaceChildren(t, node("div", emptyText, "dg-empty-table"));
      } else {
        viewport.replaceChildren(t);
      }
    }

    function renderRows() {
      const goodsCount = model.rows.filter(r => !r.service).length;
      const servicesCount = model.rows.filter(r => r.service).length;
      if (goodsCount > 0) showGoodsTab = true;
      if (servicesCount > 0) showServicesTab = true;

      tabs.replaceChildren();
      tabSumEls.clear();
      const visibleTypes = [];
      if (showGoodsTab || !showServicesTab) visibleTypes.push(false);
      if (showServicesTab) visibleTypes.push(true);

      for (const type of visibleTypes) {
        const count = type ? servicesCount : goodsCount;
        const tab = node("button", undefined, "dg-tab");
        tab.type = "button";
        tab.setAttribute("aria-pressed", String(service === type));
        const sumSpan = node("span", `${money.format(sumOfType(type))} ₽`, "dg-tab__sum");
        tabSumEls.set(type, sumSpan);
        tab.append(
          svgIcon(type ? WRENCH_ICON_PATHS : BOX_ICON_PATHS, "dg-tab__icon"),
          node("span", `${type ? "Услуги" : "Товары"} (${count})`),
          sumSpan,
        );
        tab.onclick = () => { addingInlineRow = false; service = type; renderRows(); };
        tabs.append(tab);
      }

      rowFilterInput.placeholder = service ? "Поиск по услугам в накладной…" : "Поиск по товарам в накладной…";
      const primaryLbl = service ? "Добавить услугу" : "Добавить товар";
      const primarySpan = primaryAddBtn.querySelector(".dg-btn__label");
      if (primarySpan) primarySpan.textContent = primaryLbl;
      primaryAddBtn.setAttribute("aria-label", `+ ${primaryLbl}`);
      primaryAddBtn.hidden = !model.editable;
      mobileScanBtn.hidden = !model.editable || service;
      if (model.editable && !service && !showServicesTab) {
        const secSpan = secondaryTabBtn.querySelector(".dg-btn__label");
        if (secSpan) secSpan.textContent = "Добавить услугу";
        secondaryTabBtn.setAttribute("aria-label", "+ Добавить услугу");
        secondaryTabBtn.hidden = false;
      } else if (model.editable && service && !showGoodsTab) {
        const secSpan = secondaryTabBtn.querySelector(".dg-btn__label");
        if (secSpan) secSpan.textContent = "Добавить товар";
        secondaryTabBtn.setAttribute("aria-label", "+ Добавить товар");
        secondaryTabBtn.hidden = false;
      } else {
        secondaryTabBtn.hidden = true;
      }

      paintEditorTable();
      syncClipboardButtons();
      totals();
      syncReceiptBatteryBanner();
    }

    fields.append(headerWrap, docSection, footer);
    const lockBannerHost = node("div", undefined, "dg-doc-lock-host");
    const batteryBanner = createBatterySerialsBanner({
      mode: "receipt",
      documentType: "receipt",
      documentId: saved.documentId || "",
      readOnly: !model.editable,
      allowSaveWithoutSerials: true,
      showOnlySelected: true,
      onSelectProduct: (pid) => {
        const match = model.rows.find((r) => !r.service && r.productId === pid);
        if (!match) return;
        if (service) {
          service = false;
          renderRows();
        }
        selectedRows.clear();
        selectedRows.add(match);
        selectedRowRef = match;
        for (const [tr, rowObj] of editorRowMap) {
          const isMatch = rowObj === match;
          tr.classList.toggle("is-selected", isMatch);
          if (isMatch) tr.scrollIntoView({ block: "nearest" });
        }
        syncClipboardButtons();
      },
      onChange: () => {
        markDirty();
        message.textContent = "";
        delete message.dataset.tone;
        notifyTabsChanged();
      },
    });
    if (model.batterySerials) {
      const initialIds = model.rows.filter((r) => !r.service && r.productId).map((r) => r.productId);
      batteryBanner.applyContext(model.batterySerials, { resetDirty: true, checkedIds: initialIds });
    }
    syncReceiptBatterySelection = () => {
      const activeRow = selectedRowRef && selectedRows.has(selectedRowRef)
        ? selectedRowRef
        : [...selectedRows][0] || null;
      const selectedPid = activeRow && !activeRow.service ? (activeRow.productId || "") : "";
      batteryBanner.setSelectedProduct(selectedPid);
    };
    const syncReceiptBatteryBanner = () => {
      syncReceiptBatterySelection();
      const goodsItems = model.rows
        .filter((r) => !r.service && r.productId)
        .map((r) => ({ productId: r.productId, name: r.name || "", quantity: Number(r.quantity) || 0 }));
      void batteryBanner.syncItems(goodsItems, { fetchMissing: true });
    };
    const renderReceiptPresenceBanner = () => {
      const others = lockSession?.getOthers?.() ?? [];
      const hasOthers = others.length > 0;
      applyDocumentLockState(form, hasOthers);
      lockBannerHost.replaceChildren();
      lockBannerHost.hidden = !hasOthers;
      if (!hasOthers) return;
      lockBannerHost.append(createDocumentLockBanner({
        others,
        documentLabel: "Приходная накладная",
        onRetry: async () => {
          await lockSession?.retry();
          renderReceiptPresenceBanner();
        },
      }));
    };
    lockSession?.setCallbacks?.({
      getEditing: () => tabDirty,
      onOthersChanged: () => renderReceiptPresenceBanner(),
    });
    renderReceiptPresenceBanner();
    let activeFormSection = "main"; // "main" | "files"
    let formNavBar = null;
    let filesPane = null;
    let filesKbNav = null;
    let filesAbort = null;
    let checkHasReceiptFiles = async () => false;
    let pendingUploadFiles = [];

    {
      let filesList = Array.isArray(model.files) ? [...model.files] : [];
      let filesLoaded = !saved.documentId || Array.isArray(model.files);
      let filesLoading = false;
      let filesQuery = "";
      let filesSortKey = "modifiedAt";
      let filesSortDir = "desc";
      let selectedFileId = "";
      let visibleFiles = [];
      let fileRowEls = [];

      const filesTabLabel = () => {
        const total = filesList.length + pendingUploadFiles.length;
        return total > 0 ? `Файлы (${total})` : "Файлы";
      };
      const PAPERCLIP_ICON = ["M12.2 6.3 6.8 11.7a2 2 0 1 1-2.8-2.8l6.2-6.2a3.2 3.2 0 1 1 4.5 4.5l-6.4 6.4a4.4 4.4 0 0 1-6.2-6.2l5.6-5.6"];
      const DOWNLOAD_ICON = ["M8 2.5v7.5", "M5.2 7.4 8 10.2l2.8-2.8", "M3 12.8h10"];

      const sectionTabs = createTableSectionTabs([
        {
          id: "main",
          label: "Основное",
          icon: DOC_ICON_PATHS,
          active: true,
          onClick: () => switchFormSection("main"),
        },
        {
          id: "files",
          label: filesTabLabel(),
          icon: PAPERCLIP_ICON,
          active: false,
          onClick: () => switchFormSection("files"),
        },
      ]);
      formNavBar = node("div", undefined, "dg-receipt-nav-bar");
      formNavBar.append(sectionTabs.el);

      filesPane = node("div", undefined, "dg-receipt-files-pane");
      filesPane.hidden = true;

      const filesSubtitleText = saved.documentId
        ? (`Присоединенные файлы: Приходная накладная № ${model.number || "—"}`
          + (model.incomingNumber ? ` (вх. ${model.incomingNumber})` : ""))
        : "Присоединенные файлы: Новая приходная накладная (файлы загрузятся в 1С при записи/проведении)";
      const filesHead = node("div", filesSubtitleText, "dg-receipt-files-head");

      const filesBanner = node("div", "", "dg-banner");
      filesBanner.setAttribute("role", "status");
      filesBanner.setAttribute("aria-live", "polite");
      filesBanner.hidden = true;
      const setFilesBanner = (text, tone = "info") => {
        filesBanner.textContent = text || "";
        filesBanner.dataset.tone = tone;
        filesBanner.hidden = !text;
      };

      const openFileRecord = (file, forceDownload = false) => {
        if (!file || !saved.documentId) return;
        if (file.encrypted) {
          setFilesBanner(`Файл «${file.fileName || file.name}» зашифрован. Откройте его в 1С.`, "error");
          return;
        }
        setFilesBanner("");
        const ext = String(file.extension || "").trim().toLowerCase().replace(/^\.+/, "");
        const canPreview = !forceDownload && PREVIEWABLE_FILE_EXTS.has(ext);
        const baseUrl = `/api/purchasing/receipts/${encodeURIComponent(saved.documentId)}/files/${encodeURIComponent(file.id)}`;
        if (canPreview) {
          window.open(baseUrl, "_blank", "noopener,noreferrer");
        } else {
          const a = document.createElement("a");
          a.href = `${baseUrl}?download=1`;
          a.download = file.fileName || file.name || "file";
          a.rel = "noopener noreferrer";
          a.style.display = "none";
          document.body.append(a);
          a.click();
          a.remove();
        }
      };

      const UPLOAD_ICON = ["M8 10.5V3", "M5.2 5.6 8 2.8l2.8 2.8", "M3 12.8h10"];
      const fileUploadInput = document.createElement("input");
      fileUploadInput.type = "file";
      fileUploadInput.multiple = true;
      fileUploadInput.accept = ".pdf,.png,.jpg,.jpeg,.webp,.gif,.tif,.tiff,.bmp,.doc,.docx,.xls,.xlsx,.txt,.csv,.xml";
      fileUploadInput.hidden = true;

      let uploadingFiles = false;
      const IMAGE_EXT_RE = /\.(jpe?g|png|webp|bmp|gif)$/i;
      const isPreviewableImageFile = (file) => Boolean(
        file && (
          (typeof file.type === "string" && /^image\/(jpeg|png|webp|bmp|gif)$/i.test(file.type))
          || IMAGE_EXT_RE.test(file.name || "")
        ),
      );

      const readFileAsBase64 = (file) => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === "string" ? reader.result : "";
          const commaIdx = result.indexOf(",");
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error(`Не удалось прочитать файл «${file.name}».`));
        reader.readAsDataURL(file);
      });

      const rotateImageToBase64 = (img, angle, file) => new Promise((resolve, reject) => {
        const normalized = ((angle % 360) + 360) % 360;
        const swap = normalized === 90 || normalized === 270;
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          reject(new Error(`Не удалось обработать изображение «${file.name}».`));
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = swap ? h : w;
        canvas.height = swap ? w : h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Браузер не поддерживает обработку изображения."));
          return;
        }
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((normalized * Math.PI) / 180);
        ctx.drawImage(img, -w / 2, -h / 2);
        const mime = /^image\/png$/i.test(file.type) || /\.png$/i.test(file.name)
          ? "image/png"
          : /^image\/webp$/i.test(file.type) || /\.webp$/i.test(file.name)
            ? "image/webp"
            : "image/jpeg";
        const dataUrl = mime === "image/png" ? canvas.toDataURL(mime) : canvas.toDataURL(mime, 0.92);
        const commaIdx = dataUrl.indexOf(",");
        resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
      });

      const previewAndRotateImageFile = (file, index, total) => new Promise((resolve) => {
        const objectUrl = URL.createObjectURL(file);
        const dialog = node("dialog", undefined, "dg-confirm-dialog dg-file-preview-dialog");
        const box = node("div", undefined, "dg-confirm-dialog__box dg-file-preview__box");
        const head = node("div", undefined, "dg-confirm-dialog__head");
        const titleText = total > 1
          ? `Предпросмотр фото (${index + 1} из ${total}): ${file.name}`
          : `Предпросмотр фото: ${file.name}`;
        head.append(node("h3", titleText, "dg-confirm-dialog__title"));
        const closeX = node("button", "×", "dg-confirm-dialog__close");
        closeX.type = "button";
        closeX.setAttribute("aria-label", "Отмена");
        head.append(closeX);

        const stage = node("div", undefined, "dg-file-preview__stage");
        const previewCanvas = document.createElement("canvas");
        previewCanvas.className = "dg-file-preview__canvas";
        stage.append(previewCanvas);

        const img = new Image();
        let angle = 0;
        let zoom = 1; // 1 = fit to stage; >1 = zoomed in
        let imageLoaded = false;

        const paintPreview = () => {
          if (!imageLoaded) return;
          const normalized = ((angle % 360) + 360) % 360;
          const swap = normalized === 90 || normalized === 270;
          const nw = img.naturalWidth || 1;
          const nh = img.naturalHeight || 1;
          const stageW = Math.max(320, (stage.clientWidth || 860) - 24);
          const stageH = Math.max(260, (stage.clientHeight || 520) - 24);
          const srcW = swap ? nh : nw;
          const srcH = swap ? nw : nh;
          const fitScale = Math.min(1, stageW / srcW, stageH / srcH);
          const displayScale = fitScale * zoom;
          const cssW = Math.max(1, Math.round(srcW * displayScale));
          const cssH = Math.max(1, Math.round(srcH * displayScale));
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          // Cap backing store to avoid giant canvases on 4x zoom while keeping text razor-sharp
          const maxCanvasDim = 4096;
          const backingScale = Math.min(dpr, maxCanvasDim / Math.max(cssW, cssH));
          previewCanvas.width = Math.max(1, Math.round(cssW * backingScale));
          previewCanvas.height = Math.max(1, Math.round(cssH * backingScale));
          previewCanvas.style.width = `${cssW}px`;
          previewCanvas.style.height = `${cssH}px`;
          const ctx = previewCanvas.getContext("2d");
          if (!ctx) return;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
          ctx.save();
          ctx.translate(previewCanvas.width / 2, previewCanvas.height / 2);
          ctx.rotate((normalized * Math.PI) / 180);
          const dw = nw * displayScale * backingScale;
          const dh = nh * displayScale * backingScale;
          ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
          stage.classList.toggle("is-zoomed", zoom > 1.01);
          zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
          angleBadge.textContent = normalized ? `${normalized}°` : "";
          angleBadge.hidden = !normalized;
        };

        const setZoom = (nextZoom) => {
          const clamped = Math.max(0.5, Math.min(4, Math.round(nextZoom * 100) / 100));
          if (clamped === zoom) return;
          const prevRatioX = stage.scrollWidth > stage.clientWidth
            ? (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth
            : 0.5;
          const prevRatioY = stage.scrollHeight > stage.clientHeight
            ? (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight
            : 0.5;
          zoom = clamped;
          paintPreview();
          if (zoom > 1) {
            stage.scrollLeft = Math.max(0, prevRatioX * stage.scrollWidth - stage.clientWidth / 2);
            stage.scrollTop = Math.max(0, prevRatioY * stage.scrollHeight - stage.clientHeight / 2);
          }
        };

        // Mouse wheel zoom + click-and-drag panning
        stage.addEventListener("wheel", (e) => {
          if (!imageLoaded) return;
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.25 : 0.8;
          setZoom(zoom * factor);
        }, { passive: false });

        let panState = null;
        stage.addEventListener("pointerdown", (e) => {
          if (e.button !== 0 || zoom <= 1.01) return;
          panState = { x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop };
          stage.classList.add("is-panning");
          stage.setPointerCapture?.(e.pointerId);
        });
        stage.addEventListener("pointermove", (e) => {
          if (!panState) return;
          stage.scrollLeft = panState.left - (e.clientX - panState.x);
          stage.scrollTop = panState.top - (e.clientY - panState.y);
        });
        const stopPan = () => {
          if (!panState) return;
          panState = null;
          stage.classList.remove("is-panning");
        };
        stage.addEventListener("pointerup", stopPan);
        stage.addEventListener("pointercancel", stopPan);

        const actions = node("div", undefined, "dg-confirm-dialog__actions dg-file-preview__actions");
        const leftTools = node("div", undefined, "dg-file-preview__rotate-group");
        const rotLeftBtn = node("button", "⟲ Влево", "dg-btn dg-btn--outline");
        rotLeftBtn.type = "button";
        rotLeftBtn.title = "Повернуть на 90° против часовой (←)";
        const rotRightBtn = node("button", "⟳ Вправо", "dg-btn dg-btn--outline");
        rotRightBtn.type = "button";
        rotRightBtn.title = "Повернуть на 90° по часовой (→)";
        const angleBadge = node("span", "", "dg-file-preview__angle");
        angleBadge.hidden = true;

        const zoomOutBtn = node("button", "−", "dg-btn dg-btn--outline dg-file-preview__zoom-btn");
        zoomOutBtn.type = "button";
        zoomOutBtn.title = "Уменьшить (-)";
        const zoomResetBtn = node("button", "100%", "dg-btn dg-btn--outline dg-file-preview__zoom-reset");
        zoomResetBtn.type = "button";
        zoomResetBtn.title = "Сбросить масштаб / 200%";
        const zoomInBtn = node("button", "+", "dg-btn dg-btn--outline dg-file-preview__zoom-btn");
        zoomInBtn.type = "button";
        zoomInBtn.title = "Увеличить (+)";

        leftTools.append(rotLeftBtn, rotRightBtn, angleBadge, zoomOutBtn, zoomResetBtn, zoomInBtn);

        const rightTools = node("div", undefined, "dg-file-preview__confirm-group");
        const cancelBtn = node("button", total > 1 ? "Пропустить" : "Отмена", "dg-btn dg-btn--outline");
        cancelBtn.type = "button";
        const uploadBtn = node("button", "Загрузить", "dg-btn dg-btn--primary");
        uploadBtn.type = "button";
        rightTools.append(cancelBtn, uploadBtn);
        actions.append(leftTools, rightTools);

        const finish = (decision) => {
          URL.revokeObjectURL(objectUrl);
          if (dialog.open) dialog.close();
          dialog.remove();
          resolve(decision);
        };

        rotLeftBtn.onclick = () => { angle = (angle + 270) % 360; paintPreview(); };
        rotRightBtn.onclick = () => { angle = (angle + 90) % 360; paintPreview(); };
        zoomOutBtn.onclick = () => setZoom(zoom / 1.35);
        zoomInBtn.onclick = () => setZoom(zoom * 1.35);
        zoomResetBtn.onclick = () => setZoom(zoom > 1.05 ? 1 : 2);
        closeX.onclick = () => finish(null);
        cancelBtn.onclick = () => finish(null);
        uploadBtn.onclick = async () => {
          if (!imageLoaded || angle === 0) {
            finish({ fileName: file.name, rotate: false, img: null, angle: 0 });
            return;
          }
          uploadBtn.disabled = true;
          try {
            const dataBase64 = await rotateImageToBase64(img, angle, file);
            finish({ fileName: file.name, rotate: true, dataBase64 });
          } catch {
            finish({ fileName: file.name, rotate: false, img: null, angle: 0 });
          }
        };
        dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
        dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(null); });
        dialog.addEventListener("keydown", (e) => {
          if (e.key === "ArrowLeft") { e.preventDefault(); angle = (angle + 270) % 360; paintPreview(); }
          else if (e.key === "ArrowRight") { e.preventDefault(); angle = (angle + 90) % 360; paintPreview(); }
          else if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom(zoom * 1.35); }
          else if (e.key === "-" || e.key === "_") { e.preventDefault(); setZoom(zoom / 1.35); }
          else if (e.key === "0") { e.preventDefault(); setZoom(1); }
        });

        img.onload = () => {
          imageLoaded = true;
          paintPreview();
        };
        img.onerror = () => {
          stage.textContent = "Не удалось отобразить предпросмотр. Файл можно загрузить без поворота.";
          rotLeftBtn.disabled = true;
          rotRightBtn.disabled = true;
        };
        img.src = objectUrl;

        box.append(head, stage, actions);
        dialog.append(box);
        document.body.append(dialog);
        dialog.showModal();
        uploadBtn.focus();
      });

      const uploadReceiptFiles = async (rawFiles) => {
        const selected = Array.from(rawFiles || []).filter(Boolean);
        if (!selected.length || uploadingFiles) return;
        uploadingFiles = true;
        uploadFileBtn.disabled = true;
        let uploadedCount = 0;
        let lastUploadedName = "";
        let uploadOverlay = null;
        try {
          for (let i = 0; i < selected.length; i += 1) {
            const file = selected[i];
            if (file.size === 0) {
              throw new Error(`Файл «${file.name}» пустой.`);
            }
            if (file.size > 10 * 1024 * 1024) {
              throw new Error(`Файл «${file.name}» превышает 10 МБ.`);
            }
            let dataBase64 = "";
            if (isPreviewableImageFile(file)) {
              const decision = await previewAndRotateImageFile(file, i, selected.length);
              if (!decision) continue;
              dataBase64 = decision.rotate ? decision.dataBase64 : await readFileAsBase64(file);
            } else {
              dataBase64 = await readFileAsBase64(file);
            }
            const decodedBytes = Math.ceil((dataBase64.length * 3) / 4);
            if (decodedBytes > 10 * 1024 * 1024) {
              throw new Error(`Файл «${file.name}» после поворота превышает 10 МБ.`);
            }
            if (!saved.documentId) {
              const dotIdx = file.name.lastIndexOf(".");
              const ext = dotIdx > 0 ? file.name.slice(dotIdx + 1).toLowerCase() : "";
              const baseName = dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name;
              const pendingId = `pending:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
              pendingUploadFiles.push({
                id: pendingId,
                pending: true,
                name: baseName,
                fileName: file.name,
                extension: ext,
                size: decodedBytes,
                modifiedAt: new Date().toISOString(),
                editor: "Ожидает записи",
                description: "Будет загружен в 1С при записи или проведении",
                dataBase64,
              });
              selectedFileId = pendingId;
              uploadedCount += 1;
              lastUploadedName = file.name;
              markDirty();
              renderFilesTable();
              continue;
            }
            const progress = selected.length > 1 ? ` (${i + 1} из ${selected.length})` : "";
            const uploadMsg = `Загрузка файла «${file.name}»${progress}…`;
            setFilesBanner(uploadMsg, "loading");
            if (!uploadOverlay) {
              uploadOverlay = showDocPostingOverlay(form, {
                title: "Сохранение файла",
                subtitle: uploadMsg,
              });
            } else {
              uploadOverlay.update({ subtitle: uploadMsg });
            }
            const res = await fetch(`/api/purchasing/receipts/${encodeURIComponent(saved.documentId)}/files`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ fileName: file.name, dataBase64 }),
              signal: AbortSignal.timeout(90_000),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
              throw new Error(data?.message || `Не удалось загрузить файл «${file.name}».`);
            }
            filesList = Array.isArray(data?.items) ? data.items : filesList;
            filesLoaded = true;
            if (data?.fileId) selectedFileId = data.fileId;
            uploadedCount += 1;
            lastUploadedName = file.name;
            renderFilesTable();
          }
          if (uploadedCount > 0) {
            if (!saved.documentId) {
              setFilesBanner(
                uploadedCount === 1
                  ? `Файл «${lastUploadedName}» добавлен. Нажмите «Записать» или «Провести», чтобы сохранить накладную и прикрепить файл в 1С.`
                  : `Добавлено файлов: ${uploadedCount}. Нажмите «Записать» или «Провести», чтобы сохранить накладную и прикрепить файлы в 1С.`,
                "success",
              );
            } else {
              const postHint = !model.posted ? " Нажмите «Провести» или «Провести и закрыть», чтобы провести накладную." : "";
              setFilesBanner(
                (uploadedCount === 1
                  ? `Файл «${lastUploadedName}» прикреплён к накладной.`
                  : `Прикреплено файлов: ${uploadedCount}.`) + postHint,
                "success",
              );
            }
          } else {
            setFilesBanner("");
          }
        } catch (err) {
          setFilesBanner(err?.message || "Не удалось загрузить файл.", "error");
        } finally {
          uploadOverlay?.close();
          uploadingFiles = false;
          uploadFileBtn.disabled = false;
          fileUploadInput.value = "";
        }
      };

      fileUploadInput.addEventListener("change", () => {
        if (fileUploadInput.files?.length) void uploadReceiptFiles(fileUploadInput.files);
      });

      const uploadFileBtn = createTableActionButton({
        label: "Загрузить файл",
        icon: UPLOAD_ICON,
        variant: "primary",
        title: "Прикрепить отсканированный документ или файл (до 10 МБ)",
        onClick: () => { fileUploadInput.click(); },
      });

      const openFileBtn = createTableActionButton({
        label: "Открыть",
        icon: ICONS.openDoc,
        variant: "outline",
        title: "Открыть выбранный файл (Enter)",
        onClick: () => {
          const chosen = visibleFiles.find((f) => f.id === selectedFileId) || visibleFiles[0];
          if (chosen) openFileRecord(chosen, false);
        },
      });
      const downloadFileBtn = createTableActionButton({
        label: "Скачать",
        icon: DOWNLOAD_ICON,
        variant: "outline",
        title: "Скачать выбранный файл",
        onClick: () => {
          const chosen = visibleFiles.find((f) => f.id === selectedFileId) || visibleFiles[0];
          if (chosen) openFileRecord(chosen, true);
        },
      });
      openFileBtn.disabled = true;
      downloadFileBtn.disabled = true;

      const filesSearchCtrl = createToolbarSearch({
        placeholder: "Поиск по файлам…",
        ariaLabel: "Поиск по прикреплённым файлам",
        onInput: (val) => {
          filesQuery = val.trim().toLowerCase();
          renderFilesTable();
        },
        onClear: () => {
          filesQuery = "";
          renderFilesTable();
        },
      });
      const filesMoreBtn = createMoreMenuButton({
        onRefresh: () => void loadReceiptFiles(true),
      });
      const filesToolbar = createTableToolbar({
        left: [uploadFileBtn, openFileBtn, downloadFileBtn],
        right: [filesSearchCtrl.el, filesMoreBtn],
        className: "dg-receipt-files-toolbar",
      });

      const filesScroll = node("div", undefined, "dg-scroll dg-doc-scroll dg-receipt-files-scroll");
      const filesTableHost = node("div", undefined, "dg-receipt-files-table-host");
      filesScroll.append(filesTableHost, fileUploadInput);
      filesScroll.addEventListener("dragover", (e) => {
        e.preventDefault();
        filesScroll.classList.add("is-dragover");
      });
      filesScroll.addEventListener("dragleave", () => {
        filesScroll.classList.remove("is-dragover");
      });
      filesScroll.addEventListener("drop", (e) => {
        e.preventDefault();
        filesScroll.classList.remove("is-dragover");
        if (e.dataTransfer?.files?.length) void uploadReceiptFiles(e.dataTransfer.files);
      });

      const filesFooter = node("footer", undefined, "dg-footer");
      const filesFooterLeft = node("div", undefined, "dg-footer__left");
      const filesCountMeta = node("span", "Всего файлов: 0", "dg-footer__meta");
      filesFooterLeft.append(filesCountMeta);
      const filesFooterRight = node("div", undefined, "dg-footer__right");
      const moveFilesSel = (dir) => {
        if (!visibleFiles.length) return;
        const curIdx = visibleFiles.findIndex((f) => f.id === selectedFileId);
        let nextIdx = 0;
        if (dir === "top") nextIdx = 0;
        else if (dir === "end") nextIdx = visibleFiles.length - 1;
        else if (dir === "up") nextIdx = curIdx <= 0 ? 0 : curIdx - 1;
        else if (dir === "down") nextIdx = curIdx < 0 ? 0 : Math.min(visibleFiles.length - 1, curIdx + 1);
        selectedFileId = visibleFiles[nextIdx].id;
        syncFilesSelection();
        fileRowEls[nextIdx]?.scrollIntoView({ block: "nearest" });
      };
      const filesNavCluster = createListNavCluster({
        onTop: () => moveFilesSel("top"),
        onUp: () => moveFilesSel("up"),
        onDown: () => moveFilesSel("down"),
        onEnd: () => moveFilesSel("end"),
      });
      filesFooterRight.append(filesNavCluster.el);
      filesFooter.append(filesFooterLeft, filesFooterRight);

      const filesSection = node("div", undefined, "dg-doc-section dg-receipt-files-section");
      filesSection.append(filesHead, filesToolbar.el, filesScroll);
      const filesCtxMenu = createContextMenu();
      filesPane.append(filesBanner, filesSection, filesFooter, filesCtxMenu.el);
      document.addEventListener("pointerdown", (e) => {
        if (filesCtxMenu.isOpen() && !filesCtxMenu.el.contains(e.target)) filesCtxMenu.close();
      }, true);

      const markFileForDeletion = async (file) => {
        if (!file) return;
        if (file.pending) {
          pendingUploadFiles = pendingUploadFiles.filter((f) => f.id !== file.id);
          renderFilesTable();
          setFilesBanner(`Файл «${file.fileName || file.name}» убран из очереди загрузки.`, "info");
          return;
        }
        if (!saved.documentId) return;
        const confirmed = await dgConfirmDialog({
          title: "Пометка на удаление",
          text: `Пометить файл «${file.fileName || file.name}» на удаление?`,
          confirmLabel: "Пометить на удаление",
          cancelLabel: "Отмена",
          danger: true,
        });
        if (!confirmed) return;
        setFilesBanner(`Помечаем файл «${file.fileName || file.name}» на удаление…`, "loading");
        try {
          const res = await api(true, {
            operation: "receiptFileDelete",
            documentId: saved.documentId,
            fileId: file.id,
          });
          filesList = Array.isArray(res?.items) ? res.items : filesList.filter((f) => f.id !== file.id);
          filesLoaded = true;
          renderFilesTable();
          setFilesBanner(`Файл «${file.fileName || file.name}» помечен на удаление.`, "success");
        } catch (err) {
          setFilesBanner(err?.message || "Не удалось пометить файл на удаление.", "error");
        }
      };

      checkHasReceiptFiles = async () => {
        if (pendingUploadFiles.length > 0) return true;
        if (!saved.documentId) return false;
        if (filesLoaded) return filesList.length > 0;
        try {
          const res = await api(true, { operation: "receiptFiles", documentId: saved.documentId });
          filesList = Array.isArray(res?.items) ? res.items : [];
          filesLoaded = true;
          sectionTabs.tabs.get("files")?.setLabel(filesTabLabel());
          return filesList.length > 0;
        } catch {
          return true;
        }
      };

      const syncFilesSelection = () => {
        const chosen = visibleFiles.find((f) => f.id === selectedFileId);
        const canOpen = Boolean(chosen && !chosen.pending);
        openFileBtn.disabled = !canOpen;
        downloadFileBtn.disabled = !canOpen;
        for (const tr of fileRowEls) {
          tr.classList.toggle("is-selected", tr.dataset.fileId === selectedFileId);
        }
      };

      const FILES_COLS = [
        { key: "extension", label: "Тип", width: 68, align: "center", resizable: false, sortable: true },
        { key: "name", label: "Наименование", minWidth: 240, sortable: true },
        { key: "size", label: "Размер", width: 96, align: "right", sortable: true },
        { key: "modifiedAt", label: "Дата изменения", width: 162, sortable: true, defaultSortDir: "desc" },
        { key: "editor", label: "Отредактировал", width: 185, sortable: true },
        { key: "actions", label: "Действия", width: 176, align: "right", resizable: false, sortable: false },
      ];

      const renderFilesTable = () => {
        sectionTabs.tabs.get("files")?.setLabel(filesTabLabel());
        const combinedFiles = [...pendingUploadFiles, ...filesList];
        const q = filesQuery;
        const filtered = q
          ? combinedFiles.filter((f) => (
            `${f.name || ""} ${f.fileName || ""} ${f.extension || ""} ${f.editor || ""} ${f.description || ""}`
              .toLowerCase()
              .includes(q)
          ))
          : [...combinedFiles];

        filtered.sort((a, b) => {
          const av = filesSortKey === "size" ? (Number(a.size) || 0) : (a[filesSortKey] ?? "");
          const bv = filesSortKey === "size" ? (Number(b.size) || 0) : (b[filesSortKey] ?? "");
          return compareGridValues(av, bv, filesSortDir);
        });
        visibleFiles = filtered;
        if (!visibleFiles.some((f) => f.id === selectedFileId)) {
          selectedFileId = visibleFiles[0]?.id || "";
        }

        const grid = createDataGridTable("receipt-files", FILES_COLS, "dg-receipt-files-table", {
          sortKey: filesSortKey,
          sortDir: filesSortDir,
          onSort: (key, dir) => {
            filesSortKey = key;
            filesSortDir = dir;
            renderFilesTable();
          },
        });

        fileRowEls = [];
        if (visibleFiles.length) {
          const frag = document.createDocumentFragment();
          for (const file of visibleFiles) {
            const tr = document.createElement("tr");
            tr.dataset.fileId = file.id;
            if (file.id === selectedFileId) tr.classList.add("is-selected");

            const tdType = document.createElement("td");
            tdType.className = "dg-align-center";
            const badge = receiptFileBadgeKind(file.extension);
            tdType.append(node("span", badge.label, `dg-file-ext-badge ${badge.cls}`));

            const tdName = document.createElement("td");
            const nameWrap = node("div", undefined, "dg-file-name-cell");
            const nameLink = node("button", file.name || file.fileName || "Файл", "dg-file-open-link");
            nameLink.type = "button";
            nameLink.title = file.fileName ? `Открыть ${file.fileName}` : "Открыть файл";
            nameLink.addEventListener("click", (e) => {
              e.stopPropagation();
              selectedFileId = file.id;
              syncFilesSelection();
              openFileRecord(file, false);
            });
            nameWrap.append(nameLink);
            if (file.extension) {
              nameWrap.append(node("span", `.${file.extension}`, "dg-file-name-ext"));
            }
            if (file.encrypted) {
              nameWrap.append(node("span", "Зашифрован", "dg-badge--muted"));
            }
            if (file.signed) {
              nameWrap.append(node("span", "ЭП", "dg-badge--muted"));
            }
            tdName.append(nameWrap);
            if (file.description) {
              tdName.append(node("div", file.description, "dg-file-desc"));
            }

            const tdSize = node("td", formatReceiptFileSize(file.size), "dg-align-right dg-num");
            const tdDate = node("td", formatReceiptFileDateTime(file.modifiedAt), "dg-num");
            const tdEditor = node("td", file.editor || "—");

            const tdAct = document.createElement("td");
            tdAct.className = "dg-align-right";
            const actWrap = node("div", undefined, "dg-file-actions-cell");
            const ext = String(file.extension || "").trim().toLowerCase().replace(/^\.+/, "");
            const previewable = PREVIEWABLE_FILE_EXTS.has(ext);
            const rowOpenBtn = node("button", file.pending ? "Убрать" : (previewable ? "Открыть" : "Скачать"), "dg-btn dg-btn--outline dg-btn--sm");
            rowOpenBtn.type = "button";
            rowOpenBtn.disabled = Boolean(file.encrypted);
            rowOpenBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              selectedFileId = file.id;
              syncFilesSelection();
              if (file.pending) void markFileForDeletion(file);
              else openFileRecord(file, !previewable);
            });
            actWrap.append(rowOpenBtn);
            if (previewable && !file.pending) {
              const rowDlBtn = node("button", undefined, "dg-btn dg-btn--ghost dg-btn--sm dg-file-dl-btn");
              rowDlBtn.type = "button";
              rowDlBtn.title = "Скачать файл";
              rowDlBtn.setAttribute("aria-label", `Скачать ${file.fileName || file.name}`);
              rowDlBtn.disabled = Boolean(file.encrypted);
              rowDlBtn.append(svgIcon(DOWNLOAD_ICON, "dg-btn__icon"));
              rowDlBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                selectedFileId = file.id;
                syncFilesSelection();
                openFileRecord(file, true);
              });
              actWrap.append(rowDlBtn);
            }
            tdAct.append(actWrap);

            tr.append(tdType, tdName, tdSize, tdDate, tdEditor, tdAct);
            fileRowEls.push(tr);
            frag.append(tr);
          }
          grid.tbody.append(frag);

          grid.tbody.addEventListener("click", (e) => {
            const tr = e.target.closest("tr[data-file-id]");
            if (!tr) return;
            selectedFileId = tr.dataset.fileId;
            syncFilesSelection();
          });
          grid.tbody.addEventListener("dblclick", (e) => {
            if (e.target.closest("button")) return;
            const tr = e.target.closest("tr[data-file-id]");
            if (!tr) return;
            const file = visibleFiles.find((f) => f.id === tr.dataset.fileId);
            if (file && !file.pending) openFileRecord(file, false);
          });
          grid.tbody.addEventListener("contextmenu", (e) => {
            const tr = e.target.closest("tr[data-file-id]");
            if (!tr) return;
            const file = visibleFiles.find((f) => f.id === tr.dataset.fileId);
            if (!file) return;
            e.preventDefault();
            e.stopPropagation();
            selectedFileId = file.id;
            syncFilesSelection();
            filesCtxMenu.open(e, file.pending
              ? [{
                  label: "Убрать из очереди",
                  icon: ICONS.trash,
                  danger: true,
                  run: () => void markFileForDeletion(file),
                }]
              : [
                  {
                    label: "Открыть",
                    icon: ICONS.openDoc,
                    disabled: Boolean(file.encrypted),
                    run: () => openFileRecord(file, false),
                  },
                  {
                    label: "Скачать",
                    icon: DOWNLOAD_ICON,
                    disabled: Boolean(file.encrypted),
                    run: () => openFileRecord(file, true),
                  },
                  { divider: true },
                  {
                    label: "Пометить на удаление",
                    icon: ICONS.trash,
                    danger: true,
                    run: () => void markFileForDeletion(file),
                  },
                ]);
          });
        }

        filesTableHost.replaceChildren(grid.tableEl);
        syncTableEmptyState(filesTableHost, visibleFiles.length ? false : {
          visible: true,
          text: filesLoading
            ? "Загружаем список прикреплённых файлов из 1С…"
            : (q ? "По запросу файлы не найдены." : "К этой приходной накладной файлы не прикреплены."),
        });
        filesCountMeta.textContent = q
          ? `Показано: ${visibleFiles.length} из ${combinedFiles.length}`
          : `Всего файлов: ${combinedFiles.length}`;
        syncFilesSelection();
      };

      const loadReceiptFiles = async (force = false) => {
        if (!saved.documentId) {
          renderFilesTable();
          return;
        }
        if (filesLoaded && !force) {
          renderFilesTable();
          return;
        }
        filesAbort?.abort();
        const ctrl = new AbortController();
        filesAbort = ctrl;
        filesLoading = true;
        setFilesBanner("Загружаем список прикреплённых файлов из 1С…", "loading");
        renderFilesTable();
        try {
          const res = await api(true, { operation: "receiptFiles", documentId: saved.documentId }, ctrl.signal);
          if (filesAbort !== ctrl) return;
          filesList = Array.isArray(res?.items) ? res.items : [];
          model.files = [...filesList];
          filesLoaded = true;
          setFilesBanner("");
        } catch (err) {
          if (err?.name === "AbortError" || filesAbort !== ctrl) return;
          setFilesBanner(err?.message || "Не удалось загрузить прикреплённые файлы из 1С.", "error");
        } finally {
          if (filesAbort === ctrl) {
            filesLoading = false;
            renderFilesTable();
          }
        }
      };

      const switchFormSection = (next) => {
        activeFormSection = next === "files" ? "files" : "main";
        const showFiles = activeFormSection === "files";
        sectionTabs.tabs.get("main")?.setActive(!showFiles);
        sectionTabs.tabs.get("files")?.setActive(showFiles);
        fields.hidden = showFiles;
        filesPane.hidden = !showFiles;
        if (showFiles) {
          priceAlertBar.hidden = true;
          batteryBanner.element.hidden = true;
          void loadReceiptFiles(false);
        } else {
          syncReceiptPriceBanner();
          syncReceiptBatteryBanner();
        }
      };

      filesKbNav = attachPcListKeyboardNav({
        isActive: () => activeFormSection === "files" && activeTabKey === targetKey
          && filesPane.isConnected && !filesPane.hidden && !filesPane.closest("[hidden]"),
        moveSelection: moveFilesSel,
        openSelected: () => {
          const chosen = visibleFiles.find((f) => f.id === selectedFileId);
          if (!chosen) return false;
          openFileRecord(chosen, false);
          return true;
        },
        openOnF2: false,
      });

      renderFilesTable();
    }

    form.append(commands, ...(formNavBar ? [formNavBar] : []), lockBannerHost, batteryBanner.element, priceAlertBar, message, fields, ...(filesPane ? [filesPane] : []), rowCtxMenu);
    viewport.addEventListener("scroll", closeRowCtxMenu, { passive: true });
    form.oninput = form.onchange = event => {
      if (rowSearchCtrl.el.contains(event.target)
        || (filesPane && filesPane.contains(event.target))
        || event.target.closest?.(".dg-inline-add-row")) return;
      markDirty();
      message.textContent = "";
      delete message.dataset.tone;
      if (viewport.contains(event.target)) totals();
      notifyTabsChanged();
    };
    form.onkeydown = event => {
      if (event.key === "Enter" && event.target.tagName === "INPUT") event.preventDefault();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.inert || !model.editable || !event.submitter) return;
      closeActiveCellEditor(true);
      const action = event.submitter.textContent;
      const {
        date,
        partyId,
        contractId,
        organizationId,
        warehouseId,
        supplierOrderId = "",
        customerOrderId = "",
        incomingNumber = "",
        incomingDate = "",
        comment = "",
        upd = false,
      } = model;
      if (!warehouseId || !organizationId) {
        headerNode._expandExtra?.();
        message.textContent = "Укажите склад и организацию в дополнительных реквизитах.";
        message.dataset.tone = "error";
        return;
      }
      const rows = model.rows.map(({ service, line, productId, quantity, price, discount, vatRateId, supplierOrderId: rowSupOrdId, customerOrderId: rowCustOrdId }) => ({
        service: Boolean(service),
        line: Number.isInteger(line) ? line : 0,
        productId,
        quantity,
        price,
        discount: Number.isFinite(Number(discount)) ? Number(discount) : 0,
        ...(vatRateId ? { vatRateId } : {}),
        ...(rowSupOrdId ? { supplierOrderId: rowSupOrdId } : {}),
        ...(rowCustOrdId ? { customerOrderId: rowCustOrdId } : {}),
      }));
      if (rows.some(row => !(row.quantity > 0 && row.price >= 0 && Number.isFinite(row.discount) && row.discount <= 100))) {
        message.textContent = "Проверьте количество, цену и скидку в товарах и услугах.";
        message.dataset.tone = "error";
        return;
      }
      if (isCustomerReturn) {
        const exceeded = model.rows.find((r) => typeof r.maxReturnQty === "number" && r.maxReturnQty > 0 && Number(r.quantity) > r.maxReturnQty + 0.0001);
        if (exceeded) {
          message.textContent = `Нельзя вернуть «${exceeded.name}» в количестве ${exceeded.quantity}: в заказе-основании доступно ${exceeded.maxReturnQty}.`;
          message.dataset.tone = "error";
          return;
        }
      }
      if (action !== "Записать" && !rows.length) {
        message.textContent = "Добавьте товары или услуги.";
        message.dataset.tone = "error";
        return;
      }
      if (action !== "Записать" && batteryBanner.hasBatteries()) {
        const batErr = batteryBanner.validateForPost();
        if (batErr) {
          batteryBanner.revealFirstIncomplete();
          message.textContent = batErr;
          message.dataset.tone = "error";
          return;
        }
      }
      if (!isCustomerReturn && action !== "Записать") {
        const hasFiles = await checkHasReceiptFiles();
        if (!hasFiles) {
          const scanned = await dgConfirmDialog({
            title: "Подтверждение сканирования",
            text: "Бумажный вариант приходной накладной отсканирован?",
            confirmLabel: "Отсканирован",
            cancelLabel: "Не отсканирован",
          });
          if (!scanned) return;
        }
      }
      form.inert = true;
      const isPostReceipt = action !== "Записать";
      message.textContent = isPostReceipt ? "Проведение в 1С…" : "Сохранение в 1С…";
      message.dataset.tone = "loading";
      const postingOverlay = showDocPostingOverlay(form, {
        title: isPostReceipt
          ? (isCustomerReturn ? "Проведение возврата" : "Проведение приходной накладной")
          : (isCustomerReturn ? "Запись возврата" : "Запись приходной накладной"),
        subtitle: isPostReceipt ? "Синхронизация и проведение в 1С…" : "Сохранение документа в 1С…",
      });
      try {
        const result = await api(!isCustomerReturn, { operation: "save", documentId: saved.documentId || "", version: saved.version || "",
          ...(isCustomerReturn ? { operationKind: "customerReturn", ...(model.baseOrderId ? { baseOrderId: model.baseOrderId } : {}) } : {}),
          date, partyId, contractId, organizationId, warehouseId, supplierOrderId, customerOrderId, incomingNumber, incomingDate, comment, upd,
          vat: Boolean(model.vat), vatIncluded: Boolean(model.vatIncluded),
          rows,
          ...(batteryBanner.hasBatteries() ? { batterySerials: batteryBanner.getSlotsPayload() } : {}),
          post: isPostReceipt });
        if (result.documentId && pendingUploadFiles.length > 0) {
          const uploadMsg = `Прикрепление файлов (${pendingUploadFiles.length}) в 1С…`;
          message.textContent = uploadMsg;
          postingOverlay?.update({ subtitle: uploadMsg });
          const queued = [...pendingUploadFiles];
          pendingUploadFiles = [];
          for (const pf of queued) {
            const upRes = await fetch(`/api/purchasing/receipts/${encodeURIComponent(result.documentId)}/files`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ fileName: pf.fileName, dataBase64: pf.dataBase64 }),
              signal: AbortSignal.timeout(90_000),
            });
            if (!upRes.ok) {
              const errData = await upRes.json().catch(() => null);
              throw new Error(errData?.message || `Накладная сохранена, но не удалось прикрепить файл «${pf.fileName}».`);
            }
          }
        }
        stale = true;
        tabDirty = false;
        if (result.documentId) goodsCache.set(result.documentId, result.document.rows || []);
        const orderSyncSuffix = result.customerOrderUpdated
          ? ` · В заказ-наряд добавлено поз.: ${result.customerOrderAddedCount ?? 0}`
          : "";
        if (result.customerOrderUpdated) {
          document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", { detail: { documentId: customerOrderId } }));
        }
        if (result.document?.posted || action !== "Записать") {
          window.dispatchEvent(new CustomEvent("aggregator-nomenclature-stock-changed", {
            detail: { source: "receipt", documentId: result.documentId },
          }));
        }
        const hasReturnCancelLines = isCustomerReturn && action !== "Записать"
          && Array.isArray(result.returnCancelLines) && result.returnCancelLines.length > 0 && result.baseOrderId;
        postingOverlay?.close();
        if (action === "Провести и закрыть") {
          await closeTab(targetKey, true);
          if (orderSyncSuffix) {
            status.textContent = `Приходная проведена${orderSyncSuffix}`;
            status.dataset.tone = "success";
          }
        } else {
          lockHandedOff = true;
          edit(result, (result.document.posted ? "Проведено в 1С" : "Записано в 1С") + orderSyncSuffix, targetKey, lockSession);
        }
        if (hasReturnCancelLines) {
          window.dispatchEvent(new CustomEvent("aggregator-customer-return-posted", {
            detail: {
              baseOrderId: result.baseOrderId,
              baseOrderKind: result.baseOrderKind || "workOrder",
              returnCancelLines: result.returnCancelLines,
              receiptId: result.documentId,
              receiptNumber: result.document?.number || "",
            },
          }));
        }
      } catch (error) {
        postingOverlay?.close();
        form.inert = false;
        message.textContent = error.message;
        message.dataset.tone = "error";
      }
    };

    const mountedAt = Date.now();
    let reloading = false;
    const tabEntry = {
      key: targetKey,
      form,
      isDirty: () => tabDirty,
      reloadFromServer: () => {
        if (!saved.documentId || tabDirty || reloading || form.inert || Date.now() - mountedAt < 350) return;
        reloading = true;
        void api(true, { operation: "get", documentId: saved.documentId })
          .then((fresh) => {
            if (!openTabs.has(targetKey) || tabDirty || form.inert || !fresh?.document) return;
            if (Array.isArray(fresh.document.rows)) goodsCache.set(saved.documentId, fresh.document.rows);
            lockHandedOff = true;
            edit(fresh, "", targetKey, lockSession);
          })
          .catch(() => {})
          .finally(() => { reloading = false; });
      },
      getMeta() {
        const shortNum = model.number ? `Приходная № ${model.number}` : "Новая приходная";
        const fullTitle = saved.documentId ? `Приходная накладная № ${model.number}` : "Новая приходная накладная";
        return {
          key: targetKey,
          title: shortNum,
          fullTitle,
          subtitle: model.party || (saved.documentId ? formatShortDate(model.date) : "Новый документ"),
          isDirty: tabDirty,
        };
      },
      activate: () => { armScanner(); attachEditorShortcuts(); },
      deactivate: () => { disarmScanner(); detachEditorShortcuts(); receiptStockPopover.close(); },
      onPriceDocSaved: (pDoc) => {
        if (!pDoc) return;
        model.priceDocId = pDoc.priceDocId || model.priceDocId;
        model.priceDocNumber = pDoc.number || model.priceDocNumber;
        model.priceDocPosted = Boolean(pDoc.posted);
        if (pDoc.posted) model.pricesSet = true;
        syncReceiptPriceBanner();
      },
      destroy: () => {
        disarmScanner();
        detachEditorShortcuts();
        filesKbNav?.destroy?.();
        filesAbort?.abort();
        receiptStockPopover.destroy();
        batteryBanner.destroy();
        clearTimeout(lastScannedTimer);
        if (!lockHandedOff) lockSession?.release();
      },
    };
    openTabs.set(targetKey, tabEntry);
    renderRows();
    activateTab(targetKey, { refresh: false });
  }

  // --- 8. Related Documents ("Связанные документы": ПК-вкладка как в 1С + мобильный диалог) ---
  function formatRelatedActionError(err) {
    if (typeof err === "string") return err.trim();
    if (!err || typeof err !== "object") return String(err ?? "").trim();
    const msg = String(err.message || err.error || "").trim();
    const num = String(err.number || "").trim();
    if (num && msg) return `№ ${num}: ${msg}`;
    return msg || (num ? `№ ${num}: Не удалось выполнить действие.` : "Не удалось выполнить действие.");
  }

  function openRelatedDocsView(receiptId, receiptTitle, options = {}) {
    if (isDesktopWorkspace() && document.getElementById("dw-related-host")) {
      return openRelatedDocsDesktopTab(receiptId, receiptTitle, options);
    }
    return openRelatedDocsDialog(receiptId, receiptTitle, options);
  }

  function openRelatedDocsDesktopTab(receiptId, receiptTitle, { purchasing = true } = {}) {
    const tabKey = String(receiptId || "");
    if (!tabKey) return;
    if (openRelatedTabs.has(tabKey)) {
      activateRelatedTab(tabKey, { forceRefresh: true });
      return;
    }

    const shell = node("div", undefined, "dg-shell dg-related-tab");
    const toolbar = node("header", undefined, "dg-toolbar");
    const tbLeft = node("div", undefined, "dg-toolbar__left");
    const tbRight = node("div", undefined, "dg-toolbar__right");

    const heading = node("h3", "Связанные документы", "dg-doc-title");
    const subtitleEl = node("span", receiptTitle || "", "dg-related-tab__subtitle");
    if (!receiptTitle) subtitleEl.hidden = true;
    const openDocBtn = node("button", "Открыть", "dg-btn dg-btn--outline");
    openDocBtn.type = "button";
    openDocBtn.disabled = true;
    tbLeft.append(heading, subtitleEl, openDocBtn);

    let searchQuery = "";
    const searchBox = createToolbarSearch({
      placeholder: "Поиск…",
      ariaLabel: "Поиск по связанным документам",
      onInput: (val) => {
        searchQuery = String(val || "").trim().toLowerCase();
        paintRelTable();
      },
      onClear: () => {
        searchQuery = "";
        paintRelTable();
      },
    });
    const moreBtn = createMoreMenuButton({
      onRefresh: () => {
        relOrderGoodsCache.clear();
        void loadRelTree(true);
      },
    });
    const closeTabBtn = createFormCloseButton({
      title: "Закрыть «Связанные документы»",
      ariaLabel: "Закрыть",
      onClick: () => { void closeRelatedTab(tabKey); },
    });
    tbRight.append(searchBox.el, moreBtn, closeTabBtn);
    toolbar.append(tbLeft, tbRight);

    const relBanner = node("div", "", "dg-banner");
    relBanner.setAttribute("role", "status");

    const body = node("div", undefined, "dg-scroll dg-related-tab__scroll");
    body.append(node("div", "Загрузка связанных документов из 1С…", "dg-related-state"));

    const footer = node("footer", undefined, "dg-footer");
    const footLeft = node("div", undefined, "dg-footer__left");
    const countEl = node("span", "", "dg-count");
    footLeft.append(countEl);
    const footRight = node("div", undefined, "dg-footer__right");

    const relCtxCtrl = createContextMenu();
    const relCtxMenu = relCtxCtrl.el;
    const closeRelCtx = () => relCtxCtrl.close();

    // Goods preview popover (same UX as supplier-orders & receipts lists)
    const relGoodsPopover = node("div", undefined, "dg-goods-popover");
    relGoodsPopover.setAttribute("role", "region");
    relGoodsPopover.setAttribute("aria-label", "Товары в документе");
    relGoodsPopover.hidden = true;
    const relPopHead = node("div", undefined, "dg-goods-popover__head");
    const relPopTitle = node("span", "", "dg-goods-popover__title");
    const relPopHeadActions = node("div", undefined, "dg-goods-popover__head-actions");
    const relPopCount = node("span", "", "dg-goods-popover__count");
    const relPopOpenBtn = node("button", "Открыть", "dg-goods-popover__open");
    relPopOpenBtn.type = "button";
    const relPopCloseBtn = node("button", "×", "dg-goods-popover__close");
    relPopCloseBtn.type = "button";
    relPopCloseBtn.setAttribute("aria-label", "Закрыть просмотр товаров");
    relPopHeadActions.append(relPopCount, relPopOpenBtn, relPopCloseBtn);
    relPopHead.append(relPopTitle, relPopHeadActions);
    const relPopBody = node("div", undefined, "dg-goods-popover__body");
    relGoodsPopover.append(relPopHead, relPopBody);

    let relItems = [];
    let visibleItems = [];
    const relSelected = new Set();
    let relLastId = "";
    const relRowById = new Map();
    let relBusy = false;
    let loadingInFlight = false;
    let lastLoadedAt = 0;
    let tabActive = false;

    let relPopActiveId = "";
    let relPopActiveItem = null;
    let relPopPinnedId = "";
    let relPopAnchorRow = null;
    let relPopAbort = null;
    let relPopHoverOpenTimer = null;
    let relPopHoverCloseTimer = null;

    const clearRelPopAnchorState = () => {
      if (relPopAnchorRow) {
        relPopAnchorRow.classList.remove("is-preview-open");
        const b = relPopAnchorRow.querySelector(".dg-box-btn");
        if (b) {
          b.classList.remove("is-open");
          b.setAttribute("aria-expanded", "false");
        }
        relPopAnchorRow = null;
      }
    };

    const closeRelGoodsPopover = () => {
      clearTimeout(relPopHoverOpenTimer);
      clearTimeout(relPopHoverCloseTimer);
      relPopAbort?.abort();
      relPopAbort = null;
      relPopActiveId = "";
      relPopActiveItem = null;
      relPopPinnedId = "";
      relGoodsPopover.hidden = true;
      clearRelPopAnchorState();
    };

    const positionRelGoodsPopover = (rowEl) => {
      const rect = rowEl.getBoundingClientRect();
      const box = rowEl.querySelector(".dg-box-btn");
      const anchor = box ? box.getBoundingClientRect() : rect;
      const left = Math.max(12, Math.min(anchor.right + 8, window.innerWidth - 360));
      const maxW = Math.min(720, window.innerWidth - left - 16);
      relGoodsPopover.style.left = `${left}px`;
      relGoodsPopover.style.maxWidth = `${Math.max(320, maxW)}px`;
      relGoodsPopover.style.top = `${Math.min(rect.bottom + 2, window.innerHeight - 60)}px`;
      requestAnimationFrame(() => {
        if (relGoodsPopover.hidden || !rowEl.isConnected) return;
        const pr = relGoodsPopover.getBoundingClientRect();
        if (pr.bottom > window.innerHeight - 10) {
          const above = rect.top - pr.height - 4;
          if (above >= 8) relGoodsPopover.style.top = `${above}px`;
          else relGoodsPopover.style.top = `${Math.max(8, window.innerHeight - pr.height - 10)}px`;
        }
      });
    };

    const openRelItem = (it) => {
      if (!it || !it.openable) return;
      closeRelGoodsPopover();
      closeRelCtx();
      if (it.kind === "priceSetting") {
        document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
        void openPriceSetting({ priceDocId: it.id });
      } else if (it.kind === "receipt") {
        document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
        if (section.hidden) document.getElementById("receipts-function-tab")?.click();
        void load(false, it.id);
      } else if (it.kind === "supplierOrder") {
        window.dispatchEvent(new CustomEvent("aggregator-open-supplier-order", { detail: { id: it.id } }));
      } else if (it.kind === "workOrder") {
        window.__aggregatorRepairsBridge?.openWorkOrder({ documentId: it.id, number: "", date: it.date, vehicleName: it.party });
      } else if (it.kind === "customerOrder") {
        window.__aggregatorRepairsBridge?.openCustomerOrder({ documentId: it.id, number: "", date: it.date, customerName: it.party });
      } else if (it.kind === "cashReceipt" || it.kind === "bankReceipt") {
        void import("./payment-documents-ui.js?v=pay-9").then((m) => m.openExistingPaymentDocument(it.kind, it.id));
      }
    };

    relPopCloseBtn.onclick = () => closeRelGoodsPopover();
    relPopOpenBtn.onclick = () => {
      const target = relPopActiveItem;
      closeRelGoodsPopover();
      if (target?.openable) openRelItem(target);
    };
    relGoodsPopover.addEventListener("mouseenter", () => { clearTimeout(relPopHoverCloseTimer); });
    relGoodsPopover.addEventListener("mouseleave", () => {
      if (relPopPinnedId) return;
      clearTimeout(relPopHoverCloseTimer);
      relPopHoverCloseTimer = setTimeout(() => closeRelGoodsPopover(), 180);
    });

    const renderRelPopoverItems = (rows, it) => {
      if (!rows.length) {
        relPopCount.textContent = "0 поз.";
        relPopBody.replaceChildren(node("div", it.kind === "supplierOrder" ? "В заказе нет товаров." : "В накладной нет товаров и услуг.", "dg-goods-popover__state"));
        return;
      }
      relPopCount.textContent = `Позиций: ${rows.length}`;
      const ul = node("ul", undefined, "dg-goods-popover__list");
      const frag = document.createDocumentFragment();
      const authUser = window.aggregatorAuthState?.user;
      const canCatalogue = !authUser || authUser.isAdmin || authUser.permissions?.includes("nomenclature");
      for (const r of rows) {
        const li = node("li", undefined, "dg-goods-popover__item");
        const art = node("span", r.article || "—", "dg-goods-popover__art");
        const nameSpan = node("span", undefined, "dg-goods-popover__name");
        if (r.service) nameSpan.append(node("span", "Услуга", "dg-goods-popover__tag"));
        const cardUrl = r.productId && !r.service
          ? (canCatalogue
            ? catalogueUrl({ id: r.productId })
            : (it.kind === "supplierOrder" && r.cardProof
              ? `/api/purchasing/supplier-orders/${encodeURIComponent(it.id)}/products/${encodeURIComponent(r.productId)}?grant=${encodeURIComponent(r.cardProof)}`
              : null))
          : null;
        if (cardUrl) {
          const cardBtn = productCardButton(
            { id: r.productId, name: r.name || "Без наименования", article: r.article || "" },
            cardUrl,
            () => { closeRelGoodsPopover(); return null; },
          );
          cardBtn.classList.add("dg-product-link");
          nameSpan.append(cardBtn);
        } else {
          nameSpan.append(document.createTextNode(r.name || "Без наименования"));
        }
        if (r.cancelled) {
          nameSpan.append(" ", node("span", "Отменён", "dg-goods-popover__tag"));
        } else if (r.receipt && r.receipt !== "Не пришёл") {
          nameSpan.append(" ", node("span", r.receipt, "dg-goods-popover__tag"));
        }
        const qty = node("span", `${qtyFmt.format(Number(r.quantity) || 0)} шт.`, "dg-goods-popover__qty");
        li.append(art, nameSpan, qty);
        frag.append(li);
      }
      ul.append(frag);
      relPopBody.replaceChildren(ul);
    };

    const showRelGoodsPopover = async (rowEl, it, pin = false) => {
      clearTimeout(relPopHoverOpenTimer);
      clearTimeout(relPopHoverCloseTimer);
      closeRelCtx();
      if (pin && relPopPinnedId === it.id && !relGoodsPopover.hidden) {
        closeRelGoodsPopover();
        return;
      }
      clearRelPopAnchorState();
      relPopAnchorRow = rowEl;
      relPopAnchorRow.classList.add("is-preview-open");
      const boxBtn = rowEl.querySelector(".dg-box-btn");
      if (boxBtn) {
        boxBtn.classList.add("is-open");
        boxBtn.setAttribute("aria-expanded", "true");
      }
      relPopActiveId = it.id;
      relPopActiveItem = it;
      if (pin) relPopPinnedId = it.id;
      relPopOpenBtn.hidden = !it.openable;
      relPopCloseBtn.hidden = !pin;
      relPopTitle.textContent = [it.title, it.party].filter(Boolean).join(" · ");
      relGoodsPopover.hidden = false;
      positionRelGoodsPopover(rowEl);

      const cache = it.kind === "supplierOrder" ? relOrderGoodsCache : goodsCache;
      const cached = cache.get(it.id);
      if (cached) {
        renderRelPopoverItems(cached, it);
        positionRelGoodsPopover(rowEl);
        return;
      }

      relPopAbort?.abort();
      const controller = relPopAbort = new AbortController();
      relPopCount.textContent = "";
      relPopBody.replaceChildren(node("div", it.kind === "supplierOrder" ? "Загрузка состава заказа из 1С…" : "Загрузка состава товаров из 1С…", "dg-goods-popover__state"));
      try {
        let rows = [];
        if (it.kind === "supplierOrder") {
          const res = await fetch(`/api/purchasing/supplier-orders/${encodeURIComponent(it.id)}`, {
            headers: { Accept: "application/json" },
            signal: controller.signal,
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(data?.message || "Не удалось загрузить состав заказа.");
          rows = Array.isArray(data?.products) ? data.products : [];
        } else {
          const res = await api(true, { operation: "get", documentId: it.id }, controller.signal);
          rows = Array.isArray(res?.document?.rows) ? res.document.rows : [];
        }
        if (controller.signal.aborted) return;
        cache.set(it.id, rows);
        if (relPopActiveId === it.id && !relGoodsPopover.hidden) {
          renderRelPopoverItems(rows, it);
          positionRelGoodsPopover(rowEl);
        }
      } catch (error) {
        if (!controller.signal.aborted && relPopActiveId === it.id) {
          relPopBody.replaceChildren(node("div", error.message || "Не удалось загрузить состав.", "dg-goods-popover__state is-error"));
        }
      }
    };

    const resolveRelatedDocPerms = () => {
      const authUser = window.aggregatorAuthState?.user;
      const isFullAdmin = !authUser || Boolean(authUser.isAdmin);
      const hasPurchasingPerm = isFullAdmin || Boolean(!authUser?.readOnly && authUser?.permissions?.includes("purchasing"));
      const ordRestr = authUser?.repairSettings?.orderRestrictions;
      const canDirectOrd = isFullAdmin || Boolean(!authUser?.readOnly && ordRestr?.canEditOrders);
      const canMutateKind = (kind) => {
        if (isFullAdmin) return true;
        if (purchasing) return hasPurchasingPerm;
        if (kind === "receipt" || kind === "priceSetting" || kind === "supplierOrder") return hasPurchasingPerm;
        if (kind === "cashReceipt" || kind === "bankReceipt") return canDirectOrd && ordRestr?.forbidEditCreatedPayments === false;
        if (kind === "workOrder" || kind === "customerOrder") return canDirectOrd;
        return false;
      };
      return {
        allowPost: isFullAdmin || (purchasing ? hasPurchasingPerm : canDirectOrd),
        allowUnpost: isFullAdmin || (purchasing ? hasPurchasingPerm : (canDirectOrd && ordRestr?.forbidUnpost === false)),
        allowDeleteMark: isFullAdmin || (purchasing ? hasPurchasingPerm : (canDirectOrd && ordRestr?.forbidDeletionMark === false)),
        canMutateKind,
      };
    };

    const syncRelSelection = () => {
      for (const [id, tr] of relRowById) {
        tr.classList.toggle("is-selected", relSelected.has(id));
      }
      const single = relSelected.size === 1 ? visibleItems.find((x) => relSelected.has(x.id)) : null;
      openDocBtn.disabled = !single?.openable;
    };

    openDocBtn.onclick = () => {
      if (relSelected.size !== 1) return;
      const it = visibleItems.find((x) => relSelected.has(x.id));
      if (it?.openable) openRelItem(it);
    };

    const moveSelection = (delta) => {
      if (!visibleItems.length) return;
      let idx = visibleItems.findIndex((x) => x.id === relLastId);
      if (idx < 0 && relSelected.size === 1) {
        const onlyId = [...relSelected][0];
        idx = visibleItems.findIndex((x) => x.id === onlyId);
      }
      let nextIdx;
      if (delta === "top") nextIdx = 0;
      else if (delta === "end") nextIdx = visibleItems.length - 1;
      else nextIdx = idx < 0 ? (delta > 0 ? 0 : visibleItems.length - 1) : Math.max(0, Math.min(visibleItems.length - 1, idx + delta));
      const target = visibleItems[nextIdx];
      if (!target) return;
      relSelected.clear();
      relSelected.add(target.id);
      relLastId = target.id;
      syncRelSelection();
      relRowById.get(target.id)?.scrollIntoView({ block: "nearest" });
    };

    const navCluster = createListNavCluster({
      onTop: () => moveSelection("top"),
      onUp: () => moveSelection(-1),
      onDown: () => moveSelection(1),
      onEnd: () => moveSelection("end"),
    });
    footRight.append(navCluster.el ?? navCluster);
    footer.append(footLeft, footRight);

    const runRelAction = async (command, targets) => {
      if (relBusy || !targets.length) return;
      relBusy = true;
      closeRelCtx();
      const label = command === "post" ? "Проведение" : command === "unpost" ? "Отмена проведения" : "Пометка на удаление";
      relBanner.textContent = `${label} (${targets.length})…`;
      relBanner.dataset.tone = "loading";
      try {
        const res = await api(purchasing, {
          operation: "relatedAction",
          command,
          targets: targets.map((t) => ({ id: t.id, kind: t.kind })),
        });
        if (!openRelatedTabs.has(tabKey)) return;
        const updatedMap = new Map((res.updated || []).map((u) => [u.id, u]));
        let priceStatusChanged = false;
        let paymentOrOrderChanged = false;
        for (const it of relItems) {
          const u = updatedMap.get(it.id);
          if (!u) continue;
          it.posted = u.posted;
          it.deletionMark = u.deletionMark;
          if (it.kind === "priceSetting") priceStatusChanged = true;
          if (it.kind === "cashReceipt" || it.kind === "bankReceipt" || it.kind === "workOrder" || it.kind === "order") {
            paymentOrOrderChanged = true;
          }
          if (it.kind === "receipt") {
            const listItem = loadedItems.find((x) => x.id === it.id);
            if (listItem) {
              listItem.posted = u.posted;
              listItem.deletionMark = u.deletionMark;
              const listRow = rowById.get(it.id);
              if (listRow) updateReceiptRowVisuals(listRow, listItem);
              if (activePreviewId === it.id) renderInspector(listItem);
            }
          }
          const tr = relRowById.get(it.id);
          if (tr) {
            tr.classList.toggle("is-deleted", Boolean(it.deletionMark));
            tr.classList.toggle("is-draft", !it.deletionMark && !it.posted);
            const iconSlot = tr.querySelector(".dg-related-icon-slot");
            if (iconSlot) iconSlot.replaceChildren(postedStatusIcon(it.posted, it.deletionMark));
          }
        }
        if (priceStatusChanged) {
          stale = true;
          const activePrice = relItems.find((x) => x.kind === "priceSetting" && !x.deletionMark && x.posted)
            || relItems.find((x) => x.kind === "priceSetting" && !x.deletionMark);
          const hasPostedPrices = Boolean(activePrice && activePrice.posted);
          if (openTabs.has(receiptId)) {
            openTabs.get(receiptId).onPriceDocSaved?.({
              priceDocId: activePrice?.id || "",
              number: activePrice?.title?.match(/Установка цен\s+(\S+)/)?.[1] || "",
              posted: hasPostedPrices,
            });
          }
          const listItem = loadedItems.find((x) => x.id === receiptId);
          if (listItem) {
            listItem.pricesSet = hasPostedPrices;
            const listRow = rowById.get(receiptId);
            if (listRow) {
              const existingBadge = listRow.querySelector(".dg-price-warn-badge");
              if (hasPostedPrices) existingBadge?.remove();
              else if (!existingBadge && listItem.posted && !listItem.deletionMark) {
                const partyTd = listRow.querySelector('[data-dg-cell="party"]');
                partyTd?.append(node("span", "Нет цен", "dg-price-warn-badge"));
              }
            }
            if (activePreviewId === receiptId) renderInspector(listItem);
          }
        }
        if (paymentOrOrderChanged) {
          const orderIdsToRefresh = new Set();
          if (!purchasing && receiptId) orderIdsToRefresh.add(String(receiptId));
          for (const it of relItems) {
            if (it.kind === "workOrder" || it.kind === "order" || it.kind === "customerOrder") {
              orderIdsToRefresh.add(String(it.id));
            }
          }
          for (const oid of orderIdsToRefresh) {
            document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", { detail: { documentId: oid } }));
          }
        }
        const okCount = (res.updated || []).length;
        const errList = Array.isArray(res.errors) ? res.errors : [];
        if (errList.length) {
          const errText = errList.slice(0, 2).map(formatRelatedActionError).filter(Boolean).join("; ")
            || "Не удалось выполнить действие.";
          relBanner.textContent = okCount
            ? `Выполнено: ${okCount}. Ошибки: ${errText}`
            : errText;
          relBanner.dataset.tone = "error";
        } else {
          const okLabel = command === "post" ? "Проведено." : command === "unpost" ? "Проведение отменено." : "Пометка удаления изменена.";
          relBanner.textContent = targets.length > 1 ? `${okLabel} (${okCount})` : okLabel;
          relBanner.dataset.tone = "success";
        }
      } catch (error) {
        if (openRelatedTabs.has(tabKey)) {
          relBanner.textContent = error.message || "Не удалось выполнить действие.";
          relBanner.dataset.tone = "error";
        }
      } finally {
        relBusy = false;
      }
    };

    const openRelCtx = (event, it, cellEl) => {
      event.preventDefault();
      event.stopPropagation();
      if (!relSelected.has(it.id)) {
        relSelected.clear();
        relSelected.add(it.id);
        relLastId = it.id;
        syncRelSelection();
      }
      const picked = visibleItems.filter((x) => relSelected.has(x.id));
      const targets = picked.length ? picked : [it];
      const countSuffix = targets.length > 1 ? ` (${targets.length})` : "";
      const hasUnposted = targets.some((x) => !x.posted && !x.deletionMark);
      const hasPosted = targets.some((x) => x.posted && !x.deletionMark);
      const allDeleted = targets.every((x) => x.deletionMark);
      const relPerms = resolveRelatedDocPerms();
      const canMutateTargets = targets.every((x) => relPerms.canMutateKind(x.kind));

      const menuItems = [];
      if (targets.length === 1 && it.openable) {
        menuItems.push({ label: "Открыть", icon: ICONS.open, run: () => openRelItem(it) });
      }
      const copyVal = String(cellEl?.textContent || it.title || "").trim();
      if (copyVal) {
        menuItems.push({ label: "Скопировать", icon: ICONS.copy, run: () => copyText(copyVal) });
      }
      if (canMutateTargets && (relPerms.allowPost || relPerms.allowUnpost || relPerms.allowDeleteMark)) {
        if (menuItems.length) menuItems.push({ divider: true });
        if (relPerms.allowPost) {
          menuItems.push({
            label: `Провести${countSuffix}`,
            icon: ICONS.post,
            disabled: relBusy || !hasUnposted,
            run: () => void runRelAction("post", targets),
          });
        }
        if (relPerms.allowUnpost) {
          menuItems.push({
            label: `Отмена проведения${countSuffix}`,
            icon: ICONS.unpost,
            disabled: relBusy || !hasPosted,
            run: () => void runRelAction("unpost", targets),
          });
        }
        if (relPerms.allowDeleteMark) {
          menuItems.push({
            label: (allDeleted ? "Снять пометку удаления" : "Пометить на удаление") + countSuffix,
            icon: ICONS.trash,
            danger: !allDeleted,
            disabled: relBusy,
            shortcut: "Del",
            run: () => void runRelAction("toggleDeletionMark", targets),
          });
        }
      }
      relCtxCtrl.open(event, menuItems);
    };

    const paintRelTable = () => {
      closeRelGoodsPopover();
      closeRelCtx();
      relRowById.clear();
      visibleItems = searchQuery
        ? relItems.filter((it) => {
          const hay = [it.title, it.party, it.organization, it.comment, it.sum ? money.format(it.sum) : ""].join(" ").toLowerCase();
          return hay.includes(searchQuery);
        })
        : relItems;

      for (const id of [...relSelected]) {
        if (!visibleItems.some((x) => x.id === id)) relSelected.delete(id);
      }

      if (!relItems.length) {
        countEl.textContent = "Всего: 0";
        body.replaceChildren(node("div", "Связанные документы не найдены.", "dg-related-state"));
        syncRelSelection();
        return;
      }
      if (!visibleItems.length) {
        countEl.textContent = `Показано: 0 из ${relItems.length}`;
        body.replaceChildren(node("div", "По запросу ничего не найдено.", "dg-related-state"));
        syncRelSelection();
        return;
      }
      countEl.textContent = searchQuery ? `Показано: ${visibleItems.length} из ${relItems.length}` : `Всего: ${relItems.length}`;

      const authUser = window.aggregatorAuthState?.user;
      const canReadPurchasing = !authUser || Boolean(authUser.isAdmin || authUser.permissions?.includes("purchasing"));
      const hasGoodsPreview = canReadPurchasing && visibleItems.some((it) => it.kind === "supplierOrder" || it.kind === "receipt");
      const hasComment = visibleItems.some((it) => Boolean(it.comment && String(it.comment).trim()));
      const columns = [
        ...(hasGoodsPreview
          ? [{ key: "box", label: "Товары", width: 36, align: "center", iconHeader: "box", resizable: false, className: "dg-col-box" }]
          : []),
        { key: "doc", label: "Документ", minWidth: 320 },
        { key: "sum", label: "Сумма", width: 120, align: "right" },
        { key: "party", label: "Контрагент", width: 220 },
        { key: "organization", label: "Организация", width: 145 },
        ...(hasComment ? [{ key: "comment", label: "Комментарий", width: 240 }] : []),
      ];
      const grid = createDataGridTable("related-docs", columns, "dg-table--related dg-related-table");
      const table = grid.tableEl;
      const tb = grid.tbody;

      visibleItems.forEach((it) => {
        const tr = document.createElement("tr");
        tr.dataset.relId = it.id;
        tr.tabIndex = 0;
        if (it.current) tr.classList.add("is-current");
        if (it.openable) tr.classList.add("is-openable");
        if (it.deletionMark) tr.classList.add("is-deleted");
        else if (!it.posted) tr.classList.add("is-draft");
        relRowById.set(it.id, tr);

        tr.addEventListener("click", (ev) => {
          if (ev.target.closest(".dg-related-link") || ev.target.closest(".dg-box-btn")) return;
          const res = applyPcRowSelectionClick(ev, {
            key: it.id,
            orderedKeys: visibleItems.map((x) => x.id),
            selectedSet: relSelected,
            anchorKey: relLastId,
          });
          if (res.textSelected) return;
          relLastId = res.anchorKey;
          syncRelSelection();
        });
        tr.addEventListener("dblclick", (ev) => {
          if (ev.target.closest(".dg-box-btn")) return;
          if (it.openable) openRelItem(it);
        });
        tr.addEventListener("contextmenu", (ev) => {
          closeRelGoodsPopover();
          openRelCtx(ev, it, ev.target.closest("td"));
        });

        if (hasGoodsPreview) {
          const cBox = tr.insertCell();
          cBox.className = "dg-col-box dg-align-center";
          if (it.kind === "supplierOrder" || it.kind === "receipt") {
            const boxBtn = node("button", undefined, "dg-box-btn");
            boxBtn.type = "button";
            boxBtn.title = it.kind === "supplierOrder" ? "Показать товары заказа" : "Показать товары накладной";
            boxBtn.setAttribute("aria-label", boxBtn.title);
            boxBtn.setAttribute("aria-expanded", "false");
            boxBtn.append(svgIcon(ICONS.box));
            boxBtn.addEventListener("mouseenter", () => {
              if (relPopPinnedId && relPopPinnedId !== it.id) return;
              clearTimeout(relPopHoverCloseTimer);
              clearTimeout(relPopHoverOpenTimer);
              if (relPopActiveId === it.id && !relGoodsPopover.hidden) return;
              const delay = relGoodsPopover.hidden ? 150 : 60;
              relPopHoverOpenTimer = setTimeout(() => { void showRelGoodsPopover(tr, it, false); }, delay);
            });
            boxBtn.addEventListener("mouseleave", () => {
              clearTimeout(relPopHoverOpenTimer);
              if (relPopPinnedId) return;
              clearTimeout(relPopHoverCloseTimer);
              relPopHoverCloseTimer = setTimeout(() => closeRelGoodsPopover(), 210);
            });
            boxBtn.addEventListener("click", (ev) => {
              ev.stopPropagation();
              void showRelGoodsPopover(tr, it, true);
            });
            cBox.append(boxBtn);
          }
        }

        const cDoc = tr.insertCell();
        cDoc.className = "dg-related-doc-cell";
        cDoc.style.paddingLeft = `${12 + (it.level || 0) * 20}px`;
        cDoc.title = it.title || "";
        const iconSlot = node("span", undefined, "dg-related-icon-slot");
        iconSlot.append(postedStatusIcon(it.posted, it.deletionMark));
        cDoc.append(
          iconSlot,
          it.openable
            ? (() => {
              const link = node("button", it.title, "dg-related-link");
              link.type = "button";
              link.onclick = (e) => { e.stopPropagation(); openRelItem(it); };
              return link;
            })()
            : node("span", it.title, it.current ? "dg-related-current-label" : ""),
        );
        const cSum = tr.insertCell();
        cSum.className = "dg-align-right";
        cSum.textContent = it.sum ? `${money.format(it.sum)} ₽` : "";
        const cParty = tr.insertCell();
        cParty.textContent = it.party || "";
        cParty.title = it.party || "";
        const cOrg = tr.insertCell();
        cOrg.textContent = it.organization || "";
        cOrg.title = it.organization || "";
        if (hasComment) {
          const cCom = tr.insertCell();
          cCom.className = "dg-related-comment";
          cCom.textContent = it.comment || "";
          cCom.title = it.comment || "";
        }
        tb.append(tr);
      });
      body.replaceChildren(table);
      syncRelSelection();
    };

    const loadRelTree = async (force = false) => {
      if (loadingInFlight) return;
      if (!force && lastLoadedAt && Date.now() - lastLoadedAt < 350) return;
      loadingInFlight = true;
      closeRelGoodsPopover();
      closeRelCtx();
      if (!relItems.length) {
        body.replaceChildren(node("div", "Загрузка связанных документов из 1С…", "dg-related-state"));
      }
      try {
        const { items } = await api(purchasing, { operation: "relatedDocs", documentId: receiptId });
        if (!openRelatedTabs.has(tabKey)) return;
        relItems = items || [];
        lastLoadedAt = Date.now();
        paintRelTable();
      } catch (error) {
        if (openRelatedTabs.has(tabKey)) {
          body.replaceChildren(node("div", error.message || "Не удалось загрузить связанные документы.", "dg-related-state is-error"));
        }
      } finally {
        loadingInFlight = false;
      }
    };

    const onRelPointerDown = (e) => {
      if (!tabActive) return;
      if (!relCtxMenu.hidden && !relCtxMenu.contains(e.target)) closeRelCtx();
      if (!relGoodsPopover.hidden && !relGoodsPopover.contains(e.target) && !e.target.closest?.(".dg-box-btn")) {
        closeRelGoodsPopover();
      }
    };
    const onRelEscape = (e) => {
      if (!tabActive || e.key !== "Escape") return;
      if (!relCtxMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeRelCtx();
      } else if (!relGoodsPopover.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeRelGoodsPopover();
      }
    };

    const kbNav = attachPcListKeyboardNav({
      isActive: () => tabActive && shell.isConnected && relCtxMenu.hidden,
      moveSelection,
      openSelected: () => {
        if (relSelected.size !== 1) return;
        const it = visibleItems.find((x) => relSelected.has(x.id));
        if (it?.openable) openRelItem(it);
      },
      onDelete: () => {
        if (relSelected.size === 0 || relBusy) return;
        const relPerms = resolveRelatedDocPerms();
        const picked = visibleItems.filter((x) => relSelected.has(x.id));
        if (!relPerms.allowDeleteMark || !picked.length || !picked.every((x) => relPerms.canMutateKind(x.kind))) return;
        void runRelAction("toggleDeletionMark", picked);
      },
      onSelectAll: () => {
        relSelected.clear();
        for (const it of visibleItems) relSelected.add(it.id);
        syncRelSelection();
      },
    });

    body.addEventListener("scroll", () => {
      if (!relGoodsPopover.hidden && !relPopPinnedId) closeRelGoodsPopover();
    }, { passive: true });

    shell.append(toolbar, relBanner, body, footer, relGoodsPopover, relCtxMenu);

    openRelatedTabs.set(tabKey, {
      key: tabKey,
      el: shell,
      getMeta: () => ({
        key: tabKey,
        title: "Связанные документы",
        subtitle: receiptTitle || "",
      }),
      activate: ({ forceRefresh = false } = {}) => {
        tabActive = true;
        document.addEventListener("pointerdown", onRelPointerDown, true);
        document.addEventListener("keydown", onRelEscape, true);
        if (forceRefresh || !lastLoadedAt) void loadRelTree(!lastLoadedAt);
      },
      deactivate: () => {
        tabActive = false;
        closeRelGoodsPopover();
        closeRelCtx();
        document.removeEventListener("pointerdown", onRelPointerDown, true);
        document.removeEventListener("keydown", onRelEscape, true);
      },
      destroy: () => {
        tabActive = false;
        closeRelGoodsPopover();
        closeRelCtx();
        document.removeEventListener("pointerdown", onRelPointerDown, true);
        document.removeEventListener("keydown", onRelEscape, true);
        kbNav?.destroy?.();
      },
    });

    activateRelatedTab(tabKey, { forceRefresh: false });
    void loadRelTree(true);
  }

  // --- 8b. Related Documents Tree Modal (mobile/tablet fallback) ---
  async function openRelatedDocsDialog(receiptId, receiptTitle, { purchasing = true } = {}) {
    const dialog = node("dialog", undefined, "dg-confirm-dialog dg-related-dialog");
    const head = node("header", undefined, "dg-confirm-dialog__head");
    const closeBtn = node("button", "×", "dg-confirm-dialog__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    head.append(node("h3", `Связанные документы · ${receiptTitle || ""}`.trim(), "dg-confirm-dialog__title"), closeBtn);

    const relBanner = node("div", "", "dg-banner");
    relBanner.setAttribute("role", "status");

    const body = node("div", undefined, "dg-related-body");
    body.append(node("div", "Загрузка связанных документов из 1С…", "dg-related-state"));

    const actions = node("footer", undefined, "dg-confirm-dialog__actions dg-related-footer");
    const selHint = node("span", "ПКМ — провести / отменить / пометить на удаление · двойной клик — открыть", "dg-related-hint");
    const refreshBtn = createRefreshIconButton({
      title: "Обновить связанные документы из 1С",
      ariaLabel: "Обновить",
    });
    const okBtn = node("button", "Закрыть", "dg-btn dg-btn--outline");
    okBtn.type = "button";
    actions.append(selHint, refreshBtn, okBtn);

    const relCtxCtrl = createContextMenu();
    const relCtxMenu = relCtxCtrl.el;
    const closeRelCtx = () => relCtxCtrl.close();

    // Goods preview popover inside the dialog top-layer (same UX as supplier-orders & receipts lists)
    const relGoodsPopover = node("div", undefined, "dg-goods-popover");
    relGoodsPopover.setAttribute("role", "region");
    relGoodsPopover.setAttribute("aria-label", "Товары в документе");
    relGoodsPopover.hidden = true;
    const relPopHead = node("div", undefined, "dg-goods-popover__head");
    const relPopTitle = node("span", "", "dg-goods-popover__title");
    const relPopHeadActions = node("div", undefined, "dg-goods-popover__head-actions");
    const relPopCount = node("span", "", "dg-goods-popover__count");
    const relPopOpenBtn = node("button", "Открыть", "dg-goods-popover__open");
    relPopOpenBtn.type = "button";
    const relPopCloseBtn = node("button", "×", "dg-goods-popover__close");
    relPopCloseBtn.type = "button";
    relPopCloseBtn.setAttribute("aria-label", "Закрыть просмотр товаров");
    relPopHeadActions.append(relPopCount, relPopOpenBtn, relPopCloseBtn);
    relPopHead.append(relPopTitle, relPopHeadActions);
    const relPopBody = node("div", undefined, "dg-goods-popover__body");
    relGoodsPopover.append(relPopHead, relPopBody);

    let relPopActiveId = "";
    let relPopActiveItem = null;
    let relPopPinnedId = "";
    let relPopAnchorRow = null;
    let relPopAbort = null;
    let relPopHoverOpenTimer = null;
    let relPopHoverCloseTimer = null;

    const clearRelPopAnchorState = () => {
      if (relPopAnchorRow) {
        relPopAnchorRow.classList.remove("is-preview-open");
        const b = relPopAnchorRow.querySelector(".dg-box-btn");
        if (b) {
          b.classList.remove("is-open");
          b.setAttribute("aria-expanded", "false");
        }
        relPopAnchorRow = null;
      }
    };

    const closeRelGoodsPopover = () => {
      clearTimeout(relPopHoverOpenTimer);
      clearTimeout(relPopHoverCloseTimer);
      relPopAbort?.abort();
      relPopAbort = null;
      relPopActiveId = "";
      relPopActiveItem = null;
      relPopPinnedId = "";
      relGoodsPopover.hidden = true;
      clearRelPopAnchorState();
    };

    const positionRelGoodsPopover = (rowEl) => {
      const rect = rowEl.getBoundingClientRect();
      const box = rowEl.querySelector(".dg-box-btn");
      const anchor = box ? box.getBoundingClientRect() : rect;
      const left = Math.max(12, Math.min(anchor.right + 8, window.innerWidth - 360));
      const maxW = Math.min(720, window.innerWidth - left - 16);
      relGoodsPopover.style.left = `${left}px`;
      relGoodsPopover.style.maxWidth = `${Math.max(320, maxW)}px`;
      relGoodsPopover.style.top = `${Math.min(rect.bottom + 2, window.innerHeight - 60)}px`;
      requestAnimationFrame(() => {
        if (relGoodsPopover.hidden || !rowEl.isConnected) return;
        const pr = relGoodsPopover.getBoundingClientRect();
        if (pr.bottom > window.innerHeight - 10) {
          const above = rect.top - pr.height - 4;
          if (above >= 8) relGoodsPopover.style.top = `${above}px`;
          else relGoodsPopover.style.top = `${Math.max(8, window.innerHeight - pr.height - 10)}px`;
        }
      });
    };

    relPopCloseBtn.onclick = () => closeRelGoodsPopover();
    relPopOpenBtn.onclick = () => {
      const target = relPopActiveItem;
      closeRelGoodsPopover();
      if (target?.openable) openRelItem(target);
    };
    relGoodsPopover.addEventListener("mouseenter", () => { clearTimeout(relPopHoverCloseTimer); });
    relGoodsPopover.addEventListener("mouseleave", () => {
      if (relPopPinnedId) return;
      clearTimeout(relPopHoverCloseTimer);
      relPopHoverCloseTimer = setTimeout(() => closeRelGoodsPopover(), 180);
    });

    const renderRelPopoverItems = (rows, it) => {
      if (!rows.length) {
        relPopCount.textContent = "0 поз.";
        relPopBody.replaceChildren(node("div", it.kind === "supplierOrder" ? "В заказе нет товаров." : "В накладной нет товаров и услуг.", "dg-goods-popover__state"));
        return;
      }
      relPopCount.textContent = `Позиций: ${rows.length}`;
      const ul = node("ul", undefined, "dg-goods-popover__list");
      const frag = document.createDocumentFragment();
      const authUser = window.aggregatorAuthState?.user;
      const canCatalogue = !authUser || authUser.isAdmin || authUser.permissions?.includes("nomenclature");
      for (const r of rows) {
        const li = node("li", undefined, "dg-goods-popover__item");
        const art = node("span", r.article || "—", "dg-goods-popover__art");
        const nameSpan = node("span", undefined, "dg-goods-popover__name");
        if (r.service) nameSpan.append(node("span", "Услуга", "dg-goods-popover__tag"));
        const cardUrl = r.productId && !r.service
          ? (canCatalogue
            ? catalogueUrl({ id: r.productId })
            : (it.kind === "supplierOrder" && r.cardProof
              ? `/api/purchasing/supplier-orders/${encodeURIComponent(it.id)}/products/${encodeURIComponent(r.productId)}?grant=${encodeURIComponent(r.cardProof)}`
              : null))
          : null;
        if (cardUrl) {
          const cardBtn = productCardButton(
            { id: r.productId, name: r.name || "Без наименования", article: r.article || "" },
            cardUrl,
            () => { finish(); return null; },
          );
          cardBtn.classList.add("dg-product-link");
          nameSpan.append(cardBtn);
        } else {
          nameSpan.append(document.createTextNode(r.name || "Без наименования"));
        }
        if (r.cancelled) {
          nameSpan.append(" ", node("span", "Отменён", "dg-goods-popover__tag"));
        } else if (r.receipt && r.receipt !== "Не пришёл") {
          nameSpan.append(" ", node("span", r.receipt, "dg-goods-popover__tag"));
        }
        const qty = node("span", `${qtyFmt.format(Number(r.quantity) || 0)} шт.`, "dg-goods-popover__qty");
        li.append(art, nameSpan, qty);
        frag.append(li);
      }
      ul.append(frag);
      relPopBody.replaceChildren(ul);
    };

    const showRelGoodsPopover = async (rowEl, it, pin = false) => {
      clearTimeout(relPopHoverOpenTimer);
      clearTimeout(relPopHoverCloseTimer);
      closeRelCtx();
      if (pin && relPopPinnedId === it.id && !relGoodsPopover.hidden) {
        closeRelGoodsPopover();
        return;
      }
      clearRelPopAnchorState();
      relPopAnchorRow = rowEl;
      relPopAnchorRow.classList.add("is-preview-open");
      const boxBtn = rowEl.querySelector(".dg-box-btn");
      if (boxBtn) {
        boxBtn.classList.add("is-open");
        boxBtn.setAttribute("aria-expanded", "true");
      }
      relPopActiveId = it.id;
      relPopActiveItem = it;
      if (pin) relPopPinnedId = it.id;
      relPopOpenBtn.hidden = !it.openable;
      relPopCloseBtn.hidden = !pin;
      relPopTitle.textContent = [it.title, it.party].filter(Boolean).join(" · ");
      relGoodsPopover.hidden = false;
      positionRelGoodsPopover(rowEl);

      const cache = it.kind === "supplierOrder" ? relOrderGoodsCache : goodsCache;
      const cached = cache.get(it.id);
      if (cached) {
        renderRelPopoverItems(cached, it);
        positionRelGoodsPopover(rowEl);
        return;
      }

      relPopAbort?.abort();
      const controller = relPopAbort = new AbortController();
      relPopCount.textContent = "";
      relPopBody.replaceChildren(node("div", it.kind === "supplierOrder" ? "Загрузка состава заказа из 1С…" : "Загрузка состава товаров из 1С…", "dg-goods-popover__state"));
      try {
        let rows = [];
        if (it.kind === "supplierOrder") {
          const res = await fetch(`/api/purchasing/supplier-orders/${encodeURIComponent(it.id)}`, {
            headers: { Accept: "application/json" },
            signal: controller.signal,
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(data?.message || "Не удалось загрузить состав заказа.");
          rows = Array.isArray(data?.products) ? data.products : [];
        } else {
          const res = await api(true, { operation: "get", documentId: it.id }, controller.signal);
          rows = Array.isArray(res?.document?.rows) ? res.document.rows : [];
        }
        if (controller.signal.aborted) return;
        cache.set(it.id, rows);
        if (relPopActiveId === it.id && !relGoodsPopover.hidden) {
          renderRelPopoverItems(rows, it);
          positionRelGoodsPopover(rowEl);
        }
      } catch (error) {
        if (!controller.signal.aborted && relPopActiveId === it.id) {
          relPopBody.replaceChildren(node("div", error.message || "Не удалось загрузить состав.", "dg-goods-popover__state is-error"));
        }
      }
    };

    let relItems = [];
    const relSelected = new Set();
    let relLastId = "";
    const relRowById = new Map();
    let relBusy = false;

    const finish = () => {
      closeRelGoodsPopover();
      closeRelCtx();
      document.removeEventListener("pointerdown", onRelPointerDown, true);
      document.removeEventListener("keydown", onRelKeyDown, true);
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    const onRelPointerDown = (e) => {
      if (!relCtxMenu.hidden && !relCtxMenu.contains(e.target)) closeRelCtx();
      if (!relGoodsPopover.hidden && !relGoodsPopover.contains(e.target) && !e.target.closest?.(".dg-box-btn")) {
        closeRelGoodsPopover();
      }
    };

    const syncRelSelection = () => {
      for (const [id, tr] of relRowById) {
        tr.classList.toggle("is-selected", relSelected.has(id));
      }
      selHint.textContent = "ПКМ — провести / отменить / пометить на удаление · двойной клик — открыть";
    };

    const openRelItem = (it) => {
      if (!it || !it.openable) return;
      finish();
      if (it.kind === "priceSetting") {
        void openPriceSetting({ priceDocId: it.id });
      } else if (it.kind === "receipt") {
        document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "receipts" } }));
        if (section.hidden) document.getElementById("receipts-function-tab")?.click();
        void load(false, it.id);
      } else if (it.kind === "supplierOrder") {
        window.dispatchEvent(new CustomEvent("aggregator-open-supplier-order", { detail: { id: it.id } }));
      } else if (it.kind === "workOrder") {
        window.__aggregatorRepairsBridge?.openWorkOrder({ documentId: it.id, number: "", date: it.date, vehicleName: it.party });
      } else if (it.kind === "customerOrder") {
        window.__aggregatorRepairsBridge?.openCustomerOrder({ documentId: it.id, number: "", date: it.date, customerName: it.party });
      } else if (it.kind === "cashReceipt" || it.kind === "bankReceipt") {
        void import("./payment-documents-ui.js?v=pay-9").then((m) => m.openExistingPaymentDocument(it.kind, it.id));
      }
    };

    const runRelAction = async (command, targets) => {
      if (relBusy || !targets.length) return;
      relBusy = true;
      closeRelCtx();
      const label = command === "post" ? "Проведение" : command === "unpost" ? "Отмена проведения" : "Пометка на удаление";
      relBanner.textContent = `${label} (${targets.length})…`;
      relBanner.dataset.tone = "loading";
      try {
        const res = await api(purchasing, {
          operation: "relatedAction",
          command,
          targets: targets.map(t => ({ id: t.id, kind: t.kind })),
        });
        if (!dialog.isConnected) return;
        const updatedMap = new Map((res.updated || []).map(u => [u.id, u]));
        let priceStatusChanged = false;
        let paymentOrOrderChanged = false;
        for (const it of relItems) {
          const u = updatedMap.get(it.id);
          if (!u) continue;
          it.posted = u.posted;
          it.deletionMark = u.deletionMark;
          if (it.kind === "priceSetting") priceStatusChanged = true;
          if (it.kind === "cashReceipt" || it.kind === "bankReceipt" || it.kind === "workOrder" || it.kind === "order") {
            paymentOrOrderChanged = true;
          }
          if (it.kind === "receipt") {
            const listItem = loadedItems.find(x => x.id === it.id);
            if (listItem) {
              listItem.posted = u.posted;
              listItem.deletionMark = u.deletionMark;
              const listRow = rowById.get(it.id);
              if (listRow) updateReceiptRowVisuals(listRow, listItem);
              if (activePreviewId === it.id) renderInspector(listItem);
            }
          }
          const tr = relRowById.get(it.id);
          if (tr) {
            tr.classList.toggle("is-deleted", Boolean(it.deletionMark));
            tr.classList.toggle("is-draft", !it.deletionMark && !it.posted);
            const iconSlot = tr.querySelector(".dg-related-icon-slot");
            if (iconSlot) iconSlot.replaceChildren(postedStatusIcon(it.posted, it.deletionMark));
          }
        }
        if (priceStatusChanged) {
          if (result.documentId && pendingUploadFiles.length > 0) {
          message.textContent = `Прикрепление файлов (${pendingUploadFiles.length}) в 1С…`;
          const queued = [...pendingUploadFiles];
          pendingUploadFiles = [];
          for (const pf of queued) {
            const upRes = await fetch(`/api/purchasing/receipts/${encodeURIComponent(result.documentId)}/files`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ fileName: pf.fileName, dataBase64: pf.dataBase64 }),
              signal: AbortSignal.timeout(90_000),
            });
            if (!upRes.ok) {
              const errData = await upRes.json().catch(() => null);
              throw new Error(errData?.message || `Накладная сохранена, но не удалось прикрепить файл «${pf.fileName}».`);
            }
          }
        }
        stale = true;
          const activePrice = relItems.find(x => x.kind === "priceSetting" && !x.deletionMark && x.posted)
            || relItems.find(x => x.kind === "priceSetting" && !x.deletionMark);
          const hasPostedPrices = Boolean(activePrice && activePrice.posted);
          if (openTabs.has(receiptId)) {
            openTabs.get(receiptId).onPriceDocSaved?.({
              priceDocId: activePrice?.id || "",
              number: activePrice?.title?.match(/Установка цен\s+(\S+)/)?.[1] || "",
              posted: hasPostedPrices,
            });
          }
          const listItem = loadedItems.find(x => x.id === receiptId);
          if (listItem) {
            listItem.pricesSet = hasPostedPrices;
            const listRow = rowById.get(receiptId);
            if (listRow) {
              const existingBadge = listRow.querySelector(".dg-price-warn-badge");
              if (hasPostedPrices) existingBadge?.remove();
              else if (!existingBadge && listItem.posted && !listItem.deletionMark) {
                const partyTd = listRow.querySelector('[data-dg-cell="party"]');
                if (partyTd) {
                  const wrap = node("span", undefined, "dg-party-cell-wrap");
                  const badge = node("span", "Нет цен", "dg-price-warn-badge");
                  badge.title = "Цены по этой приходной ещё не установлены — откройте накладную или нажмите ПКМ → Установка цен";
                  wrap.append(node("span", listItem.party || "—", "dg-party-cell-text"), badge);
                  partyTd.replaceChildren(wrap);
                }
              }
            }
            if (activePreviewId === receiptId) renderInspector(listItem);
          }
        }
        if (paymentOrOrderChanged) {
          const orderIdsToRefresh = new Set();
          if (!purchasing && receiptId) orderIdsToRefresh.add(String(receiptId));
          for (const it of relItems) {
            if ((it.kind === "workOrder" || it.kind === "order") && it.id) {
              orderIdsToRefresh.add(String(it.id));
            }
          }
          for (const oid of orderIdsToRefresh) {
            document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", {
              detail: { documentId: oid, source: "relatedAction" },
            }));
          }
          document.dispatchEvent(new Event("orders-updated"));
        }
        const errs = Array.isArray(res.errors) ? res.errors : [];
        if (errs.length) {
          relBanner.textContent = errs.map(formatRelatedActionError).filter(Boolean).join(" · ")
            || "Не удалось выполнить действие.";
          relBanner.dataset.tone = "error";
        } else {
          const okN = (res.updated || []).length;
          relBanner.textContent = command === "post"
            ? (okN === 1 ? "Документ проведён." : `Проведено документов: ${okN}.`)
            : command === "unpost"
              ? (okN === 1 ? "Проведение отменено." : `Отменено проведение: ${okN}.`)
              : (okN === 1 ? "Пометка на удаление обновлена." : `Обновлена пометка на удаление: ${okN}.`);
          relBanner.dataset.tone = "success";
        }
      } catch (error) {
        if (dialog.isConnected) {
          relBanner.textContent = error.message || "Не удалось выполнить действие.";
          relBanner.dataset.tone = "error";
        }
      } finally {
        relBusy = false;
      }
    };

    const resolveRelatedDocPerms = () => {
      const authUser = window.aggregatorAuthState?.user;
      const isFullAdmin = !authUser || Boolean(authUser.isAdmin);
      const hasPurchasingPerm = isFullAdmin || Boolean(!authUser?.readOnly && authUser?.permissions?.includes("purchasing"));
      const ordRestr = authUser?.repairSettings?.orderRestrictions;
      const canDirectOrd = isFullAdmin || Boolean(!authUser?.readOnly && ordRestr?.canEditOrders);
      const canMutateKind = (kind) => {
        if (isFullAdmin) return true;
        if (purchasing) return hasPurchasingPerm;
        if (kind === "receipt" || kind === "priceSetting" || kind === "supplierOrder") return hasPurchasingPerm;
        if (kind === "cashReceipt" || kind === "bankReceipt") return canDirectOrd && ordRestr?.forbidEditCreatedPayments === false;
        if (kind === "workOrder" || kind === "customerOrder") return canDirectOrd;
        return false;
      };
      return {
        allowPost: isFullAdmin || (purchasing ? hasPurchasingPerm : canDirectOrd),
        allowUnpost: isFullAdmin || (purchasing ? hasPurchasingPerm : (canDirectOrd && ordRestr?.forbidUnpost === false)),
        allowDeleteMark: isFullAdmin || (purchasing ? hasPurchasingPerm : (canDirectOrd && ordRestr?.forbidDeletionMark === false)),
        canMutateKind,
      };
    };

    const openRelCtx = (event, it, cellEl) => {
      event.preventDefault();
      event.stopPropagation();
      if (!relSelected.has(it.id)) {
        relSelected.clear();
        relSelected.add(it.id);
        relLastId = it.id;
        syncRelSelection();
      }
      const picked = relItems.filter(x => relSelected.has(x.id));
      const multi = picked.length;
      const suf = multi > 1 ? ` (${multi})` : "";
      const relPerms = resolveRelatedDocPerms();
      const allKindsMutable = picked.length > 0 && picked.every((x) => relPerms.canMutateKind(x.kind));
      const canPost = allKindsMutable && picked.some(x => !x.posted && !x.deletionMark);
      const canUnpost = allKindsMutable && picked.some(x => x.posted);
      const allDel = picked.every(x => x.deletionMark);
      const copyVal = (cellEl?.textContent || it.title || "").trim();

      const actionItems = [];
      if (relPerms.allowPost) {
        actionItems.push({
          label: `Провести${suf}`,
          icon: ["M3.5 8.5 6.5 11.5 12.5 5"],
          disabled: !canPost || relBusy,
          run: () => { void runRelAction("post", picked); },
        });
      }
      if (relPerms.allowUnpost) {
        actionItems.push({
          label: `Отмена проведения${suf}`,
          icon: ["M4 4l8 8", "M12 4l-8 8"],
          disabled: !canUnpost || relBusy,
          run: () => { void runRelAction("unpost", picked); },
        });
      }
      if (relPerms.allowDeleteMark) {
        actionItems.push({
          label: `${allDel ? "Снять пометку на удаление" : "Пометить на удаление"}${suf}`,
          kbd: "Del",
          icon: ["M3.5 5h9", "M5.5 5V3.5h5V5", "M5 5v7.5h6V5"],
          danger: !allDel,
          disabled: !allKindsMutable || relBusy,
          run: () => { void runRelAction("toggleDeletionMark", picked); },
        });
      }

      const menuItems = [
        ...(multi === 1 && it.openable ? [{
          label: "Открыть",
          icon: ["M4 3h8v10H4Z", "M6.5 6.5h3", "M6.5 9h3"],
          run: () => openRelItem(it),
        }, ...(actionItems.length ? [{ divider: true }] : [])] : []),
        ...actionItems,
        ...(actionItems.length || (multi === 1 && it.openable) ? [{ divider: true }] : []),
        {
          label: "Скопировать значение",
          icon: ["M5.5 5.5h7v8h-7Z", "M3.5 10.5v-7h7"],
          disabled: !copyVal,
          run: async () => {
            if (await copyText(copyVal)) {
              relBanner.textContent = `Скопировано: ${copyVal}`;
              relBanner.dataset.tone = "success";
            }
          },
        },
        {
          label: "Обновить",
          icon: ["M13 8a5 5 0 1 1-1.4-3.5", "M13 3v2.5h-2.5"],
          run: () => { void loadRelTree(); },
        },
      ];
      relCtxCtrl.open(event, menuItems);
    };

    const onRelKeyDown = (e) => {
      if (!dialog.open) return;
      if (e.key === "Escape" && !relCtxMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeRelCtx();
        return;
      }
      if (e.key === "Escape" && !relGoodsPopover.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeRelGoodsPopover();
        return;
      }
      if (e.key === "Delete" && relSelected.size > 0 && !relBusy) {
        const relPerms = resolveRelatedDocPerms();
        const picked = relItems.filter(x => relSelected.has(x.id));
        if (!relPerms.allowDeleteMark || !picked.length || !picked.every((x) => relPerms.canMutateKind(x.kind))) return;
        e.preventDefault();
        void runRelAction("toggleDeletionMark", picked);
      } else if (e.key === "Enter" && relSelected.size === 1) {
        const it = relItems.find(x => relSelected.has(x.id));
        if (it?.openable) { e.preventDefault(); openRelItem(it); }
      }
    };

    const loadRelTree = async () => {
      closeRelGoodsPopover();
      closeRelCtx();
      body.replaceChildren(node("div", "Загрузка связанных документов из 1С…", "dg-related-state"));
      try {
        const { items } = await api(purchasing, { operation: "relatedDocs", documentId: receiptId });
        if (!dialog.isConnected) return;
        relItems = items || [];
        relRowById.clear();
        relSelected.clear();
        if (!relItems.length) {
          body.replaceChildren(node("div", "Связанные документы не найдены.", "dg-related-state"));
          return;
        }
        const authUser = window.aggregatorAuthState?.user;
        const canReadPurchasing = !authUser || Boolean(authUser.isAdmin || authUser.permissions?.includes("purchasing"));
        const hasGoodsPreview = canReadPurchasing && relItems.some(it => it.kind === "supplierOrder" || it.kind === "receipt");
        const table = node("table", undefined, "dg-related-table");
        const hasComment = relItems.some(it => Boolean(it.comment && String(it.comment).trim()));
        const colgroup = document.createElement("colgroup");
        const colWidths = [
          ...(hasGoodsPreview ? ["36px"] : []),
          ...(hasComment
            ? ["44%", "115px", "18%", "125px", "16%"]
            : ["54%", "120px", "22%", "140px"]),
        ];
        for (const w of colWidths) {
          const col = document.createElement("col");
          col.style.width = w;
          colgroup.append(col);
        }
        const thead = document.createElement("thead");
        const htr = document.createElement("tr");
        if (hasGoodsPreview) {
          const thBox = document.createElement("th");
          thBox.className = "dg-col-box dg-align-center";
          thBox.title = "Наведите или нажмите для просмотра товаров";
          thBox.append(svgIcon(ICONS.box, "dg-th-icon"));
          htr.append(thBox);
        }
        const headers = hasComment
          ? ["Документ", "Сумма", "Контрагент", "Организация", "Комментарий"]
          : ["Документ", "Сумма", "Контрагент", "Организация"];
        for (const h of headers) {
          const th = node("th", h);
          if (h === "Сумма") th.className = "dg-align-right";
          htr.append(th);
        }
        thead.append(htr);
        const tb = document.createElement("tbody");
      attachPcRowSelectionGuard(tb);
        relItems.forEach((it, idx) => {
          const tr = document.createElement("tr");
          tr.dataset.relId = it.id;
          tr.tabIndex = 0;
          if (it.current) tr.classList.add("is-current");
          if (it.openable) tr.classList.add("is-openable");
          if (it.deletionMark) tr.classList.add("is-deleted");
          else if (!it.posted) tr.classList.add("is-draft");
          relRowById.set(it.id, tr);

          tr.addEventListener("click", (ev) => {
            if (ev.target.closest(".dg-related-link") || ev.target.closest(".dg-box-btn")) return;
            const res = applyPcRowSelectionClick(ev, {
              key: it.id,
              orderedKeys: relItems.map((x) => x.id),
              selectedSet: relSelected,
              anchorKey: relLastId,
            });
            if (res.textSelected) return;
            relLastId = res.anchorKey;
            syncRelSelection();
          });
          tr.addEventListener("dblclick", (ev) => {
            if (ev.target.closest(".dg-box-btn")) return;
            if (it.openable) openRelItem(it);
          });
          tr.addEventListener("contextmenu", (ev) => {
            closeRelGoodsPopover();
            openRelCtx(ev, it, ev.target.closest("td"));
          });

          if (hasGoodsPreview) {
            const cBox = tr.insertCell();
            cBox.className = "dg-col-box dg-align-center";
            if (it.kind === "supplierOrder" || it.kind === "receipt") {
              const boxBtn = node("button", undefined, "dg-box-btn");
              boxBtn.type = "button";
              boxBtn.title = it.kind === "supplierOrder" ? "Показать товары заказа" : "Показать товары накладной";
              boxBtn.setAttribute("aria-label", boxBtn.title);
              boxBtn.setAttribute("aria-expanded", "false");
              boxBtn.append(svgIcon(ICONS.box));
              boxBtn.addEventListener("mouseenter", () => {
                if (relPopPinnedId && relPopPinnedId !== it.id) return;
                clearTimeout(relPopHoverCloseTimer);
                clearTimeout(relPopHoverOpenTimer);
                if (relPopActiveId === it.id && !relGoodsPopover.hidden) return;
                const delay = relGoodsPopover.hidden ? 150 : 60;
                relPopHoverOpenTimer = setTimeout(() => { void showRelGoodsPopover(tr, it, false); }, delay);
              });
              boxBtn.addEventListener("mouseleave", () => {
                clearTimeout(relPopHoverOpenTimer);
                if (relPopPinnedId) return;
                clearTimeout(relPopHoverCloseTimer);
                relPopHoverCloseTimer = setTimeout(() => closeRelGoodsPopover(), 210);
              });
              boxBtn.addEventListener("click", (ev) => {
                ev.stopPropagation();
                void showRelGoodsPopover(tr, it, true);
              });
              cBox.append(boxBtn);
            }
          }

          const cDoc = tr.insertCell();
          cDoc.className = "dg-related-doc-cell";
          cDoc.style.paddingLeft = `${12 + (it.level || 0) * 20}px`;
          cDoc.title = it.title || "";
          const iconSlot = node("span", undefined, "dg-related-icon-slot");
          iconSlot.append(postedStatusIcon(it.posted, it.deletionMark));
          cDoc.append(
            iconSlot,
            it.openable
              ? (() => {
                const link = node("button", it.title, "dg-related-link");
                link.type = "button";
                link.onclick = (e) => { e.stopPropagation(); openRelItem(it); };
                return link;
              })()
              : node("span", it.title, it.current ? "dg-related-current-label" : ""),
          );
          const cSum = tr.insertCell();
          cSum.className = "dg-align-right";
          cSum.textContent = it.sum ? `${money.format(it.sum)} ₽` : "";
          const cParty = tr.insertCell();
          cParty.textContent = it.party || "";
          cParty.title = it.party || "";
          const cOrg = tr.insertCell();
          cOrg.textContent = it.organization || "";
          cOrg.title = it.organization || "";
          if (hasComment) {
            const cCom = tr.insertCell();
            cCom.className = "dg-related-comment";
            cCom.textContent = it.comment || "";
            cCom.title = it.comment || "";
          }
          tb.append(tr);
        });
        table.append(colgroup, thead, tb);
        body.replaceChildren(table);
        syncRelSelection();
      } catch (error) {
        if (dialog.isConnected) {
          body.replaceChildren(node("div", error.message || "Не удалось загрузить связанные документы.", "dg-related-state is-error"));
        }
      }
    };

    closeBtn.onclick = finish;
    okBtn.onclick = finish;
    refreshBtn.onclick = () => {
      relOrderGoodsCache.clear();
      void loadRelTree();
    };
    body.addEventListener("scroll", () => {
      if (!relGoodsPopover.hidden && !relPopPinnedId) closeRelGoodsPopover();
    }, { passive: true });
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });
    document.addEventListener("pointerdown", onRelPointerDown, true);
    document.addEventListener("keydown", onRelKeyDown, true);

    dialog.append(head, relBanner, body, actions, relGoodsPopover, relCtxMenu);
    document.body.append(dialog);
    dialog.showModal();
    void loadRelTree();
  }

  // --- 9. Price Setting ("Установка цен" on basis of Приходная накладная) ---
  function chooseReceiptLabelModeDialog({ shopCount, orderCount, totalCount }) {
    return new Promise((resolve) => {
      const dialog = node("dialog", undefined, "dg-confirm-dialog dg-price-mode-dialog");
      const head = node("header", undefined, "dg-confirm-dialog__head");
      const closeBtn = node("button", "×", "dg-confirm-dialog__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", "Закрыть");
      head.append(node("h3", "Печать этикеток", "dg-confirm-dialog__title"), closeBtn);

      const body = node(
        "div",
        `В приходной накладной есть товары для заказов покупателей (${orderCount}) и товары для магазина (${shopCount}). Для каких товаров напечатать этикетки?`,
        "dg-confirm-dialog__body",
      );
      const actions = node("footer", undefined, "dg-confirm-dialog__actions dg-price-mode-actions");

      let settled = false;
      const finish = (choice) => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(choice);
      };

      const shopBtn = node("button", `Только для товаров в магазине (${shopCount})`, "dg-btn dg-btn--outline");
      shopBtn.type = "button";
      shopBtn.onclick = () => finish("shop");

      const allBtn = node("button", `Для всех товаров (${totalCount})`, "dg-btn dg-btn--primary");
      allBtn.type = "button";
      allBtn.onclick = () => finish("all");

      const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--ghost");
      cancelBtn.type = "button";
      cancelBtn.onclick = () => finish(null);

      closeBtn.onclick = () => finish(null);
      dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
      dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(null); });

      actions.append(cancelBtn, shopBtn, allBtn);
      dialog.append(head, body, actions);
      document.body.append(dialog);
      dialog.showModal();
      allBtn.focus();
    });
  }

  async function openLabelPrintingFromReceiptRows(rawRows, receiptTitle) {
    const goodsRows = (Array.isArray(rawRows) ? rawRows : []).filter(
      (r) => r && !r.service && r.productId && Number(r.quantity) > 0,
    );
    if (!goodsRows.length) {
      await dgConfirmDialog({
        title: "Печать этикеток",
        text: "В приходной накладной нет товаров для печати этикеток.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
      return;
    }

    const shopRows = goodsRows.filter((r) => !r.buyerOrderId);
    const orderRows = goodsRows.filter((r) => Boolean(r.buyerOrderId));
    let selectedRows = goodsRows;

    if (shopRows.length > 0 && orderRows.length > 0) {
      const choice = await chooseReceiptLabelModeDialog({
        shopCount: shopRows.length,
        orderCount: orderRows.length,
        totalCount: goodsRows.length,
      });
      if (!choice) return;
      selectedRows = choice === "shop" ? shopRows : goodsRows;
    }

    // Batch-enrich barcodes, units, retail prices, and default 1C templates (single 1C roundtrip; graceful fallback)
    const uniqueProductIds = [...new Set(selectedRows.map((r) => r.productId).filter(Boolean))];
    const enrichedById = new Map();
    if (uniqueProductIds.length > 0) {
      try {
        const res = await fetch("/api/nomenclature/label-print-goods", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: uniqueProductIds }),
          cache: "no-store",
          signal: AbortSignal.timeout(20_000),
        });
        if (res.ok) {
          const payload = await res.json().catch(() => null);
          for (const entry of (Array.isArray(payload?.items) ? payload.items : [])) {
            if (entry?.productId) enrichedById.set(entry.productId, entry);
          }
        }
      } catch {
        // Fallback: still transfer receipt rows immediately even if 1C enrichment failed.
      }
    }

    const items = selectedRows.map((r) => {
      const info = enrichedById.get(r.productId);
      const qtyRaw = Number(r.quantity) || 1;
      const qty = Math.max(1, Math.ceil(qtyRaw));
      return {
        productId: r.productId,
        name: r.name || "",
        article: r.article || "",
        quantity: qty,
        unit: info?.unit || "шт",
        barcode: info?.barcode || "",
        price: info?.price ?? null,
        templateId: info?.templateId || "",
        template: info?.template || "",
        stock: Number.isFinite(Number(r.stockOrig)) ? Number(r.stockOrig) : null,
        stockDetails: r.stockDetails || null,
      };
    });

    document.dispatchEvent(new CustomEvent("aggregator-open-label-printing", {
      detail: { items, replace: true, sourceTitle: receiptTitle || "Приходная накладная" },
    }));
  }

  async function openLabelPrintingFromReceiptId(receiptId, receiptTitle) {
    if (!receiptId) return;
    try {
      const data = await api(true, { operation: "get", documentId: receiptId });
      const doc = data?.document;
      const title = receiptTitle || `Приходная накладная № ${doc?.number || ""}`;
      await openLabelPrintingFromReceiptRows(doc?.rows || [], title);
    } catch (error) {
      await dgConfirmDialog({
        title: "Печать этикеток",
        text: error?.message || "Не удалось загрузить товары приходной накладной.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
    }
  }

  function choosePriceModeDialog({ shopCount, orderCount, totalCount }) {
    return new Promise((resolve) => {
      const dialog = node("dialog", undefined, "dg-confirm-dialog dg-price-mode-dialog");
      const head = node("header", undefined, "dg-confirm-dialog__head");
      const closeBtn = node("button", "×", "dg-confirm-dialog__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", "Закрыть");
      head.append(node("h3", "Установка цен", "dg-confirm-dialog__title"), closeBtn);

      const body = node(
        "div",
        `В приходной накладной есть товары для заказов покупателей (${orderCount}) и товары для магазина (${shopCount}). На какие товары установить цены?`,
        "dg-confirm-dialog__body",
      );
      const actions = node("footer", undefined, "dg-confirm-dialog__actions dg-price-mode-actions");

      let settled = false;
      const finish = (choice) => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(choice);
      };

      const shopBtn = node("button", `Только товары в магазине (${shopCount})`, "dg-btn dg-btn--outline");
      shopBtn.type = "button";
      shopBtn.onclick = () => finish("shop");

      const allBtn = node("button", `Все товары (${totalCount})`, "dg-btn dg-btn--primary");
      allBtn.type = "button";
      allBtn.onclick = () => finish("all");

      const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--ghost");
      cancelBtn.type = "button";
      cancelBtn.onclick = () => finish(null);

      closeBtn.onclick = () => finish(null);
      dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
      dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(null); });

      actions.append(cancelBtn, shopBtn, allBtn);
      dialog.append(head, body, actions);
      document.body.append(dialog);
      dialog.showModal();
      allBtn.focus();
    });
  }

  async function startPriceSettingFromReceipt(receiptId) {
    if (!receiptId) return;
    try {
      const check = await api(true, { operation: "pricePrepare", receiptId, mode: "check" });
      if (check.needsModeChoice) {
        const chosen = await choosePriceModeDialog(check);
        if (!chosen) return;
        const prepared = await api(true, { operation: "pricePrepare", receiptId, mode: chosen });
        openPriceSettingTab(prepared);
        return;
      }
      openPriceSettingTab(check);
    } catch (error) {
      await dgConfirmDialog({
        title: "Установка цен",
        text: error.message || "Не удалось подготовить установку цен.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
    }
  }

  async function openPriceSetting({ priceDocId }) {
    if (!priceDocId) return;
    const existingKey = `price:${priceDocId}`;
    if (openTabs.has(existingKey)) {
      activateTab(existingKey);
      return;
    }
    const loadingOverlay = showDocLoadingOverlay(journal, {
      title: "Открытие установки цен",
      subtitle: "Загрузка документа из 1С…",
    });
    try {
      const [prepared, lockSession] = await Promise.all([
        api(true, { operation: "pricePrepare", priceDocId, mode: "all" }),
        acquireDocumentLock({ documentType: "priceSet", documentId: priceDocId }),
      ]);
      loadingOverlay.close();
      openPriceSettingTab(prepared, "", null, lockSession);
    } catch (error) {
      loadingOverlay.close();
      await dgConfirmDialog({
        title: "Установка цен",
        text: error.message || "Не удалось открыть установку цен.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
    }
  }

  function openPriceSettingTab(prepared, success = "", replaceTabKey = null, lockSession = null) {
    const pd = prepared.priceDoc;
    if (!pd) {
      lockSession?.release();
      return;
    }
    const targetKey = prepared.priceDocId ? `price:${prepared.priceDocId}` : (replaceTabKey || `price-new:${++newTabSeq}`);
    if (replaceTabKey && openTabs.has(replaceTabKey)) {
      openTabs.get(replaceTabKey).destroy();
      openTabs.delete(replaceTabKey);
    } else if (!replaceTabKey && prepared.priceDocId && openTabs.has(targetKey)) {
      lockSession?.release();
      activateTab(targetKey);
      return;
    }

    let lockHandedOff = false;
    let tabDirty = !prepared.priceDocId;
    const model = {
      priceDocId: prepared.priceDocId || "",
      version: prepared.version || "",
      number: pd.number || "",
      date: pd.date || localDate(),
      posted: Boolean(pd.posted),
      deletionMark: Boolean(pd.deletionMark),
      editable: pd.editable !== false,
      comment: pd.comment || "",
      baseReceiptId: pd.baseReceiptId || "",
      baseReceiptTitle: pd.baseReceiptTitle || "",
      purchasePriceTypeId: pd.purchasePriceTypeId,
      priceTypes: pd.priceTypes || [],
      rows: (pd.rows || []).map(r => ({
        ...r,
        cells: (r.cells || []).map(c => ({ ...c })),
      })),
    };

    const form = node("form", undefined, "dg-shell dg-doc-form doc-form dg-price-doc");
    const commands = node("header", undefined, "dg-toolbar dg-doc-toolbar");
    const cmdLeft = node("div", undefined, "dg-toolbar__left");
    const cmdRight = node("div", undefined, "dg-toolbar__right");

    const backBtn = node("button", "← К списку", "dg-btn dg-btn--ghost");
    backBtn.type = "button";
    backBtn.onclick = () => {
      if (isDesktopWorkspace()) showList();
      else void closeTab(targetKey, false);
    };

    const docHeading = node("h3", model.priceDocId ? `Установка цен № ${model.number}` : "Установка цен (создание)", "dg-doc-title");
    const syncPriceDocStatusPill = () => {
      if (!model.priceDocId) {
        statusPill.textContent = "Новый документ";
        statusPill.className = "dg-pill dg-pill--new";
      } else if (model.deletionMark) {
        statusPill.textContent = "Помечена на удаление";
        statusPill.className = "dg-pill is-danger";
      } else if (model.posted) {
        statusPill.textContent = "Проведена";
        statusPill.className = "dg-pill dg-pill--posted";
      } else {
        statusPill.textContent = "Не проведена";
        statusPill.className = "dg-pill dg-pill--draft";
      }
    };
    const statusPill = node("span", "", "dg-pill");
    syncPriceDocStatusPill();
    cmdLeft.append(backBtn, docHeading, statusPill);

    if (model.editable) {
      for (const action of ["Провести и закрыть", "Записать", "Провести"]) {
        if (model.posted && action === "Записать") continue;
        const submit = node("button", action, action === "Провести и закрыть" ? "dg-btn dg-btn--primary" : "dg-btn dg-btn--outline");
        submit.type = "submit";
        cmdRight.append(submit);
      }
    }
    if (model.priceDocId) {
      const authUser = window.aggregatorAuthState?.user;
      const canDeletePriceDoc = !authUser || Boolean(authUser.isAdmin)
        || Boolean(!authUser.readOnly && authUser.permissions?.includes("purchasing"));
      let priceDeletionBusy = false;

      const reloadPriceDoc = async () => {
        if (priceDeletionBusy) return;
        if (tabDirty) {
          const ok = await dgConfirmDialog({
            title: "Обновить установку цен из 1С?",
            text: "Несохранённые изменения будут потеряны. Продолжить?",
            confirmLabel: "Обновить",
            cancelLabel: "Отмена",
          });
          if (!ok) return;
        }
        message.textContent = "Обновление документа из 1С…";
        message.dataset.tone = "loading";
        try {
          const refreshed = await api(true, { operation: "pricePrepare", priceDocId: model.priceDocId, mode: "all" });
          lockHandedOff = true;
          openPriceSettingTab(refreshed, "Документ обновлён из 1С.", targetKey, lockSession);
        } catch (error) {
          message.textContent = error?.message || "Не удалось обновить установку цен из 1С.";
          message.dataset.tone = "error";
        }
      };

      const togglePriceDocDeletionMark = async () => {
        if (priceDeletionBusy) return;
        const curDeleted = Boolean(model.deletionMark);
        const docLabel = `Установка цен № ${model.number || ""}`.trim();
        const confirmed = await dgConfirmDialog({
          title: curDeleted ? "Снять пометку на удаление" : "Пометить на удаление",
          text: curDeleted
            ? `Снять пометку на удаление с документа «${docLabel}» в 1С?`
            : `Пометить документ «${docLabel}» на удаление в 1С?`,
          confirmLabel: curDeleted ? "Снять пометку" : "Пометить на удаление",
          cancelLabel: "Отмена",
          danger: !curDeleted,
        });
        if (!confirmed) return;

        priceDeletionBusy = true;
        const overlay = showDocPostingOverlay(form, {
          title: curDeleted ? "Снятие пометки на удаление" : "Пометка на удаление",
          subtitle: "Выполнение операции в 1С…",
        });
        try {
          const res = await api(true, {
            operation: "relatedAction",
            command: "toggleDeletionMark",
            targets: [{ id: model.priceDocId, kind: "priceSetting" }],
          });
          const errs = Array.isArray(res?.errors) ? res.errors : [];
          if (errs.length) {
            throw new Error(errs.map(formatRelatedActionError).filter(Boolean).join("; ") || "Ошибка в 1С.");
          }
          const updated = Array.isArray(res?.updated) ? res.updated[0] : null;
          model.deletionMark = updated ? Boolean(updated.deletionMark) : !curDeleted;
          if (updated && "posted" in updated) model.posted = Boolean(updated.posted);
          syncPriceDocStatusPill();
          stale = true;
          if (model.baseReceiptId && openTabs.has(model.baseReceiptId)) {
            openTabs.get(model.baseReceiptId).onPriceDocSaved?.({
              priceDocId: model.deletionMark ? "" : model.priceDocId,
              number: model.number,
              posted: Boolean(model.posted && !model.deletionMark),
            });
          }
          if (model.deletionMark) {
            overlay?.close();
            priceDeletionBusy = false;
            void closeTab(targetKey, true);
            return;
          }
          message.textContent = "Пометка удаления снята в 1С.";
          message.dataset.tone = "success";
        } catch (error) {
          message.textContent = error?.message || "Не удалось изменить пометку удаления.";
          message.dataset.tone = "error";
        } finally {
          overlay?.close();
          priceDeletionBusy = false;
        }
      };

      const priceDocMoreBtn = createMoreMenuButton({
        title: "Ещё команды формы",
        onRefresh: () => void reloadPriceDoc(),
        items: () => (canDeletePriceDoc
          ? [createMoreMenuDeletionItem({
            deletionMark: Boolean(model.deletionMark),
            disabled: priceDeletionBusy,
            onClick: () => void togglePriceDocDeletionMark(),
          })]
          : []),
      });
      cmdRight.append(priceDocMoreBtn);
    }

    const closeDocBtn = node("button", "×", "dg-btn dg-btn--ghost dg-doc-close-btn");
    closeDocBtn.type = "button";
    closeDocBtn.title = "Закрыть установку цен (Alt+W)";
    closeDocBtn.setAttribute("aria-label", "Закрыть установку цен");
    closeDocBtn.onclick = () => { void closeTab(targetKey, false); };
    cmdRight.append(closeDocBtn);
    commands.append(cmdLeft, cmdRight);

    const markDirty = () => {
      if (!tabDirty) {
        tabDirty = true;
        notifyTabsChanged();
      }
    };

    const message = node("div", success, "dg-banner");
    message.setAttribute("role", "status");
    if (success) message.dataset.tone = "success";

    const fields = node("fieldset", undefined, "dg-doc-body");
    fields.disabled = !model.editable;

    // Compact 1C header: Дата + Основание (clickable back to receipt)
    const headerWrap = node("div", undefined, "dg-doc-header dg-price-header");
    const headerGrid = node("div", undefined, "doc-grid dg-doc-header-grid");
    const dateInput = input("datetime-local", model.date, v => {
      model.date = v.length === 16 ? v + ":00" : v;
      markDirty();
    }, true);
    dateInput.step = 1;
    headerGrid.append(field("Дата", dateInput));

    if (model.baseReceiptTitle) {
      const baseWrap = node("div", undefined, "dg-price-base-field");
      if (model.baseReceiptId) {
        const baseLink = node("button", model.baseReceiptTitle, "dg-related-link");
        baseLink.type = "button";
        baseLink.onclick = () => { void load(false, model.baseReceiptId); };
        baseWrap.append(baseLink);
      } else {
        baseWrap.textContent = model.baseReceiptTitle;
      }
      headerGrid.append(field("Основание", baseWrap));
    }
    headerWrap.append(headerGrid);

    const docSection = node("div", undefined, "dg-doc-section");
    const tabs = node("nav", undefined, "dg-tabs");
    const tabBtn = node("button", undefined, "dg-tab");
    tabBtn.type = "button";
    tabBtn.setAttribute("aria-pressed", "true");
    const tabCountSpan = node("span", `Товары (${model.rows.length})`);
    tabBtn.append(svgIcon(BOX_ICON_PATHS, "dg-tab__icon"), tabCountSpan);
    tabs.append(tabBtn);

    let rowFilterQuery = "";
    const priceSearchCtrl = createToolbarSearch({
      placeholder: "Поиск по товарам в установке цен…",
      ariaLabel: "Поиск по товарам в установке цен",
      onInput: (value) => {
        rowFilterQuery = value;
        paintPriceTable();
      },
      onClear: () => {
        rowFilterQuery = "";
        paintPriceTable();
      },
    });

    // Per-user persisted column order & visibility for price types ("Порядок колонок" like 1C)
    const PRICE_COL_PREFS_KEY = `autoservice.priceSetting.colOrder.v1.${window.aggregatorAuthState?.user?.id || "default"}`;
    const loadPriceColPrefs = () => {
      try {
        const raw = localStorage.getItem(PRICE_COL_PREFS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return {
          order: Array.isArray(parsed?.order) ? parsed.order : [],
          hidden: Array.isArray(parsed?.hidden) ? parsed.hidden : [],
        };
      } catch {
        return { order: [], hidden: [] };
      }
    };
    const savePriceColPrefs = (prefs) => {
      try { localStorage.setItem(PRICE_COL_PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
    };
    let priceColPrefs = loadPriceColPrefs();
    const getOrderedPriceTypes = (includeHidden = false) => {
      if (!isPcDesktopWorkspace()) return [...model.priceTypes];
      const byId = new Map(model.priceTypes.map(pt => [pt.id, pt]));
      const hiddenSet = new Set(priceColPrefs.hidden);
      const ordered = [];
      const seen = new Set();
      for (const id of priceColPrefs.order) {
        const pt = byId.get(id);
        if (pt && !seen.has(id)) {
          seen.add(id);
          ordered.push(pt);
        }
      }
      for (const pt of model.priceTypes) {
        if (!seen.has(pt.id)) {
          seen.add(pt.id);
          ordered.push(pt);
        }
      }
      return includeHidden ? ordered : ordered.filter(pt => pt.isPurchase || !hiddenSet.has(pt.id));
    };

    const openPriceColumnOrder = () => openColumnOrderDialog({
      title: "Порядок колонок с видами цен",
      items: getOrderedPriceTypes(true).map(pt => ({ id: pt.id, name: pt.name, locked: pt.isPurchase })),
      defaultItems: model.priceTypes.map(pt => ({ id: pt.id, name: pt.name, locked: pt.isPurchase })),
      hiddenIds: priceColPrefs.hidden,
      searchPlaceholder: "Поиск вида цены…",
      lockedTag: "Базовая",
      onApply(next) {
        priceColPrefs = next;
        savePriceColPrefs(priceColPrefs);
        paintPriceTable();
      },
    });

    const priceMoreBtn = createMoreMenuButton({
      items: [{
        label: "Порядок и видимость колонок",
        icon: ICONS.columns,
        onClick: openPriceColumnOrder,
      }],
    });
    const panelToolbar = createTableToolbar({
      left: [],
      right: [priceSearchCtrl.el, priceMoreBtn],
    }).el;

    const viewport = node("div", undefined, "dg-scroll dg-doc-scroll");
    docSection.append(tabs, panelToolbar, viewport);

    const footer = node("footer", undefined, "dg-footer dg-doc-footer");
    const commentInput = input("text", model.comment, value => { model.comment = value; markDirty(); });
    commentInput.placeholder = "Комментарий к установке цен…";
    const commentWrap = node("label", undefined, "dg-doc-comment");
    commentWrap.append(node("span", "Комментарий"), commentInput);
    const summaryTotal = node("strong", `Позиций: ${model.rows.length}`, "dg-doc-total");
    footer.append(commentWrap, summaryTotal);

    const selectedPriceRows = new Set();
    let priceRowMap = new Map();
    let selectedPriceRowRef = null;
    let activePriceCell = null;
    const priceRowCtx = createContextMenu();
    form.append(priceRowCtx.el);
    const onPriceDocPointerDown = (ev) => {
      if (priceRowCtx.isOpen() && !priceRowCtx.el.contains(ev.target)) priceRowCtx.close();
    };
    document.addEventListener("pointerdown", onPriceDocPointerDown, true);
    const closeActivePriceCell = (commit = true) => {
      if (!activePriceCell) return;
      const ed = activePriceCell;
      activePriceCell = null;
      ed.finish(commit);
    };
    const syncPriceRowSelection = () => {
      for (const [elTr, rowObj] of priceRowMap) {
        elTr.classList.toggle("is-selected", selectedPriceRows.has(rowObj));
      }
    };
    const onPriceDocKeyDown = (event) => {
      if (activeTabKey !== targetKey || !form.isConnected || form.inert) return;
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "F2" && !event.ctrlKey && !event.metaKey && !event.altKey && canQuickEditNomenclature()) {
        const hovered = viewport.querySelector("tbody tr[data-dg-row]:hover");
        const row = (hovered && priceRowMap.get(hovered)) || selectedPriceRowRef;
        if (!row?.productId) return;
        event.preventDefault();
        event.stopPropagation();
        closeActivePriceCell(true);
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
              paintPriceTable();
            },
          },
        );
      }
    };

    const formatPctChange = (oldPrice, newPrice) => {
      if (!(newPrice > 0)) return { text: "", cls: "" };
      if (!(oldPrice > 0)) return { text: "новая", cls: "is-new" };
      const diff = ((newPrice - oldPrice) / oldPrice) * 100;
      if (Math.abs(diff) < 0.05) return { text: "", cls: "" };
      return { text: `${pctFmt.format(diff)}%`, cls: diff > 0 ? "is-up" : "is-down" };
    };

    const recalcTimers = new WeakMap();
    const triggerRowRecalc = (row, rowCellsMap) => {
      clearTimeout(recalcTimers.get(row));
      if (!(row.purchasePrice > 0)) return;
      const t = setTimeout(async () => {
        try {
          const { cells } = await api(true, {
            operation: "priceRecalc",
            productId: row.productId,
            purchasePrice: row.purchasePrice,
          });
          if (!form.isConnected) return;
          for (const updatedCell of cells || []) {
            if (updatedCell.typeId === model.purchasePriceTypeId) continue;
            let target = row.cells.find(c => c.typeId === updatedCell.typeId);
            if (!target) {
              target = { typeId: updatedCell.typeId, oldPrice: 0, price: updatedCell.price };
              row.cells.push(target);
            }
            if (target.manual) continue;
            target.price = updatedCell.price;
            const domRefs = rowCellsMap.get(updatedCell.typeId);
            if (domRefs) domRefs.sync();
          }
        } catch { /* keep previous values on transient error */ }
      }, 220);
      recalcTimers.set(row, t);
    };

    function paintPriceTable() {
      closeActivePriceCell(true);
      tabCountSpan.textContent = `Товары (${model.rows.length})`;
      summaryTotal.textContent = `Позиций: ${model.rows.length}`;
      const needle = rowFilterQuery.trim().toLocaleLowerCase("ru-RU");
      const visible = needle
        ? model.rows.filter(r =>
          (r.name && r.name.toLocaleLowerCase("ru-RU").includes(needle))
          || (r.article && r.article.toLocaleLowerCase("ru-RU").includes(needle)))
        : model.rows;

      const visiblePriceTypes = getOrderedPriceTypes(false);
      const table = node("table", undefined, "dg-table dg-table--editor dg-price-table");
      const thead = document.createElement("thead");
      const r1 = document.createElement("tr");
      const r2 = document.createElement("tr");

      const priceLeafCols = [];
      const addFixedTh = (key, label, cls, w, resizable = true) => {
        const th = node("th", label, cls);
        th.rowSpan = 2;
        if (w) th.style.width = `${w}px`;
        r1.append(th);
        priceLeafCols.push({ th, key, label, width: w, resizable });
      };
      addFixedTh("index", "№", "dg-ed-index dg-align-center", 40, false);
      addFixedTh("name", "Номенклатура", "dg-ed-name dg-price-col-name");
      addFixedTh("article", "Артикул", "dg-ed-article", 136);

      for (const pt of visiblePriceTypes) {
        const thGroup = node("th", pt.name, `dg-price-th-group${pt.isPurchase ? " is-purchase" : ""}`);
        thGroup.colSpan = 3;
        r1.append(thGroup);
        const thOld = node("th", "Старая", `dg-price-th-sub dg-price-th-old dg-align-right${pt.isPurchase ? " is-purchase" : ""}`);
        thOld.style.width = "76px";
        thOld.title = "Действующая (старая) цена";
        const thPct = node("th", "% изм.", `dg-price-th-sub dg-align-right${pt.isPurchase ? " is-purchase" : ""}`);
        thPct.style.width = "66px";
        const thNew = node("th", "Цена новая", `dg-price-th-sub dg-align-right${pt.isPurchase ? " is-purchase" : ""}`);
        thNew.style.width = "92px";
        r2.append(thOld, thPct, thNew);
        priceLeafCols.push(
          { th: thOld, key: `${pt.id}_old`, label: `${pt.name} — Старая`, width: 76 },
          { th: thPct, key: `${pt.id}_pct`, label: `${pt.name} — % изм.`, width: 66 },
          { th: thNew, key: `${pt.id}_new`, label: `${pt.name} — Цена новая`, width: 92 },
        );
      }
      thead.append(r1, r2);

      const body = document.createElement("tbody");
      priceRowMap = new Map();
      const frag = document.createDocumentFragment();

      visible.forEach((row, index) => {
        const tr = document.createElement("tr");
        tr.dataset.dgRow = "1";
        if (selectedPriceRows.has(row)) tr.classList.add("is-selected");
        priceRowMap.set(tr, row);
        tr.addEventListener("click", (e) => {
          if (e.target.closest(".dg-row-remove") || e.target.closest(".dg-ed-open-card")) return;
          if (e.ctrlKey || e.metaKey) {
            if (selectedPriceRows.has(row)) selectedPriceRows.delete(row);
            else selectedPriceRows.add(row);
            selectedPriceRowRef = row;
          } else {
            selectedPriceRows.clear();
            selectedPriceRows.add(row);
            selectedPriceRowRef = row;
          }
          syncPriceRowSelection();
        });
        tr.addEventListener("contextmenu", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!selectedPriceRows.has(row)) {
            selectedPriceRows.clear();
            selectedPriceRows.add(row);
            selectedPriceRowRef = row;
            syncPriceRowSelection();
          }
          const items = [];
          if (row.productId) {
            items.push({
              label: "Карточка товара",
              icon: ICONS.externalLink,
              run: () => {
                const btn = productCardButton({ id: row.productId, name: row.name, article: row.article || "" }, catalogueUrl({ id: row.productId }));
                btn.click();
              },
            });
          }
          if (model.editable) {
            if (items.length) items.push({ divider: true });
            items.push({
              label: "Удалить строку",
              icon: ICONS.trash,
              kbd: "Del",
              danger: true,
              run: () => {
                const toDelete = selectedPriceRows.size ? [...selectedPriceRows] : [row];
                for (const item of toDelete) {
                  const pos = model.rows.indexOf(item);
                  if (pos >= 0) model.rows.splice(pos, 1);
                }
                selectedPriceRows.clear();
                markDirty();
                paintPriceTable();
              },
            });
          }
          if (items.length) priceRowCtx.open(ev, items);
        });

        const cIdx = tr.insertCell();
        cIdx.className = "dg-ed-index dg-align-center";
        cIdx.textContent = String(index + 1);

        const cName = tr.insertCell();
        cName.className = "dg-ed-name";
        cName.title = row.name;
        const nameWrap = node("div", undefined, "dg-ed-name-wrap");
        const nameText = node("span", row.name, "dg-ed-name-text");
        if (row.isOrderItem) {
          nameText.append(node("span", "Под заказ", "dg-price-order-tag"));
        }
        const cardBtn = productCardButton(
          { id: row.productId, name: row.name, article: row.article || "" },
          catalogueUrl({ id: row.productId }),
        );
        cardBtn.className = "dg-ed-open-card";
        cardBtn.textContent = "";
        cardBtn.title = "Открыть карточку товара";
        cardBtn.setAttribute("aria-label", `Открыть карточку: ${row.name}`);
        cardBtn.append(svgIcon(["M6 3.5h6.5V10", "M12.5 3.5 5 11", "M11 12.5H3.5V5"], "dg-icon"));
        cardBtn.addEventListener("click", (e) => e.stopPropagation());
        nameWrap.append(nameText, cardBtn);
        cName.append(nameWrap);

        const cArt = tr.insertCell();
        cArt.className = "dg-ed-article";
        if (row.article) {
          const copyBtn = node("button", row.article, "dg-copy-article");
          copyBtn.type = "button";
          copyBtn.onclick = async () => {
            if (await copyText(row.article)) {
              copyBtn.classList.add("is-copied");
              setTimeout(() => copyBtn.classList.remove("is-copied"), 900);
            }
          };
          cArt.append(copyBtn);
        } else {
          cArt.append(node("span", "—", "dg-empty-cell"));
        }

        const rowCellsMap = new Map();
        for (const pt of visiblePriceTypes) {
          let cellData = row.cells.find(c => c.typeId === pt.id);
          if (!cellData) {
            cellData = { typeId: pt.id, oldPrice: 0, price: pt.isPurchase ? row.purchasePrice : 0 };
            row.cells.push(cellData);
          }

          const cOld = tr.insertCell();
          cOld.className = `dg-price-old dg-align-right${pt.isPurchase ? " is-purchase" : ""}`;
          cOld.textContent = cellData.oldPrice > 0 ? money.format(cellData.oldPrice) : "—";

          const cPct = tr.insertCell();
          const cVal = tr.insertCell();
          const canEditPct = model.editable && cellData.oldPrice > 0;
          const canEditVal = model.editable;
          if (pt.isPurchase) {
            cPct.dataset.dgPricePct = "purchase";
            cVal.dataset.dgPriceInput = "purchase";
          } else {
            cPct.dataset.dgPricePct = pt.id;
            cVal.dataset.dgPriceInput = pt.id;
          }

          const syncCellDisplay = () => {
            const p = pt.isPurchase ? Number(row.purchasePrice) : Number(cellData.price);
            const np = formatPctChange(cellData.oldPrice, p);
            if (activePriceCell?.td !== cPct) {
              cPct.className = `dg-price-pct dg-align-right${np.cls ? ` ${np.cls}` : ""}${pt.isPurchase ? " is-purchase" : ""}${canEditPct ? " dg-cell-editable" : ""}`;
              cPct.textContent = np.text;
            }
            if (activePriceCell?.td !== cVal) {
              cVal.className = `dg-ed-num dg-align-right dg-price-val${pt.isPurchase ? " is-purchase" : ""}${cellData.manual ? " is-manual" : ""}${canEditVal ? " dg-cell-editable" : ""}`;
              cVal.classList.toggle("dg-cell-required", pt.isPurchase && model.editable && !(p > 0));
              cVal.textContent = p > 0 ? money.format(p) : "";
            }
          };
          syncCellDisplay();
          rowCellsMap.set(pt.id, { oldTd: cOld, pctTd: cPct, valTd: cVal, sync: syncCellDisplay });

          // Double-click-to-edit "% изм." (available when oldPrice > 0 on BOTH purchase & retail price types)
          if (canEditPct) {
            cPct.title = "Двойной клик — задать % изменения цены";
            attachPcCellEditTrigger(cPct, () => {
              if (activePriceCell?.td === cPct) return;
              closeActivePriceCell(true);
              cPct.classList.add("dg-cell-editing");
              const prevPrice = pt.isPurchase ? row.purchasePrice : cellData.price;
              const prevManual = Boolean(cellData.manual);
              const curPct = cellData.oldPrice > 0 && prevPrice > 0
                ? Math.round(((prevPrice - cellData.oldPrice) / cellData.oldPrice) * 1000) / 10
                : 0;
              let done = false;
              const el = input("number", String(curPct), v => {
                const parsedPct = v === "" ? 0 : Number(v);
                if (!Number.isFinite(parsedPct)) return;
                const computed = Math.max(0.01, amount(cellData.oldPrice * (1 + parsedPct / 100)));
                if (pt.isPurchase) {
                  row.purchasePrice = computed;
                  cellData.price = computed;
                  markDirty();
                  cVal.textContent = money.format(computed);
                  triggerRowRecalc(row, rowCellsMap);
                } else {
                  cellData.price = computed;
                  cellData.manual = true;
                  markDirty();
                  cVal.classList.add("is-manual");
                  cVal.textContent = money.format(computed);
                }
              }, true);
              el.className = "dg-cell-input dg-cell-input--inline";
              el.setAttribute("aria-label", `% изменения (${pt.name})`);
              el.step = "0.1";
              const finish = (commit = true) => {
                if (done) return;
                done = true;
                if (activePriceCell?.td === cPct) activePriceCell = null;
                if (!commit) {
                  if (pt.isPurchase) {
                    row.purchasePrice = prevPrice;
                    cellData.price = prevPrice;
                    triggerRowRecalc(row, rowCellsMap);
                  } else {
                    cellData.price = prevPrice;
                    cellData.manual = prevManual;
                  }
                }
                cPct.classList.remove("dg-cell-editing");
                syncCellDisplay();
              };
              el.addEventListener("keydown", (ke) => {
                if (ke.key === "Enter") { ke.preventDefault(); finish(true); }
                else if (ke.key === "Escape") { ke.preventDefault(); ke.stopPropagation(); finish(false); }
              });
              el.addEventListener("blur", () => finish(true));
              activePriceCell = { td: cPct, finish };
              cPct.replaceChildren(el);
              el.focus();
              el.select();
            });
          }

          // Double-click-to-edit "Цена новая" (available on ALL price types!)
          if (canEditVal) {
            cVal.title = pt.isPurchase
              ? "Двойной клик — изменить закупочную цену (зависимые цены пересчитаются)"
              : `Двойной клик — изменить «${pt.name}» вручную`;
            attachPcCellEditTrigger(cVal, () => {
              if (activePriceCell?.td === cVal) return;
              closeActivePriceCell(true);
              cVal.classList.remove("dg-cell-required");
              cVal.classList.add("dg-cell-editing");
              const prevPrice = pt.isPurchase ? row.purchasePrice : cellData.price;
              const prevManual = Boolean(cellData.manual);
              let done = false;
              const el = input("number", prevPrice > 0 ? String(prevPrice) : "", v => {
                const parsed = v === "" ? 0 : Number(v);
                if (!Number.isFinite(parsed) || parsed < 0) return;
                const rounded = amount(parsed);
                if (pt.isPurchase) {
                  row.purchasePrice = rounded;
                  cellData.price = rounded;
                  markDirty();
                  const np = formatPctChange(cellData.oldPrice, rounded);
                  cPct.textContent = np.text;
                  cPct.className = `dg-price-pct dg-align-right${np.cls ? ` ${np.cls}` : ""} is-purchase${canEditPct ? " dg-cell-editable" : ""}`;
                  triggerRowRecalc(row, rowCellsMap);
                } else {
                  cellData.price = rounded;
                  cellData.manual = true;
                  markDirty();
                  const np = formatPctChange(cellData.oldPrice, rounded);
                  cPct.textContent = np.text;
                  cPct.className = `dg-price-pct dg-align-right${np.cls ? ` ${np.cls}` : ""}${canEditPct ? " dg-cell-editable" : ""}`;
                }
              }, true);
              el.className = "dg-cell-input dg-cell-input--inline";
              el.setAttribute("aria-label", `Цена новая (${pt.name})`);
              el.step = "0.01";
              el.min = "0.01";
              const finish = (commit = true) => {
                if (done) return;
                done = true;
                if (activePriceCell?.td === cVal) activePriceCell = null;
                if (!commit) {
                  if (pt.isPurchase) {
                    row.purchasePrice = prevPrice;
                    cellData.price = prevPrice;
                    triggerRowRecalc(row, rowCellsMap);
                  } else {
                    cellData.price = prevPrice;
                    cellData.manual = prevManual;
                  }
                }
                cVal.classList.remove("dg-cell-editing");
                syncCellDisplay();
              };
              el.addEventListener("keydown", (ke) => {
                if (ke.key === "Enter") { ke.preventDefault(); finish(true); }
                else if (ke.key === "Escape") { ke.preventDefault(); ke.stopPropagation(); finish(false); }
              });
              el.addEventListener("blur", () => finish(true));
              activePriceCell = { td: cVal, finish };
              cVal.replaceChildren(el);
              el.focus();
              el.select();
            });
          }
        }

        frag.append(tr);
      });
      body.append(frag);
      table.append(thead, body);
      attachManualTableColumnResizers(table, "price-setting-editor", priceLeafCols, {
        title: "Ширина столбцов: Установка цен",
      });
      if (!visible.length) {
        viewport.replaceChildren(table, node("div", "Нет товаров для установки цен.", "dg-empty-table"));
      } else {
        viewport.replaceChildren(table);
      }
    }

    fields.append(headerWrap, docSection, footer);
    const priceLockBannerHost = node("div", undefined, "dg-doc-lock-host");
    const renderPricePresenceBanner = () => {
      const others = lockSession?.getOthers?.() ?? [];
      const hasOthers = others.length > 0;
      applyDocumentLockState(form, hasOthers);
      priceLockBannerHost.replaceChildren();
      priceLockBannerHost.hidden = !hasOthers;
      if (!hasOthers) return;
      priceLockBannerHost.append(createDocumentLockBanner({
        others,
        documentLabel: "Установка цен",
        onRetry: async () => {
          await lockSession?.retry();
          renderPricePresenceBanner();
        },
      }));
    };
    lockSession?.setCallbacks?.({
      getEditing: () => tabDirty,
      onOthersChanged: () => renderPricePresenceBanner(),
    });
    renderPricePresenceBanner();
    form.append(commands, priceLockBannerHost, message, fields);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (form.inert || !model.editable || !event.submitter) return;
      closeActivePriceCell(true);
      const action = event.submitter.textContent;
      if (!model.rows.length) {
        message.textContent = "Нет товаров для установки цен.";
        message.dataset.tone = "error";
        return;
      }
      if (model.rows.some(r => !(Number(r.purchasePrice) > 0))) {
        message.textContent = "Укажите закупочную цену больше нуля для всех товаров.";
        message.dataset.tone = "error";
        return;
      }
      form.inert = true;
      const isPostPrice = action !== "Записать";
      message.textContent = isPostPrice ? "Проведение установки цен в 1С…" : "Сохранение установки цен в 1С…";
      message.dataset.tone = "loading";
      const postingOverlay = showDocPostingOverlay(form, {
        title: isPostPrice ? "Проведение установки цен" : "Запись установки цен",
        subtitle: isPostPrice ? "Синхронизация и проведение в 1С…" : "Сохранение документа в 1С…",
      });
      try {
        const result = await api(true, {
          operation: "priceSave",
          priceDocId: model.priceDocId || "",
          version: model.version || "",
          baseReceiptId: model.baseReceiptId || "",
          date: model.date || localDate(),
          comment: model.comment || "",
          post: isPostPrice,
          rows: model.rows.map(r => {
            const manualCells = (r.cells || [])
              .filter(c => c.manual && c.typeId !== model.purchasePriceTypeId && Number(c.price) > 0)
              .map(c => ({ typeId: c.typeId, price: Number(c.price) }));
            return {
              productId: r.productId,
              purchasePrice: Number(r.purchasePrice),
              ...(manualCells.length ? { cells: manualCells } : {}),
            };
          }),
        });
        if (result.documentId && pendingUploadFiles.length > 0) {
          const uploadMsg = `Прикрепление файлов (${pendingUploadFiles.length}) в 1С…`;
          message.textContent = uploadMsg;
          postingOverlay?.update({ subtitle: uploadMsg });
          const queued = [...pendingUploadFiles];
          pendingUploadFiles = [];
          for (const pf of queued) {
            const upRes = await fetch(`/api/purchasing/receipts/${encodeURIComponent(result.documentId)}/files`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ fileName: pf.fileName, dataBase64: pf.dataBase64 }),
              signal: AbortSignal.timeout(90_000),
            });
            if (!upRes.ok) {
              const errData = await upRes.json().catch(() => null);
              throw new Error(errData?.message || `Накладная сохранена, но не удалось прикрепить файл «${pf.fileName}».`);
            }
          }
        }
        stale = true;
        tabDirty = false;
        // Notify open parent receipt tab & loaded list row immediately so "Нет цен" disappears!
        if (model.baseReceiptId) {
          if (openTabs.has(model.baseReceiptId)) {
            openTabs.get(model.baseReceiptId).onPriceDocSaved?.({
              priceDocId: result.priceDocId,
              number: result.priceDoc?.number,
              posted: result.priceDoc?.posted,
            });
          }
          if (result.priceDoc?.posted) {
            const listItem = loadedItems.find(x => x.id === model.baseReceiptId);
            if (listItem) {
              listItem.pricesSet = true;
              const listRow = rowById.get(model.baseReceiptId);
              listRow?.querySelector(".dg-price-warn-badge")?.remove();
              if (activePreviewId === model.baseReceiptId) renderInspector(listItem);
            }
          }
        }
        postingOverlay?.close();
        if (action === "Провести и закрыть") {
          await closeTab(targetKey, true);
          status.textContent = `Установка цен № ${result.priceDoc?.number || ""} проведена в 1С.`.trim();
          status.dataset.tone = "success";
        } else {
          lockHandedOff = true;
          openPriceSettingTab(result, result.priceDoc?.posted ? "Установка цен проведена в 1С" : "Установка цен записана в 1С", targetKey, lockSession);
        }
      } catch (error) {
        postingOverlay?.close();
        form.inert = false;
        message.textContent = error.message;
        message.dataset.tone = "error";
      }
    };

    const mountedAt = Date.now();
    let reloading = false;
    const tabEntry = {
      key: targetKey,
      form,
      isDirty: () => tabDirty,
      reloadFromServer: () => {
        if (!model.priceDocId || tabDirty || reloading || form.inert || Date.now() - mountedAt < 350) return;
        reloading = true;
        void api(true, { operation: "pricePrepare", priceDocId: model.priceDocId, mode: "all" })
          .then((fresh) => {
            if (!openTabs.has(targetKey) || tabDirty || form.inert || !fresh?.priceDoc) return;
            lockHandedOff = true;
            openPriceSettingTab(fresh, "", targetKey, lockSession);
          })
          .catch(() => {})
          .finally(() => { reloading = false; });
      },
      getMeta() {
        const shortNum = model.number ? `Установка цен № ${model.number}` : "Установка цен (новая)";
        const fullTitle = model.priceDocId ? `Установка цен № ${model.number}` : "Установка цен (создание)";
        return {
          key: targetKey,
          title: shortNum,
          fullTitle,
          subtitle: model.baseReceiptTitle || formatShortDate(model.date),
          isDirty: tabDirty,
        };
      },
      activate: () => { document.addEventListener("keydown", onPriceDocKeyDown, true); },
      deactivate: () => { document.removeEventListener("keydown", onPriceDocKeyDown, true); closeActivePriceCell(true); },
      destroy: () => {
        document.removeEventListener("keydown", onPriceDocKeyDown, true);
        closeActivePriceCell(true);
        if (!lockHandedOff) lockSession?.release();
      },
    };
    openTabs.set(targetKey, tabEntry);
    paintPriceTable();
    activateTab(targetKey, { refresh: false });
  }

  window.addEventListener("beforeunload", event => { if (hasAnyDirtyTab()) { event.preventDefault(); event.returnValue = ""; } });
  return {
    setActive(name, options = {}) {
      if (name !== "receipts" || options?.skipSectionRefresh) return;
      if (activeTabKey && openTabs.has(activeTabKey)) {
        openTabs.get(activeTabKey).reloadFromServer?.();
      } else {
        triggerReceiptsListRefresh();
      }
    },
    openReceiptById(receiptId) { if (receiptId) void load(receiptId); },
  };
}
