const money = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const localDate = () => {
  const now = new Date();
  return new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
};
const node = (tag, text, className) => {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
};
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
  const grid = node("div", undefined, "doc-grid");
  const date = input("datetime-local", model.date, v => { model.date = v.length === 16 ? v + ":00" : v; }, true);
  date.step = 1;
  grid.append(field("Дата", date));
  const links = {};
  const add = (key, label, required = true) => {
    const control = picker({ purchasing, model, key, required });
    links[key] = control.querySelector("input");
    grid.append(field(label, control));
  };
  add("partyId", purchasing ? "Поставщик" : "Покупатель");
  add("contractId", "Договор");
  add("organizationId", "Организация");
  add("warehouseId", "Склад");
  if (purchasing) {
    add("supplierOrderId", "Заказ поставщику", false);
    grid.append(field("Входящий номер", input("text", model.incomingNumber, v => model.incomingNumber = v)),
      field("Дата входящего документа", input("date", model.incomingDate, v => model.incomingDate = v)));
  } else {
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

function table(columns) {
  const el = node("table", undefined, "doc-table");
  const head = el.createTHead().insertRow();
  for (const title of columns) head.append(node("th", title));
  return el;
}
const amount = value => Math.round(value * 100) / 100;
export function bootstrapReceipts(section) {
  const journal = node("div", undefined, "doc-journal");
  const toolbar = node("header", undefined, "doc-bar");
  const list = table(["Дата", "№ вх. документа", "Номер", "Поставщик / покупатель", "Склад", "Организация", "Сумма"]);
  const scroll = node("div", undefined, "doc-scroll");
  scroll.append(list);
  const filters = node("aside", undefined, "doc-filters");
  const grid = node("div", undefined, "doc-journal-grid");
  grid.append(scroll, filters);
  const status = node("div", "", "doc-feedback");
  status.setAttribute("role", "status");
  const query = { query: "", warehouse: "", organization: "", from: "", to: "", posted: "" };
  let loaded = false, pending, timer, offset = 0, dirty = false, stale = false;
  const more = button("Показать ещё", () => load(true));
  more.hidden = true;
  const search = input("search", "", value => { query.query = value; schedule(); });
  search.placeholder = "Номер или поставщик";
  toolbar.append(node("h3", "Приходные накладные"), button("Создать", () => edit(), true), search, button("Обновить", () => load()));
  const schedule = () => { clearTimeout(timer); pending?.abort(); timer = setTimeout(load, 350); };
  for (const [key, label, type] of [["from", "Период с", "date"], ["to", "По", "date"], ["warehouse", "Склад", "search"], ["organization", "Организация", "search"]]) {
    filters.append(field(label, input(type, "", value => { query[key] = value; schedule(); })));
  }
  const posted = node("select");
  posted.append(new Option("Все документы", ""), new Option("Проведённые", "yes"), new Option("Непроведённые", "no"));
  posted.onchange = () => { query.posted = posted.value; load(); };
  filters.append(field("Проведение", posted), button("Сбросить фильтры", () => {
    for (const key in query) query[key] = "";
    journal.querySelectorAll("input,select").forEach(el => el.value = "");
    load();
  }));
  journal.append(toolbar, status, grid, more);
  section.append(journal);
  const tbody = list.createTBody();
  async function load(append = false, documentId = "") {
    clearTimeout(timer);
    pending?.abort();
    const controller = pending = new AbortController();
    status.textContent = "Загрузка из 1С…";
    more.disabled = true;
    try {
      const result = await api(true, documentId ? { operation: "get", documentId } :
        { operation: "list", ...query, offset: append ? offset : 0 }, controller.signal);
      if (controller.signal.aborted) return;
      status.textContent = "";
      if (documentId) { edit(result); return; }
      loaded = true;
      stale = false;
      if (!append) { tbody.replaceChildren(); offset = 0; scroll.scrollTop = 0; }
      for (const item of result.items) {
        const row = tbody.insertRow();
        row.tabIndex = 0;
        row.title = item.posted ? "Проведена" : "Не проведена";
        const date = item.date.slice(0, 10).split("-").reverse().join(".");
        for (const text of [(item.posted ? "✓ " : "○ ") + date, item.incomingNumber, item.number,
          item.party, item.warehouse, item.organization, money.format(item.total)]) row.insertCell().textContent = text;
        row.onclick = () => load(false, item.id);
        row.onkeydown = event => { if (event.key === "Enter") row.click(); };
      }
      offset += result.items.length;
      if (!offset) status.textContent = "Накладные не найдены";
      more.hidden = !result.hasMore;
    } catch (error) {
      if (!controller.signal.aborted) { status.textContent = error.message; more.hidden = true; }
    } finally { if (pending === controller) more.disabled = false; }
  }
  function edit(saved = {}, success = "") {
    pending?.abort();
    clearTimeout(timer);
    dirty = false;
    const model = saved.document ?? { date: localDate(), supplierOrderId: "", incomingNumber: "", incomingDate: "", upd: false,
      comment: "", rows: [], editable: true, operationName: "Поступление от поставщика" };
    const form = node("form", undefined, "doc-form");
    const commands = node("header", undefined, "doc-bar");
    const back = () => {
      if (dirty && !window.confirm("Закрыть накладную без сохранения изменений?")) return;
      dirty = false;
      section.replaceChildren(journal);
      if (stale || !loaded) load();
    };
    const message = node("div", success, "doc-feedback");
    message.setAttribute("role", "status");
    commands.append(button("← К списку", back), node("h3", saved.documentId ? "Приходная накладная № " + model.number : "Новая приходная накладная"));
    const fields = node("fieldset");
    fields.disabled = !model.editable;
    const controls = node("div", undefined, "doc-bar");
    const tabs = node("nav", undefined, "doc-links");
    const viewport = node("div", undefined, "doc-scroll");
    const footer = node("footer", undefined, "doc-bar");
    const total = node("strong");
    const upd = input("checkbox", "", () => model.upd = upd.checked);
    upd.checked = model.upd;
    footer.append(field("Комментарий", input("text", model.comment, value => model.comment = value)), field("УПД", upd), total);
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
        const tab = button((type ? "Услуги" : "Товары") + " (" + count + ")", () => { service = type; renderRows(); });
        tab.setAttribute("aria-pressed", String(service === type));
        tabs.append(tab);
      }
      const tools = picker({ purchasing: true, model, key: service ? "serviceId" : "productId",
        placeholder: service ? "Добавить услугу" : "Добавить товар по названию, артикулу или штрихкоду ↵", barcode: !service,
        onSelect(item) {
          if (model.rows.length >= 1000) { message.textContent = "Достигнут предел в 1000 строк."; return; }
          model.rows.push({ service, line: 0, productId: item.id, name: item.name, article: item.article,
            quantity: 1, price: 0, discount: 0 });
          dirty = true;
          renderRows();
          viewport.scrollTop = viewport.scrollHeight;
          viewport.querySelector("tr:last-child input[data-key=price]")?.select();
        } });
      controls.replaceChildren(tools);
      controls.hidden = !model.editable;
      const t = table(["Номенклатура", "Артикул", "Кол-во", "Цена", "Скидка, %", ...(model.vat ? ["НДС"] : []), "Сумма", "Покупатель", ""]);
      const body = t.createTBody();
      for (const row of model.rows.filter(line => line.service === service)) {
        const tr = body.insertRow();
        tr.insertCell().textContent = row.name;
        tr.insertCell().textContent = row.article;
        for (const key of ["quantity", "price", "discount"]) {
          const el = input("number", row[key], v => {
            row[key] = v === "" ? NaN : Number(v);
            delete row.total;
            update();
          }, true);
          el.dataset.key = key;
          el.setAttribute("aria-label", ({ quantity: "Количество", price: "Цена", discount: "Скидка" })[key]);
          el.step = key === "quantity" ? "0.001" : "0.01";
          el.min = key === "quantity" ? "0.001" : key === "price" ? "0" : "-1000";
          if (key === "discount") el.max = "100";
          tr.insertCell().append(el);
        }
        const taxCell = model.vat ? tr.insertCell() : null;
        const sumCell = tr.insertCell();
        const update = () => {
          const [sum, vat] = tax(row);
          sumCell.textContent = Number.isFinite(sum) ? money.format(sum) : "—";
          if (taxCell) taxCell.textContent = row.rate === undefined ? "При записи" : money.format(vat);
        };
        update();
        tr.insertCell().textContent = row.buyer || "";
        const remove = button("×", () => { model.rows.splice(model.rows.indexOf(row), 1); dirty = true; renderRows(); });
        remove.setAttribute("aria-label", "Удалить " + row.name);
        tr.insertCell().append(remove);
      }
      viewport.replaceChildren(t);
      totals();
    }
    fields.append(headerFields(true, model), node("small", model.operationName +
      (model.posted ? " · Проведена" : " · Не проведена") + (!model.editable ? " · Только просмотр" : "")), tabs, controls, viewport, footer);
    if (model.editable) {
      for (const action of ["Провести и закрыть", "Записать", "Провести"]) {
        if (model.posted && action === "Записать") continue;
        const submit = button(action, null, action === "Провести и закрыть");
        submit.type = "submit";
        commands.append(submit);
      }
    }
    form.append(commands, message, fields);
    form.oninput = form.onchange = event => {
      if (controls.contains(event.target)) return;
      dirty = true;
      message.textContent = "";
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
        message.textContent = "Проверьте количество, цену и скидку в товарах и услугах."; return;
      }
      if (action !== "Записать" && !rows.length) { message.textContent = "Добавьте товары или услуги."; return; }
      form.inert = true;
      message.textContent = "Сохранение в 1С…";
      try {
        const result = await api(true, { operation: "save", documentId: saved.documentId || "", version: saved.version || "",
          date, partyId, contractId, organizationId, warehouseId, supplierOrderId, incomingNumber, incomingDate, comment, upd,
          rows, post: action !== "Записать" });
        stale = true;
        dirty = false;
        if (action === "Провести и закрыть") back();
        else edit(result, result.document.posted ? "Проведено в 1С" : "Записано в 1С");
      } catch (error) { form.inert = false; message.textContent = error.message; }
    };
    section.replaceChildren(form);
    renderRows();
  }
  window.addEventListener("beforeunload", event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } });
  return { setActive(name) { if (name === "receipts" && !loaded && !pending && journal.isConnected) load(); } };
}
