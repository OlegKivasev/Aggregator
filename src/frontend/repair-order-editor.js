import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js?v=oil-3";

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const tableMoneyFmt = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const missingDash = "—";

let performersPromise = null;
let cachedPerformers = null;

const SVG_NS = "http://www.w3.org/2000/svg";
const ICON_EDIT_PATHS = ["M11.6 2.6a1.7 1.7 0 0 1 2.4 2.4L6.4 12.6l-3.1.7.7-3.1 7.6-7.6Z", "M10.2 4 12.6 6.4"];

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
  documentType = "workOrder",
  hideArticles = false,
  canEditPermanent = false,
  canEditDrafts = false,
  hasOneCUser = false,
  initialDrafts = [],
  onStateChanged,
  onSaveBarChanged,
  onSaved,
}) {
  const isAdmin = canEditPermanent === true;
  const isMechanic = !isAdmin && canEditDrafts === true;
  const canEdit = isAdmin || isMechanic;
  const controller = new AbortController();

  let serverDrafts = Array.isArray(initialDrafts) ? initialDrafts.map((d) => ({ ...d })) : [];
  let performers = cachedPerformers ?? [];
  let saving = false;
  let saveError = "";
  let saveSuccess = "";
  let localSeq = 1;

  // Unified inline new rows (inserted at top of table by clicking «+ Добавить…»):
  // { localId, itemType: 'goods'|'work', productId, existsInBase, confirmedMissing, editingSearch,
  //   query, name, article, stock, quantity, price, performerId, comment, focusPending }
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

  // Active AbortControllers & debounce timers for inline row catalog searches
  const rowSearchControls = new Map(); // localId -> { timer, abort }
  const rowUiListeners = new Map(); // localId -> AbortController

  if (canEdit && documentType === "workOrder") {
    void loadPerformersOnce(controller.signal).then((items) => {
      if (controller.signal.aborted) return;
      performers = items;
      if (items.length) onStateChanged?.();
    });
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

  const cleanupAllRowSearches = () => {
    for (const localId of [...rowSearchControls.keys()]) cleanupRowSearch(localId);
    for (const localId of [...rowUiListeners.keys()]) cleanupRowUi(localId);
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
      return stagedNewRows.filter((row) => Boolean(row.productId));
    }
    return [];
  };

  const getIncompleteAdminRows = () => {
    if (!isAdmin) return [];
    return stagedNewRows.filter((row) => !row.productId && Boolean(row.query.trim()));
  };

  const isDirty = () => {
    if (!canEdit) return false;
    if (getValidNewRows().length > 0) return true;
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

  const pendingSummary = () => {
    if (!isDirty()) return "";
    const parts = [];
    const validNew = getValidNewRows();
    if (isMechanic) {
      if (validNew.length) parts.push(`добавить: ${validNew.length}`);
      if (stagedDraftUpdates.size) parts.push(`изменить: ${stagedDraftUpdates.size}`);
      if (stagedDraftRemovals.size) parts.push(`удалить: ${stagedDraftRemovals.size}`);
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
    if (validNew.length) parts.push(`новые позиции: ${validNew.length}`);
    if (approveCount) parts.push(`подтвердить черновики: ${approveCount}`);
    if (rejectCount) parts.push(`отклонить: ${rejectCount}`);
    if (linkCount) parts.push(`привязать к базе: ${linkCount}`);
    return `Изменения — ${parts.join(", ")}`;
  };

  const willPostToOneC = () => {
    if (!isAdmin) return false;
    if (getValidNewRows().length > 0) return true;
    for (const draft of serverDrafts) {
      if (adminDraftDecisions.get(draft.id)?.mode === "approve") return true;
    }
    return false;
  };

  const matchPanel = (entry, panelItemType) => documentType === "order" || entry.itemType === panelItemType;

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
    }
    return { total, missing };
  };

  const hasEditableRows = (panelItemType) => {
    if (stagedNewRows.some((row) => matchPanel(row, panelItemType))) return true;
    if (serverDrafts.some((draft) => matchPanel(draft, panelItemType))) return true;
    return false;
  };

  const clearFeedback = () => {
    saveError = "";
    saveSuccess = "";
  };

  const notify = () => {
    onStateChanged?.();
  };

  const notifySaveBar = () => {
    if (typeof onSaveBarChanged === "function") onSaveBarChanged();
    else onStateChanged?.();
  };

  const resetChanges = () => {
    cleanupAllRowSearches();
    stagedNewRows = [];
    stagedDraftUpdates.clear();
    stagedDraftRemovals.clear();
    editingDraftId = null;
    adminDraftDecisions.clear();
    selectedDraftIds.clear();
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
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
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
  };

  const addNewRow = (panelItemType) => {
    if (!canEdit) return;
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
    row.existsInBase = true;
    row.confirmedMissing = false;
    row.editingSearch = false;
    row.name = item.name;
    row.query = item.name;
    row.article = item.article || "";
    row.stock = typeof item.stock === "number" ? item.stock : null;
    row.price = Number(item.price) || 0;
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
      dec.price = product.price;
    }
    if (autoApprove) {
      dec.mode = "approve";
      selectedDraftIds.add(draft.id);
    }
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
    notify();
  };

  const buildPerformerSelect = (selectedId, onChange) => {
    const select = el("select", undefined, "order-edit-select");
    select.setAttribute("aria-label", "Исполнитель работы");
    const defOpt = document.createElement("option");
    defOpt.value = "";
    defOpt.textContent = "Ответственный";
    select.append(defOpt);
    for (const perf of performers) {
      const opt = document.createElement("option");
      opt.value = perf.id;
      opt.textContent = perf.name;
      if (perf.id === selectedId) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener("change", () => onChange(select.value));
    return select;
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
  const buildRowCatalogSearch = (row, tr, { onPickCatalog, onPickMissing, onQueryInput, showTypeSwitch = true } = {}) => {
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

    const searchWrap = el("div", undefined, "order-inline-search-wrap");
    const input = el("input", undefined, "order-inline-search-input");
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

    const dropdown = el("div", undefined, "order-composer__dropdown order-inline-search-dropdown");
    dropdown.setAttribute("role", "listbox");
    dropdown.hidden = true;

    let results = [];
    let loading = false;
    let errorMsg = "";
    let open = false;
    let activeIndex = -1;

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
      const shouldShow = open && (loading || errorMsg || results.length > 0 || q.length >= 2);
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

      if (q.length >= 2 && !loading) {
        const footerWrap = el("div", undefined, "order-composer__footer-actions");
        if (isMechanic) {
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
          const createBtn = el("button", undefined, "order-composer__custom-btn");
          createBtn.type = "button";
          if (row.itemType === "goods") {
            createBtn.append(
              el("span", `+ Создать товар «${q}» в 1С`, "order-composer__custom-title"),
              el("span", "Откроет карточку создания номенклатуры и подставит в эту строку", "order-composer__custom-hint"),
            );
            createBtn.addEventListener("mousedown", (e) => e.preventDefault());
            createBtn.addEventListener("click", () => {
              open = false;
              renderDropdown();
              openCreateNomenclatureDialog({
                initialName: row.query.trim(),
                trigger: input,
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
          } else {
            createBtn.append(
              el("span", `+ Создать работу «${q}» в 1С`, "order-composer__custom-title"),
              el("span", "Создать услугу/работу в 1С и подставить в эту строку", "order-composer__custom-hint"),
            );
            createBtn.addEventListener("mousedown", (e) => e.preventDefault());
            createBtn.addEventListener("click", () => {
              open = false;
              openWorkCreateTarget = { kind: "newRow", localId: row.localId, initialName: row.query.trim() };
              notify();
            });
          }
          footerWrap.append(createBtn);
        }
        frag.append(footerWrap);
      }

      dropdown.replaceChildren(frag);
    };

    const triggerSearch = async (queryText) => {
      cleanupRowSearch(row.localId);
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
      if (q.length < 2) {
        loading = false;
        results = [];
        errorMsg = "";
        open = false;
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
      if (row.query.trim().length >= 2) {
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
    if (isAdmin && row.itemType === "work") {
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
    } else if (isAdmin && row.itemType === "goods") {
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
    } else if (isMechanic) {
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
    const cell = el(index === 0 ? "th" : "td", undefined, col.className);
    cell.setAttribute("role", index === 0 ? "rowheader" : "cell");
    if (index === 0) {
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

  // --- Build unified table <tr> elements (New inline rows at top + Saved draft rows) ---
  const buildInlineTableRows = (panelItemType, columnSpecs, filterQuery = "") => {
    const frag = document.createDocumentFragment();
    const needle = String(filterQuery ?? "").trim().toLocaleLowerCase("ru-RU");
    const colCount = columnSpecs.length;

    // 1. New inline editable rows (always visible at top even when filterQuery is active)
    const panelNewRows = stagedNewRows.filter((row) => matchPanel(row, panelItemType));
    for (const row of panelNewRows) {
      const tr = el("tr", undefined, "order-inline-row is-new");
      tr.setAttribute("role", "row");
      tr.dataset.inlineNewId = row.localId;
      tr.dataset.existsInBase = String(row.existsInBase);

      if (row.editingSearch) {
        tr.classList.add("is-editing");
        if (isMechanic && !row.productId && row.name.trim().length >= 2) {
          tr.classList.add("is-missing");
        }
      } else if (isAdmin && row.productId) {
        tr.classList.add("is-approving");
      } else if (isMechanic) {
        tr.classList.add("order-table-row--draft");
        if (!row.existsInBase) tr.classList.add("is-missing");
      }

      const isWorkRow = row.itemType === "work";
      const canEditPrice = isAdmin || isMechanic;
      const canEditTotal = isWorkRow && (isAdmin || isMechanic);
      let priceInputRef = null;
      let totalInputRef = null;
      const sumSpan = el("span", tableMoneyFmt.format(Math.round(row.quantity * row.price * 100) / 100));
      const calcTotal = () => Math.round(row.quantity * row.price * 100) / 100;
      const syncSumDisplay = () => {
        const total = calcTotal();
        if (totalInputRef) totalInputRef.value = String(total);
        else sumSpan.textContent = tableMoneyFmt.format(total);
      };

      for (const [index, col] of columnSpecs.entries()) {
        if (col.key === "name") {
          let nameContent;
          if (row.editingSearch) {
            nameContent = buildRowCatalogSearch(row, tr);
          } else {
            const box = el("div", undefined, "order-inline-row__info");
            const titleLine = el("div", undefined, "order-draft-row__title-line");
            titleLine.append(el("span", row.name, "order-draft-row__name"));
            if (isAdmin) {
              titleLine.append(el("span", "К проведению", "order-draft-badge order-draft-badge--approve"));
            } else if (!row.existsInBase) {
              titleLine.append(el("span", "Нет в базе 1С · не сохранён", "order-draft-badge order-draft-badge--missing"));
            } else {
              titleLine.append(el("span", "Новый черновик", "order-draft-badge order-draft-badge--pending"));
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

            nameContent = box;
          }
          tr.append(buildCell(col, index, nameContent));
        } else if (col.key === "article") {
          tr.append(buildCell(col, index, (!hideArticles && row.article) ? row.article : missingDash, { hideEmptyOnMobile: true }));
        } else if (col.key === "stock") {
          const stockText = typeof row.stock === "number" ? numberFmt.format(row.stock) : missingDash;
          tr.append(buildCell(col, index, stockText, { hideEmptyOnMobile: true }));
        } else if (col.key === "performer") {
          const perfContent = canEdit && performers.length > 0
            ? buildPerformerSelect(row.performerId, (val) => {
                row.performerId = val;
                notifySaveBar();
              })
            : missingDash;
          tr.append(buildCell(col, index, perfContent, { hideEmptyOnMobile: !canEdit }));
        } else if (col.key === "price") {
          if (canEditPrice) {
            const priceInput = el("input", undefined, "order-edit-input order-edit-input--price");
            priceInput.type = "number";
            priceInput.min = "0";
            priceInput.step = "0.01";
            priceInput.dataset.orderRowPrice = "true";
            priceInput.setAttribute("aria-label", "Цена");
            priceInput.value = String(row.price);
            priceInputRef = priceInput;
            priceInput.addEventListener("input", () => {
              row.price = parseNonNegativeMoney(priceInput.value, row.price);
              syncSumDisplay();
              notifySaveBar();
            });
            priceInput.addEventListener("change", () => {
              row.price = parseNonNegativeMoney(priceInput.value, row.price);
              priceInput.value = String(row.price);
              syncSumDisplay();
              notifySaveBar();
            });
            tr.append(buildCell(col, index, priceInput));
          } else {
            tr.append(buildCell(col, index, row.price > 0 ? tableMoneyFmt.format(row.price) : missingDash));
          }
        } else if (col.key === "quantity" || col.key === "multiplier") {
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
        } else if (col.key === "total") {
          if (canEditTotal) {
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
              row.price = Math.round((nextTotal / mult) * 100) / 100;
              if (priceInputRef) priceInputRef.value = String(row.price);
              notifySaveBar();
            };
            totalInput.addEventListener("input", () => applyTotal(false));
            totalInput.addEventListener("change", () => applyTotal(true));
            tr.append(buildCell(col, index, totalInput));
          } else {
            tr.append(buildCell(col, index, sumSpan));
          }
        } else if (col.key === "seller") {
          const endActions = el("div", undefined, "order-inline-row__end-actions");
          if (!row.editingSearch) {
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
          const removeBtn = el("button", "×", "order-inline-icon-btn order-inline-icon-btn--remove order-inline-icon-btn--compact");
          removeBtn.type = "button";
          removeBtn.dataset.orderRowRemove = "true";
          removeBtn.title = "Убрать строку";
          removeBtn.setAttribute("aria-label", "Убрать строку");
          removeBtn.addEventListener("mousedown", (e) => e.preventDefault());
          removeBtn.addEventListener("click", () => removeNewRow(row.localId));
          endActions.append(removeBtn);

          const actionsCell = buildCell(
            { ...col, label: "", className: "order-inline-row__actions-cell" },
            index,
            endActions,
          );
          tr.append(actionsCell);
        } else {
          tr.append(buildCell(col, index, missingDash, { hideEmptyOnMobile: true }));
        }
      }
      frag.append(tr);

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
        };
        const next = { ...prev, ...patchFields };
        const sameQty = Math.abs(next.quantity - draft.quantity) < 0.0001;
        const samePrice = Math.abs(next.price - draft.price) < 0.005;
        const samePerformer = next.performerId === undefined || next.performerId === (draft.performerId || "");
        const sameIdentity = next.productId === undefined && next.name === undefined;
        if (sameQty && samePrice && samePerformer && sameIdentity && (next.comment || "") === (draft.comment || "")) {
          stagedDraftUpdates.delete(draft.id);
        } else {
          stagedDraftUpdates.set(draft.id, next);
        }
      };

      const canEditDraftPrice = isAdmin || isMechanic;
      const canEditDraftTotal = isWorkDraft && (isAdmin || isMechanic);
      let draftPriceInputRef = null;
      let draftTotalInputRef = null;
      const calcDraftTotal = () => Math.round(getDraftQty() * getDraftPrice() * 100) / 100;
      const sumSpan = el("span", tableMoneyFmt.format(calcDraftTotal()));
      const refreshDraftSum = () => {
        const total = calcDraftTotal();
        if (draftTotalInputRef) draftTotalInputRef.value = String(total);
        else sumSpan.textContent = tableMoneyFmt.format(total);
      };

      const displayName = dec?.linkedProduct?.name || (isMechanic && mechPatchInit?.name) || draft.name;
      const displayArticle = dec?.linkedProduct?.article
        ?? (isMechanic && mechPatchInit?.article !== undefined ? mechPatchInit.article : draft.article);

      for (const [index, col] of columnSpecs.entries()) {
        if (col.key === "name") {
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

          if (!existsInBase) {
            titleLine.append(el("span", "Нет в базе 1С", "order-draft-badge order-draft-badge--missing"));
          } else if (isApprove) {
            titleLine.append(el("span", "К проведению", "order-draft-badge order-draft-badge--approve"));
          } else if (isReject) {
            titleLine.append(el("span", "Будет отклонён", "order-draft-badge order-draft-badge--reject"));
          } else if (isMarkedRemove) {
            titleLine.append(el("span", "Будет удалён", "order-draft-badge order-draft-badge--reject"));
          } else if (dec?.linkedProduct) {
            titleLine.append(el("span", "Привязано к 1С", "order-draft-badge order-draft-badge--linked"));
          } else {
            titleLine.append(el("span", "Черновик", "order-draft-badge order-draft-badge--pending"));
          }

          if (documentType === "order") {
            titleLine.append(el("span", draft.itemType === "work" ? "Услуга" : "Товар", "order-draft-badge order-draft-badge--type"));
          }
          box.append(titleLine);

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
            if (!existsInBase) {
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
              const pickBtn = el("button", "Подобрать из базы", "order-edit-btn order-edit-btn--secondary order-edit-btn--sm");
              pickBtn.type = "button";
              pickBtn.addEventListener("click", () => {
                openWorkCreateTarget = null;
                openLinkPickerRowId = openLinkPickerRowId === draft.id ? null : draft.id;
                notify();
              });
              actions.append(createBtn, pickBtn);
            } else {
              const approveBtn = el(
                "button",
                isApprove ? "Убрать из проведения" : "Подтвердить",
                isApprove ? "order-edit-btn order-edit-btn--secondary order-edit-btn--sm" : "order-edit-btn order-edit-btn--confirm order-edit-btn--sm",
              );
              approveBtn.type = "button";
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
          if (canEdit && performers.length > 0) {
            const select = buildPerformerSelect(getDraftPerformerId(), (val) => {
              clearFeedback();
              if (isAdmin) dec.performerId = val;
              else setMechDraftPatch({ performerId: val });
              notifySaveBar();
            });
            select.disabled = isReject || isMarkedRemove;
            perfContent = select;
          }
          tr.append(buildCell(col, index, perfContent, { hideEmptyOnMobile: !canEdit && !draft.performerName }));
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
            const applyPrice = (normalize) => {
              clearFeedback();
              const nextPrice = parseNonNegativeMoney(priceInput.value, getDraftPrice());
              if (normalize) priceInput.value = String(nextPrice);
              if (isAdmin) dec.price = nextPrice;
              else setMechDraftPatch({ price: nextPrice });
              refreshDraftSum();
              notifySaveBar();
            };
            priceInput.addEventListener("input", () => applyPrice(false));
            priceInput.addEventListener("change", () => applyPrice(true));
            tr.append(buildCell(col, index, priceInput));
          } else {
            tr.append(buildCell(col, index, draft.price > 0 ? tableMoneyFmt.format(draft.price) : missingDash));
          }
        } else if (col.key === "quantity" || col.key === "multiplier") {
          if (isMechanic) {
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
            tr.append(buildCell(col, index, numberFmt.format(draft.quantity)));
          }
        } else if (col.key === "total") {
          if (canEditDraftTotal) {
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
              if (isAdmin) dec.price = nextPrice;
              else setMechDraftPatch({ price: nextPrice });
              if (draftPriceInputRef) draftPriceInputRef.value = String(nextPrice);
              notifySaveBar();
            };
            totalInput.addEventListener("input", () => applyTotal(false));
            totalInput.addEventListener("change", () => applyTotal(true));
            tr.append(buildCell(col, index, totalInput));
          } else {
            tr.append(buildCell(col, index, sumSpan));
          }
        } else if (col.key === "seller") {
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
            tr.append(buildCell(
              { ...col, label: "", className: "order-inline-row__actions-cell" },
              index,
              endActions,
            ));
          } else {
            const added = formatAddedAt(draft.addedAt);
            const sellerFrag = document.createDocumentFragment();
            if (draft.authorName) {
              sellerFrag.append(draft.authorName);
              if (added) sellerFrag.append(el("span", " / ", "repair-order-added-sep"));
            }
            if (added) sellerFrag.append(el("span", added, "repair-order-added-at"));
            tr.append(buildCell(col, index, (draft.authorName || added) ? sellerFrag : missingDash));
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

    return frag;
  };

  // --- Atomic Save («Сохранить») ---
  const save = async () => {
    if (!canEdit || !isDirty() || saving) return;
    if (isAdmin && !hasOneCUser) {
      saveError = "Для администратора укажите пользователя 1С в настройках, чтобы сохранять и проводить заказы.";
      notifySaveBar();
      return;
    }
    const incompleteAdmin = getIncompleteAdminRows();
    if (incompleteAdmin.length > 0) {
      saveError = `Выберите позицию из 1С или создайте её для строки «${incompleteAdmin[0].query.trim()}» (или уберите строку).`;
      notifySaveBar();
      return;
    }

    saving = true;
    clearFeedback();
    notifySaveBar();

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
          ...(d.performerId ? { performerId: d.performerId } : {}),
          ...(d.comment?.trim() ? { comment: d.comment.trim() } : {}),
        }));
        const update = [...stagedDraftUpdates.entries()]
          .filter(([id]) => !stagedDraftRemovals.has(id))
          .map(([id, patch]) => ({
            id,
            ...(patch.productId !== undefined ? { productId: patch.productId } : {}),
            ...(patch.name !== undefined ? { name: patch.name } : {}),
            ...(patch.article !== undefined ? { article: patch.article } : {}),
            quantity: patch.quantity,
            ...(patch.price !== undefined ? { price: patch.price } : {}),
            ...(patch.performerId !== undefined ? { performerId: patch.performerId } : {}),
            ...(patch.comment ? { comment: patch.comment } : {}),
          }));
        const remove = [...stagedDraftRemovals];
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
          productId: item.productId,
          quantity: item.quantity,
          price: item.price,
          ...(item.performerId ? { performerId: item.performerId } : {}),
        }));
        const approveDrafts = [];
        const rejectDraftIds = [];
        const linkDrafts = [];
        for (const draft of serverDrafts) {
          const dec = adminDraftDecisions.get(draft.id);
          if (!dec) continue;
          if (dec.mode === "approve") {
            const productId = effectiveDraftProductId(draft);
            if (!productId) {
              throw new Error(`Позиция «${draft.name}» отсутствует в базе 1С. Создайте или подберите её перед подтверждением.`);
            }
            approveDrafts.push({
              draftId: draft.id,
              productId,
              quantity: dec.quantity,
              price: dec.price,
              ...(dec.performerId ? { performerId: dec.performerId } : {}),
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
          body: JSON.stringify({ addItems, approveDrafts, rejectDraftIds, linkDrafts }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error(payload?.message || "Не удалось сохранить и провести заказ в 1С.");
        }
        syncFromServer(payload.drafts);
        saveSuccess = payload.posted
          ? "Изменения сохранены, заказ проведён в 1С."
          : "Изменения по черновикам сохранены.";
        onSaved?.({
          kind: "apply",
          posted: payload.posted,
          details: payload.details,
          drafts: payload.drafts,
          draftsCount: payload.draftsCount,
          missingDraftsCount: payload.missingDraftsCount,
          card: payload.card,
        });
      }
    } catch (error) {
      if (error?.name === "AbortError") return;
      saveError = error?.name === "TimeoutError"
        ? "1С не ответила вовремя при сохранении."
        : (error instanceof Error ? error.message : "Не удалось сохранить изменения.");
    } finally {
      if (!controller.signal.aborted) {
        saving = false;
        notifySaveBar();
      }
    }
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

    const row = el("div", undefined, "order-save-bar__row");
    const info = el("div", undefined, "order-save-bar__info");
    info.append(el("strong", pendingSummary(), "order-save-bar__summary"));
    if (isAdmin && willPostToOneC()) {
      info.append(el("span", "Документ будет сохранён и проведён в 1С", "order-save-bar__note"));
    } else if (isMechanic) {
      info.append(el("span", "Позиции сохранятся как черновики для подтверждения администратором", "order-save-bar__note"));
    }

    const actions = el("div", undefined, "order-save-bar__actions");
    const cancelBtn = el("button", "Отменить", "order-edit-btn order-edit-btn--ghost");
    cancelBtn.type = "button";
    cancelBtn.disabled = saving;
    cancelBtn.addEventListener("click", resetChanges);

    const saveBtn = el("button", saving ? "Сохраняем…" : "Сохранить", "order-save-bar__submit");
    saveBtn.type = "button";
    saveBtn.dataset.orderSaveBtn = "true";
    saveBtn.disabled = saving || (isAdmin && !hasOneCUser);
    saveBtn.addEventListener("click", () => void save());

    actions.append(cancelBtn, saveBtn);
    row.append(info, actions);
    container.append(row);
  };

  const destroy = () => {
    controller.abort();
    cleanupAllRowSearches();
  };

  return {
    canEdit,
    isAdmin,
    isMechanic,
    isDirty,
    tabDraftCounts,
    hasEditableRows,
    addNewRow,
    buildDraftsBulkBar,
    buildInlineTableRows,
    renderSaveBar,
    destroy,
  };
}
