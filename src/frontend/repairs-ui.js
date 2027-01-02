import { createOrder } from "./documents.js";
import { splitRepairVehicleName } from "./repair-vehicle-presentation.js";
import { filterRepairCards, partitionRepairCards, repairClientFilters } from "./repair-search.js?v=repairs-split-1";
import { createRepairOrderView } from "./repair-order-view.js?v=partial-import-20";
import { createRepairsPcJournal } from "./repairs-pc-ui.js?v=dg-rep-12";
import {
  createCustomerDocumentDialog,
  createRepairHistoryDialog,
  formatDocumentFullTitle,
  formatShortDocDate,
  formatShortDocNumber,
} from "./customer-history-view.js?v=customers-7";

const orderMetaColumns = [
  ["status", "Статус заказа", "repairs-status-column", "showStatus"],
  ["responsibleFio", "Исполнитель заказа", "repairs-performer-column", "showAssignee"],
];
const orderSignals = new Map([
  ["готов к проверке", "review"],
  ["готов к отправке", "send"],
  ["обратить внимание", "attention"],
]);
const clientFilterStorageKey = "autoservice.repairs-client-filter";

const readSavedClientFilter = () => {
  try {
    const saved = localStorage.getItem(clientFilterStorageKey);
    return repairClientFilters.includes(saved) ? saved : "all";
  } catch {
    return "all";
  }
};

export function bootstrapRepairs({ onActiveEmpty, productPricing, onOpenCustomerHistory } = {}) {
  const view = {
    section: document.querySelector("#repairs-function"),
    pcMount: document.querySelector("#repairs-pc-mount"),
    rows: document.querySelector("#repairs-rows"),
    activeTableWrap: document.querySelector("#repairs-active-table-wrap"),
    feedback: document.querySelector("#repairs-feedback"),
    count: document.querySelector("#repairs-count"),
    refreshButton: document.querySelector("#repairs-refresh"),
    tab: document.querySelector("#repairs-function-tab"),
    search: document.querySelector("#repairs-search"),
    modeButtons: [...document.querySelectorAll("#repairs-mode-switch [data-repairs-mode]")],
    clientFilterButtons: [...document.querySelectorAll("#repairs-client-filter [data-client-filter]")],
    clientFilterCounts: new Map([...document.querySelectorAll("#repairs-client-filter [data-client-count]")].map((node) => [node.dataset.clientCount, node])),
    archiveView: document.querySelector("#repairs-archive-view"),
    archiveTableWrap: document.querySelector("#repairs-archive-table-wrap"),
    archiveDocTypeButtons: [...document.querySelectorAll("#repairs-archive-doctype [data-archive-doctype]")],
    archiveDateFrom: document.querySelector("#repairs-archive-date-from"),
    archiveDateTo: document.querySelector("#repairs-archive-date-to"),
    archiveDateReset: document.querySelector("#repairs-archive-date-reset"),
    archiveRows: document.querySelector("#repairs-archive-rows"),
    archiveLoading: document.querySelector("#repairs-archive-loading"),
    archiveMoreWrap: document.querySelector("#repairs-archive-more-wrap"),
    archiveMoreLoading: document.querySelector("#repairs-archive-more-loading"),
    archiveMoreButton: document.querySelector("#repairs-archive-more"),
    openOrdersView: document.querySelector("#repairs-open-orders-view"),
    openOrdersTableWrap: document.querySelector("#repairs-open-orders-table-wrap"),
    openOrdersRows: document.querySelector("#repairs-open-orders-rows"),
    openOrdersLoading: document.querySelector("#repairs-open-orders-loading"),
    openOrdersMoreWrap: document.querySelector("#repairs-open-orders-more-wrap"),
    openOrdersMoreLoading: document.querySelector("#repairs-open-orders-more-loading"),
    openOrdersMoreButton: document.querySelector("#repairs-open-orders-more"),
    pcShell: document.querySelector("#repairs-pc-shell"),
    pcActiveWrap: document.querySelector("#repairs-pc-active-wrap"),
    pcActiveRows: document.querySelector("#repairs-pc-active-rows"),
    pcDateSortButton: document.querySelector("#repairs-pc-date-sort"),
    pcOrdersWrap: document.querySelector("#repairs-pc-orders-wrap"),
    pcOrdersRows: document.querySelector("#repairs-pc-orders-rows"),
    pcFiltersPanel: document.querySelector("#repairs-pc-filters"),
    pcFiltersToggle: document.querySelector("#repairs-pc-filters-toggle"),
    pcFilterStatus: document.querySelector("#rpc-filter-status"),
    pcFilterResponsible: document.querySelector("#rpc-filter-responsible"),
    pcFilterPayment: document.querySelector("#rpc-filter-payment"),
    pcFilterReadinessWrap: document.querySelector("#rpc-filter-readiness-wrap"),
    pcFilterReadiness: document.querySelector("#rpc-filter-readiness"),
    pcClientChips: [...document.querySelectorAll("#rpc-client-chips [data-rpc-client]")],
    pcFiltersReset: document.querySelector("#rpc-filters-reset"),
    pcContactCard: document.querySelector("#rpc-contact-card"),
    pcContactBody: document.querySelector("#rpc-contact-body"),
    dateSortHeader: document.querySelector("#repairs-active-table-wrap .repairs-date-header"),
    dateSortButton: document.querySelector("#repairs-date-sort"),
    mobileDateSortButton: document.querySelector("#repairs-mobile-date-sort"),
    clientFilter: readSavedClientFilter(),
    dateSort: "desc",
    mode: "active",
    extendedStatuses: false,
    showStatus: false,
    showAssignee: false,
    canChangeStatus: false,
    canViewArchive: true,
    orderPermissions: null,
    repairs: null,
    failed: false,
    unverified: new Set(),
  };
  let active = false;
  let loading = false;
  let loaded = false;
  let refreshTimer;
  let refreshRequested = false;
  let pendingLive = false;
  let liveController;
  let liveRequest;
  let liveGeneration = 0;
  const pendingStatusIds = new Set();
  const pcFilters = { status: "", responsible: "", payment: "", readiness: "" };
  let pcFiltersOpen = true;
  let selectedPcRowId = null;

  const isPcDenseMode = () => document.documentElement.classList.contains("desktop-workspace");

  const hasActivePcFilters = () => Boolean(
    pcFilters.status || pcFilters.responsible || pcFilters.payment || (view.mode === "active" && pcFilters.readiness)
      || view.clientFilter !== "all",
  );

  const readinessToneOf = (readiness) => {
    if (!readiness) return "unknown";
    if (readiness.totalPositions === 0) return "empty";
    return readiness.availablePositions === readiness.totalPositions ? "ready" : "waiting";
  };

  const matchesPcFilters = (item, isOrder = false) => {
    if (!isPcDenseMode()) return true;
    if (pcFilters.status && (item.status || "") !== pcFilters.status) return false;
    if (pcFilters.responsible && (item.responsibleFio || "") !== pcFilters.responsible) return false;
    if (pcFilters.payment && (item.paymentStatus || "") !== pcFilters.payment) return false;
    if (!isOrder && pcFilters.readiness && readinessToneOf(item.goodsReadiness) !== pcFilters.readiness) return false;
    return true;
  };

  const syncSelectOptions = (select, values, defaultLabel, currentValue) => {
    if (!select) return;
    const unique = [...new Set(values.filter((v) => typeof v === "string" && v.trim()))].sort((a, b) => a.localeCompare(b, "ru-RU"));
    const frag = document.createDocumentFragment();
    frag.append(new Option(defaultLabel, ""));
    for (const val of unique) frag.append(new Option(val, val));
    if (currentValue && !unique.includes(currentValue)) frag.append(new Option(currentValue, currentValue));
    select.replaceChildren(frag);
    select.value = currentValue;
  };

  const syncPcFilterUi = () => {
    const dense = isPcDenseMode();
    const showSidebar = dense && view.mode !== "archive" && pcFiltersOpen;
    if (view.pcFiltersPanel) view.pcFiltersPanel.hidden = !showSidebar;
    if (view.pcShell) view.pcShell.classList.toggle("is-filters-open", showSidebar);
    if (view.pcFiltersToggle) {
      view.pcFiltersToggle.hidden = !dense || view.mode === "archive";
      view.pcFiltersToggle.setAttribute("aria-pressed", String(pcFiltersOpen));
    }
    if (view.pcFilterReadinessWrap) view.pcFilterReadinessWrap.hidden = view.mode !== "active";
    if (view.pcActiveWrap) view.pcActiveWrap.hidden = !dense || view.mode !== "active";
    if (view.pcOrdersWrap) view.pcOrdersWrap.hidden = !dense || view.mode !== "orders";
    for (const chip of view.pcClientChips) {
      chip.setAttribute("aria-pressed", String(chip.dataset.rpcClient === view.clientFilter));
    }
    if (view.pcFiltersReset) view.pcFiltersReset.disabled = !hasActivePcFilters();
  };

  const renderPcContactCard = (card) => {
    if (!view.pcContactCard || !view.pcContactBody) return;
    if (!card || (!card.contactName && !card.contactPhone)) {
      view.pcContactCard.hidden = true;
      view.pcContactBody.replaceChildren();
      return;
    }
    view.pcContactCard.hidden = false;
    const frag = document.createDocumentFragment();
    if (card.contactName) {
      const nameEl = document.createElement("div");
      nameEl.className = "rpc-contact-name";
      nameEl.textContent = card.contactName;
      frag.append(nameEl);
    }
    if (card.contactPhone) {
      const phoneBtn = document.createElement("button");
      phoneBtn.type = "button";
      phoneBtn.className = "rpc-contact-phone";
      phoneBtn.title = "Нажмите, чтобы скопировать телефон";
      phoneBtn.textContent = `Телефон: ${card.contactPhone}`;
      phoneBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(card.contactPhone);
          phoneBtn.classList.add("is-copied");
          window.setTimeout(() => phoneBtn.classList.remove("is-copied"), 1400);
        } catch {
          // Ignore clipboard denial.
        }
      });
      frag.append(phoneBtn);
    }
    view.pcContactBody.replaceChildren(frag);
  };

  const formatPcShortDate = (isoDate) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(isoDate || "");
    if (!match) return { text: "—", title: "" };
    const dateStr = `${match[3]}.${match[2]}.${match[1]}`;
    const timeStr = (match[4] !== "00" || match[5] !== "00") ? ` ${match[4]}:${match[5]}` : "";
    return { text: dateStr, title: `${dateStr}${timeStr}` };
  };

  const paymentIndicatorCell = (paymentStatus, paymentOptions, amountDue) => {
    const td = document.createElement("td");
    td.className = "rpc-cell-ind";
    const dot = document.createElement("span");
    dot.className = "rpc-dot";
    dot.dataset.pay = paymentStatus || "unknown";
    const label = paymentStatus === "paid"
      ? "Оплачен"
      : paymentStatus === "partially_paid"
        ? "Частично оплачен"
        : paymentStatus === "payment_required"
          ? "Не оплачен"
          : "Оплата не проверена";
    let tip = label;
    if (paymentOptions && paymentStatus !== "paid") {
      tip += ` · Картой: ${amountFormat.format(paymentOptions.cardAmountDue)}`;
      if (paymentOptions.cashAmountDue != null) {
        tip += ` · Наличка: ${amountFormat.format(paymentOptions.cashAmountDue)}`;
      }
    } else if (typeof amountDue === "number" && amountDue > 0) {
      tip += ` · Осталось: ${amountFormat.format(amountDue)}`;
    }
    dot.title = tip;
    dot.setAttribute("aria-label", tip);
    td.append(dot);
    return td;
  };

  const readinessIndicatorCell = (readiness, urgentReturnDays) => {
    const td = document.createElement("td");
    td.className = "rpc-cell-ind";
    const dot = document.createElement("span");
    dot.className = "rpc-dot";
    const tone = readinessToneOf(readiness);
    dot.dataset.ready = tone;
    let tip = "Наличие не проверено";
    if (readiness) {
      tip = readiness.totalPositions === 0
        ? "Нет товаров в заказе"
        : readiness.availablePositions === readiness.totalPositions
          ? `Все товары в наличии (${readiness.availablePositions} из ${readiness.totalPositions})`
          : `Есть товары к получению (в наличии ${readiness.availablePositions} из ${readiness.totalPositions})`;
    }
    if (urgentReturnDays !== undefined) {
      dot.classList.add("has-urgent");
      tip += ` · Возврат: ${urgentReturnDays} дн.`;
    }
    dot.title = tip;
    dot.setAttribute("aria-label", tip);
    td.append(dot);
    return td;
  };

  const buildPcActiveRow = (card) => {
    const tr = document.createElement("tr");
    tr.className = "rpc-row";
    if (selectedPcRowId === card.documentId) tr.classList.add("is-selected");
    tr.dataset.repairDocumentId = card.documentId;
    tr.dataset.repairClientType = card.counterpartyName ? "legal" : "individual";
    const signal = orderSignals.get((card.status || "").toLocaleLowerCase("ru-RU"));
    if (signal) tr.dataset.repairSignal = signal;

    const dt = formatPcShortDate(card.date);
    const dateTd = document.createElement("td");
    dateTd.className = "rpc-cell-date";
    dateTd.textContent = dt.text;
    dateTd.title = dt.title;

    const numTd = document.createElement("td");
    numTd.className = "rpc-cell-num";
    const numBtn = document.createElement("button");
    numBtn.type = "button";
    numBtn.className = "rpc-link rpc-link--num";
    numBtn.textContent = card.number;
    numBtn.addEventListener("click", () => orderView.open(card, numBtn));
    numTd.append(numBtn);

    const statusTd = document.createElement("td");
    statusTd.className = "rpc-cell-status";
    const statusSpan = document.createElement("span");
    statusSpan.className = signal ? `rpc-status-pill is-${signal}` : "rpc-status-text";
    statusSpan.textContent = card.status || "—";
    statusTd.append(statusSpan);

    const isLegal = Boolean(card.counterpartyName);
    const buyerText = isLegal ? card.counterpartyName : (card.vehicleName || "—");
    const contractText = isLegal ? (card.vehicleName || "Основной договор") : "Основной договор";

    const buyerTd = document.createElement("td");
    buyerTd.className = "rpc-cell-buyer";
    const buyerBtn = document.createElement("button");
    buyerBtn.type = "button";
    buyerBtn.className = "rpc-link repair-order-link";
    buyerBtn.textContent = buyerText;
    buyerBtn.title = buyerText;
    buyerBtn.addEventListener("click", () => orderView.open(card, buyerBtn));
    buyerTd.append(buyerBtn);
    if (card.draftsCount > 0) {
      const draftBadge = document.createElement("span");
      draftBadge.className = card.missingDraftsCount > 0 ? "rpc-draft-badge is-missing" : "rpc-draft-badge";
      draftBadge.textContent = `+${card.draftsCount}`;
      draftBadge.title = card.missingDraftsCount > 0
        ? `Черновики: ${card.draftsCount} (нет в базе: ${card.missingDraftsCount})`
        : `Черновики: ${card.draftsCount}`;
      buyerTd.append(draftBadge);
    }

    const contractTd = document.createElement("td");
    contractTd.className = "rpc-cell-contract";
    contractTd.textContent = contractText;
    contractTd.title = contractText;

    const moneyTd = document.createElement("td");
    moneyTd.className = "rpc-cell-money";
    if (card.paymentStatus === "paid") {
      moneyTd.textContent = "Оплачен";
      moneyTd.classList.add("is-paid");
    } else if (typeof card.amountDue === "number") {
      moneyTd.textContent = amountFormat.format(card.amountDue);
      if (card.paymentOptions) {
        moneyTd.title = card.paymentOptions.cashAmountDue != null
          ? `Картой: ${amountFormat.format(card.paymentOptions.cardAmountDue)} · Наличка: ${amountFormat.format(card.paymentOptions.cashAmountDue)}`
          : `Картой: ${amountFormat.format(card.paymentOptions.cardAmountDue)}`;
      }
    } else if (card.paymentOptions) {
      moneyTd.textContent = amountFormat.format(card.paymentOptions.cardAmountDue);
      moneyTd.title = card.paymentOptions.cashAmountDue != null
        ? `Картой: ${amountFormat.format(card.paymentOptions.cardAmountDue)} · Наличка: ${amountFormat.format(card.paymentOptions.cashAmountDue)}`
        : `Картой: ${amountFormat.format(card.paymentOptions.cardAmountDue)}`;
    } else {
      moneyTd.textContent = "—";
    }

    const respTd = document.createElement("td");
    respTd.className = "rpc-cell-resp";
    respTd.textContent = card.responsibleFio || "—";
    respTd.title = card.responsibleFio || "";

    tr.append(
      paymentIndicatorCell(card.paymentStatus, card.paymentOptions, card.amountDue),
      readinessIndicatorCell(card.goodsReadiness, card.urgentReturnDays),
      dateTd,
      numTd,
      statusTd,
      buyerTd,
      contractTd,
      moneyTd,
      respTd,
    );

    tr.addEventListener("click", (event) => {
      if (event.target.closest("button, a")) return;
      selectedPcRowId = card.documentId;
      for (const node of view.pcActiveRows.querySelectorAll(".rpc-row.is-selected")) node.classList.remove("is-selected");
      tr.classList.add("is-selected");
      renderPcContactCard(card);
    });
    tr.addEventListener("dblclick", () => orderView.open(card, buyerBtn));
    return tr;
  };

  const renderPcActiveTable = (legal, individual, visible, showGroups, emptyText) => {
    if (!view.pcActiveRows) return;
    const frag = document.createDocumentFragment();
    const colSpan = 9;
    if (!visible.length) {
      const tr = document.createElement("tr");
      tr.className = "results-table__empty";
      const td = document.createElement("td");
      td.colSpan = colSpan;
      td.textContent = emptyText;
      tr.append(td);
      frag.append(tr);
      renderPcContactCard(null);
    } else if (showGroups) {
      frag.append(groupDividerRow("legal", "Юр. лица", legal.length, colSpan, false));
      for (const card of legal) frag.append(buildPcActiveRow(card));
      frag.append(groupDividerRow("individual", "Физ. лица", individual.length, colSpan, true));
      for (const card of individual) frag.append(buildPcActiveRow(card));
    } else {
      for (const card of visible) frag.append(buildPcActiveRow(card));
    }
    view.pcActiveRows.replaceChildren(frag);
    const selected = visible.find((c) => c.documentId === selectedPcRowId) || visible.find((c) => c.contactPhone || c.contactName) || null;
    if (selected && !selectedPcRowId) {
      selectedPcRowId = selected.documentId;
      view.pcActiveRows.querySelector(`tr[data-repair-document-id="${selected.documentId}"]`)?.classList.add("is-selected");
    }
    renderPcContactCard(selected);
  };

  const buildPcOrderRow = (item) => {
    const tr = document.createElement("tr");
    tr.className = "rpc-row";
    if (selectedPcRowId === item.documentId) tr.classList.add("is-selected");
    tr.dataset.openOrderDocumentId = item.documentId;
    tr.dataset.repairClientType = item.isLegalEntity ? "legal" : "individual";

    const dt = formatPcShortDate(item.date);
    const dateTd = document.createElement("td");
    dateTd.className = "rpc-cell-date";
    dateTd.textContent = dt.text;
    dateTd.title = dt.title;

    const numTd = document.createElement("td");
    numTd.className = "rpc-cell-num";
    const numBtn = document.createElement("button");
    numBtn.type = "button";
    numBtn.className = "rpc-link rpc-link--num";
    numBtn.textContent = item.number;
    numBtn.addEventListener("click", () => orderView.openCustomerOrder(item, numBtn));
    numTd.append(numBtn);

    const statusTd = document.createElement("td");
    statusTd.className = "rpc-cell-status";
    statusTd.textContent = item.status || "—";

    const buyerTd = document.createElement("td");
    buyerTd.className = "rpc-cell-buyer";
    const buyerBtn = document.createElement("button");
    buyerBtn.type = "button";
    buyerBtn.className = "rpc-link repair-order-link";
    buyerBtn.textContent = item.customerName || "—";
    buyerBtn.title = item.customerName || "";
    buyerBtn.addEventListener("click", () => orderView.openCustomerOrder(item, buyerBtn));
    buyerTd.append(buyerBtn);
    if (item.draftsCount > 0) {
      const draftBadge = document.createElement("span");
      draftBadge.className = item.missingDraftsCount > 0 ? "rpc-draft-badge is-missing" : "rpc-draft-badge";
      draftBadge.textContent = `+${item.draftsCount}`;
      buyerTd.append(draftBadge);
    }

    const contractTd = document.createElement("td");
    contractTd.className = "rpc-cell-contract";
    contractTd.textContent = item.contractName || "Основной договор";
    contractTd.title = contractTd.textContent;

    const sumTd = document.createElement("td");
    sumTd.className = "rpc-cell-money";
    sumTd.textContent = amountFormat.format(item.total || 0);

    const paidTd = document.createElement("td");
    paidTd.className = "rpc-cell-money";
    paidTd.textContent = item.paidAmount > 0 ? amountFormat.format(item.paidAmount) : "";

    const respTd = document.createElement("td");
    respTd.className = "rpc-cell-resp";
    respTd.textContent = item.responsibleFio || "—";
    respTd.title = item.responsibleFio || "";

    tr.append(
      paymentIndicatorCell(item.paymentStatus, null, item.amountDue),
      dateTd,
      numTd,
      statusTd,
      buyerTd,
      contractTd,
      sumTd,
      paidTd,
      respTd,
    );

    tr.addEventListener("click", (event) => {
      if (event.target.closest("button, a")) return;
      selectedPcRowId = item.documentId;
      for (const node of view.pcOrdersRows.querySelectorAll(".rpc-row.is-selected")) node.classList.remove("is-selected");
      tr.classList.add("is-selected");
    });
    tr.addEventListener("dblclick", () => orderView.openCustomerOrder(item, buyerBtn));
    return tr;
  };

  const renderPcOrdersTable = (filteredItems) => {
    if (!view.pcOrdersRows) return;
    const frag = document.createDocumentFragment();
    const colSpan = 9;
    if (!filteredItems.length) {
      const tr = document.createElement("tr");
      tr.className = "results-table__empty";
      const td = document.createElement("td");
      td.colSpan = colSpan;
      td.textContent = view.search.value.trim() || hasActivePcFilters()
        ? "По текущему отбору заказов покупателя не найдено."
        : "Незавершённых заказов покупателя сейчас нет.";
      tr.append(td);
      frag.append(tr);
    } else {
      const legal = filteredItems.filter((item) => item.isLegalEntity);
      const individual = filteredItems.filter((item) => !item.isLegalEntity);
      const showGroups = view.clientFilter === "all" && legal.length > 0 && individual.length > 0;
      if (showGroups) {
        frag.append(groupDividerRow("legal", "Юр. лица", legal.length, colSpan, false));
        for (const item of legal) frag.append(buildPcOrderRow(item));
        frag.append(groupDividerRow("individual", "Физ. лица", individual.length, colSpan, true));
        for (const item of individual) frag.append(buildPcOrderRow(item));
      } else {
        for (const item of filteredItems) frag.append(buildPcOrderRow(item));
      }
    }
    view.pcOrdersRows.replaceChildren(frag);
    renderPcContactCard(null);
  };

  const syncClientFilterButtons = () => {
    for (const button of view.clientFilterButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.clientFilter === view.clientFilter));
    }
    syncPcFilterUi();
  };
  syncClientFilterButtons();
  const updateClientFilterCounts = (allCount, legalCount, individualCount) => {
    const totals = { all: allCount, legal: legalCount, individual: individualCount };
    for (const [key, node] of view.clientFilterCounts) {
      const value = totals[key];
      node.textContent = typeof value === "number" ? String(value) : "";
      node.hidden = typeof value !== "number";
    }
  };
  const applyStatusChange = (card, result) => {
    if (!Array.isArray(view.repairs)) return;
    if (result.removed) {
      view.repairs = view.repairs.filter((item) => item.documentId !== card.documentId);
    } else {
      const nextCard = result.repair ?? { ...card, status: result.status };
      view.repairs = view.repairs.map((item) => (item.documentId === card.documentId ? nextCard : item));
    }
    view.unverified.delete(card.documentId);
    rememberVerification();
    renderView(view.repairs);
    if (!view.failed) {
      view.feedback.dataset.tone = "success";
      view.feedback.textContent = result.removed
        ? `Статус заказа № ${card.number} изменён на «${result.status}», заказ скрыт по текущему отбору.`
        : `Статус заказа № ${card.number}: «${result.status}».`;
    }
    if (active && view.tab.hidden) onActiveEmpty?.();
  };
  const changeRepairStatus = async (card, targetStatus) => {
    if (pendingStatusIds.has(card.documentId)) {
      return { ok: false, message: "Статус этого заказ-наряда уже обновляется." };
    }
    pendingStatusIds.add(card.documentId);
    if (view.repairs !== null && view.section.getAttribute("aria-busy") !== "true") renderRows();
    try {
      const response = await fetch(`/api/repairs/${card.documentId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: targetStatus }),
        signal: AbortSignal.timeout(35_000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const message = typeof payload?.message === "string" && payload.message ? payload.message : "Не удалось изменить статус заказ-наряда.";
        if (!view.failed) {
          view.feedback.dataset.tone = "error";
          view.feedback.textContent = message;
        }
        return { ok: false, message };
      }
      pendingStatusIds.delete(card.documentId);
      applyStatusChange(card, payload);
      return { ok: true, result: payload };
    } catch (error) {
      const message = error?.name === "TimeoutError" ? "1С не ответила вовремя при смене статуса." : "Не удалось изменить статус заказ-наряда.";
      if (!view.failed) {
        view.feedback.dataset.tone = "error";
        view.feedback.textContent = message;
      }
      return { ok: false, message };
    } finally {
      if (pendingStatusIds.delete(card.documentId) && view.repairs !== null && view.section.getAttribute("aria-busy") !== "true") {
        renderRows();
      }
    }
  };
  const orderView = createRepairOrderView(productPricing, {
    onStatusChange: changeRepairStatus,
    onOpenCustomerHistory,
    onOrderUpdated({ documentId, documentType, card: updatedCard, draftsCount, missingDraftsCount, headerChanged }) {
      if (documentType === "order") {
        if (openOrdersItems.length) {
          openOrdersItems = openOrdersItems.map((item) => {
            if (item.documentId !== documentId) return item;
            return {
              ...item,
              ...(updatedCard && typeof updatedCard.total === "number" ? { total: updatedCard.total } : {}),
              ...(updatedCard && typeof updatedCard.status === "string" ? { status: updatedCard.status } : {}),
              ...(typeof draftsCount === "number" ? { draftsCount } : {}),
              ...(typeof missingDraftsCount === "number" ? { missingDraftsCount } : {}),
            };
          });
          if (view.mode === "orders") renderOpenOrdersRows();
          else if (isPcDenseMode() && view.mode === "active") {
            pcJournal?.updateActiveData({ workOrders: Array.isArray(view.repairs) ? view.repairs : [], customerOrders: openOrdersItems });
          }
        }
      } else {
        const isTerminal = typeof updatedCard?.status === "string"
          && /^(?:заверш[её]н|отмен[её]н)/iu.test(updatedCard.status.trim());
        if (Array.isArray(view.repairs)) {
          if (isTerminal) {
            view.repairs = view.repairs.filter((item) => item.documentId !== documentId);
          } else {
            const exists = view.repairs.some((item) => item.documentId === documentId);
            if (exists) {
              view.repairs = view.repairs.map((item) => {
                if (item.documentId !== documentId) return item;
                const next = updatedCard && typeof updatedCard.vehicleName === "string"
                  ? { ...(headerChanged ? {} : item), ...updatedCard }
                  : { ...item };
                if (typeof draftsCount === "number") {
                  if (draftsCount > 0) next.draftsCount = draftsCount;
                  else delete next.draftsCount;
                }
                if (typeof missingDraftsCount === "number") {
                  if (missingDraftsCount > 0) next.missingDraftsCount = missingDraftsCount;
                  else delete next.missingDraftsCount;
                }
                return next;
              });
            } else if (updatedCard && typeof updatedCard.vehicleName === "string") {
              view.repairs = [updatedCard, ...view.repairs];
            }
          }
          if (view.mode === "active") renderRows();
          else pcJournal?.updateActiveData({ workOrders: view.repairs, customerOrders: openOrdersItems });
        }
        if (archiveItems.length) {
          if (!isTerminal) {
            archiveItems = archiveItems.filter((item) => item.documentId !== documentId);
          } else if (updatedCard) {
            const isCancelled = /^отмен[её]н/iu.test((updatedCard.status || "").trim());
            archiveItems = archiveItems.map((item) => {
              if (item.documentId !== documentId) return item;
              return {
                ...item,
                ...(typeof updatedCard.number === "string" && updatedCard.number ? { number: updatedCard.number } : {}),
                ...(typeof updatedCard.date === "string" && updatedCard.date ? { date: updatedCard.date } : {}),
                ...(typeof updatedCard.total === "number" ? { total: updatedCard.total } : {}),
                ...(typeof updatedCard.paidAmount === "number" ? { paidAmount: updatedCard.paidAmount } : {}),
                ...(typeof updatedCard.responsibleFio === "string" ? { responsibleFio: updatedCard.responsibleFio } : {}),
                ...(typeof updatedCard.counterpartyName === "string" && updatedCard.counterpartyName
                  ? { customerName: updatedCard.counterpartyName, isLegalEntity: true }
                  : {}),
                ...(typeof updatedCard.vehicleName === "string" && updatedCard.vehicleName
                  ? (item.isLegalEntity ? { contractName: updatedCard.vehicleName } : { customerName: updatedCard.vehicleName, vehicleName: updatedCard.vehicleName })
                  : {}),
                cancelled: isCancelled,
              };
            });
          }
          pcJournal?.updateArchiveData({ items: archiveItems });
          if (view.mode === "archive") renderArchiveRows();
        } else if (isTerminal) {
          archiveLoaded = false;
        }
      }
    },
  });
  const archiveHistoryDialog = createRepairHistoryDialog({ productPricing });
  const archiveDocDialog = createCustomerDocumentDialog({
    productPricing,
    onOpenHistory(target, closeDoc) {
      if (!target.canOpenCustomers && !target.canOpenCustomerHistory) return;
      if (target.canOpenCustomers && typeof onOpenCustomerHistory === "function") {
        closeDoc();
        onOpenCustomerHistory({
          customerId: target.customerId,
          contractId: target.scope === "contract" ? target.contractId : "",
          customerName: target.customerName,
          contractName: target.scope === "contract" ? (target.contractName || "") : "",
          returnTo: {
            type: "archiveOrder",
            documentId: target.documentId,
            number: target.documentNumber,
            documentType: target.documentType,
          },
        });
        return;
      }
      archiveHistoryDialog.open({
        baseUrl: `/api/repairs/archive/${encodeURIComponent(target.documentId)}/history`,
        scope: target.scope,
        customerName: target.customerName,
        contractName: target.contractName,
        hasContract: Boolean(target.contractId && target.contractName),
      });
    },
  });

  // Archive state (loaded strictly on-demand when user switches to «Архив»)
  let archiveLoaded = false;
  let archiveLoading = false;
  let archiveAutoLoadPaused = false;
  let archiveDocType = "all";
  let archiveItems = [];
  let archiveHasMore = false;
  let archiveTotalCount = null;
  let archiveController = null;
  let archiveDebounce = null;
  let lastArchiveQueryKey = null;

  // Open customer orders state (loaded on-demand when user switches to «Заказы покупателя»)
  let openOrdersLoaded = false;
  let openOrdersLoading = false;
  let openOrdersAutoLoadPaused = false;
  let openOrdersItems = [];
  let openOrdersHasMore = false;
  let openOrdersTotalCount = null;
  let openOrdersController = null;
  let openOrdersDebounce = null;
  let lastOpenOrdersQueryKey = null;
  const archiveMoneyFmt = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
  const failureMessage = "Произошёл сбой обновления заказ-нарядов. Достоверность данных не подтверждена. Обратитесь в магазин.";
  const createButton = document.getElementById("create-order");
  const canCreateOrdersForUser = () => Boolean(
    authUser?.isAdmin
    || view.orderPermissions?.canCreateOrders
    || (!authUser?.readOnly && authUser?.repairSettings?.orderRestrictions?.canEditOrders),
  );
  const syncCreate = () => {
    createButton.hidden = !canCreateOrdersForUser() || view.mode === "archive";
    createButton.textContent = view.mode === "orders" ? "Создать заказ покупателя" : "Создать заказ-наряд";
  };
  createButton.onclick = () => {
    const workOrder = view.mode === "active";
    createOrder(workOrder, documentId => {
      orderView.openCustomerOrder({ documentId, number: "", date: new Date().toISOString() }, createButton);
      if (workOrder) void refresh({ live: true });
      else void loadOpenOrders();
    }, { productPricing });
  };
  document.addEventListener("orders-updated", (event) => {
    const detail = event?.detail && typeof event.detail === "object" ? event.detail : null;
    if (detail?.documentId) {
      if (Array.isArray(view.repairs)) {
        if (detail.completed) {
          view.repairs = view.repairs.filter((c) => c.documentId !== detail.documentId);
        } else if (detail.card) {
          const exists = view.repairs.some((c) => c.documentId === detail.documentId);
          view.repairs = exists
            ? view.repairs.map((c) => (c.documentId === detail.documentId ? detail.card : c))
            : [detail.card, ...view.repairs];
        } else if (detail.state) {
          view.repairs = view.repairs.map((c) => (c.documentId === detail.documentId ? { ...c, status: detail.state } : c));
        }
        renderRows();
      }
      if (openOrdersItems.length) {
        if (detail.completed) {
          openOrdersItems = openOrdersItems.filter((o) => o.documentId !== detail.documentId);
        } else if (detail.state) {
          openOrdersItems = openOrdersItems.map((o) => (o.documentId === detail.documentId ? { ...o, status: detail.state } : o));
        }
        pcJournal?.updateActiveData({ workOrders: Array.isArray(view.repairs) ? view.repairs : [], customerOrders: openOrdersItems });
      }
      if (archiveItems.length) {
        if (!detail.completed) {
          archiveItems = archiveItems.filter((a) => a.documentId !== detail.documentId);
        } else {
          archiveItems = archiveItems.map((a) => (a.documentId === detail.documentId ? { ...a, cancelled: Boolean(detail.cancelled) } : a));
        }
        pcJournal?.updateArchiveData({ items: archiveItems });
      }
    }
    if (view.mode === "archive") void loadArchive();
    else if (view.mode === "orders") void loadOpenOrders();
    else {
      archiveLoaded = false;
      void refresh({ background: true });
      if (isPcDenseMode()) void loadOpenOrdersMergedPc();
    }
  });
  const initialAuthState = window.aggregatorAuthState;
  let authReady = initialAuthState?.ready === true;
  let authUser = initialAuthState?.user ?? null;
  const normalizeOwnerName = (s) => String(s || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("ru-RU");
  const isOwnGoodsOnlyItem = (card) => {
    if (!authUser || authUser.isAdmin || authUser.showAllOpenRepairs) return false;
    const userFio = normalizeOwnerName(authUser.fio);
    if (!userFio) return false;
    return normalizeOwnerName(card?.responsibleFio) !== userFio;
  };
  const ownGoodsTooltip = (card) => (
    card?.responsibleFio
      ? `Показаны только ваши товары (ответственный: ${card.responsibleFio}). Сумма указана общая по всему заказ-наряду.`
      : "Показаны только ваши товары в этом заказ-наряде. Сумма указана общая по всему заказ-наряду."
  );
  const userAllowsArchive = (user) => !user || user.isAdmin || user.repairSettings?.canViewArchive !== false;
  view.canViewArchive = userAllowsArchive(authUser);
  const syncArchiveAccess = () => {
    const allowed = view.canViewArchive !== false;
    for (const btn of view.modeButtons) {
      if (btn.dataset.repairsMode === "archive") btn.hidden = !allowed;
    }
    if (!allowed && view.mode === "archive") {
      setRepairsMode("active");
    }
    pcJournal?.sync();
  };
  syncCreate();
  const verificationKey = () => `autoservice.repairs-unverified.${authUser?.id ?? "shared"}`;
  const rememberVerification = () => {
    try {
      if (view.unverified.size) sessionStorage.setItem(verificationKey(), JSON.stringify([...view.unverified]));
      else if (view.failed && view.repairs === null) sessionStorage.setItem(verificationKey(), "true");
      else sessionStorage.removeItem(verificationKey());
    } catch { /* SQLite also preserves requests that reached the server. */ }
  };
  const restoreVerification = (repairs) => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(verificationKey()) ?? "[]");
      for (const id of stored === true ? repairs.map((card) => card.documentId) : Array.isArray(stored) ? stored : []) {
        if (typeof id === "string") view.unverified.add(id);
      }
    } catch { /* The server's verification state remains authoritative. */ }
  };

  const clearRefreshTimer = () => {
    window.clearTimeout(refreshTimer);
    refreshTimer = undefined;
  };

  const scheduleRefresh = () => {
    clearRefreshTimer();
    if (!document.hidden && view.mode === "active") {
      refreshTimer = window.setTimeout(() => { void refresh({ background: true }); }, 10_000);
    }
  };

  const showMessage = (rows, message) => {
    const row = document.createElement("tr");
    row.className = "results-table__empty";
    const cell = document.createElement("td");
    cell.colSpan = rows.parentElement.tHead.rows[0].cells.length;
    cell.textContent = message;
    row.append(cell);
    rows.replaceChildren(row);
  };

  const setScope = (view, { extendedStatuses = false, showStatus = false, showAssignee = false, canChangeStatus = false, canViewArchive, orderPermissions = null } = {}) => {
    view.extendedStatuses = extendedStatuses;
    view.canChangeStatus = canChangeStatus;
    view.orderPermissions = orderPermissions && typeof orderPermissions === "object" ? orderPermissions : null;
    syncCreate();
    if (typeof canViewArchive === "boolean") {
      view.canViewArchive = canViewArchive;
      syncArchiveAccess();
    } else {
      pcJournal?.sync();
    }
    if (view.showStatus === showStatus && view.showAssignee === showAssignee) return;
    view.showStatus = showStatus;
    view.showAssignee = showAssignee;
    const searchFields = [showStatus && "статус", showAssignee && "исполнитель"].filter(Boolean);
    view.search.placeholder = searchFields.length ? ["Автомобиль", ...searchFields].join(", ") : "Марка, модель или госномер";
    view.section.classList.toggle("repairs-with-details", showStatus || showAssignee);
    for (const element of view.section.querySelectorAll("[data-repair-meta]")) element.remove();
    const columns = view.section.querySelector("#repairs-active-table-wrap colgroup");
    const headers = view.section.querySelector("#repairs-active-table-wrap thead tr");
    const readinessColumn = columns.querySelector(".repairs-readiness-column");
    const readinessHeader = headers.querySelector(".repairs-readiness-header");
    for (const [, label, className, flag] of orderMetaColumns) {
      if (!view[flag]) continue;
      const column = document.createElement("col");
      column.className = className;
      column.dataset.repairMeta = "";
      columns.insertBefore(column, readinessColumn);
      const header = document.createElement("th");
      header.scope = "col";
      header.textContent = label;
      header.dataset.repairMeta = "";
      headers.insertBefore(header, readinessHeader);
    }
  };

  const orderMetaCell = (label, value, highlight, field) => {
    const cell = document.createElement("td");
    const title = document.createElement("span");
    title.className = "repairs-order-meta-label panel__meta";
    title.textContent = label;
    const text = document.createElement("span");
    const isReadySend = field === "status" && value?.toLocaleLowerCase("ru-RU") === "готов к отправке";
    if (highlight) text.className = isReadySend ? "repairs-status-highlight repairs-status-ready-send" : "repairs-status-highlight";
    else if (isReadySend) text.className = "repairs-status-ready-send";
    text.textContent = value ?? "—";
    cell.append(title, text);
    return cell;
  };

  const groupDividerRow = (groupKey, label, countValue, colSpan, withSplit) => {
    const row = document.createElement("tr");
    row.className = withSplit ? "repairs-group-row repairs-group-row--split" : "repairs-group-row";
    row.dataset.repairGroup = groupKey;
    const cell = document.createElement("td");
    cell.colSpan = colSpan;
    const inner = document.createElement("div");
    inner.className = "repairs-group-label";
    const title = document.createElement("span");
    title.className = "repairs-group-label__title";
    title.textContent = label;
    const badge = document.createElement("span");
    badge.className = "repairs-group-label__count";
    badge.textContent = String(countValue);
    inner.append(title, badge);
    cell.append(inner);
    row.append(cell);
    return row;
  };

  const validReadiness = (value) => value === undefined || (value && typeof value === "object" && !Array.isArray(value)
    && Number.isSafeInteger(value.totalPositions) && value.totalPositions >= 0 && value.totalPositions <= 100_000
    && Number.isSafeInteger(value.availablePositions) && value.availablePositions >= 0 && value.availablePositions <= value.totalPositions);

  const readinessCell = (readiness, urgentReturnDays) => {
    const cell = document.createElement("td");
    const badge = document.createElement("span");
    const facts = document.createElement("div");
    badge.className = "repairs-readiness";
    facts.className = "repairs-readiness-facts";
    let tone = "unknown";
    let label = "Наличие ещё не проверено";
    if (readiness) {
      const { totalPositions: total, availablePositions: available } = readiness;
      tone = total === 0 ? "empty" : available === total ? "ready" : "waiting";
      label = total === 0 ? "Не найдено товаров" : available === total ? "Все товары в наличии" : "Есть товары к получению";
      if (total > 0) {
        const detail = document.createElement("span");
        detail.className = "repairs-readiness-detail panel__meta";
        detail.textContent = `В наличии ${available} из ${total} позиций`;
        facts.append(detail);
      }
    }
    badge.dataset.tone = tone;
    badge.textContent = label;
    cell.append(badge);
    if (urgentReturnDays !== undefined) {
      const reminder = document.createElement("span");
      reminder.className = "repairs-urgent-return";
      reminder.textContent = `Возврат · ${urgentReturnDays} дн.`;
      facts.append(reminder);
    }
    if (facts.childElementCount) cell.append(facts);
    return cell;
  };

  const validPayment = ({ paymentStatus: status, amountDue: due }) => {
    if (status !== undefined && !["paid", "payment_required", "partially_paid"].includes(status)) return false;
    if (due === undefined) return status !== "partially_paid";
    return status !== undefined && typeof due === "number" && Number.isFinite(due) && due >= 0
      && (status === "paid" ? due === 0 : due > 0);
  };
  const amountFormat = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const integerFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
  const validPaymentOptions = (options) => {
    if (options === undefined) return true;
    const amount = (value, max = 9_999_999_999_999.99) => typeof value === "number" && Number.isFinite(value)
      && value >= 0 && value <= max && /^\d+(?:\.\d{1,2})?$/.test(String(value));
    return options && typeof options === "object" && !Array.isArray(options)
      && amount(options.cardAmountDue)
      && (options.cashAmountDue === null && options.cashDiscountPercent === null
        || amount(options.cashAmountDue) && amount(options.cashDiscountPercent, 100));
  };
  const paymentCell = ({ paymentStatus: status, paymentOptions: options }) => {
    const cell = document.createElement("td");
    const badge = document.createElement("span");
    badge.className = "repairs-payment";
    badge.dataset.status = status ?? "unknown";
    badge.textContent = status === "partially_paid" ? "Частично оплачен" : status === "payment_required" ? "Не оплачен" : status === "paid" ? "Оплачен" : "Оплата ещё не проверена";
    cell.append(badge);
    if (status === "paid") return cell;
    const detail = document.createElement("div");
    detail.className = "repairs-payment-detail";
    const title = document.createElement("span");
    title.textContent = "Осталось оплатить:";
    const list = document.createElement("ul");
    const card = document.createElement("li");
    card.className = "repairs-payment-card";
    card.textContent = `Картой: ${options ? amountFormat.format(options.cardAmountDue) : "—"}`;
    const cash = document.createElement("li");
    cash.className = "repairs-payment-cash";
    cash.textContent = `Наличка: ${options ? options.cashAmountDue === null ? "Недоступно" : amountFormat.format(options.cashAmountDue) : "—"}`;
    if (options?.cashDiscountPercent != null) {
      const discount = document.createElement("strong");
      discount.className = "repairs-payment-discount";
      const discountMinor = Math.max(0, Math.round(options.cardAmountDue * 100) - Math.round(options.cashAmountDue * 100));
      const discountRubles = Math.floor((discountMinor + 50) / 100);
      discount.textContent = `скидка ${integerFormat.format(options.cashDiscountPercent)}%/${integerFormat.format(discountRubles)}руб`;
      cash.append(" (", discount, ")");
    }
    list.append(card, cash);
    detail.append(title, list);
    if (!options) {
      const note = document.createElement("span");
      note.className = "repairs-payment-note";
      note.textContent = "Суммы по способам оплаты ещё не получены из 1С";
      detail.append(note);
    }
    cell.append(detail);
    return cell;
  };

  const parseRepairs = (payload, fresh = false) => {
    if (!Array.isArray(payload?.repairs) || payload.repairs.some((card) => !card
      || ["documentId", "number", "date", "vehicleName", "status"].some((key) => typeof card[key] !== "string")
      || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(card.documentId)
      || (card.counterpartyName !== undefined && (typeof card.counterpartyName !== "string" || !card.counterpartyName.trim()))
      || card.responsibleFio !== undefined && (typeof card.responsibleFio !== "string" || !card.responsibleFio.trim() || card.responsibleFio.length > 256)
      || card.unposted !== undefined && card.unposted !== true
      || ["contactName", "contactPhone"].some((field) => card[field] !== undefined
        && (typeof card[field] !== "string" || !card[field].trim() || card[field].length > (field === "contactName" ? 500 : 200)
          || /[\u0000-\u001f\u007f-\u009f]/u.test(card[field])))
      || !validReadiness(card.goodsReadiness) || fresh && !card.goodsReadiness
      || card.urgentReturnDays !== undefined && (!Number.isSafeInteger(card.urgentReturnDays) || card.urgentReturnDays < 0 || card.urgentReturnDays > 5)
      || card.draftsCount !== undefined && (!Number.isSafeInteger(card.draftsCount) || card.draftsCount < 0)
      || card.missingDraftsCount !== undefined && (!Number.isSafeInteger(card.missingDraftsCount) || card.missingDraftsCount < 0)
      || !validPayment(card) || !validPaymentOptions(card.paymentOptions)
      || card.total !== undefined && (typeof card.total !== "number" || !Number.isFinite(card.total) || card.total < 0)
      || card.paidAmount !== undefined && (typeof card.paidAmount !== "number" || !Number.isFinite(card.paidAmount) || card.paidAmount < 0)
      || card.discountPercent !== undefined && (typeof card.discountPercent !== "number" || !Number.isFinite(card.discountPercent) || card.discountPercent < 0 || card.discountPercent > 100)
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(card.date))) {
      throw new Error("Invalid repairs response");
    }
    return payload.repairs;
  };
  const readRepairs = async (response) => {
    if (!response.ok) throw new Error("Repairs request failed");
    const payload = await response.json();
    const repairs = parseRepairs(payload);
    if (payload.unverified !== undefined && (!Array.isArray(payload.unverified)
      || payload.unverified.some((item) => typeof item !== "string"))) throw new Error("Invalid verification state");
    const allOpen = payload.allOpen === true;
    return { repairs, unverified: payload.unverified ?? [], extendedStatuses: allOpen || Boolean(payload.repairView),
      showStatus: payload.repairView?.showStatus ?? allOpen, showAssignee: payload.repairView?.showAssignee ?? allOpen,
      canChangeStatus: payload.canChangeStatus === true,
      canViewArchive: payload.canViewArchive !== false,
      orderPermissions: payload.orderPermissions && typeof payload.orderPermissions === "object" ? payload.orderPermissions : null };
  };

  const dateCell = (isoDate) => {
    const cell = document.createElement("td");
    cell.className = "repairs-date-cell";
    const title = document.createElement("span");
    title.className = "repairs-order-meta-label panel__meta";
    title.textContent = "Дата";
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(isoDate || "");
    const day = document.createElement("span");
    day.className = "repairs-date-day";
    day.textContent = match ? `${match[3]}.${match[2]}.${match[1]}` : "—";
    cell.append(title, day);
    if (match && (match[4] !== "00" || match[5] !== "00")) {
      const time = document.createElement("span");
      time.className = "repairs-date-time panel__meta";
      time.textContent = `${match[4]}:${match[5]}`;
      cell.append(time);
    }
    return cell;
  };

  const syncDateSortUi = () => {
    const isAsc = view.dateSort === "asc";
    const arrow = isAsc ? "↑" : "↓";
    if (view.dateSortHeader) view.dateSortHeader.setAttribute("aria-sort", isAsc ? "ascending" : "descending");
    if (view.dateSortButton) {
      const dir = view.dateSortButton.querySelector(".repairs-sort-btn__dir");
      if (dir) dir.textContent = arrow;
      view.dateSortButton.title = isAsc ? "Сначала старые (нажмите для сортировки по убыванию)" : "Сначала свежие (нажмите для сортировки по возрастанию)";
    }
    if (view.pcDateSortButton) {
      const dir = view.pcDateSortButton.querySelector(".repairs-sort-btn__dir");
      if (dir) dir.textContent = arrow;
    }
    if (view.mobileDateSortButton) {
      view.mobileDateSortButton.textContent = `Дата ${arrow}`;
      view.mobileDateSortButton.hidden = view.mode !== "active";
    }
  };

  const buildRepairRow = (card, metaColumns) => {
    const row = document.createElement("tr");
    row.dataset.repairDocumentId = card.documentId;
    row.dataset.repairClientType = card.counterpartyName ? "legal" : "individual";
    const signal = orderSignals.get(card.status.toLocaleLowerCase("ru-RU"));
    if (signal) row.dataset.repairSignal = signal;
    const vehicleCell = document.createElement("td");
    const vehicle = document.createElement("span");
    vehicle.className = "repairs-vehicle-name";
    const { name, plate } = splitRepairVehicleName(card.vehicleName);
    vehicle.textContent = name || (card.counterpartyName ? "Договор не указан" : "—");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "repair-order-link";
    open.setAttribute("aria-haspopup", "dialog");
    open.setAttribute("aria-label", `Открыть заказ-наряд ${card.number}, ${name || card.counterpartyName || ""}`);
    open.append(vehicle);
    vehicleCell.append(open);
    open.addEventListener("click", () => orderView.open(card, open));
    if (plate) {
      const registration = document.createElement("span");
      registration.className = "repairs-vehicle-plate";
      registration.textContent = plate;
      vehicleCell.append(registration);
    }
    if (card.counterpartyName) {
      const counterparty = document.createElement("span");
      counterparty.className = "repairs-counterparty panel__meta";
      counterparty.textContent = card.counterpartyName;
      vehicleCell.append(counterparty);
    }
    for (const [field, className] of [["contactName", "repairs-contact-name"], ["contactPhone", "repairs-contact-phone"]]) {
      if (!card[field]) continue;
      const contact = document.createElement("span");
      contact.className = `${className} repairs-contact`;
      contact.textContent = card[field];
      vehicleCell.append(contact);
    }
    if (card.draftsCount > 0) {
      const draftPill = document.createElement("span");
      draftPill.className = card.missingDraftsCount > 0
        ? "repairs-draft-pill repairs-draft-pill--missing"
        : "repairs-draft-pill";
      draftPill.textContent = card.missingDraftsCount > 0
        ? `Черновики: ${card.draftsCount} (нет в базе: ${card.missingDraftsCount})`
        : `Черновики: ${card.draftsCount}`;
      vehicleCell.append(draftPill);
    }
    if (isOwnGoodsOnlyItem(card)) {
      const ownPill = document.createElement("span");
      ownPill.className = "repairs-own-goods-pill";
      ownPill.textContent = "Ваши товары";
      ownPill.title = ownGoodsTooltip(card);
      vehicleCell.append(ownPill);
    }
    row.append(vehicleCell, dateCell(card.date));
    for (const [field, label] of metaColumns) row.append(orderMetaCell(label, card[field], signal && field === "status", field));
    row.append(readinessCell(card.goodsReadiness, card.urgentReturnDays), paymentCell(card));
    return row;
  };

  const renderRows = () => {
    const { rows, count, search, repairs } = view;
    if (Array.isArray(repairs)) {
      syncSelectOptions(view.pcFilterStatus, repairs.map((c) => c.status), "Все состояния", pcFilters.status);
      syncSelectOptions(view.pcFilterResponsible, repairs.map((c) => c.responsibleFio), "Все ответственные", pcFilters.responsible);
    }
    const searched = filterRepairCards(repairs, search.value, view).filter((card) => matchesPcFilters(card, false));
    const { legal, individual, visible } = partitionRepairCards(searched, view.clientFilter, view.dateSort);
    updateClientFilterCounts(searched.length, legal.length, individual.length);
    if (visible.some((card) => view.unverified.has(card.documentId))) { invalidateView([]); return; }
    view.failed = false;
    const fragment = document.createDocumentFragment();
    const metaColumns = orderMetaColumns.filter(([, , , flag]) => view[flag]);
    const colSpan = rows.parentElement.tHead.rows[0].cells.length;
    const showGroups = view.clientFilter === "all" && legal.length > 0 && individual.length > 0;
    if (showGroups) {
      fragment.append(groupDividerRow("legal", "Юр. лица", legal.length, colSpan, false));
      for (const card of legal) fragment.append(buildRepairRow(card, metaColumns));
      fragment.append(groupDividerRow("individual", "Физ. лица", individual.length, colSpan, true));
      for (const card of individual) fragment.append(buildRepairRow(card, metaColumns));
    } else {
      for (const card of visible) fragment.append(buildRepairRow(card, metaColumns));
    }
    rows.replaceChildren(fragment);
    const emptyText = !repairs.length
      ? (view.extendedStatuses ? "По текущему отбору заказ-нарядов нет." : "Заказ-нарядов в работе нет.")
      : !searched.length
        ? "По текущим фильтрам заказ-наряды не найдены."
        : (view.clientFilter === "legal" ? "Заказ-нарядов юридических лиц нет." : "Заказ-нарядов физических лиц нет.");
    if (!visible.length) showMessage(rows, emptyText);
    renderPcActiveTable(legal, individual, visible, showGroups, emptyText);
    syncPcFilterUi();
    pcJournal?.updateActiveData({ workOrders: Array.isArray(repairs) ? repairs : [], customerOrders: openOrdersItems });
    count.textContent = search.value.trim() || hasActivePcFilters() ? `${visible.length} из ${repairs.length}` : String(repairs.length);
    count.hidden = false;
  };

  const renderView = (repairs) => {
    const { feedback, tab } = view;
    view.repairs = repairs;
    if (view.mode === "active") {
      renderRows();
      if (!view.failed) { feedback.textContent = ""; delete feedback.dataset.tone; }
    }
    const canRead = !authReady || Boolean(authUser?.isAdmin || authUser?.permissions?.includes("repairs"));
    tab.hidden = !canRead;
  };

  const invalidateView = (ids = view.repairs?.map((card) => card.documentId) ?? []) => {
    for (const id of ids) view.unverified.add(id);
    view.failed = true;
    rememberVerification();
    view.count.hidden = true;
    view.feedback.dataset.tone = "error";
    view.feedback.textContent = failureMessage;
    showMessage(view.rows, "Актуальные данные недоступны.");
  };
  const paintBusy = (busy) => {
    view.section.classList.toggle("is-refreshing", busy);
    view.section.setAttribute("aria-busy", String(busy));
    view.refreshButton.disabled = busy;
    view.refreshButton.textContent = busy ? "Обновляем…" : "Обновить";
    view.search.disabled = busy;
    for (const button of view.clientFilterButtons) button.disabled = busy;
    pcJournal?.setBusy(busy);
  };
  const finishRefresh = () => {
    loading = false;
    if (pendingLive) {
      pendingLive = false;
      refreshRequested = false;
      void refresh({ live: true });
    } else if (refreshRequested) { refreshRequested = false; void refresh({ background: true }); }
    else scheduleRefresh();
  };
  const refreshLive = async () => {
    // If the initial list failed, discover its permitted IDs before requesting fresh data.
    if (view.repairs === null) {
      loading = true;
      clearRefreshTimer();
      const generation = liveGeneration;
      paintBusy(true);
      try {
        const payload = await readRepairs(await fetch("/api/repairs", {
          cache: "no-store", signal: AbortSignal.timeout(15_000),
        }));
        if (generation !== liveGeneration) return;
        setScope(view, payload);
        view.repairs = payload.repairs;
        restoreVerification(payload.repairs);
        for (const id of payload.unverified) view.unverified.add(id);
      } catch {
        if (generation === liveGeneration) { invalidateView(); paintBusy(false); finishRefresh(); }
        return;
      }
      if (generation !== liveGeneration) return;
      loading = false;
      paintBusy(false);
    }
    // Freeze the visible subset. An order outside the current search or client filter is never requested.
    const visible = partitionRepairCards(filterRepairCards(view.repairs ?? [], view.search.value, view), view.clientFilter).visible;
    const ids = visible.map((card) => card.documentId);
    if (!ids.length) {
      view.feedback.textContent = view.failed ? failureMessage : "Нет показанных заказ-нарядов для обновления.";
      scheduleRefresh();
      return;
    }
    loading = true;
    clearRefreshTimer();
    const attempt = ++liveGeneration;
    const controller = new AbortController();
    liveController = controller;
    const current = () => attempt === liveGeneration;
    const route = "/api/repairs/refresh";
    paintBusy(true);
    for (const id of ids) view.unverified.add(id);
    rememberVerification();
    view.count.hidden = true;
    view.feedback.dataset.tone = "loading";
    view.feedback.textContent = "Обновляем данные из 1С…";
    showMessage(view.rows, "Проверяем показанные заказ-наряды…");
    try {
      const fresh = new Map();
      const createBatch = (documentIds, signal) => fetch(route, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentIds }), signal });
      // 1C leases at most 200 orders per job. Keep one job in flight per user.
      for (let offset = 0; offset < ids.length; offset += 200) {
        let batch = ids.slice(offset, offset + 200);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]);
        let created = await createBatch(batch, signal);
        if (created.status === 404) {
          // The background sender may have already removed a closed order.
          const latest = await readRepairs(await fetch("/api/repairs", { cache: "no-store", signal }));
          if (!current()) return;
          if (latest.extendedStatuses !== view.extendedStatuses) throw new Error("Repair scope changed");
          const stillVisible = new Set(latest.repairs.map((card) => card.documentId));
          const remaining = batch.filter((id) => stillVisible.has(id));
          if (remaining.length === batch.length) throw new Error("Refresh failed");
          if (!remaining.length) continue;
          batch = remaining;
          created = await createBatch(batch, signal);
        }
        if (!created.ok) throw new Error("Refresh failed");
        let result = (await created.json()).refresh;
        const requestId = result?.id;
        if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId)) throw new Error("Invalid refresh ID");
        const requestRoute = `/api/repairs/refresh/${requestId}`;
        if (!current()) { void fetch(requestRoute, { method: "DELETE", keepalive: true }).catch(() => {}); return; }
        liveRequest = requestRoute;
        const deadline = Math.min(Date.parse(result.expiresAt), Date.now() + 60_000);
        if (!Number.isFinite(deadline)) throw new Error("Invalid refresh deadline");
        while (result.status === "pending") {
          if (Date.now() >= deadline) throw new Error("Refresh timeout");
          // The server replies as soon as 1C commits the result, without a polling delay.
          const response = await fetch(`${requestRoute}?waitSeconds=20`, { cache: "no-store", signal });
          if (!response.ok) throw new Error("Refresh poll failed");
          result = (await response.json()).refresh;
          if (!current()) return;
          if (result?.id !== requestId) throw new Error("Unrelated refresh");
        }
        if (result.status !== "completed" || !Array.isArray(result.removedDocumentIds)) throw new Error("Refresh not confirmed");
        const cards = parseRepairs(result, true);
        const covered = [...cards.map((card) => card.documentId), ...result.removedDocumentIds];
        const requested = new Set(batch);
        if (covered.length !== batch.length || new Set(covered).size !== batch.length || covered.some((id) => !requested.has(id))
          || cards.some((card) => view.extendedStatuses ? /^заверш[её]н$/iu.test(card.status.trim()) : card.status !== "В работе")) {
          throw new Error("Incomplete refresh");
        }
        for (const card of cards) fresh.set(card.documentId, card);
        liveRequest = undefined;
      }
      const requested = new Set(ids);
      const repairs = [];
      for (const card of view.repairs) {
        if (!requested.has(card.documentId)) repairs.push(card);
        else if (fresh.has(card.documentId)) repairs.push(fresh.get(card.documentId));
      }
      for (const id of ids) view.unverified.delete(id);
      rememberVerification();
      renderView(repairs);
      if (!view.failed) {
        view.feedback.dataset.tone = "success";
        view.feedback.textContent = "Показанные заказ-наряды обновлены.";
      }
      if (active && view.tab.hidden) onActiveEmpty?.();
    } catch {
      if (current()) invalidateView(ids);
    } finally {
      if (current()) {
        if (liveRequest) void fetch(liveRequest, { method: "DELETE", keepalive: true }).catch(() => {});
        liveRequest = undefined;
        liveController = undefined;
        paintBusy(false);
        finishRefresh();
      }
    }
  };

  async function refresh({ background = false, live = false } = {}) {
    if (!authReady) return;
    if (loading) {
      if (live) pendingLive = true;
      else refreshRequested = true;
      return;
    }
    if (live) return refreshLive();
    const canRead = authUser?.isAdmin || authUser?.permissions?.includes("repairs");
    if (!canRead) {
      scheduleRefresh();
      return;
    }
    loading = true;
    clearRefreshTimer();
    const generation = liveGeneration;
    view.refreshButton.disabled = true;
    view.section.setAttribute("aria-busy", "true");
    if (active && !view.failed && (!background || !loaded)) {
      const { feedback, count, rows } = view;
      feedback.textContent = "Загрузка…";
      delete feedback.dataset.tone;
      count.hidden = true;
      showMessage(rows, "Загрузка заказ-нарядов…");
    }
    try {
      const response = await fetch("/api/repairs", {
        cache: "no-store", signal: AbortSignal.timeout(15_000),
      });
      const payload = await readRepairs(response);
      if (generation !== liveGeneration) return;
      // A cache read cannot repair a failed request to 1C or restore unconfirmed values.
      setScope(view, payload);
      restoreVerification(payload.repairs);
      for (const id of payload.unverified) view.unverified.add(id);
      renderView(payload.repairs);
      loaded = true;
      if (active && view.tab.hidden) onActiveEmpty?.();
    } catch {
      if (!active || generation !== liveGeneration) return;
      invalidateView();
    } finally {
      if (generation !== liveGeneration) return;
      view.refreshButton.disabled = false;
      view.section.setAttribute("aria-busy", "false");
      finishRefresh();
    }
  }

  const archiveQueryKey = () => [
    view.search.value.trim(),
    archiveDocType,
    view.clientFilter,
    view.archiveDateFrom?.value || "",
    view.archiveDateTo?.value || "",
  ].join("|");

  const renderArchiveRows = () => {
    if (!view.archiveRows) return;
    if (view.archiveLoading) view.archiveLoading.hidden = true;
    if (view.archiveMoreLoading) view.archiveMoreLoading.hidden = true;
    if (typeof archiveTotalCount === "number") {
      view.count.textContent = String(archiveTotalCount);
      view.count.hidden = false;
    } else {
      view.count.hidden = true;
    }
    if (!archiveItems.length) {
      const row = document.createElement("tr");
      row.className = "results-table__empty";
      const cell = document.createElement("td");
      cell.colSpan = 3;
      cell.textContent = view.search.value.trim() || archiveDocType !== "all" || view.clientFilter !== "all"
        || view.archiveDateFrom?.value || view.archiveDateTo?.value
        ? "По текущему отбору завершённых заказов не найдено."
        : "Завершённых заказ-нарядов и заказов покупателя пока нет.";
      row.append(cell);
      view.archiveRows.replaceChildren(row);
      if (view.archiveMoreWrap) view.archiveMoreWrap.hidden = true;
      if (view.archiveMoreButton) view.archiveMoreButton.hidden = true;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of archiveItems) {
      const tr = document.createElement("tr");
      tr.className = "repairs-archive-row";
      tr.dataset.archiveDocumentId = item.documentId;

      // Наименование
      const nameTd = document.createElement("td");
      nameTd.className = "repairs-archive-cell-name";
      const primaryText = item.isLegalEntity
        ? (item.contractName || item.customerName || "—")
        : (item.customerName || item.vehicleName || "—");
      const { name: vName, plate } = splitRepairVehicleName(primaryText);
      const nameLine = document.createElement("div");
      nameLine.className = "repairs-archive-name-line";
      const buyerBtn = document.createElement("button");
      buyerBtn.type = "button";
      buyerBtn.className = "repair-order-link";
      buyerBtn.setAttribute("aria-haspopup", "dialog");
      buyerBtn.textContent = vName || primaryText;
      buyerBtn.addEventListener("click", () => openArchiveOrder(item.documentId, item, buyerBtn));
      nameLine.append(buyerBtn);
      if (plate) {
        const plateSpan = document.createElement("span");
        plateSpan.className = "repairs-vehicle-plate";
        plateSpan.textContent = plate;
        nameLine.append(plateSpan);
      }
      nameTd.append(nameLine);
      if (item.isLegalEntity && item.customerName && item.customerName !== primaryText) {
        const cp = document.createElement("div");
        cp.className = "repairs-counterparty panel__meta";
        cp.textContent = item.customerName;
        nameTd.append(cp);
      }
      if (item.documentType === "workOrder" && isOwnGoodsOnlyItem(item)) {
        const ownPill = document.createElement("span");
        ownPill.className = "repairs-own-goods-pill";
        ownPill.textContent = "Ваши товары";
        ownPill.title = ownGoodsTooltip(item);
        nameTd.append(ownPill);
      }

      // Дата и заказ
      const docTd = document.createElement("td");
      docTd.className = "repairs-archive-cell-doc";
      const dateEl = document.createElement("div");
      dateEl.className = "repairs-archive-date";
      dateEl.textContent = formatShortDocDate(item.date);
      const docLine = document.createElement("div");
      docLine.className = "repairs-archive-order-line";
      const typeBadge = document.createElement("span");
      typeBadge.className = `repairs-archive-doc-badge repairs-archive-doc-badge--${item.documentType}`;
      typeBadge.textContent = item.documentType === "workOrder" ? "ЗН" : "Заказ";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "repair-order-link repairs-archive-order-num";
      openBtn.setAttribute("aria-haspopup", "dialog");
      const shortNum = formatShortDocNumber(item.number);
      openBtn.textContent = `№ ${shortNum || item.number}`;
      openBtn.addEventListener("click", () => openArchiveOrder(item.documentId, item, openBtn));
      docLine.append(typeBadge, openBtn);
      if (item.cancelled) {
        const cancelBadge = document.createElement("span");
        cancelBadge.className = "repairs-archive-doc-badge repairs-archive-doc-badge--cancelled";
        cancelBadge.textContent = "Отменён";
        docLine.append(cancelBadge);
      }
      docTd.append(dateEl, docLine);

      // Сумма
      const totalTd = document.createElement("td");
      totalTd.className = "is-num repairs-archive-cell-total";
      const totalLabel = document.createElement("span");
      totalLabel.className = "customer-mobile-label";
      totalLabel.textContent = "Сумма:";
      const totalStrong = document.createElement("strong");
      totalStrong.textContent = archiveMoneyFmt.format(item.total);
      totalTd.append(totalLabel, totalStrong);

      tr.append(nameTd, docTd, totalTd);
      tr.addEventListener("click", (event) => {
        if (event.target.closest("button, a")) return;
        openArchiveOrder(item.documentId, item, buyerBtn);
      });
      frag.append(tr);
    }
    view.archiveRows.replaceChildren(frag);
    if (view.archiveLoading) view.archiveLoading.hidden = true;
    if (view.archiveMoreLoading) view.archiveMoreLoading.hidden = true;
    if (view.archiveMoreButton) view.archiveMoreButton.hidden = !archiveHasMore;
    if (view.archiveMoreWrap) view.archiveMoreWrap.hidden = !archiveHasMore;
    pcJournal?.updateArchiveData({
      items: archiveItems,
      totalCount: archiveTotalCount,
      hasMore: archiveHasMore,
      loading: archiveLoading,
    });
    scheduleArchiveAutoLoadCheck();
  };

  const showArchiveSearching = () => {
    archiveItems = [];
    archiveHasMore = false;
    archiveTotalCount = null;
    archiveAutoLoadPaused = false;
    if (view.mode !== "archive") return;
    pcJournal?.updateArchiveData({ items: [], totalCount: null, hasMore: false, loading: true });
    view.archiveRows.replaceChildren();
    if (view.archiveTableWrap) view.archiveTableWrap.scrollTop = 0;
    view.count.hidden = true;
    if (view.archiveMoreWrap) view.archiveMoreWrap.hidden = true;
    if (view.archiveMoreLoading) view.archiveMoreLoading.hidden = true;
    if (view.archiveMoreButton) view.archiveMoreButton.hidden = true;
    if (view.archiveLoading) view.archiveLoading.hidden = false;
    view.feedback.textContent = "";
    delete view.feedback.dataset.tone;
  };

  const maybeAutoLoadArchive = () => {
    if (
      view.mode !== "archive"
      || !active
      || !archiveHasMore
      || archiveLoading
      || archiveAutoLoadPaused
      || archiveDebounce
      || !archiveItems.length
    ) return;
    const scroller = view.archiveTableWrap;
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 320) {
        void loadArchive({ append: true });
      }
      return;
    }
    if (!view.archiveMoreWrap || view.archiveMoreWrap.hidden) return;
    const moreRect = view.archiveMoreWrap.getBoundingClientRect();
    if (moreRect.height > 0 && moreRect.top <= window.innerHeight + 320) {
      void loadArchive({ append: true });
    }
  };

  const scheduleArchiveAutoLoadCheck = () => {
    if (!archiveHasMore || archiveLoading || archiveAutoLoadPaused || archiveDebounce || !archiveItems.length) return;
    requestAnimationFrame(() => maybeAutoLoadArchive());
  };

  const loadArchive = async ({ append = false } = {}) => {
    if (view.canViewArchive === false) return;
    if (append && (archiveLoading || !archiveHasMore || archiveDebounce || !archiveItems.length)) return;
    if (!append) {
      clearTimeout(archiveDebounce);
      archiveDebounce = null;
    }
    archiveController?.abort();
    const controller = new AbortController();
    archiveController = controller;
    archiveLoading = true;
    archiveAutoLoadPaused = false;

    const requestKey = archiveQueryKey();
    if (append) {
      if (view.archiveMoreWrap) view.archiveMoreWrap.hidden = false;
      if (view.archiveMoreLoading) view.archiveMoreLoading.hidden = false;
      if (view.archiveMoreButton) view.archiveMoreButton.hidden = true;
    } else {
      showArchiveSearching();
      view.refreshButton.disabled = true;
      view.section.setAttribute("aria-busy", "true");
    }

    const offset = append ? archiveItems.length : 0;
    const params = new URLSearchParams({
      docType: archiveDocType,
      clientType: view.clientFilter,
      offset: String(offset),
      limit: "50",
    });
    const q = view.search.value.trim();
    if (q) params.set("query", q);
    if (view.archiveDateFrom?.value) params.set("dateFrom", view.archiveDateFrom.value);
    if (view.archiveDateTo?.value) params.set("dateTo", view.archiveDateTo.value);

    try {
      const res = await fetch(`/api/repairs/archive?${params.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller !== archiveController) return;
      if (!res.ok || !Array.isArray(payload?.items)) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить архив заказов.");
      }
      archiveLoaded = true;
      lastArchiveQueryKey = requestKey;
      archiveItems = append ? [...archiveItems, ...payload.items] : payload.items;
      archiveHasMore = payload.hasMore === true && payload.items.length > 0;
      if (typeof payload.totalCount === "number") archiveTotalCount = payload.totalCount;
      if (view.mode === "archive") {
        view.feedback.textContent = "";
        delete view.feedback.dataset.tone;
        pcJournal?.setFeedback("", "");
        renderArchiveRows();
      }
    } catch (error) {
      if (error?.name === "AbortError" || controller !== archiveController) return;
      if (append) archiveAutoLoadPaused = true;
      if (view.mode === "archive") {
        if (view.archiveLoading) view.archiveLoading.hidden = true;
        const errMsg = error?.name === "TimeoutError"
          ? "1С не ответила вовремя при загрузке архива."
          : (error?.message || "Не удалось загрузить архив заказов.");
        view.feedback.dataset.tone = "error";
        view.feedback.textContent = errMsg;
        pcJournal?.setFeedback(errMsg, "error");
      }
    } finally {
      if (controller !== archiveController) return;
      archiveLoading = false;
      if (view.mode === "archive") {
        if (view.archiveLoading && !archiveDebounce) view.archiveLoading.hidden = true;
        view.refreshButton.disabled = false;
        view.section.setAttribute("aria-busy", "false");
      }
      if (view.archiveMoreLoading) view.archiveMoreLoading.hidden = true;
      if (view.archiveMoreButton) {
        view.archiveMoreButton.hidden = !archiveHasMore;
        view.archiveMoreButton.disabled = false;
        view.archiveMoreButton.textContent = "Показать ещё";
      }
      if (view.archiveMoreWrap) view.archiveMoreWrap.hidden = !archiveHasMore || !archiveItems.length;
      pcJournal?.updateArchiveData({
        items: archiveItems,
        totalCount: archiveTotalCount,
        hasMore: archiveHasMore,
        loading: false,
      });
      if (archiveHasMore && !archiveAutoLoadPaused && archiveItems.length) scheduleArchiveAutoLoadCheck();
    }
  };

  const openArchiveOrder = (documentId, item = null, trigger = null) => {
    if (view.canViewArchive === false) return;
    if (item?.documentType === "workOrder") {
      orderView.openArchivedWorkOrder(item, trigger);
      return;
    }
    archiveDocDialog.open({
      url: `/api/repairs/archive/${encodeURIComponent(documentId)}`,
      title: item ? formatDocumentFullTitle(item.documentType, item.number, item.date) : "Завершённый заказ",
      number: item?.number || "",
      trigger,
      allowHistoryJump: true,
    });
  };

  // --- Unfinished Customer Orders («Заказы покупателя») ---
  const openOrdersQueryKey = () => [view.search.value.trim(), view.clientFilter].join("|");

  const renderOpenOrdersRows = () => {
    if (!view.openOrdersRows) return;
    if (view.openOrdersLoading) view.openOrdersLoading.hidden = true;
    if (view.openOrdersMoreLoading) view.openOrdersMoreLoading.hidden = true;
    syncSelectOptions(view.pcFilterStatus, openOrdersItems.map((i) => i.status), "Все состояния", pcFilters.status);
    syncSelectOptions(view.pcFilterResponsible, openOrdersItems.map((i) => i.responsibleFio), "Все ответственные", pcFilters.responsible);
    const displayedOrders = isPcDenseMode() ? openOrdersItems.filter((item) => matchesPcFilters(item, true)) : openOrdersItems;
    renderPcOrdersTable(displayedOrders);
    syncPcFilterUi();
    if (typeof openOrdersTotalCount === "number") {
      view.count.textContent = isPcDenseMode() && (pcFilters.status || pcFilters.responsible || pcFilters.payment)
        ? `${displayedOrders.length} из ${openOrdersTotalCount}`
        : String(openOrdersTotalCount);
      view.count.hidden = false;
    } else {
      view.count.hidden = true;
    }
    if (!openOrdersItems.length) {
      const row = document.createElement("tr");
      row.className = "results-table__empty";
      const cell = document.createElement("td");
      cell.colSpan = 4;
      cell.textContent = view.search.value.trim() || view.clientFilter !== "all"
        ? "По текущему отбору незавершённых заказов покупателя не найдено."
        : "Незавершённых заказов покупателя сейчас нет.";
      row.append(cell);
      view.openOrdersRows.replaceChildren(row);
      if (view.openOrdersMoreWrap) view.openOrdersMoreWrap.hidden = true;
      if (view.openOrdersMoreButton) view.openOrdersMoreButton.hidden = true;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of openOrdersItems) {
      const tr = document.createElement("tr");
      tr.className = "repairs-archive-row repairs-open-order-row";
      tr.dataset.openOrderDocumentId = item.documentId;

      // Покупатель и договор
      const nameTd = document.createElement("td");
      nameTd.className = "repairs-archive-cell-name";
      const primaryText = item.isLegalEntity
        ? (item.contractName || item.customerName || "—")
        : (item.customerName || "—");
      const { name: vName, plate } = splitRepairVehicleName(primaryText);
      const nameLine = document.createElement("div");
      nameLine.className = "repairs-archive-name-line";
      const buyerBtn = document.createElement("button");
      buyerBtn.type = "button";
      buyerBtn.className = "repair-order-link";
      buyerBtn.setAttribute("aria-haspopup", "dialog");
      buyerBtn.textContent = vName || primaryText;
      buyerBtn.addEventListener("click", () => orderView.openCustomerOrder(item, buyerBtn));
      nameLine.append(buyerBtn);
      if (plate) {
        const plateSpan = document.createElement("span");
        plateSpan.className = "repairs-vehicle-plate";
        plateSpan.textContent = plate;
        nameLine.append(plateSpan);
      }
      nameTd.append(nameLine);
      if (item.isLegalEntity && item.customerName && item.customerName !== primaryText) {
        const cp = document.createElement("div");
        cp.className = "repairs-counterparty panel__meta";
        cp.textContent = item.customerName;
        nameTd.append(cp);
      }
      if (item.documentType === "workOrder" && isOwnGoodsOnlyItem(item)) {
        const ownPill = document.createElement("span");
        ownPill.className = "repairs-own-goods-pill";
        ownPill.textContent = "Ваши товары";
        ownPill.title = ownGoodsTooltip(item);
        nameTd.append(ownPill);
      }
      if (item.draftsCount > 0) {
        const draftPill = document.createElement("span");
        draftPill.className = item.missingDraftsCount > 0
          ? "repairs-draft-pill repairs-draft-pill--missing"
          : "repairs-draft-pill";
        draftPill.textContent = item.missingDraftsCount > 0
          ? `Черновики: ${item.draftsCount} (нет в базе: ${item.missingDraftsCount})`
          : `Черновики: ${item.draftsCount}`;
        nameTd.append(draftPill);
      }

      // Дата и номер
      const docTd = document.createElement("td");
      docTd.className = "repairs-archive-cell-doc";
      const dateEl = document.createElement("div");
      dateEl.className = "repairs-archive-date";
      dateEl.textContent = formatShortDocDate(item.date);
      const docLine = document.createElement("div");
      docLine.className = "repairs-archive-order-line";
      const typeBadge = document.createElement("span");
      typeBadge.className = "repairs-archive-doc-badge repairs-archive-doc-badge--order";
      typeBadge.textContent = "Заказ";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "repair-order-link repairs-archive-order-num";
      openBtn.setAttribute("aria-haspopup", "dialog");
      const shortNum = formatShortDocNumber(item.number);
      openBtn.textContent = `№ ${shortNum || item.number}`;
      openBtn.addEventListener("click", () => orderView.openCustomerOrder(item, openBtn));
      docLine.append(typeBadge, openBtn);
      docTd.append(dateEl, docLine);

      // Статус
      const statusTd = document.createElement("td");
      statusTd.className = "repairs-open-order-cell-status";
      const statusPill = document.createElement("span");
      statusPill.className = "repairs-open-order-status";
      statusPill.textContent = item.status || "—";
      statusTd.append(statusPill);
      if (item.responsibleFio) {
        const resp = document.createElement("div");
        resp.className = "panel__meta";
        resp.textContent = item.responsibleFio;
        statusTd.append(resp);
      }

      // Сумма
      const totalTd = document.createElement("td");
      totalTd.className = "is-num repairs-archive-cell-total";
      const totalLabel = document.createElement("span");
      totalLabel.className = "customer-mobile-label";
      totalLabel.textContent = "Сумма:";
      const totalStrong = document.createElement("strong");
      totalStrong.textContent = archiveMoneyFmt.format(item.total || 0);
      totalTd.append(totalLabel, totalStrong);

      tr.append(nameTd, docTd, statusTd, totalTd);
      tr.addEventListener("click", (event) => {
        if (event.target.closest("button, a")) return;
        orderView.openCustomerOrder(item, buyerBtn);
      });
      frag.append(tr);
    }
    view.openOrdersRows.replaceChildren(frag);
    if (view.openOrdersLoading) view.openOrdersLoading.hidden = true;
    if (view.openOrdersMoreLoading) view.openOrdersMoreLoading.hidden = true;
    if (view.openOrdersMoreButton) view.openOrdersMoreButton.hidden = !openOrdersHasMore;
    if (view.openOrdersMoreWrap) view.openOrdersMoreWrap.hidden = !openOrdersHasMore;
    scheduleOpenOrdersAutoLoadCheck();
  };

  const showOpenOrdersSearching = () => {
    openOrdersItems = [];
    openOrdersHasMore = false;
    openOrdersTotalCount = null;
    openOrdersAutoLoadPaused = false;
    if (view.mode !== "orders") return;
    view.openOrdersRows?.replaceChildren();
    if (view.openOrdersTableWrap) view.openOrdersTableWrap.scrollTop = 0;
    view.count.hidden = true;
    if (view.openOrdersMoreWrap) view.openOrdersMoreWrap.hidden = true;
    if (view.openOrdersMoreLoading) view.openOrdersMoreLoading.hidden = true;
    if (view.openOrdersMoreButton) view.openOrdersMoreButton.hidden = true;
    if (view.openOrdersLoading) view.openOrdersLoading.hidden = false;
    view.feedback.textContent = "";
    delete view.feedback.dataset.tone;
  };

  const maybeAutoLoadOpenOrders = () => {
    if (
      view.mode !== "orders"
      || !active
      || !openOrdersHasMore
      || openOrdersLoading
      || openOrdersAutoLoadPaused
      || openOrdersDebounce
      || !openOrdersItems.length
    ) return;
    const scroller = view.openOrdersTableWrap;
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
      if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 320) {
        void loadOpenOrders({ append: true });
      }
      return;
    }
    if (!view.openOrdersMoreWrap || view.openOrdersMoreWrap.hidden) return;
    const moreRect = view.openOrdersMoreWrap.getBoundingClientRect();
    if (moreRect.height > 0 && moreRect.top <= window.innerHeight + 320) {
      void loadOpenOrders({ append: true });
    }
  };

  const scheduleOpenOrdersAutoLoadCheck = () => {
    if (!openOrdersHasMore || openOrdersLoading || openOrdersAutoLoadPaused || openOrdersDebounce || !openOrdersItems.length) return;
    requestAnimationFrame(() => maybeAutoLoadOpenOrders());
  };

  const loadOpenOrders = async ({ append = false } = {}) => {
    if (append && (openOrdersLoading || !openOrdersHasMore || openOrdersDebounce || !openOrdersItems.length)) return;
    if (!append) {
      clearTimeout(openOrdersDebounce);
      openOrdersDebounce = null;
    }
    openOrdersController?.abort();
    const controller = new AbortController();
    openOrdersController = controller;
    openOrdersLoading = true;
    openOrdersAutoLoadPaused = false;

    const requestKey = openOrdersQueryKey();
    if (append) {
      if (view.openOrdersMoreWrap) view.openOrdersMoreWrap.hidden = false;
      if (view.openOrdersMoreLoading) view.openOrdersMoreLoading.hidden = false;
      if (view.openOrdersMoreButton) view.openOrdersMoreButton.hidden = true;
    } else {
      showOpenOrdersSearching();
      view.refreshButton.disabled = true;
      view.section.setAttribute("aria-busy", "true");
    }

    const offset = append ? openOrdersItems.length : 0;
    const params = new URLSearchParams({
      clientType: view.clientFilter,
      offset: String(offset),
      limit: "50",
    });
    const q = view.search.value.trim();
    if (q) params.set("query", q);

    try {
      const res = await fetch(`/api/repairs/open-orders?${params.toString()}`, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller !== openOrdersController) return;
      if (!res.ok || !Array.isArray(payload?.items)) {
        throw new Error(typeof payload?.message === "string" ? payload.message : "Не удалось загрузить заказы покупателя.");
      }
      openOrdersLoaded = true;
      lastOpenOrdersQueryKey = requestKey;
      openOrdersItems = append ? [...openOrdersItems, ...payload.items] : payload.items;
      openOrdersHasMore = payload.hasMore === true && payload.items.length > 0;
      if (typeof payload.totalCount === "number") openOrdersTotalCount = payload.totalCount;
      if (view.mode === "orders") {
        view.feedback.textContent = "";
        delete view.feedback.dataset.tone;
        renderOpenOrdersRows();
      } else if (isPcDenseMode() && view.mode === "active") {
        pcJournal?.updateActiveData({ workOrders: Array.isArray(view.repairs) ? view.repairs : [], customerOrders: openOrdersItems });
      }
    } catch (error) {
      if (error?.name === "AbortError" || controller !== openOrdersController) return;
      if (append) openOrdersAutoLoadPaused = true;
      if (view.mode === "orders") {
        if (view.openOrdersLoading) view.openOrdersLoading.hidden = true;
        view.feedback.dataset.tone = "error";
        view.feedback.textContent = error?.name === "TimeoutError"
          ? "1С не ответила вовремя при загрузке заказов покупателя."
          : (error?.message || "Не удалось загрузить заказы покупателя.");
      }
    } finally {
      if (controller !== openOrdersController) return;
      openOrdersLoading = false;
      if (view.mode === "orders") {
        if (view.openOrdersLoading && !openOrdersDebounce) view.openOrdersLoading.hidden = true;
        view.refreshButton.disabled = false;
        view.section.setAttribute("aria-busy", "false");
      }
      if (view.openOrdersMoreLoading) view.openOrdersMoreLoading.hidden = true;
      if (view.openOrdersMoreButton) {
        view.openOrdersMoreButton.hidden = !openOrdersHasMore;
        view.openOrdersMoreButton.disabled = false;
        view.openOrdersMoreButton.textContent = "Показать ещё";
      }
      if (view.openOrdersMoreWrap) view.openOrdersMoreWrap.hidden = !openOrdersHasMore || !openOrdersItems.length;
      if (openOrdersHasMore && !openOrdersAutoLoadPaused && openOrdersItems.length) scheduleOpenOrdersAutoLoadCheck();
    }
  };

  // Silent background loader of open customer orders merged into «Заказ-наряды» on PC
  let mergedOpenOrdersController = null;
  let mergedOpenOrdersInFlight = false;
  const loadOpenOrdersMergedPc = async () => {
    if (mergedOpenOrdersInFlight) return;
    mergedOpenOrdersInFlight = true;
    mergedOpenOrdersController?.abort();
    const controller = new AbortController();
    mergedOpenOrdersController = controller;
    try {
      const res = await fetch("/api/repairs/open-orders?limit=100", {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
      });
      const payload = await res.json().catch(() => null);
      if (controller !== mergedOpenOrdersController) return;
      if (res.ok && Array.isArray(payload?.items)) {
        openOrdersLoaded = true;
        openOrdersItems = payload.items;
        openOrdersHasMore = payload.hasMore === true && payload.items.length > 0;
        if (typeof payload.totalCount === "number") openOrdersTotalCount = payload.totalCount;
        pcJournal?.updateActiveData({ workOrders: Array.isArray(view.repairs) ? view.repairs : [], customerOrders: openOrdersItems });
      }
    } catch {
      // Non-fatal: work orders remain visible even if 1C open-orders request times out.
    } finally {
      if (controller === mergedOpenOrdersController) mergedOpenOrdersInFlight = false;
    }
  };

  const pcJournal = createRepairsPcJournal({
    mountEl: view.pcMount,
    getMode: () => (view.mode === "archive" ? "archive" : "active"),
    setMode: (next) => setRepairsMode(next),
    getClientFilter: () => view.clientFilter,
    setClientFilter: (val) => {
      const btn = view.clientFilterButtons.find((b) => b.dataset.clientFilter === val);
      if (btn) btn.click();
    },
    getSearchValue: () => view.search.value,
    setSearchValue: (val) => {
      if (view.search.value !== val) {
        view.search.value = val;
        view.search.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },
    getAuthUser: () => authUser,
    getOrderPermissions: () => view.orderPermissions,
    getCanChangeStatus: () => Boolean(view.canChangeStatus || authUser?.isAdmin),
    getCanViewArchive: () => view.canViewArchive !== false,
    getArchiveFilters: () => ({
      docType: archiveDocType,
      dateFrom: view.archiveDateFrom?.value || "",
      dateTo: view.archiveDateTo?.value || "",
    }),
    onArchiveFiltersChange: (patch) => {
      if ("docType" in patch && patch.docType && patch.docType !== archiveDocType) {
        archiveDocType = patch.docType;
        for (const b of view.archiveDocTypeButtons) b.setAttribute("aria-pressed", String(b.dataset.archiveDoctype === archiveDocType));
      }
      if ("dateFrom" in patch && view.archiveDateFrom) view.archiveDateFrom.value = patch.dateFrom || "";
      if ("dateTo" in patch && view.archiveDateTo) view.archiveDateTo.value = patch.dateTo || "";
      if (view.mode === "archive") void loadArchive();
    },
    onCreateWorkOrder: () => createButton?.click(),
    onRefresh: () => {
      if (view.mode === "archive") {
        void loadArchive();
      } else {
        void refresh({ live: true });
        void loadOpenOrdersMergedPc();
      }
    },
    onOpenWorkOrder: (card, trigger) => orderView.open(card, trigger),
    onOpenCustomerOrder: (item, trigger) => orderView.openCustomerOrder(item, trigger),
    onOpenArchiveOrder: (id, item, trigger) => openArchiveOrder(id, item, trigger),
    onLoadMoreArchive: () => {
      if (view.mode === "archive" && archiveHasMore && !archiveLoading) {
        archiveAutoLoadPaused = false;
        void loadArchive({ append: true });
      }
    },
    onAfterBatchAction: (updated, command) => {
      if (Array.isArray(updated) && updated.length) {
        const map = new Map(updated.map((u) => [u.id, u]));
        if (command === "setState") {
          if (Array.isArray(view.repairs)) {
            const nextRepairs = view.repairs
              .filter((c) => !map.get(c.documentId)?.completed)
              .map((c) => {
                const u = map.get(c.documentId);
                if (!u) return c;
                return u.card ? u.card : { ...c, status: u.state || c.status };
              });
            const existingIds = new Set(nextRepairs.map((c) => c.documentId));
            for (const u of updated) {
              if (u.workOrder && !u.completed && u.card && !existingIds.has(u.id)) {
                nextRepairs.unshift(u.card);
              }
            }
            view.repairs = nextRepairs;
            renderRows();
          }
          if (openOrdersItems.length) {
            openOrdersItems = openOrdersItems
              .filter((o) => !map.get(o.documentId)?.completed)
              .map((o) => {
                const u = map.get(o.documentId);
                return u ? { ...o, status: u.state || o.status } : o;
              });
            pcJournal?.updateActiveData({ workOrders: Array.isArray(view.repairs) ? view.repairs : [], customerOrders: openOrdersItems });
          }
          if (archiveItems.length) {
            archiveItems = archiveItems
              .filter((a) => {
                const u = map.get(a.documentId);
                return !u || u.completed;
              })
              .map((a) => {
                const u = map.get(a.documentId);
                return u ? { ...a, cancelled: Boolean(u.cancelled) } : a;
              });
            pcJournal?.updateArchiveData({ items: archiveItems });
          }
        } else {
          if (Array.isArray(view.repairs)) {
            view.repairs = view.repairs
              .filter((c) => !map.get(c.documentId)?.deletionMark)
              .map((c) => {
                const u = map.get(c.documentId);
                if (!u) return c;
                const next = { ...c };
                if (u.posted) delete next.unposted;
                else next.unposted = true;
                return next;
              });
            renderRows();
          }
          if (openOrdersItems.length) {
            openOrdersItems = openOrdersItems
              .filter((o) => !map.get(o.documentId)?.deletionMark)
              .map((o) => {
                const u = map.get(o.documentId);
                return u ? { ...o, unposted: !u.posted } : o;
              });
            pcJournal?.updateActiveData({ workOrders: Array.isArray(view.repairs) ? view.repairs : [], customerOrders: openOrdersItems });
          }
          if (archiveItems.length) {
            archiveItems = archiveItems.map((a) => {
              const u = map.get(a.documentId);
              return u ? { ...a, cancelled: Boolean(u.deletionMark || !u.posted) } : a;
            });
            pcJournal?.updateArchiveData({ items: archiveItems });
          }
        }
      }
      if (view.mode === "archive") {
        void loadArchive();
      } else {
        archiveLoaded = false;
      }
      void refresh({ background: true });
      void loadOpenOrdersMergedPc();
    },
  });

  const setRepairsMode = (nextMode) => {
    if (nextMode === "archive" && view.canViewArchive === false) return;
    if (isPcDenseMode() && nextMode === "orders") nextMode = "active";
    if (nextMode !== "active" && nextMode !== "orders" && nextMode !== "archive") return;
    if (view.mode === nextMode) return;
    view.mode = nextMode;
    syncCreate();
    for (const btn of view.modeButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.repairsMode === nextMode));
    }
    const isActive = nextMode === "active";
    const isOrders = nextMode === "orders";
    const isArchive = nextMode === "archive";
    if (view.activeTableWrap) view.activeTableWrap.hidden = !isActive;
    if (view.openOrdersView) view.openOrdersView.hidden = !isOrders;
    if (view.archiveView) view.archiveView.hidden = !isArchive;
    syncDateSortUi();
    syncPcFilterUi();
    if (!isArchive) {
      clearTimeout(archiveDebounce);
      archiveDebounce = null;
      archiveController?.abort();
      archiveController = null;
      archiveLoading = false;
    }
    if (!isOrders) {
      clearTimeout(openOrdersDebounce);
      openOrdersDebounce = null;
      openOrdersController?.abort();
      openOrdersController = null;
      openOrdersLoading = false;
    }
    if (isArchive) {
      clearRefreshTimer();
      view.search.placeholder = "Марка, модель или госномер";
      updateClientFilterCounts();
      if (!archiveLoaded || lastArchiveQueryKey !== archiveQueryKey()) void loadArchive();
      else {
        view.feedback.textContent = "";
        delete view.feedback.dataset.tone;
        renderArchiveRows();
      }
    } else if (isOrders) {
      clearRefreshTimer();
      view.search.placeholder = "Покупатель, договор или номер заказа";
      updateClientFilterCounts();
      if (!openOrdersLoaded || lastOpenOrdersQueryKey !== openOrdersQueryKey()) void loadOpenOrders();
      else {
        view.feedback.textContent = "";
        delete view.feedback.dataset.tone;
        renderOpenOrdersRows();
      }
    } else {
      view.refreshButton.disabled = false;
      view.section.setAttribute("aria-busy", "false");
      const searchFields = [view.showStatus && "статус", view.showAssignee && "исполнитель"].filter(Boolean);
      view.search.placeholder = searchFields.length ? ["Автомобиль", ...searchFields].join(", ") : "Марка, модель или госномер";
      if (view.repairs !== null) {
        renderRows();
        if (!view.failed) { view.feedback.textContent = ""; delete view.feedback.dataset.tone; }
      }
      if (active && !document.hidden) void refresh({ background: true });
      if (isPcDenseMode() && !openOrdersLoaded && !mergedOpenOrdersInFlight) void loadOpenOrdersMergedPc();
    }
    pcJournal?.sync();
  };

  const setActive = (value, options = {}) => {
    active = value === "repairs";
    if (!active || options?.skipSectionRefresh || document.hidden) return;
    if (view.mode === "archive") {
      if (!archiveLoading) void loadArchive();
    } else if (view.mode === "orders") {
      if (!openOrdersLoading) void loadOpenOrders();
    } else {
      void refresh({ background: true });
      if (isPcDenseMode() && !openOrdersLoading && !mergedOpenOrdersInFlight) {
        void loadOpenOrdersMergedPc();
      }
    }
  };

  const resume = () => {
    clearRefreshTimer();
    if (!document.hidden && view.mode === "active") void refresh({ background: true });
  };

  document.addEventListener("visibilitychange", resume);
  window.addEventListener("focus", resume);
  document.addEventListener("aggregator-auth-ready", (event) => {
    orderView.close();
    archiveDocDialog.close();
    archiveHistoryDialog.close();
    clearTimeout(archiveDebounce);
    archiveDebounce = null;
    archiveController?.abort();
    archiveController = null;
    archiveLoaded = false;
    archiveLoading = false;
    archiveItems = [];
    archiveHasMore = false;
    archiveTotalCount = null;
    lastArchiveQueryKey = null;
    clearTimeout(openOrdersDebounce);
    openOrdersDebounce = null;
    openOrdersController?.abort();
    openOrdersController = null;
    openOrdersLoaded = false;
    openOrdersLoading = false;
    openOrdersItems = [];
    openOrdersHasMore = false;
    openOrdersTotalCount = null;
    lastOpenOrdersQueryKey = null;
    liveGeneration += 1;
    liveController?.abort();
    if (liveRequest) void fetch(liveRequest, { method: "DELETE", keepalive: true }).catch(() => {});
    liveRequest = undefined;
    liveController = undefined;
    pendingLive = false;
    loading = false;
    loaded = false;
    setScope(view);
    view.failed = false; view.repairs = null; view.unverified.clear(); pendingStatusIds.clear(); view.rows.replaceChildren(); updateClientFilterCounts(); paintBusy(false);
    authReady = true;
    authUser = event.detail ?? null;
    view.canViewArchive = userAllowsArchive(authUser);
    syncCreate();
    syncArchiveAccess();
    pcJournal?.resetForAuth();
    if (view.mode !== "active") setRepairsMode("active");
    void refresh();
    if (isPcDenseMode()) void loadOpenOrdersMergedPc();
  });
  const toggleDateSort = () => {
    view.dateSort = view.dateSort === "desc" ? "asc" : "desc";
    syncDateSortUi();
    if (view.mode === "active" && view.repairs !== null && view.section.getAttribute("aria-busy") !== "true") {
      renderRows();
    }
  };
  view.dateSortButton?.addEventListener("click", toggleDateSort);
  view.pcDateSortButton?.addEventListener("click", toggleDateSort);
  view.mobileDateSortButton?.addEventListener("click", toggleDateSort);
  syncDateSortUi();

  // Desktop PC right-hand 1C filters (0 HTTP requests — 100% local in-memory filtering)
  const applyPcFiltersChange = () => {
    syncPcFilterUi();
    if (view.mode === "orders") renderOpenOrdersRows();
    else if (view.mode === "active" && view.repairs !== null && view.section.getAttribute("aria-busy") !== "true") renderRows();
  };

  view.pcFiltersToggle?.addEventListener("click", () => {
    pcFiltersOpen = !pcFiltersOpen;
    syncPcFilterUi();
  });
  view.pcFilterStatus?.addEventListener("change", () => {
    pcFilters.status = view.pcFilterStatus.value;
    applyPcFiltersChange();
  });
  view.pcFilterResponsible?.addEventListener("change", () => {
    pcFilters.responsible = view.pcFilterResponsible.value;
    applyPcFiltersChange();
  });
  view.pcFilterPayment?.addEventListener("change", () => {
    pcFilters.payment = view.pcFilterPayment.value;
    applyPcFiltersChange();
  });
  view.pcFilterReadiness?.addEventListener("change", () => {
    pcFilters.readiness = view.pcFilterReadiness.value;
    applyPcFiltersChange();
  });
  for (const chip of view.pcClientChips) {
    chip.addEventListener("click", () => {
      const target = chip.dataset.rpcClient;
      const topBtn = view.clientFilterButtons.find((b) => b.dataset.clientFilter === target);
      if (topBtn) topBtn.click();
    });
  }
  view.pcFiltersReset?.addEventListener("click", () => {
    pcFilters.status = "";
    pcFilters.responsible = "";
    pcFilters.payment = "";
    pcFilters.readiness = "";
    if (view.pcFilterStatus) view.pcFilterStatus.value = "";
    if (view.pcFilterResponsible) view.pcFilterResponsible.value = "";
    if (view.pcFilterPayment) view.pcFilterPayment.value = "";
    if (view.pcFilterReadiness) view.pcFilterReadiness.value = "";
    if (view.clientFilter !== "all") {
      view.clientFilterButtons.find((b) => b.dataset.clientFilter === "all")?.click();
    } else {
      applyPcFiltersChange();
    }
  });

  // React instantly when Desktop PC Workspace mode toggles on/off
  new MutationObserver(() => {
    if (isPcDenseMode() && view.mode === "orders") setRepairsMode("active");
    syncPcFilterUi();
    if (isPcDenseMode() && !openOrdersLoaded && !mergedOpenOrdersInFlight && authReady) {
      void loadOpenOrdersMergedPc();
    }
    if (view.mode === "active" && view.repairs !== null) renderRows();
    else if (view.mode === "orders" && openOrdersLoaded) renderOpenOrdersRows();
    else if (view.mode === "archive") pcJournal?.sync();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  syncPcFilterUi();
  syncArchiveAccess();
  pcJournal?.sync();

  for (const button of view.modeButtons) {
    button.addEventListener("click", () => setRepairsMode(button.dataset.repairsMode));
  }
  for (const button of view.archiveDocTypeButtons) {
    button.addEventListener("click", () => {
      const next = button.dataset.archiveDoctype;
      if (!next || next === archiveDocType) return;
      archiveDocType = next;
      for (const b of view.archiveDocTypeButtons) b.setAttribute("aria-pressed", String(b.dataset.archiveDoctype === next));
      if (view.mode === "archive") void loadArchive();
    });
  }
  for (const input of [view.archiveDateFrom, view.archiveDateTo]) {
    input?.addEventListener("change", () => {
      if (view.mode === "archive") void loadArchive();
    });
  }
  view.archiveDateReset?.addEventListener("click", () => {
    if (view.archiveDateFrom) view.archiveDateFrom.value = "";
    if (view.archiveDateTo) view.archiveDateTo.value = "";
    if (view.mode === "archive") void loadArchive();
  });
  view.archiveMoreButton?.addEventListener("click", () => {
    if (view.mode === "archive") {
      archiveAutoLoadPaused = false;
      void loadArchive({ append: true });
    }
  });
  view.archiveTableWrap?.addEventListener("scroll", () => {
    maybeAutoLoadArchive();
  }, { passive: true });
  if (typeof IntersectionObserver === "function" && view.archiveMoreWrap) {
    new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) maybeAutoLoadArchive();
    }, { rootMargin: "320px 0px" }).observe(view.archiveMoreWrap);
  }
  view.openOrdersMoreButton?.addEventListener("click", () => {
    if (view.mode === "orders") {
      openOrdersAutoLoadPaused = false;
      void loadOpenOrders({ append: true });
    }
  });
  view.openOrdersTableWrap?.addEventListener("scroll", () => {
    maybeAutoLoadOpenOrders();
  }, { passive: true });
  if (typeof IntersectionObserver === "function" && view.openOrdersMoreWrap) {
    new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) maybeAutoLoadOpenOrders();
    }, { rootMargin: "320px 0px" }).observe(view.openOrdersMoreWrap);
  }
  view.refreshButton.addEventListener("click", () => {
    if (view.mode === "archive") void loadArchive();
    else if (view.mode === "orders") void loadOpenOrders();
    else void refresh({ live: true });
  });
  for (const button of view.clientFilterButtons) {
    button.addEventListener("click", () => {
      const next = button.dataset.clientFilter;
      if (!repairClientFilters.includes(next) || next === view.clientFilter) return;
      view.clientFilter = next;
      try { localStorage.setItem(clientFilterStorageKey, next); } catch { /* Ignore storage restrictions. */ }
      syncClientFilterButtons();
      if (view.mode === "archive") {
        void loadArchive();
      } else if (view.mode === "orders") {
        void loadOpenOrders();
      } else if (view.repairs !== null && view.section.getAttribute("aria-busy") !== "true") {
        renderRows();
        if (!view.failed && view.feedback.dataset.tone === "error") { view.feedback.textContent = ""; delete view.feedback.dataset.tone; }
      }
    });
  }
  view.search.addEventListener("input", () => {
    if (view.mode === "archive") {
      clearTimeout(archiveDebounce);
      archiveController?.abort();
      archiveController = null;
      archiveLoading = false;
      showArchiveSearching();
      archiveDebounce = setTimeout(() => {
        archiveDebounce = null;
        void loadArchive();
      }, 250);
      return;
    }
    if (view.mode === "orders") {
      clearTimeout(openOrdersDebounce);
      openOrdersController?.abort();
      openOrdersController = null;
      openOrdersLoading = false;
      showOpenOrdersSearching();
      openOrdersDebounce = setTimeout(() => {
        openOrdersDebounce = null;
        void loadOpenOrders();
      }, 250);
      return;
    }
    if (view.repairs !== null && view.section.getAttribute("aria-busy") !== "true") {
      renderRows();
      if (!view.failed && view.feedback.dataset.tone === "error") { view.feedback.textContent = ""; delete view.feedback.dataset.tone; }
    }
  });
  view.search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      view.search.blur();
      if (view.mode === "archive") {
        clearTimeout(archiveDebounce);
        archiveDebounce = null;
        void loadArchive();
      } else if (view.mode === "orders") {
        clearTimeout(openOrdersDebounce);
        openOrdersDebounce = null;
        void loadOpenOrders();
      }
    }
  });

  const openRepairById = (documentId) => {
    setRepairsMode("active");
    const card = view.repairs?.find((item) => item.documentId === documentId);
    if (!card) return;
    const trigger = view.rows.querySelector(`tr[data-repair-document-id="${documentId}"] .repair-order-link`) ?? view.refreshButton;
    orderView.open(card, trigger);
  };

  const openArchiveById = (documentId, documentType = null) => {
    if (view.canViewArchive === false) return;
    setRepairsMode("archive");
    const item = archiveItems.find((entry) => entry.documentId === documentId) ?? null;
    if ((item?.documentType || documentType) === "workOrder") {
      orderView.openArchivedWorkOrder(item ?? { documentId, number: "", date: "", documentType: "workOrder" }, null);
      return;
    }
    openArchiveOrder(documentId, item, null);
  };

  window.__aggregatorRepairsBridge = {
    getSnapshot() {
      return {
        workOrders: Array.isArray(view.repairs) ? view.repairs : [],
        customerOrders: Array.isArray(openOrdersItems) ? openOrdersItems : [],
      };
    },
    openWorkOrder(card) {
      if (!card?.documentId) return;
      const existing = view.repairs?.find((item) => item.documentId === card.documentId) || card;
      orderView.open(existing, view.refreshButton);
    },
    openCustomerOrder(item) {
      if (!item?.documentId) return;
      const existing = openOrdersItems.find((entry) => entry.documentId === item.documentId) || item;
      orderView.openCustomerOrder(existing, view.refreshButton);
    },
    openArchiveOrder(item) {
      if (!item?.documentId) return;
      openArchiveOrder(item.documentId, item, null);
    },
  };

  return { setActive, start: resume, openRepairById, openArchiveById };
}
