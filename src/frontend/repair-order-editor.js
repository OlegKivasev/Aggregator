import { openCreateNomenclatureDialog } from "./nomenclature-create-dialog.js?v=oil-3";

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const tableMoneyFmt = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let performersPromise = null;
let cachedPerformers = null;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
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
 * Interactive editor controller attached to an open order dialog.
 * Supports two roles:
 * - Admin (`canEditPermanent`): direct permanent additions + draft review (select, link/create missing, confirm/reject) -> atomic Save & Post.
 * - Senior Mechanic (`canEditDrafts && !canEditPermanent`): catalog dropdown & custom missing drafts + edit/remove drafts -> atomic Save Drafts.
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

  // Staged changes — Mechanic mode
  let stagedNewDrafts = []; // { localId, itemType, productId, existsInBase, name, article, quantity, price, performerId, comment }
  const stagedDraftUpdates = new Map(); // rowId -> { quantity, comment }
  const stagedDraftRemovals = new Set(); // rowId

  // Staged changes — Admin mode
  let stagedAdminAdditions = []; // { localId, itemType, productId, name, article, stock, quantity, price, performerId }
  const adminDraftDecisions = new Map(); // rowId -> { mode: 'approve'|'reject'|null, linkedProduct: {id,name,article,price}|null, quantity, price, performerId }
  const selectedDraftIds = new Set(); // checkboxes for bulk actions
  let openLinkPickerRowId = null;
  let openWorkCreateTarget = null; // null | { kind: 'composer', itemType } | { kind: 'draft', rowId }

  // Catalog search state per itemType panel ('goods' | 'work' | 'order')
  const composerState = new Map();

  if (canEdit && documentType === "workOrder") {
    void loadPerformersOnce(controller.signal).then((items) => {
      if (controller.signal.aborted) return;
      performers = items;
      if (items.length) onStateChanged?.();
    });
  }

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

  const isDirty = () => {
    if (!canEdit) return false;
    if (isMechanic) {
      return stagedNewDrafts.length > 0 || stagedDraftUpdates.size > 0 || stagedDraftRemovals.size > 0;
    }
    if (stagedAdminAdditions.length > 0) return true;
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
    if (isMechanic) {
      if (stagedNewDrafts.length) parts.push(`добавить: ${stagedNewDrafts.length}`);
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
    if (stagedAdminAdditions.length) parts.push(`новые позиции: ${stagedAdminAdditions.length}`);
    if (approveCount) parts.push(`подтвердить черновики: ${approveCount}`);
    if (rejectCount) parts.push(`отклонить: ${rejectCount}`);
    if (linkCount) parts.push(`привязать к базе: ${linkCount}`);
    return `Изменения — ${parts.join(", ")}`;
  };

  const willPostToOneC = () => {
    if (!isAdmin) return false;
    if (stagedAdminAdditions.length > 0) return true;
    for (const draft of serverDrafts) {
      if (adminDraftDecisions.get(draft.id)?.mode === "approve") return true;
    }
    return false;
  };

  const tabDraftCounts = (itemType) => {
    const matchType = (entry) => documentType === "order" || entry.itemType === itemType;
    let total = 0;
    let missing = 0;
    for (const draft of serverDrafts) {
      if (!matchType(draft)) continue;
      if (isMechanic && stagedDraftRemovals.has(draft.id)) continue;
      total += 1;
      if (!effectiveDraftExistsInBase(draft)) missing += 1;
    }
    if (isMechanic) {
      for (const draft of stagedNewDrafts) {
        if (!matchType(draft)) continue;
        total += 1;
        if (!draft.existsInBase) missing += 1;
      }
    }
    return { total, missing };
  };

  const clearFeedback = () => {
    saveError = "";
    saveSuccess = "";
  };

  const notify = () => {
    onStateChanged?.();
  };

  const resetChanges = () => {
    stagedNewDrafts = [];
    stagedDraftUpdates.clear();
    stagedDraftRemovals.clear();
    stagedAdminAdditions = [];
    adminDraftDecisions.clear();
    selectedDraftIds.clear();
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
    clearFeedback();
    notify();
  };

  const syncFromServer = (nextDrafts) => {
    serverDrafts = Array.isArray(nextDrafts) ? nextDrafts.map((d) => ({ ...d })) : [];
    stagedNewDrafts = [];
    stagedDraftUpdates.clear();
    stagedDraftRemovals.clear();
    stagedAdminAdditions = [];
    adminDraftDecisions.clear();
    selectedDraftIds.clear();
    openLinkPickerRowId = null;
    openWorkCreateTarget = null;
  };

  const stageCatalogItem = (item, itemType) => {
    clearFeedback();
    if (isMechanic) {
      stagedNewDrafts.push({
        localId: `new-${localSeq++}`,
        itemType,
        productId: item.id,
        existsInBase: true,
        name: item.name,
        article: item.article || "",
        quantity: 1,
        price: Number(item.price) || 0,
        performerId: null,
        comment: "",
      });
    } else if (isAdmin) {
      stagedAdminAdditions.push({
        localId: `add-${localSeq++}`,
        itemType,
        productId: item.id,
        name: item.name,
        article: item.article || "",
        stock: typeof item.stock === "number" ? item.stock : null,
        quantity: 1,
        price: Number(item.price) || 0,
        performerId: "",
      });
    }
    notify();
  };

  const stageMissingDraft = (rawQuery, itemType) => {
    const clean = String(rawQuery ?? "").trim();
    if (!clean) return;
    clearFeedback();
    stagedNewDrafts.push({
      localId: `missing-${localSeq++}`,
      itemType,
      productId: null,
      existsInBase: false,
      name: clean,
      article: "",
      quantity: 1,
      price: 0,
      performerId: null,
      comment: "",
    });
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
    defOpt.textContent = "Ответственный по заказу";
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

  // --- Inline Catalog Search & Composer ---
  const buildComposer = (panelItemType) => {
    if (!canEdit) return null;
    const key = documentType === "order" ? "order" : panelItemType;
    let state = composerState.get(key);
    if (!state) {
      state = {
        query: "",
        activeType: documentType === "order" ? "goods" : panelItemType,
        results: [],
        loading: false,
        error: "",
        open: false,
        activeIndex: -1,
        debounceTimer: null,
        abort: null,
      };
      composerState.set(key, state);
    }

    const wrap = el("div", undefined, "order-composer");
    const bar = el("div", undefined, "order-composer__bar");

    if (documentType === "order") {
      const typeSwitch = el("div", undefined, "order-composer__type-switch");
      typeSwitch.setAttribute("role", "group");
      typeSwitch.setAttribute("aria-label", "Тип добавляемой позиции");
      for (const [val, lbl] of [["goods", "Товары"], ["work", "Услуги"]]) {
        const b = el("button", lbl, "order-composer__type-btn");
        b.type = "button";
        b.setAttribute("aria-pressed", String(state.activeType === val));
        b.addEventListener("click", () => {
          if (state.activeType === val) return;
          state.activeType = val;
          state.results = [];
          state.error = "";
          state.activeIndex = -1;
          notify();
          if (state.query.trim().length >= 2) triggerSearch(state.query.trim());
        });
        typeSwitch.append(b);
      }
      bar.append(typeSwitch);
    }

    const searchWrap = el("div", undefined, "order-composer__search-wrap");
    const input = el("input", undefined, "order-composer__input");
    input.type = "search";
    input.autocomplete = "off";
    input.value = state.query;
    input.dataset.orderComposerInput = state.activeType;
    const placeholderNoun = state.activeType === "work" ? "работу или услугу" : "товар по названию или артикулу";
    input.placeholder = isMechanic
      ? `Добавить ${placeholderNoun} в черновик…`
      : `Добавить ${placeholderNoun} из 1С…`;
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", String(state.open));

    const dropdown = el("div", undefined, "order-composer__dropdown");
    dropdown.setAttribute("role", "listbox");
    dropdown.hidden = !state.open;

    const renderDropdown = () => {
      const q = state.query.trim();
      const shouldShow = state.open && (state.loading || state.error || state.results.length > 0 || q.length >= 2);
      dropdown.hidden = !shouldShow;
      input.setAttribute("aria-expanded", String(shouldShow));
      if (!shouldShow) {
        dropdown.replaceChildren();
        return;
      }
      const frag = document.createDocumentFragment();
      if (state.loading) {
        frag.append(el("div", "Поиск в 1С…", "order-composer__status"));
      } else if (state.error) {
        const err = el("div", state.error, "order-composer__status order-composer__status--error");
        frag.append(err);
      } else if (state.results.length === 0 && q.length >= 2) {
        frag.append(el("div", "В каталоге 1С ничего не найдено.", "order-composer__status"));
      } else {
        state.results.forEach((item, idx) => {
          const opt = el("button", undefined, "order-composer__option");
          opt.type = "button";
          opt.setAttribute("role", "option");
          opt.setAttribute("aria-selected", String(idx === state.activeIndex));
          if (idx === state.activeIndex) opt.classList.add("is-active");

          const main = el("span", undefined, "order-composer__option-main");
          main.append(el("span", item.name, "order-composer__option-name"));
          const subParts = [];
          if (!hideArticles && item.article) subParts.push(`Арт. ${item.article}`);
          if (item.brand) subParts.push(item.brand);
          if (subParts.length) {
            main.append(el("span", subParts.join(" · "), "order-composer__option-meta"));
          }

          const right = el("span", undefined, "order-composer__option-right");
          if (state.activeType === "goods" && typeof item.stock === "number") {
            const stockBadge = el(
              "span",
              item.stock > 0 ? `В наличии: ${numberFmt.format(item.stock)}` : "Нет на складе",
              item.stock > 0 ? "order-composer__stock order-composer__stock--in" : "order-composer__stock order-composer__stock--out",
            );
            right.append(stockBadge);
          }
          right.append(el("span", moneyFmt.format(item.price || 0), "order-composer__price"));

          opt.append(main, right);
          opt.addEventListener("mousedown", (e) => e.preventDefault());
          opt.addEventListener("click", () => {
            state.open = false;
            state.query = "";
            state.results = [];
            state.activeIndex = -1;
            stageCatalogItem(item, state.activeType);
          });
          frag.append(opt);
        });
      }

      if (q.length >= 2 && !state.loading) {
        const footerActionWrap = el("div", undefined, "order-composer__footer-actions");
        if (isMechanic) {
          const customBtn = el("button", undefined, "order-composer__custom-btn order-composer__custom-btn--missing");
          customBtn.type = "button";
          customBtn.dataset.orderAddMissing = state.activeType;
          customBtn.append(
            el("span", `+ Добавить «${q}» как черновик`, "order-composer__custom-title"),
            el("span", "Нет в базе 1С — выделится светло-красным для администратора", "order-composer__custom-hint"),
          );
          customBtn.addEventListener("mousedown", (e) => e.preventDefault());
          customBtn.addEventListener("click", () => {
            const text = state.query.trim();
            state.open = false;
            state.query = "";
            state.results = [];
            state.activeIndex = -1;
            stageMissingDraft(text, state.activeType);
          });
          footerActionWrap.append(customBtn);
        } else if (isAdmin) {
          const createBtn = el("button", undefined, "order-composer__custom-btn");
          createBtn.type = "button";
          if (state.activeType === "goods") {
            createBtn.append(
              el("span", `+ Создать товар «${q}» в 1С`, "order-composer__custom-title"),
              el("span", "Откроет карточку создания номенклатуры и сразу добавит в заказ", "order-composer__custom-hint"),
            );
            createBtn.addEventListener("mousedown", (e) => e.preventDefault());
            createBtn.addEventListener("click", () => {
              const text = state.query.trim();
              state.open = false;
              renderDropdown();
              openCreateNomenclatureDialog({
                initialName: text,
                trigger: input,
                onCreated(product) {
                  state.query = "";
                  state.results = [];
                  stageCatalogItem({
                    id: product.id,
                    name: product.name,
                    article: product.article || "",
                    price: 0,
                    stock: 0,
                  }, "goods");
                },
                onOpenExisting(existing) {
                  state.query = "";
                  state.results = [];
                  stageCatalogItem({
                    id: existing.id,
                    name: existing.name,
                    article: existing.article || "",
                    price: 0,
                    stock: 0,
                  }, "goods");
                },
              });
            });
          } else {
            createBtn.append(
              el("span", `+ Создать работу «${q}» в 1С`, "order-composer__custom-title"),
              el("span", "Быстрое создание услуги/работы в справочнике 1С", "order-composer__custom-hint"),
            );
            createBtn.addEventListener("mousedown", (e) => e.preventDefault());
            createBtn.addEventListener("click", () => {
              state.open = false;
              openWorkCreateTarget = { kind: "composer", itemType: "work", initialName: state.query.trim() };
              notify();
            });
          }
          footerActionWrap.append(createBtn);
        }
        frag.append(footerActionWrap);
      }

      dropdown.replaceChildren(frag);
    };

    const triggerSearch = async (queryText) => {
      state.abort?.abort();
      const abort = new AbortController();
      state.abort = abort;
      state.loading = true;
      state.error = "";
      state.activeIndex = -1;
      state.open = true;
      renderDropdown();
      try {
        const params = new URLSearchParams({
          documentId,
          itemType: state.activeType,
          query: queryText,
        });
        const res = await fetch(`/api/repairs/catalog-search?${params.toString()}`, {
          cache: "no-store",
          signal: AbortSignal.any([abort.signal, controller.signal, AbortSignal.timeout(25_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (abort !== state.abort || controller.signal.aborted) return;
        if (!res.ok || !Array.isArray(payload?.items)) {
          throw new Error(payload?.message || "Не удалось выполнить поиск в 1С.");
        }
        state.results = payload.items;
      } catch (error) {
        if (error?.name === "AbortError" || abort !== state.abort) return;
        state.error = error instanceof Error ? error.message : "Ошибка поиска в 1С.";
        state.results = [];
      } finally {
        if (abort === state.abort) {
          state.loading = false;
          renderDropdown();
        }
      }
    };

    input.addEventListener("input", () => {
      state.query = input.value;
      clearTimeout(state.debounceTimer);
      const q = state.query.trim();
      if (q.length < 2) {
        state.abort?.abort();
        state.loading = false;
        state.results = [];
        state.error = "";
        state.open = false;
        renderDropdown();
        return;
      }
      state.open = true;
      state.loading = true;
      renderDropdown();
      state.debounceTimer = setTimeout(() => {
        void triggerSearch(q);
      }, 220);
    });

    input.addEventListener("focus", () => {
      if (state.query.trim().length >= 2) {
        state.open = true;
        renderDropdown();
      }
    });

    input.addEventListener("blur", () => {
      setTimeout(() => {
        state.open = false;
        renderDropdown();
      }, 160);
    });

    input.addEventListener("keydown", (event) => {
      if (!state.open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        state.open = false;
        renderDropdown();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        if (state.results.length) {
          state.activeIndex = (state.activeIndex + 1) % state.results.length;
          renderDropdown();
        }
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        if (state.results.length) {
          state.activeIndex = (state.activeIndex - 1 + state.results.length) % state.results.length;
          renderDropdown();
        }
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (state.activeIndex >= 0 && state.results[state.activeIndex]) {
          const picked = state.results[state.activeIndex];
          state.open = false;
          state.query = "";
          state.results = [];
          state.activeIndex = -1;
          stageCatalogItem(picked, state.activeType);
        }
      }
    });

    searchWrap.append(input, dropdown);
    bar.append(searchWrap);

    if (isAdmin && state.activeType === "work") {
      const quickWorkBtn = el("button", "+ Новая работа", "order-edit-btn order-edit-btn--secondary");
      quickWorkBtn.type = "button";
      quickWorkBtn.addEventListener("click", () => {
        openWorkCreateTarget = { kind: "composer", itemType: "work", initialName: state.query.trim() };
        notify();
      });
      bar.append(quickWorkBtn);
    } else if (isAdmin && state.activeType === "goods") {
      const quickGoodBtn = el("button", "+ Новый товар", "order-edit-btn order-edit-btn--secondary");
      quickGoodBtn.type = "button";
      quickGoodBtn.addEventListener("click", () => {
        openCreateNomenclatureDialog({
          initialName: state.query.trim(),
          trigger: quickGoodBtn,
          onCreated(product) {
            state.query = "";
            state.results = [];
            stageCatalogItem({
              id: product.id,
              name: product.name,
              article: product.article || "",
              price: 0,
              stock: 0,
            }, "goods");
          },
          onOpenExisting(existing) {
            state.query = "";
            state.results = [];
            stageCatalogItem({
              id: existing.id,
              name: existing.name,
              article: existing.article || "",
              price: 0,
              stock: 0,
            }, "goods");
          },
        });
      });
      bar.append(quickGoodBtn);
    }

    wrap.append(bar);

    if (isAdmin && openWorkCreateTarget?.kind === "composer" && state.activeType === "work") {
      wrap.append(buildCreateWorkForm({
        initialName: openWorkCreateTarget.initialName || "",
        onCreated(work) {
          openWorkCreateTarget = null;
          state.query = "";
          state.results = [];
          stageCatalogItem({
            id: work.id,
            name: work.name,
            article: "",
            price: Number(work.price) || 0,
            stock: null,
          }, "work");
        },
        onCancel() {
          openWorkCreateTarget = null;
          notify();
        },
      }));
    }

    renderDropdown();
    return wrap;
  };

  // --- Inline Link Picker (for Admin linking a missing light-red draft to an existing 1C item) ---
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
        const frag = document.createDocumentFragment();
        for (const item of payload.items) {
          const btn = el("button", undefined, "order-composer__option");
          btn.type = "button";
          const main = el("span", undefined, "order-composer__option-main");
          main.append(el("span", item.name, "order-composer__option-name"));
          if (!hideArticles && item.article) main.append(el("span", `Арт. ${item.article}`, "order-composer__option-meta"));
          const right = el("span", moneyFmt.format(item.price || 0), "order-composer__price");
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

  // --- Drafts Section (Server Drafts + Mechanic Staged New Drafts) ---
  const buildDraftsSection = (panelItemType) => {
    const matchType = (entry) => documentType === "order" || entry.itemType === panelItemType;
    const panelServerDrafts = serverDrafts.filter(matchType);
    const panelNewDrafts = isMechanic ? stagedNewDrafts.filter(matchType) : [];
    const totalDrafts = panelServerDrafts.length + panelNewDrafts.length;
    if (totalDrafts === 0) return null;

    const section = el("section", undefined, "order-drafts-block");
    section.setAttribute("aria-label", "Черновики позиций");

    const head = el("div", undefined, "order-drafts-block__head");
    const headLeft = el("div", undefined, "order-drafts-block__title-wrap");
    headLeft.append(el("h3", `Черновики (${totalDrafts})`, "order-drafts-block__title"));
    const missingCount = panelServerDrafts.filter((d) => !effectiveDraftExistsInBase(d)).length
      + panelNewDrafts.filter((d) => !d.existsInBase).length;
    if (missingCount > 0) {
      headLeft.append(el("span", `Нет в базе 1С: ${missingCount}`, "order-draft-badge order-draft-badge--missing"));
    }
    head.append(headLeft);

    if (isAdmin && panelServerDrafts.length > 0) {
      const bulkBar = el("div", undefined, "order-drafts-block__bulk");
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
      selectAllLabel.append(selectAll, el("span", "Выбрать все готовые"));

      const selectedInPanel = panelServerDrafts.filter((d) => selectedDraftIds.has(d.id));
      const approveSelectedBtn = el("button", "Подтвердить выбранные", "order-edit-btn order-edit-btn--confirm");
      approveSelectedBtn.type = "button";
      approveSelectedBtn.disabled = !selectedInPanel.some((d) => effectiveDraftExistsInBase(d));
      approveSelectedBtn.addEventListener("click", () => {
        clearFeedback();
        for (const d of selectedInPanel) {
          if (!effectiveDraftExistsInBase(d)) continue;
          const dec = getDraftDecision(d);
          dec.mode = "approve";
        }
        notify();
      });

      const rejectSelectedBtn = el("button", "Отклонить выбранные", "order-edit-btn order-edit-btn--danger");
      rejectSelectedBtn.type = "button";
      rejectSelectedBtn.disabled = selectedInPanel.length === 0;
      rejectSelectedBtn.addEventListener("click", () => {
        clearFeedback();
        for (const d of selectedInPanel) {
          const dec = getDraftDecision(d);
          dec.mode = "reject";
        }
        notify();
      });

      bulkBar.append(selectAllLabel, approveSelectedBtn, rejectSelectedBtn);
      head.append(bulkBar);
    }

    section.append(head);

    const list = el("div", undefined, "order-drafts-list");

    // 1. Saved server drafts
    for (const draft of panelServerDrafts) {
      const dec = isAdmin ? getDraftDecision(draft) : null;
      const existsInBase = effectiveDraftExistsInBase(draft);
      const isMarkedRemove = isMechanic && stagedDraftRemovals.has(draft.id);
      const isApprove = isAdmin && dec.mode === "approve";
      const isReject = isAdmin && dec.mode === "reject";

      const row = el("div", undefined, "order-draft-row");
      row.dataset.draftRowId = draft.id;
      row.dataset.existsInBase = String(existsInBase);
      if (!existsInBase) row.classList.add("is-missing");
      if (isMarkedRemove || isReject) row.classList.add("is-removing");
      if (isApprove) row.classList.add("is-approving");

      const top = el("div", undefined, "order-draft-row__main");

      // Admin selection checkbox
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
        top.append(checkWrap);
      }

      // Name & badges
      const info = el("div", undefined, "order-draft-row__info");
      const titleLine = el("div", undefined, "order-draft-row__title-line");
      const displayName = dec?.linkedProduct?.name || draft.name;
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
      info.append(titleLine);

      const metaParts = [];
      const displayArticle = dec?.linkedProduct?.article || draft.article;
      if (!hideArticles && displayArticle) metaParts.push(`Арт. ${displayArticle}`);
      if (draft.authorName) metaParts.push(`Добавил: ${draft.authorName}`);
      const addedText = formatAddedAt(draft.addedAt);
      if (addedText) metaParts.push(addedText);
      if (draft.comment) metaParts.push(draft.comment);
      if (metaParts.length) {
        info.append(el("div", metaParts.join(" · "), "order-draft-row__meta"));
      }
      top.append(info);

      // Quantity / Price / Performer controls
      const controls = el("div", undefined, "order-draft-row__controls");
      if (isMechanic) {
        const currentQty = stagedDraftUpdates.get(draft.id)?.quantity ?? draft.quantity;
        const qtyLabel = el("label", undefined, "order-edit-field");
        qtyLabel.append(el("span", "Кол-во", "order-edit-field__label"));
        const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
        qtyInput.type = "number";
        qtyInput.min = "0.001";
        qtyInput.step = "any";
        qtyInput.value = String(currentQty);
        qtyInput.disabled = isMarkedRemove;
        qtyInput.addEventListener("change", () => {
          clearFeedback();
          const next = parsePositiveNumber(qtyInput.value, draft.quantity);
          qtyInput.value = String(next);
          if (Math.abs(next - draft.quantity) < 0.0001) {
            stagedDraftUpdates.delete(draft.id);
          } else {
            stagedDraftUpdates.set(draft.id, { quantity: next, comment: draft.comment || "" });
          }
          notify();
        });
        qtyLabel.append(qtyInput);
        controls.append(qtyLabel);

        const removeBtn = el("button", isMarkedRemove ? "Вернуть" : "Удалить", isMarkedRemove ? "order-edit-btn order-edit-btn--secondary" : "order-edit-btn order-edit-btn--danger");
        removeBtn.type = "button";
        removeBtn.addEventListener("click", () => {
          clearFeedback();
          if (stagedDraftRemovals.has(draft.id)) stagedDraftRemovals.delete(draft.id);
          else stagedDraftRemovals.add(draft.id);
          notify();
        });
        controls.append(removeBtn);
      } else if (isAdmin) {
        const qtyLabel = el("label", undefined, "order-edit-field");
        qtyLabel.append(el("span", "Кол-во", "order-edit-field__label"));
        const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
        qtyInput.type = "number";
        qtyInput.min = "0.001";
        qtyInput.step = "any";
        qtyInput.value = String(dec.quantity);
        qtyInput.disabled = isReject;
        qtyInput.addEventListener("change", () => {
          dec.quantity = parsePositiveNumber(qtyInput.value, dec.quantity);
          qtyInput.value = String(dec.quantity);
          notify();
        });
        qtyLabel.append(qtyInput);
        controls.append(qtyLabel);

        const priceLabel = el("label", undefined, "order-edit-field");
        priceLabel.append(el("span", "Цена, ₽", "order-edit-field__label"));
        const priceInput = el("input", undefined, "order-edit-input order-edit-input--price");
        priceInput.type = "number";
        priceInput.min = "0";
        priceInput.step = "0.01";
        priceInput.value = String(dec.price);
        priceInput.disabled = isReject;
        priceInput.addEventListener("change", () => {
          dec.price = parseNonNegativeMoney(priceInput.value, dec.price);
          priceInput.value = String(dec.price);
          notify();
        });
        priceLabel.append(priceInput);
        controls.append(priceLabel);

        if (documentType === "workOrder" && draft.itemType === "work" && performers.length > 0) {
          const perfLabel = el("label", undefined, "order-edit-field");
          perfLabel.append(el("span", "Исполнитель", "order-edit-field__label"));
          perfLabel.append(buildPerformerSelect(dec.performerId, (val) => {
            dec.performerId = val;
            notify();
          }));
          controls.append(perfLabel);
        }

        const actions = el("div", undefined, "order-draft-row__actions");
        if (!existsInBase) {
          const createBtn = el("button", draft.itemType === "work" ? "Создать работу" : "Создать товар", "order-edit-btn order-edit-btn--primary");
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
          const pickBtn = el("button", "Подобрать из базы", "order-edit-btn order-edit-btn--secondary");
          pickBtn.type = "button";
          pickBtn.addEventListener("click", () => {
            openWorkCreateTarget = null;
            openLinkPickerRowId = openLinkPickerRowId === draft.id ? null : draft.id;
            notify();
          });
          actions.append(createBtn, pickBtn);
        } else {
          const approveBtn = el("button", isApprove ? "Убрать из проведения" : "Подтвердить", isApprove ? "order-edit-btn order-edit-btn--secondary" : "order-edit-btn order-edit-btn--confirm");
          approveBtn.type = "button";
          approveBtn.addEventListener("click", () => {
            clearFeedback();
            dec.mode = isApprove ? null : "approve";
            if (dec.mode === "approve") selectedDraftIds.add(draft.id);
            notify();
          });
          actions.append(approveBtn);
        }

        const rejectBtn = el("button", isReject ? "Вернуть" : "Отклонить", isReject ? "order-edit-btn order-edit-btn--secondary" : "order-edit-btn order-edit-btn--danger");
        rejectBtn.type = "button";
        rejectBtn.addEventListener("click", () => {
          clearFeedback();
          dec.mode = isReject ? null : "reject";
          notify();
        });
        actions.append(rejectBtn);
        controls.append(actions);
      } else {
        // Read-only viewer sees quantity & price cleanly
        const summaryMeta = el("span", `${numberFmt.format(draft.quantity)} × ${tableMoneyFmt.format(draft.price)} ₽`, "order-draft-row__readonly-sum");
        controls.append(summaryMeta);
      }

      top.append(controls);
      row.append(top);

      if (isAdmin && openLinkPickerRowId === draft.id) {
        row.append(buildInlineLinkPicker(draft));
      }
      if (isAdmin && openWorkCreateTarget?.kind === "draft" && openWorkCreateTarget.rowId === draft.id) {
        row.append(buildCreateWorkForm({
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
      }

      list.append(row);
    }

    // 2. Mechanic's unsaved new drafts
    for (const draft of panelNewDrafts) {
      const row = el("div", undefined, "order-draft-row is-unsaved");
      row.dataset.localDraftId = draft.localId;
      row.dataset.existsInBase = String(draft.existsInBase);
      if (!draft.existsInBase) row.classList.add("is-missing");

      const top = el("div", undefined, "order-draft-row__main");
      const info = el("div", undefined, "order-draft-row__info");
      const titleLine = el("div", undefined, "order-draft-row__title-line");
      titleLine.append(el("span", draft.name, "order-draft-row__name"));
      if (!draft.existsInBase) {
        titleLine.append(el("span", "Нет в базе 1С · не сохранён", "order-draft-badge order-draft-badge--missing"));
      } else {
        titleLine.append(el("span", "Новый черновик", "order-draft-badge order-draft-badge--pending"));
      }
      info.append(titleLine);

      if (!hideArticles && draft.article) {
        info.append(el("div", `Арт. ${draft.article}`, "order-draft-row__meta"));
      }
      top.append(info);

      const controls = el("div", undefined, "order-draft-row__controls");
      const qtyLabel = el("label", undefined, "order-edit-field");
      qtyLabel.append(el("span", "Кол-во", "order-edit-field__label"));
      const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
      qtyInput.type = "number";
      qtyInput.min = "0.001";
      qtyInput.step = "any";
      qtyInput.value = String(draft.quantity);
      qtyInput.addEventListener("change", () => {
        draft.quantity = parsePositiveNumber(qtyInput.value, draft.quantity);
        qtyInput.value = String(draft.quantity);
        notify();
      });
      qtyLabel.append(qtyInput);
      controls.append(qtyLabel);

      if (!draft.existsInBase) {
        const commentInput = el("input", undefined, "order-edit-input order-edit-input--comment");
        commentInput.type = "text";
        commentInput.placeholder = "Артикул или комментарий…";
        commentInput.maxLength = 300;
        commentInput.value = draft.comment || "";
        commentInput.addEventListener("input", () => {
          draft.comment = commentInput.value;
        });
        controls.append(commentInput);
      }

      const removeBtn = el("button", "Убрать", "order-edit-btn order-edit-btn--danger");
      removeBtn.type = "button";
      removeBtn.addEventListener("click", () => {
        clearFeedback();
        stagedNewDrafts = stagedNewDrafts.filter((item) => item.localId !== draft.localId);
        notify();
      });
      controls.append(removeBtn);

      top.append(controls);
      row.append(top);
      list.append(row);
    }

    section.append(list);
    return section;
  };

  // --- Admin Staged Permanent Additions ---
  const buildAdminAdditionsSection = (panelItemType) => {
    if (!isAdmin) return null;
    const items = stagedAdminAdditions.filter((entry) => documentType === "order" || entry.itemType === panelItemType);
    if (!items.length) return null;

    const section = el("section", undefined, "order-staged-add-block");
    section.setAttribute("aria-label", "Новые позиции к проведению");
    const head = el("div", undefined, "order-staged-add-block__head");
    head.append(
      el("h3", `Новые позиции к проведению (${items.length})`, "order-staged-add-block__title"),
      el("span", "Будут добавлены и проведены в 1С при нажатии «Сохранить»", "order-staged-add-block__hint"),
    );
    section.append(head);

    const list = el("div", undefined, "order-drafts-list");
    for (const item of items) {
      const row = el("div", undefined, "order-draft-row is-approving");
      row.dataset.stagedAddId = item.localId;

      const top = el("div", undefined, "order-draft-row__main");
      const info = el("div", undefined, "order-draft-row__info");
      const titleLine = el("div", undefined, "order-draft-row__title-line");
      titleLine.append(
        el("span", item.name, "order-draft-row__name"),
        el("span", "К проведению", "order-draft-badge order-draft-badge--approve"),
      );
      info.append(titleLine);
      const meta = [];
      if (!hideArticles && item.article) meta.push(`Арт. ${item.article}`);
      if (typeof item.stock === "number") meta.push(`Остаток: ${numberFmt.format(item.stock)}`);
      if (meta.length) info.append(el("div", meta.join(" · "), "order-draft-row__meta"));
      top.append(info);

      const controls = el("div", undefined, "order-draft-row__controls");

      const qtyLabel = el("label", undefined, "order-edit-field");
      qtyLabel.append(el("span", "Кол-во", "order-edit-field__label"));
      const qtyInput = el("input", undefined, "order-edit-input order-edit-input--qty");
      qtyInput.type = "number";
      qtyInput.min = "0.001";
      qtyInput.step = "any";
      qtyInput.value = String(item.quantity);
      qtyInput.addEventListener("change", () => {
        item.quantity = parsePositiveNumber(qtyInput.value, item.quantity);
        qtyInput.value = String(item.quantity);
        notify();
      });
      qtyLabel.append(qtyInput);
      controls.append(qtyLabel);

      const priceLabel = el("label", undefined, "order-edit-field");
      priceLabel.append(el("span", "Цена, ₽", "order-edit-field__label"));
      const priceInput = el("input", undefined, "order-edit-input order-edit-input--price");
      priceInput.type = "number";
      priceInput.min = "0";
      priceInput.step = "0.01";
      priceInput.value = String(item.price);
      priceInput.addEventListener("change", () => {
        item.price = parseNonNegativeMoney(priceInput.value, item.price);
        priceInput.value = String(item.price);
        notify();
      });
      priceLabel.append(priceInput);
      controls.append(priceLabel);

      if (documentType === "workOrder" && item.itemType === "work" && performers.length > 0) {
        const perfLabel = el("label", undefined, "order-edit-field");
        perfLabel.append(el("span", "Исполнитель", "order-edit-field__label"));
        perfLabel.append(buildPerformerSelect(item.performerId, (val) => {
          item.performerId = val;
          notify();
        }));
        controls.append(perfLabel);
      }

      const lineSum = Math.round(item.quantity * item.price * 100) / 100;
      controls.append(el("span", moneyFmt.format(lineSum), "order-staged-add-sum"));

      const removeBtn = el("button", "Убрать", "order-edit-btn order-edit-btn--danger");
      removeBtn.type = "button";
      removeBtn.addEventListener("click", () => {
        stagedAdminAdditions = stagedAdminAdditions.filter((x) => x.localId !== item.localId);
        notify();
      });
      controls.append(removeBtn);

      top.append(controls);
      row.append(top);
      list.append(row);
    }

    section.append(list);
    return section;
  };

  // --- Atomic Save («Сохранить») ---
  const save = async () => {
    if (!canEdit || !isDirty() || saving) return;
    if (isAdmin && !hasOneCUser) {
      saveError = "Для администратора укажите пользователя 1С в настройках, чтобы сохранять и проводить заказы.";
      notify();
      return;
    }
    saving = true;
    clearFeedback();
    notify();

    try {
      if (isMechanic) {
        const add = stagedNewDrafts.map((d) => ({
          itemType: d.itemType,
          productId: d.productId,
          name: d.name,
          ...(d.article ? { article: d.article } : {}),
          quantity: d.quantity,
          price: d.price,
          ...(d.comment?.trim() ? { comment: d.comment.trim() } : {}),
        }));
        const update = [...stagedDraftUpdates.entries()]
          .filter(([id]) => !stagedDraftRemovals.has(id))
          .map(([id, patch]) => ({
            id,
            quantity: patch.quantity,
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
        const addItems = stagedAdminAdditions.map((item) => ({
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
        notify();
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

  const renderPanelTop = (panelItemType) => {
    const frag = document.createDocumentFragment();
    const composer = buildComposer(panelItemType);
    if (composer) frag.append(composer);
    const stagedAdd = buildAdminAdditionsSection(panelItemType);
    if (stagedAdd) frag.append(stagedAdd);
    const draftsSec = buildDraftsSection(panelItemType);
    if (draftsSec) frag.append(draftsSec);
    return frag;
  };

  const destroy = () => {
    controller.abort();
    for (const state of composerState.values()) {
      clearTimeout(state.debounceTimer);
      state.abort?.abort();
    }
    composerState.clear();
  };

  return {
    canEdit,
    isAdmin,
    isMechanic,
    isDirty,
    tabDraftCounts,
    renderPanelTop,
    renderSaveBar,
    destroy,
  };
}
