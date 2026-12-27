import {
  downloadCertificateSheet,
  printCertificateSheet,
  renderCertificatePreview,
} from "./sales-certificates-print.js";

const moneyFormatter = new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const dateTimeFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatMoney(value) {
  return `${moneyFormatter.format(Number(value) || 0)} ₽`;
}

function formatCalendarDate(isoDate) {
  if (!isoDate) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}.${match[2]}.${match[1]}`;
}

function formatDateTime(iso) {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return dateTimeFormatter.format(parsed);
}

function addMonthsIso(months) {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function statusLabel(status) {
  if (status === "expired") return "Истёк срок";
  if (status === "depleted") return "Израсходован";
  return "Действует";
}

function docTypeLabel(type) {
  if (type === "workOrder") return "Заказ-наряд";
  if (type === "order") return "Заказ покупателя";
  return "Чек ККМ";
}

function operationLabel(op) {
  if (op === "ИзменениеСуммы") return "Изменение суммы";
  return op || "Операция";
}

function normalizeCodeKey(value) {
  return String(value ?? "").toUpperCase().replace(/[\s\-_/\\.]+/g, "");
}

function pluralOrders(count) {
  const n = Math.abs(Number(count) || 0) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return `${count} заказов`;
  if (n1 > 1 && n1 < 5) return `${count} заказа`;
  if (n1 === 1) return `${count} заказ`;
  return `${count} заказов`;
}

function computeSummary(items) {
  let activeCount = 0;
  let archiveCount = 0;
  let totalAvailable = 0;
  let totalSpent = 0;
  let totalCredited = 0;
  for (const item of items) {
    if (item.status === "active") {
      activeCount += 1;
      totalAvailable += item.availableAmount;
    } else {
      archiveCount += 1;
    }
    totalSpent += item.spentAmount;
    totalCredited += item.totalAmount;
  }
  return {
    totalCount: items.length,
    activeCount,
    archiveCount,
    totalAvailable: Math.round(totalAvailable * 100) / 100,
    totalSpent: Math.round(totalSpent * 100) / 100,
    totalCredited: Math.round(totalCredited * 100) / 100,
  };
}

export function bootstrapSales(section) {
  if (!section) {
    return { setActive() {} };
  }

  const menuButtons = [...section.querySelectorAll("[data-sales-section]")];
  const panels = [...section.querySelectorAll("[data-sales-panel]")];
  const createButton = section.querySelector("#sales-cert-create-btn");
  const refreshButton = section.querySelector("#sales-cert-refresh-btn");
  const filterButtons = [...section.querySelectorAll("[data-cert-filter]")];
  const searchInput = section.querySelector("#sales-cert-search");
  const searchClear = section.querySelector("#sales-cert-search-clear");
  const ledgerEl = section.querySelector("#sales-cert-ledger");
  const ledgerAvailableEl = section.querySelector("#sales-ledger-available");
  const ledgerSpentEl = section.querySelector("#sales-ledger-spent");
  const ledgerCreditedEl = section.querySelector("#sales-ledger-credited");
  const feedbackEl = section.querySelector("#sales-cert-feedback");
  const tableWrap = section.querySelector("#sales-cert-table-wrap");
  const tbody = section.querySelector("#sales-cert-rows");
  const emptyEl = section.querySelector("#sales-cert-empty");
  const emptyTitleEl = section.querySelector("#sales-cert-empty-title");
  const emptyTextEl = section.querySelector("#sales-cert-empty-text");
  const emptyActionBtn = section.querySelector("#sales-cert-empty-action");
  const sortButtons = [...section.querySelectorAll("[data-cert-sort]")];

  // Detail modal
  const detailDialog = section.querySelector("#sales-cert-detail-dialog");
  const detailClose = section.querySelector("#sales-cert-detail-close");
  const detailTitle = section.querySelector("#sales-cert-detail-title");
  const detailBody = section.querySelector("#sales-cert-detail-body");

  // Create / Edit modal
  const formDialog = section.querySelector("#sales-cert-form-dialog");
  const formEl = section.querySelector("#sales-cert-form");
  const formTitle = section.querySelector("#sales-cert-form-title");
  const formClose = section.querySelector("#sales-cert-form-close");
  const formCancel = section.querySelector("#sales-cert-form-cancel");
  const formSubmit = section.querySelector("#sales-cert-form-submit");
  const formFeedback = section.querySelector("#sales-cert-form-feedback");
  const codeInput = section.querySelector("#sales-cert-code");
  const genCodeBtn = section.querySelector("#sales-cert-gen-code");
  const amountInput = section.querySelector("#sales-cert-amount");
  const amountHint = section.querySelector("#sales-cert-amount-hint");
  const perpetualCheckbox = section.querySelector("#sales-cert-perpetual");
  const expiresGroup = section.querySelector("#sales-cert-expires-group");
  const expiresInput = section.querySelector("#sales-cert-expires");
  const durationChips = [...section.querySelectorAll("[data-cert-months]")];
  const contactNameInput = section.querySelector("#sales-cert-contact-name");
  const contactPhoneInput = section.querySelector("#sales-cert-contact-phone");
  const commentInput = section.querySelector("#sales-cert-comment");

  // Top-up modal
  const topUpDialog = section.querySelector("#sales-cert-topup-dialog");
  const topUpForm = section.querySelector("#sales-cert-topup-form");
  const topUpTitle = section.querySelector("#sales-cert-topup-title");
  const topUpClose = section.querySelector("#sales-cert-topup-close");
  const topUpCancel = section.querySelector("#sales-cert-topup-cancel");
  const topUpSubmit = section.querySelector("#sales-cert-topup-submit");
  const topUpFeedback = section.querySelector("#sales-cert-topup-feedback");
  const topUpAmountInput = section.querySelector("#sales-cert-topup-amount");
  const topUpCommentInput = section.querySelector("#sales-cert-topup-comment");
  const topUpPreviewEl = section.querySelector("#sales-cert-topup-preview");
  const topUpChips = [...section.querySelectorAll("[data-topup-add]")];

  // Delete confirm modal
  const deleteDialog = section.querySelector("#sales-cert-delete-dialog");
  const deleteClose = section.querySelector("#sales-cert-delete-close");
  const deleteCancel = section.querySelector("#sales-cert-delete-cancel");
  const deleteConfirm = section.querySelector("#sales-cert-delete-confirm");
  const deleteText = section.querySelector("#sales-cert-delete-text");
  const deleteFeedback = section.querySelector("#sales-cert-delete-feedback");

  // Print preview modal
  const printDialog = section.querySelector("#sales-cert-print-dialog");
  const printTitle = section.querySelector("#sales-cert-print-title");
  const printClose = section.querySelector("#sales-cert-print-close");
  const printCancel = section.querySelector("#sales-cert-print-cancel");
  const printDownloadBtn = section.querySelector("#sales-cert-print-download");
  const printRunBtn = section.querySelector("#sales-cert-print-run");
  const printPreview = section.querySelector("#sales-cert-print-preview");
  const printReminder = section.querySelector("#sales-cert-print-reminder");

  const state = {
    activeFunction: false,
    activeSubSection: "certificates",
    filter: "active",
    search: "",
    sortField: "createdAt",
    sortDirection: "desc",
    items: [],
    loaded: false,
    loading: false,
    abortController: null,
    detailAbort: null,
    detailTab: "usages",
    editingCert: null,
    topUpCert: null,
    deleteCert: null,
    printCert: null,
    refitPrintPreview: null,
    detailCertId: null,
  };

  function isAdminUser() {
    const user = window.aggregatorAuthState?.user;
    if (!user) return true;
    return Boolean(user.isAdmin);
  }

  function syncAdminVisibility() {
    const admin = isAdminUser();
    if (createButton) createButton.hidden = !admin;
    if (emptyActionBtn) emptyActionBtn.hidden = !admin;
  }

  function showFeedback(message, tone = "info") {
    if (!feedbackEl) return;
    if (!message) {
      feedbackEl.hidden = true;
      feedbackEl.textContent = "";
      return;
    }
    feedbackEl.dataset.tone = tone;
    feedbackEl.textContent = message;
    feedbackEl.hidden = false;
  }

  function updateFilterCounts() {
    const summary = computeSummary(state.items);
    for (const btn of filterButtons) {
      const key = btn.dataset.certFilter;
      btn.setAttribute("aria-pressed", String(key === state.filter));
      const countEl = btn.querySelector(".sales-segmented__count");
      if (countEl) {
        countEl.textContent = String(
          key === "active" ? summary.activeCount
            : key === "archive" ? summary.archiveCount
              : summary.totalCount,
        );
      }
    }
    if (ledgerEl) {
      ledgerEl.hidden = !state.loaded && state.items.length === 0;
      if (ledgerAvailableEl) ledgerAvailableEl.textContent = formatMoney(summary.totalAvailable);
      if (ledgerSpentEl) ledgerSpentEl.textContent = formatMoney(summary.totalSpent);
      if (ledgerCreditedEl) ledgerCreditedEl.textContent = formatMoney(summary.totalCredited);
    }
  }

  function getFilteredItems() {
    const query = state.search.trim().toLocaleLowerCase("ru-RU");
    const queryKey = normalizeCodeKey(state.search);
    const filtered = state.items.filter((item) => {
      if (state.filter === "active" && item.status !== "active") return false;
      if (state.filter === "archive" && item.status === "active") return false;
      if (query) {
        const matches = item.code.toLocaleLowerCase("ru-RU").includes(query)
          || (queryKey && normalizeCodeKey(item.code).includes(queryKey))
          || item.contactName.toLocaleLowerCase("ru-RU").includes(query)
          || item.contactPhone.toLocaleLowerCase("ru-RU").includes(query)
          || item.comment.toLocaleLowerCase("ru-RU").includes(query);
        if (!matches) return false;
      }
      return true;
    });

    const dir = state.sortDirection === "asc" ? 1 : -1;
    filtered.sort((a, b) => {
      if (state.sortField === "code") return a.code.localeCompare(b.code, "ru") * dir;
      if (state.sortField === "availableAmount") return (a.availableAmount - b.availableAmount) * dir;
      if (state.sortField === "totalAmount") return (a.totalAmount - b.totalAmount) * dir;
      if (state.sortField === "expiresAt") {
        const av = a.isPerpetual ? "9999-12-31" : (a.expiresAt ?? "");
        const bv = b.isPerpetual ? "9999-12-31" : (b.expiresAt ?? "");
        return av.localeCompare(bv) * dir;
      }
      return (a.createdAt || "").localeCompare(b.createdAt || "") * dir;
    });
    return filtered;
  }

  function createCopyIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("aria-hidden", "true");
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", "7");
    rect.setAttribute("y", "7");
    rect.setAttribute("width", "9");
    rect.setAttribute("height", "9");
    rect.setAttribute("rx", "1.8");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M4.5 13H4a1.5 1.5 0 0 1-1.5-1.5V4A1.5 1.5 0 0 1 4 2.5h7.5A1.5 1.5 0 0 1 13 4v.5");
    svg.append(rect, path);
    return svg;
  }

  function buildCodeChip(code) {
    const chip = document.createElement("span");
    chip.className = "sales-code-chip";
    const text = document.createElement("span");
    text.textContent = code;
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "sales-code-copy";
    copyBtn.title = "Скопировать код";
    copyBtn.setAttribute("aria-label", `Скопировать код ${code}`);
    copyBtn.append(createCopyIcon());
    copyBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(code).catch(() => {});
      }
      showFeedback(`Код ${code} скопирован.`, "success");
      window.setTimeout(() => {
        if (feedbackEl?.textContent === `Код ${code} скопирован.`) showFeedback("");
      }, 2200);
    });
    chip.append(text, copyBtn);
    return chip;
  }

  function renderTable() {
    syncAdminVisibility();
    updateFilterCounts();
    const rows = getFilteredItems();
    const admin = isAdminUser();

    if (searchClear) searchClear.hidden = !state.search;

    if (rows.length === 0) {
      if (tableWrap) tableWrap.hidden = true;
      if (emptyEl) {
        emptyEl.hidden = false;
        if (state.loading) {
          emptyTitleEl.textContent = "Загружаем сертификаты из 1С…";
          emptyTextEl.textContent = "Получаем актуальные балансы и статусы.";
          if (emptyActionBtn) emptyActionBtn.hidden = true;
        } else if (state.search.trim()) {
          emptyTitleEl.textContent = "По запросу ничего не найдено";
          emptyTextEl.textContent = "Попробуйте изменить код, имя или телефон либо переключите фильтр статуса.";
          if (emptyActionBtn) emptyActionBtn.hidden = true;
        } else if (state.filter === "archive") {
          emptyTitleEl.textContent = "Архив сертификатов пуст";
          emptyTextEl.textContent = "Здесь появятся сертификаты с истёкшим сроком или нулевым остатком.";
          if (emptyActionBtn) emptyActionBtn.hidden = true;
        } else {
          emptyTitleEl.textContent = "Действующих сертификатов пока нет";
          emptyTextEl.textContent = admin
            ? "Создайте первый подарочный сертификат — он сразу станет доступен в 1С, заказах и РМК."
            : "Когда администратор создаст сертификаты, они появятся здесь.";
          if (emptyActionBtn) emptyActionBtn.hidden = !admin;
        }
      }
      return;
    }

    if (emptyEl) emptyEl.hidden = true;
    if (tableWrap) tableWrap.hidden = false;

    const fragment = document.createDocumentFragment();
    for (const item of rows) {
      const tr = document.createElement("tr");
      tr.dataset.certId = item.id;

      // 1. Code + status
      const codeTd = document.createElement("td");
      const codeWrap = document.createElement("div");
      codeWrap.className = "sales-code-cell";
      codeWrap.append(buildCodeChip(item.code));
      const statusPill = document.createElement("span");
      statusPill.className = `sales-status-pill sales-status-pill--${item.status}`;
      statusPill.textContent = statusLabel(item.status);
      codeWrap.append(statusPill);
      codeTd.append(codeWrap);

      // 2. Balance gauge
      const balanceTd = document.createElement("td");
      balanceTd.className = "sales-balance-cell";
      const primary = document.createElement("div");
      primary.className = "sales-balance-primary";
      const freeEl = document.createElement("span");
      freeEl.className = `sales-balance-free${item.availableAmount <= 0 ? " sales-balance-free--zero" : ""}`;
      freeEl.textContent = formatMoney(item.availableAmount);
      const totalEl = document.createElement("span");
      totalEl.className = "sales-balance-total";
      totalEl.textContent = `из ${formatMoney(item.totalAmount)}`;
      primary.append(freeEl, totalEl);

      const bar = document.createElement("div");
      bar.className = "sales-balance-bar";
      const fill = document.createElement("div");
      fill.className = `sales-balance-bar__fill${item.status !== "active" ? ` sales-balance-bar__fill--${item.status}` : ""}`;
      const ratio = item.totalAmount > 0 ? Math.max(0, Math.min(100, (item.availableAmount / item.totalAmount) * 100)) : 0;
      fill.style.width = `${ratio.toFixed(1)}%`;
      bar.append(fill);

      const sub = document.createElement("div");
      sub.className = "sales-balance-sub";
      sub.textContent = item.usageCount > 0
        ? `Оплачено: ${formatMoney(item.spentAmount)} (${pluralOrders(item.usageCount)})`
        : "Ещё не использовался";

      balanceTd.append(primary, bar, sub);

      // 3. Validity
      const validityTd = document.createElement("td");
      const valLabel = document.createElement("span");
      valLabel.className = "sales-mobile-label";
      valLabel.textContent = "Срок:";
      const valText = document.createElement("span");
      valText.className = `sales-validity${item.status === "expired" ? " sales-validity--expired" : ""}`;
      valText.textContent = item.isPerpetual ? "Бессрочно" : `до ${formatCalendarDate(item.expiresAt)}`;
      validityTd.append(valLabel, valText);

      // 4. Contacts
      const contactTd = document.createElement("td");
      if (item.contactName || item.contactPhone) {
        if (item.contactName) {
          const nameEl = document.createElement("div");
          nameEl.className = "sales-contact-name";
          nameEl.textContent = item.contactName;
          contactTd.append(nameEl);
        }
        if (item.contactPhone) {
          const phoneEl = document.createElement("a");
          phoneEl.className = "sales-contact-phone";
          phoneEl.href = `tel:${item.contactPhone.replace(/[^\d+]/g, "")}`;
          phoneEl.textContent = item.contactPhone;
          phoneEl.addEventListener("click", (e) => e.stopPropagation());
          contactTd.append(phoneEl);
        }
      } else {
        const emptyContact = document.createElement("span");
        emptyContact.className = "sales-contact-empty";
        emptyContact.textContent = "Контакты не указаны";
        contactTd.append(emptyContact);
      }
      if (item.comment) {
        const commEl = document.createElement("div");
        commEl.className = "sales-comment-preview";
        commEl.title = item.comment;
        commEl.textContent = item.comment;
        contactTd.append(commEl);
      }

      // 5. Actions
      const actionsTd = document.createElement("td");
      const actionsWrap = document.createElement("div");
      actionsWrap.className = "sales-row-actions";

      if (admin) {
        const topUpBtn = document.createElement("button");
        topUpBtn.type = "button";
        topUpBtn.className = "sales-btn sales-btn--secondary sales-btn--sm";
        topUpBtn.textContent = "+ Пополнить";
        topUpBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          openTopUpDialog(item);
        });

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "sales-btn sales-btn--secondary sales-btn--sm";
        editBtn.textContent = "Изменить";
        editBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          openFormDialog(item);
        });

        actionsWrap.append(topUpBtn, editBtn);
      }

      const printBtn = document.createElement("button");
      printBtn.type = "button";
      printBtn.className = "sales-btn sales-btn--secondary sales-btn--sm";
      printBtn.textContent = "Печать";
      printBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openPrintDialog(item);
      });

      const statsBtn = document.createElement("button");
      statsBtn.type = "button";
      statsBtn.className = "sales-btn sales-btn--secondary sales-btn--sm";
      statsBtn.textContent = "Статистика";
      statsBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openDetailDialog(item);
      });
      actionsWrap.append(printBtn, statsBtn);
      actionsTd.append(actionsWrap);

      tr.append(codeTd, balanceTd, validityTd, contactTd, actionsTd);
      tr.addEventListener("click", () => openDetailDialog(item));
      fragment.append(tr);
    }

    tbody.replaceChildren(fragment);
  }

  async function loadCertificates(force = false) {
    if (state.loading && !force) return;
    if (state.abortController) state.abortController.abort();
    const controller = new AbortController();
    state.abortController = controller;
    state.loading = true;
    state.lastLoadedAt = Date.now();
    if (refreshButton) refreshButton.disabled = true;
    showFeedback("");
    if (!state.loaded) renderTable();

    try {
      const response = await fetch("/api/sales/certificates?status=all", {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось загрузить сертификаты из 1С.");
      }
      state.items = Array.isArray(payload.items) ? payload.items : [];
      state.loaded = true;
    } catch (error) {
      if (error?.name === "AbortError") return;
      showFeedback(error instanceof Error ? error.message : "Не удалось загрузить сертификаты.", "error");
    } finally {
      if (state.abortController === controller) {
        state.loading = false;
        state.abortController = null;
        if (refreshButton) refreshButton.disabled = false;
        renderTable();
      }
    }
  }

  function upsertCertificateInState(cert) {
    const idx = state.items.findIndex((entry) => entry.id === cert.id);
    if (idx >= 0) state.items[idx] = cert;
    else state.items.unshift(cert);
    state.loaded = true;
    renderTable();
  }

  function removeCertificateFromState(id) {
    state.items = state.items.filter((entry) => entry.id !== id);
    renderTable();
  }

  // --- Detail & Statistics Dialog ---
  async function openDetailDialog(item) {
    if (!detailDialog) return;
    state.detailCertId = item.id;
    state.detailTab = "usages";
    detailTitle.textContent = `Сертификат ${item.code}`;
    detailBody.replaceChildren();
    const loadingP = document.createElement("p");
    loadingP.className = "sales-feedback";
    loadingP.dataset.tone = "info";
    loadingP.textContent = "Загружаем статистику и историю оплат из 1С…";
    detailBody.append(loadingP);

    if (!detailDialog.open) detailDialog.showModal();

    if (state.detailAbort) state.detailAbort.abort();
    const controller = new AbortController();
    state.detailAbort = controller;

    try {
      const response = await fetch(`/api/sales/certificates/${encodeURIComponent(item.id)}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось загрузить статистику сертификата.");
      }
      if (state.detailCertId !== item.id) return;
      upsertCertificateInState(payload.certificate);
      renderDetailContent(payload.certificate, payload.usages, payload.balanceHistory);
    } catch (error) {
      if (error?.name === "AbortError") return;
      const errEl = document.createElement("p");
      errEl.className = "sales-feedback";
      errEl.dataset.tone = "error";
      errEl.textContent = error instanceof Error ? error.message : "Ошибка загрузки статистики.";
      detailBody.replaceChildren(errEl);
    } finally {
      if (state.detailAbort === controller) state.detailAbort = null;
    }
  }

  function buildUsageDetailFragment(usage) {
    const frag = document.createDocumentFragment();

    const head = document.createElement("div");
    head.className = "sales-usage-popover__head";
    head.textContent = `${docTypeLabel(usage.documentType)} № ${usage.documentNumber || "—"}`;
    frag.append(head);

    if (usage.documentDate) {
      const sub = document.createElement("div");
      sub.className = "sales-usage-popover__sub";
      sub.textContent = `Документ от ${formatDateTime(usage.documentDate)}`;
      frag.append(sub);
    }

    const amounts = document.createElement("div");
    amounts.className = "sales-usage-popover__amounts";

    const spentBox = document.createElement("div");
    const spentLbl = document.createElement("div");
    spentLbl.className = "sales-usage-popover__amt-label";
    spentLbl.textContent = "Списано";
    const spentVal = document.createElement("div");
    spentVal.className = "sales-usage-popover__amt-val sales-usage-popover__amt-val--neg";
    spentVal.textContent = `−${formatMoney(usage.certAmount)}`;
    spentBox.append(spentLbl, spentVal);

    const dueBox = document.createElement("div");
    const dueLbl = document.createElement("div");
    dueLbl.className = "sales-usage-popover__amt-label";
    dueLbl.textContent = "Осталось к оплате";
    const dueVal = document.createElement("div");
    dueVal.className = "sales-usage-popover__amt-val";
    dueVal.textContent = formatMoney(usage.documentTotal);
    dueBox.append(dueLbl, dueVal);

    amounts.append(spentBox, dueBox);
    frag.append(amounts);

    const dl = document.createElement("dl");
    dl.className = "sales-usage-popover__dl";
    const addField = (label, value) => {
      if (!value) return;
      const dt = document.createElement("dt");
      dt.textContent = `${label}:`;
      const dd = document.createElement("dd");
      dd.textContent = value;
      dl.append(dt, dd);
    };

    const seller = usage.actorName || usage.responsibleName;
    addField("Кто списал", seller);
    addField("Когда списано", formatDateTime(usage.usedAt || usage.documentDate));
    const vehicleText = usage.vehicle || usage.counterpartyName;
    addField("Машина / клиент", vehicleText);
    if (usage.clientName && usage.clientName !== vehicleText) {
      addField("Клиент", usage.clientName);
    }
    if (usage.clientPhone) {
      addField("Телефон", usage.clientPhone);
    }
    if (usage.responsibleName && usage.responsibleName !== seller) {
      addField("Ответственный", usage.responsibleName);
    }

    if (dl.childElementCount > 0) frag.append(dl);

    if (Array.isArray(usage.items) && usage.items.length > 0) {
      const itemsWrap = document.createElement("div");
      itemsWrap.className = "sales-usage-popover__items";
      const itemsHead = document.createElement("div");
      itemsHead.className = "sales-usage-popover__items-head";
      itemsHead.textContent = "Состав документа";
      const ul = document.createElement("ul");
      ul.className = "sales-usage-popover__items-list";
      for (const line of usage.items) {
        const li = document.createElement("li");
        if (line.kind === "product") {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "part-card-link sales-usage-popover__item-link";
          btn.textContent = line.name;
          btn.dataset.openNomenclaturePart = "";
          if (line.productId) btn.dataset.partProductId = line.productId;
          btn.dataset.partTitle = line.name;
          btn.title = "Открыть карточку товара в 1С";
          li.append(btn);
        } else {
          const span = document.createElement("span");
          span.textContent = line.name;
          li.append(span);
        }
        const meta = document.createElement("span");
        meta.className = "sales-usage-popover__item-meta";
        meta.textContent = `${line.quantity} × ${formatMoney(line.amount)}`;
        li.append(meta);
        ul.append(li);
      }
      itemsWrap.append(itemsHead, ul);
      frag.append(itemsWrap);
    }
    return frag;
  }

  function buildBalanceTimeline(cert, usages, history) {
    const raw = [
      ...history.map((entry, idx) => ({
        kind: "balance",
        sortKey: entry.date || "",
        orderBias: 0,
        idx,
        entry,
      })),
      ...usages.map((usage, idx) => ({
        kind: "usage",
        sortKey: usage.usedAt || usage.documentDate || "",
        orderBias: 1,
        idx,
        usage,
      })),
    ];

    raw.sort((a, b) => {
      const cmp = (a.sortKey || "").localeCompare(b.sortKey || "");
      if (cmp !== 0) return cmp;
      if (a.orderBias !== b.orderBias) return a.orderBias - b.orderBias;
      return a.idx - b.idx;
    });

    const totalCreditDelta = history.reduce((sum, e) => sum + Number(e.delta || 0), 0);
    let running = Math.max(0, Math.round((Number(cert.totalAmount || 0) - totalCreditDelta) * 100) / 100);

    const computed = raw.map((item) => {
      const before = running;
      if (item.kind === "balance") {
        running = Math.max(0, Math.round((running + Number(item.entry.delta || 0)) * 100) / 100);
        return { ...item, before, after: running };
      }
      running = Math.max(0, Math.round((running - Number(item.usage.certAmount || 0)) * 100) / 100);
      return { ...item, before, after: running };
    });

    return computed.reverse();
  }

  function renderDetailContent(cert, usages, history) {
    const admin = isAdminUser();
    detailTitle.textContent = `Сертификат ${cert.code}`;

    const pass = document.createElement("section");
    pass.className = "sales-pass";

    const top = document.createElement("div");
    top.className = "sales-pass__top";

    const left = document.createElement("div");
    left.className = "sales-code-cell";
    left.append(buildCodeChip(cert.code));
    const pill = document.createElement("span");
    pill.className = `sales-status-pill sales-status-pill--${cert.status}`;
    pill.textContent = statusLabel(cert.status);
    left.append(pill);

    const right = document.createElement("div");
    const balLabel = document.createElement("div");
    balLabel.className = "sales-pass__balance-label";
    balLabel.textContent = "Свободно на сертификате";
    const balVal = document.createElement("div");
    balVal.className = `sales-pass__balance-amount${cert.availableAmount <= 0 ? " sales-pass__balance-amount--zero" : ""}`;
    balVal.textContent = formatMoney(cert.availableAmount);
    right.append(balLabel, balVal);
    top.append(left, right);

    const bar = document.createElement("div");
    bar.className = "sales-balance-bar";
    const fill = document.createElement("div");
    fill.className = `sales-balance-bar__fill${cert.status !== "active" ? ` sales-balance-bar__fill--${cert.status}` : ""}`;
    const ratio = cert.totalAmount > 0 ? Math.max(0, Math.min(100, (cert.availableAmount / cert.totalAmount) * 100)) : 0;
    fill.style.width = `${ratio.toFixed(1)}%`;
    bar.append(fill);

    const meta = document.createElement("div");
    meta.className = "sales-pass__meta";
    const addMeta = (label, value) => {
      const span = document.createElement("span");
      span.textContent = `${label}: `;
      const strong = document.createElement("strong");
      strong.textContent = value;
      span.append(strong);
      meta.append(span);
    };
    addMeta("Номинал", formatMoney(cert.totalAmount));
    addMeta("Оплачено", formatMoney(cert.spentAmount));
    addMeta("Срок", cert.isPerpetual ? "Бессрочно" : `до ${formatCalendarDate(cert.expiresAt)}`);
    if (cert.contactName) addMeta("Контакт", cert.contactName);
    if (cert.contactPhone) addMeta("Телефон", cert.contactPhone);
    if (cert.comment) addMeta("Комментарий", cert.comment);

    pass.append(top, bar, meta);

    const actions = document.createElement("div");
    actions.className = "sales-pass__actions";

    const passPrintBtn = document.createElement("button");
    passPrintBtn.type = "button";
    passPrintBtn.className = "sales-btn sales-btn--secondary sales-btn--sm";
    passPrintBtn.textContent = "Бланк / Печать";
    passPrintBtn.addEventListener("click", () => {
      detailDialog.close();
      openPrintDialog(cert);
    });

    if (admin) {
      const topUpBtn = document.createElement("button");
      topUpBtn.type = "button";
      topUpBtn.className = "sales-btn sales-btn--primary sales-btn--sm";
      topUpBtn.textContent = "+ Пополнить баланс";
      topUpBtn.addEventListener("click", () => {
        detailDialog.close();
        openTopUpDialog(cert);
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "sales-btn sales-btn--secondary sales-btn--sm";
      editBtn.textContent = "Редактировать";
      editBtn.addEventListener("click", () => {
        detailDialog.close();
        openFormDialog(cert);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sales-btn sales-btn--danger sales-btn--sm";
      delBtn.textContent = "Удалить";
      delBtn.disabled = !cert.canDelete;
      if (!cert.canDelete) {
        delBtn.title = "Нельзя удалить сертификат с историей оплат. Чтобы закрыть его, измените срок или сумму.";
      }
      delBtn.addEventListener("click", () => {
        detailDialog.close();
        openDeleteDialog(cert);
      });

      actions.append(topUpBtn, editBtn, passPrintBtn, delBtn);
    } else {
      actions.append(passPrintBtn);
    }
    pass.append(actions);

    const timeline = buildBalanceTimeline(cert, usages, history);

    const historyHeader = document.createElement("div");
    historyHeader.className = "sales-history-header";
    const headerTitle = document.createElement("div");
    headerTitle.className = "sales-history-header__title";
    headerTitle.append(document.createTextNode("История баланса"));
    const headerCount = document.createElement("span");
    headerCount.className = "sales-history-header__count";
    headerCount.textContent = String(timeline.length);
    headerTitle.append(headerCount);
    historyHeader.append(headerTitle);
    if (usages.length > 0) {
      const hint = document.createElement("span");
      hint.className = "sales-history-header__hint";
      hint.textContent = "Наведите на списание для подробностей";
      historyHeader.append(hint);
    }

    const popover = document.createElement("div");
    popover.className = "sales-usage-popover";
    popover.id = "sales-cert-usage-popover";
    popover.setAttribute("role", "tooltip");
    popover.hidden = true;

    let activeRow = null;
    const hidePopover = () => {
      popover.hidden = true;
      if (activeRow) {
        activeRow.classList.remove("is-active");
        activeRow = null;
      }
    };

    const showPopoverForRow = (rowEl, usage) => {
      const dialogRect = detailDialog.getBoundingClientRect();
      const rowRect = rowEl.getBoundingClientRect();
      const popWidth = 316;
      const gap = 12;
      const fitsRight = dialogRect.right + gap + popWidth <= window.innerWidth - 12;
      const fitsLeft = dialogRect.left - gap - popWidth >= 12;
      if (!fitsRight && !fitsLeft) {
        hidePopover();
        return false;
      }

      popover.replaceChildren(buildUsageDetailFragment(usage));
      popover.hidden = false;

      const leftPos = fitsRight ? dialogRect.right + gap : dialogRect.left - gap - popWidth;
      const popHeight = popover.offsetHeight || 220;
      const topPos = Math.max(12, Math.min(rowRect.top, window.innerHeight - popHeight - 12));

      popover.style.left = `${Math.round(leftPos)}px`;
      popover.style.top = `${Math.round(topPos)}px`;

      if (activeRow && activeRow !== rowEl) activeRow.classList.remove("is-active");
      activeRow = rowEl;
      rowEl.classList.add("is-active");
      return true;
    };

    const historySection = document.createElement("section");
    historySection.append(historyHeader);

    if (timeline.length === 0) {
      const empty = document.createElement("p");
      empty.className = "sales-feedback";
      empty.dataset.tone = "info";
      empty.textContent = "История операций по сертификату пуста.";
      historySection.append(empty);
    } else {
      const list = document.createElement("div");
      list.className = "sales-history-list";

      for (const itemEntry of timeline) {
        const wrapper = document.createElement("div");
        const row = document.createElement("div");
        row.className = itemEntry.kind === "usage"
          ? "sales-history-row sales-history-row--usage"
          : "sales-history-row";

        const main = document.createElement("div");
        main.className = "sales-history-row__main";
        const title = document.createElement("div");
        title.className = "sales-history-row__title";
        const metaLine = document.createElement("div");
        metaLine.className = "sales-history-row__meta";

        const deltaBox = document.createElement("div");
        deltaBox.className = "sales-history-row__delta";
        const deltaVal = document.createElement("div");
        const afterEl = document.createElement("div");
        afterEl.className = "sales-history-row__after";

        if (itemEntry.kind === "usage") {
          const u = itemEntry.usage;
          row.tabIndex = 0;
          row.dataset.usageDoc = u.documentNumber || "";

          title.append(document.createTextNode("Списание"));
          const docPill = document.createElement("span");
          docPill.className = "sales-history-row__doc-pill";
          docPill.textContent = `${docTypeLabel(u.documentType)} № ${u.documentNumber || "—"}`;
          title.append(docPill);

          const parts = [formatDateTime(u.usedAt || u.documentDate)];
          const seller = u.actorName || u.responsibleName;
          if (seller) parts.push(`Списал: ${seller}`);
          metaLine.textContent = parts.join(" — ");

          deltaVal.className = "sales-history-row__delta-val sales-history-row__delta-val--neg";
          deltaVal.textContent = `−${formatMoney(u.certAmount)}`;
          afterEl.textContent = `Было ${formatMoney(itemEntry.before)} → ${formatMoney(itemEntry.after)}`;

          const inlineBox = document.createElement("div");
          inlineBox.className = "sales-usage-inline";
          inlineBox.hidden = true;
          inlineBox.append(buildUsageDetailFragment(u));

          row.addEventListener("mouseenter", () => showPopoverForRow(row, u));
          row.addEventListener("mouseleave", hidePopover);
          row.addEventListener("focus", () => showPopoverForRow(row, u));
          row.addEventListener("blur", hidePopover);
          row.addEventListener("click", () => {
            const showedFloat = showPopoverForRow(row, u);
            if (!showedFloat) {
              inlineBox.hidden = !inlineBox.hidden;
              row.classList.toggle("is-active", !inlineBox.hidden);
            }
          });

          main.append(title, metaLine);
          deltaBox.append(deltaVal, afterEl);
          row.append(main, deltaBox);
          wrapper.append(row, inlineBox);
        } else {
          const entry = itemEntry.entry;
          title.textContent = operationLabel(entry.operationType);
          const parts = [formatDateTime(entry.date)];
          if (entry.actor) parts.push(`Зачислил: ${entry.actor}`);
          if (entry.source) parts.push(entry.source);
          if (entry.comment) parts.push(entry.comment);
          metaLine.textContent = parts.join(" — ");

          deltaVal.className = `sales-history-row__delta-val${entry.delta < 0 ? " sales-history-row__delta-val--neg" : ""}`;
          deltaVal.textContent = `${entry.delta >= 0 ? "+" : ""}${formatMoney(entry.delta)}`;
          afterEl.textContent = `Было ${formatMoney(itemEntry.before)} → ${formatMoney(itemEntry.after)}`;

          main.append(title, metaLine);
          deltaBox.append(deltaVal, afterEl);
          row.append(main, deltaBox);
          wrapper.append(row);
        }

        list.append(wrapper);
      }

      historySection.append(list);
    }

    detailBody.onscroll = hidePopover;
    detailBody.replaceChildren(pass, historySection, popover);
  }

  // --- Create / Edit Dialog ---
  function syncPerpetualFields() {
    const isPerpetual = Boolean(perpetualCheckbox?.checked);
    if (expiresGroup) expiresGroup.hidden = isPerpetual;
    if (expiresInput) {
      expiresInput.required = !isPerpetual;
      if (!isPerpetual && !expiresInput.value) {
        expiresInput.value = addMonthsIso(6);
      }
    }
  }

  function openFormDialog(cert = null) {
    if (!formDialog || !isAdminUser()) return;
    state.editingCert = cert;
    formFeedback.hidden = true;
    formFeedback.textContent = "";

    if (cert) {
      formTitle.textContent = `Редактирование сертификата ${cert.code}`;
      formSubmit.textContent = "Сохранить изменения";
      codeInput.value = cert.code;
      amountInput.value = String(cert.totalAmount);
      amountInput.min = String(cert.spentAmount);
      amountHint.textContent = cert.spentAmount > 0
        ? `Уже оплачено: ${formatMoney(cert.spentAmount)}. Номинал не может быть меньше этой суммы.`
        : "Общая сумма сертификата. Чтобы прибавить сумму, можно также использовать «+ Пополнить».";
      perpetualCheckbox.checked = cert.isPerpetual;
      expiresInput.value = cert.expiresAt ?? "";
      contactNameInput.value = cert.contactName ?? "";
      contactPhoneInput.value = cert.contactPhone ?? "";
      commentInput.value = cert.comment ?? "";
    } else {
      formTitle.textContent = "Новый подарочный сертификат";
      formSubmit.textContent = "Создать сертификат";
      codeInput.value = "";
      amountInput.value = "";
      amountInput.min = "0.01";
      amountHint.textContent = "Оставьте код пустым или нажмите «Сгенерировать» для автоматического уникального кода.";
      perpetualCheckbox.checked = true;
      expiresInput.value = "";
      contactNameInput.value = "";
      contactPhoneInput.value = "";
      commentInput.value = "";
    }
    syncPerpetualFields();
    formDialog.showModal();
    if (!cert) codeInput.focus();
  }

  genCodeBtn?.addEventListener("click", async () => {
    genCodeBtn.disabled = true;
    formFeedback.hidden = true;
    try {
      const response = await fetch("/api/sales/certificates/generate-code", {
        method: "POST",
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось сгенерировать код.");
      }
      codeInput.value = payload.code;
    } catch (error) {
      formFeedback.dataset.tone = "error";
      formFeedback.textContent = error instanceof Error ? error.message : "Ошибка генерации кода.";
      formFeedback.hidden = false;
    } finally {
      genCodeBtn.disabled = false;
    }
  });

  perpetualCheckbox?.addEventListener("change", syncPerpetualFields);
  for (const chip of durationChips) {
    chip.addEventListener("click", () => {
      const months = Number(chip.dataset.certMonths) || 6;
      if (expiresInput) expiresInput.value = addMonthsIso(months);
    });
  }

  formEl?.addEventListener("submit", async (event) => {
    event.preventDefault();
    formFeedback.hidden = true;
    const amount = Number(String(amountInput.value).replace(",", "."));
    const isPerpetual = Boolean(perpetualCheckbox.checked);
    const expiresAt = isPerpetual ? null : (expiresInput.value || null);
    if (!Number.isFinite(amount) || (state.editingCert ? amount < 0 : amount <= 0)) {
      formFeedback.dataset.tone = "error";
      formFeedback.textContent = "Укажите корректную сумму сертификата.";
      formFeedback.hidden = false;
      return;
    }
    if (!isPerpetual && !expiresAt) {
      formFeedback.dataset.tone = "error";
      formFeedback.textContent = "Укажите дату окончания срока действия или включите «Бессрочный».";
      formFeedback.hidden = false;
      return;
    }

    formSubmit.disabled = true;
    try {
      const isEdit = Boolean(state.editingCert);
      const endpoint = isEdit
        ? `/api/sales/certificates/${encodeURIComponent(state.editingCert.id)}`
        : "/api/sales/certificates";
      const response = await fetch(endpoint, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: codeInput.value.trim(),
          amount,
          isPerpetual,
          expiresAt,
          contactName: contactNameInput.value.trim(),
          contactPhone: contactPhoneInput.value.trim(),
          comment: commentInput.value.trim(),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось сохранить сертификат.");
      }
      upsertCertificateInState(payload.certificate);
      formDialog.close();
      showFeedback(
        isEdit
          ? `Изменения сертификата ${payload.certificate.code} сохранены.`
          : `Создан сертификат ${payload.certificate.code} на ${formatMoney(payload.certificate.totalAmount)}.`,
        "success",
      );
    } catch (error) {
      formFeedback.dataset.tone = "error";
      formFeedback.textContent = error instanceof Error ? error.message : "Ошибка сохранения сертификата.";
      formFeedback.hidden = false;
    } finally {
      formSubmit.disabled = false;
    }
  });

  // --- Top-up Dialog ---
  function updateTopUpPreview() {
    if (!state.topUpCert || !topUpPreviewEl) return;
    const add = Number(String(topUpAmountInput.value).replace(",", "."));
    const delta = Number.isFinite(add) && add > 0 ? add : 0;
    const nextFree = Math.round((state.topUpCert.availableAmount + delta) * 100) / 100;
    topUpPreviewEl.textContent = `Свободный остаток: ${formatMoney(state.topUpCert.availableAmount)} → ${formatMoney(nextFree)}`;
  }

  function openTopUpDialog(cert) {
    if (!topUpDialog || !isAdminUser()) return;
    state.topUpCert = cert;
    topUpTitle.textContent = `Пополнение сертификата ${cert.code}`;
    topUpAmountInput.value = "";
    topUpCommentInput.value = "";
    topUpFeedback.hidden = true;
    topUpFeedback.textContent = "";
    updateTopUpPreview();
    topUpDialog.showModal();
    topUpAmountInput.focus();
  }

  topUpAmountInput?.addEventListener("input", updateTopUpPreview);
  for (const chip of topUpChips) {
    chip.addEventListener("click", () => {
      const val = Number(chip.dataset.topupAdd) || 0;
      const cur = Number(String(topUpAmountInput.value).replace(",", ".")) || 0;
      topUpAmountInput.value = String(cur + val);
      updateTopUpPreview();
    });
  }

  topUpForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!state.topUpCert) return;
    topUpFeedback.hidden = true;
    const amount = Number(String(topUpAmountInput.value).replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      topUpFeedback.dataset.tone = "error";
      topUpFeedback.textContent = "Укажите сумму пополнения больше нуля.";
      topUpFeedback.hidden = false;
      return;
    }
    topUpSubmit.disabled = true;
    try {
      const response = await fetch(`/api/sales/certificates/${encodeURIComponent(state.topUpCert.id)}/top-up`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount,
          comment: topUpCommentInput.value.trim(),
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось пополнить сертификат.");
      }
      upsertCertificateInState(payload.certificate);
      topUpDialog.close();
      showFeedback(
        `Баланс сертификата ${payload.certificate.code} пополнен на ${formatMoney(amount)}. Свободно: ${formatMoney(payload.certificate.availableAmount)}.`,
        "success",
      );
    } catch (error) {
      topUpFeedback.dataset.tone = "error";
      topUpFeedback.textContent = error instanceof Error ? error.message : "Ошибка пополнения сертификата.";
      topUpFeedback.hidden = false;
    } finally {
      topUpSubmit.disabled = false;
    }
  });

  // --- Delete Confirm Dialog ---
  function openDeleteDialog(cert) {
    if (!deleteDialog || !isAdminUser()) return;
    state.deleteCert = cert;
    deleteFeedback.hidden = true;
    deleteFeedback.textContent = "";
    deleteText.textContent = `Удалить подарочный сертификат ${cert.code} на сумму ${formatMoney(cert.totalAmount)}? Сертификат скроется из списков и перестанет действовать в 1С.`;
    deleteDialog.showModal();
  }

  deleteConfirm?.addEventListener("click", async () => {
    if (!state.deleteCert) return;
    deleteFeedback.hidden = true;
    deleteConfirm.disabled = true;
    try {
      const cert = state.deleteCert;
      const response = await fetch(`/api/sales/certificates/${encodeURIComponent(cert.id)}`, {
        method: "DELETE",
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.message || "Не удалось удалить сертификат.");
      }
      removeCertificateFromState(cert.id);
      deleteDialog.close();
      showFeedback(`Сертификат ${cert.code} удалён.`, "success");
    } catch (error) {
      deleteFeedback.dataset.tone = "error";
      deleteFeedback.textContent = error instanceof Error ? error.message : "Ошибка удаления сертификата.";
      deleteFeedback.hidden = false;
    } finally {
      deleteConfirm.disabled = false;
    }
  });

  // --- Event wiring ---
  for (const btn of menuButtons) {
    btn.addEventListener("click", () => {
      state.activeSubSection = btn.dataset.salesSection || "certificates";
      for (const item of menuButtons) {
        item.setAttribute("aria-selected", String(item.dataset.salesSection === state.activeSubSection));
      }
      for (const panel of panels) {
        panel.hidden = panel.dataset.salesPanel !== state.activeSubSection;
      }
    });
  }

  for (const btn of filterButtons) {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.certFilter || "active";
      renderTable();
    });
  }

  searchInput?.addEventListener("input", () => {
    state.search = searchInput.value;
    renderTable();
  });

  searchClear?.addEventListener("click", () => {
    state.search = "";
    if (searchInput) {
      searchInput.value = "";
      searchInput.focus();
    }
    renderTable();
  });

  for (const btn of sortButtons) {
    btn.addEventListener("click", () => {
      const field = btn.dataset.certSort;
      if (state.sortField === field) {
        state.sortDirection = state.sortDirection === "asc" ? "desc" : "asc";
      } else {
        state.sortField = field;
        state.sortDirection = field === "code" ? "asc" : "desc";
      }
      renderTable();
    });
  }

  createButton?.addEventListener("click", () => openFormDialog(null));
  emptyActionBtn?.addEventListener("click", () => openFormDialog(null));
  refreshButton?.addEventListener("click", () => loadCertificates(true));

  // --- Print Preview Modal ---
  function pulseStampReminder(messageText) {
    if (printReminder) {
      printReminder.classList.remove("is-pulsed");
      void printReminder.offsetWidth;
      printReminder.classList.add("is-pulsed");
    }
    if (messageText) {
      showFeedback(messageText, "info");
    }
  }

  function openPrintDialog(cert) {
    if (!printDialog || !printPreview) return;
    state.printCert = cert;
    if (printTitle) printTitle.textContent = `Бланк сертификата ${cert.code} (А4, ч/б)`;
    if (printReminder) printReminder.classList.remove("is-pulsed");
    if (!printDialog.open) printDialog.showModal();
    state.refitPrintPreview = renderCertificatePreview(printPreview, cert);
  }

  printRunBtn?.addEventListener("click", () => {
    if (!state.printCert) return;
    pulseStampReminder(`Поставить печать: не забудьте поставить оригинальную печать магазина на распечатанный сертификат ${state.printCert.code}!`);
    printCertificateSheet(state.printCert);
  });

  printDownloadBtn?.addEventListener("click", () => {
    if (!state.printCert) return;
    downloadCertificateSheet(state.printCert);
    pulseStampReminder(`Бланк сертификата ${state.printCert.code} сохранён. После печати обязательно поставьте оригинальную печать магазина!`);
  });

  window.addEventListener("resize", () => {
    if (printDialog?.open && typeof state.refitPrintPreview === "function") {
      state.refitPrintPreview();
    }
  });

  detailClose?.addEventListener("click", () => detailDialog.close());
  formClose?.addEventListener("click", () => formDialog.close());
  formCancel?.addEventListener("click", () => formDialog.close());
  topUpClose?.addEventListener("click", () => topUpDialog.close());
  topUpCancel?.addEventListener("click", () => topUpDialog.close());
  deleteClose?.addEventListener("click", () => deleteDialog.close());
  deleteCancel?.addEventListener("click", () => deleteDialog.close());
  printClose?.addEventListener("click", () => printDialog.close());
  printCancel?.addEventListener("click", () => printDialog.close());

  document.addEventListener("aggregator-auth-ready", () => {
    syncAdminVisibility();
    if (state.activeFunction) renderTable();
  });

  return {
    setActive(name, options = {}) {
      const isSales = name === "sales";
      state.activeFunction = isSales;
      if (isSales) {
        syncAdminVisibility();
        if (!options?.skipSectionRefresh && !state.loading && (!state.lastLoadedAt || Date.now() - state.lastLoadedAt >= 250)) {
          loadCertificates(false);
        } else {
          renderTable();
        }
      }
    },
  };
}
