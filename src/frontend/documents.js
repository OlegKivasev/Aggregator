const money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}
function postedStatusIcon(posted) {
  const wrap = node("span", undefined, posted ? "dg-status-icon is-posted" : "dg-status-icon is-draft");
  wrap.title = posted ? "Документ проведён" : "Документ не проведён";
  wrap.setAttribute("aria-label", wrap.title);
  if (posted) {
    wrap.append(svgIcon([
      "M3.5 2h6.5l3 3v9a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z",
      "M9.5 2v3.5H13",
      "M5.5 9.6l1.7 1.7 3.6-3.8",
    ], "dg-status-svg"));
  } else {
    wrap.append(svgIcon([
      "M3.5 2h6.5l3 3v9a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z",
      "M9.5 2v3.5H13",
    ], "dg-status-svg"));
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
    if (isBusy()) { window.alert("Сначала сохраните или отмените правки заказа."); return; }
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
function picker({ purchasing, model, key, required = false, onSelect, placeholder, barcode = false }) {
  const wrap = node("div", undefined, "doc-picker");
  const list = node("div", undefined, "doc-choices");
  const name = key.slice(0, -2);
  let timer, pending;
  function choose(item) {
    clearTimeout(timer);
    pending?.abort();
    list.hidden = true;
    el.value = onSelect ? "" : item.name;
    el.setCustomValidity("");
    if (onSelect) { onSelect(item); return; }
    model[key] = item.id;
    model[name] = item.name;
    wrap.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const search = async (scan = false) => {
    clearTimeout(timer);
    pending?.abort();
    if (!wrap.isConnected) return;
    list.hidden = false;
    if ((key === "contractId" || key === "supplierOrderId") && !model.partyId) {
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
      list.replaceChildren(...items.map(item => button([item.name, item.article].filter(Boolean).join(" · "), () => choose(item))));
      if (!items.length) list.textContent = "Ничего не найдено";
    } catch (error) { if (!controller.signal.aborted) list.textContent = error.message; }
  };
  const el = input("search", model[name] || "", value => {
    pending?.abort();
    clearTimeout(timer);
    if (!onSelect) {
      model[key] = model[name] = "";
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
  return wrap;
}

function headerFields(purchasing, model) {
  const grid = node("div", undefined, purchasing ? "doc-grid dg-doc-header-grid" : "doc-grid");
  const date = input("datetime-local", model.date, v => { model.date = v.length === 16 ? v + ":00" : v; }, true);
  date.step = 1;
  const links = {};
  const add = (key, label, required = true) => {
    const control = picker({ purchasing, model, key, required });
    links[key] = control.querySelector("input");
    grid.append(field(label, control));
  };
  if (purchasing) {
    // 1C Приходная накладная 2-column paired order
    add("partyId", "Поставщик");
    grid.append(field("Дата", date));
    add("contractId", "Договор");
    grid.append(field("Входящий номер", input("text", model.incomingNumber, v => model.incomingNumber = v)));
    add("supplierOrderId", "Заказ поставщику", false);
    grid.append(field("Дата входящего документа", input("date", model.incomingDate, v => model.incomingDate = v)));
    add("warehouseId", "Склад");
    add("organizationId", "Организация");
  } else {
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

function createDataGridTable(tableId, columns) {
  const tableEl = node("table", undefined, "dg-table");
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

    if (col.iconHeader) {
      th.title = col.label;
      th.setAttribute("aria-label", col.label);
      th.append(svgIcon([
        "M3.5 2h6.5l3 3v9a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z",
        "M9.5 2v3.5H13",
      ], "dg-head-icon"));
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

function table(columns) {
  const el = node("table", undefined, "dg-table dg-table--editor");
  const head = el.createTHead().insertRow();
  for (const col of columns) {
    const spec = typeof col === "string" ? { label: col } : col;
    const th = node("th", spec.label, spec.className || "");
    if (spec.align === "right") th.classList.add("dg-align-right");
    else if (spec.align === "center") th.classList.add("dg-align-center");
    head.append(th);
  }
  return el;
}

const amount = value => Math.round(value * 100) / 100;

export function bootstrapReceipts(section) {
  const journal = node("div", undefined, "dg-shell dg-receipts");

  // --- 1. Top Command Bar (1C Precision Toolbar) ---
  const toolbar = node("header", undefined, "dg-toolbar");
  const toolLeft = node("div", undefined, "dg-toolbar__left");
  const toolRight = node("div", undefined, "dg-toolbar__right");

  const titleEl = node("h3", "Приходные накладные", "dg-toolbar__title");
  const createBtn = node("button", undefined, "dg-btn dg-btn--primary");
  createBtn.type = "button";
  createBtn.append(svgIcon(["M8 3.2v9.6", "M3.2 8h9.6"], "dg-btn__icon"), node("span", "Создать"));
  createBtn.onclick = () => edit();

  const refreshBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  refreshBtn.type = "button";
  refreshBtn.title = "Обновить список из 1С";
  refreshBtn.append(svgIcon(["M13.5 8a5.5 5.5 0 1 1-1.35-3.6", "M13.5 2.5v2.8h-2.8"], "dg-btn__icon"), node("span", "Обновить"));
  refreshBtn.onclick = () => load();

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

  // --- 2. Main Ledger Table ---
  const columns = [
    { key: "status", label: "Проведение", width: 38, align: "center", iconHeader: true, resizable: false, className: "dg-col-status" },
    { key: "date", label: "Дата", width: 102, className: "dg-col-date" },
    { key: "incomingNumber", label: "№ вх. документа", width: 164, className: "dg-col-incoming" },
    { key: "number", label: "Номер", width: 132, className: "dg-col-number" },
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
  scroll.append(list);

  const status = node("div", "", "dg-banner");
  status.setAttribute("role", "status");

  // --- 3. Pinned Bottom Totals & Pagination Footer ---
  const listFooter = node("footer", undefined, "dg-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const countLabel = node("span", "Документов: 0", "dg-footer__count");
  const more = node("button", "Показать ещё", "dg-btn dg-btn--subtle dg-footer__more");
  more.type = "button";
  more.hidden = true;
  more.onclick = () => load(true);
  footerLeft.append(countLabel, more);

  const footerRight = node("div", undefined, "dg-footer__right");
  const sumLabel = node("span", "Итого по списку:", "dg-footer__sum-label");
  const sumValue = node("strong", "0,00 ₽", "dg-footer__sum-value");
  footerRight.append(sumLabel, sumValue);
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

  const query = { query: "", warehouse: "", organization: "", from: "", to: "", posted: "" };
  let loaded = false, pending, timer, offset = 0, dirty = false, stale = false;
  let loadedItems = [];
  let activePreviewId = "";

  const schedule = () => { clearTimeout(timer); pending?.abort(); timer = setTimeout(load, 320); };

  // Period section with quick presets
  const periodGroup = node("section", undefined, "dg-rail-section");
  const periodHead = node("div", undefined, "dg-rail-section__head");
  const periodTitle = node("span", "Период", "dg-rail-section__title");
  const periodText = node("span", "За всё время", "dg-rail-section__meta");
  periodHead.append(periodTitle, periodText);

  const presetsRow = node("div", undefined, "dg-presets");
  const presetDefs = [
    { id: "all", label: "Всё", apply: () => ["", ""] },
    { id: "today", label: "Сегодня", apply: () => [localDay(0), localDay(0)] },
    { id: "week", label: "7 дн.", apply: () => [localDay(-6), localDay(0)] },
    { id: "month", label: "Месяц", apply: () => [monthStartDay(), localDay(0)] },
  ];
  const presetButtons = new Map();
  const fromInput = input("date", "", value => { query.from = value; syncFilterState(); schedule(); });
  const toInput = input("date", "", value => { query.to = value; syncFilterState(); schedule(); });
  fromInput.setAttribute("aria-label", "Период с");
  toInput.setAttribute("aria-label", "Период по");

  for (const preset of presetDefs) {
    const btn = node("button", preset.label, "dg-preset");
    btn.type = "button";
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

  // Segmented posted filter (faster than dropdown!)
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
    for (const key in query) query[key] = "";
    search.value = "";
    searchClear.hidden = true;
    fromInput.value = "";
    toInput.value = "";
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
    head.append(
      node("strong", item.party || "Без контрагента", "dg-inspector__party"),
      node("span", item.posted ? "Проведена" : "Не проведена", item.posted ? "dg-pill dg-pill--posted" : "dg-pill dg-pill--draft"),
    );
    const dl = node("dl", undefined, "dg-inspector__dl");
    const addFact = (dt, dd, cls = "") => {
      const row = node("div", undefined, "dg-inspector__fact");
      row.append(node("dt", dt), node("dd", dd || "—", cls));
      dl.append(row);
    };
    addFact("Номер", `${item.number || "—"} от ${formatShortDate(item.date)}`);
    if (item.incomingNumber) addFact("Вх. документ", item.incomingNumber, "dg-mono");
    addFact("Склад", item.warehouse);
    addFact("Организация", item.organization);
    addFact("Сумма", `${money.format(item.total)} ₽`, "dg-inspector__sum");

    const openBtn = node("button", "Открыть накладную", "dg-btn dg-btn--outline dg-inspector__open");
    openBtn.type = "button";
    openBtn.onclick = () => load(false, item.id);

    frag.append(head, dl, openBtn);
    inspectorBody.replaceChildren(frag);
  }
  renderInspector(null);

  rail.append(periodGroup, filtersGroup, inspector);

  const grid = node("div", undefined, "dg-workspace");
  grid.append(tablePane, rail);

  journal.append(toolbar, grid);
  section.append(journal);

  function syncFilterState() {
    const activeCount = [query.from || query.to, query.warehouse, query.organization, query.posted].filter(Boolean).length;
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
    countLabel.textContent = `Документов: ${loadedItems.length.toLocaleString("ru-RU")}`;
    let minor = 0;
    for (const item of loadedItems) minor += Math.round((Number(item.total) || 0) * 100);
    sumValue.textContent = `${money.format(minor / 100)} ₽`;
  }

  // Single delegated hover/focus listener for instant 0-cost inspector updates
  const itemByRow = new WeakMap();
  const handleRowPreview = (event) => {
    const tr = event.target.closest("tr[data-receipt-id]");
    if (!tr) return;
    const item = itemByRow.get(tr);
    if (item && item.id !== activePreviewId) renderInspector(item);
  };
  tbody.addEventListener("mouseover", handleRowPreview);
  tbody.addEventListener("focusin", handleRowPreview);
  tbody.addEventListener("keydown", (event) => {
    const tr = event.target.closest("tr[data-receipt-id]");
    if (!tr) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      tr.nextElementSibling?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      tr.previousElementSibling?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      tr.click();
    }
  });

  async function load(append = false, documentId = "") {
    clearTimeout(timer);
    pending?.abort();
    const controller = pending = new AbortController();
    status.textContent = documentId ? "Открываем накладную из 1С…" : "Загрузка из 1С…";
    status.dataset.tone = "loading";
    more.disabled = true;
    refreshBtn.disabled = true;
    try {
      const result = await api(true, documentId ? { operation: "get", documentId } :
        { operation: "list", ...query, offset: append ? offset : 0 }, controller.signal);
      if (controller.signal.aborted) return;
      status.textContent = "";
      delete status.dataset.tone;
      if (documentId) { edit(result); return; }
      loaded = true;
      stale = false;
      if (!append) {
        tbody.replaceChildren();
        loadedItems = [];
        offset = 0;
        scroll.scrollTop = 0;
      }
      const frag = document.createDocumentFragment();
      for (const item of result.items) {
        loadedItems.push(item);
        const row = document.createElement("tr");
        row.tabIndex = 0;
        row.dataset.receiptId = item.id;
        row.className = item.posted ? "dg-row is-posted" : "dg-row is-draft";
        row.title = item.posted ? "Проведена — нажмите, чтобы открыть" : "Не проведена — нажмите, чтобы открыть";
        itemByRow.set(row, item);

        const cStatus = row.insertCell();
        cStatus.className = "dg-col-status dg-align-center";
        cStatus.append(postedStatusIcon(item.posted));

        const cDate = row.insertCell();
        cDate.className = "dg-col-date";
        cDate.textContent = formatShortDate(item.date);

        const cIncoming = row.insertCell();
        cIncoming.className = "dg-col-incoming";
        if (item.incomingNumber) {
          cIncoming.textContent = item.incomingNumber;
          cIncoming.title = item.incomingNumber;
        } else {
          cIncoming.append(node("span", "—", "dg-empty-cell"));
        }

        const cNum = row.insertCell();
        cNum.className = "dg-col-number";
        cNum.textContent = item.number || "—";

        const cParty = row.insertCell();
        cParty.className = "dg-col-party";
        cParty.textContent = item.party || "—";
        cParty.title = item.party || "";

        const cWh = row.insertCell();
        cWh.className = "dg-col-warehouse";
        cWh.dataset.dgOptional = "1";
        cWh.textContent = item.warehouse || "—";
        cWh.title = item.warehouse || "";

        const cOrg = row.insertCell();
        cOrg.className = "dg-col-org";
        cOrg.dataset.dgOptional = "1";
        cOrg.textContent = item.organization || "—";
        cOrg.title = item.organization || "";

        const cSum = row.insertCell();
        cSum.className = "dg-col-total dg-align-right";
        cSum.textContent = money.format(item.total);

        row.onclick = () => load(false, item.id);
        frag.append(row);
      }
      tbody.append(frag);
      offset += result.items.length;
      updateFooterStats();
      if (loadedItems.length > 0 && (!activePreviewId || !append)) {
        renderInspector(loadedItems[0]);
      } else if (!loadedItems.length) {
        renderInspector(null);
      }
      if (!offset) {
        status.textContent = "Накладные по выбранным фильтрам не найдены.";
        status.dataset.tone = "empty";
      }
      more.hidden = !result.hasMore;
    } catch (error) {
      if (!controller.signal.aborted) {
        status.textContent = error.message;
        status.dataset.tone = "error";
        more.hidden = true;
      }
    } finally {
      if (pending === controller) {
        more.disabled = false;
        refreshBtn.disabled = false;
      }
    }
  }

  function edit(saved = {}, success = "") {
    pending?.abort();
    clearTimeout(timer);
    dirty = false;
    const model = saved.document ?? { date: localDate(), supplierOrderId: "", incomingNumber: "", incomingDate: "", upd: false,
      comment: "", rows: [], editable: true, operationName: "Поступление от поставщика" };

    const form = node("form", undefined, "dg-shell dg-doc-form doc-form");
    const commands = node("header", undefined, "dg-toolbar dg-doc-toolbar");
    const cmdLeft = node("div", undefined, "dg-toolbar__left");
    const cmdRight = node("div", undefined, "dg-toolbar__right");

    const back = () => {
      if (dirty && !window.confirm("Закрыть накладную без сохранения изменений?")) return;
      dirty = false;
      section.replaceChildren(journal);
      if (stale || !loaded) load();
    };
    const backBtn = node("button", "← К списку", "dg-btn dg-btn--ghost");
    backBtn.type = "button";
    backBtn.onclick = back;

    const docHeading = node("h3", saved.documentId ? `Приходная накладная № ${model.number}` : "Новая приходная накладная", "dg-doc-title");
    const statusPill = node(
      "span",
      saved.documentId ? (model.posted ? "Проведена" : "Не проведена") : "Новый документ",
      saved.documentId ? (model.posted ? "dg-pill dg-pill--posted" : "dg-pill dg-pill--draft") : "dg-pill dg-pill--new",
    );
    cmdLeft.append(backBtn, docHeading, statusPill);
    if (!model.editable) cmdLeft.append(node("span", "Только просмотр", "dg-pill dg-pill--readonly"));

    if (model.editable) {
      for (const action of ["Провести и закрыть", "Записать", "Провести"]) {
        if (model.posted && action === "Записать") continue;
        const submit = node("button", action, action === "Провести и закрыть" ? "dg-btn dg-btn--primary" : "dg-btn dg-btn--outline");
        submit.type = "submit";
        cmdRight.append(submit);
      }
    }
    commands.append(cmdLeft, cmdRight);

    const message = node("div", success, "dg-banner");
    message.setAttribute("role", "status");
    if (success) message.dataset.tone = "success";

    const fields = node("fieldset", undefined, "dg-doc-body");
    fields.disabled = !model.editable;

    const headerWrap = node("div", undefined, "dg-doc-header");
    headerWrap.append(headerFields(true, model));

    const tabStrip = node("div", undefined, "dg-doc-tabs-bar");
    const tabs = node("nav", undefined, "dg-tabs");
    const controls = node("div", undefined, "dg-doc-addbar");
    tabStrip.append(tabs, controls);

    const viewport = node("div", undefined, "dg-scroll dg-doc-scroll");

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

    const tax = row => {
      if (row.total !== undefined) return [row.total, row.tax];
      const base = amount(row.quantity * row.price * (1 - row.discount / 100));
      const rate = row.rate || 0;
      const vat = amount(base * rate / ((model.vatIncluded ? rate : 0) + 100));
      return [amount(base + (model.vatIncluded ? 0 : vat)), vat];
    };
    const totals = () => {
      const sum = model.rows.reduce(([s, v], row) => { const [t, n] = tax(row); return [s + t, v + n]; }, [0, 0]);
      total.textContent = (dirty || !saved.documentId ? "Предварительно · " : "") +
        (model.vat ? "НДС " + money.format(sum[1]) + " ₽   ·   " : "") + "Всего " + money.format(sum[0]) + " ₽";
    };

    let service = false;
    function renderRows() {
      tabs.replaceChildren();
      for (const type of [false, true]) {
        const count = model.rows.filter(row => row.service === type).length;
        const tab = node("button", (type ? "Услуги" : "Товары") + " (" + count + ")", "dg-tab");
        tab.type = "button";
        tab.setAttribute("aria-pressed", String(service === type));
        tab.onclick = () => { service = type; renderRows(); };
        tabs.append(tab);
      }
      const tools = picker({ purchasing: true, model, key: service ? "serviceId" : "productId",
        placeholder: service ? "Добавить услугу" : "Добавить товар по названию, артикулу или штрихкоду ↵", barcode: !service,
        onSelect(item) {
          if (model.rows.length >= 1000) { message.textContent = "Достигнут предел в 1000 строк."; message.dataset.tone = "error"; return; }
          model.rows.push({ service, line: 0, productId: item.id, name: item.name, article: item.article,
            quantity: 1, price: 0, discount: 0 });
          dirty = true;
          renderRows();
          viewport.scrollTop = viewport.scrollHeight;
          viewport.querySelector("tr:last-child input[data-key=price]")?.select();
        } });
      controls.replaceChildren(tools);
      controls.hidden = !model.editable;

      const t = table([
        { label: "Номенклатура" },
        { label: "Артикул", className: "dg-ed-article" },
        { label: "Кол-во", align: "right", className: "dg-ed-num" },
        { label: "Цена", align: "right", className: "dg-ed-num" },
        { label: "Скидка, %", align: "right", className: "dg-ed-num" },
        ...(model.vat ? [{ label: "НДС", align: "right", className: "dg-ed-sum" }] : []),
        { label: "Сумма", align: "right", className: "dg-ed-sum" },
        { label: "Покупатель", className: "dg-ed-buyer" },
        { label: "", align: "center", className: "dg-ed-act" },
      ]);
      const body = t.createTBody();
      const visibleRows = model.rows.filter(line => line.service === service);
      const frag = document.createDocumentFragment();
      for (const row of visibleRows) {
        const tr = document.createElement("tr");
        const cName = tr.insertCell();
        cName.className = "dg-ed-name";
        cName.textContent = row.name;
        cName.title = row.name;

        const cArt = tr.insertCell();
        cArt.className = "dg-ed-article";
        cArt.textContent = row.article || "—";

        for (const key of ["quantity", "price", "discount"]) {
          const el = input("number", row[key], v => {
            row[key] = v === "" ? NaN : Number(v);
            delete row.total;
            update();
          }, true);
          el.dataset.key = key;
          el.className = "dg-cell-input";
          el.setAttribute("aria-label", ({ quantity: "Количество", price: "Цена", discount: "Скидка" })[key]);
          el.step = key === "quantity" ? "0.001" : "0.01";
          el.min = key === "quantity" ? "0.001" : key === "price" ? "0" : "-1000";
          if (key === "discount") el.max = "100";
          const cell = tr.insertCell();
          cell.className = "dg-ed-num dg-cell-has-input";
          cell.append(el);
        }
        const taxCell = model.vat ? tr.insertCell() : null;
        if (taxCell) taxCell.className = "dg-ed-sum dg-align-right";
        const sumCell = tr.insertCell();
        sumCell.className = "dg-ed-sum dg-align-right dg-ed-sum-val";
        const update = () => {
          const [sum, vat] = tax(row);
          sumCell.textContent = Number.isFinite(sum) ? money.format(sum) : "—";
          if (taxCell) taxCell.textContent = row.rate === undefined ? "При записи" : money.format(vat);
        };
        update();

        const cBuyer = tr.insertCell();
        cBuyer.className = "dg-ed-buyer";
        cBuyer.textContent = row.buyer || "";

        const remove = node("button", "×", "dg-row-remove");
        remove.type = "button";
        remove.title = "Удалить строку";
        remove.setAttribute("aria-label", "Удалить " + row.name);
        remove.onclick = () => { model.rows.splice(model.rows.indexOf(row), 1); dirty = true; renderRows(); };
        const cAct = tr.insertCell();
        cAct.className = "dg-ed-act dg-align-center";
        cAct.append(remove);
        frag.append(tr);
      }
      body.append(frag);
      if (!visibleRows.length) {
        const empty = node("div", service ? "В накладной пока нет услуг." : "В накладной пока нет товаров — найдите позицию в строке выше или отсканируйте штрихкод.", "dg-empty-table");
        viewport.replaceChildren(t, empty);
      } else {
        viewport.replaceChildren(t);
      }
      totals();
    }

    fields.append(headerWrap, tabStrip, viewport, footer);
    form.append(commands, message, fields);
    form.oninput = form.onchange = event => {
      if (controls.contains(event.target)) return;
      dirty = true;
      message.textContent = "";
      delete message.dataset.tone;
      if (viewport.contains(event.target)) totals();
    };
    form.onkeydown = event => {
      if (event.key === "Enter" && event.target.tagName === "INPUT") event.preventDefault();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.inert || !model.editable || !event.submitter) return;
      const action = event.submitter.textContent;
      const { date, partyId, contractId, organizationId, warehouseId, supplierOrderId, incomingNumber, incomingDate, comment, upd } = model;
      const rows = model.rows.map(({ service, line, productId, quantity, price, discount }) =>
        ({ service, line, productId, quantity, price, discount }));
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
          date, partyId, contractId, organizationId, warehouseId, supplierOrderId, incomingNumber, incomingDate, comment, upd,
          rows, post: action !== "Записать" });
        stale = true;
        dirty = false;
        if (action === "Провести и закрыть") back();
        else edit(result, result.document.posted ? "Проведено в 1С" : "Записано в 1С");
      } catch (error) {
        form.inert = false;
        message.textContent = error.message;
        message.dataset.tone = "error";
      }
    };
    section.replaceChildren(form);
    renderRows();
  }

  window.addEventListener("beforeunload", event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } });
  return { setActive(name) { if (name === "receipts" && !loaded && !pending && journal.isConnected) load(); } };
}
