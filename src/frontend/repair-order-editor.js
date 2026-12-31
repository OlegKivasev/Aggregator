import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js?v=oil-3";
import {
  playScanErrorSound,
  positionFloatingDropdown,
  createPickerCreateProductAction,
  attachPcCellEditTrigger,
  triggerPcCellEdit,
  stepPcRowCellEditor,
  formatShortFio,
  readSharedClipboard,
  writeSharedClipboard,
} from "./onec-ui-kit.js?v=dg-kit-29";

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const tableMoneyFmt = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const missingDash = "—";

let performersPromise = null;
let cachedPerformers = null;

const RECENT_PERFORMERS_STORAGE_KEY = "aggregator_recent_performers_v1";
const MAX_RECENT_PERFORMERS = 5;
let recentPerformerIdsCache = null;

function getRecentPerformerIds() {
  if (Array.isArray(recentPerformerIdsCache)) return recentPerformerIdsCache;
  try {
    const raw = window.localStorage?.getItem(RECENT_PERFORMERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    recentPerformerIdsCache = Array.isArray(parsed)
      ? parsed.filter((id) => typeof id === "string" && id.trim()).slice(0, MAX_RECENT_PERFORMERS)
      : [];
  } catch {
    recentPerformerIdsCache = [];
  }
  return recentPerformerIdsCache;
}

function rememberRecentPerformer(id) {
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) return;
  const next = [cleanId, ...getRecentPerformerIds().filter((item) => item !== cleanId)].slice(0, MAX_RECENT_PERFORMERS);
  recentPerformerIdsCache = next;
  try {
    window.localStorage?.setItem(RECENT_PERFORMERS_STORAGE_KEY, JSON.stringify(next));
  } catch { /* ignore quota / private mode */ }
}

const SVG_NS = "http://www.w3.org/2000/svg";
const ICON_EDIT_PATHS = ["M11.6 2.6a1.7 1.7 0 0 1 2.4 2.4L6.4 12.6l-3.1.7.7-3.1 7.6-7.6Z", "M10.2 4 12.6 6.4"];
const CLIPBOARD_STORAGE_KEY = "aggregator_order_clipboard_v1";

function readOrderClipboard() {
  return readSharedClipboard();
}

function writeOrderClipboard(payload) {
  writeSharedClipboard(payload);
}

export function clearOrderClipboard() {
  try {
    window.localStorage?.removeItem(CLIPBOARD_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function committedRowKey(itemType, row, fullIndex) {
  if (row?.rowId) return `${itemType}:id:${row.rowId}`;
  if (typeof row?.lineNumber === "number" && row.lineNumber > 0) return `${itemType}:line:${row.lineNumber}`;
  return `${itemType}:idx:${fullIndex + 1}`;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function editIconSvg() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ICON_EDIT_PATHS) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function formatAddedAt(iso) {
  if (typeof iso !== "string") return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]} ${m[4]}:${m[5]}` : "";
}

function parsePositiveNumber(raw, fallback = 1) {
  const normalized = String(raw ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.round(value * 1000) / 1000;
}

function parseNonNegativeMoney(raw, fallback = 0) {
  const normalized = String(raw ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  if (normalized === "") return fallback;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.round(value * 100) / 100;
}

function sortCatalogItemsInStockFirst(items, itemType) {
  if (!Array.isArray(items) || itemType !== "goods") return Array.isArray(items) ? items : [];
  return [...items].sort((a, b) => {
    const aIn = typeof a?.stock === "number" && a.stock > 0 ? 0 : 1;
    const bIn = typeof b?.stock === "number" && b.stock > 0 ? 0 : 1;
    return aIn - bIn;
  });
}

function matchesFilterText(filterNeedle, ...values) {
  if (!filterNeedle) return true;
  for (const val of values) {
    if (val && String(val).toLocaleLowerCase("ru-RU").includes(filterNeedle)) return true;
  }
  return false;
}

async function loadPerformersOnce(signal) {
  if (cachedPerformers) return cachedPerformers;
  if (!performersPromise) {
    performersPromise = fetch("/api/repairs/performers", { cache: "no-store", signal })
      .then(async (res) => {
        const payload = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(payload?.items)) return [];
        cachedPerformers = payload.items;
        return cachedPerformers;
      })
      .catch(() => [])
      .finally(() => {
        if (!cachedPerformers) performersPromise = null;
      });
  }
  return performersPromise;
}

export function resetPerformersCache() {
  cachedPerformers = null;
  performersPromise = null;
}

/**
 * Interactive inline-table editor controller attached to an open order dialog.
 * - New rows are inserted directly into the top of the corresponding table («Товары» / «Работы» / «Товары и услуги»)
 *   via an explicit «+ Добавить» button, with inline 1C catalog search, quantity/price/performer fields right in the row.
 * - Saved drafts render directly as highlighted rows inside the same table (amber for catalog drafts, light-red `#fdecec`
 *   for items missing in 1C, green when marked for confirmation).
 * - Supports both roles:
 *   - Admin (`canEditPermanent`): permanent additions + draft review (select, link/create missing, confirm/reject) -> Save & Post.
 *   - Senior Mechanic (`canEditDrafts && !canEditPermanent`): catalog & custom missing drafts + edit/remove drafts -> Save Drafts.
 */
export function createOrderEditorController({
  documentId,
  documentNumber = "",
  documentType = "workOrder",
  taxSettings = {},
  requireGoodsPerformer = null,
  excludeFromGrossProfit = false,
  hideArticles = false,
  canEditPermanent = false,
  canEditDrafts = false,
  draftFields = null,
  hasOneCUser = false,
  orderPermissions = null,
  initialDrafts = [],
  getBatterySerials = () => null,
  getCommittedRows = () => ({ goods: [], work: [] }),
  isPcClickToEdit = () => false,
  onSwitchTab,
  onUndistributedBlocked,
  onStateChanged,
  onSaveBarChanged,
  getHeaderChanges = () => null,
  getWorkCardMarkupEnabled = null,
  getInitialWorkCardMarkup = null,
  loadVatRates = null,
  onResetHeader,
  onRequestCancelRow = null,
  validateBeforeSave = null,
  onSaved,
}) {
  let grossProfitExcluded = excludeFromGrossProfit === true;
  let goodsPerformerFeatureEnabled = !grossProfitExcluded && typeof requireGoodsPerformer === "boolean";
  let goodsPerformerRequired = !grossProfitExcluded && requireGoodsPerformer === true;
  const isAdmin = canEditPermanent === true;
  const isFullAdmin = orderPermissions ? Boolean(orderPermissions.isFullAdmin) : isAdmin;
  const isMechanic = !isAdmin && canEditDrafts === true;
  const canEdit = isAdmin || isMechanic;
  const forbidGoodsPriceEdit = !isFullAdmin && orderPermissions?.forbidGoodsPriceEdit !== false;
  const allowWorkPriceEdit = isFullAdmin || orderPermissions?.allowWorkPriceEdit !== false;
  const allowTemporaryGoods = isFullAdmin || orderPermissions?.allowTemporaryGoodsPriceEdit !== false;
  const allowManualDiscounts = isFullAdmin || orderPermissions?.allowManualDiscounts !== false;
  const canCreateCatalogNomenclature = isFullAdmin || Boolean(
    !window.aggregatorAuthState?.user?.readOnly
    && window.aggregatorAuthState?.user?.permissions?.includes("nomenclature"),
  );
  const mechFields = {
    price: draftFields?.price !== false,
    quantity: draftFields?.quantity !== false,
    total: draftFields?.total === true,
    noWriteOff: draftFields?.noWriteOff === true,
    noAccounting: draftFields?.noAccounting === true,
    performer: draftFields?.performer !== false,
  };
  const canEditField = (field) => isAdmin || (isMechanic && mechFields[field] === true);
  const canEditDirectPriceFor = (itemType, isTemporary = false) => {
    if (!isAdmin) return canEditField("price");
    if (itemType === "work") return allowWorkPriceEdit;
    if (isTemporary) return allowTemporaryGoods;
    return !forbidGoodsPriceEdit;
  };
  const canEditDirectTotalFor = (itemType, isTemporary = false) => {
    if (!isAdmin) return canEditField("total");
    return canEditDirectPriceFor(itemType, isTemporary);
  };
  const maxManualDiscountPct = () => {
    if (isFullAdmin) return 100;
    const isLegal = Boolean(taxSettings?.isLegalEntity === true);
    const patch = getHeaderChanges?.();
    const cash = !isLegal && Boolean(patch && "cashPayment" in patch ? patch.cashPayment : taxSettings?.cashPayment);
    const rawMax = cash
      ? (typeof orderPermissions?.maxCashDiscountPercent === "number" ? orderPermissions.maxCashDiscountPercent : 20)
      : (typeof orderPermissions?.maxCardDiscountPercent === "number" ? orderPermissions.maxCardDiscountPercent : 23);
    return Math.max(0, Math.min(100, rawMax));
  };
  const WORK_CARD_MARKUP_FACTOR = 1.05;
  const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;
  const isWorkCardMarkupEnabled = () => {
    if (typeof getWorkCardMarkupEnabled === "function") return Boolean(getWorkCardMarkupEnabled());
    if (documentType !== "workOrder" || taxSettings?.isLegalEntity === true) return false;
    const patch = getHeaderChanges?.();
    const cash = patch && "cashPayment" in patch ? Boolean(patch.cashPayment) : taxSettings?.cashPayment;
    return cash === false;
  };
  const isInitialWorkCardMarkupEnabled = () => {
    if (typeof getInitialWorkCardMarkup === "function") return Boolean(getInitialWorkCardMarkup());
    if (documentType !== "workOrder" || taxSettings?.isLegalEntity === true) return false;
    return taxSettings?.cashPayment === false;
  };
  const resolveCommittedWorkBasePrice = (row) => {
    if (typeof row?.basePrice === "number" && Number.isFinite(row.basePrice) && row.basePrice > 0) {
      return row.basePrice;
    }
    const origPrice = Number(row?.price) || 0;
    return isInitialWorkCardMarkupEnabled() ? origPrice / WORK_CARD_MARKUP_FACTOR : origPrice;
  };
  const getEffectiveCommittedWorkPrice = (row, patch = null) => {
    if (patch && (patch.priceEditedByUser || patch.changedProduct)) {
      return patch.price;
    }
    const origPrice = Number(row?.price) || 0;
    const curMarkup = isWorkCardMarkupEnabled();
    if (curMarkup === isInitialWorkCardMarkupEnabled()) return origPrice;
    const base = resolveCommittedWorkBasePrice(row);
    return curMarkup ? roundMoney(base * WORK_CARD_MARKUP_FACTOR) : roundMoney(base);
  };
  const applyWorkCardMarkup = (basePrice) => {
    const clean = parseNonNegativeMoney(basePrice, 0);
    return isWorkCardMarkupEnabled() ? roundMoney(clean * WORK_CARD_MARKUP_FACTOR) : clean;
  };
  const unapplyWorkCardMarkup = (finalPrice) => {
    const clean = parseNonNegativeMoney(finalPrice, 0);
    return isWorkCardMarkupEnabled() ? clean / WORK_CARD_MARKUP_FACTOR : clean;
  };
  let lastWorkCardMarkup = isWorkCardMarkupEnabled();
  const initialVatState = {
    vat: Boolean(taxSettings?.vat),
    vatIncluded: Boolean(taxSettings?.vatIncluded),
  };
  const isHeaderVatChanged = () => (
    Boolean(taxSettings?.vat) !== initialVatState.vat
    || Boolean(taxSettings?.vatIncluded) !== initialVatState.vatIncluded
  );
  const getVatRates = () => (Array.isArray(taxSettings?.vatRates) ? taxSettings.vatRates : []);
  const findVatRateById = (id) => {
    if (!id) return null;
    return getVatRates().find((v) => v && v.id === id) || null;
  };
  const getDefaultVatRateOption = () => {
    const list = getVatRates();
    if (!list.length) return null;
    const defRate = Number(taxSettings?.vatRate);
    if (Number.isFinite(defRate) && defRate > 0) {
      return list.find((v) => Number(v.rate) === defRate && !v.calc)
        || list.find((v) => Number(v.rate) === defRate)
        || list[0];
    }
    return list[0];
  };
  const resolveRowVat = (row, patch = null) => {
    const id = (patch && patch.vatRateId !== undefined)
      ? (patch.vatRateId || "")
      : (row?.vatRateId || "");
    const matched = id ? findVatRateById(id) : null;
    if (matched) {
      return {
        id: matched.id,
        name: matched.name,
        rate: Number(matched.rate) || 0,
        calc: Boolean(matched.calc),
        exempt: Boolean(matched.exempt),
      };
    }
    const rawRate = (patch && typeof patch.rate === "number")
      ? patch.rate
      : (typeof row?.rate === "number" ? row.rate : (Number(taxSettings?.vatRate) || 0));
    const rate = Number.isFinite(rawRate) && rawRate >= 0 ? rawRate : 0;
    const explicitName = (patch && patch.vatRateName) || row?.vatRateName || "";
    const calc = Boolean((patch && patch.vatCalc !== undefined) ? patch.vatCalc : row?.vatCalc);
    const name = explicitName || (rate > 0 ? `${rate}%` : "Без НДС");
    return {
      id,
      name,
      rate,
      calc,
      exempt: rate <= 0 && !/0%/u.test(name),
    };
  };
  const calcLineTax = (lineSum, rate = taxSettings.vatRate || 0, vatEnabled = Boolean(taxSettings?.vat), vatIncluded = Boolean(taxSettings?.vatIncluded)) => {
    const cleanSum = Number(lineSum) || 0;
    const cleanRate = Number(rate) || 0;
    if (!vatEnabled || cleanRate <= 0 || cleanSum <= 0) return 0;
    if (vatIncluded) return roundMoney(cleanSum * cleanRate / (100 + cleanRate));
    return roundMoney(cleanSum * cleanRate / 100);
  };
  const calcLineTotal = (lineSum, lineTax, vatEnabled = Boolean(taxSettings?.vat), vatIncluded = Boolean(taxSettings?.vatIncluded)) => {
    const cleanSum = roundMoney(lineSum);
    if (vatEnabled && !vatIncluded) return roundMoney(cleanSum + (Number(lineTax) || 0));
    return cleanSum;
  };
  const grossTotal = (net, rate = taxSettings.vatRate) => {
    const tax = calcLineTax(net, rate);
    return calcLineTotal(net, tax);
  };
  const netPrice = (value, multiplier, rate = taxSettings.vatRate) =>
    Math.round(value * 100 / multiplier / (taxSettings.vat && !taxSettings.vatIncluded && (Number(rate) || 0) > 0 ? 1 + (Number(rate) || 0) / 100 : 1)) / 100;
  const taxAmount = (lineSum, rate = taxSettings.vatRate || 0) => tableMoneyFmt.format(calcLineTax(lineSum, rate));
  function flagControl(col, row, locked, update) {
    const input = el("input");
    input.type = "checkbox";
    input.setAttribute("aria-label", col.label);
    input.checked = Boolean(row[col.key]) || (col.key === "noWriteOff" && !!row.temporary);
    input.disabled = !canEditField(col.key) || locked || (col.key === "noWriteOff" && !!row.temporary);
    input.onclick = event => event.stopPropagation();
    input.onchange = () => { update(input.checked); notify(); };
    return input;
  }
  const pcClickToEdit = () => Boolean(isPcClickToEdit?.());
  const controller = new AbortController();
  let activeCellEditor = null; // { td, finish(commit?: boolean) }

  const closeActiveCellEditor = (commit = true) => {
    const cur = activeCellEditor;
    if (!cur) return;
    activeCellEditor = null;
    try {
      cur.finish(commit);
    } catch {
      // Ignore cleanup errors if row was detached.
    }
  };

  let serverDrafts = Array.isArray(initialDrafts) ? initialDrafts.map((d) => ({ ...d })) : [];
  let performers = cachedPerformers ?? [];
  let saving = false;
  let saveError = "";
  let saveSuccess = "";
  let clipboardFeedback = null; // null | { tone: 'info'|'warn'|'error', text: string }
  let barcodeDuplicatesPrompt = null; // null | { barcode: string, items: OrderCatalogItem[] }
  let barcodeScanning = false;
  let manualScanOpen = false;
  let localSeq = 1;

  // Unified inline new rows (inserted at top of table by clicking «+ Добавить…», scanning, or pasting):
  // { localId, itemType: 'goods'|'work', productId, existsInBase, confirmedMissing, editingSearch,
  //   query, name, article, stock, quantity, price, performerId, comment, focusPending,
  //   discountPercent?, discountAmount?, discountMode?, priceFromSupplierOrder?, preserveOriginalPrice?, pastedBadge?, scannedBadge? }
  let stagedNewRows = [];

  // Mechanic updates/removals on saved server drafts
  const stagedDraftUpdates = new Map(); // rowId -> { quantity, price, comment, productId?, name?, article?, existsInBase? }
  const stagedDraftRemovals = new Set(); // rowId
  let editingDraftId = null; // saved draft id currently in inline catalog edit mode (Mechanic)

  // Admin decisions on saved server drafts
  const adminDraftDecisions = new Map(); // rowId -> { mode: 'approve'|'reject'|null, linkedProduct: {id,name,article,price}|null, quantity, price, performerId }
  const selectedDraftIds = new Set();
  let openLinkPickerRowId = null;
  let openWorkCreateTarget = null; // null | { kind: 'newRow', localId } | { kind: 'draft', rowId }

  // Committed row selection (Admin), inline editing, deletion, cancellation & restore, and paste prompt (Admin)
  const selectedCommittedKeys = { goods: new Set(), work: new Set() };
  const stagedCommittedUpdates = new Map();
  const stagedCommittedDeletions = new Map();
  const stagedCommittedCancellations = new Map(); // key -> { itemType, rowId, lineNumber, productId, name, article, quantity, origQuantity, price, reasonId, reasonName, fromReturn }
  const stagedCancelledRestores = new Map(); // lineNumber -> cancelledRow
  let returnCancelNotice = "";
  let editingCommittedKey = null;
  let pastePrompt = null; // null | { panelItemType, items, sourceNumber, loadingPrices, error }

  // Active AbortControllers & debounce timers for inline row catalog searches and transient comboboxes
  const rowSearchControls = new Map(); // localId -> { timer, abort }
  const rowUiListeners = new Map(); // localId -> AbortController
  const panelComboListeners = { goods: new Set(), work: new Set() };

  if (canEdit && documentType === "workOrder") {
    void loadPerformersOnce(controller.signal).then((items) => {
      if (controller.signal.aborted) return;
      performers = items;
      if (items.length) onStateChanged?.();
    });
  }

  if (isAdmin) {
    window.addEventListener("storage", (event) => {
      if (event.key === CLIPBOARD_STORAGE_KEY && !controller.signal.aborted) {
        onStateChanged?.();
      }
    }, { signal: controller.signal });
    window.addEventListener("aggregator-clipboard-changed", () => {
      if (!controller.signal.aborted) onStateChanged?.();
    }, { signal: controller.signal });
  }

  const cleanupRowSearch = (localId) => {
    const entry = rowSearchControls.get(localId);
    if (entry) {
      clearTimeout(entry.timer);
      entry.abort?.abort();
      rowSearchControls.delete(localId);
    }
  };

  const cleanupRowUi = (localId) => {
    const uiAbort = rowUiListeners.get(localId);
    if (uiAbort) {
      uiAbort.abort();
      rowUiListeners.delete(localId);
    }
  };

  const cleanupPanelCombos = (panelItemType) => {
    const bucket = panelComboListeners[panelItemType];
    if (!bucket) return;
    for (const abort of bucket) abort.abort();
    bucket.clear();
  };

  const cleanupAllRowSearches = () => {
    closeActiveCellEditor(false);
    for (const localId of [...rowSearchControls.keys()]) cleanupRowSearch(localId);
    for (const localId of [...rowUiListeners.keys()]) cleanupRowUi(localId);
    cleanupPanelCombos("goods");
    cleanupPanelCombos("work");
  };

  const getDraftDecision = (draft) => {
    let entry = adminDraftDecisions.get(draft.id);
    if (!entry) {
      entry = {
        mode: null,
        linkedProduct: null,
        quantity: draft.quantity,
        price: draft.price,
        performerId: draft.performerId ?? "",
        noWriteOff: Boolean(draft.noWriteOff),
        noAccounting: Boolean(draft.noAccounting),
      };
      adminDraftDecisions.set(draft.id, entry);
    }
    return entry;
  };

  const effectiveDraftExistsInBase = (draft) => {
    if (draft.existsInBase) return true;
    const decision = adminDraftDecisions.get(draft.id);
    return Boolean(decision?.linkedProduct?.id);
  };

  const effectiveDraftProductId = (draft) => {
    const decision = adminDraftDecisions.get(draft.id);
    return decision?.linkedProduct?.id || draft.productId || null;
  };

  const getValidNewRows = () => {
    if (isMechanic) {
      return stagedNewRows.filter((row) => Boolean(row.productId) || Boolean(row.name.trim()));
    }
    if (isAdmin) {
      return stagedNewRows.filter((row) => Boolean(row.productId || row.temporary));
    }
    return [];
  };

  const getIncompleteAdminRows = () => {
    if (!isAdmin) return [];
    return stagedNewRows.filter((row) => !row.productId && !row.temporary && Boolean(row.query.trim()));
  };

  const activeCommittedUpdateCount = () => {
    let count = 0;
    for (const key of stagedCommittedUpdates.keys()) {
      if (!stagedCommittedDeletions.has(key)) count += 1;
    }
    return count;
  };

  const hasItemChanges = () => {
    if (!canEdit) return false;
    if (getValidNewRows().length > 0) return true;
    if (stagedCommittedDeletions.size > 0 || activeCommittedUpdateCount() > 0) return true;
    if (stagedCommittedCancellations.size > 0 || stagedCancelledRestores.size > 0) return true;
    if (isMechanic) {
      return stagedDraftUpdates.size > 0 || stagedDraftRemovals.size > 0;
    }
    for (const draft of serverDrafts) {
      const dec = adminDraftDecisions.get(draft.id);
      if (!dec) continue;
      if (dec.mode === "approve" || dec.mode === "reject" || dec.linkedProduct) return true;
    }
    return false;
  };

  const isBatteryDirty = () => isAdmin && Boolean(getBatterySerials?.()?.isDirty?.());

  const isDirty = () => (isAdmin && Boolean(getHeaderChanges())) || hasItemChanges() || isBatteryDirty();

  const pendingSummary = () => {
    if (!isDirty()) return "";
    const parts = [];
    if (getHeaderChanges()) parts.push("реквизиты заказа");
    if (isBatteryDirty()) parts.push("серийники АКБ");
    const validNew = getValidNewRows();
    const updatedCount = activeCommittedUpdateCount();
    const deletedCount = stagedCommittedDeletions.size;
    if (isMechanic) {
      if (validNew.length) parts.push(`добавить: ${validNew.length}`);
      if (updatedCount) parts.push(`корректировки: ${updatedCount}`);
      if (deletedCount) parts.push(`на удаление: ${deletedCount}`);
      if (stagedDraftUpdates.size) parts.push(`изменить черн.: ${stagedDraftUpdates.size}`);
      if (stagedDraftRemovals.size) parts.push(`убрать черн.: ${stagedDraftRemovals.size}`);
      return `Черновики — ${parts.join(", ")}`;
    }
    let approveCount = 0;
    let rejectCount = 0;
    let linkCount = 0;
    for (const draft of serverDrafts) {
      const dec = adminDraftDecisions.get(draft.id);
      if (!dec) continue;
      if (dec.mode === "approve") approveCount += 1;
      else if (dec.mode === "reject") rejectCount += 1;
      else if (dec.linkedProduct) linkCount += 1;
    }
    if (validNew.length) parts.push(`добавить: ${validNew.length}`);
    if (updatedCount) parts.push(`изменить: ${updatedCount}`);
    if (deletedCount) parts.push(`удалить: ${deletedCount}`);
    if (stagedCommittedCancellations.size) parts.push(`отменить: ${stagedCommittedCancellations.size}`);
    if (stagedCancelledRestores.size) parts.push(`вернуть из отмены: ${stagedCancelledRestores.size}`);
    if (approveCount) parts.push(`подтвердить черновики: ${approveCount}`);
    if (rejectCount) parts.push(`отклонить: ${rejectCount}`);
    if (returnCancelNotice) {
      return `${returnCancelNotice}${parts.length ? ` (${parts.join(", ")})` : ""}`;
    }
    if (linkCount) parts.push(`привязать к базе: ${linkCount}`);
    return `Изменения — ${parts.join(", ")}`;
  };

  const willPostToOneC = () => {
    if (!isAdmin) return false;
    if (getHeaderChanges() || isBatteryDirty() || getValidNewRows().length > 0) return true;
    if (stagedCommittedDeletions.size > 0 || activeCommittedUpdateCount() > 0) return true;
    for (const draft of serverDrafts) {
      if (adminDraftDecisions.get(draft.id)?.mode === "approve") return true;
    }
    return false;
  };

  const matchPanel = (entry, panelItemType) => documentType === "order" || entry.itemType === panelItemType;

  const findServerCorrectionForRow = (panelItemType, row, fullIndex) => {
    const rowId = row?.rowId || "";
    const lineNum = row?.lineNumber || (fullIndex + 1);
    return serverDrafts.find((d) => {
      if (d.draftAction !== "edit" && d.draftAction !== "delete") return false;
      if (!matchPanel(d, panelItemType)) return false;
      if (isMechanic && stagedDraftRemovals.has(d.id)) return false;
      if (rowId && d.targetRowId && d.targetRowId === rowId) return true;
      if (!d.targetRowId && d.targetLineNumber && d.targetLineNumber === lineNum) return true;
      return false;
    }) || null;
  };

  const findCommittedRowForDraft = (draft) => {
    if (draft.draftAction !== "edit" && draft.draftAction !== "delete") return null;
    const rows = getCommittedRows();
    const list = (documentType === "order" || draft.itemType !== "work") ? (rows.goods || []) : (rows.work || []);
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      if (draft.targetRowId && r.rowId && r.rowId === draft.targetRowId) return { row: r, fullIndex: i };
      if (!draft.targetRowId && draft.targetLineNumber && (r.lineNumber === draft.targetLineNumber || i + 1 === draft.targetLineNumber)) {
        return { row: r, fullIndex: i };
      }
    }
    return null;
  };

  const tabDraftCounts = (panelItemType) => {
    let total = 0;
    let missing = 0;
    for (const draft of serverDrafts) {
      if (!matchPanel(draft, panelItemType)) continue;
      if (isMechanic && stagedDraftRemovals.has(draft.id)) continue;
      total += 1;
      if (!effectiveDraftExistsInBase(draft)) missing += 1;
    }
    if (isMechanic) {
      for (const row of stagedNewRows) {
        if (!matchPanel(row, panelItemType)) continue;
        if (!row.productId && !row.name.trim()) continue;
        total += 1;
        if (!row.existsInBase) missing += 1;
      }
      for (const [key, upd] of stagedCommittedUpdates.entries()) {
        if (stagedCommittedDeletions.has(key)) continue;
        if (matchPanel(upd, panelItemType)) total += 1;
      }
      for (const del of stagedCommittedDeletions.values()) {
        if (matchPanel(del, panelItemType)) total += 1;
      }
    }
    return { total, missing };
  };

  const hasEditableRows = (panelItemType) => {
    if (stagedNewRows.some((row) => matchPanel(row, panelItemType))) return true;
    if (serverDrafts.some((draft) => matchPanel(draft, panelItemType))) return true;
    if (canEdit && editingCommittedKey?.startsWith(`${panelItemType}:`)) return true;
    if (canEdit) {
      for (const upd of stagedCommittedUpdates.values()) {
        if (matchPanel(upd, panelItemType)) return true;
      }
    }
    return false;
  };

  const hasGoodsDiscount = () => {
    if (stagedNewRows.some((row) => matchPanel(row, "goods") && (row.discountPercent > 0 || row.discountAmount > 0))) return true;
    for (const upd of stagedCommittedUpdates.values()) {
      if (matchPanel(upd, "goods") && (upd.discountPercent > 0 || upd.discountAmount > 0)) return true;
    }
    if (isAdmin && editingCommittedKey?.startsWith("goods:")) return true;
    return false;
  };

  const clearFeedback = () => {
    saveError = "";
    saveSuccess = "";
    clipboardFeedback = null;
  };

  const notify = () => {
    onStateChanged?.();
  };

  const notifySaveBar = () => {
    if (typeof onSaveBarChanged === "function") onSaveBarChanged();
    else onStateChanged?.();
  };

  const resetChanges = () => {
    onResetHeader?.();
    taxSettings = { ...taxSettings, vat: initialVatState.vat, vatIncluded: initialVatState.vatIncluded };
    cleanupAllRowSearches();
    stagedNewRows = [];
    stagedDraftUpdates.clear();
    stagedDraftRemovals.clear();
    editingDraftId = null;
    adminDraftDecisions.clear();
    selectedDraftIds.clear();
    selectedCommittedKeys.goods.clear();
    selectedCommittedKeys.work.clear();
    stagedCommittedUpdates.clear();
    stagedCommittedDeletions.clear();
    stagedCommittedCancellations.clear();
    stagedCancelledRestores.clear();
    returnCancelNotice = "";
    editingCommittedKey = null;
    pastePrompt = null;
    barcodeDuplicatesPrompt = null;
    manualScanOpen = false;
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
    lastWorkCardMarkup = isWorkCardMarkupEnabled();
    clearFeedback();
    notify();
  };

  const syncFromServer = (nextDrafts) => {
    cleanupAllRowSearches();
    serverDrafts = Array.isArray(nextDrafts) ? nextDrafts.map((d) => ({ ...d })) : [];
    stagedNewRows = [];
    stagedDraftUpdates.clear();
    stagedDraftRemovals.clear();
    editingDraftId = null;
    adminDraftDecisions.clear();
    selectedDraftIds.clear();
    selectedCommittedKeys.goods.clear();
    selectedCommittedKeys.work.clear();
    stagedCommittedUpdates.clear();
    stagedCommittedDeletions.clear();
    stagedCommittedCancellations.clear();
    stagedCancelledRestores.clear();
    returnCancelNotice = "";
    editingCommittedKey = null;
    pastePrompt = null;
    barcodeDuplicatesPrompt = null;
    manualScanOpen = false;
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
    lastWorkCardMarkup = isWorkCardMarkupEnabled();
  };

  const recalculateStagedWorkCardMarkup = () => {
    const nextMarkup = isWorkCardMarkupEnabled();
    if (nextMarkup === lastWorkCardMarkup) return false;
    lastWorkCardMarkup = nextMarkup;
    let changed = (getCommittedRows().work || []).length > 0;
    for (const row of stagedNewRows) {
      if (row.itemType === "work" && typeof row.basePrice === "number") {
        const nextPrice = nextMarkup ? roundMoney(row.basePrice * WORK_CARD_MARKUP_FACTOR) : roundMoney(row.basePrice);
        if (row.price !== nextPrice) {
          row.price = nextPrice;
          changed = true;
        }
      }
    }
    for (const [key, patch] of stagedCommittedUpdates.entries()) {
      if (patch.itemType === "work" && typeof patch.basePrice === "number") {
        const nextPrice = nextMarkup ? roundMoney(patch.basePrice * WORK_CARD_MARKUP_FACTOR) : roundMoney(patch.basePrice);
        if (patch.price !== nextPrice) {
          patch.price = nextPrice;
          changed = true;
        }
        pruneUnchangedCommittedPatch(key);
      }
    }
    for (const draft of serverDrafts) {
      if (draft.itemType !== "work") continue;
      const dec = adminDraftDecisions.get(draft.id);
      if (dec && typeof dec.basePrice === "number") {
        const nextPrice = nextMarkup ? roundMoney(dec.basePrice * WORK_CARD_MARKUP_FACTOR) : roundMoney(dec.basePrice);
        if (dec.price !== nextPrice) {
          dec.price = nextPrice;
          changed = true;
        }
      }
      const mechPatch = stagedDraftUpdates.get(draft.id);
      if (mechPatch && typeof mechPatch.basePrice === "number") {
        const nextPrice = nextMarkup ? roundMoney(mechPatch.basePrice * WORK_CARD_MARKUP_FACTOR) : roundMoney(mechPatch.basePrice);
        if (mechPatch.price !== nextPrice) {
          mechPatch.price = nextPrice;
          changed = true;
        }
      }
    }
    return changed;
  };

  const addNewRow = (panelItemType) => {
    if (!canEdit) return;
    closeActiveCellEditor(true);
    clearFeedback();
    const itemType = documentType === "order" ? "goods" : panelItemType;
    const row = {
      localId: `row-${localSeq++}`,
      itemType,
      productId: null,
      existsInBase: false,
      confirmedMissing: false,
      editingSearch: true,
      query: "",
      name: "",
      article: "",
      stock: null,
      quantity: 1,
      price: 0,
      ...(itemType === "work" ? { basePrice: 0 } : {}),
      performerId: "",
      comment: "",
      focusPending: true,
    };
    stagedNewRows.unshift(row);
    notify();
  };

  const removeNewRow = (localId) => {
    clearFeedback();
    cleanupRowSearch(localId);
    cleanupRowUi(localId);
    if (openWorkCreateTarget?.kind === "newRow" && openWorkCreateTarget.localId === localId) {
      openWorkCreateTarget = null;
    }
    stagedNewRows = stagedNewRows.filter((row) => row.localId !== localId);
    notify();
  };

  const applyCatalogItemToRow = (row, item) => {
    clearFeedback();
    cleanupRowSearch(row.localId);
    cleanupRowUi(row.localId);
    row.productId = item.id;
    row.temporary = false;
    row.existsInBase = true;
    row.confirmedMissing = false;
    getBatterySerials?.()?.setSelectedProduct?.(item.id || "");
    row.editingSearch = false;
    row.name = item.name;
    row.query = item.name;
    row.article = item.article || "";
    row.stock = typeof item.stock === "number" ? item.stock : null;
    const rawPrice = Number(item.price) || 0;
    if (row.itemType === "work") {
      row.basePrice = rawPrice;
      row.price = applyWorkCardMarkup(rawPrice);
      row.focusCellKey = "performer";
    } else {
      row.price = rawPrice;
    }
    if (openWorkCreateTarget?.kind === "newRow" && openWorkCreateTarget.localId === row.localId) {
      openWorkCreateTarget = null;
    }
    notify();
  };

  const applyMissingCustomToRow = (row, rawText) => {
    const clean = String(rawText ?? "").trim();
    if (!clean) return;
    clearFeedback();
    cleanupRowSearch(row.localId);
    row.productId = null;
    row.existsInBase = false;
    row.confirmedMissing = true;
    row.editingSearch = false;
    row.name = clean;
    row.query = clean;
    row.article = "";
    row.stock = null;
    row.price = 0;
    if (row.itemType === "work") {
      row.basePrice = 0;
      row.focusCellKey = "performer";
    }
    notify();
  };

  const linkDraftToProduct = (draft, product, autoApprove = true) => {
    clearFeedback();
    const dec = getDraftDecision(draft);
    dec.linkedProduct = {
      id: product.id,
      name: product.name || draft.name,
      article: product.article || "",
      price: typeof product.price === "number" ? product.price : dec.price,
    };
    if (dec.price === 0 && typeof product.price === "number" && product.price > 0) {
      if (draft.itemType === "work") {
        dec.basePrice = product.price;
        dec.price = applyWorkCardMarkup(product.price);
      } else {
        dec.price = product.price;
      }
    }
    if (autoApprove) {
      dec.mode = "approve";
      selectedDraftIds.add(draft.id);
    }
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
    notify();
  };

  const performerNameById = (id, fallbackName = "") => {
    if (!id) return "";
    const found = performers.find((p) => p.id === id);
    return found ? found.name : fallbackName;
  };

  const buildPerformerCombobox = (selectedId, onChange, { panelItemType = "work", disabled = false, fallbackName = "" } = {}) => {
    const wrap = el("div", undefined, "order-performer-combo");
    const input = el("input", undefined, "order-edit-input order-performer-combo__input");
    input.type = "text";
    input.autocomplete = "off";
    input.placeholder = panelItemType === "goods" ? "Выберите механика" : "Выберите исполнителя";
    input.dataset.orderPerformerInput = "true";
    input.setAttribute("aria-label", panelItemType === "goods" ? "Механик" : "Исполнитель работы");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
    input.disabled = disabled;

    let currentId = selectedId || "";
    let committedText = performerNameById(currentId, fallbackName);
    input.value = committedText;
    const syncEmptyRequired = () => {
      input.classList.toggle("dg-required-empty", !disabled && panelItemType === "work" && !currentId && !committedText);
    };
    syncEmptyRequired();

    const dropdown = el("div", undefined, "order-composer__dropdown order-performer-combo__dropdown");
    dropdown.setAttribute("role", "listbox");
    dropdown.hidden = true;

    let open = false;
    let activeIndex = -1;
    let filtered = [];

    const computeOptions = (rawQuery) => {
      const q = String(rawQuery ?? "").trim().toLocaleLowerCase("ru-RU");
      const words = q ? q.split(/\s+/).filter(Boolean) : [];
      const allowEmptyOption = panelItemType === "goods";
      const defaultLabel = "Не распределён";
      const defaultMatches = allowEmptyOption
        && (!words.length || words.every((w) => defaultLabel.toLocaleLowerCase("ru-RU").includes(w)));
      const defaultOpt = defaultMatches ? { id: "", name: defaultLabel, isDefault: true, isRecent: false, isLastUsed: false } : null;

      const recentIds = getRecentPerformerIds();
      const recentRank = new Map(recentIds.map((id, idx) => [id, idx]));
      const recentOpts = [];
      const otherOpts = [];

      for (const perf of performers) {
        const lower = perf.name.toLocaleLowerCase("ru-RU");
        if (!words.length || words.every((w) => lower.includes(w))) {
          const rank = recentRank.get(perf.id);
          if (rank !== undefined) {
            recentOpts.push({ id: perf.id, name: perf.name, isDefault: false, isRecent: true, isLastUsed: rank === 0, rank });
          } else {
            otherOpts.push({ id: perf.id, name: perf.name, isDefault: false, isRecent: false, isLastUsed: false });
          }
        }
      }
      recentOpts.sort((a, b) => a.rank - b.rank);

      const opts = [...recentOpts];
      if (defaultOpt) opts.push(defaultOpt);
      opts.push(...otherOpts);
      return opts;
    };

    const commitOption = (opt) => {
      currentId = opt.id;
      committedText = opt.isDefault ? "" : opt.name;
      if (currentId) rememberRecentPerformer(currentId);
      input.value = committedText;
      open = false;
      activeIndex = -1;
      syncEmptyRequired();
      renderList();
      onChange(currentId, committedText);
    };

    const closeWithoutCommit = () => {
      if (!open) return;
      open = false;
      activeIndex = -1;
      input.value = committedText;
      syncEmptyRequired();
      renderList();
    };

    const buildOptionButton = (opt, idx) => {
      const btn = el("button", undefined, "order-performer-combo__option");
      btn.type = "button";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(opt.id === currentId));
      if (idx === activeIndex) btn.classList.add("is-active");
      if (opt.id === currentId) btn.classList.add("is-selected");
      if (opt.isDefault) btn.classList.add("is-default");
      if (opt.isRecent) btn.classList.add("is-recent");
      btn.append(el("span", opt.name, "order-performer-combo__name"));
      if (opt.isLastUsed) {
        btn.append(el("span", "Последний", "order-performer-combo__badge"));
      } else if (opt.isRecent) {
        btn.append(el("span", "Недавний", "order-performer-combo__badge is-muted"));
      }
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => commitOption(opt));
      return btn;
    };

    const renderList = () => {
      dropdown.hidden = !open;
      input.setAttribute("aria-expanded", String(open));
      if (!open) {
        dropdown.replaceChildren();
        return;
      }
      const queryText = input.value === committedText && activeIndex === -1 ? "" : input.value;
      filtered = computeOptions(queryText);
      const frag = document.createDocumentFragment();
      if (!filtered.length) {
        frag.append(el("div", "Сотрудники не найдены", "order-composer__status"));
      } else {
        filtered.forEach((opt, idx) => {
          frag.append(buildOptionButton(opt, idx));
        });
      }
      dropdown.replaceChildren(frag);
      const anchorEl = wrap.closest("td, th") || wrap;
      const anchorWidth = Math.round(anchorEl.getBoundingClientRect().width) || 240;
      positionFloatingDropdown(dropdown, anchorEl, {
        minWidth: Math.max(240, anchorWidth),
        maxWidth: Math.max(anchorWidth, window.innerWidth - 16),
        preferredMaxHeight: 280,
      });
    };

    input.addEventListener("focus", () => {
      if (disabled) return;
      open = true;
      activeIndex = panelItemType === "work" && !currentId ? 0 : -1;
      renderList();
      if (input.value) input.select();
    });

    input.addEventListener("click", () => {
      if (disabled) return;
      if (!open) {
        open = true;
        activeIndex = panelItemType === "work" && !currentId ? 0 : -1;
        renderList();
      }
    });

    input.addEventListener("input", () => {
      if (disabled) return;
      open = true;
      activeIndex = 0;
      if (panelItemType === "goods" && input.value.trim() === "" && currentId !== "") {
        currentId = "";
        committedText = "";
        onChange("", "");
      }
      filtered = computeOptions(input.value);
      const frag = document.createDocumentFragment();
      if (!filtered.length) {
        frag.append(el("div", "Сотрудники не найдены", "order-composer__status"));
      } else {
        filtered.forEach((opt, idx) => {
          frag.append(buildOptionButton(opt, idx));
        });
      }
      dropdown.hidden = false;
      input.setAttribute("aria-expanded", "true");
      dropdown.replaceChildren(frag);
      const anchorEl = wrap.closest("td, th") || wrap;
      const anchorWidth = Math.round(anchorEl.getBoundingClientRect().width) || 240;
      positionFloatingDropdown(dropdown, anchorEl, {
        minWidth: Math.max(240, anchorWidth),
        maxWidth: Math.max(anchorWidth, window.innerWidth - 16),
        preferredMaxHeight: 280,
      });
    });

    input.addEventListener("keydown", (event) => {
      if (disabled) return;
      if (event.key === "Escape") {
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          closeWithoutCommit();
        }
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (!open) {
          open = true;
          activeIndex = 0;
        } else if (filtered.length) {
          activeIndex = (activeIndex + 1) % filtered.length;
        }
        const options = computeOptions(input.value === committedText && activeIndex <= 0 ? "" : input.value);
        filtered = options;
        dropdown.hidden = false;
        input.setAttribute("aria-expanded", "true");
        const frag = document.createDocumentFragment();
        filtered.forEach((opt, idx) => {
          frag.append(buildOptionButton(opt, idx));
        });
        dropdown.replaceChildren(frag);
        dropdown.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        if (open && filtered.length) {
          activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
          const btns = dropdown.querySelectorAll(".order-performer-combo__option");
          btns.forEach((b, idx) => b.classList.toggle("is-active", idx === activeIndex));
          btns[activeIndex]?.scrollIntoView({ block: "nearest" });
        }
      } else if (event.key === "Enter") {
        if (open && filtered.length) {
          event.preventDefault();
          const target = filtered[activeIndex >= 0 && activeIndex < filtered.length ? activeIndex : 0];
          if (target) commitOption(target);
        }
      }
    });

    const comboAbort = new AbortController();
    panelComboListeners[panelItemType]?.add(comboAbort);
    const comboSignal = AbortSignal.any([controller.signal, comboAbort.signal]);

    const syncDropdownPos = () => {
      if (open && !dropdown.hidden) {
        const anchorEl = wrap.closest("td, th") || wrap;
        const anchorWidth = Math.round(anchorEl.getBoundingClientRect().width) || 240;
        positionFloatingDropdown(dropdown, anchorEl, {
          minWidth: Math.max(240, anchorWidth),
          maxWidth: Math.max(anchorWidth, window.innerWidth - 16),
          preferredMaxHeight: 280,
        });
      }
    };
    window.addEventListener("scroll", syncDropdownPos, { capture: true, passive: true, signal: comboSignal });
    window.addEventListener("resize", syncDropdownPos, { passive: true, signal: comboSignal });

    document.addEventListener("pointerdown", (event) => {
      if (!open) return;
      if (wrap.contains(event.target)) return;
      closeWithoutCommit();
    }, { capture: true, signal: comboSignal });

    document.addEventListener("focusin", (event) => {
      if (!open) return;
      if (wrap.contains(event.target)) return;
      closeWithoutCommit();
    }, { capture: true, signal: comboSignal });

    document.addEventListener("keydown", (event) => {
      if (!open || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      closeWithoutCommit();
    }, { capture: true, signal: comboSignal });

    wrap.append(input, dropdown);
    return wrap;
  };

  // --- Inline Create Work Mini-Form (Admin only) ---
  const buildCreateWorkForm = ({ initialName = "", initialPrice = "", onCreated, onCancel }) => {
    const form = el("form", undefined, "order-create-work-form");
    form.noValidate = true;

    const head = el("div", undefined, "order-create-work-form__head");
    head.append(el("strong", "Новая работа в 1С"));
    const cancelTop = el("button", "Отмена", "order-edit-btn order-edit-btn--ghost");
    cancelTop.type = "button";
    cancelTop.addEventListener("click", onCancel);
    head.append(cancelTop);

    const fields = el("div", undefined, "order-create-work-form__fields");
    const nameInput = el("input", undefined, "order-edit-input order-create-work-form__name");
    nameInput.type = "text";
    nameInput.placeholder = "Наименование работы или услуги";
    nameInput.maxLength = 150;
    nameInput.value = initialName;
    nameInput.required = true;

    const priceInput = el("input", undefined, "order-edit-input order-create-work-form__price");
    priceInput.type = "number";
    priceInput.step = "0.01";
    priceInput.min = "0";
    priceInput.placeholder = "Цена, ₽";
    priceInput.value = initialPrice > 0 ? String(initialPrice) : "";

    const submitBtn = el("button", "Создать в 1С", "order-edit-btn order-edit-btn--primary");
    submitBtn.type = "submit";

    const feedback = el("p", "", "order-create-work-form__feedback");
    feedback.hidden = true;

    fields.append(nameInput, priceInput, submitBtn);
    form.append(head, fields, feedback);

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = nameInput.value.trim();
      if (!name) {
        feedback.textContent = "Укажите наименование работы.";
        feedback.dataset.tone = "error";
        feedback.hidden = false;
        nameInput.focus();
        return;
      }
      const price = priceInput.value.trim() ? parseNonNegativeMoney(priceInput.value, 0) : undefined;
      submitBtn.disabled = true;
      submitBtn.textContent = "Создаём…";
      feedback.hidden = true;
      try {
        const res = await fetch("/api/repairs/works", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, ...(price !== undefined ? { price } : {}) }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (res.status === 409 && payload?.existing?.id) {
          feedback.replaceChildren(
            el("span", payload.message || `Работа «${payload.existing.name}» уже есть в 1С. `),
          );
          const useExistingBtn = el("button", "Использовать существующую", "order-edit-btn order-edit-btn--secondary");
          useExistingBtn.type = "button";
          useExistingBtn.addEventListener("click", () => onCreated(payload.existing));
          feedback.append(useExistingBtn);
          feedback.dataset.tone = "warn";
          feedback.hidden = false;
          return;
        }
        if (!res.ok || !payload?.work?.id) {
          throw new Error(payload?.message || "Не удалось создать работу в 1С.");
        }
        onCreated(payload.work);
      } catch (error) {
        if (error?.name === "AbortError") return;
        feedback.textContent = error instanceof Error ? error.message : "Ошибка при создании работы.";
        feedback.dataset.tone = "error";
        feedback.hidden = false;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Создать в 1С";
      }
    });

    queueMicrotask(() => nameInput.focus());
    return form;
  };

  // --- Inline Link Picker (Admin linking a missing light-red draft to an existing 1C item) ---
  const buildInlineLinkPicker = (draft) => {
    const box = el("div", undefined, "order-draft-link-picker");
    const row = el("div", undefined, "order-draft-link-picker__row");
    const input = el("input", undefined, "order-edit-input");
    input.type = "search";
    input.placeholder = draft.itemType === "work" ? "Найти существующую работу в 1С…" : "Найти существующий товар в 1С…";
    input.value = draft.name;

    const closeBtn = el("button", "Скрыть", "order-edit-btn order-edit-btn--ghost");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => {
      openLinkPickerRowId = null;
      notify();
    });
    row.append(input, closeBtn);

    const list = el("div", undefined, "order-draft-link-picker__list");
    box.append(row, list);

    let timer = null;
    let pickerAbort = null;

    const run = async (q) => {
      if (q.length < 2) {
        list.replaceChildren(el("div", "Введите минимум 2 символа для поиска.", "order-composer__status"));
        return;
      }
      pickerAbort?.abort();
      const abort = new AbortController();
      pickerAbort = abort;
      list.replaceChildren(el("div", "Поиск в 1С…", "order-composer__status"));
      try {
        const params = new URLSearchParams({ documentId, itemType: draft.itemType, query: q });
        const res = await fetch(`/api/repairs/catalog-search?${params.toString()}`, {
          cache: "no-store",
          signal: AbortSignal.any([abort.signal, controller.signal, AbortSignal.timeout(20_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (abort !== pickerAbort || controller.signal.aborted) return;
        if (!res.ok || !Array.isArray(payload?.items)) throw new Error(payload?.message || "Ошибка поиска");
        if (!payload.items.length) {
          list.replaceChildren(el("div", "Ничего не найдено в базе 1С.", "order-composer__status"));
          if (draft.itemType === "goods" && canCreateCatalogNomenclature) {
            const createAction = createPickerCreateProductAction({
              query: q,
              trigger: input,
              onPick: (created) => linkDraftToProduct(draft, created, true),
            });
            if (createAction) list.append(createAction);
          }
          return;
        }
        const sorted = sortCatalogItemsInStockFirst(payload.items, draft.itemType);
        const frag = document.createDocumentFragment();
        for (const item of sorted) {
          const btn = el("button", undefined, "order-composer__option");
          btn.type = "button";
          const main = el("span", undefined, "order-composer__option-main");
          main.append(el("span", item.name, "order-composer__option-name"));
          if (!hideArticles && item.article) main.append(el("span", `Арт. ${item.article}`, "order-composer__option-meta"));
          const right = el("span", undefined, "order-composer__option-right");
          if (draft.itemType === "goods" && typeof item.stock === "number") {
            right.append(el(
              "span",
              item.stock > 0 ? `Ост.: ${numberFmt.format(item.stock)}` : "Нет",
              item.stock > 0 ? "order-composer__stock order-composer__stock--in" : "order-composer__stock order-composer__stock--out",
            ));
          }
          right.append(el("span", moneyFmt.format(item.price || 0), "order-composer__price"));
          btn.append(main, right);
          btn.addEventListener("click", () => linkDraftToProduct(draft, item, true));
          frag.append(btn);
        }
        if (draft.itemType === "goods" && canCreateCatalogNomenclature) {
          const createAction = createPickerCreateProductAction({
            query: q,
            trigger: input,
            onPick: (created) => linkDraftToProduct(draft, created, true),
          });
          if (createAction) frag.append(createAction);
        }
        list.replaceChildren(frag);
      } catch (err) {
        if (err?.name === "AbortError") return;
        list.replaceChildren(el("div", err instanceof Error ? err.message : "Ошибка поиска", "order-composer__status order-composer__status--error"));
      }
    };

    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(input.value.trim()), 220);
    });
    queueMicrotask(() => {
      input.focus();
      if (input.value.trim().length >= 2) void run(input.value.trim());
    });
    return box;
  };

  // --- Inline catalog search control inside a table row (new row or mechanic editing saved draft) ---
  const buildRowCatalogSearch = (row, tr, { onPickCatalog, onPickTemporary, onPickMissing, onQueryInput, showTypeSwitch = true } = {}) => {
    const container = el("div", undefined, "order-inline-search-cell");

    if (showTypeSwitch && documentType === "order") {
      const typeSwitch = el("div", undefined, "order-inline-type-switch");
      typeSwitch.setAttribute("role", "group");
      typeSwitch.setAttribute("aria-label", "Тип позиции");
      for (const [val, lbl] of [["goods", "Товар"], ["work", "Услуга"]]) {
        const b = el("button", lbl, "order-inline-type-btn");
        b.type = "button";
        b.setAttribute("aria-pressed", String(row.itemType === val));
        b.addEventListener("click", () => {
          if (row.itemType === val) return;
          cleanupRowSearch(row.localId);
          row.itemType = val;
          row.temporary = row.noWriteOff = row.noAccounting = false;
          row.productId = null;
          row.existsInBase = false;
          row.confirmedMissing = false;
          row.focusPending = true;
          notify();
        });
        typeSwitch.append(b);
      }
      container.append(typeSwitch);
    }

    const isPc = pcClickToEdit();
    const searchWrap = el("div", undefined, "order-inline-search-wrap");
    const input = el("input", undefined, isPc ? "order-inline-search-input dg-cell-input dg-cell-input--name" : "order-inline-search-input");
    input.type = "search";
    input.autocomplete = "off";
    input.value = row.query;
    input.dataset.orderRowSearch = row.itemType;
    input.placeholder = row.itemType === "work"
      ? "Введите работу или услугу из 1С…"
      : "Введите товар по названию или артикулу…";
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");

    const dropdown = el("div", undefined, isPc
      ? "doc-choices order-composer__dropdown order-inline-search-dropdown"
      : "order-composer__dropdown order-inline-search-dropdown");
    dropdown.setAttribute("role", "listbox");
    dropdown.hidden = true;

    let results = [];
    let loading = false;
    let errorMsg = "";
    let open = false;
    let activeIndex = -1;
    let searchedQuery = null;

    const handlePickCatalog = (item) => {
      open = false;
      if (onPickCatalog) onPickCatalog(item);
      else applyCatalogItemToRow(row, item);
    };

    const handlePickMissing = (rawText) => {
      open = false;
      if (onPickMissing) onPickMissing(rawText);
      else applyMissingCustomToRow(row, rawText);
    };

    const renderDropdown = () => {
      const q = row.query.trim();
      const allowEmptyAdminMenu = isPc && isAdmin && (row.itemType === "work" ? allowWorkPriceEdit : canCreateCatalogNomenclature);
      const shouldShow = open && (loading || errorMsg || results.length > 0 || q.length >= 2 || allowEmptyAdminMenu);
      dropdown.hidden = !shouldShow;
      input.setAttribute("aria-expanded", String(shouldShow));
      if (!shouldShow) {
        dropdown.replaceChildren();
        return;
      }
      const frag = document.createDocumentFragment();
      if (loading) {
        frag.append(el("div", "Поиск в 1С…", "order-composer__status"));
      } else if (errorMsg) {
        frag.append(el("div", errorMsg, "order-composer__status order-composer__status--error"));
      } else if (q.length < 2) {
        frag.append(el("div", "Введите от 2 символов для поиска в каталоге 1С…", "order-composer__status"));
      } else if (results.length === 0 && q.length >= 2) {
        frag.append(el("div", "В каталоге 1С ничего не найдено.", "order-composer__status"));
      } else {
        results.forEach((item, idx) => {
          const opt = el("button", undefined, "order-composer__option");
          opt.type = "button";
          opt.setAttribute("role", "option");
          opt.setAttribute("aria-selected", String(idx === activeIndex));
          if (idx === activeIndex) opt.classList.add("is-active");

          const main = el("span", undefined, "order-composer__option-main");
          main.append(el("span", item.name, "order-composer__option-name"));
          const subParts = [];
          if (!hideArticles && item.article) subParts.push(`Арт. ${item.article}`);
          if (item.brand) subParts.push(item.brand);
          if (subParts.length) main.append(el("span", subParts.join(" · "), "order-composer__option-meta"));

          const right = el("span", undefined, "order-composer__option-right");
          if (row.itemType === "goods" && typeof item.stock === "number") {
            right.append(el(
              "span",
              item.stock > 0 ? `Ост.: ${numberFmt.format(item.stock)}` : "Нет",
              item.stock > 0 ? "order-composer__stock order-composer__stock--in" : "order-composer__stock order-composer__stock--out",
            ));
          }
          right.append(el("span", moneyFmt.format(item.price || 0), "order-composer__price"));

          opt.append(main, right);
          opt.addEventListener("mousedown", (e) => e.preventDefault());
          opt.addEventListener("click", () => handlePickCatalog(item));
          frag.append(opt);
        });
      }

      if (!loading && (q.length >= 2 || allowEmptyAdminMenu)) {
        const footerWrap = el("div", undefined, "order-composer__footer-actions");
        if (isMechanic && q.length >= 2) {
          const customBtn = el("button", undefined, "order-composer__custom-btn order-composer__custom-btn--missing");
          customBtn.type = "button";
          customBtn.dataset.orderAddMissing = row.itemType;
          customBtn.append(
            el("span", `+ Добавить «${q}» как черновик`, "order-composer__custom-title"),
            el("span", "Нет в базе 1С — выделится светло-красным для администратора", "order-composer__custom-hint"),
          );
          customBtn.addEventListener("mousedown", (e) => e.preventDefault());
          customBtn.addEventListener("click", () => handlePickMissing(row.query));
          footerWrap.append(customBtn);
        } else if (isAdmin) {
          if (row.itemType === "goods") {
            if (allowTemporaryGoods && (!onPickCatalog || typeof onPickTemporary === "function") && q.length >= 2 && q.length <= 150) {
              const temporary = el(
                "button",
                undefined,
                isPc ? "dg-picker-create-btn dg-picker-create-btn--temporary" : "order-composer__custom-btn order-composer__custom-btn--temporary",
              );
              temporary.type = "button";
              temporary.dataset.orderTemporary = "true";
              temporary.append(
                el("span", `Создать временный товар «${q}»`, isPc ? "dg-picker-create-btn__title" : "order-composer__custom-title"),
                el("span", "Разовая позиция без карточки в 1С · Не списывать", isPc ? "dg-picker-create-btn__hint" : "order-composer__custom-hint"),
              );
              temporary.onmousedown = event => event.preventDefault();
              temporary.onclick = () => {
                if (typeof onPickTemporary === "function") {
                  open = false;
                  renderDropdown();
                  onPickTemporary(q);
                  return;
                }
                row.temporary = true;
                row.noWriteOff = true;
                handlePickMissing(q);
              };
              footerWrap.append(temporary);
            }
            if (canCreateCatalogNomenclature) {
              const createAction = createPickerCreateProductAction({
                query: q,
                trigger: input,
                onBeforeOpen: () => {
                  open = false;
                  renderDropdown();
                },
                onPick: (created) => handlePickCatalog(created),
              });
              if (createAction) footerWrap.append(createAction);
            }
          } else if (allowWorkPriceEdit) {
            const createBtn = el("button", undefined, isPc ? "dg-picker-create-btn" : "order-composer__custom-btn");
            createBtn.type = "button";
            createBtn.append(
              el("span", q ? `+ Создать работу «${q}» в 1С` : "+ Создать новую работу в 1С", isPc ? "dg-picker-create-btn__title" : "order-composer__custom-title"),
              el("span", "Создать услугу/работу в 1С и подставить в эту строку", isPc ? "dg-picker-create-btn__hint" : "order-composer__custom-hint"),
            );
            createBtn.addEventListener("mousedown", (e) => e.preventDefault());
            createBtn.addEventListener("click", () => {
              open = false;
              openWorkCreateTarget = { kind: "newRow", localId: row.localId, initialName: row.query.trim() };
              notify();
            });
            footerWrap.append(createBtn);
          }
        }
        if (footerWrap.childElementCount > 0) frag.append(footerWrap);
      }

      dropdown.replaceChildren(frag);
      positionFloatingDropdown(dropdown, searchWrap, { minWidth: 420, maxWidth: 620, preferredMaxHeight: 320 });
    };

    const triggerSearch = async (queryText) => {
      cleanupRowSearch(row.localId);
      searchedQuery = queryText;
      const abort = new AbortController();
      rowSearchControls.set(row.localId, { timer: null, abort });
      loading = true;
      errorMsg = "";
      activeIndex = -1;
      open = true;
      renderDropdown();
      try {
        const params = new URLSearchParams({
          documentId,
          itemType: row.itemType,
          query: queryText,
        });
        const res = await fetch(`/api/repairs/catalog-search?${params.toString()}`, {
          cache: "no-store",
          signal: AbortSignal.any([abort.signal, controller.signal, AbortSignal.timeout(25_000)]),
        });
        const payload = await res.json().catch(() => null);
        const currentCtrl = rowSearchControls.get(row.localId);
        if (!currentCtrl || currentCtrl.abort !== abort || controller.signal.aborted) return;
        if (!res.ok || !Array.isArray(payload?.items)) {
          throw new Error(payload?.message || "Не удалось выполнить поиск в 1С.");
        }
        results = sortCatalogItemsInStockFirst(payload.items, row.itemType);
      } catch (error) {
        const currentCtrl = rowSearchControls.get(row.localId);
        if (error?.name === "AbortError" || !currentCtrl || currentCtrl.abort !== abort) return;
        errorMsg = error instanceof Error ? error.message : "Ошибка поиска в 1С.";
        results = [];
      } finally {
        const currentCtrl = rowSearchControls.get(row.localId);
        if (currentCtrl && currentCtrl.abort === abort) {
          loading = false;
          renderDropdown();
        }
      }
    };

    input.addEventListener("input", () => {
      row.query = input.value;
      const q = row.query.trim();
      if (onQueryInput) {
        onQueryInput(q);
      } else if (isMechanic) {
        row.name = q;
        row.productId = null;
        row.existsInBase = false;
        tr.classList.toggle("is-missing", q.length >= 2);
      }
      clearFeedback();
      notifySaveBar();

      cleanupRowSearch(row.localId);
      searchedQuery = null;
      if (q.length < 2) {
        loading = false;
        results = [];
        errorMsg = "";
        open = isPc && isAdmin;
        renderDropdown();
        return;
      }
      open = true;
      loading = true;
      renderDropdown();
      const timer = setTimeout(() => {
        void triggerSearch(q);
      }, 220);
      rowSearchControls.set(row.localId, { timer, abort: null });
    });

    input.addEventListener("focus", () => {
      const q = row.query.trim();
      if (q.length >= 2) {
        if (searchedQuery !== q && !loading) {
          void triggerSearch(q);
        } else {
          open = true;
          renderDropdown();
        }
      } else if (isPc && isAdmin) {
        open = true;
        renderDropdown();
      }
    });

    // Keep dropdown open while dragging/clicking its scrollbar or interacting inside searchWrap.
    // Close deterministically on outside pointerdown, focus moving outside searchWrap (Tab), or Escape.
    cleanupRowUi(row.localId);
    const uiAbort = new AbortController();
    rowUiListeners.set(row.localId, uiAbort);
    const uiSignal = AbortSignal.any([controller.signal, uiAbort.signal]);

    const syncDropdownPos = () => {
      if (open && !dropdown.hidden) {
        positionFloatingDropdown(dropdown, searchWrap, { minWidth: 420, maxWidth: 620, preferredMaxHeight: 320 });
      }
    };
    window.addEventListener("scroll", syncDropdownPos, { capture: true, passive: true, signal: uiSignal });
    window.addEventListener("resize", syncDropdownPos, { passive: true, signal: uiSignal });

    document.addEventListener("pointerdown", (event) => {
      if (!open) return;
      if (searchWrap.contains(event.target)) return;
      open = false;
      renderDropdown();
    }, { capture: true, signal: uiSignal });

    document.addEventListener("focusin", (event) => {
      if (!open) return;
      if (searchWrap.contains(event.target)) return;
      open = false;
      renderDropdown();
    }, { capture: true, signal: uiSignal });

    document.addEventListener("keydown", (event) => {
      if (!open || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      open = false;
      renderDropdown();
    }, { capture: true, signal: uiSignal });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          open = false;
          renderDropdown();
        }
        return;
      }
      if (!open) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (results.length) {
          activeIndex = (activeIndex + 1) % results.length;
          renderDropdown();
        }
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        if (results.length) {
          activeIndex = (activeIndex - 1 + results.length) % results.length;
          renderDropdown();
        }
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (activeIndex >= 0 && results[activeIndex]) {
          handlePickCatalog(results[activeIndex]);
        }
      }
    });

    searchWrap.append(input, dropdown);

    const inputRow = el("div", undefined, "order-inline-search-row");
    inputRow.append(searchWrap);

    let missingIconBtn = null;
    if (!isPc && isAdmin && row.itemType === "work") {
      const quickWorkBtn = el("button", "+", "order-inline-icon-btn order-inline-icon-btn--create");
      quickWorkBtn.type = "button";
      quickWorkBtn.dataset.orderRowCreate = "work";
      quickWorkBtn.title = "Создать новую работу в 1С";
      quickWorkBtn.setAttribute("aria-label", "Создать новую работу в 1С");
      quickWorkBtn.addEventListener("mousedown", (e) => e.preventDefault());
      quickWorkBtn.addEventListener("click", () => {
        open = false;
        openWorkCreateTarget = { kind: "newRow", localId: row.localId, initialName: row.query.trim() };
        notify();
      });
      inputRow.append(quickWorkBtn);
    } else if (!isPc && isAdmin && row.itemType === "goods") {
      const quickGoodBtn = el("button", "+", "order-inline-icon-btn order-inline-icon-btn--create");
      quickGoodBtn.type = "button";
      quickGoodBtn.dataset.orderRowCreate = "goods";
      quickGoodBtn.title = "Создать новый товар в 1С";
      quickGoodBtn.setAttribute("aria-label", "Создать новый товар в 1С");
      quickGoodBtn.addEventListener("mousedown", (e) => e.preventDefault());
      quickGoodBtn.addEventListener("click", () => {
        open = false;
        renderDropdown();
        openCreateNomenclatureDialog({
          initialName: row.query.trim(),
          trigger: quickGoodBtn,
          onCreated(product) {
            handlePickCatalog({
              id: product.id,
              name: product.name,
              article: product.article || "",
              price: 0,
              stock: 0,
            });
          },
          onOpenExisting(existing) {
            handlePickCatalog({
              id: existing.id,
              name: existing.name,
              article: existing.article || "",
              price: 0,
              stock: 0,
            });
          },
        });
      });
      inputRow.append(quickGoodBtn);
    } else if (!isPc && isMechanic) {
      missingIconBtn = el("button", "+", "order-inline-icon-btn order-inline-icon-btn--missing");
      missingIconBtn.type = "button";
      missingIconBtn.dataset.orderRowAddMissing = row.itemType;
      const syncMissingBtn = () => {
        const ready = row.query.trim().length >= 2;
        missingIconBtn.disabled = !ready;
        missingIconBtn.title = ready
          ? `Добавить «${row.query.trim()}» как черновик (нет в базе 1С)`
          : "Введите от 2 символов, чтобы добавить позицию без каталога 1С";
      };
      missingIconBtn.setAttribute("aria-label", "Добавить как черновик (нет в базе 1С)");
      syncMissingBtn();
      missingIconBtn.addEventListener("mousedown", (e) => e.preventDefault());
      missingIconBtn.addEventListener("click", () => {
        if (row.query.trim().length < 2) return;
        handlePickMissing(row.query);
      });
      input.addEventListener("input", syncMissingBtn);
      inputRow.append(missingIconBtn);
    }

    container.append(inputRow);

    if (row.focusPending) {
      row.focusPending = false;
      queueMicrotask(() => input.focus());
    }

    return container;
  };

  // --- Helper to build a table cell with mobile label ---
  const buildCell = (col, index, content, { hideEmptyOnMobile = false } = {}) => {
    const isNameCol = col.key === "name";
    const cell = el(isNameCol ? "th" : "td", undefined, col.className);
    cell.setAttribute("role", isNameCol ? "rowheader" : "cell");
    if (isNameCol) {
      cell.scope = "row";
      cell.classList.add("repair-order-line-name");
    } else {
      const mobile = el("span", col.label, "repair-order-cell-label");
      mobile.setAttribute("aria-hidden", "true");
      cell.append(mobile);
    }
    if (hideEmptyOnMobile && (!content || content === missingDash)) {
      cell.classList.add("repair-order-desktop-only");
    }
    cell.append(content ?? missingDash);
    return cell;
  };

  // --- Admin Bulk Drafts Ribbon (compact bar above table when admin has saved drafts) ---
  const buildDraftsBulkBar = (panelItemType) => {
    if (!isAdmin) return null;
    const panelServerDrafts = serverDrafts.filter((d) => matchPanel(d, panelItemType));
    if (!panelServerDrafts.length) return null;

    const bar = el("div", undefined, "order-drafts-bulk-bar");
    const info = el("div", undefined, "order-drafts-bulk-bar__info");
    info.append(el("span", `Черновики (${panelServerDrafts.length})`, "order-drafts-bulk-bar__title"));
    const missingCount = panelServerDrafts.filter((d) => !effectiveDraftExistsInBase(d)).length;
    if (missingCount > 0) {
      info.append(el("span", `Нет в базе 1С: ${missingCount}`, "order-draft-badge order-draft-badge--missing"));
    }

    const actions = el("div", undefined, "order-drafts-bulk-bar__actions");
    const readyDrafts = panelServerDrafts.filter((d) => effectiveDraftExistsInBase(d));
    const allReadySelected = readyDrafts.length > 0 && readyDrafts.every((d) => selectedDraftIds.has(d.id));

    const selectAllLabel = el("label", undefined, "order-draft-check-all");
    const selectAll = document.createElement("input");
    selectAll.type = "checkbox";
    selectAll.checked = allReadySelected;
    selectAll.disabled = readyDrafts.length === 0;
    selectAll.addEventListener("change", () => {
      if (selectAll.checked) {
        for (const d of readyDrafts) selectedDraftIds.add(d.id);
      } else {
        for (const d of panelServerDrafts) selectedDraftIds.delete(d.id);
      }
      notify();
    });
    selectAllLabel.append(selectAll, el("span", "Выбрать готовые"));

    const selectedInPanel = panelServerDrafts.filter((d) => selectedDraftIds.has(d.id));
    const approveSelectedBtn = el("button", "Подтвердить выбранные", "order-edit-btn order-edit-btn--confirm order-edit-btn--sm");
    approveSelectedBtn.type = "button";
    approveSelectedBtn.disabled = !selectedInPanel.some((d) => effectiveDraftExistsInBase(d));
    approveSelectedBtn.addEventListener("click", () => {
      clearFeedback();
      for (const d of selectedInPanel) {
        if (!effectiveDraftExistsInBase(d)) continue;
        getDraftDecision(d).mode = "approve";
      }
      notify();
    });

    const rejectSelectedBtn = el("button", "Отклонить выбранные", "order-edit-btn order-edit-btn--danger order-edit-btn--sm");
    rejectSelectedBtn.type = "button";
    rejectSelectedBtn.disabled = selectedInPanel.length === 0;
    rejectSelectedBtn.addEventListener("click", () => {
      clearFeedback();
      for (const d of selectedInPanel) {
        getDraftDecision(d).mode = "reject";
      }
      notify();
    });

    actions.append(selectAllLabel, approveSelectedBtn, rejectSelectedBtn);
    bar.append(info, actions);
    return bar;
  };

  // --- PC-only 1C click-to-edit cell helpers (matching Приходная накладная UI Kit) ---
  const WORK_INLINE_STEP_ORDER = ["name", "performer", "price", "multiplier", "quantity"];
  const stepRowCellEditor = (tr, currentKey, dir, opts = {}) => stepPcRowCellEditor(tr, currentKey, dir, opts);

  const calcGoodsPriceFromSum = (nextSum, qty, discountPercent, discountAmount, discountMode) => {
    const safeQty = qty > 0 ? qty : 1;
    if (discountMode === "amount" && discountAmount > 0) {
      return Math.max(0, Math.round(((nextSum + discountAmount) / safeQty) * 100) / 100);
    }
    const discFactor = Math.max(0.0001, 1 - (discountPercent || 0) / 100);
    return Math.max(0, Math.round((nextSum / (safeQty * discFactor)) * 100) / 100);
  };

  const calcGoodsPriceFromTotal = (nextTotal, qty, discountPercent, discountAmount, discountMode, rate = taxSettings.vatRate) => {
    const vatFactor = taxSettings.vat && !taxSettings.vatIncluded && (Number(rate) || 0) > 0 ? (1 + (Number(rate) || 0) / 100) : 1;
    const netAfterDisc = nextTotal / vatFactor;
    return calcGoodsPriceFromSum(netAfterDisc, qty, discountPercent, discountAmount, discountMode);
  };

  const attachPcNumericCellEditor = (cell, {
    cellKey,
    tr,
    ariaLabel,
    min = "0",
    step = "0.01",
    dataAttr = "",
    dataAttrVal = "true",
    getInitialValue,
    captureSnapshot,
    onInput,
    onCommit,
    onRevert,
    paintDisplay,
    advanceOnEnter = false,
    stepOrder = null,
  }) => {
    cell.classList.add("dg-cell-editable");
    cell.dataset.dgEditCell = cellKey;
    const open = () => {
      if (activeCellEditor?.td === cell) return;
      closeActiveCellEditor(true);
      const snapshot = captureSnapshot?.();
      cell.classList.add("dg-cell-editing");

      const input = el("input", undefined, `dg-cell-input dg-cell-input--inline${cellKey === "total" ? " dg-cell-input--sum" : ""}`);
      input.type = "number";
      input.min = min;
      input.step = step;
      input.setAttribute("aria-label", ariaLabel);
      if (dataAttr) input.setAttribute(dataAttr, dataAttrVal);
      input.value = String(getInitialValue());

      let dirtyInput = false;
      let finished = false;
      const finish = (commit = true) => {
        if (finished) return;
        finished = true;
        if (activeCellEditor?.td === cell) activeCellEditor = null;
        cell.classList.remove("dg-cell-editing");
        if (commit) onCommit?.(input.value, { changed: dirtyInput });
        else onRevert?.(snapshot);
        paintDisplay();
      };

      input.addEventListener("input", () => {
        dirtyInput = true;
        onInput?.(input.value);
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
          if (advanceOnEnter) {
            stepRowCellEditor(tr, cellKey, 1, { fieldOrder: stepOrder, wrapToNextRow: false });
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        } else if (e.key === "Tab") {
          e.preventDefault();
          finish(true);
          stepRowCellEditor(tr, cellKey, e.shiftKey ? -1 : 1, { fieldOrder: stepOrder });
        }
      });
      input.addEventListener("blur", (e) => {
        if (e.relatedTarget instanceof Element && e.relatedTarget.closest(".dg-ro-toolbar, .order-save-bar, .repair-order-payment")) {
          setTimeout(() => finish(true), 0);
          return;
        }
        finish(true);
      });

      activeCellEditor = { td: cell, finish };
      cell.replaceChildren(input);
      input.focus();
      input.select();
    };
    attachPcCellEditTrigger(cell, open);
    return open;
  };

  const attachPcNameCellEditor = (cell, {
    tr,
    buildEditProxy,
    onPickCatalog,
    onPickTemporary = null,
    paintDisplay,
  }) => {
    cell.classList.add("dg-cell-editable");
    cell.dataset.dgEditCell = "name";
    const open = () => {
      if (activeCellEditor?.td === cell) return;
      closeActiveCellEditor(true);
      const editProxy = buildEditProxy();
      cell.classList.add("dg-cell-editing", "dg-inline-add-cell");

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (activeCellEditor?.td === cell) activeCellEditor = null;
        cleanupRowSearch(editProxy.localId);
        cleanupRowUi(editProxy.localId);
        cell.classList.remove("dg-cell-editing", "dg-inline-add-cell");
        paintDisplay();
      };

      const searchNode = buildRowCatalogSearch(editProxy, tr, {
        showTypeSwitch: false,
        onPickCatalog(item) {
          finished = true;
          if (activeCellEditor?.td === cell) activeCellEditor = null;
          cleanupRowSearch(editProxy.localId);
          cleanupRowUi(editProxy.localId);
          cell.classList.remove("dg-cell-editing", "dg-inline-add-cell");
          onPickCatalog(item);
        },
        onPickTemporary: typeof onPickTemporary === "function" ? (tempName) => {
          finished = true;
          if (activeCellEditor?.td === cell) activeCellEditor = null;
          cleanupRowSearch(editProxy.localId);
          cleanupRowUi(editProxy.localId);
          cell.classList.remove("dg-cell-editing", "dg-inline-add-cell");
          onPickTemporary(tempName);
        } : null,
        onQueryInput() {},
      });

      const pickInput = searchNode.querySelector("input");
      if (pickInput) {
        pickInput.classList.add("dg-cell-input", "dg-cell-input--name");
        pickInput.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            finish();
          } else if (e.key === "Tab") {
            e.preventDefault();
            finish();
            stepRowCellEditor(tr, "name", e.shiftKey ? -1 : 1);
          }
        });
      }
      searchNode.addEventListener("focusout", () => {
        setTimeout(() => {
          if (!finished && !cell.contains(document.activeElement)) finish();
        }, 140);
      });

      activeCellEditor = { td: cell, finish };
      cell.replaceChildren(searchNode);
      if (pickInput) {
        pickInput.focus();
        pickInput.select();
      }
    };
    attachPcCellEditTrigger(cell, open, {
      ignoreSelector: "input, label, button, a, .dg-ed-open-card, .order-draft-row__check, .order-inline-search-cell",
    });
    return open;
  };

  const attachPcDiscountCellEditor = (cell, {
    tr,
    getGross,
    getPct,
    getAmt,
    captureSnapshot,
    onChange,
    onCommit,
    onRevert,
    paintDisplay,
    pctAttr,
    amtAttr,
  }) => {
    cell.classList.add("dg-cell-editable");
    cell.dataset.dgEditCell = "discount";
    const open = () => {
      if (activeCellEditor?.td === cell) return;
      closeActiveCellEditor(true);
      const snapshot = captureSnapshot?.();
      cell.classList.add("dg-cell-editing");

      let finished = false;
      const finish = (commit = true) => {
        if (finished) return;
        finished = true;
        if (activeCellEditor?.td === cell) activeCellEditor = null;
        cell.classList.remove("dg-cell-editing");
        if (commit) onCommit?.();
        else onRevert?.(snapshot);
        paintDisplay();
      };

      const discBox = buildDiscountInputs({
        getGross,
        getPct,
        getAmt,
        pctAttr,
        amtAttr,
        onChange,
      });
      const inputs = [...discBox.querySelectorAll("input")];
      inputs.forEach((inp, idx) => {
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            finish(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            finish(false);
          } else if (e.key === "Tab") {
            if (!e.shiftKey && idx === inputs.length - 1) {
              e.preventDefault();
              finish(true);
              stepRowCellEditor(tr, "discount", 1);
            } else if (e.shiftKey && idx === 0) {
              e.preventDefault();
              finish(true);
              stepRowCellEditor(tr, "discount", -1);
            }
          }
        });
      });
      discBox.addEventListener("focusout", () => {
        setTimeout(() => {
          if (!finished && !cell.contains(document.activeElement)) finish(true);
        }, 60);
      });

      activeCellEditor = { td: cell, finish };
      cell.replaceChildren(discBox);
      if (inputs[0]) {
        inputs[0].focus();
        inputs[0].select();
      }
    };
    attachPcCellEditTrigger(cell, open);
    return open;
  };

  const attachPcPerformerCellEditor = (cell, {
    tr,
    panelItemType,
    getPerformerId,
    getPerformerName,
    onPick,
    paintDisplay,
    advanceOnPick = false,
    stepOrder = null,
  }) => {
    cell.classList.add("dg-cell-editable");
    cell.dataset.dgEditCell = "performer";
    const open = () => {
      if (activeCellEditor?.td === cell) return;
      closeActiveCellEditor(true);
      cell.classList.remove("dg-cell-required");
      cell.classList.add("dg-cell-editing");

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (activeCellEditor?.td === cell) activeCellEditor = null;
        cell.classList.remove("dg-cell-editing");
        paintDisplay();
      };

      const combo = buildPerformerCombobox(getPerformerId(), (val, labelName) => {
        onPick(val, labelName);
        finish();
        if (advanceOnPick && val) {
          stepRowCellEditor(tr, "performer", 1, { fieldOrder: stepOrder, wrapToNextRow: false });
        }
      }, { panelItemType, fallbackName: getPerformerName() });

      const inp = combo.querySelector("input");
      if (inp) {
        inp.classList.add("dg-cell-input", "dg-cell-input--inline");
      }
      combo.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish();
        } else if (e.key === "Tab") {
          e.preventDefault();
          finish();
          stepRowCellEditor(tr, "performer", e.shiftKey ? -1 : 1, { fieldOrder: stepOrder });
        }
      }, true);
      combo.addEventListener("focusout", () => {
        setTimeout(() => {
          if (!finished && !cell.contains(document.activeElement)) finish();
        }, 120);
      });

      activeCellEditor = { td: cell, finish };
      cell.replaceChildren(combo);
      if (inp) {
        inp.focus();
        inp.select();
      }
    };
    attachPcCellEditTrigger(cell, open);
    return open;
  };

  const attachPcVatRateCellEditor = (cell, {
    tr,
    getCurrentVat,
    onSelect,
    paintDisplay,
  }) => {
    cell.classList.add("dg-cell-editable", "dg-ro-vat-rate-cell");
    cell.dataset.dgEditCell = "vatRate";
    cell.title = "Нажмите, чтобы выбрать ставку НДС";
    const open = () => {
      if (activeCellEditor?.td === cell) return;
      closeActiveCellEditor(true);
      cell.classList.add("dg-cell-editing");

      const menu = el("div", undefined, "dg-dropdown__menu dg-select-menu dg-ro-vat-rate-menu");
      menu.setAttribute("role", "listbox");
      menu.setAttribute("aria-label", "Выбор ставки НДС");

      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (activeCellEditor?.td === cell) activeCellEditor = null;
        document.removeEventListener("pointerdown", onOutside, true);
        document.removeEventListener("keydown", onKey, true);
        menu.remove();
        cell.classList.remove("dg-cell-editing");
        paintDisplay();
      };

      const onOutside = (ev) => {
        if (!menu.contains(ev.target) && !cell.contains(ev.target)) finish();
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          finish();
        } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
          const opts = [...menu.querySelectorAll('button[role="option"]')];
          if (!opts.length) return;
          ev.preventDefault();
          const idx = opts.indexOf(document.activeElement);
          const next = ev.key === "ArrowDown"
            ? (idx < 0 || idx >= opts.length - 1 ? 0 : idx + 1)
            : (idx <= 0 ? opts.length - 1 : idx - 1);
          opts[next]?.focus();
        } else if (ev.key === "Tab") {
          ev.preventDefault();
          finish();
          stepRowCellEditor(tr, "vatRate", ev.shiftKey ? -1 : 1);
        }
      };

      const renderOptions = (rates, errorMsg = "") => {
        menu.replaceChildren();
        if (errorMsg) {
          menu.append(el("div", errorMsg, "dg-select-menu__empty is-error"));
          positionFloatingDropdown(menu, cell, { minWidth: 190, maxWidth: 280, preferredMaxHeight: 320 });
          return;
        }
        if (!rates.length) {
          menu.append(el("div", "Ставки НДС недоступны — обновите расширение 1С", "dg-select-menu__empty is-error"));
          positionFloatingDropdown(menu, cell, { minWidth: 220, maxWidth: 300, preferredMaxHeight: 320 });
          return;
        }
        const currentVat = getCurrentVat();
        const currentId = currentVat?.id || "";
        const currentName = (currentVat?.name || "").trim();
        let activeBtn = null;
        for (const opt of rates) {
          const isSelected = currentId ? opt.id === currentId : (currentName && opt.name === currentName);
          const btn = el("button", undefined, `dg-ctx-menu__item dg-select-menu__opt${isSelected ? " is-current is-selected" : ""}`);
          btn.type = "button";
          btn.setAttribute("role", "option");
          btn.setAttribute("aria-selected", String(Boolean(isSelected)));
          btn.dataset.vatRateId = opt.id;
          btn.append(
            el("span", isSelected ? "✓" : "", "dg-select-menu__check"),
            el("span", opt.name, "dg-ctx-menu__label"),
          );
          btn.addEventListener("pointerdown", (ev) => ev.preventDefault());
          btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onSelect(opt);
            finish();
          });
          if (isSelected) activeBtn = btn;
          menu.append(btn);
        }
        positionFloatingDropdown(menu, cell, { minWidth: 150, maxWidth: 260, preferredMaxHeight: 320 });
        queueMicrotask(() => (activeBtn || menu.querySelector('button[role="option"]'))?.focus());
      };

      document.body.append(menu);
      document.addEventListener("pointerdown", onOutside, true);
      document.addEventListener("keydown", onKey, true);
      activeCellEditor = { td: cell, finish };

      const existingRates = getVatRates();
      if (existingRates.length > 0) {
        renderOptions(existingRates);
      } else if (typeof loadVatRates === "function") {
        menu.append(el("div", "Загрузка ставок НДС…", "dg-select-menu__empty"));
        positionFloatingDropdown(menu, cell, { minWidth: 180, maxWidth: 260, preferredMaxHeight: 320 });
        void Promise.resolve(loadVatRates())
          .then((loaded) => {
            if (finished) return;
            const list = Array.isArray(loaded) && loaded.length ? loaded : getVatRates();
            if (list.length) taxSettings = { ...taxSettings, vatRates: list };
            renderOptions(list);
          })
          .catch((err) => {
            if (finished) return;
            renderOptions([], err?.message || "Не удалось загрузить ставки НДС из 1С");
          });
      } else {
        renderOptions([]);
      }
    };
    attachPcCellEditTrigger(cell, open);
    cell.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.stopPropagation();
      window.getSelection?.()?.removeAllRanges?.();
      open();
    });
    return open;
  };

  // --- Build unified table <tr> elements (New inline rows at top + Saved draft rows) ---
  const buildInlineTableRows = (panelItemType, columnSpecs, filterQuery = "") => {
    closeActiveCellEditor(false);
    cleanupPanelCombos(panelItemType);
    const frag = document.createDocumentFragment();
    const needle = String(filterQuery ?? "").trim().toLocaleLowerCase("ru-RU");
    const colCount = columnSpecs.length;
    const pcInline = pcClickToEdit();

    // 1. New inline editable rows (always visible at top even when filterQuery is active)
    const panelNewRows = stagedNewRows.filter((row) => matchPanel(row, panelItemType));
    for (const row of panelNewRows) {
      const tr = el("tr", undefined, "order-inline-row is-new");
      tr.setAttribute("role", "row");
      tr.dataset.inlineNewId = row.localId;
      tr.dataset.existsInBase = String(row.existsInBase);
      tr.dataset.orderItemType = panelItemType;
      if (row.productId) tr.dataset.orderProductId = row.productId;

      if (row.editingSearch) {
        tr.classList.add("is-editing");
        if (pcInline) tr.classList.add("dg-inline-add-row");
        if (isMechanic && !row.productId && row.name.trim().length >= 2) {
          tr.classList.add("is-missing");
        }
      } else if (row.temporary) {
        if (!row.noAccounting) tr.classList.add("is-temporary");
      } else if (row.scannedBadge) {
        tr.classList.add("is-approving", "is-scanned");
      } else if (isAdmin && row.productId) {
        tr.classList.add("is-approving");
      } else if (isMechanic) {
        tr.classList.add("order-table-row--draft");
        if (!row.existsInBase) tr.classList.add("is-missing");
      }

      const isWorkRow = row.itemType === "work";
      const canEditPrice = canEditDirectPriceFor(row.itemType, Boolean(row.temporary));
      const canEditQty = canEditField("quantity");
      const canEditTotal = isAdmin ? (isWorkRow && allowWorkPriceEdit) : canEditField("total");
      let priceInputRef = null;
      let priceDisplaySpan = null;
      let totalInputRef = null;
      let paintPcPrice = null;
      let paintPcDiscount = null;
      let paintPcSum = null;
      let paintPcVatRate = null;
      let paintPcTotal = null;
      const getNewRowVat = () => {
        if (row.vatRateId || row.vatRateName || typeof row.rate === "number") {
          return resolveRowVat(row);
        }
        const defOpt = getDefaultVatRateOption();
        if (defOpt) {
          return {
            id: defOpt.id,
            name: defOpt.name,
            rate: Number(defOpt.rate) || 0,
            calc: Boolean(defOpt.calc),
            exempt: Boolean(defOpt.exempt),
          };
        }
        return resolveRowVat(row);
      };
      const calcLineSum = () => {
        if (row.noAccounting) return 0;
        const gross = Math.round(row.quantity * row.price * 100) / 100;
        let disc = 0;
        if (row.preserveOriginalPrice && row.discountAmount > 0) {
          disc = Math.min(row.discountAmount, gross);
        } else if (row.discountPercent > 0) {
          disc = Math.round(gross * row.discountPercent) / 100;
        } else if (row.discountAmount > 0) {
          disc = Math.min(row.discountAmount, gross);
        }
        return Math.max(0, Math.round((gross - disc) * 100) / 100);
      };
      const calcTax = () => calcLineTax(calcLineSum(), getNewRowVat().rate);
      const calcTotal = () => calcLineTotal(calcLineSum(), calcTax());
      const lineSumSpan = el("span", tableMoneyFmt.format(calcLineSum()));
      const taxSpan = el("span", tableMoneyFmt.format(calcTax()));
      const sumSpan = el("span", tableMoneyFmt.format(calcTotal()));
      const syncSumDisplay = () => {
        const lineSum = calcLineSum();
        const tax = calcTax();
        const total = calcLineTotal(lineSum, tax);
        taxSpan.textContent = tableMoneyFmt.format(tax);
        if (paintPcSum) paintPcSum();
        else lineSumSpan.textContent = tableMoneyFmt.format(lineSum);
        if (totalInputRef) totalInputRef.value = String(total);
        else if (paintPcTotal) paintPcTotal();
        else sumSpan.textContent = tableMoneyFmt.format(total);
        if (paintPcVatRate) paintPcVatRate();
        if (paintPcDiscount) paintPcDiscount();
      };

      for (const [index, col] of columnSpecs.entries()) {
        if (col.key === "line") {
          tr.append(buildCell(col, index, "+"));
        } else if (col.key === "name") {
          if (row.editingSearch) {
            const nameCell = buildCell(col, index, buildRowCatalogSearch(row, tr));
            if (pcInline) nameCell.classList.add("dg-cell-editing", "dg-inline-add-cell");
            tr.append(nameCell);
          } else {
            const buildNameDisplay = () => {
              const box = el("div", undefined, "order-inline-row__info");
              const titleLine = el("div", undefined, "order-draft-row__title-line");
              titleLine.append(el("span", row.name, "order-draft-row__name"));
              if (isAdmin && !row.scannedBadge) {
                titleLine.append(el(
                  "span",
                  row.temporary ? "Временный товар" : row.pastedBadge
                    ? "Вставлено · к проведению"
                    : "К проведению",
                  row.temporary
                    ? "order-draft-badge order-draft-badge--temporary"
                    : "order-draft-badge order-draft-badge--approve",
                ));
              } else if (!isAdmin && !row.existsInBase) {
                titleLine.append(el("span", "Нет в базе 1С · не сохранён", "order-draft-badge order-draft-badge--missing"));
              } else if (!isAdmin) {
                titleLine.append(el("span", "Новый черновик", "order-draft-badge order-draft-badge--pending"));
              }
              if (row.priceFromSupplierOrder) {
                titleLine.append(el("span", "Цена из заказа поставщика", "order-draft-badge order-draft-badge--supplier-price"));
              }
              if (documentType === "order") {
                titleLine.append(el("span", row.itemType === "work" ? "Услуга" : "Товар", "order-draft-badge order-draft-badge--type"));
              }
              box.append(titleLine);

              if (isMechanic && !row.existsInBase) {
                const commentInput = el("input", undefined, "order-edit-input order-edit-input--comment");
                commentInput.type = "text";
                commentInput.placeholder = "Артикул или комментарий…";
                commentInput.maxLength = 300;
                commentInput.value = row.comment || "";
                commentInput.addEventListener("input", () => {
                  row.comment = commentInput.value;
                });
                box.append(commentInput);
              }
              return box;
            };
            const nameCell = buildCell(col, index, buildNameDisplay());
            if (pcInline && canEdit) {
              attachPcNameCellEditor(nameCell, {
                tr,
                buildEditProxy: () => ({
                  localId: row.localId,
                  itemType: row.itemType,
                  query: row.name || row.query || "",
                  name: row.name || "",
                  productId: row.productId || null,
                  existsInBase: row.existsInBase,
                  focusPending: false,
                }),
                onPickCatalog: (item) => applyCatalogItemToRow(row, item),
                onPickTemporary: (row.itemType === "goods" && allowTemporaryGoods) ? (tempName) => {
                  clearFeedback();
                  row.temporary = true;
                  row.noWriteOff = true;
                  row.productId = null;
                  row.name = tempName;
                  row.query = tempName;
                  row.article = "";
                  row.existsInBase = false;
                  row.editingSearch = false;
                  notify();
                } : null,
                paintDisplay: () => nameCell.replaceChildren(buildNameDisplay()),
              });
            }
            tr.append(nameCell);
          }
        } else if (col.key === "article") {
          tr.append(buildCell(col, index, (!hideArticles && row.article) ? row.article : missingDash, { hideEmptyOnMobile: true }));
        } else if (col.key === "stock") {
          const stockText = typeof row.stock === "number" ? numberFmt.format(row.stock) : missingDash;
          const stockCell = buildCell(col, index, stockText, { hideEmptyOnMobile: true });
          col.decorateCell?.(stockCell, row);
          tr.append(stockCell);
        } else if (col.key === "performer") {
          if (pcInline) {
            if (row.editingSearch) {
              tr.append(buildCell(col, index, el("span", formatShortFio(row.performerName) || missingDash, "dg-empty-cell"), { hideEmptyOnMobile: !canEdit }));
            } else {
              const paintPerf = () => {
                if (panelItemType === "goods") {
                  if (row.performerName) {
                    perfCell.textContent = formatShortFio(row.performerName);
                    perfCell.title = row.performerName;
                  } else if (isAdmin && goodsPerformerFeatureEnabled && isGoodsRowRequiringPerformer(row)) {
                    perfCell.replaceChildren(el("span", "Не распределён", "order-performer-unassigned"));
                    perfCell.removeAttribute("title");
                  } else {
                    perfCell.textContent = missingDash;
                    perfCell.removeAttribute("title");
                  }
                } else {
                  const missing = !row.performerName && !row.performerId;
                  perfCell.textContent = formatShortFio(row.performerName) || missingDash;
                  perfCell.classList.toggle("dg-cell-required", missing);
                  if (missing) perfCell.title = "Укажите исполнителя работы";
                  else if (row.performerName) perfCell.title = row.performerName;
                  else perfCell.removeAttribute("title");
                }
              };
              const perfCell = buildCell(col, index, "");
              paintPerf();
              if (canEditField("performer") && performers.length > 0) {
                attachPcPerformerCellEditor(perfCell, {
                  tr,
                  panelItemType,
                  getPerformerId: () => row.performerId || "",
                  getPerformerName: () => row.performerName || "",
                  onPick(val, labelName) {
                    row.performerId = val;
                    row.performerName = labelName;
                    notifySaveBar();
                  },
                  paintDisplay: paintPerf,
                  advanceOnPick: isWorkRow,
                  stepOrder: isWorkRow ? WORK_INLINE_STEP_ORDER : null,
                });
              }
              tr.append(perfCell);
            }
          } else {
            const perfContent = canEditField("performer") && performers.length > 0
              ? buildPerformerCombobox(row.performerId, (val, labelName) => {
                  row.performerId = val;
                  row.performerName = labelName;
                  notifySaveBar();
                }, { panelItemType, fallbackName: row.performerName || "" })
              : (row.performerName || (panelItemType === "goods" && isAdmin && goodsPerformerFeatureEnabled && isGoodsRowRequiringPerformer(row)
                ? el("span", "Не распределён", "order-performer-unassigned")
                : missingDash));
            tr.append(buildCell(col, index, perfContent, { hideEmptyOnMobile: !canEditField("performer") }));
          }
        } else if (col.key === "price") {
          if (pcInline) {
            if (row.editingSearch) {
              tr.append(buildCell(col, index, el("span", tableMoneyFmt.format(row.price || 0), "dg-empty-cell")));
            } else {
              const priceCell = buildCell(col, index, "");
              paintPcPrice = () => {
                if (activeCellEditor?.td === priceCell) return;
                const priceText = tableMoneyFmt.format(row.price || 0);
                priceCell.classList.toggle("order-supplier-price-cell", Boolean(row.priceFromSupplierOrder));
                if (row.priceFromSupplierOrder) {
                  priceCell.title = "Цена из заказа поставщика";
                  priceCell.replaceChildren(el("span", priceText, "order-supplier-price"));
                } else {
                  priceCell.removeAttribute("title");
                  priceCell.textContent = priceText;
                }
              };
              paintPcPrice();
              if (canEditPrice) {
                attachPcNumericCellEditor(priceCell, {
                  cellKey: "price",
                  tr,
                  ariaLabel: "Цена",
                  min: "0",
                  step: "0.01",
                  dataAttr: "data-order-row-price",
                  advanceOnEnter: isWorkRow,
                  stepOrder: isWorkRow ? WORK_INLINE_STEP_ORDER : null,
                  getInitialValue: () => row.price,
                  captureSnapshot: () => ({ price: row.price, basePrice: row.basePrice, discountAmount: row.discountAmount }),
                  onInput(val) {
                    const entered = parseNonNegativeMoney(val, row.price);
                    if (isWorkRow) {
                      row.basePrice = entered;
                      row.price = applyWorkCardMarkup(entered);
                    } else {
                      row.price = entered;
                      if (row.discountPercent > 0 && row.discountMode !== "amount") {
                        row.discountAmount = Math.round(row.price * row.quantity * row.discountPercent) / 100;
                      }
                    }
                    syncSumDisplay();
                    notifySaveBar();
                  },
                  onCommit(val, meta) {
                    if (isWorkRow && !meta?.changed) {
                      syncSumDisplay();
                      notifySaveBar();
                      return;
                    }
                    const entered = parseNonNegativeMoney(val, row.price);
                    if (isWorkRow) {
                      row.basePrice = entered;
                      row.price = applyWorkCardMarkup(entered);
                    } else {
                      row.price = entered;
                      if (row.discountPercent > 0 && row.discountMode !== "amount") {
                        row.discountAmount = Math.round(row.price * row.quantity * row.discountPercent) / 100;
                      }
                    }
                    syncSumDisplay();
                    notifySaveBar();
                  },
                  onRevert(snap) {
                    if (snap) {
                      row.price = snap.price;
                      if (isWorkRow) row.basePrice = snap.basePrice;
                      row.discountAmount = snap.discountAmount;
                    }
                    syncSumDisplay();
                    notifySaveBar();
                  },
                  paintDisplay: paintPcPrice,
                });
              }
              tr.append(priceCell);
            }
          } else if (canEditPrice) {
            const priceInput = el(
              "input",
              undefined,
              row.priceFromSupplierOrder
                ? "order-edit-input order-edit-input--price order-edit-input--supplier-price"
                : "order-edit-input order-edit-input--price",
            );
            priceInput.type = "number";
            priceInput.min = "0";
            priceInput.step = "0.01";
            priceInput.dataset.orderRowPrice = "true";
            priceInput.setAttribute("aria-label", "Цена");
            if (row.priceFromSupplierOrder) priceInput.title = "Цена из заказа поставщика";
            priceInput.value = String(row.price);
            priceInputRef = priceInput;
            let priceInputDirty = false;
            priceInput.addEventListener("input", () => {
              priceInputDirty = true;
              const entered = parseNonNegativeMoney(priceInput.value, row.price);
              if (isWorkRow) {
                row.basePrice = entered;
                row.price = applyWorkCardMarkup(entered);
              } else {
                row.price = entered;
              }
              syncSumDisplay();
              notifySaveBar();
            });
            priceInput.addEventListener("change", () => {
              if (!isWorkRow || priceInputDirty) {
                const entered = parseNonNegativeMoney(priceInput.value, row.price);
                if (isWorkRow) {
                  row.basePrice = entered;
                  row.price = applyWorkCardMarkup(entered);
                } else {
                  row.price = entered;
                }
                priceInputDirty = false;
              }
              priceInput.value = String(row.price);
              syncSumDisplay();
              notifySaveBar();
            });
            const priceCell = buildCell(col, index, priceInput);
            if (row.priceFromSupplierOrder) {
              priceCell.classList.add("order-supplier-price-cell");
              priceCell.title = "Цена из заказа поставщика";
            }
            tr.append(priceCell);
          } else {
            priceDisplaySpan = el("span", row.price > 0 ? tableMoneyFmt.format(row.price) : missingDash);
            const priceCell = buildCell(col, index, priceDisplaySpan);
            if (row.priceFromSupplierOrder) {
              priceCell.classList.add("order-supplier-price-cell");
              priceCell.title = "Цена из заказа поставщика";
            }
            tr.append(priceCell);
          }
        } else if (col.key === "quantity" || col.key === "multiplier") {
          if (pcInline) {
            if (row.editingSearch || !canEditQty) {
              tr.append(buildCell(col, index, el("span", numberFmt.format(row.quantity), row.editingSearch ? "dg-empty-cell" : "")));
            } else {
              const qtyCell = buildCell(col, index, numberFmt.format(row.quantity));
              const paintQty = () => { qtyCell.textContent = numberFmt.format(row.quantity); };
              attachPcNumericCellEditor(qtyCell, {
                cellKey: col.key,
                tr,
                ariaLabel: col.key === "multiplier" ? "Кратность" : "Количество",
                min: "0.001",
                step: "any",
                dataAttr: "data-order-row-qty",
                dataAttrVal: col.key,
                stepOrder: isWorkRow ? WORK_INLINE_STEP_ORDER : null,
                getInitialValue: () => row.quantity,
                captureSnapshot: () => ({ quantity: row.quantity, discountAmount: row.discountAmount }),
                onInput(val) {
                  row.quantity = parsePositiveNumber(val, row.quantity);
                  if (!isWorkRow && row.discountPercent > 0 && row.discountMode !== "amount") {
                    row.discountAmount = Math.round(row.price * row.quantity * row.discountPercent) / 100;
                  }
                  syncSumDisplay();
                  notifySaveBar();
                },
                onCommit(val) {
                  row.quantity = parsePositiveNumber(val, row.quantity);
                  if (!isWorkRow && row.discountPercent > 0 && row.discountMode !== "amount") {
                    row.discountAmount = Math.round(row.price * row.quantity * row.discountPercent) / 100;
                  }
                  syncSumDisplay();
                  notifySaveBar();
                },
                onRevert(snap) {
                  if (snap) {
                    row.quantity = snap.quantity;
                    row.discountAmount = snap.discountAmount;
                  }
                  syncSumDisplay();
                  notifySaveBar();
                },
                paintDisplay: paintQty,
              });
              tr.append(qtyCell);
            }
          } else if (canEditQty) {
            const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
            qtyInput.type = "number";
            qtyInput.min = "0.001";
            qtyInput.step = "any";
            qtyInput.dataset.orderRowQty = col.key;
            qtyInput.setAttribute("aria-label", col.key === "multiplier" ? "Кратность" : "Количество");
            qtyInput.value = String(row.quantity);
            qtyInput.addEventListener("input", () => {
              row.quantity = parsePositiveNumber(qtyInput.value, row.quantity);
              syncSumDisplay();
              notifySaveBar();
            });
            qtyInput.addEventListener("change", () => {
              row.quantity = parsePositiveNumber(qtyInput.value, row.quantity);
              qtyInput.value = String(row.quantity);
              syncSumDisplay();
              notifySaveBar();
            });
            tr.append(buildCell(col, index, qtyInput));
          } else {
            tr.append(buildCell(col, index, numberFmt.format(row.quantity)));
          }
        } else if (col.key === "cancelled") {
          tr.append(buildCell(col, index, ""));
        } else if (col.key === "noWriteOff" || col.key === "noAccounting") {
          tr.append(buildCell(col, index, isWorkRow || !canEditField(col.key) ? "" :
            flagControl(col, row, row.editingSearch, value => row[col.key] = value)));
        } else if (col.key === "sum") {
          const isVatActive = Boolean(taxSettings?.vat);
          if (pcInline) {
            if (row.editingSearch) {
              tr.append(buildCell(col, index, el("span", tableMoneyFmt.format(calcLineSum()), "dg-empty-cell")));
            } else {
              const sumCell = buildCell(col, index, "");
              paintPcSum = () => {
                if (activeCellEditor?.td === sumCell) return;
                sumCell.textContent = tableMoneyFmt.format(calcLineSum());
              };
              paintPcSum();
              if (canEditPrice && !row.noAccounting) {
                attachPcNumericCellEditor(sumCell, {
                  cellKey: isVatActive ? "sum" : "total",
                  tr,
                  ariaLabel: "Сумма",
                  min: "0",
                  step: "0.01",
                  dataAttr: isVatActive ? "data-order-row-sum" : "data-order-row-total",
                  getInitialValue: () => calcLineSum(),
                  captureSnapshot: () => ({ price: row.price, basePrice: row.basePrice, discountAmount: row.discountAmount }),
                  onInput(val) {
                    const nextSum = parseNonNegativeMoney(val, calcLineSum());
                    const mult = row.quantity > 0 ? row.quantity : 1;
                    if (isWorkRow) {
                      row.price = roundMoney(nextSum / mult);
                      row.basePrice = unapplyWorkCardMarkup(row.price);
                    } else {
                      row.price = calcGoodsPriceFromSum(nextSum, mult, row.discountPercent, row.discountAmount, row.discountMode);
                      if (row.discountPercent > 0 && row.discountMode !== "amount") {
                        row.discountAmount = Math.round(row.price * mult * row.discountPercent) / 100;
                      }
                    }
                    syncSumDisplay();
                    paintPcPrice?.();
                    notifySaveBar();
                  },
                  onCommit(val) {
                    const nextSum = parseNonNegativeMoney(val, calcLineSum());
                    const mult = row.quantity > 0 ? row.quantity : 1;
                    if (isWorkRow) {
                      row.price = roundMoney(nextSum / mult);
                      row.basePrice = unapplyWorkCardMarkup(row.price);
                    } else {
                      row.price = calcGoodsPriceFromSum(nextSum, mult, row.discountPercent, row.discountAmount, row.discountMode);
                      if (row.discountPercent > 0 && row.discountMode !== "amount") {
                        row.discountAmount = Math.round(row.price * mult * row.discountPercent) / 100;
                      }
                    }
                    syncSumDisplay();
                    paintPcPrice?.();
                    notifySaveBar();
                  },
                  onRevert(snap) {
                    if (snap) {
                      row.price = snap.price;
                      if (isWorkRow) row.basePrice = snap.basePrice;
                      row.discountAmount = snap.discountAmount;
                    }
                    syncSumDisplay();
                    paintPcPrice?.();
                    notifySaveBar();
                  },
                  paintDisplay: paintPcSum,
                });
              }
              tr.append(sumCell);
            }
          } else if (!isVatActive && canEditTotal && !row.noAccounting) {
            const sumInput = el("input", undefined, "order-edit-input order-edit-input--price order-edit-input--total");
            sumInput.type = "number";
            sumInput.min = "0";
            sumInput.step = "0.01";
            sumInput.dataset.orderRowTotal = "true";
            sumInput.setAttribute("aria-label", "Сумма");
            sumInput.value = String(calcLineSum());
            totalInputRef = sumInput;
            const applySum = (normalize) => {
              const nextSum = parseNonNegativeMoney(sumInput.value, calcLineSum());
              if (normalize) sumInput.value = String(nextSum);
              const mult = row.quantity > 0 ? row.quantity : 1;
              row.price = isWorkRow
                ? roundMoney(nextSum / mult)
                : calcGoodsPriceFromSum(nextSum, mult, row.discountPercent, row.discountAmount, row.discountMode);
              if (isWorkRow) row.basePrice = unapplyWorkCardMarkup(row.price);
              if (priceInputRef) priceInputRef.value = String(row.price);
              if (priceDisplaySpan) priceDisplaySpan.textContent = row.price > 0 ? tableMoneyFmt.format(row.price) : missingDash;
              notifySaveBar();
            };
            sumInput.addEventListener("input", () => applySum(false));
            sumInput.addEventListener("change", () => applySum(true));
            tr.append(buildCell(col, index, sumInput));
          } else {
            tr.append(buildCell(col, index, lineSumSpan));
          }
        } else if (col.key === "vatRate") {
          const vatCell = buildCell(col, index, "");
          paintPcVatRate = () => {
            if (!taxSettings?.vat) {
              vatCell.textContent = missingDash;
              return;
            }
            const info = getNewRowVat();
            vatCell.textContent = info.name || missingDash;
          };
          paintPcVatRate();
          if (pcInline && isFullAdmin && !row.editingSearch) {
            attachPcVatRateCellEditor(vatCell, {
              tr,
              getCurrentVat: getNewRowVat,
              onSelect(opt) {
                row.vatRateId = opt.id;
                row.vatRateName = opt.name;
                row.rate = Number(opt.rate) || 0;
                row.vatCalc = Boolean(opt.calc);
                syncSumDisplay();
                notifySaveBar();
              },
              paintDisplay: paintPcVatRate,
            });
          }
          tr.append(vatCell);
        } else if (col.key === "tax") {
          tr.append(buildCell(col, index, taxSpan));
        } else if (col.key === "discount") {
          if (pcInline) {
            if (row.editingSearch || !isAdmin || !allowManualDiscounts || isWorkRow || row.noAccounting) {
              const discParts = [];
              if (row.discountPercent > 0) discParts.push(`${numberFmt.format(row.discountPercent)}%`);
              if (row.discountAmount > 0) discParts.push(tableMoneyFmt.format(row.discountAmount));
              tr.append(buildCell(col, index, el("span", discParts.length ? discParts.join(" / ") : missingDash, row.editingSearch ? "dg-empty-cell" : "")));
            } else {
              const discCell = buildCell(col, index, "");
              paintPcDiscount = () => {
                if (activeCellEditor?.td === discCell) return;
                const parts = [];
                if (row.discountPercent > 0) parts.push(`${numberFmt.format(row.discountPercent)}%`);
                if (row.discountAmount > 0) parts.push(tableMoneyFmt.format(row.discountAmount));
                discCell.textContent = parts.length ? parts.join(" / ") : missingDash;
              };
              paintPcDiscount();
              attachPcDiscountCellEditor(discCell, {
                tr,
                getGross: () => Math.round(row.quantity * row.price * 100) / 100,
                getPct: () => Number(row.discountPercent) || 0,
                getAmt: () => Number(row.discountAmount) || 0,
                pctAttr: "data-order-row-discount-pct",
                amtAttr: "data-order-row-discount-amt",
                captureSnapshot: () => ({
                  discountPercent: row.discountPercent,
                  discountAmount: row.discountAmount,
                  discountMode: row.discountMode,
                  preserveOriginalPrice: row.preserveOriginalPrice,
                }),
                onChange({ discountPercent, discountAmount, discountMode }) {
                  clearFeedback();
                  row.discountPercent = discountPercent;
                  row.discountAmount = discountAmount;
                  row.discountMode = discountMode;
                  row.preserveOriginalPrice = discountMode === "amount" && discountAmount > 0 ? true : row.preserveOriginalPrice;
                  syncSumDisplay();
                  notifySaveBar();
                },
                onCommit() {
                  syncSumDisplay();
                  notifySaveBar();
                },
                onRevert(snap) {
                  if (snap) {
                    row.discountPercent = snap.discountPercent;
                    row.discountAmount = snap.discountAmount;
                    row.discountMode = snap.discountMode;
                    row.preserveOriginalPrice = snap.preserveOriginalPrice;
                  }
                  syncSumDisplay();
                  notifySaveBar();
                },
                paintDisplay: paintPcDiscount,
              });
              tr.append(discCell);
            }
          } else if (isAdmin && allowManualDiscounts && !isWorkRow && !row.editingSearch && !row.noAccounting) {
            const discBox = buildDiscountInputs({
              getGross: () => Math.round(row.quantity * row.price * 100) / 100,
              getPct: () => Number(row.discountPercent) || 0,
              getAmt: () => Number(row.discountAmount) || 0,
              pctAttr: "data-order-row-discount-pct",
              amtAttr: "data-order-row-discount-amt",
              onChange({ discountPercent, discountAmount, discountMode }) {
                clearFeedback();
                row.discountPercent = discountPercent;
                row.discountAmount = discountAmount;
                row.discountMode = discountMode;
                row.preserveOriginalPrice = discountMode === "amount" && discountAmount > 0 ? true : row.preserveOriginalPrice;
                syncSumDisplay();
                notifySaveBar();
              },
            });
            tr.append(buildCell(col, index, discBox));
          } else {
            const discParts = [];
            if (row.discountPercent > 0) discParts.push(`${numberFmt.format(row.discountPercent)}%`);
            if (row.discountAmount > 0) discParts.push(tableMoneyFmt.format(row.discountAmount));
            tr.append(buildCell(col, index, discParts.length ? discParts.join(" / ") : missingDash, { hideEmptyOnMobile: true }));
          }
        } else if (col.key === "total") {
          if (pcInline) {
            if (row.editingSearch) {
              tr.append(buildCell(col, index, el("span", tableMoneyFmt.format(calcTotal()), "dg-empty-cell")));
            } else {
              const totalCell = buildCell(col, index, "");
              paintPcTotal = () => {
                if (activeCellEditor?.td === totalCell) return;
                totalCell.textContent = tableMoneyFmt.format(calcTotal());
              };
              paintPcTotal();
              if (canEditPrice && !row.noAccounting) {
                attachPcNumericCellEditor(totalCell, {
                  cellKey: "total",
                  tr,
                  ariaLabel: "Сумма",
                  min: "0",
                  step: "0.01",
                  dataAttr: "data-order-row-total",
                  getInitialValue: () => calcTotal(),
                  captureSnapshot: () => ({ price: row.price, basePrice: row.basePrice, discountAmount: row.discountAmount }),
                  onInput(val) {
                    const nextTotal = parseNonNegativeMoney(val, calcTotal());
                    const mult = row.quantity > 0 ? row.quantity : 1;
                    const rowRate = getNewRowVat().rate;
                    if (isWorkRow) {
                      row.price = netPrice(nextTotal, mult, rowRate);
                      row.basePrice = unapplyWorkCardMarkup(row.price);
                    } else {
                      row.price = calcGoodsPriceFromTotal(nextTotal, mult, row.discountPercent, row.discountAmount, row.discountMode, rowRate);
                      if (row.discountPercent > 0 && row.discountMode !== "amount") {
                        row.discountAmount = Math.round(row.price * mult * row.discountPercent) / 100;
                      }
                    }
                    taxSpan.textContent = tableMoneyFmt.format(calcTax());
                    paintPcSum?.();
                    paintPcPrice?.();
                    paintPcDiscount?.();
                    notifySaveBar();
                  },
                  onCommit(val) {
                    const nextTotal = parseNonNegativeMoney(val, calcTotal());
                    const mult = row.quantity > 0 ? row.quantity : 1;
                    const rowRate = getNewRowVat().rate;
                    if (isWorkRow) {
                      row.price = netPrice(nextTotal, mult, rowRate);
                      row.basePrice = unapplyWorkCardMarkup(row.price);
                    } else {
                      row.price = calcGoodsPriceFromTotal(nextTotal, mult, row.discountPercent, row.discountAmount, row.discountMode, rowRate);
                      if (row.discountPercent > 0 && row.discountMode !== "amount") {
                        row.discountAmount = Math.round(row.price * mult * row.discountPercent) / 100;
                      }
                    }
                    taxSpan.textContent = tableMoneyFmt.format(calcTax());
                    paintPcSum?.();
                    paintPcPrice?.();
                    paintPcDiscount?.();
                    notifySaveBar();
                  },
                  onRevert(snap) {
                    if (snap) {
                      row.price = snap.price;
                      if (isWorkRow) row.basePrice = snap.basePrice;
                      row.discountAmount = snap.discountAmount;
                    }
                    taxSpan.textContent = tableMoneyFmt.format(calcTax());
                    paintPcSum?.();
                    paintPcPrice?.();
                    paintPcDiscount?.();
                    notifySaveBar();
                  },
                  paintDisplay: paintPcTotal,
                });
              }
              tr.append(totalCell);
            }
          } else if (canEditTotal && !row.noAccounting) {
            const totalInput = el("input", undefined, "order-edit-input order-edit-input--price order-edit-input--total");
            totalInput.type = "number";
            totalInput.min = "0";
            totalInput.step = "0.01";
            totalInput.dataset.orderRowTotal = "true";
            totalInput.setAttribute("aria-label", "Сумма");
            totalInput.value = String(calcTotal());
            totalInputRef = totalInput;
            const applyTotal = (normalize) => {
              const nextTotal = parseNonNegativeMoney(totalInput.value, calcTotal());
              if (normalize) totalInput.value = String(nextTotal);
              const mult = row.quantity > 0 ? row.quantity : 1;
              row.price = netPrice(nextTotal, mult, getNewRowVat().rate);
              if (isWorkRow) row.basePrice = unapplyWorkCardMarkup(row.price);
              taxSpan.textContent = tableMoneyFmt.format(calcTax());
              lineSumSpan.textContent = tableMoneyFmt.format(calcLineSum());
              if (priceInputRef) priceInputRef.value = String(row.price);
              if (priceDisplaySpan) priceDisplaySpan.textContent = row.price > 0 ? tableMoneyFmt.format(row.price) : missingDash;
              notifySaveBar();
            };
            totalInput.addEventListener("input", () => applyTotal(false));
            totalInput.addEventListener("change", () => applyTotal(true));
            tr.append(buildCell(col, index, totalInput));
          } else {
            tr.append(buildCell(col, index, sumSpan));
          }
        } else if (col.key === "seller") {
          tr.append(buildCell(
            col,
            index,
            el("span", row.pastedBadge ? "Вставка" : "Новая строка", "order-inline-row__seller-tag"),
            { hideEmptyOnMobile: true },
          ));
        } else if (col.key === "actions") {
          const endActions = el("div", undefined, "order-inline-row__end-actions");
          if (!pcInline && !row.editingSearch) {
            const editBtn = el("button", undefined, "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
            editBtn.type = "button";
            editBtn.dataset.orderRowEdit = "true";
            editBtn.title = "Изменить позицию";
            editBtn.setAttribute("aria-label", "Изменить позицию");
            editBtn.append(editIconSvg());
            editBtn.addEventListener("click", () => {
              row.editingSearch = true;
              row.focusPending = true;
              notify();
            });
            endActions.append(editBtn);
          }
          const removeBtn = el("button", "×", pcInline ? "dg-row-remove" : "order-inline-icon-btn order-inline-icon-btn--remove order-inline-icon-btn--compact");
          removeBtn.type = "button";
          removeBtn.dataset.orderRowRemove = "true";
          removeBtn.title = row.editingSearch ? "Отменить добавление" : "Убрать строку";
          removeBtn.setAttribute("aria-label", row.editingSearch ? "Отменить добавление" : "Убрать строку");
          removeBtn.addEventListener("mousedown", (e) => e.preventDefault());
          removeBtn.addEventListener("click", () => removeNewRow(row.localId));
          endActions.append(removeBtn);

          tr.append(buildCell(col, index, endActions));
        } else {
          tr.append(buildCell(col, index, missingDash, { hideEmptyOnMobile: true }));
        }
      }
      frag.append(tr);
      if (pcInline && row.focusCellKey) {
        const targetKey = row.focusCellKey;
        row.focusCellKey = "";
        requestAnimationFrame(() => {
          if (!tr.isConnected) return;
          const targetCell = tr.querySelector(`[data-dg-edit-cell="${targetKey}"]`);
          if (targetCell) triggerPcCellEdit(targetCell);
          else stepRowCellEditor(tr, "name", 1, { fieldOrder: WORK_INLINE_STEP_ORDER, wrapToNextRow: false });
        });
      }

      // Optional sub-row for Admin inline «Новая работа в 1С»
      if (isAdmin && openWorkCreateTarget?.kind === "newRow" && openWorkCreateTarget.localId === row.localId) {
        const subTr = el("tr", undefined, "order-inline-subrow");
        subTr.setAttribute("role", "row");
        const subTd = document.createElement("td");
        subTd.colSpan = colCount;
        subTd.append(buildCreateWorkForm({
          initialName: openWorkCreateTarget.initialName || row.query.trim(),
          initialPrice: row.price,
          onCreated(work) {
            applyCatalogItemToRow(row, {
              id: work.id,
              name: work.name,
              article: "",
              price: Number(work.price) || 0,
              stock: null,
            });
          },
          onCancel() {
            openWorkCreateTarget = null;
            notify();
          },
        }));
        subTr.append(subTd);
        frag.append(subTr);
      }
    }

    // 2. Saved server draft rows (filtered by table search query)
    const panelServerDrafts = serverDrafts.filter((draft) => {
      if (!matchPanel(draft, panelItemType)) return false;
      const dec = isAdmin ? adminDraftDecisions.get(draft.id) : null;
      return matchesFilterText(
        needle,
        dec?.linkedProduct?.name || draft.name,
        draft.enteredName,
        !hideArticles ? (dec?.linkedProduct?.article || draft.article) : "",
        draft.authorName,
        draft.performerName,
        draft.comment,
      );
    });

    for (const draft of panelServerDrafts) {
      const dec = isAdmin ? getDraftDecision(draft) : null;
      const mechPatchInit = isMechanic ? stagedDraftUpdates.get(draft.id) : null;
      const existsInBase = isMechanic && mechPatchInit?.existsInBase !== undefined
        ? mechPatchInit.existsInBase
        : effectiveDraftExistsInBase(draft);
      const isMarkedRemove = isMechanic && stagedDraftRemovals.has(draft.id);
      const isEditingDraft = isMechanic && editingDraftId === draft.id && !isMarkedRemove;
      const isApprove = isAdmin && dec.mode === "approve";
      const isReject = isAdmin && dec.mode === "reject";

      const tr = el("tr", undefined, "order-table-row--draft");
      tr.setAttribute("role", "row");
      tr.dataset.draftRowId = draft.id;
      tr.dataset.existsInBase = String(existsInBase);
      if (!existsInBase) tr.classList.add("is-missing");
      if (isMarkedRemove || isReject) tr.classList.add("is-removing");
      if (isApprove) tr.classList.add("is-approving");
      if (isEditingDraft) tr.classList.add("is-editing");

      const isWorkDraft = draft.itemType === "work";
      const getDraftQty = () => (isAdmin ? dec.quantity : isMechanic ? (stagedDraftUpdates.get(draft.id)?.quantity ?? draft.quantity) : draft.quantity);
      const getDraftPrice = () => (isAdmin ? dec.price : isMechanic ? (stagedDraftUpdates.get(draft.id)?.price ?? draft.price) : draft.price);
      const getDraftNoWriteOff = () => (isAdmin ? Boolean(dec.noWriteOff) : isMechanic ? Boolean(stagedDraftUpdates.get(draft.id)?.noWriteOff ?? draft.noWriteOff) : Boolean(draft.noWriteOff));
      const getDraftNoAccounting = () => (isAdmin ? Boolean(dec.noAccounting) : isMechanic ? Boolean(stagedDraftUpdates.get(draft.id)?.noAccounting ?? draft.noAccounting) : Boolean(draft.noAccounting));
      const getDraftPerformerId = () => (isAdmin
        ? dec.performerId
        : isMechanic
          ? (stagedDraftUpdates.get(draft.id)?.performerId ?? (draft.performerId || ""))
          : (draft.performerId || ""));
      const setMechDraftPatch = (patchFields) => {
        const prev = stagedDraftUpdates.get(draft.id) ?? {
          quantity: draft.quantity,
          price: draft.price,
          comment: draft.comment || "",
          noWriteOff: Boolean(draft.noWriteOff),
          noAccounting: Boolean(draft.noAccounting),
        };
        const next = { ...prev, ...patchFields };
        const sameQty = Math.abs(next.quantity - draft.quantity) < 0.0001;
        const samePrice = Math.abs(next.price - draft.price) < 0.005;
        const samePerformer = next.performerId === undefined || next.performerId === (draft.performerId || "");
        const sameIdentity = next.productId === undefined && next.name === undefined;
        const sameNoWriteOff = Boolean(next.noWriteOff) === Boolean(draft.noWriteOff);
        const sameNoAccounting = Boolean(next.noAccounting) === Boolean(draft.noAccounting);
        if (sameQty && samePrice && samePerformer && sameIdentity && sameNoWriteOff && sameNoAccounting && (next.comment || "") === (draft.comment || "")) {
          stagedDraftUpdates.delete(draft.id);
        } else {
          stagedDraftUpdates.set(draft.id, next);
        }
      };

      const canEditDraftPrice = isAdmin ? canEditDirectPriceFor(draft.itemType, false) : canEditField("price");
      const canEditDraftQty = canEditField("quantity");
      const canEditDraftTotal = isAdmin ? (isWorkDraft && allowWorkPriceEdit) : canEditField("total");
      let draftPriceInputRef = null;
      let draftPriceSpanRef = null;
      let draftTotalInputRef = null;
      const calcDraftLineSum = () => (getDraftNoAccounting() ? 0 : Math.round(getDraftQty() * getDraftPrice() * 100) / 100);
      const calcDraftTax = () => calcLineTax(calcDraftLineSum(), Number(taxSettings?.vatRate) || 0);
      const calcDraftTotal = () => calcLineTotal(calcDraftLineSum(), calcDraftTax());
      const draftLineSumSpan = el("span", tableMoneyFmt.format(calcDraftLineSum()));
      const draftTaxSpan = el("span", tableMoneyFmt.format(calcDraftTax()));
      const sumSpan = el("span", tableMoneyFmt.format(calcDraftTotal()));
      const refreshDraftSum = () => {
        const lineSum = calcDraftLineSum();
        const tax = calcDraftTax();
        const total = calcLineTotal(lineSum, tax);
        draftLineSumSpan.textContent = tableMoneyFmt.format(lineSum);
        draftTaxSpan.textContent = tableMoneyFmt.format(tax);
        if (draftTotalInputRef) draftTotalInputRef.value = String(total);
        else sumSpan.textContent = tableMoneyFmt.format(total);
      };

      const displayName = dec?.linkedProduct?.name || (isMechanic && mechPatchInit?.name) || draft.name;
      const displayArticle = dec?.linkedProduct?.article
        ?? (isMechanic && mechPatchInit?.article !== undefined ? mechPatchInit.article : draft.article);

      for (const [index, col] of columnSpecs.entries()) {
        if (col.key === "line") {
          tr.append(buildCell(col, index, "+"));
        } else if (col.key === "name") {
          if (isEditingDraft) {
            const editProxy = {
              localId: `draft-edit-${draft.id}`,
              itemType: draft.itemType,
              query: displayName,
              name: displayName,
              productId: mechPatchInit?.productId !== undefined ? mechPatchInit.productId : (draft.productId || null),
              existsInBase,
              focusPending: true,
            };
            const searchNode = buildRowCatalogSearch(editProxy, tr, {
              showTypeSwitch: false,
              onPickCatalog(item) {
                clearFeedback();
                cleanupRowSearch(editProxy.localId);
                cleanupRowUi(editProxy.localId);
                setMechDraftPatch({
                  productId: item.id,
                  name: item.name,
                  article: item.article || "",
                  existsInBase: true,
                  price: Number(item.price) || 0,
                });
                editingDraftId = null;
                notify();
              },
              onPickMissing(rawText) {
                const clean = String(rawText ?? "").trim();
                if (!clean) return;
                clearFeedback();
                cleanupRowSearch(editProxy.localId);
                cleanupRowUi(editProxy.localId);
                setMechDraftPatch({
                  productId: "",
                  name: clean,
                  article: "",
                  existsInBase: false,
                });
                editingDraftId = null;
                notify();
              },
              onQueryInput(q) {
                if (q.length >= 2) {
                  setMechDraftPatch({
                    productId: "",
                    name: q,
                    article: "",
                    existsInBase: false,
                  });
                }
                tr.classList.toggle("is-missing", q.length >= 2);
              },
            });
            tr.append(buildCell(col, index, searchNode));
            continue;
          }

          const box = el("div", undefined, "order-inline-row__info");
          const titleLine = el("div", undefined, "order-draft-row__title-line");

          if (isAdmin) {
            const checkWrap = el("label", undefined, "order-draft-row__check");
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = selectedDraftIds.has(draft.id);
            cb.disabled = !existsInBase && !isReject;
            cb.title = existsInBase
              ? "Выбрать черновик"
              : "Нет в базе 1С — сначала создайте или подберите позицию (или нажмите «Отклонить»)";
            cb.setAttribute("aria-label", `Выбрать черновик ${draft.name}`);
            cb.addEventListener("change", () => {
              if (cb.checked) selectedDraftIds.add(draft.id);
              else selectedDraftIds.delete(draft.id);
              notify();
            });
            checkWrap.append(cb);
            titleLine.append(checkWrap);
          }

          titleLine.append(el("span", displayName, "order-draft-row__name"));

          const draftAction = draft.draftAction || "add";
          if (!existsInBase && draftAction !== "delete") {
            titleLine.append(el("span", "Нет в базе 1С", "order-draft-badge order-draft-badge--missing"));
          } else if (isApprove) {
            titleLine.append(el(
              "span",
              draftAction === "delete" ? "К удалению" : draftAction === "edit" ? "Правка к проведению" : "К проведению",
              "order-draft-badge order-draft-badge--approve",
            ));
          } else if (isReject) {
            titleLine.append(el("span", "Будет отклонён", "order-draft-badge order-draft-badge--reject"));
          } else if (isMarkedRemove) {
            titleLine.append(el("span", "Будет удалён", "order-draft-badge order-draft-badge--reject"));
          } else if (draftAction === "delete") {
            titleLine.append(el("span", "Запрос на удаление", "order-draft-badge order-draft-badge--missing"));
          } else if (draftAction === "edit") {
            titleLine.append(el("span", "Корректировка строки", "order-draft-badge order-draft-badge--linked"));
          } else if (dec?.linkedProduct) {
            titleLine.append(el("span", "Привязано к 1С", "order-draft-badge order-draft-badge--linked"));
          } else {
            titleLine.append(el("span", "Черновик", "order-draft-badge order-draft-badge--pending"));
          }

          if (documentType === "order") {
            titleLine.append(el("span", draft.itemType === "work" ? "Услуга" : "Товар", "order-draft-badge order-draft-badge--type"));
          }
          box.append(titleLine);

          if (draftAction === "edit" || draftAction === "delete") {
            const targetMatch = findCommittedRowForDraft(draft);
            if (targetMatch) {
              const orig = targetMatch.row;
              const diffParts = [];
              if (draftAction === "delete") {
                diffParts.push(`Предложено удалить строку №${orig.lineNumber || (targetMatch.fullIndex + 1)} («${orig.name}»)`);
              } else {
                if (orig.name !== displayName) diffParts.push(`Позиция: ${orig.name} → ${displayName}`);
                const origQty = draft.itemType === "work" ? (orig.multiplier || orig.hours || 1) : orig.quantity;
                if (Math.abs(origQty - getDraftQty()) >= 0.0001) {
                  diffParts.push(`${draft.itemType === "work" ? "Кратность" : "Кол-во"}: ${numberFmt.format(origQty)} → ${numberFmt.format(getDraftQty())}`);
                }
                if (Math.abs((orig.price || 0) - getDraftPrice()) >= 0.005) {
                  diffParts.push(`Цена: ${tableMoneyFmt.format(orig.price || 0)} → ${tableMoneyFmt.format(getDraftPrice())}`);
                }
                if (draft.itemType === "work" && (orig.performer || "") !== (draft.performerName || "")) {
                  diffParts.push(`Исполнитель: ${orig.performer || "—"} → ${draft.performerName || "—"}`);
                }
              }
              if (diffParts.length) {
                box.append(el("div", diffParts.join(" · "), "order-draft-row__diff"));
              }
            }
          }

          const metaParts = [];
          if (draft.authorName) metaParts.push(`Добавил: ${draft.authorName}`);
          const addedText = formatAddedAt(draft.addedAt);
          if (addedText) metaParts.push(addedText);
          if (draft.comment) metaParts.push(draft.comment);
          if (metaParts.length) {
            box.append(el("div", metaParts.join(" · "), "order-draft-row__meta"));
          }

          if (isAdmin) {
            const actions = el("div", undefined, "order-inline-row__actions");
            if (!existsInBase && draftAction !== "delete") {
              const canCreateMissingDraft = draft.itemType === "work" ? allowWorkPriceEdit : canCreateCatalogNomenclature;
              if (canCreateMissingDraft) {
                const createBtn = el("button", draft.itemType === "work" ? "Создать работу" : "Создать товар", "order-edit-btn order-edit-btn--primary order-edit-btn--sm");
                createBtn.type = "button";
                createBtn.addEventListener("click", () => {
                  if (draft.itemType === "work") {
                    openLinkPickerRowId = null;
                    openWorkCreateTarget = { kind: "draft", rowId: draft.id };
                    notify();
                  } else {
                    openCreateNomenclatureDialog({
                      initialName: draft.name,
                      initialArticle: draft.article || "",
                      trigger: createBtn,
                      onCreated(product) {
                        linkDraftToProduct(draft, product, true);
                      },
                      onOpenExisting(existing) {
                        linkDraftToProduct(draft, existing, true);
                      },
                    });
                  }
                });
                actions.append(createBtn);
              }
              const pickBtn = el("button", "Подобрать из базы", "order-edit-btn order-edit-btn--secondary order-edit-btn--sm");
              pickBtn.type = "button";
              pickBtn.addEventListener("click", () => {
                openWorkCreateTarget = null;
                openLinkPickerRowId = openLinkPickerRowId === draft.id ? null : draft.id;
                notify();
              });
              actions.append(pickBtn);
            } else {
              const approveLabel = isApprove
                ? "Убрать из проведения"
                : draftAction === "delete"
                  ? "Подтвердить удаление"
                  : draftAction === "edit"
                    ? "Принять правку"
                    : "Подтвердить";
              const approveBtn = el(
                "button",
                approveLabel,
                isApprove ? "order-edit-btn order-edit-btn--secondary order-edit-btn--sm" : "order-edit-btn order-edit-btn--confirm order-edit-btn--sm",
              );
              approveBtn.type = "button";
              approveBtn.dataset.orderDraftApprove = draft.id;
              approveBtn.addEventListener("click", () => {
                clearFeedback();
                dec.mode = isApprove ? null : "approve";
                if (dec.mode === "approve") selectedDraftIds.add(draft.id);
                notify();
              });
              actions.append(approveBtn);
            }
            const rejectBtn = el(
              "button",
              isReject ? "Вернуть" : "Отклонить",
              isReject ? "order-edit-btn order-edit-btn--secondary order-edit-btn--sm" : "order-edit-btn order-edit-btn--danger order-edit-btn--sm",
            );
            rejectBtn.type = "button";
            rejectBtn.dataset.orderDraftReject = draft.id;
            rejectBtn.addEventListener("click", () => {
              clearFeedback();
              dec.mode = isReject ? null : "reject";
              notify();
            });
            actions.append(rejectBtn);
            box.append(actions);
          }

          tr.append(buildCell(col, index, box));
        } else if (col.key === "article") {
          tr.append(buildCell(col, index, (!hideArticles && displayArticle) ? displayArticle : missingDash, { hideEmptyOnMobile: true }));
        } else if (col.key === "performer") {
          let perfContent = draft.performerName || missingDash;
          if (canEditField("performer") && performers.length > 0) {
            perfContent = buildPerformerCombobox(getDraftPerformerId(), (val) => {
              clearFeedback();
              if (isAdmin) dec.performerId = val;
              else setMechDraftPatch({ performerId: val });
              notifySaveBar();
            }, { panelItemType, disabled: isReject || isMarkedRemove, fallbackName: draft.performerName || "" });
          }
          tr.append(buildCell(col, index, perfContent, { hideEmptyOnMobile: !canEditField("performer") && !draft.performerName }));
        } else if (col.key === "price") {
          if (canEditDraftPrice) {
            const priceInput = el("input", undefined, "order-edit-input order-edit-input--price");
            priceInput.type = "number";
            priceInput.min = "0";
            priceInput.step = "0.01";
            priceInput.dataset.orderDraftPrice = "true";
            priceInput.setAttribute("aria-label", "Цена");
            priceInput.value = String(getDraftPrice());
            priceInput.disabled = isReject || isMarkedRemove;
            draftPriceInputRef = priceInput;
            let draftPriceDirty = false;
            const applyPrice = (normalize) => {
              clearFeedback();
              if (!normalize) draftPriceDirty = true;
              if (!isWorkDraft || !normalize || draftPriceDirty) {
                const entered = parseNonNegativeMoney(priceInput.value, getDraftPrice());
                const nextPrice = isWorkDraft ? applyWorkCardMarkup(entered) : entered;
                if (isAdmin) {
                  if (isWorkDraft) dec.basePrice = entered;
                  dec.price = nextPrice;
                } else {
                  setMechDraftPatch({
                    price: nextPrice,
                    ...(isWorkDraft ? { basePrice: entered } : {}),
                  });
                }
                if (normalize) draftPriceDirty = false;
              }
              if (normalize) priceInput.value = String(getDraftPrice());
              refreshDraftSum();
              notifySaveBar();
            };
            priceInput.addEventListener("input", () => applyPrice(false));
            priceInput.addEventListener("change", () => applyPrice(true));
            tr.append(buildCell(col, index, priceInput));
          } else {
            draftPriceSpanRef = el("span", getDraftPrice() > 0 ? tableMoneyFmt.format(getDraftPrice()) : missingDash);
            tr.append(buildCell(col, index, draftPriceSpanRef));
          }
        } else if (col.key === "quantity" || col.key === "multiplier") {
          if (isMechanic && canEditDraftQty) {
            const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
            qtyInput.type = "number";
            qtyInput.min = "0.001";
            qtyInput.step = "any";
            qtyInput.setAttribute("aria-label", col.key === "multiplier" ? "Кратность" : "Количество");
            qtyInput.value = String(getDraftQty());
            qtyInput.disabled = isMarkedRemove;
            const applyQty = (normalize) => {
              clearFeedback();
              const next = parsePositiveNumber(qtyInput.value, getDraftQty());
              if (normalize) qtyInput.value = String(next);
              setMechDraftPatch({ quantity: next });
              refreshDraftSum();
              notifySaveBar();
            };
            qtyInput.addEventListener("input", () => applyQty(false));
            qtyInput.addEventListener("change", () => applyQty(true));
            tr.append(buildCell(col, index, qtyInput));
          } else if (isAdmin) {
            const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
            qtyInput.type = "number";
            qtyInput.min = "0.001";
            qtyInput.step = "any";
            qtyInput.setAttribute("aria-label", col.key === "multiplier" ? "Кратность" : "Количество");
            qtyInput.value = String(dec.quantity);
            qtyInput.disabled = isReject;
            qtyInput.addEventListener("input", () => {
              dec.quantity = parsePositiveNumber(qtyInput.value, dec.quantity);
              refreshDraftSum();
              notifySaveBar();
            });
            qtyInput.addEventListener("change", () => {
              dec.quantity = parsePositiveNumber(qtyInput.value, dec.quantity);
              qtyInput.value = String(dec.quantity);
              refreshDraftSum();
              notifySaveBar();
            });
            tr.append(buildCell(col, index, qtyInput));
          } else {
            tr.append(buildCell(col, index, numberFmt.format(getDraftQty())));
          }
        } else if (col.key === "cancelled") {
          tr.append(buildCell(col, index, ""));
        } else if (col.key === "noWriteOff" || col.key === "noAccounting") {
          if (isWorkDraft) {
            tr.append(buildCell(col, index, ""));
          } else {
            const draftFlags = { noWriteOff: getDraftNoWriteOff(), noAccounting: getDraftNoAccounting() };
            tr.append(buildCell(col, index, flagControl(col, draftFlags, isReject || isMarkedRemove, (val) => {
              clearFeedback();
              if (isAdmin) dec[col.key] = val;
              else setMechDraftPatch({ [col.key]: val });
            })));
          }
        } else if (col.key === "sum") {
          if (!taxSettings?.vat && canEditDraftTotal && !getDraftNoAccounting()) {
            const sumInput = el("input", undefined, "order-edit-input order-edit-input--price order-edit-input--total");
            sumInput.type = "number";
            sumInput.min = "0";
            sumInput.step = "0.01";
            sumInput.setAttribute("aria-label", "Сумма");
            sumInput.value = String(calcDraftLineSum());
            sumInput.disabled = isReject || isMarkedRemove;
            draftTotalInputRef = sumInput;
            const applySum = (normalize) => {
              clearFeedback();
              const nextSum = parseNonNegativeMoney(sumInput.value, calcDraftLineSum());
              if (normalize) sumInput.value = String(nextSum);
              const q = getDraftQty() > 0 ? getDraftQty() : 1;
              const nextPrice = Math.round((nextSum / q) * 100) / 100;
              if (isAdmin) {
                if (isWorkDraft) dec.basePrice = unapplyWorkCardMarkup(nextPrice);
                dec.price = nextPrice;
              } else {
                setMechDraftPatch({
                  price: nextPrice,
                  ...(isWorkDraft ? { basePrice: unapplyWorkCardMarkup(nextPrice) } : {}),
                });
              }
              if (draftPriceInputRef) draftPriceInputRef.value = String(nextPrice);
              if (draftPriceSpanRef) draftPriceSpanRef.textContent = nextPrice > 0 ? tableMoneyFmt.format(nextPrice) : missingDash;
              notifySaveBar();
            };
            sumInput.addEventListener("input", () => applySum(false));
            sumInput.addEventListener("change", () => applySum(true));
            tr.append(buildCell(col, index, sumInput));
          } else {
            tr.append(buildCell(col, index, draftLineSumSpan));
          }
        } else if (col.key === "vatRate") {
          const defVat = getDefaultVatRateOption();
          const label = taxSettings?.vat ? (defVat?.name || (taxSettings.vatRate ? `${taxSettings.vatRate}%` : missingDash)) : missingDash;
          tr.append(buildCell(col, index, label));
        } else if (col.key === "tax") {
          tr.append(buildCell(col, index, draftTaxSpan));
        } else if (col.key === "total") {
          if (canEditDraftTotal && !getDraftNoAccounting()) {
            const totalInput = el("input", undefined, "order-edit-input order-edit-input--price order-edit-input--total");
            totalInput.type = "number";
            totalInput.min = "0";
            totalInput.step = "0.01";
            totalInput.setAttribute("aria-label", "Сумма");
            totalInput.value = String(calcDraftTotal());
            totalInput.disabled = isReject || isMarkedRemove;
            draftTotalInputRef = totalInput;
            const applyTotal = (normalize) => {
              clearFeedback();
              const nextTotal = parseNonNegativeMoney(totalInput.value, calcDraftTotal());
              if (normalize) totalInput.value = String(nextTotal);
              const q = getDraftQty() > 0 ? getDraftQty() : 1;
              const nextPrice = Math.round((nextTotal / q) * 100) / 100;
              if (isAdmin) {
                if (isWorkDraft) dec.basePrice = unapplyWorkCardMarkup(nextPrice);
                dec.price = nextPrice;
              } else {
                setMechDraftPatch({
                  price: nextPrice,
                  ...(isWorkDraft ? { basePrice: unapplyWorkCardMarkup(nextPrice) } : {}),
                });
              }
              if (draftPriceInputRef) draftPriceInputRef.value = String(nextPrice);
              if (draftPriceSpanRef) draftPriceSpanRef.textContent = nextPrice > 0 ? tableMoneyFmt.format(nextPrice) : missingDash;
              notifySaveBar();
            };
            totalInput.addEventListener("input", () => applyTotal(false));
            totalInput.addEventListener("change", () => applyTotal(true));
            tr.append(buildCell(col, index, totalInput));
          } else {
            tr.append(buildCell(col, index, sumSpan));
          }
        } else if (col.key === "seller") {
          const added = formatAddedAt(draft.addedAt);
          let sellerContent = missingDash;
          if (draft.authorName || added) {
            const stack = el("div", undefined, "repair-order-seller-stack");
            if (draft.authorName) stack.append(el("span", draft.authorName, "repair-order-seller-name"));
            if (added) stack.append(el("span", added, "repair-order-added-at"));
            sellerContent = stack;
          }
          tr.append(buildCell(col, index, sellerContent, { hideEmptyOnMobile: true }));
        } else if (col.key === "actions") {
          if (isMechanic) {
            const endActions = el("div", undefined, "order-inline-row__end-actions");
            if (isMarkedRemove) {
              const restoreBtn = el("button", "↩", "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
              restoreBtn.type = "button";
              restoreBtn.dataset.orderDraftRestore = "true";
              restoreBtn.title = "Вернуть черновик";
              restoreBtn.setAttribute("aria-label", "Вернуть черновик");
              restoreBtn.addEventListener("click", () => {
                clearFeedback();
                stagedDraftRemovals.delete(draft.id);
                notify();
              });
              endActions.append(restoreBtn);
            } else {
              if (isEditingDraft) {
                const doneBtn = el("button", "↩", "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
                doneBtn.type = "button";
                doneBtn.title = "Завершить изменение";
                doneBtn.setAttribute("aria-label", "Завершить изменение");
                doneBtn.addEventListener("mousedown", (e) => e.preventDefault());
                doneBtn.addEventListener("click", () => {
                  cleanupRowSearch(`draft-edit-${draft.id}`);
                  cleanupRowUi(`draft-edit-${draft.id}`);
                  editingDraftId = null;
                  notify();
                });
                endActions.append(doneBtn);
              } else {
                const editBtn = el("button", undefined, "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
                editBtn.type = "button";
                editBtn.dataset.orderDraftEdit = "true";
                editBtn.title = "Изменить позицию";
                editBtn.setAttribute("aria-label", "Изменить позицию");
                editBtn.append(editIconSvg());
                editBtn.addEventListener("click", () => {
                  editingDraftId = draft.id;
                  notify();
                });
                endActions.append(editBtn);
              }
              const removeBtn = el("button", "×", "order-inline-icon-btn order-inline-icon-btn--remove order-inline-icon-btn--compact");
              removeBtn.type = "button";
              removeBtn.dataset.orderDraftRemove = "true";
              removeBtn.title = "Удалить черновик";
              removeBtn.setAttribute("aria-label", "Удалить черновик");
              removeBtn.addEventListener("mousedown", (e) => e.preventDefault());
              removeBtn.addEventListener("click", () => {
                clearFeedback();
                if (editingDraftId === draft.id) {
                  cleanupRowSearch(`draft-edit-${draft.id}`);
                  cleanupRowUi(`draft-edit-${draft.id}`);
                  editingDraftId = null;
                }
                stagedDraftRemovals.add(draft.id);
                notify();
              });
              endActions.append(removeBtn);
            }
            tr.append(buildCell(col, index, endActions));
          } else {
            tr.append(buildCell(col, index, "", { hideEmptyOnMobile: true }));
          }
        } else {
          tr.append(buildCell(col, index, missingDash, { hideEmptyOnMobile: true }));
        }
      }
      frag.append(tr);

      // Expandable sub-row for Admin inline link picker or create-work form
      if (isAdmin && openLinkPickerRowId === draft.id) {
        const subTr = el("tr", undefined, "order-inline-subrow");
        subTr.setAttribute("role", "row");
        subTr.dataset.draftSubrowFor = draft.id;
        const subTd = document.createElement("td");
        subTd.colSpan = colCount;
        subTd.append(buildInlineLinkPicker(draft));
        subTr.append(subTd);
        frag.append(subTr);
      } else if (isAdmin && openWorkCreateTarget?.kind === "draft" && openWorkCreateTarget.rowId === draft.id) {
        const subTr = el("tr", undefined, "order-inline-subrow");
        subTr.setAttribute("role", "row");
        subTr.dataset.draftSubrowFor = draft.id;
        const subTd = document.createElement("td");
        subTd.colSpan = colCount;
        subTd.append(buildCreateWorkForm({
          initialName: draft.name,
          initialPrice: dec.price,
          onCreated(work) {
            linkDraftToProduct(draft, work, true);
          },
          onCancel() {
            openWorkCreateTarget = null;
            notify();
          },
        }));
        subTr.append(subTd);
        frag.append(subTr);
      }
    }

    // 3. Staged restored rows from ОтмененныеЗапасы (moved up into active table immediately on «Вернуть в заказ»)
    for (const item of stagedCancelledRestores.values()) {
      const itemType = item.isWork ? "work" : "goods";
      if (documentType !== "order" && itemType !== panelItemType) continue;
      if (needle && !`${item.name || ""} ${item.article || ""}`.toLocaleLowerCase("ru-RU").includes(needle)) continue;
      const tr = el("tr", undefined, "order-inline-row is-restored-cancelled");
      tr.setAttribute("role", "row");
      const qtyVal = Number(item.quantity) || 1;
      const priceVal = Number(item.price) || 0;
      const totalVal = Math.round(priceVal * qtyVal * (item.isWork && item.multiplier > 0 ? item.multiplier : 1) * 100) / 100;
      columnSpecs.forEach((col, index) => {
        if (col.key === "line") {
          tr.append(buildCell(col, index, "+"));
        } else if (col.key === "name") {
          const wrap = el("span", undefined, "dg-restored-name");
          wrap.append(el("span", item.name || "—"), el("span", "Возвращён", "dg-cancelled-row__tag dg-cancelled-row__tag--restore"));
          tr.append(buildCell(col, index, wrap));
        } else if (col.key === "article") {
          tr.append(buildCell(col, index, item.article || ""));
        } else if (col.key === "quantity" || col.key === "multiplier") {
          tr.append(buildCell(col, index, numberFmt.format(item.isWork && col.key === "multiplier" ? (item.multiplier || 1) : qtyVal)));
        } else if (col.key === "price") {
          tr.append(buildCell(col, index, tableMoneyFmt.format(priceVal)));
        } else if (col.key === "sum" || col.key === "total") {
          tr.append(buildCell(col, index, tableMoneyFmt.format(totalVal)));
        } else if (col.key === "performer") {
          tr.append(buildCell(col, index, item.performer || ""));
        } else if (col.key === "cancelled") {
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = false;
          cb.setAttribute("aria-label", "Отменён");
          cb.title = "Вернуть обратно в отменённые";
          cb.onclick = (event) => event.stopPropagation();
          cb.onchange = () => {
            clearFeedback();
            stagedCancelledRestores.delete(item.lineNumber);
            notify();
          };
          tr.append(buildCell(col, index, cb));
        } else {
          tr.append(buildCell(col, index, ""));
        }
      });
      frag.append(tr);
    }

    return frag;
  };

  // --- Admin Committed Rows: Selection, Editing, Deletion, Copy & Paste ---
  const getCommittedSelectionStats = (panelItemType, indexedVisibleRows) => {
    const selectedSet = selectedCommittedKeys[panelItemType];
    if (!isAdmin || !selectedSet || !indexedVisibleRows.length) {
      return { total: 0, selectedVisible: 0, allSelected: false, someSelected: false };
    }
    let selectedVisible = 0;
    for (const { row, fullIndex } of indexedVisibleRows) {
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (selectedSet.has(key)) selectedVisible += 1;
    }
    return {
      total: indexedVisibleRows.length,
      selectedVisible,
      allSelected: selectedVisible === indexedVisibleRows.length && indexedVisibleRows.length > 0,
      someSelected: selectedVisible > 0 && selectedVisible < indexedVisibleRows.length,
    };
  };

  const toggleSelectCommitted = (panelItemType, key, checked) => {
    const selectedSet = selectedCommittedKeys[panelItemType];
    if (!selectedSet) return;
    if (checked) selectedSet.add(key);
    else selectedSet.delete(key);
    notify();
  };

  const toggleSelectAllCommitted = (panelItemType, indexedVisibleRows, checked) => {
    const selectedSet = selectedCommittedKeys[panelItemType];
    if (!selectedSet) return;
    for (const { row, fullIndex } of indexedVisibleRows) {
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (checked) selectedSet.add(key);
      else selectedSet.delete(key);
    }
    notify();
  };

  const getClipboardInfo = (panelItemType) => {
    if (!isAdmin) return null;
    const clip = readOrderClipboard();
    if (!clip) return null;
    const compatible = documentType === "order"
      ? (clip.itemType === "goods" || clip.itemType === "work")
      : clip.itemType === panelItemType;
    if (!compatible) return null;
    return {
      count: clip.items.length,
      itemType: clip.itemType,
      sourceNumber: clip.sourceNumber || "",
      items: clip.items,
    };
  };

  const copySelectedCommitted = (panelItemType, allCommittedRows) => {
    if (!isAdmin) return;
    const selectedSet = selectedCommittedKeys[panelItemType];
    if (!selectedSet || selectedSet.size === 0) return;

    const copied = [];
    let skippedTemp = 0;
    for (let fullIndex = 0; fullIndex < allCommittedRows.length; fullIndex += 1) {
      const row = allCommittedRows[fullIndex];
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (!selectedSet.has(key)) continue;
      const patch = stagedCommittedUpdates.get(key);
      const productId = patch?.productId || row.productId || "";
      if (!productId) {
        skippedTemp += 1;
        continue;
      }
      if (panelItemType === "work") {
        const qty = patch ? patch.quantity : (row.multiplier > 0 ? row.multiplier : (row.hours > 0 ? row.hours : 1));
        const price = patch ? patch.price : (Number(row.price) || 0);
        const performerId = patch ? patch.performerId : (row.performerId || "");
        const performerName = patch ? patch.performerName : (row.performer || "");
        copied.push({
          itemType: "work",
          productId,
          name: patch?.name || row.name,
          quantity: qty,
          price,
          performerId,
          performerName,
        });
      } else {
        const qty = patch ? patch.quantity : (Number(row.quantity) || 1);
        const price = patch ? patch.price : (Number(row.price) || 0);
        copied.push({
          itemType: "goods",
          productId,
          name: patch?.name || row.name,
          article: patch?.article ?? (row.article || ""),
          stock: typeof (patch?.stock ?? row.stock) === "number" ? (patch?.stock ?? row.stock) : null,
          quantity: qty,
          price,
          discountPercent: Number(row.discountPercent) || 0,
          discountAmount: Number(row.discountAmount) || 0,
          priceFromSupplierOrder: !patch?.changedProduct && row.priceFromSupplierOrder === true,
        });
      }
    }

    if (!copied.length) {
      clipboardFeedback = {
        tone: "warn",
        text: "Нельзя скопировать выбранные позиции: у них не указана номенклатура в базе 1С.",
      };
      notify();
      return;
    }

    writeOrderClipboard({
      version: 1,
      itemType: panelItemType,
      copiedAt: new Date().toISOString(),
      sourceDocumentId: documentId,
      sourceNumber: documentNumber || "",
      items: copied,
    });
    selectedSet.clear();
    clipboardFeedback = {
      tone: "info",
      text: skippedTemp > 0
        ? `Скопировано позиций: ${copied.length} (пропущено без номенклатуры 1С: ${skippedTemp}).`
        : `Скопировано позиций: ${copied.length}. Откройте нужный заказ и нажмите «Вставить».`,
    };
    notify();
  };

  const deleteSelectedCommitted = (panelItemType, allCommittedRows) => {
    if (!isAdmin) return;
    const selectedSet = selectedCommittedKeys[panelItemType];
    if (!selectedSet || selectedSet.size === 0) return;
    clearFeedback();
    for (let fullIndex = 0; fullIndex < allCommittedRows.length; fullIndex += 1) {
      const row = allCommittedRows[fullIndex];
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (!selectedSet.has(key)) continue;
      stagedCommittedDeletions.set(key, {
        itemType: panelItemType,
        rowId: row.rowId || "",
        lineNumber: row.lineNumber || (fullIndex + 1),
      });
      if (editingCommittedKey === key) {
        cleanupRowSearch(`committed-edit-${key}`);
        cleanupRowUi(`committed-edit-${key}`);
        editingCommittedKey = null;
      }
    }
    selectedSet.clear();
    notify();
  };

  const insertPastedItems = (panelItemType, preparedItems, feedbackObj = null) => {
    for (let i = preparedItems.length - 1; i >= 0; i -= 1) {
      const item = preparedItems[i];
      const pastedItemType = documentType === "order" ? (item.itemType === "work" ? "work" : "goods") : panelItemType;
      const pastedPrice = Number(item.price) || 0;
      stagedNewRows.unshift({
        localId: `row-${localSeq++}`,
        itemType: pastedItemType,
        productId: item.productId,
        existsInBase: true,
        confirmedMissing: false,
        editingSearch: false,
        query: item.name,
        name: item.name,
        article: item.article || "",
        stock: typeof item.stock === "number" ? item.stock : null,
        quantity: item.quantity > 0 ? item.quantity : 1,
        price: pastedPrice,
        ...(pastedItemType === "work" ? { basePrice: unapplyWorkCardMarkup(pastedPrice) } : {}),
        performerId: item.performerId || "",
        performerName: item.performerName || "",
        discountPercent: Number(item.discountPercent) || 0,
        discountAmount: Number(item.discountAmount) || 0,
        priceFromSupplierOrder: item.priceFromSupplierOrder === true,
        preserveOriginalPrice: item.preserveOriginalPrice === true,
        pastedBadge: true,
        comment: "",
        focusPending: false,
      });
    }
    pastePrompt = null;
    clipboardFeedback = feedbackObj;
    notify();
  };

  const startPaste = (panelItemType) => {
    if (!isAdmin) return;
    const clip = getClipboardInfo(panelItemType);
    if (!clip) return;
    clearFeedback();
    const hasGoods = clip.items.some((it) => it.itemType !== "work");
    if (!hasGoods) {
      // Works paste immediately without asking for price recalculation (0 network calls)
      insertPastedItems(
        panelItemType,
        clip.items.map((it) => ({
          ...it,
          preserveOriginalPrice: true,
        })),
        { tone: "info", text: `Вставлено работ: ${clip.items.length}. Нажмите «Провести» для проведения.` },
      );
      return;
    }
    pastePrompt = {
      panelItemType,
      items: clip.items,
      sourceNumber: clip.sourceNumber,
      loadingPrices: false,
      error: "",
    };
    notify();
  };

  const executeGoodsPaste = async (mode) => {
    if (!pastePrompt || pastePrompt.loadingPrices) return;
    const { panelItemType, items } = pastePrompt;
    if (mode === "original") {
      insertPastedItems(
        panelItemType,
        items.map((it) => ({
          ...it,
          preserveOriginalPrice: true,
        })),
        { tone: "info", text: `Вставлено позиций (исходные цены): ${items.length}. Нажмите «Провести» для проведения.` },
      );
      return;
    }

    // mode === "actual": resolve current 1C prices in 1 batch for all non-blue items
    const idsToResolve = [...new Set(
      items
        .filter((it) => it.itemType !== "work" && !it.priceFromSupplierOrder && it.productId)
        .map((it) => it.productId),
    )];

    const priceMap = new Map();
    if (idsToResolve.length > 0) {
      pastePrompt.loadingPrices = true;
      pastePrompt.error = "";
      notify();
      try {
        const res = await fetch(`/api/repairs/${encodeURIComponent(documentId)}/resolve-prices`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productIds: idsToResolve }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!res.ok || !Array.isArray(payload?.items)) {
          throw new Error(payload?.message || "Не удалось рассчитать актуальные цены в 1С.");
        }
        for (const entry of payload.items) {
          priceMap.set(entry.productId, Number(entry.price) || 0);
        }
      } catch (error) {
        if (error?.name === "AbortError") return;
        if (pastePrompt) {
          pastePrompt.loadingPrices = false;
          pastePrompt.error = error instanceof Error ? error.message : "Ошибка расчёта актуальных цен.";
          notify();
        }
        return;
      }
    }

    let zeroPriceCount = 0;
    const prepared = items.map((it) => {
      if (it.itemType === "work") {
        return { ...it, preserveOriginalPrice: true };
      }
      if (it.priceFromSupplierOrder) {
        // Blue supplier-order prices are always preserved without recalculation (matching 1C extension)
        return { ...it, priceFromSupplierOrder: true, preserveOriginalPrice: true };
      }
      const actualPrice = priceMap.get(it.productId) ?? 0;
      if (actualPrice <= 0) zeroPriceCount += 1;
      const qty = it.quantity > 0 ? it.quantity : 1;
      const discPct = Number(it.discountPercent) || 0;
      const discAmt = discPct > 0 ? Math.round(actualPrice * qty * discPct) / 100 : 0;
      return {
        ...it,
        price: actualPrice,
        discountPercent: discPct,
        discountAmount: discAmt,
        priceFromSupplierOrder: false,
        preserveOriginalPrice: false,
      };
    });

    insertPastedItems(
      panelItemType,
      prepared,
      zeroPriceCount > 0
        ? {
          tone: "warn",
          text: `Вставлено по актуальным ценам: ${prepared.length}. Внимание: у ${zeroPriceCount} поз. актуальная цена в 1С равна 0 ₽ — проверьте перед сохранением.`,
        }
        : {
          tone: "info",
          text: `Вставлено по актуальным ценам: ${prepared.length}. Нажмите «Провести» для проведения.`,
        },
    );
  };

  const buildPastePromptBar = (panelItemType) => {
    if (!isAdmin || !pastePrompt || pastePrompt.panelItemType !== panelItemType) return null;
    const box = el("div", undefined, "order-paste-prompt");
    box.dataset.orderPastePrompt = "true";

    const info = el("div", undefined, "order-paste-prompt__info");
    const count = pastePrompt.items.length;
    const fromText = pastePrompt.sourceNumber ? ` из заказа № ${pastePrompt.sourceNumber}` : "";
    info.append(el("strong", `Вставка ${count} поз.${fromText}: какие цены использовать?`, "order-paste-prompt__title"));

    const blueCount = pastePrompt.items.filter((it) => it.priceFromSupplierOrder).length;
    if (blueCount > 0) {
      info.append(el(
        "span",
        `У ${blueCount} поз. цена из заказа поставщика (синяя) — она сохранится без пересчёта в обоих режимах.`,
        "order-paste-prompt__note",
      ));
    }
    if (pastePrompt.error) {
      info.append(el("span", pastePrompt.error, "order-paste-prompt__error"));
    }

    const actions = el("div", undefined, "order-paste-prompt__actions");
    const actualBtn = el(
      "button",
      pastePrompt.loadingPrices ? "Расчёт цен…" : "Пересчитать по актуальным ценам",
      "order-edit-btn order-edit-btn--primary order-edit-btn--sm",
    );
    actualBtn.type = "button";
    actualBtn.dataset.orderPasteMode = "actual";
    actualBtn.disabled = pastePrompt.loadingPrices;
    actualBtn.addEventListener("click", () => void executeGoodsPaste("actual"));

    const originalBtn = el(
      "button",
      "Сохранить исходные цены",
      "order-edit-btn order-edit-btn--secondary order-edit-btn--sm",
    );
    originalBtn.type = "button";
    originalBtn.dataset.orderPasteMode = "original";
    originalBtn.disabled = pastePrompt.loadingPrices;
    originalBtn.addEventListener("click", () => void executeGoodsPaste("original"));

    const cancelBtn = el("button", "Отмена", "order-edit-btn order-edit-btn--ghost order-edit-btn--sm");
    cancelBtn.type = "button";
    cancelBtn.dataset.orderPasteCancel = "true";
    cancelBtn.disabled = pastePrompt.loadingPrices;
    cancelBtn.addEventListener("click", () => {
      pastePrompt = null;
      notify();
    });

    actions.append(actualBtn, ...(!forbidGoodsPriceEdit ? [originalBtn] : []), cancelBtn);
    box.append(info, actions);
    return box;
  };

  const buildCommittedBulkBar = (panelItemType, allCommittedRows, { pcCompact = false } = {}) => {
    if (!isAdmin) return null;
    if (pcCompact) return null;
    const selectedSet = selectedCommittedKeys[panelItemType];
    const selectedCount = selectedSet ? selectedSet.size : 0;
    const showFeedback = Boolean(clipboardFeedback);
    if (selectedCount === 0 && !showFeedback) return null;

    const wrap = el("div", undefined, "order-committed-bars");

    if (selectedCount > 0) {
      const bar = el("div", undefined, "order-committed-bulk-bar");
      bar.dataset.orderCommittedBulkBar = panelItemType;
      if (!pcCompact) {
        bar.append(el("span", `Выбрано позиций: ${selectedCount}`, "order-committed-bulk-bar__count"));
      }

      const actions = el("div", undefined, "order-committed-bulk-bar__actions");
      const clearBtn = el("button", "Снять выбор", "order-edit-btn order-edit-btn--ghost order-edit-btn--sm");
      clearBtn.type = "button";
      clearBtn.addEventListener("click", () => {
        selectedSet.clear();
        notify();
      });

      if (documentType === "workOrder" && panelItemType === "goods" && performers.length > 0) {
        let bulkPerfId = "";
        let bulkPerfName = "";
        const perfGroup = el("div", undefined, "order-committed-bulk-bar__performer");
        const perfCombo = buildPerformerCombobox("", (val, labelName) => {
          bulkPerfId = val || "";
          bulkPerfName = labelName || "";
          applyPerfBtn.disabled = !bulkPerfId;
        }, { panelItemType: "goods" });
        const applyPerfBtn = el("button", pcCompact ? "Назначить механика" : `Назначить механика (${selectedCount})`, "order-edit-btn order-edit-btn--secondary order-edit-btn--sm");
        applyPerfBtn.type = "button";
        applyPerfBtn.dataset.orderBulkAssignPerformer = "goods";
        applyPerfBtn.disabled = true;
        applyPerfBtn.addEventListener("click", () => {
          if (!bulkPerfId) return;
          assignPerformerToCommittedKeys("goods", allCommittedRows, [...selectedSet], bulkPerfId, bulkPerfName);
          selectedSet.clear();
          notify();
        });
        perfGroup.append(perfCombo, applyPerfBtn);
        actions.append(perfGroup);
      }

      if (!pcCompact) {
        const copyBtn = el("button", `Копировать (${selectedCount})`, "order-edit-btn order-edit-btn--secondary order-edit-btn--sm");
        copyBtn.type = "button";
        copyBtn.dataset.orderCopySelected = panelItemType;
        copyBtn.addEventListener("click", () => copySelectedCommitted(panelItemType, allCommittedRows));

        const deleteBtn = el("button", `Удалить выбранные (${selectedCount})`, "order-edit-btn order-edit-btn--danger order-edit-btn--sm");
        deleteBtn.type = "button";
        deleteBtn.dataset.orderDeleteSelected = panelItemType;
        deleteBtn.addEventListener("click", () => deleteSelectedCommitted(panelItemType, allCommittedRows));

        actions.append(copyBtn, deleteBtn);
      }

      actions.append(clearBtn);
      bar.append(actions);
      wrap.append(bar);
    }

    if (showFeedback) {
      const banner = el("div", undefined, `order-clipboard-banner order-clipboard-banner--${clipboardFeedback.tone}`);
      banner.setAttribute("role", "status");
      banner.append(el("span", clipboardFeedback.text));
      const dismissBtn = el("button", "×", "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
      dismissBtn.type = "button";
      dismissBtn.setAttribute("aria-label", "Скрыть уведомление");
      dismissBtn.addEventListener("click", () => {
        clipboardFeedback = null;
        notify();
      });
      banner.append(dismissBtn);
      wrap.append(banner);
    }

    return wrap;
  };

  // --- Discounts (per-row & document-level for goods, matching 1C) ---
  const buildDiscountInputs = ({ getGross, getPct, getAmt, onChange, pctAttr, amtAttr }) => {
    const wrap = el("div", undefined, "order-discount-inputs");
    const maxPct = maxManualDiscountPct();

    const pctWrap = el("label", undefined, "order-discount-inputs__field");
    const pctInput = el("input", undefined, "order-edit-input order-edit-input--disc-pct");
    pctInput.type = "number";
    pctInput.min = "0";
    pctInput.max = String(maxPct);
    pctInput.step = "0.01";
    pctInput.placeholder = "0";
    pctInput.setAttribute("aria-label", "Скидка, %");
    if (pctAttr) pctInput.setAttribute(pctAttr, "true");
    pctInput.value = getPct() > 0 ? String(getPct()) : "";
    pctWrap.append(pctInput, el("span", "%", "order-discount-inputs__unit"));

    const amtWrap = el("label", undefined, "order-discount-inputs__field");
    const amtInput = el("input", undefined, "order-edit-input order-edit-input--disc-amt");
    amtInput.type = "number";
    amtInput.min = "0";
    amtInput.step = "0.01";
    amtInput.placeholder = "0";
    amtInput.setAttribute("aria-label", "Скидка, ₽");
    if (amtAttr) amtInput.setAttribute(amtAttr, "true");
    amtInput.value = getAmt() > 0 ? String(getAmt()) : "";
    amtWrap.append(amtInput, el("span", "₽", "order-discount-inputs__unit"));

    const applyPct = (normalize) => {
      const capPct = maxManualDiscountPct();
      const raw = pctInput.value.trim();
      const pct = raw === "" ? 0 : Math.min(capPct, parseNonNegativeMoney(raw, getPct()));
      const gross = Math.max(0, getGross());
      const amt = Math.round(gross * pct) / 100;
      if (normalize) pctInput.value = pct > 0 ? String(pct) : "";
      amtInput.value = amt > 0 ? String(amt) : "";
      onChange({ discountPercent: pct, discountAmount: amt, discountMode: "percent" });
    };

    const applyAmt = (normalize) => {
      const capPct = maxManualDiscountPct();
      const raw = amtInput.value.trim();
      const gross = Math.max(0, getGross());
      const maxAmt = Math.round(gross * capPct) / 100;
      const amt = raw === "" ? 0 : Math.min(maxAmt, parseNonNegativeMoney(raw, getAmt()));
      const pct = gross > 0 ? Math.round((amt / gross) * 10000) / 100 : 0;
      if (normalize) amtInput.value = amt > 0 ? String(amt) : "";
      pctInput.value = pct > 0 ? String(pct) : "";
      onChange({ discountPercent: pct, discountAmount: amt, discountMode: "amount" });
    };

    pctInput.addEventListener("input", () => applyPct(false));
    pctInput.addEventListener("change", () => applyPct(true));
    amtInput.addEventListener("input", () => applyAmt(false));
    amtInput.addEventListener("change", () => applyAmt(true));

    wrap.append(pctWrap, amtWrap);
    return wrap;
  };

  const computeGoodsDiscountSummary = () => {
    const committed = getCommittedRows();
    const committedGoods = committed.goods || [];
    let discountableGross = 0;
    let totalDiscountAmount = 0;
    let goodsNetTotal = 0;
    let discountableCount = 0;

    for (let fullIndex = 0; fullIndex < committedGoods.length; fullIndex += 1) {
      const row = committedGoods[fullIndex];
      const key = committedRowKey("goods", row, fullIndex);
      if (stagedCommittedDeletions.has(key)) continue;
      const cancelInfo = stagedCommittedCancellations.get(key);
      const patch = stagedCommittedUpdates.get(key);
      if (patch?.noAccounting ?? row.noAccounting) continue;
      const rawQty = patch ? patch.quantity : (Number(row.quantity) || 0);
      const qty = cancelInfo ? Math.max(0, Math.round((rawQty - cancelInfo.quantity) * 1000) / 1000) : rawQty;
      if (qty <= 0) continue;
      const price = patch ? patch.price : (Number(row.price) || 0);
      const gross = Math.round(price * qty * 100) / 100;
      const discAmt = patch
        ? (patch.discountMode === "amount"
          ? Math.min(patch.discountAmount || 0, gross)
          : (patch.discountPercent > 0 ? Math.round(gross * patch.discountPercent) / 100 : Math.min(patch.discountAmount || 0, gross)))
        : (cancelInfo && rawQty > 0 ? Math.round((Number(row.discountAmount) || 0) * (qty / rawQty) * 100) / 100 : (Number(row.discountAmount) || 0));
      const net = Math.max(0, Math.round((gross - discAmt) * 100) / 100);
      const effVat = resolveRowVat(row, patch);
      const lineTotal = (patch || cancelInfo || isHeaderVatChanged())
        ? grossTotal(net, effVat.rate)
        : Number(row.total ?? net);
      goodsNetTotal = Math.round((goodsNetTotal + lineTotal) * 100) / 100;
      totalDiscountAmount = Math.round((totalDiscountAmount + discAmt) * 100) / 100;
      if (!row.noDiscount) {
        discountableGross = Math.round((discountableGross + gross) * 100) / 100;
        discountableCount += 1;
      }
    }

    for (const row of stagedNewRows) {
      if (documentType !== "order" && row.itemType !== "goods") continue;
      if (isAdmin && ((!row.productId && !row.temporary) || row.noAccounting)) continue;
      if (isMechanic) continue;
      const gross = Math.round(row.quantity * row.price * 100) / 100;
      let discAmt = 0;
      if (row.discountMode === "amount" || (row.preserveOriginalPrice && row.discountAmount > 0 && row.discountMode !== "percent")) {
        discAmt = Math.min(row.discountAmount || 0, gross);
      } else if (row.discountPercent > 0) {
        discAmt = Math.round(gross * row.discountPercent) / 100;
      } else if (row.discountAmount > 0) {
        discAmt = Math.min(row.discountAmount, gross);
      }
      const net = Math.max(0, Math.round((gross - discAmt) * 100) / 100);
      const newRate = resolveRowVat(row).rate;
      goodsNetTotal = Math.round((goodsNetTotal + grossTotal(net, newRate)) * 100) / 100;
      totalDiscountAmount = Math.round((totalDiscountAmount + discAmt) * 100) / 100;
      discountableGross = Math.round((discountableGross + gross) * 100) / 100;
      discountableCount += 1;
    }

    for (const item of stagedCancelledRestores.values()) {
      if (item.isWork && documentType !== "order") continue;
      const lineTotal = Math.round((Number(item.price) || 0) * (Number(item.quantity) || 0) * 100) / 100;
      goodsNetTotal = Math.round((goodsNetTotal + lineTotal) * 100) / 100;
    }

    const totalDiscountPercent = discountableGross > 0
      ? Math.round((totalDiscountAmount / discountableGross) * 10000) / 100
      : 0;
    return { discountableGross, discountableCount, totalDiscountAmount, totalDiscountPercent, goodsNetTotal };
  };

  const computeLiveTotals = () => {
    const goodsSummary = computeGoodsDiscountSummary();
    const committed = getCommittedRows();
    const committedWork = committed.work || [];
    const workMarkupChanged = isWorkCardMarkupEnabled() !== isInitialWorkCardMarkupEnabled();
    let workNetTotal = 0;
    for (let fullIndex = 0; fullIndex < committedWork.length; fullIndex += 1) {
      const row = committedWork[fullIndex];
      const key = committedRowKey("work", row, fullIndex);
      if (stagedCommittedDeletions.has(key) || stagedCommittedCancellations.has(key)) continue;
      const patch = stagedCommittedUpdates.get(key);
      if (patch || isHeaderVatChanged() || workMarkupChanged) {
        const qtyVal = patch ? (patch.quantity > 0 ? patch.quantity : 1) : (row.multiplier > 0 ? row.multiplier : 1);
        const priceVal = getEffectiveCommittedWorkPrice(row, patch);
        const mult = (row.hours > 0 ? row.hours : 1) * qtyVal;
        const effVat = resolveRowVat(row, patch);
        workNetTotal = Math.round((workNetTotal + grossTotal(Math.round(priceVal * mult * 100) / 100, effVat.rate)) * 100) / 100;
      } else {
        workNetTotal = Math.round((workNetTotal + (Number(row.total) || 0)) * 100) / 100;
      }
    }
    if (isAdmin) {
      for (const row of stagedNewRows) {
        if (documentType === "order" || row.itemType !== "work" || !row.productId) continue;
        const newRate = resolveRowVat(row).rate;
        workNetTotal = Math.round((workNetTotal + grossTotal(Math.round(row.quantity * row.price * 100) / 100, newRate)) * 100) / 100;
      }
    }
    for (const item of stagedCancelledRestores.values()) {
      if (!item.isWork || documentType === "order") continue;
      const mult = (Number(item.quantity) || 1) * (Number(item.multiplier) > 0 ? Number(item.multiplier) : 1);
      const lineTotal = Math.round((Number(item.price) || 0) * mult * 100) / 100;
      workNetTotal = Math.round((workNetTotal + lineTotal) * 100) / 100;
    }
    return {
      goodsTotal: goodsSummary.goodsNetTotal,
      workTotal: workNetTotal,
      discountSummary: goodsSummary,
      discountAmount: goodsSummary.totalDiscountAmount,
      discountPercent: goodsSummary.totalDiscountPercent,
      grandTotal: Math.round((goodsSummary.goodsNetTotal + workNetTotal) * 100) / 100,
    };
  };

  const applyTotalDiscountPercent = (rawPct) => {
    if (!isAdmin || !allowManualDiscounts) return;
    const pct = Math.max(0, Math.min(maxManualDiscountPct(), Math.round(rawPct * 100) / 100));
    clearFeedback();
    const committedGoods = getCommittedRows().goods || [];
    for (let fullIndex = 0; fullIndex < committedGoods.length; fullIndex += 1) {
      const row = committedGoods[fullIndex];
      if (row.noDiscount || (stagedCommittedUpdates.get(committedRowKey("goods", row, fullIndex))?.noAccounting ?? row.noAccounting)) continue;
      const key = committedRowKey("goods", row, fullIndex);
      if (stagedCommittedDeletions.has(key)) continue;
      const p = ensureCommittedPatch("goods", row, fullIndex, key);
      const gross = Math.round(p.price * p.quantity * 100) / 100;
      p.discountPercent = pct;
      p.discountAmount = Math.round(gross * pct) / 100;
      p.discountMode = "percent";
      pruneUnchangedCommittedPatch(key);
    }
    for (const row of stagedNewRows) {
      if (documentType !== "order" && row.itemType !== "goods") continue;
      if ((!row.productId && !row.temporary) || row.noAccounting) continue;
      const gross = Math.round(row.quantity * row.price * 100) / 100;
      row.discountPercent = pct;
      row.discountAmount = Math.round(gross * pct) / 100;
      row.discountMode = "percent";
    }
    notify();
  };

  const applyTotalDiscountAmount = (rawAmt) => {
    if (!isAdmin || !allowManualDiscounts) return;
    clearFeedback();
    const committedGoods = getCommittedRows().goods || [];
    const targets = [];
    let totalGrossMinor = 0;

    for (let fullIndex = 0; fullIndex < committedGoods.length; fullIndex += 1) {
      const row = committedGoods[fullIndex];
      if (row.noDiscount || (stagedCommittedUpdates.get(committedRowKey("goods", row, fullIndex))?.noAccounting ?? row.noAccounting)) continue;
      const key = committedRowKey("goods", row, fullIndex);
      if (stagedCommittedDeletions.has(key)) continue;
      const patch = stagedCommittedUpdates.get(key);
      const qty = patch ? patch.quantity : (Number(row.quantity) || 0);
      const price = patch ? patch.price : (Number(row.price) || 0);
      const grossMinor = Math.round(price * qty * 100);
      if (grossMinor <= 0) continue;
      totalGrossMinor += grossMinor;
      targets.push({ kind: "committed", row, fullIndex, key, grossMinor });
    }
    for (const row of stagedNewRows) {
      if (documentType !== "order" && row.itemType !== "goods") continue;
      if ((!row.productId && !row.temporary) || row.noAccounting) continue;
      const grossMinor = Math.round(row.quantity * row.price * 100);
      if (grossMinor <= 0) continue;
      totalGrossMinor += grossMinor;
      targets.push({ kind: "new", row, grossMinor });
    }
    if (!targets.length || totalGrossMinor <= 0) return;

    const maxAllowedMinor = Math.round((totalGrossMinor * maxManualDiscountPct()) / 100);
    const targetMinor = Math.min(maxAllowedMinor, Math.max(0, Math.round(rawAmt * 100)));
    let distributedMinor = 0;
    let largestIdx = 0;
    const shares = targets.map((t, idx) => {
      if (t.grossMinor > targets[largestIdx].grossMinor) largestIdx = idx;
      const share = Math.min(t.grossMinor, Math.floor((targetMinor * t.grossMinor) / totalGrossMinor));
      distributedMinor += share;
      return share;
    });
    const remainder = targetMinor - distributedMinor;
    if (remainder > 0) {
      shares[largestIdx] = Math.min(targets[largestIdx].grossMinor, shares[largestIdx] + remainder);
    }

    targets.forEach((t, idx) => {
      const discAmt = shares[idx] / 100;
      const discPct = t.grossMinor > 0 ? Math.round((shares[idx] / t.grossMinor) * 10000) / 100 : 0;
      if (t.kind === "committed") {
        const p = ensureCommittedPatch("goods", t.row, t.fullIndex, t.key);
        p.discountAmount = discAmt;
        p.discountPercent = discPct;
        p.discountMode = "amount";
        pruneUnchangedCommittedPatch(t.key);
      } else {
        t.row.discountAmount = discAmt;
        t.row.discountPercent = discPct;
        t.row.discountMode = "amount";
        t.row.preserveOriginalPrice = discAmt > 0 ? true : t.row.preserveOriginalPrice;
      }
    });
    notify();
  };

  const buildDiscountBar = (panelItemType, liveSummary) => {
    if (!isAdmin || !allowManualDiscounts || panelItemType !== "goods") return null;
    const summary = liveSummary ?? computeGoodsDiscountSummary();
    if (summary.discountableCount === 0) return null;

    const bar = el("div", undefined, "order-discount-bar");
    bar.dataset.orderDiscountBar = "true";

    const label = el("span", "Общая скидка на товары:", "order-discount-bar__label");
    const controls = el("div", undefined, "order-discount-bar__controls");

    const pctWrap = el("label", undefined, "order-discount-inputs__field");
    const pctInput = el("input", undefined, "order-edit-input order-edit-input--disc-total-pct");
    pctInput.type = "number";
    pctInput.min = "0";
    pctInput.max = String(maxManualDiscountPct());
    pctInput.step = "0.01";
    pctInput.placeholder = "0";
    pctInput.dataset.orderTotalDiscountPct = "true";
    pctInput.setAttribute("aria-label", "Общая скидка, %");
    pctInput.value = summary.totalDiscountPercent > 0 ? String(summary.totalDiscountPercent) : "";
    pctInput.addEventListener("change", () => {
      const val = pctInput.value.trim() === "" ? 0 : parseNonNegativeMoney(pctInput.value, 0);
      applyTotalDiscountPercent(val);
    });
    pctInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        // Blur commits the native change once, before the editor replaces the controls.
        pctInput.blur();
      }
    });
    pctWrap.append(pctInput, el("span", "%", "order-discount-inputs__unit"));

    const amtWrap = el("label", undefined, "order-discount-inputs__field");
    const amtInput = el("input", undefined, "order-edit-input order-edit-input--disc-total-amt");
    amtInput.type = "number";
    amtInput.min = "0";
    amtInput.step = "0.01";
    amtInput.placeholder = "0";
    amtInput.dataset.orderTotalDiscountAmt = "true";
    amtInput.setAttribute("aria-label", "Общая скидка, ₽");
    amtInput.value = summary.totalDiscountAmount > 0 ? String(summary.totalDiscountAmount) : "";
    amtInput.addEventListener("change", () => {
      const val = amtInput.value.trim() === "" ? 0 : parseNonNegativeMoney(amtInput.value, 0);
      applyTotalDiscountAmount(val);
    });
    amtInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        // Blur commits the native change once, before the editor replaces the controls.
        amtInput.blur();
      }
    });
    amtWrap.append(amtInput, el("span", "₽", "order-discount-inputs__unit"));

    controls.append(pctWrap, amtWrap);

    if (summary.totalDiscountAmount > 0 || summary.totalDiscountPercent > 0) {
      const resetBtn = el("button", "Сбросить", "order-edit-btn order-edit-btn--ghost order-edit-btn--sm");
      resetBtn.type = "button";
      resetBtn.dataset.orderTotalDiscountReset = "true";
      resetBtn.addEventListener("click", () => applyTotalDiscountPercent(0));
      controls.append(resetBtn);
    }

    bar.append(label, controls);
    return bar;
  };

  // --- Barcode Scanning (Admin, matching 1C: increment existing or add new row, duplicate chooser) ---
  const addScannedItem = (item) => {
    const targetPanel = documentType === "order" ? "goods" : item.itemType;
    barcodeDuplicatesPrompt = null;
    manualScanOpen = false;
    onSwitchTab?.(targetPanel);

    // 1. If already in stagedNewRows (picked, same productId), increment quantity by +1 (as in 1C)
    const existingNew = stagedNewRows.find((r) => !r.editingSearch && r.productId === item.id && matchPanel(r, targetPanel));
    if (existingNew) {
      existingNew.quantity = Math.round((existingNew.quantity + 1) * 1000) / 1000;
      existingNew.scannedBadge = true;
      const existingIdx = stagedNewRows.indexOf(existingNew);
      if (existingIdx > 0) {
        stagedNewRows.splice(existingIdx, 1);
        stagedNewRows.unshift(existingNew);
      }
      if (existingNew.discountPercent > 0 && existingNew.discountMode !== "amount") {
        existingNew.discountAmount = Math.round(existingNew.price * existingNew.quantity * existingNew.discountPercent) / 100;
      }
      clipboardFeedback = {
        tone: "info",
        text: `Отсканировано: «${existingNew.name}» — количество увеличено до ${numberFmt.format(existingNew.quantity)}.`,
      };
      notify();
      return;
    }

    // 2. If already in committed rows (not marked for deletion, not swapped), increment quantity by +1
    const committedList = targetPanel === "work" ? (getCommittedRows().work || []) : (getCommittedRows().goods || []);
    for (let fullIndex = 0; fullIndex < committedList.length; fullIndex += 1) {
      const row = committedList[fullIndex];
      const key = committedRowKey(targetPanel, row, fullIndex);
      if (stagedCommittedDeletions.has(key)) continue;
      const existingPatch = stagedCommittedUpdates.get(key);
      const effProductId = existingPatch ? existingPatch.productId : row.productId;
      if (effProductId === item.id) {
        const p = ensureCommittedPatch(targetPanel, row, fullIndex, key);
        p.quantity = Math.round((p.quantity + 1) * 1000) / 1000;
        if (targetPanel !== "work" && p.discountPercent > 0 && p.discountMode !== "amount") {
          p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
        }
        pruneUnchangedCommittedPatch(key);
        clipboardFeedback = {
          tone: "info",
          text: `Отсканировано: «${p.name}» — количество в заказе увеличено до ${numberFmt.format(p.quantity)}.`,
        };
        notify();
        return;
      }
    }

    // 3. Otherwise insert a new ready row at top of table
    stagedNewRows.unshift({
      localId: `row-${localSeq++}`,
      itemType: documentType === "order" ? item.itemType : targetPanel,
      productId: item.id,
      existsInBase: true,
      confirmedMissing: false,
      editingSearch: false,
      query: item.name,
      name: item.name,
      article: item.article || "",
      stock: typeof item.stock === "number" ? item.stock : null,
      quantity: 1,
      price: Number(item.price) || 0,
      performerId: "",
      discountPercent: 0,
      discountAmount: 0,
      discountMode: "",
      scannedBadge: true,
      comment: "",
      focusPending: false,
    });
    clipboardFeedback = {
      tone: "info",
      text: `Добавлено по штрихкоду: «${item.name}» (1 шт., ${tableMoneyFmt.format(Number(item.price) || 0)} ₽).`,
    };
    notify();
  };

  const pendingBarcodeQueue = [];
  const handleBarcodeScan = async (rawBarcode) => {
    if (!isAdmin) return;
    const barcode = String(rawBarcode ?? "").trim();
    if (!barcode) return;
    if (barcodeScanning) {
      if (pendingBarcodeQueue.length < 20) pendingBarcodeQueue.push(barcode);
      return;
    }
    clearFeedback();
    barcodeDuplicatesPrompt = null;
    barcodeScanning = true;
    clipboardFeedback = { tone: "info", text: `Поиск товара по штрихкоду «${barcode}»…` };
    notify();
    try {
      const res = await fetch(`/api/repairs/${encodeURIComponent(documentId)}/scan-barcode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ barcode }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!res.ok || !Array.isArray(payload?.items)) {
        throw new Error(payload?.message || "Не удалось найти товар по штрихкоду в 1С.");
      }
      if (payload.items.length === 0) {
        playScanErrorSound();
        clipboardFeedback = {
          tone: "warn",
          text: `Товар со штрихкодом «${barcode}» в базе 1С не найден.`,
        };
        notify();
        return;
      }
      if (payload.items.length === 1) {
        addScannedItem(payload.items[0]);
        return;
      }
      clipboardFeedback = null;
      barcodeDuplicatesPrompt = { barcode, items: payload.items };
      pendingBarcodeQueue.length = 0;
      onSwitchTab?.("goods");
      notify();
    } catch (error) {
      if (error?.name === "AbortError") return;
      playScanErrorSound();
      clipboardFeedback = {
        tone: "error",
        text: error instanceof Error ? error.message : "Ошибка при поиске штрихкода.",
      };
      notify();
    } finally {
      barcodeScanning = false;
      if (!controller.signal.aborted && !barcodeDuplicatesPrompt && pendingBarcodeQueue.length > 0) {
        const nextBarcode = pendingBarcodeQueue.shift();
        if (nextBarcode) void handleBarcodeScan(nextBarcode);
      }
    }
  };

  const toggleManualScan = () => {
    if (!isAdmin) return;
    manualScanOpen = !manualScanOpen;
    notify();
  };

  const showScanFeedback = (text, tone = "warn") => {
    if (!isAdmin || !text) return;
    clipboardFeedback = { tone, text: String(text) };
    notify();
  };

  const buildBarcodeBanner = ({ onOpenCamera } = {}) => {
    if (!isAdmin) return null;
    if (!barcodeDuplicatesPrompt && !manualScanOpen) return null;
    const wrap = el("div", undefined, "order-barcode-bars");

    if (manualScanOpen) {
      const form = el("form", undefined, "order-barcode-manual");
      form.dataset.orderBarcodeManual = "true";
      const input = el("input", undefined, "order-edit-input order-barcode-manual__input");
      input.type = "text";
      input.placeholder = "Отсканируйте или введите штрихкод и нажмите Enter…";
      input.setAttribute("aria-label", "Штрихкод товара");
      input.dataset.orderBarcodeInput = "true";
      const submit = el("button", barcodeScanning ? "Поиск…" : "Добавить", "order-edit-btn order-edit-btn--primary order-edit-btn--sm");
      submit.type = "submit";
      submit.disabled = barcodeScanning;
      const closeBtn = el("button", "Скрыть", "order-edit-btn order-edit-btn--ghost order-edit-btn--sm");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", () => {
        manualScanOpen = false;
        notify();
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const code = input.value.trim();
        if (!code) return;
        void handleBarcodeScan(code);
      });
      if (typeof onOpenCamera === "function") {
        const camBtn = el("button", "Камера", "order-edit-btn order-edit-btn--secondary order-edit-btn--sm");
        camBtn.type = "button";
        camBtn.dataset.orderBarcodeCamera = "true";
        camBtn.disabled = barcodeScanning;
        camBtn.addEventListener("click", () => onOpenCamera(camBtn));
        form.append(input, submit, camBtn, closeBtn);
      } else {
        form.append(input, submit, closeBtn);
      }
      wrap.append(form);
      queueMicrotask(() => input.focus());
    }

    if (barcodeDuplicatesPrompt) {
      const box = el("div", undefined, "order-paste-prompt order-barcode-dups");
      box.dataset.orderBarcodeDuplicates = "true";
      const head = el("div", undefined, "order-barcode-dups__head");
      head.append(el("strong", `По штрихкоду «${barcodeDuplicatesPrompt.barcode}» найдено несколько товаров — выберите нужный:`));
      const cancelBtn = el("button", "Отмена", "order-edit-btn order-edit-btn--ghost order-edit-btn--sm");
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", () => {
        barcodeDuplicatesPrompt = null;
        notify();
      });
      head.append(cancelBtn);
      const list = el("div", undefined, "order-barcode-dups__list");
      for (const item of barcodeDuplicatesPrompt.items) {
        const btn = el("button", undefined, "order-composer__option");
        btn.type = "button";
        const main = el("span", undefined, "order-composer__option-main");
        main.append(el("span", item.name, "order-composer__option-name"));
        if (!hideArticles && item.article) main.append(el("span", `Арт. ${item.article}`, "order-composer__option-meta"));
        const right = el("span", undefined, "order-composer__option-right");
        if (typeof item.stock === "number") {
          right.append(el(
            "span",
            item.stock > 0 ? `Ост.: ${numberFmt.format(item.stock)}` : "Нет",
            item.stock > 0 ? "order-composer__stock order-composer__stock--in" : "order-composer__stock order-composer__stock--out",
          ));
        }
        right.append(el("span", moneyFmt.format(item.price || 0), "order-composer__price"));
        btn.append(main, right);
        btn.addEventListener("click", () => addScannedItem(item));
        list.append(btn);
      }
      box.append(head, list);
      wrap.append(box);
    }

    return wrap;
  };

  const ensureCommittedPatch = (panelItemType, row, fullIndex, key) => {
    let patch = stagedCommittedUpdates.get(key);
    if (!patch) {
      const origQty = panelItemType === "work"
        ? (row.multiplier > 0 ? row.multiplier : (row.hours > 0 ? row.hours : 1))
        : (Number(row.quantity) || 1);
      patch = {
        itemType: panelItemType,
        rowId: row.rowId || "",
        lineNumber: row.lineNumber || (fullIndex + 1),
        origNoWriteOff: !!row.noWriteOff, noWriteOff: !!row.noWriteOff,
        origNoAccounting: !!row.noAccounting, noAccounting: !!row.noAccounting,
        origProductId: row.productId || "",
        origPrice: Number(row.price) || 0,
        origQuantity: origQty,
        origPerformerId: row.performerId || "",
        origDiscountPercent: Number(row.discountPercent) || 0,
        origDiscountAmount: Number(row.discountAmount) || 0,
        origVatRateId: row.vatRateId || "",
        productId: row.productId || "",
        name: row.name,
        article: row.article || "",
        stock: row.stock,
        quantity: origQty,
        price: panelItemType === "work" ? getEffectiveCommittedWorkPrice(row, null) : (Number(row.price) || 0),
        ...(panelItemType === "work" ? { basePrice: resolveCommittedWorkBasePrice(row), priceEditedByUser: false } : {}),
        performerId: row.performerId || "",
        performerName: row.performer || "",
        discountPercent: Number(row.discountPercent) || 0,
        discountAmount: Number(row.discountAmount) || 0,
        discountMode: "",
        vatRateId: row.vatRateId || "",
        vatRateName: row.vatRateName || "",
        rate: typeof row.rate === "number" ? row.rate : (Number(taxSettings?.vatRate) || 0),
        vatCalc: Boolean(row.vatCalc),
        changedProduct: false,
      };
      stagedCommittedUpdates.set(key, patch);
    }
    return patch;
  };

  const pruneUnchangedCommittedPatch = (key) => {
    const patch = stagedCommittedUpdates.get(key);
    if (!patch) return;
    const sameProduct = !patch.changedProduct;
    const samePrice = patch.itemType === "work"
      ? (!patch.priceEditedByUser || (isWorkCardMarkupEnabled() === isInitialWorkCardMarkupEnabled() && Math.abs(patch.price - patch.origPrice) < 0.005))
      : Math.abs(patch.price - patch.origPrice) < 0.005;
    const sameQty = Math.abs(patch.quantity - patch.origQuantity) < 0.0001;
    const samePerf = (patch.performerId || "") === (patch.origPerformerId || "");
    const sameDiscPct = Math.abs((patch.discountPercent || 0) - (patch.origDiscountPercent || 0)) < 0.005;
    const sameDiscAmt = Math.abs((patch.discountAmount || 0) - (patch.origDiscountAmount || 0)) < 0.005;
    const sameVatRate = (patch.vatRateId || "") === (patch.origVatRateId || "");
    if (patch.origNoWriteOff === patch.noWriteOff && patch.origNoAccounting === patch.noAccounting && sameProduct && samePrice && sameQty && samePerf && sameDiscPct && sameDiscAmt && sameVatRate) {
      stagedCommittedUpdates.delete(key);
    }
  };

  const buildCommittedTableRow = (panelItemType, row, fullIndex, columnSpecs, renderDefaultCellValue) => {
    const key = committedRowKey(panelItemType, row, fullIndex);
    const pcInline = pcClickToEdit();
    const isDeleting = stagedCommittedDeletions.has(key);
    const patch = stagedCommittedUpdates.get(key) || null;
    const serverCorr = findServerCorrectionForRow(panelItemType, row, fullIndex);
    const isEditing = !pcInline && canEdit && editingCommittedKey === key && !isDeleting;
    const isSelected = Boolean(isAdmin && selectedCommittedKeys[panelItemType]?.has(key));
    const isWorkRow = panelItemType === "work";

    const tr = el("tr", undefined, "order-committed-row");
    tr.setAttribute("role", "row");
    tr.dataset.committedRowKey = key;
    tr.dataset.orderItemType = panelItemType;
    const effRowProductId = (patch?.changedProduct && patch?.productId) ? patch.productId : row.productId;
    if (effRowProductId) tr.dataset.orderProductId = effRowProductId;
    if (row.name) tr.dataset.orderProductName = row.name;
    if (row.article) tr.dataset.orderProductArticle = row.article;
    if (row.returnDays != null && row.returnDays <= 5) tr.classList.add("repair-order-return-urgent");
    if (row.awaitingDelivery === true) tr.classList.add("repair-order-awaiting-delivery");
    const isEffTemporary = Boolean(patch?.temporary || ((row.temporary || row.isTemporary) && !(patch && patch.changedProduct)));
    const isEffNoAccounting = Boolean(patch ? patch.noAccounting : row.noAccounting);
    const cancelInfo = stagedCommittedCancellations.get(key);
    const isCancelling = Boolean(cancelInfo);
    const canEditCommittedPrice = canEditDirectPriceFor(panelItemType, isEffTemporary);
    const canEditCommittedTotal = canEditDirectTotalFor(panelItemType, isEffTemporary);
    if (isEffTemporary && !isEffNoAccounting && !isDeleting && !isCancelling) tr.classList.add("is-temporary");
    if (isDeleting) tr.classList.add("is-removing");
    else if (isCancelling) tr.classList.add("is-cancelling");
    else if (isEditing) tr.classList.add("is-editing");
    else if (patch) tr.classList.add(isMechanic ? "is-mechanic-correction" : "is-edited");
    else if (serverCorr) tr.classList.add("is-mechanic-correction");
    if (isSelected && !isDeleting) tr.classList.add("is-selected");

    const getEffPrice = () => {
      const p = stagedCommittedUpdates.get(key);
      if (isWorkRow) return getEffectiveCommittedWorkPrice(row, p);
      return p ? p.price : (Number(row.price) || 0);
    };
    const getEffQty = () => {
      const p = stagedCommittedUpdates.get(key);
      return p
        ? p.quantity
        : (isWorkRow ? (row.multiplier > 0 ? row.multiplier : (row.hours > 0 ? row.hours : 1)) : (Number(row.quantity) || 1));
    };
    const getEffPerformerId = () => {
      const p = stagedCommittedUpdates.get(key);
      return p ? p.performerId : (row.performerId || "");
    };
    const getEffPerformerName = () => {
      const p = stagedCommittedUpdates.get(key);
      return p ? p.performerName : (row.performer || "");
    };
    const getEffName = () => {
      const p = stagedCommittedUpdates.get(key);
      return p ? p.name : row.name;
    };
    const getEffArticle = () => {
      const p = stagedCommittedUpdates.get(key);
      return p ? p.article : (row.article || "");
    };
    const effPrice = getEffPrice();
    const effQty = getEffQty();
    const effPerformerId = getEffPerformerId();
    const effPerformerName = getEffPerformerName();
    const effName = getEffName();
    const effArticle = getEffArticle();

    const getEffVat = () => resolveRowVat(row, stagedCommittedUpdates.get(key) || null);
    const calcEffSum = () => {
      const p = stagedCommittedUpdates.get(key);
      const workMarkupChanged = isWorkRow && isWorkCardMarkupEnabled() !== isInitialWorkCardMarkupEnabled();
      if (!p && !workMarkupChanged) {
        if (row.noAccounting) return 0;
        if (typeof row.sum === "number" && Number.isFinite(row.sum)) return row.sum;
        const mult = isWorkRow
          ? ((row.hours > 0 ? row.hours : 1) * (row.multiplier > 0 ? row.multiplier : 1))
          : (Number(row.quantity) || 0);
        const gross = roundMoney((Number(row.price) || 0) * mult);
        const disc = Number(row.discountAmount) || 0;
        if (gross > 0 || disc > 0) return Math.max(0, roundMoney(gross - disc));
        return Number(row.total) || 0;
      }
      if (p ? p.noAccounting : row.noAccounting) return 0;
      const effQtyNow = p ? p.quantity : (isWorkRow ? (row.multiplier > 0 ? row.multiplier : 1) : (Number(row.quantity) || 0));
      const effPriceNow = getEffPrice();
      const mult = isWorkRow ? ((row.hours > 0 ? row.hours : 1) * effQtyNow) : effQtyNow;
      const gross = Math.round(effPriceNow * mult * 100) / 100;
      const disc = p
        ? (p.discountMode === "amount"
          ? Math.min(p.discountAmount || 0, gross)
          : (p.discountPercent > 0
            ? Math.round(gross * p.discountPercent) / 100
            : Math.min(p.discountAmount || 0, gross)))
        : (Number(row.discountAmount) || 0);
      return Math.max(0, Math.round((gross - disc) * 100) / 100);
    };
    const calcEffTax = () => {
      const p = stagedCommittedUpdates.get(key);
      const workMarkupChanged = isWorkRow && isWorkCardMarkupEnabled() !== isInitialWorkCardMarkupEnabled();
      if (!p && !isHeaderVatChanged() && !workMarkupChanged) {
        if (!taxSettings?.vat) return 0;
        return Number(row.tax) || 0;
      }
      return calcLineTax(calcEffSum(), getEffVat().rate);
    };
    const calcEffTotal = () => {
      const p = stagedCommittedUpdates.get(key);
      const workMarkupChanged = isWorkRow && isWorkCardMarkupEnabled() !== isInitialWorkCardMarkupEnabled();
      if (!p && !isHeaderVatChanged() && !workMarkupChanged) {
        return Number(row.total) || 0;
      }
      const lineSum = calcEffSum();
      const tax = calcLineTax(lineSum, getEffVat().rate);
      return calcLineTotal(lineSum, tax);
    };

    const lineSumSpan = el("span", tableMoneyFmt.format(calcEffSum()));
    const taxSpan = el("span", tableMoneyFmt.format(calcEffTax()));
    let priceInputRef = null;
    let priceDisplaySpan = null;
    let totalInputRef = null;
    let paintPcPrice = null;
    let paintPcDiscount = null;
    let paintPcSum = null;
    let paintPcVatRate = null;
    let paintPcTotal = null;
    let pcStatusBadgeSlot = null;
    let pcRevertBtnRef = null;
    const sumSpan = el("span", tableMoneyFmt.format(calcEffTotal()));
    const syncPcRowState = () => {
      if (!pcInline || isDeleting) return;
      const curPatch = stagedCommittedUpdates.get(key) || null;
      const curEffTemporary = Boolean(curPatch?.temporary || ((row.temporary || row.isTemporary) && !(curPatch && curPatch.changedProduct)));
      const curEffNoAccounting = Boolean(curPatch ? curPatch.noAccounting : row.noAccounting);
      tr.classList.toggle("is-temporary", curEffTemporary && !curEffNoAccounting);
      tr.classList.toggle("is-edited", !isMechanic && Boolean(curPatch));
      tr.classList.toggle("is-mechanic-correction", (isMechanic && Boolean(curPatch)) || (!curPatch && Boolean(serverCorr)));
      if (pcRevertBtnRef) pcRevertBtnRef.hidden = !curPatch;
      if (pcStatusBadgeSlot) {
        pcStatusBadgeSlot.replaceChildren();
        if (curPatch) {
          pcStatusBadgeSlot.append(el(
            "span",
            isMechanic ? "Корректировка · не сохранена" : "Изменено",
            isMechanic ? "order-draft-badge order-draft-badge--pending" : "order-draft-badge order-draft-badge--linked",
          ));
        } else if (serverCorr) {
          pcStatusBadgeSlot.append(el(
            "span",
            serverCorr.draftAction === "delete" ? "Есть запрос на удаление" : "Есть корректировка",
            serverCorr.draftAction === "delete" ? "order-draft-badge order-draft-badge--missing" : "order-draft-badge order-draft-badge--pending",
          ));
        }
      }
    };
    const syncSum = () => {
      const lineSum = calcEffSum();
      const tax = calcEffTax();
      const t = calcEffTotal();
      taxSpan.textContent = tableMoneyFmt.format(tax);
      if (paintPcSum) paintPcSum();
      else lineSumSpan.textContent = tableMoneyFmt.format(lineSum);
      if (totalInputRef) totalInputRef.value = String(t);
      else if (paintPcTotal) paintPcTotal();
      else sumSpan.textContent = tableMoneyFmt.format(t);
      if (paintPcVatRate) paintPcVatRate();
      if (paintPcDiscount) paintPcDiscount();
      syncPcRowState();
    };
    const captureCommittedSnapshot = () => {
      const existing = stagedCommittedUpdates.get(key);
      return existing ? { hadPatch: true, data: { ...existing } } : { hadPatch: false, data: null };
    };
    const restoreCommittedSnapshot = (snap) => {
      if (!snap) return;
      if (snap.hadPatch && snap.data) stagedCommittedUpdates.set(key, { ...snap.data });
      else stagedCommittedUpdates.delete(key);
      pruneUnchangedCommittedPatch(key);
    };

    for (const [index, col] of columnSpecs.entries()) {
      if (col.key === "name") {
        if (isEditing) {
          const editProxy = {
            localId: `committed-edit-${key}`,
            itemType: panelItemType,
            query: effName,
            name: effName,
            productId: patch?.productId || row.productId || null,
            existsInBase: true,
            focusPending: false,
          };
          const searchNode = buildRowCatalogSearch(editProxy, tr, {
            showTypeSwitch: false,
            onPickCatalog(item) {
              clearFeedback();
              cleanupRowSearch(editProxy.localId);
              cleanupRowUi(editProxy.localId);
              const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
              p.productId = item.id;
              p.name = item.name;
              p.article = item.article || "";
              p.stock = typeof item.stock === "number" ? item.stock : p.stock;
              const pickedPrice = Number(item.price) || 0;
              if (pickedPrice > 0) {
                if (isWorkRow) {
                  p.basePrice = pickedPrice;
                  p.price = applyWorkCardMarkup(pickedPrice);
                  p.priceEditedByUser = true;
                } else {
                  p.price = pickedPrice;
                }
              }
              p.changedProduct = p.productId !== p.origProductId;
              pruneUnchangedCommittedPatch(key);
              notify();
            },
            onQueryInput() {
              // Keep current productId until user selects a replacement from catalog
            },
          });
          tr.append(buildCell(col, index, searchNode));
          continue;
        }

        const cell = el("th", undefined, col.className);
        cell.setAttribute("role", "rowheader");
        cell.scope = "row";
        cell.setAttribute("aria-label", effName);
        cell.classList.add("repair-order-line-name");
        if (row.awaitingDelivery === true) cell.title = "Ожидает поставки по заказ-наряду";

        const paintNameCell = () => {
          const curPatch = stagedCommittedUpdates.get(key) || null;
          const curName = getEffName();
          cell.setAttribute("aria-label", curName);
          const wrap = el("div", undefined, "order-committed-name-wrap");
          if (isAdmin && !pcInline) {
            const checkWrap = el("label", undefined, "order-draft-row__check order-committed-row__check");
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = Boolean(selectedCommittedKeys[panelItemType]?.has(key));
            cb.disabled = isDeleting;
            cb.dataset.orderCommittedCheck = key;
            cb.setAttribute("aria-label", `Выбрать позицию ${curName}`);
            cb.addEventListener("change", () => toggleSelectCommitted(panelItemType, key, cb.checked));
            checkWrap.append(cb);
            wrap.append(checkWrap);
          }

          const contentWrap = el("div", undefined, "order-committed-name-content");
          const titleLine = el("div", undefined, "order-draft-row__title-line");
          if (curPatch && curPatch.changedProduct) {
            titleLine.append(el("span", curName, "order-draft-row__name"));
          } else {
            const defaultNameNode = renderDefaultCellValue(col, row);
            const nameHolder = el("span", undefined, "order-committed-name-main");
            nameHolder.append(defaultNameNode || missingDash);
            titleLine.append(nameHolder);
          }
          if (isDeleting) {
            titleLine.append(el(
              "span",
              isMechanic ? "Запрос на удаление · не сохранён" : "Будет удалён",
              "order-draft-badge order-draft-badge--reject",
            ));
          } else if (pcInline) {
            pcStatusBadgeSlot = el("span", undefined, "order-committed-status-slot");
            titleLine.append(pcStatusBadgeSlot);
            syncPcRowState();
          } else if (curPatch) {
            titleLine.append(el(
              "span",
              isMechanic ? "Корректировка · не сохранена" : "Изменено",
              isMechanic ? "order-draft-badge order-draft-badge--pending" : "order-draft-badge order-draft-badge--linked",
            ));
          } else if (serverCorr) {
            titleLine.append(el(
              "span",
              serverCorr.draftAction === "delete" ? "Есть запрос на удаление" : "Есть корректировка",
              serverCorr.draftAction === "delete" ? "order-draft-badge order-draft-badge--missing" : "order-draft-badge order-draft-badge--pending",
            ));
          }
          contentWrap.append(titleLine);
          wrap.append(contentWrap);
          cell.replaceChildren(wrap);
        };
        paintNameCell();

        if (pcInline && canEdit && !isDeleting) {
          attachPcNameCellEditor(cell, {
            tr,
            buildEditProxy: () => {
              const curPatch = stagedCommittedUpdates.get(key) || null;
              const curName = getEffName();
              return {
                localId: `committed-edit-${key}`,
                itemType: panelItemType,
                query: curName,
                name: curName,
                productId: curPatch?.productId || row.productId || null,
                existsInBase: true,
                focusPending: false,
              };
            },
            onPickCatalog(item) {
              clearFeedback();
              const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
              p.productId = item.id;
              p.name = item.name;
              p.article = item.article || "";
              p.stock = typeof item.stock === "number" ? item.stock : p.stock;
              const pickedPrice = Number(item.price) || 0;
              if (pickedPrice > 0) {
                if (isWorkRow) {
                  p.basePrice = pickedPrice;
                  p.price = applyWorkCardMarkup(pickedPrice);
                  p.priceEditedByUser = true;
                } else {
                  p.price = pickedPrice;
                }
              }
              p.changedProduct = p.productId !== p.origProductId;
              p.temporary = false;
              pruneUnchangedCommittedPatch(key);
              notify();
            },
            onPickTemporary: (panelItemType === "goods" && allowTemporaryGoods) ? (tempName) => {
              clearFeedback();
              const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
              p.productId = "";
              p.name = tempName;
              p.article = "";
              p.temporary = true;
              p.noWriteOff = true;
              p.changedProduct = true;
              notify();
            } : null,
            paintDisplay: paintNameCell,
          });
        }
        tr.append(cell);
      } else if (col.key === "article") {
        if (patch && patch.changedProduct) {
          tr.append(buildCell(col, index, (!hideArticles && effArticle) ? effArticle : missingDash, { hideEmptyOnMobile: true }));
        } else {
          const cell = buildCell(col, index, renderDefaultCellValue(col, row) || missingDash);
          if (col.showOnMobile && !col.showOnMobile(row)) cell.classList.add("repair-order-desktop-only");
          tr.append(cell);
        }
      } else if (col.key === "performer") {
        const formatGoodsPerfDisplay = (name, rowLike) => {
          if (name) return pcInline ? formatShortFio(name) : name;
          if (goodsPerformerRequired && isGoodsRowRequiringPerformer(rowLike)) {
            return el("span", "Не распределён", "order-performer-unassigned");
          }
          return missingDash;
        };
        if (pcInline) {
          const perfCell = buildCell(col, index, "");
          const paintPerf = () => {
            const curPatch = stagedCommittedUpdates.get(key) || null;
            if (panelItemType === "goods") {
              const curName = curPatch ? (curPatch.performerName || "") : (row.performer || "");
              const effRowLike = curPatch
                ? { name: curPatch.name, quantity: curPatch.quantity, temporary: row.temporary, noWriteOff: curPatch.noWriteOff, noAccounting: curPatch.noAccounting }
                : row;
              const nodeOrText = formatGoodsPerfDisplay(curName, effRowLike);
              if (typeof nodeOrText === "string") perfCell.textContent = nodeOrText;
              else perfCell.replaceChildren(nodeOrText);
              if (curName) perfCell.title = curName;
              else perfCell.removeAttribute("title");
            } else {
              const perfText = curPatch ? (curPatch.performerName || "") : (row.performer || "");
              const missing = !isDeleting && !perfText;
              perfCell.textContent = perfText ? formatShortFio(perfText) : missingDash;
              perfCell.classList.toggle("dg-cell-required", missing);
              if (missing) perfCell.title = "Укажите исполнителя работы";
              else if (perfText) perfCell.title = perfText;
              else perfCell.removeAttribute("title");
            }
          };
          paintPerf();
          if (canEditField("performer") && !isDeleting && performers.length > 0) {
            attachPcPerformerCellEditor(perfCell, {
              tr,
              panelItemType,
              getPerformerId: getEffPerformerId,
              getPerformerName: getEffPerformerName,
              onPick(val, labelName) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                p.performerId = val;
                p.performerName = labelName;
                pruneUnchangedCommittedPatch(key);
                syncPcRowState();
                notifySaveBar();
              },
              paintDisplay: paintPerf,
            });
          }
          tr.append(perfCell);
        } else if (isEditing && canEditField("performer") && performers.length > 0) {
          const combo = buildPerformerCombobox(effPerformerId, (val, labelName) => {
            clearFeedback();
            const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
            p.performerId = val;
            p.performerName = labelName;
            pruneUnchangedCommittedPatch(key);
            notifySaveBar();
          }, { panelItemType, fallbackName: effPerformerName });
          tr.append(buildCell(col, index, combo));
        } else {
          const dispPerf = panelItemType === "goods"
            ? formatGoodsPerfDisplay(patch ? (effPerformerName || "") : (row.performer || ""), patch
              ? { name: patch.name, quantity: patch.quantity, temporary: row.temporary, noWriteOff: patch.noWriteOff, noAccounting: patch.noAccounting }
              : row)
            : (patch ? (effPerformerName || missingDash) : (renderDefaultCellValue(col, row) || missingDash));
          const perfTd = buildCell(col, index, dispPerf);
          if (panelItemType === "work" && !isDeleting && !(patch ? effPerformerName : row.performer)) {
            perfTd.classList.add("dg-cell-required");
            perfTd.title = "Укажите исполнителя работы";
          }
          tr.append(perfTd);
        }
      } else if (col.key === "price") {
        if (pcInline) {
          const priceCell = buildCell(col, index, "");
          paintPcPrice = () => {
            if (activeCellEditor?.td === priceCell) return;
            const curPatch = stagedCommittedUpdates.get(key) || null;
            const priceText = tableMoneyFmt.format(getEffPrice());
            const isBlue = !curPatch?.changedProduct && row.priceFromSupplierOrder === true;
            priceCell.classList.toggle("order-supplier-price-cell", isBlue);
            if (isBlue) {
              priceCell.title = "Цена из заказа поставщика";
              const sp = el("span", priceText, "order-supplier-price");
              sp.title = "Цена из заказа поставщика";
              priceCell.replaceChildren(sp);
            } else {
              priceCell.removeAttribute("title");
              priceCell.textContent = priceText;
            }
          };
          paintPcPrice();
          if (canEditCommittedPrice && !isDeleting) {
            attachPcNumericCellEditor(priceCell, {
              cellKey: "price",
              tr,
              ariaLabel: "Цена",
              min: "0",
              step: "0.01",
              dataAttr: "data-order-committed-price",
              dataAttrVal: key,
              getInitialValue: getEffPrice,
              captureSnapshot: captureCommittedSnapshot,
              onInput(val) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                const entered = parseNonNegativeMoney(val, p.price);
                if (isWorkRow) {
                  p.basePrice = entered;
                  p.price = applyWorkCardMarkup(entered);
                  p.priceEditedByUser = true;
                } else {
                  p.price = entered;
                  if (p.discountPercent > 0 && p.discountMode !== "amount") {
                    p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
                  }
                }
                pruneUnchangedCommittedPatch(key);
                syncSum();
                notifySaveBar();
              },
              onCommit(val, meta) {
                if (isWorkRow && !meta?.changed) {
                  syncSum();
                  notifySaveBar();
                  return;
                }
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                const entered = parseNonNegativeMoney(val, p.price);
                if (isWorkRow) {
                  p.basePrice = entered;
                  p.price = applyWorkCardMarkup(entered);
                  p.priceEditedByUser = true;
                } else {
                  p.price = entered;
                  if (p.discountPercent > 0 && p.discountMode !== "amount") {
                    p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
                  }
                }
                pruneUnchangedCommittedPatch(key);
                syncSum();
                notifySaveBar();
              },
              onRevert(snap) {
                restoreCommittedSnapshot(snap);
                syncSum();
                notifySaveBar();
              },
              paintDisplay: paintPcPrice,
            });
          }
          tr.append(priceCell);
        } else if (isEditing && canEditCommittedPrice) {
          const isBlue = !patch?.changedProduct && row.priceFromSupplierOrder === true;
          const priceInput = el(
            "input",
            undefined,
            isBlue
              ? "order-edit-input order-edit-input--price order-edit-input--supplier-price"
              : "order-edit-input order-edit-input--price",
          );
          priceInput.type = "number";
          priceInput.min = "0";
          priceInput.step = "0.01";
          priceInput.dataset.orderCommittedPrice = key;
          priceInput.setAttribute("aria-label", "Цена");
          if (isBlue) priceInput.title = "Цена из заказа поставщика";
          priceInput.value = String(effPrice);
          priceInputRef = priceInput;
          let committedPriceDirty = false;
          const applyPrice = (normalize) => {
            clearFeedback();
            if (!normalize) committedPriceDirty = true;
            const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
            if (!isWorkRow || !normalize || committedPriceDirty) {
              const entered = parseNonNegativeMoney(priceInput.value, p.price);
              if (isWorkRow) {
                p.basePrice = entered;
                p.price = applyWorkCardMarkup(entered);
              } else {
                p.price = entered;
                if (p.discountPercent > 0 && p.discountMode !== "amount") {
                  p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
                }
              }
              if (normalize) committedPriceDirty = false;
            }
            if (normalize) priceInput.value = String(p.price);
            pruneUnchangedCommittedPatch(key);
            syncSum();
            notifySaveBar();
          };
          priceInput.addEventListener("input", () => applyPrice(false));
          priceInput.addEventListener("change", () => applyPrice(true));
          const priceCell = buildCell(col, index, priceInput);
          if (isBlue) {
            priceCell.classList.add("order-supplier-price-cell");
            priceCell.title = "Цена из заказа поставщика";
          }
          tr.append(priceCell);
        } else {
          const priceText = tableMoneyFmt.format(effPrice);
          const isBlue = !patch?.changedProduct && row.priceFromSupplierOrder === true;
          priceDisplaySpan = el("span", priceText, isBlue ? "order-supplier-price" : undefined);
          if (isBlue) priceDisplaySpan.title = "Цена из заказа поставщика";
          const priceCell = buildCell(col, index, priceDisplaySpan);
          if (isBlue) {
            priceCell.classList.add("order-supplier-price-cell");
            priceCell.title = "Цена из заказа поставщика";
          }
          tr.append(priceCell);
        }
      } else if (col.key === "quantity" || col.key === "multiplier") {
        if (pcInline) {
          const qtyCell = buildCell(col, index, numberFmt.format(effQty));
          const paintQty = () => { qtyCell.textContent = numberFmt.format(getEffQty()); };
          if (canEditField("quantity") && !isDeleting) {
            attachPcNumericCellEditor(qtyCell, {
              cellKey: col.key,
              tr,
              ariaLabel: col.key === "multiplier" ? "Кратность" : "Количество",
              min: "0.001",
              step: "any",
              dataAttr: "data-order-committed-qty",
              dataAttrVal: key,
              getInitialValue: getEffQty,
              captureSnapshot: captureCommittedSnapshot,
              onInput(val) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                p.quantity = parsePositiveNumber(val, p.quantity);
                if (!isWorkRow && p.discountPercent > 0 && p.discountMode !== "amount") {
                  p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
                }
                pruneUnchangedCommittedPatch(key);
                syncSum();
                notifySaveBar();
              },
              onCommit(val) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                p.quantity = parsePositiveNumber(val, p.quantity);
                if (!isWorkRow && p.discountPercent > 0 && p.discountMode !== "amount") {
                  p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
                }
                pruneUnchangedCommittedPatch(key);
                syncSum();
                notifySaveBar();
              },
              onRevert(snap) {
                restoreCommittedSnapshot(snap);
                syncSum();
                notifySaveBar();
              },
              paintDisplay: paintQty,
            });
          }
          tr.append(qtyCell);
        } else if (isEditing && canEditField("quantity")) {
          const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
          qtyInput.type = "number";
          qtyInput.min = "0.001";
          qtyInput.step = "any";
          qtyInput.dataset.orderCommittedQty = key;
          qtyInput.setAttribute("aria-label", col.key === "multiplier" ? "Кратность" : "Количество");
          qtyInput.value = String(effQty);
          const applyQty = (normalize) => {
            clearFeedback();
            const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
            p.quantity = parsePositiveNumber(qtyInput.value, p.quantity);
            if (normalize) qtyInput.value = String(p.quantity);
            if (!isWorkRow && p.discountPercent > 0 && p.discountMode !== "amount") {
              p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
            }
            pruneUnchangedCommittedPatch(key);
            syncSum();
            notifySaveBar();
          };
          qtyInput.addEventListener("input", () => applyQty(false));
          qtyInput.addEventListener("change", () => applyQty(true));
          tr.append(buildCell(col, index, qtyInput));
        } else {
          tr.append(buildCell(col, index, numberFmt.format(effQty)));
        }
      } else if (col.key === "cancelled") {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = isCancelling;
        cb.disabled = isDeleting || !isAdmin || !canEdit;
        cb.setAttribute("aria-label", "Отменён");
        cb.title = isCancelling
          ? (cancelInfo.quantity < cancelInfo.origQuantity
            ? `Отменён (${numberFmt.format(cancelInfo.quantity)} из ${numberFmt.format(cancelInfo.origQuantity)})`
            : "Отменён (нажмите, чтобы снять отмену)")
          : "Отменить строку (Отменён)";
        cb.onclick = (event) => event.stopPropagation();
        cb.onchange = () => {
          if (cb.checked) {
            const origQty = isWorkRow ? (Number(row.multiplier || row.hours || 1) || 1) : (Number(row.quantity) || 1);
            if (!isWorkRow && origQty > 1 && typeof onRequestCancelRow === "function") {
              cb.checked = false;
              void onRequestCancelRow(panelItemType, row, fullIndex);
              return;
            }
            clearFeedback();
            closeActiveCellEditor(false);
            stagedCommittedDeletions.delete(key);
            stagedCommittedCancellations.set(key, {
              key,
              itemType: panelItemType,
              rowId: row.rowId || "",
              lineNumber: row.lineNumber || (fullIndex + 1),
              productId: row.productId || "",
              name: row.name,
              article: row.article || "",
              quantity: origQty,
              origQuantity: origQty,
              price: Number(row.price) || 0,
              reasonId: "",
              reasonName: "",
              fromReturn: false,
            });
            notify();
          } else {
            clearFeedback();
            stagedCommittedCancellations.delete(key);
            if (stagedCommittedCancellations.size === 0) returnCancelNotice = "";
            notify();
          }
        };
        if (isCancelling && cancelInfo.quantity < cancelInfo.origQuantity) {
          const wrap = el("span", undefined, "dg-cancel-flag-wrap");
          wrap.append(cb, el("span", `${numberFmt.format(cancelInfo.quantity)}/${numberFmt.format(cancelInfo.origQuantity)}`, "dg-cancel-partial-badge"));
          tr.append(buildCell(col, index, wrap));
        } else {
          tr.append(buildCell(col, index, cb));
        }
      } else if (col.key === "noWriteOff" || col.key === "noAccounting") {
        tr.append(buildCell(col, index, flagControl(col, { ...row, ...patch }, isDeleting, value => {
          ensureCommittedPatch(panelItemType, row, fullIndex, key)[col.key] = value;
          pruneUnchangedCommittedPatch(key);
        })));
      } else if (col.key === "sum") {
        const isVatActive = Boolean(taxSettings?.vat);
        if (pcInline) {
          const sumCell = buildCell(col, index, "");
          paintPcSum = () => {
            if (activeCellEditor?.td === sumCell) return;
            sumCell.textContent = tableMoneyFmt.format(calcEffSum());
          };
          paintPcSum();
          const rowNoAcc = Boolean(patch?.noAccounting ?? row.noAccounting);
          if (canEditCommittedTotal && !isDeleting && !rowNoAcc) {
            attachPcNumericCellEditor(sumCell, {
              cellKey: isVatActive ? "sum" : "total",
              tr,
              ariaLabel: "Сумма",
              min: "0",
              step: "0.01",
              dataAttr: isVatActive ? "data-order-committed-sum" : "data-order-committed-total",
              dataAttrVal: key,
              getInitialValue: calcEffSum,
              captureSnapshot: captureCommittedSnapshot,
              onInput(val) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                const nextSum = parseNonNegativeMoney(val, calcEffSum());
                if (isWorkRow) {
                  const mult = (row.hours > 0 ? row.hours : 1) * (p.quantity > 0 ? p.quantity : 1);
                  p.price = roundMoney(nextSum / mult);
                  p.basePrice = unapplyWorkCardMarkup(p.price);
                  p.priceEditedByUser = true;
                } else {
                  const qty = p.quantity > 0 ? p.quantity : 1;
                  p.price = calcGoodsPriceFromSum(nextSum, qty, p.discountPercent, p.discountAmount, p.discountMode);
                  if (p.discountPercent > 0 && p.discountMode !== "amount") {
                    p.discountAmount = Math.round(p.price * qty * p.discountPercent) / 100;
                  }
                }
                pruneUnchangedCommittedPatch(key);
                syncSum();
                paintPcPrice?.();
                notifySaveBar();
              },
              onCommit(val) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                const nextSum = parseNonNegativeMoney(val, calcEffSum());
                if (isWorkRow) {
                  const mult = (row.hours > 0 ? row.hours : 1) * (p.quantity > 0 ? p.quantity : 1);
                  p.price = roundMoney(nextSum / mult);
                  p.basePrice = unapplyWorkCardMarkup(p.price);
                  p.priceEditedByUser = true;
                } else {
                  const qty = p.quantity > 0 ? p.quantity : 1;
                  p.price = calcGoodsPriceFromSum(nextSum, qty, p.discountPercent, p.discountAmount, p.discountMode);
                  if (p.discountPercent > 0 && p.discountMode !== "amount") {
                    p.discountAmount = Math.round(p.price * qty * p.discountPercent) / 100;
                  }
                }
                pruneUnchangedCommittedPatch(key);
                syncSum();
                paintPcPrice?.();
                notifySaveBar();
              },
              onRevert(snap) {
                restoreCommittedSnapshot(snap);
                syncSum();
                paintPcPrice?.();
                notifySaveBar();
              },
              paintDisplay: paintPcSum,
            });
          }
          tr.append(sumCell);
        } else if (!isVatActive && isEditing && (isAdmin ? (isWorkRow && allowWorkPriceEdit) : canEditField("total")) && !Boolean(patch?.noAccounting ?? row.noAccounting)) {
          const sumInput = el("input", undefined, "order-edit-input order-edit-input--price order-edit-input--total");
          sumInput.type = "number";
          sumInput.min = "0";
          sumInput.step = "0.01";
          sumInput.dataset.orderCommittedTotal = key;
          sumInput.setAttribute("aria-label", "Сумма");
          sumInput.value = String(calcEffSum());
          totalInputRef = sumInput;
          const applySum = (normalize) => {
            clearFeedback();
            const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
            const nextSum = parseNonNegativeMoney(sumInput.value, calcEffSum());
            if (normalize) sumInput.value = String(nextSum);
            if (isWorkRow) {
              const mult = (row.hours > 0 ? row.hours : 1) * (p.quantity > 0 ? p.quantity : 1);
              p.price = roundMoney(nextSum / mult);
              p.basePrice = unapplyWorkCardMarkup(p.price);
            } else {
              const qty = p.quantity > 0 ? p.quantity : 1;
              p.price = calcGoodsPriceFromSum(nextSum, qty, p.discountPercent, p.discountAmount, p.discountMode);
            }
            pruneUnchangedCommittedPatch(key);
            if (priceInputRef) priceInputRef.value = String(p.price);
            if (priceDisplaySpan) priceDisplaySpan.textContent = tableMoneyFmt.format(p.price);
            notifySaveBar();
          };
          sumInput.addEventListener("input", () => applySum(false));
          sumInput.addEventListener("change", () => applySum(true));
          tr.append(buildCell(col, index, sumInput));
        } else {
          tr.append(buildCell(col, index, lineSumSpan));
        }
      } else if (col.key === "vatRate") {
        const vatCell = buildCell(col, index, "");
        paintPcVatRate = () => {
          if (!taxSettings?.vat) {
            vatCell.textContent = missingDash;
            return;
          }
          const info = getEffVat();
          vatCell.textContent = info.name || missingDash;
        };
        paintPcVatRate();
        if (pcInline && isFullAdmin && !isDeleting) {
          attachPcVatRateCellEditor(vatCell, {
            tr,
            getCurrentVat: getEffVat,
            onSelect(opt) {
              clearFeedback();
              const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
              p.vatRateId = opt.id;
              p.vatRateName = opt.name;
              p.rate = Number(opt.rate) || 0;
              p.vatCalc = Boolean(opt.calc);
              pruneUnchangedCommittedPatch(key);
              syncSum();
              notifySaveBar();
            },
            paintDisplay: paintPcVatRate,
          });
        }
        tr.append(vatCell);
      } else if (col.key === "tax") {
        tr.append(buildCell(col, index, taxSpan));
      } else if (col.key === "discount" && (patch?.noAccounting ?? row.noAccounting)) {
        tr.append(buildCell(col, index, missingDash));
      } else if (col.key === "discount") {
        if (pcInline) {
          const discCell = buildCell(col, index, "");
          paintPcDiscount = () => {
            if (activeCellEditor?.td === discCell) return;
            const curPatch = stagedCommittedUpdates.get(key) || null;
            const dPct = Number(curPatch ? curPatch.discountPercent : row.discountPercent) || 0;
            const dAmt = Number(curPatch ? curPatch.discountAmount : row.discountAmount) || 0;
            const parts = [];
            if (dPct > 0) parts.push(`${numberFmt.format(dPct)}%`);
            if (dAmt > 0) parts.push(tableMoneyFmt.format(dAmt));
            discCell.textContent = parts.length ? parts.join(" / ") : missingDash;
          };
          paintPcDiscount();
          if (isAdmin && allowManualDiscounts && !isWorkRow && !isDeleting) {
            attachPcDiscountCellEditor(discCell, {
              tr,
              getGross: () => Math.round(getEffQty() * getEffPrice() * 100) / 100,
              getPct: () => Number(stagedCommittedUpdates.get(key)?.discountPercent ?? row.discountPercent) || 0,
              getAmt: () => Number(stagedCommittedUpdates.get(key)?.discountAmount ?? row.discountAmount) || 0,
              pctAttr: "data-order-committed-discount-pct",
              amtAttr: "data-order-committed-discount-amt",
              captureSnapshot: captureCommittedSnapshot,
              onChange({ discountPercent, discountAmount, discountMode }) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                p.discountPercent = discountPercent;
                p.discountAmount = discountAmount;
                p.discountMode = discountMode;
                pruneUnchangedCommittedPatch(key);
                syncSum();
                notifySaveBar();
              },
              onCommit() {
                pruneUnchangedCommittedPatch(key);
                syncSum();
                notifySaveBar();
              },
              onRevert(snap) {
                restoreCommittedSnapshot(snap);
                syncSum();
                notifySaveBar();
              },
              paintDisplay: paintPcDiscount,
            });
          }
          tr.append(discCell);
        } else if (isAdmin && allowManualDiscounts && isEditing && !isWorkRow) {
          const discBox = buildDiscountInputs({
            getGross: () => {
              const p = stagedCommittedUpdates.get(key);
              const q = p ? p.quantity : effQty;
              const pr = p ? p.price : effPrice;
              return Math.round(q * pr * 100) / 100;
            },
            getPct: () => Number(stagedCommittedUpdates.get(key)?.discountPercent ?? row.discountPercent) || 0,
            getAmt: () => Number(stagedCommittedUpdates.get(key)?.discountAmount ?? row.discountAmount) || 0,
            pctAttr: "data-order-committed-discount-pct",
            amtAttr: "data-order-committed-discount-amt",
            onChange({ discountPercent, discountAmount, discountMode }) {
              clearFeedback();
              const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
              p.discountPercent = discountPercent;
              p.discountAmount = discountAmount;
              p.discountMode = discountMode;
              pruneUnchangedCommittedPatch(key);
              syncSum();
              notifySaveBar();
            },
          });
          tr.append(buildCell(col, index, discBox));
        } else {
          const dPct = Number(patch ? patch.discountPercent : row.discountPercent) || 0;
          const dAmt = Number(patch ? patch.discountAmount : row.discountAmount) || 0;
          const parts = [];
          if (dPct > 0) parts.push(`${numberFmt.format(dPct)}%`);
          if (dAmt > 0) parts.push(tableMoneyFmt.format(dAmt));
          const text = parts.length ? parts.join(" / ") : missingDash;
          if (isAdmin && allowManualDiscounts && !isWorkRow && !isDeleting) {
            const discBtn = el("button", text, "order-discount-cell-trigger");
            discBtn.type = "button";
            discBtn.dataset.orderCommittedDiscountBtn = key;
            discBtn.title = "Изменить скидку строки";
            discBtn.setAttribute("aria-label", `Изменить скидку для ${effName}`);
            discBtn.addEventListener("click", () => {
              clearFeedback();
              if (editingCommittedKey && editingCommittedKey !== key) {
                cleanupRowSearch(`committed-edit-${editingCommittedKey}`);
                cleanupRowUi(`committed-edit-${editingCommittedKey}`);
              }
              editingCommittedKey = key;
              notify();
            });
            tr.append(buildCell(col, index, discBtn, { hideEmptyOnMobile: false }));
          } else {
            tr.append(buildCell(col, index, text, { hideEmptyOnMobile: !parts.length }));
          }
        }
      } else if (col.key === "total") {
        if (pcInline) {
          const totalCell = buildCell(col, index, "");
          paintPcTotal = () => {
            if (activeCellEditor?.td === totalCell) return;
            totalCell.textContent = tableMoneyFmt.format(calcEffTotal());
          };
          paintPcTotal();
          const rowNoAcc = Boolean(patch?.noAccounting ?? row.noAccounting);
          if (canEditCommittedTotal && !isDeleting && !rowNoAcc) {
            attachPcNumericCellEditor(totalCell, {
              cellKey: "total",
              tr,
              ariaLabel: "Сумма",
              min: "0",
              step: "0.01",
              dataAttr: "data-order-committed-total",
              dataAttrVal: key,
              getInitialValue: calcEffTotal,
              captureSnapshot: captureCommittedSnapshot,
              onInput(val) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                const nextTotal = parseNonNegativeMoney(val, calcEffTotal());
                const rowRate = getEffVat().rate;
                if (isWorkRow) {
                  const mult = (row.hours > 0 ? row.hours : 1) * (p.quantity > 0 ? p.quantity : 1);
                  p.price = netPrice(nextTotal, mult, rowRate);
                  p.basePrice = unapplyWorkCardMarkup(p.price);
                  p.priceEditedByUser = true;
                } else {
                  const qty = p.quantity > 0 ? p.quantity : 1;
                  p.price = calcGoodsPriceFromTotal(nextTotal, qty, p.discountPercent, p.discountAmount, p.discountMode, rowRate);
                  if (p.discountPercent > 0 && p.discountMode !== "amount") {
                    p.discountAmount = Math.round(p.price * qty * p.discountPercent) / 100;
                  }
                }
                pruneUnchangedCommittedPatch(key);
                taxSpan.textContent = tableMoneyFmt.format(calcEffTax());
                paintPcSum?.();
                paintPcPrice?.();
                paintPcDiscount?.();
                syncPcRowState();
                notifySaveBar();
              },
              onCommit(val) {
                clearFeedback();
                const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
                const nextTotal = parseNonNegativeMoney(val, calcEffTotal());
                const rowRate = getEffVat().rate;
                if (isWorkRow) {
                  const mult = (row.hours > 0 ? row.hours : 1) * (p.quantity > 0 ? p.quantity : 1);
                  p.price = netPrice(nextTotal, mult, rowRate);
                  p.basePrice = unapplyWorkCardMarkup(p.price);
                  p.priceEditedByUser = true;
                } else {
                  const qty = p.quantity > 0 ? p.quantity : 1;
                  p.price = calcGoodsPriceFromTotal(nextTotal, qty, p.discountPercent, p.discountAmount, p.discountMode, rowRate);
                  if (p.discountPercent > 0 && p.discountMode !== "amount") {
                    p.discountAmount = Math.round(p.price * qty * p.discountPercent) / 100;
                  }
                }
                pruneUnchangedCommittedPatch(key);
                taxSpan.textContent = tableMoneyFmt.format(calcEffTax());
                paintPcSum?.();
                paintPcPrice?.();
                paintPcDiscount?.();
                syncPcRowState();
                notifySaveBar();
              },
              onRevert(snap) {
                restoreCommittedSnapshot(snap);
                taxSpan.textContent = tableMoneyFmt.format(calcEffTax());
                paintPcSum?.();
                paintPcPrice?.();
                paintPcDiscount?.();
                syncPcRowState();
                notifySaveBar();
              },
              paintDisplay: paintPcTotal,
            });
          }
          tr.append(totalCell);
        } else if (isEditing && (isAdmin ? (isWorkRow && allowWorkPriceEdit) : canEditField("total")) && !Boolean(patch?.noAccounting ?? row.noAccounting)) {
          const totalInput = el("input", undefined, "order-edit-input order-edit-input--price order-edit-input--total");
          totalInput.type = "number";
          totalInput.min = "0";
          totalInput.step = "0.01";
          totalInput.dataset.orderCommittedTotal = key;
          totalInput.setAttribute("aria-label", "Сумма");
          totalInput.value = String(calcEffTotal());
          totalInputRef = totalInput;
          const applyTotal = (normalize) => {
            clearFeedback();
            const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
            const nextTotal = parseNonNegativeMoney(totalInput.value, calcEffTotal());
            if (normalize) totalInput.value = String(nextTotal);
            const rowRate = getEffVat().rate;
            if (isWorkRow) {
              const mult = (row.hours > 0 ? row.hours : 1) * (p.quantity > 0 ? p.quantity : 1);
              p.price = netPrice(nextTotal, mult, rowRate);
              p.basePrice = unapplyWorkCardMarkup(p.price);
              p.priceEditedByUser = true;
            } else {
              const qty = p.quantity > 0 ? p.quantity : 1;
              p.price = calcGoodsPriceFromTotal(nextTotal, qty, p.discountPercent, p.discountAmount, p.discountMode, rowRate);
            }
            pruneUnchangedCommittedPatch(key);
            taxSpan.textContent = tableMoneyFmt.format(calcEffTax());
            lineSumSpan.textContent = tableMoneyFmt.format(calcEffSum());
            if (priceInputRef) priceInputRef.value = String(p.price);
            if (priceDisplaySpan) priceDisplaySpan.textContent = tableMoneyFmt.format(p.price);
            notifySaveBar();
          };
          totalInput.addEventListener("input", () => applyTotal(false));
          totalInput.addEventListener("change", () => applyTotal(true));
          tr.append(buildCell(col, index, totalInput));
        } else {
          tr.append(buildCell(col, index, sumSpan));
        }
      } else if (col.key === "actions") {
        const endActions = el("div", undefined, "order-inline-row__end-actions");
        if (canEdit) {
          if (isDeleting) {
            const restoreBtn = el("button", "↩", "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
            restoreBtn.type = "button";
            restoreBtn.dataset.orderCommittedRestore = key;
            restoreBtn.title = "Отменить удаление";
            restoreBtn.setAttribute("aria-label", "Отменить удаление");
            restoreBtn.addEventListener("click", () => {
              clearFeedback();
              stagedCommittedDeletions.delete(key);
              notify();
            });
            endActions.append(restoreBtn);
          } else {
            if (!pcInline) {
              if (isEditing) {
                const doneBtn = el("button", "✓", "order-inline-icon-btn order-inline-icon-btn--done order-inline-icon-btn--compact");
                doneBtn.type = "button";
                doneBtn.dataset.orderCommittedDone = key;
                doneBtn.title = "Завершить редактирование";
                doneBtn.setAttribute("aria-label", "Завершить редактирование");
                doneBtn.addEventListener("mousedown", (e) => e.preventDefault());
                doneBtn.addEventListener("click", () => {
                  cleanupRowSearch(`committed-edit-${key}`);
                  cleanupRowUi(`committed-edit-${key}`);
                  pruneUnchangedCommittedPatch(key);
                  editingCommittedKey = null;
                  notify();
                });
                endActions.append(doneBtn);
              } else {
                const editBtn = el("button", undefined, "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
                editBtn.type = "button";
                editBtn.dataset.orderCommittedEdit = key;
                editBtn.title = isMechanic ? "Предложить корректировку строки" : "Редактировать строку";
                editBtn.setAttribute("aria-label", isMechanic ? "Предложить корректировку строки" : "Редактировать строку");
                editBtn.append(editIconSvg());
                editBtn.addEventListener("click", () => {
                  clearFeedback();
                  if (editingCommittedKey && editingCommittedKey !== key) {
                    cleanupRowSearch(`committed-edit-${editingCommittedKey}`);
                    cleanupRowUi(`committed-edit-${editingCommittedKey}`);
                  }
                  editingCommittedKey = key;
                  notify();
                });
                endActions.append(editBtn);
              }
            }
            if (pcInline || patch) {
              const revertBtn = el("button", "↩", "order-inline-icon-btn order-inline-icon-btn--edit order-inline-icon-btn--compact");
              revertBtn.type = "button";
              revertBtn.dataset.orderCommittedRevert = key;
              revertBtn.title = "Отменить правки строки";
              revertBtn.setAttribute("aria-label", "Отменить правки строки");
              if (pcInline) {
                revertBtn.hidden = !patch;
                pcRevertBtnRef = revertBtn;
              }
              revertBtn.addEventListener("mousedown", (e) => e.preventDefault());
              revertBtn.addEventListener("click", () => {
                clearFeedback();
                closeActiveCellEditor(false);
                if (editingCommittedKey === key) {
                  cleanupRowSearch(`committed-edit-${key}`);
                  cleanupRowUi(`committed-edit-${key}`);
                  editingCommittedKey = null;
                }
                stagedCommittedUpdates.delete(key);
                notify();
              });
              endActions.append(revertBtn);
            }
            const removeBtn = el("button", "×", pcInline ? "dg-row-remove" : "order-inline-icon-btn order-inline-icon-btn--remove order-inline-icon-btn--compact");
            removeBtn.type = "button";
            removeBtn.dataset.orderCommittedDelete = key;
            removeBtn.title = isMechanic ? "Предложить удаление строки" : "Удалить строку из заказа";
            removeBtn.setAttribute("aria-label", isMechanic ? "Предложить удаление строки" : "Удалить строку из заказа");
            removeBtn.addEventListener("mousedown", (e) => e.preventDefault());
            removeBtn.addEventListener("click", () => {
              clearFeedback();
              closeActiveCellEditor(false);
              if (editingCommittedKey === key) {
                cleanupRowSearch(`committed-edit-${key}`);
                cleanupRowUi(`committed-edit-${key}`);
                editingCommittedKey = null;
              }
              selectedCommittedKeys[panelItemType]?.delete(key);
              stagedCommittedDeletions.set(key, {
                itemType: panelItemType,
                rowId: row.rowId || "",
                lineNumber: row.lineNumber || (fullIndex + 1),
                productId: row.productId || "",
                name: row.name,
                article: row.article || "",
                quantity: isWorkRow ? (row.multiplier || row.hours || 1) : (Number(row.quantity) || 1),
                price: Number(row.price) || 0,
              });
              notify();
            });
            endActions.append(removeBtn);
          }
        }
        tr.append(buildCell(col, index, endActions, { hideEmptyOnMobile: !canEdit }));
      } else {
        const cell = buildCell(col, index, renderDefaultCellValue(col, row) || missingDash);
        if (col.showOnMobile && !col.showOnMobile(row)) cell.classList.add("repair-order-desktop-only");
        col.decorateCell?.(cell, row);
        tr.append(cell);
      }
    }

    return tr;
  };

  // --- Atomic Save («Сохранить» / «Записать» / «Провести») ---
  const save = async ({ post = true, forcePost = false } = {}) => {
    closeActiveCellEditor(true);
    if (!canEdit || saving) return false;
    if (!isDirty() && !(isAdmin && forcePost)) return false;
    if (isAdmin && !hasOneCUser) {
      saveError = "Для администратора укажите пользователя 1С в настройках, чтобы сохранять и проводить заказы.";
      notifySaveBar();
      return false;
    }
    const incompleteAdmin = getIncompleteAdminRows();
    if (incompleteAdmin.length > 0) {
      saveError = `Выберите позицию из 1С или создайте её для строки «${incompleteAdmin[0].query.trim()}» (или уберите строку).`;
      notifySaveBar();
      return false;
    }

    const batteryBanner = isAdmin ? getBatterySerials?.() : null;
    if (isAdmin && post !== false && batteryBanner?.hasBatteries?.()) {
      const batErr = batteryBanner.validateForPost();
      if (batErr) {
        batteryBanner.revealFirstIncomplete?.();
        saveError = batErr;
        notifySaveBar();
        return false;
      }
    }

    const headerPatchCheck = getHeaderChanges();
    const isCancelling = typeof headerPatchCheck?.status === "string"
      && headerPatchCheck.status.trim().toLocaleLowerCase("ru-RU").includes("отмен");
    const preSaveError = typeof validateBeforeSave === "function"
      ? validateBeforeSave({ post, header: getHeaderChanges() })
      : null;
    if (preSaveError) {
      saveError = preSaveError;
      notifySaveBar();
      return false;
    }
    if (isAdmin && documentType === "workOrder" && post !== false && !isCancelling) {
      const undistributed = getUndistributedGoods();
      if (undistributed.length > 0) {
        saveError = `Нельзя провести заказ-наряд: не распределены товары по механикам (${undistributed.length} шт.). Распределите их на вкладке «Нераспределённые» или нажмите «Записать» без проведения.`;
        onUndistributedBlocked?.(undistributed.length);
        notifySaveBar();
        return false;
      }
    }
    if (documentType === "workOrder" && !isCancelling) {
      const missingNewWork = getValidNewRows().find((r) => r.itemType === "work" && !r.performerId);
      if (missingNewWork) {
        saveError = `Укажите исполнителя для работы «${missingNewWork.name || "без названия"}».`;
        onSwitchTab?.("work");
        notifySaveBar();
        return false;
      }
      if (isAdmin) {
        for (const draft of serverDrafts) {
          if (draft.itemType !== "work") continue;
          const dec = adminDraftDecisions.get(draft.id);
          if (dec?.mode === "approve" && !(dec.performerId || draft.performerId)) {
            saveError = `Укажите исполнителя для работы «${draft.name || "без названия"}».`;
            onSwitchTab?.("work");
            notifySaveBar();
            return false;
          }
        }
        const committedWork = getCommittedRows().work || [];
        for (let fullIndex = 0; fullIndex < committedWork.length; fullIndex += 1) {
          const row = committedWork[fullIndex];
          const key = committedRowKey("work", row, fullIndex);
          if (stagedCommittedDeletions.has(key) || stagedCommittedCancellations.has(key)) continue;
          const patch = stagedCommittedUpdates.get(key);
          const effPerfId = patch ? (patch.performerId || "") : (row.performerId || "");
          const effPerfName = patch ? (patch.performerName || "") : (row.performer || "");
          if (!effPerfId && !effPerfName && (post !== false || Boolean(patch))) {
            saveError = `Укажите исполнителя для работы «${(patch?.name || row.name) || "без названия"}».`;
            onSwitchTab?.("work");
            notifySaveBar();
            return false;
          }
        }
      }
    }

    saving = true;
    clearFeedback();
    notifySaveBar();
    let ok = false;

    try {
      const validNew = getValidNewRows();
      if (isMechanic) {
        const add = validNew.map((d) => ({
          itemType: d.itemType,
          productId: d.productId,
          name: d.name.trim(),
          ...(d.article ? { article: d.article } : {}),
          quantity: d.quantity,
          price: d.price,
          ...(d.itemType === "goods" && canEditField("noWriteOff") && d.noWriteOff ? { noWriteOff: true } : {}),
          ...(d.itemType === "goods" && canEditField("noAccounting") && d.noAccounting ? { noAccounting: true } : {}),
          ...(canEditField("performer") && d.performerId ? { performerId: d.performerId } : {}),
          ...(d.comment?.trim() ? { comment: d.comment.trim() } : {}),
        }));
        const update = [...stagedDraftUpdates.entries()]
          .filter(([id]) => !stagedDraftRemovals.has(id))
          .map(([id, patch]) => {
            const origDraft = serverDrafts.find((d) => d.id === id);
            const isGoodsDraft = (origDraft?.itemType || "goods") === "goods";
            return {
              id,
              ...(patch.productId !== undefined ? { productId: patch.productId } : {}),
              ...(patch.name !== undefined ? { name: patch.name } : {}),
              ...(patch.article !== undefined ? { article: patch.article } : {}),
              quantity: patch.quantity,
              ...(patch.price !== undefined ? { price: patch.price } : {}),
              ...(isGoodsDraft && canEditField("noWriteOff") && patch.noWriteOff !== undefined ? { noWriteOff: Boolean(patch.noWriteOff) } : {}),
              ...(isGoodsDraft && canEditField("noAccounting") && patch.noAccounting !== undefined ? { noAccounting: Boolean(patch.noAccounting) } : {}),
              ...(canEditField("performer") && patch.performerId !== undefined ? { performerId: patch.performerId } : {}),
              ...(patch.comment ? { comment: patch.comment } : {}),
            };
          });
        const remove = [...stagedDraftRemovals];

        // Convert mechanic's committed-row corrections & deletions into server draft records (edit / delete)
        for (const [key, patch] of stagedCommittedUpdates.entries()) {
          if (stagedCommittedDeletions.has(key)) continue;
          const existingCorr = serverDrafts.find((d) => (d.draftAction === "edit" || d.draftAction === "delete")
            && ((patch.rowId && d.targetRowId === patch.rowId) || (!d.targetRowId && patch.lineNumber && d.targetLineNumber === patch.lineNumber))
            && matchPanel(d, patch.itemType));
          const goodsFlags = patch.itemType === "goods" ? {
            ...(canEditField("noWriteOff") ? { noWriteOff: Boolean(patch.noWriteOff) } : {}),
            ...(canEditField("noAccounting") ? { noAccounting: Boolean(patch.noAccounting) } : {}),
          } : {};
          if (existingCorr && !stagedDraftRemovals.has(existingCorr.id)) {
            update.push({
              id: existingCorr.id,
              draftAction: "edit",
              ...(patch.productId ? { productId: patch.productId } : {}),
              name: patch.name,
              ...(patch.article ? { article: patch.article } : {}),
              quantity: patch.quantity,
              price: patch.price,
              ...goodsFlags,
              ...(patch.itemType === "work" && canEditField("performer") ? { performerId: patch.performerId || "" } : {}),
              ...(patch.rowId ? { targetRowId: patch.rowId } : {}),
              ...(patch.lineNumber ? { targetLineNumber: patch.lineNumber } : {}),
            });
          } else {
            add.push({
              itemType: patch.itemType,
              draftAction: "edit",
              ...(patch.productId ? { productId: patch.productId } : {}),
              name: patch.name,
              ...(patch.article ? { article: patch.article } : {}),
              quantity: patch.quantity,
              price: patch.price,
              ...goodsFlags,
              ...(documentType === "workOrder" && canEditField("performer") && patch.performerId ? { performerId: patch.performerId } : {}),
              ...(patch.rowId ? { targetRowId: patch.rowId } : {}),
              ...(patch.lineNumber ? { targetLineNumber: patch.lineNumber } : {}),
            });
          }
        }
        for (const del of stagedCommittedDeletions.values()) {
          const existingCorr = serverDrafts.find((d) => (d.draftAction === "edit" || d.draftAction === "delete")
            && ((del.rowId && d.targetRowId === del.rowId) || (!d.targetRowId && del.lineNumber && d.targetLineNumber === del.lineNumber))
            && matchPanel(d, del.itemType));
          if (existingCorr && !stagedDraftRemovals.has(existingCorr.id)) {
            update.push({
              id: existingCorr.id,
              draftAction: "delete",
              name: del.name || existingCorr.name,
              quantity: del.quantity || 1,
              price: del.price || 0,
              ...(del.rowId ? { targetRowId: del.rowId } : {}),
              ...(del.lineNumber ? { targetLineNumber: del.lineNumber } : {}),
            });
          } else {
            add.push({
              itemType: del.itemType,
              draftAction: "delete",
              ...(del.productId ? { productId: del.productId } : {}),
              name: del.name || "Строка заказа",
              ...(del.article ? { article: del.article } : {}),
              quantity: del.quantity || 1,
              price: del.price || 0,
              ...(del.rowId ? { targetRowId: del.rowId } : {}),
              ...(del.lineNumber ? { targetLineNumber: del.lineNumber } : {}),
            });
          }
        }

        const res = await fetch(`/api/repairs/${encodeURIComponent(documentId)}/drafts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ add, update, remove }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error(payload?.message || "Не удалось сохранить черновики в 1С.");
        }
        syncFromServer(payload.drafts);
        saveSuccess = "Черновики сохранены.";
        ok = true;
        saving = false;
        onSaved?.({
          kind: "drafts",
          drafts: payload.drafts,
          draftsCount: payload.draftsCount,
          missingDraftsCount: payload.missingDraftsCount,
          card: payload.card,
        });
      } else {
        const addItems = validNew.map((item) => ({
          itemType: item.itemType,
          ...(item.temporary ? { temporaryName: item.name } : { productId: item.productId }),
          ...(item.noWriteOff ? { noWriteOff: true } : {}),
          ...(item.noAccounting ? { noAccounting: true } : {}),
          quantity: item.quantity,
          price: item.price,
          ...(item.performerId ? { performerId: item.performerId } : {}),
          ...(item.discountPercent > 0 ? { discountPercent: item.discountPercent } : {}),
          ...(item.discountAmount > 0 ? { discountAmount: item.discountAmount } : {}),
          ...(item.vatRateId ? { vatRateId: item.vatRateId } : {}),
          ...(item.priceFromSupplierOrder ? { priceFromSupplierOrder: true } : {}),
          ...(item.preserveOriginalPrice ? { preserveOriginalPrice: true } : {}),
        }));
        const updateItems = [];
        const convertedTempDeletes = [];
        for (const [key, patch] of stagedCommittedUpdates.entries()) {
          if (stagedCommittedDeletions.has(key)) continue;
          if (patch.changedProduct && patch.temporary && patch.itemType === "goods") {
            convertedTempDeletes.push({
              itemType: patch.itemType,
              ...(patch.rowId ? { rowId: patch.rowId } : {}),
              ...(patch.lineNumber ? { lineNumber: patch.lineNumber } : {}),
            });
            addItems.push({
              itemType: patch.itemType,
              temporaryName: patch.name,
              noWriteOff: true,
              ...(patch.noAccounting ? { noAccounting: true } : {}),
              quantity: patch.quantity,
              price: patch.price,
              ...(patch.performerId ? { performerId: patch.performerId } : {}),
              ...(patch.discountPercent > 0 ? { discountPercent: patch.discountPercent } : {}),
              ...(patch.discountAmount > 0 ? { discountAmount: patch.discountAmount } : {}),
              ...(patch.vatRateId ? { vatRateId: patch.vatRateId } : {}),
            });
            continue;
          }
          const discChanged = patch.itemType !== "work" && (
            Math.abs((patch.discountPercent || 0) - (patch.origDiscountPercent || 0)) >= 0.005
            || Math.abs((patch.discountAmount || 0) - (patch.origDiscountAmount || 0)) >= 0.005
          );
          const vatRateChanged = (patch.vatRateId || "") !== (patch.origVatRateId || "");
          const priceChanged = patch.itemType === "work"
            ? Boolean(patch.priceEditedByUser && (isWorkCardMarkupEnabled() !== isInitialWorkCardMarkupEnabled() || Math.abs(patch.price - patch.origPrice) >= 0.005))
            : Math.abs(patch.price - patch.origPrice) >= 0.005;
          const entry = {
            itemType: patch.itemType,
            ...(patch.rowId ? { rowId: patch.rowId } : {}),
            ...(patch.lineNumber ? { lineNumber: patch.lineNumber } : {}),
            ...(patch.changedProduct && patch.productId ? { productId: patch.productId } : {}),
            ...(Math.abs(patch.quantity - patch.origQuantity) >= 0.0001 ? { quantity: patch.quantity } : {}),
            ...(priceChanged ? { price: patch.price } : {}),
            ...(documentType === "workOrder" && (patch.performerId || "") !== (patch.origPerformerId || "")
              ? { performerId: patch.performerId || "" }
              : {}),
            ...(patch.noWriteOff !== patch.origNoWriteOff ? { noWriteOff: patch.noWriteOff } : {}),
            ...(patch.noAccounting !== patch.origNoAccounting ? { noAccounting: patch.noAccounting } : {}),
            ...(vatRateChanged && patch.vatRateId ? { vatRateId: patch.vatRateId } : {}),
            ...(discChanged ? {
              discountPercent: patch.discountPercent || 0,
              discountAmount: patch.discountAmount || 0,
              ...(patch.discountMode ? { discountMode: patch.discountMode } : {}),
            } : {}),
          };
          if (entry.noWriteOff !== undefined || entry.noAccounting !== undefined || entry.productId !== undefined || entry.quantity !== undefined || entry.price !== undefined
            || entry.performerId !== undefined || entry.discountPercent !== undefined || entry.discountAmount !== undefined || entry.vatRateId !== undefined) {
            updateItems.push(entry);
          }
        }
        const deleteItems = [
          ...convertedTempDeletes,
          ...[...stagedCommittedDeletions.values()].map((item) => ({
            itemType: item.itemType,
            ...(item.rowId ? { rowId: item.rowId } : {}),
            ...(item.lineNumber ? { lineNumber: item.lineNumber } : {}),
          })),
        ];
        const cancelItems = [...stagedCommittedCancellations.values()].map((item) => ({
          itemType: item.itemType,
          ...(item.rowId ? { rowId: item.rowId } : {}),
          ...(item.lineNumber ? { lineNumber: item.lineNumber } : {}),
          ...(item.quantity > 0 && item.quantity < item.origQuantity ? { quantity: item.quantity } : {}),
          ...(item.reasonId ? { reasonId: item.reasonId } : {}),
        }));
        const restoreCancelledItems = [...stagedCancelledRestores.keys()].map((lineNumber) => ({ lineNumber }));
        const approveDrafts = [];
        const rejectDraftIds = [];
        const linkDrafts = [];
        for (const draft of serverDrafts) {
          const dec = adminDraftDecisions.get(draft.id);
          if (!dec) continue;
          if (dec.mode === "approve") {
            const draftAction = draft.draftAction || "add";
            const productId = effectiveDraftProductId(draft);
            if (draftAction === "add" && !productId) {
              throw new Error(`Позиция «${draft.name}» отсутствует в базе 1С. Создайте или подберите её перед подтверждением.`);
            }
            approveDrafts.push({
              draftId: draft.id,
              ...(productId ? { productId } : {}),
              quantity: dec.quantity,
              price: dec.price,
              ...((dec.performerId || (draft.itemType === "work" && (dec.performerId || "") !== (draft.performerId || "")))
                ? { performerId: dec.performerId || "" }
                : {}),
              ...(draft.itemType !== "work" && (Boolean(dec.noWriteOff) || Boolean(dec.noWriteOff) !== Boolean(draft.noWriteOff))
                ? { noWriteOff: Boolean(dec.noWriteOff) }
                : {}),
              ...(draft.itemType !== "work" && (Boolean(dec.noAccounting) || Boolean(dec.noAccounting) !== Boolean(draft.noAccounting))
                ? { noAccounting: Boolean(dec.noAccounting) }
                : {}),
            });
          } else if (dec.mode === "reject") {
            rejectDraftIds.push(draft.id);
          } else if (dec.linkedProduct?.id) {
            linkDrafts.push({
              draftId: draft.id,
              productId: dec.linkedProduct.id,
            });
          }
        }
        const res = await fetch(`/api/repairs/${encodeURIComponent(documentId)}/apply`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(getHeaderChanges() ? { header: getHeaderChanges() } : {}),
            ...(post === false ? { post: false } : forcePost ? { post: true } : {}),
            addItems,
            ...(updateItems.length ? { updateItems } : {}),
            ...(deleteItems.length ? { deleteItems } : {}),
            ...(cancelItems.length ? { cancelItems } : {}),
            ...(restoreCancelledItems.length ? { restoreCancelledItems } : {}),
            approveDrafts,
            rejectDraftIds,
            linkDrafts,
            ...(batteryBanner?.hasBatteries?.() && (batteryBanner.isDirty() || post !== false)
              ? { batterySerials: batteryBanner.getSlotsPayload() }
              : {}),
          }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (controller.signal.aborted) return false;
        if (!res.ok) {
          throw new Error(payload?.message || "Не удалось сохранить заказ в 1С.");
        }
        syncFromServer(payload.drafts);
        saveSuccess = post === false
          ? "Документ записан в 1С."
          : payload.posted
            ? "Изменения сохранены, заказ проведён в 1С."
            : "Изменения сохранены.";
        if (payload.details) {
          taxSettings = payload.details;
          initialVatState.vat = Boolean(payload.details.vat);
          initialVatState.vatIncluded = Boolean(payload.details.vatIncluded);
          if (typeof payload.details.excludeFromGrossProfit === "boolean") {
            grossProfitExcluded = payload.details.excludeFromGrossProfit;
          }
          if (typeof payload.details.requireGoodsPerformer === "boolean") {
            goodsPerformerFeatureEnabled = !grossProfitExcluded;
            goodsPerformerRequired = !grossProfitExcluded && payload.details.requireGoodsPerformer;
          } else if (grossProfitExcluded) {
            goodsPerformerFeatureEnabled = false;
            goodsPerformerRequired = false;
          }
        }
        ok = true;
        saving = false;
        onSaved?.({
          kind: "apply",
          posted: payload.posted,
          details: payload.details,
          drafts: payload.drafts,
          draftsCount: payload.draftsCount,
          missingDraftsCount: payload.missingDraftsCount,
          card: payload.card,
        });
        lastWorkCardMarkup = isWorkCardMarkupEnabled();
      }
    } catch (error) {
      if (error?.name === "AbortError") return false;
      saveError = error?.name === "TimeoutError"
        ? "1С не ответила вовремя при сохранении."
        : (error instanceof Error ? error.message : "Не удалось сохранить изменения.");
    } finally {
      if (!controller.signal.aborted) {
        saving = false;
        notifySaveBar();
      }
    }
    return ok;
  };

  // --- Sticky Save Bar (mounted in dialog footer) ---
  const renderSaveBar = (container) => {
    container.replaceChildren();
    const dirty = isDirty();
    if (!canEdit || (!dirty && !saveError && !saveSuccess && !(isAdmin && !hasOneCUser && serverDrafts.length > 0))) {
      container.hidden = true;
      return;
    }
    container.hidden = false;

    if (saveError) {
      const err = el("p", saveError, "order-save-bar__feedback order-save-bar__feedback--error");
      err.setAttribute("role", "alert");
      container.append(err);
    } else if (saveSuccess && !dirty) {
      const ok = el("p", saveSuccess, "order-save-bar__feedback order-save-bar__feedback--success");
      ok.setAttribute("role", "status");
      container.append(ok);
    }

    if (isAdmin && !hasOneCUser && (dirty || serverDrafts.length > 0)) {
      const warn = el("p", "Для проведения заказов в 1С укажите вашего пользователя 1С в настройках аккаунта.", "order-save-bar__feedback order-save-bar__feedback--warn");
      container.append(warn);
    }

    if (!dirty) return;

    const willPost = isAdmin && willPostToOneC();
    const row = el("div", undefined, "order-save-bar__row");
    const info = el("div", undefined, "order-save-bar__info");
    info.append(el("strong", pendingSummary(), "order-save-bar__summary"));
    if (willPost) {
      const header = getHeaderChanges();
      const note = header?.certificates || header?.cashPayment !== undefined
        ? "Итог с учётом сертификатов и способа оплаты рассчитает 1С при проведении"
        : "Документ будет проведён в 1С";
      info.append(el("span", note, "order-save-bar__note"));
    } else if (isMechanic) {
      info.append(el("span", "Изменения сохранятся как черновики на проверку администратору", "order-save-bar__note"));
    }

    const actions = el("div", undefined, "order-save-bar__actions");
    const cancelBtn = el("button", "Отменить", "order-edit-btn order-edit-btn--ghost");
    cancelBtn.type = "button";
    cancelBtn.disabled = saving;
    cancelBtn.addEventListener("click", resetChanges);

    const writeBtn = willPost
      ? el("button", saving ? "Записываем…" : "Записать", "order-edit-btn order-edit-btn--ghost")
      : null;
    if (writeBtn) {
      writeBtn.type = "button";
      writeBtn.dataset.orderWriteBtn = "true";
      writeBtn.title = "Записать документ в 1С без проведения";
      writeBtn.disabled = saving || (isAdmin && !hasOneCUser);
      writeBtn.addEventListener("click", () => void save({ post: false }));
    }

    const submitLabel = willPost
      ? (saving ? "Проводим…" : "Провести")
      : (saving ? "Сохраняем…" : "Сохранить");
    const saveBtn = el("button", submitLabel, "order-save-bar__submit");
    saveBtn.type = "button";
    saveBtn.dataset.orderSaveBtn = "true";
    saveBtn.disabled = saving || (isAdmin && !hasOneCUser);
    saveBtn.addEventListener("click", () => void save());

    actions.append(cancelBtn, ...(writeBtn ? [writeBtn] : []), saveBtn);
    row.append(info, actions);
    container.append(row);
  };

  const exitRowEdit = () => {
    if (activeCellEditor) {
      closeActiveCellEditor(false);
      return true;
    }
    if (!editingCommittedKey) return false;
    const key = editingCommittedKey;
    cleanupRowSearch(`committed-edit-${key}`);
    cleanupRowUi(`committed-edit-${key}`);
    pruneUnchangedCommittedPatch(key);
    editingCommittedKey = null;
    notify();
    return true;
  };

  const destroy = () => {
    controller.abort();
    cleanupAllRowSearches();
  };

  const getEffectiveGoodsForBatteries = () => {
    const committed = getCommittedRows()?.goods ?? [];
    const result = [];
    committed.forEach((row, idx) => {
      const key = committedRowKey("goods", row, idx);
      if (stagedCommittedDeletions.has(key)) return;
      const patch = stagedCommittedUpdates.get(key);
      const pid = (patch?.changedProduct && patch?.productId) ? patch.productId : row.productId;
      if (!pid) return;
      const qty = patch?.quantity !== undefined ? patch.quantity : row.quantity;
      const name = patch?.name || row.name || "";
      if (Number(qty) > 0) result.push({ productId: pid, name, quantity: Number(qty) });
    });
    for (const row of getValidNewRows()) {
      if (row.itemType === "goods" && row.productId && Number(row.quantity) > 0) {
        result.push({ productId: row.productId, name: row.name || "", quantity: Number(row.quantity) });
      }
    }
    if (isAdmin) {
      for (const draft of serverDrafts) {
        const dec = adminDraftDecisions.get(draft.id);
        if (dec?.mode !== "approve" || (draft.draftAction && draft.draftAction !== "add")) continue;
        if (draft.itemType === "goods") {
          const pid = effectiveDraftProductId(draft);
          if (pid && Number(dec.quantity) > 0) {
            result.push({ productId: pid, name: draft.name || "", quantity: Number(dec.quantity) });
          }
        }
      }
    }
    return result;
  };

  const isGoodsRowRequiringPerformer = (item) => {
    if (documentType !== "workOrder" || grossProfitExcluded || !item) return false;
    if (item.temporary || item.noWriteOff || item.noAccounting) return false;
    if (!(Number(item.quantity) > 0)) return false;
    const name = String(item.name || "").toLocaleLowerCase("ru-RU");
    if (name.includes("временный товар")) return false;
    return true;
  };

  const getUndistributedGoods = () => {
    if (documentType !== "workOrder" || !isAdmin || grossProfitExcluded || !goodsPerformerFeatureEnabled) return [];
    const list = [];
    for (const row of stagedNewRows) {
      if (row.itemType !== "goods") continue;
      if (row.temporary || !row.productId) continue;
      if (!isGoodsRowRequiringPerformer(row)) continue;
      if (row.performerId) continue;
      const qty = Number(row.quantity) || 0;
      const price = Number(row.price) || 0;
      list.push({
        kind: "new",
        key: row.localId,
        localId: row.localId,
        lineNumber: "Нов.",
        name: row.name || row.query || "",
        article: row.article || "",
        quantity: qty,
        price,
        total: Math.round(price * qty * 100) / 100,
        performerId: "",
        performerName: "",
      });
    }
    for (const draft of serverDrafts) {
      if (draft.itemType === "work") continue;
      const dec = adminDraftDecisions.get(draft.id);
      if (!dec || dec.mode !== "approve") continue;
      if ((draft.draftAction || "add") === "delete") continue;
      const name = dec.linkedProduct?.name || draft.name || "";
      const eff = { name, quantity: dec.quantity, noWriteOff: dec.noWriteOff, noAccounting: dec.noAccounting };
      if (!isGoodsRowRequiringPerformer(eff)) continue;
      if (dec.performerId) continue;
      const qty = Number(dec.quantity) || 0;
      const price = Number(dec.price) || 0;
      list.push({
        kind: "draft",
        key: draft.id,
        draftId: draft.id,
        lineNumber: "Черн.",
        name,
        article: dec.linkedProduct?.article || draft.article || "",
        quantity: qty,
        price,
        total: Math.round(price * qty * 100) / 100,
        performerId: "",
        performerName: "",
      });
    }
    if (goodsPerformerRequired) {
      const committed = getCommittedRows()?.goods || [];
      for (let fullIndex = 0; fullIndex < committed.length; fullIndex += 1) {
        const row = committed[fullIndex];
        const key = committedRowKey("goods", row, fullIndex);
        if (stagedCommittedDeletions.has(key)) continue;
        const patch = stagedCommittedUpdates.get(key) || null;
        const effName = patch ? patch.name : row.name;
        const effArticle = patch ? patch.article : (row.article || "");
        const effQty = patch ? patch.quantity : (Number(row.quantity) || 0);
        const effPrice = patch ? patch.price : (Number(row.price) || 0);
        const effNoWriteOff = patch ? patch.noWriteOff : Boolean(row.noWriteOff);
        const effNoAccounting = patch ? patch.noAccounting : Boolean(row.noAccounting);
        const effPerformerId = patch ? (patch.performerId || "") : (row.performerId || "");
        const effPerformerName = patch ? (patch.performerName || "") : (row.performer || "");
        if (!isGoodsRowRequiringPerformer({
          name: effName,
          quantity: effQty,
          temporary: row.temporary,
          noWriteOff: effNoWriteOff,
          noAccounting: effNoAccounting,
        })) continue;
        if (effPerformerId || effPerformerName) continue;
        list.push({
          kind: "committed",
          key,
          row,
          fullIndex,
          lineNumber: row.lineNumber || (fullIndex + 1),
          name: effName || "",
          article: effArticle,
          quantity: effQty,
          price: effPrice,
          total: patch ? Math.round(effPrice * effQty * 100) / 100 : (Number(row.total) || 0),
          performerId: "",
          performerName: "",
        });
      }
    }
    return list;
  };

  const assignPerformerToUndistributedRow = (entry, perfId, perfName, { silent = false } = {}) => {
    if (!entry) return;
    clearFeedback();
    if (entry.kind === "new") {
      const target = stagedNewRows.find((r) => r.localId === entry.localId);
      if (target) {
        target.performerId = perfId || "";
        target.performerName = perfName || performerNameById(perfId) || "";
      }
    } else if (entry.kind === "draft") {
      const draft = serverDrafts.find((d) => d.id === entry.draftId);
      if (draft) {
        const dec = ensureAdminDecision(draft);
        dec.performerId = perfId || "";
      }
    } else if (entry.kind === "committed") {
      const p = ensureCommittedPatch("goods", entry.row, entry.fullIndex, entry.key);
      p.performerId = perfId || "";
      p.performerName = perfName || performerNameById(perfId) || "";
      pruneUnchangedCommittedPatch(entry.key);
    }
    if (!silent) notify();
  };

  const assignPerformerToCommittedKeys = (panelItemType, allCommittedRows, keys, perfId, perfName) => {
    if (!perfId || !Array.isArray(keys) || !keys.length) return 0;
    const keySet = new Set(keys);
    const labelName = perfName || performerNameById(perfId) || "";
    let count = 0;
    allCommittedRows.forEach((row, fullIndex) => {
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (!keySet.has(key) || stagedCommittedDeletions.has(key)) return;
      const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
      p.performerId = perfId;
      p.performerName = labelName;
      pruneUnchangedCommittedPatch(key);
      count += 1;
    });
    if (count > 0) clearFeedback();
    return count;
  };

  const setVatRateToCommittedKeys = (panelItemType, allCommittedRows, keys, vatRateObj) => {
    if (!vatRateObj?.id || !Array.isArray(keys) || !keys.length) return 0;
    const keySet = new Set(keys);
    let count = 0;
    allCommittedRows.forEach((row, fullIndex) => {
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (!keySet.has(key) || stagedCommittedDeletions.has(key)) return;
      const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
      p.vatRateId = vatRateObj.id;
      p.vatRateName = vatRateObj.name || "";
      p.rate = Number(vatRateObj.rate) || 0;
      p.vatCalc = Boolean(vatRateObj.calc);
      pruneUnchangedCommittedPatch(key);
      count += 1;
    });
    if (count > 0) clearFeedback();
    return count;
  };

  const resolvePricesByType = async (priceTypeId, productIds) => {
    const cleanTypeId = String(priceTypeId ?? "").trim();
    const uniqueIds = [...new Set((Array.isArray(productIds) ? productIds : []).map((id) => String(id ?? "").trim()).filter(Boolean))];
    if (!cleanTypeId || !uniqueIds.length) return new Map();
    const res = await fetch(`/api/repairs/${encodeURIComponent(documentId)}/resolve-prices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productIds: uniqueIds, priceTypeId: cleanTypeId }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(payload?.items)) {
      throw new Error(payload?.message || "Не удалось получить цены по выбранному виду из 1С.");
    }
    const map = new Map();
    for (const item of payload.items) {
      if (item && typeof item.productId === "string") {
        map.set(item.productId, Number(item.price) || 0);
      }
    }
    return map;
  };

  const applyPricesToCommittedKeys = (panelItemType, allCommittedRows, keys, priceMap) => {
    const keySet = new Set(Array.isArray(keys) ? keys : []);
    let updatedCount = 0;
    let zeroPriceCount = 0;
    let missingProductCount = 0;
    allCommittedRows.forEach((row, fullIndex) => {
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (!keySet.has(key) || stagedCommittedDeletions.has(key)) return;
      const existingPatch = stagedCommittedUpdates.get(key);
      const effProductId = existingPatch?.productId || row.productId || "";
      if (!effProductId) {
        missingProductCount += 1;
        return;
      }
      const resolved = priceMap instanceof Map ? priceMap.get(effProductId) : undefined;
      if (typeof resolved !== "number" || !Number.isFinite(resolved) || resolved <= 0) {
        zeroPriceCount += 1;
        return;
      }
      const p = ensureCommittedPatch(panelItemType, row, fullIndex, key);
      if (panelItemType === "work") {
        p.basePrice = resolved;
        p.price = applyWorkCardMarkup(resolved);
      } else {
        p.price = resolved;
        if (p.discountPercent > 0 && p.discountMode !== "amount") {
          p.discountAmount = Math.round(p.price * p.quantity * p.discountPercent) / 100;
        }
      }
      pruneUnchangedCommittedPatch(key);
      updatedCount += 1;
    });
    if (updatedCount > 0) clearFeedback();
    return { updatedCount, zeroPriceCount, missingProductCount };
  };

  const assignPerformerToAllUndistributed = (perfId, perfName, targetKeys = null) => {
    if (!perfId) return 0;
    const labelName = perfName || performerNameById(perfId) || "";
    const keySet = targetKeys instanceof Set
      ? (targetKeys.size > 0 ? targetKeys : null)
      : (Array.isArray(targetKeys) && targetKeys.length > 0 ? new Set(targetKeys) : null);
    const items = getUndistributedGoods().filter((item) => !keySet || keySet.has(item.key));
    if (!items.length) return 0;
    for (const item of items) {
      assignPerformerToUndistributedRow(item, perfId, labelName, { silent: true });
    }
    clearFeedback();
    notify();
    return items.length;
  };

  return {
    canEdit,
    isAdmin,
    isMechanic,
    isDirty,
    hasItemChanges,
    isSaving: () => saving,
    headerChanged() {
      clearFeedback();
      if (recalculateStagedWorkCardMarkup()) notify();
      else notifySaveBar();
    },
    notifyBatteryChanged() { clearFeedback(); notifySaveBar(); },
    getEffectiveGoodsForBatteries,
    isGoodsRowRequiringPerformer,
    getUndistributedGoods,
    assignPerformerToCommittedKeys,
    setVatRateToCommittedKeys,
    resolvePricesByType,
    applyPricesToCommittedKeys,
    getVatRates,
    getEffectiveTaxSettings: () => ({
      vat: Boolean(taxSettings?.vat),
      vatIncluded: Boolean(taxSettings?.vatIncluded),
      vatRate: Number(taxSettings?.vatRate) || 0,
      vatRates: getVatRates(),
    }),
    isHeaderVatChanged,
    assignPerformerToUndistributedRow,
    assignPerformerToAllUndistributed,
    getPerformers: () => performers,
    buildPerformerCombobox,
    tabDraftCounts,
    hasEditableRows,
    hasGoodsDiscount,
    addNewRow,
    removeNewRow,
    getNewRowById: (localId) => stagedNewRows.find((r) => r.localId === localId) || null,
    getDraftById: (draftId) => savedDrafts.find((d) => d.id === draftId) || null,
    isDraftMarkedRemove: (draftId) => stagedDraftRemovals.has(draftId),
    toggleDraftRemoval: (draftId) => {
      clearFeedback();
      closeActiveCellEditor(false);
      if (stagedDraftRemovals.has(draftId)) {
        stagedDraftRemovals.delete(draftId);
      } else {
        if (editingDraftId === draftId) {
          cleanupRowSearch(`draft-edit-${draftId}`);
          cleanupRowUi(`draft-edit-${draftId}`);
          editingDraftId = null;
        }
        stagedDraftRemovals.add(draftId);
      }
      notify();
    },
    isCommittedDeleting: (key) => stagedCommittedDeletions.has(key),
    hasCommittedPatch: (key) => stagedCommittedUpdates.has(key),
    isCommittedCancelling: (key) => stagedCommittedCancellations.has(key),
    getCommittedCancelInfo: (key) => stagedCommittedCancellations.get(key) || null,
    getStagedCancellations: () => [...stagedCommittedCancellations.values()],
    isCancelledRestoring: (lineNumber) => stagedCancelledRestores.has(lineNumber),
    toggleRestoreCancelledRow: (cancelledRow) => {
      if (!canEdit || !isAdmin || !cancelledRow?.lineNumber) return;
      clearFeedback();
      if (stagedCancelledRestores.has(cancelledRow.lineNumber)) {
        stagedCancelledRestores.delete(cancelledRow.lineNumber);
      } else {
        stagedCancelledRestores.set(cancelledRow.lineNumber, cancelledRow);
      }
      notify();
    },
    markCommittedCancellation: (panelItemType, row, fullIndex, options = {}) => {
      if (!canEdit || !isAdmin) return;
      const key = committedRowKey(panelItemType, row, fullIndex);
      const isWorkRow = panelItemType === "work";
      const origQty = isWorkRow ? (Number(row.multiplier || row.hours || 1) || 1) : (Number(row.quantity) || 1);
      const reqQty = typeof options.quantity === "number" && options.quantity > 0 ? Math.min(origQty, options.quantity) : origQty;
      clearFeedback();
      closeActiveCellEditor(false);
      if (editingCommittedKey === key) {
        cleanupRowSearch(`committed-edit-${key}`);
        cleanupRowUi(`committed-edit-${key}`);
        editingCommittedKey = null;
      }
      stagedCommittedDeletions.delete(key);
      stagedCommittedCancellations.set(key, {
        key,
        itemType: panelItemType,
        rowId: row.rowId || "",
        lineNumber: row.lineNumber || (fullIndex + 1),
        productId: row.productId || "",
        name: row.name,
        article: row.article || "",
        quantity: reqQty,
        origQuantity: origQty,
        price: Number(row.price) || 0,
        reasonId: options.reasonId || "",
        reasonName: options.reasonName || "",
        fromReturn: Boolean(options.fromReturn),
      });
      notify();
    },
    unmarkCommittedCancellation: (key) => {
      clearFeedback();
      stagedCommittedCancellations.delete(key);
      if (stagedCommittedCancellations.size === 0) returnCancelNotice = "";
      notify();
    },
    applyReturnCancellations: (returnCancelLines, goodsRows, receiptNumber = "") => {
      if (!canEdit || !isAdmin || !Array.isArray(returnCancelLines) || !returnCancelLines.length) return 0;
      const rows = Array.isArray(goodsRows) ? goodsRows : (getCommittedRows()?.goods || []);
      let matchedCount = 0;
      clearFeedback();
      closeActiveCellEditor(false);
      for (const ret of returnCancelLines) {
        let remaining = Number(ret.quantity) || 0;
        if (remaining <= 0) continue;
        for (let fullIndex = 0; fullIndex < rows.length && remaining > 0; fullIndex += 1) {
          const row = rows[fullIndex];
          const key = committedRowKey("goods", row, fullIndex);
          if (stagedCommittedDeletions.has(key)) continue;
          if (!row.productId || row.productId !== ret.productId) continue;
          if (Math.abs((Number(row.price) || 0) - (Number(ret.price) || 0)) > 0.009) continue;
          const origQty = Number(row.quantity) || 0;
          const prevCancel = stagedCommittedCancellations.get(key);
          const alreadyCancelled = prevCancel ? Number(prevCancel.quantity) || 0 : 0;
          const available = Math.max(0, Math.round((origQty - alreadyCancelled) * 1000) / 1000);
          if (available <= 0) continue;
          const take = Math.min(remaining, available);
          const nextCancelQty = Math.round((alreadyCancelled + take) * 1000) / 1000;
          stagedCommittedCancellations.set(key, {
            key,
            itemType: "goods",
            rowId: row.rowId || "",
            lineNumber: row.lineNumber || (fullIndex + 1),
            productId: row.productId || "",
            name: row.name,
            article: row.article || "",
            quantity: nextCancelQty,
            origQuantity: origQty,
            price: Number(row.price) || 0,
            reasonId: prevCancel?.reasonId || "",
            reasonName: prevCancel?.reasonName || "Возврат от покупателя",
            fromReturn: true,
          });
          remaining = Math.round((remaining - take) * 1000) / 1000;
          matchedCount += 1;
        }
      }
      if (matchedCount > 0) {
        returnCancelNotice = receiptNumber
          ? `Возврат № ${receiptNumber} проведён — строки отменены. Проверьте и нажмите «Провести»`
          : "Возврат от покупателя проведён — строки отменены. Проверьте и нажмите «Провести»";
        notify();
      }
      return matchedCount;
    },
    restoreCommittedDeletion: (key) => {
      clearFeedback();
      stagedCommittedDeletions.delete(key);
      notify();
    },
    revertCommittedPatch: (key) => {
      clearFeedback();
      closeActiveCellEditor(false);
      if (editingCommittedKey === key) {
        cleanupRowSearch(`committed-edit-${key}`);
        cleanupRowUi(`committed-edit-${key}`);
        editingCommittedKey = null;
      }
      stagedCommittedUpdates.delete(key);
      notify();
    },
    markCommittedDeletion: (panelItemType, row, fullIndex) => {
      if (!canEdit) return;
      const key = committedRowKey(panelItemType, row, fullIndex);
      const isWorkRow = panelItemType === "work";
      clearFeedback();
      closeActiveCellEditor(false);
      if (editingCommittedKey === key) {
        cleanupRowSearch(`committed-edit-${key}`);
        cleanupRowUi(`committed-edit-${key}`);
        editingCommittedKey = null;
      }
      selectedCommittedKeys[panelItemType]?.delete(key);
      stagedCommittedDeletions.set(key, {
        itemType: panelItemType,
        rowId: row.rowId || "",
        lineNumber: row.lineNumber || (fullIndex + 1),
        productId: row.productId || "",
        name: row.name,
        article: row.article || "",
        quantity: isWorkRow ? (row.multiplier || row.hours || 1) : (Number(row.quantity) || 1),
        price: Number(row.price) || 0,
      });
      notify();
    },
    getClipboardInfo,
    startPaste,
    handleBarcodeScan,
    toggleManualScan,
    showScanFeedback,
    buildBarcodeBanner,
    buildDiscountBar,
    computeLiveTotals,
    getCommittedSelectionStats,
    toggleSelectAllCommitted,
    buildCommittedBulkBar,
    buildPastePromptBar,
    buildCommittedTableRow,
    buildDraftsBulkBar,
    buildInlineTableRows,
    renderSaveBar,
    save,
    resetChanges,
    getFeedback: () => ({ error: saveError, success: saveSuccess, summary: pendingSummary(), hasOneCUser }),
    copySelectedCommitted,
    deleteSelectedCommitted,
    getSelectedCommittedKeys: (panelItemType) => [...(selectedCommittedKeys[panelItemType] ?? [])],
    selectCommittedKeys: (panelItemType, keys, { silent = false } = {}) => {
      const set = selectedCommittedKeys[panelItemType];
      if (!set) return;
      set.clear();
      for (const k of keys) set.add(k);
      if (!silent) notify();
    },
    startEditCommittedRow: (panelItemType, row, fullIndex) => {
      if (!canEdit) return;
      const key = committedRowKey(panelItemType, row, fullIndex);
      if (pcClickToEdit()) {
        const tr = document.querySelector(`tr.order-committed-row[data-committed-row-key="${CSS.escape(key)}"]`);
        const firstCell = tr?.querySelector("[data-dg-edit-cell='quantity'], [data-dg-edit-cell='multiplier'], [data-dg-edit-cell='price'], [data-dg-edit-cell='name']");
        triggerPcCellEdit(firstCell);
        return;
      }
      if (editingCommittedKey && editingCommittedKey !== key) {
        cleanupRowSearch(`committed-edit-${editingCommittedKey}`);
        cleanupRowUi(`committed-edit-${editingCommittedKey}`);
        pruneUnchangedCommittedPatch(editingCommittedKey);
      }
      editingCommittedKey = key;
      notify();
    },
    setTaxSettings: (nextTax, { silent = false } = {}) => {
      if (nextTax && typeof nextTax === "object") {
        taxSettings = { ...taxSettings, ...nextTax };
        if (!silent) notify();
      }
    },
    applyNomenclatureUpdate: (updated) => {
      if (!updated?.id) return false;
      let changed = false;
      const isService = Boolean(updated.isService);
      for (const row of stagedNewRows) {
        if (row.productId === updated.id) {
          if (typeof updated.name === "string" && updated.name && row.name !== updated.name) {
            row.name = updated.name;
            changed = true;
          }
          if (!isService && row.itemType !== "work" && typeof updated.article === "string" && row.article !== updated.article) {
            row.article = updated.article;
            changed = true;
          }
        }
      }
      for (const patch of stagedCommittedUpdates.values()) {
        if (patch.productId === updated.id) {
          if (typeof updated.name === "string" && updated.name && patch.name !== updated.name) {
            patch.name = updated.name;
            changed = true;
          }
          if (!isService && patch.itemType !== "work" && typeof updated.article === "string" && patch.article !== updated.article) {
            patch.article = updated.article;
            changed = true;
          }
        }
      }
      for (const del of stagedCommittedDeletions.values()) {
        if (del.productId === updated.id) {
          if (typeof updated.name === "string" && updated.name && del.name !== updated.name) {
            del.name = updated.name;
            changed = true;
          }
          if (!isService && del.itemType !== "work" && typeof updated.article === "string" && del.article !== updated.article) {
            del.article = updated.article;
            changed = true;
          }
        }
      }
      for (const cancel of stagedCommittedCancellations.values()) {
        if (cancel.productId === updated.id) {
          if (typeof updated.name === "string" && updated.name && cancel.name !== updated.name) {
            cancel.name = updated.name;
            changed = true;
          }
          if (!isService && typeof updated.article === "string" && cancel.article !== updated.article) {
            cancel.article = updated.article;
            changed = true;
          }
        }
      }
      return changed;
    },
    exitRowEdit,
    destroy,
  };
}
