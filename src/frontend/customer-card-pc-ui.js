// ============================================================================
// Desktop PC 1C UI Kit Form for "Контрагент: Покупатель".
// Tabs: "Основное" (1C-faithful 2-column editable form) | "Товары и работы" | "Договоры".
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
  createContextMenu,
  createListNavCluster,
  createDataGridTable,
  openColumnOrderDialog,
  compareGridValues,
  createMoreMenuButton,
  createMoreMenuDeletionItem,
  createFormCloseButton,
  createToolbarSearch,
  createTableSectionTabs,
  createUiKitSelect,
  positionFloatingDropdown,
  attachPcListKeyboardNav,
  acquireDocumentLock,
  createDocumentLockBanner,
  applyDocumentLockState,
  loadVehicleSynonymsIndex,
  matchesVehicleSynonymQuery,
  attachRuPhoneMask,
  showDocPostingOverlay,
} from "./onec-ui-kit.js?v=dg-kit-31";
import { formatDocumentFullTitle } from "./customer-history-view.js?v=customers-6";

const CONTRACTS_COL_PREFS = "autoservice.customerContractsCols.v1";
const GOODS_COL_PREFS = "autoservice.customerGoodsCols.v1";
const WORKS_COL_PREFS = "autoservice.customerWorksCols.v1";

const OPF_FULL_FORMS = {
  АНО: "Автономная некоммерческая организация",
  АО: "Акционерное общество",
  АССОЦИАЦИЯ: "Ассоциация",
  ГАУ: "Государственное автономное учреждение",
  ГАУЗ: "Государственное автономное учреждение здравоохранения",
  ГБОУ: "Государственное бюджетное общеобразовательное учреждение",
  ГБУ: "Государственное бюджетное учреждение",
  ГБУЗ: "Государственное бюджетное учреждение здравоохранения",
  ГКУ: "Государственное казённое учреждение",
  ГСК: "Гаражно-строительный кооператив",
  ГУП: "Государственное унитарное предприятие",
  ЖСК: "Жилищно-строительный кооператив",
  ЗАО: "Закрытое акционерное общество",
  ИП: "Индивидуальный предприниматель",
  КФХ: "Крестьянское (фермерское) хозяйство",
  МАУ: "Муниципальное автономное учреждение",
  МБДОУ: "Муниципальное бюджетное дошкольное образовательное учреждение",
  МБОУ: "Муниципальное бюджетное общеобразовательное учреждение",
  МБУ: "Муниципальное бюджетное учреждение",
  МКУ: "Муниципальное казённое учреждение",
  МУП: "Муниципальное унитарное предприятие",
  НКО: "Некоммерческая организация",
  ОАО: "Открытое акционерное общество",
  ООО: "Общество с ограниченной ответственностью",
  ПАО: "Публичное акционерное общество",
  ПК: "Производственный кооператив",
  ПО: "Потребительское общество",
  "ПОЛНОЕ ТОВАРИЩЕСТВО": "Полное товарищество",
  РАЙПО: "Районное потребительское общество",
  СОЮЗ: "Союз",
  СПК: "Сельскохозяйственный производственный кооператив",
  ТСЖ: "Товарищество собственников жилья",
  ТСН: "Товарищество собственников недвижимости",
  ФОНД: "Фонд",
  ЧУ: "Частное учреждение",
};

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

function fullOpfName(abbr) {
  const key = String(abbr || "").trim().toUpperCase();
  return OPF_FULL_FORMS[key] || String(abbr || "").trim();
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
  onDeleteCustomer,
  onSaveContract,
  onDeleteContract,
  onAfterSaveAndClose,
}) {
  if (!mountEl) return null;

  const shell = node("div", undefined, "dg-shell dg-customer-card-form");

  // --- 1. Top Form Navigation & Close Bar ---
  const topTabsWrap = node("div", undefined, "dg-cust-form-tabs-bar");
  const navLeft = node("div", undefined, "dg-cust-form-tabs-bar__left");

  const returnRepairBtn = node("button", "← Вернуться к заказ-наряду", "dg-btn dg-btn--outline");
  returnRepairBtn.type = "button";
  returnRepairBtn.hidden = true;
  returnRepairBtn.addEventListener("click", () => onReturnToRepair?.());

  const backBtn = node("button", "← К списку", "dg-btn dg-btn--outline");
  backBtn.type = "button";
  backBtn.addEventListener("click", () => {
    if (contractMode) void requestCloseContract();
    else void requestClose();
  });

  const formTabsHost = node("div", undefined, "dg-cust-form-tabs-host");
  const contractTitlePill = node("span", "", "dg-cust-form-title-pill");
  contractTitlePill.hidden = true;
  navLeft.append(returnRepairBtn, backBtn, formTabsHost, contractTitlePill);

  const closeFormBtn = createFormCloseButton({
    id: "dg-cust-card-close",
    title: "Закрыть карточку покупателя",
    ariaLabel: "Закрыть карточку покупателя",
    onClick: () => {
      if (contractMode) void requestCloseContract();
      else void requestClose();
    },
  });
  topTabsWrap.append(navLeft, closeFormBtn);

  // --- 2. Command Toolbar ---
  const cmdToolbar = node("header", undefined, "dg-toolbar dg-cust-cmd-toolbar");
  const cmdLeft = node("div", undefined, "dg-toolbar__left");
  const cmdRight = node("div", undefined, "dg-toolbar__right");

  const saveAndCloseBtn = node("button", "Записать и закрыть", "dg-btn dg-btn--primary");
  saveAndCloseBtn.type = "button";
  saveAndCloseBtn.addEventListener("click", () => {
    if (contractMode) void handleSaveContract(true);
    else void handleSave(true);
  });

  const saveBtn = node("button", "Записать", "dg-btn dg-btn--outline");
  saveBtn.type = "button";
  saveBtn.addEventListener("click", () => {
    if (contractMode) void handleSaveContract(false);
    else void handleSave(false);
  });

  const createContractBtn = node("button", "Создать", "dg-btn dg-btn--primary");
  createContractBtn.type = "button";
  createContractBtn.id = "dg-cust-contract-create";
  createContractBtn.hidden = true;
  createContractBtn.addEventListener("click", () => openContractForm(null));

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
  backToContractsBtn.addEventListener("click", () => switchTab("contracts"));
  contractScopeBar.append(backToContractsBtn, contractScopeLabel, contractScopeClear);

  cmdLeft.append(saveAndCloseBtn, saveBtn, createContractBtn, contractScopeBar);

  const tableSearchCtrl = createToolbarSearch({
    id: "dg-cust-sub-search",
    placeholder: "Поиск…",
    ariaLabel: "Поиск по таблице",
    onInput: (val) => {
      if (!contractMode && activeTab === "contracts") {
        contractsSearchVal = val.trim();
        if (contractsSearchVal) {
          void loadVehicleSynonymsIndex().then((newlyLoaded) => {
            if (newlyLoaded && contractsSearchVal) renderContractsTable();
          });
        }
        renderContractsTable();
      } else if ((contractMode && contractSubTab === "history") || (!contractMode && activeTab === "history")) {
        historySearchVal = val.trim();
        if (historySearchVal) {
          void loadVehicleSynonymsIndex().then((newlyLoaded) => {
            if (newlyLoaded && historySearchVal) renderHistoryTable();
          });
        }
        renderHistoryTable();
      }
    },
    onClear: () => {
      if (!contractMode && activeTab === "contracts") {
        contractsSearchVal = "";
        renderContractsTable();
      } else if ((contractMode && contractSubTab === "history") || (!contractMode && activeTab === "history")) {
        historySearchVal = "";
        renderHistoryTable();
        onLoadHistory?.({ contractId: activeContractId, query: "" });
      }
    },
  });
  tableSearchCtrl.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && ((contractMode && contractSubTab === "history") || (!contractMode && activeTab === "history"))) {
      e.preventDefault();
      onLoadHistory?.({ contractId: activeContractId, query: tableSearchCtrl.input.value.trim() });
    }
  });
  tableSearchCtrl.el.hidden = true;

  const moreBtn = createMoreMenuButton({
    id: "dg-cust-card-more",
    onRefresh: () => {
      if ((contractMode && contractSubTab === "history") || (!contractMode && activeTab === "history")) {
        onRefreshHistory?.(activeContractId, historySearchVal);
      } else {
        onRefreshCard?.();
      }
    },
    items: () => {
      const list = [];
      if (!contractMode && activeTab === "contracts") {
        list.push({ label: "Изменить форму", icon: ICONS.columns, onClick: () => openContractsColDialog() });
      } else if ((contractMode && contractSubTab === "history") || (!contractMode && activeTab === "history")) {
        list.push({ label: "Изменить форму", icon: ICONS.columns, onClick: () => openHistoryColDialog() });
      }
      const authUser = window.aggregatorAuthState?.user;
      const canDeleteRef = !authUser || Boolean(authUser.isAdmin) || Boolean(!authUser.readOnly);
      if (canDeleteRef) {
        if (contractMode && !isNewContract && editingContractId) {
          const curContract = currentContracts.find((c) => c.id === editingContractId);
          if (curContract) {
            if (list.length) list.push({ divider: true });
            list.push(createMoreMenuDeletionItem({
              deletionMark: false,
              onClick: () => void handleDeleteContract(curContract),
            }));
          }
        } else if (!contractMode && !isNew && currentCustomer?.id && typeof onDeleteCustomer === "function") {
          if (list.length) list.push({ divider: true });
          list.push(createMoreMenuDeletionItem({
            deletionMark: false,
            onClick: () => void onDeleteCustomer(currentCustomer),
          }));
        }
      }
      return list;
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

  // --- 3. Tab Panels ---
  const mainPane = node("div", undefined, "dg-cust-pane dg-cust-pane--main");
  const contractsPane = node("div", undefined, "dg-cust-pane dg-cust-pane--table");
  contractsPane.hidden = true;
  const contractPane = node("div", undefined, "dg-cust-pane dg-cust-pane--main dg-contract-pane");
  contractPane.hidden = true;
  const historyPane = node("div", undefined, "dg-cust-pane dg-cust-pane--table");
  historyPane.hidden = true;

  // --- 3a. "Основное" Tab Content (Clean 1C 2-Column Sheet) ---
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
  const sheet = node("div", undefined, "dg-cust-sheet");
  const colLeft = node("div", undefined, "dg-cust-col dg-cust-col--left");
  const colRight = node("div", undefined, "dg-cust-col dg-cust-col--right");

  const makeSection = (title) => {
    const sec = node("section", undefined, "dg-cust-sec");
    sec.append(node("h3", title, "dg-cust-sec__title"));
    const body = node("div", undefined, "dg-cust-sec__body");
    sec.append(body);
    return { sec, body };
  };

  const makeRow = (labelText, controlEl, extraClass = "") => {
    const row = node("div", undefined, `dg-cust-row${extraClass ? ` ${extraClass}` : ""}`);
    const lbl = node("label", labelText ? `${labelText}:` : "", "dg-cust-row__label");
    const ctrl = node("div", undefined, "dg-cust-row__ctrl");
    ctrl.append(controlEl);
    row.append(lbl, ctrl);
    return row;
  };

  // Lazy-loaded form options (OPF & Organizations)
  let formOptionsLoaded = false;
  let formOptionsLoading = null;
  let opfOptions = [];
  let orgOptions = [];

  const ensureFormOptions = async () => {
    if (formOptionsLoaded) return;
    if (formOptionsLoading) return formOptionsLoading;
    formOptionsLoading = fetch("/api/customers/form-options", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        formOptionsLoaded = true;
        opfOptions = Array.isArray(data.opfOptions) ? data.opfOptions : [];
        orgOptions = Array.isArray(data.organizationOptions) ? data.organizationOptions : [];
        syncSelectOptions();
      })
      .catch(() => {})
      .finally(() => { formOptionsLoading = null; });
    return formOptionsLoading;
  };

  // Controls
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
      if (val === "legal") void ensureFormOptions();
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
  const kindAndRolesRow = node("div", undefined, "dg-cust-kind-roles");
  kindAndRolesRow.append(kindSelect.el, chkBuyer.lbl, chkSupplier.lbl, chkOther.lbl);

  const opfSelect = createUiKitSelect({
    ariaLabel: "ОПФ",
    options: [{ value: "", label: "— Выберите ОПФ —" }],
    value: "",
    onBeforeOpen: () => { void ensureFormOptions(); },
    onChange: (val) => {
      draft.opfId = val;
      const found = opfOptions.find((o) => o.id === val);
      draft.opf = found?.name || "";
      markDirty();
      autoFillLegalNames();
      syncRequiredMarks();
    },
  });

  const priorityOrgSelect = createUiKitSelect({
    ariaLabel: "Приоритетная организация",
    options: [{ value: "", label: "— Не указана —" }],
    value: "",
    onBeforeOpen: () => { void ensureFormOptions(); },
    onChange: (val) => {
      draft.priorityOrganizationId = val;
      const found = orgOptions.find((o) => o.id === val);
      draft.priorityOrganizationName = found?.name || "";
      markDirty();
    },
  });

  const syncSelectOptions = () => {
    const opfOpts = [{ value: "", label: "— Выберите ОПФ —" }, ...opfOptions.map((o) => ({ value: o.id, label: o.name }))];
    if (draft.opfId && !opfOptions.some((o) => o.id === draft.opfId) && draft.opf) {
      opfOpts.push({ value: draft.opfId, label: draft.opf });
    }
    opfSelect.setOptions(opfOpts);
    opfSelect.setValue(draft.opfId || "");

    const orgOpts = [{ value: "", label: "— Не указана —" }, ...orgOptions.map((o) => ({ value: o.id, label: o.name }))];
    if (draft.priorityOrganizationId && !orgOptions.some((o) => o.id === draft.priorityOrganizationId) && draft.priorityOrganizationName) {
      orgOpts.push({ value: draft.priorityOrganizationId, label: draft.priorityOrganizationName });
    }
    priorityOrgSelect.setOptions(orgOpts);
    priorityOrgSelect.setValue(draft.priorityOrganizationId || "");

    const cOrgOpts = [{ value: "", label: "— Не указана —" }, ...orgOptions.map((o) => ({ value: o.id, label: o.name }))];
    if (contractDraft.organizationId && !orgOptions.some((o) => o.id === contractDraft.organizationId) && contractDraft.organizationName) {
      cOrgOpts.push({ value: contractDraft.organizationId, label: contractDraft.organizationName });
    }
    cOrgSelect.setOptions(cOrgOpts);
    cOrgSelect.setValue(contractDraft.organizationId || "");
  };

  const makeInput = (key, { placeholder = "", type = "text", maxLength = 300, upper = false, onInputExtra = null } = {}) => {
    const inp = document.createElement("input");
    inp.type = type;
    inp.className = "dg-cust-input";
    inp.placeholder = placeholder;
    inp.maxLength = maxLength;
    inp.autocomplete = "off";
    inp.addEventListener("input", () => {
      if (upper) {
        const pos = inp.selectionStart;
        inp.value = inp.value.toUpperCase();
        if (pos !== null) inp.setSelectionRange(pos, pos);
      }
      draft[key] = inp.value;
      markDirty();
      onInputExtra?.(inp.value);
      syncRequiredMarks();
    });
    return inp;
  };

  const autoFillLegalNames = () => {
    if (draft.clientKind !== "legal") return;
    const opfText = (draft.opf || "").trim();
    const orgText = (draft.orgName || "").trim();
    if (!opfText || !orgText) return;
    draft.fullName = `${fullOpfName(opfText)} «${orgText}»`;
    draft.name = `«${orgText}» ${opfText}`;
    fullNameArea.value = draft.fullName;
    nameInput.value = draft.name;
  };

  const autoFillIndividualNames = () => {
    if (draft.clientKind !== "individual") return;
    const brand = (draft.vehicleBrand || "").trim();
    const model = (draft.vehicleModel || "").trim();
    const plate = (draft.plate || "").trim();
    if (!brand || !model) return;
    const autoName = [brand, model].filter(Boolean).join(" ") + (plate ? ` | ${plate}` : "");
    draft.fullName = autoName;
    draft.name = autoName;
    fullNameArea.value = autoName;
    nameInput.value = autoName;
  };

  const orgNameInput = makeInput("orgName", {
    placeholder: "Название организации без кавычек",
    maxLength: 300,
    onInputExtra: () => autoFillLegalNames(),
  });

  const fullNameArea = document.createElement("textarea");
  fullNameArea.className = "dg-cust-input dg-cust-input--fullname";
  fullNameArea.rows = 2;
  fullNameArea.maxLength = 500;
  fullNameArea.placeholder = "Юридическое название контрагента (для печатных форм)";
  fullNameArea.addEventListener("input", () => {
    draft.fullName = fullNameArea.value;
    markDirty();
    syncRequiredMarks();
  });

  const nameInput = makeInput("name", { placeholder: "Наименование в программе", maxLength: 300 });
  const innInput = makeInput("inn", { placeholder: "ИНН", maxLength: 32 });
  const kppInput = makeInput("kpp", { placeholder: "КПП", maxLength: 32 });
  const innKppRow = node("div", undefined, "dg-cust-inline-pair");
  innKppRow.append(innInput, kppInput);

  // Vehicle fields (ONLY for Физическое лицо, matching 1C!)
  const brandInput = makeInput("vehicleBrand", { placeholder: "Выберите или введите марку", maxLength: 150 });
  const modelInput = makeInput("vehicleModel", { placeholder: "Выберите или введите модель", maxLength: 200 });
  const yearInput = makeInput("vehicleYear", { placeholder: "0", type: "number", maxLength: 4 });
  yearInput.min = "0";
  yearInput.max = "2100";
  yearInput.classList.add("dg-cust-input--year");
  const plateInput = makeInput("plate", {
    placeholder: "Например, Р891СР163",
    maxLength: 50,
    upper: true,
    onInputExtra: () => autoFillIndividualNames(),
  });
  const vinInput = makeInput("vin", { placeholder: "17-значный VIN", maxLength: 100, upper: true });

  const modelYearWrap = node("div", undefined, "dg-cust-model-year");
  modelYearWrap.append(modelInput, node("span", "Год:", "dg-cust-inline-lbl"), yearInput);

  // Shared floating autocomplete dropdown for Brand & Model (from АС_Автомобили)
  const acMenu = node("div", undefined, "dg-dropdown__menu dg-cust-ac-menu");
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
  const openVehicleAc = (kind, anchorEl, immediate = false, hooks = null) => {
    clearTimeout(acTimer);
    acTarget = { kind, anchorEl };
    const getBrandId = hooks?.getBrandId || (() => draft.vehicleBrandId);
    const onPick = hooks?.onPick || ((opt) => {
      if (kind === "brand") {
        draft.vehicleBrandId = opt.id;
        draft.vehicleBrand = opt.name;
        brandInput.value = opt.name;
        draft.vehicleModelId = "";
        draft.vehicleModel = "";
        modelInput.value = "";
      } else {
        draft.vehicleModelId = opt.id;
        draft.vehicleModel = opt.name;
        modelInput.value = opt.name;
      }
      markDirty();
      autoFillIndividualNames();
      syncRequiredMarks();
    });
    const run = async () => {
      acAbort?.abort();
      const ctrl = new AbortController();
      acAbort = ctrl;
      const params = new URLSearchParams({ kind, query: anchorEl.value.trim() });
      const bId = getBrandId();
      if (kind === "model" && bId) params.set("brandId", bId);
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
          const b = node("button", opt.name, "dg-dropdown__item");
          b.type = "button";
          b.addEventListener("mousedown", (ev) => {
            ev.preventDefault();
            onPick(opt);
            closeAc();
          });
          frag.append(b);
        }
        acMenu.replaceChildren(frag);
        acMenu.hidden = false;
        positionFloatingDropdown(acMenu, anchorEl, { minWidth: anchorEl.getBoundingClientRect().width });
      } catch { /* ignore abort */ }
    };
    if (immediate) void run();
    else acTimer = setTimeout(run, 140);
  };
  brandInput.addEventListener("input", () => {
    draft.vehicleBrandId = "";
    openVehicleAc("brand", brandInput);
  });
  brandInput.addEventListener("focus", () => openVehicleAc("brand", brandInput, true));
  brandInput.addEventListener("blur", () => setTimeout(closeAc, 160));
  modelInput.addEventListener("input", () => {
    draft.vehicleModelId = "";
    if (draft.vehicleBrandId) openVehicleAc("model", modelInput);
  });
  modelInput.addEventListener("focus", () => {
    if (draft.vehicleBrandId) openVehicleAc("model", modelInput, true);
  });
  modelInput.addEventListener("blur", () => setTimeout(closeAc, 160));

  // Phone & Contacts
  const phoneInput = makeInput("phone", { placeholder: "8 (999) 123-45-67", type: "tel", maxLength: 100 });
  attachRuPhoneMask(phoneInput);
  const phoneNoteInput = makeInput("phoneNote", { placeholder: "Примечание", maxLength: 200 });
  const phoneRowWrap = node("div", undefined, "dg-cust-inline-pair");
  phoneRowWrap.append(phoneInput, phoneNoteInput);
  const contactsListEl = node("div", undefined, "dg-cust-contacts-list");

  // Details (Right column)
  const commentArea = document.createElement("textarea");
  commentArea.className = "dg-cust-input dg-cust-textarea";
  commentArea.rows = 4;
  commentArea.maxLength = 1000;
  commentArea.placeholder = "Любая дополнительная информация";
  commentArea.addEventListener("input", () => {
    draft.comment = commentArea.value;
    markDirty();
  });
  const responsibleVal = node("div", "—", "dg-cust-readonly-val");
  const createdVal = node("div", "—", "dg-cust-readonly-val dg-num");

  // Assemble Left Column
  const secAbout = makeSection("О контрагенте");
  const rowOpf = makeRow("ОПФ", opfSelect.el);
  const rowOrgName = makeRow("Название", orgNameInput);
  const rowFullName = makeRow("", fullNameArea, "dg-cust-row--nolabel");
  const rowInProgram = makeRow("В программе", nameInput);
  const rowLegalData = makeRow("Юр. данные", innKppRow);
  secAbout.body.append(kindAndRolesRow, rowOpf, rowOrgName, rowFullName, rowInProgram, rowLegalData);

  const secVehicle = makeSection("Автомобиль");
  secVehicle.body.append(
    makeRow("Марка", brandInput),
    makeRow("Модель", modelYearWrap),
    makeRow("Гос. номер", plateInput),
    makeRow("VIN", vinInput),
  );

  const secAddresses = makeSection("Адреса, телефоны");
  secAddresses.body.append(makeRow("Телефон", phoneRowWrap));

  const secContacts = makeSection("Контакты");
  secContacts.body.append(contactsListEl);

  colLeft.append(secAbout.sec, secVehicle.sec, secAddresses.sec, secContacts.sec);

  // Assemble Right Column
  const secSales = makeSection("Продажи");
  secSales.body.append(makeRow("Приоритетная организация", priorityOrgSelect.el, "dg-cust-row--wide-label"));

  const secDetails = makeSection("Детали");
  secDetails.body.append(
    makeRow("Заметки", commentArea),
    makeRow("Ответственный", responsibleVal),
    makeRow("Дата создания", createdVal),
  );

  colRight.append(secSales.sec, secDetails.sec);

  sheet.append(colLeft, colRight);
  formScroll.append(sheet);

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

  // --- 3b. "Договоры" Tab Content ---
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

  // --- 3b-2. Contract Form Pane ("Договор" — 1C 2-Column Sheet) ---
  const cFormScroll = node("div", undefined, "dg-cust-form-scroll");
  const cSheet = node("div", undefined, "dg-cust-sheet");
  const cColLeft = node("div", undefined, "dg-cust-col dg-cust-col--left");
  const cColRight = node("div", undefined, "dg-cust-col dg-cust-col--right");

  const makeContractInput = (key, { placeholder = "", type = "text", maxLength = 300, upper = false, onInputExtra = null } = {}) => {
    const inp = document.createElement("input");
    inp.type = type;
    inp.className = "dg-cust-input";
    inp.placeholder = placeholder;
    inp.maxLength = maxLength;
    inp.autocomplete = "off";
    inp.addEventListener("input", () => {
      if (upper) {
        const pos = inp.selectionStart;
        inp.value = inp.value.toUpperCase();
        if (pos !== null) inp.setSelectionRange(pos, pos);
      }
      contractDraft[key] = inp.value;
      markContractDirty();
      onInputExtra?.(inp.value);
      syncContractRequiredMarks();
    });
    return inp;
  };

  const autoFillContractName = () => {
    const brand = (contractDraft.vehicleBrand || "").trim();
    const model = (contractDraft.vehicleModel || "").trim();
    const plate = (contractDraft.plate || "").trim();
    if (!brand || !model) return;
    const autoName = [brand, model].filter(Boolean).join(" ") + (plate ? ` | ${plate}` : "");
    contractDraft.name = autoName;
    cNameInput.value = autoName;
    syncContractRequiredMarks();
  };

  const cCustomerWrap = node("div");
  const cCustomerVal = node("div", "—", "dg-cust-readonly-val");
  const cCustomerRoleCap = node("div", "Покупатель", "dg-cust-subcaption");
  cCustomerWrap.append(cCustomerVal, cCustomerRoleCap);

  const cBrandInput = makeContractInput("vehicleBrand", { placeholder: "Выберите или введите марку", maxLength: 150 });
  const cModelInput = makeContractInput("vehicleModel", { placeholder: "Выберите или введите модель", maxLength: 200 });
  const cYearInput = makeContractInput("vehicleYear", { placeholder: "0", type: "number", maxLength: 4 });
  cYearInput.min = "0";
  cYearInput.max = "2100";
  cYearInput.classList.add("dg-cust-input--year");
  const cPlateInput = makeContractInput("plate", {
    placeholder: "Например, Р191АО797",
    maxLength: 50,
    upper: true,
    onInputExtra: () => autoFillContractName(),
  });
  const cVinInput = makeContractInput("vin", { placeholder: "17-значный VIN", maxLength: 100, upper: true });

  const cModelYearWrap = node("div", undefined, "dg-cust-model-year");
  cModelYearWrap.append(cModelInput, node("span", "Год:", "dg-cust-inline-lbl"), cYearInput);

  const contractVehicleAcHooks = (kind) => ({
    getBrandId: () => contractDraft.vehicleBrandId,
    onPick: (opt) => {
      if (kind === "brand") {
        contractDraft.vehicleBrandId = opt.id;
        contractDraft.vehicleBrand = opt.name;
        cBrandInput.value = opt.name;
        contractDraft.vehicleModelId = "";
        contractDraft.vehicleModel = "";
        cModelInput.value = "";
      } else {
        contractDraft.vehicleModelId = opt.id;
        contractDraft.vehicleModel = opt.name;
        cModelInput.value = opt.name;
      }
      markContractDirty();
      autoFillContractName();
    },
  });
  cBrandInput.addEventListener("input", () => {
    contractDraft.vehicleBrandId = "";
    openVehicleAc("brand", cBrandInput, false, contractVehicleAcHooks("brand"));
  });
  cBrandInput.addEventListener("focus", () => openVehicleAc("brand", cBrandInput, true, contractVehicleAcHooks("brand")));
  cBrandInput.addEventListener("blur", () => setTimeout(closeAc, 160));
  cModelInput.addEventListener("input", () => {
    contractDraft.vehicleModelId = "";
    if (contractDraft.vehicleBrandId) openVehicleAc("model", cModelInput, false, contractVehicleAcHooks("model"));
  });
  cModelInput.addEventListener("focus", () => {
    if (contractDraft.vehicleBrandId) openVehicleAc("model", cModelInput, true, contractVehicleAcHooks("model"));
  });
  cModelInput.addEventListener("blur", () => setTimeout(closeAc, 160));

  const cNameInput = makeContractInput("name", { placeholder: "Наименование договора", maxLength: 300 });
  const cOrgSelect = createUiKitSelect({
    ariaLabel: "Организация договора",
    options: [{ value: "", label: "— Не указана —" }],
    value: "",
    onBeforeOpen: () => { void ensureFormOptions(); },
    onChange: (val) => {
      contractDraft.organizationId = val;
      const found = orgOptions.find((o) => o.id === val);
      contractDraft.organizationName = found?.name || "";
      markContractDirty();
    },
  });

  const cSignedLbl = node("label", undefined, "dg-cust-inline-check");
  const cSignedChk = document.createElement("input");
  cSignedChk.type = "checkbox";
  cSignedChk.id = "dg-contract-signed-chk";
  cSignedChk.addEventListener("change", () => {
    contractDraft.signed = cSignedChk.checked;
    markContractDirty();
  });
  cSignedLbl.append(cSignedChk);

  const cCommentArea = document.createElement("textarea");
  cCommentArea.className = "dg-cust-input dg-cust-textarea";
  cCommentArea.rows = 4;
  cCommentArea.maxLength = 500;
  cCommentArea.placeholder = "Комментарий к договору";
  cCommentArea.addEventListener("input", () => {
    contractDraft.comment = cCommentArea.value;
    markContractDirty();
  });
  const cResponsibleVal = node("div", "—", "dg-cust-readonly-val");
  const cCreatedVal = node("div", "—", "dg-cust-readonly-val dg-num");

  const cSecMain = makeSection("Основные");
  cSecMain.body.append(makeRow("Контрагент", cCustomerWrap));

  const cSecVehicle = makeSection("Автомобиль");
  cSecVehicle.body.append(
    makeRow("Марка", cBrandInput),
    makeRow("Модель", cModelYearWrap),
    makeRow("Гос. номер", cPlateInput),
    makeRow("VIN", cVinInput),
  );
  cColLeft.append(cSecMain.sec, cSecVehicle.sec);

  const cSecView = makeSection("Представление");
  cSecView.body.append(
    makeRow("Наименование", cNameInput),
    makeRow("Организация", cOrgSelect.el),
    makeRow("Договор подписан", cSignedLbl),
  );

  const cSecComment = makeSection("Комментарий");
  cSecComment.body.append(
    makeRow("", cCommentArea, "dg-cust-row--nolabel"),
    makeRow("Ответственный", cResponsibleVal),
    makeRow("Дата создания", cCreatedVal),
  );
  cColRight.append(cSecView.sec, cSecComment.sec);

  cSheet.append(cColLeft, cColRight);
  cFormScroll.append(cSheet);

  const cFooter = node("footer", undefined, "dg-footer");
  const cFooterLeft = node("div", undefined, "dg-footer__left");
  const cDirtyMeta = node("span", "", "dg-footer__meta");
  cFooterLeft.append(cDirtyMeta);
  const cFooterRight = node("div", undefined, "dg-footer__right");
  const cInactiveLabel = node("label", undefined, "dg-cust-inline-check dg-cust-inactive-check");
  const cInactiveChk = document.createElement("input");
  cInactiveChk.type = "checkbox";
  cInactiveChk.id = "dg-contract-inactive-chk";
  cInactiveChk.addEventListener("change", () => {
    contractDraft.inactive = cInactiveChk.checked;
    markContractDirty();
  });
  cInactiveLabel.append(cInactiveChk, node("span", "Недействителен"));
  cFooterRight.append(cInactiveLabel);
  cFooter.append(cFooterLeft, cFooterRight);
  contractPane.append(cFormScroll, cFooter);

  // --- 3c. "Товары и работы" Tab Content ---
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

  shell.append(topTabsWrap, cmdToolbar, lockBannerHost, banner, mainPane, contractsPane, contractPane, historyPane);
  mountEl.replaceChildren(shell);

  // --- 4. Internal State ---
  let activeTab = "main";
  let contractOpen = false;
  let contractMode = false;
  let contractSubTab = "main"; // "main" | "history"
  let isNewContract = false;
  let editingContractId = "";
  let contractDirty = false;
  let contractDraft = {};
  let historySubTab = "goods";

  const notifyTabsChanged = () => {
    window.dispatchEvent(new CustomEvent("aggregator:customers-tabs-changed"));
  };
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
      opfId: c?.opfId || "",
      opf: c?.opf || "",
      orgName: c?.orgName || "",
      priorityOrganizationId: c?.priorityOrganizationId || "",
      priorityOrganizationName: c?.priorityOrganizationName || "",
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

  const markContractDirty = () => {
    contractDirty = true;
    cDirtyMeta.textContent = "Есть несохранённые изменения";
  };

  const syncContractRequiredMarks = () => {
    cNameInput.classList.toggle("dg-required-empty", !String(contractDraft.name || "").trim());
  };

  const resetContractDraft = (c) => {
    contractDraft = {
      id: c?.id || "",
      name: c?.name || "",
      organizationId: c?.organizationId || (!c ? (currentCustomer?.priorityOrganizationId || "") : ""),
      organizationName: c?.organizationName || (!c ? (currentCustomer?.priorityOrganizationName || "") : ""),
      signed: Boolean(c?.signed),
      inactive: Boolean(c?.inactive),
      plate: c?.plate || "",
      vin: c?.vin || "",
      vehicleBrandId: c?.vehicleBrandId || "",
      vehicleBrand: c?.vehicleBrand || "",
      vehicleModelId: c?.vehicleModelId || "",
      vehicleModel: c?.vehicleModel || "",
      vehicleYear: c?.vehicleYear ? String(c.vehicleYear) : "",
      comment: c?.comment || "",
      createdDate: c?.createdDate || null,
    };
    contractDirty = false;
    cDirtyMeta.textContent = isNewContract ? "Новый договор" : "";
  };

  const paintContractForm = () => {
    cCustomerVal.textContent = currentCustomer?.name || "—";
    cBrandInput.value = contractDraft.vehicleBrand;
    cModelInput.value = contractDraft.vehicleModel;
    cYearInput.value = contractDraft.vehicleYear;
    cPlateInput.value = contractDraft.plate;
    cVinInput.value = contractDraft.vin;
    cNameInput.value = contractDraft.name;
    cSignedChk.checked = Boolean(contractDraft.signed);
    cCommentArea.value = contractDraft.comment;
    cResponsibleVal.textContent = currentCustomer?.responsibleName || "—";
    cCreatedVal.textContent = contractDraft.createdDate ? formatShortDate(contractDraft.createdDate) : "—";
    cInactiveChk.checked = Boolean(contractDraft.inactive);
    syncSelectOptions();
    syncContractRequiredMarks();
    void ensureFormOptions();
  };

  const setBanner = (msg, tone = "info") => {
    banner.textContent = msg || "";
    banner.dataset.tone = tone;
    banner.hidden = !msg;
  };

  const syncRequiredMarks = () => {
    const isLegal = draft.clientKind === "legal";
    const isIndiv = draft.clientKind === "individual";
    opfSelect.trigger.classList.toggle("dg-required-empty", isLegal && !draft.opfId);
    orgNameInput.classList.toggle("dg-required-empty", isLegal && !draft.orgName.trim());
    nameInput.classList.toggle("dg-required-empty", !draft.name.trim());
    brandInput.classList.toggle("dg-required-empty", isIndiv && !draft.vehicleBrand.trim());
    modelInput.classList.toggle("dg-required-empty", isIndiv && !draft.vehicleModel.trim());
    vinInput.classList.toggle("dg-required-empty", isIndiv && !draft.vin.trim());
  };

  const syncKindVisibility = () => {
    const isLegal = draft.clientKind === "legal";
    const isIndiv = draft.clientKind === "individual";
    rowOpf.hidden = !isLegal;
    rowOrgName.hidden = !isLegal;
    rowLegalData.hidden = isIndiv;
    secSales.sec.hidden = !isLegal;
    secVehicle.sec.hidden = !isIndiv;
    syncRequiredMarks();
  };

  const syncScopeChip = () => {
    const show = !contractMode && activeTab === "history" && Boolean(activeContractId);
    contractScopeBar.hidden = !show;
    contractScopeLabel.textContent = activeContractName ? `Договор: ${activeContractName}` : "По договору";
  };

  const renderFormTabs = () => {
    if (contractMode) {
      backBtn.textContent = "← К договорам";
      closeFormBtn.title = "Закрыть договор";
      closeFormBtn.setAttribute("aria-label", "Закрыть договор");
      const titleText = isNewContract
        ? "Новый договор"
        : `${contractDraft.name || "Договор"} (Договор)`;
      contractTitlePill.textContent = titleText;
      contractTitlePill.hidden = false;
      const tabs = createTableSectionTabs([
        {
          id: "contract-main",
          label: "Основное",
          active: contractSubTab === "main",
          onClick: () => switchContractSubTab("main"),
        },
        {
          id: "contract-history",
          label: "Товары и работы",
          active: contractSubTab === "history",
          disabled: isNewContract,
          onClick: () => {
            if (isNewContract) return;
            switchContractSubTab("history");
            onLoadHistory?.({ contractId: editingContractId, query: historySearchVal });
          },
        },
      ]);
      formTabsHost.replaceChildren(tabs.el || tabs);
      return;
    }

    backBtn.textContent = "← К списку";
    closeFormBtn.title = "Закрыть карточку покупателя";
    closeFormBtn.setAttribute("aria-label", "Закрыть карточку покупателя");
    contractTitlePill.hidden = true;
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

  const switchContractSubTab = (nextSubTab) => {
    contractSubTab = nextSubTab;
    mainPane.hidden = true;
    contractsPane.hidden = true;
    contractPane.hidden = contractSubTab !== "main";
    historyPane.hidden = contractSubTab !== "history";

    saveAndCloseBtn.hidden = contractSubTab !== "main";
    saveBtn.hidden = contractSubTab !== "main";
    createContractBtn.hidden = true;
    tableSearchCtrl.el.hidden = contractSubTab !== "history";
    if (contractSubTab === "history") {
      activeContractId = editingContractId;
      activeContractName = contractDraft.name || "";
      tableSearchCtrl.input.placeholder = "Поиск по товарам, артикулу, работам, документу…";
      tableSearchCtrl.setValue(historySearchVal);
      renderHistoryTable();
    }
    syncScopeChip();
    renderFormTabs();
  };

  const openContractForm = (contract) => {
    contractOpen = true;
    contractMode = true;
    isNewContract = !contract?.id;
    editingContractId = contract?.id || "";
    activeContractId = editingContractId;
    activeContractName = contract?.name || "";
    setBanner("");
    resetContractDraft(contract || null);
    paintContractForm();
    switchContractSubTab("main");
    notifyTabsChanged();
    if (isNewContract) requestAnimationFrame(() => cBrandInput.focus());
  };

  const requestCloseContract = async () => {
    if (contractDirty) {
      const ok = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: "В договоре есть несохранённые изменения. Закрыть без сохранения?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Отмена",
        danger: true,
      });
      if (!ok) return;
    }
    contractOpen = false;
    contractMode = false;
    contractDirty = false;
    isNewContract = false;
    editingContractId = "";
    activeContractId = "";
    activeContractName = "";
    setBanner("");
    switchTab("contracts");
    notifyTabsChanged();
  };

  const switchTab = (nextTab) => {
    contractMode = false;
    activeTab = nextTab;
    mainPane.hidden = activeTab !== "main";
    contractsPane.hidden = activeTab !== "contracts";
    contractPane.hidden = true;
    historyPane.hidden = activeTab !== "history";

    saveAndCloseBtn.hidden = activeTab !== "main";
    saveBtn.hidden = activeTab !== "main";
    createContractBtn.hidden = activeTab !== "contracts" || isNewCustomer;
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
    notifyTabsChanged();
  };

  const paintMainForm = () => {
    const c = currentCustomer;
    kindSelect.setValue(draft.clientKind);
    chkBuyer.chk.checked = Boolean(draft.isBuyer);
    chkSupplier.chk.checked = Boolean(draft.isSupplier);
    chkOther.chk.checked = Boolean(draft.isOther);
    orgNameInput.value = draft.orgName;
    fullNameArea.value = draft.fullName;
    nameInput.value = draft.name;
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

    syncSelectOptions();
    if (draft.clientKind === "legal") void ensureFormOptions();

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

  // --- 5. Contracts Table ("Договоры") ---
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

  const contractsCtxMenu = createContextMenu();
  document.body.append(contractsCtxMenu.el);

  const handleDeleteContract = async (contract) => {
    if (!contract?.id || !currentCustomer?.id) return;
    const ok = await dgConfirmDialog({
      title: "Пометить на удаление",
      text: `Пометить договор «${contract.name || "—"}» на удаление в 1С?`,
      confirmLabel: "Пометить на удаление",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!ok) return;
    try {
      await onDeleteContract?.({ customerId: currentCustomer.id, contract });
      currentContracts = currentContracts.filter((c) => c.id !== contract.id);
      if (editingContractId === contract.id) {
        contractOpen = false;
        contractMode = false;
        contractDirty = false;
        isNewContract = false;
        editingContractId = "";
      }
      if (contractsSelectedId === contract.id) contractsSelectedId = "";
      renderFormTabs();
      renderContractsTable();
      notifyTabsChanged();
    } catch (err) {
      setBanner(err?.message || "Не удалось пометить договор на удаление.", "error");
    }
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
    const q = contractsSearchVal.trim();
    let rows = currentContracts.filter((c) => {
      if (!q) return true;
      return matchesVehicleSynonymQuery(
        `${c.name || ""} ${c.organizationName || ""} ${c.plate || ""} ${c.vin || ""} ${c.comment || ""}`,
        q,
      );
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
      if (found) openContractForm(found);
    });
    grid.tbody.addEventListener("contextmenu", (e) => {
      const tr = e.target.closest("tr[data-contract-id]");
      if (!tr) return;
      e.preventDefault();
      const id = tr.dataset.contractId || "";
      contractsSelectedId = id;
      syncContractsSel();
      const found = contractsVisible.find((c) => c.id === id);
      if (!found) return;
      contractsCtxMenu.open(e, [
        { label: "Открыть договор", icon: ICONS.edit, kbd: "Enter", run: () => openContractForm(found) },
        { label: "Товары и работы", icon: ICONS.box, run: () => openContractHistory(found) },
        { type: "separator" },
        { label: "Пометить на удаление", icon: ICONS.trash, kbd: "Del", danger: true, run: () => { void handleDeleteContract(found); } },
      ]);
    });
    contractsTableHost.replaceChildren(grid.tableEl);

    if (contractsSelectedId && !contractsRowMap.has(contractsSelectedId)) contractsSelectedId = "";
    if (!contractsSelectedId && contractsVisible.length) contractsSelectedId = contractsVisible[0].id;
    syncContractsSel();
    contractsCountMeta.textContent = `Всего: ${contractsVisible.length}`;
  };

  // --- 6. History Table ("Товары и работы") ---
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
    const q = historySearchVal.trim();
    let rows = sourceRows.filter((r) => {
      if (!q) return true;
      return matchesVehicleSynonymQuery(
        `${r.name || ""} ${r.article || ""} ${r.performer || ""} ${r.documentNumber || ""} ${r.contractName || ""}`,
        q,
      );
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

  // --- 7. Save, Close & Lock ---
  let lockSeq = 0;
  const releaseLock = () => {
    closeAc();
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
    if (draft.clientKind === "legal") {
      autoFillLegalNames();
      if (!draft.opfId) {
        setBanner("Выберите «ОПФ» для юридического лица.", "error");
        opfSelect.trigger.focus();
        return;
      }
      if (!draft.orgName.trim()) {
        setBanner("Заполните поле «Название» для юридического лица.", "error");
        orgNameInput.focus();
        return;
      }
    }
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
    const postingOverlay = showDocPostingOverlay(shell, {
      title: isNewCustomer ? "Создание покупателя" : "Запись покупателя",
      subtitle: "Сохранение данных в 1С…",
    });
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
          opfId: draft.opfId || "",
          orgName: draft.orgName.trim(),
          priorityOrganizationId: draft.priorityOrganizationId || "",
          inn: draft.inn.trim(),
          kpp: draft.kpp.trim(),
          plate: draft.plate.trim().toUpperCase(),
          vin: draft.vin.trim().toUpperCase(),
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
        postingOverlay.close();
        releaseLock();
        if (typeof onAfterSaveAndClose === "function" && saved?.customer && onAfterSaveAndClose(saved) === true) {
          return;
        }
        onBackToList?.();
      }
    } catch (err) {
      setBanner(err?.message || "Не удалось сохранить покупателя.", "error");
    } finally {
      postingOverlay.close();
      saving = false;
      saveBtn.disabled = false;
      saveAndCloseBtn.disabled = false;
    }
  };

  const handleSaveContract = async (closeAfter = false) => {
    if (saving || !currentCustomer?.id) return;
    const name = String(contractDraft.name || "").trim();
    if (!name) {
      setBanner("Заполните наименование договора.", "error");
      cNameInput.focus();
      return;
    }
    saving = true;
    saveBtn.disabled = true;
    saveAndCloseBtn.disabled = true;
    setBanner("Сохранение договора в 1С…", "info");
    const postingOverlay = showDocPostingOverlay(shell, {
      title: isNewContract ? "Создание договора" : "Запись договора",
      subtitle: "Сохранение договора в 1С…",
    });
    try {
      const saved = await onSaveContract?.({
        customerId: currentCustomer.id,
        contractId: isNewContract ? "" : editingContractId,
        payload: {
          name,
          organizationId: contractDraft.organizationId || "",
          signed: Boolean(contractDraft.signed),
          inactive: Boolean(contractDraft.inactive),
          plate: String(contractDraft.plate || "").trim().toUpperCase(),
          vin: String(contractDraft.vin || "").trim().toUpperCase(),
          vehicleBrandId: contractDraft.vehicleBrandId || "",
          vehicleModelId: contractDraft.vehicleModelId || "",
          vehicleYear: contractDraft.vehicleYear ? Number(contractDraft.vehicleYear) : 0,
          comment: String(contractDraft.comment || "").trim(),
        },
      });
      if (saved?.customer) {
        currentCustomer = saved.customer;
        currentContracts = Array.isArray(saved.contracts) ? saved.contracts : currentContracts;
      }
      const savedContractId = saved?.contractId || editingContractId;
      const refreshed = currentContracts.find((c) => c.id === savedContractId) || null;
      isNewContract = false;
      editingContractId = savedContractId;
      activeContractId = savedContractId;
      contractsSelectedId = savedContractId;
      if (refreshed) {
        resetContractDraft(refreshed);
        paintContractForm();
      } else {
        contractDirty = false;
        cDirtyMeta.textContent = "Сохранено";
      }
      setBanner("", "info");
      renderFormTabs();
      if (closeAfter) {
        contractOpen = false;
        contractMode = false;
        switchTab("contracts");
      }
      notifyTabsChanged();
    } catch (err) {
      setBanner(err?.message || "Не удалось сохранить договор.", "error");
    } finally {
      postingOverlay.close();
      saving = false;
      saveBtn.disabled = false;
      saveAndCloseBtn.disabled = false;
    }
  };

  const requestClose = async () => {
    if (dirty || contractDirty) {
      const ok = await dgConfirmDialog({
        title: "Несохранённые изменения",
        text: "Есть несохранённые изменения. Закрыть без сохранения?",
        confirmLabel: "Закрыть без сохранения",
        cancelLabel: "Отмена",
        danger: true,
      });
      if (!ok) return;
    }
    contractOpen = false;
    contractMode = false;
    contractDirty = false;
    isNewContract = false;
    editingContractId = "";
    releaseLock();
    onBackToList?.();
    notifyTabsChanged();
  };

  // --- 8. Keyboard Navigation for Sub-Tables ---
  attachPcListKeyboardNav({
    isActive: () => ((!contractMode && (activeTab === "contracts" || activeTab === "history"))
      || (contractMode && contractSubTab === "history"))
      && shell.isConnected && !shell.closest("[hidden]"),
    moveSelection: (dir) => {
      if (!contractMode && activeTab === "contracts") moveContractsSel(dir);
      else moveHistorySel(dir);
    },
    openSelected: () => {
      if (!contractMode && activeTab === "contracts") {
        const found = contractsVisible.find((c) => c.id === contractsSelectedId);
        if (!found) return false;
        openContractForm(found);
        return true;
      }
      const row = historyVisible[historySelectedIdx];
      if (!row) return false;
      onOpenDocument?.(row, historyRowEls[historySelectedIdx]);
      return true;
    },
    onDelete: () => {
      if (contractMode || activeTab !== "contracts") return false;
      const found = contractsVisible.find((c) => c.id === contractsSelectedId);
      if (!found) return false;
      void handleDeleteContract(found);
      return true;
    },
  });

  renderFormTabs();

  return {
    openNew({ initialQuery = "" } = {}) {
      releaseLock();
      contractOpen = false;
      contractMode = false;
      contractDirty = false;
      isNewContract = false;
      editingContractId = "";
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
      const q = String(initialQuery || "").trim();
      if (q && /^[\d\s+\-()]{4,}$/.test(q)) {
        draft.phone = q;
      }
      paintMainForm();
      switchTab("main");
      requestAnimationFrame(() => brandInput.focus());
    },
    prepareOpen({ tab = "main", customerId = "", customerName = "", contractId = "", contractName = "", returnLabel = "" } = {}) {
      const switchedCustomer = Boolean(customerId && currentCustomer?.id !== customerId);
      if (switchedCustomer) {
        releaseLock();
        currentCustomer = customerName ? { id: customerId, name: customerName } : null;
        currentContracts = [];
        currentHistory = null;
        resetDraftFromCustomer(currentCustomer);
        paintMainForm();
      }
      isNewCustomer = false;
      contractOpen = false;
      contractMode = false;
      contractDirty = false;
      isNewContract = false;
      editingContractId = "";
      activeContractId = contractId || "";
      activeContractName = contractName || "";
      contractsSearchVal = "";
      historySearchVal = "";
      if (tab === "history") currentHistory = null;
      returnRepairBtn.textContent = returnLabel || "← Вернуться к заказ-наряду";
      returnRepairBtn.hidden = !returnLabel;
      switchTab(tab);
      setBanner(tab === "history" ? "Загружаем товары и работы из 1С…" : "Загружаем карточку покупателя из 1С…", "info");
    },
    setCard({ customer, contracts, returnLabel = "", preserveHistoryLoadingBanner = false }) {
      const switchedCustomer = Boolean(customer?.id && currentCustomer?.id && customer.id !== currentCustomer.id);
      if (switchedCustomer) {
        contractOpen = false;
        contractMode = false;
        contractDirty = false;
        isNewContract = false;
        editingContractId = "";
      }
      isNewCustomer = false;
      currentCustomer = customer || null;
      currentContracts = Array.isArray(contracts) ? contracts : [];
      returnRepairBtn.textContent = returnLabel || "← Вернуться к заказ-наряду";
      returnRepairBtn.hidden = !returnLabel;
      if (!preserveHistoryLoadingBanner) setBanner("");
      resetDraftFromCustomer(currentCustomer);
      paintMainForm();
      if (contractMode && editingContractId && !contractDirty) {
        const refreshed = currentContracts.find((c) => c.id === editingContractId);
        if (refreshed) {
          resetContractDraft(refreshed);
          paintContractForm();
        }
      }
      renderFormTabs();
      if (!contractMode && activeTab === "contracts") renderContractsTable();
      if (currentCustomer?.id) attachLock(currentCustomer.id);
      notifyTabsChanged();
    },
    setHistory(historyData, { contractId = "", contractName = "" } = {}) {
      setBanner("");
      currentHistory = historyData || null;
      activeContractId = contractId || "";
      activeContractName = contractName || "";
      if (contractMode) {
        if (contractSubTab !== "history") switchContractSubTab("history");
        else renderHistoryTable();
      } else if (activeTab !== "history") {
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
    isDirty() {
      return Boolean(dirty || contractDirty || isNewCustomer || isNewContract || saving);
    },
    getTabsState() {
      return {
        customerTitle: isNewCustomer ? "Новый покупатель" : (currentCustomer?.name || draft.name || "Покупатель"),
        customerSubtitle: activeTab === "history" ? "Товары и работы" : (activeTab === "contracts" ? "Договоры" : "Карточка покупателя"),
        contractOpen,
        contractTitle: isNewContract ? "Новый договор" : (contractDraft.name || "Договор"),
        contractActive: contractOpen && contractMode,
      };
    },
    focusCustomer() {
      if (!contractMode) return;
      switchTab(activeTab);
    },
    focusContract() {
      if (!contractOpen) return;
      contractMode = true;
      switchContractSubTab(contractSubTab);
      notifyTabsChanged();
    },
    closeContract() {
      if (!contractOpen) return;
      void requestCloseContract();
    },
    closeCustomer() {
      void requestClose();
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
      contractsCtxMenu.el.remove();
    },
  };
}
