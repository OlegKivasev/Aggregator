// ============================================================================
// Desktop PC 1C UI Kit Form for "Контрагент: Покупатель".
// Tabs: "Основное" (editable 1C form) | "Товары и работы" | "Договоры".
// Built strictly on unified onec-ui-kit.js + documents.css (.dg-*).
// Mobile & tablet keep the compact layout in customers-ui.js untouched.
// ============================================================================

import {
  money,
  qtyFmt,
  formatShortDate,
  node,
  svgIcon,
  ICONS,
  dgConfirmDialog,
  createListNavCluster,
  createDataGridTable,
  openColumnOrderDialog,
  compareGridValues,
  createMoreMenuButton,
  createFormCloseButton,
  createToolbarSearch,
  createTableSectionTabs,
  createUiKitSelect,
  createDocHeaderGroup,
  positionFloatingDropdown,
  attachPcListKeyboardNav,
  acquireDocumentLock,
  createDocumentLockBanner,
  applyDocumentLockState,
} from "./onec-ui-kit.js?v=dg-kit-15";
import { formatDocumentFullTitle } from "./customer-history-view.js?v=customers-4";

const CONTRACTS_COL_PREFS = "autoservice.customerContractsCols.v1";
const GOODS_COL_PREFS = "autoservice.customerGoodsCols.v1";
const WORKS_COL_PREFS = "autoservice.customerWorksCols.v1";

const CONTRACTS_COLS = [
  { key: "isMain", label: "✓", width: 38, align: "center", resizable: false, sortable: true },
  { key: "name", label: "Наименование", minWidth: 200, sortable: true, locked: true },
  { key: "organizationName", label: "Организация", width: 165, sortable: true },
  { key: "debtAmount", label: "Долг (+ нам, - мы)", width: 135, align: "right", sortable: true },
  { key: "contractKind", label: "Вид договора", width: 135, sortable: true },
  { key: "status", label: "Статус", width: 115, sortable: true },
  { key: "comment", label: "Комментарий", width: 170, sortable: true },
  { key: "plate", label: "Гос. номер", width: 115, sortable: true },
  { key: "vin", label: "VIN", width: 175, sortable: true },
  { key: "documentsCount", label: "Документов", width: 95, align: "right", sortable: true },
  { key: "lastDocumentDate", label: "Последний док.", width: 115, sortable: true },
];
const CONTRACTS_DEFAULT_HIDDEN = ["plate", "vin", "documentsCount", "lastDocumentDate"];

const GOODS_COLS = [
  { key: "name", label: "Наименование товара", minWidth: 260, sortable: true, locked: true },
  { key: "article", label: "Артикул", width: 125, sortable: true },
  { key: "quantity", label: "Количество", width: 95, align: "right", sortable: true },
  { key: "unitPrice", label: "Цена за ед.", width: 105, align: "right", sortable: true },
  { key: "date", label: "Дата документа", width: 135, sortable: true, defaultSortDir: "desc" },
  { key: "document", label: "Документ", width: 195, sortable: true },
  { key: "contractName", label: "Договор", width: 165, sortable: true },
  { key: "total", label: "Сумма", width: 105, align: "right", sortable: true },
  { key: "mileage", label: "Пробег", width: 90, align: "right", sortable: true },
];
const GOODS_DEFAULT_HIDDEN = ["total", "mileage"];

const WORKS_COLS = [
  { key: "name", label: "Наименование работы", minWidth: 260, sortable: true, locked: true },
  { key: "performer", label: "Исполнитель", width: 155, sortable: true },
  { key: "quantity", label: "Количество", width: 95, align: "right", sortable: true },
  { key: "unitPrice", label: "Цена за ед.", width: 105, align: "right", sortable: true },
  { key: "date", label: "Дата документа", width: 135, sortable: true, defaultSortDir: "desc" },
  { key: "document", label: "Документ", width: 195, sortable: true },
  { key: "contractName", label: "Договор", width: 165, sortable: true },
  { key: "total", label: "Сумма", width: 105, align: "right", sortable: true },
  { key: "mileage", label: "Пробег", width: 90, align: "right", sortable: true },
];
const WORKS_DEFAULT_HIDDEN = ["total", "mileage"];

function userStorageSuffix() {
  return window.aggregatorAuthState?.user?.id || "default";
}

function loadPrefs(prefix, defaultCols, defaultHidden) {
  try {
    const raw = JSON.parse(localStorage.getItem(`${prefix}.${userStorageSuffix()}`) || "null");
    if (raw && Array.isArray(raw.order)) {
      const valid = new Set(defaultCols.map((c) => c.key));
      const order = raw.order.filter((k) => valid.has(k));
      for (const c of defaultCols) {
        if (!order.includes(c.key)) order.push(c.key);
      }
      const hidden = Array.isArray(raw.hidden)
        ? raw.hidden.filter((k) => valid.has(k) && !defaultCols.find((c) => c.key === k)?.locked)
        : [...defaultHidden];
      return { order, hidden };
    }
  } catch { /* ignore */ }
  return { order: defaultCols.map((c) => c.key), hidden: [...defaultHidden] };
}

function savePrefs(prefix, prefs) {
  try {
    localStorage.setItem(`${prefix}.${userStorageSuffix()}`, JSON.stringify(prefs));
  } catch { /* ignore */ }
}

function formatDateTimeRu(iso) {
  if (!iso) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(iso));
  if (!m) return String(iso);
  const datePart = `${m[3]}.${m[2]}.${m[1]}`;
  return m[4] ? `${datePart} ${m[4]}:${m[5]}${m[6] ? `:${m[6]}` : ""}` : datePart;
}

function formatDocLinkText(row) {
  const num = String(row.documentNumber || "").replace(/^0+(?=\d)/, "");
  if (row.documentType === "receipt") return num ? `Чек ККМ ${num}` : "Чек ККМ";
  if (row.documentType === "workOrder") return num ? `Заказ-наряд ${num}` : "Заказ-наряд";
  return num ? `Заказ покупателя ${num}` : "Заказ покупателя";
}

export function createCustomerCardPcView({
  mountEl,
  onBackToList,
  onReturnToRepair,
  onRefreshCard,
  onRefreshHistory,
  onLoadHistory,
  onOpenDocument,
  onSaveCustomer,
}) {
  if (!mountEl) return null;

  const shell = node("div", undefined, "dg-shell dg-customer-card-form");

  // --- 1. Top Form Navigation & Command Bar ---
  const topTabsWrap = node("div", undefined, "dg-cust-form-tabs-bar");
  const navLeft = node("div", undefined, "dg-cust-form-tabs-bar__left");

  const returnRepairBtn = node("button", "← Вернуться к заказ-наряду", "dg-btn dg-btn--outline");
  returnRepairBtn.type = "button";
  returnRepairBtn.hidden = true;
  returnRepairBtn.addEventListener("click", () => onReturnToRepair?.());

  const backBtn = node("button", "← К списку", "dg-btn dg-btn--outline");
  backBtn.type = "button";
  backBtn.addEventListener("click", () => { void requestClose(); });

  const formTabsHost = node("div", undefined, "dg-cust-form-tabs-host");
  navLeft.append(returnRepairBtn, backBtn, formTabsHost);

  const closeFormBtn = createFormCloseButton({
    id: "dg-cust-card-close",
    title: "Закрыть карточку покупателя",
    ariaLabel: "Закрыть карточку покупателя",
    onClick: () => { void requestClose(); },
  });
  topTabsWrap.append(navLeft, closeFormBtn);

  const cmdToolbar = node("header", undefined, "dg-toolbar dg-cust-cmd-toolbar");
  const cmdLeft = node("div", undefined, "dg-toolbar__left");
  const cmdRight = node("div", undefined, "dg-toolbar__right");

  const saveAndCloseBtn = node("button", "Записать и закрыть", "dg-btn dg-btn--primary");
  saveAndCloseBtn.type = "button";
  saveAndCloseBtn.addEventListener("click", () => { void handleSave(true); });

  const saveBtn = node("button", "Записать", "dg-btn dg-btn--outline");
  saveBtn.type = "button";
  saveBtn.addEventListener("click", () => { void handleSave(false); });

  const contractScopeBar = node("div", undefined, "dg-cust-scope-chip");
  contractScopeBar.hidden = true;
  const contractScopeLabel = node("span", "", "dg-cust-scope-chip__text");
  const contractScopeClear = node("button", "Весь контрагент", "dg-btn dg-btn--outline dg-btn--sm");
  contractScopeClear.type = "button";
  contractScopeClear.addEventListener("click", () => {
    activeContractId = "";
    activeContractName = "";
    syncScopeChip();
    onLoadHistory?.({ contractId: "", query: historySearchVal });
  });
  const backToContractsBtn = node("button", "← К договорам", "dg-btn dg-btn--outline dg-btn--sm");
  backToContractsBtn.type = "button";
  backToContractsBtn.addEventListener("click", () => {
    switchTab("contracts");
  });
  contractScopeBar.append(backToContractsBtn, contractScopeLabel, contractScopeClear);

  cmdLeft.append(saveAndCloseBtn, saveBtn, contractScopeBar);

  const tableSearchCtrl = createToolbarSearch({
    id: "dg-cust-sub-search",
    placeholder: "Поиск…",
    ariaLabel: "Поиск по таблице",
    onInput: (val) => {
      if (activeTab === "contracts") {
        contractsSearchVal = val.trim();
        renderContractsTable();
      } else if (activeTab === "history") {
        historySearchVal = val.trim();
        renderHistoryTable();
      }
    },
    onClear: () => {
      if (activeTab === "contracts") {
        contractsSearchVal = "";
        renderContractsTable();
      } else if (activeTab === "history") {
        historySearchVal = "";
        renderHistoryTable();
        onLoadHistory?.({ contractId: activeContractId, query: "" });
      }
    },
  });
  tableSearchCtrl.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && activeTab === "history") {
      e.preventDefault();
      onLoadHistory?.({ contractId: activeContractId, query: tableSearchCtrl.input.value.trim() });
    }
  });
  tableSearchCtrl.el.hidden = true;

  const moreBtn = createMoreMenuButton({
    id: "dg-cust-card-more",
    onRefresh: () => {
      if (activeTab === "history") onRefreshHistory?.(activeContractId, historySearchVal);
      else onRefreshCard?.();
    },
    items: () => {
      if (activeTab === "contracts") {
        return [{ label: "Изменить форму", icon: ICONS.columns, onClick: () => openContractsColDialog() }];
      }
      if (activeTab === "history") {
        return [{ label: "Изменить форму", icon: ICONS.columns, onClick: () => openHistoryColDialog() }];
      }
      return [];
    },
  });

  cmdRight.append(tableSearchCtrl.el, moreBtn);
  cmdToolbar.append(cmdLeft, cmdRight);

  const lockBannerHost = node("div", undefined, "dg-doc-lock-host");
  lockBannerHost.hidden = true;

  const banner = node("div", "", "dg-banner");
  banner.setAttribute("role", "status");
  banner.setAttribute("aria-live", "polite");
  banner.hidden = true;

  // --- 2. Tab Panels ---
  const mainPane = node("div", undefined, "dg-cust-pane dg-cust-pane--main");
  const contractsPane = node("div", undefined, "dg-cust-pane dg-cust-pane--table");
  contractsPane.hidden = true;
  const historyPane = node("div", undefined, "dg-cust-pane dg-cust-pane--table");
  historyPane.hidden = true;

  // --- 2a. "Основное" Tab Content ---
  const summaryBar = node("div", undefined, "dg-cust-summary-bar");
  const makeSummaryItem = (label) => {
    const box = node("div", undefined, "dg-cust-summary-item");
    const lbl = node("span", label, "dg-cust-summary-item__label");
    const val = node("span", "—", "dg-cust-summary-item__value");
    box.append(lbl, val);
    return { box, val };
  };
  const sumDebt = makeSummaryItem("Должен нам");
  const sumSales = makeSummaryItem("Продажи на");
  const sumLastSale = makeSummaryItem("Последняя продажа");
  const sumLastEvent = makeSummaryItem("Последнее событие");
  summaryBar.append(sumDebt.box, sumSales.box, sumLastSale.box, sumLastEvent.box);

  const formScroll = node("div", undefined, "dg-cust-form-scroll");
  const formGroups = node("div", undefined, "dg-doc-header-groups dg-cust-form-groups");

  // Controls for "Основное"
  const kindSelect = createUiKitSelect({
    ariaLabel: "Вид контрагента",
    options: [
      { value: "individual", label: "Физическое лицо" },
      { value: "legal", label: "Юридическое лицо" },
      { value: "entrepreneur", label: "Индивидуальный предприниматель" },
    ],
    value: "individual",
    onChange: (val) => {
      draft.clientKind = val;
      markDirty();
      syncKindVisibility();
    },
  });

  const makeCheck = (label, key) => {
    const lbl = node("label", undefined, "dg-cust-inline-check");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.addEventListener("change", () => {
      draft[key] = chk.checked;
      markDirty();
    });
    lbl.append(chk, node("span", label));
    return { lbl, chk };
  };
  const chkBuyer = makeCheck("Покупатель", "isBuyer");
  const chkSupplier = makeCheck("Поставщик", "isSupplier");
  const chkOther = makeCheck("Прочие", "isOther");
  const rolesWrap = node("div", undefined, "dg-cust-roles-row");
  rolesWrap.append(chkBuyer.lbl, chkSupplier.lbl, chkOther.lbl);

  const makeInput = (key, { placeholder = "", type = "text", maxLength = 300, required = false } = {}) => {
    const inp = document.createElement("input");
    inp.type = type;
    inp.className = "dg-input";
    inp.placeholder = placeholder;
    inp.maxLength = maxLength;
    inp.autocomplete = "off";
    inp.addEventListener("input", () => {
      draft[key] = inp.value;
      markDirty();
      if (required) inp.classList.toggle("dg-required-empty", !inp.value.trim());
    });
    return inp;
  };

  const fullNameInput = makeInput("fullName", { placeholder: "Полное наименование контрагента", maxLength: 500, required: true });
  const nameInput = makeInput("name", { placeholder: "Наименование в программе", maxLength: 300, required: true });
  const orgNameInput = makeInput("orgName", { placeholder: "Название организации", maxLength: 300 });
  const innInput = makeInput("inn", { placeholder: "ИНН", maxLength: 32 });
  const kppInput = makeInput("kpp", { placeholder: "КПП", maxLength: 32 });

  // Vehicle fields with lazy autocomplete for Brand and Model
  const brandInput = makeInput("vehicleBrand", { placeholder: "Марка автомобиля", maxLength: 150 });
  const modelInput = makeInput("vehicleModel", { placeholder: "Модель автомобиля", maxLength: 200 });
  const yearInput = makeInput("vehicleYear", { placeholder: "Год", type: "number", maxLength: 4 });
  yearInput.min = "0";
  yearInput.max = "2100";
  const plateInput = makeInput("plate", { placeholder: "Гос. номер", maxLength: 50 });
  const vinInput = makeInput("vin", { placeholder: "VIN автомобиля", maxLength: 100 });
  vinInput.addEventListener("input", () => {
    vinInput.classList.toggle("dg-required-empty", !vinInput.value.trim());
  });

  // Shared floating autocomplete dropdown for Brand / Model
  const acMenu = node("div", undefined, "doc-choices dg-cust-ac-menu");
  acMenu.hidden = true;
  document.body.append(acMenu);
  let acTimer = null;
  let acAbort = null;
  let acTarget = null;
  const closeAc = () => {
    clearTimeout(acTimer);
    acAbort?.abort();
    acAbort = null;
    acMenu.hidden = true;
    acMenu.replaceChildren();
    acTarget = null;
  };
  const openVehicleAc = (kind, anchorEl) => {
    clearTimeout(acTimer);
    acTarget = { kind, anchorEl };
    acTimer = setTimeout(async () => {
      acAbort?.abort();
      const ctrl = new AbortController();
      acAbort = ctrl;
      const params = new URLSearchParams({ kind, query: anchorEl.value.trim() });
      if (kind === "model" && draft.vehicleBrandId) params.set("brandId", draft.vehicleBrandId);
      try {
        const res = await fetch(`/api/customers/vehicle-options?${params.toString()}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        const data = await res.json().catch(() => null);
        if (ctrl !== acAbort || acTarget?.anchorEl !== anchorEl) return;
        const items = Array.isArray(data?.items) ? data.items : [];
        if (!items.length) {
          closeAc();
          return;
        }
        const frag = document.createDocumentFragment();
        for (const opt of items) {
          const b = node("button", opt.name, "doc-choice");
          b.type = "button";
          b.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            if (kind === "brand") {
              draft.vehicleBrandId = opt.id;
              draft.vehicleBrand = opt.name;
              brandInput.value = opt.name;
              draft.vehicleModelId = "";
            } else {
              draft.vehicleModelId = opt.id;
              draft.vehicleModel = opt.name;
              modelInput.value = opt.name;
            }
            markDirty();
            closeAc();
          });
          frag.append(b);
        }
        acMenu.replaceChildren(frag);
        acMenu.hidden = false;
        positionFloatingDropdown(acMenu, anchorEl, { minWidth: anchorEl.getBoundingClientRect().width });
      } catch {
        /* ignore abort */
      }
    }, 150);
  };
  brandInput.addEventListener("input", () => {
    draft.vehicleBrandId = "";
    openVehicleAc("brand", brandInput);
  });
  brandInput.addEventListener("focus", () => openVehicleAc("brand", brandInput));
  brandInput.addEventListener("blur", () => setTimeout(closeAc, 160));
  modelInput.addEventListener("input", () => {
    draft.vehicleModelId = "";
    openVehicleAc("model", modelInput);
  });
  modelInput.addEventListener("focus", () => {
    if (draft.vehicleBrandId) openVehicleAc("model", modelInput);
  });
  modelInput.addEventListener("blur", () => setTimeout(closeAc, 160));

  // Phone & Contacts
  const phoneInput = makeInput("phone", { placeholder: "+7 (___) ___-__-__", maxLength: 100 });
  const phoneNoteInput = makeInput("phoneNote", { placeholder: "Примечание", maxLength: 200 });
  const contactsListEl = node("div", undefined, "dg-cust-contacts-list");

  // Details (Right card)
  const commentArea = document.createElement("textarea");
  commentArea.className = "dg-input dg-cust-textarea";
  commentArea.rows = 4;
  commentArea.maxLength = 1000;
  commentArea.placeholder = "Любая дополнительная информация";
  commentArea.addEventListener("input", () => {
    draft.comment = commentArea.value;
    markDirty();
  });
  const responsibleVal = node("div", "—", "dg-cust-readonly-val");
  const createdVal = node("div", "—", "dg-cust-readonly-val dg-num");

  const legalOnlyFields = [];
  const makeFieldEl = (label, control, { span2 = false, legalOnly = false } = {}) => {
    const f = node("div", undefined, span2 ? "dg-field dg-field--span2" : "dg-field");
    f.append(node("label", label, "dg-field__label"), control);
    if (legalOnly) legalOnlyFields.push(f);
    return f;
  };

  const groupAbout = createDocHeaderGroup({
    title: "О контрагенте",
    fields: [
      makeFieldEl("Вид", kindSelect.el),
      makeFieldEl("Роли", rolesWrap),
      makeFieldEl("Наименование", fullNameInput, { span2: true }),
      makeFieldEl("В программе", nameInput, { span2: true }),
      makeFieldEl("Организация", orgNameInput, { span2: true, legalOnly: true }),
      makeFieldEl("ИНН", innInput, { legalOnly: true }),
      makeFieldEl("КПП", kppInput, { legalOnly: true }),
    ],
  });

  const groupVehicle = createDocHeaderGroup({
    title: "Автомобиль",
    fields: [
      makeFieldEl("Марка", brandInput),
      makeFieldEl("Модель", modelInput),
      makeFieldEl("Год", yearInput),
      makeFieldEl("Гос. номер", plateInput),
      makeFieldEl("VIN", vinInput, { span2: true }),
    ],
  });

  const groupContacts = createDocHeaderGroup({
    title: "Адреса, телефоны и контакты",
    fields: [
      makeFieldEl("Телефон", phoneInput),
      makeFieldEl("Примечание", phoneNoteInput),
      makeFieldEl("Контакты", contactsListEl, { span2: true }),
    ],
  });

  const groupDetails = createDocHeaderGroup({
    title: "Детали",
    fields: [
      makeFieldEl("Заметки", commentArea, { span2: true }),
      makeFieldEl("Ответственный", responsibleVal),
      makeFieldEl("Дата создания", createdVal),
    ],
  });

  formGroups.append(
    groupAbout.el || groupAbout,
    groupDetails.el || groupDetails,
    groupVehicle.el || groupVehicle,
    groupContacts.el || groupContacts,
  );
  formScroll.append(formGroups);

  const mainFooter = node("footer", undefined, "dg-footer");
  const mainFooterLeft = node("div", undefined, "dg-footer__left");
  const dirtyMeta = node("span", "", "dg-footer__meta");
  mainFooterLeft.append(dirtyMeta);
  const mainFooterRight = node("div", undefined, "dg-footer__right");
  const inactiveLabel = node("label", undefined, "dg-cust-inline-check dg-cust-inactive-check");
  const inactiveChk = document.createElement("input");
  inactiveChk.type = "checkbox";
  inactiveChk.id = "dg-cust-inactive-chk";
  inactiveChk.addEventListener("change", () => {
    draft.inactive = inactiveChk.checked;
    markDirty();
  });
  inactiveLabel.append(inactiveChk, node("span", "Недействителен"));
  mainFooterRight.append(inactiveLabel);
  mainFooter.append(mainFooterLeft, mainFooterRight);

  mainPane.append(summaryBar, formScroll, mainFooter);

  // --- 2b. "Договоры" Tab Content ---
  const contractsScroll = node("div", undefined, "dg-table-wrap dg-cust-sub-scroll");
  contractsScroll.tabIndex = -1;
  const contractsTableHost = node("div", undefined, "dg-cust-sub-table-host");
  contractsScroll.append(contractsTableHost);
  const contractsFooter = node("footer", undefined, "dg-footer");
  const contractsFooterLeft = node("div", undefined, "dg-footer__left");
  const contractsCountMeta = node("span", "", "dg-footer__meta");
  const contractsSelMeta = node("span", "", "dg-footer__sel");
  contractsSelMeta.hidden = true;
  contractsFooterLeft.append(contractsCountMeta, contractsSelMeta);
  const contractsFooterRight = node("div", undefined, "dg-footer__right");
  const contractsNav = createListNavCluster({
    onTop: () => moveContractsSel("top"),
    onUp: () => moveContractsSel("up"),
    onDown: () => moveContractsSel("down"),
    onEnd: () => moveContractsSel("end"),
  });
  contractsFooterRight.append(contractsNav.el);
  contractsFooter.append(contractsFooterLeft, contractsFooterRight);
  contractsPane.append(contractsScroll, contractsFooter);

  // --- 2c. "Товары и работы" Tab Content ---
  const historySection = node("div", undefined, "dg-doc-section dg-cust-history-section");
  const historySubTabsHost = node("div", undefined, "dg-cust-history-subtabs");
  const historyScroll = node("div", undefined, "dg-scroll dg-doc-scroll dg-cust-sub-scroll");
  historyScroll.tabIndex = -1;
  const historyTableHost = node("div", undefined, "dg-cust-sub-table-host");
  historyScroll.append(historyTableHost);
  historySection.append(historySubTabsHost, historyScroll);

  const historyFooter = node("footer", undefined, "dg-footer");
  const historyFooterLeft = node("div", undefined, "dg-footer__left");
  const historyCountMeta = node("span", "", "dg-footer__meta");
  const historySumMeta = node("span", "", "dg-footer__sum");
  historyFooterLeft.append(historyCountMeta, historySumMeta);
  const historyFooterRight = node("div", undefined, "dg-footer__right");
  const historyNav = createListNavCluster({
    onTop: () => moveHistorySel("top"),
    onUp: () => moveHistorySel("up"),
    onDown: () => moveHistorySel("down"),
    onEnd: () => moveHistorySel("end"),
  });
  historyFooterRight.append(historyNav.el);
  historyFooter.append(historyFooterLeft, historyFooterRight);
  historyPane.append(historySection, historyFooter);

  shell.append(topTabsWrap, cmdToolbar, lockBannerHost, banner, mainPane, contractsPane, historyPane);
  mountEl.replaceChildren(shell);

  // --- 3. Internal State ---
  let activeTab = "main"; // "main" | "history" | "contracts"
  let historySubTab = "goods"; // "works" | "goods"
  let isNewCustomer = false;
  let dirty = false;
  let saving = false;
  let currentCustomer = null;
  let currentContracts = [];
  let currentHistory = null;
  let activeContractId = "";
  let activeContractName = "";
  let contractsSearchVal = "";
  let historySearchVal = "";
  let lockSession = null;

  let contractsPrefs = loadPrefs(CONTRACTS_COL_PREFS, CONTRACTS_COLS, CONTRACTS_DEFAULT_HIDDEN);
  let goodsPrefs = loadPrefs(GOODS_COL_PREFS, GOODS_COLS, GOODS_DEFAULT_HIDDEN);
  let worksPrefs = loadPrefs(WORKS_COL_PREFS, WORKS_COLS, WORKS_DEFAULT_HIDDEN);

  let contractsSortKey = "name";
  let contractsSortDir = "asc";
  let contractsSelectedId = "";
  let contractsVisible = [];
  let contractsRowMap = new Map();

  let historySortKey = "date";
  let historySortDir = "desc";
  let historySelectedIdx = -1;
  let historyVisible = [];
  let historyRowEls = [];

  let draft = {};

  const resetDraftFromCustomer = (c) => {
    draft = {
      id: c?.id || "",
      clientKind: c?.clientKind || (c?.isLegalEntity ? "legal" : "individual"),
      isBuyer: c ? c.isBuyer !== false : true,
      isSupplier: Boolean(c?.isSupplier),
      isOther: Boolean(c?.isOther),
      inactive: Boolean(c?.inactive),
      name: c?.name || "",
      fullName: c?.fullName || c?.name || "",
      orgName: c?.orgName || "",
      inn: c?.inn || "",
      kpp: c?.kpp || "",
      plate: c?.plate || "",
      vin: c?.vin || "",
      vehicleBrandId: c?.vehicleBrandId || "",
      vehicleBrand: c?.vehicleBrand || "",
      vehicleModelId: c?.vehicleModelId || "",
      vehicleModel: c?.vehicleModel || "",
      vehicleYear: c?.vehicleYear ? String(c.vehicleYear) : "",
      phone: c?.phone || "",
      phoneNote: c?.phoneNote || "",
      comment: c?.comment || "",
    };
    dirty = false;
    dirtyMeta.textContent = isNewCustomer ? "Новый покупатель" : "";
  };

  const markDirty = () => {
    dirty = true;
    dirtyMeta.textContent = "Есть несохранённые изменения";
  };

  const setBanner = (msg, tone = "info") => {
    banner.textContent = msg || "";
    banner.dataset.tone = tone;
    banner.hidden = !msg;
  };

  const syncKindVisibility = () => {
    const showLegal = draft.clientKind === "legal" || draft.clientKind === "entrepreneur";
    for (const f of legalOnlyFields) f.hidden = !showLegal;
  };

  const syncScopeChip = () => {
    const show = activeTab === "history" && Boolean(activeContractId);
    contractScopeBar.hidden = !show;
    contractScopeLabel.textContent = activeContractName ? `Договор: ${activeContractName}` : "По договору";
  };

  const renderFormTabs = () => {
    const tabs = createTableSectionTabs([
      {
        id: "main",
        label: "Основное",
        active: activeTab === "main",
        onClick: () => switchTab("main"),
      },
      {
        id: "history",
        label: "Товары и работы",
        active: activeTab === "history",
        disabled: isNewCustomer,
        onClick: () => {
          if (isNewCustomer) return;
          activeContractId = "";
          activeContractName = "";
          switchTab("history");
          onLoadHistory?.({ contractId: "", query: historySearchVal });
        },
      },
      {
        id: "contracts",
        label: currentContracts.length ? `Договоры (${currentContracts.length})` : "Договоры",
        active: activeTab === "contracts",
        disabled: isNewCustomer,
        onClick: () => {
          if (isNewCustomer) return;
          switchTab("contracts");
        },
      },
    ]);
    formTabsHost.replaceChildren(tabs.el || tabs);
  };

  const switchTab = (nextTab) => {
    activeTab = nextTab;
    mainPane.hidden = activeTab !== "main";
    contractsPane.hidden = activeTab !== "contracts";
    historyPane.hidden = activeTab !== "history";

    saveAndCloseBtn.hidden = activeTab !== "main";
    saveBtn.hidden = activeTab !== "main";
    tableSearchCtrl.el.hidden = activeTab === "main";
    if (activeTab === "contracts") {
      tableSearchCtrl.input.placeholder = "Поиск по договорам…";
      tableSearchCtrl.setValue(contractsSearchVal);
      renderContractsTable();
    } else if (activeTab === "history") {
      tableSearchCtrl.input.placeholder = "Поиск по товарам, артикулу, работам, документу…";
      tableSearchCtrl.setValue(historySearchVal);
      renderHistoryTable();
    }
    syncScopeChip();
    renderFormTabs();
  };

  const paintMainForm = () => {
    const c = currentCustomer;
    kindSelect.setValue(draft.clientKind);
    chkBuyer.chk.checked = Boolean(draft.isBuyer);
    chkSupplier.chk.checked = Boolean(draft.isSupplier);
    chkOther.chk.checked = Boolean(draft.isOther);
    fullNameInput.value = draft.fullName;
    nameInput.value = draft.name;
    orgNameInput.value = draft.orgName;
    innInput.value = draft.inn;
    kppInput.value = draft.kpp;
    brandInput.value = draft.vehicleBrand;
    modelInput.value = draft.vehicleModel;
    yearInput.value = draft.vehicleYear;
    plateInput.value = draft.plate;
    vinInput.value = draft.vin;
    phoneInput.value = draft.phone;
    phoneNoteInput.value = draft.phoneNote;
    commentArea.value = draft.comment;
    inactiveChk.checked = Boolean(draft.inactive);

    fullNameInput.classList.toggle("dg-required-empty", !draft.fullName.trim());
    nameInput.classList.toggle("dg-required-empty", !draft.name.trim());
    vinInput.classList.toggle("dg-required-empty", !draft.vin.trim() && draft.clientKind === "individual");

    responsibleVal.textContent = c?.responsibleName || "—";
    createdVal.textContent = c?.createdDate ? formatShortDate(c.createdDate) : "—";

    const debt = Number(c?.debtAmount) || 0;
    const sales = Number(c?.salesAmount) || 0;
    sumDebt.val.textContent = money.format(debt);
    sumSales.val.textContent = money.format(sales);
    sumLastSale.val.textContent = c?.lastSaleDate ? formatShortDate(c.lastSaleDate) : "<нет>";
    sumLastEvent.val.textContent = c?.lastEventDate ? formatShortDate(c.lastEventDate) : "<нет>";
    summaryBar.hidden = isNewCustomer;

    const contacts = Array.isArray(c?.contacts) ? c.contacts : [];
    if (!contacts.length) {
      contactsListEl.replaceChildren(node("span", "Пока нет связанных контактов", "dg-muted"));
    } else {
      const frag = document.createDocumentFragment();
      for (const ct of contacts) {
        const line = node("div", undefined, "dg-cust-contact-row");
        const title = [ct.name, ct.position ? `(${ct.position})` : ""].filter(Boolean).join(" ");
        line.append(node("span", title || "—", "dg-cust-contact-row__name"));
        if (ct.phone) line.append(node("span", ct.phone, "dg-cust-contact-row__phone dg-num"));
        frag.append(line);
      }
      contactsListEl.replaceChildren(frag);
    }

    syncKindVisibility();
  };

  // --- 4. Contracts Table ("Договоры") ---
  const getVisibleCols = (allCols, prefs) => {
    const hidden = new Set(prefs.hidden || []);
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    return prefs.order.map((k) => byKey.get(k)).filter((c) => c && (c.locked || !hidden.has(c.key)));
  };

  const openContractsColDialog = () => {
    const byKey = new Map(CONTRACTS_COLS.map((c) => [c.key, c]));
    openColumnOrderDialog({
      title: "Изменить форму",
      items: contractsPrefs.order.map((k) => byKey.get(k)).filter(Boolean).map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) })),
      defaultItems: CONTRACTS_COLS.map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) })),
      hiddenIds: contractsPrefs.hidden,
      defaultHiddenIds: CONTRACTS_DEFAULT_HIDDEN,
      onApply: ({ order, hidden }) => {
        contractsPrefs = { order, hidden };
        savePrefs(CONTRACTS_COL_PREFS, contractsPrefs);
        renderContractsTable();
      },
    });
  };

  const syncContractsSel = () => {
    let selItem = null;
    for (const [id, tr] of contractsRowMap.entries()) {
      const active = id === contractsSelectedId;
      tr.classList.toggle("is-selected", active);
      tr.setAttribute("aria-selected", String(active));
    }
    if (contractsSelectedId) selItem = contractsVisible.find((c) => c.id === contractsSelectedId) || null;
    contractsSelMeta.textContent = selItem ? `Выбран: ${selItem.name}` : "";
    contractsSelMeta.hidden = !selItem;
    contractsNav.setDisabled(!contractsVisible.length);
  };

  const moveContractsSel = (dir) => {
    if (!contractsVisible.length) return false;
    const idx = contractsVisible.findIndex((c) => c.id === contractsSelectedId);
    let next = 0;
    if (dir === "top") next = 0;
    else if (dir === "end") next = contractsVisible.length - 1;
    else if (dir === "up") next = idx <= 0 ? 0 : idx - 1;
    else if (dir === "down") next = idx < 0 ? 0 : Math.min(contractsVisible.length - 1, idx + 1);
    contractsSelectedId = contractsVisible[next].id;
    syncContractsSel();
    contractsRowMap.get(contractsSelectedId)?.scrollIntoView({ block: "nearest" });
    return true;
  };

  const openContractHistory = (contract) => {
    if (!contract?.id) return;
    activeContractId = contract.id;
    activeContractName = contract.name || "";
    switchTab("history");
    onLoadHistory?.({ contractId: contract.id, query: historySearchVal });
  };

  const renderContractsTable = () => {
    const cols = getVisibleCols(CONTRACTS_COLS, contractsPrefs);
    const q = contractsSearchVal.toLowerCase();
    let rows = currentContracts.filter((c) => {
      if (!q) return true;
      return `${c.name || ""} ${c.organizationName || ""} ${c.plate || ""} ${c.vin || ""} ${c.comment || ""}`.toLowerCase().includes(q);
    });
    rows = [...rows].sort((a, b) => compareGridValues(a[contractsSortKey] ?? "", b[contractsSortKey] ?? "", contractsSortDir));
    contractsVisible = rows;

    const grid = createDataGridTable("customers_pc_contracts", cols, "dg-table--ledger", {
      sortKey: contractsSortKey,
      sortDirection: contractsSortDir,
      onSort: (k, d) => {
        contractsSortKey = k;
        contractsSortDir = d;
        renderContractsTable();
      },
    });
    contractsRowMap = new Map();
    const frag = document.createDocumentFragment();
    for (const c of rows) {
      const tr = document.createElement("tr");
      tr.className = "dg-row";
      if (c.inactive) tr.classList.add("dg-row--inactive");
      tr.dataset.contractId = c.id;
      for (const col of cols) {
        const td = document.createElement("td");
        td.dataset.dgCol = col.key;
        if (col.key === "isMain") {
          td.classList.add("dg-align-center");
          if (c.isMain) {
            const ic = svgIcon(ICONS.check, "dg-icon");
            ic.style.color = "var(--dg-primary, #15803d)";
            td.append(ic);
            td.title = "Основной договор";
          }
        } else if (col.key === "debtAmount") {
          td.classList.add("dg-align-right", "dg-num");
          const val = Number(c.debtAmount) || 0;
          td.textContent = val ? money.format(val) : "";
        } else if (col.key === "documentsCount") {
          td.classList.add("dg-align-right", "dg-num");
          td.textContent = c.documentsCount > 0 ? String(c.documentsCount) : "";
        } else if (col.key === "lastDocumentDate") {
          td.classList.add("dg-num");
          td.textContent = c.lastDocumentDate ? formatShortDate(c.lastDocumentDate) : "";
        } else {
          td.textContent = c[col.key] || "";
        }
        tr.append(td);
      }
      contractsRowMap.set(c.id, tr);
      frag.append(tr);
    }
    grid.tbody.replaceChildren(frag);
    grid.tbody.addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-contract-id]");
      if (!tr) return;
      contractsSelectedId = tr.dataset.contractId || "";
      syncContractsSel();
      contractsScroll.focus({ preventScroll: true });
    });
    grid.tbody.addEventListener("dblclick", (e) => {
      const tr = e.target.closest("tr[data-contract-id]");
      if (!tr) return;
      const found = contractsVisible.find((c) => c.id === tr.dataset.contractId);
      if (found) openContractHistory(found);
    });
    contractsTableHost.replaceChildren(grid.tableEl);

    if (contractsSelectedId && !contractsRowMap.has(contractsSelectedId)) contractsSelectedId = "";
    if (!contractsSelectedId && contractsVisible.length) contractsSelectedId = contractsVisible[0].id;
    syncContractsSel();
    contractsCountMeta.textContent = `Всего: ${contractsVisible.length}`;
  };

  // --- 5. History Table ("Товары и работы") ---
  const openHistoryColDialog = () => {
    const isGoods = historySubTab === "goods";
    const allCols = isGoods ? GOODS_COLS : WORKS_COLS;
    const prefs = isGoods ? goodsPrefs : worksPrefs;
    const defHidden = isGoods ? GOODS_DEFAULT_HIDDEN : WORKS_DEFAULT_HIDDEN;
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    openColumnOrderDialog({
      title: "Изменить форму",
      items: prefs.order.map((k) => byKey.get(k)).filter(Boolean).map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) })),
      defaultItems: allCols.map((c) => ({ id: c.key, name: c.label, locked: Boolean(c.locked) })),
      hiddenIds: prefs.hidden,
      defaultHiddenIds: defHidden,
      onApply: ({ order, hidden }) => {
        if (isGoods) {
          goodsPrefs = { order, hidden };
          savePrefs(GOODS_COL_PREFS, goodsPrefs);
        } else {
          worksPrefs = { order, hidden };
          savePrefs(WORKS_COL_PREFS, worksPrefs);
        }
        renderHistoryTable();
      },
    });
  };

  const syncHistorySel = () => {
    for (let i = 0; i < historyRowEls.length; i += 1) {
      const active = i === historySelectedIdx;
      historyRowEls[i].classList.toggle("is-selected", active);
      historyRowEls[i].setAttribute("aria-selected", String(active));
    }
    historyNav.setDisabled(!historyRowEls.length);
  };

  const moveHistorySel = (dir) => {
    if (!historyRowEls.length) return false;
    let next = 0;
    if (dir === "top") next = 0;
    else if (dir === "end") next = historyRowEls.length - 1;
    else if (dir === "up") next = historySelectedIdx <= 0 ? 0 : historySelectedIdx - 1;
    else if (dir === "down") next = historySelectedIdx < 0 ? 0 : Math.min(historyRowEls.length - 1, historySelectedIdx + 1);
    historySelectedIdx = next;
    syncHistorySel();
    historyRowEls[historySelectedIdx]?.scrollIntoView({ block: "nearest" });
    return true;
  };

  const renderHistoryTable = () => {
    const h = currentHistory;
    const allGoods = Array.isArray(h?.goods) ? h.goods : [];
    const allWorks = Array.isArray(h?.works) ? h.works : [];
    const hideArticles = Boolean(h?.hideArticles);

    const subTabs = createTableSectionTabs([
      {
        id: "works",
        label: `Работы (${allWorks.length})`,
        active: historySubTab === "works",
        onClick: () => {
          historySubTab = "works";
          historySelectedIdx = -1;
          renderHistoryTable();
        },
      },
      {
        id: "goods",
        label: `Товары (${allGoods.length})`,
        active: historySubTab === "goods",
        onClick: () => {
          historySubTab = "goods";
          historySelectedIdx = -1;
          renderHistoryTable();
        },
      },
    ]);
    historySubTabsHost.replaceChildren(subTabs.el || subTabs);

    const isGoods = historySubTab === "goods";
    const sourceRows = isGoods ? allGoods : allWorks;
    const q = historySearchVal.toLowerCase();
    let rows = sourceRows.filter((r) => {
      if (!q) return true;
      return `${r.name || ""} ${r.article || ""} ${r.performer || ""} ${r.documentNumber || ""} ${r.contractName || ""}`.toLowerCase().includes(q);
    });
    rows = [...rows].sort((a, b) => {
      const va = historySortKey === "document" ? formatDocLinkText(a) : (a[historySortKey] ?? "");
      const vb = historySortKey === "document" ? formatDocLinkText(b) : (b[historySortKey] ?? "");
      return compareGridValues(va, vb, historySortDir);
    });
    historyVisible = rows;

    let cols = getVisibleCols(isGoods ? GOODS_COLS : WORKS_COLS, isGoods ? goodsPrefs : worksPrefs);
    if (isGoods && hideArticles) cols = cols.filter((c) => c.key !== "article");

    const grid = createDataGridTable(isGoods ? "customers_pc_goods" : "customers_pc_works", cols, "dg-table--ledger", {
      sortKey: historySortKey,
      sortDirection: historySortDir,
      onSort: (k, d) => {
        historySortKey = k;
        historySortDir = d;
        renderHistoryTable();
      },
    });

    historyRowEls = [];
    const frag = document.createDocumentFragment();
    let totalSum = 0;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      totalSum += Number(row.total) || 0;
      const tr = document.createElement("tr");
      tr.className = "dg-row";
      tr.dataset.rowIdx = String(i);
      if (row.isTemporary) tr.classList.add("dg-row--temporary");
      for (const col of cols) {
        const td = document.createElement("td");
        td.dataset.dgCol = col.key;
        if (col.key === "quantity") {
          td.classList.add("dg-align-right", "dg-num");
          td.textContent = qtyFmt.format(Number(row.quantity) || 0);
        } else if (col.key === "unitPrice" || col.key === "total") {
          td.classList.add("dg-align-right", "dg-num");
          td.textContent = money.format(Number(row[col.key]) || 0);
        } else if (col.key === "date") {
          td.classList.add("dg-num");
          td.textContent = formatDateTimeRu(row.date);
        } else if (col.key === "document") {
          const link = node("button", formatDocLinkText(row), "dg-link-btn");
          link.type = "button";
          link.title = formatDocumentFullTitle(row.documentType, row.documentNumber, row.date);
          link.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onOpenDocument?.(row, link);
          });
          td.append(link);
        } else if (col.key === "mileage") {
          td.classList.add("dg-align-right", "dg-num");
          td.textContent = row.mileage > 0 ? String(row.mileage) : "";
        } else {
          td.textContent = row[col.key] || "";
        }
        tr.append(td);
      }
      historyRowEls.push(tr);
      frag.append(tr);
    }
    grid.tbody.replaceChildren(frag);
    grid.tbody.addEventListener("click", (e) => {
      const tr = e.target.closest("tr[data-row-idx]");
      if (!tr) return;
      historySelectedIdx = Number(tr.dataset.rowIdx);
      syncHistorySel();
      historyScroll.focus({ preventScroll: true });
    });
    grid.tbody.addEventListener("dblclick", (e) => {
      const tr = e.target.closest("tr[data-row-idx]");
      if (!tr) return;
      const row = historyVisible[Number(tr.dataset.rowIdx)];
      if (row) onOpenDocument?.(row, tr);
    });
    historyTableHost.replaceChildren(grid.tableEl);

    historySelectedIdx = historyRowEls.length ? Math.min(Math.max(0, historySelectedIdx), historyRowEls.length - 1) : -1;
    syncHistorySel();
    historyCountMeta.textContent = `Всего: ${rows.length}`;
    historySumMeta.textContent = rows.length ? `Сумма: ${money.format(totalSum)} ₽` : "";
  };

  // --- 6. Save & Close & Lock ---
  let lockSeq = 0;
  const releaseLock = () => {
    lockSeq += 1;
    lockSession?.release?.();
    lockSession = null;
    lockBannerHost.hidden = true;
    lockBannerHost.replaceChildren();
    applyDocumentLockState(shell, false);
  };

  const attachLock = (customerId) => {
    releaseLock();
    if (!customerId) return;
    const seq = lockSeq;
    Promise.resolve(acquireDocumentLock({
      documentType: "customer",
      documentId: customerId,
      getEditing: () => dirty,
      onOthersChanged: (others) => {
        if (seq !== lockSeq) return;
        if (!others || !others.length) {
          lockBannerHost.hidden = true;
          lockBannerHost.replaceChildren();
          applyDocumentLockState(shell, false);
          return;
        }
        const b = createDocumentLockBanner({
          others,
          documentLabel: "Карточка покупателя",
          onRetry: () => lockSession?.checkNow?.(),
        });
        lockBannerHost.replaceChildren(b);
        lockBannerHost.hidden = false;
        applyDocumentLockState(shell, true);
      },
    })).then((session) => {
      if (seq !== lockSeq) {
        session?.release?.();
        return;
      }
      lockSession = session;
    }).catch(() => {});
  };

  const handleSave = async (closeAfter = false) => {
    if (saving) return;
    const name = draft.name.trim() || draft.fullName.trim();
    if (!name) {
      setBanner("Заполните наименование покупателя.", "error");
      nameInput.focus();
      return;
    }
    saving = true;
    saveBtn.disabled = true;
    saveAndCloseBtn.disabled = true;
    setBanner("Сохранение в 1С…", "info");
    try {
      const saved = await onSaveCustomer?.({
        customerId: isNewCustomer ? "" : (currentCustomer?.id || ""),
        payload: {
          clientKind: draft.clientKind,
          isBuyer: Boolean(draft.isBuyer),
          isSupplier: Boolean(draft.isSupplier),
          isOther: Boolean(draft.isOther),
          inactive: Boolean(draft.inactive),
          name,
          fullName: draft.fullName.trim() || name,
          orgName: draft.orgName.trim(),
          inn: draft.inn.trim(),
          kpp: draft.kpp.trim(),
          plate: draft.plate.trim(),
          vin: draft.vin.trim(),
          vehicleBrandId: draft.vehicleBrandId || "",
          vehicleBrand: draft.vehicleBrand.trim(),
          vehicleModelId: draft.vehicleModelId || "",
          vehicleModel: draft.vehicleModel.trim(),
          vehicleYear: draft.vehicleYear ? Number(draft.vehicleYear) : 0,
          phone: draft.phone.trim(),
          comment: draft.comment.trim(),
        },
      });
      if (saved?.customer) {
        isNewCustomer = false;
        currentCustomer = saved.customer;
        currentContracts = Array.isArray(saved.contracts) ? saved.contracts : currentContracts;
        resetDraftFromCustomer(currentCustomer);
        paintMainForm();
        renderFormTabs();
        attachLock(currentCustomer.id);
      } else {
        dirty = false;
        dirtyMeta.textContent = "Сохранено";
      }
      setBanner("", "info");
      if (closeAfter) {
        releaseLock();
        onBackToList?.();
      }
    } catch (err) {
      setBanner(err?.message || "Не удалось сохранить покупателя.", "error");
    } finally {
      saving = false;
      saveBtn.disabled = false;
      saveAndCloseBtn.disabled = false;
    }
  };

  const requestClose = async () => {
    if (dirty) {
      const ok = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: "В карточке покупателя есть несохранённые изменения. Закрыть без сохранения?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Отмена",
        danger: true,
      });
      if (!ok) return;
    }
    releaseLock();
    onBackToList?.();
  };

  // --- 7. Keyboard Navigation for Sub-Tables ---
  attachPcListKeyboardNav({
    isActive: () => (activeTab === "contracts" || activeTab === "history")
      && shell.isConnected && !shell.closest("[hidden]"),
    moveSelection: (dir) => {
      if (activeTab === "contracts") moveContractsSel(dir);
      else if (activeTab === "history") moveHistorySel(dir);
    },
    openSelected: () => {
      if (activeTab === "contracts") {
        const found = contractsVisible.find((c) => c.id === contractsSelectedId);
        if (!found) return false;
        openContractHistory(found);
        return true;
      }
      if (activeTab === "history") {
        const row = historyVisible[historySelectedIdx];
        if (!row) return false;
        onOpenDocument?.(row, historyRowEls[historySelectedIdx]);
        return true;
      }
      return false;
    },
  });

  renderFormTabs();

  return {
    openNew() {
      releaseLock();
      isNewCustomer = true;
      currentCustomer = null;
      currentContracts = [];
      currentHistory = null;
      activeContractId = "";
      activeContractName = "";
      contractsSearchVal = "";
      historySearchVal = "";
      setBanner("");
      resetDraftFromCustomer(null);
      paintMainForm();
      switchTab("main");
      requestAnimationFrame(() => fullNameInput.focus());
    },
    setCard({ customer, contracts, returnLabel = "" }) {
      isNewCustomer = false;
      currentCustomer = customer || null;
      currentContracts = Array.isArray(contracts) ? contracts : [];
      returnRepairBtn.textContent = returnLabel || "← Вернуться к заказ-наряду";
      returnRepairBtn.hidden = !returnLabel;
      setBanner("");
      resetDraftFromCustomer(currentCustomer);
      paintMainForm();
      renderFormTabs();
      if (activeTab === "contracts") renderContractsTable();
      if (currentCustomer?.id) attachLock(currentCustomer.id);
    },
    setHistory(historyData, { contractId = "", contractName = "" } = {}) {
      currentHistory = historyData || null;
      activeContractId = contractId || "";
      activeContractName = contractName || "";
      if (activeTab !== "history") {
        switchTab("history");
      } else {
        syncScopeChip();
        renderHistoryTable();
      }
      const hasGoods = Array.isArray(historyData?.goods) && historyData.goods.length > 0;
      const hasWorks = Array.isArray(historyData?.works) && historyData.works.length > 0;
      if (!hasGoods && hasWorks) {
        historySubTab = "works";
        renderHistoryTable();
      } else if (hasGoods && !hasWorks) {
        historySubTab = "goods";
        renderHistoryTable();
      }
    },
    setTab(tab) {
      switchTab(tab);
    },
    setBanner,
    setReturnLabel(label) {
      returnRepairBtn.textContent = label || "← Вернуться к заказ-наряду";
      returnRepairBtn.hidden = !label;
    },
    releaseLock,
    destroy() {
      releaseLock();
      closeAc();
      acMenu.remove();
    },
  };
}
