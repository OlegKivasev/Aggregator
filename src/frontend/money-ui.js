import {
  ICONS,
  applyPcRowSelectionClick,
  attachPcListKeyboardNav,
  attachPcRowSelectionGuard,
  createContextMenu,
  createListNavCluster,
  createMoreMenuButton,
  createToolbarSearch,
  createUiKitSelect,
  dgConfirmDialog,
  formatLedgerDate,
  formatShortDate,
  localDay,
  money,
  monthStartDay,
  node,
  postedStatusIcon,
  showDocPostingOverlay,
  svgIcon,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-29";

const LOOKUPS_ENDPOINT = "/api/money/lookups";
const JOURNAL_ENDPOINT = "/api/money/journal";
const STATEMENT_ENDPOINT = "/api/money/statement";
const ACTION_ENDPOINT = "/api/money/documents/action";
const SIDEBAR_STORAGE_KEY = "autoservice.money.sidebarCollapsed.v1";
const PAGE_LIMIT = 50;

function getMoneyActionAccess() {
  const user = window.aggregatorAuthState?.user;
  if (!user) return { canUnpost: false, canDeletionMark: false };
  if (user.isAdmin) return { canUnpost: true, canDeletionMark: true };
  if (user.readOnly) return { canUnpost: false, canDeletionMark: false };
  return {
    canUnpost: user.moneySettings?.canUnpost === true,
    canDeletionMark: user.moneySettings?.canDeletionMark === true,
  };
}

function moneyDocTypeLabel(docType) {
  switch (docType) {
    case "cashReceipt": return "Поступление в кассу";
    case "bankReceipt": return "Поступление на счёт";
    case "cashExpense": return "Расход из кассы";
    case "bankExpense": return "Расход со счёта";
    case "transfer": return "Перемещение денег";
    default: return "Документ";
  }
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

function currentMonthRange() {
  return { from: monthStartDay(), to: localDay(0) };
}

function formatMoneyAmount(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0,00";
  return money.format(num);
}

function formatSignedJournalAmount(item) {
  const abs = Math.abs(Number(item?.amount) || 0);
  const formatted = formatMoneyAmount(abs);
  if (item?.direction === "expense") return `-${formatted}`;
  return formatted;
}

function formatFullDateTimeTitle(iso, number) {
  const datePart = formatShortDate(iso);
  const timePart = typeof iso === "string" && iso.length >= 16 ? iso.slice(11, 16) : "";
  const dt = timePart ? `${datePart} ${timePart}` : datePart;
  return number ? `№ ${number} от ${dt}` : dt;
}

function channelClassName(channelLabel, direction) {
  if (direction === "transfer") return "mny-cell-date__channel mny-cell-date__channel--transfer";
  const text = String(channelLabel || "").toLowerCase();
  if (text.includes("банк") && !text.includes("касс")) {
    return "mny-cell-date__channel mny-cell-date__channel--bank";
  }
  return "mny-cell-date__channel mny-cell-date__channel--cash";
}

function isMobileViewport() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(max-width: 760px)").matches
    : false;
}

function loadSidebarCollapsedPref() {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Ignore storage access errors.
  }
  return isMobileViewport();
}

function saveSidebarCollapsedPref(collapsed) {
  try {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Ignore storage access errors.
  }
}

export function bootstrapMoney(section) {
  if (!section) return { setActive() {} };

  let active = false;
  let initialized = false;
  let lookupsLoaded = false;
  let lookupsLoading = null;

  const state = {
    periodMode: "all", // all | today | month | prevMonth | quarter | custom
    from: "",
    to: "",
    sortDir: "desc",
    search: "",
    operationId: "",
    counterparty: "",
    accountValue: "", // "" or "cash:<uuid>" or "bank:<uuid>"
    authorId: "",
    organizationId: "",
    bank: false,
    cash: false,
    receipts: false,
    expenses: false,
    transfers: false,
    sidebarCollapsed: loadSidebarCollapsedPref(),
  };

  let lookups = {
    accounts: [],
    operations: [],
    authors: [],
    organizations: [],
  };

  let items = [];
  let hasMore = false;
  let nextOffset = 0;
  const selectedIds = new Set();
  let anchorId = null;
  let selectedId = null;
  let loadingJournal = false;
  let loadingMore = false;
  let actionBusy = false;
  let journalController = null;
  let statementController = null;
  let statementTimer = null;
  let counterpartyTimer = null;
  let searchTimer = null;
  let lastLoadedAt = 0;

  // Client-side cache of daily statements keyed by "YYYY-MM-DD|accountId|accountKind"
  const statementCache = new Map();
  let activeStatementKey = "";
  let activeStatement = null;
  let statementLoading = false;
  let statementError = "";

  section.replaceChildren();

  const shell = node("div", undefined, "dg-doc-section mny-shell");

  // Mobile/Classic header (hidden inside PC desktop-workspace where tab bar shows title)
  const mobileHeader = node("header", undefined, "mny-mobile-header");
  const titleEl = node("h2", "Банк и касса");
  titleEl.id = "money-title";
  mobileHeader.append(titleEl);

  // Top toolbar (right-aligned Search Ctrl+F + "Ещё ▾", plus toggle button when sidebar is collapsed)
  const toolbar = node("div", undefined, "dg-toolbar mny-toolbar");
  const toolbarLeft = node("div", undefined, "mny-toolbar__left");
  const toolbarRight = node("div", undefined, "mny-toolbar__right");

  const showSidebarBtn = node("button", undefined, "dg-btn dg-btn--outline mny-sidebar-toggle");
  showSidebarBtn.type = "button";
  showSidebarBtn.id = "money-sidebar-expand";
  const showSidebarIcon = svgIcon(ICONS.filter, "dg-btn__icon");
  const showSidebarLabel = node("span", "Фильтры и ведомость");
  const showSidebarBadge = node("span", "", "mny-toolbar__badge");
  showSidebarBadge.hidden = true;
  showSidebarBtn.append(showSidebarIcon, showSidebarLabel, showSidebarBadge);
  showSidebarBtn.addEventListener("click", () => {
    setSidebarCollapsed(!state.sidebarCollapsed);
  });

  const activeChipsEl = node("div", undefined, "mny-active-chips");
  toolbarLeft.append(showSidebarBtn, activeChipsEl);

  const searchCtrl = createToolbarSearch({
    id: "money-search",
    placeholder: "Поиск (Ctrl+F)",
    ariaLabel: "Поиск по документам банка и кассы",
    className: "mny-toolbar__search",
    onInput: (val) => {
      const next = val.trim();
      if (next === state.search) return;
      state.search = next;
      if (searchTimer) window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        searchTimer = null;
        void loadJournal({ reset: true });
      }, 260);
    },
    onClear: () => {
      if (searchTimer) window.clearTimeout(searchTimer);
      searchTimer = null;
      if (!state.search) return;
      state.search = "";
      void loadJournal({ reset: true });
    },
  });

  const ctxMenu = createContextMenu();
  document.body.append(ctxMenu.el);

  function getSelectedItems() {
    if (selectedIds.size > 0) {
      const list = items.filter((row) => selectedIds.has(row.id));
      if (list.length) return list;
    }
    const single = items.find((row) => row.id === selectedId);
    return single ? [single] : [];
  }

  function buildDocumentActionMenuItems(targetItems) {
    const access = getMoneyActionAccess();
    const list = [];
    const targets = Array.isArray(targetItems) ? targetItems.filter(Boolean) : (targetItems ? [targetItems] : []);
    if (!targets.length || (!access.canUnpost && !access.canDeletionMark)) return list;
    const count = targets.length;
    if (access.canUnpost) {
      const unpostTargets = targets.filter((item) => item.posted && !item.deletionMark);
      list.push({
        label: count > 1 ? `Отменить проведение (${unpostTargets.length})` : "Отменить проведение",
        icon: ICONS.close,
        disabled: actionBusy || unpostTargets.length === 0,
        dataAttr: { moneyAction: "unpost" },
        onClick: () => { void runDocumentActions(unpostTargets, "unpost"); },
      });
    }
    if (access.canDeletionMark) {
      const allDeleted = targets.every((item) => item.deletionMark);
      const baseLabel = allDeleted ? "Снять пометку удаления" : "Пометить на удаление";
      list.push({
        label: count > 1 ? `${baseLabel} (${count})` : baseLabel,
        icon: ICONS.trash,
        kbd: "Del",
        danger: !allDeleted,
        disabled: actionBusy,
        dataAttr: { moneyAction: "toggleDeletionMark" },
        onClick: () => { void runDocumentActions(targets, "toggleDeletionMark"); },
      });
    }
    return list;
  }

  const moreBtn = createMoreMenuButton({
    id: "money-more",
    onRefresh: () => {
      statementCache.clear();
      void loadJournal({ reset: true, forceStatement: true });
    },
    items: () => {
      const docActions = buildDocumentActionMenuItems(getSelectedItems());
      const menu = [];
      if (docActions.length) {
        menu.push(...docActions, { divider: true });
      }
      menu.push(
        {
          label: state.sidebarCollapsed ? "Показать фильтры и ведомость" : "Свернуть фильтры и ведомость",
          icon: ICONS.filter,
          onClick: () => setSidebarCollapsed(!state.sidebarCollapsed),
        },
        {
          label: "Сбросить фильтры",
          icon: ICONS.close,
          disabled: countActiveFilters() === 0 && !state.search,
          onClick: () => resetAllFilters(),
        },
      );
      return menu;
    },
  });

  toolbarRight.append(searchCtrl.el, moreBtn);
  toolbar.append(toolbarLeft, toolbarRight);

  // Feedback bar
  const feedbackEl = node("div", undefined, "mny-feedback");
  feedbackEl.id = "money-feedback";
  feedbackEl.setAttribute("role", "status");
  feedbackEl.setAttribute("aria-live", "polite");
  feedbackEl.hidden = true;
  const feedbackText = node("span");
  const feedbackRetry = node("button", "Повторить", "dg-btn dg-btn--outline");
  feedbackRetry.type = "button";
  feedbackRetry.addEventListener("click", () => {
    void loadJournal({ reset: true, forceStatement: true });
  });
  feedbackEl.append(feedbackText, feedbackRetry);

  // Main split workspace
  const workspace = node("div", undefined, "mny-workspace");
  const mainPane = node("div", undefined, "mny-main");

  const scrollWrap = node("div", undefined, "mny-scroll");
  const table = node("table", undefined, "dg-table mny-table");
  table.id = "money-journal-table";
  table.setAttribute("aria-label", "Журнал документов по банку и кассе");

  const thead = node("thead");
  const headerRow = node("tr");

  const thDate = node("th", undefined, "mny-th-date");
  thDate.scope = "col";
  const dateSortBtn = node("button", undefined, "mny-th-date__btn");
  dateSortBtn.type = "button";
  dateSortBtn.id = "money-sort-date";
  dateSortBtn.title = "Изменить порядок сортировки по дате";
  const dateSortTop = node("span", undefined, "mny-th-date__top");
  const dateSortArrow = node("span", "↓", "mny-sort-arrow");
  dateSortTop.append(node("span", "Дата"), dateSortArrow);
  dateSortBtn.append(dateSortTop, node("span", "Банк / Касса", "mny-th-date__sub"));
  dateSortBtn.addEventListener("click", () => {
    state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
    syncSortIndicator();
    void loadJournal({ reset: true });
  });
  thDate.append(dateSortBtn);

  const thOp = node("th", "Операция", "mny-th-op");
  thOp.scope = "col";
  const thAmount = node("th", "Сумма", "mny-th-amount");
  thAmount.scope = "col";
  const thCp = node("th", "Контрагент / получатель", "mny-th-cp");
  thCp.scope = "col";
  const thAcc = node("th", "Счёт / касса", "mny-th-account");
  thAcc.scope = "col";

  headerRow.append(thDate, thOp, thAmount, thCp, thAcc);
  thead.append(headerRow);

  const tbody = node("tbody");
  tbody.id = "money-journal-rows";
  attachPcRowSelectionGuard(tbody);
  table.append(thead, tbody);
  scrollWrap.append(table);

  // Infinite scroll on journal table
  scrollWrap.addEventListener("scroll", () => {
    if (!active || !hasMore || loadingJournal || loadingMore) return;
    const remaining = scrollWrap.scrollHeight - scrollWrap.scrollTop - scrollWrap.clientHeight;
    if (remaining <= 160) {
      void loadJournal({ reset: false });
    }
  });

  // Footer with count, "Показать ещё", and 1C 4-button list navigation cluster
  const footer = node("div", undefined, "mny-footer");
  const footerLeft = node("div", undefined, "mny-footer__left");
  const countEl = node("span", "Загрузка…", "mny-footer__count");
  countEl.id = "money-count";
  const loadMoreBtn = node("button", "Показать ещё", "dg-btn dg-btn--outline mny-footer__more");
  loadMoreBtn.type = "button";
  loadMoreBtn.id = "money-load-more";
  loadMoreBtn.hidden = true;
  loadMoreBtn.addEventListener("click", () => {
    if (!loadingJournal && !loadingMore && hasMore) {
      void loadJournal({ reset: false });
    }
  });
  footerLeft.append(countEl, loadMoreBtn);

  const navCluster = createListNavCluster({
    onTop: () => moveSelection("top"),
    onUp: () => moveSelection("up"),
    onDown: () => moveSelection("down"),
    onEnd: () => moveSelection("end"),
  });

  footer.append(footerLeft, navCluster.el);
  mainPane.append(scrollWrap, footer);

  // --- Right collapsible sidebar ---
  const sidebar = node("aside", undefined, "mny-sidebar");
  sidebar.id = "money-sidebar";
  sidebar.setAttribute("aria-label", "Фильтры и ведомость");

  const sidebarBody = node("div", undefined, "mny-sidebar__body");

  // 1. Period link + popover
  const periodWrap = node("div", undefined, "mny-period-wrap");
  const periodLink = node("button", "Период: за все время", "mny-period-link");
  periodLink.type = "button";
  periodLink.id = "money-period-toggle";
  periodLink.setAttribute("aria-expanded", "false");

  const periodPopover = node("div", undefined, "mny-period-popover");
  periodPopover.id = "money-period-popover";
  periodPopover.hidden = true;

  const periodPresetsWrap = node("div", undefined, "mny-period-presets");
  const presetButtons = new Map();
  const PERIOD_PRESETS = [
    { key: "all", label: "За всё время" },
    { key: "today", label: "Сегодня" },
    { key: "month", label: "Текущий месяц" },
    { key: "prevMonth", label: "Прошлый месяц" },
    { key: "quarter", label: "Квартал" },
  ];
  for (const preset of PERIOD_PRESETS) {
    const btn = node("button", preset.label, "mny-period-preset");
    btn.type = "button";
    btn.dataset.periodPreset = preset.key;
    btn.addEventListener("click", () => {
      applyPeriodPreset(preset.key);
      closePeriodPopover();
      void loadJournal({ reset: true });
    });
    presetButtons.set(preset.key, btn);
    periodPresetsWrap.append(btn);
  }

  const periodCustom = node("div", undefined, "mny-period-custom");
  const fromLabel = node("label", undefined, "mny-period-field");
  fromLabel.append(node("span", "С"));
  const fromInput = node("input");
  fromInput.type = "date";
  fromInput.id = "money-period-from";
  fromLabel.append(fromInput);

  const toLabel = node("label", undefined, "mny-period-field");
  toLabel.append(node("span", "По"));
  const toInput = node("input");
  toInput.type = "date";
  toInput.id = "money-period-to";
  toLabel.append(toInput);
  periodCustom.append(fromLabel, toLabel);

  const periodActions = node("div", undefined, "mny-period-actions");
  const periodResetBtn = node("button", "Сбросить", "dg-btn dg-btn--outline");
  periodResetBtn.type = "button";
  periodResetBtn.addEventListener("click", () => {
    applyPeriodPreset("all");
    closePeriodPopover();
    void loadJournal({ reset: true });
  });
  const periodApplyBtn = node("button", "Применить", "dg-btn dg-btn--primary");
  periodApplyBtn.type = "button";
  periodApplyBtn.id = "money-period-apply";
  periodApplyBtn.addEventListener("click", () => {
    const f = fromInput.value.trim();
    const t = toInput.value.trim();
    if (!f && !t) {
      applyPeriodPreset("all");
    } else {
      state.periodMode = "custom";
      state.from = f;
      state.to = t;
      if (state.from && state.to && state.from > state.to) {
        const tmp = state.from;
        state.from = state.to;
        state.to = tmp;
      }
      syncPeriodUi();
    }
    closePeriodPopover();
    void loadJournal({ reset: true });
  });
  periodActions.append(periodResetBtn, periodApplyBtn);
  periodPopover.append(periodPresetsWrap, periodCustom, periodActions);
  periodWrap.append(periodLink, periodPopover);

  const closePeriodPopover = () => {
    if (periodPopover.hidden) return;
    periodPopover.hidden = true;
    periodLink.setAttribute("aria-expanded", "false");
  };

  periodLink.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const willOpen = periodPopover.hidden;
    periodPopover.hidden = !willOpen;
    periodLink.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) {
      fromInput.value = state.from;
      toInput.value = state.to;
    }
  });

  document.addEventListener("pointerdown", (ev) => {
    if (!periodPopover.hidden && !periodWrap.contains(ev.target)) {
      closePeriodPopover();
    }
  });

  // 2. Five 1C filter controls
  const filtersBox = node("div", undefined, "mny-filters");

  const operationSelect = createUiKitSelect({
    ariaLabel: "Фильтр по операции",
    placeholder: "Операция",
    options: [{ value: "", label: "Операция" }],
    value: "",
    dataset: { moneyFilter: "operation" },
    onBeforeOpen: () => ensureLookupsLoaded(),
    onChange: (val) => {
      state.operationId = val;
      syncFilterIndicators();
      void loadJournal({ reset: true });
    },
  });
  const operationWrap = node("div", undefined, "mny-filter-field");
  operationWrap.append(operationSelect.el);

  const counterpartyWrap = node("div", undefined, "mny-filter-field");
  const counterpartyInputWrap = node("div", undefined, "mny-input-wrap");
  const counterpartyInput = node("input", undefined, "mny-input");
  counterpartyInput.type = "text";
  counterpartyInput.id = "money-filter-counterparty";
  counterpartyInput.placeholder = "Контрагент, ИНН, телефон";
  counterpartyInput.setAttribute("aria-label", "Контрагент, ИНН, телефон");
  counterpartyInput.autocomplete = "off";
  const counterpartyClear = node("button", "×", "mny-input-clear");
  counterpartyClear.type = "button";
  counterpartyClear.title = "Очистить";
  counterpartyClear.setAttribute("aria-label", "Очистить фильтр контрагента");
  counterpartyClear.hidden = true;
  counterpartyInput.addEventListener("input", () => {
    const val = counterpartyInput.value.trim();
    counterpartyClear.hidden = !counterpartyInput.value;
    if (counterpartyTimer) window.clearTimeout(counterpartyTimer);
    counterpartyTimer = window.setTimeout(() => {
      counterpartyTimer = null;
      if (val === state.counterparty) return;
      state.counterparty = val;
      syncFilterIndicators();
      void loadJournal({ reset: true });
    }, 260);
  });
  counterpartyClear.addEventListener("click", () => {
    counterpartyInput.value = "";
    counterpartyClear.hidden = true;
    if (counterpartyTimer) window.clearTimeout(counterpartyTimer);
    counterpartyTimer = null;
    if (state.counterparty) {
      state.counterparty = "";
      syncFilterIndicators();
      void loadJournal({ reset: true });
    }
    counterpartyInput.focus();
  });
  counterpartyInputWrap.append(counterpartyInput, counterpartyClear);
  counterpartyWrap.append(counterpartyInputWrap);

  const accountSelect = createUiKitSelect({
    ariaLabel: "Фильтр по счёту или кассе",
    placeholder: "Счет / касса",
    options: [{ value: "", label: "Счет / касса" }],
    value: "",
    dataset: { moneyFilter: "account" },
    onBeforeOpen: () => ensureLookupsLoaded(),
    onChange: (val) => {
      state.accountValue = val;
      syncFilterIndicators();
      void loadJournal({ reset: true });
    },
  });
  const accountWrap = node("div", undefined, "mny-filter-field");
  accountWrap.append(accountSelect.el);

  const authorSelect = createUiKitSelect({
    ariaLabel: "Фильтр по автору",
    placeholder: "Автор",
    options: [{ value: "", label: "Автор" }],
    value: "",
    dataset: { moneyFilter: "author" },
    onBeforeOpen: () => ensureLookupsLoaded(),
    onChange: (val) => {
      state.authorId = val;
      syncFilterIndicators();
      void loadJournal({ reset: true });
    },
  });
  const authorWrap = node("div", undefined, "mny-filter-field");
  authorWrap.append(authorSelect.el);

  const organizationSelect = createUiKitSelect({
    ariaLabel: "Фильтр по организации",
    placeholder: "Организация",
    options: [{ value: "", label: "Организация" }],
    value: "",
    dataset: { moneyFilter: "organization" },
    onBeforeOpen: () => ensureLookupsLoaded(),
    onChange: (val) => {
      state.organizationId = val;
      syncFilterIndicators();
      void loadJournal({ reset: true });
    },
  });
  const organizationWrap = node("div", undefined, "mny-filter-field");
  organizationWrap.append(organizationSelect.el);

  const resetRow = node("div", undefined, "mny-filters-reset-row");
  resetRow.hidden = true;
  const resetFiltersLink = node("button", "Сбросить фильтры", "mny-text-btn");
  resetFiltersLink.type = "button";
  resetFiltersLink.id = "money-filters-reset";
  resetFiltersLink.addEventListener("click", () => resetAllFilters());
  resetRow.append(resetFiltersLink);

  filtersBox.append(
    operationWrap,
    counterpartyWrap,
    accountWrap,
    authorWrap,
    organizationWrap,
    resetRow,
  );

  // 3. Five checkboxes in 2 columns (Банк | Касса, Поступления | Расходы, Перемещения)
  const checkboxesBox = node("div", undefined, "mny-checkboxes");
  const checkboxInputs = {};
  const CHECKBOX_DEFS = [
    { key: "bank", label: "Банк" },
    { key: "cash", label: "Касса" },
    { key: "receipts", label: "Поступления" },
    { key: "expenses", label: "Расходы" },
    { key: "transfers", label: "Перемещения" },
  ];
  for (const def of CHECKBOX_DEFS) {
    const label = node("label", undefined, "mny-checkbox");
    const input = node("input");
    input.type = "checkbox";
    input.id = `money-flag-${def.key}`;
    input.dataset.moneyFlag = def.key;
    input.addEventListener("change", () => {
      state[def.key] = input.checked;
      syncFilterIndicators();
      void loadJournal({ reset: true });
    });
    label.append(input, node("span", def.label));
    checkboxInputs[def.key] = input;
    checkboxesBox.append(label);
  }

  // 4. Live daily statement ("Ведомость за ДД.ММ.ГГГГ")
  const statementBox = node("section", undefined, "mny-statement");
  statementBox.id = "money-statement";
  statementBox.setAttribute("aria-live", "polite");
  const statementTitle = node("h3", "Ведомость", "mny-statement__title");
  statementTitle.id = "money-statement-title";
  const statementAccount = node("div", "", "mny-statement__account");
  statementAccount.id = "money-statement-account";
  const statementRows = node("div", undefined, "mny-statement__rows");

  const makeStatementRow = (labelText, rowMod, valMod) => {
    const row = node("div", undefined, `mny-statement__row${rowMod ? ` ${rowMod}` : ""}`);
    const lbl = node("span", labelText, "mny-statement__label");
    const val = node("span", "0,00", `mny-statement__val${valMod ? ` ${valMod}` : ""}`);
    row.append(lbl, val);
    return { row, val };
  };
  const stOpening = makeStatementRow("Начало дня", "mny-statement__row--opening", "");
  const stIncome = makeStatementRow("Поступило", "", "mny-statement__val--income");
  const stExpense = makeStatementRow("Списано", "", "mny-statement__val--expense");
  const stClosing = makeStatementRow("Конец дня", "", "mny-statement__val--closing");
  statementRows.append(stOpening.row, stIncome.row, stExpense.row, stClosing.row);

  const statementEmpty = node("div", "Выберите документ в списке, чтобы увидеть ведомость по счёту или кассе за день.", "mny-statement__empty");
  statementBox.append(statementTitle, statementAccount, statementRows, statementEmpty);

  sidebarBody.append(periodWrap, filtersBox, checkboxesBox, statementBox);

  // 5. Bottom "свернуть" link matching 1C UNF
  const sidebarFooter = node("div", undefined, "mny-sidebar__footer");
  const collapseLink = node("button", "свернуть", "mny-collapse-link");
  collapseLink.type = "button";
  collapseLink.id = "money-sidebar-collapse";
  collapseLink.addEventListener("click", () => setSidebarCollapsed(true));
  sidebarFooter.append(collapseLink);

  sidebar.append(sidebarBody, sidebarFooter);

  workspace.append(mainPane, sidebar);
  shell.append(mobileHeader, toolbar, feedbackEl, workspace);
  section.append(shell);

  // --- Helpers ---
  function syncSortIndicator() {
    dateSortArrow.textContent = state.sortDir === "desc" ? "↓" : "↑";
    dateSortBtn.setAttribute(
      "aria-label",
      state.sortDir === "desc" ? "Сортировка по дате: сначала новые" : "Сортировка по дате: сначала старые",
    );
  }

  function applyPeriodPreset(mode) {
    state.periodMode = mode;
    if (mode === "all") {
      state.from = "";
      state.to = "";
    } else if (mode === "today") {
      const today = localDay(0);
      state.from = today;
      state.to = today;
    } else if (mode === "month") {
      const range = currentMonthRange();
      state.from = range.from;
      state.to = range.to;
    } else if (mode === "prevMonth") {
      const range = prevMonthRange();
      state.from = range.from;
      state.to = range.to;
    } else if (mode === "quarter") {
      const range = currentQuarterRange();
      state.from = range.from;
      state.to = range.to;
    }
    syncPeriodUi();
  }

  function syncPeriodUi() {
    let text = "Период: за все время";
    if (state.periodMode === "today") {
      text = `Период: сегодня (${formatShortDate(state.from)})`;
    } else if (state.from && state.to) {
      text = state.from === state.to
        ? `Период: ${formatShortDate(state.from)}`
        : `Период: ${formatShortDate(state.from)} — ${formatShortDate(state.to)}`;
    } else if (state.from) {
      text = `Период: с ${formatShortDate(state.from)}`;
    } else if (state.to) {
      text = `Период: по ${formatShortDate(state.to)}`;
    }
    periodLink.textContent = text;
    for (const [key, btn] of presetButtons.entries()) {
      btn.classList.toggle("is-active", state.periodMode === key);
    }
    syncFilterIndicators();
  }

  function parseAccountSelection() {
    if (!state.accountValue) return { accountId: "", accountKind: "" };
    const idx = state.accountValue.indexOf(":");
    if (idx <= 0) return { accountId: "", accountKind: "" };
    const kind = state.accountValue.slice(0, idx);
    const id = state.accountValue.slice(idx + 1);
    if ((kind !== "cash" && kind !== "bank") || !id) return { accountId: "", accountKind: "" };
    return { accountId: id, accountKind: kind };
  }

  function countActiveFilters() {
    let count = 0;
    if (state.from || state.to) count += 1;
    if (state.operationId) count += 1;
    if (state.counterparty) count += 1;
    if (state.accountValue) count += 1;
    if (state.authorId) count += 1;
    if (state.organizationId) count += 1;
    if (state.bank) count += 1;
    if (state.cash) count += 1;
    if (state.receipts) count += 1;
    if (state.expenses) count += 1;
    if (state.transfers) count += 1;
    return count;
  }

  function syncFilterIndicators() {
    const count = countActiveFilters();
    resetRow.hidden = count === 0;
    showSidebarBadge.textContent = String(count);
    showSidebarBadge.hidden = count === 0;
    renderActiveChips();
  }

  function renderActiveChips() {
    activeChipsEl.replaceChildren();
    if (!state.sidebarCollapsed) return;
    const chips = [];
    if (state.from || state.to) {
      chips.push({
        label: periodLink.textContent,
        onClear: () => {
          applyPeriodPreset("all");
          void loadJournal({ reset: true });
        },
      });
    }
    if (state.operationId) {
      const found = lookups.operations.find((o) => o.id === state.operationId);
      chips.push({
        label: found?.name || "Операция",
        onClear: () => {
          state.operationId = "";
          operationSelect.setValue("");
          syncFilterIndicators();
          void loadJournal({ reset: true });
        },
      });
    }
    if (state.counterparty) {
      chips.push({
        label: `Контрагент: ${state.counterparty}`,
        onClear: () => {
          state.counterparty = "";
          counterpartyInput.value = "";
          counterpartyClear.hidden = true;
          syncFilterIndicators();
          void loadJournal({ reset: true });
        },
      });
    }
    if (state.accountValue) {
      const { accountId, accountKind } = parseAccountSelection();
      const found = lookups.accounts.find((a) => a.id === accountId && a.kind === accountKind);
      chips.push({
        label: found?.name || "Счёт / касса",
        onClear: () => {
          state.accountValue = "";
          accountSelect.setValue("");
          syncFilterIndicators();
          void loadJournal({ reset: true });
        },
      });
    }
    for (const def of CHECKBOX_DEFS) {
      if (state[def.key]) {
        chips.push({
          label: def.label,
          onClear: () => {
            state[def.key] = false;
            checkboxInputs[def.key].checked = false;
            syncFilterIndicators();
            void loadJournal({ reset: true });
          },
        });
      }
    }
    for (const chip of chips.slice(0, 4)) {
      const el = node("span", undefined, "mny-chip");
      el.append(node("span", chip.label, "mny-chip__text"));
      const clearBtn = node("button", "×", "mny-chip__clear");
      clearBtn.type = "button";
      clearBtn.setAttribute("aria-label", `Сбросить фильтр: ${chip.label}`);
      clearBtn.addEventListener("click", chip.onClear);
      el.append(clearBtn);
      activeChipsEl.append(el);
    }
  }

  function setSidebarCollapsed(collapsed, { persist = true } = {}) {
    state.sidebarCollapsed = Boolean(collapsed);
    sidebar.classList.toggle("is-collapsed", state.sidebarCollapsed);
    showSidebarBtn.hidden = !state.sidebarCollapsed;
    showSidebarLabel.textContent = isMobileViewport() ? "Фильтры" : "Фильтры и ведомость";
    if (persist) saveSidebarCollapsedPref(state.sidebarCollapsed);
    renderActiveChips();
  }

  function resetAllFilters() {
    applyPeriodPreset("all");
    state.search = "";
    searchCtrl.setValue("");
    state.operationId = "";
    operationSelect.setValue("");
    state.counterparty = "";
    counterpartyInput.value = "";
    counterpartyClear.hidden = true;
    state.accountValue = "";
    accountSelect.setValue("");
    state.authorId = "";
    authorSelect.setValue("");
    state.organizationId = "";
    organizationSelect.setValue("");
    for (const def of CHECKBOX_DEFS) {
      state[def.key] = false;
      checkboxInputs[def.key].checked = false;
    }
    syncFilterIndicators();
    void loadJournal({ reset: true });
  }

  function setFeedback(message) {
    if (!message) {
      feedbackEl.hidden = true;
      feedbackText.textContent = "";
      return;
    }
    feedbackText.textContent = message;
    feedbackEl.hidden = false;
  }

  function applyLookupsToSelects() {
    operationSelect.setOptions(
      [
        { value: "", label: "Операция" },
        ...lookups.operations.map((o) => ({ value: o.id, label: o.name })),
      ],
      state.operationId,
    );

    const cashAccounts = lookups.accounts.filter((a) => a.kind === "cash");
    const bankAccounts = lookups.accounts.filter((a) => a.kind === "bank");
    const accountOptions = [{ value: "", label: "Счет / касса" }];
    if (cashAccounts.length) {
      accountOptions.push({ group: "Кассы" });
      for (const a of cashAccounts) {
        accountOptions.push({ value: `cash:${a.id}`, label: a.name });
      }
    }
    if (bankAccounts.length) {
      accountOptions.push({ group: "Банковские счета" });
      for (const a of bankAccounts) {
        accountOptions.push({ value: `bank:${a.id}`, label: a.name });
      }
    }
    accountSelect.setOptions(accountOptions, state.accountValue);

    authorSelect.setOptions(
      [
        { value: "", label: "Автор" },
        ...lookups.authors.map((a) => ({ value: a.id, label: a.name })),
      ],
      state.authorId,
    );

    organizationSelect.setOptions(
      [
        { value: "", label: "Организация" },
        ...lookups.organizations.map((o) => ({ value: o.id, label: o.name })),
      ],
      state.organizationId,
    );
  }

  async function ensureLookupsLoaded() {
    if (lookupsLoaded) return;
    if (lookupsLoading) return lookupsLoading;
    lookupsLoading = (async () => {
      try {
        const response = await fetch(LOOKUPS_ENDPOINT, { cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json();
        lookups = {
          accounts: Array.isArray(payload?.accounts) ? payload.accounts : [],
          operations: Array.isArray(payload?.operations) ? payload.operations : [],
          authors: Array.isArray(payload?.authors) ? payload.authors : [],
          organizations: Array.isArray(payload?.organizations) ? payload.organizations : [],
        };
        lookupsLoaded = true;
        applyLookupsToSelects();
      } catch {
        // Non-blocking: journal still works without lookup lists.
      } finally {
        lookupsLoading = null;
      }
    })();
    return lookupsLoading;
  }

  function statementKeyFor(date, accountId, accountKind) {
    return `${String(date || "").slice(0, 10)}|${accountId || ""}|${accountKind || ""}`;
  }

  function renderStatement() {
    statementBox.classList.toggle("is-loading", statementLoading);
    if (statementError) {
      statementTitle.textContent = "Ведомость";
      statementAccount.textContent = "";
      statementRows.hidden = true;
      statementEmpty.hidden = false;
      statementEmpty.textContent = statementError;
      return;
    }
    if (!activeStatement) {
      const selected = items.find((row) => row.id === selectedId);
      if (selected && statementLoading) {
        statementTitle.textContent = `Ведомость за ${formatShortDate(selected.date)}`;
        statementAccount.textContent = selected.accountName || "";
        statementRows.hidden = true;
        statementEmpty.hidden = false;
        statementEmpty.textContent = "Загрузка ведомости…";
        return;
      }
      statementTitle.textContent = "Ведомость";
      statementAccount.textContent = "";
      statementRows.hidden = true;
      statementEmpty.hidden = false;
      statementEmpty.textContent = items.length
        ? "У выбранного документа не указан счёт или касса."
        : "Выберите документ в списке, чтобы увидеть ведомость по счёту или кассе за день.";
      return;
    }
    statementTitle.textContent = `Ведомость за ${formatShortDate(activeStatement.date)}`;
    statementAccount.textContent = activeStatement.accountName || "";
    stOpening.val.textContent = formatMoneyAmount(activeStatement.openingBalance);
    stIncome.val.textContent = formatMoneyAmount(activeStatement.income);
    stExpense.val.textContent = formatMoneyAmount(activeStatement.expense);
    stClosing.val.textContent = formatMoneyAmount(activeStatement.closingBalance);
    statementRows.hidden = false;
    statementEmpty.hidden = true;
  }

  function scheduleStatementForItem(item, { immediate = false } = {}) {
    if (statementTimer) {
      window.clearTimeout(statementTimer);
      statementTimer = null;
    }
    if (statementController) {
      statementController.abort();
      statementController = null;
    }
    statementError = "";
    if (!item || !item.accountId || !item.date) {
      activeStatementKey = "";
      activeStatement = null;
      statementLoading = false;
      renderStatement();
      return;
    }
    const day = item.date.slice(0, 10);
    const key = statementKeyFor(day, item.accountId, item.accountKind);
    activeStatementKey = key;

    const cached = statementCache.get(key);
    if (cached) {
      activeStatement = cached;
      statementLoading = false;
      renderStatement();
      return;
    }

    statementLoading = true;
    renderStatement();

    const run = async () => {
      const ctrl = new AbortController();
      statementController = ctrl;
      try {
        const params = new URLSearchParams({
          date: day,
          accountId: item.accountId,
        });
        if (item.accountKind) params.set("accountKind", item.accountKind);
        const response = await fetch(`${STATEMENT_ENDPOINT}?${params.toString()}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!response.ok) {
          const err = await response.json().catch(() => null);
          throw new Error(err?.message || "Не удалось загрузить ведомость.");
        }
        const payload = await response.json();
        if (ctrl.signal.aborted || activeStatementKey !== key) return;
        const st = {
          date: payload.date || day,
          accountId: payload.accountId || item.accountId,
          accountName: payload.accountName || item.accountName || "",
          accountKind: payload.accountKind || item.accountKind || "cash",
          openingBalance: Number(payload.openingBalance) || 0,
          income: Number(payload.income) || 0,
          expense: Number(payload.expense) || 0,
          closingBalance: Number(payload.closingBalance) || 0,
        };
        statementCache.set(key, st);
        activeStatement = st;
        statementLoading = false;
        renderStatement();
      } catch (error) {
        if (ctrl.signal.aborted) return;
        statementLoading = false;
        statementError = error instanceof Error ? error.message : "Не удалось загрузить ведомость.";
        renderStatement();
      } finally {
        if (statementController === ctrl) statementController = null;
      }
    };

    if (immediate) {
      void run();
    } else {
      statementTimer = window.setTimeout(() => {
        statementTimer = null;
        void run();
      }, 140);
    }
  }

  function syncSelectionUi({ scrollActiveIntoView = false } = {}) {
    for (const tr of tbody.querySelectorAll("tr[data-doc-id]")) {
      const docId = tr.dataset.docId;
      const isSel = selectedIds.has(docId);
      tr.classList.toggle("is-selected", isSel);
      tr.setAttribute("aria-selected", String(isSel));
      if (scrollActiveIntoView && docId === selectedId) {
        tr.scrollIntoView({ block: "nearest" });
      }
    }
  }

  function selectRowById(id, { scrollIntoView = false, immediateStatement = false, keepMulti = false } = {}) {
    if (!id) return;
    const item = items.find((row) => row.id === id);
    if (!item) return;
    const changedActive = selectedId !== id;
    if (!keepMulti) {
      selectedIds.clear();
      selectedIds.add(id);
      anchorId = id;
    } else if (!selectedIds.has(id)) {
      selectedIds.add(id);
    }
    selectedId = id;
    syncSelectionUi({ scrollActiveIntoView: scrollIntoView });
    if (changedActive || !activeStatement) {
      scheduleStatementForItem(item, { immediate: immediateStatement });
    }
  }

  function moveSelection(dir, event = null) {
    if (!items.length) return;
    window.getSelection?.()?.removeAllRanges?.();
    let idx = items.findIndex((row) => row.id === selectedId);
    if (dir === "top") idx = 0;
    else if (dir === "end") idx = items.length - 1;
    else if (dir === "up") idx = idx <= 0 ? 0 : idx - 1;
    else if (dir === "down") idx = idx < 0 ? 0 : Math.min(items.length - 1, idx + 1);
    const target = items[idx];
    if (!target) return;

    if (event?.shiftKey) {
      window.getSelection?.()?.removeAllRanges?.();
      const orderedKeys = items.map((r) => r.id);
      const baseAnchor = anchorId && orderedKeys.includes(anchorId) ? anchorId : (selectedId || target.id);
      anchorId = baseAnchor;
      const a = orderedKeys.indexOf(baseAnchor);
      const b = orderedKeys.indexOf(target.id);
      selectedIds.clear();
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        for (let i = lo; i <= hi; i += 1) selectedIds.add(orderedKeys[i]);
      } else {
        selectedIds.add(target.id);
      }
      const changedActive = selectedId !== target.id;
      selectedId = target.id;
      syncSelectionUi({ scrollActiveIntoView: true });
      if (changedActive || !activeStatement) {
        scheduleStatementForItem(target);
      }
      return;
    }

    selectRowById(target.id, { scrollIntoView: true });
  }

  function renderJournalRows() {
    tbody.replaceChildren();
    const todayIso = localDay(0);

    if (!items.length) {
      syncTableEmptyState(scrollWrap, {
        visible: true,
        text: loadingJournal
          ? "Загрузка документов из 1С…"
          : (countActiveFilters() > 0 || state.search
              ? "По заданным условиям документы не найдены."
              : "Документов по банку и кассе пока нет."),
      });
      countEl.textContent = loadingJournal ? "Загрузка…" : "Документов: 0";
      loadMoreBtn.hidden = true;
      navCluster.setDisabled(true);
      return;
    }

    syncTableEmptyState(scrollWrap, { visible: false });

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const tr = node("tr");
      tr.dataset.docId = item.id;
      tr.dataset.docType = item.docType;
      tr.dataset.direction = item.direction;
      const isSelected = selectedIds.has(item.id);
      if (isSelected) {
        tr.classList.add("is-selected");
        tr.setAttribute("aria-selected", "true");
      } else {
        tr.setAttribute("aria-selected", "false");
      }
      if (item.deletionMark) tr.classList.add("is-deleted");
      else if (!item.posted) tr.classList.add("is-unposted");

      // Col 1: Date + status icon + Bank/Cash channel sublabel
      const tdDate = node("td");
      tdDate.dataset.col = "date";
      const dateBox = node("div", undefined, "mny-cell-date");
      const dateTop = node("div", undefined, "mny-cell-date__top");
      dateTop.title = formatFullDateTimeTitle(item.date, item.number);
      dateTop.append(
        postedStatusIcon(item.posted, item.deletionMark),
        node("span", formatLedgerDate(item.date, todayIso)),
      );
      const channelEl = node("div", item.channelLabel || "", channelClassName(item.channelLabel, item.direction));
      dateBox.append(dateTop, channelEl);
      tdDate.append(dateBox);

      // Col 2: Operation
      const tdOp = node("td", undefined, item.operationName ? "mny-cell-op" : "mny-cell-op mny-cell-op--empty");
      tdOp.dataset.col = "operation";
      if (item.operationName) {
        const opText = node("div", item.operationName, "mny-cell-clamp");
        opText.title = item.operationName;
        tdOp.append(opText);
      }

      // Col 3: Signed amount (green receipt / red expense / dark transfer)
      const tdAmount = node(
        "td",
        formatSignedJournalAmount(item),
        `mny-cell-amount mny-cell-amount--${item.direction}`,
      );
      tdAmount.dataset.col = "amount";

      // Col 4: Counterparty / Recipient
      const tdCp = node("td");
      tdCp.dataset.col = "counterparty";
      if (item.counterpartyName) {
        const cpText = node("div", item.counterpartyName, "mny-cell-clamp");
        cpText.title = item.counterpartyName;
        tdCp.append(cpText);
      }

      // Col 5: Account / Cash desk
      const tdAcc = node("td");
      tdAcc.dataset.col = "account";
      if (item.accountName) {
        const accText = node("div", item.accountName, "mny-cell-clamp");
        accText.title = item.accountName;
        tdAcc.append(accText);
      }

      // Unified 1C UI Kit row click selection (Click / Ctrl+Click / Shift+Click, preserves targeted text selection)
      tr.addEventListener("click", (event) => {
        const res = applyPcRowSelectionClick(event, {
          key: item.id,
          orderedKeys: items.map((row) => row.id),
          selectedSet: selectedIds,
          anchorKey: anchorId ?? selectedId,
        });
        if (res.textSelected) return;
        anchorId = res.anchorKey;
        const prevActive = selectedId;
        selectedId = selectedIds.has(item.id)
          ? item.id
          : (selectedIds.size > 0 ? [...selectedIds][selectedIds.size - 1] : null);
        syncSelectionUi();
        const activeItem = items.find((row) => row.id === selectedId) || null;
        if (activeItem && (selectedId !== prevActive || !activeStatement)) {
          scheduleStatementForItem(activeItem);
        }
      });

      tr.addEventListener("contextmenu", (event) => {
        if (!selectedIds.has(item.id)) {
          selectRowById(item.id);
        } else {
          selectedId = item.id;
          syncSelectionUi();
        }
        const menuItems = buildDocumentActionMenuItems(getSelectedItems());
        if (!menuItems.length) return;
        event.preventDefault();
        ctxMenu.open(event, menuItems);
      });

      tr.append(tdDate, tdOp, tdAmount, tdCp, tdAcc);
      frag.append(tr);
    }

    tbody.append(frag);
    countEl.textContent = hasMore
      ? `Показано документов: ${items.length}+`
      : `Документов: ${items.length}`;
    loadMoreBtn.hidden = !hasMore;
    loadMoreBtn.disabled = loadingMore;
    loadMoreBtn.textContent = loadingMore ? "Загрузка…" : "Показать ещё";
    navCluster.setDisabled(false);
  }

  function buildJournalQueryParams(offset) {
    const params = new URLSearchParams();
    params.set("sortDir", state.sortDir);
    params.set("offset", String(offset));
    params.set("limit", String(PAGE_LIMIT));
    if (state.from) params.set("from", state.from);
    if (state.to) params.set("to", state.to);
    if (state.search) params.set("search", state.search);
    if (state.operationId) params.set("operationId", state.operationId);
    if (state.counterparty) params.set("counterparty", state.counterparty);
    const { accountId, accountKind } = parseAccountSelection();
    if (accountId) params.set("accountId", accountId);
    if (accountKind) params.set("accountKind", accountKind);
    if (state.authorId) params.set("authorId", state.authorId);
    if (state.organizationId) params.set("organizationId", state.organizationId);
    if (state.bank) params.set("bank", "1");
    if (state.cash) params.set("cash", "1");
    if (state.receipts) params.set("receipts", "1");
    if (state.expenses) params.set("expenses", "1");
    if (state.transfers) params.set("transfers", "1");
    return params;
  }

  async function loadJournal({ reset = true, forceStatement = false } = {}) {
    if (reset && journalController) {
      journalController.abort();
      journalController = null;
    }
    if (!reset && (loadingJournal || loadingMore || !hasMore)) return;

    const offset = reset ? 0 : nextOffset;
    const ctrl = new AbortController();
    if (reset) {
      journalController = ctrl;
      loadingJournal = true;
      setFeedback("");
      if (!items.length) renderJournalRows();
      countEl.textContent = "Загрузка…";
    } else {
      loadingMore = true;
      loadMoreBtn.disabled = true;
      loadMoreBtn.textContent = "Загрузка…";
    }

    try {
      const params = buildJournalQueryParams(offset);
      const response = await fetch(`${JOURNAL_ENDPOINT}?${params.toString()}`, {
        cache: "no-store",
        signal: ctrl.signal,
      });
      if (!response.ok) {
        const err = await response.json().catch(() => null);
        throw new Error(err?.message || "Не удалось загрузить журнал «Банк и касса».");
      }
      const payload = await response.json();
      if (ctrl.signal.aborted) return;

      const incoming = Array.isArray(payload?.items) ? payload.items : [];
      if (reset) {
        items = incoming;
        nextOffset = incoming.length;
        lastLoadedAt = Date.now();
      } else {
        const existingIds = new Set(items.map((r) => r.id));
        for (const row of incoming) {
          if (!existingIds.has(row.id)) {
            items.push(row);
            existingIds.add(row.id);
          }
        }
        nextOffset = offset + incoming.length;
      }
      hasMore = Boolean(payload?.hasMore);

      // Seed daily statement cache from initialStatement (0 extra requests!)
      if (reset && payload?.initialStatement && payload.initialStatement.accountId) {
        const st = {
          date: payload.initialStatement.date,
          accountId: payload.initialStatement.accountId,
          accountName: payload.initialStatement.accountName || "",
          accountKind: payload.initialStatement.accountKind || "cash",
          openingBalance: Number(payload.initialStatement.openingBalance) || 0,
          income: Number(payload.initialStatement.income) || 0,
          expense: Number(payload.initialStatement.expense) || 0,
          closingBalance: Number(payload.initialStatement.closingBalance) || 0,
        };
        const stKey = statementKeyFor(st.date, st.accountId, st.accountKind);
        statementCache.set(stKey, st);
      }

      if (reset) {
        const keepSelected = selectedId && items.some((row) => row.id === selectedId);
        selectedId = keepSelected ? selectedId : (items[0]?.id || null);
        selectedIds.clear();
        if (selectedId) selectedIds.add(selectedId);
        anchorId = selectedId;
      }

      loadingJournal = false;
      loadingMore = false;
      renderJournalRows();

      if (reset) {
        const selected = items.find((row) => row.id === selectedId) || null;
        if (selected) {
          const day = selected.date.slice(0, 10);
          const key = statementKeyFor(day, selected.accountId, selected.accountKind);
          if (!forceStatement && statementCache.has(key)) {
            activeStatementKey = key;
            activeStatement = statementCache.get(key);
            statementLoading = false;
            statementError = "";
            renderStatement();
          } else {
            scheduleStatementForItem(selected, { immediate: true });
          }
        } else {
          activeStatementKey = "";
          activeStatement = null;
          statementLoading = false;
          statementError = "";
          renderStatement();
        }
      }
    } catch (error) {
      if (ctrl.signal.aborted) return;
      loadingJournal = false;
      loadingMore = false;
      setFeedback(error instanceof Error ? error.message : "Не удалось загрузить данные «Банк и касса».");
      renderJournalRows();
    } finally {
      if (journalController === ctrl) journalController = null;
    }
  }

  async function runDocumentActions(rawTargets, command) {
    const access = getMoneyActionAccess();
    if (command === "unpost" && !access.canUnpost) return;
    if (command === "toggleDeletionMark" && !access.canDeletionMark) return;
    if (actionBusy) return;

    const list = (Array.isArray(rawTargets) ? rawTargets : [rawTargets]).filter(Boolean);
    const targets = command === "unpost"
      ? list.filter((item) => item.posted && !item.deletionMark)
      : list;
    if (!targets.length) return;

    const isUnpost = command === "unpost";
    const allDeleted = targets.every((item) => item.deletionMark);
    const willMarkDeleted = command === "toggleDeletionMark" && !allDeleted;

    let details;
    if (targets.length === 1) {
      const item = targets[0];
      const docLabel = `${moneyDocTypeLabel(item.docType)}${item.number ? ` № ${item.number}` : ""} от ${formatShortDate(item.date)}`;
      const sumLabel = `${formatSignedJournalAmount(item)} ₽`;
      details = [
        docLabel,
        item.counterpartyName ? `Контрагент / получатель: ${item.counterpartyName}` : "",
        `Сумма: ${sumLabel}`,
      ].filter(Boolean).join("\n");
    } else {
      details = `Выбрано документов: ${targets.length}`;
    }

    const confirmed = await dgConfirmDialog({
      title: isUnpost
        ? (targets.length > 1 ? `Отменить проведение (${targets.length})?` : "Отменить проведение документа?")
        : willMarkDeleted
          ? (targets.length > 1 ? `Пометить на удаление (${targets.length})?` : "Пометить документ на удаление?")
          : (targets.length > 1 ? `Снять пометку на удаление (${targets.length})?` : "Снять пометку на удаление?"),
      text: isUnpost
        ? `${details}\n\nДвижения по кассе/счёту будут отменены.`
        : willMarkDeleted
          ? `${details}\n\nЕсли документы проведены, их проведение в 1С также будет отменено.`
          : `${details}\n\nПометка на удаление будет снята (документы останутся непроведёнными).`,
      confirmLabel: isUnpost
        ? "Отменить проведение"
        : willMarkDeleted
          ? "Пометить на удаление"
          : "Снять пометку",
      danger: isUnpost || willMarkDeleted,
    });
    if (!confirmed) return;

    actionBusy = true;
    setFeedback("");
    const overlay = showDocPostingOverlay(shell, {
      title: isUnpost
        ? "Отмена проведения"
        : willMarkDeleted
          ? "Пометка на удаление"
          : "Снятие пометки удаления",
      subtitle: targets.length > 1 ? `Обработка 1 из ${targets.length}…` : "Синхронизация с 1С…",
    });

    const errors = [];
    let earliestDocDay = "";
    let lastUpdatedStatementForActive = null;

    try {
      for (let i = 0; i < targets.length; i += 1) {
        const item = targets[i];
        if (targets.length > 1) {
          overlay.update({ subtitle: `Обработка ${i + 1} из ${targets.length}…` });
        }
        try {
          const response = await fetch(ACTION_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              docId: item.id,
              docType: item.docType,
              command,
            }),
          });
          if (!response.ok) {
            const err = await response.json().catch(() => null);
            throw new Error(err?.message || "Не удалось выполнить действие с документом.");
          }
          const payload = await response.json();
          item.posted = Boolean(payload?.posted);
          item.deletionMark = Boolean(payload?.deletionMark);

          const docDay = String(item.date || "").slice(0, 10);
          if (docDay && (!earliestDocDay || docDay < earliestDocDay)) {
            earliestDocDay = docDay;
          }

          if (payload?.updatedStatement && payload.updatedStatement.accountId) {
            const st = {
              date: payload.updatedStatement.date,
              accountId: payload.updatedStatement.accountId,
              accountName: payload.updatedStatement.accountName || item.accountName || "",
              accountKind: payload.updatedStatement.accountKind || item.accountKind || "cash",
              openingBalance: Number(payload.updatedStatement.openingBalance) || 0,
              income: Number(payload.updatedStatement.income) || 0,
              expense: Number(payload.updatedStatement.expense) || 0,
              closingBalance: Number(payload.updatedStatement.closingBalance) || 0,
            };
            if (selectedId === item.id) {
              lastUpdatedStatementForActive = st;
            }
          }
        } catch (err) {
          const label = item.number ? `№ ${item.number}` : formatShortDate(item.date);
          errors.push(`${label}: ${err instanceof Error ? err.message : "Ошибка 1С"}`);
        }
      }

      if (earliestDocDay) {
        for (const cacheKey of [...statementCache.keys()]) {
          const [cachedDay] = cacheKey.split("|");
          if (!cachedDay || cachedDay >= earliestDocDay) {
            statementCache.delete(cacheKey);
          }
        }
      }

      const activeItem = items.find((row) => row.id === selectedId) || null;
      if (lastUpdatedStatementForActive) {
        const stKey = statementKeyFor(
          lastUpdatedStatementForActive.date,
          lastUpdatedStatementForActive.accountId,
          lastUpdatedStatementForActive.accountKind,
        );
        statementCache.set(stKey, lastUpdatedStatementForActive);
        activeStatementKey = stKey;
        activeStatement = lastUpdatedStatementForActive;
        statementLoading = false;
        statementError = "";
        renderStatement();
      } else if (activeItem) {
        scheduleStatementForItem(activeItem, { immediate: true });
      }

      renderJournalRows();
      if (errors.length) {
        setFeedback(errors.join("; "));
      }
    } finally {
      overlay.close();
      actionBusy = false;
    }
  }

  // Keyboard navigation: arrows / Shift+arrows / Home / End / Ctrl+A / Del / Escape / Ctrl+F
  attachPcListKeyboardNav({
    isActive: () => active && !section.hidden,
    moveSelection: (dir, event) => moveSelection(dir, event),
    openSelected: () => false,
    openOnF2: false,
    onDelete: () => {
      const access = getMoneyActionAccess();
      if (!access.canDeletionMark) return false;
      const targets = getSelectedItems();
      if (!targets.length) return false;
      void runDocumentActions(targets, "toggleDeletionMark");
      return true;
    },
    onSelectAll: () => {
      if (!items.length) return false;
      selectedIds.clear();
      for (const row of items) selectedIds.add(row.id);
      anchorId = items[0].id;
      selectedId = items[items.length - 1].id;
      syncSelectionUi();
      return true;
    },
  });

  document.addEventListener("keydown", (event) => {
    if (!active || section.hidden) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === "f" || event.key === "F" || event.code === "KeyF")) {
      event.preventDefault();
      searchCtrl.input.focus();
      searchCtrl.input.select();
      return;
    }
    if (event.key === "Escape" && selectedIds.size > 1 && !document.querySelector("dialog[open], .dg-ctx-menu:not([hidden])")) {
      const keep = selectedId && selectedIds.has(selectedId) ? selectedId : [...selectedIds][0];
      if (keep) {
        selectedIds.clear();
        selectedIds.add(keep);
        anchorId = keep;
        selectedId = keep;
        syncSelectionUi();
      }
    }
  });

  syncSortIndicator();
  syncPeriodUi();
  setSidebarCollapsed(state.sidebarCollapsed, { persist: false });
  renderStatement();

  return {
    setActive(name, options = {}) {
      const isNowActive = name === "money";
      active = isNowActive;
      if (!isNowActive) {
        closePeriodPopover();
        return;
      }
      if (!initialized) {
        initialized = true;
        void ensureLookupsLoaded();
        void loadJournal({ reset: true });
        return;
      }
      if (!lookupsLoaded) {
        void ensureLookupsLoaded();
      }
      const stale = Date.now() - lastLoadedAt > 60_000;
      if (stale && !options?.skipSectionRefresh) {
        void loadJournal({ reset: true });
      }
    },
    refresh() {
      statementCache.clear();
      return loadJournal({ reset: true, forceStatement: true });
    },
  };
}
