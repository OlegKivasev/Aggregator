import { getDockedCards } from "./nomenclature-card-dock.js?v=dw-1";

const DESKTOP_MEDIA = "(min-width: 1201px) and (hover: hover) and (pointer: fine)";
const MODE_STORAGE_KEY = "autoservice.desktopWorkspaceEnabled";
const RAIL_STORAGE_KEY = "autoservice.desktopRailMode";
const STATE_STORAGE_PREFIX = "autoservice.dw.state.v1";

const SVG_NS = "http://www.w3.org/2000/svg";

const ICONS = {
  grid: [
    "M3.5 3.5h5v5h-5z",
    "M11.5 3.5h5v5h-5z",
    "M3.5 11.5h5v5h-5z",
    "M11.5 11.5h5v5h-5z",
  ],
  home: [
    "M3.2 9.4 10 3.6l6.8 5.8",
    "M5 8.5V16.5h10V8.5",
    "M8.4 16.5v-4.2h3.2v4.2",
  ],
  markup: [
    "M9.2 15.2a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z",
    "m13.8 13.8 3.2 3.2",
    "M7.4 9.2h3.6M9.2 7.4v3.6",
  ],
  applicability: [
    "M4.2 10.6 5.5 6.8a1.6 1.6 0 0 1 1.5-1.1h6a1.6 1.6 0 0 1 1.5 1.1l1.3 3.8",
    "M3.2 10.6h13.6a1.2 1.2 0 0 1 1.2 1.2v3a.8.8 0 0 1-.8.8h-1.4v1.1h-2.1v-1.1H6.3v1.1H4.2v-1.1H2.8a.8.8 0 0 1-.8-.8v-3a1.2 1.2 0 0 1 1.2-1.2Z",
    "M5.7 13.1h.6M13.7 13.1h.6",
  ],
  nomenclature: [
    "M3.5 6.4 10 3.2l6.5 3.2v7.2L10 16.8l-6.5-3.2V6.4Z",
    "M3.5 6.4 10 9.6l6.5-3.2",
    "M10 9.6v7.2",
  ],
  purchasing: [
    "M3 5.5h9.5v8H3z",
    "M12.5 8h3l2 2.5v3h-5V8Z",
    "M6 15.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z",
    "M15 15.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z",
  ],
  sales: [
    "M3.2 7.2h13.6v9.3H3.2z",
    "M2.6 4.6h14.8v2.6H2.6z",
    "M10 4.6v11.9",
    "M10 4.6c-.4-1.4-2.4-2.1-3.1-1.1-.7 1 .8 1.9 3.1 1.1Z",
    "M10 4.6c.4-1.4 2.4-2.1 3.1-1.1.7 1-.8 1.9-3.1 1.1Z",
  ],
  customers: [
    "M7.6 9.6a2.9 2.9 0 1 0 0-5.8 2.9 2.9 0 0 0 0 5.8Z",
    "M3 16.4c.5-2.6 2.3-4.1 4.6-4.1s4.1 1.5 4.6 4.1",
    "M13.5 9.2a2.3 2.3 0 1 0 0-4.6",
    "M13.8 12.6c1.7.3 3 1.5 3.3 3.8",
  ],
  personnel: [
    "M3.5 16h13",
    "M5.5 13.5v-3.5",
    "M10 13.5V5.5",
    "M14.5 13.5v-5.5",
  ],
  repairs: [
    "M12.8 4.4a3.4 3.4 0 0 0-4.4 4.4l-4.6 4.6a1.4 1.4 0 0 0 2 2l4.6-4.6a3.4 3.4 0 0 0 4.4-4.4l-1.9 1.9-2-2 1.9-1.9Z",
  ],
  oil: [
    "M10 3.2S5.4 8.6 5.4 12a4.6 4.6 0 0 0 9.2 0c0-3.4-4.6-8.8-4.6-8.8Z",
  ],
  cart: [
    "M3 4.2h2.2l1.6 7.8h8.1l1.5-5.6H6.2",
    "M8.1 15.6a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Z",
    "M13.9 15.6a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Z",
  ],
  history: [
    "M4.2 10a5.8 5.8 0 1 0 1.7-4.1L3.6 8.1",
    "M3.6 4.5v3.6h3.6",
    "M10 6.8v3.4l2.4 1.4",
  ],
  archive: [
    "M3.2 4.2h13.6v3H3.2z",
    "M4.4 7.2h11.2v8.8H4.4z",
    "M8 10.6h4",
  ],
  document: [
    "M5 3.4h7l3.2 3.2v10H5z",
    "M12 3.4v3.2h3.2",
    "M7.5 10h5M7.5 13h3.6",
  ],
  plus: [
    "M10 4.2v11.6",
    "M4.2 10h11.6",
  ],
  star: [
    "m10 3.1 2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 13.9l-4.2 2.2.8-4.7-3.4-3.3 4.7-.7L10 3.1Z",
  ],
  search: [
    "M9.1 14.8a5.7 5.7 0 1 0 0-11.4 5.7 5.7 0 0 0 0 11.4Z",
    "m13.4 13.4 3.4 3.4",
  ],
  settings: [
    "M10 12.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2Z",
    "M15.8 11.2a6.1 6.1 0 0 0 0-2.4l1.5-1.2-1.5-2.6-1.9.8a6.2 6.2 0 0 0-2-1.2L11.5 2.6h-3l-.4 2a6.2 6.2 0 0 0-2 1.2l-1.9-.8-1.5 2.6 1.5 1.2a6.1 6.1 0 0 0 0 2.4l-1.5 1.2 1.5 2.6 1.9-.8a6.2 6.2 0 0 0 2 1.2l.4 2h3l.4-2a6.2 6.2 0 0 0 2-1.2l1.9.8 1.5-2.6-1.5-1.2Z",
  ],
  back: ["M12.5 5 7.5 10l5 5"],
  forward: ["M7.5 5 12.5 10l-5 5"],
  collapse: ["M12.2 5.2 7.4 10l4.8 4.8", "M15.5 5.2 10.7 10l4.8 4.8"],
  expand: ["M7.8 5.2 12.6 10l-4.8 4.8", "M4.5 5.2 9.3 10l-4.8 4.8"],
  close: ["M6 6l8 8", "M14 6l-8 8"],
  card: [
    "M4 4.5h12v11H4z",
    "M7 8h6M7 11.2h4",
  ],
  workspace: [
    "M3.2 4.2h13.6v11.6H3.2z",
    "M7.4 4.2v11.6",
    "M7.4 7.6h9.4",
  ],
};

function createIcon(name, className = "dw-icon") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.65");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of ICONS[name] ?? ICONS.document) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const FUNCTION_META = {
  markup: {
    key: "markup",
    title: "Проценка",
    shortTitle: "Проценка",
    tabButtonId: "markup-function-tab",
    sectionId: "markup-function",
    icon: "markup",
    group: "sourcing",
  },
  applicability: {
    key: "applicability",
    title: "Применимость",
    shortTitle: "Применимость",
    tabButtonId: "applicability-function-tab",
    sectionId: "applicability-function",
    icon: "applicability",
    group: "sourcing",
  },
  nomenclature: {
    key: "nomenclature",
    title: "Номенклатура",
    shortTitle: "Номенклатура",
    tabButtonId: "nomenclature-function-tab",
    sectionId: "nomenclature-function",
    icon: "nomenclature",
    group: "warehouse",
  },
  purchasing: {
    key: "purchasing",
    title: "Закупки",
    shortTitle: "Закупки",
    tabButtonId: "purchasing-function-tab",
    sectionId: "purchasing-function",
    icon: "purchasing",
    group: "warehouse",
  },
  repairs: {
    key: "repairs",
    title: "Заказ-наряды",
    shortTitle: "Заказ-наряды",
    tabButtonId: "repairs-function-tab",
    sectionId: "repairs-function",
    icon: "repairs",
    group: "service",
  },
  customers: {
    key: "customers",
    title: "Покупатели",
    shortTitle: "Покупатели",
    tabButtonId: "customers-function-tab",
    sectionId: "customers-function",
    icon: "customers",
    group: "service",
  },
  sales: {
    key: "sales",
    title: "Продажи",
    shortTitle: "Продажи",
    tabButtonId: "sales-function-tab",
    sectionId: "sales-function",
    icon: "sales",
    group: "service",
  },
  personnel: {
    key: "personnel",
    title: "Персонал",
    shortTitle: "Персонал",
    tabButtonId: "personnel-function-tab",
    sectionId: "personnel-function",
    icon: "personnel",
    group: "management",
  },
};

const LAUNCHER_GROUPS = [
  { id: "sourcing", title: "Подбор и заказы" },
  { id: "warehouse", title: "Склад и номенклатура" },
  { id: "service", title: "Сервис и продажи" },
  { id: "management", title: "Управление" },
];

const FORM_CATALOG = [
  {
    id: "fn:markup",
    group: "sourcing",
    functionKey: "markup",
    title: "Проценка",
    description: "Поиск запчастей и аналогов у поставщиков",
    icon: "markup",
    keywords: "проценка поиск поставщики цены аналоги артикул",
  },
  {
    id: "fn:applicability",
    group: "sourcing",
    functionKey: "applicability",
    title: "Применимость",
    description: "Подбор автомобилей по OEM-артикулам",
    icon: "applicability",
    keywords: "применимость oem авто модели каталог",
  },
  {
    id: "act:cart",
    group: "sourcing",
    functionKey: "markup",
    title: "Корзина поставщиков",
    description: "Оформление заказов у поставщиков",
    icon: "cart",
    keywords: "корзина заказ оформить поставщик",
    isAction: true,
    isAvailable: () => {
      const btn = document.getElementById("cart-toggle");
      return Boolean(btn && !btn.hidden);
    },
    run: () => {
      document.getElementById("cart-toggle")?.click();
    },
  },
  {
    id: "act:history",
    group: "sourcing",
    functionKey: "markup",
    title: "История заказов",
    description: "Ранее оформленные заказы поставщикам",
    icon: "history",
    keywords: "история заказов отмены сверка поставщики",
    isAction: true,
    run: () => {
      document.getElementById("history-toggle")?.click();
    },
  },
  {
    id: "fn:nomenclature",
    group: "warehouse",
    functionKey: "nomenclature",
    title: "Номенклатура",
    description: "Справочник товаров, остатки и цены 1С",
    icon: "nomenclature",
    keywords: "номенклатура склад товары остатки цены каталог",
    subMode: () => {
      const btn = document.querySelector('#nomenclature-search-menu [data-nomenclature-mode="text"]');
      if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
    },
  },
  {
    id: "fn:nomenclature:oil",
    group: "warehouse",
    functionKey: "nomenclature",
    title: "Подбор масла по допускам",
    description: "SAE, API, ACEA, ILSAC, JASO и OEM-допуски",
    icon: "oil",
    keywords: "масло допуски sae api acea ilsac jaso 5w30 5w40",
    subMode: () => {
      const btn = document.querySelector('#nomenclature-search-menu [data-nomenclature-mode="oil"]');
      if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
      window.setTimeout(() => document.getElementById("nomenclature-stock-query")?.focus(), 40);
    },
  },
  {
    id: "fn:nomenclature:oem",
    group: "warehouse",
    functionKey: "nomenclature",
    title: "Поиск по OEM-артикулу",
    description: "Найти товары склада по оригинальному номеру",
    icon: "search",
    keywords: "oem оем артикул номенклатура поиск оригинал",
    subMode: () => {
      const btn = document.querySelector('#nomenclature-search-menu [data-nomenclature-mode="oem"]');
      if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
      window.setTimeout(() => document.getElementById("nomenclature-stock-query")?.focus(), 40);
    },
  },
  {
    id: "fn:purchasing",
    group: "warehouse",
    functionKey: "purchasing",
    title: "Заказы поставщикам",
    description: "Документы заказов поставщикам из 1С",
    icon: "purchasing",
    keywords: "закупки заказы поставщикам 1с поступления",
  },
  {
    id: "act:create-product",
    group: "warehouse",
    functionKey: "nomenclature",
    title: "Создать товар",
    description: "Новая карточка номенклатуры в 1С",
    icon: "plus",
    keywords: "создать товар новая номенклатура карточка",
    isAction: true,
    run: () => {
      document.getElementById("nomenclature-create-open")?.click();
    },
  },
  {
    id: "fn:repairs",
    group: "service",
    functionKey: "repairs",
    title: "Заказ-наряды",
    description: "Активные заказ-наряды автосервиса",
    icon: "repairs",
    keywords: "заказ наряды ремонт сервис автомобили боксы",
    subMode: () => {
      const btn = document.querySelector('#repairs-mode-switch [data-repairs-mode="active"]');
      if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
    },
  },
  {
    id: "fn:repairs:orders",
    group: "service",
    functionKey: "repairs",
    title: "Заказы покупателя",
    description: "Незавершённые заказы покупателей из 1С",
    icon: "document",
    keywords: "заказы покупателя клиенты продажи",
    subMode: () => {
      const btn = document.querySelector('#repairs-mode-switch [data-repairs-mode="orders"]');
      if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
    },
  },
  {
    id: "fn:repairs:archive",
    group: "service",
    functionKey: "repairs",
    title: "Архив заказов",
    description: "Завершённые заказ-наряды и заказы покупателей",
    icon: "archive",
    keywords: "архив завершённые история заказ наряды",
    subMode: () => {
      const btn = document.querySelector('#repairs-mode-switch [data-repairs-mode="archive"]');
      if (btn && btn.getAttribute("aria-pressed") !== "true") btn.click();
    },
  },
  {
    id: "fn:customers",
    group: "service",
    functionKey: "customers",
    title: "Покупатели",
    description: "Контрагенты, договоры, история товаров и работ",
    icon: "customers",
    keywords: "покупатели клиенты контрагенты договоры история",
  },
  {
    id: "fn:sales",
    group: "service",
    functionKey: "sales",
    title: "Подарочные сертификаты",
    description: "Выпуск, пополнение и печать сертификатов",
    icon: "sales",
    keywords: "продажи подарочные сертификаты печать",
  },
  {
    id: "fn:personnel",
    group: "management",
    functionKey: "personnel",
    title: "Валовая прибыль",
    description: "Показатели и отчёты по сотрудникам",
    icon: "personnel",
    keywords: "персонал валовая прибыль отчёты сотрудники",
  },
  {
    id: "act:settings",
    group: "management",
    functionKey: null,
    adminOnly: true,
    title: "Настройки агрегатора",
    description: "Поставщики, 1С, пользователи, оформление",
    icon: "settings",
    keywords: "настройки поставщики пользователи оформление 1с",
    isAction: true,
    run: () => {
      document.getElementById("settings-toggle")?.click();
    },
  },
];

function readBooleanPreference(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Ignore storage access restrictions.
  }
  return fallback;
}

function writePreference(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage access restrictions.
  }
}

function currentUserStorageKey() {
  const user = window.aggregatorAuthState?.user;
  const identity = user?.id || user?.fio || "default";
  return `${STATE_STORAGE_PREFIX}:${String(identity).trim().toLowerCase()}`;
}

function loadUserWorkspaceState() {
  try {
    const raw = window.localStorage.getItem(currentUserStorageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      openFunctions: Array.isArray(parsed.openFunctions) ? parsed.openFunctions.filter((k) => typeof k === "string" && FUNCTION_META[k]) : [],
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites.filter((id) => typeof id === "string") : [],
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((id) => typeof id === "string") : [],
    };
  } catch {
    return null;
  }
}

function saveUserWorkspaceState(state) {
  try {
    window.localStorage.setItem(currentUserStorageKey(), JSON.stringify({
      openFunctions: state.openFunctions,
      favorites: [...state.favorites],
      recent: state.recent.slice(0, 8),
    }));
  } catch {
    // Ignore quota errors.
  }
}

function isFunctionAllowed(functionKey) {
  if (!functionKey) return true;
  const meta = FUNCTION_META[functionKey];
  if (!meta) return false;
  const tabBtn = document.getElementById(meta.tabButtonId);
  if (!tabBtn) return false;
  return !tabBtn.hidden;
}

function isCatalogItemAllowed(item) {
  if (item.adminOnly) {
    const settingsBtn = document.getElementById("settings-toggle");
    if (!settingsBtn || settingsBtn.hidden) return false;
  }
  if (item.functionKey && !isFunctionAllowed(item.functionKey)) return false;
  if (typeof item.isAvailable === "function" && !item.isAvailable()) return false;
  return true;
}

function truncateLabel(text, maxLen = 28) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function bootstrapDesktopWorkspace({ activateFunction, getCurrentFunction }) {
  const html = document.documentElement;
  const page = document.querySelector(".page");
  const authToolbar = document.getElementById("auth-toolbar");
  const functionLayout = document.querySelector(".function-layout");
  const functionTabs = document.querySelector(".function-tabs");
  const functionContent = document.querySelector(".function-content");
  if (!page || !authToolbar || !functionLayout || !functionTabs || !functionContent) {
    return {
      onFunctionActivated() {},
      isActive: () => false,
    };
  }

  const mql = window.matchMedia(DESKTOP_MEDIA);
  let userEnabled = readBooleanPreference(MODE_STORAGE_KEY, true);
  let railExpanded = readBooleanPreference(RAIL_STORAGE_KEY, false);
  let activeMode = false;

  // Workspace tab state
  let openFunctions = [];
  let activeView = "function"; // "function" | "home"
  let activeFunctionKey = getCurrentFunction?.() || "markup";
  const scrollByFunction = new Map();
  let favorites = new Set();
  let recentIds = [];
  let dockedCards = [];

  // Back / forward navigation history (like 1C's <- -> buttons)
  let navHistory = [];
  let navIndex = -1;
  let navigatingHistory = false;

  // Dynamic context subtitles per function (e.g., Repairs mode, Customer name, Oil search)
  const dynamicContext = {
    repairs: { title: null, tag: null },
    nomenclature: { title: null, tag: null },
    customers: { title: null, tag: null },
  };

  // Drag-and-drop state
  let draggingFnKey = null;

  // Enhance existing .function-tabs buttons in-place so all existing IDs & textContent stay intact
  const railButtons = new Map();
  for (const meta of Object.values(FUNCTION_META)) {
    const btn = document.getElementById(meta.tabButtonId);
    if (!btn) continue;
    const originalText = btn.textContent.trim();
    btn.dataset.dwFunction = meta.key;
    btn.dataset.dwTooltip = originalText;
    btn.setAttribute("title", originalText);
    const labelSpan = el("span", "dw-rail-label", originalText);
    const icon = createIcon(meta.icon, "dw-rail-icon");
    const openDot = el("span", "dw-rail-open-dot");
    openDot.setAttribute("aria-hidden", "true");
    btn.replaceChildren(icon, labelSpan, openDot);
    railButtons.set(meta.key, btn);
  }

  // Inject rail header ("Все функции") & rail footer ("Избранное" + collapse/expand toggle)
  const allFunctionsBtn = el("button", "dw-rail-utility dw-rail-all-btn");
  allFunctionsBtn.type = "button";
  allFunctionsBtn.id = "dw-all-functions-btn";
  allFunctionsBtn.dataset.dwTooltip = "Все функции (Alt+M)";
  allFunctionsBtn.title = "Все разделы и формы (Alt+M)";
  allFunctionsBtn.setAttribute("aria-haspopup", "dialog");
  allFunctionsBtn.setAttribute("aria-expanded", "false");
  allFunctionsBtn.append(createIcon("grid", "dw-rail-icon"), el("span", "dw-rail-label", "Все функции"));
  functionTabs.prepend(allFunctionsBtn);

  const railFooter = el("div", "dw-rail-footer");
  const favoritesRailBtn = el("button", "dw-rail-utility");
  favoritesRailBtn.type = "button";
  favoritesRailBtn.id = "dw-favorites-btn";
  favoritesRailBtn.dataset.dwTooltip = "Избранное";
  favoritesRailBtn.title = "Избранные формы";
  favoritesRailBtn.setAttribute("aria-haspopup", "menu");
  favoritesRailBtn.setAttribute("aria-expanded", "false");
  favoritesRailBtn.append(createIcon("star", "dw-rail-icon"), el("span", "dw-rail-label", "Избранное"));

  const railToggleBtn = el("button", "dw-rail-utility dw-rail-toggle");
  railToggleBtn.type = "button";
  railToggleBtn.id = "dw-rail-toggle";
  railToggleBtn.dataset.dwTooltip = "Развернуть меню";
  railToggleBtn.title = "Развернуть боковую панель";
  const railToggleIconHost = el("span", "dw-rail-icon-host");
  const railToggleLabel = el("span", "dw-rail-label", "Свернуть");
  railToggleBtn.append(railToggleIconHost, railToggleLabel);
  railFooter.append(favoritesRailBtn, railToggleBtn);
  functionTabs.append(railFooter);

  // Inject topbar Command Palette trigger & Test Mode toggle inside #auth-toolbar
  const commandTrigger = el("button", "dw-topbar-search");
  commandTrigger.type = "button";
  commandTrigger.id = "dw-command-trigger";
  commandTrigger.setAttribute("aria-label", "Быстрый переход к форме (Ctrl+K)");
  commandTrigger.append(
    createIcon("search", "dw-topbar-search__icon"),
    el("span", "dw-topbar-search__text", "Перейти к форме или разделу…"),
    el("kbd", "dw-kbd", "Ctrl+K"),
  );

  const modeToggleBtn = el("button", "dw-mode-toggle");
  modeToggleBtn.type = "button";
  modeToggleBtn.id = "dw-mode-toggle";
  modeToggleBtn.append(
    createIcon("workspace", "dw-mode-toggle__icon"),
    el("span", "dw-mode-toggle__label", "Обычный вид"),
  );

  const userBadgeEl = document.getElementById("auth-user-badge");
  if (userBadgeEl) {
    authToolbar.insertBefore(commandTrigger, userBadgeEl);
    authToolbar.insertBefore(modeToggleBtn, userBadgeEl);
  } else {
    authToolbar.append(commandTrigger, modeToggleBtn);
  }

  // Create Open Forms Tab Strip (#dw-tabbar) and place it inside a desktop workspace wrapper around .function-content
  const workspaceMain = el("div", "dw-workspace-main");
  const tabbar = el("div", "dw-tabbar");
  tabbar.id = "dw-tabbar";
  tabbar.setAttribute("aria-label", "Панель открытых форм");

  const navHistoryGroup = el("div", "dw-tabbar__history");
  const backBtn = el("button", "dw-tabbar__nav-btn");
  backBtn.type = "button";
  backBtn.id = "dw-nav-back";
  backBtn.title = "Назад (Alt+←)";
  backBtn.setAttribute("aria-label", "Предыдущая форма");
  backBtn.disabled = true;
  backBtn.append(createIcon("back", "dw-tabbar__nav-icon"));

  const forwardBtn = el("button", "dw-tabbar__nav-btn");
  forwardBtn.type = "button";
  forwardBtn.id = "dw-nav-forward";
  forwardBtn.title = "Вперёд (Alt+→)";
  forwardBtn.setAttribute("aria-label", "Следующая форма");
  forwardBtn.disabled = true;
  forwardBtn.append(createIcon("forward", "dw-tabbar__nav-icon"));

  const homeTabBtn = el("button", "dw-tabbar__home-btn");
  homeTabBtn.type = "button";
  homeTabBtn.id = "dw-home-tab";
  homeTabBtn.title = "Начальная страница";
  homeTabBtn.setAttribute("aria-label", "Начальная страница");
  homeTabBtn.append(createIcon("home", "dw-tabbar__home-icon"));

  navHistoryGroup.append(backBtn, forwardBtn, homeTabBtn);

  const tabsViewport = el("div", "dw-tabbar__viewport");
  const tabsList = el("div", "dw-tabbar__list");
  tabsList.id = "dw-tabs-list";
  tabsList.setAttribute("role", "tablist");
  tabsList.setAttribute("aria-label", "Открытые формы");
  tabsViewport.append(tabsList);

  const newTabBtn = el("button", "dw-tabbar__add-btn");
  newTabBtn.type = "button";
  newTabBtn.id = "dw-new-tab-btn";
  newTabBtn.title = "Открыть форму (Все функции)";
  newTabBtn.setAttribute("aria-label", "Открыть форму");
  newTabBtn.append(createIcon("plus", "dw-tabbar__add-icon"));

  tabbar.append(navHistoryGroup, tabsViewport, newTabBtn);

  // Move .function-content inside .dw-workspace-main without detaching its children
  functionLayout.insertBefore(workspaceMain, functionContent);
  workspaceMain.append(tabbar, functionContent);

  // Home View ("Начальная страница") inside .function-content
  const homeView = el("section", "dw-home-view");
  homeView.id = "dw-home-view";
  homeView.hidden = true;
  homeView.setAttribute("aria-label", "Начальная страница");
  functionContent.prepend(homeView);

  // 1C-style Functions Flyout ("Все разделы и формы")
  const flyoutBackdrop = el("div", "dw-flyout-backdrop");
  flyoutBackdrop.id = "dw-flyout-backdrop";
  flyoutBackdrop.hidden = true;

  const flyout = el("aside", "dw-functions-flyout");
  flyout.id = "dw-functions-flyout";
  flyout.hidden = true;
  flyout.setAttribute("role", "dialog");
  flyout.setAttribute("aria-label", "Все разделы и формы");

  const flyoutHead = el("div", "dw-flyout__header");
  const flyoutTitleWrap = el("div", "dw-flyout__title-wrap");
  flyoutTitleWrap.append(
    el("h2", "dw-flyout__title", "Разделы и формы"),
    el("span", "dw-flyout__hint", "Каждая форма открывается отдельной вкладкой"),
  );
  const flyoutSearchWrap = el("label", "dw-flyout__search");
  flyoutSearchWrap.append(createIcon("search", "dw-flyout__search-icon"));
  const flyoutSearchInput = el("input", "dw-flyout__search-input");
  flyoutSearchInput.id = "dw-flyout-search";
  flyoutSearchInput.type = "search";
  flyoutSearchInput.placeholder = "Фильтр по названию…";
  flyoutSearchInput.autocomplete = "off";
  flyoutSearchWrap.append(flyoutSearchInput);

  const flyoutCloseBtn = el("button", "dw-icon-btn dw-flyout__close");
  flyoutCloseBtn.type = "button";
  flyoutCloseBtn.setAttribute("aria-label", "Закрыть меню разделов");
  flyoutCloseBtn.append(createIcon("close"));
  flyoutHead.append(flyoutTitleWrap, flyoutSearchWrap, flyoutCloseBtn);

  const flyoutFavoritesHost = el("div", "dw-flyout__favorites");
  flyoutFavoritesHost.hidden = true;

  const flyoutGrid = el("div", "dw-flyout__grid");
  flyoutGrid.id = "dw-flyout-grid";

  flyout.append(flyoutHead, flyoutFavoritesHost, flyoutGrid);

  // Favorites quick popover
  const favoritesPopover = el("div", "dw-favorites-popover");
  favoritesPopover.id = "dw-favorites-popover";
  favoritesPopover.hidden = true;
  favoritesPopover.setAttribute("role", "menu");
  favoritesPopover.setAttribute("aria-label", "Избранные формы");

  // Tab right-click context menu
  const contextMenu = el("div", "dw-context-menu");
  contextMenu.id = "dw-tab-context-menu";
  contextMenu.hidden = true;
  contextMenu.setAttribute("role", "menu");
  let contextMenuTargetKey = null;

  // Command Palette (Ctrl+K)
  const paletteBackdrop = el("div", "dw-palette-backdrop");
  paletteBackdrop.id = "dw-command-palette";
  paletteBackdrop.hidden = true;
  paletteBackdrop.setAttribute("role", "dialog");
  paletteBackdrop.setAttribute("aria-modal", "true");
  paletteBackdrop.setAttribute("aria-label", "Быстрый переход к форме");

  const paletteCard = el("div", "dw-palette");
  const paletteInputWrap = el("div", "dw-palette__input-wrap");
  paletteInputWrap.append(createIcon("search", "dw-palette__search-icon"));
  const paletteInput = el("input", "dw-palette__input");
  paletteInput.id = "dw-palette-input";
  paletteInput.type = "search";
  paletteInput.placeholder = "Открыть форму, раздел или свёрнутую карточку…";
  paletteInput.autocomplete = "off";
  paletteInputWrap.append(paletteInput, el("kbd", "dw-kbd", "Esc"));

  const paletteList = el("div", "dw-palette__list");
  paletteList.id = "dw-palette-list";
  paletteList.setAttribute("role", "listbox");

  paletteCard.append(paletteInputWrap, paletteList);
  paletteBackdrop.append(paletteCard);

  document.body.append(flyoutBackdrop, flyout, favoritesPopover, contextMenu, paletteBackdrop);

  // --- Helpers ---

  function syncRailToggleVisual() {
    html.dataset.dwRail = railExpanded ? "expanded" : "collapsed";
    railToggleIconHost.replaceChildren(createIcon(railExpanded ? "collapse" : "expand", "dw-rail-icon"));
    railToggleLabel.textContent = railExpanded ? "Свернуть" : "Развернуть";
    railToggleBtn.dataset.dwTooltip = railExpanded ? "Свернуть меню" : "Развернуть меню";
    railToggleBtn.title = railExpanded ? "Свернуть боковую панель" : "Развернуть боковую панель";
    railToggleBtn.setAttribute("aria-expanded", String(railExpanded));
  }

  function syncModeToggleVisual() {
    const label = modeToggleBtn.querySelector(".dw-mode-toggle__label");
    if (userEnabled && mql.matches) {
      if (label) label.textContent = "Обычный вид";
      modeToggleBtn.title = "Переключиться на классический интерфейс";
      modeToggleBtn.dataset.dwActive = "true";
    } else {
      if (label) label.textContent = "Вкладки ПК (тест)";
      modeToggleBtn.title = "Включить рабочий стол с вкладками для ПК";
      modeToggleBtn.dataset.dwActive = "false";
    }
    modeToggleBtn.hidden = !mql.matches;
  }

  function persistState() {
    saveUserWorkspaceState({
      openFunctions,
      favorites,
      recent: recentIds,
    });
  }

  function pushNavHistory(entry) {
    if (navigatingHistory) return;
    const current = navHistory[navIndex];
    if (current && current.view === entry.view && current.key === entry.key) return;
    navHistory = navHistory.slice(0, navIndex + 1);
    navHistory.push(entry);
    if (navHistory.length > 40) {
      navHistory = navHistory.slice(navHistory.length - 40);
    }
    navIndex = navHistory.length - 1;
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    backBtn.disabled = navIndex <= 0;
    forwardBtn.disabled = navIndex < 0 || navIndex >= navHistory.length - 1;
  }

  function recordRecent(catalogId) {
    if (!catalogId) return;
    recentIds = [catalogId, ...recentIds.filter((id) => id !== catalogId)].slice(0, 8);
    persistState();
  }

  function saveCurrentScroll() {
    if (!activeMode || activeView !== "function" || !activeFunctionKey) return;
    scrollByFunction.set(activeFunctionKey, window.scrollY || 0);
  }

  function restoreScrollFor(key) {
    if (!activeMode) return;
    const saved = scrollByFunction.get(key) ?? 0;
    requestAnimationFrame(() => {
      window.scrollTo({ top: saved, behavior: "instant" });
    });
  }

  function getTabDisplay(functionKey) {
    const meta = FUNCTION_META[functionKey];
    if (!meta) return { title: functionKey, tag: null, icon: "document" };
    const ctx = dynamicContext[functionKey];
    return {
      title: ctx?.title || meta.title,
      tag: ctx?.tag || null,
      icon: meta.icon,
    };
  }

  function syncRailOpenIndicators() {
    const openSet = new Set(openFunctions);
    for (const [key, btn] of railButtons) {
      btn.dataset.dwOpen = String(openSet.has(key));
      if (activeMode && activeView === "home") {
        btn.classList.remove("active");
        btn.setAttribute("aria-selected", "false");
      } else if (activeMode && activeView === "function") {
        const isAct = key === activeFunctionKey;
        btn.classList.toggle("active", isAct);
        btn.setAttribute("aria-selected", String(isAct));
      }
    }
  }

  function renderTabs() {
    homeTabBtn.classList.toggle("is-active", activeView === "home");
    homeTabBtn.setAttribute("aria-pressed", String(activeView === "home"));

    const fragment = document.createDocumentFragment();

    for (const key of openFunctions) {
      if (!isFunctionAllowed(key)) continue;
      const isAct = activeView === "function" && activeFunctionKey === key;
      const display = getTabDisplay(key);

      const tab = el("div", `dw-tab${isAct ? " is-active" : ""}`);
      tab.dataset.dwTabKey = key;
      tab.dataset.dwTabKind = "function";
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(isAct));
      tab.draggable = true;

      const mainBtn = el("button", "dw-tab__main");
      mainBtn.type = "button";
      mainBtn.title = display.tag ? `${display.title} — ${display.tag}` : display.title;
      mainBtn.append(
        createIcon(display.icon, "dw-tab__icon"),
        el("span", "dw-tab__title", display.title),
      );
      if (display.tag) {
        mainBtn.append(el("span", "dw-tab__tag", display.tag));
      }

      const closeBtn = el("button", "dw-tab__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", `Закрыть вкладку «${display.title}»`);
      closeBtn.title = "Закрыть вкладку (СКМ)";
      closeBtn.append(createIcon("close", "dw-tab__close-icon"));

      tab.append(mainBtn, closeBtn);
      fragment.append(tab);
    }

    // Mirror docked product cards as live sub-form tabs right in the Open Forms bar!
    if (dockedCards.length) {
      const divider = el("span", "dw-tabbar__sep");
      divider.setAttribute("aria-hidden", "true");
      fragment.append(divider);

      for (const card of dockedCards) {
        const tab = el("div", `dw-tab dw-tab--card${card.hasDraft ? " has-draft" : ""}`);
        tab.dataset.dwCardKey = card.key;
        tab.dataset.dwTabKind = "card";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", "false");

        const mainBtn = el("button", "dw-tab__main");
        mainBtn.type = "button";
        const fullTitle = card.subtitle ? `${card.title} (${card.subtitle})` : card.title;
        mainBtn.title = `Открыть свёрнутую карточку: ${fullTitle}`;
        mainBtn.append(createIcon("card", "dw-tab__icon"));
        if (card.hasDraft) {
          const dot = el("span", "dw-tab__draft-dot");
          dot.title = "Есть несохранённый черновик";
          mainBtn.append(dot);
        }
        mainBtn.append(el("span", "dw-tab__title", truncateLabel(card.title, 24)));
        if (card.badge?.text) {
          mainBtn.append(el("span", `dw-tab__tag dw-tab__tag--${card.badge.tone || "neutral"}`, card.badge.text));
        }

        const closeBtn = el("button", "dw-tab__close");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", `Закрыть карточку «${card.title}»`);
        closeBtn.title = "Закрыть карточку";
        closeBtn.append(createIcon("close", "dw-tab__close-icon"));

        tab.append(mainBtn, closeBtn);
        fragment.append(tab);
      }
    }

    tabsList.replaceChildren(fragment);
    syncRailOpenIndicators();

    // Scroll active tab into view smoothly
    const activeTabEl = tabsList.querySelector(".dw-tab.is-active");
    if (activeTabEl && typeof activeTabEl.scrollIntoView === "function") {
      activeTabEl.scrollIntoView({ inline: "nearest", block: "nearest" });
    }
  }

  function showHomeView({ pushHistory = true } = {}) {
    if (!activeMode) return;
    saveCurrentScroll();
    activeView = "home";
    for (const meta of Object.values(FUNCTION_META)) {
      const section = document.getElementById(meta.sectionId);
      if (section) section.hidden = true;
    }
    homeView.hidden = false;
    renderHomeView();
    if (pushHistory) pushNavHistory({ view: "home", key: "home" });
    renderTabs();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function focusFunctionTab(functionKey, { pushHistory = true, subMode = null, catalogId = null } = {}) {
    if (!FUNCTION_META[functionKey] || !isFunctionAllowed(functionKey)) return;
    saveCurrentScroll();
    homeView.hidden = true;
    activeView = "function";
    activeFunctionKey = functionKey;

    if (!openFunctions.includes(functionKey)) {
      openFunctions.push(functionKey);
    }

    activateFunction(functionKey);
    if (typeof subMode === "function") {
      subMode();
    }
    if (catalogId) {
      recordRecent(catalogId);
    } else {
      recordRecent(`fn:${functionKey}`);
    }
    if (pushHistory) pushNavHistory({ view: "function", key: functionKey });
    persistState();
    renderTabs();
    restoreScrollFor(functionKey);
  }

  function openCatalogItem(item) {
    if (!item || !isCatalogItemAllowed(item)) return;
    closeFlyout();
    closeFavoritesPopover();
    closePalette();

    if (item.isAction) {
      if (item.functionKey) {
        focusFunctionTab(item.functionKey, { catalogId: item.id });
      }
      window.setTimeout(() => item.run?.(), 0);
      return;
    }

    focusFunctionTab(item.functionKey, {
      subMode: item.subMode,
      catalogId: item.id,
    });
  }

  function closeFunctionTab(functionKey) {
    const idx = openFunctions.indexOf(functionKey);
    if (idx < 0) return;
    openFunctions.splice(idx, 1);
    scrollByFunction.delete(functionKey);
    persistState();

    if (activeView === "function" && activeFunctionKey === functionKey) {
      const nextKey = openFunctions[idx] || openFunctions[idx - 1] || null;
      if (nextKey) {
        focusFunctionTab(nextKey);
      } else {
        showHomeView();
      }
    } else {
      renderTabs();
    }
  }

  function closeOtherTabs(keepKey) {
    openFunctions = openFunctions.filter((k) => k === keepKey);
    for (const key of [...scrollByFunction.keys()]) {
      if (key !== keepKey) scrollByFunction.delete(key);
    }
    persistState();
    if (keepKey && openFunctions.includes(keepKey)) {
      focusFunctionTab(keepKey);
    } else {
      showHomeView();
    }
  }

  function closeTabsToRight(anchorKey) {
    const idx = openFunctions.indexOf(anchorKey);
    if (idx < 0) return;
    const removed = openFunctions.slice(idx + 1);
    openFunctions = openFunctions.slice(0, idx + 1);
    for (const key of removed) scrollByFunction.delete(key);
    persistState();
    if (activeView === "function" && removed.includes(activeFunctionKey)) {
      focusFunctionTab(anchorKey);
    } else {
      renderTabs();
    }
  }

  function closeAllTabs() {
    openFunctions = [];
    scrollByFunction.clear();
    persistState();
    showHomeView();
  }

  function navigateHistory(delta) {
    const targetIdx = navIndex + delta;
    if (targetIdx < 0 || targetIdx >= navHistory.length) return;
    const entry = navHistory[targetIdx];
    navigatingHistory = true;
    navIndex = targetIdx;
    try {
      if (entry.view === "home") {
        showHomeView({ pushHistory: false });
      } else if (entry.key && isFunctionAllowed(entry.key)) {
        focusFunctionTab(entry.key, { pushHistory: false });
      }
    } finally {
      navigatingHistory = false;
      updateHistoryButtons();
    }
  }

  function toggleFavorite(catalogId) {
    if (favorites.has(catalogId)) favorites.delete(catalogId);
    else favorites.add(catalogId);
    persistState();
    if (!flyout.hidden) renderFlyout(flyoutSearchInput.value);
    if (!homeView.hidden) renderHomeView();
    if (!favoritesPopover.hidden) renderFavoritesPopover();
  }

  // --- Render Functions Flyout (1C-style multi-column section menu) ---

  function renderFlyout(query = "") {
    const q = query.trim().toLowerCase();
    const allowedItems = FORM_CATALOG.filter(isCatalogItemAllowed);
    const openSet = new Set(openFunctions);

    // Favorites strip inside flyout
    const favItems = allowedItems.filter((item) => favorites.has(item.id));
    if (favItems.length && !q) {
      flyoutFavoritesHost.hidden = false;
      const head = el("div", "dw-flyout__fav-label");
      head.append(createIcon("star", "dw-flyout__fav-star"), el("span", "", "Избранное"));
      const chips = el("div", "dw-flyout__fav-chips");
      for (const item of favItems) {
        const chip = el("button", "dw-flyout__fav-chip");
        chip.type = "button";
        chip.dataset.dwCatalogId = item.id;
        chip.append(createIcon(item.icon, "dw-flyout__item-icon"), el("span", "", item.title));
        chips.append(chip);
      }
      flyoutFavoritesHost.replaceChildren(head, chips);
    } else {
      flyoutFavoritesHost.hidden = true;
      flyoutFavoritesHost.replaceChildren();
    }

    const fragment = document.createDocumentFragment();
    let totalShown = 0;

    for (const group of LAUNCHER_GROUPS) {
      const items = allowedItems.filter((item) => {
        if (item.group !== group.id) return false;
        if (!q) return true;
        return `${item.title} ${item.description} ${item.keywords}`.toLowerCase().includes(q);
      });
      if (!items.length) continue;
      totalShown += items.length;

      const col = el("section", "dw-flyout__col");
      col.append(el("h3", "dw-flyout__col-title", group.title));
      const list = el("ul", "dw-flyout__list");

      for (const item of items) {
        const li = el("li", "dw-flyout__li");
        const isFav = favorites.has(item.id);
        const isOpen = !item.isAction && item.id === `fn:${item.functionKey}` && openSet.has(item.functionKey);

        const rowBtn = el("button", "dw-flyout__item");
        rowBtn.type = "button";
        rowBtn.dataset.dwCatalogId = item.id;
        const textWrap = el("span", "dw-flyout__item-text");
        textWrap.append(
          el("span", "dw-flyout__item-title", item.title),
          el("span", "dw-flyout__item-desc", item.description),
        );
        rowBtn.append(createIcon(item.icon, "dw-flyout__item-icon"), textWrap);
        if (isOpen) {
          rowBtn.append(el("span", "dw-flyout__open-badge", "Открыто"));
        }

        const starBtn = el("button", `dw-flyout__star${isFav ? " is-starred" : ""}`);
        starBtn.type = "button";
        starBtn.dataset.dwStarId = item.id;
        starBtn.setAttribute("aria-pressed", String(isFav));
        starBtn.title = isFav ? "Убрать из избранного" : "Добавить в избранное";
        starBtn.setAttribute("aria-label", starBtn.title);
        starBtn.append(createIcon("star", "dw-flyout__star-icon"));

        li.append(rowBtn, starBtn);
        list.append(li);
      }

      col.append(list);
      fragment.append(col);
    }

    if (!totalShown) {
      const empty = el("p", "dw-flyout__empty", `По запросу «${query.trim()}» ничего не найдено.`);
      fragment.append(empty);
    }

    flyoutGrid.replaceChildren(fragment);
  }

  function openFlyout() {
    if (!activeMode) return;
    closeFavoritesPopover();
    closeContextMenu();
    closePalette();
    flyoutSearchInput.value = "";
    renderFlyout("");
    flyoutBackdrop.hidden = false;
    flyout.hidden = false;
    allFunctionsBtn.setAttribute("aria-expanded", "true");
    allFunctionsBtn.classList.add("is-open");
    requestAnimationFrame(() => flyoutSearchInput.focus());
  }

  function closeFlyout() {
    if (flyout.hidden) return;
    flyout.hidden = true;
    flyoutBackdrop.hidden = true;
    allFunctionsBtn.setAttribute("aria-expanded", "false");
    allFunctionsBtn.classList.remove("is-open");
  }

  // --- Favorites Popover ---

  function renderFavoritesPopover() {
    const allowedItems = FORM_CATALOG.filter((item) => favorites.has(item.id) && isCatalogItemAllowed(item));
    const head = el("div", "dw-favorites-popover__head", "Избранные формы");
    if (!allowedItems.length) {
      const empty = el("p", "dw-favorites-popover__empty", "Нажмите ★ рядом с любой формой в меню «Все функции», чтобы закрепить её здесь.");
      favoritesPopover.replaceChildren(head, empty);
      return;
    }
    const list = el("div", "dw-favorites-popover__list");
    for (const item of allowedItems) {
      const btn = el("button", "dw-favorites-popover__item");
      btn.type = "button";
      btn.dataset.dwCatalogId = item.id;
      btn.append(createIcon(item.icon, "dw-flyout__item-icon"), el("span", "", item.title));
      list.append(btn);
    }
    favoritesPopover.replaceChildren(head, list);
  }

  function toggleFavoritesPopover() {
    if (!favoritesPopover.hidden) {
      closeFavoritesPopover();
      return;
    }
    closeFlyout();
    closeContextMenu();
    renderFavoritesPopover();
    favoritesPopover.hidden = false;
    favoritesRailBtn.setAttribute("aria-expanded", "true");
  }

  function closeFavoritesPopover() {
    if (favoritesPopover.hidden) return;
    favoritesPopover.hidden = true;
    favoritesRailBtn.setAttribute("aria-expanded", "false");
  }

  // --- Home View ("Начальная страница") ---

  function renderHomeView() {
    const allowedItems = FORM_CATALOG.filter(isCatalogItemAllowed);
    const openSet = new Set(openFunctions);
    const userFio = window.aggregatorAuthState?.user?.fio || "";

    const header = el("header", "dw-home__header");
    const headText = el("div", "dw-home__heading");
    headText.append(
      el("h1", "dw-home__title", "Начальная страница"),
      el("p", "dw-home__subtitle", userFio
        ? `${userFio} — выбирайте нужные разделы, они откроются отдельными вкладками сверху`
        : "Выбирайте нужные разделы — каждый откроется отдельной вкладкой в рабочей области"),
    );
    const quickBtn = el("button", "dw-home__quick-btn");
    quickBtn.type = "button";
    quickBtn.append(
      createIcon("search", "dw-home__quick-icon"),
      el("span", "", "Быстрый переход"),
      el("kbd", "dw-kbd", "Ctrl+K"),
    );
    quickBtn.addEventListener("click", () => openPalette());
    header.append(headText, quickBtn);

    const sections = [header];

    // Favorites section on Home
    const favItems = allowedItems.filter((item) => favorites.has(item.id));
    if (favItems.length) {
      const favBlock = el("section", "dw-home__strip");
      favBlock.append(el("h2", "dw-home__strip-title", "Избранное"));
      const favGrid = el("div", "dw-home__chips");
      for (const item of favItems) {
        const btn = el("button", "dw-home__chip");
        btn.type = "button";
        btn.dataset.dwCatalogId = item.id;
        btn.append(createIcon(item.icon, "dw-home__chip-icon"), el("span", "", item.title));
        favGrid.append(btn);
      }
      favBlock.append(favGrid);
      sections.push(favBlock);
    }

    // Recent forms
    const recentItems = recentIds
      .map((id) => allowedItems.find((item) => item.id === id))
      .filter(Boolean)
      .slice(0, 6);
    if (recentItems.length) {
      const recBlock = el("section", "dw-home__strip");
      recBlock.append(el("h2", "dw-home__strip-title", "Недавние формы"));
      const recGrid = el("div", "dw-home__chips");
      for (const item of recentItems) {
        const btn = el("button", "dw-home__chip dw-home__chip--subtle");
        btn.type = "button";
        btn.dataset.dwCatalogId = item.id;
        btn.append(createIcon(item.icon, "dw-home__chip-icon"), el("span", "", item.title));
        recGrid.append(btn);
      }
      recBlock.append(recGrid);
      sections.push(recBlock);
    }

    // Main multi-column directory (1C-inspired clarity, modern typography)
    const dirGrid = el("div", "dw-home__directory");
    for (const group of LAUNCHER_GROUPS) {
      const items = allowedItems.filter((item) => item.group === group.id);
      if (!items.length) continue;
      const col = el("section", "dw-home__col");
      col.append(el("h2", "dw-home__col-title", group.title));
      const list = el("ul", "dw-home__list");
      for (const item of items) {
        const li = el("li", "dw-home__li");
        const isFav = favorites.has(item.id);
        const isOpen = !item.isAction && item.id === `fn:${item.functionKey}` && openSet.has(item.functionKey);

        const btn = el("button", "dw-home__item");
        btn.type = "button";
        btn.dataset.dwCatalogId = item.id;
        const copy = el("span", "dw-home__item-copy");
        copy.append(
          el("span", "dw-home__item-title", item.title),
          el("span", "dw-home__item-desc", item.description),
        );
        btn.append(createIcon(item.icon, "dw-home__item-icon"), copy);
        if (isOpen) btn.append(el("span", "dw-flyout__open-badge", "Открыто"));

        const starBtn = el("button", `dw-flyout__star${isFav ? " is-starred" : ""}`);
        starBtn.type = "button";
        starBtn.dataset.dwStarId = item.id;
        starBtn.setAttribute("aria-pressed", String(isFav));
        starBtn.title = isFav ? "Убрать из избранного" : "Добавить в избранное";
        starBtn.setAttribute("aria-label", starBtn.title);
        starBtn.append(createIcon("star", "dw-flyout__star-icon"));

        li.append(btn, starBtn);
        list.append(li);
      }
      col.append(list);
      dirGrid.append(col);
    }
    sections.push(dirGrid);

    // Compact shortcuts footer
    const shortcuts = el("footer", "dw-home__shortcuts");
    for (const [keycap, desc] of [
      ["Ctrl+K", "быстрый переход"],
      ["Alt+M", "все функции"],
      ["Alt+← / →", "назад и вперёд"],
      ["Alt+W", "закрыть вкладку"],
      ["СКМ", "закрыть вкладку"],
    ]) {
      const pair = el("span", "dw-home__shortcut");
      pair.append(el("kbd", "dw-kbd", keycap), el("span", "", desc));
      shortcuts.append(pair);
    }
    sections.push(shortcuts);

    homeView.replaceChildren(...sections);
  }

  // --- Command Palette (Ctrl+K) ---

  let paletteItems = [];
  let paletteSelectedIndex = 0;

  function buildPaletteItems(query) {
    const q = query.trim().toLowerCase();
    const items = [];

    // 1. Currently open form tabs
    for (const key of openFunctions) {
      if (!isFunctionAllowed(key)) continue;
      const display = getTabDisplay(key);
      const text = `${display.title} ${display.tag || ""} открыто`.toLowerCase();
      if (q && !text.includes(q)) continue;
      items.push({
        kind: "open-tab",
        id: `open:${key}`,
        title: display.title,
        subtitle: display.tag ? `Открытая вкладка · ${display.tag}` : "Открытая вкладка",
        icon: display.icon,
        badge: "Открыто",
        run: () => focusFunctionTab(key),
      });
    }

    // 2. Docked product cards
    for (const card of dockedCards) {
      const text = `${card.title} ${card.subtitle || ""} карточка товар`.toLowerCase();
      if (q && !text.includes(q)) continue;
      items.push({
        kind: "card",
        id: `card:${card.key}`,
        title: card.title,
        subtitle: card.subtitle ? `Свёрнутая карточка · ${card.subtitle}` : "Свёрнутая карточка товара",
        icon: "card",
        badge: card.hasDraft ? "Черновик" : "Карточка",
        run: () => card.onRestore?.(),
      });
    }

    // 3. Catalog forms (skip base functions already listed as open when query is empty)
    const openSet = new Set(openFunctions);
    for (const entry of FORM_CATALOG) {
      if (!isCatalogItemAllowed(entry)) continue;
      if (!q && !entry.isAction && entry.id === `fn:${entry.functionKey}` && openSet.has(entry.functionKey)) {
        continue;
      }
      const haystack = `${entry.title} ${entry.description} ${entry.keywords}`.toLowerCase();
      if (q && !haystack.includes(q)) continue;
      items.push({
        kind: "catalog",
        id: entry.id,
        title: entry.title,
        subtitle: entry.description,
        icon: entry.icon,
        badge: favorites.has(entry.id) ? "★" : null,
        run: () => openCatalogItem(entry),
      });
    }

    return items;
  }

  function renderPalette() {
    paletteItems = buildPaletteItems(paletteInput.value);
    if (paletteSelectedIndex >= paletteItems.length) paletteSelectedIndex = 0;

    if (!paletteItems.length) {
      paletteList.replaceChildren(el("p", "dw-palette__empty", "Ничего не найдено"));
      return;
    }

    const fragment = document.createDocumentFragment();
    paletteItems.forEach((item, index) => {
      const btn = el("button", `dw-palette__item${index === paletteSelectedIndex ? " is-selected" : ""}`);
      btn.type = "button";
      btn.dataset.dwPaletteIndex = String(index);
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(index === paletteSelectedIndex));
      const copy = el("span", "dw-palette__copy");
      copy.append(
        el("span", "dw-palette__title", item.title),
        el("span", "dw-palette__subtitle", item.subtitle),
      );
      btn.append(createIcon(item.icon, "dw-palette__icon"), copy);
      if (item.badge) {
        btn.append(el("span", "dw-palette__badge", item.badge));
      }
      fragment.append(btn);
    });
    paletteList.replaceChildren(fragment);
  }

  function openPalette() {
    if (!activeMode) return;
    closeFlyout();
    closeFavoritesPopover();
    closeContextMenu();
    paletteInput.value = "";
    paletteSelectedIndex = 0;
    renderPalette();
    paletteBackdrop.hidden = false;
    requestAnimationFrame(() => paletteInput.focus());
  }

  function closePalette() {
    if (paletteBackdrop.hidden) return;
    paletteBackdrop.hidden = true;
  }

  // --- Tab Right-Click Context Menu ---

  function openContextMenu(functionKey, clientX, clientY) {
    contextMenuTargetKey = functionKey;
    const catalogId = `fn:${functionKey}`;
    const isFav = favorites.has(catalogId);
    const idx = openFunctions.indexOf(functionKey);
    const hasOthers = openFunctions.length > 1;
    const hasRight = idx >= 0 && idx < openFunctions.length - 1;

    const actions = [
      { id: "fav", label: isFav ? "Убрать из избранного" : "Добавить в избранное", disabled: false },
      { id: "sep" },
      { id: "close", label: "Закрыть вкладку", disabled: false },
      { id: "close-others", label: "Закрыть другие", disabled: !hasOthers },
      { id: "close-right", label: "Закрыть справа", disabled: !hasRight },
      { id: "close-all", label: "Закрыть все", disabled: !openFunctions.length },
    ];

    const fragment = document.createDocumentFragment();
    for (const act of actions) {
      if (act.id === "sep") {
        fragment.append(el("div", "dw-context-menu__sep"));
        continue;
      }
      const btn = el("button", "dw-context-menu__item", act.label);
      btn.type = "button";
      btn.dataset.dwContextAction = act.id;
      btn.disabled = act.disabled;
      fragment.append(btn);
    }

    contextMenu.replaceChildren(fragment);
    contextMenu.hidden = false;

    const rect = contextMenu.getBoundingClientRect();
    const x = Math.min(clientX, window.innerWidth - rect.width - 8);
    const y = Math.min(clientY, window.innerHeight - rect.height - 8);
    contextMenu.style.left = `${Math.max(8, x)}px`;
    contextMenu.style.top = `${Math.max(8, y)}px`;
  }

  function closeContextMenu() {
    if (contextMenu.hidden) return;
    contextMenu.hidden = true;
    contextMenuTargetKey = null;
  }

  // --- Dynamic Context Observers (0 network cost, lightweight DOM reads) ---

  function syncRepairsContext() {
    const activeBtn = document.querySelector('#repairs-mode-switch [data-repairs-mode][aria-pressed="true"]');
    const mode = activeBtn?.dataset.repairsMode || "active";
    if (mode === "orders") {
      dynamicContext.repairs = { title: "Заказы покупателя", tag: null };
    } else if (mode === "archive") {
      dynamicContext.repairs = { title: "Архив заказов", tag: null };
    } else {
      dynamicContext.repairs = { title: "Заказ-наряды", tag: null };
    }
    if (activeMode) renderTabs();
  }

  function syncNomenclatureContext() {
    const activeBtn = document.querySelector('#nomenclature-search-menu [data-nomenclature-mode][aria-pressed="true"]');
    const mode = activeBtn?.dataset.nomenclatureMode || "text";
    if (mode === "oil") {
      dynamicContext.nomenclature = { title: "Номенклатура", tag: "Масло" };
    } else if (mode === "oem") {
      dynamicContext.nomenclature = { title: "Номенклатура", tag: "OEM" };
    } else {
      dynamicContext.nomenclature = { title: "Номенклатура", tag: null };
    }
    if (activeMode) renderTabs();
  }

  function syncCustomersContext() {
    const detailView = document.getElementById("customers-detail-view");
    const heroName = document.querySelector("#customers-card-hero .customer-card-hero__name, #customers-card-hero h2, #customers-card-hero h3");
    if (detailView && !detailView.hidden && heroName?.textContent?.trim()) {
      dynamicContext.customers = {
        title: "Покупатели",
        tag: truncateLabel(heroName.textContent.trim(), 18),
      };
    } else {
      dynamicContext.customers = { title: "Покупатели", tag: null };
    }
    if (activeMode) renderTabs();
  }

  const repairsSwitch = document.getElementById("repairs-mode-switch");
  if (repairsSwitch) {
    new MutationObserver(syncRepairsContext).observe(repairsSwitch, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-pressed"],
    });
  }

  const nomenclatureSearchMenu = document.getElementById("nomenclature-search-menu");
  if (nomenclatureSearchMenu) {
    new MutationObserver(syncNomenclatureContext).observe(nomenclatureSearchMenu, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-pressed"],
    });
  }

  const customersDetail = document.getElementById("customers-detail-view");
  const customersHero = document.getElementById("customers-card-hero");
  if (customersDetail && customersHero) {
    const customerObserver = new MutationObserver(syncCustomersContext);
    customerObserver.observe(customersDetail, { attributes: true, attributeFilter: ["hidden"] });
    customerObserver.observe(customersHero, { childList: true, subtree: true });
  }

  // --- Event Wiring ---

  allFunctionsBtn.addEventListener("click", () => {
    if (flyout.hidden) openFlyout();
    else closeFlyout();
  });

  newTabBtn.addEventListener("click", () => openFlyout());
  flyoutCloseBtn.addEventListener("click", () => closeFlyout());
  flyoutBackdrop.addEventListener("click", () => closeFlyout());
  flyoutSearchInput.addEventListener("input", () => renderFlyout(flyoutSearchInput.value));

  favoritesRailBtn.addEventListener("click", () => toggleFavoritesPopover());

  railToggleBtn.addEventListener("click", () => {
    railExpanded = !railExpanded;
    writePreference(RAIL_STORAGE_KEY, railExpanded ? "1" : "0");
    syncRailToggleVisual();
  });

  modeToggleBtn.addEventListener("click", () => {
    userEnabled = !userEnabled;
    writePreference(MODE_STORAGE_KEY, userEnabled ? "1" : "0");
    syncEnabledState();
  });

  commandTrigger.addEventListener("click", () => openPalette());
  backBtn.addEventListener("click", () => navigateHistory(-1));
  forwardBtn.addEventListener("click", () => navigateHistory(1));
  homeTabBtn.addEventListener("click", () => {
    if (activeView === "home" && openFunctions.length) {
      focusFunctionTab(activeFunctionKey && openFunctions.includes(activeFunctionKey) ? activeFunctionKey : openFunctions[0]);
    } else {
      showHomeView();
    }
  });

  // Delegated clicks inside Open Forms Tab Strip
  tabsList.addEventListener("click", (event) => {
    const closeBtn = event.target.closest(".dw-tab__close");
    const tabEl = event.target.closest(".dw-tab");
    if (!tabEl) return;

    if (tabEl.dataset.dwTabKind === "card") {
      const cardKey = tabEl.dataset.dwCardKey;
      const card = dockedCards.find((item) => item.key === cardKey);
      if (!card) return;
      if (closeBtn) {
        card.close?.();
      } else {
        card.onRestore?.(tabEl);
      }
      return;
    }

    const fnKey = tabEl.dataset.dwTabKey;
    if (!fnKey) return;
    if (closeBtn) {
      closeFunctionTab(fnKey);
    } else {
      focusFunctionTab(fnKey);
    }
  });

  // Middle-click to close tab
  tabsList.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    const tabEl = event.target.closest(".dw-tab");
    if (!tabEl) return;
    event.preventDefault();
    if (tabEl.dataset.dwTabKind === "card") {
      const card = dockedCards.find((item) => item.key === tabEl.dataset.dwCardKey);
      card?.close?.();
    } else if (tabEl.dataset.dwTabKey) {
      closeFunctionTab(tabEl.dataset.dwTabKey);
    }
  });

  // Right-click context menu on tabs
  tabsList.addEventListener("contextmenu", (event) => {
    const tabEl = event.target.closest(".dw-tab[data-dw-tab-kind='function']");
    if (!tabEl?.dataset.dwTabKey) return;
    event.preventDefault();
    openContextMenu(tabEl.dataset.dwTabKey, event.clientX, event.clientY);
  });

  // Mouse wheel horizontal scroll on tab strip
  tabsViewport.addEventListener("wheel", (event) => {
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && tabsViewport.scrollWidth > tabsViewport.clientWidth) {
      event.preventDefault();
      tabsViewport.scrollLeft += event.deltaY;
    }
  }, { passive: false });

  // Drag-and-drop tab reordering
  tabsList.addEventListener("dragstart", (event) => {
    const tabEl = event.target.closest(".dw-tab[data-dw-tab-kind='function']");
    if (!tabEl?.dataset.dwTabKey) return;
    draggingFnKey = tabEl.dataset.dwTabKey;
    tabEl.classList.add("is-dragging");
    event.dataTransfer?.setData("text/plain", draggingFnKey);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  });

  tabsList.addEventListener("dragover", (event) => {
    if (!draggingFnKey) return;
    const targetTab = event.target.closest(".dw-tab[data-dw-tab-kind='function']");
    if (!targetTab || targetTab.dataset.dwTabKey === draggingFnKey) return;
    event.preventDefault();
    for (const node of tabsList.querySelectorAll(".dw-tab.is-drop-before, .dw-tab.is-drop-after")) {
      node.classList.remove("is-drop-before", "is-drop-after");
    }
    const rect = targetTab.getBoundingClientRect();
    const before = event.clientX < rect.left + rect.width / 2;
    targetTab.classList.add(before ? "is-drop-before" : "is-drop-after");
  });

  tabsList.addEventListener("drop", (event) => {
    if (!draggingFnKey) return;
    const targetTab = event.target.closest(".dw-tab[data-dw-tab-kind='function']");
    if (!targetTab || targetTab.dataset.dwTabKey === draggingFnKey) return;
    event.preventDefault();
    const fromIdx = openFunctions.indexOf(draggingFnKey);
    const toIdx = openFunctions.indexOf(targetTab.dataset.dwTabKey);
    if (fromIdx < 0 || toIdx < 0) return;
    const rect = targetTab.getBoundingClientRect();
    const before = event.clientX < rect.left + rect.width / 2;
    const [moved] = openFunctions.splice(fromIdx, 1);
    const insertAt = openFunctions.indexOf(targetTab.dataset.dwTabKey) + (before ? 0 : 1);
    openFunctions.splice(insertAt, 0, moved);
    persistState();
    renderTabs();
  });

  tabsList.addEventListener("dragend", () => {
    draggingFnKey = null;
    for (const node of tabsList.querySelectorAll(".dw-tab.is-dragging, .dw-tab.is-drop-before, .dw-tab.is-drop-after")) {
      node.classList.remove("is-dragging", "is-drop-before", "is-drop-after");
    }
  });

  // Delegated clicks inside Flyout, Home View, and Favorites Popover
  const handleCatalogClick = (event) => {
    const starBtn = event.target.closest("[data-dw-star-id]");
    if (starBtn) {
      event.stopPropagation();
      toggleFavorite(starBtn.dataset.dwStarId);
      return;
    }
    const itemBtn = event.target.closest("[data-dw-catalog-id]");
    if (itemBtn) {
      const found = FORM_CATALOG.find((item) => item.id === itemBtn.dataset.dwCatalogId);
      if (found) openCatalogItem(found);
    }
  };
  flyout.addEventListener("click", handleCatalogClick);
  homeView.addEventListener("click", handleCatalogClick);
  favoritesPopover.addEventListener("click", handleCatalogClick);

  // Context menu actions
  contextMenu.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-dw-context-action]");
    if (!btn || btn.disabled || !contextMenuTargetKey) return;
    const key = contextMenuTargetKey;
    const action = btn.dataset.dwContextAction;
    closeContextMenu();
    if (action === "fav") toggleFavorite(`fn:${key}`);
    else if (action === "close") closeFunctionTab(key);
    else if (action === "close-others") closeOtherTabs(key);
    else if (action === "close-right") closeTabsToRight(key);
    else if (action === "close-all") closeAllTabs();
  });

  // Command palette events
  paletteBackdrop.addEventListener("click", (event) => {
    if (event.target === paletteBackdrop) closePalette();
  });
  paletteInput.addEventListener("input", () => {
    paletteSelectedIndex = 0;
    renderPalette();
  });
  paletteInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (paletteItems.length) {
        paletteSelectedIndex = (paletteSelectedIndex + 1) % paletteItems.length;
        renderPalette();
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (paletteItems.length) {
        paletteSelectedIndex = (paletteSelectedIndex - 1 + paletteItems.length) % paletteItems.length;
        renderPalette();
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = paletteItems[paletteSelectedIndex];
      if (chosen) {
        closePalette();
        chosen.run();
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      closePalette();
    }
  });
  paletteList.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-dw-palette-index]");
    if (!btn) return;
    const idx = Number(btn.dataset.dwPaletteIndex);
    const chosen = paletteItems[idx];
    if (chosen) {
      closePalette();
      chosen.run();
    }
  });

  // Close popovers on outside click
  document.addEventListener("pointerdown", (event) => {
    if (!contextMenu.hidden && !contextMenu.contains(event.target)) {
      closeContextMenu();
    }
    if (!favoritesPopover.hidden && !favoritesPopover.contains(event.target) && !favoritesRailBtn.contains(event.target)) {
      closeFavoritesPopover();
    }
  });

  // Global keyboard shortcuts (active only in Desktop Workspace Mode)
  document.addEventListener("keydown", (event) => {
    if (!activeMode) return;
    // Don't hijack shortcuts when a native modal <dialog> or auth screen is open
    const authScreen = document.getElementById("auth-screen");
    if (authScreen && !authScreen.hidden) return;

    const keyLower = event.key.toLowerCase();
    // Ctrl+K / Cmd+K — Quick Switcher
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (keyLower === "k" || event.code === "KeyK")) {
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (paletteBackdrop.hidden) openPalette();
      else closePalette();
      return;
    }

    if (event.key === "Escape") {
      if (!paletteBackdrop.hidden) { event.preventDefault(); closePalette(); return; }
      if (!flyout.hidden) { event.preventDefault(); closeFlyout(); return; }
      if (!favoritesPopover.hidden) { event.preventDefault(); closeFavoritesPopover(); return; }
      if (!contextMenu.hidden) { event.preventDefault(); closeContextMenu(); return; }
      return;
    }

    if (document.querySelector("dialog[open]")) return;

    // Alt+M — Toggle All Functions flyout
    if (event.altKey && !event.ctrlKey && !event.metaKey && (keyLower === "m" || event.code === "KeyM")) {
      event.preventDefault();
      if (flyout.hidden) openFlyout();
      else closeFlyout();
      return;
    }

    // Alt+W — Close active tab
    if (event.altKey && !event.ctrlKey && !event.metaKey && (keyLower === "w" || event.code === "KeyW")) {
      if (activeView === "function" && activeFunctionKey) {
        event.preventDefault();
        closeFunctionTab(activeFunctionKey);
      }
      return;
    }

    // Alt+ArrowLeft / Alt+ArrowRight — Back / Forward
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowLeft") {
      event.preventDefault();
      navigateHistory(-1);
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowRight") {
      event.preventDefault();
      navigateHistory(1);
    }
  });

  // Docked product cards synchronization
  const syncDockedCards = () => {
    dockedCards = getDockedCards();
    if (activeMode) renderTabs();
  };
  document.addEventListener("aggregator-dock-change", syncDockedCards);

  // Auth ready: load user-scoped open tabs & favorites, prune unauthorized entries
  const hydrateUserState = () => {
    const saved = loadUserWorkspaceState();
    const allowedKeys = Object.keys(FUNCTION_META).filter(isFunctionAllowed);
    favorites = new Set((saved?.favorites ?? []).filter((id) => {
      const item = FORM_CATALOG.find((entry) => entry.id === id);
      return item && isCatalogItemAllowed(item);
    }));
    recentIds = (saved?.recent ?? []).filter((id) => {
      const item = FORM_CATALOG.find((entry) => entry.id === id);
      return item && isCatalogItemAllowed(item);
    });

    const currentFn = getCurrentFunction?.();
    const restoredOpen = (saved?.openFunctions ?? []).filter((k) => allowedKeys.includes(k));
    if (currentFn && allowedKeys.includes(currentFn) && !restoredOpen.includes(currentFn)) {
      restoredOpen.unshift(currentFn);
    }
    if (!restoredOpen.length && allowedKeys.length) {
      restoredOpen.push(allowedKeys[0]);
    }
    openFunctions = restoredOpen;
    if (currentFn && allowedKeys.includes(currentFn)) {
      activeFunctionKey = currentFn;
    } else if (openFunctions.length) {
      activeFunctionKey = openFunctions[0];
    }

    // Reset navigation history for new user
    navHistory = activeFunctionKey ? [{ view: "function", key: activeFunctionKey }] : [];
    navIndex = navHistory.length - 1;
    updateHistoryButtons();
    syncRepairsContext();
    syncNomenclatureContext();
    syncCustomersContext();
    syncDockedCards();
    renderTabs();
    if (!homeView.hidden) renderHomeView();
  };

  document.addEventListener("aggregator-auth-ready", hydrateUserState);

  function syncEnabledState() {
    const shouldBeActive = mql.matches && userEnabled;
    activeMode = shouldBeActive;
    html.classList.toggle("desktop-workspace", shouldBeActive);
    syncModeToggleVisual();
    syncRailToggleVisual();

    if (shouldBeActive) {
      if (!openFunctions.length) {
        const cur = getCurrentFunction?.();
        if (cur && isFunctionAllowed(cur)) {
          openFunctions = [cur];
          activeFunctionKey = cur;
        }
      }
      renderTabs();
    } else {
      closeFlyout();
      closeFavoritesPopover();
      closeContextMenu();
      closePalette();
      if (!homeView.hidden) {
        homeView.hidden = true;
        activeView = "function";
        const fallback = (activeFunctionKey && isFunctionAllowed(activeFunctionKey))
          ? activeFunctionKey
          : Object.keys(FUNCTION_META).find(isFunctionAllowed);
        if (fallback) activateFunction(fallback);
      }
      // Restore normal active button highlight in classic layout
      for (const [key, btn] of railButtons) {
        const isAct = key === (getCurrentFunction?.() || activeFunctionKey);
        btn.classList.toggle("active", isAct);
        btn.setAttribute("aria-selected", String(isAct));
      }
    }
  }

  mql.addEventListener("change", syncEnabledState);

  // Initial hydrate & activation
  hydrateUserState();
  syncEnabledState();

  return {
    isActive: () => activeMode,
    onFunctionActivated(name) {
      if (!FUNCTION_META[name]) return;
      activeFunctionKey = name;
      activeView = "function";
      homeView.hidden = true;
      if (!openFunctions.includes(name) && isFunctionAllowed(name)) {
        openFunctions.push(name);
      }
      if (activeMode) {
        pushNavHistory({ view: "function", key: name });
        persistState();
        renderTabs();
        restoreScrollFor(name);
      }
    },
  };
}
