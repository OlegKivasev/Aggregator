import { NomenclatureError, objectFields, parseUuid } from "../nomenclature/contract.ts";
import { validCalendarDate } from "../nomenclature/incoming-contract.ts";
import { parseStockDetails, type StockDetails } from "../nomenclature/stock-details.ts";

export const supplierOrdersPageSize = 50;
const sortFields = ["date", "number", "supplier", "buyer", "amount"] as const;
type SortField = typeof sortFields[number];
type SortDirection = "asc" | "desc";
type SortValue = string | number | null;

interface SupplierOrdersCursor { date: string; id: string }
interface ListOptions { sort: SortField; direction: SortDirection; query: string }
export type SupplierOrdersRequest =
  | { view: "list"; after: SupplierOrdersCursor | null }
  | ({ view: "listPage"; after: { id: string; value: SortValue } | null } & ListOptions)
  | { view: "order"; id: string }
  | { view: "counterparties"; query: string; id: string | null }
  | { view: "users" }
  | { view: "addProduct"; orderId: string; productId: string; quantity: number; price?: number | null; returnDays?: number | null; expectedDate?: string | null; returnOrder?: boolean; userId: string | null; userName: string; actionId: string }
  | { view: "updateProduct"; orderId: string; lineNumber: number; productId: string; quantity: number; price?: number | null; returnDays?: number | null; expectedDate?: string | null; userId: string | null; userName: string; actionId: string }
  | { view: "removeProduct"; orderId: string; lineNumber: number; productId: string; userId: string | null; userName: string; actionId: string }
  | { view: "searchProducts"; search: string };

export interface SupplierCounterparty { id: string; name: string; taxId: string }
export interface OneCUser { id: string; name: string }

interface Summary extends SupplierOrdersCursor {
  number: string;
  supplier: string;
  buyer: string;
  amount: number | null;
  currency: string;
  market?: boolean;
  posted?: boolean;
  deletionMark?: boolean;
  state?: string;
  expectedDate?: string;
}
interface Product {
  name: string;
  article: string;
  quantity: number;
}
export interface OrderProduct extends Product {
  lineNumber?: number;
  productId?: string;
  stockDetails?: StockDetails;
  stock: number;
  receipt: string;
  price: number | null;
  amount: number | null;
  returnDays: number;
  expectedDate: string | null;
}
export type SupplierOrderDetails = Summary & { market: boolean; contract: string; products: OrderProduct[] };
export interface SupplierOrderSearchProduct {
  id: string;
  name: string;
  article: string;
  brand: string;
}
export type SupplierOrdersResult =
  | { view: "list"; orders: Summary[]; hasMore: boolean }
  | { view: "listPage"; orders: Summary[]; hasMore: boolean; lastValue?: SortValue }
  | { view: "order"; id: string; order: SupplierOrderDetails | null }
  | { view: "counterparties"; counterparties: SupplierCounterparty[] }
  | { view: "users"; users: OneCUser[] }
  | { view: "addProduct"; orderId: string; productId: string; added: boolean; posted: boolean; orderNumber: string; quantity: number; warning: string; error: string; order?: SupplierOrderDetails | null }
  | { view: "updateProduct"; orderId: string; ok: boolean; posted: boolean; warning: string; error: string; order?: SupplierOrderDetails | null }
  | { view: "removeProduct"; orderId: string; ok: boolean; posted: boolean; warning: string; error: string; order?: SupplierOrderDetails | null }
  | { view: "searchProducts"; items: SupplierOrderSearchProduct[] };

export function parseAddProductToSupplierOrderInput(value: unknown): {
  orderId: string;
  productId: string;
  quantity: number;
  price?: number | null;
  returnDays?: number | null;
  expectedDate?: string | null;
} {
  const data = objectFields(value, ["orderId", "productId", "quantity", "price", "returnDays", "expectedDate"]);
  const orderId = parseUuid(data.orderId);
  const productId = parseUuid(data.productId);
  const quantity = data.quantity;
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество товара.");
  }
  let price: number | null | undefined;
  if (data.price !== undefined) {
    if (data.price === null) price = null;
    else if (typeof data.price !== "number" || !Number.isFinite(data.price) || data.price <= 0 || data.price > 1e12) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную цену товара.");
    } else price = data.price;
  }
  let returnDays: number | null | undefined;
  if (data.returnDays !== undefined) {
    if (data.returnDays === null) returnDays = null;
    else if (typeof data.returnDays !== "number" || !Number.isSafeInteger(data.returnDays) || data.returnDays < 1 || data.returnDays > 9999) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество дней на возврат.");
    } else returnDays = data.returnDays;
  }
  let expectedDate: string | null | undefined;
  if (data.expectedDate !== undefined) {
    if (data.expectedDate === null) expectedDate = null;
    else if (typeof data.expectedDate !== "string" || !validCalendarDate(data.expectedDate)) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную дату поступления.");
    } else expectedDate = data.expectedDate;
  }
  return {
    orderId,
    productId,
    quantity,
    ...(price === undefined ? {} : { price }),
    ...(returnDays === undefined ? {} : { returnDays }),
    ...(expectedDate === undefined ? {} : { expectedDate }),
  };
}

export function parseUpdateSupplierOrderLineInput(orderIdRaw: string, lineNumberRaw: string, value: unknown): {
  orderId: string;
  lineNumber: number;
  productId: string;
  quantity: number;
  price?: number | null;
  returnDays?: number | null;
  expectedDate?: string | null;
} {
  const orderId = parseUuid(orderIdRaw);
  if (!/^[1-9]\d{0,5}$/.test(lineNumberRaw)) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Некорректный номер строки заказа.");
  }
  const lineNumber = Number(lineNumberRaw);
  const data = objectFields(value, ["productId", "quantity", "price", "returnDays", "expectedDate"]);
  const productId = parseUuid(data.productId);
  const quantity = data.quantity;
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество товара.");
  }
  let price: number | null | undefined;
  if (data.price !== undefined) {
    if (data.price === null) price = null;
    else if (typeof data.price !== "number" || !Number.isFinite(data.price) || data.price <= 0 || data.price > 1e12) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную цену товара.");
    } else price = data.price;
  }
  let returnDays: number | null | undefined;
  if (data.returnDays !== undefined) {
    if (data.returnDays === null) returnDays = null;
    else if (typeof data.returnDays !== "number" || !Number.isSafeInteger(data.returnDays) || data.returnDays < 0 || data.returnDays > 9999) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректное количество дней на возврат.");
    } else returnDays = data.returnDays;
  }
  let expectedDate: string | null | undefined;
  if (data.expectedDate !== undefined) {
    if (data.expectedDate === null || data.expectedDate === "") expectedDate = null;
    else if (typeof data.expectedDate !== "string" || !validCalendarDate(data.expectedDate)) {
      throw new NomenclatureError(400, "invalid_supplier_orders", "Укажите корректную дату поступления.");
    } else expectedDate = data.expectedDate;
  }
  return {
    orderId,
    lineNumber,
    productId,
    quantity,
    ...(price === undefined ? {} : { price }),
    ...(returnDays === undefined ? {} : { returnDays }),
    ...(expectedDate === undefined ? {} : { expectedDate }),
  };
}

export function parseRemoveSupplierOrderLineInput(orderIdRaw: string, lineNumberRaw: string, productIdRaw: unknown): {
  orderId: string;
  lineNumber: number;
  productId: string;
} {
  const orderId = parseUuid(orderIdRaw);
  if (!/^[1-9]\d{0,5}$/.test(lineNumberRaw)) {
    throw new NomenclatureError(400, "invalid_supplier_orders", "Некорректный номер строки заказа.");
  }
  return { orderId, lineNumber: Number(lineNumberRaw), productId: parseUuid(productIdRaw) };
}

const invalid = () => new NomenclatureError(400, "invalid_supplier_orders", "Некорректные данные заказа поставщику.");

function dateTime(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)
    || !validCalendarDate(value.slice(0, 10))) throw invalid();
  return value;
}

export function parseSupplierOrdersRequest(pathname: string, search: URLSearchParams): Extract<SupplierOrdersRequest, { view: "list" | "listPage" | "order" }> {
  if (pathname === "/api/purchasing/supplier-orders") {
    if ([...search.keys()].some((key) => !["after", "sort", "direction", "q"].includes(key) || search.getAll(key).length > 1)) throw invalid();
    const sort = search.get("sort") ?? "date";
    const direction = search.get("direction") ?? (sort === "date" ? "desc" : "asc");
    if (!sortFields.includes(sort as SortField) || direction !== "asc" && direction !== "desc") throw invalid();
    const query = text(search.get("q") ?? "", 100).normalize("NFC").replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
    if (query.length > 100) throw invalid();
    const cursor = search.get("after");
    if (query || sort !== "date" || direction !== "desc") {
      const options: ListOptions = { sort: sort as SortField, direction, query };
      return { view: "listPage", ...options, after: cursor === null ? null : decodeCursor(cursor, options) };
    }
    if (cursor === null) return { view: "list", after: null };
    const parts = cursor.split(".");
    if (parts.length !== 2) throw invalid();
    return { view: "list", after: { date: dateTime(parts[0]), id: parseUuid(parts[1]) } };
  }
  const route = /^\/api\/purchasing\/supplier-orders\/([^/]+)$/.exec(pathname);
  if (!route) throw new NomenclatureError(404, "not_found", "Маршрут не найден.");
  if (search.size) throw invalid();
  return { view: "order", id: parseUuid(route[1]) };
}

function validateSortValue(value: unknown, field: SortField): SortValue {
  if (field === "date") return dateTime(value);
  if (field === "amount") return optionalNumber(value);
  if (typeof value !== "string" || value.length > (field === "number" ? 32 : 500) || value.includes("\0")) throw invalid();
  // Text keys keep the original database collation and whitespace.
  return value;
}

function decodeCursor(cursor: string, { sort, direction, query }: ListOptions) {
  if (!/^[\w-]{1,6200}$/.test(cursor)) throw invalid();
  let values: unknown;
  try { values = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { throw invalid(); }
  if (!Array.isArray(values) || values.length !== 5 || values[0] !== sort || values[1] !== direction || values[2] !== query) throw invalid();
  return { id: parseUuid(values[3]), value: validateSortValue(values[4], sort) };
}

export function supplierListCursor(read: Extract<SupplierOrdersRequest, { view: "list" | "listPage" }>,
  result: Extract<SupplierOrdersResult, { view: "list" | "listPage" }>): string | null {
  const last = result.orders.at(-1);
  if (!result.hasMore || !last) return null;
  if (read.view === "list" || result.view === "list") return `${last.date}.${last.id}`;
  return Buffer.from(JSON.stringify([read.sort, read.direction, read.query, last.id, result.lastValue])).toString("base64url");
}

export function validateSupplierOrdersResponse(read: SupplierOrdersRequest, result: SupplierOrdersResult): void {
  if (read.view !== result.view) throw invalid();
  if (read.view === "users" && result.view === "users") return;
  if (read.view === "searchProducts" && result.view === "searchProducts") return;
  if (read.view === "addProduct" && result.view === "addProduct") {
    if (read.orderId !== result.orderId || read.productId !== result.productId) throw invalid();
    return;
  }
  if ((read.view === "updateProduct" && result.view === "updateProduct")
    || (read.view === "removeProduct" && result.view === "removeProduct")) {
    if (read.orderId !== result.orderId) throw invalid();
    return;
  }
  if (read.view === "counterparties" && result.view === "counterparties") {
    if (read.id !== null && result.counterparties.some(({ id }) => id !== read.id)) throw invalid();
    return;
  }
  if (read.view === "order" && result.view === "order") {
    if (read.id !== result.id) throw invalid();
    return;
  }
  if (read.view === "order" || result.view === "order" || read.view === "counterparties" || result.view === "counterparties"
    || read.view === "users" || result.view === "users" || read.view === "addProduct" || result.view === "addProduct"
    || read.view === "updateProduct" || result.view === "updateProduct" || read.view === "removeProduct" || result.view === "removeProduct"
    || read.view === "searchProducts" || result.view === "searchProducts") return;
  const afterId = read.after?.id;
  if (afterId && result.orders.some((order) => order.id === afterId)) throw invalid();
  const previousDate = read.view === "list" ? read.after?.date : undefined;
  if (previousDate && result.orders.some((order) => order.date > previousDate)) throw invalid();
  if (read.view === "listPage" && result.view === "listPage") {
    if (result.hasMore) validateSortValue(result.lastValue, read.sort);
    if (read.sort === "date" || read.sort === "amount") {
      const values = result.orders.map((order) => read.sort === "date" ? order.date : order.amount);
      const outOfOrder = (left: SortValue, right: SortValue) => right !== null && (left === null
        || (read.direction === "asc" ? left > right : left < right));
      if (result.hasMore && result.lastValue !== values.at(-1)
        || read.after && values.length && outOfOrder(read.after.value, values[0])
        || values.some((value, index) => index > 0 && outOfOrder(values[index - 1], value))) throw invalid();
    }
  }
}

function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || /[\u0000-\u001f\u007f-\u009f]/.test(value)) throw invalid();
  return value.trim();
}
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e15) throw invalid();
  return value;
}
const optionalNumber = (value: unknown) => value === null ? null : number(value);

const summaryFields = ["id", "number", "date", "supplier", "buyer", "amount", "currency", "market", "posted", "deletionMark", "state", "expectedDate"];
function summary(item: Record<string, unknown>): Summary {
  if (item.market !== undefined && typeof item.market !== "boolean") throw invalid();
  if (item.posted !== undefined && typeof item.posted !== "boolean") throw invalid();
  if (item.deletionMark !== undefined && typeof item.deletionMark !== "boolean") throw invalid();
  const state = item.state === undefined ? undefined : text(item.state, 100);
  const expectedDate = item.expectedDate === undefined || item.expectedDate === ""
    ? (item.expectedDate === "" ? "" : undefined)
    : (() => {
      if (typeof item.expectedDate !== "string" || !validCalendarDate(item.expectedDate)) throw invalid();
      return item.expectedDate;
    })();
  return {
    id: parseUuid(item.id),
    number: text(item.number, 32),
    date: dateTime(item.date),
    supplier: text(item.supplier, 500),
    buyer: text(item.buyer, 500),
    amount: optionalNumber(item.amount),
    currency: text(item.currency, 3),
    ...(typeof item.market === "boolean" ? { market: item.market } : {}),
    ...(typeof item.posted === "boolean" ? { posted: item.posted } : {}),
    ...(typeof item.deletionMark === "boolean" ? { deletionMark: item.deletionMark } : {}),
    ...(state === undefined ? {} : { state }),
    ...(expectedDate === undefined ? {} : { expectedDate }),
  };
}
const productFields = ["name", "article", "quantity"];
function product(item: Record<string, unknown>): Product {
  const name = text(item.name, 500);
  if (!name) throw invalid();
  return { name, article: text(item.article, 100), quantity: number(item.quantity) };
}
function products<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > 10_000) throw invalid();
  return value.map(parse);
}

function parseOrderDetails(rawOrder: unknown, expectedId: string): SupplierOrderDetails | null {
  if (rawOrder === null || rawOrder === undefined) return null;
  const item = objectFields(rawOrder, [...summaryFields, "market", "contract", "products"]);
  const header = summary(item);
  if (header.id !== expectedId || typeof item.market !== "boolean") throw invalid();
  const market = item.market;
  const lines = products(item.products, (value): OrderProduct => {
    const line = objectFields(value, [...productFields, "lineNumber", "productId", "stock", "receipt", "price", "amount", "returnDays", "expectedDate", "stockDetails"]);
    const price = optionalNumber(line.price);
    const amount = optionalNumber(line.amount);
    if (market && (price !== null || amount !== null) || !Number.isSafeInteger(line.returnDays) || Number(line.returnDays) < 0
      || line.expectedDate !== null && !validCalendarDate(line.expectedDate)) throw invalid();
    if (line.lineNumber !== undefined && (!Number.isSafeInteger(line.lineNumber) || Number(line.lineNumber) < 1)) throw invalid();
    const stock = number(line.stock);
    return { ...product(line), stock, receipt: text(line.receipt, 100), price, amount,
      ...(line.lineNumber === undefined ? {} : { lineNumber: Number(line.lineNumber) }),
      ...(line.productId === undefined ? {} : { productId: parseUuid(line.productId) }),
      ...(line.stockDetails === undefined ? {} : { stockDetails: parseStockDetails(line.stockDetails, stock, () => { throw invalid(); }) }),
      returnDays: Number(line.returnDays), expectedDate: line.expectedDate };
  });
  const contract = text(item.contract, 500);
  if (!market && (contract || (header.amount !== null) !== lines.some((line) => line.price !== null))) throw invalid();
  return { ...header, market, contract, products: lines };
}

export function parseSupplierOrdersResult(value: unknown): SupplierOrdersResult {
  const data = objectFields(value, ["view", "orders", "hasMore", "id", "lastValue", "order", "counterparties",
    "users", "orderId", "productId", "added", "ok", "posted", "orderNumber", "quantity", "warning", "error", "items"]);
  if (data.view === "searchProducts") {
    objectFields(value, ["view", "items"]);
    if (!Array.isArray(data.items) || data.items.length > 50) throw invalid();
    const items = data.items.map((entry) => {
      const item = objectFields(entry, ["id", "name", "article", "brand"]);
      const name = text(item.name, 500);
      if (!name) throw invalid();
      return { id: parseUuid(item.id), name, article: text(item.article, 100), brand: text(item.brand, 150) };
    });
    return { view: "searchProducts", items };
  }
  if (data.view === "users") {
    objectFields(value, ["view", "users"]);
    if (!Array.isArray(data.users) || data.users.length > 200) throw invalid();
    const users = data.users.map((entry) => {
      const item = objectFields(entry, ["id", "name"]);
      const name = text(item.name, 250);
      if (!name) throw invalid();
      return { id: parseUuid(item.id), name };
    });
    if (new Set(users.map(({ id }) => id)).size !== users.length) throw invalid();
    return { view: "users", users };
  }
  if (data.view === "addProduct") {
    const item = objectFields(value, ["view", "orderId", "productId", "added", "posted", "orderNumber", "quantity", "warning", "error", "order"]);
    if (typeof item.added !== "boolean" || typeof item.posted !== "boolean") throw invalid();
    const qty = number(item.quantity);
    if (qty < 0 || (item.added && qty <= 0)) throw invalid();
    const orderId = parseUuid(item.orderId);
    const parsedOrder = item.order === undefined ? undefined : parseOrderDetails(item.order, orderId);
    return {
      view: "addProduct",
      orderId,
      productId: parseUuid(item.productId),
      added: item.added,
      posted: item.posted,
      orderNumber: text(item.orderNumber, 32),
      quantity: qty,
      warning: text(item.warning, 500),
      error: text(item.error, 500),
      ...(parsedOrder === undefined ? {} : { order: parsedOrder }),
    };
  }
  if (data.view === "updateProduct" || data.view === "removeProduct") {
    const item = objectFields(value, ["view", "orderId", "ok", "posted", "warning", "error", "order"]);
    if (typeof item.ok !== "boolean" || typeof item.posted !== "boolean") throw invalid();
    const orderId = parseUuid(item.orderId);
    const parsedOrder = item.order === undefined ? undefined : parseOrderDetails(item.order, orderId);
    return {
      view: data.view,
      orderId,
      ok: item.ok,
      posted: item.posted,
      warning: text(item.warning, 500),
      error: text(item.error, 500),
      ...(parsedOrder === undefined ? {} : { order: parsedOrder }),
    };
  }
  if (data.view === "counterparties") {
    objectFields(value, ["view", "counterparties"]);
    if (!Array.isArray(data.counterparties) || data.counterparties.length > 50) throw invalid();
    const counterparties = data.counterparties.map((value) => {
      const item = objectFields(value, ["id", "name", "taxId"]);
      const name = text(item.name, 250);
      if (!name) throw invalid();
      return { id: parseUuid(item.id), name, taxId: text(item.taxId, 20) };
    });
    if (new Set(counterparties.map(({ id }) => id)).size !== counterparties.length) throw invalid();
    return { view: "counterparties", counterparties };
  }
  if (data.view === "list" || data.view === "listPage") {
    const { orders, hasMore, lastValue } = objectFields(value,
      data.view === "list" ? ["view", "orders", "hasMore"] : ["view", "orders", "hasMore", "lastValue"]);
    if (!Array.isArray(orders) || orders.length > supplierOrdersPageSize || typeof hasMore !== "boolean"
      || hasMore && orders.length !== supplierOrdersPageSize) throw invalid();
    const page = orders.map((item) => summary(objectFields(item, summaryFields)));
    if (new Set(page.map((item) => item.id)).size !== page.length) throw invalid();
    if (data.view === "list") {
      if (page.some((item, index) => index > 0 && page[index - 1].date < item.date)) throw invalid();
      return { view: "list", orders: page, hasMore };
    }
    if (!hasMore && lastValue !== undefined
      || hasMore && lastValue !== null && typeof lastValue !== "string" && typeof lastValue !== "number") throw invalid();
    return { view: "listPage", orders: page, hasMore, lastValue: lastValue as SortValue | undefined };
  }
  const id = parseUuid(data.id);
  if (data.view !== "order") throw invalid();
  objectFields(value, ["view", "id", "order"]);
  return { view: "order", id, order: parseOrderDetails(data.order, id) };
}
