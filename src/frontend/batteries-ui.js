// ============================================================================
// Battery Serial Numbers Registry & Stock Summary ("Аккумуляторы")
// Unified 1C UI Kit PC workspace + responsive mobile support.
// Supports filtering by a specific battery product when opened from Product Card.
// ============================================================================

import {
  attachPcListKeyboardNav,
  compareGridValues,
  createContextMenu,
  createDataGridTable,
  createMoreMenuButton,
  createTableSectionTabs,
  createTableToolbar,
  createToolbarSearch,
  createUiKitSelect,
  dgConfirmDialog,
  formatShortDate,
  ICONS,
  node,
  qtyFmt,
  svgIcon,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-31";
import { formatManufactureDateRu } from "./battery-serials-banner.js";

const STATUS_TABS = [
  { key: "all", label: "Все" },
  { key: "in_stock", label: "На складе" },
  { key: "reserved", label: "В резерве" },
  { key: "sold", label: "Проданы" },
  { key: "written_off", label: "Списаны" },
];

const STATUS_LABELS = {
  in_stock: "На складе",
  reserved: "В резерве",
  sold: "Продан",
  written_off: "Списан",
};

let activeInstance = null;

export function openBatteriesForProduct({ productId = "", productName = "" } = {}) {
  const user = window.aggregatorAuthState?.user;
  if (user && !user.isAdmin && !user.permissions?.includes("nomenclature")) {
    return;
  }
  activeInstance?.openFilteredByProduct({ productId, productName });
}

export function bootstrapBatteries(sectionEl, {
  onActivate = null,
  onBack = null,
  onOpenProductCard = null,
  onOpenReceipt = null,
  onOpenOrder = null,
} = {}) {
  if (!sectionEl) {
    return { setActive: () => {}, openFilteredByProduct: () => {} };
  }

  let initialized = false;
  let active = false;
  let loading = false;
  let currentTab = "serials"; // "serials" | "stock"
  let statusFilter = "all";
  let searchQuery = "";
  let productFilterId = "";
  let productFilterName = "";
  let sortKey = "createdAt";
  let sortDir = "desc";
  let modelsSortKey = "productName";
  let modelsSortDir = "asc";
  let selectedSerialId = "";

  let rawItems = [];
  let rawModels = [];
  let summary = { inStock: 0, reserved: 0, sold: 0, writtenOff: 0, withoutSerial: 0, total: 0 };

  let loadController = null;
  let searchTimer = null;

  // DOM refs
  let feedbackEl;
  let filterChipHost;
  let statusBarEl;
  let serialsPane;
  let stockPane;
  let serialsGrid;
  let stockGrid;
  let sectionTabs;
  let searchControl;
  let refreshBtn;
  let contextMenu;
  let modalDialog = null;

  const setFeedback = (message, tone = "info") => {
    if (!feedbackEl) return;
    feedbackEl.textContent = message || "";
    feedbackEl.dataset.tone = tone;
    feedbackEl.hidden = !message;
  };

  const apiRequest = async (url, options = {}) => {
    const response = await fetch(url, {
      cache: "no-store",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(payload?.message || "Не удалось выполнить запрос по серийным номерам АКБ.");
    }
    return payload;
  };

  let lastBatteryLoadAt = 0;
  const loadData = async ({ silent = false } = {}) => {
    lastBatteryLoadAt = Date.now();
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    loading = true;
    refreshBtn?.classList.add("is-loading");
    if (!silent) setFeedback("Загрузка серийных номеров аккумуляторов…", "info");

    try {
      const params = new URLSearchParams();
      if (statusFilter && statusFilter !== "all") params.set("status", statusFilter);
      if (productFilterId) params.set("productId", productFilterId);
      const url = `/api/batteries${params.toString() ? `?${params}` : ""}`;
      const data = await apiRequest(url, { signal: controller.signal });
      if (controller.signal.aborted) return;

      rawItems = Array.isArray(data.items) ? data.items : [];
      rawModels = Array.isArray(data.models) ? data.models : [];
      summary = data.summary || { inStock: 0, reserved: 0, sold: 0, writtenOff: 0, withoutSerial: 0, total: 0 };

      if (productFilterId && !productFilterName) {
        const foundModel = rawModels.find((m) => m.productId === productFilterId);
        if (foundModel) productFilterName = foundModel.productName;
      }

      setFeedback("", "info");
      paintAll();
    } catch (error) {
      if (controller.signal.aborted) return;
      setFeedback(error instanceof Error ? error.message : "Ошибка загрузки аккумуляторов.", "error");
    } finally {
      if (loadController === controller) {
        loading = false;
        refreshBtn?.classList.remove("is-loading");
      }
    }
  };

  const getFilteredSerials = () => {
    const q = searchQuery.trim().toLowerCase();
    let rows = rawItems;
    if (q) {
      rows = rows.filter((it) => (
        String(it.serial || "").toLowerCase().includes(q)
        || String(it.productName || "").toLowerCase().includes(q)
        || String(it.article || "").toLowerCase().includes(q)
        || String(it.supplierName || "").toLowerCase().includes(q)
        || String(it.receiptDocLabel || "").toLowerCase().includes(q)
        || String(it.activeDocLabel || "").toLowerCase().includes(q)
        || String(it.counterpartyName || "").toLowerCase().includes(q)
        || String(it.manufactureDateText || "").toLowerCase().includes(q)
        || String(it.comment || "").toLowerCase().includes(q)
      ));
    }
    const sorted = [...rows];
    sorted.sort((a, b) => compareGridValues(a[sortKey] ?? "", b[sortKey] ?? "", sortDir));
    return sorted;
  };

  const getFilteredModels = () => {
    const q = searchQuery.trim().toLowerCase();
    let rows = productFilterId ? rawModels.filter((m) => m.productId === productFilterId) : rawModels;
    if (q) {
      rows = rows.filter((m) => (
        String(m.productName || "").toLowerCase().includes(q)
        || String(m.article || "").toLowerCase().includes(q)
      ));
    }
    const sorted = [...rows];
    sorted.sort((a, b) => compareGridValues(a[modelsSortKey] ?? "", b[modelsSortKey] ?? "", modelsSortDir));
    return sorted;
  };

  const paintFilterChip = () => {
    filterChipHost.replaceChildren();
    if (!productFilterId) {
      filterChipHost.hidden = true;
      return;
    }
    filterChipHost.hidden = false;
    const chip = node("div", undefined, "dg-battery-filter-chip");
    chip.append(
      node("span", "Аккумулятор:", "dg-battery-filter-chip__label"),
      node("strong", productFilterName || productFilterId, "dg-battery-filter-chip__name"),
    );
    const resetBtn = node("button", "Показать все аккумуляторы", "dg-btn dg-btn--xs");
    resetBtn.type = "button";
    resetBtn.addEventListener("click", () => {
      productFilterId = "";
      productFilterName = "";
      void loadData();
    });
    chip.append(resetBtn);
    filterChipHost.append(chip);
  };

  const paintStatusBar = () => {
    statusBarEl.replaceChildren();
    const counts = {
      all: summary.total,
      in_stock: summary.inStock,
      reserved: summary.reserved,
      sold: summary.sold,
      written_off: summary.writtenOff,
    };
    const pillsWrap = node("div", undefined, "dg-battery-status-pills");
    for (const tab of STATUS_TABS) {
      const btn = node("button", undefined, `dg-battery-status-pill${statusFilter === tab.key ? " is-active" : ""}`);
      btn.type = "button";
      btn.append(
        node("span", tab.label),
        node("span", String(counts[tab.key] ?? 0), "dg-battery-status-pill__count"),
      );
      btn.addEventListener("click", () => {
        if (statusFilter === tab.key) return;
        statusFilter = tab.key;
        void loadData();
      });
      pillsWrap.append(btn);
    }

    const noSerialBadge = node("button", undefined, "dg-battery-noserial-summary");
    noSerialBadge.type = "button";
    noSerialBadge.title = "Показать остатки по моделям и количество АКБ без серийного номера";
    noSerialBadge.append(
      node("span", "Без серийника на складе:"),
      node("strong", `${qtyFmt.format(summary.withoutSerial || 0)} шт.`),
    );
    noSerialBadge.addEventListener("click", () => {
      switchTab("stock");
    });

    statusBarEl.append(pillsWrap, noSerialBadge);
  };

  const renderStatusPill = (status, label) => {
    const span = node("span", label || STATUS_LABELS[status] || status, `dg-battery-status-badge is-${status}`);
    return span;
  };

  const openSerialModal = ({ mode = "create", item = null, defaultProductId = "" } = {}) => {
    modalDialog?.remove();
    const dialog = document.createElement("dialog");
    dialog.className = "dg-confirm-dialog dg-battery-modal";
    dialog.setAttribute("aria-modal", "true");
    modalDialog = dialog;

    const form = node("form", undefined, "dg-battery-modal__form");
    const header = node("header", undefined, "dg-battery-modal__header");
    header.append(
      node("h3", mode === "edit" ? "Редактировать серийный номер АКБ" : "Добавить серийный номер АКБ"),
    );
    const closeX = node("button", "×", "dg-btn dg-btn--xs");
    closeX.type = "button";
    closeX.setAttribute("aria-label", "Закрыть");
    closeX.addEventListener("click", () => dialog.close());
    header.append(closeX);

    const body = node("div", undefined, "dg-battery-modal__body");
    const errBox = node("p", "", "dg-battery-modal__error");
    errBox.hidden = true;

    let selectedProductId = mode === "edit"
      ? (item?.productId || "")
      : (defaultProductId || productFilterId || rawModels[0]?.productId || "");

    const productField = node("div", undefined, "dg-battery-modal__field");
    productField.append(node("label", "Аккумулятор (модель)"));
    if (mode === "edit") {
      productField.append(node("div", item?.productName || "", "dg-battery-modal__readonly"));
    } else {
      const modelOptions = rawModels.map((m) => ({
        value: m.productId,
        label: m.article ? `${m.productName} (${m.article})` : m.productName,
      }));
      const modelSelect = createUiKitSelect({
        ariaLabel: "Аккумулятор",
        placeholder: modelOptions.length ? "Выберите аккумулятор…" : "Нет товаров с категорией «Аккумулятор»",
        options: modelOptions,
        value: selectedProductId,
        onChange: (val) => { selectedProductId = val; },
      });
      productField.append(modelSelect.el);
    }

    const serialField = node("div", undefined, "dg-battery-modal__field");
    const serialLabel = node(
      "label",
      mode === "edit" ? "Серийный номер *" : "Серийный номер * (можно несколько — по одному на строку)",
    );
    const serialInput = mode === "edit"
      ? node("input", undefined, "dg-battery-modal__input")
      : node("textarea", undefined, "dg-battery-modal__textarea");
    if (mode === "edit") {
      serialInput.type = "text";
      serialInput.maxLength = 150;
      serialInput.value = item?.serial || "";
    } else {
      serialInput.rows = 3;
      serialInput.placeholder = "Например:\nSN-2026-0001\nSN-2026-0002";
    }
    serialInput.required = true;
    serialField.append(serialLabel, serialInput);

    const mfgField = node("div", undefined, "dg-battery-modal__field");
    mfgField.append(node("label", "Дата производства *"));
    const mfgRow = node("div", undefined, "dg-battery-modal__date-row");
    const mfgInput = node("input", undefined, "dg-battery-modal__input dg-battery-modal__date");
    mfgInput.type = "date";
    mfgInput.required = true;
    mfgInput.value = item?.manufactureDate ? item.manufactureDate.slice(0, 10) : "";
    const mfgPreview = node(
      "span",
      mfgInput.value ? formatManufactureDateRu(mfgInput.value) : "Выберите дату производства",
      "dg-battery-modal__date-preview",
    );
    mfgInput.addEventListener("change", () => {
      mfgPreview.textContent = mfgInput.value
        ? formatManufactureDateRu(mfgInput.value)
        : "Выберите дату производства";
    });
    mfgRow.append(mfgInput, mfgPreview);
    mfgField.append(mfgRow);

    const commentField = node("div", undefined, "dg-battery-modal__field");
    commentField.append(node("label", "Комментарий"));
    const commentInput = node("input", undefined, "dg-battery-modal__input");
    commentInput.type = "text";
    commentInput.maxLength = 300;
    commentInput.value = item?.comment || "";
    commentInput.placeholder = "Необязательно";
    commentField.append(commentInput);

    body.append(errBox, productField, serialField, mfgField, commentField);

    const footer = node("footer", undefined, "dg-battery-modal__footer");
    const cancelBtn = node("button", "Отмена", "dg-btn");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => dialog.close());
    const submitBtn = node("button", mode === "edit" ? "Сохранить" : "Добавить", "dg-btn dg-btn--primary");
    submitBtn.type = "submit";
    footer.append(cancelBtn, submitBtn);

    form.append(header, body, footer);
    dialog.append(form);
    document.body.append(dialog);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      const mfgDate = (mfgInput.value || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(mfgDate)) {
        errBox.textContent = "Укажите дату производства аккумулятора.";
        errBox.hidden = false;
        mfgInput.focus();
        return;
      }
      const comment = commentInput.value.trim();
      submitBtn.disabled = true;

      try {
        if (mode === "edit") {
          const serial = serialInput.value.trim();
          if (!serial) {
            errBox.textContent = "Укажите серийный номер.";
            errBox.hidden = false;
            submitBtn.disabled = false;
            return;
          }
          await apiRequest(`/api/batteries/${encodeURIComponent(item.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ serial, manufactureDate: mfgDate, comment }),
          });
        } else {
          if (!selectedProductId) {
            errBox.textContent = "Выберите аккумулятор.";
            errBox.hidden = false;
            submitBtn.disabled = false;
            return;
          }
          const lines = serialInput.value
            .split(/[\r\n;,]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (!lines.length) {
            errBox.textContent = "Введите хотя бы один серийный номер.";
            errBox.hidden = false;
            submitBtn.disabled = false;
            return;
          }
          await apiRequest("/api/batteries", {
            method: "POST",
            body: JSON.stringify({
              productId: selectedProductId,
              serials: lines,
              manufactureDate: mfgDate,
              comment,
            }),
          });
        }
        dialog.close();
        await loadData();
      } catch (error) {
        errBox.textContent = error instanceof Error ? error.message : "Не удалось сохранить серийный номер.";
        errBox.hidden = false;
        submitBtn.disabled = false;
      }
    });

    dialog.addEventListener("close", () => {
      dialog.remove();
      if (modalDialog === dialog) modalDialog = null;
    });

    dialog.showModal();
    serialInput.focus();
  };

  const handleSetStatus = async (item, nextStatus) => {
    const label = nextStatus === "written_off" ? "Списать серийный номер?" : "Вернуть серийный номер на склад?";
    const detail = nextStatus === "written_off"
      ? `Серийный номер «${item.serial}» (${item.productName}) будет помечен как «Списан» и исключён из выбора при продаже.`
      : `Серийный номер «${item.serial}» (${item.productName}) снова станет доступен для выбора на складе.`;
    const ok = await dgConfirmDialog({
      title: label,
      text: detail,
      confirmLabel: nextStatus === "written_off" ? "Списать" : "Вернуть на склад",
      danger: nextStatus === "written_off",
    });
    if (!ok) return;
    try {
      setFeedback("Обновление статуса…", "info");
      await apiRequest(`/api/batteries/${encodeURIComponent(item.id)}/status`, {
        method: "POST",
        body: JSON.stringify({ status: nextStatus, comment: "" }),
      });
      await loadData();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Не удалось изменить статус.", "error");
    }
  };

  const handleDelete = async (item) => {
    const ok = await dgConfirmDialog({
      title: "Удалить серийный номер?",
      text: `Пометить серийный номер «${item.serial}» (${item.productName}) на удаление в 1С?`,
      confirmLabel: "Удалить",
      danger: true,
    });
    if (!ok) return;
    try {
      setFeedback("Удаление серийного номера…", "info");
      await apiRequest(`/api/batteries/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      await loadData();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Не удалось удалить серийный номер.", "error");
    }
  };

  const showRowContextMenu = (e, item) => {
    e.preventDefault();
    const actions = [
      { label: "Изменить серийник / дату произв.", icon: ICONS.pencil, run: () => openSerialModal({ mode: "edit", item }) },
    ];
    if (item.status === "in_stock") {
      actions.push({ label: "Списать (брак / утеря)", icon: ICONS.warn, run: () => void handleSetStatus(item, "written_off") });
    } else if (item.status === "written_off") {
      actions.push({ label: "Вернуть на склад", icon: ICONS.refresh, run: () => void handleSetStatus(item, "in_stock") });
    }
    if (onOpenProductCard && item.productId) {
      actions.push({ divider: true });
      actions.push({
        label: "Открыть карточку аккумулятора",
        icon: ICONS.box,
        run: () => onOpenProductCard({ id: item.productId, name: item.productName, article: item.article }),
      });
    }
    if (onOpenReceipt && item.receiptDocId && item.receiptDocType === "receipt") {
      actions.push({
        label: `Открыть ${item.receiptDocLabel || "приходную"}`,
        icon: ICONS.openDoc,
        run: () => onOpenReceipt(item.receiptDocId),
      });
    }
    if (onOpenOrder && item.activeDocId && (item.activeDocType === "workOrder" || item.activeDocType === "order")) {
      actions.push({
        label: `Открыть ${item.activeDocLabel || "заказ"}`,
        icon: ICONS.openDoc,
        run: () => onOpenOrder(item.activeDocId, item.activeDocType),
      });
    }
    actions.push({ divider: true });
    actions.push({
      label: "Удалить",
      icon: ICONS.trash,
      danger: true,
      run: () => void handleDelete(item),
    });
    contextMenu.open(e, actions);
  };

  const paintSerialsTable = () => {
    const rows = getFilteredSerials();
    serialsGrid.tbody.replaceChildren();
    if (!rows.length) {
      syncTableEmptyState(serialsGrid.tableEl, {
        visible: true,
        text: loading
          ? "Загрузка…"
          : searchQuery.trim()
            ? "По вашему запросу серийные номера не найдены."
            : "Серийных номеров в выбранной категории пока нет.",
      });
      return;
    }
    syncTableEmptyState(serialsGrid.tableEl, false);

    const frag = document.createDocumentFragment();
    for (const item of rows) {
      const tr = document.createElement("tr");
      tr.className = `dg-row${item.id === selectedSerialId ? " is-selected" : ""}`;
      tr.dataset.rowId = item.id;
      tr.tabIndex = 0;

      tr.addEventListener("click", () => {
        selectedSerialId = item.id;
        serialsGrid.tbody.querySelectorAll("tr.is-selected").forEach((r) => r.classList.remove("is-selected"));
        tr.classList.add("is-selected");
      });
      tr.addEventListener("dblclick", () => openSerialModal({ mode: "edit", item }));
      tr.addEventListener("contextmenu", (e) => {
        selectedSerialId = item.id;
        showRowContextMenu(e, item);
      });

      // 1. Serial
      const tdSerial = tr.insertCell();
      tdSerial.className = "dg-cell-strong";
      tdSerial.textContent = item.serial;

      // 2. Manufacture date
      const tdMfg = tr.insertCell();
      tdMfg.textContent = item.manufactureDateText || formatManufactureDateRu(item.manufactureDate) || "—";

      // 3. Product name
      const tdProd = tr.insertCell();
      if (onOpenProductCard && item.productId) {
        const link = node("button", item.productName, "dg-link-btn");
        link.type = "button";
        link.title = "Открыть карточку аккумулятора";
        link.addEventListener("click", (e) => {
          e.stopPropagation();
          onOpenProductCard({ id: item.productId, name: item.productName, article: item.article }, link);
        });
        tdProd.append(link);
      } else {
        tdProd.textContent = item.productName;
      }

      // 4. Status
      const tdStatus = tr.insertCell();
      tdStatus.append(renderStatusPill(item.status, item.statusLabel));

      // 5. Supplier
      const tdSupplier = tr.insertCell();
      tdSupplier.textContent = item.supplierName || "—";

      // 6. Receipt doc
      const tdReceipt = tr.insertCell();
      if (onOpenReceipt && item.receiptDocId && item.receiptDocType === "receipt") {
        const link = node("button", item.receiptDocLabel || "Приходная накладная", "dg-link-btn");
        link.type = "button";
        link.addEventListener("click", (e) => {
          e.stopPropagation();
          onOpenReceipt(item.receiptDocId);
        });
        tdReceipt.append(link);
      } else {
        tdReceipt.textContent = item.receiptDocLabel || "—";
      }

      // 7. Receipt date
      const tdReceiptDate = tr.insertCell();
      tdReceiptDate.textContent = item.receiptDate ? formatShortDate(item.receiptDate) : "—";

      // 8. Active / Sale / Reserve doc
      const tdSaleDoc = tr.insertCell();
      if (onOpenOrder && item.activeDocId && (item.activeDocType === "workOrder" || item.activeDocType === "order")) {
        const link = node("button", item.activeDocLabel || "Заказ", "dg-link-btn");
        link.type = "button";
        link.addEventListener("click", (e) => {
          e.stopPropagation();
          onOpenOrder(item.activeDocId, item.activeDocType);
        });
        tdSaleDoc.append(link);
      } else {
        tdSaleDoc.textContent = item.activeDocLabel || "—";
      }

      // 9. Sale date
      const tdSaleDate = tr.insertCell();
      tdSaleDate.textContent = item.saleDate ? formatShortDate(item.saleDate) : "—";

      // 10. Buyer
      const tdBuyer = tr.insertCell();
      tdBuyer.textContent = item.counterpartyName || "—";

      // 11. Comment (optional)
      const tdComment = tr.insertCell();
      tdComment.dataset.dgOptional = "1";
      tdComment.textContent = item.comment || "";

      frag.append(tr);
    }
    serialsGrid.tbody.append(frag);
  };

  const paintModelsTable = () => {
    const rows = getFilteredModels();
    stockGrid.tbody.replaceChildren();
    if (!rows.length) {
      syncTableEmptyState(stockGrid.tableEl, {
        visible: true,
        text: loading ? "Загрузка…" : "Номенклатура с категорией «Аккумулятор» не найдена.",
      });
      return;
    }
    syncTableEmptyState(stockGrid.tableEl, false);

    const frag = document.createDocumentFragment();
    for (const m of rows) {
      const tr = document.createElement("tr");
      tr.className = "dg-row";

      const tdName = tr.insertCell();
      if (onOpenProductCard) {
        const link = node("button", m.productName, "dg-link-btn");
        link.type = "button";
        link.addEventListener("click", (e) => {
          e.stopPropagation();
          onOpenProductCard({ id: m.productId, name: m.productName, article: m.article }, link);
        });
        tdName.append(link);
      } else {
        tdName.textContent = m.productName;
      }

      const tdArt = tr.insertCell();
      tdArt.textContent = m.article || "—";

      const tdPhys = tr.insertCell();
      tdPhys.className = "dg-cell-num";
      tdPhys.textContent = qtyFmt.format(m.physicalStock || 0);

      const tdInStock = tr.insertCell();
      tdInStock.className = "dg-cell-num";
      tdInStock.textContent = qtyFmt.format(m.inStockSerials || 0);

      const tdRes = tr.insertCell();
      tdRes.className = "dg-cell-num";
      tdRes.textContent = qtyFmt.format(m.reservedSerials || 0);

      const tdNoSerial = tr.insertCell();
      tdNoSerial.className = `dg-cell-num${(m.withoutSerialStock || 0) > 0 ? " dg-battery-noserial-cell" : ""}`;
      tdNoSerial.textContent = qtyFmt.format(m.withoutSerialStock || 0);

      const tdSold = tr.insertCell();
      tdSold.className = "dg-cell-num";
      tdSold.textContent = qtyFmt.format(m.soldSerials || 0);

      const tdActions = tr.insertCell();
      const acts = node("div", undefined, "dg-battery-model-actions");
      const showBtn = node("button", "Серийники", "dg-btn dg-btn--xs");
      showBtn.type = "button";
      showBtn.addEventListener("click", () => {
        productFilterId = m.productId;
        productFilterName = m.productName;
        switchTab("serials");
        void loadData();
      });
      const addBtn = node("button", "+ Серийник", "dg-btn dg-btn--xs dg-btn--primary");
      addBtn.type = "button";
      addBtn.addEventListener("click", () => openSerialModal({ mode: "create", defaultProductId: m.productId }));
      acts.append(showBtn, addBtn);
      tdActions.append(acts);

      frag.append(tr);
    }
    stockGrid.tbody.append(frag);
  };

  const paintAll = () => {
    paintFilterChip();
    paintStatusBar();
    paintSerialsTable();
    paintModelsTable();
  };

  const switchTab = (tabKey) => {
    currentTab = tabKey;
    if (sectionTabs?.tabs) {
      for (const [id, tab] of sectionTabs.tabs.entries()) {
        tab.setActive(id === tabKey);
      }
    }
    if (serialsPane) serialsPane.hidden = tabKey !== "serials";
    if (stockPane) stockPane.hidden = tabKey !== "stock";
    if (statusBarEl) statusBarEl.hidden = tabKey !== "serials";
  };

  const buildUi = () => {
    if (initialized) return;
    initialized = true;
    sectionEl.replaceChildren();
    contextMenu = createContextMenu();
    document.addEventListener("pointerdown", (e) => {
      if (contextMenu.isOpen() && !contextMenu.el.contains(e.target)) contextMenu.close();
    }, true);

    const shell = node("div", undefined, "dg-ledger-shell dg-batteries-shell");

    const leftTools = [];
    if (typeof onBack === "function") {
      const backBtn = node("button", "← К номенклатуре", "dg-btn dg-btn--ghost");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => onBack());
      leftTools.push(backBtn);
    }
    const addBtn = node("button", undefined, "dg-btn dg-btn--primary");
    addBtn.type = "button";
    addBtn.append(svgIcon(ICONS.plus), node("span", "Добавить серийник"));
    addBtn.addEventListener("click", () => openSerialModal({ mode: "create" }));
    leftTools.push(addBtn);

    sectionTabs = createTableSectionTabs([
      { id: "serials", label: "Серийные номера", active: true, onClick: () => switchTab("serials") },
      { id: "stock", label: "Остатки и без серийника", active: false, onClick: () => switchTab("stock") },
    ]);

    searchControl = createToolbarSearch({
      id: "batteries-search-input",
      placeholder: "Поиск: серийник, АКБ, поставщик, приходная, покупатель…",
      ariaLabel: "Поиск по серийным номерам аккумуляторов",
      onInput: (val) => {
        searchQuery = val || "";
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          paintSerialsTable();
          paintModelsTable();
        }, 60);
      },
      onClear: () => {
        searchQuery = "";
        paintSerialsTable();
        paintModelsTable();
      },
    });

    refreshBtn = createMoreMenuButton({
      id: "dg-batteries-more",
      onRefresh: () => void loadData(),
    });

    const toolbar = createTableToolbar({
      left: leftTools,
      right: [searchControl.el, refreshBtn],
    });

    filterChipHost = node("div", undefined, "dg-battery-filter-host");
    filterChipHost.hidden = true;

    statusBarEl = node("div", undefined, "dg-battery-status-bar");

    feedbackEl = node("div", "", "dg-battery-feedback");
    feedbackEl.setAttribute("role", "status");
    feedbackEl.setAttribute("aria-live", "polite");
    feedbackEl.hidden = true;

    // Tab 1: Serials grid
    serialsPane = node("div", undefined, "dg-table-scroll dg-batteries-table-wrap");
    serialsGrid = createDataGridTable(
      "batteries-serials-grid",
      [
        { key: "serial", label: "Серийный номер", width: 175, sortable: true },
        { key: "manufactureDate", label: "Дата произв.", width: 145, sortable: true },
        { key: "productName", label: "Аккумулятор", width: 260, sortable: true },
        { key: "statusLabel", label: "Статус", width: 118, sortable: true },
        { key: "supplierName", label: "Поставщик", width: 185, sortable: true },
        { key: "receiptDocLabel", label: "Приходная / Оприходование", width: 230, sortable: true },
        { key: "receiptDate", label: "Дата прихода", width: 120, sortable: true },
        { key: "activeDocLabel", label: "Заказ / Продажа", width: 220, sortable: true },
        { key: "saleDate", label: "Дата продажи", width: 120, sortable: true },
        { key: "counterpartyName", label: "Покупатель", width: 185, sortable: true },
        { key: "comment", label: "Комментарий", width: 180, optional: true },
      ],
      "dg-batteries-table",
      {
        sortKey,
        sortDirection: sortDir,
        onSort: (key, dir) => {
          sortKey = key;
          sortDir = dir;
          paintSerialsTable();
        },
      },
    );
    serialsPane.append(serialsGrid.tableEl);
    attachPcListKeyboardNav({
      isActive: () => active && currentTab === "serials" && !sectionEl.hidden,
      moveSelection: (dir) => {
        const rows = getFilteredSerials();
        if (!rows.length) return;
        const curIdx = rows.findIndex((r) => r.id === selectedSerialId);
        let nextIdx = curIdx;
        if (dir === "top") nextIdx = 0;
        else if (dir === "end") nextIdx = rows.length - 1;
        else if (dir === "down") nextIdx = curIdx < 0 ? 0 : Math.min(rows.length - 1, curIdx + 1);
        else if (dir === "up") nextIdx = curIdx <= 0 ? 0 : curIdx - 1;
        selectedSerialId = rows[nextIdx].id;
        paintSerialsTable();
        serialsGrid.tbody.querySelector(`tr[data-row-id="${CSS.escape(selectedSerialId)}"]`)?.scrollIntoView({ block: "nearest" });
      },
      openSelected: () => {
        const item = rawItems.find((x) => x.id === selectedSerialId);
        if (!item) return false;
        openSerialModal({ mode: "edit", item });
        return true;
      },
      onDelete: () => {
        const item = rawItems.find((x) => x.id === selectedSerialId);
        if (!item) return false;
        void handleDelete(item);
        return true;
      },
    });

    // Tab 2: Stock & serial-less summary grid
    stockPane = node("div", undefined, "dg-table-scroll dg-batteries-table-wrap");
    stockPane.hidden = true;
    stockGrid = createDataGridTable(
      "batteries-models-grid",
      [
        { key: "productName", label: "Аккумулятор", width: 320, sortable: true },
        { key: "article", label: "Артикул", width: 140, sortable: true },
        { key: "physicalStock", label: "Остаток", width: 100, sortable: true },
        { key: "inStockSerials", label: "С серийниками", width: 135, sortable: true },
        { key: "reservedSerials", label: "В резерве", width: 110, sortable: true },
        { key: "withoutSerialStock", label: "Без серийника", width: 135, sortable: true },
        { key: "soldSerials", label: "Продано", width: 105, sortable: true },
        { key: "actions", label: "Действия", width: 205 },
      ],
      "dg-batteries-table",
      {
        sortKey: modelsSortKey,
        sortDirection: modelsSortDir,
        onSort: (key, dir) => {
          modelsSortKey = key;
          modelsSortDir = dir;
          paintModelsTable();
        },
      },
    );
    stockPane.append(stockGrid.tableEl);

    shell.append(sectionTabs.el, toolbar.el, filterChipHost, statusBarEl, feedbackEl, serialsPane, stockPane, contextMenu.el);
    sectionEl.append(shell);
    switchTab("serials");
  };

  const api = {
    setActive(name, options = {}) {
      const isNowActive = name === "batteries";
      active = isNowActive;
      if (active) {
        buildUi();
        if (!options?.skipSectionRefresh && !loading && Date.now() - lastBatteryLoadAt >= 250) {
          void loadData({ silent: rawItems.length > 0 });
        }
      }
    },
    openFilteredByProduct({ productId = "", productName = "" } = {}) {
      onActivate?.();
      buildUi();
      productFilterId = productId || "";
      productFilterName = productName || "";
      statusFilter = "all";
      switchTab("serials");
      void loadData();
    },
  };

  activeInstance = api;
  return api;
}
