import {
  activateDesktopProductCard,
  closeDesktopProductCard,
  exitDesktopProductCardHost,
  getDesktopProductCards,
  restoreDesktopProductCards,
  suspendActiveDesktopProductCard,
} from "./product-card.js?v=pcard-redesign-3";
import {
  activateDesktopRepairOrder,
  closeDesktopRepairOrder,
  exitDesktopRepairOrderHost,
  getDesktopRepairOrders,
  restoreDesktopRepairOrders,
  suspendActiveDesktopRepairOrder,
} from "./repair-order-view.js?v=partial-import-17";
import {
  activateDesktopReceipt,
  activateDesktopRelatedDoc,
  closeDesktopReceipt,
  closeDesktopRelatedDoc,
  exitDesktopRelatedDocHost,
  getDesktopReceipts,
  getDesktopRelatedDocs,
  mountDesktopReceiptInto,
  openPriceSettingDocument,
  openReceiptDocument,
  suspendActiveDesktopRelatedDoc,
  unmountDesktopReceiptSplit,
} from "./documents.js";
import {
  activateDesktopInventory,
  closeDesktopInventory,
  getDesktopInventories,
  openInventoryDocument,
} from "./inventory-ui.js?v=inv-9";
import {
  activateDesktopSupplierOrder,
  closeDesktopSupplierOrder,
  getDesktopSupplierOrders,
  mountDesktopSupplierOrderInto,
  restoreDesktopSupplierOrderTabs,
  unmountDesktopSupplierOrderSplit,
} from "./supplier-orders-ui.js?v=partial-import-6";
import {
  activateDesktopPaymentDoc,
  closeDesktopPaymentDoc,
  exitDesktopPaymentDocHost,
  getDesktopPaymentDocs,
  suspendActiveDesktopPaymentDoc,
} from "./payment-documents-ui.js?v=pay-9";
import { getPricingAccess } from "./pricing-access.js";

const POINTER_FINE_MEDIA = "(hover: hover) and (pointer: fine)";
const MODE_STORAGE_KEY = "autoservice.desktopWorkspaceEnabled";
const RAIL_STORAGE_KEY = "autoservice.desktopRailMode";
const STATE_STORAGE_PREFIX = "autoservice.dw.state.v2";

function isPcCapableDevice() {
  try {
    const ua = window.navigator?.userAgent || "";
    if (window.navigator?.userAgentData?.mobile === true) return false;
    if (/Android|iPhone|iPod|Mobile|IEMobile|Opera Mini/i.test(ua)) return false;
    if (!window.matchMedia(POINTER_FINE_MEDIA).matches) return false;
    const screenW = Number(window.screen?.width) || 0;
    if (screenW > 0 && screenW <= 480) return false;
    return true;
  } catch {
    return false;
  }
}

const SVG_NS = "http://www.w3.org/2000/svg";

const ICONS = {
  home: [
    "M3.2 9.4 10 3.6l6.8 5.8",
    "M5 8.5V16.5h10V8.5",
    "M8.4 16.5v-4.2h3.2v4.2",
  ],
  sourcing: [
    "M9.2 15.2a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z",
    "m13.8 13.8 3.2 3.2",
    "M7.4 9.2h3.6M9.2 7.4v3.6",
  ],
  applicability: [
    "M4.2 10.6 5.5 6.8a1.6 1.6 0 0 1 1.5-1.1h6a1.6 1.6 0 0 1 1.5 1.1l1.3 3.8",
    "M3.2 10.6h13.6a1.2 1.2 0 0 1 1.2 1.2v3a.8.8 0 0 1-.8.8h-1.4v1.1h-2.1v-1.1H6.3v1.1H4.2v-1.1H2.8a.8.8 0 0 1-.8-.8v-3a1.2 1.2 0 0 1 1.2-1.2Z",
    "M5.7 13.1h.6M13.7 13.1h.6",
  ],
  sales: [
    "M3.2 7.2h13.6v9.3H3.2z",
    "M2.6 4.6h14.8v2.6H2.6z",
    "M10 4.6v11.9",
    "M10 4.6c-.4-1.4-2.4-2.1-3.1-1.1-.7 1 .8 1.9 3.1 1.1Z",
    "M10 4.6c.4-1.4 2.4-2.1 3.1-1.1.7 1-.8 1.9-3.1 1.1Z",
  ],
  purchasing: [
    "M3 5.5h9.5v8H3z",
    "M12.5 8h3l2 2.5v3h-5V8Z",
    "M6 15.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z",
    "M15 15.2a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z",
  ],
  warehouse: [
    "M3.5 6.4 10 3.2l6.5 3.2v7.2L10 16.8l-6.5-3.2V6.4Z",
    "M3.5 6.4 10 9.6l6.5-3.2",
    "M10 9.6v7.2",
  ],
  works: [
    "M12.8 4.4a3.4 3.4 0 0 0-4.4 4.4l-4.6 4.6a1.4 1.4 0 0 0 2 2l4.6-4.6a3.4 3.4 0 0 0 4.4-4.4l-1.9 1.9-2-2 1.9-1.9Z",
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
  company: [
    "M5 3.2v13.6",
    "M5 4.2h9.8l-2.1 3.4 2.1 3.4H5",
  ],
  salary: [
    "M6.5 4.2h4.6a3 3 0 1 1 0 6H6.5V4.2Z",
    "M6.5 10.2v6",
    "M4.5 10.2h5.2",
    "M4.5 13h5.2",
  ],
  dailyReports: [
    "M3.5 4.8h13v11.7h-13Z",
    "M7 2.8v3.2",
    "M13 2.8v3.2",
    "M3.5 8.2h13",
    "M6.8 11.4h6.4",
    "M6.8 14h4.2",
  ],
  tasks: [
    "M3.5 4.2h13v11.6h-13Z",
    "M6.5 9.8 8.9 12.2 13.5 7.4",
  ],
  reminders: [
    "M10 3.2a4.6 4.6 0 0 0-4.6 4.6v2.8L4 12.6c-.2.3 0 .8.4.8h11.2c.4 0 .6-.5.4-.8l-1.4-2V7.8A4.6 4.6 0 0 0 10 3.2Z",
    "M8.1 15.2a2 2 0 0 0 3.8 0",
  ],
  money: [
    "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Z",
    "M8 6h2.8a2.1 2.1 0 1 1 0 4.2H8V6Z",
    "M8 10.2v4.3",
    "M6.7 10.2h4.1",
    "M6.7 12.5h4.1",
  ],
  oil: [
    "M10 3.2S5.4 8.6 5.4 12a4.6 4.6 0 0 0 9.2 0c0-3.4-4.6-8.8-4.6-8.8Z",
  ],
  battery: [
    "M3 6.2h12.5a1.2 1.2 0 0 1 1.2 1.2v5.2a1.2 1.2 0 0 1-1.2 1.2H3a1.2 1.2 0 0 1-1.2-1.2V7.4A1.2 1.2 0 0 1 3 6.2Z",
    "M17.5 8.5v3",
    "M5.8 8.5v3M4.3 10h3",
    "M11 10h2.6",
  ],
  cart: [
    "M3 4.2h2.2l1.6 7.8h8.1l1.5-5.6H6.2",
    "M8.1 15.6a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Z",
    "M13.9 15.6a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Z",
  ],
  rmk: [
    "M4.2 3.6h11.6a1.2 1.2 0 0 1 1.2 1.2v5.4H3V4.8a1.2 1.2 0 0 1 1.2-1.2Z",
    "M2.6 10.2h14.8l.8 4.4a1.2 1.2 0 0 1-1.2 1.4H3a1.2 1.2 0 0 1-1.2-1.4l.8-4.4Z",
    "M6.4 6.2h7.2",
    "M6.5 13h2M11.5 13h2",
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
  card: [
    "M3.8 4.6h12.4v10.8H3.8z",
    "M6.8 8h6.4M6.8 11.4h4.2",
  ],
  tag: [
    "M3.5 9.8V4.2h5.6l7.2 7.2-5.6 5.6-7.2-7.2Z",
    "M6.8 7.5a.8.8 0 1 0 0-1.6.8.8 0 0 0 0 1.6Z",
  ],
  upload: [
    "M10 13.5V4.5",
    "m6.5 8 3.5-3.5L13.5 8",
    "M4 15.5h12",
  ],
  plus: ["M10 4.2v11.6", "M4.2 10h11.6"],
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
  chevron: ["M8 5.5 12.5 10 8 14.5"],
  workspace: [
    "M3.2 4.2h13.6v11.6H3.2z",
    "M7.4 4.2v11.6",
    "M3.2 9.8h4.2",
  ],
  printer: [
    "M5.5 6.8V3.2h9v3.6",
    "M5.5 14H4a1.4 1.4 0 0 1-1.4-1.4V8.2A1.4 1.4 0 0 1 4 6.8h12a1.4 1.4 0 0 1 1.4 1.4v4.4A1.4 1.4 0 0 1 16 14h-1.5",
    "M5.5 11.4h9v5.4h-9Z",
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
  markup: { key: "markup", title: "Проценка", tabButtonId: "markup-function-tab", sectionId: "markup-function", icon: "sourcing" },
  applicability: { key: "applicability", title: "Применимость", tabButtonId: "applicability-function-tab", sectionId: "applicability-function", icon: "applicability" },
  nomenclature: { key: "nomenclature", baseKey: "nomenclature", nomenclatureMode: "text", title: "Номенклатура", tabButtonId: "nomenclature-function-tab", sectionId: "nomenclature-function", icon: "warehouse" },
  "nomenclature:oem": { key: "nomenclature:oem", baseKey: "nomenclature", nomenclatureMode: "oem", title: "Поиск по OEM-артикулу", tabButtonId: "nomenclature-function-tab", sectionId: "nomenclature-function", icon: "search" },
  "nomenclature:oil": { key: "nomenclature:oil", baseKey: "nomenclature", nomenclatureMode: "oil", title: "Подбор масла по допускам", tabButtonId: "nomenclature-function-tab", sectionId: "nomenclature-function", icon: "oil" },
  brands: { key: "brands", title: "Бренды", tabButtonId: "brands-function-tab", sectionId: "brands-function", icon: "tag" },
  receipts: { key: "receipts", title: "Приходные накладные", tabButtonId: "receipts-function-tab", sectionId: "receipts-function", icon: "purchasing" },
  inventory: { key: "inventory", title: "Инвентаризации запасов", tabButtonId: "inventory-function-tab", sectionId: "inventory-function", icon: "warehouse" },
  "label-printing": {
    key: "label-printing",
    title: "Печать этикеток и ценников",
    tabButtonId: "label-printing-function-tab",
    permissionTabButtonId: "nomenclature-function-tab",
    sectionId: "label-printing-function",
    icon: "printer",
  },
  purchasing: { key: "purchasing", title: "Заказы поставщикам", tabButtonId: "purchasing-function-tab", sectionId: "purchasing-function", icon: "purchasing" },
  repairs: { key: "repairs", title: "Заказ-наряды", tabButtonId: "repairs-function-tab", sectionId: "repairs-function", icon: "works" },
  customers: { key: "customers", title: "Покупатели", tabButtonId: "customers-function-tab", sectionId: "customers-function", icon: "customers" },
  "vehicle-parts": { key: "vehicle-parts", title: "Запчасти по авто", tabButtonId: "vehicle-parts-function-tab", sectionId: "vehicle-parts-function", icon: "search" },
  rmk: { key: "rmk", title: "РМК (Касса)", tabButtonId: "rmk-function-tab", sectionId: "rmk-function", icon: "rmk" },
  batteries: {
    key: "batteries",
    title: "Аккумуляторы",
    tabButtonId: "batteries-function-tab",
    permissionTabButtonId: "nomenclature-function-tab",
    sectionId: "batteries-function",
    icon: "battery",
    ephemeral: true,
  },
  cart: {
    key: "cart",
    title: "Корзина поставщиков",
    tabButtonId: "cart-function-tab",
    permissionTabButtonId: "markup-function-tab",
    sectionId: "cart-function",
    icon: "cart",
    isAllowed: () => getPricingAccess().canUseCart,
  },
  history: {
    key: "history",
    title: "История заказов",
    tabButtonId: "history-function-tab",
    permissionTabButtonId: "markup-function-tab",
    sectionId: "history-function",
    icon: "history",
    isAllowed: () => getPricingAccess().canViewOrderHistory,
  },
  sales: { key: "sales", title: "Подарочные сертификаты", tabButtonId: "sales-function-tab", sectionId: "sales-function", icon: "sales" },
  money: { key: "money", title: "Банк и касса", tabButtonId: "money-function-tab", sectionId: "money-function", icon: "money" },
  employees: {
    key: "employees",
    title: "Сотрудники",
    tabButtonId: "employees-function-tab",
    permissionTabButtonId: "personnel-function-tab",
    sectionId: "employees-function",
    icon: "customers",
  },
  "daily-reports": {
    key: "daily-reports",
    title: "Ежедневные отчёты",
    tabButtonId: "daily-reports-function-tab",
    sectionId: "daily-reports-function",
    icon: "dailyReports",
    bypassTabVisibility: true,
    isAllowed: () => {
      const user = window.aggregatorAuthState?.user;
      if (!user) return false;
      return Boolean(user.isAdmin || user.dailyReportsSettings?.canView === true);
    },
  },
  salary: {
    key: "salary",
    title: "Заработная плата",
    tabButtonId: "salary-function-tab",
    permissionTabButtonId: "personnel-function-tab",
    sectionId: "salary-function",
    icon: "salary",
  },
  tasks: {
    key: "tasks",
    title: "Задачи",
    tabButtonId: "tasks-function-tab",
    sectionId: "tasks-function",
    icon: "tasks",
    bypassTabVisibility: true,
    isAllowed: () => Boolean(window.aggregatorAuthState?.user),
  },
  reminders: {
    key: "reminders",
    title: "Напоминания",
    tabButtonId: "reminders-function-tab",
    sectionId: "reminders-function",
    icon: "reminders",
    bypassTabVisibility: true,
    isAllowed: () => Boolean(window.aggregatorAuthState?.user),
  },
  personnel: { key: "personnel", title: "Валовая прибыль", tabButtonId: "personnel-function-tab", sectionId: "personnel-function", icon: "personnel" },
};

const baseFunctionKey = (key) => FUNCTION_META[key]?.baseKey || key;
const nomenclatureTabKeyForMode = (mode) => (
  mode === "oem" ? "nomenclature:oem" : mode === "oil" ? "nomenclature:oil" : "nomenclature"
);

// All launchable forms & actions in the aggregator
const FORM_ITEMS = {
  "fn:markup": {
    id: "fn:markup",
    functionKey: "markup",
    title: "Проценка",
    description: "Поиск запчастей и аналогов у поставщиков",
    icon: "sourcing",
    keywords: "проценка поиск поставщики цены аналоги артикул",
  },
  "fn:applicability": {
    id: "fn:applicability",
    functionKey: "applicability",
    title: "Применимость",
    description: "Подбор автомобилей по OEM-артикулам",
    icon: "applicability",
    keywords: "применимость oem авто модели каталог",
  },
  "act:cart": {
    id: "act:cart",
    functionKey: "cart",
    title: "Корзина поставщиков",
    description: "Оформление заказов у поставщиков",
    icon: "cart",
    keywords: "корзина заказ оформить поставщик",
    isAvailable: () => getPricingAccess().canUseCart,
  },
  "act:history": {
    id: "act:history",
    functionKey: "history",
    title: "История заказов",
    description: "Ранее оформленные заказы на сайтах поставщиков",
    icon: "history",
    keywords: "история заказов отмены сверка поставщики",
    isAvailable: () => getPricingAccess().canViewOrderHistory,
  },
  "fn:nomenclature": {
    id: "fn:nomenclature",
    functionKey: "nomenclature",
    title: "Номенклатура",
    description: "Обычный поиск, справочник товаров, остатки и цены 1С",
    icon: "warehouse",
    keywords: "номенклатура склад товары остатки цены каталог обычный поиск",
  },
  "fn:nomenclature:oil": {
    id: "fn:nomenclature:oil",
    functionKey: "nomenclature:oil",
    title: "Подбор масла по допускам",
    description: "SAE, API, ACEA, ILSAC, JASO и OEM-допуски",
    icon: "oil",
    keywords: "масло допуски sae api acea ilsac jaso 5w30 5w40",
    subMode: () => {
      window.setTimeout(() => document.getElementById("nomenclature-stock-query")?.focus(), 40);
    },
  },
  "fn:nomenclature:oem": {
    id: "fn:nomenclature:oem",
    functionKey: "nomenclature:oem",
    title: "Поиск по OEM-артикулу",
    description: "Найти товары склада по оригинальному номеру",
    icon: "search",
    keywords: "oem оем артикул номенклатура поиск оригинал",
    subMode: () => {
      window.setTimeout(() => document.getElementById("nomenclature-stock-query")?.focus(), 40);
    },
  },
  "act:create-product": {
    id: "act:create-product",
    functionKey: "nomenclature",
    title: "Создать товар",
    description: "Новая карточка номенклатуры в 1С",
    icon: "plus",
    keywords: "создать товар новая номенклатура карточка",
    isAction: true,
    run: () => document.getElementById("nomenclature-create-open")?.click(),
  },
  "act:oil-import": {
    id: "act:oil-import",
    functionKey: "nomenclature",
    title: "Импорт допусков масла",
    description: "Пакетное заполнение допусков по артикулам",
    icon: "upload",
    keywords: "импорт допусков масло пакетно",
    isAction: true,
    isAvailable: () => {
      const btn = document.getElementById("nomenclature-oil-import-open");
      return Boolean(btn && !btn.hidden);
    },
    run: () => document.getElementById("nomenclature-oil-import-open")?.click(),
  },
  "fn:receipts": {
    id: "fn:receipts", functionKey: "receipts", title: "Приходные накладные",
    description: "Поступления от поставщиков", icon: "purchasing", keywords: "накладные приход поставщик",
  },
  "fn:inventory": {
    id: "fn:inventory", functionKey: "inventory", title: "Инвентаризации запасов",
    description: "Пересчёт остатков, сканирование и согласование по складу", icon: "warehouse", keywords: "инвентаризация запасы склад пересчет сканер остатки отклонения",
  },
  "fn:label-printing": {
    id: "fn:label-printing",
    functionKey: "label-printing",
    title: "Печать этикеток и ценников",
    description: "Подбор товаров, сканирование штрихкодов и подготовка этикеток и ценников",
    icon: "printer",
    keywords: "печать этикеток ценников этикетки ценники штрихкод принтер склад сервис",
  },
  "fn:purchasing": {
    id: "fn:purchasing",
    functionKey: "purchasing",
    title: "Заказы поставщикам",
    description: "Документы заказов поставщикам из 1С",
    icon: "purchasing",
    keywords: "закупки заказы поставщикам 1с поступления",
  },
  "fn:repairs": {
    id: "fn:repairs",
    functionKey: "repairs",
    title: "Заказ-наряды",
    description: "Заказ-наряды, заказы покупателя и архив",
    icon: "works",
    keywords: "заказ наряды заказы покупателя архив ремонт сервис автомобили",
  },
  "fn:customers": {
    id: "fn:customers",
    functionKey: "customers",
    title: "Покупатели",
    description: "Контрагенты, договоры, история товаров и работ",
    icon: "customers",
    keywords: "покупатели клиенты контрагенты договоры история",
  },
  "fn:vehicle-parts": {
    id: "fn:vehicle-parts",
    functionKey: "vehicle-parts",
    title: "Проданные запчасти по авто",
    description: "Поиск проданных и установленных запчастей по марке и модели автомобиля",
    icon: "search",
    keywords: "марка модель авто автомобиль история установок проданные запчасти подбор",
  },
  "fn:rmk": {
    id: "fn:rmk",
    functionKey: "rmk",
    title: "РМК (Касса)",
    description: "Розничная продажа, возвраты, смены и отчёты о розничных продажах",
    icon: "cart",
    keywords: "рмк касса чек продажа возврат смена наличные карта сертификат сканер",
  },
  "fn:sales": {
    id: "fn:sales",
    functionKey: "sales",
    title: "Подарочные сертификаты",
    description: "Выпуск, пополнение и печать сертификатов",
    icon: "sales",
    keywords: "продажи подарочные сертификаты печать",
  },
  "fn:money": {
    id: "fn:money",
    functionKey: "money",
    title: "Банк и касса",
    description: "Журнал поступлений, расходов, перемещений и ведомость по счетам и кассам из 1С",
    icon: "money",
    keywords: "деньги банк касса поступления расходы перемещения ведомость остатки счет",
  },
  "fn:employees": {
    id: "fn:employees",
    functionKey: "employees",
    title: "Сотрудники",
    description: "Справочник сотрудников, должности, оклады и даты приёма из 1С",
    icon: "customers",
    keywords: "компания сотрудники штат оклад должность прием увольнение автомеханики",
  },
  "fn:daily-reports": {
    id: "fn:daily-reports",
    functionKey: "daily-reports",
    title: "Ежедневные отчёты",
    description: "Учёт выхода сотрудников на работу, часы смен и отклонения от нормы",
    icon: "dailyReports",
    keywords: "компания ежедневные отчеты табель смена часы выход сотрудники отработанное время",
  },
  "fn:salary": {
    id: "fn:salary",
    functionKey: "salary",
    title: "Заработная плата",
    description: "Расчёт зарплаты автомехаников (60% от работ, 40% компании) и детализация",
    icon: "salary",
    keywords: "компания заработная плата зарплата зп автомеханики 60 процентов работы начисления",
  },
  "fn:personnel": {
    id: "fn:personnel",
    functionKey: "personnel",
    title: "Валовая прибыль",
    description: "Показатели продаж и валовой прибыли по сотрудникам",
    icon: "personnel",
    keywords: "компания персонал валовая прибыль отчёты сотрудники",
  },
  "fn:tasks": {
    id: "fn:tasks",
    functionKey: "tasks",
    title: "Задачи",
    description: "Таск-менеджер: список задач сотрудников, чек-листы, отметки «Выполнено» / «Не выполнено»",
    icon: "tasks",
    keywords: "задачи таск менеджер список поручения чек лист выполнено не выполнено",
  },
  "act:create-task": {
    id: "act:create-task",
    functionKey: "tasks",
    title: "Создать задачу",
    description: "Поставить задачу сотруднику, должности или себе",
    icon: "plus",
    keywords: "создать задачу новая задача поручение",
    isAction: true,
    run: () => window.__aggregatorTasksBridge?.openCreate(),
  },
  "fn:reminders": {
    id: "fn:reminders",
    functionKey: "reminders",
    title: "Напоминания",
    description: "Личные и назначенные администратором напоминания, расписания и контроль исполнения",
    icon: "reminders",
    keywords: "напоминания задачи поручения контроль расписание повтор срок",
  },
  "act:create-reminder": {
    id: "act:create-reminder",
    functionKey: "reminders",
    title: "Создать напоминание",
    description: "Быстро поставить личное или командное напоминание",
    icon: "plus",
    keywords: "создать напоминание новая задача поручение",
    isAction: true,
    run: () => window.__aggregatorRemindersBridge?.openCreate(),
  },
  "act:settings": {
    id: "act:settings",
    functionKey: null,
    adminOnly: true,
    title: "Настройки агрегатора",
    description: "Поставщики, 1С, пользователи, оформление",
    icon: "settings",
    keywords: "настройки поставщики пользователи оформление 1с",
    isAction: true,
    run: () => document.getElementById("settings-toggle")?.click(),
  },
};

// 1C-style Unified Static Sections (top zone of left sidebar).
// Clicking a section opens THAT section's grouped menu panel right beside the sidebar.
const UNIFIED_SECTIONS = [
  {
    id: "sourcing",
    title: "Подбор",
    icon: "sourcing",
    columns: [
      {
        title: "Подбор запчастей",
        items: ["fn:markup", "fn:applicability", "fn:vehicle-parts"],
      },
      {
        title: "Заказы у поставщиков",
        items: ["act:cart", "act:history"],
      },
    ],
  },
  {
    id: "sales",
    title: "Продажи",
    icon: "sales",
    columns: [
      {
        title: "Продажи",
        items: ["fn:rmk", "fn:customers", "fn:sales"],
      },
      {
        title: "Товары и услуги",
        items: ["fn:nomenclature", "fn:nomenclature:oil"],
      },
    ],
  },
  {
    id: "purchasing",
    title: "Закупки",
    icon: "purchasing",
    columns: [
      {
        title: "Закупки",
        items: ["fn:purchasing", "fn:receipts", "act:cart", "act:history"],
      },
      {
        title: "Товары и услуги",
        items: ["fn:nomenclature", "act:create-product"],
      },
    ],
  },
  {
    id: "warehouse",
    title: "Склад",
    icon: "warehouse",
    columns: [
      {
        title: "Номенклатура",
        items: ["fn:nomenclature", "act:create-product", "fn:inventory"],
      },
      {
        title: "Подбор и сервис",
        items: ["fn:nomenclature:oil", "fn:nomenclature:oem", "fn:label-printing", "act:oil-import"],
      },
    ],
  },
  {
    id: "works",
    title: "Работы",
    icon: "works",
    columns: [
      {
        title: "Автосервис",
        items: ["fn:repairs", "fn:vehicle-parts"],
      },
      {
        title: "Клиенты",
        items: ["fn:customers"],
      },
    ],
  },
  {
    id: "money",
    title: "Деньги",
    icon: "money",
    columns: [
      {
        title: "Деньги",
        items: ["fn:money"],
      },
    ],
  },
  {
    id: "company",
    title: "Компания",
    icon: "company",
    columns: [
      {
        title: "Компания",
        items: ["fn:employees", "fn:daily-reports"],
      },
      {
        title: "Зарплата и аналитика",
        items: ["fn:salary", "fn:personnel"],
      },
    ],
  },
  {
    id: "tasks",
    title: "Задачи",
    icon: "tasks",
    columns: [
      {
        title: "Таск-менеджер",
        items: ["fn:tasks", "act:create-task"],
      },
    ],
  },
  {
    id: "reminders",
    title: "Напоминания",
    icon: "reminders",
    columns: [
      {
        title: "Напоминания по расписанию",
        items: ["fn:reminders", "act:create-reminder"],
      },
    ],
  },
];

function readBooleanPreference(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Ignore storage access errors.
  }
  return fallback;
}

function writePreference(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage access errors.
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
    const activeFunctionKey = typeof parsed.activeFunctionKey === "string" && FUNCTION_META[parsed.activeFunctionKey]
      ? parsed.activeFunctionKey
      : "";
    const activeView = parsed.activeView === "home" || parsed.activeView === "card" || parsed.activeView === "order"
      ? parsed.activeView
      : "function";
    const rawSubtabs = parsed.subtabs && typeof parsed.subtabs === "object" ? parsed.subtabs : {};
    const purchasingKeys = Array.isArray(rawSubtabs.purchasing?.keys)
      ? rawSubtabs.purchasing.keys.filter((k) => typeof k === "string" && k && !k.startsWith("new:")).slice(0, 6)
      : [];
    const purchasingActiveKey = typeof rawSubtabs.purchasing?.activeKey === "string" && !rawSubtabs.purchasing.activeKey.startsWith("new:")
      ? rawSubtabs.purchasing.activeKey
      : null;
    const savedCards = Array.isArray(rawSubtabs.cards)
      ? rawSubtabs.cards
        .filter((c) => c && typeof c.key === "string" && c.key.startsWith("/api/"))
        .slice(0, 12)
        .map((c) => ({
          key: c.key,
          title: typeof c.title === "string" ? c.title.slice(0, 200) : "Карточка товара",
          subtitle: typeof c.subtitle === "string" ? c.subtitle.slice(0, 100) : "",
        }))
      : [];
    const activeCardKey = typeof rawSubtabs.activeCardKey === "string" && rawSubtabs.activeCardKey.startsWith("/api/")
      ? rawSubtabs.activeCardKey
      : null;
    const savedOrders = Array.isArray(rawSubtabs.orders)
      ? rawSubtabs.orders
        .filter((o) => o && typeof o.key === "string" && o.key && !o.key.startsWith("draft:"))
        .slice(0, 12)
        .map((o) => ({
          key: o.key,
          title: typeof o.title === "string" ? o.title.slice(0, 200) : "",
          number: typeof o.number === "string" ? o.number.slice(0, 60) : "",
          documentType: o.documentType === "order" ? "order" : "workOrder",
          status: typeof o.status === "string" ? o.status.slice(0, 100) : "",
        }))
      : [];
    const activeOrderKey = typeof rawSubtabs.activeOrderKey === "string" && rawSubtabs.activeOrderKey && !rawSubtabs.activeOrderKey.startsWith("draft:")
      ? rawSubtabs.activeOrderKey
      : null;
    const receiptsActiveKey = typeof rawSubtabs.receipts?.activeKey === "string" && !rawSubtabs.receipts.activeKey.startsWith("new:")
      ? rawSubtabs.receipts.activeKey
      : null;
    const inventoryActiveKey = typeof rawSubtabs.inventory?.activeKey === "string" && !rawSubtabs.inventory.activeKey.startsWith("new:")
      ? rawSubtabs.inventory.activeKey
      : null;
    return {
      openFunctions: Array.isArray(parsed.openFunctions) ? parsed.openFunctions.filter((k) => typeof k === "string" && FUNCTION_META[k]) : [],
      activeFunctionKey,
      activeView,
      subtabs: {
        purchasing: { keys: purchasingKeys, activeKey: purchasingActiveKey },
        cards: savedCards,
        activeCardKey,
        orders: savedOrders,
        activeOrderKey,
        receipts: { activeKey: receiptsActiveKey },
        inventory: { activeKey: inventoryActiveKey },
      },
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites.filter((id) => typeof id === "string" && FORM_ITEMS[id]) : [],
      recent: Array.isArray(parsed.recent) ? parsed.recent.filter((id) => typeof id === "string" && FORM_ITEMS[id]) : [],
    };
  } catch {
    return null;
  }
}

function saveUserWorkspaceState(state) {
  try {
    window.localStorage.setItem(currentUserStorageKey(), JSON.stringify({
      openFunctions: state.openFunctions,
      activeFunctionKey: state.activeFunctionKey || "",
      activeView: state.activeView === "home" || state.activeView === "card" || state.activeView === "order"
        ? state.activeView
        : "function",
      subtabs: state.subtabs || undefined,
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
  if (typeof meta.isAllowed === "function" && !meta.isAllowed()) return false;
  if (meta.bypassTabVisibility) return true;
  const tabBtn = document.getElementById(meta.permissionTabButtonId || meta.tabButtonId);
  return Boolean(tabBtn && !tabBtn.hidden);
}

function isFormItemAllowed(item) {
  if (!item) return false;
  if (item.adminOnly) {
    const settingsBtn = document.getElementById("settings-toggle");
    if (!settingsBtn || settingsBtn.hidden) return false;
  }
  if (item.functionKey && !isFunctionAllowed(item.functionKey)) return false;
  if (typeof item.isAvailable === "function" && !item.isAvailable()) return false;
  return true;
}

function getAllowedSections() {
  const result = [];
  for (const section of UNIFIED_SECTIONS) {
    const columns = [];
    for (const col of section.columns) {
      const items = col.items.map((id) => FORM_ITEMS[id]).filter(isFormItemAllowed);
      if (items.length) columns.push({ title: col.title, items });
    }
    if (columns.length) {
      result.push({ ...section, columns });
    }
  }
  return result;
}

function truncateLabel(text, maxLen = 28) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function bootstrapDesktopWorkspace({ activateFunction, getCurrentFunction, syncVisibleFunctions }) {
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

  const pointerMql = window.matchMedia(POINTER_FINE_MEDIA);
  const phoneScreenCheckMql = window.matchMedia("(max-width: 480px)");
  let lastPcCapable = isPcCapableDevice();
  let userEnabled = readBooleanPreference(MODE_STORAGE_KEY, true);
  // Default expanded (212px) like 1C so both static sections and vertical open tabs are immediately legible
  let railCollapsed = readBooleanPreference(RAIL_STORAGE_KEY, false);
  let activeMode = false;

  // Workspace open-tabs & view state
  let openFunctions = [];
  let activeView = "function"; // "function" | "home" | "card" | "order"
  let activeFunctionKey = getCurrentFunction?.() || "markup";
  let lastFunctionKey = activeFunctionKey;
  let activeCardKey = null;
  let productCards = [];
  let activeOrderKey = null;
  let repairOrders = [];
  let activePaymentKey = null;
  let paymentDocs = [];
  let lastViewBeforePayment = null;
  let activeRelatedKey = null;
  let relatedDocs = [];
  let lastViewBeforeRelated = null;
  let receiptState = { tabs: [], activeKey: null };
  let inventoryState = { tabs: [], activeKey: null };
  let supplierOrderState = { tabs: [], activeKey: null };
  let returnOrderKeyAfterCard = null;
  const scrollByFunction = new Map();
  let favorites = new Set();
  let recentIds = [];
  let openFlyoutSectionId = null;

  // Navigation history (<- ->)
  let navHistory = [];
  let navIndex = -1;
  let navigatingHistory = false;

  // Dynamic context subtitles
  const dynamicContext = {
    repairs: { title: null, tag: null },
    nomenclature: { title: null, tag: null },
    customers: { title: null, tag: null },
  };

  let draggingFnKey = null;
  let splitGroups = []; // Array<{ id: string, direction: "vertical" | "horizontal", primary: PaneRef, secondary: PaneRef, ratio: number }>
  let activeSplitId = null;
  let splitSeq = 0;
  let splitSyncing = false;
  const getActiveSplit = () => (activeSplitId ? splitGroups.find((g) => g.id === activeSplitId) || null : null);
  const findSplitGroupById = (splitId) => (splitId ? splitGroups.find((g) => g.id === splitId) || null : null);
  const findSplitGroupForFunction = (fnKey) => splitGroups.find((g) => isPaneForFunction(g.primary, fnKey) || isPaneForFunction(g.secondary, fnKey)) || null;
  const findSplitGroupForCard = (cardKey) => splitGroups.find((g) => (g.primary.kind === "card" && g.primary.key === cardKey) || (g.secondary.kind === "card" && g.secondary.key === cardKey)) || null;
  const findSplitGroupForOrder = (orderKey) => splitGroups.find((g) => (g.primary.kind === "order" && g.primary.key === orderKey) || (g.secondary.kind === "order" && g.secondary.key === orderKey)) || null;
  const findSplitGroupForPane = (rawPane) => {
    const p = normalizePaneRef(rawPane);
    if (!p) return null;
    return splitGroups.find((g) => samePaneRef(g.primary, p) || samePaneRef(g.secondary, p)) || null;
  };

  // --- Build Desktop Shell DOM (strictly hidden unless html.desktop-workspace) ---

  // 1. Topbar controls injected into #auth-toolbar (history arrows, active title, Ctrl+K, mode toggle)
  const topNavGroup = el("div", "dw-topbar-nav");
  const backBtn = el("button", "dw-topbar-icon-btn");
  backBtn.type = "button";
  backBtn.id = "dw-nav-back";
  backBtn.title = "Назад (Alt+←)";
  backBtn.setAttribute("aria-label", "Предыдущая вкладка");
  backBtn.disabled = true;
  backBtn.append(createIcon("back"));

  const forwardBtn = el("button", "dw-topbar-icon-btn");
  forwardBtn.type = "button";
  forwardBtn.id = "dw-nav-forward";
  forwardBtn.title = "Вперёд (Alt+→)";
  forwardBtn.setAttribute("aria-label", "Следующая вкладка");
  forwardBtn.disabled = true;
  forwardBtn.append(createIcon("forward"));

  const activeTitleEl = el("span", "dw-topbar-title", "Проценка");
  activeTitleEl.id = "dw-active-title";

  const closeActiveBtn = el("button", "dw-topbar-icon-btn dw-topbar-close-btn");
  closeActiveBtn.type = "button";
  closeActiveBtn.id = "dw-close-active-tab";
  closeActiveBtn.title = "Закрыть текущую форму (Alt+W)";
  closeActiveBtn.setAttribute("aria-label", "Закрыть текущую форму");
  closeActiveBtn.append(createIcon("close"));

  topNavGroup.append(backBtn, forwardBtn, activeTitleEl, closeActiveBtn);

  const commandTrigger = el("button", "dw-topbar-search");
  commandTrigger.type = "button";
  commandTrigger.id = "dw-command-trigger";
  commandTrigger.setAttribute("aria-label", "Быстрый переход к форме (Ctrl+K)");
  commandTrigger.append(
    createIcon("search", "dw-topbar-search__icon"),
    el("span", "dw-topbar-search__text", "Поиск формы…"),
    el("kbd", "dw-kbd", "Ctrl+K"),
  );

  const modeToggleBtn = el("button", "dw-mode-toggle");
  modeToggleBtn.type = "button";
  modeToggleBtn.id = "dw-mode-toggle";
  modeToggleBtn.append(
    createIcon("workspace", "dw-mode-toggle__icon"),
    el("span", "dw-mode-toggle__label", "Мобильный вид"),
  );

  const brandEl = authToolbar.querySelector(".app-topbar__brand");
  if (brandEl?.nextSibling) {
    authToolbar.insertBefore(topNavGroup, brandEl.nextSibling);
  } else {
    authToolbar.prepend(topNavGroup);
  }
  const userBadgeEl = document.getElementById("auth-user-badge");
  if (userBadgeEl) {
    authToolbar.insertBefore(commandTrigger, userBadgeEl);
    authToolbar.insertBefore(modeToggleBtn, userBadgeEl);
  } else {
    authToolbar.append(commandTrigger, modeToggleBtn);
  }

  // 2. Two-Zone 1C-Style Left Sidebar (#dw-sidebar)
  //    Top zone: Unified Static Sections (#dw-sections-nav)
  //    Bottom zone: Open Tabs (#dw-open-panel) — Начальная страница + all opened forms & product cards
  const sidebar = el("aside", "dw-sidebar");
  sidebar.id = "dw-sidebar";
  sidebar.setAttribute("aria-label", "Навигация и открытые формы");

  const sectionsNav = el("nav", "dw-sections-nav");
  sectionsNav.id = "dw-sections-nav";
  sectionsNav.setAttribute("aria-label", "Разделы");

  const openPanel = el("section", "dw-open-panel");
  openPanel.id = "dw-open-panel";
  openPanel.setAttribute("aria-label", "Открытые вкладки");

  const rmkPinnedBtn = el("button", "dw-open-item dw-open-item--rmk");
  rmkPinnedBtn.type = "button";
  rmkPinnedBtn.id = "dw-rmk-tab";
  rmkPinnedBtn.title = "РМК (Касса)";
  rmkPinnedBtn.dataset.dwTooltip = "РМК (Касса)";
  rmkPinnedBtn.append(
    createIcon("rmk", "dw-open-item__icon"),
    el("span", "dw-open-item__title", "РМК (Касса)"),
  );

  const homeBtn = el("button", "dw-open-item dw-open-item--home");
  homeBtn.type = "button";
  homeBtn.id = "dw-home-tab";
  homeBtn.title = "Начальная страница";
  homeBtn.append(
    createIcon("home", "dw-open-item__icon"),
    el("span", "dw-open-item__title", "Начальная страница"),
  );

  const openTabsList = el("div", "dw-open-list");
  openTabsList.id = "dw-open-tabs-list";
  openTabsList.setAttribute("role", "tablist");
  openTabsList.setAttribute("aria-orientation", "vertical");
  openTabsList.setAttribute("aria-label", "Открытые вкладки");

  openPanel.append(rmkPinnedBtn, homeBtn, openTabsList);

  const sidebarFooter = el("div", "dw-sidebar-footer");
  const favoritesBtn = el("button", "dw-sidebar-footer__btn");
  favoritesBtn.type = "button";
  favoritesBtn.id = "dw-favorites-btn";
  favoritesBtn.title = "Избранные формы";
  favoritesBtn.setAttribute("aria-haspopup", "menu");
  favoritesBtn.setAttribute("aria-expanded", "false");
  favoritesBtn.append(createIcon("star", "dw-sidebar-footer__icon"), el("span", "dw-sidebar-footer__label", "Избранное"));

  const railToggleBtn = el("button", "dw-sidebar-footer__btn dw-sidebar-footer__toggle");
  railToggleBtn.type = "button";
  railToggleBtn.id = "dw-rail-toggle";
  const railToggleIconHost = el("span", "dw-sidebar-footer__icon");
  const railToggleLabel = el("span", "dw-sidebar-footer__label", "Свернуть");
  railToggleBtn.append(railToggleIconHost, railToggleLabel);

  sidebarFooter.append(favoritesBtn, railToggleBtn);
  sidebar.append(sectionsNav, openPanel, sidebarFooter);

  functionLayout.insertBefore(sidebar, functionContent);

  // 3. Home View & Product Card Workspace Host inside .function-content
  const homeView = el("section", "dw-home-view");
  homeView.id = "dw-home-view";
  homeView.hidden = true;
  homeView.setAttribute("aria-label", "Начальная страница");

  const productCardHost = el("div", "dw-product-card-host");
  productCardHost.id = "dw-product-card-host";
  productCardHost.hidden = true;

  const orderHost = el("div", "dw-order-host");
  orderHost.id = "dw-order-host";
  orderHost.hidden = true;

  const paymentHost = el("div", "dw-payment-host");
  paymentHost.id = "dw-payment-host";
  paymentHost.hidden = true;

  const relatedHost = el("div", "dw-related-host");
  relatedHost.id = "dw-related-host";
  relatedHost.hidden = true;

  const subtabHost = el("div", "dw-subtab-host business-document dg-ledger-section");
  subtabHost.id = "dw-subtab-host";
  subtabHost.hidden = true;

  // 3b. Split View Controls (slim pane bar + draggable resizer + drag-drop zone overlay)
  const splitBar = el("div", "dw-split-bar");
  splitBar.id = "dw-split-bar";
  splitBar.hidden = true;
  splitBar.setAttribute("aria-label", "Управление разделённым экраном");

  const splitResizer = el("div", "dw-split-resizer");
  splitResizer.id = "dw-split-resizer";
  splitResizer.hidden = true;
  splitResizer.setAttribute("role", "separator");
  splitResizer.title = "Перетащите для изменения размера · двойной клик — 50/50";

  const splitDropOverlay = el("div", "dw-split-drop-overlay");
  splitDropOverlay.id = "dw-split-drop-overlay";
  splitDropOverlay.hidden = true;
  splitDropOverlay.setAttribute("aria-label", "Выбор расположения формы");

  for (const [zone, label] of [
    ["left", "Слева (вертикально)"],
    ["right", "Справа (вертикально)"],
    ["top", "Сверху (горизонтально)"],
    ["bottom", "Снизу (горизонтально)"],
  ]) {
    const target = el("div", `dw-split-drop-zone dw-split-drop-zone--${zone}`);
    target.dataset.dwDropZone = zone;
    target.append(el("span", "dw-split-drop-zone__label", label));
    splitDropOverlay.append(target);
  }

  functionContent.prepend(splitBar, splitResizer, homeView, productCardHost, orderHost, paymentHost, relatedHost, subtabHost);
  document.body.append(splitDropOverlay);

  // 4. Section Flyout Panel (1C-style — opens for the clicked static section: Продажи / Закупки / Склад / Работы / Подбор / Персонал)
  const flyoutBackdrop = el("div", "dw-flyout-backdrop");
  flyoutBackdrop.id = "dw-flyout-backdrop";
  flyoutBackdrop.hidden = true;

  const flyout = el("aside", "dw-section-flyout");
  flyout.id = "dw-section-flyout";
  flyout.hidden = true;
  flyout.setAttribute("role", "dialog");
  flyout.setAttribute("aria-label", "Функции раздела");

  const flyoutHead = el("div", "dw-flyout__header");
  const flyoutTitle = el("h2", "dw-flyout__title");
  flyoutTitle.id = "dw-flyout-title";
  const flyoutCloseBtn = el("button", "dw-icon-btn dw-flyout__close");
  flyoutCloseBtn.type = "button";
  flyoutCloseBtn.setAttribute("aria-label", "Закрыть меню раздела");
  flyoutCloseBtn.append(createIcon("close"));
  flyoutHead.append(flyoutTitle, flyoutCloseBtn);

  const flyoutBody = el("div", "dw-flyout__grid");
  flyoutBody.id = "dw-flyout-grid";

  flyout.append(flyoutHead, flyoutBody);

  // 5. Favorites Quick Popover
  const favoritesPopover = el("div", "dw-favorites-popover");
  favoritesPopover.id = "dw-favorites-popover";
  favoritesPopover.hidden = true;
  favoritesPopover.setAttribute("role", "menu");
  favoritesPopover.setAttribute("aria-label", "Избранные формы");

  // 6. Right-click Context Menu for Open Tabs
  const contextMenu = el("div", "dw-context-menu");
  contextMenu.id = "dw-tab-context-menu";
  contextMenu.hidden = true;
  contextMenu.setAttribute("role", "menu");
  let contextTarget = null; // { kind: "function" | "card", key }

  // 6b. Hover-Stack Group Popover (shows list first, then opened child documents/cards/tabs)
  const groupPopover = el("div", "dw-group-popover");
  groupPopover.id = "dw-tab-group-popover";
  groupPopover.hidden = true;
  groupPopover.setAttribute("role", "menu");
  groupPopover.setAttribute("aria-label", "Открытые окна раздела");
  let hoveredGroupKey = null;
  let groupHideTimer = null;
  let closingGroupPopoverKey = null;
  let groupClosePinnedRect = null;
  let groupClosePinCleanup = null;

  // 7. Command Palette (Ctrl+K)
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
  paletteInput.placeholder = "Ответственный, контрагент, З-Н, З-П, архив, покупатель или форма…";
  paletteInput.autocomplete = "off";
  paletteInputWrap.append(paletteInput, el("kbd", "dw-kbd", "Esc"));

  const paletteList = el("div", "dw-palette__list");
  paletteList.id = "dw-palette-list";
  paletteList.setAttribute("role", "listbox");

  paletteCard.append(paletteInputWrap, paletteList);
  paletteBackdrop.append(paletteCard);

  document.body.append(flyoutBackdrop, flyout, favoritesPopover, contextMenu, groupPopover, paletteBackdrop);

  // --- Helpers ---

  function syncRailToggleVisual() {
    html.dataset.dwRail = railCollapsed ? "collapsed" : "expanded";
    railToggleIconHost.replaceChildren(createIcon(railCollapsed ? "expand" : "collapse"));
    railToggleLabel.textContent = railCollapsed ? "Развернуть" : "Свернуть";
    railToggleBtn.title = railCollapsed ? "Развернуть боковую панель" : "Свернуть боковую панель";
    railToggleBtn.setAttribute("aria-expanded", String(!railCollapsed));
  }

  function syncModeToggleVisual(pcCapable = isPcCapableDevice()) {
    html.classList.toggle("dw-pc-device", pcCapable);
    const label = modeToggleBtn.querySelector(".dw-mode-toggle__label");
    if (userEnabled && pcCapable) {
      if (label) label.textContent = "Мобильный вид";
      modeToggleBtn.title = "Переключить на мобильный вид интерфейса";
      modeToggleBtn.setAttribute("aria-label", "Переключить на мобильный вид интерфейса");
      modeToggleBtn.dataset.dwActive = "true";
    } else {
      if (label) label.textContent = "Вид ПК";
      modeToggleBtn.title = "Включить интерфейс компьютера (UI Kit ПК)";
      modeToggleBtn.setAttribute("aria-label", "Включить интерфейс компьютера (UI Kit ПК)");
      modeToggleBtn.dataset.dwActive = "false";
    }
    modeToggleBtn.hidden = !pcCapable;
  }

  let stateHydrated = false;
  let hydratingState = false;
  let restoringSubtabs = false;
  let restoredSubtabsForUser = null;

  function persistState() {
    if (!stateHydrated || hydratingState || restoringSubtabs) return;
    const purchasingKeys = (supplierOrderState.tabs || [])
      .map((t) => t?.key)
      .filter((k) => typeof k === "string" && k && !k.startsWith("new:"));
    const purchasingActiveKey = supplierOrderState.activeKey && !String(supplierOrderState.activeKey).startsWith("new:")
      ? supplierOrderState.activeKey
      : null;
    const receiptsActiveKey = receiptState.activeKey && !String(receiptState.activeKey).startsWith("new:")
      ? receiptState.activeKey
      : null;
    const inventoryActiveKey = inventoryState.activeKey && !String(inventoryState.activeKey).startsWith("new:")
      ? inventoryState.activeKey
      : null;
    saveUserWorkspaceState({
      openFunctions,
      activeFunctionKey: lastFunctionKey || activeFunctionKey || "",
      activeView: activeView === "home" || activeView === "card" || activeView === "order" ? activeView : "function",
      subtabs: {
        purchasing: { keys: purchasingKeys, activeKey: purchasingActiveKey },
        cards: (productCards || []).map((c) => ({
          key: c.key,
          title: c.title || "Карточка товара",
          subtitle: c.subtitle || "",
        })),
        activeCardKey: activeView === "card" ? activeCardKey : null,
        orders: (repairOrders || [])
          .filter((o) => o && typeof o.key === "string" && o.key && !o.key.startsWith("draft:"))
          .map((o) => ({
            key: o.key,
            title: o.title || "",
            number: o.number || "",
            documentType: o.documentType || "workOrder",
            status: o.status || "",
          })),
        activeOrderKey: activeView === "order" ? activeOrderKey : null,
        receipts: { activeKey: receiptsActiveKey },
        inventory: { activeKey: inventoryActiveKey },
      },
      favorites,
      recent: recentIds,
    });
  }

  function updateHistoryButtons() {
    backBtn.disabled = navIndex <= 0;
    forwardBtn.disabled = navIndex < 0 || navIndex >= navHistory.length - 1;
  }

  function pushNavHistory(entry) {
    if (navigatingHistory) return;
    const cur = navHistory[navIndex];
    if (cur && cur.view === entry.view && cur.key === entry.key) return;
    navHistory = navHistory.slice(0, navIndex + 1);
    navHistory.push(entry);
    if (navHistory.length > 40) navHistory = navHistory.slice(navHistory.length - 40);
    navIndex = navHistory.length - 1;
    updateHistoryButtons();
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
    requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: "instant" }));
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

  function samePaneRef(a, b) {
    if (!a || !b || a.kind !== b.kind) return false;
    if (a.kind === "subtab") return a.fnKey === b.fnKey && (a.subKey ?? null) === (b.subKey ?? null);
    return a.key === b.key;
  }

  function normalizePaneRef(pane) {
    if (!pane) return null;
    if (pane.kind === "function" && pane.key === "purchasing" && supplierOrderState.tabs.length) {
      return { kind: "subtab", fnKey: "purchasing", subKey: supplierOrderState.activeKey ?? null };
    }
    if (pane.kind === "function" && pane.key === "receipts" && receiptState.tabs.length) {
      return { kind: "subtab", fnKey: "receipts", subKey: receiptState.activeKey ?? null };
    }
    return { ...pane };
  }

  function canSplitPanes(rawA, rawB) {
    const a = normalizePaneRef(rawA);
    const b = normalizePaneRef(rawB);
    if (!a || !b || samePaneRef(a, b)) return false;
    if (a.kind === "card" && b.kind === "card") return false;
    if (a.kind === "order" && b.kind === "order") return false;
    if (a.kind === "function" && b.kind === "function" && baseFunctionKey(a.key) === baseFunctionKey(b.key)) return false;
    return true;
  }

  function isPaneForFunction(pane, fnKey) {
    if (!pane || !fnKey) return false;
    if (pane.kind === "function") return pane.key === fnKey;
    if (pane.kind === "subtab") return pane.fnKey === fnKey;
    return false;
  }

  function paneBaseFunctionKey(pane) {
    if (!pane) return null;
    if (pane.kind === "subtab") return pane.fnKey;
    if (pane.kind === "function") return baseFunctionKey(pane.key);
    return null;
  }

  function getPaneElement(pane) {
    if (!pane) return null;
    if (pane.kind === "card") return productCardHost;
    if (pane.kind === "order") return orderHost;
    if (pane.kind === "subtab") {
      if (pane.useSubtabHost) return subtabHost;
      const meta = FUNCTION_META[pane.fnKey];
      return meta ? document.getElementById(meta.sectionId) : null;
    }
    const meta = FUNCTION_META[pane.key];
    return meta ? document.getElementById(meta.sectionId) : null;
  }

  function getPaneIcon(pane) {
    if (!pane) return "document";
    if (pane.kind === "card") return "card";
    if (pane.kind === "order") return "document";
    if (pane.kind === "subtab") {
      if (pane.subKey === null) return FUNCTION_META[pane.fnKey]?.icon || "document";
      return "document";
    }
    return getTabDisplay(pane.key).icon;
  }

  function getPaneTitle(pane) {
    if (!pane) return "";
    if (pane.kind === "card") {
      const card = productCards.find((c) => c.key === pane.key);
      return card ? card.title : "Карточка номенклатуры";
    }
    if (pane.kind === "order") {
      const ord = repairOrders.find((o) => o.key === pane.key);
      return ord ? ord.fullTitle : "Заказ-наряд";
    }
    if (pane.kind === "subtab") {
      if (pane.fnKey === "purchasing") {
        if (!pane.subKey) return "Заказы поставщикам (список)";
        const sub = supplierOrderState.tabs.find((t) => t.key === pane.subKey);
        return sub?.title || "Заказ поставщику";
      }
      if (pane.fnKey === "receipts") {
        if (!pane.subKey) return "Приходные накладные (список)";
        const sub = receiptState.tabs.find((t) => t.key === pane.subKey);
        return sub?.fullTitle || sub?.title || "Приходная накладная";
      }
      return getTabDisplay(pane.fnKey).title;
    }
    if (pane.kind === "function") {
      if (pane.key === "purchasing" && supplierOrderState.activeKey) {
        const sub = supplierOrderState.tabs.find((t) => t.key === supplierOrderState.activeKey);
        if (sub?.title) return sub.title;
      }
      if (pane.key === "receipts" && receiptState.activeKey) {
        const sub = receiptState.tabs.find((t) => t.key === receiptState.activeKey);
        if (sub?.fullTitle || sub?.title) return sub.fullTitle || sub.title;
      }
      if (pane.key === "inventory" && inventoryState.activeKey) {
        const sub = inventoryState.tabs.find((t) => t.key === inventoryState.activeKey);
        if (sub?.title) return sub.title;
      }
    }
    return getTabDisplay(pane.key).title;
  }

  function getCurrentPaneRef() {
    const activeSplit = getActiveSplit();
    if (activeSplit) return activeSplit.primary;
    if (activeView === "card" && activeCardKey) return { kind: "card", key: activeCardKey };
    if (activeView === "order" && activeOrderKey) return { kind: "order", key: activeOrderKey };
    if (activeView === "function" && activeFunctionKey) {
      if (activeFunctionKey === "purchasing" && supplierOrderState.tabs.length) {
        return { kind: "subtab", fnKey: "purchasing", subKey: supplierOrderState.activeKey ?? null };
      }
      if (activeFunctionKey === "receipts" && receiptState.tabs.length) {
        return { kind: "subtab", fnKey: "receipts", subKey: receiptState.activeKey ?? null };
      }
      return { kind: "function", key: activeFunctionKey };
    }
    return null;
  }

  function unmountSubtabSplitHost() {
    unmountDesktopSupplierOrderSplit();
    unmountDesktopReceiptSplit();
    subtabHost.replaceChildren();
    subtabHost.hidden = true;
  }

  function clearSplitPaneAttributes({ preserveSubtabHost = false } = {}) {
    for (const node of functionContent.querySelectorAll("[data-dw-pane]")) {
      delete node.dataset.dwPane;
    }
    functionContent.classList.remove("dw-split-active", "dw-split--vertical", "dw-split--horizontal");
    functionContent.style.removeProperty("--dw-split-a");
    functionContent.style.removeProperty("--dw-split-b");
    splitBar.hidden = true;
    splitResizer.hidden = true;
    if (!preserveSubtabHost) {
      unmountSubtabSplitHost();
    }
  }

  function isPaneValid(pane) {
    if (!pane) return false;
    if (pane.kind === "card") return productCards.some((c) => c.key === pane.key);
    if (pane.kind === "order") return repairOrders.some((o) => o.key === pane.key);
    if (pane.kind === "subtab") {
      if (!isFunctionAllowed(pane.fnKey)) return false;
      if (!pane.subKey) return true;
      if (pane.fnKey === "purchasing") return supplierOrderState.tabs.some((t) => t.key === pane.subKey);
      if (pane.fnKey === "receipts") return receiptState.tabs.some((t) => t.key === pane.subKey);
      return true;
    }
    if (pane.kind === "function") {
      return Boolean(FUNCTION_META[pane.key] && isFunctionAllowed(pane.key) && openFunctions.includes(pane.key));
    }
    return false;
  }

  function suspendSplitView() {
    if (!activeSplitId) return;
    activeSplitId = null;
    clearSplitPaneAttributes();
  }

  function pruneInvalidSplitGroups() {
    if (!splitGroups.length) return;
    for (const group of [...splitGroups]) {
      const primaryValid = isPaneValid(group.primary);
      const secondaryValid = isPaneValid(group.secondary);
      if (primaryValid && secondaryValid) continue;
      if (activeSplitId === group.id) {
        const survivor = primaryValid ? group.primary : (secondaryValid ? group.secondary : null);
        exitSplit(survivor, group.id);
      } else {
        splitGroups = splitGroups.filter((g) => g.id !== group.id);
      }
    }
  }

  function renderSplitBar() {
    const activeSplit = getActiveSplit();
    if (!activeSplit) {
      splitBar.hidden = true;
      return;
    }
    splitBar.hidden = false;
    const isVert = activeSplit.direction === "vertical";

    const makePaneTag = (pane, slot) => {
      const wrap = el("div", `dw-split-bar__pane dw-split-bar__pane--${slot}`);
      wrap.append(el("span", "dw-split-bar__title", getPaneTitle(pane)));
      const closeBtn = el("button", "dw-split-bar__btn");
      closeBtn.type = "button";
      closeBtn.title = "Закрыть эту область";
      closeBtn.setAttribute("aria-label", `Закрыть область «${getPaneTitle(pane)}»`);
      closeBtn.append(createIcon("close"));
      closeBtn.addEventListener("click", () => {
        const cur = getActiveSplit();
        if (!cur) return;
        const survivor = slot === "primary" ? cur.secondary : cur.primary;
        exitSplit(survivor, cur.id);
      });
      wrap.append(closeBtn);
      return wrap;
    };

    const actions = el("div", "dw-split-bar__actions");
    const orientBtn = el("button", "dw-split-bar__mode-btn", isVert ? "Горизонтально" : "Вертикально");
    orientBtn.type = "button";
    orientBtn.id = "dw-split-toggle-dir";
    orientBtn.title = isVert ? "Расположить друг под другом" : "Расположить рядом по вертикали";
    orientBtn.addEventListener("click", () => {
      const cur = getActiveSplit();
      if (!cur) return;
      cur.direction = cur.direction === "vertical" ? "horizontal" : "vertical";
      syncSplitDom();
      renderOpenTabs();
    });

    const swapBtn = el("button", "dw-split-bar__mode-btn", "⇄");
    swapBtn.type = "button";
    swapBtn.title = "Поменять области местами";
    swapBtn.setAttribute("aria-label", "Поменять области местами");
    swapBtn.addEventListener("click", () => {
      const cur = getActiveSplit();
      if (!cur) return;
      const tmp = cur.primary;
      cur.primary = cur.secondary;
      cur.secondary = tmp;
      syncSplitDom();
      renderOpenTabs();
    });

    actions.append(orientBtn, swapBtn);
    splitBar.replaceChildren(makePaneTag(activeSplit.primary, "primary"), actions, makePaneTag(activeSplit.secondary, "secondary"));
  }

  function syncSplitDom() {
    const activeSplit = getActiveSplit();
    if (!activeSplit || !activeMode) {
      clearSplitPaneAttributes();
      return;
    }
    const elA = getPaneElement(activeSplit.primary);
    const elB = getPaneElement(activeSplit.secondary);
    if (!elA || !elB || elA === elB) {
      splitGroups = splitGroups.filter((g) => g.id !== activeSplit.id);
      activeSplitId = null;
      clearSplitPaneAttributes();
      return;
    }

    hideAllFunctionSections();
    homeView.hidden = true;
    productCardHost.hidden = true;
    orderHost.hidden = true;
    paymentHost.hidden = true;
    relatedHost.hidden = true;
    if (elA !== subtabHost && elB !== subtabHost) {
      subtabHost.hidden = true;
    }
    clearSplitPaneAttributes({ preserveSubtabHost: elA === subtabHost || elB === subtabHost });

    elA.hidden = false;
    elB.hidden = false;
    elA.dataset.dwPane = "primary";
    elB.dataset.dwPane = "secondary";

    const pct = Math.min(75, Math.max(25, Math.round((activeSplit.ratio ?? 0.5) * 100)));
    functionContent.style.setProperty("--dw-split-a", `${pct}%`);
    functionContent.style.setProperty("--dw-split-b", `${100 - pct}%`);
    functionContent.classList.add("dw-split-active", activeSplit.direction === "vertical" ? "dw-split--vertical" : "dw-split--horizontal");
    splitResizer.hidden = false;
    splitResizer.setAttribute("aria-orientation", activeSplit.direction === "vertical" ? "vertical" : "horizontal");

    // Keep BOTH visible function panes active after unhiding so secondary panes (e.g. Nomenclature) load and stay interactive.
    const visibleFnKeys = [];
    for (const pane of [activeSplit.primary, activeSplit.secondary]) {
      const baseFn = paneBaseFunctionKey(pane);
      if (baseFn && isFunctionAllowed(baseFn)) {
        visibleFnKeys.push(baseFn);
      }
    }
    if (typeof syncVisibleFunctions === "function") {
      syncVisibleFunctions(visibleFnKeys);
    }

    renderSplitBar();
    syncTopbarTitle();
  }

  function enterSplit(direction, rawPrimaryPane, rawSecondaryPane) {
    if (!activeMode || !rawPrimaryPane || !rawSecondaryPane) return;
    const primaryPane = { ...normalizePaneRef(rawPrimaryPane), useSubtabHost: false };
    const secondaryPane = { ...normalizePaneRef(rawSecondaryPane), useSubtabHost: false };
    if (!canSplitPanes(primaryPane, secondaryPane)) return;
    closeFlyout();
    hideGroupPopover();
    closeContextMenu();
    unmountSubtabSplitHost();

    // Remove only existing split groups that already contain either of these two panes,
    // preserving all other independent split pairs untouched.
    splitGroups = splitGroups.filter((g) => !(
      samePaneRef(g.primary, primaryPane) || samePaneRef(g.secondary, primaryPane)
      || samePaneRef(g.primary, secondaryPane) || samePaneRef(g.secondary, secondaryPane)
    ));

    // If splitting two sub-tabs from the SAME section (e.g. "Сверка заказов поставщикам" + "Заказы поставщикам (список)"),
    // mount the secondary pane into the dedicated #dw-subtab-host so both subtrees live simultaneously in the DOM!
    const sameSubtabSection = primaryPane.kind === "subtab"
      && secondaryPane.kind === "subtab"
      && primaryPane.fnKey === secondaryPane.fnKey;
    if (sameSubtabSection) {
      secondaryPane.useSubtabHost = true;
    }

    splitSyncing = true;
    try {
      for (const pane of [primaryPane, secondaryPane]) {
        if (pane.kind === "subtab" && isFunctionAllowed(pane.fnKey)) {
          if (!openFunctions.includes(pane.fnKey)) openFunctions.push(pane.fnKey);
          if (pane.useSubtabHost) {
            if (pane.fnKey === "purchasing") mountDesktopSupplierOrderInto(pane.subKey ?? null, subtabHost);
            else if (pane.fnKey === "receipts") mountDesktopReceiptInto(pane.subKey ?? null, subtabHost);
          } else {
            if (pane.fnKey === "purchasing") activateDesktopSupplierOrder(pane.subKey ?? null);
            else if (pane.fnKey === "receipts") activateDesktopReceipt(pane.subKey ?? null);
          }
        } else if (pane.kind === "function" && isFunctionAllowed(pane.key)) {
          if (!openFunctions.includes(pane.key)) openFunctions.push(pane.key);
          if (typeof syncVisibleFunctions !== "function") {
            activateFunction(baseFunctionKey(pane.key));
          }
          syncNomenclatureModeForTab(pane.key);
        } else if (pane.kind === "card") {
          activateDesktopProductCard(pane.key);
        } else if (pane.kind === "order") {
          activateDesktopRepairOrder(pane.key);
        }
      }
      const newGroup = { id: `split-${++splitSeq}`, direction, primary: primaryPane, secondary: secondaryPane, ratio: 0.5 };
      splitGroups.push(newGroup);
      activeSplitId = newGroup.id;
      if (primaryPane.kind === "subtab") {
        activeView = "function";
        activeFunctionKey = primaryPane.fnKey;
        lastFunctionKey = primaryPane.fnKey;
      } else if (primaryPane.kind === "function") {
        activeView = "function";
        activeFunctionKey = primaryPane.key;
        lastFunctionKey = primaryPane.key;
      } else if (primaryPane.kind === "order") {
        activeView = "order";
        activeOrderKey = primaryPane.key;
      } else {
        activeView = "card";
        activeCardKey = primaryPane.key;
      }
    } finally {
      splitSyncing = false;
    }
    persistState();
    syncSplitDom();
    renderOpenTabs();
  }

  function resumeSplitGroup(group, { pushHistory = true } = {}) {
    if (!activeMode || !group) return false;
    if (!isPaneValid(group.primary) || !isPaneValid(group.secondary)) {
      pruneInvalidSplitGroups();
      return false;
    }
    if (activeSplitId === group.id) {
      syncSplitDom();
      return true;
    }
    closeFlyout();
    hideGroupPopover();
    closeContextMenu();
    if (activeView === "function") saveCurrentScroll();
    const wasCard = activeView === "card";
    const wasOrder = activeView === "order";
    const wasPayment = activeView === "payment";
    const wasRelated = activeView === "related";

    clearSplitPaneAttributes();
    splitSyncing = true;
    try {
      const hasCard = group.primary.kind === "card" || group.secondary.kind === "card";
      const hasOrder = group.primary.kind === "order" || group.secondary.kind === "order";
      if (wasCard && !hasCard) suspendActiveDesktopProductCard();
      if (wasOrder && !hasOrder) suspendActiveDesktopRepairOrder();
      if (wasPayment) suspendActiveDesktopPaymentDoc();
      if (wasRelated) suspendActiveDesktopRelatedDoc();

      paymentHost.hidden = true;
      relatedHost.hidden = true;
      activePaymentKey = null;
      activeRelatedKey = null;
      if (!hasCard) activeCardKey = null;
      if (!hasOrder) activeOrderKey = null;

      for (const pane of [group.primary, group.secondary]) {
        if (pane.kind === "subtab" && isFunctionAllowed(pane.fnKey)) {
          if (!openFunctions.includes(pane.fnKey)) openFunctions.push(pane.fnKey);
          if (pane.useSubtabHost) {
            if (pane.fnKey === "purchasing") mountDesktopSupplierOrderInto(pane.subKey ?? null, subtabHost);
            else if (pane.fnKey === "receipts") mountDesktopReceiptInto(pane.subKey ?? null, subtabHost);
          } else {
            if (pane.fnKey === "purchasing") activateDesktopSupplierOrder(pane.subKey ?? null);
            else if (pane.fnKey === "receipts") activateDesktopReceipt(pane.subKey ?? null);
          }
        } else if (pane.kind === "function" && isFunctionAllowed(pane.key)) {
          if (!openFunctions.includes(pane.key)) openFunctions.push(pane.key);
          if (typeof syncVisibleFunctions !== "function") {
            activateFunction(baseFunctionKey(pane.key));
          }
          syncNomenclatureModeForTab(pane.key);
        } else if (pane.kind === "card") {
          activeCardKey = pane.key;
          activateDesktopProductCard(pane.key);
        } else if (pane.kind === "order") {
          activeOrderKey = pane.key;
          activateDesktopRepairOrder(pane.key);
        }
      }

      const primaryPane = group.primary;
      if (primaryPane.kind === "subtab") {
        activeView = "function";
        activeFunctionKey = primaryPane.fnKey;
        lastFunctionKey = primaryPane.fnKey;
      } else if (primaryPane.kind === "function") {
        activeView = "function";
        activeFunctionKey = primaryPane.key;
        lastFunctionKey = primaryPane.key;
      } else if (primaryPane.kind === "order") {
        activeView = "order";
        activeOrderKey = primaryPane.key;
      } else {
        activeView = "card";
        activeCardKey = primaryPane.key;
      }
      activeSplitId = group.id;
    } finally {
      splitSyncing = false;
    }
    if (pushHistory) {
      const primaryPane = group.primary;
      if (primaryPane.kind === "card") pushNavHistory({ view: "card", key: primaryPane.key });
      else if (primaryPane.kind === "order") pushNavHistory({ view: "order", key: primaryPane.key });
      else if (primaryPane.kind === "subtab") pushNavHistory({ view: "function", key: primaryPane.fnKey });
      else if (primaryPane.kind === "function") pushNavHistory({ view: "function", key: primaryPane.key });
    }
    persistState();
    syncSplitDom();
    renderStaticSections();
    renderOpenTabs();
    return true;
  }

  function exitSplit(focusPane = null, splitId = null) {
    const targetId = splitId || activeSplitId;
    const group = findSplitGroupById(targetId);
    if (!group) return;
    const wasActive = activeSplitId === group.id;
    const target = focusPane || group.primary;
    splitGroups = splitGroups.filter((g) => g.id !== group.id);
    if (!wasActive) {
      renderOpenTabs();
      return;
    }
    activeSplitId = null;
    clearSplitPaneAttributes();
    if (target?.kind === "subtab" && isFunctionAllowed(target.fnKey)) {
      focusFunctionTab(target.fnKey, { pushHistory: false });
      if (target.fnKey === "purchasing") activateDesktopSupplierOrder(target.subKey ?? null);
      else if (target.fnKey === "receipts") activateDesktopReceipt(target.subKey ?? null);
    } else if (target?.kind === "card" && productCards.some((c) => c.key === target.key)) {
      focusCardTab(target.key, { pushHistory: false });
    } else if (target?.kind === "order" && repairOrders.some((o) => o.key === target.key)) {
      focusOrderTab(target.key, { pushHistory: false });
    } else if (target?.kind === "function" && isFunctionAllowed(target.key)) {
      focusFunctionTab(target.key, { pushHistory: false });
    } else if (openFunctions.length) {
      focusFunctionTab(openFunctions[0], { pushHistory: false });
    } else {
      showHomeView({ pushHistory: false });
    }
  }

  splitResizer.addEventListener("pointerdown", (event) => {
    if (!getActiveSplit() || event.button !== 0) return;
    event.preventDefault();
    splitResizer.setPointerCapture(event.pointerId);
    const rect = functionContent.getBoundingClientRect();
    const barHeight = splitBar.getBoundingClientRect().height || 30;
    const onMove = (moveEv) => {
      const activeSplit = getActiveSplit();
      if (!activeSplit) return;
      const ratio = activeSplit.direction === "vertical"
        ? (moveEv.clientX - rect.left) / Math.max(1, rect.width)
        : (moveEv.clientY - rect.top - barHeight) / Math.max(1, rect.height - barHeight);
      activeSplit.ratio = Math.min(0.75, Math.max(0.25, ratio));
      const pct = Math.round(activeSplit.ratio * 100);
      functionContent.style.setProperty("--dw-split-a", `${pct}%`);
      functionContent.style.setProperty("--dw-split-b", `${100 - pct}%`);
    };
    const onUp = () => {
      splitResizer.removeEventListener("pointermove", onMove);
      splitResizer.removeEventListener("pointerup", onUp);
      splitResizer.removeEventListener("pointercancel", onUp);
    };
    splitResizer.addEventListener("pointermove", onMove);
    splitResizer.addEventListener("pointerup", onUp);
    splitResizer.addEventListener("pointercancel", onUp);
  });
  splitResizer.addEventListener("dblclick", () => {
    const activeSplit = getActiveSplit();
    if (!activeSplit) return;
    activeSplit.ratio = 0.5;
    syncSplitDom();
  });

  function syncTopbarTitle() {
    const activeSplit = getActiveSplit();
    if (activeSplit) {
      const label = `${getPaneTitle(activeSplit.primary)}  |  ${getPaneTitle(activeSplit.secondary)}`;
      activeTitleEl.textContent = label;
      activeTitleEl.title = label;
      closeActiveBtn.hidden = false;
      return;
    }
    if (activeView === "home") {
      activeTitleEl.textContent = "Начальная страница";
      activeTitleEl.title = "Начальная страница";
      closeActiveBtn.hidden = true;
      return;
    }
    closeActiveBtn.hidden = false;
    if (activeView === "card" && activeCardKey) {
      const card = productCards.find((c) => c.key === activeCardKey);
      const label = card ? `${card.title} (Номенклатура)` : "Карточка номенклатуры";
      activeTitleEl.textContent = label;
      activeTitleEl.title = label;
      return;
    }
    if (activeView === "order" && activeOrderKey) {
      const ord = repairOrders.find((o) => o.key === activeOrderKey);
      const label = ord ? `${ord.fullTitle}${ord.subtitle ? ` · ${ord.subtitle}` : ""}` : "Заказ-наряд";
      activeTitleEl.textContent = label;
      activeTitleEl.title = label;
      return;
    }
    if (activeView === "payment" && activePaymentKey) {
      const pay = paymentDocs.find((p) => p.key === activePaymentKey);
      const label = pay ? `${pay.title}${pay.subtitle ? ` · ${pay.subtitle}` : ""}` : "Платёжный документ";
      activeTitleEl.textContent = label;
      activeTitleEl.title = label;
      return;
    }
    if (activeView === "related" && activeRelatedKey) {
      const rel = relatedDocs.find((r) => r.key === activeRelatedKey);
      const label = rel ? `${rel.title}${rel.subtitle ? ` · ${rel.subtitle}` : ""}` : "Связанные документы";
      activeTitleEl.textContent = label;
      activeTitleEl.title = label;
      return;
    }
    if (activeView === "function" && activeFunctionKey === "receipts" && receiptState.activeKey) {
      const rec = receiptState.tabs.find((t) => t.key === receiptState.activeKey);
      if (rec) {
        const label = rec.subtitle ? `${rec.fullTitle} · ${rec.subtitle}` : rec.fullTitle;
        activeTitleEl.textContent = label;
        activeTitleEl.title = label;
        return;
      }
    }
    if (activeView === "function" && activeFunctionKey === "inventory" && inventoryState.activeKey) {
      const inv = inventoryState.tabs.find((t) => t.key === inventoryState.activeKey);
      if (inv) {
        const label = inv.subtitle ? `${inv.title} · ${inv.subtitle}` : inv.title;
        activeTitleEl.textContent = label;
        activeTitleEl.title = label;
        return;
      }
    }
    if (activeView === "function" && activeFunctionKey === "purchasing" && supplierOrderState.activeKey) {
      const ord = supplierOrderState.tabs.find((t) => t.key === supplierOrderState.activeKey);
      if (ord) {
        activeTitleEl.textContent = ord.title;
        activeTitleEl.title = ord.title;
        return;
      }
    }
    const display = getTabDisplay(activeFunctionKey);
    const full = display.tag ? `${display.title} · ${display.tag}` : display.title;
    activeTitleEl.textContent = full;
    activeTitleEl.title = full;
  }

  function hideAllFunctionSections() {
    for (const meta of Object.values(FUNCTION_META)) {
      const section = document.getElementById(meta.sectionId);
      if (section) section.hidden = true;
    }
  }

  // --- Render Top Zone: Unified 1C Static Sections ---

  function renderStaticSections() {
    const allowed = getAllowedSections();
    const isSingle = functionLayout.classList.contains("function-layout--single");
    sidebar.hidden = isSingle && productCards.length === 0 && repairOrders.length === 0 && paymentDocs.length === 0 && relatedDocs.length === 0;

    const fragment = document.createDocumentFragment();
    for (const sec of allowed) {
      const isFlyoutOpen = openFlyoutSectionId === sec.id && !flyout.hidden;
      const btn = el("button", `dw-section-btn${isFlyoutOpen ? " is-open" : ""}`);
      btn.type = "button";
      btn.dataset.dwSectionId = sec.id;
      btn.dataset.dwTooltip = sec.title;
      btn.title = sec.title;
      btn.setAttribute("aria-haspopup", "dialog");
      btn.setAttribute("aria-expanded", String(isFlyoutOpen));
      btn.append(
        createIcon(sec.icon, "dw-section-btn__icon"),
        el("span", "dw-section-btn__label", sec.title),
        createIcon("chevron", "dw-section-btn__chevron"),
      );
      fragment.append(btn);
    }
    sectionsNav.replaceChildren(fragment);
  }

  // --- Build Grouped Children for Each Open Tab (list first, then opened docs/cards/subtabs) ---

  function getGroupItemsForFunction(functionKey) {
    const display = getTabDisplay(functionKey);
    const items = [];

    if (functionKey === "nomenclature") {
      items.push({
        kind: "list",
        paneRef: { kind: "function", key: "nomenclature" },
        title: "Номенклатура (список)",
        subtitle: display.tag || "Справочник товаров и остатки",
        icon: "warehouse",
        isActive: activeView === "function" && activeFunctionKey === "nomenclature",
        onSelect: () => focusFunctionTab("nomenclature"),
      });
      for (const card of productCards) {
        items.push({
          kind: "card",
          cardKey: card.key,
          paneRef: { kind: "card", key: card.key },
          title: card.title,
          subtitle: card.badge?.text || card.subtitle || "Карточка номенклатуры",
          icon: "card",
          hasDraft: card.hasDraft,
          isActive: activeView === "card" && activeCardKey === card.key,
          onSelect: () => focusCardTab(card.key),
          onClose: () => closeCardTab(card.key),
        });
      }
      return items;
    }

    if (functionKey === "repairs") {
      if (repairOrders.length) {
        items.push({
          kind: "list",
          paneRef: { kind: "function", key: "repairs" },
          title: "Заказ-наряды (список)",
          subtitle: "Активные, заказы покупателя, архив",
          icon: "works",
          isActive: activeView === "function" && activeFunctionKey === "repairs",
          onSelect: () => focusFunctionTab("repairs"),
        });
        for (const ord of repairOrders) {
          items.push({
            kind: "order",
            orderKey: ord.key,
            paneRef: { kind: "order", key: ord.key },
            title: ord.title,
            subtitle: ord.isDirty
              ? `Не сохранено · ${ord.subtitle || ord.number}`
              : (ord.subtitle || ord.status || ord.number || "Документ 1С"),
            icon: "document",
            hasDraft: ord.isDirty,
            isActive: activeView === "order" && activeOrderKey === ord.key,
            onSelect: () => focusOrderTab(ord.key),
            onClose: () => closeOrderTab(ord.key),
          });
        }
      }
      return items;
    }

    if (functionKey === "receipts") {
      if (receiptState.tabs.length) {
        items.push({
          kind: "list",
          paneRef: { kind: "subtab", fnKey: "receipts", subKey: null },
          title: "Приходные накладные (список)",
          subtitle: "Журнал поступлений из 1С",
          icon: "purchasing",
          isActive: activeView === "function" && activeFunctionKey === "receipts" && !receiptState.activeKey,
          onSelect: () => {
            focusFunctionTab("receipts");
            activateDesktopReceipt(null);
          },
        });
        for (const tab of receiptState.tabs) {
          items.push({
            kind: "sub",
            paneRef: { kind: "subtab", fnKey: "receipts", subKey: tab.key },
            title: tab.title,
            subtitle: tab.isDirty ? `Не сохранено · ${tab.subtitle}` : tab.subtitle,
            icon: "document",
            hasDraft: tab.isDirty,
            isActive: activeView === "function" && activeFunctionKey === "receipts" && receiptState.activeKey === tab.key,
            onSelect: () => {
              focusFunctionTab("receipts", { skipSectionRefresh: true });
              activateDesktopReceipt(tab.key);
            },
            onClose: () => closeDesktopReceipt(tab.key),
          });
        }
      }
      return items;
    }

    if (functionKey === "inventory") {
      if (inventoryState.tabs.length) {
        items.push({
          kind: "list",
          title: "Инвентаризации запасов (список)",
          subtitle: "Журнал инвентаризаций из 1С",
          icon: "warehouse",
          isActive: activeView === "function" && activeFunctionKey === "inventory" && !inventoryState.activeKey,
          onSelect: () => {
            focusFunctionTab("inventory");
            activateDesktopInventory(null);
          },
        });
        for (const tab of inventoryState.tabs) {
          items.push({
            kind: "sub",
            title: tab.title,
            subtitle: tab.isDirty ? `Не сохранено · ${tab.subtitle}` : tab.subtitle,
            icon: "document",
            hasDraft: tab.isDirty,
            isActive: activeView === "function" && activeFunctionKey === "inventory" && inventoryState.activeKey === tab.key,
            onSelect: () => {
              focusFunctionTab("inventory", { skipSectionRefresh: true });
              activateDesktopInventory(tab.key);
            },
            onClose: () => closeDesktopInventory(tab.key),
          });
        }
      }
      return items;
    }

    if (functionKey === "purchasing") {
      if (supplierOrderState.tabs.length) {
        items.push({
          kind: "list",
          paneRef: { kind: "subtab", fnKey: "purchasing", subKey: null },
          title: "Заказы поставщикам (список)",
          subtitle: "Журнал заказов поставщикам 1С",
          icon: "purchasing",
          isActive: activeView === "function" && activeFunctionKey === "purchasing" && !supplierOrderState.activeKey,
          onSelect: () => {
            focusFunctionTab("purchasing");
            activateDesktopSupplierOrder(null);
          },
        });
        for (const tab of supplierOrderState.tabs) {
          items.push({
            kind: "sub",
            paneRef: { kind: "subtab", fnKey: "purchasing", subKey: tab.key },
            title: tab.title,
            subtitle: tab.subtitle || (tab.isDirty ? "Не сохранено" : (tab.posted ? "Проведён" : "Черновик")),
            icon: "document",
            hasDraft: tab.isDirty,
            isActive: activeView === "function" && activeFunctionKey === "purchasing" && supplierOrderState.activeKey === tab.key,
            onSelect: () => {
              focusFunctionTab("purchasing", { skipSectionRefresh: true });
              activateDesktopSupplierOrder(tab.key);
            },
            onClose: () => closeDesktopSupplierOrder(tab.key),
          });
        }
      }
      return items;
    }

    if (functionKey === "customers") {
      const bridge = window.__aggregatorCustomersBridge;
      const state = bridge?.getOpenState?.();
      if (state?.open) {
        const isCustomersActive = activeView === "function" && activeFunctionKey === "customers";
        items.push({
          kind: "list",
          title: "Список покупателей",
          subtitle: "Все контрагенты",
          icon: "customers",
          isActive: false,
          onSelect: () => {
            focusFunctionTab("customers", { skipSectionRefresh: true });
            bridge.closeCustomer?.();
          },
        });
        items.push({
          kind: "sub",
          title: state.customerTitle || dynamicContext.customers.tag || "Покупатель",
          subtitle: state.customerSubtitle || "Карточка покупателя",
          icon: "document",
          isActive: isCustomersActive && !state.contractActive,
          onSelect: () => {
            focusFunctionTab("customers", { skipSectionRefresh: true });
            bridge.focusCustomer?.();
          },
          onClose: () => {
            bridge.closeCustomer?.();
          },
        });
        if (state.contractOpen) {
          items.push({
            kind: "sub",
            title: state.contractTitle || "Договор",
            subtitle: "Договор",
            icon: "document",
            isActive: isCustomersActive && Boolean(state.contractActive),
            onSelect: () => {
              focusFunctionTab("customers", { skipSectionRefresh: true });
              bridge.focusContract?.();
            },
            onClose: () => {
              bridge.closeContract?.();
            },
          });
        }
        return items;
      }
      const detailView = document.getElementById("customers-detail-view");
      const historyView = document.getElementById("customers-history-view");
      const customerTag = dynamicContext.customers.tag;
      if (detailView && !detailView.hidden && customerTag) {
        items.push({
          kind: "list",
          title: "Список покупателей",
          subtitle: "Все контрагенты",
          icon: "customers",
          isActive: false,
          onSelect: () => {
            focusFunctionTab("customers");
            document.getElementById("customers-back-btn")?.click();
          },
        });
        items.push({
          kind: "sub",
          title: customerTag,
          subtitle: (historyView && !historyView.hidden) ? "Товары и работы" : "Карточка покупателя",
          icon: "document",
          isActive: activeView === "function" && activeFunctionKey === "customers",
          onSelect: () => focusFunctionTab("customers"),
          onClose: () => {
            document.getElementById("customers-back-btn")?.click();
          },
        });
      }
      return items;
    }

    if (functionKey === "markup") {
      const searchTabs = [...document.querySelectorAll("#search-tabs-list [role='tab']")];
      if (searchTabs.length > 1) {
        for (const tabBtn of searchTabs) {
          const titleNode = tabBtn.querySelector(".search-tab__title, .search-tab__label") || tabBtn;
          const label = titleNode.textContent.replace(/×/g, "").trim() || "Поиск";
          const isCurrent = tabBtn.getAttribute("aria-selected") === "true" || tabBtn.classList.contains("active");
          const closeEl = tabBtn.querySelector(".search-tab__close, [data-close], button");
          items.push({
            kind: "sub",
            title: label,
            subtitle: "Вкладка проценки",
            icon: "sourcing",
            isActive: activeView === "function" && activeFunctionKey === "markup" && isCurrent,
            onSelect: () => {
              focusFunctionTab("markup");
              tabBtn.click();
            },
            ...(closeEl ? { onClose: () => closeEl.click() } : {}),
          });
        }
      }
      return items;
    }

    if (functionKey === "applicability") {
      const appTabs = [...document.querySelectorAll("#applicability-tabs-list [role='tab']")];
      if (appTabs.length > 1) {
        for (const tabBtn of appTabs) {
          const label = tabBtn.textContent.replace(/×/g, "").trim() || "Подбор";
          const isCurrent = tabBtn.getAttribute("aria-selected") === "true" || tabBtn.classList.contains("active");
          const closeEl = tabBtn.querySelector(".applicability-tab__close, .search-tab__close, [data-close], button");
          items.push({
            kind: "sub",
            title: label,
            subtitle: "Вкладка применимости",
            icon: "applicability",
            isActive: activeView === "function" && activeFunctionKey === "applicability" && isCurrent,
            onSelect: () => {
              focusFunctionTab("applicability");
              tabBtn.click();
            },
            ...(closeEl ? { onClose: () => closeEl.click() } : {}),
          });
        }
      }
      return items;
    }

    return items;
  }

  function clearGroupPopoverPin() {
    groupClosePinnedRect = null;
    if (typeof groupClosePinCleanup === "function") {
      groupClosePinCleanup();
      groupClosePinCleanup = null;
    }
  }

  function hideGroupPopover() {
    clearGroupPopoverPin();
    if (groupHideTimer !== null) {
      window.clearTimeout(groupHideTimer);
      groupHideTimer = null;
    }
    hoveredGroupKey = null;
    closingGroupPopoverKey = null;
    groupPopover.hidden = true;
  }

  function scheduleHideGroupPopover() {
    if (groupClosePinnedRect) return;
    if (groupHideTimer !== null) window.clearTimeout(groupHideTimer);
    groupHideTimer = window.setTimeout(() => {
      groupHideTimer = null;
      if (groupClosePinnedRect) return;
      hoveredGroupKey = null;
      groupPopover.hidden = true;
    }, 180);
  }

  function pinGroupPopoverAfterClose(prevRect) {
    clearGroupPopoverPin();
    if (groupPopover.hidden || !prevRect) return;
    const pad = 24;
    groupClosePinnedRect = {
      left: prevRect.left - pad,
      right: prevRect.right + pad,
      top: prevRect.top - pad,
      bottom: prevRect.bottom + pad,
    };
    const onPointerMove = (ev) => {
      if (groupPopover.hidden || !groupClosePinnedRect) {
        clearGroupPopoverPin();
        return;
      }
      const x = ev.clientX;
      const y = ev.clientY;
      const curRect = groupPopover.getBoundingClientRect();
      const insideCur = x >= curRect.left && x <= curRect.right && y >= curRect.top && y <= curRect.bottom;
      if (insideCur) {
        clearGroupPopoverPin();
        return;
      }
      const anchor = hoveredGroupKey
        ? openTabsList.querySelector(`.dw-open-tab[data-dw-tab-key="${CSS.escape(hoveredGroupKey)}"]`)
        : null;
      if (anchor) {
        const aRect = anchor.getBoundingClientRect();
        if (x >= aRect.left && x <= aRect.right && y >= aRect.top && y <= aRect.bottom) {
          clearGroupPopoverPin();
          return;
        }
      }
      const insidePrev = x >= groupClosePinnedRect.left
        && x <= groupClosePinnedRect.right
        && y >= groupClosePinnedRect.top
        && y <= groupClosePinnedRect.bottom;
      if (!insidePrev) {
        clearGroupPopoverPin();
        scheduleHideGroupPopover();
      }
    };
    const onPointerDown = (ev) => {
      if (!groupPopover.contains(ev.target)) {
        hideGroupPopover();
      }
    };
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    groupClosePinCleanup = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }

  function refreshOpenGroupPopover(targetGroupKey = hoveredGroupKey) {
    if (!targetGroupKey || groupPopover.hidden) return;
    const updated = getGroupItemsForFunction(targetGroupKey);
    if (updated.length <= 1) {
      hideGroupPopover();
      return;
    }
    const liveRow = openTabsList.querySelector(`.dw-open-tab[data-dw-tab-key="${CSS.escape(targetGroupKey)}"]`);
    if (!liveRow) {
      hideGroupPopover();
      return;
    }
    showGroupPopover(targetGroupKey, liveRow, { preserveTop: true });
  }

  function showGroupPopover(functionKey, anchorRow, { preserveTop = false } = {}) {
    if (!activeMode || !flyout.hidden || !contextMenu.hidden) return;
    const groupItems = getGroupItemsForFunction(functionKey);
    if (groupItems.length <= 1) {
      hideGroupPopover();
      return;
    }
    const liveAnchor = (anchorRow && anchorRow.isConnected)
      ? anchorRow
      : openTabsList.querySelector(`.dw-open-tab[data-dw-tab-key="${CSS.escape(functionKey)}"]`);
    if (!liveAnchor) {
      hideGroupPopover();
      return;
    }
    if (groupHideTimer !== null) {
      window.clearTimeout(groupHideTimer);
      groupHideTimer = null;
    }
    const prevTop = preserveTop && !groupPopover.hidden && hoveredGroupKey === functionKey
      ? parseFloat(groupPopover.style.top)
      : NaN;
    hoveredGroupKey = functionKey;

    const meta = FUNCTION_META[functionKey];
    const header = el("div", "dw-group-popover__head");
    header.append(
      el("span", "dw-group-popover__title", meta?.title || functionKey),
      el("span", "dw-group-popover__count", String(groupItems.length)),
    );

    const list = el("div", "dw-group-popover__list");
    for (const item of groupItems) {
      const row = el("div", `dw-group-popover__row${item.isActive ? " is-active" : ""}${item.hasDraft ? " has-draft" : ""}`);
      const btn = el("button", "dw-group-popover__item");
      btn.type = "button";
      btn.append(createIcon(item.icon, "dw-group-popover__icon"));
      const copy = el("span", "dw-group-popover__copy");
      copy.append(
        el("span", "dw-group-popover__item-title", item.title),
        el("span", "dw-group-popover__item-sub", item.subtitle),
      );
      btn.append(copy);
      btn.addEventListener("click", () => {
        hideGroupPopover();
        item.onSelect();
      });
      if (item.paneRef) {
        row.dataset.dwGroupPaneKind = item.paneRef.kind;
        if (item.paneRef.kind === "subtab") {
          row.dataset.dwGroupFnKey = item.paneRef.fnKey;
          row.dataset.dwGroupSubKey = item.paneRef.subKey ?? "";
        } else if (item.paneRef.key) {
          row.dataset.dwGroupPaneKey = item.paneRef.key;
        }
        row.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          event.stopPropagation();
          hideGroupPopover();
          openContextMenu(item.paneRef, event.clientX, event.clientY, item);
        });
      }
      row.append(btn);

      if (typeof item.onClose === "function") {
        const closeBtn = el("button", "dw-group-popover__close");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", `Закрыть «${item.title}»`);
        closeBtn.title = "Закрыть";
        closeBtn.append(createIcon("close", "dw-open-tab__close-icon"));
        closeBtn.addEventListener("click", async (event) => {
          event.stopPropagation();
          const prevRect = groupPopover.getBoundingClientRect();
          if (groupHideTimer !== null) {
            window.clearTimeout(groupHideTimer);
            groupHideTimer = null;
          }
          closingGroupPopoverKey = functionKey;
          try {
            await item.onClose();
          } finally {
            if (closingGroupPopoverKey === functionKey) {
              closingGroupPopoverKey = null;
            }
          }
          if (document.querySelector("dialog.dg-confirm-dialog[open]")) {
            hideGroupPopover();
            return;
          }
          const updated = getGroupItemsForFunction(functionKey);
          if (updated.length <= 1) {
            hideGroupPopover();
            return;
          }
          showGroupPopover(functionKey, null, { preserveTop: true });
          pinGroupPopoverAfterClose(prevRect);
        });
        row.append(closeBtn);
      }

      list.append(row);
    }

    groupPopover.replaceChildren(header, list);
    groupPopover.hidden = false;

    const anchorRect = liveAnchor.getBoundingClientRect();
    const sidebarRect = sidebar.getBoundingClientRect();
    const popRect = groupPopover.getBoundingClientRect();
    const left = sidebarRect.right + 4;
    const minTop = parseFloat(getComputedStyle(sidebar).top) || 40;
    const maxTop = Math.max(minTop, window.innerHeight - popRect.height - 10);
    const baseTop = Number.isFinite(prevTop) ? prevTop : (anchorRect.top - 4);
    const top = Math.max(minTop, Math.min(baseTop, maxTop));
    groupPopover.style.left = `${left}px`;
    groupPopover.style.top = `${top}px`;
  }

  // --- Render Bottom Zone: Grouped Open Tabs ("Открытые вкладки" below static sections) ---

  function renderOpenTabs() {
    const activeSplit = getActiveSplit();
    const rmkAllowed = isFunctionAllowed("rmk");
    const rmkActive = !activeSplit && activeView === "function" && activeFunctionKey === "rmk";
    rmkPinnedBtn.hidden = !rmkAllowed;
    rmkPinnedBtn.classList.toggle("is-active", rmkActive);
    rmkPinnedBtn.setAttribute("aria-pressed", String(rmkActive));

    const homeActive = !activeSplit && activeView === "home";
    homeBtn.classList.toggle("is-active", homeActive);
    homeBtn.setAttribute("aria-pressed", String(homeActive));

    const fragment = document.createDocumentFragment();
    const renderedKeys = [...openFunctions];
    // If product cards are open even before nomenclature list was explicitly added, group them under nomenclature!
    if (productCards.length && !renderedKeys.includes("nomenclature") && isFunctionAllowed("nomenclature")) {
      renderedKeys.push("nomenclature");
    }
    if (repairOrders.length && !renderedKeys.includes("repairs") && isFunctionAllowed("repairs")) {
      renderedKeys.push("repairs");
    }

    const splitSlotLabel = (group, slot) => {
      if (!group || !slot) return "";
      if (group.direction === "vertical") return slot === "primary" ? "Слева" : "Справа";
      return slot === "primary" ? "Сверху" : "Снизу";
    };

    const buildSplitPaneRow = (pane, slot, group) => {
      if (pane.kind === "function") {
        return buildFunctionTabRow(pane.key, slot, group);
      }
      const title = getPaneTitle(pane);
      let subtitleText = "";
      let hasDraft = false;
      if (pane.kind === "subtab") {
        subtitleText = FUNCTION_META[pane.fnKey]?.title || "";
        if (pane.subKey) {
          const tabs = pane.fnKey === "purchasing" ? supplierOrderState.tabs : receiptState.tabs;
          const sub = tabs.find((t) => t.key === pane.subKey);
          if (sub?.isDirty) hasDraft = true;
        }
      } else if (pane.kind === "card") {
        const card = productCards.find((c) => c.key === pane.key);
        subtitleText = card?.subtitle || "Номенклатура";
        hasDraft = Boolean(card?.hasDraft);
      } else if (pane.kind === "order") {
        const ord = repairOrders.find((o) => o.key === pane.key);
        subtitleText = ord?.subtitle || "Заказ-наряды";
        hasDraft = Boolean(ord?.isDirty);
      }

      const isAct = activeSplitId === group.id;
      const row = el("div", `dw-open-tab${isAct ? " is-active" : ""} is-split-pane${hasDraft ? " has-draft" : ""}`);
      row.dataset.dwTabKind = pane.kind;
      row.dataset.dwSplitSlot = slot;
      row.dataset.dwSplitId = group.id;
      if (pane.kind === "subtab") {
        row.dataset.dwTabKey = pane.fnKey;
        row.dataset.dwSubKey = pane.subKey ?? "";
      } else if (pane.kind === "card") {
        row.dataset.dwCardKey = pane.key;
        row.dataset.dwTabKey = "nomenclature";
      } else if (pane.kind === "order") {
        row.dataset.dwOrderKey = pane.key;
        row.dataset.dwTabKey = "repairs";
      }
      row.setAttribute("role", "tab");
      row.setAttribute("aria-selected", String(isAct));

      const mainBtn = el("button", "dw-open-tab__main");
      mainBtn.type = "button";
      mainBtn.title = subtitleText ? `${title} — ${subtitleText}` : title;
      mainBtn.dataset.dwTooltip = mainBtn.title;
      mainBtn.append(createIcon(getPaneIcon(pane), "dw-open-tab__icon"));

      const textCol = el("span", "dw-open-tab__text");
      const titleLine = el("span", "dw-open-tab__title-line");
      titleLine.append(
        el("span", "dw-open-tab__title", title),
        el("span", "dw-open-tab__slot", splitSlotLabel(group, slot)),
      );
      textCol.append(titleLine);
      if (subtitleText) {
        textCol.append(el("span", `dw-open-tab__sub${hasDraft ? " is-draft" : ""}`, subtitleText));
      }
      mainBtn.append(textCol);

      const closeBtn = el("button", "dw-open-tab__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", `Закрыть «${title}»`);
      closeBtn.title = pane.kind === "subtab" && !pane.subKey ? "Убрать из разделения" : "Закрыть вкладку (СКМ)";
      closeBtn.append(createIcon("close", "dw-open-tab__close-icon"));

      row.append(mainBtn, closeBtn);
      return row;
    };

    const buildFunctionTabRow = (key, splitSlot = null, group = null) => {
      const isNomGroup = key === "nomenclature";
      const isRepairsGroup = key === "repairs";
      const isReceiptsGroup = key === "receipts";
      const isInventoryGroup = key === "inventory";
      const isPurchasingGroup = key === "purchasing";
      const isAct = splitSlot
        ? Boolean(group && activeSplitId === group.id)
        : (!activeSplit && (
          (activeView === "function" && activeFunctionKey === key)
          || (isNomGroup && activeView === "card" && Boolean(activeCardKey))
          || (isRepairsGroup && activeView === "order" && Boolean(activeOrderKey))
        ));
      const display = getTabDisplay(key);
      const groupItems = getGroupItemsForFunction(key);
      const groupCount = groupItems.length > 1 ? groupItems.length : 0;

      // Active subtitle: if viewing a product card inside Номенклатура or an order inside Заказ-наряды, show its title right on the grouped row!
      let subtitleText = display.tag || "";
      let hasDraft = false;
      if (isNomGroup && productCards.length) {
        hasDraft = productCards.some((c) => c.hasDraft);
        const activeCard = activeView === "card"
          ? productCards.find((c) => c.key === activeCardKey)
          : productCards[productCards.length - 1];
        if (activeView === "card" && activeCard) {
          subtitleText = activeCard.title;
        } else if (!subtitleText && productCards.length === 1) {
          subtitleText = `Открыт товар: ${truncateLabel(productCards[0].title, 22)}`;
        } else if (!subtitleText && productCards.length > 1) {
          subtitleText = `Открыто товаров: ${productCards.length}`;
        }
      } else if (isRepairsGroup && repairOrders.length) {
        hasDraft = repairOrders.some((o) => o.isDirty);
        const activeOrd = activeView === "order"
          ? repairOrders.find((o) => o.key === activeOrderKey)
          : repairOrders[repairOrders.length - 1];
        if (activeView === "order" && activeOrd) {
          subtitleText = activeOrd.subtitle
            ? `${activeOrd.title} · ${truncateLabel(activeOrd.subtitle, 18)}`
            : activeOrd.title;
        } else if (!subtitleText && repairOrders.length === 1) {
          subtitleText = `Открыт: ${truncateLabel(repairOrders[0].title, 22)}`;
        } else if (!subtitleText && repairOrders.length > 1) {
          subtitleText = `Открыто документов: ${repairOrders.length}`;
        }
      } else if (isReceiptsGroup && receiptState.tabs.length) {
        hasDraft = receiptState.tabs.some((t) => t.isDirty);
        const activeRec = receiptState.activeKey
          ? receiptState.tabs.find((t) => t.key === receiptState.activeKey)
          : null;
        if (activeRec) {
          subtitleText = activeRec.subtitle
            ? `${activeRec.title} · ${truncateLabel(activeRec.subtitle, 18)}`
            : activeRec.title;
        } else if (receiptState.tabs.length === 1) {
          subtitleText = `Открыта: ${truncateLabel(receiptState.tabs[0].title, 22)}`;
        } else {
          subtitleText = `Открыто накладных: ${receiptState.tabs.length}`;
        }
      } else if (isInventoryGroup && inventoryState.tabs.length) {
        hasDraft = inventoryState.tabs.some((t) => t.isDirty);
        const activeInv = inventoryState.activeKey
          ? inventoryState.tabs.find((t) => t.key === inventoryState.activeKey)
          : null;
        if (activeInv) {
          subtitleText = activeInv.title;
        } else if (inventoryState.tabs.length === 1) {
          subtitleText = `Открыта: ${truncateLabel(inventoryState.tabs[0].title, 22)}`;
        } else {
          subtitleText = `Открыто инвентаризаций: ${inventoryState.tabs.length}`;
        }
      } else if (isPurchasingGroup && supplierOrderState.tabs.length) {
        hasDraft = supplierOrderState.tabs.some((t) => t.isDirty);
        const activeOrd = supplierOrderState.activeKey
          ? supplierOrderState.tabs.find((t) => t.key === supplierOrderState.activeKey)
          : null;
        if (activeOrd) {
          subtitleText = activeOrd.title;
        } else if (supplierOrderState.tabs.length === 1) {
          subtitleText = `Открыто: ${truncateLabel(supplierOrderState.tabs[0].title, 22)}`;
        } else {
          subtitleText = `Открыто вкладок: ${supplierOrderState.tabs.length}`;
        }
      }

      const row = el("div", `dw-open-tab${isAct ? " is-active" : ""}${splitSlot ? " is-split-pane" : ""}${hasDraft ? " has-draft" : ""}`);
      row.dataset.dwTabKind = "function";
      row.dataset.dwTabKey = key;
      if (splitSlot) {
        row.dataset.dwSplitSlot = splitSlot;
        if (group) row.dataset.dwSplitId = group.id;
      }
      if (groupCount > 1) row.dataset.dwGroupCount = String(groupCount);
      row.setAttribute("role", "tab");
      row.setAttribute("aria-selected", String(isAct));
      row.draggable = true;

      const mainBtn = el("button", "dw-open-tab__main");
      mainBtn.type = "button";
      mainBtn.title = subtitleText ? `${display.title} — ${subtitleText}` : display.title;
      mainBtn.dataset.dwTooltip = mainBtn.title;
      mainBtn.append(createIcon(display.icon, "dw-open-tab__icon"));

      const textCol = el("span", "dw-open-tab__text");
      const titleLine = el("span", "dw-open-tab__title-line");
      titleLine.append(el("span", "dw-open-tab__title", display.title));
      if (splitSlot) {
        titleLine.append(el("span", "dw-open-tab__slot", splitSlotLabel(group, splitSlot)));
      }
      if (groupCount > 1) {
        titleLine.append(el("span", "dw-open-tab__count", String(groupCount)));
      }
      textCol.append(titleLine);
      if (subtitleText) {
        textCol.append(el("span", `dw-open-tab__sub${hasDraft ? " is-draft" : ""}`, subtitleText));
      }
      mainBtn.append(textCol);

      const closeBtn = el("button", "dw-open-tab__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", `Закрыть «${display.title}»`);
      closeBtn.title = "Закрыть вкладку (СКМ)";
      closeBtn.append(createIcon("close", "dw-open-tab__close-icon"));

      row.append(mainBtn, closeBtn);
      return row;
    };

    const allowedRenderedKeys = renderedKeys.filter((key) => key !== "rmk" && isFunctionAllowed(key));
    const suppressedSplitFnKey = (pane) => {
      if (!pane) return null;
      if (pane.kind === "function") return pane.key;
      if (pane.kind === "subtab") return pane.fnKey;
      if (pane.kind === "card") return "nomenclature";
      if (pane.kind === "order") return "repairs";
      return null;
    };
    const splitKeysSet = new Set();
    for (const group of splitGroups) {
      const k1 = suppressedSplitFnKey(group.primary);
      const k2 = suppressedSplitFnKey(group.secondary);
      if (k1) splitKeysSet.add(k1);
      if (k2) splitKeysSet.add(k2);
    }

    if (splitGroups.length) {
      const primaryGroupIdForDomId = activeSplit ? activeSplit.id : splitGroups[0].id;
      for (const group of splitGroups) {
        const isGroupActive = activeSplitId === group.id;
        const splitGroup = el("div", `dw-open-split-group${isGroupActive ? " is-active" : " is-suspended"}`);
        if (group.id === primaryGroupIdForDomId) splitGroup.id = "dw-open-split-group";
        splitGroup.dataset.dwSplitId = group.id;
        splitGroup.setAttribute("aria-label", "Вкладки рядом");

        const groupHead = el("div", "dw-open-split-group__head");
        const orientText = group.direction === "vertical" ? "Рядом · слева/справа" : "Рядом · сверху/снизу";
        groupHead.append(el("span", "dw-open-split-group__label", orientText));
        if (!isGroupActive) {
          groupHead.title = "Нажмите, чтобы вернуться к двойному окну";
          groupHead.addEventListener("click", (event) => {
            if (event.target.closest(".dw-open-split-group__exit")) return;
            resumeSplitGroup(group);
          });
        }

        const exitSplitBtn = el("button", "dw-open-split-group__exit");
        exitSplitBtn.type = "button";
        exitSplitBtn.title = "Убрать разделение экрана";
        exitSplitBtn.setAttribute("aria-label", "Убрать разделение экрана");
        exitSplitBtn.append(createIcon("close"));
        exitSplitBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          exitSplit(group.primary, group.id);
        });
        groupHead.append(exitSplitBtn);

        splitGroup.append(
          groupHead,
          buildSplitPaneRow(group.primary, "primary", group),
          buildSplitPaneRow(group.secondary, "secondary", group),
        );
        fragment.append(splitGroup);
      }

      const remainingNonSplit = allowedRenderedKeys.filter((key) => !splitKeysSet.has(key));
      if (remainingNonSplit.length > 0) {
        fragment.append(el("div", "dw-open-tabs-sep"));
      }
    }

    for (const key of allowedRenderedKeys) {
      if (splitKeysSet.has(key)) continue;
      fragment.append(buildFunctionTabRow(key, null));
    }

    // Fallback: if user does NOT have nomenclature permission (e.g. mechanic opening a card from a work order), show open cards directly
    if (productCards.length && !isFunctionAllowed("nomenclature")) {
      for (const card of productCards) {
        const isAct = activeView === "card" && activeCardKey === card.key;
        const row = el("div", `dw-open-tab dw-open-tab--card${isAct ? " is-active" : ""}${card.hasDraft ? " has-draft" : ""}`);
        row.dataset.dwTabKind = "card";
        row.dataset.dwCardKey = card.key;
        row.setAttribute("role", "tab");
        row.setAttribute("aria-selected", String(isAct));

        const mainBtn = el("button", "dw-open-tab__main");
        mainBtn.type = "button";
        mainBtn.title = `${card.title} (Номенклатура)`;
        mainBtn.append(createIcon("card", "dw-open-tab__icon"));
        const textCol = el("span", "dw-open-tab__text");
        textCol.append(
          el("span", "dw-open-tab__title", card.title),
          el("span", "dw-open-tab__sub", card.subtitle || "Номенклатура"),
        );
        mainBtn.append(textCol);

        const closeBtn = el("button", "dw-open-tab__close");
        closeBtn.type = "button";
        closeBtn.setAttribute("aria-label", `Закрыть «${card.title}»`);
        closeBtn.append(createIcon("close", "dw-open-tab__close-icon"));
        row.append(mainBtn, closeBtn);
        fragment.append(row);
      }
    }

    // Standalone open payment document tabs («Поступление в кассу», «Поступление на счёт»)
    for (const pay of paymentDocs) {
      const isAct = activeView === "payment" && activePaymentKey === pay.key;
      const row = el("div", `dw-open-tab dw-open-tab--payment${isAct ? " is-active" : ""}${pay.hasDraft ? " has-draft" : ""}`);
      row.dataset.dwTabKind = "payment";
      row.dataset.dwPaymentKey = pay.key;
      row.setAttribute("role", "tab");
      row.setAttribute("aria-selected", String(isAct));

      const mainBtn = el("button", "dw-open-tab__main");
      mainBtn.type = "button";
      mainBtn.title = pay.subtitle ? `${pay.title} — ${pay.subtitle}` : pay.title;
      mainBtn.dataset.dwTooltip = mainBtn.title;
      mainBtn.append(createIcon("document", "dw-open-tab__icon"));
      const textCol = el("span", "dw-open-tab__text");
      textCol.append(el("span", "dw-open-tab__title", pay.title));
      if (pay.subtitle) {
        textCol.append(el("span", `dw-open-tab__sub${pay.hasDraft ? " is-draft" : ""}`, pay.subtitle));
      }
      mainBtn.append(textCol);

      const closeBtn = el("button", "dw-open-tab__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", `Закрыть «${pay.title}»`);
      closeBtn.title = "Закрыть вкладку (СКМ)";
      closeBtn.append(createIcon("close", "dw-open-tab__close-icon"));

      row.append(mainBtn, closeBtn);
      fragment.append(row);
    }

    // Standalone open «Связанные документы» tabs (like 1C)
    for (const rel of relatedDocs) {
      const isAct = activeView === "related" && activeRelatedKey === rel.key;
      const row = el("div", `dw-open-tab dw-open-tab--related${isAct ? " is-active" : ""}`);
      row.dataset.dwTabKind = "related";
      row.dataset.dwRelatedKey = rel.key;
      row.setAttribute("role", "tab");
      row.setAttribute("aria-selected", String(isAct));

      const mainBtn = el("button", "dw-open-tab__main");
      mainBtn.type = "button";
      mainBtn.title = rel.subtitle ? `${rel.title} — ${rel.subtitle}` : rel.title;
      mainBtn.dataset.dwTooltip = mainBtn.title;
      mainBtn.append(createIcon("document", "dw-open-tab__icon"));
      const textCol = el("span", "dw-open-tab__text");
      textCol.append(el("span", "dw-open-tab__title", rel.title));
      if (rel.subtitle) {
        textCol.append(el("span", "dw-open-tab__sub", rel.subtitle));
      }
      mainBtn.append(textCol);

      const closeBtn = el("button", "dw-open-tab__close");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", `Закрыть «${rel.title}»`);
      closeBtn.title = "Закрыть вкладку (СКМ)";
      closeBtn.append(createIcon("close", "dw-open-tab__close-icon"));

      row.append(mainBtn, closeBtn);
      fragment.append(row);
    }

    openTabsList.replaceChildren(fragment);
    syncTopbarTitle();
  }

  // --- View Switching ---

  function showHomeView({ pushHistory = true } = {}) {
    if (!activeMode) return;
    suspendSplitView();
    const wasCard = activeView === "card";
    const wasOrder = activeView === "order";
    const wasPayment = activeView === "payment";
    const wasRelated = activeView === "related";
    if (!wasCard && !wasOrder && !wasPayment && !wasRelated) saveCurrentScroll();

    activeView = "home";
    activeCardKey = null;
    activeOrderKey = null;
    activePaymentKey = null;
    activeRelatedKey = null;
    if (wasCard) suspendActiveDesktopProductCard();
    if (wasOrder) suspendActiveDesktopRepairOrder();
    if (wasPayment) suspendActiveDesktopPaymentDoc();
    if (wasRelated) suspendActiveDesktopRelatedDoc();
    productCardHost.hidden = true;
    orderHost.hidden = true;
    paymentHost.hidden = true;
    relatedHost.hidden = true;
    hideAllFunctionSections();
    homeView.hidden = false;
    renderHomeView();
    if (pushHistory) pushNavHistory({ view: "home", key: "home" });
    persistState();
    renderOpenTabs();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  let internalActivatingKey = null;
  let syncingNomenclatureMode = false;

  function syncNomenclatureModeForTab(functionKey) {
    const mode = FUNCTION_META[functionKey]?.nomenclatureMode;
    if (!mode) return;
    const btn = document.querySelector(`#nomenclature-search-menu [data-nomenclature-mode="${mode}"]`);
    if (btn && btn.getAttribute("aria-pressed") !== "true") {
      syncingNomenclatureMode = true;
      try {
        btn.click();
      } finally {
        syncingNomenclatureMode = false;
      }
    }
  }

  const nomSearchMenu = document.getElementById("nomenclature-search-menu");
  nomSearchMenu?.addEventListener("click", (event) => {
    if (!activeMode || syncingNomenclatureMode) return;
    const modeBtn = event.target.closest("[data-nomenclature-mode]");
    const mode = modeBtn?.dataset?.nomenclatureMode;
    if (!mode) return;
    const targetKey = nomenclatureTabKeyForMode(mode);
    if (activeView === "function" && activeFunctionKey === targetKey) return;
    // Open / switch to the dedicated tab for this search mode
    window.setTimeout(() => {
      if (activeMode) focusFunctionTab(targetKey);
    }, 0);
  });

  function focusFunctionTab(functionKey, { pushHistory = true, subMode = null, catalogId = null, skipSectionRefresh = false } = {}) {
    if (!FUNCTION_META[functionKey] || !isFunctionAllowed(functionKey)) return;
    if (splitGroups.length && !splitSyncing) {
      const group = findSplitGroupForFunction(functionKey);
      if (!group) {
        suspendSplitView();
      } else {
        if (activeSplitId !== group.id) {
          if (resumeSplitGroup(group, { pushHistory })) {
            syncNomenclatureModeForTab(functionKey);
            if (typeof subMode === "function") subMode();
            return;
          }
        } else {
          syncNomenclatureModeForTab(functionKey);
          if (typeof subMode === "function") subMode();
          syncSplitDom();
          return;
        }
      }
    }
    const wasCard = activeView === "card";
    const wasOrder = activeView === "order";
    const wasPayment = activeView === "payment";
    const wasRelated = activeView === "related";
    if (!wasCard && !wasOrder && !wasPayment && !wasRelated) saveCurrentScroll();

    homeView.hidden = true;
    productCardHost.hidden = true;
    orderHost.hidden = true;
    paymentHost.hidden = true;
    relatedHost.hidden = true;
    activeView = "function";
    activeCardKey = null;
    activeOrderKey = null;
    activePaymentKey = null;
    activeRelatedKey = null;
    if (wasCard) suspendActiveDesktopProductCard();
    if (wasOrder) suspendActiveDesktopRepairOrder();
    if (wasPayment) suspendActiveDesktopPaymentDoc();
    if (wasRelated) suspendActiveDesktopRelatedDoc();
    activeFunctionKey = functionKey;
    lastFunctionKey = functionKey;

    if (!openFunctions.includes(functionKey)) {
      openFunctions.push(functionKey);
    }

    internalActivatingKey = functionKey;
    try {
      activateFunction(baseFunctionKey(functionKey), {
        skipSectionRefresh: Boolean(skipSectionRefresh || hydratingState || restoringSubtabs),
      });
    } finally {
      internalActivatingKey = null;
    }
    syncNomenclatureModeForTab(functionKey);
    if (typeof subMode === "function") subMode();
    recordRecent(catalogId || `fn:${functionKey}`);
    if (pushHistory) pushNavHistory({ view: "function", key: functionKey });
    persistState();
    renderOpenTabs();
    restoreScrollFor(functionKey);
  }

  function focusCardTab(cardKey, { pushHistory = true } = {}) {
    if (!activeMode || !cardKey) return;
    if (!closingGroupPopoverKey) hideGroupPopover();
    if (splitGroups.length) {
      const group = findSplitGroupForCard(cardKey);
      if (!group) {
        suspendSplitView();
      } else {
        if (activeSplitId !== group.id) {
          if (resumeSplitGroup(group, { pushHistory })) return;
        } else {
          syncSplitDom();
          return;
        }
      }
    }
    const wasOrder = activeView === "order";
    const wasPayment = activeView === "payment";
    const wasRelated = activeView === "related";
    if (activeView === "function") saveCurrentScroll();
    homeView.hidden = true;
    orderHost.hidden = true;
    paymentHost.hidden = true;
    relatedHost.hidden = true;
    hideAllFunctionSections();
    activeView = "card";
    activeCardKey = cardKey;
    activeOrderKey = null;
    activePaymentKey = null;
    activeRelatedKey = null;
    if (wasOrder) suspendActiveDesktopRepairOrder();
    if (wasPayment) suspendActiveDesktopPaymentDoc();
    if (wasRelated) suspendActiveDesktopRelatedDoc();
    productCardHost.hidden = false;
    activateDesktopProductCard(cardKey);
    if (pushHistory) pushNavHistory({ view: "card", key: cardKey });
    renderOpenTabs();
  }

  function focusOrderTab(orderKey, { pushHistory = true } = {}) {
    if (!activeMode || !orderKey) return;
    if (!closingGroupPopoverKey) hideGroupPopover();
    if (splitGroups.length) {
      const group = findSplitGroupForOrder(orderKey);
      if (!group) {
        suspendSplitView();
      } else {
        if (activeSplitId !== group.id) {
          if (resumeSplitGroup(group, { pushHistory })) return;
        } else {
          syncSplitDom();
          return;
        }
      }
    }
    const wasCard = activeView === "card";
    const wasPayment = activeView === "payment";
    const wasRelated = activeView === "related";
    if (activeView === "function") saveCurrentScroll();
    homeView.hidden = true;
    productCardHost.hidden = true;
    paymentHost.hidden = true;
    relatedHost.hidden = true;
    hideAllFunctionSections();
    activeView = "order";
    activeOrderKey = orderKey;
    activeCardKey = null;
    activePaymentKey = null;
    activeRelatedKey = null;
    if (wasCard) suspendActiveDesktopProductCard();
    if (wasPayment) suspendActiveDesktopPaymentDoc();
    if (wasRelated) suspendActiveDesktopRelatedDoc();
    orderHost.hidden = false;
    activateDesktopRepairOrder(orderKey);
    if (pushHistory) pushNavHistory({ view: "order", key: orderKey });
    renderOpenTabs();
  }

  function focusPaymentTab(paymentKey, { pushHistory = true } = {}) {
    if (!activeMode || !paymentKey) return;
    hideGroupPopover();
    suspendSplitView();
    const wasCard = activeView === "card";
    const wasOrder = activeView === "order";
    const wasRelated = activeView === "related";
    if (activeView === "function") saveCurrentScroll();
    if (activeView !== "payment") {
      lastViewBeforePayment = activeView === "order" && activeOrderKey
        ? { view: "order", key: activeOrderKey }
        : activeView === "function" && activeFunctionKey
          ? { view: "function", key: activeFunctionKey }
          : null;
    }
    homeView.hidden = true;
    productCardHost.hidden = true;
    orderHost.hidden = true;
    relatedHost.hidden = true;
    hideAllFunctionSections();
    activeView = "payment";
    activePaymentKey = paymentKey;
    activeCardKey = null;
    activeOrderKey = null;
    activeRelatedKey = null;
    if (wasCard) suspendActiveDesktopProductCard();
    if (wasOrder) suspendActiveDesktopRepairOrder();
    if (wasRelated) suspendActiveDesktopRelatedDoc();
    paymentHost.hidden = false;
    activateDesktopPaymentDoc(paymentKey);
    if (pushHistory) pushNavHistory({ view: "payment", key: paymentKey });
    renderOpenTabs();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function closePaymentTab(paymentKey) {
    if (!paymentKey) return;
    await closeDesktopPaymentDoc(paymentKey);
  }

  function focusRelatedTab(relatedKey, { pushHistory = true } = {}) {
    if (!activeMode || !relatedKey) return;
    hideGroupPopover();
    suspendSplitView();
    const wasCard = activeView === "card";
    const wasOrder = activeView === "order";
    const wasPayment = activeView === "payment";
    if (activeView === "function") saveCurrentScroll();
    if (activeView !== "related") {
      lastViewBeforeRelated = activeView === "order" && activeOrderKey
        ? { view: "order", key: activeOrderKey }
        : activeView === "payment" && activePaymentKey
          ? { view: "payment", key: activePaymentKey }
          : activeView === "function" && activeFunctionKey
            ? { view: "function", key: activeFunctionKey }
            : null;
    }
    homeView.hidden = true;
    productCardHost.hidden = true;
    orderHost.hidden = true;
    paymentHost.hidden = true;
    hideAllFunctionSections();
    activeView = "related";
    activeRelatedKey = relatedKey;
    activeCardKey = null;
    activeOrderKey = null;
    activePaymentKey = null;
    if (wasCard) suspendActiveDesktopProductCard();
    if (wasOrder) suspendActiveDesktopRepairOrder();
    if (wasPayment) suspendActiveDesktopPaymentDoc();
    relatedHost.hidden = false;
    activateDesktopRelatedDoc(relatedKey);
    if (pushHistory) pushNavHistory({ view: "related", key: relatedKey });
    renderOpenTabs();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function closeRelatedTab(relatedKey) {
    if (!relatedKey) return;
    await closeDesktopRelatedDoc(relatedKey);
  }

  function openFormItem(item) {
    if (!item || !isFormItemAllowed(item)) return;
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

  function emitFunctionTabClosed(functionKey) {
    if (functionKey === "cart") document.dispatchEvent(new CustomEvent("aggregator-cart-tab-closed"));
    if (functionKey === "history") document.dispatchEvent(new CustomEvent("aggregator-history-tab-closed"));
    document.dispatchEvent(new CustomEvent("aggregator-dw-function-closed", { detail: { functionKey } }));
  }

  function closeFunctionTab(functionKey) {
    hideGroupPopover();
    const matchingGroup = findSplitGroupForFunction(functionKey);
    if (matchingGroup) {
      const isPrimary = isPaneForFunction(matchingGroup.primary, functionKey);
      const isSecondary = isPaneForFunction(matchingGroup.secondary, functionKey);
      const wasActive = activeSplitId === matchingGroup.id;
      splitGroups = splitGroups.filter((g) => g.id !== matchingGroup.id);
      if (wasActive) {
        activeSplitId = null;
        clearSplitPaneAttributes();
      }
      if (!(isPrimary && isSecondary)) {
        const survivor = isPrimary ? matchingGroup.secondary : matchingGroup.primary;
        if (functionKey === "receipts" && receiptState.tabs.length) {
          void (async () => {
            for (const tab of [...receiptState.tabs]) {
              const closed = await closeDesktopReceipt(tab.key);
              if (!closed) return;
            }
            receiptState = getDesktopReceipts();
            if (receiptState.tabs.length === 0) closeFunctionTab("receipts");
          })();
          return;
        }
        if (functionKey === "inventory" && inventoryState.tabs.length) {
          void (async () => {
            for (const tab of [...inventoryState.tabs]) {
              const closed = await closeDesktopInventory(tab.key);
              if (!closed) return;
            }
            inventoryState = getDesktopInventories();
            if (inventoryState.tabs.length === 0) closeFunctionTab("inventory");
          })();
          return;
        }
        if (functionKey === "purchasing" && supplierOrderState.tabs.length) {
          void (async () => {
            for (const tab of [...supplierOrderState.tabs]) {
              const closed = await closeDesktopSupplierOrder(tab.key);
              if (!closed) return;
            }
            supplierOrderState = getDesktopSupplierOrders();
            if (supplierOrderState.tabs.length === 0) closeFunctionTab("purchasing");
          })();
          return;
        }
        const idx = openFunctions.indexOf(functionKey);
        if (idx >= 0) openFunctions.splice(idx, 1);
        scrollByFunction.delete(functionKey);
        emitFunctionTabClosed(functionKey);
        persistState();
        if (!wasActive) {
          renderOpenTabs();
          return;
        }
        if (survivor.kind === "card") focusCardTab(survivor.key);
        else if (survivor.kind === "order") focusOrderTab(survivor.key);
        else if (survivor.kind === "subtab") {
          focusFunctionTab(survivor.fnKey);
          if (survivor.fnKey === "purchasing") activateDesktopSupplierOrder(survivor.subKey ?? null);
          else if (survivor.fnKey === "receipts") activateDesktopReceipt(survivor.subKey ?? null);
        } else focusFunctionTab(survivor.key);
        return;
      }
    }
    if (functionKey === "nomenclature" && productCards.length) {
      for (const card of [...productCards]) {
        closeDesktopProductCard(card.key);
      }
    }
    if (functionKey === "repairs" && repairOrders.length) {
      for (const ord of [...repairOrders]) {
        closeDesktopRepairOrder(ord.key);
      }
      if (getDesktopRepairOrders().orders.length > 0) {
        // Dirty order prompted user confirmation — keep tab open
        return;
      }
    }
    if (functionKey === "receipts" && receiptState.tabs.length) {
      void (async () => {
        for (const tab of [...receiptState.tabs]) {
          const closed = await closeDesktopReceipt(tab.key);
          if (!closed) return;
        }
        receiptState = getDesktopReceipts();
        if (receiptState.tabs.length === 0) closeFunctionTab("receipts");
      })();
      return;
    }
    if (functionKey === "inventory" && inventoryState.tabs.length) {
      void (async () => {
        for (const tab of [...inventoryState.tabs]) {
          const closed = await closeDesktopInventory(tab.key);
          if (!closed) return;
        }
        inventoryState = getDesktopInventories();
        if (inventoryState.tabs.length === 0) closeFunctionTab("inventory");
      })();
      return;
    }
    if (functionKey === "purchasing" && supplierOrderState.tabs.length) {
      void (async () => {
        for (const tab of [...supplierOrderState.tabs]) {
          const closed = await closeDesktopSupplierOrder(tab.key);
          if (!closed) return;
        }
        supplierOrderState = getDesktopSupplierOrders();
        if (supplierOrderState.tabs.length === 0) closeFunctionTab("purchasing");
      })();
      return;
    }
    const idx = openFunctions.indexOf(functionKey);
    if (idx >= 0) openFunctions.splice(idx, 1);
    scrollByFunction.delete(functionKey);
    emitFunctionTabClosed(functionKey);
    persistState();

    if (
      (activeView === "function" && activeFunctionKey === functionKey)
      || (functionKey === "nomenclature" && activeView === "card")
      || (functionKey === "repairs" && activeView === "order")
    ) {
      const nextKey = openFunctions[idx] || openFunctions[idx - 1] || null;
      if (nextKey) focusFunctionTab(nextKey);
      else showHomeView();
    } else {
      renderOpenTabs();
    }
  }

  function closeCardTab(cardKey) {
    const group = findSplitGroupForCard(cardKey);
    if (group) {
      const wasActive = activeSplitId === group.id;
      const survivor = group.primary.kind === "card" && group.primary.key === cardKey
        ? group.secondary
        : group.primary;
      closeDesktopProductCard(cardKey);
      if (wasActive) {
        exitSplit(survivor, group.id);
      } else {
        splitGroups = splitGroups.filter((g) => g.id !== group.id);
        renderOpenTabs();
      }
      return;
    }
    const wasActive = activeView === "card" && activeCardKey === cardKey;
    closeDesktopProductCard(cardKey);
    if (wasActive) {
      const remainingCard = productCards.find((c) => c.key !== cardKey);
      if (lastFunctionKey && openFunctions.includes(lastFunctionKey)) {
        focusFunctionTab(lastFunctionKey);
      } else if (openFunctions.length) {
        focusFunctionTab(openFunctions[openFunctions.length - 1]);
      } else if (remainingCard) {
        focusCardTab(remainingCard.key);
      } else {
        showHomeView();
      }
    }
  }

  function closeOrderTab(orderKey) {
    closeDesktopRepairOrder(orderKey);
  }

  function closeOtherTabs(target) {
    if (splitGroups.length) {
      splitGroups = [];
      activeSplitId = null;
      clearSplitPaneAttributes();
    }
    const keepFn = target.kind === "function" ? target.key : null;
    const keepCard = target.kind === "card" ? target.key : null;
    const keepOrder = target.kind === "order" ? target.key : null;
    const closedFns = openFunctions.filter((k) => k !== keepFn);
    openFunctions = keepFn ? openFunctions.filter((k) => k === keepFn) : [];
    for (const key of [...scrollByFunction.keys()]) {
      if (key !== keepFn) scrollByFunction.delete(key);
    }
    for (const key of closedFns) emitFunctionTabClosed(key);
    for (const card of [...productCards]) {
      if (card.key !== keepCard) closeDesktopProductCard(card.key);
    }
    for (const ord of [...repairOrders]) {
      if (ord.key !== keepOrder) closeDesktopRepairOrder(ord.key);
    }
    persistState();
    if (keepFn) focusFunctionTab(keepFn);
    else if (keepCard) focusCardTab(keepCard);
    else if (keepOrder) focusOrderTab(keepOrder);
    else showHomeView();
  }

  function closeAllTabs() {
    if (splitGroups.length) {
      splitGroups = [];
      activeSplitId = null;
      clearSplitPaneAttributes();
    }
    const closedFns = [...openFunctions];
    openFunctions = [];
    scrollByFunction.clear();
    for (const key of closedFns) emitFunctionTabClosed(key);
    for (const card of [...productCards]) {
      closeDesktopProductCard(card.key);
    }
    for (const ord of [...repairOrders]) {
      closeDesktopRepairOrder(ord.key);
    }
    persistState();
    if (getDesktopRepairOrders().orders.length === 0) {
      showHomeView();
    }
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
      } else if (entry.view === "card" && productCards.some((c) => c.key === entry.key)) {
        focusCardTab(entry.key, { pushHistory: false });
      } else if (entry.view === "order" && repairOrders.some((o) => o.key === entry.key)) {
        focusOrderTab(entry.key, { pushHistory: false });
      } else if (entry.view === "payment" && paymentDocs.some((p) => p.key === entry.key)) {
        focusPaymentTab(entry.key, { pushHistory: false });
      } else if (entry.view === "related" && relatedDocs.some((r) => r.key === entry.key)) {
        focusRelatedTab(entry.key, { pushHistory: false });
      } else if (entry.view === "function" && entry.key && isFunctionAllowed(entry.key)) {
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
    if (!flyout.hidden && openFlyoutSectionId) renderSectionFlyout(openFlyoutSectionId);
    if (!homeView.hidden) renderHomeView();
    if (!favoritesPopover.hidden) renderFavoritesPopover();
  }

  // --- Render 1C-Style Per-Section Flyout Menu ---

  function renderSectionFlyout(sectionId) {
    const sec = getAllowedSections().find((s) => s.id === sectionId);
    if (!sec) {
      closeFlyout();
      return;
    }
    flyoutTitle.textContent = sec.title;
    const openSet = new Set(openFunctions);
    const fragment = document.createDocumentFragment();

    for (const col of sec.columns) {
      const colEl = el("section", "dw-flyout__col");
      colEl.append(el("h3", "dw-flyout__col-title", col.title));
      const list = el("ul", "dw-flyout__list");

      for (const item of col.items) {
        const li = el("li", "dw-flyout__li");
        const isFav = favorites.has(item.id);
        const isOpen = !item.isAction && item.id === `fn:${item.functionKey}` && openSet.has(item.functionKey);

        const starBtn = el("button", `dw-flyout__star${isFav ? " is-starred" : ""}`);
        starBtn.type = "button";
        starBtn.dataset.dwStarId = item.id;
        starBtn.setAttribute("aria-pressed", String(isFav));
        starBtn.title = isFav ? "Убрать из избранного" : "Добавить в избранное";
        starBtn.setAttribute("aria-label", starBtn.title);
        starBtn.append(createIcon("star", "dw-flyout__star-icon"));

        const btn = el("button", "dw-flyout__item");
        btn.type = "button";
        btn.dataset.dwCatalogId = item.id;
        const copy = el("span", "dw-flyout__item-text");
        copy.append(
          el("span", "dw-flyout__item-title", item.title),
          el("span", "dw-flyout__item-desc", item.description),
        );
        btn.append(copy);
        if (isOpen) btn.append(el("span", "dw-flyout__open-badge", "Открыто"));

        li.append(btn, starBtn);
        list.append(li);
      }

      colEl.append(list);
      fragment.append(colEl);
    }

    flyoutBody.replaceChildren(fragment);
  }

  function openSectionFlyout(sectionId) {
    if (!activeMode) return;
    if (!flyout.hidden && openFlyoutSectionId === sectionId) {
      closeFlyout();
      return;
    }
    hideGroupPopover();
    closeFavoritesPopover();
    closeContextMenu();
    closePalette();
    openFlyoutSectionId = sectionId;
    renderSectionFlyout(sectionId);
    flyoutBackdrop.hidden = false;
    flyout.hidden = false;
    renderStaticSections();
  }

  function closeFlyout() {
    if (flyout.hidden) return;
    flyout.hidden = true;
    flyoutBackdrop.hidden = true;
    openFlyoutSectionId = null;
    renderStaticSections();
  }

  // --- Favorites Popover ---

  function renderFavoritesPopover() {
    const allowedItems = Object.values(FORM_ITEMS).filter((item) => favorites.has(item.id) && isFormItemAllowed(item));
    const head = el("div", "dw-favorites-popover__head", "Избранные формы");
    if (!allowedItems.length) {
      const empty = el("p", "dw-favorites-popover__empty", "Нажмите ★ рядом с любой формой в меню раздела, чтобы закрепить её здесь.");
      favoritesPopover.replaceChildren(head, empty);
      return;
    }
    const list = el("div", "dw-favorites-popover__list");
    for (const item of allowedItems) {
      const btn = el("button", "dw-favorites-popover__item");
      btn.type = "button";
      btn.dataset.dwCatalogId = item.id;
      btn.append(createIcon(item.icon, "dw-favorites-popover__icon"), el("span", "", item.title));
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
    favoritesBtn.setAttribute("aria-expanded", "true");
  }

  function closeFavoritesPopover() {
    if (favoritesPopover.hidden) return;
    favoritesPopover.hidden = true;
    favoritesBtn.setAttribute("aria-expanded", "false");
  }

  // --- Home View ("Начальная страница") ---

  function renderHomeView() {
    const allowedSections = getAllowedSections();
    const allowedItems = Object.values(FORM_ITEMS).filter(isFormItemAllowed);
    const openSet = new Set(openFunctions);
    const userFio = window.aggregatorAuthState?.user?.fio || "";

    const header = el("header", "dw-home__header");
    const headText = el("div", "dw-home__heading");
    headText.append(
      el("h1", "dw-home__title", "Начальная страница"),
      el("p", "dw-home__subtitle", userFio
        ? `${userFio} — выберите раздел слева или откройте нужную форму ниже`
        : "Выберите раздел слева — каждая форма и карточка номенклатуры открывается отдельной вкладкой"),
    );
    const quickBtn = el("button", "dw-home__quick-btn");
    quickBtn.type = "button";
    quickBtn.append(createIcon("search", "dw-home__quick-icon"), el("span", "", "Быстрый поиск"), el("kbd", "dw-kbd", "Ctrl+K"));
    quickBtn.addEventListener("click", () => openPalette());
    header.append(headText, quickBtn);

    const blocks = [header];

    // Live Tasks widget on Home page
    const tasksBridge = window.__aggregatorTasksBridge;
    if (tasksBridge && window.aggregatorAuthState?.user) {
      const tSum = tasksBridge.getSummary();
      const tStrip = el("section", "dw-home-reminders");
      const tHead = el("div", "dw-home-reminders__head");
      const tTitle = el("h2", "dw-home-reminders__title");
      tTitle.append(createIcon("tasks", "dw-home__col-icon"), el("span", "", "Мои задачи"));
      if (tSum?.openMineCount > 0) {
        tTitle.append(el("span", `rem-pill ${tSum.overdueMineCount > 0 ? "rem-pill--overdue" : "rem-pill--active"}`, `К выполнению: ${tSum.openMineCount}`));
      }
      const tActions = el("div", "dw-home-reminders__actions");
      const newTaskBtn = el("button", "dg-btn dg-btn--primary", "+ Задача");
      newTaskBtn.type = "button";
      newTaskBtn.addEventListener("click", () => tasksBridge.openCreate());
      const allTasksBtn = el("button", "dg-btn", "Открыть все");
      allTasksBtn.type = "button";
      allTasksBtn.addEventListener("click", () => openFunction("tasks"));
      tActions.append(newTaskBtn, allTasksBtn);
      tHead.append(tTitle, tActions);

      const tList = el("div", "dw-home-reminders__list");
      tStrip.append(tHead, tList);
      blocks.push(tStrip);

      tasksBridge.fetchMine().then((mineTasks) => {
        if (!tList.isConnected) return;
        tList.replaceChildren();
        const openTasks = mineTasks.filter((t) => t.myAssignee?.status !== "done").slice(0, 6);
        if (openTasks.length === 0) {
          tList.append(el("div", "dw-home__subtitle", "Открытых задач нет."));
          return;
        }
        for (const task of openTasks) {
          const st = task.myAssignee?.status || "todo";
          const card = el("div", `rem-card rem-card--priority-${task.priority}${st === "not_done" || task.myAssignee?.isOverdue ? " rem-card--overdue" : ""}`);
          const topRow = el("div", "task-mcard__head");
          const chk = el("button", st === "done" ? "✓" : st === "not_done" ? "✕" : "", `task-check-btn${st === "done" ? " is-done" : st === "not_done" ? " is-not-done" : ""}`);
          chk.type = "button";
          chk.title = "Отметить выполненной";
          chk.addEventListener("click", () => void tasksBridge.setStatus(task.id, st === "done" ? "todo" : "done", ""));
          const t = el("h3", "rem-card__title", task.title);
          t.addEventListener("click", () => tasksBridge.openDetail(task.id));
          topRow.append(chk, t);
          card.append(topRow);
          if (task.checklistTotal > 0) {
            card.append(el("div", "rem-card__meta", `Чек-лист: ${task.checklistDone}/${task.checklistTotal}`));
          }
          tList.append(card);
        }
      }).catch(() => {});
    }

    // Live Reminders widget on Home page
    const remBridge = window.__aggregatorRemindersBridge;
    if (remBridge && window.aggregatorAuthState?.user) {
      const sum = remBridge.getSummary();
      const remStrip = el("section", "dw-home-reminders");
      const remHead = el("div", "dw-home-reminders__head");
      const remTitle = el("h2", "dw-home-reminders__title");
      remTitle.append(createIcon("reminders", "dw-home__col-icon"), el("span", "", "Напоминания"));
      if (sum?.dueCount > 0) {
        const badge = el("span", `rem-pill ${sum.overdueCount > 0 ? "rem-pill--overdue" : "rem-pill--active"}`, `Актуально: ${sum.dueCount}`);
        remTitle.append(badge);
      }
      const remActions = el("div", "dw-home-reminders__actions");
      const newRemBtn = el("button", "dg-btn dg-btn--primary", "+ Напоминание");
      newRemBtn.type = "button";
      newRemBtn.addEventListener("click", () => remBridge.openCreate());
      const allRemBtn = el("button", "dg-btn", "Открыть все");
      allRemBtn.type = "button";
      allRemBtn.addEventListener("click", () => openFunction("reminders"));
      remActions.append(newRemBtn, allRemBtn);
      remHead.append(remTitle, remActions);

      const remList = el("div", "dw-home-reminders__list");
      remStrip.append(remHead, remList);
      blocks.push(remStrip);

      remBridge.fetchMine().then((mineItems) => {
        if (!remList.isConnected) return;
        remList.replaceChildren();
        const topItems = mineItems.slice(0, 6);
        if (topItems.length === 0) {
          remList.append(el("div", "dw-home__subtitle", "Активных напоминаний нет."));
          return;
        }
        for (const item of topItems) {
          const card = el("div", `rem-card rem-card--priority-${item.priority}${item.myRecipient?.isOverdue ? " rem-card--overdue" : ""}`);
          const topRow = el("div", "rem-card__top");
          const t = el("h3", "rem-card__title", item.title);
          t.addEventListener("click", () => remBridge.openDetail(item.id));
          topRow.append(t, el("span", `rem-pill ${item.myRecipient?.isOverdue ? "rem-pill--overdue" : "rem-pill--active"}`, item.myRecipient?.isOverdue ? "Просрочено" : "Активно"));
          card.append(topRow);
          if (item.scheduleSummary) {
            card.append(el("div", "rem-card__meta", item.scheduleSummary));
          }
          const actRow = el("div", "rem-card__actions");
          if (item.canComplete && !item.requireComment) {
            const ok = el("button", "rem-mini-btn rem-mini-btn--ok", "✓ Выполнено");
            ok.type = "button";
            ok.addEventListener("click", () => void remBridge.complete(item.id));
            actRow.append(ok);
          }
          if (item.canSnooze) {
            const sn = el("button", "rem-mini-btn", "+1ч");
            sn.type = "button";
            sn.addEventListener("click", () => void remBridge.snooze(item.id, { minutes: 60 }));
            actRow.append(sn);
          }
          if (actRow.childElementCount) card.append(actRow);
          remList.append(card);
        }
      }).catch(() => {});
    }

    const favItems = allowedItems.filter((item) => favorites.has(item.id));
    if (favItems.length) {
      const strip = el("section", "dw-home__strip");
      strip.append(el("h2", "dw-home__strip-title", "Избранное"));
      const chips = el("div", "dw-home__chips");
      for (const item of favItems) {
        const chip = el("button", "dw-home__chip");
        chip.type = "button";
        chip.dataset.dwCatalogId = item.id;
        chip.append(createIcon(item.icon, "dw-home__chip-icon"), el("span", "", item.title));
        chips.append(chip);
      }
      strip.append(chips);
      blocks.push(strip);
    }

    const recentItems = recentIds.map((id) => FORM_ITEMS[id]).filter(isFormItemAllowed).slice(0, 6);
    if (recentItems.length) {
      const strip = el("section", "dw-home__strip");
      strip.append(el("h2", "dw-home__strip-title", "Недавние формы"));
      const chips = el("div", "dw-home__chips");
      for (const item of recentItems) {
        const chip = el("button", "dw-home__chip dw-home__chip--subtle");
        chip.type = "button";
        chip.dataset.dwCatalogId = item.id;
        chip.append(createIcon(item.icon, "dw-home__chip-icon"), el("span", "", item.title));
        chips.append(chip);
      }
      strip.append(chips);
      blocks.push(strip);
    }

    const grid = el("div", "dw-home__directory");
    for (const sec of allowedSections) {
      const col = el("section", "dw-home__col");
      const titleRow = el("h2", "dw-home__col-title");
      titleRow.append(createIcon(sec.icon, "dw-home__col-icon"), el("span", "", sec.title));
      col.append(titleRow);

      const list = el("ul", "dw-home__list");
      const seenIds = new Set();
      for (const group of sec.columns) {
        for (const item of group.items) {
          if (seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          const li = el("li", "dw-home__li");
          const isFav = favorites.has(item.id);
          const isOpen = !item.isAction && item.id === `fn:${item.functionKey}` && openSet.has(item.functionKey);

          const starBtn = el("button", `dw-flyout__star${isFav ? " is-starred" : ""}`);
          starBtn.type = "button";
          starBtn.dataset.dwStarId = item.id;
          starBtn.setAttribute("aria-pressed", String(isFav));
          starBtn.title = isFav ? "Убрать из избранного" : "Добавить в избранное";
          starBtn.setAttribute("aria-label", starBtn.title);
          starBtn.append(createIcon("star", "dw-flyout__star-icon"));

          const btn = el("button", "dw-home__item");
          btn.type = "button";
          btn.dataset.dwCatalogId = item.id;
          const copy = el("span", "dw-home__item-copy");
          copy.append(el("span", "dw-home__item-title", item.title));
          btn.append(copy);
          if (isOpen) btn.append(el("span", "dw-flyout__open-badge", "Открыто"));

          li.append(starBtn, btn);
          list.append(li);
        }
      }
      col.append(list);
      grid.append(col);
    }
    blocks.push(grid);

    const shortcuts = el("footer", "dw-home__shortcuts");
    for (const [keycap, desc] of [
      ["Ctrl+K", "поиск формы"],
      ["Alt+← / →", "назад и вперёд"],
      ["Alt+W", "закрыть вкладку"],
      ["СКМ", "закрыть вкладку"],
    ]) {
      const pair = el("span", "dw-home__shortcut");
      pair.append(el("kbd", "dw-kbd", keycap), el("span", "", desc));
      shortcuts.append(pair);
    }
    blocks.push(shortcuts);

    homeView.replaceChildren(...blocks);
  }

  // --- Command Palette (Ctrl+K) ---

  let paletteItems = [];
  let paletteSelectedIndex = 0;
  let paletteWorkOrders = [];
  let paletteCustomerOrders = [];
  let paletteOrdersFetchedAt = 0;
  let paletteOrdersLoading = false;
  let paletteOrdersAbort = null;
  let paletteCustomers = [];
  let paletteCustomersQuery = "";
  let paletteCustomersLoading = false;
  let paletteCustomersTimer = null;
  let paletteCustomersAbort = null;
  let paletteArchiveItems = [];
  let paletteArchiveQuery = "";
  let paletteArchiveLoading = false;
  let paletteArchiveTimer = null;
  let paletteArchiveAbort = null;
  let paletteArchiveTotalCount = null;
  const paletteArchiveCache = new Map();
  const PALETTE_ARCHIVE_CACHE_TTL_MS = 30_000;
  const PALETTE_ARCHIVE_CACHE_MAX = 40;

  const paletteMoneyFmt = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 });
  const formatPaletteShortDate = (iso) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return match ? `${match[3]}.${match[2]}.${match[1]}` : "";
  };
  const normalizePaletteSearch = (value) => String(value ?? "").normalize("NFC").toLocaleLowerCase("ru-RU").replace(/\s+/g, " ").trim();
  const paletteTokens = (query) => normalizePaletteSearch(query).split(" ").filter(Boolean);
  const matchesAllTokens = (haystack, tokens) => {
    if (!tokens.length) return true;
    const norm = normalizePaletteSearch(haystack);
    return tokens.every((t) => norm.includes(t));
  };

  function syncPaletteOrdersFromBridge() {
    const snap = window.__aggregatorRepairsBridge?.getSnapshot?.();
    if (!snap) return;
    if (Array.isArray(snap.workOrders) && snap.workOrders.length) paletteWorkOrders = snap.workOrders;
    if (Array.isArray(snap.customerOrders) && snap.customerOrders.length) paletteCustomerOrders = snap.customerOrders;
  }

  async function ensurePaletteOrdersLoaded() {
    if (!isFunctionAllowed("repairs")) return;
    syncPaletteOrdersFromBridge();
    const fresh = (Date.now() - paletteOrdersFetchedAt) < 60_000;
    const needWork = paletteWorkOrders.length === 0 || !fresh;
    const needOrders = paletteCustomerOrders.length === 0 || !fresh;
    if (!needWork && !needOrders) return;
    if (paletteOrdersLoading) return;

    paletteOrdersAbort?.abort();
    const abort = new AbortController();
    paletteOrdersAbort = abort;
    paletteOrdersLoading = true;
    renderPalette();

    const tasks = [];
    if (needWork) {
      tasks.push(
        fetch("/api/repairs", { cache: "no-store", signal: abort.signal })
          .then((res) => (res.ok ? res.json() : null))
          .then((payload) => {
            if (abort.signal.aborted) return;
            const list = Array.isArray(payload?.repairs) ? payload.repairs : Array.isArray(payload?.cards) ? payload.cards : null;
            if (list) paletteWorkOrders = list;
          })
          .catch(() => {}),
      );
    }
    if (needOrders) {
      tasks.push(
        fetch("/api/repairs/open-orders?limit=200", { cache: "no-store", signal: abort.signal })
          .then((res) => (res.ok ? res.json() : null))
          .then((payload) => {
            if (abort.signal.aborted) return;
            const list = Array.isArray(payload?.items) ? payload.items : Array.isArray(payload?.orders) ? payload.orders : null;
            if (list) paletteCustomerOrders = list;
          })
          .catch(() => {}),
      );
    }
    try {
      await Promise.all(tasks);
      if (!abort.signal.aborted) paletteOrdersFetchedAt = Date.now();
    } finally {
      if (paletteOrdersAbort === abort) {
        paletteOrdersAbort = null;
        paletteOrdersLoading = false;
        if (!paletteBackdrop.hidden) renderPalette();
      }
    }
  }

  function schedulePaletteCustomerSearch(rawQuery) {
    window.clearTimeout(paletteCustomersTimer);
    paletteCustomersTimer = null;
    const trimmed = rawQuery.trim();
    if (!isFunctionAllowed("customers") || trimmed.length < 2) {
      paletteCustomersAbort?.abort();
      paletteCustomersAbort = null;
      paletteCustomersLoading = false;
      paletteCustomers = [];
      paletteCustomersQuery = "";
      return;
    }
    if (trimmed === paletteCustomersQuery && !paletteCustomersLoading) return;
    paletteCustomersTimer = window.setTimeout(async () => {
      paletteCustomersTimer = null;
      paletteCustomersAbort?.abort();
      const abort = new AbortController();
      paletteCustomersAbort = abort;
      paletteCustomersLoading = true;
      paletteCustomersQuery = trimmed;
      if (!paletteBackdrop.hidden) renderPalette();
      try {
        const params = new URLSearchParams({ q: trimmed, limit: "10" });
        const res = await fetch(`/api/customers?${params.toString()}`, { cache: "no-store", signal: abort.signal });
        if (!res.ok || abort.signal.aborted) return;
        const payload = await res.json().catch(() => null);
        if (abort.signal.aborted) return;
        paletteCustomers = Array.isArray(payload?.items) ? payload.items : [];
      } catch {
        if (!abort.signal.aborted) paletteCustomers = [];
      } finally {
        if (paletteCustomersAbort === abort) {
          paletteCustomersAbort = null;
          paletteCustomersLoading = false;
          if (!paletteBackdrop.hidden) renderPalette();
        }
      }
    }, 180);
  }

  function getCachedPaletteArchive(trimmed) {
    const key = normalizePaletteSearch(trimmed);
    const now = Date.now();
    const exact = paletteArchiveCache.get(key);
    if (exact && (now - exact.at) < PALETTE_ARCHIVE_CACHE_TTL_MS) {
      return exact;
    }
    if (exact) paletteArchiveCache.delete(key);
    // If a shorter prefix already returned 0 matches in 1C, any stricter single-word extension also has 0 matches.
    if (!key.includes(" ")) {
      for (let len = key.length - 1; len >= 2; len -= 1) {
        const prefixEntry = paletteArchiveCache.get(key.slice(0, len));
        if (prefixEntry && (now - prefixEntry.at) < PALETTE_ARCHIVE_CACHE_TTL_MS && prefixEntry.items.length === 0) {
          return { items: [], totalCount: 0, at: prefixEntry.at };
        }
      }
    }
    return null;
  }

  function setCachedPaletteArchive(trimmed, items, totalCount) {
    const key = normalizePaletteSearch(trimmed);
    if (paletteArchiveCache.has(key)) paletteArchiveCache.delete(key);
    paletteArchiveCache.set(key, { items, totalCount, at: Date.now() });
    if (paletteArchiveCache.size > PALETTE_ARCHIVE_CACHE_MAX) {
      const oldestKey = paletteArchiveCache.keys().next().value;
      if (oldestKey !== undefined) paletteArchiveCache.delete(oldestKey);
    }
  }

  function resetPaletteArchiveSearch({ clearCache = false } = {}) {
    window.clearTimeout(paletteArchiveTimer);
    paletteArchiveTimer = null;
    paletteArchiveAbort?.abort();
    paletteArchiveAbort = null;
    paletteArchiveLoading = false;
    paletteArchiveItems = [];
    paletteArchiveQuery = "";
    paletteArchiveTotalCount = null;
    if (clearCache) paletteArchiveCache.clear();
  }

  function canViewRepairsArchive() {
    const user = window.aggregatorAuthState?.user;
    if (!user || user.isAdmin) return true;
    return user.repairSettings?.canViewArchive !== false;
  }

  function schedulePaletteArchiveSearch(rawQuery) {
    window.clearTimeout(paletteArchiveTimer);
    paletteArchiveTimer = null;
    const trimmed = rawQuery.trim();
    if (!isFunctionAllowed("repairs") || !canViewRepairsArchive() || trimmed.length < 2) {
      resetPaletteArchiveSearch();
      return;
    }
    const cached = getCachedPaletteArchive(trimmed);
    if (cached) {
      paletteArchiveAbort?.abort();
      paletteArchiveAbort = null;
      paletteArchiveLoading = false;
      paletteArchiveQuery = trimmed;
      paletteArchiveItems = cached.items;
      paletteArchiveTotalCount = cached.totalCount;
      return;
    }
    if (trimmed === paletteArchiveQuery && !paletteArchiveLoading) return;
    paletteArchiveTimer = window.setTimeout(async () => {
      paletteArchiveTimer = null;
      paletteArchiveAbort?.abort();
      const abort = new AbortController();
      paletteArchiveAbort = abort;
      paletteArchiveLoading = true;
      paletteArchiveQuery = trimmed;
      if (!paletteBackdrop.hidden) renderPalette();
      try {
        const params = new URLSearchParams({
          docType: "all",
          clientType: "all",
          offset: "0",
          limit: "12",
          compact: "1",
          query: trimmed,
        });
        const signal = typeof AbortSignal.any === "function" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)])
          : abort.signal;
        const res = await fetch(`/api/repairs/archive?${params.toString()}`, { cache: "no-store", signal });
        if (abort.signal.aborted) return;
        if (!res.ok) {
          paletteArchiveItems = [];
          paletteArchiveTotalCount = null;
          return;
        }
        const payload = await res.json().catch(() => null);
        if (abort.signal.aborted) return;
        const items = Array.isArray(payload?.items) ? payload.items : [];
        const totalCount = typeof payload?.totalCount === "number" ? payload.totalCount : null;
        paletteArchiveItems = items;
        paletteArchiveTotalCount = totalCount;
        setCachedPaletteArchive(trimmed, items, totalCount);
      } catch {
        if (!abort.signal.aborted) {
          paletteArchiveItems = [];
          paletteArchiveTotalCount = null;
        }
      } finally {
        if (paletteArchiveAbort === abort) {
          paletteArchiveAbort = null;
          paletteArchiveLoading = false;
          if (!paletteBackdrop.hidden) renderPalette();
        }
      }
    }, 300);
  }

  function openArchiveOrderFromPalette(item) {
    if (!item?.documentId || !canViewRepairsArchive()) return;
    const bridge = window.__aggregatorRepairsBridge;
    if (bridge?.openArchiveOrder) {
      bridge.openArchiveOrder(item);
    } else {
      focusFunctionTab("repairs");
    }
  }

  function openWorkOrderFromPalette(card) {
    if (!card?.documentId) return;
    const bridge = window.__aggregatorRepairsBridge;
    if (bridge?.openWorkOrder) {
      bridge.openWorkOrder(card);
    } else {
      focusFunctionTab("repairs");
    }
  }

  function openCustomerOrderFromPalette(item) {
    if (!item?.documentId) return;
    const bridge = window.__aggregatorRepairsBridge;
    if (bridge?.openCustomerOrder) {
      bridge.openCustomerOrder(item);
    } else {
      focusFunctionTab("repairs");
    }
  }

  function openCustomerFromPalette(customer) {
    if (!customer?.id) return;
    focusFunctionTab("customers", { skipSectionRefresh: true });
    window.__aggregatorCustomersBridge?.openCustomer?.(customer.id, customer.name || "");
  }

  function buildPaletteItems(query) {
    const q = normalizePaletteSearch(query);
    const tokens = paletteTokens(query);
    const items = [];
    const seenWorkIds = new Set();
    const seenOrderIds = new Set();

    if (q) {
      syncPaletteOrdersFromBridge();

      // 1. Search by Ответственный -> show their work orders (З-Н) and customer orders (З-П)
      if (isFunctionAllowed("repairs")) {
        const respMatches = [];
        for (const card of paletteWorkOrders) {
          if (!card?.responsibleFio) continue;
          if (matchesAllTokens(card.responsibleFio, tokens)) {
            seenWorkIds.add(card.documentId);
            const clientLabel = card.counterpartyName || card.vehicleName || "Без контрагента";
            const meta = [
              card.responsibleFio,
              card.status,
              typeof card.total === "number" ? `${paletteMoneyFmt.format(card.total)} ₽` : "",
            ].filter(Boolean).join(" · ");
            respMatches.push({
              id: `resp-wo:${card.documentId}`,
              group: "По ответственному",
              title: `З-Н ${card.number} — ${clientLabel}`,
              subtitle: meta,
              icon: "works",
              badge: "Заказ-наряд",
              run: () => openWorkOrderFromPalette(card),
            });
          }
        }
        for (const ord of paletteCustomerOrders) {
          if (!ord?.responsibleFio) continue;
          if (matchesAllTokens(ord.responsibleFio, tokens)) {
            seenOrderIds.add(ord.documentId);
            const clientLabel = ord.customerName || "Без контрагента";
            const meta = [
              ord.responsibleFio,
              ord.status,
              typeof ord.total === "number" ? `${paletteMoneyFmt.format(ord.total)} ₽` : "",
            ].filter(Boolean).join(" · ");
            respMatches.push({
              id: `resp-co:${ord.documentId}`,
              group: "По ответственному",
              title: `З-П ${ord.number} — ${clientLabel}`,
              subtitle: meta,
              icon: "document",
              badge: "Заказ покупателя",
              run: () => openCustomerOrderFromPalette(ord),
            });
          }
        }
        items.push(...respMatches.slice(0, 14));

        // 2. Search by Наименование контрагента / авто / номер -> Заказ-наряды (З-Н)
        const woMatches = [];
        for (const card of paletteWorkOrders) {
          if (!card?.documentId || seenWorkIds.has(card.documentId)) continue;
          const haystack = [
            card.counterpartyName,
            card.vehicleName,
            card.number,
            card.responsibleFio,
            card.contactName,
            card.contactPhone,
          ].filter(Boolean).join(" ");
          if (!matchesAllTokens(haystack, tokens)) continue;
          const clientLabel = card.counterpartyName
            ? (card.vehicleName ? `${card.counterpartyName} · ${card.vehicleName}` : card.counterpartyName)
            : (card.vehicleName || "Без контрагента");
          const meta = [
            card.status,
            card.responsibleFio ? `Отв.: ${card.responsibleFio}` : "",
            typeof card.total === "number" ? `${paletteMoneyFmt.format(card.total)} ₽` : "",
          ].filter(Boolean).join(" · ");
          woMatches.push({
            id: `wo:${card.documentId}`,
            group: "Заказ-наряды",
            title: `З-Н ${card.number} — ${clientLabel}`,
            subtitle: meta || "Заказ-наряд",
            icon: "works",
            badge: "Заказ-наряд",
            run: () => openWorkOrderFromPalette(card),
          });
          if (woMatches.length >= 10) break;
        }
        items.push(...woMatches);

        // 3. Search by Наименование контрагента / договор / номер -> Заказы покупателя (З-П)
        const coMatches = [];
        for (const ord of paletteCustomerOrders) {
          if (!ord?.documentId || seenOrderIds.has(ord.documentId)) continue;
          const haystack = [
            ord.customerName,
            ord.contractName,
            ord.number,
            ord.responsibleFio,
            ord.contactName,
            ord.contactPhone,
          ].filter(Boolean).join(" ");
          if (!matchesAllTokens(haystack, tokens)) continue;
          const clientLabel = ord.customerName || "Без контрагента";
          const meta = [
            ord.contractName,
            ord.status,
            ord.responsibleFio ? `Отв.: ${ord.responsibleFio}` : "",
            typeof ord.total === "number" ? `${paletteMoneyFmt.format(ord.total)} ₽` : "",
          ].filter(Boolean).join(" · ");
          coMatches.push({
            id: `co:${ord.documentId}`,
            group: "Заказы покупателя",
            title: `З-П ${ord.number} — ${clientLabel}`,
            subtitle: meta || "Заказ покупателя",
            icon: "document",
            badge: "Заказ покупателя",
            run: () => openCustomerOrderFromPalette(ord),
          });
          if (coMatches.length >= 10) break;
        }
        items.push(...coMatches);
      }

      // 4. Search Покупатели (обычный покупатель / контрагент)
      if (isFunctionAllowed("customers") && paletteCustomers.length) {
        for (const customer of paletteCustomers.slice(0, 10)) {
          const meta = [
            customer.clientType === "legal" ? "Юр. лицо" : customer.clientType === "individual" ? "Физ. лицо" : "",
            customer.phone,
            customer.inn ? `ИНН ${customer.inn}` : "",
          ].filter(Boolean).join(" · ");
          items.push({
            id: `customer:${customer.id}`,
            group: "Покупатели",
            title: customer.name,
            subtitle: meta || "Карточка покупателя",
            icon: "customers",
            badge: "Покупатель",
            run: () => openCustomerFromPalette(customer),
          });
        }
      }
    }

    for (const ord of repairOrders) {
      const text = `${ord.fullTitle} ${ord.subtitle || ""} ${ord.number || ""} заказ наряд покупателя`.toLowerCase();
      if (q && !matchesAllTokens(text, tokens)) continue;
      items.push({
        id: `order:${ord.key}`,
        group: "Открытые вкладки",
        title: ord.fullTitle,
        subtitle: ord.subtitle ? `Открытый документ · ${ord.subtitle}` : "Открытый заказ-наряд",
        icon: "document",
        badge: ord.isDirty ? "Не сохр." : "Открыт",
        run: () => focusOrderTab(ord.key),
      });
    }

    for (const card of productCards) {
      const text = `${card.title} ${card.subtitle || ""} карточка номенклатура`.toLowerCase();
      if (q && !matchesAllTokens(text, tokens)) continue;
      items.push({
        id: `card:${card.key}`,
        group: "Открытые вкладки",
        title: card.title,
        subtitle: card.subtitle ? `Карточка номенклатуры · ${card.subtitle}` : "Открытая карточка номенклатуры",
        icon: "card",
        badge: card.hasDraft ? "Черновик" : "Карточка",
        run: () => focusCardTab(card.key),
      });
    }

    for (const key of openFunctions) {
      if (!isFunctionAllowed(key)) continue;
      const display = getTabDisplay(key);
      const text = `${display.title} ${display.tag || ""} открыто`.toLowerCase();
      if (q && !matchesAllTokens(text, tokens)) continue;
      items.push({
        id: `open:${key}`,
        group: "Открытые вкладки",
        title: display.title,
        subtitle: display.tag ? `Открытая вкладка · ${display.tag}` : "Открытая вкладка",
        icon: display.icon,
        badge: "Открыто",
        run: () => focusFunctionTab(key),
      });
    }

    const openSet = new Set(openFunctions);
    for (const entry of Object.values(FORM_ITEMS)) {
      if (!isFormItemAllowed(entry)) continue;
      if (!q && !entry.isAction && entry.id === `fn:${entry.functionKey}` && openSet.has(entry.functionKey)) continue;
      const haystack = `${entry.title} ${entry.description} ${entry.keywords}`.toLowerCase();
      if (q && !matchesAllTokens(haystack, tokens)) continue;
      items.push({
        id: entry.id,
        group: "Формы и разделы",
        title: entry.title,
        subtitle: entry.description,
        icon: entry.icon,
        badge: favorites.has(entry.id) ? "★" : null,
        run: () => openFormItem(entry),
      });
    }

    // 5. Archived Work Orders (З-Н) and Customer Orders (З-П) — strictly after all other results
    if (q && isFunctionAllowed("repairs") && paletteArchiveQuery === query.trim() && paletteArchiveItems.length) {
      const activeWorkIds = new Set(paletteWorkOrders.map((c) => c?.documentId).filter(Boolean));
      const activeOrderIds = new Set(paletteCustomerOrders.map((o) => o?.documentId).filter(Boolean));
      const archiveMatches = [];
      for (const arch of paletteArchiveItems) {
        if (!arch?.documentId) continue;
        const isWorkOrder = arch.documentType === "workOrder";
        if (isWorkOrder && (seenWorkIds.has(arch.documentId) || activeWorkIds.has(arch.documentId))) continue;
        if (!isWorkOrder && (seenOrderIds.has(arch.documentId) || activeOrderIds.has(arch.documentId))) continue;
        const prefix = isWorkOrder ? "З-Н" : "З-П";
        let clientLabel = arch.customerName || "";
        if (clientLabel) {
          if (arch.vehicleName && arch.vehicleName !== clientLabel) {
            clientLabel = `${clientLabel} · ${arch.vehicleName}`;
          } else if (arch.isLegalEntity && arch.contractName && arch.contractName !== clientLabel) {
            clientLabel = `${clientLabel} · ${arch.contractName}`;
          }
        } else {
          clientLabel = arch.vehicleName || arch.contractName || "Без контрагента";
        }
        const shortDate = formatPaletteShortDate(arch.date);
        const statusLabel = arch.cancelled ? "Отменён" : (arch.status || "Завершён");
        const meta = [
          shortDate,
          statusLabel,
          arch.responsibleFio ? `Отв.: ${arch.responsibleFio}` : "",
          typeof arch.total === "number" ? `${paletteMoneyFmt.format(arch.total)} ₽` : "",
        ].filter(Boolean).join(" · ");
        archiveMatches.push({
          id: `archive:${arch.documentType}:${arch.documentId}`,
          groupKind: "archive",
          isArchive: true,
          isCancelled: arch.cancelled === true,
          docTypeLabel: isWorkOrder ? "З-Н" : "З-П",
          title: `${prefix} ${arch.number} — ${clientLabel}`,
          subtitle: meta || (isWorkOrder ? "Архивный заказ-наряд" : "Архивный заказ покупателя"),
          icon: "archive",
          badge: arch.cancelled ? "Отменён" : "Архив",
          run: () => openArchiveOrderFromPalette(arch),
        });
      }
      if (archiveMatches.length) {
        const archiveGroupTitle = typeof paletteArchiveTotalCount === "number" && paletteArchiveTotalCount > archiveMatches.length
          ? `Архив З-Н и З-П (${archiveMatches.length} из ${paletteArchiveTotalCount})`
          : `Архив З-Н и З-П (${archiveMatches.length})`;
        for (const match of archiveMatches) {
          match.group = archiveGroupTitle;
          items.push(match);
        }
      }
    }

    return items;
  }

  function renderPalette() {
    paletteItems = buildPaletteItems(paletteInput.value);
    if (paletteSelectedIndex >= paletteItems.length) paletteSelectedIndex = 0;

    const trimmed = paletteInput.value.trim();
    const archivePending = isFunctionAllowed("repairs") && trimmed.length >= 2 && (paletteArchiveLoading || Boolean(paletteArchiveTimer));

    if (!paletteItems.length) {
      const loadingMsg = (paletteOrdersLoading || paletteCustomersLoading)
        ? "Ищем заказы и покупателей…"
        : archivePending
          ? "Ищем в архиве З-Н и З-П…"
          : "Ничего не найдено";
      paletteList.replaceChildren(el("p", "dw-palette__empty", loadingMsg));
      return;
    }

    const fragment = document.createDocumentFragment();
    let lastGroup = null;
    paletteItems.forEach((item, index) => {
      if (item.group && item.group !== lastGroup) {
        lastGroup = item.group;
        const groupEl = el("div", `dw-palette__group${item.groupKind === "archive" ? " dw-palette__group--archive" : ""}`);
        if (item.groupKind === "archive") {
          groupEl.append(
            createIcon("archive", "dw-palette__group-icon"),
            el("span", "dw-palette__group-label", item.group),
            el("span", "dw-palette__group-note", "завершённые и отменённые"),
          );
        } else {
          groupEl.textContent = item.group;
        }
        fragment.append(groupEl);
      }
      const itemClasses = [
        "dw-palette__item",
        index === paletteSelectedIndex ? "is-selected" : "",
        item.isArchive ? "dw-palette__item--archive" : "",
        item.isCancelled ? "dw-palette__item--archive-cancelled" : "",
      ].filter(Boolean).join(" ");
      const btn = el("button", itemClasses);
      btn.type = "button";
      btn.dataset.dwPaletteIndex = String(index);
      if (item.isArchive) btn.dataset.dwPaletteArchive = "true";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(index === paletteSelectedIndex));
      const copy = el("span", "dw-palette__copy");
      copy.append(
        el("span", "dw-palette__title", item.title),
        el("span", "dw-palette__subtitle", item.subtitle),
      );
      btn.append(createIcon(item.icon, "dw-palette__icon"), copy);
      if (item.isArchive) {
        const badges = el("span", "dw-palette__badges");
        if (item.docTypeLabel) {
          badges.append(el("span", `dw-palette__badge dw-palette__badge--doctype${item.docTypeLabel === "З-Н" ? " is-wo" : " is-co"}`, item.docTypeLabel));
        }
        if (item.badge) {
          badges.append(el("span", `dw-palette__badge dw-palette__badge--archive${item.isCancelled ? " is-cancelled" : ""}`, item.badge));
        }
        btn.append(badges);
      } else if (item.badge) {
        btn.append(el("span", "dw-palette__badge", item.badge));
      }
      fragment.append(btn);
    });
    if (trimmed.length >= 2 && (paletteOrdersLoading || paletteCustomersLoading || archivePending)) {
      const statusParts = [];
      if (paletteOrdersLoading || paletteCustomersLoading) statusParts.push("заказы и покупателей");
      if (archivePending) statusParts.push("архив З-Н и З-П");
      const statusCls = archivePending && !paletteOrdersLoading && !paletteCustomersLoading
        ? "dw-palette__status dw-palette__status--archive"
        : "dw-palette__status";
      fragment.append(el("p", statusCls, `Загрузка: ${statusParts.join(", ")}…`));
    }
    paletteList.replaceChildren(fragment);
    paletteList.querySelector(".dw-palette__item.is-selected")?.scrollIntoView({ block: "nearest" });
  }

  function openPalette() {
    if (!activeMode) return;
    closeFlyout();
    closeFavoritesPopover();
    closeContextMenu();
    paletteInput.value = "";
    paletteSelectedIndex = 0;
    paletteCustomers = [];
    paletteCustomersQuery = "";
    resetPaletteArchiveSearch();
    renderPalette();
    paletteBackdrop.hidden = false;
    void ensurePaletteOrdersLoaded();
    requestAnimationFrame(() => paletteInput.focus());
  }

  function closePalette() {
    if (paletteBackdrop.hidden) return;
    paletteBackdrop.hidden = true;
    window.clearTimeout(paletteCustomersTimer);
    paletteCustomersTimer = null;
    paletteCustomersAbort?.abort();
    paletteCustomersAbort = null;
    paletteCustomersLoading = false;
    resetPaletteArchiveSearch();
  }

  // --- Right-click Context Menu for Open Tabs ---

  function openContextMenu(target, clientX, clientY) {
    contextTarget = target;
    const totalCount = openFunctions.length + productCards.length + repairOrders.length;
    const actions = [];
    if (target.kind === "function") {
      const favId = `fn:${target.key}`;
      actions.push({ id: "fav", label: favorites.has(favId) ? "Убрать из избранного" : "Добавить в избранное", disabled: false });
      actions.push({ id: "sep" });
    }
    if (target.kind === "function" || target.kind === "subtab" || target.kind === "card" || target.kind === "order") {
      const curPane = getCurrentPaneRef();
      const canSplit = canSplitPanes(curPane, target);
      actions.push({ id: "split-v", label: "Показать рядом (вертикально)", disabled: !canSplit });
      actions.push({ id: "split-h", label: "Показать снизу (горизонтально)", disabled: !canSplit });
      const targetSplit = findSplitGroupForPane(target);
      if (targetSplit || activeSplitId) actions.push({ id: "split-exit", label: "Убрать разделение экрана", disabled: false });
      actions.push({ id: "sep" });
    }
    if (target.kind === "subtab") {
      if (target.subKey) {
        actions.push({ id: "close", label: "Закрыть вкладку", disabled: false });
      }
    } else {
      actions.push(
        { id: "close", label: "Закрыть вкладку", disabled: false },
        { id: "close-others", label: "Закрыть другие", disabled: totalCount <= 1 },
        { id: "close-all", label: "Закрыть все", disabled: totalCount === 0 },
      );
    }
    if (actions.length && actions[actions.length - 1].id === "sep") actions.pop();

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
    contextTarget = null;
  }

  // --- Dynamic Context Observers ---

  function syncNomenclatureContext() {
    const activeBtn = document.querySelector('#nomenclature-search-menu [data-nomenclature-mode][aria-pressed="true"]');
    const mode = activeBtn?.dataset.nomenclatureMode || "text";
    if (mode === "oil") dynamicContext.nomenclature = { title: "Номенклатура", tag: "Подбор масла" };
    else if (mode === "oem") dynamicContext.nomenclature = { title: "Номенклатура", tag: "Поиск по OEM" };
    else dynamicContext.nomenclature = { title: "Номенклатура", tag: null };
    if (activeMode) renderOpenTabs();
  }

  function syncCustomersContext() {
    const state = window.__aggregatorCustomersBridge?.getOpenState?.();
    if (state?.open) {
      const label = state.contractActive && state.contractTitle
        ? `${state.contractTitle} (Договор)`
        : (state.customerTitle || "");
      dynamicContext.customers = { title: "Покупатели", tag: label ? truncateLabel(label, 24) : null };
    } else {
      const detailView = document.getElementById("customers-detail-view");
      const heroName = document.querySelector("#customers-card-hero .customer-card-hero__name, #customers-card-hero h2, #customers-card-hero h3");
      if (detailView && !detailView.hidden && heroName?.textContent?.trim()) {
        dynamicContext.customers = { title: "Покупатели", tag: truncateLabel(heroName.textContent.trim(), 22) };
      } else {
        dynamicContext.customers = { title: "Покупатели", tag: null };
      }
    }
    if (activeMode) {
      renderOpenTabs();
      syncTopbarTitle();
      if (!groupPopover.hidden && hoveredGroupKey === "customers") {
        refreshOpenGroupPopover("customers");
      }
    }
  }

  window.addEventListener("aggregator:customers-tabs-changed", syncCustomersContext);
  window.__aggregatorWorkspaceBridge = {
    focusFunction(key) {
      if (activeMode && key) focusFunctionTab(key);
    },
  };

  const nomenclatureSearchMenu = document.getElementById("nomenclature-search-menu");
  if (nomenclatureSearchMenu) {
    new MutationObserver(syncNomenclatureContext).observe(nomenclatureSearchMenu, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
  }
  const customersDetail = document.getElementById("customers-detail-view");
  const customersHero = document.getElementById("customers-card-hero");
  if (customersDetail && customersHero) {
    const obs = new MutationObserver(syncCustomersContext);
    obs.observe(customersDetail, { attributes: true, attributeFilter: ["hidden"] });
    obs.observe(customersHero, { childList: true, subtree: true });
  }

  // --- Sync with Product Card Tab Lifecycle ---

  const handleProductCardChange = (event) => {
    const snap = event?.detail || getDesktopProductCards();
    productCards = Array.isArray(snap.cards) ? snap.cards : [];
    const nextActiveCard = snap.activeKey || null;

    if (!activeMode) return;

    if (nextActiveCard) {
      if (splitSyncing) {
        activeCardKey = nextActiveCard;
        return;
      }
      if (!closingGroupPopoverKey) hideGroupPopover();
      if (splitGroups.length) {
        const group = findSplitGroupForCard(nextActiveCard);
        if (group) {
          activeCardKey = nextActiveCard;
          if (activeSplitId === group.id) {
            syncSplitDom();
            renderStaticSections();
            renderOpenTabs();
          } else {
            resumeSplitGroup(group);
          }
          return;
        }
        suspendSplitView();
      }
      const prevView = activeView;
      if (prevView === "function") saveCurrentScroll();
      returnOrderKeyAfterCard = prevView === "order" ? activeOrderKey : null;
      activeView = "card";
      activeCardKey = nextActiveCard;
      activeOrderKey = null;
      activePaymentKey = null;
      activeRelatedKey = null;
      homeView.hidden = true;
      hideAllFunctionSections();
      orderHost.hidden = true;
      paymentHost.hidden = true;
      relatedHost.hidden = true;
      if (prevView === "order") suspendActiveDesktopRepairOrder();
      if (prevView === "payment") suspendActiveDesktopPaymentDoc();
      if (prevView === "related") suspendActiveDesktopRelatedDoc();
      productCardHost.hidden = false;
      pushNavHistory({ view: "card", key: nextActiveCard });
    } else if (activeView === "card") {
      // Active product card was closed or minimized -> return cleanly to Work Order or previous open form tab
      activeCardKey = null;
      productCardHost.hidden = true;
      const backOrderKey = returnOrderKeyAfterCard;
      returnOrderKeyAfterCard = null;
      if (backOrderKey && repairOrders.some((o) => o.key === backOrderKey)) {
        focusOrderTab(backOrderKey, { pushHistory: false });
        return;
      }
      if (lastFunctionKey && openFunctions.includes(lastFunctionKey) && isFunctionAllowed(lastFunctionKey)) {
        activeView = "function";
        activeFunctionKey = lastFunctionKey;
        activateFunction(lastFunctionKey);
        restoreScrollFor(lastFunctionKey);
      } else if (openFunctions.length) {
        focusFunctionTab(openFunctions[openFunctions.length - 1], { pushHistory: false });
      } else {
        showHomeView({ pushHistory: false });
      }
    }

    pruneInvalidSplitGroups();
    renderStaticSections();
    renderOpenTabs();
    persistState();
    if (!groupPopover.hidden && hoveredGroupKey === "nomenclature") {
      refreshOpenGroupPopover("nomenclature");
    }
  };

  document.addEventListener("aggregator-product-card-change", handleProductCardChange);

  // --- Sync with Work Order / Customer Order Tab Lifecycle ---

  const handleRepairOrderChange = (event) => {
    const snap = event?.detail || getDesktopRepairOrders();
    repairOrders = Array.isArray(snap.orders) ? snap.orders : [];
    const nextActiveOrder = snap.activeKey || null;

    if (!activeMode) return;

    if (nextActiveOrder) {
      if (splitSyncing) {
        activeOrderKey = nextActiveOrder;
        return;
      }
      if (!closingGroupPopoverKey) hideGroupPopover();
      if (splitGroups.length) {
        const group = findSplitGroupForOrder(nextActiveOrder);
        if (!group) {
          suspendSplitView();
        } else {
          activeOrderKey = nextActiveOrder;
          if (activeSplitId === group.id) {
            syncSplitDom();
            renderStaticSections();
            renderOpenTabs();
          } else {
            resumeSplitGroup(group);
          }
          return;
        }
      }
      const prevView = activeView;
      if (prevView === "function") saveCurrentScroll();
      activeView = "order";
      activeOrderKey = nextActiveOrder;
      activeCardKey = null;
      activePaymentKey = null;
      activeRelatedKey = null;
      homeView.hidden = true;
      hideAllFunctionSections();
      productCardHost.hidden = true;
      paymentHost.hidden = true;
      relatedHost.hidden = true;
      if (prevView === "card") suspendActiveDesktopProductCard();
      if (prevView === "payment") suspendActiveDesktopPaymentDoc();
      if (prevView === "related") suspendActiveDesktopRelatedDoc();
      orderHost.hidden = false;
      if (isFunctionAllowed("repairs") && !openFunctions.includes("repairs")) {
        openFunctions.push("repairs");
      }
      pushNavHistory({ view: "order", key: nextActiveOrder });
    } else if (activeView === "order") {
      // Active order was closed -> return to another open order or repairs list
      activeOrderKey = null;
      orderHost.hidden = true;
      const activeSplit = getActiveSplit();
      if (activeSplit) {
        const survivor = activeSplit.primary.kind === "order" ? activeSplit.secondary : activeSplit.primary;
        exitSplit(survivor, activeSplit.id);
        return;
      }
      if (repairOrders.length) {
        focusOrderTab(repairOrders[repairOrders.length - 1].key, { pushHistory: false });
        return;
      }
      if (isFunctionAllowed("repairs")) {
        focusFunctionTab("repairs", { pushHistory: false });
        return;
      }
      if (lastFunctionKey && openFunctions.includes(lastFunctionKey) && isFunctionAllowed(lastFunctionKey)) {
        focusFunctionTab(lastFunctionKey, { pushHistory: false });
        return;
      }
      if (openFunctions.length) {
        focusFunctionTab(openFunctions[openFunctions.length - 1], { pushHistory: false });
        return;
      }
      showHomeView({ pushHistory: false });
      return;
    }

    pruneInvalidSplitGroups();
    renderStaticSections();
    renderOpenTabs();
    persistState();
    if (!groupPopover.hidden && hoveredGroupKey === "repairs") {
      refreshOpenGroupPopover("repairs");
    }
  };

  document.addEventListener("aggregator-repair-order-change", handleRepairOrderChange);

  const handlePaymentDocsChange = (event) => {
    const snap = event?.detail || getDesktopPaymentDocs();
    paymentDocs = Array.isArray(snap.docs) ? snap.docs : [];
    const nextActivePay = snap.activeKey || null;

    if (!activeMode) return;

    if (nextActivePay) {
      if (!closingGroupPopoverKey) hideGroupPopover();
      suspendSplitView();
      const prevView = activeView;
      if (prevView === "function") saveCurrentScroll();
      if (prevView !== "payment") {
        lastViewBeforePayment = prevView === "order" && activeOrderKey
          ? { view: "order", key: activeOrderKey }
          : prevView === "function" && activeFunctionKey
            ? { view: "function", key: activeFunctionKey }
            : null;
      }
      activeView = "payment";
      activePaymentKey = nextActivePay;
      activeCardKey = null;
      activeOrderKey = null;
      activeRelatedKey = null;
      homeView.hidden = true;
      hideAllFunctionSections();
      productCardHost.hidden = true;
      orderHost.hidden = true;
      relatedHost.hidden = true;
      if (prevView === "card") suspendActiveDesktopProductCard();
      if (prevView === "order") suspendActiveDesktopRepairOrder();
      if (prevView === "related") suspendActiveDesktopRelatedDoc();
      paymentHost.hidden = false;
      pushNavHistory({ view: "payment", key: nextActivePay });
      renderStaticSections();
      renderOpenTabs();
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (activeView === "payment") {
      activePaymentKey = null;
      paymentHost.hidden = true;
      const returnTarget = lastViewBeforePayment;
      lastViewBeforePayment = null;
      if (returnTarget?.view === "order" && repairOrders.some((o) => o.key === returnTarget.key)) {
        focusOrderTab(returnTarget.key, { pushHistory: false });
        return;
      }
      if (returnTarget?.view === "function" && openFunctions.includes(returnTarget.key)) {
        focusFunctionTab(returnTarget.key, { pushHistory: false });
        return;
      }
      if (paymentDocs.length) {
        focusPaymentTab(paymentDocs[paymentDocs.length - 1].key, { pushHistory: false });
        return;
      }
      if (repairOrders.length) {
        focusOrderTab(repairOrders[repairOrders.length - 1].key, { pushHistory: false });
        return;
      }
      if (isFunctionAllowed("repairs")) {
        focusFunctionTab("repairs", { pushHistory: false });
        return;
      }
      showHomeView({ pushHistory: false });
    } else {
      renderOpenTabs();
    }
  };
  window.addEventListener("dw-payment-docs-changed", handlePaymentDocsChange);

  const handleRelatedDocsChange = (event) => {
    const snap = event?.detail || getDesktopRelatedDocs();
    relatedDocs = Array.isArray(snap.docs) ? snap.docs : [];
    const nextActiveRel = snap.activeKey || null;

    if (!activeMode) return;

    if (nextActiveRel) {
      if (!closingGroupPopoverKey) hideGroupPopover();
      suspendSplitView();
      const prevView = activeView;
      if (prevView === "function") saveCurrentScroll();
      if (prevView !== "related") {
        lastViewBeforeRelated = prevView === "order" && activeOrderKey
          ? { view: "order", key: activeOrderKey }
          : prevView === "payment" && activePaymentKey
            ? { view: "payment", key: activePaymentKey }
            : prevView === "function" && activeFunctionKey
              ? { view: "function", key: activeFunctionKey }
              : null;
      }
      activeView = "related";
      activeRelatedKey = nextActiveRel;
      activeCardKey = null;
      activeOrderKey = null;
      activePaymentKey = null;
      homeView.hidden = true;
      hideAllFunctionSections();
      productCardHost.hidden = true;
      orderHost.hidden = true;
      paymentHost.hidden = true;
      if (prevView === "card") suspendActiveDesktopProductCard();
      if (prevView === "order") suspendActiveDesktopRepairOrder();
      if (prevView === "payment") suspendActiveDesktopPaymentDoc();
      relatedHost.hidden = false;
      pushNavHistory({ view: "related", key: nextActiveRel });
      renderStaticSections();
      renderOpenTabs();
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (activeView === "related") {
      activeRelatedKey = null;
      relatedHost.hidden = true;
      const returnTarget = lastViewBeforeRelated;
      lastViewBeforeRelated = null;
      if (returnTarget?.view === "order" && repairOrders.some((o) => o.key === returnTarget.key)) {
        focusOrderTab(returnTarget.key, { pushHistory: false });
        return;
      }
      if (returnTarget?.view === "payment" && paymentDocs.some((p) => p.key === returnTarget.key)) {
        focusPaymentTab(returnTarget.key, { pushHistory: false });
        return;
      }
      if (returnTarget?.view === "function" && openFunctions.includes(returnTarget.key)) {
        focusFunctionTab(returnTarget.key, { pushHistory: false });
        return;
      }
      if (relatedDocs.length) {
        focusRelatedTab(relatedDocs[relatedDocs.length - 1].key, { pushHistory: false });
        return;
      }
      if (openFunctions.length) {
        focusFunctionTab(openFunctions[openFunctions.length - 1], { pushHistory: false });
        return;
      }
      showHomeView({ pushHistory: false });
    } else {
      renderOpenTabs();
    }
  };
  window.addEventListener("dw-related-docs-changed", handleRelatedDocsChange);

  document.addEventListener("dw-open-order", (event) => {
    const { documentId, kind } = event?.detail || {};
    if (!documentId) return;
    if (repairOrders.some((o) => o.key === documentId)) {
      focusOrderTab(documentId);
      return;
    }
    if (kind === "customerOrder") {
      window.__aggregatorRepairsBridge?.openCustomerOrder({ documentId, number: "", date: "", customerName: "" });
    } else {
      window.__aggregatorRepairsBridge?.openWorkOrder({ documentId, number: "", date: "", vehicleName: "" });
    }
  });

  // --- Event Listeners ---

  sectionsNav.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-dw-section-id]");
    if (!btn) return;
    openSectionFlyout(btn.dataset.dwSectionId);
  });

  flyoutCloseBtn.addEventListener("click", () => closeFlyout());
  flyoutBackdrop.addEventListener("click", () => closeFlyout());

  rmkPinnedBtn.addEventListener("click", () => {
    closeFlyout();
    focusFunctionTab("rmk");
  });

  homeBtn.addEventListener("click", () => {
    closeFlyout();
    showHomeView();
  });

  favoritesBtn.addEventListener("click", () => toggleFavoritesPopover());

  railToggleBtn.addEventListener("click", () => {
    railCollapsed = !railCollapsed;
    writePreference(RAIL_STORAGE_KEY, railCollapsed ? "1" : "0");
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
  closeActiveBtn.addEventListener("click", () => {
    const activeSplit = getActiveSplit();
    if (activeSplit) {
      exitSplit(activeSplit.primary, activeSplit.id);
      return;
    }
    if (activeView === "card" && activeCardKey) closeCardTab(activeCardKey);
    else if (activeView === "order" && activeOrderKey) closeOrderTab(activeOrderKey);
    else if (activeView === "payment" && activePaymentKey) { void closePaymentTab(activePaymentKey); }
    else if (activeView === "related" && activeRelatedKey) { void closeRelatedTab(activeRelatedKey); }
    else if (activeView === "function" && activeFunctionKey === "receipts" && receiptState.activeKey) {
      void closeDesktopReceipt(receiptState.activeKey);
    } else if (activeView === "function" && activeFunctionKey === "inventory" && inventoryState.activeKey) {
      void closeDesktopInventory(inventoryState.activeKey);
    } else if (activeView === "function" && activeFunctionKey === "customers") {
      const state = window.__aggregatorCustomersBridge?.getOpenState?.();
      if (state?.contractActive) window.__aggregatorCustomersBridge.closeContract?.();
      else if (state?.open) window.__aggregatorCustomersBridge.closeCustomer?.();
      else closeFunctionTab("customers");
    } else if (activeView === "function" && activeFunctionKey) closeFunctionTab(activeFunctionKey);
  });

  // Clicks inside vertical Open Tabs panel
  openTabsList.addEventListener("click", (event) => {
    const closeBtn = event.target.closest(".dw-open-tab__close");
    const row = event.target.closest(".dw-open-tab");
    if (!row) return;
    closeFlyout();
    hideGroupPopover();

    if (row.dataset.dwTabKind === "card") {
      const cardKey = row.dataset.dwCardKey;
      if (!cardKey) return;
      if (closeBtn) closeCardTab(cardKey);
      else focusCardTab(cardKey);
      return;
    }
    if (row.dataset.dwTabKind === "order") {
      const orderKey = row.dataset.dwOrderKey;
      if (!orderKey) return;
      if (closeBtn) closeOrderTab(orderKey);
      else focusOrderTab(orderKey);
      return;
    }
    if (row.dataset.dwTabKind === "subtab") {
      const fnKey = row.dataset.dwTabKey;
      const subKey = row.dataset.dwSubKey || null;
      const rowSplit = findSplitGroupById(row.dataset.dwSplitId);
      if (!fnKey) return;
      if (closeBtn) {
        if (subKey) {
          if (fnKey === "purchasing") { void closeDesktopSupplierOrder(subKey); }
          else if (fnKey === "receipts") { void closeDesktopReceipt(subKey); }
        } else if (rowSplit) {
          const survivor = row.dataset.dwSplitSlot === "primary" ? rowSplit.secondary : rowSplit.primary;
          exitSplit(survivor, rowSplit.id);
        } else {
          closeFunctionTab(fnKey);
        }
      } else if (rowSplit) {
        resumeSplitGroup(rowSplit);
      } else {
        focusFunctionTab(fnKey);
        if (fnKey === "purchasing") activateDesktopSupplierOrder(subKey);
        else if (fnKey === "receipts") activateDesktopReceipt(subKey);
      }
      return;
    }
    if (row.dataset.dwTabKind === "payment") {
      const payKey = row.dataset.dwPaymentKey;
      if (!payKey) return;
      if (closeBtn) { void closePaymentTab(payKey); }
      else focusPaymentTab(payKey);
      return;
    }
    if (row.dataset.dwTabKind === "related") {
      const relKey = row.dataset.dwRelatedKey;
      if (!relKey) return;
      if (closeBtn) { void closeRelatedTab(relKey); }
      else focusRelatedTab(relKey);
      return;
    }

    const fnKey = row.dataset.dwTabKey;
    if (!fnKey) return;
    if (closeBtn) closeFunctionTab(fnKey);
    else focusFunctionTab(fnKey);
  });

  // Hover on grouped Open Tab -> show hover-stack popover (list first, then opened docs/cards!)
  openTabsList.addEventListener("pointerover", (event) => {
    const row = event.target.closest(".dw-open-tab[data-dw-tab-key]");
    if (!row?.dataset.dwTabKey) return;
    if (hoveredGroupKey === row.dataset.dwTabKey && !groupPopover.hidden) {
      clearGroupPopoverPin();
      if (groupHideTimer !== null) { window.clearTimeout(groupHideTimer); groupHideTimer = null; }
      return;
    }
    clearGroupPopoverPin();
    showGroupPopover(row.dataset.dwTabKey, row);
  });

  openTabsList.addEventListener("pointerleave", () => {
    if (!groupPopover.hidden) scheduleHideGroupPopover();
  });

  groupPopover.addEventListener("pointerenter", () => {
    clearGroupPopoverPin();
    if (groupHideTimer !== null) {
      window.clearTimeout(groupHideTimer);
      groupHideTimer = null;
    }
  });

  groupPopover.addEventListener("pointerleave", () => {
    scheduleHideGroupPopover();
  });

  // Keep search/applicability tab count synced on grouped open tabs
  const searchTabsListEl = document.getElementById("search-tabs-list");
  if (searchTabsListEl) {
    new MutationObserver(() => {
      if (!activeMode) return;
      renderOpenTabs();
      if (!groupPopover.hidden && hoveredGroupKey === "markup") refreshOpenGroupPopover("markup");
    }).observe(searchTabsListEl, { childList: true });
  }
  const appTabsListEl = document.getElementById("applicability-tabs-list");
  if (appTabsListEl) {
    new MutationObserver(() => {
      if (!activeMode) return;
      renderOpenTabs();
      if (!groupPopover.hidden && hoveredGroupKey === "applicability") refreshOpenGroupPopover("applicability");
    }).observe(appTabsListEl, { childList: true });
  }

  // Middle-click closes open tab
  openTabsList.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    const row = event.target.closest(".dw-open-tab");
    if (!row) return;
    event.preventDefault();
    if (row.dataset.dwTabKind === "card" && row.dataset.dwCardKey) closeCardTab(row.dataset.dwCardKey);
    else if (row.dataset.dwTabKind === "order" && row.dataset.dwOrderKey) closeOrderTab(row.dataset.dwOrderKey);
    else if (row.dataset.dwTabKind === "subtab" && row.dataset.dwTabKey) {
      const subKey = row.dataset.dwSubKey || null;
      const rowSplit = findSplitGroupById(row.dataset.dwSplitId);
      if (subKey) {
        if (row.dataset.dwTabKey === "purchasing") { void closeDesktopSupplierOrder(subKey); }
        else if (row.dataset.dwTabKey === "receipts") { void closeDesktopReceipt(subKey); }
      } else if (rowSplit) {
        const survivor = row.dataset.dwSplitSlot === "primary" ? rowSplit.secondary : rowSplit.primary;
        exitSplit(survivor, rowSplit.id);
      }
    } else if (row.dataset.dwTabKind === "payment" && row.dataset.dwPaymentKey) { void closePaymentTab(row.dataset.dwPaymentKey); }
    else if (row.dataset.dwTabKind === "related" && row.dataset.dwRelatedKey) { void closeRelatedTab(row.dataset.dwRelatedKey); }
    else if (row.dataset.dwTabKey) closeFunctionTab(row.dataset.dwTabKey);
  });

  // Right-click context menu on open tabs
  openTabsList.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".dw-open-tab");
    if (!row) return;
    event.preventDefault();
    if (row.dataset.dwTabKind === "card" && row.dataset.dwCardKey) {
      openContextMenu({ kind: "card", key: row.dataset.dwCardKey }, event.clientX, event.clientY);
    } else if (row.dataset.dwTabKind === "order" && row.dataset.dwOrderKey) {
      openContextMenu({ kind: "order", key: row.dataset.dwOrderKey }, event.clientX, event.clientY);
    } else if (row.dataset.dwTabKind === "subtab" && row.dataset.dwTabKey) {
      openContextMenu({ kind: "subtab", fnKey: row.dataset.dwTabKey, subKey: row.dataset.dwSubKey || null }, event.clientX, event.clientY);
    } else if (row.dataset.dwTabKey) {
      openContextMenu({ kind: "function", key: row.dataset.dwTabKey }, event.clientX, event.clientY);
    }
  });

  // Vertical drag-and-drop reorder for function tabs + drag onto workspace to split vertically/horizontally!
  const hideSplitOverlay = () => {
    splitDropOverlay.hidden = true;
    for (const z of splitDropOverlay.querySelectorAll(".dw-split-drop-zone.is-over")) {
      z.classList.remove("is-over");
    }
  };

  openTabsList.addEventListener("dragstart", (event) => {
    const row = event.target.closest(".dw-open-tab[data-dw-tab-kind='function']");
    if (!row?.dataset.dwTabKey) return;
    draggingFnKey = row.dataset.dwTabKey;
    hideGroupPopover();
    row.classList.add("is-dragging");
    event.dataTransfer?.setData("text/plain", draggingFnKey);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    const curPane = getCurrentPaneRef();
    if (activeMode && curPane && !(curPane.kind === "function" && curPane.key === draggingFnKey)) {
      splitDropOverlay.hidden = false;
    }
  });

  splitDropOverlay.addEventListener("dragover", (event) => {
    if (!draggingFnKey) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const zone = event.target.closest("[data-dw-drop-zone]");
    for (const z of splitDropOverlay.querySelectorAll(".dw-split-drop-zone.is-over")) {
      z.classList.toggle("is-over", z === zone);
    }
  });

  splitDropOverlay.addEventListener("drop", (event) => {
    if (!draggingFnKey) return;
    event.preventDefault();
    const zone = event.target.closest("[data-dw-drop-zone]")?.dataset.dwDropZone;
    const droppedKey = draggingFnKey;
    draggingFnKey = null;
    hideSplitOverlay();
    if (!zone || !droppedKey) return;
    const curPane = getCurrentPaneRef();
    if (!curPane) return;
    const droppedPane = { kind: "function", key: droppedKey };
    if (zone === "right") enterSplit("vertical", curPane, droppedPane);
    else if (zone === "left") enterSplit("vertical", droppedPane, curPane);
    else if (zone === "bottom") enterSplit("horizontal", curPane, droppedPane);
    else if (zone === "top") enterSplit("horizontal", droppedPane, curPane);
  });

  openTabsList.addEventListener("dragover", (event) => {
    if (!draggingFnKey) return;
    const targetRow = event.target.closest(".dw-open-tab[data-dw-tab-kind='function']");
    if (!targetRow || targetRow.dataset.dwTabKey === draggingFnKey) return;
    event.preventDefault();
    for (const node of openTabsList.querySelectorAll(".dw-open-tab.is-drop-before, .dw-open-tab.is-drop-after")) {
      node.classList.remove("is-drop-before", "is-drop-after");
    }
    const rect = targetRow.getBoundingClientRect();
    const before = event.clientY < rect.top + rect.height / 2;
    targetRow.classList.add(before ? "is-drop-before" : "is-drop-after");
  });

  openTabsList.addEventListener("drop", (event) => {
    if (!draggingFnKey) return;
    const targetRow = event.target.closest(".dw-open-tab[data-dw-tab-kind='function']");
    if (!targetRow || targetRow.dataset.dwTabKey === draggingFnKey) return;
    event.preventDefault();
    const fromIdx = openFunctions.indexOf(draggingFnKey);
    if (fromIdx < 0) return;
    const rect = targetRow.getBoundingClientRect();
    const before = event.clientY < rect.top + rect.height / 2;
    const [moved] = openFunctions.splice(fromIdx, 1);
    const insertAt = openFunctions.indexOf(targetRow.dataset.dwTabKey) + (before ? 0 : 1);
    openFunctions.splice(insertAt, 0, moved);
    persistState();
    renderOpenTabs();
  });

  openTabsList.addEventListener("dragend", () => {
    draggingFnKey = null;
    hideSplitOverlay();
    for (const node of openTabsList.querySelectorAll(".dw-open-tab.is-dragging, .dw-open-tab.is-drop-before, .dw-open-tab.is-drop-after")) {
      node.classList.remove("is-dragging", "is-drop-before", "is-drop-after");
    }
  });

  // Delegated clicks inside Section Flyout, Home View, and Favorites Popover
  const handleCatalogClick = (event) => {
    const starBtn = event.target.closest("[data-dw-star-id]");
    if (starBtn) {
      event.stopPropagation();
      toggleFavorite(starBtn.dataset.dwStarId);
      return;
    }
    const itemBtn = event.target.closest("[data-dw-catalog-id]");
    if (itemBtn) {
      const found = FORM_ITEMS[itemBtn.dataset.dwCatalogId];
      if (found) openFormItem(found);
    }
  };
  flyout.addEventListener("click", handleCatalogClick);
  homeView.addEventListener("click", handleCatalogClick);
  favoritesPopover.addEventListener("click", handleCatalogClick);

  contextMenu.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-dw-context-action]");
    if (!btn || btn.disabled || !contextTarget) return;
    const target = contextTarget;
    const action = btn.dataset.dwContextAction;
    closeContextMenu();
    if (action === "fav" && target.kind === "function") toggleFavorite(`fn:${target.key}`);
    else if (action === "split-v") {
      const curPane = getCurrentPaneRef();
      if (curPane && canSplitPanes(curPane, target)) enterSplit("vertical", curPane, target);
    } else if (action === "split-h") {
      const curPane = getCurrentPaneRef();
      if (curPane && canSplitPanes(curPane, target)) enterSplit("horizontal", curPane, target);
    } else if (action === "split-exit") {
      const targetSplit = findSplitGroupForPane(target);
      exitSplit(null, targetSplit?.id || activeSplitId);
    }
    else if (action === "close") {
      if (target.kind === "card") closeCardTab(target.key);
      else if (target.kind === "order") closeOrderTab(target.key);
      else if (target.kind === "subtab") {
        if (target.subKey) {
          if (target.fnKey === "purchasing") { void closeDesktopSupplierOrder(target.subKey); }
          else if (target.fnKey === "receipts") { void closeDesktopReceipt(target.subKey); }
        }
      } else closeFunctionTab(target.key);
    } else if (action === "close-others") closeOtherTabs(target);
    else if (action === "close-all") closeAllTabs();
  });

  paletteBackdrop.addEventListener("click", (event) => {
    if (event.target === paletteBackdrop) closePalette();
  });
  paletteInput.addEventListener("input", () => {
    paletteSelectedIndex = 0;
    schedulePaletteCustomerSearch(paletteInput.value);
    schedulePaletteArchiveSearch(paletteInput.value);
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
    const chosen = paletteItems[Number(btn.dataset.dwPaletteIndex)];
    if (chosen) {
      closePalette();
      chosen.run();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (!contextMenu.hidden && !contextMenu.contains(event.target)) closeContextMenu();
    if (!favoritesPopover.hidden && !favoritesPopover.contains(event.target) && !favoritesBtn.contains(event.target)) {
      closeFavoritesPopover();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (!activeMode) return;
    const authScreen = document.getElementById("auth-screen");
    if (authScreen && !authScreen.hidden) return;
    const hasModal = Boolean(document.querySelector("dialog[open]:not(.product-card--workspace-tab):not(.repair-order--workspace-tab)"));

    const keyLower = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (keyLower === "k" || event.code === "KeyK")) {
      if (hasModal) return;
      event.preventDefault();
      if (paletteBackdrop.hidden) openPalette();
      else closePalette();
      return;
    }

    if (event.key === "Escape") {
      if (!paletteBackdrop.hidden) { event.preventDefault(); closePalette(); return; }
      if (!flyout.hidden) { event.preventDefault(); closeFlyout(); return; }
      if (!groupPopover.hidden) { event.preventDefault(); hideGroupPopover(); return; }
      if (!favoritesPopover.hidden) { event.preventDefault(); closeFavoritesPopover(); return; }
      if (!contextMenu.hidden) { event.preventDefault(); closeContextMenu(); return; }
      return;
    }

    if (hasModal) return;

    if (event.altKey && !event.ctrlKey && !event.metaKey && (keyLower === "w" || event.code === "KeyW")) {
      if (activeView === "card" && activeCardKey) {
        event.preventDefault();
        closeCardTab(activeCardKey);
      } else if (activeView === "order" && activeOrderKey) {
        event.preventDefault();
        closeOrderTab(activeOrderKey);
      } else if (activeView === "function" && activeFunctionKey === "receipts" && receiptState.activeKey) {
        event.preventDefault();
        void closeDesktopReceipt(receiptState.activeKey);
      } else if (activeView === "function" && activeFunctionKey === "inventory" && inventoryState.activeKey) {
        event.preventDefault();
        void closeDesktopInventory(inventoryState.activeKey);
      } else if (activeView === "function" && activeFunctionKey === "purchasing" && supplierOrderState.activeKey) {
        event.preventDefault();
        void closeDesktopSupplierOrder(supplierOrderState.activeKey);
      } else if (activeView === "function" && activeFunctionKey) {
        event.preventDefault();
        closeFunctionTab(activeFunctionKey);
      }
      return;
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowLeft") {
      event.preventDefault();
      navigateHistory(-1);
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.key === "ArrowRight") {
      event.preventDefault();
      navigateHistory(1);
    }
  });

  // Auth ready: hydrate user-scoped tabs, active tab/view & favorites
  const hydrateUserState = ({ fromAuthReady = false } = {}) => {
    hydratingState = true;
    try {
      resetPaletteArchiveSearch({ clearCache: true });
      const saved = loadUserWorkspaceState();
      const allowedKeys = Object.keys(FUNCTION_META).filter(isFunctionAllowed);
      favorites = new Set((saved?.favorites ?? []).filter((id) => isFormItemAllowed(FORM_ITEMS[id])));
      recentIds = (saved?.recent ?? []).filter((id) => isFormItemAllowed(FORM_ITEMS[id]));

      const currentFn = getCurrentFunction?.();
      const restoredOpen = (saved?.openFunctions ?? []).filter((k) => allowedKeys.includes(k) && !FUNCTION_META[k]?.ephemeral);
      const savedActive = saved?.activeFunctionKey && allowedKeys.includes(saved.activeFunctionKey)
        ? saved.activeFunctionKey
        : "";
      if (savedActive && !FUNCTION_META[savedActive]?.ephemeral && !restoredOpen.includes(savedActive)) {
        restoredOpen.unshift(savedActive);
      }
      if (!restoredOpen.length) {
        if (currentFn && allowedKeys.includes(currentFn) && !FUNCTION_META[currentFn]?.ephemeral) {
          restoredOpen.push(currentFn);
        } else if (allowedKeys.length) {
          const defaultKey = allowedKeys.find((k) => !FUNCTION_META[k]?.ephemeral) || allowedKeys[0];
          restoredOpen.push(defaultKey);
        }
      }
      openFunctions = restoredOpen;

      if (savedActive) {
        activeFunctionKey = savedActive;
        lastFunctionKey = savedActive;
      } else if (openFunctions.length) {
        activeFunctionKey = openFunctions[0];
        lastFunctionKey = activeFunctionKey;
      } else if (currentFn && allowedKeys.includes(currentFn)) {
        activeFunctionKey = currentFn;
        lastFunctionKey = currentFn;
      }

      const authResolved = fromAuthReady || Boolean(window.aggregatorAuthState);
      if (authResolved) {
        stateHydrated = true;
      }

      const openRmkAfterLogin = Boolean(window.aggregatorAuthState?.justLoggedInRmk) && allowedKeys.includes("rmk");
      if (openRmkAfterLogin) {
        window.aggregatorAuthState.justLoggedInRmk = false;
        activeFunctionKey = "rmk";
        lastFunctionKey = "rmk";
        if (!openFunctions.includes("rmk")) {
          openFunctions.unshift("rmk");
        }
      }

      if (activeMode && authResolved) {
        if (!openRmkAfterLogin && saved?.activeView === "home") {
          showHomeView({ pushHistory: false });
          navHistory = [{ view: "home", key: "home" }];
          navIndex = 0;
          html.dataset.dwRestored = "1";
        } else if (activeFunctionKey && allowedKeys.includes(activeFunctionKey)) {
          homeView.hidden = true;
          productCardHost.hidden = true;
          orderHost.hidden = true;
          paymentHost.hidden = true;
          relatedHost.hidden = true;
          activeView = "function";
          internalActivatingKey = activeFunctionKey;
          try {
            activateFunction(baseFunctionKey(activeFunctionKey));
          } finally {
            internalActivatingKey = null;
          }
          syncNomenclatureModeForTab(activeFunctionKey);
          navHistory = [{ view: "function", key: activeFunctionKey }];
          navIndex = 0;
          html.dataset.dwRestored = "1";
        }
        html.removeAttribute("data-dw-booting");
        const userKey = currentUserStorageKey();
        if (saved?.subtabs && restoredSubtabsForUser !== userKey) {
          restoredSubtabsForUser = userKey;
          const subtabsSnapshot = saved.subtabs;
          const savedView = openRmkAfterLogin ? "function" : saved.activeView;
          const savedFn = activeFunctionKey;
          queueMicrotask(() => {
            if (!activeMode) return;
            restoringSubtabs = true;
            try {
              if (subtabsSnapshot.purchasing?.keys?.length && isFunctionAllowed("purchasing")) {
                const targetKey = savedFn === "purchasing" && savedView === "function"
                  ? subtabsSnapshot.purchasing.activeKey
                  : null;
                restoreDesktopSupplierOrderTabs(subtabsSnapshot.purchasing.keys, targetKey);
              }
              if (subtabsSnapshot.cards?.length && isFunctionAllowed("nomenclature")) {
                restoreDesktopProductCards(
                  subtabsSnapshot.cards,
                  savedView === "card" ? subtabsSnapshot.activeCardKey : null,
                );
              }
              if (subtabsSnapshot.orders?.length && isFunctionAllowed("repairs")) {
                restoreDesktopRepairOrders(
                  subtabsSnapshot.orders,
                  savedView === "order" ? subtabsSnapshot.activeOrderKey : null,
                );
              }
              if (savedView === "function" && savedFn === "receipts" && subtabsSnapshot.receipts?.activeKey && isFunctionAllowed("receipts")) {
                const rk = subtabsSnapshot.receipts.activeKey;
                if (rk.startsWith("price:")) openPriceSettingDocument(rk.slice(6));
                else openReceiptDocument(rk);
              }
              if (savedView === "function" && savedFn === "inventory" && subtabsSnapshot.inventory?.activeKey && isFunctionAllowed("inventory")) {
                openInventoryDocument(subtabsSnapshot.inventory.activeKey);
              }
            } finally {
              restoringSubtabs = false;
              renderOpenTabs();
            }
          });
        }
      } else {
        navHistory = activeFunctionKey ? [{ view: "function", key: activeFunctionKey }] : [];
        navIndex = navHistory.length - 1;
      }

      updateHistoryButtons();
      syncNomenclatureContext();
      syncCustomersContext();
      productCards = getDesktopProductCards().cards;
      repairOrders = getDesktopRepairOrders().orders;
      renderStaticSections();
      renderOpenTabs();
      if (!homeView.hidden) renderHomeView();
    } finally {
      hydratingState = false;
    }
  };

  document.addEventListener("aggregator-reminders-summary-changed", () => {
    if (!homeView.hidden) renderHomeView();
  });
  document.addEventListener("aggregator-tasks-summary-changed", () => {
    if (!homeView.hidden) renderHomeView();
  });

  function syncSubtabSplitState(fnKey, state) {
    if (!splitGroups.length || splitSyncing) return;
    const activeSplit = getActiveSplit();
    if (activeSplit) {
      for (const pane of [activeSplit.primary, activeSplit.secondary]) {
        if (pane.kind === "subtab" && pane.fnKey === fnKey) {
          pane.subKey = pane.useSubtabHost ? (state.splitKey ?? null) : (state.activeKey ?? null);
        }
      }
      if (samePaneRef(activeSplit.primary, activeSplit.secondary)) {
        exitSplit(activeSplit.primary, activeSplit.id);
      }
    }
    pruneInvalidSplitGroups();
  }

  document.addEventListener("aggregator-auth-ready", () => hydrateUserState({ fromAuthReady: true }));
  document.addEventListener("dw-receipts-changed", () => {
    receiptState = getDesktopReceipts();
    if (activeMode) {
      syncSubtabSplitState("receipts", receiptState);
      if (getActiveSplit()) renderSplitBar();
      renderOpenTabs();
      persistState();
      if (!groupPopover.hidden && hoveredGroupKey === "receipts") {
        refreshOpenGroupPopover("receipts");
      }
    }
  });
  document.addEventListener("dw-inventories-changed", () => {
    inventoryState = getDesktopInventories();
    if (activeMode) {
      if (getActiveSplit()) renderSplitBar();
      renderOpenTabs();
      persistState();
      if (!groupPopover.hidden && hoveredGroupKey === "inventory") {
        refreshOpenGroupPopover("inventory");
      }
    }
  });
  document.addEventListener("dw-supplier-orders-changed", () => {
    supplierOrderState = getDesktopSupplierOrders();
    if (activeMode) {
      syncSubtabSplitState("purchasing", supplierOrderState);
      if (getActiveSplit()) renderSplitBar();
      renderOpenTabs();
      persistState();
      if (!groupPopover.hidden && hoveredGroupKey === "purchasing") {
        refreshOpenGroupPopover("purchasing");
      }
    }
  });
  document.addEventListener("dw-open-function", (event) => {
    const key = event.detail?.key;
    if (activeMode && key && isFunctionAllowed(key)) {
      focusFunctionTab(key, {
        skipSectionRefresh: Boolean(event.detail?.skipSectionRefresh),
      });
    }
  });

  function syncEnabledState() {
    const pcCapable = isPcCapableDevice();
    lastPcCapable = pcCapable;
    const shouldBeActive = pcCapable && userEnabled;
    activeMode = shouldBeActive;
    html.classList.toggle("desktop-workspace", shouldBeActive);
    document.dispatchEvent(new CustomEvent("aggregator-desktop-workspace-changed", { detail: { active: shouldBeActive } }));
    if (!shouldBeActive || stateHydrated) {
      html.removeAttribute("data-dw-booting");
    }
    syncModeToggleVisual(pcCapable);
    syncRailToggleVisual();

    if (shouldBeActive) {
      if (!openFunctions.length) {
        const cur = getCurrentFunction?.();
        if (cur && isFunctionAllowed(cur)) {
          openFunctions = [cur];
          activeFunctionKey = cur;
          lastFunctionKey = cur;
        }
      }
      renderStaticSections();
      renderOpenTabs();
    } else {
      splitGroups = [];
      activeSplitId = null;
      clearSplitPaneAttributes();
      hideSplitOverlay();
      closeFlyout();
      hideGroupPopover();
      closeFavoritesPopover();
      closeContextMenu();
      closePalette();
      exitDesktopProductCardHost();
      exitDesktopRepairOrderHost();
      exitDesktopPaymentDocHost();
      exitDesktopRelatedDocHost();
      productCardHost.hidden = true;
      orderHost.hidden = true;
      paymentHost.hidden = true;
      relatedHost.hidden = true;
      if (activeView !== "function") {
        homeView.hidden = true;
        activeView = "function";
        activeCardKey = null;
        activeOrderKey = null;
        const fallbackKey = (lastFunctionKey === "cart" || lastFunctionKey === "history") ? "markup" : lastFunctionKey;
        const fallback = (fallbackKey && isFunctionAllowed(fallbackKey))
          ? fallbackKey
          : Object.keys(FUNCTION_META).find((k) => k !== "cart" && k !== "history" && isFunctionAllowed(k));
        if (fallback) activateFunction(baseFunctionKey(fallback));
        document.dispatchEvent(new CustomEvent("aggregator-dw-mode-changed", { detail: { active: false } }));
      }
    }
  }

  document.addEventListener("aggregator-dw-open-function", (event) => {
    const key = event.detail?.functionKey;
    if (!activeMode || !key || !FUNCTION_META[key]) return;
    focusFunctionTab(key);
  });

  document.addEventListener("aggregator-dw-close-function", (event) => {
    const key = event.detail?.functionKey;
    if (!activeMode || !key || !FUNCTION_META[key]) return;
    closeFunctionTab(key);
  });

  const syncIfDeviceChanged = () => {
    const pcCapable = isPcCapableDevice();
    if (pcCapable !== lastPcCapable) {
      syncEnabledState();
    }
  };
  pointerMql.addEventListener("change", syncEnabledState);
  phoneScreenCheckMql.addEventListener("change", syncIfDeviceChanged);
  window.addEventListener("resize", syncIfDeviceChanged, { passive: true });

  syncEnabledState();
  hydrateUserState({ fromAuthReady: Boolean(window.aggregatorAuthState) });

  return {
    isActive: () => activeMode,
    onFunctionActivated(name) {
      if (!FUNCTION_META[name] || splitSyncing) return;
      let effectiveName = name;
      if (internalActivatingKey && baseFunctionKey(internalActivatingKey) === name) {
        effectiveName = internalActivatingKey;
      } else if (name === "nomenclature") {
        const pressed = document.querySelector('#nomenclature-search-menu [data-nomenclature-mode][aria-pressed="true"]');
        if (pressed?.dataset?.nomenclatureMode) {
          effectiveName = nomenclatureTabKeyForMode(pressed.dataset.nomenclatureMode);
        }
      }
      if (splitGroups.length) {
        const group = findSplitGroupForFunction(effectiveName);
        if (group) {
          if (activeSplitId === group.id) {
            syncSplitDom();
            return;
          }
          if (resumeSplitGroup(group, { pushHistory: false })) return;
        }
        suspendSplitView();
      }
      const wasCard = activeView === "card";
      const wasOrder = activeView === "order";
      const wasPayment = activeView === "payment";
      const wasRelated = activeView === "related";
      activeFunctionKey = effectiveName;
      lastFunctionKey = effectiveName;
      activeView = "function";
      activeCardKey = null;
      activeOrderKey = null;
      activePaymentKey = null;
      activeRelatedKey = null;
      homeView.hidden = true;
      productCardHost.hidden = true;
      orderHost.hidden = true;
      paymentHost.hidden = true;
      relatedHost.hidden = true;
      if (activeMode) {
        if (wasCard) suspendActiveDesktopProductCard();
        if (wasOrder) suspendActiveDesktopRepairOrder();
        if (wasPayment) suspendActiveDesktopPaymentDoc();
        if (wasRelated) suspendActiveDesktopRelatedDoc();
      }
      const targetMeta = FUNCTION_META[baseFunctionKey(effectiveName)];
      const targetSection = targetMeta?.sectionId ? document.getElementById(targetMeta.sectionId) : null;
      if (targetSection) targetSection.hidden = false;
      if (!openFunctions.includes(effectiveName) && isFunctionAllowed(effectiveName)) {
        openFunctions.push(effectiveName);
      }
      if (activeMode) {
        pushNavHistory({ view: "function", key: effectiveName });
        persistState();
        renderStaticSections();
        renderOpenTabs();
        restoreScrollFor(effectiveName);
      }
    },
  };
}
