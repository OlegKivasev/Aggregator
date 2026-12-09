import { openSearchStream } from "./search-stream.js";
import { compareDeliveryDates, formatPrice } from "./result-formatting.js";
import { compareSupplierPriority } from "./supplier-priorities.js";
import { createWarningBadgeElement, matchProductWarnings } from "./product-warnings.js";

const SUPPLIER_LABELS = {
  "part-kom": "PartKOM",
  armtek: "Armtek",
  rossko: "Rossko",
  stparts: "STParts",
  "forum-auto": "Forum Auto",
  autopiter: "Автопитер",
  "motor-detal": "МоторДеталь",
  motordetal: "МоторДеталь",
  mladov: "Младов",
};

const compactKey = (value) =>
  String(value || "").toUpperCase().replace(/Ё/g, "Е").replace(/[^0-9A-ZА-Я]+/g, "");

const brandKeysForMatch = (brand, synonyms = "") => {
  const keys = new Set();
  const main = compactKey(brand);
  if (main) keys.add(main);
  for (const part of String(synonyms || "").split(/[,;\n]+/)) {
    const k = compactKey(part);
    if (k) keys.add(k);
  }
  return keys;
};

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const btn = (label, onClick, className = "") => {
  const node = el("button", label, className);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
};

export function canUseMiniPricing() {
  const auth = window.aggregatorAuthState;
  if (auth && auth.enabled) {
    if (auth.user?.isAdmin) return true;
    return Array.isArray(auth.user?.permissions) && auth.user.permissions.includes("markup");
  }
  const tab = document.getElementById("markup-function-tab");
  return !tab || !tab.hidden;
}

export function openFullPricing(article, { onBeforeOpen } = {}) {
  const trimmed = String(article || "").trim();
  if (!trimmed) return;
  if (typeof onBeforeOpen === "function") onBeforeOpen();
  const tab = document.getElementById("markup-function-tab");
  if (tab && !tab.hidden) tab.click();
  document.dispatchEvent(new CustomEvent("aggregator-pricing-search", { detail: trimmed }));
}

/**
 * Единый компонент внутренней мини-проценки (docs/mini-pricing-ui.md).
 * Используется везде, где проценка встраивается внутрь карточки, модального окна или формы.
 */
export function createMiniPricingPanel(options = {}) {
  const {
    article: initialArticle = "",
    brand: initialBrand = "",
    brandSynonyms: initialSynonyms = "",
    onSelectPrice = null,
    onClose = null,
    onBeforeOpenFull = null,
    autoStart = true,
    maxOffers = 6,
    signal = null,
  } = options;

  let currentBrand = String(initialBrand || "").trim();
  let brandKeys = brandKeysForMatch(currentBrand, initialSynonyms);
  let stream = null;
  let allOffers = [];
  let filterByBrand = brandKeys.size > 0;
  let searchDone = false;
  let destroyed = false;

  const panel = el("section", undefined, "mini-pricing");
  panel.setAttribute("aria-label", "Быстрая проценка");

  const head = el("div", undefined, "mini-pricing__head");
  const artInput = el("input", undefined, "mini-pricing__input");
  artInput.type = "text";
  artInput.maxLength = 60;
  artInput.value = String(initialArticle || "").trim();
  artInput.placeholder = "Артикул для проценки";
  artInput.setAttribute("aria-label", "Артикул для быстрой проценки");

  const runBtn = btn("Найти", () => startSearch(), "product-card-action mini-pricing__run");
  const openFullBtn = btn("В Проценку", () => {
    stop();
    openFullPricing(artInput.value.trim() || initialArticle, { onBeforeOpen: onBeforeOpenFull });
  }, "product-card-action mini-pricing__open-full");
  openFullBtn.title = "Открыть полную проценку во вкладке «Проценка»";

  const headActions = el("div", undefined, "mini-pricing__head-actions");
  headActions.append(runBtn, openFullBtn);
  if (typeof onClose === "function") {
    const closeBtn = btn("×", () => {
      stop();
      onClose();
    }, "product-card-action mini-pricing__close");
    closeBtn.title = "Скрыть мини-проценку";
    closeBtn.setAttribute("aria-label", "Скрыть мини-проценку");
    headActions.append(closeBtn);
  }
  head.append(artInput, headActions);

  const statusLine = el("p", "", "product-card-muted mini-pricing__status");
  const filterRow = el("div", undefined, "mini-pricing__filters");
  const resultsHost = el("div", undefined, "mini-pricing__results");
  panel.append(head, statusLine, filterRow, resultsHost);

  const stop = () => {
    if (stream) {
      try { stream.close(); } catch { /* ignore */ }
      stream = null;
    }
    runBtn.disabled = false;
  };

  const paintOffers = (done = searchDone) => {
    if (destroyed) return;
    const matching = brandKeys.size
      ? allOffers.filter((item) => brandKeys.has(compactKey(item.brand)))
      : allOffers;
    const activeList = filterByBrand && brandKeys.size ? matching : allOffers;
    const sorted = [...activeList].sort((a, b) =>
      (a.price - b.price) || compareDeliveryDates(a, b) || compareSupplierPriority(a, b));

    filterRow.replaceChildren();
    if (brandKeys.size && allOffers.length > 0) {
      filterRow.append(btn(
        filterByBrand
          ? `Бренд ${currentBrand} (${matching.length}) — показать все (${allOffers.length})`
          : `Все бренды (${allOffers.length}) — только ${currentBrand} (${matching.length})`,
        () => {
          filterByBrand = !filterByBrand;
          paintOffers(done);
        },
        "product-card-link mini-pricing__brand-toggle",
      ));
    }

    resultsHost.replaceChildren();
    if (!sorted.length) {
      if (done) {
        resultsHost.append(el(
          "p",
          filterByBrand && allOffers.length > 0
            ? `Предложений по бренду «${currentBrand}» нет. Переключите на «показать все», чтобы увидеть аналоги.`
            : "Предложений у поставщиков не найдено.",
          "product-card-muted mini-pricing__empty",
        ));
      }
      return;
    }

    const minOffer = sorted[0];
    const midOffer = sorted[Math.floor(sorted.length / 2)];
    const summary = el("div", undefined, "mini-pricing__summary");
    const statsWrap = el("div", undefined, "mini-pricing__stats");
    statsWrap.append(
      el("span", `Мин. ${formatPrice(minOffer.price)}`, "mini-pricing__stat mini-pricing__stat--min"),
      el("span", `Медиана ${formatPrice(midOffer.price)}`, "mini-pricing__stat"),
      el("span", `Предложений: ${sorted.length}`, "mini-pricing__stat"),
    );
    summary.append(statsWrap);
    if (typeof onSelectPrice === "function") {
      summary.append(btn(
        `Взять мин. (${formatPrice(minOffer.price)})`,
        () => onSelectPrice(minOffer.price, minOffer),
        "product-card-action product-card-picker-add mini-pricing__take-min",
      ));
    }
    resultsHost.append(summary);

    const list = el("div", undefined, "mini-pricing__list");
    for (const offer of sorted.slice(0, maxOffers)) {
      const warnings = matchProductWarnings(offer);
      const line = el("div", undefined, warnings.length ? "mini-pricing__offer mini-pricing__offer--warning" : "mini-pricing__offer");
      const info = el("div", undefined, "mini-pricing__offer-info");
      const topRow = el("div", undefined, "mini-pricing__offer-top");
      const brandArt = [offer.brand || "без бренда", offer.article].filter(Boolean).join(" · ");
      topRow.append(
        el("strong", formatPrice(offer.price), "mini-pricing__offer-price"),
        el("span", brandArt, "mini-pricing__offer-brand"),
      );
      const metaParts = [
        SUPPLIER_LABELS[offer.supplier] || offer.supplier,
        offer.warehouse,
        offer.quantity != null ? `${offer.quantity} шт.` : "",
      ].filter(Boolean);
      const metaRow = el("span", metaParts.join(" · "), "product-card-muted mini-pricing__offer-meta");
      info.append(topRow, metaRow);
      if (warnings.length) {
        const warnEl = createWarningBadgeElement(warnings, { inline: true });
        if (warnEl) info.append(warnEl);
      }
      line.append(info);
      if (typeof onSelectPrice === "function") {
        line.append(btn("Подставить", () => onSelectPrice(offer.price, offer), "product-card-action mini-pricing__apply"));
      }
      list.append(line);
    }
    resultsHost.append(list);
  };

  const startSearch = (nextArticle, nextBrand, nextSynonyms) => {
    if (destroyed) return;
    if (nextArticle !== undefined) artInput.value = String(nextArticle || "").trim();
    if (nextBrand !== undefined || nextSynonyms !== undefined) {
      if (nextBrand !== undefined) currentBrand = String(nextBrand || "").trim();
      brandKeys = brandKeysForMatch(currentBrand, nextSynonyms ?? "");
      filterByBrand = brandKeys.size > 0;
    }
    stop();
    const article = artInput.value.trim();
    if (!article) {
      statusLine.textContent = "Введите артикул для поиска цен.";
      resultsHost.replaceChildren();
      filterRow.replaceChildren();
      return;
    }
    allOffers = [];
    searchDone = false;
    resultsHost.replaceChildren();
    filterRow.replaceChildren();
    statusLine.textContent = `Ищем предложения по «${article}»…`;
    runBtn.disabled = true;

    const params = new URLSearchParams({ stream: "once", article });
    const currentStream = openSearchStream(`/api/search?${params.toString()}`);
    stream = currentStream;

    currentStream.onmessage = (event) => {
      if (stream !== currentStream || destroyed || signal?.aborted) return;
      let payload;
      try { payload = JSON.parse(event.data); } catch { return; }
      if (payload.type === "result" && payload.result && Number.isFinite(payload.result.price) && payload.result.price > 0) {
        allOffers.push(payload.result);
        paintOffers(false);
      } else if (payload.type === "search_completed") {
        searchDone = true;
        stop();
        statusLine.textContent = allOffers.length
          ? `Проценка завершена, найдено предложений: ${allOffers.length}.`
          : "Проценка завершена: предложений не найдено.";
        paintOffers(true);
      } else if (payload.type === "fatal_error") {
        searchDone = true;
        stop();
        statusLine.textContent = payload.message || "Не удалось выполнить проценку.";
      }
    };
    currentStream.onerror = () => {
      if (stream !== currentStream || destroyed || signal?.aborted) return;
      searchDone = true;
      stop();
      statusLine.textContent = allOffers.length
        ? `Соединение прервано, получено предложений: ${allOffers.length}.`
        : "Не удалось выполнить проценку.";
      paintOffers(true);
    };
  };

  artInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      startSearch();
    }
  });

  const onWarningsChanged = () => {
    if (!destroyed && allOffers.length) paintOffers(searchDone);
  };
  document.addEventListener("aggregator-product-warnings-changed", onWarningsChanged);

  const destroy = () => {
    destroyed = true;
    stop();
    document.removeEventListener("aggregator-product-warnings-changed", onWarningsChanged);
  };
  if (signal) {
    if (signal.aborted) destroy();
    else signal.addEventListener("abort", destroy, { once: true });
  }

  if (autoStart && artInput.value.trim()) {
    startSearch();
  }

  return {
    element: panel,
    input: artInput,
    start: startSearch,
    stop,
    destroy,
  };
}
