import {
  createUiKitSelect,
  showDocPostingOverlay,
} from "./onec-ui-kit.js?v=dg-kit-29";
import {
  buildReceiptFromHistoryItem,
  buildReceiptFromPayout,
  formatMonthLabelRu,
  openSalaryReceiptPreview,
} from "./salary-receipt-print.js?v=company-payout-5";

const endpoint = "/api/personnel/salary";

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

function firstHalfMonthRange(now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const to = new Date(now.getFullYear(), now.getMonth(), 15);
  return { from: formatDateInput(from), to: formatDateInput(to) };
}

function secondHalfMonthRange(now = new Date()) {
  const from = new Date(now.getFullYear(), now.getMonth(), 16);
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

function currentYearRange(now = new Date()) {
  const from = new Date(now.getFullYear(), 0, 1);
  const to = new Date(now.getFullYear(), 11, 31);
  return { from: formatDateInput(from), to: formatDateInput(to) };
}

function clientTypeLabel(type) {
  if (type === "individual") return "Физ. лица";
  if (type === "legal") return "Юр. лица";
  return "Все клиенты";
}

function pluralMechanics(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} автомеханик`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} автомеханика`;
  return `${count} автомехаников`;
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

function buildSalaryWorkOrders(payload) {
  const grouped = new Map();
  for (const item of payload.items || []) {
    const key = (item.documentId || item.documentName || "").trim() || `${item.date}|${item.clientName}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        date: item.date,
        documentId: item.documentId || "",
        documentName: item.documentName || "Заказ-наряд",
        clientName: item.clientName || "Розничный покупатель",
        clientType: item.clientType === "legal" ? "legal" : "individual",
        paymentMode: item.paymentMode || "cash",
        works: [],
        worksCount: 0,
        documentAmount: 0,
        workAmount: 0,
        salaryAmount: 0,
        companyAmount: 0,
      };
      grouped.set(key, entry);
    }
    if (item.date > entry.date) entry.date = item.date;
    if (item.paymentMode === "card") entry.paymentMode = "card";
    entry.works.push({
      workName: item.workName || "Работа",
      quantity: item.quantity,
      workAmount: item.workAmount,
      salaryAmount: item.salaryAmount,
      companyAmount: item.companyAmount,
    });
    entry.worksCount += 1;
    entry.documentAmount += item.documentAmount;
    entry.workAmount += item.workAmount;
  }

  return [...grouped.values()]
    .map((entry) => {
      const workAmount = Math.round(entry.workAmount * 100) / 100;
      const salaryAmount = Math.round(workAmount * 60) / 100;
      const companyAmount = Math.round((workAmount - salaryAmount) * 100) / 100;
      const documentAmount = Math.round(entry.documentAmount * 100) / 100;
      const paymentText = entry.paymentMode === "card" ? "карта" : "наличные";
      const worksText = entry.works.map((w) => w.workName).join(" ");
      const haystack = `${entry.documentName} ${entry.clientName} ${formatDisplayDate(entry.date)} ${paymentText} ${worksText}`
        .toLocaleLowerCase("ru-RU");
      return {
        ...entry,
        documentAmount,
        workAmount,
        salaryAmount,
        companyAmount,
        haystack,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.documentName.localeCompare(b.documentName, "ru-RU"));
}

function buildUniqueClients(payload) {
  if (Array.isArray(payload.clients)) {
    return payload.clients.map((entry) => prepareClientRow(entry));
  }
  const grouped = new Map();
  for (const item of payload.items || []) {
    const name = (item.clientName || "").trim();
    if (!name || name === "Розничный покупатель") continue;
    if (!grouped.has(name)) {
      grouped.set(name, { id: name, name, clientType: item.clientType, brand: "", model: "", plate: "", phone: "" });
    }
  }
  return [...grouped.values()]
    .sort((a, b) => a.name.localeCompare(b.name, "ru-RU"))
    .map(prepareClientRow);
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

export function bootstrapSalary(section, { onSwitchCompanySection } = {}) {
  if (!section) return { setActive() {} };

  const byId = (id) => document.getElementById(id);
  const companyTabButtons = [...section.querySelectorAll("[data-company-tab]")];
  const dateFromInput = byId("salary-date-from");
  const dateToInput = byId("salary-date-to");
  const presetButtons = [...section.querySelectorAll("[data-salary-preset]")];
  const viewTabButtons = [...section.querySelectorAll("[data-salary-view]")];
  const clientTypeGroup = byId("salary-client-type-group");
  const clientTypeButtons = [...section.querySelectorAll("[data-salary-client-type]")];
  const refreshButton = byId("salary-refresh");
  const ledger = byId("salary-ledger");
  const ledgerSalary = byId("salary-total-payout");
  const ledgerPercent = byId("salary-total-percent");
  const ledgerAccrued = byId("salary-total-accrued");
  const ledgerWorksTotal = byId("salary-total-works");
  const ledgerCompany = byId("salary-total-company");
  const ledgerPaidWrap = byId("salary-total-paid-wrap");
  const ledgerPaid = byId("salary-total-paid");
  const ledgerOrders = byId("salary-total-orders");
  const ledgerOrdersSub = byId("salary-total-orders-sub");
  const ledgerEmployees = byId("salary-total-employees");
  const ledgerEmployeesSub = byId("salary-total-employees-sub");
  const feedback = byId("salary-feedback");
  const rankingFrame = byId("salary-ranking-frame");
  const rankingBody = byId("salary-ranking-body");
  const sortButtons = [...section.querySelectorAll("[data-salary-sort]")];
  const popover = byId("salary-breakdown-popover");

  // Payout History panel
  const historyPanel = byId("salary-history-panel");
  const historyLedger = byId("salary-history-ledger");
  const historyTotalAmount = byId("salary-history-total-amount");
  const historyTotalPeriod = byId("salary-history-total-period");
  const historyTotalCount = byId("salary-history-total-count");
  const historyTotalEmployees = byId("salary-history-total-employees");
  const historyDesksList = byId("salary-history-desks-list");
  const historySearch = byId("salary-history-search");
  const historyEmployeeHost = byId("salary-history-employee-host");
  const historyCashDeskHost = byId("salary-history-cashdesk-host");
  const historyCount = byId("salary-history-count");
  const historyFeedback = byId("salary-history-feedback");
  const historyFrame = byId("salary-history-frame");
  const historyBody = byId("salary-history-body");

  // Drill-down dialog
  const dialog = byId("salary-employee-dialog");
  const dialogTitle = byId("salary-dialog-title");
  const dialogMeta = byId("salary-dialog-meta");
  const dialogClose = byId("salary-dialog-close");
  const dialogSummary = byId("salary-dialog-summary");
  const dialogDateFrom = byId("salary-detail-date-from");
  const dialogDateTo = byId("salary-detail-date-to");
  const dialogPresetButtons = [...dialog.querySelectorAll("[data-salary-detail-preset]")];
  const dialogClientTypeButtons = [...dialog.querySelectorAll("[data-salary-detail-client-type]")];
  const dialogRefresh = byId("salary-detail-refresh");
  const dialogTabButtons = [...dialog.querySelectorAll("[data-salary-detail-tab]")];
  const dialogSearch = byId("salary-detail-search");
  const dialogCount = byId("salary-detail-count");
  const dialogStatus = byId("salary-dialog-status");
  const dialogTableWrap = byId("salary-detail-table-wrap");
  const dialogRows = byId("salary-detail-rows");
  const dialogWorkOrdersWrap = byId("salary-detail-work-orders-wrap");
  const dialogWorkOrdersRows = byId("salary-detail-work-orders-rows");
  const dialogClientsWrap = byId("salary-detail-clients-wrap");
  const dialogClientsRows = byId("salary-detail-clients-rows");
  const dialogPayoutsWrap = byId("salary-detail-payouts-wrap");
  const dialogPayoutsRows = byId("salary-detail-payouts-rows");
  const dialogFooter = byId("salary-dialog-footer");
  const payoutOpenBtn = byId("salary-payout-open-btn");

  // Payout modal
  const payoutDialog = byId("salary-payout-dialog");
  const payoutMeta = byId("salary-payout-meta");
  const payoutClose = byId("salary-payout-close");
  const payoutForm = byId("salary-payout-form");
  const payoutFeedback = byId("salary-payout-feedback");
  const payoutSummary = byId("salary-payout-summary");
  const payoutCashDeskHost = byId("salary-payout-cashdesk-host");
  const payoutCashDeskBalance = byId("salary-payout-cashdesk-balance");
  const payoutAmountInput = byId("salary-payout-amount");
  const payoutFillBtn = byId("salary-payout-fill-available");
  const payoutAdvanceNotice = byId("salary-payout-advance-notice");
  const payoutCashNotice = byId("salary-payout-cash-notice");
  const payoutMonthInput = byId("salary-payout-month");
  const payoutCommentInput = byId("salary-payout-comment");
  const payoutPrintCheckbox = byId("salary-payout-print-after");
  const payoutCancelBtn = byId("salary-payout-cancel");
  const payoutSubmitBtn = byId("salary-payout-submit");

  let active = false;
  let salaryView = "accruals";
  let clientType = "all";
  let sortKey = "availableAmount";
  let sortDir = "desc";
  let rankingData = null;
  let rankingController = null;
  let historyData = null;
  let historyPeriodKey = "";
  let historyController = null;
  let historyEmployeeFilter = "";
  let historyCashDeskFilter = "";
  let historyEmployeeSelectCtrl = null;
  let historyCashDeskSelectCtrl = null;
  let detailController = null;
  let detailData = null;
  let detailWorkOrders = [];
  let detailClients = [];
  let detailPayouts = [];
  let detailEmployee = null;
  let detailClientType = "all";
  let detailTab = "works";
  let popoverAnchor = null;
  let payoutContext = null;
  let payoutContextController = null;
  let selectedCashDeskId = "";
  let cashDeskSelectCtrl = null;
  let payoutSubmitting = false;

  const initialPeriod = currentMonthRange();
  dateFromInput.value = initialPeriod.from;
  dateToInput.value = initialPeriod.to;

  function presetRange(preset) {
    if (preset === "first-half") return firstHalfMonthRange();
    if (preset === "second-half") return secondHalfMonthRange();
    if (preset === "prev-month") return previousMonthRange();
    if (preset === "quarter") return currentQuarterRange();
    if (preset === "year") return currentYearRange();
    return currentMonthRange();
  }

  function syncPresetState() {
    const from = dateFromInput.value;
    const to = dateToInput.value;
    for (const button of presetButtons) {
      const range = presetRange(button.dataset.salaryPreset);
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
    addRow("Всего заработал (100%)", formatMoney(employee.worksTotal));
    addRow(
      `Зарплата сотрудника (${employee.salaryPercent}%)`,
      formatMoney(employee.salaryAmount),
      "personnel-profit-popover__row--total" + (employee.salaryAmount < 0 ? " personnel-profit-popover__row--loss" : ""),
    );
    addRow(`Идёт компании (${employee.companyPercent}%)`, formatMoney(employee.companyAmount));
    if ((employee.previousOverpayment || 0) > 0) {
      addRow("Переплата с прошлых периодов", `−${formatMoney(employee.previousOverpayment)}`);
    }
    if ((employee.paidAmount || 0) > 0) {
      addRow("Выдано за период", formatMoney(employee.paidAmount));
    }
    if ((employee.paidAmount || 0) > 0 || (employee.previousOverpayment || 0) > 0 || (employee.overpaymentAmount || 0) > 0) {
      if ((employee.overpaymentAmount || 0) > 0) {
        addRow("Переплата (на след. период)", `−${formatMoney(employee.overpaymentAmount)}`, "personnel-profit-popover__row--loss");
      } else {
        addRow("Доступно к выдаче", formatMoney(employee.availableAmount ?? employee.salaryAmount));
      }
    }
    addRow(
      "Заказы / работы",
      `${integerFormatter.format(employee.workOrdersCount)} з/н · ${integerFormatter.format(employee.worksCount)} раб.`,
    );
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
      const widths = ["180px", "42px", "64px", "88px", "140px", "16px"];
      for (const width of widths) {
        const td = document.createElement("td");
        const bar = el("div", "personnel-skeleton-bar");
        bar.style.width = width;
        if (width === "42px" || width === "64px" || width === "88px" || width === "140px") {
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
      const key = button.dataset.salarySort;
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

  function employeeSortValue(emp, key) {
    if (key === "availableAmount") {
      if ((emp.overpaymentAmount || 0) > 0) return -(emp.overpaymentAmount || 0);
      return emp.availableAmount ?? emp.salaryAmount ?? 0;
    }
    if (key === "paidAmount") return emp.paidAmount || 0;
    return emp[key] ?? 0;
  }

  function sortedEmployees(employees) {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...employees].sort((a, b) => {
      if (sortKey === "name") {
        return a.name.localeCompare(b.name, "ru-RU") * dir;
      }
      const diff = (employeeSortValue(a, sortKey) - employeeSortValue(b, sortKey)) * dir;
      if (diff !== 0) return diff;
      return (b.salaryAmount - a.salaryAmount) || a.name.localeCompare(b.name, "ru-RU");
    });
  }

  function renderLedger(summary) {
    ledger.hidden = false;
    const totalAvailable = summary.availableAmount ?? summary.salaryAmount;
    const totalPaid = summary.paidAmount || 0;
    const totalOverpayment = summary.overpaymentAmount || 0;
    ledgerSalary.textContent = totalOverpayment > 0 && totalAvailable <= 0
      ? `−${formatMoney(totalOverpayment)}`
      : formatMoney(totalAvailable);
    ledgerSalary.classList.toggle("personnel-ledger__value--profit", totalAvailable > 0);
    ledgerSalary.classList.toggle("personnel-ledger__value--loss", totalOverpayment > 0 && totalAvailable <= 0);

    ledgerPercent.textContent = `${summary.salaryPercent}%`;
    if (ledgerAccrued) ledgerAccrued.textContent = formatMoney(summary.salaryAmount);
    ledgerWorksTotal.textContent = formatMoney(summary.worksTotal);
    ledgerCompany.textContent = formatMoney(summary.companyAmount);
    const hasPayoutStats = totalPaid > 0 || (summary.previousOverpayment || 0) > 0 || totalOverpayment > 0;
    if (ledgerPaidWrap) {
      ledgerPaidWrap.hidden = !hasPayoutStats;
      if (hasPayoutStats) {
        ledgerPaid.textContent = formatMoney(totalPaid);
      }
    }
    ledgerOrders.textContent = integerFormatter.format(summary.workOrdersCount);
    ledgerOrdersSub.textContent = `${integerFormatter.format(summary.liveClients)} кл. · ${integerFormatter.format(summary.worksCount)} работ`;
    ledgerEmployees.textContent = pluralMechanics(summary.employeesCount);
    ledgerEmployeesSub.textContent = `с начислением: ${integerFormatter.format(summary.activeEmployeesCount)}`;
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
        el("strong", "", "В группе «Автомеханики» нет активных сотрудников"),
        el("p", "", "Проверьте состав группы «Автомеханики» в справочнике «Сотрудники» в 1С."),
      );
      td.append(empty);
      tr.append(td);
      rankingBody.append(tr);
      return;
    }

    const maxPositiveScale = Math.max(
      ...list.map((item) => Math.max(0, item.salaryAmount || 0, item.availableAmount ?? item.salaryAmount ?? 0)),
      1,
    );

    list.forEach((employee) => {
      const paidAmt = employee.paidAmount || 0;
      const prevOver = employee.previousOverpayment || 0;
      const availAmt = employee.availableAmount ?? employee.salaryAmount;
      const overAmt = employee.overpaymentAmount || 0;
      const isZeroAll = employee.salaryAmount === 0 && paidAmt === 0 && prevOver === 0;
      const tr = document.createElement("tr");
      tr.tabIndex = 0;
      tr.dataset.employeeId = employee.id;
      if (isZeroAll) tr.classList.add("salary-row--zero");
      tr.setAttribute(
        "aria-label",
        `${employee.name}: выдано ${formatMoney(paidAmt)}, к выдаче ${overAmt > 0 ? `переплата ${formatMoney(overAmt)}` : formatMoney(availAmt)}. Нажмите, чтобы открыть выполненные работы.`,
      );

      // Employee Name (no competitive rank column)
      const empTd = el("td", "personnel-employee-cell");
      empTd.append(el("span", "personnel-employee-name", employee.name));

      // Live Clients
      const clientsTd = el("td", "personnel-col-num personnel-clients-cell");
      clientsTd.append(
        el("span", "personnel-mobile-label", "Живые клиенты"),
        el("span", "personnel-clients-count", integerFormatter.format(employee.liveClients)),
      );

      // Work orders & works count
      const ordersTd = el("td", "personnel-col-num personnel-qty-cell");
      ordersTd.append(el("span", "personnel-mobile-label", "Заказ-наряды"));
      const ordersWrap = el("span", "personnel-qty-value", `${integerFormatter.format(employee.workOrdersCount)} `);
      ordersWrap.append(el("span", "personnel-qty-unit", "з/н"));
      ordersTd.append(ordersWrap);

      // Paid amount (separate column)
      const paidTd = el("td", "personnel-col-num salary-paid-cell");
      paidTd.append(el("span", "personnel-mobile-label", "Выдано"));
      const paidWrap = el("div", "salary-paid-wrap");
      const paidVal = el(
        "span",
        "salary-paid-value" + (paidAmt > 0 ? " salary-paid-value--has" : " salary-paid-value--zero"),
        formatMoney(paidAmt),
      );
      paidWrap.append(paidVal);
      if (prevOver > 0) {
        paidWrap.append(el("span", "salary-paid-prev", `аванс ${formatMoney(prevOver)}`));
      }
      paidTd.append(paidWrap);

      // Remaining to pay (green live indicator + hover/focus breakdown)
      const salaryTd = el("td", "personnel-col-num personnel-profit-cell");
      salaryTd.append(el("span", "personnel-mobile-label", "К выдаче (нажмите для детализации)"));
      const trigger = el("button", "personnel-profit-trigger");
      trigger.type = "button";
      trigger.setAttribute(
        "aria-label",
        `К выдаче ${overAmt > 0 ? `переплата ${formatMoney(overAmt)}` : formatMoney(availAmt)}. Начислено ${formatMoney(employee.salaryAmount)}, выдано ${formatMoney(paidAmt)}, всего работы ${formatMoney(employee.worksTotal)}.`,
      );
      const mainRow = el("span", "personnel-profit-main");
      const isFullyPaid = overAmt === 0 && availAmt <= 0.004 && (paidAmt > 0 || prevOver > 0);
      const displayMainText = overAmt > 0
        ? `−${formatMoney(overAmt)}`
        : formatMoney(availAmt);
      const amountClass = "personnel-profit-amount"
        + (overAmt > 0
          ? " personnel-profit-amount--loss"
          : (availAmt <= 0.004 ? " salary-amount--zero" : ""));
      const amountNode = el("span", amountClass, displayMainText);
      const suffixText = overAmt > 0
        ? "аванс"
        : isFullyPaid
          ? "выдано"
          : `${employee.salaryPercent}%`;
      const pctNode = el(
        "span",
        "personnel-profit-margin" + (overAmt > 0 ? " salary-margin--advance" : isFullyPaid ? " salary-margin--paid" : ""),
        suffixText,
      );
      mainRow.append(amountNode, pctNode);

      const track = el("span", "personnel-share-track");
      track.setAttribute("aria-hidden", "true");
      const fill = el("span", "personnel-share-fill" + (overAmt > 0 ? " personnel-share-fill--loss" : ""));
      const share = overAmt > 0
        ? Math.max(8, Math.min(100, Math.round((overAmt / maxPositiveScale) * 100)))
        : availAmt > 0.004
          ? Math.max(4, Math.min(100, Math.round((availAmt / maxPositiveScale) * 100)))
          : 0;
      fill.style.width = `${share}%`;
      track.append(fill);

      trigger.append(mainRow, track);
      if (paidAmt > 0 || prevOver > 0 || overAmt > 0) {
        trigger.append(el("span", "salary-accrued-note", `из ${formatMoney(employee.salaryAmount)}`));
      }
      trigger.addEventListener("mouseenter", () => showPopover(trigger, employee));
      trigger.addEventListener("mouseleave", hidePopover);
      trigger.addEventListener("focus", () => showPopover(trigger, employee));
      trigger.addEventListener("blur", hidePopover);
      trigger.addEventListener("click", (event) => {
        event.stopPropagation();
        if (popoverAnchor === trigger && !popover.hidden) {
          hidePopover();
        } else {
          showPopover(trigger, employee);
        }
      });
      salaryTd.append(trigger);

      // Row arrow cue
      const arrowTd = el("td", "personnel-arrow-cell");
      const chevron = el("span", "personnel-row-chevron");
      chevron.append(chevronSvg());
      arrowTd.append(chevron);

      tr.append(empTd, clientsTd, ordersTd, paidTd, salaryTd, arrowTd);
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
      if (!response.ok || !payload || payload.view !== "salaryRanking") {
        throw new Error(payload?.message || "Не удалось загрузить заработную плату автомехаников из 1С.");
      }
      rankingData = payload;
      renderRanking();
    } catch (error) {
      if (controller.signal.aborted) return;
      rankingBody.replaceChildren();
      rankingFrame.hidden = true;
      setFeedback(
        error instanceof Error ? error.message : "Не удалось загрузить данные по заработной плате.",
        "error",
        () => loadRanking(),
      );
    } finally {
      if (rankingController === controller) {
        refreshButton.disabled = false;
      }
    }
  }

  function isReadOnlySession() {
    const user = window.aggregatorAuthState?.user;
    return Boolean(user && !user.isAdmin && user.readOnly);
  }

  function renderDetailSummary(employee) {
    dialogSummary.replaceChildren();
    const avail = employee.availableAmount ?? employee.salaryAmount ?? 0;
    const over = employee.overpaymentAmount || 0;
    const prevOver = employee.previousOverpayment || 0;
    const paid = employee.paidAmount || 0;

    const stats = [
      over > 0
        ? {
            label: "Переплата (на след. начисление)",
            value: `−${formatMoney(over)}`,
            cls: "is-loss",
          }
        : {
            label: prevOver > 0 ? `Доступно (учтён аванс −${formatMoney(prevOver)})` : "Доступно к выдаче",
            value: formatMoney(avail),
            cls: avail > 0 ? "is-profit" : "",
          },
      {
        label: `Начислено (${employee.salaryPercent}%) / работы (100%)`,
        value: `${formatMoney(employee.salaryAmount)} из ${formatMoney(employee.worksTotal)}`,
        cls: "",
      },
      {
        label: "Выдано за период",
        value: formatMoney(paid),
        cls: "",
      },
      {
        label: `Компании (${employee.companyPercent}%) · заказы`,
        value: `${formatMoney(employee.companyAmount)} · ${integerFormatter.format(employee.workOrdersCount)} з/н`,
        cls: "",
      },
    ];
    for (const stat of stats) {
      const box = el("div", "personnel-dialog__stat");
      box.append(el("span", "", stat.label), el("strong", stat.cls, stat.value));
      dialogSummary.append(box);
    }
    if (payoutOpenBtn) {
      payoutOpenBtn.hidden = isReadOnlySession();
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
    const from = dialogDateFrom.value;
    const to = dialogDateTo.value;
    for (const button of dialogPresetButtons) {
      const range = presetRange(button.dataset.salaryDetailPreset);
      button.classList.toggle("is-active", Boolean(range && range.from === from && range.to === to));
    }
    for (const button of dialogClientTypeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.salaryDetailClientType === detailClientType));
    }
  }

  function syncDialogTabState() {
    for (const button of dialogTabButtons) {
      const tab = button.dataset.salaryDetailTab;
      button.setAttribute("aria-selected", String(tab === detailTab));
      if (tab === "works") {
        button.textContent = detailData
          ? `Работы (${integerFormatter.format(detailData.items.length)})`
          : "Работы";
      } else if (tab === "workOrders") {
        button.textContent = detailData
          ? `Заказ-наряды (${integerFormatter.format(detailWorkOrders.length)})`
          : "Заказ-наряды";
      } else if (tab === "clients") {
        button.textContent = detailData
          ? `Уникальные клиенты (${integerFormatter.format(detailClients.length)})`
          : "Уникальные клиенты";
      } else if (tab === "payouts") {
        button.textContent = detailData
          ? `Выплаты (${integerFormatter.format(detailPayouts.length)})`
          : "Выплаты";
      }
    }
    if (detailTab === "clients") {
      dialogSearch.placeholder = "Поиск по марке, модели, госномеру или телефону";
      dialogSearch.setAttribute("aria-label", "Поиск уникальных клиентов");
    } else if (detailTab === "workOrders") {
      dialogSearch.placeholder = "Поиск по заказ-наряду, работе, клиенту или дате";
      dialogSearch.setAttribute("aria-label", "Поиск заказ-нарядов");
    } else if (detailTab === "payouts") {
      dialogSearch.placeholder = "Поиск по номеру РКО, кассе, сумме или комментарию";
      dialogSearch.setAttribute("aria-label", "Поиск выплат зарплаты");
    } else {
      dialogSearch.placeholder = "Поиск по работе, клиенту или заказ-наряду";
      dialogSearch.setAttribute("aria-label", "Поиск выполненных работ");
    }
  }

  function renderDetailWorks() {
    if (!detailData) return;
    dialogWorkOrdersWrap.hidden = true;
    dialogClientsWrap.hidden = true;
    if (dialogPayoutsWrap) dialogPayoutsWrap.hidden = true;
    const query = dialogSearch.value.trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];

    const allItems = detailData.items;
    const filtered = allItems.filter((item) => {
      if (!terms.length) return true;
      const paymentText = item.paymentMode === "card" ? "карта" : "наличные";
      const haystack = `${item.workName} ${item.clientName} ${item.documentName} ${formatDisplayDate(item.date)} ${paymentText}`
        .toLocaleLowerCase("ru-RU");
      return terms.every((term) => haystack.includes(term));
    });

    dialogCount.textContent = filtered.length === allItems.length
      ? `Работ: ${integerFormatter.format(allItems.length)}`
      : `Найдено ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(allItems.length)}`;

    dialogRows.replaceChildren();
    if (!filtered.length) {
      dialogTableWrap.hidden = true;
      setDialogStatus(
        allItems.length
          ? "По вашему запросу работы не найдены. Попробуйте изменить строку поиска."
          : "За выбранный период нет выполненных работ по завершённым заказ-нарядам.",
      );
      dialogFooter.hidden = true;
      return;
    }

    setDialogStatus("");
    dialogTableWrap.hidden = false;
    let visibleWorkAmount = 0;
    let visibleSalary = 0;
    let visibleCompany = 0;

    const fragment = document.createDocumentFragment();
    for (const item of filtered) {
      visibleWorkAmount += item.workAmount;
      visibleSalary += item.salaryAmount;
      visibleCompany += item.companyAmount;

      const tr = document.createElement("tr");

      // Date & document
      const docTd = document.createElement("td");
      docTd.dataset.col = "document";
      docTd.append(
        el("span", "personnel-doc-date", formatDisplayDate(item.date)),
        el("span", "personnel-doc-name", item.documentName || "Заказ-наряд"),
      );
      const badges = el("div", "personnel-doc-badges");
      if (item.paymentMode === "card") {
        badges.append(el("span", "personnel-payment-badge personnel-payment-badge--card", "Карта (без +5%)"));
      } else {
        badges.append(el("span", "personnel-payment-badge", "Наличные"));
      }
      docTd.append(badges);

      // Client
      const clientTd = document.createElement("td");
      clientTd.dataset.col = "client";
      clientTd.append(el("span", "personnel-client-name", item.clientName || "Розничный покупатель"));
      if (detailData.clientType === "all") {
        clientTd.append(el("span", "personnel-client-tag", item.clientType === "legal" ? "Юр. лицо" : "Физ. лицо"));
      }

      // Work name
      const workTd = document.createElement("td");
      workTd.dataset.col = "work";
      workTd.append(
        el("span", "personnel-mobile-label", "Работа"),
        el("span", "salary-work-name", item.workName || "Работа"),
      );

      // Quantity
      const qtyTd = el("td", "personnel-col-num");
      qtyTd.append(
        el("span", "personnel-mobile-label", "Кол-во"),
        el("span", "", quantityFormatter.format(item.quantity)),
      );

      // Base work amount (100%)
      const baseTd = el("td", "personnel-col-num");
      baseTd.append(
        el("span", "personnel-mobile-label", "Всего (100%)"),
        el("span", "personnel-price-main", formatMoney(item.workAmount)),
      );
      if (Math.abs(item.documentAmount - item.workAmount) > 0.01) {
        baseTd.append(el("span", "personnel-price-cost", `в ЗН ${formatMoney(item.documentAmount)}`));
      }

      // Mechanic salary (60%) & company share (40%)
      const payTd = el("td", "personnel-col-num");
      payTd.append(
        el("span", "personnel-mobile-label", "Зарплата (60%) и компании (40%)"),
        el(
          "span",
          "personnel-sum-profit" + (item.salaryAmount < 0 ? " personnel-sum-profit--loss" : ""),
          formatMoney(item.salaryAmount),
        ),
        el("span", "personnel-price-cost", `комп. ${formatMoney(item.companyAmount)}`),
      );

      tr.append(docTd, clientTd, workTd, qtyTd, baseTd, payTd);
      fragment.append(tr);
    }
    dialogRows.append(fragment);

    const roundedTotal = Math.round(visibleWorkAmount * 100) / 100;
    const roundedSalary = Math.round(visibleSalary * 100) / 100;
    const roundedCompany = Math.round(visibleCompany * 100) / 100;

    dialogFooter.hidden = false;
    dialogFooter.replaceChildren();
    const totals = el("div", "personnel-dialog__footer-totals");
    const addTotal = (label, value, cls = "") => {
      const span = el("span", "", `${label}: `);
      span.append(el("strong", cls, value));
      totals.append(span);
    };
    addTotal("Работ", integerFormatter.format(filtered.length));
    addTotal("Всего (100%)", formatMoney(roundedTotal));
    addTotal("Компании (40%)", formatMoney(roundedCompany));
    addTotal("Зарплата (60%)", formatMoney(roundedSalary), roundedSalary < 0 ? "is-loss" : "is-profit");
    dialogFooter.append(totals);
  }

  function renderDetailWorkOrders() {
    if (!detailData) return;
    dialogTableWrap.hidden = true;
    dialogClientsWrap.hidden = true;
    if (dialogPayoutsWrap) dialogPayoutsWrap.hidden = true;
    const query = dialogSearch.value.trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];

    const filtered = detailWorkOrders.filter((wo) => {
      if (!terms.length) return true;
      return terms.every((term) => wo.haystack.includes(term));
    });

    dialogCount.textContent = filtered.length === detailWorkOrders.length
      ? `Заказ-нарядов: ${integerFormatter.format(detailWorkOrders.length)}`
      : `Найдено ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(detailWorkOrders.length)}`;

    dialogWorkOrdersRows.replaceChildren();
    if (!filtered.length) {
      dialogWorkOrdersWrap.hidden = true;
      setDialogStatus(
        detailWorkOrders.length
          ? "По вашему запросу заказ-наряды не найдены. Попробуйте изменить строку поиска."
          : "За выбранный период нет завершённых заказ-нарядов.",
      );
      dialogFooter.hidden = true;
      return;
    }

    setDialogStatus("");
    dialogWorkOrdersWrap.hidden = false;
    let visibleWorkAmount = 0;
    let visibleCompany = 0;
    let visibleSalary = 0;

    const fragment = document.createDocumentFragment();
    for (const wo of filtered) {
      visibleWorkAmount += wo.workAmount;
      visibleCompany += wo.companyAmount;
      visibleSalary += wo.salaryAmount;

      const tr = document.createElement("tr");

      // Date & document
      const docTd = document.createElement("td");
      docTd.dataset.col = "document";
      docTd.append(
        el("span", "personnel-doc-date", formatDisplayDate(wo.date)),
        el("span", "personnel-doc-name", wo.documentName),
      );
      const badges = el("div", "personnel-doc-badges");
      if (wo.paymentMode === "card") {
        badges.append(el("span", "personnel-payment-badge personnel-payment-badge--card", "Карта (без +5%)"));
      } else {
        badges.append(el("span", "personnel-payment-badge", "Наличные"));
      }
      docTd.append(badges);

      // Client
      const clientTd = document.createElement("td");
      clientTd.dataset.col = "client";
      clientTd.append(el("span", "personnel-client-name", wo.clientName));
      if (detailData.clientType === "all") {
        clientTd.append(el("span", "personnel-client-tag", wo.clientType === "legal" ? "Юр. лицо" : "Физ. лицо"));
      }

      // Executed works list
      const worksTd = el("td", "personnel-wo-goods-cell");
      worksTd.dataset.col = "goods";
      worksTd.append(el("span", "personnel-mobile-label", "Выполненные работы"));
      const worksList = el("ul", "personnel-wo-items");
      for (const work of wo.works) {
        const li = el("li", "personnel-wo-item");
        li.append(
          el("span", "salary-wo-work-title", work.workName),
          el("span", "personnel-wo-item__qty", formatMoney(work.workAmount)),
        );
        worksList.append(li);
      }
      worksTd.append(
        worksList,
        el("div", "personnel-wo-items-meta", `работ: ${integerFormatter.format(wo.worksCount)}`),
      );

      // Total base (100%)
      const totalTd = el("td", "personnel-col-num");
      totalTd.append(
        el("span", "personnel-mobile-label", "Всего (100%)"),
        el("span", "personnel-sum-retail", formatMoney(wo.workAmount)),
      );

      // Company share (40%)
      const companyTd = el("td", "personnel-col-num");
      companyTd.append(
        el("span", "personnel-mobile-label", "Компании (40%)"),
        el("span", "personnel-price-main", formatMoney(wo.companyAmount)),
      );

      // Mechanic salary (60%)
      const salaryTd = el("td", "personnel-col-num");
      salaryTd.append(
        el("span", "personnel-mobile-label", "Зарплата (60%)"),
        el(
          "span",
          "personnel-wo-profit" + (wo.salaryAmount < 0 ? " personnel-wo-profit--loss" : ""),
          formatMoney(wo.salaryAmount),
        ),
        el("span", "personnel-wo-margin", "60%"),
      );

      tr.append(docTd, clientTd, worksTd, totalTd, companyTd, salaryTd);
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
    addTotal("Заказ-нарядов", integerFormatter.format(filtered.length));
    addTotal("Всего (100%)", formatMoney(Math.round(visibleWorkAmount * 100) / 100));
    addTotal("Компании (40%)", formatMoney(Math.round(visibleCompany * 100) / 100));
    addTotal("Зарплата (60%)", formatMoney(Math.round(visibleSalary * 100) / 100), visibleSalary < 0 ? "is-loss" : "is-profit");
    dialogFooter.append(totals);
  }

  function renderDetailClients() {
    if (!detailData) return;
    dialogTableWrap.hidden = true;
    dialogWorkOrdersWrap.hidden = true;
    if (dialogPayoutsWrap) dialogPayoutsWrap.hidden = true;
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

      const idxTd = el("td", "personnel-clients-table__col-num");
      idxTd.dataset.col = "index";
      idxTd.append(el("span", "personnel-client-index", String(index + 1)));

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

      const modelTd = document.createElement("td");
      modelTd.dataset.col = "model";
      modelTd.append(el("span", "personnel-mobile-label", "Модель"));
      modelTd.append(
        client.model
          ? el("span", "personnel-client-model", client.model)
          : el("span", "personnel-client-empty", "—"),
      );

      const plateTd = document.createElement("td");
      plateTd.dataset.col = "plate";
      plateTd.append(el("span", "personnel-mobile-label", "Госномер"));
      plateTd.append(
        client.plate
          ? el("span", "personnel-client-plate", client.plate)
          : el("span", "personnel-client-empty", "—"),
      );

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

  function renderDetailPayouts() {
    if (!detailData || !dialogPayoutsWrap || !dialogPayoutsRows) return;
    dialogTableWrap.hidden = true;
    dialogWorkOrdersWrap.hidden = true;
    dialogClientsWrap.hidden = true;

    const query = dialogSearch.value.trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];
    const filtered = detailPayouts.filter((p) => {
      if (!terms.length) return true;
      const haystack = `${p.documentNumber} ${p.documentName} ${p.cashDeskName} ${p.reason} ${p.comment} ${formatDisplayDate(p.date)} ${formatMonthLabelRu(p.periodMonth)} ${p.amount}`
        .toLocaleLowerCase("ru-RU");
      return terms.every((t) => haystack.includes(t));
    });

    dialogCount.textContent = filtered.length === detailPayouts.length
      ? `Выплат: ${integerFormatter.format(detailPayouts.length)}`
      : `Найдено ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(detailPayouts.length)}`;

    dialogPayoutsRows.replaceChildren();
    if (!filtered.length) {
      dialogPayoutsWrap.hidden = true;
      setDialogStatus(
        detailPayouts.length
          ? "По вашему запросу выплаты не найдены."
          : "За выбранный период выплат заработной платы из кассы ещё не было.",
      );
      dialogFooter.hidden = true;
      return;
    }

    setDialogStatus("");
    dialogPayoutsWrap.hidden = false;
    let visiblePaid = 0;

    const authUser = window.aggregatorAuthState?.user;
    const fallbackIssuerName = authUser?.oneCUser?.name || authUser?.fio || "";
    const fragment = document.createDocumentFragment();
    for (const p of filtered) {
      visiblePaid += p.amount;
      const tr = document.createElement("tr");

      const docTd = document.createElement("td");
      docTd.dataset.col = "document";
      docTd.append(
        el("span", "personnel-doc-date", formatDisplayDate(p.date)),
        el("span", "personnel-doc-name", p.documentName || `Расход из кассы № ${p.documentNumber}`),
      );

      const deskTd = document.createElement("td");
      deskTd.append(
        el("span", "personnel-mobile-label", "Касса"),
        el("span", "salary-payout-desk", p.cashDeskName || "—"),
      );

      const monthTd = document.createElement("td");
      monthTd.append(
        el("span", "personnel-mobile-label", "Месяц"),
        el("span", "", formatMonthLabelRu(p.periodMonth)),
      );

      const reasonTd = document.createElement("td");
      reasonTd.dataset.col = "work";
      reasonTd.append(
        el("span", "personnel-mobile-label", "Комментарий"),
        el("span", "salary-payout-comment", p.comment || p.reason || "Выплата заработной платы"),
      );

      const amtTd = el("td", "personnel-col-num");
      amtTd.append(
        el("span", "personnel-mobile-label", "Сумма"),
        el("span", "personnel-sum-profit", formatMoney(p.amount)),
      );

      const actTd = el("td", "salary-payout-action-cell");
      const printBtn = el("button", "dg-btn dg-btn--outline salary-receipt-row-btn", "Квитанция");
      printBtn.type = "button";
      printBtn.addEventListener("click", () => {
        const receipt = buildReceiptFromPayout(
          p,
          detailData.employee,
          detailData.from,
          detailData.to,
          p.issuerName || fallbackIssuerName,
        );
        openSalaryReceiptPreview(receipt);
      });
      actTd.append(printBtn);

      tr.append(docTd, deskTd, monthTd, reasonTd, amtTd, actTd);
      fragment.append(tr);
    }
    dialogPayoutsRows.append(fragment);

    dialogFooter.hidden = false;
    dialogFooter.replaceChildren();
    const totals = el("div", "personnel-dialog__footer-totals");
    const addTotal = (label, value, cls = "") => {
      const span = el("span", "", `${label}: `);
      span.append(el("strong", cls, value));
      totals.append(span);
    };
    addTotal("Выплат", integerFormatter.format(filtered.length));
    addTotal("Итого выдано", formatMoney(Math.round(visiblePaid * 100) / 100), "is-profit");
    dialogFooter.append(totals);
  }

  function renderDetailView() {
    syncDialogTabState();
    if (!detailData) return;
    if (detailTab === "clients") {
      renderDetailClients();
    } else if (detailTab === "workOrders") {
      renderDetailWorkOrders();
    } else if (detailTab === "payouts") {
      renderDetailPayouts();
    } else {
      renderDetailWorks();
    }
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
    detailPayouts = [];
    syncDialogTabState();

    dialogRefresh.disabled = true;
    dialogMeta.textContent = `${formatDisplayDate(from)} — ${formatDisplayDate(to)}, ${clientTypeLabel(detailClientType)}`;
    dialogCount.textContent = "";
    dialogRows.replaceChildren();
    dialogWorkOrdersRows.replaceChildren();
    dialogClientsRows.replaceChildren();
    if (dialogPayoutsRows) dialogPayoutsRows.replaceChildren();
    dialogTableWrap.hidden = true;
    dialogWorkOrdersWrap.hidden = true;
    dialogClientsWrap.hidden = true;
    if (dialogPayoutsWrap) dialogPayoutsWrap.hidden = true;
    dialogFooter.hidden = true;
    setDialogStatus(
      detailTab === "clients"
        ? "Загружаем клиентов сотрудника из 1С…"
        : detailTab === "workOrders"
          ? "Загружаем заказ-наряды сотрудника из 1С…"
          : detailTab === "payouts"
            ? "Загружаем выплаты сотрудника из 1С…"
            : "Загружаем выполненные работы из 1С…",
    );

    try {
      const params = new URLSearchParams({ from, to, clientType: detailClientType });
      const response = await fetch(
        `${endpoint}/employees/${encodeURIComponent(detailEmployee.id)}?${params.toString()}`,
        { cache: "no-store", signal: controller.signal },
      );
      const payload = await response.json().catch(() => null);
      if (detailController !== controller || !dialog.open) return;
      if (!response.ok || !payload || payload.view !== "salaryDetails") {
        throw new Error(payload?.message || "Не удалось загрузить детализацию зарплаты сотрудника.");
      }
      detailData = payload;
      detailWorkOrders = buildSalaryWorkOrders(payload);
      detailClients = buildUniqueClients(payload);
      detailPayouts = Array.isArray(payload.payouts) ? payload.payouts : [];
      dialogTitle.textContent = payload.employee.name || detailEmployee.name;
      renderDetailSummary(payload.employee);
      renderDetailView();
      if (focusSearch) dialogSearch.focus();
    } catch (error) {
      if (controller.signal.aborted || !dialog.open) return;
      dialogTableWrap.hidden = true;
      dialogWorkOrdersWrap.hidden = true;
      dialogClientsWrap.hidden = true;
      if (dialogPayoutsWrap) dialogPayoutsWrap.hidden = true;
      dialogFooter.hidden = true;
      setDialogStatus(
        error instanceof Error ? error.message : "Не удалось загрузить работы сотрудника.",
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
    detailTab = "works";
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

  // --- Payout History View ("История выплат") ---
  function setHistoryFeedback(message, tone = "info", retryAction = null) {
    if (!historyFeedback) return;
    historyFeedback.replaceChildren();
    if (!message) {
      historyFeedback.hidden = true;
      delete historyFeedback.dataset.tone;
      return;
    }
    historyFeedback.hidden = false;
    historyFeedback.dataset.tone = tone;
    historyFeedback.append(el("span", "", message));
    if (retryAction) {
      const retry = el("button", "personnel-feedback__retry", "Повторить");
      retry.type = "button";
      retry.addEventListener("click", retryAction);
      historyFeedback.append(retry);
    }
  }

  function rebuildHistoryFilterControls() {
    const items = historyData?.items || [];
    const empMap = new Map();
    const deskMap = new Map();
    for (const item of items) {
      const ek = item.employeeId || item.employeeName;
      if (ek && !empMap.has(ek)) empMap.set(ek, item.employeeName || "Не указан");
      const dk = item.cashDeskId || item.cashDeskName;
      if (dk && !deskMap.has(dk)) deskMap.set(dk, item.cashDeskName || "Без кассы");
    }
    if (historyEmployeeFilter && !empMap.has(historyEmployeeFilter)) historyEmployeeFilter = "";
    if (historyCashDeskFilter && !deskMap.has(historyCashDeskFilter)) historyCashDeskFilter = "";

    const empOptions = [
      { value: "", label: "Все сотрудники" },
      ...[...empMap.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], "ru-RU"))
        .map(([value, label]) => ({ value, label })),
    ];
    const deskOptions = [
      { value: "", label: "Все кассы" },
      ...[...deskMap.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], "ru-RU"))
        .map(([value, label]) => ({ value, label })),
    ];

    if (historyEmployeeHost) {
      historyEmployeeSelectCtrl?.destroy?.();
      historyEmployeeHost.replaceChildren();
      historyEmployeeSelectCtrl = createUiKitSelect({
        ariaLabel: "Фильтр по сотруднику",
        options: empOptions,
        value: historyEmployeeFilter,
        onChange: (nextVal) => {
          historyEmployeeFilter = nextVal || "";
          renderHistoryTable();
        },
      });
      historyEmployeeHost.append(historyEmployeeSelectCtrl.el);
    }

    if (historyCashDeskHost) {
      historyCashDeskSelectCtrl?.destroy?.();
      historyCashDeskHost.replaceChildren();
      historyCashDeskSelectCtrl = createUiKitSelect({
        ariaLabel: "Фильтр по кассе",
        options: deskOptions,
        value: historyCashDeskFilter,
        onChange: (nextVal) => {
          historyCashDeskFilter = nextVal || "";
          renderHistoryTable();
        },
      });
      historyCashDeskHost.append(historyCashDeskSelectCtrl.el);
    }
  }

  function renderHistoryTable() {
    if (!historyData || !historyBody) return;
    const allItems = historyData.items || [];
    const query = (historySearch?.value || "").trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];

    const filtered = allItems.filter((item) => {
      if (historyEmployeeFilter) {
        const ek = item.employeeId || item.employeeName;
        if (ek !== historyEmployeeFilter) return false;
      }
      if (historyCashDeskFilter) {
        const dk = item.cashDeskId || item.cashDeskName;
        if (dk !== historyCashDeskFilter) return false;
      }
      if (!terms.length) return true;
      const haystack = [
        item.documentNumber,
        item.documentName,
        formatDisplayDate(item.date),
        formatMonthLabelRu(item.periodMonth),
        item.employeeName,
        item.employeePosition,
        item.cashDeskName,
        item.reason,
        item.comment,
        String(item.amount),
      ].join(" ").toLocaleLowerCase("ru-RU");
      return terms.every((term) => haystack.includes(term));
    });

    // Update summary ledger (reflects current filtered rows when filters are active)
    const filteredTotal = Math.round(filtered.reduce((sum, r) => sum + r.amount, 0) * 100) / 100;
    const uniqueEmps = new Set(filtered.map((r) => r.employeeId || r.employeeName).filter(Boolean)).size;
    const deskTotals = new Map();
    for (const r of filtered) {
      const k = r.cashDeskName || "Без кассы";
      deskTotals.set(k, Math.round(((deskTotals.get(k) || 0) + r.amount) * 100) / 100);
    }

    if (historyLedger) historyLedger.hidden = false;
    if (historyTotalAmount) historyTotalAmount.textContent = formatMoney(filteredTotal);
    if (historyTotalPeriod) {
      historyTotalPeriod.textContent = `${formatDisplayDate(historyData.from)} — ${formatDisplayDate(historyData.to)}`;
    }
    if (historyTotalCount) historyTotalCount.textContent = integerFormatter.format(filtered.length);
    if (historyTotalEmployees) historyTotalEmployees.textContent = `сотрудников: ${integerFormatter.format(uniqueEmps)}`;
    if (historyDesksList) {
      historyDesksList.replaceChildren();
      if (!deskTotals.size) {
        historyDesksList.append(el("span", "salary-history-desk-empty", "—"));
      } else {
        for (const [deskName, sum] of deskTotals.entries()) {
          const row = el("div", "salary-history-desk-row");
          row.append(el("span", "salary-history-desk-name", deskName), el("strong", "", formatMoney(sum)));
          historyDesksList.append(row);
        }
      }
    }
    if (historyCount) {
      historyCount.textContent = filtered.length === allItems.length
        ? `Выплат: ${integerFormatter.format(allItems.length)}`
        : `Показано ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(allItems.length)}`;
    }

    historyBody.replaceChildren();
    if (!filtered.length) {
      if (historyFrame) historyFrame.hidden = true;
      setHistoryFeedback(
        allItems.length
          ? "По выбранным фильтрам выплаты не найдены."
          : "За выбранный период выплат заработной платы из кассы в 1С не было.",
        "info",
      );
      return;
    }

    setHistoryFeedback("");
    if (historyFrame) historyFrame.hidden = false;
    for (const item of filtered) {
      const tr = document.createElement("tr");

      const docTd = document.createElement("td");
      const timePart = item.date && item.date.length >= 16 && item.date.includes("T") ? ` ${item.date.slice(11, 16)}` : "";
      docTd.append(
        el("span", "personnel-doc-date", `${formatDisplayDate(item.date)}${timePart}`),
        el("span", "personnel-doc-name", item.documentName || `Расход из кассы № ${item.documentNumber}`),
      );

      const empTd = document.createElement("td");
      if (item.employeeId) {
        const empBtn = el("button", "salary-history-emp-btn", item.employeeName || "Сотрудник");
        empBtn.type = "button";
        empBtn.addEventListener("click", () => {
          const matched = rankingData?.employees?.find((e) => e.id === item.employeeId);
          openEmployeeDetails(matched || {
            id: item.employeeId,
            name: item.employeeName,
            worksTotal: 0,
            salaryAmount: 0,
            companyAmount: 0,
            salaryPercent: 60,
            companyPercent: 40,
            workOrdersCount: 0,
            worksCount: 0,
            liveClients: 0,
          });
        });
        empTd.append(empBtn);
      } else {
        empTd.append(el("span", "personnel-doc-name", item.employeeName || "—"));
      }
      if (item.employeePosition) {
        empTd.append(el("span", "personnel-doc-meta", item.employeePosition));
      }

      const deskTd = el("td", "", item.cashDeskName || "—");
      const monthTd = el("td", "", formatMonthLabelRu(item.periodMonth));

      const noteTd = document.createElement("td");
      const noteText = item.comment || item.reason || "Выплата заработной платы";
      noteTd.append(el("span", "personnel-doc-name", noteText));
      if (item.issuerName) {
        noteTd.append(el("span", "personnel-doc-meta", `Выдал: ${item.issuerName}`));
      }

      const sumTd = el("td", "personnel-col-num");
      sumTd.append(el("span", "personnel-sum-profit", formatMoney(item.amount)));

      const actTd = el("td", "salary-payout-action-cell");
      const printBtn = el("button", "dg-btn dg-btn--outline salary-receipt-row-btn", "Квитанция");
      printBtn.type = "button";
      printBtn.addEventListener("click", () => {
        openSalaryReceiptPreview(buildReceiptFromHistoryItem(item));
      });
      actTd.append(printBtn);

      tr.append(docTd, empTd, deskTd, monthTd, noteTd, sumTd, actTd);
      historyBody.append(tr);
    }
  }

  async function loadPayoutHistory(force = false) {
    const from = dateFromInput.value;
    const to = dateToInput.value;
    if (!from || !to) {
      setHistoryFeedback("Укажите даты начала и окончания периода.", "error");
      return;
    }
    if (from > to) {
      setHistoryFeedback("Дата начала периода не может быть больше даты окончания.", "error");
      return;
    }
    const periodKey = `${from}|${to}`;
    if (!force && historyData && historyPeriodKey === periodKey) {
      renderHistoryTable();
      return;
    }

    syncPresetState();
    historyController?.abort();
    const controller = new AbortController();
    historyController = controller;
    refreshButton.disabled = true;
    if (historyFrame) historyFrame.hidden = true;
    setHistoryFeedback("Загружаем историю выплат из 1С…", "info");

    try {
      const params = new URLSearchParams({ from, to });
      const response = await fetch(`${endpoint}/payouts?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (historyController !== controller) return;
      if (!response.ok || !payload || payload.view !== "salaryPayoutHistory") {
        throw new Error(payload?.message || "Не удалось загрузить историю выплат из 1С.");
      }
      historyData = payload;
      historyPeriodKey = periodKey;
      rebuildHistoryFilterControls();
      renderHistoryTable();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (historyLedger) historyLedger.hidden = true;
      if (historyFrame) historyFrame.hidden = true;
      setHistoryFeedback(
        error instanceof Error ? error.message : "Не удалось загрузить историю выплат.",
        "error",
        () => loadPayoutHistory(true),
      );
    } finally {
      if (historyController === controller) {
        refreshButton.disabled = false;
      }
    }
  }

  function setSalaryView(nextView, { reload = true } = {}) {
    if (nextView !== "accruals" && nextView !== "history") return;
    salaryView = nextView;
    hidePopover();
    const isHistory = salaryView === "history";
    for (const btn of viewTabButtons) {
      btn.setAttribute("aria-selected", String(btn.dataset.salaryView === salaryView));
    }
    if (clientTypeGroup) clientTypeGroup.hidden = isHistory;
    if (historyPanel) historyPanel.hidden = !isHistory;
    if (isHistory) {
      ledger.hidden = true;
      feedback.hidden = true;
      rankingFrame.hidden = true;
      if (reload) void loadPayoutHistory(false);
    } else {
      if (rankingData) {
        rankingFrame.hidden = false;
        renderRanking();
      } else if (reload) {
        void loadRanking();
      }
    }
  }

  for (const button of viewTabButtons) {
    button.addEventListener("click", () => setSalaryView(button.dataset.salaryView));
  }

  if (historySearch) {
    historySearch.addEventListener("input", () => renderHistoryTable());
  }

  // Company sub-tabs (mobile/tablet switcher)
  for (const button of companyTabButtons) {
    button.addEventListener("click", () => {
      onSwitchCompanySection?.(button.dataset.companyTab);
    });
  }

  for (const button of presetButtons) {
    button.addEventListener("click", () => {
      const range = presetRange(button.dataset.salaryPreset);
      dateFromInput.value = range.from;
      dateToInput.value = range.to;
      if (salaryView === "history") void loadPayoutHistory(true);
      else void loadRanking();
    });
  }

  dateFromInput.addEventListener("change", () => {
    if (dateFromInput.value && dateToInput.value && dateFromInput.value <= dateToInput.value) {
      if (salaryView === "history") void loadPayoutHistory(true);
      else void loadRanking();
    } else {
      syncPresetState();
    }
  });

  dateToInput.addEventListener("change", () => {
    if (dateFromInput.value && dateToInput.value && dateFromInput.value <= dateToInput.value) {
      if (salaryView === "history") void loadPayoutHistory(true);
      else void loadRanking();
    } else {
      syncPresetState();
    }
  });

  for (const button of clientTypeButtons) {
    button.addEventListener("click", () => {
      const nextType = button.dataset.salaryClientType;
      if (nextType === clientType) return;
      clientType = nextType;
      for (const item of clientTypeButtons) {
        item.setAttribute("aria-pressed", String(item.dataset.salaryClientType === clientType));
      }
      loadRanking();
    });
  }

  refreshButton.addEventListener("click", () => {
    if (salaryView === "history") void loadPayoutHistory(true);
    else void loadRanking();
  });

  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const key = button.dataset.salarySort;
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
    detailPayouts = [];
    detailEmployee = null;
    detailTab = "works";
  });

  // --- Salary Payout Modal ("Выдать зарплату") ---
  function setPayoutFeedback(message, tone = "error") {
    if (!payoutFeedback) return;
    payoutFeedback.replaceChildren();
    if (!message) {
      payoutFeedback.hidden = true;
      delete payoutFeedback.dataset.tone;
      return;
    }
    payoutFeedback.hidden = false;
    payoutFeedback.dataset.tone = tone;
    payoutFeedback.append(el("span", "", message));
  }

  function currentCashDesk() {
    if (!payoutContext?.cashDesks?.length) return null;
    return payoutContext.cashDesks.find((d) => d.id === selectedCashDeskId) || payoutContext.cashDesks[0] || null;
  }

  function syncPayoutNotices() {
    if (!payoutContext) {
      if (payoutAdvanceNotice) payoutAdvanceNotice.hidden = true;
      if (payoutCashNotice) payoutCashNotice.hidden = true;
      return;
    }
    const val = Number(String(payoutAmountInput.value || "").replace(",", "."));
    const amount = Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 0;
    const avail = payoutContext.balance.availableAmount || 0;
    const existingOver = payoutContext.balance.overpaymentAmount || 0;
    const desk = currentCashDesk();

    if (payoutCashDeskBalance) {
      payoutCashDeskBalance.textContent = desk ? `Остаток: ${formatMoney(desk.balance)}` : "";
    }

    if (payoutAdvanceNotice) {
      if (amount > avail + 0.004) {
        const extra = Math.round((amount - avail) * 100) / 100;
        const totalOver = Math.round((existingOver + extra) * 100) / 100;
        payoutAdvanceNotice.textContent = `Сумма превышает доступную на ${formatMoney(extra)} — переплата (${formatMoney(totalOver)}) автоматически зачтётся и уменьшит следующее начисление зарплаты.`;
        payoutAdvanceNotice.hidden = false;
      } else {
        payoutAdvanceNotice.hidden = true;
      }
    }

    if (payoutCashNotice) {
      if (desk && amount > desk.balance + 0.004) {
        payoutCashNotice.textContent = `Внимание: в кассе «${desk.name}» по данным 1С остаток ${formatMoney(desk.balance)} — меньше суммы выдачи.`;
        payoutCashNotice.hidden = false;
      } else {
        payoutCashNotice.hidden = true;
      }
    }
  }

  function renderPayoutSummary(ctx) {
    if (!payoutSummary) return;
    payoutSummary.replaceChildren();
    const b = ctx.balance;
    const rows = [
      { label: "Начислено за период (60%)", value: formatMoney(b.salaryAmount), cls: "" },
    ];
    if (b.previousOverpayment > 0) {
      rows.push({ label: "Переплата с прошлых периодов", value: `−${formatMoney(b.previousOverpayment)}`, cls: "is-loss" });
    }
    if (b.paidAmount > 0) {
      rows.push({ label: "Уже выдано за период", value: `−${formatMoney(b.paidAmount)}`, cls: "" });
    }
    if (b.overpaymentAmount > 0) {
      rows.push({ label: "Текущая переплата (аванс)", value: `−${formatMoney(b.overpaymentAmount)}`, cls: "is-loss is-total" });
    } else {
      rows.push({ label: "Доступно к выдаче", value: formatMoney(b.availableAmount), cls: "is-profit is-total" });
    }
    for (const r of rows) {
      const row = el("div", "salary-payout-summary__row" + (r.cls ? ` ${r.cls}` : ""));
      row.append(el("span", "", r.label), el("strong", "", r.value));
      payoutSummary.append(row);
    }
    if (payoutFillBtn) {
      payoutFillBtn.hidden = !(b.availableAmount > 0);
    }
  }

  function renderCashDeskSelect(ctx) {
    if (!payoutCashDeskHost) return;
    cashDeskSelectCtrl?.destroy?.();
    cashDeskSelectCtrl = null;
    payoutCashDeskHost.replaceChildren();

    const desks = ctx.cashDesks || [];
    if (!desks.length) {
      selectedCashDeskId = "";
      payoutCashDeskHost.append(el("div", "salary-payout-empty-desks", "В 1С нет доступных активных касс."));
      return;
    }
    selectedCashDeskId = ctx.defaultCashDeskId && desks.some((d) => d.id === ctx.defaultCashDeskId)
      ? ctx.defaultCashDeskId
      : desks[0].id;

    cashDeskSelectCtrl = createUiKitSelect({
      ariaLabel: "Выбор кассы списания",
      options: desks.map((d) => ({
        value: d.id,
        label: `${d.name} (${formatMoney(d.balance)})`,
      })),
      value: selectedCashDeskId,
      onChange: (nextVal) => {
        selectedCashDeskId = nextVal;
        syncPayoutNotices();
      },
    });
    payoutCashDeskHost.append(cashDeskSelectCtrl.el);
  }

  async function openPayoutDialog() {
    if (!detailEmployee || !payoutDialog || isReadOnlySession()) return;
    const from = dialogDateFrom.value;
    const to = dialogDateTo.value;
    if (!from || !to || from > to) return;

    payoutContextController?.abort();
    const controller = new AbortController();
    payoutContextController = controller;
    payoutContext = null;
    selectedCashDeskId = "";
    setPayoutFeedback("");
    payoutMeta.textContent = `${detailEmployee.name} · ${formatDisplayDate(from)} — ${formatDisplayDate(to)}`;
    payoutSummary.replaceChildren(el("div", "salary-payout-loading", "Загружаем кассы и доступную зарплату из 1С…"));
    payoutCashDeskHost.replaceChildren();
    if (payoutCashDeskBalance) payoutCashDeskBalance.textContent = "";
    payoutAmountInput.value = "";
    payoutMonthInput.value = to.slice(0, 7);
    payoutCommentInput.value = `Выплата заработной платы за ${formatDisplayDate(from)} — ${formatDisplayDate(to)}`;
    if (payoutAdvanceNotice) payoutAdvanceNotice.hidden = true;
    if (payoutCashNotice) payoutCashNotice.hidden = true;
    payoutSubmitBtn.disabled = true;

    if (!payoutDialog.open) payoutDialog.showModal();

    try {
      const params = new URLSearchParams({ from, to });
      const response = await fetch(
        `${endpoint}/employees/${encodeURIComponent(detailEmployee.id)}/payout-context?${params.toString()}`,
        { cache: "no-store", signal: controller.signal },
      );
      const payload = await response.json().catch(() => null);
      if (payoutContextController !== controller || !payoutDialog.open) return;
      if (!response.ok || !payload || payload.view !== "salaryPayoutContext") {
        throw new Error(payload?.message || "Не удалось загрузить кассы и остаток зарплаты из 1С.");
      }
      payoutContext = payload;
      renderPayoutSummary(payload);
      renderCashDeskSelect(payload);
      payoutMonthInput.value = (payload.defaultPeriodMonth || to).slice(0, 7);
      const suggested = payload.balance.availableAmount > 0 ? payload.balance.availableAmount : "";
      payoutAmountInput.value = suggested ? String(suggested) : "";
      payoutSubmitBtn.disabled = !(payload.cashDesks && payload.cashDesks.length > 0);
      syncPayoutNotices();
      payoutAmountInput.focus();
      payoutAmountInput.select();
    } catch (error) {
      if (controller.signal.aborted || !payoutDialog.open) return;
      payoutSummary.replaceChildren();
      setPayoutFeedback(error instanceof Error ? error.message : "Не удалось загрузить данные для выдачи зарплаты.");
    }
  }

  if (payoutOpenBtn) {
    payoutOpenBtn.addEventListener("click", () => openPayoutDialog());
  }
  if (payoutClose) {
    payoutClose.addEventListener("click", () => payoutDialog?.close());
  }
  if (payoutCancelBtn) {
    payoutCancelBtn.addEventListener("click", () => payoutDialog?.close());
  }
  if (payoutDialog) {
    payoutDialog.addEventListener("click", (event) => {
      if (event.target === payoutDialog && !payoutSubmitting) payoutDialog.close();
    });
    payoutDialog.addEventListener("close", () => {
      payoutContextController?.abort();
      payoutContextController = null;
      cashDeskSelectCtrl?.destroy?.();
      cashDeskSelectCtrl = null;
      payoutContext = null;
    });
  }
  if (payoutAmountInput) {
    payoutAmountInput.addEventListener("input", syncPayoutNotices);
  }
  if (payoutFillBtn) {
    payoutFillBtn.addEventListener("click", () => {
      if (payoutContext?.balance?.availableAmount > 0) {
        payoutAmountInput.value = String(payoutContext.balance.availableAmount);
        syncPayoutNotices();
        payoutAmountInput.focus();
      }
    });
  }
  if (payoutForm) {
    payoutForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (payoutSubmitting || !payoutContext || !detailEmployee) return;

      const amountRaw = Number(String(payoutAmountInput.value || "").replace(",", "."));
      const amount = Number.isFinite(amountRaw) ? Math.round(amountRaw * 100) / 100 : 0;
      if (!(amount > 0)) {
        setPayoutFeedback("Укажите сумму выдачи больше 0.");
        payoutAmountInput.focus();
        return;
      }
      if (!selectedCashDeskId) {
        setPayoutFeedback("Выберите кассу списания.");
        return;
      }
      const monthVal = (payoutMonthInput.value || "").trim();
      if (!/^\d{4}-\d{2}$/.test(monthVal)) {
        setPayoutFeedback("Укажите месяц начисления.");
        payoutMonthInput.focus();
        return;
      }

      setPayoutFeedback("");
      payoutSubmitting = true;
      payoutSubmitBtn.disabled = true;
      const overlay = showDocPostingOverlay(payoutDialog, {
        title: "Проведение выдачи зарплаты",
        subtitle: "Списываем средства из кассы в 1С…",
      });

      try {
        const response = await fetch(
          `${endpoint}/employees/${encodeURIComponent(detailEmployee.id)}/payout`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              cashDeskId: selectedCashDeskId,
              amount,
              periodMonth: `${monthVal}-01`,
              from: payoutContext.from,
              to: payoutContext.to,
              comment: (payoutCommentInput.value || "").trim(),
            }),
          },
        );
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload || payload.view !== "createSalaryPayout") {
          throw new Error(payload?.message || "Не удалось провести выдачу заработной платы в 1С.");
        }

        const shouldPrint = Boolean(payoutPrintCheckbox?.checked);
        const receiptData = payload.receipt;
        payoutDialog.close();

        // Refresh open employee details, main salary ranking, and invalidate history cache
        historyPeriodKey = "";
        void loadEmployeeDetails(false);
        void loadRanking();
        if (salaryView === "history") {
          void loadPayoutHistory(true);
        }

        if (shouldPrint && receiptData) {
          openSalaryReceiptPreview(receiptData);
        }
      } catch (error) {
        setPayoutFeedback(error instanceof Error ? error.message : "Ошибка проведения выдачи зарплаты в 1С.");
      } finally {
        overlay?.close?.();
        payoutSubmitting = false;
        if (payoutDialog.open && payoutContext?.cashDesks?.length) {
          payoutSubmitBtn.disabled = false;
        }
      }
    });
  }

  for (const button of dialogPresetButtons) {
    button.addEventListener("click", () => {
      const range = presetRange(button.dataset.salaryDetailPreset);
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
      const nextType = button.dataset.salaryDetailClientType;
      if (nextType === detailClientType) return;
      detailClientType = nextType;
      syncDialogFilterState();
      loadEmployeeDetails(false);
    });
  }

  for (const button of dialogTabButtons) {
    button.addEventListener("click", () => {
      const nextTab = button.dataset.salaryDetailTab;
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
      const next = name === "salary";
      active = next;
      if (!active) {
        hidePopover();
        return;
      }
      if (!options?.skipSectionRefresh && !refreshButton.disabled && Date.now() - lastRankingLoadAt >= 250) {
        if (salaryView === "history") void loadPayoutHistory(true);
        else void loadRanking();
      }
    },
  };
}
