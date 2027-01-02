import {
  ICONS,
  attachPcListKeyboardNav,
  createContextMenu,
  createDataGridTable,
  createListNavCluster,
  createMoreMenuButton,
  createToolbarSearch,
  formatShortDate,
  openColumnOrderDialog,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-34";
import {
  buildManualPayoutReceipt,
  openSalaryReceiptPreview,
} from "./salary-receipt-print.js?v=company-payout-8";
import { openEmployeeWorkSheetPreview } from "./salary-work-sheet-print.js?v=worksheet-3";

const EMPLOYEES_ENDPOINT = "/api/personnel/employees";
const EMPLOYEES_COLS_STORAGE_KEY = "autoservice.companyEmployees.columns.v1";

export function getEmployeesAccess(user = window.aggregatorAuthState?.user) {
  if (!user) {
    return { canView: false, fullAccess: false, canIssuePayoutReceipt: false, canPrintWorkSheet: false };
  }
  if (user.isAdmin || user.permissions?.includes("personnel")) {
    return { canView: true, fullAccess: true, canIssuePayoutReceipt: true, canPrintWorkSheet: true };
  }
  const s = user.employeesSettings;
  if (s?.canView !== true) {
    return { canView: false, fullAccess: false, canIssuePayoutReceipt: false, canPrintWorkSheet: false };
  }
  return {
    canView: true,
    fullAccess: false,
    canIssuePayoutReceipt: s?.canIssuePayoutReceipt === true,
    canPrintWorkSheet: s?.canPrintWorkSheet === true,
  };
}

const DEFAULT_COLUMNS = [
  { key: "main", label: "Основной", width: 34, minWidth: 32, className: "emp-col-main-th" },
  { key: "name", label: "Наименование", width: 300, minWidth: 160, sortKey: "name" },
  { key: "salary", label: "Оклад", width: 130, minWidth: 90, align: "right", sortKey: "salary" },
  { key: "position", label: "Должность", width: 220, minWidth: 120, sortKey: "position" },
  { key: "hireDate", label: "Дата приема", width: 135, minWidth: 100, sortKey: "hireDate" },
  { key: "dismissDate", label: "Дата увольнения", width: 145, minWidth: 105, sortKey: "dismissDate" },
];

const RESTRICTED_COLUMNS = [
  { key: "name", label: "Наименование", width: 340, minWidth: 160, sortKey: "name" },
  { key: "position", label: "Должность", width: 240, minWidth: 130, sortKey: "position" },
];

const moneyFormatter = new Intl.NumberFormat("ru-RU", {
  maximumFractionDigits: 2,
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createCheckmarkIcon(className = "emp-main-check") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.3");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M3.2 8.5 6.4 11.7 12.8 4.6");
  svg.append(path);
  return svg;
}

function createFolderIcon(open) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", "emp-tree-icon emp-tree-icon--folder");
  svg.setAttribute("aria-hidden", "true");
  const back = document.createElementNS("http://www.w3.org/2000/svg", "path");
  back.setAttribute("d", "M1.5 3.5a1 1 0 0 1 1-1h3.7l1.3 1.5h6a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V3.5Z");
  back.setAttribute("fill", open ? "#f5d67b" : "#f2cb66");
  back.setAttribute("stroke", "#a67c2e");
  back.setAttribute("stroke-width", "1.05");
  svg.append(back);
  if (open) {
    const front = document.createElementNS("http://www.w3.org/2000/svg", "path");
    front.setAttribute("d", "M1.8 6.5h12.4l-1.1 6.2a.8.8 0 0 1-.8.7H3.3a.8.8 0 0 1-.8-.7L1.8 6.5Z");
    front.setAttribute("fill", "#fbe49d");
    front.setAttribute("stroke", "#a67c2e");
    front.setAttribute("stroke-width", "1.05");
    svg.append(front);
  }
  return svg;
}

function createEmployeeDashIcon(deletionMark) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", "emp-tree-icon " + (deletionMark ? "emp-tree-icon--deleted" : "emp-tree-icon--item"));
  svg.setAttribute("aria-hidden", "true");
  if (deletionMark) {
    const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p1.setAttribute("d", "M4 4l8 8M12 4l-8 8");
    p1.setAttribute("stroke", "#dc2626");
    p1.setAttribute("stroke-width", "2");
    p1.setAttribute("stroke-linecap", "round");
    svg.append(p1);
  } else {
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "3");
    rect.setAttribute("y", "6.4");
    rect.setAttribute("width", "10");
    rect.setAttribute("height", "3.2");
    rect.setAttribute("rx", "0.7");
    rect.setAttribute("fill", "#8fa9c2");
    rect.setAttribute("stroke", "#57738f");
    rect.setAttribute("stroke-width", "0.9");
    svg.append(rect);
  }
  return svg;
}

function formatSalary(salary, currency) {
  if (typeof salary !== "number" || !Number.isFinite(salary) || salary <= 0) return "";
  const formatted = moneyFormatter.format(salary);
  return currency ? `${formatted} ${currency}` : formatted;
}

function loadColumnPreferences() {
  try {
    const raw = window.localStorage.getItem(EMPLOYEES_COLS_STORAGE_KEY);
    if (!raw) return { order: DEFAULT_COLUMNS.map((c) => c.key), hidden: new Set() };
    const parsed = JSON.parse(raw);
    const validIds = new Set(DEFAULT_COLUMNS.map((c) => c.key));
    const order = Array.isArray(parsed?.order)
      ? parsed.order.filter((id) => validIds.has(id))
      : [];
    for (const col of DEFAULT_COLUMNS) {
      if (!order.includes(col.key)) order.push(col.key);
    }
    const hidden = new Set(
      Array.isArray(parsed?.hidden)
        ? parsed.hidden.filter((id) => validIds.has(id) && id !== "main" && id !== "name")
        : [],
    );
    return { order, hidden };
  } catch {
    return { order: DEFAULT_COLUMNS.map((c) => c.key), hidden: new Set() };
  }
}

function saveColumnPreferences(order, hidden) {
  try {
    window.localStorage.setItem(EMPLOYEES_COLS_STORAGE_KEY, JSON.stringify({
      order,
      hidden: [...hidden],
    }));
  } catch {
    // Ignore storage errors.
  }
}

export function bootstrapEmployees(section, { onSwitchCompanySection } = {}) {
  if (!section) return { setActive() {} };

  let active = false;
  let allItems = [];
  let visibleRows = [];
  let selectedId = null;
  let expandedGroups = new Set();
  let showInvalid = false;
  let searchQuery = "";
  let sortField = "name";
  let sortDirection = "asc";
  let loading = false;
  let loadController = null;
  let lastLoadAt = 0;
  let colPrefs = loadColumnPreferences();
  let lastFullAccess = null;
  let manualReceiptEmployee = null;

  const ctxMenu = createContextMenu();
  document.body.append(ctxMenu.el);

  const manualReceiptDialog = document.getElementById("employee-manual-receipt-dialog");
  const manualReceiptMeta = document.getElementById("employee-manual-receipt-meta");
  const manualReceiptClose = document.getElementById("employee-manual-receipt-close");
  const manualReceiptCancel = document.getElementById("employee-manual-receipt-cancel");
  const manualReceiptForm = document.getElementById("employee-manual-receipt-form");
  const manualReceiptFeedback = document.getElementById("employee-manual-receipt-feedback");
  const manualReceiptAmountInput = document.getElementById("employee-manual-receipt-amount");
  const manualReceiptMonthInput = document.getElementById("employee-manual-receipt-month");
  const manualReceiptCommentInput = document.getElementById("employee-manual-receipt-comment");

  function setManualReceiptFeedback(message = "") {
    if (!manualReceiptFeedback) return;
    manualReceiptFeedback.replaceChildren();
    if (!message) {
      manualReceiptFeedback.hidden = true;
      delete manualReceiptFeedback.dataset.tone;
      return;
    }
    manualReceiptFeedback.hidden = false;
    manualReceiptFeedback.dataset.tone = "error";
    manualReceiptFeedback.append(el("span", "", message));
  }

  function currentYearMonthValue() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  }

  function openManualReceiptDialog(emp) {
    if (!emp || emp.isGroup || !manualReceiptDialog) return;
    if (!getEmployeesAccess().canIssuePayoutReceipt) return;
    manualReceiptEmployee = emp;
    setManualReceiptFeedback("");
    if (manualReceiptMeta) {
      const pos = emp.position && emp.position !== "Не трудоустроен" ? ` · ${emp.position}` : "";
      manualReceiptMeta.textContent = `${emp.name || "Сотрудник"}${pos}`;
    }
    if (manualReceiptAmountInput) manualReceiptAmountInput.value = "";
    if (manualReceiptMonthInput) manualReceiptMonthInput.value = currentYearMonthValue();
    if (manualReceiptCommentInput) manualReceiptCommentInput.value = "Выплата заработной платы";
    if (!manualReceiptDialog.open) manualReceiptDialog.showModal();
    manualReceiptAmountInput?.focus();
  }

  if (manualReceiptClose) {
    manualReceiptClose.addEventListener("click", () => manualReceiptDialog?.close());
  }
  if (manualReceiptCancel) {
    manualReceiptCancel.addEventListener("click", () => manualReceiptDialog?.close());
  }
  if (manualReceiptDialog) {
    manualReceiptDialog.addEventListener("click", (event) => {
      if (event.target === manualReceiptDialog) manualReceiptDialog.close();
    });
    manualReceiptDialog.addEventListener("close", () => {
      manualReceiptEmployee = null;
      setManualReceiptFeedback("");
    });
  }
  if (manualReceiptForm) {
    manualReceiptForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!manualReceiptEmployee) return;
      const rawAmount = Number(String(manualReceiptAmountInput?.value ?? "").replace(",", ".").trim());
      if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 10_000_000) {
        setManualReceiptFeedback("Укажите сумму выдачи от 0,01 до 10 000 000 ₽.");
        manualReceiptAmountInput?.focus();
        return;
      }
      const monthVal = (manualReceiptMonthInput?.value || "").trim();
      if (!/^\d{4}-\d{2}$/.test(monthVal)) {
        setManualReceiptFeedback("Укажите месяц начисления.");
        manualReceiptMonthInput?.focus();
        return;
      }
      const comment = (manualReceiptCommentInput?.value || "").trim() || "Выплата заработной платы";
      const authUser = window.aggregatorAuthState?.user;
      const issuerName = authUser?.oneCUser?.name || authUser?.fio || "";
      const emp = manualReceiptEmployee;
      const positionText = emp.position && emp.position !== "Не трудоустроен" ? emp.position : "Сотрудник";
      const receipt = buildManualPayoutReceipt({
        employeeName: emp.name || "",
        employeePosition: positionText,
        organizationName: emp.organization || "",
        amount: rawAmount,
        periodMonth: monthVal,
        comment,
        issuerName,
      });
      manualReceiptDialog?.close();
      openSalaryReceiptPreview(receipt);
    });
  }

  section.replaceChildren();

  // Mobile/Tablet company sub-navigation (hidden in PC desktop-workspace)
  const mobileHeader = el("header", "personnel-header company-mobile-header");
  const mobileBrand = el("div", "personnel-header__brand");
  const titleEl = el("h2", "", "Сотрудники");
  titleEl.id = "employees-title";
  const mobileNav = el("nav", "personnel-menu company-mobile-tabs");
  mobileNav.setAttribute("role", "tablist");
  mobileNav.setAttribute("aria-label", "Разделы компании");
  for (const [key, label] of [
    ["employees", "Сотрудники"],
    ["daily-reports", "Ежедневные отчёты"],
    ["salary", "Заработная плата"],
    ["personnel", "Валовая прибыль"],
  ]) {
    const btn = el("button", "personnel-menu__item", label);
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.dataset.companyTab = key;
    btn.setAttribute("aria-selected", String(key === "employees"));
    btn.addEventListener("click", () => onSwitchCompanySection?.(key));
    mobileNav.append(btn);
  }
  mobileBrand.append(titleEl, mobileNav);
  mobileHeader.append(mobileBrand);

  function syncCompanyMobileTabs() {
    const user = window.aggregatorAuthState?.user;
    const canPersonnel = Boolean(user?.isAdmin || user?.permissions?.includes("personnel"));
    const canDaily = Boolean(user?.isAdmin || user?.dailyReportsSettings?.canView === true);
    const canEmployees = getEmployeesAccess(user).canView;
    let visibleCount = 0;
    for (const btn of mobileNav.querySelectorAll("[data-company-tab]")) {
      const target = btn.dataset.companyTab;
      const allowed = target === "employees"
        ? canEmployees
        : target === "daily-reports"
          ? canDaily
          : canPersonnel;
      btn.hidden = !allowed;
      btn.setAttribute("aria-selected", String(target === "employees"));
      if (allowed) visibleCount += 1;
    }
    mobileNav.hidden = visibleCount <= 1;
  }

  const shell = el("div", "dg-shell emp-shell");

  // Top 1C toolbar: optional selected-employee action buttons on the left, search + "Ещё ▾" on the right
  const toolbar = el("div", "dg-toolbar emp-toolbar");
  const toolbarLeft = el("div", "dg-toolbar__left");
  const toolbarRight = el("div", "dg-toolbar__right");

  function selectedEmployeeItem() {
    if (!selectedId) return null;
    const hit = visibleRows.find((r) => r.item.id === selectedId) || null;
    const item = hit?.item || allItems.find((i) => i.id === selectedId) || null;
    return item && !item.isGroup ? item : null;
  }

  const receiptBtn = el("button", "dg-btn dg-btn--primary emp-receipt-btn");
  receiptBtn.id = "employees-receipt-btn";
  receiptBtn.type = "button";
  receiptBtn.hidden = true;
  receiptBtn.title = "Выписать квитанцию о выдаче денег выбранному сотруднику";
  const receiptSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  receiptSvg.setAttribute("viewBox", "0 0 20 20");
  receiptSvg.setAttribute("fill", "none");
  receiptSvg.setAttribute("stroke", "currentColor");
  receiptSvg.setAttribute("stroke-width", "1.7");
  receiptSvg.setAttribute("aria-hidden", "true");
  const rRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rRect.setAttribute("x", "3");
  rRect.setAttribute("y", "4.5");
  rRect.setAttribute("width", "14");
  rRect.setAttribute("height", "11");
  rRect.setAttribute("rx", "1.8");
  const rCircle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  rCircle.setAttribute("cx", "10");
  rCircle.setAttribute("cy", "10");
  rCircle.setAttribute("r", "2.4");
  receiptSvg.append(rRect, rCircle);
  receiptBtn.append(receiptSvg, el("span", "", "Выписать квитанцию"));
  receiptBtn.addEventListener("click", () => {
    const emp = selectedEmployeeItem();
    if (!emp) return;
    openManualReceiptDialog(emp);
  });

  const worksheetBtn = el("button", "dg-btn dg-btn--outline salary-worksheet-btn");
  worksheetBtn.id = "employees-worksheet-btn";
  worksheetBtn.type = "button";
  worksheetBtn.hidden = true;
  worksheetBtn.title = "Распечатать бланк учёта выполненных работ выбранного сотрудника (А4)";
  const printSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  printSvg.setAttribute("viewBox", "0 0 20 20");
  printSvg.setAttribute("fill", "none");
  printSvg.setAttribute("stroke", "currentColor");
  printSvg.setAttribute("stroke-width", "1.7");
  printSvg.setAttribute("aria-hidden", "true");
  const pTop = document.createElementNS("http://www.w3.org/2000/svg", "path");
  pTop.setAttribute("d", "M5.5 7V3.5h9V7");
  pTop.setAttribute("stroke-linejoin", "round");
  const pBody = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  pBody.setAttribute("x", "3");
  pBody.setAttribute("y", "7");
  pBody.setAttribute("width", "14");
  pBody.setAttribute("height", "7");
  pBody.setAttribute("rx", "1.5");
  const pSheet = document.createElementNS("http://www.w3.org/2000/svg", "path");
  pSheet.setAttribute("d", "M5.5 11.5h9V16.5h-9z");
  pSheet.setAttribute("fill", "#ffffff");
  printSvg.append(pTop, pBody, pSheet);
  worksheetBtn.append(printSvg, el("span", "", "Листок работ"));
  worksheetBtn.addEventListener("click", () => {
    const emp = selectedEmployeeItem();
    if (!emp) return;
    openEmployeeWorkSheetPreview({ name: emp.name || "", position: emp.position || "" });
  });
  toolbarLeft.append(receiptBtn, worksheetBtn);

  function syncToolbarActionBtns() {
    const emp = selectedEmployeeItem();
    const access = getEmployeesAccess();
    receiptBtn.hidden = !(emp && access.canIssuePayoutReceipt);
    worksheetBtn.hidden = !(emp && access.canPrintWorkSheet);
  }

  const searchCtrl = createToolbarSearch({
    id: "employees-search",
    placeholder: "Поиск (Ctrl+F)",
    ariaLabel: "Поиск сотрудников",
    onInput: (val) => {
      searchQuery = val.trim();
      renderRows();
    },
    onClear: () => {
      searchQuery = "";
      renderRows();
    },
  });

  const moreBtn = createMoreMenuButton({
    id: "employees-more",
    onRefresh: () => loadEmployees(),
    items: () => {
      const selEmp = selectedEmployeeItem();
      const access = getEmployeesAccess();
      const out = [];
      if (selEmp) {
        if (access.canIssuePayoutReceipt) {
          out.push({
            label: `Выписать квитанцию (${selEmp.name})`,
            onClick: () => openManualReceiptDialog(selEmp),
          });
        }
        if (access.canPrintWorkSheet) {
          out.push({
            label: `Листок работ (${selEmp.name})`,
            onClick: () => openEmployeeWorkSheetPreview({ name: selEmp.name || "", position: selEmp.position || "" }),
          });
        }
        if (out.length) out.push({ divider: true });
      }
      if (access.fullAccess) {
        out.push(
          {
            label: showInvalid ? "✓ Показывать недействительных" : "Показывать недействительных",
            onClick: () => {
              showInvalid = !showInvalid;
              renderRows();
            },
          },
          { divider: true },
        );
      }
      out.push(
        {
          label: "Развернуть все группы",
          onClick: () => {
            for (const item of allItems) {
              if (item.isGroup) expandedGroups.add(item.id);
            }
            renderRows();
          },
        },
        {
          label: "Свернуть все группы",
          onClick: () => {
            expandedGroups.clear();
            renderRows();
          },
        },
      );
      if (access.fullAccess) {
        out.push(
          { divider: true },
          {
            label: "Изменить форму",
            icon: ICONS.columns,
            onClick: () => openFormColumnsDialog(),
          },
        );
      }
      return out;
    },
  });

  toolbarRight.append(searchCtrl.el, moreBtn);
  toolbar.append(toolbarLeft, toolbarRight);

  const feedbackEl = el("div", "personnel-feedback emp-feedback");
  feedbackEl.setAttribute("role", "status");
  feedbackEl.setAttribute("aria-live", "polite");
  feedbackEl.hidden = true;

  const scrollWrap = el("div", "dg-scroll dg-doc-scroll mt-table-host emp-scroll");

  let grid = null;

  function activeColumns() {
    const access = getEmployeesAccess();
    if (!access.fullAccess) {
      return RESTRICTED_COLUMNS;
    }
    const byKey = new Map(DEFAULT_COLUMNS.map((c) => [c.key, c]));
    return colPrefs.order
      .filter((key) => !colPrefs.hidden.has(key) && byKey.has(key))
      .map((key) => {
        const base = byKey.get(key);
        if (key === "main") {
          return { ...base, label: "" };
        }
        return base;
      });
  }

  function rebuildGrid() {
    const access = getEmployeesAccess();
    lastFullAccess = access.fullAccess;
    if (!access.fullAccess) {
      showInvalid = false;
      if (sortField !== "name" && sortField !== "position") {
        sortField = "name";
        sortDirection = "asc";
      }
    }
    const cols = activeColumns();
    const tableClass = access.fullAccess ? "emp-table" : "emp-table emp-table--restricted";
    const gridId = access.fullAccess ? "company-employees" : "company-employees-restricted";
    grid = createDataGridTable(gridId, cols, tableClass, {
      sortKey: sortField,
      sortDirection,
      onSort: (field) => {
        if (sortField === field) {
          sortDirection = sortDirection === "asc" ? "desc" : "asc";
        } else {
          sortField = field;
          sortDirection = "asc";
        }
        grid.setSort(sortField, sortDirection);
        renderRows();
      },
    });
    const mainTh = grid.tableEl.querySelector('th[data-dg-col="main"]');
    if (mainTh) {
      const resizer = mainTh.querySelector(".dg-col-resizer");
      mainTh.replaceChildren(createCheckmarkIcon("emp-main-check emp-main-check--header"));
      if (resizer) mainTh.append(resizer);
      mainTh.title = "Основной ответственный";
      mainTh.classList.add("emp-col-main-th");
    }
    scrollWrap.replaceChildren(grid.tableEl);
    bindTableEvents();
  }

  function openFormColumnsDialog() {
    const byKey = new Map(DEFAULT_COLUMNS.map((c) => [c.key, c]));
    const items = colPrefs.order
      .filter((key) => byKey.has(key))
      .map((key) => ({
        id: key,
        name: byKey.get(key).label || "Основной ответственный",
        visible: !colPrefs.hidden.has(key),
      }));
    openColumnOrderDialog({
      title: "Настройка формы — Сотрудники",
      items,
      defaultItems: DEFAULT_COLUMNS.map((c) => ({
        id: c.key,
        name: c.label || "Основной ответственный",
        visible: true,
      })),
      hiddenIds: [...colPrefs.hidden],
      onApply: (payload) => {
        const nextOrder = Array.isArray(payload?.order) ? payload.order : colPrefs.order;
        const nextHidden = new Set(
          (Array.isArray(payload?.hidden) ? payload.hidden : [])
            .filter((id) => id !== "main" && id !== "name"),
        );
        colPrefs = { order: nextOrder, hidden: nextHidden };
        saveColumnPreferences(colPrefs.order, colPrefs.hidden);
        rebuildGrid();
        renderRows();
      },
    });
  }

  // Footer with count on left and 1C 4-button navigation cluster on right
  const footer = el("div", "dg-footer emp-footer");
  const footerLeft = el("div", "dg-footer__left");
  const totalCountEl = el("span", "emp-footer__count", "Всего: 0");
  footerLeft.append(totalCountEl);

  const footerRight = el("div", "dg-footer__right");
  const navCluster = createListNavCluster({
    onTop: () => selectRowByIndex(0),
    onUp: () => moveSelection(-1),
    onDown: () => moveSelection(1),
    onEnd: () => selectRowByIndex(visibleRows.length - 1),
  });
  footerRight.append(navCluster.el);
  footer.append(footerLeft, footerRight);

  shell.append(toolbar, feedbackEl, scrollWrap, footer);
  section.append(mobileHeader, shell);

  function setFeedback(message, tone = "info", retry = null) {
    feedbackEl.replaceChildren();
    if (!message) {
      feedbackEl.hidden = true;
      delete feedbackEl.dataset.tone;
      return;
    }
    feedbackEl.hidden = false;
    feedbackEl.dataset.tone = tone;
    feedbackEl.append(el("span", "", message));
    if (retry) {
      const btn = el("button", "personnel-feedback__retry", "Повторить");
      btn.type = "button";
      btn.addEventListener("click", retry);
      feedbackEl.append(btn);
    }
  }

  function compareItems(a, b) {
    // In 1C hierarchical list, groups always appear above items on the same level
    if (a.isGroup !== b.isGroup) return a.isGroup ? -1 : 1;
    const dir = sortDirection === "asc" ? 1 : -1;
    if (sortField === "salary") {
      const va = a.salary ?? -1;
      const vb = b.salary ?? -1;
      if (va !== vb) return (va - vb) * dir;
    } else if (sortField === "position") {
      const fullAccess = getEmployeesAccess().fullAccess;
      const pa = a.isGroup ? "" : (fullAccess ? (a.hireDate ? a.position : "Не трудоустроен") : (a.position || ""));
      const pb = b.isGroup ? "" : (fullAccess ? (b.hireDate ? b.position : "Не трудоустроен") : (b.position || ""));
      const cmp = pa.localeCompare(pb, "ru-RU");
      if (cmp !== 0) return cmp * dir;
    } else if (sortField === "hireDate") {
      const cmp = (a.hireDate || "").localeCompare(b.hireDate || "");
      if (cmp !== 0) return cmp * dir;
    } else if (sortField === "dismissDate") {
      const cmp = (a.dismissDate || "").localeCompare(b.dismissDate || "");
      if (cmp !== 0) return cmp * dir;
    }
    return a.name.localeCompare(b.name, "ru-RU") * dir;
  }

  function buildVisibleTree() {
    const filtered = allItems.filter((item) => {
      if (!showInvalid && item.invalid) return false;
      return true;
    });
    const byId = new Map(filtered.map((item) => [item.id, item]));
    const childrenMap = new Map();
    const pushChild = (parentId, item) => {
      const key = parentId && byId.has(parentId) ? parentId : "";
      let list = childrenMap.get(key);
      if (!list) {
        list = [];
        childrenMap.set(key, list);
      }
      list.push(item);
    };
    for (const item of filtered) {
      pushChild(item.parentId, item);
    }
    for (const list of childrenMap.values()) {
      list.sort(compareItems);
    }

    const q = searchQuery.toLocaleLowerCase("ru-RU");
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];

    let allowedIds = null;
    let forceExpandGroups = null;

    if (terms.length > 0) {
      allowedIds = new Set();
      forceExpandGroups = new Set();
      for (const item of filtered) {
        const employedLabel = !item.isGroup && !item.hireDate ? "не трудоустроен" : "";
        const haystack = `${item.name} ${item.code} ${item.position} ${employedLabel} ${item.department} ${item.organization}`
          .toLocaleLowerCase("ru-RU");
        if (terms.every((t) => haystack.includes(t))) {
          allowedIds.add(item.id);
          // Ensure all ancestor groups are included and auto-expanded
          let parentId = item.parentId;
          while (parentId && byId.has(parentId)) {
            allowedIds.add(parentId);
            forceExpandGroups.add(parentId);
            parentId = byId.get(parentId).parentId;
          }
          // If a group itself matches the search, also show its descendants
          if (item.isGroup) {
            forceExpandGroups.add(item.id);
            const stack = [item.id];
            while (stack.length > 0) {
              const cur = stack.pop();
              for (const child of childrenMap.get(cur) || []) {
                allowedIds.add(child.id);
                if (child.isGroup) {
                  forceExpandGroups.add(child.id);
                  stack.push(child.id);
                }
              }
            }
          }
        }
      }
    }

    const result = [];
    const visit = (parentId, depth) => {
      const list = childrenMap.get(parentId) || [];
      for (const item of list) {
        if (allowedIds && !allowedIds.has(item.id)) continue;
        const kids = (childrenMap.get(item.id) || []).filter((c) => !allowedIds || allowedIds.has(c.id));
        const hasChildren = item.isGroup && kids.length > 0;
        const isExpanded = item.isGroup && (
          forceExpandGroups ? forceExpandGroups.has(item.id) : expandedGroups.has(item.id)
        );
        result.push({ item, depth, hasChildren, isExpanded });
        if (item.isGroup && isExpanded) {
          visit(item.id, depth + 1);
        }
      }
    };
    visit("", 0);
    return { rows: result, filteredCount: filtered.filter((i) => !i.isGroup).length, groupCount: filtered.filter((i) => i.isGroup).length };
  }

  function renderRows() {
    if (!grid) return;
    const cols = activeColumns();
    const { rows, filteredCount } = buildVisibleTree();
    visibleRows = rows;

    if (selectedId && !visibleRows.some((r) => r.item.id === selectedId)) {
      selectedId = visibleRows[0]?.item.id ?? null;
    } else if (!selectedId && visibleRows.length > 0) {
      selectedId = visibleRows[0].item.id;
    }

    const fullAccess = getEmployeesAccess().fullAccess;
    const frag = document.createDocumentFragment();
    for (const row of visibleRows) {
      const { item, depth, hasChildren, isExpanded } = row;
      const tr = document.createElement("tr");
      tr.classList.add("dg-row");
      tr.dataset.rowId = item.id;
      tr.dataset.isGroup = item.isGroup ? "1" : "0";
      if (item.isGroup) tr.classList.add("emp-row--group");
      if (item.invalid) tr.classList.add("emp-row--invalid");
      if (item.deletionMark) tr.classList.add("emp-row--deleted");
      if (item.id === selectedId) tr.classList.add("is-selected");

      for (const col of cols) {
        const td = document.createElement("td");
        td.dataset.colId = col.key;
        if (col.key === "main") {
          td.className = "emp-cell-main";
          if (item.isMainResponsible) {
            td.title = "Основной ответственный";
            td.append(createCheckmarkIcon("emp-main-check"));
          }
        } else if (col.key === "name") {
          td.className = "emp-cell-name";
          const wrap = el("div", "emp-tree-node");
          if (depth > 0) wrap.style.paddingLeft = `${depth * 18}px`;

          if (item.isGroup) {
            const toggle = el("button", "emp-tree-toggle" + (hasChildren ? "" : " is-empty"));
            toggle.type = "button";
            toggle.tabIndex = -1;
            toggle.setAttribute("aria-label", isExpanded ? "Свернуть группу" : "Развернуть группу");
            toggle.setAttribute("aria-expanded", String(isExpanded));
            toggle.textContent = hasChildren ? (isExpanded ? "▾" : "▸") : "";
            wrap.append(toggle, createFolderIcon(isExpanded));
          } else {
            const spacer = el("span", "emp-tree-toggle is-empty");
            spacer.setAttribute("aria-hidden", "true");
            wrap.append(spacer, createEmployeeDashIcon(item.deletionMark));
          }

          const label = el("span", "emp-tree-label", item.name);
          label.title = item.department
            ? `${item.name} — ${item.department}`
            : item.name;
          wrap.append(label);
          td.append(wrap);
        } else if (col.key === "salary") {
          td.className = "emp-cell-salary dg-num";
          td.textContent = item.isGroup ? "" : formatSalary(item.salary, item.salaryCurrency);
        } else if (col.key === "position") {
          td.className = "emp-cell-position";
          if (!item.isGroup) {
            if (fullAccess) {
              if (!item.hireDate) {
                td.classList.add("emp-cell-unemployed");
                td.textContent = "Не трудоустроен";
              } else {
                td.textContent = item.position || "";
              }
            } else {
              const posText = item.position || "";
              if (posText === "Не трудоустроен") {
                td.classList.add("emp-cell-unemployed");
              }
              td.textContent = posText;
            }
          }
        } else if (col.key === "hireDate") {
          td.className = "emp-cell-date dg-num";
          td.textContent = item.hireDate ? formatShortDate(item.hireDate) : "";
        } else if (col.key === "dismissDate") {
          td.className = "emp-cell-date dg-num";
          td.textContent = item.dismissDate ? formatShortDate(item.dismissDate) : "";
        }
        tr.append(td);
      }
      frag.append(tr);
    }

    grid.tbody.replaceChildren(frag);

    if (loading) {
      syncTableEmptyState(scrollWrap, { visible: true, title: "Загрузка сотрудников из 1С…", compact: true });
    } else if (visibleRows.length === 0) {
      syncTableEmptyState(scrollWrap, {
        visible: true,
        title: searchQuery ? "По вашему запросу сотрудники не найдены" : "Справочник сотрудников пуст",
        hint: searchQuery ? "Измените строку поиска или очистите фильтр." : "",
      });
    } else {
      syncTableEmptyState(scrollWrap, { visible: false });
    }

    const shownEmployees = visibleRows.filter((r) => !r.item.isGroup).length;
    totalCountEl.textContent = searchQuery
      ? `Найдено: ${shownEmployees} из ${filteredCount}`
      : `Всего сотрудников: ${filteredCount}`;
    syncToolbarActionBtns();
  }

  function selectRowById(id, { scroll = true } = {}) {
    selectedId = id;
    syncToolbarActionBtns();
    if (!grid) return;
    for (const tr of grid.tbody.querySelectorAll("tr.is-selected")) {
      tr.classList.remove("is-selected");
    }
    if (!id) return;
    const target = grid.tbody.querySelector(`tr[data-row-id="${CSS.escape(id)}"]`);
    if (target) {
      target.classList.add("is-selected");
      if (scroll) target.scrollIntoView({ block: "nearest" });
    }
  }

  function selectRowByIndex(index) {
    if (!visibleRows.length) return;
    const clamped = Math.max(0, Math.min(visibleRows.length - 1, index));
    selectRowById(visibleRows[clamped].item.id, { scroll: true });
  }

  function moveSelection(delta) {
    if (!visibleRows.length) return;
    const idx = visibleRows.findIndex((r) => r.item.id === selectedId);
    if (idx === -1) {
      selectRowByIndex(delta >= 0 ? 0 : visibleRows.length - 1);
      return;
    }
    selectRowByIndex(idx + delta);
  }

  function toggleGroup(id) {
    if (expandedGroups.has(id)) expandedGroups.delete(id);
    else expandedGroups.add(id);
    renderRows();
    selectRowById(id, { scroll: false });
  }

  function bindTableEvents() {
    if (!grid) return;
    grid.tbody.addEventListener("click", (event) => {
      const tr = event.target.closest("tr[data-row-id]");
      if (!tr) return;
      const rowId = tr.dataset.rowId;
      selectRowById(rowId, { scroll: false });
      const toggleBtn = event.target.closest(".emp-tree-toggle");
      if (toggleBtn && tr.dataset.isGroup === "1") {
        event.stopPropagation();
        toggleGroup(rowId);
      }
    });

    grid.tbody.addEventListener("dblclick", (event) => {
      const tr = event.target.closest("tr[data-row-id]");
      if (!tr) return;
      const rowId = tr.dataset.rowId;
      if (tr.dataset.isGroup === "1") {
        toggleGroup(rowId);
        return;
      }
      selectRowById(rowId, { scroll: false });
      const emp = selectedEmployeeItem();
      if (!emp) return;
      const access = getEmployeesAccess();
      if (access.canIssuePayoutReceipt) {
        openManualReceiptDialog(emp);
      } else if (access.canPrintWorkSheet) {
        openEmployeeWorkSheetPreview({ name: emp.name || "", position: emp.position || "" });
      }
    });

    grid.tbody.addEventListener("contextmenu", (event) => {
      const tr = event.target.closest("tr[data-row-id]");
      if (!tr) return;
      event.preventDefault();
      const rowId = tr.dataset.rowId;
      selectRowById(rowId, { scroll: false });
      const row = visibleRows.find((r) => r.item.id === rowId);
      if (!row) return;
      if (row.item.isGroup) {
        ctxMenu.open(event, [
          {
            label: row.isExpanded ? "Свернуть группу" : "Развернуть группу",
            onClick: () => toggleGroup(row.item.id),
          },
        ]);
        return;
      }
      const access = getEmployeesAccess();
      const items = [];
      if (access.canIssuePayoutReceipt) {
        items.push({
          label: "Выписать квитанцию о выдаче",
          onClick: () => openManualReceiptDialog(row.item),
        });
      }
      if (access.canPrintWorkSheet) {
        items.push({
          label: "Листок работ",
          onClick: () => openEmployeeWorkSheetPreview({ name: row.item.name || "", position: row.item.position || "" }),
        });
      }
      if (items.length) {
        ctxMenu.open(event, items);
      }
    });
  }

  function isListKeyboardActive() {
    if (!active || section.hidden) return false;
    if (manualReceiptDialog?.open) return false;
    if (document.getElementById("salary-receipt-dialog")?.open) return false;
    if (document.getElementById("employee-worksheet-dialog")?.open) return false;
    return true;
  }

  // Keyboard navigation: arrows, Home/End, Enter/Right/Left on folders, Ctrl+F to focus search
  attachPcListKeyboardNav({
    isActive: isListKeyboardActive,
    moveSelection: (dir) => {
      if (dir === "top") selectRowByIndex(0);
      else if (dir === "end") selectRowByIndex(visibleRows.length - 1);
      else if (dir === "up") moveSelection(-1);
      else if (dir === "down") moveSelection(1);
    },
    openSelected: () => {
      const cur = visibleRows.find((r) => r.item.id === selectedId);
      if (!cur) return false;
      if (cur.item.isGroup) {
        toggleGroup(cur.item.id);
        return true;
      }
      const access = getEmployeesAccess();
      if (access.canIssuePayoutReceipt) {
        openManualReceiptDialog(cur.item);
        return true;
      }
      if (access.canPrintWorkSheet) {
        openEmployeeWorkSheetPreview({ name: cur.item.name || "", position: cur.item.position || "" });
        return true;
      }
      return false;
    },
  });

  document.addEventListener("keydown", (event) => {
    if (!isListKeyboardActive()) return;
    if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "f" || event.code === "KeyF")) {
      event.preventDefault();
      searchCtrl.input.focus();
      searchCtrl.input.select();
      return;
    }
    const targetTag = event.target?.tagName;
    if (targetTag === "INPUT" || targetTag === "TEXTAREA" || event.target?.isContentEditable) return;
    const cur = visibleRows.find((r) => r.item.id === selectedId);
    if (!cur) return;
    if (event.key === "ArrowRight" && cur.item.isGroup && !cur.isExpanded) {
      event.preventDefault();
      toggleGroup(cur.item.id);
    } else if (event.key === "ArrowLeft") {
      if (cur.item.isGroup && cur.isExpanded) {
        event.preventDefault();
        toggleGroup(cur.item.id);
      } else if (cur.item.parentId && expandedGroups.has(cur.item.parentId)) {
        event.preventDefault();
        selectRowById(cur.item.parentId, { scroll: true });
      }
    }
  });

  async function loadEmployees() {
    lastLoadAt = Date.now();
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    loading = true;
    setFeedback("");
    renderRows();

    try {
      const response = await fetch(EMPLOYEES_ENDPOINT, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (loadController !== controller) return;
      if (!response.ok || !payload || payload.view !== "employees" || !Array.isArray(payload.items)) {
        throw new Error(payload?.message || "Не удалось загрузить справочник сотрудников из 1С.");
      }
      allItems = payload.items;
      loading = false;
      renderRows();
    } catch (error) {
      if (controller.signal.aborted) return;
      loading = false;
      allItems = [];
      renderRows();
      setFeedback(
        error instanceof Error ? error.message : "Не удалось загрузить список сотрудников.",
        "error",
        () => loadEmployees(),
      );
    }
  }

  function syncAccessUi() {
    syncCompanyMobileTabs();
    const fullAccess = getEmployeesAccess().fullAccess;
    if (lastFullAccess !== fullAccess) {
      rebuildGrid();
      renderRows();
    } else {
      syncToolbarActionBtns();
    }
  }

  rebuildGrid();
  document.addEventListener("aggregator-auth-ready", () => {
    syncAccessUi();
  });
  document.addEventListener("aggregator-clear-user-session-cache", () => {
    allItems = [];
    visibleRows = [];
    selectedId = null;
    lastLoadAt = 0;
    lastFullAccess = null;
    if (grid) grid.tbody.replaceChildren();
    syncToolbarActionBtns();
  });

  return {
    setActive(name, options = {}) {
      const next = name === "employees";
      active = next;
      if (!active) return;
      syncAccessUi();
      if (!options?.skipSectionRefresh && !loading && (allItems.length === 0 || Date.now() - lastLoadAt >= 250)) {
        loadEmployees();
      }
    },
  };
}
