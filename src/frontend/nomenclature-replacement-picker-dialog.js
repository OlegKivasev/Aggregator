// ============================================================================
// Unified Replacement Picker Dialog ("Подбор взаимозаменяемых товаров")
// Built strictly on 1C UI Kit (onec-ui-kit.js + documents.css) following
// 1C:Enterprise "Подбор номенклатуры" layout:
//  - Top selected-items grid ("Корзина подбора") + primary CTA bar ("Перенести", "Очистить", "свернуть")
//  - UI Kit filter toolbar (segmented mode, date range, createUiKitSelect, createToolbarSearch)
//  - Main createDataGridTable list with checkbox & double-click selection
// ============================================================================

import {
  node,
  qtyFmt,
  svgIcon,
  BOX_ICON_PATHS,
  createDataGridTable,
  createUiKitSelect,
  createToolbarSearch,
  createFormCloseButton,
  createRefreshIconButton,
} from "./onec-ui-kit.js?v=dg-kit-29";

const samaraDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Samara",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function todayStr() {
  return samaraDay.format(new Date());
}

const ORDERED_SOURCE_OPTIONS = [
  { value: "free", label: "Для свободной продажи" },
  { value: "customer", label: "Для заказов покупателей" },
  { value: "all", label: "Все заказанные" },
];

const SALES_SOURCE_OPTIONS = [
  { value: "all", label: "Все продажи" },
  { value: "free", label: "Из свободного наличия" },
  { value: "customer", label: "Под заказ покупателя" },
];

export function openReplacementPickerDialog({
  title = "Подбор взаимозаменяемых товаров",
  baseProductId = "",
  baseProductName = "",
  initialMode = "ordered",
  existingIds = [],
  confirmLabel = "Перенести во взаимозаменяемые",
  onConfirm,
} = {}) {
  const existingSet = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
  const selectedMap = new Map(); // id -> { id, name, article, brand, quantity }

  let mode = initialMode === "sales" || initialMode === "search" ? initialMode : "ordered";
  const sourceByMode = { ordered: "free", sales: "all" };
  let dateFrom = todayStr();
  let dateTo = todayStr();
  let query = "";
  let rows = [];
  let nextCursor = null;
  let loading = false;
  let busyConfirm = false;
  let basketCollapsed = false;
  let pendingController = null;
  let searchTimer = null;

  const dialog = document.createElement("dialog");
  dialog.className = "dg-confirm-dialog dg-repl-picker-dialog";
  dialog.setAttribute("aria-label", title);

  const shell = node("div", undefined, "dg-shell dg-repl-picker-shell");

  // --- 1. Header (.dg-confirm-dialog__head) ---
  const head = node("header", undefined, "dg-confirm-dialog__head dg-repl-picker-head");
  const headText = node("div", undefined, "dg-repl-picker-head-text");
  headText.append(node("h3", title, "dg-confirm-dialog__title"));
  if (baseProductName) {
    headText.append(node("p", `Для товара: ${baseProductName}`, "dg-repl-picker-subtitle"));
  }
  const closeBtn = createFormCloseButton({
    title: "Закрыть",
    ariaLabel: "Закрыть подбор взаимозаменяемых",
    onClick: () => closeDialog(),
  });
  head.append(headText, closeBtn);

  // --- 2. Top Selected Basket (1C "Подбор номенклатуры" pattern) ---
  const basketWrap = node("section", undefined, "dg-repl-basket");
  const basketScroll = node("div", undefined, "dg-scroll dg-repl-basket__scroll");
  const basketGrid = createDataGridTable("repl-picker-selected-v1", [
    { key: "name", label: "Номенклатура (выбранные)", minWidth: 280 },
    { key: "article", label: "Артикул", width: 150 },
    { key: "quantity", label: "Остаток", width: 82, align: "right" },
    { key: "remove", label: "", width: 38, align: "center", resizable: false },
  ], "dg-repl-basket-table");
  basketScroll.append(basketGrid.tableEl);

  const basketBar = node("div", undefined, "dg-repl-basket__bar");
  const basketBarLeft = node("div", undefined, "dg-repl-basket__actions");
  const confirmBtn = node("button", confirmLabel, "dg-btn dg-btn--primary");
  confirmBtn.type = "button";
  confirmBtn.disabled = true;
  const clearSelBtn = node("button", "Очистить", "dg-btn dg-btn--outline");
  clearSelBtn.type = "button";
  clearSelBtn.disabled = true;
  basketBarLeft.append(confirmBtn, clearSelBtn);

  const basketBarRight = node("div", undefined, "dg-repl-basket__meta");
  const selectedCountEl = node("span", "Выбрано: 0", "dg-repl-basket__count");
  const collapseBtn = node("button", "свернуть", "dg-repl-basket__toggle");
  collapseBtn.type = "button";
  collapseBtn.onclick = () => {
    basketCollapsed = !basketCollapsed;
    basketScroll.hidden = basketCollapsed;
    collapseBtn.textContent = basketCollapsed ? "развернуть" : "свернуть";
  };
  basketBarRight.append(selectedCountEl, collapseBtn);
  basketBar.append(basketBarLeft, basketBarRight);
  basketWrap.append(basketScroll, basketBar);

  // --- 3. UI Kit Filter Toolbar ---
  const filterToolbar = node("div", undefined, "dg-panel-toolbar dg-repl-filters");
  const filterRow1 = node("div", undefined, "dg-repl-filters__row");
  const filterRow2 = node("div", undefined, "dg-repl-filters__row dg-repl-filters__period");

  const modeSeg = node("div", undefined, "dg-segmented");
  modeSeg.setAttribute("role", "group");
  modeSeg.setAttribute("aria-label", "Режим отбора номенклатуры");
  const modeDefs = [
    { id: "ordered", label: "Заказанные за период" },
    { id: "sales", label: "Проданные за период" },
    { id: "search", label: "Весь справочник" },
  ];
  const modeButtons = new Map();
  for (const def of modeDefs) {
    const btn = node("button", def.label, "dg-segmented__btn");
    btn.type = "button";
    btn.dataset.mode = def.id;
    btn.onclick = () => {
      if (mode === def.id) return;
      mode = def.id;
      syncModeControls();
      void loadPage(true);
    };
    modeButtons.set(def.id, btn);
    modeSeg.append(btn);
  }

  const searchCtrl = createToolbarSearch({
    placeholder: "Поиск: название или артикул…",
    ariaLabel: "Поиск по названию или артикулу",
    onInput: (val) => {
      query = val.trim();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => void loadPage(true), 260);
    },
    onClear: () => {
      query = "";
      clearTimeout(searchTimer);
      void loadPage(true);
    },
  });

  const refreshBtn = createRefreshIconButton({
    title: "Обновить список",
    ariaLabel: "Обновить список номенклатуры",
    onClick: () => void loadPage(true),
  });

  const row1Right = node("div", undefined, "dg-panel-toolbar__right");
  row1Right.append(searchCtrl.el, refreshBtn);
  filterRow1.append(modeSeg, row1Right);

  const fromInput = document.createElement("input");
  fromInput.type = "date";
  fromInput.className = "dg-date-input";
  fromInput.value = dateFrom;
  fromInput.setAttribute("aria-label", "Период с");
  const toInput = document.createElement("input");
  toInput.type = "date";
  toInput.className = "dg-date-input";
  toInput.value = dateTo;
  toInput.setAttribute("aria-label", "Период по");

  const fromWrap = node("label", undefined, "dg-inline-date");
  fromWrap.append(node("span", "С", "dg-inline-date__label"), fromInput);
  const toWrap = node("label", undefined, "dg-inline-date");
  toWrap.append(node("span", "По", "dg-inline-date__label"), toInput);

  const sourceSelectCtrl = createUiKitSelect({
    ariaLabel: "Назначение заказа или продажи",
    options: ORDERED_SOURCE_OPTIONS,
    value: sourceByMode.ordered,
    className: "dg-repl-source-select",
    onChange: (val) => {
      if (mode === "ordered" || mode === "sales") {
        sourceByMode[mode] = val || (mode === "ordered" ? "free" : "all");
      }
      void loadPage(true);
    },
  });

  filterRow2.append(fromWrap, toWrap, sourceSelectCtrl.el);
  filterToolbar.append(filterRow1, filterRow2);

  // --- 4. Main Nomenclature DataGrid (createDataGridTable) ---
  const listScroll = node("div", undefined, "dg-scroll dg-repl-list-scroll");
  const listGrid = createDataGridTable("repl-picker-list-v1", [
    { key: "pick", label: "", width: 38, align: "center", resizable: false },
    { key: "name", label: "Наименование", minWidth: 340 },
    { key: "article", label: "Артикул", width: 155 },
    { key: "quantity", label: "Остаток", width: 88, align: "right" },
  ], "dg-repl-list-table");
  listScroll.append(listGrid.tableEl);

  // --- 5. Footer (.dg-footer) ---
  const foot = node("footer", undefined, "dg-footer dg-repl-picker-foot");
  const statusEl = node("span", "", "dg-footer__count dg-repl-picker-status");
  statusEl.setAttribute("role", "status");
  const footRight = node("div", undefined, "dg-footer__right");
  const loadMoreBtn = node("button", "Показать ещё", "dg-btn dg-btn--outline");
  loadMoreBtn.type = "button";
  loadMoreBtn.hidden = true;
  loadMoreBtn.onclick = () => void loadPage(false);
  const cancelBtn = node("button", "Закрыть", "dg-btn dg-btn--outline");
  cancelBtn.type = "button";
  cancelBtn.onclick = () => closeDialog();
  footRight.append(loadMoreBtn, cancelBtn);
  foot.append(statusEl, footRight);

  shell.append(head, basketWrap, filterToolbar, listScroll, foot);
  dialog.append(shell);

  const syncModeControls = () => {
    for (const [id, btn] of modeButtons) {
      const active = id === mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    filterRow2.hidden = mode === "search";
    if (mode === "ordered") {
      sourceSelectCtrl.setOptions(ORDERED_SOURCE_OPTIONS, sourceByMode.ordered);
    } else if (mode === "sales") {
      sourceSelectCtrl.setOptions(SALES_SOURCE_OPTIONS, sourceByMode.sales);
    }
  };

  const renderBasket = () => {
    const count = selectedMap.size;
    selectedCountEl.textContent = `Выбрано: ${count}`;
    confirmBtn.textContent = count > 0 ? `${confirmLabel} (${count})` : confirmLabel;
    confirmBtn.disabled = count === 0 || busyConfirm;
    clearSelBtn.disabled = count === 0 || busyConfirm;

    const frag = document.createDocumentFragment();
    if (count === 0) {
      const tr = document.createElement("tr");
      const td = node("td", "Отметьте товары в списке ниже (клик или двойной клик по строке).", "dg-repl-basket-empty");
      td.colSpan = 4;
      tr.append(td);
      frag.append(tr);
    } else {
      for (const item of selectedMap.values()) {
        const tr = node("tr", undefined, "dg-row");
        const tdName = node("td", undefined, "dg-repl-cell-name");
        tdName.title = item.name;
        tdName.append(svgIcon(BOX_ICON_PATHS, "dg-repl-item-icon"), node("span", item.name, "dg-repl-item-name"));

        const tdArt = node("td", item.article || "—", "dg-col-article");
        tdArt.title = item.article || "";

        const tdQty = node("td", typeof item.quantity === "number" ? qtyFmt.format(item.quantity) : "0", "dg-align-right dg-col-num");

        const tdRm = node("td", undefined, "dg-align-center");
        const rmBtn = node("button", "×", "dg-repl-basket-rm");
        rmBtn.type = "button";
        rmBtn.title = `Убрать «${item.name}»`;
        rmBtn.setAttribute("aria-label", `Убрать ${item.name}`);
        rmBtn.onclick = () => {
          selectedMap.delete(item.id);
          renderBasket();
          renderRows();
        };
        tdRm.append(rmBtn);

        tr.append(tdName, tdArt, tdQty, tdRm);
        frag.append(tr);
      }
    }
    basketGrid.tbody.replaceChildren(frag);
  };

  const toggleItem = (item) => {
    if (!item?.id || item.id === baseProductId || existingSet.has(item.id)) return;
    if (selectedMap.has(item.id)) selectedMap.delete(item.id);
    else selectedMap.set(item.id, item);
    renderBasket();
    renderRows();
  };

  const renderRows = () => {
    const frag = document.createDocumentFragment();
    if (!rows.length && !loading) {
      const tr = document.createElement("tr");
      const td = node(
        "td",
        mode === "ordered"
          ? "За выбранный период заказанных товаров не найдено."
          : mode === "sales"
            ? "За выбранный период проданных товаров не найдено."
            : "Ничего не найдено.",
        "dg-related-state",
      );
      td.colSpan = 4;
      tr.append(td);
      frag.append(tr);
      listGrid.tbody.replaceChildren(frag);
      return;
    }
    for (const item of rows) {
      const isSelf = Boolean(baseProductId && item.id === baseProductId);
      const isExisting = existingSet.has(item.id);
      const isChecked = selectedMap.has(item.id);
      const tr = node(
        "tr",
        undefined,
        `dg-row${isChecked ? " is-selected" : ""}${isSelf || isExisting ? " is-disabled" : ""}`,
      );
      tr.dataset.productId = item.id;

      const tdCheck = node("td", undefined, "dg-align-center");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = isChecked || isExisting;
      cb.disabled = isSelf || isExisting;
      cb.setAttribute("aria-label", `Выбрать ${item.name}`);
      cb.onclick = (e) => {
        e.stopPropagation();
        toggleItem(item);
      };
      tdCheck.append(cb);

      const tdName = node("td", undefined, "dg-repl-cell-name");
      tdName.title = item.name;
      tdName.append(svgIcon(BOX_ICON_PATHS, "dg-repl-item-icon"), node("span", item.name, "dg-repl-item-name"));
      if (isSelf) tdName.append(node("span", "Текущий", "dg-repl-picker-tag"));
      else if (isExisting) tdName.append(node("span", "Уже в заменах", "dg-repl-picker-tag"));

      const tdArt = node("td", item.article || "—", "dg-col-article");
      tdArt.title = item.article || "";
      const tdQty = node("td", typeof item.quantity === "number" ? qtyFmt.format(item.quantity) : "0", "dg-align-right dg-col-num");

      tr.append(tdCheck, tdName, tdArt, tdQty);
      if (!isSelf && !isExisting) {
        tr.onclick = () => toggleItem(item);
      }
      frag.append(tr);
    }
    listGrid.tbody.replaceChildren(frag);
  };

  const loadPage = async (reset) => {
    pendingController?.abort();
    const ctrl = pendingController = new AbortController();
    if (reset) {
      rows = [];
      nextCursor = null;
      renderRows();
    }
    if (mode !== "search" && (!dateFrom || !dateTo || dateFrom > dateTo)) {
      statusEl.textContent = "Укажите корректный период («С» не позже «По»).";
      statusEl.dataset.tone = "error";
      loadMoreBtn.hidden = true;
      return;
    }
    loading = true;
    loadMoreBtn.hidden = true;
    statusEl.textContent = reset ? "Загрузка списка номенклатуры из 1С…" : "Загрузка следующих строк…";
    statusEl.dataset.tone = "loading";

    try {
      const params = new URLSearchParams();
      params.set("details", "1");
      params.set("availability", "all");
      if (query) params.set("q", query);
      if (!reset && nextCursor) params.set("after", nextCursor);
      if (mode === "ordered") {
        params.set("inventory", "1");
        params.set("orderedFrom", dateFrom);
        params.set("orderedTo", dateTo);
        params.set("orderedSource", sourceByMode.ordered);
      } else if (mode === "sales") {
        params.set("inventory", "1");
        params.set("saleFrom", dateFrom);
        params.set("saleTo", dateTo);
        params.set("saleSource", sourceByMode.sales);
      }

      const res = await fetch(`/api/nomenclature/stock?${params}`, {
        cache: "no-store",
        signal: ctrl.signal,
      });
      const payload = await res.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!res.ok) {
        throw new Error(payload?.message || "Не удалось загрузить список номенклатуры.");
      }
      const items = Array.isArray(payload?.products) ? payload.products : [];
      const seen = new Set(rows.map((r) => r.id));
      for (const it of items) {
        if (!it?.id || seen.has(it.id)) continue;
        seen.add(it.id);
        rows.push({
          id: it.id,
          name: it.name || "",
          article: it.article || "",
          brand: it.brand || "",
          quantity: typeof it.quantity === "number" ? it.quantity : 0,
        });
      }
      nextCursor = payload?.hasMore && payload?.nextCursor ? payload.nextCursor : null;
      loadMoreBtn.hidden = !nextCursor;
      statusEl.textContent = rows.length
        ? `Всего строк: ${rows.length}${nextCursor ? "+" : ""}`
        : "Товары не найдены.";
      statusEl.dataset.tone = "";
    } catch (err) {
      if (!ctrl.signal.aborted) {
        statusEl.textContent = err instanceof Error ? err.message : "Ошибка загрузки списка.";
        statusEl.dataset.tone = "error";
      }
    } finally {
      if (pendingController === ctrl) {
        loading = false;
        renderRows();
      }
    }
  };

  const handleConfirm = async () => {
    if (busyConfirm || selectedMap.size === 0) return;
    const picked = [...selectedMap.values()];
    busyConfirm = true;
    renderBasket();
    statusEl.textContent = "Переносим выбранные товары…";
    statusEl.dataset.tone = "loading";
    try {
      await onConfirm?.(picked);
      closeDialog();
    } catch (err) {
      busyConfirm = false;
      renderBasket();
      statusEl.textContent = err instanceof Error ? err.message : "Не удалось перенести выбранные товары.";
      statusEl.dataset.tone = "error";
    }
  };

  const closeDialog = () => {
    clearTimeout(searchTimer);
    pendingController?.abort();
    sourceSelectCtrl.destroy?.();
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  clearSelBtn.onclick = () => {
    selectedMap.clear();
    renderBasket();
    renderRows();
  };
  confirmBtn.onclick = () => void handleConfirm();

  fromInput.onchange = () => {
    dateFrom = fromInput.value;
    void loadPage(true);
  };
  toInput.onchange = () => {
    dateTo = toInput.value;
    void loadPage(true);
  };

  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeDialog();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) closeDialog();
  });

  syncModeControls();
  renderBasket();
  document.body.append(dialog);
  dialog.showModal();
  void loadPage(true);
}
