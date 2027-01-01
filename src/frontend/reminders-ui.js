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
  formatLedgerDate,
  formatShortFio,
  isPcDesktopWorkspace,
  node,
  openColumnOrderDialog,
  svgIcon,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-34";

const COLS_STORAGE_KEY = "autoservice.reminders.columns.v1";
const RAIL_STORAGE_KEY = "autoservice.reminders.filterRail.v1";
const TIMEZONE = "Europe/Samara";

const REMINDER_ICON_PATHS = [
  "M8 2.2a4.2 4.2 0 0 0-4.2 4.2v2.4L2.6 10.6c-.2.3 0 .8.4.8h10c.4 0 .6-.5.4-.8L12.2 8.8V6.4A4.2 4.2 0 0 0 8 2.2Z",
  "M6.4 13a1.8 1.8 0 0 0 3.2 0",
];

const PRIORITY_LABELS = {
  urgent: "Срочное",
  high: "Важное",
  normal: "Обычное",
  low: "Низкое",
};

const PRIORITY_WEIGHT = { urgent: 0, high: 1, normal: 2, low: 3 };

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

const WEEKDAYS = [
  { value: 1, label: "Пн" },
  { value: 2, label: "Вт" },
  { value: 3, label: "Ср" },
  { value: 4, label: "Чт" },
  { value: 5, label: "Пт" },
  { value: 6, label: "Сб" },
  { value: 7, label: "Вс" },
];

const DEFAULT_COLUMNS = [
  { key: "priority", label: "Важность", width: 82, minWidth: 74, sortKey: "priority" },
  { key: "title", label: "Напоминание", width: 204, minWidth: 145, sortKey: "title" },
  { key: "assignees", label: "Исполнитель", width: 110, minWidth: 92, sortKey: "assignees" },
  { key: "schedule", label: "Повтор и интервал", width: 150, minWidth: 118 },
  { key: "nextAt", label: "Когда / Срок", width: 102, minWidth: 94, sortKey: "nextAt" },
  { key: "status", label: "Статус", width: 118, minWidth: 98, sortKey: "status" },
  { key: "creator", label: "Постановщик", width: 96, minWidth: 84, sortKey: "creator" },
  { key: "actions", label: "Действия", width: 124, minWidth: 116, fixed: true },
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

const samaraTimeFmt = new Intl.DateTimeFormat("ru-RU", {
  timeZone: TIMEZONE,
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

function formatSamaraTime(ms) {
  if (!Number.isFinite(ms)) return "—";
  return samaraTimeFmt.format(new Date(ms));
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
  // Europe/Samara is UTC+04:00 year-round
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00+04:00`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function playReminderChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.11);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
    osc.onended = () => ctx.close().catch(() => {});
  } catch {
    // Browser autoplay policy may block sound before interaction; safe to ignore.
  }
}

async function apiJson(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(url, {
    cache: "no-store",
    ...options,
    headers,
    body: options.body !== undefined && typeof options.body !== "string" ? JSON.stringify(options.body) : options.body,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.message || `Ошибка запроса (${response.status})`);
  }
  return payload;
}

function getCurrentUser() {
  return window.aggregatorAuthState?.user || null;
}

function describeStatus(item) {
  if (item.myRecipient) {
    if (item.myRecipient.status === "completed") {
      return { text: `Выполнено ${formatSamaraShort(item.myRecipient.completedAt)}`, tone: "done" };
    }
    if (item.myRecipient.status === "snoozed" && item.myRecipient.snoozedUntil) {
      return { text: `Отложено до ${formatSamaraShort(item.myRecipient.snoozedUntil)}`, tone: "snoozed" };
    }
    if (item.myRecipient.isOverdue) {
      return { text: "Просрочено", tone: "overdue" };
    }
    if (item.myRecipient.isDueNow) {
      return { text: "К выполнению", tone: "active" };
    }
    return { text: "Запланировано", tone: "normal" };
  }
  // Admin viewing reminder assigned to others
  if (item.recipientCount > 0 && item.completedRecipientCount === item.recipientCount) {
    return { text: `Выполнено (${item.completedRecipientCount}/${item.recipientCount})`, tone: "done" };
  }
  if (item.overdueRecipientCount > 0) {
    return { text: `Просрочено (${item.overdueRecipientCount}/${item.recipientCount})`, tone: "overdue" };
  }
  return { text: `В работе (${item.completedRecipientCount}/${item.recipientCount})`, tone: "active" };
}

function describeAssignees(item) {
  if (item.targetMode === "self") return "Личное";
  if (item.targetMode === "all") return `Все сотрудники (${item.recipientCount})`;
  if (item.targetMode === "position" && item.targetPositionName) {
    return `${item.targetPositionName} (${item.recipientCount})`;
  }
  if (item.recipientsPreview.length === 1) {
    return formatShortFio(item.recipientsPreview[0].userFio);
  }
  if (item.recipientsPreview.length > 1) {
    const names = item.recipientsPreview.slice(0, 2).map((r) => formatShortFio(r.userFio)).join(", ");
    return item.recipientCount > 2 ? `${names} +${item.recipientCount - 2}` : names;
  }
  return `${item.recipientCount} сотр.`;
}

function createPill(text, variant) {
  return node("span", text, `rem-pill rem-pill--${variant}`);
}

export function bootstrapReminders(sectionEl, callbacks = {}) {
  const openFunction = callbacks.openFunction || (() => {});
  const openPricingSearch = callbacks.openPricingSearch || (() => {});

  const state = {
    active: false,
    initializedForUserId: null,
    scope: "mine",
    priority: "",
    status: "",
    source: "",
    assigneeId: "",
    search: "",
    sortKey: "nextAt",
    sortDir: "asc",
    items: [],
    summary: {
      dueCount: 0,
      overdueCount: 0,
      urgentDueCount: 0,
      activeMineCount: 0,
      assignedActiveCount: 0,
      assignedOverdueCount: 0,
      unreadCreatorNotifications: 0,
      creatorNotifications: [],
    },
    assignees: { users: [], positions: [] },
    selectedIds: new Set(),
    anchorId: null,
    popoverOpen: false,
    popoverItems: [],
    sse: null,
    sseReconnectTimer: null,
    searchTimer: null,
    listAbort: null,
    dueQueue: [],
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

  // --- 1. Topbar Trigger & Quick Popover ---
  const topbarBtn = document.getElementById("reminders-topbar-trigger");
  const topbarBadge = document.getElementById("reminders-topbar-count");

  const popover = node("section", undefined, "reminders-popover");
  popover.id = "reminders-popover";
  popover.hidden = true;
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", "Напоминания");

  const popoverHead = node("header", undefined, "reminders-popover__head");
  const popoverTitle = node("h2", "Напоминания", "reminders-popover__title");
  const popoverHeadActions = node("div", undefined, "reminders-popover__head-actions");
  const popoverAddBtn = node("button", "+ Создать", "dg-btn dg-btn--primary");
  popoverAddBtn.type = "button";
  const popoverCloseBtn = createFormCloseButton({
    ariaLabel: "Закрыть панель напоминаний",
    title: "Закрыть",
    onClick: () => closePopover(),
  });
  popoverHeadActions.append(popoverAddBtn, popoverCloseBtn);
  popoverHead.append(popoverTitle, popoverHeadActions);

  const popoverBody = node("div", undefined, "reminders-popover__body");
  const popoverFooter = node("footer", undefined, "reminders-popover__footer");
  const popoverOpenAllBtn = node("button", "Открыть все напоминания →", "dg-btn");
  popoverOpenAllBtn.type = "button";
  const popoverMarkEventsBtn = node("button", "Прочитать события", "dg-btn");
  popoverMarkEventsBtn.type = "button";
  popoverMarkEventsBtn.hidden = true;
  popoverFooter.append(popoverMarkEventsBtn, popoverOpenAllBtn);
  popover.append(popoverHead, popoverBody, popoverFooter);
  document.body.append(popover);

  // --- 2. Non-blocking Toast Host ---
  const toastHost = node("div", undefined, "reminders-toast-host");
  toastHost.id = "reminders-toast-host";
  toastHost.setAttribute("aria-live", "polite");
  document.body.append(toastHost);

  // --- 3. Consolidated Due / Login Digest Dialog ---
  const dueDialog = document.createElement("dialog");
  dueDialog.id = "reminders-due-dialog";
  dueDialog.className = "rem-dialog";
  dueDialog.setAttribute("aria-labelledby", "reminders-due-title");

  const dueHead = node("header", undefined, "rem-dialog__head");
  const dueHeadText = node("div");
  const dueTitleEl = node("h2", "Напоминания", "rem-dialog__title");
  dueTitleEl.id = "reminders-due-title";
  const dueSubtitleEl = node("p", "", "rem-dialog__subtitle");
  dueHeadText.append(dueTitleEl, dueSubtitleEl);
  const dueCloseX = createFormCloseButton({
    ariaLabel: "Свернуть напоминания",
    title: "Свернуть",
    onClick: () => dueDialog.close(),
  });
  dueHead.append(dueHeadText, dueCloseX);

  const dueBody = node("div", undefined, "rem-dialog__body");
  const dueFooter = node("footer", undefined, "rem-dialog__footer");
  const dueOpenAllBtn = node("button", "Открыть раздел «Напоминания»", "dg-btn");
  dueOpenAllBtn.type = "button";
  const dueFooterRight = node("div", undefined, "rem-dialog__footer-right");
  const dueSnoozeAllBtn = node("button", "Отложить все на 30 мин", "dg-btn");
  dueSnoozeAllBtn.type = "button";
  const dueCloseBtn = node("button", "Свернуть", "dg-btn dg-btn--primary");
  dueCloseBtn.type = "button";
  dueFooterRight.append(dueSnoozeAllBtn, dueCloseBtn);
  dueFooter.append(dueOpenAllBtn, dueFooterRight);
  dueDialog.append(dueHead, dueBody, dueFooter);
  document.body.append(dueDialog);

  // --- 4. Editor Dialog (Create / Edit Reminder) ---
  const editorDialog = document.createElement("dialog");
  editorDialog.id = "reminders-editor-dialog";
  editorDialog.className = "rem-dialog rem-dialog--wide";
  editorDialog.setAttribute("aria-labelledby", "reminders-editor-title");
  document.body.append(editorDialog);

  // --- 5. Detail / Control Dialog ---
  const detailDialog = document.createElement("dialog");
  detailDialog.id = "reminders-detail-dialog";
  detailDialog.className = "rem-dialog rem-dialog--wide";
  detailDialog.setAttribute("aria-labelledby", "reminders-detail-title");
  document.body.append(detailDialog);

  // --- 6. Context Menu (PC UI Kit, mounted in document.body) ---
  const ctxMenu = createContextMenu();
  document.body.append(ctxMenu.el);

  // --- Helper: Deep-link navigation into aggregator sections ---
  function jumpToReminderLink(link) {
    if (!link?.kind) return;
    closePopover();
    if (dueDialog.open) dueDialog.close();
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
          if (input) {
            input.value = link.query;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.focus();
          }
        } else if (link.kind === "customers") {
          const input = document.querySelector("#customers-function .dg-search__input");
          if (input) {
            input.value = link.query;
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
        } else if (link.kind === "repairs") {
          const input = document.querySelector("#repairs-function input[type='search']");
          if (input) {
            input.value = link.query;
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }
      }, 120);
    }
  }

  // --- Helper: Update Topbar Badge & Dispatch Summary Event ---
  let lastSummaryJson = "";
  function applySummary(summary, { silent = false } = {}) {
    if (!summary) return;
    const nextJson = JSON.stringify(summary);
    const changed = nextJson !== lastSummaryJson;
    lastSummaryJson = nextJson;
    state.summary = summary;
    const totalAttention = (summary.dueCount || 0) + (summary.unreadCreatorNotifications || 0);
    const hasOverdue = (summary.overdueCount || 0) > 0 || (summary.urgentDueCount || 0) > 0;
    if (topbarBtn && topbarBadge) {
      topbarBtn.classList.toggle("has-due", totalAttention > 0 && !hasOverdue);
      topbarBtn.classList.toggle("has-overdue", hasOverdue);
      topbarBadge.hidden = totalAttention === 0;
      topbarBadge.textContent = totalAttention > 99 ? "99+" : String(totalAttention);
      topbarBtn.title = totalAttention > 0
        ? `Напоминания (актуальных: ${summary.dueCount}${summary.overdueCount ? `, просрочено: ${summary.overdueCount}` : ""})`
        : "Напоминания";
      topbarBtn.setAttribute("aria-label", topbarBtn.title);
    }
    updateScopeTabBadges();
    updateRailStats();
    if (changed && !silent) {
      document.dispatchEvent(new CustomEvent("aggregator-reminders-summary-changed", {
        detail: { summary: state.summary },
      }));
    }
  }

  // --- Action handlers: Complete, Snooze, Delete, Reopen ---
  async function completeItem(itemId, comment = "") {
    const res = await apiJson(`/api/reminders/${itemId}/complete`, {
      method: "POST",
      body: { comment },
    });
    if (res.summary) applySummary(res.summary);
    state.dueQueue = state.dueQueue.filter((i) => i.id !== itemId);
    if (dueDialog.open) renderDueDialogBody();
    if (state.popoverOpen) void loadPopoverItems();
    if (state.active) void loadList();
    return res;
  }

  async function snoozeItem(itemId, opts) {
    const res = await apiJson(`/api/reminders/${itemId}/snooze`, {
      method: "POST",
      body: opts,
    });
    if (res.summary) applySummary(res.summary);
    state.dueQueue = state.dueQueue.filter((i) => i.id !== itemId);
    if (dueDialog.open) renderDueDialogBody();
    if (state.popoverOpen) void loadPopoverItems();
    if (state.active) void loadList();
    return res;
  }

  async function deleteItem(item) {
    const confirmed = await dgConfirmDialog({
      title: "Удалить напоминание?",
      text: `Напоминание «${item.title}» будет удалено без возможности восстановления.`,
      confirmLabel: "Удалить",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!confirmed) return false;
    const res = await apiJson(`/api/reminders/${item.id}`, { method: "DELETE" });
    if (res.summary) applySummary(res.summary);
    state.selectedIds.delete(item.id);
    if (detailDialog.open) detailDialog.close();
    if (state.popoverOpen) void loadPopoverItems();
    if (state.active) void loadList();
    return true;
  }

  async function reopenItem(itemId) {
    const res = await apiJson(`/api/reminders/${itemId}/reopen`, { method: "POST", body: {} });
    if (res.summary) applySummary(res.summary);
    if (state.popoverOpen) void loadPopoverItems();
    if (state.active) void loadList();
    return res;
  }

  // --- Shared Compact Card Renderer (Popover, Due Digest, Mobile List) ---
  function buildReminderCard(item, { compact = false, showAdminSummary = false, isDueDigest = false } = {}) {
    const isOverdue = Boolean(item.myRecipient?.isOverdue || (!item.myRecipient && item.overdueRecipientCount > 0));
    const card = node(
      "article",
      undefined,
      `rem-card rem-card--priority-${item.priority}${isOverdue ? " rem-card--overdue" : ""}`,
    );
    card.dataset.reminderId = item.id;

    const top = node("div", undefined, "rem-card__top");
    const titleEl = node("h3", item.title, "rem-card__title");
    titleEl.addEventListener("click", () => void openDetailDialog(item.id));
    top.append(titleEl);

    const statusInfo = isDueDigest
      ? (isOverdue ? { text: "Просрочено", tone: "overdue" } : { text: "К выполнению", tone: "active" })
      : describeStatus(item);
    top.append(createPill(statusInfo.text, statusInfo.tone));
    card.append(top);

    if (item.body) {
      const bodyText = compact && item.body.length > 140 ? `${item.body.slice(0, 140)}…` : item.body;
      card.append(node("p", bodyText, "rem-card__body"));
    }

    const meta = node("div", undefined, "rem-card__meta");
    meta.append(createPill(PRIORITY_LABELS[item.priority] || "Обычное", item.priority));
    if (item.assignedByAdmin) {
      meta.append(createPill(`От админа: ${formatShortFio(item.createdByFio)}`, "admin"));
    } else {
      meta.append(createPill("Личное", "personal"));
    }
    if (showAdminSummary && item.assignedByAdmin) {
      meta.append(node("span", `Кому: ${describeAssignees(item)}`));
    }
    if (item.scheduleSummary && item.scheduleSummary !== "Разовое") {
      meta.append(node("span", item.scheduleSummary));
    }
    if (item.deadlineAt) {
      meta.append(node("span", `Срок: ${formatSamaraShort(item.deadlineAt)}`));
    }
    if (item.link) {
      const linkBtn = node("button", `↗ ${item.link.label}${item.link.query ? `: ${item.link.query}` : ""}`, "rem-pill rem-pill--link");
      linkBtn.type = "button";
      linkBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToReminderLink(item.link);
      });
      meta.append(linkBtn);
    }
    card.append(meta);

    // Optional inline completion comment box (if requireComment)
    const commentRow = node("div", undefined, "rem-card__comment-row");
    commentRow.hidden = true;
    const commentInput = node("input", undefined, "dg-input");
    commentInput.type = "text";
    commentInput.placeholder = "Комментарий о выполнении (обязательно)…";
    commentInput.maxLength = 1000;
    const commentSendBtn = node("button", "Подтвердить", "rem-mini-btn rem-mini-btn--ok");
    commentSendBtn.type = "button";
    commentRow.append(commentInput, commentSendBtn);
    card.append(commentRow);

    const actions = node("div", undefined, "rem-card__actions");
    if (item.canComplete) {
      const doneBtn = node("button", "✓ Выполнено", "rem-mini-btn rem-mini-btn--ok");
      doneBtn.type = "button";
      const submitComplete = async () => {
        const text = commentInput.value.trim();
        if (item.requireComment && !text) {
          commentRow.hidden = false;
          commentInput.focus();
          return;
        }
        doneBtn.disabled = true;
        commentSendBtn.disabled = true;
        try {
          await completeItem(item.id, text);
        } catch (err) {
          doneBtn.disabled = false;
          commentSendBtn.disabled = false;
          showSimpleToast(err instanceof Error ? err.message : "Не удалось выполнить напоминание.");
        }
      };
      doneBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (item.requireComment && commentRow.hidden) {
          commentRow.hidden = false;
          commentInput.focus();
          return;
        }
        void submitComplete();
      });
      commentSendBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void submitComplete();
      });
      commentInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void submitComplete();
        }
      });
      actions.append(doneBtn);
    }

    if (item.canSnooze) {
      const snoozePresets = [
        { label: "+15м", opts: { minutes: 15 } },
        { label: "+1ч", opts: { minutes: 60 } },
        { label: "+3ч", opts: { minutes: 180 } },
        { label: "Завтра 09:00", opts: { preset: "tomorrow_morning" } },
      ];
      for (const preset of snoozePresets) {
        const btn = node("button", preset.label, "rem-mini-btn");
        btn.type = "button";
        btn.title = `Отложить: ${preset.label}`;
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          btn.disabled = true;
          try {
            await snoozeItem(item.id, preset.opts);
          } catch (err) {
            btn.disabled = false;
            showSimpleToast(err instanceof Error ? err.message : "Не удалось отложить.");
          }
        });
        actions.append(btn);
      }
    } else if (item.canComplete && !item.allowSnooze) {
      actions.append(createPill("Нельзя отложить", "urgent"));
    }

    if (item.canEdit && !compact) {
      const editBtn = node("button", "Изменить", "rem-mini-btn");
      editBtn.type = "button";
      editBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void openEditorDialog(item.id);
      });
      actions.append(editBtn);
    }
    if (item.canDelete && !compact) {
      const delBtn = node("button", "Удалить", "rem-mini-btn rem-mini-btn--danger");
      delBtn.type = "button";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void deleteItem(item);
      });
      actions.append(delBtn);
    }

    if (actions.childElementCount > 0) {
      card.append(actions);
    }
    return card;
  }

  // --- Non-blocking Toasts ---
  function showSimpleToast(message) {
    const toast = node("div", undefined, "reminders-toast");
    const head = node("div", undefined, "reminders-toast__head");
    head.append(node("span", message, "reminders-toast__title"));
    const closeBtn = node("button", "×", "reminders-toast__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    closeBtn.addEventListener("click", () => toast.remove());
    head.append(closeBtn);
    toast.append(head);
    toastHost.append(toast);
    window.setTimeout(() => toast.remove(), 6000);
  }

  function showReminderToast(item) {
    const toast = node("div", undefined, "reminders-toast");
    const head = node("div", undefined, "reminders-toast__head");
    const headLeft = node("div");
    headLeft.append(
      node("div", item.assignedByAdmin ? `Напоминание от ${formatShortFio(item.createdByFio)}` : "Напоминание", "reminders-toast__kicker"),
      node("div", item.title, "reminders-toast__title"),
    );
    const closeBtn = node("button", "×", "reminders-toast__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    closeBtn.addEventListener("click", () => toast.remove());
    head.append(headLeft, closeBtn);
    toast.append(head);

    if (item.body) {
      const snippet = item.body.length > 110 ? `${item.body.slice(0, 110)}…` : item.body;
      toast.append(node("p", snippet, "rem-card__body"));
    }

    const actions = node("div", undefined, "rem-card__actions");
    if (item.canComplete && !item.requireComment) {
      const okBtn = node("button", "✓ Выполнено", "rem-mini-btn rem-mini-btn--ok");
      okBtn.type = "button";
      okBtn.addEventListener("click", async () => {
        okBtn.disabled = true;
        try {
          await completeItem(item.id, "");
          toast.remove();
        } catch (err) {
          okBtn.disabled = false;
          showSimpleToast(err instanceof Error ? err.message : "Ошибка");
        }
      });
      actions.append(okBtn);
    }
    if (item.canSnooze) {
      const snoozeBtn = node("button", "+30 мин", "rem-mini-btn");
      snoozeBtn.type = "button";
      snoozeBtn.addEventListener("click", async () => {
        snoozeBtn.disabled = true;
        try {
          await snoozeItem(item.id, { minutes: 30 });
          toast.remove();
        } catch {
          snoozeBtn.disabled = false;
        }
      });
      actions.append(snoozeBtn);
    }
    const openBtn = node("button", "Открыть", "rem-mini-btn");
    openBtn.type = "button";
    openBtn.addEventListener("click", () => {
      toast.remove();
      void openDetailDialog(item.id);
    });
    actions.append(openBtn);
    toast.append(actions);
    toastHost.append(toast);
    window.setTimeout(() => toast.remove(), 18_000);
  }

  function showCreatorNotificationToast(evt) {
    const toast = node("div", undefined, "reminders-toast reminders-toast--admin-event");
    const head = node("div", undefined, "reminders-toast__head");
    const headLeft = node("div");
    headLeft.append(
      node("div", "Сотрудник выполнил задачу", "reminders-toast__kicker"),
      node("div", `${formatShortFio(evt.actorFio)}: ${evt.reminderTitle}`, "reminders-toast__title"),
    );
    const closeBtn = node("button", "×", "reminders-toast__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть");
    closeBtn.addEventListener("click", () => toast.remove());
    head.append(headLeft, closeBtn);
    toast.append(head);
    if (evt.comment) {
      toast.append(node("p", `Комментарий: ${evt.comment}`, "rem-card__body"));
    }
    const actions = node("div", undefined, "rem-card__actions");
    const openBtn = node("button", "Посмотреть", "rem-mini-btn");
    openBtn.type = "button";
    openBtn.addEventListener("click", () => {
      toast.remove();
      void openDetailDialog(evt.reminderId);
    });
    actions.append(openBtn);
    toast.append(actions);
    toastHost.append(toast);
    window.setTimeout(() => toast.remove(), 12_000);
  }

  // --- Consolidated Due / Login Digest Dialog Logic ---
  function renderDueDialogBody() {
    dueBody.replaceChildren();
    if (state.dueQueue.length === 0) {
      if (dueDialog.open) dueDialog.close();
      return;
    }
    dueTitleEl.textContent = state.dueQueue.length === 1
      ? "Напоминание"
      : `Актуальные напоминания (${state.dueQueue.length})`;
    const overdueCount = state.dueQueue.filter((i) => i.myRecipient?.isOverdue).length;
    dueSubtitleEl.textContent = overdueCount > 0
      ? `Требуют внимания · просрочено: ${overdueCount}`
      : "Отметьте выполненные или отложите на удобное время";
    for (const item of state.dueQueue) {
      dueBody.append(buildReminderCard(item, { compact: false, isDueDigest: true }));
    }
    const snoozable = state.dueQueue.filter((i) => i.canSnooze);
    dueSnoozeAllBtn.hidden = snoozable.length < 2;
  }

  function handleDuePayload(payload) {
    if (!payload) return;
    if (payload.summary) applySummary(payload.summary);
    const incoming = Array.isArray(payload.items) ? payload.items : [];
    if (incoming.length === 0) return;

    if (payload.shouldOpenModal) {
      // Merge into consolidated dueQueue (no duplicate cards!)
      const byId = new Map(state.dueQueue.map((i) => [i.id, i]));
      for (const item of incoming) byId.set(item.id, item);
      state.dueQueue = [...byId.values()];
      renderDueDialogBody();
      if (!dueDialog.open && !editorDialog.open) {
        dueDialog.showModal();
      }
      if (incoming.some((i) => i.priority === "urgent" || i.priority === "high")) {
        playReminderChime();
      }
    } else {
      // Non-blocking toast for normal/low live reminders
      for (const item of incoming.slice(0, 3)) {
        showReminderToast(item);
      }
    }
  }

  dueOpenAllBtn.addEventListener("click", () => {
    dueDialog.close();
    openFunction("reminders");
  });
  dueCloseBtn.addEventListener("click", () => dueDialog.close());
  dueSnoozeAllBtn.addEventListener("click", async () => {
    const snoozable = state.dueQueue.filter((i) => i.canSnooze);
    dueSnoozeAllBtn.disabled = true;
    try {
      for (const item of snoozable) {
        await snoozeItem(item.id, { minutes: 30 });
      }
    } finally {
      dueSnoozeAllBtn.disabled = false;
    }
  });

  // --- Quick Popover Logic ---
  function positionPopover() {
    if (popover.hidden || !topbarBtn) return;
    if (window.innerWidth <= 880) {
      popover.style.left = "";
      popover.style.top = "";
      return;
    }
    const rect = topbarBtn.getBoundingClientRect();
    const width = Math.min(440, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
    const top = Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 200));
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;
  }

  function renderPopover() {
    popoverBody.replaceChildren();
    const creatorNotifs = state.summary.creatorNotifications || [];
    popoverMarkEventsBtn.hidden = creatorNotifs.length === 0;

    if (creatorNotifs.length > 0) {
      popoverBody.append(node("div", `События по вашим задачам (${creatorNotifs.length})`, "reminders-popover__section-label"));
      for (const evt of creatorNotifs.slice(0, 5)) {
        const row = node("div", undefined, "rem-card");
        const top = node("div", undefined, "rem-card__top");
        const t = node("h3", evt.reminderTitle || "Напоминание", "rem-card__title");
        t.addEventListener("click", () => {
          closePopover();
          void openDetailDialog(evt.reminderId);
        });
        top.append(t, createPill("Выполнено", "done"));
        row.append(
          top,
          node("div", `${formatShortFio(evt.actorFio)} · ${evt.details} · ${formatSamaraShort(evt.createdAt)}`, "rem-card__meta"),
        );
        popoverBody.append(row);
      }
    }

    const active = state.popoverItems;
    if (active.length === 0 && creatorNotifs.length === 0) {
      popoverBody.append(node("div", "Активных напоминаний нет. Нажмите «+ Создать», чтобы запланировать задачу.", "reminders-popover__empty"));
      return;
    }
    if (active.length > 0) {
      const dueNow = active.filter((i) => i.myRecipient?.isDueNow || i.myRecipient?.isOverdue);
      const later = active.filter((i) => !(i.myRecipient?.isDueNow || i.myRecipient?.isOverdue));
      if (dueNow.length > 0) {
        popoverBody.append(node("div", `Актуально сейчас (${dueNow.length})`, "reminders-popover__section-label"));
        for (const item of dueNow.slice(0, 12)) {
          popoverBody.append(buildReminderCard(item, { compact: true }));
        }
      }
      if (later.length > 0) {
        popoverBody.append(node("div", `Ближайшие (${later.length})`, "reminders-popover__section-label"));
        for (const item of later.slice(0, 8)) {
          popoverBody.append(buildReminderCard(item, { compact: true }));
        }
      }
    }
  }

  async function loadPopoverItems() {
    try {
      const data = await apiJson("/api/reminders?scope=mine");
      state.popoverItems = Array.isArray(data.items) ? data.items : [];
      if (data.summary) applySummary(data.summary);
      if (state.popoverOpen) renderPopover();
    } catch {
      popoverBody.replaceChildren(node("div", "Не удалось загрузить напоминания.", "reminders-popover__empty"));
    }
  }

  function openPopover() {
    state.popoverOpen = true;
    popover.hidden = false;
    topbarBtn?.setAttribute("aria-expanded", "true");
    positionPopover();
    renderPopover();
    void loadPopoverItems();
  }

  function closePopover() {
    if (!state.popoverOpen) return;
    state.popoverOpen = false;
    popover.hidden = true;
    topbarBtn?.setAttribute("aria-expanded", "false");
  }

  topbarBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (state.popoverOpen) closePopover();
    else openPopover();
  });
  popoverAddBtn.addEventListener("click", () => {
    closePopover();
    void openEditorDialog(null);
  });
  popoverOpenAllBtn.addEventListener("click", () => {
    closePopover();
    openFunction("reminders");
  });
  popoverMarkEventsBtn.addEventListener("click", async () => {
    try {
      const res = await apiJson("/api/reminders/events/read", { method: "POST", body: {} });
      if (res.summary) applySummary(res.summary);
      renderPopover();
    } catch { /* ignore */ }
  });
  document.addEventListener("click", (e) => {
    if (!state.popoverOpen) return;
    if (popover.contains(e.target) || topbarBtn?.contains(e.target)) return;
    closePopover();
  });
  window.addEventListener("resize", positionPopover);

  // --- Full Section UI (#reminders-function) ---
  const shell = node("div", undefined, "dg-shell");
  const mobileTitle = node("h2", "Напоминания", "visually-hidden");
  mobileTitle.id = "reminders-title";
  shell.append(mobileTitle);

  const toolbar = node("div", undefined, "dg-toolbar");
  const toolbarLeft = node("div", undefined, "dg-toolbar__left");
  const createBtn = node("button", "+ Создать", "dg-btn dg-btn--primary");
  createBtn.type = "button";
  createBtn.id = "reminders-create-btn";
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
        { id: "mine", label: "Мои" },
        { id: "assigned", label: "Контроль (поставленные)" },
        { id: "all", label: "Все в компании" },
        { id: "completed", label: "Выполненные" },
      ]
      : [
        { id: "mine", label: "Активные" },
        { id: "upcoming", label: "Предстоящие" },
        { id: "completed", label: "Выполненные" },
      ];
    if (!defs.some((d) => d.id === state.scope)) {
      state.scope = "mine";
    }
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
      const n = state.summary.activeMineCount || 0;
      mineEntry.count.hidden = n === 0;
      mineEntry.count.textContent = String(n);
      mineEntry.count.classList.toggle("rem-scope-tab__count--danger", (state.summary.overdueCount || 0) > 0);
    }
    const assignedEntry = scopeButtons.get("assigned");
    if (assignedEntry) {
      const n = state.summary.assignedActiveCount || 0;
      assignedEntry.count.hidden = n === 0;
      assignedEntry.count.textContent = String(n);
      assignedEntry.count.classList.toggle("rem-scope-tab__count--danger", (state.summary.assignedOverdueCount || 0) > 0);
    }
  }

  toolbarLeft.append(createBtn, scopeTabsEl);

  const toolbarRight = node("div", undefined, "dg-toolbar__right");
  const searchCtrl = createToolbarSearch({
    id: "reminders-search-input",
    placeholder: "Поиск напоминаний…",
    ariaLabel: "Поиск по напоминаниям",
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
    id: "reminders-more-menu",
    onRefresh: () => void loadList(),
    items: [
      {
        label: "Изменить форму (колонки)…",
        icon: ICONS.columns,
        onClick: () => openColumnOrderDialog({
          title: "Настройка колонок — Напоминания",
          items: state.columns.filter((c) => !c.fixed).map((c) => ({ id: c.key, label: c.label })),
          defaultItems: DEFAULT_COLUMNS.filter((c) => !c.fixed).map((c) => ({ id: c.key, label: c.label })),
          hiddenIds: state.columns.filter((c) => c.hidden).map((c) => c.key),
          onApply: ({ order, hiddenIds }) => {
            const fullOrder = [...order, "actions"];
            saveColumns(fullOrder, hiddenIds);
            state.columns = loadSavedColumns();
            rebuildTable();
            renderRows();
          },
        }),
      },
      {
        label: "Отметить события прочитанными",
        icon: ICONS.check,
        onClick: async () => {
          const res = await apiJson("/api/reminders/events/read", { method: "POST", body: {} });
          if (res.summary) applySummary(res.summary);
        },
      },
    ],
  });

  toolbarRight.append(searchCtrl.el, moreBtn);
  toolbar.append(toolbarLeft, toolbarRight);
  shell.append(toolbar);

  // Main split area: table + collapsible filter rail
  const mainBody = node("div", undefined, "rem-main-body");
  const tableArea = node("div", undefined, "rem-table-area");
  const tableScroll = node("div", undefined, "dg-scroll rem-table-scroll");
  const mobileList = node("div", undefined, "rem-mobile-list");

  let grid = null;
  function rebuildTable() {
    tableScroll.replaceChildren();
    const visibleCols = state.columns.filter((c) => !c.hidden);
    grid = createDataGridTable("reminders-ledger", visibleCols, "dg-table--ledger mt-table", {
      sortKey: state.sortKey,
      sortDir: state.sortDir,
      onSort: (key) => {
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          state.sortDir = "asc";
        }
        grid.setSort(state.sortKey, state.sortDir);
        renderRows();
      },
    });
    attachPcRowSelectionGuard(grid.tbody);
    grid.tbody.addEventListener("click", (e) => {
      if (e.target.closest("button, a, input")) return;
      const tr = e.target.closest("tr.dg-row");
      if (!tr?.dataset.id) return;
      const orderedKeys = getSortedItems().map((i) => i.id);
      const res = applyPcRowSelectionClick(e, {
        key: tr.dataset.id,
        orderedKeys,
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
      if (!item) return;
      openRowContextMenu(e, item);
    });
    tableScroll.append(grid.tableEl);
  }

  function openRowContextMenu(event, item) {
    const items = [
      { label: "Открыть подробности", icon: ICONS.openDoc, onClick: () => void openDetailDialog(item.id) },
    ];
    if (item.canComplete) {
      items.push({
        label: "Отметить выполненным",
        icon: ICONS.check,
        onClick: () => {
          if (item.requireComment) void openDetailDialog(item.id);
          else void completeItem(item.id, "");
        },
      });
    }
    if (item.canSnooze) {
      items.push({ divider: true });
      items.push({ label: "Отложить на 15 мин", onClick: () => void snoozeItem(item.id, { minutes: 15 }) });
      items.push({ label: "Отложить на 1 час", onClick: () => void snoozeItem(item.id, { minutes: 60 }) });
      items.push({ label: "Отложить до завтра 09:00", onClick: () => void snoozeItem(item.id, { preset: "tomorrow_morning" }) });
    }
    if (item.canReopen) {
      items.push({ divider: true });
      items.push({ label: "Возобновить", icon: ICONS.refresh, onClick: () => void reopenItem(item.id) });
    }
    if (item.canEdit || item.canDelete) {
      items.push({ divider: true });
    }
    if (item.canEdit) {
      items.push({ label: "Редактировать", icon: ICONS.pencil, onClick: () => void openEditorDialog(item.id) });
      items.push({ label: "Дублировать", icon: ICONS.copy, onClick: () => void openEditorDialog(item.id, { duplicate: true }) });
    }
    if (item.canDelete) {
      items.push({ label: "Удалить", icon: ICONS.trash, danger: true, onClick: () => void deleteItem(item) });
    }
    ctxMenu.open(event, items);
  }

  // Footer with total count & 4-button 1C nav cluster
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

  // Right Collapsible Filter Rail (PC UI Kit, zero native <select>!)
  const railCtrl = createCollapsibleFilterRail({
    storageKey: RAIL_STORAGE_KEY,
    defaultWidth: 248,
    minWidth: 200,
    maxWidth: 340,
    defaultOpen: true,
    ariaLabel: "Фильтры напоминаний",
  });
  railCtrl.el.classList.add("rem-rail-host-pc");

  const railBody = node("div", undefined, "rem-rail-body");
  const railStats = node("div", undefined, "rem-rail-summary");
  const statDueVal = node("span", "0", "rem-stat-box__val");
  const statOverdueVal = node("span", "0", "rem-stat-box__val");
  const statDueBox = node("div", undefined, "rem-stat-box");
  statDueBox.append(statDueVal, node("span", "К выполнению", "rem-stat-box__lbl"));
  const statOverdueBox = node("div", undefined, "rem-stat-box rem-stat-box--danger");
  statOverdueBox.append(statOverdueVal, node("span", "Просрочено", "rem-stat-box__lbl"));
  railStats.append(statDueBox, statOverdueBox);

  const priorityFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по важности",
    value: "",
    options: [
      { value: "", label: "Любая важность" },
      { value: "urgent", label: "Срочное" },
      { value: "high", label: "Важное" },
      { value: "normal", label: "Обычное" },
      { value: "low", label: "Низкое" },
    ],
    onChange: (val) => {
      state.priority = val;
      updateRailFilterBadge();
      void loadList();
    },
  });

  const statusFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по статусу",
    value: "",
    options: [
      { value: "", label: "Любой статус" },
      { value: "overdue", label: "Просрочено" },
      { value: "active", label: "Активные" },
      { value: "snoozed", label: "Отложенные" },
      { value: "completed", label: "Выполненные" },
    ],
    onChange: (val) => {
      state.status = val;
      updateRailFilterBadge();
      void loadList();
    },
  });

  const sourceFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по источнику",
    value: "",
    options: [
      { value: "", label: "Все источники" },
      { value: "admin", label: "От администратора" },
      { value: "personal", label: "Личные" },
    ],
    onChange: (val) => {
      state.source = val;
      updateRailFilterBadge();
      void loadList();
    },
  });

  const assigneeFilterField = node("div", undefined, "dg-field");
  assigneeFilterField.hidden = true;
  const assigneeFilterSelect = createUiKitSelect({
    ariaLabel: "Фильтр по сотруднику",
    value: "",
    options: [{ value: "", label: "Все сотрудники" }],
    onChange: (val) => {
      state.assigneeId = val;
      updateRailFilterBadge();
      void loadList();
    },
  });
  assigneeFilterField.append(node("span", "Исполнитель", "dg-field__label"), assigneeFilterSelect.el);

  const resetFiltersBtn = node("button", "Сбросить фильтры", "dg-btn");
  resetFiltersBtn.type = "button";
  resetFiltersBtn.hidden = true;
  resetFiltersBtn.addEventListener("click", () => {
    state.priority = "";
    state.status = "";
    state.source = "";
    state.assigneeId = "";
    priorityFilterSelect.setValue("");
    statusFilterSelect.setValue("");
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
    makeRailField("Важность", priorityFilterSelect.el),
    makeRailField("Статус", statusFilterSelect.el),
    makeRailField("Источник", sourceFilterSelect.el),
    assigneeFilterField,
    resetFiltersBtn,
  );
  railCtrl.rail.append(railBody);

  function updateRailFilterBadge() {
    const count = [state.priority, state.status, state.source, state.assigneeId].filter(Boolean).length;
    railCtrl.setActiveCount(count);
    resetFiltersBtn.hidden = count === 0;
  }

  function updateRailStats() {
    statDueVal.textContent = String(state.summary.dueCount || 0);
    statOverdueVal.textContent = String(state.summary.overdueCount || 0);
  }

  mainBody.append(tableArea, railCtrl.el);
  shell.append(mainBody);
  sectionEl.replaceChildren(shell);

  rebuildTable();

  // Keyboard navigation on PC list
  attachPcListKeyboardNav({
    isActive: () => state.active && !sectionEl.hidden && isPcDesktopWorkspace() && !dueDialog.open && !editorDialog.open && !detailDialog.open && !ctxMenu.isOpen(),
    moveSelection: (delta) => moveSelectionBy(delta),
    openSelected: () => {
      const id = state.anchorId || [...state.selectedIds][0];
      if (id) void openDetailDialog(id);
    },
    onDelete: () => {
      const id = state.anchorId || [...state.selectedIds][0];
      const item = state.items.find((i) => i.id === id);
      if (item && item.canDelete) void deleteItem(item);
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
      if (key === "priority") {
        return ((PRIORITY_WEIGHT[a.priority] ?? 2) - (PRIORITY_WEIGHT[b.priority] ?? 2)) * dir;
      }
      if (key === "title") return compareGridValues(a.title, b.title, state.sortDir);
      if (key === "assignees") return compareGridValues(describeAssignees(a), describeAssignees(b), state.sortDir);
      if (key === "creator") return compareGridValues(a.createdByFio, b.createdByFio, state.sortDir);
      if (key === "status") return compareGridValues(describeStatus(a).text, describeStatus(b).text, state.sortDir);
      const aTime = a.myRecipient?.nextRemindAt ?? a.dueAt;
      const bTime = b.myRecipient?.nextRemindAt ?? b.dueAt;
      return (aTime - bTime) * dir;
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

  function renderRows() {
    const sorted = getSortedItems();
    totalCountEl.textContent = `Всего: ${sorted.length}`;

    // 1. PC DataGrid rows
    const frag = document.createDocumentFragment();
    const visibleCols = state.columns.filter((c) => !c.hidden);

    for (const item of sorted) {
      const statusInfo = describeStatus(item);
      const isOverdue = statusInfo.tone === "overdue";
      const isDone = statusInfo.tone === "done";
      const tr = node(
        "tr",
        undefined,
        `dg-row${state.selectedIds.has(item.id) ? " is-selected" : ""}${isOverdue ? " rem-row--overdue" : ""}${isDone ? " rem-row--done" : ""}`,
      );
      tr.dataset.id = item.id;

      for (const col of visibleCols) {
        const td = document.createElement("td");
        if (col.key === "priority") {
          td.append(createPill(PRIORITY_LABELS[item.priority] || "Обычное", item.priority));
        } else if (col.key === "title") {
          const wrap = node("div", undefined, "rem-cell-title-wrap");
          const titleLine = node("span", item.title, "rem-cell-title");
          titleLine.title = item.title;
          wrap.append(titleLine);
          if (item.body || item.link) {
            const subParts = [];
            if (item.link) subParts.push(`↗ ${item.link.label}${item.link.query ? `: ${item.link.query}` : ""}`);
            if (item.body) subParts.push(item.body);
            const sub = node("span", subParts.join(" · "), "rem-cell-sub");
            sub.title = subParts.join(" · ");
            wrap.append(sub);
          }
          td.append(wrap);
        } else if (col.key === "assignees") {
          const text = describeAssignees(item);
          td.textContent = text;
          td.title = item.recipientsPreview.map((r) => r.userFio).join(", ") || text;
        } else if (col.key === "schedule") {
          td.textContent = item.scheduleSummary;
          td.title = item.scheduleSummary;
        } else if (col.key === "nextAt") {
          const nextMs = item.myRecipient?.nextRemindAt ?? item.dueAt;
          const main = item.myRecipient?.status === "completed"
            ? formatSamaraShort(item.myRecipient.completedAt)
            : formatSamaraShort(nextMs);
          td.textContent = main;
          td.style.fontVariantNumeric = "tabular-nums";
          td.title = item.deadlineAt
            ? `Напоминание: ${formatSamaraFull(nextMs)} | Срок: ${formatSamaraFull(item.deadlineAt)}`
            : formatSamaraFull(nextMs);
        } else if (col.key === "status") {
          td.append(createPill(statusInfo.text, statusInfo.tone));
        } else if (col.key === "creator") {
          const label = item.assignedByAdmin ? formatShortFio(item.createdByFio) : "Личное";
          td.textContent = label;
          td.title = item.createdByFio;
        } else if (col.key === "actions") {
          td.className = "mt-sticky-actions rem-actions-cell";
          const box = node("div", undefined, "rem-row-actions");
          if (item.canComplete) {
            const okBtn = node("button", "✓ Готово", "rem-mini-btn rem-mini-btn--ok");
            okBtn.type = "button";
            okBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              if (item.requireComment) void openDetailDialog(item.id);
              else void completeItem(item.id, "");
            });
            box.append(okBtn);
          }
          if (item.canSnooze) {
            const snoozeBtn = node("button", "+1ч", "rem-mini-btn");
            snoozeBtn.type = "button";
            snoozeBtn.title = "Отложить на 1 час";
            snoozeBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              void snoozeItem(item.id, { minutes: 60 });
            });
            box.append(snoozeBtn);
          }
          if (item.canReopen && !item.canComplete) {
            const reopenBtn = node("button", "Вернуть", "rem-mini-btn");
            reopenBtn.type = "button";
            reopenBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              void reopenItem(item.id);
            });
            box.append(reopenBtn);
          }
          if (item.link) {
            const goBtn = node("button", "↗", "rem-mini-btn");
            goBtn.type = "button";
            goBtn.title = `Перейти: ${item.link.label}`;
            goBtn.addEventListener("click", (e) => {
              e.stopPropagation();
              jumpToReminderLink(item.link);
            });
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
      title: "Нет напоминаний",
      hint: state.search || state.priority || state.status || state.source || state.assigneeId
        ? "Измените фильтры или поисковый запрос"
        : "Нажмите «+ Создать», чтобы добавить напоминание",
    });

    // 2. Mobile card list
    const mobileFrag = document.createDocumentFragment();
    if (sorted.length === 0) {
      mobileFrag.append(node("div", "Напоминаний по выбранному фильтру нет.", "reminders-popover__empty"));
    } else {
      for (const item of sorted) {
        mobileFrag.append(buildReminderCard(item, { compact: false, showAdminSummary: state.scope === "assigned" || state.scope === "all" }));
      }
    }
    mobileList.replaceChildren(mobileFrag);
  }

  async function loadAssignees() {
    try {
      const data = await apiJson("/api/reminders/assignees");
      state.assignees = {
        users: Array.isArray(data?.users) ? data.users : [],
        positions: Array.isArray(data?.positions) ? data.positions : [],
      };
      const user = getCurrentUser();
      const showAssigneeFilter = Boolean(user?.isAdmin && state.assignees.users.length > 0);
      assigneeFilterField.hidden = !showAssigneeFilter;
      if (showAssigneeFilter) {
        assigneeFilterSelect.setOptions([
          { value: "", label: "Все сотрудники" },
          ...state.assignees.users.map((u) => ({ value: u.id, label: u.fio })),
        ]);
      }
    } catch {
      // ignore
    }
  }

  async function loadList() {
    if (state.listAbort) state.listAbort.abort();
    const controller = new AbortController();
    state.listAbort = controller;
    try {
      const params = new URLSearchParams({ scope: state.scope });
      if (state.priority) params.set("priority", state.priority);
      if (state.status) params.set("status", state.status);
      if (state.source) params.set("source", state.source);
      if (state.assigneeId) params.set("assigneeId", state.assigneeId);
      if (state.search.trim()) params.set("q", state.search.trim());
      const data = await apiJson(`/api/reminders?${params.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      state.items = Array.isArray(data.items) ? data.items : [];
      if (data.summary) applySummary(data.summary);
      renderRows();
    } catch (err) {
      if (controller.signal.aborted) return;
      syncTableEmptyState(tableScroll, {
        visible: true,
        title: "Не удалось загрузить напоминания",
        hint: err instanceof Error ? err.message : "Повторите попытку",
      });
    }
  }

  // --- Detail / Control Dialog ---
  async function openDetailDialog(reminderId) {
    detailDialog.replaceChildren();
    let detail;
    try {
      const res = await apiJson(`/api/reminders/${reminderId}`);
      detail = res.item;
    } catch (err) {
      showSimpleToast(err instanceof Error ? err.message : "Не удалось открыть напоминание.");
      return;
    }

    const head = node("header", undefined, "rem-dialog__head");
    const headText = node("div");
    const titleEl = node("h2", detail.title, "rem-dialog__title");
    titleEl.id = "reminders-detail-title";
    const subEl = node("p", `Создал: ${detail.createdByFio} · ${formatSamaraFull(detail.createdAt)}`, "rem-dialog__subtitle");
    headText.append(titleEl, subEl);
    const closeX = createFormCloseButton({ ariaLabel: "Закрыть", title: "Закрыть", onClick: () => detailDialog.close() });
    head.append(headText, closeX);

    const body = node("div", undefined, "rem-dialog__body");

    const badges = node("div", undefined, "rem-card__meta");
    const badgeNodes = [
      createPill(PRIORITY_LABELS[detail.priority] || "Обычное", detail.priority),
      createPill(describeStatus(detail).text, describeStatus(detail).tone),
      detail.assignedByAdmin ? createPill("Поставлено администратором", "admin") : createPill("Личное", "personal"),
      detail.completionMode === "shared" && detail.recipientCount > 1 ? createPill("Общая задача на группу", "active") : null,
      !detail.allowSnooze ? createPill("Нельзя отложить", "urgent") : null,
    ].filter(Boolean);
    badges.append(...badgeNodes);
    body.append(badges);

    if (detail.body) {
      const box = node("div", undefined, "rem-form-section");
      box.append(node("h3", "Описание", "rem-form-section__title"), node("p", detail.body, "rem-card__body"));
      body.append(box);
    }

    const schedBox = node("div", undefined, "rem-form-section");
    schedBox.append(node("h3", "Расписание и параметры", "rem-form-section__title"));
    const schedMeta = node("div", undefined, "rem-card__meta");
    schedMeta.append(
      node("span", `Режим: ${detail.scheduleSummary}`),
      node("span", `Старт: ${formatSamaraFull(detail.dueAt)}`),
    );
    if (detail.deadlineAt) {
      schedMeta.append(node("span", `Срок: ${formatSamaraFull(detail.deadlineAt)}`));
    }
    schedBox.append(schedMeta);
    if (detail.link) {
      const linkBtn = node("button", `↗ Перейти: ${detail.link.label}${detail.link.query ? ` (${detail.link.query})` : ""}`, "dg-btn");
      linkBtn.type = "button";
      linkBtn.style.alignSelf = "flex-start";
      linkBtn.addEventListener("click", () => jumpToReminderLink(detail.link));
      schedBox.append(linkBtn);
    }
    body.append(schedBox);

    // Completion box if current user can complete
    let commentInput = null;
    if (detail.canComplete) {
      const actBox = node("div", undefined, "rem-form-section");
      actBox.append(node("h3", "Действия исполнителя", "rem-form-section__title"));
      commentInput = node("input", undefined, "dg-input");
      commentInput.type = "text";
      commentInput.maxLength = 1000;
      commentInput.placeholder = detail.requireComment
        ? "Комментарий о выполнении (обязательно)…"
        : "Комментарий о выполнении (необязательно)…";
      const actRow = node("div", undefined, "rem-card__actions");
      const doneBtn = node("button", "✓ Отметить выполненным", "dg-btn dg-btn--primary");
      doneBtn.type = "button";
      doneBtn.addEventListener("click", async () => {
        const text = commentInput.value.trim();
        if (detail.requireComment && !text) {
          commentInput.focus();
          showSimpleToast("Укажите комментарий о выполнении.");
          return;
        }
        doneBtn.disabled = true;
        try {
          await completeItem(detail.id, text);
          detailDialog.close();
        } catch (err) {
          doneBtn.disabled = false;
          showSimpleToast(err instanceof Error ? err.message : "Ошибка");
        }
      });
      actRow.append(doneBtn);
      if (detail.canSnooze) {
        for (const p of [
          { label: "+15 мин", opts: { minutes: 15 } },
          { label: "+1 час", opts: { minutes: 60 } },
          { label: "+3 часа", opts: { minutes: 180 } },
          { label: "Завтра 09:00", opts: { preset: "tomorrow_morning" } },
        ]) {
          const b = node("button", p.label, "dg-btn");
          b.type = "button";
          b.addEventListener("click", async () => {
            await snoozeItem(detail.id, p.opts);
            detailDialog.close();
          });
          actRow.append(b);
        }
      }
      actBox.append(commentInput, actRow);
      body.append(actBox);
    }

    // Recipients progress table (Admin / Creator control)
    if (Array.isArray(detail.recipients) && detail.recipients.length > 0 && (getCurrentUser()?.isAdmin || detail.recipients.length > 1)) {
      const recBox = node("div", undefined, "rem-form-section");
      recBox.append(node("h3", `Контроль исполнения (${detail.completedRecipientCount}/${detail.recipientCount})`, "rem-form-section__title"));
      const tableWrap = node("div", undefined, "mt-table-host");
      const table = node("table", undefined, "rem-detail-table");
      table.innerHTML = "<thead><tr><th>Сотрудник</th><th>Статус</th><th>Просмотрено</th><th>Комментарий</th></tr></thead>";
      const tbody = document.createElement("tbody");
      for (const r of detail.recipients) {
        const tr = document.createElement("tr");
        const tdUser = node("td", r.userFio);
        const tdStatus = document.createElement("td");
        if (r.status === "completed") {
          const byOther = r.completedByFio && r.completedByUserId !== r.userId ? ` (${formatShortFio(r.completedByFio)})` : "";
          tdStatus.append(createPill(`Выполнено ${formatSamaraShort(r.completedAt)}${byOther}`, "done"));
        } else if (r.status === "snoozed") {
          tdStatus.append(createPill(`Отложено до ${formatSamaraShort(r.snoozedUntil)}`, "snoozed"));
        } else if (r.isOverdue) {
          tdStatus.append(createPill("Просрочено", "overdue"));
        } else {
          tdStatus.append(createPill("Активно", "active"));
        }
        const tdSeen = node("td", r.seenAt ? formatSamaraShort(r.seenAt) : "Не видел");
        const tdComment = node("td", r.completionComment || "—");
        tr.append(tdUser, tdStatus, tdSeen, tdComment);
        tbody.append(tr);
      }
      table.append(tbody);
      tableWrap.append(table);
      recBox.append(tableWrap);
      body.append(recBox);
    }

    // Event history timeline
    if (Array.isArray(detail.events) && detail.events.length > 0) {
      const histBox = node("div", undefined, "rem-form-section");
      histBox.append(node("h3", "История действий", "rem-form-section__title"));
      const ul = node("ul", undefined, "rem-timeline");
      for (const evt of detail.events.slice(0, 15)) {
        const li = node("li", undefined, "rem-timeline__item");
        li.append(
          node("span", `${formatShortFio(evt.actorFio)}: ${evt.details}`),
          node("span", formatSamaraShort(evt.createdAt), "rem-timeline__time"),
        );
        ul.append(li);
      }
      histBox.append(ul);
      body.append(histBox);
    }

    const footer = node("footer", undefined, "rem-dialog__footer");
    const leftBtns = node("div", undefined, "rem-inline-row");
    if (detail.canEdit) {
      const editBtn = node("button", "Редактировать", "dg-btn");
      editBtn.type = "button";
      editBtn.addEventListener("click", () => {
        detailDialog.close();
        void openEditorDialog(detail.id);
      });
      leftBtns.append(editBtn);
    }
    if (detail.canReopen) {
      const reopenBtn = node("button", "Возобновить", "dg-btn");
      reopenBtn.type = "button";
      reopenBtn.addEventListener("click", async () => {
        await reopenItem(detail.id);
        detailDialog.close();
      });
      leftBtns.append(reopenBtn);
    }
    if (detail.canDelete) {
      const delBtn = node("button", "Удалить", "dg-btn rem-mini-btn--danger");
      delBtn.type = "button";
      delBtn.addEventListener("click", () => void deleteItem(detail));
      leftBtns.append(delBtn);
    }
    const closeFooterBtn = node("button", "Закрыть", "dg-btn");
    closeFooterBtn.type = "button";
    closeFooterBtn.addEventListener("click", () => detailDialog.close());
    footer.append(leftBtns, closeFooterBtn);

    detailDialog.append(head, body, footer);
    detailDialog.showModal();
  }

  // --- Create / Edit Dialog ---
  async function openEditorDialog(existingId = null, { duplicate = false } = {}) {
    const user = getCurrentUser();
    const isAdmin = Boolean(user?.isAdmin);
    if (isAdmin && state.assignees.users.length === 0) {
      await loadAssignees();
    }

    let existing = null;
    if (existingId) {
      try {
        const res = await apiJson(`/api/reminders/${existingId}`);
        existing = res.item;
      } catch (err) {
        showSimpleToast(err instanceof Error ? err.message : "Не удалось загрузить напоминание.");
        return;
      }
    }

    const isEditing = Boolean(existing && !duplicate);
    const now = Date.now();
    const initTitle = existing ? existing.title : "";
    const initBody = existing ? existing.body : "";
    const initPriority = existing ? existing.priority : "normal";
    const initTargetMode = isAdmin ? (existing ? existing.targetMode : "self") : "self";
    const initSelectedUsers = new Set(
      existing && existing.recipients
        ? existing.recipients.map((r) => r.userId)
        : (user?.id ? [user.id] : []),
    );
    const initPositionId = existing?.targetPositionId || (state.assignees.positions[0]?.id || "");
    const initCompletionMode = existing?.completionMode || "individual";
    const initDueAt = existing && !duplicate ? existing.dueAt : now;
    const initDeadlineAt = existing?.deadlineAt ?? null;
    const initNagMinutes = existing ? existing.nagIntervalMinutes : (isAdmin ? 60 : null);
    const initWorkHours = existing ? existing.workHoursOnly : true;
    const initShowOnLogin = existing ? existing.showOnLogin : true;
    const initAllowSnooze = existing ? existing.allowSnooze : true;
    const initRequireComment = existing ? existing.requireComment : false;
    const initNotifyCreator = existing ? existing.notifyCreatorOnComplete : true;
    const initRec = existing?.recurrence || { kind: "none", interval: 1, unit: "days", weekdays: [1], monthDay: 1, time: "09:00", endAt: null };
    const initLinkKind = existing?.link?.kind || "";
    const initLinkQuery = existing?.link?.query || "";

    editorDialog.replaceChildren();

    const head = node("header", undefined, "rem-dialog__head");
    const headText = node("div");
    const titleEl = node(
      "h2",
      isEditing ? "Редактировать напоминание" : (duplicate ? "Копия напоминания" : "Новое напоминание"),
      "rem-dialog__title",
    );
    titleEl.id = "reminders-editor-title";
    headText.append(titleEl, node("p", isAdmin ? "Назначьте себе, выбранным сотрудникам, должности или всей команде" : "Личное напоминание с гибким расписанием", "rem-dialog__subtitle"));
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

    // 1. Main info (Title, Description, Priority)
    const grid1 = node("div", undefined, "rem-form-grid");
    const titleField = node("div", undefined, "dg-field rem-form-span2");
    const titleInput = node("input", undefined, "dg-input");
    titleInput.id = "rem-ed-title";
    titleInput.type = "text";
    titleInput.required = true;
    titleInput.maxLength = 200;
    titleInput.placeholder = "Например: Проверить заказ поставщику или позвонить клиенту…";
    titleInput.value = initTitle;
    titleField.append(node("label", "Заголовок напоминания *", "dg-field__label"), titleInput);

    const descField = node("div", undefined, "dg-field rem-form-span2");
    const descInput = node("textarea", undefined, "dg-textarea");
    descInput.id = "rem-ed-body";
    descInput.rows = 2;
    descInput.maxLength = 4000;
    descInput.placeholder = "Подробности, артикул, номер машины или инструкция (необязательно)…";
    descInput.value = initBody;
    descField.append(node("label", "Описание", "dg-field__label"), descInput);

    let priorityVal = initPriority;
    const priorityField = node("div", undefined, "dg-field");
    const prioritySelect = createUiKitSelect({
      ariaLabel: "Важность",
      value: priorityVal,
      options: [
        { value: "normal", label: "Обычное (уведомление в углу)" },
        { value: "high", label: "Важное (модальное окно)" },
        { value: "urgent", label: "Срочное (модальное + звук)" },
        { value: "low", label: "Низкое" },
      ],
      onChange: (v) => { priorityVal = v; },
    });
    priorityField.append(node("span", "Важность и тип показа", "dg-field__label"), prioritySelect.el);

    let linkKindVal = initLinkKind;
    const linkField = node("div", undefined, "dg-field");
    const linkSelect = createUiKitSelect({
      ariaLabel: "Привязка к разделу",
      value: linkKindVal,
      options: LINK_OPTIONS,
      onChange: (v) => {
        linkKindVal = v;
        linkQueryField.hidden = !v;
      },
    });
    linkField.append(node("span", "Привязать к разделу (опционально)", "dg-field__label"), linkSelect.el);

    const linkQueryField = node("div", undefined, "dg-field rem-form-span2");
    linkQueryField.hidden = !linkKindVal;
    const linkQueryInput = node("input", undefined, "dg-input");
    linkQueryInput.type = "text";
    linkQueryInput.maxLength = 200;
    linkQueryInput.placeholder = "Артикул, ФИО покупателя или номер (подставится при переходе)…";
    linkQueryInput.value = initLinkQuery;
    linkQueryField.append(node("label", "Поисковый запрос при переходе", "dg-field__label"), linkQueryInput);

    grid1.append(titleField, descField, priorityField, linkField, linkQueryField);
    body.append(grid1);

    // 2. Assignees section (Admin only!)
    let targetModeVal = initTargetMode;
    let positionIdVal = initPositionId;
    let completionModeVal = initCompletionMode;
    if (isAdmin) {
      const assignSec = node("div", undefined, "rem-form-section");
      assignSec.append(node("h3", "Кому назначить", "rem-form-section__title"));

      const modePresets = node("div", undefined, "rem-presets");
      const modeDefs = [
        { id: "self", label: "Себе" },
        { id: "users", label: "Выбрать сотрудников" },
        ...(state.assignees.positions.length > 0 ? [{ id: "position", label: "По должности" }] : []),
        { id: "all", label: "Всем сотрудникам" },
      ];
      const usersPickerWrap = node("div");
      const posPickerWrap = node("div", undefined, "dg-field");
      const completionModeWrap = node("div", undefined, "dg-field");

      const syncTargetVisibility = () => {
        const isUsers = targetModeVal === "users" || targetModeVal === "user";
        usersPickerWrap.hidden = !isUsers;
        posPickerWrap.hidden = targetModeVal !== "position";
        const isMulti = targetModeVal === "all" || targetModeVal === "position" || (isUsers && initSelectedUsers.size > 1);
        completionModeWrap.hidden = !isMulti;
        adminControlsWrap.hidden = targetModeVal === "self";
        for (const btn of modePresets.querySelectorAll(".rem-preset-chip")) {
          const active = btn.dataset.mode === targetModeVal || (btn.dataset.mode === "users" && targetModeVal === "user");
          btn.classList.toggle("is-active", active);
        }
      };

      for (const m of modeDefs) {
        const btn = node("button", m.label, "rem-preset-chip");
        btn.type = "button";
        btn.dataset.mode = m.id;
        btn.addEventListener("click", () => {
          targetModeVal = m.id;
          syncTargetVisibility();
        });
        modePresets.append(btn);
      }

      const usersBox = node("div", undefined, "rem-assignees-box");
      for (const u of state.assignees.users) {
        const chip = node("button", undefined, `rem-user-chip${initSelectedUsers.has(u.id) ? " is-selected" : ""}`);
        chip.type = "button";
        chip.dataset.userId = u.id;
        chip.append(node("span", undefined, `rem-online-dot${u.online ? " is-online" : ""}`), node("span", u.fio));
        chip.addEventListener("click", () => {
          if (initSelectedUsers.has(u.id)) initSelectedUsers.delete(u.id);
          else initSelectedUsers.add(u.id);
          chip.classList.toggle("is-selected", initSelectedUsers.has(u.id));
          syncTargetVisibility();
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
          { value: "individual", label: "Индивидуально (каждый закрывает свою копию)" },
          { value: "shared", label: "Общая задача (кто первый выполнил — закрылась у всех)" },
        ],
        onChange: (v) => { completionModeVal = v; },
      });
      completionModeWrap.append(node("span", "Закрытие группового напоминания", "dg-field__label"), compSelect.el);

      assignSec.append(modePresets, usersPickerWrap, posPickerWrap, completionModeWrap);
      body.append(assignSec);
      // Defer syncTargetVisibility until adminControlsWrap exists
      form._syncTargetVisibility = syncTargetVisibility;
    }

    // 3. Start Time & Optional Deadline
    const timeSec = node("div", undefined, "rem-form-section");
    timeSec.append(node("h3", "Когда напомнить", "rem-form-section__title"));

    const startPresets = node("div", undefined, "rem-presets");
    const dueInput = node("input", undefined, "dg-input");
    dueInput.id = "rem-ed-due";
    dueInput.type = "datetime-local";
    dueInput.value = toSamaraLocalInput(initDueAt);

    const setDueMs = (ms) => {
      dueInput.value = toSamaraLocalInput(ms);
    };
    const quickStartDefs = [
      { label: "Сейчас", calc: () => Date.now() },
      { label: "+15 мин", calc: () => Date.now() + 15 * 60_000 },
      { label: "+1 час", calc: () => Date.now() + 60 * 60_000 },
      { label: "+3 часа", calc: () => Date.now() + 180 * 60_000 },
      {
        label: "Завтра 09:00",
        calc: () => {
          const d = new Date(Date.now() + 86_400_000);
          const s = toSamaraLocalInput(d.getTime()).slice(0, 10);
          return fromSamaraLocalInput(`${s}T09:00`) || Date.now() + 86_400_000;
        },
      },
    ];
    for (const q of quickStartDefs) {
      const b = node("button", q.label, "rem-preset-chip");
      b.type = "button";
      b.addEventListener("click", () => setDueMs(q.calc()));
      startPresets.append(b);
    }

    const timeGrid = node("div", undefined, "rem-form-grid");
    const dueField = node("div", undefined, "dg-field");
    dueField.append(node("label", "Дата и время начала", "dg-field__label"), dueInput);

    const deadlineInput = node("input", undefined, "dg-input");
    deadlineInput.id = "rem-ed-deadline";
    deadlineInput.type = "datetime-local";
    deadlineInput.value = initDeadlineAt ? toSamaraLocalInput(initDeadlineAt) : "";
    const deadlineField = node("div", undefined, "dg-field");
    deadlineField.append(node("label", "Крайний срок / дедлайн (опционально)", "dg-field__label"), deadlineInput);

    timeGrid.append(dueField, deadlineField);
    timeSec.append(startPresets, timeGrid);
    body.append(timeSec);

    // 4. Nagging / Re-remind until completed (ANY custom interval!)
    const nagSec = node("div", undefined, "rem-form-section");
    nagSec.append(node("h3", "Повтор напоминания до выполнения", "rem-form-section__title"));

    let nagEnabled = Boolean(initNagMinutes && initNagMinutes > 0);
    let nagValue = 60;
    let nagUnit = "minutes";
    if (initNagMinutes && initNagMinutes > 0) {
      if (initNagMinutes % 1440 === 0) { nagValue = initNagMinutes / 1440; nagUnit = "days"; }
      else if (initNagMinutes % 60 === 0) { nagValue = initNagMinutes / 60; nagUnit = "hours"; }
      else { nagValue = initNagMinutes; nagUnit = "minutes"; }
    }

    const nagPresets = node("div", undefined, "rem-presets");
    const nagCustomRow = node("div", undefined, "rem-inline-row");
    const nagNumInput = node("input", undefined, "dg-input rem-number-input");
    nagNumInput.id = "rem-ed-nag-num";
    nagNumInput.type = "number";
    nagNumInput.min = "1";
    nagNumInput.max = "43200";
    nagNumInput.value = String(nagValue);

    const nagUnitSelect = createUiKitSelect({
      ariaLabel: "Единица интервала перенапоминания",
      value: nagUnit,
      options: [
        { value: "minutes", label: "минут" },
        { value: "hours", label: "часов" },
        { value: "days", label: "дней" },
      ],
      onChange: (v) => {
        nagUnit = v;
        syncNagPresets();
      },
    });

    const getNagTotalMinutes = () => {
      if (!nagEnabled) return null;
      const num = Number(nagNumInput.value);
      if (!Number.isInteger(num) || num < 1) return null;
      if (nagUnit === "days") return num * 1440;
      if (nagUnit === "hours") return num * 60;
      return num;
    };

    const nagPresetDefs = [
      { label: "Не повторять", mins: null },
      { label: "15 мин", mins: 15 },
      { label: "30 мин", mins: 30 },
      { label: "1 час", mins: 60 },
      { label: "2 часа", mins: 120 },
      { label: "4 часа", mins: 240 },
      { label: "1 день", mins: 1440 },
    ];

    const workHoursCheck = document.createElement("input");
    workHoursCheck.type = "checkbox";
    workHoursCheck.checked = initWorkHours;
    const workHoursLabel = node("label", undefined, "rem-checkbox-row");
    workHoursLabel.append(workHoursCheck, node("span", "Только в рабочие часы (08:00–20:00), не спамить ночью"));

    const syncNagPresets = () => {
      const current = getNagTotalMinutes();
      nagCustomRow.hidden = !nagEnabled;
      workHoursLabel.hidden = !nagEnabled;
      for (const b of nagPresets.querySelectorAll(".rem-preset-chip")) {
        const m = b.dataset.mins === "" ? null : Number(b.dataset.mins);
        b.classList.toggle("is-active", m === current);
      }
    };

    for (const p of nagPresetDefs) {
      const b = node("button", p.label, "rem-preset-chip");
      b.type = "button";
      b.dataset.mins = p.mins === null ? "" : String(p.mins);
      b.addEventListener("click", () => {
        if (p.mins === null) {
          nagEnabled = false;
        } else {
          nagEnabled = true;
          if (p.mins % 1440 === 0) { nagNumInput.value = String(p.mins / 1440); nagUnit = "days"; }
          else if (p.mins % 60 === 0) { nagNumInput.value = String(p.mins / 60); nagUnit = "hours"; }
          else { nagNumInput.value = String(p.mins); nagUnit = "minutes"; }
          nagUnitSelect.setValue(nagUnit);
        }
        syncNagPresets();
      });
      nagPresets.append(b);
    }
    const customNagBtn = node("button", "Свой интервал…", "rem-preset-chip");
    customNagBtn.type = "button";
    customNagBtn.dataset.mins = "custom";
    customNagBtn.addEventListener("click", () => {
      nagEnabled = true;
      syncNagPresets();
      nagNumInput.focus();
    });
    nagPresets.append(customNagBtn);
    nagNumInput.addEventListener("input", syncNagPresets);

    nagCustomRow.append(node("span", "Повторять каждые:"), nagNumInput, nagUnitSelect.el);
    nagSec.append(nagPresets, nagCustomRow, workHoursLabel);
    syncNagPresets();
    body.append(nagSec);

    // 5. Recurrence Schedule (task repeats after completion / on calendar)
    const recSec = node("div", undefined, "rem-form-section");
    recSec.append(node("h3", "Регулярная задача (по расписанию)", "rem-form-section__title"));

    let recKindVal = initRec.kind || "none";
    let recUnitVal = initRec.unit || "days";
    const recWeekdaysSet = new Set(Array.isArray(initRec.weekdays) && initRec.weekdays.length ? initRec.weekdays : [1]);

    const recKindSelect = createUiKitSelect({
      ariaLabel: "Режим регулярного повторения",
      value: recKindVal,
      options: [
        { value: "none", label: "Разовая (не повторять после выполнения)" },
        { value: "daily", label: "Каждый день (или раз в N дней)" },
        { value: "weekdays", label: "По будням (Пн–Пт)" },
        { value: "weekly", label: "По выбранным дням недели" },
        { value: "monthly", label: "Каждый месяц (N-го числа)" },
        { value: "interval", label: "Каждые N минут / часов / дней / недель / месяцев" },
        { value: "after_completion", label: "Через N времени ПОСЛЕ выполнения" },
      ],
      onChange: (v) => {
        recKindVal = v;
        syncRecFields();
      },
    });

    const recParamsRow = node("div", undefined, "rem-inline-row");
    const recIntervalNum = node("input", undefined, "dg-input rem-number-input");
    recIntervalNum.type = "number";
    recIntervalNum.min = "1";
    recIntervalNum.max = "365";
    recIntervalNum.value = String(initRec.interval || 1);

    const recUnitSelect = createUiKitSelect({
      ariaLabel: "Единица повторения",
      value: recUnitVal,
      options: [
        { value: "minutes", label: "минут" },
        { value: "hours", label: "часов" },
        { value: "days", label: "дней" },
        { value: "weeks", label: "недель" },
        { value: "months", label: "месяцев" },
      ],
      onChange: (v) => { recUnitVal = v; },
    });

    const recMonthDayInput = node("input", undefined, "dg-input rem-number-input");
    recMonthDayInput.type = "number";
    recMonthDayInput.min = "1";
    recMonthDayInput.max = "31";
    recMonthDayInput.value = String(initRec.monthDay || 1);

    const recTimeInput = node("input", undefined, "dg-input");
    recTimeInput.type = "time";
    recTimeInput.style.width = "108px";
    recTimeInput.value = initRec.time || "09:00";

    const recWeekdaysRow = node("div", undefined, "rem-presets");
    for (const wd of WEEKDAYS) {
      const b = node("button", wd.label, `rem-preset-chip${recWeekdaysSet.has(wd.value) ? " is-active" : ""}`);
      b.type = "button";
      b.addEventListener("click", () => {
        if (recWeekdaysSet.has(wd.value) && recWeekdaysSet.size > 1) recWeekdaysSet.delete(wd.value);
        else recWeekdaysSet.add(wd.value);
        b.classList.toggle("is-active", recWeekdaysSet.has(wd.value));
      });
      recWeekdaysRow.append(b);
    }

    const syncRecFields = () => {
      recParamsRow.replaceChildren();
      recWeekdaysRow.hidden = recKindVal !== "weekly";
      if (recKindVal === "none") {
        recParamsRow.hidden = true;
        return;
      }
      recParamsRow.hidden = false;
      if (recKindVal === "interval" || recKindVal === "after_completion") {
        recParamsRow.append(
          node("span", recKindVal === "after_completion" ? "Через:" : "Каждые:"),
          recIntervalNum,
          recUnitSelect.el,
        );
      } else if (recKindVal === "daily") {
        recParamsRow.append(node("span", "Каждые (дней):"), recIntervalNum, node("span", "в"), recTimeInput);
      } else if (recKindVal === "weekdays" || recKindVal === "weekly") {
        recParamsRow.append(node("span", "Время:"), recTimeInput);
      } else if (recKindVal === "monthly") {
        recParamsRow.append(node("span", "Число месяца:"), recMonthDayInput, node("span", "в"), recTimeInput);
      }
    };

    recSec.append(recKindSelect.el, recWeekdaysRow, recParamsRow);
    syncRecFields();
    body.append(recSec);

    // 6. Delivery & Control checkboxes
    const optSec = node("div", undefined, "rem-form-section");
    optSec.append(node("h3", "Показ и контроль", "rem-form-section__title"));

    const showOnLoginCheck = document.createElement("input");
    showOnLoginCheck.type = "checkbox";
    showOnLoginCheck.checked = initShowOnLogin;
    const showOnLoginLbl = node("label", undefined, "rem-checkbox-row");
    showOnLoginLbl.append(showOnLoginCheck, node("span", "Показывать при входе в аккаунт / первом открытии за день"));

    const adminControlsWrap = node("div");
    adminControlsWrap.style.display = "flex";
    adminControlsWrap.style.flexDirection = "column";
    adminControlsWrap.style.gap = "8px";
    adminControlsWrap.hidden = !isAdmin || targetModeVal === "self";

    const allowSnoozeCheck = document.createElement("input");
    allowSnoozeCheck.type = "checkbox";
    allowSnoozeCheck.checked = initAllowSnooze;
    const allowSnoozeLbl = node("label", undefined, "rem-checkbox-row");
    allowSnoozeLbl.append(allowSnoozeCheck, node("span", "Разрешить сотруднику откладывать (Snooze)"));

    const requireCommentCheck = document.createElement("input");
    requireCommentCheck.type = "checkbox";
    requireCommentCheck.checked = initRequireComment;
    const requireCommentLbl = node("label", undefined, "rem-checkbox-row");
    requireCommentLbl.append(requireCommentCheck, node("span", "Требовать комментарий при выполнении"));

    const notifyCreatorCheck = document.createElement("input");
    notifyCreatorCheck.type = "checkbox";
    notifyCreatorCheck.checked = initNotifyCreator;
    const notifyCreatorLbl = node("label", undefined, "rem-checkbox-row");
    notifyCreatorLbl.append(notifyCreatorCheck, node("span", "Уведомить меня, когда сотрудник выполнит"));

    adminControlsWrap.append(allowSnoozeLbl, requireCommentLbl, notifyCreatorLbl);
    optSec.append(showOnLoginLbl, adminControlsWrap);
    body.append(optSec);

    if (form._syncTargetVisibility) form._syncTargetVisibility();

    const footer = node("footer", undefined, "rem-dialog__footer");
    const cancelBtn = node("button", "Отмена", "dg-btn");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => editorDialog.close());
    const submitBtn = node("button", isEditing ? "Сохранить изменения" : "Создать напоминание", "dg-btn dg-btn--primary");
    submitBtn.type = "submit";
    submitBtn.id = "rem-ed-submit";
    const rightGroup = node("div", undefined, "rem-dialog__footer-right");
    rightGroup.append(cancelBtn, submitBtn);
    footer.append(rightGroup);

    form.append(body, footer);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      const dueMs = fromSamaraLocalInput(dueInput.value) ?? Date.now();
      const deadlineMs = deadlineInput.value ? fromSamaraLocalInput(deadlineInput.value) : null;
      const nagMins = getNagTotalMinutes();

      const payload = {
        title: titleInput.value.trim(),
        body: descInput.value.trim(),
        priority: priorityVal,
        targetMode: isAdmin ? targetModeVal : "self",
        assigneeUserIds: isAdmin && (targetModeVal === "users" || targetModeVal === "user") ? [...initSelectedUsers] : undefined,
        targetPositionId: isAdmin && targetModeVal === "position" ? positionIdVal : null,
        completionMode: completionModeVal,
        showOnLogin: showOnLoginCheck.checked,
        allowSnooze: allowSnoozeCheck.checked,
        requireComment: requireCommentCheck.checked,
        notifyCreatorOnComplete: notifyCreatorCheck.checked,
        nagIntervalMinutes: nagMins,
        workHoursOnly: workHoursCheck.checked,
        recurrence: recKindVal === "none"
          ? { kind: "none" }
          : {
            kind: recKindVal,
            interval: Number(recIntervalNum.value) || 1,
            unit: recUnitVal,
            weekdays: [...recWeekdaysSet],
            monthDay: Number(recMonthDayInput.value) || 1,
            time: recTimeInput.value || "09:00",
          },
        dueAt: dueMs,
        deadlineAt: deadlineMs,
        link: linkKindVal ? { kind: linkKindVal, query: linkQueryInput.value.trim() } : null,
      };

      submitBtn.disabled = true;
      try {
        const res = isEditing
          ? await apiJson(`/api/reminders/${existing.id}`, { method: "PUT", body: payload })
          : await apiJson("/api/reminders", { method: "POST", body: payload });
        if (res.summary) applySummary(res.summary);
        editorDialog.close();
        if (state.popoverOpen) void loadPopoverItems();
        if (state.active) void loadList();
      } catch (err) {
        errorBox.textContent = err instanceof Error ? err.message : "Не удалось сохранить напоминание.";
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    });

    editorDialog.append(head, form);
    editorDialog.showModal();
    titleInput.focus();
  }

  // --- SSE Real-Time Connection & Lifecycle ---
  function disconnectSse() {
    if (state.sseReconnectTimer) {
      window.clearTimeout(state.sseReconnectTimer);
      state.sseReconnectTimer = null;
    }
    if (state.sse) {
      try { state.sse.close(); } catch { /* ignore */ }
      state.sse = null;
    }
  }

  function connectSse() {
    disconnectSse();
    if (!getCurrentUser()) return;
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/api/reminders/stream");
    state.sse = es;

    es.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "connected" || msg.type === "changed") {
        if (msg.summary) applySummary(msg.summary);
        if (state.popoverOpen) void loadPopoverItems();
        if (state.active) void loadList();
      } else if (msg.type === "due" && msg.payload) {
        handleDuePayload(msg.payload);
        if (state.popoverOpen) void loadPopoverItems();
        if (state.active) void loadList();
      } else if (msg.type === "creator_notification") {
        showCreatorNotificationToast(msg);
        if (state.active) void loadList();
      } else if (msg.type === "tasks_changed" || msg.type === "task_status_notification") {
        document.dispatchEvent(new CustomEvent("aggregator-tasks-sse-event", { detail: msg }));
      }
    };

    es.onerror = () => {
      if (state.sse !== es) return;
      es.close();
      state.sse = null;
      if (getCurrentUser()) {
        state.sseReconnectTimer = window.setTimeout(() => connectSse(), 5000);
      }
    };
  }

  async function initForAuthenticatedUser(user) {
    if (!user?.id) {
      disconnectSse();
      state.initializedForUserId = null;
      if (topbarBtn) topbarBtn.hidden = true;
      return;
    }
    if (topbarBtn) topbarBtn.hidden = false;
    const isNewUser = state.initializedForUserId !== user.id;
    state.initializedForUserId = user.id;
    renderScopeTabs();
    if (user.isAdmin) void loadAssignees();
    connectSse();

    if (isNewUser) {
      const trigger = window.aggregatorAuthState?.justLoggedIn ? "login" : "session";
      try {
        const duePayload = await apiJson(`/api/reminders/due?trigger=${trigger}`);
        handleDuePayload(duePayload);
      } catch {
        try {
          const sumRes = await apiJson("/api/reminders/summary");
          if (sumRes.summary) applySummary(sumRes.summary);
        } catch { /* ignore */ }
      }
    }
    if (state.active) void loadList();
  }

  document.addEventListener("aggregator-auth-ready", (event) => {
    void initForAuthenticatedUser(event.detail || getCurrentUser());
  });

  document.addEventListener("aggregator-clear-user-session-cache", () => {
    disconnectSse();
    state.initializedForUserId = null;
    state.items = [];
    state.popoverItems = [];
    state.dueQueue = [];
    if (dueDialog.open) dueDialog.close();
    if (editorDialog.open) editorDialog.close();
    if (detailDialog.open) detailDialog.close();
    closePopover();
    if (topbarBtn) topbarBtn.hidden = true;
  });

  // Expose lightweight bridge for Desktop Workspace Home Page widget
  window.__aggregatorRemindersBridge = {
    getSummary: () => state.summary,
    openCreate: () => void openEditorDialog(null),
    openSection: () => openFunction("reminders"),
    openDetail: (id) => void openDetailDialog(id),
    complete: (id) => completeItem(id, ""),
    snooze: (id, opts) => snoozeItem(id, opts),
    fetchMine: async () => {
      const data = await apiJson("/api/reminders?scope=mine");
      if (data.summary) applySummary(data.summary, { silent: true });
      return Array.isArray(data.items) ? data.items : [];
    },
  };

  if (window.aggregatorAuthState?.ready && window.aggregatorAuthState?.user) {
    void initForAuthenticatedUser(window.aggregatorAuthState.user);
  }

  return {
    setActive(name) {
      const next = name === "reminders";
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
