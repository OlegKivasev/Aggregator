import { splitRepairVehicleName } from "./repair-vehicle-presentation.js";
import {
  copyTextWithFeedback,
  createCustomerDocumentDialog,
  createCustomerHistoryPanel,
  formatDocumentFullTitle,
  formatShortDocDate,
} from "./customer-history-view.js?v=customers-1";

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

function pluralContracts(count) {
  const n = Math.abs(Number(count) || 0) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return `${count} договоров`;
  if (n1 > 1 && n1 < 5) return `${count} договора`;
  if (n1 === 1) return `${count} договор`;
  return `${count} договоров`;
}

function pluralDocs(count) {
  const n = Math.abs(Number(count) || 0) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return `${count} документов`;
  if (n1 > 1 && n1 < 5) return `${count} документа`;
  if (n1 === 1) return `${count} документ`;
  return `${count} документов`;
}

export function bootstrapCustomers(section, { productPricing, onReturnToRepair } = {}) {
  if (!section) {
    return {
      setActive() {},
      openFromRepair() {},
    };
  }

  // List view elements
  const listView = section.querySelector("#customers-list-view");
  const countBadge = section.querySelector("#customers-total-count");
  const refreshBtn = section.querySelector("#customers-refresh-btn");
  const clientTypeButtons = [...section.querySelectorAll("[data-customer-type]")];
  const searchInput = section.querySelector("#customers-search-input");
  const searchClear = section.querySelector("#customers-search-clear");
  const includeInactiveCheck = section.querySelector("#customers-include-inactive");
  const listFeedback = section.querySelector("#customers-list-feedback");
  const tableWrap = section.querySelector("#customers-table-wrap");
  const rowsBody = section.querySelector("#customers-rows");
  const listLoadingEl = section.querySelector("#customers-list-loading");
  const moreWrap = section.querySelector("#customers-more-wrap");
  const moreLoadingEl = section.querySelector("#customers-more-loading");
  const moreBtn = section.querySelector("#customers-more-btn");

  // Detail view elements
  const detailView = section.querySelector("#customers-detail-view");
  const returnRepairBtn = section.querySelector("#customers-return-repair-btn");
  const backBtn = section.querySelector("#customers-back-btn");
  const detailRefreshBtn = section.querySelector("#customers-detail-refresh-btn");
  const detailFeedback = section.querySelector("#customers-detail-feedback");
  const cardHero = section.querySelector("#customers-card-hero");
  const contractsPanel = section.querySelector("#customers-contracts-panel");
  const contractsTitle = section.querySelector("#customers-contracts-title");
  const contractsFilter = section.querySelector("#customers-contracts-filter");
  const contractsGrid = section.querySelector("#customers-contracts-grid");
  const historyHost = section.querySelector("#customers-history-host");

  const docDialog = createCustomerDocumentDialog({ productPricing });

  let active = false;
  let listLoaded = false;
  let listClientType = "all";
  let listQuery = "";
  let listIncludeInactive = false;
  let listItems = [];
  let listHasMore = false;
  let listTotalCount = null;
  let listLoading = false;
  let listAutoLoadPaused = false;
  let listController = null;
  let searchDebounce = null;

  // Detail view state
  let mode = "list"; // "list" | "detail"
  let currentCustomerId = "";
  let currentContractId = "";
  let currentCard = null; // { customer, contracts }
  let contractsFilterText = "";
  let returnContext = null;
  let cardController = null;
  let historyController = null;
  const historyCache = new Map(); // key: `${customerId}|${contractId}|${query}`

  const historyPanel = createCustomerHistoryPanel(historyHost, {
    productPricing,
    onOpenDocument(row, trigger) {
      const docType = row.documentType === "receipt" ? "receipt" : "order";
      docDialog.open({
        url: `/api/customers/documents/${encodeURIComponent(row.documentId)}?type=${docType}`,
        title: formatDocumentFullTitle(row.documentType, row.documentNumber, row.date),
        number: row.documentNumber,
        trigger,
      });
    },
    onSelectContract(contractId) {
      if (!currentCustomerId || !contractId || contractId === currentContractId) return;
      selectScope(contractId);
    },
    onServerSearch(query) {
      if (!currentCustomerId) return;
      void loadHistory(currentCustomerId, currentContractId, query, { resetTab: false, resetSearch: false, force: true });
    },
    onLoadMore(tab, data) {
      if (!currentCustomerId) return;
      void loadHistoryMore(currentCustomerId, currentContractId, tab, data);
    },
  });

  const setListFeedback = (message, tone = "info") => {
    listFeedback.textContent = message || "";
    listFeedback.hidden = !message;
    if (tone) listFeedback.dataset.tone = tone;
    else delete listFeedback.dataset.tone;
  };

  const setDetailFeedback = (message, tone = "info") => {
    detailFeedback.textContent = message || "";
    detailFeedback.hidden = !message;
    if (tone) detailFeedback.dataset.tone = tone;
    else delete detailFeedback.dataset.tone;
  };

  const syncMode = () => {
    listView.hidden = mode !== "list";
    detailView.hidden = mode !== "detail";
    if (returnContext) {
      const labelPrefix = returnContext.type === "archiveOrder"
        ? (returnContext.documentType === "order" ? "к заказу" : "к заказ-наряду (архив)")
        : "к заказ-наряду";
      const shortNum = (returnContext.number || "").match(/[\d\s]+$/)?.[0].replace(/\s/g, "").replace(/^0+(?=\d)/, "") || returnContext.number || "";
      returnRepairBtn.textContent = shortNum ? `← Вернуться ${labelPrefix} № ${shortNum}` : `← Вернуться ${labelPrefix}`;
      returnRepairBtn.hidden = false;
    } else {
      returnRepairBtn.hidden = true;
    }
  };

  const renderList = () => {
    if (listLoadingEl) listLoadingEl.hidden = true;
    if (moreLoadingEl) moreLoadingEl.hidden = true;
    if (typeof listTotalCount === "number") {
      countBadge.textContent = String(listTotalCount);
      countBadge.hidden = false;
    } else {
      countBadge.hidden = true;
    }

    if (!listItems.length) {
      tableWrap.hidden = true;
      moreWrap.hidden = true;
      moreBtn.hidden = true;
      rowsBody.replaceChildren();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const item of listItems) {
      const tr = document.createElement("tr");
      tr.className = "customers-row";
      tr.dataset.customerId = item.id;

      // Buyer name + badges + matched contracts
      const nameTd = el("td");
      const mainBox = el("div", undefined, "customers-row__main");
      const nameLine = el("div", undefined, "customers-row__name-line");
      const split = !item.isLegalEntity ? splitRepairVehicleName(item.name) : { name: item.name, plate: "" };
      const nameBtn = el("button", split.name || item.name || "—", "customers-row__name-btn");
      nameBtn.type = "button";
      nameBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openCustomer(item.id);
      });
      nameLine.append(nameBtn);

      const plateText = item.plate || split.plate;
      if (plateText) {
        nameLine.append(el("span", plateText, "customers-badge customers-badge--plate"));
      }
      nameLine.append(el(
        "span",
        item.isLegalEntity ? "Юр. лицо" : "Физ. лицо",
        `customers-badge ${item.isLegalEntity ? "customers-badge--legal" : "customers-badge--individual"}`,
      ));
      if (item.inactive) {
        nameLine.append(el("span", "Недействителен", "customers-badge customers-badge--inactive"));
      }
      mainBox.append(nameLine);

      if (Array.isArray(item.matchedContracts) && item.matchedContracts.length > 0) {
        const matchedWrap = el("div", undefined, "customers-matched-contracts");
        for (const contract of item.matchedContracts) {
          const cBtn = el("button", `Договор: ${contract.name}`, "customers-matched-contract-btn");
          cBtn.type = "button";
          cBtn.title = "Открыть товары и работы по этому договору";
          cBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            openCustomer(item.id, { contractId: contract.id });
          });
          matchedWrap.append(cBtn);
        }
        mainBox.append(matchedWrap);
      }
      nameTd.append(mainBox);

      // Contact / phone
      const contactTd = el("td");
      if (item.contactName || item.phone) {
        const stack = el("div", undefined, "customers-cell-stack");
        if (item.phone) {
          const line = el("div");
          line.append(el("span", "Телефон:", "customer-mobile-label"), el("span", item.phone, "customers-mono"));
          stack.append(line);
        }
        if (item.contactName) {
          stack.append(el("div", item.contactName, "customers-cell-muted"));
        }
        contactTd.append(stack);
      }

      // VIN / INN
      const idTd = el("td");
      if (item.vin || item.inn) {
        const stack = el("div", undefined, "customers-cell-stack");
        if (item.vin) {
          const line = el("div");
          line.append(el("span", "VIN:", "customer-mobile-label"), el("span", item.vin, "customers-mono"));
          stack.append(line);
        }
        if (item.inn) {
          const line = el("div");
          line.append(el("span", "ИНН:", "customer-mobile-label"), el("span", item.inn, "customers-cell-muted customers-mono"));
          stack.append(line);
        }
        idTd.append(stack);
      }

      // Contracts count
      const contractsTd = el("td");
      if (item.contractsCount > 0) {
        contractsTd.append(el("span", pluralContracts(item.contractsCount), "customers-badge customers-badge--contracts"));
      }

      tr.append(nameTd, contactTd, idTd, contractsTd);
      tr.addEventListener("click", (event) => {
        if (event.target.closest("button, a")) return;
        openCustomer(item.id);
      });
      frag.append(tr);
    }

    rowsBody.replaceChildren(frag);
    tableWrap.hidden = false;
    if (listLoadingEl) listLoadingEl.hidden = true;
    if (moreLoadingEl) moreLoadingEl.hidden = true;
    moreBtn.hidden = !listHasMore;
    moreWrap.hidden = !listHasMore;
    scheduleListAutoLoadCheck();
  };

  const showListSearching = () => {
    listItems = [];
    listHasMore = false;
    listTotalCount = null;
    listAutoLoadPaused = false;
    rowsBody.replaceChildren();
    tableWrap.hidden = false;
    countBadge.hidden = true;
    moreWrap.hidden = true;
    moreBtn.hidden = true;
    if (moreLoadingEl) moreLoadingEl.hidden = true;
    if (listLoadingEl) listLoadingEl.hidden = false;
    setListFeedback("");
  };

  const maybeAutoLoadList = () => {
    if (
      !active
      || mode !== "list"
      || !listHasMore
      || listLoading
      || listAutoLoadPaused
      || searchDebounce
      || !listItems.length
      || moreWrap.hidden
    ) return;
    const rect = moreWrap.getBoundingClientRect();
    if (rect.height > 0 && rect.top <= window.innerHeight + 320) {
      void loadList({ append: true });
    }
  };

  const scheduleListAutoLoadCheck = () => {
    if (!listHasMore || listLoading || listAutoLoadPaused || searchDebounce || !listItems.length) return;
    requestAnimationFrame(() => maybeAutoLoadList());
  };

  const loadList = async ({ append = false } = {}) => {
    if (append && (listLoading || !listHasMore || searchDebounce || !listItems.length)) return;
    if (!append) {
      clearTimeout(searchDebounce);
      searchDebounce = null;
    }
    listController?.abort();
    const controller = new AbortController();
    listController = controller;
    listLoading = true;
    listAutoLoadPaused = false;

    if (append) {
      moreWrap.hidden = false;
      if (moreLoadingEl) moreLoadingEl.hidden = false;
      moreBtn.hidden = true;
    } else {
      showListSearching();
    }

    const offset = append ? listItems.length : 0;
    const params = new URLSearchParams({
      clientType: listClientType,
      offset: String(offset),
      limit: "50",
    });
    if (listQuery) params.set("query", listQuery);
    if (listIncludeInactive) params.set("includeInactive", "1");

    try {
      const res = await fetch(`/api/customers?${params.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller !== listController) return;
      if (!res.ok || !Array.isArray(payload?.items)) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить покупателей.");
      }
      listLoaded = true;
      listItems = append ? [...listItems, ...payload.items] : payload.items;
      listHasMore = payload.hasMore === true && payload.items.length > 0;
      if (typeof payload.totalCount === "number") listTotalCount = payload.totalCount;
      setListFeedback(listItems.length ? "" : (listQuery ? "По вашему запросу покупатели не найдены." : "Покупатели не найдены."));
      renderList();
    } catch (error) {
      if (error?.name === "AbortError" || controller !== listController) return;
      if (append) listAutoLoadPaused = true;
      if (listLoadingEl) listLoadingEl.hidden = true;
      setListFeedback(error?.name === "TimeoutError" ? "1С не ответила вовремя." : (error?.message || "Не удалось загрузить покупателей."), "error");
    } finally {
      if (controller !== listController) return;
      listLoading = false;
      if (listLoadingEl && !searchDebounce) listLoadingEl.hidden = true;
      if (moreLoadingEl) moreLoadingEl.hidden = true;
      moreBtn.hidden = !listHasMore;
      moreBtn.disabled = false;
      moreBtn.textContent = "Показать ещё";
      moreWrap.hidden = !listHasMore || !listItems.length;
      if (listHasMore && !listAutoLoadPaused && listItems.length) scheduleListAutoLoadCheck();
    }
  };

  const renderCardHero = (customer) => {
    if (!customer) {
      cardHero.hidden = true;
      return;
    }
    cardHero.hidden = false;
    const head = el("div", undefined, "customer-card-hero__head");
    const titleGroup = el("div", undefined, "customer-card-hero__title-group");
    titleGroup.append(el("h3", customer.name || "Покупатель", "customer-card-hero__title"));
    titleGroup.append(el(
      "span",
      customer.isLegalEntity ? "Юр. лицо" : "Физ. лицо",
      `customers-badge ${customer.isLegalEntity ? "customers-badge--legal" : "customers-badge--individual"}`,
    ));
    if (customer.inactive) {
      titleGroup.append(el("span", "Недействителен", "customers-badge customers-badge--inactive"));
    }
    if (customer.plate) {
      titleGroup.append(el("span", customer.plate, "customers-badge customers-badge--plate"));
    }
    head.append(titleGroup);

    const facts = el("div", undefined, "customer-card-facts");
    const addFact = (label, contentNode) => {
      const box = el("div", undefined, "customer-card-fact");
      box.append(el("span", `${label}:`, "customer-card-fact__label"), contentNode);
      facts.append(box);
    };

    if (customer.phone) {
      const wrap = el("span");
      const link = el("a", customer.phone);
      link.href = `tel:${customer.phone.replace(/[^+\d]/g, "")}`;
      const cp = el("button", "Копировать", "customer-copy-btn");
      cp.type = "button";
      cp.addEventListener("click", () => copyTextWithFeedback(customer.phone, cp));
      wrap.append(link, " ", cp);
      addFact("Телефон", wrap);
    }
    if (customer.contactName) addFact("Контакт", el("span", customer.contactName));
    if (customer.vin) {
      const wrap = el("span");
      const cp = el("button", "Копировать", "customer-copy-btn");
      cp.type = "button";
      cp.addEventListener("click", () => copyTextWithFeedback(customer.vin, cp));
      wrap.append(el("span", customer.vin, "customers-mono"), " ", cp);
      addFact("VIN", wrap);
    }
    if (customer.vehicleBrand || customer.vehicleModel || customer.vehicleYear) {
      const vehicleText = [customer.vehicleBrand, customer.vehicleModel, customer.vehicleYear ? `${customer.vehicleYear} г.` : ""].filter(Boolean).join(" ");
      if (vehicleText) addFact("Автомобиль", el("span", vehicleText));
    }
    if (customer.inn) {
      const innText = customer.kpp ? `${customer.inn} / КПП ${customer.kpp}` : customer.inn;
      addFact("ИНН", el("span", innText, "customers-mono"));
    }

    cardHero.replaceChildren(head);
    if (facts.childElementCount) cardHero.append(facts);
    if (customer.comment) {
      cardHero.append(el("p", customer.comment, "customer-card-comment"));
    }
  };

  const renderContracts = () => {
    const contracts = currentCard?.contracts ?? [];
    const isLegal = currentCard?.customer?.isLegalEntity === true;
    if (!contracts.length && !isLegal) {
      contractsPanel.hidden = true;
      return;
    }
    contractsPanel.hidden = false;
    contractsTitle.textContent = `Договоры (${contracts.length})`;
    contractsFilter.hidden = contracts.length <= 6;

    const term = contractsFilterText.trim().toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
    const filtered = term
      ? contracts.filter((c) => `${c.name} ${c.plate} ${c.vin} ${c.vehicleBrand} ${c.vehicleModel}`.toLocaleLowerCase("ru-RU").replace(/ё/g, "е").includes(term))
      : contracts;

    const frag = document.createDocumentFragment();

    // Always include "All contracts / Whole customer" card first
    const allCard = el("button", undefined, "customer-contract-card");
    allCard.type = "button";
    allCard.dataset.contractSelect = "";
    allCard.setAttribute("aria-pressed", String(!currentContractId));
    allCard.append(
      el("span", "Весь покупатель", "customer-contract-card__name"),
      el("span", "Все договоры и документы", "customer-contract-card__meta"),
    );
    allCard.addEventListener("click", () => selectScope(""));
    frag.append(allCard);

    for (const contract of filtered) {
      const card = el("button", undefined, "customer-contract-card");
      card.type = "button";
      card.dataset.contractSelect = contract.id;
      card.setAttribute("aria-pressed", String(currentContractId === contract.id));

      const nameEl = el("span", contract.name || "Без названия", "customer-contract-card__name");
      const meta = el("div", undefined, "customer-contract-card__meta");
      if (contract.plate) meta.append(el("span", contract.plate, "customers-badge customers-badge--plate"));
      if (contract.vin) meta.append(el("span", `VIN: ${contract.vin}`, "customers-mono"));
      if (contract.documentsCount > 0) meta.append(el("span", pluralDocs(contract.documentsCount)));
      if (contract.lastDocumentDate) meta.append(el("span", `посл. ${formatShortDocDate(contract.lastDocumentDate)}`));
      if (contract.inactive) meta.append(el("span", "Недейств.", "customers-badge customers-badge--inactive"));
      card.append(nameEl, meta);
      card.addEventListener("click", () => selectScope(contract.id));
      frag.append(card);
    }

    if (term && !filtered.length) {
      frag.append(el("div", "Договоры по фильтру не найдены.", "customers-cell-muted"));
    }

    contractsGrid.replaceChildren(frag);
  };

  const loadHistory = async (customerId, contractId, query = "", { resetTab = false, resetSearch = false, force = false } = {}) => {
    const cacheKey = `${customerId}|${contractId}|${query}`;
    if (!force && historyCache.has(cacheKey)) {
      historyPanel.setData(historyCache.get(cacheKey), { resetTab, resetSearch });
      return;
    }

    historyController?.abort();
    const controller = new AbortController();
    historyController = controller;
    historyPanel.setLoading("Загружаем товары и работы из 1С…", { keepData: Boolean(query) });

    const params = new URLSearchParams();
    if (contractId) params.set("contractId", contractId);
    if (query) params.set("query", query);
    const qs = params.toString();

    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}/history${qs ? `?${qs}` : ""}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller !== historyController || currentCustomerId !== customerId || currentContractId !== contractId) return;
      if (!res.ok) throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить товары и работы.");
      historyCache.set(cacheKey, payload);
      historyPanel.setData(payload, { resetTab, resetSearch });
    } catch (error) {
      if (error?.name === "AbortError" || controller !== historyController || currentCustomerId !== customerId) return;
      historyPanel.setError(error?.name === "TimeoutError" ? "1С не ответила вовремя." : (error?.message || "Не удалось загрузить товары и работы."));
    }
  };

  const loadHistoryMore = async (customerId, contractId, tab, data) => {
    const controller = historyController ?? new AbortController();
    historyController = controller;
    const params = new URLSearchParams();
    if (contractId) params.set("contractId", contractId);
    if (data.query) params.set("query", data.query);
    if (tab === "goods") params.set("goodsOffset", String(data.goods.length));
    else params.set("worksOffset", String(data.works.length));

    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}/history?${params.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller !== historyController || currentCustomerId !== customerId || currentContractId !== contractId) return;
      if (!res.ok) throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось догрузить данные.");
      historyPanel.appendData(tab, payload);
    } catch (error) {
      if (error?.name === "AbortError" || controller !== historyController || currentCustomerId !== customerId) return;
      historyPanel.setError(error?.message || "Не удалось догрузить данные.");
    }
  };

  const loadCard = async (customerId) => {
    cardController?.abort();
    cardController = new AbortController();
    setDetailFeedback("Загружаем карточку покупателя из 1С…", "info");
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}`, {
        cache: "no-store",
        signal: AbortSignal.any([cardController.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (currentCustomerId !== customerId) return;
      if (!res.ok || !payload?.customer) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить карточку покупателя.");
      }
      currentCard = payload;
      setDetailFeedback("");
      renderCardHero(payload.customer);
      renderContracts();
    } catch (error) {
      if (error?.name === "AbortError" || currentCustomerId !== customerId) return;
      setDetailFeedback(error?.name === "TimeoutError" ? "1С не ответила вовремя." : (error?.message || "Не удалось загрузить карточку покупателя."), "error");
    }
  };

  const selectScope = (contractId) => {
    currentContractId = contractId || "";
    renderContracts();
    void loadHistory(currentCustomerId, currentContractId, "", { resetTab: true, resetSearch: true });
  };

  const openCustomer = (customerId, { contractId = "", returnTo = null, fallbackName = "" } = {}) => {
    mode = "detail";
    currentCustomerId = customerId;
    currentContractId = contractId || "";
    returnContext = returnTo;
    currentCard = null;
    contractsFilterText = "";
    contractsFilter.value = "";
    contractsPanel.hidden = true;
    cardHero.hidden = !fallbackName;
    if (fallbackName) {
      cardHero.replaceChildren(el("h3", fallbackName, "customer-card-hero__title"));
    }
    historyPanel.reset();
    syncMode();
    // Parallel fetch: card + requested history load simultaneously (zero waterfall!)
    void loadCard(customerId);
    void loadHistory(customerId, currentContractId, "", { resetTab: true, resetSearch: true });
  };

  // Wire up list events
  clientTypeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.customerType;
      if (!next || next === listClientType) return;
      listClientType = next;
      clientTypeButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.customerType === next)));
      void loadList();
    });
  });

  searchInput.addEventListener("input", () => {
    listQuery = searchInput.value.trim();
    searchClear.hidden = !searchInput.value;
    clearTimeout(searchDebounce);
    listController?.abort();
    listController = null;
    listLoading = false;
    showListSearching();
    searchDebounce = setTimeout(() => {
      searchDebounce = null;
      void loadList();
    }, 250);
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchInput.blur();
      clearTimeout(searchDebounce);
      searchDebounce = null;
      listQuery = searchInput.value.trim();
      void loadList();
    }
  });

  searchClear.addEventListener("click", () => {
    clearTimeout(searchDebounce);
    searchInput.value = "";
    listQuery = "";
    searchClear.hidden = true;
    void loadList();
    searchInput.focus();
  });

  includeInactiveCheck.addEventListener("change", () => {
    listIncludeInactive = includeInactiveCheck.checked;
    void loadList();
  });

  refreshBtn.addEventListener("click", () => { void loadList(); });
  moreBtn.addEventListener("click", () => {
    listAutoLoadPaused = false;
    void loadList({ append: true });
  });
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) maybeAutoLoadList();
    }, { rootMargin: "320px 0px" }).observe(moreWrap);
  }

  // Wire up detail view events
  backBtn.addEventListener("click", () => {
    cardController?.abort();
    historyController?.abort();
    mode = "list";
    returnContext = null;
    syncMode();
    if (!listLoaded) void loadList();
  });

  returnRepairBtn.addEventListener("click", () => {
    const ctx = returnContext;
    if (!ctx) return;
    returnContext = null;
    syncMode();
    onReturnToRepair?.(ctx);
  });

  detailRefreshBtn.addEventListener("click", () => {
    if (!currentCustomerId) return;
    for (const key of [...historyCache.keys()]) {
      if (key.startsWith(`${currentCustomerId}|`)) historyCache.delete(key);
    }
    void loadCard(currentCustomerId);
    void loadHistory(currentCustomerId, currentContractId, historyPanel.getSearchQuery(), { resetTab: false, resetSearch: false, force: true });
  });

  contractsFilter.addEventListener("input", () => {
    contractsFilterText = contractsFilter.value;
    renderContracts();
  });

  syncMode();

  return {
    setActive(isActive) {
      active = Boolean(isActive);
      if (active && mode === "list" && !listLoaded) {
        void loadList();
      }
    },
    openFromRepair({ customerId, contractId = "", customerName = "", returnTo = null }) {
      if (!customerId) return;
      openCustomer(customerId, { contractId, returnTo, fallbackName: customerName });
    },
  };
}
