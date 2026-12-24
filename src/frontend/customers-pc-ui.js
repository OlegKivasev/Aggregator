// ============================================================================
// Desktop PC 1C UI Kit List Form for "Покупатели".
// Built strictly on unified onec-ui-kit.js + documents.css (.dg-*).
// Mobile & tablet keep the compact layout in customers-ui.js untouched.
// ============================================================================

import {
  node,
  ICONS,
  createContextMenu,
  createListNavCluster,
  createDataGridTable,
  openColumnOrderDialog,
  compareGridValues,
  createMoreMenuButton,
  createTableActionButton,
  createToolbarSearch,
  createCollapsibleFilterRail,
  createUiKitSelect,
} from "./onec-ui-kit.js?v=dg-kit-27";

const COL_PREFS_PREFIX = "autoservice.customersCols.v1";

const DEFAULT_COLS = [
  { key: "name", label: "Наименование", minWidth: 260, sortable: true, locked: true },
  { key: "vin", label: "VIN", width: 210, sortable: true },
  { key: "plate", label: "Госномер", width: 125, sortable: true },
  { key: "phone", label: "Телефон", width: 145, sortable: true },
  { key: "type", label: "Тип", width: 100, sortable: true },
  { key: "contact", label: "Контакт", width: 170, sortable: true },
  { key: "inn", label: "ИНН", width: 120, sortable: true },
  { key: "contracts", label: "Договоры", width: 95, align: "right", sortable: true },
  { key: "year", label: "Год авто", width: 90, align: "right", sortable: true },
];

const DEFAULT_HIDDEN_COLS = ["plate", "phone", "type", "contact", "inn", "contracts", "year"];
const SERVER_SORT_KEYS = new Set(["name", "vin", "plate", "type", "inn", "year"]);

function userStorageSuffix() {
  return window.aggregatorAuthState?.user?.id || "default";
}

function loadColPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(`${COL_PREFS_PREFIX}.${userStorageSuffix()}`) || "null");
    if (raw && Array.isArray(raw.order)) {
      const valid = new Set(DEFAULT_COLS.map((c) => c.key));
      const order = raw.order.filter((k) => valid.has(k));
      for (const c of DEFAULT_COLS) {
        if (!order.includes(c.key)) order.push(c.key);
      }
      const hidden = Array.isArray(raw.hidden)
        ? raw.hidden.filter((k) => valid.has(k) && !DEFAULT_COLS.find((c) => c.key === k)?.locked)
        : [...DEFAULT_HIDDEN_COLS];
      return { order, hidden };
    }
  } catch { /* ignore */ }
  return { order: DEFAULT_COLS.map((c) => c.key), hidden: [...DEFAULT_HIDDEN_COLS] };
}

function saveColPrefs(prefs) {
  try {
    localStorage.setItem(`${COL_PREFS_PREFIX}.${userStorageSuffix()}`, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

function resolveItemVin(item) {
  if (item?.vin) return item.vin;
  if (Array.isArray(item?.matchedContracts)) {
    const matched = item.matchedContracts.find((c) => c?.vin);
    if (matched?.vin) return matched.vin;
  }
  return "";
}

function resolveItemPlate(item) {
  if (item?.plate) return item.plate;
  if (Array.isArray(item?.matchedContracts)) {
    const matched = item.matchedContracts.find((c) => c?.plate);
    if (matched?.plate) return matched.plate;
  }
  return "";
}

export function createCustomersPcList({
  mountEl,
  getItems,
  getTotalCount,
  getListOffset,
  getHasMore,
  getLoading,
  getFeedback,
  getClientType,
  setClientType,
  getIncludeInactive,
  setIncludeInactive,
  getSearchValue,
  setSearchValue,
  onRefresh,
  onServerSort,
  onJumpTop,
  onJumpTail,
  onLoadPrev,
  onLoadMore,
  onOpenCustomer,
  onOpenHistory,
  onCreateCustomer,
  onDeleteCustomer,
}) {
  if (!mountEl) return null;

  const shell = node("div", undefined, "dg-shell dg-customers-journal");

  // --- 1. Top Command Toolbar (.dg-toolbar) ---
  const toolbar = node("header", undefined, "dg-toolbar");
  const tbLeft = node("div", undefined, "dg-toolbar__left");
  const tbRight = node("div", undefined, "dg-toolbar__right");

  const typeGroup = node("div", undefined, "dg-btn-group dg-repairs-mode-group");
  typeGroup.setAttribute("role", "group");
  typeGroup.setAttribute("aria-label", "Тип покупателей");
  const typeBtns = [
    { value: "all", label: "Все" },
    { value: "individual", label: "Физ. лица" },
    { value: "legal", label: "Юр. лица" },
  ].map(({ value, label }) => {
    const btn = node("button", label, "dg-btn dg-btn--outline dg-repairs-mode-btn");
    btn.type = "button";
    btn.dataset.pcCustomerType = value;
    btn.setAttribute("aria-pressed", String((getClientType?.() || "all") === value));
    btn.addEventListener("click", () => {
      setClientType?.(value);
      syncTypeButtons();
      syncRailControls();
    });
    return btn;
  });
  typeGroup.append(...typeBtns);

  const createBtn = createTableActionButton({
    label: "Создать",
    icon: ICONS.plus,
    variant: "primary",
    title: "Создать нового покупателя в 1С",
    onClick: () => onCreateCustomer?.(),
  });

  tbLeft.append(createBtn, typeGroup);

  const searchCtrl = createToolbarSearch({
    id: "dg-customers-search",
    placeholder: "Поиск по названию, VIN, госномеру, телефону, ИНН…",
    ariaLabel: "Поиск покупателей",
    onInput: (val) => setSearchValue?.(val),
    onClear: () => setSearchValue?.(""),
  });

  const moreBtn = createMoreMenuButton({
    id: "dg-customers-more",
    onRefresh: () => onRefresh?.(),
    items: [
      {
        label: "Изменить форму",
        icon: ICONS.columns,
        onClick: () => openColumnsSettings(),
      },
    ],
  });

  tbRight.append(searchCtrl.el, moreBtn);
  toolbar.append(tbLeft, tbRight);

  // --- 2. Feedback / Status Banner ---
  const banner = node("div", "", "dg-banner");
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.hidden = true;

  // --- 3. Workspace (.dg-workspace = .dg-table-pane + right collapsible filter rail) ---
  const body = node("div", undefined, "dg-workspace");
  const main = node("div", undefined, "dg-table-pane");
  const scrollWrap = node("div", undefined, "dg-table-wrap dg-customers-scroll");
  scrollWrap.tabIndex = -1;
  const topSentinel = node("div", undefined, "dg-sentinel dg-sentinel--top");
  topSentinel.hidden = true;
  const tableHost = node("div", undefined, "dg-customers-table-host");
  const sentinel = node("div", undefined, "dg-sentinel");
  sentinel.hidden = true;
  scrollWrap.append(topSentinel, tableHost, sentinel);

  // --- 4. Footer (.dg-footer) ---
  const footer = node("footer", undefined, "dg-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const footerRight = node("div", undefined, "dg-footer__right");
  const navCluster = createListNavCluster({
    onTop: () => moveSelection("top"),
    onUp: () => moveSelection("up"),
    onDown: () => moveSelection("down"),
    onEnd: () => moveSelection("end"),
  });
  const countMeta = node("span", "", "dg-footer__meta");
  const selMeta = node("span", "", "dg-footer__sel");
  footerLeft.append(countMeta, selMeta);
  footerRight.append(navCluster.el);
  footer.append(footerLeft, footerRight);

  main.append(scrollWrap, footer);

  // --- 5. Collapsible & Draggable Filter Rail (UI Kit) ---
  const railCtrl = createCollapsibleFilterRail({
    storageKey: "autoservice.customersRail.v1",
    defaultWidth: 240,
    minWidth: 190,
    maxWidth: 360,
    defaultOpen: false,
    ariaLabel: "Фильтры покупателей",
    toggleTitle: "Открыть панель фильтров (ПКМ или клик)",
  });

  const filtersBox = node("div", undefined, "dg-rail-section");
  const makeRailField = (labelText, control) => {
    const f = node("div", undefined, "dg-rail-field");
    const lbl = node("label", labelText, "dg-rail-label");
    if (control.id) lbl.htmlFor = control.id;
    f.append(lbl, control);
    return f;
  };

  const selType = createUiKitSelect({
    ariaLabel: "Тип покупателя",
    options: [
      { value: "all", label: "Все покупатели" },
      { value: "individual", label: "Физ. лица" },
      { value: "legal", label: "Юр. лица" },
    ],
    value: getClientType?.() || "all",
    onChange: (val) => {
      setClientType?.(val);
      syncTypeButtons();
      syncRailControls();
    },
  });
  selType.trigger.id = "dg-customers-filter-type";

  const inactiveLabel = node("label", undefined, "dg-rail-check");
  const inactiveChk = document.createElement("input");
  inactiveChk.type = "checkbox";
  inactiveChk.id = "dg-customers-filter-inactive";
  inactiveChk.checked = Boolean(getIncludeInactive?.());
  inactiveChk.addEventListener("change", () => {
    setIncludeInactive?.(inactiveChk.checked);
    syncRailControls();
  });
  inactiveLabel.append(inactiveChk, node("span", "Показывать недействительных"));

  const resetFiltersBtn = node("button", "Сбросить фильтры", "dg-btn dg-btn--outline dg-rail-reset");
  resetFiltersBtn.type = "button";
  resetFiltersBtn.addEventListener("click", () => {
    if ((getClientType?.() || "all") !== "all") setClientType?.("all");
    if (getIncludeInactive?.()) setIncludeInactive?.(false);
    syncTypeButtons();
    syncRailControls();
  });

  filtersBox.append(
    makeRailField("Тип покупателя", selType.el),
    inactiveLabel,
    resetFiltersBtn,
  );
  railCtrl.rail.append(filtersBox);

  body.append(main, railCtrl.el);
  shell.append(toolbar, banner, body);
  mountEl.replaceChildren(shell);

  // --- 6. State & Table ---
  const ctxCtrl = createContextMenu();
  document.body.append(ctxCtrl.el);
  let selectedId = "";
  let sortKey = "";
  let sortDir = "asc";
  let colPrefs = loadColPrefs();
  let currentGrid = null;
  let renderedRows = [];
  let rowElMap = new Map();

  const syncTypeButtons = () => {
    const cur = getClientType?.() || "all";
    for (const btn of typeBtns) {
      btn.setAttribute("aria-pressed", String(btn.dataset.pcCustomerType === cur));
    }
  };

  const syncRailControls = () => {
    const curType = getClientType?.() || "all";
    const curInactive = Boolean(getIncludeInactive?.());
    selType.setValue(curType);
    inactiveChk.checked = curInactive;
    let activeCount = 0;
    if (curType !== "all") activeCount += 1;
    if (curInactive) activeCount += 1;
    railCtrl.setActiveCount(activeCount);
  };

  const getVisibleColumns = () => {
    const hiddenSet = new Set(colPrefs.hidden || []);
    const byKey = new Map(DEFAULT_COLS.map((c) => [c.key, c]));
    return colPrefs.order
      .map((k) => byKey.get(k))
      .filter((c) => c && (c.locked || !hiddenSet.has(c.key)));
  };

  const sortValueFor = (item, key) => {
    switch (key) {
      case "name": return item.name || "";
      case "vin": return resolveItemVin(item);
      case "plate": return resolveItemPlate(item);
      case "phone": return item.phone || "";
      case "type": return item.isLegalEntity ? "Юр. лицо" : "Физ. лицо";
      case "contact": return item.contactName || "";
      case "inn": return item.inn || "";
      case "contracts": return Number(item.contractsCount) || 0;
      case "year": return Number(item.vehicleYear) || 0;
      default: return "";
    }
  };

  const getSortedItems = () => {
    const items = Array.isArray(getItems?.()) ? getItems() : [];
    if (!sortKey || SERVER_SORT_KEYS.has(sortKey)) return items;
    return [...items].sort((a, b) => compareGridValues(sortValueFor(a, sortKey), sortValueFor(b, sortKey), sortDir));
  };

  const syncSelectionVisuals = () => {
    let selectedItem = null;
    for (const [id, tr] of rowElMap.entries()) {
      const isSel = id === selectedId;
      tr.classList.toggle("is-selected", isSel);
      tr.setAttribute("aria-selected", String(isSel));
    }
    if (selectedId) {
      selectedItem = renderedRows.find((it) => it.id === selectedId) || null;
    }
    selMeta.textContent = selectedItem ? `Выбран: ${selectedItem.name}` : "";
    selMeta.hidden = !selectedItem;
    navCluster.setDisabled(renderedRows.length === 0);
  };

  const moveSelection = (dir) => {
    if (dir === "top" && (Number(getListOffset?.()) || 0) > 0) {
      onJumpTop?.();
      return true;
    }
    if (dir === "end" && getHasMore?.()) {
      onJumpTail?.();
      return true;
    }
    if (!renderedRows.length) return false;
    const curIdx = renderedRows.findIndex((it) => it.id === selectedId);
    let nextIdx = 0;
    if (dir === "top") nextIdx = 0;
    else if (dir === "end") nextIdx = renderedRows.length - 1;
    else if (dir === "up") nextIdx = curIdx <= 0 ? 0 : curIdx - 1;
    else if (dir === "down") nextIdx = curIdx < 0 ? 0 : Math.min(renderedRows.length - 1, curIdx + 1);
    const target = renderedRows[nextIdx];
    if (!target) return false;
    selectedId = target.id;
    syncSelectionVisuals();
    rowElMap.get(selectedId)?.scrollIntoView({ block: "nearest" });
    return true;
  };

  const openColumnsSettings = () => {
    const byKey = new Map(DEFAULT_COLS.map((c) => [c.key, c]));
    const items = colPrefs.order
      .map((k) => byKey.get(k))
      .filter(Boolean)
      .map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) }));
    const defaultItems = DEFAULT_COLS.map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) }));
    openColumnOrderDialog({
      title: "Изменить форму",
      items,
      defaultItems,
      hiddenIds: colPrefs.hidden,
      defaultHiddenIds: DEFAULT_HIDDEN_COLS,
      onApply: ({ order, hidden }) => {
        colPrefs = { order, hidden };
        saveColPrefs(colPrefs);
        rebuildTable();
      },
    });
  };

  const buildCell = (item, key) => {
    const td = document.createElement("td");
    td.dataset.dgCol = key;
    switch (key) {
      case "name": {
        const wrap = node("span", undefined, "dg-customers-name-cell");
        wrap.append(node("span", item.name || "—", "dg-customers-name-cell__title"));
        if (item.inactive) {
          wrap.append(node("span", "Недействителен", "dg-badge dg-badge--muted"));
        }
        td.append(wrap);
        if (item.name) td.title = item.name;
        break;
      }
      case "vin": {
        const vin = resolveItemVin(item);
        td.textContent = vin || "—";
        td.classList.add("dg-num");
        if (!vin) td.classList.add("dg-muted");
        if (vin) td.title = vin;
        break;
      }
      case "plate": {
        const plate = resolveItemPlate(item);
        td.textContent = plate || "—";
        if (!plate) td.classList.add("dg-muted");
        break;
      }
      case "phone": {
        td.textContent = item.phone || "—";
        td.classList.add("dg-num");
        if (!item.phone) td.classList.add("dg-muted");
        break;
      }
      case "type": {
        td.textContent = item.isLegalEntity ? "Юр. лицо" : "Физ. лицо";
        break;
      }
      case "contact": {
        td.textContent = item.contactName || "—";
        if (!item.contactName) td.classList.add("dg-muted");
        break;
      }
      case "inn": {
        td.textContent = item.inn || "—";
        td.classList.add("dg-num");
        if (!item.inn) td.classList.add("dg-muted");
        break;
      }
      case "contracts": {
        td.classList.add("dg-align-right", "dg-num");
        td.textContent = item.contractsCount > 0 ? String(item.contractsCount) : "—";
        if (!(item.contractsCount > 0)) td.classList.add("dg-muted");
        break;
      }
      case "year": {
        td.classList.add("dg-align-right", "dg-num");
        td.textContent = item.vehicleYear ? String(item.vehicleYear) : "—";
        if (!item.vehicleYear) td.classList.add("dg-muted");
        break;
      }
      default:
        td.textContent = "";
    }
    return td;
  };

  const openContextFor = (event, item) => {
    const items = [
      {
        label: "Открыть карточку",
        icon: ICONS.openDoc,
        run: () => onOpenCustomer?.(item),
      },
      {
        label: "Товары и работы",
        icon: ICONS.tree,
        run: () => onOpenHistory?.(item),
      },
      { divider: true },
      {
        label: "Пометить на удаление",
        icon: ICONS.trash,
        kbd: "Del",
        danger: true,
        run: () => onDeleteCustomer?.(item),
      },
    ];
    ctxCtrl.open(event, items);
  };

  const rebuildTable = () => {
    const cols = getVisibleColumns();
    currentGrid = createDataGridTable("customers_pc_list", cols, "dg-table--ledger dg-customers-table", {
      sortKey,
      sortDirection: sortDir,
      onSort: (nextKey, nextDir) => {
        sortKey = nextKey;
        sortDir = nextDir;
        currentGrid.setSort(sortKey, sortDir);
        if (SERVER_SORT_KEYS.has(sortKey)) {
          onServerSort?.(sortKey, sortDir);
        } else {
          renderRows();
        }
      },
    });
    const tbody = currentGrid.tbody;
    tbody.addEventListener("click", (event) => {
      const tr = event.target.closest("tr[data-customer-id]");
      if (!tr) return;
      selectedId = tr.dataset.customerId || "";
      syncSelectionVisuals();
      scrollWrap.focus({ preventScroll: true });
    });
    tbody.addEventListener("dblclick", (event) => {
      const tr = event.target.closest("tr[data-customer-id]");
      if (!tr) return;
      const item = renderedRows.find((it) => it.id === tr.dataset.customerId);
      if (item) onOpenCustomer?.(item);
    });
    tbody.addEventListener("contextmenu", (event) => {
      const tr = event.target.closest("tr[data-customer-id]");
      if (!tr) return;
      event.preventDefault();
      const id = tr.dataset.customerId || "";
      selectedId = id;
      syncSelectionVisuals();
      const item = renderedRows.find((it) => it.id === id);
      if (item) openContextFor(event, item);
    });
    tableHost.replaceChildren(currentGrid.tableEl);
    renderRows();
  };

  const renderRows = ({ selectEdge = "", preserveScroll = false } = {}) => {
    if (!currentGrid) return;
    const anchorId = preserveScroll ? (renderedRows[0]?.id || "") : "";
    const anchorElBefore = anchorId ? rowElMap.get(anchorId) : null;
    const anchorOffsetBefore = anchorElBefore ? anchorElBefore.offsetTop - scrollWrap.scrollTop : 0;
    const cols = getVisibleColumns();
    renderedRows = getSortedItems();
    const frag = document.createDocumentFragment();
    rowElMap = new Map();

    for (const item of renderedRows) {
      const tr = document.createElement("tr");
      tr.className = "dg-row";
      tr.dataset.customerId = item.id;
      if (item.inactive) tr.classList.add("dg-row--inactive");
      for (const col of cols) {
        tr.append(buildCell(item, col.key));
      }
      rowElMap.set(item.id, tr);
      frag.append(tr);
    }

    currentGrid.tbody.replaceChildren(frag);
    if (selectEdge === "top" && renderedRows.length > 0) {
      selectedId = renderedRows[0].id;
    } else if (selectEdge === "end" && renderedRows.length > 0) {
      selectedId = renderedRows[renderedRows.length - 1].id;
    } else {
      if (selectedId && !rowElMap.has(selectedId)) {
        selectedId = "";
      }
      if (!selectedId && renderedRows.length > 0) {
        selectedId = renderedRows[0].id;
      }
    }
    syncSelectionVisuals();
    updateFooterAndBanner();
    if (preserveScroll && anchorId) {
      const anchorElAfter = rowElMap.get(anchorId);
      if (anchorElAfter) {
        scrollWrap.scrollTop = Math.max(0, anchorElAfter.offsetTop - anchorOffsetBefore);
      }
    } else if (selectEdge === "top") {
      scrollWrap.scrollTop = 0;
    } else if (selectEdge === "end" && selectedId) {
      rowElMap.get(selectedId)?.scrollIntoView({ block: "end" });
    }
  };

  const updateFooterAndBanner = () => {
    const items = Array.isArray(getItems?.()) ? getItems() : [];
    const total = getTotalCount?.();
    const loading = Boolean(getLoading?.());
    const hasMore = Boolean(getHasMore?.());
    const fb = getFeedback?.();

    if (fb?.message) {
      banner.textContent = fb.message;
      banner.dataset.tone = fb.tone || "info";
      banner.hidden = false;
    } else if (loading && !items.length) {
      banner.textContent = "Загрузка списка покупателей из 1С…";
      banner.dataset.tone = "info";
      banner.hidden = false;
    } else {
      banner.hidden = true;
      banner.textContent = "";
    }

    const offset = Number(getListOffset?.()) || 0;
    if (typeof total === "number") {
      if (offset > 0) {
        countMeta.textContent = `Показаны ${offset + 1}–${offset + items.length} из ${total}`;
      } else {
        countMeta.textContent = items.length < total
          ? `Показано ${items.length} из ${total}`
          : `Всего: ${total}`;
      }
    } else {
      countMeta.textContent = items.length ? `Показано: ${items.length}` : "";
    }

    topSentinel.hidden = !(offset > 0 && items.length > 0);
    sentinel.hidden = !hasMore || !items.length;
  };

  let scrollCheckRaf = 0;
  scrollWrap.addEventListener("scroll", () => {
    if (scrollCheckRaf) return;
    scrollCheckRaf = requestAnimationFrame(() => {
      scrollCheckRaf = 0;
      const offset = Number(getListOffset?.()) || 0;
      if (offset > 0 && scrollWrap.scrollTop <= 240) {
        onLoadPrev?.();
      }
      if (getHasMore?.() && scrollWrap.scrollTop + scrollWrap.clientHeight >= scrollWrap.scrollHeight - 240) {
        onLoadMore?.();
      }
    });
  }, { passive: true });

  let sentinelObserver = null;
  if (typeof IntersectionObserver === "function") {
    sentinelObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (entry.target === topSentinel) onLoadPrev?.();
        else if (entry.target === sentinel) onLoadMore?.();
      }
    }, { root: scrollWrap, rootMargin: "240px 0px" });
    sentinelObserver.observe(topSentinel);
    sentinelObserver.observe(sentinel);
  }

  rebuildTable();
  syncTypeButtons();
  syncRailControls();

  return {
    render(opts = {}) {
      syncTypeButtons();
      syncRailControls();
      renderRows(opts);
    },
    updateStatus() {
      updateFooterAndBanner();
    },
    syncSearch(val) {
      searchCtrl.setValue(val || "");
    },
    syncFilters() {
      syncTypeButtons();
      syncRailControls();
    },
    moveSelection,
    getSelectedId: () => selectedId,
    setSelectedId: (id) => {
      selectedId = id || "";
      syncSelectionVisuals();
      if (selectedId) rowElMap.get(selectedId)?.scrollIntoView({ block: "nearest" });
    },
    destroy() {
      sentinelObserver?.disconnect();
      ctxCtrl.close();
      ctxCtrl.el.remove();
    },
  };
}
