import { stateButton } from "./documents.js";
import { catalogueUrl, productCardButton } from "./product-card.js?v=pcard-redesign-3";
import { productRowActions } from "./product-row-actions.js";

const numberFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const tableMoneyFmt = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFmt = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeZone: "UTC" });

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

export function formatShortDocDate(iso) {
  if (!iso || typeof iso !== "string") return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match) return `${match[3]}.${match[2]}.${match[1]}`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? dateFmt.format(new Date(parsed)) : iso;
}

export function formatShortDocNumber(fullNumber) {
  if (!fullNumber) return "";
  return fullNumber.match(/[\d\s]+$/)?.[0].replace(/\s/g, "").replace(/^0+(?=\d)/, "") || fullNumber;
}

function formatAddedAt(iso) {
  if (typeof iso !== "string") return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}` : "";
}

function sellerWithDate(row) {
  const seller = row.seller || "";
  const added = formatAddedAt(row.addedAt);
  if (!seller && !added) return "";
  if (!added) return seller;
  const fragment = document.createDocumentFragment();
  if (seller) {
    fragment.append(seller);
    fragment.append(el("span", " / ", "repair-order-added-sep"));
  }
  fragment.append(el("span", added, "repair-order-added-at"));
  return fragment;
}

export function formatDocumentLabel(docType, docNumber) {
  const shortNum = formatShortDocNumber(docNumber);
  if (docType === "workOrder") return shortNum ? `ЗН № ${shortNum}` : "Заказ-наряд";
  if (docType === "receipt") return shortNum ? `Чек № ${shortNum}` : "Чек ККМ";
  return shortNum ? `Заказ № ${shortNum}` : "Заказ покупателя";
}

export function formatDocumentFullTitle(docType, docNumber, dateIso) {
  const shortNum = formatShortDocNumber(docNumber);
  const dateText = formatShortDocDate(dateIso);
  const kind = docType === "workOrder" ? "Заказ-наряд" : docType === "receipt" ? "Чек ККМ" : "Заказ покупателя";
  return `${kind} ${shortNum || docNumber} от ${dateText}`;
}

const copyValueIcons = '<svg class="copy-value-btn__icon copy-value-btn__icon--copy" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.25" y="5.25" width="8.5" height="8.5" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.75 5.25V3.6A1.35 1.35 0 0 0 9.4 2.25H3.6A1.35 1.35 0 0 0 2.25 3.6v5.8A1.35 1.35 0 0 0 3.6 10.75h1.65" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg><svg class="copy-value-btn__icon copy-value-btn__icon--done" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.25 8.5 6.5 11.75 12.75 4.75" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

async function copyTextToClipboard(text, fallbackContainer) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* Fall back to a temporary textarea when Clipboard API is blocked. */ }
  }
  const host = fallbackContainer || document.body;
  const previousFocus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.className = "visually-hidden";
  host.append(field);
  field.select();
  field.setSelectionRange(0, text.length);
  let copied = false;
  try { copied = document.execCommand("copy"); }
  catch { copied = false; }
  finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
  return copied;
}

export function createCopyValueButton(value, { label = "", mono = true, fallbackContainer } = {}) {
  const text = String(value ?? "").trim();
  const btn = el("button", undefined, `copy-value-btn${mono ? " copy-value-btn--mono" : ""}`);
  btn.type = "button";
  btn.dataset.copyValue = text;
  btn.title = "Нажмите, чтобы скопировать";
  btn.setAttribute("aria-label", label ? `Скопировать ${label} ${text}` : `Скопировать ${text}`);
  const textSpan = el("span", text, "copy-value-btn__text");
  btn.append(textSpan);
  btn.insertAdjacentHTML("beforeend", copyValueIcons);
  let timer = null;
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!text) return;
    void copyTextToClipboard(text, fallbackContainer || btn.closest("dialog") || document.body).then((copied) => {
      if (!copied || !btn.isConnected) return;
      clearTimeout(timer);
      btn.classList.add("is-copied");
      timer = setTimeout(() => {
        btn.classList.remove("is-copied");
      }, 1600);
    });
  });
  return btn;
}

function normalizeSearchText(value) {
  return String(value ?? "").toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
}

function matchesLocalTerms(haystack, terms) {
  if (!terms.length) return true;
  const norm = normalizeSearchText(haystack);
  const compact = norm.replace(/[^0-9a-zа-я]/g, "");
  return terms.every((term) => norm.includes(term) || (term.length >= 2 && compact.includes(term.replace(/[^0-9a-zа-я]/g, ""))));
}

function sumTotals(rows) {
  let minor = 0;
  for (const row of rows) minor += Math.round((Number(row.total) || 0) * 100);
  return minor / 100;
}

function summarizePerformers(workRows) {
  const groups = new Map();
  for (const row of workRows) {
    const key = row.performer?.trim() || "";
    const entry = groups.get(key) ?? { key, label: key || "Не указан", count: 0, minor: 0 };
    entry.count += 1;
    entry.minor += Math.round((Number(row.total) || 0) * 100);
    groups.set(key, entry);
  }
  return [...groups.values()]
    .map((entry) => ({ ...entry, total: entry.minor / 100 }))
    .sort((a, b) => b.minor - a.minor || a.label.localeCompare(b.label, "ru-RU"));
}

/**
 * Shared Goods & Works panel renderer matching 1C `АС_ТоварыАвтомобиля`.
 * Used inside both the «Покупатели» section and the scoped Repair History modal.
 */
export function createCustomerHistoryPanel(container, {
  productPricing,
  onOpenDocument,
  onSelectContract,
  onServerSearch,
  onLoadMore,
  modalMode = false,
  showHeader = true,
} = {}) {
  container.classList.add("customer-history-panel");
  if (modalMode) container.classList.add("customer-history-panel--modal");

  let state = {
    data: null,
    activeTab: "goods", // "goods" | "works"
    dateSort: "desc", // "desc" (newest first) | "asc"
    localQuery: "",
    serverQuery: "",
    loading: false,
    loadingMore: false,
    error: "",
  };

  let debounceTimer = null;

  const root = el("div");
  const bar = el("div", undefined, "customer-history-bar");
  const scopeBox = el("div", undefined, "customer-history-scope");
  const scopeTitle = el("h3", "Товары и работы", "customer-history-scope__title");
  const scopePill = el("span", "", "customer-history-scope__pill");
  scopePill.hidden = true;
  scopeBox.append(scopeTitle, scopePill);
  bar.append(scopeBox);
  if (!showHeader) bar.hidden = true;

  const controls = el("div", undefined, "customer-history-controls");
  const tabsWrap = el("div", undefined, "customer-history-tabs");
  tabsWrap.setAttribute("role", "tablist");
  tabsWrap.setAttribute("aria-label", "Товары и работы");

  const goodsTab = el("button", undefined, "customer-history-tab");
  goodsTab.type = "button";
  goodsTab.setAttribute("role", "tab");
  goodsTab.dataset.historyTab = "goods";

  const worksTab = el("button", undefined, "customer-history-tab");
  worksTab.type = "button";
  worksTab.setAttribute("role", "tab");
  worksTab.dataset.historyTab = "works";
  tabsWrap.append(goodsTab, worksTab);

  const searchGroup = el("div", undefined, "customer-history-search-group");
  const searchWrap = el("div", undefined, "customers-search");
  searchWrap.innerHTML = `<svg class="customers-search__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="M13.5 13.5L17 17" stroke-linecap="round"/></svg>`;
  const searchInput = el("input");
  searchInput.type = "search";
  searchInput.autocomplete = "off";
  searchInput.setAttribute("enterkeyhint", "search");
  searchInput.placeholder = "Поиск по товарам, работам, артикулу, документу…";
  searchInput.setAttribute("aria-label", "Поиск по товарам и работам");
  const searchClear = el("button", "×", "customers-search__clear");
  searchClear.type = "button";
  searchClear.setAttribute("aria-label", "Очистить поиск");
  searchClear.hidden = true;
  searchWrap.append(searchInput, searchClear);

  searchGroup.append(searchWrap);
  controls.append(tabsWrap, searchGroup);

  const metaLine = el("div", undefined, "customer-history-meta");
  const statusEl = el("p", "", "customers-feedback");
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");
  statusEl.hidden = true;

  const makeSearchLoading = (title, isMore = false) => {
    const box = el("div", undefined, `search-loading nomenclature-loading customers-search-loading${isMore ? " customers-search-loading--more" : ""}`);
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    const content = el("div", undefined, "search-loading__content");
    const spinner = el("span", undefined, "search-loading__spinner");
    spinner.setAttribute("aria-hidden", "true");
    const labelWrap = el("div");
    labelWrap.append(el("strong", title));
    content.append(spinner, labelWrap);
    box.append(content);
    return box;
  };

  const tableHost = el("div");
  const loadingBox = makeSearchLoading("Выполняется поиск");
  loadingBox.hidden = true;
  const moreWrap = el("div", undefined, "customers-more-wrap");
  moreWrap.hidden = true;
  const moreLoadingBox = makeSearchLoading("Продолжается поиск…", true);
  moreLoadingBox.hidden = true;
  const moreBtn = el("button", "Показать ещё", "btn btn-light");
  moreBtn.type = "button";
  moreWrap.append(moreLoadingBox, moreBtn);

  if (showHeader) {
    root.append(bar, controls, metaLine, statusEl, loadingBox, tableHost, moreWrap);
  } else {
    root.append(controls, metaLine, statusEl, loadingBox, tableHost, moreWrap);
  }
  container.replaceChildren(root);

  const updateTabButton = (btn, label, count, sum, selected) => {
    btn.setAttribute("aria-selected", String(selected));
    btn.tabIndex = selected ? 0 : -1;
    btn.replaceChildren(
      el("span", `${label} (${count})`),
      el("span", moneyFmt.format(sum), "customer-history-tab__sum"),
    );
  };

  const renderTable = () => {
    const data = state.data;
    if (!data) {
      tableHost.replaceChildren();
      metaLine.replaceChildren();
      moreWrap.hidden = true;
      return;
    }

    const canServerFilter = typeof onServerSearch === "function";
    const isGoods = state.activeTab === "goods";
    const rawRows = isGoods ? data.goods : data.works;
    const hideArticles = data.hideArticles === true;
    const canCards = data.canOpenProductCards === true;
    searchInput.placeholder = hideArticles
      ? "Поиск по товарам, работам, документу..."
      : "Поиск по товарам, работам, артикулу, документу...";

    // If server already filtered with the exact same query, show rows as returned by 1C;
    // otherwise apply instant client-side filtering for zero-latency typing!
    const queryText = state.localQuery.trim();
    const serverMatched = state.serverQuery === queryText && queryText !== "";
    const terms = !serverMatched && queryText
      ? normalizeSearchText(queryText).split(/\s+/).filter(Boolean)
      : [];

    const filteredGoods = terms.length
      ? data.goods.filter((r) => matchesLocalTerms(`${r.name} ${hideArticles ? "" : r.article} ${r.documentNumber} ${r.contractName}`, terms))
      : data.goods;
    const filteredWorks = terms.length
      ? data.works.filter((r) => matchesLocalTerms(`${r.name} ${r.performer} ${r.documentNumber} ${r.contractName}`, terms))
      : data.works;

    const sortRowsByDate = (list) => {
      const factor = state.dateSort === "asc" ? 1 : -1;
      return [...list].sort((a, b) => {
        const cmp = String(a.date || "").localeCompare(String(b.date || ""));
        if (cmp !== 0) return cmp * factor;
        const docCmp = String(a.documentId || "").localeCompare(String(b.documentId || ""));
        if (docCmp !== 0) return docCmp * factor;
        return (a.lineNumber || 0) - (b.lineNumber || 0);
      });
    };

    const shownRows = sortRowsByDate(isGoods ? filteredGoods : filteredWorks);
    const goodsCount = terms.length ? filteredGoods.length : data.goodsTotalCount;
    const worksCount = terms.length ? filteredWorks.length : data.worksTotalCount;
    const goodsSum = terms.length ? sumTotals(filteredGoods) : data.goodsTotalSum;
    const worksSum = terms.length ? sumTotals(filteredWorks) : data.worksTotalSum;

    const showGoodsTab = data.goodsTotalCount > 0;
    const showWorksTab = data.worksTotalCount > 0;
    goodsTab.hidden = !showGoodsTab;
    worksTab.hidden = !showWorksTab;
    tabsWrap.hidden = !showGoodsTab && !showWorksTab;
    if (!showGoodsTab && showWorksTab && state.activeTab === "goods") {
      state.activeTab = "works";
      render();
      return;
    }
    if (!showWorksTab && showGoodsTab && state.activeTab === "works") {
      state.activeTab = "goods";
      render();
      return;
    }

    updateTabButton(goodsTab, "Товары", goodsCount, goodsSum, isGoods);
    updateTabButton(worksTab, "Работы", worksCount, worksSum, !isGoods);

    metaLine.replaceChildren();
    if (serverMatched) {
      metaLine.append(el("span", `Результаты по запросу «${queryText}»`));
    } else if (terms.length) {
      const summaryWrap = el("span", undefined, "customer-history-meta__summary");
      summaryWrap.append(
        el("span", `Найдено: ${shownRows.length} из ${rawRows.length}`),
        el("span", moneyFmt.format(sumTotals(shownRows)), "customer-history-meta__sum"),
      );
      metaLine.append(summaryWrap);
      if ((data.goodsHasMore || data.worksHasMore || shownRows.length === 0) && canServerFilter) {
        const hintBtn = el("button", "Искать по всей истории в 1С", "customer-history-doc-link");
        hintBtn.type = "button";
        hintBtn.addEventListener("click", () => triggerServerSearch(queryText));
        metaLine.append(hintBtn);
      }
    } else if (isGoods ? data.goodsHasMore : data.worksHasMore) {
      metaLine.append(el("span", `Показано ${rawRows.length} из ${isGoods ? data.goodsTotalCount : data.worksTotalCount} (сначала новые)`));
    }

    if (!shownRows.length) {
      const empty = el("div", undefined, "customer-history-empty");
      empty.textContent = queryText
        ? (isGoods ? "По запросу товары не найдены." : "По запросу работы не найдены.")
        : (isGoods ? "Товаров в истории пока нет." : "Работ в истории пока нет.");
      tableHost.replaceChildren(empty);
      moreWrap.hidden = true;
      return;
    }

    const showContractCol = data.scope === "customer" && shownRows.some((r) => Boolean(r.contractName));
    const showPerformerCol = !isGoods && shownRows.some((r) => Boolean(r.performer));

    const wrap = el("div", undefined, "customer-history-table-wrap");
    const table = el("table", undefined, "customer-history-table");
    const thead = table.createTHead();
    const headRow = thead.insertRow();

    const headers = isGoods
      ? [
        ["Номенклатура", "ch-col-name"],
        ...(!hideArticles ? [["Артикул", "ch-col-art"]] : []),
        ["Цена", "is-num ch-col-price"],
        ["Кол-во", "is-num ch-col-qty"],
        ["Сумма", "is-num ch-col-total"],
        ["Дата и заказ", "ch-col-doc", true],
        ...(showContractCol ? [["Договор", "ch-col-contract"]] : []),
      ]
      : [
        ["Наименование", "ch-col-name"],
        ...(showPerformerCol ? [["Исполнитель", "ch-col-perf"]] : []),
        ["Цена", "is-num ch-col-price"],
        ["Кол-во", "is-num ch-col-qty"],
        ["Сумма", "is-num ch-col-total"],
        ["Дата и заказ", "ch-col-doc", true],
        ...(showContractCol ? [["Договор", "ch-col-contract"]] : []),
      ];

    for (const [label, cls, sortableDate] of headers) {
      const th = el("th", sortableDate ? undefined : label, cls);
      th.scope = "col";
      if (sortableDate) {
        const isAsc = state.dateSort === "asc";
        th.setAttribute("aria-sort", isAsc ? "ascending" : "descending");
        const sortBtn = el("button", undefined, "repairs-sort-btn");
        sortBtn.type = "button";
        sortBtn.title = isAsc ? "Сначала старые (нажмите, чтобы показать свежие сверху)" : "Сначала свежие (нажмите для сортировки по возрастанию)";
        sortBtn.append(el("span", label), el("span", isAsc ? "↑" : "↓", "repairs-sort-btn__dir"));
        sortBtn.addEventListener("click", () => {
          state.dateSort = state.dateSort === "desc" ? "asc" : "desc";
          renderTable();
        });
        th.append(sortBtn);
      }
      headRow.append(th);
    }

    const tbody = table.createTBody();
    const frag = document.createDocumentFragment();
    for (const row of shownRows) {
      const tr = document.createElement("tr");
      if (isGoods && row.isTemporary) tr.classList.add("is-temporary");

      // Name cell
      const nameTd = el("td");
      const nameBox = el("div", undefined, "customer-history-name-cell");
      const nameLine = el("div", undefined, "customer-history-name-row");
      const nameMain = el("span", undefined, "customer-history-name-main");
      if (isGoods && row.productId && !row.isTemporary && canCards) {
        const cardBtn = productCardButton({ id: row.productId, name: row.name }, catalogueUrl({ id: row.productId }));
        nameMain.append(cardBtn);
      } else {
        nameMain.append(el("span", row.name || "—"));
      }
      if (isGoods && row.isTemporary) {
        nameMain.append(el("span", "Временный", "customers-badge customers-badge--temp"));
      }
      nameLine.append(nameMain);
      if (isGoods && !hideArticles && row.article) {
        const actions = productRowActions(
          { article: row.article, name: row.name },
          productPricing?.available() ? (article) => productPricing.open(article) : undefined,
        );
        nameLine.append(actions);
      }
      nameBox.append(nameLine);
      nameTd.append(nameBox);
      tr.append(nameTd);

      if (isGoods && !hideArticles) {
        const artTd = el("td");
        if (row.article) {
          artTd.append(
            el("span", "Артикул:", "customer-mobile-label"),
            createCopyValueButton(row.article, { label: "артикул" }),
          );
        }
        tr.append(artTd);
      } else if (!isGoods && showPerformerCol) {
        const perfTd = el("td");
        if (row.performer) {
          perfTd.append(el("span", "Исполнитель:", "customer-mobile-label"), document.createTextNode(row.performer));
        }
        tr.append(perfTd);
      }

      const priceTd = el("td", undefined, "is-num ch-col-price");
      priceTd.append(el("span", "Цена:", "customer-mobile-label"), document.createTextNode(tableMoneyFmt.format(row.unitPrice)));
      tr.append(priceTd);

      const qtyTd = el("td", undefined, "is-num ch-col-qty");
      qtyTd.append(el("span", "Кол-во:", "customer-mobile-label"), document.createTextNode(numberFmt.format(row.quantity)));
      tr.append(qtyTd);

      const totalTd = el("td", undefined, "is-num ch-col-total");
      totalTd.append(el("span", "Сумма:", "customer-mobile-label"), el("strong", tableMoneyFmt.format(row.total)));
      tr.append(totalTd);

      const docTd = el("td", undefined, "ch-col-doc");
      docTd.append(el("span", "Дата и заказ:", "customer-mobile-label"));
      const docCell = el("div", undefined, "customer-history-doc-cell");
      const docTop = el("div", undefined, "customer-history-doc-top");
      docTop.append(el("span", formatShortDocDate(row.date), "customer-history-doc-date"));
      if (row.mileage > 0) {
        docTop.append(el("span", `${numberFmt.format(row.mileage)} км`, "customer-history-mileage"));
      }
      docCell.append(docTop);

      const docLabel = formatDocumentLabel(row.documentType, row.documentNumber);
      const docLine = el("div", undefined, "customer-history-doc-line");
      if (typeof onOpenDocument === "function") {
        const docBtn = el("button", docLabel, "customer-history-doc-link");
        docBtn.type = "button";
        docBtn.title = `Открыть ${docLabel} от ${formatShortDocDate(row.date)}`;
        docBtn.addEventListener("click", () => onOpenDocument(row, docBtn));
        docLine.append(docBtn);
      } else {
        docLine.append(document.createTextNode(docLabel));
      }
      docCell.append(docLine);
      if (row.documentStatus && row.documentStatus !== "Завершен" && row.documentStatus !== "Завершён" && row.documentStatus !== "Пробит") {
        docCell.append(el("div", row.documentStatus, "customers-cell-muted"));
      }
      docTd.append(docCell);
      tr.append(docTd);

      if (showContractCol) {
        const contractTd = el("td");
        if (row.contractName) {
          contractTd.append(el("span", "Договор:", "customer-mobile-label"));
          if (row.contractId && typeof onSelectContract === "function") {
            const cBtn = el("button", row.contractName, "customer-history-contract-link");
            cBtn.type = "button";
            cBtn.title = "Перейти к товарам и работам по этому договору";
            cBtn.addEventListener("click", () => onSelectContract(row.contractId, row.contractName));
            contractTd.append(cBtn);
          } else {
            contractTd.append(document.createTextNode(row.contractName));
          }
        }
        tr.append(contractTd);
      }

      frag.append(tr);
    }
    tbody.append(frag);
    wrap.append(table);
    tableHost.replaceChildren(wrap);

    const hasMore = isGoods ? data.goodsHasMore : data.worksHasMore;
    moreWrap.hidden = !hasMore || Boolean(terms.length) || typeof onLoadMore !== "function";
    moreLoadingBox.hidden = !state.loadingMore;
    moreBtn.hidden = state.loadingMore;
    moreBtn.disabled = state.loadingMore;
    moreBtn.textContent = "Показать ещё";
  };

  const triggerServerSearch = (query) => {
    clearTimeout(debounceTimer);
    if (typeof onServerSearch !== "function") return;
    state.serverQuery = query;
    onServerSearch(query);
  };

  goodsTab.addEventListener("click", () => {
    state.activeTab = "goods";
    renderTable();
  });
  worksTab.addEventListener("click", () => {
    state.activeTab = "works";
    renderTable();
  });

  searchInput.addEventListener("input", () => {
    state.localQuery = searchInput.value;
    searchClear.hidden = !state.localQuery;
    const trimmed = state.localQuery.trim();
    clearTimeout(debounceTimer);
    if (!trimmed && state.serverQuery) {
      triggerServerSearch("");
      return;
    }
    renderTable();
    // If history is truncated (>500 rows), automatically run server search after debounce.
    if (trimmed && state.data && (state.data.goodsHasMore || state.data.worksHasMore) && typeof onServerSearch === "function") {
      debounceTimer = setTimeout(() => triggerServerSearch(trimmed), 320);
    }
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchInput.blur();
      triggerServerSearch(searchInput.value.trim());
    }
  });

  searchClear.addEventListener("click", () => {
    clearTimeout(debounceTimer);
    searchInput.value = "";
    state.localQuery = "";
    searchClear.hidden = true;
    if (state.serverQuery) {
      triggerServerSearch("");
    } else {
      renderTable();
    }
    searchInput.focus();
  });

  const triggerLoadMore = () => {
    if (state.loadingMore || state.loading || !state.data || typeof onLoadMore !== "function") return;
    if (moreWrap.hidden) return;
    state.loadingMore = true;
    renderTable();
    onLoadMore(state.activeTab, state.data);
  };

  moreBtn.addEventListener("click", triggerLoadMore);

  if (typeof IntersectionObserver === "function") {
    const scrollRoot = container.closest(".repair-order-scroll");
    new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) triggerLoadMore();
    }, { root: scrollRoot || null, rootMargin: "320px 0px" }).observe(moreWrap);
  }

  return {
    setLoading(message = "Выполняется поиск") {
      state.loading = true;
      state.error = "";
      statusEl.hidden = true;
      metaLine.replaceChildren();
      tableHost.replaceChildren();
      moreWrap.hidden = true;
      moreLoadingBox.hidden = true;
      moreBtn.hidden = false;
      const titleNode = loadingBox.querySelector("strong");
      if (titleNode) titleNode.textContent = message || "Выполняется поиск";
      loadingBox.hidden = false;
    },
    setError(message) {
      state.loading = false;
      state.loadingMore = false;
      state.error = message;
      loadingBox.hidden = true;
      statusEl.hidden = false;
      statusEl.dataset.tone = "error";
      statusEl.textContent = message;
      renderTable();
    },
    setData(data, { resetTab = false, resetSearch = false } = {}) {
      state.loading = false;
      state.loadingMore = false;
      state.error = "";
      state.data = data;
      loadingBox.hidden = true;
      statusEl.hidden = true;
      if (resetSearch) {
        state.localQuery = data.query || "";
        state.serverQuery = data.query || "";
        searchInput.value = state.localQuery;
        searchClear.hidden = !state.localQuery;
      } else {
        state.serverQuery = data.query || "";
      }
      if (resetTab) {
        state.activeTab = data.goodsTotalCount === 0 && data.worksTotalCount > 0 ? "works" : "goods";
      }
      if (data.scope === "contract" && data.contract) {
        scopePill.textContent = `Договор: ${data.contract.name}`;
        scopePill.hidden = false;
      } else if (data.customer) {
        scopePill.textContent = `Покупатель: ${data.customer.name}`;
        scopePill.hidden = false;
      } else {
        scopePill.hidden = true;
      }
      renderTable();
    },
    appendData(tab, nextPage) {
      state.loadingMore = false;
      if (!state.data) return;
      if (tab === "goods") {
        state.data = {
          ...state.data,
          goods: [...state.data.goods, ...nextPage.goods],
          goodsHasMore: nextPage.goodsHasMore,
          goodsTotalCount: nextPage.goodsTotalCount,
          goodsTotalSum: nextPage.goodsTotalSum,
        };
      } else {
        state.data = {
          ...state.data,
          works: [...state.data.works, ...nextPage.works],
          worksHasMore: nextPage.worksHasMore,
          worksTotalCount: nextPage.worksTotalCount,
          worksTotalSum: nextPage.worksTotalSum,
        };
      }
      renderTable();
    },
    getSearchQuery() {
      return state.localQuery.trim();
    },
    reset() {
      clearTimeout(debounceTimer);
      state = { data: null, activeTab: "goods", dateSort: "desc", localQuery: "", serverQuery: "", loading: false, loadingMore: false, error: "" };
      searchInput.value = "";
      searchClear.hidden = true;
      loadingBox.hidden = true;
      statusEl.hidden = true;
      scopePill.hidden = true;
      tableHost.replaceChildren();
      metaLine.replaceChildren();
      moreLoadingBox.hidden = true;
      moreWrap.hidden = true;
    },
  };
}

/**
 * Reusable modal to inspect a full historical document (completed Work Order, Customer Order, or KKM Receipt).
 */
export function createCustomerDocumentDialog({ productPricing, onOpenHistory } = {}) {
  const dialog = el("dialog", undefined, "repair-order customer-doc-dialog");
  dialog.setAttribute("aria-labelledby", "customer-doc-title");
  dialog.innerHTML = `
    <header class="repair-order-heading">
      <div class="repair-order-heading-actions">
        <button type="button" class="repair-order-back"><span aria-hidden="true">←</span> Назад</button>
        <button type="button" class="repair-order-close" aria-label="Закрыть документ">×</button>
      </div>
      <div class="repair-order-header-main">
        <div class="repair-order-identity">
          <div class="repair-order-title-row">
            <h2 id="customer-doc-title" tabindex="-1"></h2>
            <span class="repair-order-status-bar__current" hidden></span>
          </div>
          <div class="repair-order-number"></div>
        </div>
      </div>
    </header>
    <div class="repair-order-scroll">
      <p class="repair-order-status" role="status"></p>
      <button type="button" class="btn btn-light repair-order-retry" hidden>Повторить</button>
      <div class="repair-order-details" hidden>
        <dl class="repair-order-facts"></dl>
        <p class="customer-doc-comment" hidden></p>
        <div class="repair-order-body">
          <div class="repair-order-tabs" role="tablist" aria-label="Позиции документа">
            <button type="button" role="tab" id="customer-doc-goods-tab" aria-controls="customer-doc-goods"></button>
            <button type="button" role="tab" id="customer-doc-works-tab" aria-controls="customer-doc-works"></button>
          </div>
          <div id="customer-doc-goods" role="tabpanel" aria-labelledby="customer-doc-goods-tab"></div>
          <div id="customer-doc-works" role="tabpanel" aria-labelledby="customer-doc-works-tab" hidden></div>
          <p class="repair-order-empty" hidden>В документе нет товаров и работ.</p>
        </div>
      </div>
    </div>
    <footer class="repair-order-footer repair-order-footer--single" hidden>
      <dl aria-live="polite" aria-atomic="true"></dl>
    </footer>`;
  document.body.append(dialog);

  const backBtn = dialog.querySelector(".repair-order-back");
  const closeBtn = dialog.querySelector(".repair-order-close");
  const titleEl = dialog.querySelector("#customer-doc-title");
  const statusPill = dialog.querySelector(".repair-order-status-bar__current");
  const numberEl = dialog.querySelector(".repair-order-number");
  const statusEl = dialog.querySelector(".repair-order-status");
  const retryBtn = dialog.querySelector(".repair-order-retry");
  const detailsEl = dialog.querySelector(".repair-order-details");
  const factsEl = dialog.querySelector(".repair-order-facts");
  const commentEl = dialog.querySelector(".customer-doc-comment");
  const tabList = dialog.querySelector('[role="tablist"]');
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  const panels = [...dialog.querySelectorAll('[role="tabpanel"]')];
  const emptyEl = dialog.querySelector(".repair-order-empty");
  const footerEl = dialog.querySelector(".repair-order-footer");
  const totalsEl = footerEl.querySelector("dl");

  let current = null;

  const showTab = (index) => {
    tabs.forEach((tab, idx) => {
      tab.setAttribute("aria-selected", String(idx === index));
      tab.tabIndex = idx === index ? 0 : -1;
      panels[idx].hidden = idx !== index;
    });
  };
  tabs.forEach((tab, idx) => tab.addEventListener("click", () => showTab(idx)));

  const buildTable = (columns, rows, label) => {
    const table = el("table", undefined, "repair-order-table");
    table.setAttribute("aria-label", label);
    const hr = table.createTHead().insertRow();
    for (const [title, , cls] of columns) {
      const th = el("th", title, cls);
      th.scope = "col";
      hr.append(th);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      if (row.isTemporary) tr.classList.add("is-temporary");
      for (const [idx, [title, val, cls]] of columns.entries()) {
        const cell = el(idx ? "td" : "th", undefined, cls);
        if (idx) {
          const mobile = el("span", title, "repair-order-cell-label");
          mobile.setAttribute("aria-hidden", "true");
          cell.append(mobile);
        } else {
          cell.scope = "row";
          cell.classList.add("repair-order-line-name");
        }
        cell.append(val(row) || "—");
        tr.append(cell);
      }
    }
    return table;
  };

  const renderDoc = (view, payload) => {
    const doc = payload.document;
    const hideArticles = payload.hideArticles === true;
    const canCards = payload.canOpenProductCards === true;

    titleEl.textContent = formatDocumentFullTitle(doc.documentType, doc.number, doc.date);
    numberEl.textContent = `№ ${doc.number}`;
    dialog.querySelector("[data-archive-state]")?.remove();
    if (view.allowHistoryJump && payload.canChangeStatus && doc.documentType !== "receipt") {
      const change = stateButton(doc.documentId, doc.documentType === "workOrder", true, close);
      change.dataset.archiveState = "";
      statusPill.after(change);
    }
    const badgeText = doc.cancelled ? "Отменён" : doc.status;
    statusPill.textContent = badgeText;
    statusPill.hidden = !badgeText;
    if (doc.cancelled) statusPill.dataset.tone = "attention";
    else statusPill.dataset.tone = "default";

    const canOpenHistory = payload.canOpenCustomers === true || payload.canOpenCustomerHistory === true;
    const canJumpHistory = canOpenHistory && typeof onOpenHistory === "function" && Boolean(doc.customerId) && view.allowHistoryJump;
    const buildDocHistoryLink = (label, scope, tooltip) => {
      const btn = el("button", undefined, "repair-order-fact-link");
      btn.type = "button";
      btn.dataset.repairHistoryScope = scope;
      btn.title = tooltip;
      btn.setAttribute("aria-label", `${label} — ${tooltip.toLowerCase()}`);
      btn.append(el("span", label, "repair-order-fact-link__text"), el("span", "↗", "repair-order-fact-link__icon"));
      btn.addEventListener("click", () => {
        onOpenHistory({
          scope,
          customerId: doc.customerId,
          customerName: doc.customerName,
          contractId: doc.contractId || "",
          contractName: doc.contractName || "",
          canOpenCustomers: payload.canOpenCustomers === true,
          canOpenCustomerHistory: payload.canOpenCustomerHistory === true,
          documentId: doc.documentId,
          documentNumber: doc.number,
          documentType: doc.documentType,
        }, () => close());
      });
      return btn;
    };

    const headerFields = payload.headerFields && typeof payload.headerFields === "object" ? payload.headerFields : null;
    const showHeaderField = (key) => headerFields?.[key] !== false;
    const entries = [];
    if (showHeaderField("customer") && doc.customerName) {
      entries.push([
        "Покупатель",
        canJumpHistory ? buildDocHistoryLink(doc.customerName, "customer", "Открыть товары и работы покупателя") : doc.customerName,
      ]);
    }
    if (showHeaderField("contract") && doc.contractName) {
      entries.push([
        "Договор",
        canJumpHistory && doc.contractId ? buildDocHistoryLink(doc.contractName, "contract", "Открыть товары и работы по договору") : doc.contractName,
      ]);
    }
    if (showHeaderField("mileage") && doc.mileage > 0) entries.push(["Пробег", `${numberFmt.format(doc.mileage)} км`]);
    if (showHeaderField("vin") && doc.vin) {
      entries.push(["VIN", createCopyValueButton(doc.vin, { label: "VIN", fallbackContainer: dialog })]);
    }
    if (showHeaderField("phone") && doc.contactPhone) entries.push(["Телефон", doc.contactPhone]);
    if (showHeaderField("responsible") && doc.responsibleFio) entries.push(["Ответственный", doc.responsibleFio]);

    factsEl.replaceChildren(...entries.map(([label, value]) => {
      const box = el("div");
      const dd = el("dd");
      dd.append(value);
      box.append(el("dt", label), dd);
      return box;
    }));

    const showComment = showHeaderField("extraDetails") && Boolean(doc.comment);
    commentEl.textContent = showComment ? `Комментарий: ${doc.comment}` : "";
    commentEl.hidden = !showComment;

    const goodsLen = doc.goods.length;
    const worksLen = doc.works.length;
    tabs[0].replaceChildren(el("span", `Товары (${goodsLen})`, "repair-order-tab-label"), el("span", moneyFmt.format(doc.goodsTotal), "repair-order-tab-sum"));
    tabs[1].replaceChildren(el("span", `Работы (${worksLen})`, "repair-order-tab-label"), el("span", moneyFmt.format(doc.worksTotal), "repair-order-tab-sum"));
    const useTabs = goodsLen > 0 && worksLen > 0;
    tabList.hidden = !useTabs;
    emptyEl.hidden = goodsLen > 0 || worksLen > 0;

    if (goodsLen) {
      const goodsCols = payload.goodsColumns && typeof payload.goodsColumns === "object" ? payload.goodsColumns : null;
      const showGoodsCol = (key) => goodsCols?.[key] !== false;
      const hasDisc = showGoodsCol("discount") && doc.goods.some((r) => r.discountPercent !== 0 || r.discountAmount !== 0);
      const hasSeller = showGoodsCol("seller") && doc.goods.some((r) => Boolean(r.seller || r.addedAt));
      const hasAddedAt = doc.goods.some((r) => Boolean(r.addedAt));
      const goodsTable = buildTable([
        ["Наименование", (r) => {
          const rowBox = el("div", undefined, "repair-order-line-name-row");
          const textWrap = el("span", undefined, "repair-order-line-name-text");
          if (r.productId && !r.isTemporary && canCards) {
            textWrap.append(productCardButton({ id: r.productId, name: r.name }, catalogueUrl({ id: r.productId })));
          } else {
            textWrap.append(el("span", r.name));
          }
          if (r.isTemporary) textWrap.append(" ", el("span", "Временный", "customers-badge customers-badge--temp"));
          rowBox.append(textWrap);
          if (!hideArticles && r.article) {
            rowBox.append(productRowActions(r, productPricing?.available() ? (art) => { close(); productPricing.open(art); } : undefined));
          }
          return rowBox;
        }],
        ...(!hideArticles ? [["Артикул", (r) => (r.article ? createCopyValueButton(r.article, { label: "артикул", fallbackContainer: dialog }) : ""), "repair-order-article"]] : []),
        ...(showGoodsCol("quantity") ? [["Кол-во", (r) => numberFmt.format(r.quantity), "repair-order-numeric"]] : []),
        ...(showGoodsCol("price") ? [["Цена", (r) => tableMoneyFmt.format(r.price), "repair-order-numeric"]] : []),
        ...(hasDisc ? [["Скидка", (r) => [r.discountPercent && `${numberFmt.format(r.discountPercent)}%`, r.discountAmount && tableMoneyFmt.format(r.discountAmount)].filter(Boolean).join(" / "), "repair-order-numeric"]] : []),
        ...(showGoodsCol("total") ? [["Сумма", (r) => tableMoneyFmt.format(r.total), "repair-order-line-total"]] : []),
        ...(hasSeller ? [[hasAddedAt ? "Продавец / Добавлен" : "Продавец", sellerWithDate, "repair-order-desktop-only repair-order-seller"]] : []),
      ], doc.goods, "Товары");
      panels[0].replaceChildren(goodsTable);
    } else {
      panels[0].replaceChildren();
    }

    if (worksLen) {
      const performers = summarizePerformers(doc.works);
      let selectedPerformer = null;
      const host = el("div", undefined, "repair-order-table-host");
      const perfBar = el("div", undefined, "repair-order-performers");
      const hasMult = doc.works.some((r) => r.multiplier !== 1);
      const hasSeller = doc.works.some((r) => Boolean(r.seller || r.addedAt));
      const hasAddedAt = doc.works.some((r) => Boolean(r.addedAt));
      const workCols = [
        ["Наименование", (r) => r.name],
        ["Исполнитель", (r) => r.performer],
        ["Кол-во", (r) => numberFmt.format(r.quantity), "repair-order-numeric"],
        ...(hasMult ? [["Кратность", (r) => numberFmt.format(r.multiplier), "repair-order-numeric"]] : []),
        ["Цена", (r) => tableMoneyFmt.format(r.price), "repair-order-numeric"],
        ["Сумма", (r) => tableMoneyFmt.format(r.total), "repair-order-line-total"],
        ...(hasSeller ? [[hasAddedAt ? "Продавец / Добавлен" : "Продавец", sellerWithDate, "repair-order-desktop-only repair-order-seller"]] : []),
      ];
      const paintWorks = () => {
        const list = selectedPerformer === null ? doc.works : doc.works.filter((r) => (r.performer?.trim() || "") === selectedPerformer);
        host.replaceChildren(buildTable(workCols, list, "Работы"));
      };
      const paintPerformers = () => {
        perfBar.replaceChildren();
        if (performers.length < 2) { perfBar.hidden = true; return; }
        perfBar.hidden = false;
        perfBar.append(el("span", "По исполнителям", "repair-order-performers__label"));
        const chips = el("div", undefined, "repair-order-performers__chips");
        const allBtn = el("button", undefined, "repair-order-performer-chip");
        allBtn.type = "button";
        allBtn.setAttribute("aria-pressed", String(selectedPerformer === null));
        allBtn.append(el("span", `Все (${doc.works.length})`, "repair-order-performer-chip__name"), el("span", moneyFmt.format(doc.worksTotal), "repair-order-performer-chip__sum"));
        allBtn.addEventListener("click", () => { selectedPerformer = null; paintPerformers(); paintWorks(); });
        chips.append(allBtn);
        for (const p of performers) {
          const btn = el("button", undefined, "repair-order-performer-chip");
          btn.type = "button";
          btn.setAttribute("aria-pressed", String(selectedPerformer === p.key));
          btn.append(el("span", p.label, "repair-order-performer-chip__name"), el("span", moneyFmt.format(p.total), "repair-order-performer-chip__sum"), el("span", String(p.count), "repair-order-performer-chip__count"));
          btn.addEventListener("click", () => { selectedPerformer = selectedPerformer === p.key ? null : p.key; paintPerformers(); paintWorks(); });
          chips.append(btn);
        }
        perfBar.append(chips);
      };
      paintPerformers();
      paintWorks();
      panels[1].replaceChildren(perfBar, host);
    } else {
      panels[1].replaceChildren();
    }

    showTab(goodsLen ? 0 : worksLen ? 1 : -1);

    const footerEntries = [
      ...(goodsLen ? [["Товары", moneyFmt.format(doc.goodsTotal), "repair-order-subtotal-item"]] : []),
      ...(worksLen ? [["Работы", moneyFmt.format(doc.worksTotal), "repair-order-subtotal-item"]] : []),
      ...(doc.paidAmount > 0 ? [["Оплачено", moneyFmt.format(doc.paidAmount), "repair-order-meta-item"]] : []),
      ...(doc.amountDue > 0 ? [["Долг", moneyFmt.format(doc.amountDue), "repair-order-due-item"]] : []),
      ["Всего", moneyFmt.format(doc.total), "repair-order-total-item"],
    ];
    totalsEl.replaceChildren(...footerEntries.map(([label, val, cls]) => {
      const box = el("div", undefined, cls);
      box.append(el("dt", label), el("dd", val));
      return box;
    }));

    detailsEl.hidden = false;
    footerEl.hidden = false;
    statusEl.hidden = true;
  };

  const load = async (view) => {
    statusEl.hidden = false;
    statusEl.textContent = "Загружается документ из 1С…";
    retryBtn.hidden = true;
    detailsEl.hidden = true;
    footerEl.hidden = true;
    dialog.setAttribute("aria-busy", "true");
    try {
      const response = await fetch(view.url, { cache: "no-store", signal: AbortSignal.any([view.controller.signal, AbortSignal.timeout(35_000)]) });
      const payload = await response.json().catch(() => null);
      if (current !== view) return;
      if (!response.ok || !payload?.document) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить документ.");
      }
      renderDoc(view, payload);
    } catch (error) {
      if (current !== view || error?.name === "AbortError") return;
      statusEl.textContent = error?.name === "TimeoutError" ? "1С не ответила вовремя." : (error?.message || "Не удалось загрузить документ.");
      retryBtn.hidden = false;
    } finally {
      if (current === view) dialog.removeAttribute("aria-busy");
    }
  };

  const close = () => {
    if (!current) return;
    const prev = current;
    current = null;
    prev.controller.abort();
    dialog.close();
    panels.forEach((p) => p.replaceChildren());
    factsEl.replaceChildren();
    totalsEl.replaceChildren();
    if (prev.trigger?.isConnected) prev.trigger.focus({ preventScroll: true });
  };

  backBtn.addEventListener("click", close);
  closeBtn.addEventListener("click", close);
  retryBtn.addEventListener("click", () => { if (current) void load(current); });
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  let backdropDown = false;
  const isBackdrop = (e) => {
    if (e.target !== dialog) return false;
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom;
  };
  dialog.addEventListener("pointerdown", (e) => { backdropDown = isBackdrop(e); });
  dialog.addEventListener("click", (e) => { if (backdropDown && isBackdrop(e)) close(); });

  return {
    open({ url, title, number, trigger, allowHistoryJump = false }) {
      close();
      current = { url, trigger, allowHistoryJump, controller: new AbortController() };
      titleEl.textContent = title || "Документ";
      numberEl.textContent = number ? `№ ${number}` : "";
      statusPill.hidden = true;
      dialog.querySelector("[data-archive-state]")?.remove();
      dialog.showModal();
      dialog.querySelector(".repair-order-scroll").scrollTop = 0;
      void load(current);
    },
    close,
  };
}

/**
 * Inline modal showing Goods & Works history scoped to an opened Work Order / Archive Order
 * (used when the employee has «Заказ-наряды» permission without full «Покупатели» directory access).
 */
export function createRepairHistoryDialog({ productPricing } = {}) {
  const dialog = el("dialog", undefined, "repair-order customer-history-dialog");
  dialog.setAttribute("aria-labelledby", "repair-history-dialog-title");
  dialog.innerHTML = `
    <header class="repair-order-heading">
      <div class="repair-order-heading-actions">
        <button type="button" class="repair-order-back"><span aria-hidden="true">←</span> К заказ-наряду</button>
        <button type="button" class="repair-order-close" aria-label="Закрыть историю">×</button>
      </div>
      <div class="repair-order-header-main">
        <div class="repair-order-identity">
          <div class="repair-order-title-row">
            <h2 id="repair-history-dialog-title" tabindex="-1">Товары и работы</h2>
          </div>
          <div class="repair-order-number"></div>
          <div class="customer-history-dialog__scope-switch" role="group" aria-label="Область истории" hidden></div>
        </div>
      </div>
    </header>
    <div class="repair-order-scroll">
      <div class="customer-history-dialog__body"></div>
    </div>`;
  document.body.append(dialog);

  const backBtn = dialog.querySelector(".repair-order-back");
  const closeBtn = dialog.querySelector(".repair-order-close");
  const titleEl = dialog.querySelector("#repair-history-dialog-title");
  const subtitleEl = dialog.querySelector(".repair-order-number");
  const scopeSwitch = dialog.querySelector(".customer-history-dialog__scope-switch");
  const bodyEl = dialog.querySelector(".customer-history-dialog__body");

  const docDialog = createCustomerDocumentDialog({ productPricing });
  let current = null;

  const panel = createCustomerHistoryPanel(bodyEl, {
    productPricing,
    modalMode: true,
    showHeader: false,
    onOpenDocument(row, trigger) {
      if (!current) return;
      const docType = row.documentType === "receipt" ? "receipt" : "order";
      const params = new URLSearchParams({ type: docType });
      if (row.docProof) params.set("grant", row.docProof);
      docDialog.open({
        url: `${current.baseUrl}/documents/${encodeURIComponent(row.documentId)}?${params.toString()}`,
        title: formatDocumentFullTitle(row.documentType, row.documentNumber, row.date),
        number: row.documentNumber,
        trigger,
      });
    },
    onServerSearch(query) {
      if (!current) return;
      void fetchHistory(current, current.scope, query);
    },
    onLoadMore(tab, data) {
      if (!current) return;
      void fetchHistoryMore(current, tab, data);
    },
  });

  const paintScopeSwitch = (view) => {
    scopeSwitch.replaceChildren();
    if (!view.hasContract) {
      scopeSwitch.hidden = true;
      return;
    }
    scopeSwitch.hidden = false;
    for (const [scopeKey, label] of [
      ["contract", `По договору: ${view.contractName || "текущий"}`],
      ["customer", `Весь покупатель: ${view.customerName || ""}`],
    ]) {
      const btn = el("button", label, "customer-history-dialog__scope-btn");
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(view.scope === scopeKey));
      btn.addEventListener("click", () => {
        if (current !== view || view.scope === scopeKey) return;
        view.scope = scopeKey;
        paintScopeSwitch(view);
        void fetchHistory(view, scopeKey, "", { resetTab: true, resetSearch: true });
      });
      scopeSwitch.append(btn);
    }
  };

  const fetchHistory = async (view, scope, query = "", { resetTab = false, resetSearch = false } = {}) => {
    view.controller?.abort();
    view.controller = new AbortController();
    panel.setLoading("Загружаем товары и работы из 1С…", { keepData: Boolean(query) });
    const params = new URLSearchParams({ scope });
    if (query) params.set("query", query);
    try {
      const res = await fetch(`${view.baseUrl}?${params.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.any([view.controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (current !== view) return;
      if (!res.ok) throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить историю.");
      panel.setData(payload, { resetTab, resetSearch });
    } catch (error) {
      if (current !== view || error?.name === "AbortError") return;
      panel.setError(error?.name === "TimeoutError" ? "1С не ответила вовремя." : (error?.message || "Не удалось загрузить историю."));
    }
  };

  const fetchHistoryMore = async (view, tab, data) => {
    const params = new URLSearchParams({ scope: view.scope });
    if (data.query) params.set("query", data.query);
    if (tab === "goods") params.set("goodsOffset", String(data.goods.length));
    else params.set("worksOffset", String(data.works.length));
    try {
      const res = await fetch(`${view.baseUrl}?${params.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.any([view.controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (current !== view) return;
      if (!res.ok) throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось догрузить историю.");
      panel.appendData(tab, payload);
    } catch (error) {
      if (current !== view || error?.name === "AbortError") return;
      panel.setError(error?.message || "Не удалось догрузить историю.");
    }
  };

  const close = () => {
    if (!current) return;
    const prev = current;
    current = null;
    prev.controller?.abort();
    docDialog.close();
    panel.reset();
    dialog.close();
    if (prev.trigger?.isConnected) prev.trigger.focus({ preventScroll: true });
  };

  backBtn.addEventListener("click", close);
  closeBtn.addEventListener("click", close);
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  let backdropDown = false;
  const isBackdrop = (e) => {
    if (e.target !== dialog) return false;
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom;
  };
  dialog.addEventListener("pointerdown", (e) => { backdropDown = isBackdrop(e); });
  dialog.addEventListener("click", (e) => { if (backdropDown && isBackdrop(e)) close(); });

  return {
    open({ baseUrl, scope, customerName, contractName, hasContract, trigger }) {
      close();
      current = {
        baseUrl,
        scope: hasContract && scope === "contract" ? "contract" : "customer",
        customerName: customerName || "",
        contractName: contractName || "",
        hasContract: Boolean(hasContract),
        trigger,
        controller: null,
      };
      titleEl.textContent = "Товары и работы";
      subtitleEl.textContent = current.hasContract && current.scope === "contract"
        ? `${current.contractName} — ${current.customerName}`
        : current.customerName;
      paintScopeSwitch(current);
      dialog.showModal();
      dialog.querySelector(".repair-order-scroll").scrollTop = 0;
      void fetchHistory(current, current.scope, "", { resetTab: true, resetSearch: true });
    },
    close,
  };
}
