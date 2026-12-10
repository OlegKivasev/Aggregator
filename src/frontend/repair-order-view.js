import { createIncomingPopover } from "./nomenclature-incoming-popover.js?v=split-stock-1";
import { stockColumnHeader, stockQuantity } from "./stock-details.js?v=split-stock-1";
import { productCardButton } from "./product-card.js?v=hid-scan-2";
import { productRowActions } from "./product-row-actions.js";
import { createRepairHistoryDialog } from "./customer-history-view.js?v=customers-1";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const tableMoney = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeZone: "UTC" });
const missing = "—";
const statusTargets = ["В работе", "Готов к проверке", "Готов к отправке"];
const urgentReturn = (row) => row.returnDays != null && row.returnDays <= 5;
const hasIncoming = (row) => row.original > 0 || row.replacement > 0;
const canViewIncoming = (row) => Boolean(row.productId) && hasIncoming(row);
const hasDiscount = (row) => row.discountPercent !== 0 || row.discountAmount !== 0;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function sumTotals(rows) {
  let minor = 0;
  for (const row of rows) minor += Math.round((row.total ?? 0) * 100);
  return minor / 100;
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
    fragment.append(element("span", " / ", "repair-order-added-sep"));
  }
  fragment.append(element("span", added, "repair-order-added-at"));
  return fragment;
}

function summarizePerformers(workRows) {
  const groups = new Map();
  for (const row of workRows) {
    const key = row.performer?.trim() || "";
    const entry = groups.get(key) ?? { key, label: key || "Не указан", count: 0, minor: 0 };
    entry.count += 1;
    entry.minor += Math.round((row.total ?? 0) * 100);
    groups.set(key, entry);
  }
  return [...groups.values()]
    .map((entry) => ({ ...entry, total: entry.minor / 100 }))
    .sort((a, b) => b.minor - a.minor || a.label.localeCompare(b.label, "ru-RU"));
}

function facts(container, entries) {
  container.replaceChildren(...entries.map(([label, value, className]) => {
    const item = element("div", undefined, className);
    const dd = element("dd");
    dd.append(value);
    item.append(element("dt", label), dd);
    return item;
  }));
}

function discount({ discountPercent, discountAmount }, formatter = money) {
  return [discountPercent && `${number.format(discountPercent)}%`, discountAmount && formatter.format(discountAmount)]
    .filter(Boolean).join(" / ");
}

function statusTone(text) {
  const normalized = (text || "").trim().toLocaleLowerCase("ru-RU");
  if (normalized === "готов к проверке") return "review";
  if (normalized === "готов к отправке") return "send";
  if (normalized === "обратить внимание") return "attention";
  return "default";
}

function paymentAmounts(card, data) {
  const selected = data.cashPayment ? "cash" : "card";
  const paid = data.paidAmount ?? (card.amountDue > 0 ? data.total - card.amountDue : undefined);
  // Older replies can only recover the card total when its remaining balance is known and positive.
  const oldCardDue = card.paymentOptions?.cardAmountDue;
  const oldCardTotal = paid !== undefined && oldCardDue > 0 ? paid + oldCardDue : null;
  const totals = { cash: data.cashTotal, card: data.cardTotal === undefined ? oldCardTotal : data.cardTotal, [selected]: data.total };
  const balance = (mode) => {
    if (mode === selected && card.amountDue !== undefined) return card.amountDue;
    if (paid !== undefined && totals[mode] != null) return Math.max(0, Math.round(totals[mode] * 100) - Math.round(paid * 100)) / 100;
    return card.paymentOptions?.[`${mode}AmountDue`];
  };
  return { selected, totals, paid, balance };
}

function lines(columns, rows, title) {
  const table = element("table", undefined, "repair-order-table");
  table.setAttribute("role", "table");
  table.setAttribute("aria-label", title);
  const header = table.createTHead().insertRow();
  header.setAttribute("role", "row");
  for (const [label, , className, , headerContent] of columns) {
    const heading = element("th", headerContent ? undefined : label, className);
    if (headerContent) heading.append(headerContent);
    heading.scope = "col";
    heading.setAttribute("role", "columnheader");
    header.append(heading);
  }
  const body = table.createTBody();
  body.setAttribute("role", "rowgroup");
  for (const row of rows) {
    const tr = body.insertRow();
    tr.setAttribute("role", "row");
    if (urgentReturn(row)) tr.classList.add("repair-order-return-urgent");
    if (row.awaitingDelivery === true) tr.classList.add("repair-order-awaiting-delivery");
    for (const [index, [label, value, className, showOnMobile]] of columns.entries()) {
      const cell = element(index ? "td" : "th", undefined, className);
      if (showOnMobile && !showOnMobile(row)) cell.classList.add("repair-order-desktop-only");
      cell.setAttribute("role", index ? "cell" : "rowheader");
      if (index) {
        const mobile = element("span", label, "repair-order-cell-label");
        mobile.setAttribute("aria-hidden", "true");
        cell.append(mobile);
      } else {
        cell.scope = "row";
        cell.setAttribute("aria-label", row.name);
        cell.classList.add("repair-order-line-name");
        if (row.awaitingDelivery === true) cell.title = "Ожидает поставки по заказ-наряду";
      }
      cell.append(value(row) || missing);
      tr.append(cell);
    }
  }
  return table;
}

export function createRepairOrderView(productPricing, { onStatusChange, onOpenCustomerHistory } = {}) {
  const dialog = element("dialog", undefined, "repair-order");
  dialog.setAttribute("aria-labelledby", "repair-order-title");
  dialog.innerHTML = `
    <header class="repair-order-heading">
      <div class="repair-order-heading-actions">
        <button type="button" class="repair-order-back"><span aria-hidden="true">←</span> К заказ-нарядам</button>
        <button type="button" class="repair-order-close" aria-label="Закрыть заказ-наряд">×</button>
      </div>
      <div class="repair-order-header-main">
        <div class="repair-order-identity">
          <div class="repair-order-title-row">
            <h2 id="repair-order-title" tabindex="-1" autofocus></h2>
            <span class="repair-order-status-bar__current" hidden></span>
          </div>
          <div class="repair-order-number"></div>
        </div>
        <div class="repair-order-status-bar" hidden>
          <div class="repair-order-status-bar__actions" role="group" aria-label="Изменить статус заказ-наряда"></div>
        </div>
      </div>
      <div class="repair-order-status-confirm" hidden>
        <span class="repair-order-status-confirm__text"></span>
        <div class="repair-order-status-confirm__buttons">
          <button type="button" class="repair-order-status-confirm__yes">Подтвердить</button>
          <button type="button" class="repair-order-status-confirm__no">Отмена</button>
        </div>
      </div>
      <p class="repair-order-status-feedback" role="status" aria-live="polite"></p>
    </header>
    <div class="repair-order-scroll">
      <p class="repair-order-status" role="status"></p>
      <button type="button" class="btn btn-light repair-order-retry" hidden>Повторить</button>
      <div class="repair-order-details" hidden>
        <dl class="repair-order-facts"></dl>
        <div class="repair-order-history-bar" hidden></div>
        <div class="repair-order-body">
          <div class="repair-order-tabs" role="tablist" aria-label="Позиции заказ-наряда">
            <button type="button" role="tab" id="repair-order-goods-tab" aria-controls="repair-order-goods"></button>
            <button type="button" role="tab" id="repair-order-work-tab" aria-controls="repair-order-work"></button>
          </div>
          <div id="repair-order-goods" role="tabpanel" aria-labelledby="repair-order-goods-tab"></div>
          <div id="repair-order-work" role="tabpanel" aria-labelledby="repair-order-work-tab" hidden></div>
          <p class="repair-order-empty" hidden>В заказ-наряде нет товаров и работ.</p>
        </div>
      </div>
    </div>
    <footer class="repair-order-footer" hidden>
      <div class="repair-order-payment" role="group" aria-label="Способ оплаты">
        <button type="button" data-payment="cash">Наличными</button>
        <button type="button" data-payment="card">Картой</button>
        <p class="repair-order-payment-note" hidden>1С не передала расчёт для второго способа.</p>
      </div>
      <dl aria-live="polite" aria-atomic="true"></dl>
    </footer>`;
  document.body.append(dialog);
  const popover = createIncomingPopover(dialog, "repair-order-incoming", productCardButton);
  const inlineHistoryDialog = createRepairHistoryDialog({ productPricing });
  const back = dialog.querySelector(".repair-order-back");
  const status = dialog.querySelector(".repair-order-status");
  const retry = dialog.querySelector(".repair-order-retry");
  const details = dialog.querySelector(".repair-order-details");
  const footer = dialog.querySelector(".repair-order-footer");
  const summary = dialog.querySelector(".repair-order-facts");
  const historyBar = dialog.querySelector(".repair-order-history-bar");
  const statusCurrent = dialog.querySelector(".repair-order-status-bar__current");
  const statusBar = dialog.querySelector(".repair-order-status-bar");
  const statusActions = statusBar.querySelector(".repair-order-status-bar__actions");
  const statusConfirm = dialog.querySelector(".repair-order-status-confirm");
  const statusConfirmText = statusConfirm.querySelector(".repair-order-status-confirm__text");
  const statusConfirmYes = statusConfirm.querySelector(".repair-order-status-confirm__yes");
  const statusConfirmNo = statusConfirm.querySelector(".repair-order-status-confirm__no");
  const statusFeedback = dialog.querySelector(".repair-order-status-feedback");
  const tabList = dialog.querySelector('[role="tablist"]');
  const tabs = [...dialog.querySelectorAll('[role="tab"]')];
  const panels = [...dialog.querySelectorAll('[role="tabpanel"]')];
  const empty = dialog.querySelector(".repair-order-empty");
  const paymentGroup = footer.querySelector(".repair-order-payment");
  const paymentButtons = [...paymentGroup.querySelectorAll("[data-payment]")];
  const paymentNote = paymentGroup.querySelector(".repair-order-payment-note");
  const totals = footer.querySelector("dl");
  let current;
  let previewPayment;

  const showTab = (active) => {
    popover.close();
    tabs.forEach((tab, index) => {
      tab.setAttribute("aria-selected", String(index === active));
      tab.tabIndex = index === active ? 0 : -1;
      panels[index].hidden = index !== active;
    });
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => showTab(index));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
      showTab(next);
      tabs[next].focus();
    });
  });

  const paintStatusBadge = (card) => {
    const text = (card.status || "").trim();
    statusCurrent.textContent = text;
    statusCurrent.hidden = !text;
    if (text) statusCurrent.dataset.tone = statusTone(text);
    else delete statusCurrent.dataset.tone;
  };

  const showHeading = (card) => {
    const { date: documentDate, number: fullNumber } = card;
    const shortNumber = fullNumber.match(/[\d\s]+$/)?.[0].replace(/\s/g, "").replace(/^0+(?=\d)/, "") || fullNumber;
    dialog.querySelector("h2").textContent = `Заказ-наряд ${shortNumber} от ${date.format(new Date(`${documentDate}Z`))}`;
    dialog.querySelector(".repair-order-number").textContent = `№ ${fullNumber}`;
    paintStatusBadge(card);
  };

  const incoming = (row, source, cardUrl) => {
    if (!canViewIncoming(row)) return missing;
    const group = element("span", undefined, "repair-order-incoming");
    for (const [side, count, letter, label] of [
      ["original", row.original, "О", "Поставки оригинала"], ["replacement", row.replacement, "З", "Поставки замен"],
    ]) {
      if (count <= 0) continue;
      const button = element("button", `${letter} ${number.format(count)}`, "nomenclature-incoming-button");
      button.type = "button";
      button.dataset.incomingSide = side;
      button.title = label;
      button.setAttribute("aria-label", `${label}, ${number.format(count)}`);
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-controls", "repair-order-incoming");
      button.addEventListener("click", (event) => popover.open(button, { id: row.productId, name: row.name }, event, source, cardUrl));
      group.append(button);
    }
    return group;
  };

  const renderPayment = (card, data, goodsTotal, workTotal) => {
    const isLegal = Boolean(card.counterpartyName);
    const amounts = paymentAmounts(card, data);
    const reduction = discount(data);
    paymentGroup.hidden = isLegal;
    footer.classList.toggle("repair-order-footer--single", isLegal);
    paymentNote.hidden = isLegal || (amounts.totals.cash != null && amounts.totals.card != null);
    previewPayment = (mode) => {
      if (!isLegal) {
        for (const button of paymentButtons) {
          button.disabled = amounts.totals[button.dataset.payment] == null;
          button.setAttribute("aria-pressed", String(button.dataset.payment === mode));
        }
      }
      const due = amounts.balance(mode);
      const showDue = due != null && (card.paymentStatus === "partially_paid" || amounts.paid > 0 && due > 0);
      const showBreakdown = isLegal || mode === amounts.selected;
      const breakdown = showBreakdown
        ? [
          ...(data.goods.length ? [["Товары", money.format(goodsTotal), "repair-order-subtotal-item"]] : []),
          ...(data.work.length ? [["Работы", money.format(workTotal), "repair-order-subtotal-item"]] : []),
        ]
        : [];
      const dueLabel = isLegal ? "Доплатить" : mode === "cash" ? "Доплатить наличными" : "Доплатить картой";
      facts(totals, [
        ...breakdown,
        ...(reduction ? [["Ручная скидка", reduction, "repair-order-meta-item"]] : []),
        ...(showDue ? [[dueLabel, money.format(due), "repair-order-due-item"]] : []),
        ["Всего", money.format(amounts.totals[mode]), "repair-order-total-item"],
      ]);
    };
    previewPayment(amounts.selected);
  };
  for (const button of paymentButtons) button.addEventListener("click", () => previewPayment?.(button.dataset.payment));

  const renderFacts = (card, data, requestId, canOpenCustomers) => {
    const customerLabel = data.customer || card.counterpartyName || card.vehicleName || missing;
    const customerId = data.customerId || card.counterpartyId || "";
    const contractId = data.contractId || (data.contract ? card.contractId || "" : "");
    const hasContract = Boolean(contractId && data.contract);

    const openHistory = (scope, trigger) => {
      if (!customerId) return;
      if (canOpenCustomers && typeof onOpenCustomerHistory === "function") {
        const target = {
          customerId,
          contractId: scope === "contract" && hasContract ? contractId : "",
          customerName: customerLabel,
          returnTo: { type: "activeRepair", documentId: card.documentId, number: card.number },
        };
        close();
        onOpenCustomerHistory(target);
        return;
      }
      inlineHistoryDialog.open({
        baseUrl: `/api/repairs/refresh/${requestId}/history`,
        scope: scope === "contract" && hasContract ? "contract" : "customer",
        customerName: customerLabel,
        contractName: data.contract || "",
        hasContract,
        trigger,
      });
    };

    let customerValue = customerLabel;
    if (customerId) {
      const btn = element("button", customerLabel, "repair-order-fact-link");
      btn.type = "button";
      btn.title = "Открыть товары и работы покупателя";
      btn.addEventListener("click", () => openHistory("customer", btn));
      customerValue = btn;
    }

    let contractValue = data.contract;
    if (hasContract) {
      const btn = element("button", data.contract, "repair-order-fact-link");
      btn.type = "button";
      btn.title = "Открыть товары и работы по договору";
      btn.addEventListener("click", () => openHistory("contract", btn));
      contractValue = btn;
    }

    facts(summary, [
      ["Покупатель", customerValue],
      ...(data.contract ? [["Договор", contractValue]] : []),
      ...(data.mileage ? [["Пробег", `${number.format(data.mileage)} км`]] : []),
      ...(data.vin ? [["VIN", data.vin]] : []),
      ...(card.contactPhone ? [["Телефон контрагента", card.contactPhone]] : []),
      ...(data.keySlot ? [["Ячейка для ключей", number.format(data.keySlot)]] : []),
      ["Ответственный", card.responsibleFio || missing],
    ]);

    historyBar.replaceChildren();
    if (customerId) {
      if (hasContract) {
        const contractBtn = element("button", "История по договору", "repair-order-history-btn repair-order-history-btn--primary");
        contractBtn.type = "button";
        contractBtn.dataset.repairHistoryScope = "contract";
        contractBtn.addEventListener("click", () => openHistory("contract", contractBtn));
        const customerBtn = element("button", "История покупателя", "repair-order-history-btn");
        customerBtn.type = "button";
        customerBtn.dataset.repairHistoryScope = "customer";
        customerBtn.addEventListener("click", () => openHistory("customer", customerBtn));
        historyBar.append(contractBtn, customerBtn);
      } else {
        const customerBtn = element("button", "Товары и работы покупателя", "repair-order-history-btn repair-order-history-btn--primary");
        customerBtn.type = "button";
        customerBtn.dataset.repairHistoryScope = "customer";
        customerBtn.addEventListener("click", () => openHistory("customer", customerBtn));
        historyBar.append(customerBtn);
      }
      historyBar.hidden = false;
    } else {
      historyBar.hidden = true;
    }
  };

  const renderStatusBar = (view, card, canChangeStatus) => {
    statusBar.hidden = !canChangeStatus || !card.counterpartyName || !onStatusChange;
    statusConfirm.hidden = true;
    statusFeedback.textContent = "";
    delete statusFeedback.dataset.tone;
    if (statusBar.hidden) {
      statusActions.replaceChildren();
      return;
    }
    let pendingTarget = null;
    let saving = false;
    const paint = (currentCard) => {
      paintStatusBadge(currentCard);
      const normalized = (currentCard.status || "").trim().toLocaleLowerCase("ru-RU");
      statusActions.replaceChildren(...statusTargets.map((target) => {
        const isCurrent = normalized === target.toLocaleLowerCase("ru-RU");
        const isPending = pendingTarget === target;
        const button = element("button", target, "repair-order-status-btn");
        button.type = "button";
        button.dataset.repairStatusTarget = target;
        button.setAttribute("aria-pressed", String(isCurrent));
        if (isPending) button.dataset.pending = "true";
        button.disabled = saving || isCurrent;
        button.addEventListener("click", () => {
          if (current !== view || saving) return;
          pendingTarget = isPending ? null : target;
          statusFeedback.textContent = "";
          delete statusFeedback.dataset.tone;
          paint(view.card);
          if (pendingTarget) statusConfirmYes.focus();
        });
        return button;
      }));
      statusConfirm.hidden = !pendingTarget;
      statusConfirmYes.disabled = saving;
      statusConfirmNo.disabled = saving;
      if (pendingTarget) {
        statusConfirmText.textContent = `Изменить статус заказа № ${currentCard.number} на «${pendingTarget}»?`;
      }
    };
    statusConfirmNo.onclick = () => {
      if (current !== view || saving) return;
      pendingTarget = null;
      paint(view.card);
    };
    statusConfirmYes.onclick = async () => {
      if (current !== view || saving || !pendingTarget) return;
      const target = pendingTarget;
      saving = true;
      paint(view.card);
      statusFeedback.textContent = "Сохраняем статус в 1С…";
      statusFeedback.dataset.tone = "loading";
      const outcome = await onStatusChange(view.card, target);
      if (current !== view) return;
      saving = false;
      if (!outcome?.ok) {
        paint(view.card);
        statusFeedback.textContent = outcome?.message || "Не удалось изменить статус заказ-наряда.";
        statusFeedback.dataset.tone = "error";
        return;
      }
      pendingTarget = null;
      const updatedCard = outcome.result?.repair ?? { ...view.card, status: outcome.result?.status ?? target };
      view.card = updatedCard;
      paint(updatedCard);
      statusFeedback.textContent = `Статус изменён: «${updatedCard.status}».`;
      statusFeedback.dataset.tone = "success";
    };
    paint(card);
  };

  const renderTabContent = (tab, label, count, amount) => {
    const title = element("span", `${label} (${count})`, "repair-order-tab-label");
    const sum = element("span", money.format(amount), "repair-order-tab-sum");
    tab.replaceChildren(title, sum);
  };

  const buildSectionHead = (label, count, amount) => {
    const head = element("div", undefined, "repair-order-section-head");
    head.append(
      element("span", `${label} (${count})`, "repair-order-section-head__title"),
      element("span", money.format(amount), "repair-order-section-head__sum"),
    );
    return head;
  };

  const renderWorkPanel = (panel, workRows, workTotal, useTabs) => {
    const hasAddedAt = workRows.some((row) => Boolean(row.addedAt));
    const hasHours = workRows.some((row) => row.hours !== 1);
    const hasMultiplier = workRows.some((row) => row.multiplier !== 1);
    const columns = [
      ["Наименование", (row) => row.name],
      ["Исполнитель", (row) => row.performer],
      ["Цена", (row) => tableMoney.format(row.price), "repair-order-numeric"],
      ...(hasHours ? [["Норма времени", (row) => number.format(row.hours), "repair-order-numeric"]] : []),
      ...(hasMultiplier ? [["Кратность", (row) => number.format(row.multiplier), "repair-order-numeric"]] : []),
      ["Сумма", (row) => tableMoney.format(row.total), "repair-order-line-total"],
      [hasAddedAt ? "Продавец / Добавлен" : "Продавец", sellerWithDate, "repair-order-desktop-only repair-order-seller"],
    ];

    const performers = summarizePerformers(workRows);
    let selectedPerformer = null;
    const tableHost = element("div", undefined, "repair-order-table-host");
    const performersBar = element("div", undefined, "repair-order-performers");

    const paintWorkTable = () => {
      const shown = selectedPerformer === null
        ? workRows
        : workRows.filter((row) => (row.performer?.trim() || "") === selectedPerformer);
      tableHost.replaceChildren(lines(columns, shown, "Работы"));
    };

    const paintPerformers = () => {
      performersBar.replaceChildren();
      if (!performers.length) {
        performersBar.hidden = true;
        return;
      }
      performersBar.hidden = false;
      performersBar.append(element("span", "По исполнителям", "repair-order-performers__label"));
      const chips = element("div", undefined, "repair-order-performers__chips");
      if (performers.length === 1) {
        const only = performers[0];
        const chip = element("span", undefined, "repair-order-performer-summary");
        chip.append(
          element("span", only.label, "repair-order-performer-chip__name"),
          element("span", money.format(only.total), "repair-order-performer-chip__sum"),
        );
        chips.append(chip);
      } else {
        chips.setAttribute("role", "group");
        chips.setAttribute("aria-label", "Фильтр работ по исполнителям");
        const allBtn = element("button", undefined, "repair-order-performer-chip");
        allBtn.type = "button";
        allBtn.dataset.performerFilter = "__all__";
        allBtn.setAttribute("aria-pressed", String(selectedPerformer === null));
        allBtn.append(
          element("span", `Все (${workRows.length})`, "repair-order-performer-chip__name"),
          element("span", money.format(workTotal), "repair-order-performer-chip__sum"),
        );
        allBtn.addEventListener("click", () => {
          if (selectedPerformer === null) return;
          selectedPerformer = null;
          paintPerformers();
          paintWorkTable();
        });
        chips.append(allBtn);

        for (const item of performers) {
          const active = selectedPerformer === item.key;
          const button = element("button", undefined, "repair-order-performer-chip");
          button.type = "button";
          button.dataset.performerFilter = item.label;
          button.setAttribute("aria-pressed", String(active));
          button.append(
            element("span", item.label, "repair-order-performer-chip__name"),
            element("span", money.format(item.total), "repair-order-performer-chip__sum"),
            element("span", `${item.count}`, "repair-order-performer-chip__count"),
          );
          button.addEventListener("click", () => {
            selectedPerformer = active ? null : item.key;
            paintPerformers();
            paintWorkTable();
          });
          chips.append(button);
        }
      }
      performersBar.append(chips);
    };

    paintPerformers();
    paintWorkTable();
    panel.replaceChildren(
      ...(useTabs ? [] : [buildSectionHead("Работы", workRows.length, workTotal)]),
      performersBar,
      tableHost,
    );
  };

  const render = (view, card, data, requestId, canOpenProductCards, canChangeStatus, canOpenCustomers) => {
    const source = `/api/repairs/refresh/${requestId}`;
    const supplySource = `${source}/incoming`;
    const cardUrl = canOpenProductCards
      ? (row) => row.id ? `${source}/products/${row.id}${row.cardProof ? "?grant=" + row.cardProof : ""}` : null
      : undefined;
    view.card = card;
    showHeading(card);
    renderFacts(card, data, requestId, canOpenCustomers);
    renderStatusBar(view, card, canChangeStatus);
    const goods = data.goods.length;
    const work = data.work.length;
    const goodsTotal = sumTotals(data.goods);
    const workTotal = sumTotals(data.work);
    renderTabContent(tabs[0], "Товары", goods, goodsTotal);
    renderTabContent(tabs[1], "Работы", work, workTotal);
    const useTabs = goods > 0 && work > 0;
    tabList.hidden = !useTabs;
    empty.hidden = goods > 0 || work > 0;
    for (const [index, panel] of panels.entries()) {
      panel.setAttribute("role", useTabs ? "tabpanel" : "region");
      if (useTabs) {
        panel.setAttribute("aria-labelledby", tabs[index].id);
        panel.removeAttribute("aria-label");
      } else {
        panel.removeAttribute("aria-labelledby");
        panel.setAttribute("aria-label", index === 0 ? "Товары" : "Работы");
      }
    }
    if (goods) {
      const hasAddedAt = data.goods.some((row) => Boolean(row.addedAt));
      const goodsTable = lines([
        ["Наименование", (row) => {
          const url = cardUrl?.({ id: row.productId });
          const name = url ? productCardButton(row, url) : row.name;
          if (data.hideArticles || !row.article) return name;
          const actions = productRowActions(row, productPricing?.available() ? (article) => {
            close();
            productPricing.open(article);
          } : undefined);
          const content = document.createDocumentFragment();
          content.append(name, actions);
          return content;
        }],
        ...(data.hideArticles ? [] : [["Артикул", (row) => row.article, "repair-order-article", (row) => Boolean(row.article)]]),
        ["Остаток", (row) => stockQuantity(row, row.stock, popover, cardUrl, { mobileTags: true }),
          "repair-order-numeric repair-order-stock", undefined, stockColumnHeader("Остаток")],
        ["Цена", (row) => tableMoney.format(row.price), "repair-order-numeric repair-order-price"],
        ["Кол-во", (row) => number.format(row.quantity), "repair-order-numeric repair-order-quantity"],
        ...(data.goods.some(hasIncoming) ? [["К поступлению", (row) => incoming(row, supplySource, cardUrl), "repair-order-supply", canViewIncoming]] : []),
        ...(data.goods.some((row) => row.returnDays !== null) ? [
          ["Возврат, дн.", (row) => {
            if (row.returnDays === null) return missing;
            const days = number.format(row.returnDays);
            return urgentReturn(row) ? element("span", days, "repair-order-return-days") : days;
          }, "repair-order-numeric repair-order-extra", (row) => row.returnDays !== null],
        ] : []),
        ...(data.goods.some(hasDiscount) ? [["Скидка", (row) => discount(row, tableMoney), "repair-order-numeric repair-order-extra", hasDiscount]] : []),
        ["Сумма", (row) => tableMoney.format(row.total), "repair-order-line-total"],
        [hasAddedAt ? "Продавец / Добавлен" : "Продавец", sellerWithDate, "repair-order-desktop-only repair-order-seller"],
      ], data.goods, "Товары");
      panels[0].replaceChildren(...(useTabs ? [] : [buildSectionHead("Товары", goods, goodsTotal)]), goodsTable);
    } else {
      panels[0].replaceChildren();
    }
    if (work) {
      renderWorkPanel(panels[1], data.work, workTotal, useTabs);
    } else {
      panels[1].replaceChildren();
    }
    showTab(goods ? 0 : work ? 1 : -1);
    renderPayment(card, data, goodsTotal, workTotal);
    details.hidden = footer.hidden = false;
    status.hidden = true;
  };

  const cancel = (route) => {
    if (route) void fetch(route, { method: "DELETE", keepalive: true }).catch(() => {});
  };
  const load = async (view) => {
    const signal = AbortSignal.any([view.controller.signal, AbortSignal.timeout(63_000)]);
    retry.hidden = true;
    status.hidden = false;
    status.textContent = "Загружается заказ-наряд из 1С…";
    dialog.setAttribute("aria-busy", "true");
    try {
      const response = await fetch("/api/repairs/refresh", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ documentIds: [view.card.documentId], includeDetails: true }),
      });
      if (response.status === 404) throw new Error("Заказ-наряд больше недоступен.");
      if (!response.ok) throw new Error((await response.json()).message);
      let { refresh } = await response.json();
      if (!/^[a-f0-9-]{36}$/i.test(refresh?.id ?? "")) throw new TypeError("Invalid refresh ID");
      const requestId = refresh.id;
      const route = `/api/repairs/refresh/${requestId}`;
      if (current !== view) { cancel(route); return; }
      view.route = route;
      while (refresh.status === "pending") {
        if (Date.now() >= Date.parse(refresh.expiresAt)) throw new Error("1С не ответила вовремя.");
        const response = await fetch(`${route}?waitSeconds=20`, { signal, cache: "no-store" });
        if (!response.ok) throw new TypeError("Invalid refresh reply");
        ({ refresh } = await response.json());
        if (refresh?.id !== requestId) throw new TypeError("Unrelated refresh reply");
      }
      if (current !== view) return;
      if (refresh.status !== "completed") throw new TypeError("Incomplete refresh");
      view.route = undefined;
      const card = refresh.repairs?.find((repair) => repair.documentId === view.card.documentId);
      if (!card) throw new Error("Заказ-наряд больше недоступен.");
      if (!refresh.details) throw new Error("Для открытия формы требуется обновить расширение 1С.");
      render(view, card, refresh.details, requestId, refresh.canOpenProductCards === true, refresh.canChangeStatus === true, refresh.canOpenCustomers === true);
    } catch (error) {
      if (current !== view) return;
      cancel(view.route);
      view.route = undefined;
      status.textContent = error.name === "TimeoutError" ? "1С не ответила вовремя." :
        error instanceof TypeError || error instanceof SyntaxError ? "Не удалось загрузить заказ-наряд." : error.message;
      retry.hidden = false;
    } finally {
      if (current === view) dialog.removeAttribute("aria-busy");
    }
  };

  const close = () => {
    if (!current) return;
    const view = current;
    current = undefined;
    previewPayment = undefined;
    view.controller.abort();
    cancel(view.route);
    popover.close();
    inlineHistoryDialog.close();
    dialog.close();
    panels.forEach((panel) => panel.replaceChildren());
    summary.replaceChildren();
    historyBar.replaceChildren();
    historyBar.hidden = true;
    statusCurrent.textContent = "";
    statusCurrent.hidden = true;
    statusBar.hidden = true;
    statusConfirm.hidden = true;
    statusConfirmYes.onclick = null;
    statusConfirmNo.onclick = null;
    statusActions.replaceChildren();
    statusFeedback.textContent = "";
    totals.replaceChildren();
    view.trigger.focus({ preventScroll: true });
  };
  back.addEventListener("click", close);
  dialog.querySelector(".repair-order-close").addEventListener("click", close);
  retry.addEventListener("click", () => { if (current) void load(current); });
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  const onBackdrop = (event) => {
    if (event.target !== dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom;
  };
  let backdropPress = false;
  dialog.addEventListener("pointerdown", (event) => { backdropPress = onBackdrop(event); });
  dialog.addEventListener("click", (event) => { if (backdropPress && onBackdrop(event)) close(); });
  return {
    open(card, trigger) {
      close();
      current = { card, trigger, controller: new AbortController() };
      showHeading(card);
      statusBar.hidden = true;
      statusConfirm.hidden = true;
      statusFeedback.textContent = "";
      details.hidden = footer.hidden = true;
      dialog.showModal();
      dialog.querySelector(".repair-order-scroll").scrollTop = 0;
      void load(current);
    },
    close,
  };
}
