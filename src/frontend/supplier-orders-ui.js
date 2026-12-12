import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { stockColumnHeader, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { productRowActions } from "./product-row-actions.js";
import { catalogueUrl, productCardButton } from "./product-card.js?v=writeoff-orders-1";
import { createWarningBadgeElement, matchProductWarnings } from "./product-warnings.js";
import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js";
import {
  buildSupplierOrderClipboard,
  formatExportMoney,
  formatExportQuantity,
  prepareSupplierExportData,
  triggerXlsxDownload,
} from "./supplier-order-export.js?v=supplier-export-2";

const LINE_ICON_EDIT = "M12.8 3.2l2 2a1.2 1.2 0 010 1.7l-7.9 7.9-3.4.9.9-3.4 7.9-7.9a1.2 1.2 0 011.5-.2z";
const LINE_ICON_DELETE = "M4.5 4.5l9 9M13.5 4.5l-9 9";

function lineActionIcon(pathData) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function todayIsoDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Samara",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const endpoint = "/api/purchasing/supplier-orders";
const quantity = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const decimals = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const currencyCodes = { 643: "RUB", 810: "RUB", 840: "USD", 978: "EUR", 156: "CNY", 398: "KZT", 933: "BYN",
  826: "GBP", 784: "AED", 392: "JPY", 756: "CHF", 949: "TRY" };
const currencyFormats = new Map();

function formatMoney(value, currency) {
  if (value === null) return "—";
  const code = currencyCodes[currency] ?? currency;
  if (!/^[A-Z]{3}$/.test(code)) return decimals.format(value) + (code ? " " + code : "");
  if (!currencyFormats.has(code)) currencyFormats.set(code, new Intl.NumberFormat("ru-RU", { style: "currency", currency: code }));
  return currencyFormats.get(code).format(value);
}

function formatDate(date) {
  return date ? date.slice(0, 10).split("-").reverse().join(".") : "—";
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function cell(row, value, className, label) {
  const node = element("td", undefined, className);
  node.setAttribute("role", "cell");
  if (label) {
    const caption = element("span", label, "supplier-orders-label");
    caption.setAttribute("aria-hidden", "true");
    node.append(caption);
  }
  node.append(typeof value === "string" ? element("span", value) : value);
  row.append(node);
  return node;
}

async function read(path, controller) {
  const response = await fetch(path, { signal: controller.signal });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.message || "Не удалось получить данные из 1С.");
  }
  return response.json();
}

function createNoteEditor() {
  const dialog = document.getElementById("supplier-note-dialog");
  const form = document.getElementById("supplier-note-form");
  const productName = document.getElementById("supplier-note-product");
  const text = document.getElementById("supplier-note-text");
  const status = document.getElementById("supplier-note-status");
  const current = document.getElementById("supplier-note-current");
  const cancel = document.getElementById("supplier-note-cancel");
  const save = document.getElementById("supplier-note-save");
  let editing;

  function setSaving(saving) {
    text.readOnly = save.disabled = cancel.disabled = saving;
  }

  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (save.disabled) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    editing = undefined;
    text.value = current.textContent = status.textContent = "";
    productName.replaceChildren();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const state = editing;
    if (!state || save.disabled) return;
    const draft = text.value.trim();
    if (draft === (state.product.note?.text ?? "")) {
      dialog.close();
      return;
    }
    setSaving(true);
    status.textContent = "Сохраняем…";
    try {
      const response = await fetch(`${endpoint}/${state.orderId}/items/${state.product.noteKey}/note`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: draft, revision: state.product.note?.revision ?? null }),
        signal: AbortSignal.timeout(10000),
      });
      const result = await response.json().catch(() => null);
      if (editing !== state || !dialog.open) return;
      if (!result || !response.ok && response.status !== 409) {
        status.textContent = result?.message || "Не удалось сохранить заметку. Повторите попытку.";
        return;
      }
      state.product.note = result.note;
      state.updateButton();
      if (response.ok) {
        dialog.close();
      } else {
        status.textContent = "Заметку уже изменили. Сверьте текст и сохраните снова.";
        current.textContent = result.note?.text ?? "Заметка очищена.";
        current.hidden = false;
      }
    } catch {
      if (editing === state && dialog.open) status.textContent = "Не удалось сохранить заметку. Повторите попытку.";
    } finally {
      if (editing === state) setSaving(false);
    }
  });

  return {
    open(orderId, product, updateButton, cardUrl) {
      editing = { orderId, product, updateButton };
      productName.replaceChildren(
        cardUrl && product.productId
          ? productCardButton({ id: product.productId, name: product.name }, cardUrl, () => { dialog.close(); })
          : document.createTextNode(product.name),
      );
      text.value = product.note?.text ?? "";
      status.textContent = "";
      current.hidden = true;
      setSaving(false);
      dialog.showModal();
    },
    close() { if (dialog.open) dialog.close(); },
  };
}

export function bootstrapSupplierOrders(section, productPricing) {
  const byId = (id) => document.getElementById(id);
  const rows = byId("supplier-orders-rows");
  const status = byId("supplier-orders-status");
  const search = byId("supplier-orders-search");
  const queryInput = byId("supplier-orders-query");
  const sortButtons = [...section.querySelectorAll("[data-supplier-sort]")];
  const refresh = byId("supplier-orders-refresh");
  const more = byId("supplier-orders-more");
  const pagination = byId("supplier-orders-pagination");
  const dialog = byId("supplier-order-dialog");
  const orderCardProofs = new Map();
  let currentOrder = null;

  const resolveOrderCardUrl = (product) => {
    const user = window.aggregatorAuthState?.user;
    if (!user || user.isAdmin || user.permissions?.includes("nomenclature")) {
      return catalogueUrl(product);
    }
    const id = product?.id || product?.productId;
    const proof = id ? orderCardProofs.get(id) : null;
    if (currentOrder?.id && id && proof) {
      return `${endpoint}/${encodeURIComponent(currentOrder.id)}/products/${encodeURIComponent(id)}?grant=${encodeURIComponent(proof)}`;
    }
    return null;
  };
  const stockPopover = createIncomingPopover(dialog, "supplier-order-stock-popover", productCardButton, resolveOrderCardUrl);
  const noteEditor = createNoteEditor();
  const title = byId("supplier-order-title");
  const date = byId("supplier-order-date");
  const feedback = byId("supplier-order-status");
  const facts = byId("supplier-order-facts");
  const goodsHead = byId("supplier-order-goods-head");
  const goodsTitle = byId("supplier-order-goods-title");
  const addToggle = byId("supplier-order-add-toggle");
  const addPanel = byId("supplier-order-add-panel");
  const mutationStatus = byId("supplier-order-mutation-status");
  const goodsTable = byId("supplier-order-goods");
  const footer = byId("supplier-order-footer");
  const total = byId("supplier-order-total");
  const retry = byId("supplier-order-retry");
  const modeSwitch = byId("supplier-order-mode-switch");
  const modeWorkBtn = byId("supplier-order-mode-work");
  const modeExportBtn = byId("supplier-order-mode-export");
  const exportView = byId("supplier-order-export-view");
  const exportPricesWrap = byId("supplier-export-prices-wrap");
  const exportPricesCheck = byId("supplier-export-prices");
  const exportUnreceivedWrap = byId("supplier-export-unreceived-wrap");
  const exportUnreceivedCheck = byId("supplier-export-unreceived");
  const exportSelectToggle = byId("supplier-export-select-toggle");
  const exportCopyStatus = byId("supplier-export-copy-status");
  const exportCopyBtn = byId("supplier-export-copy");
  const exportXlsxBtn = byId("supplier-export-xlsx");
  const exportSheetTitle = byId("supplier-export-sheet-title");
  const exportSheetSupplier = byId("supplier-export-sheet-supplier");
  const exportSheetSummary = byId("supplier-export-sheet-summary");
  const exportColumns = byId("supplier-export-columns");
  const exportRows = byId("supplier-export-rows");
  const exportFoot = byId("supplier-export-foot");
  const exportEmpty = byId("supplier-export-empty");

  let active = false;
  let nextCursor = null;
  let listRead;
  let searchTimer;
  let query = "";
  let sortField = "date";
  let direction = "desc";
  let orderRead;
  let selected;
  let mutationController = null;
  let productSearchController = null;
  let productSearchTimer = 0;
  let mutating = false;
  let editingLineKey = null;
  let deletingLineKey = null;
  let dialogMode = "work";
  let exportIncludePrices = true;
  let exportOnlyUnreceived = false;
  let exportSelecting = false;
  let exportCopyTimer = 0;
  const exportExcludedIndices = new Set();
  const seen = new Set();
  const listRowRefs = new Map();

  function formatPositionsCount(count) {
    const abs = Math.abs(count) % 100;
    const mod10 = abs % 10;
    if (abs >= 11 && abs <= 19) return `${count} позиций`;
    if (mod10 === 1) return `${count} позиция`;
    if (mod10 >= 2 && mod10 <= 4) return `${count} позиции`;
    return `${count} позиций`;
  }

  function setExportCopyFeedback(message, isError = false) {
    clearTimeout(exportCopyTimer);
    if (!exportCopyStatus) return;
    exportCopyStatus.textContent = message || "";
    exportCopyStatus.dataset.tone = isError ? "error" : "";
    if (message) {
      exportCopyTimer = window.setTimeout(() => {
        if (exportCopyStatus) exportCopyStatus.textContent = "";
      }, 2400);
    }
  }

  function clearExportDom() {
    exportColumns?.replaceChildren();
    exportRows?.replaceChildren();
    exportFoot?.replaceChildren();
    if (exportView) exportView.hidden = true;
    dialog.classList.remove("supplier-orders-dialog--export");
    setExportCopyFeedback("");
  }

  function resetExportState() {
    dialogMode = "work";
    exportIncludePrices = true;
    exportOnlyUnreceived = false;
    exportSelecting = false;
    exportExcludedIndices.clear();
    if (exportPricesCheck) exportPricesCheck.checked = true;
    if (exportUnreceivedCheck) exportUnreceivedCheck.checked = false;
    if (exportSelectToggle) {
      exportSelectToggle.setAttribute("aria-pressed", "false");
      exportSelectToggle.textContent = "Выбрать позиции";
    }
    if (modeWorkBtn) modeWorkBtn.setAttribute("aria-pressed", "true");
    if (modeExportBtn) modeExportBtn.setAttribute("aria-pressed", "false");
    clearExportDom();
  }

  function getExportData(order) {
    return prepareSupplierExportData(order, {
      includePrices: exportIncludePrices,
      onlyUnreceived: exportOnlyUnreceived,
      excludedIndices: exportExcludedIndices,
    });
  }

  function renderExportView(order) {
    if (!order || !exportView || !exportColumns || !exportRows || !exportFoot) return;
    const data = getExportData(order);

    if (exportPricesWrap) exportPricesWrap.hidden = !data.hasPrices;
    if (exportPricesCheck) exportPricesCheck.checked = data.includePrices;
    if (exportUnreceivedWrap) exportUnreceivedWrap.hidden = !data.hasMixedReceipt;
    if (exportUnreceivedCheck) exportUnreceivedCheck.checked = data.onlyUnreceived;
    if (exportSelectToggle) {
      const excludedCount = data.candidateRows.length - data.rows.length;
      exportSelectToggle.setAttribute("aria-pressed", String(exportSelecting));
      exportSelectToggle.textContent = exportSelecting
        ? "Готово"
        : excludedCount > 0
          ? `Выбрано ${data.rows.length} из ${data.candidateRows.length}`
          : "Выбрать позиции";
    }

    const titleText = data.dateText
      ? `Заказ поставщику № ${data.number} от ${data.dateText}`
      : `Заказ поставщику № ${data.number}`;
    if (exportSheetTitle) exportSheetTitle.textContent = titleText;
    if (exportSheetSupplier) {
      exportSheetSupplier.textContent = data.supplier ? `Поставщик: ${data.supplier}` : "";
      exportSheetSupplier.hidden = !data.supplier;
    }
    if (exportSheetSummary) {
      exportSheetSummary.textContent = `${formatPositionsCount(data.rows.length)} · ${formatExportQuantity(data.totalQuantity)} шт.`;
    }

    const headNodes = [];
    if (exportSelecting) {
      const checkTh = element("th", undefined, "supplier-export-col-check");
      checkTh.scope = "col";
      const allBox = element("input");
      allBox.type = "checkbox";
      allBox.setAttribute("aria-label", "Выбрать все позиции");
      const allSelected = data.candidateRows.length > 0 && data.rows.length === data.candidateRows.length;
      const someSelected = data.rows.length > 0 && data.rows.length < data.candidateRows.length;
      allBox.checked = allSelected;
      allBox.indeterminate = someSelected;
      allBox.addEventListener("change", () => {
        if (allBox.checked) {
          for (const row of data.candidateRows) exportExcludedIndices.delete(row.sourceIndex);
        } else {
          for (const row of data.candidateRows) exportExcludedIndices.add(row.sourceIndex);
        }
        renderExportView(order);
      });
      checkTh.append(allBox);
      headNodes.push(checkTh);
    }

    const columns = [
      ["index", "№"],
      ["name", "Наименование"],
      ["article", "Артикул"],
      ["qty", "Кол-во"],
    ];
    if (data.includePrices) {
      columns.push(["price", "Цена"], ["amount", "Сумма"]);
    }
    for (const [key, label] of columns) {
      const th = element("th", label, `supplier-export-col-${key}`);
      th.scope = "col";
      headNodes.push(th);
    }
    exportColumns.replaceChildren(...headNodes);

    const displayRows = exportSelecting ? data.candidateRows : data.rows;
    const bodyFrag = document.createDocumentFragment();
    let visibleNumber = 0;
    for (const item of displayRows) {
      const tr = element("tr", undefined, item.selected ? "" : "is-excluded");
      if (exportSelecting) {
        const checkTd = element("td", undefined, "supplier-export-col-check");
        const box = element("input");
        box.type = "checkbox";
        box.checked = item.selected;
        box.setAttribute("aria-label", `Включить позицию: ${item.name}`);
        box.addEventListener("change", () => {
          if (box.checked) exportExcludedIndices.delete(item.sourceIndex);
          else exportExcludedIndices.add(item.sourceIndex);
          renderExportView(order);
        });
        checkTd.append(box);
        tr.append(checkTd);
      }
      if (item.selected) visibleNumber++;
      tr.append(
        element("td", item.selected ? String(visibleNumber) : "—", "supplier-export-col-index"),
        element("td", item.name, "supplier-export-col-name"),
        element("td", item.article || "—", "supplier-export-col-article"),
        element("td", formatExportQuantity(item.quantity), "supplier-export-col-qty"),
      );
      if (data.includePrices) {
        tr.append(
          element("td", formatExportMoney(item.price, data.currency), "supplier-export-col-price"),
          element("td", formatExportMoney(item.amount, data.currency), "supplier-export-col-amount"),
        );
      }
      bodyFrag.append(tr);
    }
    exportRows.replaceChildren(bodyFrag);

    if (data.rows.length > 0) {
      const footRow = element("tr");
      const labelTd = element("td", "Итого", "supplier-export-foot-label");
      labelTd.colSpan = exportSelecting ? 4 : 3;
      const qtyTd = element("td", formatExportQuantity(data.totalQuantity), "supplier-export-col-qty");
      footRow.append(labelTd, qtyTd);
      if (data.includePrices) {
        footRow.append(
          element("td", "", "supplier-export-col-price"),
          element("td", formatExportMoney(data.totalAmount, data.currency), "supplier-export-col-amount supplier-export-foot-total"),
        );
      }
      exportFoot.replaceChildren(footRow);
    } else {
      exportFoot.replaceChildren();
    }

    const hasRows = data.rows.length > 0;
    const tableWrap = exportView.querySelector(".supplier-export-table-wrap");
    if (tableWrap) tableWrap.hidden = !displayRows.length;
    if (exportEmpty) exportEmpty.hidden = hasRows;
    if (exportCopyBtn) exportCopyBtn.disabled = !hasRows;
    if (exportXlsxBtn) exportXlsxBtn.disabled = !hasRows;
  }

  function setDialogMode(nextMode) {
    if (!currentOrder) return;
    const mode = nextMode === "export" && currentOrder.products.length > 0 ? "export" : "work";
    dialogMode = mode;
    if (modeWorkBtn) modeWorkBtn.setAttribute("aria-pressed", String(mode === "work"));
    if (modeExportBtn) modeExportBtn.setAttribute("aria-pressed", String(mode === "export"));

    if (mode === "export") {
      stockPopover.close();
      closeAddPanel();
      if (editingLineKey || deletingLineKey) {
        editingLineKey = deletingLineKey = null;
        renderProducts(currentOrder.products, currentOrder);
      }
      facts.hidden = true;
      if (goodsHead) goodsHead.hidden = true;
      goodsTitle.hidden = true;
      if (mutationStatus) mutationStatus.hidden = true;
      goodsTable.hidden = true;
      footer.hidden = true;
      dialog.classList.add("supplier-orders-dialog--export");
      if (exportView) exportView.hidden = false;
      renderExportView(currentOrder);
      byId("supplier-order-content").scrollTop = 0;
      return;
    }

    exportSelecting = false;
    clearExportDom();
    facts.hidden = !facts.childElementCount;
    if (goodsHead) goodsHead.hidden = false;
    goodsTitle.hidden = false;
    if (mutationStatus) mutationStatus.hidden = !mutationStatus.textContent;
    goodsTable.hidden = !currentOrder.products.length;
    footer.hidden = currentOrder.amount === null;
  }

  function setMutationMessage(message, tone = "") {
    if (!mutationStatus) return;
    mutationStatus.textContent = message || "";
    mutationStatus.hidden = !message;
    mutationStatus.classList.toggle("is-error", tone === "error");
    mutationStatus.classList.toggle("is-warning", tone === "warning");
  }

  function syncListRow(order) {
    const entry = listRowRefs.get(order.id);
    if (!entry) return;
    entry.order.amount = order.amount;
    const moneyCell = entry.row.querySelector(".supplier-orders-money span:last-child");
    if (moneyCell) moneyCell.textContent = formatMoney(order.amount, order.currency);
  }

  function updateOrderProofs(order) {
    orderCardProofs.clear();
    if (!order?.products) return;
    for (const product of order.products) {
      if (product.productId && product.cardProof) {
        orderCardProofs.set(product.productId, product.cardProof);
      }
      if (product.replacementCardProofs && typeof product.replacementCardProofs === "object") {
        for (const [repId, proof] of Object.entries(product.replacementCardProofs)) {
          if (repId && proof) orderCardProofs.set(repId, proof);
        }
      }
    }
  }

  function closeAddPanel() {
    clearTimeout(productSearchTimer);
    productSearchController?.abort();
    productSearchController = null;
    if (addPanel) {
      addPanel.hidden = true;
      addPanel.replaceChildren();
    }
    if (addToggle) addToggle.setAttribute("aria-expanded", "false");
  }

  function openAddPanel() {
    if (!currentOrder || !addPanel) return;
    if (!addPanel.hidden) {
      closeAddPanel();
      return;
    }
    const order = currentOrder;
    const pricedSupplier = !order.market;
    let pickedProduct = null;

    addPanel.replaceChildren();
    const form = element("form", undefined, "supplier-order-add-form");
    const headingRow = element("div", undefined, "supplier-order-add-form__head");
    headingRow.append(element("strong", "Добавить товар в заказ"));
    const closeBtn = element("button", "×", "supplier-order-add-form__close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Закрыть добавление товара");
    closeBtn.addEventListener("click", closeAddPanel);
    headingRow.append(closeBtn);

    const searchField = element("div", undefined, "supplier-order-add-field supplier-order-add-field--search");
    const searchHead = element("div", undefined, "supplier-order-add-search-head");
    const searchLabel = element("label", "Товар из каталога 1С");
    const searchInput = element("input");
    searchInput.id = "supplier-order-add-search";
    searchLabel.htmlFor = searchInput.id;
    const quickCreateBtn = element("button", "+ Создать новый товар", "supplier-order-add-create-top");
    quickCreateBtn.type = "button";
    quickCreateBtn.addEventListener("click", () => {
      openCreateNomenclatureDialog({
        initialQuery: searchInput.value.trim(),
        apiBase: endpoint,
        trigger: quickCreateBtn,
        onCreated: (created) => selectPickedProduct(created),
        onOpenExisting: (existing) => selectPickedProduct(existing),
      });
    });
    searchHead.append(searchLabel, quickCreateBtn);
    searchInput.type = "search";
    searchInput.maxLength = 100;
    searchInput.autocomplete = "off";
    searchInput.placeholder = "Введите название или артикул (от 2 символов)…";
    searchField.append(searchHead, searchInput);

    const resultsBox = element("div", undefined, "supplier-order-add-results");
    resultsBox.hidden = true;
    const pickedBox = element("div", undefined, "supplier-order-add-picked");
    pickedBox.hidden = true;

    const fieldsGrid = element("div", undefined, "supplier-order-add-fields");
    const qtyField = element("label", undefined, "supplier-order-add-field");
    qtyField.append(element("span", "Количество"));
    const qtyInput = element("input");
    qtyInput.type = "number";
    qtyInput.min = "0.001";
    qtyInput.max = "1000000";
    qtyInput.step = "any";
    qtyInput.value = "1";
    qtyInput.required = true;
    qtyField.append(qtyInput);
    fieldsGrid.append(qtyField);

    let priceInput = null;
    let returnDaysInput = null;
    let expectedDateInput = null;
    if (pricedSupplier) {
      const priceField = element("label", undefined, "supplier-order-add-field");
      priceField.append(element("span", "Цена, ₽ *"));
      priceInput = element("input");
      priceInput.type = "number";
      priceInput.min = "0.01";
      priceInput.max = "1000000000000";
      priceInput.step = "0.01";
      priceInput.required = true;
      priceInput.placeholder = "Обязательно";
      priceField.append(priceInput);

      const retField = element("label", undefined, "supplier-order-add-field");
      retField.append(element("span", "Дней на возврат *"));
      returnDaysInput = element("input");
      returnDaysInput.type = "number";
      returnDaysInput.min = "1";
      returnDaysInput.max = "9999";
      returnDaysInput.step = "1";
      returnDaysInput.required = true;
      returnDaysInput.value = "14";
      returnDaysInput.placeholder = "14";
      retField.append(returnDaysInput);

      const dateField = element("label", undefined, "supplier-order-add-field");
      dateField.append(element("span", "Дата поступления *"));
      expectedDateInput = element("input");
      expectedDateInput.type = "date";
      expectedDateInput.required = true;
      expectedDateInput.value = todayIsoDate();
      dateField.append(expectedDateInput);

      fieldsGrid.append(priceField, retField, dateField);
    }

    const panelFeedback = element("p", "", "supplier-orders-feedback supplier-order-add-feedback");
    panelFeedback.setAttribute("role", "status");

    const actionsRow = element("div", undefined, "supplier-order-add-actions");
    const cancelBtn = element("button", "Отмена", "btn btn-light btn-sm");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", closeAddPanel);
    const submitBtn = element("button", "Добавить в заказ", "btn btn-primary btn-sm");
    submitBtn.type = "submit";
    submitBtn.disabled = true;
    actionsRow.append(cancelBtn, submitBtn);

    const renderPicked = () => {
      pickedBox.replaceChildren();
      if (!pickedProduct) {
        pickedBox.hidden = true;
        submitBtn.disabled = true;
        return;
      }
      pickedBox.hidden = false;
      submitBtn.disabled = mutating;
      const meta = [pickedProduct.brand, pickedProduct.article].filter(Boolean).join(" · ");
      const info = element("div", undefined, "supplier-order-add-picked__info");
      info.append(element("strong", pickedProduct.name));
      if (meta) info.append(element("span", meta));
      const clearPick = element("button", "Выбрать другой", "btn btn-light btn-sm");
      clearPick.type = "button";
      clearPick.addEventListener("click", () => {
        pickedProduct = null;
        renderPicked();
        searchInput.focus();
      });
      pickedBox.append(info, clearPick);
    };

    const selectPickedProduct = (item) => {
      pickedProduct = {
        id: item.id,
        name: item.name || "",
        article: item.article || "",
        brand: item.brand || "",
      };
      resultsBox.hidden = true;
      resultsBox.replaceChildren();
      panelFeedback.textContent = "";
      renderPicked();
      if (pricedSupplier && priceInput && !priceInput.value.trim() && Number.isFinite(item.purchasePrice) && item.purchasePrice > 0) {
        priceInput.value = String(item.purchasePrice);
      }
      if (pricedSupplier && priceInput && !priceInput.value.trim()) {
        priceInput.focus();
      } else {
        qtyInput.focus();
        qtyInput.select();
      }
    };

    const appendCreateProductOption = (term, isEmpty) => {
      if (isEmpty) {
        resultsBox.append(element("p", "В каталоге 1С ничего не найдено.", "supplier-order-add-empty"));
      }
      const createBtn = element("button", undefined, "supplier-order-add-option supplier-order-add-option--create");
      createBtn.type = "button";
      createBtn.append(
        element("span", `+ Создать новую номенклатуру «${term}»`, "supplier-order-add-option__name"),
        element("span", "Создать карточку в 1С и сразу выбрать для этого заказа", "supplier-order-add-option__meta"),
      );
      createBtn.addEventListener("click", () => {
        openCreateNomenclatureDialog({
          initialQuery: term,
          apiBase: endpoint,
          trigger: createBtn,
          onCreated: (created) => selectPickedProduct(created),
          onOpenExisting: (existing) => selectPickedProduct(existing),
        });
      });
      resultsBox.append(createBtn);
    };

    const runProductSearch = async (term) => {
      productSearchController?.abort();
      if (term.length < 2) {
        resultsBox.hidden = true;
        resultsBox.replaceChildren();
        panelFeedback.textContent = "";
        return;
      }
      const controller = new AbortController();
      productSearchController = controller;
      panelFeedback.textContent = "Ищем товары в 1С…";
      try {
        const payload = await read(`${endpoint}/products/search?q=${encodeURIComponent(term)}`, controller);
        if (controller.signal.aborted) return;
        const items = Array.isArray(payload?.items) ? payload.items : [];
        resultsBox.replaceChildren();
        panelFeedback.textContent = "";
        appendCreateProductOption(term, items.length === 0);
        const frag = document.createDocumentFragment();
        for (const item of items) {
          const option = element("button", undefined, "supplier-order-add-option");
          option.type = "button";
          option.append(element("span", item.name, "supplier-order-add-option__name"));
          const sub = [item.brand, item.article].filter(Boolean).join(" · ");
          if (sub) option.append(element("span", sub, "supplier-order-add-option__meta"));
          option.addEventListener("click", () => selectPickedProduct(item));
          frag.append(option);
        }
        resultsBox.append(frag);
        resultsBox.hidden = false;
      } catch (error) {
        if (!controller.signal.aborted) {
          resultsBox.hidden = true;
          panelFeedback.textContent = error.message || "Не удалось выполнить поиск товаров.";
        }
      } finally {
        if (productSearchController === controller) productSearchController = null;
      }
    };

    searchInput.addEventListener("input", () => {
      clearTimeout(productSearchTimer);
      const term = searchInput.value.trim();
      if (term.length < 2) {
        productSearchController?.abort();
        resultsBox.hidden = true;
        resultsBox.replaceChildren();
        panelFeedback.textContent = "";
        return;
      }
      productSearchTimer = window.setTimeout(() => { void runProductSearch(term); }, 250);
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!pickedProduct || mutating || !currentOrder) return;
      const qtyVal = Number(qtyInput.value);
      if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
        panelFeedback.textContent = "Укажите корректное количество.";
        return;
      }
      const body = { productId: pickedProduct.id, quantity: qtyVal };
      if (pricedSupplier) {
        const priceVal = Number(priceInput?.value);
        if (!priceInput?.value.trim() || !Number.isFinite(priceVal) || priceVal <= 0) {
          panelFeedback.textContent = "Укажите цену больше нуля (без цены проведение заказа невозможно).";
          priceInput?.focus();
          return;
        }
        body.price = priceVal;

        const retVal = Number(returnDaysInput?.value);
        if (!returnDaysInput?.value.trim() || !Number.isInteger(retVal) || retVal < 1 || retVal > 9999) {
          panelFeedback.textContent = "Укажите количество дней на возврат (целое число от 1 до 9999).";
          returnDaysInput?.focus();
          return;
        }
        body.returnDays = retVal;

        const dateVal = expectedDateInput?.value.trim() || "";
        if (!dateVal) {
          panelFeedback.textContent = "Укажите дату поступления.";
          expectedDateInput?.focus();
          return;
        }
        body.expectedDate = dateVal;
      }
      mutating = true;
      submitBtn.disabled = cancelBtn.disabled = true;
      panelFeedback.textContent = "Добавляем товар в заказ 1С…";
      setMutationMessage("");
      mutationController?.abort();
      const controller = new AbortController();
      mutationController = controller;
      try {
        const response = await fetch(`${endpoint}/${encodeURIComponent(currentOrder.id)}/products`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        });
        const payload = await response.json().catch(() => null);
        if (controller.signal.aborted || !dialog.open) return;
        if (!response.ok || !payload?.ok) {
          panelFeedback.textContent = payload?.message || "Не удалось добавить товар в заказ.";
          return;
        }
        closeAddPanel();
        if (payload.order) {
          applyUpdatedOrder(payload.order);
        } else {
          await show(selected || currentOrder);
        }
        setMutationMessage(
          payload.warning || `Товар «${pickedProduct.name}» добавлен в заказ.`,
          payload.warning ? "warning" : "",
        );
      } catch (error) {
        if (!controller.signal.aborted && dialog.open) {
          panelFeedback.textContent = error?.message || "Не удалось добавить товар в заказ.";
        }
      } finally {
        if (mutationController === controller) mutationController = null;
        mutating = false;
        if (submitBtn.isConnected) {
          submitBtn.disabled = !pickedProduct;
          cancelBtn.disabled = false;
        }
      }
    });

    form.append(headingRow, searchField, resultsBox, pickedBox, fieldsGrid, panelFeedback, actionsRow);
    addPanel.append(form);
    addPanel.hidden = false;
    addToggle?.setAttribute("aria-expanded", "true");
    searchInput.focus();
  }

  function applyUpdatedOrder(order) {
    currentOrder = order;
    editingLineKey = null;
    deletingLineKey = null;
    exportExcludedIndices.clear();
    exportSelecting = false;
    updateOrderProofs(order);
    syncListRow(order);
    feedback.textContent = "";
    title.textContent = `Заказ поставщику № ${order.number}`;
    date.textContent = formatDate(order.date);
    renderOrder(order);
  }

  async function saveLineEdit(order, product, payloadBody, rowFeedback, disableControls) {
    if (mutating) return;
    mutating = true;
    disableControls(true);
    rowFeedback.textContent = "Сохраняем изменения в 1С…";
    setMutationMessage("");
    mutationController?.abort();
    const controller = new AbortController();
    mutationController = controller;
    try {
      const response = await fetch(
        `${endpoint}/${encodeURIComponent(order.id)}/products/${encodeURIComponent(String(product.lineNumber))}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payloadBody),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        },
      );
      const payload = await response.json().catch(() => null);
      if (controller.signal.aborted || !dialog.open) return;
      if (!response.ok || !payload?.ok) {
        rowFeedback.textContent = payload?.message || "Не удалось изменить строку заказа.";
        return;
      }
      if (payload.order) {
        applyUpdatedOrder(payload.order);
      } else {
        editingLineKey = null;
        await show(selected || order);
      }
      setMutationMessage(
        payload.warning || `Строка «${product.name}» обновлена.`,
        payload.warning ? "warning" : "",
      );
    } catch (error) {
      if (!controller.signal.aborted && dialog.open) {
        rowFeedback.textContent = error?.message || "Не удалось изменить строку заказа.";
      }
    } finally {
      if (mutationController === controller) mutationController = null;
      mutating = false;
      disableControls(false);
    }
  }

  async function deleteOrderLine(order, product, rowFeedback, disableControls) {
    if (mutating) return;
    mutating = true;
    disableControls(true);
    rowFeedback.textContent = "Удаляем строку из заказа 1С…";
    setMutationMessage("");
    mutationController?.abort();
    const controller = new AbortController();
    mutationController = controller;
    try {
      const response = await fetch(
        `${endpoint}/${encodeURIComponent(order.id)}/products/${encodeURIComponent(String(product.lineNumber))}?productId=${encodeURIComponent(product.productId)}`,
        {
          method: "DELETE",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]),
        },
      );
      const payload = await response.json().catch(() => null);
      if (controller.signal.aborted || !dialog.open) return;
      if (!response.ok || !payload?.ok) {
        rowFeedback.textContent = payload?.message || "Не удалось удалить строку заказа.";
        return;
      }
      if (payload.order) {
        applyUpdatedOrder(payload.order);
      } else {
        deletingLineKey = null;
        await show(selected || order);
      }
      setMutationMessage(
        payload.warning || `Строка «${product.name}» удалена из заказа.`,
        payload.warning ? "warning" : "",
      );
    } catch (error) {
      if (!controller.signal.aborted && dialog.open) {
        rowFeedback.textContent = error?.message || "Не удалось удалить строку заказа.";
      }
    } finally {
      if (mutationController === controller) mutationController = null;
      mutating = false;
      disableControls(false);
    }
  }

  function renderRow(order) {
    const row = element("tr");
    row.setAttribute("role", "row");
    const number = element("button", order.number, "repair-order-link supplier-orders-number");
    number.type = "button";
    number.setAttribute("aria-label", `Открыть заказ № ${order.number}`);
    number.addEventListener("click", () => void show(order));

    cell(row, formatDate(order.date), "supplier-orders-date");
    cell(row, number, "supplier-orders-link");
    cell(row, order.supplier || "—", "supplier-orders-supplier");
    cell(row, order.buyer || "—", order.buyer ? "supplier-orders-buyer" : "supplier-orders-blank", "Покупатель");
    cell(row, formatMoney(order.amount, order.currency), order.amount === null ? "supplier-orders-money supplier-orders-blank" : "supplier-orders-money", "Сумма");
    row.addEventListener("click", (event) => {
      if (event.target.closest("button") || !window.getSelection()?.isCollapsed) return;
      number.focus({ preventScroll: true });
      void show(order);
    });
    listRowRefs.set(order.id, { row, order });
    return row;
  }

  function clearRows() {
    rows.replaceChildren();
    seen.clear();
    listRowRefs.clear();
    nextCursor = null;
    pagination.hidden = true;
  }

  function cancelList() {
    listRead?.controller.abort();
    listRead = undefined;
    rows.removeAttribute("aria-busy");
    refresh.disabled = more.disabled = false;
  }

  function normalizedQuery() {
    return queryInput.value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
  }

  async function loadList(append = false) {
    clearTimeout(searchTimer);
    const params = new URLSearchParams();
    if (sortField !== "date" || direction !== "desc") {
      params.set("sort", sortField);
      params.set("direction", direction);
    }
    if (query) params.set("q", query);
    const key = params.toString();
    if (!active || append && (!nextCursor || listRead) || listRead?.key === key && !listRead.append) return;
    cancelList();
    if (append) params.set("after", nextCursor);
    else clearRows();
    const controller = new AbortController();
    const request = { controller, key, append };
    listRead = request;
    refresh.disabled = more.disabled = true;
    rows.setAttribute("aria-busy", "true");
    status.textContent = append ? "Загружаются следующие заказы…" : query ? "Выполняется поиск…" : "Загружаются заказы…";
    try {
      const page = await read(params.size ? `${endpoint}?${params}` : endpoint, controller);
      if (controller.signal.aborted) return;
      const batch = document.createDocumentFragment();
      for (const order of page.orders) {
        if (seen.has(order.id)) continue;
        seen.add(order.id);
        batch.append(renderRow(order));
      }
      rows.append(batch);
      nextCursor = page.nextCursor;
      pagination.hidden = !nextCursor;
      status.textContent = seen.size ? "" : query ? "Заказы по запросу не найдены." : "Нет заказов поставщикам в работе.";
      if (append && !nextCursor) {
        const last = rows.lastElementChild?.querySelector(".supplier-orders-number");
        last?.focus({ preventScroll: true });
      }
    } catch (error) {
      if (!controller.signal.aborted) status.textContent = error.message;
    } finally {
      if (listRead === request) {
        listRead = undefined;
        rows.removeAttribute("aria-busy");
        refresh.disabled = more.disabled = false;
      }
    }
  }

  function renderProducts(products, order) {
    const pricedSupplier = !order.market;
    const titles = [["name", "Номенклатура"], ["article", "Артикул"], ["quantity", "Количество"]];
    if (pricedSupplier) titles.push(["price", "Цена"]);
    titles.push(["stock", "Остаток"]);
    if (pricedSupplier) titles.push(["returnDays", "Дней на возврат"], ["expectedDate", "Дата поступления"], ["amount", "Сумма"]);
    titles.push(["receipt", "Поступление"]);
    byId("supplier-order-columns").replaceChildren(...titles.map(([key, label]) => {
      const node = element("th", key === "stock" ? undefined : label, `supplier-order-${key}`);
      if (key === "stock") {
        node.append(stockColumnHeader(label));
        node.title = "Остаток с учётом заказов: оригинал и замена";
      }
      node.scope = "col";
      node.setAttribute("role", "columnheader");
      return node;
    }));
    const colSpan = titles.length;
    const batch = document.createDocumentFragment();
    for (const product of products) {
      const row = element("tr");
      row.setAttribute("role", "row");
      const lineKey = product.lineNumber && product.productId ? `${product.lineNumber}:${product.productId}` : null;
      const values = {
        ...product, article: product.article || "—", quantity: quantity.format(product.quantity),
        stock: stockQuantity(product, product.stock, stockPopover, undefined, { mobileTags: true }), returnDays: quantity.format(product.returnDays),
        price: formatMoney(product.price, order.currency), amount: formatMoney(product.amount, order.currency),
        expectedDate: formatDate(product.expectedDate),
      };
      const name = document.createDocumentFragment();
      const actions = productRowActions(product, productPricing?.available() ? productPricing.open : undefined);
      const cardProduct = { id: product.productId, name: product.name };
      const cardUrl = resolveOrderCardUrl(cardProduct);
      const inferredBrand = product.brand
        || (typeof product.name === "string" && product.name.includes("|") ? product.name.split("|").pop().trim() : "");
      const warningBadge = createWarningBadgeElement(matchProductWarnings({
        title: product.name,
        article: product.article,
        brand: inferredBrand,
      }));
      if (warningBadge) row.classList.add("offer-row--has-warning");
      name.append(cardUrl ? productCardButton(cardProduct, cardUrl, () => { stockPopover.close(); })
        : element("span", product.name));
      if (warningBadge) name.append(" ", warningBadge);
      name.append(actions);
      if (product.noteKey) {
        const button = element("button", undefined, "supplier-note-button");
        const icon = element("img", undefined, "supplier-note-icon");
        const preview = element("span", undefined, "supplier-note-preview");
        icon.src = "/product-note.png";
        icon.alt = "";
        button.type = "button";
        button.append(icon);
        const updateButton = () => {
          const action = product.note ? "Заметка" : "Добавить заметку";
          button.title = action;
          button.setAttribute("aria-label", `${action}: ${product.name}`);
          button.dataset.hasNote = String(Boolean(product.note));
          preview.textContent = product.note?.text ?? "";
          preview.hidden = !product.note;
        };
        updateButton();
        button.addEventListener("click", () => {
          stockPopover.close();
          noteEditor.open(order.id, product, updateButton, cardUrl);
        });
        actions.append(button);
        name.append(preview);
      }
      if (lineKey) {
        const isEditing = editingLineKey === lineKey;
        const isDeleting = deletingLineKey === lineKey;
        const editBtn = element(
          "button",
          undefined,
          `supplier-order-line-icon-btn supplier-order-line-btn${isEditing ? " is-editing" : ""}`,
        );
        editBtn.type = "button";
        editBtn.title = isEditing ? "Свернуть редактирование" : "Изменить строку";
        editBtn.setAttribute("aria-label", `Изменить строку: ${product.name}`);
        editBtn.setAttribute("aria-expanded", String(isEditing));
        editBtn.append(lineActionIcon(LINE_ICON_EDIT));
        editBtn.addEventListener("click", () => {
          stockPopover.close();
          deletingLineKey = null;
          editingLineKey = editingLineKey === lineKey ? null : lineKey;
          renderProducts(order.products, order);
        });
        const deleteBtn = element(
          "button",
          undefined,
          `supplier-order-line-icon-btn supplier-order-line-btn supplier-order-line-btn--danger${isDeleting ? " is-confirming" : ""}`,
        );
        deleteBtn.type = "button";
        deleteBtn.title = "Удалить строку из заказа";
        deleteBtn.setAttribute("aria-label", `Удалить строку: ${product.name}`);
        deleteBtn.setAttribute("aria-expanded", String(isDeleting));
        deleteBtn.append(lineActionIcon(LINE_ICON_DELETE));
        deleteBtn.addEventListener("click", () => {
          stockPopover.close();
          editingLineKey = null;
          deletingLineKey = deletingLineKey === lineKey ? null : lineKey;
          renderProducts(order.products, order);
        });
        actions.append(editBtn, deleteBtn);
      }
      values.name = name;
      for (const [key, label] of titles) {
        const node = cell(row, values[key], `supplier-order-${key}`, key === "name" ? "" : label);
        if (key === "stock" && product.stock <= 0) node.classList.add("supplier-order-no-stock");
        if (key === "receipt") node.dataset.receipt = product.receipt === "Пришёл" ? "received"
          : product.receipt.startsWith("Пришло ") ? "partial" : "waiting";
      }
      batch.append(row);

      if (lineKey && editingLineKey === lineKey) {
        const editRow = element("tr", undefined, "supplier-order-edit-row");
        const editTd = element("td");
        editTd.colSpan = colSpan;
        const form = element("form", undefined, "supplier-order-inline-edit");
        const fields = element("div", undefined, "supplier-order-inline-edit__fields");

        const qtyWrap = element("label", undefined, "supplier-order-add-field");
        qtyWrap.append(element("span", "Количество"));
        const qtyInput = element("input");
        qtyInput.type = "number";
        qtyInput.min = "0.001";
        qtyInput.max = "1000000";
        qtyInput.step = "any";
        qtyInput.value = String(product.quantity);
        qtyInput.required = true;
        qtyWrap.append(qtyInput);
        fields.append(qtyWrap);

        let priceInput = null;
        let retInput = null;
        let dateInput = null;
        if (pricedSupplier) {
          const priceWrap = element("label", undefined, "supplier-order-add-field");
          priceWrap.append(element("span", "Цена, ₽ *"));
          priceInput = element("input");
          priceInput.type = "number";
          priceInput.min = "0.01";
          priceInput.max = "1000000000000";
          priceInput.step = "0.01";
          priceInput.required = true;
          priceInput.value = product.price === null ? "" : String(product.price);
          priceWrap.append(priceInput);

          const retWrap = element("label", undefined, "supplier-order-add-field");
          retWrap.append(element("span", "Дней на возврат"));
          retInput = element("input");
          retInput.type = "number";
          retInput.min = "0";
          retInput.max = "9999";
          retInput.step = "1";
          retInput.value = String(product.returnDays ?? 0);
          retWrap.append(retInput);

          const dateWrap = element("label", undefined, "supplier-order-add-field");
          dateWrap.append(element("span", "Дата поступления"));
          dateInput = element("input");
          dateInput.type = "date";
          dateInput.value = product.expectedDate ? product.expectedDate.slice(0, 10) : "";
          dateWrap.append(dateInput);

          fields.append(priceWrap, retWrap, dateWrap);
        }

        const rowFeedback = element("p", "", "supplier-orders-feedback supplier-order-inline-edit__status");
        rowFeedback.setAttribute("role", "status");
        const btns = element("div", undefined, "supplier-order-inline-edit__actions");
        const saveBtn = element("button", "Сохранить", "btn btn-primary btn-sm");
        saveBtn.type = "submit";
        const cancelBtn = element("button", "Отмена", "btn btn-light btn-sm");
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", () => {
          editingLineKey = null;
          renderProducts(order.products, order);
        });
        btns.append(saveBtn, cancelBtn);

        form.addEventListener("submit", (event) => {
          event.preventDefault();
          const qtyVal = Number(qtyInput.value);
          if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
            rowFeedback.textContent = "Укажите корректное количество.";
            return;
          }
          const payload = { productId: product.productId, quantity: qtyVal };
          if (pricedSupplier) {
            const priceVal = Number(priceInput?.value);
            if (!priceInput?.value.trim() || !Number.isFinite(priceVal) || priceVal <= 0) {
              rowFeedback.textContent = "Укажите цену больше нуля (без цены проведение заказа невозможно).";
              priceInput?.focus();
              return;
            }
            payload.price = priceVal;
            if (retInput?.value.trim() !== "") {
              const retVal = Number(retInput.value);
              if (!Number.isInteger(retVal) || retVal < 0 || retVal > 9999) {
                rowFeedback.textContent = "Дней на возврат: целое число от 0 до 9999.";
                return;
              }
              payload.returnDays = retVal;
            }
            payload.expectedDate = dateInput?.value.trim() || null;
          }
          void saveLineEdit(order, product, payload, rowFeedback, (disabled) => {
            saveBtn.disabled = cancelBtn.disabled = qtyInput.disabled = disabled;
            if (priceInput) priceInput.disabled = disabled;
            if (retInput) retInput.disabled = disabled;
            if (dateInput) dateInput.disabled = disabled;
          });
        });

        form.append(fields, btns, rowFeedback);
        editTd.append(form);
        editRow.append(editTd);
        batch.append(editRow);
      } else if (lineKey && deletingLineKey === lineKey) {
        const delRow = element("tr", undefined, "supplier-order-edit-row supplier-order-edit-row--danger");
        const delTd = element("td");
        delTd.colSpan = colSpan;
        const bar = element("div", undefined, "supplier-order-delete-confirm");
        bar.append(element("span", `Удалить «${product.name}» (${quantity.format(product.quantity)} шт.) из заказа?`));
        const btns = element("div", undefined, "supplier-order-delete-confirm__actions");
        const confirmBtn = element("button", "Удалить строку", "btn btn-danger btn-sm");
        confirmBtn.type = "button";
        const cancelBtn = element("button", "Отмена", "btn btn-light btn-sm");
        cancelBtn.type = "button";
        const rowFeedback = element("p", "", "supplier-orders-feedback supplier-order-inline-edit__status");
        rowFeedback.setAttribute("role", "status");
        cancelBtn.addEventListener("click", () => {
          deletingLineKey = null;
          renderProducts(order.products, order);
        });
        confirmBtn.addEventListener("click", () => {
          void deleteOrderLine(order, product, rowFeedback, (disabled) => {
            confirmBtn.disabled = cancelBtn.disabled = disabled;
          });
        });
        btns.append(confirmBtn, cancelBtn);
        bar.append(btns, rowFeedback);
        delTd.append(bar);
        delRow.append(delTd);
        batch.append(delRow);
      }
    }
    byId("supplier-order-products").replaceChildren(batch);
    goodsTable.hidden = !products.length;
    if (!products.length) feedback.textContent = "В заказе нет товаров.";
  }

  function renderOrder(order) {
    facts.replaceChildren();
    for (const [label, value] of [["Поставщик", order.supplier], ["Договор", order.contract], ["Заказ покупателя", order.buyer]]) {
      if (!value) continue;
      const fact = element("div");
      fact.append(element("dt", label), element("dd", value));
      facts.append(fact);
    }
    if (modeSwitch) modeSwitch.hidden = !order.products.length;
    if (order.amount !== null) {
      total.querySelector("strong").textContent = formatMoney(order.amount, order.currency);
    }
    renderProducts(order.products, order);
    if (dialogMode === "export" && order.products.length > 0) {
      setDialogMode("export");
    } else {
      setDialogMode("work");
    }
  }

  async function show(order) {
    if (!active) return;
    stockPopover.close();
    closeAddPanel();
    resetExportState();
    mutationController?.abort();
    editingLineKey = null;
    deletingLineKey = null;
    setMutationMessage("");
    orderRead?.abort();
    const controller = new AbortController();
    orderRead = controller;
    selected = order;
    currentOrder = null;
    orderCardProofs.clear();
    title.textContent = `Заказ поставщику № ${order.number}`;
    date.textContent = formatDate(order.date);
    facts.replaceChildren();
    facts.hidden = goodsTitle.hidden = goodsTable.hidden = retry.hidden = footer.hidden = true;
    if (goodsHead) goodsHead.hidden = true;
    if (modeSwitch) modeSwitch.hidden = true;
    byId("supplier-order-content").scrollTop = 0;
    feedback.textContent = "Загружаются товары…";
    if (!dialog.open) dialog.showModal();
    title.focus();
    try {
      const data = await read(`${endpoint}/${order.id}`, controller);
      if (controller.signal.aborted || !dialog.open) return;
      currentOrder = data;
      updateOrderProofs(data);
      feedback.textContent = "";
      title.textContent = `Заказ поставщику № ${data.number}`;
      date.textContent = formatDate(data.date);
      renderOrder(data);
    } catch (error) {
      if (controller.signal.aborted || !dialog.open) return;
      feedback.textContent = error.message;
      retry.hidden = false;
    }
  }

  function clear() {
    active = false;
    clearTimeout(searchTimer);
    cancelList();
    clearRows();
    orderRead?.abort();
    mutationController?.abort();
    closeAddPanel();
    status.textContent = "";
    noteEditor.close();
    if (dialog.open) dialog.close();
  }

  refresh.addEventListener("click", () => void loadList());
  more.addEventListener("click", () => void loadList(true));
  addToggle?.addEventListener("click", () => openAddPanel());
  modeWorkBtn?.addEventListener("click", () => setDialogMode("work"));
  modeExportBtn?.addEventListener("click", () => setDialogMode("export"));
  exportPricesCheck?.addEventListener("change", () => {
    exportIncludePrices = Boolean(exportPricesCheck.checked);
    if (currentOrder && dialogMode === "export") renderExportView(currentOrder);
  });
  exportUnreceivedCheck?.addEventListener("change", () => {
    exportOnlyUnreceived = Boolean(exportUnreceivedCheck.checked);
    if (currentOrder && dialogMode === "export") renderExportView(currentOrder);
  });
  exportSelectToggle?.addEventListener("click", () => {
    exportSelecting = !exportSelecting;
    if (currentOrder && dialogMode === "export") renderExportView(currentOrder);
  });
  exportCopyBtn?.addEventListener("click", async () => {
    if (!currentOrder) return;
    const data = getExportData(currentOrder);
    if (!data.rows.length) return;
    const { tsv, html } = buildSupplierOrderClipboard(currentOrder, data);
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([tsv], { type: "text/plain" }),
          }),
        ]);
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(tsv);
      } else {
        throw new Error("Clipboard unavailable");
      }
      setExportCopyFeedback("Таблица скопирована");
    } catch {
      setExportCopyFeedback("Не удалось скопировать", true);
    }
  });
  exportXlsxBtn?.addEventListener("click", () => {
    if (!currentOrder) return;
    const data = getExportData(currentOrder);
    if (!data.rows.length) return;
    triggerXlsxDownload(currentOrder, data);
  });
  search.addEventListener("submit", (event) => {
    event.preventDefault();
    query = normalizedQuery();
    void loadList();
  });
  function scheduleSearch(event) {
    if (event.isComposing) return;
    const nextQuery = normalizedQuery();
    if (nextQuery === query) return;
    query = nextQuery;
    clearTimeout(searchTimer);
    cancelList();
    clearRows();
    status.textContent = "";
    searchTimer = setTimeout(() => void loadList(), 250);
  }
  queryInput.addEventListener("input", scheduleSearch);
  queryInput.addEventListener("compositionend", scheduleSearch);
  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const field = button.dataset.supplierSort;
      direction = field === sortField ? (direction === "asc" ? "desc" : "asc") : (field === "date" ? "desc" : "asc");
      sortField = field;
      for (const heading of sortButtons) {
        heading.classList.toggle("is-active", heading === button);
        heading.closest("th").setAttribute("aria-sort", heading !== button ? "none" : direction === "asc" ? "ascending" : "descending");
      }
      void loadList();
    });
  }
  retry.addEventListener("click", () => { if (selected) void show(selected); });
  byId("supplier-order-back").addEventListener("click", () => dialog.close());
  byId("supplier-order-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    noteEditor.close();
    stockPopover.close();
    closeAddPanel();
    resetExportState();
    if (modeSwitch) modeSwitch.hidden = true;
    orderRead?.abort();
    mutationController?.abort();
    editingLineKey = deletingLineKey = null;
    selected = orderRead = currentOrder = undefined;
    orderCardProofs.clear();
    setMutationMessage("");
    facts.replaceChildren();
    byId("supplier-order-products").replaceChildren();
  });
  document.addEventListener("aggregator-auth-ready", clear);
  document.addEventListener("aggregator-product-warnings-changed", () => {
    if (dialog.open && currentOrder) renderProducts(currentOrder.products, currentOrder);
  });
  return {
    setActive(name) {
      const user = window.aggregatorAuthState?.user;
      const allowed = user?.isAdmin || user?.permissions?.includes("purchasing");
      const next = name === "purchasing" && !section.hidden && allowed;
      if (next && !active) {
        active = true;
        void loadList();
      } else if (!next && active) clear();
    },
  };
}
