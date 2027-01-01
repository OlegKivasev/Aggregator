import {
  createUiKitSelect,
  showDocPostingOverlay,
  syncDocLoadingOverlay,
} from "./onec-ui-kit.js?v=dg-kit-34";
import {
  buildReceiptFromHistoryItem,
  buildReceiptFromPayout,
  formatMonthLabelRu,
  openSalaryReceiptPreview,
} from "./salary-receipt-print.js?v=company-payout-7";
import { openEmployeeWorkSheetPreview } from "./salary-work-sheet-print.js?v=worksheet-2";

const MONTH_NAMES_FULL_RU = [
  "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
  "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь",
];

function monthRangeOf(year, monthIndex) {
  const from = new Date(year, monthIndex, 1);
  const to = new Date(year, monthIndex + 1, 0);
  return { from: formatDateInput(from), to: formatDateInput(to) };
}

function detectExactMonthRange(fromIso, toIso) {
  if (!fromIso || !toIso || fromIso.length < 10 || toIso.length < 10) return null;
  if (fromIso.slice(0, 7) !== toIso.slice(0, 7)) return null;
  const year = Number(fromIso.slice(0, 4));
  const monthIdx = Number(fromIso.slice(5, 7)) - 1;
  if (!Number.isInteger(year) || monthIdx < 0 || monthIdx > 11) return null;
  const expected = monthRangeOf(year, monthIdx);
  if (expected.from === fromIso && expected.to === toIso) {
    return { year, monthIndex: monthIdx };
  }
  return null;
}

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

function pluralFormRu(count, one, few, many) {
  const abs = Math.abs(count);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${few}`;
  return `${count} ${many}`;
}

function pluralEmployeesByCategory(count, category) {
  if (category === "mechanic") return pluralFormRu(count, "автомеханик", "автомеханика", "автомехаников");
  if (category === "shop") return pluralFormRu(count, "сотрудник магазина", "сотрудника магазина", "сотрудников магазина");
  if (category === "management") return pluralFormRu(count, "руководитель", "руководителя", "руководителей");
  return pluralFormRu(count, "сотрудник", "сотрудника", "сотрудников");
}

function pluralDesksLabel(count) {
  return pluralFormRu(count, "касса", "кассы", "касс");
}

function formatHours(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return quantityFormatter.format(rounded);
}

function getEmployeeCategory(emp) {
  if (emp?.category === "shop") return "shop";
  if (emp?.category === "management") return "management";
  return "mechanic";
}

function getEmployeePayModel(emp) {
  if (emp?.payModel === "hourly") return "hourly";
  if (emp?.payModel === "fixed") return "fixed";
  if (emp?.payModel === "percent") return "percent";
  const cat = getEmployeeCategory(emp);
  if (cat === "shop") return "hourly";
  if (cat === "management") return "fixed";
  return "percent";
}

function employeeMetaPill(emp) {
  const payModel = getEmployeePayModel(emp);
  if (payModel === "hourly") {
    const rate = Number(emp?.hourlyRate) || 0;
    return {
      cls: "salary-emp-meta-pill--shop",
      text: rate > 0 ? `Магазин · ${formatMoney(rate)}/ч` : "Магазин",
    };
  }
  if (payModel === "fixed") {
    const oklad = Number(emp?.monthlySalary) || 0;
    return {
      cls: "salary-emp-meta-pill--management",
      text: oklad > 0 ? `Управление · оклад ${formatMoney(oklad)}` : "Управление · оклад",
    };
  }
  return {
    cls: "salary-emp-meta-pill--mechanic",
    text: `Автомеханик · ${emp?.salaryPercent ?? 60}%`,
  };
}

function roundMoney2(value) {
  return Math.round(value * 100) / 100;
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
  const monthPickerBtn = byId("salary-month-picker-btn");
  const monthPickerLabel = byId("salary-month-picker-label");
  const monthPickerPopover = byId("salary-month-picker-popover");
  const viewTabButtons = [...section.querySelectorAll("[data-salary-view]")];
  const categoryGroup = byId("salary-category-group");
  const categoryButtons = [...section.querySelectorAll("[data-salary-category]")];
  const clientTypeGroup = byId("salary-client-type-group");
  const clientTypeButtons = [...section.querySelectorAll("[data-salary-client-type]")];
  const refreshButton = byId("salary-refresh");
  const ledger = byId("salary-ledger");
  const ledgerSalary = byId("salary-total-payout");
  const ledgerPercent = byId("salary-total-percent");
  const ledgerAccruedLabel = byId("salary-total-accrued-label");
  const ledgerAccrued = byId("salary-total-accrued");
  const ledgerOfficialWrap = byId("salary-total-official-wrap");
  const ledgerOfficial = byId("salary-total-official");
  const ledgerWorksWrap = byId("salary-total-works-wrap");
  const ledgerWorksTotal = byId("salary-total-works");
  const ledgerCompanyWrap = byId("salary-total-company-wrap");
  const ledgerCompany = byId("salary-total-company");
  const ledgerPaidWrap = byId("salary-total-paid-wrap");
  const ledgerPaid = byId("salary-total-paid");
  const ledgerOrdersCell = byId("salary-ledger-orders-cell");
  const ledgerOrdersLabel = byId("salary-total-orders-label");
  const ledgerOrders = byId("salary-total-orders");
  const ledgerOrdersSub = byId("salary-total-orders-sub");
  const ledgerEmployeesLabel = byId("salary-total-employees-label");
  const ledgerEmployees = byId("salary-total-employees");
  const ledgerEmployeesSub = byId("salary-total-employees-sub");
  const col2Label = byId("salary-col2-label");
  const col3Label = byId("salary-col3-label");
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
  const dialogMonthPickerBtn = byId("salary-detail-month-picker-btn");
  const dialogMonthPickerLabel = byId("salary-detail-month-picker-label");
  const dialogMonthPickerPopover = byId("salary-detail-month-picker-popover");
  const dialogClientTypeGroup = byId("salary-detail-client-type-group");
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
  const dialogWorkedDaysWrap = byId("salary-detail-worked-days-wrap");
  const dialogWorkedDaysRows = byId("salary-detail-worked-days-rows");
  const dialogPayoutsWrap = byId("salary-detail-payouts-wrap");
  const dialogPayoutsRows = byId("salary-detail-payouts-rows");
  const dialogFooter = byId("salary-dialog-footer");
  const worksheetPrintBtn = byId("salary-worksheet-print-btn");
  const payoutOpenBtn = byId("salary-payout-open-btn");
  const officialWrap = byId("salary-official-wrap");
  const officialEditBtn = byId("salary-official-edit-btn");
  const officialPopover = byId("salary-official-popover");
  const officialInput = byId("salary-official-input");
  const officialError = byId("salary-official-error");
  const officialSaveBtn = byId("salary-official-save-btn");
  const officialResetBtn = byId("salary-official-reset-btn");

  // Payout modal (supports multi-cash-desk split in one window)
  const payoutDialog = byId("salary-payout-dialog");
  const payoutMeta = byId("salary-payout-meta");
  const payoutClose = byId("salary-payout-close");
  const payoutForm = byId("salary-payout-form");
  const payoutFeedback = byId("salary-payout-feedback");
  const payoutSummary = byId("salary-payout-summary");
  const payoutAllocationsHost = byId("salary-payout-allocations");
  const payoutAddDeskBtn = byId("salary-payout-add-desk");
  const payoutTotalBar = byId("salary-payout-total-bar");
  const payoutTotalAmount = byId("salary-payout-total-amount");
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
  let salaryCategory = "all";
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
  let detailWorkedDays = [];
  let detailPayouts = [];
  let detailEmployee = null;
  let detailClientType = "all";
  let detailTab = "works";
  let popoverAnchor = null;
  let payoutContext = null;
  let payoutContextController = null;
  let payoutAllocations = [];
  let payoutAllocUid = 0;
  let payoutSubmitting = false;

  const initialPeriod = currentMonthRange();
  dateFromInput.value = initialPeriod.from;
  dateToInput.value = initialPeriod.to;

  function presetRange(preset) {
    if (preset === "prev-month") return previousMonthRange();
    if (preset === "quarter") return currentQuarterRange();
    if (preset === "year") return currentYearRange();
    return currentMonthRange();
  }

  function setupMonthPicker({ btn, labelEl, popoverEl, getFrom, getTo, isPresetMatched, onPick }) {
    if (!btn || !labelEl || !popoverEl) {
      return { sync() {}, close() {} };
    }
    let viewYear = new Date().getFullYear();

    function close() {
      popoverEl.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    }

    function render() {
      popoverEl.replaceChildren();
      const now = new Date();
      const curY = now.getFullYear();
      const curM = now.getMonth();
      const exact = detectExactMonthRange(getFrom(), getTo());

      const head = el("div", "salary-month-picker__head");
      const prevBtn = el("button", "salary-month-picker__nav", "‹");
      prevBtn.type = "button";
      prevBtn.setAttribute("aria-label", "Предыдущий год");
      prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        viewYear -= 1;
        render();
      });
      const yearLabel = el("span", "salary-month-picker__year", String(viewYear));
      const nextBtn = el("button", "salary-month-picker__nav", "›");
      nextBtn.type = "button";
      nextBtn.setAttribute("aria-label", "Следующий год");
      nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        viewYear += 1;
        render();
      });
      head.append(prevBtn, yearLabel, nextBtn);

      const grid = el("div", "salary-month-picker__grid");
      MONTH_NAMES_FULL_RU.forEach((mName, mIdx) => {
        const cell = el("button", "salary-month-picker__cell", mName);
        cell.type = "button";
        cell.dataset.monthYear = String(viewYear);
        cell.dataset.monthIndex = String(mIdx);
        if (exact && exact.year === viewYear && exact.monthIndex === mIdx) {
          cell.classList.add("is-selected");
        }
        if (viewYear === curY && mIdx === curM) {
          cell.classList.add("is-current");
        }
        cell.addEventListener("click", (e) => {
          e.stopPropagation();
          const range = monthRangeOf(viewYear, mIdx);
          close();
          onPick(range);
        });
        grid.append(cell);
      });

      popoverEl.append(head, grid);
    }

    function sync() {
      const exact = detectExactMonthRange(getFrom(), getTo());
      const matchedOtherPreset = isPresetMatched();
      if (exact && !matchedOtherPreset) {
        btn.classList.add("is-active");
        labelEl.textContent = `${MONTH_NAMES_FULL_RU[exact.monthIndex]} ${exact.year}`;
      } else {
        btn.classList.remove("is-active");
        labelEl.textContent = "Месяц";
      }
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = popoverEl.hidden;
      if (willOpen) {
        const exact = detectExactMonthRange(getFrom(), getTo());
        const fromVal = getFrom();
        viewYear = exact ? exact.year : (fromVal && /^\d{4}/.test(fromVal) ? Number(fromVal.slice(0, 4)) : new Date().getFullYear());
        render();
        popoverEl.hidden = false;
        btn.setAttribute("aria-expanded", "true");
      } else {
        close();
      }
    });

    popoverEl.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", (e) => {
      if (!popoverEl.hidden && !popoverEl.contains(e.target) && !btn.contains(e.target)) {
        close();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !popoverEl.hidden) close();
    });

    return { sync, close };
  }

  const mainMonthPicker = setupMonthPicker({
    btn: monthPickerBtn,
    labelEl: monthPickerLabel,
    popoverEl: monthPickerPopover,
    getFrom: () => dateFromInput.value,
    getTo: () => dateToInput.value,
    isPresetMatched: () => presetButtons.some((b) => b.classList.contains("is-active")),
    onPick: (range) => {
      dateFromInput.value = range.from;
      dateToInput.value = range.to;
      if (salaryView === "history") void loadPayoutHistory(true);
      else void loadRanking();
    },
  });

  const detailMonthPicker = setupMonthPicker({
    btn: dialogMonthPickerBtn,
    labelEl: dialogMonthPickerLabel,
    popoverEl: dialogMonthPickerPopover,
    getFrom: () => dialogDateFrom.value,
    getTo: () => dialogDateTo.value,
    isPresetMatched: () => dialogPresetButtons.some((b) => b.classList.contains("is-active")),
    onPick: (range) => {
      dialogDateFrom.value = range.from;
      dialogDateTo.value = range.to;
      void loadEmployeeDetails(false);
    },
  });

  function syncPresetState() {
    const from = dateFromInput.value;
    const to = dateToInput.value;
    for (const button of presetButtons) {
      const range = presetRange(button.dataset.salaryPreset);
      button.classList.toggle("is-active", Boolean(range && range.from === from && range.to === to));
    }
    mainMonthPicker.sync();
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
    const payModel = getEmployeePayModel(employee);
    if (payModel === "hourly") {
      const hours = Number(employee.workedHours) || 0;
      const days = Number(employee.workedDaysCount) || 0;
      const rate = Number(employee.hourlyRate) || 0;
      addRow("Отработано", `${formatHours(hours)} ч (${integerFormatter.format(days)} дн.)`);
      addRow("Ставка", rate > 0 ? `${formatMoney(rate)} / ч` : "—");
      addRow(
        "Начислено за период",
        formatMoney(employee.salaryAmount),
        "personnel-profit-popover__row--total" + (employee.salaryAmount < 0 ? " personnel-profit-popover__row--loss" : ""),
      );
    } else if (payModel === "fixed") {
      addRow("Должность", employee.position || "Руководитель");
      addRow("Оклад в месяц", formatMoney(Number(employee.monthlySalary) || employee.salaryAmount));
      addRow(
        "Начислено за период",
        formatMoney(employee.salaryAmount),
        "personnel-profit-popover__row--total" + (employee.salaryAmount < 0 ? " personnel-profit-popover__row--loss" : ""),
      );
    } else {
      addRow("Всего заработал (100%)", formatMoney(employee.worksTotal));
      addRow(
        `Зарплата сотрудника (${employee.salaryPercent}%)`,
        formatMoney(employee.salaryAmount),
        "personnel-profit-popover__row--total" + (employee.salaryAmount < 0 ? " personnel-profit-popover__row--loss" : ""),
      );
      addRow(`Идёт компании (${employee.companyPercent}%)`, formatMoney(employee.companyAmount));
    }
    if ((employee.officialMonthly || 0) > 0 && !employee.beforeHire) {
      const offAmt = Number(employee.officialAmount) || 0;
      const cashAmt = employee.cashAccruedAmount !== undefined
        ? Number(employee.cashAccruedAmount)
        : Math.max(0, roundMoney2((employee.salaryAmount || 0) - offAmt));
      addRow("В т.ч. белая часть", formatMoney(offAmt));
      addRow("К выдаче из кассы (сверх белой)", formatMoney(cashAmt));
    }
    if ((employee.previousOverpayment || 0) > 0 && !employee.beforeHire) {
      addRow("Переплата с прошлых периодов", `−${formatMoney(employee.previousOverpayment)}`);
    }
    if ((employee.paidAmount || 0) > 0) {
      addRow("Выдано из кассы за период", formatMoney(employee.paidAmount));
    }
    if (employee.beforeHire) {
      const hireLabel = employee.hireDate ? `с ${formatDisplayDate(employee.hireDate)}` : "";
      addRow("Статус", `До трудоустройства${hireLabel ? ` (${hireLabel})` : ""} — к выплате не требуется`);
    } else if ((employee.paidAmount || 0) > 0 || (employee.previousOverpayment || 0) > 0 || (employee.overpaymentAmount || 0) > 0 || (employee.officialMonthly || 0) > 0) {
      if ((employee.overpaymentAmount || 0) > 0) {
        addRow("Переплата (на след. период)", `−${formatMoney(employee.overpaymentAmount)}`, "personnel-profit-popover__row--loss");
      } else {
        addRow("Доступно к выдаче (касса)", formatMoney(employee.availableAmount ?? employee.salaryAmount));
      }
    }
    if (payModel === "percent") {
      addRow(
        "Заказы / работы",
        `${integerFormatter.format(employee.workOrdersCount)} з/н · ${integerFormatter.format(employee.worksCount)} раб.`,
      );
    }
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
      if (emp.beforeHire) return -1e12 + (emp.salaryAmount || 0);
      if ((emp.overpaymentAmount || 0) > 0) return -(emp.overpaymentAmount || 0);
      return emp.availableAmount ?? emp.salaryAmount ?? 0;
    }
    if (key === "paidAmount") return emp.paidAmount || 0;
    const payModel = getEmployeePayModel(emp);
    if (key === "liveClients") {
      if (payModel === "hourly") return emp.workedDaysCount || 0;
      if (payModel === "fixed") return -1;
      return emp.liveClients || 0;
    }
    if (key === "workOrdersCount") {
      if (payModel === "hourly") return emp.workedHours || 0;
      if (payModel === "fixed") return emp.monthlySalary || 0;
      return emp.workOrdersCount || 0;
    }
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

  function syncCategoryControlsVisibility() {
    const isHistory = salaryView === "history";
    if (categoryGroup) categoryGroup.hidden = isHistory;
    if (clientTypeGroup) {
      clientTypeGroup.hidden = isHistory || salaryCategory === "shop" || salaryCategory === "management";
    }
    for (const btn of categoryButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.salaryCategory === salaryCategory));
    }
  }

  function filteredRankingEmployees() {
    const all = rankingData?.employees || [];
    if (salaryCategory === "all") return all;
    return all.filter((emp) => getEmployeeCategory(emp) === salaryCategory);
  }

  function computeFilteredSummary(employees) {
    const base = rankingData?.summary || {};
    const all = rankingData?.employees || [];
    const isFullAll = salaryCategory === "all" && employees.length === all.length;

    let worksTotal = 0;
    let salaryAmount = 0;
    let companyAmount = 0;
    let officialAmount = 0;
    let cashAccruedAmount = 0;
    let previousOverpayment = 0;
    let paidAmount = 0;
    let availableAmount = 0;
    let overpaymentAmount = 0;
    let workOrdersCount = 0;
    let worksCount = 0;
    let liveClientsSum = 0;
    let workedHours = 0;
    let workedDaysCount = 0;
    let monthlySalaryTotal = 0;
    let activeEmployeesCount = 0;

    for (const e of employees) {
      const isBeforeHire = Boolean(e.beforeHire);
      worksTotal += Number(e.worksTotal) || 0;
      salaryAmount += Number(e.salaryAmount) || 0;
      companyAmount += Number(e.companyAmount) || 0;
      officialAmount += isBeforeHire ? 0 : (Number(e.officialAmount) || 0);
      cashAccruedAmount += isBeforeHire ? 0 : (Number(e.cashAccruedAmount ?? e.salaryAmount) || 0);
      previousOverpayment += isBeforeHire ? 0 : (Number(e.previousOverpayment) || 0);
      paidAmount += Number(e.paidAmount) || 0;
      availableAmount += isBeforeHire ? 0 : (Number(e.availableAmount ?? e.salaryAmount) || 0);
      overpaymentAmount += isBeforeHire ? 0 : (Number(e.overpaymentAmount) || 0);
      workOrdersCount += Number(e.workOrdersCount) || 0;
      worksCount += Number(e.worksCount) || 0;
      liveClientsSum += Number(e.liveClients) || 0;
      workedHours += Number(e.workedHours) || 0;
      workedDaysCount += Number(e.workedDaysCount) || 0;
      if (getEmployeePayModel(e) === "fixed") {
        monthlySalaryTotal += Number(e.monthlySalary) || Number(e.salaryAmount) || 0;
      }
      if ((Number(e.salaryAmount) || 0) > 0) activeEmployeesCount += 1;
    }

    return {
      employeesCount: employees.length,
      activeEmployeesCount,
      liveClients: isFullAll ? (base.liveClients ?? liveClientsSum) : liveClientsSum,
      workOrdersCount,
      worksCount,
      worksTotal: roundMoney2(worksTotal),
      salaryAmount: roundMoney2(salaryAmount),
      companyAmount: roundMoney2(companyAmount),
      officialAmount: roundMoney2(officialAmount),
      cashAccruedAmount: roundMoney2(cashAccruedAmount),
      salaryPercent: base.salaryPercent ?? 60,
      companyPercent: base.companyPercent ?? 40,
      previousOverpayment: roundMoney2(previousOverpayment),
      paidAmount: roundMoney2(paidAmount),
      availableAmount: roundMoney2(availableAmount),
      overpaymentAmount: roundMoney2(overpaymentAmount),
      workedHours: roundMoney2(workedHours),
      workedDaysCount,
      monthlySalaryTotal: roundMoney2(monthlySalaryTotal),
    };
  }

  function renderLedger(summary, hasNonMechanics) {
    ledger.hidden = false;
    const totalAvailable = summary.availableAmount ?? summary.salaryAmount;
    const totalPaid = summary.paidAmount || 0;
    const totalOverpayment = summary.overpaymentAmount || 0;
    const totalOfficial = summary.officialAmount || 0;
    ledgerSalary.textContent = totalOverpayment > 0 && totalAvailable <= 0
      ? `−${formatMoney(totalOverpayment)}`
      : formatMoney(totalAvailable);
    ledgerSalary.classList.toggle("personnel-ledger__value--profit", totalAvailable > 0);
    ledgerSalary.classList.toggle("personnel-ledger__value--loss", totalOverpayment > 0 && totalAvailable <= 0);

    const isShopOnly = salaryCategory === "shop";
    const isMgmtOnly = salaryCategory === "management";
    const isMechOnly = salaryCategory === "mechanic" || (!hasNonMechanics && salaryCategory === "all");

    if (isShopOnly) {
      ledgerPercent.textContent = "почасовая";
    } else if (isMgmtOnly) {
      ledgerPercent.textContent = "оклад";
    } else if (isMechOnly) {
      ledgerPercent.textContent = `${summary.salaryPercent}%`;
    } else {
      ledgerPercent.textContent = "все группы";
    }

    if (ledgerAccruedLabel) ledgerAccruedLabel.textContent = "Начислено";
    if (ledgerAccrued) ledgerAccrued.textContent = formatMoney(summary.salaryAmount);
    if (ledgerOfficialWrap && ledgerOfficial) {
      ledgerOfficialWrap.hidden = !(totalOfficial > 0);
      if (totalOfficial > 0) {
        ledgerOfficial.textContent = formatMoney(totalOfficial);
      }
    }

    const showWorksCompany = isMechOnly || (salaryCategory === "all" && summary.worksTotal > 0);
    if (ledgerWorksWrap) ledgerWorksWrap.hidden = !showWorksCompany;
    if (ledgerCompanyWrap) ledgerCompanyWrap.hidden = !showWorksCompany;
    ledgerWorksTotal.textContent = formatMoney(summary.worksTotal);
    ledgerCompany.textContent = formatMoney(summary.companyAmount);

    const hasPayoutStats = totalPaid > 0 || (summary.previousOverpayment || 0) > 0 || totalOverpayment > 0;
    if (ledgerPaidWrap) {
      ledgerPaidWrap.hidden = !hasPayoutStats;
      if (hasPayoutStats) {
        ledgerPaid.textContent = formatMoney(totalPaid);
      }
    }

    if (ledgerOrdersCell) ledgerOrdersCell.hidden = false;
    if (isShopOnly) {
      if (ledgerOrdersLabel) ledgerOrdersLabel.textContent = "Отработано";
      ledgerOrders.textContent = `${formatHours(summary.workedHours)} ч`;
      ledgerOrdersSub.textContent = `${integerFormatter.format(summary.workedDaysCount)} смен (дней)`;
    } else if (isMgmtOnly) {
      if (ledgerOrdersLabel) ledgerOrdersLabel.textContent = "Оклад (мес.)";
      ledgerOrders.textContent = formatMoney(summary.monthlySalaryTotal);
      ledgerOrdersSub.textContent = "фиксированный оклад";
    } else if (isMechOnly) {
      if (ledgerOrdersLabel) ledgerOrdersLabel.textContent = "Заказ-наряды";
      ledgerOrders.textContent = integerFormatter.format(summary.workOrdersCount);
      ledgerOrdersSub.textContent = `${integerFormatter.format(summary.liveClients)} кл. · ${integerFormatter.format(summary.worksCount)} работ`;
    } else {
      if (ledgerOrdersLabel) ledgerOrdersLabel.textContent = "Заказы и смены";
      ledgerOrders.textContent = `${integerFormatter.format(summary.workOrdersCount)} з/н`;
      const parts = [];
      if (summary.workedHours > 0) parts.push(`${formatHours(summary.workedHours)} ч маг.`);
      if (summary.liveClients > 0) parts.push(`${integerFormatter.format(summary.liveClients)} кл.`);
      if (!parts.length) parts.push(`${integerFormatter.format(summary.worksCount)} работ`);
      ledgerOrdersSub.textContent = parts.join(" · ");
    }

    const catLabelMap = {
      all: hasNonMechanics ? "Сотрудники" : "Автомеханики",
      mechanic: "Автомеханики",
      shop: "Магазин",
      management: "Управление",
    };
    if (ledgerEmployeesLabel) ledgerEmployeesLabel.textContent = catLabelMap[salaryCategory] || "Сотрудники";
    const pluralCat = salaryCategory === "all" && !hasNonMechanics ? "mechanic" : salaryCategory;
    ledgerEmployees.textContent = pluralEmployeesByCategory(summary.employeesCount, pluralCat);
    ledgerEmployeesSub.textContent = `с начислением: ${integerFormatter.format(summary.activeEmployeesCount)}`;
  }

  function renderRanking() {
    hidePopover();
    if (!rankingData) return;
    syncCategoryControlsVisibility();

    const allEmployees = rankingData.employees || [];
    const hasNonMechanics = allEmployees.some((e) => getEmployeePayModel(e) !== "percent");
    const filtered = filteredRankingEmployees();
    const summary = computeFilteredSummary(filtered);
    renderLedger(summary, hasNonMechanics);
    updateSortIndicators();

    if (col2Label && col3Label) {
      if (salaryCategory === "shop") {
        col2Label.textContent = "Дни";
        col3Label.textContent = "Часы и ставка";
      } else if (salaryCategory === "management") {
        col2Label.textContent = "Должность";
        col3Label.textContent = "Оклад";
      } else if (salaryCategory === "mechanic" || !hasNonMechanics) {
        col2Label.textContent = "Живые клиенты";
        col3Label.textContent = "Заказ-наряды";
      } else {
        col2Label.textContent = "Клиенты / дни";
        col3Label.textContent = "Основание";
      }
    }

    rankingBody.replaceChildren();

    const list = sortedEmployees(filtered);
    if (!list.length) {
      rankingFrame.hidden = false;
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      const empty = el("div", "personnel-empty");
      const emptyTitles = {
        mechanic: "В группе «Автомеханики» нет трудоустроенных сотрудников",
        shop: "В группе «Сотрудники магазина» нет трудоустроенных сотрудников",
        management: "В группе «Управление» нет трудоустроенных сотрудников",
        all: "Нет трудоустроенных сотрудников",
      };
      empty.append(
        el("strong", "", emptyTitles[salaryCategory] || emptyTitles.all),
        el("p", "", "Проверьте дату приёма и группу сотрудников в справочнике «Сотрудники» в 1С."),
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
      const payModel = getEmployeePayModel(employee);
      const isBeforeHire = Boolean(employee.beforeHire);
      const officialMonthly = Number(employee.officialMonthly) || 0;
      const officialAmount = Number(employee.officialAmount) || 0;
      const cashAccrued = employee.cashAccruedAmount !== undefined
        ? Number(employee.cashAccruedAmount)
        : Math.max(0, roundMoney2((employee.salaryAmount || 0) - officialAmount));
      const paidAmt = employee.paidAmount || 0;
      const prevOver = isBeforeHire ? 0 : (employee.previousOverpayment || 0);
      const availAmt = isBeforeHire ? 0 : (employee.availableAmount ?? employee.salaryAmount);
      const overAmt = isBeforeHire ? 0 : (employee.overpaymentAmount || 0);
      const isZeroAll = employee.salaryAmount === 0 && paidAmt === 0 && prevOver === 0;
      const tr = document.createElement("tr");
      tr.tabIndex = 0;
      tr.dataset.employeeId = employee.id;
      tr.dataset.employeeCategory = getEmployeeCategory(employee);
      tr.dataset.employeePayModel = payModel;
      if (isBeforeHire) tr.classList.add("salary-row--before-hire");
      else if (isZeroAll) tr.classList.add("salary-row--zero");
      tr.setAttribute(
        "aria-label",
        isBeforeHire
          ? `${employee.name}: статистика до официального трудоустройства (${formatMoney(employee.salaryAmount)}). Нажмите, чтобы открыть карточку.`
          : `${employee.name}: выдано ${formatMoney(paidAmt)}, к выдаче ${overAmt > 0 ? `переплата ${formatMoney(overAmt)}` : formatMoney(availAmt)}. Нажмите, чтобы открыть карточку зарплаты.`,
      );

      // Employee Name + category/rate pill + optional official / beforeHire pills
      const empTd = el("td", "personnel-employee-cell");
      empTd.append(el("span", "personnel-employee-name", employee.name));
      const pillsWrap = el("div", "salary-emp-pills");
      if (hasNonMechanics) {
        const pill = employeeMetaPill(employee);
        pillsWrap.append(el("span", `salary-emp-meta-pill ${pill.cls}`, pill.text));
      }
      if (isBeforeHire) {
        const hireTxt = employee.hireDate ? `принят с ${formatDisplayDate(employee.hireDate)}` : "до приёма";
        pillsWrap.append(el("span", "salary-emp-meta-pill salary-emp-meta-pill--before-hire", hireTxt));
      } else if (officialMonthly > 0) {
        pillsWrap.append(el("span", "salary-emp-meta-pill salary-emp-meta-pill--official", `белая ${formatMoney(officialMonthly)}`));
      }
      if (pillsWrap.childNodes.length) {
        empTd.append(pillsWrap);
      }

      // Col 2: Live Clients (mechanic) | Worked Days (shop) | Position (management)
      const clientsTd = el("td", "personnel-col-num personnel-clients-cell");
      if (payModel === "hourly") {
        clientsTd.append(
          el("span", "personnel-mobile-label", "Отработано дней"),
          el("span", "personnel-clients-count", `${integerFormatter.format(employee.workedDaysCount || 0)} `),
        );
        clientsTd.lastElementChild.append(el("span", "personnel-qty-unit", "дн."));
      } else if (payModel === "fixed") {
        clientsTd.append(
          el("span", "personnel-mobile-label", "Должность"),
          el("span", "personnel-qty-unit", employee.position || "Руководитель"),
        );
      } else {
        clientsTd.append(
          el("span", "personnel-mobile-label", "Живые клиенты"),
          el("span", "personnel-clients-count", integerFormatter.format(employee.liveClients || 0)),
        );
      }

      // Col 3: Work orders (mechanic) | Hours + rate (shop) | Monthly salary (management)
      const ordersTd = el("td", "personnel-col-num personnel-qty-cell");
      if (payModel === "hourly") {
        ordersTd.append(el("span", "personnel-mobile-label", "Часы и ставка"));
        const hoursWrap = el("span", "personnel-qty-value", `${formatHours(employee.workedHours || 0)} `);
        hoursWrap.append(el("span", "personnel-qty-unit", "ч"));
        ordersTd.append(hoursWrap);
        if ((employee.hourlyRate || 0) > 0) {
          ordersTd.append(el("span", "salary-accrued-note", `${formatMoney(employee.hourlyRate)}/ч`));
        }
      } else if (payModel === "fixed") {
        ordersTd.append(el("span", "personnel-mobile-label", "Оклад"));
        const okladWrap = el("span", "personnel-qty-value", formatMoney(employee.monthlySalary || employee.salaryAmount));
        ordersTd.append(okladWrap);
        ordersTd.append(el("span", "salary-accrued-note", "в месяц"));
      } else {
        ordersTd.append(el("span", "personnel-mobile-label", "Заказ-наряды"));
        const ordersWrap = el("span", "personnel-qty-value", `${integerFormatter.format(employee.workOrdersCount || 0)} `);
        ordersWrap.append(el("span", "personnel-qty-unit", "з/н"));
        ordersTd.append(ordersWrap);
      }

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
        `К выдаче ${overAmt > 0 ? `переплата ${formatMoney(overAmt)}` : formatMoney(availAmt)}. Начислено ${formatMoney(employee.salaryAmount)}, выдано ${formatMoney(paidAmt)}.`,
      );
      const mainRow = el("span", "personnel-profit-main");
      const isFullyPaid = !isBeforeHire && overAmt === 0 && availAmt <= 0.004 && (paidAmt > 0 || prevOver > 0 || (officialMonthly > 0 && officialAmount > 0 && cashAccrued <= 0.004));
      const displayMainText = isBeforeHire
        ? formatMoney(employee.salaryAmount)
        : overAmt > 0
          ? `−${formatMoney(overAmt)}`
          : formatMoney(availAmt);
      const amountClass = "personnel-profit-amount"
        + (isBeforeHire
          ? " salary-amount--zero"
          : overAmt > 0
            ? " personnel-profit-amount--loss"
            : (availAmt <= 0.004 ? " salary-amount--zero" : ""));
      const amountNode = el("span", amountClass, displayMainText);
      const suffixText = isBeforeHire
        ? "до приёма"
        : overAmt > 0
          ? "аванс"
          : isFullyPaid
            ? (paidAmt > 0 ? "выдано" : "белыми")
            : payModel === "hourly"
              ? `${formatHours(employee.workedHours || 0)} ч`
              : payModel === "fixed"
                ? "оклад"
                : `${employee.salaryPercent}%`;
      const pctNode = el(
        "span",
        "personnel-profit-margin"
          + (isBeforeHire
            ? " salary-margin--before-hire"
            : overAmt > 0
              ? " salary-margin--advance"
              : isFullyPaid
                ? " salary-margin--paid"
                : ""),
        suffixText,
      );
      mainRow.append(amountNode, pctNode);

      const track = el("span", "personnel-share-track");
      track.setAttribute("aria-hidden", "true");
      const fill = el(
        "span",
        "personnel-share-fill"
          + (isBeforeHire
            ? " personnel-share-fill--muted"
            : overAmt > 0
              ? " personnel-share-fill--loss"
              : ""),
      );
      const share = isBeforeHire
        ? (employee.salaryAmount > 0.004 ? Math.max(4, Math.min(100, Math.round((employee.salaryAmount / maxPositiveScale) * 100))) : 0)
        : overAmt > 0
          ? Math.max(8, Math.min(100, Math.round((overAmt / maxPositiveScale) * 100)))
          : availAmt > 0.004
            ? Math.max(4, Math.min(100, Math.round((availAmt / maxPositiveScale) * 100)))
            : 0;
      fill.style.width = `${share}%`;
      track.append(fill);

      trigger.append(mainRow, track);
      if (isBeforeHire) {
        trigger.append(el("span", "salary-accrued-note", "статистика · не к выплате"));
      } else if (officialMonthly > 0) {
        const officialNote = officialAmount > 0 && cashAccrued > 0.004
          ? `белыми ${formatMoney(officialAmount)} + касса ${formatMoney(cashAccrued)}`
          : officialAmount > 0
            ? `белыми ${formatMoney(officialAmount)} (до ${formatMoney(officialMonthly)})`
            : `белыми до ${formatMoney(officialMonthly)}`;
        trigger.append(el("span", "salary-accrued-note", officialNote));
      } else if (paidAmt > 0 || prevOver > 0 || overAmt > 0) {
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

  function syncOfficialButton(employee) {
    if (!officialWrap || !officialEditBtn) return;
    const ro = isReadOnlySession();
    officialWrap.hidden = ro;
    if (ro) return;
    const officialMonthly = Number(employee?.officialMonthly) || 0;
    if (officialMonthly > 0) {
      officialEditBtn.textContent = `Белая: ${formatMoney(officialMonthly)} ✎`;
      officialEditBtn.classList.add("has-value");
    } else {
      officialEditBtn.textContent = "+ Белая ЗП";
      officialEditBtn.classList.remove("has-value");
    }
  }

  function closeOfficialPopover() {
    if (!officialPopover || !officialEditBtn) return;
    officialPopover.hidden = true;
    officialEditBtn.setAttribute("aria-expanded", "false");
    if (officialError) {
      officialError.hidden = true;
      officialError.textContent = "";
    }
  }

  function renderDetailSummary(employee) {
    dialogSummary.replaceChildren();
    const payModel = getEmployeePayModel(employee);
    const isBeforeHire = Boolean(employee.beforeHire);
    const officialMonthly = Number(employee.officialMonthly) || 0;
    const officialAmount = Number(employee.officialAmount) || 0;
    const cashAccrued = employee.cashAccruedAmount !== undefined
      ? Number(employee.cashAccruedAmount)
      : Math.max(0, roundMoney2((employee.salaryAmount || 0) - officialAmount));
    const avail = isBeforeHire ? 0 : (employee.availableAmount ?? employee.salaryAmount ?? 0);
    const over = isBeforeHire ? 0 : (employee.overpaymentAmount || 0);
    const prevOver = isBeforeHire ? 0 : (employee.previousOverpayment || 0);
    const paid = employee.paidAmount || 0;

    const firstStat = isBeforeHire
      ? {
          label: employee.hireDate
            ? `До приёма (с ${formatDisplayDate(employee.hireDate)})`
            : "До официального приёма",
          value: "Не к выплате",
          cls: "",
        }
      : over > 0
        ? {
            label: "Переплата (на след. начисление)",
            value: `−${formatMoney(over)}`,
            cls: "is-loss",
          }
        : {
            label: prevOver > 0
              ? `Доступно (учтён аванс −${formatMoney(prevOver)})`
              : officialMonthly > 0
                ? "Доступно к выдаче (касса)"
                : "Доступно к выдаче",
            value: formatMoney(avail),
            cls: avail > 0 ? "is-profit" : "",
          };

    let stats;
    if (payModel === "hourly") {
      const hours = Number(employee.workedHours) || 0;
      const days = Number(employee.workedDaysCount) || 0;
      const rate = Number(employee.hourlyRate) || 0;
      stats = [
        firstStat,
        {
          label: `Начислено (${formatHours(hours)} ч × ${rate > 0 ? formatMoney(rate) : "—"}/ч)`,
          value: officialMonthly > 0 && !isBeforeHire
            ? `${formatMoney(employee.salaryAmount)} · белыми ${formatMoney(officialAmount)} + касса ${formatMoney(cashAccrued)}`
            : formatMoney(employee.salaryAmount),
          cls: "",
        },
        {
          label: "Выдано из кассы",
          value: formatMoney(paid),
          cls: "",
        },
        {
          label: "Отработано по отчётам",
          value: `${integerFormatter.format(days)} дн. · ${formatHours(hours)} ч`,
          cls: "",
        },
      ];
    } else if (payModel === "fixed") {
      const oklad = Number(employee.monthlySalary) || Number(employee.salaryAmount) || 0;
      stats = [
        firstStat,
        {
          label: "Начислено по окладу",
          value: officialMonthly > 0 && !isBeforeHire
            ? `${formatMoney(employee.salaryAmount)} · белыми ${formatMoney(officialAmount)} + касса ${formatMoney(cashAccrued)}`
            : formatMoney(employee.salaryAmount),
          cls: "",
        },
        {
          label: "Выдано из кассы",
          value: formatMoney(paid),
          cls: "",
        },
        {
          label: employee.position ? `Оклад · ${employee.position}` : "Должностной оклад",
          value: `${formatMoney(oklad)} / мес.`,
          cls: "",
        },
      ];
    } else {
      stats = [
        firstStat,
        {
          label: `Начислено (${employee.salaryPercent}%) / работы (100%)`,
          value: officialMonthly > 0 && !isBeforeHire
            ? `${formatMoney(employee.salaryAmount)} · белыми ${formatMoney(officialAmount)} + касса ${formatMoney(cashAccrued)}`
            : `${formatMoney(employee.salaryAmount)} из ${formatMoney(employee.worksTotal)}`,
          cls: "",
        },
        {
          label: "Выдано из кассы",
          value: formatMoney(paid),
          cls: "",
        },
        {
          label: `Компании (${employee.companyPercent}%) · заказы`,
          value: `${formatMoney(employee.companyAmount)} · ${integerFormatter.format(employee.workOrdersCount)} з/н`,
          cls: "",
        },
      ];
    }

    for (const stat of stats) {
      const box = el("div", "personnel-dialog__stat");
      box.append(el("span", "", stat.label), el("strong", stat.cls, stat.value));
      dialogSummary.append(box);
    }
    syncOfficialButton(employee);
    if (worksheetPrintBtn) {
    worksheetPrintBtn.addEventListener("click", () => {
      const targetEmp = detailData?.employee || detailEmployee;
      if (!targetEmp) return;
      openEmployeeWorkSheetPreview({
        name: targetEmp.name || "",
        position: targetEmp.position || "",
      });
    });
  }
  if (payoutOpenBtn) {
      payoutOpenBtn.hidden = isReadOnlySession();
    }
  }

  function allowedDetailTabsForPayModel(payModel) {
    if (payModel === "hourly") return ["payouts", "workedDays"];
    if (payModel === "fixed") return ["payouts"];
    return ["works", "workOrders", "clients", "payouts"];
  }

  function syncDialogModeByPayModel(payModel) {
    const allowed = new Set(allowedDetailTabsForPayModel(payModel));
    if (!allowed.has(detailTab)) {
      detailTab = payModel === "percent" ? "works" : "payouts";
    }
    for (const button of dialogTabButtons) {
      const tab = button.dataset.salaryDetailTab;
      button.hidden = !allowed.has(tab);
    }
    if (dialogClientTypeGroup) {
      dialogClientTypeGroup.hidden = payModel !== "percent";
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
    detailMonthPicker.sync();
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
      } else if (tab === "workedDays") {
        button.textContent = detailData
          ? `Отработанные дни (${integerFormatter.format(detailWorkedDays.length)})`
          : "Отработанные дни";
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
    } else if (detailTab === "workedDays") {
      dialogSearch.placeholder = "Поиск по дате, дню недели или номеру отчёта";
      dialogSearch.setAttribute("aria-label", "Поиск отработанных дней");
    } else if (detailTab === "payouts") {
      dialogSearch.placeholder = "Поиск по номеру РКО, кассе, сумме или комментарию";
      dialogSearch.setAttribute("aria-label", "Поиск выплат зарплаты");
    } else {
      dialogSearch.placeholder = "Поиск по работе, клиенту или заказ-наряду";
      dialogSearch.setAttribute("aria-label", "Поиск выполненных работ");
    }
  }

  function hideAllDetailTables() {
    dialogTableWrap.hidden = true;
    dialogWorkOrdersWrap.hidden = true;
    dialogClientsWrap.hidden = true;
    if (dialogWorkedDaysWrap) dialogWorkedDaysWrap.hidden = true;
    if (dialogPayoutsWrap) dialogPayoutsWrap.hidden = true;
  }

  function renderDetailWorks() {
    if (!detailData) return;
    hideAllDetailTables();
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
    hideAllDetailTables();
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
    hideAllDetailTables();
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

  function renderDetailWorkedDays() {
    if (!detailData || !dialogWorkedDaysWrap || !dialogWorkedDaysRows) return;
    hideAllDetailTables();

    const query = dialogSearch.value.trim().toLocaleLowerCase("ru-RU");
    const terms = query ? query.split(/\s+/).filter(Boolean) : [];
    const filtered = detailWorkedDays.filter((row) => {
      if (!terms.length) return true;
      const dateStr = formatDisplayDate(row.reportDate || row.date);
      const docLabel = row.documentNumber ? `Ежедневный отчёт № ${row.documentNumber}` : "Ежедневный отчёт";
      const haystack = `${dateStr} ${row.weekdayName || ""} ${row.startTime || ""} ${row.endTime || ""} ${docLabel} ${row.hoursText || row.hours} ${row.amount}`
        .toLocaleLowerCase("ru-RU");
      return terms.every((t) => haystack.includes(t));
    });

    dialogCount.textContent = filtered.length === detailWorkedDays.length
      ? `Отработано дней: ${integerFormatter.format(detailWorkedDays.length)}`
      : `Найдено ${integerFormatter.format(filtered.length)} из ${integerFormatter.format(detailWorkedDays.length)}`;

    dialogWorkedDaysRows.replaceChildren();
    if (!filtered.length) {
      dialogWorkedDaysWrap.hidden = true;
      setDialogStatus(
        detailWorkedDays.length
          ? "По вашему запросу смены не найдены."
          : "За выбранный период нет проведённых ежедневных отчётов с этим сотрудником.",
      );
      dialogFooter.hidden = true;
      return;
    }

    setDialogStatus("");
    dialogWorkedDaysWrap.hidden = false;
    let totalHours = 0;
    let totalAmount = 0;

    const fragment = document.createDocumentFragment();
    for (const row of filtered) {
      totalHours += Number(row.hours) || 0;
      totalAmount += Number(row.amount) || 0;

      const tr = document.createElement("tr");

      const dateTd = document.createElement("td");
      dateTd.dataset.col = "document";
      const dateStr = formatDisplayDate(row.reportDate || row.date);
      const weekday = row.weekdayName || "";
      const docLabel = row.documentNumber ? `Ежедневный отчёт № ${row.documentNumber}` : "Ежедневный отчёт";
      dateTd.append(
        el("span", "personnel-doc-date", `${dateStr}${weekday ? ` · ${weekday}` : ""}`),
        el("span", "personnel-doc-name", docLabel),
      );

      const timeTd = document.createElement("td");
      const timeRange = row.startTime && row.endTime ? `${row.startTime} — ${row.endTime}` : "—";
      timeTd.append(
        el("span", "personnel-mobile-label", "Время работы"),
        el("span", "", timeRange),
      );

      const hoursTd = el("td", "personnel-col-num");
      hoursTd.append(
        el("span", "personnel-mobile-label", "Часы"),
        el("span", "personnel-price-main", `${row.hoursText || formatHours(row.hours)} ч`),
      );

      const rateTd = el("td", "personnel-col-num");
      rateTd.append(
        el("span", "personnel-mobile-label", "Ставка"),
        el("span", "", row.hourlyRate > 0 ? `${formatMoney(row.hourlyRate)}/ч` : "—"),
      );

      const amtTd = el("td", "personnel-col-num");
      amtTd.append(
        el("span", "personnel-mobile-label", "Начислено"),
        el("span", "personnel-sum-profit", formatMoney(row.amount)),
      );

      tr.append(dateTd, timeTd, hoursTd, rateTd, amtTd);
      fragment.append(tr);
    }
    dialogWorkedDaysRows.append(fragment);

    dialogFooter.hidden = false;
    dialogFooter.replaceChildren();
    const totals = el("div", "personnel-dialog__footer-totals");
    const addTotal = (label, value, cls = "") => {
      const span = el("span", "", `${label}: `);
      span.append(el("strong", cls, value));
      totals.append(span);
    };
    addTotal("Дней", integerFormatter.format(filtered.length));
    addTotal("Итого часов", `${formatHours(roundMoney2(totalHours))} ч`);
    addTotal("Начислено", formatMoney(roundMoney2(totalAmount)), "is-profit");
    dialogFooter.append(totals);
  }

  function renderDetailPayouts() {
    if (!detailData || !dialogPayoutsWrap || !dialogPayoutsRows) return;
    hideAllDetailTables();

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
    } else if (detailTab === "workedDays") {
      renderDetailWorkedDays();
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
      hideAllDetailTables();
      dialogFooter.hidden = true;
      return;
    }
    if (from > to) {
      setDialogStatus("Дата начала периода не может быть больше даты окончания.");
      hideAllDetailTables();
      dialogFooter.hidden = true;
      return;
    }

    detailController?.abort();
    const controller = new AbortController();
    detailController = controller;
    detailData = null;
    detailWorkOrders = [];
    detailClients = [];
    detailWorkedDays = [];
    detailPayouts = [];
    syncDialogTabState();

    const currentPayModel = getEmployeePayModel(detailEmployee);
    dialogRefresh.disabled = true;
    dialogMeta.textContent = currentPayModel === "percent"
      ? `${formatDisplayDate(from)} — ${formatDisplayDate(to)}, ${clientTypeLabel(detailClientType)}`
      : `${formatDisplayDate(from)} — ${formatDisplayDate(to)}`;
    dialogCount.textContent = "";
    dialogRows.replaceChildren();
    dialogWorkOrdersRows.replaceChildren();
    dialogClientsRows.replaceChildren();
    if (dialogWorkedDaysRows) dialogWorkedDaysRows.replaceChildren();
    if (dialogPayoutsRows) dialogPayoutsRows.replaceChildren();
    hideAllDetailTables();
    dialogFooter.hidden = true;
    setDialogStatus(
      detailTab === "clients"
        ? "Загружаем клиентов сотрудника из 1С…"
        : detailTab === "workOrders"
          ? "Загружаем заказ-наряды сотрудника из 1С…"
          : detailTab === "workedDays"
            ? "Загружаем отработанные дни сотрудника из 1С…"
            : detailTab === "payouts"
              ? "Загружаем выплаты сотрудника из 1С…"
              : "Загружаем данные сотрудника из 1С…",
    );
    syncDocLoadingOverlay(dialog, true, {
      title: "Открытие расчёта сотрудника",
      subtitle: "Загрузка данных из 1С…",
    });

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
      detailEmployee = { ...detailEmployee, ...payload.employee };
      const resolvedPayModel = getEmployeePayModel(payload.employee);
      syncDialogModeByPayModel(resolvedPayModel);
      dialogMeta.textContent = resolvedPayModel === "percent"
        ? `${formatDisplayDate(from)} — ${formatDisplayDate(to)}, ${clientTypeLabel(detailClientType)}`
        : `${formatDisplayDate(from)} — ${formatDisplayDate(to)}`;
      detailWorkOrders = resolvedPayModel === "percent" ? buildSalaryWorkOrders(payload) : [];
      detailClients = resolvedPayModel === "percent" ? buildUniqueClients(payload) : [];
      detailWorkedDays = Array.isArray(payload.workedDays) ? payload.workedDays : [];
      detailPayouts = Array.isArray(payload.payouts) ? payload.payouts : [];
      dialogTitle.textContent = payload.employee.name || detailEmployee.name;
      renderDetailSummary(payload.employee);
      renderDetailView();
      if (focusSearch) dialogSearch.focus();
    } catch (error) {
      if (controller.signal.aborted || !dialog.open) return;
      hideAllDetailTables();
      dialogFooter.hidden = true;
      setDialogStatus(
        error instanceof Error ? error.message : "Не удалось загрузить данные сотрудника.",
        () => loadEmployeeDetails(false),
      );
    } finally {
      if (detailController === controller) {
        dialogRefresh.disabled = false;
        syncDocLoadingOverlay(dialog, false);
      }
    }
  }

  async function openEmployeeDetails(employee) {
    hidePopover();
    detailEmployee = employee;
    const payModel = getEmployeePayModel(employee);
    detailClientType = rankingData?.clientType ?? clientType;
    detailTab = payModel === "percent" ? "works" : "payouts";
    detailWorkOrders = [];
    detailClients = [];
    detailWorkedDays = [];
    detailPayouts = [];

    const from = rankingData?.from ?? dateFromInput.value;
    const to = rankingData?.to ?? dateToInput.value;
    dialogDateFrom.value = from;
    dialogDateTo.value = to;

    dialogTitle.textContent = employee.name;
    syncDialogModeByPayModel(payModel);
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
    syncCategoryControlsVisibility();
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

  for (const button of categoryButtons) {
    button.addEventListener("click", () => {
      const nextCat = button.dataset.salaryCategory || "all";
      if (nextCat === salaryCategory) return;
      salaryCategory = nextCat;
      syncCategoryControlsVisibility();
      if (rankingData) {
        renderRanking();
      }
    });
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
    syncDocLoadingOverlay(dialog, false);
    detailMonthPicker.close();
    closeOfficialPopover();
    detailData = null;
    detailWorkOrders = [];
    detailClients = [];
    detailWorkedDays = [];
    detailPayouts = [];
    detailEmployee = null;
    detailTab = "works";
  });

  // --- Official ("white") salary inline editor ---
  async function saveOfficialSalary(rawValue) {
    if (!detailEmployee || isReadOnlySession()) return;
    const parsed = Number(String(rawValue ?? "0").replace(",", ".").trim() || "0");
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10_000_000) {
      if (officialError) {
        officialError.textContent = "Укажите сумму от 0 до 10 000 000 ₽.";
        officialError.hidden = false;
      }
      officialInput?.focus();
      return;
    }
    const monthlyAmount = roundMoney2(parsed);
    if (officialSaveBtn) officialSaveBtn.disabled = true;
    if (officialResetBtn) officialResetBtn.disabled = true;
    if (officialError) officialError.hidden = true;
    try {
      const response = await fetch(
        `${endpoint}/employees/${encodeURIComponent(detailEmployee.id)}/official`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ monthlyAmount }),
        },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.message || "Не удалось сохранить настройку белой зарплаты.");
      }
      detailEmployee = { ...detailEmployee, officialMonthly: payload?.officialMonthly ?? monthlyAmount };
      syncOfficialButton(detailEmployee);
      closeOfficialPopover();
      void loadEmployeeDetails(false);
      void loadRanking();
    } catch (error) {
      if (officialError) {
        officialError.textContent = error instanceof Error ? error.message : "Ошибка сохранения.";
        officialError.hidden = false;
      }
    } finally {
      if (officialSaveBtn) officialSaveBtn.disabled = false;
      if (officialResetBtn) officialResetBtn.disabled = false;
    }
  }

  if (officialEditBtn && officialPopover) {
    officialEditBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!officialPopover.hidden) {
        closeOfficialPopover();
        return;
      }
      const curVal = Number(detailData?.employee?.officialMonthly ?? detailEmployee?.officialMonthly) || 0;
      if (officialInput) officialInput.value = curVal > 0 ? String(curVal) : "";
      if (officialError) officialError.hidden = true;
      officialPopover.hidden = false;
      officialEditBtn.setAttribute("aria-expanded", "true");
      officialInput?.focus();
      officialInput?.select();
    });
    officialPopover.addEventListener("click", (e) => e.stopPropagation());
    officialSaveBtn?.addEventListener("click", () => void saveOfficialSalary(officialInput?.value));
    officialResetBtn?.addEventListener("click", () => void saveOfficialSalary(0));
    officialInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void saveOfficialSalary(officialInput.value);
      } else if (e.key === "Escape") {
        e.stopPropagation();
        closeOfficialPopover();
      }
    });
    document.addEventListener("click", (e) => {
      if (!officialPopover.hidden && !officialPopover.contains(e.target) && !officialEditBtn.contains(e.target)) {
        closeOfficialPopover();
      }
    });
  }

  // --- Salary Payout Modal ("Выдать зарплату", supports multiple cash desks in one window) ---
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

  function destroyPayoutAllocationControls() {
    for (const row of payoutAllocations) {
      row.selectCtrl?.destroy?.();
    }
    payoutAllocations = [];
    if (payoutAllocationsHost) payoutAllocationsHost.replaceChildren();
  }

  function parseAllocAmount(raw) {
    const val = Number(String(raw ?? "").replace(",", "."));
    return Number.isFinite(val) && val > 0 ? roundMoney2(val) : 0;
  }

  function deskById(id) {
    if (!payoutContext?.cashDesks?.length || !id) return null;
    return payoutContext.cashDesks.find((d) => d.id === id) || null;
  }

  function syncPayoutNotices() {
    if (!payoutContext) {
      if (payoutAdvanceNotice) payoutAdvanceNotice.hidden = true;
      if (payoutCashNotice) payoutCashNotice.hidden = true;
      if (payoutTotalBar) payoutTotalBar.hidden = true;
      return;
    }

    const avail = payoutContext.balance.availableAmount || 0;
    const existingOver = payoutContext.balance.overpaymentAmount || 0;
    let totalAmount = 0;
    const seenDesks = new Set();
    let hasDuplicateDesk = false;
    const overBalanceDesks = [];

    for (const row of payoutAllocations) {
      const amount = parseAllocAmount(row.amountStr);
      totalAmount = roundMoney2(totalAmount + amount);
      const desk = deskById(row.cashDeskId);
      if (row.cashDeskId) {
        if (seenDesks.has(row.cashDeskId)) hasDuplicateDesk = true;
        seenDesks.add(row.cashDeskId);
      }
      const isOverBalance = Boolean(desk && amount > desk.balance + 0.004);
      if (row.balanceEl) {
        row.balanceEl.textContent = desk ? `Остаток: ${formatMoney(desk.balance)}` : "";
        row.balanceEl.classList.toggle("is-over", isOverBalance);
      }
      if (isOverBalance) {
        overBalanceDesks.push({ name: desk.name, balance: desk.balance });
      }
    }

    if (payoutTotalBar) {
      const showTotal = payoutAllocations.length > 1;
      payoutTotalBar.hidden = !showTotal;
      if (showTotal) {
        const labelSpan = payoutTotalBar.firstElementChild;
        if (labelSpan) {
          labelSpan.textContent = `Итого к выдаче (${pluralDesksLabel(payoutAllocations.length)}):`;
        }
        if (payoutTotalAmount) {
          payoutTotalAmount.textContent = formatMoney(totalAmount);
        }
      }
    }

    if (payoutAdvanceNotice) {
      if (totalAmount > avail + 0.004) {
        const extra = roundMoney2(totalAmount - avail);
        const totalOver = roundMoney2(existingOver + extra);
        payoutAdvanceNotice.textContent = `Сумма превышает доступную на ${formatMoney(extra)} — переплата (${formatMoney(totalOver)}) автоматически зачтётся и уменьшит следующее начисление зарплаты.`;
        payoutAdvanceNotice.hidden = false;
      } else {
        payoutAdvanceNotice.hidden = true;
      }
    }

    if (payoutCashNotice) {
      if (hasDuplicateDesk) {
        payoutCashNotice.textContent = "Одна и та же касса выбрана дважды — выберите разные кассы или объедините сумму в одной строке.";
        payoutCashNotice.hidden = false;
      } else if (overBalanceDesks.length === 1) {
        const d = overBalanceDesks[0];
        payoutCashNotice.textContent = `Внимание: в кассе «${d.name}» по данным 1С остаток ${formatMoney(d.balance)} — меньше суммы выдачи.`;
        payoutCashNotice.hidden = false;
      } else if (overBalanceDesks.length > 1) {
        const listText = overBalanceDesks.map((d) => `«${d.name}» (${formatMoney(d.balance)})`).join(", ");
        payoutCashNotice.textContent = `Внимание: по данным 1С остаток меньше суммы выдачи в кассах: ${listText}.`;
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
    const payModel = getEmployeePayModel(ctx.employee || detailEmployee);
    let accruedLabel = `Начислено за период (${b.salaryPercent || 60}%)`;
    if (payModel === "hourly") {
      const hours = Number(ctx.employee?.workedHours ?? detailEmployee?.workedHours) || 0;
      const rate = Number(ctx.employee?.hourlyRate ?? detailEmployee?.hourlyRate) || 0;
      accruedLabel = rate > 0
        ? `Начислено за период (${formatHours(hours)} ч × ${formatMoney(rate)}/ч)`
        : "Начислено за период (почасовая оплата)";
    } else if (payModel === "fixed") {
      const oklad = Number(ctx.employee?.monthlySalary ?? detailEmployee?.monthlySalary) || b.salaryAmount;
      accruedLabel = `Начислено за период (оклад ${formatMoney(oklad)})`;
    }

    const rows = [
      { label: accruedLabel, value: formatMoney(b.salaryAmount), cls: "" },
    ];
    if ((b.officialAmount || 0) > 0) {
      const cashTarget = b.cashAccruedAmount !== undefined
        ? b.cashAccruedAmount
        : Math.max(0, roundMoney2(b.salaryAmount - b.officialAmount));
      rows.push({ label: "В т.ч. официальная (белая) часть", value: `−${formatMoney(b.officialAmount)}`, cls: "" });
      rows.push({ label: "К выдаче из кассы (сверх белой)", value: formatMoney(cashTarget), cls: "" });
    }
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

  function renderPayoutAllocations() {
    if (!payoutAllocationsHost) return;
    for (const row of payoutAllocations) {
      row.selectCtrl?.destroy?.();
      row.selectCtrl = null;
    }
    payoutAllocationsHost.replaceChildren();

    const desks = payoutContext?.cashDesks || [];
    if (!desks.length) {
      payoutAllocations = [];
      payoutAllocationsHost.append(el("div", "salary-payout-empty-desks", "В 1С нет доступных активных касс."));
      if (payoutAddDeskBtn) payoutAddDeskBtn.hidden = true;
      if (payoutTotalBar) payoutTotalBar.hidden = true;
      return;
    }

    const options = desks.map((d) => ({
      value: d.id,
      label: `${d.name} (${formatMoney(d.balance)})`,
    }));

    payoutAllocations.forEach((row, index) => {
      const rowEl = el("div", "salary-payout-alloc-row");
      rowEl.dataset.allocIndex = String(index);

      const deskWrap = el("div", "salary-payout-alloc-row__desk");
      const selectCtrl = createUiKitSelect({
        ariaLabel: `Касса списания №${index + 1}`,
        options,
        value: row.cashDeskId,
        onChange: (nextVal) => {
          row.cashDeskId = nextVal;
          syncPayoutNotices();
        },
      });
      const balEl = el("span", "salary-payout-alloc-row__bal");
      if (index === 0) balEl.id = "salary-payout-cashdesk-balance";
      deskWrap.append(selectCtrl.el, balEl);

      const amountWrap = el("div", "salary-payout-alloc-row__amount");
      const input = document.createElement("input");
      input.type = "number";
      input.step = "0.01";
      input.min = "0.01";
      input.placeholder = "0";
      input.className = "dg-input salary-payout-amount-input";
      input.setAttribute("aria-label", `Сумма списания с кассы №${index + 1}`);
      if (index === 0) input.id = "salary-payout-amount";
      input.value = row.amountStr;
      input.addEventListener("input", () => {
        row.amountStr = input.value;
        syncPayoutNotices();
      });
      amountWrap.append(input);

      rowEl.append(deskWrap, amountWrap);

      if (payoutAllocations.length > 1) {
        const removeBtn = el("button", "salary-payout-alloc-row__remove", "×");
        removeBtn.type = "button";
        removeBtn.title = "Убрать кассу";
        removeBtn.setAttribute("aria-label", `Убрать кассу №${index + 1}`);
        removeBtn.addEventListener("click", () => {
          payoutAllocations = payoutAllocations.filter((item) => item.uid !== row.uid);
          renderPayoutAllocations();
          syncPayoutNotices();
        });
        rowEl.append(removeBtn);
      }

      row.selectCtrl = selectCtrl;
      row.rowEl = rowEl;
      row.amountInput = input;
      row.balanceEl = balEl;
      payoutAllocationsHost.append(rowEl);
    });

    if (payoutAddDeskBtn) {
      payoutAddDeskBtn.hidden = desks.length <= 1;
      payoutAddDeskBtn.disabled = payoutAllocations.length >= desks.length;
    }
    syncPayoutNotices();
  }

  function addPayoutCashDeskRow() {
    const desks = payoutContext?.cashDesks || [];
    if (payoutAllocations.length >= desks.length) return;
    const usedIds = new Set(payoutAllocations.map((r) => r.cashDeskId));
    const nextDesk = desks.find((d) => !usedIds.has(d.id)) || desks[0];
    if (!nextDesk) return;

    const avail = payoutContext.balance.availableAmount || 0;
    const alreadyAllocated = payoutAllocations.reduce((sum, r) => sum + parseAllocAmount(r.amountStr), 0);
    const remaining = roundMoney2(avail - alreadyAllocated);
    const newRow = {
      uid: ++payoutAllocUid,
      cashDeskId: nextDesk.id,
      amountStr: remaining > 0 ? String(remaining) : "",
      selectCtrl: null,
      rowEl: null,
      amountInput: null,
      balanceEl: null,
    };
    payoutAllocations.push(newRow);
    renderPayoutAllocations();
    newRow.amountInput?.focus();
    newRow.amountInput?.select();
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
    destroyPayoutAllocationControls();
    setPayoutFeedback("");
    payoutMeta.textContent = `${detailEmployee.name} · ${formatDisplayDate(from)} — ${formatDisplayDate(to)}`;
    payoutSummary.replaceChildren(el("div", "salary-payout-loading", "Загружаем кассы и доступную зарплату из 1С…"));
    if (payoutAddDeskBtn) payoutAddDeskBtn.hidden = true;
    if (payoutTotalBar) payoutTotalBar.hidden = true;
    payoutMonthInput.value = to.slice(0, 7);
    payoutCommentInput.value = `Выплата заработной платы за ${formatDisplayDate(from)} — ${formatDisplayDate(to)}`;
    if (payoutAdvanceNotice) payoutAdvanceNotice.hidden = true;
    if (payoutCashNotice) payoutCashNotice.hidden = true;
    payoutSubmitBtn.disabled = true;

    if (!payoutDialog.open) payoutDialog.showModal();
    syncDocLoadingOverlay(payoutDialog, true, {
      title: "Подготовка выдачи зарплаты",
      subtitle: "Загружаем кассы и остатки из 1С…",
    });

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
      payoutMonthInput.value = (payload.defaultPeriodMonth || to).slice(0, 7);
      const desks = payload.cashDesks || [];
      if (desks.length) {
        const defaultDeskId = payload.defaultCashDeskId && desks.some((d) => d.id === payload.defaultCashDeskId)
          ? payload.defaultCashDeskId
          : desks[0].id;
        const suggested = payload.balance.availableAmount > 0 ? String(payload.balance.availableAmount) : "";
        payoutAllocations = [{
          uid: ++payoutAllocUid,
          cashDeskId: defaultDeskId,
          amountStr: suggested,
          selectCtrl: null,
          rowEl: null,
          amountInput: null,
          balanceEl: null,
        }];
      } else {
        payoutAllocations = [];
      }
      renderPayoutAllocations();
      payoutSubmitBtn.disabled = desks.length === 0;
      const firstInput = payoutAllocations[0]?.amountInput;
      if (firstInput) {
        firstInput.focus();
        firstInput.select();
      }
    } catch (error) {
      if (controller.signal.aborted || !payoutDialog.open) return;
      payoutSummary.replaceChildren();
      setPayoutFeedback(error instanceof Error ? error.message : "Не удалось загрузить данные для выдачи зарплаты.");
    } finally {
      if (payoutContextController === controller) {
        syncDocLoadingOverlay(payoutDialog, false);
      }
    }
  }

  if (worksheetPrintBtn) {
    worksheetPrintBtn.addEventListener("click", () => {
      const targetEmp = detailData?.employee || detailEmployee;
      if (!targetEmp) return;
      openEmployeeWorkSheetPreview({
        name: targetEmp.name || "",
        position: targetEmp.position || "",
      });
    });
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
  if (payoutAddDeskBtn) {
    payoutAddDeskBtn.addEventListener("click", () => addPayoutCashDeskRow());
  }
  if (payoutDialog) {
    payoutDialog.addEventListener("click", (event) => {
      if (event.target === payoutDialog && !payoutSubmitting) payoutDialog.close();
    });
    payoutDialog.addEventListener("close", () => {
      payoutContextController?.abort();
      payoutContextController = null;
      syncDocLoadingOverlay(payoutDialog, false);
      destroyPayoutAllocationControls();
      payoutContext = null;
    });
  }
  if (payoutFillBtn) {
    payoutFillBtn.addEventListener("click", () => {
      const avail = payoutContext?.balance?.availableAmount || 0;
      if (!(avail > 0) || !payoutAllocations.length) return;
      if (payoutAllocations.length === 1) {
        const row = payoutAllocations[0];
        row.amountStr = String(avail);
        if (row.amountInput) row.amountInput.value = row.amountStr;
        syncPayoutNotices();
        row.amountInput?.focus();
      } else {
        const lastRow = payoutAllocations[payoutAllocations.length - 1];
        const otherSum = payoutAllocations
          .slice(0, -1)
          .reduce((sum, r) => sum + parseAllocAmount(r.amountStr), 0);
        const rem = roundMoney2(avail - otherSum);
        lastRow.amountStr = rem > 0 ? String(rem) : "";
        if (lastRow.amountInput) lastRow.amountInput.value = lastRow.amountStr;
        syncPayoutNotices();
        lastRow.amountInput?.focus();
      }
    });
  }
  if (payoutForm) {
    payoutForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (payoutSubmitting || !payoutContext || !detailEmployee) return;

      if (!payoutAllocations.length) {
        setPayoutFeedback("Выберите кассу списания.");
        return;
      }

      const seenDesks = new Set();
      const allocations = [];
      let totalAmount = 0;

      for (const row of payoutAllocations) {
        if (!row.cashDeskId) {
          setPayoutFeedback("Выберите кассу списания в каждой строке.");
          return;
        }
        if (seenDesks.has(row.cashDeskId)) {
          setPayoutFeedback("Одна и та же касса выбрана дважды. Выберите разные кассы или объедините суммы.");
          return;
        }
        seenDesks.add(row.cashDeskId);
        const amount = parseAllocAmount(row.amountStr);
        if (!(amount > 0)) {
          setPayoutFeedback("Укажите сумму выдачи больше 0 в каждой выбранной кассе.");
          row.amountInput?.focus();
          return;
        }
        allocations.push({ cashDeskId: row.cashDeskId, amount });
        totalAmount = roundMoney2(totalAmount + amount);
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
        subtitle: allocations.length > 1
          ? `Списываем средства с ${pluralDesksLabel(allocations.length)} в 1С…`
          : "Списываем средства из кассы в 1С…",
      });

      try {
        const response = await fetch(
          `${endpoint}/employees/${encodeURIComponent(detailEmployee.id)}/payout`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              cashDeskId: allocations[0].cashDeskId,
              amount: totalAmount,
              allocations,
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
