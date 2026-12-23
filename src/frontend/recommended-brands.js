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

// Light Russian stemmer so "сальники" matches "Сальник коленвала" and "манжеты" matches "Манжета уплотнительная".
function russianStemVariants(word) {
  const clean = word.replace(/[^а-яa-z0-9]/giu, "");
  if (clean.length < 4) return [clean];
  const variants = new Set([clean]);
  if (/^[а-я]+$/u.test(clean)) {
    const stripped = clean.replace(/(?:ами|ями|ому|ему|ого|его|ыми|ими|ать|ять|овать|евать|ов|ев|ей|ой|ом|ем|ам|ям|ах|ях|ую|юю|ия|ие|ий|ый|ой|ая|яя|ое|ее|ые|ие|ы|и|а|я|у|ю|е|о|ь)$/u, "");
    if (stripped.length >= 3) {
      variants.add(stripped);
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

export function getRecommendedBrands() {
  return [...currentRules];
}

export function matchRecommendedBrands(offer, rulesOverride = null) {
  const compiled = rulesOverride
    ? rulesOverride.filter((r) => r && r.enabled !== false).map(compileRule)
    : compiledRules;
  if (!compiled.length || !offer) return [];
  const offerBrand = normalizeBrand(offer.brand);
  if (!offerBrand) return [];
  const offerArticle = compactArticle(offer.article);
  const offerSupplier = String(offer.supplier || "").trim();
  let normTitle = null;
  let titleWords = null;
  const matches = [];

  for (const entry of compiled) {
    if (!entry.brandNorm) continue;
    if (offerBrand !== entry.brandNorm && !offerBrand.includes(entry.brandNorm)) continue;
    if (entry.supplier && entry.supplier !== offerSupplier) continue;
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

export function isOfferRecommended(offer, rulesOverride = null) {
  return matchRecommendedBrands(offer, rulesOverride).length > 0;
}

export function normalizeStars(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 5) return 5;
  return n;
}

export function getBestRecommendedStars(matches) {
  if (!Array.isArray(matches) || !matches.length) return 0;
  let best = 0;
  for (const rule of matches) {
    const s = normalizeStars(rule?.stars);
    if (s > best) best = s;
  }
  return best;
}

export function formatStarsText(stars) {
  const n = normalizeStars(stars);
  return `${"★".repeat(n)}${"☆".repeat(5 - n)}`;
}

function createStarRatingPicker({ initialStars = 5, onChange } = {}) {
  let value = normalizeStars(initialStars);
  const root = document.createElement("div");
  root.className = "rb-star-picker";
  root.setAttribute("role", "radiogroup");
  root.setAttribute("aria-label", "Оценка бренда (от 1 до 5 звёзд)");

  const buttons = [];
  const label = document.createElement("span");
  label.className = "rb-star-picker__value";

  const sync = (hoverVal = 0) => {
    const active = hoverVal || value;
    for (let i = 0; i < buttons.length; i += 1) {
      const n = i + 1;
      const btn = buttons[i];
      const filled = n <= active;
      btn.classList.toggle("is-filled", filled);
      btn.setAttribute("aria-checked", String(n === value));
      btn.textContent = filled ? "★" : "☆";
    }
    label.textContent = `${value} из 5`;
  };

  for (let n = 1; n <= 5; n += 1) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rb-star-picker__btn";
    btn.dataset.starValue = String(n);
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-label", `${n} из 5 звёзд`);
    btn.title = `${n} из 5 звёзд`;
    btn.addEventListener("mouseenter", () => sync(n));
    btn.addEventListener("mouseleave", () => sync(0));
    btn.addEventListener("click", () => {
      value = n;
      sync(0);
      onChange?.(value);
    });
    buttons.push(btn);
    root.append(btn);
  }
  root.append(label);
  sync(0);

  return {
    el: root,
    getValue: () => value,
    setValue: (next) => {
      value = normalizeStars(next);
      sync(0);
    },
  };
}

function escapeAttr(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function extractKeywordSuggestions(title) {
  const norm = normalizeText(title);
  if (!norm) return [];
  const seen = new Set();
  const chips = [];
  for (const word of norm.split(" ")) {
    if (word.length < 4 || /^\d/.test(word)) continue;
    if (!/^[а-я]+$/u.test(word)) continue;
    if (seen.has(word)) continue;
    seen.add(word);
    chips.push(word);
    if (chips.length >= 6) break;
  }
  return chips;
}

const STAR_FILLED_SVG = '<svg class="offer-recommend-star__icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.35l1.98 4.02 4.44.65-3.21 3.13.76 4.42L8 11.48l-3.97 2.09.76-4.42L1.58 6.02l4.44-.65L8 1.35z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>';
const STAR_OUTLINE_SVG = '<svg class="offer-recommend-star__icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 1.65l1.9 3.86 4.26.62-3.08 3.01.73 4.24L8 11.38l-3.81 2 .73-4.24-3.08-3.01 4.26-.62L8 1.65z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>';

export function renderBrandRecommendControlHtml(offer, matches, canEdit = false) {
  const brand = String(offer?.brand || "").trim();
  if (!brand) return "";
  const isRec = Array.isArray(matches) && matches.length > 0;
  if (!isRec && !canEdit) return "";
  const titleText = String(offer?.title || offer?.name || "").trim();
  const matchedIds = isRec ? matches.map((r) => r.id) : [];
  const bestStars = isRec ? getBestRecommendedStars(matches) : 0;
  const tooltipSummary = isRec
    ? matches.map((r) => [
      `${normalizeStars(r.stars)}★`,
      r.brand,
      r.keywords ? `(${r.keywords})` : "",
      r.note ? `— ${r.note}` : "",
    ].filter(Boolean).join(" ")).join("; ")
    : `Отметить бренд «${brand}» как рекомендуемый к покупке`;
  const payload = escapeAttr(JSON.stringify({
    brand,
    title: titleText,
    matchedIds,
    canEdit: Boolean(canEdit),
  }));
  const cls = `offer-recommend-star${isRec ? " is-recommended" : ""}${canEdit ? " is-editable" : ""}`;
  const inner = isRec
    ? `<span class="offer-recommend-star__rating" aria-hidden="true">${"★".repeat(bestStars)}</span>`
    : STAR_OUTLINE_SVG;
  return `<button type="button" class="${cls}" data-recommend-payload="${payload}" title="${escapeAttr(tooltipSummary)}" aria-label="${escapeAttr(tooltipSummary)}" aria-pressed="${isRec}">${inner}</button>`;
}

let activePopover = null;
let activeAnchor = null;

export function hideRecommendPopover() {
  if (!activePopover) return;
  if (typeof activePopover.hidePopover === "function") {
    try { if (activePopover.matches(":popover-open")) activePopover.hidePopover(); } catch { /* ignore */ }
  }
  activePopover.hidden = true;
  activeAnchor = null;
}

function ensureRecommendPopover() {
  if (activePopover) return activePopover;
  const el = document.createElement("div");
  el.className = "offer-recommend-popover";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Рекомендуемый бренд к закупке");
  if (typeof el.showPopover === "function") el.setAttribute("popover", "manual");
  el.hidden = true;
  document.body.append(el);
  window.addEventListener("resize", hideRecommendPopover);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && activeAnchor) {
      event.stopPropagation();
      hideRecommendPopover();
    }
  });
  document.addEventListener("click", (event) => {
    if (!activeAnchor) return;
    if (event.target.closest?.(".offer-recommend-popover") || event.target.closest?.(".offer-recommend-star")) return;
    hideRecommendPopover();
  });
  activePopover = el;
  return el;
}

function positionPopover(pop, anchor) {
  const rect = anchor.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  const margin = 10;
  let left = rect.left;
  if (left + popRect.width > window.innerWidth - margin) {
    left = Math.max(margin, window.innerWidth - popRect.width - margin);
  }
  let top = rect.bottom + 6;
  if (top + popRect.height > window.innerHeight - margin && rect.top - popRect.height - 6 > margin) {
    top = rect.top - popRect.height - 6;
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function openRecommendPopover(anchor, payload) {
  const pop = ensureRecommendPopover();
  activeAnchor = anchor;
  const matchedRules = currentRules.filter((r) => payload.matchedIds.includes(r.id));
  const suggestions = extractKeywordSuggestions(payload.title);

  pop.innerHTML = "";
  const head = document.createElement("div");
  head.className = "offer-recommend-popover__head";
  const title = document.createElement("strong");
  title.className = "offer-recommend-popover__title";
  title.textContent = matchedRules.length ? "Рекомендации к покупке" : "Отметить бренд к покупке";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "offer-recommend-popover__close";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Закрыть");
  closeBtn.addEventListener("click", hideRecommendPopover);
  head.append(title, closeBtn);
  pop.append(head);

  const statusEl = document.createElement("div");
  statusEl.className = "offer-recommend-popover__status";
  statusEl.setAttribute("role", "status");

  if (matchedRules.length) {
    const list = document.createElement("ul");
    list.className = "offer-recommend-popover__rules";
    for (const rule of matchedRules) {
      const li = document.createElement("li");
      li.className = "offer-recommend-popover__rule";
      const info = document.createElement("div");
      info.className = "offer-recommend-popover__rule-info";
      const cond = document.createElement("div");
      cond.className = "offer-recommend-popover__rule-cond";
      const parts = [formatStarsText(rule.stars), rule.brand];
      if (rule.keywords) parts.push(`Слова: ${rule.keywords}`);
      if (rule.article) parts.push(`Арт: ${rule.article}`);
      if (rule.supplier) parts.push(SUPPLIER_LABELS[rule.supplier] || rule.supplier);
      cond.textContent = parts.join(" · ");
      info.append(cond);
      if (rule.note) {
        const note = document.createElement("div");
        note.className = "offer-recommend-popover__rule-note";
        note.textContent = rule.note;
        info.append(note);
      }
      li.append(info);
      if (payload.canEdit) {
        const rmBtn = document.createElement("button");
        rmBtn.type = "button";
        rmBtn.className = "btn btn-light btn-sm offer-recommend-popover__rm";
        rmBtn.textContent = "Убрать";
        rmBtn.addEventListener("click", async () => {
          rmBtn.disabled = true;
          statusEl.textContent = "Сохраняю…";
          try {
            const next = currentRules.filter((r) => r.id !== rule.id);
            await saveRecommendedBrands(next);
            hideRecommendPopover();
          } catch (error) {
            rmBtn.disabled = false;
            statusEl.textContent = error instanceof Error ? error.message : "Ошибка сохранения.";
            statusEl.classList.add("is-error");
          }
        });
        li.append(rmBtn);
      }
      list.append(li);
    }
    pop.append(list);
  }

  if (payload.canEdit) {
    const form = document.createElement("form");
    form.className = "offer-recommend-popover__form";
    form.innerHTML = `
      <label class="offer-recommend-popover__field">
        <span>Бренд</span>
        <input type="text" data-rb-quick-brand maxlength="120" required>
      </label>
      <div class="offer-recommend-popover__field">
        <span>Оценка бренда (звёзды)</span>
        <div data-rb-quick-stars></div>
      </div>
      <label class="offer-recommend-popover__field">
        <span>Слова в названии (необязательно, через запятую)</span>
        <input type="text" data-rb-quick-keywords maxlength="300" placeholder="Например: сальники, манжеты">
      </label>
      <div class="offer-recommend-popover__chips" data-rb-quick-chips hidden></div>
      <label class="offer-recommend-popover__field">
        <span>Комментарий (необязательно)</span>
        <input type="text" data-rb-quick-note maxlength="500" placeholder="Например: Проверенные сальники">
      </label>
      <div class="offer-recommend-popover__actions">
        <button type="submit" class="btn btn-primary btn-sm" data-rb-quick-submit>${matchedRules.length ? "Добавить ещё правило" : "Рекомендовать бренд"}</button>
      </div>
    `;
    const brandInput = form.querySelector("[data-rb-quick-brand]");
    const quickStarsHost = form.querySelector("[data-rb-quick-stars]");
    const quickStarPicker = createStarRatingPicker({ initialStars: 5 });
    quickStarsHost.append(quickStarPicker.el);
    const keywordsInput = form.querySelector("[data-rb-quick-keywords]");
    const chipsBox = form.querySelector("[data-rb-quick-chips]");
    const noteInput = form.querySelector("[data-rb-quick-note]");
    const submitBtn = form.querySelector("[data-rb-quick-submit]");
    brandInput.value = payload.brand || "";

    if (suggestions.length) {
      chipsBox.hidden = false;
      for (const word of suggestions) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "offer-recommend-popover__chip";
        chip.textContent = `+ ${word}`;
        chip.addEventListener("click", () => {
          const existing = keywordsInput.value.split(",").map((s) => s.trim()).filter(Boolean);
          if (!existing.some((s) => s.toLowerCase() === word.toLowerCase())) {
            existing.push(word);
            keywordsInput.value = existing.join(", ");
          }
          keywordsInput.focus();
        });
        chipsBox.append(chip);
      }
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const brand = brandInput.value.trim();
      if (!brand) {
        statusEl.textContent = "Укажите бренд.";
        statusEl.classList.add("is-error");
        brandInput.focus();
        return;
      }
      submitBtn.disabled = true;
      statusEl.textContent = "Сохраняю…";
      statusEl.classList.remove("is-error");
      try {
        const next = [
          ...currentRules,
          {
            id: crypto.randomUUID(),
            enabled: true,
            brand,
            keywords: keywordsInput.value.trim(),
            article: "",
            supplier: "",
            note: noteInput.value.trim(),
            stars: quickStarPicker.getValue(),
          },
        ];
        await saveRecommendedBrands(next);
        hideRecommendPopover();
      } catch (error) {
        submitBtn.disabled = false;
        statusEl.textContent = error instanceof Error ? error.message : "Ошибка сохранения.";
        statusEl.classList.add("is-error");
      }
    });
    pop.append(form);
  }

  pop.append(statusEl);
  pop.hidden = false;
  if (typeof pop.showPopover === "function") {
    try {
      if (pop.matches(":popover-open")) pop.hidePopover();
      pop.showPopover();
    } catch { /* fallback */ }
  }
  positionPopover(pop, anchor);
}

let delegatedBound = false;
export function bindDelegatedRecommendControls() {
  if (delegatedBound) return;
  delegatedBound = true;
  document.addEventListener("click", (event) => {
    const btn = event.target?.closest?.(".offer-recommend-star[data-recommend-payload]");
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    if (activeAnchor === btn && activePopover && !activePopover.hidden) {
      hideRecommendPopover();
      return;
    }
    try {
      const payload = JSON.parse(btn.dataset.recommendPayload || "{}");
      if (!payload?.brand) return;
      openRecommendPopover(btn, payload);
    } catch { /* ignore */ }
  });
}

export async function loadRecommendedBrands() {
  try {
    const response = await fetch("/api/ui-preferences/recommended-brands", { cache: "no-store" });
    if (!response.ok) return getRecommendedBrands();
    const payload = await response.json();
    const next = applyRules(payload?.rules);
    document.dispatchEvent(new CustomEvent("aggregator-recommended-brands-changed", { detail: next }));
    window.dispatchEvent(new CustomEvent("aggregator-recommended-brands-changed", { detail: next }));
    return next;
  } catch {
    return getRecommendedBrands();
  }
}

export async function saveRecommendedBrands(rules) {
  const response = await fetch("/api/ui-preferences/recommended-brands", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rules }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.message || "Не удалось сохранить рекомендуемые бренды.");
  }
  const next = applyRules(payload?.rules ?? rules);
  document.dispatchEvent(new CustomEvent("aggregator-recommended-brands-changed", { detail: next }));
  window.dispatchEvent(new CustomEvent("aggregator-recommended-brands-changed", { detail: next }));
  return next;
}

export function mountRecommendedBrandsEditor(container) {
  if (!container) return;
  let draft = getRecommendedBrands().map((r) => ({ ...r }));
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
    <div class="product-warnings-editor recommended-brands-editor">
      <p class="product-warnings-editor__hint">
        Укажите приоритетные бренды к покупке и их оценку от 1 до 5 звёзд (можно ограничить словами в названии, артикулом или поставщиком). Когда в проценке найдутся подходящие предложения, в конце полосы фильтров появится заметная вкладка «Рекомендации к покупке», а сами бренды выделятся в фильтре «Бренд». Слова разделяются запятой (ИЛИ) или плюсом (И), например: <code>сальники, манжеты</code>.
      </p>
      <div class="product-warnings-form">
        <div class="product-warnings-form__grid">
          <label>Бренд * <input type="text" data-rb-brand placeholder="Например: Covetta" maxlength="120"></label>
          <label>Слова в названии (необязательно) <input type="text" data-rb-keywords placeholder="Например: сальники, манжеты" maxlength="300"></label>
          <label>Артикул (необязательно) <input type="text" data-rb-article placeholder="Точный артикул" maxlength="120"></label>
          <label>Поставщик <select data-rb-supplier>${supplierOptions}</select></label>
        </div>
        <div class="rb-stars-field">
          <span class="rb-stars-field__label">Оценка бренда (звёзды)</span>
          <div data-rb-stars-host></div>
        </div>
        <label class="product-warnings-form__message">
          Комментарий к рекомендации (необязательно)
          <input type="text" data-rb-note placeholder="Например: Проверенные сальники — приоритет к закупке" maxlength="500">
        </label>
        <div class="product-warnings-form__actions">
          <button type="button" class="btn btn-primary btn-sm" data-rb-add>Добавить рекомендацию</button>
          <button type="button" class="btn btn-light btn-sm" data-rb-cancel hidden>Отмена</button>
          <span class="product-warnings-editor__status" role="status" aria-live="polite"></span>
        </div>
      </div>
      <div class="product-warnings-list" aria-label="Список рекомендуемых брендов"></div>
      <div class="product-warnings-test">
        <span class="product-warnings-test__label">Проверка срабатывания:</span>
        <input type="text" data-rb-test-brand placeholder="Бренд (Covetta)" maxlength="120">
        <input type="text" data-rb-test-title placeholder="Название (Сальник коленвала 35x50x8)" maxlength="300">
        <span class="product-warnings-test__result" data-rb-test-result></span>
      </div>
    </div>
  `;

  const formEl = container.querySelector(".product-warnings-form");
  const brandInput = container.querySelector("[data-rb-brand]");
  const keywordsInput = container.querySelector("[data-rb-keywords]");
  const articleInput = container.querySelector("[data-rb-article]");
  const supplierSelect = container.querySelector("[data-rb-supplier]");
  const starsHost = container.querySelector("[data-rb-stars-host]");
  const starPicker = createStarRatingPicker({ initialStars: 5 });
  starsHost.append(starPicker.el);
  const noteInput = container.querySelector("[data-rb-note]");
  const addBtn = container.querySelector("[data-rb-add]");
  const cancelBtn = container.querySelector("[data-rb-cancel]");
  const statusEl = container.querySelector(".product-warnings-editor__status");
  const listEl = container.querySelector(".product-warnings-list");
  const testBrand = container.querySelector("[data-rb-test-brand]");
  const testTitle = container.querySelector("[data-rb-test-title]");
  const testResult = container.querySelector("[data-rb-test-result]");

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
    starPicker.setValue(5);
    noteInput.value = "";
    addBtn.textContent = "Добавить рекомендацию";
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
    starPicker.setValue(rule.stars ?? 5);
    noteInput.value = rule.note || "";
    addBtn.textContent = "Сохранить изменения";
    cancelBtn.hidden = false;
    formEl.classList.add("is-editing");
    setStatus("");
    render();
    brandInput.focus();
    brandInput.select();
  };

  const updateTest = () => {
    const b = testBrand.value.trim();
    const t = testTitle.value.trim();
    if (!b && !t) {
      testResult.textContent = "";
      testResult.className = "product-warnings-test__result";
      return;
    }
    const hits = matchRecommendedBrands({ brand: b, title: t, article: "", supplier: "" }, draft);
    if (hits.length) {
      const best = getBestRecommendedStars(hits);
      const notes = hits.map((h) => h.note || h.brand).join(" • ");
      testResult.textContent = `Рекомендуется (${formatStarsText(best)}): ${notes}`;
      testResult.className = "product-warnings-test__result is-recommended-hit";
    } else {
      testResult.textContent = "Не подходит под рекомендации";
      testResult.className = "product-warnings-test__result is-miss";
    }
  };

  const persist = async (nextRules, successMsg) => {
    saving = true;
    setStatus("Сохраняю…");
    render();
    try {
      draft = (await saveRecommendedBrands(nextRules)).map((r) => ({ ...r }));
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
      empty.textContent = "Рекомендуемых брендов пока нет.";
      listEl.append(empty);
    } else {
      for (const rule of draft) {
        const isEditing = editingId === rule.id;
        const isConfirmingDel = confirmingDeleteId === rule.id;
        const card = document.createElement("div");
        card.className = "product-warning-rule-row recommended-brand-rule-row"
          + (rule.enabled ? "" : " is-disabled")
          + (isEditing ? " is-editing" : "");

        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = rule.enabled !== false;
        toggle.disabled = saving;
        toggle.title = rule.enabled ? "Отключить рекомендацию" : "Включить рекомендацию";
        toggle.addEventListener("change", () => {
          const next = draft.map((item) => item.id === rule.id ? { ...item, enabled: toggle.checked } : item);
          void persist(next, toggle.checked ? "Рекомендация включена." : "Рекомендация отключена.");
        });

        const body = document.createElement("div");
        body.className = "product-warning-rule-row__body";
        const condParts = [`${formatStarsText(rule.stars)} ${rule.brand}`];
        if (rule.keywords) condParts.push(`Название: ${rule.keywords}`);
        if (rule.article) condParts.push(`Артикул: ${rule.article}`);
        if (rule.supplier) condParts.push(`Поставщик: ${SUPPLIER_LABELS[rule.supplier] || rule.supplier}`);
        const condEl = document.createElement("div");
        condEl.className = "product-warning-rule-row__cond";
        condEl.textContent = condParts.join(" · ");
        body.append(condEl);
        if (rule.note) {
          const msgEl = document.createElement("div");
          msgEl.className = "product-warning-rule-row__msg";
          msgEl.textContent = rule.note;
          body.append(msgEl);
        }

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
            void persist(next, "Рекомендация удалена.");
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
          editBtn.title = isEditing ? "Отменить редактирование" : "Редактировать рекомендацию";
          editBtn.setAttribute("aria-label", isEditing ? "Отменить редактирование рекомендации" : "Редактировать рекомендацию");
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
          delBtn.title = "Удалить рекомендацию";
          delBtn.setAttribute("aria-label", "Удалить рекомендацию");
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
    const note = noteInput.value.trim();
    const stars = starPicker.getValue();
    if (!brand) {
      setStatus("Укажите бренд для рекомендации.", true);
      brandInput.focus();
      return;
    }
    const wasEditingId = editingId;
    const next = wasEditingId
      ? draft.map((item) => item.id === wasEditingId
        ? { ...item, brand, keywords, article, supplier, note, stars }
        : item)
      : [...draft, { id: crypto.randomUUID(), enabled: true, brand, keywords, article, supplier, note, stars }];
    resetForm();
    void persist(next, wasEditingId ? "Рекомендация обновлена." : "Рекомендация добавлена.");
  });

  testBrand.addEventListener("input", updateTest);
  testTitle.addEventListener("input", updateTest);
  document.addEventListener("aggregator-recommended-brands-changed", (event) => {
    if (!saving && Array.isArray(event.detail)) {
      draft = event.detail.map((r) => ({ ...r }));
      if (editingId && !draft.some((r) => r.id === editingId)) resetForm();
      render();
      updateTest();
    }
  });

  render();
}
