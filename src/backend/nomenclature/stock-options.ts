import { NomenclatureError, parseUuid } from "./contract.ts";
import { validCalendarDate, type IncomingRequest } from "./incoming-contract.ts";
import type { SupplierOrdersRequest } from "../purchasing/supplier-orders-contract.ts";
import type { ProductCardRequest } from "./product-card-contract.ts";
import type { PricingStockItem } from "./pricing-stock-contract.ts";
import type { ReplacementsRequest } from "./replacements-contract.ts";
import type { ProductEditRequest } from "./product-edit-contract.ts";
import type { PersonnelRequest } from "../personnel/personnel-contract.ts";
import type { CertificatesRequest } from "../sales/certificates-contract.ts";
import type { BatteriesRequest } from "../batteries/batteries-contract.ts";
import type { RepairStatusChangeRequest } from "../repairs/repair-status-contract.ts";
import type { CustomersRequest } from "../customers/customers-contract.ts";
import type { OrderEditRequest } from "../repairs/order-edit-contract.ts";

interface StockPeriod {
  from: string;
  to: string;
  source: "free" | "customer" | "all";
}

export const inventoryParameters = ["inventory", "receiptFrom", "receiptTo", "receiptSource",
  "saleFrom", "saleTo", "saleSource", "orderedFrom", "orderedTo", "orderedSource",
  "salesCountFrom", "salesCountTo", "purchaseRecommendation", "oemPresence", "oemFilterBrand"];

export interface StockOptions {
  availability: "available" | "all" | "absent"; priceType: string | null;
  searchMode?: "text" | "oem" | "oil"; category?: string | null; group?: string | null; oemBrand?: string | null; oilApprovedOnly?: true; navigation?: boolean;
  inventory?: true;
  receipts?: StockPeriod;
  sales?: StockPeriod;
  ordered?: StockPeriod;
  salesCount?: { from: string; to: string };
  purchaseRecommendation?: true;
  oemPresence?: "present" | "absent";
  oemFilterBrand?: string;
  incomingDetails?: IncomingRequest;
  supplierOrders?: SupplierOrdersRequest;
  productCard?: ProductCardRequest;
  pricingStock?: PricingStockItem[];
  replacements?: ReplacementsRequest;
  productEdit?: ProductEditRequest;
  personnel?: PersonnelRequest;
  certificates?: CertificatesRequest;
  batteries?: BatteriesRequest;
  repairStatus?: RepairStatusChangeRequest;
  customers?: CustomersRequest;
  orderEdit?: OrderEditRequest;
}

function parsePeriod(params: URLSearchParams, prefix: "receipt" | "sale" | "ordered"): StockPeriod | undefined {
  const from = params.get(prefix + "From");
  const to = params.get(prefix + "To");
  const source = params.get(prefix + "Source");
  if (from === null && to === null && source === null) return;
  if (!validCalendarDate(from) || !validCalendarDate(to) || from > to || (source !== "free" && source !== "customer" && source !== "all")) {
    throw new NomenclatureError(400, "invalid_stock_filter", "Выберите корректный период и источник товара.");
  }
  return { from, to, source };
}
export function parseStockOptions(availability: string | null, priceType: string | null, search?: URLSearchParams): StockOptions {
  if (availability !== null && !["available", "all", "absent"].includes(availability)) {
    throw new NomenclatureError(400, "invalid_stock_filter", "Неизвестный отбор по остатку.");
  }
  const options: StockOptions = { availability: (availability ?? "available") as StockOptions["availability"], priceType: priceType === null ? null : parseUuid(priceType) };
  if (search && ["searchMode", "category", "group", "oemBrand", "oilApprovedOnly", "navigation"].some((key) => search.has(key))) {
    const mode = search.get("searchMode") ?? "text";
    if (!["text", "oem", "oil"].includes(mode)
      || search.has("navigation") && !["0", "1"].includes(search.get("navigation")!)
      || search.has("oilApprovedOnly") && !["0", "1"].includes(search.get("oilApprovedOnly")!)) {
      throw new NomenclatureError(400, "invalid_stock_filter", "Некорректные настройки поиска.");
    }
    options.searchMode = mode as "text" | "oem" | "oil";
    for (const key of ["category", "group", "oemBrand"] as const) options[key] = search.has(key) ? parseUuid(search.get(key)) : null;
    if (mode !== "oem" && options.oemBrand) throw new NomenclatureError(400, "invalid_stock_filter", "Бренд OEM доступен в поиске по OEM-артикулу.");
    if (search.get("oilApprovedOnly") === "1") {
      if (mode !== "oil") throw new NomenclatureError(400, "invalid_stock_filter", "Фильтр «Только Approved» доступен в поиске по допускам масла.");
      options.oilApprovedOnly = true;
    }
    options.navigation = search.get("navigation") === "1";
  }
  if (search && inventoryParameters.some((key) => search.has(key))) {
    const presence = search.get("oemPresence");
    const brand = search.get("oemFilterBrand");
    const recommendation = search.get("purchaseRecommendation");
    if (search.get("inventory") !== "1" || presence !== null && presence !== "present" && presence !== "absent" || brand !== null && presence === null
      || recommendation !== null && recommendation !== "1") {
      throw new NomenclatureError(400, "invalid_stock_filter", "Некорректный отбор номенклатуры.");
    }
    options.inventory = true;
    const receipts = parsePeriod(search, "receipt");
    const sales = parsePeriod(search, "sale");
    const ordered = parsePeriod(search, "ordered");
    if (receipts) options.receipts = receipts;
    if (sales) options.sales = sales;
    if (ordered) options.ordered = ordered;
    const countFrom = search.get("salesCountFrom");
    const countTo = search.get("salesCountTo");
    if (countFrom !== null || countTo !== null) {
      if (!validCalendarDate(countFrom) || !validCalendarDate(countTo) || countFrom > countTo) {
        throw new NomenclatureError(400, "invalid_stock_filter", "Укажите корректный период количества продаж.");
      }
      options.salesCount = { from: countFrom, to: countTo };
    }
    if (recommendation === "1") options.purchaseRecommendation = true;
    if (presence) options.oemPresence = presence;
    if (brand !== null) options.oemFilterBrand = parseUuid(brand);
  }
  return options;
}
// Empty is the legacy contract. A nonempty key requires a filter-aware worker.
export const stockOptionsKey = (options?: StockOptions): string => options ? JSON.stringify(options) : "";
