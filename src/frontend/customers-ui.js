import {
  createCopyValueButton,
  createCustomerDocumentDialog,
  createCustomerHistoryPanel,
  formatDocumentFullTitle,
  formatShortDocDate,
} from "./customer-history-view.js?v=customers-5";
import { attachPcListKeyboardNav, dgConfirmDialog, showDocLoadingOverlay } from "./onec-ui-kit.js?v=dg-kit-34";
import { createCustomersPcList } from "./customers-pc-ui.js?v=dg-cust-3";
import { createCustomerCardPcView } from "./customer-card-pc-ui.js?v=dg-cust-card-9";

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (className) node.className = className;
  return node;
}

function pluralDocs(count) {
  const n = Math.abs(Number(count) || 0) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return `${count} документов`;
  if (n1 > 1 && n1 < 5) return `${count} документа`;
  if (n1 === 1) return `${count} документ`;
  return `${count} документов`;
}

export function sortContractsByRecent(contracts) {
  return [...contracts].sort((a, b) => {
    const inactiveDiff = Number(Boolean(a.inactive)) - Number(Boolean(b.inactive));
    if (inactiveDiff !== 0) return inactiveDiff;
    const aDate = typeof a.lastDocumentDate === "string" ? a.lastDocumentDate : "";
    const bDate = typeof b.lastDocumentDate === "string" ? b.lastDocumentDate : "";
    if (aDate && bDate && aDate !== bDate) return bDate.localeCompare(aDate);
    if (aDate !== bDate) return aDate ? -1 : 1;
    const countDiff = (Number(b.documentsCount) || 0) - (Number(a.documentsCount) || 0);
    if (countDiff !== 0) return countDiff;
    return String(a.name || "").localeCompare(String(b.name || ""), "ru-RU");
  });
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
  const pcMount = section.querySelector("#customers-pc-mount");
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

  // Detail & History view elements
  const detailView = section.querySelector("#customers-detail-view");
  const pcCardMount = section.querySelector("#customers-card-pc-mount");
  const returnRepairBtn = section.querySelector("#customers-return-repair-btn");
  const backBtn = section.querySelector("#customers-back-btn");
  const detailRefreshBtn = section.querySelector("#customers-detail-refresh-btn");
  const cardSection = section.querySelector("#customers-card-section");
  const detailFeedback = section.querySelector("#customers-detail-feedback");
  const cardHero = section.querySelector("#customers-card-hero");
  const contractsPanel = section.querySelector("#customers-contracts-panel");
  const contractsCountBadge = section.querySelector("#customers-contracts-count");
  const contractsFilter = section.querySelector("#customers-contracts-filter");
  const contractsList = section.querySelector("#customers-contracts-grid");
  const historyView = section.querySelector("#customers-history-view");
  const historyHeader = section.querySelector("#customers-history-header");
  const historyHost = section.querySelector("#customers-history-host");

  const docDialog = createCustomerDocumentDialog({ productPricing });

  let active = false;
  let listLoaded = false;
  let listClientType = "all";
  let listQuery = "";
  let listIncludeInactive = false;
  let listSortKey = "name";
  let listSortDir = "asc";
  let listOffset = 0;
  let listItems = [];
  let listHasMore = false;
  let listTotalCount = null;
  let listLoading = false;
  let listAutoLoadPaused = false;
  let listController = null;
  let searchDebounce = null;

  // Detail / History state
  let mode = "list"; // "list" | "detail" | "history"
  let currentCustomerId = "";
  let currentCustomerFallbackName = "";
  let currentContractId = "";
  let currentContractFallbackName = "";
  let currentCard = null; // { customer, contracts }
  let currentHistoryData = null;
  let contractsFilterText = "";
  let returnContext = null;
  let pickerReturnFlow = null;
  let cardController = null;
  let historyController = null;
  const historyCache = new Map(); // key: `${customerId}|${contractId}|${query}`

  const openHistoryDocument = (row, trigger) => {
    if (isDesktopListMode()) {
      const bridge = window.__aggregatorRepairsBridge;
      if (row.documentType === "workOrder") {
        const customerName = currentCustomerFallbackName || currentCard?.customer?.name || "";
        const isArchived = /завершен|завершён|отменен|отменён/i.test(String(row.documentStatus || ""));
        const activeSnap = typeof bridge?.getSnapshot === "function" ? bridge.getSnapshot() : null;
        const inActiveList = Boolean(activeSnap?.workOrders?.some((w) => w.documentId === row.documentId));
        if ((isArchived || !inActiveList) && typeof bridge?.openArchiveOrder === "function") {
          bridge.openArchiveOrder({
            documentId: row.documentId,
            documentType: "workOrder",
            number: row.documentNumber || "",
            date: row.date || "",
            status: row.documentStatus || "Завершен успешно",
            customerName,
            contractName: row.contractName || "",
            vehicleName: row.contractName || customerName,
          });
          return;
        }
        if (typeof bridge?.openWorkOrder === "function") {
          bridge.openWorkOrder({
            documentId: row.documentId,
            number: row.documentNumber || "",
            date: row.date || "",
            vehicleName: row.contractName || customerName,
          });
          return;
        }
      }
      if (row.documentType === "order") {
        const customerName = currentCustomerFallbackName || currentCard?.customer?.name || "";
        const isArchived = /завершен|завершён|отменен|отменён/i.test(String(row.documentStatus || ""));
        if (isArchived && typeof bridge?.openArchiveOrder === "function") {
          bridge.openArchiveOrder({
            documentId: row.documentId,
            documentType: "order",
            number: row.documentNumber || "",
            date: row.date || "",
            status: row.documentStatus || "Завершен успешно",
            customerName,
            contractName: row.contractName || "",
            vehicleName: row.contractName || customerName,
          });
          return;
        }
        if (typeof bridge?.openCustomerOrder === "function") {
          bridge.openCustomerOrder({
            documentId: row.documentId,
            number: row.documentNumber || "",
            date: row.date || "",
            customerName,
          });
          return;
        }
      }
    }
    const docType = row.documentType === "receipt" ? "receipt" : "order";
    docDialog.open({
      url: `/api/customers/documents/${encodeURIComponent(row.documentId)}?type=${docType}`,
      title: formatDocumentFullTitle(row.documentType, row.documentNumber, row.date),
      number: row.documentNumber,
      trigger,
    });
  };

  const historyPanel = createCustomerHistoryPanel(historyHost, {
    productPricing,
    showHeader: false,
    onOpenDocument(row, trigger) {
      openHistoryDocument(row, trigger);
    },
    onSelectContract(contractId, contractName) {
      if (!currentCustomerId || !contractId || contractId === currentContractId) return;
      openHistoryView(contractId, { contractName: contractName || "" });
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

  let lastListFeedback = { message: "", tone: "info" };
  const setListFeedback = (message, tone = "info", { skipRender = false } = {}) => {
    lastListFeedback = { message: message || "", tone: tone || "info" };
    listFeedback.textContent = message || "";
    listFeedback.hidden = !message;
    if (tone) listFeedback.dataset.tone = tone;
    else delete listFeedback.dataset.tone;
    if (!skipRender) pcList?.updateStatus();
  };

  const setDetailFeedback = (message, tone = "info") => {
    detailFeedback.textContent = message || "";
    detailFeedback.hidden = !message;
    if (tone) detailFeedback.dataset.tone = tone;
    else delete detailFeedback.dataset.tone;
  };

  let pcCard = null;
  const syncMode = () => {
    section.classList.toggle("dg-customers-list-active", mode === "list");
    section.classList.toggle("dg-customers-card-active", mode !== "list");
    listView.hidden = mode !== "list";
    detailView.hidden = mode === "list";
    cardSection.hidden = mode !== "detail";
    historyView.hidden = mode !== "history";
    section.querySelector("#customers-main-btn").setAttribute("aria-pressed", String(mode === "detail"));
    section.querySelector("#customers-open-all-history-btn").setAttribute("aria-pressed", String(mode === "history"));
    backBtn.textContent = mode === "history" ? "← К покупателю" : "← К списку покупателей";
    detailRefreshBtn.setAttribute(
      "aria-label",
      mode === "history" ? "Обновить товары и работы из 1С" : "Обновить данные покупателя из 1С",
    );
    if (returnContext) {
      const labelPrefix = returnContext.type === "archiveOrder"
        ? (returnContext.documentType === "order" ? "к заказу" : "к заказ-наряду (архив)")
        : "к заказ-наряду";
      const shortNum = (returnContext.number || "").match(/[\d\s]+$/)?.[0].replace(/\s/g, "").replace(/^0+(?=\d)/, "") || returnContext.number || "";
      const retLabel = shortNum ? `← Вернуться ${labelPrefix} № ${shortNum}` : `← Вернуться ${labelPrefix}`;
      returnRepairBtn.textContent = retLabel;
      returnRepairBtn.hidden = false;
      pcCard?.setReturnLabel(isDesktopListMode() ? retLabel : "");
    } else {
      returnRepairBtn.hidden = true;
      pcCard?.setReturnLabel("");
    }
    window.dispatchEvent(new CustomEvent("aggregator:customers-tabs-changed"));
  };

  let pcList = null;
  let selectedListCustomerId = "";
  const syncCustomerSelection = () => {
    for (const li of rowsBody.children) {
      const btn = li.querySelector(".customers-list-item");
      const active = li.dataset.customerId === selectedListCustomerId;
      btn?.classList.toggle("is-selected", active);
      btn?.setAttribute("aria-selected", String(active));
    }
  };
  const isDesktopListMode = () => document.documentElement.classList.contains("desktop-workspace");
  attachPcListKeyboardNav({
    isActive: () => mode === "list" && section.isConnected && !section.hidden && !section.closest("[hidden]") && listItems.length > 0,
    openOnF2: true,
    moveSelection: (dir) => {
      if (isDesktopListMode() && pcList) {
        pcList.moveSelection(dir);
        return;
      }
      if (!listItems.length) return;
      const curIdx = listItems.findIndex((it) => it.id === selectedListCustomerId);
      let nextIdx = 0;
      if (dir === "top") nextIdx = 0;
      else if (dir === "end") nextIdx = listItems.length - 1;
      else if (dir === "up") nextIdx = curIdx <= 0 ? 0 : curIdx - 1;
      else if (dir === "down") nextIdx = curIdx < 0 ? 0 : Math.min(listItems.length - 1, curIdx + 1);
      selectedListCustomerId = listItems[nextIdx].id;
      syncCustomerSelection();
      const targetLi = rowsBody.querySelector(`li[data-customer-id="${CSS.escape(selectedListCustomerId)}"]`);
      const targetBtn = targetLi?.querySelector(".customers-list-item");
      targetLi?.scrollIntoView({ block: "nearest" });
      targetBtn?.focus({ preventScroll: true });
    },
    openSelected: () => {
      const targetId = isDesktopListMode() && pcList ? pcList.getSelectedId() : selectedListCustomerId;
      const found = listItems.find((it) => it.id === targetId);
      if (!found) return false;
      openCustomer(found.id, { fallbackName: found.name });
      return true;
    },
    onDelete: () => {
      if (!isDesktopListMode() || !pcList) return false;
      const targetId = pcList.getSelectedId();
      const found = listItems.find((it) => it.id === targetId);
      if (!found) return false;
      void handleDeleteCustomer(found);
      return true;
    },
  });

  const renderList = (opts = {}) => {
    const selectEdge = typeof opts === "string" ? opts : (opts.selectEdge || "");
    const preserveScroll = typeof opts === "object" && Boolean(opts.preserveScroll);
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
      const li = el("li", undefined, "customers-list__entry");
      li.dataset.customerId = item.id;

      const rowBtn = el("button", undefined, "customers-list-item");
      rowBtn.type = "button";
      rowBtn.addEventListener("click", () => {
        if (isDesktopListMode()) {
          selectedListCustomerId = item.id;
          syncCustomerSelection();
          return;
        }
        openCustomer(item.id, { fallbackName: item.name });
      });
      rowBtn.addEventListener("dblclick", () => {
        openCustomer(item.id, { fallbackName: item.name });
      });

      const body = el("span", undefined, "customers-list-item__body");
      body.append(el("span", item.name || "—", "customers-list-item__name"));

      const meta = el("span", undefined, "customers-list-item__meta");
      meta.append(el("span", item.isLegalEntity ? "Юр. лицо" : "Физ. лицо", "customers-list-item__type"));
      if (item.inactive) {
        meta.append(el("span", "Недействителен", "customers-list-item__inactive"));
      }
      body.append(meta);

      const arrow = el("span", "›", "customers-list-item__arrow");
      arrow.setAttribute("aria-hidden", "true");

      rowBtn.append(body, arrow);
      li.append(rowBtn);
      frag.append(li);
    }

    rowsBody.replaceChildren(frag);
    syncCustomerSelection();
    tableWrap.hidden = false;
    if (listLoadingEl) listLoadingEl.hidden = true;
    if (moreLoadingEl) moreLoadingEl.hidden = true;
    moreBtn.hidden = !listHasMore;
    moreWrap.hidden = !listHasMore;
    pcList?.render({ selectEdge, preserveScroll });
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
    setListFeedback("", "info", { skipRender: true });
    pcList?.render();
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

  const handleDeleteCustomer = async (item) => {
    if (!item?.id) return false;
    const confirmed = await dgConfirmDialog({
      title: "Пометить на удаление",
      text: `Пометить покупателя «${item.name || "—"}» на удаление в 1С?`,
      confirmLabel: "Пометить на удаление",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!confirmed) return false;
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(item.id)}/deletion-mark`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mark: true }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось пометить покупателя на удаление.");
      }
      listItems = listItems.filter((it) => it.id !== item.id);
      if (typeof listTotalCount === "number" && listTotalCount > 0) listTotalCount -= 1;
      setListFeedback(listItems.length ? "" : "Покупатели не найдены.");
      renderList();
      return true;
    } catch (error) {
      const msg = error?.message || "Не удалось пометить покупателя на удаление.";
      setListFeedback(msg, "error");
      if (mode === "detail") {
        await dgConfirmDialog({ title: "Пометка на удаление", text: msg, confirmLabel: "Понятно", alertOnly: true });
      }
      return false;
    }
  };

  const loadList = async ({ append = false, prepend = false, tail = false, selectEdge = "" } = {}) => {
    if (append && (listLoading || !listHasMore || searchDebounce || !listItems.length)) return;
    if (prepend && (listLoading || listOffset <= 0 || searchDebounce || !listItems.length)) return;
    if (!append && !prepend) {
      clearTimeout(searchDebounce);
      searchDebounce = null;
    }
    listController?.abort();
    const controller = new AbortController();
    listController = controller;
    listLoading = true;
    if (!append && !prepend) lastListLoadAt = Date.now();
    listAutoLoadPaused = false;

    if (append) {
      moreWrap.hidden = false;
      if (moreLoadingEl) moreLoadingEl.hidden = false;
      moreBtn.hidden = true;
    } else if (!prepend) {
      showListSearching();
    }

    const nextPrependOffset = prepend ? Math.max(0, listOffset - 50) : 0;
    const pageLimit = prepend ? (listOffset - nextPrependOffset) : 50;
    const offset = append ? listOffset + listItems.length : (prepend ? nextPrependOffset : 0);
    const params = new URLSearchParams({
      clientType: listClientType,
      offset: String(offset),
      limit: String(pageLimit),
    });
    if (listQuery) params.set("query", listQuery);
    if (listIncludeInactive) params.set("includeInactive", "1");
    if (listSortKey && listSortKey !== "name") params.set("sort", listSortKey);
    if (listSortDir && listSortDir !== "asc") params.set("direction", listSortDir);
    if (tail) params.set("tail", "1");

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
      if (append) {
        listItems = [...listItems, ...payload.items];
      } else if (prepend) {
        const seenIds = new Set(listItems.map((it) => it.id));
        const fresh = payload.items.filter((it) => !seenIds.has(it.id));
        listItems = [...fresh, ...listItems];
        listOffset = nextPrependOffset;
      } else {
        listItems = payload.items;
        listOffset = typeof payload.offset === "number" ? payload.offset : 0;
      }
      if (!prepend) {
        listHasMore = !tail && payload.hasMore === true && payload.items.length > 0;
      }
      if (typeof payload.totalCount === "number") listTotalCount = payload.totalCount;
      setListFeedback(listItems.length ? "" : (listQuery ? "По вашему запросу покупатели не найдены." : "Покупатели не найдены."), "info", { skipRender: true });
      renderList({ selectEdge, preserveScroll: prepend });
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
      pcList?.updateStatus();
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
    const identity = el("div", undefined, "customer-card-hero__identity");
    identity.append(el("h3", customer.name || "Покупатель", "customer-card-hero__title"));

    const subline = el("div", undefined, "customer-card-hero__subline");
    subline.append(el("span", customer.isLegalEntity ? "Юр. лицо" : "Физ. лицо", "customers-list-item__type"));
    if (customer.inactive) {
      subline.append(el("span", "Недействителен", "customers-list-item__inactive"));
    }
    identity.append(subline);

    head.append(identity);

    const facts = el("div", undefined, "customer-card-facts");
    const addFact = (label, contentNode) => {
      const box = el("div", undefined, "customer-card-fact");
      box.append(el("span", `${label}:`, "customer-card-fact__label"), contentNode);
      facts.append(box);
    };

    if (customer.phone) {
      const link = el("a", customer.phone, "customer-card-fact__phone");
      link.href = `tel:${customer.phone.replace(/[^+\d]/g, "")}`;
      addFact("Телефон", link);
    }
    if (customer.contactName) addFact("Контакт", el("span", customer.contactName));
    if (customer.vin) {
      addFact("VIN", createCopyValueButton(customer.vin, { label: "VIN" }));
    }
    if (customer.vehicleBrand || customer.vehicleModel || customer.vehicleYear) {
      const vehicleText = [customer.vehicleBrand, customer.vehicleModel, customer.vehicleYear ? `${customer.vehicleYear} г.` : ""].filter(Boolean).join(" ");
      if (vehicleText) addFact("Автомобиль", el("span", vehicleText));
    }
    if (customer.inn) {
      const innWrap = el("span", undefined, "customer-card-fact__inline");
      innWrap.append(createCopyValueButton(customer.inn, { label: "ИНН" }));
      if (customer.kpp) {
        innWrap.append(
          el("span", "/ КПП", "customer-card-fact__label"),
          createCopyValueButton(customer.kpp, { label: "КПП" }),
        );
      }
      addFact("ИНН", innWrap);
    }

    cardHero.replaceChildren(head);
    if (facts.childElementCount) cardHero.append(facts);
    if (customer.comment) {
      cardHero.append(el("p", customer.comment, "customer-card-comment"));
    }
  };

  const renderContracts = () => {
    const rawContracts = currentCard?.contracts ?? [];
    const isLegal = currentCard?.customer?.isLegalEntity === true;
    if (!rawContracts.length && !isLegal) {
      contractsPanel.hidden = true;
      return;
    }

    const sortedContracts = sortContractsByRecent(rawContracts);
    contractsPanel.hidden = false;
    if (contractsCountBadge) {
      contractsCountBadge.textContent = String(sortedContracts.length);
      contractsCountBadge.hidden = false;
    }
    contractsFilter.hidden = sortedContracts.length <= 5;

    const term = contractsFilterText.trim().toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
    const filtered = term
      ? sortedContracts.filter((c) => `${c.name} ${c.plate} ${c.vin} ${c.vehicleBrand} ${c.vehicleModel}`.toLocaleLowerCase("ru-RU").replace(/ё/g, "е").includes(term))
      : sortedContracts;

    const frag = document.createDocumentFragment();
    if (!sortedContracts.length) {
      frag.append(el("li", "Договоров пока нет.", "customer-contracts-empty"));
    } else if (term && !filtered.length) {
      frag.append(el("li", "Договоры по фильтру не найдены.", "customer-contracts-empty"));
    } else {
      for (const contract of filtered) {
        const li = el("li", undefined, "customer-contract-item");
        const rowBtn = el("button", undefined, "customer-contract-row");
        rowBtn.type = "button";
        rowBtn.dataset.contractSelect = contract.id;

        const body = el("span", undefined, "customer-contract-row__body");
        const nameLine = el("span", undefined, "customer-contract-row__name-line");
        nameLine.append(el("span", contract.name || "Без названия", "customer-contract-row__name"));
        if (contract.inactive) {
          nameLine.append(el("span", "Недействителен", "customers-list-item__inactive"));
        }

        const meta = el("span", undefined, "customer-contract-row__meta");
        if (contract.documentsCount > 0) {
          meta.append(el("span", pluralDocs(contract.documentsCount)));
        }
        if (contract.lastDocumentDate) {
          meta.append(el("span", `Последний ${formatShortDocDate(contract.lastDocumentDate)}`));
        }
        if (!meta.childElementCount) {
          meta.append(el("span", "Документов нет", "customer-contract-row__empty"));
        }

        body.append(nameLine, meta);

        const arrow = el("span", "›", "customers-list-item__arrow");
        arrow.setAttribute("aria-hidden", "true");

        rowBtn.append(body, arrow);
        rowBtn.addEventListener("click", () => openHistoryView(contract.id, { contractName: contract.name }));
        li.append(rowBtn);
        frag.append(li);
      }
    }

    contractsList.replaceChildren(frag);
  };

  const renderHistoryHeader = () => {
    const customer = currentCard?.customer || currentHistoryData?.customer || null;
    const contractFromCard = currentContractId
      ? (currentCard?.contracts || []).find((c) => c.id === currentContractId) || null
      : null;
    const contractFromHistory = currentContractId && currentHistoryData?.contract?.id === currentContractId
      ? currentHistoryData.contract
      : null;
    const contract = contractFromCard || contractFromHistory;

    const customerName = customer?.name || currentCustomerFallbackName || "Покупатель";
    const contractName = contract?.name || currentContractFallbackName || "";
    const vin = currentContractId ? (contract?.vin || "") : (customer?.vin || "");

    const head = el("div", undefined, "customer-history-header__main");
    head.append(el("h3", "Товары и работы", "customer-history-header__title"));

    const scopeRow = el("div", undefined, "customer-history-header__scope");
    if (currentContractId) {
      const scopeLabel = el("span", `Договор: ${contractName || "загрузка…"}`, "customer-history-scope__pill");
      scopeRow.append(scopeLabel);
      if (customerName) {
        scopeRow.append(el("span", customerName, "customer-history-header__parent"));
      }
    } else {
      scopeRow.append(el("span", customerName, "customer-history-header__entity"));
      scopeRow.append(el("span", "Весь контрагент", "customer-history-scope__pill"));
    }

    if (vin) {
      const vinBox = el("span", undefined, "customer-history-header__vin");
      vinBox.append(el("span", "VIN:", "customer-card-fact__label"), createCopyValueButton(vin, { label: "VIN" }));
      scopeRow.append(vinBox);
    }

    head.append(scopeRow);
    historyHeader.replaceChildren(head);
  };

  const loadHistory = async (customerId, contractId, query = "", { resetTab = false, resetSearch = false, force = false } = {}) => {
    const cacheKey = `${customerId}|${contractId}|${query}`;
    if (!force && historyCache.has(cacheKey)) {
      const cached = historyCache.get(cacheKey);
      currentHistoryData = cached;
      renderHistoryHeader();
      historyPanel.setData(cached, { resetTab, resetSearch });
      if (isDesktopListMode()) pcCard?.setHistory(cached, { contractId, contractName: currentContractFallbackName });
      return;
    }

    historyController?.abort();
    const controller = new AbortController();
    historyController = controller;
    currentHistoryData = null;
    renderHistoryHeader();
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
      currentHistoryData = payload;
      renderHistoryHeader();
      historyPanel.setData(payload, { resetTab, resetSearch });
      if (isDesktopListMode()) pcCard?.setHistory(payload, { contractId, contractName: currentContractFallbackName });
    } catch (error) {
      if (error?.name === "AbortError" || controller !== historyController || currentCustomerId !== customerId) return;
      const errMsg = error?.name === "TimeoutError" ? "1С не ответила вовремя." : (error?.message || "Не удалось загрузить товары и работы.");
      historyPanel.setError(errMsg);
      if (isDesktopListMode()) pcCard?.setBanner(errMsg, "error");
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

  let lastListLoadAt = 0;
  let lastCardLoadAt = 0;
  let cardLoading = false;
  const loadCard = async (customerId) => {
    cardController?.abort();
    const controller = new AbortController();
    cardController = controller;
    cardLoading = true;
    lastCardLoadAt = Date.now();
    setDetailFeedback("Загружаем карточку покупателя из 1С…", "info");
    const loadingOverlay = isDesktopListMode() && !currentCard
      ? showDocLoadingOverlay(section, {
        title: "Открытие карточки покупателя",
        subtitle: "Загрузка данных из 1С…",
      })
      : null;
    try {
      const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller !== cardController || currentCustomerId !== customerId) return;
      if (!res.ok || !payload?.customer) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить карточку покупателя.");
      }
      currentCard = payload;
      setDetailFeedback("");
      renderCardHero(payload.customer);
      renderContracts();
      if (isDesktopListMode()) {
        pcCard?.setCard({
          customer: payload.customer,
          contracts: Array.isArray(payload.contracts) ? payload.contracts : [],
          returnLabel: returnRepairBtn.hidden ? "" : returnRepairBtn.textContent,
          preserveHistoryLoadingBanner: mode === "history" && !currentHistoryData,
        });
      }
      if (mode === "history") renderHistoryHeader();
    } catch (error) {
      if (error?.name === "AbortError" || controller !== cardController || currentCustomerId !== customerId) return;
      const errMsg = error?.name === "TimeoutError" ? "1С не ответила вовремя." : (error?.message || "Не удалось загрузить карточку покупателя.");
      setDetailFeedback(errMsg, "error");
      if (isDesktopListMode()) pcCard?.setBanner(errMsg, "error");
    } finally {
      loadingOverlay?.close();
      if (controller === cardController) cardLoading = false;
    }
  };

  const openHistoryView = (contractId = "", { contractName = "" } = {}) => {
    if (!currentCustomerId) return;
    mode = "history";
    currentContractId = contractId || "";
    currentContractFallbackName = contractName || "";
    currentHistoryData = null;
    historyPanel.reset();
    renderHistoryHeader();
    syncMode();
    if (isDesktopListMode()) {
      pcCard?.prepareOpen({
        tab: "history",
        customerId: currentCustomerId,
        customerName: currentCard?.customer?.name || currentCustomerFallbackName || "",
        contractId: currentContractId,
        contractName: currentContractFallbackName,
        returnLabel: returnRepairBtn.hidden ? "" : returnRepairBtn.textContent,
      });
    }
    void loadHistory(currentCustomerId, currentContractId, "", { resetTab: true, resetSearch: true });
  };

  const openCustomer = (customerId, { fallbackName = "", returnTo = null } = {}) => {
    historyController?.abort();
    mode = "detail";
    currentCustomerId = customerId;
    currentCustomerFallbackName = fallbackName || "";
    currentContractId = "";
    currentContractFallbackName = "";
    returnContext = returnTo;
    currentCard = null;
    currentHistoryData = null;
    contractsFilterText = "";
    contractsFilter.value = "";
    contractsPanel.hidden = true;
    cardHero.hidden = !fallbackName;
    if (fallbackName) {
      cardHero.replaceChildren(el("h3", fallbackName, "customer-card-hero__title"));
    }
    historyPanel.reset();
    syncMode();
    if (isDesktopListMode()) {
      pcCard?.prepareOpen({
        tab: "main",
        customerId,
        customerName: fallbackName || "",
        returnLabel: returnRepairBtn.hidden ? "" : returnRepairBtn.textContent,
      });
    }
    // Load ONLY the customer card & contracts list — Goods & Works open in their own separate form.
    void loadCard(customerId);
  };

  const openFromRepair = ({ customerId, contractId = "", customerName = "", contractName = "", returnTo = null }) => {
    if (!customerId) return;
    mode = "history";
    currentCustomerId = customerId;
    currentCustomerFallbackName = customerName || "";
    currentContractId = contractId || "";
    currentContractFallbackName = contractName || "";
    returnContext = returnTo;
    currentCard = null;
    currentHistoryData = null;
    contractsFilterText = "";
    contractsFilter.value = "";
    contractsPanel.hidden = true;
    cardHero.hidden = true;
    historyPanel.reset();
    renderHistoryHeader();
    syncMode();
    if (isDesktopListMode()) {
      pcCard?.prepareOpen({
        tab: "history",
        customerId,
        customerName: customerName || "",
        contractId: currentContractId,
        contractName: currentContractFallbackName,
        returnLabel: returnRepairBtn.hidden ? "" : returnRepairBtn.textContent,
      });
    }
    // Load history immediately and prefetch card in parallel so «← К покупателю» is instant.
    void loadHistory(customerId, currentContractId, "", { resetTab: true, resetSearch: true });
    void loadCard(customerId);
  };

  const applyClientType = (next) => {
    if (!next || next === listClientType) return;
    listClientType = next;
    clientTypeButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.customerType === next)));
    pcList?.syncFilters();
    void loadList();
  };

  const applyIncludeInactive = (checked) => {
    const next = Boolean(checked);
    if (next === listIncludeInactive) return;
    listIncludeInactive = next;
    includeInactiveCheck.checked = next;
    pcList?.syncFilters();
    void loadList();
  };

  const applySearchValue = (rawVal, { immediate = false } = {}) => {
    const raw = String(rawVal || "");
    if (searchInput.value !== raw) searchInput.value = raw;
    listQuery = raw.trim();
    searchClear.hidden = !raw;
    clearTimeout(searchDebounce);
    searchDebounce = null;
    if (immediate) {
      void loadList();
      return;
    }
    listController?.abort();
    listController = null;
    listLoading = false;
    showListSearching();
    searchDebounce = setTimeout(() => {
      searchDebounce = null;
      void loadList();
    }, 250);
  };

  pcList = createCustomersPcList({
    mountEl: pcMount,
    getItems: () => listItems,
    getTotalCount: () => listTotalCount,
    getListOffset: () => listOffset,
    getHasMore: () => listHasMore,
    getLoading: () => listLoading || Boolean(searchDebounce),
    getFeedback: () => lastListFeedback,
    getClientType: () => listClientType,
    setClientType: applyClientType,
    getIncludeInactive: () => listIncludeInactive,
    setIncludeInactive: applyIncludeInactive,
    getSearchValue: () => searchInput.value,
    setSearchValue: (val) => applySearchValue(val, { immediate: !val }),
    onRefresh: () => { void loadList(); },
    onServerSort: (key, dir) => {
      listSortKey = key || "name";
      listSortDir = dir === "desc" ? "desc" : "asc";
      void loadList({ selectEdge: "top" });
    },
    onJumpTop: () => { void loadList({ selectEdge: "top" }); },
    onJumpTail: () => { void loadList({ tail: true, selectEdge: "end" }); },
    onLoadPrev: () => {
      if (listOffset <= 0 || listLoading || searchDebounce || !listItems.length) return;
      void loadList({ prepend: true });
    },
    onLoadMore: () => {
      if (!listHasMore || listLoading || searchDebounce || !listItems.length) return;
      listAutoLoadPaused = false;
      void loadList({ append: true });
    },
    onDeleteCustomer: (item) => { void handleDeleteCustomer(item); },
    onCreateCustomer: () => {
      cardController?.abort();
      historyController?.abort();
      currentCustomerId = "";
      currentCustomerFallbackName = "Новый покупатель";
      currentContractId = "";
      currentContractFallbackName = "";
      currentCard = null;
      currentHistoryData = null;
      returnContext = null;
      mode = "detail";
      syncMode();
      pcCard?.openNew();
    },
    onOpenCustomer: (item) => {
      if (!item?.id) return;
      openCustomer(item.id, { fallbackName: item.name || "" });
    },
    onOpenHistory: (item) => {
      if (!item?.id) return;
      currentCustomerId = item.id;
      currentCustomerFallbackName = item.name || "";
      currentContractId = "";
      currentContractFallbackName = "";
      returnContext = null;
      openHistoryView("", { contractName: "" });
    },
  });

  pcCard = createCustomerCardPcView({
    mountEl: pcCardMount,
    onBackToList: () => {
      cardController?.abort();
      historyController?.abort();
      mode = "list";
      returnContext = null;
      syncMode();
      if (pickerReturnFlow) {
        const flow = pickerReturnFlow;
        pickerReturnFlow = null;
        flow.onCancel?.();
        return;
      }
      if (!listLoading && Date.now() - lastListLoadAt >= 250) void loadList();
    },
    onAfterSaveAndClose: (saved) => {
      if (!pickerReturnFlow) return false;
      const flow = pickerReturnFlow;
      pickerReturnFlow = null;
      mode = "list";
      returnContext = null;
      syncMode();
      flow.onCreated?.(saved.customer, Array.isArray(saved.contracts) ? saved.contracts : []);
      return true;
    },
    onReturnToRepair: () => {
      const ctx = returnContext;
      if (!ctx) return;
      returnContext = null;
      syncMode();
      onReturnToRepair?.(ctx);
    },
    onRefreshCard: () => {
      if (currentCustomerId) void loadCard(currentCustomerId);
    },
    onRefreshHistory: (contractId, query) => {
      if (!currentCustomerId) return;
      for (const key of [...historyCache.keys()]) {
        if (key.startsWith(`${currentCustomerId}|`)) historyCache.delete(key);
      }
      currentContractId = contractId || "";
      void loadHistory(currentCustomerId, currentContractId, query || "", { resetTab: false, resetSearch: false, force: true });
    },
    onLoadHistory: ({ contractId = "", query = "" } = {}) => {
      if (!currentCustomerId) return;
      currentContractId = contractId || "";
      void loadHistory(currentCustomerId, currentContractId, query || "", { resetTab: false, resetSearch: false });
    },
    onOpenDocument: (row, trigger) => {
      openHistoryDocument(row, trigger);
    },
    onSaveContract: async ({ customerId, contractId, payload }) => {
      const url = contractId
        ? `/api/customers/${encodeURIComponent(customerId)}/contracts/${encodeURIComponent(contractId)}`
        : `/api/customers/${encodeURIComponent(customerId)}/contracts`;
      const method = contractId ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.customer) {
        throw new Error(typeof data?.message === "string" ? data.message : "Не удалось сохранить договор.");
      }
      currentCard = { customer: data.customer, contracts: Array.isArray(data.contracts) ? data.contracts : [] };
      renderCardHero(currentCard.customer);
      renderContracts();
      return { ...currentCard, contractId: data.contractId || contractId || "" };
    },
    onDeleteCustomer: async (customer) => {
      const ok = await handleDeleteCustomer(customer);
      if (ok && mode === "detail") {
        mode = "list";
        syncMode();
      }
    },
    onDeleteContract: async ({ customerId, contract }) => {
      const res = await fetch(
        `/api/customers/${encodeURIComponent(customerId)}/contracts/${encodeURIComponent(contract.id)}/deletion-mark`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mark: true }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(typeof data?.message === "string" ? data.message : "Не удалось пометить договор на удаление.");
      }
      if (currentCard?.contracts) {
        currentCard = {
          ...currentCard,
          contracts: currentCard.contracts.filter((c) => c.id !== contract.id),
        };
        renderContracts();
      }
      return data;
    },
    onSaveCustomer: async ({ customerId, payload }) => {
      const url = customerId ? `/api/customers/${encodeURIComponent(customerId)}` : "/api/customers";
      const method = customerId ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.customer) {
        throw new Error(typeof data?.message === "string" ? data.message : "Не удалось сохранить покупателя.");
      }
      currentCustomerId = data.customer.id;
      currentCustomerFallbackName = data.customer.name;
      currentCard = { customer: data.customer, contracts: Array.isArray(data.contracts) ? data.contracts : [] };
      renderCardHero(currentCard.customer);
      renderContracts();
      const existingIdx = listItems.findIndex((it) => it.id === data.customer.id);
      const updatedSummary = {
        id: data.customer.id,
        name: data.customer.name,
        isLegalEntity: data.customer.isLegalEntity,
        inactive: data.customer.inactive,
        contactName: data.customer.contactName || "",
        phone: data.customer.phone || "",
        plate: data.customer.plate || "",
        vin: data.customer.vin || "",
        vehicleYear: data.customer.vehicleYear ?? null,
        inn: data.customer.inn || "",
        contractsCount: currentCard.contracts.length,
        matchedContracts: [],
      };
      if (existingIdx >= 0) {
        listItems = listItems.map((it, idx) => (idx === existingIdx ? updatedSummary : it));
      } else {
        listItems = [updatedSummary, ...listItems];
        if (typeof listTotalCount === "number") listTotalCount += 1;
      }
      renderList();
      return currentCard;
    },
  });

  // Wire up list events
  clientTypeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      applyClientType(btn.dataset.customerType);
    });
  });

  searchInput.addEventListener("input", () => {
    pcList?.syncSearch(searchInput.value);
    applySearchValue(searchInput.value);
  });

  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchInput.blur();
      pcList?.syncSearch(searchInput.value);
      applySearchValue(searchInput.value, { immediate: true });
    }
  });

  searchClear.addEventListener("click", () => {
    pcList?.syncSearch("");
    applySearchValue("", { immediate: true });
    searchInput.focus();
  });

  includeInactiveCheck.addEventListener("change", () => {
    applyIncludeInactive(includeInactiveCheck.checked);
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

  section.querySelector("#customers-main-btn").onclick = () => {
    if (mode === "history") backBtn.click();
  };
  section.querySelector("#customers-open-all-history-btn").onclick = () => {
    if (mode !== "history" || currentContractId) openHistoryView("");
  };
  backBtn.addEventListener("click", () => {
    if (mode === "history") {
      historyController?.abort();
      mode = "detail";
      syncMode();
      if (!currentCard && currentCustomerId) {
        void loadCard(currentCustomerId);
      } else if (currentCard) {
        renderCardHero(currentCard.customer);
        renderContracts();
      }
      return;
    }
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
    if (mode === "history") {
      for (const key of [...historyCache.keys()]) {
        if (key.startsWith(`${currentCustomerId}|`)) historyCache.delete(key);
      }
      void loadHistory(currentCustomerId, currentContractId, historyPanel.getSearchQuery(), { resetTab: false, resetSearch: false, force: true });
      return;
    }
    void loadCard(currentCustomerId);
  });

  contractsFilter.addEventListener("input", () => {
    contractsFilterText = contractsFilter.value;
    renderContracts();
  });

  syncMode();

  window.__aggregatorCustomersBridge = {
    openCustomer(customerId, fallbackName = "") {
      if (!customerId) return;
      openCustomer(customerId, { fallbackName });
    },
    openNewCustomerForPicker({ initialQuery = "", onCreated, onCancel } = {}) {
      pickerReturnFlow = { onCreated, onCancel };
      if (isDesktopListMode() && window.__aggregatorWorkspaceBridge?.focusFunction) {
        window.__aggregatorWorkspaceBridge.focusFunction("customers");
      } else {
        document.getElementById("customers-function-tab")?.click();
      }
      cardController?.abort();
      historyController?.abort();
      currentCustomerId = "";
      currentCustomerFallbackName = "Новый покупатель";
      currentContractId = "";
      currentContractFallbackName = "";
      currentCard = null;
      currentHistoryData = null;
      returnContext = null;
      mode = "detail";
      syncMode();
      pcCard?.openNew({ initialQuery });
    },
    getOpenState() {
      if (mode === "list") return { open: false };
      const pcState = isDesktopListMode() ? pcCard?.getTabsState?.() : null;
      return {
        open: true,
        customerTitle: pcState?.customerTitle || currentCard?.customer?.name || currentCustomerFallbackName || "Покупатель",
        customerSubtitle: pcState?.customerSubtitle || (mode === "history" ? "Товары и работы" : "Карточка покупателя"),
        contractOpen: Boolean(pcState?.contractOpen),
        contractTitle: pcState?.contractTitle || "",
        contractActive: Boolean(pcState?.contractActive),
      };
    },
    focusCustomer() {
      if (mode === "list") return;
      if (isDesktopListMode()) pcCard?.focusCustomer?.();
      if (currentCustomerId && !pcCard?.isDirty?.() && !cardLoading && Date.now() - lastCardLoadAt >= 250) {
        void loadCard(currentCustomerId);
      }
    },
    focusContract() {
      if (mode === "list") return;
      if (isDesktopListMode()) pcCard?.focusContract?.();
    },
    closeContract() {
      if (mode === "list") return;
      if (isDesktopListMode()) pcCard?.closeContract?.();
    },
    closeCustomer() {
      if (mode === "list") return;
      if (isDesktopListMode() && pcCard) pcCard.closeCustomer();
      else backBtn.click();
    },
  };

  return {
    setActive(isActive, options = {}) {
      active = Boolean(isActive);
      if (!active || options?.skipSectionRefresh) return;
      if (mode === "list") {
        if (!listLoading && Date.now() - lastListLoadAt >= 250) {
          void loadList();
        }
      } else if (currentCustomerId && !pcCard?.isDirty?.() && !cardLoading && Date.now() - lastCardLoadAt >= 250) {
        void loadCard(currentCustomerId);
        if (mode === "history") {
          for (const key of [...historyCache.keys()]) {
            if (key.startsWith(`${currentCustomerId}|`)) historyCache.delete(key);
          }
          void loadHistory(currentCustomerId, currentContractId || "", "", { resetTab: false, resetSearch: false, force: true });
        }
      }
    },
    openFromRepair,
  };
}
