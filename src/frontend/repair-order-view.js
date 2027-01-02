import { stateButton, openRelatedDocsForDocument, openCustomerReturnFromOrder } from "./documents.js";
import { startCashReceiptFromOrder, startBankReceiptFromOrder } from "./payment-documents-ui.js?v=pay-9";
import { openRepairHeader, projectedHeader } from "./repair-header.js?v=dg-ro-2";
import { buildPcOrderHeader } from "./repair-order-pc-header.js?v=dg-ro-9";
import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { applyStockIndication, stockColumnHeader, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { isProductCardHidScanArmed, productCardButton, openProductCard } from "./product-card.js?v=pcard-redesign-3";
import { createBatterySerialsBanner } from "./battery-serials-banner.js?v=bat-2";
import { productRowActions } from "./product-row-actions.js";
import { createCopyValueButton, createRepairHistoryDialog } from "./customer-history-view.js?v=customers-7";
import { createOrderEditorController, resetPerformersCache, committedRowKey } from "./repair-order-editor.js?v=dg-ro-22";
import { createHidBarcodeScanner } from "./hid-barcode-scanner.js?v=hid-scan-3";
import { openBarcodeScanner, cancelBarcodeScanner } from "./barcode-scanner.js?v=edit-scan-2";
import {
  attachRepairOrderColumnResizers,
  loadRepairOrderColumnWidths,
  saveRepairOrderColumnWidths,
  loadRepairOrderColumnStretch,
  saveRepairOrderColumnStretch,
} from "./repair-order-column-widths.js?v=ro-col-8";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";
import { LEGAL_MILEAGE_ERROR_MESSAGE, needsLegalMileageForStatusChange } from "./repair-mileage-validation.js";
import {
  node as dgNode,
  svgIcon,
  ICONS,
  BOX_ICON_PATHS,
  WRENCH_ICON_PATHS,
  postedStatusIcon,
  dgConfirmDialog,
  createContextMenu,
  openColumnOrderDialog,
  getCachedGlobalFormLayout,
  isPcDesktopWorkspace,
  createTableSectionTabs,
  createTableToolbar,
  createTableActionButton,
  createClipboardButtons,
  createToolbarSearch,
  createMoreMenuButton,
  createMoreMenuDeletionItem,
  createBatchModifyBar,
  createUiKitSelect,
  createSearchableCombobox,
  acquireDocumentLock,
  createDocumentLockBanner,
  applyDocumentLockState,
  attachPcCellEditTrigger,
  applyPcRowSelectionClick,
  attachPcRowSelectionGuard,
  attachPcSelectAllShortcut,
  attachPcTableEmptyContextMenu,
  formatShortFio,
  syncDocLoadingOverlay,
  syncDocPostingOverlay,
  showDocPostingOverlay,
  syncTableEmptyState,
} from "./onec-ui-kit.js?v=dg-kit-34";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const tableMoney = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeZone: "UTC" });
const missing = "—";
const defaultStatusTargets = ["В работе", "Готов к проверке", "Готов к отправке"];
function resolveStatusTargets(view) {
  return Array.isArray(view?.allowedStatusTargets) ? view.allowedStatusTargets : defaultStatusTargets;
}
const isArchivedStatus = (status) => /^(?:заверш[её]н|отмен[её]н)/iu.test((status || "").trim());
const useDirectLoad = (view) => Boolean(view?.directLoad || view?.documentType === "order");
const urgentReturn = (row) => row.returnDays != null && row.returnDays <= 5;
const hasIncoming = (row) => row.original > 0 || row.replacement > 0;
const canViewIncoming = (row) => Boolean(row.productId) && hasIncoming(row);
const hasDiscount = (row) => row.discountPercent !== 0 || row.discountAmount !== 0;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function sumTotals(rows) {
  let minor = 0;
  for (const row of rows) minor += Math.round((row.total ?? 0) * 100);
  return minor / 100;
}

function formatAddedAt(iso) {
  if (typeof iso !== "string") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}` : "";
}

function sellerWithDate(row) {
  const seller = row.seller || "";
  const shortSeller = formatShortFio(seller);
  const added = formatAddedAt(row.addedAt);
  if (!seller && !added) return "";
  if (!added) {
    const span = element("span", shortSeller, "repair-order-seller-name");
    if (seller && shortSeller !== seller) span.title = seller;
    return span;
  }
  const stack = element("div", undefined, "repair-order-seller-stack");
  if (seller) {
    const nameEl = element("span", shortSeller, "repair-order-seller-name");
    if (shortSeller !== seller) nameEl.title = seller;
    stack.append(nameEl);
  }
  stack.append(element("span", added, "repair-order-added-at"));
  return stack;
}

function summarizePerformers(workRows) {
  const groups = new Map();
  for (const row of workRows) {
    const key = row.performer?.trim() || "";
    const entry = groups.get(key) ?? { key, label: key || "Не указан", count: 0, minor: 0 };
    entry.count += 1;
    entry.minor += Math.round((row.total ?? 0) * 100);
    groups.set(key, entry);
  }
  return [...groups.values()]
    .map((entry) => ({ ...entry, total: entry.minor / 100 }))
    .sort((a, b) => b.minor - a.minor || a.label.localeCompare(b.label, "ru-RU"));
}

function facts(container, entries) {
  container.replaceChildren(...entries.map(([label, value, className]) => {
    const item = element("div", undefined, className);
    const dd = element("dd");
    dd.append(value);
    item.append(element("dt", label), dd);
    return item;
  }));
}

function discount({ discountPercent, discountAmount }, formatter = money) {
  return [discountPercent && `${number.format(discountPercent)}%`, discountAmount && formatter.format(discountAmount)]
    .filter(Boolean).join(" / ");
}

function statusTone(text) {
  const normalized = (text || "").trim().toLocaleLowerCase("ru-RU");
  if (normalized === "готов к проверке") return "review";
  if (normalized === "готов к отправке") return "send";
  if (normalized === "обратить внимание") return "attention";
  return "default";
}

function paymentAmounts(card, data) {
  const selected = data.cashPayment ? "cash" : "card";
  const paid = data.paidAmount ?? card.paidAmount ?? (card.amountDue > 0 ? data.total - card.amountDue : undefined);
  // Older replies can only recover the card total when its remaining balance is known and positive.
  const oldCardDue = card.paymentOptions?.cardAmountDue;
  const oldCardTotal = paid !== undefined && oldCardDue > 0 ? paid + oldCardDue : null;
  const totals = { cash: data.cashTotal, card: data.cardTotal === undefined ? oldCardTotal : data.cardTotal, [selected]: data.total };
  const balance = (mode) => {
    if (mode === selected && card.amountDue !== undefined) return card.amountDue;
    if (paid !== undefined && totals[mode] != null) return Math.max(0, Math.round(totals[mode] * 100) - Math.round(paid * 100)) / 100;
    return card.paymentOptions?.[`${mode}AmountDue`];
  };
  return { selected, totals, paid, balance };
}

function matchesSearch(needle, ...values) {
  if (!needle) return true;
  for (const val of values) {
    if (val && String(val).toLocaleLowerCase("ru-RU").includes(needle)) return true;
  }
  return false;
}

function compactHeader(shortText, fullText, alwaysShort = false) {
  const wrap = element("span", undefined, "ro-head");
  wrap.title = fullText;
  if (alwaysShort) {
    wrap.textContent = shortText;
    return wrap;
  }
  wrap.append(
    element("span", fullText, "ro-head-full"),
    element("span", shortText, "ro-head-short"),
  );
  return wrap;
}

function lines(columns, rows, title, prependFragment = null, renderRow = null, { pcMode = false } = {}) {
  const table = element("table", undefined, "repair-order-table");
  table.setAttribute("role", "table");
  table.setAttribute("aria-label", title);
  const header = table.createTHead().insertRow();
  header.setAttribute("role", "row");
  for (const col of columns) {
    const heading = element("th", col.headerContent ? undefined : col.label, col.className);
    if (col.headerContent) heading.append(col.headerContent);
    heading.scope = "col";
    heading.setAttribute("role", "columnheader");
    header.append(heading);
  }
  const body = table.createTBody();
  body.setAttribute("role", "rowgroup");
  if (prependFragment) body.append(prependFragment);
  for (const row of rows) {
    if (renderRow) {
      body.append(renderRow(row, columns));
      continue;
    }
    const tr = body.insertRow();
    tr.setAttribute("role", "row");
    if ((row.temporary === true || row.isTemporary === true) && !row.noAccounting) tr.classList.add("is-temporary");
    if (urgentReturn(row)) tr.classList.add("repair-order-return-urgent");
    if (row.awaitingDelivery === true) tr.classList.add("repair-order-awaiting-delivery");
    for (const [index, col] of columns.entries()) {
      const isNameCol = col.key === "name";
      const cell = element(isNameCol ? "th" : "td", undefined, col.className);
      if (col.showOnMobile && !col.showOnMobile(row)) cell.classList.add("repair-order-desktop-only");
      cell.setAttribute("role", isNameCol ? "rowheader" : "cell");
      if (!isNameCol) {
        const mobile = element("span", col.label, "repair-order-cell-label");
        mobile.setAttribute("aria-hidden", "true");
        cell.append(mobile);
      } else {
        cell.scope = "row";
        cell.setAttribute("aria-label", row.name);
        cell.classList.add("repair-order-line-name");
        if (row.awaitingDelivery === true) cell.title = "Ожидает поставки по заказ-наряду";
      }
      cell.append(col.value(row) || missing);
      col.decorateCell?.(cell, row);
      tr.append(cell);
    }
  }
  if (pcMode && isPcDesktopWorkspace()) {
    const mergedGlobalWidths = {
      ...(getCachedGlobalFormLayout("autoservice.roWorkCols.v1")?.widths || {}),
      ...(getCachedGlobalFormLayout("autoservice.roGoodsCols.v1")?.widths || {}),
    };
    const mergedGlobalStretch = {
      ...(getCachedGlobalFormLayout("autoservice.roWorkCols.v1")?.stretch || {}),
      ...(getCachedGlobalFormLayout("autoservice.roGoodsCols.v1")?.stretch || {}),
    };
    attachRepairOrderColumnResizers(table, columns, { globalWidths: mergedGlobalWidths, globalStretch: mergedGlobalStretch });
  }
  return table;
}

let desktopOrderController = null;

function formatOrderLabels(card, documentType = "workOrder") {
  const fullNumber = card.number || "";
  const shortNumber = fullNumber.match(/[\d\s]+$/)?.[0].replace(/\s/g, "").replace(/^0+(?=\d)/, "") || fullNumber;
  const prefix = documentType === "order" ? "Заказ покупателя" : "Заказ-наряд";
  const parsedDate = card.date ? new Date(`${card.date}Z`) : null;
  const formattedDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? ` от ${date.format(parsedDate)}` : "";
  const shortTitle = `${prefix} ${shortNumber}`.trim();
  const fullTitle = `${shortTitle}${formattedDate}`;
  const subtitle = card.counterpartyName || card.vehicleName || (fullNumber ? `№ ${fullNumber}` : "");
  return { shortTitle, fullTitle, subtitle };
}

export function createRepairOrderView(productPricing, { onStatusChange, onOpenCustomerHistory, onOrderUpdated } = {}) {
  const dialog = element("dialog", undefined, "repair-order");
  dialog.setAttribute("aria-labelledby", "repair-order-title");
  dialog.innerHTML = `
    <div class="dg-ro-toolbar-host" hidden></div>
    <div class="dg-banner dg-ro-banner" role="status" aria-live="polite" hidden></div>
    <header class="repair-order-heading">
      <div class="repair-order-heading-actions">
        <button type="button" class="repair-order-back"><span aria-hidden="true">←</span> К заказ-нарядам</button>
        <div class="repair-order-heading-actions__right">
          <button type="button" class="repair-order-status-lock-btn" hidden></button>
          <button type="button" class="repair-order-close" aria-label="Закрыть заказ-наряд">×</button>
        </div>
      </div>
      <div class="repair-order-header-main">
        <div class="repair-order-identity">
          <div class="repair-order-title-row">
            <h2 id="repair-order-title" tabindex="-1" autofocus></h2>
            <span class="repair-order-status-bar__current" hidden></span>
            <span class="repair-order-scanner-ready" hidden title="Сканер штрихкода активен автоматически — просто отсканируйте товар"><span class="repair-order-scanner-ready__dot" aria-hidden="true"></span>Сканер готов</span>
          </div>
          <div class="repair-order-number"></div>
        </div>
        <div class="repair-order-status-bar" hidden>
          <div class="repair-order-status-bar__actions" role="group" aria-label="Изменить статус заказ-наряда"></div>
        </div>
      </div>
      <div class="repair-order-status-confirm" hidden>
        <span class="repair-order-status-confirm__text"></span>
        <div class="repair-order-status-confirm__buttons">
          <button type="button" class="repair-order-status-confirm__yes">Подтвердить</button>
          <button type="button" class="repair-order-status-confirm__no">Отмена</button>
        </div>
      </div>
      <div class="repair-order-status-confirm repair-order-dirty-confirm" hidden>
        <span class="repair-order-status-confirm__text">Есть несохранённые изменения. Закрыть заказ без сохранения?</span>
        <div class="repair-order-status-confirm__buttons">
          <button type="button" class="repair-order-status-confirm__yes repair-order-dirty-confirm__discard">Закрыть без сохранения</button>
          <button type="button" class="repair-order-status-confirm__no repair-order-dirty-confirm__stay">Остаться</button>
        </div>
      </div>
      <p class="repair-order-status-feedback" role="status" aria-live="polite"></p>
    </header>
    <div class="repair-order-lock-host" hidden></div>
    <div class="repair-order-battery-host" hidden></div>
    <div class="order-save-bar" hidden></div>
    <div class="repair-order-scroll">
      <p class="repair-order-status" role="status"></p>
      <button type="button" class="btn btn-light repair-order-retry" hidden>Повторить</button>
      <div class="repair-order-details" hidden>
        <div class="dg-ro-header-host" hidden></div>
        <dl class="repair-order-facts"></dl>
        <div class="repair-order-restriction-banner" role="status" hidden></div>
        <div class="repair-order-own-goods-banner" role="note" hidden></div>
        <div class="repair-order-body dg-doc-section">
          <div class="dg-ro-tabs-host" hidden></div>
          <div class="repair-order-tabs" role="tablist" aria-label="Позиции заказ-наряда">
            <button type="button" role="tab" id="repair-order-goods-tab" aria-controls="repair-order-goods"></button>
            <button type="button" role="tab" id="repair-order-work-tab" aria-controls="repair-order-work"></button>
            <button type="button" role="tab" id="repair-order-undistributed-tab" aria-controls="repair-order-undistributed" hidden></button>
          </div>
          <div id="repair-order-goods" role="tabpanel" aria-labelledby="repair-order-goods-tab"></div>
          <div id="repair-order-work" role="tabpanel" aria-labelledby="repair-order-work-tab" hidden></div>
          <div id="repair-order-undistributed" role="tabpanel" aria-labelledby="repair-order-undistributed-tab" hidden></div>
          <p class="repair-order-empty" hidden>В заказ-наряде нет товаров и работ.</p>
          <div class="dg-cancelled-host" hidden></div>
        </div>
      </div>
    </div>
    <footer class="repair-order-footer" hidden>
      <div class="repair-order-footer__ledger">
        <div class="repair-order-payment" role="group" aria-label="Способ оплаты">
          <button type="button" data-payment="cash">Наличными</button>
          <button type="button" data-payment="card">Картой</button>
          <p class="repair-order-payment-note" hidden>1С не передала расчёт для второго способа.</p>
        </div>
        <dl aria-live="polite" aria-atomic="true"></dl>
      </div>
    </footer>`;
  document.body.append(dialog);
  const popover = createIncomingPopover(dialog, "repair-order-incoming", productCardButton);
  const inlineHistoryDialog = createRepairHistoryDialog({ productPricing });
  const back = dialog.querySelector(".repair-order-back");
  const mobileStatusLockBtn = dialog.querySelector(".repair-order-status-lock-btn");
  const headingTitle = dialog.querySelector("#repair-order-title");
  const scrollContainer = dialog.querySelector(".repair-order-scroll");
  const status = dialog.querySelector(".repair-order-status");
  const retry = dialog.querySelector(".repair-order-retry");
  const details = dialog.querySelector(".repair-order-details");
  const footer = dialog.querySelector(".repair-order-footer");
  const footerLedger = dialog.querySelector(".repair-order-footer__ledger");
  const lockHost = dialog.querySelector(".repair-order-lock-host");
  const batteryHost = dialog.querySelector(".repair-order-battery-host");
  const restrictionBanner = dialog.querySelector(".repair-order-restriction-banner");
  const ownGoodsBanner = dialog.querySelector(".repair-order-own-goods-banner");
  const pcToolbarHost = dialog.querySelector(".dg-ro-toolbar-host");
  const pcBanner = dialog.querySelector(".dg-ro-banner");
  const pcHeaderHost = dialog.querySelector(".dg-ro-header-host");
  const pcTabsHost = dialog.querySelector(".dg-ro-tabs-host");
  const cancelledHost = dialog.querySelector(".dg-cancelled-host");
  const saveBar = dialog.querySelector(".order-save-bar");
  const pendingReturnCancellations = new Map(); // orderId -> { returnCancelLines, receiptNumber }

  const promptCancelOrderRow = async (view, panelItemType, row, fullIndex) => {
    const ed = view?.editor;
    if (!ed?.canEdit || !ed?.isAdmin) return;
    const isGoods = panelItemType === "goods";
    const origQty = isGoods ? (Number(row.quantity) || 1) : (Number(row.multiplier || row.hours || 1) || 1);
    let reasons = [];
    try {
      const res = await fetch(`/api/repairs/${encodeURIComponent(view.card.documentId)}/header-options?field=cancelReasonId&query=`);
      if (res.ok) {
        const payload = await res.json().catch(() => null);
        if (Array.isArray(payload?.items)) reasons = payload.items;
      }
    } catch { /* ignore */ }

    const dlg = dgNode("dialog", undefined, "dg-confirm-dialog dg-cancel-row-dialog");
    const box = dgNode("div", undefined, "dg-confirm-dialog__box");
    const title = dgNode("h3", "Отменить строку заказа", "dg-confirm-dialog__title");
    const desc = dgNode("p", `${row.name}${row.article ? ` (${row.article})` : ""}`, "dg-confirm-dialog__text");
    const fieldsWrap = dgNode("div", undefined, "dg-cancel-row-fields");

    let qtyInput = null;
    if (isGoods && origQty > 1) {
      const qtyField = dgNode("label", undefined, "dg-field");
      qtyField.append(dgNode("span", `Количество к отмене (из ${number.format(origQty)})`, "dg-field__label"));
      qtyInput = dgNode("input", undefined, "dg-input dg-num-input");
      qtyInput.type = "number";
      qtyInput.min = "0.001";
      qtyInput.max = String(origQty);
      qtyInput.step = "any";
      qtyInput.value = String(origQty);
      qtyField.append(qtyInput);
      fieldsWrap.append(qtyField);
    }

    let selectedReasonId = "";
    let selectedReasonName = "";
    if (reasons.length > 0) {
      const reasonField = dgNode("div", undefined, "dg-field");
      reasonField.append(dgNode("span", "Причина отмены (необязательно)", "dg-field__label"));
      const reasonSelect = createUiKitSelect({
        ariaLabel: "Причина отмены",
        value: "",
        options: [
          { value: "", label: "Без указания причины" },
          ...reasons.map((r) => ({ value: r.id, label: r.name })),
        ],
        onChange: (val) => {
          selectedReasonId = val || "";
          selectedReasonName = reasons.find((r) => r.id === val)?.name || "";
        },
      });
      reasonField.append(reasonSelect.el);
      fieldsWrap.append(reasonField);
    }

    const actions = dgNode("div", undefined, "dg-confirm-dialog__actions");
    const cancelBtn = dgNode("button", "Отмена", "dg-btn dg-btn--ghost");
    cancelBtn.type = "button";
    const okBtn = dgNode("button", "Отменить строку", "dg-btn dg-btn--danger");
    okBtn.type = "button";

    const closeDlg = () => {
      try { dlg.close(); } catch { /* ignore */ }
      dlg.remove();
    };
    cancelBtn.onclick = closeDlg;
    okBtn.onclick = () => {
      let qty = origQty;
      if (qtyInput) {
        const parsed = Number(String(qtyInput.value || "").replace(",", "."));
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > origQty) {
          qtyInput.focus();
          return;
        }
        qty = parsed;
      }
      closeDlg();
      ed.markCommittedCancellation(panelItemType, row, fullIndex, {
        quantity: qty,
        reasonId: selectedReasonId,
        reasonName: selectedReasonName,
      });
    };
    actions.append(cancelBtn, okBtn);
    box.append(title, desc, ...(fieldsWrap.childNodes.length ? [fieldsWrap] : []), actions);
    dlg.append(box);
    document.body.append(dlg);
    dlg.showModal();
  };

  const renderCancelledRowsSection = (view, data, editor) => {
    if (!cancelledHost) return;
    const savedCancelled = (Array.isArray(data?.cancelledItems) ? data.cancelledItems : [])
      .filter((item) => !editor?.isCancelledRestoring?.(item.lineNumber));
    const stagedCancelled = editor?.getStagedCancellations?.() || [];
    const totalCount = savedCancelled.length + stagedCancelled.length;
    if (totalCount === 0) {
      cancelledHost.hidden = true;
      cancelledHost.replaceChildren();
      return;
    }
    cancelledHost.hidden = false;
    const wasOpen = cancelledHost.querySelector("details")?.open;
    const detailsEl = dgNode("details", undefined, "dg-cancelled-section");
    detailsEl.open = stagedCancelled.length > 0 || Boolean(wasOpen);
    const summaryEl = dgNode("summary", undefined, "dg-cancelled-section__summary");
    summaryEl.append(
      dgNode("span", `Отменённые строки (${totalCount})`, "dg-cancelled-section__title"),
      ...(stagedCancelled.length > 0
        ? [dgNode("span", `к сохранению: ${stagedCancelled.length}`, "dg-cancelled-section__badge")]
        : []),
    );

    const tableWrap = dgNode("div", undefined, "repair-order-table-host dg-scroll dg-doc-scroll dg-cancelled-section__table-wrap");
    const table = dgNode("table", undefined, "repair-order-table dg-table dg-table--editor dg-cancelled-table");
    const thead = dgNode("thead");
    const headTr = dgNode("tr");
    const cols = [
      { label: "№", cls: "repair-order-numeric dg-ro-line-col" },
      { label: "Наименование", cls: "" },
      { label: "Артикул", cls: "" },
      { label: "Кол-во", cls: "repair-order-numeric" },
      { label: "Цена", cls: "repair-order-numeric" },
      { label: "Сумма", cls: "repair-order-numeric" },
      { label: "Причина отмены", cls: "" },
      { label: "", cls: "dg-cancelled-row__actions" },
    ];
    for (const c of cols) {
      headTr.append(dgNode("th", c.label, c.cls));
    }
    thead.append(headTr);
    const tbody = dgNode("tbody");

    let rowIdx = 0;
    const buildRow = ({ name, article, quantity, price, total, isWork, reasonName, pending, restoring, onAction, actionLabel }) => {
      rowIdx += 1;
      const tr = dgNode("tr", undefined, `dg-cancelled-row${pending ? " is-pending" : ""}${restoring ? " is-restoring" : ""}`);
      const numTd = dgNode("td", String(rowIdx), "repair-order-numeric dg-ro-line-col");
      const nameTh = dgNode("th", undefined, "dg-cancelled-row__name");
      nameTh.scope = "row";
      nameTh.append(
        dgNode("span", name || missing),
        ...(isWork ? [dgNode("span", "Работа", "dg-cancelled-row__tag")] : []),
        ...(pending ? [dgNode("span", "Не сохранено", "dg-cancelled-row__tag dg-cancelled-row__tag--pending")] : []),
        ...(restoring ? [dgNode("span", "Вернётся в заказ", "dg-cancelled-row__tag dg-cancelled-row__tag--restore")] : []),
      );
      const artTd = dgNode("td", article || "");
      const qtyTd = dgNode("td", number.format(quantity || 0), "repair-order-numeric");
      const priceTd = dgNode("td", tableMoney.format(price || 0), "repair-order-numeric");
      const totalTd = dgNode("td", tableMoney.format(total || 0), "repair-order-numeric");
      const reasonTd = dgNode("td", reasonName || "—", "dg-cancelled-row__reason");
      const actTd = dgNode("td", undefined, "dg-cancelled-row__actions");
      if (onAction && actionLabel) {
        const btn = dgNode("button", actionLabel, "dg-btn dg-btn--ghost dg-btn--xs");
        btn.type = "button";
        btn.onclick = onAction;
        actTd.append(btn);
      }
      tr.append(numTd, nameTh, artTd, qtyTd, priceTd, totalTd, reasonTd, actTd);
      return tr;
    };

    for (const item of stagedCancelled) {
      const rowTotal = Math.round((Number(item.price) || 0) * (Number(item.quantity) || 0) * 100) / 100;
      tbody.append(buildRow({
        name: item.name,
        article: item.article,
        quantity: item.quantity,
        price: item.price,
        total: rowTotal,
        isWork: item.itemType === "work",
        reasonName: item.reasonName || (item.fromReturn ? "Возврат от покупателя" : ""),
        pending: true,
        restoring: false,
        actionLabel: "Не отменять",
        onAction: () => editor?.unmarkCommittedCancellation?.(item.key),
      }));
    }

    for (const item of savedCancelled) {
      const restoring = Boolean(editor?.isCancelledRestoring?.(item.lineNumber));
      tbody.append(buildRow({
        name: item.name,
        article: item.article,
        quantity: item.quantity,
        price: item.price,
        total: item.total,
        isWork: Boolean(item.isWork),
        reasonName: item.reasonName,
        pending: false,
        restoring,
        actionLabel: editor?.canEdit && editor?.isAdmin
          ? (restoring ? "Оставить отменённой" : "Вернуть в заказ")
          : "",
        onAction: editor?.canEdit && editor?.isAdmin
          ? () => editor.toggleRestoreCancelledRow(item)
          : null,
      }));
    }

    table.append(thead, tbody);
    tableWrap.append(table);
    detailsEl.append(summaryEl, tableWrap);
    cancelledHost.replaceChildren(detailsEl);
  };
  const pcRowCtx = createContextMenu();
  dialog.append(pcRowCtx.el);
  document.addEventListener("pointerdown", (e) => {
    if (pcRowCtx.isOpen() && !pcRowCtx.el.contains(e.target)) pcRowCtx.close();
  }, true);
  let activePcHeaderCtrl = null;
  const RO_GOODS_COLS_KEY = "autoservice.roGoodsCols.v1";
  const RO_WORK_COLS_KEY = "autoservice.roWorkCols.v1";
  const RO_COL_KEY_ALIASES = {
    doNotWriteOff: "noWriteOff",
    doNotAccount: "noAccounting",
    supply: "incoming",
  };
  const normalizeRoColKey = (k) => RO_COL_KEY_ALIASES[k] || k;
  const migrateRoOrderForVat = (order) => {
    const out = [];
    for (const raw of order) {
      const k = normalizeRoColKey(raw);
      if (k && !out.includes(k)) out.push(k);
    }
    if (out.includes("total") && !out.includes("sum")) {
      const idx = out.indexOf("total");
      out.splice(idx, 0, "sum");
    }
    if (out.includes("tax") && !out.includes("vatRate")) {
      const idx = out.indexOf("tax");
      out.splice(idx, 0, "vatRate");
    }
    return out;
  };
  const loadRoColPrefs = (prefix) => {
    if (!isPcDesktopWorkspace()) return { order: [], hidden: [], labels: {} };
    const normalizePrefs = (src) => {
      const rawLabels = src.labels && typeof src.labels === "object" ? src.labels : {};
      const labels = {};
      for (const [k, v] of Object.entries(rawLabels)) {
        const nk = normalizeRoColKey(k);
        if (typeof v === "string" && v.trim()) labels[nk] = v;
      }
      const hidden = [...new Set((Array.isArray(src.hidden) ? src.hidden : []).map(normalizeRoColKey))];
      const order = migrateRoOrderForVat(Array.isArray(src.order) ? src.order : []);
      return { order, hidden, labels };
    };
    try {
      const uid = window.aggregatorAuthState?.user?.id || "default";
      const raw = JSON.parse(localStorage.getItem(`${prefix}.${uid}`) || "null");
      if (raw && Array.isArray(raw.order)) return normalizePrefs(raw);
    } catch { /* ignore */ }
    const globalDef = getCachedGlobalFormLayout(prefix);
    if (globalDef) return normalizePrefs(globalDef);
    return { order: [], hidden: [], labels: {} };
  };
  const saveRoColPrefs = (prefix, prefs) => {
    try {
      const uid = window.aggregatorAuthState?.user?.id || "default";
      if (!prefs) localStorage.removeItem(`${prefix}.${uid}`);
      else localStorage.setItem(`${prefix}.${uid}`, JSON.stringify(prefs));
    } catch { /* ignore */ }
  };
  const applyRoColPrefs = (columns, prefix, tempVisibleSet = null) => {
    if (!isPcTab() || !isPcDesktopWorkspace()) {
      return columns.filter((c) => !c.conditionallyHidden);
    }
    const prefs = loadRoColPrefs(prefix);
    const labelsMap = prefs.labels || {};
    const withLabel = (c) => {
      const custom = labelsMap[c.key];
      if (!custom) return c;
      if (c.key === "stock" || (c.key === "incoming" && dialog.classList.contains("repair-order--workspace-tab"))) {
        return { ...c, label: custom, headerContent: stockColumnHeader(custom) };
      }
      const next = { ...c, label: custom };
      if (next.headerContent) delete next.headerContent;
      return next;
    };
    const internalOnly = new Set(["actions", "batchCheck"]);
    const isColShown = (c, hiddenSet) => {
      if (internalOnly.has(c.key)) return true;
      if (hiddenSet.has(c.key)) return false;
      if (c.conditionallyHidden && !tempVisibleSet?.has(c.key)) return false;
      return true;
    };
    const hiddenSet = new Set(prefs.hidden.filter((k) => !internalOnly.has(k)));
    if (!prefs.order.length && !hiddenSet.size && !Object.keys(labelsMap).length) {
      return columns.filter((c) => isColShown(c, hiddenSet));
    }
    const byKey = new Map(columns.map((c) => [c.key, c]));
    const ordered = [];
    for (const k of prefs.order) {
      const c = byKey.get(k);
      if (c && isColShown(c, hiddenSet)) {
        ordered.push(withLabel(c));
        byKey.delete(k);
      }
    }
    for (const c of columns) {
      if (byKey.has(c.key) && isColShown(c, hiddenSet)) ordered.push(withLabel(c));
    }
    const visibleDataCols = ordered.filter((c) => !internalOnly.has(c.key));
    return visibleDataCols.length ? ordered : columns.filter((c) => !c.conditionallyHidden || tempVisibleSet?.has(c.key)).map(withLabel);
  };
  const openRoColsDialog = (allColumns, prefix, title, _lockedKeys, onDone, { setTempVisible } = {}) => {
    const configurable = allColumns.filter((c) => c.key !== "actions" && c.key !== "batchCheck" && c.label);
    const prefs = loadRoColPrefs(prefix);
    const globalDef = getCachedGlobalFormLayout(prefix);
    const personalWidths = loadRepairOrderColumnWidths();
    const mergedWidths = { ...(globalDef?.widths || {}), ...personalWidths };
    const personalStretch = loadRepairOrderColumnStretch();
    const mergedStretch = { ...(globalDef?.stretch || {}), ...personalStretch };
    if (typeof mergedStretch.name !== "boolean") mergedStretch.name = true;
    const byKey = new Map(configurable.map((c) => [c.key, c]));
    const order = [...prefs.order.filter((k) => byKey.has(k))];
    for (const c of configurable) if (!order.includes(c.key)) order.push(c.key);
    const initialPersonalPrefsRaw = (() => {
      try {
        const uid = window.aggregatorAuthState?.user?.id || "default";
        return localStorage.getItem(`${prefix}.${uid}`);
      } catch { return null; }
    })();
    const initialPersonalWidths = { ...personalWidths };
    const initialPersonalStretch = { ...personalStretch };
    const applyLayoutSnapshot = (next, { scope = "self" } = {}) => {
      if (scope === "all") {
        saveRoColPrefs(prefix, null);
      } else {
        saveRoColPrefs(prefix, { order: next.order, hidden: next.hidden, labels: next.labels || {} });
      }
      const nextWidths = { ...loadRepairOrderColumnWidths() };
      const nextStretch = { ...loadRepairOrderColumnStretch() };
      for (const c of configurable) {
        if (scope === "all") {
          delete nextWidths[c.key];
          delete nextStretch[c.key];
        } else {
          if (next.widths && next.widths[c.key]) nextWidths[c.key] = next.widths[c.key];
          else delete nextWidths[c.key];
          if (next.stretch && typeof next.stretch[c.key] === "boolean") nextStretch[c.key] = next.stretch[c.key];
          else delete nextStretch[c.key];
        }
      }
      saveRepairOrderColumnWidths(nextWidths);
      saveRepairOrderColumnStretch(nextStretch);
      onDone?.();
    };
    const toDialogItem = (c) => ({
      id: c.key,
      name: c.label,
      width: c.width,
      conditionallyHidden: Boolean(c.conditionallyHidden),
      hiddenReason: c.hiddenReason || "",
    });
    openColumnOrderDialog({
      title: `Настройка формы — ${title}`,
      formKey: prefix,
      items: order.map((k) => toDialogItem(byKey.get(k))),
      defaultItems: configurable.map(toDialogItem),
      hiddenIds: prefs.hidden,
      widths: mergedWidths,
      labels: prefs.labels || {},
      stretch: mergedStretch,
      onPreview: (next) => {
        setTempVisible?.(next.tempVisible || []);
        applyLayoutSnapshot(next, { scope: "self" });
      },
      onCancel: () => {
        setTempVisible?.([]);
        try {
          const uid = window.aggregatorAuthState?.user?.id || "default";
          if (initialPersonalPrefsRaw === null) localStorage.removeItem(`${prefix}.${uid}`);
          else localStorage.setItem(`${prefix}.${uid}`, initialPersonalPrefsRaw);
        } catch { /* ignore */ }
        saveRepairOrderColumnWidths(initialPersonalWidths);
        saveRepairOrderColumnStretch(initialPersonalStretch);
        onDone?.();
      },
      onApply: (next, opts) => {
        setTempVisible?.([]);
        applyLayoutSnapshot(next, opts);
      },
    });
  };
  let cachedPriceTypes = null;
  let priceTypesPromise = null;
  const loadPriceTypesOnce = async (documentId) => {
    if (cachedPriceTypes && cachedPriceTypes.length > 0) return cachedPriceTypes;
    if (!priceTypesPromise) {
      priceTypesPromise = (async () => {
        let primaryErr = "";
        try {
          const res = await fetch(
            `/api/repairs/${encodeURIComponent(documentId)}/header-options?field=priceTypeId&query=`,
            { cache: "no-store", signal: AbortSignal.timeout(25_000) },
          );
          const payload = await res.json().catch(() => null);
          if (res.ok && Array.isArray(payload?.items) && payload.items.length > 0) {
            cachedPriceTypes = payload.items.filter((x) => x && typeof x.id === "string" && x.id && typeof x.name === "string");
            if (cachedPriceTypes.length > 0) return cachedPriceTypes;
          } else if (!res.ok) {
            primaryErr = payload?.message || `HTTP ${res.status}`;
          }
        } catch (err) {
          primaryErr = err instanceof Error ? err.message : "";
        }

        // Fallback for older 1C extension builds: read cached ВидыЦен from /api/nomenclature/stock
        try {
          const fbRes = await fetch(
            "/api/nomenclature/stock?details=1&q=__ac_price_types_probe__",
            { cache: "no-store", signal: AbortSignal.timeout(25_000) },
          );
          const fbPayload = await fbRes.json().catch(() => null);
          if (fbRes.ok && Array.isArray(fbPayload?.priceTypes) && fbPayload.priceTypes.length > 0) {
            cachedPriceTypes = fbPayload.priceTypes.filter((x) => x && typeof x.id === "string" && x.id && typeof x.name === "string");
            if (cachedPriceTypes.length > 0) return cachedPriceTypes;
          }
        } catch { /* fall through */ }

        if (primaryErr) {
          throw new Error(
            /неизвестн.*справочник/iu.test(primaryErr)
              ? "Обновите расширение 1С (АС_Автосервис.cfe) для выбора вида цен"
              : primaryErr,
          );
        }
        return [];
      })().finally(() => {
        priceTypesPromise = null;
      });
    }
    return priceTypesPromise;
  };

  let cachedFallbackVatRates = null;
  let vatRatesPromise = null;
  const loadVatRatesOnce = async (view) => {
    const fromDoc = view?.editor?.getVatRates?.();
    if (Array.isArray(fromDoc) && fromDoc.length > 0) return fromDoc;
    if (Array.isArray(view?.data?.vatRates) && view.data.vatRates.length > 0) {
      view?.editor?.setTaxSettings?.({ vatRates: view.data.vatRates }, { silent: true });
      return view.data.vatRates;
    }
    if (cachedFallbackVatRates && cachedFallbackVatRates.length > 0) {
      view?.editor?.setTaxSettings?.({ vatRates: cachedFallbackVatRates }, { silent: true });
      return cachedFallbackVatRates;
    }
    if (!vatRatesPromise) {
      vatRatesPromise = (async () => {
        const res = await fetch("/api/purchasing/documents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operation: "list",
            query: "__ac_vat_rates_probe__",
            from: "",
            to: "",
            offset: 0,
            warehouse: "",
            organization: "",
            posted: "",
          }),
          signal: AbortSignal.timeout(25_000),
        });
        const payload = await res.json().catch(() => null);
        const rates = Array.isArray(payload?.defaults?.vatRates) ? payload.defaults.vatRates : [];
        if (rates.length > 0) {
          cachedFallbackVatRates = rates;
          return rates;
        }
        return [];
      })().catch(() => []).finally(() => {
        vatRatesPromise = null;
      });
    }
    const rates = await vatRatesPromise;
    if (rates.length > 0) {
      view?.editor?.setTaxSettings?.({ vatRates: rates }, { silent: true });
    }
    return rates;
  };
  const summary = dialog.querySelector(".repair-order-facts");
  const statusCurrent = dialog.querySelector(".repair-order-status-bar__current");
  const scannerReadyBadge = dialog.querySelector(".repair-order-scanner-ready");
  const statusBar = dialog.querySelector(".repair-order-status-bar");
  const statusActions = statusBar.querySelector(".repair-order-status-bar__actions");
  const statusConfirm = dialog.querySelector(".repair-order-status-confirm:not(.repair-order-dirty-confirm)");
  const statusConfirmText = statusConfirm.querySelector(".repair-order-status-confirm__text");
  const statusConfirmYes = statusConfirm.querySelector(".repair-order-status-confirm__yes");
  const statusConfirmNo = statusConfirm.querySelector(".repair-order-status-confirm__no");
  const dirtyConfirm = dialog.querySelector(".repair-order-dirty-confirm");
  const dirtyDiscardBtn = dialog.querySelector(".repair-order-dirty-confirm__discard");
  const dirtyStayBtn = dialog.querySelector(".repair-order-dirty-confirm__stay");
  const statusFeedback = dialog.querySelector(".repair-order-status-feedback");
  const tabList = dialog.querySelector('[role="tablist"]');
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  const panels = [...dialog.querySelectorAll('[role="tabpanel"]')];
  const empty = dialog.querySelector(".repair-order-empty");
  const paymentGroup = footerLedger.querySelector(".repair-order-payment");
  const paymentButtons = [...paymentGroup.querySelectorAll("[data-payment]")];
  const paymentNote = paymentGroup.querySelector(".repair-order-payment-note");
  const totals = footerLedger.querySelector("dl");
  let current;
  let previewPayment;
  const suspendedOrders = new Map();
  const draftTabs = new Map();
  let activeDraftKey = null;
  let closingForTabSwitch = false;

  const isPcTab = () => dialog.classList.contains("repair-order--workspace-tab");
  const isDesktopRepair = () => isPcTab() && current?.documentType === "workOrder";
  const isDesktopTabMode = () => {
    if (!document.documentElement.classList.contains("desktop-workspace")) return false;
    if (!document.getElementById("dw-order-host")) return false;
    if (document.querySelector("dialog[open]:not(.repair-order):not(.product-card--workspace-tab):not(.dg-col-order-dialog)")) return false;
    return true;
  };

  const isViewAlive = (view) => Boolean(view) && (current === view || suspendedOrders.get(view.card.documentId) === view);

  const getOrdersSnapshot = () => {
    const orders = [];
    const seen = new Set();
    const pushView = (view, isActive) => {
      const id = view?.card?.documentId;
      if (!id || seen.has(id)) return;
      seen.add(id);
      const labels = formatOrderLabels(view.card, view.documentType);
      orders.push({
        key: id,
        title: labels.shortTitle,
        fullTitle: labels.fullTitle,
        subtitle: labels.subtitle,
        number: view.card.number || "",
        documentType: view.documentType || "workOrder",
        status: view.card.status || "",
        isDirty: Boolean(view.editor?.isDirty()),
        isActive,
      });
    };
    for (const view of suspendedOrders.values()) pushView(view, false);
    if (current) {
      pushView(current, !activeDraftKey && dialog.open && dialog.classList.contains("repair-order--workspace-tab"));
    }
    for (const draft of draftTabs.values()) {
      orders.push({
        key: draft.key,
        title: draft.title,
        fullTitle: draft.fullTitle || draft.title,
        subtitle: draft.subtitle || "",
        number: "",
        documentType: draft.documentType || "workOrder",
        status: "",
        isDirty: Boolean(draft.isDirty?.()),
        isActive: activeDraftKey === draft.key,
      });
    }
    return {
      activeKey: activeDraftKey
        || ((current && dialog.open && dialog.classList.contains("repair-order--workspace-tab"))
          ? current.card.documentId
          : null),
      orders,
    };
  };

  const notifyOrdersChange = () => {
    document.dispatchEvent(new CustomEvent("aggregator-repair-order-change", { detail: getOrdersSnapshot() }));
  };

  const mountDialogForCurrentMode = () => {
    const tabMode = isDesktopTabMode();
    const host = tabMode ? document.getElementById("dw-order-host") : document.body;
    const targetParent = host || document.body;
    if (dialog.open) {
      const currentlyTab = dialog.classList.contains("repair-order--workspace-tab");
      if (currentlyTab !== tabMode) {
        closingForTabSwitch = true;
        dialog.close();
      }
    }
    if (dialog.parentElement !== targetParent) {
      targetParent.append(dialog);
    }
    dialog.classList.toggle("repair-order--workspace-tab", tabMode);
    return tabMode;
  };

  const showDialogForCurrentMode = () => {
    const tabMode = mountDialogForCurrentMode();
    if (tabMode) {
      const host = document.getElementById("dw-order-host");
      if (host) host.hidden = false;
    }
    if (!dialog.open) {
      if (tabMode) dialog.show();
      else dialog.showModal();
    }
    if (tabMode) {
      headingTitle?.focus({ preventScroll: true });
    }
    notifyOrdersChange();
    return tabMode;
  };

  const getActiveSearchInput = () => {
    if (!dialog.open) return null;
    const activePanel = panels[current?.activeTab === 1 ? 1 : 0];
    return activePanel && !activePanel.hidden
      ? activePanel.querySelector(".order-table-search__input, .dg-search__input")
      : dialog.querySelector(".order-table-search__input, .dg-search__input");
  };

  const hidScanner = createHidBarcodeScanner({
    isActive: () => Boolean(
      current?.editor?.isAdmin
      && dialog.open
      && !dialog.closest("[hidden]")
      && !isProductCardHidScanArmed(),
    ),
    searchInput: getActiveSearchInput,
    canScanWhenDialogOpen: (openDialog) => (
      openDialog === dialog
      || openDialog.classList.contains("product-card--workspace-tab")
    ),
    onCancelSearchInput: (previousValue) => {
      const input = getActiveSearchInput();
      if (input) {
        input.value = previousValue ?? "";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },
    onScan: (barcode) => {
      if (current?.editor?.isAdmin && dialog.open && !dialog.closest("[hidden]")) {
        void current.editor.handleBarcodeScan(barcode);
      }
    },
  });

  attachPcSelectAllShortcut({
    isActive: () => Boolean(
      current?.editor?.isAdmin
      && dialog.open
      && !dialog.closest("[hidden]")
      && isPcTab(),
    ),
    isDialogAllowed: (openDialog) => (
      openDialog === dialog
      || openDialog.classList.contains("product-card--workspace-tab")
    ),
    onSelectAll: () => {
      const activeIdx = current?.activeTab ?? 0;
      const activePanel = panels[activeIdx];
      if (!activePanel || activePanel.hidden) return false;
      if (activeIdx === 2) {
        const rows = [...activePanel.querySelectorAll("tr.repair-order-undistributed__row[data-undistributed-key]")];
        if (!rows.length) return false;
        activePanel.dispatchEvent(new CustomEvent("ro-select-all-undistributed"));
        return true;
      }
      const panelItemType = activeIdx === 1 ? "work" : "goods";
      const rows = [...activePanel.querySelectorAll("tr.order-committed-row:not(.is-removing)")];
      const keys = rows.map((r) => r.dataset.committedRowKey || "").filter(Boolean);
      if (!keys.length) return false;
      current.editor.selectCommittedKeys(panelItemType, keys, { silent: true });
      for (const rowEl of rows) rowEl.classList.add("is-selected");
      activePanel.dispatchEvent(new CustomEvent("ro-committed-selection-sync", { detail: { count: keys.length } }));
      return true;
    },
  });

  const openCameraScan = (trigger) => {
    const view = current;
    if (!view?.editor?.isAdmin || !dialog.open) return;
    void openBarcodeScanner({
      trigger,
      isActive: () => current === view && dialog.open,
      onResult(code) {
        if (current === view && dialog.open) {
          void view.editor.handleBarcodeScan(code);
        }
      },
      onFeedback(message, tone) {
        if (current === view && message) {
          view.editor.showScanFeedback(message, tone === "error" ? "error" : "warn");
        }
      },
    });
  };

  document.addEventListener("aggregator-auth-ready", () => {
    resetPerformersCache();
    cachedPriceTypes = null;
    priceTypesPromise = null;
    cachedFallbackVatRates = null;
    vatRatesPromise = null;
  });
  document.addEventListener("aggregator-form-layouts-loaded", () => {
    if (current?.data && isPcTab()) {
      paintBody(current);
    }
  });

  const showTab = (active) => {
    popover.close();
    if (current) current.activeTab = active;
    tabs.forEach((tab, index) => {
      tab.setAttribute("aria-selected", String(index === active));
      tab.tabIndex = index === active ? 0 : -1;
      panels[index].hidden = index !== active;
    });
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => showTab(index));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const visibleIndices = tabs.map((t, idx) => (!t.hidden ? idx : -1)).filter((idx) => idx >= 0);
      if (visibleIndices.length < 2) return;
      const curPos = Math.max(0, visibleIndices.indexOf(index));
      let nextPos = curPos;
      if (event.key === "Home") nextPos = 0;
      else if (event.key === "End") nextPos = visibleIndices.length - 1;
      else if (event.key === "ArrowRight") nextPos = (curPos + 1) % visibleIndices.length;
      else if (event.key === "ArrowLeft") nextPos = (curPos - 1 + visibleIndices.length) % visibleIndices.length;
      const next = visibleIndices[nextPos];
      showTab(next);
      tabs[next].focus();
    });
  });

  const formatStatusLockTooltip = (lock) => {
    if (!lock) return "Статус заказ-наряда заблокирован администратором";
    const who = lock.lockedByFio ? ` (${lock.lockedByFio})` : "";
    return `Статус заблокирован администратором${who} — сотрудники не могут его изменить`;
  };

  const toggleOrderStatusLock = async (view) => {
    const docId = view?.card?.documentId;
    if (!docId || view.statusLockBusy) return;
    const nextLocked = !view.statusLocked;
    view.statusLockBusy = true;
    if (current === view) paintHeader(view);
    try {
      const res = await fetch(`/api/repairs/${encodeURIComponent(docId)}/status-lock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locked: nextLocked }),
        signal: AbortSignal.timeout(15_000),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось изменить блокировку статуса.");
      }
      view.statusLocked = payload?.statusLocked === true;
      view.statusLock = payload?.statusLock ?? null;
      document.dispatchEvent(new CustomEvent("repair-status-lock-changed", {
        detail: {
          documentId: docId,
          statusLocked: view.statusLocked,
          statusLock: view.statusLock,
        },
      }));
      if (current === view) {
        paintHeader(view);
        paintRestrictionBanner(view);
      }
    } catch (error) {
      await dgConfirmDialog({
        title: "Блокировка статуса",
        text: error instanceof Error ? error.message : "Не удалось изменить блокировку статуса.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
    } finally {
      view.statusLockBusy = false;
      if (current === view) paintHeader(view);
    }
  };

  const toggleOrderDeletionMark = async (view) => {
    const docId = view?.card?.documentId;
    if (!docId || view.deletionBusy) return;
    const isOrder = view.documentType === "order";
    const docLabel = isOrder ? "заказ покупателя" : "заказ-наряд";
    const numStr = view.card?.number ? ` № ${view.card.number}` : "";
    const curDeleted = Boolean(view.deletionMark ?? view.data?.deletionMark);
    const confirmed = await dgConfirmDialog({
      title: curDeleted ? "Снять пометку на удаление" : "Пометить на удаление",
      text: curDeleted
        ? `Снять пометку на удаление с документа «${docLabel}${numStr}» в 1С?`
        : `Пометить ${docLabel}${numStr} на удаление в 1С?`,
      confirmLabel: curDeleted ? "Снять пометку" : "Пометить на удаление",
      cancelLabel: "Отмена",
      danger: !curDeleted,
    });
    if (!confirmed) return;

    view.deletionBusy = true;
    if (current === view) paintHeader(view);
    const overlay = showDocPostingOverlay(dialog, {
      title: curDeleted ? "Снятие пометки на удаление" : "Пометка на удаление",
      subtitle: "Выполнение операции в 1С…",
    });
    try {
      const res = await fetch("/api/repairs/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "relatedAction",
          command: "toggleDeletionMark",
          targets: [{ id: docId, kind: isOrder ? "customerOrder" : "workOrder" }],
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось изменить пометку удаления.");
      }
      const errs = Array.isArray(payload?.errors) ? payload.errors : [];
      if (errs.length) {
        const msg = errs
          .map((e) => (typeof e === "string" ? e : `${e?.number ? `№ ${e.number}: ` : ""}${e?.message || "Ошибка в 1С."}`))
          .join("; ");
        throw new Error(msg);
      }
      const updated = Array.isArray(payload?.updated) ? payload.updated[0] : null;
      const nextDeleted = updated ? Boolean(updated.deletionMark) : !curDeleted;
      view.deletionMark = nextDeleted;
      if (view.data) {
        view.data.deletionMark = nextDeleted;
        if (updated && "posted" in updated) view.data.posted = Boolean(updated.posted);
      }
      if (view.card) view.card.deletionMark = nextDeleted;
      document.dispatchEvent(new Event("orders-updated"));
      if (nextDeleted) {
        overlay?.close();
        view.deletionBusy = false;
        if (current === view) forceClose();
        return;
      }
    } catch (error) {
      await dgConfirmDialog({
        title: "Пометка на удаление",
        text: error instanceof Error ? error.message : "Не удалось изменить пометку удаления.",
        confirmLabel: "Понятно",
        alertOnly: true,
      });
    } finally {
      overlay?.close();
      view.deletionBusy = false;
      if (current === view) paintHeader(view);
    }
  };

  mobileStatusLockBtn?.addEventListener("click", () => {
    if (current) void toggleOrderStatusLock(current);
  });

  const paintStatusBadge = (card, statusLocked = false, statusLock = null) => {
    const text = (card.status || "").trim();
    statusCurrent.textContent = statusLocked && text ? `${text} 🔒` : text;
    statusCurrent.hidden = !text;
    if (text) statusCurrent.dataset.tone = statusTone(text);
    else delete statusCurrent.dataset.tone;
    if (statusLocked) {
      statusCurrent.dataset.statusLocked = "true";
      statusCurrent.title = formatStatusLockTooltip(statusLock);
    } else {
      delete statusCurrent.dataset.statusLocked;
      statusCurrent.removeAttribute("title");
    }
  };

  const showHeading = (card, documentType = "workOrder", view = null) => {
    dialog.dataset.documentType = documentType;
    const { date: documentDate, number: fullNumber } = card;
    const shortNumber = fullNumber.match(/[\d\s]+$/)?.[0].replace(/\s/g, "").replace(/^0+(?=\d)/, "") || fullNumber;
    const prefix = documentType === "order" ? "Заказ покупателя" : "Заказ-наряд";
    const parsedDate = documentDate ? new Date(`${documentDate}Z`) : null;
    const formattedDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? ` от ${date.format(parsedDate)}` : "";
    dialog.querySelector("h2").textContent = `${prefix} ${shortNumber}${formattedDate}`;
    const orderNumber = dialog.querySelector(".repair-order-number");
    orderNumber.textContent = "№ " + fullNumber;
    if (isDesktopRepair() && formatAddedAt(documentDate)) {
      orderNumber.append(element("span", " от " + formatAddedAt(documentDate) + documentDate.slice(16, 19), "repair-order-issued"));
    }
    back.innerHTML = documentType === "order"
      ? '<span aria-hidden="true">←</span> К заказам покупателя'
      : '<span aria-hidden="true">←</span> К заказ-нарядам';
    paintStatusBadge(card, Boolean(view?.statusLocked), view?.statusLock ?? null);
    if (mobileStatusLockBtn) {
      const isAdminUser = Boolean(window.aggregatorAuthState?.user?.isAdmin);
      const showMobileLock = !isPcTab() && isAdminUser && Boolean(card?.documentId) && Boolean(view?.data);
      mobileStatusLockBtn.hidden = !showMobileLock;
      if (showMobileLock) {
        const locked = Boolean(view?.statusLocked);
        mobileStatusLockBtn.disabled = Boolean(view?.statusLockBusy);
        mobileStatusLockBtn.dataset.locked = locked ? "true" : "false";
        mobileStatusLockBtn.replaceChildren(
          svgIcon(ICONS.lock, "dg-btn__icon"),
          dgNode("span", locked ? "Разблокировать статус" : "Заблокировать статус"),
        );
        mobileStatusLockBtn.title = locked
          ? "Снять блокировку статуса для сотрудников"
          : "Заблокировать смену статуса для сотрудников";
      }
    }
  };

  const incoming = (row, source, cardUrl) => {
    const split = dialog.classList.contains("repair-order--workspace-tab");
    if (!split && !canViewIncoming(row)) return missing;
    const group = element("span", undefined, "repair-order-incoming");
    if (split) group.className = "stock-split-pair";
    for (const [side, count, letter, label] of [
      ["original", row.original, "О", "Поставки оригинала"], ["replacement", row.replacement, "З", "Поставки замен"],
    ]) {
      const slot = split ? element("span") : group;
      if (split) group.append(slot);
      if (!(count > 0)) continue;
      if (!source || !row.productId) { slot.textContent = number.format(count); continue; }
      const button = element("button", (split ? "" : letter + " ") + number.format(count), "nomenclature-incoming-button");
      button.type = "button";
      button.dataset.incomingSide = side;
      button.title = label;
      button.setAttribute("aria-label", `${label}, ${number.format(count)}`);
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-controls", "repair-order-incoming");
      button.addEventListener("click", (event) => popover.open(button, { id: row.productId, name: row.name }, event, source, cardUrl));
      slot.append(button);
    }
    return group;
  };

  const renderPayment = (view, { card, data, goodsTotal, workTotal, discountSummary }) => {
    const { documentType } = view;
    footerLedger.querySelector(".order-discount-bar")?.remove();
    const discountBar = isDesktopRepair() && view.editor?.buildDiscountBar("goods", discountSummary);
    if (discountBar) totals.before(discountBar);
    const isOrder = documentType === "order";
    const isLegal = isOrder || Boolean(card.counterpartyName) || card.isLegalEntity === true;
    const canEditPayment = Boolean(isDesktopRepair() && !isOrder && !isLegal && view.canEditHeader && view.editor?.isAdmin && !view.editor?.isSaving());
    const amounts = paymentAmounts(card, data);
    const reduction = discount(data);
    paymentGroup.hidden = isLegal;
    footerLedger.classList.toggle("repair-order-footer__ledger--single", isLegal);
    paymentNote.hidden = isLegal || canEditPayment || (amounts.totals.cash != null && amounts.totals.card != null);
    previewPayment = (mode, { fromUser = false } = {}) => {
      if (fromUser && canEditPayment) {
        const nextCash = mode === "cash";
        const draft = structuredClone(view.headerDraft ?? { patch: {}, names: {} });
        if (nextCash === Boolean(view.data?.cashPayment)) {
          delete draft.patch.cashPayment;
        } else {
          draft.patch.cashPayment = nextCash;
        }
        setHeaderDraft(view, draft);
        return;
      }
      if (!isLegal) {
        for (const button of paymentButtons) {
          button.disabled = !canEditPayment && amounts.totals[button.dataset.payment] == null;
          button.setAttribute("aria-pressed", String(button.dataset.payment === mode));
        }
      }
      const due = amounts.balance(mode);
      const directPaid = typeof data.paidAmount === "number" && Number.isFinite(data.paidAmount) ? data.paidAmount : 0;
      const customerAdvance = !isArchivedStatus(card.status) && typeof data.customerAdvance === "number" && data.customerAdvance > 0
        ? data.customerAdvance
        : 0;
      const totalForMode = amounts.totals[mode] ?? data.total ?? 0;
      const effectivePaid = Math.round((directPaid + customerAdvance) * 100) / 100;
      const effectiveDue = customerAdvance > 0
        ? Math.max(0, Math.round((totalForMode - effectivePaid) * 100) / 100)
        : due;
      const showDirectPaid = directPaid > 0;
      const showAdvance = customerAdvance > 0;
      const showDue = effectiveDue != null && (effectiveDue > 0 || (showAdvance && totalForMode > 0))
        && (card.paymentStatus === "partially_paid" || effectivePaid > 0 || showAdvance);
      const showBreakdown = isLegal || canEditPayment || mode === amounts.selected;
      const isOwnGoods = Boolean(view.ownGoodsScope);
      const breakdown = showBreakdown && !isOrder
        ? [
          ...(data.goods.length || goodsTotal > 0 ? [[isOwnGoods ? "Ваши товары" : "Товары", money.format(goodsTotal), "repair-order-subtotal-item"]] : []),
          ...(data.work.length || workTotal > 0 ? [[isOwnGoods ? "Ваши работы" : "Работы", money.format(workTotal), "repair-order-subtotal-item"]] : []),
        ]
        : [];
      const dueLabel = showAdvance
        ? (isLegal ? "К доплате (с авансом)" : mode === "cash" ? "К доплате наличными (с авансом)" : "К доплате картой (с авансом)")
        : (isLegal ? "Доплатить" : mode === "cash" ? "Доплатить наличными" : "Доплатить картой");
      const dueText = effectiveDue === 0 && showAdvance
        ? `${money.format(0)} (покроется авансом)`
        : money.format(effectiveDue);
      facts(totals, [
        ...breakdown,
        ...(reduction && !discountBar ? [["Ручная скидка", reduction, "repair-order-meta-item"]] : []),
        ...(showDirectPaid ? [["Оплачено", money.format(directPaid), "repair-order-paid-item"]] : []),
        ...(showAdvance ? [["Аванс покупателя", money.format(customerAdvance), "repair-order-advance-item"]] : []),
        ...(showDue ? [[dueLabel, dueText, "repair-order-due-item"]] : []),
        [isOwnGoods ? "Всего по З-Н" : "Всего", money.format(totalForMode), "repair-order-total-item"],
      ]);
    };
    const hasDraftCash = Boolean(view.headerDraft?.patch && "cashPayment" in view.headerDraft.patch);
    const desiredMode = hasDraftCash
      ? (view.headerDraft.patch.cashPayment ? "cash" : "card")
      : amounts.selected;
    const initialMode = !isLegal && (canEditPayment || amounts.totals[desiredMode] != null) ? desiredMode : amounts.selected;
    previewPayment(initialMode);
  };
  for (const button of paymentButtons) button.addEventListener("click", () => previewPayment?.(button.dataset.payment, { fromUser: true }));

  const renderFacts = (card, data, requestId, canOpenCustomers, canOpenCustomerHistory, headerFields = null) => {
    const showField = (key) => headerFields?.[key] !== false;
    const customerLabel = data.customer || card.counterpartyName || card.vehicleName || missing;
    const customerId = data.customerId || card.counterpartyId || "";
    const contractId = data.contractId || (data.contract ? card.contractId || "" : "");
    const hasContract = Boolean(contractId && data.contract);
    const allowHistory = Boolean(canOpenCustomers || canOpenCustomerHistory);

    const openHistory = (scope, trigger) => {
      if (!customerId || !allowHistory) return;
      if (canOpenCustomers && typeof onOpenCustomerHistory === "function") {
        const isArch = Boolean(current?.isArchive || isArchivedStatus(card.status));
        const target = {
          customerId,
          contractId: scope === "contract" && hasContract ? contractId : "",
          customerName: customerLabel,
          contractName: scope === "contract" && hasContract ? (data.contract || "") : "",
          returnTo: isArch
            ? { type: "archiveOrder", documentId: card.documentId, number: card.number, documentType: current?.documentType || "workOrder" }
            : { type: "activeRepair", documentId: card.documentId, number: card.number },
        };
        if (!dialog.classList.contains("repair-order--workspace-tab")) close();
        onOpenCustomerHistory(target);
        return;
      }
      inlineHistoryDialog.open({
        baseUrl: requestId
          ? `/api/repairs/refresh/${requestId}/history`
          : `/api/repairs/archive/${encodeURIComponent(card.documentId)}/history`,
        scope: scope === "contract" && hasContract ? "contract" : "customer",
        customerName: customerLabel,
        contractName: data.contract || "",
        hasContract,
        trigger,
      });
    };

    const buildHistoryLink = (label, scope, tooltip) => {
      const btn = element("button", undefined, "repair-order-fact-link");
      btn.type = "button";
      btn.dataset.repairHistoryScope = scope;
      btn.title = tooltip;
      btn.setAttribute("aria-label", `${label} — ${tooltip.toLowerCase()}`);
      btn.append(element("span", label, "repair-order-fact-link__text"), element("span", "↗", "repair-order-fact-link__icon"));
      btn.addEventListener("click", () => openHistory(scope, btn));
      return btn;
    };

    let customerValue = customerLabel;
    if (allowHistory && customerId && !current?.headerDraft?.patch.customerId) {
      customerValue = buildHistoryLink(customerLabel, "customer", "Открыть товары и работы покупателя");
    }

    let contractValue = data.contract;
    if (allowHistory && hasContract && !current?.headerDraft?.patch.contractId) {
      contractValue = buildHistoryLink(data.contract, "contract", "Открыть товары и работы по договору");
    }

    if (isDesktopRepair()) {
      const header = data.header;
      const vin = data.vin ? createCopyValueButton(data.vin, { label: "VIN", fallbackContainer: dialog }) : missing;
      const certificates = header?.certificateCount
        ? number.format(header.certificateCount) + " шт.  −" + money.format(header.certificateAmount)
        : header ? "Нет" : missing;
      const cash = data.cashPayment ? "Да" : "Нет";
      facts(summary, [
        ...(showField("customer") ? [["Покупатель", customerValue]] : []),
        ...(showField("contract") ? [["Договор", contractValue || header?.contractName || missing]] : []),
        ...(showField("phone") ? [["Телефон", card.contactPhone || missing]] : []),
        ...(showField("organization") ? [["Организация", header?.organization || missing]] : []),
        ...(showField("responsible") ? [["Ответственный", card.responsibleFio || missing]] : []),
        ...(showField("organization") ? [["Вид заказа", header?.kind || missing]] : []),
        ...(showField("vin") ? [["VIN", vin]] : []),
        ...(showField("mileage") ? [["Пробег", data.mileage == null ? missing : number.format(data.mileage) + " км"]] : []),
        ...(showField("keySlot") ? [["Ячейка для ключей", data.keySlot == null ? missing : number.format(data.keySlot)]] : []),
        ...(showField("payment") ? [
          ["Старт", formatAddedAt(header?.startedAt) || missing],
          ["Финиш", formatAddedAt(header?.finishedAt) || missing],
          ["Оплата", formatAddedAt(header?.paidAt) || missing],
          ["Оплата наличными", cash],
          ["Сертификаты", certificates],
          ["Оплачено", data.paidAmount == null ? missing : money.format(data.paidAmount)],
        ] : []),
      ]);
      return;
    }
    facts(summary, [
      ...(showField("customer") ? [["Покупатель", customerValue]] : []),
      ...(showField("contract") && data.contract ? [["Договор", contractValue]] : []),
      ...(showField("mileage") && data.mileage ? [["Пробег", `${number.format(data.mileage)} км`]] : []),
      ...(showField("vin") && data.vin ? [["VIN", createCopyValueButton(data.vin, { label: "VIN", fallbackContainer: dialog })]] : []),
      ...(showField("phone") && card.contactPhone ? [["Телефон контрагента", card.contactPhone]] : []),
      ...(showField("keySlot") && data.keySlot ? [["Ячейка для ключей", number.format(data.keySlot)]] : []),
      ...(showField("responsible") ? [["Ответственный", card.responsibleFio || missing]] : []),
    ]);
  };

  const renderPcBanner = (view) => {
    if (!isPcTab()) {
      pcBanner.hidden = true;
      pcBanner.replaceChildren();
      return;
    }
    const ed = view?.editor;
    if (!ed?.canEdit) {
      if (view?.orderEditLockReason) {
        pcBanner.hidden = false;
        pcBanner.dataset.tone = "warn";
        pcBanner.textContent = view.orderEditLockReason;
        return;
      }
      pcBanner.hidden = true;
      pcBanner.replaceChildren();
      return;
    }
    const fb = ed.getFeedback();
    const dirty = ed.isDirty();
    if (fb.error) {
      pcBanner.hidden = false;
      pcBanner.dataset.tone = "error";
      pcBanner.textContent = fb.error;
      return;
    }
    if (ed.isAdmin && !fb.hasOneCUser && dirty) {
      pcBanner.hidden = false;
      pcBanner.dataset.tone = "warn";
      pcBanner.textContent = "Для проведения заказов в 1С укажите пользователя 1С в настройках аккаунта.";
      return;
    }
    if (dirty) {
      pcBanner.hidden = false;
      pcBanner.dataset.tone = "info";
      const wrap = dgNode("span", fb.summary || "Есть несохранённые изменения");
      const resetBtn = dgNode("button", "Отменить изменения", "dg-btn dg-btn--ghost dg-btn--xs dg-ro-reset-btn");
      resetBtn.type = "button";
      resetBtn.disabled = ed.isSaving();
      resetBtn.onclick = () => ed.resetChanges();
      pcBanner.replaceChildren(wrap, resetBtn);
      return;
    }
    if (fb.success) {
      pcBanner.hidden = false;
      pcBanner.dataset.tone = "success";
      pcBanner.textContent = fb.success;
      return;
    }
    pcBanner.hidden = true;
    pcBanner.replaceChildren();
  };

  const renderPcCommandToolbar = (view) => {
    if (!isPcTab()) {
      syncDocPostingOverlay(dialog, false);
      pcToolbarHost.hidden = true;
      pcToolbarHost.replaceChildren();
      return;
    }
    pcToolbarHost.hidden = false;
    const { card, data } = isDesktopRepair() ? projectedHeader(view) : view;
    const labels = formatOrderLabels(card, view.documentType);
    const ed = view.editor;
    const saving = Boolean(ed?.isSaving());
    syncDocPostingOverlay(dialog, saving, {
      title: view.documentType === "order" ? "Проведение заказа покупателя" : "Проведение заказ-наряда",
      subtitle: "Синхронизация с 1С…",
    });
    const dirty = Boolean(ed?.isDirty());
    const posted = data?.header?.posted !== undefined ? Boolean(data.header.posted) : !card.unposted;

    const tb = dgNode("header", undefined, "dg-toolbar dg-ro-toolbar");
    const left = dgNode("div", undefined, "dg-toolbar__left");
    const right = dgNode("div", undefined, "dg-toolbar__right");

    const backBtn = createTableActionButton({
      label: "← К списку",
      variant: "ghost",
      title: "Вернуться к списку заказ-нарядов (вкладка останется открытой)",
      onClick: () => {
        document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
      },
    });

    const titleEl = dgNode("h2", labels.fullTitle, "dg-doc-title dg-ro-title");
    const postIcon = postedStatusIcon(posted, false);

    const statusText = (card.status || "").trim();
    const statusPill = statusText ? dgNode("span", statusText, `dg-status-pill is-${statusTone(statusText)}`) : null;
    const isCancelled = /^отмен[её]н/iu.test(statusText);
    const paidVal = typeof data?.paidAmount === "number"
      ? data.paidAmount
      : (typeof card.paidAmount === "number" ? card.paidAmount : null);
    const totalVal = typeof data?.total === "number"
      ? data.total
      : (typeof card.total === "number" ? card.total : null);
    const dueVal = typeof card.amountDue === "number"
      ? card.amountDue
      : (paidVal != null && totalVal != null ? Math.max(0, Math.round((totalVal - paidVal) * 100) / 100) : null);
    let effectivePayStatus = card.paymentStatus || "";
    if (!effectivePayStatus && paidVal != null && totalVal != null && totalVal > 0) {
      effectivePayStatus = paidVal >= totalVal - 0.005 ? "paid" : (paidVal > 0 ? "partially_paid" : "payment_required");
    }
    const isOverpaid = (effectivePayStatus === "paid" || effectivePayStatus === "overpaid")
      && paidVal != null && totalVal != null && paidVal > totalVal + 0.005;
    if (isOverpaid) effectivePayStatus = "overpaid";
    let paymentPill = null;
    if (!isCancelled && (effectivePayStatus === "overpaid" || effectivePayStatus === "paid" || effectivePayStatus === "partially_paid" || effectivePayStatus === "payment_required")) {
      const pillLabel = effectivePayStatus === "overpaid"
        ? "Переплата"
        : effectivePayStatus === "paid"
          ? "Оплачен"
          : effectivePayStatus === "partially_paid"
            ? "Частично оплачен"
            : "Не оплачен";
      const pillTone = (effectivePayStatus === "paid" || effectivePayStatus === "overpaid")
        ? "is-paid"
        : effectivePayStatus === "partially_paid"
          ? "is-partial"
          : "is-unpaid";
      paymentPill = dgNode("span", pillLabel, `dg-status-pill dg-payment-pill ${pillTone}`);
      paymentPill.dataset.paymentStatus = effectivePayStatus;
      const tipParts = [];
      if (paidVal != null && paidVal > 0) tipParts.push(`Оплачено: ${money.format(paidVal)}`);
      if (dueVal != null && dueVal > 0) tipParts.push(`Осталось: ${money.format(dueVal)}`);
      paymentPill.title = tipParts.length ? `${pillLabel} · ${tipParts.join(" · ")}` : pillLabel;
    }

    // "Создать на основании ▾" (Поступление в кассу / Поступление на счёт)
    const baseWrap = dgNode("div", undefined, "dg-dropdown");
    const baseBtn = createTableActionButton({
      label: "Создать на основании",
      trailingIcon: ICONS.chevronDown,
      variant: "outline",
      title: view.documentType === "order" ? "Создать документ на основании заказа покупателя" : "Создать документ на основании заказ-наряда",
    });
    const baseMenu = dgNode("div", undefined, "dg-dropdown__menu");
    baseMenu.setAttribute("role", "menu");
    baseMenu.hidden = true;

    const runCreatePaymentBasedOn = async (payKind) => {
      baseMenu.hidden = true;
      if (ed?.isDirty?.()) {
        await dgConfirmDialog({
          title: "Есть несохранённые правки",
          text: "Сначала проведите или отмените изменения в заказе, чтобы сумма платежа рассчиталась точно.",
          confirmLabel: "Понятно",
          alertOnly: true,
        });
        return;
      }
      const orderId = view.card.documentId;
      const onReturnToSource = () => {
        if (orderId) restoreOrder(orderId);
      };
      if (payKind === "cashReceipt") {
        await startCashReceiptFromOrder(orderId, { onReturnToSource });
      } else if (payKind === "bankReceipt") {
        await startBankReceiptFromOrder(orderId, { onReturnToSource });
      } else if (payKind === "customerReturn") {
        await openCustomerReturnFromOrder(orderId, { onReturnToSource });
      }
    };

    const makeBaseMenuItem = (action, label, iconPaths) => {
      const btn = dgNode("button", undefined, "dg-ctx-menu__item");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.dataset.orderBaseAction = action;
      btn.append(
        svgIcon(iconPaths, "dg-ctx-menu__icon"),
        dgNode("span", label, "dg-ctx-menu__label"),
      );
      btn.onclick = () => { void runCreatePaymentBasedOn(action); };
      return btn;
    };

    const cashItem = makeBaseMenuItem("cashReceipt", "Поступление в кассу", [
      "M2 4.5h12v7H2Z",
      "M8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z",
      "M4 6.5v3",
      "M12 6.5v3",
    ]);
    const bankItem = makeBaseMenuItem("bankReceipt", "Поступление на счёт", [
      "M2 4.5h12v7H2Z",
      "M2 7h12",
      "M4.5 9.5h3",
    ]);
    const returnItem = makeBaseMenuItem("customerReturn", "Возврат от покупателя", [
      "M3 7.5h8.5a2.5 2.5 0 1 1 0 5H8",
      "M6 4.5 3 7.5l3 3",
    ]);

    baseMenu.append(cashItem, bankItem, returnItem);
    baseBtn.onclick = (e) => {
      e.stopPropagation();
      baseMenu.hidden = !baseMenu.hidden;
    };
    document.addEventListener("pointerdown", (e) => {
      if (!baseMenu.hidden && !baseWrap.contains(e.target)) baseMenu.hidden = true;
    }, { signal: view.controller.signal });
    baseWrap.append(baseBtn, baseMenu);

    const relatedBtn = createTableActionButton({
      label: "Связанные документы",
      icon: ICONS.tree,
      variant: "outline",
      title: "Открыть дерево связанных документов из 1С",
      onClick: () => {
        baseMenu.hidden = true;
        void openRelatedDocsForDocument(view.card.documentId, labels.fullTitle, { purchasing: false });
      },
    });

    // Status is edited directly inside the unified PC document header ("Состояние"),
    // so no separate "Изменить статус" button is shown in the PC command toolbar.
    const statusLockBadge = view.statusLocked
      ? (() => {
        const badge = dgNode("span", undefined, "dg-status-pill dg-status-lock-badge");
        badge.dataset.statusLocked = "true";
        badge.title = formatStatusLockTooltip(view.statusLock);
        badge.append(svgIcon(ICONS.lock, "dg-status-lock-badge__icon"), dgNode("span", "Статус заблокирован"));
        return badge;
      })()
      : null;
    const canCreatePay = view.orderPermissions
      ? Boolean(view.orderPermissions.canCreatePayments)
      : Boolean(ed?.isAdmin || window.aggregatorAuthState?.user?.isAdmin);
    left.append(
      backBtn,
      postIcon,
      titleEl,
      ...(statusPill ? [statusPill] : []),
      ...(statusLockBadge ? [statusLockBadge] : []),
      ...(paymentPill ? [paymentPill] : []),
      ...(canCreatePay ? [baseWrap] : []),
      relatedBtn,
    );

    if (ed?.isAdmin) {
      const hasUndistributed = view.documentType !== "order" && (ed.getUndistributedGoods?.().length || 0) > 0;
      const postCloseBtn = createTableActionButton({
        label: saving ? "Проводим…" : "Провести и закрыть",
        variant: "primary",
        disabled: saving || !ed.getFeedback().hasOneCUser,
        onClick: async () => {
          if (!dirty && posted && !hasUndistributed) {
            forceClose();
            return;
          }
          const ok = await ed.save({ post: true, forcePost: true });
          if (ok && current === view) forceClose();
        },
      });
      postCloseBtn.dataset.orderPcSave = "post-close";
      const writeBtn = createTableActionButton({
        label: "Записать",
        variant: "outline",
        disabled: saving || !dirty || !ed.getFeedback().hasOneCUser,
        title: "Записать документ в 1С без проведения",
        onClick: () => void ed.save({ post: false }),
      });
      writeBtn.dataset.orderPcSave = "write";
      const postBtn = createTableActionButton({
        label: "Провести",
        variant: "outline",
        disabled: saving || (!dirty && posted && !hasUndistributed) || !ed.getFeedback().hasOneCUser,
        title: "Провести документ в 1С",
        onClick: () => void ed.save({ post: true, forcePost: true }),
      });
      postBtn.dataset.orderPcSave = "post";
      const cancelBtn = dirty && !saving
        ? createTableActionButton({
          label: "Отменить",
          variant: "ghost",
          title: "Отменить несохранённые изменения",
          onClick: () => ed.resetChanges(),
        })
        : null;
      if (cancelBtn) cancelBtn.dataset.orderPcCancel = "true";
      right.append(postCloseBtn, writeBtn, postBtn, ...(cancelBtn ? [cancelBtn] : []));
    } else if (ed?.isMechanic) {
      const saveDraftsBtn = createTableActionButton({
        label: saving ? "Сохраняем…" : "Сохранить черновики",
        variant: "primary",
        disabled: saving || !dirty,
        onClick: () => void ed.save(),
      });
      right.append(saveDraftsBtn);
    }

    const authUser = window.aggregatorAuthState?.user;
    const isAdminUser = !authUser || Boolean(authUser.isAdmin);
    const ordRestr = authUser?.repairSettings?.orderRestrictions;
    const canToggleDeletion = Boolean(
      view.card?.documentId
      && (isAdminUser || (!authUser?.readOnly && ordRestr?.canEditOrders && ordRestr?.forbidDeletionMark === false)),
    );
    const docMoreItems = [];
    if (Boolean(authUser?.isAdmin) && view.card?.documentId) {
      docMoreItems.push({
        label: view.statusLocked ? "Разблокировать статус" : "Заблокировать статус",
        icon: ICONS.lock,
        disabled: Boolean(view.statusLockBusy),
        onClick: () => void toggleOrderStatusLock(view),
      });
    }
    if (canToggleDeletion) {
      if (docMoreItems.length) docMoreItems.push({ divider: true });
      docMoreItems.push(createMoreMenuDeletionItem({
        deletionMark: Boolean(view.deletionMark ?? view.data?.deletionMark),
        disabled: Boolean(view.deletionBusy || saving),
        onClick: () => void toggleOrderDeletionMark(view),
      }));
    }
    const docMoreBtn = createMoreMenuButton({
      title: "Ещё команды формы",
      items: docMoreItems,
      onRefresh: () => {
        if (ed?.isDirty?.()) {
          void dgConfirmDialog({
            title: "Обновить документ из 1С?",
            text: "Несохранённые изменения будут потеряны. Продолжить?",
            confirmLabel: "Обновить",
          }).then((ok) => {
            if (!ok) return;
            ed.resetChanges();
            if (useDirectLoad(view)) void loadDirectOrder(view);
            else void load(view);
          });
          return;
        }
        if (useDirectLoad(view)) void loadDirectOrder(view);
        else void load(view);
      },
    });
    right.append(docMoreBtn);

    const closeBtn = dgNode("button", "×", "dg-btn dg-btn--ghost dg-btn--icon-only dg-ro-close-btn");
    closeBtn.type = "button";
    closeBtn.title = "Закрыть вкладку документа";
    closeBtn.setAttribute("aria-label", "Закрыть вкладку");
    closeBtn.onclick = () => requestClose();
    right.append(closeBtn);

    tb.append(left, right);
    pcToolbarHost.replaceChildren(tb);
    renderPcBanner(view);
  };

  const paintHeader = (view) => {
    const { card, data } = isDesktopRepair() ? projectedHeader(view) : view;
    showHeading(card, view.documentType, view);
    if (isPcTab()) {
      renderPcCommandToolbar(view);
      summary.hidden = true;
      pcHeaderHost.hidden = !Boolean(view.data);
      activePcHeaderCtrl?.destroy();
      activePcHeaderCtrl = null;
      pcHeaderHost.replaceChildren();
      if (view.data) {
        const allowHistory = Boolean(view.canOpenCustomers || view.canOpenCustomerHistory);
        const openHistoryFromHeader = (scope, trigger) => {
          const customerId = data.customerId || card.counterpartyId || "";
          const contractId = data.contractId || (data.contract ? card.contractId || "" : "");
          const hasContract = Boolean(contractId && data.contract);
          const customerLabel = data.customer || card.counterpartyName || card.vehicleName || "";
          if (!customerId || !allowHistory) return;
          if (view.canOpenCustomers && typeof onOpenCustomerHistory === "function") {
            const isArch = Boolean(view.isArchive || isArchivedStatus(card.status));
            onOpenCustomerHistory({
              customerId,
              contractId: scope === "contract" && hasContract ? contractId : "",
              customerName: customerLabel,
              contractName: scope === "contract" && hasContract ? (data.contract || "") : "",
              returnTo: isArch
                ? { type: "archiveOrder", documentId: card.documentId, number: card.number, documentType: view.documentType || "workOrder" }
                : { type: "activeRepair", documentId: card.documentId, number: card.number },
            });
            return;
          }
          inlineHistoryDialog.open({
            baseUrl: view.requestId
              ? `/api/repairs/refresh/${view.requestId}/history`
              : `/api/repairs/archive/${encodeURIComponent(card.documentId)}/history`,
            scope: scope === "contract" && hasContract ? "contract" : "customer",
            customerName: customerLabel,
            contractName: data.contract || "",
            hasContract,
            trigger,
          });
        };
        activePcHeaderCtrl = buildPcOrderHeader({
          view,
          card,
          data,
          editable: Boolean(view.canEditHeader && !view.editor?.isSaving()),
          isWorkOrder: view.documentType === "workOrder",
          canOneCStatus: Boolean((view.statusSource === "oneC" && view.canChangeStatus) || (view.canEditHeader && view.hasOneCUser)),
          isEditorBusy: () => Boolean(view.editor?.isDirty() || view.editor?.isSaving()),
          onOneCStatusChanged: () => forceClose(),
          onPatch: (draft) => setHeaderDraft(view, draft),
          onOpenHistory: allowHistory ? openHistoryFromHeader : null,
          onOpenCertificates: () => openRepairHeader(view, (draft) => setHeaderDraft(view, draft)),
          onVatChange: (vat, vatIncluded) => {
            view.editor?.setTaxSettings({ vat, vatIncluded });
            if (!view.editor) paintBody(view);
          },
        });
        pcHeaderHost.replaceChildren(activePcHeaderCtrl.el);
      } else {
        pcHeaderHost.replaceChildren();
      }
      scannerReadyBadge.hidden = true;
      return;
    }
    pcToolbarHost.hidden = true;
    pcBanner.hidden = true;
    pcHeaderHost.hidden = true;
    summary.hidden = false;
    renderFacts(card, data, view.requestId, view.canOpenCustomers, view.canOpenCustomerHistory, view.headerFields);
    renderStatusBar(view, view.card, view.documentType === "workOrder" && view.canChangeStatus);
  };

  const setHeaderDraft = (view, draft) => {
    if (current !== view || !isDesktopRepair() || !view.canEditHeader || view.editor.isSaving()) return;
    view.headerDraft = Object.keys(draft.patch).length ? draft : null;
    paintHeader(view);
    view.editor.headerChanged();
  };

  const renderStatusBar = (view, card, canChangeStatus) => {
    if (view.statusSource === "oneC" && view.canChangeStatus) {
      statusBar.hidden = false;
      statusConfirm.hidden = true;
      statusFeedback.textContent = "";
      const change = stateButton(card.documentId, view.documentType === "workOrder", isArchivedStatus(card.status), forceClose,
        () => view.editor?.isDirty() || view.editor?.isSaving());
      change.className = "repair-header-edit";
      statusActions.replaceChildren(change);
      if (isDesktopRepair() && view.canEditHeader) {
        const edit = element("button", "Изменить реквизиты", "repair-header-edit");
        edit.type = "button";
        edit.onclick = () => openRepairHeader(view, draft => setHeaderDraft(view, draft));
        statusActions.append(edit);
      }
      return;
    }
    if (isDesktopRepair()) {
      statusActions.replaceChildren();
      statusConfirm.hidden = true;
      statusFeedback.textContent = "";
      statusBar.hidden = !view.canEditHeader;
      if (!view.canEditHeader) return;
      statusCurrent.hidden = true;
      const select = element("select", undefined, "repair-order-status-select");
      select.setAttribute("aria-label", "Статус заказ-наряда");
      const actual = card.status || missing;
      const allowedTargets = resolveStatusTargets(view);
      const targets = allowedTargets.includes(actual) ? allowedTargets : [actual, ...allowedTargets];
      select.append(...targets.map((target) => new Option(target, target)));
      select.value = view.headerDraft?.patch.status || actual;
      select.dataset.tone = statusTone(select.value);
      select.onchange = () => {
        const draft = view.headerDraft ?? { patch: {}, names: {} };
        if (select.value === actual) delete draft.patch.status;
        else draft.patch.status = select.value;
        setHeaderDraft(view, draft);
        statusActions.querySelector("select")?.focus();
      };
      const edit = element("button", "Изменить реквизиты", "repair-header-edit");
      edit.type = "button";
      edit.onclick = () => {
        if (current !== view || view.editor.isSaving()) return;
        openRepairHeader(view, (draft) => setHeaderDraft(view, draft));
      };
      select.disabled = edit.disabled = view.editor.isSaving();
      statusActions.append(select, edit);
      return;
    }
    const allowedTargets = resolveStatusTargets(view);
    statusBar.hidden = !canChangeStatus || !allowedTargets.length || !card.counterpartyName || !onStatusChange;
    statusConfirm.hidden = true;
    statusFeedback.textContent = "";
    delete statusFeedback.dataset.tone;
    if (statusBar.hidden) {
      statusActions.replaceChildren();
      return;
    }
    let pendingTarget = null;
    let saving = false;
    const paint = (currentCard) => {
      paintStatusBadge(currentCard);
      const normalized = (currentCard.status || "").trim().toLocaleLowerCase("ru-RU");
      statusActions.replaceChildren(...allowedTargets.map((target) => {
        const isCurrent = normalized === target.toLocaleLowerCase("ru-RU");
        const isPending = pendingTarget === target;
        const button = element("button", target, "repair-order-status-btn");
        button.type = "button";
        button.dataset.repairStatusTarget = target;
        button.setAttribute("aria-pressed", String(isCurrent));
        if (isPending) button.dataset.pending = "true";
        button.disabled = saving || isCurrent;
        button.addEventListener("click", () => {
          if (current !== view || saving) return;
          pendingTarget = isPending ? null : target;
          statusFeedback.textContent = "";
          delete statusFeedback.dataset.tone;
          paint(view.card);
          if (pendingTarget) statusConfirmYes.focus();
        });
        return button;
      }));
      statusConfirm.hidden = !pendingTarget;
      statusConfirmYes.disabled = saving;
      statusConfirmNo.disabled = saving;
      if (pendingTarget) {
        statusConfirmText.textContent = `Изменить статус заказа № ${currentCard.number} на «${pendingTarget}»?`;
      }
    };
    statusConfirmNo.onclick = () => {
      if (current !== view || saving) return;
      pendingTarget = null;
      paint(view.card);
    };
    statusConfirmYes.onclick = async () => {
      if (current !== view || saving || !pendingTarget) return;
      const target = pendingTarget;
      if (needsLegalMileageForStatusChange({
        documentType: view.documentType,
        card: view.card,
        data: view.data,
        currentStatus: view.card?.status,
        nextStatus: target,
        mileage: view.headerDraft?.patch && "mileage" in view.headerDraft.patch
          ? view.headerDraft.patch.mileage
          : view.data?.mileage,
      })) {
        pendingTarget = null;
        paint(view.card);
        statusFeedback.textContent = LEGAL_MILEAGE_ERROR_MESSAGE;
        statusFeedback.dataset.tone = "error";
        return;
      }
      saving = true;
      paint(view.card);
      statusFeedback.textContent = "Сохраняем статус в 1С…";
      statusFeedback.dataset.tone = "loading";
      const outcome = await onStatusChange(view.card, target);
      if (current !== view) return;
      saving = false;
      if (!outcome?.ok) {
        paint(view.card);
        statusFeedback.textContent = outcome?.message || "Не удалось изменить статус заказ-наряда.";
        statusFeedback.dataset.tone = "error";
        return;
      }
      pendingTarget = null;
      const updatedCard = outcome.result?.repair ?? { ...view.card, status: outcome.result?.status ?? target };
      view.card = updatedCard;
      paint(updatedCard);
      statusFeedback.textContent = `Статус изменён: «${updatedCard.status}».`;
      statusFeedback.dataset.tone = "success";
      notifyOrdersChange();
    };
    paint(card);
  };

  const renderTabContent = (tab, label, count, amount, draftInfo = null) => {
    const title = element("span", `${label} (${count})`, "repair-order-tab-label");
    const sum = element("span", money.format(amount), "repair-order-tab-sum");
    const parts = [title, sum];
    if (draftInfo && draftInfo.total > 0) {
      const pill = element(
        "span",
        `Черн. ${draftInfo.total}`,
        draftInfo.missing > 0 ? "order-tab-draft-pill order-tab-draft-pill--missing" : "order-tab-draft-pill",
      );
      parts.push(pill);
    }
    tab.replaceChildren(...parts);
  };

  const buildSectionHead = (label, count, amount) => {
    const head = element("div", undefined, "repair-order-section-head");
    head.append(
      element("span", `${label} (${count})`, "repair-order-section-head__title"),
      element("span", money.format(amount), "repair-order-section-head__sum"),
    );
    return head;
  };

  const barcodeIconSvg = () => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 20 16");
    svg.setAttribute("width", "15");
    svg.setAttribute("height", "13");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "currentColor");
    for (const [x, w] of [[1, 2], [4, 1], [6, 2], [9, 1], [11, 2], [14, 1], [16, 2]]) {
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(x));
      rect.setAttribute("y", "1");
      rect.setAttribute("width", String(w));
      rect.setAttribute("height", "14");
      rect.setAttribute("rx", "0.4");
      svg.append(rect);
    }
    return svg;
  };

  const buildPanelToolbar = ({
    panelKey, searchPlaceholder, addLabel, secondaryAddLabel, queryValue, canEdit, canScan, pasteInfo,
    onSearchInput, onAddClick, onSecondaryAddClick, onPasteClick, onScanClick,
  }) => {
    const toolbar = element("div", undefined, "order-panel-toolbar");
    const searchLabel = element("label", undefined, "order-table-search");
    const searchInput = element("input", undefined, "order-table-search__input");
    searchInput.type = "search";
    searchInput.enterKeyHint = "search";
    searchInput.autocomplete = "off";
    searchInput.placeholder = searchPlaceholder;
    searchInput.setAttribute("aria-label", searchPlaceholder);
    searchInput.dataset.orderTableSearch = panelKey;
    searchInput.value = queryValue || "";
    searchInput.addEventListener("input", () => onSearchInput(searchInput.value));
    searchInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        searchInput.blur();
      }
    });
    searchLabel.append(searchInput);
    toolbar.append(searchLabel);

    if (canEdit) {
      const actionsWrap = element("div", undefined, "order-panel-toolbar__actions");
      if (canScan && typeof onScanClick === "function") {
        const scanBtn = element("button", undefined, "order-edit-btn order-edit-btn--secondary order-panel-toolbar__scan");
        scanBtn.type = "button";
        scanBtn.dataset.orderScanBtn = panelKey;
        scanBtn.title = "Сканировать штрихкод (сканер работает автоматически) или ввести вручную";
        scanBtn.append(barcodeIconSvg(), element("span", "Сканер"));
        scanBtn.addEventListener("click", onScanClick);
        actionsWrap.append(scanBtn);
      }
      if (pasteInfo && pasteInfo.count > 0 && typeof onPasteClick === "function") {
        const pasteBtn = element(
          "button",
          `Вставить (${pasteInfo.count})`,
          "order-edit-btn order-edit-btn--secondary order-panel-toolbar__paste",
        );
        pasteBtn.type = "button";
        pasteBtn.dataset.orderPasteBtn = panelKey;
        pasteBtn.title = pasteInfo.sourceNumber
          ? `Вставить скопированные позиции из заказа № ${pasteInfo.sourceNumber}`
          : "Вставить скопированные позиции";
        pasteBtn.addEventListener("click", onPasteClick);
        actionsWrap.append(pasteBtn);
      }
      const addBtn = element("button", addLabel, "order-edit-btn order-edit-btn--primary order-panel-toolbar__add");
      addBtn.type = "button";
      addBtn.dataset.orderAddRow = panelKey;
      addBtn.addEventListener("click", onAddClick);
      actionsWrap.append(addBtn);
      if (secondaryAddLabel && typeof onSecondaryAddClick === "function") {
        const secBtn = element("button", secondaryAddLabel, "order-edit-btn order-edit-btn--secondary order-panel-toolbar__secondary-add");
        secBtn.type = "button";
        secBtn.addEventListener("click", onSecondaryAddClick);
        actionsWrap.append(secBtn);
      }
      toolbar.append(actionsWrap);
    }
    return { toolbar, searchInput };
  };

  const buildSelectAllHeader = (labelText, panelItemType, stats, onToggle) => {
    const wrap = element("label", undefined, "order-header-select-all");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = stats.allSelected;
    cb.indeterminate = stats.someSelected;
    cb.dataset.orderSelectAll = panelItemType;
    cb.setAttribute("aria-label", `Выбрать все позиции (${labelText})`);
    cb.addEventListener("change", () => onToggle(cb.checked));
    wrap.append(cb, element("span", labelText));
    return wrap;
  };

  const buildEmptySearchBox = (query, onReset) => {
    const box = element("div", undefined, "repair-order-panel-empty repair-order-panel-empty--search");
    box.append(element("span", `По запросу «${query}» ничего не найдено.`));
    const resetBtn = element("button", "Сбросить поиск", "order-edit-btn order-edit-btn--secondary order-edit-btn--sm");
    resetBtn.type = "button";
    resetBtn.addEventListener("click", onReset);
    box.append(resetBtn);
    return box;
  };

  const buildPcPanelToolbar = ({
    panelKey, itemType, searchPlaceholder, addLabel, queryValue, canEdit, isAdmin,
    pasteInfo, selectedCount, batchEditActive = false, onBatchToggle = null,
    onSearchInput, onAddClick, onCopyClick, onPasteClick, onDeleteClick, onColsClick,
  }) => {
    const leftItems = [];
    if (canEdit) {
      const addBtn = createTableActionButton({
        label: addLabel.replace(/^\+\s*/, ""),
        icon: ICONS.plus,
        variant: "primary",
        className: "order-panel-toolbar__add",
        onClick: onAddClick,
      });
      addBtn.dataset.orderAddRow = panelKey;
      leftItems.push(addBtn);
    }
    if (isAdmin) {
      const clip = createClipboardButtons({
        onCopy: onCopyClick,
        onPaste: onPasteClick,
      });
      clip.copyBtn.disabled = selectedCount <= 0;
      clip.setCopyActive(selectedCount > 0, selectedCount > 0 ? `Копировать выбранные (${selectedCount})` : "Выберите строки для копирования");
      clip.setPasteState({
        count: pasteInfo?.count || 0,
        disabled: !(pasteInfo?.count > 0),
        title: pasteInfo?.sourceNumber
          ? `Вставить из заказа № ${pasteInfo.sourceNumber} (${pasteInfo.count})`
          : pasteInfo?.count > 0 ? `Вставить (${pasteInfo.count})` : "Буфер обмена пуст",
      });
      clip.pasteBtn.dataset.orderPasteBtn = panelKey;
      leftItems.push(clip.el);

      const delBtn = createTableActionButton({
        icon: ICONS.trash,
        variant: "outline",
        iconOnly: true,
        disabled: selectedCount <= 0,
        title: selectedCount > 0 ? `Удалить выбранные (${selectedCount})` : "Удалить выбранные строки",
        ariaLabel: "Удалить выбранные строки",
        onClick: onDeleteClick,
      });
      leftItems.push(delBtn);
    }
    if (typeof onBatchToggle === "function") {
      const batchBtn = createTableActionButton({
        label: "Изменить",
        variant: "outline",
        className: batchEditActive ? "is-active" : "",
        title: batchEditActive ? "Скрыть панель группового изменения строк" : "Групповое изменение строк",
        onClick: onBatchToggle,
      });
      batchBtn.setAttribute("aria-pressed", String(Boolean(batchEditActive)));
      batchBtn.dataset.orderBatchToggle = panelKey;
      leftItems.push(batchBtn);
    }
    const searchCtrl = createToolbarSearch({
      placeholder: searchPlaceholder,
      ariaLabel: searchPlaceholder,
      onInput: (val) => onSearchInput(val),
      onClear: () => onSearchInput(""),
    });
    searchCtrl.input.dataset.orderTableSearch = panelKey;
    searchCtrl.setValue(queryValue || "");

    const rightItems = [searchCtrl.el];
    if (typeof onColsClick === "function") {
      const moreBtn = createMoreMenuButton({
        items: [{
          label: "Изменить форму",
          icon: ICONS.columns,
          onClick: onColsClick,
        }],
      });
      rightItems.push(moreBtn);
    }

    const tb = createTableToolbar({ left: leftItems, right: rightItems, className: "dg-ro-panel-toolbar" });
    return { toolbar: tb.el, searchInput: searchCtrl.input };
  };

  const attachPcTableRowMenu = (table, panelItemType, rowsList, allCommittedRows, cardUrl, { onSelectionChanged } = {}) => {
    const tbody = table.tBodies[0];
    if (!tbody) return;
    attachPcRowSelectionGuard(tbody);
    let anchorKey = null;
    const syncCommittedSelectionDom = (selectedSet) => {
      for (const rowEl of tbody.querySelectorAll("tr.order-committed-row")) {
        const k = rowEl.dataset.committedRowKey || "";
        rowEl.classList.toggle("is-selected", Boolean(k && selectedSet.has(k) && !rowEl.classList.contains("is-removing")));
      }
    };

    tbody.addEventListener("click", (event) => {
      if (!current) return;
      const ed = current.editor;
      if (!ed?.isAdmin) return;
      if (event.target instanceof Element && event.target.closest("input, button, a, select, textarea, label, .dg-cell-editing, .dg-ed-open-card")) return;
      const tr = event.target instanceof Element ? event.target.closest("tr.order-committed-row") : null;
      if (!tr || tr.classList.contains("is-removing")) return;
      const key = tr.dataset.committedRowKey || "";
      if (!key) return;
      const orderedKeys = [...tbody.querySelectorAll("tr.order-committed-row:not(.is-removing)")]
        .map((r) => r.dataset.committedRowKey || "")
        .filter(Boolean);
      const selectedSet = new Set(ed.getSelectedCommittedKeys(panelItemType));
      const res = applyPcRowSelectionClick(event, { key, orderedKeys, selectedSet, anchorKey });
      anchorKey = res.anchorKey;
      ed.selectCommittedKeys(panelItemType, [...selectedSet], { silent: true });
      syncCommittedSelectionDom(selectedSet);
      onSelectionChanged?.(selectedSet.size);
    });

    const hostPanel = tbody.closest(".repair-order-panel") || panels[panelItemType === "work" ? 1 : 0];
    if (hostPanel) {
      hostPanel.onCommittedSelectionSync = (count) => {
        if (!tbody.isConnected) return;
        onSelectionChanged?.(count);
      };
      if (!hostPanel._roCommittedSyncBound) {
        hostPanel._roCommittedSyncBound = true;
        hostPanel.addEventListener("ro-committed-selection-sync", (ev) => {
          hostPanel.onCommittedSelectionSync?.(Number(ev.detail?.count) || 0);
        });
      }
    }

    tbody.addEventListener("contextmenu", (event) => {
      if (!current) return;
      const ed = current.editor;

      // 1. Newly added inline row (including right-click directly inside <input> while filling it in)
      const newTr = event.target.closest("tr.order-inline-row.is-new");
      if (newTr) {
        const localId = newTr.dataset.inlineNewId;
        if (!localId) return;
        event.preventDefault();
        event.stopPropagation();
        const newRow = ed?.getNewRowById?.(localId);
        const items = [];
        if (panelItemType === "goods" && newRow?.productId && cardUrl) {
          const url = cardUrl({ id: newRow.productId });
          if (url) {
            items.push({
              label: "Карточка товара",
              icon: ICONS.externalLink,
              run: () => { void openProductCard({ id: newRow.productId, name: newRow.name, article: newRow.article || "" }, url); },
            });
          }
        }
        items.push({
          label: "Удалить строку",
          icon: ICONS.trash,
          kbd: "Del",
          danger: true,
          run: () => ed?.removeNewRow?.(localId),
        });
        pcRowCtx.open(event, items);
        return;
      }

      // 2. Saved draft row (mechanic drafts)
      const draftTr = event.target.closest("tr.order-inline-row[data-draft-id]");
      if (draftTr) {
        const draftId = draftTr.dataset.draftId;
        if (!draftId) return;
        event.preventDefault();
        event.stopPropagation();
        const items = [];
        if (ed?.canEdit && !ed?.isAdmin) {
          const marked = ed.isDraftMarkedRemove?.(draftId);
          items.push({
            label: marked ? "Вернуть черновик" : "Удалить черновик",
            icon: marked ? ICONS.refresh : ICONS.trash,
            danger: !marked,
            run: () => ed.toggleDraftRemoval?.(draftId),
          });
        }
        if (items.length) pcRowCtx.open(event, items);
        return;
      }

      // 3. Committed row
      const tr = event.target.closest("tr.order-committed-row");
      if (!tr) return;
      event.preventDefault();
      event.stopPropagation();
      const idx = [...tbody.querySelectorAll("tr.order-committed-row")].indexOf(tr);
      const entry = rowsList[idx];
      if (!entry) return;
      const { row, fullIndex } = entry;
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (ed?.isAdmin) {
        const curSel = ed.getSelectedCommittedKeys(panelItemType);
        if (!curSel.includes(key)) {
          const nextSet = new Set([key]);
          anchorKey = key;
          ed.selectCommittedKeys(panelItemType, [key], { silent: true });
          syncCommittedSelectionDom(nextSet);
          onSelectionChanged?.(1);
        }
      }
      const isDeleting = Boolean(ed?.isCommittedDeleting?.(key));
      const isCancelling = Boolean(ed?.isCommittedCancelling?.(key));
      const hasPatch = Boolean(ed?.hasCommittedPatch?.(key));
      const items = [];
      if (ed?.canEdit && isDeleting) {
        items.push({
          label: "Отменить удаление",
          icon: ICONS.refresh,
          run: () => ed.restoreCommittedDeletion?.(key),
        });
      }
      if (ed?.isAdmin && isCancelling) {
        items.push({
          label: "Не отменять строку",
          icon: ICONS.refresh,
          run: () => ed.unmarkCommittedCancellation?.(key),
        });
      }
      if (ed?.canEdit && !isDeleting) {
        items.push({
          label: "Изменить строку",
          icon: ICONS.pencil,
          kbd: "Enter",
          run: () => ed.startEditCommittedRow(panelItemType, row, fullIndex),
        });
        if (hasPatch) {
          items.push({
            label: "Отменить правки строки",
            icon: ICONS.refresh,
            run: () => ed.revertCommittedPatch?.(key),
          });
        }
        if (ed?.isAdmin && !isCancelling) {
          items.push({
            label: "Отменить строку (Отменён)",
            icon: ICONS.close,
            run: () => { void promptCancelOrderRow(view, panelItemType, row, fullIndex); },
          });
        }
      }
      if (panelItemType === "goods" && row.productId && cardUrl) {
        const url = cardUrl({ id: row.productId });
        if (url) {
          items.push({
            label: "Карточка товара",
            icon: ICONS.externalLink,
            run: () => { void openProductCard({ id: row.productId, name: row.name, article: row.article || "" }, url); },
          });
        }
      }
      if (panelItemType === "goods" && row.productId && canQuickEditNomenclature()) {
        items.push({
          label: "Переименовать / редактировать товар",
          icon: ICONS.pencil,
          kbd: "F2",
          run: () => openQuickEditProductDialog({
            id: row.productId,
            name: row.name,
            article: row.article || "",
            isService: false,
          }),
        });
      }
      if (panelItemType === "work" && row.productId && canQuickEditNomenclature()) {
        items.push({
          label: "Переименовать услугу",
          icon: ICONS.pencil,
          kbd: "F2",
          run: () => openQuickEditProductDialog({
            id: row.productId,
            name: row.name,
            isService: true,
          }),
        });
      }
      if (panelItemType === "goods" && row.article && !current.data?.hideArticles && productPricing?.available()) {
        items.push({
          label: "Найти в Проценке",
          icon: ICONS.search,
          run: () => {
            if (!dialog.classList.contains("repair-order--workspace-tab")) close();
            productPricing.open(row.article);
          },
        });
      }
      if (ed?.isAdmin) {
        const clip = ed.getClipboardInfo(panelItemType);
        items.push(
          { divider: true },
          {
            label: "Копировать выбранные",
            icon: ICONS.copy,
            kbd: "F9",
            run: () => ed.copySelectedCommitted(panelItemType, allCommittedRows),
          },
          {
            label: clip?.count > 0 ? `Вставить (${clip.count})` : "Вставить",
            icon: ICONS.paste,
            disabled: !(clip?.count > 0),
            run: () => ed.startPaste(panelItemType),
          },
          { divider: true },
          {
            label: "Удалить выбранные",
            icon: ICONS.trash,
            kbd: "Del",
            danger: true,
            run: () => ed.deleteSelectedCommitted(panelItemType, allCommittedRows),
          },
        );
      } else if (ed?.canEdit && !isDeleting) {
        items.push(
          { divider: true },
          {
            label: "Предложить удаление строки",
            icon: ICONS.trash,
            kbd: "Del",
            danger: true,
            run: () => ed.markCommittedDeletion?.(panelItemType, row, fullIndex),
          },
        );
      }
      if (items.length) pcRowCtx.open(event, items);
    });
  };

  const getEffectiveVatState = (view) => {
    const edTax = view.editor?.getEffectiveTaxSettings?.();
    if (edTax) {
      return { vat: Boolean(edTax.vat), vatIncluded: Boolean(edTax.vatIncluded), vatRates: edTax.vatRates || [] };
    }
    const patch = view.headerDraft?.patch;
    const vat = Boolean(patch && "vat" in patch ? patch.vat : view.data?.vat);
    const vatIncluded = Boolean(patch && "vatIncluded" in patch ? patch.vatIncluded : view.data?.vatIncluded);
    const vatRates = Array.isArray(view.data?.vatRates) ? view.data.vatRates : [];
    return { vat, vatIncluded, vatRates };
  };

  const formatRowLineSum = (row, vat, vatIncluded) => {
    if (row.noAccounting) return 0;
    if (typeof row.sum === "number" && Number.isFinite(row.sum)) return row.sum;
    if (vat && !vatIncluded) {
      return Math.max(0, Math.round(((Number(row.total) || 0) - (Number(row.tax) || 0)) * 100) / 100);
    }
    return Number(row.total) || 0;
  };

  const formatRowVatRate = (row, data) => {
    if (row.vatRateName) return row.vatRateName;
    if (typeof row.rate === "number" && row.rate > 0) return `${row.rate}%`;
    if (typeof data?.vatRate === "number" && data.vatRate > 0) return `${data.vatRate}%`;
    return "Без НДС";
  };

  const getPanelTempVisibleSet = (view, tabKey) => {
    if (!view.tempVisibleCols) view.tempVisibleCols = { goods: new Set(), work: new Set() };
    return view.tempVisibleCols[tabKey];
  };

  const setPanelTempVisibleSet = (view, tabKey, ids) => {
    const set = getPanelTempVisibleSet(view, tabKey);
    set.clear();
    if (Array.isArray(ids)) {
      for (const id of ids) if (id) set.add(id);
    }
  };

  const hasBatchActionsForPanel = (view, panelItemType, isOrder) => {
    const ed = view?.editor;
    if (!ed?.isAdmin) return false;
    const isFullAdmin = view.orderPermissions ? Boolean(view.orderPermissions.isFullAdmin) : true;
    if (isFullAdmin) return true;
    const performers = ed.getPerformers?.() ?? [];
    if (!isOrder && performers.length > 0) return true;
    return panelItemType === "work"
      ? view.orderPermissions?.allowWorkPriceEdit !== false
      : view.orderPermissions?.forbidGoodsPriceEdit === false;
  };

  const buildPanelBatchBar = ({ view, panelItemType, rows, isOrder, tableHost, checkedSet, onCancel }) => {
    const editor = view.editor;
    if (!editor?.isAdmin) return null;
    if (!view.batchState) view.batchState = {};
    const st = view.batchState[panelItemType] ?? (view.batchState[panelItemType] = {
      action: "",
      performerId: "",
      performerName: "",
      vatRateId: "",
      priceTypeId: "",
      priceTypeName: "",
      feedback: null,
    });
    const performers = editor.getPerformers?.() ?? [];
    const getLiveVatRates = () => {
      const fromEd = editor.getVatRates?.();
      if (Array.isArray(fromEd) && fromEd.length > 0) return fromEd;
      if (Array.isArray(view.data?.vatRates) && view.data.vatRates.length > 0) return view.data.vatRates;
      return Array.isArray(cachedFallbackVatRates) ? cachedFallbackVatRates : [];
    };
    const isFullAdmin = view.orderPermissions ? Boolean(view.orderPermissions.isFullAdmin) : true;
    const canBatchSetPrice = isFullAdmin || (panelItemType === "work"
      ? view.orderPermissions?.allowWorkPriceEdit !== false
      : view.orderPermissions?.forbidGoodsPriceEdit === false);
    const actions = [];
    if (!isOrder && performers.length > 0) {
      actions.push({
        value: "assignPerformer",
        label: panelItemType === "work" ? "Назначить исполнителя" : "Назначить механика",
      });
    }
    if (isFullAdmin) {
      actions.push({ value: "setVatRate", label: "Установить ставку НДС" });
    }
    if (canBatchSetPrice) {
      actions.push({ value: "setPriceByType", label: "Установить цены по виду" });
    }
    if (!actions.length) return null;
    if (!actions.some((a) => a.value === st.action)) {
      st.action = actions[0].value;
    }

    const allKeys = rows.map((r, i) => committedRowKey(panelItemType, r, i));
    let barCtrl = null;
    let isBusy = false;

    const canExecuteForAction = (actionId, checkedCount) => {
      if (isBusy || checkedCount <= 0) return false;
      if (actionId === "assignPerformer") return Boolean(st.performerId);
      if (actionId === "setVatRate") return Boolean(st.vatRateId);
      if (actionId === "setPriceByType") return Boolean(st.priceTypeId);
      return false;
    };

    const syncBarState = () => {
      if (!barCtrl) return;
      const checkedCount = allKeys.filter((k) => checkedSet.has(k)).length;
      barCtrl.setAllChecked(allKeys.length > 0 && checkedCount === allKeys.length);
      barCtrl.setCanExecute(canExecuteForAction(barCtrl.getAction(), checkedCount));
    };

    barCtrl = createBatchModifyBar({
      actions,
      initialAction: st.action,
      allChecked: allKeys.length > 0 && allKeys.every((k) => checkedSet.has(k)),
      onActionChange: (nextAction) => {
        st.action = nextAction;
        st.feedback = null;
        barCtrl?.setFeedback("", "info");
        syncBarState();
      },
      renderParam: (actionId) => {
        if (actionId === "assignPerformer") {
          const frag = document.createDocumentFragment();
          frag.append(dgNode("span", panelItemType === "work" ? "Исполнитель:" : "Механик:", "dg-batch-bar__label"));
          const combo = editor.buildPerformerCombobox(st.performerId, (val, labelName) => {
            st.performerId = val || "";
            st.performerName = labelName || "";
            st.feedback = null;
            barCtrl?.setFeedback("", "info");
            syncBarState();
          }, { panelItemType, fallbackName: st.performerName });
          frag.append(combo);
          return frag;
        }
        if (actionId === "setVatRate") {
          const frag = document.createDocumentFragment();
          frag.append(dgNode("span", "% НДС:", "dg-batch-bar__label"));
          const currentRates = getLiveVatRates();
          const vatSelect = createUiKitSelect({
            ariaLabel: "Ставка НДС",
            placeholder: "Выберите ставку НДС…",
            options: currentRates.length
              ? currentRates.map((r) => ({ value: r.id, label: r.name }))
              : [{ value: "", label: "Загрузка ставок НДС…", disabled: true }],
            value: st.vatRateId,
            onBeforeOpen: async () => {
              const existing = getLiveVatRates();
              if (existing.length > 0) {
                vatSelect.setOptions(existing.map((r) => ({ value: r.id, label: r.name })), st.vatRateId);
                return;
              }
              const loaded = await loadVatRatesOnce(view);
              if (loaded.length > 0) {
                vatSelect.setOptions(loaded.map((r) => ({ value: r.id, label: r.name })), st.vatRateId);
              } else {
                vatSelect.setOptions([{ value: "", label: "Ставки НДС недоступны — обновите расширение 1С", disabled: true }], "");
              }
            },
            onChange: (val) => {
              st.vatRateId = val || "";
              st.feedback = null;
              barCtrl?.setFeedback("", "info");
              syncBarState();
            },
          });
          if (!currentRates.length) {
            void loadVatRatesOnce(view).then((loaded) => {
              if (loaded.length > 0) {
                vatSelect.setOptions(loaded.map((r) => ({ value: r.id, label: r.name })), st.vatRateId);
              }
            });
          }
          vatSelect.el.classList.add("dg-batch-bar__vat-select");
          vatSelect.trigger.dataset.dgBatchVatSelect = panelItemType;
          frag.append(vatSelect.el);
          return frag;
        }
        if (actionId === "setPriceByType") {
          const frag = document.createDocumentFragment();
          frag.append(dgNode("span", "Вид цен:", "dg-batch-bar__label"));
          const combo = createSearchableCombobox({
            ariaLabel: "Вид цен",
            placeholder: "Начните ввод или выберите вид цен…",
            emptyText: "Виды цен не найдены",
            value: st.priceTypeId,
            displayValue: st.priceTypeName,
            className: "dg-batch-bar__combo",
            loadOptions: () => loadPriceTypesOnce(view.card.documentId),
            onSelect: (id, name) => {
              st.priceTypeId = id || "";
              st.priceTypeName = name || "";
              st.feedback = null;
              barCtrl?.setFeedback("", "info");
              syncBarState();
            },
            onClear: () => {
              st.priceTypeId = "";
              st.priceTypeName = "";
              syncBarState();
            },
          });
          combo.input.dataset.dgBatchPriceTypeInput = panelItemType;
          frag.append(combo.el);
          return frag;
        }
        return null;
      },
      onToggleAll: (checked) => {
        checkedSet.clear();
        if (checked) {
          for (const k of allKeys) checkedSet.add(k);
        }
        for (const cb of tableHost.querySelectorAll("input[data-dg-batch-row-key]")) {
          cb.checked = checked;
        }
        syncBarState();
      },
      onExecute: async (actionId) => {
        const keys = allKeys.filter((k) => checkedSet.has(k));
        if (!keys.length || isBusy) return;
        if (actionId === "assignPerformer" && st.performerId) {
          const count = editor.assignPerformerToCommittedKeys(panelItemType, rows, keys, st.performerId, st.performerName);
          st.feedback = count > 0
            ? { text: `Назначено: ${count} стр.`, tone: "info" }
            : { text: "Нет строк для обновления.", tone: "warn" };
          paintBody(view);
          return;
        }
        if (actionId === "setVatRate" && st.vatRateId) {
          const rateObj = getLiveVatRates().find((r) => r.id === st.vatRateId);
          if (!rateObj) return;
          const count = editor.setVatRateToCommittedKeys(panelItemType, rows, keys, rateObj);
          st.feedback = count > 0
            ? { text: `Ставка «${rateObj.name}» установлена: ${count} стр.`, tone: "info" }
            : { text: "Нет строк для обновления.", tone: "warn" };
          paintBody(view);
          return;
        }
        if (actionId === "setPriceByType" && st.priceTypeId) {
          const keySet = new Set(keys);
          const productIds = [];
          rows.forEach((row, idx) => {
            const k = committedRowKey(panelItemType, row, idx);
            if (!keySet.has(k)) return;
            if (row.productId) productIds.push(row.productId);
          });
          if (!productIds.length) {
            st.feedback = { text: "У отмеченных строк нет номенклатуры из 1С.", tone: "warn" };
            barCtrl.setFeedback(st.feedback.text, st.feedback.tone);
            return;
          }
          isBusy = true;
          barCtrl.setBusy(true, "Загрузка цен…");
          barCtrl.setFeedback("Загружаем цены из 1С…", "info");
          try {
            const priceMap = await editor.resolvePricesByType(st.priceTypeId, productIds);
            const res = editor.applyPricesToCommittedKeys(panelItemType, rows, keys, priceMap);
            const skipped = res.zeroPriceCount + res.missingProductCount;
            if (res.updatedCount > 0) {
              st.feedback = {
                text: skipped > 0
                  ? `Цены обновлены: ${res.updatedCount} стр. (без цены для вида: ${skipped})`
                  : `Цены обновлены: ${res.updatedCount} стр.`,
                tone: skipped > 0 ? "warn" : "info",
              };
            } else {
              st.feedback = { text: "Для выбранного вида цен не найдено ненулевых цен.", tone: "warn" };
            }
            isBusy = false;
            paintBody(view);
          } catch (err) {
            isBusy = false;
            barCtrl.setBusy(false);
            const msg = err instanceof Error ? err.message : "Не удалось загрузить цены из 1С.";
            st.feedback = { text: msg, tone: "error" };
            barCtrl.setFeedback(msg, "error");
            syncBarState();
          }
        }
      },
      onCancel: () => {
        st.feedback = null;
        onCancel?.();
      },
    });
    if (st.feedback?.text) {
      barCtrl.setFeedback(st.feedback.text, st.feedback.tone || "info");
    }
    syncBarState();
    return { barCtrl, syncBarState };
  };

  const renderGoodsPanel = (view, panel, data, goodsTotal, useTabs, isOrder, supplySource, cardUrl, showAddWorkButton = false) => {
    const { editor } = view;
    const pcMode = isPcTab();
    const { vat: effectiveVat, vatIncluded: effectiveVatIncluded } = getEffectiveVatState(view);
    const hasAddedAt = data.goods.some((row) => Boolean(row.addedAt));
    const panelKey = isOrder ? "order" : "goods";
    const goodsCols = view.goodsColumns && typeof view.goodsColumns === "object" ? view.goodsColumns : null;
    const showGoodsCol = (key) => goodsCols?.[key] !== false;
    const canBatchGoods = Boolean(pcMode && hasBatchActionsForPanel(view, "goods", isOrder));
    if (!view.batchCheckedGoods) view.batchCheckedGoods = new Set();
    const batchActive = Boolean(canBatchGoods && view.batchEditGoods);
    let batchBarCtrl = null;
    let syncBatchBarState = () => {};
    const batchCheckCol = batchActive ? {
      key: "batchCheck",
      label: "",
      className: "dg-batch-check-col",
      resizable: false,
      value: (row) => {
        const k = committedRowKey("goods", row, row._fullIndex ?? 0);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = view.batchCheckedGoods.has(k);
        cb.dataset.dgBatchRowKey = k;
        cb.setAttribute("aria-label", `Отметить строку ${row.name || ""}`);
        cb.addEventListener("click", (ev) => ev.stopPropagation());
        cb.addEventListener("change", () => {
          if (cb.checked) view.batchCheckedGoods.add(k);
          else view.batchCheckedGoods.delete(k);
          syncBatchBarState();
        });
        return cb;
      },
    } : null;
    const hasReturnDays = data.goods.some((row) => row.returnDays !== null);
    const hasGoodsDiscount = data.goods.some(hasDiscount) || Boolean(editor?.hasGoodsDiscount?.());
    const hasIncomingCol = dialog.classList.contains("repair-order--workspace-tab") || (!isOrder && supplySource && data.goods.some(hasIncoming));
    const allColumns = [
      ...(pcMode ? [{
        key: "line",
        label: "№",
        value: (row) => String(row.lineNumber || ""),
        className: "repair-order-numeric dg-ro-line-col",
      }] : []),
      {
        key: "name",
        label: "Наименование",
        value: (row) => {
          const url = !row.temporary && row.productId && cardUrl?.({ id: row.productId });
          if (pcMode && editor?.canEdit) {
            const wrap = element("div", undefined, "repair-order-line-name-row dg-ro-name-edit-wrap");
            wrap.append(element("span", row.name, "dg-ed-name-text"));
            if (url) {
              const cardBtn = productCardButton(row, url);
              cardBtn.className = "dg-ed-open-card";
              cardBtn.textContent = "";
              cardBtn.title = "Открыть карточку товара";
              cardBtn.setAttribute("aria-label", `Открыть карточку: ${row.name}`);
              cardBtn.append(svgIcon(["M6 3.5h6.5V10", "M12.5 3.5 5 11", "M11 12.5H3.5V5"], "dg-icon"));
              cardBtn.addEventListener("click", (e) => e.stopPropagation());
              wrap.append(cardBtn);
            }
            if (!data.hideArticles && row.article) {
              const actions = productRowActions(row, productPricing?.available() ? (article) => {
                if (dialog.classList.contains("repair-order--workspace-tab")) suspendActiveForTabSwitch();
                else forceClose();
                productPricing.open(article);
              } : undefined);
              wrap.append(actions);
            }
            return wrap;
          }
          const name = url ? productCardButton(row, url) : row.name;
          if (data.hideArticles || !row.article) return name;
          const actions = productRowActions(row, productPricing?.available() ? (article) => {
            if (dialog.classList.contains("repair-order--workspace-tab")) suspendActiveForTabSwitch();
            else forceClose();
            productPricing.open(article);
          } : undefined);
          const wrap = element("div", undefined, "repair-order-line-name-row");
          const textWrap = element("span", undefined, "repair-order-line-name-text");
          textWrap.append(name);
          wrap.append(textWrap, actions);
          return wrap;
        },
      },
      ...(data.hideArticles ? [] : [{
        key: "article",
        label: "Артикул",
        value: (row) => (row.article ? createCopyValueButton(row.article, { label: "артикул", fallbackContainer: dialog }) : ""),
        className: "repair-order-article",
        showOnMobile: (row) => Boolean(row.article),
      }]),
      ...(showGoodsCol("quantity") ? [{
        key: "quantity",
        label: "Кол-во",
        value: (row) => number.format(row.quantity),
        className: "repair-order-numeric repair-order-quantity",
      }] : []),
      ...(showGoodsCol("price") ? [{
        key: "price",
        label: "Цена",
        value: (row) => {
          const text = tableMoney.format(row.price);
          if (row.priceFromSupplierOrder === true) {
            const span = element("span", text, "order-supplier-price");
            span.title = "Цена из заказа поставщика";
            return span;
          }
          return text;
        },
        decorateCell: (cell, row) => {
          if (row.priceFromSupplierOrder === true) {
            cell.classList.add("order-supplier-price-cell");
            cell.title = "Цена из заказа поставщика";
          }
        },
        className: "repair-order-numeric repair-order-price",
      }] : []),
      ...(!isOrder && showGoodsCol("stock") ? [{
        key: "stock",
        label: "Остаток",
        value: (row) => stockQuantity(row, row.stock, popover, cardUrl, { mobileTags: true }),
        decorateCell: (cell, row) => applyStockIndication(cell, row, row.stock, { allowZeroFallback: true }),
        className: "repair-order-numeric repair-order-stock",
        headerContent: stockColumnHeader("Остаток"),
      }] : []),
      ...(showGoodsCol("incoming") && (pcMode || hasIncomingCol) ? [{
        key: "incoming",
        label: "К поступлению",
        headerContent: dialog.classList.contains("repair-order--workspace-tab")
          ? stockColumnHeader("К поступлению")
          : compactHeader("К пост.", "К поступлению"),
        value: (row) => incoming(row, supplySource, cardUrl),
        className: "repair-order-supply",
        showOnMobile: canViewIncoming,
      }] : []),
      ...(!isOrder && showGoodsCol("returnDays") ? [{
        key: "returnDays",
        label: "Возврат, дн.",
        headerContent: compactHeader("Возвр.", "Возврат, дн."),
        conditionallyHidden: !hasReturnDays,
        hiddenReason: "Скрыт: в документе нет товаров с контролем возврата",
        value: (row) => {
          if (row.returnDays === null || row.returnDays === undefined) return missing;
          const days = number.format(row.returnDays);
          return urgentReturn(row) ? element("span", days, "repair-order-return-days") : days;
        },
        className: "repair-order-numeric repair-order-extra",
        showOnMobile: (row) => row.returnDays !== null && row.returnDays !== undefined,
      }] : []),
      ...(showGoodsCol("discount") ? [{
        key: "discount",
        label: "Скидка",
        conditionallyHidden: !hasGoodsDiscount,
        hiddenReason: "Скрыт: в документе нет скидок",
        value: (row) => discount(row, tableMoney),
        className: editor?.isAdmin ? "repair-order-numeric repair-order-discount-col" : "repair-order-numeric repair-order-extra",
        showOnMobile: (row) => Boolean(editor?.isAdmin) || hasDiscount(row),
      }] : []),
      ...(showGoodsCol("noWriteOff") ? [{
        key: "noWriteOff", label: "Не списывать",
        headerContent: compactHeader("Не спис.", "Не списывать", true),
        className: "doc-flag", value: row => row.noWriteOff || row.temporary ? "✓" : "—",
      }] : []),
      ...(showGoodsCol("noAccounting") ? [{
        key: "noAccounting", label: "Не учитывать",
        headerContent: compactHeader("Не учит.", "Не учитывать", true),
        className: "doc-flag", value: row => row.noAccounting ? "✓" : "—",
      }] : []),
      ...(editor?.isAdmin && editor?.canEdit ? [{
        key: "cancelled", label: "Отменён",
        headerContent: compactHeader("Отм.", "Отменён", true),
        className: "doc-flag", value: () => "—",
      }] : []),
      ...(showGoodsCol("total") ? [{
        key: "sum",
        label: "Сумма",
        value: (row) => tableMoney.format(formatRowLineSum(row, effectiveVat, effectiveVatIncluded)),
        className: effectiveVat ? "repair-order-numeric" : "repair-order-line-total",
      }] : []),
      ...(showGoodsCol("tax") ? [{
        key: "vatRate",
        label: "% НДС",
        conditionallyHidden: !effectiveVat,
        hiddenReason: "Скрыт: в документе выбран режим «без НДС»",
        className: "repair-order-numeric dg-ro-vat-rate-cell",
        value: (row) => (effectiveVat ? formatRowVatRate(row, data) : missing),
      }] : []),
      ...(showGoodsCol("tax") ? [{
        key: "tax",
        label: "НДС",
        conditionallyHidden: !effectiveVat,
        hiddenReason: "Скрыт: в документе выбран режим «без НДС»",
        className: "repair-order-numeric repair-order-extra",
        value: (row) => tableMoney.format(effectiveVat ? (row.tax || 0) : 0),
      }] : []),
      ...(showGoodsCol("total") ? [{
        key: "total",
        label: "Всего",
        conditionallyHidden: !effectiveVat,
        hiddenReason: "Скрыт: в документе выбран режим «без НДС»",
        value: (row) => tableMoney.format(row.total || 0),
        className: "repair-order-line-total",
      }] : []),
      ...(!isOrder && showGoodsCol("performer") ? [{
        key: "performer",
        label: "Механик",
        value: (row) => (pcMode ? formatShortFio(row.performer) : (row.performer || "")),
        className: "repair-order-performer-col",
        showOnMobile: (row) => Boolean(row.performer) || Boolean(data.requireGoodsPerformer && editor?.isGoodsRowRequiringPerformer?.(row)),
      }] : []),
      ...(showGoodsCol("seller") ? [{
        key: "seller",
        label: hasAddedAt ? "Продавец / Добавлен" : "Продавец",
        headerContent: compactHeader("Продавец", hasAddedAt ? "Продавец / Добавлен" : "Продавец"),
        value: sellerWithDate,
        className: "repair-order-desktop-only repair-order-seller",
      }] : []),
      ...(!pcMode && editor?.canEdit ? [{
        key: "actions",
        label: "",
        value: () => "",
        className: "order-inline-row__actions-cell",
        showOnMobile: () => false,
      }] : []),
    ];
    const goodsTempSet = getPanelTempVisibleSet(view, "goods");
    const orderedGoodsCols = pcMode
      ? applyRoColPrefs(allColumns, RO_GOODS_COLS_KEY, goodsTempSet)
      : allColumns.filter((c) => !c.conditionallyHidden);
    const openGoodsCols = () => openRoColsDialog(allColumns, RO_GOODS_COLS_KEY, "Товары", [], () => paintBody(view), {
      setTempVisible: (ids) => setPanelTempVisibleSet(view, "goods", ids),
    });
    const columns = batchCheckCol ? [batchCheckCol, ...orderedGoodsCols] : orderedGoodsCols;

    const indexedAllGoods = data.goods.map((row, fullIndex) => ({ row: { ...row, lineNumber: row.lineNumber || (fullIndex + 1), _fullIndex: fullIndex }, fullIndex }));
    const tableHost = element("div", undefined, pcMode ? "repair-order-table-host dg-scroll dg-doc-scroll" : "repair-order-table-host");
    let searchInputRef = null;

    const paintGoodsTable = () => {
      const rawQuery = view.searchQuery.goods || "";
      const needle = rawQuery.trim().toLocaleLowerCase("ru-RU");
      const filteredIndexed = needle
        ? indexedAllGoods.filter(({ row }) => matchesSearch(
          needle,
          row.name,
          !data.hideArticles ? row.article : "",
          showGoodsCol("performer") ? row.performer : "",
          showGoodsCol("seller") ? row.seller : "",
        ))
        : indexedAllGoods;
      const inlineFrag = editor ? editor.buildInlineTableRows("goods", columns, rawQuery) : null;
      const inlineCount = inlineFrag ? inlineFrag.childNodes.length : 0;

      if (!filteredIndexed.length && inlineCount === 0) {
        if (needle) {
          syncTableEmptyState(tableHost, false);
          tableHost.replaceChildren(buildEmptySearchBox(rawQuery.trim(), () => {
            view.searchQuery.goods = "";
            if (searchInputRef) searchInputRef.value = "";
            paintGoodsTable();
            searchInputRef?.focus();
          }));
        } else if (pcMode) {
          const emptyTable = lines(columns, [], isOrder ? "Товары и услуги" : "Товары", null, null, { pcMode });
          emptyTable.classList.add("dg-table", "dg-table--editor");
          tableHost.replaceChildren(emptyTable);
          syncTableEmptyState(tableHost, {
            visible: true,
            text: isOrder ? "В заказе пока нет позиций. Нажмите «Добавить строку»." : "В заказ-наряде пока нет товаров. Нажмите «Добавить товар» или отсканируйте штрихкод.",
          });
        } else {
          syncTableEmptyState(tableHost, false);
          tableHost.replaceChildren(element(
            "p",
            isOrder ? "В заказе пока нет позиций." : "В заказ-наряде пока нет товаров.",
            "repair-order-panel-empty",
          ));
        }
        return;
      }
      syncTableEmptyState(tableHost, false);

      const nameCol = columns.find((c) => c.key === "name") || columns[0];
      if (!pcMode && editor?.isAdmin && filteredIndexed.length > 0) {
        const stats = editor.getCommittedSelectionStats("goods", filteredIndexed);
        nameCol.headerContent = buildSelectAllHeader("Наименование", "goods", stats, (checked) => {
          editor.toggleSelectAllCommitted("goods", filteredIndexed, checked);
        });
      } else {
        delete nameCol.headerContent;
      }

      const table = editor?.canEdit
        ? lines(
          columns,
          filteredIndexed,
          isOrder ? "Товары и услуги" : "Товары",
          inlineFrag,
          ({ row, fullIndex }, cols) => editor.buildCommittedTableRow("goods", row, fullIndex, cols, (col, r) => col.value(r)),
          { pcMode },
        )
        : lines(columns, filteredIndexed.map(({ row }) => row), isOrder ? "Товары и услуги" : "Товары", inlineFrag, null, { pcMode });
      if (pcMode) {
        table.classList.add("dg-table", "dg-table--editor");
        attachPcTableRowMenu(table, "goods", filteredIndexed, data.goods, cardUrl, {
          onSelectionChanged: syncPcGoodsSelectionUi,
        });
      }
      const goodsTbody = table.tBodies[0];
      if (goodsTbody && view.batteryBanner) {
        goodsTbody.addEventListener("click", (event) => {
          const clickedTr = event.target.closest("tr[data-order-product-id], tr.order-committed-row, tr.order-inline-row");
          if (!clickedTr) return;
          const pid = clickedTr.dataset.orderProductId || "";
          view.selectedBatteryProductId = pid;
          view.batteryBanner?.setSelectedProduct(pid);
        });
      }
      tableHost.replaceChildren(table);
    };

    if (pcMode && editor?.canEdit) {
      attachPcTableEmptyContextMenu(tableHost, {
        ctxCtrl: pcRowCtx,
        getItems: () => (editor?.canEdit ? [{
          label: isOrder ? "Добавить строку" : "Добавить товар",
          icon: ICONS.plus,
          run: () => editor.addNewRow("goods"),
        }] : []),
      });
    }

    const selectedGoodsCount = editor?.getSelectedCommittedKeys?.("goods")?.length || 0;
    const { toolbar, searchInput } = pcMode
      ? buildPcPanelToolbar({
        panelKey,
        itemType: "goods",
        searchPlaceholder: isOrder ? "Поиск по товарам и услугам…" : "Поиск по товарам…",
        addLabel: isOrder ? "Добавить строку" : "Добавить товар",
        queryValue: view.searchQuery.goods,
        canEdit: Boolean(editor?.canEdit),
        isAdmin: Boolean(editor?.isAdmin),
        pasteInfo: editor?.getClipboardInfo("goods"),
        selectedCount: selectedGoodsCount,
        batchEditActive: batchActive,
        onBatchToggle: canBatchGoods ? () => {
          if (view.batchEditGoods) {
            view.batchEditGoods = false;
            view.batchCheckedGoods.clear();
          } else {
            view.batchEditGoods = true;
            view.batchCheckedGoods.clear();
            const preSel = editor?.getSelectedCommittedKeys?.("goods") || [];
            if (preSel.length > 0) {
              for (const k of preSel) view.batchCheckedGoods.add(k);
            } else {
              data.goods.forEach((r, i) => view.batchCheckedGoods.add(committedRowKey("goods", r, i)));
            }
          }
          renderGoodsPanel(view, panel, data, goodsTotal, useTabs, isOrder, supplySource, cardUrl, showAddWorkButton);
        } : null,
        onSearchInput(val) { view.searchQuery.goods = val; paintGoodsTable(); },
        onAddClick() { editor?.addNewRow("goods"); },
        onCopyClick() { editor?.copySelectedCommitted("goods", data.goods); },
        onPasteClick() { editor?.startPaste("goods"); },
        onDeleteClick() { editor?.deleteSelectedCommitted("goods", data.goods); },
        onColsClick() {
          openGoodsCols();
        },
      })
      : buildPanelToolbar({
        panelKey,
        searchPlaceholder: isOrder ? "Поиск по товарам и услугам в заказе…" : "Поиск по товарам в заказ-наряде…",
        addLabel: isOrder ? "+ Добавить строку" : "+ Добавить товар",
        secondaryAddLabel: !isOrder && showAddWorkButton ? "+ Добавить работу" : "",
        queryValue: view.searchQuery.goods,
        canEdit: Boolean(editor?.canEdit),
        canScan: Boolean(editor?.isAdmin),
        pasteInfo: editor?.getClipboardInfo("goods"),
        onSearchInput(val) {
          view.searchQuery.goods = val;
          paintGoodsTable();
        },
        onAddClick() {
          editor?.addNewRow("goods");
        },
        onSecondaryAddClick() {
          view.activeTab = 1;
          editor?.addNewRow("work");
        },
        onPasteClick() {
          editor?.startPaste("goods");
        },
        onScanClick() {
          editor?.toggleManualScan();
        },
      });
    searchInputRef = searchInput;

    const undistributedList = !isOrder && editor ? editor.getUndistributedGoods() : [];
    const undistributedNotice = undistributedList.length > 0 ? (() => {
      const bar = element("div", undefined, "repair-order-undistributed-notice");
      bar.append(element("span", `Нераспределённых товаров по механикам: ${undistributedList.length} — выберите механика перед проведением.`, "repair-order-undistributed-notice__text"));
      const goBtn = element("button", "Распределить →", pcMode ? "dg-btn dg-btn--outline repair-order-undistributed-notice__btn" : "order-edit-btn order-edit-btn--secondary repair-order-undistributed-notice__btn");
      goBtn.type = "button";
      goBtn.dataset.orderGoUndistributed = "true";
      goBtn.addEventListener("click", () => {
        showTab(2);
        if (pcMode) paintTabsAndSaveBar(view);
      });
      bar.append(goBtn);
      return bar;
    })() : null;
    const barcodeBanner = editor?.buildBarcodeBanner({ onOpenCamera: openCameraScan });
    const discountBar = isDesktopRepair() ? null : editor?.buildDiscountBar("goods");
    const pastePromptBar = editor?.buildPastePromptBar("goods");
    const committedBulkHost = element("div", undefined, "dg-ro-bulk-host");
    const syncPcGoodsSelectionUi = (selCount = editor?.getSelectedCommittedKeys?.("goods")?.length || 0) => {
      if (pcMode) {
        const copyBtn = toolbar.querySelector('[data-dg-clip="copy"], [aria-label*="Копировать"]');
        if (copyBtn) copyBtn.disabled = selCount === 0;
        const delBtn = toolbar.querySelector('[data-order-pc-delete="goods"], [aria-label*="Удалить"]');
        if (delBtn) delBtn.disabled = selCount === 0;
      }
      const nextBar = editor?.buildCommittedBulkBar("goods", data.goods, { pcCompact: pcMode });
      if (nextBar) {
        committedBulkHost.replaceChildren(nextBar);
        committedBulkHost.hidden = false;
      } else {
        committedBulkHost.replaceChildren();
        committedBulkHost.hidden = true;
      }
    };
    syncPcGoodsSelectionUi(selectedGoodsCount);
    if (batchActive) {
      const built = buildPanelBatchBar({
        view,
        panelItemType: "goods",
        rows: data.goods,
        isOrder,
        tableHost,
        checkedSet: view.batchCheckedGoods,
        onCancel: () => {
          view.batchEditGoods = false;
          view.batchCheckedGoods.clear();
          renderGoodsPanel(view, panel, data, goodsTotal, useTabs, isOrder, supplySource, cardUrl, showAddWorkButton);
        },
      });
      if (built) {
        batchBarCtrl = built.barCtrl;
        syncBatchBarState = built.syncBarState;
      }
    }
    const bulkBar = editor?.buildDraftsBulkBar("goods");
    paintGoodsTable();
    panel.replaceChildren(
      ...(useTabs || pcMode ? [] : [buildSectionHead(isOrder ? "Товары и услуги" : (view.ownGoodsScope ? "Ваши товары" : "Товары"), data.goods.length, goodsTotal)]),
      ...(undistributedNotice ? [undistributedNotice] : []),
      toolbar,
      ...(batchBarCtrl ? [batchBarCtrl.el] : []),
      ...(barcodeBanner ? [barcodeBanner] : []),
      ...(discountBar ? [discountBar] : []),
      ...(pastePromptBar ? [pastePromptBar] : []),
      committedBulkHost,
      ...(bulkBar ? [bulkBar] : []),
      tableHost,
    );
  };

  const renderWorkPanel = (view, panel, workRows, workTotal, useTabs, editor, showAddGoodsButton = false) => {
    const pcMode = isPcTab();
    const { vat: effectiveVat, vatIncluded: effectiveVatIncluded } = getEffectiveVatState(view);
    const hasAddedAt = workRows.some((row) => Boolean(row.addedAt));
    const hasHours = workRows.some((row) => row.hours !== 1);
    const hasMultiplier = workRows.some((row) => row.multiplier !== 1);
    const hasEditable = Boolean(editor?.hasEditableRows("work"));
    const canBatchWork = Boolean(pcMode && hasBatchActionsForPanel(view, "work", false));
    if (!view.batchCheckedWork) view.batchCheckedWork = new Set();
    const batchActive = Boolean(canBatchWork && view.batchEditWork);
    let batchBarCtrl = null;
    let syncBatchBarState = () => {};
    const batchCheckCol = batchActive ? {
      key: "batchCheck",
      label: "",
      className: "dg-batch-check-col",
      resizable: false,
      value: (row) => {
        const k = committedRowKey("work", row, row._fullIndex ?? 0);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = view.batchCheckedWork.has(k);
        cb.dataset.dgBatchRowKey = k;
        cb.setAttribute("aria-label", `Отметить работу ${row.name || ""}`);
        cb.addEventListener("click", (ev) => ev.stopPropagation());
        cb.addEventListener("change", () => {
          if (cb.checked) view.batchCheckedWork.add(k);
          else view.batchCheckedWork.delete(k);
          syncBatchBarState();
        });
        return cb;
      },
    } : null;
    const allColumns = [
      ...(pcMode ? [{
        key: "line",
        label: "№",
        value: (row) => String(row.lineNumber || ""),
        className: "repair-order-numeric dg-ro-line-col",
      }] : []),
      { key: "name", label: "Наименование", value: (row) => row.name },
      { key: "performer", label: "Исполнитель", value: (row) => (pcMode ? formatShortFio(row.performer) : row.performer), className: "repair-order-performer-col" },
      { key: "price", label: "Цена", value: (row) => tableMoney.format(row.price), className: "repair-order-numeric repair-order-price" },
      {
        key: "hours",
        label: "Норма времени",
        conditionallyHidden: !hasHours,
        hiddenReason: "Скрыт: норма времени равна 1 у всех строк",
        value: (row) => number.format(row.hours),
        className: "repair-order-numeric",
      },
      {
        key: "multiplier",
        label: "Кратность",
        conditionallyHidden: !(hasMultiplier || hasEditable),
        hiddenReason: "Скрыт: кратность равна 1 у всех строк",
        value: (row) => number.format(row.multiplier),
        className: "repair-order-numeric repair-order-quantity",
      },
      {
        key: "sum",
        label: "Сумма",
        value: (row) => tableMoney.format(formatRowLineSum(row, effectiveVat, effectiveVatIncluded)),
        className: effectiveVat ? "repair-order-numeric" : "repair-order-line-total",
      },
      ...(editor?.isAdmin && editor?.canEdit ? [{
        key: "cancelled", label: "Отменён",
        headerContent: compactHeader("Отм.", "Отменён", true),
        className: "doc-flag", value: () => "—",
      }] : []),
      {
        key: "vatRate",
        label: "% НДС",
        conditionallyHidden: !effectiveVat,
        hiddenReason: "Скрыт: в документе выбран режим «без НДС»",
        value: (row) => (effectiveVat ? formatRowVatRate(row, view.data) : missing),
        className: "repair-order-numeric dg-ro-vat-rate-cell",
      },
      {
        key: "tax",
        label: "НДС",
        conditionallyHidden: !effectiveVat,
        hiddenReason: "Скрыт: в документе выбран режим «без НДС»",
        value: (row) => tableMoney.format(effectiveVat ? (row.tax || 0) : 0),
        className: "repair-order-numeric",
      },
      {
        key: "total",
        label: "Всего",
        conditionallyHidden: !effectiveVat,
        hiddenReason: "Скрыт: в документе выбран режим «без НДС»",
        value: (row) => tableMoney.format(row.total || 0),
        className: "repair-order-line-total",
      },
      {
        key: "seller",
        label: hasAddedAt ? "Продавец / Добавлен" : "Продавец",
        value: sellerWithDate,
        className: "repair-order-desktop-only repair-order-seller",
      },
      ...(!pcMode && editor?.canEdit ? [{
        key: "actions",
        label: "",
        value: () => "",
        className: "order-inline-row__actions-cell",
        showOnMobile: () => false,
      }] : []),
    ];
    const workTempSet = getPanelTempVisibleSet(view, "work");
    const orderedWorkCols = pcMode
      ? applyRoColPrefs(allColumns, RO_WORK_COLS_KEY, workTempSet)
      : allColumns.filter((c) => !c.conditionallyHidden);
    const openWorksCols = () => openRoColsDialog(allColumns, RO_WORK_COLS_KEY, "Работы", [], () => paintBody(view), {
      setTempVisible: (ids) => setPanelTempVisibleSet(view, "work", ids),
    });
    const columns = batchCheckCol ? [batchCheckCol, ...orderedWorkCols] : orderedWorkCols;

    const indexedAllWork = workRows.map((row, fullIndex) => ({ row: { ...row, lineNumber: row.lineNumber || (fullIndex + 1), _fullIndex: fullIndex }, fullIndex }));
    const performers = summarizePerformers(workRows);
    let selectedPerformer = null;
    const tableHost = element("div", undefined, pcMode ? "repair-order-table-host dg-scroll dg-doc-scroll" : "repair-order-table-host");
    const performersBar = element("div", undefined, "repair-order-performers");
    let searchInputRef = null;

    const paintWorkTable = () => {
      const rawQuery = view.searchQuery.work || "";
      const needle = rawQuery.trim().toLocaleLowerCase("ru-RU");
      const byPerformer = selectedPerformer === null
        ? indexedAllWork
        : indexedAllWork.filter(({ row }) => (row.performer?.trim() || "") === selectedPerformer);
      const shownIndexed = needle
        ? byPerformer.filter(({ row }) => matchesSearch(needle, row.name, row.performer, row.seller))
        : byPerformer;
      const inlineFrag = editor ? editor.buildInlineTableRows("work", columns, rawQuery) : null;
      const inlineCount = inlineFrag ? inlineFrag.childNodes.length : 0;

      if (!shownIndexed.length && inlineCount === 0) {
        if (needle) {
          syncTableEmptyState(tableHost, false);
          tableHost.replaceChildren(buildEmptySearchBox(rawQuery.trim(), () => {
            view.searchQuery.work = "";
            if (searchInputRef) searchInputRef.value = "";
            paintWorkTable();
            searchInputRef?.focus();
          }));
        } else if (pcMode) {
          const emptyTable = lines(columns, [], "Работы", null, null, { pcMode });
          emptyTable.classList.add("dg-table", "dg-table--editor");
          tableHost.replaceChildren(emptyTable);
          syncTableEmptyState(tableHost, {
            visible: true,
            text: "В заказ-наряде пока нет работ. Нажмите «Добавить работу».",
          });
        } else {
          syncTableEmptyState(tableHost, false);
          tableHost.replaceChildren(element("p", "В документе пока нет работ.", "repair-order-panel-empty"));
        }
        return;
      }
      syncTableEmptyState(tableHost, false);

      const nameCol = columns.find((c) => c.key === "name") || columns[0];
      if (!pcMode && editor?.isAdmin && shownIndexed.length > 0) {
        const stats = editor.getCommittedSelectionStats("work", shownIndexed);
        nameCol.headerContent = buildSelectAllHeader("Наименование", "work", stats, (checked) => {
          editor.toggleSelectAllCommitted("work", shownIndexed, checked);
        });
      } else {
        delete nameCol.headerContent;
      }

      const table = editor?.canEdit
        ? lines(
          columns,
          shownIndexed,
          "Работы",
          inlineFrag,
          ({ row, fullIndex }, cols) => editor.buildCommittedTableRow("work", row, fullIndex, cols, (col, r) => col.value(r)),
          { pcMode },
        )
        : lines(columns, shownIndexed.map(({ row }) => row), "Работы", inlineFrag, null, { pcMode });
      if (pcMode) {
        table.classList.add("dg-table", "dg-table--editor");
        attachPcTableRowMenu(table, "work", shownIndexed, workRows, null, {
          onSelectionChanged(selCount) {
            const copyBtn = toolbar.querySelector('[data-dg-clip="copy"], [aria-label*="Копировать"]');
            if (copyBtn) copyBtn.disabled = selCount === 0;
            const delBtn = toolbar.querySelector('[data-order-pc-delete="work"], [aria-label*="Удалить"]');
            if (delBtn) delBtn.disabled = selCount === 0;
          },
        });
      }
      tableHost.replaceChildren(table);
    };

    if (pcMode && editor?.canEdit) {
      attachPcTableEmptyContextMenu(tableHost, {
        ctxCtrl: pcRowCtx,
        getItems: () => (editor?.canEdit ? [{
          label: "Добавить работу",
          icon: ICONS.plus,
          run: () => editor.addNewRow("work"),
        }] : []),
      });
    }

    const paintPerformers = () => {
      performersBar.replaceChildren();
      if (!performers.length) {
        performersBar.hidden = true;
        return;
      }
      performersBar.hidden = false;
      performersBar.append(element("span", "По исполнителям", "repair-order-performers__label"));
      const chips = element("div", undefined, "repair-order-performers__chips");
      if (performers.length === 1) {
        const only = performers[0];
        const chip = element("span", undefined, "repair-order-performer-summary");
        chip.append(
          element("span", only.label, "repair-order-performer-chip__name"),
          element("span", money.format(only.total), "repair-order-performer-chip__sum"),
        );
        chips.append(chip);
      } else {
        chips.setAttribute("role", "group");
        chips.setAttribute("aria-label", "Фильтр работ по исполнителям");
        const allBtn = element("button", undefined, "repair-order-performer-chip");
        allBtn.type = "button";
        allBtn.dataset.performerFilter = "__all__";
        allBtn.setAttribute("aria-pressed", String(selectedPerformer === null));
        allBtn.append(
          element("span", `Все (${workRows.length})`, "repair-order-performer-chip__name"),
          element("span", money.format(workTotal), "repair-order-performer-chip__sum"),
        );
        allBtn.addEventListener("click", () => {
          if (selectedPerformer === null) return;
          selectedPerformer = null;
          paintPerformers();
          paintWorkTable();
        });
        chips.append(allBtn);

        for (const item of performers) {
          const active = selectedPerformer === item.key;
          const button = element("button", undefined, "repair-order-performer-chip");
          button.type = "button";
          button.dataset.performerFilter = item.label;
          button.setAttribute("aria-pressed", String(active));
          button.append(
            element("span", item.label, "repair-order-performer-chip__name"),
            element("span", money.format(item.total), "repair-order-performer-chip__sum"),
            element("span", `${item.count}`, "repair-order-performer-chip__count"),
          );
          button.addEventListener("click", () => {
            selectedPerformer = active ? null : item.key;
            paintPerformers();
            paintWorkTable();
          });
          chips.append(button);
        }
      }
      performersBar.append(chips);
    };

    const selectedWorkCount = editor?.getSelectedCommittedKeys?.("work")?.length || 0;
    const { toolbar, searchInput } = pcMode
      ? buildPcPanelToolbar({
        panelKey: "work",
        itemType: "work",
        searchPlaceholder: "Поиск по работам…",
        addLabel: "Добавить работу",
        queryValue: view.searchQuery.work,
        canEdit: Boolean(editor?.canEdit),
        isAdmin: Boolean(editor?.isAdmin),
        pasteInfo: editor?.getClipboardInfo("work"),
        selectedCount: selectedWorkCount,
        batchEditActive: batchActive,
        onBatchToggle: canBatchWork ? () => {
          if (view.batchEditWork) {
            view.batchEditWork = false;
            view.batchCheckedWork.clear();
          } else {
            view.batchEditWork = true;
            view.batchCheckedWork.clear();
            const preSel = editor?.getSelectedCommittedKeys?.("work") || [];
            if (preSel.length > 0) {
              for (const k of preSel) view.batchCheckedWork.add(k);
            } else {
              workRows.forEach((r, i) => view.batchCheckedWork.add(committedRowKey("work", r, i)));
            }
          }
          renderWorkPanel(view, panel, workRows, workTotal, useTabs, editor, showAddGoodsButton);
        } : null,
        onSearchInput(val) { view.searchQuery.work = val; paintWorkTable(); },
        onAddClick() { editor?.addNewRow("work"); },
        onCopyClick() { editor?.copySelectedCommitted("work", workRows); },
        onPasteClick() { editor?.startPaste("work"); },
        onDeleteClick() { editor?.deleteSelectedCommitted("work", workRows); },
        onColsClick() {
          openWorksCols();
        },
      })
      : buildPanelToolbar({
        panelKey: "work",
        searchPlaceholder: "Поиск по работам в заказ-наряде…",
        addLabel: "+ Добавить работу",
        secondaryAddLabel: showAddGoodsButton ? "+ Добавить товар" : "",
        queryValue: view.searchQuery.work,
        canEdit: Boolean(editor?.canEdit),
        canScan: Boolean(showAddGoodsButton && editor?.isAdmin),
        pasteInfo: editor?.getClipboardInfo("work"),
        onSearchInput(val) {
          view.searchQuery.work = val;
          paintWorkTable();
        },
        onAddClick() {
          editor?.addNewRow("work");
        },
        onSecondaryAddClick() {
          view.activeTab = 0;
          editor?.addNewRow("goods");
        },
        onScanClick() {
          view.activeTab = 0;
          editor?.toggleManualScan();
        },
        onPasteClick() {
          editor?.startPaste("work");
        },
      });
    searchInputRef = searchInput;

    if (batchActive) {
      const built = buildPanelBatchBar({
        view,
        panelItemType: "work",
        rows: workRows,
        isOrder: false,
        tableHost,
        checkedSet: view.batchCheckedWork,
        onCancel: () => {
          view.batchEditWork = false;
          view.batchCheckedWork.clear();
          renderWorkPanel(view, panel, workRows, workTotal, useTabs, editor, showAddGoodsButton);
        },
      });
      if (built) {
        batchBarCtrl = built.barCtrl;
        syncBatchBarState = built.syncBarState;
      }
    }
    const pastePromptBar = editor?.buildPastePromptBar("work");
    const committedBulkBar = pcMode ? null : editor?.buildCommittedBulkBar("work", workRows);
    const bulkBar = editor?.buildDraftsBulkBar("work");
    paintPerformers();
    paintWorkTable();
    panel.replaceChildren(
      ...(useTabs || pcMode ? [] : [buildSectionHead("Работы", workRows.length, workTotal)]),
      toolbar,
      ...(batchBarCtrl ? [batchBarCtrl.el] : []),
      performersBar,
      ...(pastePromptBar ? [pastePromptBar] : []),
      ...(committedBulkBar ? [committedBulkBar] : []),
      ...(bulkBar ? [bulkBar] : []),
      tableHost,
    );
  };

  const roundCashTotal = (amount) => {
    const val = Number(amount) || 0;
    if (val <= 0) return 0;
    const step = val <= 200 ? 10 : 50;
    return Math.max(10, step * Math.floor(val / step + 0.5));
  };

  const computeDisplayFinancials = (view) => {
    const { card, data, editor, documentType } = view;
    const hasHeaderCashChange = Boolean(view.headerDraft?.patch && "cashPayment" in view.headerDraft.patch);
    const effCashPayment = hasHeaderCashChange ? Boolean(view.headerDraft.patch.cashPayment) : Boolean(data.cashPayment);
    const hasItemsOrVatChanges = Boolean(editor?.isAdmin && (editor.hasItemChanges() || editor.isHeaderVatChanged?.()));
    if (editor?.isAdmin && (hasItemsOrVatChanges || hasHeaderCashChange)) {
      const live = editor.computeLiveTotals();
      const origTotal = Number(data.total) || 0;
      const isLegal = documentType === "order" || Boolean(card.counterpartyName) || card.isLegalEntity === true;
      const shouldRoundCash = !isLegal && live.goodsTotal > 0;
      let nextTotal;
      let nextCashTotal;
      let nextCardTotal;
      let displayGoodsTotal = live.goodsTotal;
      if (!hasItemsOrVatChanges && hasHeaderCashChange) {
        const serverModeTotal = effCashPayment ? data.cashTotal : data.cardTotal;
        if (data.goods.length > 0 && serverModeTotal != null) {
          nextTotal = serverModeTotal;
          displayGoodsTotal = Math.max(0, Math.round((nextTotal - live.workTotal) * 100) / 100);
        } else {
          nextTotal = effCashPayment && shouldRoundCash ? roundCashTotal(live.grandTotal) : live.grandTotal;
        }
        nextCashTotal = effCashPayment ? nextTotal : (data.cashTotal ?? null);
        nextCardTotal = !effCashPayment ? nextTotal : (data.cardTotal ?? null);
      } else {
        const delta = live.grandTotal - origTotal;
        const shiftMoney = (val) => (val == null ? val : Math.max(0, Math.round((val + delta) * 100) / 100));
        const rawCashTotal = shiftMoney(data.cashTotal);
        nextCashTotal = rawCashTotal == null
          ? rawCashTotal
          : (shouldRoundCash ? roundCashTotal(rawCashTotal) : rawCashTotal);
        const rawCardTotal = shiftMoney(data.cardTotal);
        nextCardTotal = rawCardTotal != null && nextCashTotal != null && !isLegal
          ? Math.max(rawCardTotal, nextCashTotal)
          : rawCardTotal;
        nextTotal = effCashPayment && shouldRoundCash
          ? roundCashTotal(live.grandTotal)
          : live.grandTotal;
        if (effCashPayment) nextCashTotal = nextTotal;
        else nextCardTotal = nextTotal;
      }
      const paid = data.paidAmount ?? (card.amountDue > 0 ? origTotal - card.amountDue : undefined);
      const liveCard = {
        ...card,
        amountDue: paid !== undefined
          ? Math.max(0, Math.round(nextTotal * 100) - Math.round(paid * 100)) / 100
          : card.amountDue,
      };
      const liveData = {
        ...data,
        cashPayment: effCashPayment,
        total: nextTotal,
        cashTotal: nextCashTotal,
        cardTotal: nextCardTotal,
        discountAmount: live.discountAmount,
        discountPercent: live.discountPercent,
      };
      return {
        card: liveCard,
        data: liveData,
        discountSummary: live.discountSummary,
        goodsTotal: displayGoodsTotal,
        workTotal: live.workTotal,
      };
    }
    return {
      card,
      data,
      goodsTotal: sumTotals(data.goods),
      workTotal: sumTotals(data.work),
    };
  };

  const collectQuickPerformers = (view) => {
    const editor = view?.editor;
    const allPerformers = editor?.getPerformers?.() ?? [];
    if (!allPerformers.length) return [];
    const byId = new Map(allPerformers.map((p) => [p.id, p]));
    const byName = new Map(allPerformers.map((p) => [p.name.trim().toLocaleLowerCase("ru-RU"), p]));
    const result = [];
    const seen = new Set();
    const pushByRef = (id, name, isResponsible = false) => {
      const found = (id && byId.get(id)) || (name && byName.get(String(name).trim().toLocaleLowerCase("ru-RU")));
      if (!found || seen.has(found.id)) return;
      seen.add(found.id);
      result.push({ id: found.id, name: found.name, isResponsible });
    };
    const respId = view.headerDraft?.patch?.responsibleId || "";
    const respName = view.headerDraft?.names?.responsibleId || view.card?.responsibleFio || "";
    pushByRef(respId, respName, true);
    for (const row of view.data?.work ?? []) pushByRef(row.performerId, row.performer, false);
    for (const row of view.data?.goods ?? []) pushByRef(row.performerId, row.performer, false);
    return result;
  };

  const renderUndistributedPanel = (view, panel, undistributed) => {
    const { editor } = view;
    const pcMode = isPcTab();
    if (!editor || !undistributed.length) {
      view.undistributedSelected?.clear?.();
      panel.replaceChildren();
      return;
    }
    const quickPerformers = collectQuickPerformers(view);
    const bulkState = view.undistributedBulk ?? (view.undistributedBulk = { performerId: "", performerName: "" });
    const selectedSet = view.undistributedSelected ?? (view.undistributedSelected = new Set());
    const validKeys = new Set(undistributed.map((item) => item.key));
    for (const key of [...selectedSet]) {
      if (!validKeys.has(key)) selectedSet.delete(key);
    }

    const wrap = element("div", undefined, "repair-order-undistributed");
    const intro = element("div", undefined, "repair-order-undistributed__intro");
    intro.append(
      element("strong", `Нераспределённых товаров: ${undistributed.length}`, "repair-order-undistributed__title"),
      element(
        "span",
        pcMode
          ? "Клик (Ctrl/Shift+клик) выделяет строки для группового назначения, двойной клик по «Механик» — выбор для одной строки. Без распределения заказ-наряд нельзя провести."
          : "Отметьте нужные позиции для группового назначения, выберите механика в строке или назначьте всем сразу — без этого заказ-наряд нельзя провести.",
        "repair-order-undistributed__hint",
      ),
    );
    wrap.append(intro);

    let chipsLabel = null;
    let clearSelBtn = null;
    let assignSelectedBtn = null;
    let assignAllBtn = null;
    let selectAllCb = null;
    let anchorKey = null;
    let activeUndistCellEditor = null;
    const rowNodes = new Map();

    const closeActiveUndistCellEditor = () => {
      if (activeUndistCellEditor) {
        const fn = activeUndistCellEditor.finish;
        activeUndistCellEditor = null;
        fn?.();
        return true;
      }
      return false;
    };
    view.closeUndistCellEditor = closeActiveUndistCellEditor;

    const syncSelectionUi = () => {
      const selCount = selectedSet.size;
      const allSelected = selCount > 0 && selCount === undistributed.length;
      if (selectAllCb) {
        selectAllCb.checked = allSelected;
        selectAllCb.indeterminate = selCount > 0 && selCount < undistributed.length;
      }
      if (chipsLabel) {
        chipsLabel.textContent = selCount > 0 ? `Назначить выбранным (${selCount}):` : "Назначить всем:";
        chipsLabel.classList.toggle("is-selected-mode", selCount > 0);
      }
      if (clearSelBtn) {
        clearSelBtn.hidden = selCount === 0;
      }
      if (assignSelectedBtn) {
        assignSelectedBtn.hidden = selCount === 0;
        assignSelectedBtn.textContent = `Назначить выбранным (${selCount})`;
        assignSelectedBtn.disabled = !bulkState.performerId || selCount === 0;
      }
      if (assignAllBtn) {
        assignAllBtn.disabled = !bulkState.performerId;
      }
      for (const [key, { cb, tr }] of rowNodes) {
        const checked = selectedSet.has(key);
        if (cb) cb.checked = checked;
        tr.classList.toggle("is-selected", checked);
      }
    };

    if (editor.isAdmin) {
      const bar = element("div", undefined, "repair-order-undistributed__bar");
      if (quickPerformers.length > 0) {
        const chipsWrap = element("div", undefined, "repair-order-undistributed__chips");
        chipsLabel = element("span", "Назначить всем:", "repair-order-undistributed__chips-label");
        chipsWrap.append(chipsLabel);
        for (const p of quickPerformers) {
          const chip = element("button", p.isResponsible ? `${p.name} (отв.)` : p.name, pcMode ? "dg-btn dg-btn--outline repair-order-undistributed__chip" : "repair-order-performer-chip repair-order-undistributed__chip");
          chip.type = "button";
          chip.dataset.orderAssignAllPerformer = p.id;
          chip.addEventListener("click", () => {
            const targetKeys = selectedSet.size > 0 ? [...selectedSet] : null;
            selectedSet.clear();
            editor.assignPerformerToAllUndistributed(p.id, p.name, targetKeys);
          });
          chipsWrap.append(chip);
        }
        clearSelBtn = element("button", "Снять выбор", pcMode ? "dg-btn dg-btn--ghost repair-order-undistributed__clear-sel" : "order-edit-btn order-edit-btn--ghost order-edit-btn--sm repair-order-undistributed__clear-sel");
        clearSelBtn.type = "button";
        clearSelBtn.hidden = true;
        clearSelBtn.addEventListener("click", () => {
          selectedSet.clear();
          syncSelectionUi();
        });
        chipsWrap.append(clearSelBtn);
        bar.append(chipsWrap);
      }

      const controls = element("div", undefined, "repair-order-undistributed__controls");
      const combo = editor.buildPerformerCombobox(bulkState.performerId, (val, labelName) => {
        bulkState.performerId = val || "";
        bulkState.performerName = labelName || "";
        syncSelectionUi();
      }, { panelItemType: "goods", fallbackName: bulkState.performerName });
      combo.classList.add("repair-order-undistributed__combo");

      assignSelectedBtn = element("button", "Назначить выбранным (0)", pcMode ? "dg-btn dg-btn--outline repair-order-undistributed__assign-selected" : "order-edit-btn order-edit-btn--secondary repair-order-undistributed__assign-selected");
      assignSelectedBtn.type = "button";
      assignSelectedBtn.dataset.orderAssignSelectedBtn = "true";
      assignSelectedBtn.hidden = true;
      assignSelectedBtn.addEventListener("click", () => {
        if (!bulkState.performerId || selectedSet.size === 0) return;
        const targetKeys = [...selectedSet];
        selectedSet.clear();
        editor.assignPerformerToAllUndistributed(bulkState.performerId, bulkState.performerName, targetKeys);
      });

      assignAllBtn = element("button", "Назначить всем", pcMode ? "dg-btn dg-btn--outline" : "order-edit-btn order-edit-btn--secondary");
      assignAllBtn.type = "button";
      assignAllBtn.dataset.orderAssignAllBtn = "true";
      assignAllBtn.disabled = !bulkState.performerId;
      assignAllBtn.addEventListener("click", () => {
        if (!bulkState.performerId) return;
        selectedSet.clear();
        editor.assignPerformerToAllUndistributed(bulkState.performerId, bulkState.performerName);
      });

      const assignPostBtn = element("button", "Назначить и провести", pcMode ? "dg-btn dg-btn--primary" : "order-edit-btn order-edit-btn--primary");
      assignPostBtn.type = "button";
      assignPostBtn.dataset.orderAssignAndPost = "true";
      assignPostBtn.addEventListener("click", async () => {
        if (bulkState.performerId) {
          selectedSet.clear();
          editor.assignPerformerToAllUndistributed(bulkState.performerId, bulkState.performerName);
        }
        await editor.save({ post: true, forcePost: true });
      });

      controls.append(combo, assignSelectedBtn, assignAllBtn, assignPostBtn);
      bar.append(controls);
      wrap.append(bar);
    }

    const tableHost = element("div", undefined, pcMode ? "repair-order-table-host dg-scroll dg-doc-scroll" : "repair-order-table-host mt-table-host");
    const table = element("table", undefined, pcMode ? "dg-table dg-table--editor repair-order-undistributed__table" : "repair-order-table repair-order-undistributed__table");
    const thead = element("thead");
    const headRow = element("tr");
    if (editor.isAdmin && !pcMode) {
      const thCheck = element("th", undefined, "repair-order-undistributed__check-col");
      thCheck.scope = "col";
      selectAllCb = element("input", undefined, "order-committed-check");
      selectAllCb.type = "checkbox";
      selectAllCb.dataset.orderUndistributedCheckAll = "true";
      selectAllCb.setAttribute("aria-label", "Выбрать все нераспределённые товары");
      selectAllCb.addEventListener("change", () => {
        if (selectAllCb.checked) {
          for (const item of undistributed) selectedSet.add(item.key);
        } else {
          selectedSet.clear();
        }
        syncSelectionUi();
      });
      thCheck.append(selectAllCb);
      headRow.append(thCheck);
    }
    for (const [label, cls] of [
      ["№", "repair-order-numeric dg-ro-line-col"],
      ["Наименование", ""],
      ["Кол-во", "repair-order-numeric repair-order-quantity"],
      ["Цена", "repair-order-numeric repair-order-price"],
      ["Сумма", "repair-order-line-total"],
      ["Механик", "repair-order-performer-col"],
    ]) {
      const th = element("th", label, cls);
      th.scope = "col";
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = element("tbody");
    const orderedKeys = undistributed.map((item) => item.key);
    for (const item of undistributed) {
      const tr = element("tr", undefined, "repair-order-undistributed__row");
      tr.dataset.undistributedKey = item.key;

      let cb = null;
      if (editor.isAdmin && !pcMode) {
        const tdCheck = element("td", undefined, "repair-order-undistributed__check-col");
        cb = element("input", undefined, "order-committed-check");
        cb.type = "checkbox";
        cb.dataset.orderUndistributedCheck = item.key;
        cb.setAttribute("aria-label", `Выбрать ${item.name}`);
        cb.addEventListener("change", () => {
          if (cb.checked) selectedSet.add(item.key);
          else selectedSet.delete(item.key);
          syncSelectionUi();
        });
        tdCheck.append(cb);
        tr.append(tdCheck);
      }
      rowNodes.set(item.key, { cb, tr });

      const tdNum = element("td", String(item.lineNumber), "repair-order-numeric dg-ro-line-col");
      tdNum.dataset.label = "№";

      const tdName = element("th", undefined, "repair-order-line-name");
      tdName.scope = "row";
      tdName.append(element("span", item.name, "repair-order-undistributed__name"));
      if (item.article && !view.data?.hideArticles) {
        tdName.append(element("span", item.article, "repair-order-undistributed__article"));
      }

      const tdQty = element("td", number.format(item.quantity), "repair-order-numeric repair-order-quantity");
      tdQty.dataset.label = "Кол-во";

      const tdPrice = element("td", tableMoney.format(item.price), "repair-order-numeric repair-order-price");
      tdPrice.dataset.label = "Цена";

      const tdTotal = element("td", tableMoney.format(item.total), "repair-order-line-total");
      tdTotal.dataset.label = "Сумма";

      const tdPerf = element("td", undefined, "repair-order-performer-col repair-order-undistributed__perf-cell");
      tdPerf.dataset.label = "Механик";
      if (editor.isAdmin && pcMode) {
        tdPerf.classList.add("dg-cell-editable");
        tdPerf.dataset.dgEditCell = "performer";
        tdPerf.title = "Двойной клик — выбрать механика";
        const paintPerfBadge = () => {
          tdPerf.replaceChildren(element("span", "Не распределён", "order-performer-unassigned"));
        };
        paintPerfBadge();
        attachPcCellEditTrigger(tdPerf, () => {
          closeActiveUndistCellEditor();
          tdPerf.classList.add("dg-cell-editing");
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            if (activeUndistCellEditor?.td === tdPerf) activeUndistCellEditor = null;
            tdPerf.classList.remove("dg-cell-editing");
            paintPerfBadge();
          };
          const rowCombo = editor.buildPerformerCombobox("", (val, labelName) => {
            if (!val) {
              finish();
              return;
            }
            finished = true;
            if (activeUndistCellEditor?.td === tdPerf) activeUndistCellEditor = null;
            tdPerf.classList.remove("dg-cell-editing");
            selectedSet.delete(item.key);
            editor.assignPerformerToUndistributedRow(item, val, labelName);
          }, { panelItemType: "goods" });
          const inp = rowCombo.querySelector("input");
          if (inp) {
            inp.classList.add("dg-cell-input", "dg-cell-input--inline");
          }
          rowCombo.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              finish();
            }
          }, true);
          rowCombo.addEventListener("focusout", () => {
            setTimeout(() => {
              if (!finished && !tdPerf.contains(document.activeElement)) finish();
            }, 120);
          });
          activeUndistCellEditor = { td: tdPerf, finish };
          tdPerf.replaceChildren(rowCombo);
          inp?.focus();
        });
      } else if (editor.isAdmin) {
        const rowCombo = editor.buildPerformerCombobox("", (val, labelName) => {
          if (!val) return;
          selectedSet.delete(item.key);
          editor.assignPerformerToUndistributedRow(item, val, labelName);
        }, { panelItemType: "goods" });
        tdPerf.append(rowCombo);
      } else {
        tdPerf.append(element("span", "Не распределён", "order-performer-unassigned"));
      }

      tr.append(tdNum, tdName, tdQty, tdPrice, tdTotal, tdPerf);
      tbody.append(tr);
    }
    if (editor.isAdmin && pcMode) {
      attachPcRowSelectionGuard(tbody);
      tbody.addEventListener("click", (event) => {
        if (event.target instanceof Element && event.target.closest("input, button, a, select, textarea, .dg-cell-editing, .order-performer-combo")) return;
        const tr = event.target instanceof Element ? event.target.closest("tr.repair-order-undistributed__row") : null;
        if (!tr) return;
        const key = tr.dataset.undistributedKey || "";
        if (!key) return;
        const res = applyPcRowSelectionClick(event, { key, orderedKeys, selectedSet, anchorKey });
        anchorKey = res.anchorKey;
        syncSelectionUi();
      });
      panel.onSelectAllUndistributed = () => {
        if (!tbody.isConnected || !orderedKeys.length) return;
        selectedSet.clear();
        for (const k of orderedKeys) selectedSet.add(k);
        anchorKey = orderedKeys[orderedKeys.length - 1];
        syncSelectionUi();
      };
      if (!panel._roUndistSelectAllBound) {
        panel._roUndistSelectAllBound = true;
        panel.addEventListener("ro-select-all-undistributed", () => panel.onSelectAllUndistributed?.());
      }
    }
    table.append(thead, tbody);
    tableHost.append(table);
    wrap.append(tableHost);
    panel.replaceChildren(wrap);
    syncSelectionUi();
  };

  const paintTabsAndSaveBar = (view) => {
    const { data, documentType = "workOrder", editor } = view;
    const isOrder = documentType === "order";
    const fin = computeDisplayFinancials(view);
    const goodsDrafts = editor ? editor.tabDraftCounts("goods") : { total: 0, missing: 0 };
    const workDrafts = editor ? editor.tabDraftCounts("work") : { total: 0, missing: 0 };
    const undistributed = !isOrder && editor ? editor.getUndistributedGoods() : [];
    const goodsTabTitle = isOrder ? "Товары и услуги" : (view.ownGoodsScope ? "Ваши товары" : "Товары");
    const workTabTitle = view.ownGoodsScope ? "Ваши работы" : "Работы";
    renderTabContent(tabs[0], goodsTabTitle, data.goods.length, fin.goodsTotal, goodsDrafts);
    renderTabContent(tabs[1], workTabTitle, data.work.length, fin.workTotal, workDrafts);
    if (tabs[2]) {
      if (undistributed.length > 0) {
        tabs[2].replaceChildren(
          element("span", "Нераспределённые", "repair-order-tab-label"),
          element("span", String(undistributed.length), "order-tab-draft-pill order-tab-draft-pill--missing"),
        );
      } else {
        tabs[2].replaceChildren();
      }
      if (!isPcTab()) {
        const hasGoods = data.goods.length > 0 || goodsDrafts.total > 0 || Boolean(editor?.hasEditableRows("goods"));
        const hasWork = data.work.length > 0 || workDrafts.total > 0 || Boolean(editor?.hasEditableRows("work"));
        const showTabsBar = !isOrder && ((hasGoods && hasWork) || undistributed.length > 0);
        tabs[0].hidden = !showTabsBar;
        tabs[1].hidden = !showTabsBar || !hasWork;
        tabs[2].hidden = !showTabsBar || undistributed.length === 0;
        tabList.hidden = !showTabsBar;
      }
      if (undistributed.length === 0 && view.activeTab === 2) {
        showTab(0);
      }
    }
    if (isPcTab()) {
      renderPcSectionTabs(view, fin, goodsDrafts, workDrafts, undistributed.length);
      renderPcCommandToolbar(view);
    }
    renderPayment(view, fin);
    if (editor && !isPcTab()) {
      editor.renderSaveBar(saveBar);
    } else {
      saveBar.hidden = true;
      saveBar.replaceChildren();
    }
  };

  const renderPcSectionTabs = (view, fin, goodsDrafts, workDrafts, undistributedCount = 0) => {
    if (!isPcTab()) {
      pcTabsHost.hidden = true;
      pcTabsHost.replaceChildren();
      return;
    }
    const { data, documentType = "workOrder" } = view;
    const isOrder = documentType === "order";
    const activeTabIdx = typeof view.activeTab === "number" ? view.activeTab : 0;
    const goodsTabTitle = isOrder ? "Товары и услуги" : (view.ownGoodsScope ? "Ваши товары" : "Товары");
    const workTabTitle = view.ownGoodsScope ? "Ваши работы" : "Работы";
    const tabDefs = [
      {
        id: "goods",
        label: `${goodsTabTitle} (${data.goods.length})`,
        icon: BOX_ICON_PATHS,
        sumText: money.format(fin.goodsTotal),
        active: activeTabIdx === 0 || (activeTabIdx !== 1 && activeTabIdx !== 2),
        onClick: () => {
          showTab(0);
          renderPcSectionTabs(view, fin, goodsDrafts, workDrafts, undistributedCount);
        },
      },
    ];
    if (!isOrder) {
      if (!view.ownGoodsScope || data.work.length > 0 || workDrafts?.total > 0) {
        tabDefs.push({
          id: "work",
          label: `${workTabTitle} (${data.work.length})`,
          icon: WRENCH_ICON_PATHS,
          sumText: money.format(fin.workTotal),
          active: activeTabIdx === 1,
          onClick: () => {
            showTab(1);
            renderPcSectionTabs(view, fin, goodsDrafts, workDrafts, undistributedCount);
          },
        });
      }
      if (undistributedCount > 0) {
        tabDefs.push({
          id: "undistributed",
          label: "Нераспределённые",
          icon: BOX_ICON_PATHS,
          sumText: "",
          active: activeTabIdx === 2,
          onClick: () => {
            showTab(2);
            renderPcSectionTabs(view, fin, goodsDrafts, workDrafts, undistributedCount);
          },
        });
      }
    }
    const ctrl = createTableSectionTabs(tabDefs);
    if (goodsDrafts?.total > 0) {
      const pill = dgNode("span", `Черн. ${goodsDrafts.total}`, goodsDrafts.missing > 0 ? "order-tab-draft-pill order-tab-draft-pill--missing" : "order-tab-draft-pill");
      ctrl.tabs.get("goods")?.btn.append(pill);
    }
    if (!isOrder && workDrafts?.total > 0) {
      const pill = dgNode("span", `Черн. ${workDrafts.total}`, workDrafts.missing > 0 ? "order-tab-draft-pill order-tab-draft-pill--missing" : "order-tab-draft-pill");
      ctrl.tabs.get("work")?.btn.append(pill);
    }
    if (!isOrder && undistributedCount > 0) {
      const pill = dgNode("span", String(undistributedCount), "order-tab-draft-pill order-tab-draft-pill--missing");
      const uBtn = ctrl.tabs.get("undistributed")?.btn;
      if (uBtn) {
        uBtn.dataset.orderUndistributedTab = "true";
        uBtn.append(pill);
      }
    }
    pcTabsHost.replaceChildren(ctrl.el);
    pcTabsHost.hidden = false;
  };

  const paintBody = (view) => {
    const {
      data, requestId, documentType = "workOrder",
      canOpenProductCards, editor,
    } = view;
    const isOrder = documentType === "order";
    const source = requestId ? `/api/repairs/refresh/${requestId}` : null;
    const supplySource = source ? source + "/incoming" : canOpenProductCards ? "/api/nomenclature/incoming" : null;
    const cardUrl = canOpenProductCards && source
      ? (row) => row.id ? `${source}/products/${row.id}${row.cardProof ? "?grant=" + row.cardProof : ""}` : null
      : canOpenProductCards
        ? (row) => row.id ? `/api/nomenclature/products/${row.id}` : null
        : undefined;

    const fin = computeDisplayFinancials(view);
    const goods = data.goods.length;
    const work = data.work.length;
    const goodsTotal = fin.goodsTotal;
    const workTotal = fin.workTotal;
    const goodsDrafts = editor ? editor.tabDraftCounts("goods") : { total: 0, missing: 0 };
    const workDrafts = editor ? editor.tabDraftCounts("work") : { total: 0, missing: 0 };
    const undistributed = !isOrder && editor ? editor.getUndistributedGoods() : [];
    const hasEditor = Boolean(editor?.canEdit);

    const goodsTabTitle = isOrder ? "Товары и услуги" : (view.ownGoodsScope ? "Ваши товары" : "Товары");
    const workTabTitle = view.ownGoodsScope ? "Ваши работы" : "Работы";
    renderTabContent(tabs[0], goodsTabTitle, goods, goodsTotal, goodsDrafts);
    renderTabContent(tabs[1], workTabTitle, work, workTotal, workDrafts);
    if (tabs[2]) {
      if (undistributed.length > 0) {
        tabs[2].replaceChildren(
          element("span", "Нераспределённые", "repair-order-tab-label"),
          element("span", String(undistributed.length), "order-tab-draft-pill order-tab-draft-pill--missing"),
        );
      } else {
        tabs[2].replaceChildren();
      }
    }

    const pcMode = isPcTab();
    const hasGoods = goods > 0 || goodsDrafts.total > 0 || Boolean(editor?.hasEditableRows("goods"));
    const hasWork = work > 0 || workDrafts.total > 0 || Boolean(editor?.hasEditableRows("work"));
    const hasUndistributed = undistributed.length > 0;
    const useTabs = !isOrder && ((hasGoods && hasWork) || hasUndistributed);
    tabs[0].hidden = pcMode || !useTabs;
    tabs[1].hidden = pcMode || !useTabs || !hasWork;
    if (tabs[2]) tabs[2].hidden = pcMode || !useTabs || !hasUndistributed;
    tabList.hidden = pcMode || !useTabs;
    if (pcMode) {
      renderPcSectionTabs(view, fin, goodsDrafts, workDrafts, undistributed.length);
      renderPcCommandToolbar(view);
    } else {
      pcTabsHost.hidden = true;
      pcTabsHost.replaceChildren();
    }

    const completelyEmpty = !pcMode && (isOrder ? !hasGoods : (!hasGoods && !hasWork));
    empty.hidden = !completelyEmpty;
    if (completelyEmpty) {
      empty.replaceChildren(
        element("span", isOrder ? "В заказе покупателя пока нет товаров и услуг." : "В заказ-наряде нет товаров и работ."),
      );
      if (hasEditor) {
        const emptyActions = element("div", undefined, "repair-order-empty__actions");
        if (editor?.isAdmin) {
          const scanBtn = element("button", undefined, "order-edit-btn order-edit-btn--secondary");
          scanBtn.type = "button";
          scanBtn.append(barcodeIconSvg(), element("span", "Сканер"));
          scanBtn.addEventListener("click", () => {
            view.activeTab = 0;
            editor?.addNewRow("goods");
            editor?.toggleManualScan();
          });
          emptyActions.append(scanBtn);
        }
        const addGoodsBtn = element("button", isOrder ? "+ Добавить строку" : "+ Добавить товар", "order-edit-btn order-edit-btn--primary");
        addGoodsBtn.type = "button";
        addGoodsBtn.dataset.orderAddRow = isOrder ? "order" : "goods";
        addGoodsBtn.addEventListener("click", () => {
          view.activeTab = 0;
          editor?.addNewRow("goods");
        });
        emptyActions.append(addGoodsBtn);
        if (!isOrder) {
          const addWorkBtn = element("button", "+ Добавить работу", "order-edit-btn order-edit-btn--secondary");
          addWorkBtn.type = "button";
          addWorkBtn.dataset.orderAddRow = "work";
          addWorkBtn.addEventListener("click", () => {
            view.activeTab = 1;
            editor?.addNewRow("work");
          });
          emptyActions.append(addWorkBtn);
        }
        empty.append(emptyActions);
      }
    }

    for (const [index, panel] of panels.entries()) {
      panel.setAttribute("role", useTabs ? "tabpanel" : "region");
      if (useTabs) {
        panel.setAttribute("aria-labelledby", tabs[index].id);
        panel.removeAttribute("aria-label");
      } else {
        panel.removeAttribute("aria-labelledby");
        panel.setAttribute("aria-label", index === 0 ? (isOrder ? "Товары и услуги" : "Товары") : "Работы");
      }
    }

    const showGoodsPanel = pcMode || hasGoods;
    if (showGoodsPanel) {
      renderGoodsPanel(view, panels[0], data, goodsTotal, useTabs, isOrder, supplySource, cardUrl, !isOrder && !hasWork && hasEditor);
    } else {
      panels[0].replaceChildren();
    }

    if (!isOrder && (pcMode || hasWork)) {
      renderWorkPanel(view, panels[1], data.work, workTotal, useTabs, editor, !hasGoods && hasEditor);
    } else {
      panels[1].replaceChildren();
    }

    if (!isOrder && hasUndistributed && panels[2]) {
      renderUndistributedPanel(view, panels[2], undistributed);
    } else if (panels[2]) {
      panels[2].replaceChildren();
    }

    const desiredTab = isOrder
      ? (pcMode || hasGoods ? 0 : -1)
      : (pcMode || useTabs)
        ? (typeof view.activeTab === "number" && (view.activeTab === 0 || view.activeTab === 1 || (view.activeTab === 2 && hasUndistributed)) ? view.activeTab : 0)
        : (hasGoods ? 0 : hasWork ? 1 : -1);
    showTab(desiredTab);
    if (pcMode) renderPcSectionTabs(view, fin, goodsDrafts, workDrafts, undistributed.length);
    renderCancelledRowsSection(view, data, editor);
    renderPayment(view, fin);
    if (editor && !pcMode) {
      editor.renderSaveBar(saveBar);
    } else {
      saveBar.hidden = true;
      saveBar.replaceChildren();
    }
  };

  const canAuthUserModifyOrder = () => {
    const u = window.aggregatorAuthState?.user;
    if (!u) return true;
    if (u.isAdmin) return true;
    if (u.readOnly === true) return false;
    if (u.repairSettings?.orderRestrictions?.canEditOrders === true) return true;
    if (u.canAddOrderDrafts === true) return true;
    if (u.canChangeRepairStatus === true && Boolean(u.oneCUser)) return true;
    return false;
  };

  const paintRestrictionBanner = (view) => {
    if (!restrictionBanner) return;
    const isAdminUser = Boolean(window.aggregatorAuthState?.user?.isAdmin);
    const editReason = !isPcTab() && typeof view?.orderEditLockReason === "string"
      ? view.orderEditLockReason.trim()
      : "";
    const statusReason = !isPcTab() && !isAdminUser && view?.statusLocked
      ? "Статус заказ-наряда заблокирован администратором."
      : "";
    const reason = editReason || statusReason;
    if (!reason) {
      restrictionBanner.hidden = true;
      restrictionBanner.replaceChildren();
      return;
    }
    restrictionBanner.textContent = reason;
    restrictionBanner.hidden = false;
  };

  const paintOwnGoodsBanner = (view) => {
    if (!ownGoodsBanner) return;
    const scope = view?.ownGoodsScope;
    if (!scope) {
      ownGoodsBanner.hidden = true;
      ownGoodsBanner.replaceChildren();
      return;
    }
    const ownCount = Number(scope.ownGoodsCount) || 0;
    const totalCount = Number(scope.totalGoodsCount) || ownCount;
    const countLabel = totalCount > ownCount ? ` (${ownCount} из ${totalCount})` : ` (${ownCount})`;
    const title = element("strong", `Показаны только ваши товары${countLabel}`, "repair-order-own-goods-banner__title");
    const reasonText = scope.responsibleFio
      ? `Вы указаны механиком на этих позициях в заказ-наряде ответственного ${scope.responsibleFio}. Итоговая сумма «Всего по З-Н» указана за весь заказ-наряд.`
      : "Вы указаны механиком на этих позициях. Итоговая сумма «Всего по З-Н» указана за весь заказ-наряд.";
    const desc = element("span", reasonText, "repair-order-own-goods-banner__text");
    ownGoodsBanner.replaceChildren(title, desc);
    ownGoodsBanner.hidden = false;
  };

  const paintLockBanner = (view) => {
    if (view?.canModifyOrder === false || !view?.lockSession) {
      applyDocumentLockState(dialog, false);
      lockHost.hidden = true;
      lockHost.replaceChildren();
      return;
    }
    const others = view?.lockSession?.getOthers?.() ?? [];
    const hasOthers = others.length > 0;
    applyDocumentLockState(dialog, hasOthers);
    if (!hasOthers) {
      lockHost.hidden = true;
      lockHost.replaceChildren();
      return;
    }
    const label = view.documentType === "order" ? "Заказ покупателя" : "Заказ-наряд";
    const banner = createDocumentLockBanner({
      others,
      documentLabel: label,
      onRetry: async () => {
        if (!view.lockSession) return;
        await view.lockSession.retry();
        if (current === view) paintLockBanner(view);
      },
    });
    lockHost.replaceChildren(banner);
    lockHost.hidden = false;
  };

  const render = (view, card, data, options) => {
    const {
      requestId = null,
      documentType = "workOrder",
      canOpenProductCards = false,
      canChangeStatus = false,
      allowedStatusTargets = null,
      canOpenCustomers = false,
      canOpenCustomerHistory = false,
      canViewBatterySerials = false,
      canEditPermanent = false,
      canEditDrafts = false,
      draftFields = null,
      goodsColumns = null,
      headerFields = null,
      ownGoodsScope = null,
      hasOneCUser = false,
      orderPermissions = null,
      orderEditLockReason = "",
      statusLocked = false,
      statusLock = null,
      drafts = data.drafts ?? [],
    } = options;
    view.editor?.destroy();
    view.batteryBanner?.destroy();
    view.card = card;
    view.data = data;
    view.goodsColumns = goodsColumns && typeof goodsColumns === "object" ? goodsColumns : null;
    view.headerFields = headerFields && typeof headerFields === "object" ? headerFields : null;
    view.ownGoodsScope = ownGoodsScope && typeof ownGoodsScope === "object" ? ownGoodsScope : null;
    view.orderPermissions = orderPermissions && typeof orderPermissions === "object" ? orderPermissions : null;
    view.orderEditLockReason = typeof orderEditLockReason === "string" ? orderEditLockReason : "";
    view.statusLocked = Boolean(statusLocked);
    view.statusLock = statusLock && typeof statusLock === "object" ? statusLock : null;
    view.canModifyOrder = Boolean(canEditPermanent || canEditDrafts || canChangeStatus);
    if (!view.canModifyOrder && view.lockSession) {
      view.lockSession.release();
      view.lockSession = null;
    }
    view.requestId = requestId;
    view.documentType = documentType;
    view.canOpenProductCards = canOpenProductCards;
    view.canChangeStatus = canChangeStatus;
    view.allowedStatusTargets = Array.isArray(allowedStatusTargets) ? allowedStatusTargets : null;
    view.statusSource = options.statusSource;
    view.canEditHeader = documentType === "workOrder" && options.canEditHeader === true && canEditPermanent;
    view.hasOneCUser = hasOneCUser;
    view.headerDraft = null;
    view.canOpenCustomers = canOpenCustomers;
    view.canOpenCustomerHistory = Boolean(canOpenCustomerHistory || canOpenCustomers);
    view.canViewBatterySerials = Boolean(canViewBatterySerials || canEditPermanent);
    view.searchQuery = { goods: "", work: "" };
    view.statusText = "";
    view.retryVisible = false;
    view.selectedBatteryProductId = "";
    view.batteryBanner = view.canViewBatterySerials
      ? createBatterySerialsBanner({
        mode: "sale",
        documentType,
        documentId: card.documentId,
        readOnly: !canEditPermanent,
        allowSaveWithoutSerials: true,
        showOnlySelected: true,
        onSelectProduct: (pid) => {
          view.selectedBatteryProductId = pid || "";
          if (current === view && pid) {
            const matchTr = details.querySelector(`tr[data-order-product-id="${CSS.escape(pid)}"]`);
            matchTr?.scrollIntoView?.({ block: "nearest" });
          }
        },
        onChange: () => {
          view.editor?.notifyBatteryChanged?.();
        },
      })
      : null;
    if (view.batteryBanner && data.batterySerials) {
      const initialIds = (data.goods ?? []).map((r) => r.productId).filter(Boolean);
      view.batteryBanner.applyContext(data.batterySerials, { resetDirty: true, checkedIds: initialIds });
    }
    const syncViewBatteryBanner = () => {
      if (!view.batteryBanner) {
        if (current === view) {
          batteryHost.replaceChildren();
          batteryHost.hidden = true;
        }
        return;
      }
      const effectiveGoods = view.editor?.getEffectiveGoodsForBatteries?.() ?? (view.data?.goods ?? []);
      void view.batteryBanner.syncItems(effectiveGoods, { fetchMissing: true });
      if (current === view) {
        batteryHost.replaceChildren(view.batteryBanner.element);
        batteryHost.hidden = false;
      }
    };

    view.editor = createOrderEditorController({
      documentId: card.documentId,
      documentNumber: card.number || "",
      documentType,
      taxSettings: data,
      requireGoodsPerformer: typeof data.requireGoodsPerformer === "boolean" ? data.requireGoodsPerformer : null,
      excludeFromGrossProfit: data.excludeFromGrossProfit === true,
      hideArticles: data.hideArticles === true,
      canEditPermanent,
      canEditDrafts,
      draftFields,
      hasOneCUser,
      orderPermissions: view.orderPermissions,
      initialDrafts: drafts,
      getBatterySerials: () => view.batteryBanner,
      onRequestCancelRow: (panelItemType, row, fullIndex) => promptCancelOrderRow(view, panelItemType, row, fullIndex),
      getCommittedRows: () => ({
        goods: view.data?.goods ?? [],
        work: view.data?.work ?? [],
      }),
      isPcClickToEdit: () => isPcTab(),
      loadVatRates: () => loadVatRatesOnce(view),
      getHeaderChanges: () => view.headerDraft?.patch,
      validateBeforeSave: ({ header }) => {
        if (!header?.status) return null;
        const effMileage = "mileage" in header ? header.mileage : view.data?.mileage;
        if (needsLegalMileageForStatusChange({
          documentType: view.documentType,
          card: view.card,
          data: view.data,
          currentStatus: view.card?.status,
          nextStatus: header.status,
          mileage: effMileage,
        })) {
          activePcHeaderCtrl?.focusMileageError?.();
          return LEGAL_MILEAGE_ERROR_MESSAGE;
        }
        return null;
      },
      getWorkCardMarkupEnabled: () => {
        if (view.documentType !== "workOrder") return false;
        const isLegal = Boolean(view.card?.counterpartyName || view.data?.isLegalEntity === true || view.card?.isLegalEntity === true);
        if (isLegal) return false;
        const patch = view.headerDraft?.patch;
        const cashPayment = patch && "cashPayment" in patch
          ? Boolean(patch.cashPayment)
          : Boolean(view.data?.cashPayment);
        return !cashPayment;
      },
      getInitialWorkCardMarkup: () => {
        if (view.documentType !== "workOrder") return false;
        const isLegal = Boolean(view.card?.counterpartyName || view.data?.isLegalEntity === true || view.card?.isLegalEntity === true);
        if (isLegal) return false;
        return !Boolean(view.data?.cashPayment);
      },
      onResetHeader() {
        if (!view.headerDraft) return;
        view.headerDraft = null;
        if (current === view) paintHeader(view);
      },
      onSwitchTab(tabKey) {
        if (current !== view) return;
        if (view.documentType !== "order") {
          showTab(tabKey === "work" ? 1 : tabKey === "undistributed" ? 2 : 0);
        }
      },
      onUndistributedBlocked() {
        if (current !== view || view.documentType === "order") return;
        view.activeTab = 2;
        paintBody(view);
      },
      onStateChanged() {
        if (current !== view) return;
        dirtyConfirm.hidden = true;
        paintBody(view);
        syncViewBatteryBanner();
        notifyOrdersChange();
      },
      onSaveBarChanged() {
        if (current !== view) return;
        dirtyConfirm.hidden = true;
        if (isDesktopRepair()) {
          for (const control of statusActions.children) control.disabled = view.editor.isSaving();
        }
        syncViewBatteryBanner();
        paintTabsAndSaveBar(view);
        notifyOrdersChange();
      },
      onSaved(outcome) {
        const wasArchive = Boolean(view.isArchive);
        const headerChanged = Boolean(view.headerDraft);
        view.headerDraft = null;
        if (outcome.card) {
          view.card = headerChanged && outcome.card.vehicleName !== undefined
            ? outcome.card : { ...view.card, ...outcome.card };
        }
        view.isArchive = isArchivedStatus(view.card?.status);
        if (!wasArchive && view.isArchive) {
          document.dispatchEvent(new CustomEvent("orders-updated", {
            detail: {
              documentId: view.card.documentId,
              workOrder: documentType === "workOrder",
              state: view.card.status || "",
              completed: true,
              cancelled: /^отмен[её]н/iu.test((view.card.status || "").trim()),
              card: outcome.card ?? view.card,
            },
          }));
        }
        if (outcome.details) {
          view.data = outcome.details;
          if (outcome.details.batterySerials && view.batteryBanner) {
            const ids = (outcome.details.goods ?? []).map((r) => r.productId).filter(Boolean);
            view.batteryBanner.applyContext(outcome.details.batterySerials, { resetDirty: true, checkedIds: ids });
          } else {
            view.batteryBanner?.resetDirty();
          }
        }
        if (current === view) {
          paintHeader(view);
          paintBody(view);
          syncViewBatteryBanner();
        }
        notifyOrdersChange();
        onOrderUpdated?.({
          documentId: view.card.documentId,
          documentType,
          card: outcome.card ?? view.card,
          headerChanged,
          draftsCount: outcome.draftsCount,
          missingDraftsCount: outcome.missingDraftsCount,
        });
      },
    });
    if (current === view) {
      paintLockBanner(view);
      paintRestrictionBanner(view);
      paintOwnGoodsBanner(view);
      syncViewBatteryBanner();
      paintHeader(view);
      scannerReadyBadge.hidden = isPcTab() || !Boolean(view.editor?.isAdmin);
      paintBody(view);
      details.hidden = footer.hidden = false;
      status.hidden = true;
      retry.hidden = true;
    }
    notifyOrdersChange();
  };

  const cancel = (route) => {
    if (route) void fetch(route, { method: "DELETE", keepalive: true }).catch(() => {});
  };
  const hasUnsavedOrderChanges = (view) => Boolean(view?.editor?.isDirty?.() || view?.headerDraft);

  const load = async (view) => {
    const seq = (view.reloadSeq || 0) + 1;
    view.reloadSeq = seq;
    view.loadingInFlight = true;
    const isReload = Boolean(view.data);
    const signal = AbortSignal.any([view.controller.signal, AbortSignal.timeout(63_000)]);
    view.statusText = isReload ? "Обновляется заказ-наряд из 1С…" : "Загружается заказ-наряд из 1С…";
    view.retryVisible = false;
    if (current === view) {
      retry.hidden = true;
      status.hidden = false;
      status.textContent = view.statusText;
      dialog.setAttribute("aria-busy", "true");
      if (!isReload) {
        syncDocLoadingOverlay(dialog, true, {
          title: "Открытие заказ-наряда",
          subtitle: "Загрузка данных из 1С…",
        });
      }
    }
    try {
      const wantLock = canAuthUserModifyOrder();
      const lockPromise = view.lockSession
        ? Promise.resolve(view.lockSession)
        : (wantLock
          ? acquireDocumentLock({ documentType: "workOrder", documentId: view.card.documentId })
          : Promise.resolve(null));
      const [response, lockSession] = await Promise.all([
        fetch("/api/repairs/refresh", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ documentIds: [view.card.documentId], includeDetails: true }),
        }),
        lockPromise,
      ]);
      if (!isViewAlive(view) || view.reloadSeq !== seq) {
        if (!view.lockSession && lockSession) lockSession.release();
        return;
      }
      view.lockSession = lockSession;
      if (lockSession) {
        lockSession.setCallbacks?.({
          getEditing: () => hasUnsavedOrderChanges(view),
          onOthersChanged: () => { if (current === view) paintLockBanner(view); },
        });
      }
      if (current === view) paintLockBanner(view);
      if (response.status === 404) {
        view.directLoad = true;
        view.isArchive = true;
        view.loadingInFlight = false;
        return loadDirectOrder(view);
      }
      if (!response.ok) throw new Error((await response.json()).message);
      let { refresh } = await response.json();
      if (!/^[a-f0-9-]{36}$/i.test(refresh?.id ?? "")) throw new TypeError("Invalid refresh ID");
      const requestId = refresh.id;
      const route = `/api/repairs/refresh/${requestId}`;
      if (!isViewAlive(view) || view.reloadSeq !== seq) { cancel(route); return; }
      view.route = route;
      while (refresh.status === "pending") {
        if (Date.now() >= Date.parse(refresh.expiresAt)) throw new Error("1С не ответила вовремя.");
        const response = await fetch(`${route}?waitSeconds=20`, { signal, cache: "no-store" });
        if (!response.ok) throw new TypeError("Invalid refresh reply");
        ({ refresh } = await response.json());
        if (refresh?.id !== requestId) throw new TypeError("Unrelated refresh reply");
      }
      if (!isViewAlive(view) || view.reloadSeq !== seq) return;
      if (refresh.status !== "completed") throw new TypeError("Incomplete refresh");
      view.route = undefined;
      const card = refresh.repairs?.find((repair) => repair.documentId === view.card.documentId);
      if (!card) throw new Error("Заказ-наряд больше недоступен.");
      if (!refresh.details) throw new Error("Для открытия формы требуется обновить расширение 1С.");
      render(view, card, refresh.details, {
        requestId,
        documentType: "workOrder",
        canOpenProductCards: refresh.canOpenProductCards === true,
        canChangeStatus: refresh.canChangeStatus === true,
        allowedStatusTargets: Array.isArray(refresh.allowedStatusTargets) ? refresh.allowedStatusTargets : null,
        statusSource: refresh.statusSource,
        canEditHeader: refresh.canEditHeader === true,
        canOpenCustomers: refresh.canOpenCustomers === true,
        canOpenCustomerHistory: refresh.canOpenCustomerHistory === true,
        canViewBatterySerials: refresh.canViewBatterySerials === true,
        canEditPermanent: refresh.canEditPermanent === true,
        canEditDrafts: refresh.canEditDrafts === true,
        draftFields: refresh.draftFields ?? null,
        goodsColumns: refresh.goodsColumns ?? null,
        headerFields: refresh.headerFields ?? null,
        ownGoodsScope: refresh.ownGoodsScope ?? null,
        hasOneCUser: refresh.hasOneCUser === true,
        orderPermissions: refresh.orderPermissions ?? null,
        orderEditLockReason: typeof refresh.orderEditLockReason === "string" ? refresh.orderEditLockReason : "",
        statusLocked: refresh.statusLocked === true,
        statusLock: refresh.statusLock ?? null,
        drafts: refresh.details.drafts ?? [],
      });
    } catch (error) {
      if (!isViewAlive(view)) return;
      cancel(view.route);
      view.route = undefined;
      view.statusText = error.name === "TimeoutError" ? "1С не ответила вовремя." :
        error instanceof TypeError || error instanceof SyntaxError ? "Не удалось загрузить заказ-наряд." : error.message;
      view.retryVisible = true;
      if (current === view) {
        status.textContent = view.statusText;
        retry.hidden = false;
      }
    } finally {
      if (view.reloadSeq === seq) {
        view.loadingInFlight = false;
        view.lastLoadedAt = Date.now();
      }
      if (current === view) {
        dialog.removeAttribute("aria-busy");
        syncDocLoadingOverlay(dialog, false);
      }
    }
  };

  const loadDirectOrder = async (view) => {
    const seq = (view.reloadSeq || 0) + 1;
    view.reloadSeq = seq;
    view.loadingInFlight = true;
    const isReload = Boolean(view.data);
    const isOrder = view.documentType === "order";
    const signal = AbortSignal.any([view.controller.signal, AbortSignal.timeout(40_000)]);
    view.statusText = isReload
      ? (isOrder ? "Обновляется заказ покупателя из 1С…" : "Обновляется заказ-наряд из 1С…")
      : (isOrder ? "Загружается заказ покупателя из 1С…" : "Загружается заказ-наряд из 1С…");
    view.retryVisible = false;
    if (current === view) {
      retry.hidden = true;
      status.hidden = false;
      status.textContent = view.statusText;
      dialog.setAttribute("aria-busy", "true");
      if (!isReload) {
        syncDocLoadingOverlay(dialog, true, {
          title: isOrder ? "Открытие заказа покупателя" : "Открытие заказ-наряда",
          subtitle: "Загрузка данных из 1С…",
        });
      }
    }
    try {
      const wantLock = canAuthUserModifyOrder();
      const lockPromise = view.lockSession
        ? Promise.resolve(view.lockSession)
        : (wantLock
          ? acquireDocumentLock({
            documentType: isOrder ? "customerOrder" : "workOrder",
            documentId: view.card.documentId,
          })
          : Promise.resolve(null));
      const [response, lockSession] = await Promise.all([
        fetch(`/api/repairs/open-orders/${encodeURIComponent(view.card.documentId)}`, {
          cache: "no-store",
          signal,
        }),
        lockPromise,
      ]);
      const payload = await response.json().catch(() => null);
      if (!isViewAlive(view) || view.reloadSeq !== seq) {
        if (!view.lockSession && lockSession) lockSession.release();
        return;
      }
      view.lockSession = lockSession;
      if (lockSession) {
        lockSession.setCallbacks?.({
          getEditing: () => hasUnsavedOrderChanges(view),
          onOthersChanged: () => { if (current === view) paintLockBanner(view); },
        });
      }
      if (current === view) paintLockBanner(view);
      if (!response.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message
          : (isOrder ? "Не удалось загрузить заказ покупателя." : "Не удалось загрузить заказ-наряд."));
      }
      const orderCard = {
        ...view.card,
        ...payload.card,
        counterpartyName: payload.card?.counterpartyName || (payload.card?.isLegalEntity ? payload.card?.customerName : undefined),
        vehicleName: payload.card?.vehicleName || payload.card?.contractName || payload.card?.customerName || "",
      };
      view.isArchive = Boolean(payload.isArchived || isArchivedStatus(orderCard.status));
      render(view, orderCard, payload.details, {
        requestId: null,
        documentType: payload.documentType === "workOrder" ? "workOrder" : "order",
        canOpenProductCards: payload.canOpenProductCards === true,
        canChangeStatus: payload.canChangeStatus === true,
        allowedStatusTargets: Array.isArray(payload.allowedStatusTargets) ? payload.allowedStatusTargets : null,
        statusSource: payload.statusSource,
        canEditHeader: payload.canEditHeader === true,
        canOpenCustomers: payload.canOpenCustomers === true,
        canOpenCustomerHistory: payload.canOpenCustomerHistory === true,
        canViewBatterySerials: payload.canViewBatterySerials === true,
        canEditPermanent: payload.canEditPermanent === true,
        canEditDrafts: payload.canEditDrafts === true,
        draftFields: payload.draftFields ?? null,
        goodsColumns: payload.goodsColumns ?? null,
        headerFields: payload.headerFields ?? null,
        ownGoodsScope: payload.ownGoodsScope ?? null,
        hasOneCUser: payload.hasOneCUser === true,
        orderPermissions: payload.orderPermissions ?? null,
        orderEditLockReason: typeof payload.orderEditLockReason === "string" ? payload.orderEditLockReason : "",
        statusLocked: payload.statusLocked === true,
        statusLock: payload.statusLock ?? null,
        drafts: payload.drafts ?? [],
      });
      const queuedReturn = pendingReturnCancellations.get(orderCard.documentId);
      if (queuedReturn && view.editor) {
        pendingReturnCancellations.delete(orderCard.documentId);
        view.editor.applyReturnCancellations(
          queuedReturn.returnCancelLines,
          view.data?.goods || [],
          queuedReturn.receiptNumber || "",
        );
      }
    } catch (error) {
      if (!isViewAlive(view)) return;
      view.statusText = error.name === "TimeoutError" ? "1С не ответила вовремя." :
        error instanceof TypeError || error instanceof SyntaxError
          ? (isOrder ? "Не удалось загрузить заказ покупателя." : "Не удалось загрузить заказ-наряд.")
          : error.message;
      view.retryVisible = true;
      if (current === view) {
        status.textContent = view.statusText;
        retry.hidden = false;
      }
    } finally {
      if (view.reloadSeq === seq) {
        view.loadingInFlight = false;
        view.lastLoadedAt = Date.now();
      }
      if (current === view) {
        dialog.removeAttribute("aria-busy");
        syncDocLoadingOverlay(dialog, false);
      }
    }
  };

  const destroyView = (view) => {
    if (!view) return;
    view.editor?.destroy();
    view.batteryBanner?.destroy();
    view.controller.abort();
    view.lockSession?.release();
    view.lockSession = null;
    cancel(view.route);
    view.route = undefined;
  };

  const clearDialogDom = () => {
    syncDocLoadingOverlay(dialog, false);
    previewPayment = undefined;
    activePcHeaderCtrl?.destroy();
    activePcHeaderCtrl = null;
    pcRowCtx.close();
    pcToolbarHost.replaceChildren();
    pcToolbarHost.hidden = true;
    pcBanner.replaceChildren();
    pcBanner.hidden = true;
    pcHeaderHost.replaceChildren();
    pcHeaderHost.hidden = true;
    if (cancelledHost) {
      cancelledHost.replaceChildren();
      cancelledHost.hidden = true;
    }
    pcTabsHost.replaceChildren();
    pcTabsHost.hidden = true;
    panels.forEach((panel) => panel.replaceChildren());
    summary.replaceChildren();
    saveBar.replaceChildren();
    saveBar.hidden = true;
    lockHost.replaceChildren();
    lockHost.hidden = true;
    if (restrictionBanner) {
      restrictionBanner.replaceChildren();
      restrictionBanner.hidden = true;
    }
    if (ownGoodsBanner) {
      ownGoodsBanner.replaceChildren();
      ownGoodsBanner.hidden = true;
    }
    batteryHost.replaceChildren();
    batteryHost.hidden = true;
    applyDocumentLockState(dialog, false);
    statusCurrent.textContent = "";
    statusCurrent.hidden = true;
    scannerReadyBadge.hidden = true;
    statusBar.hidden = true;
    statusConfirm.hidden = true;
    dirtyConfirm.hidden = true;
    statusConfirmYes.onclick = null;
    statusConfirmNo.onclick = null;
    statusActions.replaceChildren();
    statusFeedback.textContent = "";
    footerLedger.querySelector(".order-discount-bar")?.remove();
    totals.replaceChildren();
  };

  const suspendView = (view, { silent = false } = {}) => {
    if (!view?.card?.documentId) return;
    view.scrollTop = dialog.classList.contains("repair-order--workspace-tab")
      ? (window.scrollY || 0)
      : scrollContainer.scrollTop;
    hidScanner.reset();
    cancelBarcodeScanner();
    popover.close();
    inlineHistoryDialog.close();
    suspendedOrders.set(view.card.documentId, view);
    if (!silent) notifyOrdersChange();
  };

  const hideAllDraftPanes = () => {
    for (const d of draftTabs.values()) {
      if (d.el) d.el.hidden = true;
    }
  };

  const suspendActiveForTabSwitch = () => {
    if (activeDraftKey) {
      hideAllDraftPanes();
      activeDraftKey = null;
      notifyOrdersChange();
      return true;
    }
    if (!current) return false;
    const view = current;
    current = undefined;
    suspendView(view, { silent: true });
    if (dialog.open) {
      closingForTabSwitch = true;
      dialog.close();
    }
    clearDialogDom();
    notifyOrdersChange();
    return true;
  };

  const hydrateDialogFromView = (view) => {
    showHeading(view.card, view.documentType);
    statusConfirm.hidden = true;
    dirtyConfirm.hidden = true;
    statusFeedback.textContent = "";
    delete statusFeedback.dataset.tone;
    if (view.data) {
      paintLockBanner(view);
      paintRestrictionBanner(view);
      paintOwnGoodsBanner(view);
      if (view.batteryBanner) {
        batteryHost.replaceChildren(view.batteryBanner.element);
        batteryHost.hidden = false;
      } else {
        batteryHost.replaceChildren();
        batteryHost.hidden = true;
      }
      paintHeader(view);
      scannerReadyBadge.hidden = isPcTab() || !Boolean(view.editor?.isAdmin);
      paintBody(view);
      details.hidden = footer.hidden = false;
      status.hidden = true;
      retry.hidden = true;
      dialog.removeAttribute("aria-busy");
      syncDocLoadingOverlay(dialog, false);
    } else {
      scannerReadyBadge.hidden = true;
      statusBar.hidden = true;
      details.hidden = footer.hidden = true;
      status.hidden = false;
      status.textContent = view.statusText || "Загружается…";
      retry.hidden = !view.retryVisible;
      if (view.retryVisible) {
        dialog.removeAttribute("aria-busy");
        syncDocLoadingOverlay(dialog, false);
      } else {
        dialog.setAttribute("aria-busy", "true");
        syncDocLoadingOverlay(dialog, Boolean(view.loadingInFlight), {
          title: view.documentType === "order" ? "Открытие заказа покупателя" : "Открытие заказ-наряда",
          subtitle: "Загрузка данных из 1С…",
        });
      }
    }
  };

  const refreshOrderViewOnFocus = (view) => {
    if (!view || view.loadingInFlight || hasUnsavedOrderChanges(view)) return;
    if (!view.stale && view.lastLoadedAt && Date.now() - view.lastLoadedAt < 250) return;
    view.stale = false;
    if (view.controller?.signal?.aborted) {
      view.controller = new AbortController();
    }
    if (useDirectLoad(view)) void loadDirectOrder(view);
    else void load(view);
  };

  const restoreOrder = (documentId, trigger) => {
    if (draftTabs.has(documentId)) {
      if (current) {
        if (isDesktopTabMode()) {
          suspendView(current, { silent: true });
          if (dialog.open) {
            closingForTabSwitch = true;
            dialog.close();
          }
          clearDialogDom();
        } else {
          destroyView(current);
        }
        current = undefined;
      }
      const host = document.getElementById("dw-order-host");
      const draft = draftTabs.get(documentId);
      if (host && draft.el.parentElement !== host) host.append(draft.el);
      if (host) host.hidden = false;
      hideAllDraftPanes();
      draft.el.hidden = false;
      activeDraftKey = documentId;
      notifyOrdersChange();
      return true;
    }
    if (activeDraftKey) {
      hideAllDraftPanes();
      activeDraftKey = null;
    }
    if (current?.card?.documentId === documentId) {
      refreshOrderViewOnFocus(current);
      if (!dialog.open) showDialogForCurrentMode();
      else notifyOrdersChange();
      return true;
    }
    const view = suspendedOrders.get(documentId);
    if (!view) return false;
    if (view.lazyRestore) {
      suspendedOrders.delete(documentId);
      openDocument(view.card, trigger, view.documentType || "workOrder", { directLoad: true });
      return true;
    }
    if (current) {
      if (isDesktopTabMode()) suspendView(current, { silent: true });
      else destroyView(current);
      current = undefined;
    }
    suspendedOrders.delete(documentId);
    if (trigger) view.trigger = trigger;
    current = view;
    mountDialogForCurrentMode();
    hydrateDialogFromView(view);
    refreshOrderViewOnFocus(view);
    const tabMode = showDialogForCurrentMode();
    if (tabMode) {
      requestAnimationFrame(() => window.scrollTo({ top: view.scrollTop || 0, behavior: "instant" }));
    } else {
      scrollContainer.scrollTop = view.scrollTop || 0;
    }
    return true;
  };

  const forceClose = () => {
    if (!current) return;
    const view = current;
    const wasTabMode = dialog.classList.contains("repair-order--workspace-tab");
    current = undefined;
    destroyView(view);
    hidScanner.reset();
    cancelBarcodeScanner();
    popover.close();
    inlineHistoryDialog.close();
    if (dialog.open) dialog.close();
    clearDialogDom();
    notifyOrdersChange();
    if (!wasTabMode) {
      view.trigger?.focus?.({ preventScroll: true });
    }
  };

  const requestClose = async () => {
    if (!current) return;
    if (current.editor?.isDirty()) {
      if (isPcTab()) {
        const discard = await dgConfirmDialog({
          title: "Несохранённые изменения",
          text: "Есть несохранённые изменения в документе. Закрыть вкладку без сохранения?",
          confirmLabel: "Закрыть без сохранения",
          cancelLabel: "Остаться",
          danger: true,
        });
        if (discard) forceClose();
        return;
      }
      dirtyConfirm.hidden = false;
      dirtyStayBtn.focus();
      return;
    }
    forceClose();
  };

  const closeOrderByKey = (documentId) => {
    if (draftTabs.has(documentId)) {
      const draft = draftTabs.get(documentId);
      if (typeof draft.onClose === "function") {
        draft.onClose();
        return;
      }
      draft.el?.remove();
      draftTabs.delete(documentId);
      if (activeDraftKey === documentId) activeDraftKey = null;
      notifyOrdersChange();
      return;
    }
    if (current?.card?.documentId === documentId) {
      requestClose();
      return;
    }
    const view = suspendedOrders.get(documentId);
    if (!view) return;
    if (view.lazyRestore) {
      suspendedOrders.delete(documentId);
      notifyOrdersChange();
      return;
    }
    if (view.editor?.isDirty()) {
      restoreOrder(documentId);
      dirtyConfirm.hidden = false;
      dirtyStayBtn.focus();
      return;
    }
    suspendedOrders.delete(documentId);
    destroyView(view);
    notifyOrdersChange();
  };

  const exitDesktopHost = () => {
    document.querySelector("dialog.repair-header-dialog[open]")?.close();
    if (dialog.classList.contains("repair-order--workspace-tab")) {
      if (current) suspendActiveForTabSwitch();
      dialog.classList.remove("repair-order--workspace-tab");
      if (dialog.parentElement !== document.body) {
        document.body.append(dialog);
      }
    }
  };

  const close = () => forceClose();

  dialog.addEventListener("close", () => {
    if (closingForTabSwitch) {
      closingForTabSwitch = false;
    }
  });
  dirtyDiscardBtn.addEventListener("click", forceClose);
  dirtyStayBtn.addEventListener("click", () => {
    dirtyConfirm.hidden = true;
  });
  back.addEventListener("click", requestClose);
  dialog.querySelector(".repair-order-close").addEventListener("click", requestClose);
  retry.addEventListener("click", () => {
    if (!current) return;
    if (useDirectLoad(current)) void loadDirectOrder(current);
    else void load(current);
  });
  document.addEventListener("aggregator-orders-refresh", (event) => {
    const docId = event?.detail?.documentId;
    if (!docId) return;
    if (current?.card?.documentId === docId) {
      if (!hasUnsavedOrderChanges(current)) {
        current.stale = false;
        if (useDirectLoad(current)) void loadDirectOrder(current);
        else void load(current);
      } else {
        current.stale = true;
      }
      return;
    }
    const suspended = suspendedOrders.get(docId);
    if (suspended) suspended.stale = true;
  });
  const applyNomenclatureUpdateToView = (view, updated) => {
    if (!view || !updated?.id) return false;
    let changed = false;
    const isService = Boolean(updated.isService);
    const patchRowList = (list, isWorkList) => {
      if (!Array.isArray(list)) return;
      for (const row of list) {
        if (row?.productId !== updated.id) continue;
        if (typeof updated.name === "string" && updated.name && row.name !== updated.name) {
          row.name = updated.name;
          changed = true;
        }
        if (!isWorkList && !isService && typeof updated.article === "string" && row.article !== updated.article) {
          row.article = updated.article;
          changed = true;
        }
      }
    };
    if (view.data) {
      patchRowList(view.data.goods, false);
      patchRowList(view.data.work, true);
      patchRowList(view.data.cancelledGoods, false);
      patchRowList(view.data.undistributed, false);
    }
    if (view.editor?.applyNomenclatureUpdate?.(updated)) {
      changed = true;
    }
    if (changed && current === view && dialog.open && !dialog.closest("[hidden]")) {
      paintBody(view);
    }
    return changed;
  };
  document.addEventListener("aggregator-nomenclature-updated", (event) => {
    const updated = event?.detail;
    if (!updated?.id) return;
    if (current) applyNomenclatureUpdateToView(current, updated);
    for (const view of suspendedOrders.values()) {
      applyNomenclatureUpdateToView(view, updated);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (!dialog.open || !current) return;
    if (dialog.closest("[hidden]")) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (event.key === "F2" && canQuickEditNomenclature()) {
      const activeEl = document.activeElement;
      if (activeEl && activeEl.matches('input, textarea, select, [contenteditable="true"]')) return;
      const targetRow = dialog.querySelector(".repair-order-table tbody tr.order-committed-row:hover")
        || dialog.querySelector(".repair-order-table tbody tr.order-inline-row:hover")
        || dialog.querySelector(".repair-order-table tbody tr.order-committed-row.is-selected");
      const productId = targetRow?.dataset?.orderProductId;
      if (productId) {
        event.preventDefault();
        event.stopPropagation();
        const isWorkRow = targetRow.dataset.orderItemType === "work";
        openQuickEditProductDialog({
          id: productId,
          name: targetRow.dataset.orderProductName || "",
          article: isWorkRow ? "" : (targetRow.dataset.orderProductArticle || ""),
          isService: isWorkRow,
        });
      }
      return;
    }

    if (!current.editor?.canEdit) return;

    if (event.key === "Escape") {
      if (current.closeUndistCellEditor?.() || current.editor.exitRowEdit()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    if (event.code === "KeyT" || event.code === "KeyE") {
      const activeEl = document.activeElement;
      if (activeEl && activeEl.matches('input, textarea, select, [contenteditable="true"]')) return;
      const hoveredRow = dialog.querySelector(".repair-order-table tbody tr.order-committed-row:hover");
      const editBtn = hoveredRow?.querySelector("[data-order-committed-edit]");
      if (editBtn) {
        event.preventDefault();
        editBtn.click();
      }
    }
  }, true);

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    if (current?.closeUndistCellEditor?.() || current?.editor?.exitRowEdit?.()) return;
    requestClose();
  });
  const onBackdrop = (event) => {
    if (dialog.classList.contains("repair-order--workspace-tab")) return false;
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom;
  };
  let backdropPress = false;
  dialog.addEventListener("pointerdown", (event) => { backdropPress = onBackdrop(event); });
  dialog.addEventListener("click", (event) => { if (backdropPress && onBackdrop(event)) requestClose(); });

  const openDocument = (card, trigger, documentType, { directLoad = false, isArchive = false } = {}) => {
    if (activeDraftKey) {
      hideAllDraftPanes();
      activeDraftKey = null;
    }
    const docId = card.documentId;
    if (current?.card?.documentId === docId) {
      refreshOrderViewOnFocus(current);
      const tabMode = showDialogForCurrentMode();
      if (tabMode) window.scrollTo({ top: 0, behavior: "instant" });
      else scrollContainer.scrollTop = 0;
      return;
    }
    // Keep unsaved workspace fields out of a classic dialog opened after a mode switch.
    if (suspendedOrders.has(docId) && (isDesktopTabMode() || !suspendedOrders.get(docId).headerDraft)) {
      restoreOrder(docId, trigger);
      return;
    }
    if (current) {
      if (isDesktopTabMode()) {
        suspendView(current, { silent: true });
        current = undefined;
        clearDialogDom();
      } else {
        forceClose();
      }
    }
    const shouldDirectLoad = Boolean(directLoad || documentType === "order");
    current = {
      card,
      trigger,
      documentType,
      directLoad: shouldDirectLoad,
      isArchive: Boolean(isArchive || isArchivedStatus(card.status)),
      controller: new AbortController(),
      scrollTop: 0,
      statusText: "",
      retryVisible: false,
    };
    showHeading(card, documentType);
    statusBar.hidden = true;
    scannerReadyBadge.hidden = true;
    statusConfirm.hidden = true;
    dirtyConfirm.hidden = true;
    statusFeedback.textContent = "";
    details.hidden = footer.hidden = true;
    const tabMode = showDialogForCurrentMode();
    if (tabMode) window.scrollTo({ top: 0, behavior: "instant" });
    else scrollContainer.scrollTop = 0;
    if (shouldDirectLoad) void loadDirectOrder(current);
    else void load(current);
  };

  const openDraftTab = (draft) => {
    if (!draft?.key || !draft?.el) return;
    if (current) {
      if (isDesktopTabMode()) {
        suspendView(current, { silent: true });
        if (dialog.open) {
          closingForTabSwitch = true;
          dialog.close();
        }
        clearDialogDom();
      } else {
        forceClose();
      }
      current = undefined;
    }
    const host = document.getElementById("dw-order-host");
    if (host) {
      if (draft.el.parentElement !== host) host.append(draft.el);
      host.hidden = false;
    }
    hideAllDraftPanes();
    draft.el.hidden = false;
    draftTabs.set(draft.key, draft);
    activeDraftKey = draft.key;
    notifyOrdersChange();
  };

  const closeDraftTab = (key) => {
    const draft = draftTabs.get(key);
    if (!draft) return;
    draft.el?.remove();
    draftTabs.delete(key);
    if (activeDraftKey === key) activeDraftKey = null;
    notifyOrdersChange();
  };

  desktopOrderController = {
    getOrdersSnapshot,
    activateOrder: (documentId) => restoreOrder(documentId),
    suspendActiveForTabSwitch,
    closeOrderByKey,
    exitDesktopHost,
    openDraftTab,
    closeDraftTab,
    notifyOrdersChange,
    restoreSavedOrders(savedOrders, activeOrderKey) {
      if (!Array.isArray(savedOrders) || !savedOrders.length) return;
      let addedLazy = false;
      let activeToOpen = null;
      for (const entry of savedOrders.slice(0, 12)) {
        const key = typeof entry?.key === "string" ? entry.key.trim() : "";
        if (!key || key.startsWith("draft:")) continue;
        if (current?.card?.documentId === key || suspendedOrders.has(key)) continue;
        const card = {
          documentId: key,
          number: typeof entry.number === "string" ? entry.number : "",
          status: typeof entry.status === "string" ? entry.status : "",
          vehicleName: typeof entry.title === "string" ? entry.title : "",
        };
        const documentType = entry.documentType === "order" ? "order" : "workOrder";
        if (activeOrderKey && key === activeOrderKey) {
          activeToOpen = { card, documentType };
        } else {
          suspendedOrders.set(key, { card, documentType, lazyRestore: true });
          addedLazy = true;
        }
      }
      if (addedLazy) notifyOrdersChange();
      if (activeToOpen) {
        openDocument(activeToOpen.card, null, activeToOpen.documentType, { directLoad: true });
      }
    },
  };
  window.addEventListener("aggregator-customer-return-posted", (event) => {
    const detail = event?.detail;
    const baseOrderId = detail?.baseOrderId;
    const lines = detail?.returnCancelLines;
    if (!baseOrderId || !Array.isArray(lines) || !lines.length) return;
    const receiptNumber = detail?.receiptNumber || "";
    document.dispatchEvent(new CustomEvent("dw-open-function", { detail: { key: "repairs" } }));
    const existingView = current?.card?.documentId === baseOrderId
      ? current
      : suspendedOrders.get(baseOrderId);
    if (existingView && !existingView.lazyRestore && existingView.editor) {
      // Mark cancellations BEFORE restoreOrder so isDirty() is already true and focus-refresh does not wipe them.
      existingView.editor.applyReturnCancellations(lines, existingView.data?.goods || [], receiptNumber);
      restoreOrder(baseOrderId);
      return;
    }
    pendingReturnCancellations.set(baseOrderId, { returnCancelLines: lines, receiptNumber });
    if (existingView) {
      restoreOrder(baseOrderId);
      return;
    }
    const docType = detail?.baseOrderKind === "customerOrder" ? "order" : "workOrder";
    openDocument({ documentId: baseOrderId, number: "", status: "" }, null, docType, { directLoad: true });
  });

  window.__aggregatorOrderDraftBridge = desktopOrderController;

  return {
    open(card, trigger) {
      openDocument(card, trigger, "workOrder");
    },
    openArchivedWorkOrder(item, trigger) {
      const status = item.status || (item.cancelled ? "Отменен" : "Завершен успешно");
      const card = {
        documentId: item.documentId,
        number: item.number || "",
        date: item.date || "",
        status,
        responsibleFio: item.responsibleFio || "",
        counterpartyId: item.customerId || "",
        counterpartyName: item.isLegalEntity ? item.customerName : undefined,
        contractId: item.contractId || "",
        vehicleName: item.vehicleName || (item.isLegalEntity ? item.contractName : item.customerName) || "",
        ...(typeof item.total === "number" ? { total: item.total } : {}),
        ...(typeof item.paidAmount === "number" ? { paidAmount: item.paidAmount } : {}),
      };
      openDocument(card, trigger, "workOrder", { directLoad: true, isArchive: true });
    },
    openCustomerOrder(item, trigger) {
      const card = {
        documentId: item.documentId,
        number: item.number,
        date: item.date,
        status: item.status || "",
        responsibleFio: item.responsibleFio || "",
        counterpartyId: item.customerId || "",
        counterpartyName: item.isLegalEntity ? item.customerName : undefined,
        contractId: item.contractId || "",
        vehicleName: item.contractName || item.customerName || "",
      };
      openDocument(card, trigger, "order", { directLoad: true });
    },
    close,
  };
}

export function getDesktopRepairOrders() {
  return desktopOrderController ? desktopOrderController.getOrdersSnapshot() : { activeKey: null, orders: [] };
}

export function restoreDesktopRepairOrders(savedOrders, activeOrderKey = null) {
  desktopOrderController?.restoreSavedOrders?.(savedOrders, activeOrderKey);
}

export function activateDesktopRepairOrder(documentId) {
  desktopOrderController?.activateOrder(documentId);
}

export function suspendActiveDesktopRepairOrder() {
  return Boolean(desktopOrderController?.suspendActiveForTabSwitch());
}

export function closeDesktopRepairOrder(documentId) {
  desktopOrderController?.closeOrderByKey(documentId);
}

export function exitDesktopRepairOrderHost() {
  desktopOrderController?.exitDesktopHost();
}

export function openDesktopOrderDraftTab(draft) {
  desktopOrderController?.openDraftTab(draft);
}

export function closeDesktopOrderDraftTab(key) {
  desktopOrderController?.closeDraftTab(key);
}

export function notifyDesktopOrderDraftChange() {
  desktopOrderController?.notifyOrdersChange();
}
