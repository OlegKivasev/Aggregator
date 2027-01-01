import { createPartCardBlock } from "./product-card-lookup.js";

const endpoint = "/api/personnel/gross-profit";

const moneyFormatter = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  maximumFractionDigits: 0,
});
const exactMoneyFormatter = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const quantityFormatter = new Intl.NumberFormat("ru-RU", {
  maximumFractionDigits: 3,
});
const percentFormatter = new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const integerFormatter = new Intl.NumberFormat("ru-RU", {
  maximumFractionDigits: 0,
});

function formatMoney(value, exact = false) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const formatter = exact || Math.abs(value % 1) > 0.004 ? exactMoneyFormatter : moneyFormatter;
  return formatter.format(value);
}

function formatDateInput(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDisplayDate(iso) {
  if (!iso || iso.length < 10) return "—";
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}

function currentMonthRange(now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { from: formatDateInput(from), to: formatDateInput(to) };
}

function previousMonthRange(now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const to = new Date(now.getFullYear(), now.getMonth(), 0);
  return { from: formatDateInput(from), to: formatDateInput(to) };
}

function currentQuarterRange(now = new Date()) {
  const startMonth = Math.floor(now.getMonth() / 3) * 3;
  const from = new Date(now.getFullYear(), startMonth, 1);
  const to = new Date(now.getFullYear(), startMonth + 3, 0);
  return { from: formatDateInput(from), to: formatDateInput(to) };
}

function clientTypeLabel(type) {
  if (type === "individual") return "Физ. лица";
  if (type === "legal") return "Юр. лица";
  return "Все клиенты";
}

function documentKindLabel(kind) {
  if (kind === "workOrder") return "Заказ-наряд";
  if (kind === "retail") return "Розница";
  return "Заказ";
}

function pluralEmployees(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} сотрудник`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} сотрудника`;
  return `${count} сотрудников`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function parseCarFromClientName(name) {
  const clean = typeof name === "string" ? name.trim() : "";
  if (!clean || !clean.includes("|")) {
    return { brand: "", model: "", plate: "" };
  }
  const [leftRaw, ...rightParts] = clean.split("|");
  const plate = rightParts.join("|").trim();
  const left = leftRaw.trim();
  if (!left) {
    return { brand: "", model: "", plate };
  }
  const spaceIdx = left.indexOf(" ");
  if (spaceIdx === -1) {
    return { brand: left, model: "", plate };
  }
  return {
    brand: left.slice(0, spaceIdx).trim(),
    model: left.slice(spaceIdx + 1).trim(),
    plate,
  };
}

function normalizePhoneHref(phone) {
  if (!phone) return "";
  const cleaned = phone.replace(/[^\d+]/g, "");
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < 5) return "";
  return cleaned.startsWith("+") ? `tel:${cleaned}` : `tel:${digits}`;
}

function prepareClientRow(raw) {
  const name = (raw.name || "").trim();
  let brand = (raw.brand || "").trim();
  let model = (raw.model || "").trim();
  let plate = (raw.plate || "").trim();
  const phone = (raw.phone || "").trim();

  if (!brand && !model && !plate && name.includes("|")) {
    const parsed = parseCarFromClientName(name);
    brand = parsed.brand;
    model = parsed.model;
    plate = parsed.plate;
  }

  const fallbackName = !brand && !model ? name : "";
  const phoneDigits = phone.replace(/\D+/g, "");
  const haystack = `${brand} ${model} ${plate} ${phone} ${name}`.toLocaleLowerCase("ru-RU");

  return {
    id: raw.id || name,
    name,
    clientType: raw.clientType === "legal" ? "legal" : "individual",
    brand,
    model,
    plate,
    phone,
    phoneDigits,
    fallbackName,
    haystack,
  };
}

function buildWorkOrders(payload) {
  const grouped = new Map();
  for (const item of payload.items || []) {
    if (item.documentKind !== "workOrder" && item.documentKind !== "order") continue;
    const key = (item.documentName || "").trim() || `${item.documentKind}|${item.date}|${item.clientName}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        date: item.date,
        documentName: item.documentName || (item.documentKind === "workOrder" ? "Заказ-наряд" : "Заказ покупателя"),
        documentKind: item.documentKind,
        clientName: item.clientName || "Розничный покупатель",
        clientType: item.clientType === "legal" ? "legal" : "individual",
        paymentMode: item.paymentMode || null,
        items: [],
        itemsCount: 0,
        quantity: 0,
        purchaseAmount: 0,
        retailAmount: 0,
        grossProfit: 0,
      };
      grouped.set(key, entry);
    }
    if (item.date > entry.date) entry.date = item.date;
    if (item.paymentMode === "card") entry.paymentMode = "card";
    else if (!entry.paymentMode && item.paymentMode) entry.paymentMode = item.paymentMode;
    entry.items.push({
      productId: item.productId || "",
      productName: item.productName || "Товар",
      article: item.article || "",
      quantity: item.quantity,
      retailPrice: item.retailPrice,
      retailAmount: item.retailAmount,
      purchasePrice: item.purchasePrice,
      purchaseAmount: item.purchaseAmount,
      grossProfit: item.grossProfit,
      sellerName: item.sellerName || "",
    });
    entry.itemsCount += 1;
    entry.quantity += item.quantity;
    entry.purchaseAmount += item.purchaseAmount;
    entry.retailAmount += item.retailAmount;
    entry.grossProfit += item.grossProfit;
  }

  return [...grouped.values()]
    .map((entry) => {
      const quantity = Math.round(entry.quantity * 1000) / 1000;
      const purchaseAmount = Math.round(entry.purchaseAmount * 100) / 100;
      const retailAmount = Math.round(entry.retailAmount * 100) / 100;
      const grossProfit = Math.round(entry.grossProfit * 100) / 100;
      const marginPercent = retailAmount !== 0 ? Math.round((grossProfit / retailAmount) * 1000) / 10 : 0;
      const paymentText = entry.paymentMode === "card" ? "карта" : entry.paymentMode === "cash" ? "наличные" : "";
      const kindText = entry.documentKind === "workOrder" ? "заказ-наряд" : "заказ покупателя";
      const itemsText = entry.items
        .map((item) => `${item.productName} ${item.article} ${item.sellerName}`)
        .join(" ");
      const haystack = `${entry.documentName} ${kindText} ${entry.clientName} ${formatDisplayDate(entry.date)} ${paymentText} ${itemsText}`
        .toLocaleLowerCase("ru-RU");
      return {
        ...entry,
        quantity,
        purchaseAmount,
        retailAmount,
        grossProfit,
        marginPercent,
        haystack,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.documentName.localeCompare(b.documentName, "ru-RU"));
}

function buildUniqueClients(payload) {
  if (Array.isArray(payload.clients)) {
    return payload.clients.map((entry) => prepareClientRow(entry));
  }
  // Fallback for older 1C extensions that do not return `clients` yet.
  const grouped = new Map();
  for (const item of payload.items || []) {
    const name = (item.clientName || "").trim();
    if (!name || name === "Розничный покупатель") continue;
    let entry = grouped.get(name);
    if (!entry) {
      entry = { name, clientType: item.clientType, quantity: 0, retailAmount: 0 };
      grouped.set(name, entry);
    }
    entry.quantity += item.quantity;
    entry.retailAmount += item.retailAmount;
  }
  return [...grouped.values()]
    .filter((entry) => entry.quantity > 0 || entry.retailAmount > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "ru-RU"))
    .map((entry) => prepareClientRow({
      id: entry.name,
      name: entry.name,
      clientType: entry.clientType,
      brand: "",
      model: "",
      plate: "",
      phone: "",
    }));
}

function chevronSvg() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m7.5 4.5 5.5 5.5-5.5 5.5");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

export function bootstrapPersonnel(section, { onSwitchCompanySection } = {}) {
  if (!section) return { setActive() {} };

  const byId = (id) => document.getElementById(id);
  const companyTabButtons = [...section.querySelectorAll("[data-company-tab]")];
  const menuButtons = [...section.querySelectorAll("[data-personnel-section]")];
  const panels = [...section.querySelectorAll("[data-personnel-panel]")];
  const dateFromInput = byId("personnel-date-from");
  const dateToInput = byId("personnel-date-to");
  const presetButtons = [...section.querySelectorAll("[data-personnel-preset]")];
  const clientTypeButtons = [...section.querySelectorAll("[data-personnel-client-type]")];
  const refreshButton = byId("personnel-refresh");
  const ledger = byId("personnel-ledger");
  const ledgerProfit = byId("personnel-total-profit");
  const ledgerMargin = byId("personnel-total-margin");
  const ledgerRetail = byId("personnel-total-retail");
  const ledgerPurchase = byId("personnel-total-purchase");
  const ledgerClients = byId("personnel-total-clients");
  const ledgerSold = byId("personnel-total-sold");
  const ledgerEmployees = byId("personnel-total-employees");
  const feedback = byId("personnel-feedback");
  const rankingFrame = byId("personnel-ranking-frame");
  const rankingBody = byId("personnel-ranking-body");
  const sortButtons = [...section.querySelectorAll("[data-personnel-sort]")];
  const popover = byId("personnel-profit-popover");

  // Drill-down dialog
  const dialog = byId("personnel-employee-dialog");
  const dialogTitle = byId("personnel-dialog-title");
  const dialogMeta = byId("personnel-dialog-meta");
  const dialogClose = byId("personnel-dialog-close");
  const dialogSummary = byId("personnel-dialog-summary");
  const dialogDateFrom = byId("personnel-detail-date-from");
  const dialogDateTo = byId("personnel-detail-date-to");
  const dialogPresetButtons = [...dialog.querySelectorAll("[data-personnel-detail-preset]")];
  const dialogClientTypeButtons = [...dialog.querySelectorAll("[data-personnel-detail-client-type]")];
  const dialogRefresh = byId("personnel-detail-refresh");
  const dialogTabButtons = [...dialog.querySelectorAll("[data-personnel-detail-tab]")];
  const dialogSearch = byId("personnel-detail-search");
  const dialogCount = byId("personnel-detail-count");
  const dialogStatus = byId("personnel-dialog-status");
  const dialogTableWrap = byId("personnel-detail-table-wrap");
  const dialogRows = byId("personnel-detail-rows");
  const dialogWorkOrdersWrap = byId("personnel-detail-work-orders-wrap");
  const dialogWorkOrdersRows = byId("personnel-detail-work-orders-rows");
  const dialogClientsWrap = byId("personnel-detail-clients-wrap");
  const dialogClientsRows = byId("personnel-detail-clients-rows");
  const dialogFooter = byId("personnel-dialog-footer");

  let active = false;
  let activeSubSection = "gross-profit";
  let loadedOnce = false;
  let clientType = "all";
  let sortKey = "grossProfit";
  let sortDir = "desc";
  let rankingData = null;
  let rankingController = null;
  let detailController = null;
  let detailData = null;
  let detailWorkOrders = [];
  let detailClients = [];
  let detailEmployee = null;
  let detailClientType = "all";
  let detailTab = "items";
  let popoverAnchor = null;

  const initialPeriod = currentMonthRange();
  dateFromInput.value = initialPeriod.from;
  dateToInput.value = initialPeriod.to;

  function syncPresetState() {
    const ranges = {
      "current-month": currentMonthRange(),
      "prev-month": previousMonthRange(),
      quarter: currentQuarterRange(),
    };
    const from = dateFromInput.value;
    const to = dateToInput.value;
    for (const button of presetButtons) {
      const range = ranges[button.dataset.personnelPreset];
      button.classList.toggle("is-active", Boolean(range && range.from === from && range.to === to));
    }
  }

  function hidePopover() {
    popoverAnchor = null;
    popover.hidden = true;
  }

  function showPopover(anchor, employee) {
    popoverAnchor = anchor;
    popover.replaceChildren();
    popover.append(el("p", "personnel-profit-popover__title", employee.name));

    const dl = el("dl", "personnel-profit-popover__rows");
    const addRow = (label, value, modifier) => {
      const row = el("div", "personnel-profit-popover__row" + (modifier ? ` ${modifier}` : ""));
      row.append(el("dt", "", label), el("dd", "", value));
      dl.append(row);
    };
    addRow("Розничная сумма", formatMoney(employee.retailAmount));
    addRow("Закупочная сумма", formatMoney(employee.purchaseAmount));
    addRow(
      "Валовая прибыль",
      formatMoney(employee.grossProfit),
      "personnel-profit-popover__row--total" + (employee.grossProfit < 0 ? " personnel-profit-popover__row--loss" : ""),
    );
    addRow("Рентабельность", `${percentFormatter.format(employee.marginPercent)}%`);
    popover.append(dl);

    popover.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const popRect = popover.getBoundingClientRect();
    const margin = 10;
    let left = rect.right - popRect.width;
    if (left < margin) left = margin;
    if (left + popRect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popRect.width - margin);
    }
    let top = rect.bottom + 8;
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - popRect.height - 8);
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function setFeedback(message, tone = "info", retryAction = null) {
    feedback.replaceChildren();
    if (!message) {
      feedback.hidden = true;
      delete feedback.dataset.tone;
      return;
    }
    feedback.hidden = false;
    feedback.dataset.tone = tone;
    feedback.append(el("span", "", message));
    if (retryAction) {
      const retry = el("button", "personnel-feedback__retry", "Повторить");
      retry.type = "button";
      retry.addEventListener("click", retryAction);
      feedback.append(retry);
    }
  }

  function renderLoadingSkeleton() {
    rankingBody.replaceChildren();
    rankingFrame.hidden = false;
    for (let i = 0; i < 4; i += 1) {
      const tr = el("tr", "personnel-skeleton-row");
      const widths = ["24px", "170px", "42px", "64px", "140px", "16px"];
      for (const width of widths) {
        const td = document.createElement("td");
        const bar = el("div", "personnel-skeleton-bar");
        bar.style.width = width;
        if (width === "42px" || width === "64px" || width === "140px") {
          bar.style.marginLeft = "auto";
        }
        td.append(bar);
        tr.append(td);
      }
      rankingBody.append(tr);
    }
  }

  function updateSortIndicators() {
    for (const button of sortButtons) {
      const key = button.dataset.personnelSort;
      const isActive = key === sortKey;
      button.classList.toggle("is-active", isActive);
      const th = button.closest("th");
      if (th) {
        th.setAttribute("aria-sort", isActive ? (sortDir === "asc" ? "ascending" : "descending") : "none");
      }
      const dir = button.querySelector(".personnel-sort-btn__dir");
      if (dir) {
        dir.textContent = isActive ? (sortDir === "asc" ? "▲" : "▼") : "";
      }
    }
  }

  function sortedEmployees(employees) {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...employees].sort((a, b) => {
      if (a.id === "unassigned" && b.id !== "unassigned") return 1;
      if (b.id === "unassigned" && a.id !== "unassigned") return -1;
      if (sortKey === "name") {
        return a.name.localeCompare(b.name, "ru-RU") * dir;
      }
      const diff = (a[sortKey] - b[sortKey]) * dir;
      if (diff !== 0) return diff;
      return (b.grossProfit - a.grossProfit) || a.name.localeCompare(b.name, "ru-RU");
    });
  }

  function renderLedger(summary) {
    ledger.hidden = false;
    ledgerProfit.textContent = formatMoney(summary.grossProfit);
    ledgerProfit.classList.toggle("personnel-ledger__value--profit", summary.grossProfit >= 0);
    ledgerProfit.classList.toggle("personnel-ledger__value--loss", summary.grossProfit < 0);

    ledgerMargin.textContent = `${percentFormatter.format(summary.marginPercent)}%`;
    ledgerMargin.classList.toggle("personnel-margin-pill--loss", summary.grossProfit < 0);

    ledgerRetail.textContent = formatMoney(summary.retailAmount);
    ledgerPurchase.textContent = formatMoney(summary.purchaseAmount);
    ledgerClients.textContent = integerFormatter.format(summary.liveClients);
    ledgerSold.textContent = `${quantityFormatter.format(summary.soldQuantity)} шт.`;
    ledgerEmployees.textContent = summary.employeesCount > 0
      ? `${pluralEmployees(summary.employeesCount)} в рейтинге`
      : "Нет сотрудников за период";
  }

  function renderRanking() {
    hidePopover();
    if (!rankingData) return;
    renderLedger(rankingData.summary);
    updateSortIndicators();
    rankingBody.replaceChildren();

    const list = sortedEmployees(rankingData.employees);
    if (!list.length) {
      rankingFrame.hidden = false;
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      const empty = el("div", "personnel-empty");
      empty.append(
        el("strong", "", "Подтверждённых продаж товаров за период нет"),
        el("p", "", "Измените промежуток дат или фильтр по типу клиентов, чтобы увидеть рейтинг сотрудников."),
      );
      td.append(empty);
      tr.append(td);
      rankingBody.append(tr);
      return;
    }

    const maxPositiveProfit = Math.max(
      ...list.map((item) => Math.max(0, item.grossProfit)),
      1,
    );

    list.forEach((employee, index) => {
      const displayRank = employee.id === "unassigned" ? null : index + 1;
      const tr = document.createElement("tr");
      tr.tabIndex = 0;
      tr.dataset.employeeId = employee.id;
      tr.setAttribute("aria-label", `${employee.name}: валовая прибыль ${formatMoney(employee.grossProfit)}, клиентов ${employee.liveClients}. Нажмите, чтобы открыть проданные товары.`);

      // Rank
      const rankTd = el("td", "personnel-rank-cell");
      const badgeClass = displayRank && displayRank <= 3
        ? `personnel-rank-badge personnel-rank-badge--${displayRank}`
        : "personnel-rank-badge";
      rankTd.append(el("span", badgeClass, displayRank ? String(displayRank) : "—"));

      // Employee Name
      const empTd = el("td", "personnel-employee-cell");
      empTd.append(el("span", "personnel-employee-name", employee.name));

      // Live Clients
      const clientsTd = el("td", "personnel-col-num personnel-clients-cell");
      clientsTd.append(
        el("span", "personnel-mobile-label", "Живые клиенты"),
        el("span", "personnel-clients-count", integerFormatter.format(employee.liveClients)),
      );

      // Sold Quantity
      const qtyTd = el("td", "personnel-col-num personnel-qty-cell");
      qtyTd.append(el("span", "personnel-mobile-label", "Продано"));
      const qtyWrap = el("span", "personnel-qty-value", `${quantityFormatter.format(employee.soldQuantity)} `);
      qtyWrap.append(el("span", "personnel-qty-unit", "шт."));
      qtyTd.append(qtyWrap);

      // Gross Profit + hover/focus breakdown + relative bar
      const profitTd = el("td", "personnel-col-num personnel-profit-cell");
      profitTd.append(el("span", "personnel-mobile-label", "Валовая прибыль (нажмите для розницы и закупки)"));
      const profitTrigger = el("button", "personnel-profit-trigger");
      profitTrigger.type = "button";
      profitTrigger.setAttribute(
        "aria-label",
        `Валовая прибыль ${formatMoney(employee.grossProfit)}. Розничная сумма ${formatMoney(employee.retailAmount)}, закупочная сумма ${formatMoney(employee.purchaseAmount)}.`,
      );
      const profitMain = el("span", "personnel-profit-main");
      const amountNode = el(
        "span",
        "personnel-profit-amount" + (employee.grossProfit < 0 ? " personnel-profit-amount--loss" : ""),
        formatMoney(employee.grossProfit),
      );
      const marginNode = el("span", "personnel-profit-margin", `${percentFormatter.format(employee.marginPercent)}%`);
      profitMain.append(amountNode, marginNode);

      const track = el("span", "personnel-share-track");
      track.setAttribute("aria-hidden", "true");
      const fill = el("span", "personnel-share-fill" + (employee.grossProfit < 0 ? " personnel-share-fill--loss" : ""));
      const share = employee.grossProfit > 0
        ? Math.max(4, Math.min(100, Math.round((employee.grossProfit / maxPositiveProfit) * 100)))
        : employee.grossProfit < 0 ? 12 : 0;
      fill.style.width = `${share}%`;
      track.append(fill);

      profitTrigger.append(profitMain, track);
      profitTrigger.addEventListener("mouseenter", () => showPopover(profitTrigger, employee));
      profitTrigger.addEventListener("mouseleave", hidePopover);
      profitTrigger.addEventListener("focus", () => showPopover(profitTrigger, employee));
      profitTrigger.addEventListener("blur", hidePopover);
      profitTrigger.addEventListener("click", (event) => {
        event.stopPropagation();
        if (popoverAnchor === profitTrigger && !popover.hidden) {
          hidePopover();
        } else {
          showPopover(profitTrigger, employee);
        }
      });
      profitTd.append(profitTrigger);

      // Row arrow cue
      const arrowTd = el("td", "personnel-arrow-cell");
      const chevron = el("span", "personnel-row-chevron");
      chevron.append(chevronSvg());
      arrowTd.append(chevron);

      tr.append(rankTd, empTd, clientsTd, qtyTd, profitTd, arrowTd);
      tr.addEventListener("click", () => openEmployeeDetails(employee));
      tr.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openEmployeeDetails(employee);
        }
      });

      rankingBody.append(tr);
    });
  }

  let lastRankingLoadAt = 0;
  async function loadRanking() {
    lastRankingLoadAt = Date.now();
    const from = dateFromInput.value;
    const to = dateToInput.value;
    if (!from || !to) {
      setFeedback("Укажите даты начала и окончания периода.", "error");
      return;
    }
    if (from > to) {
      setFeedback("Дата начала периода не может быть больше даты окончания.", "error");
      return;
    }

    syncPresetState();
    hidePopover();
    rankingController?.abort();
    const controller = new AbortController();
    rankingController = controller;
    refreshButton.disabled = true;
    setFeedback("");
    renderLoadingSkeleton();

    try {
      const params = new URLSearchParams({ from, to, clientType });
      const response = await fetch(`${endpoint}?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (rankingController !== controller) return;
      if (!response.ok || !payload || payload.view !== "grossProfitRanking") {
        throw new Error(payload?.message || "Не удалось загрузить рейтинг сотрудников из 1С.");
      }
      rankingData = payload;
      loadedOnce = true;
      renderRanking();
    } catch (error) {
      if (controller.signal.aborted) return;
      rankingBody.replaceChildren();
      rankingFrame.hidden = true;
      setFeedback(
        error instanceof Error ? error.message : "Не удалось загрузить данные персонала.",
        "error",
        () => loadRanking(),
      );
    } finally {
      if (rankingController === controller) {
        refreshButton.disabled = false;
      }
    }
  }

  function renderDetailSummary(employee) {
    dialogSummary.replaceChildren();
    const stats = [
      {
        label: "Валовая прибыль",
        value: `${formatMoney(employee.grossProfit)} (${percentFormatter.format(employee.marginPercent)}%)`,
        cls: employee.grossProfit < 0 ? "is-loss" : "is-profit",
      },
      { label: "Розничная сумма", value: formatMoney(employee.retailAmount), cls: "" },
      { label: "Закупочная сумма", value: formatMoney(employee.purchaseAmount), cls: "" },
      {
        label: "Клиенты и объём",
        value: `${integerFormatter.format(employee.liveClients)} кл. / ${quantityFormatter.format(employee.soldQuantity)} шт.`,
        cls: "",
      },
    ];
    for (const stat of stats) {
      const box = el("div", "personnel-dialog__stat");
      box.append(el("span", "", stat.label), el("strong", stat.cls, stat.value));
      dialogSummary.append(box);
    }
  }

  function setDialogStatus(message, retryAction = null) {
    dialogStatus.replaceChildren();
    if (!message) {
      dialogStatus.hidden = true;
      return;
    }
    dialogStatus.hidden = false;
    dialogStatus.append(el("p", "", message));
    if (retryAction) {
      const retry = el("button", "personnel-dialog__retry", "Повторить");
      retry.type = "button";
      retry.addEventListener("click", retryAction);
      dialogStatus.append(retry);
    }
  }

  function syncDialogFilterState() {
    const ranges = {
      "current-month": currentMonthRange(),
      "prev-month": previousMonthRange(),
      quarter: currentQuarterRange(),
    };
    const from = dialogDateFrom.value;
    const to = dialogDateTo.value;
    for (const button of dialogPresetButtons) {
      const range = ranges[button.dataset.personnelDetailPreset];
      button.classList.toggle("is-active", Boolean(range && range.from === from && range.to === to));
    }
    for (const button of dialogClientTypeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.personnelDetailClientType === detailClientType));
    }
  }

  function syncDialogTabState() {
    for (const button of dialogTabButtons) {
      const tab = button.dataset.personnelDetailTab;
      button.setAttribute("aria-selected", String(tab === detailTab));
      if (tab === "items") {
        button.textContent = detailData
          ? `Товары (${integerFormatter.format(detailData.items.length)})`
          : "Товары";
      } else if (tab === "workOrders") {
        button.textContent = detailData
          ? `Заказ-наряды (${integerFormatter.format(detailWorkOrders.length)})`
          : "Заказ-наряды";
      } else if (tab === "clients") {
        button.textContent = detailData
          ? `Уникальные клиенты (${integerFormatter.format(detailClients.length)})`
          : "Уникальные клиенты";
      }
    }
    if (detailTab === "clients") {
      dialogSearch.placeholder = "Поиск по марке, модели, госномеру или телефону";
      dialogSearch.setAttribute("aria-label", "Поиск уникальных клиентов");
    } else if (detailTab === "workOrders") {
      dialogSearch.placeholder = "Поиск по заказу, товару, артикулу, клиенту или дате";
      dialogSearch.setAttribute("aria-label", "Поиск заказ-нарядов и заказов");
    } else {
      dialogSearch.placeholder = "Поиск по товару, артикулу, клиенту, документу или продавцу";
      dialogSearch.setAttribute("aria-label", "Поиск проданных товаров");
    }
  }

  function renderDetailWorkOrders() {
    if (!detailData) return;
    dialogTableWrap.hidden = true;
    dialogClientsWrap.hidden = true;
    const query = dialogSearch.value.trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];

    const filtered = detailWorkOrders.filter((wo) => {
      if (!terms.length) return true;
      return terms.every((term) => wo.haystack.includes(term));
    });

    dialogCount.textContent = filtered.length === detailWorkOrders.length
      ? `Заказов: ${integerFormatter.format(detailWorkOrders.length)}`
      : `Найдено ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(detailWorkOrders.length)}`;

    dialogWorkOrdersRows.replaceChildren();
    if (!filtered.length) {
      dialogWorkOrdersWrap.hidden = true;
      setDialogStatus(
        detailWorkOrders.length
          ? "По вашему запросу заказы не найдены. Попробуйте изменить строку поиска."
          : "За выбранный период нет закрытых оплаченных заказ-нарядов и заказов.",
      );
      dialogFooter.hidden = true;
      return;
    }

    setDialogStatus("");
    dialogWorkOrdersWrap.hidden = false;
    let visibleQty = 0;
    let visiblePurchase = 0;
    let visibleRetail = 0;
    let visibleProfit = 0;

    const fragment = document.createDocumentFragment();
    for (const wo of filtered) {
      visibleQty += wo.quantity;
      visiblePurchase += wo.purchaseAmount;
      visibleRetail += wo.retailAmount;
      visibleProfit += wo.grossProfit;

      const tr = document.createElement("tr");

      // Date & order document
      const docTd = document.createElement("td");
      docTd.dataset.col = "document";
      docTd.append(
        el("span", "personnel-doc-date", formatDisplayDate(wo.date)),
        el("span", "personnel-doc-name", wo.documentName),
      );
      const badges = el("div", "personnel-doc-badges");
      if (wo.documentKind === "order") {
        badges.append(el("span", "personnel-kind-badge personnel-kind-badge--order", "Заказ покупателя"));
      }
      if (wo.paymentMode === "card") {
        badges.append(el("span", "personnel-payment-badge personnel-payment-badge--card", "Карта (как нал.)"));
      } else if (wo.paymentMode === "cash") {
        badges.append(el("span", "personnel-payment-badge", "Наличные"));
      }
      if (badges.childElementCount > 0) {
        docTd.append(badges);
      }

      // Client
      const clientTd = document.createElement("td");
      clientTd.dataset.col = "client";
      clientTd.append(el("span", "personnel-client-name", wo.clientName));
      if (detailData.clientType === "all") {
        clientTd.append(el("span", "personnel-client-tag", wo.clientType === "legal" ? "Юр. лицо" : "Физ. лицо"));
      }

      // Goods list inside the order (overall sums stay in the right-hand total columns)
      const goodsTd = el("td", "personnel-wo-goods-cell");
      goodsTd.dataset.col = "goods";
      goodsTd.append(el("span", "personnel-mobile-label", "Товары"));
      const itemsList = el("ul", "personnel-wo-items");
      for (const item of wo.items) {
        const li = el("li", "personnel-wo-item");
        const productBlock = createPartCardBlock({
          productId: item.productId || "",
          article: item.article || "",
          codeLabel: item.article ? `Арт. ${item.article}` : "",
          title: item.productName || "Товар",
          brandFirst: false,
          className: "personnel-wo-item__product",
        });
        li.append(
          productBlock,
          el("span", "personnel-wo-item__qty", `${quantityFormatter.format(item.quantity)} шт.`),
        );
        itemsList.append(li);
      }
      goodsTd.append(
        itemsList,
        el(
          "div",
          "personnel-wo-items-meta",
          `${quantityFormatter.format(wo.quantity)} шт. · поз.: ${integerFormatter.format(wo.itemsCount)}`,
        ),
      );

      // Total purchase amount for the order
      const purchaseTd = el("td", "personnel-col-num");
      purchaseTd.append(
        el("span", "personnel-mobile-label", "Закупка"),
        el("span", "personnel-price-main", formatMoney(wo.purchaseAmount)),
      );

      // Total retail amount for the order
      const retailTd = el("td", "personnel-col-num");
      retailTd.append(
        el("span", "personnel-mobile-label", "Розница"),
        el("span", "personnel-sum-retail", formatMoney(wo.retailAmount)),
      );

      // Total gross profit for the order
      const profitTd = el("td", "personnel-col-num");
      profitTd.append(
        el("span", "personnel-mobile-label", "Валовая прибыль"),
        el(
          "span",
          "personnel-wo-profit" + (wo.grossProfit < 0 ? " personnel-wo-profit--loss" : ""),
          formatMoney(wo.grossProfit),
        ),
        el("span", "personnel-wo-margin", `${percentFormatter.format(wo.marginPercent)}%`),
      );

      tr.append(docTd, clientTd, goodsTd, purchaseTd, retailTd, profitTd);
      fragment.append(tr);
    }
    dialogWorkOrdersRows.append(fragment);

    dialogFooter.hidden = false;
    dialogFooter.replaceChildren();
    const totals = el("div", "personnel-dialog__footer-totals");
    const addTotal = (label, value, cls = "") => {
      const span = el("span", "", `${label}: `);
      span.append(el("strong", cls, value));
      totals.append(span);
    };
    addTotal("Заказов", integerFormatter.format(filtered.length));
    addTotal("Кол-во", `${quantityFormatter.format(visibleQty)} шт.`);
    addTotal("Закупка", formatMoney(visiblePurchase));
    addTotal("Розница", formatMoney(visibleRetail));
    addTotal("Валовая прибыль", formatMoney(visibleProfit), visibleProfit < 0 ? "is-loss" : "is-profit");
    dialogFooter.append(totals);
  }

  function renderDetailClients() {
    if (!detailData) return;
    dialogTableWrap.hidden = true;
    dialogWorkOrdersWrap.hidden = true;
    const query = dialogSearch.value.trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];

    const filtered = detailClients.filter((client) => {
      if (!terms.length) return true;
      return terms.every((term) => {
        if (client.haystack.includes(term)) return true;
        const termDigits = term.replace(/\D+/g, "");
        return termDigits.length >= 3 && client.phoneDigits.includes(termDigits);
      });
    });

    dialogCount.textContent = filtered.length === detailClients.length
      ? `Клиентов: ${integerFormatter.format(detailClients.length)}`
      : `Найдено ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(detailClients.length)}`;

    dialogClientsRows.replaceChildren();
    if (!filtered.length) {
      dialogClientsWrap.hidden = true;
      setDialogStatus(
        detailClients.length
          ? "По вашему запросу клиенты не найдены. Попробуйте изменить строку поиска."
          : "За выбранный период нет уникальных клиентов.",
      );
      dialogFooter.hidden = true;
      return;
    }

    setDialogStatus("");
    dialogClientsWrap.hidden = false;
    let withPhone = 0;

    const fragment = document.createDocumentFragment();
    filtered.forEach((client, index) => {
      if (client.phone) withPhone += 1;
      const tr = document.createElement("tr");

      // Index
      const idxTd = el("td", "personnel-clients-table__col-num");
      idxTd.dataset.col = "index";
      idxTd.append(el("span", "personnel-client-index", String(index + 1)));

      // Brand (or client name fallback when vehicle fields are absent)
      const brandTd = document.createElement("td");
      brandTd.dataset.col = "brand";
      brandTd.append(el("span", "personnel-mobile-label", "Марка"));
      const brandText = client.brand || client.fallbackName;
      brandTd.append(
        brandText
          ? el("span", "personnel-client-brand", brandText)
          : el("span", "personnel-client-empty", "—"),
      );
      if (detailData.clientType === "all" && client.clientType === "legal") {
        brandTd.append(el("span", "personnel-client-tag", "Юр. лицо"));
      }

      // Model
      const modelTd = document.createElement("td");
      modelTd.dataset.col = "model";
      modelTd.append(el("span", "personnel-mobile-label", "Модель"));
      modelTd.append(
        client.model
          ? el("span", "personnel-client-model", client.model)
          : el("span", "personnel-client-empty", "—"),
      );

      // License plate
      const plateTd = document.createElement("td");
      plateTd.dataset.col = "plate";
      plateTd.append(el("span", "personnel-mobile-label", "Госномер"));
      plateTd.append(
        client.plate
          ? el("span", "personnel-client-plate", client.plate)
          : el("span", "personnel-client-empty", "—"),
      );

      // Client phone
      const phoneTd = document.createElement("td");
      phoneTd.dataset.col = "phone";
      phoneTd.append(el("span", "personnel-mobile-label", "Телефон клиента"));
      if (client.phone) {
        const href = normalizePhoneHref(client.phone);
        if (href) {
          const link = el("a", "personnel-client-phone", client.phone);
          link.href = href;
          phoneTd.append(link);
        } else {
          phoneTd.append(el("span", "personnel-client-phone", client.phone));
        }
      } else {
        phoneTd.append(el("span", "personnel-client-empty", "—"));
      }

      tr.append(idxTd, brandTd, modelTd, plateTd, phoneTd);
      fragment.append(tr);
    });
    dialogClientsRows.append(fragment);

    dialogFooter.hidden = false;
    dialogFooter.replaceChildren();
    const totals = el("div", "personnel-dialog__footer-totals");
    const addTotal = (label, value) => {
      const span = el("span", "", `${label}: `);
      span.append(el("strong", "", value));
      totals.append(span);
    };
    addTotal("Уникальных клиентов", integerFormatter.format(filtered.length));
    addTotal("С телефоном", integerFormatter.format(withPhone));
    dialogFooter.append(totals);
  }

  function renderDetailView() {
    syncDialogTabState();
    if (!detailData) return;
    if (detailTab === "clients") {
      renderDetailClients();
    } else if (detailTab === "workOrders") {
      renderDetailWorkOrders();
    } else {
      dialogWorkOrdersWrap.hidden = true;
      dialogClientsWrap.hidden = true;
      renderDetailItems();
    }
  }

  function renderDetailItems() {
    if (!detailData) return;
    dialogWorkOrdersWrap.hidden = true;
    dialogClientsWrap.hidden = true;
    const query = dialogSearch.value.trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];

    const allItems = detailData.items;
    const filtered = allItems.filter((item) => {
      if (!terms.length) return true;
      const haystack = `${item.productName} ${item.article} ${item.clientName} ${item.documentName} ${item.sellerName}`
        .toLocaleLowerCase("ru-RU");
      return terms.every((term) => haystack.includes(term));
    });

    dialogCount.textContent = filtered.length === allItems.length
      ? `Позиций: ${integerFormatter.format(allItems.length)}`
      : `Найдено ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(allItems.length)}`;

    dialogRows.replaceChildren();
    if (!filtered.length) {
      dialogTableWrap.hidden = true;
      setDialogStatus(
        allItems.length
          ? "По вашему запросу ничего не найдено. Попробуйте изменить строку поиска."
          : "За выбранный период нет подтверждённых продаж товаров.",
      );
      dialogFooter.hidden = true;
      return;
    }

    setDialogStatus("");
    dialogTableWrap.hidden = false;
    let visibleQty = 0;
    let visibleRetail = 0;
    let visiblePurchase = 0;
    let visibleProfit = 0;

    const fragment = document.createDocumentFragment();
    for (const item of filtered) {
      visibleQty += item.quantity;
      visibleRetail += item.retailAmount;
      visiblePurchase += item.purchaseAmount;
      visibleProfit += item.grossProfit;

      const tr = document.createElement("tr");

      // Date & document
      const docTd = document.createElement("td");
      docTd.dataset.col = "document";
      docTd.append(
        el("span", "personnel-doc-date", formatDisplayDate(item.date)),
        el("span", "personnel-doc-name", item.documentName || documentKindLabel(item.documentKind)),
      );

      // Client
      const clientTd = document.createElement("td");
      clientTd.dataset.col = "client";
      clientTd.append(el("span", "personnel-client-name", item.clientName || "Розничный покупатель"));
      if (detailData.clientType === "all") {
        clientTd.append(el("span", "personnel-client-tag", item.clientType === "legal" ? "Юр. лицо" : "Физ. лицо"));
      }

      // Product
      const productTd = document.createElement("td");
      productTd.dataset.col = "product";
      const productBlock = createPartCardBlock({
        productId: item.productId || "",
        article: item.article || "",
        codeLabel: item.article ? `Арт. ${item.article}` : "",
        title: item.productName || "Товар",
        brandFirst: false,
        className: "personnel-product-block",
      });
      productTd.append(productBlock);

      // Quantity
      const qtyTd = el("td", "personnel-col-num");
      qtyTd.append(
        el("span", "personnel-mobile-label", "Количество"),
        el("span", "", `${quantityFormatter.format(item.quantity)} шт.`),
      );

      // Price (retail + purchase reference)
      const priceTd = el("td", "personnel-col-num");
      priceTd.append(
        el("span", "personnel-mobile-label", "Цена"),
        el("span", "personnel-price-main", formatMoney(item.retailPrice, true)),
        el("span", "personnel-price-cost", `закуп. ${formatMoney(item.purchasePrice, true)}`),
      );

      // Sum & Gross profit
      const sumTd = el("td", "personnel-col-num");
      sumTd.append(
        el("span", "personnel-mobile-label", "Сумма и прибыль"),
        el("span", "personnel-sum-retail", formatMoney(item.retailAmount)),
        el(
          "span",
          "personnel-sum-profit" + (item.grossProfit < 0 ? " personnel-sum-profit--loss" : ""),
          `прибыль ${formatMoney(item.grossProfit)}`,
        ),
      );

      // Seller
      const sellerTd = document.createElement("td");
      sellerTd.append(
        el("span", "personnel-mobile-label", "Продавец"),
        el("span", "personnel-seller", item.sellerName || "—"),
      );

      tr.append(docTd, clientTd, productTd, qtyTd, priceTd, sumTd, sellerTd);
      fragment.append(tr);
    }
    dialogRows.append(fragment);

    dialogFooter.hidden = false;
    dialogFooter.replaceChildren();
    const totals = el("div", "personnel-dialog__footer-totals");
    const addTotal = (label, value, cls = "") => {
      const span = el("span", "", `${label}: `);
      span.append(el("strong", cls, value));
      totals.append(span);
    };
    addTotal("Кол-во", `${quantityFormatter.format(visibleQty)} шт.`);
    addTotal("Розница", formatMoney(visibleRetail));
    addTotal("Закупка", formatMoney(visiblePurchase));
    addTotal("Валовая прибыль", formatMoney(visibleProfit), visibleProfit < 0 ? "is-loss" : "is-profit");
    dialogFooter.append(totals);
  }

  async function loadEmployeeDetails(focusSearch = false) {
    if (!detailEmployee) return;
    const from = dialogDateFrom.value;
    const to = dialogDateTo.value;
    syncDialogFilterState();
    if (!from || !to) {
      setDialogStatus("Укажите даты начала и окончания периода.");
      dialogTableWrap.hidden = true;
      dialogWorkOrdersWrap.hidden = true;
      dialogClientsWrap.hidden = true;
      dialogFooter.hidden = true;
      return;
    }
    if (from > to) {
      setDialogStatus("Дата начала периода не может быть больше даты окончания.");
      dialogTableWrap.hidden = true;
      dialogWorkOrdersWrap.hidden = true;
      dialogClientsWrap.hidden = true;
      dialogFooter.hidden = true;
      return;
    }

    detailController?.abort();
    const controller = new AbortController();
    detailController = controller;
    detailData = null;
    detailWorkOrders = [];
    detailClients = [];
    syncDialogTabState();

    dialogRefresh.disabled = true;
    dialogMeta.textContent = `${formatDisplayDate(from)} — ${formatDisplayDate(to)}, ${clientTypeLabel(detailClientType)}`;
    dialogCount.textContent = "";
    dialogRows.replaceChildren();
    dialogWorkOrdersRows.replaceChildren();
    dialogClientsRows.replaceChildren();
    dialogTableWrap.hidden = true;
    dialogWorkOrdersWrap.hidden = true;
    dialogClientsWrap.hidden = true;
    dialogFooter.hidden = true;
    setDialogStatus(
      detailTab === "clients"
        ? "Загружаем клиентов сотрудника из 1С…"
        : detailTab === "workOrders"
          ? "Загружаем заказ-наряды сотрудника из 1С…"
          : "Загружаем проданные товары из 1С…",
    );

    try {
      const params = new URLSearchParams({ from, to, clientType: detailClientType });
      const response = await fetch(
        `${endpoint}/employees/${encodeURIComponent(detailEmployee.id)}?${params.toString()}`,
        { cache: "no-store", signal: controller.signal },
      );
      const payload = await response.json().catch(() => null);
      if (detailController !== controller || !dialog.open) return;
      if (!response.ok || !payload || payload.view !== "grossProfitDetails") {
        throw new Error(payload?.message || "Не удалось загрузить детализацию продаж сотрудника.");
      }
      detailData = payload;
      detailWorkOrders = buildWorkOrders(payload);
      detailClients = buildUniqueClients(payload);
      dialogTitle.textContent = payload.employee.name || detailEmployee.name;
      renderDetailSummary(payload.employee);
      renderDetailView();
      if (focusSearch) dialogSearch.focus();
    } catch (error) {
      if (controller.signal.aborted || !dialog.open) return;
      dialogTableWrap.hidden = true;
      dialogWorkOrdersWrap.hidden = true;
      dialogClientsWrap.hidden = true;
      dialogFooter.hidden = true;
      setDialogStatus(
        error instanceof Error ? error.message : "Не удалось загрузить проданные товары сотрудника.",
        () => loadEmployeeDetails(false),
      );
    } finally {
      if (detailController === controller) {
        dialogRefresh.disabled = false;
      }
    }
  }

  async function openEmployeeDetails(employee) {
    hidePopover();
    detailEmployee = employee;
    detailClientType = rankingData?.clientType ?? clientType;
    detailTab = "items";
    detailWorkOrders = [];
    detailClients = [];

    const from = rankingData?.from ?? dateFromInput.value;
    const to = rankingData?.to ?? dateToInput.value;
    dialogDateFrom.value = from;
    dialogDateTo.value = to;

    dialogTitle.textContent = employee.name;
    renderDetailSummary(employee);
    dialogSearch.value = "";
    syncDialogTabState();

    if (!dialog.open) dialog.showModal();
    await loadEmployeeDetails(true);
  }

  // Company sub-tabs (mobile/tablet switcher)
  for (const button of companyTabButtons) {
    button.addEventListener("click", () => {
      const target = button.dataset.companyTab;
      if (target && target !== "personnel") {
        onSwitchCompanySection?.(target);
      }
    });
  }

  // Event bindings
  for (const button of menuButtons) {
    button.addEventListener("click", () => {
      activeSubSection = button.dataset.personnelSection;
      for (const item of menuButtons) {
        item.setAttribute("aria-selected", String(item.dataset.personnelSection === activeSubSection));
      }
      for (const panel of panels) {
        panel.hidden = panel.dataset.personnelPanel !== activeSubSection;
      }
    });
  }

  for (const button of presetButtons) {
    button.addEventListener("click", () => {
      const preset = button.dataset.personnelPreset;
      const range = preset === "prev-month"
        ? previousMonthRange()
        : preset === "quarter"
          ? currentQuarterRange()
          : currentMonthRange();
      dateFromInput.value = range.from;
      dateToInput.value = range.to;
      loadRanking();
    });
  }

  dateFromInput.addEventListener("change", () => {
    if (dateFromInput.value && dateToInput.value && dateFromInput.value <= dateToInput.value) {
      loadRanking();
    } else {
      syncPresetState();
    }
  });

  dateToInput.addEventListener("change", () => {
    if (dateFromInput.value && dateToInput.value && dateFromInput.value <= dateToInput.value) {
      loadRanking();
    } else {
      syncPresetState();
    }
  });

  for (const button of clientTypeButtons) {
    button.addEventListener("click", () => {
      const nextType = button.dataset.personnelClientType;
      if (nextType === clientType) return;
      clientType = nextType;
      for (const item of clientTypeButtons) {
        item.setAttribute("aria-pressed", String(item.dataset.personnelClientType === clientType));
      }
      loadRanking();
    });
  }

  refreshButton.addEventListener("click", () => loadRanking());

  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const key = button.dataset.personnelSort;
      if (sortKey === key) {
        sortDir = sortDir === "desc" ? "asc" : "desc";
      } else {
        sortKey = key;
        sortDir = key === "name" ? "asc" : "desc";
      }
      renderRanking();
    });
  }

  dialogClose.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    detailController?.abort();
    detailController = null;
    detailData = null;
    detailWorkOrders = [];
    detailClients = [];
    detailEmployee = null;
    detailTab = "items";
  });

  for (const button of dialogPresetButtons) {
    button.addEventListener("click", () => {
      const preset = button.dataset.personnelDetailPreset;
      const range = preset === "prev-month"
        ? previousMonthRange()
        : preset === "quarter"
          ? currentQuarterRange()
          : currentMonthRange();
      dialogDateFrom.value = range.from;
      dialogDateTo.value = range.to;
      loadEmployeeDetails(false);
    });
  }

  dialogDateFrom.addEventListener("change", () => {
    if (dialogDateFrom.value && dialogDateTo.value && dialogDateFrom.value <= dialogDateTo.value) {
      loadEmployeeDetails(false);
    } else {
      syncDialogFilterState();
    }
  });

  dialogDateTo.addEventListener("change", () => {
    if (dialogDateFrom.value && dialogDateTo.value && dialogDateFrom.value <= dialogDateTo.value) {
      loadEmployeeDetails(false);
    } else {
      syncDialogFilterState();
    }
  });

  for (const button of dialogClientTypeButtons) {
    button.addEventListener("click", () => {
      const nextType = button.dataset.personnelDetailClientType;
      if (nextType === detailClientType) return;
      detailClientType = nextType;
      syncDialogFilterState();
      loadEmployeeDetails(false);
    });
  }

  for (const button of dialogTabButtons) {
    button.addEventListener("click", () => {
      const nextTab = button.dataset.personnelDetailTab;
      if (nextTab === detailTab) return;
      detailTab = nextTab;
      dialogSearch.value = "";
      renderDetailView();
    });
  }

  dialogRefresh.addEventListener("click", () => loadEmployeeDetails(false));
  dialogSearch.addEventListener("input", () => renderDetailView());

  document.addEventListener("click", (event) => {
    if (popoverAnchor && !popover.hidden && !popoverAnchor.contains(event.target)) {
      hidePopover();
    }
  });
  window.addEventListener("scroll", hidePopover, { passive: true });
  window.addEventListener("resize", hidePopover, { passive: true });

  syncPresetState();

  return {
    setActive(name, options = {}) {
      const next = name === "personnel";
      active = next;
      if (!active) {
        hidePopover();
        return;
      }
      if (!options?.skipSectionRefresh && !refreshButton.disabled && Date.now() - lastRankingLoadAt >= 250) {
        loadRanking();
      }
    },
  };
}
