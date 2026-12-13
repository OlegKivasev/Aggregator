// ============================================================================
// Supplier Orders Tools: "Выполнить проверку" (Reconciliation)
// and "Добавить из агрегатора" (Import Aggregator Orders into 1C)
// Built on unified 1C UI Kit (onec-ui-kit.js + documents.css)
// ============================================================================

import {
  money,
  qtyFmt,
  localDay,
  formatShortDate,
  node,
  svgIcon,
  ICONS,
  createDataGridTable,
} from "./onec-ui-kit.js?v=dg-kit-1";
import { orderImportPayload } from "./order-copy.js?v=dg-so-1";

const SUPPLIER_LABELS = {
  "part-kom": "PartKOM",
  armtek: "Armtek",
  "forum-auto": "Forum Auto",
  rossko: "Rossko",
  autopiter: "Автопитер",
};

const RECONCILE_STATUS_LABELS = {
  received: "Частично получено",
  cancelled: "Есть отменённое количество",
  shortage: "Меньше у поставщика",
  extra: "Меньше в 1С",
  ambiguous: "Требует уточнения",
};

async function postJson(url, body, signal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || "Не удалось выполнить запрос.");
  return data;
}

// ============================================================================
// 1. "Выполнить проверку" (1C АС_ПроверитьЗаказПоставщику)
// ============================================================================
export function openSupplierOrderReconcileDialog() {
  const dialog = node("dialog", undefined, "dg-confirm-dialog dg-reconcile-dialog");
  const head = node("header", undefined, "dg-confirm-dialog__head");
  const closeBtn = node("button", "×", "dg-confirm-dialog__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  head.append(node("h3", "Сверка заказов поставщикам", "dg-confirm-dialog__title"), closeBtn);

  const toolbar = node("div", undefined, "dg-modal-toolbar");
  const fromInput = document.createElement("input");
  fromInput.type = "date";
  fromInput.value = localDay(-30);
  fromInput.setAttribute("aria-label", "Период с");
  const toInput = document.createElement("input");
  toInput.type = "date";
  toInput.value = localDay(1);
  toInput.setAttribute("aria-label", "Период по");

  const fromLabel = node("label", undefined, "doc-field");
  fromLabel.append(node("span", "С"), fromInput);
  const toLabel = node("label", undefined, "doc-field");
  toLabel.append(node("span", "По"), toInput);

  const presets = node("div", undefined, "dg-presets");
  for (const [days, label] of [[7, "7 дн."], [14, "14 дн."], [30, "30 дн."], [60, "60 дн."]]) {
    const pBtn = node("button", label, "dg-preset");
    pBtn.type = "button";
    pBtn.onclick = () => {
      fromInput.value = localDay(-days);
      toInput.value = localDay(1);
    };
    presets.append(pBtn);
  }

  const runBtn = node("button", undefined, "dg-btn dg-btn--primary");
  runBtn.type = "button";
  runBtn.append(svgIcon(ICONS.checkCircle, "dg-btn__icon"), node("span", "Выполнить проверку"));

  toolbar.append(fromLabel, toLabel, presets, runBtn);

  const summaryBar = node("div", undefined, "dg-modal-summary");
  summaryBar.hidden = true;
  const warnBox = node("div");
  const body = node("div", undefined, "dg-modal-body");
  body.append(node("div", "Выберите период сверки (до 93 дней) и нажмите «Выполнить проверку».", "dg-related-state"));

  const actions = node("footer", undefined, "dg-confirm-dialog__actions");
  const closeFootBtn = node("button", "Закрыть", "dg-btn dg-btn--outline");
  closeFootBtn.type = "button";
  actions.append(closeFootBtn);

  let pendingAbort = null;
  const finish = () => {
    pendingAbort?.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  closeBtn.onclick = finish;
  closeFootBtn.onclick = finish;
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });

  const runCheck = async () => {
    pendingAbort?.abort();
    const ctrl = pendingAbort = new AbortController();
    runBtn.disabled = true;
    summaryBar.hidden = true;
    warnBox.replaceChildren();
    body.replaceChildren(node("div", "Загружаем незавершённые заказы из 1С и сверяем с историей поставщиков…", "dg-related-state"));
    try {
      const data = await postJson("/api/purchasing/supplier-orders/reconcile", {
        from: fromInput.value,
        to: toInput.value,
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;

      summaryBar.hidden = false;
      summaryBar.replaceChildren(
        node("span", `Незавершённых заказов в 1С: ${data.documentCount ?? 0}`),
        node("span", `Период: ${formatShortDate(data.from)} — ${formatShortDate(data.to)}`),
        node("span", `Поставщики: ${(data.sources || []).join(", ") || "нет привязанных"}`),
      );

      for (const w of data.warnings || []) {
        warnBox.append(node("div", w, "dg-modal-warn"));
      }

      const rows = Array.isArray(data.rows) ? data.rows : [];
      if (!rows.length) {
        const okMsg = !(data.sources || []).length
          ? "Нет поставщиков с настроенным соответствием и доступной историей."
          : data.sourcesRead === 0
            ? "Не удалось получить данные поставщиков для сверки."
            : (data.warnings || []).length
              ? "В полученных данных расхождений нет (сверка неполная)."
              : "Расхождений между 1С и поставщиками не обнаружено.";
        body.replaceChildren(node("div", okMsg, "dg-related-state"));
        return;
      }

      const { tableEl, tbody } = createDataGridTable("supplier-orders-reconcile", [
        { key: "status", label: "Результат", width: 156 },
        { key: "supplier", label: "Поставщик", width: 170 },
        { key: "article", label: "Артикул", width: 118 },
        { key: "brand", label: "Бренд", width: 100 },
        { key: "title", label: "Товар" },
        { key: "onec", label: "В 1С", width: 68, align: "right" },
        { key: "remote", label: "У пост.", width: 78, align: "right" },
        { key: "cancelled", label: "Отм.", width: 62, align: "right" },
        { key: "reason", label: "Пояснение", width: 220 },
      ]);
      const frag = document.createDocumentFragment();
      for (const row of rows) {
        const tr = node("tr", undefined, `dg-reconcile-row${row.highlight === "cancelled" ? " is-cancelled" : ""}`);
        const statusLabel = RECONCILE_STATUS_LABELS[row.status] || "Требует уточнения";
        const remoteQty = row.possible > row.confirmed
          ? `${qtyFmt.format(row.confirmed)}–${qtyFmt.format(row.possible)}`
          : qtyFmt.format(row.confirmed ?? 0);
        const cells = [
          [statusLabel, ""],
          [row.supplier || "—", ""],
          [row.article || "—", ""],
          [row.brand || "—", ""],
          [row.title || "—", ""],
          [qtyFmt.format(row.onec ?? 0), "dg-align-right"],
          [remoteQty, "dg-align-right"],
          [qtyFmt.format(row.cancelled ?? 0), "dg-align-right"],
          [row.reason || "", ""],
        ];
        for (const [txt, cls] of cells) {
          const td = node("td", txt, cls);
          td.title = txt;
          tr.append(td);
        }
        frag.append(tr);
      }
      tbody.append(frag);
      body.replaceChildren(tableEl);
    } catch (error) {
      if (!ctrl.signal.aborted) {
        body.replaceChildren(node("div", error?.message || "Не удалось выполнить сверку.", "dg-related-state is-error"));
      }
    } finally {
      if (pendingAbort === ctrl) pendingAbort = null;
      runBtn.disabled = false;
    }
  };

  runBtn.onclick = () => void runCheck();
  dialog.append(head, toolbar, summaryBar, warnBox, body, actions);
  document.body.append(dialog);
  dialog.showModal();
  void runCheck();
}

// ============================================================================
// 2. "Добавить из агрегатора" (1C АС_ИмпортЗаказаПоставщику)
// ============================================================================
export function openImportFromAggregatorDialog({ onImported } = {}) {
  const dialog = node("dialog", undefined, "dg-confirm-dialog dg-import-dialog");
  const head = node("header", undefined, "dg-confirm-dialog__head");
  const closeBtn = node("button", "×", "dg-confirm-dialog__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  head.append(node("h3", "Добавить заказы из агрегатора в 1С", "dg-confirm-dialog__title"), closeBtn);

  const toolbar = node("div", undefined, "dg-modal-toolbar");
  const modeTabs = node("div", undefined, "dg-import-tabs");
  const tabHistory = node("button", "Из истории заказов", "dg-import-tab is-active");
  tabHistory.type = "button";
  const tabJson = node("button", "Вставить JSON из буфера", "dg-import-tab");
  tabJson.type = "button";
  modeTabs.append(tabHistory, tabJson);

  const histFromInput = document.createElement("input");
  histFromInput.type = "date";
  histFromInput.value = localDay(-14);
  const histToInput = document.createElement("input");
  histToInput.type = "date";
  histToInput.value = localDay(0);
  const loadHistBtn = node("button", "Загрузить историю", "dg-btn dg-btn--ghost");
  loadHistBtn.type = "button";
  const histControls = node("div", undefined, "dg-toolbar__left");
  histControls.append(node("span", "С:"), histFromInput, node("span", "По:"), histToInput, loadHistBtn);

  toolbar.append(modeTabs, histControls);

  const banner = node("div", "", "dg-banner");
  const body = node("div", undefined, "dg-modal-body");
  const actions = node("footer", undefined, "dg-confirm-dialog__actions");
  const backBtn = node("button", "← Назад к выбору", "dg-btn dg-btn--outline");
  backBtn.type = "button";
  backBtn.hidden = true;
  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
  cancelBtn.type = "button";
  const primaryBtn = node("button", "Подобрать товары в 1С →", "dg-btn dg-btn--primary");
  primaryBtn.type = "button";
  actions.append(backBtn, cancelBtn, primaryBtn);

  let mode = "history"; // "history" | "json"
  let step = "select"; // "select" | "preview"
  let historyEntries = []; // { key, supplier, counterpartyId, counterpartyName, order, payload, imported, selected }
  let preparedOrders = [];
  let pendingAbort = null;
  let jsonDraft = "";

  const finish = () => {
    pendingAbort?.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  closeBtn.onclick = finish;
  cancelBtn.onclick = finish;
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });

  const setBanner = (msg, tone = "") => {
    banner.textContent = msg || "";
    if (tone) banner.dataset.tone = tone;
    else delete banner.dataset.tone;
  };

  function renderSelectStep() {
    step = "select";
    toolbar.hidden = false;
    backBtn.hidden = true;
    histControls.hidden = mode !== "history";
    tabHistory.classList.toggle("is-active", mode === "history");
    tabJson.classList.toggle("is-active", mode === "json");
    primaryBtn.textContent = "Подобрать товары в 1С →";

    if (mode === "json") {
      const wrap = node("div", undefined, "dg-import-json-wrap");
      const hint = node("div", "Вставьте JSON заказа (скопированный кнопкой «В 1С» из истории заказов) или нажмите «Вставить из буфера».", "dg-inspector__empty");
      const pasteBtn = node("button", "Вставить из буфера обмена", "dg-btn dg-btn--outline");
      pasteBtn.type = "button";
      pasteBtn.style.width = "fit-content";
      const area = document.createElement("textarea");
      area.className = "dg-import-json-area";
      area.placeholder = '{"format":"aggregator.supplier-order", ...}';
      area.value = jsonDraft;
      area.oninput = () => { jsonDraft = area.value; primaryBtn.disabled = !jsonDraft.trim(); };
      pasteBtn.onclick = async () => {
        try {
          const text = await navigator.clipboard.readText();
          area.value = jsonDraft = text || "";
          primaryBtn.disabled = !jsonDraft.trim();
        } catch {
          setBanner("Браузер не дал доступ к буферу — вставьте текст через Ctrl+V.", "error");
        }
      };
      primaryBtn.disabled = !jsonDraft.trim();
      wrap.append(hint, pasteBtn, area);
      body.replaceChildren(wrap);
      return;
    }

    if (!historyEntries.length) {
      primaryBtn.disabled = true;
      body.replaceChildren(node("div", "Заказы за выбранный период не найдены или не настроены привязки поставщиков к контрагентам 1С.", "dg-related-state"));
      return;
    }

    const { tableEl, tbody } = createDataGridTable("supplier-orders-import-select", [
      { key: "sel", label: "✓", width: 38, align: "center", resizable: false },
      { key: "supplier", label: "Поставщик", width: 190 },
      { key: "date", label: "Дата", width: 100 },
      { key: "number", label: "Номер заказа", width: 145 },
      { key: "items", label: "Позиции" },
      { key: "sum", label: "Сумма", width: 112, align: "right" },
      { key: "status", label: "В 1С", width: 104, align: "center" },
    ]);
    const frag = document.createDocumentFragment();
    const updatePrimary = () => {
      const count = historyEntries.filter((e) => e.selected && !e.imported).length;
      primaryBtn.disabled = count === 0;
      primaryBtn.textContent = count > 0 ? `Подобрать товары в 1С (${count}) →` : "Подобрать товары в 1С →";
    };
    for (const entry of historyEntries) {
      const tr = node("tr", undefined, "dg-row");
      const chkTd = node("td", undefined, "dg-align-center");
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = entry.selected && !entry.imported;
      chk.disabled = entry.imported;
      chk.onchange = () => { entry.selected = chk.checked; updatePrimary(); };
      chkTd.append(chk);

      const sumVal = entry.order.items.reduce((acc, it) => acc + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
      const previewText = entry.order.items.slice(0, 2).map((it) => `${it.article} (${it.quantity} шт.)`).join(", ")
        + (entry.order.items.length > 2 ? ` + ещё ${entry.order.items.length - 2}` : "");
      const statusTd = node("td", undefined, "dg-align-center");
      statusTd.append(node("span", entry.imported ? "Уже в 1С" : "Новый", `dg-import-badge ${entry.imported ? "is-done" : "is-new"}`));

      tr.append(
        chkTd,
        node("td", `${SUPPLIER_LABELS[entry.supplier] || entry.supplier} · ${entry.counterpartyName}`),
        node("td", formatShortDate(entry.order.date)),
        node("td", entry.order.number || "—"),
        node("td", previewText),
        node("td", `${money.format(sumVal)} ₽`, "dg-align-right"),
        statusTd,
      );
      tr.onclick = (e) => {
        if (e.target.tagName === "INPUT" || entry.imported) return;
        chk.checked = !chk.checked;
        entry.selected = chk.checked;
        updatePrimary();
      };
      frag.append(tr);
    }
    tbody.append(frag);
    body.replaceChildren(tableEl);
    updatePrimary();
  }

  async function loadAggregatorHistory() {
    pendingAbort?.abort();
    const ctrl = pendingAbort = new AbortController();
    loadHistBtn.disabled = true;
    primaryBtn.disabled = true;
    setBanner("Загружаем историю заказов поставщиков из агрегатора…", "loading");
    body.replaceChildren(node("div", "Загрузка истории заказов…", "dg-related-state"));
    try {
      const cpRes = await fetch("/api/order-history/counterparties", { signal: ctrl.signal });
      const cpJson = await cpRes.json().catch(() => null);
      if (!cpRes.ok) throw new Error(cpJson?.message || "Не удалось получить привязки контрагентов.");
      const mappings = Array.isArray(cpJson?.counterparties) ? cpJson.counterparties : [];
      if (!mappings.length) {
        historyEntries = [];
        setBanner("Настройте соответствие поставщиков и контрагентов 1С в настройках истории заказов.", "error");
        renderSelectStep();
        return;
      }

      const from = histFromInput.value;
      const to = histToInput.value;
      const results = await Promise.allSettled(mappings.map(async (m) => {
        const qs = new URLSearchParams();
        if (m.supplier === "armtek" || m.supplier === "autopiter" || m.supplier === "rossko") {
          if (from) qs.set("from", from);
          if (to) qs.set("to", to);
        }
        const res = await fetch(`/api/order-history/${m.supplier}${qs.size ? `?${qs}` : ""}`, { signal: ctrl.signal });
        const data = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(data?.orders)) return [];
        const filtered = data.orders.filter((o) => {
          const day = (o.date || "").slice(0, 10);
          if (from && day && day < from) return false;
          if (to && day && day > to) return false;
          return Array.isArray(o.items) && o.items.length > 0;
        });
        return Promise.all(filtered.map(async (order) => {
          const payload = await orderImportPayload(order, m.supplier, m.id);
          return {
            key: payload.id,
            supplier: m.supplier,
            counterpartyId: m.id,
            counterpartyName: m.name,
            order,
            payload,
            imported: false,
            selected: false,
          };
        }));
      }));
      if (ctrl.signal.aborted) return;

      const flat = [];
      const seenIds = new Set();
      for (const r of results) {
        if (r.status !== "fulfilled") continue;
        for (const item of r.value) {
          if (seenIds.has(item.key)) continue;
          seenIds.add(item.key);
          flat.push(item);
        }
      }
      flat.sort((a, b) => (b.order.date || "").localeCompare(a.order.date || ""));

      if (flat.length) {
        const chkRes = await postJson("/api/order-history/imported-orders/check", { ids: flat.map((x) => x.key) }, ctrl.signal).catch(() => null);
        const importedSet = new Set(Array.isArray(chkRes?.importedIds) ? chkRes.importedIds : []);
        for (const entry of flat) {
          entry.imported = importedSet.has(entry.key);
          entry.selected = !entry.imported;
        }
      }
      historyEntries = flat;
      setBanner("");
      renderSelectStep();
    } catch (error) {
      if (!ctrl.signal.aborted) {
        setBanner(error?.message || "Не удалось загрузить историю заказов.", "error");
        body.replaceChildren(node("div", error?.message || "Ошибка загрузки.", "dg-related-state is-error"));
      }
    } finally {
      if (pendingAbort === ctrl) pendingAbort = null;
      loadHistBtn.disabled = false;
    }
  }

  function parseJsonOrders(rawText) {
    let parsed;
    try { parsed = JSON.parse(rawText); } catch {
      throw new Error("Некорректный JSON. Скопируйте заказ кнопкой «В 1С».");
    }
    if (!parsed || typeof parsed !== "object") throw new Error("Некорректный формат заказа.");
    if (parsed.format === "aggregator.supplier-order") return [parsed];
    if (parsed.format === "aggregator.supplier-orders" && Array.isArray(parsed.orders)) return parsed.orders;
    throw new Error("Вставленный текст не содержит маркер заказа агрегатора.");
  }

  function renderPreviewStep() {
    step = "preview";
    toolbar.hidden = true;
    backBtn.hidden = false;
    primaryBtn.textContent = `Создать и провести в 1С (${preparedOrders.length})`;
    primaryBtn.disabled = preparedOrders.length === 0;

    if (!preparedOrders.length) {
      body.replaceChildren(node("div", "Все выбранные заказы уже созданы в 1С.", "dg-related-state"));
      return;
    }

    const frag = document.createDocumentFragment();
    for (const ord of preparedOrders) {
      ord.customerOrderId = ord.customerOrderId || "";
      ord.customerOrderLabel = ord.customerOrderLabel || "";
      const card = node("section", undefined, "dg-import-order-card");
      const cardHead = node("div", undefined, "dg-import-order-card__head");
      const titleWrap = node("div");
      titleWrap.append(
        node("strong", `${ord.counterpartyName || ord.supplier} · № ${ord.sourceOrderNumber || ord.number}`),
        ...(ord.fixedReturnDays > 0 ? [node("span", ` (возврат фикс.: ${ord.fixedReturnDays} дн.)`, "dg-inspector__empty")] : []),
      );

      // Customer Order / Work Order picker for linking & blue price auto-transfer
      const orderPickWrap = node("div", undefined, "doc-picker");
      orderPickWrap.style.minWidth = "270px";
      const orderInput = document.createElement("input");
      orderInput.type = "search";
      orderInput.placeholder = "Привязать к З-Н / заказу покупателя (необязательно)";
      orderInput.value = ord.customerOrderLabel;
      const orderList = node("div", undefined, "doc-choices");
      orderList.hidden = true;
      let pickTimer = null;
      const searchOrders = async () => {
        orderList.hidden = false;
        orderList.textContent = "Поиск…";
        try {
          const data = await postJson("/api/purchasing/documents", {
            operation: "lookup",
            field: "supplierOrderId",
            partyId: "",
            query: orderInput.value.trim(),
            date: `${localDay(0)}T00:00:00`,
            barcode: false,
          });
          const items = Array.isArray(data?.items) ? data.items : [];
          orderList.replaceChildren(...items.map((it) => {
            const btn = node("button", it.name, "btn");
            btn.type = "button";
            btn.onmousedown = (e) => e.preventDefault();
            btn.onclick = () => {
              ord.customerOrderId = it.id;
              ord.customerOrderLabel = it.name;
              orderInput.value = it.name;
              orderList.hidden = true;
            };
            return btn;
          }));
          if (!items.length) orderList.textContent = "Незавершённые заказы не найдены";
        } catch (err) {
          orderList.textContent = err?.message || "Ошибка поиска";
        }
      };
      orderInput.onfocus = () => void searchOrders();
      orderInput.oninput = () => {
        ord.customerOrderId = "";
        ord.customerOrderLabel = "";
        clearTimeout(pickTimer);
        pickTimer = setTimeout(() => void searchOrders(), 250);
      };
      orderPickWrap.onfocusout = (e) => { if (!orderPickWrap.contains(e.relatedTarget)) orderList.hidden = true; };
      orderPickWrap.append(orderInput, orderList);

      cardHead.append(titleWrap, orderPickWrap);

      const { tableEl, tbody } = createDataGridTable("supplier-orders-import-preview", [
        { key: "match", label: "Номенклатура 1С", width: 112 },
        { key: "name", label: "Наименование" },
        { key: "article", label: "Артикул", width: 116 },
        { key: "brand", label: "Бренд", width: 92 },
        { key: "qty", label: "Кол-во", width: 66, align: "right" },
        { key: "price", label: "Цена", width: 88, align: "right" },
        { key: "ret", label: "В-т", width: 58, align: "right" },
        { key: "deliv", label: "Поступление", width: 114 },
      ]);
      for (const item of ord.items || []) {
        item.name = item.matchedName || item.title || "";
        const tr = node("tr");
        const badgeTd = node("td");
        badgeTd.append(node("span", item.found ? "Найден в 1С" : "Создастся", `dg-import-badge ${item.found ? "is-found" : "is-new"}`));

        const nameTd = node("td");
        const nameInp = document.createElement("input");
        nameInp.type = "text";
        nameInp.value = item.name;
        nameInp.style.width = "100%";
        nameInp.disabled = Boolean(item.found);
        nameInp.oninput = () => { item.name = nameInp.value; };
        nameTd.append(nameInp);

        const retTd = node("td", undefined, "dg-align-right");
        const retInp = document.createElement("input");
        retInp.type = "number";
        retInp.min = "0";
        retInp.max = "9999";
        retInp.value = String(item.returnDays ?? 14);
        retInp.disabled = ord.fixedReturnDays > 0;
        retInp.style.width = "50px";
        retInp.oninput = () => { item.returnDays = Math.max(0, Math.trunc(Number(retInp.value) || 0)); };
        retTd.append(retInp);

        const dateTd = node("td");
        const dateInp = document.createElement("input");
        dateInp.type = "date";
        dateInp.value = item.deliveryDate || localDay(0);
        dateInp.oninput = () => { item.deliveryDate = dateInp.value; };
        dateTd.append(dateInp);

        tr.append(
          badgeTd,
          nameTd,
          node("td", item.article || "—"),
          node("td", item.brand || "—"),
          node("td", qtyFmt.format(item.quantity), "dg-align-right"),
          node("td", money.format(item.price || 0), "dg-align-right"),
          retTd,
          dateTd,
        );
        tbody.append(tr);
      }
      card.append(cardHead, tableEl);
      frag.append(card);
    }
    body.replaceChildren(frag);
  }

  async function runPrepare() {
    let ordersToSend;
    try {
      ordersToSend = mode === "json"
        ? parseJsonOrders(jsonDraft.trim())
        : historyEntries.filter((e) => e.selected && !e.imported).map((e) => e.payload);
    } catch (err) {
      setBanner(err.message, "error");
      return;
    }
    if (!ordersToSend.length) {
      setBanner("Выберите хотя бы один заказ для переноса.", "error");
      return;
    }
    pendingAbort?.abort();
    const ctrl = pendingAbort = new AbortController();
    primaryBtn.disabled = true;
    setBanner("Подбираем номенклатуру и проверяем заказы в 1С…", "loading");
    try {
      const res = await postJson("/api/purchasing/supplier-orders/import/prepare", {
        orders: ordersToSend.map((o) => ({
          id: o.id,
          number: o.number || "",
          sourceOrderNumber: o.sourceOrderNumber || o.number || "",
          supplier: o.supplier || "",
          counterpartyId: o.counterpartyId,
          items: (o.items || []).map((it) => ({
            article: it.article,
            brand: it.brand || "",
            title: it.title || "",
            quantity: Number(it.quantity),
            price: Number(it.price) || 0,
            deliveryDate: it.deliveryDate || "",
            returnDays: it.returnDays ?? 14,
          })),
        })),
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      preparedOrders = Array.isArray(res.orders) ? res.orders : [];
      const skipped = Array.isArray(res.alreadyCreatedIds) ? res.alreadyCreatedIds.length : 0;
      setBanner(skipped > 0 ? `Пропущено уже созданных в 1С заказов: ${skipped}.` : "", skipped > 0 ? "success" : "");
      renderPreviewStep();
    } catch (error) {
      if (!ctrl.signal.aborted) {
        setBanner(error?.message || "Не удалось подготовить импорт в 1С.", "error");
        primaryBtn.disabled = false;
      }
    } finally {
      if (pendingAbort === ctrl) pendingAbort = null;
    }
  }

  async function runCommit() {
    if (!preparedOrders.length) return;
    pendingAbort?.abort();
    const ctrl = pendingAbort = new AbortController();
    primaryBtn.disabled = backBtn.disabled = true;
    setBanner("Создаём и проводим заказы поставщикам в 1С…", "loading");
    try {
      const res = await postJson("/api/purchasing/supplier-orders/import/commit", {
        orders: preparedOrders.map((ord) => ({
          id: ord.id,
          number: ord.number || "",
          sourceOrderNumber: ord.sourceOrderNumber || ord.number || "",
          supplier: ord.supplier || "",
          counterpartyId: ord.counterpartyId,
          customerOrderId: ord.customerOrderId || "",
          items: (ord.items || []).map((it) => ({
            article: it.article,
            brand: it.brand || "",
            title: it.title || "",
            name: it.name || it.matchedName || it.title || "",
            productId: it.productId || "",
            quantity: Number(it.quantity),
            price: Number(it.price) || 0,
            deliveryDate: it.deliveryDate || "",
            returnDays: Number(it.returnDays) || 14,
          })),
        })),
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const createdCount = Array.isArray(res.created) ? res.created.length : 0;
      onImported?.({ created: res.created || [], alreadyExistedCount: res.alreadyExistedCount || 0 });
      finish();
      if (createdCount === 0 && res.alreadyExistedCount > 0) return;
    } catch (error) {
      if (!ctrl.signal.aborted) {
        setBanner(error?.message || "Не удалось создать заказы в 1С.", "error");
        primaryBtn.disabled = backBtn.disabled = false;
      }
    } finally {
      if (pendingAbort === ctrl) pendingAbort = null;
    }
  }

  tabHistory.onclick = () => { if (mode !== "history") { mode = "history"; renderSelectStep(); } };
  tabJson.onclick = () => { if (mode !== "json") { mode = "json"; renderSelectStep(); } };
  loadHistBtn.onclick = () => void loadAggregatorHistory();
  backBtn.onclick = () => { setBanner(""); renderSelectStep(); };
  primaryBtn.onclick = () => {
    if (step === "select") void runPrepare();
    else void runCommit();
  };

  dialog.append(head, toolbar, banner, body, actions);
  document.body.append(dialog);
  dialog.showModal();
  void loadAggregatorHistory();
}
