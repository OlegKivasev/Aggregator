import {
  DEFAULT_PRICING_SETTINGS,
  PRICING_PRESETS,
  formatPricingBadge,
  formatPricingSummary,
  getPricingPresetId,
  normalizePricingSettings,
} from "./pricing-access.js";

const positionsUrl = "/api/users/positions";
const nameOrder = new Intl.Collator("ru-RU");
const defaultRepairStatusTargets = ["В работе", "Готов к проверке", "Готов к отправке"];

export function setupUserPositions(messageFor) {
  const dialog = document.querySelector("#user-positions-dialog");
  const open = document.querySelector("#user-positions-open");
  const close = dialog.querySelector("#user-positions-close");
  const heading = dialog.querySelector("#user-positions-title");
  const subtitle = dialog.querySelector("#user-positions-subtitle");
  const directory = dialog.querySelector("#user-positions-directory");
  const list = dialog.querySelector("#user-positions-list");
  const empty = dialog.querySelector("#user-positions-empty");
  const add = dialog.querySelector("#user-positions-add");
  const form = dialog.querySelector("#user-positions-form");
  const back = form.querySelector("#user-positions-back");
  const remove = form.querySelector("#user-positions-delete");
  const feedback = dialog.querySelector("#user-positions-feedback");

  const sectionTabs = [...form.querySelectorAll("[data-position-section]")];
  const sectionPanels = [...form.querySelectorAll("[data-position-panel]")];
  const sectionsNote = form.querySelector("#user-position-sections-note");
  const showAllSectionsBtn = form.querySelector("#user-position-show-all-sections");
  const noSectionsBox = form.querySelector("#user-position-no-sections");
  const noSectionsShowAllBtn = form.querySelector("#user-position-no-sections-show-all");
  const pricingBadge = form.querySelector("#user-position-badge-pricing");
  const repairsBadge = form.querySelector("#user-position-badge-repairs");
  const pricingCustomBadge = form.querySelector("#user-position-pricing-custom");
  const pricingPresetButtons = [...form.querySelectorAll("[data-pricing-preset]")];
  const orderRow = form.querySelector("#user-position-order-row");
  const orderHint = form.querySelector("#user-position-order-hint");

  const name = form.elements.namedItem("name");
  const pricingCanUseCart = form.elements.namedItem("pricingCanUseCart");
  const pricingCanOrder = form.elements.namedItem("pricingCanOrder");
  const pricingCanViewOrderHistory = form.elements.namedItem("pricingCanViewOrderHistory");
  const pricingCanViewOrderNotifications = form.elements.namedItem("pricingCanViewOrderNotifications");
  const pricingCanUseSearchHistory = form.elements.namedItem("pricingCanUseSearchHistory");
  const pricingCanUseGarage = form.elements.namedItem("pricingCanUseGarage");

  const hideArticle = form.elements.namedItem("hideArticle");
  const hideBrand = form.elements.namedItem("hideBrand");
  const showAllOpenRepairs = form.elements.namedItem("showAllOpenRepairs");
  const canViewArchive = form.elements.namedItem("canViewArchive");
  const canChangeRepairStatus = form.elements.namedItem("canChangeRepairStatus");
  const canAddOrderDrafts = form.elements.namedItem("canAddOrderDrafts");
  const draftFieldsBox = form.querySelector("#user-position-draft-fields-box");
  const draftFieldPrice = form.elements.namedItem("draftFieldPrice");
  const draftFieldQuantity = form.elements.namedItem("draftFieldQuantity");
  const draftFieldTotal = form.elements.namedItem("draftFieldTotal");
  const draftFieldNoWriteOff = form.elements.namedItem("draftFieldNoWriteOff");
  const draftFieldNoAccounting = form.elements.namedItem("draftFieldNoAccounting");
  const draftFieldPerformer = form.elements.namedItem("draftFieldPerformer");
  const goodsColumnDefs = [
    ["quantity", "goodsColQuantity", "Кол-во"],
    ["price", "goodsColPrice", "Цена"],
    ["stock", "goodsColStock", "Остаток"],
    ["incoming", "goodsColIncoming", "К поступлению"],
    ["returnDays", "goodsColReturnDays", "Возврат, дн."],
    ["discount", "goodsColDiscount", "Скидка"],
    ["noWriteOff", "goodsColNoWriteOff", "Не списывать"],
    ["noAccounting", "goodsColNoAccounting", "Не учитывать"],
    ["tax", "goodsColTax", "НДС"],
    ["total", "goodsColTotal", "Сумма"],
    ["performer", "goodsColPerformer", "Механик"],
    ["seller", "goodsColSeller", "Продавец"],
  ];
  const goodsColumnInputs = goodsColumnDefs.map(([key, inputName, label]) => ({
    key,
    label,
    input: form.elements.namedItem(inputName),
  }));
  const goodsColumnsNote = form.querySelector("#user-position-goods-columns-note");
  const goodsColumnsAll = form.querySelector("#user-position-goods-columns-all");
  const goodsColumnsNone = form.querySelector("#user-position-goods-columns-none");
  const showStatus = form.elements.namedItem("showStatus");
  const showAssignee = form.elements.namedItem("showAssignee");
  const statusChoices = form.querySelector("#user-position-statuses");
  const statusNote = form.querySelector("#user-position-status-note");
  const allowedStatusBox = form.querySelector("#user-position-allowed-statuses-box");
  const allowedStatusChoices = form.querySelector("#user-position-allowed-statuses");
  const allowedStatusNote = form.querySelector("#user-position-allowed-status-note");
  const allowedStatusAll = form.querySelector("#user-position-allowed-statuses-all");
  const allowedStatusNone = form.querySelector("#user-position-allowed-statuses-none");

  let positions = [];
  let users = [];
  let editing;
  let saving = false;
  let activeSection = "pricing";
  let showAllSections = false;
  let statuses = [];
  let selectedStatuses = new Set();
  let selectedAllowedStatusTargets = new Set();
  let statusMessage = "";
  let statusRequest;

  function fillSelect(select, selected = select.value) {
    select.replaceChildren(new Option("Без должности", ""), ...positions.map((item) => new Option(item.name, item.id)));
    select.value = positions.some((item) => item.id === selected) ? selected : "";
  }

  function updateSummary(summary, positionId) {
    const position = positions.find((item) => item.id === positionId);
    summary.dataset.userPositionSummary = positionId ?? "";
    summary.textContent = position?.name ?? "";
    summary.hidden = !position;
  }

  function setFeedback(message = "", success = false) {
    feedback.textContent = message;
    feedback.dataset.state = success ? "success" : "";
  }

  function readPricingForm() {
    const canUseCart = pricingCanUseCart.checked;
    return {
      canUseCart,
      canOrder: canUseCart && pricingCanOrder.checked,
      canViewOrderHistory: pricingCanViewOrderHistory.checked,
      canViewOrderNotifications: pricingCanViewOrderNotifications.checked,
      canUseSearchHistory: pricingCanUseSearchHistory.checked,
      canUseGarage: pricingCanUseGarage.checked,
    };
  }

  const defaultDraftFields = {
    price: true,
    quantity: true,
    total: false,
    noWriteOff: false,
    noAccounting: false,
    performer: true,
  };

  function normalizeDraftFields(raw) {
    return {
      price: raw?.price !== false,
      quantity: raw?.quantity !== false,
      total: raw?.total === true,
      noWriteOff: raw?.noWriteOff === true,
      noAccounting: raw?.noAccounting === true,
      performer: raw?.performer !== false,
    };
  }

  function applyDraftFieldsForm(raw) {
    const f = normalizeDraftFields(raw);
    if (draftFieldPrice) draftFieldPrice.checked = f.price;
    if (draftFieldQuantity) draftFieldQuantity.checked = f.quantity;
    if (draftFieldTotal) draftFieldTotal.checked = f.total;
    if (draftFieldNoWriteOff) draftFieldNoWriteOff.checked = f.noWriteOff;
    if (draftFieldNoAccounting) draftFieldNoAccounting.checked = f.noAccounting;
    if (draftFieldPerformer) draftFieldPerformer.checked = f.performer;
    syncDraftFieldControls();
  }

  function readDraftFieldsForm() {
    return {
      price: Boolean(draftFieldPrice?.checked),
      quantity: Boolean(draftFieldQuantity?.checked),
      total: Boolean(draftFieldTotal?.checked),
      noWriteOff: Boolean(draftFieldNoWriteOff?.checked),
      noAccounting: Boolean(draftFieldNoAccounting?.checked),
      performer: Boolean(draftFieldPerformer?.checked),
    };
  }

  function syncDraftFieldControls() {
    const enabled = Boolean(canAddOrderDrafts?.checked);
    draftFieldsBox?.classList.toggle("is-disabled", !enabled);
    for (const input of [draftFieldPrice, draftFieldQuantity, draftFieldTotal, draftFieldNoWriteOff, draftFieldNoAccounting, draftFieldPerformer]) {
      if (input) input.disabled = !enabled || saving;
    }
  }

  function formatDraftFieldsSummary(raw) {
    const f = normalizeDraftFields(raw);
    const extras = [
      f.total && "сумма",
      f.noWriteOff && "не спис.",
      f.noAccounting && "не учит.",
    ].filter(Boolean);
    const locked = [
      !f.price && "без цены",
      !f.quantity && "без кол-ва",
    ].filter(Boolean);
    const tags = [...extras, ...locked];
    return tags.length ? `Черновики (${tags.join(", ")})` : "Черновики в заказах";
  }

  function applyPricingForm(settings) {
    const normalized = normalizePricingSettings(settings);
    pricingCanUseCart.checked = normalized.canUseCart;
    pricingCanOrder.checked = normalized.canOrder;
    pricingCanViewOrderHistory.checked = normalized.canViewOrderHistory;
    pricingCanViewOrderNotifications.checked = normalized.canViewOrderNotifications;
    pricingCanUseSearchHistory.checked = normalized.canUseSearchHistory;
    pricingCanUseGarage.checked = normalized.canUseGarage;
    syncPricingControls();
  }

  function syncPricingControls() {
    const cartEnabled = pricingCanUseCart.checked;
    if (!cartEnabled) pricingCanOrder.checked = false;
    pricingCanOrder.disabled = !cartEnabled;
    orderRow?.classList.toggle("is-disabled", !cartEnabled);
    if (orderHint) {
      orderHint.textContent = cartEnabled
        ? "Отправка реальных заказов поставщикам из корзины и сверка спорных позиций."
        : "Сначала включите доступ к корзине.";
    }
    const current = readPricingForm();
    const presetId = getPricingPresetId(current);
    for (const button of pricingPresetButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.pricingPreset === presetId));
    }
    if (pricingCustomBadge) pricingCustomBadge.hidden = presetId !== "custom";
    if (pricingBadge) {
      pricingBadge.textContent = formatPricingBadge(current);
      pricingBadge.dataset.tone = current.canOrder ? "accent" : current.canUseCart ? "neutral" : "muted";
    }
  }

  function normalizeGoodsColumns(raw) {
    const result = {};
    for (const { key } of goodsColumnInputs) {
      result[key] = raw?.[key] !== false;
    }
    return result;
  }

  function applyGoodsColumnsForm(raw) {
    const normalized = normalizeGoodsColumns(raw);
    for (const { key, input } of goodsColumnInputs) {
      if (input) input.checked = normalized[key];
    }
    syncGoodsColumnsControls();
  }

  function readGoodsColumnsForm() {
    const result = {};
    for (const { key, input } of goodsColumnInputs) {
      result[key] = Boolean(input?.checked);
    }
    return result;
  }

  function syncGoodsColumnsControls() {
    if (goodsColumnsAll) goodsColumnsAll.disabled = saving;
    if (goodsColumnsNone) goodsColumnsNone.disabled = saving;
    for (const { input } of goodsColumnInputs) {
      if (input) input.disabled = saving;
    }
    if (!goodsColumnsNote) return;
    const hiddenLabels = goodsColumnInputs.filter(({ input }) => input && !input.checked).map(({ label }) => label);
    if (!hiddenLabels.length) {
      goodsColumnsNote.textContent = "Видны все столбцы. Наименование отображается всегда.";
    } else if (hiddenLabels.length <= 4) {
      goodsColumnsNote.textContent = `Скрыто: ${hiddenLabels.join(", ")}. Наименование отображается всегда; скрытие «Остатка» также скрывает его в поиске каталога.`;
    } else {
      goodsColumnsNote.textContent = `Скрыто столбцов: ${hiddenLabels.length} из ${goodsColumnInputs.length}. Наименование отображается всегда.`;
    }
  }

  function formatGoodsColumnsSummary(raw) {
    if (!raw || typeof raw !== "object") return "";
    const hiddenLabels = goodsColumnDefs
      .filter(([key]) => raw[key] === false)
      .map(([, , label]) => label);
    if (!hiddenLabels.length) return "";
    if (hiddenLabels.length <= 3) return `Скрыты столбцы: ${hiddenLabels.join(", ")}`;
    return `Скрыто столбцов: ${hiddenLabels.length}`;
  }

  function syncRepairsBadge() {
    if (!repairsBadge) return;
    const hiddenGoodsCols = goodsColumnInputs.some(({ input }) => input && !input.checked);
    const count = [
      showAllOpenRepairs.checked,
      Boolean(canViewArchive?.checked),
      canChangeRepairStatus.checked,
      canAddOrderDrafts.checked,
      showStatus.checked,
      showAssignee.checked,
      hideArticle.checked,
      hideBrand.checked,
      hiddenGoodsCols,
      selectedStatuses.size > 0,
    ].filter(Boolean).length;
    repairsBadge.textContent = count > 0 ? `${count} настр.` : "Базовые";
    repairsBadge.dataset.tone = count > 0 ? "neutral" : "muted";
  }

  function syncAllowedStatusControls() {
    const enabled = canChangeRepairStatus.checked;
    allowedStatusBox?.classList.toggle("is-disabled", !enabled);
    if (allowedStatusAll) allowedStatusAll.disabled = !enabled || saving;
    if (allowedStatusNone) allowedStatusNone.disabled = !enabled || saving;
    if (allowedStatusChoices) {
      for (const input of allowedStatusChoices.querySelectorAll("input[type=checkbox]")) {
        input.disabled = !enabled || saving;
      }
    }
    if (allowedStatusNote) {
      if (!enabled) {
        allowedStatusNote.textContent = "Включите «Менять статус заказ-наряда», чтобы выбрать доступные статусы из 1С.";
      } else if (statusMessage) {
        allowedStatusNote.textContent = statusMessage;
      } else if (selectedAllowedStatusTargets.size === 0) {
        allowedStatusNote.textContent = "Выберите хотя бы один статус из справочника 1С.";
      } else {
        allowedStatusNote.textContent = `Выбрано статусов для установки: ${selectedAllowedStatusTargets.size}.`;
      }
    }
  }

  function renderAllowedStatusTargets() {
    if (!allowedStatusChoices) return;
    const available = [...new Set([...statuses, ...selectedAllowedStatusTargets])].sort(nameOrder.compare);
    allowedStatusChoices.replaceChildren(...available.map((status) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.allowedStatusTarget = status;
      input.checked = selectedAllowedStatusTargets.has(status);
      input.disabled = !canChangeRepairStatus.checked || saving;
      input.addEventListener("change", () => {
        if (input.checked) selectedAllowedStatusTargets.add(status);
        else selectedAllowedStatusTargets.delete(status);
        syncAllowedStatusControls();
        syncRepairsBadge();
      });
      label.append(input, document.createTextNode(status));
      return label;
    }));
    syncAllowedStatusControls();
  }

  const defaultSectionsNote = "Права на открытие разделов выдаются в карточке пользователя. Настройки должности применяются к открытым ему разделам.";

  function getPositionSectionScope(positionId) {
    if (!positionId) {
      return { assignedCount: 0, restricted: false, visibleSections: new Set(["pricing", "repairs"]) };
    }
    const assigned = users.filter((u) => !u.isAdmin && u.positionId === positionId);
    if (!assigned.length) {
      return { assignedCount: 0, restricted: false, visibleSections: new Set(["pricing", "repairs"]) };
    }
    const visibleSections = new Set();
    if (assigned.some((u) => Array.isArray(u.permissions) && u.permissions.includes("markup"))) {
      visibleSections.add("pricing");
    }
    if (assigned.some((u) => Array.isArray(u.permissions) && u.permissions.includes("repairs"))) {
      visibleSections.add("repairs");
    }
    return { assignedCount: assigned.length, restricted: true, visibleSections };
  }

  function selectSection(sectionId, focusTab = false) {
    activeSection = sectionId;
    for (const tab of sectionTabs) {
      const selected = !tab.hidden && tab.dataset.positionSection === sectionId;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) tab.focus();
    }
    for (const panel of sectionPanels) {
      panel.hidden = !sectionId || panel.dataset.positionPanel !== sectionId;
    }
  }

  function syncVisibleSections() {
    const scope = getPositionSectionScope(editing?.id);
    const hasHiddenSections = scope.restricted && scope.visibleSections.size < sectionTabs.length;
    const shown = (showAllSections || !scope.restricted)
      ? new Set(sectionTabs.map((t) => t.dataset.positionSection))
      : scope.visibleSections;

    for (const tab of sectionTabs) {
      tab.hidden = !shown.has(tab.dataset.positionSection);
    }

    if (showAllSectionsBtn) {
      showAllSectionsBtn.hidden = !hasHiddenSections;
      showAllSectionsBtn.textContent = showAllSections ? "Только вкладки сотрудников" : "Показать все разделы";
    }
    if (sectionsNote) {
      if (!hasHiddenSections) {
        sectionsNote.textContent = defaultSectionsNote;
      } else if (!showAllSections && shown.size === 0) {
        sectionsNote.textContent = `У сотрудников с этой должностью (${scope.assignedCount} чел.) не включены «Проценка» и «Заказ-наряды».`;
      } else if (!showAllSections) {
        sectionsNote.textContent = `Показаны разделы, включённые у сотрудников с этой должностью (${scope.assignedCount} чел.).`;
      } else {
        sectionsNote.textContent = `Показаны все разделы. У сотрудников этой должности (${scope.assignedCount} чел.) часть вкладок отключена.`;
      }
    }

    if (shown.size === 0) {
      if (noSectionsBox) noSectionsBox.hidden = false;
      selectSection("");
    } else {
      if (noSectionsBox) noSectionsBox.hidden = true;
      const target = shown.has(activeSection) ? activeSection : [...shown][0];
      selectSection(target);
    }
  }

  function showDirectory(focusId) {
    editing = undefined;
    heading.textContent = "Должности";
    if (subtitle) subtitle.textContent = "Функционал и ограничения сотрудников по каждому разделу";
    directory.hidden = false;
    form.hidden = true;
    const previous = [...list.querySelectorAll("button")].find((button) => button.dataset.positionId === focusId);
    (previous ?? add).focus();
  }

  function showEditor(item) {
    editing = item;
    setFeedback();
    heading.textContent = item ? "Настройки должности" : "Новая должность";
    if (subtitle) {
      subtitle.textContent = item
        ? `Настройте доступный функционал по разделам для должности «${item.name}»`
        : "Выберите возможности должности в каждом разделе";
    }
    directory.hidden = true;
    form.hidden = false;
    name.value = item?.name ?? "";
    applyPricingForm(item?.pricingSettings ?? DEFAULT_PRICING_SETTINGS);
    hideArticle.checked = item?.hideArticle ?? false;
    hideBrand.checked = item?.hideBrand ?? false;
    showAllOpenRepairs.checked = item?.showAllOpenRepairs ?? false;
    if (canViewArchive) {
      canViewArchive.checked = item ? item.repairSettings?.canViewArchive !== false : false;
    }
    canChangeRepairStatus.checked = item?.canChangeRepairStatus ?? false;
    canAddOrderDrafts.checked = item?.canAddOrderDrafts ?? false;
    applyDraftFieldsForm(item?.repairSettings?.draftFields ?? defaultDraftFields);
    applyGoodsColumnsForm(item?.repairSettings?.goodsColumns);
    showStatus.checked = item?.repairSettings?.showStatus ?? showAllOpenRepairs.checked;
    showAssignee.checked = item?.repairSettings?.showAssignee ?? showAllOpenRepairs.checked;
    selectedStatuses = new Set(item?.repairSettings?.statuses);
    selectedAllowedStatusTargets = Array.isArray(item?.repairSettings?.allowedStatusTargets)
      ? new Set(item.repairSettings.allowedStatusTargets)
      : item?.canChangeRepairStatus
        ? new Set(defaultRepairStatusTargets)
        : new Set();
    renderStatuses();
    renderAllowedStatusTargets();
    syncRepairsBadge();
    showAllSections = false;
    activeSection = "pricing";
    syncVisibleSections();
    remove.hidden = !item;
    name.focus();
  }

  function renderStatuses() {
    statusNote.textContent = statusMessage || "Снимите все отметки, чтобы показать все незавершённые наряды.";
    statusChoices.replaceChildren(...[...new Set([...statuses, ...selectedStatuses])].sort(nameOrder.compare).map((status) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = selectedStatuses.has(status);
      input.addEventListener("change", () => {
        if (input.checked) selectedStatuses.add(status);
        else selectedStatuses.delete(status);
        syncRepairsBadge();
      });
      label.append(input, document.createTextNode(status));
      return label;
    }));
  }

  async function loadStatuses() {
    statusRequest?.abort();
    const request = new AbortController();
    statusRequest = request;
    statusMessage = "Загружаем статусы из 1С…";
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
      const response = await fetch("/api/repairs/statuses", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Status directory unavailable");
      const payload = await response.json();
      if (!Array.isArray(payload.statuses) || payload.statuses.some((status) => typeof status !== "string")) throw new Error("Invalid directory");
      if (statusRequest !== request) return;
      statuses = payload.statuses;
      statusMessage = statuses.length ? "" : "1С ещё не передала список статусов.";
    } catch {
      if (statusRequest !== request || request.signal.aborted) return;
      statusMessage = "Не удалось загрузить статусы. Откройте «Должности» повторно.";
    }
    if (!form.hidden) {
      renderStatuses();
      renderAllowedStatusTargets();
    }
  }

  function renderPositionsList() {
    empty.hidden = positions.length > 0;
    list.replaceChildren(...positions.map((item) => {
      const row = document.createElement("li");
      row.className = "user-positions-list__item";
      const info = document.createElement("div");
      info.className = "user-positions-list__info";
      const title = document.createElement("strong");
      title.className = "user-positions-list__name";
      title.textContent = item.name;

      const sections = document.createElement("div");
      sections.className = "user-positions-list__sections";
      const scope = getPositionSectionScope(item.id);
      const showPricingChip = !scope.restricted || scope.visibleSections.has("pricing");
      const showRepairsChip = !scope.restricted || scope.visibleSections.has("repairs");

      if (showPricingChip) {
        const pricingNormalized = normalizePricingSettings(item.pricingSettings);
        const pricingLine = document.createElement("span");
        pricingLine.className = `user-positions-chip user-positions-chip--pricing${pricingNormalized.canOrder ? " is-can-order" : !pricingNormalized.canUseCart ? " is-search-only" : ""}`;
        pricingLine.textContent = `Проценка: ${formatPricingSummary(pricingNormalized)}`;
        sections.append(pricingLine);
      }

      if (showRepairsChip) {
        const allowedStatusCount = Array.isArray(item.repairSettings?.allowedStatusTargets)
          ? item.repairSettings.allowedStatusTargets.length
          : null;
        const hiddenColsSummary = formatGoodsColumnsSummary(item.repairSettings?.goodsColumns);
        const repairsText = [
          item.showAllOpenRepairs && "Все ответственные",
          item.canChangeRepairStatus && (allowedStatusCount !== null ? `Смена статуса (${allowedStatusCount})` : "Смена статуса"),
          item.canAddOrderDrafts && formatDraftFieldsSummary(item.repairSettings?.draftFields),
          item.repairSettings?.statuses.length && item.repairSettings.statuses.join(", "),
          item.hideArticle && "Артикул скрыт",
          item.hideBrand && "Бренд скрыт",
          item.repairSettings?.canViewArchive === true && "Архив",
          item.repairSettings?.canViewArchive === false && "Архив скрыт",
          hiddenColsSummary,
        ].filter(Boolean).join(" · ") || "Все поля видны";
        const repairsLine = document.createElement("span");
        repairsLine.className = "user-positions-chip user-positions-chip--repairs panel__meta";
        repairsLine.textContent = `Заказ-наряды: ${repairsText}`;
        sections.append(repairsLine);
      }

      if (!showPricingChip && !showRepairsChip) {
        const noneLine = document.createElement("span");
        noneLine.className = "user-positions-chip user-positions-chip--repairs panel__meta";
        noneLine.textContent = "У сотрудников не включены «Проценка» и «Заказ-наряды»";
        sections.append(noneLine);
      }

      info.append(title, sections);

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "btn btn-light";
      edit.textContent = "Изменить";
      edit.dataset.positionId = item.id;
      edit.setAttribute("aria-label", `Изменить должность ${item.name}`);
      edit.addEventListener("click", () => showEditor(item));
      row.append(info, edit);
      return row;
    }));
  }

  function setPositions(items) {
    positions = [...items].sort((a, b) => nameOrder.compare(a.name, b.name));
    for (const select of document.querySelectorAll("[data-user-position]")) fillSelect(select);
    for (const summary of document.querySelectorAll("[data-user-position-summary]")) {
      updateSummary(summary, summary.dataset.userPositionSummary);
    }
    renderPositionsList();
  }

  function setUsers(items) {
    users = Array.isArray(items) ? items : [];
    renderPositionsList();
    if (!form.hidden && editing) {
      syncVisibleSections();
    }
  }

  async function savePosition(method, payload) {
    if (saving) return;
    saving = true;
    const buttons = [close, ...form.querySelectorAll("button")];
    buttons.forEach((button) => { button.disabled = true; });
    setFeedback();
    try {
      const response = await fetch(positionsUrl, {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(await messageFor(response, "Не удалось сохранить должность."));
      if (method === "DELETE") {
        setPositions(positions.filter((item) => item.id !== payload.id));
        showDirectory();
        setFeedback("Должность удалена.", true);
      } else {
        const { position } = await response.json();
        if (typeof position?.id !== "string") throw new Error("Сервер не подтвердил сохранение должности.");
        setPositions([...positions.filter((item) => item.id !== position.id), position]);
        showDirectory(position.id);
        setFeedback("Должность сохранена.", true);
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Не удалось сохранить должность.");
    } finally {
      saving = false;
      buttons.forEach((button) => { button.disabled = false; });
      if (!form.hidden) {
        syncPricingControls();
        syncAllowedStatusControls();
        syncDraftFieldControls();
        syncGoodsColumnsControls();
      }
    }
  }

  for (const tab of sectionTabs) {
    tab.addEventListener("click", () => selectSection(tab.dataset.positionSection));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const visibleTabs = sectionTabs.filter((t) => !t.hidden);
      if (visibleTabs.length < 2) return;
      event.preventDefault();
      const current = visibleTabs.indexOf(tab);
      const next = event.key === "Home"
        ? 0
        : event.key === "End"
          ? visibleTabs.length - 1
          : (current + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1) + visibleTabs.length) % visibleTabs.length;
      selectSection(visibleTabs[next].dataset.positionSection, true);
    });
  }

  showAllSectionsBtn?.addEventListener("click", () => {
    showAllSections = !showAllSections;
    syncVisibleSections();
  });

  noSectionsShowAllBtn?.addEventListener("click", () => {
    showAllSections = true;
    syncVisibleSections();
  });

  for (const button of pricingPresetButtons) {
    button.addEventListener("click", () => {
      const preset = PRICING_PRESETS[button.dataset.pricingPreset];
      if (preset) applyPricingForm(preset);
    });
  }

  for (const input of [
    pricingCanUseCart,
    pricingCanOrder,
    pricingCanViewOrderHistory,
    pricingCanViewOrderNotifications,
    pricingCanUseSearchHistory,
    pricingCanUseGarage,
  ]) {
    input?.addEventListener("change", syncPricingControls);
  }

  canChangeRepairStatus?.addEventListener("change", () => {
    if (canChangeRepairStatus.checked && selectedAllowedStatusTargets.size === 0) {
      const defaultsPresent = defaultRepairStatusTargets.filter((status) => !statuses.length || statuses.includes(status));
      for (const status of defaultsPresent.length ? defaultsPresent : statuses) {
        selectedAllowedStatusTargets.add(status);
      }
      renderAllowedStatusTargets();
    } else {
      syncAllowedStatusControls();
    }
    syncRepairsBadge();
  });

  allowedStatusAll?.addEventListener("click", () => {
    if (!canChangeRepairStatus.checked || saving) return;
    for (const status of [...statuses, ...selectedAllowedStatusTargets]) selectedAllowedStatusTargets.add(status);
    renderAllowedStatusTargets();
    syncRepairsBadge();
  });

  allowedStatusNone?.addEventListener("click", () => {
    if (!canChangeRepairStatus.checked || saving) return;
    selectedAllowedStatusTargets.clear();
    renderAllowedStatusTargets();
    syncRepairsBadge();
  });

  canAddOrderDrafts?.addEventListener("change", () => {
    syncDraftFieldControls();
    syncRepairsBadge();
  });

  for (const input of [showAllOpenRepairs, canViewArchive, showStatus, showAssignee, hideArticle, hideBrand]) {
    input?.addEventListener("change", syncRepairsBadge);
  }

  for (const { input } of goodsColumnInputs) {
    input?.addEventListener("change", () => {
      syncGoodsColumnsControls();
      syncRepairsBadge();
    });
  }

  goodsColumnsAll?.addEventListener("click", () => {
    if (saving) return;
    for (const { input } of goodsColumnInputs) {
      if (input) input.checked = true;
    }
    syncGoodsColumnsControls();
    syncRepairsBadge();
  });

  goodsColumnsNone?.addEventListener("click", () => {
    if (saving) return;
    for (const { input } of goodsColumnInputs) {
      if (input) input.checked = false;
    }
    syncGoodsColumnsControls();
    syncRepairsBadge();
  });

  open.addEventListener("click", () => {
    setFeedback();
    dialog.showModal();
    showDirectory();
    void loadStatuses();
  });
  close.addEventListener("click", () => { if (!saving) dialog.close(); });
  dialog.addEventListener("cancel", (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") event.stopPropagation();
  });
  dialog.addEventListener("close", () => { statusRequest?.abort(); open.focus({ preventScroll: true }); });
  add.addEventListener("click", () => showEditor());
  back.addEventListener("click", () => { setFeedback(); showDirectory(editing?.id); });
  remove.addEventListener("click", () => {
    if (editing && window.confirm(`Удалить должность «${editing.name}»?`)) void savePosition("DELETE", { id: editing.id });
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void savePosition(editing ? "PATCH" : "POST", {
      id: editing?.id,
      name: name.value,
      hideArticle: hideArticle.checked,
      hideBrand: hideBrand.checked,
      showAllOpenRepairs: showAllOpenRepairs.checked,
      canChangeRepairStatus: canChangeRepairStatus.checked,
      canAddOrderDrafts: canAddOrderDrafts.checked,
      repairSettings: {
        statuses: [...selectedStatuses],
        showStatus: showStatus.checked,
        showAssignee: showAssignee.checked,
        canViewArchive: Boolean(canViewArchive?.checked),
        allowedStatusTargets: canChangeRepairStatus.checked ? [...selectedAllowedStatusTargets] : [],
        draftFields: canAddOrderDrafts.checked ? readDraftFieldsForm() : defaultDraftFields,
        goodsColumns: readGoodsColumnsForm(),
      },
      pricingSettings: readPricingForm(),
    });
  });

  return { setPositions, setUsers, fillSelect, updateSummary };
}
