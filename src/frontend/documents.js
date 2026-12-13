import { createHidBarcodeScanner } from "./hid-barcode-scanner.js?v=hid-scan-3";
import { openBarcodeScanner, cancelBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-2";
import { catalogueUrl, productCardButton } from "./product-card.js?v=dw-2";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";

const money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const pctFmt = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" });
const SHARED_CLIPBOARD_KEY = "aggregator_order_clipboard_v1";
function readSharedClipboard() {
  try {
    const raw = window.localStorage?.getItem(SHARED_CLIPBOARD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return null;
    if (parsed.itemType !== "goods" && parsed.itemType !== "work") return null;
    if (!Array.isArray(parsed.items) || parsed.items.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}
function writeSharedClipboard(payload) {
  try {
    window.localStorage?.setItem(SHARED_CLIPBOARD_KEY, JSON.stringify(payload));
    window.dispatchEvent(new CustomEvent("aggregator-clipboard-changed"));
  } catch { /* ignore */ }
}
const localDate = () => {
  const now = new Date();
  return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
};
const localDay = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const monthStartDay = () => {
  const d = new Date();
  d.setDate(1);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const formatShortDate = (iso) => {
  if (!iso || typeof iso !== "string") return "—";
  const parts = iso.slice(0, 10).split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : iso;
};
const formatLedgerDate = (iso, todayIso = localDay(0)) => {
  if (!iso || typeof iso !== "string") return "—";
  if (iso.slice(0, 10) === todayIso && iso.length >= 16) {
    return iso.slice(11, 16);
  }
  return formatShortDate(iso);
};
const node = (tag, text, className) => {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
};
function svgIcon(paths, className = "dg-icon", viewBox = "0 0 16 16") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}
const BOX_ICON_PATHS = [
  "M8 1.8 13.6 4.8v6.4L8 14.2 2.4 11.2V4.8L8 1.8Z",
  "M8 14.2V7.8",
  "M13.6 4.8 8 7.8 2.4 4.8",
  "M5.2 3.3 10.8 6.3",
];
const DOC_ICON_PATHS = [
  "M3.5 2h6.5l3 3v9a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z",
  "M9.5 2v3.5H13",
];
const WRENCH_ICON_PATHS = [
  "M13.8 4.2a3.8 3.8 0 0 1-4.8 4.8l-4.6 4.6a1.3 1.3 0 0 1-1.9-1.9l4.6-4.6a3.8 3.8 0 0 1 4.8-4.8L9.6 4.5l1.9 1.9 2.3-2.2Z",
];

function postedStatusIcon(posted, deletionMark = false) {
  const cls = deletionMark
    ? "dg-status-icon is-deleted"
    : posted ? "dg-status-icon is-posted" : "dg-status-icon is-draft";
  const title = deletionMark
    ? "Помечен на удаление"
    : posted ? "Документ проведён" : "Документ не проведён";
  const wrap = node("span", undefined, cls);
  wrap.title = title;
  wrap.setAttribute("aria-label", title);
  if (deletionMark) {
    wrap.append(svgIcon([
      ...DOC_ICON_PATHS,
      "M5.8 8.2l4.4 4.4",
      "M10.2 8.2l-4.4 4.4",
    ], "dg-status-svg"));
  } else if (posted) {
    wrap.append(svgIcon([
      ...DOC_ICON_PATHS,
      "M5.5 9.6l1.7 1.7 3.6-3.8",
    ], "dg-status-svg"));
  } else {
    wrap.append(svgIcon(DOC_ICON_PATHS, "dg-status-svg"));
  }
  return wrap;
}
function button(label, action, primary = false) {
  const el = node("button", label, primary ? "btn btn-primary" : "btn btn-light");
  el.type = "button";
  el.onclick = action;
  return el;
}
function field(label, control) {
  const wrap = node("label", undefined, "doc-field");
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
async function copyText(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      return true;
    } catch { return false; }
  }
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

function dgConfirmDialog({ title = "Подтверждение", text, confirmLabel = "Подтвердить", cancelLabel = "Отмена", danger = false, alertOnly = false }) {
  return new Promise((resolve) => {
    const dialog = node("dialog", undefined, "dg-confirm-dialog");
    const head = node("header", undefined, "dg-confirm-dialog__head");
    const closeBtn = node("button", "×", "dg-confirm-dialog__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    head.append(node("h3", title, "dg-confirm-dialog__title"), closeBtn);

    const body = node("div", text, "dg-confirm-dialog__body");
    const actions = node("footer", undefined, "dg-confirm-dialog__actions");

    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(answer);
    };

    if (!alertOnly) {
      const cancelBtn = node("button", cancelLabel, "dg-btn dg-btn--outline");
      cancelBtn.type = "button";
      cancelBtn.onclick = () => finish(false);
      actions.append(cancelBtn);
    }
    const okBtn = node("button", confirmLabel, danger ? "dg-btn dg-btn--danger" : "dg-btn dg-btn--primary");
    okBtn.type = "button";
    okBtn.onclick = () => finish(true);
    actions.append(okBtn);

    closeBtn.onclick = () => finish(false);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) finish(false);
    });
    dialog.append(head, body, actions);
    document.body.append(dialog);
    dialog.showModal();
    if (!alertOnly) actions.querySelector(".dg-btn--outline")?.focus();
    else okBtn.focus();
  });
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
          const result = await api(false, { operation: "setState", ...scope, stateId: select.value, version });
          dialog.close();
          onSuccess(result);
          document.dispatchEvent(new Event("orders-updated"));
        } catch (error) { message.textContent = error.message; body.inert = false; }
      };
    } catch (error) { message.textContent = error.message; }
  });
}

// Справочник читается при обращении к полю. Текст сам по себе не является ссылкой 1С.
function picker({ purchasing, model, key, required = false, onSelect, placeholder, barcode = false, onPicked }) {
  const wrap = node("div", undefined, "doc-picker");
  const list = node("div", undefined, "doc-choices");
  const name = key.slice(0, -2);
  let timer, pending;
  const syncRequired = () => {
    if (required && !onSelect) wrap.classList.toggle("dg-required-empty", !model[key]);
  };
  wrap._syncRequired = syncRequired;
  function choose(item) {
    clearTimeout(timer);
    pending?.abort();
    list.hidden = true;
    el.value = onSelect ? "" : item.name;
    el.setCustomValidity("");
    if (onSelect) { onSelect(item); return; }
    model[key] = item.id;
    model[name] = item.name;
    syncRequired();
    onPicked?.(item, el);
    wrap.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const search = async (scan = false) => {
    clearTimeout(timer);
    pending?.abort();
    if (!wrap.isConnected) return;
    list.hidden = false;
    if (key === "contractId" && !model.partyId) {
      list.textContent = purchasing ? "Сначала выберите поставщика" : "Сначала выберите покупателя";
      return;
    }
    const controller = new AbortController();
    pending = controller;
    list.textContent = "Поиск…";
    try {
      const { items } = await api(purchasing, { operation: "lookup", field: key, partyId: model.partyId || "",
        query: model[key] ? "" : el.value.trim(), date: model.date || localDate(), barcode: scan }, controller.signal);
      if (controller.signal.aborted || !wrap.isConnected) return;
      if (scan && items.length === 1) { choose(items[0]); return; }
      const ordered = key === "productId"
        ? [...items].sort((a, b) => {
          const aIn = typeof a?.stock === "number" && a.stock > 0 ? 0 : 1;
          const bIn = typeof b?.stock === "number" && b.stock > 0 ? 0 : 1;
          return aIn - bIn;
        })
        : items;
      list.replaceChildren(...ordered.map(item => {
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
        return button([item.name, item.article].filter(Boolean).join(" · "), () => choose(item));
      }));
      if (!items.length) list.textContent = "Ничего не найдено";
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
    if (event.key === "Escape" && !list.hidden) { event.preventDefault(); list.hidden = true; }
    if (event.key === "Enter" || (barcode && event.key === "Tab" && el.value.trim())) {
      event.preventDefault();
      if (barcode && el.value.trim()) void search(true);
      else list.querySelector("button")?.click();
    }
  };
  list.hidden = true;
  list.onmousedown = e => e.preventDefault();
  wrap.onfocusout = event => {
    if (!wrap.contains(event.relatedTarget)) { clearTimeout(timer); pending?.abort(); list.hidden = true; }
  };
  wrap.append(el, list);
  syncRequired();
  return wrap;
}

function headerFields(purchasing, model) {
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
      model.incomingNumber ? `Вх. № ${model.incomingNumber}` : "",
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

    // Collapsible secondary fields (Склад, Организация, Вх. номер, Дата вх. документа) — auto-filled & hidden by default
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
    const incNumInput = input("text", model.incomingNumber, v => { model.incomingNumber = v; updateExtraSummary(); });
    extraFields.append(field("Входящий номер", incNumInput));
    extraFields.append(field("Дата входящего документа", input("date", model.incomingDate, v => model.incomingDate = v)));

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

  grid.append(field("Дата", date));
  add("partyId", "Покупатель");
  add("contractId", "Договор");
  add("organizationId", "Организация");
  add("warehouseId", "Склад");
  add("responsibleId", "Ответственный");
  if (model.workOrder) {
    add("kindId", "Вид заказ-наряда", false);
    links.kindId.placeholder = "Основной";
    grid.append(field("Механик контрагента", input("text", "", v => model.mechanic = v)),
      field("Телефон механика", input("tel", "", v => model.phone = v)));
  }
  let party = model.partyId;
  grid.addEventListener("change", () => {
    if (party === model.partyId) return;
    party = model.partyId;
    for (const id of ["contractId", "supplierOrderId"]) {
      if (!links[id]) continue;
      model[id] = model[id.slice(0, -2)] = links[id].value = "";
      links[id].setCustomValidity("");
    }
  });
  return grid;
}

export function createOrder(workOrder, onCreated) {
  const model = { date: localDate(), workOrder, mechanic: "", phone: "", kindId: "" };
  const { dialog, body, message } = popup(workOrder ? "Новый заказ-наряд" : "Новый заказ покупателя");
  const submit = button("Записать и открыть", null, true);
  submit.type = "submit";
  body.append(headerFields(false, model), node("small", "После записи в 1С можно добавить позиции и провести заказ."), submit);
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

// --- Per-user column width persistence for Data Grid tables ---
const DG_WIDTHS_PREFIX = "autoservice.dgWidths.v1";
const DG_MIN_WIDTH = 44;
const DG_MAX_WIDTH = 720;

function dgStorageKey(tableId) {
  const userId = window.aggregatorAuthState?.user?.id || "default";
  return `${DG_WIDTHS_PREFIX}.${tableId}.${userId}`;
}
function loadDgWidths(tableId) {
  try {
    const parsed = JSON.parse(localStorage.getItem(dgStorageKey(tableId)) || "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Math.round(Number(v));
      if (Number.isFinite(n) && n >= DG_MIN_WIDTH && n <= DG_MAX_WIDTH) out[k] = n;
    }
    return out;
  } catch { return {}; }
}
function saveDgWidths(tableId, map) {
  try {
    if (!Object.keys(map).length) localStorage.removeItem(dgStorageKey(tableId));
    else localStorage.setItem(dgStorageKey(tableId), JSON.stringify(map));
  } catch { /* ignore */ }
}

function createDataGridTable(tableId, columns, extraClass = "") {
  const tableEl = node("table", undefined, extraClass ? `dg-table ${extraClass}` : "dg-table");
  const saved = loadDgWidths(tableId);
  const colgroup = document.createElement("colgroup");
  const colMap = new Map();
  for (const col of columns) {
    const colEl = document.createElement("col");
    colEl.dataset.dgCol = col.key;
    const w = saved[col.key] ?? col.width;
    if (w) colEl.style.width = `${w}px`;
    if (col.optional) colEl.dataset.dgOptional = "1";
    colgroup.append(colEl);
    colMap.set(col.key, colEl);
  }
  tableEl.append(colgroup);

  const syncOptionalCols = (show) => {
    tableEl.classList.toggle("dg-show-optional", show);
    const curSaved = loadDgWidths(tableId);
    for (const col of columns) {
      if (!col.optional) continue;
      const colEl = colMap.get(col.key);
      if (!colEl) continue;
      if (show) {
        if (!colEl.isConnected) {
          const nextSibling = columns.slice(columns.indexOf(col) + 1).map(c => colMap.get(c.key)).find(el => el?.isConnected);
          if (nextSibling) colgroup.insertBefore(colEl, nextSibling);
          else colgroup.append(colEl);
        }
        const w = curSaved[col.key] ?? col.width;
        colEl.style.width = w ? `${w}px` : "";
      } else {
        colEl.remove();
      }
    }
  };

  const thead = tableEl.createTHead();
  const hr = thead.insertRow();
  columns.forEach((col) => {
    const th = node("th", undefined, col.className || "");
    th.scope = "col";
    th.dataset.dgCol = col.key;
    if (col.optional) th.dataset.dgOptional = "1";
    if (col.align === "right") th.classList.add("dg-align-right");
    else if (col.align === "center") th.classList.add("dg-align-center");

    if (col.iconHeader === "box") {
      th.title = col.label;
      th.setAttribute("aria-label", col.label);
      th.append(svgIcon(BOX_ICON_PATHS, "dg-head-icon"));
    } else if (col.iconHeader) {
      th.title = col.label;
      th.setAttribute("aria-label", col.label);
      th.append(svgIcon(DOC_ICON_PATHS, "dg-head-icon"));
    } else {
      th.append(node("span", col.label, "dg-th-label"));
    }

    if (col.resizable !== false) {
      th.classList.add("dg-th-resizable");
      const handle = node("span", undefined, "dg-col-resizer");
      handle.setAttribute("aria-hidden", "true");
      handle.title = "Потяните, чтобы изменить ширину. Двойной клик — сбросить.";
      handle.addEventListener("dblclick", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const cur = loadDgWidths(tableId);
        delete cur[col.key];
        saveDgWidths(tableId, cur);
        const c = colMap.get(col.key);
        if (c) c.style.width = col.width ? `${col.width}px` : "";
      });
      handle.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startW = Math.max(DG_MIN_WIDTH, Math.round(th.getBoundingClientRect().width));
        let curW = startW;
        handle.classList.add("is-active");
        tableEl.classList.add("is-resizing");
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        const onMove = (me) => {
          curW = Math.min(DG_MAX_WIDTH, Math.max(DG_MIN_WIDTH, Math.round(startW + (me.clientX - startX))));
          const c = colMap.get(col.key);
          if (c) c.style.width = `${curW}px`;
        };
        const finish = () => {
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", finish);
          handle.removeEventListener("pointercancel", finish);
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", finish);
          handle.classList.remove("is-active");
          tableEl.classList.remove("is-resizing");
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          try { handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
          const stored = loadDgWidths(tableId);
          stored[col.key] = curW;
          saveDgWidths(tableId, stored);
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", finish);
        handle.addEventListener("pointercancel", finish);
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", finish);
      });
      th.append(handle);
    }
    hr.append(th);
  });

  const tbody = tableEl.createTBody();
  return { tableEl, tbody, syncOptionalCols };
}

const amount = value => Math.round(value * 100) / 100;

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
  const showList = () => {
    if (activeTabKey && openTabs.has(activeTabKey)) {
      openTabs.get(activeTabKey).deactivate();
    }
    activeTabKey = null;
    if (section.firstElementChild !== journal) {
      section.replaceChildren(journal);
    }
    notifyTabsChanged();
    if (stale || !loaded) load();
  };
  const activateTab = (key) => {
    if (!key) {
      showList();
      return;
    }
    const tab = openTabs.get(key);
    if (!tab) return;
    if (activeTabKey && activeTabKey !== key && openTabs.has(activeTabKey)) {
      openTabs.get(activeTabKey).deactivate();
    }
    closeContextMenu();
    closeGoodsPopover();
    activeTabKey = key;
    section.replaceChildren(tab.form);
    tab.activate();
    notifyTabsChanged();
  };
  const closeTab = async (key, force = false) => {
    const tab = openTabs.get(key);
    if (!tab) return true;
    if (!force && tab.isDirty()) {
      if (activeTabKey !== key) activateTab(key);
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
    if (activeTabKey === key) {
      activeTabKey = null;
      section.replaceChildren(journal);
      if (stale || !loaded) load();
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
      return { tabs, activeKey: activeTabKey };
    },
    activate(key) {
      activateTab(key);
    },
    close(key) {
      return closeTab(key, false);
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

  const refreshBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  refreshBtn.type = "button";
  refreshBtn.title = "Обновить список из 1С";
  refreshBtn.append(svgIcon(["M13.5 8a5.5 5.5 0 1 1-1.35-3.6", "M13.5 2.5v2.8h-2.8"], "dg-btn__icon"), node("span", "Обновить"));
  refreshBtn.onclick = () => { goodsCache.clear(); load(); };

  let showExtraCols = false;
  try { showExtraCols = localStorage.getItem("autoservice.receipts.extraCols.v1") === "1"; } catch { /* ignore */ }
  const colsToggleBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  colsToggleBtn.type = "button";
  colsToggleBtn.setAttribute("aria-pressed", String(showExtraCols));
  colsToggleBtn.title = "Показать или скрыть колонки «Склад» и «Организация» в таблице";
  colsToggleBtn.append(svgIcon(["M2.5 3h11v10h-11Z", "M6.5 3v10", "M10 3v10"], "dg-btn__icon"), node("span", "Склад и орг."));

  let railCollapsed = false;
  try { railCollapsed = localStorage.getItem("autoservice.receipts.railCollapsed.v1") === "1"; } catch { /* ignore */ }
  const railToggleBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  railToggleBtn.type = "button";
  railToggleBtn.setAttribute("aria-pressed", String(!railCollapsed));
  railToggleBtn.title = "Показать или скрыть панель фильтров и сведений";
  const railBadge = node("span", "", "dg-filter-badge");
  railBadge.hidden = true;
  railToggleBtn.append(svgIcon(["M2.5 3.5h11L9.5 8.2v4.3l-3 1.2V8.2Z"], "dg-btn__icon"), node("span", "Фильтры"), railBadge);

  toolLeft.append(titleEl, createBtn, refreshBtn, colsToggleBtn, railToggleBtn);

  // Search box with icon & clear button
  const searchWrap = node("div", undefined, "dg-search");
  const searchIcon = svgIcon(["M7.2 12.2a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z", "M13.8 13.8l-3-3"], "dg-search__icon");
  const search = input("search", "", value => {
    query.query = value;
    searchClear.hidden = !value;
    syncFilterState();
    schedule();
  });
  search.className = "dg-search__input";
  search.placeholder = "Номер, № вх. документа или поставщик…";
  search.setAttribute("aria-label", "Поиск по приходным накладным");
  const searchClear = node("button", "×", "dg-search__clear");
  searchClear.type = "button";
  searchClear.hidden = true;
  searchClear.setAttribute("aria-label", "Очистить поиск");
  searchClear.onclick = () => {
    search.value = "";
    query.query = "";
    searchClear.hidden = true;
    syncFilterState();
    load();
    search.focus();
  };
  searchWrap.append(searchIcon, search, searchClear);
  toolRight.append(searchWrap);
  toolbar.append(toolLeft, toolRight);

  // --- 2. Main Ledger Table (Warehouse Box + Status + 1C Columns) ---
  const columns = [
    { key: "items", label: "Быстрый просмотр товаров", width: 34, align: "center", iconHeader: "box", resizable: false, className: "dg-col-box" },
    { key: "status", label: "Проведение", width: 34, align: "center", iconHeader: "doc", resizable: false, className: "dg-col-status" },
    { key: "date", label: "Дата", width: 104, className: "dg-col-date" },
    { key: "incomingNumber", label: "№ вх. документа", width: 168, className: "dg-col-incoming" },
    { key: "number", label: "Номер", width: 134, className: "dg-col-number" },
    { key: "party", label: "Поставщик / Покупатель", className: "dg-col-party" },
    { key: "warehouse", label: "Склад", width: 185, optional: true, className: "dg-col-warehouse" },
    { key: "organization", label: "Организация", width: 140, optional: true, className: "dg-col-org" },
    { key: "total", label: "Сумма", width: 128, align: "right", className: "dg-col-total" },
  ];
  const { tableEl: list, tbody, syncOptionalCols } = createDataGridTable("receipts", columns);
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
  const navCluster = node("div", undefined, "dg-nav-cluster");
  navCluster.setAttribute("role", "group");
  navCluster.setAttribute("aria-label", "Навигация по списку");
  const makeNavBtn = (title, paths, onClick) => {
    const b = node("button", undefined, "dg-nav-btn");
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    b.disabled = true;
    b.append(svgIcon(paths));
    b.onclick = onClick;
    return b;
  };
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
  const navTopBtn = makeNavBtn("В начало списка", ["M3.5 4h9", "M8 6.5 4.2 11.5h7.6Z"], () => {
    if (inTailMode) {
      void load(false, "", { selectEdge: "start" });
      return;
    }
    selectAndScrollRow(0, "start");
  });
  const navUpBtn = makeNavBtn("Строка вверх", ["M8 5 4.2 10.5h7.6Z"], () => stepNav(-1));
  const navDownBtn = makeNavBtn("Строка вниз", ["M8 11 4.2 5.5h7.6Z"], () => stepNav(1));
  const navEndBtn = makeNavBtn("В конец списка", ["M3.5 12h9", "M8 9.5 4.2 4.5h7.6Z"], () => {
    if (hasMore) {
      void load(false, "", { tail: true, selectEdge: "end" });
      return;
    }
    selectAndScrollRow(loadedItems.length - 1, "end");
  });
  navCluster.append(navTopBtn, navUpBtn, navDownBtn, navEndBtn);

  const sumLabel = node("span", "Итого по списку:", "dg-footer__sum-label");
  const sumValue = node("strong", "0,00 ₽", "dg-footer__sum-value");
  footerRight.append(navCluster, sumLabel, sumValue);
  listFooter.append(footerLeft, footerRight);

  const tablePane = node("div", undefined, "dg-table-pane");
  tablePane.append(status, scroll, listFooter);

  // --- 4. Right Filter & Inspector Rail (1C-Style Sidebar) ---
  const rail = node("aside", undefined, "dg-rail");
  rail.hidden = railCollapsed;
  railToggleBtn.classList.toggle("is-active", !railCollapsed);
  railToggleBtn.onclick = () => {
    railCollapsed = !railCollapsed;
    rail.hidden = railCollapsed;
    railToggleBtn.setAttribute("aria-pressed", String(!railCollapsed));
    railToggleBtn.classList.toggle("is-active", !railCollapsed);
    try { localStorage.setItem("autoservice.receipts.railCollapsed.v1", railCollapsed ? "1" : "0"); } catch { /* ignore */ }
  };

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
  grid.append(tablePane, rail);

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
    if (selectedIds.size > 0) {
      selChip.hidden = false;
      selCountText.textContent = `Выделено: ${selectedIds.size}`;
    } else {
      selChip.hidden = true;
    }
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
        label: "Создать на основании → Установка цен",
        icon: ["M2.5 8.5 8.5 2.5h5v5l-6 6Z", "M10.5 5.5h.01"],
        onClick: () => { void startPriceSettingFromReceipt(item.id); },
      });
      addItem({
        label: "Связанные документы",
        icon: ["M3 3h4v3H3Z", "M9 6.5h4v3H9Z", "M9 11h4v3H9Z", "M5 6v6.5h4", "M5 8h4"],
        onClick: () => { void openRelatedDocsDialog(item.id, `Приходная накладная № ${item.number || ""}`); },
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
    railBadge.textContent = String(activeCount);
    railBadge.hidden = activeCount === 0;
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
    const empty = loadedItems.length === 0;
    navTopBtn.disabled = empty;
    navUpBtn.disabled = empty;
    navDownBtn.disabled = empty;
    navEndBtn.disabled = empty;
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
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      if (selectedIds.has(item.id)) selectedIds.delete(item.id);
      else selectedIds.add(item.id);
      lastSelectedId = item.id;
      syncSelectionUI();
      scheduleRowInspect(item, true);
      return;
    }
    if (event.shiftKey && lastSelectedId) {
      event.preventDefault();
      const a = loadedItems.findIndex(x => x.id === lastSelectedId);
      const b = loadedItems.findIndex(x => x.id === item.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        selectedIds.clear();
        for (let i = lo; i <= hi; i += 1) selectedIds.add(loadedItems[i].id);
        syncSelectionUI();
        scheduleRowInspect(item, true);
        return;
      }
    }
    selectedIds.clear();
    selectedIds.add(item.id);
    lastSelectedId = item.id;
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
  tbody.addEventListener("keydown", (event) => {
    const tr = event.target.closest("tr[data-receipt-id]");
    if (!tr) return;
    const item = itemByRow.get(tr);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      tr.nextElementSibling?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      tr.previousElementSibling?.focus();
    } else if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      if (item) load(false, item.id);
    } else if (event.key === "Delete" && item) {
      event.preventDefault();
      const ids = selectedIds.has(item.id) ? [...selectedIds] : [item.id];
      void runBatchAction("toggleDeletionMark", ids);
    }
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
    if (append) {
      loadingMore = true;
      scrollLoader.hidden = false;
    } else {
      status.textContent = documentId ? "Открываем накладную из 1С…" : (jumpTail ? "Переход в конец списка…" : "Загрузка из 1С…");
      status.dataset.tone = "loading";
    }
    refreshBtn.disabled = true;
    try {
      const payload = documentId
        ? { operation: "get", documentId }
        : { operation: "list", ...query, offset: append ? offset : 0, ...(jumpTail ? { tail: true } : {}) };
      const result = await api(true, payload, controller.signal);
      if (controller.signal.aborted) return;
      if (!append) {
        status.textContent = "";
        delete status.dataset.tone;
      }
      if (documentId) {
        if (Array.isArray(result?.document?.rows)) goodsCache.set(documentId, result.document.rows);
        edit(result);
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
      const frag = document.createDocumentFragment();
      const todayIso = localDay(0);
      for (const item of result.items) {
        loadedItems.push(item);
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
        frag.append(row);
      }
      tbody.append(frag);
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
      if (pending === controller) {
        pending = null;
        loadingMore = false;
        scrollLoader.hidden = true;
        refreshBtn.disabled = false;
      }
    }
  }

  // --- 7. Receipt Document Editor (1C Header + Work-Order-Style Goods Table + Multi-Tab + HID Scanner) ---
  function edit(saved = {}, success = "", replaceTabKey = null) {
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
      activateTab(saved.documentId);
      return;
    }

    let tabDirty = false;
    let tabScanner = null;
    const selectedRows = new Set();
    let selectedRowRef = null;
    let rowCtxActiveRow = null;
    const rowCtxMenu = node("div", undefined, "dg-ctx-menu");
    rowCtxMenu.setAttribute("role", "menu");
    rowCtxMenu.hidden = true;
    const closeRowCtxMenu = () => {
      if (rowCtxMenu.hidden) return;
      rowCtxMenu.hidden = true;
      rowCtxActiveRow = null;
      rowCtxMenu.replaceChildren();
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
      incomingDate: "",
      upd: false,
      vat: false,
      vatIncluded: true,
      vatRates: receiptDefaults?.vatRates || [],
      comment: "",
      rows: [],
      editable: true,
      operationName: "Поступление от поставщика",
    };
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

    const docHeading = node("h3", saved.documentId ? `Приходная накладная № ${model.number}` : "Новая приходная накладная", "dg-doc-title");
    const statusPill = node(
      "span",
      saved.documentId ? (model.posted ? "Проведена" : "Не проведена") : "Новый документ",
      saved.documentId ? (model.posted ? "dg-pill dg-pill--posted" : "dg-pill dg-pill--draft") : "dg-pill dg-pill--new",
    );
    cmdLeft.append(backBtn, docHeading, statusPill);
    if (!model.editable) {
      cmdLeft.append(node("span", "Только просмотр", "dg-pill dg-pill--readonly"));
    }

    // "Создать на основании ▾" dropdown + "Связанные документы" tree button (matching 1C toolbar)
    let baseMenuEl = null;
    const closeBaseMenu = () => { if (baseMenuEl) baseMenuEl.hidden = true; };
    const priceStatusChip = node("button", "", "dg-price-status-chip");
    priceStatusChip.type = "button";
    priceStatusChip.hidden = true;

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
        baseMenuEl.hidden = !baseMenuEl.hidden;
      };
      baseWrap.append(baseBtn, baseMenuEl);

      const relatedBtn = node("button", undefined, "dg-btn dg-btn--outline dg-related-btn");
      relatedBtn.type = "button";
      relatedBtn.title = "Связанные документы";
      relatedBtn.setAttribute("aria-label", "Связанные документы");
      relatedBtn.append(svgIcon(["M3 3h4v3H3Z", "M9 6.5h4v3H9Z", "M9 11h4v3H9Z", "M5 6v6.5h4", "M5 8h4"], "dg-btn__icon"));
      relatedBtn.onclick = () => {
        closeBaseMenu();
        void openRelatedDocsDialog(saved.documentId, `Приходная накладная № ${model.number}`);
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

    // 1C-style VAT mode toggle link ("без НДС" / "НДС в сумме" / "НДС сверху") on the right of extraBar
    let vatMenuEl = null;
    const closeVatMenu = () => { if (vatMenuEl) vatMenuEl.hidden = true; };
    const vatWrap = node("div", undefined, "dg-dropdown dg-vat-dropdown");
    const vatLinkBtn = node("button", "", "dg-vat-toggle-link");
    vatLinkBtn.type = "button";
    const syncVatLinkLabel = () => {
      vatLinkBtn.textContent = !model.vat ? "без НДС" : (model.vatIncluded ? "НДС в сумме" : "НДС сверху");
      vatLinkBtn.disabled = !model.editable;
    };
    syncVatLinkLabel();
    vatMenuEl = node("div", undefined, "dg-dropdown__menu dg-vat-menu");
    vatMenuEl.setAttribute("role", "menu");
    vatMenuEl.hidden = true;
    const applyVatMode = (vatOn, vatInc) => {
      closeVatMenu();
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
      syncVatLinkLabel();
      markDirty();
      paintEditorTable();
      totals();
    };
    for (const opt of [
      { label: "Без НДС", vat: false, inc: false },
      { label: "НДС в сумме", vat: true, inc: true },
      { label: "НДС сверху", vat: true, inc: false },
    ]) {
      const mBtn = node("button", opt.label, "dg-ctx-menu__item");
      mBtn.type = "button";
      mBtn.setAttribute("role", "menuitem");
      mBtn.onclick = () => applyVatMode(opt.vat, opt.inc);
      vatMenuEl.append(mBtn);
    }
    vatLinkBtn.onclick = (e) => {
      e.stopPropagation();
      if (!model.editable) return;
      vatMenuEl.hidden = !vatMenuEl.hidden;
    };
    vatWrap.append(vatLinkBtn, vatMenuEl);
    const extraBarEl = headerNode.querySelector(".dg-doc-extra-bar");
    if (extraBarEl) extraBarEl.append(vatWrap);
    else headerWrap.append(vatWrap);

    // Work-Order-style padded document section: Folder Tabs + Attached Panel Toolbar + Bordered Table
    const docSection = node("div", undefined, "dg-doc-section");
    const tabs = node("nav", undefined, "dg-tabs");
    const panelToolbar = node("div", undefined, "dg-panel-toolbar");

    const filterWrap = node("div", undefined, "dg-panel-toolbar__filter");
    let rowFilterQuery = "";
    const rowFilterInput = input("search", "", value => {
      rowFilterQuery = value;
      paintEditorTable();
    });
    rowFilterInput.placeholder = "Поиск по товарам в накладной…";
    rowFilterInput.setAttribute("aria-label", "Поиск по строкам накладной");
    filterWrap.append(rowFilterInput);

    const toolbarActions = node("div", undefined, "dg-panel-toolbar__actions");
    const mobileScanBtn = node("button", undefined, "dg-btn dg-btn--outline dg-mobile-scan-btn");
    mobileScanBtn.type = "button";
    mobileScanBtn.title = "Сканировать штрихкод камерой";
    mobileScanBtn.setAttribute("aria-label", "Сканировать штрихкод камерой");
    mobileScanBtn.append(svgIcon([
      "M2 4.5V3h2.5M14 4.5V3h-2.5M2 11.5V13h2.5M14 11.5V13h-2.5",
      "M4.5 5v6M6.5 5v6M8.5 5v6M11 5v6",
    ], "dg-btn__icon"));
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
    const primaryAddBtn = node("button", "+ Добавить товар", "dg-btn dg-btn--primary dg-doc-add-btn");
    primaryAddBtn.type = "button";
    primaryAddBtn.hidden = !model.editable;
    primaryAddBtn.onclick = () => {
      addingInlineRow = true;
      paintEditorTable();
      viewport.querySelector(".dg-inline-add-row input")?.focus();
    };

    const secondaryTabBtn = node("button", "+ Добавить услугу", "dg-btn dg-btn--outline");
    secondaryTabBtn.type = "button";
    secondaryTabBtn.hidden = true;

    // 1C-style Copy & Paste toolbar buttons sharing clipboard with Work Orders & Customer Orders
    const copyRowsBtn = node("button", undefined, "dg-btn dg-btn--outline dg-clip-btn");
    copyRowsBtn.type = "button";
    copyRowsBtn.title = "Копировать выделенные строки (в буфер обмена для приходных и заказов)";
    copyRowsBtn.setAttribute("aria-label", "Копировать строки");
    copyRowsBtn.append(svgIcon(["M5.5 5.5h7v8h-7Z", "M3.5 10.5v-7h7"], "dg-btn__icon"));

    const pasteRowsBtn = node("button", undefined, "dg-btn dg-btn--outline dg-clip-btn");
    pasteRowsBtn.type = "button";
    pasteRowsBtn.title = "Вставить строки из буфера обмена";
    pasteRowsBtn.setAttribute("aria-label", "Вставить строки");
    const pasteCountBadge = node("span", "", "dg-clip-badge");
    pasteCountBadge.hidden = true;
    pasteRowsBtn.append(svgIcon(["M5 3.5h6v2H5Z", "M4 4.5H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"], "dg-btn__icon"), pasteCountBadge);

    const syncClipboardButtons = () => {
      const targetType = service ? "work" : "goods";
      const clip = readSharedClipboard();
      const compat = clip && clip.itemType === targetType ? clip : null;
      pasteRowsBtn.disabled = !model.editable || !compat;
      pasteCountBadge.hidden = !compat;
      if (compat) {
        pasteCountBadge.textContent = String(compat.items.length);
        pasteRowsBtn.title = `Вставить из буфера (${compat.items.length} поз.${compat.sourceNumber ? ` из № ${compat.sourceNumber}` : ""})`;
      } else {
        pasteRowsBtn.title = "Вставить строки из буфера обмена (буфер пуст)";
      }
      const selCount = model.rows.filter(r => r.service === service && selectedRows.has(r)).length;
      copyRowsBtn.classList.toggle("is-active", selCount > 0);
      copyRowsBtn.title = selCount > 0
        ? `Копировать выделенные строки (${selCount}) в буфер обмена`
        : "Копировать выделенные строки в буфер обмена (выделите строки кликом)";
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

    toolbarActions.append(copyRowsBtn, pasteRowsBtn, mobileScanBtn, primaryAddBtn, secondaryTabBtn);
    panelToolbar.append(filterWrap, toolbarActions);

    const scanMatchesBar = node("div", undefined, "dg-scan-matches");
    scanMatchesBar.hidden = true;

    const viewport = node("div", undefined, "dg-scroll dg-doc-scroll");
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

    const syncEditorRowSelection = () => {
      for (const [tr, rowObj] of editorRowMap) {
        tr.classList.toggle("is-selected", selectedRows.has(rowObj));
      }
      syncClipboardButtons();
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

      const frag = document.createDocumentFragment();
      for (const entry of items) {
        if (entry.divider) {
          frag.append(node("div", undefined, "dg-ctx-menu__divider"));
          continue;
        }
        const btn = node("button", undefined, `dg-ctx-menu__item${entry.danger ? " is-danger" : ""}`);
        btn.type = "button";
        btn.setAttribute("role", "menuitem");
        btn.disabled = Boolean(entry.disabled);
        btn.append(
          svgIcon(entry.icon, "dg-ctx-menu__icon"),
          node("span", entry.label, "dg-ctx-menu__label"),
          ...(entry.kbd ? [node("span", entry.kbd, "dg-ctx-menu__kbd")] : []),
        );
        btn.onclick = () => {
          closeRowCtxMenu();
          entry.run();
        };
        frag.append(btn);
      }
      rowCtxMenu.replaceChildren(frag);
      rowCtxMenu.hidden = false;
      rowCtxMenu.style.left = `${event.clientX}px`;
      rowCtxMenu.style.top = `${event.clientY}px`;
      requestAnimationFrame(() => {
        if (rowCtxMenu.hidden) return;
        const mr = rowCtxMenu.getBoundingClientRect();
        const x = Math.max(8, Math.min(event.clientX, window.innerWidth - mr.width - 8));
        const y = Math.max(8, Math.min(event.clientY, window.innerHeight - mr.height - 8));
        rowCtxMenu.style.left = `${x}px`;
        rowCtxMenu.style.top = `${y}px`;
      });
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
        // Keep focus OUT of numeric price/qty inputs so consecutive scans never type digits into Цена!
        closeActiveCellEditor(true);
        if (document.activeElement instanceof HTMLElement && form.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      } else if (!existing) {
        selectedRows.clear();
        selectedRows.add(targetRow);
        selectedRowRef = targetRow;
        syncEditorRowSelection();
        targetTr?.querySelector('td[data-dg-edit-cell="price"]')?.click();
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
              message.textContent = `Товар со штрихкодом «${code}» не найден в 1С.`;
              message.dataset.tone = "error";
            }
          } catch (error) {
            if (form.isConnected) {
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
      if (!model.editable || tabScanner) return;
      tabScanner = createHidBarcodeScanner({
        isActive: () => activeTabKey === targetKey && form.isConnected && !form.inert && model.editable && !document.querySelector("dialog[open]"),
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
      const addTh = (label, cls, widthPx) => {
        const th = node("th", label, cls);
        if (showStock) th.rowSpan = 2;
        if (widthPx) th.style.width = `${widthPx}px`;
        r1.append(th);
      };
      addTh("№", "dg-ed-index dg-align-center", 40);
      addTh("Наименование", "dg-ed-name dg-ed-col-name");
      addTh("Артикул", "dg-ed-article", 148);
      addTh("Кол-во", "dg-ed-num dg-align-right", 80);
      addTh("Цена", "dg-ed-num dg-align-right", 96);
      if (showDiscount) addTh("Скидка, %", "dg-ed-num dg-align-right", 82);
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
      }
      addTh("Сумма", "dg-ed-sum dg-align-right", 104);
      if (showVatCols) {
        addTh("% НДС", "dg-ed-vat-rate dg-align-center", 92);
        addTh("Сумма НДС", "dg-ed-sum dg-align-right", 96);
        addTh("Всего", "dg-ed-sum dg-align-right", 104);
      }
      if (showBuyer) addTh("Контрагент заказа покупателя", "dg-ed-buyer", 210);
      if (model.editable) addTh("", "dg-ed-act dg-align-center", 36);
      thead.append(r1);
      if (r2) thead.append(r2);
      const body = document.createElement("tbody");
      t.append(thead, body);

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
        const dAct = draftTr.insertCell();
        dAct.className = "dg-ed-act dg-align-center";
        const cancelAdd = node("button", "×", "dg-row-remove");
        cancelAdd.type = "button";
        cancelAdd.title = "Отменить добавление";
        cancelAdd.setAttribute("aria-label", "Отменить добавление");
        cancelAdd.onclick = () => { addingInlineRow = false; paintEditorTable(); };
        dAct.append(cancelAdd);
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
          if (event.target.closest(".dg-row-remove")) return;
          if (event.ctrlKey || event.metaKey) {
            if (!event.target.closest("input")) event.preventDefault();
            if (selectedRows.has(row)) selectedRows.delete(row);
            else selectedRows.add(row);
            selectedRowRef = row;
            syncEditorRowSelection();
            return;
          }
          if (event.shiftKey && selectedRowRef) {
            const a = visibleRows.indexOf(selectedRowRef);
            const b = index;
            if (a >= 0) {
              if (!event.target.closest("input")) event.preventDefault();
              window.getSelection?.()?.removeAllRanges?.();
              const [lo, hi] = a <= b ? [a, b] : [b, a];
              selectedRows.clear();
              for (let i = lo; i <= hi; i += 1) selectedRows.add(visibleRows[i]);
              syncEditorRowSelection();
              return;
            }
          }
          selectedRows.clear();
          selectedRows.add(row);
          selectedRowRef = row;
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
          cName.addEventListener("click", (event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (event.target.closest(".dg-ed-open-card") || event.target.closest(".doc-picker")) return;
            startNameEdit();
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
        const stepCellEditor = (curTr, curKey, dir) => {
          const pos = editableOrder.indexOf(curKey);
          if (pos < 0) return;
          const nextPos = pos + dir;
          if (nextPos >= 0 && nextPos < editableOrder.length) {
            curTr.querySelector(`td[data-dg-edit-cell="${editableOrder[nextPos]}"]`)?.click();
            return;
          }
          const siblingTr = dir > 0 ? curTr.nextElementSibling : curTr.previousElementSibling;
          if (siblingTr?.dataset?.dgRow === "1") {
            const targetKey = dir > 0 ? editableOrder[1] : editableOrder[editableOrder.length - 1];
            siblingTr.querySelector(`td[data-dg-edit-cell="${targetKey}"]`)?.click();
          }
        };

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
            cell.addEventListener("click", (event) => {
              if (event.ctrlKey || event.metaKey || event.shiftKey) return;
              if (event.target.closest("input")) return;
              openNumericEditor(cell, key);
            });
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
            cRepl.textContent = qtyFmt.format(replVal);
            cRepl.title = `Свободный остаток аналогов (замен): ${qtyFmt.format(replVal)}`;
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
          sumCell.addEventListener("click", (event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (event.target.closest("input")) return;
            openNumericEditor(sumCell, "sum");
          });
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
            vatRateCell.addEventListener("click", (event) => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.target.closest("select")) return;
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

        if (model.editable) {
          const remove = node("button", "×", "dg-row-remove");
          remove.type = "button";
          remove.title = "Удалить строку";
          remove.setAttribute("aria-label", "Удалить " + row.name);
          remove.onclick = () => { model.rows.splice(model.rows.indexOf(row), 1); markDirty(); renderRows(); };
          const cAct = tr.insertCell();
          cAct.className = "dg-ed-act dg-align-center";
          cAct.append(remove);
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
      primaryAddBtn.textContent = service ? "+ Добавить услугу" : "+ Добавить товар";
      primaryAddBtn.hidden = !model.editable;
      mobileScanBtn.hidden = !model.editable || service;
      if (model.editable && !service && !showServicesTab) {
        secondaryTabBtn.textContent = "+ Добавить услугу";
        secondaryTabBtn.hidden = false;
      } else if (model.editable && service && !showGoodsTab) {
        secondaryTabBtn.textContent = "+ Добавить товар";
        secondaryTabBtn.hidden = false;
      } else {
        secondaryTabBtn.hidden = true;
      }

      paintEditorTable();
      syncClipboardButtons();
      totals();
    }

    fields.append(headerWrap, docSection, footer);
    form.append(commands, priceAlertBar, message, fields, rowCtxMenu);
    viewport.addEventListener("scroll", closeRowCtxMenu, { passive: true });
    form.oninput = form.onchange = event => {
      if (filterWrap.contains(event.target) || event.target.closest?.(".dg-inline-add-row")) return;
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
      const { date, partyId, contractId, organizationId, warehouseId, supplierOrderId, customerOrderId = "", incomingNumber, incomingDate, comment, upd } = model;
      if (!warehouseId || !organizationId) {
        headerNode._expandExtra?.();
        message.textContent = "Укажите склад и организацию в дополнительных реквизитах.";
        message.dataset.tone = "error";
        return;
      }
      const rows = model.rows.map(({ service, line, productId, quantity, price, discount, vatRateId }) =>
        ({ service, line, productId, quantity, price, discount, ...(vatRateId ? { vatRateId } : {}) }));
      if (rows.some(row => !(row.quantity > 0 && row.price >= 0 && Number.isFinite(row.discount) && row.discount <= 100))) {
        message.textContent = "Проверьте количество, цену и скидку в товарах и услугах.";
        message.dataset.tone = "error";
        return;
      }
      if (action !== "Записать" && !rows.length) {
        message.textContent = "Добавьте товары или услуги.";
        message.dataset.tone = "error";
        return;
      }
      form.inert = true;
      message.textContent = "Сохранение в 1С…";
      message.dataset.tone = "loading";
      try {
        const result = await api(true, { operation: "save", documentId: saved.documentId || "", version: saved.version || "",
          date, partyId, contractId, organizationId, warehouseId, supplierOrderId, customerOrderId, incomingNumber, incomingDate, comment, upd,
          vat: Boolean(model.vat), vatIncluded: Boolean(model.vatIncluded),
          rows, post: action !== "Записать" });
        stale = true;
        tabDirty = false;
        if (result.documentId) goodsCache.set(result.documentId, result.document.rows || []);
        const orderSyncSuffix = result.customerOrderUpdated
          ? ` · В заказ-наряд добавлено поз.: ${result.customerOrderAddedCount ?? 0}`
          : "";
        if (result.customerOrderUpdated) {
          document.dispatchEvent(new CustomEvent("aggregator-orders-refresh", { detail: { documentId: customerOrderId } }));
        }
        if (action === "Провести и закрыть") {
          await closeTab(targetKey, true);
          if (orderSyncSuffix) {
            status.textContent = `Приходная проведена${orderSyncSuffix}`;
            status.dataset.tone = "success";
          }
        } else {
          edit(result, (result.document.posted ? "Проведено в 1С" : "Записано в 1С") + orderSyncSuffix, targetKey);
        }
      } catch (error) {
        form.inert = false;
        message.textContent = error.message;
        message.dataset.tone = "error";
      }
    };

    const tabEntry = {
      key: targetKey,
      form,
      isDirty: () => tabDirty,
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
      deactivate: () => { disarmScanner(); detachEditorShortcuts(); },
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
        clearTimeout(lastScannedTimer);
      },
    };
    openTabs.set(targetKey, tabEntry);
    renderRows();
    activateTab(targetKey);
  }

  // --- 8. Related Documents Tree Modal ("Связанные документы" with full 1C selection & ПКМ actions) ---
  async function openRelatedDocsDialog(receiptId, receiptTitle) {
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
    const refreshBtn = node("button", "Обновить", "dg-btn dg-btn--ghost");
    refreshBtn.type = "button";
    const okBtn = node("button", "Закрыть", "dg-btn dg-btn--outline");
    okBtn.type = "button";
    actions.append(selHint, refreshBtn, okBtn);

    const relCtxMenu = node("div", undefined, "dg-ctx-menu");
    relCtxMenu.setAttribute("role", "menu");
    relCtxMenu.hidden = true;
    const closeRelCtx = () => {
      if (relCtxMenu.hidden) return;
      relCtxMenu.hidden = true;
      relCtxMenu.replaceChildren();
    };

    let relItems = [];
    const relSelected = new Set();
    let relLastId = "";
    const relRowById = new Map();
    let relBusy = false;

    const finish = () => {
      closeRelCtx();
      document.removeEventListener("pointerdown", onRelPointerDown, true);
      document.removeEventListener("keydown", onRelKeyDown, true);
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    const onRelPointerDown = (e) => {
      if (!relCtxMenu.hidden && !relCtxMenu.contains(e.target)) closeRelCtx();
    };

    const syncRelSelection = () => {
      for (const [id, tr] of relRowById) {
        tr.classList.toggle("is-selected", relSelected.has(id));
      }
      if (relSelected.size > 0) {
        selHint.textContent = `Выделено документов: ${relSelected.size} · ПКМ для действий, Del — пометка на удаление`;
      } else {
        selHint.textContent = "ПКМ — провести / отменить / пометить на удаление · двойной клик — открыть";
      }
    };

    const openRelItem = (it) => {
      if (!it || !it.openable) return;
      finish();
      if (it.kind === "priceSetting") {
        void openPriceSetting({ priceDocId: it.id });
      } else if (it.kind === "workOrder") {
        window.__aggregatorRepairsBridge?.openWorkOrder({ documentId: it.id, number: "", date: it.date, vehicleName: it.party });
      } else if (it.kind === "customerOrder") {
        window.__aggregatorRepairsBridge?.openCustomerOrder({ documentId: it.id, number: "", date: it.date, customerName: it.party });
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
        const res = await api(true, {
          operation: "relatedAction",
          command,
          targets: targets.map(t => ({ id: t.id, kind: t.kind })),
        });
        if (!dialog.isConnected) return;
        const updatedMap = new Map((res.updated || []).map(u => [u.id, u]));
        let priceStatusChanged = false;
        for (const it of relItems) {
          const u = updatedMap.get(it.id);
          if (!u) continue;
          it.posted = u.posted;
          it.deletionMark = u.deletionMark;
          if (it.kind === "priceSetting") priceStatusChanged = true;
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
        const errs = res.errors || [];
        if (errs.length) {
          relBanner.textContent = errs.map(e => `${e.number ? `№ ${e.number}: ` : ""}${e.message}`).join(" · ");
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
      const canPost = picked.some(x => !x.posted && !x.deletionMark);
      const canUnpost = picked.some(x => x.posted);
      const allDel = picked.every(x => x.deletionMark);
      const copyVal = (cellEl?.textContent || it.title || "").trim();

      const menuItems = [
        ...(multi === 1 && it.openable ? [{
          label: "Открыть",
          icon: ["M4 3h8v10H4Z", "M6.5 6.5h3", "M6.5 9h3"],
          run: () => openRelItem(it),
        }, { divider: true }] : []),
        {
          label: `Провести${suf}`,
          icon: ["M3.5 8.5 6.5 11.5 12.5 5"],
          disabled: !canPost || relBusy,
          run: () => { void runRelAction("post", picked); },
        },
        {
          label: `Отмена проведения${suf}`,
          icon: ["M4 4l8 8", "M12 4l-8 8"],
          disabled: !canUnpost || relBusy,
          run: () => { void runRelAction("unpost", picked); },
        },
        {
          label: `${allDel ? "Снять пометку на удаление" : "Пометить на удаление"}${suf}`,
          kbd: "Del",
          icon: ["M3.5 5h9", "M5.5 5V3.5h5V5", "M5 5v7.5h6V5"],
          danger: !allDel,
          disabled: relBusy,
          run: () => { void runRelAction("toggleDeletionMark", picked); },
        },
        { divider: true },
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
      const frag = document.createDocumentFragment();
      for (const entry of menuItems) {
        if (entry.divider) { frag.append(node("div", undefined, "dg-ctx-menu__divider")); continue; }
        const btn = node("button", undefined, `dg-ctx-menu__item${entry.danger ? " is-danger" : ""}`);
        btn.type = "button";
        btn.setAttribute("role", "menuitem");
        btn.disabled = Boolean(entry.disabled);
        btn.append(
          svgIcon(entry.icon, "dg-ctx-menu__icon"),
          node("span", entry.label, "dg-ctx-menu__label"),
          ...(entry.kbd ? [node("span", entry.kbd, "dg-ctx-menu__kbd")] : []),
        );
        btn.onclick = () => { closeRelCtx(); entry.run(); };
        frag.append(btn);
      }
      relCtxMenu.replaceChildren(frag);
      relCtxMenu.hidden = false;
      relCtxMenu.style.left = `${event.clientX}px`;
      relCtxMenu.style.top = `${event.clientY}px`;
      requestAnimationFrame(() => {
        if (relCtxMenu.hidden) return;
        const mr = relCtxMenu.getBoundingClientRect();
        const x = Math.max(8, Math.min(event.clientX, window.innerWidth - mr.width - 8));
        const y = Math.max(8, Math.min(event.clientY, window.innerHeight - mr.height - 8));
        relCtxMenu.style.left = `${x}px`;
        relCtxMenu.style.top = `${y}px`;
      });
    };

    const onRelKeyDown = (e) => {
      if (!dialog.open) return;
      if (e.key === "Escape" && !relCtxMenu.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeRelCtx();
        return;
      }
      if (e.key === "Delete" && relSelected.size > 0 && !relBusy) {
        e.preventDefault();
        const picked = relItems.filter(x => relSelected.has(x.id));
        void runRelAction("toggleDeletionMark", picked);
      } else if (e.key === "Enter" && relSelected.size === 1) {
        const it = relItems.find(x => relSelected.has(x.id));
        if (it?.openable) { e.preventDefault(); openRelItem(it); }
      }
    };

    const loadRelTree = async () => {
      closeRelCtx();
      body.replaceChildren(node("div", "Загрузка связанных документов из 1С…", "dg-related-state"));
      try {
        const { items } = await api(true, { operation: "relatedDocs", documentId: receiptId });
        if (!dialog.isConnected) return;
        relItems = items || [];
        relRowById.clear();
        relSelected.clear();
        if (!relItems.length) {
          body.replaceChildren(node("div", "Связанные документы не найдены.", "dg-related-state"));
          return;
        }
        const table = node("table", undefined, "dg-related-table");
        const hasComment = relItems.some(it => Boolean(it.comment && String(it.comment).trim()));
        const colgroup = document.createElement("colgroup");
        const colWidths = hasComment
          ? ["44%", "115px", "18%", "125px", "16%"]
          : ["54%", "120px", "22%", "140px"];
        for (const w of colWidths) {
          const col = document.createElement("col");
          col.style.width = w;
          colgroup.append(col);
        }
        const thead = document.createElement("thead");
        const htr = document.createElement("tr");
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
            if (ev.target.closest(".dg-related-link")) return;
            if (ev.ctrlKey || ev.metaKey) {
              if (relSelected.has(it.id)) relSelected.delete(it.id);
              else relSelected.add(it.id);
              relLastId = it.id;
              syncRelSelection();
              return;
            }
            if (ev.shiftKey && relLastId) {
              const a = relItems.findIndex(x => x.id === relLastId);
              if (a >= 0) {
                window.getSelection?.()?.removeAllRanges?.();
                const [lo, hi] = a <= idx ? [a, idx] : [idx, a];
                relSelected.clear();
                for (let k = lo; k <= hi; k += 1) relSelected.add(relItems[k].id);
                syncRelSelection();
                return;
              }
            }
            relSelected.clear();
            relSelected.add(it.id);
            relLastId = it.id;
            syncRelSelection();
          });
          tr.addEventListener("dblclick", () => {
            if (it.openable) openRelItem(it);
          });
          tr.addEventListener("contextmenu", (ev) => openRelCtx(ev, it, ev.target.closest("td")));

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
    refreshBtn.onclick = () => { void loadRelTree(); };
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });
    document.addEventListener("pointerdown", onRelPointerDown, true);
    document.addEventListener("keydown", onRelKeyDown, true);

    dialog.append(head, relBanner, body, actions, relCtxMenu);
    document.body.append(dialog);
    dialog.showModal();
    void loadRelTree();
  }

  // --- 9. Price Setting ("Установка цен" on basis of Приходная накладная) ---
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
    try {
      const prepared = await api(true, { operation: "pricePrepare", priceDocId, mode: "all" });
      openPriceSettingTab(prepared);
    } catch (error) {
      await dgConfirmDialog({
        title: "Установка цен",
        text: error.message || "Не удалось открыть установку цен.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
    }
  }

  function openPriceSettingTab(prepared, success = "", replaceTabKey = null) {
    const pd = prepared.priceDoc;
    if (!pd) return;
    const targetKey = prepared.priceDocId ? `price:${prepared.priceDocId}` : (replaceTabKey || `price-new:${++newTabSeq}`);
    if (replaceTabKey && openTabs.has(replaceTabKey)) {
      openTabs.get(replaceTabKey).destroy();
      openTabs.delete(replaceTabKey);
    } else if (!replaceTabKey && prepared.priceDocId && openTabs.has(targetKey)) {
      activateTab(targetKey);
      return;
    }

    let tabDirty = !prepared.priceDocId;
    const model = {
      priceDocId: prepared.priceDocId || "",
      version: prepared.version || "",
      number: pd.number || "",
      date: pd.date || localDate(),
      posted: Boolean(pd.posted),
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
    const statusPill = node(
      "span",
      model.priceDocId ? (model.posted ? "Проведена" : "Не проведена") : "Новый документ",
      model.priceDocId ? (model.posted ? "dg-pill dg-pill--posted" : "dg-pill dg-pill--draft") : "dg-pill dg-pill--new",
    );
    cmdLeft.append(backBtn, docHeading, statusPill);

    if (model.editable) {
      for (const action of ["Провести и закрыть", "Записать", "Провести"]) {
        if (model.posted && action === "Записать") continue;
        const submit = node("button", action, action === "Провести и закрыть" ? "dg-btn dg-btn--primary" : "dg-btn dg-btn--outline");
        submit.type = "submit";
        cmdRight.append(submit);
      }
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

    const panelToolbar = node("div", undefined, "dg-panel-toolbar");
    const filterWrap = node("div", undefined, "dg-panel-toolbar__filter");
    let rowFilterQuery = "";
    const rowFilterInput = input("search", "", value => {
      rowFilterQuery = value;
      paintPriceTable();
    });
    rowFilterInput.placeholder = "Поиск по товарам в установке цен…";
    filterWrap.append(rowFilterInput);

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

    const openColumnOrderDialog = () => {
      const dialog = node("dialog", undefined, "dg-confirm-dialog dg-col-order-dialog");
      const head = node("header", undefined, "dg-confirm-dialog__head");
      const closeBtn = node("button", "×", "dg-confirm-dialog__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", "Закрыть");
      head.append(node("h3", "Порядок колонок с видами цен", "dg-confirm-dialog__title"), closeBtn);

      let working = getOrderedPriceTypes(true).map(pt => ({ ...pt }));
      const hiddenSet = new Set(priceColPrefs.hidden);
      let selectedId = working[0]?.id || "";
      let searchVal = "";

      const tools = node("div", undefined, "dg-col-order-tools");
      const upBtn = node("button", "↑", "dg-btn dg-btn--outline dg-col-order-icon");
      upBtn.type = "button";
      upBtn.title = "Переместить выше";
      const downBtn = node("button", "↓", "dg-btn dg-btn--outline dg-col-order-icon");
      downBtn.type = "button";
      downBtn.title = "Переместить ниже";
      const sortAscBtn = node("button", "А→Я", "dg-btn dg-btn--outline dg-col-order-sort");
      sortAscBtn.type = "button";
      sortAscBtn.title = "Сортировать по возрастанию";
      const sortDescBtn = node("button", "Я→А", "dg-btn dg-btn--outline dg-col-order-sort");
      sortDescBtn.type = "button";
      sortDescBtn.title = "Сортировать по убыванию";
      const searchEl = input("search", "", v => { searchVal = v; renderList(); });
      searchEl.placeholder = "Поиск вида цены…";
      searchEl.className = "dg-col-order-search";
      tools.append(upBtn, downBtn, sortAscBtn, sortDescBtn, searchEl);

      const listWrap = node("div", undefined, "dg-col-order-list");
      const renderList = () => {
        const q = searchVal.trim().toLocaleLowerCase("ru-RU");
        const shown = q ? working.filter(pt => pt.name.toLocaleLowerCase("ru-RU").includes(q)) : working;
        const frag = document.createDocumentFragment();
        for (const pt of shown) {
          const item = node("div", undefined, `dg-col-order-item${pt.id === selectedId ? " is-selected" : ""}`);
          item.onclick = (e) => {
            if (e.target.tagName === "INPUT") return;
            selectedId = pt.id;
            renderList();
          };
          const chk = document.createElement("input");
          chk.type = "checkbox";
          chk.checked = pt.isPurchase || !hiddenSet.has(pt.id);
          chk.disabled = Boolean(pt.isPurchase);
          chk.setAttribute("aria-label", `Показывать колонку ${pt.name}`);
          chk.onchange = () => {
            if (pt.isPurchase) return;
            if (chk.checked) hiddenSet.delete(pt.id);
            else hiddenSet.add(pt.id);
          };
          const lbl = node("span", pt.name, "dg-col-order-item__name");
          item.append(chk, lbl);
          if (pt.isPurchase) item.append(node("span", "Базовая", "dg-col-order-item__tag"));
          frag.append(item);
        }
        listWrap.replaceChildren(frag);
        const idx = working.findIndex(pt => pt.id === selectedId);
        upBtn.disabled = Boolean(q) || idx <= 0;
        downBtn.disabled = Boolean(q) || idx < 0 || idx >= working.length - 1;
      };
      const moveSelected = (delta) => {
        const idx = working.findIndex(pt => pt.id === selectedId);
        const target = idx + delta;
        if (idx < 0 || target < 0 || target >= working.length) return;
        const tmp = working[idx];
        working[idx] = working[target];
        working[target] = tmp;
        renderList();
      };
      upBtn.onclick = () => moveSelected(-1);
      downBtn.onclick = () => moveSelected(1);
      sortAscBtn.onclick = () => {
        working.sort((a, b) => a.name.localeCompare(b.name, "ru"));
        renderList();
      };
      sortDescBtn.onclick = () => {
        working.sort((a, b) => b.name.localeCompare(a.name, "ru"));
        renderList();
      };

      const actions = node("footer", undefined, "dg-confirm-dialog__actions dg-col-order-footer");
      const resetBtn = node("button", "По умолчанию", "dg-btn dg-btn--ghost");
      resetBtn.type = "button";
      resetBtn.onclick = () => {
        working = model.priceTypes.map(pt => ({ ...pt }));
        hiddenSet.clear();
        selectedId = working[0]?.id || "";
        renderList();
      };
      const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
      cancelBtn.type = "button";
      const okBtn = node("button", "ОК", "dg-btn dg-btn--primary");
      okBtn.type = "button";
      const finish = () => {
        if (dialog.open) dialog.close();
        dialog.remove();
      };
      okBtn.onclick = () => {
        priceColPrefs = { order: working.map(pt => pt.id), hidden: [...hiddenSet] };
        savePriceColPrefs(priceColPrefs);
        finish();
        paintPriceTable();
      };
      closeBtn.onclick = finish;
      cancelBtn.onclick = finish;
      dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
      dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });
      actions.append(resetBtn, cancelBtn, okBtn);
      dialog.append(head, tools, listWrap, actions);
      document.body.append(dialog);
      renderList();
      dialog.showModal();
    };

    const colOrderBtn = node("button", "Порядок колонок", "dg-btn dg-btn--outline");
    colOrderBtn.type = "button";
    colOrderBtn.onclick = openColumnOrderDialog;
    const priceToolbarActions = node("div", undefined, "dg-panel-toolbar__actions");
    priceToolbarActions.append(colOrderBtn);
    panelToolbar.append(filterWrap, priceToolbarActions);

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

      const addFixedTh = (label, cls, w) => {
        const th = node("th", label, cls);
        th.rowSpan = 2;
        if (w) th.style.width = `${w}px`;
        r1.append(th);
      };
      addFixedTh("№", "dg-ed-index dg-align-center", 40);
      addFixedTh("Номенклатура", "dg-ed-name dg-price-col-name");
      addFixedTh("Артикул", "dg-ed-article", 136);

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
      }
      if (model.editable) addFixedTh("", "dg-ed-act", 36);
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

          // Click-to-edit "% изм." (available when oldPrice > 0 on BOTH purchase & retail price types)
          if (canEditPct) {
            cPct.title = "Нажмите, чтобы задать % изменения цены";
            cPct.addEventListener("click", (e) => {
              if (e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest("input")) return;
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

          // Click-to-edit "Цена новая" (available on ALL price types!)
          if (canEditVal) {
            cVal.title = pt.isPurchase
              ? "Нажмите, чтобы изменить закупочную цену (зависимые цены пересчитаются)"
              : `Нажмите, чтобы изменить «${pt.name}» вручную`;
            cVal.addEventListener("click", (e) => {
              if (e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest("input")) return;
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

        if (model.editable) {
          const remove = node("button", "×", "dg-row-remove");
          remove.type = "button";
          remove.title = "Удалить товар из установки цен";
          remove.setAttribute("aria-label", "Удалить " + row.name);
          remove.onclick = () => {
            model.rows.splice(model.rows.indexOf(row), 1);
            markDirty();
            paintPriceTable();
          };
          const cAct = tr.insertCell();
          cAct.className = "dg-ed-act dg-align-center";
          cAct.append(remove);
        }

        frag.append(tr);
      });
      body.append(frag);
      table.append(thead, body);
      if (!visible.length) {
        viewport.replaceChildren(table, node("div", "Нет товаров для установки цен.", "dg-empty-table"));
      } else {
        viewport.replaceChildren(table);
      }
    }

    fields.append(headerWrap, docSection, footer);
    form.append(commands, message, fields);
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
      message.textContent = "Сохранение установки цен в 1С…";
      message.dataset.tone = "loading";
      try {
        const result = await api(true, {
          operation: "priceSave",
          priceDocId: model.priceDocId || "",
          version: model.version || "",
          baseReceiptId: model.baseReceiptId || "",
          date: model.date || localDate(),
          comment: model.comment || "",
          post: action !== "Записать",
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
        if (action === "Провести и закрыть") {
          await closeTab(targetKey, true);
          status.textContent = `Установка цен № ${result.priceDoc?.number || ""} проведена в 1С.`.trim();
          status.dataset.tone = "success";
        } else {
          openPriceSettingTab(result, result.priceDoc?.posted ? "Установка цен проведена в 1С" : "Установка цен записана в 1С", targetKey);
        }
      } catch (error) {
        form.inert = false;
        message.textContent = error.message;
        message.dataset.tone = "error";
      }
    };

    const tabEntry = {
      key: targetKey,
      form,
      isDirty: () => tabDirty,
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
      destroy: () => { document.removeEventListener("keydown", onPriceDocKeyDown, true); closeActivePriceCell(true); },
    };
    openTabs.set(targetKey, tabEntry);
    paintPriceTable();
    activateTab(targetKey);
  }

  window.addEventListener("beforeunload", event => { if (hasAnyDirtyTab()) { event.preventDefault(); event.returnValue = ""; } });
  return { setActive(name) { if (name === "receipts" && !loaded && !pending && journal.isConnected) load(); } };
}
