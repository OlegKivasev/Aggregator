// ============================================================================
// Unified Replacement Picker Dialog ("Подобрать взаимозаменяемые из списка")
// Supports:
//  - "ordered" preset (Заказанные за период: сутки по умолчанию, Все / Для свободной продажи / Для заказов покупателей)
//  - "sales" preset (Проданные за период: сутки по умолчанию, Все / Из свободного наличия / Под заказ покупателя)
//  - "search" preset (Обычный поиск по названию / артикулу)
//  - Top "Выбранные товары (N)" bar with removable chips and confirm CTA
// ============================================================================

import { node, qtyFmt, createFormCloseButton } from "./onec-ui-kit.js?v=dg-kit-29";

const samaraDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Samara",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function todayStr() {
  return samaraDay.format(new Date());
}

/**
 * Opens a modal dialog to pick one or more replacement products from the
 * Nomenclature stock list with "Заказанные за период", "Проданные за период",
 * and free-text search filters.
 *
 * @param {object} opts
 * @param {string} [opts.title]
 * @param {string} [opts.baseProductId]
 * @param {string} [opts.baseProductName]
 * @param {"ordered"|"sales"|"search"} [opts.initialMode="ordered"]
 * @param {Set<string>|string[]} [opts.existingIds]
 * @param {string} [opts.confirmLabel="Перенести во взаимозаменяемые"]
 * @param {(items: Array<{id: string, name: string, article: string, brand: string, quantity: number}>) => Promise<void>|void} opts.onConfirm
 */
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
  let source = "all"; // "all" | "free" | "customer"
  let dateFrom = todayStr();
  let dateTo = todayStr();
  let query = "";
  let rows = [];
  let nextCursor = null;
  let loading = false;
  let busyConfirm = false;
  let pendingController = null;
  let searchTimer = null;

  const dialog = document.createElement("dialog");
  dialog.className = "dg-modal dg-repl-picker-dialog";
  dialog.setAttribute("aria-label", title);

  const shell = node("div", undefined, "dg-repl-picker-shell");

  // --- Header ---
  const head = node("header", undefined, "dg-modal__head");
  const headText = node("div", undefined, "dg-repl-picker-head-text");
  headText.append(node("h3", title, "dg-modal__title"));
  if (baseProductName) {
    headText.append(node("p", `Для товара: ${baseProductName}`, "dg-repl-picker-subtitle"));
  }
  const closeBtn = createFormCloseButton({
    title: "Закрыть",
    ariaLabel: "Закрыть подбор взаимозаменяемых",
    onClick: () => closeDialog(),
  });
  head.append(headText, closeBtn);

  // --- Selected items bar (top) ---
  const selectedBar = node("div", undefined, "dg-repl-picker-selected");
  const selectedBarHead = node("div", undefined, "dg-repl-picker-selected__head");
  const selectedTitle = node("strong", "Выбранные товары (0)", "dg-repl-picker-selected__title");
  const selectedActions = node("div", undefined, "dg-repl-picker-selected__actions");
  const clearSelBtn = node("button", "Очистить", "dg-btn dg-btn--ghost");
  clearSelBtn.type = "button";
  clearSelBtn.hidden = true;
  const confirmTopBtn = node("button", `${confirmLabel} (0)`, "dg-btn dg-btn--primary");
  confirmTopBtn.type = "button";
  confirmTopBtn.disabled = true;
  selectedActions.append(clearSelBtn, confirmTopBtn);
  selectedBarHead.append(selectedTitle, selectedActions);
  const selectedChips = node("div", undefined, "dg-repl-picker-chips");
  selectedBar.append(selectedBarHead, selectedChips);

  // --- Filter toolbar ---
  const filterBar = node("div", undefined, "dg-repl-picker-filters");
  const modeTabs = node("div", undefined, "dg-repl-picker-modes");
  const modeDefs = [
    { id: "ordered", label: "Заказанные за период" },
    { id: "sales", label: "Проданные за период" },
    { id: "search", label: "Весь справочник" },
  ];
  const modeButtons = new Map();
  for (const def of modeDefs) {
    const btn = node("button", def.label, "dg-btn dg-btn--outline dg-repl-picker-mode-btn");
    btn.type = "button";
    btn.dataset.mode = def.id;
    btn.onclick = () => {
      if (mode === def.id) return;
      mode = def.id;
      syncModeControls();
      void loadPage(true);
    };
    modeButtons.set(def.id, btn);
    modeTabs.append(btn);
  }

  const periodRow = node("div", undefined, "dg-repl-picker-period-row");
  const fromInput = document.createElement("input");
  fromInput.type = "date";
  fromInput.className = "dg-input dg-repl-picker-date";
  fromInput.value = dateFrom;
  fromInput.setAttribute("aria-label", "Период с");
  const toInput = document.createElement("input");
  toInput.type = "date";
  toInput.className = "dg-input dg-repl-picker-date";
  toInput.value = dateTo;
  toInput.setAttribute("aria-label", "Период по");
  const sourceSelect = document.createElement("select");
  sourceSelect.className = "dg-select dg-repl-picker-source";
  sourceSelect.setAttribute("aria-label", "Назначение");

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "dg-input dg-repl-picker-search";
  searchInput.placeholder = "Фильтр по названию или артикулу…";
  searchInput.setAttribute("aria-label", "Поиск по названию или артикулу");

  const periodWrap = node("div", undefined, "dg-repl-picker-period-inputs");
  periodWrap.append(
    node("span", "с", "dg-repl-picker-lbl"),
    fromInput,
    node("span", "по", "dg-repl-picker-lbl"),
    toInput,
    sourceSelect,
  );
  periodRow.append(periodWrap, searchInput);
  filterBar.append(modeTabs, periodRow);

  // --- Status + Table ---
  const statusEl = node("div", "", "dg-repl-picker-status");
  statusEl.setAttribute("role", "status");
  const tableWrap = node("div", undefined, "dg-repl-picker-table-wrap");
  const tableEl = node("table", undefined, "dg-table dg-repl-picker-table");
  const thead = document.createElement("thead");
  const headTr = document.createElement("tr");
  for (const label of ["", "Наименование", "Артикул", "Остаток"]) {
    headTr.append(node("th", label));
  }
  thead.append(headTr);
  const tbody = document.createElement("tbody");
  tableEl.append(thead, tbody);
  const loadMoreBtn = node("button", "Показать ещё", "dg-btn dg-btn--outline dg-repl-picker-more");
  loadMoreBtn.type = "button";
  loadMoreBtn.hidden = true;
  loadMoreBtn.onclick = () => void loadPage(false);
  tableWrap.append(tableEl, loadMoreBtn);

  // --- Footer ---
  const foot = node("footer", undefined, "dg-modal__foot");
  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
  cancelBtn.type = "button";
  cancelBtn.onclick = () => closeDialog();
  const confirmFootBtn = node("button", `${confirmLabel} (0)`, "dg-btn dg-btn--primary");
  confirmFootBtn.type = "button";
  confirmFootBtn.disabled = true;
  foot.append(cancelBtn, confirmFootBtn);

  shell.append(head, selectedBar, filterBar, statusEl, tableWrap, foot);
  dialog.append(shell);

  const syncModeControls = () => {
    for (const [id, btn] of modeButtons) {
      const active = id === mode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    periodWrap.hidden = mode === "search";
    if (mode === "ordered") {
      sourceSelect.replaceChildren(
        new Option("Все заказанные", "all"),
        new Option("Для свободной продажи", "free"),
        new Option("Для заказов покупателей", "customer"),
      );
      sourceSelect.value = source;
    } else if (mode === "sales") {
      sourceSelect.replaceChildren(
        new Option("Все продажи", "all"),
        new Option("Из свободного наличия", "free"),
        new Option("Под заказ покупателя", "customer"),
      );
      sourceSelect.value = source;
    }
  };

  const renderSelectedBar = () => {
    const count = selectedMap.size;
    selectedTitle.textContent = `Выбранные товары (${count})`;
    clearSelBtn.hidden = count === 0;
    const label = `${confirmLabel} (${count})`;
    confirmTopBtn.textContent = label;
    confirmFootBtn.textContent = label;
    confirmTopBtn.disabled = count === 0 || busyConfirm;
    confirmFootBtn.disabled = count === 0 || busyConfirm;

    if (count === 0) {
      selectedChips.replaceChildren(
        node("span", "Отметьте один или несколько товаров в списке ниже.", "dg-repl-picker-empty-sel"),
      );
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of selectedMap.values()) {
      const chip = node("span", undefined, "dg-repl-picker-chip");
      chip.append(node("span", item.article ? `${item.name} · ${item.article}` : item.name, "dg-repl-picker-chip__text"));
      const rm = node("button", "×", "dg-repl-picker-chip__rm");
      rm.type = "button";
      rm.setAttribute("aria-label", `Убрать ${item.name}`);
      rm.onclick = () => {
        selectedMap.delete(item.id);
        renderSelectedBar();
        renderRows();
      };
      chip.append(rm);
      frag.append(chip);
    }
    selectedChips.replaceChildren(frag);
  };

  const toggleItem = (item) => {
    if (!item?.id || item.id === baseProductId || existingSet.has(item.id)) return;
    if (selectedMap.has(item.id)) selectedMap.delete(item.id);
    else selectedMap.set(item.id, item);
    renderSelectedBar();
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
        "dg-repl-picker-empty-row",
      );
      td.colSpan = 4;
      tr.append(td);
      frag.append(tr);
      tbody.replaceChildren(frag);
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

      const tdCheck = document.createElement("td");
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

      const tdName = document.createElement("td");
      tdName.append(node("span", item.name, "dg-repl-picker-name"));
      if (isSelf) tdName.append(node("span", "Текущий товар", "dg-repl-picker-tag"));
      else if (isExisting) tdName.append(node("span", "Уже в заменах", "dg-repl-picker-tag"));

      const tdArt = node("td", item.article || "—", "dg-repl-picker-art");
      const tdQty = node("td", typeof item.quantity === "number" ? qtyFmt.format(item.quantity) : "0", "dg-repl-picker-qty");

      tr.append(tdCheck, tdName, tdArt, tdQty);
      if (!isSelf && !isExisting) {
        tr.onclick = () => toggleItem(item);
      }
      frag.append(tr);
    }
    tbody.replaceChildren(frag);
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
      statusEl.textContent = "Укажите корректный период («с» не позже «по»).";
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
        params.set("orderedSource", source);
      } else if (mode === "sales") {
        params.set("inventory", "1");
        params.set("saleFrom", dateFrom);
        params.set("saleTo", dateTo);
        params.set("saleSource", source);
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
      nextCursor = payload?.nextCursor || null;
      loading = false;
      statusEl.textContent = `Показано товаров: ${rows.length}${nextCursor ? " (есть ещё)" : ""}`;
      statusEl.dataset.tone = "";
      loadMoreBtn.hidden = !nextCursor;
      renderRows();
    } catch (error) {
      if (ctrl.signal.aborted) return;
      loading = false;
      statusEl.textContent = error?.message || "Ошибка загрузки номенклатуры.";
      statusEl.dataset.tone = "error";
      renderRows();
    }
  };

  const runConfirm = async () => {
    if (busyConfirm || selectedMap.size === 0) return;
    busyConfirm = true;
    renderSelectedBar();
    statusEl.textContent = "Применяем выбранные взаимозаменяемые…";
    statusEl.dataset.tone = "loading";
    try {
      await onConfirm?.([...selectedMap.values()]);
      closeDialog();
    } catch (error) {
      busyConfirm = false;
      renderSelectedBar();
      statusEl.textContent = error?.message || "Не удалось добавить взаимозаменяемые.";
      statusEl.dataset.tone = "error";
    }
  };

  const closeDialog = () => {
    clearTimeout(searchTimer);
    pendingController?.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  fromInput.onchange = () => { dateFrom = fromInput.value; void loadPage(true); };
  toInput.onchange = () => { dateTo = toInput.value; void loadPage(true); };
  sourceSelect.onchange = () => { source = sourceSelect.value; void loadPage(true); };
  searchInput.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = searchInput.value.trim();
      void loadPage(true);
    }, 220);
  };
  clearSelBtn.onclick = () => {
    selectedMap.clear();
    renderSelectedBar();
    renderRows();
  };
  confirmTopBtn.onclick = () => void runConfirm();
  confirmFootBtn.onclick = () => void runConfirm();
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeDialog();
  });

  syncModeControls();
  renderSelectedBar();
  document.body.append(dialog);
  dialog.showModal();
  void loadPage(true);

  return { dialog, close: closeDialog };
}
