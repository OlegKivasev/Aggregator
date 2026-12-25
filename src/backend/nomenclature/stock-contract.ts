import { NomenclatureError, objectFields, parseUuid } from "./contract.ts";
import { parseOilSpecsResult, type OilSpecs } from "./oil-specs.ts";
import { parsePricingStockMatches, type PricingStockMatch } from "./pricing-stock-contract.ts";
import { parseStockNavigation, type StockNavigation } from "./stock-navigation.ts";
import { parseIncomingDetails, type IncomingDetails } from "./incoming-contract.ts";
import { parseSupplierOrdersResult, type SupplierOrdersResult } from "../purchasing/supplier-orders-contract.ts";
import { parseStockDetails, type StockDetails } from "./stock-details.ts";
import { parseProductCardResult, type ProductCardResult } from "./product-card-contract.ts";
import { parseReplacementsResult, type ReplacementsResult } from "./replacements-contract.ts";
import { parseProductEditResult, type ProductEditResult } from "./product-edit-contract.ts";
import { parsePersonnelResult, type PersonnelResult } from "../personnel/personnel-contract.ts";
import { parseCertificatesResult, type CertificatesResult } from "../sales/certificates-contract.ts";
import { parseBatteriesResult, type BatteriesResult } from "../batteries/batteries-contract.ts";
import { parseRepairStatusChangeResult, type RepairStatusChangeResult } from "../repairs/repair-status-contract.ts";
import { parseCustomersResult, type CustomersResult } from "../customers/customers-contract.ts";
import { parseOrderEditResult, type OrderEditResult } from "../repairs/order-edit-contract.ts";

export const stockPageSize = 100;
export interface StockPrice { amount: number; currency: string; unit?: string }
export interface StockPriceType { id: string; name: string }
export interface StockIncoming { original: number; replacement: number }
export interface StockReplacementRef { id?: string; name: string; article: string; brand?: string }
export interface StockProduct { id: string; name: string; article: string; barcodes?: string[]; quantity: number; incoming?: StockIncoming; receiptsCount?: number; price?: StockPrice | null; salesCount?: number; purchaseRecommendation?: number; nameMatches?: string[]; stockDetails?: StockDetails; replacements?: StockReplacementRef[]; stockColor?: string; oilSpecs?: OilSpecs }
export interface StockPage { products: StockProduct[]; hasMore: boolean; nextCursor: string | null; receivedAt: string; totalCount?: number; priceTypes?: StockPriceType[]; navigation?: StockNavigation; incomingDetails?: IncomingDetails; supplierOrders?: SupplierOrdersResult; productCard?: ProductCardResult; pricingStock?: PricingStockMatch[]; replacements?: ReplacementsResult; productEdit?: ProductEditResult; personnel?: PersonnelResult; certificates?: CertificatesResult; batteries?: BatteriesResult; repairStatus?: RepairStatusChangeResult; customers?: CustomersResult; orderEdit?: OrderEditResult }
export interface StockResult {
  requestId: string; leaseId: string; status: "completed" | "error";
  products: StockProduct[]; hasMore: boolean;
  lastSortValue?: string | null;
  totalCount?: number;
  priceTypes?: StockPriceType[];
  navigation?: StockNavigation;
  incomingDetails?: IncomingDetails;
  supplierOrders?: SupplierOrdersResult;
  pricingStock?: PricingStockMatch[];
  productCard?: ProductCardResult;
  replacements?: ReplacementsResult;
  productEdit?: ProductEditResult;
  personnel?: PersonnelResult;
  certificates?: CertificatesResult;
  batteries?: BatteriesResult;
  repairStatus?: RepairStatusChangeResult;
  customers?: CustomersResult;
  orderEdit?: OrderEditResult;
}

export function parseStockQuery(value: unknown, preserveOrder = false, maxLength = 100): string {
  if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new NomenclatureError(400, "invalid_stock_query", `Поиск должен содержать не более ${maxLength} символов без переносов строк.`);
  }
  const query = value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
  if (query.length > maxLength) throw new NomenclatureError(400, "invalid_stock_query", `Поиск после нормализации должен содержать не более ${maxLength} символов.`);
  if (preserveOrder) return query;
  const terms = [...new Set(query.split(" ").filter(Boolean))];
  return terms.sort().join(" ");
}

export function parseStockResult(value: unknown, signed = false): StockResult {
  const data = objectFields(value, ["requestId", "leaseId", "status", "products", "hasMore", "lastSortValue", "totalCount", "priceTypes", "navigation", "incomingDetails", "supplierOrders", "productCard", "pricingStock", "replacements", "productEdit", "personnel", "certificates", "batteries", "repairStatus", "customers", "orderEdit"]);
  if (!["completed", "error"].includes(data.status as string) || !Array.isArray(data.products)
    || data.products.length > stockPageSize || typeof data.hasMore !== "boolean"
    || data.status === "error" && (data.products.length !== 0 || data.hasMore)
    || data.hasMore && data.products.length !== stockPageSize) {
    throw new NomenclatureError(400, "invalid_stock", "Некорректный список остатков.");
  }
  if (data.lastSortValue !== undefined && data.lastSortValue !== null
    && (typeof data.lastSortValue !== "string" || data.lastSortValue.length > 500)) {
    throw new NomenclatureError(400, "invalid_stock", "Некорректное значение сортировки.");
  }
  const identities = new Set<string>();
  const products = data.products.map((value): StockProduct => {
    const item = objectFields(value, ["id", "name", "article", "barcodes", "quantity", "incoming", "receiptsCount", "price", "salesCount", "purchaseRecommendation", "nameMatches", "stockDetails", "replacements", "stockColor", "oilSpecs"]);
    const id = parseUuid(item.id);
    if (identities.has(id) || typeof item.name !== "string" || !item.name.trim() || item.name.length > 500
      || typeof item.article !== "string" || item.article.length > 50
      || /[\u0000-\u001f\u007f-\u009f]/.test(item.name + item.article)
      || typeof item.quantity !== "number" || !Number.isFinite(item.quantity) || (!signed && item.quantity <= 0) || Math.abs(item.quantity) > 1e15) {
      throw new NomenclatureError(400, "invalid_stock", "Некорректный товар или остаток.");
    }
    identities.add(id);
    const receiptsCount = item.receiptsCount;
    if (receiptsCount !== undefined && (typeof receiptsCount !== "number" || !Number.isFinite(receiptsCount) || receiptsCount < 0 || receiptsCount > 1e15)) {
      throw new NomenclatureError(400, "invalid_stock", "Некорректное количество поступлений.");
    }
    const salesCount = item.salesCount;
    if (salesCount !== undefined && (typeof salesCount !== "number" || !Number.isFinite(salesCount) || Math.abs(salesCount) > 1e15)) {
      throw new NomenclatureError(400, "invalid_stock", "Некорректное количество продаж.");
    }
    const purchaseRecommendation = item.purchaseRecommendation;
    if (purchaseRecommendation !== undefined && (typeof purchaseRecommendation !== "number" || !Number.isFinite(purchaseRecommendation) || purchaseRecommendation < 0 || purchaseRecommendation > 1e15)) {
      throw new NomenclatureError(400, "invalid_stock", "Некорректная рекомендация к закупке.");
    }
    let price: StockPrice | null | undefined;
    if (item.price === null) price = null;
    else if (item.price !== undefined) {
      const value = objectFields(item.price, ["amount", "currency", "unit"]);
      if (typeof value.amount !== "number" || !Number.isFinite(value.amount) || value.amount < 0 || value.amount > 1e12
        || typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency)) throw new NomenclatureError(400, "invalid_stock", "Некорректная цена товара.");
      if (value.unit !== undefined && (typeof value.unit !== "string" || value.unit.length > 100 || /[\u0000-\u001f\u007f-\u009f]/.test(value.unit))) throw new NomenclatureError(400, "invalid_stock", "Некорректная единица цены.");
      price = { amount: value.amount, currency: value.currency, ...(value.unit === undefined ? {} : { unit: value.unit as string }) };
    }
    let incoming: StockIncoming | undefined;
    if (item.incoming !== undefined) {
      const { original, replacement } = objectFields(item.incoming, ["original", "replacement"]);
      const valid = (count: unknown): count is number => typeof count === "number" && Number.isFinite(count) && count >= 0 && count <= 1e15;
      if (!valid(original) || !valid(replacement)) throw new NomenclatureError(400, "invalid_stock", "Некорректное количество к поступлению.");
      incoming = { original, replacement };
    }
    let nameMatches: string[] | undefined;
    if (item.nameMatches !== undefined) {
      const matches = item.nameMatches;
      if (!Array.isArray(matches) || matches.length === 0 || matches.length > 16
        || matches.some((term) => typeof term !== "string" || !term.length || /[\u0000-\u0020\u007f-\u009f]/u.test(term))
        || matches.join("").length > 100) {
        throw new NomenclatureError(400, "invalid_stock", "Некорректные совпадения в наименовании.");
      }
      nameMatches = [...new Set(matches)];
    }
    const stockDetails = item.stockDetails === undefined ? undefined : parseStockDetails(item.stockDetails, item.quantity,
      () => { throw new NomenclatureError(400, "invalid_stock", "Некорректная расшифровка остатка."); });
    let replacements: StockReplacementRef[] | undefined;
    if (item.replacements !== undefined) {
      if (!Array.isArray(item.replacements) || item.replacements.length > 200) {
        throw new NomenclatureError(400, "invalid_stock", "Некорректный список взаимозаменяемых товаров.");
      }
      replacements = item.replacements.map((raw) => {
        const entry = objectFields(raw, ["id", "name", "article", "brand"]);
        const repId = entry.id === undefined ? undefined : parseUuid(entry.id);
        if (typeof entry.name !== "string" || entry.name.length > 500
          || typeof entry.article !== "string" || entry.article.length > 100
          || /[\u0000-\u001f\u007f-\u009f]/.test(entry.name + entry.article)) {
          throw new NomenclatureError(400, "invalid_stock", "Некорректный взаимозаменяемый товар.");
        }
        let repBrand: string | undefined;
        if (entry.brand !== undefined) {
          if (typeof entry.brand !== "string" || entry.brand.length > 150 || /[\u0000-\u001f\u007f-\u009f]/.test(entry.brand)) {
            throw new NomenclatureError(400, "invalid_stock", "Некорректный бренд взаимозаменяемого товара.");
          }
          repBrand = entry.brand.trim();
        }
        return {
          ...(repId === undefined ? {} : { id: repId }),
          name: entry.name.trim(),
          article: entry.article.trim(),
          ...(repBrand === undefined ? {} : { brand: repBrand }),
        };
      });
    }
    const stockColor = item.stockColor === undefined ? undefined
      : (typeof item.stockColor === "string" && (item.stockColor === "" || /^#[0-9a-fA-F]{6}$/.test(item.stockColor))
        ? item.stockColor
        : (() => { throw new NomenclatureError(400, "invalid_stock", "Некорректный цвет индикации остатка."); })());
    const oilSpecs = item.oilSpecs === undefined ? undefined : parseOilSpecsResult(item.oilSpecs,
      () => { throw new NomenclatureError(400, "invalid_stock", "Некорректные допуски масла."); });
    let barcodes: string[] | undefined;
    if (item.barcodes !== undefined) {
      if (!Array.isArray(item.barcodes) || item.barcodes.length > 50) {
        throw new NomenclatureError(400, "invalid_stock", "Некорректный список штрихкодов.");
      }
      const cleanCodes: string[] = [];
      for (const rawCode of item.barcodes) {
        if (typeof rawCode !== "string" || rawCode.length > 200 || /[\u0000-\u001f\u007f-\u009f]/.test(rawCode)) {
          throw new NomenclatureError(400, "invalid_stock", "Некорректный штрихкод товара.");
        }
        const trimmed = rawCode.trim();
        if (trimmed && !cleanCodes.includes(trimmed)) cleanCodes.push(trimmed);
      }
      if (cleanCodes.length > 0) barcodes = cleanCodes;
    }
    return { id, name: item.name.trim(), article: item.article.trim(), quantity: item.quantity,
      ...(barcodes === undefined ? {} : { barcodes }),
      ...(receiptsCount === undefined ? {} : { receiptsCount }),
      ...(salesCount === undefined ? {} : { salesCount }),
      ...(purchaseRecommendation === undefined ? {} : { purchaseRecommendation }),
      ...(stockDetails === undefined ? {} : { stockDetails }),
      ...(replacements === undefined ? {} : { replacements }),
      ...(stockColor === undefined ? {} : { stockColor }),
      ...(oilSpecs === undefined ? {} : { oilSpecs }),
      ...(nameMatches === undefined ? {} : { nameMatches }),
      ...(incoming === undefined ? {} : { incoming }), ...(price === undefined ? {} : { price }) };
  });
  if (data.totalCount !== undefined && (!Number.isSafeInteger(data.totalCount) || Number(data.totalCount) < products.length || Number(data.totalCount) > 1e9)) {
    throw new NomenclatureError(400, "invalid_stock", "Некорректное число строк.");
  }
  let priceTypes: StockPriceType[] | undefined;
  if (data.priceTypes !== undefined) {
    if (!Array.isArray(data.priceTypes) || data.priceTypes.length > 1000) throw new NomenclatureError(400, "invalid_stock", "Некорректные виды цен.");
    const ids = new Set();
    priceTypes = data.priceTypes.map((value) => {
      const item = objectFields(value, ["id", "name"]); const id = parseUuid(item.id);
      if (ids.has(id) || typeof item.name !== "string" || !item.name.trim() || item.name.length > 150 || /[\u0000-\u001f\u007f-\u009f]/.test(item.name)) {
        throw new NomenclatureError(400, "invalid_stock", "Некорректный вид цен.");
      }
      ids.add(id); return { id, name: item.name.trim() };
    });
  }
  return { requestId: parseUuid(data.requestId), leaseId: parseUuid(data.leaseId), status: data.status as StockResult["status"],
    products, hasMore: data.hasMore, ...(data.navigation === undefined ? {} : { navigation: parseStockNavigation(data.navigation) }), ...(data.lastSortValue === undefined ? {} : { lastSortValue: data.lastSortValue as string | null }),
    ...(data.incomingDetails === undefined ? {} : { incomingDetails: parseIncomingDetails(data.incomingDetails) }),
    ...(data.supplierOrders === undefined ? {} : { supplierOrders: parseSupplierOrdersResult(data.supplierOrders) }),
    ...(data.pricingStock === undefined ? {} : { pricingStock: parsePricingStockMatches(data.pricingStock) }),
    ...(data.productCard === undefined ? {} : { productCard: parseProductCardResult(data.productCard) }),
    ...(data.replacements === undefined ? {} : { replacements: parseReplacementsResult(data.replacements) }),
    ...(data.productEdit === undefined ? {} : { productEdit: parseProductEditResult(data.productEdit) }),
    ...(data.personnel === undefined ? {} : { personnel: parsePersonnelResult(data.personnel) }),
    ...(data.certificates === undefined ? {} : { certificates: parseCertificatesResult(data.certificates) }),
    ...(data.batteries === undefined ? {} : { batteries: parseBatteriesResult(data.batteries) }),
    ...(data.repairStatus === undefined ? {} : { repairStatus: parseRepairStatusChangeResult(data.repairStatus) }),
    ...(data.customers === undefined ? {} : { customers: parseCustomersResult(data.customers) }),
    ...(data.orderEdit === undefined ? {} : { orderEdit: parseOrderEditResult(data.orderEdit) }),
    ...(data.totalCount === undefined ? {} : { totalCount: data.totalCount as number }), ...(priceTypes === undefined ? {} : { priceTypes }) };
}
