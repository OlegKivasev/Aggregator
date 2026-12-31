// ============================================================================
// Supplier Orders Tools: "Выполнить проверку" (Reconciliation)
// and "Добавить из агрегатора" (Import Aggregator Orders into 1C)
// Built strictly on the unified 1C UI Kit (onec-ui-kit.js + documents.css)
// ============================================================================

import {
  money,
  qtyFmt,
  amount,
  localDay,
  formatShortDate,
  node,
  svgIcon,
  ICONS,
  BOX_ICON_PATHS,
  createDataGridTable,
  compareGridValues,
  createToolbarSearch,
  createMoreMenuButton,
  createFormCloseButton,
  createTableSectionTabs,
  createTableToolbar,
  createDocHeaderGroup,
  createContextMenu,
  createSearchableCombobox,
  applyPcRowSelectionClick,
  attachPcSelectAllShortcut,
  positionFloatingDropdown,
  createPickerCreateProductAction,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-31";
import { orderImportPayload, orderDeltaImportPayload } from "./order-copy.js?v=dg-so-2";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { catalogueUrl, openProductCard } from "./product-card.js?v=pcard-redesign-3";
import { openReplacementPickerDialog } from "./nomenclature-replacement-picker-dialog.js?v=repl-picker-2";
import { createCartToast } from "./cart-toast.js";
import { allCompactArticleKeys, compactArticleKey } from "./article-variants.js?v=art-var-2";
import {
  compileHistorySearchQuery,
  matchesHistorySearchQuery,
  prepareHistoryOrderEntry,
} from "./order-history-search.js?v=history-search-2";

function matchesCompactSearchItem(rawQuery, fields, articleValue) {
  const qNorm = String(rawQuery || "").trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
  if (!qNorm) return true;
  const text = fields.filter(Boolean).join(" ").toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
  if (text.includes(qNorm)) return true;
  const qCompact = compactArticleKey(qNorm);
  if (!qCompact) return false;
  const qVariants = allCompactArticleKeys(qNorm);
  const articleKeys = articleValue ? allCompactArticleKeys(articleValue) : [];
  const compactFields = fields.map((f) => compactArticleKey(f || "")).filter(Boolean);
  const haystackCompact = [...articleKeys, ...compactFields].join(" ");
  if (qVariants.some((v) => haystackCompact.includes(v))) return true;
  const terms = qNorm.split(/\s+/).filter(Boolean);
  if (terms.length > 1) {
    return terms.every((term) => {
      if (text.includes(term)) return true;
      const tCompact = compactArticleKey(term);
      if (!tCompact) return true;
      return allCompactArticleKeys(term).some((v) => haystackCompact.includes(v));
    });
  }
  return false;
}

const SUPPLIERS = [
  ["part-kom", "PartKOM"],
  ["armtek", "Armtek"],
  ["forum-auto", "Forum Auto"],
  ["rossko", "Rossko"],
  ["autopiter", "Автопитер"],
];

const SUPPLIER_LABELS = Object.fromEntries(SUPPLIERS);

const RECONCILE_STATUS_LABELS = {
  received: "Частично получено",
  cancelled: "Есть отменённое количество",
  shortage: "Меньше у поставщика",
  extra: "Меньше в 1С",
  ambiguous: "Требует уточнения",
};

async function postJson(url, body, signal) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message || "Не удалось выполнить запрос.");
  return data;
}

function parseLocaleNumber(raw) {
  const cleaned = String(raw ?? "").replace(/\s+/g, "").replace(",", ".");
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : NaN;
}

function createSplitOrderUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

let cachedImportPerformers = null;
let importPerformersPromise = null;

async function loadImportPerformersOnce(signal) {
  if (cachedImportPerformers) return cachedImportPerformers;
  if (!importPerformersPromise) {
    importPerformersPromise = fetch("/api/repairs/performers", { cache: "no-store", signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const items = Array.isArray(data?.items) ? data.items : [];
        if (items.length > 0) cachedImportPerformers = items;
        return items;
      })
      .catch(() => [])
      .finally(() => {
        if (!cachedImportPerformers) importPerformersPromise = null;
      });
  }
  return importPerformersPromise;
}

function importOrderNeedsMechanic(ord) {
  if (!ord) return false;
  if (ord.newWorkOrder && !ord.customerOrderId) return true;
  return Boolean(ord.customerOrderId && ord.customerOrderKind === "workOrder");
}

// ============================================================================
// 1. "Выполнить проверку" (1C АС_ПроверитьЗаказПоставщику)
// ============================================================================
function createReconcileBody({ onRunMeta, onOpenOrder } = {}) {
  const toolbar = node("div", undefined, "dg-modal-toolbar dg-reconcile-tab__controls");
  const fromInput = document.createElement("input");
  fromInput.type = "date";
  fromInput.className = "dg-date-input";
  fromInput.value = localDay(-30);
  fromInput.setAttribute("aria-label", "Период с");
  const toInput = document.createElement("input");
  toInput.type = "date";
  toInput.className = "dg-date-input";
  toInput.value = localDay(1);
  toInput.setAttribute("aria-label", "Период по");

  const fromLabel = node("label", undefined, "dg-inline-date");
  fromLabel.append(node("span", "С", "dg-inline-date__label"), fromInput);
  const toLabel = node("label", undefined, "dg-inline-date");
  toLabel.append(node("span", "По", "dg-inline-date__label"), toInput);

  const presets = node("div", undefined, "dg-presets");
  for (const [days, label] of [[7, "7 дн."], [14, "14 дн."], [30, "30 дн."], [60, "60 дн."]]) {
    const pBtn = node("button", label, "dg-preset");
    pBtn.type = "button";
    pBtn.onclick = () => {
      fromInput.value = localDay(-days);
      toInput.value = localDay(1);
    };
    presets.append(pBtn);
  }

  const runBtn = node("button", undefined, "dg-btn dg-btn--primary");
  runBtn.type = "button";
  runBtn.append(svgIcon(ICONS.checkCircle, "dg-btn__icon"), node("span", "Выполнить проверку"));

  let searchQuery = "";
  let loadedRows = [];
  let sortKey = "";
  let sortDirection = "asc";
  const searchCtrl = createToolbarSearch({
    id: `supplier-orders-reconcile-search-${Math.random().toString(36).slice(2, 8)}`,
    placeholder: "Фильтр по поставщику, артикулу, бренду или товару…",
    ariaLabel: "Фильтр результатов сверки",
    onInput: (val) => {
      searchQuery = String(val || "").trim().toLowerCase();
      renderRows();
    },
    onClear: () => {
      searchQuery = "";
      renderRows();
    },
  });

  toolbar.append(fromLabel, toLabel, presets, runBtn, searchCtrl.el);

  const summaryBar = node("div", undefined, "dg-modal-summary");
  summaryBar.hidden = true;
  const warnBox = node("div", undefined, "dg-reconcile-tab__warnings");
  const body = node("div", undefined, "dg-scroll dg-doc-scroll dg-reconcile-tab__body");
  body.append(node("div", "Выберите период сверки (до 93 дней) и нажмите «Выполнить проверку».", "dg-related-state"));

  let pendingAbort = null;
  let lastData = null;
  let selectedRow = null;
  let selectedTr = null;
  const ctxMenu = createContextMenu();
  const showToast = createCartToast(body);

  async function resolveProductIdForReconcileRow(row) {
    if (!row) return "";
    if (row.productId) return row.productId;
    const article = String(row.article || "").trim();
    if (!article) {
      showToast("У строки нет артикула и идентификатора товара в 1С.", true);
      return "";
    }
    try {
      const params = new URLSearchParams({ article });
      if (row.brand && row.brand !== "—") params.set("brand", String(row.brand).split(" / ")[0].trim());
      const res = await fetch(`/api/nomenclature/lookup-by-part?${params.toString()}`, { cache: "no-store" });
      const payload = await res.json().catch(() => null);
      const foundId = payload?.product?.id || payload?.id || (Array.isArray(payload?.items) && payload.items.length === 1 ? payload.items[0]?.id : "");
      if (!res.ok || !foundId) {
        showToast(payload?.message || "Не удалось однозначно найти товар в 1С. Обновите расширение 1С.", true);
        return "";
      }
      row.productId = foundId;
      return foundId;
    } catch {
      showToast("Не удалось найти товар в 1С.", true);
      return "";
    }
  }

  async function openProductCardForReconcileRow(row, triggerEl) {
    const productId = await resolveProductIdForReconcileRow(row);
    if (!productId) return;
    const product = { id: productId, name: row.title || "", article: row.article || "" };
    void openProductCard(product, triggerEl || document.activeElement, catalogueUrl(product));
  }

  function openSupplierOrderById(orderId) {
    if (!orderId) return;
    if (typeof onOpenOrder === "function") {
      onOpenOrder(orderId);
      return;
    }
    window.dispatchEvent(new CustomEvent("aggregator-open-supplier-order", { detail: { id: orderId } }));
  }

  function formatOrderOptionLabel(order) {
    const num = String(order?.number || "").trim();
    const dt = order?.date ? formatShortDate(order.date) : "";
    if (num && dt) return `Заказ поставщику №${num} от ${dt}`;
    if (num) return `Заказ поставщику №${num}`;
    if (dt) return `Заказ поставщику от ${dt}`;
    return "Заказ поставщику";
  }

  async function openQuickEditForReconcileRow(row) {
    if (!row || !(Number(row.onec) > 0) || !canQuickEditNomenclature()) return;
    const productId = await resolveProductIdForReconcileRow(row);
    if (!productId) return;
    openQuickEditProductDialog(
      {
        id: productId,
        name: row.title || "",
        article: row.article || "",
      },
      {
        onUpdated(updated) {
          if (!updated) return;
          for (const item of loadedRows) {
            if (item === row || (item.productId && item.productId === updated.id)) {
              if (updated.name) item.title = updated.name;
              if (typeof updated.article === "string") item.article = updated.article;
              if (typeof updated.brand === "string") item.brand = updated.brand;
            }
          }
          renderRows();
        },
      },
    );
  }

  function rowSortValue(row, key) {
    if (key === "status") return RECONCILE_STATUS_LABELS[row.status] || "Требует уточнения";
    if (key === "supplier") return row.supplier || "";
    if (key === "article") return row.article || "";
    if (key === "brand") return row.brand || "";
    if (key === "title") return row.title || "";
    if (key === "onec") return Number(row.onec ?? 0);
    if (key === "remote") return Number(row.confirmed ?? 0);
    if (key === "cancelled") return Number(row.cancelled ?? 0);
    if (key === "reason") return row.reason || "";
    return "";
  }

  function renderRows() {
    if (!lastData) return;
    if (!loadedRows.length) {
      const okMsg = !(lastData.sources || []).length
        ? "Нет поставщиков с настроенным соответствием и доступной историей."
        : lastData.sourcesRead === 0
          ? "Не удалось получить данные поставщиков для сверки."
          : (lastData.warnings || []).length
            ? "В полученных данных расхождений нет (сверка неполная)."
            : "Расхождений между 1С и поставщиками не обнаружено.";
      body.replaceChildren(node("div", okMsg, "dg-related-state"));
      return;
    }

    const filtered = searchQuery
      ? loadedRows.filter((row) => {
          const statusLabel = RECONCILE_STATUS_LABELS[row.status] || "Требует уточнения";
          return matchesCompactSearchItem(
            searchQuery,
            [statusLabel, row.supplier, row.article, row.brand, row.title, row.reason],
            row.article,
          );
        })
      : loadedRows;

    if (!filtered.length) {
      body.replaceChildren(node("div", "По фильтру расхождений не найдено.", "dg-related-state"));
      return;
    }

    const sorted = sortKey
      ? [...filtered].sort((a, b) => compareGridValues(rowSortValue(a, sortKey), rowSortValue(b, sortKey), sortDirection))
      : filtered;

    const { tableEl, tbody } = createDataGridTable("supplier-orders-reconcile", [
      { key: "status", label: "Результат", width: 170, sortable: true },
      { key: "supplier", label: "Поставщик", width: 175, sortable: true },
      { key: "article", label: "Артикул", width: 126, sortable: true },
      { key: "brand", label: "Бренд", width: 112, sortable: true },
      { key: "title", label: "Товар", sortable: true },
      { key: "onec", label: "В 1С", width: 74, align: "right", sortable: true },
      { key: "remote", label: "У пост.", width: 84, align: "right", sortable: true },
      { key: "cancelled", label: "Отм.", width: 70, align: "right", sortable: true },
      { key: "reason", label: "Пояснение", width: 240, sortable: true },
    ], "", {
      sortKey,
      sortDirection,
      onSort(nextKey, nextDir) {
        sortKey = nextKey;
        sortDirection = nextDir;
        renderRows();
      },
    });
    const frag = document.createDocumentFragment();
    selectedTr = null;
    for (const row of sorted) {
      const canEditRow = Number(row.onec) > 0 && canQuickEditNomenclature();
      const tr = node("tr", undefined, `dg-reconcile-row${row.highlight === "cancelled" ? " is-cancelled" : ""}${row === selectedRow ? " is-selected" : ""}`);
      if (row === selectedRow) selectedTr = tr;
      if (canEditRow) {
        tr.style.cursor = "pointer";
        tr.title = "Двойной клик, F2 или ПКМ — быстрое изменение товара (наименование, бренд, категория)";
      }
      const statusLabel = RECONCILE_STATUS_LABELS[row.status] || "Требует уточнения";
      const remoteQty = row.possible > row.confirmed
        ? `${qtyFmt.format(row.confirmed)}–${qtyFmt.format(row.possible)}`
        : qtyFmt.format(row.confirmed ?? 0);
      const cells = [
        [statusLabel, ""],
        [row.supplier || "—", ""],
        [row.article || "—", ""],
        [row.brand || "—", ""],
        [row.title || "—", ""],
        [qtyFmt.format(row.onec ?? 0), "dg-align-right"],
        [remoteQty, "dg-align-right"],
        [qtyFmt.format(row.cancelled ?? 0), "dg-align-right"],
        [row.reason || "", ""],
      ];
      for (const [txt, cls] of cells) {
        const td = node("td", txt, cls);
        td.title = txt;
        tr.append(td);
      }
      tr.addEventListener("click", () => {
        if (selectedTr && selectedTr !== tr) selectedTr.classList.remove("is-selected");
        selectedRow = row;
        selectedTr = tr;
        tr.classList.add("is-selected");
      });
      if (canEditRow) {
        tr.addEventListener("dblclick", () => {
          void openQuickEditForReconcileRow(row);
        });
      }
      tr.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        if (selectedTr && selectedTr !== tr) selectedTr.classList.remove("is-selected");
        selectedRow = row;
        selectedTr = tr;
        tr.classList.add("is-selected");
        const menuItems = [];
        const hasOnecRow = Number(row.onec) > 0;
        const canOpenProduct = Boolean(row.productId || (hasOnecRow && row.article));
        const rowOrders = Array.isArray(row.orders) ? row.orders.filter((o) => o && o.id) : [];
        if (canOpenProduct || rowOrders.length > 0 || hasOnecRow) {
          const openChildren = [
            {
              label: "Карточка номенклатуры",
              icon: BOX_ICON_PATHS,
              disabled: !canOpenProduct,
              dataAttr: { reconcileAction: "open-product" },
              run: () => void openProductCardForReconcileRow(row, tr),
            },
          ];
          if (rowOrders.length === 1) {
            const ord = rowOrders[0];
            openChildren.push({
              label: formatOrderOptionLabel(ord),
              icon: ICONS.openDoc,
              dataAttr: { reconcileAction: "open-order", orderId: ord.id },
              run: () => openSupplierOrderById(ord.id),
            });
          } else if (rowOrders.length > 1) {
            openChildren.push({ divider: true });
            for (const ord of rowOrders) {
              openChildren.push({
                label: formatOrderOptionLabel(ord),
                icon: ICONS.openDoc,
                dataAttr: { reconcileAction: "open-order", orderId: ord.id },
                run: () => openSupplierOrderById(ord.id),
              });
            }
          } else {
            openChildren.push({
              label: "Заказ поставщику",
              icon: ICONS.openDoc,
              disabled: true,
              dataAttr: { reconcileAction: "open-order" },
            });
          }
          menuItems.push({
            label: "Открыть",
            icon: ICONS.openDoc,
            submenuName: "reconcile-open",
            dataAttr: { reconcileAction: "open-menu" },
            children: openChildren,
          });
        }
        if (canEditRow) {
          menuItems.push({
            label: "Изменить товар (быстро)",
            icon: ICONS.edit,
            kbd: "F2",
            run: () => void openQuickEditForReconcileRow(row),
          });
        }
        if (row.article) {
          if (menuItems.length) menuItems.push({ divider: true });
          menuItems.push({
            label: "Копировать артикул",
            icon: ICONS.copy,
            run: () => {
              navigator.clipboard?.writeText(row.article).then(
                () => showToast(`Артикул «${row.article}» скопирован.`),
                () => showToast("Не удалось скопировать артикул.", true),
              );
            },
          });
        }
        if (menuItems.length) ctxMenu.open(event, menuItems);
      });
      frag.append(tr);
    }
    tbody.append(frag);
    body.replaceChildren(tableEl);
  }

  const onReconcileKeyDown = (event) => {
    if (event.key !== "F2" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!body.isConnected || body.closest("[hidden]")) return;
    if (document.querySelector(".nomenclature-quick-edit-dialog[open], .dg-confirm-dialog[open]")) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (selectedRow && Number(selectedRow.onec) > 0 && canQuickEditNomenclature()) {
      event.preventDefault();
      void openQuickEditForReconcileRow(selectedRow);
    }
  };
  const onDocumentMouseDown = (event) => {
    if (ctxMenu.isOpen() && !ctxMenu.el.contains(event.target)) ctxMenu.close();
  };
  const onBodyScroll = () => {
    if (ctxMenu.isOpen()) ctxMenu.close();
  };
  document.addEventListener("mousedown", onDocumentMouseDown);
  body.addEventListener("scroll", onBodyScroll, { passive: true });
  document.addEventListener("keydown", onReconcileKeyDown);

  const runCheck = async () => {
    pendingAbort?.abort();
    const ctrl = pendingAbort = new AbortController();
    runBtn.disabled = true;
    lastData = null;
    loadedRows = [];
    summaryBar.hidden = true;
    warnBox.replaceChildren();
    body.replaceChildren(node("div", "Загружаем незавершённые заказы из 1С и сверяем с историей поставщиков…", "dg-related-state"));
    try {
      const data = await postJson("/api/purchasing/supplier-orders/reconcile", {
        from: fromInput.value,
        to: toInput.value,
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;

      lastData = data;
      loadedRows = Array.isArray(data.rows) ? data.rows : [];
      summaryBar.hidden = false;
      summaryBar.replaceChildren(
        node("span", `Незавершённых заказов в 1С: ${data.documentCount ?? 0}`),
        node("span", `Период: ${formatShortDate(data.from)} — ${formatShortDate(data.to)}`),
        node("span", `Поставщики: ${(data.sources || []).join(", ") || "нет привязанных"}`),
        node("span", `Расхождений: ${loadedRows.length}`),
      );

      for (const w of data.warnings || []) {
        warnBox.append(node("div", w, "dg-modal-warn"));
      }
      renderRows();
      onRunMeta?.({ count: loadedRows.length, from: data.from, to: data.to });
    } catch (error) {
      if (!ctrl.signal.aborted) {
        body.replaceChildren(node("div", error?.message || "Не удалось выполнить сверку.", "dg-related-state is-error"));
      }
    } finally {
      if (pendingAbort === ctrl) pendingAbort = null;
      runBtn.disabled = false;
    }
  };

  runBtn.onclick = () => void runCheck();

  return {
    toolbar,
    summaryBar,
    warnBox,
    body,
    ctxMenuEl: ctxMenu.el,
    runCheck,
    abort() {
      pendingAbort?.abort();
      pendingAbort = null;
      ctxMenu.close();
      document.removeEventListener("mousedown", onDocumentMouseDown);
      body.removeEventListener("scroll", onBodyScroll);
      document.removeEventListener("keydown", onReconcileKeyDown);
    },
  };
}

export function createSupplierOrderReconcileTab({ tabKey, onBackToList, onCloseTab, onMetaChanged, onOpenOrder } = {}) {
  const form = node("div", undefined, "dg-shell dg-supplier-order-form dg-reconcile-tab");

  const headerBar = node("header", undefined, "dg-toolbar");
  const leftGroup = node("div", undefined, "dg-toolbar__left");
  const rightGroup = node("div", undefined, "dg-toolbar__right");

  const backBtn = node("button", undefined, "dg-btn dg-btn--ghost");
  backBtn.type = "button";
  backBtn.append(svgIcon(["M10.5 3.5 5.5 8l5 4.5"], "dg-btn__icon"), node("span", "К списку"));
  backBtn.addEventListener("click", () => onBackToList?.());

  const titleEl = node("h3", "Сверка заказов поставщикам", "dg-doc-title");
  leftGroup.append(backBtn, titleEl);

  const closeBtn = createFormCloseButton({
    title: "Закрыть сверку",
    ariaLabel: "Закрыть сверку заказов поставщикам",
    onClick: () => onCloseTab?.(true),
  });
  rightGroup.append(closeBtn);
  headerBar.append(leftGroup, rightGroup);

  let subtitle = "Сверка с поставщиками";
  const reconcile = createReconcileBody({
    onRunMeta({ count }) {
      subtitle = count > 0 ? `Расхождений: ${count}` : "Расхождений нет";
      onMetaChanged?.();
    },
    onOpenOrder,
  });

  form.append(headerBar, reconcile.toolbar, reconcile.summaryBar, reconcile.warnBox, reconcile.body, reconcile.ctxMenuEl);
  void reconcile.runCheck();

  return {
    key: tabKey,
    form,
    getId: () => tabKey,
    isDirty: () => false,
    getMeta() {
      return {
        key: tabKey,
        id: tabKey,
        title: "Сверка заказов поставщикам",
        subtitle,
        isDirty: false,
        posted: false,
      };
    },
    activate() {},
    deactivate() {},
    runCheck: reconcile.runCheck,
    destroy() {
      reconcile.abort();
    },
  };
}

export function openSupplierOrderReconcileDialog() {
  const dialog = node("dialog", undefined, "dg-confirm-dialog dg-reconcile-dialog");
  const head = node("header", undefined, "dg-confirm-dialog__head");
  const closeBtn = node("button", "×", "dg-confirm-dialog__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  head.append(node("h3", "Сверка заказов поставщикам", "dg-confirm-dialog__title"), closeBtn);

  const reconcile = createReconcileBody();
  reconcile.body.className = "dg-modal-body";

  const actions = node("footer", undefined, "dg-confirm-dialog__actions");
  const closeFootBtn = node("button", "Закрыть", "dg-btn dg-btn--outline");
  closeFootBtn.type = "button";
  actions.append(closeFootBtn);

  const finish = () => {
    reconcile.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  closeBtn.onclick = finish;
  closeFootBtn.onclick = finish;
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });

  dialog.append(head, reconcile.toolbar, reconcile.summaryBar, reconcile.warnBox, reconcile.body, actions, reconcile.ctxMenuEl);
  document.body.append(dialog);
  dialog.showModal();
  void reconcile.runCheck();
}

// ============================================================================
// Shared UI Kit Lookup Picker for Import Step 2 (Организация / Склад / З-Н / З-П)
// ============================================================================
function createImportLookupPicker({
  field,
  valueId = "",
  valueName = "",
  placeholder = "Найти в 1С…",
  ariaLabel = "",
  clearable = false,
  findPlannedNewWorkOrder = null,
  onPick,
}) {
  const wrap = node("div", undefined, "doc-picker dg-import-picker");
  const input = document.createElement("input");
  input.type = "search";
  input.className = "dg-import-picker__input";
  input.value = valueName || "";
  input.placeholder = placeholder;
  input.autocomplete = "off";
  input.maxLength = 100;
  if (ariaLabel) input.setAttribute("aria-label", ariaLabel);

  const clearBtn = node("button", "×", "dg-import-picker__clear");
  clearBtn.type = "button";
  clearBtn.setAttribute("aria-label", "Очистить поле");
  clearBtn.hidden = !clearable || !input.value;

  const list = node("div", undefined, "doc-choices");
  list.hidden = true;

  let curId = valueId || "";
  let curName = valueName || "";
  let timer = null;
  let pending = null;

  const syncClear = () => {
    clearBtn.hidden = !clearable || (!input.value && !curId);
  };

  const choose = (item) => {
    clearTimeout(timer);
    pending?.abort();
    list.hidden = true;
    curId = item?.id || "";
    curName = item?.name || "";
    input.value = curName;
    syncClear();
    onPick?.({
      id: curId,
      name: curName,
      orderKind: item?.orderKind || "",
      contractId: item?.contractId || "",
      responsibleId: item?.responsibleId || "",
      responsibleName: item?.responsibleName || "",
    });
  };

  const search = async () => {
    clearTimeout(timer);
    pending?.abort();
    if (!wrap.isConnected) return;
    const ctrl = pending = new AbortController();
    list.hidden = false;
    list.replaceChildren(node("div", "Поиск в 1С…", "dg-picker-empty"));
    positionFloatingDropdown(list, input, { minWidth: 320, maxWidth: 560, preferredMaxHeight: 280 });
    try {
      const typed = input.value.trim();
      const query = curId && typed === curName ? "" : typed;
      const data = await postJson("/api/purchasing/documents", {
        operation: "lookup",
        field,
        partyId: "",
        query,
        date: `${localDay(0)}T00:00:00`,
        barcode: false,
      }, ctrl.signal);
      if (ctrl.signal.aborted || !wrap.isConnected) return;
      const items = Array.isArray(data?.items) ? data.items : [];
      if (!items.length) {
        list.replaceChildren(node("div", "Ничего не найдено", "dg-picker-empty"));
      } else {
        const frag = document.createDocumentFragment();
        const plannedTop = [];
        const restBtns = [];
        for (const it of items) {
          if (field === "supplierOrderId" && it.orderKind === "newWorkOrder") {
            const planned = typeof findPlannedNewWorkOrder === "function"
              ? findPlannedNewWorkOrder(it.id, it.contractId || "")
              : null;
            const btn = node("button", undefined, "btn dg-picker-option dg-picker-option--new-wo");
            btn.type = "button";
            const main = node("span", undefined, "dg-picker-option__main");
            main.append(
              node("span", it.name, "dg-picker-option__name"),
              node(
                "span",
                planned
                  ? `Будет привязан к создаваемому заказ-наряду из заказа № ${planned.orderNum}`
                  : "Будет создан новый заказ-наряд автоматически",
                "dg-picker-option__meta",
              ),
            );
            btn.append(
              main,
              node(
                "span",
                planned ? `З-Н из заказа № ${planned.orderNum}` : "+ Новый З-Н",
                "dg-picker-new-wo-badge",
              ),
            );
            btn.onmousedown = (e) => e.preventDefault();
            btn.onclick = () => choose(planned
              ? {
                ...it,
                responsibleId: planned.performerId || "",
                responsibleName: planned.performerName || "",
              }
              : it);
            if (planned) plannedTop.push(btn);
            else restBtns.push(btn);
          } else {
            const btn = node("button", it.name, "btn dg-picker-option");
            btn.type = "button";
            btn.onmousedown = (e) => e.preventDefault();
            btn.onclick = () => choose(it);
            restBtns.push(btn);
          }
        }
        frag.append(...plannedTop, ...restBtns);
        list.replaceChildren(frag);
      }
      positionFloatingDropdown(list, input, { minWidth: 320, maxWidth: 560, preferredMaxHeight: 280 });
    } catch (err) {
      if (!ctrl.signal.aborted) {
        list.replaceChildren(node("div", err?.message || "Ошибка поиска в 1С", "dg-picker-empty"));
      }
    }
  };

  input.onfocus = () => {
    input.select();
    void search();
  };
  input.oninput = () => {
    if (curId && input.value !== curName) {
      curId = "";
      curName = "";
      onPick?.({ id: "", name: "" });
    }
    syncClear();
    clearTimeout(timer);
    timer = setTimeout(() => void search(), 220);
  };
  input.onkeydown = (e) => {
    if (e.key === "Escape" && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      list.hidden = true;
    } else if (e.key === "Enter" && !list.hidden) {
      e.preventDefault();
      list.querySelector("button.dg-picker-option")?.click();
    }
  };
  clearBtn.onmousedown = (e) => e.preventDefault();
  clearBtn.onclick = () => {
    choose({ id: "", name: "" });
    input.focus();
  };
  list.onmousedown = (e) => e.preventDefault();
  wrap.onfocusout = (e) => {
    if (!wrap.contains(e.relatedTarget)) {
      clearTimeout(timer);
      pending?.abort();
      list.hidden = true;
      if (!clearable && !curId && valueId) {
        curId = valueId;
        curName = valueName;
        input.value = valueName;
      } else if (curId) {
        input.value = curName;
      }
      syncClear();
    }
  };

  wrap.append(input, clearBtn, list);
  return {
    el: wrap,
    input,
    destroy() {
      clearTimeout(timer);
      pending?.abort();
    },
  };
}

// ============================================================================
// 2. "Добавить из агрегатора" (1C АС_ИмпортЗаказаПоставщику on Unified UI Kit)
// ============================================================================
export function openImportFromAggregatorDialog({ onImported, initialOrders = null } = {}) {
  const directMode = Array.isArray(initialOrders) && initialOrders.length > 0;
  const dialog = node("dialog", undefined, "dg-confirm-dialog dg-import-dialog");

  const head = node("header", undefined, "dg-confirm-dialog__head");
  const titleEl = node("h3", "Добавить заказы из агрегатора в 1С", "dg-confirm-dialog__title");
  const closeBtn = node("button", "×", "dg-confirm-dialog__close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Закрыть");
  head.append(titleEl, closeBtn);

  // --- Step 1: Supplier Folder Tabs (matching "История заказов" + JSON tab) ---
  const tabsBar = node("nav", undefined, "dg-tabs dg-import-supplier-tabs");
  tabsBar.setAttribute("role", "tablist");
  tabsBar.setAttribute("aria-label", "Поставщики и источники импорта");

  // --- Step 1: Unified Filter & Search Bar ---
  const filterToolbar = node("div", undefined, "dg-panel-toolbar dg-import-toolbar");
  const filterLeft = node("div", undefined, "dg-panel-toolbar__left dg-import-toolbar__left");
  const filterRight = node("div", undefined, "dg-panel-toolbar__right dg-import-toolbar__right");

  const statusSeg = node("div", undefined, "dg-segmented");
  statusSeg.setAttribute("role", "group");
  statusSeg.setAttribute("aria-label", "Статус переноса в 1С");
  const statusBtns = [];
  for (const [val, label] of [["new", "Только новые"], ["all", "Все"]]) {
    const btn = node("button", label, "dg-segmented__btn");
    btn.type = "button";
    btn.dataset.value = val;
    btn.setAttribute("aria-pressed", String(val === "new"));
    btn.classList.toggle("is-active", val === "new");
    statusBtns.push(btn);
    statusSeg.append(btn);
  }

  const presetsRow = node("div", undefined, "dg-presets dg-import-presets");
  const presetDefs = [
    { id: "today", label: "Сегодня", days: 0 },
    { id: "7", label: "7 дн.", days: 6 },
    { id: "14", label: "14 дн.", days: 13 },
    { id: "30", label: "30 дн.", days: 29 },
    { id: "all", label: "Всё", days: null },
  ];
  const presetBtns = new Map();
  for (const def of presetDefs) {
    const btn = node("button", def.label, "dg-preset");
    btn.type = "button";
    btn.dataset.dgPreset = def.id;
    presetBtns.set(def.id, btn);
    presetsRow.append(btn);
  }

  const fromInput = document.createElement("input");
  fromInput.type = "date";
  fromInput.className = "dg-date-input";
  fromInput.setAttribute("aria-label", "Период с");
  const toInput = document.createElement("input");
  toInput.type = "date";
  toInput.className = "dg-date-input";
  toInput.setAttribute("aria-label", "Период по");
  const fromWrap = node("label", undefined, "dg-inline-date");
  fromWrap.append(node("span", "С", "dg-inline-date__label"), fromInput);
  const toWrap = node("label", undefined, "dg-inline-date");
  toWrap.append(node("span", "По", "dg-inline-date__label"), toInput);

  filterLeft.append(statusSeg, presetsRow, fromWrap, toWrap);

  const searchCtrl = createToolbarSearch({
    placeholder: "Номер, артикул, бренд, товар…",
    ariaLabel: "Поиск по заказам и товарам",
    onInput: (val) => {
      const f = tabFilters.get(activeTab);
      if (f) f.query = val;
      if (step === "select" && activeTab !== "json") renderSelectTable();
    },
    onClear: () => {
      const f = tabFilters.get(activeTab);
      if (f) f.query = "";
      if (step === "select" && activeTab !== "json") renderSelectTable();
    },
  });
  const moreBtn = createMoreMenuButton({
    refreshLabel: "Обновить историю",
    onRefresh: () => void loadActiveTab(true),
  });
  filterRight.append(searchCtrl.el, moreBtn);
  filterToolbar.append(filterLeft, filterRight);

  const banner = node("div", "", "dg-banner");
  const body = node("div", undefined, "dg-modal-body dg-import-body");

  // --- Unified Footer (Left: selection summary / back | Right: Cancel + Primary CTA) ---
  const footer = node("footer", undefined, "dg-footer dg-import-footer");
  const footerLeft = node("div", undefined, "dg-footer__left");
  const countLabel = node("span", "", "dg-footer__count");
  const selChip = node("span", undefined, "dg-footer__sel");
  selChip.hidden = true;
  const selCountText = node("span");
  const selClearBtn = node("button", "Снять", "dg-footer__sel-clear");
  selClearBtn.type = "button";
  selChip.append(selCountText, selClearBtn);
  const backBtn = node("button", "← Назад к выбору", "dg-btn dg-btn--outline");
  backBtn.type = "button";
  backBtn.hidden = true;
  footerLeft.append(backBtn, countLabel, selChip);

  const footerRight = node("div", undefined, "dg-footer__right");
  const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
  cancelBtn.type = "button";
  const primaryBtn = node("button", "Подобрать товары в 1С", "dg-btn dg-btn--primary");
  primaryBtn.type = "button";
  primaryBtn.disabled = true;
  footerRight.append(cancelBtn, primaryBtn);
  footer.append(footerLeft, footerRight);

  // --- Dialog State ---
  let step = "select"; // "select" | "preview"
  let activeTab = "part-kom"; // supplier id | "all" | "json"
  let statusFilter = "new"; // "new" | "all"
  let selectSortKey = "date";
  let selectSortDir = "desc";
  let mappingsBySupplier = new Map(); // supplier -> { supplier, id, name }
  const supplierCache = new Map(); // supplier -> { periodKey, entries, loading, error, controller }
  const selectedEntries = new Map(); // key (payload.id) -> entry
  let jsonDraft = "";

  let preparedOrders = [];
  let previewOrderIndex = 0;
  let previewRowSearch = "";
  let previewCleanups = [];
  let pendingAbort = null;
  let initAbort = null;
  let checkExistingAbort = null;
  let lastOnecCheckKey = "";

  const defaultTabFilter = (tabId) => {
    if (tabId === "armtek" || tabId === "autopiter") {
      return { from: localDay(-29), to: localDay(0), query: "" };
    }
    if (tabId === "all") {
      return { from: localDay(-13), to: localDay(0), query: "" };
    }
    return { from: "", to: "", query: "" };
  };
  const tabFilters = new Map([
    ...SUPPLIERS.map(([id]) => [id, defaultTabFilter(id)]),
    ["all", defaultTabFilter("all")],
  ]);

  const setBanner = (msg, tone = "") => {
    banner.textContent = msg || "";
    if (tone) banner.dataset.tone = tone;
    else delete banner.dataset.tone;
  };

  const cleanupPreview = () => {
    for (const fn of previewCleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    previewCleanups = [];
  };

  const finish = () => {
    initAbort?.abort();
    pendingAbort?.abort();
    checkExistingAbort?.abort();
    for (const st of supplierCache.values()) st.controller?.abort();
    cleanupPreview();
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  closeBtn.onclick = finish;
  cancelBtn.onclick = finish;
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });

  const orderTotalSum = (ord) => amount((ord.items || []).reduce((acc, it) => (
    acc + amount((Number(it.price) || 0) * (Number(it.quantity) || 0))
  ), 0));

  const formatOrderItemsPreview = (order) => {
    const items = Array.isArray(order?.items) ? order.items : [];
    const shown = items.slice(0, 2).map((it) => {
      const part = [it.brand, it.article].filter(Boolean).join(" ");
      const title = it.title ? ` — ${it.title}` : "";
      const text = `${part}${title}`.trim();
      const short = text.length > 58 ? `${text.slice(0, 57)}…` : text;
      return `${short} (${qtyFmt.format(it.quantity)} шт.)`;
    }).join("; ");
    return items.length > 2 ? `${shown} + ещё ${items.length - 2}` : shown;
  };

  const formatOrderItemsTooltip = (order) => (order?.items || []).map((it) => (
    `${[it.brand, it.article].filter(Boolean).join(" ")} · ${it.title || "Без названия"} — ${qtyFmt.format(it.quantity)} шт. × ${it.price !== null && it.price !== undefined ? `${money.format(it.price)} ₽` : "—"}`
  )).join("\n");

  const getTabSelectedCount = (tabId) => {
    if (tabId === "all") return selectedEntries.size;
    let n = 0;
    for (const entry of selectedEntries.values()) {
      if (entry.supplier === tabId) n += 1;
    }
    return n;
  };

  const renderTabsBar = () => {
    const frag = document.createDocumentFragment();
    const views = [...SUPPLIERS, ["all", "Все поставщики"]];
    for (const [id, label] of views) {
      const isMapped = id === "all" ? mappingsBySupplier.size > 0 : mappingsBySupplier.has(id);
      const btn = node("button", undefined, `dg-tab${!isMapped ? " is-disabled" : ""}`);
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.dataset.importTab = id;
      btn.setAttribute("aria-pressed", String(activeTab === id));
      btn.setAttribute("aria-selected", String(activeTab === id));
      btn.disabled = !isMapped;
      if (!isMapped) {
        btn.title = id === "all"
          ? "Привяжите хотя бы одного поставщика к контрагенту 1С"
          : "Привяжите этого поставщика к контрагенту 1С в настройках";
      }
      btn.append(node("span", label));
      const selN = getTabSelectedCount(id);
      if (selN > 0 && id !== "all") {
        btn.append(node("span", String(selN), "dg-import-tab-count"));
      }
      btn.onclick = () => {
        if (activeTab === id) return;
        activeTab = id;
        setBanner("");
        syncStep1Controls();
        void loadActiveTab(false);
      };
      frag.append(btn);
    }

    const spacer = node("div", undefined, "dg-import-tabs-spacer");
    const jsonBtn = node("button", undefined, "dg-tab dg-import-json-tab");
    jsonBtn.type = "button";
    jsonBtn.setAttribute("role", "tab");
    jsonBtn.dataset.importTab = "json";
    jsonBtn.setAttribute("aria-pressed", String(activeTab === "json"));
    jsonBtn.setAttribute("aria-selected", String(activeTab === "json"));
    jsonBtn.append(svgIcon(ICONS.paste, "dg-tab__icon"), node("span", "JSON из буфера"));
    jsonBtn.onclick = () => {
      if (activeTab === "json") return;
      activeTab = "json";
      setBanner("");
      syncStep1Controls();
      renderJsonStep();
    };
    frag.append(spacer, jsonBtn);
    tabsBar.replaceChildren(frag);
  };

  const syncPresetHighlight = () => {
    const f = tabFilters.get(activeTab);
    if (!f) return;
    const today = localDay(0);
    let matched = "";
    if (!f.from && !f.to) matched = "all";
    else if (f.from === today && f.to === today) matched = "today";
    else if (f.from === localDay(-6) && f.to === today) matched = "7";
    else if (f.from === localDay(-13) && f.to === today) matched = "14";
    else if (f.from === localDay(-29) && f.to === today) matched = "30";
    for (const [id, btn] of presetBtns) {
      const on = id === matched;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-pressed", String(on));
    }
  };

  const syncStep1Controls = () => {
    tabsBar.hidden = false;
    filterToolbar.hidden = activeTab === "json";
    backBtn.hidden = true;
    titleEl.textContent = "Добавить заказы из агрегатора в 1С";
    renderTabsBar();

    if (activeTab !== "json") {
      const f = tabFilters.get(activeTab) || defaultTabFilter(activeTab);
      fromInput.value = f.from;
      toInput.value = f.to;
      searchCtrl.setValue(f.query);
      for (const btn of statusBtns) {
        const on = btn.dataset.value === statusFilter;
        btn.classList.toggle("is-active", on);
        btn.setAttribute("aria-pressed", String(on));
      }
      syncPresetHighlight();
    }
    syncStep1Footer();
  };

  const syncStep1Footer = (shownCount = null) => {
    if (step !== "select") return;
    if (activeTab === "json") {
      countLabel.textContent = "Режим вставки JSON из буфера";
      selChip.hidden = true;
      primaryBtn.disabled = !jsonDraft.trim();
      primaryBtn.textContent = "Подобрать товары в 1С";
      return;
    }
    if (shownCount !== null) {
      countLabel.textContent = `Показано заказов: ${shownCount.toLocaleString("ru-RU")}`;
    }
    const selCount = selectedEntries.size;
    if (selCount > 0) {
      let totalSum = 0;
      for (const e of selectedEntries.values()) totalSum += e.sum;
      selChip.hidden = false;
      selCountText.textContent = `Выбрано: ${selCount} · ${money.format(totalSum)} ₽`;
      primaryBtn.disabled = false;
      primaryBtn.textContent = `Подобрать товары в 1С (${selCount})`;
    } else {
      selChip.hidden = true;
      primaryBtn.disabled = true;
      primaryBtn.textContent = "Подобрать товары в 1С";
    }
    renderTabsBar();
  };

  const activeOrderItems = (order) => {
    const out = [];
    const items = order?.items || [];
    for (let idx = 0; idx < items.length; idx += 1) {
      const it = items[idx];
      if (!it || it.fulfillment === "cancelled" || it.fulfillment === "returned") continue;
      const totalQty = Number(it.quantity) || 0;
      const excluded = (Number(it.cancelledQuantity) || 0) + (Number(it.returnedQuantity) || 0);
      const activeQty = Math.max(0, totalQty - excluded);
      if (activeQty > 1e-8) {
        out.push({ article: it.article || "", brand: it.brand || "", quantity: activeQty, _sourceIndex: idx });
      }
    }
    return out;
  };

  const applyPartialStatusToEntry = (entry, partialSummary) => {
    if (!partialSummary || !Array.isArray(partialSummary.remainingItems) || !partialSummary.remainingItems.length) {
      entry.partial = false;
      entry.partialInfo = null;
      return;
    }
    const mappedRemaining = [];
    const previewItems = [];
    let deltaSum = 0;
    for (const rem of partialSummary.remainingItems) {
      const activeItem = entry.activeItems[rem.index];
      if (!activeItem) continue;
      const origItem = entry.order.items[activeItem._sourceIndex];
      if (!origItem) continue;
      mappedRemaining.push({ index: activeItem._sourceIndex, quantity: rem.quantity });
      previewItems.push({ ...origItem, quantity: rem.quantity });
      deltaSum += (Number(origItem.price) || 0) * (Number(rem.quantity) || 0);
    }
    if (!mappedRemaining.length) {
      entry.partial = false;
      entry.partialInfo = null;
      return;
    }
    entry.imported = false;
    entry.matchedInOnec = false;
    entry.partial = true;
    entry.partialInfo = {
      remainingItems: mappedRemaining,
      importedItemsCount: Number(partialSummary.importedItemsCount) || 0,
    };
    entry.sum = amount(deltaSum);
    entry.previewText = formatOrderItemsPreview({ items: previewItems });
    entry.previewTooltip = `Новые позиции (+${mappedRemaining.length}, уже в 1С: ${entry.partialInfo.importedItemsCount}):\n${formatOrderItemsTooltip({ items: previewItems })}`;
  };

  const checkRegistryImportedChunked = async (entries, signal) => {
    const importedSet = new Set();
    const partialMap = new Map();
    const chunkSize = 200;
    for (let i = 0; i < entries.length; i += chunkSize) {
      const slice = entries.slice(i, i + chunkSize);
      const chk = await postJson(
        "/api/order-history/imported-orders/check",
        {
          orders: slice.map((e) => ({
            id: e.key,
            items: e.activeItems.map(({ article, brand, quantity }) => ({ article, brand, quantity })),
          })),
        },
        signal,
      ).catch(() => null);
      if (Array.isArray(chk?.importedIds)) {
        for (const id of chk.importedIds) importedSet.add(String(id).toLowerCase());
      }
      if (Array.isArray(chk?.partialOrders)) {
        for (const p of chk.partialOrders) {
          if (p && typeof p.id === "string" && Array.isArray(p.remainingItems) && p.remainingItems.length > 0) {
            partialMap.set(p.id.toLowerCase(), p);
          }
        }
      }
    }
    return { importedSet, partialMap };
  };

  const shiftIsoDay = (isoDay, deltaDays) => {
    const ms = Date.parse(`${isoDay}T00:00:00Z`);
    if (!Number.isFinite(ms)) return isoDay;
    return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
  };

  const syncExistingOrdersWithOnec = async (force = false) => {
    if (step !== "select" || activeTab === "json") return;
    const f = tabFilters.get(activeTab) || defaultTabFilter(activeTab);
    const pool = [];
    if (activeTab === "all") {
      for (const [id] of SUPPLIERS) {
        const st = supplierCache.get(id);
        if (st?.entries?.length) pool.push(...st.entries);
      }
    } else {
      const st = supplierCache.get(activeTab);
      if (st?.entries?.length) pool.push(...st.entries);
    }
    const today = localDay(0);
    const minWindowDay = shiftIsoDay(today, -90);
    const rawFrom = f.from || shiftIsoDay(today, -30);
    const rawTo = f.to || today;
    const fromDay = shiftIsoDay(rawFrom, -2) < minWindowDay ? minWindowDay : shiftIsoDay(rawFrom, -2);
    const toDay = shiftIsoDay(rawTo, 1);
    const diffDays = Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000);
    const clampedFrom = diffDays > 92 ? shiftIsoDay(toDay, -92) : fromDay;

    const candidates = pool.filter((e) => !e.cancelled && e.activeItems.length > 0 && (!e.orderDay || (e.orderDay >= clampedFrom && e.orderDay <= toDay)));
    if (!candidates.length) return;
    const key = `${clampedFrom}|${toDay}|${candidates.map((e) => e.key).sort().join(",")}`;
    if (!force && key === lastOnecCheckKey) return;
    lastOnecCheckKey = key;

    checkExistingAbort?.abort();
    const ctrl = checkExistingAbort = new AbortController();
    try {
      const res = await postJson(
        "/api/purchasing/supplier-orders/import/check-existing",
        {
          from: clampedFrom,
          to: toDay,
          orders: candidates.slice(0, 1000).map((e) => ({
            id: e.key,
            counterpartyId: e.counterpartyId,
            date: e.orderDay || "",
            items: e.activeItems.map(({ article, brand, quantity }) => ({ article, brand, quantity })),
          })),
        },
        ctrl.signal,
      );
      if (ctrl.signal.aborted || checkExistingAbort !== ctrl) return;
      const importedSet = new Set((Array.isArray(res?.importedIds) ? res.importedIds : []).map((id) => String(id).toLowerCase()));
      const onecSet = new Set((Array.isArray(res?.matchedInOnecIds) ? res.matchedInOnecIds : []).map((id) => String(id).toLowerCase()));
      const partialMap = new Map();
      for (const p of Array.isArray(res?.partialOrders) ? res.partialOrders : []) {
        if (p && typeof p.id === "string" && Array.isArray(p.remainingItems) && p.remainingItems.length > 0) {
          partialMap.set(p.id.toLowerCase(), p);
        }
      }
      let changed = false;
      for (const entry of candidates) {
        const lowerKey = entry.key.toLowerCase();
        if (partialMap.has(lowerKey)) {
          const prevPartialCount = entry.partialInfo?.remainingItems?.length || 0;
          const nextPartial = partialMap.get(lowerKey);
          if (entry.imported || !entry.partial || prevPartialCount !== nextPartial.remainingItems.length) {
            applyPartialStatusToEntry(entry, nextPartial);
            changed = true;
          }
        } else if (importedSet.has(lowerKey) && !entry.imported) {
          entry.imported = true;
          entry.partial = false;
          entry.partialInfo = null;
          entry.matchedInOnec = onecSet.has(lowerKey);
          if (selectedEntries.has(entry.key)) selectedEntries.delete(entry.key);
          changed = true;
        }
      }
      if (changed && step === "select" && activeTab !== "json") {
        renderSelectTable();
      }
    } catch {
      // Non-fatal: SQLite check already applied.
    }
  };

  const fetchSupplierHistory = async (supplierId, fromVal, toVal, force = false) => {
    const mapping = mappingsBySupplier.get(supplierId);
    if (!mapping) return;
    const needsRange = supplierId === "armtek" || supplierId === "autopiter";
    let start = fromVal;
    let end = toVal;
    if (needsRange) {
      end = end || localDay(0);
      start = start || localDay(-29);
      const diffDays = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
      if (diffDays < 0) {
        supplierCache.set(supplierId, {
          periodKey: `${start}|${end}`,
          entries: [],
          loading: false,
          error: "Дата начала периода не может быть позже даты окончания.",
          controller: null,
        });
        return;
      }
      if (diffDays > 92) {
        supplierCache.set(supplierId, {
          periodKey: `${start}|${end}`,
          entries: [],
          loading: false,
          error: `Для ${SUPPLIER_LABELS[supplierId]} выберите период не более 93 дней.`,
          controller: null,
        });
        return;
      }
    }
    const periodKey = needsRange ? `${start}|${end}` : "all";
    const existing = supplierCache.get(supplierId);
    if (!force && existing && existing.periodKey === periodKey && (existing.loading || !existing.error)) {
      return;
    }
    existing?.controller?.abort();
    const ctrl = new AbortController();
    const state = { periodKey, entries: null, loading: true, error: "", controller: ctrl };
    supplierCache.set(supplierId, state);
    if (step === "select" && (activeTab === supplierId || activeTab === "all")) {
      renderSelectTable();
    }

    try {
      const qs = new URLSearchParams();
      if (needsRange) {
        qs.set("from", start);
        qs.set("to", end);
      }
      const res = await fetch(`/api/order-history/${supplierId}${qs.size ? `?${qs}` : ""}`, { signal: ctrl.signal });
      const data = await res.json().catch(() => null);
      if (ctrl.signal.aborted || supplierCache.get(supplierId) !== state) return;
      if (!res.ok || !Array.isArray(data?.orders)) {
        throw new Error(data?.message || `Не удалось загрузить историю ${SUPPLIER_LABELS[supplierId]}.`);
      }

      const validOrders = data.orders.filter((o) => Array.isArray(o.items) && o.items.length > 0);
      const built = await Promise.all(validOrders.map(async (order) => {
        const payload = await orderImportPayload(order, supplierId, mapping.id);
        const searchEntry = prepareHistoryOrderEntry(order, supplierId, SUPPLIER_LABELS[supplierId] || supplierId, Boolean(data.limited));
        const sumVal = order.items.reduce((acc, it) => acc + (Number(it.price) || 0) * (Number(it.quantity) || 0), 0);
        const activeItems = activeOrderItems(order);
        return {
          key: payload.id,
          supplier: supplierId,
          supplierLabel: SUPPLIER_LABELS[supplierId] || supplierId,
          counterpartyId: mapping.id,
          counterpartyName: mapping.name,
          order,
          payload,
          searchEntry,
          orderDay: searchEntry.orderDay || "",
          dateKey: searchEntry.dateKey || "",
          sum: amount(sumVal),
          previewText: formatOrderItemsPreview(order),
          previewTooltip: formatOrderItemsTooltip(order),
          activeItems,
          cancelled: activeItems.length === 0,
          imported: false,
          partial: false,
          partialInfo: null,
          matchedInOnec: false,
        };
      }));
      if (ctrl.signal.aborted || supplierCache.get(supplierId) !== state) return;

      const deduped = [];
      const seenKeys = new Set();
      for (const item of built) {
        if (seenKeys.has(item.key)) continue;
        seenKeys.add(item.key);
        deduped.push(item);
      }

      if (deduped.length) {
        const { importedSet, partialMap } = await checkRegistryImportedChunked(deduped, ctrl.signal);
        for (const item of deduped) {
          const lowerKey = item.key.toLowerCase();
          if (partialMap.has(lowerKey)) {
            applyPartialStatusToEntry(item, partialMap.get(lowerKey));
          } else {
            item.imported = importedSet.has(lowerKey);
            if (item.imported && selectedEntries.has(item.key)) {
              selectedEntries.delete(item.key);
            }
          }
        }
      }
      if (ctrl.signal.aborted || supplierCache.get(supplierId) !== state) return;
      state.entries = deduped;
      state.loading = false;
      state.error = "";
    } catch (error) {
      if (ctrl.signal.aborted || supplierCache.get(supplierId) !== state) return;
      state.entries = [];
      state.loading = false;
      state.error = error?.message || `Ошибка загрузки ${SUPPLIER_LABELS[supplierId]}.`;
    } finally {
      if (supplierCache.get(supplierId) === state) {
        state.controller = null;
        if (step === "select" && (activeTab === supplierId || activeTab === "all")) {
          renderSelectTable();
        }
      }
    }
  };

  const loadActiveTab = async (force = false) => {
    if (activeTab === "json") {
      renderJsonStep();
      return;
    }
    const f = tabFilters.get(activeTab) || defaultTabFilter(activeTab);
    if (f.from && f.to && f.from > f.to) {
      setBanner("Дата начала периода не должна быть позже даты окончания.", "error");
      renderSelectTable();
      return;
    }
    setBanner("");
    const targets = activeTab === "all"
      ? SUPPLIERS.map(([id]) => id).filter((id) => mappingsBySupplier.has(id))
      : [activeTab];
    moreBtn.setRefreshDisabled(true);
    await Promise.allSettled(targets.map((id) => fetchSupplierHistory(id, f.from, f.to, force)));
    moreBtn.setRefreshDisabled(false);
    if (step === "select" && activeTab !== "json") {
      renderSelectTable();
      void syncExistingOrdersWithOnec(force);
    }
  };

  const renderJsonStep = () => {
    const wrap = node("div", undefined, "dg-import-json-wrap");
    const hint = node(
      "div",
      "Вставьте JSON заказа, скопированный кнопкой «В 1С» из истории заказов, или нажмите «Вставить из буфера обмена».",
      "dg-import-json-hint",
    );
    const bar = node("div", undefined, "dg-import-json-bar");
    const pasteBtn = node("button", undefined, "dg-btn dg-btn--outline");
    pasteBtn.type = "button";
    pasteBtn.append(svgIcon(ICONS.paste, "dg-btn__icon"), node("span", "Вставить из буфера обмена"));
    const clearJsonBtn = node("button", "Очистить", "dg-btn dg-btn--ghost");
    clearJsonBtn.type = "button";
    clearJsonBtn.hidden = !jsonDraft;
    bar.append(pasteBtn, clearJsonBtn);

    const area = document.createElement("textarea");
    area.className = "dg-import-json-area";
    area.placeholder = '{"format":"aggregator.supplier-order", ...}';
    area.value = jsonDraft;
    area.oninput = () => {
      jsonDraft = area.value;
      clearJsonBtn.hidden = !jsonDraft;
      syncStep1Footer();
    };
    pasteBtn.onclick = async () => {
      try {
        const text = await navigator.clipboard.readText();
        area.value = jsonDraft = text || "";
        clearJsonBtn.hidden = !jsonDraft;
        setBanner("");
        syncStep1Footer();
      } catch {
        setBanner("Браузер не дал доступ к буферу — вставьте текст через Ctrl+V.", "error");
      }
    };
    clearJsonBtn.onclick = () => {
      area.value = jsonDraft = "";
      clearJsonBtn.hidden = true;
      setBanner("");
      syncStep1Footer();
      area.focus();
    };
    wrap.append(hint, bar, area);
    body.replaceChildren(wrap);
    syncStep1Footer();
  };

  const getFilteredEntriesForCurrentTab = () => {
    const f = tabFilters.get(activeTab) || defaultTabFilter(activeTab);
    const compiled = compileHistorySearchQuery(f.query);
    const sources = activeTab === "all"
      ? SUPPLIERS.map(([id]) => id).filter((id) => mappingsBySupplier.has(id))
      : [activeTab];

    const loadingNames = [];
    const errorMsgs = [];
    const matched = [];
    let totalRaw = 0;

    for (const sid of sources) {
      const st = supplierCache.get(sid);
      if (!st || st.loading) {
        loadingNames.push(SUPPLIER_LABELS[sid] || sid);
        continue;
      }
      if (st.error) errorMsgs.push(`${SUPPLIER_LABELS[sid]}: ${st.error}`);
      const list = Array.isArray(st.entries) ? st.entries : [];
      totalRaw += list.length;
      for (const entry of list) {
        if (statusFilter === "new" && (entry.imported || entry.cancelled)) continue;
        if (f.from && entry.orderDay && entry.orderDay < f.from) continue;
        if (f.to && entry.orderDay && entry.orderDay > f.to) continue;
        if (compiled && !matchesHistorySearchQuery(entry.searchEntry, compiled)) continue;
        matched.push(entry);
      }
    }

    matched.sort((a, b) => {
      const valOf = (e) => {
        if (selectSortKey === "supplier") return `${e.supplierLabel} ${e.counterpartyName}`;
        if (selectSortKey === "date") return e.dateKey;
        if (selectSortKey === "number") return e.order.number || "";
        if (selectSortKey === "sum") return e.sum;
        if (selectSortKey === "status") return e.imported ? 2 : (e.cancelled ? 1 : 0);
        return e.dateKey;
      };
      return compareGridValues(valOf(a), valOf(b), selectSortDir);
    });

    return { matched, loadingNames, errorMsgs, totalRaw };
  };

  const renderSelectTable = () => {
    if (step !== "select" || activeTab === "json") return;
    if (!mappingsBySupplier.size) {
      countLabel.textContent = "Показано заказов: 0";
      body.replaceChildren(
        node("div", "Настройте соответствие поставщиков и контрагентов 1С в настройках истории заказов.", "dg-related-state is-error"),
      );
      syncStep1Footer(0);
      return;
    }

    const { matched, loadingNames, errorMsgs, totalRaw } = getFilteredEntriesForCurrentTab();
    if (errorMsgs.length) setBanner(errorMsgs.join(" · "), "error");
    else if (banner.dataset.tone === "error" && !(tabFilters.get(activeTab)?.from > tabFilters.get(activeTab)?.to)) setBanner("");

    if (loadingNames.length && !matched.length) {
      body.replaceChildren(node("div", `Загружаем историю заказов: ${loadingNames.join(", ")}…`, "dg-related-state"));
      syncStep1Footer(0);
      return;
    }

    if (!matched.length) {
      const emptyMsg = totalRaw > 0
        ? (statusFilter === "new"
          ? "Новых заказов по выбранным фильтрам нет. Переключите на «Все» или измените период/поиск."
          : "По выбранным фильтрам заказы не найдены.")
        : "Заказов за выбранный период не найдено.";
      body.replaceChildren(node("div", emptyMsg, "dg-related-state"));
      syncStep1Footer(0);
      return;
    }

    const showSupplierCol = activeTab === "all";
    const columns = [
      { key: "sel", label: "", width: 38, align: "center", resizable: false },
      ...(showSupplierCol ? [{ key: "supplier", label: "Поставщик", width: 196, sortable: true }] : []),
      { key: "date", label: "Дата", width: 98, sortable: true, defaultSortDir: "desc" },
      { key: "number", label: "Номер заказа", width: 146, sortable: true },
      { key: "items", label: "Позиции", minWidth: 280 },
      { key: "sum", label: "Сумма", width: 118, align: "right", sortable: true },
      { key: "status", label: "В 1С", width: 100, align: "center", sortable: true },
    ];

    const { tableEl, tbody } = createDataGridTable("supplier-orders-import-select-v2", columns, "", {
      sortKey: selectSortKey,
      sortDirection: selectSortDir,
      onSort: (key, dir) => {
        selectSortKey = key;
        selectSortDir = dir;
        renderSelectTable();
      },
    });

    // Header checkbox selects/deselects ONLY currently visible unimported, non-cancelled orders
    const visibleNew = matched.filter((e) => !e.imported && !e.cancelled);
    const allVisibleSelected = visibleNew.length > 0 && visibleNew.every((e) => selectedEntries.has(e.key));
    const someVisibleSelected = visibleNew.some((e) => selectedEntries.has(e.key));
    const headChkTh = tableEl.querySelector('thead th[data-dg-col="sel"]');
    if (headChkTh) {
      const headChk = document.createElement("input");
      headChk.type = "checkbox";
      headChk.className = "dg-checkbox";
      headChk.checked = allVisibleSelected;
      headChk.indeterminate = !allVisibleSelected && someVisibleSelected;
      headChk.disabled = visibleNew.length === 0;
      headChk.title = "Выбрать или снять все показанные новые заказы";
      headChk.setAttribute("aria-label", "Выбрать все показанные новые заказы");
      headChk.onchange = () => {
        if (headChk.checked) {
          for (const e of visibleNew) selectedEntries.set(e.key, e);
        } else {
          for (const e of visibleNew) selectedEntries.delete(e.key);
        }
        renderSelectTable();
      };
      headChkTh.replaceChildren(headChk);
    }

    const rowMap = new Map();
    const frag = document.createDocumentFragment();
    for (const entry of matched) {
      const disabledRow = entry.imported || entry.cancelled;
      const isSelected = !disabledRow && selectedEntries.has(entry.key);
      const tr = node("tr", undefined, `dg-row${isSelected ? " is-selected" : ""}${disabledRow ? " is-imported" : ""}`);
      tr.dataset.importKey = entry.key;

      const chkTd = node("td", undefined, "dg-align-center");
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "dg-checkbox";
      chk.checked = isSelected;
      chk.disabled = disabledRow;
      chk.setAttribute("aria-label", `Выбрать заказ № ${entry.order.number}`);
      chkTd.append(chk);

      const cells = [chkTd];
      if (showSupplierCol) {
        const supTd = node("td", `${entry.supplierLabel} · ${entry.counterpartyName}`, "dg-col-party");
        supTd.title = `${entry.supplierLabel} · ${entry.counterpartyName}`;
        cells.push(supTd);
      }
      const dateTd = node("td", formatShortDate(entry.order.date), "dg-col-date");
      dateTd.title = entry.order.date || "";
      const numTd = node("td", entry.order.number || "—", "dg-col-number");
      numTd.title = entry.order.number || "";
      const itemsTd = node("td", entry.previewText, "dg-import-items-cell");
      itemsTd.title = entry.previewTooltip;
      const sumTd = node("td", `${money.format(entry.sum)} ₽`, "dg-col-total dg-align-right");
      const statusTd = node("td", undefined, "dg-align-center");
      const statusBadge = entry.imported
        ? node("span", "Уже в 1С", "dg-import-badge is-done")
        : entry.cancelled
          ? node("span", "Отменён", "dg-import-badge is-cancelled")
          : entry.partial && entry.partialInfo?.remainingItems?.length
            ? node("span", `Новые (+${entry.partialInfo.remainingItems.length})`, "dg-import-badge is-new")
            : node("span", "Новый", "dg-import-badge is-new");
      if (entry.imported && entry.matchedInOnec) {
        statusBadge.title = "Найден среди активных заказов поставщикам в 1С по поставщику, артикулу и количеству";
      } else if (entry.cancelled) {
        statusBadge.title = "Все позиции заказа отменены или возвращены у поставщика";
      } else if (entry.partial && entry.partialInfo?.remainingItems?.length) {
        statusBadge.title = `Часть позиций уже перенесена в 1С (${entry.partialInfo.importedItemsCount}). Будут добавлены только новые позиции (+${entry.partialInfo.remainingItems.length}).`;
      }
      statusTd.append(statusBadge);

      cells.push(dateTd, numTd, itemsTd, sumTd, statusTd);
      tr.append(...cells);
      rowMap.set(entry.key, { entry, tr, chk });
      frag.append(tr);
    }
    tbody.append(frag);

    const toggleEntry = (key, nextChecked) => {
      const rec = rowMap.get(key);
      if (!rec || rec.entry.imported || rec.entry.cancelled) return;
      if (nextChecked) selectedEntries.set(key, rec.entry);
      else selectedEntries.delete(key);
      rec.chk.checked = nextChecked;
      rec.tr.classList.toggle("is-selected", nextChecked);
      if (headChkTh) {
        const h = headChkTh.querySelector("input");
        if (h) {
          const allSel = visibleNew.length > 0 && visibleNew.every((e) => selectedEntries.has(e.key));
          const someSel = visibleNew.some((e) => selectedEntries.has(e.key));
          h.checked = allSel;
          h.indeterminate = !allSel && someSel;
        }
      }
      syncStep1Footer(matched.length);
    };

    // Delegated listeners on tbody (0 per-row listeners)
    tbody.addEventListener("change", (e) => {
      const chk = e.target.closest("input[type='checkbox']");
      if (!chk) return;
      const tr = chk.closest("tr[data-import-key]");
      if (tr) toggleEntry(tr.dataset.importKey, chk.checked);
    });
    tbody.addEventListener("click", (e) => {
      if (e.target.closest("input")) return;
      const tr = e.target.closest("tr[data-import-key]");
      if (!tr) return;
      const rec = rowMap.get(tr.dataset.importKey);
      if (!rec || rec.entry.imported) return;
      toggleEntry(rec.entry.key, !selectedEntries.has(rec.entry.key));
    });

    const wrap = document.createDocumentFragment();
    if (loadingNames.length) {
      wrap.append(node("div", `Дозагружаем: ${loadingNames.join(", ")}…`, "dg-modal-summary"));
    }
    wrap.append(tableEl);
    body.replaceChildren(wrap);
    syncStep1Footer(matched.length);
  };

  // ============================================================================
  // Step 2: 1C-Style "Импорт заказа поставщику" Review & Edit (Click-to-edit)
  // ============================================================================
  const syncPreviewFooter = () => {
    if (step !== "preview") return;
    const n = preparedOrders.length;
    const grandTotal = preparedOrders.reduce((acc, ord) => acc + orderTotalSum(ord), 0);
    countLabel.textContent = n > 1
      ? `Заказов к переносу: ${n} · Всего: ${money.format(grandTotal)} ₽`
      : `Итого по заказу: ${money.format(grandTotal)} ₽`;
    selChip.hidden = true;
    primaryBtn.disabled = n === 0;
    primaryBtn.textContent = n > 1 ? `Создать и провести в 1С (${n})` : "Создать и провести в 1С";
  };

  const renderPreviewStep = () => {
    step = "preview";
    cleanupPreview();
    tabsBar.hidden = true;
    filterToolbar.hidden = true;
    backBtn.hidden = directMode;

    if (!preparedOrders.length) {
      titleEl.textContent = "Импорт заказа поставщику";
      body.replaceChildren(node("div", "Все выбранные заказы уже созданы в 1С.", "dg-related-state"));
      syncPreviewFooter();
      return;
    }

    if (previewOrderIndex < 0 || previewOrderIndex >= preparedOrders.length) {
      previewOrderIndex = 0;
    }
    const ord = preparedOrders[previewOrderIndex];
    ord.customerOrderId = ord.customerOrderId || "";
    ord.customerOrderKind = ord.customerOrderKind || "";
    ord.customerOrderLabel = ord.customerOrderLabel || "";
    ord.newWorkOrder = ord.newWorkOrder || null;
    ord.performerId = ord.performerId || "";
    ord.performerName = ord.performerName || "";
    ord.customerOrderResponsibleId = ord.customerOrderResponsibleId || "";
    ord.customerOrderResponsibleName = ord.customerOrderResponsibleName || "";
    ord.organizationId = ord.organizationId || "";
    ord.organization = ord.organization || "";
    ord.warehouseId = ord.warehouseId || "";
    ord.warehouse = ord.warehouse || "";

    const supName = SUPPLIER_LABELS[ord.supplier] || ord.counterpartyName || ord.supplier || "Поставщик";
    const ordNum = ord.sourceOrderNumber || ord.number || "—";
    titleEl.textContent = preparedOrders.length > 1
      ? `Заказ ${previewOrderIndex + 1} из ${preparedOrders.length} · ${supName} · ${ordNum} — Импорт заказа поставщику`
      : `Заказ · ${supName} · ${ordNum} — Импорт заказа поставщику`;

    const shell = node("div", undefined, "dg-import-preview-shell");

    // Multi-order switcher bar (when >1 order selected)
    if (preparedOrders.length > 1) {
      const navBar = node("div", undefined, "dg-import-order-nav");
      const prevBtn = node("button", "◀ Предыдущий", "dg-btn dg-btn--outline");
      prevBtn.type = "button";
      prevBtn.disabled = previewOrderIndex <= 0;
      prevBtn.onclick = () => { previewOrderIndex -= 1; previewRowSearch = ""; renderPreviewStep(); };

      const pillsWrap = node("div", undefined, "dg-import-order-pills");
      preparedOrders.forEach((o, idx) => {
        const sName = SUPPLIER_LABELS[o.supplier] || o.supplier || "";
        const pill = node("button", undefined, `dg-import-order-pill${idx === previewOrderIndex ? " is-active" : ""}`);
        pill.type = "button";
        const foundN = (o.items || []).filter((x) => x.found).length;
        const totN = (o.items || []).length;
        pill.append(
          node("span", `${idx + 1}. ${sName} · ${o.sourceOrderNumber || o.number}`),
          node("span", `${foundN}/${totN}`, "dg-import-order-pill__meta"),
        );
        pill.onclick = () => {
          if (idx === previewOrderIndex) return;
          previewOrderIndex = idx;
          previewRowSearch = "";
          renderPreviewStep();
        };
        pillsWrap.append(pill);
      });

      const nextBtn = node("button", "Следующий ▶", "dg-btn dg-btn--outline");
      nextBtn.type = "button";
      nextBtn.disabled = previewOrderIndex >= preparedOrders.length - 1;
      nextBtn.onclick = () => { previewOrderIndex += 1; previewRowSearch = ""; renderPreviewStep(); };

      navBar.append(prevBtn, pillsWrap, nextBtn);
      shell.append(navBar);
    }

    // --- Semantic Header Groups ("Реквизиты заказа" + "Заказ покупателя и итог") ---
    const headerWrap = node("div", undefined, "dg-doc-header dg-import-preview-header");
    const groupsRow = node("div", undefined, "dg-doc-header-groups dg-import-header-groups");

    const makeFieldRow = (labelText, controlEl, extraClass = "") => {
      const f = node("div", undefined, `dg-field${extraClass ? ` ${extraClass}` : ""}`);
      f.append(node("span", labelText, "dg-field__label"), controlEl);
      return f;
    };

    const orgPicker = createImportLookupPicker({
      field: "organizationId",
      valueId: ord.organizationId,
      valueName: ord.organization,
      placeholder: "Организация по умолчанию в 1С",
      ariaLabel: "Организация",
      onPick: ({ id, name }) => {
        ord.organizationId = id;
        ord.organization = name;
      },
    });
    const whPicker = createImportLookupPicker({
      field: "warehouseId",
      valueId: ord.warehouseId,
      valueName: ord.warehouse,
      placeholder: "Основной склад в 1С",
      ariaLabel: "Склад",
      onPick: ({ id, name }) => {
        ord.warehouseId = id;
        ord.warehouse = name;
      },
    });
    const findPlannedNewWorkOrder = (partyId, contractId = "") => {
      if (!partyId) return null;
      for (let i = 0; i < preparedOrders.length; i += 1) {
        if (i === previewOrderIndex) continue;
        const other = preparedOrders[i];
        if (other?.newWorkOrder?.partyId === partyId && (other.newWorkOrder.contractId || "") === (contractId || "")) {
          return {
            orderNum: i + 1,
            performerId: other.performerId || "",
            performerName: other.performerName || "",
          };
        }
      }
      return null;
    };

    const syncImportNewWoNote = () => {
      if (!ord.newWorkOrder) {
        importNewWoNote.hidden = true;
        return;
      }
      const planned = findPlannedNewWorkOrder(ord.newWorkOrder.partyId, ord.newWorkOrder.contractId || "");
      importNewWoNote.textContent = planned
        ? `Привязан к создаваемому заказ-наряду из заказа № ${planned.orderNum}`
        : "+ Будет создан новый заказ-наряд автоматически";
      importNewWoNote.hidden = false;
      if (planned?.performerId && planned?.performerName && !ord.customerOrderResponsibleId) {
        ord.customerOrderResponsibleId = planned.performerId;
        ord.customerOrderResponsibleName = planned.performerName;
      }
    };

    const customerOrderWrap = node("div", undefined, "dg-so-buyer-field");
    const importNewWoNote = node("span", "+ Будет создан новый заказ-наряд автоматически", "dg-so-new-wo-note");
    syncImportNewWoNote();

    const performerQuickBtn = node("button", "", "dg-mechanic-quick-btn");
    performerQuickBtn.type = "button";
    performerQuickBtn.hidden = true;
    performerQuickBtn.title = "Назначить механика, уже указанного ответственным в заказ-наряде";

    const performerHead = node("div", undefined, "dg-mechanic-field-head");
    performerHead.append(node("span", "Ответственный механик", "dg-field__label"), performerQuickBtn);

    const performerFieldRow = node("div", undefined, "dg-field dg-field--span2");
    const syncPerformerField = () => {
      const needed = importOrderNeedsMechanic(ord);
      performerFieldRow.hidden = !needed;
      performerCombo.el.classList.toggle("dg-required-empty", needed && !ord.performerId);
      const hasAssigned = Boolean(needed && ord.customerOrderResponsibleId && ord.customerOrderResponsibleName);
      performerQuickBtn.hidden = !hasAssigned;
      if (hasAssigned) {
        performerQuickBtn.textContent = `Назначенный на машину: ${ord.customerOrderResponsibleName}`;
        performerQuickBtn.classList.toggle("is-selected", ord.performerId === ord.customerOrderResponsibleId);
      }
    };

    const performerCombo = createSearchableCombobox({
      placeholder: "Введите ФИО или выберите механика…",
      ariaLabel: "Ответственный механик",
      emptyText: "Механик не найден",
      initialValue: ord.performerId || "",
      initialLabel: ord.performerName || "",
      options: cachedImportPerformers || [],
      loadOptions: () => loadImportPerformersOnce(),
      allowClear: true,
      showChevron: true,
      onSelect: (id, name) => {
        ord.performerId = id || "";
        ord.performerName = name || "";
        syncPerformerField();
      },
      onClear: () => {
        ord.performerId = "";
        ord.performerName = "";
        syncPerformerField();
      },
    });
    performerFieldRow.append(performerHead, performerCombo.el);

    performerQuickBtn.onclick = () => {
      if (!ord.customerOrderResponsibleId) return;
      ord.performerId = ord.customerOrderResponsibleId;
      ord.performerName = ord.customerOrderResponsibleName || "";
      performerCombo.setValue(ord.performerId, ord.performerName);
      syncPerformerField();
    };

    const applyLoadedPerformers = (items) => {
      if (ord.performerId) {
        const resolvedName = ord.performerName || items.find((p) => p.id === ord.performerId)?.name || "";
        if (resolvedName && !ord.performerName) ord.performerName = resolvedName;
        performerCombo.setOptions(items, ord.performerId, resolvedName);
      } else {
        performerCombo.setOptions(items);
      }
      syncPerformerField();
    };
    applyLoadedPerformers(cachedImportPerformers || []);
    const ensurePerformersLoaded = () => {
      if (cachedImportPerformers) return;
      void loadImportPerformersOnce().then((items) => {
        if (performerCombo.el.isConnected) applyLoadedPerformers(items);
      });
    };
    if (importOrderNeedsMechanic(ord)) ensurePerformersLoaded();

    const customerOrderPicker = createImportLookupPicker({
      field: "supplierOrderId",
      valueId: ord.customerOrderId || ord.newWorkOrder?.partyId || "",
      valueName: ord.customerOrderLabel,
      placeholder: "Введите госномер автомобиля, номер или покупателя",
      ariaLabel: "Заказ покупателя",
      clearable: true,
      findPlannedNewWorkOrder,
      onPick: ({ id, name, orderKind, contractId, responsibleId, responsibleName }) => {
        if (orderKind === "newWorkOrder" && id) {
          ord.customerOrderId = "";
          ord.customerOrderKind = "newWorkOrder";
          ord.newWorkOrder = { partyId: id, contractId: contractId || "" };
          ord.customerOrderLabel = name;
          ord.customerOrderResponsibleId = responsibleId || "";
          ord.customerOrderResponsibleName = responsibleName || "";
        } else {
          ord.customerOrderId = id;
          ord.customerOrderKind = id ? (orderKind || "customerOrder") : "";
          ord.newWorkOrder = null;
          ord.customerOrderLabel = name;
          ord.customerOrderResponsibleId = orderKind === "workOrder" ? (responsibleId || "") : "";
          ord.customerOrderResponsibleName = orderKind === "workOrder" ? (responsibleName || "") : "";
        }
        if (!importOrderNeedsMechanic(ord)) {
          ord.performerId = "";
          ord.performerName = "";
          performerCombo.setValue("", "");
        } else {
          ensurePerformersLoaded();
        }
        syncImportNewWoNote();
        syncPerformerField();
        customerOrderPicker.el.classList.toggle("is-new-work-order", Boolean(ord.newWorkOrder));
      },
    });
    customerOrderPicker.el.classList.toggle("is-new-work-order", Boolean(ord.newWorkOrder));
    customerOrderWrap.append(customerOrderPicker.el, importNewWoNote);
    previewCleanups.push(
      () => orgPicker.destroy(),
      () => whPicker.destroy(),
      () => customerOrderPicker.destroy(),
      () => performerCombo.destroy(),
    );

    const cpReadonly = node("div", ord.counterpartyName || supName, "dg-field__readonly");
    cpReadonly.title = ord.counterpartyName || supName;

    const reqGroup = createDocHeaderGroup({
      title: "Реквизиты заказа",
      fields: [
        makeFieldRow("Организация", orgPicker.el),
        makeFieldRow("Контрагент", cpReadonly),
        makeFieldRow("Склад", whPicker.el, "dg-field--span2"),
      ],
    });

    const summaryStatsEl = node("div", undefined, "dg-import-summary-metrics");
    const updateOrderSummary = () => {
      const items = ord.items || [];
      const total = orderTotalSum(ord);
      const foundCount = items.filter((it) => it.found).length;
      const choiceCount = items.filter((it) => !it.found && Array.isArray(it.candidates) && it.candidates.length > 0).length;
      const readyCount = items.filter((it) => (it.name || it.matchedName || it.title || "").trim().length > 0 && Number(it.quantity) > 0).length;
      const sumMetric = node("div", undefined, "dg-import-metric");
      sumMetric.append(node("span", "Итого", "dg-import-metric__label"), node("strong", `${money.format(total)} ₽`, "dg-import-metric__value"));
      const matchMetric = node("div", undefined, "dg-import-metric");
      const choiceSuffix = choiceCount > 0 ? ` · выбрать из 1С: ${choiceCount}` : "";
      matchMetric.append(
        node("span", "Подбор в 1С", "dg-import-metric__label"),
        node("span", `Готово ${readyCount} из ${items.length} · в 1С найдено ${foundCount}${choiceSuffix}`, "dg-import-metric__sub"),
      );
      const nodes = [sumMetric, matchMetric];
      if (ord.fixedReturnDays > 0) {
        const retMetric = node("div", undefined, "dg-import-metric");
        retMetric.append(
          node("span", "Возврат поставщику", "dg-import-metric__label"),
          node("span", `Фикс. ${ord.fixedReturnDays} дн.`, "dg-import-metric__sub"),
        );
        nodes.push(retMetric);
      }
      summaryStatsEl.replaceChildren(...nodes);
      sectionTabs.tabs.get("goods")?.setLabel(`Товары (${items.length})`);
      sectionTabs.tabs.get("goods")?.setSum(`${money.format(total)} ₽`);
      syncPreviewFooter();
    };

    const linkGroup = createDocHeaderGroup({
      title: "Заказ покупателя и итог",
      fields: [
        makeFieldRow("Заказ покупателя", customerOrderWrap, "dg-field--span2"),
        performerFieldRow,
        makeFieldRow("Сводка", summaryStatsEl, "dg-field--span2"),
      ],
    });

    groupsRow.append(reqGroup.el, linkGroup.el);
    headerWrap.append(groupsRow);
    shell.append(headerWrap);

    // --- Tabular Section (.dg-doc-section: Tabs + Toolbar + Click-to-Edit Table) ---
    const docSection = node("div", undefined, "dg-doc-section dg-import-doc-section");
    const sectionTabs = createTableSectionTabs([
      {
        id: "goods",
        label: `Товары (${(ord.items || []).length})`,
        icon: BOX_ICON_PATHS,
        active: true,
        sumText: `${money.format(orderTotalSum(ord))} ₽`,
      },
    ]);

    const splitBtn = node("button", "Отделить товары", "dg-btn dg-btn--outline");
    splitBtn.type = "button";
    splitBtn.disabled = true;
    splitBtn.title = "Выделите строки (клик / Ctrl+клик / Shift+клик) или нажмите ПКМ по строке, чтобы отделить товары в отдельный заказ и назначить им покупателя";

    const replBtn = node("button", "Взаимозаменяемые", "dg-btn dg-btn--outline");
    replBtn.type = "button";
    replBtn.disabled = (ord.items || []).length !== 1;
    replBtn.title = "Указать взаимозаменяемые товары из списка проданных для выбранной строки";

    const rowHint = node(
      "span",
      "Двойной клик — редактирование · ПКМ — взаимозаменяемые и отделение товаров",
      "dg-import-edit-hint",
    );
    const rowSearchCtrl = createToolbarSearch({
      placeholder: "Поиск по строкам заказа…",
      ariaLabel: "Поиск по строкам заказа",
      onInput: (val) => {
        previewRowSearch = val;
        renderPreviewRows();
      },
      onClear: () => {
        previewRowSearch = "";
        renderPreviewRows();
      },
    });
    rowSearchCtrl.setValue(previewRowSearch);

    const tableToolbar = createTableToolbar({
      left: [replBtn, splitBtn, rowHint],
      right: [rowSearchCtrl.el],
    });

    const { tableEl, tbody } = createDataGridTable("supplier-orders-import-preview-v2", [
      { key: "match", label: "Статус", width: 92, align: "center" },
      { key: "name", label: "Наименование", minWidth: 260 },
      { key: "article", label: "Артикул", width: 132 },
      { key: "brand", label: "Бренд", width: 100 },
      { key: "price", label: "Цена", width: 96, align: "right" },
      { key: "qty", label: "Кол-во", width: 72, align: "right" },
      { key: "sum", label: "Сумма", width: 104, align: "right" },
      { key: "deliv", label: "Поставка", width: 112 },
      { key: "ret", label: "В-т, дн.", width: 76, align: "right" },
    ], "dg-table--editor");

    const tableScroll = node("div", undefined, "dg-scroll dg-doc-scroll dg-import-preview-scroll");
    tableScroll.append(tableEl);
    docSection.append(sectionTabs.el, tableToolbar.el, tableScroll);
    shell.append(docSection);

    // Inline click-to-edit helpers (strictly per docs/onec-documents-ui.md Section 4)
    const openNameInlineEditor = (td, tr, item) => {
      if (td.dataset.editing === "1") return;
      td.dataset.editing = "1";
      const wrap = node("div", undefined, "doc-picker dg-cell-picker");
      const inp = document.createElement("input");
      inp.type = "search";
      inp.className = "dg-cell-input dg-cell-input--name";
      inp.value = item.name || item.matchedName || item.title || "";
      inp.placeholder = "Название нового товара или поиск в 1С…";
      inp.autocomplete = "off";
      const list = node("div", undefined, "doc-choices");
      list.hidden = true;

      let timer = null;
      let pending = null;
      let finished = false;

      const finishEdit = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        pending?.abort();
        delete td.dataset.editing;
        renderSingleRow(tr, item);
        updateOrderSummary();
      };

      const pickProduct = (prod) => {
        item.productId = prod.id;
        item.matchedName = prod.name;
        item.name = prod.name;
        item.found = true;
        item.needsChoice = false;
        finishEdit();
      };

      const renderProductOptions = (items, { headerText = "", queryForCreate = "" } = {}) => {
        const ordered = [...items].sort((a, b) => ((typeof a?.stock === "number" && a.stock > 0) ? 0 : 1) - ((typeof b?.stock === "number" && b.stock > 0) ? 0 : 1));
        const rendered = [];
        if (headerText && ordered.length > 0) {
          rendered.push(node("div", headerText, "dg-picker-header"));
        }
        for (const p of ordered) {
          const btn = node("button", undefined, "btn dg-picker-option");
          btn.type = "button";
          const main = node("span", undefined, "dg-picker-option__main");
          main.append(node("span", p.name, "dg-picker-option__name"));
          if (p.article) main.append(node("span", `Арт. ${p.article}`, "dg-picker-option__meta"));
          btn.append(main);
          if (typeof p.stock === "number") {
            btn.append(node(
              "span",
              p.stock > 0 ? `Ост.: ${qtyFmt.format(p.stock)}` : "Нет",
              p.stock > 0 ? "dg-picker-option__stock is-in" : "dg-picker-option__stock is-out",
            ));
          }
          btn.onmousedown = (e) => e.preventDefault();
          btn.onclick = () => pickProduct(p);
          rendered.push(btn);
        }
        if (!rendered.length) rendered.push(node("div", "Карточка в 1С не найдена — создастся с указанным названием", "dg-picker-empty"));
        const createAction = createPickerCreateProductAction({
          query: queryForCreate,
          trigger: inp,
          onBeforeOpen: () => { list.hidden = true; },
          onPick: (created) => pickProduct(created),
        });
        if (createAction) rendered.push(createAction);
        list.hidden = false;
        list.replaceChildren(...rendered);
        positionFloatingDropdown(list, inp, { minWidth: 380, maxWidth: 600, preferredMaxHeight: 280 });
      };

      const searchProducts = async ({ initial = false } = {}) => {
        clearTimeout(timer);
        pending?.abort();
        const presetCandidates = Array.isArray(item.candidates) ? item.candidates : [];
        if (initial && !item.found && presetCandidates.length > 0) {
          renderProductOptions(presetCandidates, {
            headerText: item.article
              ? `Найдено в 1С по артикулу ${item.article} (${presetCandidates.length}) — выберите нужную карточку:`
              : `Найдено в 1С (${presetCandidates.length}) — выберите нужную карточку:`,
            queryForCreate: item.article || inp.value.trim(),
          });
          return;
        }
        // On initial open of an unmatched row, search by article first (matches all VAZ/punctuation variants in 1C)
        // instead of supplier's raw title which rarely matches 1C naming verbatim.
        const typedQuery = inp.value.trim();
        const q = (initial && !item.found && (item.article || "").trim())
          ? item.article.trim()
          : (typedQuery || (item.article || "").trim());
        const ctrl = pending = new AbortController();
        list.hidden = false;
        list.replaceChildren(node("div", "Поиск номенклатуры в 1С…", "dg-picker-empty"));
        positionFloatingDropdown(list, inp, { minWidth: 380, maxWidth: 600, preferredMaxHeight: 280 });
        try {
          const data = await postJson("/api/purchasing/documents", {
            operation: "lookup",
            field: "productId",
            partyId: "",
            query: q,
            date: `${localDay(0)}T00:00:00`,
            barcode: false,
          }, ctrl.signal);
          if (ctrl.signal.aborted || finished) return;
          const items = Array.isArray(data?.items) ? data.items : [];
          renderProductOptions(items, {
            headerText: (initial && !item.found && items.length > 0 && item.article)
              ? `Найдено в 1С по артикулу ${item.article}:`
              : "",
            queryForCreate: q,
          });
        } catch (err) {
          if (!ctrl.signal.aborted && !finished) {
            list.replaceChildren(node("div", err?.message || "Ошибка поиска", "dg-picker-empty"));
          }
        }
      };

      inp.oninput = () => {
        item.name = inp.value;
        if (item.found && inp.value.trim() !== (item.matchedName || "").trim()) {
          item.productId = "";
          item.found = false;
        }
        clearTimeout(timer);
        if (!inp.value.trim() && Array.isArray(item.candidates) && item.candidates.length > 0) {
          void searchProducts({ initial: true });
          return;
        }
        timer = setTimeout(() => void searchProducts({ initial: false }), 240);
      };
      inp.onkeydown = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finishEdit();
        } else if (e.key === "Enter") {
          e.preventDefault();
          finishEdit();
        }
      };
      list.onmousedown = (e) => e.preventDefault();
      wrap.onfocusout = (e) => {
        if (!wrap.contains(e.relatedTarget)) finishEdit();
      };
      wrap.append(inp, list);
      td.replaceChildren(wrap);
      inp.focus();
      inp.select();
      void searchProducts({ initial: true });
    };

    const openNumericInlineEditor = (td, tr, item, field) => {
      if (td.dataset.editing === "1") return;
      if (field === "ret" && ord.fixedReturnDays > 0) return;
      td.dataset.editing = "1";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.inputMode = field === "ret" ? "numeric" : "decimal";
      inp.className = "dg-cell-input dg-align-right";
      const curVal = field === "price" ? Number(item.price || 0)
        : field === "qty" ? Number(item.quantity || 1)
          : field === "sum" ? amount((Number(item.price) || 0) * (Number(item.quantity) || 0))
            : Number(item.returnDays ?? 14);
      inp.value = String(curVal);

      let committed = false;
      const commit = (apply) => {
        if (committed) return;
        committed = true;
        delete td.dataset.editing;
        if (apply) {
          const parsed = parseLocaleNumber(inp.value);
          if (Number.isFinite(parsed)) {
            if (field === "price" && parsed >= 0) {
              item.price = amount(parsed);
            } else if (field === "qty" && parsed > 0) {
              item.quantity = Math.round(parsed * 1000) / 1000;
            } else if (field === "sum" && parsed >= 0) {
              const q = Number(item.quantity) || 1;
              item.price = q > 0 ? amount(parsed / q) : 0;
            } else if (field === "ret" && parsed >= 0) {
              item.returnDays = Math.min(9999, Math.max(0, Math.trunc(parsed)));
            }
          }
        }
        renderSingleRow(tr, item);
        updateOrderSummary();
      };

      inp.onkeydown = (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(true); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); commit(false); }
      };
      inp.onblur = () => commit(true);
      td.replaceChildren(inp);
      inp.focus();
      inp.select();
    };

    const openDateInlineEditor = (td, tr, item) => {
      if (td.dataset.editing === "1") return;
      td.dataset.editing = "1";
      const inp = document.createElement("input");
      inp.type = "date";
      inp.className = "dg-cell-input dg-date-input";
      inp.value = item.deliveryDate || localDay(0);
      let committed = false;
      const commit = (apply) => {
        if (committed) return;
        committed = true;
        delete td.dataset.editing;
        if (apply && inp.value) item.deliveryDate = inp.value;
        renderSingleRow(tr, item);
      };
      inp.onkeydown = (e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(true); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); commit(false); }
      };
      inp.onchange = () => commit(true);
      inp.onblur = () => commit(true);
      td.replaceChildren(inp);
      inp.focus();
    };

    const renderSingleRow = (tr, item) => {
      item.name = item.name || item.matchedName || item.title || "";
      const hasCandidates = !item.found && Array.isArray(item.candidates) && item.candidates.length > 0;
      tr.className = `dg-row${item.found ? " dg-import-row--found" : hasCandidates ? " dg-import-row--choice" : ""}`;
      const rowSum = amount((Number(item.price) || 0) * (Number(item.quantity) || 0));

      const statusTd = node("td", undefined, "dg-align-center");
      statusTd.dataset.editCol = "match";
      if (item.found) {
        statusTd.append(node("span", "В 1С", "dg-import-badge is-found"));
      } else if (hasCandidates) {
        const choiceBtn = node("button", `Выбрать (${item.candidates.length})`, "dg-import-badge is-choice");
        choiceBtn.type = "button";
        choiceBtn.title = `В 1С найдено несколько подходящих карточек (${item.candidates.length}) по артикулу — нажмите, чтобы выбрать нужную и не создавать дубль`;
        choiceBtn.onclick = (ev) => {
          ev.stopPropagation();
          const targetNameTd = tr.querySelector('td[data-edit-col="name"]');
          if (targetNameTd) openNameInlineEditor(targetNameTd, tr, item);
        };
        statusTd.append(choiceBtn);
      } else {
        statusTd.append(node("span", "Новый", "dg-import-badge is-new"));
      }

      const nameTd = node("td", undefined, "dg-cell-editable");
      nameTd.dataset.editCol = "name";
      nameTd.append(node("span", item.name || "—"));
      if (Array.isArray(item.replacementIds) && item.replacementIds.length > 0) {
        const replBadge = node("span", `Замен: ${item.replacementIds.length}`, "dg-import-repl-badge");
        replBadge.title = `Будет связано взаимозаменяемых товаров при создании карточки: ${item.replacementIds.length}`;
        nameTd.append(replBadge);
      }
      nameTd.title = item.found
        ? `${item.name} (найдено в 1С — двойной клик для замены)`
        : hasCandidates
          ? `${item.name} (в 1С найдено ${item.candidates.length} подходящих карточек — двойной клик для выбора)`
          : `${item.name} (создастся новый товар — двойной клик для изменения или подбора)`;

      const artTd = node("td", item.article || "—", "dg-col-article");
      artTd.title = item.article || "";

      const brandTd = node("td", item.brand || "—");
      brandTd.title = item.brand || "";

      const priceTd = node("td", money.format(Number(item.price) || 0), "dg-align-right dg-cell-editable");
      priceTd.dataset.editCol = "price";
      priceTd.title = "Двойной клик для изменения цены";

      const qtyTd = node("td", qtyFmt.format(Number(item.quantity) || 0), "dg-align-right dg-cell-editable");
      qtyTd.dataset.editCol = "qty";
      qtyTd.title = "Двойной клик для изменения количества";

      const sumTd = node("td", money.format(rowSum), "dg-align-right dg-col-total dg-cell-editable");
      sumTd.dataset.editCol = "sum";
      sumTd.title = "Двойной клик для изменения суммы (пересчитает цену)";

      const delivTd = node("td", formatShortDate(item.deliveryDate || localDay(0)), "dg-col-date dg-cell-editable");
      delivTd.dataset.editCol = "deliv";
      delivTd.title = "Двойной клик для изменения даты поступления";

      const retVal = ord.fixedReturnDays > 0 ? ord.fixedReturnDays : (item.returnDays ?? 14);
      const retTd = node("td", String(retVal), `dg-align-right${ord.fixedReturnDays > 0 ? "" : " dg-cell-editable"}`);
      retTd.dataset.editCol = "ret";
      retTd.title = ord.fixedReturnDays > 0
        ? `Фиксированный срок возврата поставщика: ${ord.fixedReturnDays} дн.`
        : "Двойной клик для изменения дней на возврат";

      tr.replaceChildren(statusTd, nameTd, artTd, brandTd, priceTd, qtyTd, sumTd, delivTd, retTd);
    };

    const rowItemMap = new WeakMap();
    const selectedItems = new Set();
    let selectionAnchorItem = null;
    let visibleItems = [];
    const previewRowCtx = createContextMenu();
    previewCleanups.push(() => previewRowCtx.destroy());

    const canOrderSplit = () => {
      const items = ord.items || [];
      if (items.length > 1) return true;
      return items.length === 1 && (Number(items[0].quantity) || 0) > 1;
    };

    const openItemReplacementsPicker = (item, tr = null) => {
      if (!item) return;
      openReplacementPickerDialog({
        title: "Взаимозаменяемые товары (Проданные)",
        baseProductId: item.productId || "",
        baseProductName: item.name || item.matchedName || item.title || item.article || "",
        initialMode: "sales",
        existingIds: Array.isArray(item.replacementIds) ? item.replacementIds : [],
        confirmLabel: item.productId ? "Связать взаимозаменяемые" : "Запомнить для связи при создании",
        onConfirm: async (pickedItems) => {
          const targets = pickedItems.filter((it) => it?.id && it.id !== item.productId);
          if (!targets.length) return;
          if (item.productId) {
            setBanner(`Связываем взаимозаменяемые товары (${targets.length}) в 1С…`, "loading");
            try {
              for (const target of targets) {
                const res = await fetch(`/api/nomenclature/products/${encodeURIComponent(item.productId)}/replacements`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ targetId: target.id, chain: true }),
                  signal: AbortSignal.timeout(45000),
                });
                const data = await res.json().catch(() => null);
                if (!res.ok) {
                  throw new Error(data?.message || "Не удалось связать взаимозаменяемые товары в 1С.");
                }
              }
              setBanner(`Связано взаимозаменяемых товаров для «${item.name || item.article}»: ${targets.length}.`, "success");
            } catch (err) {
              setBanner(err instanceof Error ? err.message : "Не удалось связать взаимозаменяемые товары.", "error");
            }
          } else {
            const nextIds = new Set(Array.isArray(item.replacementIds) ? item.replacementIds : []);
            for (const target of targets) nextIds.add(target.id);
            item.replacementIds = [...nextIds];
            const targetTr = tr || [...tbody.querySelectorAll("tr")].find((r) => rowItemMap.get(r) === item);
            if (targetTr) renderSingleRow(targetTr, item);
            setBanner(`Выбрано взаимозаменяемых товаров (${item.replacementIds.length}) — свяжутся автоматически при создании карточки в 1С.`, "success");
          }
        },
      });
    };

    const syncSelectionUi = () => {
      for (const r of tbody.querySelectorAll("tr")) {
        const it = rowItemMap.get(r);
        r.classList.toggle("is-selected", Boolean(it && selectedItems.has(it)));
      }
      const n = selectedItems.size;
      splitBtn.disabled = n === 0 || !canOrderSplit();
      splitBtn.textContent = n > 1 ? `Отделить товары (${n})` : "Отделить товары";
      const targetForRepl = n === 1
        ? [...selectedItems][0]
        : (n === 0 && (ord.items || []).length === 1 ? ord.items[0] : null);
      replBtn.disabled = !targetForRepl;
    };

    replBtn.onclick = () => {
      const orderedSelected = (ord.items || []).filter((it) => selectedItems.has(it));
      const target = orderedSelected.length === 1
        ? orderedSelected[0]
        : (orderedSelected.length === 0 && (ord.items || []).length === 1 ? ord.items[0] : null);
      if (!target) {
        setBanner("Выберите одну строку товара, чтобы указать для неё взаимозаменяемые.", "error");
        return;
      }
      openItemReplacementsPicker(target);
    };

    const executeSplitPlan = (plan, targetOrderIndex = -1) => {
      if (!plan.length) return;
      const transferByItem = new Map(plan.map((p) => [p.item, p.qty]));
      let remainingCount = 0;
      for (const it of ord.items || []) {
        const moved = transferByItem.get(it) || 0;
        if (Math.round(((Number(it.quantity) || 0) - moved) * 1000) / 1000 > 0) {
          remainingCount += 1;
        }
      }
      if (remainingCount === 0) {
        setBanner("В текущем заказе должна остаться хотя бы одна позиция с положительным количеством.", "error");
        return;
      }

      const movedItems = [];
      const nextSourceItems = [];
      for (const it of ord.items || []) {
        const moved = transferByItem.get(it) || 0;
        if (moved > 0) {
          movedItems.push({ ...it, quantity: moved });
          const rest = Math.round(((Number(it.quantity) || 0) - moved) * 1000) / 1000;
          if (rest > 0) {
            it.quantity = rest;
            nextSourceItems.push(it);
          }
        } else {
          nextSourceItems.push(it);
        }
      }
      ord.items = nextSourceItems;

      if (targetOrderIndex >= 0 && targetOrderIndex < preparedOrders.length && targetOrderIndex !== previewOrderIndex) {
        const targetOrd = preparedOrders[targetOrderIndex];
        targetOrd.items = [...(targetOrd.items || []), ...movedItems];
        previewOrderIndex = targetOrderIndex;
        previewRowSearch = "";
        setBanner(`Перенесено позиций: ${movedItems.length} в заказ «${targetOrd.sourceOrderNumber || targetOrd.number || `#${targetOrderIndex + 1}`}».`, "success");
        renderPreviewStep();
        return;
      }

      const baseNum = String(ord.sourceOrderNumber || ord.number || "").replace(/\s*\(разд\.(?:\s*\d+)?\)\s*$/i, "").trim();
      const splitCount = preparedOrders.filter((o) =>
        o.counterpartyId === ord.counterpartyId
        && String(o.sourceOrderNumber || "").startsWith(`${baseNum} (разд.`),
      ).length;
      const splitSuffix = splitCount > 0 ? ` (разд. ${splitCount + 1})` : " (разд.)";
      const newOrd = {
        ...ord,
        id: createSplitOrderUuid(),
        baseOrderId: ord.baseOrderId || ord.id,
        number: "",
        sourceOrderNumber: `${baseNum || "Заказ"}${splitSuffix}`,
        customerOrderId: "",
        customerOrderKind: "",
        customerOrderLabel: "",
        newWorkOrder: null,
        performerId: "",
        items: movedItems,
      };
      const newIdx = previewOrderIndex + 1;
      preparedOrders.splice(newIdx, 0, newOrd);
      previewOrderIndex = newIdx;
      previewRowSearch = "";
      setBanner(`Отделено позиций: ${movedItems.length}. Назначьте «Заказ покупателя» для нового заказа.`, "success");
      renderPreviewStep();
    };

    const openSplitQuantityDialog = (itemsToSplit, targetOrderIndex = -1) => {
      const splitDlg = document.createElement("dialog");
      splitDlg.className = "dg-confirm-dialog";
      splitDlg.style.maxWidth = "560px";
      splitDlg.style.width = "min(560px, calc(100vw - 32px))";

      const head = node("div", undefined, "dg-confirm-dialog__head");
      const targetLabel = targetOrderIndex >= 0
        ? `Перенести товары в заказ «${preparedOrders[targetOrderIndex]?.sourceOrderNumber || `#${targetOrderIndex + 1}`}»`
        : "Отделить товары в отдельный заказ";
      head.append(node("h3", targetLabel, "dg-confirm-dialog__title"));
      const closeX = node("button", "×", "dg-confirm-dialog__close");
      closeX.type = "button";
      closeX.setAttribute("aria-label", "Закрыть");
      head.append(closeX);

      const dlgBody = node("div", undefined, "dg-confirm-dialog__body");
      const errBox = node("div", "", "dg-banner is-error");
      errBox.hidden = true;
      errBox.style.marginBottom = "10px";

      const allSelected = itemsToSplit.length >= (ord.items || []).length;
      const list = node("div");
      list.style.display = "flex";
      list.style.flexDirection = "column";
      list.style.gap = "8px";
      list.style.maxHeight = "52vh";
      list.style.overflowY = "auto";

      const rowsControls = [];
      for (const it of itemsToSplit) {
        const avail = Number(it.quantity) || 0;
        const defaultQty = (itemsToSplit.length === 1 || allSelected) && avail > 1 ? 1 : avail;
        const rowEl = node("div");
        rowEl.style.display = "grid";
        rowEl.style.gridTemplateColumns = "minmax(0, 1fr) 92px";
        rowEl.style.gap = "10px";
        rowEl.style.alignItems = "center";
        rowEl.style.padding = "6px 8px";
        rowEl.style.border = "1px solid var(--dg-line, #dde5ee)";
        rowEl.style.borderRadius = "6px";

        const info = node("div");
        info.style.minWidth = "0";
        const nm = node("div", it.name || it.matchedName || it.title || "—");
        nm.style.fontWeight = "600";
        nm.style.fontSize = "13px";
        nm.style.overflowWrap = "anywhere";
        const sub = node("div", `${it.article || "—"} · доступно: ${qtyFmt.format(avail)}`);
        sub.style.fontSize = "12px";
        sub.style.color = "var(--dg-muted, #5c6b7a)";
        info.append(nm, sub);

        const qtyInp = document.createElement("input");
        qtyInp.type = "number";
        qtyInp.className = "dg-input";
        qtyInp.step = "any";
        qtyInp.min = "0.001";
        qtyInp.max = String(avail);
        qtyInp.value = String(defaultQty);
        qtyInp.setAttribute("aria-label", `Количество для переноса: ${it.name || it.article || ""}`);
        rowEl.append(info, qtyInp);
        list.append(rowEl);
        rowsControls.push({ item: it, avail, input: qtyInp });
      }

      dlgBody.append(errBox, list);

      const foot = node("div", undefined, "dg-confirm-dialog__foot");
      const cancelBtn = node("button", "Отмена", "dg-btn dg-btn--outline");
      cancelBtn.type = "button";
      const okBtn = node("button", targetOrderIndex >= 0 ? "Перенести" : "Отделить в новый заказ", "dg-btn dg-btn--primary");
      okBtn.type = "button";
      foot.append(cancelBtn, okBtn);

      splitDlg.append(head, dlgBody, foot);
      document.body.append(splitDlg);

      const closeSplitDlg = () => {
        if (splitDlg.open) splitDlg.close();
        splitDlg.remove();
      };

      const submitSplit = () => {
        const plan = [];
        for (const rc of rowsControls) {
          const val = Math.round(parseLocaleNumber(rc.input.value) * 1000) / 1000;
          if (!Number.isFinite(val) || val <= 0 || val > rc.avail) {
            errBox.textContent = `Для «${rc.item.name || rc.item.article}» укажите количество больше 0 и не больше ${qtyFmt.format(rc.avail)}.`;
            errBox.hidden = false;
            rc.input.focus();
            return;
          }
          plan.push({ item: rc.item, qty: val });
        }
        const transferByItem = new Map(plan.map((p) => [p.item, p.qty]));
        let remaining = 0;
        for (const it of ord.items || []) {
          const moved = transferByItem.get(it) || 0;
          if (Math.round(((Number(it.quantity) || 0) - moved) * 1000) / 1000 > 0) remaining += 1;
        }
        if (remaining === 0) {
          errBox.textContent = "В текущем заказе должна остаться хотя бы одна позиция с положительным количеством.";
          errBox.hidden = false;
          return;
        }
        closeSplitDlg();
        executeSplitPlan(plan, targetOrderIndex);
      };

      closeX.onclick = closeSplitDlg;
      cancelBtn.onclick = closeSplitDlg;
      okBtn.onclick = submitSplit;
      splitDlg.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          submitSplit();
        }
      });
      splitDlg.addEventListener("cancel", (ev) => {
        ev.preventDefault();
        closeSplitDlg();
      });
      splitDlg.showModal();
      rowsControls[0]?.input?.focus();
      rowsControls[0]?.input?.select();
    };

    const startSplitForItems = (itemsToSplit, targetOrderIndex = -1) => {
      const valid = itemsToSplit.filter((it) => (Number(it.quantity) || 0) > 0);
      if (!valid.length) return;
      if (!canOrderSplit()) {
        setBanner("В заказе осталась одна позиция с количеством 1 — отделение невозможно.", "error");
        return;
      }
      const allSelected = valid.length >= (ord.items || []).length;
      const anyMultiQty = valid.some((it) => (Number(it.quantity) || 0) > 1);
      if (!allSelected && !anyMultiQty) {
        executeSplitPlan(valid.map((it) => ({ item: it, qty: Number(it.quantity) || 1 })), targetOrderIndex);
      } else {
        openSplitQuantityDialog(valid, targetOrderIndex);
      }
    };

    splitBtn.onclick = () => {
      const orderedSelected = (ord.items || []).filter((it) => selectedItems.has(it));
      startSplitForItems(orderedSelected);
    };

    const renderPreviewRows = () => {
      const q = previewRowSearch.trim();
      const items = ord.items || [];
      const filtered = q
        ? items.filter((it) => matchesCompactSearchItem(
            q,
            [it.name || it.matchedName || it.title || "", it.article || "", it.brand || ""],
            it.article || "",
          ))
        : items;
      visibleItems = filtered;
      const frag = document.createDocumentFragment();
      for (const item of filtered) {
        const tr = node("tr");
        rowItemMap.set(tr, item);
        renderSingleRow(tr, item);
        frag.append(tr);
      }
      if (!filtered.length) {
        syncTableEmptyState(tbody.closest("table"), {
          visible: true,
          text: "По запросу строки не найдены.",
        });
      } else {
        syncTableEmptyState(tbody.closest("table"), false);
      }
      tbody.replaceChildren(frag);
      syncSelectionUi();
    };

    // Delegated 1C PC model: click/Ctrl+click/Shift+click selects rows, double click opens cell editor, RMB opens context menu
    tbody.addEventListener("click", (e) => {
      if (e.target.closest("input, button, a, select, .doc-picker")) return;
      const tr = e.target.closest("tr");
      const item = tr && rowItemMap.get(tr);
      if (!item) return;
      const res = applyPcRowSelectionClick(e, {
        key: item,
        orderedKeys: visibleItems,
        selectedSet: selectedItems,
        anchorKey: selectionAnchorItem,
      });
      selectionAnchorItem = res.anchorKey;
      syncSelectionUi();
    });

    if (dialog._importPreviewSelectAllShortcut) {
      dialog._importPreviewSelectAllShortcut.destroy();
    }
    dialog._importPreviewSelectAllShortcut = attachPcSelectAllShortcut({
      isActive: () => tbody.isConnected && dialog.open && !tbody.closest("[hidden]"),
      isDialogAllowed: (d) => d === dialog,
      onSelectAll: () => {
        if (!visibleItems.length) return false;
        selectedItems.clear();
        for (const it of visibleItems) selectedItems.add(it);
        selectionAnchorItem = visibleItems[visibleItems.length - 1];
        syncSelectionUi();
        return true;
      },
    });

    tbody.addEventListener("contextmenu", (e) => {
      if (e.target.closest("input, textarea, select")) return;
      const tr = e.target.closest("tr");
      const item = tr && rowItemMap.get(tr);
      if (!item) return;
      e.preventDefault();
      if (!selectedItems.has(item)) {
        selectedItems.clear();
        selectedItems.add(item);
        selectionAnchorItem = item;
        syncSelectionUi();
      }
      const orderedSelected = (ord.items || []).filter((it) => selectedItems.has(it));
      const count = orderedSelected.length;
      const splitAllowed = count > 0 && canOrderSplit();
      const menuItems = [
        {
          label: count > 1
            ? `Отделить выбранные (${count}) в отдельный заказ`
            : "Отделить товар в отдельный заказ",
          icon: ICONS.split || ICONS.plus,
          disabled: !splitAllowed,
          onClick: () => startSplitForItems(orderedSelected),
        },
      ];

      const sameSupplierTargets = preparedOrders
        .map((o, idx) => ({ order: o, idx }))
        .filter(({ order: o, idx }) => idx !== previewOrderIndex && o.counterpartyId === ord.counterpartyId);
      if (sameSupplierTargets.length > 0 && splitAllowed) {
        menuItems.push({ separator: true });
        for (const target of sameSupplierTargets) {
          const targetName = target.order.sourceOrderNumber || target.order.number || `Заказ ${target.idx + 1}`;
          const buyerHint = target.order.customerOrderLabel ? ` · ${target.order.customerOrderLabel}` : "";
          menuItems.push({
            label: `Перенести в заказ №${target.idx + 1} (${targetName}${buyerHint})`,
            icon: ICONS.open,
            onClick: () => startSplitForItems(orderedSelected, target.idx),
          });
        }
      }

      const nameTd = tr.querySelector('td[data-edit-col="name"]');
      menuItems.push({ separator: true });
      menuItems.push({
        label: "Взаимозаменяемые (Проданные…)",
        icon: ICONS.plus,
        onClick: () => openItemReplacementsPicker(item, tr),
      });
      menuItems.push({
        label: "Подобрать / изменить карточку в 1С",
        icon: ICONS.edit,
        onClick: () => {
          if (nameTd) openNameInlineEditor(nameTd, tr, item);
        },
      });
      if (selectedItems.size > 1) {
        menuItems.push({
          label: "Снять выделение",
          onClick: () => {
            selectedItems.clear();
            selectionAnchorItem = null;
            syncSelectionUi();
          },
        });
      }

      previewRowCtx.open(e.clientX, e.clientY, menuItems);
    });

    tbody.addEventListener("dblclick", (e) => {
      if (e.target.closest("input, button, a, select, .doc-picker")) return;
      const td = e.target.closest("td[data-edit-col]");
      if (!td || td.dataset.editing === "1") return;
      const tr = td.closest("tr");
      const item = tr && rowItemMap.get(tr);
      if (!item) return;
      window.getSelection?.()?.removeAllRanges?.();
      const col = td.dataset.editCol;
      if (col === "name") openNameInlineEditor(td, tr, item);
      else if (col === "price" || col === "qty" || col === "sum" || col === "ret") openNumericInlineEditor(td, tr, item, col);
      else if (col === "deliv") openDateInlineEditor(td, tr, item);
    });

    body.replaceChildren(shell);
    renderPreviewRows();
    updateOrderSummary();
  };

  function parseJsonOrders(rawText) {
    let parsed;
    try { parsed = JSON.parse(rawText); } catch {
      throw new Error("Некорректный JSON. Скопируйте заказ кнопкой «В 1С».");
    }
    if (!parsed || typeof parsed !== "object") throw new Error("Некорректный формат заказа.");
    if (parsed.format === "aggregator.supplier-order") return [parsed];
    if (parsed.format === "aggregator.supplier-orders" && Array.isArray(parsed.orders)) return parsed.orders;
    throw new Error("Вставленный текст не содержит маркер заказа агрегатора.");
  }

  async function runPrepare(explicitOrders = null) {
    let ordersToSend;
    try {
      ordersToSend = Array.isArray(explicitOrders)
        ? explicitOrders
        : activeTab === "json"
          ? parseJsonOrders(jsonDraft.trim())
          : await Promise.all(
            [...selectedEntries.values()]
              .filter((e) => !e.imported)
              .map((e) => (e.partial && e.partialInfo?.remainingItems?.length
                ? orderDeltaImportPayload(e.order, e.supplier, e.counterpartyId, e.partialInfo.remainingItems)
                : e.payload)),
          );
    } catch (err) {
      setBanner(err.message, "error");
      return;
    }
    if (!ordersToSend.length) {
      setBanner("Выберите хотя бы один заказ для переноса в 1С.", "error");
      return;
    }
    pendingAbort?.abort();
    const ctrl = pendingAbort = new AbortController();
    primaryBtn.disabled = true;
    setBanner("Подбираем номенклатуру и проверяем заказы в 1С…", "loading");
    try {
      const baseIdByOrderId = new Map();
      for (const o of ordersToSend) {
        if (o?.id && o?.baseOrderId) baseIdByOrderId.set(String(o.id).toLowerCase(), String(o.baseOrderId).toLowerCase());
      }
      const res = await postJson("/api/purchasing/supplier-orders/import/prepare", {
        orders: ordersToSend.map((o) => ({
          id: o.id,
          ...(o.baseOrderId ? { baseOrderId: o.baseOrderId } : {}),
          number: o.number || "",
          sourceOrderNumber: o.sourceOrderNumber || o.number || "",
          supplier: o.supplier || "",
          counterpartyId: o.counterpartyId,
          items: (o.items || []).map((it) => ({
            article: it.article,
            brand: it.brand || "",
            title: it.title || "",
            quantity: Number(it.quantity),
            price: Number(it.price) || 0,
            deliveryDate: it.deliveryDate || "",
            returnDays: it.returnDays ?? 14,
          })),
        })),
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const defOrgId = res.organizationId || "";
      const defOrg = res.organization || "";
      const defWhId = res.warehouseId || "";
      const defWh = res.warehouse || "";
      preparedOrders = (Array.isArray(res.orders) ? res.orders : []).map((ord) => ({
        ...ord,
        baseOrderId: ord.baseOrderId || baseIdByOrderId.get(String(ord.id || "").toLowerCase()) || "",
        organizationId: ord.organizationId || defOrgId,
        organization: ord.organization || defOrg,
        warehouseId: ord.warehouseId || defWhId,
        warehouse: ord.warehouse || defWh,
        items: (ord.items || []).map((it) => ({
          ...it,
          name: it.matchedName || it.title || "",
        })),
      }));
      previewOrderIndex = 0;
      previewRowSearch = "";
      const skipped = Array.isArray(res.alreadyCreatedIds) ? res.alreadyCreatedIds.length : 0;
      setBanner(skipped > 0 ? `Пропущено уже созданных в 1С заказов: ${skipped}.` : "", skipped > 0 ? "success" : "");
      renderPreviewStep();
    } catch (error) {
      if (!ctrl.signal.aborted) {
        const errMsg = error?.message || "Не удалось подготовить импорт в 1С.";
        setBanner(errMsg, "error");
        if (directMode) {
          const retryWrap = node("div", undefined, "dg-related-state is-error");
          const retryText = node("div", errMsg);
          const retryBtn = node("button", "Повторить", "dg-btn dg-btn--outline");
          retryBtn.type = "button";
          retryBtn.style.marginTop = "10px";
          retryBtn.onclick = () => void runPrepare(initialOrders);
          retryWrap.append(retryText, retryBtn);
          body.replaceChildren(retryWrap);
          primaryBtn.disabled = true;
        } else {
          syncStep1Footer();
        }
      }
    } finally {
      if (pendingAbort === ctrl) pendingAbort = null;
    }
  }

  async function runCommit() {
    if (!preparedOrders.length) return;
    const missingIdx = preparedOrders.findIndex((o) => importOrderNeedsMechanic(o) && !o.performerId);
    if (missingIdx >= 0) {
      const missingOrd = preparedOrders[missingIdx];
      if (previewOrderIndex !== missingIdx) {
        previewOrderIndex = missingIdx;
        previewRowSearch = "";
        renderPreviewStep();
      }
      const ordTitle = missingOrd.sourceOrderNumber || missingOrd.number || `№${missingIdx + 1}`;
      setBanner(`Выберите ответственного механика для заказ-наряда (заказ «${ordTitle}») перед проведением.`, "error");
      const perfEl = body.querySelector('input[aria-label="Ответственный механик"]');
      if (perfEl) {
        perfEl.closest(".dg-combo")?.classList.add("dg-required-empty");
        perfEl.focus();
      }
      return;
    }
    pendingAbort?.abort();
    const ctrl = pendingAbort = new AbortController();
    primaryBtn.disabled = backBtn.disabled = true;
    setBanner("Создаём и проводим заказы поставщикам в 1С…", "loading");
    try {
      const res = await postJson("/api/purchasing/supplier-orders/import/commit", {
        orders: preparedOrders.map((ord) => ({
          id: ord.id,
          ...(ord.baseOrderId ? { baseOrderId: ord.baseOrderId } : {}),
          number: ord.number || "",
          sourceOrderNumber: ord.sourceOrderNumber || ord.number || "",
          supplier: ord.supplier || "",
          counterpartyId: ord.counterpartyId,
          customerOrderId: ord.customerOrderId || "",
          ...(ord.newWorkOrder && !ord.customerOrderId ? { newWorkOrder: ord.newWorkOrder } : {}),
          ...(ord.performerId && importOrderNeedsMechanic(ord) ? { performerId: ord.performerId } : {}),
          ...(ord.organizationId ? { organizationId: ord.organizationId } : {}),
          ...(ord.warehouseId ? { warehouseId: ord.warehouseId } : {}),
          items: (ord.items || []).map((it) => ({
            article: it.article,
            brand: it.brand || "",
            title: it.title || "",
            name: it.name || it.matchedName || it.title || "",
            productId: it.productId || "",
            quantity: Number(it.quantity),
            price: Number(it.price) || 0,
            deliveryDate: it.deliveryDate || "",
            returnDays: Number(it.returnDays) || 14,
            ...(Array.isArray(it.replacementIds) && it.replacementIds.length > 0 ? { replacementIds: it.replacementIds } : {}),
          })),
        })),
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      const detail = { created: res.created || [], alreadyExistedCount: res.alreadyExistedCount || 0 };
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("aggregator-supplier-orders-changed", { detail }));
      }
      onImported?.(detail);
      finish();
    } catch (error) {
      if (!ctrl.signal.aborted) {
        setBanner(error?.message || "Не удалось создать заказы в 1С.", "error");
        primaryBtn.disabled = backBtn.disabled = false;
      }
    } finally {
      if (pendingAbort === ctrl) pendingAbort = null;
    }
  }

  // --- Wire Step 1 & Footer Controls ---
  for (const btn of statusBtns) {
    btn.onclick = () => {
      const val = btn.dataset.value || "new";
      if (statusFilter === val) return;
      statusFilter = val;
      for (const b of statusBtns) {
        const on = b.dataset.value === statusFilter;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", String(on));
      }
      if (step === "select" && activeTab !== "json") renderSelectTable();
    };
  }

  for (const def of presetDefs) {
    presetBtns.get(def.id).onclick = () => {
      const f = tabFilters.get(activeTab);
      if (!f) return;
      const needsRange = activeTab === "armtek" || activeTab === "autopiter";
      if (def.days === null) {
        f.from = needsRange ? localDay(-89) : "";
        f.to = needsRange ? localDay(0) : "";
      } else {
        f.from = localDay(-def.days);
        f.to = localDay(0);
      }
      fromInput.value = f.from;
      toInput.value = f.to;
      syncPresetHighlight();
      void loadActiveTab(false);
    };
  }

  const onPeriodInputChange = () => {
    const f = tabFilters.get(activeTab);
    if (!f) return;
    f.from = fromInput.value;
    f.to = toInput.value;
    syncPresetHighlight();
    void loadActiveTab(false);
  };
  fromInput.onchange = onPeriodInputChange;
  toInput.onchange = onPeriodInputChange;

  selClearBtn.onclick = () => {
    selectedEntries.clear();
    if (step === "select" && activeTab !== "json") renderSelectTable();
  };

  backBtn.onclick = () => {
    step = "select";
    cleanupPreview();
    setBanner("");
    syncStep1Controls();
    if (activeTab === "json") renderJsonStep();
    else renderSelectTable();
  };

  primaryBtn.onclick = () => {
    if (step === "select") void runPrepare();
    else void runCommit();
  };

  // --- Mount & Bootstrap Counterparties + First Active Supplier ---
  dialog.append(head, tabsBar, filterToolbar, banner, body, footer);
  document.body.append(dialog);
  dialog.showModal();

  const init = async () => {
    initAbort = new AbortController();
    body.replaceChildren(node("div", "Загружаем список привязанных поставщиков…", "dg-related-state"));
    try {
      const res = await fetch("/api/purchasing/supplier-orders/counterparties", { signal: initAbort.signal });
      const data = await res.json().catch(() => null);
      if (initAbort.signal.aborted) return;
      if (!res.ok) throw new Error(data?.message || "Не удалось получить привязки контрагентов.");
      const list = Array.isArray(data?.counterparties) ? data.counterparties : [];
      mappingsBySupplier = new Map(list.map((m) => [m.supplier, m]));
      const firstMapped = SUPPLIERS.find(([id]) => mappingsBySupplier.has(id))?.[0];
      activeTab = firstMapped || "json";
      syncStep1Controls();
      if (activeTab === "json") {
        setBanner("Настройте привязку поставщиков к контрагентам 1С в настройках или вставьте JSON вручную.", "error");
        renderJsonStep();
      } else {
        await loadActiveTab(false);
      }
    } catch (error) {
      if (!initAbort.signal.aborted) {
        setBanner(error?.message || "Не удалось загрузить привязки поставщиков.", "error");
        body.replaceChildren(node("div", error?.message || "Ошибка загрузки.", "dg-related-state is-error"));
      }
    }
  };
  if (directMode) {
    titleEl.textContent = "Импорт заказа поставщику";
    tabsBar.hidden = true;
    filterToolbar.hidden = true;
    backBtn.hidden = true;
    primaryBtn.disabled = true;
    primaryBtn.textContent = initialOrders.length > 1 ? `Создать и провести в 1С (${initialOrders.length})` : "Создать и провести в 1С";
    body.replaceChildren(node("div", "Подбираем номенклатуру и готовим заказ поставщику в 1С…", "dg-related-state"));
    void runPrepare(initialOrders);
  } else {
    void init();
  }
}
