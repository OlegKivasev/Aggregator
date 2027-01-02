import {
  ICONS,
  acquireDocumentLock,
  applyDocumentLockState,
  applyPcRowSelectionClick,
  attachPcCellEditTrigger,
  attachPcListKeyboardNav,
  attachPcRowSelectionGuard,
  attachPcSelectAllShortcut,
  attachPcTableEmptyContextMenu,
  createCollapsibleFilterRail,
  createContextMenu,
  createDataGridTable,
  createDocumentLockBanner,
  createFormCloseButton,
  createListNavCluster,
  createMoreMenuButton,
  createMoreMenuDeletionItem,
  createSearchableCombobox,
  createTableActionButton,
  createTableSectionTabs,
  createTableToolbar,
  createToolbarSearch,
  createUiKitSelect,
  dgConfirmDialog,
  formatShortDate,
  loadAllowedEmployees,
  localDay,
  monthStartDay,
  openColumnOrderDialog,
  postedStatusIcon,
  showDocLoadingOverlay,
  showDocPostingOverlay,
  stepPcRowCellEditor,
  syncTableEmptyState,
  triggerPcCellEdit,
} from "./onec-ui-kit.js?v=dg-kit-34";
import {
  createMobileDisclosure,
  createTouchButton,
} from "./mobile-ui-kit.js?v=mobile-uikit-10";

const LOOKUPS_ENDPOINT = "/api/daily-reports/lookups";
const LIST_ENDPOINT = "/api/daily-reports/list";
const DOC_ENDPOINT_PREFIX = "/api/daily-reports/";
const SAVE_ENDPOINT = "/api/daily-reports/save";
const ACTION_ENDPOINT = "/api/daily-reports/action";
const COLS_STORAGE_KEY = "autoservice.dailyReports.columns.v1";
const RAIL_STORAGE_KEY = "autoservice.dailyReports.filterRail.v1";
const PAGE_LIMIT = 50;

const WEEKDAYS_RU = [
  "",
  "Понедельник",
  "Вторник",
  "Среда",
  "Четверг",
  "Пятница",
  "Суббота",
  "Воскресенье",
];

const DEFAULT_COLUMNS = [
  { key: "posted", label: "Проведение", iconHeader: "doc", width: 38, minWidth: 34, sortKey: "posted", fixed: true },
  { key: "reportDate", label: "Отчет за день", width: 132, minWidth: 112, sortKey: "reportDate" },
  { key: "weekdayName", label: "День недели", width: 138, minWidth: 108, sortKey: "weekday" },
  { key: "hoursText", label: "Количество часов", width: 156, minWidth: 130, align: "right" },
  { key: "employeesText", label: "Сотрудники", width: 360, minWidth: 160 },
];

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

export function getDailyReportsAccess(user = window.aggregatorAuthState?.user) {
  if (!user) return { canView: false, canCreateEdit: false, canUnpost: false, canDeletionMark: false };
  if (user.isAdmin) return { canView: true, canCreateEdit: true, canUnpost: true, canDeletionMark: true };
  const s = user.dailyReportsSettings;
  const canView = s?.canView === true;
  if (!canView) return { canView: false, canCreateEdit: false, canUnpost: false, canDeletionMark: false };
  if (user.readOnly) return { canView: true, canCreateEdit: false, canUnpost: false, canDeletionMark: false };
  return {
    canView: true,
    canCreateEdit: s?.canCreateEdit === true,
    canUnpost: s?.canUnpost === true,
    canDeletionMark: s?.canDeletionMark === true,
  };
}

function prevMonthRange() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const end = new Date(now.getFullYear(), now.getMonth(), 0);
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { from: fmt(start), to: fmt(end) };
}

function currentQuarterRange() {
  const now = new Date();
  const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
  const start = new Date(now.getFullYear(), qStartMonth, 1);
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { from: fmt(start), to: localDay(0) };
}

function weekdayInfoForDate(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) {
    return { weekdayNumber: 0, weekdayName: "", normSeconds: 36000, normHours: 10 };
  }
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const jsDay = dt.getDay(); // 0=Sun..6=Sat
  const weekdayNumber = jsDay === 0 ? 7 : jsDay;
  const normSeconds = weekdayNumber >= 6 ? 32400 : 36000;
  return {
    weekdayNumber,
    weekdayName: WEEKDAYS_RU[weekdayNumber] || "",
    normSeconds,
    normHours: normSeconds / 3600,
  };
}

function defaultWorkTimesForDate(isoDate) {
  const info = weekdayInfoForDate(isoDate);
  if (!info.weekdayNumber) {
    return { startTime: "", endTime: "", durationText: "" };
  }
  if (info.weekdayNumber >= 6) {
    return { startTime: "09:00", endTime: "18:00", durationText: "09:00" };
  }
  return { startTime: "08:00", endTime: "18:00", durationText: "10:00" };
}

function parseTimeToSeconds(hhmm) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(hhmm || ""))) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 3600 + m * 60;
}

function formatSecondsToHhMm(totalSec) {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return "";
  const clamped = Math.min(86340, Math.max(0, Math.floor(totalSec)));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function formatHoursDecimal(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0";
  const hours = seconds / 3600;
  const fixed = hours.toFixed(2).replace(/\.?0+$/, "");
  return fixed.replace(".", ",");
}

function computeRowDuration(row) {
  const startSec = parseTimeToSeconds(row.startTime);
  const endSec = parseTimeToSeconds(row.endTime);
  if (startSec !== null && endSec !== null) {
    if (endSec < startSec) {
      return { valid: false, seconds: 0, text: "" };
    }
    const diff = endSec - startSec;
    return { valid: true, seconds: diff, text: formatSecondsToHhMm(diff) };
  }
  const manualSec = parseTimeToSeconds(row.durationText);
  if (manualSec !== null) {
    return { valid: true, seconds: manualSec, text: row.durationText };
  }
  if (startSec !== null) {
    const rest = 86400 - startSec;
    return { valid: true, seconds: rest, text: formatSecondsToHhMm(rest) };
  }
  return { valid: true, seconds: 0, text: "" };
}

function computeDocDeviationSummary(reportDate, rows) {
  const day = weekdayInfoForDate(reportDate);
  if (!rows.length) {
    return { hoursText: "0", isDeviation: true, normHours: day.normHours, weekdayName: day.weekdayName };
  }
  let minSec = Infinity;
  let maxSec = 0;
  for (const row of rows) {
    const calc = computeRowDuration(row);
    const sec = calc.valid ? calc.seconds : 0;
    if (sec < minSec) minSec = sec;
    if (sec > maxSec) maxSec = sec;
  }
  if (!Number.isFinite(minSec)) minSec = 0;
  const hoursText = minSec === maxSec
    ? formatHoursDecimal(minSec)
    : `${formatHoursDecimal(minSec)}–${formatHoursDecimal(maxSec)}`;
  const isDeviation = minSec !== day.normSeconds || maxSec !== day.normSeconds;
  return { hoursText, isDeviation, normHours: day.normHours, weekdayName: day.weekdayName };
}

function loadColumnPreferences() {
  try {
    const raw = window.localStorage.getItem(COLS_STORAGE_KEY);
    if (!raw) return { order: DEFAULT_COLUMNS.map((c) => c.key), hidden: new Set() };
    const parsed = JSON.parse(raw);
    const valid = new Set(DEFAULT_COLUMNS.map((c) => c.key));
    const order = Array.isArray(parsed?.order) ? parsed.order.filter((k) => valid.has(k)) : [];
    for (const col of DEFAULT_COLUMNS) {
      if (!order.includes(col.key)) order.push(col.key);
    }
    const hidden = new Set(
      Array.isArray(parsed?.hidden)
        ? parsed.hidden.filter((k) => valid.has(k) && k !== "posted" && k !== "reportDate")
        : [],
    );
    return { order, hidden };
  } catch {
    return { order: DEFAULT_COLUMNS.map((c) => c.key), hidden: new Set() };
  }
}

function saveColumnPreferences(order, hiddenSet) {
  try {
    window.localStorage.setItem(COLS_STORAGE_KEY, JSON.stringify({ order, hidden: [...hiddenSet] }));
  } catch {
    // Ignore storage errors.
  }
}

function toDatetimeLocalValue(iso) {
  if (!iso || typeof iso !== "string") return "";
  if (iso.length >= 16) return iso.slice(0, 16);
  if (iso.length === 10) return `${iso}T00:00`;
  return "";
}

function nowDatetimeLocalValue() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function bootstrapDailyReports(section, { onSwitchCompanySection } = {}) {
  if (!section) return { setActive() {} };

  let active = false;
  let initialized = false;
  let lookupsLoaded = false;
  let lookupsPromise = null;
  let listController = null;
  let docController = null;
  let searchDebounce = null;
  let lastLoadAt = 0;

  let mode = "list"; // "list" | "document"

  const listState = {
    periodMode: "all", // all | today | month | prevMonth | quarter | custom
    from: "",
    to: "",
    reportDate: "",
    employeeId: "",
    authorId: "",
    workShiftId: "",
    search: "",
    sortBy: "reportDate",
    sortDir: "desc",
    offset: 0,
    totalCount: 0,
    hasMore: false,
    inTailMode: false,
    loading: false,
    loadingMore: false,
    items: [],
    selectedIds: new Set(),
    activeId: "",
  };

  let colPrefs = loadColumnPreferences();

  let lookups = {
    defaultWorkShiftId: "",
    workShifts: [],
    employees: [],
    authors: [],
  };

  // Current opened/new document state
  let docState = null;
  let docDirty = false;
  let docLockHandle = null;
  let docLockOthers = [];
  let docLockBannerHost = null;
  let selectedDocRowIdx = -1;
  let selectedDocRowIds = new Set();
  let activeRowCombos = [];
  let activeDocShiftSelect = null;
  let activeDocCleanup = [];
  let activeCellEditor = null;
  let docRowUidSeq = 1;
  const ensureRowUid = (r) => {
    if (!r._uid) r._uid = `dr-r-${docRowUidSeq++}`;
    return r._uid;
  };

  // DOM references
  let shellEl;
  let listViewEl;
  let docViewEl;
  let listFeedbackEl;
  let listToolbarCreateBtn;
  let listSearchCtrl;
  let listTableWrap;
  let listGrid;
  let listMobileCardsEl;
  let listFooterCountEl;
  let listTopSentinel;
  let listBottomSentinel;
  let listCtxMenu;
  let railCtrl;
  let periodSelectCtrl;
  let periodCustomWrap;
  let periodFromInput;
  let periodToInput;
  let empFilterCombo;
  let reportDateFilterInput;
  let authorFilterSelect;
  let shiftFilterSelect;
  let railResetBtn;
  let mobileFiltersHost;
  let mobileDisclosureCtrl;
  let mobileTabsNav;
  let bottomObserver;
  let topObserver;

  function activeFilterCount() {
    let n = 0;
    if (listState.periodMode !== "all") n += 1;
    if (listState.employeeId) n += 1;
    if (listState.reportDate) n += 1;
    if (listState.authorId) n += 1;
    if (listState.workShiftId) n += 1;
    return n;
  }

  function syncFilterBadges() {
    const count = activeFilterCount();
    railCtrl?.setActiveCount?.(count);
    mobileDisclosureCtrl?.setLabel?.("Фильтры", count > 0 ? count : null);
    if (railResetBtn) railResetBtn.hidden = count === 0;
  }

  function setListFeedback(message = "", tone = "error", retryFn = null) {
    if (!listFeedbackEl) return;
    listFeedbackEl.replaceChildren();
    if (!message) {
      listFeedbackEl.hidden = true;
      return;
    }
    listFeedbackEl.hidden = false;
    listFeedbackEl.dataset.tone = tone;
    listFeedbackEl.append(el("span", "", message));
    if (typeof retryFn === "function") {
      const btn = el("button", "dg-btn dg-btn--sm", "Повторить");
      btn.type = "button";
      btn.addEventListener("click", () => retryFn());
      listFeedbackEl.append(btn);
    }
  }

  function syncCompanyMobileTabs() {
    if (!mobileTabsNav) return;
    const user = window.aggregatorAuthState?.user;
    const canPersonnel = Boolean(user?.isAdmin || user?.permissions?.includes("personnel"));
    const canDaily = getDailyReportsAccess(user).canView;
    const canEmployees = Boolean(canPersonnel || user?.employeesSettings?.canView === true);
    for (const btn of mobileTabsNav.querySelectorAll("[data-company-tab]")) {
      const target = btn.dataset.companyTab;
      if (target === "daily-reports") {
        btn.hidden = !canDaily;
      } else if (target === "employees") {
        btn.hidden = !canEmployees;
      } else {
        btn.hidden = !canPersonnel;
      }
      btn.setAttribute("aria-selected", String(target === "daily-reports"));
    }
  }

  async function ensureLookups({ force = false } = {}) {
    if (!force && lookupsLoaded) return lookups;
    if (!force && lookupsPromise) return lookupsPromise;
    lookupsPromise = (async () => {
      try {
        const res = await fetch(LOOKUPS_ENDPOINT, { cache: "no-store" });
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload || payload.view !== "dailyReportsLookups") {
          throw new Error(payload?.message || "Не удалось загрузить справочники ежедневных отчётов.");
        }
        let employees = Array.isArray(payload.employees) ? payload.employees : [];
        if (!employees.length) {
          const fallback = await loadAllowedEmployees().catch(() => []);
          if (Array.isArray(fallback) && fallback.length) {
            employees = fallback.map((e) => ({ id: e.id, name: e.name, groupName: "" }));
          }
        }
        lookups = {
          defaultWorkShiftId: payload.defaultWorkShiftId || payload.workShifts?.[0]?.id || "",
          workShifts: Array.isArray(payload.workShifts) ? payload.workShifts : [],
          employees,
          authors: Array.isArray(payload.authors) ? payload.authors : [],
        };
        lookupsLoaded = true;
        refreshFilterDropdownOptions();
        return lookups;
      } finally {
        lookupsPromise = null;
      }
    })();
    return lookupsPromise;
  }

  function refreshFilterDropdownOptions() {
    if (empFilterCombo) {
      empFilterCombo.setOptions(
        lookups.employees.map((e) => ({
          id: e.id,
          name: e.name,
          meta: e.groupName || "",
        })),
      );
    }
    if (authorFilterSelect) {
      authorFilterSelect.setOptions([
        { value: "", label: "Все авторы" },
        ...lookups.authors.map((a) => ({ value: a.id, label: a.name })),
      ], listState.authorId);
    }
    if (shiftFilterSelect) {
      shiftFilterSelect.setOptions([
        { value: "", label: "Все смены" },
        ...lookups.workShifts.map((s) => ({
          value: s.id,
          label: s.warehouseName ? `${s.name} (${s.warehouseName})` : s.name,
        })),
      ], listState.workShiftId);
    }
    syncMobileFilterSelects();
  }

  function syncMobileFilterSelects() {
    if (!mobileFiltersHost) return;
    const empSel = mobileFiltersHost.querySelector("[data-dr-mfilter='employee']");
    const authSel = mobileFiltersHost.querySelector("[data-dr-mfilter='author']");
    const shiftSel = mobileFiltersHost.querySelector("[data-dr-mfilter='shift']");
    if (empSel) {
      empSel.replaceChildren(
        new Option("Все сотрудники", ""),
        ...lookups.employees.map((e) => new Option(e.name, e.id)),
      );
      empSel.value = listState.employeeId;
    }
    if (authSel) {
      authSel.replaceChildren(
        new Option("Все авторы", ""),
        ...lookups.authors.map((a) => new Option(a.name, a.id)),
      );
      authSel.value = listState.authorId;
    }
    if (shiftSel) {
      shiftSel.replaceChildren(
        new Option("Все смены", ""),
        ...lookups.workShifts.map((s) => new Option(s.name, s.id)),
      );
      shiftSel.value = listState.workShiftId;
    }
  }

  function buildListQuery({ offset = 0, tail = false } = {}) {
    const params = new URLSearchParams();
    if (listState.from) params.set("from", listState.from);
    if (listState.to) params.set("to", listState.to);
    if (listState.reportDate) params.set("reportDate", listState.reportDate);
    if (listState.employeeId) params.set("employeeId", listState.employeeId);
    if (listState.authorId) params.set("authorId", listState.authorId);
    if (listState.workShiftId) params.set("workShiftId", listState.workShiftId);
    if (listState.search.trim()) params.set("search", listState.search.trim());
    params.set("sortBy", listState.sortBy);
    params.set("sortDir", listState.sortDir);
    params.set("offset", String(Math.max(0, offset)));
    params.set("limit", String(PAGE_LIMIT));
    if (tail) params.set("tail", "1");
    return `${LIST_ENDPOINT}?${params.toString()}`;
  }

  async function loadList({ append = false, prepend = false, tail = false, preserveSelection = true } = {}) {
    if (append && (!listState.hasMore || listState.loadingMore || listState.loading)) return;
    if (prepend && (listState.offset <= 0 || listState.loadingMore || listState.loading)) return;

    if (!append && !prepend) {
      listController?.abort();
      listState.loading = true;
      listState.loadingMore = false;
      listState.inTailMode = tail;
      if (!tail) listState.offset = 0;
      setListFeedback("");
    } else {
      listState.loadingMore = true;
    }

    const controller = new AbortController();
    listController = controller;
    lastLoadAt = Date.now();

    let requestOffset = 0;
    if (append) {
      requestOffset = listState.offset + listState.items.length;
    } else if (prepend) {
      requestOffset = Math.max(0, listState.offset - PAGE_LIMIT);
    }

    const prevScrollHeight = listTableWrap?.scrollHeight || 0;
    const prevScrollTop = listTableWrap?.scrollTop || 0;

    try {
      const res = await fetch(buildListQuery({ offset: requestOffset, tail }), {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (listController !== controller) return;
      if (!res.ok || !payload || payload.view !== "dailyReportsList" || !Array.isArray(payload.items)) {
        throw new Error(payload?.message || "Не удалось загрузить список ежедневных отчётов из 1С.");
      }

      if (append) {
        const seen = new Set(listState.items.map((x) => x.id));
        const nextItems = payload.items.filter((x) => !seen.has(x.id));
        listState.items = [...listState.items, ...nextItems];
        listState.hasMore = Boolean(payload.hasMore);
        listState.totalCount = payload.totalCount;
      } else if (prepend) {
        const seen = new Set(listState.items.map((x) => x.id));
        const prevItems = payload.items.filter((x) => !seen.has(x.id));
        listState.items = [...prevItems, ...listState.items];
        listState.offset = payload.offset;
        listState.totalCount = payload.totalCount;
      } else {
        listState.items = payload.items;
        listState.offset = payload.offset;
        listState.totalCount = payload.totalCount;
        listState.hasMore = Boolean(payload.hasMore);
        listState.inTailMode = tail;
        if (!preserveSelection) {
          listState.selectedIds.clear();
          listState.activeId = "";
        } else {
          const validIds = new Set(listState.items.map((x) => x.id));
          for (const id of [...listState.selectedIds]) {
            if (!validIds.has(id)) listState.selectedIds.delete(id);
          }
          if (!validIds.has(listState.activeId)) {
            listState.activeId = "";
          }
        }
        if (!listState.activeId && listState.items.length) {
          const pick = tail ? listState.items[listState.items.length - 1] : listState.items[0];
          listState.activeId = pick.id;
          listState.selectedIds = new Set([pick.id]);
        }
      }

      listState.loading = false;
      listState.loadingMore = false;
      renderListRows();

      if (prepend && listTableWrap) {
        const delta = listTableWrap.scrollHeight - prevScrollHeight;
        listTableWrap.scrollTop = prevScrollTop + delta;
      } else if (tail && listTableWrap) {
        listTableWrap.scrollTop = listTableWrap.scrollHeight;
      } else if (!append && !prepend && listTableWrap) {
        listTableWrap.scrollTop = 0;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      listState.loading = false;
      listState.loadingMore = false;
      if (!append && !prepend) {
        listState.items = [];
        listState.totalCount = 0;
        listState.hasMore = false;
        renderListRows();
      }
      setListFeedback(
        error instanceof Error ? error.message : "Не удалось загрузить ежедневные отчёты.",
        "error",
        () => loadList({ tail }),
      );
    }
  }

  function getVisibleColumns() {
    const byKey = new Map(DEFAULT_COLUMNS.map((c) => [c.key, c]));
    return colPrefs.order
      .filter((k) => byKey.has(k) && !colPrefs.hidden.has(k))
      .map((k) => byKey.get(k));
  }

  function rebuildListGrid() {
    if (!listTableWrap) return;
    const cols = getVisibleColumns();
    listGrid = createDataGridTable("daily-reports-list", cols, "dr-list-table", {
      sortKey: listState.sortBy,
      sortDirection: listState.sortDir,
      onSort: (sortKey) => {
        if (listState.sortBy === sortKey) {
          listState.sortDir = listState.sortDir === "desc" ? "asc" : "desc";
        } else {
          listState.sortBy = sortKey;
          listState.sortDir = sortKey === "reportDate" ? "desc" : "asc";
        }
        rebuildListGrid();
        void loadList({ preserveSelection: false });
      },
    });
    attachPcRowSelectionGuard(listGrid.tableEl);

    listGrid.tbody.addEventListener("click", (event) => {
      const tr = event.target.closest("tr[data-doc-id]");
      if (!tr) return;
      const docId = tr.dataset.docId;
      const orderedKeys = listState.items.map((x) => x.id);
      const res = applyPcRowSelectionClick(event, {
        key: docId,
        orderedKeys,
        selectedSet: listState.selectedIds,
        anchorKey: listState.activeId || null,
      });
      if (res.textSelected) return;
      listState.activeId = res.anchorKey || docId;
      syncSelectedRowClasses();
    });

    listGrid.tbody.addEventListener("dblclick", (event) => {
      const tr = event.target.closest("tr[data-doc-id]");
      if (!tr) return;
      void openExistingDocument(tr.dataset.docId);
    });

    listGrid.tbody.addEventListener("contextmenu", (event) => {
      const tr = event.target.closest("tr[data-doc-id]");
      if (!tr) return;
      event.preventDefault();
      const docId = tr.dataset.docId;
      if (!listState.selectedIds.has(docId)) {
        listState.selectedIds = new Set([docId]);
        listState.activeId = docId;
        syncSelectedRowClasses();
      }
      openListContextMenu(event);
    });

    listTableWrap.replaceChildren(listTopSentinel, listGrid.tableEl, listBottomSentinel);
    renderListRows();
  }

  function syncSelectedRowClasses() {
    if (!listGrid?.tbody) return;
    for (const tr of listGrid.tbody.querySelectorAll("tr[data-doc-id]")) {
      const selected = listState.selectedIds.has(tr.dataset.docId);
      tr.classList.toggle("is-selected", selected);
    }
  }

  function getSelectedItems() {
    if (!listState.selectedIds.size) {
      const activeItem = listState.items.find((x) => x.id === listState.activeId);
      return activeItem ? [activeItem] : [];
    }
    return listState.items.filter((x) => listState.selectedIds.has(x.id));
  }

  function buildContextActionItems(selectedItems) {
    const access = getDailyReportsAccess();
    const items = [];
    const single = selectedItems.length === 1 ? selectedItems[0] : null;
    if (single) {
      items.push({
        label: access.canCreateEdit ? "Открыть / Изменить" : "Открыть",
        icon: ICONS.pencil,
        onClick: () => void openExistingDocument(single.id),
      });
    }
    const canPostTargets = access.canCreateEdit
      ? selectedItems.filter((x) => !x.posted && !x.deletionMark)
      : [];
    const canUnpostTargets = access.canUnpost
      ? selectedItems.filter((x) => x.posted)
      : [];
    const canDelTargets = access.canDeletionMark ? selectedItems : [];

    if (canPostTargets.length || canUnpostTargets.length || canDelTargets.length) {
      if (items.length) items.push({ divider: true });
    }
    if (canPostTargets.length) {
      items.push({
        label: canPostTargets.length > 1 ? `Провести (${canPostTargets.length})` : "Провести",
        icon: ICONS.check,
        onClick: () => void runBatchAction(canPostTargets, "post"),
      });
    }
    if (canUnpostTargets.length) {
      items.push({
        label: canUnpostTargets.length > 1 ? `Отменить проведение (${canUnpostTargets.length})` : "Отменить проведение",
        icon: ICONS.close,
        onClick: () => void runBatchAction(canUnpostTargets, "unpost"),
      });
    }
    if (canDelTargets.length) {
      const allMarked = canDelTargets.every((x) => x.deletionMark);
      items.push({
        label: allMarked
          ? (canDelTargets.length > 1 ? `Снять пометку на удаление (${canDelTargets.length})` : "Снять пометку на удаление")
          : (canDelTargets.length > 1 ? `Пометить на удаление (${canDelTargets.length})` : "Пометить на удаление"),
        shortcut: "Del",
        icon: ICONS.trash,
        danger: !allMarked,
        onClick: () => void runBatchAction(canDelTargets, "toggleDeletionMark"),
      });
    }
    return items;
  }

  function openListContextMenu(event) {
    const selected = getSelectedItems();
    const items = buildContextActionItems(selected);
    if (!items.length) return;
    listCtxMenu.open(event, items);
  }

  async function runBatchAction(targets, command) {
    if (!targets.length) return;
    const isDeleteToggle = command === "toggleDeletionMark";
    const allMarked = targets.every((x) => x.deletionMark);
    const labelFor = (item) => (item.reportDate ? `за ${formatShortDate(item.reportDate)}` : `№ ${item.number || "—"}`);

    let title = "Подтверждение";
    let text = "";
    let confirmLabel = "Выполнить";
    let danger = false;

    if (command === "post") {
      title = targets.length > 1 ? "Провести ежедневные отчёты?" : "Провести ежедневный отчёт?";
      text = targets.length > 1
        ? `Будут проведены выбранные ежедневные отчёты (${targets.length} шт.).`
        : `Провести ежедневный отчёт ${labelFor(targets[0])}?`;
      confirmLabel = "Провести";
    } else if (command === "unpost") {
      title = targets.length > 1 ? "Отменить проведение отчётов?" : "Отменить проведение?";
      text = targets.length > 1
        ? `Будет отменено проведение у выбранных ежедневных отчётов (${targets.length} шт.).`
        : `Отменить проведение ежедневного отчёта ${labelFor(targets[0])}?`;
      confirmLabel = "Отменить проведение";
      danger = true;
    } else if (isDeleteToggle) {
      title = allMarked ? "Снять пометку на удаление?" : "Пометить на удаление?";
      text = targets.length > 1
        ? (allMarked
          ? `Снять пометку на удаление с выбранных отчётов (${targets.length} шт.)?`
          : `Пометить на удаление выбранные отчёты (${targets.length} шт.)? Проведённые документы будут распроведены.`)
        : (allMarked
          ? `Снять пометку на удаление с ежедневного отчёта ${labelFor(targets[0])}?`
          : `Пометить на удаление ежедневный отчёт ${labelFor(targets[0])}? Если он проведён, проведение будет отменено.`);
      confirmLabel = allMarked ? "Снять пометку" : "Пометить на удаление";
      danger = !allMarked;
    }

    const confirmed = await dgConfirmDialog({ title, text, confirmLabel, cancelLabel: "Отмена", danger });
    if (!confirmed) return;

    const overlayTitle = command === "post"
      ? "Проведение ежедневных отчётов"
      : command === "unpost"
        ? "Отмена проведения"
        : allMarked
          ? "Снятие пометки на удаление"
          : "Пометка на удаление";

    const overlay = showDocPostingOverlay(shellEl, {
      title: overlayTitle,
      subtitle: targets.length > 1 ? `Документов: ${targets.length}` : labelFor(targets[0]),
    });

    const errors = [];
    try {
      for (const target of targets) {
        try {
          const res = await fetch(ACTION_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ docId: target.id, command }),
          });
          const payload = await res.json().catch(() => null);
          if (!res.ok || !payload || payload.view !== "dailyReportAction") {
            throw new Error(payload?.message || "Ошибка выполнения действия в 1С.");
          }
          const localItem = listState.items.find((x) => x.id === payload.id);
          if (localItem) {
            localItem.posted = payload.posted;
            localItem.deletionMark = payload.deletionMark;
          }
          if (docState && docState.id === payload.id) {
            docState.posted = payload.posted;
            docState.deletionMark = payload.deletionMark;
          }
        } catch (err) {
          errors.push(`${labelFor(target)}: ${err instanceof Error ? err.message : "ошибка"}`);
        }
      }
    } finally {
      overlay.close();
    }

    if (mode === "document" && docState) {
      renderDocumentView();
    } else {
      renderListRows();
    }

    if (errors.length) {
      setListFeedback(errors.join(" • "), "error");
    } else {
      setListFeedback("");
    }
  }

  function renderListRows() {
    if (!listGrid?.tbody) return;
    const cols = getVisibleColumns();
    const frag = document.createDocumentFragment();

    for (const item of listState.items) {
      const tr = document.createElement("tr");
      tr.className = "dg-row";
      tr.dataset.docId = item.id;
      if (!item.posted && !item.deletionMark) tr.classList.add("is-draft");
      if (item.isDeviation) tr.classList.add("dr-row--deviation");
      if (item.deletionMark) tr.classList.add("dr-row--deleted", "is-deleted");
      if (listState.selectedIds.has(item.id)) tr.classList.add("is-selected");

      const normHours = Math.round((item.normSeconds || 36000) / 3600);
      const deviationHint = item.isDeviation
        ? `Отклонение от нормы (${item.hoursText} ч при норме ${normHours} ч)`
        : `Норма выполнена (${normHours} ч)`;

      for (const col of cols) {
        const td = document.createElement("td");
        if (col.key === "posted") {
          td.className = "dg-col-icon";
          td.append(postedStatusIcon(item.posted, item.deletionMark));
        } else if (col.key === "reportDate") {
          td.className = "dr-col-date";
          const dateText = item.reportDate ? formatShortDate(item.reportDate) : "—";
          td.textContent = dateText;
          td.title = item.number ? `№ ${item.number} · ${item.workShiftName || "Рабочая смена"}` : dateText;
        } else if (col.key === "weekdayName") {
          td.textContent = item.weekdayName || "—";
        } else if (col.key === "hoursText") {
          td.className = `dr-col-hours${item.isDeviation ? " dr-col-hours--deviation" : ""}`;
          td.textContent = item.hoursText || "0";
          td.title = deviationHint;
        } else if (col.key === "employeesText") {
          td.className = "dr-col-employees";
          if (item.employeesText) {
            td.textContent = item.employeesText;
            td.title = item.employeesText;
          } else {
            td.append(el("span", "dr-employees-empty", "<Сотрудники не заполнены>"));
          }
        }
        tr.append(td);
      }
      frag.append(tr);
    }

    listGrid.tbody.replaceChildren(frag);
    syncTableEmptyState(listTableWrap, {
      visible: !listState.loading && listState.items.length === 0,
      title: listState.search || activeFilterCount() > 0
        ? "Ежедневные отчёты не найдены"
        : "Ежедневных отчётов пока нет",
      hint: listState.search || activeFilterCount() > 0
        ? "Попробуйте изменить период, фильтры или строку поиска."
        : "Нажмите «Создать», чтобы добавить ежедневный отчёт.",
    });

    if (listFooterCountEl) {
      listFooterCountEl.textContent = listState.loading
        ? "Загрузка..."
        : `Всего: ${listState.totalCount}`;
    }

    renderMobileListCards();
  }

  function renderMobileListCards() {
    if (!listMobileCardsEl) return;
    const access = getDailyReportsAccess();
    const frag = document.createDocumentFragment();

    if (listState.loading && !listState.items.length) {
      frag.append(el("p", "panel__meta", "Загрузка ежедневных отчётов…"));
      listMobileCardsEl.replaceChildren(frag);
      return;
    }

    if (!listState.items.length) {
      frag.append(el("p", "panel__meta", "Ежедневных отчётов не найдено."));
      listMobileCardsEl.replaceChildren(frag);
      return;
    }

    for (const item of listState.items) {
      const card = el(
        "article",
        `dr-mcard${item.isDeviation ? " dr-mcard--deviation" : ""}${item.deletionMark ? " dr-mcard--deleted" : ""}`,
      );
      card.dataset.docId = item.id;

      const head = el("div", "dr-mcard__head");
      const dateBox = el("div", "dr-mcard__date");
      dateBox.append(
        postedStatusIcon(item.posted, item.deletionMark),
        el("span", "", item.reportDate ? formatShortDate(item.reportDate) : "—"),
        el("span", "dr-mcard__weekday", item.weekdayName || ""),
      );
      const hoursBadge = el("span", "dr-mcard__hours", `${item.hoursText || "0"} ч`);
      head.append(dateBox, hoursBadge);

      const empEl = el("div", "dr-mcard__employees");
      if (item.employeesText) {
        empEl.textContent = item.employeesText;
      } else {
        empEl.append(el("span", "dr-employees-empty", "<Сотрудники не заполнены>"));
      }

      const actions = el("div", "dr-mcard__actions");
      actions.append(createTouchButton({
        label: access.canCreateEdit ? "Открыть" : "Просмотр",
        variant: "secondary",
        onClick: () => void openExistingDocument(item.id),
      }));
      if (item.posted && access.canUnpost) {
        actions.append(createTouchButton({
          label: "Отменить проведение",
          variant: "ghost",
          onClick: () => void runBatchAction([item], "unpost"),
        }));
      } else if (!item.posted && !item.deletionMark && access.canCreateEdit) {
        actions.append(createTouchButton({
          label: "Провести",
          variant: "primary",
          onClick: () => void runBatchAction([item], "post"),
        }));
      }
      if (access.canDeletionMark) {
        actions.append(createTouchButton({
          label: item.deletionMark ? "Снять пометку" : "Удалить",
          variant: item.deletionMark ? "secondary" : "danger",
          onClick: () => void runBatchAction([item], "toggleDeletionMark"),
        }));
      }

      card.append(head, empEl, actions);
      frag.append(card);
    }

    listMobileCardsEl.replaceChildren(frag);
  }

  function selectListRowByIndex(index, { scroll = true } = {}) {
    if (!listState.items.length) return;
    const clamped = Math.max(0, Math.min(listState.items.length - 1, index));
    const item = listState.items[clamped];
    listState.activeId = item.id;
    listState.selectedIds = new Set([item.id]);
    syncSelectedRowClasses();
    if (scroll && listGrid?.tbody) {
      const tr = listGrid.tbody.querySelector(`tr[data-doc-id="${CSS.escape(item.id)}"]`);
      tr?.scrollIntoView({ block: "nearest" });
    }
  }

  function moveListSelection(delta) {
    if (!listState.items.length) return;
    const idx = listState.items.findIndex((x) => x.id === listState.activeId);
    const next = idx < 0 ? 0 : idx + delta;
    selectListRowByIndex(next, { scroll: true });
  }

  // ─── Document Lifecycle & Presence Lock ──────────────────────────────────

  function destroyDocControls() {
    if (activeCellEditor) {
      activeCellEditor.finish?.(false);
      activeCellEditor = null;
    }
    for (const cb of activeRowCombos) {
      cb?.destroy?.();
    }
    activeRowCombos = [];
    activeDocShiftSelect?.destroy?.();
    activeDocShiftSelect = null;
    for (const fn of activeDocCleanup) {
      try { fn(); } catch { /* ignore */ }
    }
    activeDocCleanup = [];
  }

  function releaseDocLock() {
    docLockHandle?.release?.();
    docLockHandle = null;
    docLockOthers = [];
    if (docLockBannerHost) {
      docLockBannerHost.replaceChildren();
      docLockBannerHost.hidden = true;
    }
    if (docViewEl) applyDocumentLockState(docViewEl, false);
  }

  function renderDocLockBanner() {
    if (!docLockBannerHost || !docViewEl) return;
    const hasOthers = Array.isArray(docLockOthers) && docLockOthers.length > 0;
    applyDocumentLockState(docViewEl, hasOthers);
    if (!hasOthers) {
      docLockBannerHost.replaceChildren();
      docLockBannerHost.hidden = true;
      return;
    }
    const label = docState?.reportDate
      ? `Ежедневный отчёт за ${formatShortDate(docState.reportDate)}`
      : "Ежедневный отчёт";
    docLockBannerHost.replaceChildren(createDocumentLockBanner({
      others: docLockOthers,
      documentLabel: label,
      onRetry: () => docLockHandle?.refresh?.(),
    }));
    docLockBannerHost.hidden = false;
  }

  function attachDocLockIfExisting() {
    releaseDocLock();
    if (!docState?.id) return;
    docLockHandle = acquireDocumentLock({
      documentType: "dailyReport",
      documentId: docState.id,
      getEditing: () => docDirty,
      onOthersChanged: (others) => {
        docLockOthers = Array.isArray(others) ? others : [];
        renderDocLockBanner();
      },
    });
  }

  async function openNewDocument() {
    const access = getDailyReportsAccess();
    if (!access.canCreateEdit) return;
    await ensureLookups().catch(() => null);
    const defaultShift = lookups.workShifts.find((s) => s.id === lookups.defaultWorkShiftId) || lookups.workShifts[0] || null;

    // Per user A3: auto-fill ONLY "Основная смена" (in Доп. реквизиты), leave reportDate and row times empty!
    docState = {
      id: "",
      number: "",
      date: nowDatetimeLocalValue(),
      reportDate: "",
      posted: false,
      deletionMark: false,
      workShiftId: defaultShift?.id || "",
      workShiftName: defaultShift?.name || "",
      warehouseName: defaultShift?.warehouseName || "",
      authorName: window.aggregatorAuthState?.user?.oneCUser?.name || window.aggregatorAuthState?.user?.fio || "",
      rows: [],
    };
    docDirty = false;
    selectedDocRowIdx = -1;
    selectedDocRowIds = new Set();
    mode = "document";
    releaseDocLock();
    switchViewMode();
    renderDocumentView();
  }

  async function openExistingDocument(docId) {
    if (!docId) return;
    docController?.abort();
    const controller = new AbortController();
    docController = controller;

    const overlay = showDocLoadingOverlay(shellEl, {
      title: "Открытие ежедневного отчёта",
      subtitle: "Загрузка данных из 1С…",
    });
    try {
      await ensureLookups().catch(() => null);
      const res = await fetch(`${DOC_ENDPOINT_PREFIX}${encodeURIComponent(docId)}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (docController !== controller) return;
      if (!res.ok || !payload || payload.view !== "dailyReportGet" || !payload.document) {
        throw new Error(payload?.message || "Не удалось открыть ежедневный отчёт.");
      }
      const d = payload.document;
      docState = {
        id: d.id,
        number: d.number || "",
        date: toDatetimeLocalValue(d.date),
        reportDate: d.reportDate || "",
        posted: Boolean(d.posted),
        deletionMark: Boolean(d.deletionMark),
        workShiftId: d.workShiftId || lookups.defaultWorkShiftId || "",
        workShiftName: d.workShiftName || "",
        warehouseName: d.warehouseName || "",
        authorName: d.authorName || "",
        rows: (d.rows || []).map((r) => ({
          employeeId: r.employeeId || "",
          employeeName: r.employeeName || "",
          startTime: r.startTime || "",
          endTime: r.endTime || "",
          durationText: r.durationText || "",
        })),
      };
      docDirty = false;
      selectedDocRowIdx = -1;
      selectedDocRowIds = new Set();
      mode = "document";
      switchViewMode();
      renderDocumentView();
      attachDocLockIfExisting();
    } catch (error) {
      if (controller.signal.aborted) return;
      setListFeedback(error instanceof Error ? error.message : "Не удалось открыть ежедневный отчёт.", "error");
    } finally {
      overlay.close();
    }
  }

  async function closeDocumentView({ force = false } = {}) {
    if (!force && docDirty) {
      const ok = await dgConfirmDialog({
        title: "Закрыть без сохранения?",
        text: "В ежедневном отчёте есть несохранённые изменения. Закрыть форму и отменить их?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Остаться",
        danger: true,
      });
      if (!ok) return false;
    }
    releaseDocLock();
    destroyDocControls();
    docState = null;
    docDirty = false;
    mode = "list";
    switchViewMode();
    renderListRows();
    return true;
  }

  function switchViewMode() {
    if (listViewEl) listViewEl.hidden = mode !== "list";
    if (docViewEl) docViewEl.hidden = mode !== "document";
  }

  async function saveDocument({ post = false, closeAfter = false } = {}) {
    if (!docState) return;
    if (activeCellEditor) {
      const cur = activeCellEditor;
      activeCellEditor = null;
      cur.finish?.(true);
    }
    const access = getDailyReportsAccess();
    if (!access.canCreateEdit) return;

    const feedbackEl = docViewEl.querySelector(".dr-doc-feedback");
    const showDocError = (msg) => {
      if (!feedbackEl) return;
      feedbackEl.hidden = !msg;
      feedbackEl.dataset.tone = "error";
      feedbackEl.textContent = msg;
    };
    showDocError("");

    if (!docState.reportDate) {
      showDocError("Выберите дату в поле «Отчет за день».");
      const dateInput = docViewEl.querySelector("[data-dr-field='reportDate']");
      dateInput?.classList.add("is-missing");
      dateInput?.focus();
      return;
    }

    for (let i = 0; i < docState.rows.length; i += 1) {
      const r = docState.rows[i];
      if (!r.employeeId) {
        showDocError(`В строке ${i + 1} выберите сотрудника.`);
        return;
      }
      if (post && !r.startTime) {
        showDocError(`В строке ${i + 1} укажите время начала работы для проведения документа.`);
        return;
      }
      const calc = computeRowDuration(r);
      if (!calc.valid) {
        showDocError(`В строке ${i + 1} время окончания работы не может быть меньше времени начала.`);
        return;
      }
    }

    const overlay = showDocPostingOverlay(docViewEl, {
      title: post ? "Проведение ежедневного отчёта" : "Запись ежедневного отчёта",
      subtitle: `Отчёт за ${formatShortDate(docState.reportDate)}`,
    });

    try {
      const body = {
        ...(docState.id ? { id: docState.id } : {}),
        reportDate: docState.reportDate,
        ...(docState.date ? { date: docState.date } : {}),
        ...(docState.number.trim() ? { number: docState.number.trim() } : {}),
        ...(docState.workShiftId ? { workShiftId: docState.workShiftId } : {}),
        post,
        rows: docState.rows.map((r) => {
          const calc = computeRowDuration(r);
          return {
            employeeId: r.employeeId,
            startTime: r.startTime || "",
            endTime: r.endTime || "",
            ...(calc.text ? { durationText: calc.text } : {}),
          };
        }),
      };

      const res = await fetch(SAVE_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload || payload.view !== "dailyReportSave") {
        throw new Error(payload?.message || "Не удалось сохранить ежедневный отчёт в 1С.");
      }

      const savedDoc = payload.document;
      const savedItem = payload.listItem;
      const wasNew = !docState.id;

      // Update local list immediately (0 extra 1C queries!)
      if (savedItem) {
        const idx = listState.items.findIndex((x) => x.id === savedItem.id);
        if (idx >= 0) {
          listState.items[idx] = savedItem;
        } else {
          listState.items.unshift(savedItem);
          listState.totalCount += 1;
        }
        listState.activeId = savedItem.id;
        listState.selectedIds = new Set([savedItem.id]);
      }

      if (closeAfter) {
        docDirty = false;
        await closeDocumentView({ force: true });
        return;
      }

      docState = {
        id: savedDoc.id,
        number: savedDoc.number || "",
        date: toDatetimeLocalValue(savedDoc.date),
        reportDate: savedDoc.reportDate || "",
        posted: Boolean(savedDoc.posted),
        deletionMark: Boolean(savedDoc.deletionMark),
        workShiftId: savedDoc.workShiftId || "",
        workShiftName: savedDoc.workShiftName || "",
        warehouseName: savedDoc.warehouseName || "",
        authorName: savedDoc.authorName || "",
        rows: (savedDoc.rows || []).map((r) => ({
          employeeId: r.employeeId || "",
          employeeName: r.employeeName || "",
          startTime: r.startTime || "",
          endTime: r.endTime || "",
          durationText: r.durationText || "",
        })),
      };
      docDirty = false;
      renderDocumentView();
      if (wasNew) attachDocLockIfExisting();
    } catch (error) {
      showDocError(error instanceof Error ? error.message : "Не удалось сохранить ежедневный отчёт.");
    } finally {
      overlay.close();
    }
  }

  function renderDocumentView() {
    if (!docViewEl || !docState) return;
    destroyDocControls();

    const access = getDailyReportsAccess();
    const canEdit = access.canCreateEdit;
    const isNew = !docState.id;
    const summary = computeDocDeviationSummary(docState.reportDate, docState.rows);

    docViewEl.replaceChildren();

    // Presence lock banner host
    docLockBannerHost = el("div", "dg-doc-lock-host");
    docLockBannerHost.hidden = true;
    docViewEl.append(docLockBannerHost);
    renderDocLockBanner();

    // Top Command Toolbar
    const toolbar = el("div", "dg-toolbar dr-doc-toolbar");
    const left = el("div", "dg-toolbar__left");
    const backBtn = el("button", "dg-btn", "← К списку");
    backBtn.type = "button";
    backBtn.addEventListener("click", () => void closeDocumentView());

    const titleWrap = el("div", "dr-doc-title-wrap");
    const titleText = isNew
      ? "Ежедневный отчет (создание)"
      : `Ежедневный отчет${docState.number ? ` № ${docState.number}` : ""}${docState.reportDate ? ` за ${formatShortDate(docState.reportDate)}` : ""}`;
    titleWrap.append(el("h2", "dr-doc-title", titleText));

    if (!isNew) {
      const statusText = docState.deletionMark
        ? "Помечен на удаление"
        : docState.posted
          ? "Проведён"
          : "Не проведён";
      const statusClass = docState.deletionMark
        ? "dr-status-pill--deleted"
        : docState.posted
          ? "dr-status-pill--posted"
          : "dr-status-pill--draft";
      titleWrap.append(el("span", `dr-status-pill ${statusClass}`, statusText));
    }

    const devPill = el(
      "span",
      `dr-status-pill ${summary.isDeviation ? "dr-status-pill--deviation" : "dr-status-pill--norm"}`,
      docState.reportDate
        ? (summary.isDeviation
          ? `Отклонение: ${summary.hoursText} ч (норма ${summary.normHours} ч)`
          : `Норма: ${summary.hoursText} ч`)
        : "",
    );
    devPill.dataset.drDevPill = "1";
    devPill.hidden = !docState.reportDate;
    titleWrap.append(devPill);

    left.append(backBtn, titleWrap);

    const right = el("div", "dg-toolbar__right");
    if (canEdit) {
      const postCloseBtn = el("button", "dg-btn dg-btn--primary", "Провести и закрыть");
      postCloseBtn.type = "button";
      postCloseBtn.addEventListener("click", () => void saveDocument({ post: true, closeAfter: true }));
      right.append(postCloseBtn);

      if (!docState.posted || isNew) {
        const saveBtn = el("button", "dg-btn", "Записать");
        saveBtn.type = "button";
        saveBtn.addEventListener("click", () => void saveDocument({ post: false, closeAfter: false }));
        right.append(saveBtn);
      }

      const postBtn = el("button", "dg-btn", "Провести");
      postBtn.type = "button";
      postBtn.addEventListener("click", () => void saveDocument({ post: true, closeAfter: false }));
      right.append(postBtn);
    }

    // Mandatory "Ещё ▾" button on saved 1C document forms (Refresh + Unpost + Deletion Mark); hidden on unsaved new form
    if (!isNew) {
      const moreItems = [];
      if (docState.posted && access.canUnpost) {
        moreItems.push({
          label: "Отменить проведение",
          icon: ICONS.close,
          onClick: () => void runBatchAction([docState], "unpost"),
        });
      }
      if (access.canDeletionMark) {
        moreItems.push(createMoreMenuDeletionItem({
          deletionMark: Boolean(docState.deletionMark),
          onClick: () => void runBatchAction([docState], "toggleDeletionMark"),
        }));
      }
      const moreBtn = createMoreMenuButton({
        id: "dr-doc-more-btn",
        onRefresh: async () => {
          if (docDirty) {
            const ok = await dgConfirmDialog({
              title: "Обновить документ из 1С?",
              text: "Несохранённые изменения будут потеряны.",
              confirmLabel: "Обновить",
              cancelLabel: "Отмена",
              danger: true,
            });
            if (!ok) return;
          }
          await openExistingDocument(docState.id);
        },
        items: moreItems,
      });
      right.append(moreBtn);
    }

    const closeBtn = createFormCloseButton({
      id: "dr-doc-close-btn",
      title: "Закрыть форму",
      ariaLabel: "Закрыть ежедневный отчёт",
      onClick: () => void closeDocumentView(),
    });
    right.append(closeBtn);

    toolbar.append(left, right);
    docViewEl.append(toolbar);

    const docFeedback = el("p", "dr-feedback dr-doc-feedback");
    docFeedback.hidden = true;
    docViewEl.append(docFeedback);

    // Header: ONLY "Отчет за день" visible, Number / Date / WorkShift hidden under "Доп. реквизиты"
    const header = el("div", "dr-doc-header");
    const mainRow = el("div", "dr-doc-main-row");

    const dateField = el("label", "dg-field dr-report-date-field");
    dateField.append(el("span", "dg-field__label", "Отчет за день"));
    const reportDateInput = document.createElement("input");
    reportDateInput.type = "date";
    reportDateInput.className = "dg-input";
    reportDateInput.dataset.drField = "reportDate";
    reportDateInput.value = docState.reportDate;
    reportDateInput.disabled = !canEdit;

    const weekdayChip = el("div", "dr-weekday-chip");
    const syncHeaderDayUi = () => {
      const info = weekdayInfoForDate(docState.reportDate);
      const sum = computeDocDeviationSummary(docState.reportDate, docState.rows);
      if (info.weekdayName) {
        weekdayChip.hidden = false;
        weekdayChip.replaceChildren(
          el("span", "", info.weekdayName),
          el("span", "dr-weekday-chip__norm", `· норма ${info.normHours} ч`),
        );
      } else {
        weekdayChip.hidden = true;
      }
      if (docState.reportDate) {
        devPill.hidden = false;
        devPill.className = `dr-status-pill ${sum.isDeviation ? "dr-status-pill--deviation" : "dr-status-pill--norm"}`;
        devPill.textContent = sum.isDeviation
          ? `Отклонение: ${sum.hoursText} ч (норма ${sum.normHours} ч)`
          : `Норма: ${sum.hoursText} ч`;
      } else {
        devPill.hidden = true;
      }
    };
    syncHeaderDayUi();

    let rerenderWorkRows = null;

    reportDateInput.addEventListener("change", () => {
      docState.reportDate = reportDateInput.value;
      reportDateInput.classList.remove("is-missing");
      docDirty = true;
      const defaults = defaultWorkTimesForDate(docState.reportDate);
      let filledAny = false;
      if (defaults.startTime) {
        for (const r of docState.rows) {
          if (!r.startTime && !r.endTime && !r.durationText) {
            r.startTime = defaults.startTime;
            r.endTime = defaults.endTime;
            r.durationText = defaults.durationText;
            filledAny = true;
          }
        }
      }
      if (filledAny && typeof rerenderWorkRows === "function") {
        rerenderWorkRows();
      }
      syncHeaderDayUi();
    });
    dateField.append(reportDateInput);
    mainRow.append(dateField, weekdayChip);
    header.append(mainRow);

    // Collapsible "Доп. реквизиты" (Номер, от (Дата), Рабочая смена)
    const extraDetails = document.createElement("details");
    extraDetails.className = "dg-doc-extra dr-doc-extra";
    const extraSummary = document.createElement("summary");
    const currentShift = lookups.workShifts.find((s) => s.id === docState.workShiftId);
    let currentShiftSummaryLabel = currentShift
      ? (currentShift.warehouseName ? `${currentShift.name} (${currentShift.warehouseName})` : currentShift.name)
      : (docState.workShiftName || "Рабочая смена не выбрана");
    const extraMetaSpan = el(
      "span",
      "dr-doc-extra__summary-meta",
      `${currentShiftSummaryLabel} · № ${docState.number || "<Авто>"}`,
    );
    extraSummary.append(el("span", "", "Доп. реквизиты"), extraMetaSpan);
    extraDetails.append(extraSummary);

    const extraGrid = el("div", "dr-doc-extra__grid");

    // 1. Номер
    const numField = el("label", "dg-field");
    numField.append(el("span", "dg-field__label", "Номер"));
    const numInput = document.createElement("input");
    numInput.type = "text";
    numInput.maxLength = 11;
    numInput.className = "dg-input";
    numInput.placeholder = "<Авто>";
    numInput.value = docState.number;
    numInput.disabled = !canEdit;
    numInput.addEventListener("input", () => {
      docState.number = numInput.value;
      docDirty = true;
      extraMetaSpan.textContent = `${currentShiftSummaryLabel} · № ${docState.number || "<Авто>"}`;
    });
    numField.append(numInput);

    // 2. Дата документа ("от")
    const docDateField = el("label", "dg-field");
    docDateField.append(el("span", "dg-field__label", "от"));
    const docDateInput = document.createElement("input");
    docDateInput.type = "datetime-local";
    docDateInput.className = "dg-input";
    docDateInput.value = docState.date;
    docDateInput.disabled = !canEdit;
    docDateInput.addEventListener("change", () => {
      docState.date = docDateInput.value;
      docDirty = true;
    });
    docDateField.append(docDateInput);

    // 3. Рабочая смена
    const shiftField = el("div", "dg-field");
    shiftField.append(el("span", "dg-field__label", "Рабочая смена"));
    const warehouseNote = el("span", "dr-shift-warehouse", currentShift?.warehouseName || docState.warehouseName || "");
    const shiftOptions = lookups.workShifts.map((s) => ({
      value: s.id,
      label: s.name,
    }));
    if (docState.workShiftId && !shiftOptions.some((o) => o.value === docState.workShiftId)) {
      shiftOptions.unshift({ value: docState.workShiftId, label: docState.workShiftName || "Текущая смена" });
    }
    activeDocShiftSelect = createUiKitSelect({
      ariaLabel: "Рабочая смена",
      options: shiftOptions.length ? shiftOptions : [{ value: "", label: "Нет рабочих смен" }],
      value: docState.workShiftId,
      disabled: !canEdit,
      onChange: (val) => {
        docState.workShiftId = val;
        const found = lookups.workShifts.find((s) => s.id === val);
        docState.workShiftName = found?.name || "";
        docState.warehouseName = found?.warehouseName || "";
        warehouseNote.textContent = docState.warehouseName;
        currentShiftSummaryLabel = found
          ? (found.warehouseName ? `${found.name} (${found.warehouseName})` : found.name)
          : "Рабочая смена не выбрана";
        extraMetaSpan.textContent = `${currentShiftSummaryLabel} · № ${docState.number || "<Авто>"}`;
        docDirty = true;
      },
    });
    shiftField.append(activeDocShiftSelect.el, warehouseNote);

    extraGrid.append(numField, docDateField, shiftField);
    extraDetails.append(extraGrid);
    header.append(extraDetails);
    docViewEl.append(header);

    // Tabular Section: "Отработанное время" ONLY (no "Дополнительно" tab, no "Заполнить по плану" button!)
    const docSection = el("div", "dg-doc-section dr-doc-section");
    const tabsCtrl = createTableSectionTabs([
      {
        id: "worked-time",
        label: "Отработанное время",
        icon: ICONS.clock,
        active: true,
        sumText: `${docState.rows.length} стр.`,
        onClick: () => {},
      },
    ]);
    docSection.append(tabsCtrl.el);

    const rowControlsLeft = [];
    let moveUpBtn = null;
    let moveDownBtn = null;
    let removeRowBtn = null;

    if (canEdit) {
      const addRowBtn = createTableActionButton({
        label: "Добавить",
        icon: ICONS.plus,
        variant: "primary",
        onClick: () => addEmptyWorkRow(),
      });
      moveUpBtn = createTableActionButton({
        label: "Переместить строку вверх",
        icon: ICONS.arrowUp,
        iconOnly: true,
        onClick: () => moveDocRow(-1),
      });
      moveDownBtn = createTableActionButton({
        label: "Переместить строку вниз",
        icon: ICONS.arrowDown,
        iconOnly: true,
        onClick: () => moveDocRow(1),
      });
      removeRowBtn = createTableActionButton({
        label: "Удалить строку",
        icon: ICONS.trash,
        iconOnly: true,
        onClick: () => deleteDocRow(),
      });
      rowControlsLeft.push(addRowBtn, moveUpBtn, moveDownBtn, removeRowBtn);
    }

    const tblToolbar = createTableToolbar({ left: rowControlsLeft, right: [] });
    docSection.append(tblToolbar.el);

    const rowsScroll = el("div", "dr-rows-scroll dg-scroll dg-doc-scroll");
    const rowsTable = document.createElement("table");
    rowsTable.className = "dg-table dg-table--editor dr-rows-table";
    const thead = document.createElement("thead");
    const headTr = document.createElement("tr");
    const colsDef = [
      { label: "N", cls: "dr-col-num" },
      { label: "Сотрудник", cls: "dr-col-emp" },
      { label: "Начало работы", cls: "dr-col-time" },
      { label: "Окончание работы", cls: "dr-col-time" },
      { label: "За смену (ч)", cls: "dr-col-dur" },
      ...(canEdit ? [{ label: "", cls: "dr-col-act" }] : []),
    ];
    for (const c of colsDef) {
      const th = document.createElement("th");
      th.className = c.cls;
      th.textContent = c.label;
      headTr.append(th);
    }
    thead.append(headTr);
    const tbody = document.createElement("tbody");
    rowsTable.append(thead, tbody);
    rowsScroll.append(rowsTable);
    docSection.append(rowsScroll);
    docViewEl.append(docSection);

    attachPcRowSelectionGuard(tbody);

    const isPcEditorMode = () => document.documentElement.classList.contains("desktop-workspace");
    const ROW_STEP_ORDER = ["employee", "startTime", "endTime", "durationText"];

    function closeActiveCell(commit = true) {
      if (!activeCellEditor) return;
      const cur = activeCellEditor;
      activeCellEditor = null;
      cur.finish?.(commit);
    }

    function syncSelectedDocRowClasses() {
      for (const tr of tbody.querySelectorAll("tr[data-row-uid]")) {
        tr.classList.toggle("is-selected", selectedDocRowIds.has(tr.dataset.rowUid));
      }
      syncRowToolbarButtons();
    }

    function syncRowToolbarButtons() {
      const singleIdx = selectedDocRowIds.size === 1
        ? docState.rows.findIndex((r) => selectedDocRowIds.has(ensureRowUid(r)))
        : -1;
      selectedDocRowIdx = singleIdx;
      if (moveUpBtn) moveUpBtn.disabled = singleIdx <= 0;
      if (moveDownBtn) moveDownBtn.disabled = singleIdx < 0 || singleIdx >= docState.rows.length - 1;
      if (removeRowBtn) removeRowBtn.disabled = selectedDocRowIds.size === 0;
      tabsCtrl.tabs.get("worked-time")?.setSum(`${docState.rows.length} стр.`);
    }

    function moveDocRow(delta) {
      if (!canEdit) return;
      closeActiveCell(true);
      const idx = selectedDocRowIdx;
      const next = idx + delta;
      if (idx < 0 || next < 0 || next >= docState.rows.length) return;
      const tmp = docState.rows[idx];
      docState.rows[idx] = docState.rows[next];
      docState.rows[next] = tmp;
      selectedDocRowIdx = next;
      docDirty = true;
      renderWorkRows();
    }

    function deleteDocRow(idx) {
      if (!canEdit) return;
      closeActiveCell(false);
      if (idx !== undefined && idx >= 0 && idx < docState.rows.length) {
        const uid = ensureRowUid(docState.rows[idx]);
        docState.rows.splice(idx, 1);
        selectedDocRowIds.delete(uid);
      } else if (selectedDocRowIds.size > 0) {
        docState.rows = docState.rows.filter((r) => !selectedDocRowIds.has(ensureRowUid(r)));
        selectedDocRowIds.clear();
      } else {
        return;
      }
      selectedDocRowIdx = -1;
      docDirty = true;
      renderWorkRows();
      syncHeaderDayUi();
    }

    function addEmptyWorkRow() {
      closeActiveCell(true);
      const defaults = defaultWorkTimesForDate(docState.reportDate);
      const nextRow = {
        employeeId: "",
        employeeName: "",
        startTime: defaults.startTime,
        endTime: defaults.endTime,
        durationText: defaults.durationText,
      };
      ensureRowUid(nextRow);
      docState.rows.push(nextRow);
      selectedDocRowIds = new Set();
      selectedDocRowIdx = -1;
      docDirty = true;
      renderWorkRows({ focusEmployeeRowIdx: docState.rows.length - 1 });
      syncHeaderDayUi();
    }

    // Empty area right-click menu ("Добавить сотрудника")
    if (canEdit) {
      const detachEmptyCtx = attachPcTableEmptyContextMenu(rowsScroll, {
        ctxCtrl: listCtxMenu,
        getItems: () => [
          {
            label: "Добавить сотрудника",
            icon: ICONS.plus,
            onClick: () => addEmptyWorkRow(),
          },
        ],
      });
      activeDocCleanup.push(detachEmptyCtx);
    }

    // Ctrl+A selects all rows in "Отработанное время" table (PC UI Kit standard)
    const selectAllHandle = attachPcSelectAllShortcut({
      isActive: () => active && !section.hidden && mode === "document" && Boolean(docState?.rows?.length),
      onSelectAll: () => {
        selectedDocRowIds = new Set(docState.rows.map((r) => ensureRowUid(r)));
        syncSelectedDocRowClasses();
        return true;
      },
    });
    activeDocCleanup.push(() => selectAllHandle.destroy());

    // Keyboard navigation inside document rows table (↑/↓, Enter/F2, Del, Esc)
    const onDocTableKeyDown = (event) => {
      if (!active || section.hidden || mode !== "document" || !docState) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector(".dg-ctx-menu:not([hidden]), .dg-confirm-dialog[open]")) return;
      const total = docState.rows.length;
      if (!total) return;

      if (event.key === "Escape" && selectedDocRowIds.size > 0) {
        selectedDocRowIds.clear();
        syncSelectedDocRowClasses();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const curIdx = selectedDocRowIdx >= 0 ? selectedDocRowIdx : (event.key === "ArrowDown" ? -1 : total);
        const nextIdx = Math.max(0, Math.min(total - 1, curIdx + (event.key === "ArrowDown" ? 1 : -1)));
        selectedDocRowIds = new Set([ensureRowUid(docState.rows[nextIdx])]);
        syncSelectedDocRowClasses();
        const tr = tbody.querySelector(`tr[data-row-idx="${nextIdx}"]`);
        tr?.scrollIntoView({ block: "nearest" });
        return;
      }
      if ((event.key === "Enter" || event.key === "F2") && canEdit && selectedDocRowIdx >= 0) {
        event.preventDefault();
        const empTd = tbody.querySelector(`tr[data-row-idx="${selectedDocRowIdx}"] td[data-dg-edit-cell="employee"]`);
        if (empTd) triggerPcCellEdit(empTd);
        return;
      }
      if (event.key === "Delete" && canEdit && selectedDocRowIds.size > 0) {
        event.preventDefault();
        deleteDocRow();
      }
    };
    document.addEventListener("keydown", onDocTableKeyDown);
    activeDocCleanup.push(() => document.removeEventListener("keydown", onDocTableKeyDown));

    function renderWorkRows({ focusEmployeeRowIdx = -1 } = {}) {
      closeActiveCell(false);
      for (const cb of activeRowCombos) {
        cb?.destroy?.();
      }
      activeRowCombos = [];

      const pcMode = isPcEditorMode();
      const frag = document.createDocumentFragment();
      const baseOptions = lookups.employees.map((e) => ({
        id: e.id,
        name: e.name,
        meta: e.groupName || "",
      }));

      let focusTargetCell = null;
      let focusInputTarget = null;

      docState.rows.forEach((row, idx) => {
        const uid = ensureRowUid(row);
        const tr = document.createElement("tr");
        tr.className = "dg-row";
        tr.dataset.rowIdx = String(idx);
        tr.dataset.rowUid = uid;
        if (selectedDocRowIds.has(uid)) tr.classList.add("is-selected");

        const calc = computeRowDuration(row);
        if (!calc.valid) tr.classList.add("dr-work-row--invalid");

        // Unified UI Kit single/Shift/Ctrl row selection
        tr.addEventListener("click", (ev) => {
          if (ev.target.closest("input, button, .dg-combo__menu")) return;
          const orderedKeys = docState.rows.map((r) => ensureRowUid(r));
          const anchorUid = selectedDocRowIdx >= 0 && docState.rows[selectedDocRowIdx]
            ? ensureRowUid(docState.rows[selectedDocRowIdx])
            : null;
          const res = applyPcRowSelectionClick(ev, {
            key: uid,
            orderedKeys,
            selectedSet: selectedDocRowIds,
            anchorKey: anchorUid,
          });
          if (res.textSelected) return;
          syncSelectedDocRowClasses();
        });

        // Row PKM menu
        if (canEdit) {
          tr.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (!selectedDocRowIds.has(uid)) {
              selectedDocRowIds = new Set([uid]);
              syncSelectedDocRowClasses();
            }
            const count = selectedDocRowIds.size;
            const items = [];
            if (count === 1 && pcMode) {
              items.push({
                label: "Изменить сотрудника",
                icon: ICONS.pencil,
                onClick: () => {
                  const empCell = tr.querySelector('td[data-dg-edit-cell="employee"]');
                  if (empCell) triggerPcCellEdit(empCell);
                },
              });
            }
            items.push({
              label: "Добавить сотрудника",
              icon: ICONS.plus,
              onClick: () => addEmptyWorkRow(),
            });
            items.push({ divider: true });
            items.push({
              label: count > 1 ? `Удалить строки (${count})` : "Удалить строку",
              shortcut: "Del",
              icon: ICONS.trash,
              danger: true,
              onClick: () => deleteDocRow(),
            });
            listCtxMenu.open(ev, items);
          });
        }

        // 1. Line number
        const tdNum = el("td", "dr-col-num");
        tdNum.append(
          el("span", "dr-mobile-row-label", "Строка"),
          el("span", "", String(idx + 1)),
        );

        const rowEmpOptions = [...baseOptions];
        if (row.employeeId && !rowEmpOptions.some((o) => o.id === row.employeeId)) {
          rowEmpOptions.unshift({
            id: row.employeeId,
            name: row.employeeName || "Сотрудник",
            meta: "Из документа",
          });
        }

        // 2. Employee cell
        const tdEmp = el("td", `dr-col-emp${pcMode && canEdit ? " dg-cell-editable" : ""}`);
        tdEmp.dataset.dgEditCell = "employee";
        // 3. Start time cell
        const tdStart = el("td", `dr-col-time dr-col-start${pcMode && canEdit ? " dg-cell-editable" : ""}`);
        tdStart.dataset.dgEditCell = "startTime";
        // 4. End time cell
        const tdEnd = el("td", `dr-col-time dr-col-end${pcMode && canEdit ? " dg-cell-editable" : ""}`);
        tdEnd.dataset.dgEditCell = "endTime";
        // 5. Duration cell
        const tdDur = el("td", `dr-col-dur${pcMode && canEdit ? " dg-cell-editable" : ""}`);
        tdDur.dataset.dgEditCell = "durationText";

        if (pcMode) {
          // ── PC UI Kit: clean plain text cells + click-to-edit (double-click / F2 / Enter) ──
          const paintEmpCell = () => {
            tdEmp.classList.remove("dg-cell-editing");
            if (row.employeeName) {
              tdEmp.textContent = row.employeeName;
              tdEmp.title = canEdit ? `${row.employeeName} (двойной клик — изменить)` : row.employeeName;
            } else {
              tdEmp.replaceChildren(el("span", "dr-cell-placeholder", "Выберите сотрудника…"));
              tdEmp.title = canEdit ? "Двойной клик — выбрать сотрудника" : "";
            }
          };

          const paintTimeCells = () => {
            const nextCalc = computeRowDuration(row);
            tr.classList.toggle("dr-work-row--invalid", !nextCalc.valid);
            if (!tdStart.classList.contains("dg-cell-editing")) {
              if (row.startTime) {
                tdStart.textContent = row.startTime;
              } else {
                tdStart.replaceChildren(el("span", "dr-cell-placeholder", "—"));
              }
            }
            if (!tdEnd.classList.contains("dg-cell-editing")) {
              if (row.endTime) {
                tdEnd.textContent = row.endTime;
              } else {
                tdEnd.replaceChildren(el("span", "dr-cell-placeholder", "—"));
              }
            }
            if (!tdDur.classList.contains("dg-cell-editing")) {
              const durVal = nextCalc.valid ? (nextCalc.text || row.durationText || "") : "";
              if (durVal) {
                row.durationText = durVal;
                tdDur.textContent = durVal;
              } else {
                tdDur.replaceChildren(el("span", "dr-cell-placeholder", "—"));
              }
            }
            syncHeaderDayUi();
          };

          paintEmpCell();
          paintTimeCells();

          if (canEdit) {
            attachPcCellEditTrigger(tdEmp, () => {
              if (activeCellEditor?.td === tdEmp) return;
              closeActiveCell(true);
              tdEmp.classList.add("dg-cell-editing");
              let finished = false;
              let combo = null;
              const finish = (advance = false) => {
                if (finished) return;
                finished = true;
                if (activeCellEditor?.td === tdEmp) activeCellEditor = null;
                combo?.destroy?.();
                paintEmpCell();
                if (advance) {
                  stepPcRowCellEditor(tr, "employee", 1, { fieldOrder: ROW_STEP_ORDER, wrapToNextRow: false });
                }
              };
              combo = createSearchableCombobox({
                placeholder: "Выберите сотрудника…",
                ariaLabel: `Сотрудник, строка ${idx + 1}`,
                options: rowEmpOptions,
                value: row.employeeId,
                displayValue: row.employeeName,
                allowClear: true,
                onSelect: (empId, empName) => {
                  row.employeeId = empId || "";
                  row.employeeName = empName || "";
                  docDirty = true;
                  if (empId) finish(true);
                },
                onClear: () => {
                  row.employeeId = "";
                  row.employeeName = "";
                  docDirty = true;
                },
              });
              activeRowCombos.push(combo);
              combo.input.addEventListener("keydown", (ke) => {
                if (ke.key === "Escape") {
                  ke.preventDefault();
                  ke.stopPropagation();
                  finish(false);
                } else if (ke.key === "Tab") {
                  ke.preventDefault();
                  finish(false);
                  stepPcRowCellEditor(tr, "employee", ke.shiftKey ? -1 : 1, { fieldOrder: ROW_STEP_ORDER });
                }
              });
              combo.input.addEventListener("blur", () => {
                setTimeout(() => {
                  if (!finished && document.activeElement !== combo.input && !combo.dropdown.contains(document.activeElement)) {
                    finish(false);
                  }
                }, 160);
              });
              activeCellEditor = { td: tdEmp, finish: () => finish(false) };
              tdEmp.replaceChildren(combo.el);
              combo.input.focus();
              void combo.open();
            });

            const attachTimeCellEditor = (cell, fieldKey, ariaLabel) => {
              attachPcCellEditTrigger(cell, () => {
                if (activeCellEditor?.td === cell) return;
                closeActiveCell(true);
                cell.classList.add("dg-cell-editing");
                const prevVal = row[fieldKey] || "";
                const inp = document.createElement("input");
                inp.type = "time";
                inp.className = "dg-input dg-cell-input dr-time-input";
                inp.setAttribute("aria-label", ariaLabel);
                inp.value = prevVal;

                let finished = false;
                const finish = (commit = true) => {
                  if (finished) return;
                  finished = true;
                  if (activeCellEditor?.td === cell) activeCellEditor = null;
                  cell.classList.remove("dg-cell-editing");
                  if (commit) {
                    const nextVal = inp.value || "";
                    if (nextVal !== prevVal) {
                      row[fieldKey] = nextVal;
                      docDirty = true;
                    }
                  }
                  paintTimeCells();
                };

                inp.addEventListener("change", () => {
                  row[fieldKey] = inp.value || "";
                  docDirty = true;
                  const nextCalc = computeRowDuration(row);
                  if (fieldKey !== "durationText" && nextCalc.valid) {
                    row.durationText = nextCalc.text;
                  }
                  syncHeaderDayUi();
                });

                inp.addEventListener("keydown", (ke) => {
                  if (ke.key === "Enter") {
                    ke.preventDefault();
                    finish(true);
                    stepPcRowCellEditor(tr, fieldKey, 1, { fieldOrder: ROW_STEP_ORDER, wrapToNextRow: false });
                  } else if (ke.key === "Escape") {
                    ke.preventDefault();
                    ke.stopPropagation();
                    finish(false);
                  } else if (ke.key === "Tab") {
                    ke.preventDefault();
                    finish(true);
                    stepPcRowCellEditor(tr, fieldKey, ke.shiftKey ? -1 : 1, { fieldOrder: ROW_STEP_ORDER });
                  }
                });
                inp.addEventListener("blur", () => finish(true));

                activeCellEditor = { td: cell, finish };
                cell.replaceChildren(inp);
                inp.focus();
              });
            };

            attachTimeCellEditor(tdStart, "startTime", `Начало работы, строка ${idx + 1}`);
            attachTimeCellEditor(tdEnd, "endTime", `Окончание работы, строка ${idx + 1}`);
            attachTimeCellEditor(tdDur, "durationText", `За смену (ч), строка ${idx + 1}`);

            if (idx === focusEmployeeRowIdx) {
              focusTargetCell = tdEmp;
            }
          }
        } else {
          // ── Mobile / Tablet touch-friendly direct inputs inside cards ──
          tdEmp.append(el("span", "dr-mobile-row-label", "Сотрудник"));
          if (canEdit) {
            const combo = createSearchableCombobox({
              placeholder: "Выберите сотрудника…",
              ariaLabel: `Сотрудник, строка ${idx + 1}`,
              options: rowEmpOptions,
              value: row.employeeId,
              displayValue: row.employeeName,
              allowClear: true,
              onSelect: (empId, empName) => {
                row.employeeId = empId || "";
                row.employeeName = empName || "";
                docDirty = true;
              },
              onClear: () => {
                row.employeeId = "";
                row.employeeName = "";
                docDirty = true;
              },
            });
            activeRowCombos.push(combo);
            tdEmp.append(combo.el);
            if (idx === focusEmployeeRowIdx) focusInputTarget = combo.input;
          } else {
            tdEmp.append(el("span", "", row.employeeName || "—"));
          }

          tdStart.append(el("span", "dr-mobile-row-label", "Начало работы"));
          const startInput = document.createElement("input");
          startInput.type = "time";
          startInput.className = "dg-input dr-time-input";
          startInput.setAttribute("aria-label", `Начало работы, строка ${idx + 1}`);
          startInput.value = row.startTime || "";
          startInput.disabled = !canEdit;

          tdEnd.append(el("span", "dr-mobile-row-label", "Окончание работы"));
          const endInput = document.createElement("input");
          endInput.type = "time";
          endInput.className = "dg-input dr-time-input";
          endInput.setAttribute("aria-label", `Окончание работы, строка ${idx + 1}`);
          endInput.value = row.endTime || "";
          endInput.disabled = !canEdit;

          tdDur.append(el("span", "dr-mobile-row-label", "За смену (ч)"));
          const durInput = document.createElement("input");
          durInput.type = "time";
          durInput.className = "dg-input dr-time-input";
          durInput.setAttribute("aria-label", `За смену (ч), строка ${idx + 1}`);
          durInput.value = calc.valid ? (calc.text || row.durationText || "") : "";
          durInput.disabled = !canEdit;
          if (!calc.valid) endInput.classList.add("is-invalid");

          const recomputeTimeRow = () => {
            const nextCalc = computeRowDuration(row);
            tr.classList.toggle("dr-work-row--invalid", !nextCalc.valid);
            endInput.classList.toggle("is-invalid", !nextCalc.valid);
            if (nextCalc.valid) {
              row.durationText = nextCalc.text;
              durInput.value = nextCalc.text;
            } else {
              row.durationText = "";
              durInput.value = "";
            }
            syncHeaderDayUi();
          };
          startInput.addEventListener("change", () => {
            row.startTime = startInput.value;
            docDirty = true;
            recomputeTimeRow();
          });
          endInput.addEventListener("change", () => {
            row.endTime = endInput.value;
            docDirty = true;
            recomputeTimeRow();
          });
          durInput.addEventListener("change", () => {
            row.durationText = durInput.value;
            docDirty = true;
            syncHeaderDayUi();
          });
          tdStart.append(startInput);
          tdEnd.append(endInput);
          tdDur.append(durInput);
        }

        tr.append(tdNum, tdEmp, tdStart, tdEnd, tdDur);

        if (canEdit) {
          const tdAct = el("td", "dr-col-act");
          const rmBtn = el("button", "dr-row-remove-btn", "×");
          rmBtn.type = "button";
          rmBtn.title = "Удалить строку";
          rmBtn.setAttribute("aria-label", `Удалить строку ${idx + 1}`);
          rmBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            deleteDocRow(idx);
          });
          tdAct.append(rmBtn);
          tr.append(tdAct);
        }

        frag.append(tr);
      });

      tbody.replaceChildren(frag);
      syncTableEmptyState(rowsScroll, {
        visible: docState.rows.length === 0,
        title: "Сотрудники не добавлены",
        hint: canEdit ? "Нажмите «Добавить», чтобы указать сотрудника и время работы." : "",
        compact: true,
      });
      syncRowToolbarButtons();
      if (focusTargetCell) {
        requestAnimationFrame(() => triggerPcCellEdit(focusTargetCell));
      } else if (focusInputTarget) {
        requestAnimationFrame(() => focusInputTarget.focus());
      }
    }

    rerenderWorkRows = renderWorkRows;
    renderWorkRows();
  }

  // ─── Filter Handlers ─────────────────────────────────────────────────────

  function applyPeriodMode(periodMode) {
    listState.periodMode = periodMode;
    if (periodMode === "all") {
      listState.from = "";
      listState.to = "";
    } else if (periodMode === "today") {
      const t = localDay(0);
      listState.from = t;
      listState.to = t;
    } else if (periodMode === "month") {
      listState.from = monthStartDay();
      listState.to = localDay(0);
    } else if (periodMode === "prevMonth") {
      const r = prevMonthRange();
      listState.from = r.from;
      listState.to = r.to;
    } else if (periodMode === "quarter") {
      const r = currentQuarterRange();
      listState.from = r.from;
      listState.to = r.to;
    }
    if (periodCustomWrap) periodCustomWrap.hidden = periodMode !== "custom";
    if (periodFromInput) periodFromInput.value = listState.from;
    if (periodToInput) periodToInput.value = listState.to;
    syncFilterBadges();
    if (periodMode !== "custom" || (listState.from && listState.to)) {
      void loadList({ preserveSelection: false });
    }
  }

  function resetAllFilters() {
    listState.periodMode = "all";
    listState.from = "";
    listState.to = "";
    listState.reportDate = "";
    listState.employeeId = "";
    listState.authorId = "";
    listState.workShiftId = "";
    periodSelectCtrl?.setValue?.("all");
    if (periodCustomWrap) periodCustomWrap.hidden = true;
    if (periodFromInput) periodFromInput.value = "";
    if (periodToInput) periodToInput.value = "";
    empFilterCombo?.setValue?.("", "");
    if (reportDateFilterInput) reportDateFilterInput.value = "";
    authorFilterSelect?.setValue?.("");
    shiftFilterSelect?.setValue?.("");
    if (mobileFiltersHost) {
      const mDate = mobileFiltersHost.querySelector("[data-dr-mfilter='reportDate']");
      const mPeriod = mobileFiltersHost.querySelector("[data-dr-mfilter='period']");
      if (mDate) mDate.value = "";
      if (mPeriod) mPeriod.value = "all";
    }
    syncMobileFilterSelects();
    syncFilterBadges();
    void loadList({ preserveSelection: false });
  }

  // ─── Initial DOM Mount ───────────────────────────────────────────────────

  function initDom() {
    if (initialized) return;
    initialized = true;

    section.replaceChildren();
    shellEl = el("div", "dg-shell dr-shell");

    // Mobile/tablet Company header + subtabs (hidden on PC desktop-workspace via CSS)
    const mobileHeader = el("header", "personnel-header company-mobile-header");
    const mobileBrand = el("div", "personnel-header__brand");
    const mobileTitle = el("h2", "", "Ежедневные отчёты");
    mobileTitle.id = "daily-reports-title";
    mobileTabsNav = el("nav", "personnel-menu company-mobile-tabs");
    mobileTabsNav.setAttribute("role", "tablist");
    mobileTabsNav.setAttribute("aria-label", "Разделы компании");
    for (const [key, label] of [
      ["employees", "Сотрудники"],
      ["daily-reports", "Ежедневные отчёты"],
      ["salary", "Заработная плата"],
      ["personnel", "Валовая прибыль"],
    ]) {
      const btn = el("button", "personnel-menu__item");
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.dataset.companyTab = key;
      btn.setAttribute("aria-selected", String(key === "daily-reports"));
      btn.append(el("span", "", label));
      btn.addEventListener("click", () => onSwitchCompanySection?.(key));
      mobileTabsNav.append(btn);
    }
    mobileBrand.append(mobileTitle, mobileTabsNav);
    mobileHeader.append(mobileBrand);
    shellEl.append(mobileHeader);
    syncCompanyMobileTabs();

    // ─── List View ─────────────────────────────────────────────────────────
    listViewEl = el("div", "dr-list-view");

    // Toolbar
    const toolbar = el("div", "dg-toolbar dr-toolbar-pc-list");
    const tLeft = el("div", "dg-toolbar__left");
    listToolbarCreateBtn = el("button", "dg-btn dg-btn--primary", "Создать");
    listToolbarCreateBtn.type = "button";
    listToolbarCreateBtn.id = "dr-create-btn";
    listToolbarCreateBtn.addEventListener("click", () => void openNewDocument());
    tLeft.append(listToolbarCreateBtn);

    const tRight = el("div", "dg-toolbar__right");
    listSearchCtrl = createToolbarSearch({
      id: "dr-search-input",
      placeholder: "Поиск (Ctrl+F)",
      ariaLabel: "Поиск по ежедневным отчётам",
      onInput: (val) => {
        listState.search = val;
        if (searchDebounce) window.clearTimeout(searchDebounce);
        searchDebounce = window.setTimeout(() => {
          searchDebounce = null;
          void loadList({ preserveSelection: false });
        }, 220);
      },
      onClear: () => {
        listState.search = "";
        if (searchDebounce) {
          window.clearTimeout(searchDebounce);
          searchDebounce = null;
        }
        void loadList({ preserveSelection: false });
      },
    });

    const listMoreBtn = createMoreMenuButton({
      id: "dr-list-more-btn",
      onRefresh: () => void loadList(),
      items: () => {
        const ctxActions = buildContextActionItems(getSelectedItems());
        return [
          ...ctxActions,
          ...(ctxActions.length ? [{ divider: true }] : []),
          {
            label: "Изменить форму",
            icon: ICONS.columns,
            onClick: () => {
              openColumnOrderDialog({
                title: "Настройка колонок «Ежедневные отчёты»",
                items: colPrefs.order.map((k) => {
                  const def = DEFAULT_COLUMNS.find((c) => c.key === k);
                  return { id: k, label: def?.label || k, locked: k === "posted" || k === "reportDate" };
                }),
                defaultItems: DEFAULT_COLUMNS.map((c) => ({
                  id: c.key,
                  label: c.label,
                  locked: c.key === "posted" || c.key === "reportDate",
                })),
                hiddenIds: [...colPrefs.hidden],
                onApply: ({ order, hiddenIds }) => {
                  colPrefs = { order, hidden: new Set(hiddenIds) };
                  saveColumnPreferences(colPrefs.order, colPrefs.hidden);
                  rebuildListGrid();
                },
              });
            },
          },
        ];
      },
    });

    tRight.append(listSearchCtrl.el, listMoreBtn);
    toolbar.append(tLeft, tRight);
    listViewEl.append(toolbar);

    // Feedback bar
    listFeedbackEl = el("div", "dr-feedback");
    listFeedbackEl.hidden = true;
    listViewEl.append(listFeedbackEl);

    // Mobile/Tablet collapsible filters
    mobileFiltersHost = el("div", "dr-mobile-filters");
    const mGrid = el("div", "dr-mobile-filters__grid");
    mGrid.hidden = true;

    const mPeriodField = el("label", "mt-field");
    mPeriodField.append(el("span", "mt-field__label", "Период"));
    const mPeriodSel = document.createElement("select");
    mPeriodSel.className = "mt-select";
    mPeriodSel.dataset.drMfilter = "period";
    for (const [v, l] of [
      ["all", "За всё время"],
      ["today", "Сегодня"],
      ["month", "Текущий месяц"],
      ["prevMonth", "Прошлый месяц"],
      ["quarter", "Текущий квартал"],
    ]) {
      mPeriodSel.append(new Option(l, v));
    }
    mPeriodSel.addEventListener("change", () => {
      periodSelectCtrl?.setValue?.(mPeriodSel.value);
      applyPeriodMode(mPeriodSel.value);
    });
    mPeriodField.append(mPeriodSel);

    const mDateField = el("label", "mt-field");
    mDateField.append(el("span", "mt-field__label", "Отчет за день"));
    const mDateInp = document.createElement("input");
    mDateInp.type = "date";
    mDateInp.className = "mt-input";
    mDateInp.dataset.drMfilter = "reportDate";
    mDateInp.addEventListener("change", () => {
      listState.reportDate = mDateInp.value;
      if (reportDateFilterInput) reportDateFilterInput.value = mDateInp.value;
      syncFilterBadges();
      void loadList({ preserveSelection: false });
    });
    mDateField.append(mDateInp);

    const mEmpField = el("label", "mt-field");
    mEmpField.append(el("span", "mt-field__label", "Сотрудник"));
    const mEmpSel = document.createElement("select");
    mEmpSel.className = "mt-select";
    mEmpSel.dataset.drMfilter = "employee";
    mEmpSel.addEventListener("change", () => {
      listState.employeeId = mEmpSel.value;
      syncFilterBadges();
      void loadList({ preserveSelection: false });
    });
    mEmpField.append(mEmpSel);

    const mAuthorField = el("label", "mt-field");
    mAuthorField.append(el("span", "mt-field__label", "Автор"));
    const mAuthorSel = document.createElement("select");
    mAuthorSel.className = "mt-select";
    mAuthorSel.dataset.drMfilter = "author";
    mAuthorSel.addEventListener("change", () => {
      listState.authorId = mAuthorSel.value;
      authorFilterSelect?.setValue?.(mAuthorSel.value);
      syncFilterBadges();
      void loadList({ preserveSelection: false });
    });
    mAuthorField.append(mAuthorSel);

    const mShiftField = el("label", "mt-field");
    mShiftField.append(el("span", "mt-field__label", "Рабочая смена"));
    const mShiftSel = document.createElement("select");
    mShiftSel.className = "mt-select";
    mShiftSel.dataset.drMfilter = "shift";
    mShiftSel.addEventListener("change", () => {
      listState.workShiftId = mShiftSel.value;
      shiftFilterSelect?.setValue?.(mShiftSel.value);
      syncFilterBadges();
      void loadList({ preserveSelection: false });
    });
    mShiftField.append(mShiftSel);

    const mResetBtn = createTouchButton({
      label: "Сбросить фильтры",
      variant: "ghost",
      onClick: () => resetAllFilters(),
    });
    mGrid.append(mPeriodField, mDateField, mEmpField, mAuthorField, mShiftField, mResetBtn);
    mobileDisclosureCtrl = createMobileDisclosure({
      label: "Фильтры",
      expanded: false,
      onToggle: (open) => {
        mGrid.hidden = !open;
      },
    });
    mobileFiltersHost.append(mobileDisclosureCtrl.el, mGrid);
    listViewEl.append(mobileFiltersHost);

    // Body: Main table + Right Collapsible Filter Rail
    const body = el("div", "dr-body");
    const main = el("div", "dr-main");

    listTopSentinel = el("div", "dr-sentinel");
    listBottomSentinel = el("div", "dr-sentinel");
    listTableWrap = el("div", "dr-scroll dr-desktop-table-wrap");
    listMobileCardsEl = el("div", "dr-mobile-cards");
    main.append(listTableWrap, listMobileCardsEl);

    // Right Collapsible Filter Rail (PC UI Kit)
    railCtrl = createCollapsibleFilterRail({
      storageKey: RAIL_STORAGE_KEY,
      defaultWidth: 264,
      minWidth: 210,
      maxWidth: 380,
      defaultOpen: true,
      ariaLabel: "Фильтры ежедневных отчётов",
    });

    const railBody = el("div", "dr-rail-body");
    railBody.append(el("p", "dr-rail-title", "Отборы"));

    // 1. Период
    const periodWrap = el("div", "dr-filter-field");
    periodWrap.append(el("span", "dr-filter-field__label", "Период"));
    periodSelectCtrl = createUiKitSelect({
      ariaLabel: "Период ежедневных отчётов",
      options: [
        { value: "all", label: "За всё время" },
        { value: "today", label: "Сегодня" },
        { value: "month", label: "Текущий месяц" },
        { value: "prevMonth", label: "Прошлый месяц" },
        { value: "quarter", label: "Текущий квартал" },
        { value: "custom", label: "Произвольный..." },
      ],
      value: "all",
      onChange: (val) => applyPeriodMode(val),
    });
    periodCustomWrap = el("div", "dr-period-custom");
    periodCustomWrap.hidden = true;
    periodFromInput = document.createElement("input");
    periodFromInput.type = "date";
    periodFromInput.className = "dg-input";
    periodFromInput.setAttribute("aria-label", "Дата с");
    periodToInput = document.createElement("input");
    periodToInput.type = "date";
    periodToInput.className = "dg-input";
    periodToInput.setAttribute("aria-label", "Дата по");
    const onCustomPeriodChange = () => {
      listState.from = periodFromInput.value;
      listState.to = periodToInput.value;
      syncFilterBadges();
      if (!listState.from || !listState.to || listState.from <= listState.to) {
        void loadList({ preserveSelection: false });
      }
    };
    periodFromInput.addEventListener("change", onCustomPeriodChange);
    periodToInput.addEventListener("change", onCustomPeriodChange);
    periodCustomWrap.append(periodFromInput, periodToInput);
    periodWrap.append(periodSelectCtrl.el, periodCustomWrap);

    // 2. Сотрудник (Searchable combobox — strictly allowed UI Kit groups)
    const empWrap = el("div", "dr-filter-field");
    empWrap.append(el("span", "dr-filter-field__label", "Сотрудник"));
    empFilterCombo = createSearchableCombobox({
      placeholder: "Все сотрудники",
      ariaLabel: "Фильтр по сотруднику",
      options: [],
      allowClear: true,
      onSelect: (empId) => {
        listState.employeeId = empId || "";
        syncFilterBadges();
        void loadList({ preserveSelection: false });
      },
      onClear: () => {
        listState.employeeId = "";
        syncFilterBadges();
        void loadList({ preserveSelection: false });
      },
    });
    empWrap.append(empFilterCombo.el);

    // 3. Отчет за день
    const dayWrap = el("div", "dr-filter-field");
    dayWrap.append(el("span", "dr-filter-field__label", "Отчет за день"));
    const dayInline = el("div", "dr-date-inline");
    reportDateFilterInput = document.createElement("input");
    reportDateFilterInput.type = "date";
    reportDateFilterInput.className = "dg-input";
    reportDateFilterInput.setAttribute("aria-label", "Отчет за день");
    reportDateFilterInput.addEventListener("change", () => {
      listState.reportDate = reportDateFilterInput.value;
      syncFilterBadges();
      void loadList({ preserveSelection: false });
    });
    const clearDayBtn = el("button", "dg-btn dg-btn--icon", "×");
    clearDayBtn.type = "button";
    clearDayBtn.title = "Очистить дату";
    clearDayBtn.setAttribute("aria-label", "Очистить фильтр Отчет за день");
    clearDayBtn.addEventListener("click", () => {
      if (!listState.reportDate) return;
      listState.reportDate = "";
      reportDateFilterInput.value = "";
      syncFilterBadges();
      void loadList({ preserveSelection: false });
    });
    dayInline.append(reportDateFilterInput, clearDayBtn);
    dayWrap.append(dayInline);

    // 4. Автор
    const authorWrap = el("div", "dr-filter-field");
    authorWrap.append(el("span", "dr-filter-field__label", "Автор"));
    authorFilterSelect = createUiKitSelect({
      ariaLabel: "Автор ежедневного отчёта",
      options: [{ value: "", label: "Все авторы" }],
      value: "",
      onChange: (val) => {
        listState.authorId = val;
        syncFilterBadges();
        void loadList({ preserveSelection: false });
      },
    });
    authorWrap.append(authorFilterSelect.el);

    // 5. Рабочая смена
    const shiftWrap = el("div", "dr-filter-field");
    shiftWrap.append(el("span", "dr-filter-field__label", "Рабочая смена"));
    shiftFilterSelect = createUiKitSelect({
      ariaLabel: "Рабочая смена",
      options: [{ value: "", label: "Все смены" }],
      value: "",
      onChange: (val) => {
        listState.workShiftId = val;
        syncFilterBadges();
        void loadList({ preserveSelection: false });
      },
    });
    shiftWrap.append(shiftFilterSelect.el);

    railResetBtn = el("button", "dg-btn dr-rail-reset", "Сбросить фильтры");
    railResetBtn.type = "button";
    railResetBtn.hidden = true;
    railResetBtn.addEventListener("click", () => resetAllFilters());

    railBody.append(periodWrap, empWrap, dayWrap, authorWrap, shiftWrap, railResetBtn);
    railCtrl.rail.append(railBody);

    body.append(main, railCtrl.el);
    listViewEl.append(body);

    // Footer (Total + Deviation Legend + 4-button Nav Cluster)
    const footer = el("div", "dg-footer");
    const fLeft = el("div", "dg-footer__left dr-footer-summary");
    listFooterCountEl = el("span", "", "Всего: 0");
    const legend = el("span", "dr-deviation-legend");
    legend.title = "Строка выделяется красным при отклонении часов смены от нормы: 10 ч (Пн–Пт) или 9 ч (Сб–Вс)";
    legend.append(
      el("span", "dr-deviation-legend__swatch"),
      el("span", "", "Отклонение от нормы (10 ч Пн–Пт / 9 ч Сб–Вс)"),
    );
    fLeft.append(listFooterCountEl, legend);

    const fRight = el("div", "dg-footer__right");
    const navCluster = createListNavCluster({
      onTop: () => {
        if (listState.inTailMode && listState.offset > 0) {
          void loadList({ tail: false, preserveSelection: false });
        } else {
          selectListRowByIndex(0);
          if (listTableWrap) listTableWrap.scrollTop = 0;
        }
      },
      onUp: () => moveListSelection(-1),
      onDown: () => moveListSelection(1),
      onEnd: () => {
        if (listState.hasMore) {
          void loadList({ tail: true, preserveSelection: false });
        } else {
          selectListRowByIndex(listState.items.length - 1);
          if (listTableWrap) listTableWrap.scrollTop = listTableWrap.scrollHeight;
        }
      },
    });
    fRight.append(navCluster.el);
    footer.append(fLeft, fRight);
    listViewEl.append(footer);

    // ─── Document View container ───────────────────────────────────────────
    docViewEl = el("div", "dr-doc-view");
    docViewEl.hidden = true;

    shellEl.append(listViewEl, docViewEl);
    section.append(shellEl);

    listCtxMenu = createContextMenu();
    document.body.append(listCtxMenu.el);
    rebuildListGrid();

    // Bidirectional infinite scroll observers
    if (typeof IntersectionObserver === "function") {
      bottomObserver = new IntersectionObserver((entries) => {
        if (!active || mode !== "list") return;
        if (entries.some((e) => e.isIntersecting) && listState.hasMore && !listState.inTailMode) {
          void loadList({ append: true });
        }
      }, { root: listTableWrap, rootMargin: "400px 0px" });
      bottomObserver.observe(listBottomSentinel);

      topObserver = new IntersectionObserver((entries) => {
        if (!active || mode !== "list") return;
        if (entries.some((e) => e.isIntersecting) && listState.offset > 0) {
          void loadList({ prepend: true });
        }
      }, { root: listTableWrap, rootMargin: "400px 0px" });
      topObserver.observe(listTopSentinel);
    }

    // Keyboard navigation (PC UI Kit standard)
    attachPcListKeyboardNav({
      isActive: () => active && !section.hidden && mode === "list",
      moveSelection: (dir) => {
        if (dir === "top") {
          if (listState.inTailMode && listState.offset > 0) {
            void loadList({ tail: false, preserveSelection: false });
          } else {
            selectListRowByIndex(0);
          }
        } else if (dir === "end") {
          if (listState.hasMore) {
            void loadList({ tail: true, preserveSelection: false });
          } else {
            selectListRowByIndex(listState.items.length - 1);
          }
        } else if (dir === "up") {
          moveListSelection(-1);
        } else if (dir === "down") {
          moveListSelection(1);
        }
      },
      openSelected: () => {
        const selected = getSelectedItems();
        if (selected.length === 1) {
          void openExistingDocument(selected[0].id);
          return true;
        }
        return false;
      },
      onDelete: () => {
        const access = getDailyReportsAccess();
        if (!access.canDeletionMark) return false;
        const selected = getSelectedItems();
        if (!selected.length) return false;
        void runBatchAction(selected, "toggleDeletionMark");
        return true;
      },
      onSelectAll: () => {
        if (!listState.items.length) return false;
        listState.selectedIds = new Set(listState.items.map((x) => x.id));
        if (!listState.activeId) listState.activeId = listState.items[0].id;
        syncSelectedRowClasses();
        return true;
      },
      openOnF2: true,
    });

    // Ctrl+F shortcut to focus list search
    document.addEventListener("keydown", (event) => {
      if (!active || section.hidden || mode !== "list") return;
      if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "f" || event.code === "KeyF")) {
        event.preventDefault();
        listSearchCtrl.input.focus();
        listSearchCtrl.input.select();
      }
    });

    // Release document lock on auth change / unload
    document.addEventListener("aggregator-auth-ready", () => {
      syncAccessUi();
      syncCompanyMobileTabs();
    });
    window.addEventListener("pagehide", () => releaseDocLock());

    syncAccessUi();
  }

  function syncAccessUi() {
    const access = getDailyReportsAccess();
    if (listToolbarCreateBtn) listToolbarCreateBtn.hidden = !access.canCreateEdit;
  }

  return {
    setActive(name, options = {}) {
      const next = name === "daily-reports";
      if (!next && active && mode === "document") {
        releaseDocLock();
      }
      active = next;
      if (!active) return;
      initDom();
      syncAccessUi();
      syncCompanyMobileTabs();
      if (mode === "document" && docState?.id) {
        attachDocLockIfExisting();
        return;
      }
      if (!options?.skipSectionRefresh && !listState.loading && (listState.items.length === 0 || Date.now() - lastLoadAt >= 250)) {
        void ensureLookups().catch(() => null);
        void loadList();
      }
    },
  };
}
