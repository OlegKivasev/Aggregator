import {
  ICONS,
  applyPcRowSelectionClick,
  attachPcListKeyboardNav,
  attachPcRowSelectionGuard,
  compareGridValues,
  createCollapsibleFilterRail,
  createContextMenu,
  createDataGridTable,
  createFormCloseButton,
  createListNavCluster,
  createMoreMenuButton,
  createToolbarSearch,
  createUiKitSelect,
  dgConfirmDialog,
  formatShortFio,
  isPcDesktopWorkspace,
  node,
  openColumnOrderDialog,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-34";

const COLS_STORAGE_KEY = "autoservice.tasks.columns.v1";
const RAIL_STORAGE_KEY = "autoservice.tasks.filterRail.v1";
const TIMEZONE = "Europe/Samara";

const PRIORITY_LABELS = {
  urgent: "Срочный",
  high: "Высокий",
  normal: "Обычный",
  low: "Низкий",
};
const PRIORITY_WEIGHT = { urgent: 0, high: 1, normal: 2, low: 3 };

const STATUS_LABELS = {
  todo: "К выполнению",
  in_progress: "В работе",
  done: "Выполнено",
  not_done: "Не выполнено",
};
const STATUS_WEIGHT = { in_progress: 0, todo: 1, not_done: 2, done: 3 };

const LINK_OPTIONS = [
  { value: "", label: "Без привязки к разделу" },
  { value: "repairs", label: "Заказ-наряды" },
  { value: "markup", label: "Проценка" },
  { value: "nomenclature", label: "Номенклатура" },
  { value: "customers", label: "Покупатели" },
  { value: "purchasing", label: "Заказы поставщикам" },
  { value: "receipts", label: "Приходные накладные" },
  { value: "inventory", label: "Инвентаризации запасов" },
  { value: "rmk", label: "РМК (Касса)" },
  { value: "sales", label: "Подарочные сертификаты" },
  { value: "money", label: "Банк и касса" },
  { value: "daily-reports", label: "Ежедневные отчёты" },
  { value: "salary", label: "Заработная плата" },
  { value: "employees", label: "Сотрудники" },
  { value: "personnel", label: "Валовая прибыль" },
  { value: "applicability", label: "Применимость" },
  { value: "vehicle-parts", label: "Запчасти по авто" },
];

const DEFAULT_COLUMNS = [
  { key: "check", label: "✓", width: 42, minWidth: 38, fixed: true },
  { key: "priority", label: "Приоритет", width: 84, minWidth: 74, sortKey: "priority" },
  { key: "title", label: "Задача", width: 240, minWidth: 160, sortKey: "title" },
  { key: "assignees", label: "Исполнитель", width: 116, minWidth: 94, sortKey: "assignees" },
  { key: "deadline", label: "Срок", width: 100, minWidth: 92, sortKey: "deadline" },
  { key: "status", label: "Статус", width: 138, minWidth: 106, sortKey: "status" },
  { key: "creator", label: "Постановщик", width: 98, minWidth: 84, sortKey: "creator" },
  { key: "actions", label: "Отметка", width: 132, minWidth: 120, fixed: true },
];

const samaraDateTimeFmt = new Intl.DateTimeFormat("ru-RU", {
  timeZone: TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const samaraFullFmt = new Intl.DateTimeFormat("ru-RU", {
  timeZone: TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const samaraInputPartsFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatSamaraShort(ms) {
  if (!Number.isFinite(ms)) return "—";
  return samaraDateTimeFmt.format(new Date(ms));
}

function formatSamaraFull(ms) {
  if (!Number.isFinite(ms)) return "—";
  return samaraFullFmt.format(new Date(ms));
}

function toSamaraLocalInput(ms) {
  if (!Number.isFinite(ms)) return "";
  const parts = samaraInputPartsFmt.formatToParts(new Date(ms));
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const hh = String(Number(map.hour) % 24).padStart(2, "0");
  return `${map.year}-${map.month}-${map.day}T${hh}:${map.minute}`;
}

function fromSamaraLocalInput(val) {
  if (typeof val !== "string" || !val.trim()) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(val.trim());
  if (!match) return null;
  const parsed = Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00+04:00`);
  return Number.isFinite(parsed) ? parsed : null;
}

async function apiJson(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(url, {
    cache: "no-store",
    ...options,
    headers,
    body: options.body !== undefined && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body,
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(payload?.message || `Ошибка запроса (${res.status})`);
  }
  return payload;
}

function getCurrentUser() {
  return window.aggregatorAuthState?.user || null;
}

function createPill(text, cls) {
  return node("span", text, `rem-pill ${cls}`);
}

function describeTaskStatus(item) {
  if (item.myAssignee) {
    const s = item.myAssignee.status;
    if (s === "done") return { text: "Выполнено", cls: "task-pill--done", key: "done" };
    if (s === "not_done") return { text: "Не выполнено", cls: "task-pill--not_done", key: "not_done" };
    if (s === "in_progress") return { text: "В работе", cls: "task-pill--in_progress", key: "in_progress" };
    if (item.myAssignee.isOverdue) return { text: "Просрочено", cls: "task-pill--not_done", key: "todo" };
    return { text: "К выполнению", cls: "task-pill--todo", key: "todo" };
  }
  if (item.assigneeCount > 0 && item.doneAssigneeCount === item.assigneeCount) {
    return { text: `Выполнено (${item.doneAssigneeCount}/${item.assigneeCount})`, cls: "task-pill--done", key: "done" };
  }
  if (item.notDoneAssigneeCount > 0) {
    return { text: `Не выполнено (${item.notDoneAssigneeCount}/${item.assigneeCount})`, cls: "task-pill--not_done", key: "not_done" };
  }
  if (item.overdueAssigneeCount > 0) {
    return { text: `Просрочено (${item.overdueAssigneeCount}/${item.assigneeCount})`, cls: "task-pill--not_done", key: "todo" };
  }
  if (item.inProgressAssigneeCount > 0) {
    return { text: `В работе (${item.doneAssigneeCount}/${item.assigneeCount})`, cls: "task-pill--in_progress", key: "in_progress" };
  }
  return { text: `В плане (${item.doneAssigneeCount}/${item.assigneeCount})`, cls: "task-pill--todo", key: "todo" };
}

function describeTaskAssignees(item) {
  if (item.targetMode === "self") return "Личная";
  if (item.targetMode === "all") return `Все сотрудники (${item.assigneeCount})`;
  if (item.targetMode === "position" && item.targetPositionName) {
    return `${item.targetPositionName} (${item.assigneeCount})`;
  }
  if (item.assigneesPreview.length === 1) return formatShortFio(item.assigneesPreview[0].userFio);
  if (item.assigneesPreview.length > 1) {
    const names = item.assigneesPreview.slice(0, 2).map((a) => formatShortFio(a.userFio)).join(", ");
    return item.assigneeCount > 2 ? `${names} +${item.assigneeCount - 2}` : names;
  }
  return `${item.assigneeCount} сотр.`;
}

export function bootstrapTasks(sectionEl, callbacks = {}) {
  const openFunction = callbacks.openFunction || (() => {});
  const openPricingSearch = callbacks.openPricingSearch || (() => {});

  const state = {
    active: false,
    initializedForUserId: null,
    scope: "mine",
    status: "",
    priority: "",
    source: "",
    assigneeId: "",
    search: "",
    sortKey: "status",
    sortDir: "asc",
    items: [],
    summary: {
      openMineCount: 0,
      todoMineCount: 0,
      inProgressMineCount: 0,
      doneMineCount: 0,
      notDoneMineCount: 0,
      overdueMineCount: 0,
      assignedOpenCount: 0,
      assignedDoneCount: 0,
      assignedNotDoneCount: 0,
      assignedOverdueCount: 0,
    },
    assignees: { users: [], positions: [] },
    selectedIds: new Set(),
    anchorId: null,
    searchTimer: null,
    listAbort: null,
    columns: loadSavedColumns(),
  };

  function loadSavedColumns() {
    try {
      const raw = window.localStorage.getItem(COLS_STORAGE_KEY);
      if (!raw) return DEFAULT_COLUMNS.map((c) => ({ ...c, hidden: false }));
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed?.order)) return DEFAULT_COLUMNS.map((c) => ({ ...c, hidden: false }));
      const hidden = new Set(Array.isArray(parsed.hidden) ? parsed.hidden : []);
      const byKey = new Map(DEFAULT_COLUMNS.map((c) => [c.key, c]));
      const ordered = [];
      for (const key of parsed.order) {
        const col = byKey.get(key);
        if (col) {
          ordered.push({ ...col, hidden: !col.fixed && hidden.has(key) });
          byKey.delete(key);
        }
      }
      for (const col of byKey.values()) {
        ordered.push({ ...col, hidden: !col.fixed && hidden.has(col.key) });
      }
      return ordered;
    } catch {
      return DEFAULT_COLUMNS.map((c) => ({ ...c, hidden: false }));
    }
  }

  function saveColumns(order, hiddenIds) {
    try {
      window.localStorage.setItem(COLS_STORAGE_KEY, JSON.stringify({ order, hidden: [...hiddenIds] }));
    } catch { /* ignore */ }
  }

  // --- Topbar Trigger ---
  const topbarBtn = document.getElementById("tasks-topbar-trigger");
  const topbarBadge = document.getElementById("tasks-topbar-count");
  topbarBtn?.addEventListener("click", () => openFunction("tasks"));

  // --- Dialogs & Context Menu ---
  const editorDialog = document.createElement("dialog");
  editorDialog.id = "tasks-editor-dialog";
  editorDialog.className = "rem-dialog rem-dialog--wide";
  editorDialog.setAttribute("aria-labelledby", "tasks-editor-title");
  document.body.append(editorDialog);

  const detailDialog = document.createElement("dialog");
  detailDialog.id = "tasks-detail-dialog";
  detailDialog.className = "rem-dialog rem-dialog--wide";
  detailDialog.setAttribute("aria-labelledby", "tasks-detail-title");
  document.body.append(detailDialog);

  const notDoneDialog = document.createElement("dialog");
  notDoneDialog.id = "tasks-not-done-dialog";
  notDoneDialog.className = "rem-dialog";
  notDoneDialog.style.maxWidth = "460px";
  notDoneDialog.setAttribute("aria-labelledby", "tasks-not-done-title");
  document.body.append(notDoneDialog);

  const ctxMenu = createContextMenu();
  document.body.append(ctxMenu.el);

  function showToast(kicker, title, bodyText, onOpen) {
    const host = document.getElementById("reminders-toast-host");
    if (!host) return;
    const toast = node("div", undefined, "reminders-toast reminders-toast--admin-event");
    const head = node("div", undefined, "reminders-toast__head");
    const left = node("div");
    left.append(node("div", kicker, "reminders-toast__kicker"), node("div", title, "reminders-toast__title"));
    const closeBtn = node("button", "×", "reminders-toast__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    closeBtn.addEventListener("click", () => toast.remove());
    head.append(left, closeBtn);
    toast.append(head);
    if (bodyText) toast.append(node("p", bodyText, "rem-card__body"));
    if (typeof onOpen === "function") {
      const actions = node("div", undefined, "rem-card__actions");
      const openBtn = node("button", "Открыть задачу", "rem-mini-btn");
      openBtn.type = "button";
      openBtn.addEventListener("click", () => { toast.remove(); onOpen(); });
      actions.append(openBtn);
      toast.append(actions);
    }
    host.append(toast);
    window.setTimeout(() => toast.remove(), 12_000);
  }

  function jumpToTaskLink(link) {
    if (!link?.kind) return;
    if (detailDialog.open) detailDialog.close();
    if (link.kind === "markup" && link.query) {
      openPricingSearch(link.query);
      return;
    }
    openFunction(link.kind);
    if (link.query) {
      window.setTimeout(() => {
        if (link.kind === "nomenclature") {
          const input = document.getElementById("nomenclature-stock-query");
          if (input) { input.value = link.query; input.dispatchEvent(new Event("input", { bubbles: true })); input.focus(); }
        } else if (link.kind === "customers") {
          const input = document.querySelector("#customers-function .dg-search__input");
          if (input) { input.value = link.query; input.dispatchEvent(new Event("input", { bubbles: true })); }
        } else if (link.kind === "repairs") {
          const input = document.querySelector("#repairs-function input[type='search']");
          if (input) { input.value = link.query; input.dispatchEvent(new Event("input", { bubbles: true })); }
        }
      }, 120);
    }
  }

  // --- Summary & Badge ---
  let lastSummaryJson = "";
  function applySummary(summary, { silent = false } = {}) {
    if (!summary) return;
    const nextJson = JSON.stringify(summary);
    const changed = nextJson !== lastSummaryJson;
    lastSummaryJson = nextJson;
    state.summary = summary;

    const user = getCurrentUser();
    const openCount = summary.openMineCount || 0;
    const hasOverdue = (summary.overdueMineCount || 0) > 0 || (user?.isAdmin && (summary.assignedNotDoneCount || 0) > 0);
    if (topbarBtn && topbarBadge) {
      topbarBtn.classList.toggle("has-due", openCount > 0 && !hasOverdue);
      topbarBtn.classList.toggle("has-overdue", hasOverdue);
      topbarBadge.hidden = openCount === 0;
      topbarBadge.textContent = openCount > 99 ? "99+" : String(openCount);
      topbarBtn.title = openCount > 0 ? `Задачи (в работе/к выполнению: ${openCount})` : "Задачи";
      topbarBtn.setAttribute("aria-label", topbarBtn.title);
    }
    updateScopeTabBadges();
    updateRailStats();
    if (changed && !silent) {
      document.dispatchEvent(new CustomEvent("aggregator-tasks-summary-changed", { detail: { summary } }));
    }
  }

  // --- Mutations ---
  async function setStatus(taskId, status, note = "") {
    const res = await apiJson(`/api/tasks/${taskId}/status`, {
      method: "POST",
      body: { status, note },
    });
    if (res.summary) applySummary(res.summary);
    if (state.active) void loadList();
    return res;
  }

  function promptNotDone(item) {
    notDoneDialog.replaceChildren();
    const head = node("header", undefined, "rem-dialog__head");
    const h2 = node("h2", "Отметить как невыполненную", "rem-dialog__title");
    h2.id = "tasks-not-done-title";
    const closeX = createFormCloseButton({ ariaLabel: "Закрыть", title: "Закрыть", onClick: () => notDoneDialog.close() });
    head.append(h2, closeX);

    const form = document.createElement("form");
    const body = node("div", undefined, "rem-dialog__body");
    body.append(node("div", item.title, "rem-card__title"));
    const field = node("div", undefined, "dg-field");
    const input = node("textarea", undefined, "dg-textarea");
    input.id = "tasks-not-done-reason";
    input.rows = 2;
    input.maxLength = 1000;
    input.placeholder = "Причина (например: нет детали на складе, клиент перенёс визит)…";
    input.value = item.myAssignee?.statusNote || "";
    field.append(node("label", "Причина / комментарий (необязательно)", "dg-field__label"), input);
    body.append(field);

    const footer = node("footer", undefined, "rem-dialog__footer");
    const cancelBtn = node("button", "Отмена", "dg-btn");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => notDoneDialog.close());
    const confirmBtn = node("button", "✕ Отметить невыполненной", "dg-btn rem-mini-btn--danger");
    confirmBtn.type = "submit";
    confirmBtn.id = "tasks-not-done-confirm";
    const right = node("div", undefined, "rem-dialog__footer-right");
    right.append(cancelBtn, confirmBtn);
    footer.append(right);

    form.append(body, footer);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      confirmBtn.disabled = true;
      try {
        await setStatus(item.id, "not_done", input.value.trim());
        notDoneDialog.close();
        if (detailDialog.open) void openDetailDialog(item.id);
      } finally {
        confirmBtn.disabled = false;
      }
    });

    notDoneDialog.append(head, form);
    notDoneDialog.showModal();
    input.focus();
  }

  async function toggleDoneQuick(item) {
    const current = item.myAssignee?.status;
    const next = current === "done" ? "todo" : "done";
    await setStatus(item.id, next, "");
  }

  async function deleteTask(item) {
    const ok = await dgConfirmDialog({
      title: "Удалить задачу?",
      text: `Задача «${item.title}» будет удалена без возможности восстановления.`,
      confirmLabel: "Удалить",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!ok) return false;
    const res = await apiJson(`/api/tasks/${item.id}`, { method: "DELETE" });
    if (res.summary) applySummary(res.summary);
    state.selectedIds.delete(item.id);
    if (detailDialog.open) detailDialog.close();
    if (state.active) void loadList();
    return true;
  }

  // --- Main Section Layout (#tasks-function) ---
  const shell = node("div", undefined, "dg-shell");
  const titleHidden = node("h2", "Задачи", "visually-hidden");
  titleHidden.id = "tasks-title";
  shell.append(titleHidden);

  const toolbar = node("div", undefined, "dg-toolbar");
  const toolbarLeft = node("div", undefined, "dg-toolbar__left");
  const createBtn = node("button", "+ Новая задача", "dg-btn dg-btn--primary");
  createBtn.type = "button";
  createBtn.id = "tasks-create-btn";
  createBtn.addEventListener("click", () => void openEditorDialog(null));

  const scopeTabsEl = node("div", undefined, "rem-scope-tabs");
  scopeTabsEl.setAttribute("role", "tablist");
  const scopeButtons = new Map();

  function renderScopeTabs() {
    scopeTabsEl.replaceChildren();
    scopeButtons.clear();
    const user = getCurrentUser();
    const defs = user?.isAdmin
      ? [
        { id: "mine", label: "Мои задачи" },
        { id: "assigned", label: "Поставленные" },
        { id: "all", label: "Все задачи" },
        { id: "done", label: "Выполненные" },
        { id: "not_done", label: "Не выполненные" },
      ]
      : [
        { id: "mine", label: "Мои задачи" },
        { id: "done", label: "Выполненные" },
        { id: "not_done", label: "Не выполненные" },
      ];
    if (!defs.some((d) => d.id === state.scope)) state.scope = "mine";
    for (const def of defs) {
      const btn = node("button", undefined, `rem-scope-tab${state.scope === def.id ? " is-active" : ""}`);
      btn.type = "button";
      btn.dataset.scope = def.id;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(state.scope === def.id));
      const lbl = node("span", def.label);
      const count = node("span", "", "rem-scope-tab__count");
      count.hidden = true;
      btn.append(lbl, count);
      btn.addEventListener("click", () => {
        if (state.scope === def.id) return;
        state.scope = def.id;
        for (const [key, entry] of scopeButtons.entries()) {
          entry.btn.classList.toggle("is-active", key === def.id);
          entry.btn.setAttribute("aria-selected", String(key === def.id));
        }
        state.selectedIds.clear();
        state.anchorId = null;
        void loadList();
      });
      scopeButtons.set(def.id, { btn, count });
      scopeTabsEl.append(btn);
    }
    updateScopeTabBadges();
  }

  function updateScopeTabBadges() {
    const mineEntry = scopeButtons.get("mine");
    if (mineEntry) {
      const n = state.summary.openMineCount || 0;
      mineEntry.count.hidden = n === 0;
      mineEntry.count.textContent = String(n);
      mineEntry.count.classList.toggle("rem-scope-tab__count--danger", (state.summary.overdueMineCount || 0) > 0);
    }
    const assignedEntry = scopeButtons.get("assigned");
    if (assignedEntry) {
      const n = state.summary.assignedOpenCount || 0;
      assignedEntry.count.hidden = n === 0;
      assignedEntry.count.textContent = String(n);
      assignedEntry.count.classList.toggle("rem-scope-tab__count--danger", (state.summary.assignedOverdueCount || 0) > 0);
    }
    const notDoneEntry = scopeButtons.get("not_done");
    if (notDoneEntry) {
      const user = getCurrentUser();
      const n = user?.isAdmin ? (state.summary.assignedNotDoneCount || 0) + (state.summary.notDoneMineCount || 0) : (state.summary.notDoneMineCount || 0);
      notDoneEntry.count.hidden = n === 0;
      notDoneEntry.count.textContent = String(n);
      notDoneEntry.count.classList.toggle("rem-scope-tab__count--danger", n > 0);
    }
  }

  toolbarLeft.append(createBtn, scopeTabsEl);

  const toolbarRight = node("div", undefined, "dg-toolbar__right");
  const searchCtrl = createToolbarSearch({
    id: "tasks-search-input",
    placeholder: "Поиск задач…",
    ariaLabel: "Поиск по задачам",
    onInput: (val) => {
      state.search = val;
      if (state.searchTimer) window.clearTimeout(state.searchTimer);
      state.searchTimer = window.setTimeout(() => void loadList(), 180);
    },
    onClear: () => {
      state.search = "";
      void loadList();
    },
  });

  const moreBtn = createMoreMenuButton({
    id: "tasks-more-menu",
    onRefresh: () => void loadList(),
    items: [
      {
        label: "Изменить форму (колонки)…",
        icon: ICONS.columns,
        onClick: () => openColumnOrderDialog({
          title: "Настройка колонок — Задачи",
          items: state.columns.filter((c) => !c.fixed).map((c) => ({ id: c.key, label: c.label })),
          defaultItems: DEFAULT_COLUMNS.filter((c) => !c.fixed).map((c) => ({ id: c.key, label: c.label })),
          hiddenIds: state.columns.filter((c) => c.hidden).map((c) => c.key),
          onApply: ({ order, hiddenIds }) => {
            saveColumns(["check", ...order, "actions"], hiddenIds);
            state.columns = loadSavedColumns();
            rebuildTable();
            renderRows();
          },
        }),
      },
    ],
  });

  toolbarRight.append(searchCtrl.el, moreBtn);
  toolbar.append(toolbarLeft, toolbarRight);
  shell.append(toolbar);

  // Fast Inline Quick-Add Bar
  const quickBar = document.createElement("form");
  quickBar.className = "tasks-quickbar";
  const quickInput = node("input", undefined, "dg-input tasks-quickbar__input");
  quickInput.id = "tasks-quick-title";
  quickInput.type = "text";
  quickInput.maxLength = 200;
  quickInput.placeholder = "Быстро добавить задачу… (введите название и нажмите Enter)";
  let quickAssigneeId = "";
  const quickAssigneeSelect = createUiKitSelect({
    ariaLabel: "Исполнитель для быстрой задачи",
    value: "",
    options: [{ value: "", label: "Себе" }],
    onChange: (v) => { quickAssigneeId = v; },
  });
  quickAssigneeSelect.el.classList.add("tasks-quickbar__assignee");
  quickAssigneeSelect.el.hidden = true;

  const quickSubmitBtn = node("button", "Добавить", "dg-btn tasks-quickbar__submit");
  quickSubmitBtn.type = "submit";
  quickSubmitBtn.id = "tasks-quick-submit";

  quickBar.append(quickInput, quickAssigneeSelect.el, quickSubmitBtn);
  quickBar.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = quickInput.value.trim();
    if (!title) { quickInput.focus(); return; }
    quickSubmitBtn.disabled = true;
    try {
      const user = getCurrentUser();
      const body = { title, priority: "normal" };
      if (user?.isAdmin && quickAssigneeId && quickAssigneeId !== user.id) {
        body.targetMode = "user";
        body.assigneeUserIds = [quickAssigneeId];
      } else {
        body.targetMode = "self";
      }
      const res = await apiJson("/api/tasks", { method: "POST", body });
      quickInput.value = "";
      if (res.summary) applySummary(res.summary);
      void loadList();
    } catch (err) {
      showToast("Ошибка", err instanceof Error ? err.message : "Не удалось добавить задачу");
    } finally {
      quickSubmitBtn.disabled = false;
    }
  });
  shell.append(quickBar);

  // Main split area: table + collapsible filter rail
  const mainBody = node("div", undefined, "rem-main-body");
  const tableArea = node("div", undefined, "rem-table-area");
  const tableScroll = node("div", undefined, "dg-scroll rem-table-scroll");
  const mobileList = node("div", undefined, "tasks-mobile-list");

  let grid = null;
  function rebuildTable() {
    tableScroll.replaceChildren();
    const visibleCols = state.columns.filter((c) => !c.hidden);
    grid = createDataGridTable("tasks-ledger", visibleCols, "dg-table--ledger mt-table", {
      sortKey: state.sortKey,
      sortDir: state.sortDir,
      onSort: (key) => {
        if (state.sortKey === key) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else { state.sortKey = key; state.sortDir = "asc"; }
        grid.setSort(state.sortKey, state.sortDir);
        renderRows();
      },
    });
    attachPcRowSelectionGuard(grid.tbody);
    grid.tbody.addEventListener("click", (e) => {
      if (e.target.closest("button, a, input")) return;
      const tr = e.target.closest("tr.dg-row");
      if (!tr?.dataset.id) return;
      const res = applyPcRowSelectionClick(e, {
        key: tr.dataset.id,
        orderedKeys: getSortedItems().map((i) => i.id),
        selectedSet: state.selectedIds,
        anchorKey: state.anchorId,
      });
      state.anchorId = res.anchorKey;
      syncRowSelectionClasses();
    });
    grid.tbody.addEventListener("dblclick", (e) => {
      if (e.target.closest("button, a, input")) return;
      const tr = e.target.closest("tr.dg-row");
      if (tr?.dataset.id) void openDetailDialog(tr.dataset.id);
    });
    grid.tbody.addEventListener("contextmenu", (e) => {
      const tr = e.target.closest("tr.dg-row");
      if (!tr?.dataset.id) return;
      e.preventDefault();
      if (!state.selectedIds.has(tr.dataset.id)) {
        state.selectedIds.clear();
        state.selectedIds.add(tr.dataset.id);
        state.anchorId = tr.dataset.id;
        syncRowSelectionClasses();
      }
      const item = state.items.find((i) => i.id === tr.dataset.id);
      if (item) openRowContextMenu(e, item);
    });
    tableScroll.append(grid.tableEl);
  }

  function openRowContextMenu(event, item) {
    const items = [
      { label: "Открыть задачу", icon: ICONS.openDoc, onClick: () => void openDetailDialog(item.id) },
    ];
    if (item.canChangeStatus) {
      items.push({ divider: true });
      items.push({ label: "Отметить выполненной", icon: ICONS.check, onClick: () => void setStatus(item.id, "done", "") });
      items.push({ label: "Взять в работу", onClick: () => void setStatus(item.id, "in_progress", "") });
      items.push({ label: "Вернуть к выполнению", onClick: () => void setStatus(item.id, "todo", "") });
      items.push({ label: "Отметить невыполненной…", icon: ICONS.close, danger: true, onClick: () => promptNotDone(item) });
    }
    if (item.canEdit || item.canDelete) items.push({ divider: true });
    if (item.canEdit) {
      items.push({ label: "Редактировать", icon: ICONS.pencil, onClick: () => void openEditorDialog(item.id) });
      items.push({ label: "Дублировать", icon: ICONS.copy, onClick: () => void openEditorDialog(item.id, { duplicate: true }) });
    }
    if (item.canDelete) {
      items.push({ label: "Удалить", icon: ICONS.trash, danger: true, onClick: () => void deleteTask(item) });
    }
    ctxMenu.open(event, items);
  }

  const footer = node("div", undefined, "dg-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const totalCountEl = node("span", "Всего: 0");
  footerLeft.append(totalCountEl);
  const footerRight = node("div", undefined, "dg-footer__right");
  const navCluster = createListNavCluster({
    onTop: () => moveSelectionBy("top"),
    onUp: () => moveSelectionBy(-1),
    onDown: () => moveSelectionBy(1),
    onEnd: () => moveSelectionBy("end"),
  });
  footerRight.append(navCluster.el);
  footer.append(footerLeft, footerRight);
  tableArea.append(tableScroll, mobileList, footer);

  // Right Collapsible Filter Rail
  const railCtrl = createCollapsibleFilterRail({
    storageKey: RAIL_STORAGE_KEY,
    defaultWidth: 248,
    minWidth: 200,
    maxWidth: 340,
    defaultOpen: true,
    ariaLabel: "Фильтры задач",
  });
  railCtrl.el.classList.add("tasks-rail-host-pc");

  const railBody = node("div", undefined, "rem-rail-body");
  const railStats = node("div", undefined, "rem-rail-summary");
  const statOpenVal = node("span", "0", "rem-stat-box__val");
  const statDoneVal = node("span", "0", "rem-stat-box__val");
  const statNotDoneVal = node("span", "0", "rem-stat-box__val");
  const statOverdueVal = node("span", "0", "rem-stat-box__val");

  const makeStat = (valEl, label, danger = false) => {
    const box = node("div", undefined, `rem-stat-box${danger ? " rem-stat-box--danger" : ""}`);
    box.append(valEl, node("span", label, "rem-stat-box__lbl"));
    return box;
  };
  railStats.append(
    makeStat(statOpenVal, "В работе / план"),
    makeStat(statDoneVal, "Выполнено"),
    makeStat(statNotDoneVal, "Не выполнено", true),
    makeStat(statOverdueVal, "Просрочено", true),
  );

  const statusFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по статусу",
    value: "",
    options: [
      { value: "", label: "Любой статус" },
      { value: "todo", label: "К выполнению" },
      { value: "in_progress", label: "В работе" },
      { value: "done", label: "Выполнено" },
      { value: "not_done", label: "Не выполнено" },
      { value: "overdue", label: "Просрочено" },
    ],
    onChange: (v) => { state.status = v; updateRailFilterBadge(); void loadList(); },
  });

  const priorityFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по приоритету",
    value: "",
    options: [
      { value: "", label: "Любой приоритет" },
      { value: "urgent", label: "Срочный" },
      { value: "high", label: "Высокий" },
      { value: "normal", label: "Обычный" },
      { value: "low", label: "Низкий" },
    ],
    onChange: (v) => { state.priority = v; updateRailFilterBadge(); void loadList(); },
  });

  const sourceFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по источнику",
    value: "",
    options: [
      { value: "", label: "Все задачи" },
      { value: "admin", label: "От администратора" },
      { value: "personal", label: "Личные" },
    ],
    onChange: (v) => { state.source = v; updateRailFilterBadge(); void loadList(); },
  });

  const assigneeFilterField = node("div", undefined, "dg-field");
  assigneeFilterField.hidden = true;
  const assigneeFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по сотруднику",
    value: "",
    options: [{ value: "", label: "Все сотрудники" }],
    onChange: (v) => { state.assigneeId = v; updateRailFilterBadge(); void loadList(); },
  });
  assigneeFilterField.append(node("span", "Исполнитель", "dg-field__label"), assigneeFilterSelect.el);

  const resetFiltersBtn = node("button", "Сбросить фильтры", "dg-btn");
  resetFiltersBtn.type = "button";
  resetFiltersBtn.hidden = true;
  resetFiltersBtn.addEventListener("click", () => {
    state.status = "";
    state.priority = "";
    state.source = "";
    state.assigneeId = "";
    statusFilterSelect.setValue("");
    priorityFilterSelect.setValue("");
    sourceFilterSelect.setValue("");
    assigneeFilterSelect.setValue("");
    updateRailFilterBadge();
    void loadList();
  });

  const makeRailField = (label, el) => {
    const f = node("div", undefined, "dg-field");
    f.append(node("span", label, "dg-field__label"), el);
    return f;
  };

  railBody.append(
    railStats,
    makeRailField("Статус", statusFilterSelect.el),
    makeRailField("Приоритет", priorityFilterSelect.el),
    makeRailField("Источник", sourceFilterSelect.el),
    assigneeFilterField,
    resetFiltersBtn,
  );
  railCtrl.rail.append(railBody);

  function updateRailFilterBadge() {
    const count = [state.status, state.priority, state.source, state.assigneeId].filter(Boolean).length;
    railCtrl.setActiveCount(count);
    resetFiltersBtn.hidden = count === 0;
  }

  function updateRailStats() {
    const user = getCurrentUser();
    if (user?.isAdmin && (state.scope === "assigned" || state.scope === "all")) {
      statOpenVal.textContent = String(state.summary.assignedOpenCount || 0);
      statDoneVal.textContent = String(state.summary.assignedDoneCount || 0);
      statNotDoneVal.textContent = String(state.summary.assignedNotDoneCount || 0);
      statOverdueVal.textContent = String(state.summary.assignedOverdueCount || 0);
    } else {
      statOpenVal.textContent = String(state.summary.openMineCount || 0);
      statDoneVal.textContent = String(state.summary.doneMineCount || 0);
      statNotDoneVal.textContent = String(state.summary.notDoneMineCount || 0);
      statOverdueVal.textContent = String(state.summary.overdueMineCount || 0);
    }
  }

  mainBody.append(tableArea, railCtrl.el);
  shell.append(mainBody);
  sectionEl.replaceChildren(shell);

  rebuildTable();

  attachPcListKeyboardNav({
    isActive: () => state.active && !sectionEl.hidden && isPcDesktopWorkspace() && !editorDialog.open && !detailDialog.open && !notDoneDialog.open && !ctxMenu.isOpen(),
    moveSelection: (delta) => moveSelectionBy(delta),
    openSelected: () => {
      const id = state.anchorId || [...state.selectedIds][0];
      if (id) void openDetailDialog(id);
    },
    onDelete: () => {
      const id = state.anchorId || [...state.selectedIds][0];
      const item = state.items.find((i) => i.id === id);
      if (item && item.canDelete) void deleteTask(item);
    },
    onSelectAll: () => {
      state.selectedIds.clear();
      for (const item of getSortedItems()) state.selectedIds.add(item.id);
      syncRowSelectionClasses();
    },
  });

  function getSortedItems() {
    const dir = state.sortDir === "desc" ? -1 : 1;
    return [...state.items].sort((a, b) => {
      const key = state.sortKey;
      if (key === "priority") return ((PRIORITY_WEIGHT[a.priority] ?? 2) - (PRIORITY_WEIGHT[b.priority] ?? 2)) * dir;
      if (key === "title") return compareGridValues(a.title, b.title, state.sortDir);
      if (key === "assignees") return compareGridValues(describeTaskAssignees(a), describeTaskAssignees(b), state.sortDir);
      if (key === "creator") return compareGridValues(a.createdByFio, b.createdByFio, state.sortDir);
      if (key === "deadline") return ((a.deadlineAt ?? 9e15) - (b.deadlineAt ?? 9e15)) * dir;
      const aS = describeTaskStatus(a).key;
      const bS = describeTaskStatus(b).key;
      return ((STATUS_WEIGHT[aS] ?? 1) - (STATUS_WEIGHT[bS] ?? 1)) * dir || (b.updatedAt - a.updatedAt);
    });
  }

  function syncRowSelectionClasses() {
    if (!grid?.tbody) return;
    for (const tr of grid.tbody.querySelectorAll("tr.dg-row")) {
      tr.classList.toggle("is-selected", state.selectedIds.has(tr.dataset.id));
    }
  }

  function moveSelectionBy(delta) {
    const sorted = getSortedItems();
    if (sorted.length === 0) return;
    const keys = sorted.map((i) => i.id);
    let idx = state.anchorId ? keys.indexOf(state.anchorId) : -1;
    if (delta === "top") idx = 0;
    else if (delta === "end") idx = keys.length - 1;
    else if (idx < 0) idx = delta > 0 ? 0 : keys.length - 1;
    else idx = Math.max(0, Math.min(keys.length - 1, idx + delta));
    const targetId = keys[idx];
    state.selectedIds.clear();
    state.selectedIds.add(targetId);
    state.anchorId = targetId;
    syncRowSelectionClasses();
    const tr = grid?.tbody?.querySelector(`tr.dg-row[data-id="${CSS.escape(targetId)}"]`);
    tr?.scrollIntoView({ block: "nearest" });
  }

  function buildCheckButton(item) {
    const statusKey = item.myAssignee?.status ?? describeTaskStatus(item).key;
    const btn = node(
      "button",
      statusKey === "done" ? "✓" : statusKey === "not_done" ? "✕" : statusKey === "in_progress" ? "▶" : "",
      `task-check-btn${statusKey === "done" ? " is-done" : statusKey === "not_done" ? " is-not-done" : statusKey === "in_progress" ? " is-in-progress" : ""}`,
    );
    btn.type = "button";
    btn.disabled = !item.canChangeStatus;
    btn.title = statusKey === "done" ? "Снять отметку «Выполнено»" : "Отметить выполненной";
    btn.setAttribute("aria-label", btn.title);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      void toggleDoneQuick(item);
    });
    return btn;
  }

  function buildMobileCard(item) {
    const st = describeTaskStatus(item);
    const isOverdue = Boolean(item.myAssignee?.isOverdue || (!item.myAssignee && item.overdueAssigneeCount > 0));
    const card = node(
      "article",
      undefined,
      `rem-card rem-card--priority-${item.priority}${st.key === "not_done" || isOverdue ? " rem-card--overdue" : ""}`,
    );
    card.dataset.taskId = item.id;

    const head = node("div", undefined, "task-mcard__head");
    head.append(buildCheckButton(item));
    const headBody = node("div", undefined, "task-mcard__head-body");
    const top = node("div", undefined, "rem-card__top");
    const titleEl = node("h3", item.title, "rem-card__title");
    if (st.key === "done") titleEl.style.textDecoration = "line-through";
    titleEl.addEventListener("click", () => void openDetailDialog(item.id));
    top.append(titleEl, createPill(st.text, st.cls));
    headBody.append(top);
    head.append(headBody);
    card.append(head);

    const note = item.myAssignee?.statusNote || item.assigneesPreview.find((a) => a.statusNote)?.statusNote || "";
    if (note) {
      card.append(node("p", `Причина / отчёт: ${note}`, "rem-card__body task-cell-sub--reason"));
    } else if (item.description) {
      card.append(node("p", item.description.length > 140 ? `${item.description.slice(0, 140)}…` : item.description, "rem-card__body"));
    }

    const meta = node("div", undefined, "rem-card__meta");
    meta.append(createPill(PRIORITY_LABELS[item.priority] || "Обычный", `rem-pill--${item.priority}`));
    meta.append(item.assignedByAdmin ? createPill(`От админа: ${formatShortFio(item.createdByFio)}`, "rem-pill--admin") : createPill("Личная", "rem-pill--personal"));
    if (state.scope === "assigned" || state.scope === "all") {
      meta.append(node("span", `Кому: ${describeTaskAssignees(item)}`));
    }
    if (item.checklistTotal > 0) {
      meta.append(node("span", `☑ ${item.checklistDone}/${item.checklistTotal}`, `task-checklist-chip${item.checklistDone === item.checklistTotal ? " is-all-done" : ""}`));
    }
    if (item.deadlineAt) {
      meta.append(node("span", `Срок: ${formatSamaraShort(item.deadlineAt)}`));
    }
    if (item.link) {
      const linkBtn = node("button", `↗ ${item.link.label}`, "rem-pill rem-pill--link");
      linkBtn.type = "button";
      linkBtn.addEventListener("click", (e) => { e.stopPropagation(); jumpToTaskLink(item.link); });
      meta.append(linkBtn);
    }
    card.append(meta);

    const actions = node("div", undefined, "rem-card__actions");
    if (item.canChangeStatus) {
      const stKey = item.myAssignee?.status ?? st.key;
      const doneBtn = node("button", stKey === "done" ? "↩ Вернуть" : "✓ Выполнено", `rem-mini-btn${stKey === "done" ? "" : " rem-mini-btn--ok"}`);
      doneBtn.type = "button";
      doneBtn.addEventListener("click", (e) => { e.stopPropagation(); void toggleDoneQuick(item); });
      actions.append(doneBtn);

      if (stKey !== "not_done") {
        const failBtn = node("button", "✕ Не выполнено", "rem-mini-btn rem-mini-btn--danger");
        failBtn.type = "button";
        failBtn.addEventListener("click", (e) => { e.stopPropagation(); promptNotDone(item); });
        actions.append(failBtn);
      }
      if (stKey === "todo") {
        const wipBtn = node("button", "▶ В работе", "rem-mini-btn");
        wipBtn.type = "button";
        wipBtn.addEventListener("click", (e) => { e.stopPropagation(); void setStatus(item.id, "in_progress", ""); });
        actions.append(wipBtn);
      }
    }
    const openBtn = node("button", "Открыть", "rem-mini-btn");
    openBtn.type = "button";
    openBtn.addEventListener("click", (e) => { e.stopPropagation(); void openDetailDialog(item.id); });
    actions.append(openBtn);
    card.append(actions);
    return card;
  }

  function renderRows() {
    updateRailStats();
    const sorted = getSortedItems();
    totalCountEl.textContent = `Всего: ${sorted.length}`;

    const frag = document.createDocumentFragment();
    const visibleCols = state.columns.filter((c) => !c.hidden);

    for (const item of sorted) {
      const st = describeTaskStatus(item);
      const isOverdue = Boolean(item.myAssignee?.isOverdue || (!item.myAssignee && item.overdueAssigneeCount > 0));
      const rowCls = `dg-row${state.selectedIds.has(item.id) ? " is-selected" : ""}${st.key === "done" ? " task-row--done" : ""}${st.key === "not_done" ? " task-row--not-done" : ""}${isOverdue && st.key !== "done" && st.key !== "not_done" ? " task-row--overdue" : ""}`;
      const tr = node("tr", undefined, rowCls);
      tr.dataset.id = item.id;

      for (const col of visibleCols) {
        const td = document.createElement("td");
        if (col.key === "check") {
          td.style.textAlign = "center";
          td.append(buildCheckButton(item));
        } else if (col.key === "priority") {
          td.append(createPill(PRIORITY_LABELS[item.priority] || "Обычный", `rem-pill--${item.priority}`));
        } else if (col.key === "title") {
          const wrap = node("div", undefined, "task-cell-title-wrap");
          const line = node("div", undefined, "task-cell-title-line");
          const titleSpan = node("span", item.title, "task-cell-title");
          titleSpan.title = item.title;
          line.append(titleSpan);
          if (item.checklistTotal > 0) {
            line.append(node("span", `☑ ${item.checklistDone}/${item.checklistTotal}`, `task-checklist-chip${item.checklistDone === item.checklistTotal ? " is-all-done" : ""}`));
          }
          wrap.append(line);
          const reasonNote = item.myAssignee?.statusNote || item.assigneesPreview.find((a) => a.status === "not_done" && a.statusNote)?.statusNote || "";
          if (reasonNote) {
            const sub = node("span", `Комментарий: ${reasonNote}`, `task-cell-sub${st.key === "not_done" ? " task-cell-sub--reason" : ""}`);
            sub.title = reasonNote;
            wrap.append(sub);
          } else if (item.description || item.link) {
            const parts = [];
            if (item.link) parts.push(`↗ ${item.link.label}${item.link.query ? `: ${item.link.query}` : ""}`);
            if (item.description) parts.push(item.description);
            const sub = node("span", parts.join(" · "), "task-cell-sub");
            sub.title = parts.join(" · ");
            wrap.append(sub);
          }
          td.append(wrap);
        } else if (col.key === "assignees") {
          const text = describeTaskAssignees(item);
          td.textContent = text;
          td.title = item.assigneesPreview.map((a) => a.userFio).join(", ") || text;
        } else if (col.key === "deadline") {
          td.textContent = item.deadlineAt ? formatSamaraShort(item.deadlineAt) : "—";
          td.style.fontVariantNumeric = "tabular-nums";
          if (item.deadlineAt) td.title = formatSamaraFull(item.deadlineAt);
        } else if (col.key === "status") {
          td.append(createPill(st.text, st.cls));
        } else if (col.key === "creator") {
          td.textContent = item.assignedByAdmin ? formatShortFio(item.createdByFio) : "Личная";
          td.title = item.createdByFio;
        } else if (col.key === "actions") {
          td.className = "mt-sticky-actions task-actions-cell";
          const box = node("div", undefined, "rem-row-actions");
          if (item.canChangeStatus) {
            const cur = item.myAssignee?.status ?? st.key;
            const okBtn = node("button", cur === "done" ? "↩" : "✓ Готово", `rem-mini-btn${cur === "done" ? "" : " rem-mini-btn--ok"}`);
            okBtn.type = "button";
            okBtn.title = cur === "done" ? "Вернуть к выполнению" : "Отметить выполненной";
            okBtn.addEventListener("click", (e) => { e.stopPropagation(); void toggleDoneQuick(item); });
            box.append(okBtn);

            if (cur !== "not_done") {
              const failBtn = node("button", "✕", "rem-mini-btn rem-mini-btn--danger");
              failBtn.type = "button";
              failBtn.title = "Отметить невыполненной";
              failBtn.setAttribute("aria-label", "Отметить невыполненной");
              failBtn.addEventListener("click", (e) => { e.stopPropagation(); promptNotDone(item); });
              box.append(failBtn);
            }
          }
          if (item.link) {
            const goBtn = node("button", "↗", "rem-mini-btn");
            goBtn.type = "button";
            goBtn.title = `Перейти: ${item.link.label}`;
            goBtn.addEventListener("click", (e) => { e.stopPropagation(); jumpToTaskLink(item.link); });
            box.append(goBtn);
          }
          td.append(box);
        }
        tr.append(td);
      }
      frag.append(tr);
    }

    grid.tbody.replaceChildren(frag);
    syncTableEmptyState(tableScroll, {
      visible: sorted.length === 0,
      title: "Задач нет",
      hint: state.search || state.status || state.priority || state.source || state.assigneeId
        ? "Измените фильтры или поисковый запрос"
        : "Добавьте задачу в быстрой строке выше или нажмите «+ Новая задача»",
    });

    const mFrag = document.createDocumentFragment();
    if (sorted.length === 0) {
      mFrag.append(node("div", "Задач по выбранному фильтру нет.", "reminders-popover__empty"));
    } else {
      for (const item of sorted) mFrag.append(buildMobileCard(item));
    }
    mobileList.replaceChildren(mFrag);
  }

  async function loadAssignees() {
    try {
      const data = await apiJson("/api/tasks/assignees");
      state.assignees = {
        users: Array.isArray(data?.users) ? data.users : [],
        positions: Array.isArray(data?.positions) ? data.positions : [],
      };
      const user = getCurrentUser();
      const showAdminPickers = Boolean(user?.isAdmin && state.assignees.users.length > 0);
      assigneeFilterField.hidden = !showAdminPickers;
      quickAssigneeSelect.el.hidden = !showAdminPickers;
      if (showAdminPickers) {
        assigneeFilterSelect.setOptions([
          { value: "", label: "Все сотрудники" },
          ...state.assignees.users.map((u) => ({ value: u.id, label: u.fio })),
        ]);
        quickAssigneeSelect.setOptions([
          { value: "", label: "Себе" },
          ...state.assignees.users.filter((u) => u.id !== user.id).map((u) => ({ value: u.id, label: `→ ${formatShortFio(u.fio)}` })),
        ]);
      }
    } catch { /* ignore */ }
  }

  async function loadList() {
    if (state.listAbort) state.listAbort.abort();
    const controller = new AbortController();
    state.listAbort = controller;
    try {
      const params = new URLSearchParams({ scope: state.scope });
      if (state.status) params.set("status", state.status);
      if (state.priority) params.set("priority", state.priority);
      if (state.source) params.set("source", state.source);
      if (state.assigneeId) params.set("assigneeId", state.assigneeId);
      if (state.search.trim()) params.set("q", state.search.trim());
      const data = await apiJson(`/api/tasks?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      state.items = Array.isArray(data.items) ? data.items : [];
      if (data.summary) applySummary(data.summary);
      renderRows();
    } catch (err) {
      if (controller.signal.aborted) return;
      syncTableEmptyState(tableScroll, {
        visible: true,
        title: "Не удалось загрузить задачи",
        hint: err instanceof Error ? err.message : "Повторите попытку",
      });
    }
  }

  // --- Detail Dialog ---
  async function openDetailDialog(taskId) {
    let detail;
    try {
      const res = await apiJson(`/api/tasks/${taskId}`);
      detail = res.item;
    } catch (err) {
      showToast("Ошибка", err instanceof Error ? err.message : "Не удалось открыть задачу");
      return;
    }

    detailDialog.replaceChildren();
    const head = node("header", undefined, "rem-dialog__head");
    const headText = node("div");
    const titleEl = node("h2", detail.title, "rem-dialog__title");
    titleEl.id = "tasks-detail-title";
    headText.append(titleEl, node("p", `Постановщик: ${detail.createdByFio} · ${formatSamaraFull(detail.createdAt)}`, "rem-dialog__subtitle"));
    const closeX = createFormCloseButton({ ariaLabel: "Закрыть", title: "Закрыть", onClick: () => detailDialog.close() });
    head.append(headText, closeX);

    const body = node("div", undefined, "rem-dialog__body");
    const st = describeTaskStatus(detail);
    const badges = node("div", undefined, "rem-card__meta");
    const badgeNodes = [
      createPill(PRIORITY_LABELS[detail.priority] || "Обычный", `rem-pill--${detail.priority}`),
      createPill(st.text, st.cls),
      detail.assignedByAdmin ? createPill("Поставлено администратором", "rem-pill--admin") : createPill("Личная задача", "rem-pill--personal"),
      detail.completionMode === "shared" && detail.assigneeCount > 1 ? createPill("Общая задача на группу", "rem-pill--active") : null,
      detail.deadlineAt ? node("span", `Срок: ${formatSamaraFull(detail.deadlineAt)}`) : null,
    ].filter(Boolean);
    badges.append(...badgeNodes);
    body.append(badges);

    if (detail.description) {
      const descSec = node("div", undefined, "rem-form-section");
      descSec.append(node("h3", "Описание", "rem-form-section__title"), node("p", detail.description, "rem-card__body"));
      body.append(descSec);
    }

    if (detail.link) {
      const linkBtn = node("button", `↗ Перейти: ${detail.link.label}${detail.link.query ? ` (${detail.link.query})` : ""}`, "dg-btn");
      linkBtn.type = "button";
      linkBtn.style.alignSelf = "flex-start";
      linkBtn.addEventListener("click", () => jumpToTaskLink(detail.link));
      body.append(linkBtn);
    }

    // Status Switcher
    if (detail.canChangeStatus) {
      const stSec = node("div", undefined, "rem-form-section");
      stSec.append(node("h3", "Отметка выполнения", "rem-form-section__title"));
      const curStatus = detail.myAssignee?.status ?? st.key;
      const noteInput = node("input", undefined, "dg-input");
      noteInput.type = "text";
      noteInput.maxLength = 1000;
      noteInput.placeholder = "Комментарий / причина (например, почему не выполнено)…";
      noteInput.value = detail.myAssignee?.statusNote || "";

      const switcher = node("div", undefined, "task-status-switcher");
      const statusDefs = [
        { id: "todo", label: "☐ К выполнению" },
        { id: "in_progress", label: "▶ В работе" },
        { id: "done", label: "✓ Выполнено" },
        { id: "not_done", label: "✕ Не выполнено" },
      ];
      for (const sd of statusDefs) {
        const b = node("button", sd.label, `task-status-btn${curStatus === sd.id ? " is-active" : ""}`);
        b.type = "button";
        b.dataset.status = sd.id;
        b.addEventListener("click", async () => {
          b.disabled = true;
          try {
            await setStatus(detail.id, sd.id, noteInput.value.trim());
            await openDetailDialog(detail.id);
          } finally {
            b.disabled = false;
          }
        });
        switcher.append(b);
      }
      stSec.append(switcher, noteInput);
      body.append(stSec);
    }

    // Interactive Checklist
    if (detail.checklist.length > 0) {
      const clSec = node("div", undefined, "rem-form-section");
      clSec.append(node("h3", `Чек-лист (${detail.checklistDone}/${detail.checklistTotal})`, "rem-form-section__title"));
      const list = node("div", undefined, "task-checklist-list");
      for (const cl of detail.checklist) {
        const row = node("div", undefined, `task-checklist-item${cl.done ? " is-done" : ""}`);
        const chk = node("button", cl.done ? "✓" : "", `task-check-btn${cl.done ? " is-done" : ""}`);
        chk.type = "button";
        chk.disabled = !detail.canToggleChecklist;
        chk.setAttribute("aria-label", cl.title);
        chk.addEventListener("click", async () => {
          chk.disabled = true;
          try {
            const res = await apiJson(`/api/tasks/${detail.id}/checklist/${cl.id}/toggle`, {
              method: "POST",
              body: { done: !cl.done },
            });
            if (res.summary) applySummary(res.summary);
            if (state.active) void loadList();
            await openDetailDialog(detail.id);
          } finally {
            chk.disabled = false;
          }
        });
        row.append(chk, node("span", cl.title, "task-checklist-item__text"));
        if (cl.done && cl.doneByFio) {
          row.append(node("span", formatShortFio(cl.doneByFio), "task-checklist-item__meta"));
        }
        list.append(row);
      }
      clSec.append(list);
      body.append(clSec);
    }

    // Assignees progress table (Admin control)
    if (detail.assignees.length > 0 && (getCurrentUser()?.isAdmin || detail.assignees.length > 1)) {
      const asSec = node("div", undefined, "rem-form-section");
      asSec.append(node("h3", `Исполнители (${detail.doneAssigneeCount}/${detail.assigneeCount} выполнено)`, "rem-form-section__title"));
      const wrap = node("div", undefined, "mt-table-host");
      const table = node("table", undefined, "rem-detail-table");
      table.innerHTML = "<thead><tr><th>Сотрудник</th><th>Статус</th><th>Просмотрено</th><th>Причина / комментарий</th></tr></thead>";
      const tbody = document.createElement("tbody");
      for (const a of detail.assignees) {
        const tr = document.createElement("tr");
        const tdU = node("td", a.userFio);
        const tdS = document.createElement("td");
        tdS.append(createPill(STATUS_LABELS[a.status] || a.status, `task-pill--${a.status}`));
        const tdSeen = node("td", a.seenAt ? formatSamaraShort(a.seenAt) : "Не открывал");
        const tdNote = node("td", a.statusNote || "—");
        tr.append(tdU, tdS, tdSeen, tdNote);
        tbody.append(tr);
      }
      table.append(tbody);
      wrap.append(table);
      asSec.append(wrap);
      body.append(asSec);
    }

    // Comments & History
    const commSec = node("div", undefined, "rem-form-section");
    commSec.append(node("h3", "Комментарии и история", "rem-form-section__title"));
    const commForm = document.createElement("form");
    commForm.className = "task-comment-form";
    const commInput = node("input", undefined, "dg-input");
    commInput.type = "text";
    commInput.maxLength = 2000;
    commInput.placeholder = "Написать комментарий по задаче…";
    const commSend = node("button", "Отправить", "dg-btn");
    commSend.type = "submit";
    commForm.append(commInput, commSend);
    commForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = commInput.value.trim();
      if (!text) return;
      commSend.disabled = true;
      try {
        await apiJson(`/api/tasks/${detail.id}/comments`, { method: "POST", body: { body: text } });
        await openDetailDialog(detail.id);
      } finally {
        commSend.disabled = false;
      }
    });
    commSec.append(commForm);

    if (detail.comments.length > 0) {
      const ul = node("ul", undefined, "rem-timeline");
      for (const c of detail.comments.slice(0, 20)) {
        const li = node("li", undefined, "rem-timeline__item");
        li.append(
          node("span", `${formatShortFio(c.authorFio)}: ${c.body}`),
          node("span", formatSamaraShort(c.createdAt), "rem-timeline__time"),
        );
        ul.append(li);
      }
      commSec.append(ul);
    }
    body.append(commSec);

    const footer = node("footer", undefined, "rem-dialog__footer");
    const leftBtns = node("div", undefined, "rem-inline-row");
    if (detail.canEdit) {
      const editBtn = node("button", "Редактировать", "dg-btn");
      editBtn.type = "button";
      editBtn.addEventListener("click", () => { detailDialog.close(); void openEditorDialog(detail.id); });
      leftBtns.append(editBtn);
    }
    if (detail.canDelete) {
      const delBtn = node("button", "Удалить", "dg-btn rem-mini-btn--danger");
      delBtn.type = "button";
      delBtn.addEventListener("click", () => void deleteTask(detail));
      leftBtns.append(delBtn);
    }
    const closeFooterBtn = node("button", "Закрыть", "dg-btn");
    closeFooterBtn.type = "button";
    closeFooterBtn.addEventListener("click", () => detailDialog.close());
    footer.append(leftBtns, closeFooterBtn);

    detailDialog.append(head, body, footer);
    if (!detailDialog.open) detailDialog.showModal();
  }

  // --- Create / Edit Task Dialog ---
  async function openEditorDialog(existingId = null, { duplicate = false } = {}) {
    const user = getCurrentUser();
    const isAdmin = Boolean(user?.isAdmin);
    if (isAdmin && state.assignees.users.length === 0) await loadAssignees();

    let existing = null;
    if (existingId) {
      try {
        existing = (await apiJson(`/api/tasks/${existingId}`)).item;
      } catch (err) {
        showToast("Ошибка", err instanceof Error ? err.message : "Не удалось загрузить задачу");
        return;
      }
    }

    const isEditing = Boolean(existing && !duplicate);
    const selectedUsers = new Set(existing?.assignees ? existing.assignees.map((a) => a.userId) : (user?.id ? [user.id] : []));
    let targetModeVal = isAdmin ? (existing ? existing.targetMode : "self") : "self";
    let positionIdVal = existing?.targetPositionId || (state.assignees.positions[0]?.id || "");
    let completionModeVal = existing?.completionMode || "individual";
    let priorityVal = existing?.priority || "normal";
    let linkKindVal = existing?.link?.kind || "";
    const checklistDraft = existing?.checklist
      ? existing.checklist.map((c) => ({ id: duplicate ? null : c.id, title: c.title, done: duplicate ? false : c.done }))
      : [];

    editorDialog.replaceChildren();
    const head = node("header", undefined, "rem-dialog__head");
    const headText = node("div");
    const h2 = node("h2", isEditing ? "Редактировать задачу" : (duplicate ? "Копия задачи" : "Новая задача"), "rem-dialog__title");
    h2.id = "tasks-editor-title";
    headText.append(h2, node("p", isAdmin ? "Поставьте задачу сотруднику, группе или должности с чек-листом и сроком" : "Личная задача в вашем списке", "rem-dialog__subtitle"));
    const closeX = createFormCloseButton({ ariaLabel: "Закрыть", title: "Закрыть", onClick: () => editorDialog.close() });
    head.append(headText, closeX);

    const form = document.createElement("form");
    form.style.display = "flex";
    form.style.flexDirection = "column";
    form.style.flex = "1 1 auto";
    form.style.minHeight = "0";

    const body = node("div", undefined, "rem-dialog__body");
    const errorBox = node("div", "", "rem-error-banner");
    errorBox.hidden = true;
    body.append(errorBox);

    const grid1 = node("div", undefined, "rem-form-grid");
    const titleField = node("div", undefined, "dg-field rem-form-span2");
    const titleInput = node("input", undefined, "dg-input");
    titleInput.id = "task-ed-title";
    titleInput.type = "text";
    titleInput.required = true;
    titleInput.maxLength = 200;
    titleInput.placeholder = "Например: Подготовить Toyota Camry к выдаче или сверить приход…";
    titleInput.value = existing ? existing.title : "";
    titleField.append(node("label", "Название задачи *", "dg-field__label"), titleInput);

    const descField = node("div", undefined, "dg-field rem-form-span2");
    const descInput = node("textarea", undefined, "dg-textarea");
    descInput.id = "task-ed-desc";
    descInput.rows = 2;
    descInput.maxLength = 5000;
    descInput.placeholder = "Подробное описание задачи (необязательно)…";
    descInput.value = existing ? existing.description : "";
    descField.append(node("label", "Описание", "dg-field__label"), descInput);

    const priorityField = node("div", undefined, "dg-field");
    const prioritySelect = createUiKitSelect({
      ariaLabel: "Приоритет",
      value: priorityVal,
      options: [
        { value: "low", label: "Низкий" },
        { value: "normal", label: "Обычный" },
        { value: "high", label: "Высокий" },
        { value: "urgent", label: "Срочный" },
      ],
      onChange: (v) => { priorityVal = v; },
    });
    priorityField.append(node("span", "Приоритет", "dg-field__label"), prioritySelect.el);

    const deadlineField = node("div", undefined, "dg-field");
    const deadlineInput = node("input", undefined, "dg-input");
    deadlineInput.id = "task-ed-deadline";
    deadlineInput.type = "datetime-local";
    deadlineInput.value = existing?.deadlineAt ? toSamaraLocalInput(existing.deadlineAt) : "";
    deadlineField.append(node("label", "Срок исполнения (опционально)", "dg-field__label"), deadlineInput);

    const linkField = node("div", undefined, "dg-field");
    const linkSelect = createUiKitSelect({
      ariaLabel: "Привязка к разделу",
      value: linkKindVal,
      options: LINK_OPTIONS,
      onChange: (v) => { linkKindVal = v; linkQueryField.hidden = !v; },
    });
    linkField.append(node("span", "Привязать к разделу", "dg-field__label"), linkSelect.el);

    const linkQueryField = node("div", undefined, "dg-field");
    linkQueryField.hidden = !linkKindVal;
    const linkQueryInput = node("input", undefined, "dg-input");
    linkQueryInput.type = "text";
    linkQueryInput.maxLength = 200;
    linkQueryInput.placeholder = "Артикул, ФИО или номер…";
    linkQueryInput.value = existing?.link?.query || "";
    linkQueryField.append(node("label", "Поиск при переходе", "dg-field__label"), linkQueryInput);

    grid1.append(titleField, descField, priorityField, deadlineField, linkField, linkQueryField);
    body.append(grid1);

    // Assignees (Admin only)
    if (isAdmin) {
      const assignSec = node("div", undefined, "rem-form-section");
      assignSec.append(node("h3", "Исполнители", "rem-form-section__title"));
      const modePresets = node("div", undefined, "rem-presets");
      const modeDefs = [
        { id: "self", label: "Себе" },
        { id: "users", label: "Выбрать сотрудников" },
        ...(state.assignees.positions.length > 0 ? [{ id: "position", label: "По должности" }] : []),
        { id: "all", label: "Всем сотрудникам" },
      ];
      const usersPickerWrap = node("div");
      const posPickerWrap = node("div", undefined, "dg-field");
      const compWrap = node("div", undefined, "dg-field");

      const syncTargets = () => {
        const isUsers = targetModeVal === "users" || targetModeVal === "user";
        usersPickerWrap.hidden = !isUsers;
        posPickerWrap.hidden = targetModeVal !== "position";
        const isMulti = targetModeVal === "all" || targetModeVal === "position" || (isUsers && selectedUsers.size > 1);
        compWrap.hidden = !isMulti;
        for (const b of modePresets.querySelectorAll(".rem-preset-chip")) {
          const active = b.dataset.mode === targetModeVal || (b.dataset.mode === "users" && targetModeVal === "user");
          b.classList.toggle("is-active", active);
        }
      };

      for (const m of modeDefs) {
        const b = node("button", m.label, "rem-preset-chip");
        b.type = "button";
        b.dataset.mode = m.id;
        b.addEventListener("click", () => { targetModeVal = m.id; syncTargets(); });
        modePresets.append(b);
      }

      const usersBox = node("div", undefined, "rem-assignees-box");
      for (const u of state.assignees.users) {
        const chip = node("button", undefined, `rem-user-chip${selectedUsers.has(u.id) ? " is-selected" : ""}`);
        chip.type = "button";
        chip.append(node("span", undefined, `rem-online-dot${u.online ? " is-online" : ""}`), node("span", u.fio));
        chip.addEventListener("click", () => {
          if (selectedUsers.has(u.id)) selectedUsers.delete(u.id);
          else selectedUsers.add(u.id);
          chip.classList.toggle("is-selected", selectedUsers.has(u.id));
          syncTargets();
        });
        usersBox.append(chip);
      }
      usersPickerWrap.append(usersBox);

      const posSelect = createUiKitSelect({
        ariaLabel: "Должность",
        value: positionIdVal,
        options: state.assignees.positions.map((p) => ({ value: p.id, label: p.name })),
        onChange: (v) => { positionIdVal = v; },
      });
      posPickerWrap.append(node("span", "Должность", "dg-field__label"), posSelect.el);

      const compSelect = createUiKitSelect({
        ariaLabel: "Режим закрытия групповой задачи",
        value: completionModeVal,
        options: [
          { value: "individual", label: "Индивидуально (каждый отмечает свой статус)" },
          { value: "shared", label: "Общая задача (один отметил — обновилось у всех)" },
        ],
        onChange: (v) => { completionModeVal = v; },
      });
      compWrap.append(node("span", "Закрытие групповой задачи", "dg-field__label"), compSelect.el);

      assignSec.append(modePresets, usersPickerWrap, posPickerWrap, compWrap);
      syncTargets();
      body.append(assignSec);
    }

    // Subtasks / Checklist builder
    const clSec = node("div", undefined, "rem-form-section");
    clSec.append(node("h3", "Чек-лист подзадач (опционально)", "rem-form-section__title"));
    const clListEl = node("div", undefined, "task-checklist-list");

    const renderDraftChecklist = () => {
      clListEl.replaceChildren();
      checklistDraft.forEach((entry, idx) => {
        const row = node("div", undefined, "task-checklist-item");
        row.append(node("span", `${idx + 1}. ${entry.title}`, "task-checklist-item__text"));
        const rmBtn = node("button", "×", "rem-mini-btn rem-mini-btn--danger");
        rmBtn.type = "button";
        rmBtn.setAttribute("aria-label", "Удалить пункт");
        rmBtn.addEventListener("click", () => { checklistDraft.splice(idx, 1); renderDraftChecklist(); });
        row.append(rmBtn);
        clListEl.append(row);
      });
    };
    renderDraftChecklist();

    const clAddRow = node("div", undefined, "task-checklist-add-row");
    const clNewInput = node("input", undefined, "dg-input");
    clNewInput.id = "task-ed-checklist-input";
    clNewInput.type = "text";
    clNewInput.maxLength = 200;
    clNewInput.placeholder = "Добавить пункт чек-листа…";
    const clAddBtn = node("button", "+ Пункт", "dg-btn");
    clAddBtn.type = "button";
    clAddBtn.id = "task-ed-checklist-add";
    const pushChecklistDraft = () => {
      const val = clNewInput.value.trim();
      if (!val) return;
      checklistDraft.push({ id: null, title: val, done: false });
      clNewInput.value = "";
      renderDraftChecklist();
      clNewInput.focus();
    };
    clAddBtn.addEventListener("click", pushChecklistDraft);
    clNewInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); pushChecklistDraft(); }
    });
    clAddRow.append(clNewInput, clAddBtn);
    clSec.append(clListEl, clAddRow);
    body.append(clSec);

    // Optional bridge: also create a Reminder for this task!
    let alsoReminderCheck = null;
    if (!isEditing) {
      alsoReminderCheck = document.createElement("input");
      alsoReminderCheck.type = "checkbox";
      const lbl = node("label", undefined, "rem-checkbox-row");
      lbl.append(alsoReminderCheck, node("span", "Также продублировать в «Напоминания» (показать при входе)"));
      body.append(lbl);
    }

    const footer = node("footer", undefined, "rem-dialog__footer");
    const cancelBtn = node("button", "Отмена", "dg-btn");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => editorDialog.close());
    const submitBtn = node("button", isEditing ? "Сохранить изменения" : "Создать задачу", "dg-btn dg-btn--primary");
    submitBtn.type = "submit";
    submitBtn.id = "task-ed-submit";
    const rightGroup = node("div", undefined, "rem-dialog__footer-right");
    rightGroup.append(cancelBtn, submitBtn);
    footer.append(rightGroup);

    form.append(body, footer);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      // If user typed a checklist item without pressing "+ Пункт", include it automatically
      if (clNewInput.value.trim()) {
        checklistDraft.push({ id: null, title: clNewInput.value.trim(), done: false });
        clNewInput.value = "";
      }
      const deadlineMs = deadlineInput.value ? fromSamaraLocalInput(deadlineInput.value) : null;
      const payload = {
        title: titleInput.value.trim(),
        description: descInput.value.trim(),
        priority: priorityVal,
        targetMode: isAdmin ? targetModeVal : "self",
        assigneeUserIds: isAdmin && (targetModeVal === "users" || targetModeVal === "user") ? [...selectedUsers] : undefined,
        targetPositionId: isAdmin && targetModeVal === "position" ? positionIdVal : null,
        completionMode: completionModeVal,
        deadlineAt: deadlineMs,
        link: linkKindVal ? { kind: linkKindVal, query: linkQueryInput.value.trim() } : null,
        checklist: checklistDraft,
      };
      submitBtn.disabled = true;
      try {
        const res = isEditing
          ? await apiJson(`/api/tasks/${existing.id}`, { method: "PUT", body: payload })
          : await apiJson("/api/tasks", { method: "POST", body: payload });
        if (res.summary) applySummary(res.summary);
        if (alsoReminderCheck?.checked) {
          await apiJson("/api/reminders", {
            method: "POST",
            body: {
              title: `Задача: ${payload.title}`,
              body: payload.description,
              priority: payload.priority,
              targetMode: payload.targetMode,
              assigneeUserIds: payload.assigneeUserIds,
              targetPositionId: payload.targetPositionId,
              completionMode: payload.completionMode,
              showOnLogin: true,
              dueAt: Date.now(),
              deadlineAt: payload.deadlineAt,
              link: payload.link,
            },
          }).catch(() => {});
        }
        editorDialog.close();
        if (state.active) void loadList();
      } catch (err) {
        errorBox.textContent = err instanceof Error ? err.message : "Не удалось сохранить задачу.";
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    });

    editorDialog.append(head, form);
    editorDialog.showModal();
    titleInput.focus();
  }

  // --- Shared SSE Listener (piggybacks on /api/reminders/stream -> 0 extra sockets!) ---
  document.addEventListener("aggregator-tasks-sse-event", (event) => {
    const msg = event.detail;
    if (!msg) return;
    if (msg.type === "tasks_changed") {
      void apiJson("/api/tasks/summary").then((d) => { if (d.summary) applySummary(d.summary); }).catch(() => {});
      if (state.active) void loadList();
    } else if (msg.type === "task_status_notification") {
      const label = msg.status === "done" ? "Задача выполнена" : "Задача отмечена невыполненной";
      showToast(
        label,
        `${formatShortFio(msg.actorFio)}: ${msg.taskTitle}`,
        msg.note ? `Комментарий: ${msg.note}` : "",
        () => void openDetailDialog(msg.taskId),
      );
      void apiJson("/api/tasks/summary").then((d) => { if (d.summary) applySummary(d.summary); }).catch(() => {});
      if (state.active) void loadList();
    }
  });

  async function initForUser(user) {
    if (!user?.id) {
      state.initializedForUserId = null;
      if (topbarBtn) topbarBtn.hidden = true;
      return;
    }
    if (topbarBtn) topbarBtn.hidden = false;
    state.initializedForUserId = user.id;
    renderScopeTabs();
    if (user.isAdmin) void loadAssignees();
    try {
      const data = await apiJson("/api/tasks/summary");
      if (data.summary) applySummary(data.summary);
    } catch { /* ignore */ }
    if (state.active) void loadList();
  }

  document.addEventListener("aggregator-auth-ready", (event) => {
    void initForUser(event.detail || getCurrentUser());
  });

  document.addEventListener("aggregator-clear-user-session-cache", () => {
    state.initializedForUserId = null;
    state.items = [];
    if (editorDialog.open) editorDialog.close();
    if (detailDialog.open) detailDialog.close();
    if (notDoneDialog.open) notDoneDialog.close();
    if (topbarBtn) topbarBtn.hidden = true;
  });

  window.__aggregatorTasksBridge = {
    getSummary: () => state.summary,
    openCreate: () => void openEditorDialog(null),
    openSection: () => openFunction("tasks"),
    openDetail: (id) => void openDetailDialog(id),
    setStatus: (id, status, note = "") => setStatus(id, status, note),
    fetchMine: async () => {
      const data = await apiJson("/api/tasks?scope=mine");
      if (data.summary) applySummary(data.summary, { silent: true });
      return Array.isArray(data.items) ? data.items : [];
    },
  };

  if (window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user) {
    void initForUser(window.aggregatorAuthState.user);
  }

  return {
    setActive(name) {
      const next = name === "tasks";
      if (next === state.active) return;
      state.active = next;
      if (next) {
        renderScopeTabs();
        if (getCurrentUser()?.isAdmin && state.assignees.users.length === 0) void loadAssignees();
        void loadList();
      }
    },
    openCreate: () => void openEditorDialog(null),
    refresh: () => void loadList(),
  };
}
