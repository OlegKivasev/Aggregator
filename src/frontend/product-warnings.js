import { SUPPLIER_LABELS, DEFAULT_SUPPLIER_PRIORITIES } from "./supplier-priorities.js";

let currentRules = [];
let compiledRules = [];

function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^a-zа-я0-9\s/+.-]+/giu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compactArticle(value) {
  return String(value ?? "").replace(/[^a-z0-9а-я]+/giu, "").toUpperCase();
}

function normalizeBrand(value) {
  return String(value ?? "")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^a-zа-я0-9]+/giu, "");
}

// Light Russian stemmer so "ремни" matches "Ремень поликлиновый" and "колодки" matches "Колодка тормозная".
function russianStemVariants(word) {
  const clean = word.replace(/[^а-яa-z0-9]/giu, "");
  if (clean.length < 4) return [clean];
  const variants = new Set([clean]);
  if (/^[а-я]+$/u.test(clean)) {
    const stripped = clean.replace(/(?:ами|ями|ому|ему|ого|его|ыми|ими|ать|ять|овать|евать|ов|ев|ей|ой|ом|ем|ам|ям|ах|ях|ую|юю|ия|ие|ий|ый|ой|ая|яя|ое|ее|ые|ие|ы|и|а|я|у|ю|е|о|ь)$/u, "");
    if (stripped.length >= 3) {
      variants.add(stripped);
      // Handle fleeting vowel in Russian nouns like ремень <-> ремн, сальник, кольцо <-> колец.
      if (stripped.length >= 4) {
        const noFleeting = stripped.replace(/[ео]([нлрцк])$/u, "$1");
        if (noFleeting.length >= 3) variants.add(noFleeting);
      }
    }
  }
  return [...variants];
}

function compileRule(rule) {
  const brandNorm = normalizeBrand(rule.brand);
  const articleCompact = compactArticle(rule.article);
  const supplier = String(rule.supplier || "").trim();
  const orGroups = String(rule.keywords || "")
    .split(",")
    .map((group) => group.trim())
    .filter(Boolean)
    .map((group) => group
      .split("+")
      .map((term) => normalizeText(term))
      .filter(Boolean)
      .map((term) => {
        const words = term.split(" ").filter(Boolean);
        return {
          raw: term,
          wordVariants: words.length === 1 ? russianStemVariants(words[0]) : null,
        };
      }));
  return { rule, brandNorm, articleCompact, supplier, orGroups };
}

function matchesTerm(normTitle, titleWords, term) {
  if (normTitle.includes(term.raw)) return true;
  if (!term.wordVariants || !titleWords.length) return false;
  for (const variant of term.wordVariants) {
    if (variant.length < 3) continue;
    for (const word of titleWords) {
      if (word.startsWith(variant)) return true;
      const wordStems = russianStemVariants(word);
      if (wordStems.includes(variant)) return true;
    }
  }
  return false;
}

function applyRules(list) {
  currentRules = Array.isArray(list) ? list : [];
  compiledRules = currentRules.filter((r) => r && r.enabled !== false).map(compileRule);
  return [...currentRules];
}

export function getProductWarnings() {
  return [...currentRules];
}

export function matchProductWarnings(offer, rulesOverride = null) {
  const compiled = rulesOverride ? rulesOverride.filter((r) => r && r.enabled !== false).map(compileRule) : compiledRules;
  if (!compiled.length || !offer) return [];
  const offerBrand = normalizeBrand(offer.brand);
  const offerArticle = compactArticle(offer.article);
  const offerSupplier = String(offer.supplier || "").trim();
  let normTitle = null;
  let titleWords = null;
  const matches = [];

  for (const entry of compiled) {
    if (entry.supplier && entry.supplier !== offerSupplier) continue;
    if (entry.brandNorm) {
      if (!offerBrand || (offerBrand !== entry.brandNorm && !offerBrand.includes(entry.brandNorm))) continue;
    }
    if (entry.articleCompact) {
      if (!offerArticle || offerArticle !== entry.articleCompact) continue;
    }
    if (entry.orGroups.length) {
      if (normTitle === null) {
        normTitle = normalizeText(offer.title || offer.name || "");
        titleWords = normTitle ? normTitle.split(" ").filter(Boolean) : [];
      }
      const keywordMatched = entry.orGroups.some((andTerms) =>
        andTerms.every((term) => matchesTerm(normTitle, titleWords, term)),
      );
      if (!keywordMatched) continue;
    }
    matches.push(entry.rule);
  }
  return matches;
}

let sharedPopover = null;
let sharedPopoverAnchor = null;
let sharedPopoverPinned = false;
let popoverHideTimer = null;

function ensureWarningPopover() {
  if (sharedPopover) return sharedPopover;
  const el = document.createElement("div");
  el.className = "offer-warning-popover";
  el.setAttribute("role", "tooltip");
  if (typeof el.showPopover === "function") el.setAttribute("popover", "manual");
  el.hidden = true;
  document.body.append(el);
  el.addEventListener("mouseenter", () => clearTimeout(popoverHideTimer));
  el.addEventListener("mouseleave", () => { if (!sharedPopoverPinned) scheduleHidePopover(120); });
  window.addEventListener("scroll", hideWarningPopover, true);
  window.addEventListener("resize", hideWarningPopover);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") hideWarningPopover(); });
  document.addEventListener("click", (event) => {
    if (!sharedPopoverAnchor) return;
    if (event.target.closest?.(".offer-warning-trigger") || event.target.closest?.(".offer-warning-popover")) return;
    hideWarningPopover();
  });
  sharedPopover = el;
  return el;
}

export function hideWarningPopover() {
  clearTimeout(popoverHideTimer);
  sharedPopoverPinned = false;
  if (!sharedPopover) return;
  if (typeof sharedPopover.hidePopover === "function") {
    try { if (sharedPopover.matches(":popover-open")) sharedPopover.hidePopover(); } catch { /* ignore */ }
  }
  sharedPopover.hidden = true;
  sharedPopoverAnchor = null;
}

function scheduleHidePopover(ms = 160) {
  if (sharedPopoverPinned) return;
  clearTimeout(popoverHideTimer);
  popoverHideTimer = setTimeout(hideWarningPopover, ms);
}

function escapeAttr(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function summarizeWarningLabel(messages) {
  const first = String(messages[0] || "").trim();
  const clipped = first.length > 68 ? `${first.slice(0, 67).trimEnd()}…` : first;
  return messages.length > 1 ? `${clipped} (+${messages.length - 1})` : clipped;
}

const WARNING_TRIANGLE_SVG = '<svg class="offer-warning-trigger__icon" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><path d="M8 1.6L14.8 13.5H1.2L8 1.6Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8 6V9.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="11.5" r=".85" fill="currentColor"/></svg>';

function showWarningPopover(anchor, messages, { pinned = false } = {}) {
  clearTimeout(popoverHideTimer);
  const pop = ensureWarningPopover();
  sharedPopoverAnchor = anchor;
  if (pinned) sharedPopoverPinned = true;
  pop.innerHTML = "";
  const title = document.createElement("div");
  title.className = "offer-warning-popover__title";
  title.textContent = messages.length > 1 ? "Предупреждения по товару" : "Предупреждение по товару";
  const list = document.createElement("ul");
  list.className = "offer-warning-popover__list";
  for (const msg of messages) {
    const li = document.createElement("li");
    li.className = "offer-warning-popover__item";
    const reason = document.createElement("span");
    reason.className = "offer-warning-popover__reason";
    reason.textContent = msg;
    li.append(reason);
    list.append(li);
  }
  pop.append(title, list);
  pop.hidden = false;
  if (typeof pop.showPopover === "function") {
    try {
      if (pop.matches(":popover-open")) pop.hidePopover();
      pop.showPopover();
    } catch { /* fallback */ }
  }
  const rect = anchor.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const margin = 10;
  let left = rect.left + rect.width / 2 - popRect.width / 2;
  left = Math.max(margin, Math.min(window.innerWidth - popRect.width - margin, left));
  let top = rect.bottom + 8;
  if (top + popRect.height > window.innerHeight - margin && rect.top - popRect.height - 8 > margin) {
    top = rect.top - popRect.height - 8;
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

export function createWarningBadgeElement(matches) {
  if (!Array.isArray(matches) || !matches.length) return null;
  const messages = matches.map((r) => r.message).filter(Boolean);
  if (!messages.length) return null;
  bindDelegatedWarningBadges();
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "offer-warning-trigger";
  btn.innerHTML = WARNING_TRIANGLE_SVG;
  const textSpan = document.createElement("span");
  textSpan.className = "offer-warning-trigger__text";
  textSpan.textContent = summarizeWarningLabel(messages);
  btn.append(textSpan);
  btn.setAttribute("aria-label", `Предупреждение: ${messages.join("; ")}`);
  btn.dataset.warningMessages = JSON.stringify(messages);
  return btn;
}

export function renderWarningBadgeHtml(matches) {
  if (!Array.isArray(matches) || !matches.length) return "";
  const messages = matches.map((r) => r.message).filter(Boolean);
  if (!messages.length) return "";
  const encoded = escapeAttr(JSON.stringify(messages));
  const label = escapeAttr(`Предупреждение: ${messages.join("; ")}`);
  const summary = escapeAttr(summarizeWarningLabel(messages));
  return `<button type="button" class="offer-warning-trigger" data-warning-messages="${encoded}" aria-label="${label}">${WARNING_TRIANGLE_SVG}<span class="offer-warning-trigger__text">${summary}</span></button>`;
}

let delegatedBound = false;
export function bindDelegatedWarningBadges() {
  if (delegatedBound) return;
  delegatedBound = true;
  const parseMessages = (btn) => {
    try {
      const parsed = JSON.parse(btn.dataset.warningMessages || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  };
  document.addEventListener("mouseover", (event) => {
    const btn = event.target?.closest?.(".offer-warning-trigger[data-warning-messages]");
    if (!btn || sharedPopoverPinned) return;
    const messages = parseMessages(btn);
    if (messages.length) showWarningPopover(btn, messages, { pinned: false });
  });
  document.addEventListener("mouseout", (event) => {
    const btn = event.target?.closest?.(".offer-warning-trigger[data-warning-messages]");
    if (!btn) return;
    if (event.relatedTarget && btn.contains(event.relatedTarget)) return;
    scheduleHidePopover(180);
  });
  document.addEventListener("focusin", (event) => {
    const btn = event.target?.closest?.(".offer-warning-trigger[data-warning-messages]");
    if (!btn || sharedPopoverPinned) return;
    const messages = parseMessages(btn);
    if (messages.length) showWarningPopover(btn, messages, { pinned: false });
  });
  document.addEventListener("focusout", (event) => {
    const btn = event.target?.closest?.(".offer-warning-trigger[data-warning-messages]");
    if (!btn) return;
    scheduleHidePopover(120);
  });
  document.addEventListener("click", (event) => {
    const btn = event.target?.closest?.(".offer-warning-trigger[data-warning-messages]");
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    const messages = parseMessages(btn);
    if (!messages.length) return;
    if (sharedPopoverAnchor === btn && sharedPopoverPinned && sharedPopover && !sharedPopover.hidden) {
      hideWarningPopover();
    } else {
      showWarningPopover(btn, messages, { pinned: true });
    }
  });
}

export async function loadProductWarnings() {
  try {
    const response = await fetch("/api/ui-preferences/product-warnings", { cache: "no-store" });
    if (!response.ok) return getProductWarnings();
    const payload = await response.json();
    const next = applyRules(payload?.rules);
    document.dispatchEvent(new CustomEvent("aggregator-product-warnings-changed", { detail: next }));
    window.dispatchEvent(new CustomEvent("aggregator-product-warnings-changed", { detail: next }));
    return next;
  } catch {
    return getProductWarnings();
  }
}

export async function saveProductWarnings(rules) {
  const response = await fetch("/api/ui-preferences/product-warnings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rules }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "Не удалось сохранить предупреждения по товарам.");
  }
  const next = applyRules(payload?.rules ?? rules);
  document.dispatchEvent(new CustomEvent("aggregator-product-warnings-changed", { detail: next }));
  window.dispatchEvent(new CustomEvent("aggregator-product-warnings-changed", { detail: next }));
  return next;
}

export function mountProductWarningsEditor(container) {
  if (!container) return;
  let draft = getProductWarnings().map((r) => ({ ...r }));
  let saving = false;
  let editingId = null;
  let confirmingDeleteId = null;

  const iconSvg = (pathData) => {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 18 18");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", pathData);
    svg.append(path);
    return svg;
  };
  const ICON_EDIT = "M12.8 3.2l2 2a1.2 1.2 0 010 1.7l-7.9 7.9-3.4.9.9-3.4 7.9-7.9a1.2 1.2 0 011.5-.2z";
  const ICON_DELETE = "M4.5 4.5l9 9M13.5 4.5l-9 9";

  const supplierOptions = `<option value="">Любой поставщик</option>` + DEFAULT_SUPPLIER_PRIORITIES
    .map((id) => `<option value="${id}">${SUPPLIER_LABELS[id] || id}</option>`).join("");

  container.innerHTML = `
    <div class="product-warnings-editor">
      <p class="product-warnings-editor__hint">
        Если товар подходит под условие (бренд, слова в названии и/или артикул), рядом с ним в проценке, корзине, гараже и закупках появится заметное предупреждение с вашей подсказкой. Слова в названии можно разделять запятой (ИЛИ) или плюсом (И), например: <code>ремни, ГРМ</code>.
      </p>
      <div class="product-warnings-form">
        <div class="product-warnings-form__grid">
          <label>Бренд <input type="text" data-pw-brand placeholder="Например: Miles" maxlength="120"></label>
          <label>Слова в названии <input type="text" data-pw-keywords placeholder="Например: ремень, ремни" maxlength="300"></label>
          <label>Артикул (необязательно) <input type="text" data-pw-article placeholder="Точный артикул" maxlength="120"></label>
          <label>Поставщик <select data-pw-supplier>${supplierOptions}</select></label>
        </div>
        <label class="product-warnings-form__message">
          Текст предупреждения
          <input type="text" data-pw-message placeholder="Например: Свистят, клиенты жаловались — лучше не брать" maxlength="500">
        </label>
        <div class="product-warnings-form__actions">
          <button type="button" class="btn btn-primary btn-sm" data-pw-add>Добавить триггер</button>
          <button type="button" class="btn btn-light btn-sm" data-pw-cancel hidden>Отмена</button>
          <span class="product-warnings-editor__status" role="status" aria-live="polite"></span>
        </div>
      </div>
      <div class="product-warnings-list" aria-label="Список триггеров предупреждений"></div>
      <div class="product-warnings-test">
        <span class="product-warnings-test__label">Проверка срабатывания:</span>
        <input type="text" data-pw-test-brand placeholder="Бренд (Miles)" maxlength="120">
        <input type="text" data-pw-test-title placeholder="Название (Ремень поликлиновый 6PK1885)" maxlength="300">
        <span class="product-warnings-test__result" data-pw-test-result></span>
      </div>
    </div>
  `;

  const formEl = container.querySelector(".product-warnings-form");
  const brandInput = container.querySelector("[data-pw-brand]");
  const keywordsInput = container.querySelector("[data-pw-keywords]");
  const articleInput = container.querySelector("[data-pw-article]");
  const supplierSelect = container.querySelector("[data-pw-supplier]");
  const messageInput = container.querySelector("[data-pw-message]");
  const addBtn = container.querySelector("[data-pw-add]");
  const cancelBtn = container.querySelector("[data-pw-cancel]");
  const statusEl = container.querySelector(".product-warnings-editor__status");
  const listEl = container.querySelector(".product-warnings-list");
  const testBrand = container.querySelector("[data-pw-test-brand]");
  const testTitle = container.querySelector("[data-pw-test-title]");
  const testResult = container.querySelector("[data-pw-test-result]");

  const setStatus = (msg, isError = false) => {
    statusEl.textContent = msg;
    statusEl.classList.toggle("is-error", isError);
  };

  const resetForm = () => {
    editingId = null;
    brandInput.value = "";
    keywordsInput.value = "";
    articleInput.value = "";
    supplierSelect.value = "";
    messageInput.value = "";
    addBtn.textContent = "Добавить триггер";
    cancelBtn.hidden = true;
    formEl.classList.remove("is-editing");
  };

  const startEdit = (rule) => {
    confirmingDeleteId = null;
    editingId = rule.id;
    brandInput.value = rule.brand || "";
    keywordsInput.value = rule.keywords || "";
    articleInput.value = rule.article || "";
    supplierSelect.value = rule.supplier || "";
    messageInput.value = rule.message || "";
    addBtn.textContent = "Сохранить изменения";
    cancelBtn.hidden = false;
    formEl.classList.add("is-editing");
    setStatus("");
    render();
    messageInput.focus();
    messageInput.select();
  };

  const updateTest = () => {
    const b = testBrand.value.trim();
    const t = testTitle.value.trim();
    if (!b && !t) {
      testResult.textContent = "";
      testResult.className = "product-warnings-test__result";
      return;
    }
    const hits = matchProductWarnings({ brand: b, title: t, article: "", supplier: "" }, draft);
    if (hits.length) {
      testResult.textContent = `Сработает (!): ${hits.map((h) => h.message).join(" • ")}`;
      testResult.className = "product-warnings-test__result is-hit";
    } else {
      testResult.textContent = "Не сработает";
      testResult.className = "product-warnings-test__result is-miss";
    }
  };

  const persist = async (nextRules, successMsg) => {
    saving = true;
    setStatus("Сохраняю…");
    render();
    try {
      draft = (await saveProductWarnings(nextRules)).map((r) => ({ ...r }));
      setStatus(successMsg);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Ошибка сохранения.", true);
    } finally {
      saving = false;
      render();
      updateTest();
    }
  };

  const render = () => {
    listEl.innerHTML = "";
    if (!draft.length) {
      const empty = document.createElement("p");
      empty.className = "product-warnings-list__empty";
      empty.textContent = "Триггеров предупреждений пока нет.";
      listEl.append(empty);
    } else {
      for (const rule of draft) {
        const isEditing = editingId === rule.id;
        const isConfirmingDel = confirmingDeleteId === rule.id;
        const card = document.createElement("div");
        card.className = "product-warning-rule-row"
          + (rule.enabled ? "" : " is-disabled")
          + (isEditing ? " is-editing" : "");

        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = rule.enabled !== false;
        toggle.disabled = saving;
        toggle.title = rule.enabled ? "Отключить триггер" : "Включить триггер";
        toggle.addEventListener("change", () => {
          const next = draft.map((item) => item.id === rule.id ? { ...item, enabled: toggle.checked } : item);
          void persist(next, toggle.checked ? "Триггер включён." : "Триггер отключён.");
        });

        const body = document.createElement("div");
        body.className = "product-warning-rule-row__body";
        const condParts = [];
        if (rule.brand) condParts.push(`Бренд: ${rule.brand}`);
        if (rule.keywords) condParts.push(`Название: ${rule.keywords}`);
        if (rule.article) condParts.push(`Артикул: ${rule.article}`);
        if (rule.supplier) condParts.push(`Поставщик: ${SUPPLIER_LABELS[rule.supplier] || rule.supplier}`);
        const condEl = document.createElement("div");
        condEl.className = "product-warning-rule-row__cond";
        condEl.textContent = condParts.join(" · ");
        const msgEl = document.createElement("div");
        msgEl.className = "product-warning-rule-row__msg";
        msgEl.textContent = rule.message;
        body.append(condEl, msgEl);

        const actions = document.createElement("div");
        actions.className = "product-warning-rule-row__actions";

        if (isConfirmingDel) {
          const confirmBtn = document.createElement("button");
          confirmBtn.type = "button";
          confirmBtn.className = "btn btn-danger btn-sm";
          confirmBtn.textContent = "Удалить";
          confirmBtn.disabled = saving;
          confirmBtn.addEventListener("click", () => {
            confirmingDeleteId = null;
            if (editingId === rule.id) resetForm();
            const next = draft.filter((item) => item.id !== rule.id);
            void persist(next, "Триггер удалён.");
          });
          const cancelDelBtn = document.createElement("button");
          cancelDelBtn.type = "button";
          cancelDelBtn.className = "btn btn-light btn-sm";
          cancelDelBtn.textContent = "Отмена";
          cancelDelBtn.disabled = saving;
          cancelDelBtn.addEventListener("click", () => {
            confirmingDeleteId = null;
            render();
          });
          actions.append(confirmBtn, cancelDelBtn);
        } else {
          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.className = `product-warning-rule-btn${isEditing ? " is-editing" : ""}`;
          editBtn.title = isEditing ? "Отменить редактирование" : "Редактировать триггер";
          editBtn.setAttribute("aria-label", isEditing ? "Отменить редактирование триггера" : "Редактировать триггер");
          editBtn.setAttribute("aria-pressed", String(isEditing));
          editBtn.disabled = saving;
          editBtn.append(iconSvg(ICON_EDIT));
          editBtn.addEventListener("click", () => {
            if (isEditing) {
              resetForm();
              render();
            } else {
              startEdit(rule);
            }
          });

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "product-warning-rule-btn product-warning-rule-btn--danger";
          delBtn.title = "Удалить триггер";
          delBtn.setAttribute("aria-label", "Удалить триггер");
          delBtn.disabled = saving;
          delBtn.append(iconSvg(ICON_DELETE));
          delBtn.addEventListener("click", () => {
            confirmingDeleteId = rule.id;
            render();
          });

          actions.append(editBtn, delBtn);
        }

        card.append(toggle, body, actions);
        listEl.append(card);
      }
    }
    addBtn.disabled = saving;
    cancelBtn.disabled = saving;
  };

  cancelBtn.addEventListener("click", () => {
    if (saving) return;
    resetForm();
    setStatus("");
    render();
  });

  addBtn.addEventListener("click", () => {
    if (saving) return;
    const brand = brandInput.value.trim();
    const keywords = keywordsInput.value.trim();
    const article = articleInput.value.trim();
    const supplier = supplierSelect.value;
    const message = messageInput.value.trim();
    if (!brand && !keywords && !article) {
      setStatus("Укажите хотя бы бренд, слова в названии или артикул.", true);
      return;
    }
    if (!message) {
      setStatus("Укажите текст предупреждения.", true);
      messageInput.focus();
      return;
    }
    const wasEditingId = editingId;
    const next = wasEditingId
      ? draft.map((item) => item.id === wasEditingId
        ? { ...item, brand, keywords, article, supplier, message }
        : item)
      : [...draft, { id: crypto.randomUUID(), enabled: true, brand, keywords, article, supplier, message }];
    resetForm();
    void persist(next, wasEditingId ? "Триггер обновлён." : "Триггер добавлен.");
  });

  testBrand.addEventListener("input", updateTest);
  testTitle.addEventListener("input", updateTest);
  document.addEventListener("aggregator-product-warnings-changed", (event) => {
    if (!saving && Array.isArray(event.detail)) {
      draft = event.detail.map((r) => ({ ...r }));
      if (editingId && !draft.some((r) => r.id === editingId)) resetForm();
      render();
      updateTest();
    }
  });

  render();
}
