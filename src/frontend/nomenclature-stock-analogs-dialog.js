import { openSearchStream } from "./search-stream.js";
import { compactStockText, pricingStockKey } from "./pricing-stock-key.js";
import { createCartToast } from "./cart-toast.js";
import { copyText, svgIcon, ICONS } from "./onec-ui-kit.js?v=dg-kit-23";
import { canQuickEditNomenclature, openQuickEditProductDialog } from "./nomenclature-quick-edit-dialog.js";

const STOCK_BATCH_SIZE = 64;
const MAX_LINK_ITEMS = 50;
const qtyFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });

export function canCheckStockAnalogs() {
  const auth = window.aggregatorAuthState;
  if (auth && auth.enabled) {
    const user = auth.user;
    if (!user) return false;
    if (user.isAdmin) return true;
    const perms = Array.isArray(user.permissions) ? user.permissions : [];
    return perms.includes("markup") && perms.includes("nomenclature");
  }
  const tab = document.getElementById("markup-function-tab");
  return !tab || !tab.hidden;
}

const wordTokens = (value) =>
  String(value || "")
    .toLocaleLowerCase("ru-RU")
    .replaceAll("ё", "е")
    .split(/[^a-zа-я0-9]+/u)
    .filter((token) => token.length >= 3);

export function matchSupplierBrands(sourceBrand, discoveredBrands) {
  const cleanSource = String(sourceBrand || "").trim();
  const sourceKey = compactStockText(cleanSource);
  if (!sourceKey || !Array.isArray(discoveredBrands) || !discoveredBrands.length) return [];

  const exact = [];
  for (const brand of discoveredBrands) {
    if (compactStockText(brand) === sourceKey) exact.push(brand);
  }
  if (exact.length) return exact;

  const sourceTokens = new Set(wordTokens(cleanSource));
  if (!sourceTokens.size) return [];
  const tokenMatches = [];
  for (const brand of discoveredBrands) {
    const tokens = wordTokens(brand);
    if (tokens.some((token) => sourceTokens.has(token))) tokenMatches.push(brand);
  }
  return tokenMatches;
}

export function buildInterchangeabilityPrompt(source, candidates) {
  const sourceName = String(source?.name || "").trim() || "—";
  const sourceBrand = String(source?.brand || "").trim() || "не указан";
  const sourceArticle = String(source?.article || "").trim() || "—";

  const lines = [
    "Проверь взаимозаменяемость товаров и артикулов с исходной деталью.",
    "",
    "Перед тем как отвечать, тщательно подумай и проверь кросс-номера, геометрические размеры, характеристики, тип крепления/резьбы и применяемость каждого артикула.",
    "Отвечай «100% ДА — взаимозаменяем» ТОЛЬКО если ты на 100 процентов уверен в полной взаимозаменяемости детали. Если есть хотя бы малейшие сомнения, неточные данные или детали отличаются хотя бы по одному параметру — отвечай «НЕТ» или «НЕ УВЕРЕН» и кратко укажи причину. Не гадай и не придумывай совпадения.",
    "",
    "Исходный товар (оригинал):",
    `- Бренд: ${sourceBrand}`,
    `- Артикул: ${sourceArticle}`,
    `- Наименование: ${sourceName}`,
    "",
    "Кандидаты в аналоги (есть на складе):",
  ];

  candidates.forEach((item, idx) => {
    const num = Number.isInteger(item.displayNumber) ? item.displayNumber : idx + 1;
    const brand = String(item.brand || "").trim() || "без бренда";
    const article = String(item.article || "").trim() || "без артикула";
    const name = String(item.name || "").trim() || "—";
    const stockNote = item.kind === "original"
      ? `на складе: ${qtyFormatter.format(item.quantity)} шт.`
      : `есть замена на складе: ${qtyFormatter.format(item.quantity)} шт.`;
    lines.push(`${num}. ${brand} | ${article} | ${name} (${stockNote})`);
  });

  lines.push(
    "",
    "Формат ответа:",
    "По каждому номеру из списка укажи:",
    "- Номер, бренд и артикул",
    "- Вердикт: «100% ДА — взаимозаменяем» / «НЕТ — не взаимозаменяем» / «НЕ УВЕРЕН»",
    "- Краткое обоснование (размеры, характеристики или отличия)",
    "В конце выведи короткий итог: какие номера из списка можно объединять во взаимозаменяемые.",
  );

  return lines.join("\n");
}

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

let singletonController = null;

function createDialogController() {
  const showToast = createCartToast(document.body);

  const dialog = document.createElement("dialog");
  dialog.className = "stock-analogs-dialog";
  dialog.id = "nomenclature-stock-analogs-dialog";
  dialog.setAttribute("aria-labelledby", "stock-analogs-title");

  const shell = el("div", undefined, "stock-analogs");

  // Header
  const header = el("header", undefined, "stock-analogs__header");
  const titleWrap = el("div", undefined, "stock-analogs__title-wrap");
  const titleEl = el("h2", "Аналоги на складе", "stock-analogs__title");
  titleEl.id = "stock-analogs-title";
  const subtitleEl = el("p", "Проценка → поиск аналогов → наличие на складе 1С", "stock-analogs__subtitle");
  titleWrap.append(titleEl, subtitleEl);

  const closeBtn = el("button", undefined, "stock-analogs__close dg-btn dg-btn--icon-only");
  closeBtn.type = "button";
  closeBtn.title = "Закрыть";
  closeBtn.setAttribute("aria-label", "Закрыть окно проверки аналогов");
  closeBtn.append(svgIcon(ICONS.close, "dg-icon"));
  header.append(titleWrap, closeBtn);

  // Source item card
  const sourceSection = el("section", undefined, "stock-analogs__source");
  sourceSection.setAttribute("aria-label", "Исходный товар");
  const sourceCaption = el("div", "Исходный товар", "stock-analogs__section-label");
  const sourceMain = el("div", undefined, "stock-analogs__source-main");
  const sourceMeta = el("div", undefined, "stock-analogs__source-meta");
  const sourceBrandEl = el("span", "", "stock-analogs__brand");
  const sourceArticleEl = el("span", "", "stock-analogs__article");
  sourceMeta.append(sourceBrandEl, sourceArticleEl);
  const sourceNameEl = el("div", "", "stock-analogs__source-name");
  sourceMain.append(sourceMeta, sourceNameEl);

  // Pipeline progress strip
  const progressBar = el("div", undefined, "stock-analogs__progress");
  progressBar.setAttribute("role", "status");
  progressBar.setAttribute("aria-live", "polite");
  const spinnerEl = el("span", undefined, "stock-analogs__spinner");
  spinnerEl.setAttribute("aria-hidden", "true");
  const statusTextEl = el("span", "", "stock-analogs__status-text");
  const retryBtn = el("button", "Повторить", "dg-btn stock-analogs__retry");
  retryBtn.type = "button";
  retryBtn.hidden = true;
  progressBar.append(spinnerEl, statusTextEl, retryBtn);

  // Brand picker (shown if suppliers returned multiple brands or brand switching is useful)
  const brandBar = el("div", undefined, "stock-analogs__brands");
  brandBar.hidden = true;
  const brandBarLabel = el("span", "Бренд для поиска аналогов:", "stock-analogs__brands-label");
  const brandChipsHost = el("div", undefined, "stock-analogs__brand-chips");
  brandBar.append(brandBarLabel, brandChipsHost);

  sourceSection.append(sourceCaption, sourceMain, progressBar, brandBar);

  // List controls bar
  const listHeader = el("div", undefined, "stock-analogs__list-head");
  listHeader.hidden = true;
  const selectAllLabel = el("label", undefined, "stock-analogs__select-all");
  const selectAllInput = document.createElement("input");
  selectAllInput.type = "checkbox";
  selectAllInput.id = "stock-analogs-select-all";
  const selectAllText = el("span", "Выбрать все новые");
  selectAllLabel.append(selectAllInput, selectAllText);
  const countsEl = el("span", "", "stock-analogs__counts");
  listHeader.append(selectAllLabel, countsEl);

  // Analogs list body
  const body = el("div", undefined, "stock-analogs__body");
  const listEl = el("ol", undefined, "stock-analogs__list");
  listEl.id = "stock-analogs-list";
  const emptyEl = el("div", "", "stock-analogs__empty");
  emptyEl.hidden = true;
  const errorEl = el("p", "", "stock-analogs__error");
  errorEl.setAttribute("role", "alert");
  errorEl.hidden = true;
  body.append(errorEl, emptyEl, listEl);

  // Footer
  const footer = el("footer", undefined, "stock-analogs__footer");
  const chainLabel = el("label", undefined, "stock-analogs__chain");
  const chainInput = document.createElement("input");
  chainInput.type = "checkbox";
  chainInput.id = "stock-analogs-chain";
  chainInput.checked = true;
  const chainText = el("span", "Объединить замены по цепочке");
  chainLabel.append(chainInput, chainText);

  const actions = el("div", undefined, "stock-analogs__actions");

  const copyPromptBtn = el("button", undefined, "dg-btn stock-analogs__prompt-btn");
  copyPromptBtn.type = "button";
  copyPromptBtn.id = "stock-analogs-copy-prompt";
  copyPromptBtn.disabled = true;
  const copyPromptLabel = el("span", "Скопировать промпт для ИИ");
  copyPromptBtn.append(svgIcon(ICONS.copy, "dg-icon"), copyPromptLabel);

  const linkBtn = el("button", undefined, "dg-btn dg-btn--primary stock-analogs__link-btn");
  linkBtn.type = "button";
  linkBtn.id = "stock-analogs-link-btn";
  linkBtn.disabled = true;
  const linkBtnLabel = el("span", "Сделать взаимозаменяемыми");
  linkBtn.append(svgIcon(ICONS.checkCircle, "dg-icon"), linkBtnLabel);

  actions.append(copyPromptBtn, linkBtn);
  footer.append(chainLabel, actions);

  shell.append(header, sourceSection, listHeader, body, footer);
  dialog.append(shell);
  document.body.append(dialog);

  // Mutable session state
  let sessionId = 0;
  let abortController = null;
  let activeStreams = new Set();
  let batchTimer = null;
  let pendingStockPairs = new Map();
  let checkedStockKeys = new Set();
  let inFlightStockBatches = 0;
  let matchesById = new Map();
  let selectedIds = new Set();
  let orderedRows = [];
  let sourceProduct = null;
  let canLinkCurrent = true;
  let onLinkedCurrent = null;
  let onOpenProductCurrent = null;
  let openerTrigger = null;
  let linking = false;
  let promptCopiedTimer = null;
  let step1OffersCount = 0;
  let analogPairsCount = 0;
  let discoveredBrands = [];
  let activeSearchBrands = [];
  let searchingPhase = "idle"; // idle | pricing | brands | analogs | awaiting_brand | done | error

  const cleanupStreams = () => {
    if (batchTimer !== null) {
      clearTimeout(batchTimer);
      batchTimer = null;
    }
    for (const stream of activeStreams) {
      try { stream.close(); } catch { /* ignore */ }
    }
    activeStreams.clear();
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
  };

  const setError = (message) => {
    errorEl.textContent = message || "";
    errorEl.hidden = !message;
  };

  const setStatus = (text, busy = false, showRetry = false) => {
    statusTextEl.textContent = text;
    spinnerEl.hidden = !busy;
    retryBtn.hidden = !showRetry;
  };

  const paintSourceHeader = () => {
    const brand = String(sourceProduct?.brand || "").trim();
    const article = String(sourceProduct?.article || "").trim();
    const name = String(sourceProduct?.name || "").trim();
    sourceBrandEl.textContent = brand || "Без бренда";
    sourceBrandEl.classList.toggle("is-empty", !brand);
    sourceArticleEl.textContent = article || "Без артикула";
    sourceNameEl.textContent = name || "—";
    if (canQuickEditNomenclature() && sourceProduct?.id) {
      sourceMain.dataset.quickEditable = "1";
      sourceMain.title = "F2 — быстро переименовать товар";
    } else {
      delete sourceMain.dataset.quickEditable;
      sourceMain.removeAttribute("title");
    }
  };

  const renderBrandChips = () => {
    if (!discoveredBrands.length) {
      brandBar.hidden = true;
      brandChipsHost.replaceChildren();
      return;
    }
    const activeSet = new Set(activeSearchBrands.map((b) => compactStockText(b)));
    const showBar = searchingPhase === "awaiting_brand"
      || discoveredBrands.length > 1
      || (discoveredBrands.length === 1 && activeSearchBrands.length > 0 && !activeSet.has(compactStockText(discoveredBrands[0])));
    brandBar.hidden = !showBar;
    if (!showBar) return;

    brandBarLabel.textContent = searchingPhase === "awaiting_brand"
      ? "Выберите бренд для поиска аналогов:"
      : "Бренды поставщиков (переключить):";
    const frag = document.createDocumentFragment();
    for (const brand of discoveredBrands) {
      const chip = el("button", brand, "stock-analogs__brand-chip");
      chip.type = "button";
      chip.dataset.brand = brand;
      const isActive = activeSet.has(compactStockText(brand));
      chip.classList.toggle("is-active", isActive);
      chip.setAttribute("aria-pressed", String(isActive));
      frag.append(chip);
    }
    brandChipsHost.replaceChildren(frag);
  };

  const sortMatches = () => {
    const list = [...matchesById.values()];
    list.sort((a, b) => {
      if (a.alreadyLinked !== b.alreadyLinked) return a.alreadyLinked ? 1 : -1;
      if (a.kind !== b.kind) return a.kind === "original" ? -1 : 1;
      if (b.quantity !== a.quantity) return b.quantity - a.quantity;
      const brandCmp = (a.brand || "").localeCompare(b.brand || "", "ru", { sensitivity: "base" });
      if (brandCmp !== 0) return brandCmp;
      return (a.article || "").localeCompare(b.article || "", "ru", { sensitivity: "base" });
    });
    orderedRows = list.map((item, idx) => ({ ...item, displayNumber: idx + 1 }));
    return orderedRows;
  };

  const getPromptTargets = () => {
    if (!orderedRows.length) return [];
    if (selectedIds.size > 0) {
      return orderedRows.filter((row) => selectedIds.has(row.id));
    }
    const unlinked = orderedRows.filter((row) => !row.alreadyLinked);
    return unlinked.length ? unlinked : orderedRows;
  };

  const syncControls = () => {
    const total = orderedRows.length;
    const unlinked = orderedRows.filter((row) => !row.alreadyLinked);
    const linked = total - unlinked.length;
    const selectedCount = [...selectedIds].filter((id) => {
      const item = matchesById.get(id);
      return item && !item.alreadyLinked;
    }).length;

    listHeader.hidden = total === 0;
    selectAllLabel.hidden = unlinked.length === 0 || !canLinkCurrent;
    selectAllText.textContent = unlinked.length ? `Выбрать все новые (${unlinked.length})` : "Все аналоги уже связаны";
    selectAllInput.disabled = linking || unlinked.length === 0;
    selectAllInput.checked = unlinked.length > 0 && selectedCount === unlinked.length;
    selectAllInput.indeterminate = selectedCount > 0 && selectedCount < unlinked.length;

    countsEl.textContent = total
      ? `На складе: ${total}${linked ? ` · уже связаны: ${linked}` : ""}${selectedCount ? ` · выбрано: ${selectedCount}` : ""}`
      : "";

    const promptTargets = getPromptTargets();
    copyPromptBtn.disabled = promptTargets.length === 0;
    if (!promptCopiedTimer) {
      copyPromptLabel.textContent = promptTargets.length
        ? `Скопировать промпт для ИИ (${promptTargets.length})`
        : "Скопировать промпт для ИИ";
    }

    const canSubmitLink = canLinkCurrent && !linking && selectedCount > 0 && (selectedCount + 1) <= MAX_LINK_ITEMS && Boolean(sourceProduct?.id);
    linkBtn.hidden = !canLinkCurrent;
    chainLabel.hidden = !canLinkCurrent;
    chainInput.disabled = linking;
    linkBtn.disabled = !canSubmitLink;
    linkBtnLabel.textContent = linking
      ? "Сохраняем связи…"
      : selectedCount > 0
        ? `Сделать взаимозаменяемыми (${selectedCount})`
        : "Сделать взаимозаменяемыми";
  };

  const renderList = () => {
    const rows = sortMatches();
    const frag = document.createDocumentFragment();
    const quickEditable = canQuickEditNomenclature();
    for (const item of rows) {
      const li = el("li", undefined, `stock-analogs__row${item.alreadyLinked ? " is-linked" : ""}${selectedIds.has(item.id) ? " is-selected" : ""}`);
      li.dataset.productId = item.id;
      li.dataset.stockKind = item.kind;
      if (quickEditable) li.title = "F2 — быстро переименовать товар";

      const checkWrap = el("label", undefined, "stock-analogs__row-main");
      if (!item.alreadyLinked && canLinkCurrent) {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "stock-analogs__checkbox";
        cb.value = item.id;
        cb.checked = selectedIds.has(item.id);
        cb.disabled = linking;
        cb.setAttribute("aria-label", `Выбрать ${item.brand} ${item.article} ${item.name}`);
        checkWrap.append(cb);
      } else {
        const spacer = el("span", "", "stock-analogs__check-spacer");
        spacer.setAttribute("aria-hidden", "true");
        checkWrap.append(spacer);
      }

      const numEl = el("span", String(item.displayNumber), "stock-analogs__num");
      checkWrap.append(numEl);

      const info = el("span", undefined, "stock-analogs__info");
      const topLine = el("span", undefined, "stock-analogs__info-top");
      const brandEl = el("span", item.brand || "Без бренда", "stock-analogs__row-brand");
      const articleEl = el("span", item.article || "—", "stock-analogs__row-article");
      topLine.append(brandEl, articleEl);
      const nameEl = el("span", item.name, "stock-analogs__row-name");
      info.append(topLine, nameEl);
      checkWrap.append(info);

      const badges = el("div", undefined, "stock-analogs__badges");
      const stockText = item.kind === "original"
        ? `На складе · ${qtyFormatter.format(item.quantity)} шт.`
        : `Есть замена · ${qtyFormatter.format(item.quantity)} шт.`;
      const stockBadge = el("span", stockText, `stock-analogs__badge stock-analogs__badge--${item.kind}`);
      badges.append(stockBadge);
      if (item.alreadyLinked) {
        badges.append(el("span", "Уже связан", "stock-analogs__badge stock-analogs__badge--linked"));
      }

      const openCardBtn = el("button", undefined, "stock-analogs__open-card dg-btn dg-btn--icon-only");
      openCardBtn.type = "button";
      openCardBtn.dataset.openCardId = item.id;
      openCardBtn.title = "Открыть карточку товара в 1С";
      openCardBtn.setAttribute("aria-label", `Открыть карточку товара ${item.name}`);
      openCardBtn.append(svgIcon(ICONS.externalLink, "dg-icon"));

      li.append(checkWrap, badges, openCardBtn);
      frag.append(li);
    }
    listEl.replaceChildren(frag);

    if (rows.length > 0) {
      emptyEl.hidden = true;
    } else if (searchingPhase === "done") {
      emptyEl.textContent = analogPairsCount > 0
        ? `Проверено аналогов: ${analogPairsCount}. Ни одного аналога сейчас нет на складе 1С.`
        : "Поставщики не вернули аналоги по этому артикулу и бренду.";
      emptyEl.hidden = false;
    } else if (searchingPhase === "awaiting_brand") {
      emptyEl.textContent = "У товара не указан бренд в 1С, а поставщики нашли несколько брендов. Выберите нужный бренд выше.";
      emptyEl.hidden = false;
    } else {
      emptyEl.hidden = true;
    }

    syncControls();
  };

  const finishIfComplete = (currentSession) => {
    if (currentSession !== sessionId) return;
    if (searchingPhase !== "analogs") return;
    if (activeStreams.size > 0 || pendingStockPairs.size > 0 || inFlightStockBatches > 0) return;

    searchingPhase = "done";
    const total = matchesById.size;
    const unlinked = [...matchesById.values()].filter((m) => !m.alreadyLinked).length;
    const linked = total - unlinked;
    if (total > 0) {
      setStatus(
        `Готово · проверено аналогов: ${analogPairsCount} · найдено на складе: ${total} (новых: ${unlinked}${linked ? `, уже связаны: ${linked}` : ""})`,
        false,
        true,
      );
    } else {
      setStatus(`Готово · проверено аналогов: ${analogPairsCount} · на складе не найдено`, false, true);
    }
    renderList();
  };

  const scheduleStockFlush = (currentSession) => {
    if (currentSession !== sessionId) return;
    if (batchTimer !== null || inFlightStockBatches > 0 || !pendingStockPairs.size) return;
    batchTimer = setTimeout(() => {
      batchTimer = null;
      void flushStockBatch(currentSession);
    }, 50);
  };

  const flushStockBatch = async (currentSession) => {
    if (currentSession !== sessionId || !abortController) return;
    if (!pendingStockPairs.size) {
      finishIfComplete(currentSession);
      return;
    }
    const items = [];
    for (const [key, pair] of pendingStockPairs) {
      pendingStockPairs.delete(key);
      items.push(pair);
      if (items.length === STOCK_BATCH_SIZE) break;
    }
    inFlightStockBatches += 1;
    try {
      const response = await fetch("/api/nomenclature/replacements/stock-analogs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(sourceProduct?.id ? { sourceProductId: sourceProduct.id } : {}),
          items,
        }),
        signal: abortController.signal,
      });
      const payload = await response.json().catch(() => null);
      if (currentSession !== sessionId) return;
      if (!response.ok) {
        const msg = typeof payload?.message === "string"
          ? payload.message
          : "Не удалось проверить наличие аналогов на складе 1С.";
        setError(msg);
        pendingStockPairs.clear();
        return;
      }
      const returned = Array.isArray(payload?.items) ? payload.items : [];
      let changed = false;
      for (const item of returned) {
        if (!item?.id || item.id === sourceProduct?.id) continue;
        const prev = matchesById.get(item.id);
        if (!prev || (prev.kind === "replacement" && item.kind === "original")) {
          matchesById.set(item.id, item);
          changed = true;
        }
      }
      if (changed) renderList();
    } catch (error) {
      if (currentSession !== sessionId || error?.name === "AbortError") return;
      setError("Не удалось проверить наличие аналогов на складе 1С.");
      pendingStockPairs.clear();
    } finally {
      inFlightStockBatches = Math.max(0, inFlightStockBatches - 1);
      if (currentSession === sessionId) {
        if (pendingStockPairs.size) scheduleStockFlush(currentSession);
        else finishIfComplete(currentSession);
      }
    }
  };

  const enqueueAnalogCandidate = (offer, currentSession) => {
    const article = typeof offer?.article === "string" ? offer.article.trim() : "";
    const brand = typeof offer?.brand === "string" ? offer.brand.trim() : "";
    if (!compactStockText(article) || article.length > 100 || brand.length > 150
      || /[\u0000-\u001f\u007f-\u009f]/u.test(article + brand)) return;
    const key = pricingStockKey(article, brand);
    if (checkedStockKeys.has(key)) return;
    checkedStockKeys.add(key);
    analogPairsCount += 1;
    pendingStockPairs.set(key, { article, brand });
    scheduleStockFlush(currentSession);
  };

  const startAnalogStreams = (brands, extraAnalogs, currentSession) => {
    if (currentSession !== sessionId) return;
    const cleanBrands = [...new Set(brands.map((b) => String(b || "").trim()).filter(Boolean))];
    activeSearchBrands = cleanBrands;
    searchingPhase = "analogs";
    matchesById.clear();
    selectedIds.clear();
    pendingStockPairs.clear();
    checkedStockKeys.clear();
    analogPairsCount = 0;
    setError("");
    emptyEl.hidden = true;
    renderBrandChips();
    renderList();

    for (const offer of extraAnalogs) {
      enqueueAnalogCandidate(offer, currentSession);
    }

    if (!cleanBrands.length) {
      finishIfComplete(currentSession);
      return;
    }

    setStatus(`2/3 · Поиск аналогов (${cleanBrands.join(", ")}) и проверка склада 1С…`, true, false);

    for (const brand of cleanBrands) {
      const params = new URLSearchParams({
        stream: "once",
        mode: "analogs",
        article: sourceProduct.article,
        brand,
      });
      const stream = openSearchStream(`/api/search?${params.toString()}`);
      activeStreams.add(stream);

      const closeStream = () => {
        try { stream.close(); } catch { /* ignore */ }
        activeStreams.delete(stream);
        if (currentSession !== sessionId) return;
        if (activeStreams.size === 0) {
          if (pendingStockPairs.size > 0 || inFlightStockBatches > 0) {
            setStatus(`3/3 · Проверяем наличие на складе 1С (аналогов: ${analogPairsCount})…`, true, false);
          } else {
            finishIfComplete(currentSession);
          }
        }
      };

      stream.onmessage = (event) => {
        if (currentSession !== sessionId || !activeStreams.has(stream)) return;
        const payload = JSON.parse(event.data);
        if (payload.type === "result" && payload.result) {
          enqueueAnalogCandidate(payload.result, currentSession);
          setStatus(
            `2/3 · Поиск аналогов (${cleanBrands.join(", ")}): проверено ${analogPairsCount}, на складе ${matchesById.size}…`,
            true,
            false,
          );
          return;
        }
        if (payload.type === "search_completed" || payload.type === "fatal_error") {
          closeStream();
        }
      };

      stream.onerror = () => {
        if (currentSession !== sessionId || !activeStreams.has(stream)) return;
        closeStream();
      };
    }
  };

  const runBrandDiscoveryFallback = (currentSession, step1Analogs) => {
    if (currentSession !== sessionId) return;
    searchingPhase = "brands";
    setStatus(`1/3 · Определяем бренды по артикулу ${sourceProduct.article}…`, true, false);
    const params = new URLSearchParams({ stream: "once", mode: "brands", article: sourceProduct.article });
    const stream = openSearchStream(`/api/search?${params.toString()}`);
    activeStreams.add(stream);
    const found = new Map();

    const complete = () => {
      try { stream.close(); } catch { /* ignore */ }
      activeStreams.delete(stream);
      if (currentSession !== sessionId) return;
      discoveredBrands = [...found.values()].sort((a, b) => a.localeCompare(b, "ru", { sensitivity: "base" }));
      const matched = matchSupplierBrands(sourceProduct.brand, discoveredBrands);
      if (matched.length) {
        startAnalogStreams(matched, step1Analogs, currentSession);
      } else if (sourceProduct.brand) {
        startAnalogStreams([sourceProduct.brand], step1Analogs, currentSession);
      } else if (discoveredBrands.length === 1) {
        startAnalogStreams([discoveredBrands[0]], step1Analogs, currentSession);
      } else if (discoveredBrands.length > 1) {
        searchingPhase = "awaiting_brand";
        setStatus("Выберите бренд для поиска аналогов", false, false);
        renderBrandChips();
        renderList();
      } else {
        searchingPhase = "done";
        setStatus("Поставщики не нашли бренды по этому артикулу", false, true);
        renderBrandChips();
        renderList();
      }
    };

    stream.onmessage = (event) => {
      if (currentSession !== sessionId || !activeStreams.has(stream)) return;
      const payload = JSON.parse(event.data);
      if (payload.type === "brand_candidates" && Array.isArray(payload.brands)) {
        for (const raw of payload.brands) {
          const clean = typeof raw === "string" ? raw.trim() : "";
          const key = compactStockText(clean);
          if (key && !found.has(key)) found.set(key, clean);
        }
        return;
      }
      if (payload.type === "search_completed" || payload.type === "fatal_error") {
        complete();
      }
    };
    stream.onerror = () => {
      if (currentSession !== sessionId || !activeStreams.has(stream)) return;
      complete();
    };
  };

  const startPipeline = () => {
    cleanupStreams();
    sessionId += 1;
    const currentSession = sessionId;
    abortController = new AbortController();
    matchesById.clear();
    selectedIds.clear();
    orderedRows = [];
    pendingStockPairs.clear();
    checkedStockKeys.clear();
    inFlightStockBatches = 0;
    step1OffersCount = 0;
    analogPairsCount = 0;
    discoveredBrands = [];
    activeSearchBrands = [];
    setError("");
    emptyEl.hidden = true;
    brandBar.hidden = true;
    listEl.replaceChildren();
    syncControls();

    const article = String(sourceProduct?.article || "").trim();
    if (!article) {
      searchingPhase = "done";
      setStatus("У товара не указан артикул", false, false);
      emptyEl.textContent = "У этой карточки в 1С не заполнен артикул — проценку и поиск аналогов выполнить нельзя.";
      emptyEl.hidden = false;
      return;
    }

    searchingPhase = "pricing";
    setStatus(`1/3 · Проценка по артикулу ${article}…`, true, false);

    // If opened from nomenclature list without brand, fetch card preview in parallel (0 added latency).
    let brandPromise = Promise.resolve();
    if (!sourceProduct.brand && sourceProduct.id) {
      brandPromise = fetch(`/api/nomenclature/products/${encodeURIComponent(sourceProduct.id)}`, {
        cache: "no-store",
        signal: abortController.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((card) => {
          if (currentSession !== sessionId || !card) return;
          if (typeof card.brand === "string" && card.brand.trim()) {
            sourceProduct = { ...sourceProduct, brand: card.brand.trim() };
            paintSourceHeader();
          }
          if (card.canEditReplacements === false) {
            canLinkCurrent = false;
            syncControls();
          }
        })
        .catch(() => { /* continue with supplier brands */ });
    }

    const articleKey = compactStockText(article);
    const exactBrands = new Map();
    const allBrands = new Map();
    const step1Analogs = [];

    const stream = openSearchStream(`/api/search?${new URLSearchParams({ stream: "once", article }).toString()}`);
    activeStreams.add(stream);

    const completeStep1 = async () => {
      try { stream.close(); } catch { /* ignore */ }
      activeStreams.delete(stream);
      await brandPromise;
      if (currentSession !== sessionId) return;

      const sourceMap = exactBrands.size ? exactBrands : allBrands;
      discoveredBrands = [...sourceMap.values()].sort((a, b) => a.localeCompare(b, "ru", { sensitivity: "base" }));

      if (!discoveredBrands.length && !sourceProduct.brand) {
        runBrandDiscoveryFallback(currentSession, step1Analogs);
        return;
      }

      const matched = matchSupplierBrands(sourceProduct.brand, discoveredBrands);
      if (matched.length) {
        startAnalogStreams(matched, step1Analogs, currentSession);
      } else if (sourceProduct.brand) {
        startAnalogStreams([sourceProduct.brand], step1Analogs, currentSession);
      } else if (discoveredBrands.length === 1) {
        startAnalogStreams([discoveredBrands[0]], step1Analogs, currentSession);
      } else {
        searchingPhase = "awaiting_brand";
        setStatus("Выберите бренд для поиска аналогов", false, false);
        renderBrandChips();
        renderList();
      }
    };

    stream.onmessage = (event) => {
      if (currentSession !== sessionId || !activeStreams.has(stream)) return;
      const payload = JSON.parse(event.data);
      if (payload.type === "result" && payload.result) {
        const offer = payload.result;
        if (offer.isAnalog === true) {
          step1Analogs.push(offer);
          return;
        }
        step1OffersCount += 1;
        const offerBrand = typeof offer.brand === "string" ? offer.brand.trim() : "";
        const brandKey = compactStockText(offerBrand);
        if (brandKey) {
          if (!allBrands.has(brandKey)) allBrands.set(brandKey, offerBrand);
          if (compactStockText(offer.article || "") === articleKey && !exactBrands.has(brandKey)) {
            exactBrands.set(brandKey, offerBrand);
          }
        }
        setStatus(`1/3 · Проценка по артикулу ${article} (предложений: ${step1OffersCount})…`, true, false);
        return;
      }
      if (payload.type === "search_completed" || payload.type === "fatal_error") {
        void completeStep1();
      }
    };

    stream.onerror = () => {
      if (currentSession !== sessionId || !activeStreams.has(stream)) return;
      void completeStep1();
    };
  };

  // Delegated UI events
  brandChipsHost.addEventListener("click", (event) => {
    const chip = event.target.closest("button[data-brand]");
    if (!chip || linking) return;
    const brand = chip.dataset.brand;
    if (!brand) return;
    cleanupStreams();
    sessionId += 1;
    abortController = new AbortController();
    startAnalogStreams([brand], [], sessionId);
  });

  selectAllInput.addEventListener("change", () => {
    if (linking) return;
    const unlinked = orderedRows.filter((row) => !row.alreadyLinked);
    if (selectAllInput.checked) {
      for (const row of unlinked) selectedIds.add(row.id);
    } else {
      selectedIds.clear();
    }
    renderList();
  });

  listEl.addEventListener("change", (event) => {
    const cb = event.target.closest("input.stock-analogs__checkbox");
    if (!cb || linking) return;
    if (cb.checked) selectedIds.add(cb.value);
    else selectedIds.delete(cb.value);
    const li = cb.closest("li.stock-analogs__row");
    li?.classList.toggle("is-selected", cb.checked);
    syncControls();
  });

  listEl.addEventListener("click", (event) => {
    const openBtn = event.target.closest("button[data-open-card-id]");
    if (!openBtn) return;
    event.preventDefault();
    event.stopPropagation();
    const item = matchesById.get(openBtn.dataset.openCardId);
    if (!item) return;
    if (typeof onOpenProductCurrent === "function") {
      dialog.close();
      onOpenProductCurrent(item);
    } else {
      dialog.close();
      void import("./product-card.js?v=partial-import-6").then(({ openProductCard }) => {
        openProductCard({ id: item.id, name: item.name, article: item.article }, openerTrigger);
      });
    }
  });

  retryBtn.addEventListener("click", () => {
    if (!linking) startPipeline();
  });

  copyPromptBtn.addEventListener("click", async () => {
    const targets = getPromptTargets();
    if (!targets.length) return;
    const prompt = buildInterchangeabilityPrompt(sourceProduct, targets);
    const ok = await copyText(prompt);
    if (!ok) {
      showToast("Не удалось скопировать промпт в буфер обмена.", true);
      return;
    }
    if (promptCopiedTimer) clearTimeout(promptCopiedTimer);
    copyPromptLabel.textContent = "Промпт скопирован";
    copyPromptBtn.classList.add("is-copied");
    showToast(`Промпт для ИИ скопирован (кандидатов: ${targets.length}).`);
    promptCopiedTimer = setTimeout(() => {
      promptCopiedTimer = null;
      copyPromptBtn.classList.remove("is-copied");
      syncControls();
    }, 2200);
  });

  linkBtn.addEventListener("click", async () => {
    if (linking || !sourceProduct?.id) return;
    const idsToLink = [...selectedIds].filter((id) => {
      const item = matchesById.get(id);
      return item && !item.alreadyLinked;
    });
    if (!idsToLink.length) return;
    const productIds = [sourceProduct.id, ...idsToLink];
    if (productIds.length > MAX_LINK_ITEMS) {
      setError(`За один раз можно объединить не более ${MAX_LINK_ITEMS} товаров. Уменьшите количество выбранных аналогов.`);
      return;
    }

    linking = true;
    setError("");
    syncControls();
    try {
      const response = await fetch("/api/nomenclature/replacements/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productIds,
          chain: chainInput.checked,
        }),
        signal: AbortSignal.timeout(35_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось связать взаимозаменяемые товары.");
      }
      const linkedCount = Number.isSafeInteger(payload.linkedCount) ? payload.linkedCount : productIds.length;
      for (const id of idsToLink) {
        const item = matchesById.get(id);
        if (item) matchesById.set(id, { ...item, alreadyLinked: true });
        selectedIds.delete(id);
      }
      renderList();
      showToast(`Связано взаимозаменяемых товаров: ${linkedCount.toLocaleString("ru-RU")}${chainInput.checked ? " (по цепочке)" : ""}.`);
      document.dispatchEvent(new CustomEvent("aggregator-replacements-changed"));
      onLinkedCurrent?.(productIds, linkedCount);
    } catch (error) {
      setError(error?.name === "TimeoutError"
        ? "1С не ответила вовремя. Проверьте связи в 1С перед повтором."
        : error instanceof Error ? error.message : "Не удалось связать взаимозаменяемые товары.");
    } finally {
      linking = false;
      renderList();
    }
  });

  closeBtn.addEventListener("click", () => {
    if (!linking) dialog.close();
  });

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && !linking) dialog.close();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "F2" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!dialog.open || linking || !canQuickEditNomenclature()) return;
    if (document.querySelector(".nomenclature-quick-edit-dialog[open], .dg-confirm-dialog[open]")) return;
    const activeEl = document.activeElement;
    if (activeEl && activeEl.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]')) return;

    const hoveredRow = dialog.querySelector("li.stock-analogs__row[data-product-id]:hover");
    const hoveredSource = !hoveredRow && sourceProduct?.id && dialog.querySelector(".stock-analogs__source-main:hover");
    const focusedRow = !hoveredRow && !hoveredSource
      ? activeEl?.closest?.("li.stock-analogs__row[data-product-id]")
      : null;

    const targetRow = hoveredRow || focusedRow;
    if (targetRow) {
      const item = matchesById.get(targetRow.dataset.productId);
      if (!item) return;
      event.preventDefault();
      event.stopPropagation();
      openQuickEditProductDialog(
        { id: item.id, name: item.name, article: item.article, brand: item.brand },
        {
          onUpdated(updated) {
            const current = matchesById.get(item.id);
            if (!current || !updated) return;
            matchesById.set(item.id, {
              ...current,
              name: typeof updated.name === "string" ? updated.name : current.name,
              article: typeof updated.article === "string" ? updated.article : current.article,
              brand: typeof updated.brand === "string" ? updated.brand : current.brand,
            });
            renderList();
          },
        },
      );
      return;
    }

    if (hoveredSource) {
      event.preventDefault();
      event.stopPropagation();
      openQuickEditProductDialog(
        { id: sourceProduct.id, name: sourceProduct.name, article: sourceProduct.article, brand: sourceProduct.brand },
        {
          onUpdated(updated) {
            if (!sourceProduct || !updated || sourceProduct.id !== updated.id) return;
            sourceProduct = {
              ...sourceProduct,
              name: typeof updated.name === "string" ? updated.name : sourceProduct.name,
              article: typeof updated.article === "string" ? updated.article : sourceProduct.article,
              brand: typeof updated.brand === "string" ? updated.brand : sourceProduct.brand,
            };
            paintSourceHeader();
          },
        },
      );
    }
  });

  dialog.addEventListener("cancel", (event) => {
    if (linking) event.preventDefault();
  });

  dialog.addEventListener("close", () => {
    cleanupStreams();
    sessionId += 1;
    if (promptCopiedTimer) {
      clearTimeout(promptCopiedTimer);
      promptCopiedTimer = null;
      copyPromptBtn.classList.remove("is-copied");
    }
    const returnTo = openerTrigger;
    openerTrigger = null;
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
  });

  return {
    open(product, options = {}) {
      if (!product) return;
      sourceProduct = {
        id: String(product.id || "").trim(),
        name: String(product.name || "").trim(),
        article: String(product.article || "").trim(),
        brand: typeof product.brand === "string" ? product.brand.trim() : "",
      };
      canLinkCurrent = options.canLink !== false;
      onLinkedCurrent = typeof options.onLinked === "function" ? options.onLinked : null;
      onOpenProductCurrent = typeof options.onOpenProduct === "function" ? options.onOpenProduct : null;
      openerTrigger = options.trigger ?? document.activeElement;
      chainInput.checked = true;
      paintSourceHeader();
      if (!dialog.open) dialog.showModal();
      startPipeline();
    },
  };
}

export function openStockAnalogsDialog(product, options = {}) {
  if (!singletonController) singletonController = createDialogController();
  singletonController.open(product, options);
}
