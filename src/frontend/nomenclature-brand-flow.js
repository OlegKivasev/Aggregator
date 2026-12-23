import { openBarcodeScanner } from "./barcode-scanner.js?v=flow-scan-4";
import { createInlineBrandCreator } from "./brand-creator.js?v=brand-edit-1";
import { matchCategoryByName } from "./category-rules.js?v=auto-cat-1";
import { canQuickEditNomenclature } from "./nomenclature-quick-edit-dialog.js?v=auto-cat-1";
import { playScanErrorSound } from "./onec-ui-kit.js?v=dg-kit-26";

const POLL_DELAYS_MS = [150, 250, 400, 650];
const SAME_BARCODE_COOLDOWN_MS = 2600;
const RECENT_BRANDS_KEY = "aggregator.brandFlow.recentBrands.v1";
const RECENT_CATEGORIES_KEY = "aggregator.brandFlow.recentCategories.v1";
const AUTO_ADVANCE_KEY = "aggregator.brandFlow.autoAdvance.v1";
const MAX_RECENT_BRANDS = 6;
const MAX_RECENT_CATEGORIES = 4;

let cachedCategories = null;
let cachedCategoryRules = null;
let sharedBeepCtx = null;

document.addEventListener("aggregator-category-rules-changed", (event) => {
  const rules = event?.detail?.rules;
  cachedCategoryRules = Array.isArray(rules) ? rules : null;
});
document.addEventListener("aggregator-auth-ready", () => {
  cachedCategories = null;
  cachedCategoryRules = null;
});

function playScanSuccessSound(doubleTone = false) {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!sharedBeepCtx || sharedBeepCtx.state === "closed") {
      sharedBeepCtx = new AudioCtor();
    }
    if (sharedBeepCtx.state === "suspended") {
      sharedBeepCtx.resume().catch(() => {});
    }
    const now = sharedBeepCtx.currentTime;
    const tone = (offset, freq, dur) => {
      const osc = sharedBeepCtx.createOscillator();
      const gain = sharedBeepCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.14, now + offset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
      osc.connect(gain);
      gain.connect(sharedBeepCtx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.015);
    };
    tone(0, 1040, 0.07);
    if (doubleTone) tone(0.085, 1380, 0.09);
  } catch { /* Audio blocked or unsupported */ }
}

function vibrate(pattern) {
  try {
    if (typeof navigator?.vibrate === "function") navigator.vibrate(pattern);
  } catch { /* Ignore */ }
}

const compactBrandKey = (value) => String(value ?? "")
  .toUpperCase()
  .replace(/Ё/g, "Е")
  .replace(/[^0-9A-ZА-Я]/g, "");

function filterCategoriesByQuery(categories, rawQuery) {
  const list = Array.isArray(categories) ? categories : [];
  const q = String(rawQuery ?? "").trim().toLowerCase().replace(/ё/g, "е");
  if (!q) return list.slice(0, 25);
  const tokens = q.split(/\s+/).filter(Boolean);
  const starts = [];
  const contains = [];
  for (const cat of list) {
    const norm = String(cat?.name ?? "").toLowerCase().replace(/ё/g, "е");
    if (!tokens.every((t) => norm.includes(t))) continue;
    if (norm.startsWith(q)) starts.push(cat);
    else contains.push(cat);
  }
  return [...starts, ...contains].slice(0, 25);
}

export function formatNameWithBrand(rawName, nextBrand, previousBrand = "", maxLength = 100) {
  const brand = String(nextBrand ?? "").trim();
  const prev = String(previousBrand ?? "").trim();
  if (!brand && !prev) return rawName;
  const original = String(rawName ?? "");
  let base = original;
  const currentKey = compactBrandKey(brand);
  const previousKey = compactBrandKey(prev);
  let divider = base.lastIndexOf("|");
  while (divider >= 0) {
    const tail = base.slice(divider + 1).trim();
    const tailKey = compactBrandKey(tail);
    if (tail && (!tailKey || (tailKey !== currentKey && tailKey !== previousKey))) break;
    base = base.slice(0, divider).trimEnd();
    divider = base.lastIndexOf("|");
  }
  if (!brand || !base.trim()) return base;
  const suffix = ` | ${brand}`;
  if (maxLength > 0) {
    const maxBase = maxLength - suffix.length;
    if (maxBase < 1) return original;
    base = base.slice(0, maxBase);
  }
  return `${base.trim()}${suffix}`;
}

function readRecentList(storageKey) {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === "string" && typeof item.name === "string" && item.id && item.name);
  } catch {
    return [];
  }
}

function pushRecentItem(storageKey, item, maxItems) {
  if (!item?.id || !item?.name) return readRecentList(storageKey);
  const list = readRecentList(storageKey).filter((entry) => entry.id !== item.id);
  list.unshift({ id: item.id, name: item.name });
  const trimmed = list.slice(0, maxItems);
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(trimmed));
  } catch { /* Ignore storage quota errors */ }
  return trimmed;
}

function readAutoAdvance() {
  try {
    const raw = window.localStorage.getItem(AUTO_ADVANCE_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

function writeAutoAdvance(value) {
  try {
    window.localStorage.setItem(AUTO_ADVANCE_KEY, value ? "1" : "0");
  } catch { /* Ignore */ }
}

async function loadCategories(signal) {
  if (cachedCategories) return cachedCategories;
  const res = await fetch("/api/nomenclature/categories", { cache: "no-store", signal });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить категории из 1С.");
  cachedCategories = Array.isArray(payload?.items) ? payload.items : [];
  return cachedCategories;
}

async function loadCategoryRules(signal) {
  if (cachedCategoryRules) return cachedCategoryRules;
  const res = await fetch("/api/nomenclature/category-rules", { cache: "no-store", signal });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить правила категорий из 1С.");
  cachedCategoryRules = Array.isArray(payload?.rules) ? payload.rules : [];
  return cachedCategoryRules;
}

const quantityFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

function formatStockLabel(stockWithOrders, unit) {
  if (typeof stockWithOrders !== "number" || !Number.isFinite(stockWithOrders)) return "Остаток: —";
  const suffix = unit ? ` ${unit}` : "";
  return `Остаток: ${quantityFormat.format(stockWithOrders)}${suffix}`;
}

async function lookupBarcodeIn1C(barcode, signal) {
  const startRes = await fetch("/api/nomenclature/lookups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ barcode }),
    signal,
  });
  const startPayload = await startRes.json().catch(() => null);
  if (!startRes.ok) {
    throw new Error(typeof startPayload?.message === "string" ? startPayload.message : "Не удалось начать поиск по штрихкоду.");
  }
  let lookup = startPayload?.lookup;
  if (!lookup?.id) throw new Error("Некорректный ответ поиска по штрихкоду.");

  const deadline = Math.min(Date.parse(lookup.expiresAt) + 2000 || (Date.now() + 30_000), Date.now() + 30_000);
  let pollStep = 0;
  try {
    while (lookup.status === "pending") {
      if (Date.now() >= deadline) throw new Error("1С не ответила вовремя.");
      const waitMs = POLL_DELAYS_MS[Math.min(pollStep, POLL_DELAYS_MS.length - 1)];
      pollStep += 1;
      await new Promise((resolve, reject) => {
        const onAbort = () => { clearTimeout(timer); reject(signal.reason || new DOMException("Aborted", "AbortError")); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, waitMs);
        if (signal.aborted) onAbort(); else signal.addEventListener("abort", onAbort, { once: true });
      });
      const pollRes = await fetch(`/api/nomenclature/lookups/${encodeURIComponent(lookup.id)}`, { cache: "no-store", signal });
      const pollPayload = await pollRes.json().catch(() => null);
      if (!pollRes.ok) {
        throw new Error(typeof pollPayload?.message === "string" ? pollPayload.message : "Не удалось получить товар из 1С.");
      }
      lookup = pollPayload?.lookup;
      if (!lookup) throw new Error("Некорректный ответ поиска по штрихкоду.");
    }
  } catch (error) {
    if (signal.aborted && lookup?.id) {
      void fetch(`/api/nomenclature/lookups/${encodeURIComponent(lookup.id)}`, { method: "DELETE", keepalive: true }).catch(() => {});
    }
    throw error;
  }
  return lookup;
}

async function fetchProductCard(productId, signal) {
  const res = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}`, { cache: "no-store", signal });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить карточку товара.");
  return payload;
}

async function patchProduct(productId, body, signal) {
  const res = await fetch(`/api/nomenclature/products/${encodeURIComponent(productId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось сохранить изменения в 1С.");
  }
  return payload;
}

export function bootstrapNomenclatureBrandFlow({ isSectionActive } = {}) {
  const triggerBtn = document.querySelector("#nomenclature-brand-flow");
  if (!triggerBtn) return { open: () => {}, close: () => {}, isOpen: () => false };

  let scannerHandle = null;
  let overlay = null;
  let active = false;
  let sheetMode = "closed"; // "closed" | "loading" | "choices" | "edit" | "stamp" | "errors" | "manual"
  let activeLookupCtrl = null;
  let activeCardCtrl = null;
  let brandSearchCtrl = null;
  let brandSearchTimer = null;
  let stampBrandCtrl = null;
  let stampBrandTimer = null;
  let toastTimer = null;

  // Cooldown anti-duplicate state
  let lastHandledBarcode = "";
  let lastHandledAt = 0;

  // Session counters & background save queue
  let savedCount = 0;
  let pendingSaves = 0;
  let failedSaves = [];
  const productQueues = new Map();
  let queueSeq = 0;

  // Preferences & Stamp mode
  let autoAdvance = readAutoAdvance();
  let recentBrands = readRecentList(RECENT_BRANDS_KEY);
  let recentCategories = readRecentList(RECENT_CATEGORIES_KEY);
  let stamp = {
    enabled: false,
    brandId: null,
    brandName: "",
    categoryId: null,
    categoryName: "",
    onlyEmptyBrand: true,
  };

  // Current editing product state
  let currentProduct = null; // { id, name, article, brandId, brand, categoryId, category, barcode }
  let selectedBrandId = null;
  let selectedBrandName = "";
  let selectedCategoryId = "";
  let selectedCategoryName = "";
  let userPickedCategoryManually = false;
  let autoMatchedCategoryName = "";
  let stampConflictWarning = "";

  // DOM refs inside overlay
  let hudCounterEl;
  let hudErrorBtn;
  let hudStampBtn;
  let hudManualBtn;
  let toastEl;
  let toastTextEl;
  let toastUndoBtn;
  let backdropEl;
  let sheetEl;
  let sheetDragEl;
  let sheetBodyEl;
  let sheetFooterEl;
  let sheetTitleEl;
  let autoToggleBtn;
  let currentUndoAction = null;

  const updateTriggerVisibility = () => {
    triggerBtn.hidden = !canQuickEditNomenclature();
  };
  updateTriggerVisibility();
  document.addEventListener("aggregator-auth-ready", updateTriggerVisibility);

  const showToast = (text, { tone = "success", undo = null, durationMs = 4200 } = {}) => {
    if (!toastEl) return;
    window.clearTimeout(toastTimer);
    currentUndoAction = undo;
    toastTextEl.textContent = text;
    toastEl.dataset.tone = tone;
    toastUndoBtn.hidden = !undo;
    toastEl.hidden = false;
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
      currentUndoAction = null;
    }, durationMs);
  };

  const renderHud = () => {
    if (!hudCounterEl) return;
    const parts = [`Готово: ${savedCount}`];
    if (pendingSaves > 0) parts.push(`сохр.: ${pendingSaves}`);
    hudCounterEl.textContent = parts.join(" · ");
    hudCounterEl.classList.toggle("is-syncing", pendingSaves > 0);

    hudErrorBtn.hidden = failedSaves.length === 0;
    hudErrorBtn.textContent = `⚠ Ошибки: ${failedSaves.length}`;

    hudStampBtn.classList.toggle("is-active", stamp.enabled);
    hudStampBtn.setAttribute("aria-pressed", String(stamp.enabled));
    if (stamp.enabled) {
      const stampParts = [stamp.brandName, stamp.categoryName].filter(Boolean);
      hudStampBtn.textContent = `🔒 ${stampParts.join(" · ") || "Штамп"}`;
    } else {
      hudStampBtn.textContent = "Штамп";
    }
  };

  const setBarcodeCooldown = (barcode) => {
    if (!barcode) return;
    lastHandledBarcode = barcode;
    lastHandledAt = Date.now();
  };

  const resumeScanning = (cooldownBarcode = "") => {
    activeLookupCtrl?.abort();
    activeCardCtrl?.abort();
    brandSearchCtrl?.abort();
    stampBrandCtrl?.abort();
    window.clearTimeout(brandSearchTimer);
    window.clearTimeout(stampBrandTimer);
    if (cooldownBarcode) setBarcodeCooldown(cooldownBarcode);
    sheetMode = "closed";
    currentProduct = null;
    stampConflictWarning = "";
    if (sheetEl) {
      sheetEl.style.transform = "";
      sheetEl.classList.remove("is-open", "is-dragging");
      sheetEl.hidden = true;
    }
    if (backdropEl) backdropEl.hidden = true;
    scannerHandle?.resume();
    scannerHandle?.setFeedback(
      stamp.enabled
        ? `Штамп активен (${[stamp.brandName, stamp.categoryName].filter(Boolean).join(" · ")}) — сканируйте подряд.`
        : "Наведите камеру на штрихкод следующего товара.",
    );
  };

  const openSheet = (mode, titleText, { showAutoToggle = false, immediate = false } = {}) => {
    sheetMode = mode;
    scannerHandle?.pause();
    if (sheetTitleEl) sheetTitleEl.textContent = titleText;
    if (autoToggleBtn) {
      autoToggleBtn.hidden = !showAutoToggle;
      autoToggleBtn.setAttribute("aria-pressed", String(autoAdvance));
      autoToggleBtn.classList.toggle("is-active", autoAdvance);
    }
    if (backdropEl) backdropEl.hidden = false;
    if (sheetEl) {
      sheetEl.style.transform = "";
      sheetEl.hidden = false;
      if (immediate) {
        sheetEl.classList.add("is-open");
      } else {
        requestAnimationFrame(() => {
          if (sheetMode !== "closed") sheetEl.classList.add("is-open");
        });
      }
    }
  };

  const enqueueProductSave = ({ productId, productName, barcode, payload, prevSnapshot, summaryLabel, isUndo = false }) => {
    const id = ++queueSeq;
    pendingSaves += 1;
    renderHud();

    const prevChain = productQueues.get(productId) || Promise.resolve();
    const run = async () => {
      try {
        await patchProduct(productId, payload, AbortSignal.timeout(35_000));
        pendingSaves = Math.max(0, pendingSaves - 1);
        if (!isUndo) savedCount += 1;
        else savedCount = Math.max(0, savedCount - 1);
        failedSaves = failedSaves.filter((item) => item.id !== id);
        renderHud();
        document.dispatchEvent(new CustomEvent("aggregator-replacements-changed"));
      } catch (error) {
        pendingSaves = Math.max(0, pendingSaves - 1);
        const message = error instanceof Error ? error.message : "Не удалось сохранить в 1С.";
        failedSaves.push({
          id,
          productId,
          productName,
          barcode,
          payload,
          prevSnapshot,
          summaryLabel,
          errorMessage: message,
        });
        renderHud();
        playScanErrorSound();
        vibrate([80, 40, 80]);
        showToast(`Ошибка сохранения «${productName}»: ${message}`, { tone: "error", durationMs: 5500 });
      }
    };

    const nextChain = prevChain.then(run, run);
    productQueues.set(productId, nextChain);
    void nextChain.finally(() => {
      if (productQueues.get(productId) === nextChain) {
        productQueues.delete(productId);
      }
    });

    if (!isUndo) {
      showToast(`${productName} → ${summaryLabel} ✓`, {
        tone: "success",
        undo: prevSnapshot
          ? () => {
            enqueueProductSave({
              productId,
              productName,
              barcode,
              payload: prevSnapshot,
              prevSnapshot: null,
              summaryLabel: "Отменено",
              isUndo: true,
            });
            showToast(`Отменено: ${productName}`, { tone: "notice", durationMs: 2500 });
          }
          : null,
      });
    }
  };

  const commitCurrentProductSave = () => {
    if (!currentProduct) return;
    const prevName = currentProduct.name || "";
    const prevArticle = currentProduct.article || "";
    const prevBrandId = currentProduct.brandId || null;
    const prevBrandName = currentProduct.brand || "";
    const prevCategoryId = currentProduct.categoryId || null;

    const nextName = formatNameWithBrand(prevName, selectedBrandName, prevBrandName, 100);
    const nextBrandId = selectedBrandId || null;
    const nextCategoryId = selectedCategoryId || null;

    if (nextBrandId && selectedBrandName) {
      recentBrands = pushRecentItem(RECENT_BRANDS_KEY, { id: nextBrandId, name: selectedBrandName }, MAX_RECENT_BRANDS);
    }
    if (nextCategoryId && selectedCategoryName) {
      recentCategories = pushRecentItem(RECENT_CATEGORIES_KEY, { id: nextCategoryId, name: selectedCategoryName }, MAX_RECENT_CATEGORIES);
    }

    const summaryParts = [];
    if (selectedBrandName) summaryParts.push(selectedBrandName);
    else if (prevBrandName) summaryParts.push("Без бренда");
    if (selectedCategoryName) summaryParts.push(selectedCategoryName);
    const summaryLabel = summaryParts.join(" · ") || "Сохранено";

    const barcode = currentProduct.barcode || "";
    const productId = currentProduct.id;
    const productName = prevName;

    playScanSuccessSound(true);
    vibrate(25);
    resumeScanning(barcode);

    enqueueProductSave({
      productId,
      productName,
      barcode,
      payload: {
        name: nextName,
        article: prevArticle,
        brandId: nextBrandId,
        categoryId: nextCategoryId,
        applyNameToReplacements: false,
      },
      prevSnapshot: {
        name: prevName,
        article: prevArticle,
        brandId: prevBrandId,
        categoryId: prevCategoryId,
        applyNameToReplacements: false,
      },
      summaryLabel,
    });
  };

  const renderProductEditor = (product, { warningText = "" } = {}) => {
    currentProduct = product;
    selectedBrandId = product.brandId || null;
    selectedBrandName = product.brand || "";
    selectedCategoryId = product.categoryId || "";
    selectedCategoryName = product.category || "";
    userPickedCategoryManually = false;
    autoMatchedCategoryName = "";
    stampConflictWarning = warningText;

    openSheet("edit", "Бренд и категория", { showAutoToggle: true });

    const categories = cachedCategories || [];
    const rules = cachedCategoryRules || [];

    // Auto-match category if empty
    if (!selectedCategoryId && rules.length) {
      const matched = matchCategoryByName(product.name || "", rules);
      if (matched?.categoryId) {
        selectedCategoryId = matched.categoryId;
        const found = categories.find((c) => c.id === matched.categoryId);
        selectedCategoryName = found?.name || matched.categoryName || "";
        autoMatchedCategoryName = selectedCategoryName;
      }
    }

    sheetBodyEl.replaceChildren();
    sheetFooterEl.replaceChildren();

    // Product summary card
    const summary = document.createElement("div");
    summary.className = "nbf-product-summary";

    const nameEl = document.createElement("div");
    nameEl.className = "nbf-product-name";
    nameEl.textContent = product.name || "Без наименования";
    summary.append(nameEl);

    const metaRow = document.createElement("div");
    metaRow.className = "nbf-product-meta";
    const hasStock = typeof product.stockWithOrders === "number" && Number.isFinite(product.stockWithOrders);
    const stockBadge = document.createElement("span");
    stockBadge.className = `mt-badge ${hasStock && product.stockWithOrders > 0 ? "mt-badge--success" : "mt-badge--neutral"}`;
    stockBadge.textContent = formatStockLabel(product.stockWithOrders, product.stockUnit);
    metaRow.append(stockBadge);
    if (product.article) {
      const artBadge = document.createElement("span");
      artBadge.className = "mt-badge mt-badge--neutral";
      artBadge.textContent = `Арт: ${product.article}`;
      metaRow.append(artBadge);
    }
    const brandBadge = document.createElement("span");
    brandBadge.className = `mt-badge ${selectedBrandName ? "mt-badge--success" : "mt-badge--warn"}`;
    brandBadge.textContent = selectedBrandName ? `Бренд: ${selectedBrandName}` : "Без бренда";
    metaRow.append(brandBadge);

    const catBadge = document.createElement("span");
    catBadge.className = `mt-badge ${selectedCategoryName ? "mt-badge--brand" : "mt-badge--neutral"}`;
    catBadge.textContent = selectedCategoryName ? selectedCategoryName : "Без категории";
    metaRow.append(catBadge);

    summary.append(metaRow);
    sheetBodyEl.append(summary);

    if (stampConflictWarning) {
      const warn = document.createElement("div");
      warn.className = "mt-feedback mt-feedback--warn nbf-warning";
      warn.textContent = stampConflictWarning;
      sheetBodyEl.append(warn);
    }

    const syncBadges = () => {
      brandBadge.className = `mt-badge ${selectedBrandName ? "mt-badge--success" : "mt-badge--warn"}`;
      brandBadge.textContent = selectedBrandName ? `Бренд: ${selectedBrandName}` : "Без бренда";
      catBadge.className = `mt-badge ${selectedCategoryName ? "mt-badge--brand" : "mt-badge--neutral"}`;
      catBadge.textContent = selectedCategoryName ? selectedCategoryName : "Без категории";
    };

    // === CATEGORY SECTION (1-tap chips + instant search, identical UX to Brand) ===
    const catSection = document.createElement("div");
    catSection.className = "nbf-section";

    const catLabelRow = document.createElement("div");
    catLabelRow.className = "nbf-section-head";
    const catLabel = document.createElement("label");
    catLabel.className = "nbf-section-label";
    catLabel.htmlFor = "nbf-category-input";
    catLabel.textContent = "Категория";
    const catHint = document.createElement("span");
    catHint.className = "nbf-section-hint";
    catHint.textContent = autoMatchedCategoryName ? `Автоподбор: ${autoMatchedCategoryName}` : "";
    catLabelRow.append(catLabel, catHint);
    catSection.append(catLabelRow);

    const catChipsWrap = document.createElement("div");
    catChipsWrap.className = "mt-chips nbf-chips";

    const catInputRow = document.createElement("div");
    catInputRow.className = "nbf-brand-input-row";

    const catInput = document.createElement("input");
    catInput.id = "nbf-category-input";
    catInput.type = "search";
    catInput.className = "mt-input";
    catInput.maxLength = 150;
    catInput.autocomplete = "off";
    catInput.placeholder = "Поиск категории…";
    catInput.value = selectedCategoryName;

    const catClearBtn = document.createElement("button");
    catClearBtn.type = "button";
    catClearBtn.className = "mt-btn mt-btn--ghost nbf-brand-clear";
    catClearBtn.textContent = "×";
    catClearBtn.title = "Очистить категорию";
    catClearBtn.setAttribute("aria-label", "Очистить категорию");
    catClearBtn.hidden = !selectedCategoryId && !selectedCategoryName;

    catInputRow.append(catInput, catClearBtn);

    const catStatus = document.createElement("p");
    catStatus.className = "nbf-brand-status";

    const catList = document.createElement("div");
    catList.className = "nbf-brand-list";

    const syncCategoryInput = () => {
      catInput.value = selectedCategoryName;
      catClearBtn.hidden = !selectedCategoryId && !selectedCategoryName;
    };

    const applyCategorySelection = (cat) => {
      userPickedCategoryManually = true;
      autoMatchedCategoryName = "";
      catHint.textContent = "";
      selectedCategoryId = cat ? cat.id : "";
      selectedCategoryName = cat ? cat.name : "";
      syncCategoryInput();
      catList.replaceChildren();
      catStatus.textContent = "";
      syncBadges();
      paintCategoryChips();
    };

    const paintCategoryChips = () => {
      catChipsWrap.replaceChildren();
      if (!recentCategories.length) {
        catChipsWrap.hidden = true;
        return;
      }
      catChipsWrap.hidden = false;
      for (const item of recentCategories) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mt-chip" + (item.id === selectedCategoryId ? " is-active" : "");
        chip.textContent = item.name;
        chip.addEventListener("click", () => applyCategorySelection(item));
        catChipsWrap.append(chip);
      }
    };

    const renderCategorySearchList = (rawQuery) => {
      const source = cachedCategories || categories;
      const items = filterCategoriesByQuery(source, rawQuery);
      catList.replaceChildren();
      if (!source.length) {
        catStatus.textContent = "Загружаем категории из 1С…";
        return;
      }
      catStatus.textContent = items.length ? `Найдено: ${items.length}` : "Категории не найдены";
      const frag = document.createDocumentFragment();
      for (const item of items) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "nbf-brand-option" + (item.id === selectedCategoryId ? " is-selected" : "");
        btn.textContent = item.name;
        btn.addEventListener("click", () => applyCategorySelection(item));
        frag.append(btn);
      }
      catList.append(frag);
    };

    catInput.addEventListener("input", () => {
      renderCategorySearchList(catInput.value);
    });
    catInput.addEventListener("focus", () => {
      const q = catInput.value.trim();
      renderCategorySearchList(q === selectedCategoryName ? "" : q);
    });
    catClearBtn.addEventListener("click", () => {
      applyCategorySelection(null);
      catStatus.textContent = "Категория очищена";
      catInput.focus();
    });

    paintCategoryChips();
    catSection.append(catChipsWrap, catInputRow, catStatus, catList);
    sheetBodyEl.append(catSection);

    // === BRAND SECTION (1-tap chips + instant search + inline creator) ===
    const brandSection = document.createElement("div");
    brandSection.className = "nbf-section";

    const brandLabelRow = document.createElement("div");
    brandLabelRow.className = "nbf-section-head";
    const brandLabel = document.createElement("label");
    brandLabel.className = "nbf-section-label";
    brandLabel.htmlFor = "nbf-brand-input";
    brandLabel.textContent = "Бренд";
    const brandHint = document.createElement("span");
    brandHint.className = "nbf-section-hint";
    brandHint.textContent = autoAdvance ? "Тап по бренду → сразу сохранит" : "Выберите бренд и нажмите «Сохранить»";
    brandLabelRow.append(brandLabel, brandHint);
    brandSection.append(brandLabelRow);

    const applyBrandSelection = (brand, { triggerAutoSave = true } = {}) => {
      selectedBrandId = brand ? brand.id : null;
      selectedBrandName = brand ? brand.name : "";
      brandInput.value = selectedBrandName;
      brandClearBtn.hidden = !selectedBrandId && !selectedBrandName;
      syncBadges();
      paintBrandChips();

      // Re-run auto-category if user hasn't picked category manually
      if (!userPickedCategoryManually && !selectedCategoryId && (cachedCategoryRules?.length || 0) > 0) {
        const nextName = formatNameWithBrand(product.name || "", selectedBrandName, product.brand || "", 100);
        const matched = matchCategoryByName(nextName, cachedCategoryRules);
        if (matched?.categoryId) {
          selectedCategoryId = matched.categoryId;
          const found = (cachedCategories || []).find((c) => c.id === matched.categoryId);
          selectedCategoryName = found?.name || matched.categoryName || "";
          autoMatchedCategoryName = selectedCategoryName;
          syncCategoryInput();
          catHint.textContent = `Автоподбор: ${selectedCategoryName}`;
          syncBadges();
        }
      }

      if (triggerAutoSave && autoAdvance && brand?.id) {
        commitCurrentProductSave();
      }
    };

    const brandChipsWrap = document.createElement("div");
    brandChipsWrap.className = "mt-chips nbf-chips nbf-chips--brands";
    const paintBrandChips = () => {
      brandChipsWrap.replaceChildren();
      if (!recentBrands.length) {
        brandChipsWrap.hidden = true;
        return;
      }
      brandChipsWrap.hidden = false;
      for (const item of recentBrands) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mt-chip" + (item.id === selectedBrandId ? " is-active" : "");
        chip.textContent = item.name;
        chip.addEventListener("click", () => applyBrandSelection(item, { triggerAutoSave: true }));
        brandChipsWrap.append(chip);
      }
    };
    paintBrandChips();
    brandSection.append(brandChipsWrap);

    const brandInputRow = document.createElement("div");
    brandInputRow.className = "nbf-brand-input-row";

    const brandInput = document.createElement("input");
    brandInput.id = "nbf-brand-input";
    brandInput.type = "search";
    brandInput.className = "mt-input";
    brandInput.maxLength = 100;
    brandInput.autocomplete = "off";
    brandInput.placeholder = "Поиск бренда или синонима…";
    brandInput.value = selectedBrandName;

    const brandClearBtn = document.createElement("button");
    brandClearBtn.type = "button";
    brandClearBtn.className = "mt-btn mt-btn--ghost nbf-brand-clear";
    brandClearBtn.textContent = "×";
    brandClearBtn.title = "Очистить бренд";
    brandClearBtn.setAttribute("aria-label", "Очистить бренд");
    brandClearBtn.hidden = !selectedBrandId && !selectedBrandName;
    brandClearBtn.addEventListener("click", () => {
      applyBrandSelection(null, { triggerAutoSave: false });
      brandList.replaceChildren();
      brandCreator.reset();
      brandStatus.textContent = "Бренд очищен";
      brandInput.focus();
    });

    brandInputRow.append(brandInput, brandClearBtn);
    brandSection.append(brandInputRow);

    const brandStatus = document.createElement("p");
    brandStatus.className = "nbf-brand-status";
    brandSection.append(brandStatus);

    const brandList = document.createElement("div");
    brandList.className = "nbf-brand-list";
    brandSection.append(brandList);

    const brandCreator = createInlineBrandCreator({
      onCreated(brand) {
        brandList.replaceChildren();
        brandStatus.textContent = `Бренд «${brand.name}» создан.`;
        applyBrandSelection(brand, { triggerAutoSave: true });
      },
    });
    brandSection.append(brandCreator.triggerButton, brandCreator.panel);

    const runBrandSearch = async () => {
      brandSearchCtrl?.abort();
      const ctrl = new AbortController();
      brandSearchCtrl = ctrl;
      const q = brandInput.value.trim();
      brandStatus.textContent = "Ищем бренды в 1С…";
      try {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        const res = await fetch(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`, {
          cache: "no-store",
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]),
        });
        const payload = await res.json().catch(() => null);
        if (ctrl.signal.aborted) return;
        if (!res.ok) throw new Error(payload?.message || "Не удалось загрузить бренды.");
        const items = Array.isArray(payload?.items) ? payload.items : [];
        brandStatus.textContent = items.length ? `Найдено: ${items.length}` : "Бренды не найдены";
        brandList.replaceChildren();
        const frag = document.createDocumentFragment();
        for (const item of items.slice(0, 25)) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "nbf-brand-option" + (item.id === selectedBrandId ? " is-selected" : "");
          btn.textContent = item.name;
          btn.addEventListener("click", () => applyBrandSelection(item, { triggerAutoSave: true }));
          frag.append(btn);
        }
        brandList.append(frag);
        brandCreator.syncQuery(q, items);
      } catch (error) {
        if (ctrl.signal.aborted) return;
        brandStatus.textContent = error instanceof Error ? error.message : "Ошибка поиска брендов.";
        brandList.replaceChildren();
      }
    };

    brandInput.addEventListener("input", () => {
      window.clearTimeout(brandSearchTimer);
      brandSearchTimer = window.setTimeout(() => { void runBrandSearch(); }, 180);
    });
    brandInput.addEventListener("focus", () => {
      if (!brandList.childElementCount && brandInput.value.trim()) {
        void runBrandSearch();
      }
    });

    sheetBodyEl.append(brandSection);

    // Sticky Footer buttons
    const skipBtn = document.createElement("button");
    skipBtn.type = "button";
    skipBtn.className = "mt-btn mt-btn--secondary";
    skipBtn.textContent = "Пропустить";
    skipBtn.addEventListener("click", () => resumeScanning(product.barcode || ""));

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "mt-btn mt-btn--primary";
    saveBtn.textContent = "Сохранить и дальше";
    saveBtn.addEventListener("click", () => commitCurrentProductSave());

    sheetFooterEl.append(skipBtn, saveBtn);

    // If categories weren't loaded yet, load in background and refresh search list if focused
    if (!cachedCategories) {
      const ctrl = new AbortController();
      void loadCategories(AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]))
        .then(() => {
          if (currentProduct?.id === product.id && document.activeElement === catInput) {
            renderCategorySearchList(catInput.value);
          }
        })
        .catch(() => {});
    }
  };

  const openProductBySummary = async (summaryProduct, barcode) => {
    activeCardCtrl?.abort();
    const ctrl = new AbortController();
    activeCardCtrl = ctrl;
    const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(20_000)]);

    // Show quick loading state in sheet unless Stamp mode will auto-save
    if (!stamp.enabled) {
      openSheet("loading", "Загружаем товар…");
      sheetBodyEl.innerHTML = `<div class="nbf-loading"><div class="nbf-loading-title"></div><p class="nbf-loading-sub">Загружаем бренд и категорию из 1С…</p></div>`;
      sheetBodyEl.querySelector(".nbf-loading-title").textContent = summaryProduct.name || barcode;
      sheetFooterEl.replaceChildren();
    }

    try {
      const [card, categories, rules] = await Promise.all([
        fetchProductCard(summaryProduct.id, signal),
        loadCategories(signal).catch(() => cachedCategories || []),
        loadCategoryRules(signal).catch(() => cachedCategoryRules || []),
      ]);
      if (ctrl.signal.aborted || !active) return;

      const rawStock = summaryProduct?.statistics?.stockWithOrders ?? card?.stockWithOrders ?? card?.stock ?? null;
      const product = {
        id: summaryProduct.id,
        name: card?.name || summaryProduct.name || "",
        article: card?.article ?? "",
        brandId: card?.brandId || null,
        brand: card?.brand || "",
        categoryId: card?.categoryId || "",
        category: card?.category || "",
        stockWithOrders: typeof rawStock === "number" && Number.isFinite(rawStock) ? rawStock : null,
        stockUnit: summaryProduct?.statistics?.unit || card?.unit || "",
        barcode,
      };

      // Handle Stamp mode
      if (stamp.enabled && (stamp.brandId || stamp.categoryId)) {
        const hasDifferentBrand = Boolean(
          stamp.brandId && product.brandId && product.brandId !== stamp.brandId,
        );
        if (stamp.onlyEmptyBrand && hasDifferentBrand) {
          playScanErrorSound();
          vibrate([60, 40, 60]);
          renderProductEditor(product, {
            warningText: `У товара уже указан бренд «${product.brand}» (штамп: «${stamp.brandName}»). Проверьте и выберите вручную.`,
          });
          return;
        }

        const nextBrandId = stamp.brandId || product.brandId || null;
        const nextBrandName = stamp.brandId ? stamp.brandName : product.brand;
        let nextCategoryId = stamp.categoryId || product.categoryId || null;
        let nextCategoryName = stamp.categoryId ? stamp.categoryName : product.category;

        if (!nextCategoryId && rules.length) {
          const matched = matchCategoryByName(product.name, rules);
          if (matched?.categoryId) {
            nextCategoryId = matched.categoryId;
            const found = categories.find((c) => c.id === matched.categoryId);
            nextCategoryName = found?.name || matched.categoryName || "";
          }
        }

        const nextName = formatNameWithBrand(product.name, nextBrandName, product.brand, 100);
        const summaryLabel = [nextBrandName, nextCategoryName].filter(Boolean).join(" · ") || "Штамп";

        playScanSuccessSound(true);
        vibrate(25);
        resumeScanning(barcode);

        enqueueProductSave({
          productId: product.id,
          productName: product.name,
          barcode,
          payload: {
            name: nextName,
            article: product.article,
            brandId: nextBrandId,
            categoryId: nextCategoryId,
            applyNameToReplacements: false,
          },
          prevSnapshot: {
            name: product.name,
            article: product.article,
            brandId: product.brandId,
            categoryId: product.categoryId || null,
            applyNameToReplacements: false,
          },
          summaryLabel,
        });
        return;
      }

      renderProductEditor(product);
    } catch (error) {
      if (ctrl.signal.aborted || !active) return;
      playScanErrorSound();
      vibrate([80, 40, 80]);
      showToast(error instanceof Error ? error.message : "Не удалось загрузить карточку товара.", { tone: "error" });
      resumeScanning(barcode);
    }
  };

  const renderChoicesSheet = (products, barcode) => {
    openSheet("choices", `Найдено товаров: ${products.length}`);
    sheetBodyEl.replaceChildren();
    sheetFooterEl.replaceChildren();

    const hint = document.createElement("p");
    hint.className = "nbf-stamp-info";
    hint.textContent = `По коду «${barcode}» найдено ${products.length} поз. Выберите нужный товар:`;
    sheetBodyEl.append(hint);

    const list = document.createElement("div");
    list.className = "nbf-choices-list";
    for (const product of products) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "nbf-choice-btn";

      const titleSpan = document.createElement("span");
      titleSpan.className = "nbf-choice-btn__name";
      titleSpan.textContent = [product.name, product.characteristicName].filter(Boolean).join(" · ");

      const stockQty = product.statistics?.stockWithOrders;
      const hasStock = typeof stockQty === "number" && Number.isFinite(stockQty);
      const stockBadge = document.createElement("span");
      stockBadge.className = `mt-badge nbf-choice-btn__stock ${hasStock && stockQty > 0 ? "mt-badge--success" : "mt-badge--neutral"}`;
      stockBadge.textContent = formatStockLabel(stockQty, product.statistics?.unit);

      btn.append(titleSpan, stockBadge);
      btn.addEventListener("click", () => {
        void openProductBySummary(product, barcode);
      });
      list.append(btn);
    }
    sheetBodyEl.append(list);

    const skipBtn = document.createElement("button");
    skipBtn.type = "button";
    skipBtn.className = "mt-btn mt-btn--secondary";
    skipBtn.textContent = "Пропустить";
    skipBtn.addEventListener("click", () => resumeScanning(barcode));
    sheetFooterEl.append(skipBtn);
  };

  const handleScannedBarcode = async (rawBarcode) => {
    const barcode = String(rawBarcode ?? "").trim();
    if (!barcode || !active) return;

    // Anti-duplicate cooldown
    if (barcode === lastHandledBarcode && Date.now() - lastHandledAt < SAME_BARCODE_COOLDOWN_MS) {
      scannerHandle?.setFeedback("Отведите камеру от предыдущего штрихкода…");
      return;
    }

    scannerHandle?.pause();
    playScanSuccessSound(false);
    vibrate(20);
    scannerHandle?.setFeedback(`Ищем штрихкод ${barcode} в 1С…`);

    activeLookupCtrl?.abort();
    const ctrl = new AbortController();
    activeLookupCtrl = ctrl;

    try {
      const lookup = await lookupBarcodeIn1C(barcode, AbortSignal.any([ctrl.signal, AbortSignal.timeout(35_000)]));
      if (ctrl.signal.aborted || !active) return;

      if (lookup.status === "found" && Array.isArray(lookup.products) && lookup.products.length === 1) {
        await openProductBySummary(lookup.products[0], barcode);
      } else if (lookup.status === "found" && Array.isArray(lookup.products) && lookup.products.length > 1) {
        renderChoicesSheet(lookup.products, barcode);
      } else if (lookup.status === "not_found") {
        playScanErrorSound();
        vibrate([80, 40, 80]);
        showToast(`Штрихкод ${barcode} не найден в 1С`, { tone: "error", durationMs: 3200 });
        resumeScanning(barcode);
      } else {
        throw new Error(lookup.status === "expired" ? "1С не ответила вовремя." : "Ошибка поиска товара в 1С.");
      }
    } catch (error) {
      if (ctrl.signal.aborted || !active) return;
      playScanErrorSound();
      vibrate([80, 40, 80]);
      showToast(error instanceof Error ? error.message : "Ошибка поиска в 1С.", { tone: "error", durationMs: 3800 });
      resumeScanning(barcode);
    }
  };

  const openStampSheet = () => {
    openSheet("stamp", "Режим «Штамп» (полка)");
    sheetBodyEl.replaceChildren();
    sheetFooterEl.replaceChildren();

    let draftBrandId = stamp.brandId;
    let draftBrandName = stamp.brandName;
    let draftCategoryId = stamp.categoryId || "";
    let draftCategoryName = stamp.categoryName || "";
    let draftOnlyEmpty = stamp.onlyEmptyBrand;

    const info = document.createElement("p");
    info.className = "nbf-stamp-info";
    info.textContent = "Закрепите бренд и/или категорию — дальше просто сканируйте детали подряд без касания экрана.";
    sheetBodyEl.append(info);

    // Brand selector for stamp
    const brandSection = document.createElement("div");
    brandSection.className = "nbf-section";
    const brandLabel = document.createElement("label");
    brandLabel.className = "nbf-section-label";
    brandLabel.htmlFor = "nbf-stamp-brand";
    brandLabel.textContent = "Закрепить бренд";
    brandSection.append(brandLabel);

    const chipsWrap = document.createElement("div");
    chipsWrap.className = "mt-chips nbf-chips";
    const paintStampChips = () => {
      chipsWrap.replaceChildren();
      for (const item of recentBrands) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mt-chip" + (item.id === draftBrandId ? " is-active" : "");
        chip.textContent = item.name;
        chip.addEventListener("click", () => {
          draftBrandId = item.id;
          draftBrandName = item.name;
          brandInput.value = item.name;
          paintStampChips();
        });
        chipsWrap.append(chip);
      }
      chipsWrap.hidden = recentBrands.length === 0;
    };
    paintStampChips();
    brandSection.append(chipsWrap);

    const brandInputRow = document.createElement("div");
    brandInputRow.className = "nbf-brand-input-row";
    const brandInput = document.createElement("input");
    brandInput.id = "nbf-stamp-brand";
    brandInput.type = "search";
    brandInput.className = "mt-input";
    brandInput.placeholder = "Начните вводить бренд…";
    brandInput.value = draftBrandName;

    const brandClear = document.createElement("button");
    brandClear.type = "button";
    brandClear.className = "mt-btn mt-btn--ghost nbf-brand-clear";
    brandClear.textContent = "×";
    brandClear.addEventListener("click", () => {
      draftBrandId = null;
      draftBrandName = "";
      brandInput.value = "";
      brandList.replaceChildren();
      paintStampChips();
    });
    brandInputRow.append(brandInput, brandClear);
    brandSection.append(brandInputRow);

    const brandList = document.createElement("div");
    brandList.className = "nbf-brand-list";
    brandSection.append(brandList);

    brandInput.addEventListener("input", () => {
      window.clearTimeout(stampBrandTimer);
      stampBrandTimer = window.setTimeout(async () => {
        stampBrandCtrl?.abort();
        const ctrl = new AbortController();
        stampBrandCtrl = ctrl;
        const q = brandInput.value.trim();
        try {
          const params = new URLSearchParams();
          if (q) params.set("q", q);
          const res = await fetch(`/api/nomenclature/brands${params.size ? `?${params}` : ""}`, {
            cache: "no-store",
            signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]),
          });
          const payload = await res.json().catch(() => null);
          if (ctrl.signal.aborted || !res.ok) return;
          const items = Array.isArray(payload?.items) ? payload.items : [];
          brandList.replaceChildren();
          for (const item of items.slice(0, 15)) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "nbf-brand-option" + (item.id === draftBrandId ? " is-selected" : "");
            btn.textContent = item.name;
            btn.addEventListener("click", () => {
              draftBrandId = item.id;
              draftBrandName = item.name;
              brandInput.value = item.name;
              brandList.replaceChildren();
              paintStampChips();
            });
            brandList.append(btn);
          }
        } catch { /* Ignore */ }
      }, 180);
    });
    sheetBodyEl.append(brandSection);

    // Category selector for stamp (searchable input + recent chips, same UX as brand)
    const catSection = document.createElement("div");
    catSection.className = "nbf-section";
    const catLabel = document.createElement("label");
    catLabel.className = "nbf-section-label";
    catLabel.htmlFor = "nbf-stamp-category";
    catLabel.textContent = "Закрепить категорию (необязательно)";

    const stampCatChips = document.createElement("div");
    stampCatChips.className = "mt-chips nbf-chips";
    const paintStampCatChips = () => {
      stampCatChips.replaceChildren();
      for (const item of recentCategories) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "mt-chip" + (item.id === draftCategoryId ? " is-active" : "");
        chip.textContent = item.name;
        chip.addEventListener("click", () => {
          draftCategoryId = item.id;
          draftCategoryName = item.name;
          catInput.value = item.name;
          catList.replaceChildren();
          paintStampCatChips();
        });
        stampCatChips.append(chip);
      }
      stampCatChips.hidden = recentCategories.length === 0;
    };
    paintStampCatChips();

    const catInputRow = document.createElement("div");
    catInputRow.className = "nbf-brand-input-row";
    const catInput = document.createElement("input");
    catInput.id = "nbf-stamp-category";
    catInput.type = "search";
    catInput.className = "mt-input";
    catInput.placeholder = "Поиск категории…";
    catInput.value = draftCategoryName;

    const catClear = document.createElement("button");
    catClear.type = "button";
    catClear.className = "mt-btn mt-btn--ghost nbf-brand-clear";
    catClear.textContent = "×";
    catClear.addEventListener("click", () => {
      draftCategoryId = "";
      draftCategoryName = "";
      catInput.value = "";
      catList.replaceChildren();
      paintStampCatChips();
    });
    catInputRow.append(catInput, catClear);

    const catList = document.createElement("div");
    catList.className = "nbf-brand-list";
    const renderStampCatList = (rawQuery) => {
      const items = filterCategoriesByQuery(cachedCategories || [], rawQuery);
      catList.replaceChildren();
      for (const item of items.slice(0, 15)) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "nbf-brand-option" + (item.id === draftCategoryId ? " is-selected" : "");
        btn.textContent = item.name;
        btn.addEventListener("click", () => {
          draftCategoryId = item.id;
          draftCategoryName = item.name;
          catInput.value = item.name;
          catList.replaceChildren();
          paintStampCatChips();
        });
        catList.append(btn);
      }
    };
    catInput.addEventListener("input", () => renderStampCatList(catInput.value));
    catInput.addEventListener("focus", () => {
      const q = catInput.value.trim();
      renderStampCatList(q === draftCategoryName ? "" : q);
    });

    catSection.append(catLabel, stampCatChips, catInputRow, catList);
    sheetBodyEl.append(catSection);

    // Only-empty-brand checkbox
    const guardLabel = document.createElement("label");
    guardLabel.className = "nbf-checkbox-row";
    const guardCb = document.createElement("input");
    guardCb.type = "checkbox";
    guardCb.checked = draftOnlyEmpty;
    guardCb.addEventListener("change", () => { draftOnlyEmpty = guardCb.checked; });
    const guardText = document.createElement("span");
    guardText.textContent = "Не перезаписывать молча, если бренд уже указан";
    guardLabel.append(guardCb, guardText);
    sheetBodyEl.append(guardLabel);

    const disableBtn = document.createElement("button");
    disableBtn.type = "button";
    disableBtn.className = "mt-btn mt-btn--secondary";
    disableBtn.textContent = stamp.enabled ? "Снять штамп" : "Отмена";
    disableBtn.addEventListener("click", () => {
      if (stamp.enabled) {
        stamp.enabled = false;
        renderHud();
      }
      resumeScanning();
    });

    const enableBtn = document.createElement("button");
    enableBtn.type = "button";
    enableBtn.className = "mt-btn mt-btn--primary";
    enableBtn.textContent = "Включить штамп";
    enableBtn.addEventListener("click", () => {
      if (!draftBrandId && !draftCategoryId) {
        showToast("Выберите бренд или категорию для штампа.", { tone: "error", durationMs: 2500 });
        return;
      }
      stamp = {
        enabled: true,
        brandId: draftBrandId || null,
        brandName: draftBrandName || "",
        categoryId: draftCategoryId || null,
        categoryName: draftCategoryName || "",
        onlyEmptyBrand: draftOnlyEmpty,
      };
      if (stamp.brandId) recentBrands = pushRecentItem(RECENT_BRANDS_KEY, { id: stamp.brandId, name: stamp.brandName }, MAX_RECENT_BRANDS);
      if (stamp.categoryId) recentCategories = pushRecentItem(RECENT_CATEGORIES_KEY, { id: stamp.categoryId, name: stamp.categoryName }, MAX_RECENT_CATEGORIES);
      renderHud();
      resumeScanning();
    });

    sheetFooterEl.append(disableBtn, enableBtn);
  };

  const openErrorsSheet = () => {
    openSheet("errors", `Ошибки сохранения (${failedSaves.length})`);
    sheetBodyEl.replaceChildren();
    sheetFooterEl.replaceChildren();

    if (!failedSaves.length) {
      const ok = document.createElement("p");
      ok.className = "nbf-stamp-info";
      ok.textContent = "Все изменения успешно сохранены в 1С.";
      sheetBodyEl.append(ok);
    } else {
      const list = document.createElement("div");
      list.className = "nbf-errors-list";
      for (const item of [...failedSaves]) {
        const row = document.createElement("div");
        row.className = "nbf-error-row";
        const info = document.createElement("div");
        info.className = "nbf-error-row__info";
        const name = document.createElement("strong");
        name.textContent = item.productName;
        const desc = document.createElement("small");
        desc.textContent = `${item.summaryLabel} — ${item.errorMessage}`;
        info.append(name, desc);

        const actions = document.createElement("div");
        actions.className = "nbf-error-row__actions";
        const retryOne = document.createElement("button");
        retryOne.type = "button";
        retryOne.className = "mt-btn mt-btn--primary";
        retryOne.textContent = "Повторить";
        retryOne.addEventListener("click", () => {
          failedSaves = failedSaves.filter((e) => e.id !== item.id);
          renderHud();
          enqueueProductSave(item);
          openErrorsSheet();
        });
        const dropOne = document.createElement("button");
        dropOne.type = "button";
        dropOne.className = "mt-btn mt-btn--ghost";
        dropOne.textContent = "×";
        dropOne.setAttribute("aria-label", "Убрать из списка");
        dropOne.addEventListener("click", () => {
          failedSaves = failedSaves.filter((e) => e.id !== item.id);
          renderHud();
          openErrorsSheet();
        });
        actions.append(retryOne, dropOne);
        row.append(info, actions);
        list.append(row);
      }
      sheetBodyEl.append(list);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "mt-btn mt-btn--secondary";
    closeBtn.textContent = "К камере";
    closeBtn.addEventListener("click", () => resumeScanning());
    sheetFooterEl.append(closeBtn);

    if (failedSaves.length > 0) {
      const retryAll = document.createElement("button");
      retryAll.type = "button";
      retryAll.className = "mt-btn mt-btn--primary";
      retryAll.textContent = "Повторить все";
      retryAll.addEventListener("click", () => {
        const batch = [...failedSaves];
        failedSaves = [];
        renderHud();
        for (const item of batch) enqueueProductSave(item);
        resumeScanning();
      });
      sheetFooterEl.append(retryAll);
    }
  };

  const openManualBarcodeSheet = () => {
    openSheet("manual", "Ввод штрихкода вручную", { immediate: true });
    sheetBodyEl.replaceChildren();
    sheetFooterEl.replaceChildren();

    const hint = document.createElement("p");
    hint.className = "nbf-stamp-info";
    hint.textContent = "Введите штрихкод полностью или последние 4 цифры — если совпадений несколько, выберите нужный товар.";

    const form = document.createElement("form");
    form.className = "nbf-manual-form";
    const input = document.createElement("input");
    input.id = "nbf-manual-barcode-input";
    input.type = "text";
    input.inputMode = "numeric";
    input.enterKeyHint = "search";
    input.maxLength = 200;
    input.className = "mt-input";
    input.placeholder = "Штрихкод или посл. 4 цифры…";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.required = true;
    form.append(input);
    sheetBodyEl.append(hint, form);

    const submitBarcode = () => {
      const val = input.value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
      if (!val) {
        input.focus();
        return;
      }
      if (val.length < 4) {
        showToast("Введите штрихкод полностью или минимум 4 последние цифры.", { tone: "error", durationMs: 2800 });
        input.focus();
        return;
      }
      input.blur();
      lastHandledBarcode = "";
      void handleScannedBarcode(val);
    };

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submitBarcode();
    });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "mt-btn mt-btn--secondary";
    cancelBtn.textContent = "К камере";
    cancelBtn.addEventListener("click", () => resumeScanning());

    const findBtn = document.createElement("button");
    findBtn.type = "button";
    findBtn.className = "mt-btn mt-btn--primary";
    findBtn.textContent = "Найти товар";
    findBtn.addEventListener("click", submitBarcode);

    sheetFooterEl.append(cancelBtn, findBtn);
    // Synchronous focus inside user click gesture so iOS Safari / Android Chrome open the soft keyboard
    input.focus();
  };

  const attachSwipeDownGesture = () => {
    let startY = 0;
    let startTime = 0;
    let currentDy = 0;
    let dragging = false;

    const onStart = (clientY, target) => {
      if (sheetMode === "closed") return;
      // Allow dragging from drag handle/header anytime, or from body only when scrolled to top
      const inHeader = Boolean(target?.closest?.(".nbf-sheet__head"));
      const bodyAtTop = !sheetBodyEl || sheetBodyEl.scrollTop <= 0;
      if (!inHeader && !bodyAtTop) return;
      // Don't hijack select/input taps
      if (!inHeader && target?.closest?.("input, select, textarea, button")) return;
      startY = clientY;
      startTime = Date.now();
      currentDy = 0;
      dragging = true;
    };

    const onMove = (clientY, event) => {
      if (!dragging) return;
      const dy = clientY - startY;
      if (dy <= 0) {
        currentDy = 0;
        sheetEl.style.transform = "";
        return;
      }
      currentDy = dy;
      sheetEl.classList.add("is-dragging");
      sheetEl.style.transform = `translateY(${dy}px)`;
      if (event.cancelable) event.preventDefault();
    };

    const onEnd = () => {
      if (!dragging) return;
      dragging = false;
      sheetEl.classList.remove("is-dragging");
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = currentDy / elapsed;
      if (currentDy > 72 || (currentDy > 28 && velocity > 0.45)) {
        resumeScanning(currentProduct?.barcode || "");
      } else {
        sheetEl.style.transform = "";
      }
      currentDy = 0;
    };

    sheetEl.addEventListener("touchstart", (e) => {
      if (e.touches.length === 1) onStart(e.touches[0].clientY, e.target);
    }, { passive: true });
    sheetEl.addEventListener("touchmove", (e) => {
      if (dragging && e.touches.length === 1) onMove(e.touches[0].clientY, e);
    }, { passive: false });
    sheetEl.addEventListener("touchend", onEnd, { passive: true });
    sheetEl.addEventListener("touchcancel", onEnd, { passive: true });

    // Mouse/pointer fallback on the drag handle
    sheetDragEl.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") return;
      onStart(e.clientY, sheetDragEl);
      sheetDragEl.setPointerCapture?.(e.pointerId);
    });
    sheetDragEl.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || !dragging) return;
      onMove(e.clientY, e);
    });
    sheetDragEl.addEventListener("pointerup", (e) => {
      if (e.pointerType === "touch") return;
      onEnd();
    });
  };

  const ensureOverlay = (stage) => {
    if (overlay && overlay.isConnected) return overlay;
    overlay = document.createElement("div");
    overlay.id = "nbf-overlay";
    overlay.className = "nbf-overlay";
    overlay.innerHTML = `
      <div class="nbf-hud" role="region" aria-label="Панель поточного сканирования">
        <span class="nbf-pill nbf-pill--counter" id="nbf-counter">Готово: 0</span>
        <button type="button" class="nbf-pill nbf-pill--error" id="nbf-errors-btn" hidden>⚠ Ошибки: 0</button>
        <button type="button" class="nbf-pill nbf-pill--stamp" id="nbf-stamp-btn" aria-pressed="false">Штамп</button>
        <button type="button" class="nbf-pill nbf-pill--manual" id="nbf-manual-btn" title="Ввести штрихкод вручную" aria-label="Ввести штрихкод вручную">⌨</button>
      </div>
      <div class="nbf-toast" id="nbf-toast" role="status" aria-live="polite" hidden>
        <span class="nbf-toast__text" id="nbf-toast-text"></span>
        <button type="button" class="nbf-toast__undo" id="nbf-toast-undo" hidden>Отменить</button>
      </div>
      <div class="nbf-backdrop" id="nbf-backdrop" hidden></div>
      <section class="nbf-sheet" id="nbf-sheet" aria-label="Бренд и категория товара" hidden>
        <header class="nbf-sheet__head" id="nbf-sheet-drag">
          <div class="nbf-sheet__handle" aria-hidden="true"></div>
          <div class="nbf-sheet__head-row">
            <h3 class="nbf-sheet__title" id="nbf-sheet-title">Бренд и категория</h3>
            <button type="button" class="nbf-auto-toggle" id="nbf-auto-toggle" aria-pressed="true" title="Автоматически сохранять и возвращать камеру при выборе бренда">Автопереход</button>
          </div>
        </header>
        <div class="nbf-sheet__body" id="nbf-sheet-body"></div>
        <footer class="nbf-sheet__footer" id="nbf-sheet-footer"></footer>
      </section>
    `;
    stage.append(overlay);

    hudCounterEl = overlay.querySelector("#nbf-counter");
    hudErrorBtn = overlay.querySelector("#nbf-errors-btn");
    hudStampBtn = overlay.querySelector("#nbf-stamp-btn");
    hudManualBtn = overlay.querySelector("#nbf-manual-btn");
    toastEl = overlay.querySelector("#nbf-toast");
    toastTextEl = overlay.querySelector("#nbf-toast-text");
    toastUndoBtn = overlay.querySelector("#nbf-toast-undo");
    backdropEl = overlay.querySelector("#nbf-backdrop");
    sheetEl = overlay.querySelector("#nbf-sheet");
    sheetDragEl = overlay.querySelector("#nbf-sheet-drag");
    sheetBodyEl = overlay.querySelector("#nbf-sheet-body");
    sheetFooterEl = overlay.querySelector("#nbf-sheet-footer");
    sheetTitleEl = overlay.querySelector("#nbf-sheet-title");
    autoToggleBtn = overlay.querySelector("#nbf-auto-toggle");

    hudStampBtn.addEventListener("click", () => openStampSheet());
    hudErrorBtn.addEventListener("click", () => openErrorsSheet());
    hudManualBtn.addEventListener("click", () => openManualBarcodeSheet());
    backdropEl.addEventListener("click", () => resumeScanning(currentProduct?.barcode || ""));
    toastUndoBtn.addEventListener("click", () => {
      const fn = currentUndoAction;
      toastEl.hidden = true;
      currentUndoAction = null;
      fn?.();
    });
    autoToggleBtn.addEventListener("click", () => {
      autoAdvance = !autoAdvance;
      writeAutoAdvance(autoAdvance);
      autoToggleBtn.setAttribute("aria-pressed", String(autoAdvance));
      autoToggleBtn.classList.toggle("is-active", autoAdvance);
      const hint = sheetBodyEl?.querySelector(".nbf-section:last-of-type .nbf-section-hint");
      if (hint) {
        hint.textContent = autoAdvance ? "Тап по бренду → сразу сохранит" : "Выберите бренд и нажмите «Сохранить»";
      }
    });

    attachSwipeDownGesture();
    if (window.visualViewport && !overlay._vvSync) {
      const syncViewportBottom = () => {
        if (!sheetEl || !overlay?.isConnected) return;
        const vv = window.visualViewport;
        const kbOffset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
        sheetEl.style.bottom = kbOffset > 0 ? `${kbOffset}px` : "";
      };
      overlay._vvSync = syncViewportBottom;
      window.visualViewport.addEventListener("resize", syncViewportBottom);
      window.visualViewport.addEventListener("scroll", syncViewportBottom);
    }
    return overlay;
  };

  const cleanupOverlay = () => {
    active = false;
    scannerHandle = null;
    activeLookupCtrl?.abort();
    activeCardCtrl?.abort();
    brandSearchCtrl?.abort();
    stampBrandCtrl?.abort();
    window.clearTimeout(brandSearchTimer);
    window.clearTimeout(stampBrandTimer);
    window.clearTimeout(toastTimer);
    if (overlay) {
      if (overlay._vvSync && window.visualViewport) {
        window.visualViewport.removeEventListener("resize", overlay._vvSync);
        window.visualViewport.removeEventListener("scroll", overlay._vvSync);
      }
      overlay.remove();
      overlay = null;
    }
  };

  const open = ({ skipCamera = false } = {}) => {
    if (!canQuickEditNomenclature()) return;
    if (active) return;
    savedCount = 0;
    failedSaves = [];
    lastHandledBarcode = "";
    lastHandledAt = 0;

    // Preload categories & rules in background immediately
    void loadCategories(AbortSignal.timeout(15_000)).catch(() => {});
    void loadCategoryRules(AbortSignal.timeout(15_000)).catch(() => {});

    void openBarcodeScanner({
      continuous: true,
      skipCamera,
      allowManualOnCameraError: true,
      title: "Поток: бренды",
      hint: "Сканируйте штрихкод — камера не выключится",
      isActive: () => (isSectionActive ? isSectionActive() : true),
      canReturnFocus: () => (isSectionActive ? isSectionActive() : true),
      returnFocusTo: triggerBtn,
      onOpen: (handle) => {
        active = true;
        scannerHandle = handle;
        ensureOverlay(handle.stage);
        renderHud();
      },
      onResult: (barcode) => {
        void handleScannedBarcode(barcode);
      },
      onStop: () => {
        cleanupOverlay();
      },
    });
  };

  triggerBtn.addEventListener("click", () => open());

  // Allow programmatic test/HID injection when flow is open
  document.addEventListener("aggregator-brand-flow-scan", (event) => {
    const code = event?.detail?.barcode;
    if (active && code) void handleScannedBarcode(code);
  });

  return {
    open,
    close: () => scannerHandle?.stop(),
    isOpen: () => active,
    handleBarcode: (barcode) => {
      if (active) void handleScannedBarcode(barcode);
    },
  };
}
